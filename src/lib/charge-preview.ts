// 충전 화면(/charge)의 '오늘 충전하면' 미리 보기 계산.
//
// ⚠️ DB 함수 grant_plan_credits(supabase/migrations/0009_credit_validity.sql, schema.sql 7-b)와
//    같은 계산이어야 한다 — 결제 화면에 보이는 숫자가 실제 지급과 다르면 분쟁 거리다.
//    credits    = 이미 만료됐으면 새 충전분만, 아니면 기존 + 새 충전분
//    expires_at = greatest(coalesce(기존 만료일, now), now + 유효기간)
//    DB 함수를 바꾸면 여기와 charge-preview.test.ts도 같이 바꾼다.
// 실제 지급 시각은 결제 승인 시점이라 자정 무렵이면 날짜가 하루 다를 수 있다 — 화면엔 '오늘 충전하면'이라고 쓴다.

export const DAY_MS = 24 * 60 * 60 * 1000;

export type ChargePreview = {
  /** 지금 크레딧이 이미 만료됐나(만료된 크레딧은 충전해도 되살아나지 않는다) */
  expired: boolean;
  /** 충전 후 보유 크레딧 */
  newCredits: number;
  /** 충전 후 만료 시각(ms) */
  newExpMs: number;
  /** 남아 있던 크레딧 중 새 유효기간으로 함께 넘어가는 수(만료됐거나 0이면 0) */
  carried: number;
  /** 지금 만료일이 새 상품의 유효기간보다 늦어서 그대로 유지되나 */
  keepsExpiry: boolean;
};

/** ISO 시각 문자열 → ms. 비었거나 잘못된 값이면 null(= 만료일 없음으로 다룬다, DB의 coalesce와 같은 쪽). */
export function parseTime(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export function previewCharge(
  credits: number,
  expiresAt: string | null,
  plan: { credits: number; validityDays: number },
  nowMs: number
): ChargePreview {
  const expMs = parseTime(expiresAt);
  // DB: expires_at < now() 일 때만 만료(같은 순간은 아직 유효)
  const expired = expMs !== null && expMs < nowMs;
  const planEndMs = nowMs + plan.validityDays * DAY_MS;
  return {
    expired,
    newCredits: expired ? plan.credits : credits + plan.credits,
    newExpMs: Math.max(expMs ?? nowMs, planEndMs),
    carried: !expired && credits > 0 ? credits : 0,
    keepsExpiry: expMs !== null && !expired && expMs >= planEndMs,
  };
}
