import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { clearHandoff, hasHandoff, putHandoff, takeHandoff } from "../../lib/web-convert/browser/handoff.ts";
import { createMoveLock, MOVE_RELEASE_AFTER_MS } from "./move-lock.ts";

const file = () => new File(["x"], "시험지.png", { type: "image/png" });

describe("홈의 '넘어가는 중' 잠금(E8·E13)", () => {
  beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
  afterEach(() => {
    mock.timers.reset();
    clearHandoff();
  });

  test("E8: 처음 것만 받는다 — 잠긴 동안 다시 잠그려 하면 false", () => {
    const seen: boolean[] = [];
    const lock = createMoveLock((moving) => seen.push(moving));
    assert.equal(lock.lock(), true);
    assert.equal(lock.lock(), false);
    assert.equal(lock.lock(), false);
    assert.deepEqual(seen, [true]);
  });

  test("E13: 10초가 지나도 홈이면 버튼만 다시 풀고, 맡긴 파일은 지우지 않는다(늦게 넘어가도 이어진다)", () => {
    const seen: boolean[] = [];
    const lock = createMoveLock((moving) => seen.push(moving));
    lock.lock();
    putHandoff([file()], "pick");
    mock.timers.tick(MOVE_RELEASE_AFTER_MS - 1);
    assert.deepEqual(seen, [true], "아직 풀리지 않는다");
    mock.timers.tick(1);
    assert.deepEqual(seen, [true, false]);
    assert.equal(hasHandoff(), true, "맡긴 파일은 남는다");
    assert.equal(takeHandoff()?.kind, "files");
    assert.equal(lock.lock(), true, "다시 고를 수 있다");
  });

  test("release: 바로 풀고 타이머도 거둔다(나중에 또 알리지 않는다)", () => {
    const seen: boolean[] = [];
    const lock = createMoveLock((moving) => seen.push(moving));
    lock.lock();
    lock.release();
    mock.timers.tick(MOVE_RELEASE_AFTER_MS * 2);
    assert.deepEqual(seen, [true, false]);
  });

  test("dispose: 화면을 떠나면 타이머만 거둔다 — 사라진 화면에 다시 알리지 않는다", () => {
    const seen: boolean[] = [];
    const lock = createMoveLock((moving) => seen.push(moving));
    lock.lock();
    lock.dispose();
    mock.timers.tick(MOVE_RELEASE_AFTER_MS * 2);
    assert.deepEqual(seen, [true]);
  });

  test("기다리는 시간은 10초", () => {
    assert.equal(MOVE_RELEASE_AFTER_MS, 10_000);
  });
});
