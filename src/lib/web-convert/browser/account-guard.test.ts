// 계정 컨트롤러(account-guard.ts) — 서버가 확인한 계정만 믿고, 바뀌면 버리고, 알아채는 길이 어긋나지 않게(N1·N2·N4·N7).
// 화면(ConvertApp)이 이 컨트롤러를 부르는 연결을 지워도 시험이 깨지게, 판단을 모두 이쪽에 둔 것을 잠근다.
import { test } from "node:test";
import assert from "node:assert/strict";

import { createAccountGuard, type LoginState } from "./account-guard.ts";
import type { PurgeResult } from "./shared-pc.ts";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

type State = LoginState & { tag?: string };
const ok = (id: string | null): State => ({ status: "ok", me: { user_id: id } });
const OUT: State = { status: "logged_out", tag: "out" };
const ERR: State = { status: "error" };

function setup(options: { fetches?: Array<State | Promise<State>>; purge?: PurgeResult[]; wipe?: boolean[]; stamp?: string | null; browser?: Array<string | null | undefined> } = {}) {
  const log: string[] = [];
  const fetches = [...(options.fetches ?? [])];
  const purges = [...(options.purge ?? [])];
  const wipes = [...(options.wipe ?? [])];
  const browser = [...(options.browser ?? [])];
  const env = { stamp: options.stamp ?? null };
  const shown: State[] = [];
  const guard = createAccountGuard<State>({
    fetchMe: async () => {
      log.push("fetchMe");
      return (await fetches.shift()) ?? ERR;
    },
    browserAccount: async () => (browser.length ? browser.shift() : undefined),
    readSignOutStamp: () => env.stamp,
    purgeForeign: async (id) => {
      log.push(`purge:${id}`);
      return purges.shift() ?? "clean";
    },
    deleteAll: async () => void log.push("deleteAll"),
    wipeAll: async () => {
      log.push("wipeAll");
      return wipes.shift() ?? true;
    },
    forgetEverything: () => void log.push("forget"),
    setMe: (state) => void shown.push(state),
    loggedOutState: OUT,
  });
  return { guard, log, shown, env };
}

const count = (log: string[], what: string) => log.filter((x) => x === what).length;

// ------------------------------------------------------------------ N1 계정 번호는 서버가 준 것만

test("N1: 서버가 user_id 를 준 로그인만 계정으로 믿고, 그 즉시 남의 보관분을 정리한다", async () => {
  const { guard, log } = setup({ fetches: [ok(A)] });
  assert.equal(guard.trusted(), null, "아직 서버에 묻기 전");
  await guard.refresh();
  assert.equal(guard.trusted(), A);
  assert.deepEqual(log, ["fetchMe", `purge:${A}`]);
});

test("N1: 로그인은 확인됐는데 user_id 가 없으면 '계정 확인 안 됨' — 번호가 null 이고 정리도 하지 않는다(fail-closed)", async () => {
  const { guard, log, shown } = setup({ fetches: [ok(null)] });
  await guard.refresh();
  assert.equal(guard.me()?.status, "ok", "로그인 화면 상태는 그대로 쓴다");
  assert.equal(guard.trusted(), null, "그러나 계정 번호는 없다 — 보관분은 숨고, 만든 결과는 보관하지 않는다");
  assert.deepEqual(log, ["fetchMe"]);
  assert.equal(shown.length, 1);
});

test("N1: 쿠키(browserAccount)가 어떤 번호를 말해도 계정 번호로 쓰지 않는다", async () => {
  const { guard } = setup({ fetches: [ok(null), ok(A)], browser: ["cookie-user", "cookie-user"] });
  await guard.refresh();
  assert.equal(guard.trusted(), null);
  await guard.refresh();
  assert.equal(guard.trusted(), A, "서버가 준 번호를 쓴다");
});

test("N1: 서버가 로그인을 확인하지 않으면(로그아웃·오류) 번호는 null — 앞사람 번호를 기억하고 있어도", async () => {
  const { guard } = setup({ fetches: [ok(A), OUT, ERR] });
  await guard.refresh();
  assert.equal(guard.trusted(), A);
  await guard.refresh();
  assert.equal(guard.trusted(), null);
  await guard.refresh();
  assert.equal(guard.trusted(), null);
});

// ------------------------------------------------------------------ 계정 바뀜

test("계정이 바뀌면 열려 있던 것을 버리고 저장소의 앞사람 흔적을 지운 뒤 새 계정의 남은 흔적을 정리한다", async () => {
  const { guard, log } = setup({ fetches: [ok(A), ok(B)] });
  await guard.refresh();
  log.length = 0;
  await guard.refresh();
  assert.deepEqual(log, ["fetchMe", "forget", "deleteAll", `purge:${B}`]);
  assert.equal(guard.trusted(), B);
});

test("같은 계정이 다시 확인되면 아무것도 버리지 않는다 — 로그인 만료됐다 다시 로그인한 본인은 보관분이 살아 있다", async () => {
  const { guard, log } = setup({ fetches: [ok(A), OUT, ok(A)] });
  await guard.refresh();
  await guard.refresh();
  await guard.refresh();
  assert.equal(count(log, "forget"), 0);
  assert.equal(count(log, "deleteAll"), 0);
  assert.equal(guard.trusted(), A);
});

test("로그인이 풀렸다가 다른 사람이 같은 탭에서 로그인하면 앞사람 것을 버린다", async () => {
  const { guard, log } = setup({ fetches: [ok(A), OUT, ok(B)] });
  await guard.refresh();
  await guard.refresh();
  await guard.refresh();
  assert.equal(count(log, "forget"), 1);
  assert.equal(count(log, "deleteAll"), 1);
});

test("계정 번호가 없는 로그인 응답(옛 서버)은 계정이 바뀐 것으로 보지도, 같은 계정으로 보지도 않는다", async () => {
  const { guard, log } = setup({ fetches: [ok(A), ok(null), ok(A)] });
  await guard.refresh();
  await guard.refresh();
  assert.equal(guard.trusted(), null);
  await guard.refresh();
  assert.equal(count(log, "forget"), 0);
  assert.equal(guard.trusted(), A);
});

// ------------------------------------------------------------------ N4 서버 상태와 화면 상태는 늘 같이

test("N4: 서버 상태를 알리면 컨트롤러가 아는 값과 화면에 보낸 값이 같다 — 401 분기(setMe)도 같은 길", async () => {
  const { guard, shown } = setup({ fetches: [ok(A)] });
  await guard.refresh();
  assert.equal(guard.me(), shown.at(-1));
  guard.setMe(OUT); // 문제 찾기·재시도·변환 시작에서 401 을 받았을 때
  assert.equal(guard.me(), OUT);
  assert.equal(shown.at(-1), OUT);
  assert.equal(guard.trusted(), null, "401 뒤에는 번호도 없다(변환 결과를 저장하지 않는다)");
});

test("N4: 쿠키 계정이 바뀐 듯하면 서버 응답이 오기 전에는 번호를 돌려주지 않는다 — 확인 안 된 번호를 믿지 않게", async () => {
  let release!: (state: State) => void;
  const pending = new Promise<State>((resolve) => (release = resolve));
  const { guard, log } = setup({ fetches: [ok(A), pending], browser: [B] });
  await guard.refresh();
  assert.equal(guard.trusted(), A);
  const checking = guard.visible();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(log.at(-1), "fetchMe", "쿠키에서 번호를 받지 않고 서버에 다시 묻는다");
  assert.equal(guard.trusted(), null, "응답 전에는 어느 번호도 믿지 않는다");
  release(ok(B));
  await checking;
  assert.equal(guard.trusted(), B);
  assert.equal(count(log, "forget"), 1);
});

test("N4: 쿠키 계정이 같으면 서버에 묻지 않는다", async () => {
  const { guard, log } = setup({ fetches: [ok(A)], browser: [A] });
  await guard.refresh();
  log.length = 0;
  await guard.visible();
  assert.deepEqual(log, []);
});

test("N4: 쿠키를 읽지 못하면(undefined) 아무것도 하지 않고, 쿠키에 로그인 정보가 없어졌으면(null) 화면을 비운다", async () => {
  const unreadable = setup({ fetches: [ok(A)], browser: [undefined] });
  await unreadable.guard.refresh();
  await unreadable.guard.visible();
  assert.equal(count(unreadable.log, "forget"), 0);

  const gone = setup({ fetches: [ok(A)], browser: [null] });
  await gone.guard.refresh();
  await gone.guard.visible();
  assert.equal(count(gone.log, "forget"), 1);
  assert.equal(gone.guard.me(), OUT);
  assert.equal(gone.guard.trusted(), null);
  assert.equal(count(gone.log, "deleteAll"), 0, "세션만 끝난 본인은 다시 로그인하면 이어 갈 수 있게 저장소는 지우지 않는다");
});

test("N4: 확인한 계정이 없으면(아직 로그인 전) 쿠키를 읽지도 않는다", async () => {
  const { guard, log } = setup({ browser: [A] });
  await guard.visible();
  assert.deepEqual(log, []);
});

test("N4: 남은 크레딧만 새로 받을 때(onlyOk)는 오류·로그아웃 응답으로 화면 상태를 바꾸지 않는다", async () => {
  const { guard, shown } = setup({ fetches: [ok(A), ERR, OUT] });
  await guard.refresh();
  const before = shown.length;
  await guard.refresh({ onlyOk: true });
  await guard.refresh({ onlyOk: true });
  assert.equal(shown.length, before);
  assert.equal(guard.trusted(), A);
});

// ------------------------------------------------------------------ N2 로그아웃 표시 동기화

test("N2: 로그아웃 신호를 받으면 표시를 읽어 둔다 — 같은 탭에서 다음 사람이 로그인해도 정상 작업을 비우지 않는다", async () => {
  const { guard, log, env } = setup({ fetches: [ok(A), ok(B)], stamp: null, browser: [B] });
  await guard.refresh();
  // 다른 탭의 로그아웃: 표시가 바뀌고 BroadcastChannel 로 신호가 온다(storage 이벤트를 안 거친다)
  env.stamp = "stamp-1";
  guard.loggedOut();
  assert.equal(count(log, "forget"), 1);
  // 같은 탭에서 다음 사람이 로그인했다
  await guard.refresh();
  log.length = 0;
  await guard.visible(); // 탭을 다녀왔다
  assert.equal(count(log, "forget"), 0, "옛 로그아웃을 또 본 것으로 정상 작업을 비운다");
});

test("N2: 신호를 못 받았어도 돌아왔을 때 표시가 바뀌었으면 화면을 비운다", async () => {
  const { guard, log, env } = setup({ fetches: [ok(A)], stamp: "old" });
  await guard.refresh();
  env.stamp = "new";
  await guard.visible();
  assert.equal(count(log, "forget"), 1);
  assert.equal(guard.me()?.status, "logged_out");
  // 그 뒤 같은 표시는 다시 비우지 않는다
  await guard.visible();
  assert.equal(count(log, "forget"), 1);
});

test("N2: 로그아웃 표시가 아직 한 번도 없으면(null) 비우지 않는다", async () => {
  const { guard, log } = setup({ fetches: [ok(A)], stamp: null });
  await guard.refresh();
  await guard.visible();
  assert.equal(count(log, "forget"), 0);
});

// ------------------------------------------------------------------ 겹친 비동기

test("묻는 사이에 로그아웃 신호가 지나가면 늦게 온 로그인 응답으로 화면을 되돌리지 않는다", async () => {
  let release!: (state: State) => void;
  const pending = new Promise<State>((resolve) => (release = resolve));
  const { guard, log } = setup({ fetches: [pending] });
  const asking = guard.refresh();
  guard.loggedOut();
  release(ok(A));
  await asking;
  assert.equal(guard.me(), OUT);
  assert.equal(guard.trusted(), null);
  assert.equal(count(log, `purge:${A}`), 0);
});

test("로그아웃 신호는 번호를 잊는다 — 다음에 다른 사람이 로그인해도 '바뀜'으로 또 지우지 않고 정리만", async () => {
  const { guard, log } = setup({ fetches: [ok(A), ok(B)] });
  await guard.refresh();
  guard.loggedOut();
  log.length = 0;
  await guard.refresh();
  assert.deepEqual(log, ["fetchMe", `purge:${B}`]);
});

// ------------------------------------------------------------------ N7 저장소를 못 읽으면

test("N7: 저장소를 못 읽어 남의 흔적을 모르면 통째로 비우고, 지웠으면 보관분을 다시 보여도 된다", async () => {
  const { guard, log } = setup({ fetches: [ok(A)], purge: ["unknown"], wipe: [true] });
  await guard.refresh();
  assert.deepEqual(log, ["fetchMe", `purge:${A}`, "wipeAll"]);
  assert.equal(guard.storageUnverified(), false);
});

test("N7: 통째로 비우기도 못 하면 이 화면에서는 보관분을 보이지 않는다 — 읽을 수 있게 된 뒤 다시 정리하면 풀린다", async () => {
  const { guard } = setup({ fetches: [ok(A), ok(A)], purge: ["unknown", "clean"], wipe: [false] });
  await guard.refresh();
  assert.equal(guard.storageUnverified(), true);
  await guard.refresh();
  assert.equal(guard.storageUnverified(), false);
});

test("N7: 정리가 필요 없던 계정 확인(clean·purged)은 '확인 안 됨' 표시를 세우지 않는다", async () => {
  for (const result of ["clean", "purged"] as const) {
    const { guard } = setup({ fetches: [ok(A)], purge: [result] });
    await guard.refresh();
    assert.equal(guard.storageUnverified(), false);
  }
});

// ------------------------------------------------------------------ 관문 3 통합 단계 — 탭 복귀·첫 확인 경합

const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

test("D-1: 탭 복귀 때 쿠키 계정이 바뀐 듯한데 서버가 계정을 확인해 주지 못하면(오류·로그아웃·번호 없음) 앞사람 화면을 버린다 — 저장소는 그대로", async () => {
  for (const [name, answer] of [["error", ERR], ["logged_out", OUT], ["번호 없는 로그인", ok(null)]] as const) {
    const { guard, log } = setup({ fetches: [ok(A), answer], browser: [B] });
    await guard.refresh();
    log.length = 0;
    await guard.visible();
    assert.equal(count(log, "forget"), 1, `${name}: 앞사람의 시험지·결과를 화면·메모리에서 버린다`);
    assert.equal(count(log, "deleteAll"), 0, `${name}: 저장소는 지우지 않는다(지우는 길은 로그아웃·계정 확인 뿐)`);
    assert.equal(count(log, "wipeAll"), 0, name);
    assert.equal(guard.trusted(), null, `${name}: 계정 번호를 믿지 않는다`);
    assert.equal(guard.me(), answer, `${name}: 화면 상태는 서버 답 그대로`);
    // 버린 뒤에는 다시 탭을 다녀와도 같은 일을 또 하지 않는다
    log.length = 0;
    await guard.visible();
    assert.deepEqual(log, [], `${name}: 같은 일을 또 하지 않는다`);
  }
});

test("D-1: 서버가 다른 계정을 확인해 주면 한 번만 버리고 새 계정으로 — 새 번호의 정리까지(기존 동작)", async () => {
  const { guard, log } = setup({ fetches: [ok(A), ok(C)], browser: [B] });
  await guard.refresh();
  log.length = 0;
  await guard.visible();
  assert.deepEqual(log, ["fetchMe", "forget", "deleteAll", `purge:${C}`]);
  assert.equal(guard.trusted(), C);
});

test("D-1: 쿠키 번호가 달라 보여도 서버가 같은 계정이라고 하면 아무것도 버리지 않는다", async () => {
  const { guard, log } = setup({ fetches: [ok(A), ok(A)], browser: [B] });
  await guard.refresh();
  log.length = 0;
  await guard.visible();
  assert.equal(count(log, "forget"), 0);
  assert.equal(guard.trusted(), A);
});

test("D-1: 서버 확인이 끝나기 전에 로그아웃 신호가 오면 그 판단을 따른다 — 확인 결과로 또 버리거나 되살리지 않는다", async () => {
  let release!: (state: State) => void;
  const pending = new Promise<State>((resolve) => (release = resolve));
  const { guard, log } = setup({ fetches: [ok(A), pending], browser: [B] });
  await guard.refresh();
  const checking = guard.visible();
  await new Promise((resolve) => setImmediate(resolve));
  guard.loggedOut();
  log.length = 0;
  release(ok(C));
  await checking;
  assert.deepEqual(log, [], "이미 버렸다 — 늦게 온 답으로 아무것도 하지 않는다");
  assert.equal(guard.me(), OUT);
  assert.equal(guard.trusted(), null);
});

test("탭 복귀 확인 중에 또 탭 복귀가 일어나도 서버에는 한 번만 묻고, 끝날 때까지 어느 번호도 믿지 않는다", async () => {
  let release!: (state: State) => void;
  const pending = new Promise<State>((resolve) => (release = resolve));
  const { guard, log } = setup({ fetches: [ok(A), pending], browser: [B, B] });
  await guard.refresh();
  log.length = 0;
  const first = guard.visible();
  await new Promise((resolve) => setImmediate(resolve));
  const second = guard.visible();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(count(log, "fetchMe"), 1, "겹친 복귀는 같은 확인을 기다린다");
  assert.equal(guard.trusted(), null);
  release(ok(B));
  await Promise.all([first, second]);
  assert.equal(guard.trusted(), B);
  assert.equal(count(log, "forget"), 1);
  assert.equal(count(log, "fetchMe"), 1);
  // 끝난 뒤 다시 탭을 다녀오면 새로 확인할 수 있다(쿠키가 또 바뀌었다면)
  const { guard: again, log: againLog } = setup({ fetches: [ok(A), ok(B), ok(C)], browser: [B, C] });
  await again.refresh();
  await again.visible();
  await again.visible();
  assert.equal(count(againLog, "fetchMe"), 3);
  assert.equal(again.trusted(), C);
});

test("D-5: 쿠키 계정과 서버 계정은 대소문자만 달라도 같은 계정이다 — 서버에 다시 묻지도 버리지도 않는다", async () => {
  const { guard, log } = setup({ fetches: [ok(A)], browser: [A.toUpperCase()] });
  await guard.refresh();
  log.length = 0;
  await guard.visible();
  assert.deepEqual(log, []);
  assert.equal(guard.trusted(), A);
});

test("D-2: 묻는 사이에 로그아웃 신호가 지나가면 늦게 온 옛 답이 아니라 로그아웃 상태를 돌려준다 — 부팅이 옛 상태로 분기하지 않게", async () => {
  let release!: (state: State) => void;
  const pending = new Promise<State>((resolve) => (release = resolve));
  const { guard, shown } = setup({ fetches: [pending] });
  const asking = guard.refresh();
  guard.loggedOut();
  const shownBefore = shown.length;
  release(ok(A));
  const returned = await asking;
  assert.equal(returned, OUT, "호출한 쪽(부팅)이 받는 값도 로그아웃 상태여야 한다 — 옛 답으로 '무료를 다 썼어요' 같은 화면이 나뉘지 않게");
  assert.equal(shown.length, shownBefore, "화면 상태를 다시 바꾸지도 않는다");
});

test("D-2: 묻는 사이에 계정이 바뀌어 버려졌으면 가장 나중에 적용된 상태를 돌려준다", async () => {
  let releaseOld!: (state: State) => void;
  const old = new Promise<State>((resolve) => (releaseOld = resolve));
  const { guard } = setup({ fetches: [ok(A), old, ok(B)] });
  await guard.refresh();
  const slow = guard.refresh(); // 느리게 묻는 중
  await guard.refresh(); // 그 사이 다른 계정이 확인됐다 → 버림
  assert.equal(guard.trusted(), B);
  releaseOld(ok(A));
  const returned = await slow;
  assert.equal(returned.status === "ok" && returned.me.user_id, B, "옛 계정의 답이 아니라 지금 계정의 상태");
});

test("로그아웃 신호가 BroadcastChannel·storage·window 세 길로 겹쳐 와도 무해하다 — 끝 상태는 같고, 그 뒤 로그인은 정상", async () => {
  const { guard, log, shown } = setup({ fetches: [ok(A), ok(B)] });
  await guard.refresh();
  guard.loggedOut();
  guard.loggedOut();
  guard.loggedOut();
  assert.equal(guard.me(), OUT);
  assert.equal(guard.trusted(), null);
  assert.equal(shown.at(-1), OUT);
  assert.equal(count(log, "deleteAll"), 0, "신호는 화면·메모리만 버린다(저장소는 로그아웃 경로가 이미 지웠다)");
  log.length = 0;
  await guard.refresh();
  assert.deepEqual(log, ["fetchMe", `purge:${B}`], "앞 신호들이 '계정 바뀜'으로 번지지 않는다");
  assert.equal(guard.trusted(), B);
});

// ------------------------------------------------------------------ /me 응답 순서(같은 epoch 안에서 먼저 보낸 답이 늦게 오는 경우)

const okTagged = (id: string, tag: string): State => ({ status: "ok", me: { user_id: id }, tag });

test("순서: 먼저 보낸 /me 의 답이 늦게 와도 나중에 보낸 /me 의 새 답을 덮지 않는다 — 화면 상태·돌려주는 값 모두 새 답", async () => {
  let releaseOld!: (state: State) => void;
  const old = new Promise<State>((resolve) => (releaseOld = resolve));
  const { guard, shown, log } = setup({ fetches: [old, okTagged(A, "new")] });
  const first = guard.refresh(); // 먼저 보냄(느리다)
  const second = guard.refresh(); // 나중에 보냄(먼저 온다)
  const newer = await second;
  assert.equal((newer as State).tag, "new");
  assert.equal((guard.me() as State).tag, "new");
  releaseOld(okTagged(A, "old")); // 옛 답이 뒤늦게 도착
  const returned = await first;
  assert.equal((guard.me() as State).tag, "new", "옛 답이 새 답을 덮으면 안 된다");
  assert.equal((shown.at(-1) as State).tag, "new", "화면 상태도 새 답");
  assert.equal((returned as State).tag, "new", "옛 호출이 받는 값도 지금 상태(새 답)");
  assert.equal(count(log, `purge:${A}`), 1, "버려진 옛 답으로는 정리를 또 하지 않는다");
});

test("순서: 먼저 보낸 답이 먼저 오면 둘 다 차례로 적용되고 끝 상태는 나중에 보낸 답", async () => {
  let releaseOld!: (state: State) => void;
  let releaseNew!: (state: State) => void;
  const old = new Promise<State>((resolve) => (releaseOld = resolve));
  const fresh = new Promise<State>((resolve) => (releaseNew = resolve));
  const { guard, shown } = setup({ fetches: [old, fresh] });
  const first = guard.refresh();
  const second = guard.refresh();
  releaseOld(okTagged(A, "old"));
  await first;
  assert.equal((guard.me() as State).tag, "old", "아직 새 답이 안 왔으니 옛 답이 현재 상태");
  releaseNew(okTagged(A, "new"));
  await second;
  assert.equal((guard.me() as State).tag, "new");
  assert.deepEqual(shown.map((s) => (s as State).tag), ["old", "new"]);
});

test("순서: 화면이 직접 안 상태(setMe — 예: start 가 401)보다 먼저 보낸 /me 의 답은 뒤늦게 와도 그 상태를 되돌리지 않는다", async () => {
  let release!: (state: State) => void;
  const pending = new Promise<State>((resolve) => (release = resolve));
  const { guard, shown } = setup({ fetches: [pending] });
  const asking = guard.refresh();
  guard.setMe(OUT); // 그 사이 화면이 로그아웃을 직접 알았다
  release(ok(A)); // 로그아웃 전에 보낸 요청의 답
  const returned = await asking;
  assert.equal(guard.me(), OUT, "더 나중에 안 사실(로그아웃)이 이긴다");
  assert.equal(guard.trusted(), null);
  assert.equal(shown.at(-1), OUT);
  assert.equal(returned, OUT, "호출한 쪽도 지금 상태를 받는다");
});

test("순서: setMe 뒤에 새로 보낸 /me 는 정상으로 적용된다", async () => {
  const { guard } = setup({ fetches: [ok(A)] });
  guard.setMe(OUT);
  const state = await guard.refresh();
  assert.equal(guard.trusted(), A);
  assert.equal(state.status, "ok");
});

test("순서: 화면이 직접 안 상태(setMe)보다 먼저 보낸 /me 라도 서버가 다른 계정을 확인해 주면 버리지 않는다 — 계정 바뀜 처리가 돈다", async () => {
  let release!: (state: State) => void;
  const pending = new Promise<State>((resolve) => (release = resolve));
  const { guard, log } = setup({ fetches: [ok(A), pending] });
  await guard.refresh(); // A 가 확인됐다
  const asking = guard.refresh(); // 먼저 보냄(느리다)
  guard.setMe(OUT); // 그 사이 화면이 직접 안 사실(start 401 등) — 순번은 더 나중
  const before = log.length;
  release(ok(B)); // 서버는 B 로 로그인돼 있다고 확인해 준다
  await asking;
  assert.equal(guard.trusted(), B, "서버가 확인한 다른 계정은 순서와 상관없이 받아들인다");
  assert.deepEqual(log.slice(before), ["forget", "deleteAll", `purge:${B}`]);
});

test("순서: 같은 계정을 확인하는 옛 답은 setMe 뒤에 와도 여전히 버린다(대조)", async () => {
  let release!: (state: State) => void;
  const pending = new Promise<State>((resolve) => (release = resolve));
  const { guard, log, shown } = setup({ fetches: [ok(A), pending] });
  await guard.refresh();
  const asking = guard.refresh();
  guard.setMe(OUT);
  const before = log.length;
  release(ok(A));
  await asking;
  assert.equal(guard.me(), OUT);
  assert.equal(shown.at(-1), OUT);
  assert.equal(guard.trusted(), null);
  assert.deepEqual(log.slice(before), [], "버려진 답으로는 정리도 하지 않는다");
});

test("순서: 더 나중에 보낸 /me 가 이미 적용됐으면 먼저 보낸 다른 계정의 답은 뒤늦게 와도 되돌리지 않는다", async () => {
  let releaseOld!: (state: State) => void;
  const old = new Promise<State>((resolve) => (releaseOld = resolve));
  const { guard, log } = setup({ fetches: [ok(A), old, okTagged(A, "newer")] });
  await guard.refresh();
  const first = guard.refresh(); // 먼저 보냄(느리다)
  const second = guard.refresh(); // 나중에 보냄 — A
  await second;
  const before = log.length;
  releaseOld(ok(B)); // 먼저 보낸 요청의 답이 뒤늦게 B 로 도착
  await first;
  assert.equal(guard.trusted(), A, "가장 나중에 보낸 서버 답이 이긴다");
  assert.equal((guard.me() as State).tag, "newer");
  assert.deepEqual(log.slice(before), [], "옛 답으로는 버리기·정리를 하지 않는다");
});

test("adjustMe: 받은 그 상태가 아직 현재일 때만 바꾸고, 순번을 올리지 않아 이미 보낸 /me 의 답이 그 위에 정상 적용된다", async () => {
  let release!: (state: State) => void;
  const pending = new Promise<State>((resolve) => (release = resolve));
  const { guard, shown } = setup({ fetches: [okTagged(A, "first"), pending] });
  const first = await guard.refresh();
  const asking = guard.refresh(); // 이미 보낸 /me
  const adjusted = okTagged(A, "adjusted");
  assert.equal(guard.adjustMe(first, adjusted), true);
  assert.equal(guard.me(), adjusted);
  assert.equal(shown.at(-1), adjusted, "화면에도 알린다");
  release(okTagged(A, "answer")); // 보낸 /me 의 답 — adjustMe 가 순번을 올렸다면 여기서 버려진다
  await asking;
  assert.equal((guard.me() as State).tag, "answer");
  // 현재 상태가 아니면 바꾸지 않는다
  const stale = okTagged(A, "stale");
  assert.equal(guard.adjustMe(first, stale), false);
  assert.equal((guard.me() as State).tag, "answer");
  assert.equal(shown.includes(stale), false);
});

test("순서: 마지막에 보낸 요청이 onlyOk 로 실패 답을 받아도(적용 안 됨) 앞서 온 정상 답은 지워지지 않는다", async () => {
  let releaseNewer!: (state: State) => void;
  const newer = new Promise<State>((resolve) => (releaseNewer = resolve));
  let releaseOlder!: (state: State) => void;
  const older = new Promise<State>((resolve) => (releaseOlder = resolve));
  const { guard } = setup({ fetches: [older, newer] });
  const first = guard.refresh();
  const second = guard.refresh({ onlyOk: true });
  releaseNewer(ERR); // 나중 요청: 오류 — onlyOk 라 적용 안 됨
  await second;
  assert.equal(guard.me(), null, "적용된 것이 없다");
  releaseOlder(okTagged(A, "old")); // 먼저 보낸 요청의 정상 답 — 아직 적용된 더 새로운 상태가 없으니 적용한다
  await first;
  assert.equal((guard.me() as State).tag, "old");
});
