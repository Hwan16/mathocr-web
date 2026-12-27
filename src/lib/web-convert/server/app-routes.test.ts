// 앱 전용 통로는 앱에만 연다 (W16, 설계서 §3).
// 웹 로그인(쿠키)만으로 /api/credits 차감이나 /api/ocr/* 를 부를 수 있으면 웹 무료 상한을 돌아갈 수 있다.
// 인증(auth-helper)·크레딧 게이트(credit-guard)는 진짜를 쓰고 DB·Redis 만 가짜다(world.ts).

import test, { afterEach, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

import {
  type SeedUser,
  installWorld,
  invoke,
  request,
  rpcNames,
  seedUser,
  signIn,
  world,
} from "./test-support/world.ts";

register("./test-support/loader.mjs", import.meta.url);

const route = (path: string) => import(`../../../app/api/${path}/route.ts`);
const credits = await route("credits");
const OCR_POSTS = await Promise.all(
  ["mathpix", "claude", "gemini-layout", "explain"].map(
    async (name) => [`/api/ocr/${name}`, (await route(`ocr/${name}`)).POST as unknown] as const
  )
);
const logs = await route("logs");
const APP_POSTS = [
  ["/api/credits", credits.POST as unknown] as const,
  ...OCR_POSTS,
  ["/api/logs", logs.POST as unknown] as const,
];

let restore: () => void = () => {};
beforeEach(() => {
  restore = installWorld();
});
afterEach(() => {
  const unexpected = world().unexpected;
  restore();
  assert.deepEqual(unexpected, [], "준비하지 않은 바깥 호출이 없어야 한다");
});

const APP_TOKEN = "app-token";
const bearer = (token = APP_TOKEN) => ({ authorization: `Bearer ${token}`, origin: null });

function appUser(options: SeedUser = {}): string {
  const id = seedUser(options);
  world().bearerUsers.set(APP_TOKEN, { id });
  return id;
}

// 본문 검사에서 400 이 나면 인증·분당 한도·크레딧 게이트는 지난 것이다(AI 호출 전)
const BROKEN_BODY = "{not json";

describe("앱 전용 통로(W16)", () => {
  test("쿠키 로그인만으로는 401 — DB 조회·차감·분당 한도 소모 없음", async () => {
    signIn(seedUser());
    const queried: string[] = [];
    world().db.onQuery = (table) => queried.push(table);
    for (const [path, handler] of APP_POSTS) {
      const res = await invoke(handler, request(path, { problem_count: 1 }));
      assert.equal(res.status, 401, path);
    }
    assert.deepEqual(queried, []);
    assert.deepEqual(rpcNames(), []);
    assert.equal(world().redis.size, 0);
  });

  test("틀린 Bearer 토큰은 쿠키 세션이 있어도 401", async () => {
    signIn(seedUser());
    for (const [path, handler] of APP_POSTS) {
      const res = await invoke(handler, request(path, { problem_count: 1 }, bearer("wrong-token")));
      assert.equal(res.status, 401, path);
    }
    assert.deepEqual(rpcNames(), []);
  });

  test("앱 토큰(Bearer)은 지금처럼 통과한다", async () => {
    appUser({ credits: 5 });
    for (const [path, handler] of APP_POSTS) {
      const res = await invoke(handler, request(path, BROKEN_BODY, bearer()));
      assert.equal(res.status, 400, path);
    }
  });

  test("대시보드의 잔액 조회(GET /api/credits)는 쿠키 로그인 그대로", async () => {
    signIn(seedUser({ credits: 7 }));
    const res = await invoke(credits.GET, request("/api/credits", undefined, {}, "GET"));
    assert.equal(res.status, 200);
    assert.equal(res.body.credits, 7);
  });

  const startedConversion = (userId: string, source: "app" | "web") => ({
    id: randomUUID(),
    user_id: userId,
    status: "started",
    source,
    created_at: new Date(Date.now()).toISOString(),
  });

  test("오류 로그는 앱 변환에만 연결한다(웹 변환 ID 는 끊고 받는다)", async () => {
    const userId = appUser();
    const web = startedConversion(userId, "web");
    const app = startedConversion(userId, "app");
    world().db.tables.conversions.push(web, app);
    for (const conversion of [web, app]) {
      const body = { conversion_id: conversion.id, error_type: "conversion_error", error_message: "x" };
      assert.equal((await invoke(logs.POST, request("/api/logs", body, bearer()))).status, 200);
    }
    assert.deepEqual(
      world().db.tables.error_logs.map((row) => row.conversion_id),
      [null, app.id]
    );
  });

  test("빈 Bearer 토큰은 인증 서버에 묻지 않고 거절한다", async () => {
    const { getBearerAuthUser } = await import("../../supabase/auth-helper.ts");
    // 가짜 인증 서버가 빈 토큰을 통과시키게 해도 서버 코드가 먼저 막는다
    world().bearerUsers.set("", { id: randomUUID() });
    const headers = { get: () => "Bearer " } as unknown as Headers;
    assert.equal(await world().requestHeaders.run(headers, () => getBearerAuthUser()), null);
  });

  test("잔액 0 — 진행 중인 웹 변환은 앱 AI 통로의 통행증이 아니다", async () => {
    const userId = appUser({ credits: 0 });
    world().db.tables.conversions.push(startedConversion(userId, "web"));
    for (const [path, handler] of OCR_POSTS) {
      const res = await invoke(handler, request(path, BROKEN_BODY, bearer()));
      assert.equal(res.status, 402, path);
    }
  });

  test("잔액 0 — 진행 중인 앱 변환(선차감 직후)은 지금처럼 통과", async () => {
    const userId = appUser({ credits: 0 });
    world().db.tables.conversions.push(startedConversion(userId, "app"));
    for (const [path, handler] of OCR_POSTS) {
      const res = await invoke(handler, request(path, BROKEN_BODY, bearer()));
      assert.equal(res.status, 400, path);
    }
  });
});
