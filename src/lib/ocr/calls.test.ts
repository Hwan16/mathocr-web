// 서버 공용 AI 호출 함수(src/lib/ocr/*-call.ts) 단위 시험 (W2, 2026-12-11).
// 라우트 동작 고정은 routes.characterization.test.ts 가, 여기는 웹 변환이 쓸 옵션
// (시간 상한·실패 분류·비용 값)을 본다. 공급자는 가짜 fetch — 실호출 없음.

import test, { afterEach, beforeEach, describe, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { MODEL_SONNET_4_6, MODEL_SONNET_5_5, estimateClaudeCostUsd, type ClaudeRunResult } from "../ocr-claude.ts";
import {
  MATHPIX_WEB_TIMEOUT_MS,
  buildMathpixBody,
  callMathpix,
  classifyMathpixAttempt,
  mathpixCredentialsFromEnv,
  type MathpixAttempt,
} from "./mathpix-call.ts";
import {
  LAYOUT_PROMPT,
  buildLayoutRequestBody,
  callGeminiLayout,
  conservativeGeminiCostUsd,
  geminiApiKeyFromEnv,
  parseLayoutProblems,
  resolveGeminiLayoutModel,
} from "./gemini-layout-call.ts";
import {
  APP_PROXY_CLAUDE_TIMEOUTS,
  claudeCallTimeoutMs,
  failedAttemptCostUsd,
  providerOutageDetail,
  resolveClaudeModel,
  runClaudeWithFallback,
  usageOf,
  type ClaudeTimeouts,
} from "./claude-call.ts";

type Reply = { status: number; json?: unknown; text?: string } | { error: Error };

let clock = 0;
let timeouts: number[] = [];
let fetchInits: RequestInit[] = [];
const savedEnv = { ...process.env };

function fakeFetch(replies: Reply[], delayMs = 0) {
  mock.method(globalThis, "fetch", async (_input: unknown, init: RequestInit = {}) => {
    fetchInits.push(init);
    const reply = replies.shift();
    if (!reply) throw new Error("unexpected fetch");
    clock += delayMs;
    if ("error" in reply) throw reply.error;
    return new Response(reply.json !== undefined ? JSON.stringify(reply.json) : (reply.text ?? ""), {
      status: reply.status,
    });
  });
}

beforeEach(() => {
  clock = 1_000_000;
  timeouts = [];
  fetchInits = [];
  mock.method(Date, "now", () => clock);
  mock.method(AbortSignal, "timeout", (ms: number) => {
    timeouts.push(ms);
    return new AbortController().signal;
  });
});
afterEach(() => {
  mock.restoreAll();
  for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
  Object.assign(process.env, savedEnv);
});

const timeoutError = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");
const MATHPIX_CREDS = { appId: "id", appKey: "key" };
const MATHPIX_INPUT = { src: "data:image/png;base64,AAAA", formats: ["text"] };

describe("mathpix-call", () => {
  test("본문은 src·formats 와 서버 고정 옵션만 — 다른 필드는 새지 않는다", () => {
    const body = buildMathpixBody({ ...MATHPIX_INPUT, rm_spaces: false, extra: 1 } as typeof MATHPIX_INPUT);
    assert.deepEqual(body, {
      src: MATHPIX_INPUT.src,
      formats: ["text"],
      math_inline_delimiters: ["$", "$"],
      math_display_delimiters: ["$$", "$$"],
      rm_spaces: true,
      metadata: { improve_mathpix: false },
    });
  });

  test("시간 상한은 줄 때만 건다(앱 통로는 상한 없음)", async () => {
    fakeFetch([{ status: 200, json: { text: "a" } }, { status: 200, json: { text: "b" } }]);
    await callMathpix(MATHPIX_CREDS, MATHPIX_INPUT);
    await callMathpix(MATHPIX_CREDS, MATHPIX_INPUT, { timeoutMs: MATHPIX_WEB_TIMEOUT_MS });
    assert.equal("signal" in fetchInits[0], false);
    assert.ok(fetchInits[1].signal instanceof AbortSignal);
    assert.deepEqual(timeouts, [15_000]);
  });

  test("결과 종류 — 응답·연결 실패·시간 초과·본문 해석 실패", async () => {
    fakeFetch(
      [
        { status: 400, json: { error: "bad" } },
        { error: new TypeError("fetch failed") },
        { error: timeoutError() },
        { status: 502, text: "<html>" },
      ],
      250
    );
    const response = await callMathpix(MATHPIX_CREDS, MATHPIX_INPUT);
    assert.deepEqual(response, { kind: "response", ok: false, status: 400, data: { error: "bad" }, durationMs: 250 });
    const network = await callMathpix(MATHPIX_CREDS, MATHPIX_INPUT);
    assert.equal(network.kind === "transport_error" && network.transport, "network");
    const timeout = await callMathpix(MATHPIX_CREDS, MATHPIX_INPUT, { timeoutMs: 15_000 });
    assert.equal(timeout.kind === "transport_error" && timeout.transport, "timeout");
    const unreadable = await callMathpix(MATHPIX_CREDS, MATHPIX_INPUT);
    assert.equal(unreadable.kind, "unreadable_body");
    assert.equal(unreadable.kind === "unreadable_body" && unreadable.status, 502);
  });

  test("실패 분류는 앱과 같다 — 재시도 가능하면 Claude 단독, 4xx 면 실패", () => {
    const response = (status: number, data: Record<string, unknown>): MathpixAttempt => ({
      kind: "response", ok: status >= 200 && status < 300, status, data, durationMs: 1,
    });
    const cases: Array<[MathpixAttempt, ReturnType<typeof classifyMathpixAttempt>]> = [
      [response(200, { text: "$x$" }), { ok: true, text: "$x$" }],
      [response(200, {}), { ok: true, text: "" }],
      [response(200, { error: "Image has no content" }), { ok: false, retryable: true, reason: "mathpix_error" }],
      [response(400, { error: "bad" }), { ok: false, retryable: false, reason: "http_400" }],
      [response(401, {}), { ok: false, retryable: false, reason: "http_401" }],
      [response(429, {}), { ok: false, retryable: true, reason: "http_429" }],
      [response(500, {}), { ok: false, retryable: true, reason: "http_500" }],
      [response(503, {}), { ok: false, retryable: true, reason: "http_503" }],
      [{ kind: "transport_error", error: null, transport: "timeout", durationMs: 1 }, { ok: false, retryable: true, reason: "timeout" }],
      [{ kind: "transport_error", error: null, transport: "network", durationMs: 1 }, { ok: false, retryable: true, reason: "network" }],
      [{ kind: "unreadable_body", error: null, status: 200, durationMs: 1 }, { ok: false, retryable: true, reason: "unreadable_http_200" }],
    ];
    for (const [attempt, expected] of cases) assert.deepEqual(classifyMathpixAttempt(attempt), expected);
  });

  test("키는 둘 다 있어야 한다", () => {
    process.env.MATHPIX_APP_ID = "id";
    delete process.env.MATHPIX_APP_KEY;
    assert.equal(mathpixCredentialsFromEnv(), null);
    process.env.MATHPIX_APP_KEY = "key";
    assert.deepEqual(mathpixCredentialsFromEnv(), { appId: "id", appKey: "key" });
  });
});

describe("gemini-layout-call", () => {
  test("레이아웃 지시문은 분리 전과 한 글자도 같다", () => {
    assert.equal(
      createHash("sha256").update(LAYOUT_PROMPT, "utf8").digest("hex"),
      "da280715f0aa723f37d35401dbdd116b42709ef272625fbbeec4141c0b1b6244"
    );
    const body = buildLayoutRequestBody({ mediaType: "image/png", data: "AAAA" });
    assert.equal(body.contents[0].parts[1].text, LAYOUT_PROMPT);
    assert.equal(body.generationConfig.maxOutputTokens, 16_000);
  });

  test("비용 — 사용량이 없으면 성공만 최악치로, 실패는 0", async () => {
    fakeFetch([
      { status: 200, json: { candidates: [] } },
      { status: 503, json: { error: { message: "x" } } },
      { status: 200, json: { usageMetadata: { promptTokenCount: 1000, thoughtsTokenCount: 100 } } },
    ]);
    const ok = await callGeminiLayout("k", "gemini-3.6-flash", { mediaType: "image/png", data: "A" });
    assert.equal(ok.kind === "response" && ok.estCostUsd, conservativeGeminiCostUsd());
    assert.equal(conservativeGeminiCostUsd(), 0.123);
    const failed = await callGeminiLayout("k", "gemini-3.6-flash", { mediaType: "image/png", data: "A" });
    assert.equal(failed.kind === "response" && failed.estCostUsd, 0);
    const measured = await callGeminiLayout("k", "gemini-3.6-flash", { mediaType: "image/png", data: "A" });
    assert.equal(measured.kind === "response" && measured.estCostUsd, (1000 * 1.5 + 100 * 7.5) / 1_000_000);
  });

  test("본문을 못 읽으면 200 일 때만 보수 비용, 시간 상한은 줄 때만", async () => {
    fakeFetch([
      { status: 200, text: "<html>" },
      { status: 500, text: "<html>" },
      { error: timeoutError() },
    ]);
    const okBody = await callGeminiLayout("k", "m", { mediaType: "image/png", data: "A" });
    assert.equal(okBody.kind === "unreadable_body" && okBody.costUsd, 0.123);
    const badBody = await callGeminiLayout("k", "m", { mediaType: "image/png", data: "A" });
    assert.equal(badBody.kind === "unreadable_body" && badBody.costUsd, 0);
    const timeout = await callGeminiLayout("k", "m", { mediaType: "image/png", data: "A" }, { timeoutMs: 30_000 });
    assert.equal(timeout.kind === "transport_error" && timeout.transport, "timeout");
    assert.equal("signal" in fetchInits[0], false);
    assert.deepEqual(timeouts, [30_000]);
  });

  test("결과 꺼내기 — 글이 없거나 JSON 이 아니면 null, 있으면 정규화", () => {
    assert.equal(parseLayoutProblems(null), null);
    assert.equal(parseLayoutProblems({ candidates: [] }), null);
    assert.equal(parseLayoutProblems({ candidates: [{ content: { parts: [{ text: "not json" }] } }] }), null);
    assert.deepEqual(
      parseLayoutProblems({
        candidates: [{ content: { parts: [{ text: '{"problems":[{"label":"1","box_2d":[0,0,10,10],"figures":[]}]}' }] } }],
      }),
      [{ label: "1", box_2d: [0, 0, 10, 10], figures: [] }]
    );
    assert.deepEqual(parseLayoutProblems({ candidates: [{ content: { parts: [{ text: "{}" }] } }] }), []);
  });

  test("모델·키 env", () => {
    delete process.env.GEMINI_LAYOUT_MODEL;
    assert.equal(resolveGeminiLayoutModel(), "gemini-3.6-flash");
    process.env.GEMINI_LAYOUT_MODEL = "gemini-x";
    assert.throws(() => resolveGeminiLayoutModel(), /Invalid GEMINI_LAYOUT_MODEL: gemini-x/);
    process.env.GEMINI_API_KEY = "﻿key\n";
    assert.equal(geminiApiKeyFromEnv(), "key");
    process.env.GEMINI_API_KEY = " ";
    assert.equal(geminiApiKeyFromEnv(), "");
  });
});

describe("claude-call", () => {
  const plan55 = { model: MODEL_SONNET_5_5, serverPrompt: true, body: {} } as const;
  const plan46 = { model: MODEL_SONNET_4_6, serverPrompt: false, body: {} } as const;
  const WEB_TIMEOUTS: ClaudeTimeouts = { serverPromptMs: 60_000, fallbackDeadlineMs: 100_000, fallbackMinMs: 5_000, legacyMs: 90_000 };

  test("시간 상한 — 앱 통로 값은 분리 전과 같다", () => {
    assert.deepEqual(APP_PROXY_CLAUDE_TIMEOUTS, { serverPromptMs: 40_000, fallbackDeadlineMs: 57_000, fallbackMinMs: 5_000 });
    assert.equal(claudeCallTimeoutMs(plan55, false, 0, APP_PROXY_CLAUDE_TIMEOUTS), 40_000);
    assert.equal(claudeCallTimeoutMs(plan46, false, 0, APP_PROXY_CLAUDE_TIMEOUTS), undefined);
    assert.equal(claudeCallTimeoutMs(plan46, true, 10_000, APP_PROXY_CLAUDE_TIMEOUTS), 47_000);
    assert.equal(claudeCallTimeoutMs(plan46, true, 56_000, APP_PROXY_CLAUDE_TIMEOUTS), 5_000);
    assert.equal(claudeCallTimeoutMs(plan46, false, 0, WEB_TIMEOUTS), 90_000);
    assert.equal(claudeCallTimeoutMs(plan46, true, 30_000, WEB_TIMEOUTS), 70_000);
  });

  const input = {
    configuredModel: MODEL_SONNET_5_5,
    prompt: { kind: "problem", current: true },
    system: "앱 지시문",
    messages: [],
    maxTokens: 4096,
  } as const;

  test("5.5 실패 → 4.6 폴백에 넘기는 시간 상한(웹 값)", async () => {
    fakeFetch(
      [
        { status: 529, json: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } },
        { status: 200, json: { content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" } },
      ],
      20_000
    );
    const run = await runClaudeWithFallback("k", { ...input, messages: [] }, { startedAt: clock, timeouts: WEB_TIMEOUTS });
    assert.deepEqual(timeouts, [60_000, 80_000]);
    assert.equal(run.plan.model, MODEL_SONNET_4_6);
    assert.equal(run.failed?.reason, "http_529:overloaded_error");
  });

  test("실패 시도 비용 — 응답을 받았을 때만 그 모델 단가로", () => {
    const usage = { input_tokens: 100, output_tokens: 50 };
    const failed = (ok: boolean) => ({
      plan: { ...plan55, body: {} },
      attempt: { ok, status: ok ? 200 : 529, data: { usage }, durationMs: 1 },
      reason: "refusal",
    });
    assert.equal(failedAttemptCostUsd(failed(true)), estimateClaudeCostUsd(usage, MODEL_SONNET_5_5));
    assert.equal(failedAttemptCostUsd(failed(false)), 0);
    assert.deepEqual(usageOf({ usage: "x" }), {});
    assert.deepEqual(usageOf({ usage: null }), {});
  });

  test("장애 원인 문구", () => {
    const attempt = (extra: Partial<ClaudeRunResult["attempt"]>) => ({
      ok: false, status: 500, data: { error: { type: "proxy_error" } }, durationMs: 1, ...extra,
    });
    const single: ClaudeRunResult = {
      plan: { ...plan46, body: {} },
      attempt: attempt({ status: 529, upstreamStatus: 529, data: { error: { type: "overloaded_error" } } }),
    };
    assert.equal(providerOutageDetail(single), "claude-sonnet-4-6 http_529:overloaded_error");
    const fallback: ClaudeRunResult = {
      plan: { ...plan46, body: {} },
      attempt: attempt({ transport: "timeout" }),
      failed: { plan: { ...plan55, body: {} }, attempt: attempt({}), reason: "http_500:proxy_error" },
    };
    assert.equal(providerOutageDetail(fallback), "5.5 http_500:proxy_error → claude-sonnet-4-6 timeout:proxy_error");
    assert.equal(
      providerOutageDetail({ plan: { ...plan46, body: {} }, attempt: attempt({ upstreamStatus: 502, data: {} }) }),
      "claude-sonnet-4-6 http_502"
    );
  });

  test("CLAUDE_MODEL env", () => {
    delete process.env.CLAUDE_MODEL;
    assert.equal(resolveClaudeModel(), MODEL_SONNET_5_5);
    process.env.CLAUDE_MODEL = " claude-sonnet-4-6\n";
    assert.equal(resolveClaudeModel(), MODEL_SONNET_4_6);
    process.env.CLAUDE_MODEL = "claude-haiku-5-5";
    assert.throws(() => resolveClaudeModel(), /Invalid CLAUDE_MODEL: claude-haiku-5-5/);
  });
});
