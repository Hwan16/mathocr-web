// 가입 라우트(/api/auth/signup)의 `redirect` — 인증 메일의 돌아올 주소에 붙는 값이 허용 목록(`/convert` 하나)과 정확히 같을 때만 붙고,
// 그 밖의 값은 하나도 새지 않으며, `redirect` 가 없으면 예전 주소와 글자 하나 다르지 않다(설계서 §4-2).
// 라우트는 진짜로 실행하고(world.ts: Supabase 는 가짜 — signUp 에 넘긴 인자만 기록), 라우트 동작은 바꾸지 않는 시험이다.

import test, { afterEach, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

import { HOME_IP, ORIGIN, installWorld, invoke, request, world } from "./test-support/world.ts";

register("./test-support/loader.mjs", import.meta.url);

const { POST } = await import("../../../app/api/auth/signup/route.ts");
const { NextRequest } = await import("next/server");

/** redirect 가 없을 때의 예전 주소 — 이 값에서 한 글자도 달라지면 안 된다 */
const LEGACY = `${ORIGIN}/auth/login?confirmed=1`;

let restore: () => void = () => {};
beforeEach(() => {
  restore = installWorld();
});
afterEach(() => {
  const unexpected = world().unexpected;
  restore();
  assert.deepEqual(unexpected, [], "준비하지 않은 바깥 호출이 없어야 한다");
});

let ipCounter = 0;

/** 가입 요청을 보내고, 라우트가 supabase.auth.signUp 에 넘긴 emailRedirectTo 를 돌려준다. IP 제한(시간당 5회)을 피하려고 요청마다 다른 IP 를 쓴다. */
async function signUpWith(extra: Record<string, unknown>): Promise<string> {
  const ip = `211.36.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  assert.notEqual(ip, HOME_IP);
  const before = world().signUps.length;
  const req = request(
    "/api/auth/signup",
    { email: "teacher@naver.com", password: "secret-pass-1", agreed_terms: true, agreed_privacy: true, ...extra },
    { "x-forwarded-for": ip },
  );
  const res = await invoke(POST, new NextRequest(req));
  assert.equal(res.status, 400, JSON.stringify(res.body));
  assert.equal(res.body.error, "stub: signUp", "라우트가 signUp 까지 갔다(검사에 걸려 일찍 끝나지 않았다)");
  assert.equal(world().signUps.length, before + 1, "signUp 을 한 번 불렀다");
  return world().signUps.at(-1)!.options.emailRedirectTo;
}

describe("가입 redirect — 허용 목록", () => {
  test('"/convert" 와 정확히 같을 때만 인증 뒤 돌아올 화면으로 붙는다', async () => {
    assert.equal(await signUpWith({ redirect: "/convert" }), `${LEGACY}&redirect=/convert`);
  });

  test("redirect 가 없으면(필드 없음) 예전 주소와 글자 하나 다르지 않다", async () => {
    assert.equal(await signUpWith({}), LEGACY);
    // 다른 필드(utm·마케팅 동의 등)가 있어도 주소는 같다
    assert.equal(await signUpWith({ utm_source: "ad", marketing_opt_in: true }), LEGACY);
  });

  test("허용 목록 밖의 값은 하나도 주소에 붙지 않는다 — 예전 주소 그대로", async () => {
    const rejected: Array<[string, unknown]> = [
      ["프로토콜 상대 주소", "//evil.com"],
      ["프로토콜 상대 주소(경로 포함)", "//evil.com/convert"],
      ["배열", ["/convert"]],
      ["대문자", "/CONVERT"],
      ["대소문자 섞임", "/Convert"],
      ["쿼리 붙음", "/convert?x=1"],
      ["해시 붙음", "/convert#x"],
      ["앞 공백", " /convert"],
      ["뒤 공백", "/convert "],
      ["뒤 슬래시", "/convert/"],
      ["하위 경로", "/convert/result"],
      ["다른 내부 경로", "/auth/login"],
      ["루트", "/"],
      ["절대 주소", "https://evil.com/convert"],
      ["자기 도메인 절대 주소", `${ORIGIN}/convert`],
      ["javascript 스킴", "javascript:alert(1)"],
      ["줄바꿈(헤더 주입 시도)", "/convert\r\nX-Evil: 1"],
      ["퍼센트 인코딩", "/convert%0d%0a"],
      ["널 문자", "/convert\u0000"],
      ["빈 문자열", ""],
      ["null", null],
      ["숫자", 123],
      ["불리언 true", true],
      ["객체", { toString: "/convert" }],
      ["별표", "*"],
      ["백슬래시", "/\\evil.com"],
    ];
    for (const [label, value] of rejected) {
      assert.equal(await signUpWith({ redirect: value }), LEGACY, `${label}: ${JSON.stringify(value)}`);
    }
  });

  test("redirect 값이 주소의 다른 부분(origin·경로)을 바꾸지 못한다 — 항상 이 사이트의 /auth/login?confirmed=1 로만 시작한다", async () => {
    for (const value of ["/convert", "//evil.com", "https://evil.com", "/convert&confirmed=0"]) {
      const url = await signUpWith({ redirect: value });
      assert.ok(url.startsWith(`${ORIGIN}/auth/login?confirmed=1`), `${JSON.stringify(value)} → ${url}`);
      const parsed = new URL(url);
      assert.equal(parsed.origin, ORIGIN);
      assert.equal(parsed.pathname, "/auth/login");
    }
  });
});
