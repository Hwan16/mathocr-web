// 결제·내역 라우트를 가짜 DB·가짜 나이스·가짜 메일로 부른다 — 웹 출시 기념가(D-072). `npm run test:pricing`
//   · 승인 전(nice/return): 지금 가격만 승인. 그 플랜의 다른 알려진 가격이면 '요금이 바뀌었어요'(승인 호출 0회)
//   · 승인 뒤 통보(nice·토스 webhook): 알려진 가격이면 지급(낸 금액으로 기록), 아니면 지급 없이 관리자 알림
//   · 지급 실패한 옛 가격 결제를 관리자 복구로 다시 지급
//   · 크레딧 내역·관리자 목록·일별 통계가 네 금액을 맞는 플랜으로 보여 준다
// 켠 상태와 끈 상태를 모두 본다: 이 파일은 켠 상태, payments.routes.off.test.ts 가 끈 상태로 다시 돌린다.
// plans.ts 의 스위치 값은 여기서 강제로 바꿔 읽으므로, 종료 때 상수를 끄더라도 이 시험은 그대로 유효하다.
// 실제 나이스·토스·메일 호출은 없다.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { register } from "node:module";
import test, { beforeEach } from "node:test";

const ON = process.env.PRICE_TEST_LAUNCH !== "off";

const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS = {
  "lib/supabase/admin": stub("export const createAdminClient = () => globalThis.__price.admin;"),
  "lib/supabase/auth-helper": stub("export const getAuthUser = async () => globalThis.__price.user;"),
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
}
export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context);
  if (url !== SRC + "lib/plans.ts") return result;
  const source = Buffer.from(result.source).toString("utf8");
  const marker = /(LAUNCH_PRICE: LaunchPrice = \\{\\s*active: )(?:true|false)/;
  if (!marker.test(source)) throw new Error("plans.ts 의 LAUNCH_PRICE 모양이 바뀌었다");
  return { ...result, source: source.replace(marker, "$1${ON}") };
}`;
register(stub(loader));

process.env.NEXT_PUBLIC_NICEPAY_CLIENT_KEY = "test-client";
process.env.NICEPAY_SECRET_KEY = "test-secret";
process.env.NICEPAY_API_BASE = "https://nicepay.invalid";
process.env.TOSS_SECRET_KEY = "test-toss";
process.env.RESEND_API_KEY = "re_test_not_a_key";
delete process.env.PAYMENTS_KILL_SWITCH;

// ── 가짜 DB ──
type Row = Record<string, unknown>;
type RpcReply = { data?: unknown; error?: { message: string } | null };
const state = {
  user: null as null | { id: string },
  tables: {} as Record<string, Row[]>,
  rpc: [] as { name: string; args: Row }[],
  rpcReply: (() => ({ data: { success: true }, error: null })) as (args: Row) => RpcReply,
  approvals: [] as { tid: string; amount: number }[],
  approveReply: null as null | (() => Response),
  mails: [] as { subject: string; html: string }[],
  mailMode: "ok" as "ok" | "reject" | "throw",
  tossPayment: {} as Row,
  tossCalls: 0,
  admin: null as unknown,
};
(globalThis as unknown as { __price: typeof state }).__price = state;

function query(table: string) {
  const ops: unknown[][] = [];
  const chain: unknown = new Proxy({}, {
    get(_target, prop: string) {
      if (prop === "then") {
        return (done: (value: unknown) => void, fail: (error: unknown) => void) => {
          try {
            done(run(table, ops));
          } catch (error) {
            fail(error);
          }
        };
      }
      return (...args: unknown[]) => { ops.push([prop, ...args]); return chain; };
    },
  });
  return chain;
}

function run(table: string, ops: unknown[][]) {
  const rows = (state.tables[table] ??= []);
  const verb = String(ops[0]?.[0]);
  const match = (row: Row) =>
    ops.every(([op, column, value]) => {
      const v = row[column as string] as never;
      if (op === "eq") return v === value;
      if (op === "in") return (value as unknown[]).includes(v);
      if (op === "gt") return v > (value as never);
      if (op === "gte") return v >= (value as never);
      if (op === "lt") return v < (value as never);
      return true;
    });
  if (verb === "upsert") {
    const row = ops[0][1] as Row;
    if (rows.some((r) => r.event_key === row.event_key)) return { data: [], error: null };
    rows.push({ id: `row-${rows.length + 1}`, received_at: new Date().toISOString(), ...row });
    return { data: [{ id: `row-${rows.length}` }], error: null };
  }
  if (verb === "update") {
    for (const row of rows.filter(match)) Object.assign(row, ops[0][1] as Row);
    return { data: null, error: null };
  }
  if (verb === "insert") {
    rows.push(ops[0][1] as Row);
    return { data: null, error: null };
  }
  let found = rows.filter(match);
  const range = ops.find(([op]) => op === "range");
  if (range) found = found.slice(range[1] as number, (range[2] as number) + 1);
  const limit = ops.find(([op]) => op === "limit");
  if (limit) found = found.slice(0, limit[1] as number);
  const single = ops.some(([op]) => op === "single" || op === "maybeSingle");
  return { data: single ? (found[0] ?? null) : found, error: null, count: rows.filter(match).length };
}

state.admin = {
  from: query,
  rpc: async (name: string, args: Row) => {
    state.rpc.push({ name, args });
    return state.rpcReply(args);
  },
};

globalThis.fetch = (async (input: unknown, init?: { body?: string; method?: string }) => {
  const url = String(input);
  if (url.startsWith("https://nicepay.invalid/v1/payments/")) {
    const tid = decodeURIComponent(url.slice(url.lastIndexOf("/") + 1));
    const { amount } = JSON.parse(init!.body!) as { amount: number };
    state.approvals.push({ tid, amount });
    if (state.approveReply) return state.approveReply();
    const orderId = lastOrderId;
    return new Response(JSON.stringify({ resultCode: "0000", status: "paid", tid, orderId, amount }), { status: 200 });
  }
  if (url === "https://api.resend.com/emails") {
    const mail = JSON.parse(init!.body!) as { subject: string; html: string };
    state.mails.push(mail);
    if (state.mailMode === "throw") throw new Error("mail down");
    return new Response("{}", { status: state.mailMode === "reject" ? 500 : 200 });
  }
  if (url.startsWith("https://api.tosspayments.com/v1/payments/")) {
    state.tossCalls += 1;
    return new Response(JSON.stringify(state.tossPayment), { status: 200 });
  }
  throw new Error(`예상 밖 외부 호출: ${url}`);
}) as typeof fetch;

const { NextRequest } = await import("next/server");
const plans = (await import("./plans.ts")) as typeof import("./plans");
const { buildOrderId } = (await import("./payments.ts")) as typeof import("./payments");

/** 지금 가격과, 같은 플랜의 다른 알려진 가격(켜면 원래 가격, 끄면 기념가) */
const NOW = ON ? { basic: 32900, pro: 65900 } : { basic: 34900, pro: 69900 };
const OTHER = ON ? { basic: 34900, pro: 69900 } : { basic: 32900, pro: 65900 };
const STALE_MESSAGE = "요금이 바뀌었어요. 결제되지 않았으니 충전 화면을 새로 열어 다시 결제해 주세요.";
const MISMATCH_MESSAGE = "결제 금액이 플랜 가격과 일치하지 않습니다.";

const USER = "11111111-2222-3333-4444-555555555555";
const ADMIN = "99999999-2222-3333-4444-555555555555";
let lastOrderId = "";
const order = (plan: "starter" | "basic" | "pro") => (lastOrderId = buildOrderId(plan, USER));
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const quiet = async <T>(work: () => Promise<T>): Promise<T> => {
  const { error, warn, info, log } = console;
  console.error = console.warn = console.info = console.log = () => {};
  try {
    return await work();
  } finally {
    Object.assign(console, { error, warn, info, log });
  }
};

beforeEach(() => {
  state.user = null;
  state.tables = {};
  state.rpc = [];
  state.rpcReply = () => ({ data: { success: true }, error: null });
  state.approvals = [];
  state.approveReply = null;
  state.mails = [];
  state.mailMode = "ok";
  state.tossPayment = {};
  state.tossCalls = 0;
});

const grants = () => state.rpc.filter((c) => c.name === "grant_plan_credits").map((c) => c.args);
const events = () => (state.tables.payment_events ?? []) as Row[];
const eventOf = (type: string) => events().filter((e) => e.event_type === type);
const snapshotPrice = (event: Row) => (event.raw as { plan_snapshot: { price: number } }).plan_snapshot.price;

test(`스위치가 시험 의도대로 강제됐다(${ON ? "켬" : "끔"})`, () => {
  assert.equal(plans.LAUNCH_PRICE.active, ON);
  assert.deepEqual(plans.PLANS.map((p) => p.price), [19900, NOW.basic, NOW.pro]);
});

// ── 승인 전 (nice/return) ──

async function returnPost(orderId: string, amount: string | number, tid = "tid-1") {
  const { POST } = await import("../app/api/payments/nice/return/route.ts");
  const authToken = "token-1";
  const form = new URLSearchParams({
    authResultCode: "0000",
    tid,
    orderId,
    amount: String(amount),
    authToken,
    signature: sha(`${authToken}test-client${amount}test-secret`),
  });
  const response = await quiet(() =>
    POST(new NextRequest("http://localhost/api/payments/nice/return", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    })),
  );
  assert.equal(response.status, 303);
  return new URL(response.headers.get("location")!);
}

for (const [plan, amount, credits] of [["basic", NOW.basic, 200], ["pro", NOW.pro, 500], ["starter", 19900, 100]] as const) {
  test(`승인 전: ${plan} ${amount}원(지금 가격)은 승인하고 그 금액으로 지급·기록한다`, async () => {
    const to = await returnPost(order(plan), amount);
    assert.equal(to.pathname, "/charge/success");
    assert.equal(to.searchParams.get("amount"), String(amount));
    assert.deepEqual(state.approvals, [{ tid: "tid-1", amount }]);
    assert.deepEqual(grants().map((g) => [g.p_amount, g.p_credits, g.p_transaction_id]), [[amount, credits, "tid-1"]]);
    const [approved] = eventOf("approved");
    assert.equal(approved.amount, String(amount));
    assert.equal(snapshotPrice(approved), amount);
  });
}

for (const [plan, amount] of [["basic", OTHER.basic], ["pro", OTHER.pro]] as const) {
  test(`승인 전: ${plan} ${amount}원(옛 화면의 가격)은 승인하지 않고 '요금이 바뀌었어요'`, async () => {
    const to = await returnPost(order(plan), amount);
    assert.equal(to.pathname, "/charge/fail");
    assert.equal(to.searchParams.get("message"), STALE_MESSAGE);
    assert.equal(to.searchParams.get("code"), null);
    assert.equal(state.approvals.length, 0, "승인 API 를 부르지 않는다");
    assert.equal(grants().length, 0);
    assert.equal(events().length, 0);
  });
}

for (const [plan, amount] of [
  ["basic", 1],
  ["basic", 19900],
  ["basic", NOW.pro],
  ["pro", NOW.basic],
  ["pro", OTHER.basic],
  ["pro", 19900],
  ["basic", `${NOW.basic}.5`],
  ["basic", "abc"],
] as const) {
  test(`승인 전: ${plan} 주문에 ${amount}원은 기존 문구로 거절(승인 0회)`, async () => {
    const to = await returnPost(order(plan), amount);
    assert.equal(to.searchParams.get("message"), MISMATCH_MESSAGE);
    assert.equal(state.approvals.length, 0);
    assert.equal(grants().length, 0);
  });
}

test("승인 전: 승인 결과를 모르면 낸 금액으로 '확인 중' 기록을 남긴다", async () => {
  state.approveReply = () => new Response("<html>Bad Gateway</html>", { status: 502 });
  const to = await returnPost(order("basic"), NOW.basic);
  assert.equal(to.searchParams.get("code"), "APPROVAL_PENDING");
  const [pending] = eventOf("approval_pending");
  assert.equal(pending.amount, String(NOW.basic));
  assert.equal(snapshotPrice(pending), NOW.basic);
  assert.equal(grants().length, 0);
});

// ── 승인 뒤 통보 (nice/webhook) ──

async function webhookPost(orderId: string, amount: unknown, { tid = "tid-1", signature }: { tid?: string; signature?: string } = {}) {
  const { POST } = await import("../app/api/payments/nice/webhook/route.ts");
  const ediDate = "2027-03-01T00:00:00+0900";
  const body = {
    resultCode: "0000",
    status: "paid",
    tid,
    orderId,
    amount,
    ediDate,
    signature: signature ?? sha(`${tid}${amount}${ediDate}test-secret`),
  };
  const response = await quiet(() =>
    POST(new NextRequest("http://localhost/api/payments/nice/webhook", { method: "POST", body: JSON.stringify(body) })),
  );
  return { status: response.status, text: await response.text() };
}

for (const [plan, amount, credits, days] of [
  ["basic", NOW.basic, 200, 180],
  ["basic", OTHER.basic, 200, 180],
  ["pro", NOW.pro, 500, 365],
  ["pro", OTHER.pro, 500, 365],
  ["starter", 19900, 100, 90],
] as const) {
  for (const [kind, sent] of [["숫자", amount], ["문자열", String(amount)]] as const) {
    test(`통보: ${plan} ${amount}원(${kind})은 ${credits}크레딧 지급, 기록은 낸 금액`, async () => {
      const res = await webhookPost(order(plan), sent);
      assert.deepEqual([res.status, res.text], [200, "OK"]);
      assert.deepEqual(
        grants().map((g) => [g.p_amount, g.p_credits, g.p_validity_days, g.p_user_id]),
        [[amount, credits, days, USER]],
      );
      const [approved] = eventOf("approved");
      assert.equal(approved.amount, String(amount));
      assert.equal(snapshotPrice(approved), amount);
      assert.equal(state.mails.length, 0);
    });
  }
}

const UNKNOWN: [string, "basic" | "pro", unknown][] = [
  ["Basic 주문에 Pro 금액", "basic", NOW.pro],
  ["Basic 주문에 1원", "basic", 1],
  ["Pro 주문에 Starter 금액", "pro", 19900],
  ["Pro 주문에 Basic 지금 금액", "pro", NOW.basic],
  ["Pro 주문에 Basic 다른 금액", "pro", OTHER.basic],
  ["빈 문자열", "basic", ""],
  ["소수", "basic", `${NOW.basic}.5`],
  ["숫자가 아닌 글자", "basic", "<b>x</b>"],
];
for (const [name, plan, amount] of UNKNOWN) {
  test(`통보: ${name}(${amount}) — 지급하지 않고 관리자 알림 1통, 응답은 200 OK`, async () => {
    const orderId = order(plan);
    const res = await webhookPost(orderId, amount);
    assert.deepEqual([res.status, res.text], [200, "OK"]);
    assert.equal(grants().length, 0);
    assert.equal(events().length, 0, "미지급 복구 목록에 섞이지 않는다");
    assert.equal(state.mails.length, 1);
    assert.match(state.mails[0].subject, /금액/);
    assert.ok(state.mails[0].html.includes(orderId) && state.mails[0].html.includes("tid-1"));
    assert.ok(!state.mails[0].html.includes("<b>x</b>"), "통보 값은 이스케이프해 넣는다");
  });
}

for (const mode of ["reject", "throw"] as const) {
  test(`통보: 알림 메일이 실패(${mode})해도 응답은 200 OK`, async () => {
    state.mailMode = mode;
    const res = await webhookPost(order("basic"), 1);
    assert.deepEqual([res.status, res.text], [200, "OK"]);
    assert.equal(grants().length, 0);
  });
}

test("통보: 서명이 틀리면 알려지지 않은 금액이어도 알림·지급 없음", async () => {
  const res = await webhookPost(order("basic"), 1, { signature: "0".repeat(64) });
  assert.equal(res.status, 200);
  assert.equal(state.mails.length, 0);
  assert.equal(grants().length, 0);
});

test("통보: 같은 tid 두 번 — 두 번째는 '이미 지급'으로 끝나고 승인 기록은 하나", async () => {
  const orderId = order("basic");
  assert.equal((await webhookPost(orderId, OTHER.basic)).status, 200);
  state.rpcReply = () => ({ data: { success: false, error: "duplicate_transaction" }, error: null });
  const again = await webhookPost(orderId, OTHER.basic);
  assert.deepEqual([again.status, again.text], [200, "OK"]);
  assert.equal(eventOf("approved").length, 1);
  assert.equal(eventOf("grant_failed").length, 0);
});

// ── 지급 실패 → 관리자 복구 ──

async function recover(tid: string) {
  const { POST } = await import("../app/api/admin/payments/recovery/route.ts");
  state.user = { id: ADMIN };
  state.tables.profiles = [{ id: ADMIN, role: "admin" }];
  const response = await quiet(() =>
    POST(new NextRequest("http://localhost/api/admin/payments/recovery", { method: "POST", body: JSON.stringify({ tid }) })),
  );
  return { status: response.status, body: (await response.json()) as Row };
}

for (const [name, amount] of [["옛 화면·다른 가격", OTHER.basic], ["지금 가격", NOW.basic]] as const) {
  test(`복구: 통보 지급이 실패한 ${amount}원 결제(${name})를 다시 지급한다`, async () => {
    state.rpcReply = () => ({ data: null, error: { message: "db down" } });
    const res = await webhookPost(order("basic"), amount);
    assert.equal(res.status, 500);
    const [failed] = eventOf("grant_failed");
    assert.equal(failed.amount, String(amount));
    assert.equal(snapshotPrice(failed), amount);
    assert.equal(state.mails.length, 1, "지급 실패 경보");

    state.rpc = [];
    state.rpcReply = () => ({ data: { success: true }, error: null });
    const done = await recover("tid-1");
    assert.deepEqual([done.status, done.body.success, done.body.credits], [200, true, 200]);
    assert.deepEqual(grants().map((g) => [g.p_amount, g.p_credits, g.p_validity_days]), [[amount, 200, 180]]);
  });
}

test("복구: 승인 직후(return) 지급 실패도 같은 금액으로 다시 지급한다", async () => {
  state.rpcReply = () => ({ data: null, error: { message: "db down" } });
  const to = await returnPost(order("pro"), NOW.pro);
  assert.equal(to.searchParams.get("code"), "GRANT_PENDING");
  assert.equal(eventOf("grant_failed")[0].amount, String(NOW.pro));
  state.rpc = [];
  state.rpcReply = () => ({ data: { success: true }, error: null });
  assert.equal((await recover("tid-1")).status, 200);
  assert.deepEqual(grants().map((g) => [g.p_amount, g.p_credits]), [[NOW.pro, 500]]);
});

// ── 토스 ──

async function tossWebhook(orderId: string, totalAmount: unknown) {
  const { POST } = await import("../app/api/payments/webhook/route.ts");
  state.tossPayment = { status: "DONE", orderId, totalAmount };
  const response = await quiet(() =>
    POST(new NextRequest("http://localhost/api/payments/webhook", {
      method: "POST",
      body: JSON.stringify({ eventType: "PAYMENT_STATUS_CHANGED", data: { paymentKey: "key-1", status: "DONE" } }),
    })),
  );
  return { status: response.status, body: (await response.json()) as Row };
}

for (const amount of [NOW.basic, OTHER.basic]) {
  test(`토스 통보: Basic ${amount}원은 지급(기록 ${amount})`, async () => {
    assert.deepEqual(await tossWebhook(order("basic"), amount), { status: 200, body: { ok: true } });
    assert.deepEqual(grants().map((g) => [g.p_amount, g.p_credits, g.p_transaction_id]), [[amount, 200, "key-1"]]);
  });
}

for (const [name, plan, amount] of [
  ["Pro 주문에 Basic 지금 금액", "pro", NOW.basic],
  ["Pro 주문에 Basic 다른 금액", "pro", OTHER.basic],
  ["금액이 문자열", "basic", String(NOW.basic)],
  ["금액 없음", "basic", undefined],
] as const) {
  test(`토스 통보: ${name} — 지급하지 않는다`, async () => {
    assert.deepEqual(await tossWebhook(order(plan), amount), { status: 200, body: { ignored: true } });
    assert.equal(grants().length, 0);
  });
}

test("토스 승인(confirm)은 지금 가격만 — 다른 알려진 가격은 승인 호출 없이 기존 문구", async () => {
  const { POST } = await import("../app/api/payments/confirm/route.ts");
  state.user = { id: USER };
  const response = await quiet(() =>
    POST(new NextRequest("http://localhost/api/payments/confirm", {
      method: "POST",
      body: JSON.stringify({ paymentKey: "key-1", orderId: order("basic"), amount: OTHER.basic }),
    })),
  );
  assert.equal(response.status, 400);
  assert.equal(((await response.json()) as Row).error, MISMATCH_MESSAGE);
  assert.equal(state.tossCalls, 0);
});

// ── 금액으로 플랜을 찾는 화면 ──

// 네 금액 + Starter + 알려진 가격이 아닌 옛 결제(부분 환불 등)
const PAID = [
  [19900, 100, "Starter"],
  [32900, 200, "Basic"],
  [34900, 200, "Basic"],
  [65900, 500, "Pro"],
  [69900, 500, "Pro"],
  [17450, 200, null],
] as const;

const paymentRows = () =>
  PAID.map(([amount, credits], i) => ({
    id: `p${i}`,
    user_id: USER,
    email: "t@example.com",
    amount,
    credits_added: credits,
    pg_transaction_id: `tid-${i}`,
    status: "completed",
    created_at: new Date(Date.now() - (i + 1) * 60_000).toISOString(),
    profiles: { email: "t@example.com" },
  }));

test("크레딧 내역: 네 금액 모두 맞는 플랜 이름, 알려지지 않은 금액·크레딧 수가 다른 행은 '크레딧 구매'", async () => {
  const { GET } = await import("../app/api/credits/history/route.ts");
  state.user = { id: USER };
  state.tables.profiles = [{ id: USER, credits: 0, expires_at: null, created_at: "2026-09-01T00:00:00Z", signup_credits_granted_at: null }];
  state.tables.payments = [
    ...paymentRows(),
    { ...paymentRows()[1], id: "odd", credits_added: 500, pg_transaction_id: "tid-odd" },
  ];
  const response = await quiet(() => GET(new NextRequest("http://localhost/api/credits/history")));
  const { events: list } = (await response.json()) as { events: { type: string; label: string; detail: string; delta: number }[] };
  const bought = list.filter((e) => e.type === "purchase").map((e) => `${e.detail} ${e.delta} ${e.label}`).sort();
  assert.deepEqual(
    bought,
    [
      ...PAID.map(([amount, credits, name]) => `${amount.toLocaleString()}원 ${credits} ${name ? `${name} 플랜 구매` : "크레딧 구매"}`),
      "32,900원 500 크레딧 구매",
    ].sort(),
  );
});

test("관리자 결제 목록: 네 금액 모두 맞는 플랜 이름, 알려지지 않은 금액은 이름 없음", async () => {
  const { GET } = await import("../app/api/admin/payments/list/route.ts");
  state.user = { id: ADMIN };
  state.tables.profiles = [{ id: ADMIN, role: "admin" }];
  state.tables.payments = paymentRows();
  const response = await quiet(() => GET(new NextRequest("http://localhost/api/admin/payments/list")));
  const { payments } = (await response.json()) as { payments: { amount: number; plan_name: string | null }[] };
  assert.deepEqual(payments.map((p) => [p.amount, p.plan_name]), PAID.map(([amount, , name]) => [amount, name]));
});

test("일별 통계: 32,900·34,900 은 Basic, 65,900·69,900 은 Pro, 그 밖은 기타", async () => {
  const { GET } = await import("../app/api/admin/stats/daily/route.ts");
  state.user = { id: ADMIN };
  state.tables.profiles = [{ id: ADMIN, role: "admin", created_at: "2020-01-01T00:00:00Z" }];
  state.tables.payments = paymentRows();
  state.tables.conversions = [];
  const response = await quiet(() => GET(new NextRequest("http://localhost/api/admin/stats/daily?days=7")));
  const { daily } = (await response.json()) as { daily: { purchases: Record<string, number> }[] };
  const sum = (key: string) => daily.reduce((total, day) => total + day.purchases[key], 0);
  assert.deepEqual(
    { total: sum("total"), starter: sum("starter"), basic: sum("basic"), pro: sum("pro"), other: sum("other") },
    { total: 6, starter: 1, basic: 2, pro: 2, other: 1 },
  );
});
