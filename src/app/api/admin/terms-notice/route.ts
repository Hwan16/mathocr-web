import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  TERMS_NOTICE_SUBJECT,
  TERMS_NOTICE_HTML,
  TERMS_NOTICE_BATCH,
} from "@/lib/terms-notice-mail-2027-02-01"; // 2027-02-01 시행분(재가입 제한 등, 🔒 사용자 승인 뒤에만 호출). 12-19분은 terms-notice-mail-2026-12-19.ts(11-19 발송 완료 — 증거 보존), 8-21분은 terms-notice-mail.ts
import { REPLY_TO } from "@/lib/mail";
import {
  TERMS_NOTICE_MAX_TOTAL,
  isBearerAuthorized,
  maskEmail,
  parseBatchParams,
  pickNoticeEmail,
  readAllPages,
  redactEmails,
  selectSegment,
  stopReasonAfter,
  summarizeSend,
  type StopReason,
} from "@/lib/terms-notice-batch";

// ── 약관 개정 개별 고지 발송 (2026-07-22 신설, 2026-12-15 나눠 보내기) ──
//
// 왜 서버에 두는가: 약관 제10조 ③항(2026-08-21 시행)이 "불리하거나 중대한 변경 시
// 기존 이용자에게 등록·인증한 이메일로 개별 고지"를 의무로 정했다. 앞으로 개정 때마다
// 필요한 경로이므로 일회성 스크립트가 아니라 서버 엔드포인트로 만든다.
// RESEND_API_KEY 가 Vercel 에 Sensitive 로 저장돼 로컬로 내려받을 수 없는 것도 이유다
// (서버는 자기 키를 그대로 쓰므로 자격증명을 주고받을 필요가 없다).
//
// 성격: 계약 이행 관련 통지 = 비광고. 그래서 marketing_opt_in 과 무관하게 전원 발송한다.
//       ⚠️ 본문에 프로모션·충전 유도·수신거부 링크를 절대 넣지 마라 — 한 문장이라도
//       섞이면 전체가 광고성 정보가 되어 미동의자 발송이 정보통신망법 제50조 위반이 된다.
//
// 보안: CRON_SECRET Bearer 인증(기존 cron 과 동일). 본문·제목은 코드에 하드코딩이라
//       호출자가 내용을 바꿀 수 없다 — 키가 유출돼도 "같은 법적 고지를 재발송"이
//       최대 피해이고, 그마저 Idempotency-Key 가 24시간 내 중복을 막는다.
//
// 대상: email_confirmed_at 있는 활성 계정.
//   - 마케팅 수신거부자 포함 (계약 통지라 광고가 아님)
//   - 미인증 제외 (소유자 미확인 — 계약 당사자 아닌 제3자에게 가입 사실을 알리게 되고,
//     오타·가짜 주소 반송으로 발신 도메인 평판이 깎이면 인증·결제 메일 도달률까지 떨어진다)
//   - 탈퇴자는 profiles 삭제라 조회에서 자동 제외
//   - 정지(banned_until 미래) 계정 제외 (2026-11-18 추가) — 8월 어뷰징 57계정은 일회용 메일·별칭이라
//     반송으로 발신 평판만 깎이고, 서비스 이용이 막힌 계정이라 고지 실익도 없다
//   - BLOCKED_DOMAINS: null MX 등 확정 반송 도메인
//   - 발송 주소: 현재 인증된 주소(auth.users.email)를 먼저 쓰고, 없을 때만 가입 때 값(profiles.email)을 쓴다(2026-12-15)
//   - profiles 는 id 순서로 1000행씩 끝까지 읽고, auth 회원 조회는 4000명(20쪽×200)을 넘으면 조회 실패로 센다(발송은 503)
//   - 인증은 CRON_SECRET 을 timingSafeEqual 로 비교하고, Resend 오류 본문에 든 이메일 주소는 가려서 응답에 싣는다
//
// 나눠 보내기 (2026-12-15) — Resend 무료 한도가 하루 100통이라 한 번 호출은 대상 목록의 한 구간(기본 80명·최대 100명)만 보낸다.
//   (11-19 HWPX 고지는 138명에게 한 번에 보내 142/100 으로 한도를 넘었다.)
//   · 대상을 user_id 오름차순으로 세우고, `after`(직전에 보낸 마지막 user_id)보다 큰 사람 중 앞의 `limit`명을 보낸다.
//     순번(offset)이 아니라 커서를 쓰는 이유: 하루 사이 누가 탈퇴·정지돼도 구간 경계의 한 명이 건너뛰어지지 않는다.
//   · `before`(기준 시각): 그 시각 뒤에 이메일 인증을 마친 사람은 대상에서 뺀다. 새 가입자가 구간 사이에 끼어 누가 빠지거나
//     두 번 받는 일을 막는다. 첫 호출(dry run)이 돌려준 값을 모든 호출에 그대로 쓴다 — 발송(send=1)에는 필수다.
//   · 순서·구간 계산은 lib/terms-notice-batch.ts(순수 함수, 시험 있음). 이 파일은 DB 조회와 발송만 한다.
//   · Idempotency-Key 는 `${배치}/${user_id}` 그대로 — 구간이 달라도 같은 사람은 같은 키라, 같은 구간을 24시간 안에 다시 불러도 중복되지 않는다.
//     ⚠️ 24시간이 지난 뒤 같은 구간을 다시 부르면 중복 발송된다. 다음 호출은 늘 직전 응답의 next_after 로 이어 간다.
//   · 응답에는 이메일 원문을 싣지 않는다(dry run 은 개수·범위·커서, 발송 결과는 user_id 와 가린 주소).
//   · 회원 목록 조회(auth.admin.listUsers)가 실패하면 발송은 503 으로 멈춘다(일부 계정이 '미인증'으로 빠진 목록으로 구간을 보내지 않으려고).
//
// 발송 루프 (법무 3차 R2):
//   · 기본 limit 은 80(최대 100). Resend 하루 100통을 가입 인증·비밀번호 재설정 메일과 나눠 쓰므로 20통을 남겨 둔다. 100까지 쓰려면 limit=100.
//   · Resend 가 429 를 주면 즉시 멈춘다(stopped:"rate_limited"). 시간 예산(240초)을 넘겨도 멈춘다(stopped:"time_budget").
//     멈춘 뒤 남은 사람은 시도하지 않는다(not_attempted).
//   · 응답의 next_after 는 '앞에서부터 끊김 없이 성공한 마지막 user_id'다. 실패·미시도가 없으면 구간 끝 user_id.
//     첫 건부터 실패면 입력한 after 그대로 → 그 값이 null 이어도 끝이 아니다. 끝인지는 finished(true) 로만 판단한다.
//   · 실패한 사람 뒤에 성공한 사람이 있으면(gap_after_failure) failed_user_ids 와 warning 으로 알린다. 이때도 next_after 는 안전한 쪽(앞쪽)이라
//     그대로 이어 부르면 실패한 사람만 새로 가고 이미 간 사람은 같은 Idempotency-Key 라 다시 가지 않는다 — 단 24시간 안에 불러야 한다.
//   · 응답이 아예 끊겼으면(타임아웃 등) 같은 after 로 24시간 안에 다시 부른다.
//   · 개별 고지는 시행(2027-02-01) 30일 전인 01-01(23:59 KST — 초일 불산입으로 01-02~01-31 이 30일) 까지 끝낸다 — 대상이 N명이면 하루 80명씩 ceil(N/80)일이 걸린다.
//
// 사용 (모두 Authorization: Bearer <CRON_SECRET> 필요):
//   GET /api/admin/terms-notice                                → dry run: 전체 대상 수, 이번 구간(처음 80명)의 수·범위, before·next_after
//   GET /api/admin/terms-notice?before=<ISO>&after=<uid>       → dry run: 그 구간 확인
//   GET /api/admin/terms-notice?send=1&before=<ISO>            → 첫 구간(80명) 발송
//   GET /api/admin/terms-notice?send=1&before=<ISO>&after=<next_after>   → 다음 구간(limit=100 으로 늘릴 수 있다)
//   limit 기본 80·최대 100(1~100 밖은 400). 응답의 finished 가 true 면 끝.

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const FROM = "AI MathOCR <noreply@mathocr.ai.kr>";
/** Resend 속도 제한 여유 — 건당 간격(ms). Resend 기본은 초당 2건이라 요청 시간까지 합쳐 그 안쪽이 되게 0.5초로 둔다(429 에서 멈추는 규칙이 있어 빠르게 보내다 멈추는 것보다 낫다) */
const SEND_INTERVAL_MS = 500;
/** 메일을 일절 받지 않는 도메인(RFC 7505 null MX 등). 보내봐야 확정 반송이라 평판만 깎인다. */
const BLOCKED_DOMAINS = ["mathocr.com"];

type Target = {
  user_id: string;
  email: string;
  marketing_opt_in: boolean | null;
  /** 이메일 인증을 마친 시각(ms) — 기준 시각(before) 판정용 */
  confirmedAtMs: number;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function GET(request: NextRequest) {
  const auth = request.headers.get("authorization");
  const secret = process.env.CRON_SECRET;
  // 일정 시간 비교(timingSafeEqual) — 길이가 다르거나 비밀이 비어 있으면 거절
  if (!isBearerAuthorized(auth, secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const send = request.nextUrl.searchParams.get("send") === "1";
  const apiKey = process.env.RESEND_API_KEY;
  // fail-closed — 키 없이 대상만 뽑고 "발송했다"고 오인하는 일을 막는다
  if (send && !apiKey) {
    return NextResponse.json({ error: "RESEND_API_KEY missing" }, { status: 503 });
  }

  // 구간(after·limit)과 기준 시각(before) — 잘못된 값은 고쳐 보내지 않고 400 으로 거절한다
  const params = parseBatchParams((key) => request.nextUrl.searchParams.get(key), Date.now(), send);
  if (!params.ok) {
    return NextResponse.json({ error: params.error }, { status: 400 });
  }

  const admin = createAdminClient();

  // profiles 는 PostgREST 가 한 번에 1000행까지만 주므로 id 순서로 끝까지 읽는다(account/delete 의 파일함 조회와 같은 방식).
  // 순서 없이 range 만 쓰면 행이 건너뛰어지거나 겹친다.
  const profileRead = await readAllPages<{ id: string; email: string | null; marketing_opt_in: boolean | null }>((from, to) =>
    admin.from("profiles").select("id, email, marketing_opt_in").order("id").range(from, to)
  );
  if (!profileRead.ok) {
    if (profileRead.reason === "too_many_pages") {
      console.error("[terms-notice] profiles exceed page cap");
      return NextResponse.json({ error: "profiles exceed the page cap" }, { status: 507 });
    }
    console.error("[terms-notice] profiles query failed", profileRead.message);
    return NextResponse.json({ error: "profiles query failed" }, { status: 500 });
  }
  const profiles = profileRead.rows;

  // email_confirmed_at·현재 이메일은 auth.users 에만 있어 페이지 단위로 조회해 합친다.
  // 조회 실패 시 그 계정은 미인증으로 취급(fail-closed) — 기존 cron 3종과 같은 방침.
  const confirmedAtById = new Map<string, number>();
  const authEmailById = new Map<string, string>();
  const bannedIds = new Set<string>();
  const now = Date.now();
  let lookupFailures = 0;
  const USERS_PER_PAGE = 200;
  const USERS_MAX_PAGES = 20;
  for (let page = 1; page <= USERS_MAX_PAGES; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: USERS_PER_PAGE });
    if (error) {
      lookupFailures += 1;
      break;
    }
    for (const u of data.users) {
      const confirmedMs = u.email_confirmed_at ? Date.parse(u.email_confirmed_at) : NaN;
      if (Number.isFinite(confirmedMs)) confirmedAtById.set(u.id, confirmedMs);
      if (u.email) authEmailById.set(u.id, u.email);
      const until = (u as { banned_until?: string | null }).banned_until;
      if (until && Date.parse(until) > now) bannedIds.add(u.id);
    }
    if (data.users.length < USERS_PER_PAGE) break;
    // 마지막 쪽까지 가득 찼다 = 4000명이 넘어 뒤쪽 회원을 못 읽었다 → '미인증'으로 조용히 빠지지 않게 조회 실패로 센다
    if (page === USERS_MAX_PAGES) lookupFailures += 1;
  }

  // 발송은 인증 조회가 한 번이라도 실패했으면 멈춘다 — 일부 계정이 '미인증'으로 잘못 빠진 목록으로 구간을 보내면,
  // 다음 호출에서 그 사람들이 커서 앞쪽에 끼어 영영 못 받는다. dry run 은 auth_lookup_failures 로 알려 주기만 한다.
  if (send && lookupFailures > 0) {
    return NextResponse.json({ error: "auth lookup failed — retry", auth_lookup_failures: lookupFailures }, { status: 503 });
  }

  const candidates: Target[] = [];
  const excluded: { reason: string }[] = [];
  for (const p of profiles) {
    // 현재 인증된 주소(auth.users.email)를 먼저, 없을 때만 가입 때 값(profiles.email) — 이메일을 바꾼 회원에게 예전 주소로 가지 않게
    const email = pickNoticeEmail(authEmailById.get(p.id), p.email);
    const confirmedAtMs = confirmedAtById.get(p.id);
    if (!email) {
      excluded.push({ reason: "no_email" });
    } else if (confirmedAtMs === undefined) {
      excluded.push({ reason: "unconfirmed_or_lookup_failed" });
    } else if (bannedIds.has(p.id)) {
      excluded.push({ reason: "banned" });
    } else if (BLOCKED_DOMAINS.some((d) => email.toLowerCase().endsWith(`@${d}`))) {
      excluded.push({ reason: "blocked_domain" });
    } else {
      candidates.push({ user_id: p.id, email, marketing_opt_in: p.marketing_opt_in, confirmedAtMs });
    }
  }

  // 정렬·기준 시각·구간 자르기는 순수 함수(lib/terms-notice-batch.ts)가 한다
  const selection = selectSegment(candidates, { after: params.after, beforeMs: params.beforeMs, limit: params.limit });
  const targets = selection.segment;
  for (let i = 0; i < selection.afterBaseline; i++) excluded.push({ reason: "after_baseline" });

  // 전체 대상이 비정상적으로 많으면 멈춘다(실수·버그 폭주 방지). 구간당 상한은 limit(최대 100)이 맡는다.
  if (selection.eligible.length > TERMS_NOTICE_MAX_TOTAL) {
    return NextResponse.json(
      { error: "recipient count exceeds TERMS_NOTICE_MAX_TOTAL", count: selection.eligible.length },
      { status: 507 }
    );
  }

  const summary = {
    batch: TERMS_NOTICE_BATCH,
    subject: TERMS_NOTICE_SUBJECT,
    from: FROM,
    queried_at: new Date().toISOString(),
    /** 다음 호출들에 그대로 쓸 기준 시각 — 이 시각 뒤에 인증한 사람은 대상이 아니다 */
    before: params.beforeIso,
    /** 기준 시각 안의 전체 대상 수(구간과 무관) */
    recipients: selection.eligible.length,
    segment: {
      after: params.after,
      limit: params.limit,
      count: targets.length,
      first_user_id: targets[0]?.user_id ?? null,
      last_user_id: targets[targets.length - 1]?.user_id ?? null,
    },
    /** 이 구간 뒤에 남은 대상 수 */
    remaining_after_segment: selection.remaining,
    /** 다음 호출의 after — null 이면 이 구간이 마지막 */
    next_after: selection.nextAfter,
    excluded: excluded.length,
    excluded_by_reason: excluded.reduce<Record<string, number>>((acc, e) => {
      acc[e.reason] = (acc[e.reason] ?? 0) + 1;
      return acc;
    }, {}),
    auth_lookup_failures: lookupFailures,
  };

  if (!send) {
    // 이메일 원문은 싣지 않는다(예전 응답의 emails 목록을 없앴다) — 개수·범위·커서만
    return NextResponse.json({ dry_run: true, ...summary });
  }

  const results: {
    user_id: string;
    /** 가린 주소(앞 두 글자 + 도메인) — 원문이 아니다 */
    email_masked: string;
    ok: boolean;
    status: number;
    resend_id: string | null;
    error: string | null;
  }[] = [];

  const startedAt = Date.now();
  let stopped: StopReason | null = null;
  for (const t of targets) {
    let status = 0;
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          // 같은 배치·같은 사용자면 항상 같은 키 → 중단 후 재호출해도 중복 발송 없음
          "Idempotency-Key": `${TERMS_NOTICE_BATCH}/${t.user_id}`,
        },
        body: JSON.stringify({
          from: FROM,
          // 답장을 실제 문의 주소로 (발신 noreply 는 수신 불가라 답장이 반송된다).
          // 제목·본문(발송 증거)은 그대로 — 이 필드는 전달 경로만 바꾼다.
          reply_to: REPLY_TO,
          to: [t.email], // 반드시 1명씩 — 수신자 상호 노출 방지
          subject: TERMS_NOTICE_SUBJECT,
          html: TERMS_NOTICE_HTML,
        }),
        signal: AbortSignal.timeout(20000),
      });
      status = res.status;
      const body = await res.json().catch(() => ({}));
      results.push({
        user_id: t.user_id,
        email_masked: maskEmail(t.email),
        ok: res.ok,
        status: res.status,
        resend_id: typeof body?.id === "string" ? body.id : null,
        // Resend 오류 본문에는 받는 사람 주소가 그대로 들어올 수 있다 — 응답에 싣기 전에 가린다
        error: res.ok ? null : redactEmails(JSON.stringify(body)).slice(0, 300),
      });
    } catch (e) {
      results.push({
        user_id: t.user_id,
        email_masked: maskEmail(t.email),
        ok: false,
        status: 0,
        resend_id: null,
        error: redactEmails(e instanceof Error ? e.message : String(e)).slice(0, 300),
      });
    }
    // 429(Resend 한도·속도 제한)면 즉시 멈추고, 시간 예산을 넘겨도 멈춘다 — 멈춘 뒤 남은 사람은 시도하지 않는다
    stopped = stopReasonAfter(status, Date.now() - startedAt);
    if (stopped) break;
    await sleep(SEND_INTERVAL_MS);
  }

  // 결과 요약: next_after 는 '앞에서부터 끊김 없이 성공한' 마지막 사람까지만 가리킨다(실패가 있으면 앞당겨 돌아간다)
  const outcome = summarizeSend({
    inputAfter: params.after,
    segment: targets,
    attempts: results.map((r) => ({ user_id: r.user_id, ok: r.ok, status: r.status })),
    remaining: selection.remaining,
    stopped,
  });
  console.info("[terms-notice] sent", {
    batch: TERMS_NOTICE_BATCH,
    sent: outcome.sent,
    failed: outcome.failed,
    not_attempted: outcome.not_attempted,
    stopped: outcome.stopped,
  });

  // outcome 이 summary.next_after(계획값)를 실제 발송 결과 기준 값으로 덮는다
  return NextResponse.json({
    dry_run: false,
    ...summary,
    ...outcome,
    results,
  });
}
