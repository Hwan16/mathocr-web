// 웹 변환 요청의 출처(Origin) 확인 — 설계서 §2-3 공통 규칙.
// 상태를 바꾸는 웹 변환 POST 는 우리 화면에서 온 것만 받는다. sendBeacon 의 text/plain 본문은 다른 사이트의
// 폼도 보낼 수 있는 형식이라 이 확인이 반드시 앞에 있어야 한다.
// 기존 라우트에는 넣지 않는다 — 앱(Bearer) 요청에는 Origin 이 없다.

const PRODUCTION_ORIGINS = ["https://mathocr.ai.kr", "https://www.mathocr.ai.kr"];
const DEV_ORIGIN = "http://localhost:3000";

export function allowedWebOrigins(): string[] {
  const extra = (process.env.WEB_CONVERT_EXTRA_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, "").toLowerCase())
    .filter(Boolean);
  const dev = process.env.NODE_ENV === "production" ? [] : [DEV_ORIGIN];
  return [...PRODUCTION_ORIGINS, ...dev, ...extra];
}

/** Origin 이 허용 목록에 있고, Sec-Fetch-Site 가 있으면 same-origin 일 때만 true. */
export function isAllowedWebOrigin(headers: Headers): boolean {
  const origin = headers.get("origin");
  if (!origin || !allowedWebOrigins().includes(origin)) return false;
  const site = headers.get("sec-fetch-site");
  return site === null || site === "same-origin";
}
