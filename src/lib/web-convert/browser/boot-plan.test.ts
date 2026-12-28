// 변환 화면을 열 때 보관한 것을 다루는 계획(boot-plan.ts) — 앞사람 시험지·결과가 다음 사람에게 보이지 않게(N1·N7·N12).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  AGREE_AFTER_MS,
  BOX_WAIT_MS,
  checkBeforeReplace,
  createReplaceConsent,
  createShownResults,
  decideHandoff,
  DIRECT_UPLOAD_CHECKS_OTHER_TAB,
  findPast,
  findResultElsewhere,
  findResultLeft,
  boxWorkState,
  readingOnce,
  seenPastId,
  findResume,
  guardStart,
  isBoxBusy,
  isForeignHandoff,
  isOtherTabConverting,
  isStartBlocked,
  START_CHECKS_OTHER_TAB,
  keptAction,
  keptResultIsSafe,
  pastIsSafeInBox,
  planBoot,
  shouldCloseFinishedKept,
  waitForBoxToSettle,
  type BootDeps,
  type BootInput,
  type BootPlan,
  type Incoming,
  type ReplaceDeps,
  type ReplaceInput,
  type ResumeDeps,
} from "./boot-plan.ts";
import { answersKey, type AnswerEntry } from "../answers.ts";
import { openPastFlow, startFlow, type FlowDeps, type FlowState } from "./conversion-flow.ts";
import type { StartBody } from "./convert-api.ts";
import type { ApiReply } from "./run-conversion.ts";
import { sha256Hex } from "./fingerprint.ts";
import { clearWebConvertData } from "./idb.ts";
import {
  deleteJobs,
  deleteJobsIfLatest,
  holdJobLock,
  keepableJobLock,
  loadJobImages,
  isJobRunningElsewhere,
  loadLatestJob,
  peekLatestJob,
  PEEK_TIMEOUT_MS,
  readJob,
  removeJob,
  saveJob,
  updateJob,
  type JobImages,
  type StoredJob,
} from "./job-store.ts";
import { mayStoreUpload } from "../ownership.ts";
import { installFakeIdb } from "./fake-idb.ts";
import { purgeForeignStored } from "./shared-pc.ts";
import { createSession, deleteAllSessions, loadLatestSession, purgeExpiredSessions, updateSession, type StoredSession } from "./session-store.ts";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const job = (accountId: string | null | undefined, patch: Partial<StoredJob> = {}): StoredJob => ({
  id: "j1",
  accountId: accountId as string | null,
  createdAt: Date.now(),
  heartbeatAt: Date.now(),
  fileName: "x.pdf",
  conversionId: "c",
  items: [{ state: "ok", figureCount: 0, problem: { number: 1, elements: [{ type: "text", content: "문제" }] } }],
  finished: true,
  stop: null,
  settlement: null,
  fileBox: null,
  ...patch,
});
const session = (accountId: string | null | undefined, patch: Partial<StoredSession> = {}): StoredSession => ({
  id: "s1",
  createdAt: Date.now(),
  updatedAt: Date.now(),
  kind: "photos",
  name: "시험지",
  pageCount: 1,
  files: [{ key: "k", name: "a.png", type: "image/png", size: 1 }],
  accountId,
  ...patch,
});

function deps(options: { job?: StoredJob | null; session?: StoredSession | null; running?: boolean; uploadedHere?: boolean; interrupted?: boolean } = {}) {
  const calls: string[] = [];
  const d: BootDeps & ResumeDeps = {
    loadLatestJob: async () => (calls.push("loadLatestJob"), options.job ?? null),
    deleteJobs: async () => void calls.push("deleteJobs"),
    isJobRunningElsewhere: async () => (calls.push("isJobRunningElsewhere"), options.running ?? false),
    loadLatestSession: async () => (calls.push("loadLatestSession"), options.session ?? null),
    purgeExpiredSessions: async () => void calls.push("purgeExpiredSessions"),
    deleteAllSessions: async () => void calls.push("deleteAllSessions"),
    wasUploadedHere: () => options.uploadedHere ?? false,
    interrupted: () => options.interrupted ?? false,
  };
  return { d, calls };
}

const input = (patch: Partial<BootInput> = {}): BootInput => ({
  serverLoggedIn: true,
  account: A,
  disabled: false,
  kept: null,
  storageUnverified: false,
  interrupted: () => false,
  ...patch,
});

// ------------------------------------------------------------------ 메모리에 남겨 둔 변환

test("N1: 메모리에 남겨 둔 변환 — 주인이 같을 때만 다시 보여 주고, 주인이 없는 것은 어떤 경우에도 보여 주지 않는다", () => {
  assert.equal(keptAction(null, A), "none");
  assert.equal(keptAction({ owner: A }, A), "attach");
  assert.equal(keptAction({ owner: A }, B), "forget");
  assert.equal(keptAction({ owner: A }, null), "dispose");
  assert.equal(keptAction({ owner: null }, A), "forget", "주인 없는 결과 — 계정이 확인됐으니 남의 흔적");
  assert.equal(keptAction({ owner: null }, null), "dispose");
});

test("부팅: 다시 보여 줄 변환이 있으면 다른 것은 읽지도 않는다", async () => {
  const { d, calls } = deps({ job: job(A), session: session(A) });
  const plan = await planBoot(input({ kept: { owner: A } }), d);
  assert.deepEqual(plan, { kind: "attach-kept" });
  assert.deepEqual(calls, []);
});

test("부팅: 남겨 둔 변환이 남의 것·주인 없음이면 버리라고 한다(보관분 정리는 그대로 이어서)", async () => {
  const { d } = deps();
  assert.equal(((await planBoot(input({ kept: { owner: B } }), d)) as { kept: string }).kept, "forget");
  assert.equal(((await planBoot(input({ kept: { owner: null } }), d)) as { kept: string }).kept, "forget");
  assert.equal(((await planBoot(input({ kept: { owner: A }, account: null, serverLoggedIn: false }), d)) as { kept: string }).kept, "dispose");
});

// ------------------------------------------------------------------ 지난 변환 결과

test("N1: 주인 없는 결과는 보여 주지 않는다 — 계정이 확인됐으면 지운다(앞사람 결과가 다음 계정·비로그인에게 보이지 않게)", async () => {
  const withAccount = deps({ job: job(null) });
  assert.equal(await findPast(A, withAccount.d), null);
  assert.deepEqual(withAccount.calls, ["loadLatestJob", "deleteJobs"]);

  const undefinedOwner = deps({ job: job(undefined) });
  assert.equal(await findPast(A, undefinedOwner.d), null);
  assert.ok(undefinedOwner.calls.includes("deleteJobs"));

  const anonymous = deps({ job: job(null) });
  assert.equal(await findPast(null, anonymous.d), null);
  assert.deepEqual(anonymous.calls, ["loadLatestJob"], "계정을 모르면 지우지 않고 숨기기만");
});

test("지난 변환 결과: 주인이 같으면 보이고, 다른 계정이면 지우고, 계정을 모르면 숨긴다", async () => {
  const mine = deps({ job: job(A) });
  assert.equal((await findPast(A, mine.d))?.id, "j1");

  const other = deps({ job: job(B) });
  assert.equal(await findPast(A, other.d), null);
  assert.ok(other.calls.includes("deleteJobs"));

  const unknown = deps({ job: job(B) });
  assert.equal(await findPast(null, unknown.d), null);
  assert.equal(unknown.calls.includes("deleteJobs"), false);
});

test("지난 변환 결과: 받을 결과가 없거나 다른 탭에서 도는 중이면 카드를 보이지 않는다", async () => {
  assert.equal(await findPast(A, deps({ job: job(A, { items: [{ state: "failed", figureCount: 0 }] }) }).d), null);
  assert.equal(await findPast(A, deps({ job: job(A), running: true }).d), null);
  assert.equal(await findPast(A, deps({ job: null }).d), null);
});

// ------------------------------------------------------------------ 이어서 하기

test("이어서 하기: 로그인 전에 올린 것(주인 없음)은 보이고, 다른 계정이면 지우고, 계정을 모르는데 주인이 있으면 숨긴다", async () => {
  const anon = deps({ session: session(null) });
  assert.equal((await findResume(A, true, anon.d))?.session.id, "s1");
  assert.equal((await findResume(null, false, anon.d))?.session.id, "s1");

  const other = deps({ session: session(B) });
  assert.equal(await findResume(A, true, other.d), null);
  assert.ok(other.calls.includes("deleteAllSessions"));

  const hidden = deps({ session: session(A) });
  assert.equal(await findResume(null, false, hidden.d), null);
  assert.equal(hidden.calls.includes("deleteAllSessions"), false);
});

test("이어서 하기: 자동 이어 가기(continue)는 로그인 확인 + 가입하러 다녀오는 중 + 이 탭에서 올림, 세 가지 모두일 때만", async () => {
  const all = deps({ session: session(null, { pendingSignup: true }), uploadedHere: true });
  assert.equal((await findResume(A, true, all.d))?.mode, "continue");
  assert.equal((await findResume(A, true, deps({ session: session(null, { pendingSignup: true }), uploadedHere: false }).d))?.mode, "card");
  assert.equal((await findResume(A, true, deps({ session: session(null, { pendingSignup: false }), uploadedHere: true }).d))?.mode, "card");
  assert.equal((await findResume(null, false, deps({ session: session(null, { pendingSignup: true }), uploadedHere: true }).d))?.mode, "card");
});

test("이어서 하기: 읽는 사이에 파일을 올렸거나 로그아웃이 지나갔으면 건드리지 않는다(지우지도 않는다)", async () => {
  const { d, calls } = deps({ session: session(B), interrupted: true });
  assert.equal(await findResume(A, true, d), null);
  assert.equal(calls.includes("deleteAllSessions"), false);
});

// ------------------------------------------------------------------ 전체 계획

test("부팅: 꺼짐 안내에도 남아 있는 지난 결과는 받을 수 있게 같이 찾는다", async () => {
  const { d } = deps({ job: job(A), session: session(A) });
  const plan = await planBoot(input({ disabled: true }), d);
  assert.equal(plan.kind, "blocked");
  assert.equal(plan.kind === "blocked" && plan.code, "disabled");
  assert.equal(plan.kind === "blocked" && plan.past?.id, "j1");
});

test("부팅: 화면을 막는 것은 꺼짐 스위치뿐 — 계정 단위 막힘(웹 무료 소진 등)은 올리기 화면을 열어 둔다(12-15 2차 F2)", async () => {
  // 계정 상태는 부팅 계획의 입력이 아니다 — 지난 결과 카드·이어서 하기가 있는 올리기 화면이 그대로 열린다
  const { d } = deps({ job: job(A), session: session(A, { pendingSignup: true }), uploadedHere: true });
  const plan = await planBoot(input(), d);
  assert.equal(plan.kind, "ready");
  assert.equal(plan.kind === "ready" && plan.past?.id, "j1");
  assert.equal(plan.kind === "ready" && plan.resume?.mode, "continue");
  assert.equal("freeExhausted" in input(), false, "무료 소진을 부팅 입력으로 받지 않는다");
  // 꺼짐 스위치는 여전히 막는다
  const off = await planBoot(input({ disabled: true }), deps({ job: job(A) }).d);
  assert.equal(off.kind === "blocked" && off.code, "disabled");
});

test("부팅: 평소에는 지난 결과와 이어서 할 시험지를 함께 찾는다", async () => {
  const { d } = deps({ job: job(A), session: session(A, { pendingSignup: true }), uploadedHere: true });
  const plan = await planBoot(input(), d);
  assert.equal(plan.kind, "ready");
  assert.equal(plan.kind === "ready" && plan.past?.id, "j1");
  assert.equal(plan.kind === "ready" && plan.resume?.mode, "continue");
});

test("N7: 저장소를 읽지 못해 남의 흔적을 가려내지 못했으면 지난 결과도 이어서 하기도 보이지 않는다(저장소를 읽지도 않는다)", async () => {
  for (const patch of [{}, { disabled: true }]) {
    const { d, calls } = deps({ job: job(A), session: session(A) });
    const plan = await planBoot(input({ storageUnverified: true, ...patch }), d);
    assert.deepEqual(calls, [], JSON.stringify(patch));
    assert.equal(plan.kind === "attach-kept" ? null : plan.past, null);
    if (plan.kind === "ready") assert.equal(plan.resume, null);
  }
});

test("N7: 저장소를 읽지 못해도 메모리에 남긴 변환은 주인이 맞으면 다시 보여 준다", async () => {
  const plan = await planBoot(input({ storageUnverified: true, kept: { owner: A } }), deps().d);
  assert.deepEqual(plan, { kind: "attach-kept" });
});

// ------------------------------------------------------------------ 기한 지난 시험지 정리(C2, 법무 검수 12-15)

// (통합 12-15: F2로 '무료 소진'은 부팅 입력이 아니게 됐다 — 소진 계정도 '평소' 경로를 탄다. 그래서 C2 시험은 꺼짐·평소 두 경로로 본다)
test("C2: 꺼짐·평소 두 경로 모두 부팅 때 가장 먼저 기한 지난 시험지를 정리한다", async () => {
  for (const [name, patch] of [
    ["꺼짐", { disabled: true }],
    ["평소", {}],
  ] as const) {
    const { d, calls } = deps({ job: job(A), session: session(A) });
    await planBoot(input(patch), d);
    assert.equal(calls[0], "purgeExpiredSessions", `${name}: 다른 읽기보다 먼저 정리해야 한다 — ${calls.join(",")}`);
  }
});

test("C2: 이미 파일을 올렸거나 읽는 중이어도(ready) 정리는 가장 먼저 한다", async () => {
  const { d, calls } = deps();
  const plan = await planBoot(input({ interrupted: () => true }), d);
  assert.equal(plan.kind, "ready");
  assert.equal(calls[0], "purgeExpiredSessions");
});

test("C2: 저장소를 읽지 못했을 때(storageUnverified)는 정리도 하지 않는다 — 저장소를 건드리지 않는 규칙 그대로", async () => {
  for (const patch of [{}, { disabled: true }]) {
    const { d, calls } = deps({ job: job(A), session: session(A) });
    await planBoot(input({ storageUnverified: true, ...patch }), d);
    assert.equal(calls.includes("purgeExpiredSessions"), false, JSON.stringify(patch));
  }
});

test("C2: 실제 저장소(가짜 IndexedDB)에서 — 꺼짐 안내·평소 부팅 모두 1시간 지난 시험지가 기기에서 사라진다", async () => {
  const realDeps = { loadLatestJob, deleteJobs, isJobRunningElsewhere, loadLatestSession, purgeExpiredSessions, deleteAllSessions, wasUploadedHere: () => false };
  for (const patch of [{ disabled: true }, {}]) {
    const idb = installFakeIdb();
    try {
      const file = new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" });
      const saved = await createSession({ id: "old", kind: "photos", name: "사진 1장", pageCount: 1, accountId: null }, [file], { store: true });
      // 로그인 전에 올린 지 2시간 — 1시간 보관이 지났다
      await updateSession({ ...saved, createdAt: Date.now() - 2 * 60 * 60 * 1000 });
      assert.equal(idb.count("sessions"), 1, "준비: 시험지가 저장소에 있다");
      await planBoot(input({ account: null, serverLoggedIn: false, ...patch }), realDeps);
      assert.equal(idb.count("sessions"), 0, `${JSON.stringify(patch)}: 기한 지난 시험지 기록이 남았다`);
      assert.equal(idb.count("blobs"), 0, `${JSON.stringify(patch)}: 기한 지난 시험지 파일이 남았다`);
    } finally {
      idb.uninstall();
    }
  }
});

// ------------------------------------------------------------------ 홈에서 파일을 들고 온 사람(docs/HOME_UPLOAD_SPEC_2026-12-27.md §4)

const mc =(text: string): AnswerEntry => ({ kind: "mc", text });
const ready = (patch: Partial<Extract<BootPlan, { kind: "ready" }>> = {}): BootPlan => ({ kind: "ready", past: null, resume: null, kept: null, ...patch });
const blocked = (past: StoredJob | null = null): BootPlan => ({ kind: "blocked", code: "disabled", past, kept: null });
const attach: BootPlan = { kind: "attach-kept" };
const boxed = (patch: Partial<NonNullable<StoredJob["fileBox"]>> = {}, jobPatch: Partial<StoredJob> = {}) =>
  job(A, { fileBox: { id: "f1", expiresAt: "2027-02-01T00:00:00Z", ...patch }, ...jobPatch });

test("파일함에 온전히 있는 결과: 보관됐고 정답이 그대로면 안전, 보관 안 됨·보관 뒤 정답을 고침은 안전하지 않다", () => {
  assert.equal(pastIsSafeInBox(job(A)), false, "보관된 적 없음");
  assert.equal(pastIsSafeInBox(boxed()), true, "보관됨 + 정답 기능 전 기록(열쇠 없음) + 정답 없음");
  const answers = [mc("3")];
  const key = answersKey(answers);
  assert.equal(pastIsSafeInBox(boxed({ answersKey: key }, { answers })), true, "보관할 때의 정답 그대로");
  assert.equal(pastIsSafeInBox(boxed({ answersKey: answersKey([null]) }, { answers })), false, "보관 뒤 정답을 고침 — 보관본은 고치기 전 모습");
  assert.equal(pastIsSafeInBox(boxed({}, { answers })), false, "열쇠 없는 옛 보관본(정답 없는 파일)인데 지금은 정답이 있다");
});

test("파일함 열쇠가 깨진 정답 기록과도 어긋나지 않는다 — 저장소에서 읽은 값은 믿지 않고 모양을 맞춰 비교한다", () => {
  const broken = [{ kind: "nope", text: 3 }, null] as unknown as StoredJob["answers"];
  const two = [{ ...job(A).items[0] }, { ...job(A).items[0] }];
  assert.equal(pastIsSafeInBox(boxed({ answersKey: answersKey([null, null]) }, { items: two, answers: broken })), true);
});

test("온 것이 없으면 아무것도 바꾸지 않는다(어느 부팅 결과에서도)", () => {
  for (const plan of [attach, blocked(), ready(), ready({ past: job(A) })]) assert.deepEqual(decideHandoff(plan, null), { kind: "none" });
});

test("도는 변환(또는 닫지 못한 결과)이 있으면 그 화면 그대로 — 파일이 왔을 때만 안내, 만료는 알리지 않는다", () => {
  assert.deepEqual(decideHandoff(attach, "files"), { kind: "attach-kept", note: true });
  assert.deepEqual(decideHandoff(attach, "expired"), { kind: "attach-kept", note: false });
});

test("웹 변환이 꺼져 있으면 닫힘 안내가 최종 화면 — 온 파일도 만료도 쓰지 않는다", () => {
  for (const incoming of ["files", "expired"] as const) assert.deepEqual(decideHandoff(blocked(job(A)), incoming), { kind: "blocked" });
});

test("올리기 화면: 지난 결과가 파일함에 온전히 있거나 지난 결과가 없으면 바로 연다", () => {
  assert.deepEqual(decideHandoff(ready(), "files"), { kind: "open" });
  assert.deepEqual(decideHandoff(ready({ past: boxed() }), "files"), { kind: "open" });
  assert.deepEqual(decideHandoff(ready({ resume: { session: session(A), mode: "continue" } }), "files"), { kind: "open" }, "이어서 하기 자동 실행 대상이어도 새 파일이 대신한다");
});

test("올리기 화면: 지난 결과가 파일함에 없으면(보관 안 됨) 바로 열지 않고 [새 시험지 열기]를 기다린다 — 사용자가 못 본 채 결과가 지워지지 않게", () => {
  assert.deepEqual(decideHandoff(ready({ past: job(A) }), "files"), { kind: "confirm" });
  const stale = boxed({ answersKey: answersKey([null]) }, { answers: [mc("2")] });
  assert.deepEqual(decideHandoff(ready({ past: stale }), "files"), { kind: "confirm" }, "보관 뒤 정답을 고침");
});

test("2분이 지나 만료된 것: 올리기 화면이면 만료 안내(요금제 이동·자동 이어 하기 건너뜀), 그 밖의 화면은 기존 그대로", () => {
  assert.deepEqual(decideHandoff(ready(), "expired"), { kind: "expired" });
  assert.deepEqual(decideHandoff(ready({ past: job(A) }), "expired"), { kind: "expired" }, "지난 결과는 카드로 그대로(지우지 않는다)");
  assert.deepEqual(decideHandoff(attach, "expired"), { kind: "attach-kept", note: false });
  assert.deepEqual(decideHandoff(blocked(), "expired"), { kind: "blocked" });
});

test("끝난 결과를 먼저 닫는 경우: 파일이 왔고, 내 것이며, 끝난 결과(done)일 때만 — 도는 중·남의 것·만료·직접 열기는 닫지 않는다", () => {
  const base = { incoming: "files" as Incoming, kept: { owner: A }, account: A, step: "done" as string | null };
  assert.equal(shouldCloseFinishedKept(base), true);
  for (const step of ["preparing", "starting", "converting", "stopped"]) assert.equal(shouldCloseFinishedKept({ ...base, step }), false, step);
  assert.equal(shouldCloseFinishedKept({ ...base, incoming: "expired" }), false, "만료는 끝난 결과를 그대로 둔다");
  assert.equal(shouldCloseFinishedKept({ ...base, incoming: null }), false, "직접 연 사람은 지금 코드 그대로");
  assert.equal(shouldCloseFinishedKept({ ...base, kept: { owner: B } }), false, "남의 것은 planBoot 가 버린다");
  assert.equal(shouldCloseFinishedKept({ ...base, kept: { owner: null } }), false, "주인 없는 것도 planBoot 가 버린다");
  assert.equal(shouldCloseFinishedKept({ ...base, account: null }), false, "계정을 모르면 닫지 않는다");
  assert.equal(shouldCloseFinishedKept({ ...base, kept: null }), false);
  assert.equal(shouldCloseFinishedKept({ ...base, step: null }), false);
});

test("파일함 보관이 도는 중(saving·choosing)이면 끝나기를 기다린다 — 끊지 않고, 끝나는 즉시 이어 간다", async () => {
  assert.equal(isBoxBusy("saving"), true);
  assert.equal(isBoxBusy("choosing"), true);
  for (const status of ["idle", "saved", "disabled", "ask", "failed", "rejected"]) assert.equal(isBoxBusy(status), false, status);
  // 12-28 단위 B: 휴대폰에서 같은 줄의 파일을 갈아 끼우는 중(box 는 saved 그대로)도 기다린다
  assert.equal(isBoxBusy(boxWorkState({ box: { status: "saved" }, boxSync: "syncing" })), true);
  for (const boxSync of ["idle", "failed", "shared"]) assert.equal(isBoxBusy(boxWorkState({ box: { status: "saved" }, boxSync })), false, boxSync);
  assert.equal(boxWorkState({ box: { status: "saving" }, boxSync: "idle" }), "saving");

  let clock = 0;
  const slept: number[] = [];
  let status = "saving";
  const done = await waitForBoxToSettle(() => status, {
    now: () => clock,
    sleep: async (ms) => {
      slept.push(ms);
      clock += ms;
      if (clock >= 300) status = "saved";
    },
  });
  assert.equal(done, true);
  assert.deepEqual(slept, [100, 100, 100]);
});

test("파일함 보관이 10초가 지나도 안 끝나면 포기한다(false) — 그때는 결과를 닫지 않는다", async () => {
  let clock = 0;
  const done = await waitForBoxToSettle(() => "saving", { now: () => clock, sleep: async (ms) => void (clock += ms) });
  assert.equal(done, false);
  assert.equal(BOX_WAIT_MS, 10_000);
  assert.ok(clock >= 10_000 && clock < 10_200, `대기 시간 ${clock}ms`);
});

test("보관이 안 도는 상태는 기다리지 않고, idle·failed 에서 새 보관을 시작시키지도 않는다(상태만 읽는다)", async () => {
  let reads = 0;
  for (const status of ["idle", "failed", "saved", "ask", "disabled"]) {
    const done = await waitForBoxToSettle(() => (reads++, status), {
      now: () => 0,
      sleep: async () => assert.fail("기다리면 안 된다"),
    });
    assert.equal(done, true, status);
  }
  assert.equal(reads, 5, "상태를 한 번씩만 읽었다");
});

// ------------------------------------------------------------------ 저장 직전 확인(§4-2b) — 새 시험지 저장은 보관한 것을 모두 비운다

const latest = (found: StoredJob | null, running = false): { d: ReplaceDeps; calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    d: {
      peekLatestJob: async () => (calls.push("peek"), { ok: true, job: found }),
      isJobRunningElsewhere: async () => (calls.push("running?"), running),
    },
  };
};
const fromHome = (patch: Partial<ReplaceInput> = {}): ReplaceInput => ({ from: "home", account: A, ...patch });
const fromDirect = (patch: Partial<ReplaceInput> = {}): ReplaceInput => ({ from: "direct", account: A, ...patch });

test("저장 직전: 보관함을 못 읽었거나 확인이 실패하면 비우지 않는다(memory-only) — '기록 없음'과 다르다", async () => {
  for (const input of [fromHome(), fromDirect()]) {
    assert.deepEqual(await checkBeforeReplace(input, { peekLatestJob: async () => ({ ok: false }), isJobRunningElsewhere: async () => false }), { kind: "memory-only" });
    assert.deepEqual(await checkBeforeReplace(input, { peekLatestJob: async () => Promise.reject(new Error("x")), isJobRunningElsewhere: async () => false }), { kind: "memory-only" });
    const unfinished = job(A, { finished: false });
    assert.deepEqual(await checkBeforeReplace(input, { peekLatestJob: async () => ({ ok: true, job: unfinished }), isJobRunningElsewhere: async () => Promise.reject(new Error("x")) }), { kind: "memory-only" });
    const none = latest(null);
    assert.deepEqual(await checkBeforeReplace(input, none.d), { kind: "save" });
    assert.deepEqual(none.calls, ["peek"]);
  }
});

test("저장 직전: 다른 탭에서 도는 중이면 누구의 것이든, 성공한 문제가 0개여도 열지 않는다 — 홈에서 온 파일도 직접 올리기도", async () => {
  const running = [
    job(A, { finished: false }),
    job(A, { finished: false, items: [{ state: "waiting", figureCount: 0 }] }),
    job(B, { finished: false }),
    job(null, { finished: false }),
  ];
  for (const found of running) {
    assert.deepEqual(await checkBeforeReplace(fromHome(), latest(found, true).d), { kind: "busy" });
    assert.deepEqual(await checkBeforeReplace(fromDirect(), latest(found, true).d), { kind: "busy" });
    assert.deepEqual(await checkBeforeReplace(fromHome({ agreedPastId: found.id }), latest(found, true).d), { kind: "busy" }, "동의한 결과여도 도는 중이면 막는다");
  }
});

test("저장 직전: 직접 올리기의 다른 탭 확인은 DIRECT_UPLOAD_CHECKS_OTHER_TAB 하나로 켜고 끈다 — 지금은 켜져 있고, 꺼도 홈 경로는 그대로 막는다", async () => {
  assert.equal(DIRECT_UPLOAD_CHECKS_OTHER_TAB, true);
  const off = latest(job(A, { finished: false }), true);
  assert.deepEqual(await checkBeforeReplace(fromDirect({ directChecksOtherTab: false }), off.d), { kind: "save" });
  assert.deepEqual(off.calls, ["peek"], "끄면 도는지 묻지도 않는다");
  assert.deepEqual(await checkBeforeReplace(fromHome({ directChecksOtherTab: false }), latest(job(A, { finished: false }), true).d), { kind: "busy" });
});

// 2026-12-27 S1: 예전에는 직접 올리기가 '카드를 본 뒤에 올린다'고 보고 지난 결과를 묻지 않고 지웠다. 다른 창이 그 사이 끝낸 결과는 이 화면에
// 카드로 뜬 적이 없어 말없이 지워졌다 — 이제 직접 올리기도 보여 준 적 없는 결과에는 묻는다.
test("저장 직전: 파일함에 온전히 없는 지난 결과가 있으면 홈에서 온 파일도 직접 올리기도 묻는다 — 동의한 그 결과는 다시 안 묻는다", async () => {
  const unsafe = job(A);
  for (const make of [fromHome, fromDirect]) {
    assert.deepEqual(await checkBeforeReplace(make(), latest(unsafe).d), { kind: "confirm", past: unsafe }, make().from);
    assert.deepEqual(await checkBeforeReplace(make({ agreedPastId: "j1" }), latest(unsafe).d), { kind: "save" }, "[새 시험지 열기]로 동의한 결과");
    const newer = job(A, { id: "j2" });
    assert.deepEqual(await checkBeforeReplace(make({ agreedPastId: "j1" }), latest(newer).d), { kind: "confirm", past: newer }, "그 사이 다른 작업으로 바뀌었다");
    // 지난 결과 카드에 보이지 않을 것(남의 것·주인 없는 것·받을 결과 없음·파일함에 온전히 있음)은 묻지 않는다
    assert.deepEqual(await checkBeforeReplace(make(), latest(job(B)).d), { kind: "save" }, "확인된 다른 계정의 것");
    assert.deepEqual(await checkBeforeReplace(make(), latest(job(null)).d), { kind: "save" }, "주인 없는 결과");
    assert.deepEqual(await checkBeforeReplace(make({ account: null }), latest(job(null)).d), { kind: "save" }, "주인 없는 결과 — 계정도 모름");
    assert.deepEqual(await checkBeforeReplace(make(), latest(job(A, { items: [{ state: "failed", figureCount: 0 }] })).d), { kind: "save" }, "성공 0개");
    assert.deepEqual(await checkBeforeReplace(make(), latest(job(A, { fileBox: { id: "f", expiresAt: "2027-02-01T00:00:00Z" } })).d), { kind: "save" }, "파일함에 온전히");
  }
});

test("저장 직전 S1: 직접 올리기는 파일을 고를 때 카드로 보고 있었거나 이 화면이 결과 화면으로 보여 준 결과면 묻지 않는다 — 작업 번호가 같을 때만. 홈에서 온 파일은 그대로 묻는다", async () => {
  const unsafe = job(A);
  const shown = new Set(["j1"]);
  assert.deepEqual(await checkBeforeReplace(fromDirect({ seenPastId: "j1" }), latest(unsafe).d), { kind: "save" }, "보고 있던 결과");
  assert.deepEqual(await checkBeforeReplace(fromDirect({ seenPastId: "j0" }), latest(unsafe).d), { kind: "confirm", past: unsafe }, "본 것은 다른 작업");
  assert.deepEqual(await checkBeforeReplace(fromDirect({ shown }), latest(unsafe).d), { kind: "save" }, "결과 화면을 본 결과(카드가 아직 안 그려졌어도)");
  assert.deepEqual(await checkBeforeReplace(fromDirect({ shown: new Set(["j0"]) }), latest(unsafe).d), { kind: "confirm", past: unsafe }, "보여 준 것은 다른 작업");
  assert.deepEqual(await checkBeforeReplace(fromHome({ seenPastId: "j1", shown }), latest(unsafe).d), { kind: "confirm", past: unsafe }, "홈에서는 [새 시험지 열기]만 동의다");
  // 도는 중이면 보고 있었어도 막는다
  assert.deepEqual(await checkBeforeReplace(fromDirect({ seenPastId: "j1", shown }), latest(job(A, { finished: false }), true).d), { kind: "busy" });
  // 끄는 스위치 하나로 이것까지 함께 꺼진다
  assert.deepEqual(await checkBeforeReplace(fromDirect({ directChecksOtherTab: false }), latest(unsafe).d), { kind: "save" });
  assert.deepEqual(await checkBeforeReplace(fromDirect({ directChecksOtherTab: false, account: null }), latest(unsafe).d), { kind: "save" });
});

// 2026-12-27 S4-1: 예전에는 계정을 몰라 숨긴 결과(resultVerdict 가 show 도 delete 도 아님)를 save 로 넘겨, 로그인만 풀리거나 /me 가 한 번
// 실패한 사람이 새 시험지를 여는 순간 지워졌다. ownership.ts 는 이때 '지우지는 않는다'.
test("저장 직전 S4: 주인이 있는 결과가 남았는데 지금 계정을 모르면 비우지 않고 연다(memory-only) — 홈도 직접 올리기도", async () => {
  for (const make of [fromHome, fromDirect]) {
    assert.deepEqual(await checkBeforeReplace(make({ account: null }), latest(job(A)).d), { kind: "memory-only" }, make().from);
    assert.deepEqual(await checkBeforeReplace(make({ account: null }), latest(job(B)).d), { kind: "memory-only" }, "누구의 것인지 모른다");
    assert.deepEqual(await checkBeforeReplace(make({ account: null, agreedPastId: "j1" }), latest(job(A)).d), { kind: "memory-only" });
    // 잃을 것이 없으면 지금처럼
    assert.deepEqual(await checkBeforeReplace(make({ account: null }), latest(job(A, { items: [{ state: "failed", figureCount: 0 }] })).d), { kind: "save" }, "성공 0개");
    assert.deepEqual(await checkBeforeReplace(make({ account: null }), latest(job(A, { fileBox: { id: "f", expiresAt: "2027-02-01T00:00:00Z" } })).d), { kind: "save" }, "파일함에 온전히");
    assert.deepEqual(await checkBeforeReplace(make({ account: null }), latest(null).d), { kind: "save" }, "지난 결과가 없는 비로그인 첫 사용자");
    assert.deepEqual(await checkBeforeReplace(make({ account: null }), latest(job(A, { finished: false }), true).d), { kind: "busy" }, "도는 중이면 그대로 막는다");
  }
});

test("맡길 때의 계정과 확인한 계정이 둘 다 있고 다를 때만 앞사람의 파일이다(§10 나-7)", () => {
  assert.equal(isForeignHandoff(A, B), true);
  assert.equal(isForeignHandoff(A, A), false);
  assert.equal(isForeignHandoff(null, B), false, "로그인 전에 올리고 로그인한 사람 — 이어 간다");
  assert.equal(isForeignHandoff(A, null), false, "확인이 늦거나 로그아웃 — 다른 계정인지 알 수 없다(저장 규칙이 따로 막는다)");
  assert.equal(isForeignHandoff(null, null), false);
});

const shownProblem = job(A).items[0].problem!;
const screen = (patch: Partial<FlowState> = {}) =>
  ({
    fileName: "x.pdf",
    items: [{ idx: 0, state: "ok", problem: shownProblem }],
    answers: [null],
    box: { status: "idle", id: null, expiresAt: null },
    boxAnswersKey: null,
    ...patch,
  }) as unknown as FlowState;

test("화면에 남은 끝난 결과는 ①성공 0 ②파일함에 지금 그대로 ③보관함에 같은 작업이 같은 정답으로 — 하나일 때만 닫아도 된다", () => {
  const stored = job(A);
  assert.equal(keptResultIsSafe(screen({ items: [{ idx: 0, state: "failed" }] as unknown as FlowState["items"] }), A, null), true, "① 성공한 문제 없음");
  assert.equal(keptResultIsSafe(screen({ box: { status: "saved", id: "f", expiresAt: "x" }, boxAnswersKey: answersKey([null]) }), A, null), true, "② 파일함");
  assert.equal(keptResultIsSafe(screen(), A, stored), true, "③ 보관함에서 다시 읽힘");
  assert.equal(keptResultIsSafe(screen(), A, null), false, "보관함에 못 적었다(저장 공간·쓰기 실패·못 믿음)");
  assert.equal(keptResultIsSafe(screen(), null, job(null)), false, "주인 없는 결과는 지난 결과로 다시 보여 주지 않는다");
  assert.equal(keptResultIsSafe(screen(), A, job(B)), false, "남의 작업");
  // 파일함 보관 뒤 정답을 고쳤는데 보관함에도 고치기 전 것만 있다
  const edited = screen({ answers: [mc("3")], box: { status: "saved", id: "f", expiresAt: "x" }, boxAnswersKey: answersKey([null]) });
  assert.equal(keptResultIsSafe(edited, A, stored), false, "고친 정답이 어디에도 없다");
  assert.equal(keptResultIsSafe(edited, A, job(A, { answers: [mc("3")] })), true, "고친 정답이 보관함에 있다");
  assert.equal(keptResultIsSafe(screen(), A, job(A, { fileName: "y.pdf" })), false, "다른 시험지");
  assert.equal(keptResultIsSafe(screen(), A, job(A, { items: [...stored.items, ...stored.items] })), false, "문제 수가 다름");
  assert.equal(keptResultIsSafe(screen(), A, job(A, { items: [{ state: "waiting", figureCount: 0 }] })), false, "결과가 덜 적혔다");
  assert.equal(keptResultIsSafe(screen(), A, job(A, { items: [{ state: "ok", figureCount: 0, problem: { number: 1, elements: [{ type: "text", content: "다른 문제" }] } }] })), false, "같은 이름의 다른 작업");
  assert.equal(keptResultIsSafe(screen({ items: [{ idx: 0, state: "failed" }, { idx: 1, state: "ok", problem: shownProblem }] as unknown as FlowState["items"], answers: [null, null] }), A, job(A, { items: [stored.items[0], stored.items[0]] })), false, "실패한 자리에 성공이 적힌 다른 작업");
});

/** Web Locks 흉내 — Node 22 에는 navigator.locks 가 없다. 쥔 이름만 기억한다 */
function installFakeLocks() {
  const held = new Set<string>();
  const locks = {
    request: async (name: string, fn: () => Promise<unknown>) => {
      held.add(name);
      try {
        return await fn();
      } finally {
        held.delete(name);
      }
    },
    query: async () => ({ held: [...held].map((name) => ({ name })) }),
  };
  Object.defineProperty(globalThis.navigator, "locks", { configurable: true, value: locks });
  return { held, uninstall: () => void delete (globalThis.navigator as { locks?: unknown }).locks };
}
const realReplace: ReplaceDeps = { peekLatestJob, isJobRunningElsewhere };

test("peekLatestJob 은 읽기만 한다 — 기한 지난 기록은 '없음'으로 보되 지우지 않고, 못 읽으면 ok: false(N3)", async () => {
  const idb = installFakeIdb();
  try {
    assert.deepEqual(await peekLatestJob(), { ok: true, job: null });
    await saveJob(job(A, { createdAt: Date.now() - 25 * 60 * 60 * 1000 }), []);
    assert.deepEqual(await peekLatestJob(), { ok: true, job: null });
    assert.equal(idb.count("jobs"), 1, "읽기 함수는 지우지 않는다");
    await saveJob(job(A), []);
    const read = await peekLatestJob();
    assert.ok(read.ok && read.job?.id === "j1");
    idb.failOpen = true;
    assert.deepEqual(await peekLatestJob(), { ok: false });
    assert.equal(await loadLatestJob(), null, "loadLatestJob 은 못 읽어도 null — 그래서 저장 직전에는 peekLatestJob 을 쓴다");
    assert.deepEqual(await checkBeforeReplace(fromDirect(), realReplace), { kind: "memory-only" });
    assert.deepEqual(await checkBeforeReplace(fromHome(), realReplace), { kind: "memory-only" });
  } finally {
    idb.uninstall();
  }
});

test("N5: indexedDB 에 손대는 것 자체가 예외인 브라우저에서도 던지지 않는다 — 읽기는 ok: false, 지우기는 false", async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    get() {
      throw new DOMException("The operation is insecure.", "SecurityError");
    },
  });
  try {
    assert.equal(await clearWebConvertData(), false);
    assert.deepEqual(await peekLatestJob(), { ok: false });
    assert.equal(await loadLatestJob(), null);
  } finally {
    if (before) Object.defineProperty(globalThis, "indexedDB", before);
    else delete (globalThis as { indexedDB?: unknown }).indexedDB;
  }
});

test("비정상으로 닫힌 탭의 끝나지 않은 작업이 새 시험지를 영영 막지 않는다 — 잠금이 있으면 풀려서, 없으면 90초가 지나서", async () => {
  const idb = installFakeIdb();
  try {
    // Web Locks 없음(이 환경 그대로): 살아 있는 표시(heartbeatAt)가 최근이면 도는 중, 90초가 지나면 아니다
    await saveJob(job(A, { finished: false, heartbeatAt: Date.now() }), []);
    assert.deepEqual(await checkBeforeReplace(fromDirect(), realReplace), { kind: "busy" });
    await saveJob(job(A, { finished: false, heartbeatAt: Date.now() - 91_000 }), []);
    // 막히지 않는다 — 남은 결과(성공 문제 있음)는 §4-3 으로 물은 뒤 새 시험지를 연다(S1)
    assert.equal((await checkBeforeReplace(fromDirect(), realReplace)).kind, "confirm");
    // Web Locks 있음: 탭이 닫히면 잠금이 저절로 풀려, 표시가 최근이어도 도는 중이 아니다
    const locks = installFakeLocks();
    try {
      await saveJob(job(A, { finished: false, heartbeatAt: Date.now() }), []);
      assert.equal((await checkBeforeReplace(fromDirect(), realReplace)).kind, "confirm");
      const release = holdJobLock("j1");
      assert.deepEqual(await checkBeforeReplace(fromDirect(), realReplace), { kind: "busy" }, "다른 탭이 잠금을 쥔 동안");
      // '끝남'이 적혀 있고 남은 문제가 없어도 잠금이 잡혀 있으면 도는 중이다 — 정산 답을 기다리는 동안 탭을 옮긴 모양(Q1).
      // 예전 기대(저장해도 된다)는 이 틈에서 도는 탭의 기록을 비웠다. 실제 흐름은 '끝남' 화면 전에 잠금을 놓는다(아래 시험).
      await updateJob(job(A, { finished: true }));
      assert.deepEqual(await checkBeforeReplace(fromDirect(), realReplace), { kind: "busy" });
      release();
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal((await checkBeforeReplace(fromDirect(), realReplace)).kind, "confirm", "놓은 뒤 — 막지 않고 묻는다");
    } finally {
      locks.uninstall();
    }
  } finally {
    idb.uninstall();
  }
});

/** 변환 중인 탭이 뒤로 숨으면 화면이 정답 저장(saveAnswers)을 부른다(ConvertApp visibilitychange) — 그 기록은 finished: true 다 */
test("변환 중인 탭이 뒤로 숨어 '끝남'이 적혀도 다른 탭은 지난 결과로 보지도, 덮지도 않는다(잠금 있음·없음 둘 다)", async () => {
  for (const withLocks of [true, false]) {
    const idb = installFakeIdb();
    const locks = withLocks ? installFakeLocks() : null;
    const label = withLocks ? "Web Locks" : "Web Locks 없음";
    let open = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let flow: ReturnType<typeof startReal> | null = null;
    try {
      flow = startReal(await realFlowDeps({ gate }));
      await waitFor(() => idb.count("jobs") === 1 && flow!.getState().step === "converting");
      await flow.saveAnswers();
      const hidden = await peekLatestJob();
      assert.ok(hidden.ok && hidden.job?.finished === true && hidden.job.items.every((item) => item.state === "waiting"), `${label}: 숨는 순간의 기록 모양`);
      for (const input of [fromDirect(), fromHome()]) assert.deepEqual(await checkBeforeReplace(input, realReplace), { kind: "busy" }, `${label}: ${input.from}`);
      // 부팅의 지난 결과 카드(findPast)도 도는 작업으로 본다 — 문제 하나가 끝난 뒤 숨은 경우
      await updateJob({ ...hidden.job!, items: [{ state: "ok", figureCount: 0, problem: { number: 1, elements: [] } }, { state: "waiting", figureCount: 0 }] });
      assert.equal(await findPast(A, { loadLatestJob, deleteJobs, isJobRunningElsewhere }), null, `${label}: 지난 결과로 보이면 [지우기]가 도는 작업을 지운다`);
      open();
      await flow.idle();
      // 끝난 뒤에는 막지 않는다 — 다른 창에는 받지 않은 결과를 묻고(S1), 결과 화면을 본 화면에는 묻지 않는다
      assert.equal((await checkBeforeReplace(fromDirect(), realReplace)).kind, "confirm", `${label}: 끝난 뒤`);
      assert.deepEqual(await checkBeforeReplace(fromDirect({ shown: new Set([hidden.job!.id]) }), realReplace), { kind: "save" }, `${label}: 끝난 뒤(결과를 본 화면)`);
    } finally {
      open();
      await flow?.idle();
      flow?.dispose();
      await deleteJobs();
      locks?.uninstall();
      idb.uninstall();
    }
  }
});

test("숨어서 '끝남'이 적힌 채 닫힌 탭의 작업도 영영 막지 않는다 — 잠금은 풀리고, 없으면 90초 뒤", async () => {
  const idb = installFakeIdb();
  const waiting = (heartbeatAt: number) => job(A, { finished: true, heartbeatAt, items: [{ state: "waiting", figureCount: 0 }] });
  try {
    await saveJob(waiting(Date.now() - 91_000), []);
    assert.deepEqual(await checkBeforeReplace(fromDirect(), realReplace), { kind: "save" }, "Web Locks 없음: 90초 지남");
    const locks = installFakeLocks();
    try {
      await saveJob(waiting(Date.now()), []);
      assert.deepEqual(await checkBeforeReplace(fromDirect(), realReplace), { kind: "save" }, "잠금이 풀렸으면 표시가 최근이어도 아니다");
    } finally {
      locks.uninstall();
    }
  } finally {
    idb.uninstall();
  }
});

interface FakeServer {
  /** 문제 답이 이때까지 안 온다 */
  gate?: Promise<void>;
  /** 정산 답이 이때까지 안 온다 */
  finishGate?: Promise<void>;
  /** 문제 사진 만들기가 이때까지 안 끝난다 */
  prepareGate?: Promise<void>;
  /** 시작 답이 이때까지 안 온다 */
  startGate?: Promise<void>;
  insufficient?: boolean;
  /** 정산 요청을 받을 때마다 — 돌려준 값이 답(null 이면 네트워크 오류, undefined 면 정상 답) */
  onFinish?: (reason: string) => ApiReply | null | undefined;
  /** 시작 요청을 받을 때마다 — 돌려준 값이 답(null 이면 네트워크 오류) */
  onStart?: (body: StartBody) => ApiReply | null | undefined;
  /** 문제마다의 답(없으면 성공) */
  onProblem?: (idx: number) => ApiReply | undefined;
}
const reply = (status: number, body: Record<string, unknown>): ApiReply => ({ status, body, retryAfter: null });

/** 실제 흐름(conversion-flow.ts) + 실제 보관(job-store.ts) — 서버만 가짜 */
async function realFlowDeps(options: FakeServer = {}): Promise<FlowDeps> {
  const parity = JSON.parse(readFileSync(new URL("../parse-problem.parity.json", import.meta.url), "utf8")) as { images: Record<string, { b64: string }> };
  const png = new Uint8Array(Buffer.from(Object.values(parity.images)[0].b64, "base64"));
  const sha = await sha256Hex(png);
  let ids = 0;
  return {
    prepare: async (onProgress) => {
      await options.prepareGate;
      onProgress(2, 2);
      return [0, 1].map(() => ({ image: png, upload: png, mediaType: "image/png" as const, sha256: sha, figures: [] as JobImages["figures"], original: null }));
    },
    api: {
      start: async (body) => {
        await options.startGate;
        const custom = options.onStart?.(body);
        if (custom === null) throw new Error("네트워크 오류");
        if (custom) return custom;
        return options.insufficient ? reply(402, { code: "insufficient_credits" }) : reply(200, { conversion_id: "c1", remaining_credits: 10, max_attempts: 3 });
      },
      problem: async (_id, body) => {
        await options.gate;
        return options.onProblem?.(body.idx) ?? reply(200, { status: "ok", idx: body.idx, problem: { number: body.idx + 1, elements: [{ type: "text", content: "문제" }] } });
      },
      finish: async (_id, reason) => {
        await options.finishGate;
        const custom = options.onFinish?.(reason);
        if (custom === null) throw new Error("네트워크 오류");
        return custom ?? reply(200, { status: "completed", ok_count: 2, refunded: 0, remaining_credits: 8, web_free_remaining: 0 });
      },
    },
    store: { save: saveJob, update: updateJob, read: readJob, remove: removeJob },
    exclusive: <T,>(_name: string, fn: () => Promise<T>) => fn(),
    fileBox: { save: async () => ({ status: "failed" }), choose: async () => true } as unknown as FlowDeps["fileBox"],
    session: { discard: async () => {} },
    thumbnail: async () => "dGh1bWI=",
    guard: () => () => {},
    lock: holdJobLock,
    sleep: async () => {},
    now: () => Date.now(),
    newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
    track: () => {},
  };
}
const startReal = (deps: FlowDeps) => startFlow({ fileName: "중간고사.pdf", accountId: A, sessionId: "s1" }, deps);
const waitFor = async (done: () => boolean | Promise<boolean>) => {
  const deadline = Date.now() + 5000;
  while (!(await done())) {
    assert.ok(Date.now() < deadline, "기다리던 상태가 안 됨");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

test("이 탭에서 끝낸·그만둔·시작 못 한 변환 뒤에 새 파일을 직접 올리면 막지 않는다 — 도는 동안만 막는다(잠금 있음·없음 둘 다)", async () => {
  for (const withLocks of [true, false]) {
    const idb = installFakeIdb();
    const locks = withLocks ? installFakeLocks() : null;
    const label = withLocks ? "Web Locks" : "Web Locks 없음";
    try {
      for (const ending of ["finish", "cancel"] as const) {
        let open = () => {};
        const gate = new Promise<void>((resolve) => {
          open = resolve;
        });
        // 화면이 결과를 보여 준 작업 번호(= 시작 요청의 request_id) — 여기서는 보낸 것을 보여 준 것으로 친다
        const shown = new Set<string>();
        const flow = startReal(await realFlowDeps({ gate, onStart: (body) => void shown.add(body.request_id) }));
        try {
          await waitFor(() => idb.count("jobs") === 1 && flow.getState().step === "converting");
          await waitFor(async () => (await peekLatestJob().then((r) => r.ok && r.job?.finished === false)));
          assert.deepEqual(await checkBeforeReplace(fromDirect({ shown }), realReplace), { kind: "busy" }, `${label}: 도는 동안(다른 탭이 보면)`);
          if (ending === "cancel") flow.cancel();
          open();
          await flow.idle();
          assert.equal(flow.getState().step, "done", label);
          assert.deepEqual(await checkBeforeReplace(fromDirect({ shown }), realReplace), { kind: "save" }, `${label}: ${ending} 뒤`);
        } finally {
          // 단언이 실패해도 문제 답을 풀어 흐름을 끝낸다 — 남은 심장 박동 타이머가 시험 프로세스를 붙잡지 않게
          open();
          await flow.idle();
          flow.dispose();
          await deleteJobs();
        }
      }
      const failed = startReal(await realFlowDeps({ insufficient: true }));
      await failed.idle();
      assert.equal(failed.getState().step, "stopped");
      assert.deepEqual(await checkBeforeReplace(fromDirect(), realReplace), { kind: "save" }, `${label}: 시작 못 함`);
    } finally {
      locks?.uninstall();
      idb.uninstall();
    }
  }
});

// ------------------------------------------------------------------ 다른 탭에서 변환이 도는 동안(P1·Q1·Q2)

const pastDeps = { loadLatestJob, deleteJobs, isJobRunningElsewhere };

test("Q1: 모든 문제가 끝나고 정산 답을 기다리는 동안 탭을 옮겨도('끝남'·남은 문제 0) 도는 중이다 — 정산이 끝나면 아니다", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  let open = () => {};
  const finishGate = new Promise<void>((resolve) => {
    open = resolve;
  });
  let flow: ReturnType<typeof startReal> | null = null;
  try {
    flow = startReal(await realFlowDeps({ finishGate }));
    await waitFor(() => flow!.getState().items.length === 2 && flow!.getState().items.every((item) => item.state === "ok"));
    await flow.saveAnswers();
    const hidden = await peekLatestJob();
    assert.ok(hidden.ok && hidden.job?.finished === true && hidden.job.items.every((item) => item.state === "ok"), "정산 전에 숨은 순간의 기록 모양");
    assert.equal(await isJobRunningElsewhere(hidden.job!), true);
    assert.equal(await isOtherTabConverting(realReplace), true);
    for (const input of [fromDirect(), fromHome()]) assert.deepEqual(await checkBeforeReplace(input, realReplace), { kind: "busy" }, input.from);
    assert.equal(await findPast(A, pastDeps), null, "지난 결과로 보이면 [지우기]가 도는 작업을 지운다");
    open();
    await flow.idle();
    assert.equal(await isOtherTabConverting(realReplace), false);
    assert.ok(await findPast(A, pastDeps), "끝나면 지난 결과로 보인다");
  } finally {
    open();
    await flow?.idle();
    flow?.dispose();
    await deleteJobs();
    locks.uninstall();
    idb.uninstall();
  }
});

test("Q1: 어떻게 끝나든 잠금은 풀려 있다 — 정상·그만두기·일부 실패·중간 멈춤(하루 한도·로그인 풀림)·시작 거절(크레딧 부족)·시작 실패·다시 고르기(dispose)·지난 결과 다시 열기", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  const failedReply = reply(200, { status: "failed", reason: "unreadable", retryable: false });
  const endings: Array<{ name: string; server: FakeServer; step: "done" | "stopped"; cancel?: boolean }> = [
    { name: "정상", server: {}, step: "done" },
    { name: "그만두기", server: {}, step: "done", cancel: true },
    { name: "일부 실패", server: { onProblem: (idx) => (idx === 1 ? failedReply : undefined) }, step: "done" },
    { name: "하루 한도로 멈춤", server: { onProblem: (idx) => (idx === 1 ? reply(503, { code: "cost_cap" }) : undefined) }, step: "done" },
    { name: "로그인 풀림으로 멈춤", server: { onProblem: () => reply(401, {}) }, step: "done" },
    { name: "크레딧 부족", server: { insufficient: true }, step: "stopped" },
    { name: "시작 요청 실패", server: { onStart: () => null }, step: "stopped" },
  ];
  try {
    for (const ending of endings) {
      let open = () => {};
      const gate = new Promise<void>((resolve) => {
        open = resolve;
      });
      const flow = startReal(await realFlowDeps({ ...ending.server, gate }));
      try {
        if (ending.cancel) {
          await waitFor(() => flow.getState().step === "converting");
          flow.cancel();
        }
        open();
        await flow.idle();
        assert.equal(flow.getState().step, ending.step, ending.name);
        await waitFor(() => locks.held.size === 0);
        assert.equal(await isOtherTabConverting(realReplace), false, ending.name);
        flow.dispose(); // [문제 다시 고르기] — 화면을 닫는다
        assert.equal(await isOtherTabConverting(realReplace), false, `${ending.name} 뒤 다시 고르기`);
        const last = await loadLatestJob();
        if (ending.name === "정상") {
          // 지난 결과를 다시 연 화면은 잠금을 쥐지 않는다
          const past = openPastFlow(last!, (await loadJobImages(last!))!, await realFlowDeps());
          await past.idle();
          assert.equal(locks.held.size, 0);
          assert.equal(await isOtherTabConverting(realReplace), false, "지난 결과를 연 뒤");
          past.dispose();
        }
      } finally {
        open();
        await flow.idle();
        flow.dispose();
        await deleteJobs();
      }
    }
  } finally {
    locks.uninstall();
    idb.uninstall();
  }
});

test("Q1: 잠금을 못 보는 브라우저(없음·query 오류)는 기록으로 — 끝남+남은 문제 0은 아니고, 남은 문제가 있으면 살아 있는 표시로", async () => {
  const fresh = (patch: Partial<StoredJob>) => job(A, { heartbeatAt: Date.now(), ...patch });
  const waiting = [{ state: "waiting" as const, figureCount: 0 }];
  assert.equal(await isJobRunningElsewhere(fresh({ finished: true })), false);
  assert.equal(await isJobRunningElsewhere(fresh({ finished: true, items: waiting })), true);
  Object.defineProperty(globalThis.navigator, "locks", { configurable: true, value: { query: async () => Promise.reject(new Error("막힘")) } });
  try {
    assert.equal(await isJobRunningElsewhere(fresh({ finished: true })), false);
    assert.equal(await isJobRunningElsewhere(fresh({ finished: false })), true);
  } finally {
    delete (globalThis.navigator as { locks?: unknown }).locks;
  }
});

test("P1: 다른 탭 변환 판정 — 못 읽었거나 기록이 없거나 판정이 실패하면 아니다(막지 않는다)", async () => {
  const running = async () => true;
  const read = (result: Awaited<ReturnType<ReplaceDeps["peekLatestJob"]>>) => async () => result;
  assert.equal(await isOtherTabConverting({ peekLatestJob: read({ ok: false }), isJobRunningElsewhere: running }), false);
  assert.equal(await isOtherTabConverting({ peekLatestJob: read({ ok: true, job: null }), isJobRunningElsewhere: running }), false);
  assert.equal(await isOtherTabConverting({ peekLatestJob: read({ ok: true, job: job(B) }), isJobRunningElsewhere: running }), true, "누구의 것이든");
  assert.equal(await isOtherTabConverting({ peekLatestJob: read({ ok: true, job: job(A) }), isJobRunningElsewhere: async () => false }), false);
  assert.equal(await isOtherTabConverting({ peekLatestJob: async () => Promise.reject(new Error("x")), isJobRunningElsewhere: running }), false);
  assert.equal(await isOtherTabConverting({ peekLatestJob: read({ ok: true, job: job(A) }), isJobRunningElsewhere: async () => Promise.reject(new Error("x")) }), false);
  // 시작 막기는 한 값으로 끌 수 있다 — 지금은 켜져 있다
  assert.equal(START_CHECKS_OTHER_TAB, true);
  assert.equal(await isStartBlocked({ peekLatestJob: read({ ok: true, job: job(A) }), isJobRunningElsewhere: running }), true);
});

test("Q2: 시작 API 직전 확인(guardStart) — 막히면 보내지 않고 알리며, 전에 보낸 적이 있는지 구분한다. 버려진 변환은 보내지도 알리지도 않는다", async () => {
  const sent: string[] = [];
  const notes: boolean[] = [];
  let blocked = false;
  let alive = true;
  const start = guardStart(async (body: string) => (sent.push(body), "답"), { blocked: async () => blocked, alive: () => alive, onBlocked: (s) => void notes.push(s) });
  blocked = true;
  await assert.rejects(start("a"));
  assert.deepEqual([sent, notes], [[], [false]]);
  blocked = false;
  assert.equal(await start("b"), "답");
  blocked = true;
  await assert.rejects(start("c"));
  assert.deepEqual([sent, notes], [["b"], [false, true]]);
  blocked = false;
  alive = false;
  await assert.rejects(start("d"));
  blocked = true;
  await assert.rejects(start("e"));
  assert.deepEqual([sent, notes], [["b"], [false, true]]);
});

/** 화면(ConvertApp beginConvert)과 같은 모양 — 실제 흐름의 시작 요청을 guardStart 로 감싼다 */
async function guardedReal(server: FakeServer) {
  const deps = await realFlowDeps(server);
  const notes: boolean[] = [];
  const start = guardStart((body: StartBody) => deps.api.start(body), {
    blocked: () => isStartBlocked(realReplace),
    alive: () => true,
    onBlocked: (s) => void notes.push(s),
  });
  return { flow: startReal({ ...deps, api: { ...deps.api, start } }), notes };
}
const otherTabImages: JobImages[] = [{ image: new Uint8Array([1, 2, 3]), figures: [], upload: null, original: null }];

test("Q2: 문제 사진을 만드는 동안 다른 탭이 변환을 시작하면 시작 요청을 보내지 않는다 — 다른 탭의 기록·사진은 그대로", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  const starts: StartBody[] = [];
  let open = () => {};
  const prepareGate = new Promise<void>((resolve) => {
    open = resolve;
  });
  let release = () => {};
  try {
    const { flow, notes } = await guardedReal({ prepareGate, onStart: (body) => void starts.push(body) });
    release = holdJobLock("other");
    await saveJob(job(B, { id: "other", finished: false }), otherTabImages);
    const before = [...idb.stores.get("jobBlobs")!.keys()];
    open();
    await flow.idle();
    assert.equal(starts.length, 0, "서버에 아무것도 보내지 않았다 = 차감 없음");
    assert.deepEqual(notes, [false]);
    assert.equal(flow.getState().step, "stopped");
    assert.deepEqual([...idb.stores.get("jobs")!.keys()], ["other"]);
    assert.deepEqual([...idb.stores.get("jobBlobs")!.keys()], before);
    flow.dispose();
  } finally {
    open();
    release();
    await deleteJobs();
    locks.uninstall();
    idb.uninstall();
  }
});

test("Q2: [다시 시도]도 같은 확인을 지난다 — 막힌 동안은 보내지 않고, 풀리면 같은 요청 번호로 보낸다(두 번 차감 없음)", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  const starts: StartBody[] = [];
  let release = () => {};
  try {
    const { flow, notes } = await guardedReal({ onStart: (body) => (starts.push(body), starts.length === 1 ? null : undefined) });
    await flow.idle();
    assert.equal(flow.getState().step, "stopped");
    release = holdJobLock("other");
    await saveJob(job(B, { id: "other", finished: false }), otherTabImages);
    flow.retryStart();
    await flow.idle();
    assert.deepEqual([starts.length, notes], [1, [true]]);
    assert.equal(flow.getState().error?.kind, "retry", "다시 누를 수 있다");
    assert.deepEqual([...idb.stores.get("jobs")!.keys()], ["other"]);
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    flow.retryStart();
    await flow.idle();
    assert.equal(starts.length, 2);
    assert.equal(starts[1].request_id, starts[0].request_id);
    assert.equal(flow.getState().step, "done");
    flow.dispose();
  } finally {
    release();
    await deleteJobs();
    locks.uninstall();
    idb.uninstall();
  }
});

// ------------------------------------------------------------------ 낡은 '지난 변환 결과' 카드(P2)

test("P2: 카드의 작업이 저장된 마지막 작업일 때만 지운다 — 다른 탭의 새 작업·못 읽음·못 씀은 그대로", async () => {
  const idb = installFakeIdb();
  const old = job(A, { id: "old", createdAt: Date.now() - 1000 });
  try {
    assert.equal(await deleteJobsIfLatest("old"), false, "기록 없음");
    await saveJob(old, otherTabImages);
    assert.equal(await deleteJobsIfLatest("old"), true);
    assert.deepEqual([idb.count("jobs"), idb.count("jobBlobs")], [0, 0]);
    // 다른 탭이 새 작업을 만들었다(saveJob 은 앞 것을 비운다) — 낡은 카드: 사진은 못 읽고, 지워지는 것도 없다
    await saveJob(old, otherTabImages);
    await saveJob(job(A, { id: "new" }), otherTabImages);
    assert.equal(await loadJobImages(old), null);
    assert.equal(await deleteJobsIfLatest("old"), false);
    assert.deepEqual([idb.count("jobs"), idb.count("jobBlobs")], [1, 1]);
    idb.failOpen = true;
    assert.equal(await deleteJobsIfLatest("new"), false);
    idb.failOpen = false;
    idb.failWrites = true;
    assert.equal(await deleteJobsIfLatest("new"), false);
    idb.failWrites = false;
    assert.deepEqual([idb.count("jobs"), idb.count("jobBlobs")], [1, 1]);
  } finally {
    idb.uninstall();
  }
});

test("R2: 시험지 카드의 [지우기](deleteAllSessions)는 변환 기록(jobs·jobBlobs)을 지우지 않는다 — 다른 창이 변환 중인 결과는 그대로", async () => {
  const idb = installFakeIdb();
  try {
    await createSession({ id: "s1", kind: "photos", name: "시험지", pageCount: 1, accountId: A }, [new File(["x"], "a.png", { type: "image/png" })], { store: true });
    await saveJob(job(A, { finished: false }), otherTabImages);
    const before = [...idb.stores.get("jobBlobs")!.keys()];
    assert.ok(before.length > 0 && (await loadLatestSession())?.id === "s1", "지우기 전에 둘 다 있어야 시험이 뜻이 있다");
    assert.equal(await deleteAllSessions(), true);
    assert.equal(await loadLatestSession(), null);
    assert.deepEqual([...idb.stores.get("jobs")!.keys()], ["j1"]);
    assert.deepEqual([...idb.stores.get("jobBlobs")!.keys()], before);
  } finally {
    idb.uninstall();
  }
});

// ------------------------------------------------------------------ 다른 창이 변환을 마친 뒤의 [변환하기](R1)

test("R1: 안내할 작업 — 시험지를 연 뒤에 만들어졌고, 이 화면이 결과를 보여 준 것이 아니고, 확인된 계정의 것이며 성공한 문제가 있고, 도는 중이 아닐 때만", async () => {
  const openedAt = Date.now() - 1000;
  const input = { account: A as string | null, openedAt, shown: new Set<string>() };
  const find = (found: StoredJob | null, patch: Partial<typeof input> = {}, running = false) =>
    findResultElsewhere({ ...input, ...patch }, latest(found, running).d);
  const done = job(A, { createdAt: openedAt + 1 });
  assert.equal(await find(done), "j1");
  assert.equal(await find(null), null, "기록 없음");
  assert.equal(await find(job(A, { createdAt: openedAt })), null, "연 때와 같음");
  assert.equal(await find(job(A, { createdAt: openedAt - 60_000 })), null, "열 때 이미 있던 결과");
  assert.equal(await find(done, { shown: new Set(["j1"]) }), null, "이 화면이 결과를 보여 준 작업");
  assert.equal(await find(done, { account: B }), null, "다른 계정");
  assert.equal(await find(done, { account: null }), null, "계정을 확인하지 못함");
  assert.equal(await find(job(null, { createdAt: openedAt + 1 })), null, "주인 없는 결과");
  assert.equal(await find(job(A, { createdAt: openedAt + 1, items: [{ state: "failed", kind: "lost", figureCount: 0 }] })), null, "받을 문제 없음");
  assert.equal(await find(done, {}, true), null, "도는 중이면 convertingElsewhere 의 몫");
  const broken = async () => {
    throw new Error("판정 오류");
  };
  assert.equal(await findResultElsewhere(input, { ...latest(done).d, peekLatestJob: async () => ({ ok: false }) }), null, "못 읽음");
  assert.equal(await findResultElsewhere(input, { ...latest(done).d, peekLatestJob: broken }), null);
  assert.equal(await findResultElsewhere(input, { ...latest(done).d, isJobRunningElsewhere: broken }), null);
});

test("R1: 동의는 안내가 보인 뒤의 느린 누름만 — 보이기 전 누름·더블클릭·연타는 아니고, 작업 번호마다 따로다", () => {
  assert.ok(AGREE_AFTER_MS > 500, "윈도 기본 더블클릭 간격보다 길다");
  const consent = createReplaceConsent();
  assert.equal(consent.press("j1", 1000), false, "첫 누름 — 안내만");
  assert.equal(consent.press("j1", 5000), false, "안내가 아직 화면에 안 보였다");
  consent.shown(5100);
  let at = 5200;
  assert.equal(consent.press("j1", at), false, "더블클릭의 두 번째");
  for (let i = 0; i < 30; i++) assert.equal(consent.press("j1", (at += 100)), false, "연타·Enter 누르고 있기");
  assert.equal(consent.press("j1", (at += AGREE_AFTER_MS - 1)), false);
  assert.equal(consent.press("j1", (at += AGREE_AFTER_MS)), true);
  assert.equal(consent.press("j1", at + 60_000), true, "같은 작업의 동의는 남는다(박스를 고친 뒤에도)");
  assert.equal(consent.press("j2", at + 61_000), false, "그 사이 또 다른 작업이면 다시 안내");
  consent.shown(at + 61_100);
  assert.equal(consent.press("j2", at + 61_100 + AGREE_AFTER_MS), true);
  consent.clear();
  consent.shown(at + 70_000);
  assert.equal(consent.press("j2", at + 80_000), false, "새 시험지·로그아웃이면 비운다");
  // 안내가 보이기 전에 누른 때가 늦게 처리돼도 기준이 앞당겨지지 않는다
  consent.clear();
  consent.press("j3", 0);
  consent.shown(1000);
  assert.equal(consent.press("j3", 100), false);
  assert.equal(consent.press("j3", 100 + AGREE_AFTER_MS), false);
});

test("R1: 실제 흐름·보관 — 작업 번호는 시작 요청의 request_id 다. 다른 탭이 마친 작업은 안내하고, 이 화면이 보여 준 것·도는 중인 것은 아니다", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  const starts: StartBody[] = [];
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const openedAt = Date.now() - 1;
  const find = (shown: string[] = []) => findResultElsewhere({ account: A, openedAt, shown: new Set(shown) }, realReplace);
  try {
    const flow = startReal(await realFlowDeps({ gate, onStart: (body) => void starts.push(body) }));
    await waitFor(async () => idb.count("jobs") === 1);
    assert.equal(await find(), null, "도는 중");
    open();
    await flow.idle();
    await waitFor(async () => (await find()) !== null);
    assert.equal(await find(), starts[0].request_id);
    assert.equal(await find([starts[0].request_id]), null);
    flow.dispose();
  } finally {
    open();
    await deleteJobs();
    locks.uninstall();
    idb.uninstall();
  }
});

// ------------------------------------------------------------------ 보고 올렸는가(S1 ②) · 보관하지 않고 연 시험지(S4-2) · 응답 없는 보관함(S5)

test("S1: 파일을 고른 때 카드로 보이던 결과만 '본 것'이다 — 고른 뒤에 뜬 카드·막 뜬 카드는 아니다", () => {
  const card = { id: "j1", since: 10_000 };
  assert.equal(seenPastId(card, 10_000 + AGREE_AFTER_MS), "j1");
  assert.equal(seenPastId(card, 60_000), "j1");
  assert.equal(seenPastId(card, 10_000 + AGREE_AFTER_MS - 1), null, "막 뜬 카드");
  assert.equal(seenPastId(card, 9_999), null, "고른 뒤에 뜬 카드(읽는 사이·고르기 창 뒤)");
  assert.equal(seenPastId(null, 60_000), null, "카드가 없었다");
});

test("S4: 안내할 지난 결과 — 연 때보다 먼저 만들어졌고, 확인된 계정의 것이며 성공한 문제가 있고 파일함에 온전히 없고, 보았거나 동의한 것이 아니고, 도는 중이 아닐 때만", async () => {
  const openedAt = Date.now();
  const input = { account: A as string | null, openedAt, known: new Set<string>() };
  const find = (found: StoredJob | null, patch: Partial<typeof input> = {}, running = false) => findResultLeft({ ...input, ...patch }, latest(found, running).d);
  const old = job(A, { createdAt: openedAt - 60_000 });
  assert.equal(await find(old), "j1");
  assert.equal(await find(job(A, { createdAt: openedAt })), "j1", "연 때와 같음");
  assert.equal(await find(null), null, "기록 없음");
  assert.equal(await find(job(A, { createdAt: openedAt + 1 })), null, "연 뒤의 것은 findResultElsewhere 의 몫(이 탭이 다시 변환한 것 포함)");
  assert.equal(await find(old, { known: new Set(["j1"]) }), null, "카드로 보았거나 동의한 결과");
  assert.equal(await find(old, { known: new Set(["j0"]) }), "j1", "본 것은 다른 작업");
  assert.equal(await find(old, { account: B }), null, "다른 계정");
  assert.equal(await find(old, { account: null }), null, "계정을 확인하지 못함");
  assert.equal(await find(job(null, { createdAt: openedAt - 1 })), null, "주인 없는 결과");
  assert.equal(await find(job(A, { createdAt: openedAt - 1, items: [{ state: "failed", kind: "lost", figureCount: 0 }] })), null, "받을 문제 없음");
  assert.equal(await find(job(A, { createdAt: openedAt - 1, fileBox: { id: "f", expiresAt: "2027-02-01T00:00:00Z" } })), null, "파일함에 온전히 있음");
  assert.equal(await find(old, {}, true), null, "도는 중");
  const broken = async () => {
    throw new Error("판정 오류");
  };
  assert.equal(await findResultLeft(input, { ...latest(old).d, peekLatestJob: async () => ({ ok: false }) }), null, "못 읽음");
  assert.equal(await findResultLeft(input, { ...latest(old).d, peekLatestJob: broken }), null);
  assert.equal(await findResultLeft(input, { ...latest(old).d, isJobRunningElsewhere: broken }), null);
});

test("S5: 한 번의 누름은 보관함을 한 번만 읽는다(readingOnce) — 도는 중 확인은 매번 새로", async () => {
  const { d, calls } = latest(job(A, { createdAt: 1 }));
  const reading = readingOnce(d);
  assert.equal(await isStartBlocked(reading), false);
  assert.equal(await findResultElsewhere({ account: A, openedAt: 0, shown: new Set() }, reading), "j1");
  assert.equal(await findResultLeft({ account: A, openedAt: 2, known: new Set() }, reading), "j1");
  assert.equal(calls.filter((c) => c === "peek").length, 1);
  assert.equal(calls.filter((c) => c === "running?").length, 3);
  // 다음 누름은 새로 읽는다
  await isStartBlocked(readingOnce(d));
  assert.equal(calls.filter((c) => c === "peek").length, 2);
});

test("S5: 보관함이 오류 없이 응답만 안 하면 시간 제한 뒤 '못 읽음' — 시작·카드는 막지 않고, 저장은 memory-only", { timeout: 20_000 }, async () => {
  assert.equal(PEEK_TIMEOUT_MS, 3_000);
  const idb = installFakeIdb();
  try {
    await saveJob(job(A), []);
    idb.hang = true;
    const quick: ReplaceDeps = { ...realReplace, peekLatestJob: () => peekLatestJob(Date.now(), 20) };
    assert.deepEqual(await peekLatestJob(Date.now(), 20), { ok: false });
    for (const input of [fromHome(), fromDirect()]) assert.deepEqual(await checkBeforeReplace(input, quick), { kind: "memory-only" });
    assert.equal(await isStartBlocked(quick), false, "변환 시작을 막지 않는다");
    assert.equal(await isOtherTabConverting(quick), false, "[이어서 하기]를 막지 않는다");
    assert.equal(await findResultElsewhere({ account: A, openedAt: 0, shown: new Set() }, quick), null);
    assert.equal(await findResultLeft({ account: A, openedAt: Date.now(), known: new Set() }, quick), null);
    // 화면이 쓰는 기본값(시간 제한을 넘기지 않고 부른 것)도 영영 기다리지 않는다
    const startedAt = Date.now();
    assert.deepEqual(await peekLatestJob(), { ok: false });
    const waited = Date.now() - startedAt;
    assert.ok(waited >= PEEK_TIMEOUT_MS - 100 && waited < PEEK_TIMEOUT_MS + 3_000, `${waited}ms`);
  } finally {
    idb.hang = false;
    idb.uninstall();
  }
});

// ------------------------------------------------------------------ [이어서 하기]로 연 시험지(T2) — 화면은 늘 findResultLeft 를 부른다(wiring.test.ts)

const png = () => new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" });
const storeExam = () => createSession({ id: "s1", kind: "photos", name: "사진 1장", pageCount: 1, accountId: A }, [png()], { store: true });
const left = (openedAt: number, known: ReadonlyArray<string | null>) =>
  findResultLeft({ account: A, openedAt, known: new Set(known.filter((id): id is string => !!id)) }, realReplace);

test("T2: [이어서 하기] — 보관한 뒤 다른 창이 마친 결과를 본 적 없으면 안내하고, 누를 때 카드로 보이던 결과면 묻지 않는다", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  try {
    // 시험지를 보관해 둔 뒤 다른 창이 (더 옛 시험지를) 변환해 마쳤다 — 보관본과 기록이 함께 남는다
    await storeExam();
    // 연 때(openedAt)보다 먼저 만들어진 작업이어야 한다 — 시각을 적지 않으면 저장이 늦어진 만큼 '연 뒤의 것'이 되어 가끔 실패했다(T5)
    const openedAt = Date.now();
    await saveJob(job(A, { createdAt: openedAt - 1000 }), []);
    assert.equal((await loadLatestSession())?.id, "s1");
    assert.equal(await left(openedAt, [seenPastId(null, 60_000)]), "j1", "카드가 없었다");
    // 변환 중 새로고침한 뒤: 지난 결과 카드를 보고 [이어서 하기]를 누른 사람 — 다 못 끝낸 작업이어도(잠금은 새로고침으로 풀렸다)
    await saveJob(job(A, { createdAt: openedAt - 1000, finished: false, heartbeatAt: Date.now(), items: [job(A).items[0], { state: "waiting", figureCount: 0 }] }), []);
    assert.equal(await left(openedAt, [seenPastId({ id: "j1", since: 0 }, AGREE_AFTER_MS)]), null, "보고 누름");
    assert.equal(await left(openedAt, [seenPastId({ id: "j1", since: 0 }, AGREE_AFTER_MS - 1)]), "j1", "막 뜬 카드는 본 것이 아니다");
  } finally {
    locks.uninstall();
    idb.uninstall();
  }
});

test("T1: [새 시험지]가 지우는 것은 올려 둔 시험지뿐이다 — 변환 기록은 남아 받을 수 있다", async () => {
  const idb = installFakeIdb();
  try {
    await storeExam();
    await saveJob(job(A), []);
    await deleteAllSessions();
    assert.equal(await loadLatestSession(), null);
    assert.equal(idb.count("jobs"), 1);
    assert.equal((await findPast(A, { loadLatestJob, deleteJobs, isJobRunningElsewhere }))?.id, "j1");
  } finally {
    idb.uninstall();
  }
});

test("T2: 묻지 않는 사람 — 지난 결과 없이 이어 가는 사람 · [문제 다시 고르기]로 또 변환하는 사람 · 새 시험지를 올려 바로 변환하는 사람", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  try {
    // 가입·인증이나 충전을 마치고 돌아와 저절로 이어진다(지난 결과가 없을 때)
    await storeExam();
    assert.equal(await left(Date.now(), []), null);
    // [문제 다시 고르기]: 연 뒤에 만들고 결과 화면을 본 것
    const openedAt = Date.now() - 1000;
    await saveJob(job(A, { createdAt: openedAt + 500 }), []);
    assert.equal(await left(openedAt, []), null);
    assert.equal(await findResultElsewhere({ account: A, openedAt, shown: new Set(["j1"]) }, realReplace), null);
    // 새 시험지: 앞 결과를 카드로 보고 올렸다 → 저장이 앞 기록을 비워 걸릴 것이 없다
    assert.deepEqual(await checkBeforeReplace(fromDirect({ seenPastId: "j1" }), realReplace), { kind: "save" });
    await storeExam();
    assert.equal(idb.count("jobs"), 0);
    assert.equal(await left(Date.now(), []), null);
  } finally {
    locks.uninstall();
    idb.uninstall();
  }
});

test("S4: 지난 결과가 없는 비로그인 첫 사용자는 지금처럼 보관하고, 가입·인증 뒤 묻지 않고 이어서 한다(홈·직접 올리기)", async () => {
  for (const make of [fromHome, fromDirect]) {
    const idb = installFakeIdb();
    try {
      const check = await checkBeforeReplace(make({ account: null }), realReplace);
      assert.deepEqual(check, { kind: "save" }, make().from);
      const store = mayStoreUpload("logged_out", null, null) && check.kind === "save";
      const file = new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" });
      const saved = await createSession({ id: "s1", kind: "photos", name: "사진 1장", pageCount: 1, accountId: null }, [file], { store });
      assert.equal(saved.files.length, 1, "저장소에 남았다");
      await updateSession({ ...saved, pendingSignup: "convert" });
      const resume = await findResume(A, true, { loadLatestSession, deleteAllSessions, wasUploadedHere: () => true, interrupted: () => false });
      assert.equal(resume?.mode, "continue");
      assert.equal(resume?.session.id, "s1");
    } finally {
      idb.uninstall();
    }
  }
});

// ------------------------------------------------------------------ 화면만 닫힌 변환(T3) — '변환 중' 잠금은 그 변환이 끝날 때까지

/** 화면이 하는 그대로 — 흐름의 잠금을 keepableJobLock 으로 감싸고, 계정을 몰라 화면만 닫을 때 keepUntil(idle) → dispose(ConvertApp 부팅) */
async function keptFlow(options: FakeServer = {}, deps: Partial<FlowDeps> = {}) {
  const jobLock = keepableJobLock();
  const flow = startReal({ ...(await realFlowDeps(options)), ...deps, lock: jobLock.lock });
  const closeScreen = () => {
    jobLock.keepUntil(flow.idle());
    flow.dispose();
  };
  return { flow, closeScreen };
}
const deferred = () => {
  let open = () => {};
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { gate, open };
};
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
const okCount = async () => (await loadLatestJob())?.items.filter((item) => item.state === "ok").length ?? 0;

test("T3: 화면만 닫힌 변환이 도는 동안은 '변환 중'이 남아 새 시험지·[변환하기]·[이어서 하기]·지난 결과가 그 기록을 건드리지 않고, 끝나면 풀려 받을 수 있다", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  const problem = deferred();
  const settle = deferred();
  const { flow, closeScreen } = await keptFlow({ gate: problem.gate, finishGate: settle.gate });
  try {
    await waitFor(() => idb.count("jobs") === 1 && flow.getState().step === "converting");
    closeScreen();
    await tick();
    const mustBeBusy = async (when: string) => {
      assert.equal(await isOtherTabConverting(realReplace), true, `${when}: [이어서 하기]`);
      assert.equal(await isStartBlocked(realReplace), true, `${when}: [변환하기]·시작 API 직전`);
      for (const input of [fromHome(), fromDirect(), fromHome({ account: null }), fromDirect({ account: B })]) {
        assert.deepEqual(await checkBeforeReplace(input, realReplace), { kind: "busy" }, `${when}: 새 시험지(${input.from}·${input.account})`);
      }
      assert.equal(await findPast(A, pastDeps), null, `${when}: 지난 결과로 보이면 [지우기]가 도는 작업을 지운다`);
    };
    await mustBeBusy("문제를 바꾸는 중");
    problem.open();
    await waitFor(async () => (await okCount()) === 2);
    await mustBeBusy("정산 답을 기다리는 중");
    settle.open();
    await flow.idle();
    await waitFor(() => locks.held.size === 0);
    const past = await findPast(A, pastDeps);
    assert.equal(past?.items.filter((item) => item.state === "ok").length, 2, "닫힌 뒤에 끝난 결과가 지난 결과 카드에 남는다");
    assert.equal(await isStartBlocked(realReplace), false);
    assert.equal((await checkBeforeReplace(fromDirect(), realReplace)).kind, "confirm", "끝난 뒤 — 막지 않고, 받지 않은 결과를 묻는다");
  } finally {
    problem.open();
    settle.open();
    await flow.idle();
    await deleteJobs();
    locks.uninstall();
    idb.uninstall();
  }
});

test("T3: keepUntil 없이 닫으면(고치기 전) 잠금이 풀려 도는 작업이 '끝난 것'으로 보인다 — 위 시험이 그 결함을 실제로 재현한다", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  const problem = deferred();
  const { flow } = await keptFlow({ gate: problem.gate });
  try {
    await waitFor(() => idb.count("jobs") === 1 && flow.getState().step === "converting");
    flow.dispose();
    await tick();
    assert.equal(await isOtherTabConverting(realReplace), false);
    assert.deepEqual(await checkBeforeReplace(fromHome(), realReplace), { kind: "save" }, "기록을 비우고 연다");
  } finally {
    problem.open();
    await flow.idle();
    await deleteJobs();
    locks.uninstall();
    idb.uninstall();
  }
});

test("T3: 화면을 닫은 뒤 어떻게 끝나든 잠금은 풀린다 — 정상·그만두기·일부 실패·로그인 풀림·하루 한도·정산 오류·정산이 끝내 안 됨", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  const failedReply = reply(200, { status: "failed", reason: "unreadable", retryable: false });
  const endings: Array<{ name: string; server: FakeServer; cancel?: boolean }> = [
    { name: "정상", server: {} },
    { name: "그만두기를 누른 뒤 닫음", server: {}, cancel: true },
    { name: "일부 실패", server: { onProblem: (idx) => (idx === 1 ? failedReply : undefined) } },
    { name: "모두 실패", server: { onProblem: () => failedReply } },
    { name: "로그인 풀림으로 멈춤", server: { onProblem: () => reply(401, {}) } },
    { name: "하루 한도로 멈춤", server: { onProblem: (idx) => (idx === 1 ? reply(503, { code: "cost_cap" }) : undefined) } },
    { name: "문제 요청이 계속 서버 오류", server: { onProblem: () => reply(500, {}) } },
    { name: "정산 500", server: { onFinish: () => reply(500, {}) } },
    { name: "정산 네트워크 오류", server: { onFinish: () => null } },
    { name: "정산이 계속 '그만두는 중'", server: { onFinish: () => reply(200, { status: "cancelling", ok_count: 0, refunded: 0, running: 1 }) } },
  ];
  try {
    for (const ending of endings) {
      const problem = deferred();
      const { flow, closeScreen } = await keptFlow({ ...ending.server, gate: problem.gate });
      try {
        await waitFor(() => flow.getState().step === "converting");
        if (ending.cancel) flow.cancel();
        closeScreen();
        await tick();
        assert.equal(locks.held.size, 1, `${ending.name}: 끝나기 전에는 쥐고 있다`);
        problem.open();
        await flow.idle();
        await waitFor(() => locks.held.size === 0);
        assert.equal(await isOtherTabConverting(realReplace), false, ending.name);
      } finally {
        problem.open();
        await flow.idle();
        await deleteJobs();
      }
    }
  } finally {
    locks.uninstall();
    idb.uninstall();
  }
});

test("T3: forget(로그아웃·다른 계정)는 지금처럼 곧바로 놓는다. 화면을 닫아 둔 뒤 로그아웃·다른 계정이 와도 앞사람의 변환이 다음 사람을 막지 않는다", async () => {
  for (const after of ["forget", "close-then-sign-out", "close-then-other-account"] as const) {
    const idb = installFakeIdb();
    const locks = installFakeLocks();
    const problem = deferred();
    const { flow, closeScreen } = await keptFlow({ gate: problem.gate });
    try {
      await waitFor(() => idb.count("jobs") === 1 && flow.getState().step === "converting");
      if (after === "forget") {
        flow.forget();
        await tick();
        assert.equal(locks.held.size, 0, `${after}: 곧바로 놓는다`);
      } else {
        closeScreen();
        await tick();
        assert.equal(locks.held.size, 1, after);
      }
      if (after === "close-then-other-account") assert.equal(await purgeForeignStored(B), "purged", "계정이 확인되면 남의 작업을 지운다");
      else await clearWebConvertData(); // 로그아웃이 저장소를 비운다
      assert.equal(await isStartBlocked(realReplace), false, `${after}: 다음 사람의 [변환하기]`);
      for (const input of [fromHome({ account: B }), fromDirect({ account: B })]) {
        assert.deepEqual(await checkBeforeReplace(input, realReplace), { kind: "save" }, `${after}: 다음 사람의 새 시험지(${input.from})`);
      }
      problem.open();
      await flow.idle();
      await tick();
      assert.equal(idb.count("jobs"), 0, `${after}: 지운 기록이 늦은 답으로 되살아나지 않는다`);
      assert.equal(locks.held.size, 0, after);
    } finally {
      problem.open();
      await flow.idle();
      await deleteJobs();
      locks.uninstall();
      idb.uninstall();
    }
  }
});

test("T3: keepUntil 뒤의 '놓기'는 그 약속이 실패로 끝나도 놓는다. keepUntil 을 안 부르면 곧바로 놓는다", async () => {
  for (const [keep, fails] of [[true, true], [true, false], [false, false]] as const) {
    let released = 0;
    const jobLock = keepableJobLock(() => () => void released++);
    const release = jobLock.lock("j1");
    let end = () => {};
    if (keep) {
      jobLock.keepUntil(
        new Promise<void>((resolve, reject) => {
          end = () => (fails ? reject(new Error("변환 오류")) : resolve());
        }),
      );
    }
    release();
    await tick();
    assert.equal(released, keep ? 0 : 1, `keep=${keep}: 끝나기 전`);
    end();
    await tick();
    assert.equal(released, 1, `keep=${keep} fails=${fails}: 끝난 뒤`);
  }
});

test("T3: 평소 끝나는 길의 잠금 시점은 그대로다 — 정산 뒤 보관본을 지우기 전에 이미 풀려 있다", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  let heldAtDiscard: number | null = null;
  const { flow } = await keptFlow({}, { session: { discard: async () => void (heldAtDiscard = locks.held.size) } as FlowDeps["session"] });
  try {
    await flow.idle();
    assert.equal(flow.getState().step, "done");
    assert.equal(heldAtDiscard, 0);
  } finally {
    flow.dispose();
    await deleteJobs();
    locks.uninstall();
    idb.uninstall();
  }
});

test("T3: 시작 답을 기다리는 동안 화면을 닫으면 지금처럼 답이 오자마자 정산하고 기록을 만들지 않는다 — 잠글 것이 없다", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  const start = deferred();
  const finished: string[] = [];
  const { flow, closeScreen } = await keptFlow({ startGate: start.gate, onFinish: (reason) => void finished.push(reason) });
  try {
    await waitFor(() => flow.getState().step === "starting");
    closeScreen();
    start.open();
    await flow.idle();
    await tick();
    assert.deepEqual(finished, ["cancel"]);
    assert.equal(idb.count("jobs"), 0);
    assert.equal(locks.held.size, 0);
  } finally {
    start.open();
    await flow.idle();
    await deleteJobs();
    locks.uninstall();
    idb.uninstall();
  }
});

test("T3: Web Locks 가 없는 브라우저에서도 오류 없이 닫힌다 — 도는 중 판단은 지금의 살아 있는 표시(90초) 그대로", async () => {
  const idb = installFakeIdb();
  const problem = deferred();
  const { flow, closeScreen } = await keptFlow({ gate: problem.gate });
  try {
    await waitFor(async () => idb.count("jobs") === 1 && flow.getState().step === "converting");
    closeScreen();
    assert.deepEqual(await checkBeforeReplace(fromHome(), realReplace), { kind: "busy" });
    problem.open();
    await flow.idle();
    await waitFor(async () => (await okCount()) === 2);
  } finally {
    problem.open();
    await flow.idle();
    await deleteJobs();
    idb.uninstall();
  }
});

// ------------------------------------------------------------------ 이 화면이 결과 화면으로 보여 준 결과에만 묻지 않는다(T4)

/**
 * 화면이 하는 그대로 — 시작 요청마다 흐름의 작업 번호를 적고(ConvertApp send), 화면이 흐름을 붙여 둔 동안 done 이 되면 '보여 줬다'(단계 효과).
 * attach: 화면이 흐름을 붙인다(돌려주는 함수는 다른 화면으로 떠남) · closeScreen: 계정을 몰라 화면만 닫는다(부팅).
 */
async function screenFlow(options: FakeServer = {}) {
  const results = createShownResults();
  const jobLock = keepableJobLock();
  let made: ReturnType<typeof startReal> | null = null;
  const deps = await realFlowDeps({
    ...options,
    onStart: (body) => {
      results.made(made!, body.request_id);
      return options.onStart?.(body);
    },
  });
  const flow = (made = startReal({ ...deps, lock: jobLock.lock }));
  const attach = () => {
    const react = () => {
      if (flow.getState().step === "done") results.show(flow);
    };
    const leave = flow.subscribe(react);
    react();
    return leave;
  };
  const closeScreen = () => {
    jobLock.keepUntil(flow.idle());
    flow.dispose();
  };
  return { flow, results, attach, closeScreen };
}
/** 직접 올리기의 저장 직전 확인 — 보여 준 적 있으면 save, 없으면 confirm(§4-3 화면) */
const directAfter = async (shown: ReadonlySet<string>) => (await checkBeforeReplace(fromDirect({ shown }), realReplace)).kind;
/** 화면 없이 끝까지 — 흐름과 결과 저장, 잠금 풀림까지 */
const settled = async (flow: ReturnType<typeof startReal>, locks: { held: Set<string> }) => {
  await flow.idle();
  await waitFor(async () => (await okCount()) === 2);
  await waitFor(() => locks.held.size === 0);
};

test("T4: 화면만 닫혀 아무도 못 본 결과는 이 탭이 만들었어도 묻는다 — 새 파일 직접 올리기와 [변환하기] 안내 모두", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  const problem = deferred();
  const openedAt = Date.now() - 1;
  const { flow, results, attach, closeScreen } = await screenFlow({ gate: problem.gate });
  try {
    const leave = attach();
    await waitFor(() => idb.count("jobs") === 1 && flow.getState().step === "converting");
    leave(); // 홈으로
    closeScreen(); // 돌아오며 /me 실패
    problem.open();
    await settled(flow, locks);
    assert.equal(results.ids.size, 0, "결과 화면을 본 적이 없다");
    assert.equal(await directAfter(results.ids), "confirm");
    assert.equal(await findResultElsewhere({ account: A, openedAt, shown: results.ids }, realReplace), (await loadLatestJob())!.id);
  } finally {
    problem.open();
    await flow.idle();
    await deleteJobs();
    locks.uninstall();
    idb.uninstall();
  }
});

test("T4: 결과 화면을 본 결과에는 묻지 않는다 — 다 됨 · [그만두기] 뒤에 본 것 · 하나도 못 바꾼 것", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  const failedReply = reply(200, { status: "failed", reason: "unreadable", retryable: false });
  try {
    for (const ending of ["finish", "cancel", "all-failed"] as const) {
      const problem = deferred();
      const openedAt = Date.now() - 1;
      const { flow, results, attach } = await screenFlow({ gate: problem.gate, onProblem: ending === "all-failed" ? () => failedReply : undefined });
      try {
        attach();
        await waitFor(() => flow.getState().step === "converting");
        assert.equal(results.ids.size, 0, `${ending}: 도는 중에는 아직 본 것이 아니다`);
        if (ending === "cancel") flow.cancel();
        problem.open();
        await flow.idle();
        assert.equal(flow.getState().step, "done", ending);
        await waitFor(() => locks.held.size === 0);
        assert.equal(results.ids.size, 1, ending);
        assert.equal(await directAfter(results.ids), "save", ending);
        assert.equal(await findResultElsewhere({ account: A, openedAt, shown: results.ids }, realReplace), null, ending);
      } finally {
        problem.open();
        await flow.idle();
        flow.dispose();
        await deleteJobs();
      }
    }
  } finally {
    locks.uninstall();
    idb.uninstall();
  }
});

test("T4: 변환 중 다른 화면에 다녀온 사람 — 나가 있는 동안 끝나면 아직 본 것이 아니고, 돌아와 결과 화면을 보면 본 것이다", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  const problem = deferred();
  const { flow, results, attach } = await screenFlow({ gate: problem.gate });
  try {
    const leave = attach();
    await waitFor(() => idb.count("jobs") === 1 && flow.getState().step === "converting");
    leave();
    problem.open();
    await settled(flow, locks);
    assert.equal(await directAfter(results.ids), "confirm", "아직 돌아오지 않았다");
    attach(); // 돌아와 붙는다(attach-kept)
    assert.equal(await directAfter(results.ids), "save");
  } finally {
    problem.open();
    await flow.idle();
    flow.dispose();
    await deleteJobs();
    locks.uninstall();
    idb.uninstall();
  }
});

test("T4: 다시 보낸 시작 요청 — 번호 불일치로 번호가 바뀌면 새 번호가, [다시 시도]는 같은 번호가 '보여 준 작업'이 된다(= 저장된 작업 번호)", async () => {
  for (const kind of ["mismatch", "retry"] as const) {
    const idb = installFakeIdb();
    const locks = installFakeLocks();
    const sent: string[] = [];
    const { flow, results, attach } = await screenFlow({
      onStart: (body) => {
        sent.push(body.request_id);
        if (sent.length > 1) return undefined;
        return kind === "mismatch" ? reply(409, { code: "request_mismatch" }) : null; // null: 네트워크 오류
      },
    });
    try {
      attach();
      await flow.idle();
      if (kind === "retry") {
        assert.equal(flow.getState().step, "stopped");
        assert.equal(results.ids.size, 0);
        flow.retryStart();
        await flow.idle();
      }
      assert.equal(flow.getState().step, "done", kind);
      assert.equal(sent.length, 2, kind);
      assert.equal(sent[0] === sent[1], kind === "retry", kind);
      assert.equal((await loadLatestJob())!.id, sent[1], `${kind}: 저장된 작업 번호`);
      assert.deepEqual([...results.ids], [sent[1]], kind);
    } finally {
      await flow.idle();
      flow.dispose();
      await deleteJobs();
      locks.uninstall();
      idb.uninstall();
    }
  }
});

test("T4: 지난 결과 카드로 연 결과도 보여 준 것이다 — 카드를 안 봤어도 연 뒤에는 새 파일에 묻지 않는다", async () => {
  const idb = installFakeIdb();
  const locks = installFakeLocks();
  const { flow, results } = await screenFlow();
  try {
    await settled(flow, locks); // 화면 없이 끝난 결과
    assert.equal(await directAfter(results.ids), "confirm");
    const last = (await loadLatestJob())!;
    const past = openPastFlow(last, (await loadJobImages(last))!, await realFlowDeps());
    results.made(past, last.id);
    results.show(past); // 지난 결과 화면은 열리면서 done 이다
    assert.equal(past.getState().step, "done");
    await past.idle();
    assert.equal(await directAfter(results.ids), "save");
    past.dispose();
  } finally {
    await flow.idle();
    flow.dispose();
    await deleteJobs();
    locks.uninstall();
    idb.uninstall();
  }
});

test("T4: createShownResults — 번호를 적기만 해서는 본 것이 아니고, 번호 없는 흐름은 보여 줘도 더하지 않으며, 흐름마다 따로다", () => {
  const results = createShownResults();
  const a = {};
  const b = {};
  results.show(a);
  assert.deepEqual([...results.ids], []);
  results.made(a, "j1");
  results.made(b, "j2");
  assert.deepEqual([...results.ids], []);
  results.show(a);
  assert.deepEqual([...results.ids], ["j1"]);
  results.made(a, "j3"); // 번호가 바뀌었다 — 다시 보여 주기 전에는 본 것이 아니다
  assert.deepEqual([...results.ids], ["j1"]);
  results.show(a);
  results.show(b);
  assert.deepEqual([...results.ids].sort(), ["j1", "j2", "j3"]);
});
