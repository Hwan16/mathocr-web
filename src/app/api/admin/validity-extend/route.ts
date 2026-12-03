import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { PLANS } from "@/lib/plans";
import { REPLY_TO } from "@/lib/mail";
import { computeExtensionTargets, targetsFingerprint, type PaidPayment, type ProfileRow } from "@/lib/validity-extend";
import {
  VALIDITY_EXTEND_BATCH,
  VALIDITY_EXTEND_SUBJECT,
  buildValidityExtendHtml,
} from "@/lib/validity-extend-mail-2026-12";

// ── D-062 기존 결제 회원 유효기간 1회 연장 + 개별 안내 메일 (2026-12-03) ──
//
// 사용(둘 다 Authorization: Bearer <CRON_SECRET>):
//   GET /api/admin/validity-extend                         → 미리 보기(대상·지문만, DB·메일 변화 없음)
//   GET /api/admin/validity-extend?apply=1&fingerprint=…   → 미리 보기와 대상이 같을 때만 연장 + 메일
//
// 안전장치
//   - 지문: 미리 보기 뒤 대상·만료일이 하나라도 바뀌면 실행하지 않는다(승인 안 된 변경 방지).
//   - 행 단위 조건부 갱신: 읽은 만료일 그대로일 때만 바꾼다(그사이 결제·지급이 있으면 건너뜀).
//   - 메일은 연장이 실제로 된 계정에만, 1명씩, 계정별 Idempotency-Key — 다시 불러도 중복 없음.
//   - 실행 결과에 바꾸기 전 만료일을 남긴다(되돌릴 때 근거). Vercel 로그에도 남긴다.
// 성격: 메일은 계약 조건이 유리하게 바뀐 통지(비광고) — 본문은 lib 파일에 고정, 호출자가 못 바꾼다.

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const FROM = "AI MathOCR <noreply@mathocr.ai.kr>";
/** 실수 방지 상한 — 12-03 미리 보기 기준 13명. 넘으면 코드를 확인하고 올릴 것. */
const MAX_TARGETS = 40;
const SEND_INTERVAL_MS = 250;
/** D-062 결정 시각 — 이 뒤에 만료됐거나 아직 남은 결제 크레딧만 연장한다(실행이 늦어져도 같은 대상). */
const ELIGIBLE_SINCE = "2026-12-03T00:00:00+09:00";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const DAYS_BY_CREDITS: Record<number, number> = Object.fromEntries(
  PLANS.map((p) => [p.credits, p.validityDays])
);

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const apply = request.nextUrl.searchParams.get("apply") === "1";
  const givenFingerprint = request.nextUrl.searchParams.get("fingerprint") ?? "";
  const apiKey = process.env.RESEND_API_KEY;
  if (apply && !apiKey) {
    return NextResponse.json({ error: "RESEND_API_KEY missing" }, { status: 503 });
  }

  const admin = createAdminClient();
  const { data: payments, error: payError } = await admin
    .from("payments")
    .select("user_id, amount, credits_added, status, created_at")
    .eq("status", "completed")
    .gt("amount", 0)
    .range(0, 4999);
  if (payError) {
    console.error("[validity-extend] payments query failed", payError);
    return NextResponse.json({ error: "payments query failed" }, { status: 500 });
  }
  if ((payments?.length ?? 0) >= 5000) {
    return NextResponse.json({ error: "payments exceed scan limit" }, { status: 507 });
  }

  const userIds = [...new Set((payments ?? []).map((p) => p.user_id).filter((v): v is string => !!v))];
  const profiles: ProfileRow[] = [];
  for (let i = 0; i < userIds.length; i += 100) {
    const { data, error } = await admin
      .from("profiles")
      .select("id, email, credits, expires_at")
      .in("id", userIds.slice(i, i + 100));
    if (error) {
      console.error("[validity-extend] profiles query failed", error);
      return NextResponse.json({ error: "profiles query failed" }, { status: 500 });
    }
    profiles.push(...((data ?? []) as ProfileRow[]));
  }

  const { targets, unknownPlanPayments } = computeExtensionTargets(
    (payments ?? []) as PaidPayment[],
    profiles,
    Date.parse(ELIGIBLE_SINCE),
    DAYS_BY_CREDITS
  );
  if (targets.length > MAX_TARGETS) {
    return NextResponse.json({ error: "target count exceeds MAX_TARGETS", count: targets.length }, { status: 507 });
  }
  const fingerprint = createHash("sha256").update(targetsFingerprint(targets)).digest("hex").slice(0, 16);

  const summary = {
    batch: VALIDITY_EXTEND_BATCH,
    subject: VALIDITY_EXTEND_SUBJECT,
    plan_days: DAYS_BY_CREDITS,
    eligible_since: ELIGIBLE_SINCE,
    paid_users: userIds.length,
    targets: targets.length,
    unknown_plan_payments: unknownPlanPayments.length,
    fingerprint,
  };

  if (!apply) {
    return NextResponse.json({
      dry_run: true,
      ...summary,
      list: targets.map((t) => ({
        email: t.email,
        credits: t.credits,
        current_expires_at: t.current_expires_at,
        new_expires_at: t.new_expires_at,
        basis: `${t.basis_paid_at} ${t.basis_credits_added}C`,
      })),
    });
  }

  if (givenFingerprint !== fingerprint) {
    return NextResponse.json(
      { error: "fingerprint mismatch — 미리 보기를 다시 확인하세요", expected: fingerprint },
      { status: 409 }
    );
  }

  const results: {
    user_id: string;
    email: string;
    before: string;
    after: string;
    extended: boolean;
    mail_ok: boolean;
    resend_id: string | null;
    error: string | null;
  }[] = [];

  for (const t of targets) {
    const row = {
      user_id: t.user_id,
      email: t.email,
      before: t.current_expires_at,
      after: t.new_expires_at,
      extended: false,
      mail_ok: false,
      resend_id: null as string | null,
      error: null as string | null,
    };
    const { data: updated, error: updError } = await admin
      .from("profiles")
      .update({ expires_at: t.new_expires_at })
      .eq("id", t.user_id)
      .eq("expires_at", t.current_expires_at)
      .select("id");
    if (updError) {
      row.error = `update failed: ${updError.message}`;
      results.push(row);
      continue;
    }
    if (!updated || updated.length !== 1) {
      row.error = "skipped: expires_at changed since preview";
      results.push(row);
      continue;
    }
    row.extended = true;

    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `${VALIDITY_EXTEND_BATCH}/${t.user_id}`,
        },
        body: JSON.stringify({
          from: FROM,
          reply_to: REPLY_TO,
          to: [t.email],
          subject: VALIDITY_EXTEND_SUBJECT,
          html: buildValidityExtendHtml({
            credits: t.credits,
            currentExpiresAt: t.current_expires_at,
            newExpiresAt: t.new_expires_at,
          }),
        }),
        signal: AbortSignal.timeout(20000),
      });
      const body = await res.json().catch(() => ({}));
      row.mail_ok = res.ok;
      row.resend_id = typeof body?.id === "string" ? body.id : null;
      if (!res.ok) row.error = `mail failed: ${JSON.stringify(body).slice(0, 200)}`;
    } catch (e) {
      row.error = `mail failed: ${e instanceof Error ? e.message : String(e)}`;
    }
    results.push(row);
    await sleep(SEND_INTERVAL_MS);
  }

  const extended = results.filter((r) => r.extended).length;
  const mailed = results.filter((r) => r.mail_ok).length;
  // 되돌릴 근거 — 바꾸기 전·후 만료일을 로그에 남긴다(이메일은 남기지 않음)
  console.info("[validity-extend] applied", {
    batch: VALIDITY_EXTEND_BATCH,
    extended,
    mailed,
    rows: results.map((r) => ({ user_id: r.user_id, before: r.before, after: r.after, extended: r.extended, mail_ok: r.mail_ok })),
  });

  return NextResponse.json({ dry_run: false, ...summary, extended, mailed, results });
}
