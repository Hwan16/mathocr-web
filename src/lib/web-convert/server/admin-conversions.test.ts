// 관리자 회원 상세의 변환 기록 API 시험 — GET /api/admin/users/[id]/conversions
// 0031(conversions.source 칸)보다 코드가 먼저 배포돼도 관리자 화면이 깨지지 않는지가 핵심이다.
// 인증(auth-helper)·페이지 수 제한(pagination)은 진짜, DB 만 가짜다(world.ts).

import test, { afterEach, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

import { installWorld, invoke, request, seedUser, signIn, world } from "./test-support/world.ts";

register("./test-support/loader.mjs", import.meta.url);

const { NextRequest } = await import("next/server");
const { GET } = (await import("../../../app/api/admin/users/[id]/conversions/route.ts")) as {
  GET: (request: unknown, context: unknown) => Promise<Response>;
};

let restore: () => void = () => {};
beforeEach(() => {
  restore = installWorld();
});
afterEach(() => {
  const unexpected = world().unexpected;
  restore();
  assert.deepEqual(unexpected, [], "준비하지 않은 바깥 호출이 없어야 한다");
});

// ── 도우미 ──

type Seed = Partial<Record<string, unknown>>;
let tick = 0;

function seedConversion(userId: string, overrides: Seed = {}) {
  const row = {
    id: randomUUID(),
    user_id: userId,
    pdf_name: "중간고사",
    problem_count: 3,
    solution_count: 0,
    ai_solution_count: 0,
    ai_solution_credits: 0,
    credits_used: 3,
    refunded_credits: 0,
    status: "completed",
    source: "app",
    // 나중에 만든 것이 더 최근
    created_at: new Date(Date.UTC(2026, 11, 1, 0, 0, tick++)).toISOString(),
    ...overrides,
  };
  world().db.tables.conversions.push(row);
  return row;
}

/** 이 요청이 읽은 표 이름들 */
function recordQueries(): string[] {
  const queried: string[] = [];
  world().db.onQuery = (table) => queried.push(table);
  return queried;
}

function list(targetId: string, query = "") {
  const req = new NextRequest(request(`/api/admin/users/${targetId}/conversions${query}`, undefined, {}, "GET"));
  return invoke(GET, req as unknown as Request, { id: targetId });
}

function adminSession() {
  return signIn(seedUser({ role: "admin", email: "admin@example.com" }));
}

// ── 시험 ──

describe("관리자 권한", () => {
  test("로그인하지 않았거나 관리자가 아니면 403 — 변환 기록 표는 읽지 않는다", async () => {
    const target = seedUser({ email: "target@example.com" });
    seedConversion(target);
    const queried = recordQueries();

    const loggedOut = await list(target);
    assert.equal(loggedOut.status, 403);

    signIn(seedUser({ email: "plain@example.com" })); // 일반 회원(자기 자신의 기록도 이 API 로는 못 본다)
    const plain = await list(target);
    assert.equal(plain.status, 403);
    assert.equal(plain.body.error, "관리자 권한이 필요합니다.");

    signIn(target);
    assert.equal((await list(target)).status, 403);

    assert.ok(!queried.includes("conversions"), `변환 기록을 읽지 않아야 한다: ${queried.join(",")}`);
  });

  test("Authorization 헤더가 붙은 요청도 관리자 확인을 거친다(일반 회원 토큰은 403)", async () => {
    const target = seedUser({ email: "target@example.com" });
    const plainId = seedUser({ email: "plain@example.com" });
    world().bearerUsers.set("plain-token", { id: plainId });
    const req = new NextRequest(
      request(`/api/admin/users/${target}/conversions`, undefined, { authorization: "Bearer plain-token" }, "GET")
    );
    const res = await invoke(GET, req as unknown as Request, { id: target });
    assert.equal(res.status, 403);
  });
});

describe("변환 기록 조회", () => {
  test("대상 회원의 것만 최근순으로 돌려주고 source(app·web)를 싣는다", async () => {
    const target = seedUser({ email: "target@example.com" });
    const other = seedUser({ email: "other@example.com" });
    const a = seedConversion(target, { source: "app" });
    const b = seedConversion(target, { source: "web", credits_used: 2 });
    seedConversion(other, { source: "web" }); // 다른 회원 — 섞이면 안 된다
    const c = seedConversion(target, { source: "web", status: "cancelling" });
    adminSession();

    const res = await list(target);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const rows = res.body.conversions as Array<Record<string, unknown>>;
    assert.deepEqual(
      rows.map((row) => row.id),
      [c.id, b.id, a.id]
    );
    assert.deepEqual(
      rows.map((row) => row.source),
      ["web", "web", "app"]
    );
    assert.ok(rows.every((row) => !("user_id" in row)), "화면이 쓰는 칸만 돌려준다");
    assert.deepEqual(res.body.aiSolution, { count: 0, credits: 0, conversions: 0 });
  });

  test("limit 을 지키고, AI 해설 합계는 이 회원 것만 센다", async () => {
    const target = seedUser({ email: "target@example.com" });
    const other = seedUser({ email: "other@example.com" });
    seedConversion(target, { ai_solution_count: 2, ai_solution_credits: 2 });
    seedConversion(target, { ai_solution_count: 3, ai_solution_credits: 3 });
    seedConversion(target);
    seedConversion(other, { ai_solution_count: 9, ai_solution_credits: 9 });
    adminSession();

    const res = await list(target, "?limit=2");
    assert.equal(res.status, 200);
    assert.equal((res.body.conversions as unknown[]).length, 2);
    assert.deepEqual(res.body.aiSolution, { count: 5, credits: 5, conversions: 2 });
  });
});

describe("0031 이 아직 없는 DB(source 칸 없음)", () => {
  test("source 를 넣은 조회가 '칸 없음'(42703)으로 실패하면 source 없이 다시 조회해 200 — '웹' 표시만 빠진다", async () => {
    const target = seedUser({ email: "target@example.com" });
    const other = seedUser({ email: "other@example.com" });
    const a = seedConversion(target);
    const b = seedConversion(target);
    seedConversion(other);
    adminSession();
    world().db.missingColumns.conversions = ["source"];
    const queried = recordQueries();

    const res = await list(target);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const rows = res.body.conversions as Array<Record<string, unknown>>;
    assert.deepEqual(
      rows.map((row) => row.id),
      [b.id, a.id],
      "대상 회원의 것만, 같은 순서로"
    );
    assert.ok(rows.every((row) => !("source" in row)), "칸이 없으니 source 는 빠진다");
    assert.equal(rows[0].pdf_name, "중간고사");
    assert.equal(rows[0].credits_used, 3);
    // 관리자 확인(profiles) 뒤에 conversions: 실패한 조회 + 다시 조회 + AI 해설 합계
    assert.equal(queried.filter((table) => table === "conversions").length, 3);
  });

  test("칸이 생긴 DB 에서는 다시 조회하지 않는다(한 번에 끝)", async () => {
    const target = seedUser({ email: "target@example.com" });
    seedConversion(target, { source: "web" });
    adminSession();
    const queried = recordQueries();

    const res = await list(target);
    assert.equal(res.status, 200);
    assert.equal(queried.filter((table) => table === "conversions").length, 2); // 목록 + AI 해설 합계
  });

  test("다른 오류는 지금처럼 500 — 다시 조회하지 않고, 오류 원문은 응답에 싣지 않는다", async () => {
    const target = seedUser({ email: "target@example.com" });
    seedConversion(target);
    adminSession();
    world().db.tableErrors.conversions = "permission denied for table conversions";
    const queried = recordQueries();

    const res = await list(target);
    assert.equal(res.status, 500);
    assert.equal(res.body.error, "변환 이력을 불러오지 못했습니다.");
    assert.ok(!JSON.stringify(res.body).includes("permission denied"));
    assert.equal(queried.filter((table) => table === "conversions").length, 1);
  });

  test("source 가 아닌 다른 칸이 없어서 나는 오류는 감추지 않는다 — 다시 조회 없이 500", async () => {
    const target = seedUser({ email: "target@example.com" });
    seedConversion(target);
    adminSession();
    world().db.missingColumns.conversions = ["problem_count"];
    const queried = recordQueries();

    const res = await list(target);
    assert.equal(res.status, 500);
    assert.equal(queried.filter((table) => table === "conversions").length, 1);
  });

  test("source 없이 다시 조회해도 실패하면 500(두 번째 실패를 삼키지 않는다)", async () => {
    const target = seedUser({ email: "target@example.com" });
    seedConversion(target);
    adminSession();
    world().db.missingColumns.conversions = ["source"];
    // 첫 조회는 칸 없음으로 실패하고, 다시 조회는 다른 이유로 실패
    let conversionReads = 0;
    world().db.onQuery = (table) => {
      if (table !== "conversions") return;
      conversionReads++;
      if (conversionReads === 1) world().db.tableErrors.conversions = undefined;
      if (conversionReads === 2) world().db.tableErrors.conversions = "connection reset";
    };

    const res = await list(target);
    assert.equal(res.status, 500);
    assert.equal(res.body.error, "변환 이력을 불러오지 못했습니다.");
    assert.equal(conversionReads, 2);
  });
});
