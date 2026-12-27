// 웹 변환 라우트 시험의 가짜 세계 — DB·Redis(Upstash REST)·AI 공급자·시계·요청.
// 실제 AI·유료 API 는 부르지 않는다. 준비하지 않은 바깥 호출은 unexpected 에 남고 시험이 실패한다.

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";

import { fakeAdminClient, newDbControl, type DbControl } from "./fake-db.ts";

export type FakeReply = {
  /** 응답 전에 가짜 시계를 이만큼 보낸다 */
  delayMs?: number;
  /** 응답 직전에 할 일(그 사이에 일어난 다른 요청·cron 을 흉내) */
  before?: () => unknown;
} & ({ status: number; json: unknown } | { status: number; text: string } | { error: Error });

type Provider = "mathpix" | "claude" | "gemini";

export type ProviderCall = { body: Record<string, unknown>; timeoutMs: number | null };

export type World = {
  cookieUser: { id: string; email?: string } | null;
  bearerUsers: Map<string, { id: string }>;
  datacenterIps: Set<string>;
  db: DbControl;
  admin: ReturnType<typeof fakeAdminClient>;
  redis: Map<string, string | Set<string>>;
  redisDown: boolean;
  replies: Record<Provider, FakeReply[]>;
  calls: Record<Provider, ProviderCall[]>;
  unexpected: string[];
  outage: { marked: string[]; notified: Array<Record<string, unknown>> };
  signupClaims: string[];
  /** 가입 라우트가 supabase.auth.signUp 에 넘긴 인자(stubs/supabase-server.mjs 가 기록) */
  signUps: Array<{ email: string; password: string; options: { emailRedirectTo: string; data: Record<string, unknown> } }>;
  afterCallbacks: Array<() => unknown>;
  requestHeaders: AsyncLocalStorage<Headers>;
  clock: number;
};

type Global = typeof globalThis & { __webWorld?: World };

export function world(): World {
  const w = (globalThis as Global).__webWorld;
  if (!w) throw new Error("world not installed");
  return w;
}

export const CRON_SECRET = "test-cron-secret";

const ENV: Record<string, string> = {
  UPSTASH_REDIS_REST_URL: "https://redis.test",
  UPSTASH_REDIS_REST_TOKEN: "test-redis-token",
  MATHPIX_APP_ID: "test-app-id",
  MATHPIX_APP_KEY: "test-app-key",
  ANTHROPIC_API_KEY: "test-anthropic-key",
  GEMINI_API_KEY: "test-gemini-key",
  CRON_SECRET,
};

const CLEARED = [
  "EMAIL_LEDGER_HMAC_KEY",
  "VERCEL_ENV",
  "CLAUDE_MODEL",
  "GEMINI_LAYOUT_MODEL",
  "MATHPIX_COST_PER_REQUEST",
  "MATHPIX_COST_PER_CALL_USD",
  "RESEND_API_KEY",
  "WEB_CONVERT_KILL_SWITCH",
  "WEB_CONVERT_EXTRA_ORIGINS",
  "WEB_FREE_DAILY_COST_LIMIT_USD",
  "OCR_USER_DAILY_CALL_LIMIT",
  "OCR_USER_DAILY_CALL_LIMIT_GEMINI",
  "OCR_DAILY_COST_LIMIT_CLAUDE_USD",
  "OCR_DAILY_COST_LIMIT_MATHPIX_USD",
  "OCR_DAILY_COST_LIMIT_GEMINI_USD",
];

function redisCommand(store: World["redis"], [command, key, ...rest]: string[]): unknown {
  const text = () => (store.get(key) as string | undefined) ?? null;
  const set = () => {
    let value = store.get(key) as Set<string> | undefined;
    if (!value) store.set(key, (value = new Set()));
    return value;
  };
  const add = (delta: number) => {
    const next = Number(text() ?? 0) + delta;
    store.set(key, String(next));
    return next;
  };
  switch (command) {
    case "INCR":
      return add(1);
    case "INCRBY":
      return add(Number(rest[0]));
    case "DECRBY":
      return add(-Number(rest[0]));
    case "EXPIRE":
    case "PEXPIRE":
      return 1;
    case "GET":
      return text();
    case "SET":
      if (rest.includes("NX") && store.has(key)) return null;
      store.set(key, rest[0]);
      return "OK";
    case "DEL":
      return store.delete(key) ? 1 : 0;
    case "SISMEMBER":
      return (store.get(key) as Set<string> | undefined)?.has(rest[0]) ? 1 : 0;
    case "SCARD":
      return (store.get(key) as Set<string> | undefined)?.size ?? 0;
    case "SADD":
      set().add(rest[0]);
      return 1;
    default:
      throw new Error(`fake redis: ${command}`);
  }
}

/** Redis 키 중 접두사가 맞는 것의 값(없으면 0) — 날짜 꼬리표를 몰라도 읽게 */
export function redisNumber(prefix: string): number {
  for (const [key, value] of world().redis) {
    if (key.startsWith(prefix) && typeof value === "string") return Number(value);
  }
  return 0;
}

export function redisSet(prefix: string, value: number): void {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
  world().redis.set(`${prefix}:${day}`, String(value));
}

/** 시험 하나를 위한 가짜 세계를 깔고, 되돌리는 함수를 돌려준다. */
export function installWorld(): () => void {
  const g = globalThis as Global;
  const db: DbControl = newDbControl(() => w.clock);
  const w: World = {
    cookieUser: null,
    bearerUsers: new Map(),
    datacenterIps: new Set(),
    db,
    admin: fakeAdminClient(db),
    redis: new Map(),
    redisDown: false,
    replies: { mathpix: [], claude: [], gemini: [] },
    calls: { mathpix: [], claude: [], gemini: [] },
    unexpected: [],
    outage: { marked: [], notified: [] },
    signupClaims: [],
    signUps: [],
    afterCallbacks: [],
    requestHeaders: new AsyncLocalStorage<Headers>(),
    clock: Date.now(),
  };
  g.__webWorld = w;
  // 방문자용 스위치 캐시가 앞 시험의 값을 들고 넘어오지 않게
  delete (globalThis as { __mathocrWebSwitch?: unknown }).__mathocrWebSwitch;

  const savedEnv = [...Object.keys(ENV), ...CLEARED].map((key) => [key, process.env[key]] as const);
  for (const key of CLEARED) delete process.env[key];
  Object.assign(process.env, ENV);

  const realFetch = globalThis.fetch;
  const realNow = Date.now;
  const realTimeout = AbortSignal.timeout;
  const realConsole = { log: console.log, info: console.info, warn: console.warn, error: console.error };

  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    if (url.startsWith("https://redis.test/")) {
      if (w.redisDown) return new Response("down", { status: 500 });
      const commands = JSON.parse(String(init.body)) as string[][];
      return Response.json(commands.map((c) => ({ result: redisCommand(w.redis, c) })));
    }
    const provider: Provider | null = url.startsWith("https://api.mathpix.com/")
      ? "mathpix"
      : url.startsWith("https://api.anthropic.com/")
        ? "claude"
        : url.startsWith("https://generativelanguage.googleapis.com/")
          ? "gemini"
          : null;
    const reply = provider ? w.replies[provider].shift() : undefined;
    if (!provider || !reply) {
      w.unexpected.push(url);
      throw new TypeError("unexpected fetch");
    }
    const signal = init.signal as (AbortSignal & { __timeoutMs?: number }) | null | undefined;
    w.calls[provider].push({ body: JSON.parse(String(init.body)), timeoutMs: signal?.__timeoutMs ?? null });
    w.clock += reply.delayMs ?? 0;
    await reply.before?.();
    if ("error" in reply) throw reply.error;
    if ("json" in reply) return Response.json(reply.json, { status: reply.status });
    return new Response(reply.text, { status: reply.status });
  }) as typeof fetch;

  Date.now = () => w.clock;
  AbortSignal.timeout = (ms: number) => {
    const signal = new AbortController().signal;
    Object.defineProperty(signal, "__timeoutMs", { value: ms });
    return signal;
  };
  console.log = console.info = console.warn = console.error = () => {};

  return () => {
    globalThis.fetch = realFetch;
    Date.now = realNow;
    AbortSignal.timeout = realTimeout;
    Object.assign(console, realConsole);
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    delete g.__webWorld;
  };
}

// ── 자료 ──

export type SeedUser = {
  email?: string;
  credits?: number;
  paid?: boolean;
  webFreeUsed?: number;
  expiresAt?: string | null;
  role?: "user" | "admin";
};

/**
 * 계정을 만들고 id 를 돌려준다(기본: 결제한 적 없는 15크레딧).
 * 이메일을 안 주면 계정마다 다른 값(`someone-<id 앞 8자>@example.com`)을 쓴다 — 가짜 DB 가 같은 메일함의 다른 계정까지
 * 대조하므로(email-ledger), 기본 이메일이 모든 계정에서 같으면 키를 켠 시험에서 서로 무료 횟수를 이어받는다.
 * 같은 메일함이어야 하는 시험은 email 을 직접 준다.
 */
export function seedUser(options: SeedUser = {}): string {
  const id = randomUUID();
  const { tables } = world().db;
  tables.profiles.push({
    id,
    email: options.email ?? `someone-${id.slice(0, 8)}@example.com`,
    role: options.role ?? "user",
    credits: options.credits ?? 15,
    expires_at: options.expiresAt ?? null,
    web_free_used: options.webFreeUsed ?? 0,
    file_box_enabled: true,
    file_box_choice_at: null,
  });
  if (options.paid) tables.payments.push({ id: randomUUID(), user_id: id, status: "completed", amount: 9900 });
  return id;
}

/** 쿠키 세션 사용자로 만든다. 진짜 supabase.auth.getUser() 처럼 로그인 이메일(profiles.email 과 같은 값)이 따라온다. */
export function signIn(userId: string): string {
  const profile = world().db.tables.profiles.find((p) => p.id === userId);
  const email = typeof profile?.email === "string" ? profile.email : undefined;
  world().cookieUser = email === undefined ? { id: userId } : { id: userId, email };
  return userId;
}

export const profileOf = (userId: string) =>
  world().db.tables.profiles.find((p) => p.id === userId) as { credits: number; web_free_used: number };

export const conversionOf = (id: string) =>
  world().db.tables.conversions.find((c) => c.id === id) as {
    status: string;
    refunded_credits: number;
    pdf_name: string;
  };

export const itemOf = (conversionId: string, idx: number) =>
  world().db.tables.web_convert_items.find((i) => i.conversion_id === conversionId && i.idx === idx) as {
    status: string;
    attempts: number;
    error_code: string | null;
    image_sha256: string;
    est_cost_usd: number;
  };

export const rpcNames = () => world().db.rpcCalls.map((c) => c.name);

/** 서버가 첫 바이트를 확인하므로 형식에 맞는 머리를 붙인다 */
export function imageBytes(n: number, mediaType = "image/png"): Buffer {
  const signature = mediaType === "image/jpeg" ? "ffd8ff" : "89504e470d0a1a0a";
  return Buffer.concat([Buffer.from(signature, "hex"), Buffer.from(`problem-image-${n}`)]);
}

export function image(n: number, mediaType = "image/png") {
  return { media_type: mediaType, data: imageBytes(n, mediaType).toString("base64") };
}

export const imageHash = (n: number) => createHash("sha256").update(imageBytes(n)).digest("hex");

// ── 요청 ──

export const ORIGIN = "https://mathocr.ai.kr";
export const HOME_IP = "211.36.1.10";

export function request(
  path: string,
  body?: unknown,
  headers: Record<string, string | null> = {},
  method = "POST"
): Request {
  const merged: Record<string, string> = {};
  const all = { origin: ORIGIN, "content-type": "application/json", "x-forwarded-for": HOME_IP, ...headers };
  for (const [key, value] of Object.entries(all)) if (value !== null) merged[key] = value;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers: merged,
    ...(method === "GET" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body ?? {}) }),
  });
}

type Handler = (...args: never[]) => Promise<Response>;

export async function invoke(handler: unknown, req: Request, params?: { id: string }) {
  const run = handler as (r: Request, c?: unknown) => ReturnType<Handler>;
  const response = await world().requestHeaders.run(req.headers, () =>
    run(req, params ? { params: Promise.resolve(params) } : undefined)
  );
  const text = await response.text();
  return {
    status: response.status,
    body: (text ? JSON.parse(text) : null) as Record<string, never> & Record<string, unknown>,
    headers: response.headers,
  };
}

// ── 공급자 응답 ──

export const mathpixOk = (text = "값을 구하시오"): FakeReply => ({ status: 200, json: { text } });

export const claudeText = (text: string, extra: Partial<FakeReply> = {}): FakeReply =>
  ({
    status: 200,
    json: {
      content: [{ type: "text", text }],
      stop_reason: "end_turn",
      usage: { input_tokens: 1000, output_tokens: 200 },
    },
    ...extra,
  }) as FakeReply;

export const claudeOk = (extra: Partial<FakeReply> = {}): FakeReply =>
  claudeText(JSON.stringify({ content: [{ type: "text", value: "1+1의 값은?" }] }), extra);

export const claudeOverloaded = (): FakeReply => ({
  status: 529,
  json: { error: { type: "overloaded_error", message: "Overloaded" } },
});

export const geminiOk = (): FakeReply => ({
  status: 200,
  json: {
    candidates: [
      { content: { parts: [{ text: JSON.stringify({ problems: [{ label: "1", box_2d: [10, 10, 500, 500], figures: [] }] }) }] } },
    ],
    usageMetadata: { promptTokenCount: 1500, candidatesTokenCount: 100 },
  },
});
