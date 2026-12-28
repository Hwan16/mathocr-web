// 문제 확인 아래 막대가 어떤 상태인지(안 골랐다·한도 안·한도 초과 × 무료·결제) — 설계 방향서 §5-7.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { barModel } from "./bar-model.ts";
import { webFreeDisplay } from "./free-display.ts";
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

// 2026-12-28: 웹은 크레딧에서만 뺀다 — 서버(free-display.ts)가 주는 값을 그대로 넣어 본다
const server = (paidAccount: boolean, credits: number, max_problems = 30): LimitInput => {
  const cells = webFreeDisplay(paidAccount, credits);
  return { credits, paid: paidAccount, web_free_limit: cells.limit, web_free_remaining: cells.remaining, max_problems };
};
const count = (m: ReturnType<typeof barModel>, kind: string) => m.meter?.cells.filter((c) => c === kind).length ?? 0;

test("비결제·크레딧 15(전환 전 가입자) — 웹에서 15문제까지, 16번째부터 크레딧 부족", () => {
  const ok = barModel(server(false, 15), 15);
  assert.deepEqual([ok.kind, ok.after, ok.left], ["ok", 0, 15]);
  assert.equal(ok.meter?.cells.length, 15);
  const over = barModel(server(false, 15), 16);
  assert.deepEqual([over.kind, over.max, over.overBy, over.canCharge], ["over", 15, 1, true]);
});

describe("A-3 표 — 막대의 칸(결제/비결제 × 크레딧 0·1·10·11·15·16)", () => {
  // [결제, 크레딧, 칸 전체(없으면 null), 남은 칸(없으면 null)]
  for (const [paidAccount, credits, total, left] of [
    [false, 1, 10, 1],
    [false, 10, 10, 10],
    [false, 11, 15, 11],
    [false, 15, 15, 15],
    [false, 16, null, null],
    [true, 1, 10, 1],
    [true, 10, 10, 10],
    [true, 11, null, null],
    [true, 15, null, null],
    [true, 16, null, null],
  ] as const) {
    test(`${paidAccount ? "결제" : "비결제"} ${credits}크레딧 → 칸 ${total ?? "없음"}`, () => {
      const m = barModel(server(paidAccount, credits), 0);
      assert.equal(m.meter === null ? null : m.meter.cells.length, total);
      assert.equal(m.meterLeft, left);
      assert.equal(count(m, "left"), left ?? 0);
      // 결제 회원과 비결제 16개 이상은 크레딧 말투(paid), 비결제 0~15 는 무료 말투
      assert.equal(m.paid, paidAccount || credits >= 16);
    });
  }

  for (const paidAccount of [true, false]) {
    test(`${paidAccount ? "결제" : "비결제"} 0크레딧 — 막힘이라 칸이 없다`, () => {
      const m = barModel(server(paidAccount, 0), 3, paidAccount ? "no_credits" : "web_free_exhausted");
      assert.equal(m.kind, "blocked");
      assert.equal(m.meter, null);
      assert.equal(m.meterLeft, null);
    });
  }

  test("결제 7크레딧 — 이번 변환 4칸 + 남는 3칸, 변환 뒤 크레딧 3", () => {
    const m = barModel(server(true, 7), 4);
    assert.deepEqual([m.kind, m.after, count(m, "this"), count(m, "after"), count(m, "used")], ["ok", 3, 4, 3, 3]);
  });

  test("결제 7크레딧 9문제 — 넘은 칸 2개(충전 링크)", () => {
    const m = barModel(server(true, 7), 9);
    assert.deepEqual([m.kind, m.overBy, count(m, "this"), count(m, "over"), m.canCharge], ["over", 2, 7, 2, true]);
  });

  test("칸은 '지금 남은 크레딧'으로 정한다 — 결제 12크레딧에서 5개를 골라 7이 남아도 칸은 없다", () => {
    const m = barModel(server(true, 12), 5);
    assert.deepEqual([m.kind, m.after, m.meter], ["ok", 7, null]);
  });

  test("한 번 상한에 걸린 넘침(상한 5·크레딧 7·6개) — 넘은 칸이 0개", () => {
    const m = barModel(server(true, 7, 5), 6);
    assert.deepEqual([m.kind, m.reason, count(m, "over")], ["over", "per_run", 0]);
  });

  test("web_free_limit 이 없는 옛 값이면 칸은 10개", () => {
    const m = barModel({ credits: 6, paid: false, web_free_remaining: 6, max_problems: 30 }, 0);
    assert.equal(m.meter?.cells.length, 10);
  });

  test("로그인 전에 빌려 쓰는 한도(결제 모양·30크레딧)에는 칸이 없다", () => {
    assert.equal(barModel({ credits: 30, paid: true, web_free_remaining: null, max_problems: 30 }, 3).meter, null);
  });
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
