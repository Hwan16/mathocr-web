// 가짜 장애 기록 저장소 — markProviderOutage 에 넘어온 원인 문구만 기록한다.
export async function markProviderOutage(detail) {
  globalThis.__ocrRouteHarness.events.push({ type: "markProviderOutage", detail });
}
