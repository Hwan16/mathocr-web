// 라우트 특성 시험용 공유 상태. 가짜 모듈(stubs/*.mjs)과 시험 파일이 globalThis 로 함께 본다.
//
// 라우트가 밖으로 낸 모든 흔적(공급자 fetch·비용 적립·사용 로그·장애 기록·콘솔 오류·DB 기록)을
// 부른 순서대로 events 에 쌓는다 — 분리 전후에 이 목록과 응답 바이트가 같으면 동작이 같다.
// 시계(Date.now)는 가짜 fetch 가 정한 만큼만 흐른다(duration_ms·폴백 시간 상한을 고정하려고).

import { createHash } from "node:crypto";

export type HarnessEvent = { type: string } & Record<string, unknown>;

export type FakeReply = { delayMs?: number } & (
  | { status: number; json: unknown }
  | { status: number; text: string }
  | { error: Error }
);

type PromptInfo = { kind: "problem" | "solution" | null; current: boolean };

export type Harness = {
  user: { id: string } | null;
  rateLimit: { allowed: boolean; remaining: number; retryAfter: number };
  credit: { ok: true } | { ok: false; status: number; message: string };
  callCheck: { allowed: boolean; count: number; limit: number };
  costGate: { blocked: boolean; spentUsd: number; limitUsd: number };
  promptTable: Map<string, PromptInfo>;
  insertError: { message: string } | null;
  events: HarnessEvent[];
  afterCallbacks: Array<() => unknown>;
  replies: FakeReply[];
  clock: number;
};

export const TEST_USER_ID = "user-1";
export const CLOCK_START = 1_700_000_000_000;

const ENV_KEYS = [
  "MATHPIX_APP_ID",
  "MATHPIX_APP_KEY",
  "MATHPIX_COST_PER_REQUEST",
  "MATHPIX_COST_PER_CALL_USD",
  "ANTHROPIC_API_KEY",
  "CLAUDE_MODEL",
  "GEMINI_API_KEY",
  "GEMINI_LAYOUT_MODEL",
  "OCR_EXTRA_PROMPT_HASHES",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "RESEND_API_KEY",
] as const;

const BASE_ENV: Partial<Record<(typeof ENV_KEYS)[number], string>> = {
  MATHPIX_APP_ID: "test-app-id",
  MATHPIX_APP_KEY: "test-app-key",
  ANTHROPIC_API_KEY: "test-anthropic-key",
  GEMINI_API_KEY: "test-gemini-key",
};

type Global = typeof globalThis & { __ocrRouteHarness?: Harness };

export function harness(): Harness {
  const h = (globalThis as Global).__ocrRouteHarness;
  if (!h) throw new Error("harness not installed");
  return h;
}

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

// 시험 하나를 위한 가짜 환경을 깔고, 되돌리는 함수를 돌려준다.
export function installHarness(): () => void {
  const g = globalThis as Global;
  const h: Harness = {
    user: { id: TEST_USER_ID },
    rateLimit: { allowed: true, remaining: 59, retryAfter: 0 },
    credit: { ok: true },
    callCheck: { allowed: true, count: 1, limit: 800 },
    costGate: { blocked: false, spentUsd: 0, limitUsd: 20 },
    promptTable: new Map(),
    insertError: null,
    events: [],
    afterCallbacks: [],
    replies: [],
    clock: CLOCK_START,
  };
  g.__ocrRouteHarness = h;

  const savedEnv = ENV_KEYS.map((key) => [key, process.env[key]] as const);
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, BASE_ENV);

  const realFetch = globalThis.fetch;
  const realNow = Date.now;
  const realTimeout = AbortSignal.timeout;
  const realConsole = { log: console.log, warn: console.warn, error: console.error };

  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const signal = init.signal as (AbortSignal & { __timeoutMs?: number }) | null | undefined;
    h.events.push({
      type: "fetch",
      url: String(input),
      method: init.method,
      headers: init.headers,
      body: init.body,
      timeoutMs: signal ? (signal.__timeoutMs ?? "signal") : null,
      initKeys: Object.keys(init)
        .filter((key) => (init as Record<string, unknown>)[key] !== undefined)
        .sort(),
    });
    const reply = h.replies.shift();
    if (!reply) throw new Error("harness: unexpected fetch");
    h.clock += reply.delayMs ?? 0;
    if ("error" in reply) throw reply.error;
    if ("json" in reply) {
      return new Response(JSON.stringify(reply.json), {
        status: reply.status,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(reply.text, { status: reply.status, headers: { "content-type": "text/html" } });
  }) as typeof fetch;

  Date.now = () => h.clock;

  // 진짜 타이머 대신 시간 상한 값만 실어 둔 신호 — fetch 기록에서 상한을 읽는다
  AbortSignal.timeout = (ms: number) => {
    const signal = new AbortController().signal;
    Object.defineProperty(signal, "__timeoutMs", { value: ms });
    return signal;
  };

  console.log = (...args: unknown[]) => void h.events.push({ type: "console.log", args });
  console.warn = (...args: unknown[]) => void h.events.push({ type: "console.warn", args });
  console.error = (...args: unknown[]) => void h.events.push({ type: "console.error", args });

  return () => {
    globalThis.fetch = realFetch;
    Date.now = realNow;
    AbortSignal.timeout = realTimeout;
    console.log = realConsole.log;
    console.warn = realConsole.warn;
    console.error = realConsole.error;
    for (const key of ENV_KEYS) delete process.env[key];
    for (const [key, value] of savedEnv) if (value !== undefined) process.env[key] = value;
    delete g.__ocrRouteHarness;
  };
}

export function postJson(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`https://mathocr.ai.kr${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

export type ResponseSnapshot = { status: number; headers: Array<[string, string]>; body: string };

export async function snapshot(res: Response): Promise<ResponseSnapshot> {
  return { status: res.status, headers: [...res.headers], body: await res.text() };
}

export function jsonResponse(
  status: number,
  body: unknown,
  extraHeaders: Array<[string, string]> = []
): ResponseSnapshot {
  const headers: Array<[string, string]> = [["content-type", "application/json"], ...extraHeaders];
  headers.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { status, headers, body: JSON.stringify(body) };
}

// fetch 가 본문을 JSON 으로 못 읽을 때 나오는 오류 문구(노드 버전마다 다를 수 있어 직접 만든다)
export async function jsonParseErrorMessage(text: string): Promise<string> {
  try {
    await new Response(text).json();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected invalid JSON");
}

export function timeoutError(): Error {
  return new DOMException("The operation was aborted due to timeout", "TimeoutError");
}

export function networkError(): Error {
  return new TypeError("fetch failed");
}

export function log(entry: Record<string, unknown>): HarnessEvent {
  return { type: "log", json: JSON.stringify(entry) };
}

export function recordCost(provider: string, usd: number): HarnessEvent {
  return { type: "recordCost", provider, usd };
}

// 로그인·분당 한도·크레딧 게이트 (세 라우트 공통 앞단)
export function entryGates(rateKey: string, limit: number): HarnessEvent[] {
  return [
    { type: "getBearerAuthUser" },
    { type: "checkRateLimit", key: `${rateKey}:${TEST_USER_ID}`, limit, windowMs: 60_000 },
    { type: "ensureUsableCredits", userId: TEST_USER_ID },
  ];
}

// 사용자 일일 호출 상한·공급자 비용 상한 게이트
export function callGates(provider: string): HarnessEvent[] {
  return [
    { type: "checkAndCountUserCall", provider, userId: TEST_USER_ID },
    { type: "isDailyCostBlocked", provider },
  ];
}
