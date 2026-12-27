// '서버 확인 중' 자물쇠(check-lock.ts) 시험 — 연타가 /me 확인을 한 번만 부르고, 표시(current)가 켜졌다 꺼진다. `npm run test:webconvert-ui`.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createCheckLock, type Checking } from "./check-lock.ts";

/** 손으로 끝낼 수 있는 가짜 /me 확인 — 몇 번 불렸는지 센다 */
function fakeCheck() {
  let calls = 0;
  const waiting: Array<(value: string) => void> = [];
  return {
    get calls() {
      return calls;
    },
    check: () => {
      calls++;
      return new Promise<string>((resolve) => waiting.push(resolve));
    },
    finish: (value = "ok") => waiting.shift()?.(value),
  };
}

describe("서버 확인 중 자물쇠", () => {
  test("[변환하기]를 5번 연타해도 /me 확인은 1번 — 나머지 4번은 조용히 무시된다", async () => {
    const seen: Array<Checking | null> = [];
    const lock = createCheckLock((c) => seen.push(c));
    const fake = fakeCheck();

    const presses = [1, 2, 3, 4, 5].map(() => lock.run("convert", fake.check));
    assert.equal(fake.calls, 1, "5번 눌렀는데 확인을 1번만 부른다");
    assert.equal(lock.current, "convert");

    fake.finish("me");
    const results = await Promise.all(presses);
    assert.deepEqual(results[0], { started: true, value: "me" });
    assert.deepEqual(results.slice(1), Array(4).fill({ started: false }));
    assert.equal(lock.current, null);
    assert.deepEqual(seen, ["convert", null], "표시는 한 번 켜지고 한 번 꺼진다");
  });

  test("확인 중에는 다른 버튼(AI 찾기·이 쪽 찾기)도 새 확인을 시작하지 못한다", async () => {
    const lock = createCheckLock(() => {});
    const fake = fakeCheck();
    const first = lock.run("detect", fake.check);
    const other = await lock.run("page", fake.check);
    assert.deepEqual(other, { started: false });
    assert.equal(fake.calls, 1);
    fake.finish();
    await first;
  });

  test("끝나면 풀려서 다음 확인을 시작할 수 있다", async () => {
    const lock = createCheckLock(() => {});
    const fake = fakeCheck();
    const first = lock.run("detect", fake.check);
    fake.finish("a");
    await first;
    const second = lock.run("detect", fake.check);
    assert.equal(fake.calls, 2);
    fake.finish("b");
    assert.deepEqual(await second, { started: true, value: "b" });
  });

  test("확인이 던져도 자물쇠는 풀린다(화면이 영영 잠기지 않게)", async () => {
    const seen: Array<Checking | null> = [];
    const lock = createCheckLock((c) => seen.push(c));
    await assert.rejects(() => lock.run("convert", () => Promise.reject(new Error("네트워크"))), /네트워크/);
    assert.equal(lock.current, null);
    assert.deepEqual(seen, ["convert", null]);
    const fake = fakeCheck();
    const next = lock.run("convert", fake.check);
    fake.finish();
    assert.equal((await next).started, true);
  });

  test("문서가 바뀌면(reset) 표시를 거두고, 옛 확인이 늦게 끝나도 새 확인의 자물쇠를 풀지 않는다", async () => {
    const seen: Array<Checking | null> = [];
    const lock = createCheckLock((c) => seen.push(c));
    const old = fakeCheck();
    const oldRun = lock.run("detect", old.check);
    lock.reset();
    assert.equal(lock.current, null);

    const fresh = fakeCheck();
    const freshRun = lock.run("convert", fresh.check);
    assert.equal(lock.current, "convert");

    old.finish("옛 문서의 확인");
    assert.deepEqual(await oldRun, { started: true, value: "옛 문서의 확인" });
    assert.equal(lock.current, "convert", "옛 확인이 끝났어도 새 확인은 계속 잠겨 있다");

    fresh.finish("새 문서의 확인");
    await freshRun;
    assert.equal(lock.current, null);
    assert.deepEqual(seen, ["detect", null, "convert", null]);
  });

  test("확인 중이 아닐 때 reset 은 아무것도 알리지 않는다", () => {
    const seen: Array<Checking | null> = [];
    const lock = createCheckLock((c) => seen.push(c));
    lock.reset();
    assert.deepEqual(seen, []);
  });
});
