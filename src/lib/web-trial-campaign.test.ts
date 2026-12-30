// 웹 변환 안내 + 20크레딧 캠페인: 대상 규칙·유효기간·메일 본문·라우트를 가짜 DB·가짜 메일로 확인한다. 실제 지급·발송은 없다.
// npm run test:web-trial
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { register } from "node:module";
import test, { beforeEach } from "node:test";

const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS = {
  "lib/supabase/admin": stub("export const createAdminClient = () => globalThis.__trial.admin;"),
  "lib/service-flags": stub("export const isWebConvertDisabled = async () => globalThis.__trial.webOff;"),
};
register(stub(`
import { existsSync } from "node:fs";
const SRC = ${JSON.stringify(new URL("../", import.meta.url).href)};
const STUBS = ${JSON.stringify(STUBS)};
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/server") return nextResolve("next/server.js", context);
  if (specifier.startsWith("@/")) {
    const key = specifier.slice(2);
    return STUBS[key] ? { url: STUBS[key], shortCircuit: true } : nextResolve(new URL(key + ".ts", SRC).href, context);
  }
  if (specifier.startsWith(".") && context.parentURL?.startsWith(SRC)) {
    const url = new URL(specifier + ".ts", context.parentURL);
    if (existsSync(url)) return nextResolve(url.href, context);
  }
  return nextResolve(specifier, context);
}`));

process.env.CRON_SECRET = "cron-test";
process.env.RESEND_API_KEY = "re_test_not_a_key";

type Row = Record<string, unknown>;
const NOW = Date.parse("2027-01-04T12:00:00+09:00");
const HOUR = 3_600_000;

const world = {
  webOff: false,
  profiles: [] as Row[],
  auth: {} as Record<string, Row>,
  conversions: [] as Row[],
  payments: [] as Row[],
  failTable: null as string | null,
  failAuth: false,
  rpcFail: new Set<string>(),
  rpc: [] as Row[],
  mails: [] as { to: string[]; subject: string; html: string; key: string }[],
  mailFail: new Set<string>(),
  order: [] as string[],
  admin: null as unknown,
};
(globalThis as unknown as { __trial: typeof world }).__trial = world;

function query(table: "profiles" | "conversions" | "payments") {
  const filters: ((row: Row) => boolean)[] = [];
  let single = false;
  const chain: Row = {};
  Object.assign(chain, {
    select: () => chain,
    order: () => chain,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), chain),
    gt: (c: string, v: number) => (filters.push((r) => (r[c] as number) > v), chain),
    maybeSingle: () => ((single = true), chain),
    then: (done: (v: unknown) => void) => {
      if (world.failTable === table) return done({ data: null, count: null, error: { message: "down" } });
      const rows = world[table].filter((r) => filters.every((f) => f(r)));
      done({ data: single ? (rows[0] ?? null) : rows, count: rows.length, error: null });
    },
  });
  return chain;
}

world.admin = {
  from: query,
  auth: { admin: { getUserById: async (id: string) => (world.failAuth ? { data: null, error: { message: "down" } } : { data: { user: world.auth[id] }, error: null }) } },
  // grant_plan_credits(0009)와 같은 규칙: 거래 번호가 같으면 거절, 만료됐으면 새로 채우고 아니면 더한다
  rpc: async (name: string, a: Row) => {
    assert.equal(name, "grant_plan_credits");
    const id = a.p_user_id as string;
    world.rpc.push(a);
    if (world.rpcFail.has(id)) return { data: null, error: { message: "rpc down" } };
    if (world.payments.some((p) => p.pg_transaction_id === a.p_transaction_id)) return { data: { success: false, error: "duplicate_transaction" }, error: null };
    world.payments.push({ user_id: id, amount: a.p_amount, pg_transaction_id: a.p_transaction_id, created_at: new Date(Date.now()).toISOString() });
    const p = world.profiles.find((r) => r.id === id)!;
    const expired = Date.parse(p.expires_at as string) < Date.now();
    p.credits = expired ? a.p_credits : (p.credits as number) + (a.p_credits as number);
    p.expires_at = new Date(Math.max(Date.parse(p.expires_at as string), Date.now() + (a.p_validity_days as number) * 24 * HOUR)).toISOString();
    world.order.push(`grant:${id}`);
    return { data: { success: true }, error: null };
  },
};

let clock = NOW;
Date.now = () => clock;
globalThis.setTimeout = ((fn: () => void) => (queueMicrotask(fn), 0)) as unknown as typeof setTimeout;
globalThis.fetch = (async (url: unknown, init: { body: string; headers: Record<string, string> }) => {
  assert.equal(String(url), "https://api.resend.com/emails");
  const body = JSON.parse(init.body);
  world.mails.push({ ...body, key: init.headers["Idempotency-Key"] });
  world.order.push(`mail:${body.to[0]}`);
  return world.mailFail.has(body.to[0]) ? new Response("{}", { status: 500 }) : new Response(JSON.stringify({ id: `m-${world.mails.length}` }));
}) as unknown as typeof fetch;

const rules = await import("./web-trial-campaign.ts");
const mail = await import("./web-trial-mail-2027-01.ts");
const route = await import("../app/api/admin/web-trial-announce/route.ts");
const { NextRequest } = await import("next/server.js");

const URL_BASE = "https://mathocr.ai.kr/api/admin/web-trial-announce";
const call = async (method: "GET" | "POST", qs = "", secret = "cron-test") => {
  const res = await route[method](new NextRequest(`${URL_BASE}${qs}`, { method, headers: { authorization: `Bearer ${secret}` } }) as never);
  return { status: res.status, body: await res.json() };
};

function member(id: string, over: Row = {}, auth: Row = {}) {
  world.profiles.push({ id, email: `${id}@example.com`, role: "user", marketing_opt_in: true, created_at: "2026-10-05T00:00:00Z", credits: 15, expires_at: "2026-10-12T00:00:00Z", ...over });
  world.auth[id] = { email_confirmed_at: "2026-10-05T00:01:00Z", ...auth };
}

beforeEach(() => {
  clock = NOW;
  Object.assign(world, { webOff: false, profiles: [], auth: {}, conversions: [], payments: [], failTable: null, failAuth: false, rpcFail: new Set(), rpc: [], mails: [], mailFail: new Set(), order: [] });
  member("operator", { role: "admin", email: "Boss@Example.com" });
  member("a");
  member("b", { expires_at: "2027-01-06T00:00:00Z" });
});

test("대상: 조건에서 하나라도 벗어나면 빠지고, 이유별로 센다", async () => {
  member("noconsent", { marketing_opt_in: false });
  member("converted"); world.conversions.push({ user_id: "converted" });
  member("paid"); world.payments.push({ user_id: "paid", amount: 19900 });
  member("regranted"); world.payments.push({ user_id: "regranted", amount: 0 }); // 0원 지급 기록은 결제가 아니다
  member("unconfirmed", {}, { email_confirmed_at: null });
  member("banned", {}, { banned_until: "2099-01-01T00:00:00Z" });
  member("unbanned", {}, { banned_until: "2026-11-01T00:00:00Z" });
  member("old", { created_at: "2026-06-30T14:59:59Z" });
  member("new", { created_at: "2026-12-29T15:00:00Z" });
  member("lastday", { created_at: "2026-12-29T14:59:59Z" });
  member("testaccount");
  const { status, body } = await call("GET", "?exclude=testaccount");
  assert.equal(status, 200);
  assert.deepEqual(body.targets.map((t: Row) => t.user_id).sort(), ["a", "b", "lastday", "regranted", "unbanned"]);
  assert.deepEqual(body.excluded, { admin: 1, already_converted: 1, paid: 1, unconfirmed: 1, banned: 1, joined_out_of_range: 2, excluded_by_caller: 1 });
  assert.equal(world.rpc.length + world.mails.length, 0, "GET 은 지급도 발송도 하지 않는다");
});

test("유효기간: 1월 31일이 다 지날 때까지 쓸 수 있고, 끝난 뒤에는 0", () => {
  for (const at of ["2027-01-04T00:00:00+09:00", "2027-01-04T12:00:00+09:00", "2027-01-31T23:59:59+09:00"]) {
    const now = Date.parse(at);
    const end = now + rules.webTrialValidityDays(now) * 24 * HOUR;
    assert.ok(end >= Date.parse(rules.WEB_TRIAL_USE_UNTIL) && end < Date.parse(rules.WEB_TRIAL_USE_UNTIL) + 24 * HOUR, at);
  }
  assert.equal(rules.webTrialValidityDays(Date.parse(rules.WEB_TRIAL_USE_UNTIL)), 0);
});

test("발송: 지급이 먼저고, 만료된 회원은 딱 20, 남아 있던 회원은 +20", async () => {
  const { status, body } = await call("POST", "?action=send&confirm=2");
  assert.equal(status, 200);
  assert.deepEqual([body.granted, body.mailed, body.grant_failed, body.mail_failed], [2, 2, 0, 0]);
  assert.deepEqual(world.order, ["grant:a", "mail:a@example.com", "grant:b", "mail:b@example.com"]);
  const by = Object.fromEntries(world.profiles.map((p) => [p.id, p]));
  assert.equal(by.a.credits, 20);
  assert.equal(by.b.credits, 35);
  assert.ok(Date.parse(by.a.expires_at as string) >= Date.parse(rules.WEB_TRIAL_USE_UNTIL));
  assert.ok(world.rpc.every((r) => r.p_amount === 0 && r.p_credits === 20));
  assert.ok(world.mails.every((m) => m.to.length === 1), "받는 사람끼리 주소가 보이지 않는다");
  assert.ok(world.mails[0].html.includes("uid=a&amp;token="), "수신거부 링크는 받는 사람 것");
});

test("지급이 실패한 사람에게는 메일을 보내지 않고, 나머지는 계속한다", async () => {
  world.rpcFail.add("a");
  const { body } = await call("POST", "?action=send&confirm=2");
  assert.deepEqual([body.grant_failed, body.granted, body.mailed], [1, 1, 1]);
  assert.deepEqual(world.mails.map((m) => m.to[0]), ["b@example.com"]);
});

test("다시 부르기: 두 번 지급하지 않고, 같은 날은 같은 키로 메일만, 20시간이 지나면 보내지 않는다", async () => {
  world.mailFail.add("a@example.com");
  assert.equal((await call("POST", "?action=send&confirm=2")).body.mail_failed, 1);
  world.mailFail.clear();
  clock = NOW + HOUR;
  const again = await call("POST", "?action=send&confirm=2");
  assert.deepEqual([again.body.granted, again.body.already_granted, again.body.mailed], [0, 2, 2]);
  assert.equal(world.profiles.find((p) => p.id === "a")!.credits, 20);
  const keys = world.mails.filter((m) => m.to[0] === "a@example.com").map((m) => m.key);
  assert.deepEqual(keys, ["web-trial-2027-01/a", "web-trial-2027-01/a"]);
  const count = world.mails.length;
  clock = NOW + 21 * HOUR;
  const late = await call("POST", "?action=send&confirm=2");
  assert.deepEqual([late.body.granted, late.body.already_granted, late.body.mailed], [0, 2, 0]);
  assert.equal(world.mails.length, count);
});

test("막는 조건: 인원 확인 불일치·25명 초과·기간 종료·웹 변환 꺼짐·조회 실패면 아무것도 하지 않는다", async () => {
  const blocked = async (qs: string, status: number) => {
    const res = await call("POST", qs);
    assert.equal(res.status, status, qs);
    assert.equal(world.rpc.length + world.mails.length, 0, qs);
  };
  await blocked("?action=send", 409);
  await blocked("?action=send&confirm=3", 409);
  await blocked("", 400);
  world.webOff = true; await blocked("?action=send&confirm=2", 409); world.webOff = false;
  clock = Date.parse(rules.WEB_TRIAL_USE_UNTIL); await blocked("?action=send&confirm=2", 409); clock = NOW;
  for (const table of ["profiles", "conversions", "payments"]) { world.failTable = table; await blocked("?action=send&confirm=2", 500); }
  world.failTable = null;
  world.failAuth = true; await blocked("?action=send&confirm=2", 500); world.failAuth = false;
  for (let i = 0; i < 24; i++) member(`m${i}`);
  await blocked("?action=send&confirm=26", 409);
});

test("인증: 비밀값이 없거나 틀리면 401", async () => {
  for (const method of ["GET", "POST"] as const) assert.equal((await call(method, "?action=send&confirm=2", "wrong")).status, 401);
  const saved = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  assert.equal((await call("POST", "?action=send&confirm=2", "undefined")).status, 401);
  process.env.CRON_SECRET = saved;
  assert.equal(world.rpc.length + world.mails.length, 0);
});

test("시험 메일: 관리자 계정 주소로만 가고 크레딧은 주지 않는다", async () => {
  assert.equal((await call("POST", "?action=test&to=a@example.com")).status, 403);
  assert.equal((await call("POST", "?action=test")).status, 403);
  assert.equal(world.mails.length, 0);
  assert.equal((await call("POST", "?action=test&to=boss@example.com")).status, 200);
  assert.deepEqual([world.mails[0].to, world.mails[0].subject, world.rpc.length], [["boss@example.com"], mail.WEB_TRIAL_SUBJECT, 0]);
});

test("본문: 광고 표기·수신거부·사업자 정보가 있고, 그림 파일이 있고, 단계 제목이 홈과 같다", async () => {
  const html = mail.buildWebTrialHtml("u1");
  assert.ok(mail.WEB_TRIAL_SUBJECT.startsWith("(광고) "));
  for (const part of ["수신거부 Unsubscribe", "/api/unsubscribe?kind=user&amp;uid=u1&amp;token=", "환희에듀테크랩", "20크레딧", "1월 31일까지", "utm_campaign=web_trial_2612"]) assert.ok(html.includes(part), part);
  const images = [...html.matchAll(/src="https:\/\/mathocr\.ai\.kr(\/[^"]+)"/g)].map((m) => m[1]);
  assert.equal(images.length, 5);
  for (const path of images) assert.ok(existsSync(new URL(`../../public${path}`, import.meta.url)), path);
  assert.ok(!/<style|undefined|NaN/.test(html));
  const { WEB_GUIDE_COPY } = await import("./web-entry-copy.ts");
  for (const step of WEB_GUIDE_COPY.steps) assert.ok(html.includes(step.title), step.title);
  const saved = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  assert.throws(() => mail.buildWebTrialHtml("u1"));
  process.env.CRON_SECRET = saved;
});
