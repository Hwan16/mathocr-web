// node --experimental-strip-types --test src/lib/web-convert/charge-route.result.test.ts
// F6(12-26): 결과 화면 주 버튼 [충전하고 계속 변환하기]의 주소(resultChargeHref)와 '이 결과 화면의 크레딧 숫자를 믿을 수 있나'(confirmedRemaining) 시험.
// 결과 화면은 자동으로 옮기지 않는다(방금 변환한 파일을 받아야 한다) — 주소는 버튼에만 쓴다.
// 12-26 수정 라운드 1: NaN·±Infinity 는 충전 링크를 내지 않는다 / 정산이 확정되지 않은 결과 화면은 방금 받은 me 를 따른다(낡은 0 을 믿지 않는다).
import assert from "node:assert/strict";
import { test } from "node:test";

import { confirmedRemaining, resultChargeHref, type ChargeState, type ResultFlowLike } from "./charge-route.ts";

const ok = (credits: number, paid = false, enabled = true): ChargeState => ({ status: "ok", me: { credits, paid, enabled } });

test("resultChargeHref: 방금 변환 뒤 남은 크레딧이 0이면 결제 여부에 맞는 주소 — 무료 ?from=web_free, 결제 회원 ?from=web", () => {
  assert.equal(resultChargeHref(ok(15), 0), "/charge?from=web_free", "me 의 숫자는 변환 전 값 — 서버가 알려 준 남은 값이 우선");
  assert.equal(resultChargeHref(ok(188, true), 0), "/charge?from=web");
});

test("resultChargeHref: 남은 크레딧이 있으면 undefined(버튼 없음) — 웹 무료만 다 쓴 사람도 크레딧이 남았으면 undefined", () => {
  assert.equal(resultChargeHref(ok(15), 12), undefined);
  assert.equal(resultChargeHref(ok(10), 10), undefined);
  assert.equal(resultChargeHref(ok(0), 5), undefined, "서버의 남은 값이 me 보다 우선");
});

test("resultChargeHref: 남은 값을 아직 모르면(null·undefined) me.credits 로 판단", () => {
  assert.equal(resultChargeHref(ok(0), null), "/charge?from=web_free");
  assert.equal(resultChargeHref(ok(0, true), undefined), "/charge?from=web");
  assert.equal(resultChargeHref(ok(4), null), undefined);
});

test("resultChargeHref: me 를 모르거나 실패·로그아웃이면 undefined, 웹 변환이 꺼졌으면 undefined", () => {
  assert.equal(resultChargeHref(null, 0), undefined);
  assert.equal(resultChargeHref(undefined, 0), undefined);
  assert.equal(resultChargeHref({ status: "error" }, 0), undefined);
  assert.equal(resultChargeHref({ status: "logged_out" }, 0), undefined);
  assert.equal(resultChargeHref(ok(0, false, false), 0), undefined, "웹이 꺼졌으면 충전해도 웹에서 못 쓴다");
});

test("resultChargeHref: 유한하지 않은 값(NaN·Infinity·-Infinity)은 모르는 값이다 — 충전 링크를 내지 않는다", () => {
  // 남은 값 쪽
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(resultChargeHref(ok(0), bad), undefined, `remaining=${bad}`);
    assert.equal(resultChargeHref(ok(0, true), bad), undefined, `remaining=${bad} (결제 회원)`);
  }
  // me.credits 쪽(남은 값을 모를 때 쓰는 값) — 같은 기준
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(resultChargeHref(ok(bad), null), undefined, `me.credits=${bad}`);
    assert.equal(resultChargeHref(ok(bad), undefined), undefined, `me.credits=${bad}`);
  }
  assert.equal(resultChargeHref({ status: "ok", me: { credits: undefined as unknown as number, paid: false } }, null), undefined);
});

test("resultChargeHref: 돌려주는 주소는 고정 문자열 둘뿐(받은 값을 이어 붙이지 않는다)", () => {
  const seen = new Set<string>();
  for (const paid of [true, false]) {
    for (const left of [0, -3, null, undefined]) {
      const href = resultChargeHref(ok(0, paid), left as number | null | undefined);
      assert.ok(href);
      seen.add(href);
    }
  }
  assert.deepEqual([...seen].sort(), ["/charge?from=web", "/charge?from=web_free"]);
});

// ------------------------------------------------------------ confirmedRemaining

const flow = (over: Partial<ResultFlowLike> = {}): ResultFlowLike => ({
  fromPast: false,
  items: [{ state: "ok" }, { state: "failed" }],
  settlement: { status: "completed", remainingCredits: 0 },
  ...over,
});

test("confirmedRemaining: 방금 한 변환의 정산이 확정됐고(completed·failed) 받은 문제가 있으면 서버가 알려 준 최종 남은 크레딧", () => {
  assert.equal(confirmedRemaining(flow()), 0);
  assert.equal(confirmedRemaining(flow({ settlement: { status: "completed", remainingCredits: 7 } })), 7);
  assert.equal(confirmedRemaining(flow({ settlement: { status: "failed", remainingCredits: 2 } })), 2);
});

test("confirmedRemaining: 정산을 못 받았거나(settlement null — /finish 실패) 아직 취소 정리 중(cancelling)이면 모른다 — 선차감 값(0)을 믿지 않는다", () => {
  assert.equal(confirmedRemaining(flow({ settlement: null })), null);
  assert.equal(confirmedRemaining(flow({ settlement: { status: "cancelling", remainingCredits: 0 } })), null);
  assert.equal(confirmedRemaining(flow({ settlement: undefined })), null);
});

test("confirmedRemaining: 정산에 남은 크레딧 값이 없거나 숫자가 아니면 모른다", () => {
  assert.equal(confirmedRemaining(flow({ settlement: { status: "completed", remainingCredits: null } })), null);
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(confirmedRemaining(flow({ settlement: { status: "completed", remainingCredits: bad } })), null, String(bad));
  }
});

test("confirmedRemaining: 받은 문제가 하나도 없는 화면(ok 0)은 모른다 — 환불이 늦게 끝날 수 있어 최신 me 를 본다", () => {
  assert.equal(confirmedRemaining(flow({ items: [{ state: "failed" }, { state: "failed" }] })), null);
  assert.equal(confirmedRemaining(flow({ items: [] })), null);
});

test("confirmedRemaining: 지난 결과를 다시 연 화면은 모른다 — 그때의 숫자는 이미 낡았다", () => {
  assert.equal(confirmedRemaining(flow({ fromPast: true })), null);
});

test("confirmedRemaining: 변환 중간(waiting·running)인 문제만 있으면 받은 문제가 없는 것과 같다", () => {
  assert.equal(confirmedRemaining(flow({ items: [{ state: "waiting" }, { state: "running" }, { state: "retrying" }] })), null);
});

test("시나리오: 선차감 0 → /finish 실패(settlement null) → 환불 뒤 me.credits>0 이면 충전 버튼이 없다(낡은 remainingCredits=0 을 믿지 않는다)", () => {
  const unsettled = flow({ settlement: null });
  // 선차감으로 flowState.remainingCredits 가 0 이었어도 확정된 값이 아니라서 쓰지 않는다 → me 를 본다
  assert.equal(resultChargeHref(ok(9), confirmedRemaining(unsettled)), undefined, "환불이 끝나 me.credits=9");
  assert.equal(resultChargeHref(ok(0), confirmedRemaining(unsettled)), "/charge?from=web_free", "환불이 아직이라 me.credits=0 이면 버튼");
  // 정산이 확정된 정상 성공: 서버가 알려 준 0 이 me(변환 전 값) 보다 우선
  assert.equal(resultChargeHref(ok(15), confirmedRemaining(flow())), "/charge?from=web_free");
  // 지난 결과를 연 화면: me 만 본다
  assert.equal(resultChargeHref(ok(30, true), confirmedRemaining(flow({ fromPast: true }))), undefined);
});
