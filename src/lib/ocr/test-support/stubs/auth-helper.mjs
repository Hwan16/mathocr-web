// 가짜 로그인 확인 — 시험이 정한 사용자(없으면 null)를 돌려준다.
// 앱 AI 프록시 라우트는 앱 토큰(Bearer) 전용이라 getBearerAuthUser 만 둔다(W16) —
// 라우트가 쿠키도 받는 getAuthUser 로 되돌아가면 import 가 깨져 시험이 실패한다.
export async function getBearerAuthUser() {
  const h = globalThis.__ocrRouteHarness;
  h.events.push({ type: "getBearerAuthUser" });
  return h.user;
}
