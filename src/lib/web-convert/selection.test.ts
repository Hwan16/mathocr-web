// node --experimental-strip-types --test src/lib/web-convert/selection.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addProblem,
  clearSelection,
  deleteFigure,
  deleteProblem,
  editStats,
  emptyPages,
  includedCount,
  isPageBoxesList,
  numberProblems,
  pickLimit,
  toggleProblem,
  webFreeLeft,
  type PageBoxes,
  type ProblemBox,
} from "./selection.ts";

const q = (id: string, x: number, y: number): ProblemBox => ({
  id,
  box: { x, y, w: 0.4, h: 0.2 },
  figures: [],
  included: false,
  initialIncluded: false,
});
const page = (...problems: ProblemBox[]): PageBoxes => ({ status: "done", problems });

test("고를 수 있는 수: 비결제는 남은 무료 수·크레딧·한 번 상한 중 가장 작은 값", () => {
  const base = { credits: 15, paid: false, web_free_remaining: 5, max_problems: 5 };
  // 남은 무료 5 = 한 번 상한 5 — 이유는 '웹 무료'(이번에 다 쓰면 웹에서는 끝)
  assert.deepEqual(pickLimit(base), { max: 5, reason: "web_free" });
  assert.deepEqual(pickLimit({ ...base, web_free_remaining: 2 }), { max: 2, reason: "web_free" });
  assert.deepEqual(pickLimit({ ...base, credits: 3 }), { max: 3, reason: "credits" });
  assert.deepEqual(pickLimit({ ...base, web_free_remaining: 0 }), { max: 0, reason: "web_free" });
});

test("고를 수 있는 수: 결제 회원은 웹 무료 한도를 보지 않는다(서버는 null 을 준다)", () => {
  const paid = { credits: 200, paid: true, web_free_remaining: null, max_problems: 5 };
  assert.deepEqual(pickLimit(paid), { max: 5, reason: "per_run" });
  assert.deepEqual(pickLimit({ ...paid, credits: 1 }), { max: 1, reason: "credits" });
  assert.deepEqual(pickLimit({ ...paid, web_free_remaining: 0 }), { max: 5, reason: "per_run" });
});

test("'웹 무료 m문제 남음': 결제 회원은 없음, 크레딧이 더 적으면 크레딧 수", () => {
  const free = { credits: 15, paid: false, web_free_remaining: 5, max_problems: 5 };
  assert.equal(webFreeLeft(free), 5);
  assert.equal(webFreeLeft({ ...free, credits: 2 }), 2);
  assert.equal(webFreeLeft({ ...free, web_free_remaining: 0 }), 0);
  assert.equal(webFreeLeft({ ...free, paid: true, web_free_remaining: null }), null);
});

const picked = (pages: PageBoxes[]) => pages.flatMap((p) => p.problems).map((p) => p.included);
const all = (...problems: ProblemBox[]) => page(...problems.map((p) => ({ ...p, included: true, initialIncluded: true })));

test("번호는 넣은 문제만 쪽 순서대로", () => {
  const pages = toggleProblem([all(q("a", 0, 0), q("b", 0, 0.3)), all(q("c", 0, 0))], 0, "b");
  const n = numberProblems(pages);
  assert.equal(n.get("a"), 1);
  assert.equal(n.get("b"), undefined);
  assert.equal(n.get("c"), 2);
});

test("모두 빼기 뒤 다시 고르기", () => {
  let pages = [all(q("a", 0, 0), q("b", 0, 0.3)), all(q("c", 0, 0))];
  pages = clearSelection(pages);
  assert.equal(includedCount(pages), 0);
  assert.deepEqual(picked(toggleProblem(pages, 1, "c")), [false, false, true]);
});

test("직접 그린 박스는 읽는 순서(왼쪽 단 → 오른쪽 단)에 끼워 넣는다", () => {
  const base = [page(q("l1", 0.05, 0.1), q("l2", 0.05, 0.6), q("r1", 0.55, 0.1))];
  const mid = addProblem(base, 0, "new", { x: 0.05, y: 0.35, w: 0.4, h: 0.1 });
  assert.deepEqual(mid[0].problems.map((p) => p.id), ["l1", "new", "l2", "r1"]);
  const right = addProblem(base, 0, "new", { x: 0.55, y: 0.5, w: 0.4, h: 0.1 });
  assert.deepEqual(right[0].problems.map((p) => p.id), ["l1", "l2", "r1", "new"]);
  assert.equal(right[0].problems[3].included, true);
  assert.equal(right[0].problems[3].manual, true);
});

test("지우기와 box_edit 집계", () => {
  let pages = [all(q("a", 0, 0), q("b", 0, 0.3))];
  pages[0].problems[0].figures = [{ id: "f", box: { x: 0, y: 0, w: 0.1, h: 0.1 } }];
  pages = deleteFigure(pages, 0, "f");
  assert.equal(pages[0].problems[0].figures.length, 0);
  pages = deleteProblem(pages, 0, "b");
  pages = toggleProblem(pages, 0, "a");
  pages = addProblem(pages, 0, "m", { x: 0.5, y: 0.5, w: 0.3, h: 0.2 });
  assert.deepEqual(editStats(pages, 2), { added: 1, deleted: 2, changed: 1 });
});

test("저장해 둔 값 검사", () => {
  const pages = [all(q("a", 0, 0))];
  assert.equal(isPageBoxesList(JSON.parse(JSON.stringify(pages)), 1), true);
  assert.equal(isPageBoxesList(pages, 2), false);
  // 12-15: 올리면 바로 확인 화면이고 AI 는 버튼으로만 돈다 — 직접 그린 박스만 있는 '아직 안 찾은 쪽'도 저장된다
  assert.equal(isPageBoxesList(emptyPages(1), 1), true);
  assert.equal(isPageBoxesList([{ status: "searching", problems: [] }], 1), false);
  assert.equal(isPageBoxesList([{ status: "done", problems: [{ id: "a" }] }], 1), false);
  assert.equal(isPageBoxesList(null, 1), false);
});
