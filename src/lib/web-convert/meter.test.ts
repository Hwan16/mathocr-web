// 무료 칸(문제 하나 = 칸 하나)이 상태별로 몇 칸·어떤 색인지 — 설계 방향서 §2-7.
import assert from "node:assert/strict";
import { test } from "node:test";
import { meterModel, type MeterCell } from "./meter.ts";

const count = (cells: readonly MeterCell[], kind: MeterCell) => cells.filter((c) => c === kind).length;
const shape = (cells: readonly MeterCell[]) =>
  (["left", "this", "after", "used", "over"] as const).map((k) => `${k}:${count(cells, k)}`).join(" ");

test("아직 안 골랐으면 남은 칸이 앞, 쓴 칸이 뒤", () => {
  const m = meterModel({ total: 15, left: 6 });
  assert.equal(shape(m.cells), "left:6 this:0 after:0 used:9 over:0");
  assert.deepEqual(m.cells.slice(0, 6), Array(6).fill("left"));
  assert.deepEqual(m.cells.slice(6), Array(9).fill("used"));
  assert.equal(m.more, 0);
});

test("골랐는데 한도 안이면 이번 변환 칸 → 변환 뒤에도 남는 칸 → 쓴 칸 순서", () => {
  const m = meterModel({ total: 15, left: 15, picked: 9 });
  assert.equal(shape(m.cells), "left:0 this:9 after:6 used:0 over:0");
  const n = meterModel({ total: 15, left: 6, picked: 4 });
  assert.equal(shape(n.cells), "left:0 this:4 after:2 used:9 over:0");
  assert.deepEqual(n.cells.slice(0, 4), Array(4).fill("this"));
});

test("남은 칸을 정확히 다 쓰면 남는 칸이 없다", () => {
  const m = meterModel({ total: 15, left: 6, picked: 6 });
  assert.equal(shape(m.cells), "left:0 this:6 after:0 used:9 over:0");
});

test("한도를 넘으면 남은 칸만큼 this + 넘은 칸, 쓴 칸은 숨긴다(넘은 칸이 보이게)", () => {
  const m = meterModel({ total: 15, left: 6, picked: 7 });
  assert.equal(shape(m.cells), "left:0 this:6 after:0 used:0 over:1");
  assert.equal(m.more, 0);
});

test("넘은 칸이 3개까지는 그대로, 4개 이상이면 3칸만 그리고 나머지는 more", () => {
  assert.equal(meterModel({ total: 15, left: 6, picked: 9 }).more, 0);
  assert.equal(count(meterModel({ total: 15, left: 6, picked: 9 }).cells, "over"), 3);
  const four = meterModel({ total: 15, left: 6, picked: 10 });
  assert.equal(count(four.cells, "over"), 3);
  assert.equal(four.more, 1);
  const lots = meterModel({ total: 15, left: 6, picked: 16 });
  assert.equal(count(lots.cells, "over"), 3);
  assert.equal(lots.more, 7);
});

test("남은 게 0인데 고르면 전부 넘은 칸", () => {
  const m = meterModel({ total: 15, left: 0, picked: 2 });
  assert.equal(shape(m.cells), "left:0 this:0 after:0 used:0 over:2");
});

test("남은 게 0이고 안 골랐으면 전부 쓴 칸", () => {
  const m = meterModel({ total: 15, left: 0 });
  assert.equal(shape(m.cells), "left:0 this:0 after:0 used:15 over:0");
  // picked 0 도 '안 골랐다'와 같다
  assert.deepEqual(meterModel({ total: 15, left: 0, picked: 0 }).cells, m.cells);
});

test("값이 이상해도 칸 수는 total 을 넘지 않고 음수·소수는 다듬는다", () => {
  const big = meterModel({ total: 15, left: 40 });
  assert.equal(big.cells.length, 15);
  assert.equal(count(big.cells, "left"), 15);
  const neg = meterModel({ total: 15, left: -3, picked: -2 });
  assert.equal(shape(neg.cells), "left:0 this:0 after:0 used:15 over:0");
  const frac = meterModel({ total: 15, left: 6.9, picked: 2.4 });
  assert.equal(count(frac.cells, "this"), 2);
  assert.equal(count(frac.cells, "after"), 4);
  assert.equal(meterModel({ total: 0, left: 0 }).cells.length, 0);
});

test("한도 안일 때 칸은 언제나 total 개", () => {
  for (const left of [0, 1, 6, 14, 15]) {
    for (let picked = 0; picked <= left; picked++) {
      assert.equal(meterModel({ total: 15, left, picked }).cells.length, 15, `left ${left} picked ${picked}`);
    }
  }
});
