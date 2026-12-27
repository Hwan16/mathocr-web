// node --experimental-strip-types --test src/lib/web-convert/auto-pick.test.ts
// 문제 찾기 결과의 처음 선택(2026-12-12 정책): 문서 순서로 앞에서부터 한도만큼만 넣고 나머지는 뺀 채 시작한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "node:module";
import { afterUserEdit, applyAutoPick, autoNoteVisible, autoPick, freshAutoPick, refitToLimit, restoredAutoPick } from "./auto-pick.ts";
import { addProblem, allProblems, deleteProblem, editStats, includedCount, toggleProblem, type LimitInput, type PageBoxes, type ProblemBox } from "./selection.ts";

// copy.ts 는 plans.ts 의 확장자 없는 import 때문에 Node 가 바로 못 연다 — 라우트 시험과 같은 로더로 푼다(앱 빌드에는 쓰이지 않는다)
register("./server/test-support/loader.mjs", import.meta.url);
const { autoPickLine } = await import("./copy.ts");

const q = (id: string): ProblemBox => ({ id, box: { x: 0.1, y: 0.1, w: 0.4, h: 0.2 }, figures: [], included: true, initialIncluded: true });
/** 쪽마다 문제 n개 — id 는 'p{쪽}-{번호}' (문서 순서가 id 로 읽히게) */
const doc = (...counts: number[]): PageBoxes[] =>
  counts.map((n, page) => ({ status: "done" as const, problems: Array.from({ length: n }, (_, i) => q(`p${page + 1}-${i + 1}`)) }));
const ids = (pages: readonly PageBoxes[]) => allProblems(pages).map((p) => p.id);
const pickedIds = (pages: readonly PageBoxes[]) => allProblems(pages).filter((p) => p.included).map((p) => p.id);

/** 새 비결제 회원(가입 15크레딧, 웹 무료 15) */
const fresh: LimitInput = { credits: 15, paid: false, web_free_remaining: 15, max_problems: 30 };
/** 결제 회원 */
const paid: LimitInput = { credits: 188, paid: true, web_free_remaining: null, max_problems: 30 };

test("이유 ① 웹 무료: 새 비결제 계정이 22문제를 찾으면 앞에서부터 15개만 넣고 나머지는 뺀다 — 안내는 '웹 무료'", () => {
  const { pages, notice } = autoPick(doc(8, 8, 6), fresh);
  assert.equal(allProblems(pages).length, 22);
  assert.deepEqual(pickedIds(pages), ids(doc(8, 8, 6)).slice(0, 15), "문서 순서 앞 15개");
  assert.deepEqual(notice, { reason: "web_free", max: 15 });
  // 뺀 문제는 '처음부터 뺀 것' — 사용자가 고친 것으로 세지 않는다(web_box_edit changed)
  assert.ok(allProblems(pages).slice(15).every((p) => !p.included && !p.initialIncluded));
  assert.ok(allProblems(pages).slice(0, 15).every((p) => p.included && p.initialIncluded));
  assert.deepEqual(editStats(pages, 0), { added: 0, deleted: 0, changed: 0 });
});

test("이유 ② 크레딧: 가입 무료를 프로그램에서 먼저 써 크레딧(8)이 웹 무료 남은 수(15)보다 적으면 크레딧만큼 — 안내는 '크레딧'", () => {
  const me: LimitInput = { ...fresh, credits: 8 };
  const { pages, notice } = autoPick(doc(10, 10), me);
  assert.equal(includedCount(pages), 8);
  assert.deepEqual(pickedIds(pages), ids(doc(10, 10)).slice(0, 8));
  assert.deepEqual(notice, { reason: "credits", max: 8 });
});

test("이유 ③ 한 번에 상한: 결제 회원이 40문제를 찾으면 앞에서부터 30개 — 안내는 '한 번에'", () => {
  const { pages, notice } = autoPick(doc(10, 10, 10, 10), paid);
  assert.equal(includedCount(pages), 30);
  assert.deepEqual(pickedIds(pages), ids(doc(10, 10, 10, 10)).slice(0, 30));
  assert.deepEqual(notice, { reason: "per_run", max: 30 });
});

test("결제 회원도 크레딧이 30보다 적으면 크레딧만큼(웹 무료 한도는 보지 않는다)", () => {
  const { pages, notice } = autoPick(doc(20, 20), { ...paid, credits: 12 });
  assert.equal(includedCount(pages), 12);
  assert.deepEqual(notice, { reason: "credits", max: 12 });
});

test("한도가 0이면 아무것도 고르지 않고 안내도 없다(다 쓴 화면 흐름이 맡는다)", () => {
  for (const me of [
    { ...fresh, web_free_remaining: 0 },
    { ...fresh, credits: 0 },
    { ...paid, max_problems: 0 },
  ]) {
    const { pages, notice } = autoPick(doc(5, 5), me);
    assert.equal(includedCount(pages), 0);
    assert.equal(allProblems(pages).length, 10, "문제 박스는 그대로 남는다");
    assert.ok(allProblems(pages).every((p) => !p.included && !p.initialIncluded));
    assert.equal(notice, null);
  }
});

test("찾은 문제가 한도 이하이면 지금처럼 전부 넣고 안내 줄은 없다 — 딱 한도(15)·그 아래(12)", () => {
  for (const counts of [[15], [8, 7], [12], [3, 3, 3, 3], [1]]) {
    const { pages, notice } = autoPick(doc(...counts), fresh);
    const total = counts.reduce((a, b) => a + b, 0);
    assert.equal(includedCount(pages), total, JSON.stringify(counts));
    assert.equal(notice, null, JSON.stringify(counts));
  }
  assert.equal(includedCount(autoPick(doc(30), paid).pages), 30, "결제 회원 딱 30");
  assert.equal(autoPick(doc(30), paid).notice, null);
  assert.equal(autoPick(doc(31), paid).notice?.max, 30, "31 은 잘린다");
});

test("문제를 하나도 못 찾았거나 쪽이 비어도 깨지지 않는다", () => {
  assert.deepEqual(autoPick([], fresh), { pages: [], notice: null });
  const { pages, notice } = autoPick(doc(0, 0), fresh);
  assert.equal(allProblems(pages).length, 0);
  assert.equal(notice, null);
});

test("쪽 순서 뒤섞여 끝나도 문서 순서 앞 N개 — 어떤 순서로 끝나든 같은 결과(6가지 순서 모두)", () => {
  const counts = [9, 7, 8]; // 24문제
  const canonical = autoPick(doc(...counts), fresh);
  const orders = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  const source = doc(...counts);
  for (const order of orders) {
    // 문제 찾기는 쪽마다 따로 끝난다 — 끝난 순서대로 쪽 칸(index)에 채운다. 아직 안 끝난 쪽은 pending.
    let pages: PageBoxes[] = counts.map(() => ({ status: "pending" as const, problems: [] }));
    for (const index of order) pages = pages.map((p, i) => (i === index ? { status: "done" as const, problems: source[index].problems.map((x) => ({ ...x })) } : p));
    const out = autoPick(pages, fresh);
    assert.deepEqual(pickedIds(out.pages), ids(source).slice(0, 15), `끝난 순서 ${order.join(",")}`);
    assert.deepEqual(out, canonical);
  }
});

test("쪽 하나를 다시 찾아 문제 수가 바뀐 뒤에 다시 적용해도 문서 순서 앞 N개 — 한도 아래로 줄면 전부 다시 넣는다", () => {
  // 처음: 22문제 → 15개만. 그 뒤 첫 쪽을 다시 찾았더니 3개로 줄어 총 17개가 됐다(여전히 한도 초과)
  let pages = autoPick(doc(8, 8, 6), fresh).pages;
  pages = pages.map((p, i) => (i === 0 ? { ...p, problems: [q("n1"), q("n2"), q("n3")] } : p)); // 새로 찾은 건 모두 넣음 상태
  let out = autoPick(pages, fresh);
  assert.deepEqual(pickedIds(out.pages), ["n1", "n2", "n3", ...ids(doc(8, 8, 6)).slice(8, 8 + 12)]);
  assert.deepEqual(out.notice, { reason: "web_free", max: 15 });
  // 둘째 쪽도 줄어 총 12개 — 앞서 빼 뒀던 문제도 한도 안이면 다시 들어온다
  pages = out.pages.map((p, i) => (i === 1 ? { ...p, problems: p.problems.slice(0, 3) } : p));
  out = autoPick(pages, fresh);
  assert.equal(includedCount(out.pages), allProblems(out.pages).length);
  assert.equal(out.notice, null);
});

// ---------------------------------------------------------------- 상태(고치면 멈춘다·복원하면 건드리지 않는다)

test("수동 변경 뒤 유지: 넣기·빼기·새로 긋기·지우기 중 하나라도 하면 그 문서에서는 더 자동으로 바꾸지 않는다", () => {
  const me = fresh;
  const first = applyAutoPick(freshAutoPick(), doc(8, 8, 6), me);
  assert.equal(first.state.active, true);
  assert.deepEqual(first.state.notice, { reason: "web_free", max: 15 });
  assert.equal(includedCount(first.pages), 15);

  const edits: Array<[string, (p: PageBoxes[]) => PageBoxes[]]> = [
    ["빼기", (p) => toggleProblem(p, 0, "p1-1")],
    ["넣기", (p) => toggleProblem(p, 2, "p3-6")],
    ["새로 긋기", (p) => addProblem(p, 1, "m1", { x: 0.1, y: 0.5, w: 0.3, h: 0.1 })],
    ["지우기", (p) => deleteProblem(p, 0, "p1-2")],
  ];
  for (const [name, edit] of edits) {
    const edited = edit(first.pages);
    const state = afterUserEdit(first.state, edited);
    assert.equal(state.active, false, name);
    assert.equal(state.notice, null, `${name}: 안내 줄은 자동으로 고른 직후에만`);
    // 문제 찾기가 다시 끝나(쪽 다시 찾기·사진 더하기) 적용을 시도해도 사용자가 고친 선택이 그대로
    const again = applyAutoPick(state, edited, me);
    assert.equal(again.pages, edited, `${name}: 같은 배열 그대로`);
    assert.deepEqual(pickedIds(again.pages), pickedIds(edited));
    assert.equal(again.state.active, false);
  }
});

test("고친 뒤 직접 한도를 넘게 골라도 자동으로 되돌리지 않는다(기존 안내가 맡는다)", () => {
  const first = applyAutoPick(freshAutoPick(), doc(20), fresh);
  let pages = first.pages;
  for (const id of ["p1-16", "p1-17"]) pages = toggleProblem(pages, 0, id);
  const state = afterUserEdit(first.state, pages);
  assert.equal(includedCount(pages), 17);
  const again = applyAutoPick(state, pages, fresh);
  assert.equal(includedCount(again.pages), 17);
});

test("복원한 세션(이어서 하기)은 저장된 선택을 덮어쓰지 않는다 — 한도 초과 선택이어도 그대로", () => {
  const saved = doc(8, 8, 6); // 전부 넣은 채 저장돼 있었다
  const restored = restoredAutoPick();
  assert.equal(restored.active, false);
  const out = applyAutoPick(restored, saved, fresh);
  assert.equal(out.pages, saved);
  assert.equal(includedCount(out.pages), 22);
  assert.equal(out.state.notice, null);
});

test("한 문서에서 같은 상태로 두 번 적용해도 결과가 같다(멱등) — 새로 올린 문서는 새 상태에서 다시 시작", () => {
  const once = applyAutoPick(freshAutoPick(), doc(22), fresh);
  const twice = applyAutoPick(once.state, once.pages, fresh);
  assert.deepEqual(twice.pages, once.pages);
  assert.deepEqual(twice.state, once.state);
  // 새 문서: 새 상태
  const next = applyAutoPick(freshAutoPick(), doc(5), fresh);
  assert.equal(next.state.notice, null);
  assert.equal(includedCount(next.pages), 5);
});

// ---------------------------------------------------------------- 복원한 문서에서 쪽을 새로 찾을 때(2026-12-12 검수)
// [이어서 하기]로 연 문서는 저장된 선택을 건드리지 않는다. 그런데 못 찾았던 쪽을 다시 찾으면 새 문제가 기본값 '넣음'이라
// 한도를 훌쩍 넘는다(남기기 버튼도 없다). 새로 찾은 쪽의 문제만 남은 한도 안에서 문서 순서로 앞에서부터 넣고 나머지는 뺀다.

/** 복원 직전의 저장 상태 — 숫자는 그 쪽의 문제 수, null 은 못 찾은 쪽(failed). 문제는 전부 '넣음'이었다. */
const saved = (...counts: Array<number | null>): PageBoxes[] =>
  counts.map((n, page) =>
    n === null
      ? { status: "failed" as const, problems: [] }
      : { status: "done" as const, problems: Array.from({ length: n }, (_, i) => q(`p${page + 1}-${i + 1}`)) },
  );
/** 쪽 다시 찾기가 끝났을 때의 쪽(runDetect.setPage 와 같다: 새 문제는 '넣음' + 그 쪽에 직접 그려 둔 박스는 남김). 새 문제 id 는 'n{쪽}-{번호}' */
const refind = (pages: readonly PageBoxes[], index: number, count: number): PageBoxes[] =>
  pages.map((p, i) =>
    i === index
      ? { status: "done" as const, problems: [...Array.from({ length: count }, (_, k) => q(`n${index + 1}-${k + 1}`)), ...p.problems.filter((x) => x.manual)] }
      : p,
  );
const manualBox = (id: string, included = true): ProblemBox => ({ ...q(id), manual: true, included, initialIncluded: true });

test("복원 문서 ① 한도를 다 채워 둔 채 3쪽 실패분을 다시 찾으면 새 문제 8개는 전부 뺀다 — 기존 선택은 그대로(15 + 8 = 23 이 되지 않는다)", () => {
  const before = saved(8, 7, null); // 한도 15 를 꽉 채운 상태로 저장돼 있었다
  const state = restoredAutoPick(before);
  const out = applyAutoPick(state, refind(before, 2, 8), fresh);
  assert.equal(includedCount(out.pages), 15);
  assert.deepEqual(pickedIds(out.pages), ids(before));
  // 새 문제는 '처음부터 뺀 것'이다 — 사용자가 고친 것으로 세지 않는다
  const added = out.pages[2].problems;
  assert.equal(added.length, 8);
  assert.ok(added.every((p) => !p.included && !p.initialIncluded));
  assert.deepEqual(editStats(out.pages, 0), { added: 0, deleted: 0, changed: 0 });
  // 기존 쪽의 박스는 한 글자도 바뀌지 않는다
  assert.deepEqual(out.pages[0], before[0]);
  assert.deepEqual(out.pages[1], before[1]);
  // 잘렸다는 안내 한 줄의 근거 — 지금 고른 수(15)가 한도(15) 그대로일 때 화면이 보여 준다. 기존 선택은 사용자가 고른 것일 수 있어
  // '앞에서부터 골라 뒀다'가 아니라 '새로 찾은 문제만 한도 안에서'라는 별도 문구(newOnly)를 쓴다
  assert.deepEqual(out.state.notice, { reason: "web_free", max: 15, newOnly: true });
  assert.equal(out.state.active, false, "복원한 문서는 계속 자동 고르기 꺼짐");
});

test("복원 문서 ② 남은 한도가 새 문제보다 많으면 새 문제 전부 넣고 안내 줄은 없다", () => {
  const before = saved(5, null); // 5개 넣어 둔 상태, 남은 한도 10
  const out = applyAutoPick(restoredAutoPick(before), refind(before, 1, 3), fresh);
  assert.equal(includedCount(out.pages), 8);
  assert.ok(out.pages[1].problems.every((p) => p.included && p.initialIncluded));
  assert.equal(out.state.notice, null);
});

test("복원 문서 ③ 남은 한도가 새 문제보다 적으면 문서 순서로 앞에서부터 남은 만큼만 넣는다 — 12 + 6 → 3개 넣고 3개 뺌", () => {
  const before = saved(6, 6, null);
  const out = applyAutoPick(restoredAutoPick(before), refind(before, 2, 6), fresh);
  assert.deepEqual(pickedIds(out.pages), [...ids(before), "n3-1", "n3-2", "n3-3"]);
  assert.equal(includedCount(out.pages), 15);
  assert.deepEqual(out.pages[2].problems.map((p) => [p.id, p.included, p.initialIncluded]), [
    ["n3-1", true, true],
    ["n3-2", true, true],
    ["n3-3", true, true],
    ["n3-4", false, false],
    ["n3-5", false, false],
    ["n3-6", false, false],
  ]);
  assert.deepEqual(out.state.notice, { reason: "web_free", max: 15, newOnly: true });
});

test("복원 문서 ④ 이미 있던 쪽에서 사용자가 뺀 문제는 그대로 빠져 있고, 넣은 수만 한도에서 센다 — 뺀 자리만큼 새 문제가 들어온다", () => {
  const before = saved(8, 4, null);
  // 사용자가 1쪽에서 3개를 뺐다 → 넣은 수 9(5 + 4), 남은 한도 6
  let pages = before;
  for (const id of ["p1-2", "p1-4", "p1-6"]) pages = toggleProblem(pages, 0, id);
  const out = applyAutoPick(restoredAutoPick(pages), refind(pages, 2, 10), fresh);
  assert.deepEqual(out.pages[0], pages[0], "1쪽: 사용자가 뺀 선택 그대로");
  assert.deepEqual(out.pages[1], pages[1]);
  assert.deepEqual(pickedIds(out.pages).slice(9), ["n3-1", "n3-2", "n3-3", "n3-4", "n3-5", "n3-6"]);
  assert.equal(includedCount(out.pages), 15);
  assert.ok(out.pages[2].problems.slice(6).every((p) => !p.included));
});

test("복원 문서 ⑤ 쪽 여러 개를 동시에 다시 찾아도 끝난 순서와 무관하다 — 문서 순서로 앞에서부터(2·4쪽: 4 + 4 개, 남은 한도 5)", () => {
  const before = saved(4, null, 4, null, 2); // 넣은 수 10, 남은 한도 5
  const doneOrders = [
    [1, 3],
    [3, 1],
  ];
  const outs = doneOrders.map((order) => {
    let pages = before;
    for (const index of order) pages = refind(pages, index, 4); // 끝난 순서대로 쪽 칸에 채운다
    return applyAutoPick(restoredAutoPick(before), pages, fresh);
  });
  assert.deepEqual(outs[0], outs[1]);
  // 문서 순서: 1쪽 → 2쪽(새 4개 모두) → 3쪽 → 4쪽(새 첫 1개만) → 5쪽
  assert.deepEqual(pickedIds(outs[0].pages), [
    "p1-1", "p1-2", "p1-3", "p1-4",
    "n2-1", "n2-2", "n2-3", "n2-4",
    "p3-1", "p3-2", "p3-3", "p3-4",
    "n4-1",
    "p5-1", "p5-2",
  ]);
  assert.equal(includedCount(outs[0].pages), 15);
  assert.ok(outs[0].pages[3].problems.slice(1).every((p) => !p.included));
});

test("복원 문서 ⑥ 직접 그린 박스는 건드리지 않고 넣은 수에만 센다 — 12 + 직접 박스 1 = 13, 새로 찾은 문제는 남은 한도 2개만", () => {
  // 1쪽 12개(넣음) + 2쪽 못 찾음이지만 직접 그린 박스 2개(넣음 1·뺌 1)가 있었다
  const before: PageBoxes[] = [saved(12)[0], { status: "failed", problems: [manualBox("m1"), manualBox("m2", false)] }];
  const out = applyAutoPick(restoredAutoPick(before), refind(before, 1, 5), fresh);
  const page2 = out.pages[1].problems;
  assert.deepEqual(page2.filter((p) => !p.manual).map((p) => [p.id, p.included]), [
    ["n2-1", true],
    ["n2-2", true],
    ["n2-3", false],
    ["n2-4", false],
    ["n2-5", false],
  ]);
  assert.deepEqual(page2.filter((p) => p.manual), [manualBox("m1"), manualBox("m2", false)], "직접 그린 박스는 한 글자도 바뀌지 않는다");
  assert.equal(includedCount(out.pages), 15, "12 + 직접 박스 1 + 새 문제 2");
  assert.deepEqual(out.pages[0], before[0]);
});

test("복원 문서 ⑦ 한도가 0이면 새 문제를 전부 빼고 안내는 없다 — 기존 선택은 그대로", () => {
  const before = saved(3, null);
  for (const me of [{ ...fresh, web_free_remaining: 0 }, { ...fresh, credits: 0 }, { ...paid, max_problems: 0 }]) {
    const out = applyAutoPick(restoredAutoPick(before), refind(before, 1, 4), me);
    assert.deepEqual(out.pages[0], before[0]);
    assert.ok(out.pages[1].problems.every((p) => !p.included && !p.initialIncluded));
    assert.equal(out.state.notice, null, "한도 0 은 '다 쓴 화면' 흐름이 맡는다");
  }
});

test("복원 문서 ⑧ 한도보다 많이 넣어 둔 문서(17 > 15)는 남은 한도 0 — 새 문제 전부 빼고 기존 17개는 그대로 둔다", () => {
  const before = saved(9, 8, null);
  const out = applyAutoPick(restoredAutoPick(before), refind(before, 2, 6), fresh);
  assert.equal(includedCount(out.pages), 17);
  assert.ok(out.pages[2].problems.every((p) => !p.included));
  assert.deepEqual(out.pages.slice(0, 2), before.slice(0, 2));
});

test("복원 문서 ⑨ /me 값이 없으면(null) 아무것도 바꾸지 않는다 — 같은 배열·같은 상태", () => {
  const before = saved(8, 7, null);
  const state = restoredAutoPick(before);
  const pages = refind(before, 2, 8);
  const out = applyAutoPick(state, pages, null);
  assert.equal(out.pages, pages);
  assert.equal(out.state, state);
  // 나중에 /me 가 오면 그때 새 문제를 정리한다(미뤄졌을 뿐 잃지 않는다)
  const later = applyAutoPick(out.state, out.pages, fresh);
  assert.equal(includedCount(later.pages), 15);
});

test("복원 문서 ⑩ 새로 찾은 문제가 없거나 같은 배열을 다시 적용하면 아무것도 바꾸지 않는다(멱등)", () => {
  const before = saved(8, 7, null);
  const state = restoredAutoPick(before);
  // 저장된 그대로 → 같은 객체
  const same = applyAutoPick(state, before, fresh);
  assert.equal(same.pages, before);
  assert.equal(same.state, state);
  // 쪽을 다시 찾았지만 문제를 하나도 못 찾았다
  const empty = refind(before, 2, 0);
  assert.equal(applyAutoPick(state, empty, fresh).pages, empty);
  // 한 번 정리한 결과에 다시 적용해도 그대로 — 정리한 문제를 '새 문제'로 다시 세지 않는다
  const once = applyAutoPick(state, refind(before, 2, 8), fresh);
  const twice = applyAutoPick(once.state, once.pages, fresh);
  assert.equal(twice.pages, once.pages);
  assert.deepEqual(twice.state, once.state);
});

test("복원 문서 ⑪ 사용자가 고친 뒤에도 새로 찾은 쪽은 한도 안에서만 — 고쳐도 복원 문서의 보호는 이어진다", () => {
  const before = saved(8, 4, null);
  const edited = toggleProblem(before, 0, "p1-1"); // 사용자가 하나 뺐다 → 넣은 수 11, 남은 한도 4
  const state = afterUserEdit(restoredAutoPick(before), edited);
  assert.equal(state.active, false);
  assert.equal(state.notice, null);
  const out = applyAutoPick(state, refind(edited, 2, 9), fresh);
  assert.deepEqual(out.pages[0], edited[0]);
  assert.equal(includedCount(out.pages), 15);
  assert.deepEqual(out.pages[2].problems.filter((p) => p.included).map((p) => p.id), ["n3-1", "n3-2", "n3-3", "n3-4"]);
});

test("복원 문서 ⑫ 쪽 하나를 다시 찾아 새 문제로 갈아 끼워도(기존 문제는 사라짐) 새 문제만 한도 안에서 — 다른 쪽 선택은 그대로", () => {
  const before = saved(6, 6, 3); // 넣은 수 15
  const state = restoredAutoPick(before);
  // 2쪽을 다시 찾았더니 5개가 새로 나왔다(예전 6개는 없어짐) → 남은 한도 = 15 − 9 = 6
  const out = applyAutoPick(state, refind(before, 1, 5), fresh);
  assert.deepEqual(out.pages[0], before[0]);
  assert.deepEqual(out.pages[2], before[2]);
  assert.ok(out.pages[1].problems.every((p) => p.included), "5개 모두 한도 안");
  assert.equal(includedCount(out.pages), 14);
  assert.equal(out.state.notice, null);
});

test("복원 문서 ⑬ 직접 그린 박스는 '새 문제'가 아니다 — 복원 뒤 그린 박스(id 가 저장 목록에 없음)는 건드리지 않고 넣은 수에만 센다(R3)", () => {
  const before = saved(8, 6, null); // 14개 넣음
  const drawn = addProblem(before, 2, "m-new", { x: 0.1, y: 0.1, w: 0.3, h: 0.1 }); // 복원 뒤 3쪽에 직접 그림(넣음)
  const state = restoredAutoPick(before);
  const same = applyAutoPick(state, drawn, fresh);
  assert.equal(same.pages, drawn, "자동으로 찾은 새 문제가 없으니 같은 배열");
  assert.equal(includedCount(same.pages), 15);
  // 그 쪽을 다시 찾으면 새 문제만 남은 한도(15 − 14 − 그린 박스 1 = 0)를 따른다 — 그린 박스는 그대로 넣어 둔 채
  const found = refind(drawn, 2, 3);
  const out = applyAutoPick(state, found, fresh);
  assert.deepEqual(out.pages[2].problems.filter((p) => p.manual), drawn[2].problems, "직접 그린 박스는 한 글자도 바뀌지 않는다");
  assert.ok(out.pages[2].problems.filter((p) => !p.manual).every((p) => !p.included && !p.initialIncluded));
  assert.equal(includedCount(out.pages), 15);
});

test("복원 문서 ⑭ 새 문제가 남은 한도에 딱 맞으면 안내 줄이 없고, 하나라도 넘치면 있다(R9)", () => {
  const before = saved(5, null); // 남은 한도 10
  const exact = applyAutoPick(restoredAutoPick(before), refind(before, 1, 10), fresh);
  assert.equal(includedCount(exact.pages), 15);
  assert.equal(exact.state.notice, null);
  const over = applyAutoPick(restoredAutoPick(before), refind(before, 1, 11), fresh);
  assert.equal(includedCount(over.pages), 15);
  assert.deepEqual(over.state.notice, { reason: "web_free", max: 15, newOnly: true });
});

test("복원 문서 ⑮ /me 가 없을 때 들어온 새 문제를 사용자가 고쳤으면, 다음 문제 찾기가 그 선택을 한도로 덮지 않는다(N2)", () => {
  const before = saved(8, 7, null);
  const arrived = refind(before, 2, 8); // /me 확인 전이라 아직 정리하지 못한 새 문제 8개(전부 '넣음')
  const waiting = applyAutoPick(restoredAutoPick(before), arrived, null);
  assert.equal(waiting.pages, arrived);
  const edited = toggleProblem(arrived, 2, "n3-1"); // 사용자가 새 문제 하나를 뺐다
  const state = afterUserEdit(waiting.state, edited);
  const next = applyAutoPick(state, edited, fresh); // /me 가 오고 다음 문제 찾기가 끝났다
  assert.equal(next.pages, edited, "같은 배열 — 사용자가 본 선택을 바꾸지 않는다");
  assert.deepEqual(pickedIds(next.pages), pickedIds(edited));
  assert.equal(next.state.active, false);
});

test("고친 새 문서 ① 사진을 더하면 새로 찾은 문제만 남은 한도 안에서 — 10개 자동 → 1개 빼 9개 → 2쪽 10개가 들어와도 15개(19개가 되지 않는다)", () => {
  const pending: PageBoxes = { status: "pending", problems: [] };
  const first = applyAutoPick(freshAutoPick(), [doc(10)[0], pending, pending], fresh);
  assert.equal(includedCount(first.pages), 10);
  assert.equal(first.state.notice, null);
  const edited = toggleProblem(first.pages, 0, "p1-3"); // 사용자가 하나 뺐다 → 9개
  const state = afterUserEdit(first.state, edited);

  const second = applyAutoPick(state, refind(edited, 1, 10), fresh); // 사진 더하기로 2쪽 10문제
  assert.equal(includedCount(second.pages), 15);
  assert.deepEqual(second.pages[0], edited[0], "고친 선택 그대로");
  assert.deepEqual(second.pages[1].problems.filter((p) => p.included).map((p) => p.id), ["n2-1", "n2-2", "n2-3", "n2-4", "n2-5", "n2-6"]);
  assert.deepEqual(second.state.notice, { reason: "web_free", max: 15, newOnly: true });
  assert.equal(second.state.active, false, "자동 고르기는 계속 꺼진 채");
  assert.deepEqual(editStats(second.pages, 0), { added: 0, deleted: 0, changed: 1 }, "사용자가 고친 것(1개 뺌)만 센다");

  // 또 고치고(1개 더 뺌) 3쪽을 찾아도 계속 보호된다 — 고칠 때마다 지금 있는 문제가 '정리됨'에 더해진다
  const again = toggleProblem(second.pages, 1, "n2-1"); // 14개
  const state2 = afterUserEdit(second.state, again);
  const third = applyAutoPick(state2, refind(again, 2, 4), fresh);
  assert.equal(includedCount(third.pages), 15);
  assert.deepEqual(third.pages[2].problems.map((p) => [p.id, p.included]), [["n3-1", true], ["n3-2", false], ["n3-3", false], ["n3-4", false]]);
});

test("고친 새 문서 ② 실패했던 쪽을 다시 찾을 때도 — 고친 선택은 그대로, 새 문제는 남은 한도 안에서", () => {
  const first = applyAutoPick(freshAutoPick(), saved(8, 8, null), fresh); // 16개 중 15개만
  assert.equal(includedCount(first.pages), 15);
  const edited = toggleProblem(first.pages, 0, "p1-1"); // 14개
  const out = applyAutoPick(afterUserEdit(first.state, edited), refind(edited, 2, 5), fresh);
  assert.deepEqual(out.pages.slice(0, 2), edited.slice(0, 2));
  assert.deepEqual(out.pages[2].problems.map((p) => p.included), [true, false, false, false, false]);
  assert.equal(includedCount(out.pages), 15);
});

test("고친 새 문서 ③ 고치기 전의 새 문서는 그대로 — 쪽을 다시 찾으면 전체를 문서 순서로 다시 고른다(기존 동작)", () => {
  const first = applyAutoPick(freshAutoPick(), saved(8, 8, null), fresh);
  const out = applyAutoPick(first.state, refind(first.pages, 2, 5), fresh);
  assert.equal(out.state.active, true);
  assert.equal(includedCount(out.pages), 15);
  assert.equal(out.state.notice?.newOnly, undefined, "처음 고르기 문구(앞에서부터)를 쓴다");
});

test("안내 줄 문구: 처음 고른 경우와 새로 찾은 문제만 잘린 경우는 문구가 다르고, 둘 다 한도 수를 싣는다(2026-12-26 사용자 승인)", () => {
  for (const reason of ["web_free", "credits", "per_run"] as const) {
    const initial = autoPickLine({ reason, max: 12 });
    const added = autoPickLine({ reason, max: 12, newOnly: true });
    assert.match(initial, /12/, reason);
    assert.match(initial, /앞에서부터 12문제만 골라 뒀어요/, reason);
    assert.match(added, /12/, reason);
    assert.match(added, /새로 찾은 문제/, reason);
    assert.doesNotMatch(added, /앞에서부터/, `${reason}: 기존 선택은 사용자가 고른 것일 수 있어 '앞에서부터'라고 하지 않는다`);
    assert.notEqual(initial, added);
  }
});

test("새 문서 동작은 그대로 — 복원 상태 없이 만든 자동 고르기(freshAutoPick·인자 없는 restoredAutoPick)는 새 규칙의 영향을 받지 않는다", () => {
  const first = applyAutoPick(freshAutoPick(), doc(8, 8, 6), fresh);
  assert.equal(includedCount(first.pages), 15);
  assert.deepEqual(first.state.notice, { reason: "web_free", max: 15 });
  // 인자 없는 restoredAutoPick() 은 예전처럼 아무것도 바꾸지 않는다(복원한 문서의 저장된 선택 보호)
  const pages = refind(saved(8, 7, null), 2, 8);
  const out = applyAutoPick(restoredAutoPick(), pages, fresh);
  assert.equal(out.pages, pages);
});

test("직접 그린 박스는 자동으로 넣고 빼도 처음 상태(initialIncluded)를 그대로 둔다 — 그린 박스를 한도 밖으로 밀어도 '고친 수'로 세지 않는다", () => {
  const pages: PageBoxes[] = [{ status: "done", problems: [...Array.from({ length: 15 }, (_, i) => q(`p1-${i + 1}`)), manualBox("m1"), manualBox("m2", false)] }];
  const { pages: out } = autoPick(pages, fresh);
  const [m1, m2] = out[0].problems.slice(15);
  // 16번째(직접 그린 박스)는 한도 밖이라 빠지지만, 처음부터 넣은 것이라는 기록은 그대로
  assert.deepEqual([m1.included, m1.initialIncluded], [false, true]);
  assert.deepEqual([m2.included, m2.initialIncluded], [false, true]);
  assert.ok(out[0].problems.slice(0, 15).every((p) => p.included && p.initialIncluded), "자동으로 찾은 문제는 initialIncluded 도 같이 정한다");
  // 한도 안에 있는 직접 그린 박스도 initialIncluded 는 건드리지 않는다
  const roomy = autoPick([{ status: "done", problems: [q("a"), manualBox("m3", false)] }], fresh).pages[0].problems;
  assert.deepEqual([roomy[1].included, roomy[1].initialIncluded], [true, true], "빼 둔 직접 박스도 한도 안이면 넣는다 — 처음 상태는 그대로");
});

test("자동으로 고르는 동안 사용자가 박스를 고쳤다고 세지 않는다 — web_box_edit changed=0, 고친 만큼만 changed 로", () => {
  const first = applyAutoPick(freshAutoPick(), doc(8, 8, 6), fresh);
  assert.deepEqual(editStats(first.pages, 0), { added: 0, deleted: 0, changed: 0 });
  const edited = toggleProblem(toggleProblem(first.pages, 0, "p1-1"), 2, "p3-6");
  assert.deepEqual(editStats(edited, 0), { added: 0, deleted: 0, changed: 2 });
});

// ---------------------------------------------------------------- 결과 화면에서 [문제 다시 고르기]로 돌아올 때(2026-12-13)
// 변환하고 나면 한도(웹 무료 남은 수·크레딧)가 줄어든다. 방금 변환한 선택이 그대로 남아 있으면 한도를 넘어 변환 버튼이 사라지므로
// 돌아올 때 새 한도에 다시 맞춘다: 고른 문제 중 문서 순서로 앞에서부터 한도만큼만 두고 나머지는 뺀다. 한도 안이면 그대로.

/** 변환 직후의 새 비결제 회원: 9문제 변환 → 웹 무료 6 남음(크레딧도 6) */
const afterNine: LimitInput = { credits: 6, paid: false, web_free_remaining: 6, max_problems: 30 };

test("돌아오기 ① 9문제를 골라 변환한 뒤 한도가 6이면 앞에서부터 6개만 남기고 나머지는 뺀다 — 안내는 '웹 무료 6'", () => {
  const first = applyAutoPick(freshAutoPick(), doc(5, 4), fresh); // 9개 모두 한도(15) 안
  assert.equal(includedCount(first.pages), 9);
  const back = refitToLimit(first.state, first.pages, afterNine);
  assert.deepEqual(pickedIds(back.pages), ids(doc(5, 4)).slice(0, 6));
  assert.deepEqual(back.state.notice, { reason: "web_free", max: 6 });
  // 뺀 문제는 '처음부터 뺀 것'이라 사용자가 고친 것으로 세지 않는다(web_box_edit changed)
  assert.deepEqual(editStats(back.pages, 0), { added: 0, deleted: 0, changed: 0 });
  assert.equal(back.pages[0].problems.length, 5, "박스는 하나도 사라지지 않는다");
  assert.equal(allProblems(back.pages).length, 9);
});

test("돌아오기 ② 한도 안이면 고른 것을 그대로 둔다 — 같은 배열·같은 상태", () => {
  const first = applyAutoPick(freshAutoPick(), doc(4), fresh);
  const back = refitToLimit(first.state, first.pages, afterNine);
  assert.equal(back.pages, first.pages);
  assert.equal(back.state.notice, null);
  // 딱 한도(6)여도 그대로
  const six = applyAutoPick(freshAutoPick(), doc(6), fresh);
  assert.equal(refitToLimit(six.state, six.pages, afterNine).pages, six.pages);
});

test("돌아오기 ③ 한도가 0이면 아무것도 바꾸지 않는다 — '다 씀' 안내가 맡는다", () => {
  const first = applyAutoPick(freshAutoPick(), doc(9), fresh);
  for (const me of [{ ...fresh, web_free_remaining: 0 }, { ...fresh, credits: 0 }]) {
    const back = refitToLimit(first.state, first.pages, me);
    assert.equal(back.pages, first.pages);
    assert.equal(back.state.notice, null);
  }
});

test("돌아오기 ④ 사용자가 앞쪽 문제를 빼 두었으면 뺀 채로 두고 고른 것만 앞에서부터 — 빼 둔 문제가 다시 들어오지 않는다", () => {
  // 1·2번을 빼고 3~9번(7개)을 골라 변환했다. 한도 4 → 3·4·5·6번
  let pages = applyAutoPick(freshAutoPick(), doc(9), fresh).pages;
  for (const id of ["p1-1", "p1-2"]) pages = toggleProblem(pages, 0, id);
  const state = afterUserEdit(freshAutoPick(), pages);
  const back = refitToLimit(state, pages, { ...fresh, credits: 4, web_free_remaining: 4 });
  assert.deepEqual(pickedIds(back.pages), ["p1-3", "p1-4", "p1-5", "p1-6"]);
  assert.ok(!pickedIds(back.pages).includes("p1-1"));
  assert.deepEqual(back.state.notice, { reason: "web_free", max: 4 });
  // 사용자가 직접 뺀 두 개(1·2번)는 계속 '고친 것' 으로 센다. 한도 때문에 뺀 것은 세지 않는다
  assert.deepEqual(editStats(back.pages, 0), { added: 0, deleted: 0, changed: 2 });
});

test("돌아오기 ⑤ 여러 쪽에 걸쳐도 문서 순서(쪽 번호 → 쪽 안 순서)로 앞에서부터", () => {
  const first = applyAutoPick(freshAutoPick(), doc(3, 3, 3), fresh);
  const back = refitToLimit(first.state, first.pages, { ...afterNine, credits: 5, web_free_remaining: 5 });
  assert.deepEqual(pickedIds(back.pages), ["p1-1", "p1-2", "p1-3", "p2-1", "p2-2"]);
});

test("돌아오기 ⑥ 한도를 정한 이유가 안내에 실린다 — 크레딧·한 번에 상한", () => {
  const first = applyAutoPick(freshAutoPick(), doc(10, 10, 10), paid);
  assert.equal(includedCount(first.pages), 30);
  // 결제 회원이 30문제를 변환하고 크레딧이 12 남았다
  const credits = refitToLimit(first.state, first.pages, { ...paid, credits: 12 });
  assert.equal(includedCount(credits.pages), 12);
  assert.deepEqual(credits.state.notice, { reason: "credits", max: 12 });
  // 한 번에 상한이 줄어든 경우
  const perRun = refitToLimit(first.state, first.pages, { ...paid, max_problems: 20 });
  assert.deepEqual(perRun.state.notice, { reason: "per_run", max: 20 });
});

test("돌아오기 ⑦ 직접 그린 박스도 넣은 수에 세고 처음 상태(initialIncluded)는 그대로 둔다", () => {
  const pages: PageBoxes[] = [{ status: "done", problems: [q("a"), q("b"), manualBox("m1"), q("c"), q("d")] }];
  const back = refitToLimit(restoredAutoPick(pages), pages, { ...fresh, credits: 3, web_free_remaining: 3 });
  assert.deepEqual(pickedIds(back.pages), ["a", "b", "m1"]);
  const m1 = back.pages[0].problems[2];
  assert.deepEqual([m1.included, m1.initialIncluded], [true, true]);
  const dropped = back.pages[0].problems.slice(3);
  assert.ok(dropped.every((p) => !p.included && !p.initialIncluded));
  // 한도가 더 줄면 직접 박스도 빠지지만 처음 상태는 그대로
  const less = refitToLimit(back.state, back.pages, { ...fresh, credits: 2, web_free_remaining: 2 });
  assert.deepEqual(pickedIds(less.pages), ["a", "b"]);
  assert.deepEqual([less.pages[0].problems[2].included, less.pages[0].problems[2].initialIncluded], [false, true]);
});

test("돌아오기 ⑧ 멱등 — 같은 한도로 다시 맞춰도 그대로, 이미 맞춘 문서는 같은 배열", () => {
  const first = applyAutoPick(freshAutoPick(), doc(9), fresh);
  const once = refitToLimit(first.state, first.pages, afterNine);
  const twice = refitToLimit(once.state, once.pages, afterNine);
  assert.equal(twice.pages, once.pages);
  assert.deepEqual(twice.state, once.state);
});

test("돌아오기 ⑨ 맞춘 뒤에는 자동 고르기가 꺼진다 — 쪽을 다시 찾아도 고른 것을 덮지 않고 새 문제만 남은 한도 안에서", () => {
  const first = applyAutoPick(freshAutoPick(), saved(9, null), fresh);
  const back = refitToLimit(first.state, first.pages, afterNine);
  assert.equal(back.state.active, false);
  assert.equal(includedCount(back.pages), 6);
  const found = applyAutoPick(back.state, refind(back.pages, 1, 5), afterNine);
  assert.equal(includedCount(found.pages), 6, "남은 한도 0 — 새 문제는 전부 빼고 이미 고른 6개는 그대로");
  assert.deepEqual(pickedIds(found.pages), pickedIds(back.pages));
  assert.ok(found.pages[1].problems.every((p) => !p.included));
});

test("돌아오기 ⑩ 한도를 넘지 않을 때 묵은 안내는 거두고, 지금 한도와 같은 안내는 둔다", () => {
  // 처음 고르기의 안내(웹 무료 15)가 남아 있는 상태
  const first = applyAutoPick(freshAutoPick(), doc(20), fresh);
  assert.deepEqual(first.state.notice, { reason: "web_free", max: 15 });
  // 한도가 그대로이고 고른 수도 한도 이하 → 안내 그대로(여전히 맞는 말)
  const same = refitToLimit(first.state, first.pages, fresh);
  assert.equal(same.pages, first.pages);
  assert.deepEqual(same.state.notice, { reason: "web_free", max: 15 });
  // 한도가 바뀌었는데(15→18) 고른 수(15)는 한도 안 → 묵은 안내는 거둔다
  const roomy = refitToLimit(first.state, first.pages, { ...fresh, credits: 18, web_free_remaining: 18 });
  assert.equal(roomy.pages, first.pages);
  assert.equal(roomy.state.notice, null);
});

test("돌아오기 ⑪ 안내 문구는 기존 '앞에서부터 N문제만 골라 뒀어요'를 쓴다(새 문구 없음)", () => {
  const first = applyAutoPick(freshAutoPick(), doc(9), fresh);
  const back = refitToLimit(first.state, first.pages, afterNine);
  assert.match(autoPickLine(back.state.notice!), /앞에서부터 6문제만 골라 뒀어요/);
});

test("돌아오기 ⑫ 문제가 없거나 쪽이 비어도 깨지지 않는다", () => {
  assert.deepEqual(refitToLimit(freshAutoPick(), [], afterNine).pages, []);
  const empty = doc(0, 0);
  assert.equal(refitToLimit(freshAutoPick(), empty, afterNine).pages, empty);
});

// ---- 12-15: 직접 그린 박스가 이미 한도를 채운 채 AI 를 돌린 경우(§5) — 새 문제는 하나도 안 넣고, 그 사실을 안내한다

/** 직접 그린 박스 n개(모두 넣음) — 사용자가 고친 문서라 자동 고르기는 꺼져 있다 */
const manualDoc = (n: number): PageBoxes[] => [
  { status: "done", problems: Array.from({ length: n }, (_, i) => ({ ...q(`m-${i + 1}`), manual: true })) },
];

test("직접 그린 박스 16개(한도 15) 뒤 AI 가 찾은 문제는 하나도 자동으로 넣지 않고, 안내는 '새로 찾은 문제만 잘림'이다", () => {
  const manual = manualDoc(16);
  const state = afterUserEdit(freshAutoPick(), manual);
  // AI 가 2쪽·3쪽에서 문제 6개를 찾았다(직접 그린 박스는 그대로 1쪽)
  const withFound: PageBoxes[] = [...manual, ...doc(0, 3, 3).slice(1).map((p) => ({ ...p }))];
  const result = applyAutoPick(state, withFound, fresh);
  assert.equal(includedCount(result.pages), 16, "넣은 수는 16 그대로 — AI 문제는 0개 추가");
  assert.ok(allProblems(result.pages).filter((p) => !p.manual).every((p) => !p.included && !p.initialIncluded), "AI 문제는 모두 뺀 채(처음부터 뺀 것)");
  assert.deepEqual(result.state.notice, { reason: "web_free", max: 15, newOnly: true });
});

test("안내를 지금 보여도 되는가 — 처음 고르기 안내는 고른 수가 한도 그대로일 때만, 새 문제만 잘린 안내는 한도를 넘겨도 보인다", () => {
  assert.equal(autoNoteVisible(null, 15, 15), false, "안내 없음");
  // 처음 고르기: 15문제를 골라 둔 그대로
  assert.equal(autoNoteVisible({ reason: "web_free", max: 15 }, 15, 15), true);
  // 사용자가 하나 더 넣어 한도를 넘겼거나(16) 하나 빼서 달라졌으면(14) 더는 맞는 말이 아니다
  assert.equal(autoNoteVisible({ reason: "web_free", max: 15 }, 16, 15), false);
  assert.equal(autoNoteVisible({ reason: "web_free", max: 15 }, 14, 15), false);
  // 새 문제만 잘린 안내(직접 그린 박스가 한도를 이미 채움): 고른 수가 한도를 넘어도(16>15) 'AI 문제는 안 넣었다'는 말은 맞다
  assert.equal(autoNoteVisible({ reason: "web_free", max: 15, newOnly: true }, 16, 15), true);
  assert.equal(autoNoteVisible({ reason: "web_free", max: 15, newOnly: true }, 15, 15), true);
});
