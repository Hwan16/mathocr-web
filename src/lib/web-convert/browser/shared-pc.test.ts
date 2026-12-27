// 공용 PC(학원 교무실 PC 등)에서 앞사람의 시험지·결과가 다음 사람에게 보이거나 남지 않게 하는 규칙(관문 3 재검수 P1~P4).
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  BROWSER_ACCOUNT_TIMEOUT_MS,
  browserAccountForStore,
  confirmedAccountId,
  hasForeignOwner,
  mayStoreUpload,
  ownerVerdict,
  resumableSession,
  resumeMode,
} from "../ownership.ts";
import { installFakeIdb } from "./fake-idb.ts";
import { deleteJobs, removeJob, saveJob, updateJob, type JobImages, type StoredJob } from "./job-store.ts";
import {
  ANON_SESSION_TTL_MS,
  appendSessionFiles,
  createSession,
  deleteAllSessions,
  isExpired,
  loadLatestSession,
  saveNewSession,
  updateSession,
  SESSION_TTL_MS,
  type StoredSession,
} from "./session-store.ts";
import { purgeForeignStored } from "./shared-pc.ts";
import { RESEND_COOLDOWN_STORAGE_KEY, clearResendCooldown, readStoredCooldown, startResendCooldown } from "../../resend-cooldown.ts";
import { readSignOutStamp, signedOutSince, SIGN_OUT_STAMP_KEY, wipeForSignOut, type WipeDeps } from "./sign-out.ts";
import { markUploadedHere, wasUploadedHere } from "./tab-marker.ts";

const HOUR = 60 * 60 * 1000;
const file = (name: string) => new File([new Uint8Array([1, 2, 3])], name, { type: "image/png" });

// ------------------------------------------------------------------ P1 서버가 로그인을 확인하지 않은 상태

test("P1: 서버가 로그인을 확인하지 않으면 로컬 쿠키의 계정 번호를 믿지 않는다", () => {
  // 쿠키(getSession)는 서버에서 무효화된 세션도 만료 전까지 앞사람 번호를 돌려준다
  assert.equal(confirmedAccountId(false, "앞사람"), null);
  assert.equal(confirmedAccountId(true, "앞사람"), "앞사람");
  assert.equal(confirmedAccountId(true, null), null);
  assert.equal(confirmedAccountId(true, undefined), null);
  // 그 결과 앞사람의 보관분은 숨고, 그 상태에서 올린 것(주인 없음)만 보인다
  assert.equal(ownerVerdict("앞사람", confirmedAccountId(false, "앞사람")), "hide");
  assert.equal(ownerVerdict(null, confirmedAccountId(false, "앞사람")), "show");
});

// ------------------------------------------------------------------ P2 남의 보관분은 화면 분기와 상관없이 지운다

test("남의 보관 여부: 확인된 계정과 다른 주인이 하나라도 있을 때만", () => {
  assert.equal(hasForeignOwner("b", ["a", null]), true);
  assert.equal(hasForeignOwner("b", [null, undefined]), false); // 주인 없음은 남이 아니다
  assert.equal(hasForeignOwner("b", ["b"]), false);
  assert.equal(hasForeignOwner(null, ["a"]), false); // 계정을 모르면 지우지 않는다(숨기기만)
  assert.equal(hasForeignOwner("b", []), false);
});

const session = (id: string, accountId: string | null): StoredSession => ({
  id,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  kind: "photos",
  name: "시험지",
  pageCount: 1,
  files: [],
  accountId,
});
const job = (id: string, accountId: string | null): StoredJob => ({
  id,
  accountId,
  createdAt: Date.now(),
  heartbeatAt: Date.now(),
  fileName: "x.pdf",
  conversionId: "c",
  items: [],
  finished: true,
  stop: null,
  settlement: null,
  fileBox: null,
});

async function seed(sessionOwner: string | null, jobOwner: string | null) {
  const idb = installFakeIdb();
  await saveNewSession({ id: "s1", kind: "photos", name: "시험지", pageCount: 1, accountId: sessionOwner }, [file("a.png")]);
  idb.stores.get("jobs")!.set("j1", { ...job("j1", jobOwner) } as unknown as Record<string, unknown>);
  idb.stores.get("jobBlobs")!.set("j1:0:image", { key: "j1:0:image", data: new ArrayBuffer(3) });
  return idb;
}
const counts = (idb: ReturnType<typeof installFakeIdb>) => ["sessions", "blobs", "jobs", "jobBlobs"].map((name) => idb.count(name));

test("P2: 다른 계정이 확인되면 앞사람의 시험지·결과를 네 저장소 모두 비운다", async () => {
  const idb = await seed("a", "a");
  assert.deepEqual(counts(idb), [1, 1, 1, 1]);
  try {
    assert.equal(await purgeForeignStored("b"), "purged");
    assert.deepEqual(counts(idb), [0, 0, 0, 0]);
  } finally {
    idb.uninstall();
  }
});

test("P2: 앞사람의 결과만 남았어도(시험지는 주인 없음) 모두 비운다 — 남의 흔적이 있으면 통째로", async () => {
  const idb = await seed(null, "a");
  try {
    assert.equal(await purgeForeignStored("b"), "purged");
    assert.deepEqual(counts(idb), [0, 0, 0, 0]);
  } finally {
    idb.uninstall();
  }
});

test("P2: 같은 계정이거나, 계정을 모르면(숨기기만) 지우지 않는다", async () => {
  const idb = await seed("a", "a");
  try {
    assert.equal(await purgeForeignStored("a"), "clean");
    assert.equal(await purgeForeignStored(null), "clean");
    assert.deepEqual(counts(idb), [1, 1, 1, 1]);
  } finally {
    idb.uninstall();
  }
});

test("D-6: 목록은 읽었는데 지우기가 실패하면 'purged' 가 아니라 'unknown' — 남의 흔적이 남아 있을 수 있다(지웠다고 믿지 않는다)", async () => {
  const idb = await seed("a", "a");
  try {
    idb.failWrites = true;
    assert.equal(await purgeForeignStored("b"), "unknown");
    assert.deepEqual(counts(idb), [1, 1, 1, 1], "지우지 못했다");
    // 저장소가 풀린 뒤 다시 확인하면 그때 지운다
    idb.failWrites = false;
    assert.equal(await purgeForeignStored("b"), "purged");
    assert.deepEqual(counts(idb), [0, 0, 0, 0]);
  } finally {
    idb.uninstall();
  }
});

test("D-6: 시험지·결과 지우기는 지웠는지를 알려 준다(true = 지웠다, false = 못 지웠다)", async () => {
  const idb = await seed("a", "a");
  try {
    idb.failWrites = true;
    assert.equal(await deleteAllSessions(), false);
    assert.equal(await deleteJobs(), false);
    assert.deepEqual(counts(idb), [1, 1, 1, 1]);
    idb.failWrites = false;
    assert.equal(await deleteAllSessions(), true);
    assert.equal(await deleteJobs(), true);
    assert.deepEqual(counts(idb), [0, 0, 0, 0]);
  } finally {
    idb.uninstall();
  }
});

test("D-4: removeJob 은 그 작업의 기록·사진(그림·원본·줄인 사진 포함)만 지우고 다른 작업은 남긴다", async () => {
  const idb = installFakeIdb();
  try {
    const bytes = new Uint8Array([1, 2, 3]);
    const images: JobImages[] = [
      { image: bytes, figures: [bytes, bytes], upload: bytes, original: bytes },
      { image: bytes, figures: [], upload: null, original: null },
    ];
    await saveJob(job("old", "a"), images);
    // 쓴 열쇠: 0쪽(image·figure0·figure1·upload·original) + 1쪽(image)
    assert.deepEqual([...idb.stores.get("jobBlobs")!.keys()].sort(), [
      "old:0:figure0",
      "old:0:figure1",
      "old:0:image",
      "old:0:original",
      "old:0:upload",
      "old:1:image",
    ]);
    // 다른 사람의 새 작업이 저장소에 있다 — 늦게 끝난 앞 작업의 정리가 이것을 지우면 안 된다
    // (saveJob 은 저장소를 먼저 비우므로 old 를 쓴 '뒤에' 직접 심는다 — 그래야 removeJob 이 old 를 실제로 지우는지가 시험된다)
    idb.stores.get("jobs")!.set("new", { ...job("new", "b") } as Record<string, unknown>);
    idb.stores.get("jobBlobs")!.set("new:0:image", { key: "new:0:image", data: bytes });
    assert.equal(await removeJob("old", images), true);
    // 지운 직후 그 작업의 기록·사진 열쇠가 0개 — 열쇠 종류(image·figureN·upload·original) 어느 하나라도 빠뜨리면 여기서 남는다
    assert.deepEqual([...idb.stores.get("jobBlobs")!.keys()].filter((k) => k.startsWith("old:")), [], "old 의 사진 열쇠가 남았다");
    assert.deepEqual([...idb.stores.get("jobs")!.keys()].filter((k) => k === "old"), [], "old 작업 기록이 남았다");
    assert.deepEqual([...idb.stores.get("jobs")!.keys()], ["new"]);
    assert.deepEqual([...idb.stores.get("jobBlobs")!.keys()], ["new:0:image"]);
    // 저장소 오류면 false
    idb.failWrites = true;
    assert.equal(await removeJob("new", [{ image: bytes, figures: [], upload: null, original: null }]), false);
  } finally {
    idb.uninstall();
  }
});

test("D-4: removeJob 이 빠뜨리는 사진 열쇠가 없다 — 그림 3개·upload·original 이 있는 쪽, 없는 쪽이 섞여도 saveJob 직후 removeJob 하면 0개", async () => {
  const idb = installFakeIdb();
  try {
    const bytes = new Uint8Array([9, 8, 7]);
    const images: JobImages[] = [
      { image: bytes, figures: [bytes, bytes, bytes], upload: bytes, original: bytes },
      { image: bytes, figures: [bytes], upload: null, original: bytes },
      { image: bytes, figures: [], upload: bytes, original: null },
      { image: bytes, figures: [], upload: null, original: null },
    ];
    await saveJob(job("j", "a"), images);
    assert.equal(idb.count("jobs"), 1);
    assert.equal(idb.count("jobBlobs"), 5 + 3 + 3 + 1);
    assert.equal(await removeJob("j", images), true);
    assert.deepEqual([idb.count("jobs"), idb.count("jobBlobs")], [0, 0]);
  } finally {
    idb.uninstall();
  }
});

test("D-3: 새로 올린 시험지를 보관해도 되는 때 — 서버가 '로그인+계정 번호'를 확인했거나, 서버는 '로그아웃'이라는데 쿠키도 로그인 정보가 없다고 확인될 때만(fail-closed)", () => {
  // 표: [서버 /me 상태, 서버가 확인한 계정 번호, 브라우저 쿠키의 로그인(null=없음·문자열=있음·undefined=확인 실패), 보관해도 되나, 이유]
  type Cookie = string | null | undefined;
  const table: Array<[Parameters<typeof mayStoreUpload>[0], string | null | undefined, Cookie, boolean, string]> = [
    // 서버가 로그인과 번호를 확인 — 쿠키는 보지 않는다(번호는 서버가 준 것만 믿는다)
    ["ok", "a", "a", true, "로그인·계정 번호 확인됨 — 그 계정의 보관분"],
    ["ok", "a", null, true, "서버가 확인했으면 쿠키 상태와 무관"],
    ["ok", "a", undefined, true, "서버가 확인했으면 쿠키 확인 실패와 무관"],
    ["ok", null, "a", false, "로그인은 했다는데 번호가 없다(서버 회귀·옛 서버) — 주인 없음으로 쌓이면 방문자에게 파일 이름이 보일 수 있다"],
    ["ok", undefined, null, false, "번호 없음(undefined)"],
    ["ok", "", null, false, "번호 없음(빈 문자열)"],
    // 서버가 로그아웃이라고 함 — 쿠키까지 '로그인 정보 없음'일 때만 진짜 비로그인
    ["logged_out", null, null, true, "서버도 쿠키도 로그아웃 — 로그인 전 업로드 1시간 보관은 그대로(가입하러 다녀오는 흐름)"],
    ["logged_out", null, "a", false, "서버는 401 인데 쿠키에는 로그인 세션이 있다 — 인증 서버 장애(getUser 오류=null)일 수 있다: 로그인 회원의 시험지가 주인 없음으로 남으면 다음 방문자에게 보인다"],
    ["logged_out", null, undefined, false, "쿠키 확인 실패 — 로그인한 회원일 수 있으니 저장하지 않는 쪽"],
    // 서버 확인 실패·상태 모름
    ["error", null, null, false, "서버 확인 실패(순간 장애·네트워크) — 로그인한 회원일 수 있다: 공용 PC 에서 주인 없음으로 남으면 다음 방문자에게 보인다"],
    ["error", "a", "a", false, "확인 실패면 번호가 있어도(낡은 값) 믿지 않는다"],
    [undefined, null, null, false, "아직 서버 상태를 모름"],
    [null, null, null, false, "아직 서버 상태를 모름(null)"],
  ];
  for (const [status, accountId, browserAccount, expected, why] of table) {
    assert.equal(
      mayStoreUpload(status, accountId, browserAccount),
      expected,
      `${String(status)} / 서버번호 ${JSON.stringify(accountId)} / 쿠키 ${JSON.stringify(browserAccount)} — ${why}`,
    );
  }
});

test("D-3: 쿠키 상태를 안 주면(빠뜨리면) 서버가 로그아웃이라도 보관하지 않는다 — 인수를 잊은 호출이 조용히 열려 버리지 않게", () => {
  // @ts-expect-error 세 번째 인수는 필수다
  assert.equal(mayStoreUpload("logged_out", null), false);
});

// ---- 업로드 때 쿠키 로그인 확인(browserAccountForStore) — 필요할 때만, 오래 기다리지 않고

test("D-3(쿠키 확인): 서버가 '로그아웃'이라 했을 때만 쿠키를 읽는다 — ok·error·상태 모름에서는 읽지 않아 업로드가 인증 서버를 기다리지 않는다", async () => {
  for (const status of ["ok", "error", null, undefined] as const) {
    let reads = 0;
    const result = await browserAccountForStore(status, async () => {
      reads++;
      return "cookie-user";
    });
    assert.equal(reads, 0, `${String(status)}: 쿠키 확인을 부르지 않는다`);
    assert.equal(result, undefined, `${String(status)}: 읽지 않았으니 '모름'(undefined)`);
  }
  let reads = 0;
  assert.equal(
    await browserAccountForStore("logged_out", async () => {
      reads++;
      return null;
    }),
    null,
    "logged_out 이면 읽은 값을 그대로",
  );
  assert.equal(reads, 1);
  assert.equal(await browserAccountForStore("logged_out", async () => "cookie-user"), "cookie-user");
  assert.equal(await browserAccountForStore("logged_out", async () => undefined), undefined);
});

test("D-3(쿠키 확인): 이 함수를 거쳐도 보관 판정표는 그대로다 — 서버 상태 × 계정 번호 × 쿠키 모든 조합이 쿠키를 직접 넘긴 것과 같다", async () => {
  const statuses = ["ok", "logged_out", "error", null, undefined] as const;
  const accounts = ["a", null, undefined, ""] as const;
  const cookies = ["a", null, undefined] as const;
  for (const status of statuses) {
    for (const accountId of accounts) {
      for (const cookie of cookies) {
        const viaHelper = mayStoreUpload(status, accountId, await browserAccountForStore(status, async () => cookie));
        assert.equal(viaHelper, mayStoreUpload(status, accountId, cookie), `${String(status)} / ${JSON.stringify(accountId)} / 쿠키 ${JSON.stringify(cookie)}`);
      }
    }
  }
});

test("D-3(쿠키 확인): 쿠키 확인이 응답하지 않으면 시간 안에 포기하고(undefined) 저장하지 않는다 — 인증 서버가 안 닿아도 업로드가 멈추지 않는다", async () => {
  assert.ok(BROWSER_ACCOUNT_TIMEOUT_MS >= 2000 && BROWSER_ACCOUNT_TIMEOUT_MS <= 3000, "제한 시간은 2~3초");
  const never = new Promise<string | null | undefined>(() => {});
  const started = Date.now();
  const result = await browserAccountForStore("logged_out", () => never, 40);
  assert.equal(result, undefined, "시간 안에 못 읽으면 '모름'");
  assert.ok(Date.now() - started < 1500, "제한 시간만 기다린다");
  assert.equal(mayStoreUpload("logged_out", null, result), false, "모르면 보관하지 않는다(메모리로만 진행)");
});

test("D-3(쿠키 확인): 제한 시간 뒤에 늦게 온 답·오류는 이미 내린 결정을 바꾸지도 오류를 내지도 않는다 — 읽기가 던져도 '모름'", async () => {
  let lateResolve!: (value: string | null) => void;
  const late = new Promise<string | null>((resolve) => (lateResolve = resolve));
  const result = await browserAccountForStore("logged_out", () => late, 20);
  assert.equal(result, undefined);
  lateResolve(null); // 늦게 '로그인 정보 없음'이 와도 이미 포기했다
  let lateReject!: (error: Error) => void;
  const failing = new Promise<string | null>((_, reject) => (lateReject = reject));
  assert.equal(await browserAccountForStore("logged_out", () => failing, 20), undefined);
  lateReject(new Error("늦은 오류")); // 처리되지 않은 거부로 번지지 않는다
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(await browserAccountForStore("logged_out", async () => Promise.reject(new Error("읽기 실패"))), undefined, "읽기 오류는 '모름'");
  assert.equal(
    await browserAccountForStore("logged_out", () => {
      throw new Error("동기 오류");
    }),
    undefined,
    "동기로 던져도 '모름'",
  );
});

test("D-3(쿠키 확인): 제때 끝났으면 타이머를 남기지 않는다(clearTimeout) — 긴 제한 시간을 줘도 프로세스가 붙잡히지 않는다", async () => {
  const timers = () => process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
  const before = timers();
  assert.equal(await browserAccountForStore("logged_out", async () => null, 600_000), null);
  assert.equal(timers(), before, "읽기가 끝나면 제한 시간 타이머를 정리한다");
  assert.equal(await browserAccountForStore("logged_out", async () => Promise.reject(new Error("x")), 600_000), undefined);
  assert.equal(timers(), before, "오류로 끝나도 정리한다");
  assert.equal(await browserAccountForStore("ok", async () => null, 600_000), undefined);
  assert.equal(timers(), before, "읽지 않는 경우엔 타이머를 만들지도 않는다");
});

test("D-5: 메모리로만 둔 시험지(파일 없는 세션)는 [이어서 하기] 카드로 돌려주지 않는다 — 누르면 '빈 파일' 오류로 시험지를 잃는다", () => {
  const stored = { id: "s", files: [{ key: "s:0", name: "a.png", type: "image/png" }] };
  const memory = { id: "m", files: [] };
  assert.equal(resumableSession(stored), stored, "저장소에 파일이 있는 세션은 그대로");
  assert.equal(resumableSession(memory), null, "파일 없는 세션(메모리로만)");
  assert.equal(resumableSession(null), null);
  assert.equal(resumableSession(undefined), null);
});

test("D-3: 보관하지 않는 새 시험지는 저장소를 열지도 쓰지도 않고, 이어 붙이기·고치기도 저장소에 새지 않는다 — 화면 메모리로만 진행", async () => {
  const idb = installFakeIdb();
  try {
    const session = await createSession({ id: "s-mem", kind: "photos", name: "메모리 시험지", pageCount: 1, accountId: null }, [file("a.png")], { store: false });
    assert.equal(session.id, "s-mem");
    assert.equal(session.name, "메모리 시험지");
    assert.deepEqual(session.files, []);
    assert.equal(idb.opens, 0, "저장소를 열지도 않는다");
    // 로그인 확인 뒤 주인을 적거나(updateSession) 사진을 더 붙여도(appendSessionFiles) 저장소에 쓰이지 않는다 — 없는 세션은 되살리지 않는다
    await updateSession({ ...session, accountId: "a", pendingSignup: true });
    const appended = await appendSessionFiles(session, [file("b.png")], 2, "메모리 시험지 2");
    assert.equal(appended.pageCount, 2);
    assert.deepEqual(counts(idb), [0, 0, 0, 0]);
    assert.equal(await loadLatestSession(), null, "다시 열어도 이어서 하기 카드가 없다");
    // 저장하는 쪽은 그대로 쓴다
    const stored = await createSession({ id: "s-db", kind: "photos", name: "보관 시험지", pageCount: 1, accountId: "a" }, [file("c.png")], { store: true });
    assert.equal(stored.files.length, 1);
    assert.deepEqual([idb.count("sessions"), idb.count("blobs")], [1, 1]);
  } finally {
    idb.uninstall();
  }
});

test("D-3(쓰기 실패): 보관하려 했는데 쓰기가 실패하면(용량 초과 등) 파일 목록 없는 세션을 돌려준다 — 메모리 세션과 같게 이 탭에서 계속, [이어서 하기] 카드는 생기지 않는다", async () => {
  const idb = installFakeIdb();
  try {
    idb.failWrites = true;
    const failed = await createSession({ id: "s-fail", kind: "photos", name: "쓰기 실패", pageCount: 1, accountId: "a" }, [file("a.png")], { store: true });
    assert.equal(failed.id, "s-fail", "세션 자체는 돌려준다(이 탭에서 계속)");
    assert.equal(failed.name, "쓰기 실패");
    assert.equal(failed.accountId, "a");
    assert.deepEqual(failed.files, [], "저장소에 없는 파일을 목록에 올리지 않는다");
    assert.equal(resumableSession(failed), null, "파일 없는 세션 — 올리기 화면으로 돌아가도 카드로 두지 않는다");
    assert.deepEqual(counts(idb), [0, 0, 0, 0]);
    assert.equal(await loadLatestSession(), null, "다시 열어도 이어서 하기 카드가 없다");
    // saveNewSession 도 같다
    const direct = await saveNewSession({ id: "s-fail2", kind: "photos", name: "쓰기 실패 2", pageCount: 1, accountId: null }, [file("b.png")]);
    assert.deepEqual(direct.files, []);
    assert.equal(resumableSession(direct), null);
    // 쓰기가 되는 상태에서는 그대로 — 파일 목록이 저장소 기록과 같다
    idb.failWrites = false;
    const stored = await createSession({ id: "s-ok", kind: "photos", name: "보관", pageCount: 2, accountId: "a" }, [file("c.png"), file("d.png")], { store: true });
    assert.equal(stored.files.length, 2);
    assert.equal(resumableSession(stored), stored);
    assert.deepEqual([idb.count("sessions"), idb.count("blobs")], [1, 2]);
    const loaded = await loadLatestSession();
    assert.equal(loaded?.id, "s-ok");
    assert.deepEqual(loaded?.files, stored.files, "저장소에 기록된 파일 목록이 돌려준 것과 같다");
  } finally {
    idb.uninstall();
  }
});

test("D-3(쓰기 실패): 사진을 더 올리다 쓰기가 실패해도 돌려주는 파일 목록은 저장소에 실제로 있는 것뿐이다", async () => {
  const idb = installFakeIdb();
  try {
    const stored = await createSession({ id: "s-photos", kind: "photos", name: "사진", pageCount: 1, accountId: "a" }, [file("a.png")], { store: true });
    assert.equal(stored.files.length, 1);
    idb.failWrites = true;
    const appended = await appendSessionFiles(stored, [file("b.png")], 2, "사진 2");
    assert.equal(appended.files.length, 1, "붙이지 못한 사진은 목록에 없다");
    assert.equal(appended.pageCount, 2, "화면 상태(쪽 수·이름)는 이 탭에서 계속된다");
    idb.failWrites = false;
    assert.equal((await loadLatestSession())?.files.length, 1, "저장소에도 처음 사진 하나뿐");
    // 메모리로만 둔 세션에 붙여도 파일 목록은 계속 비어 있다
    const memory = await createSession({ id: "s-mem2", kind: "photos", name: "메모리", pageCount: 1, accountId: null }, [file("m.png")], { store: false });
    assert.deepEqual((await appendSessionFiles(memory, [file("n.png")], 2, "메모리 2")).files, []);
  } finally {
    idb.uninstall();
  }
});

// ------------------------------------------------------------------ P3 주인 없는 시험지

test("P3: 주인 없는 시험지는 1시간, 회원이 올린 것은 7일", () => {
  assert.equal(ANON_SESSION_TTL_MS, HOUR);
  assert.equal(SESSION_TTL_MS, 7 * 24 * HOUR);
  const created = 1_000_000;
  assert.equal(isExpired({ createdAt: created, accountId: null }, created + HOUR - 1), false);
  assert.equal(isExpired({ createdAt: created, accountId: null }, created + HOUR + 1), true);
  assert.equal(isExpired({ createdAt: created, accountId: undefined }, created + 2 * HOUR), true);
  assert.equal(isExpired({ createdAt: created, accountId: "a" }, created + 2 * HOUR), false);
  assert.equal(isExpired({ createdAt: created, accountId: "a" }, created + 7 * 24 * HOUR + 1), true);
});

test("P3: 1시간 지난 주인 없는 시험지는 다음에 열 때 지우고, 회원 것은 남긴다", async () => {
  const idb = installFakeIdb();
  try {
    await saveNewSession({ id: "anon", kind: "photos", name: "남의 시험지", pageCount: 1, accountId: null }, [file("a.png")]);
    const now = Date.now();
    assert.equal((await loadLatestSession(now + HOUR - 60_000))?.id, "anon");
    assert.equal(await loadLatestSession(now + HOUR + 60_000), null);
    assert.deepEqual([idb.count("sessions"), idb.count("blobs")], [0, 0]);

    await saveNewSession({ id: "mine", kind: "photos", name: "내 시험지", pageCount: 1, accountId: "a" }, [file("b.png")]);
    assert.equal((await loadLatestSession(Date.now() + 3 * 24 * HOUR))?.id, "mine");
  } finally {
    idb.uninstall();
  }
});

test("P3: 자동으로 이어 가는 것은 로그인이 확인됐고 같은 탭에서 올린 시험지일 때만 — 그 밖엔 눌러야 이어 간다", () => {
  assert.equal(resumeMode({ serverLoggedIn: true, pendingSignup: true, uploadedHere: true }), "continue");
  assert.equal(resumeMode({ serverLoggedIn: true, pendingSignup: true, uploadedHere: false }), "card"); // 새 탭(인증 링크)
  assert.equal(resumeMode({ serverLoggedIn: true, pendingSignup: false, uploadedHere: true }), "card");
  assert.equal(resumeMode({ serverLoggedIn: false, pendingSignup: true, uploadedHere: true }), "card");
});

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
}

test("P3: 같은 탭 표시 — 표시한 시험지 번호와 같을 때만 '같은 탭'", () => {
  const tab = memoryStorage();
  assert.equal(wasUploadedHere("s1", tab), false);
  markUploadedHere("s1", tab);
  assert.equal(wasUploadedHere("s1", tab), true);
  assert.equal(wasUploadedHere("s2", tab), false);
  markUploadedHere("s2", tab); // 새로 올리면 앞의 표시는 대신된다
  assert.equal(wasUploadedHere("s1", tab), false);
  // 탭 저장소를 못 쓰면(막힘) 같은 탭으로 보지 않는다 — 카드를 보여 주는 쪽이 안전
  const broken = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {},
  };
  assert.equal(wasUploadedHere("s1", broken), false);
  assert.doesNotThrow(() => markUploadedHere("s1", broken));
});

// ------------------------------------------------------------------ P4 다른 탭 로그아웃·겹친 쓰기

function wipeFake() {
  const storage = memoryStorage();
  const deps: WipeDeps = { clear: async () => true, storage: () => storage, announce: () => {} };
  return { deps, storage };
}

test("P4: 로그아웃하면 '로그아웃 표시'를 남겨 BroadcastChannel 이 없는 탭도 알아챈다", async () => {
  const { deps, storage } = wipeFake();
  const seen = readSignOutStamp(storage);
  assert.equal(seen, null);
  await wipeForSignOut(deps);
  const first = readSignOutStamp(storage);
  assert.ok(first, "표시가 남아야 한다");
  assert.equal(storage.getItem(SIGN_OUT_STAMP_KEY), first);
  assert.equal(signedOutSince(seen, first), true);
  assert.equal(signedOutSince(first, first), false);
  // 두 번째 로그아웃도 값이 달라 이벤트가 난다(같은 값이면 storage 이벤트가 나지 않는다)
  await wipeForSignOut(deps);
  assert.notEqual(readSignOutStamp(storage), first);
  assert.equal(signedOutSince(first, readSignOutStamp(storage)), true);
  assert.equal(signedOutSince(null, null), false);
});

test("P4: 사진을 더 올리는 중에 시험지가 지워졌으면(로그아웃) 되살려 쓰지 않는다", async () => {
  const idb = installFakeIdb();
  try {
    const saved = await saveNewSession({ id: "s1", kind: "photos", name: "시험지", pageCount: 1, accountId: "a" }, [file("a.png")]);
    // 다른 탭의 로그아웃이 지움
    idb.stores.get("sessions")!.clear();
    idb.stores.get("blobs")!.clear();
    const next = await appendSessionFiles(saved, [file("b.png")], 2, "시험지");
    assert.deepEqual([idb.count("sessions"), idb.count("blobs")], [0, 0], "지운 시험지에 다시 쓰면 앞사람 사진이 되살아난다");
    // 화면 쪽 값은 그대로 이어 간다(저장만 하지 않음)
    assert.equal(next.pageCount, 2);
  } finally {
    idb.uninstall();
  }
});

test("P4: 시험지가 남아 있으면 사진을 붙인다", async () => {
  const idb = installFakeIdb();
  try {
    const saved = await saveNewSession({ id: "s1", kind: "photos", name: "시험지", pageCount: 1, accountId: "a" }, [file("a.png")]);
    const next = await appendSessionFiles(saved, [file("b.png")], 2, "시험지");
    assert.equal(next.files.length, 2);
    assert.deepEqual([idb.count("sessions"), idb.count("blobs")], [1, 2]);
  } finally {
    idb.uninstall();
  }
});

// ------------------------------------------------------------------ C3 인증 메일 재발송 쿨다운(이메일 평문)이 공용 PC 에 남지 않게

test("C3: 재발송 쿨다운은 이메일 평문이 든 localStorage 값이라 — 기한 안에서는 그대로 동작한다", () => {
  const storage = memoryStorage();
  const now = 1_000_000;
  startResendCooldown("  Teacher@Example.com ", 60, storage, now);
  assert.deepEqual(readStoredCooldown(storage, now + 10_000), { email: "teacher@example.com", until: now + 60_000 }, "기한 안: 쿨다운이 이어진다");
  assert.notEqual(storage.getItem(RESEND_COOLDOWN_STORAGE_KEY), null, "기한 안에서는 값을 지우지 않는다");
});

test("C3: 기한이 지난 값은 읽을 때 지운다(이메일 평문이 기한 뒤에도 남지 않게)", () => {
  const storage = memoryStorage();
  const now = 1_000_000;
  startResendCooldown("teacher@example.com", 60, storage, now);
  assert.equal(readStoredCooldown(storage, now + 60_001), null);
  assert.equal(storage.getItem(RESEND_COOLDOWN_STORAGE_KEY), null, "읽는 순간 지워진다");
});

test("C3: 모양이 틀렸거나 터무니없이 먼 미래의 값도 읽을 때 지운다", () => {
  const now = 1_000_000;
  for (const raw of ["not json", JSON.stringify({ email: 1, until: now }), JSON.stringify({ email: "a@b.c" }), JSON.stringify({ email: "a@b.c", until: now + 24 * 60 * 60 * 1000 })]) {
    const storage = memoryStorage();
    storage.setItem(RESEND_COOLDOWN_STORAGE_KEY, raw);
    assert.equal(readStoredCooldown(storage, now), null, raw);
    assert.equal(storage.getItem(RESEND_COOLDOWN_STORAGE_KEY), null, `지워진다: ${raw}`);
  }
});

test("C3: 로그아웃하면 재발송 쿨다운 값(이메일 평문)이 지워진다 — 저장소 지우기가 실패해도", async () => {
  for (const cleared of [true, false]) {
    const storage = memoryStorage();
    startResendCooldown("teacher@example.com", 60, storage, Date.now());
    assert.notEqual(storage.getItem(RESEND_COOLDOWN_STORAGE_KEY), null, "준비");
    const deps: WipeDeps = { clear: async () => cleared, storage: () => storage, announce: () => {} };
    await wipeForSignOut(deps);
    assert.equal(storage.getItem(RESEND_COOLDOWN_STORAGE_KEY), null, `IndexedDB 지우기=${cleared}`);
  }
});

// L6(2026-12-15 법무 재검수): 카운트다운이 0이 되는 순간 저장된 값을 지운다 — 다음에 읽힐 때까지 이메일 평문이 남아 있지 않게.

test("L6: 카운트다운이 끝나면 그 이메일의 저장값을 지운다(기한이 아직 조금 남아 있어도)", () => {
  const storage = memoryStorage();
  const now = 1_000_000;
  startResendCooldown("Teacher@Example.com", 60, storage, now);
  // 화면 타이머는 1초 틱이라 기록된 기한(until)보다 조금 일찍 0이 될 수 있다 — 읽기만으로는 안 지워지는 순간
  clearResendCooldown("  teacher@EXAMPLE.com ", storage, now + 59_500);
  assert.equal(storage.getItem(RESEND_COOLDOWN_STORAGE_KEY), null, "끝난 쿨다운의 이메일 평문이 남지 않는다");
});

test("L6: 다른 이메일의 아직 진행 중인 쿨다운은 지우지 않는다(주소를 바꿔 입력한 경우)", () => {
  const storage = memoryStorage();
  const now = 1_000_000;
  startResendCooldown("other@example.com", 60, storage, now);
  clearResendCooldown("teacher@example.com", storage, now + 10_000);
  assert.deepEqual(readStoredCooldown(storage, now + 10_000), { email: "other@example.com", until: now + 60_000 });
});

test("L6: 기한이 이미 지났거나 모양이 이상한 값은 어느 이메일로 불러도 지운다 · 값이 없거나 저장소를 못 써도 던지지 않는다", () => {
  const now = 1_000_000;
  const expired = memoryStorage();
  startResendCooldown("other@example.com", 60, expired, now);
  clearResendCooldown("teacher@example.com", expired, now + 61_000);
  assert.equal(expired.getItem(RESEND_COOLDOWN_STORAGE_KEY), null, "기한 지난 값");
  const junk = memoryStorage();
  junk.setItem(RESEND_COOLDOWN_STORAGE_KEY, "not json");
  clearResendCooldown("teacher@example.com", junk, now);
  assert.equal(junk.getItem(RESEND_COOLDOWN_STORAGE_KEY), null, "이상한 값");
  assert.doesNotThrow(() => clearResendCooldown("teacher@example.com", memoryStorage(), now), "값 없음");
  assert.doesNotThrow(() => clearResendCooldown("teacher@example.com", null, now), "저장소 없음");
  const broken = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  assert.doesNotThrow(() => clearResendCooldown("teacher@example.com", broken, now), "저장소 막힘");
});

// ── §4(12-26) 정답은 변환 기록(jobs)의 한 필드 — 기록이 지워지는 길(다른 계정·로그아웃·새 업로드)에서 같이 사라져야 한다 ──
const SECRET_ANSWER = "남의정답-4242";
const answered = (id: string, accountId: string | null): StoredJob => ({
  ...job(id, accountId),
  items: [{ state: "ok", figureCount: 0, problem: { number: 1, elements: [{ type: "text", content: "가" }] } }],
  answers: [{ kind: "short", text: SECRET_ANSWER }],
});
const jobsText = (idb: ReturnType<typeof installFakeIdb>) => JSON.stringify([...idb.stores.get("jobs")!.values()]);

test("§4: 정답이 든 앞사람의 변환 기록은 다른 계정이 확인되면 정답까지 같이 지워진다", async () => {
  const idb = installFakeIdb();
  try {
    await saveJob(answered("j1", "a"), [{ image: new Uint8Array([1]), figures: [], upload: null, original: null }]);
    assert.ok(jobsText(idb).includes(SECRET_ANSWER), "정답이 기록에 적혀 있다");
    assert.equal(await purgeForeignStored("a"), "clean", "같은 계정이면 그대로");
    assert.ok(jobsText(idb).includes(SECRET_ANSWER));
    assert.equal(await purgeForeignStored("b"), "purged");
    assert.equal(idb.count("jobs"), 0);
    assert.equal(jobsText(idb).includes(SECRET_ANSWER), false);
  } finally {
    idb.uninstall();
  }
});

test("§4: 로그아웃 지우기(deleteJobs)와 새 업로드(saveJob 이 이전 기록을 비움)에서도 정답이 남지 않는다", async () => {
  const idb = installFakeIdb();
  try {
    const images: JobImages[] = [{ image: new Uint8Array([1]), figures: [], upload: null, original: null }];
    await saveJob(answered("j1", "a"), images);
    assert.equal(await deleteJobs(), true);
    assert.equal(jobsText(idb).includes(SECRET_ANSWER), false);

    await saveJob(answered("j2", "a"), images);
    await saveJob({ ...job("j3", "a"), items: [] }, images); // 같은 계정이 새로 변환 — 앞 기록(과 그 정답)은 비워진다
    assert.deepEqual([...idb.stores.get("jobs")!.keys()], ["j3"]);
    assert.equal(jobsText(idb).includes(SECRET_ANSWER), false);
  } finally {
    idb.uninstall();
  }
});

test("§4: 정답을 고쳐 적는 updateJob 은 지워진 기록을 정답으로 되살리지 않는다", async () => {
  const idb = installFakeIdb();
  try {
    const images: JobImages[] = [{ image: new Uint8Array([1]), figures: [], upload: null, original: null }];
    await saveJob(answered("j1", "a"), images);
    await deleteJobs(); // 로그아웃
    await updateJob(answered("j1", "a")); // 늦게 도착한 정답 쓰기(0.4초 뒤 저절로 적기)
    assert.equal(idb.count("jobs"), 0);
    assert.equal(jobsText(idb).includes(SECRET_ANSWER), false);
  } finally {
    idb.uninstall();
  }
});

test("§4: updateJob 은 정답을 새 값으로 바꾸고, 다른 탭이 보관한 파일함 기록(정답 열쇠 포함)은 남긴다", async () => {
  const idb = installFakeIdb();
  try {
    const images: JobImages[] = [{ image: new Uint8Array([1]), figures: [], upload: null, original: null }];
    await saveJob({ ...answered("j1", "a"), answers: [null] }, images);
    // 다른 탭이 파일함에 보관했다(정답이 없던 때의 파일)
    const rows = idb.stores.get("jobs")!;
    rows.set("j1", { ...(rows.get("j1") as object), fileBox: { id: "f1", expiresAt: "2027-01-01T00:00:00Z", answersKey: "[null]" } });
    await updateJob({ ...answered("j1", "a"), answers: [{ kind: "mc", text: "3" }] });
    const stored = rows.get("j1") as unknown as StoredJob;
    assert.deepEqual(stored.answers, [{ kind: "mc", text: "3" }]);
    assert.deepEqual(stored.fileBox, { id: "f1", expiresAt: "2027-01-01T00:00:00Z", answersKey: "[null]" });
  } finally {
    idb.uninstall();
  }
});
