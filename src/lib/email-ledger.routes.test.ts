// 재가입 원장(0032)에 걸린 실제 코드를 가짜 Supabase 로 부른다 — 탈퇴·가입 지급·정리 cron,
// 그리고 지급 거절 표시를 읽는 곳(크레딧 내역·온보딩 메일).
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

import { emailLedgerHmac } from "./email-ledger.ts";

// ── 모듈 바꿔 끼우기: `@/…` 별칭 해석 + 바깥 서비스에 닿는 모듈만 가짜로 ──
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS = {
  "lib/supabase/admin": stub("export const createAdminClient = () => globalThis.__ledger.admin;"),
  "lib/supabase/auth-helper": stub("export const getAuthUser = async () => globalThis.__ledger.user;"),
  "lib/rate-limit": stub("export const checkRateLimit = async () => ({ allowed: true, retryAfter: 0 });"),
  "lib/signup-alert": stub("export const checkSignupSurge = async () => {};"),
};
const loader = `
import { existsSync } from "node:fs";
const SRC = ${JSON.stringify(new URL("../", import.meta.url).href)};
const STUBS = ${JSON.stringify(STUBS)};
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/server") return nextResolve("next/server.js", context);
  if (specifier.startsWith("@/")) {
    const key = specifier.slice(2);
    if (STUBS[key]) return { url: STUBS[key], shortCircuit: true };
    return nextResolve(new URL(key + ".ts", SRC).href, context);
  }
  if (specifier.startsWith(".") && context.parentURL?.startsWith(SRC)) {
    const url = new URL(specifier + ".ts", context.parentURL);
    if (existsSync(url)) return nextResolve(url.href, context);
  }
  return nextResolve(specifier, context);
}`;
register(stub(loader));

// ── 가짜 Supabase: 부른 순서를 기록하고, 표·RPC 별 응답을 시험이 정한다 ──
type Result = { data?: unknown; error?: { message: string } | null; count?: number; throws?: string };
type Row = Record<string, unknown>;
const state = {
  calls: [] as string[],
  rpcArgs: [] as [string, Record<string, unknown>][],
  responses: {} as Record<string, Result>,
  /** 여기에 행을 넣은 표는 select 의 조건(eq·is·not·gt·gte·lte)을 실제로 걸러서 돌려준다 */
  tables: {} as Record<string, Row[]>,
  /** 이 칸을 읽는 select 만 실패시킨다(tables 를 쓰는 표에도 적용) */
  failSelect: null as null | { column: string; throws: boolean },
  user: null as null | { id: string; email: string; email_confirmed_at?: string; created_at?: string },
  admin: null as unknown,
};
(globalThis as unknown as { __ledger: typeof state }).__ledger = state;

function matches(row: Row, [op, column, value, extra]: unknown[]): boolean {
  const v = (row[column as string] ?? null) as never;
  switch (op) {
    case "eq": return v === value;
    case "is": return v === value;
    case "not": return !(value === "is" && v === extra);
    case "gt": return v !== null && v > (value as never);
    case "gte": return v !== null && v >= (value as never);
    case "lte": return v !== null && v <= (value as never);
    default: return true;
  }
}

function query(table: string) {
  const ops: unknown[][] = [];
  const chain: unknown = new Proxy({}, {
    get(_target, prop: string) {
      if (prop === "then") {
        return (done: (value: Result) => void) => {
          const verb = String(ops[0]?.[0]);
          const name = `${table}.${verb}`;
          state.calls.push(name);
          const rows = state.tables[table];
          if (verb === "select" && state.failSelect && String(ops[0][1]).includes(state.failSelect.column)) {
            if (state.failSelect.throws) throw new Error("network down");
            return done({ data: null, error: { message: `column ${state.failSelect.column} does not exist` } });
          }
          if (verb === "select" && rows) {
            return done({ data: rows.filter((row) => ops.every((op) => matches(row, op))), error: null });
          }
          const single = ops.some(([op]) => op === "maybeSingle");
          done(state.responses[name] ?? { data: single ? null : [], error: null });
        };
      }
      return (...args: unknown[]) => { ops.push([prop, ...args]); return chain; };
    },
  });
  return chain;
}
state.admin = {
  from: query,
  rpc: async (name: string, args: Record<string, unknown>) => {
    state.calls.push(`rpc.${name}`);
    state.rpcArgs.push([name, args]);
    const response = state.responses[`rpc.${name}`];
    if (response?.throws) throw new Error(response.throws);
    return response ?? { data: null, error: null };
  },
  storage: { from: () => ({ remove: async () => { state.calls.push("storage.remove"); return { error: null }; } }) },
  auth: {
    admin: {
      deleteUser: async () => { state.calls.push("auth.deleteUser"); return { error: null }; },
      getUserById: async () => ({ data: { user: { email_confirmed_at: "2026-12-01T00:00:00Z" } }, error: null }),
    },
  },
};

const KEY = "test-only-fake-key-not-a-secret-000"; // 시험용 가짜 값 — 운영 키 아님
const EMAIL = "Teacher@Example.com";
const expectedHmac = () => {
  const r = emailLedgerHmac(EMAIL, KEY);
  return r.ok ? r.hmac : "";
};
const DESTRUCTIVE = ["storage.remove", "file_box_purges.upsert", "ai_usage_log.update", "auth.deleteUser"];

beforeEach(() => {
  state.calls = [];
  state.rpcArgs = [];
  state.responses = {};
  state.tables = {};
  state.failSelect = null;
  state.user = { id: "user-1", email: EMAIL, email_confirmed_at: "2026-12-11T00:00:00Z" };
  process.env.EMAIL_LEDGER_HMAC_KEY = KEY;
  process.env.CRON_SECRET = "test-cron";
  delete process.env.ALLOW_PLUS_ALIAS_SIGNUP;
});

const quiet = async <T>(run: () => Promise<T>): Promise<T> => {
  const { error, warn, info, log } = console;
  console.error = console.warn = console.info = console.log = () => {};
  try {
    return await run();
  } finally {
    Object.assign(console, { error, warn, info, log });
  }
};

async function deleteAccount() {
  const { POST } = await import("../app/api/account/delete/route.ts");
  const { NextRequest } = await import("next/server");
  const request = new NextRequest("http://localhost/api/account/delete", {
    method: "POST",
    body: JSON.stringify({ confirmEmail: state.user!.email }),
  });
  const response = await quiet(() => POST(request));
  return { status: response.status, body: await response.json() };
}

test("탈퇴: 결제 스냅샷 → 원장 기록 → 삭제 순서이고 지문·보유 기간을 보낸다", async () => {
  const result = await deleteAccount();
  assert.deepEqual(result, { status: 200, body: { success: true } });
  assert.deepEqual(state.rpcArgs, [["ledger_record_deletion", {
    p_user_id: "user-1", p_email_hmac: expectedHmac(), p_retention_days: 365,
  }]]);
  assert.equal(state.calls.filter((c) => c === "profiles.select").length, 1); // 관리자 확인과 한 번에
  const at = (name: string) => state.calls.indexOf(name);
  assert.ok(at("payments.update") < at("rpc.ledger_record_deletion"), state.calls.join(" → "));
  for (const step of DESTRUCTIVE.filter((s) => s !== "storage.remove")) {
    assert.ok(at(step) > at("rpc.ledger_record_deletion"), `${step} 가 원장 기록보다 앞섬`);
  }
});

const ledgerCalls = () => state.rpcArgs.map(([, args]) => args.p_email_hmac);

test("탈퇴: 로그인 이메일을 바꾼 계정은 처음 가입한 이메일 지문도 남긴다", async () => {
  state.responses["profiles.select"] = { data: { role: "user", email: "first@example.com" }, error: null };
  assert.equal((await deleteAccount()).status, 200);
  const first = emailLedgerHmac("first@example.com", KEY);
  assert.deepEqual(ledgerCalls(), [expectedHmac(), first.ok ? first.hmac : ""]);
  assert.ok(state.calls.lastIndexOf("rpc.ledger_record_deletion") < state.calls.indexOf("auth.deleteUser"));
});

test("탈퇴: 가입 이메일이 같은 메일함이면 한 번만 남긴다", async () => {
  state.responses["profiles.select"] = { data: { role: "user", email: "teacher+old@example.com" }, error: null };
  assert.equal((await deleteAccount()).status, 200);
  assert.deepEqual(ledgerCalls(), [expectedHmac()]);
});

for (const [name, arrange] of [
  ["프로필(관리자 여부·가입 이메일) 조회 실패", () => {
    state.responses["profiles.select"] = { data: null, error: { message: "db down" } };
  }],
  ["키 누락", () => { delete process.env.EMAIL_LEDGER_HMAC_KEY; }],
  ["이메일 정규화 불가", () => { state.user!.email = "...@gmail.com"; }],
  ["원장 기록 실패(0032 미적용 등)", () => {
    state.responses["rpc.ledger_record_deletion"] = { error: { message: "function does not exist" } };
  }],
] as const) {
  test(`탈퇴 중단(500): ${name} → 아무것도 지우지 않는다`, async () => {
    arrange();
    // 지울 것이 있는 회원이어도 손대지 않아야 한다
    state.responses["conversion_reports.select"] = { data: [{ original_image_path: "a.png" }], error: null };
    const result = await deleteAccount();
    assert.equal(result.status, 500);
    assert.deepEqual(state.calls.filter((c) => DESTRUCTIVE.includes(c)), []);
  });
}

async function claim() {
  const { claimSignupCredits } = await import("./signup-credits.ts");
  return quiet(() => claimSignupCredits(state.user!));
}

// 지급 수(p_credits)는 가입 시각으로 정해 항상 보낸다 — 이 파일의 기본 사용자는 가입 시각을 알 수 없어(가짜 profiles 조회가 빈 값, created_at 없음) 15다.
test("가입 지급: 지문과 지급 수(p_credits)를 함께 보낸다", async () => {
  state.responses["rpc.grant_signup_credits"] = { data: { success: true, credits_granted: 15 }, error: null };
  assert.deepEqual(await claim(), { granted: true, credits_granted: 15 });
  assert.deepEqual(state.rpcArgs, [["grant_signup_credits", { p_user_id: "user-1", p_email_hmac: expectedHmac(), p_credits: 15 }]]);
});

test("가입 지급: 키가 없으면 지문 없이(p_email_hmac 없이) 부르고 지급은 계속된다 — 지급 수는 그래도 보낸다", async () => {
  delete process.env.EMAIL_LEDGER_HMAC_KEY;
  state.responses["rpc.grant_signup_credits"] = { data: { success: true, credits_granted: 15 }, error: null };
  assert.equal((await claim()).granted, true);
  assert.deepEqual(state.rpcArgs, [["grant_signup_credits", { p_user_id: "user-1", p_credits: 15 }]]);
});

// ── 가입 15 → 10 (D-071): 가입 시각에 따라 15 또는 10, 5는 절대 아니다 ──
const plans = (await import("./plans.ts")) as typeof import("./plans");
const FROM_MS = Date.parse(plans.SIGNUP_FREE_CREDITS_10_FROM);
const iso = (ms: number) => new Date(ms).toISOString();

/** 지급 RPC 가 받은 p_credits — 이 호출이 없으면 undefined */
const sentCredits = () => state.rpcArgs.find(([name]) => name === "grant_signup_credits")?.[1].p_credits;

for (const [name, createdAt, expected] of [
  ["전환 시각 1초 전 가입 → 15", iso(FROM_MS - 1000), 15],
  ["전환 시각 정각 가입 → 10", iso(FROM_MS), 10],
  ["전환 시각 1초 뒤 가입 → 10", iso(FROM_MS + 1000), 10],
  ["2026-08-14 전에 가입하고 아직 못 받은 계정 → 15(5가 아니다)", "2026-08-13T00:00:00+09:00", 15],
  ["아주 옛날 가입 → 15", "2025-01-01T00:00:00Z", 15],
] as const) {
  test(`가입 지급 수(profiles.created_at): ${name}`, async () => {
    state.responses["profiles.select"] = { data: { signup_credits_granted_at: null, created_at: createdAt }, error: null };
    state.responses["rpc.grant_signup_credits"] = { data: { success: true, credits_granted: expected }, error: null };
    assert.deepEqual(await claim(), { granted: true, credits_granted: expected });
    assert.equal(sentCredits(), expected);
  });
}

const AFTER = iso(FROM_MS + 86_400_000);
const BEFORE = iso(FROM_MS - 86_400_000);
for (const [name, profile, userCreatedAt, expected] of [
  ["프로필 조회 실패 → 인증 서버의 user.created_at(전환 뒤)=10", { error: { message: "db down" } }, AFTER, 10],
  ["프로필 조회 실패 → user.created_at(전환 전)=15", { error: { message: "db down" } }, BEFORE, 15],
  ["프로필에 created_at 없음 → user.created_at=10", { data: { signup_credits_granted_at: null }, error: null }, AFTER, 10],
  ["프로필 created_at 이 이상한 날짜 → user.created_at=10", { data: { signup_credits_granted_at: null, created_at: "not-a-date" }, error: null }, AFTER, 10],
  ["프로필 조회 결과 없음(null) → user.created_at=10", { data: null, error: null }, AFTER, 10],
  ["프로필 조회 실패 + user.created_at 없음 → 15", { error: { message: "db down" } }, undefined, 15],
  ["프로필도 user 도 이상한 날짜 → 15", { data: { signup_credits_granted_at: null, created_at: "내일" }, error: null }, "also-bad", 15],
  ["프로필 created_at 이 읽히면 user.created_at 보다 우선(둘이 달라도)", { data: { signup_credits_granted_at: null, created_at: BEFORE }, error: null }, AFTER, 15],
] as const) {
  test(`가입 지급 수(가입 시각을 못 읽을 때): ${name} — 로그인은 막히지 않고 지급은 계속된다`, async () => {
    state.responses["profiles.select"] = profile as Result;
    if (userCreatedAt !== undefined) (state.user as { created_at?: string }).created_at = userCreatedAt;
    state.responses["rpc.grant_signup_credits"] = { data: { success: true, credits_granted: expected }, error: null };
    assert.deepEqual(await claim(), { granted: true, credits_granted: expected });
    assert.equal(sentCredits(), expected);
  });
}

test("가입 지급 수: 5는 어떤 입력에서도 보내지 않는다(지급용 함수는 크레딧 내역용 함수와 다르다)", async () => {
  const sent = new Set<unknown>();
  for (const createdAt of ["1970-01-01T00:00:00Z", "2026-08-13T23:59:59+09:00", "2026-08-14T00:00:00+09:00", BEFORE, iso(FROM_MS), "", "x", null, undefined]) {
    sent.add(plans.signupGrantCreditsAt(createdAt as string | null | undefined));
  }
  assert.deepEqual([...sent].sort(), [10, 15]);
});

test("가입 지급: RPC 가 돌려준 credits_granted 를 그대로 알리고, 없으면 보낸 지급 수를 쓴다", async () => {
  state.user!.created_at = AFTER;
  state.responses["rpc.grant_signup_credits"] = { data: { success: true }, error: null };
  assert.deepEqual(await claim(), { granted: true, credits_granted: 10 });
  state.rpcArgs = [];
  state.responses["rpc.grant_signup_credits"] = { data: { success: true, credits_granted: 15 }, error: null };
  assert.deepEqual(await claim(), { granted: true, credits_granted: 15 }, "DB 가 정한 값이 우선");
});

test("가입 지급 수: 이미 받은 계정은 RPC 를 부르지 않고 지금처럼 아무것도 안 한다", async () => {
  state.user!.created_at = AFTER;
  state.responses["profiles.select"] = { data: { signup_credits_granted_at: "2026-12-20T00:00:00Z", created_at: AFTER }, error: null };
  assert.deepEqual(await claim(), { granted: false, credits_granted: 0 });
  assert.deepEqual(state.rpcArgs, []);
});

for (const dbError of ["already_granted", "already_granted_before", "user_not_found", "invalid_credits"]) {
  test(`가입 지급: DB 가 ${dbError} 로 거절하면 지급 없음으로 돌려준다(오류로 번지지 않는다)`, async () => {
    state.user!.created_at = AFTER;
    state.responses["rpc.grant_signup_credits"] = { data: { success: false, error: dbError }, error: null };
    assert.deepEqual(await claim(), { granted: false, credits_granted: 0 });
    assert.equal(sentCredits(), 10);
  });
}

test("가입 지급: 지급 RPC 가 실패해도(0032 새 판 미적용 등) 던지지 않고 지급 없음 — 다음 로그인 때 다시 시도", async () => {
  state.user!.created_at = AFTER;
  state.responses["rpc.grant_signup_credits"] = { error: { message: "function public.grant_signup_credits(p_credits => integer) does not exist" } };
  assert.deepEqual(await claim(), { granted: false, credits_granted: 0 });
});

/** 지급을 부르고 console 로그를 `[수준] 내용` 줄로 모아 돌려준다 */
async function claimWithLogs() {
  const { claimSignupCredits } = await import("./signup-credits.ts");
  const lines: string[] = [];
  const saved = { error: console.error, warn: console.warn, info: console.info, log: console.log };
  for (const level of ["error", "warn", "info", "log"] as const) {
    console[level] = (...args: unknown[]) =>
      void lines.push(`[${level}] ${args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ")}`);
  }
  try {
    const result = await claimSignupCredits(state.user!);
    return { result, lines };
  } finally {
    Object.assign(console, saved);
  }
}

// 운영 중인 앱 가입에도 쓰이는 경로라 키가 없어도 지급은 막지 않는다(fail-open). 대신 오류 수준의 고정 문구를 남겨
// 운영자가 로그에서 찾게 한다 — 키가 빠진 채로는 탈퇴 후 재가입·같은 메일함 대조가 조용히 꺼진다.
for (const [name, key] of [
  ["키 없음", undefined],
  ["너무 짧은 키", "short-key-do-not-log"],
] as const) {
  test(`가입 지급: ${name} → 지급은 계속하되 고정 문구 오류 로그를 남긴다(이메일·키 값은 없다)`, async () => {
    if (key === undefined) delete process.env.EMAIL_LEDGER_HMAC_KEY;
    else process.env.EMAIL_LEDGER_HMAC_KEY = key;
    state.responses["rpc.grant_signup_credits"] = { data: { success: true, credits_granted: 15 }, error: null };
    const { result, lines } = await claimWithLogs();
    assert.equal(result.granted, true);
    assert.deepEqual(state.rpcArgs, [["grant_signup_credits", { p_user_id: "user-1", p_credits: 15 }]]);
    const tagged = lines.filter((line) => line.includes("[email-ledger] missing key"));
    assert.equal(tagged.length, 1, lines.join("\n"));
    assert.ok(tagged[0].startsWith("[error]"));
    const logged = lines.join("\n");
    assert.ok(!logged.toLowerCase().includes(EMAIL.toLowerCase()), "이메일 원문이 로그에 있다");
    if (key) assert.ok(!logged.includes(key), "키 값이 로그에 있다");
  });
}

test("가입 지급 거절 경로(+별칭)에서도 키가 없으면 같은 오류 로그를 남긴다 — 승계는 건너뛰고 거절은 그대로", async () => {
  delete process.env.EMAIL_LEDGER_HMAC_KEY;
  state.user!.email = "teacher+again@example.com";
  const { result, lines } = await claimWithLogs();
  assert.equal(result.granted, false);
  assert.deepEqual(state.rpcArgs, []);
  const tagged = lines.filter((line) => line.includes("[email-ledger] missing key"));
  assert.equal(tagged.length, 1, lines.join("\n"));
  assert.ok(tagged[0].startsWith("[error]"));
  assert.ok(!lines.join("\n").includes("teacher+again"));
});

test("가입 지급: 키가 정상이면 키 없음 로그가 없다", async () => {
  state.responses["rpc.grant_signup_credits"] = { data: { success: true, credits_granted: 15 }, error: null };
  const { lines } = await claimWithLogs();
  assert.ok(!lines.some((line) => line.includes("[email-ledger] missing key")), lines.join("\n"));
  assert.ok(!lines.some((line) => line.startsWith("[error]")), lines.join("\n"));
});

test("가입 지급: 예전에 받은 이메일(already_granted_before)은 지급 없음", async () => {
  state.responses["rpc.grant_signup_credits"] = { data: { success: false, error: "already_granted_before" }, error: null };
  assert.deepEqual(await claim(), { granted: false, credits_granted: 0 });
});

test("가입 지급 거절(+별칭): 지급 함수는 안 부르고 웹 사용 수 승계만 한다", async () => {
  state.user!.email = "teacher+again@example.com";
  assert.deepEqual(await claim(), { granted: false, credits_granted: 0 });
  assert.deepEqual(state.rpcArgs, [["apply_email_identity", { p_user_id: "user-1", p_email_hmac: expectedHmac() }]]);
});

for (const [name, response] of [
  ["오류 응답(0032 미적용 등)", { error: { message: "function does not exist" } }],
  ["예외", { throws: "network down" }],
] as const) {
  test(`가입 지급 거절: 승계가 ${name}이어도 지급으로 넘어가지 않는다`, async () => {
    state.user!.email = "teacher+again@example.com";
    state.responses["rpc.apply_email_identity"] = response;
    state.responses["rpc.grant_signup_credits"] = { data: { success: true, credits_granted: 15 }, error: null };
    assert.deepEqual(await claim(), { granted: false, credits_granted: 0 });
    assert.ok(!state.calls.includes("rpc.grant_signup_credits"), state.calls.join(" → "));
  });
}

test("가입 지급 거절: 키가 없으면 아무 함수도 부르지 않는다", async () => {
  delete process.env.EMAIL_LEDGER_HMAC_KEY;
  state.user!.email = "teacher+again@example.com";
  assert.equal((await claim()).granted, false);
  assert.deepEqual(state.rpcArgs, []);
});

// ── 지급 거절 표시(signup_credits_denied_at)를 읽는 곳 ──

async function history() {
  const { GET } = await import("../app/api/credits/history/route.ts");
  const { NextRequest } = await import("next/server");
  const response = await quiet(() => GET(new NextRequest("http://localhost/api/credits/history")));
  const body = (await response.json()) as { events: { type: string; at: string }[] };
  return { status: response.status, signup: body.events.filter((e) => e.type === "signup").map((e) => e.at) };
}

const CREATED = "2026-12-01T00:00:00Z";
const GRANTED = "2026-12-02T00:00:00Z";

// 크레딧 내역의 가입 지급액 = 실제 지급과 같다: 2026-08-14 전에 지급 5 · 그 뒤 지급은 가입 시각에 따라 15(전환 시각 전) 또는 10
async function historyDelta(createdAt: string, grantedAt: string | undefined = GRANTED) {
  state.responses["profiles.select"] = {
    // grantedAt 이 빈 문자열이면 0027 미적용(지급 칸 자체가 없음)
    data: {
      credits: 0, expires_at: null, created_at: createdAt,
      ...(grantedAt ? { signup_credits_granted_at: grantedAt, signup_credits_denied_at: null } : {}),
    },
    error: null,
  };
  const { GET } = await import("../app/api/credits/history/route.ts");
  const { NextRequest } = await import("next/server");
  const response = await quiet(() => GET(new NextRequest("http://localhost/api/credits/history")));
  const body = (await response.json()) as { events: { type: string; delta: number }[] };
  return body.events.filter((e) => e.type === "signup").map((e) => e.delta);
}

const OLD_SIGNUP = "2026-08-13T23:59:59+09:00";
for (const [name, createdAt, grantedAt, expected] of [
  ["2026-08-14 전 가입·가입 때 지급(0027 백필: 지급 시각 = 가입 시각) = 5", OLD_SIGNUP, OLD_SIGNUP, 5],
  ["2026-08-14 전 가입·0027 미적용(지급 칸 없음) = 5", OLD_SIGNUP, "", 5],
  ["2026-08-14 전에 가입하고 그 뒤 인증해 지급받음 = 15", OLD_SIGNUP, GRANTED, 15],
  ["지급 시각이 2026-08-14 정각 = 15", "2026-08-01T00:00:00+09:00", "2026-08-14T00:00:00+09:00", 15],
  ["옛 가입을 전환 시각 뒤에 지급해도 15", OLD_SIGNUP, iso(FROM_MS + 86_400_000), 15],
  ["지급 시각을 못 읽으면 종전 규칙(가입 시각) = 5", OLD_SIGNUP, "not-a-date", 5],
  ["2026-08-14 부터 = 15", "2026-08-14T00:00:00+09:00", GRANTED, 15],
  ["전환 시각 1초 전 = 15", iso(FROM_MS - 1000), GRANTED, 15],
  ["전환 시각 정각 = 10", iso(FROM_MS), GRANTED, 10],
  ["전환 시각 1초 뒤 = 10", iso(FROM_MS + 1000), GRANTED, 10],
] as const) {
  test(`크레딧 내역 지급액: ${name} — 실제 지급 수와 같다`, async () => {
    assert.deepEqual(await historyDelta(createdAt, grantedAt), [expected]);
    // 5 는 그때 실제로 5를 준 옛 지급뿐 — 지금의 지급 함수가 주는 지급은 내역도 같은 값이다
    if (expected !== 5) assert.equal(plans.signupGrantCreditsAt(createdAt), expected);
  });
}

test("끝난 얼리버드 API: 안내하는 가입 무료 수는 상수에서 온다", async () => {
  const route = await import("../app/api/earlybird/apply/route.ts");
  for (const call of [route.GET, route.POST]) {
    const response = await call();
    assert.equal(response.status, 410);
    const { error } = (await response.json()) as { error: string };
    assert.ok(error.includes(`무료 체험 ${plans.SIGNUP_FREE_CREDITS}크레딧`), error);
  }
});

for (const [name, columns, expected] of [
  ["받은 계정은 지급 시각에 표시", { signup_credits_granted_at: GRANTED, signup_credits_denied_at: null }, [GRANTED]],
  ["거절 계정은 표시 없음", { signup_credits_granted_at: GRANTED, signup_credits_denied_at: GRANTED }, []],
  ["아직 못 받은 계정은 표시 없음", { signup_credits_granted_at: null, signup_credits_denied_at: null }, []],
  ["0032 미적용(거절 칸 없음)은 지금처럼 지급 시각", { signup_credits_granted_at: GRANTED }, [GRANTED]],
  ["0027 미적용(지급 칸 없음)은 가입 시각", {}, [CREATED]],
] as const) {
  test(`크레딧 내역: ${name}`, async () => {
    state.responses["profiles.select"] = {
      data: { credits: 0, expires_at: null, created_at: CREATED, ...columns },
      error: null,
    };
    assert.deepEqual(await history(), { status: 200, signup: [...expected] });
  });
}

test("온보딩 메일: 지급 거절 계정은 환영·리마인드 대상이 아니다", async () => {
  const day = 24 * 60 * 60 * 1000;
  const ago = (days: number) => new Date(Date.now() - days * day).toISOString();
  const row = (id: string, extra: Row): Row => ({
    id,
    email: `${id}@example.com`,
    credits: 15,
    expires_at: ago(-5),
    marketing_opt_in: true,
    created_at: ago(6),
    signup_credits_granted_at: ago(1),
    signup_credits_denied_at: null,
    onboarding_welcome_sent_at: null,
    onboarding_reminder_sent_at: null,
    ...extra,
  });
  state.tables.profiles = [
    row("new", {}),
    // 거절 계정이 결제·프로모션으로 크레딧을 가진 경우 — '무료 크레딧 지급' 메일이 나가면 안 된다
    row("denied-new", { signup_credits_denied_at: ago(1), credits: 100 }),
    row("quiet", { onboarding_welcome_sent_at: ago(5) }),
    row("denied-quiet", { onboarding_welcome_sent_at: ago(5), signup_credits_denied_at: ago(5) }),
  ];

  const { GET } = await import("../app/api/cron/onboarding-mail/route.ts");
  const { NextRequest } = await import("next/server");
  const request = new NextRequest("http://localhost/api/cron/onboarding-mail?dry=1", {
    headers: { authorization: "Bearer test-cron" },
  });
  const response = await quiet(() => GET(request));
  assert.equal(response.status, 200);
  const body = (await response.json()) as Record<"welcome" | "reminder", { candidates: { email: string }[] }>;
  const emails = (kind: "welcome" | "reminder") => body[kind].candidates.map((c) => c.email);
  assert.deepEqual(emails("welcome"), ["new@example.com"]);
  assert.deepEqual(emails("reminder"), ["quiet@example.com"]);
});

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const mailRow = (id: string, extra: Row): Row => ({
  id,
  email: `${id}@example.com`,
  credits: 15,
  expires_at: daysAgo(-5),
  marketing_opt_in: true,
  created_at: daysAgo(6),
  signup_credits_granted_at: daysAgo(1),
  signup_credits_denied_at: null,
  onboarding_welcome_sent_at: null,
  onboarding_reminder_sent_at: null,
  ...extra,
});

/** 실제 발송 경로를 돈다 — fetch 를 가짜로 바꿔 아무것도 밖으로 나가지 않는다. 받는 사람 순서대로 [이름, 안내판] */
async function sendOnboarding() {
  const sent: { to: string; html: string }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    sent.push(JSON.parse(String(init?.body)));
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  process.env.RESEND_API_KEY = "test-only-not-a-real-key";
  try {
    const { GET } = await import("../app/api/cron/onboarding-mail/route.ts");
    const { NextRequest } = await import("next/server");
    const request = new NextRequest("http://localhost/api/cron/onboarding-mail", {
      headers: { authorization: "Bearer test-cron" },
    });
    const response = await quiet(() => GET(request));
    assert.equal(response.status, 200);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.RESEND_API_KEY;
  }
  return sent.map(({ to, html }) => [to.split("@")[0], html.includes("https://mathocr.ai.kr/convert") ? "웹" : "프로그램"]);
}

test("온보딩 메일: 웹 무료를 다 쓴 사람에게는 프로그램 안내(환영·리마인드 모두), 대상·순서·발송 기록은 그대로", async () => {
  state.tables.profiles = [
    mailRow("fresh", { web_free_used: 0 }),
    mailRow("almost", { web_free_used: 9, credits: 6 }),
    mailRow("used-up", { web_free_used: 10, credits: 5 }),
    mailRow("over", { web_free_used: 15, credits: 1 }),
    mailRow("unknown", { web_free_used: null }),
    mailRow("quiet-left", { onboarding_welcome_sent_at: daysAgo(5), web_free_used: 0 }),
    mailRow("quiet-used", { onboarding_welcome_sent_at: daysAgo(5), web_free_used: 10 }),
  ];
  assert.deepEqual(await sendOnboarding(), [
    ["fresh", "웹"], ["almost", "웹"], ["used-up", "프로그램"], ["over", "프로그램"], ["unknown", "프로그램"],
    ["quiet-left", "웹"], ["quiet-used", "프로그램"],
  ]);
  assert.equal(state.calls.filter((c) => c === "profiles.update").length, 7);
});

for (const [name, throws] of [["오류 응답(0031 미적용 등)", false], ["예외", true]] as const) {
  test(`온보딩 메일: web_free_used 조회가 ${name}이어도 발송은 계속되고 프로그램 안내가 나간다`, async () => {
    state.tables.profiles = [mailRow("fresh", {}), mailRow("quiet", { onboarding_welcome_sent_at: daysAgo(5) })];
    state.failSelect = { column: "web_free_used", throws };
    assert.deepEqual(await sendOnboarding(), [["fresh", "프로그램"], ["quiet", "프로그램"]]);
    assert.equal(state.calls.filter((c) => c === "profiles.update").length, 2);
  });
}

test("온보딩 메일: 웹이 꺼져 있으면 남은 웹 무료와 상관없이 모두 프로그램 안내", async () => {
  state.tables.profiles = [mailRow("fresh", { web_free_used: 0 })];
  state.responses["service_flags.select"] = { data: { value: true }, error: null };
  assert.deepEqual(await sendOnboarding(), [["fresh", "프로그램"]]);
});

async function cron() {
  const { GET } = await import("../app/api/cron/signup-surge/route.ts");
  const { NextRequest } = await import("next/server");
  const request = new NextRequest("http://localhost/api/cron/signup-surge", {
    headers: { authorization: "Bearer test-cron" },
  });
  const response = await quiet(() => GET(request));
  return { status: response.status, body: await response.json() };
}

test("cron: 만료된 원장 행을 지우고 건수를 알린다", async () => {
  state.responses["email_abuse_ledger.delete"] = { count: 2, error: null };
  const result = await cron();
  assert.equal(result.status, 200);
  assert.equal(result.body.ledger_purged, 2);
  assert.ok(state.calls.includes("email_abuse_ledger.delete"));
});

test("cron: 원장 정리가 실패해도(0032 미적용) 감시는 성공", async () => {
  state.responses["email_abuse_ledger.delete"] = { error: { message: "relation does not exist" } };
  const result = await cron();
  assert.deepEqual([result.status, result.body.ledger_purged], [200, null]);
});
