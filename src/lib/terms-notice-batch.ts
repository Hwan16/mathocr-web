// 약관 개정 개별 고지 발송(api/admin/terms-notice)을 '하루 한 구간씩' 나눠 보내기 위한 순수 함수 모음.
// DB·Resend·환경변수를 읽지 않는다 — 시험(terms-notice-batch.test.ts)이 경계를 직접 확인한다.
//
// 왜 나누나: Resend 무료 한도가 하루 100통이다. 11-19 HWPX 고지는 138명에게 한 번에 보내 142/100 으로 한도를 넘었다.
//
// 구간을 정하는 법 — '순번(offset)'이 아니라 '마지막으로 보낸 user_id(after)'를 커서로 쓴다:
//   · 대상 목록을 user_id 오름차순으로 세운다(결정적 순서).
//   · 한 번의 호출은 그 목록에서 `after` 보다 큰 사람 중 앞의 `limit`(최대 100)명만 보낸다.
//   · 이틀에 걸쳐 보내는 사이 누군가 탈퇴하거나 정지돼도 순번이 밀리지 않는다 — offset 을 쓰면 앞사람이 빠질 때 구간 경계의
//     한 명이 건너뛰어진다. 커서는 'user_id 가 이보다 큰 사람'이라 빠진 사람만 사라질 뿐 다른 사람의 자리는 그대로다.
//   · 새 가입자는 `before`(기준 시각) 이후에 이메일 인증을 마친 사람을 대상에서 빼서 막는다. 기준 시각은 첫 호출(dry run)이
//     돌려준 값을 모든 호출에 그대로 쓴다. 새 가입자는 최신 약관(공지 이후)에 동의하며 들어오므로 개별 고지 대상이 아니다.
//     user_id 는 무작위라 새 가입자가 커서 앞쪽에 끼면 그 사람을 빠뜨리거나 두 번 받게 만들 수 있는데, 이 기준 시각이 그 길을 닫는다.
//   · 기준 시각은 '이메일 인증을 마친 시각'이다(가입 시각이 아니다). 가입은 기준 전, 인증은 기준 후인 사람이 중간에 대상으로 들어와
//     커서 앞쪽에 끼는 일을 막는다.
//
// 보내는 쪽(라우트)이 지킬 것: 다음 호출은 직전 응답의 `next_after` 와 같은 `before` 를 그대로 쓴다.
// Resend Idempotency-Key 는 `${배치}/${user_id}` 라 같은 사람에게는 구간이 달라도 같은 키가 간다(24시간 안 재호출은 중복 방지).

import { timingSafeEqual } from "crypto";

/** 한 번 호출로 보낼 수 있는 최대 수 = Resend 무료 하루 한도 */
export const TERMS_NOTICE_MAX_PER_CALL = 100;
/**
 * 기본 구간 크기. Resend 하루 100통은 가입 인증·비밀번호 재설정 같은 서비스 메일과 나눠 쓰므로(법무 3차 R2),
 * 아무 값도 안 주면 80명만 보내고 20통은 남겨 둔다. 100까지 쓰려면 limit=100 을 명시한다.
 */
export const TERMS_NOTICE_DEFAULT_LIMIT = 80;
/** 한 번 호출에서 발송 루프에 쓸 수 있는 시간. 라우트 maxDuration(300초)보다 짧게 잡아, 응답이 끊기기 전에 스스로 멈춘다 */
export const TERMS_NOTICE_TIME_BUDGET_MS = 240_000;
/**
 * 대상 전체의 폭주 방지 상한. 11-19 고지 때 138명이었고 지금은 그보다 늘었지만 수백 명 규모다.
 * 1000 = 하루 100통씩 열흘치 — 이보다 많으면 회원 수가 비정상(버그·어뷰징)일 가능성이 커서 멈추고 확인한다.
 * 회원이 정말 이만큼 늘면(그리고 유료 발송 한도를 올렸다면) 코드를 고쳐 올린다. 라우트가 auth.users 를 최대 4000명까지만 읽는 것보다 낮다.
 */
export const TERMS_NOTICE_MAX_TOTAL = 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 날짜·시·분(·초·소수)·시간대(Z 또는 ±HH:MM)가 모두 있는 ISO 8601 */
const ISO_WITH_ZONE =
  /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d{1,9})?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
/** Date.parse 는 2026-02-30 을 3월 2일로 넘겨 읽는다 — 달력에 있는 날짜인지 따로 본다 */
function isRealCalendarDate(y: number, mo: number, d: number): boolean {
  if (mo < 1 || mo > 12 || d < 1) return false;
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDate() === d;
}
/** 기준 시각이 이보다 미래면 '아직 안 온 가입자까지 대상에 넣어 두는' 효과가 되므로 거절한다(시계 오차 여유 5분) */
const FUTURE_SLACK_MS = 5 * 60_000;

export type BatchParams =
  | { ok: true; after: string | null; limit: number; beforeMs: number; beforeIso: string; beforeWasGiven: boolean }
  | { ok: false; error: string };

/**
 * 쿼리 값을 검증한다. 잘못된 값은 고쳐 보내지 않고 거절한다 — '101을 100으로 자동 보정' 같은 처리는 운영자가
 * 101명이 갔다고 오해하게 만든다.
 * @param get 쿼리 값 읽기(`searchParams.get`)
 * @param nowMs 현재 시각(시험에서 고정)
 * @param send 실제 발송 호출인지 — 발송이면 before 가 반드시 있어야 한다(호출마다 기준이 바뀌지 않게)
 */
export function parseBatchParams(get: (key: string) => string | null, nowMs: number, send: boolean): BatchParams {
  const limitRaw = get("limit");
  let limit = TERMS_NOTICE_DEFAULT_LIMIT;
  if (limitRaw !== null) {
    if (!/^\d+$/.test(limitRaw)) return { ok: false, error: "limit must be an integer from 1 to 100" };
    limit = Number(limitRaw);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > TERMS_NOTICE_MAX_PER_CALL) {
      return { ok: false, error: "limit must be an integer from 1 to 100" };
    }
  }

  const afterRaw = get("after");
  let after: string | null = null;
  if (afterRaw !== null && afterRaw !== "") {
    if (!UUID.test(afterRaw)) return { ok: false, error: "after must be a user_id (uuid) from the previous response's next_after" };
    after = afterRaw.toLowerCase();
  }

  const beforeRaw = get("before");
  if (beforeRaw === null || beforeRaw === "") {
    if (send) return { ok: false, error: "before is required with send=1 — use the 'before' value from the dry run response" };
    return { ok: true, after, limit, beforeMs: nowMs, beforeIso: new Date(nowMs).toISOString(), beforeWasGiven: false };
  }
  // 시간대(Z 또는 ±HH:MM)까지 있는 ISO 8601 만 받는다 — "12"·"2026-12-18"·"2026-12-18T00:00:00" 같은 값은 서버 시간대에 따라
  // 기준 시각이 달라지거나 Date.parse 가 엉뚱하게 읽는다(R9). 쿼리의 '+'는 공백으로 읽히므로 %2B 로 보낸다.
  const m = ISO_WITH_ZONE.exec(beforeRaw);
  if (!m || !isRealCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]))) {
    return { ok: false, error: "before must be an ISO 8601 time with a timezone, e.g. 2026-12-18T00:00:00.000Z (write '+' as %2B)" };
  }
  const beforeMs = Date.parse(beforeRaw);
  if (!Number.isFinite(beforeMs)) return { ok: false, error: "before must be an ISO 8601 time with a timezone, e.g. 2026-12-18T00:00:00.000Z (write '+' as %2B)" };
  if (beforeMs > nowMs + FUTURE_SLACK_MS) return { ok: false, error: "before must not be in the future" };
  return { ok: true, after, limit, beforeMs, beforeIso: new Date(beforeMs).toISOString(), beforeWasGiven: true };
}

export type BatchCandidate = { user_id: string; confirmedAtMs: number };

export type BatchSelection<T extends BatchCandidate> = {
  /** 기준 시각 안의 전체 대상(user_id 오름차순) */
  eligible: T[];
  /** 이번 호출이 보낼 구간 */
  segment: T[];
  /** 기준 시각 이후에 인증해서 빠진 수 */
  afterBaseline: number;
  /** 이 구간 뒤에 남은 대상 수 */
  remaining: number;
  /** 다음 호출의 `after` — 남은 대상이 없으면 null */
  nextAfter: string | null;
};

const byUserId = (a: BatchCandidate, b: BatchCandidate) => (a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0);

/** user_id 는 비교 전에 모두 소문자로 가정한다(Supabase 는 소문자 uuid 를 준다). 입력 순서와 무관하게 같은 결과가 나온다. */
export function selectSegment<T extends BatchCandidate>(
  candidates: readonly T[],
  opts: { after: string | null; beforeMs: number; limit: number }
): BatchSelection<T> {
  const inBaseline = candidates.filter((c) => c.confirmedAtMs <= opts.beforeMs);
  const eligible = [...inBaseline].sort(byUserId);
  const rest = opts.after === null ? eligible : eligible.filter((c) => c.user_id > (opts.after as string));
  const segment = rest.slice(0, opts.limit);
  const remaining = rest.length - segment.length;
  return {
    eligible,
    segment,
    afterBaseline: candidates.length - inBaseline.length,
    remaining,
    nextAfter: remaining > 0 && segment.length > 0 ? segment[segment.length - 1].user_id : null,
  };
}

// ─────────────── 발송 결과 요약(법무 3차 R2) ───────────────

export type SendAttempt = { user_id: string; ok: boolean; status: number };
export type StopReason = "rate_limited" | "time_budget";

/**
 * 한 건을 보낸 직후 루프를 멈출지 판단한다.
 *   · Resend 가 429(한도·속도 제한)를 주면 즉시 멈춘다 — 더 보내도 같은 429 만 쌓이고, 하루 한도가 찼다면 다른 서비스 메일(가입 인증 등)까지 막는다.
 *   · 경과 시간이 예산(TERMS_NOTICE_TIME_BUDGET_MS)을 넘으면 멈춘다 — 라우트가 maxDuration 에 잘려 응답을 못 주는 것보다, 스스로 멈춰 어디까지 갔는지 알려 주는 편이 낫다.
 */
export function stopReasonAfter(status: number, elapsedMs: number): StopReason | null {
  if (status === 429) return "rate_limited";
  if (elapsedMs >= TERMS_NOTICE_TIME_BUDGET_MS) return "time_budget";
  return null;
}

export type SendSummary = {
  sent: number;
  /** 시도했지만 실패한 수 */
  failed: number;
  /** 중간에 멈춰서 시도하지 않은 수 */
  not_attempted: number;
  failed_user_ids: string[];
  stopped: StopReason | null;
  /**
   * 다음 호출의 `after`.
   *   · 실패·미시도가 없으면 구간 끝 user_id(남은 대상이 없으면 null).
   *   · 있으면 '앞에서부터 끊김 없이 성공한 마지막 user_id'. 첫 건부터 실패면 이번 호출의 `after` 그대로 — 그 값이 null(처음부터)이면
   *     null 이어도 끝이 아니다. 끝인지는 `finished` 로만 판단한다.
   */
  next_after: string | null;
  /** 구간을 모두 성공했고 남은 대상도 없을 때만 true — 이때만 약관 고지 발송이 끝난 것 */
  finished: boolean;
  /** 실패한 건 '뒤에' 성공한 건이 있다(앞에서부터 연속이 끊김) */
  gap_after_failure: boolean;
  warning: string | null;
};

/**
 * 구간 발송 결과를 한 번에 요약한다. 발송 루프는 구간의 앞에서부터 차례로 시도하고, 멈추면 그 뒤는 시도하지 않는다.
 * @param inputAfter 이번 호출의 `after`(커서 입력값)
 * @param segment 이번에 보내려던 구간(순서 그대로)
 * @param attempts 시도한 결과(구간의 앞부분과 같은 순서)
 * @param remaining 이 구간 뒤에 남은 대상 수
 * @param stopped 루프가 멈춘 이유(없으면 null)
 */
export function summarizeSend(opts: {
  inputAfter: string | null;
  segment: readonly { user_id: string }[];
  attempts: readonly SendAttempt[];
  remaining: number;
  stopped: StopReason | null;
}): SendSummary {
  const { inputAfter, segment, attempts, remaining } = opts;
  const failedIds = attempts.filter((a) => !a.ok).map((a) => a.user_id);
  const sent = attempts.length - failedIds.length;
  const notAttempted = segment.length - attempts.length;
  // 마지막 건까지 다 보낸 뒤 시간이 넘은 것은 '멈춤'이 아니다 — 남긴 사람이 없다
  const stopped = opts.stopped === "time_budget" && notAttempted === 0 ? null : opts.stopped;

  let contiguous = 0;
  while (contiguous < attempts.length && attempts[contiguous].ok) contiguous += 1;
  const gap = attempts.slice(contiguous).some((a) => a.ok);

  const clean = failedIds.length === 0 && notAttempted === 0;
  const lastOfSegment = segment.length > 0 ? segment[segment.length - 1].user_id : null;
  const nextAfter = clean
    ? remaining > 0 ? lastOfSegment : null
    : contiguous > 0 ? segment[contiguous - 1].user_id : inputAfter;

  let warning: string | null = null;
  if (gap) {
    warning =
      "실패한 사람 뒤에 성공한 사람이 있다 — next_after 는 앞에서부터 이어서 성공한 마지막 사람까지만 가리킨다. " +
      "24시간 안에 이 next_after 로 다시 부르면 실패한 사람만 새로 가고 이미 보낸 사람은 같은 Idempotency-Key 라 다시 가지 않는다. 24시간이 지나면 중복 발송된다.";
  } else if (!clean) {
    warning = "일부가 가지 않았다 — 24시간 안에 next_after 로 다시 부르면 가지 않은 사람부터 이어서 간다.";
  }
  if (stopped === "rate_limited") warning = `Resend 가 429(한도)를 줘서 멈췄다. 한도가 풀린 뒤(하루 한도면 다음 날 이후) next_after 로 이어 간다. ${warning ?? ""}`.trim();
  if (stopped === "time_budget") warning = `시간 예산을 넘겨 스스로 멈췄다. ${warning ?? ""}`.trim();

  return {
    sent,
    failed: failedIds.length,
    not_attempted: notAttempted,
    failed_user_ids: failedIds,
    stopped,
    next_after: nextAfter,
    finished: clean && remaining === 0,
    gap_after_failure: gap,
    warning,
  };
}

// ─────────────── 라우트 하드닝(법무 3차 R5·R8·R10) ───────────────

/**
 * 발송 주소 고르기(R5): 현재 인증된 주소(auth.users.email)를 우선하고, 없을 때만 가입 때 값(profiles.email)을 쓴다.
 * 이메일을 바꾼 회원에게 예전 주소로 고지가 가면 고지가 안 간 것과 같다.
 */
export function pickNoticeEmail(authEmail: string | null | undefined, profileEmail: string | null | undefined): string {
  const auth = (authEmail ?? "").trim();
  if (auth) return auth;
  return (profileEmail ?? "").trim();
}

/**
 * 'Authorization: Bearer <secret>' 비교(R10). 글자 하나씩 비교하다 멈추는 !== 대신 일정 시간 비교를 쓴다.
 * 길이가 다르면 바로 거절한다(길이는 비밀이 아니다). 비밀이 비어 있으면 항상 거절 — 서버 설정 누락으로 열리지 않는다.
 */
export function isBearerAuthorized(authHeader: string | null | undefined, secret: string | undefined): boolean {
  if (!secret || !authHeader) return false;
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  const received = Buffer.from(authHeader, "utf8");
  return expected.length === received.length && timingSafeEqual(expected, received);
}

/** 이메일처럼 생긴 부분을 maskEmail 로 가린다 — Resend 오류 본문처럼 남의 서비스가 준 글을 응답·로그에 실을 때(R10) */
export function redactEmails(text: string): string {
  return text.replace(/[^\s"'<>()[\]{},;:\\@]+@[^\s"'<>()[\]{},;:\\@]+\.[^\s"'<>()[\]{},;:\\@]+/g, (found) => {
    // 문장 끝 마침표는 도메인에 포함하지 않는다
    const trailing = /[.!?]+$/.exec(found)?.[0] ?? "";
    return maskEmail(trailing ? found.slice(0, -trailing.length) : found) + trailing;
  });
}

export type PagedRead<T> =
  | { ok: true; rows: T[] }
  | { ok: false; reason: "query_failed"; message: string }
  | { ok: false; reason: "too_many_pages" };

/**
 * 한 번에 최대 1000행만 주는 조회(PostgREST 기본 상한)를 끝까지 읽는다(R8). 순서가 고정된 조회(.order("id"))여야 한다 —
 * 순서 없이 range 를 넘기면 행이 건너뛰어지거나 겹친다. 마지막 쪽이 가득 차 있으면 다음 쪽을 한 번 더 읽는다
 * (정확히 1000행일 때 다음 쪽이 비어 있어야 끝난다). maxPages 를 넘으면 잘린 목록으로 진행하지 않고 실패로 돌려준다.
 */
export async function readAllPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  opts: { pageSize?: number; maxPages?: number } = {}
): Promise<PagedRead<T>> {
  const pageSize = opts.pageSize ?? 1000;
  const maxPages = opts.maxPages ?? 50;
  const rows: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) return { ok: false, reason: "query_failed", message: error.message };
    const got = data ?? [];
    rows.push(...got);
    if (got.length < pageSize) return { ok: true, rows };
  }
  return { ok: false, reason: "too_many_pages" };
}

/** 응답·로그에 메일 원문을 싣지 않기 위한 가림 — 앞 두 글자와 도메인만 남긴다 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0) return "***";
  return `${email.slice(0, Math.min(2, at))}***${email.slice(at)}`;
}
