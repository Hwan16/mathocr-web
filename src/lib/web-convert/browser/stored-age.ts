// 보관한 기록의 나이 — 시계가 뒤로 가거나 기록 시각이 미래면 만료 검사가 모두 통과해 버린다(N7).
// 지금보다 5분 넘게 미래인 기록은 시계가 어긋났거나 이상한 기록이라 만료로 본다(5분 안의 어긋남은 탭 사이 시각 차이로 허용).

export const CLOCK_SKEW_MS = 5 * 60 * 1000;

/** 기록 시각이 숫자가 아니거나 지금보다 5분 넘게 미래 */
export function isFromFuture(time: number, now: number): boolean {
  return !Number.isFinite(time) || time - now > CLOCK_SKEW_MS;
}

/** 기록 시각(time)이 지금(now) 기준 ttl 보다 오래됐거나 미래 — 만료 */
export function isStale(time: number, ttlMs: number, now: number): boolean {
  return isFromFuture(time, now) || now - time > ttlMs;
}
