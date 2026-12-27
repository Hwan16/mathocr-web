// 가짜 DB 가 실제 SQL 보다 관대하지 않은지 확인한다 — 가짜가 관대하면 라우트 시험이 SQL 이 거절할 입력을 통과시킨다.
// 근거: supabase/migrations 0004(부분 환불)·0031(웹 변환) 의 해당 줄. 진짜 SQL 은 tools/web_convert_db 시나리오 시험 몫이다.

import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { fakeAdminClient, newDbControl } from "./fake-db.ts";

const NOW = Date.UTC(2026, 11, 12);
const HASH = "a".repeat(64);

function database() {
  const db = newDbControl(() => NOW);
  return { db, admin: fakeAdminClient(db) };
}

function seedProfile(db: ReturnType<typeof newDbControl>, credits = 15) {
  const id = randomUUID();
  db.tables.profiles.push({ id, email: "x@example.com", role: "user", credits, expires_at: null, web_free_used: 0 });
  return id;
}

const startArgs = (userId: string, requestId: unknown) => ({
  p_user_id: userId,
  p_problem_count: 1,
  p_pdf_name: "x",
  p_request_id: requestId,
  p_image_hashes: [HASH],
  p_free_limit: 5,
  p_max_problems: 5,
});

test("start_web_conversion: 요청 번호가 null·빈 문자열·공백뿐이면 invalid_request_id (SQL: null 또는 btrim = '' — btrim 은 기본이 스페이스만)", async () => {
  const { db, admin } = database();
  const userId = seedProfile(db);
  for (const requestId of [null, "", " ", "   "]) {
    const { data, error } = await admin.rpc("start_web_conversion", startArgs(userId, requestId));
    assert.equal(error, null);
    assert.deepEqual(data, { success: false, error: "invalid_request_id" }, JSON.stringify(requestId));
  }
  assert.equal(db.tables.conversions.length, 0);
  assert.equal((db.tables.profiles[0] as { credits: number }).credits, 15);
});

test("start_web_conversion: 공백이 섞여도 글자가 있으면 거절하지 않는다(btrim 후 빈 값만 거절)", async () => {
  const { db, admin } = database();
  const userId = seedProfile(db);
  const { data } = await admin.rpc("start_web_conversion", startArgs(userId, randomUUID()));
  assert.equal((data as { success: boolean }).success, true);
});

test("complete_conversion_with_refund: 실패 수가 음수·null 이면 0 으로 본다 — 크레딧이 줄지 않는다 (SQL: least(greatest(coalesce(n,0),0), 사용량))", async () => {
  for (const failed of [-3, -1, null, 0]) {
    const { db, admin } = database();
    const userId = seedProfile(db, 10);
    const id = randomUUID();
    db.tables.conversions.push({ id, user_id: userId, status: "started", source: "app", credits_used: 3, refunded_credits: 0 });
    const { data } = await admin.rpc("complete_conversion_with_refund", {
      p_conversion_id: id,
      p_user_id: userId,
      p_failed_count: failed,
    });
    const result = data as { success: boolean; refunded: number };
    assert.equal(result.success, true);
    assert.equal(result.refunded, 0, `failed=${failed}`);
    assert.equal((db.tables.profiles[0] as { credits: number }).credits, 10, `failed=${failed}`);
    assert.equal((db.tables.conversions[0] as { refunded_credits: number }).refunded_credits, 0);
  }
});

test("complete_conversion_with_refund: 사용량보다 큰 실패 수는 사용량까지만 환불(기존 동작 유지)", async () => {
  const { db, admin } = database();
  const userId = seedProfile(db, 10);
  const id = randomUUID();
  db.tables.conversions.push({ id, user_id: userId, status: "started", source: "app", credits_used: 3, refunded_credits: 0 });
  const { data } = await admin.rpc("complete_conversion_with_refund", { p_conversion_id: id, p_user_id: userId, p_failed_count: 99 });
  assert.equal((data as { refunded: number }).refunded, 3);
  assert.equal((db.tables.profiles[0] as { credits: number }).credits, 13);
});

test("lt·gt·gte·lte 는 SQL 처럼 null(또는 없는 값)을 어떤 비교에도 넣지 않는다", async () => {
  const { db, admin } = database();
  // ai_solution_count: 값이 있는 행 하나, null, 칸 자체가 없는 행
  db.tables.conversions.push(
    { id: "has", user_id: "u", ai_solution_count: 2 },
    { id: "null", user_id: "u", ai_solution_count: null },
    { id: "missing", user_id: "u" }
  );
  const ids = async (build: (q: ReturnType<typeof admin.from>) => unknown) =>
    ((await build(admin.from("conversions").select("id"))) as { data: Array<{ id: string }> }).data.map((row) => row.id);

  // JS 에서는 null 이 0 으로 비교돼 아래가 모두 true 가 된다 — SQL 은 모두 제외
  assert.deepEqual(await ids((q) => q.lt("ai_solution_count", 5)), ["has"]);
  assert.deepEqual(await ids((q) => q.gt("ai_solution_count", -1)), ["has"]);
  assert.deepEqual(await ids((q) => q.gte("ai_solution_count", 0)), ["has"]);
  assert.deepEqual(await ids((q) => q.lte("ai_solution_count", 5)), ["has"]);
  // 값이 있는 행끼리는 정상 비교
  assert.deepEqual(await ids((q) => q.gt("ai_solution_count", 2)), []);
  assert.deepEqual(await ids((q) => q.gte("ai_solution_count", 2)), ["has"]);
});

test("없는 칸을 읽으면 Postgres 의 undefined_column(42703) 모양으로 오류", async () => {
  const { db, admin } = database();
  db.missingColumns.conversions = ["source"];
  const { data, error } = await admin.from("conversions").select("id, source");
  assert.equal(data, null);
  assert.equal((error as { code?: string }).code, "42703");
  assert.match((error as { message: string }).message, /source/);
  const ok = await admin.from("conversions").select("id");
  assert.equal(ok.error, null);
});
