// 관문 3 재검증 2회차 지적(N1·N3·N5·N7) — 공용 PC 에서 모르면 '보여 주지 않는' 쪽으로(fail-closed).
import { test } from "node:test";
import assert from "node:assert/strict";

import { hasForeignJobOwner, hasForeignStored, resultVerdict } from "../ownership.ts";
import { installFakeIdb } from "./fake-idb.ts";
import { isJobRunningElsewhere, JOB_TTL_MS, loadLatestJob, type StoredJob } from "./job-store.ts";
import {
  ANON_SESSION_TTL_MS,
  deleteAllSessions,
  isExpired,
  listSessionOwners,
  loadLatestSession,
  saveNewSession,
  SESSION_TTL_MS,
} from "./session-store.ts";
import { purgeForeignStored } from "./shared-pc.ts";
import { watchSignOut, wipeForSignOut, SIGN_OUT_EVENT, type WipeDeps } from "./sign-out.ts";
import { markUploadedHere, wasUploadedHere } from "./tab-marker.ts";
import { listJobOwners } from "./job-store.ts";

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const file = (name: string) => new File([new Uint8Array([1, 2, 3])], name, { type: "image/png" });

const job = (id: string, accountId: string | null, patch: Partial<StoredJob> = {}): StoredJob => ({
  id,
  accountId,
  createdAt: Date.now(),
  heartbeatAt: Date.now(),
  fileName: "x.pdf",
  conversionId: "c",
  items: [{ state: "ok", figureCount: 0, problem: { number: 1, elements: [{ type: "text", content: "앞사람 문제" }] } }],
  finished: true,
  stop: null,
  settlement: null,
  fileBox: null,
  ...patch,
});

// ------------------------------------------------------------------ N1 변환 결과는 '주인 없음'을 허용하지 않는다

test("N1: 결과(변환 기록)의 판정 — 주인 없는 결과는 어떤 경우에도 보이지 않고, 계정이 확인되면 남의 흔적으로 지운다", () => {
  assert.equal(resultVerdict(null, null), "hide");
  assert.equal(resultVerdict(undefined, null), "hide");
  assert.equal(resultVerdict(null, "b"), "delete");
  assert.equal(resultVerdict(undefined, "b"), "delete");
  assert.equal(resultVerdict("", "b"), "delete");
  // 주인이 있는 결과는 시험지와 같다
  assert.equal(resultVerdict("a", "a"), "show");
  assert.equal(resultVerdict("a", null), "hide");
  assert.equal(resultVerdict("a", "b"), "delete");
});

test("N1: 남의 흔적 — 시험지는 주인 없음이 남이 아니지만, 결과는 주인 없음도 남이다", () => {
  assert.equal(hasForeignJobOwner("b", [null]), true);
  assert.equal(hasForeignJobOwner("b", [undefined]), true);
  assert.equal(hasForeignJobOwner("b", ["a"]), true);
  assert.equal(hasForeignJobOwner("b", ["b"]), false);
  assert.equal(hasForeignJobOwner("b", []), false);
  assert.equal(hasForeignJobOwner(null, [null, "a"]), false, "계정을 모르면 지우지 않고 숨기기만");
  assert.equal(hasForeignStored("b", [null, "b"], ["b"]), false, "주인 없는 시험지는 남이 아니다");
  assert.equal(hasForeignStored("b", [null], [null]), true, "주인 없는 결과는 남이다");
  assert.equal(hasForeignStored("b", ["a"], []), true);
  assert.equal(hasForeignStored(null, ["a"], [null]), false);
});

async function seedStores(sessionOwner: string | null | undefined, jobOwner: string | null | undefined) {
  const idb = installFakeIdb();
  if (sessionOwner !== undefined) {
    await saveNewSession({ id: "s1", kind: "photos", name: "시험지", pageCount: 1, accountId: sessionOwner }, [file("a.png")]);
  }
  if (jobOwner !== undefined) {
    idb.stores.get("jobs")!.set("j1", { ...job("j1", jobOwner) } as unknown as Record<string, unknown>);
    idb.stores.get("jobBlobs")!.set("j1:0:image", { key: "j1:0:image", data: new ArrayBuffer(3) });
  }
  return idb;
}
const counts = (idb: ReturnType<typeof installFakeIdb>) => ["sessions", "blobs", "jobs", "jobBlobs"].map((name) => idb.count(name));

test("N1: 계정이 확인되면 주인 없는 결과(옛 기록·계정 번호 없이 저장된 것)도 남의 흔적으로 보고 네 저장소를 모두 비운다", async () => {
  const idb = await seedStores(null, null);
  try {
    assert.deepEqual(counts(idb), [1, 1, 1, 1]);
    assert.equal(await purgeForeignStored("b"), "purged");
    assert.deepEqual(counts(idb), [0, 0, 0, 0]);
  } finally {
    idb.uninstall();
  }
});

test("N1: 주인 없는 시험지만 있으면(결과 없음) 지우지 않는다 — 로그인 전 업로드는 그대로", async () => {
  const idb = await seedStores(null, undefined);
  try {
    assert.equal(await purgeForeignStored("b"), "clean");
    assert.deepEqual(counts(idb), [1, 1, 0, 0]);
  } finally {
    idb.uninstall();
  }
});

test("N1: 같은 계정이거나 계정을 모르면 지우지 않는다", async () => {
  const idb = await seedStores("a", "a");
  try {
    assert.equal(await purgeForeignStored("a"), "clean");
    assert.equal(await purgeForeignStored(null), "clean");
    assert.deepEqual(counts(idb), [1, 1, 1, 1]);
  } finally {
    idb.uninstall();
  }
});

// ------------------------------------------------------------------ N7 시계·조회 실패

test("N7: 지금보다 5분 넘게 미래인 시험지 기록은 만료로 본다(시계가 뒤로 갔거나 기록이 이상함)", () => {
  const now = 1_000_000_000_000;
  assert.equal(isExpired({ createdAt: now + 4 * MIN, accountId: "a" }, now), false, "5분 안의 어긋남은 허용");
  assert.equal(isExpired({ createdAt: now + 6 * MIN, accountId: "a" }, now), true);
  assert.equal(isExpired({ createdAt: now + 6 * MIN, accountId: null }, now), true);
  assert.equal(isExpired({ createdAt: now + 30 * 24 * HOUR, accountId: "a" }, now), true);
  // 기존 규칙은 그대로
  assert.equal(isExpired({ createdAt: now - HOUR + MIN, accountId: null }, now), false);
  assert.equal(isExpired({ createdAt: now - HOUR - MIN, accountId: null }, now), true);
  assert.equal(isExpired({ createdAt: now - SESSION_TTL_MS + MIN, accountId: "a" }, now), false);
  assert.equal(ANON_SESSION_TTL_MS, HOUR);
});

test("N7: 시계가 뒤로 가서 미래가 된 시험지는 열 때 지운다", async () => {
  const idb = installFakeIdb();
  try {
    await saveNewSession({ id: "s1", kind: "photos", name: "앞사람", pageCount: 1, accountId: "a" }, [file("a.png")]);
    const sessionNow = Date.now();
    // 지금(시험 안의 시각)이 시험지 만든 때보다 1시간 앞선다 = 만든 시각이 미래다
    assert.equal(await loadLatestSession(sessionNow - HOUR), null);
    assert.deepEqual([idb.count("sessions"), idb.count("blobs")], [0, 0]);
  } finally {
    idb.uninstall();
  }
});

test("N7: 미래 시각의 변환 기록은 보이지 않고 지운다(24시간 규칙이 음수로 통과하지 않게)", async () => {
  const idb = installFakeIdb();
  try {
    const future = Date.now() + 6 * MIN;
    idb.stores.get("jobs")!.set("j1", { ...job("j1", "a", { createdAt: future }) } as unknown as Record<string, unknown>);
    assert.equal(await loadLatestJob(), null);
    assert.equal(idb.count("jobs"), 0);
    // 24시간 규칙은 그대로
    idb.stores.get("jobs")!.set("j2", { ...job("j2", "a", { createdAt: Date.now() - JOB_TTL_MS + MIN }) } as unknown as Record<string, unknown>);
    assert.equal((await loadLatestJob())?.id, "j2");
    // 24시간을 넘기면 지운다
    assert.equal(await loadLatestJob(Date.now() + 2 * MIN), null);
    assert.equal(idb.count("jobs"), 0);
  } finally {
    idb.uninstall();
  }
});

test("N7: 하트비트가 미래면 '다른 탭이 변환 중'으로 영영 붙잡히지 않는다", async () => {
  const now = Date.now();
  assert.equal(await isJobRunningElsewhere(job("j", "a", { finished: false, heartbeatAt: now - 10_000 }), now), true);
  assert.equal(await isJobRunningElsewhere(job("j", "a", { finished: false, heartbeatAt: now + 2 * MIN }), now), true, "5분 안의 어긋남은 변환 중으로");
  assert.equal(await isJobRunningElsewhere(job("j", "a", { finished: false, heartbeatAt: now + 6 * MIN }), now), false);
  assert.equal(await isJobRunningElsewhere(job("j", "a", { finished: false, heartbeatAt: now - 5 * MIN }), now), false);
});

test("N7: 저장소 조회가 실패하면 '보관분 없음'이 아니라 '알 수 없음'이다 — 남의 흔적을 못 봤다고 지나치지 않는다", async () => {
  const idb = await seedStores("a", "a");
  try {
    idb.failOpen = true;
    assert.equal(await listSessionOwners(), null);
    assert.equal(await listJobOwners(), null);
    assert.equal(await purgeForeignStored("b"), "unknown");
    // 저장소가 다시 열리면 평소대로 지운다
    idb.failOpen = false;
    assert.equal(await purgeForeignStored("b"), "purged");
    assert.deepEqual(counts(idb), [0, 0, 0, 0]);
  } finally {
    idb.uninstall();
  }
});

test("N7: 보관분이 아예 없으면(빈 저장소) 조회는 성공이고 비어 있다", async () => {
  const idb = installFakeIdb();
  try {
    assert.deepEqual(await listSessionOwners(), []);
    assert.deepEqual(await listJobOwners(), []);
    assert.equal(await purgeForeignStored("b"), "clean");
  } finally {
    idb.uninstall();
  }
});

// ------------------------------------------------------------------ N5 같은 탭 표시 지우기

function installTabStorage() {
  const items = new Map<string, string>();
  const g = globalThis as { sessionStorage?: unknown };
  const previous = g.sessionStorage;
  g.sessionStorage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
  return () => {
    if (previous === undefined) delete g.sessionStorage;
    else g.sessionStorage = previous;
  };
}

test("N5: 올려 둔 시험지를 지우면([새 시험지]·[지우기]·계정 바뀜) 같은 탭 표시도 함께 지운다", async () => {
  const idb = installFakeIdb();
  const restore = installTabStorage();
  try {
    markUploadedHere("s1");
    assert.equal(wasUploadedHere("s1"), true);
    await deleteAllSessions();
    assert.equal(wasUploadedHere("s1"), false, "지운 시험지의 표시가 남아 있다");
  } finally {
    restore();
    idb.uninstall();
  }
});

test("N5: 로그아웃하면 이 탭의 같은 탭 표시도 지운다", async () => {
  const restore = installTabStorage();
  try {
    markUploadedHere("s1");
    const deps: WipeDeps = { clear: async () => true, storage: () => null, announce: () => {} };
    await wipeForSignOut(deps);
    assert.equal(wasUploadedHere("s1"), false);
  } finally {
    restore();
  }
});

// ------------------------------------------------------------------ N3 같은 탭 로그아웃 신호

test("N3: BroadcastChannel 이 없는 브라우저에서도 같은 탭의 로그아웃을 알아챈다(storage 이벤트는 같은 탭에 오지 않는다)", async () => {
  const g = globalThis as { window?: unknown; BroadcastChannel?: unknown };
  const previousWindow = g.window;
  const previousChannel = g.BroadcastChannel;
  const target = new EventTarget();
  g.window = target;
  delete g.BroadcastChannel;
  let calls = 0;
  const stop = watchSignOut(() => void calls++);
  try {
    // 기본 deps(실제 announce)로: window 이벤트로 같은 탭에 알린다
    await wipeForSignOut();
    assert.equal(calls, 1, "같은 탭의 로그아웃 신호가 한 번 와야 한다");
    assert.equal(SIGN_OUT_EVENT.length > 0, true);
    stop();
    await wipeForSignOut();
    assert.equal(calls, 1, "해제한 뒤에는 오지 않는다");
  } finally {
    stop();
    g.window = previousWindow;
    if (previousChannel !== undefined) g.BroadcastChannel = previousChannel;
    if (previousWindow === undefined) delete g.window;
  }
});

test("N3: BroadcastChannel 이 있으면 그 길로 한 번만 온다(같은 탭의 다른 채널 객체도 받는다)", async () => {
  const g = globalThis as { window?: unknown };
  const previousWindow = g.window;
  g.window = new EventTarget();
  let calls = 0;
  // 알림이 오면 풀리는 약속 — 고정 시간(30ms)만 기다리면 병렬 실행처럼 느린 환경에서 BroadcastChannel 배달이 늦어 가끔 실패했다
  let received!: () => void;
  const arrived = new Promise<void>((resolve) => (received = resolve));
  const stop = watchSignOut(() => {
    calls++;
    received();
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await wipeForSignOut();
    await Promise.race([
      arrived,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("BroadcastChannel 알림이 1초 안에 오지 않았다")), 1000);
      }),
    ]);
    // 도착한 뒤 같은 알림이 두 번째로 오지 않는지(한 번만)를 잠깐 지켜본다
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(calls, 1);
  } finally {
    clearTimeout(timer);
    stop();
    g.window = previousWindow;
    if (previousWindow === undefined) delete g.window;
  }
});

// ------------------------------------------------------------------ D-7 BroadcastChannel 이 예외를 던지는 환경

/** window·BroadcastChannel 을 시험용으로 바꾼다. 돌려주는 함수로 되돌린다 */
function withChannel(Channel: unknown) {
  const g = globalThis as { window?: unknown; BroadcastChannel?: unknown };
  const previous = { window: g.window, channel: g.BroadcastChannel, hadWindow: "window" in g, hadChannel: "BroadcastChannel" in g };
  g.window = new EventTarget();
  g.BroadcastChannel = Channel;
  return () => {
    if (previous.hadWindow) g.window = previous.window;
    else delete g.window;
    if (previous.hadChannel) g.BroadcastChannel = previous.channel;
    else delete g.BroadcastChannel;
  };
}

test("D-7: BroadcastChannel 생성자가 예외를 던져도(보안 설정·샌드박스) 같은 탭 로그아웃은 window 이벤트로 온다 — 알리는 쪽도 듣는 쪽도 죽지 않는다", async () => {
  const restore = withChannel(
    class {
      constructor() {
        throw new DOMException("이 문서에서는 쓸 수 없다", "SecurityError");
      }
    },
  );
  let calls = 0;
  try {
    const stop = watchSignOut(() => void calls++);
    await wipeForSignOut();
    assert.equal(calls, 1, "같은 탭의 window 이벤트로 한 번 와야 한다");
    stop();
    await wipeForSignOut();
    assert.equal(calls, 1, "해제한 뒤에는 오지 않는다");
  } finally {
    restore();
  }
});

test("D-7: 채널은 만들어지는데 보내기(postMessage)가 예외를 던져도 같은 탭에는 window 이벤트로 알린다", async () => {
  let closed = 0;
  const restore = withChannel(
    class {
      postMessage() {
        throw new DOMException("보낼 수 없다", "DataCloneError");
      }
      close() {
        closed++;
      }
      addEventListener() {}
    },
  );
  let calls = 0;
  try {
    const stop = watchSignOut(() => void calls++);
    await wipeForSignOut();
    assert.equal(calls, 1);
    assert.ok(closed >= 1, "만든 채널은 닫는다");
    stop();
  } finally {
    restore();
  }
});

test("D-7: 신호가 BroadcastChannel·storage 이벤트·window 이벤트로 겹쳐 와도 받는 쪽은 매번 같은 처리를 한다(무해) — 해제하면 모두 끊긴다", async () => {
  const restore = withChannel(undefined);
  delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
  let calls = 0;
  const stop = watchSignOut(() => void calls++);
  try {
    const target = (globalThis as { window: EventTarget }).window;
    target.dispatchEvent(new Event(SIGN_OUT_EVENT));
    target.dispatchEvent(new Event(SIGN_OUT_EVENT));
    assert.equal(calls, 2, "신호마다 한 번씩 부른다(같은 신호를 두 길로 받으면 두 번 — 받는 쪽이 여러 번을 견딘다)");
    stop();
    target.dispatchEvent(new Event(SIGN_OUT_EVENT));
    assert.equal(calls, 2);
  } finally {
    stop();
    restore();
  }
});
