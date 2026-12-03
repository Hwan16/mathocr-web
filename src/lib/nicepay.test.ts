// approvePayment 응답 해석 — '결과 모름(null)'과 '판정 가능한 응답'을 가르는 규칙 (묶음 S 리뷰 m-1)
// 실행: npm run test:nicepay  (실제 나이스 호출 없음 — fetch를 가짜로 바꾼다)
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

process.env.NEXT_PUBLIC_NICEPAY_CLIENT_KEY = "test-client";
process.env.NICEPAY_SECRET_KEY = "test-secret";
process.env.NICEPAY_API_BASE = "https://nicepay.invalid";

const { approvePayment } = await import("./nicepay.ts");

const realFetch = globalThis.fetch;
const realError = console.error;
afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
});

function fakeFetch(status: number, body: string) {
  globalThis.fetch = (async () => new Response(body, { status })) as typeof fetch;
  console.error = () => {};
}

test("정상 승인 JSON은 그대로 돌려준다", async () => {
  fakeFetch(200, JSON.stringify({ resultCode: "0000", status: "paid", tid: "t1" }));
  const r = await approvePayment("t1", 19900);
  assert.equal(r?.resultCode, "0000");
});

test("나이스가 거절한 JSON(4xx·resultCode 있음)은 판정 가능한 응답", async () => {
  fakeFetch(400, JSON.stringify({ resultCode: "3011", resultMsg: "카드 한도 초과" }));
  const r = await approvePayment("t1", 19900);
  assert.equal(r?.resultCode, "3011");
});

test("5xx라도 resultCode가 있으면 판정 가능한 응답", async () => {
  fakeFetch(500, JSON.stringify({ resultCode: "9999", resultMsg: "시스템 오류" }));
  const r = await approvePayment("t1", 19900);
  assert.equal(r?.resultCode, "9999");
});

test("게이트웨이 HTML(502)은 결과 모름(null)", async () => {
  fakeFetch(502, "<html><body>Bad Gateway</body></html>");
  assert.equal(await approvePayment("t1", 19900), null);
});

test("resultCode 없는 5xx JSON은 결과 모름(null)", async () => {
  fakeFetch(504, JSON.stringify({ error: "upstream timeout" }));
  assert.equal(await approvePayment("t1", 19900), null);
});

test("resultCode 없는 408·2xx JSON은 결과 모름(null)", async () => {
  fakeFetch(408, JSON.stringify({ error: "request timeout" }));
  assert.equal(await approvePayment("t1", 19900), null);
  fakeFetch(200, "{}");
  assert.equal(await approvePayment("t1", 19900), null);
});

test("resultCode 없는 그 밖의 4xx는 승인 전 거절(객체 그대로, 경고 로그)", async () => {
  fakeFetch(401, JSON.stringify({ error: "unauthorized" }));
  const warns: unknown[] = [];
  const realWarn = console.warn;
  console.warn = (...a: unknown[]) => void warns.push(a);
  try {
    const r = await approvePayment("t1", 19900);
    assert.ok(r && r.resultCode === undefined);
    assert.equal(warns.length, 1);
  } finally {
    console.warn = realWarn;
  }
});

test("JSON이 객체가 아니면(null·배열) 결과 모름(null)", async () => {
  fakeFetch(200, "null");
  assert.equal(await approvePayment("t1", 19900), null);
  fakeFetch(200, "[]");
  assert.equal(await approvePayment("t1", 19900), null);
});

test("연결 실패·시간 초과(예외)는 결과 모름(null)", async () => {
  globalThis.fetch = (async () => {
    throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  }) as typeof fetch;
  console.error = () => {};
  assert.equal(await approvePayment("t1", 19900), null);
});
