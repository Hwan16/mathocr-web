// '무료 칸' 표시 규칙(2026-12-28 웹은 크레딧에서만 차감) — 명세 A-3 표. 서버(me·start·finish)와 dev-mock 이 함께 쓰는 함수 하나를 잠근다.
// `npm run test:webconvert-ui`.
import assert from "node:assert/strict";
import { register } from "node:module";
import { describe, test } from "node:test";

import { paidCells, webFreeDisplay, WEB_FREE_CELLS_MAX } from "./free-display.ts";
import { WEB_FREE_LIMIT_OFF, WEB_FREE_PROBLEM_LIMIT, WEB_MAX_PROBLEMS } from "./limits.ts";

// plans.ts 는 확장자 없는 import 때문에 Node 가 바로 못 연다 — 라우트 시험과 같은 로더로 푼다
register("./server/test-support/loader.mjs", import.meta.url);
const { PREVIOUS_SIGNUP_FREE_CREDITS, SIGNUP_FREE_CREDITS } = await import("../plans.ts");

describe("비결제 — 칸은 남은 크레딧 그대로(최대 15), 16개부터는 칸 없음", () => {
  for (const [credits, expected] of [
    [0, { limit: 10, remaining: 0 }],
    [1, { limit: 10, remaining: 1 }],
    [10, { limit: 10, remaining: 10 }],
    [11, { limit: 15, remaining: 11 }],
    [15, { limit: 15, remaining: 15 }],
    [16, { limit: 10, remaining: null }],
    [30, { limit: 10, remaining: null }],
    [31, { limit: 10, remaining: null }],
    [500, { limit: 10, remaining: null }],
  ] as const) {
    test(`비결제 ${credits}크레딧 → ${JSON.stringify(expected)}`, () => {
      assert.deepEqual(webFreeDisplay(false, credits), expected);
    });
  }
});

describe("결제 — 서버는 무료 남은 수를 말하지 않는다(null). 1~10칸은 화면이 크레딧으로 그린다", () => {
  for (const credits of [0, 1, 10, 11, 15, 16, 188]) {
    test(`결제 ${credits}크레딧 → remaining null`, () => {
      assert.deepEqual(webFreeDisplay(true, credits), { limit: 10, remaining: null });
    });
  }
});

test("남은 수는 음이 아닌 정수이거나 null — 음수·소수·숫자가 아닌 값이 새지 않는다", () => {
  assert.deepEqual(webFreeDisplay(false, -3), { limit: 10, remaining: 0 });
  assert.deepEqual(webFreeDisplay(false, 9.7), { limit: 10, remaining: 9 });
  assert.deepEqual(webFreeDisplay(false, 10.4), { limit: 10, remaining: 10 });
  assert.deepEqual(webFreeDisplay(false, Number.NaN), { limit: 10, remaining: 0 });
  assert.deepEqual(webFreeDisplay(false, Number.POSITIVE_INFINITY), { limit: 10, remaining: 0 });
});

test("어떤 크레딧이 와도 남은 수는 15 를 넘지 않고, 숫자일 때는 칸 전체(limit)를 넘지 않는다 — 가짜 칸 16개 이상을 만들지 않는다", () => {
  for (const paid of [true, false]) {
    for (let credits = -2; credits <= 60; credits += 1) {
      const view = webFreeDisplay(paid, credits);
      assert.ok(view.limit === 10 || view.limit === 15, `limit ${view.limit}`);
      if (view.remaining === null) continue;
      assert.ok(Number.isInteger(view.remaining) && view.remaining >= 0 && view.remaining <= view.limit && view.remaining <= 15, `${paid} ${credits}`);
    }
  }
});

test("결제 회원의 칸 — 남은 크레딧이 1~10일 때만 10칸, 0·11 이상은 칸 없음", () => {
  for (const [credits, expected] of [
    [0, null],
    [1, 10],
    [7, 10],
    [10, 10],
    [11, null],
    [15, null],
    [16, null],
    [188, null],
    [-1, null],
    [Number.NaN, null],
    [Number.POSITIVE_INFINITY, null],
  ] as const) {
    assert.equal(paidCells(credits), expected, String(credits));
  }
});

test("15 는 전환(D-071) 전 가입 크레딧과 같고, 10 은 지금 가입 크레딧과 같다 — 한쪽을 바꾸면 함께 본다", () => {
  assert.equal(WEB_FREE_CELLS_MAX, PREVIOUS_SIGNUP_FREE_CREDITS);
  assert.equal(WEB_FREE_PROBLEM_LIMIT, SIGNUP_FREE_CREDITS);
});

test("DB 함수에 넘기는 '사실상 무제한' 한도 — 한 번 30문제보다 훨씬 크고, 널·음수가 아니다(invalid_limits 를 피한다)", () => {
  assert.equal(WEB_FREE_LIMIT_OFF, 1_000_000);
  assert.ok(Number.isSafeInteger(WEB_FREE_LIMIT_OFF) && WEB_FREE_LIMIT_OFF > WEB_MAX_PROBLEMS * 1000);
});
