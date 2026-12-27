import { test } from "node:test";
import assert from "node:assert/strict";

import {
  classifyProblemReply,
  guardUnload,
  runConversion,
  type ApiReply,
  type FinishReason,
  type ItemUpdate,
  type RunnerDeps,
  type StopCause,
} from "./run-conversion.ts";

const reply = (status: number, body: Record<string, unknown> = {}, retryAfter: number | null = null): ApiReply => ({ status, body, retryAfter });
const ok = () => reply(200, { status: "ok", problem: { number: 1, elements: [] } });
const failedItem = (retryable: boolean, reason = "service") => reply(200, { status: "failed", reason, retryable });
const settled = (over: Record<string, unknown> = {}) =>
  reply(200, { status: "completed", ok_count: 1, refunded: 0, remaining_credits: 10, web_free_remaining: 3, ...over });

const tick = () => new Promise<void>((r) => setImmediate(r));

/** 가짜 서버: 문제 요청은 send(idx, 몇 번째), 정산은 finish(reason) */
function fake(
  send: (idx: number, attempt: number, signal: AbortSignal) => ApiReply | Promise<ApiReply>,
  finish: (reason: FinishReason, call: number) => ApiReply | Promise<ApiReply> = () => settled(),
) {
  const log = {
    sends: [] as number[],
    finishes: [] as FinishReason[],
    sleeps: [] as number[],
    updates: [] as { idx: number; update: ItemUpdate }[],
    stops: [] as StopCause[],
    settling: [] as number[],
    inflight: 0,
    maxInflight: 0,
  };
  const attempts = new Map<number, number>();
  const deps: RunnerDeps = {
    async send(idx, signal) {
      const n = (attempts.get(idx) ?? 0) + 1;
      attempts.set(idx, n);
      log.sends.push(idx);
      log.maxInflight = Math.max(log.maxInflight, ++log.inflight);
      try {
        await tick();
        return await send(idx, n, signal);
      } finally {
        log.inflight--;
      }
    },
    async finish(reason) {
      log.finishes.push(reason);
      return finish(reason, log.finishes.length);
    },
    async sleep(ms) {
      log.sleeps.push(ms);
      await tick();
    },
    onItem: (idx, update) => log.updates.push({ idx, update }),
    onStop: (cause) => log.stops.push(cause),
    onSettling: (running) => log.settling.push(running),
  };
  const final = (idx: number) => log.updates.filter((u) => u.idx === idx).at(-1)!.update;
  const sent = (idx: number) => log.sends.filter((i) => i === idx).length;
  return { log, deps, final, sent };
}

const sendsSettled = async (log: { sends: number[] }, count: number) => {
  while (log.sends.length < count) await tick();
};

test("동시 3개까지만 보내고, 모두 끝나면 done 으로 한 번 정산한다", async () => {
  const f = fake(() => ok(), () => settled({ ok_count: 5 }));
  const result = await runConversion(5, f.deps).done;
  assert.equal(f.log.maxInflight, 3);
  assert.deepEqual([...f.log.sends].sort(), [0, 1, 2, 3, 4]);
  assert.deepEqual(f.log.finishes, ["done"]);
  assert.equal(result.stop, null);
  assert.deepEqual(result.settlement, {
    status: "completed",
    okCount: 5,
    refunded: 0,
    running: null,
    remainingCredits: 10,
    webFreeRemaining: 3,
    providerOutage: false,
  });
  for (let i = 0; i < 5; i++) assert.equal(f.final(i).state, "ok");
});

test("다시 하면 될 실패만 5초 뒤 재시도 — 최대 3번", async () => {
  const f = fake((idx, n) => {
    if (idx === 0) return n < 3 ? failedItem(true) : ok(); // 세 번째에 성공
    if (idx === 1) return failedItem(true); // 계속 실패
    return failedItem(false, "unreadable"); // 다시 해도 같음
  });
  const result = await runConversion(3, f.deps).done;
  assert.equal(f.sent(0), 3);
  assert.equal(f.sent(1), 3);
  assert.equal(f.sent(2), 1);
  assert.equal(f.final(0).state, "ok");
  assert.deepEqual(f.final(1), { state: "failed", kind: "service" });
  assert.deepEqual(f.final(2), { state: "failed", kind: "unreadable" });
  assert.deepEqual(f.log.sleeps, [5000, 5000, 5000, 5000]);
  assert.equal(result.stop, null);
});

test("재시도할 수 없는 거절 코드는 한 번만 보낸다", async () => {
  const codes: [number, string, string][] = [
    [409, "attempts_exhausted", "service"],
    [409, "not_retryable", "rejected"],
    [409, "image_mismatch", "rejected"],
    [409, "bad_index", "rejected"],
    [409, "already_ok", "lost"],
    [413, "too_large", "rejected"],
    [400, "bad_body", "rejected"],
  ];
  for (const [status, code, kind] of codes) {
    const f = fake(() => reply(status, { code }));
    await runConversion(1, f.deps).done;
    assert.equal(f.sent(0), 1, code);
    assert.deepEqual(f.final(0), { state: "failed", kind }, code);
  }
});

test("429 는 Retry-After(없으면 10초), already_running 은 20초 뒤 한 번 더 — 둘 다 시도 수를 쓰지 않는다", async () => {
  const f = fake((idx, n) => {
    if (idx === 0) return n === 1 ? reply(429, { code: "rate" }, 7) : n < 4 ? failedItem(true) : ok(); // 429 + 서버 시도 3번
    if (idx === 1) return n === 1 ? reply(429, { code: "rate" }) : ok();
    return n === 1 ? reply(409, { code: "already_running" }) : ok();
  });
  await runConversion(3, f.deps, { concurrency: 1 }).done;
  assert.equal(f.sent(0), 4);
  assert.equal(f.final(0).state, "ok");
  assert.deepEqual(f.log.sleeps, [7000, 5000, 5000, 10000, 20000]);
  assert.equal(f.final(2).state, "ok");

  const stuck = fake(() => reply(409, { code: "already_running" }));
  await runConversion(1, stuck.deps).done;
  assert.equal(stuck.sent(0), 2);
  assert.deepEqual(stuck.final(0), { state: "failed", kind: "service" });
});

test("네트워크 오류·시간 초과도 재시도한다", async () => {
  const f = fake((_idx, n) => {
    if (n === 1) throw new TypeError("network");
    return ok();
  });
  await runConversion(1, f.deps).done;
  assert.equal(f.sent(0), 2);
  assert.equal(f.final(0).state, "ok");

  const slow = fake((_idx, n, signal) => {
    if (n > 1) return ok();
    return new Promise<ApiReply>((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
  });
  await runConversion(1, slow.deps, { timeoutMs: 20 }).done;
  assert.equal(slow.sent(0), 2);
});

test("차단기: 서비스 오류로 끝난 문제가 연속 3개면 남은 문제를 보내지 않고 breaker 로 정산", async () => {
  const f = fake(
    () => failedItem(false),
    () => settled({ status: "failed", ok_count: 0, refunded: 5, provider_outage: true }),
  );
  const result = await runConversion(5, f.deps, { concurrency: 1 }).done;
  assert.deepEqual(f.log.sends, [0, 1, 2]);
  assert.deepEqual(f.final(3), { state: "failed", kind: "skipped" });
  assert.deepEqual(f.final(4), { state: "failed", kind: "skipped" });
  assert.equal(result.stop, "breaker");
  assert.deepEqual(f.log.finishes, ["breaker", "breaker"]);
  assert.equal(result.settlement?.providerOutage, true);
});

test("차단기: 사이에 성공이나 '읽기 불가'가 끼면 다시 센다", async () => {
  const f = fake((idx) => (idx === 2 ? ok() : idx === 5 ? failedItem(false, "unreadable") : failedItem(false)));
  const result = await runConversion(8, f.deps, { concurrency: 1 }).done;
  assert.equal(f.log.sends.length, 8);
  assert.equal(result.stop, null);
  assert.deepEqual(f.log.finishes, ["done"]);
});

test("401 이 연속 2번이면 멈추고 정산을 부르지 않는다(로그인 만료)", async () => {
  const f = fake(() => reply(401, { code: "unauthorized" }));
  const result = await runConversion(5, f.deps).done;
  assert.equal(result.stop, "auth");
  assert.equal(result.settlement, null);
  assert.deepEqual(f.log.finishes, []);
  assert.ok(f.log.sends.length <= 3);

  const once = fake((_idx, n) => (n === 1 ? reply(401) : ok()));
  const r2 = await runConversion(1, once.deps).done;
  assert.equal(r2.stop, null);
  assert.equal(once.final(0).state, "ok");
});

test("한도·중단 코드는 전체를 멈춘다", async () => {
  const cases: [ApiReply, StopCause][] = [
    [reply(503, { code: "web_free_cost_cap" }), "free_cap"],
    [reply(503, { code: "cost_cap" }), "daily"],
    [reply(409, { code: "not_active" }), "ended"],
    [reply(429, { code: "daily_calls" }), "daily"],
    [reply(403, { code: "disabled" }), "disabled"],
    [reply(403, { code: "origin" }), "server"],
    [reply(404, { code: "not_found" }), "server"],
    [reply(409, { code: "already_settled" }), "ended"],
    [reply(409, { code: "cancelling" }), "ended"],
  ];
  for (const [first, cause] of cases) {
    const f = fake(() => first);
    const result = await runConversion(5, f.deps, { concurrency: 1 }).done;
    assert.equal(result.stop, cause, JSON.stringify(first.body));
    assert.equal(f.log.sends.length, 1, JSON.stringify(first.body));
    assert.equal(f.log.finishes.at(-1), "cancel");
  }
});

test("그만두기: 새로 보내지 않고, 이미 보낸 문제의 결과는 받고, cancelling 이면 끝까지 기다려 정산", async () => {
  const waiting = new Map<number, (r: ApiReply) => void>();
  const f = fake(
    (idx) => new Promise<ApiReply>((resolve) => waiting.set(idx, resolve)),
    (_reason, call) => (call < 3 ? reply(200, { status: "cancelling", running: 3 }) : settled({ ok_count: 2, refunded: 3 })),
  );
  const runner = runConversion(5, f.deps);
  await sendsSettled(f.log, 3);
  while (waiting.size < 3) await tick();
  runner.cancel();
  await tick();
  assert.deepEqual(f.log.finishes, ["cancel"]); // 누르자마자 서버에 알린다
  assert.deepEqual(f.log.settling, [3]);
  waiting.get(0)!(ok());
  waiting.get(1)!(ok());
  waiting.get(2)!(failedItem(true)); // 그만둔 뒤에는 재시도하지 않는다
  const result = await runner.done;
  assert.equal(f.log.sends.length, 3);
  assert.equal(f.final(0).state, "ok");
  assert.equal(f.final(1).state, "ok");
  assert.deepEqual(f.final(2), { state: "failed", kind: "service" });
  assert.deepEqual(f.final(3), { state: "failed", kind: "skipped" });
  assert.equal(result.stop, "cancel");
  assert.equal(result.settlement?.okCount, 2);
  assert.equal(result.settlement?.refunded, 3);
  assert.ok(f.log.sleeps.includes(10000)); // 다시 물어보기
});

test("정산된 뒤에 도착한 결과(409)는 성공으로 치지 않고, 남은 문제도 보내지 않는다", async () => {
  const f = fake(
    (idx) => (idx === 0 ? ok() : reply(409, { code: "already_settled" })),
    () => settled({ ok_count: 1, refunded: 4 }),
  );
  const result = await runConversion(5, f.deps).done;
  assert.equal(result.stop, "ended");
  assert.equal(f.final(0).state, "ok");
  for (let i = 1; i < 5; i++) assert.equal(f.final(i).state, "failed", `${i}번`);
  assert.ok(f.log.sends.length <= 4);
  assert.equal(result.settlement?.refunded, 4);
});

test("정산 요청이 계속 실패하면 null — 화면은 '자동으로 돌려드려요'", async () => {
  const f = fake(
    () => ok(),
    () => {
      throw new TypeError("network");
    },
  );
  const result = await runConversion(1, f.deps).done;
  assert.equal(result.settlement, null);
  assert.equal(f.log.finishes.length, 4);
  assert.deepEqual(f.log.sleeps, [2000, 5000, 10000]);

  const gone = fake(() => ok(), () => reply(404, { code: "not_found" }));
  assert.equal((await runConversion(1, gone.deps).done).settlement, null);
  assert.equal(gone.log.finishes.length, 1);
});

test("응답 분류 — 모양이 이상한 성공은 서비스 오류로 다시 시도", () => {
  assert.deepEqual(classifyProblemReply(reply(200, { status: "ok", problem: { elements: "x" } })), { type: "failed", kind: "service", retryable: true });
  assert.deepEqual(classifyProblemReply(reply(502)), { type: "failed", kind: "service", retryable: true });
  assert.deepEqual(classifyProblemReply(reply(500, { code: "record_failed" })), { type: "failed", kind: "service", retryable: true });
  assert.deepEqual(classifyProblemReply(null), { type: "failed", kind: "service", retryable: true });
});

test("창 닫기: 확인창을 띄우고, 닫히면 sendBeacon 으로 unload 정산 — 해제하면 아무것도 안 한다", () => {
  const listeners = new Map<string, Set<(e: Event) => void>>();
  const target = {
    addEventListener: (type: string, fn: (e: Event) => void) => void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(fn),
    removeEventListener: (type: string, fn: (e: Event) => void) => void listeners.get(type)?.delete(fn),
  };
  const emit = (type: string) => {
    const event = { prevented: false, returnValue: undefined as unknown, preventDefault() { this.prevented = true; } };
    for (const fn of listeners.get(type) ?? []) fn(event as unknown as Event);
    return event;
  };
  const beacons: [string, string][] = [];
  const dispose = guardUnload(target, (url, body) => beacons.push([url, body]), "/api/web-convert/abc/finish");

  const before = emit("beforeunload");
  assert.equal(before.prevented, true);
  assert.equal(before.returnValue, "");
  assert.equal(beacons.length, 0);
  emit("pagehide");
  assert.deepEqual(beacons, [["/api/web-convert/abc/finish", '{"reason":"unload"}']]);

  dispose();
  assert.equal(emit("beforeunload").prevented, false);
  emit("pagehide");
  assert.equal(beacons.length, 1);

  const noId = guardUnload(target, (url, body) => beacons.push([url, body]), null);
  assert.equal(emit("beforeunload").prevented, true);
  emit("pagehide");
  assert.equal(beacons.length, 1);
  noId();
});
