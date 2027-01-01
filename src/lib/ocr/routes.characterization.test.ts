// 앱 AI 프록시 라우트 3개(/api/ocr/mathpix·gemini-layout·claude)의 특성 시험 (W2, 2026-12-11).
//
// 공급자 호출을 src/lib/ocr/*-call.ts 로 빼기 "전에" 지금 동작을 고정해 두고, 뺀 뒤에도 같은지 본다.
// 회원 앱이 매일 이 라우트로 변환하므로 응답(상태·헤더·본문 바이트)·사용 로그(필드 순서까지)·
// 비용 적립·장애 기록·공급자 요청 본문·시간 상한이 하나라도 달라지면 실패해야 한다.
// 공급자는 가짜 fetch 로 흉내 내고(실호출 없음), Supabase·Redis 에 닿는 모듈은 가짜로 바꾼다
// (test-support/loader.mjs).

import test, { afterEach, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

import type { NextRequest } from "next/server";

import { MODEL_SONNET_4_6, MODEL_SONNET_5_5, estimateClaudeCostUsd } from "../ocr-claude.ts";
import { PROBLEM_PROMPT_SONNET_5_5, SOLUTION_PROMPT_SONNET_5_5 } from "../ocr-prompts.ts";
import {
  CLOCK_START,
  TEST_USER_ID,
  type FakeReply,
  type HarnessEvent,
  callGates,
  entryGates,
  harness,
  installHarness,
  jsonParseErrorMessage,
  jsonResponse,
  log,
  networkError,
  postJson,
  recordCost,
  sha256,
  snapshot,
  timeoutError,
} from "./test-support/harness.ts";

register("./test-support/loader.mjs", import.meta.url);

type RouteHandler = (request: NextRequest) => Promise<Response>;
const asRoute = (mod: { POST: unknown }) => mod.POST as RouteHandler;
const mathpixPOST = asRoute(await import("../../app/api/ocr/mathpix/route.ts"));
const geminiPOST = asRoute(await import("../../app/api/ocr/gemini-layout/route.ts"));
const claudePOST = asRoute(await import("../../app/api/ocr/claude/route.ts"));

let restore: () => void = () => {};
beforeEach(() => {
  restore = installHarness();
});
afterEach(() => {
  restore();
});

async function call(route: RouteHandler, request: Request, replies: FakeReply[] = []) {
  const h = harness();
  h.replies.push(...replies);
  const response = await snapshot(await route(request as unknown as NextRequest));
  assert.equal(h.replies.length, 0, "준비한 가짜 응답이 모두 쓰여야 한다");
  return { response, events: h.events };
}

// ─────────────────────────────── Mathpix ───────────────────────────────

const PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
// 옛 앱은 구분자·rm_spaces 를 직접 보낸다 — 서버는 받아 주되 무시하고 고정값을 보낸다
const MATHPIX_REQUEST = {
  src: PNG_DATA_URL,
  formats: ["text", "data"],
  math_inline_delimiters: ["\\(", "\\)"],
  math_display_delimiters: ["\\[", "\\]"],
  rm_spaces: false,
};
const MATHPIX_FETCH: HarnessEvent = {
  type: "fetch",
  url: "https://api.mathpix.com/v3/text",
  method: "POST",
  headers: { app_id: "test-app-id", app_key: "test-app-key", "Content-Type": "application/json" },
  body: JSON.stringify({
    src: PNG_DATA_URL,
    formats: ["text", "data"],
    math_inline_delimiters: ["$", "$"],
    math_display_delimiters: ["$$", "$$"],
    rm_spaces: true,
    metadata: { improve_mathpix: false },
  }),
  timeoutMs: null,
  initKeys: ["body", "headers", "method"],
};
const MATHPIX_PREFIX = [...entryGates("ocr:mathpix", 60), ...callGates("mathpix")];
const mathpixRequest = (body: unknown = MATHPIX_REQUEST) => postJson("/api/ocr/mathpix", body);

describe("POST /api/ocr/mathpix", () => {
  test("성공 — 고정 옵션으로 보내고 건당 비용 적립·로그 후 응답을 그대로 전달", async () => {
    const data = { request_id: "r-1", text: "넓이는 $x^2$ 이다", confidence: 0.98, is_printed: true };
    const { response, events } = await call(mathpixPOST, mathpixRequest(), [
      { status: 200, json: data, delayMs: 1200 },
    ]);
    assert.deepEqual(response, jsonResponse(200, data));
    assert.deepEqual(events, [
      ...MATHPIX_PREFIX,
      MATHPIX_FETCH,
      recordCost("mathpix", 0.002),
      log({ provider: "mathpix", user_id: TEST_USER_ID, ok: true, status: 200, duration_ms: 1200, est_cost_usd: 0.002 }),
    ]);
  });

  test("200 인데 error 필드(인식 불가)도 성공처럼 적립하고 그대로 전달", async () => {
    const data = { error: "Image has no content", error_info: { id: "image_no_content" } };
    const { response, events } = await call(mathpixPOST, mathpixRequest(), [
      { status: 200, json: data, delayMs: 400 },
    ]);
    assert.deepEqual(response, jsonResponse(200, data));
    assert.deepEqual(events, [
      ...MATHPIX_PREFIX,
      MATHPIX_FETCH,
      recordCost("mathpix", 0.002),
      log({ provider: "mathpix", user_id: TEST_USER_ID, ok: true, status: 200, duration_ms: 400, est_cost_usd: 0.002 }),
    ]);
  });

  for (const [status, upstream, message] of [
    [400, { error: "Invalid src", error_info: { id: "image_decode_error" } }, "Invalid src"],
    [401, { message: "unauthorized" }, "Mathpix API 오류 (HTTP 401)"],
    [429, { error: "Too many requests" }, "Too many requests"],
    [503, { error: "Service unavailable" }, "Service unavailable"],
  ] as const) {
    test(`공급자 HTTP ${status} — 상태 그대로, 비용 적립 없이 실패 로그`, async () => {
      const { response, events } = await call(mathpixPOST, mathpixRequest(), [
        { status, json: upstream, delayMs: 300 },
      ]);
      assert.deepEqual(response, jsonResponse(status, { error: message }));
      assert.deepEqual(events, [
        ...MATHPIX_PREFIX,
        MATHPIX_FETCH,
        log({ provider: "mathpix", user_id: TEST_USER_ID, ok: false, status, duration_ms: 300 }),
      ]);
    });
  }

  test("공급자 본문이 JSON 이 아님(앞단 502 페이지) — 500 프록시 오류, 로그·적립 없음", async () => {
    const html = "<html><body>Bad Gateway</body></html>";
    const { response, events } = await call(mathpixPOST, mathpixRequest(), [{ status: 502, text: html }]);
    assert.deepEqual(response, jsonResponse(500, { error: `프록시 오류: ${await jsonParseErrorMessage(html)}` }));
    assert.deepEqual(events, [...MATHPIX_PREFIX, MATHPIX_FETCH]);
  });

  for (const [label, error, message] of [
    ["연결 실패", networkError(), "fetch failed"],
    ["시간 초과", timeoutError(), "The operation was aborted due to timeout"],
  ] as const) {
    test(`${label} — 500 프록시 오류, 로그·적립 없음`, async () => {
      const { response, events } = await call(mathpixPOST, mathpixRequest(), [{ error, delayMs: 30_000 }]);
      assert.deepEqual(response, jsonResponse(500, { error: `프록시 오류: ${message}` }));
      assert.deepEqual(events, [...MATHPIX_PREFIX, MATHPIX_FETCH]);
    });
  }

  test("앞단 게이트(로그인·분당 한도·크레딧·키·본문·일일 상한)는 그대로", async () => {
    harness().user = null;
    let r = await call(mathpixPOST, mathpixRequest());
    assert.deepEqual(r.response, jsonResponse(401, { error: "인증되지 않았습니다." }));
    assert.deepEqual(r.events, [{ type: "getBearerAuthUser" }]);
    restore();

    restore = installHarness();
    harness().rateLimit = { allowed: false, remaining: 0, retryAfter: 17 };
    r = await call(mathpixPOST, mathpixRequest());
    assert.deepEqual(
      r.response,
      jsonResponse(429, { error: "잠시 후 다시 시도해주세요. (분당 시도 횟수 초과)" }, [["retry-after", "17"]])
    );
    restore();

    restore = installHarness();
    harness().credit = { ok: false, status: 402, message: "크레딧이 부족합니다." };
    r = await call(mathpixPOST, mathpixRequest());
    assert.deepEqual(r.response, jsonResponse(402, { error: "크레딧이 부족합니다." }));
    restore();

    restore = installHarness();
    delete process.env.MATHPIX_APP_KEY;
    r = await call(mathpixPOST, mathpixRequest());
    assert.deepEqual(r.response, jsonResponse(500, { error: "Mathpix API 키가 설정되지 않았습니다." }));
    assert.deepEqual(r.events, entryGates("ocr:mathpix", 60));
    restore();

    restore = installHarness();
    r = await call(mathpixPOST, mathpixRequest("{not json"));
    assert.deepEqual(r.response, jsonResponse(400, { error: "요청 JSON을 읽을 수 없습니다." }));
    r = await call(mathpixPOST, mathpixRequest({ ...MATHPIX_REQUEST, ocr: ["math"] }));
    assert.deepEqual(r.response, jsonResponse(400, { error: "허용되지 않은 요청 필드입니다: ocr" }));
    r = await call(mathpixPOST, mathpixRequest({ ...MATHPIX_REQUEST, src: "https://example.com/a.png" }));
    assert.deepEqual(r.response, jsonResponse(400, { error: "src는 data: URL만 사용할 수 있습니다." }));
    r = await call(mathpixPOST, mathpixRequest({ ...MATHPIX_REQUEST, src: `data:image/png;base64,${"A".repeat(2_800_001)}` }));
    assert.deepEqual(
      r.response,
      jsonResponse(413, { error: "이미지 크기가 너무 큽니다. 2MB 이하 이미지로 다시 시도해주세요." })
    );
    restore();

    restore = installHarness();
    harness().callCheck = { allowed: false, count: 801, limit: 800 };
    r = await call(mathpixPOST, mathpixRequest());
    assert.deepEqual(r.response, jsonResponse(429, { error: "오늘 처리 가능한 횟수를 초과했습니다. 내일 다시 시도해주세요." }));
    assert.deepEqual(r.events, [
      ...entryGates("ocr:mathpix", 60),
      { type: "checkAndCountUserCall", provider: "mathpix", userId: TEST_USER_ID },
      log({ provider: "mathpix", user_id: TEST_USER_ID, ok: false, status: 429, duration_ms: 0, blocked_reason: "user_daily_call_limit" }),
    ]);
    restore();

    restore = installHarness();
    harness().costGate = { blocked: true, spentUsd: 10, limitUsd: 10 };
    r = await call(mathpixPOST, mathpixRequest());
    assert.deepEqual(
      r.response,
      jsonResponse(503, { error: "일일 처리 한도에 도달했습니다. 내일 다시 시도해주세요. 문의: aimathocr.official@gmail.com" })
    );
    assert.deepEqual(r.events, [
      ...MATHPIX_PREFIX,
      log({ provider: "mathpix", user_id: TEST_USER_ID, ok: false, status: 503, duration_ms: 0, blocked_reason: "daily_cost_limit" }),
    ]);
  });
});

// ─────────────────────────── Gemini 자동 영역 인식 ───────────────────────────

const GEMINI_IMAGE = { media_type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB" };
// 레이아웃 지시문·응답 스키마·이미지를 포함한 Gemini 요청 본문 전체의 SHA-256 (분리 전 값으로 고정 —
// 라우트 소스의 지시문·스키마로 본문을 따로 조립해 같은 값이 나오는 것을 확인했다)
const GEMINI_BODY_SHA256 = "cd8d5f731be53e2f9ed921692a849846c26f5d10da0cc93578628580857ce9a6";
// 레이아웃 지시문(LAYOUT_PROMPT) 본문의 SHA-256 — 지시문은 한 글자도 바뀌면 안 된다
const LAYOUT_PROMPT_SHA256 = "da280715f0aa723f37d35401dbdd116b42709ef272625fbbeec4141c0b1b6244";
const GEMINI_FETCH: HarnessEvent = {
  type: "fetch",
  url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent",
  method: "POST",
  headers: { "x-goog-api-key": "test-gemini-key", "Content-Type": "application/json" },
  body: `sha256:${GEMINI_BODY_SHA256}`,
  timeoutMs: null,
  initKeys: ["body", "headers", "method"],
};
const GEMINI_PREFIX = [...entryGates("ocr:gemini", 30), ...callGates("gemini")];
const GEMINI_FIXED_500 = "자동 인식 서버에 일시적인 문제가 발생했습니다. 잠시 후 다시 시도해주세요.";
const GEMINI_CONFIG_500 = "자동 인식 서버 설정에 문제가 있습니다. 잠시 후 다시 시도해주세요.";
const GEMINI_CONSERVATIVE_USD = 0.123; // 입력 2,000 + 출력 상한 16,000 토큰
const geminiRequest = () => postJson("/api/ocr/gemini-layout", { image: GEMINI_IMAGE });

function hashFetchBodies(events: HarnessEvent[]): HarnessEvent[] {
  return events.map((event) =>
    event.type === "fetch" ? { ...event, body: `sha256:${sha256(String(event.body))}` } : event
  );
}

function geminiReply(text: string | null, usage?: Record<string, number>, delayMs = 2500): FakeReply {
  return {
    status: 200,
    delayMs,
    json: {
      candidates: text === null ? [] : [{ content: { parts: [{ text }], role: "model" }, finishReason: "STOP" }],
      ...(usage ? { usageMetadata: usage } : {}),
      modelVersion: "gemini-3.6-flash",
    },
  };
}

const LAYOUT_TEXT = JSON.stringify({
  problems: [
    { label: "1", box_2d: [10, 20, 300, 480], figures: [[50, 60, 200, 300]] },
    {
      label: "서술형 2 — 아주 긴 라벨은 스무 글자에서 잘린다",
      box_2d: [-5, 500.4, 1200, 990],
      figures: [[1, 2, 3], "x", [100, 600, 90, 700]],
    },
    { label: 3, box_2d: [0, 0, 0, 0], figures: [] },
    "junk",
  ],
});
const LAYOUT_PROBLEMS = [
  { label: "1", box_2d: [10, 20, 300, 480], figures: [[50, 60, 200, 300]] },
  { label: "서술형 2 — 아주 긴 라벨은 스무 ", box_2d: [0, 500, 1000, 990], figures: [] }, // 20자에서 자름
];

describe("POST /api/ocr/gemini-layout", () => {
  test("요청 본문(지시문·스키마·이미지)은 분리 전과 바이트까지 같다", async () => {
    const { events } = await call(geminiPOST, geminiRequest(), [geminiReply(LAYOUT_TEXT, { promptTokenCount: 1 })]);
    const fetchEvent = events.find((event) => event.type === "fetch");
    assert.ok(fetchEvent);
    const body = JSON.parse(String(fetchEvent.body));
    assert.equal(sha256(body.contents[0].parts[1].text), LAYOUT_PROMPT_SHA256);
    assert.deepEqual(body.contents[0].parts[0], {
      inline_data: { mime_type: GEMINI_IMAGE.media_type, data: GEMINI_IMAGE.data },
    });
    assert.deepEqual(body.generationConfig.maxOutputTokens, 16_000);
    assert.equal(body.generationConfig.responseMimeType, "application/json");
    assert.equal(sha256(String(fetchEvent.body)), GEMINI_BODY_SHA256);
  });

  test("성공 — 결과를 검사·정규화해 돌려주고, 비용 적립·로그·사용 기록(after)", async () => {
    const usage = { promptTokenCount: 1500, candidatesTokenCount: 300, thoughtsTokenCount: 200 };
    const { response, events } = await call(geminiPOST, geminiRequest(), [geminiReply(LAYOUT_TEXT, usage)]);
    assert.deepEqual(
      response,
      jsonResponse(200, { problems: LAYOUT_PROBLEMS, usage: { input_tokens: 1500, output_tokens: 500 } })
    );
    assert.deepEqual(hashFetchBodies(events), [
      ...GEMINI_PREFIX,
      GEMINI_FETCH,
      recordCost("gemini", 0.006),
      log({
        provider: "gemini", user_id: TEST_USER_ID, ok: true, status: 200, duration_ms: 2500,
        est_cost_usd: 0.006, input_tokens: 1500, output_tokens: 500,
      }),
      { type: "after" },
    ]);
    const h = harness();
    await Promise.all(h.afterCallbacks.map((callback) => callback()));
    assert.deepEqual(h.events.slice(-1), [
      { type: "db.insert", table: "auto_detect_usage", row: { user_id: TEST_USER_ID, problem_count: 2, figure_count: 1 } },
    ]);
  });

  test("사용 기록 insert 실패는 로그만 남긴다", async () => {
    harness().insertError = { message: "relation does not exist" };
    await call(geminiPOST, geminiRequest(), [geminiReply(LAYOUT_TEXT, { promptTokenCount: 10 })]);
    const h = harness();
    await Promise.all(h.afterCallbacks.map((callback) => callback()));
    assert.deepEqual(h.events.slice(-2), [
      { type: "db.insert", table: "auto_detect_usage", row: { user_id: TEST_USER_ID, problem_count: 2, figure_count: 1 } },
      { type: "console.error", args: ["[gemini-layout] usage insert failed", { message: "relation does not exist" }] },
    ]);
  });

  test("성공인데 usageMetadata 가 없으면 최악치로 보수 적립", async () => {
    const { response, events } = await call(geminiPOST, geminiRequest(), [geminiReply(LAYOUT_TEXT)]);
    assert.deepEqual(response, jsonResponse(200, { problems: LAYOUT_PROBLEMS, usage: { input_tokens: 0, output_tokens: 0 } }));
    assert.deepEqual(hashFetchBodies(events), [
      ...GEMINI_PREFIX,
      GEMINI_FETCH,
      recordCost("gemini", GEMINI_CONSERVATIVE_USD),
      log({
        provider: "gemini", user_id: TEST_USER_ID, ok: true, status: 200, duration_ms: 2500,
        est_cost_usd: GEMINI_CONSERVATIVE_USD, input_tokens: 0, output_tokens: 0,
      }),
      { type: "after" },
    ]);
  });

  for (const [status, clientStatus, clientMessage] of [
    [429, 429, "요청이 많아 잠시 후 다시 시도해주세요."],
    [503, 502, "자동 인식 서버에 일시적인 문제가 발생했습니다. 잠시 후 다시 시도해주세요."],
    [400, 502, "자동 인식 서버에 일시적인 문제가 발생했습니다. 잠시 후 다시 시도해주세요."],
  ] as const) {
    test(`공급자 HTTP ${status} — 고정 문구 ${clientStatus}, 원문은 서버 로그에만`, async () => {
      const upstreamMessage = `upstream ${status} for gemini-3.6-flash`;
      const { response, events } = await call(geminiPOST, geminiRequest(), [
        { status, json: { error: { code: status, message: upstreamMessage, status: "X" } }, delayMs: 700 },
      ]);
      assert.deepEqual(response, jsonResponse(clientStatus, { error: clientMessage }));
      assert.deepEqual(hashFetchBodies(events), [
        ...GEMINI_PREFIX,
        GEMINI_FETCH,
        recordCost("gemini", 0),
        { type: "console.error", args: ["[gemini-layout] upstream error", { status, message: upstreamMessage }] },
        log({ provider: "gemini", user_id: TEST_USER_ID, ok: false, status, duration_ms: 700, est_cost_usd: 0 }),
      ]);
    });
  }

  test("공급자 오류에 사용량이 실려 오면 그만큼 적립", async () => {
    const { events } = await call(geminiPOST, geminiRequest(), [
      { status: 500, json: { error: { message: 42 }, usageMetadata: { promptTokenCount: 1000 } }, delayMs: 100 },
    ]);
    assert.deepEqual(hashFetchBodies(events).slice(-3), [
      recordCost("gemini", 0.0015),
      { type: "console.error", args: ["[gemini-layout] upstream error", { status: 500, message: null }] },
      log({ provider: "gemini", user_id: TEST_USER_ID, ok: false, status: 500, duration_ms: 100, est_cost_usd: 0.0015 }),
    ]);
  });

  test("200 인데 본문이 JSON 이 아님 — 보수 적립 후 고정 문구 500", async () => {
    const html = "<html>oops</html>";
    const { response, events } = await call(geminiPOST, geminiRequest(), [{ status: 200, text: html }]);
    assert.deepEqual(response, jsonResponse(500, { error: GEMINI_FIXED_500 }));
    assert.deepEqual(hashFetchBodies(events), [
      ...GEMINI_PREFIX,
      GEMINI_FETCH,
      recordCost("gemini", GEMINI_CONSERVATIVE_USD),
      { type: "console.error", args: ["[gemini-layout] proxy error", { error: await jsonParseErrorMessage(html) }] },
    ]);
  });

  test("오류 상태 + JSON 아닌 본문 — 적립 없이 고정 문구 500", async () => {
    const html = "<html>bad gateway</html>";
    const { response, events } = await call(geminiPOST, geminiRequest(), [{ status: 502, text: html }]);
    assert.deepEqual(response, jsonResponse(500, { error: GEMINI_FIXED_500 }));
    assert.deepEqual(hashFetchBodies(events), [
      ...GEMINI_PREFIX,
      GEMINI_FETCH,
      { type: "console.error", args: ["[gemini-layout] proxy error", { error: await jsonParseErrorMessage(html) }] },
    ]);
  });

  for (const [label, error, message] of [
    ["연결 실패", networkError(), "fetch failed"],
    ["시간 초과", timeoutError(), "The operation was aborted due to timeout"],
  ] as const) {
    test(`${label} — 고정 문구 500, 원문은 서버 로그에만`, async () => {
      const { response, events } = await call(geminiPOST, geminiRequest(), [{ error }]);
      assert.deepEqual(response, jsonResponse(500, { error: GEMINI_FIXED_500 }));
      assert.deepEqual(hashFetchBodies(events), [
        ...GEMINI_PREFIX,
        GEMINI_FETCH,
        { type: "console.error", args: ["[gemini-layout] proxy error", { error: message }] },
      ]);
    });
  }

  for (const [label, reply, cost] of [
    ["결과 글이 JSON 이 아님", geminiReply("not json", { promptTokenCount: 1000, candidatesTokenCount: 10 }, 900), 0.001575],
    ["후보 없음(차단)", geminiReply(null, { promptTokenCount: 1000 }, 900), 0.0015],
  ] as const) {
    test(`${label} — 적립 후 502 해석 실패`, async () => {
      const { response, events } = await call(geminiPOST, geminiRequest(), [reply]);
      assert.deepEqual(response, jsonResponse(502, { error: "분석 결과를 해석하지 못했습니다. 다시 시도해주세요." }));
      assert.deepEqual(hashFetchBodies(events), [
        ...GEMINI_PREFIX,
        GEMINI_FETCH,
        recordCost("gemini", cost),
        log({
          provider: "gemini", user_id: TEST_USER_ID, ok: false, status: 502, duration_ms: 900,
          blocked_reason: "unparseable_response", est_cost_usd: cost,
        }),
      ]);
    });
  }

  test("키·모델 설정 오류는 고정 문구 500, 키의 BOM·개행은 지운다", async () => {
    delete process.env.GEMINI_API_KEY;
    let r = await call(geminiPOST, geminiRequest());
    assert.deepEqual(r.response, jsonResponse(500, { error: GEMINI_CONFIG_500 }));
    assert.deepEqual(r.events, [
      ...entryGates("ocr:gemini", 30),
      { type: "console.error", args: ["[gemini-layout] GEMINI_API_KEY not configured"] },
    ]);
    restore();

    restore = installHarness();
    process.env.GEMINI_LAYOUT_MODEL = "gemini-9";
    r = await call(geminiPOST, geminiRequest());
    assert.deepEqual(r.response, jsonResponse(500, { error: GEMINI_CONFIG_500 }));
    assert.deepEqual(r.events, [
      ...entryGates("ocr:gemini", 30),
      { type: "console.error", args: ["[gemini-layout] invalid model config", { error: "Invalid GEMINI_LAYOUT_MODEL: gemini-9" }] },
    ]);
    restore();

    restore = installHarness();
    process.env.GEMINI_API_KEY = "﻿test-gemini-key\r\n";
    process.env.GEMINI_LAYOUT_MODEL = " gemini-3.6-flash ";
    r = await call(geminiPOST, geminiRequest(), [geminiReply(LAYOUT_TEXT, { promptTokenCount: 1 })]);
    assert.equal(r.response.status, 200);
    assert.deepEqual(hashFetchBodies(r.events)[GEMINI_PREFIX.length], GEMINI_FETCH);
  });

  test("본문 검사·일일 상한 게이트는 그대로", async () => {
    let r = await call(geminiPOST, postJson("/api/ocr/gemini-layout", { image: { ...GEMINI_IMAGE, media_type: "image/tiff" } }));
    assert.deepEqual(r.response, jsonResponse(400, { error: "이미지 형식이 올바르지 않습니다." }));
    r = await call(geminiPOST, postJson("/api/ocr/gemini-layout", { image: GEMINI_IMAGE, prompt: "x" }));
    assert.deepEqual(r.response, jsonResponse(400, { error: "허용되지 않은 요청 필드입니다: prompt" }));
    r = await call(geminiPOST, postJson("/api/ocr/gemini-layout", { image: { ...GEMINI_IMAGE, data: "A".repeat(2_800_001) } }));
    assert.deepEqual(
      r.response,
      jsonResponse(413, { error: "이미지 크기가 너무 큽니다. 2MB 이하 이미지로 다시 시도해주세요." })
    );
    restore();

    restore = installHarness();
    harness().callCheck = { allowed: false, count: 201, limit: 200 };
    r = await call(geminiPOST, geminiRequest());
    assert.deepEqual(r.response, jsonResponse(429, { error: "오늘 처리 가능한 횟수를 초과했습니다. 내일 다시 시도해주세요." }));
    assert.deepEqual(r.events.slice(-1), [
      log({ provider: "gemini", user_id: TEST_USER_ID, ok: false, status: 429, duration_ms: 0, blocked_reason: "user_daily_call_limit" }),
    ]);
    restore();

    restore = installHarness();
    harness().costGate = { blocked: true, spentUsd: 20, limitUsd: 20 };
    r = await call(geminiPOST, geminiRequest());
    assert.equal(r.response.status, 503);
    assert.deepEqual(r.events.slice(-1), [
      log({ provider: "gemini", user_id: TEST_USER_ID, ok: false, status: 503, duration_ms: 0, blocked_reason: "daily_cost_limit" }),
    ]);
  });
});

// ─────────────────────────────── Claude ───────────────────────────────

const SYS_PROBLEM = "시험용 현행 문제 지시문";
const SYS_SOLUTION = "시험용 현행 해설 지시문";
const SYS_LEGACY = "시험용 구세대 문제 지시문";
const APP_VERSION = "2.5.1";
const CLAUDE_MESSAGES = [
  {
    role: "user",
    content: [
      { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgoAAAANSUhEUg==" } },
      { type: "text", text: "Mathpix 결과: 넓이는 $x^2$ 이다" },
    ],
  },
];
const ANTHROPIC_HEADERS = {
  "x-api-key": "test-anthropic-key",
  "anthropic-version": "2023-06-01",
  "Content-Type": "application/json",
};
const CLAUDE_PREFIX = [...entryGates("ocr:claude", 60), ...callGates("claude")];

function claudeRequest(
  system = SYS_PROBLEM,
  maxTokens = 4096,
  headers: Record<string, string> = { "x-app-version": APP_VERSION }
) {
  // body.model 은 서버가 무시한다
  return postJson(
    "/api/ocr/claude",
    { system, messages: CLAUDE_MESSAGES, max_tokens: maxTokens, model: "claude-opus-9" },
    headers
  );
}

function cached(text: string) {
  return [{ type: "text", text, cache_control: { type: "ephemeral" } }];
}

function fetch55(timeoutMs: number, prompt = PROBLEM_PROMPT_SONNET_5_5, maxTokens = 8192): HarnessEvent {
  return {
    type: "fetch",
    url: "https://api.anthropic.com/v1/messages",
    method: "POST",
    headers: ANTHROPIC_HEADERS,
    body: JSON.stringify({
      model: MODEL_SONNET_5_5,
      max_tokens: maxTokens,
      system: cached(prompt),
      messages: CLAUDE_MESSAGES,
      output_config: { effort: "high" },
    }),
    timeoutMs,
    initKeys: ["body", "headers", "method", "signal"],
  };
}

function fetch46(timeoutMs: number | null, system = SYS_PROBLEM, maxTokens = 4096): HarnessEvent {
  return {
    type: "fetch",
    url: "https://api.anthropic.com/v1/messages",
    method: "POST",
    headers: ANTHROPIC_HEADERS,
    body: JSON.stringify({ model: MODEL_SONNET_4_6, max_tokens: maxTokens, system: cached(system), messages: CLAUDE_MESSAGES }),
    timeoutMs,
    initKeys: timeoutMs === null ? ["body", "headers", "method"] : ["body", "headers", "method", "signal"],
  };
}

const USAGE_55 = { input_tokens: 1200, output_tokens: 800, cache_creation_input_tokens: 0, cache_read_input_tokens: 5000 };
const USAGE_46 = { input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 3000, cache_read_input_tokens: 0 };
const COST_55 = estimateClaudeCostUsd(USAGE_55, MODEL_SONNET_5_5);
const COST_46 = estimateClaudeCostUsd(USAGE_46, MODEL_SONNET_4_6);

const DATA_55 = {
  id: "msg_55",
  type: "message",
  role: "assistant",
  model: MODEL_SONNET_5_5,
  content: [
    { type: "thinking", thinking: "생각 중", signature: "sig" },
    { type: "text", text: '{"content":["선분 $\\\\mathrm{GE}$ 와 $a<-2$"]}' },
  ],
  stop_reason: "end_turn",
  usage: USAGE_55,
};
// 5.5 응답 마무리: thinking 제거 + 부등호 뒤 음수·로만체 이름 보호
const PAYLOAD_55 = {
  ...DATA_55,
  content: [{ type: "text", text: '{"content":["선분 $\\\\mathrm{G E}$ 와 $a< -2$"]}' }],
};
const DATA_46 = {
  id: "msg_46",
  type: "message",
  role: "assistant",
  model: MODEL_SONNET_4_6,
  content: [{ type: "text", text: '{"content":["$\\\\mathrm{PI}$ 와 $x<-1$"]}' }],
  stop_reason: "end_turn",
  usage: USAGE_46,
};
// 4.6 폴백 응답 마무리: 블록은 그대로, 보호만
const PAYLOAD_46_FALLBACK = {
  ...DATA_46,
  content: [{ type: "text", text: '{"content":["$\\\\mathrm{P I}$ 와 $x< -1$"]}' }],
};

const ok55 = (delayMs = 9000): FakeReply => ({ status: 200, json: DATA_55, delayMs });
const ok46 = (delayMs = 6000): FakeReply => ({ status: 200, json: DATA_46, delayMs });
const apiError = (status: number, type: string, message: string, delayMs: number): FakeReply => ({
  status,
  json: { type: "error", error: { type, message } },
  delayMs,
});

const modelHeader = (model: string, extra: Array<[string, string]> = []) => [
  ["x-claude-model", model] as [string, string],
  ...extra,
];

function successLog(model: string, usage: typeof USAGE_55, cost: number, durationMs: number, fallbackFrom?: string) {
  return log({
    provider: "claude", user_id: TEST_USER_ID, ok: true, status: 200,
    duration_ms: durationMs, est_cost_usd: Number(cost.toFixed(6)),
    input_tokens: usage.input_tokens ?? 0,
    output_tokens: usage.output_tokens ?? 0,
    cache_read_tokens: usage.cache_read_input_tokens ?? 0,
    model,
    fallback_from: fallbackFrom,
    app_version: APP_VERSION,
  });
}

function fallbackLog(status: number, durationMs: number, reason: string, cost = 0, providerMessage?: string) {
  return log({
    provider: "claude", user_id: TEST_USER_ID, ok: false, status,
    duration_ms: durationMs, model: MODEL_SONNET_5_5,
    est_cost_usd: Number(cost.toFixed(6)),
    blocked_reason: `fallback:${reason}`,
    provider_message: providerMessage,
    app_version: APP_VERSION,
  });
}

function failureLog(status: number, durationMs: number, model: string, providerMessage?: string) {
  return log({
    provider: "claude", user_id: TEST_USER_ID, ok: false,
    status, duration_ms: durationMs, model,
    provider_message: providerMessage,
    app_version: APP_VERSION,
  });
}

beforeEach(() => {
  const table = harness().promptTable;
  table.set(SYS_PROBLEM, { kind: "problem", current: true });
  table.set(SYS_SOLUTION, { kind: "solution", current: true });
  table.set(SYS_LEGACY, { kind: "problem", current: false });
});

describe("POST /api/ocr/claude", () => {
  test("현행 앱: 서버 완성본 + 5.5(시간 상한 40초) 성공 — 생각 블록 제거·보호 후 전달", async () => {
    const { response, events } = await call(claudePOST, claudeRequest(), [ok55()]);
    assert.deepEqual(response, jsonResponse(200, PAYLOAD_55, modelHeader(MODEL_SONNET_5_5)));
    assert.deepEqual(events, [
      ...CLAUDE_PREFIX,
      fetch55(40_000),
      recordCost("claude", COST_55),
      successLog(MODEL_SONNET_5_5, USAGE_55, COST_55, 9000),
    ]);
  });

  test("해설: 해설용 서버 완성본·max_tokens 16384", async () => {
    const { response, events } = await call(claudePOST, claudeRequest(SYS_SOLUTION, 8192), [ok55(3000)]);
    assert.deepEqual(response, jsonResponse(200, PAYLOAD_55, modelHeader(MODEL_SONNET_5_5)));
    assert.deepEqual(events.slice(CLAUDE_PREFIX.length, -2), [fetch55(40_000, SOLUTION_PROMPT_SONNET_5_5, 16_384)]);
  });

  test("5.5 과부하(529) → 앱 프롬프트 + 4.6 폴백(남은 시간 상한 57초 - 경과)", async () => {
    const { response, events } = await call(claudePOST, claudeRequest(), [
      apiError(529, "overloaded_error", "Overloaded", 10_000),
      ok46(),
    ]);
    assert.deepEqual(response, jsonResponse(200, PAYLOAD_46_FALLBACK, modelHeader(MODEL_SONNET_4_6)));
    assert.deepEqual(events, [
      ...CLAUDE_PREFIX,
      fetch55(40_000),
      fetch46(47_000),
      fallbackLog(529, 10_000, "http_529:overloaded_error"),
      recordCost("claude", COST_46),
      successLog(MODEL_SONNET_4_6, USAGE_46, COST_46, 6000, MODEL_SONNET_5_5),
    ]);
  });

  test("5.5 거절(refusal) — 받은 응답 비용은 5.5 단가로 적립 후 4.6 폴백", async () => {
    const refusalUsage = { input_tokens: 900, output_tokens: 15 };
    const refusalCost = estimateClaudeCostUsd(refusalUsage, MODEL_SONNET_5_5);
    const { response, events } = await call(claudePOST, claudeRequest(), [
      { status: 200, json: { content: [], stop_reason: "refusal", usage: refusalUsage }, delayMs: 3000 },
      ok46(),
    ]);
    assert.deepEqual(response, jsonResponse(200, PAYLOAD_46_FALLBACK, modelHeader(MODEL_SONNET_4_6)));
    assert.deepEqual(events, [
      ...CLAUDE_PREFIX,
      fetch55(40_000),
      fetch46(54_000),
      recordCost("claude", refusalCost),
      fallbackLog(200, 3000, "refusal", refusalCost),
      recordCost("claude", COST_46),
      successLog(MODEL_SONNET_4_6, USAGE_46, COST_46, 6000, MODEL_SONNET_5_5),
    ]);
  });

  for (const [label, data, reason] of [
    [
      "생각 토큰까지 한도(max_tokens)",
      { content: [{ type: "text", text: '{"content":["잘' }], stop_reason: "max_tokens", usage: { output_tokens: 8192 } },
      "max_tokens",
    ],
    ["답 없이 끝남(no_text)", { content: [{ type: "thinking", thinking: "..." }], stop_reason: "end_turn" }, "no_text"],
  ] as const) {
    test(`5.5 ${label} → 4.6 폴백`, async () => {
      const usage = "usage" in data ? data.usage : {};
      const cost = estimateClaudeCostUsd(usage, MODEL_SONNET_5_5);
      const { response, events } = await call(claudePOST, claudeRequest(), [
        { status: 200, json: data, delayMs: 20_000 },
        ok46(),
      ]);
      assert.equal(response.status, 200);
      assert.deepEqual(events.slice(CLAUDE_PREFIX.length), [
        fetch55(40_000),
        fetch46(37_000),
        ...(cost > 0 ? [recordCost("claude", cost)] : []),
        fallbackLog(200, 20_000, reason, cost),
        recordCost("claude", COST_46),
        successLog(MODEL_SONNET_4_6, USAGE_46, COST_46, 6000, MODEL_SONNET_5_5),
      ]);
    });
  }

  test("5.5 시간 초과 → 4.6 폴백은 최소 남은 시간으로", async () => {
    const { response, events } = await call(claudePOST, claudeRequest(), [
      { error: timeoutError(), delayMs: 40_000 },
      ok46(),
    ]);
    assert.deepEqual(response, jsonResponse(200, PAYLOAD_46_FALLBACK, modelHeader(MODEL_SONNET_4_6)));
    assert.deepEqual(events.slice(CLAUDE_PREFIX.length, -2), [
      fetch55(40_000),
      fetch46(17_000),
      fallbackLog(500, 40_000, "http_500:proxy_error"),
    ]);
  });

  test("폴백 시간 상한은 5초 아래로 내려가지 않는다", async () => {
    const { events } = await call(claudePOST, claudeRequest(), [
      apiError(500, "api_error", "Internal server error", 55_000),
      ok46(),
    ]);
    assert.deepEqual(events.slice(CLAUDE_PREFIX.length, CLAUDE_PREFIX.length + 2), [fetch55(40_000), fetch46(5_000)]);
  });

  test("5.5 본문이 JSON 아님 → 4.6 폴백", async () => {
    const { events } = await call(claudePOST, claudeRequest(), [
      { status: 200, text: "<html>edge</html>", delayMs: 1000 },
      ok46(),
    ]);
    assert.deepEqual(events.slice(CLAUDE_PREFIX.length, -2), [
      fetch55(40_000),
      fetch46(56_000),
      fallbackLog(500, 1000, "http_500:proxy_error"),
    ]);
  });

  test("끝내 제공사 5xx(5.5 500 → 4.6 529) — 장애 표시·기록", async () => {
    const { response, events } = await call(claudePOST, claudeRequest(), [
      apiError(500, "api_error", "Internal server error", 2000),
      apiError(529, "overloaded_error", "Overloaded", 1000),
    ]);
    assert.deepEqual(
      response,
      jsonResponse(529, { error: "Overloaded", provider_outage: true }, modelHeader(MODEL_SONNET_4_6))
    );
    assert.deepEqual(events, [
      ...CLAUDE_PREFIX,
      fetch55(40_000),
      fetch46(55_000),
      fallbackLog(500, 2000, "http_500:api_error"),
      failureLog(529, 1000, MODEL_SONNET_4_6),
      { type: "markProviderOutage", detail: "5.5 http_500:api_error → claude-sonnet-4-6 http_529:overloaded_error" },
    ]);
  });

  test("끝내 시간 초과(5.5·4.6 모두) — 장애 표시, 500 프록시 오류", async () => {
    const { response, events } = await call(claudePOST, claudeRequest(), [
      { error: timeoutError(), delayMs: 40_000 },
      { error: timeoutError(), delayMs: 17_000 },
    ]);
    assert.deepEqual(
      response,
      jsonResponse(
        500,
        { error: "프록시 오류: The operation was aborted due to timeout", provider_outage: true },
        modelHeader(MODEL_SONNET_4_6)
      )
    );
    assert.deepEqual(events.slice(CLAUDE_PREFIX.length), [
      fetch55(40_000),
      fetch46(17_000),
      fallbackLog(500, 40_000, "http_500:proxy_error"),
      failureLog(500, 17_000, MODEL_SONNET_4_6),
      { type: "markProviderOutage", detail: "5.5 http_500:proxy_error → claude-sonnet-4-6 timeout:proxy_error" },
    ]);
  });

  test("4.6 앞단 502 페이지(JSON 아님) — 제공사 상태로 장애 판정", async () => {
    const html = "<html>502 Bad Gateway</html>";
    const { response, events } = await call(claudePOST, claudeRequest(), [
      apiError(503, "api_error", "unavailable", 1000),
      { status: 502, text: html, delayMs: 500 },
    ]);
    const message = `프록시 오류: ${await jsonParseErrorMessage(html)}`;
    assert.deepEqual(response, jsonResponse(500, { error: message, provider_outage: true }, modelHeader(MODEL_SONNET_4_6)));
    assert.deepEqual(events.slice(-2), [
      failureLog(500, 500, MODEL_SONNET_4_6),
      { type: "markProviderOutage", detail: "5.5 http_503:api_error → claude-sonnet-4-6 http_502:proxy_error" },
    ]);
  });

  test("장애가 아닌 최종 실패(4xx·우리 쪽 연결 실패)는 장애 표시 없음", async () => {
    let r = await call(claudePOST, claudeRequest(), [
      apiError(400, "invalid_request_error", "bad image", 800),
      apiError(400, "invalid_request_error", "prompt is too long", 700),
    ]);
    assert.deepEqual(r.response, jsonResponse(400, { error: "prompt is too long" }, modelHeader(MODEL_SONNET_4_6)));
    assert.deepEqual(r.events.slice(CLAUDE_PREFIX.length), [
      fetch55(40_000),
      fetch46(56_200),
      fallbackLog(400, 800, "http_400:invalid_request_error", 0, "bad image"),
      failureLog(400, 700, MODEL_SONNET_4_6, "prompt is too long"),
    ]);
    restore();

    restore = installHarness();
    harness().promptTable.set(SYS_PROBLEM, { kind: "problem", current: true });
    r = await call(claudePOST, claudeRequest(), [{ error: networkError() }, { error: networkError() }]);
    assert.deepEqual(r.response, jsonResponse(500, { error: "프록시 오류: fetch failed" }, modelHeader(MODEL_SONNET_4_6)));
    assert.deepEqual(r.events.slice(-1), [failureLog(500, 0, MODEL_SONNET_4_6)]);

    restore();
    restore = installHarness();
    harness().promptTable.set(SYS_PROBLEM, { kind: "problem", current: true });
    r = await call(claudePOST, claudeRequest(), [
      apiError(500, "api_error", "x", 100),
      { status: 401, json: { type: "error", error: { type: "authentication_error" } }, delayMs: 100 },
    ]);
    assert.deepEqual(r.response, jsonResponse(401, { error: "Claude API 오류 (HTTP 401)" }, modelHeader(MODEL_SONNET_4_6)));
  });

  test("구세대 앱: 앱 프롬프트 그대로 4.6 한 번(시간 상한 없음), 응답은 손대지 않음", async () => {
    const { response, events } = await call(claudePOST, claudeRequest(SYS_LEGACY), [ok46()]);
    assert.deepEqual(response, jsonResponse(200, DATA_46, modelHeader(MODEL_SONNET_4_6)));
    assert.deepEqual(events, [
      ...CLAUDE_PREFIX,
      fetch46(null, SYS_LEGACY),
      recordCost("claude", COST_46),
      successLog(MODEL_SONNET_4_6, USAGE_46, COST_46, 6000),
    ]);
  });

  test("구세대 앱 단독 호출 실패는 폴백 없이, 5xx 면 장애 표시", async () => {
    const { response, events } = await call(claudePOST, claudeRequest(SYS_LEGACY), [
      apiError(529, "overloaded_error", "Overloaded", 4000),
    ]);
    assert.deepEqual(response, jsonResponse(529, { error: "Overloaded", provider_outage: true }, modelHeader(MODEL_SONNET_4_6)));
    assert.deepEqual(events.slice(CLAUDE_PREFIX.length), [
      fetch46(null, SYS_LEGACY),
      failureLog(529, 4000, MODEL_SONNET_4_6),
      { type: "markProviderOutage", detail: "claude-sonnet-4-6 http_529:overloaded_error" },
    ]);
  });

  test("CLAUDE_MODEL=4.6 이면 현행 앱도 4.6 단독(전환 전 동작), 공백은 지운다", async () => {
    process.env.CLAUDE_MODEL = " claude-sonnet-4-6 ";
    const { response, events } = await call(claudePOST, claudeRequest(), [ok46()]);
    assert.deepEqual(response, jsonResponse(200, DATA_46, modelHeader(MODEL_SONNET_4_6)));
    assert.deepEqual(events.slice(CLAUDE_PREFIX.length, -2), [fetch46(null)]);
  });

  test("잘못된 CLAUDE_MODEL 은 본문을 읽기 전에 500", async () => {
    process.env.CLAUDE_MODEL = "claude-opus-9";
    const { response, events } = await call(claudePOST, claudeRequest());
    assert.deepEqual(response, jsonResponse(500, { error: "Invalid CLAUDE_MODEL: claude-opus-9" }));
    assert.deepEqual(events, entryGates("ocr:claude", 60));
  });

  test("max_tokens 상한(8192) 캡 — 헤더로 알린다", async () => {
    let r = await call(claudePOST, claudeRequest(SYS_LEGACY, 20_000), [ok46()]);
    assert.deepEqual(
      r.response,
      jsonResponse(200, DATA_46, modelHeader(MODEL_SONNET_4_6, [["x-max-tokens-capped", "true"]]))
    );
    assert.deepEqual(r.events[CLAUDE_PREFIX.length], fetch46(null, SYS_LEGACY, 8192));

    r = await call(claudePOST, claudeRequest(SYS_PROBLEM, 9000.7), [
      apiError(529, "overloaded_error", "Overloaded", 1000),
      apiError(529, "overloaded_error", "Overloaded", 1000),
    ]);
    assert.deepEqual(
      r.response,
      jsonResponse(529, { error: "Overloaded", provider_outage: true }, modelHeader(MODEL_SONNET_4_6, [["x-max-tokens-capped", "true"]]))
    );
  });

  test("앱 버전 헤더가 없거나 이상하면 로그에서 빠진다", async () => {
    const { events } = await call(claudePOST, claudeRequest(SYS_PROBLEM, 4096, { "x-app-version": "v2.5.1-beta" }), [ok55()]);
    assert.deepEqual(events.slice(-1), [
      log({
        provider: "claude", user_id: TEST_USER_ID, ok: true, status: 200,
        duration_ms: 9000, est_cost_usd: Number(COST_55.toFixed(6)),
        input_tokens: 1200, output_tokens: 800, cache_read_tokens: 5000, model: MODEL_SONNET_5_5,
      }),
    ]);
  });

  test("허용되지 않은 지시문·게이트·본문 검사는 그대로", async () => {
    let r = await call(claudePOST, claudeRequest("임의 지시문"));
    assert.deepEqual(r.response, jsonResponse(403, { error: "허용되지 않은 요청입니다. 앱을 최신 버전으로 업데이트해주세요." }));
    assert.deepEqual(r.events, [
      ...entryGates("ocr:claude", 60),
      log({ provider: "claude", user_id: TEST_USER_ID, ok: false, status: 403, duration_ms: 0, blocked_reason: "system_prompt_not_allowed" }),
    ]);

    r = await call(
      claudePOST,
      postJson("/api/ocr/claude", { system: SYS_PROBLEM, messages: [{ role: "user", content: [CLAUDE_MESSAGES[0].content[1]] }], max_tokens: 10 })
    );
    assert.deepEqual(r.response, jsonResponse(400, { error: "요청 형식이 올바르지 않습니다." }));
    restore();

    restore = installHarness();
    delete process.env.ANTHROPIC_API_KEY;
    r = await call(claudePOST, claudeRequest());
    assert.deepEqual(r.response, jsonResponse(500, { error: "Anthropic API 키가 설정되지 않았습니다." }));
    restore();

    restore = installHarness();
    harness().promptTable.set(SYS_PROBLEM, { kind: "problem", current: true });
    harness().costGate = { blocked: true, spentUsd: 20, limitUsd: 20 };
    r = await call(claudePOST, claudeRequest());
    assert.equal(r.response.status, 503);
    assert.deepEqual(r.events, [
      ...CLAUDE_PREFIX,
      log({ provider: "claude", user_id: TEST_USER_ID, ok: false, status: 503, duration_ms: 0, blocked_reason: "daily_cost_limit" }),
    ]);
  });

  test("4.6 폴백이 JSON 아닌 401 페이지를 줘도 장애 표시는 붙지 않는다(우리 쪽 문제)", async () => {
    const html = "<html>401 Authorization Required</html>";
    const { response, events } = await call(claudePOST, claudeRequest(), [
      apiError(503, "api_error", "unavailable", 1000),
      { status: 401, text: html, delayMs: 500 },
    ]);
    const message = `프록시 오류: ${await jsonParseErrorMessage(html)}`;
    assert.deepEqual(response, jsonResponse(500, { error: message }, modelHeader(MODEL_SONNET_4_6)));
    assert.deepEqual(events.slice(CLAUDE_PREFIX.length), [
      fetch55(40_000),
      fetch46(56_000),
      fallbackLog(503, 1000, "http_503:api_error"),
      failureLog(500, 500, MODEL_SONNET_4_6),
    ]);
  });

  test("5.5 거절(과금) → 4.6 529 최종 실패 — 5.5 비용은 남고 장애 표시", async () => {
    const refusalUsage = { input_tokens: 900, output_tokens: 15 };
    const refusalCost = estimateClaudeCostUsd(refusalUsage, MODEL_SONNET_5_5);
    const { response, events } = await call(claudePOST, claudeRequest(), [
      { status: 200, json: { content: [], stop_reason: "refusal", usage: refusalUsage }, delayMs: 3000 },
      apiError(529, "overloaded_error", "Overloaded", 1000),
    ]);
    assert.deepEqual(
      response,
      jsonResponse(529, { error: "Overloaded", provider_outage: true }, modelHeader(MODEL_SONNET_4_6))
    );
    assert.deepEqual(events.slice(CLAUDE_PREFIX.length), [
      fetch55(40_000),
      fetch46(54_000),
      recordCost("claude", refusalCost),
      fallbackLog(200, 3000, "refusal", refusalCost),
      failureLog(529, 1000, MODEL_SONNET_4_6),
      { type: "markProviderOutage", detail: "5.5 refusal → claude-sonnet-4-6 http_529:overloaded_error" },
    ]);
  });

  test("사용자 일일 호출 상한은 429 — 공급자 호출 없음", async () => {
    harness().callCheck = { allowed: false, count: 801, limit: 800 };
    const { response, events } = await call(claudePOST, claudeRequest());
    assert.deepEqual(response, jsonResponse(429, { error: "오늘 처리 가능한 횟수를 초과했습니다. 내일 다시 시도해주세요." }));
    assert.deepEqual(events, [
      ...entryGates("ocr:claude", 60),
      { type: "checkAndCountUserCall", provider: "claude", userId: TEST_USER_ID },
      log({ provider: "claude", user_id: TEST_USER_ID, ok: false, status: 429, duration_ms: 0, blocked_reason: "user_daily_call_limit" }),
    ]);
  });

  test("이미지 형식 거절 400·크기 초과 413 — 일일 횟수를 쓰기 전에 막는다", async () => {
    const withImage = (source: Record<string, unknown>) =>
      postJson("/api/ocr/claude", {
        system: SYS_PROBLEM,
        max_tokens: 10,
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=", ...source } },
              { type: "text", text: "t" },
            ],
          },
        ],
      });
    let r = await call(claudePOST, withImage({ media_type: "image/tiff" }));
    assert.deepEqual(r.response, jsonResponse(400, { error: "이미지 형식이 올바르지 않습니다." }));
    assert.deepEqual(r.events, entryGates("ocr:claude", 60));
    restore();

    restore = installHarness();
    r = await call(claudePOST, withImage({ data: "A".repeat(2_800_001) }));
    assert.deepEqual(
      r.response,
      jsonResponse(413, { error: "이미지 크기가 너무 큽니다. 2MB 이하 이미지로 다시 시도해주세요." })
    );
    assert.deepEqual(r.events, entryGates("ocr:claude", 60));
  });

  test("x-app-version 헤더가 없는 구버전 앱 — 앱 프롬프트 4.6, 로그에 버전 없음", async () => {
    const { response, events } = await call(claudePOST, claudeRequest(SYS_LEGACY, 4096, {}), [ok46()]);
    assert.deepEqual(response, jsonResponse(200, DATA_46, modelHeader(MODEL_SONNET_4_6)));
    assert.deepEqual(events, [
      ...CLAUDE_PREFIX,
      fetch46(null, SYS_LEGACY),
      recordCost("claude", COST_46),
      log({
        provider: "claude", user_id: TEST_USER_ID, ok: true, status: 200,
        duration_ms: 6000, est_cost_usd: Number(COST_46.toFixed(6)),
        input_tokens: 1000, output_tokens: 500, cache_read_tokens: 0, model: MODEL_SONNET_4_6,
      }),
    ]);
  });

  test("앞단(크레딧 확인 등)이 느리면 4.6 폴백 시간도 줄어든다 — 기준은 요청 시작", async () => {
    const h = harness();
    Object.defineProperty(h, "credit", {
      get() {
        h.clock += 8_000;
        return { ok: true };
      },
    });
    const { events } = await call(claudePOST, claudeRequest(), [
      apiError(529, "overloaded_error", "Overloaded", 10_000),
      ok46(),
    ]);
    assert.deepEqual(events.slice(CLAUDE_PREFIX.length, CLAUDE_PREFIX.length + 3), [
      fetch55(40_000),
      fetch46(39_000), // 57,000 − (앞단 8,000 + 5.5 시도 10,000)
      fallbackLog(529, 10_000, "http_529:overloaded_error"),
    ]);
  });

  test("시계는 요청 시작 기준(시험 장치 확인)", () => {
    assert.equal(Date.now(), CLOCK_START);
  });
});
