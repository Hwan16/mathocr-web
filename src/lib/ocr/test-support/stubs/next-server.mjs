// 가짜 next/server — NextRequest·NextResponse 는 진짜, after() 만 기록해 두고 시험이 직접 실행한다
// (진짜 after 는 Next 요청 문맥 밖에서 부르면 예외를 던진다).
import * as real from "next/server.js";

export const NextRequest = real.NextRequest;
export const NextResponse = real.NextResponse;

export function after(callback) {
  const h = globalThis.__ocrRouteHarness;
  h.events.push({ type: "after" });
  h.afterCallbacks.push(callback);
}
