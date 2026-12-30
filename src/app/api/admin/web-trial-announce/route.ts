import { NextRequest, NextResponse } from "next/server";
import { REPLY_TO } from "@/lib/mail";
import { createAdminClient } from "@/lib/supabase/admin";
import { isBearerAuthorized, maskEmail, redactEmails, stopReasonAfter, type StopReason } from "@/lib/terms-notice-batch";
import { isWebEntryOpen } from "@/lib/web-entry";
import {
  WEB_TRIAL_BATCH,
  WEB_TRIAL_CREDITS,
  WEB_TRIAL_MAX_RECIPIENTS,
  canRetryMail,
  webTrialExcludeReason,
  webTrialTransactionId,
  webTrialValidityDays,
} from "@/lib/web-trial-campaign";
import { WEB_TRIAL_SUBJECT, buildWebTrialHtml } from "@/lib/web-trial-mail-2027-01";

// ── 변환을 한 번도 안 한 동의 회원에게 20크레딧 지급 + 웹 변환 안내 메일 (2027-01 캠페인) ──
//
// 대상 규칙은 lib/web-trial-campaign.ts, 본문은 lib/web-trial-mail-2027-01.ts.
// RESEND_API_KEY 가 Vercel Sensitive 라 로컬에서 보낼 수 없어 서버가 자기 키로 보낸다(terms-notice 와 같은 방식).
//
// 사용 (전부 Authorization: Bearer <CRON_SECRET>):
//   GET                              → 대상만 돌려준다(지급·발송 없음)
//   GET  ?preview=1                  → 본문 HTML
//   POST ?action=test&to=<주소>       → 관리자 계정 주소로만 시험 메일 1통(지급 없음)
//   POST ?action=send&confirm=<인원>  → 지급 + 발송. confirm 이 지금 대상 수와 다르면 아무것도 하지 않는다
//   GET·send 공통 &exclude=<회원 id,…> → 운영자 시험 계정 제외(주소·id 를 코드에 적지 않으려고 호출할 때 넘긴다)
//
// 순서: 한 명씩 지급 → 성공한 사람에게만 메일. 크레딧 없는 '넣어 뒀어요' 메일이 나가지 않는다.
//   지급은 grant_plan_credits(만료된 잔액은 20으로 새로 채우고 유효기간도 함께 바꾼다. 거래 번호가 같으면 다시 지급하지 않는다).
//   ⚠️ 관리자 화면의 수동 지급(add_credits_raw)은 유효기간을 안 바꿔 만료된 회원이 쓸 수 없다 — 여기서 쓰지 말 것.
// 다시 부르기: 지급은 됐는데 메일만 실패한 사람은 1분 뒤~20시간 안에 다시 부르면 메일만 간다. 그 밖에는 보내지 않고 보고한다.
// 도중에 멈추기: Resend 한도(429)에 걸리거나 240초가 지나면 남은 사람은 지급도 하지 않는다(stopped·not_attempted).
//   크레딧만 먼저 들어가고 메일은 못 받는 사람을 만들지 않으려는 것 — 다시 부르면 남은 사람부터 이어진다.
// 조회가 하나라도 실패하면 전체를 멈춘다 — 변환·결제 이력을 못 본 채 지급하지 않는다.

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const FROM = "AI MathOCR <noreply@mathocr.ai.kr>";
/** Resend 초당 요청 한도 여유 — 건당 간격(ms) */
const SEND_INTERVAL_MS = 600;
/** 한꺼번에 조회하는 회원 수. 한 명씩 하면 48명에 90초를 넘겨(2026-12-30 운영 실측) 발송에 쓸 시간까지 잡아먹는다 */
const LOOKUP_BATCH = 8;

type Admin = ReturnType<typeof createAdminClient>;
type Target = { user_id: string; email: string };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function authorized(request: NextRequest): boolean {
  return isBearerAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET);
}

async function sendMail(apiKey: string, to: string, userId: string, idempotencyKey: string) {
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        from: FROM,
        reply_to: REPLY_TO,
        to: [to], // 반드시 1명씩 — 수신자 상호 노출 방지
        subject: WEB_TRIAL_SUBJECT,
        html: buildWebTrialHtml(userId),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = await res.json().catch(() => ({}));
    return {
      ok: res.ok,
      status: res.status,
      resend_id: typeof body?.id === "string" ? (body.id as string) : null,
      error: res.ok ? null : `${res.status} ${redactEmails(JSON.stringify(body)).slice(0, 300)}`,
    };
  } catch (error) {
    return { ok: false, status: 0, resend_id: null, error: error instanceof Error ? error.message : String(error) };
  }
}

async function countRows(admin: Admin, table: "conversions" | "payments", userId: string): Promise<number> {
  let query = admin.from(table).select("id", { count: "exact", head: true }).eq("user_id", userId);
  // 상태(status)는 보지 않는다 — 환불한 회원도 결제한 적이 있으니 뺀다
  if (table === "payments") query = query.gt("amount", 0);
  const { count, error } = await query;
  if (error || typeof count !== "number") throw new Error(`${table} count failed`);
  return count;
}

async function collectTargets(admin: Admin, exclude: Set<string>, nowMs: number) {
  const { data, error } = await admin
    .from("profiles")
    .select("id, email, role, marketing_opt_in, created_at")
    .eq("marketing_opt_in", true)
    .order("id", { ascending: true });
  if (error || !data) throw new Error("profiles query failed");

  const targets: Target[] = [];
  const excluded: Record<string, number> = {};
  const reasonFor = async (p: (typeof data)[number]): Promise<string | null> => {
    if (exclude.has(p.id)) return "excluded_by_caller";
    const [{ data: auth, error: authError }, conversions, paidPayments] = await Promise.all([
      admin.auth.admin.getUserById(p.id),
      countRows(admin, "conversions", p.id),
      countRows(admin, "payments", p.id),
    ]);
    if (authError || !auth?.user) throw new Error("auth lookup failed");
    return webTrialExcludeReason(
      {
        role: p.role,
        email: p.email,
        marketingOptIn: p.marketing_opt_in,
        joinedAt: p.created_at,
        emailConfirmed: !!auth.user.email_confirmed_at,
        bannedUntil: (auth.user as { banned_until?: string }).banned_until ?? null,
        conversions,
        paidPayments,
      },
      nowMs
    );
  };
  for (let i = 0; i < data.length; i += LOOKUP_BATCH) {
    const batch = data.slice(i, i + LOOKUP_BATCH);
    const reasons = await Promise.all(batch.map(reasonFor));
    batch.forEach((p, k) => {
      const reason = reasons[k];
      if (reason) excluded[reason] = (excluded[reason] ?? 0) + 1;
      else targets.push({ user_id: p.id, email: p.email.trim() });
    });
  }
  return { targets, excluded };
}

const excludeIds = (request: NextRequest) =>
  new Set((request.nextUrl.searchParams.get("exclude") ?? "").split(",").map((s) => s.trim()).filter(Boolean));

export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (request.nextUrl.searchParams.get("preview") === "1") {
    return new NextResponse(buildWebTrialHtml("00000000-0000-0000-0000-000000000000"), {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }
  const nowMs = Date.now();
  try {
    const { targets, excluded } = await collectTargets(createAdminClient(), excludeIds(request), nowMs);
    return NextResponse.json({
      dry_run: true,
      batch: WEB_TRIAL_BATCH,
      subject: WEB_TRIAL_SUBJECT,
      credits: WEB_TRIAL_CREDITS,
      validity_days: webTrialValidityDays(nowMs),
      recipients: targets.length,
      excluded,
      targets: targets.map((t) => ({ user_id: t.user_id, email: maskEmail(t.email) })),
    });
  } catch (error) {
    console.error("[web-trial-announce] collect failed", error);
    return NextResponse.json({ error: "target query failed" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "RESEND_API_KEY missing" }, { status: 503 });

  const params = request.nextUrl.searchParams;
  const action = params.get("action");
  const admin = createAdminClient();

  if (action === "test") {
    const to = (params.get("to") ?? "").trim().toLowerCase();
    const { data, error } = await admin.from("profiles").select("id, email").eq("role", "admin");
    if (error) return NextResponse.json({ error: "admin lookup failed" }, { status: 500 });
    const operator = (data ?? []).find((p) => !!to && p.email?.trim().toLowerCase() === to);
    if (!operator) return NextResponse.json({ error: "to must be an admin account" }, { status: 403 });
    const result = await sendMail(apiKey, to, operator.id, `${WEB_TRIAL_BATCH}/test/${Date.now()}`);
    return NextResponse.json({ action, ...result }, { status: result.ok ? 200 : 502 });
  }

  if (action !== "send") return NextResponse.json({ error: "unknown action" }, { status: 400 });

  const nowMs = Date.now();
  const validityDays = webTrialValidityDays(nowMs);
  if (validityDays <= 0) return NextResponse.json({ error: "offer ended" }, { status: 409 });
  // 스위치 상태를 못 읽어도 멈춘다 — isWebConvertDisabled 는 못 읽으면 켜짐으로 봐서 여기서는 쓰지 않는다
  if (!(await isWebEntryOpen())) return NextResponse.json({ error: "web convert is off" }, { status: 409 });

  let targets: Target[];
  try {
    ({ targets } = await collectTargets(admin, excludeIds(request), nowMs));
  } catch (error) {
    console.error("[web-trial-announce] collect failed", error);
    return NextResponse.json({ error: "target query failed" }, { status: 500 });
  }
  if (targets.length > WEB_TRIAL_MAX_RECIPIENTS) {
    return NextResponse.json({ error: "too many recipients", recipients: targets.length }, { status: 409 });
  }
  if (params.get("confirm") !== String(targets.length)) {
    return NextResponse.json({ error: "confirm mismatch", recipients: targets.length }, { status: 409 });
  }

  const results: { user_id: string; email: string; grant: string; mail: string; resend_id: string | null; error: string | null }[] = [];
  let stopped: StopReason | null = null;
  let mailStatus = 0;
  for (const t of targets) {
    stopped = stopReasonAfter(mailStatus, Date.now() - nowMs);
    if (stopped) break;
    const row = { user_id: t.user_id, email: maskEmail(t.email), grant: "failed", mail: "skipped", resend_id: null as string | null, error: null as string | null };
    results.push(row);
    const transactionId = webTrialTransactionId(t.user_id);
    const { data, error } = await admin.rpc("grant_plan_credits", {
      p_user_id: t.user_id,
      p_credits: WEB_TRIAL_CREDITS,
      p_validity_days: validityDays,
      p_amount: 0,
      p_transaction_id: transactionId,
    });
    const grant = data as { success?: boolean; error?: string } | null;
    if (!error && grant?.success === true) {
      row.grant = "granted";
    } else if (!error && grant?.error === "duplicate_transaction") {
      row.grant = "already_granted";
      const prior = await admin.from("payments").select("created_at").eq("pg_transaction_id", transactionId).maybeSingle();
      if (prior.error || !canRetryMail(prior.data?.created_at ?? null, Date.now())) {
        row.error = "granted earlier — mail not resent";
        continue;
      }
    } else {
      row.error = error?.message ?? grant?.error ?? "empty grant response";
      continue;
    }

    const mail = await sendMail(apiKey, t.email, t.user_id, `${WEB_TRIAL_BATCH}/${t.user_id}`);
    mailStatus = mail.status;
    row.mail = mail.ok ? "sent" : "failed";
    row.resend_id = mail.resend_id;
    row.error = mail.error;
    await sleep(SEND_INTERVAL_MS);
  }

  const summary = {
    action,
    batch: WEB_TRIAL_BATCH,
    recipients: targets.length,
    granted: results.filter((r) => r.grant === "granted").length,
    already_granted: results.filter((r) => r.grant === "already_granted").length,
    grant_failed: results.filter((r) => r.grant === "failed").length,
    mailed: results.filter((r) => r.mail === "sent").length,
    mail_failed: results.filter((r) => r.mail === "failed").length,
    /** 크레딧은 들어가 있는데 이번에 메일을 건너뛴 수 — 0 이 아니면 results 를 보고 1분 뒤 다시 부른다 */
    mail_skipped: results.filter((r) => r.grant === "already_granted" && r.mail === "skipped").length,
    stopped,
    not_attempted: targets.length - results.length,
  };
  console.info("[web-trial-announce] done", summary);
  return NextResponse.json({ ...summary, results });
}
