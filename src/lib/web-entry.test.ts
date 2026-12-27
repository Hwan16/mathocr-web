// 웹 체험판 진입 버튼(/start)의 노출 판정 시험 — `npm run test:web-entry`.
// 원칙: 확실히 켜져 있을 때만 보인다. 스위치가 꺼졌거나 상태를 읽지 못하면 가린다(지금 화면 그대로).

import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";

import { fakeAdminClient, newDbControl, type DbControl } from "./web-convert/server/test-support/fake-db.ts";

register("./web-convert/server/test-support/loader.mjs", import.meta.url);
const { isWebEntryOpen } = await import("./web-entry.ts");

function database(rows: Array<{ key: string; value: unknown }>, error?: string): DbControl {
  return newDbControl(() => 0, {
    tables: { service_flags: rows } as unknown as DbControl["tables"],
    tableErrors: error ? { service_flags: error } : {},
  });
}

type World = { __webWorld?: { admin: unknown } };

/** env 와 가짜 DB 를 깔고 판정한다. 시험끼리 섞이지 않게 끝나면 되돌린다. */
async function judge(options: { env?: string; db?: DbControl; brokenClient?: boolean }): Promise<boolean> {
  const before = process.env.WEB_CONVERT_KILL_SWITCH;
  if (options.env === undefined) delete process.env.WEB_CONVERT_KILL_SWITCH;
  else process.env.WEB_CONVERT_KILL_SWITCH = options.env;
  (globalThis as World).__webWorld = {
    get admin(): unknown {
      if (options.brokenClient) throw new Error("supabaseUrl is required.");
      return fakeAdminClient(options.db ?? database([]));
    },
  };
  const log = console.error;
  console.error = () => {};
  try {
    return await isWebEntryOpen();
  } finally {
    console.error = log;
    delete (globalThis as World).__webWorld;
    if (before === undefined) delete process.env.WEB_CONVERT_KILL_SWITCH;
    else process.env.WEB_CONVERT_KILL_SWITCH = before;
  }
}

const FLAG = "web_convert_disabled";

test("플래그 행이 없거나 false 면 버튼이 보인다", async () => {
  assert.equal(await judge({ db: database([]) }), true);
  assert.equal(await judge({ db: database([{ key: FLAG, value: false }]) }), true);
});

test("DB 플래그 web_convert_disabled=true 면 가린다", async () => {
  assert.equal(await judge({ db: database([{ key: FLAG, value: true }]) }), false);
});

test("다른 플래그(결제 차단)는 웹 버튼에 영향을 주지 않는다", async () => {
  assert.equal(await judge({ db: database([{ key: "payments_disabled", value: true }]) }), true);
});

test("env WEB_CONVERT_KILL_SWITCH=true 면 DB 와 상관없이 가린다(개행·공백 포함)", async () => {
  const on = database([{ key: FLAG, value: false }]);
  assert.equal(await judge({ env: "true", db: on }), false);
  assert.equal(await judge({ env: "true\r\n", db: on }), false);
  assert.equal(await judge({ env: " true ", db: on }), false);
  assert.equal(await judge({ env: "false", db: on }), true);
});

test("플래그 조회가 오류를 내면 가린다(안전한 쪽)", async () => {
  assert.equal(await judge({ db: database([], "connection refused") }), false);
});

test("DB 클라이언트를 만들지 못해도(예외) 가린다", async () => {
  assert.equal(await judge({ brokenClient: true }), false);
});

test("읽는 플래그 이름이 서버 스위치(service-flags)와 같다", () => {
  const source = readFileSync(new URL("./service-flags.ts", import.meta.url), "utf8");
  assert.match(source, /const WEB_CONVERT_FLAG_KEY = "web_convert_disabled";/);
  const mine = readFileSync(new URL("./web-entry.ts", import.meta.url), "utf8");
  assert.match(mine, /"web_convert_disabled"/);
});
