// node --experimental-strip-types --test src/lib/web-convert/browser/session-flow.test.ts
// 보관 세션에 쪽 순서·가입 의도·찾지 않은 쪽의 박스를 적었다가 다시 읽는다(WEB_CONVERT_FLOW_SPEC §1-A-6·§1-C-3) — 새로고침·인증 메일 다녀오기 뒤에도 유지.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ownerToAttach, resumeMode } from "../ownership.ts";
import { applyOrder, restoreLayout, type PageRef } from "../page-order.ts";
import { pendingIntentOf, pendingPageIndex, signupSheetClosed } from "../signup-intent.ts";
import type { PageBoxes } from "../selection.ts";
import { installFakeIdb } from "./fake-idb.ts";
import { appendSessionFiles, createSession, deleteSession, isExpired, loadLatestSession, loadSessionFiles, updateSession } from "./session-store.ts";

const file = (name: string) => new File([new Uint8Array([1, 2, 3])], name, { type: "image/png" });

const box = { x: 0.1, y: 0.1, w: 0.4, h: 0.2 };

test("② 쪽 순서를 바꾸고 보관한 뒤 다시 읽으면 같은 화면 순서·같은 박스가 복원된다(사진 4장)", async () => {
  const idb = installFakeIdb();
  try {
    const files = ["a.png", "b.png", "c.png", "d.png"].map(file);
    const session = await createSession({ id: "s1", kind: "photos", name: "사진 4장", pageCount: 4, accountId: "acc" }, files, { store: true });
    // 화면에서 d 를 맨 앞으로, a 를 맨 뒤로 옮겼다 → 화면 순서 d,b,c,a  (올린 순서 번호 3,1,2,0)
    const detection: PageBoxes[] = [
      { status: "pending", problems: [{ id: "md", box, figures: [], included: true, initialIncluded: true, manual: true }] },
      { status: "done", problems: [{ id: "b1", box, figures: [], included: false, initialIncluded: true }] },
      { status: "failed", problems: [] },
      { status: "pending", problems: [] },
    ];
    await updateSession({ ...session, pageOrder: [3, 1, 2, 0], detection, deleted: 2 });

    const saved = (await loadLatestSession())!;
    assert.deepEqual(saved.pageOrder, [3, 1, 2, 0]);
    const layout = restoreLayout(saved, 4);
    assert.deepEqual(layout.order, [3, 1, 2, 0]);
    assert.deepEqual(layout.boxes!.map((b) => b.status), ["pending", "done", "failed", "pending"], "찾지 않은 쪽(pending)도 저장돼 있다");
    assert.equal(layout.boxes![0].problems[0].manual, true, "직접 그린 박스가 화면 순서의 첫 쪽에 그대로");
    assert.equal(layout.boxes![1].problems[0].included, false);

    // 파일은 올린 그대로 — 순서만 저장한다
    const loaded = (await loadSessionFiles(saved))!;
    assert.deepEqual(loaded.map((f) => f.name), ["a.png", "b.png", "c.png", "d.png"]);

    // 올린 순서로 읽은 쪽에 저장된 순서를 적용하면 화면 순서가 된다
    type P = PageRef & { name: string };
    const fresh: P[] = loaded.map((f, i) => ({ index: i, orig: i, name: f.name }));
    assert.deepEqual(applyOrder(fresh, layout.order!)!.map((p) => p.name), ["d.png", "b.png", "c.png", "a.png"]);
  } finally {
    idb.uninstall();
  }
});

test("순서를 안 바꾼 세션(옛 저장분)에는 pageOrder 가 없고 그대로 올린 순서로 읽는다", async () => {
  const idb = installFakeIdb();
  try {
    const session = await createSession({ id: "s2", kind: "pdf", name: "시험.pdf", pageCount: 2, accountId: "acc" }, [file("x.pdf")], { store: true });
    await updateSession({ ...session, detection: [{ status: "done", problems: [] }, { status: "done", problems: [] }] });
    const saved = (await loadLatestSession())!;
    assert.equal(saved.pageOrder, undefined);
    const layout = restoreLayout(saved, 2);
    assert.equal(layout.order, null);
    assert.equal(layout.boxes!.length, 2);
  } finally {
    idb.uninstall();
  }
});

test("④ 가입 의도(detect·convert)가 세션에 저장되고, 인증 메일 다녀온 뒤 읽으면 같은 의도로 이어 간다", async () => {
  const idb = installFakeIdb();
  try {
    const session = await createSession({ id: "s3", kind: "photos", name: "사진 1장", pageCount: 1, accountId: null }, [file("a.png")], { store: true });
    for (const intent of ["detect", "convert"] as const) {
      await updateSession({ ...session, pendingSignup: intent });
      const saved = (await loadLatestSession())!;
      assert.equal(saved.pendingSignup, intent);
      assert.equal(pendingIntentOf(saved.pendingSignup), intent);
      assert.equal(resumeMode({ serverLoggedIn: true, pendingSignup: saved.pendingSignup, uploadedHere: true }), "continue", `${intent}: 같은 탭 복귀는 묻지 않고 이어 간다`);
      assert.equal(resumeMode({ serverLoggedIn: true, pendingSignup: saved.pendingSignup, uploadedHere: false }), "card", `${intent}: 다른 탭이면 이어서 하기 카드`);
    }
  } finally {
    idb.uninstall();
  }
});

test("F4: 가입·로그인 창을 닫으면 하려던 일 기록이 지워져, 나중에 로그인해도 AI 가 저절로 돌지 않는다(공용 PC)", async () => {
  const idb = installFakeIdb();
  try {
    // 로그인 전에 올리고 [AI로 문제 찾기] → 가입 창이 열리며 'detect' 가 세션에 적힌다
    const session = await createSession({ id: "s4", kind: "photos", name: "사진 1장", pageCount: 1, accountId: null }, [file("a.png")], { store: true });
    await updateSession({ ...session, pendingSignup: "detect" });
    assert.equal(pendingIntentOf((await loadLatestSession())!.pendingSignup), "detect");

    // 가입하지 않고 창만 닫았다
    await updateSession({ ...(await loadLatestSession())!, ...signupSheetClosed() });
    const saved = (await loadLatestSession())!;
    assert.equal(pendingIntentOf(saved.pendingSignup), null, "이어 갈 일이 남지 않는다");

    // 그 뒤 같은 탭에서 누가 로그인하고 돌아와도 묻지 않고 이어 가지 않는다(카드만 — 눌러야 이어 간다)
    assert.equal(resumeMode({ serverLoggedIn: true, pendingSignup: saved.pendingSignup, uploadedHere: true }), "card");

    // 대조 — 인증 메일 기다리는 창(VerifyWait)은 닫아도 기록이 남아, 다른 탭 인증 뒤 이어 간다(옛 동작 그대로)
    await updateSession({ ...saved, pendingSignup: "detect" });
    const waiting = (await loadLatestSession())!;
    assert.equal(resumeMode({ serverLoggedIn: true, pendingSignup: waiting.pendingSignup, uploadedHere: true }), "continue");
  } finally {
    idb.uninstall();
  }
});

test("F8a: 로그아웃 상태에서 [이 쪽 찾기]를 누르고 가입하러 간 쪽이 돌아와서도 기억된다 — 앞 20쪽이 아니라 그 쪽만 찾는다", async () => {
  const idb = installFakeIdb();
  try {
    const session = await createSession({ id: "s6", kind: "pdf", name: "시험.pdf", pageCount: 30, accountId: null }, [file("x.pdf")], { store: true });
    // 21쪽(올린 순서 번호 20)의 [이 쪽 찾기] → 가입 창 → 'detect' 와 그 쪽을 같이 적는다
    await updateSession({ ...session, pendingSignup: "detect", pendingPage: 20 });
    const saved = (await loadLatestSession())!;
    assert.equal(pendingIntentOf(saved.pendingSignup), "detect");
    assert.equal(saved.pendingPage, 20);

    // 쪽 순서를 바꿨어도 올린 순서 번호로 찾는다(화면 순서 번호는 달라진다)
    const origsInScreenOrder = Array.from({ length: 30 }, (_, i) => i);
    assert.equal(pendingPageIndex(saved.pendingPage, origsInScreenOrder), 20);
    const swapped = [...origsInScreenOrder];
    [swapped[0], swapped[20]] = [swapped[20], swapped[0]];
    assert.equal(pendingPageIndex(saved.pendingPage, swapped), 0, "그 쪽이 화면에서 맨 앞으로 옮겨졌어도 그 쪽을 가리킨다");

    // 쪽 번호가 없거나(AI 버튼으로 시작) 문서에 없는 쪽이면 null → 앞 20쪽 AI 인식으로 이어 간다
    assert.equal(pendingPageIndex(undefined, origsInScreenOrder), null);
    assert.equal(pendingPageIndex(null, origsInScreenOrder), null);
    assert.equal(pendingPageIndex(99, origsInScreenOrder), null);
    assert.equal(pendingPageIndex("20", origsInScreenOrder), null);
    assert.equal(pendingPageIndex(2.5, origsInScreenOrder), null);

    // 가입 창을 닫으면 쪽 기록도 같이 지워진다(F4)
    await updateSession({ ...saved, ...signupSheetClosed() });
    assert.equal((await loadLatestSession())!.pendingPage, null);
  } finally {
    idb.uninstall();
  }
});

test("F5: 로그인 전에 올린 시험지를 로그인 뒤 [이어서 하기]로 이어 가면 그 계정의 것이 되어 보관 기간이 1시간 → 7일이 된다", async () => {
  const idb = installFakeIdb();
  try {
    const HOUR = 60 * 60 * 1000;
    const created = Date.now();
    const anon = await createSession({ id: "s5", kind: "photos", name: "사진 1장", pageCount: 1, accountId: null }, [file("a.png")], { store: true });
    assert.equal(isExpired(anon, created + 2 * HOUR), true, "주인 없는 시험지는 1시간 뒤 만료");

    // 로그인 확인된 계정(acc)이 [이어서 하기]를 눌렀다 — 적을 계정이 정해진다
    const owner = ownerToAttach(anon.accountId, "acc");
    assert.equal(owner, "acc");
    await updateSession({ ...anon, accountId: owner });
    const mine = (await loadLatestSession())!;
    assert.equal(mine.accountId, "acc");
    assert.equal(isExpired(mine, created + 2 * HOUR), false, "계정의 것이 되면 1시간 뒤에도 남는다");
    assert.equal(isExpired(mine, created + 8 * 24 * HOUR), true, "7일은 지나면 만료");

    // 이미 주인이 있는 시험지·계정이 확인되지 않은 때는 바꾸지 않는다
    assert.equal(ownerToAttach("acc", "acc"), null);
    assert.equal(ownerToAttach("other", "acc"), null, "다른 계정의 것은 여기서 가로채지 않는다(보관분 판정이 따로 지운다)");
    assert.equal(ownerToAttach(null, null), null, "로그아웃·서버 확인 실패면 적지 않는다");
    assert.equal(ownerToAttach(undefined, "acc"), "acc", "옛 저장분(accountId 없음)도 주인 없음으로 본다");
  } finally {
    idb.uninstall();
  }
});

test("④ 옛 저장분 pendingSignup: true 는 AI 인식으로 읽고 같은 탭이면 이어 간다 · false 는 이어 갈 일이 없다", async () => {
  const idb = installFakeIdb();
  try {
    const session = await createSession({ id: "s4", kind: "photos", name: "사진 1장", pageCount: 1, accountId: null }, [file("a.png")], { store: true });
    await updateSession({ ...session, pendingSignup: true });
    const saved = (await loadLatestSession())!;
    assert.equal(saved.pendingSignup, true);
    assert.equal(pendingIntentOf(saved.pendingSignup), "detect");
    assert.equal(resumeMode({ serverLoggedIn: true, pendingSignup: saved.pendingSignup, uploadedHere: true }), "continue");

    await updateSession({ ...saved, pendingSignup: false });
    const cleared = (await loadLatestSession())!;
    assert.equal(pendingIntentOf(cleared.pendingSignup), null);
    assert.equal(resumeMode({ serverLoggedIn: true, pendingSignup: cleared.pendingSignup, uploadedHere: true }), "card");
    assert.equal(resumeMode({ serverLoggedIn: false, pendingSignup: "detect", uploadedHere: true }), "card", "로그인이 안 됐으면 이어 가지 않는다");
  } finally {
    idb.uninstall();
  }
});

test("§3: deleteSession 은 그 시험지의 기록과 올린 파일 바이트를 지운다", async () => {
  const idb = installFakeIdb();
  try {
    const a = await createSession({ id: "done-1", kind: "photos", name: "사진 2장", pageCount: 2, accountId: "acc" }, [file("a.png"), file("b.png")], { store: true });
    assert.equal((await loadLatestSession())?.id, "done-1");
    assert.equal(await deleteSession("done-1"), true);
    assert.equal(await loadLatestSession(), null, "지운 시험지는 이어서 하기 후보에서 사라진다");
    assert.equal(await loadSessionFiles(a), null, "올린 파일 바이트도 지워졌다");
    assert.equal(await deleteSession("done-1"), true, "이미 지웠어도 오류 없이");
    assert.equal(await deleteSession("never-existed"), true, "없는 번호도 오류 없이");
  } finally {
    idb.uninstall();
  }
});

test("§3: 지운 시험지를 늦게 끝난 저장(박스 수정)이 되살리지 않는다 — 결과 화면에서 [문제 다시 고르기]로 박스를 고쳐도 다시 보관되지 않는다", async () => {
  const idb = installFakeIdb();
  try {
    const session = await createSession({ id: "done-2", kind: "pdf", name: "시험.pdf", pageCount: 1, accountId: "acc" }, [file("x.pdf")], { store: true });
    await deleteSession("done-2");
    await updateSession({ ...session, detection: [{ status: "done", problems: [] }], deleted: 1 });
    assert.equal(await loadLatestSession(), null);
  } finally {
    idb.uninstall();
  }
});

test("§3: 새 시험지를 올려 앞의 것이 지워진 뒤 앞 시험지의 deleteSession 이 늦게 와도 새 시험지는 남는다", async () => {
  const idb = installFakeIdb();
  try {
    await createSession({ id: "old", kind: "pdf", name: "옛.pdf", pageCount: 1, accountId: "acc" }, [file("old.pdf")], { store: true });
    const fresh = await createSession({ id: "new", kind: "pdf", name: "새.pdf", pageCount: 1, accountId: "acc" }, [file("new.pdf")], { store: true });
    await deleteSession("old");
    assert.equal((await loadLatestSession())?.id, "new");
    assert.equal((await loadSessionFiles(fresh))?.[0].name, "new.pdf");
  } finally {
    idb.uninstall();
  }
});

test("§2: 시험지 이름(examName)을 보관 세션에 적었다가 다시 읽는다 · 옛 보관본(이름 없음)은 그대로 읽힌다", async () => {
  const idb = installFakeIdb();
  try {
    const session = await createSession({ id: "named", kind: "pdf", name: "시험.pdf", pageCount: 1, accountId: "acc" }, [file("x.pdf")], { store: true });
    assert.equal((await loadLatestSession())!.examName, undefined, "옛 보관본·고친 적 없음 — 이름 칸 값이 없다");
    await updateSession({ ...session, examName: "3월 모의고사" });
    assert.equal((await loadLatestSession())!.examName, "3월 모의고사");
    await updateSession({ ...session, examName: null });
    assert.equal((await loadLatestSession())!.examName, null, "고친 뒤 파일 이름으로 되돌렸다");
  } finally {
    idb.uninstall();
  }
});

test("§3: 파일 목록이 빈 세션(변환을 마쳐 올린 파일을 지운 메모리 기록)은 저장소에 쓰지 않는다 — 저장된 기록의 파일 열쇠를 지우지 못하게 되는 것을 막는다", async () => {
  const idb = installFakeIdb();
  try {
    const session = await createSession({ id: "done-3", kind: "pdf", name: "시험.pdf", pageCount: 1, accountId: "acc" }, [file("x.pdf")], { store: true });
    // 지우기 직전에 박스 수정 저장이 빈 목록으로 끼어든다
    await updateSession({ ...session, files: [], deleted: 2 });
    assert.equal((await loadLatestSession())?.files.length, 1, "저장된 기록의 파일 목록은 그대로");
    await deleteSession("done-3");
    assert.equal(await loadSessionFiles(session), null, "올린 파일 바이트까지 지워졌다");
    assert.equal(await loadLatestSession(), null);
  } finally {
    idb.uninstall();
  }
});

// 12-26 출시 전 검수 B9 — 끝난 시험지를 지우다(deleteSession) IDB 오류로 못 지웠는데, 화면은 '읽을 파일 없음'(files: [])으로 맞춰 두었다.
// 그 상태에서 [문제 다시 고르기] → [사진 더하기]를 누르면 appendSessionFiles 가 files: [] 인 메모리 기록으로 저장된 파일 목록을 덮어써
// 앞의 사진 열쇠를 잃었다(바이트가 저장소에 고아로 남고, 이어서 하기는 새 사진만 가진 시험지가 된다).
test("B9: 저장된 기록이 있는데 메모리 기록의 파일 목록이 비어 있어도(지우기 실패) 사진을 더하면 저장된 목록 뒤에 붙는다 — 고아 바이트 없음", async () => {
  const idb = installFakeIdb();
  try {
    const stored = await createSession({ id: "b9", kind: "photos", name: "사진 2장", pageCount: 2, accountId: "acc" }, [file("a.png"), file("b.png")], { store: true });
    assert.equal(stored.files.length, 2);
    // 변환이 끝나 화면이 기억을 '파일 없음'으로 맞췄지만 저장소 지우기는 실패해 기록이 그대로 남은 상태
    const memory = { ...stored, files: [] };
    const next = await appendSessionFiles(memory, [file("c.png")], 3, "사진 3장");
    assert.deepEqual(next.files.map((f) => f.name), ["a.png", "b.png", "c.png"], "저장된 목록 뒤에 붙는다");
    const saved = (await loadLatestSession())!;
    assert.deepEqual(saved.files.map((f) => f.name), ["a.png", "b.png", "c.png"], "저장소의 기록도 세 장");
    assert.equal(idb.count("blobs"), 3, "바이트는 세 장 — 앞의 두 장을 잃지 않았다");
    // 지우면 바이트까지 모두 사라진다(고아로 남는 것이 없다)
    await deleteSession("b9");
    assert.deepEqual([idb.count("sessions"), idb.count("blobs")], [0, 0]);
  } finally {
    idb.uninstall();
  }
});

test("B9: 지우기가 성공했다면(저장된 기록이 없음) 사진을 더해도 저장소에 다시 쓰지 않는다 — 지운 시험지를 되살리지 않는다", async () => {
  const idb = installFakeIdb();
  try {
    const stored = await createSession({ id: "b9-gone", kind: "photos", name: "사진", pageCount: 1, accountId: "acc" }, [file("a.png")], { store: true });
    await deleteSession("b9-gone");
    const next = await appendSessionFiles({ ...stored, files: [] }, [file("n.png")], 2, "사진 2");
    assert.deepEqual(next.files, [], "메모리 기록의 파일 목록은 그대로 비어 있다");
    assert.deepEqual([idb.count("sessions"), idb.count("blobs")], [0, 0]);
  } finally {
    idb.uninstall();
  }
});

test("B9: 파일 목록이 맞는 평소 경우는 그대로 — 저장된 목록과 메모리 목록이 같으면 같은 결과", async () => {
  const idb = installFakeIdb();
  try {
    const stored = await createSession({ id: "b9-normal", kind: "photos", name: "사진", pageCount: 1, accountId: "acc" }, [file("a.png")], { store: true });
    const next = await appendSessionFiles(stored, [file("b.png")], 2, "사진 2");
    assert.deepEqual(next.files.map((f) => f.name), ["a.png", "b.png"]);
    assert.deepEqual([idb.count("sessions"), idb.count("blobs")], [1, 2]);
  } finally {
    idb.uninstall();
  }
});
