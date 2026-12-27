// 가짜 OCR 방어 모듈 — 비용 추정·단가 같은 순수 함수는 진짜를 그대로 쓰고,
// Redis·메일에 닿는 상한·적립·로그만 기록용 가짜로 바꾼다.
import * as real from "../../../ocr-guard.ts";

export * from "../../../ocr-guard.ts";

const h = () => globalThis.__ocrRouteHarness;

// 시험용 지시문(앱 원문을 공개 저장소에 싣지 않으려고)은 표로 분류하고, 나머지는 진짜 해시 대조.
export function systemPromptInfo(system) {
  const table = h().promptTable;
  return table.has(system) ? table.get(system) : real.systemPromptInfo(system);
}

export async function checkAndCountUserCall(provider, userId) {
  h().events.push({ type: "checkAndCountUserCall", provider, userId });
  return h().callCheck;
}

export async function isDailyCostBlocked(provider) {
  h().events.push({ type: "isDailyCostBlocked", provider });
  return h().costGate;
}

export async function recordCost(provider, usd) {
  h().events.push({ type: "recordCost", provider, usd });
}

// 진짜 logOcrUsage 는 {tag, at, ...entry} 를 JSON 한 줄로 찍는다 — 필드 순서까지 같아야
// 로그가 같으므로 entry 를 JSON 문자열 그대로 남긴다.
export function logOcrUsage(entry) {
  h().events.push({ type: "log", json: JSON.stringify(entry) });
}
