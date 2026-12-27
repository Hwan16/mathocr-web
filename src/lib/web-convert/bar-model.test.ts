// 문제 확인 아래 막대가 어떤 상태인지(안 골랐다·한도 안·한도 초과 × 무료·결제) — 설계 방향서 §5-7.
import assert from "node:assert/strict";
import { test } from "node:test";
import { barModel } from "./bar-model.ts";
import type { LimitInput } from "./selection.ts";

const free = (left: number, credits = left): LimitInput => ({ credits, paid: false, web_free_remaining: left, max_problems: 30 });
const paid = (credits: number): LimitInput => ({ credits, paid: true, web_free_remaining: null, max_problems: 30 });

test("무료·안 골랐다 — 남은 무료 칸이 보인다", () => {
  const m = barModel(free(10), 0);
  assert.equal(m.kind, "empty");
  assert.equal(m.paid, false);
  assert.equal(m.left, 10);
  assert.equal(m.after, null);
  assert.equal(m.overBy, 0);
  assert.equal(m.meter?.cells.filter((c) => c === "left").length, 10);
});

test("무료·한도 안 — 이번 변환 칸 4 + 남는 칸 6, 변환 뒤 무료 6문제", () => {
  const m = barModel(free(10), 4);
  assert.equal(m.kind, "ok");
  assert.equal(m.after, 6);
  assert.equal(m.meter?.cells.filter((c) => c === "this").length, 4);
  assert.equal(m.meter?.cells.filter((c) => c === "after").length, 6);
});

// 가입 15 → 10(D-071): 크레딧 15를 가진 전환 전 가입자도 웹에서는 10까지 — 11문제를 고르면 '웹 무료' 이유로 막힌다
test("비결제·크레딧 15·웹 0 사용 — 10문제까지 고를 수 있고, 11문제는 웹 무료 이유로 막힌다", () => {
  const ok = barModel({ credits: 15, paid: false, web_free_remaining: 10, max_problems: 30 }, 10);
  assert.deepEqual([ok.kind, ok.after, ok.left], ["ok", 0, 10]);
  const over = barModel({ credits: 15, paid: false, web_free_remaining: 10, max_problems: 30 }, 11);
  assert.deepEqual([over.kind, over.reason, over.max, over.overBy], ["over", "web_free", 10, 1]);
});

test("무료·한도를 딱 맞게 고르면 ok(변환 뒤 0문제)", () => {
  const m = barModel(free(6), 6);
  assert.equal(m.kind, "ok");
  assert.equal(m.after, 0);
});

test("무료·한도 초과 — 1문제를 빼면 변환할 수 있다", () => {
  const m = barModel(free(6), 7);
  assert.equal(m.kind, "over");
  assert.equal(m.max, 6);
  assert.equal(m.reason, "web_free");
  assert.equal(m.overBy, 1);
  assert.equal(m.after, null);
  assert.equal(m.left, 6);
  assert.equal(m.meter?.cells.filter((c) => c === "over").length, 1);
});

test("무료인데 크레딧이 더 적으면(앱에서 먼저 씀) 남은 무료는 크레딧 기준", () => {
  const m = barModel(free(6, 3), 4);
  assert.equal(m.left, 3);
  assert.equal(m.max, 3);
  assert.equal(m.reason, "credits");
  assert.equal(m.kind, "over");
  assert.equal(m.overBy, 1);
});

test("결제 회원 — 칸 없이 크레딧으로 말한다(변환 뒤 크레딧 = 179)", () => {
  const m = barModel(paid(188), 9);
  assert.equal(m.kind, "ok");
  assert.equal(m.paid, true);
  assert.equal(m.left, null);
  assert.equal(m.meter, null);
  assert.equal(m.credits, 188);
  assert.equal(m.after, 179);
});

test("결제 회원·안 골랐다", () => {
  const m = barModel(paid(188), 0);
  assert.equal(m.kind, "empty");
  assert.equal(m.after, null);
  assert.equal(m.meter, null);
});

test("결제 회원·한 번에 30문제 초과", () => {
  const m = barModel(paid(188), 31);
  assert.equal(m.kind, "over");
  assert.equal(m.reason, "per_run");
  assert.equal(m.max, 30);
  assert.equal(m.overBy, 1);
});

test("결제 회원·크레딧보다 많이 고름", () => {
  const m = barModel(paid(20), 25);
  assert.equal(m.kind, "over");
  assert.equal(m.reason, "credits");
  assert.equal(m.max, 20);
  assert.equal(m.overBy, 5);
});

test("결제 회원·크레딧 0 이면 하나만 골라도 초과", () => {
  const m = barModel(paid(0), 1);
  assert.equal(m.kind, "over");
  assert.equal(m.max, 0);
  assert.equal(m.overBy, 1);
});

test("충전 링크 — 무료 한도·크레딧이 모자라 넘었을 때만 보인다", () => {
  assert.equal(barModel(free(6), 7).canCharge, true); // 무료 6문제 남음
  assert.equal(barModel(free(6, 3), 4).canCharge, true); // 크레딧이 더 적음
  assert.equal(barModel(paid(20), 25).canCharge, true); // 결제 회원도 크레딧이 모자라면
  assert.equal(barModel(paid(0), 1).canCharge, true);
});

test("충전 링크 — 한 번에 30문제 상한은 충전해도 그대로라 안 보인다", () => {
  const m = barModel(paid(188), 31);
  assert.equal(m.kind, "over");
  assert.equal(m.reason, "per_run");
  assert.equal(m.canCharge, false);
});

test("충전 링크 — 안 골랐거나 한도 안이면 없다", () => {
  assert.equal(barModel(free(15), 0).canCharge, false);
  assert.equal(barModel(free(15), 9).canCharge, false);
  assert.equal(barModel(free(6), 6).canCharge, false);
  assert.equal(barModel(paid(188), 9).canCharge, false);
});

test("음수·소수 picked 는 0 이상의 정수로 다듬는다", () => {
  assert.equal(barModel(free(15), -4).kind, "empty");
  assert.equal(barModel(free(15), 2.7).picked, 2);
});
