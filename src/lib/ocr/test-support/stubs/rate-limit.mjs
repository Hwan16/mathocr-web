// 가짜 분당 한도 — 부른 키·한도를 기록하고 시험이 정한 결과를 돌려준다.
export async function checkRateLimit(key, limit, windowMs) {
  const h = globalThis.__ocrRouteHarness;
  h.events.push({ type: "checkRateLimit", key, limit, windowMs });
  return h.rateLimit;
}
