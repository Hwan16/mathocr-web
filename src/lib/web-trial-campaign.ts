// 웹 변환 안내 + 20크레딧 캠페인(2027-01)의 규칙 — DB·메일·환경변수를 읽지 않는 순수 함수와 상수.
// 라우트: api/admin/web-trial-announce, 시험: web-trial-campaign.test.ts
//
// 사용자 결정(2026-12-30): 가입하고 변환을 한 번도 안 한 마케팅 동의 회원 25명에게 20크레딧, 1월 31일까지.

/** 메일 Idempotency-Key 앞부분 */
export const WEB_TRIAL_BATCH = "web-trial-2027-01";
export const WEB_TRIAL_CREDITS = 20;
/** 승인받은 인원. 넘으면 한 명에게도 보내지 않는다 */
export const WEB_TRIAL_MAX_RECIPIENTS = 25;
/** 대상 가입 기간 — 25명을 셀 때 쓴 기준(2026-07-01 이후 가입)부터 사용자가 승인한 날 0시 전까지(한국 시각) */
export const WEB_TRIAL_JOINED_FROM = "2026-07-01T00:00:00+09:00";
export const WEB_TRIAL_JOINED_BEFORE = "2026-12-30T00:00:00+09:00";
/** 메일의 '1월 31일까지' — 그날이 끝나는 시각 */
export const WEB_TRIAL_USE_UNTIL = "2027-02-01T00:00:00+09:00";
/** Resend 는 같은 키를 24시간만 기억한다. 지급한 지 이보다 오래됐으면 다시 보내지 않는다(두 번 받는 일 방지) */
export const WEB_TRIAL_RESEND_WINDOW_MS = 20 * 60 * 60 * 1000;
/** 지급한 지 이보다 짧으면 다른 실행이 지금 그 사람에게 보내는 중일 수 있다 — 끼어들지 않는다 */
export const WEB_TRIAL_RESEND_MIN_AGE_MS = 60 * 1000;

const DAY_MS = 86_400_000;

/** 회원마다 하나뿐인 지급 거래 번호 — DB unique 가 두 번 지급을 막는다. admin_grant_ 라 크레딧 내역에 '운영자 지급'으로 보인다 */
export function webTrialTransactionId(userId: string): string {
  return `admin_grant_webtrial202701_${userId}`;
}

/**
 * grant_plan_credits 에 넘길 유효일수. 만료 = 지급 시각 + 일수라, 1월 31일이 다 지날 때까지 쓸 수 있게 올림한다.
 * 이미 기간이 끝났으면 0 — 부르는 쪽이 멈춘다.
 */
export function webTrialValidityDays(nowMs: number): number {
  const left = Date.parse(WEB_TRIAL_USE_UNTIL) - nowMs;
  return left > 0 ? Math.ceil(left / DAY_MS) : 0;
}

export type WebTrialCandidate = {
  role: string | null;
  email: string | null;
  marketingOptIn: boolean | null;
  joinedAt: string;
  emailConfirmed: boolean;
  bannedUntil: string | null;
  conversions: number;
  paidPayments: number;
};

/** 보내면 안 되는 이유. 보내도 되면 null */
export function webTrialExcludeReason(c: WebTrialCandidate, nowMs: number): string | null {
  if (c.role === "admin") return "admin";
  if (c.marketingOptIn !== true) return "no_marketing_consent";
  if (!c.email?.trim()) return "no_email";
  const joined = Date.parse(c.joinedAt);
  if (!(joined >= Date.parse(WEB_TRIAL_JOINED_FROM) && joined < Date.parse(WEB_TRIAL_JOINED_BEFORE))) return "joined_out_of_range";
  if (!c.emailConfirmed) return "unconfirmed";
  if (c.bannedUntil && !(Date.parse(c.bannedUntil) <= nowMs)) return "banned";
  if (c.conversions > 0) return "already_converted";
  if (c.paidPayments > 0) return "paid";
  return null;
}

/** 이미 지급한 회원에게 메일을 다시 보내도 되는가 — 1분 뒤부터 20시간까지만 */
export function canRetryMail(grantedAt: string | null, nowMs: number): boolean {
  if (!grantedAt) return false;
  const age = nowMs - Date.parse(grantedAt);
  return age >= WEB_TRIAL_RESEND_MIN_AGE_MS && age < WEB_TRIAL_RESEND_WINDOW_MS;
}
