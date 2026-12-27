// 가짜 크레딧 게이트 — 시험이 정한 결과를 돌려준다.
export async function ensureUsableCredits(userId) {
  const h = globalThis.__ocrRouteHarness;
  h.events.push({ type: "ensureUsableCredits", userId });
  return h.credit;
}
