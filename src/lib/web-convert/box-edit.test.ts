// node --experimental-strip-types --test src/lib/web-convert/box-edit.test.ts
// 문제 확인 화면의 박스 고치기(옮기기·크기 조절·그림 붙이기) 순수 규칙. 화면(BoxLayer)은 이 함수들만 부른다.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ADD_PROBLEM_H,
  ADD_PROBLEM_W,
  addFigure,
  allProblems,
  chooseFigureParent,
  clampBoxToPage,
  deleteProblem,
  findParentProblem,
  isPageBoxesList,
  moveBox,
  newFigureBoxIn,
  newProblemBoxIn,
  numberProblems,
  owningProblemId,
  pickVisiblePage,
  resizeBox,
  setBoxGeometry,
  sameBox,
  type Handle,
  type PageBoxes,
  type ProblemBox,
} from "./selection.ts";
import { MIN_BOX_PX, type NormBox } from "./browser/layout-refine.ts";

/** 쪽 1000 × 1400 px — 최소 크기 20px 는 가로 0.02·세로 약 0.0143 */
const PAGE = { width: 1000, height: 1400 };
const MIN_W = MIN_BOX_PX / PAGE.width;
const MIN_H = MIN_BOX_PX / PAGE.height;
const EPS = 1e-9;

const near = (actual: number, expected: number, message?: string) => assert.ok(Math.abs(actual - expected) < EPS, `${message ?? ""} ${actual} ≠ ${expected}`);
const nearBox = (actual: NormBox, expected: NormBox, message?: string) => {
  for (const k of ["x", "y", "w", "h"] as const) near(actual[k], expected[k], `${message ?? ""} ${k}`);
};
/** 거의 같은 자리(0.2% 이내) — 겹쳐 쌓였는지 */
const nearSameSpot = (a: NormBox, b: NormBox) => (["x", "y", "w", "h"] as const).every((k) => Math.abs(a[k] - b[k]) < 0.002);
const inside = (b: NormBox) => b.x >= -EPS && b.y >= -EPS && b.x + b.w <= 1 + EPS && b.y + b.h <= 1 + EPS && b.w > 0 && b.h > 0;

const BOX: NormBox = { x: 0.3, y: 0.3, w: 0.2, h: 0.1 };

// ---------------------------------------------------------------- 옮기기

test("옮기기: 델타만큼 가고 크기는 그대로", () => {
  const out = moveBox(BOX, 0.1, -0.05);
  nearBox(out, { x: 0.4, y: 0.25, w: 0.2, h: 0.1 });
});

test("옮기기: 쪽 밖으로는 못 나간다 — 가장자리에 붙고 크기는 줄지 않는다", () => {
  nearBox(moveBox(BOX, -5, 0), { x: 0, y: 0.3, w: 0.2, h: 0.1 }, "왼쪽");
  nearBox(moveBox(BOX, 5, 0), { x: 0.8, y: 0.3, w: 0.2, h: 0.1 }, "오른쪽");
  nearBox(moveBox(BOX, 0, -5), { x: 0.3, y: 0, w: 0.2, h: 0.1 }, "위");
  nearBox(moveBox(BOX, 0, 5), { x: 0.3, y: 0.9, w: 0.2, h: 0.1 }, "아래");
  nearBox(moveBox(BOX, 9, 9), { x: 0.8, y: 0.9, w: 0.2, h: 0.1 }, "모서리");
});

test("옮기기: 델타 0 이면 그대로, 숫자가 아닌 값(NaN)은 무시한다", () => {
  assert.ok(sameBox(moveBox(BOX, 0, 0), BOX));
  assert.ok(sameBox(moveBox(BOX, Number.NaN, 0.1), moveBox(BOX, 0, 0.1)));
});

// ---------------------------------------------------------------- 크기 조절(손잡이 8개)

test("크기 조절: 변 손잡이는 그 변만 움직이고 반대쪽 변은 고정", () => {
  nearBox(resizeBox(BOX, "e", 0.1, 0.4, PAGE), { x: 0.3, y: 0.3, w: 0.3, h: 0.1 }, "e");
  nearBox(resizeBox(BOX, "w", -0.1, 0.4, PAGE), { x: 0.2, y: 0.3, w: 0.3, h: 0.1 }, "w");
  nearBox(resizeBox(BOX, "s", 0.4, 0.1, PAGE), { x: 0.3, y: 0.3, w: 0.2, h: 0.2 }, "s");
  nearBox(resizeBox(BOX, "n", 0.4, -0.1, PAGE), { x: 0.3, y: 0.2, w: 0.2, h: 0.2 }, "n");
});

test("크기 조절: 모서리 손잡이는 두 변을 함께 움직인다", () => {
  nearBox(resizeBox(BOX, "se", 0.1, 0.1, PAGE), { x: 0.3, y: 0.3, w: 0.3, h: 0.2 }, "se");
  nearBox(resizeBox(BOX, "nw", -0.1, -0.1, PAGE), { x: 0.2, y: 0.2, w: 0.3, h: 0.2 }, "nw");
  nearBox(resizeBox(BOX, "ne", 0.1, -0.1, PAGE), { x: 0.3, y: 0.2, w: 0.3, h: 0.2 }, "ne");
  nearBox(resizeBox(BOX, "sw", -0.1, 0.1, PAGE), { x: 0.2, y: 0.3, w: 0.3, h: 0.2 }, "sw");
});

test("크기 조절: 줄여도 최소 크기(MIN_BOX_PX)에서 멈춘다 — 반대쪽 변은 그대로, 뒤집히지 않는다", () => {
  // 오른쪽 손잡이를 왼쪽으로 한참 끌어도 폭은 최소(20px)
  const e = resizeBox(BOX, "e", -0.9, 0, PAGE);
  nearBox(e, { x: 0.3, y: 0.3, w: MIN_W, h: 0.1 }, "e");
  // 왼쪽 손잡이를 오른쪽으로 한참 끌어도 오른쪽 변(0.5)이 그대로
  const w = resizeBox(BOX, "w", 0.9, 0, PAGE);
  near(w.x + w.w, 0.5, "w 오른쪽 변");
  near(w.w, MIN_W, "w 폭");
  const n = resizeBox(BOX, "n", 0, 0.9, PAGE);
  near(n.y + n.h, 0.4, "n 아래 변");
  near(n.h, MIN_H, "n 높이");
  const s = resizeBox(BOX, "s", 0, -0.9, PAGE);
  nearBox(s, { x: 0.3, y: 0.3, w: 0.2, h: MIN_H }, "s");
  // 모서리: 두 축 모두 최소
  const nwSmall = resizeBox(BOX, "nw", 0.9, 0.9, PAGE);
  near(nwSmall.w, MIN_W);
  near(nwSmall.h, MIN_H);
  near(nwSmall.x + nwSmall.w, 0.5);
  near(nwSmall.y + nwSmall.h, 0.4);
});

test("크기 조절: 최소 크기는 인자로 키울 수 있다(작은 화면에서 손잡이가 겹치지 않게)", () => {
  const big = resizeBox(BOX, "e", -0.9, 0, PAGE, 64);
  near(big.w, 64 / PAGE.width);
  near(big.x, 0.3);
});

test("크기 조절: 쪽 밖으로는 못 나간다", () => {
  near(resizeBox(BOX, "e", 5, 0, PAGE).x + resizeBox(BOX, "e", 5, 0, PAGE).w, 1, "e");
  near(resizeBox(BOX, "w", -5, 0, PAGE).x, 0, "w");
  near(resizeBox(BOX, "n", 0, -5, PAGE).y, 0, "n");
  near(resizeBox(BOX, "s", 0, 5, PAGE).y + resizeBox(BOX, "s", 0, 5, PAGE).h, 1, "s");
  const corner = resizeBox(BOX, "se", 5, 5, PAGE);
  near(corner.x + corner.w, 1);
  near(corner.y + corner.h, 1);
});

test("크기 조절: 델타 0 이면 그대로(최소보다 큰 박스)", () => {
  for (const h of ["n", "s", "e", "w", "nw", "ne", "sw", "se"] as Handle[]) assert.ok(sameBox(resizeBox(BOX, h, 0, 0, PAGE), BOX), h);
});

test("크기 조절: 어떤 손잡이·어떤 델타여도 결과는 쪽 안에 있고 폭·높이가 양수다(무작위 500번)", () => {
  const handles: Handle[] = ["n", "s", "e", "w", "nw", "ne", "sw", "se"];
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 3 - 1.5;
  for (let i = 0; i < 500; i++) {
    const out = resizeBox(BOX, handles[i % 8], rnd(), rnd(), PAGE);
    assert.ok(inside(out), JSON.stringify(out));
    assert.ok(out.w >= MIN_W - EPS && out.h >= MIN_H - EPS, JSON.stringify(out));
  }
});

test("clampBoxToPage: 쪽 밖으로 나간 값을 안으로 되돌리고, 숫자가 아니면 null", () => {
  nearBox(clampBoxToPage({ x: -0.1, y: 0.95, w: 0.3, h: 0.3 })!, { x: 0, y: 0.7, w: 0.3, h: 0.3 });
  assert.equal(clampBoxToPage({ x: Number.NaN, y: 0, w: 0.1, h: 0.1 }), null);
  assert.equal(clampBoxToPage({ x: 0, y: 0, w: 0, h: 0.1 }), null);
});

// ---------------------------------------------------------------- 그림 소속

const prob = (id: string, box: NormBox, extra: Partial<ProblemBox> = {}): ProblemBox => ({
  id,
  box,
  figures: [],
  included: true,
  initialIncluded: true,
  ...extra,
});
const fig = (id: string, box: NormBox) => ({ id, box });
const doc = (...problems: ProblemBox[]): PageBoxes[] => [{ status: "done", problems }];
const figuresOf = (pages: PageBoxes[], problemId: string) => allProblems(pages).find((p) => p.id === problemId)!.figures.map((f) => f.id);

const LEFT: NormBox = { x: 0.05, y: 0.1, w: 0.4, h: 0.3 };
const RIGHT: NormBox = { x: 0.55, y: 0.1, w: 0.4, h: 0.3 };

test("그림 부모 찾기: 그림 중심을 품은 문제 — 없으면 null", () => {
  const problems = [prob("a", LEFT), prob("b", RIGHT)];
  assert.equal(findParentProblem(problems, { x: 0.1, y: 0.15, w: 0.1, h: 0.1 })?.id, "a");
  assert.equal(findParentProblem(problems, { x: 0.6, y: 0.15, w: 0.1, h: 0.1 })?.id, "b");
  assert.equal(findParentProblem(problems, { x: 0.46, y: 0.5, w: 0.08, h: 0.08 }), null, "어느 문제에도 안 들어감");
});

test("그림 부모 찾기: 박스가 겹치면 그림과 더 많이 겹치는 쪽, 같으면 작은 쪽(앱 규칙)", () => {
  const a = prob("a", { x: 0.0, y: 0.1, w: 0.5, h: 0.3 });
  const b = prob("b", { x: 0.3, y: 0.1, w: 0.4, h: 0.3 }); // a 와 가로로 겹친다. a 보다 작다
  // 그림 중심(0.37)은 둘 다에 있다 — a 쪽에 더 많이 걸쳐 있어 a
  assert.equal(findParentProblem([a, b], { x: 0.22, y: 0.2, w: 0.3, h: 0.1 })?.id, "a");
  // b 쪽에 더 걸치면 b
  assert.equal(findParentProblem([a, b], { x: 0.28, y: 0.2, w: 0.3, h: 0.1 })?.id, "b");
  // 그림 전체가 둘 다에 들어 있으면 겹침이 같으니 작은 b
  assert.equal(findParentProblem([a, b], { x: 0.32, y: 0.2, w: 0.1, h: 0.1 })?.id, "b");
  assert.equal(findParentProblem([b, a], { x: 0.32, y: 0.2, w: 0.1, h: 0.1 })?.id, "b", "목록 순서와 무관");
});

test("그림 부모 찾기: 넓이 없는 점이면 목록 앞쪽 박스(앱: 먼저 만든 박스)", () => {
  const a = prob("a", { x: 0.1, y: 0.1, w: 0.5, h: 0.5 });
  const b = prob("b", { x: 0.2, y: 0.2, w: 0.2, h: 0.2 });
  assert.equal(findParentProblem([a, b], { x: 0.3, y: 0.3, w: 0, h: 0 })?.id, "a");
});

test("옮긴 그림: 다른 문제 안으로 옮기면 소속이 바뀌고, 옛 문제에서는 빠진다", () => {
  const pages = doc(prob("a", LEFT, { figures: [fig("f", { x: 0.1, y: 0.15, w: 0.1, h: 0.1 })] }), prob("b", RIGHT));
  const out = setBoxGeometry(pages, 0, { kind: "figure", id: "f" }, { x: 0.65, y: 0.15, w: 0.1, h: 0.1 });
  assert.deepEqual(figuresOf(out, "a"), []);
  assert.deepEqual(figuresOf(out, "b"), ["f"]);
  assert.deepEqual(allProblems(out)[1].figures[0].box, { x: 0.65, y: 0.15, w: 0.1, h: 0.1 });
});

test("옮긴 그림: 어느 문제에도 안 들어가는 자리면 옛 문제에 그대로 남는다(그림을 잃지 않는다)", () => {
  const pages = doc(prob("a", LEFT, { figures: [fig("f", { x: 0.1, y: 0.15, w: 0.1, h: 0.1 })] }), prob("b", RIGHT));
  const out = setBoxGeometry(pages, 0, { kind: "figure", id: "f" }, { x: 0.46, y: 0.6, w: 0.08, h: 0.08 });
  assert.deepEqual(figuresOf(out, "a"), ["f"]);
});

test("문제 박스를 옮겨 그림이 밖으로 빠지면: 그림을 품은 다른 문제가 있으면 거기로, 없으면 옛 문제에 남는다", () => {
  const f = fig("f", { x: 0.1, y: 0.15, w: 0.1, h: 0.1 });
  // 문제 a 를 오른쪽 아래로 치웠고, 그림 자리를 b 가 품고 있다
  const covered = doc(prob("a", LEFT, { figures: [f] }), prob("b", { x: 0.0, y: 0.05, w: 0.3, h: 0.4 }));
  const moved = setBoxGeometry(covered, 0, { kind: "problem", id: "a" }, { x: 0.5, y: 0.5, w: 0.4, h: 0.3 });
  assert.deepEqual(figuresOf(moved, "a"), []);
  assert.deepEqual(figuresOf(moved, "b"), ["f"]);
  // 품은 문제가 없으면 옛 문제에 남는다
  const alone = doc(prob("a", LEFT, { figures: [f] }));
  const away = setBoxGeometry(alone, 0, { kind: "problem", id: "a" }, { x: 0.5, y: 0.5, w: 0.4, h: 0.3 });
  assert.deepEqual(figuresOf(away, "a"), ["f"]);
});

test("문제 박스를 옮겨도 그림이 아직 안에 있으면 소속은 그대로 — 겹친 박스 때문에 튀지 않는다(앱 규칙)", () => {
  const f = fig("f", { x: 0.35, y: 0.25, w: 0.08, h: 0.08 });
  // b 는 a 보다 작고 그림도 품고 있어 '처음부터 찾으면' b 로 갈 것이다 — 그러나 a 가 아직 그림을 품고 있다
  const pages = doc(prob("a", LEFT, { figures: [f] }), prob("b", { x: 0.3, y: 0.2, w: 0.2, h: 0.2 }));
  const out = setBoxGeometry(pages, 0, { kind: "problem", id: "a" }, { x: 0.04, y: 0.11, w: 0.4, h: 0.3 });
  assert.deepEqual(figuresOf(out, "a"), ["f"]);
  assert.deepEqual(figuresOf(out, "b"), []);
});

test("옮긴 그림은 그 문제 안의 읽는 순서(위→아래, 왼쪽→오른쪽)에 맞는 자리로 들어간다 — 다른 그림의 순서는 건드리지 않는다", () => {
  const top = fig("top", { x: 0.1, y: 0.12, w: 0.1, h: 0.05 });
  const mid = fig("mid", { x: 0.1, y: 0.2, w: 0.1, h: 0.05 });
  const low = fig("low", { x: 0.1, y: 0.3, w: 0.1, h: 0.05 });
  const pages = doc(prob("a", LEFT, { figures: [top, mid, low] }));
  // low 를 맨 위로 올린다
  const out = setBoxGeometry(pages, 0, { kind: "figure", id: "low" }, { x: 0.1, y: 0.1, w: 0.1, h: 0.05 });
  assert.deepEqual(figuresOf(out, "a"), ["low", "top", "mid"]);
  // 제자리에서 조금 움직이면 순서 그대로
  const nudged = setBoxGeometry(pages, 0, { kind: "figure", id: "mid" }, { x: 0.12, y: 0.21, w: 0.1, h: 0.05 });
  assert.deepEqual(figuresOf(nudged, "a"), ["top", "mid", "low"]);
});

test("그림 그리기: 시작한 문제 박스에 붙고, 그 박스 밖으로 나간 부분은 잘린다", () => {
  const pages = doc(prob("a", LEFT), prob("b", RIGHT));
  const out = addFigure(pages, 0, "f1", { x: 0.3, y: 0.2, w: 0.4, h: 0.1 }, PAGE, "a");
  assert.deepEqual(figuresOf(out, "a"), ["f1"]);
  nearBox(allProblems(out)[0].figures[0].box, { x: 0.3, y: 0.2, w: 0.15, h: 0.1 }, "문제 a 의 오른쪽 끝(0.45)에서 잘림");
  assert.deepEqual(figuresOf(out, "b"), []);
});

test("그림 그리기: 부모를 안 주면 그림이 가장 많이 겹치는 문제 박스에 붙는다", () => {
  const pages = doc(prob("a", LEFT), prob("b", RIGHT));
  const out = addFigure(pages, 0, "f1", { x: 0.6, y: 0.15, w: 0.2, h: 0.1 }, PAGE);
  assert.deepEqual(figuresOf(out, "b"), ["f1"]);
});

test("그림 그리기: 어느 문제에도 안 들어가면 아무것도 바뀌지 않는다(같은 배열을 돌려준다)", () => {
  const pages = doc(prob("a", LEFT));
  assert.equal(addFigure(pages, 0, "f1", { x: 0.6, y: 0.6, w: 0.2, h: 0.1 }, PAGE), pages);
});

test("그림 그리기: 문제 박스에 잘리고 나니 최소 크기보다 작으면 만들지 않는다", () => {
  const pages = doc(prob("a", LEFT));
  // 오른쪽 끝(0.45)에서 0.005 만 안쪽 — 폭 5px
  assert.equal(addFigure(pages, 0, "f1", { x: 0.445, y: 0.2, w: 0.3, h: 0.1 }, PAGE, "a"), pages);
});

test("그림 그리기: 뺀(넣지 않은) 문제에도 그릴 수 있다 — 그림은 그 문제를 따라간다", () => {
  const pages = doc(prob("a", LEFT, { included: false, initialIncluded: false }));
  const out = addFigure(pages, 0, "f1", { x: 0.1, y: 0.15, w: 0.1, h: 0.1 }, PAGE, "a");
  assert.deepEqual(figuresOf(out, "a"), ["f1"]);
});

// ---------------------------------------------------------------- 저장·번호·표시

test("옮기거나 크기를 바꾼 박스는 '손댄 박스'로 표시한다(edited) — 다른 박스는 그대로", () => {
  const pages = doc(prob("a", LEFT), prob("b", RIGHT));
  const out = setBoxGeometry(pages, 0, { kind: "problem", id: "a" }, { x: 0.06, y: 0.1, w: 0.4, h: 0.3 });
  assert.equal(allProblems(out)[0].edited, true);
  assert.equal(allProblems(out)[1].edited, undefined);
  assert.equal(allProblems(out)[1], allProblems(pages)[1], "손대지 않은 박스는 같은 객체");
  // 원본은 바꾸지 않는다
  assert.equal(allProblems(pages)[0].edited, undefined);
  assert.deepEqual(allProblems(pages)[0].box, LEFT);
});

test("같은 모양으로 '옮기면' 아무것도 바뀌지 않는다(같은 배열) — 눌렀다 뗀 것을 고친 것으로 세지 않는다", () => {
  const pages = doc(prob("a", LEFT));
  assert.equal(setBoxGeometry(pages, 0, { kind: "problem", id: "a" }, { ...LEFT }), pages);
  assert.equal(setBoxGeometry(pages, 0, { kind: "problem", id: "nope" }, LEFT), pages);
  assert.equal(setBoxGeometry(pages, 0, { kind: "figure", id: "nope" }, LEFT), pages);
  assert.equal(setBoxGeometry(pages, 0, { kind: "problem", id: "a" }, { x: Number.NaN, y: 0, w: 0.1, h: 0.1 }), pages);
});

test("직접 그린 문제 박스를 옮겨 읽는 순서가 바뀌면 번호도 따라간다 — 자동으로 찾은 박스는 옮겨도 번호 순서가 그대로", () => {
  const auto1 = prob("auto1", { x: 0.05, y: 0.1, w: 0.4, h: 0.1 });
  const auto2 = prob("auto2", { x: 0.05, y: 0.3, w: 0.4, h: 0.1 });
  const auto3 = prob("auto3", { x: 0.05, y: 0.5, w: 0.4, h: 0.1 });
  const drawn = prob("drawn", { x: 0.05, y: 0.7, w: 0.4, h: 0.1 }, { manual: true });
  const pages = doc(auto1, auto2, auto3, drawn);
  const order = (p: PageBoxes[]) => [...numberProblems(p)].map(([id]) => id);
  // 직접 그린 박스를 2번 자리로 올린다 → 읽는 순서대로 2번이 된다
  const up = setBoxGeometry(pages, 0, { kind: "problem", id: "drawn" }, { x: 0.05, y: 0.2, w: 0.4, h: 0.08 });
  assert.deepEqual(order(up), ["auto1", "drawn", "auto2", "auto3"]);
  // 자동 박스는 어디로 옮겨도 모델이 준 순서 그대로
  const autoMoved = setBoxGeometry(pages, 0, { kind: "problem", id: "auto1" }, { x: 0.05, y: 0.8, w: 0.4, h: 0.1 });
  assert.deepEqual(order(autoMoved), ["auto1", "auto2", "auto3", "drawn"]);
});

test("옮긴 박스를 지우면 그림도 함께 사라진다(그림은 문제에 딸려 있다)", () => {
  const pages = doc(prob("a", LEFT, { figures: [fig("f", { x: 0.1, y: 0.15, w: 0.1, h: 0.1 })] }));
  const moved = setBoxGeometry(pages, 0, { kind: "problem", id: "a" }, { x: 0.1, y: 0.15, w: 0.4, h: 0.3 });
  assert.equal(allProblems(deleteProblem(moved, 0, "a")).length, 0);
});

test("옛 저장분(edited 필드 없음)도 그대로 읽고, 고친 뒤 저장 모양도 같은 검사를 통과한다", () => {
  const old = JSON.parse(JSON.stringify(doc(prob("a", LEFT, { figures: [fig("f", { x: 0.1, y: 0.15, w: 0.1, h: 0.1 })] }))));
  assert.equal(isPageBoxesList(old, 1), true);
  const edited = setBoxGeometry(old, 0, { kind: "figure", id: "f" }, { x: 0.12, y: 0.15, w: 0.1, h: 0.1 });
  assert.equal(isPageBoxesList(JSON.parse(JSON.stringify(edited)), 1), true);
  assert.equal(allProblems(edited)[0].figures[0].edited, true);
});

test("여러 쪽: 다른 쪽은 건드리지 않는다", () => {
  const pages: PageBoxes[] = [
    { status: "done", problems: [prob("a", LEFT)] },
    { status: "done", problems: [prob("b", RIGHT)] },
  ];
  const out = setBoxGeometry(pages, 1, { kind: "problem", id: "b" }, { x: 0.5, y: 0.1, w: 0.4, h: 0.3 });
  assert.equal(out[0], pages[0]);
  assert.notEqual(out[1], pages[1]);
  // 쪽 번호가 틀리면 아무 일도 없다
  assert.equal(setBoxGeometry(pages, 0, { kind: "problem", id: "b" }, LEFT), pages);
});

// ---------------------------------------------------------------- [추가] 버튼(손가락 기기) — 보이는 쪽 고르기·놓을 자리·크기·그림 부모
// 손가락은 끌어서 그릴 수 없으니, 버튼으로 새 박스를 '화면에 보이는 자리'에 놓고 곧바로 고르게 한다.

/** 화면(보이는 영역)은 위 100 ~ 아래 700 px */
const VIEW = { top: 100, bottom: 700 };

test("보이는 쪽 고르기: 한 쪽이 통째로 보이면 그 쪽 전체", () => {
  const hit = pickVisiblePage([{ index: 0, top: 200, height: 400 }], VIEW)!;
  assert.equal(hit.index, 0);
  near(hit.band.y0, 0);
  near(hit.band.y1, 1);
});

test("보이는 쪽 고르기: 위가 잘려 있으면 보이는 부분만(0~1 쪽 좌표)", () => {
  // 쪽이 화면 위로 300px 올라가 있다 — 쪽 높이 1000, top=-200 → 화면 안은 y 300~900 (쪽 좌표 0.3~0.9 가 아니라 보이는 100~700 에 해당)
  const hit = pickVisiblePage([{ index: 0, top: -200, height: 1000 }], VIEW)!;
  near(hit.band.y0, 0.3);
  near(hit.band.y1, 0.9);
});

test("보이는 쪽 고르기: 두 쪽이 보이면 더 많이 보이는 쪽, 같으면 앞 쪽", () => {
  const pages = [
    { index: 0, top: -300, height: 600 }, // 보이는 부분 100~300 = 200px
    { index: 1, top: 300, height: 600 }, // 보이는 부분 300~700 = 400px
  ];
  assert.equal(pickVisiblePage(pages, VIEW)!.index, 1);
  const tie = [
    { index: 0, top: 100, height: 300 },
    { index: 1, top: 400, height: 300 },
  ];
  assert.equal(pickVisiblePage(tie, VIEW)!.index, 0);
});

test("보이는 쪽 고르기: 하나도 안 보이면 화면 가운데에 가장 가까운 쪽의 가장자리 — 위쪽 쪽이면 아래 끝, 아래쪽 쪽이면 위 끝", () => {
  const above = pickVisiblePage([{ index: 0, top: -900, height: 800 }], VIEW)!;
  assert.equal(above.index, 0);
  near(above.band.y0, 1);
  near(above.band.y1, 1);
  const below = pickVisiblePage([{ index: 0, top: 900, height: 800 }], VIEW)!;
  near(below.band.y0, 0);
  near(below.band.y1, 0);
  const nearest = pickVisiblePage(
    [
      { index: 0, top: -2000, height: 800 },
      { index: 1, top: 1000, height: 800 },
    ],
    VIEW,
  )!;
  assert.equal(nearest.index, 1, "가운데(400)에서 1000 쪽이 더 가깝다");
});

test("보이는 쪽 고르기: 쪽이 없거나 높이가 0·숫자가 아니면 null", () => {
  assert.equal(pickVisiblePage([], VIEW), null);
  assert.equal(pickVisiblePage([{ index: 0, top: 200, height: 0 }], VIEW), null);
  assert.equal(pickVisiblePage([{ index: 0, top: Number.NaN, height: 300 }], VIEW), null);
});

test("새 문제 박스: 쪽 폭의 70%·높이 18%, 가로 가운데, 보이는 영역의 세로 가운데", () => {
  const box = newProblemBoxIn(PAGE, { y0: 0.2, y1: 0.6 }, []);
  nearBox(box, { x: 0.15, y: 0.4 - ADD_PROBLEM_H / 2, w: ADD_PROBLEM_W, h: ADD_PROBLEM_H });
  assert.equal(ADD_PROBLEM_W, 0.7);
  assert.equal(ADD_PROBLEM_H, 0.18);
});

test("새 문제 박스: 쪽 위·아래 끝에서도 쪽 밖으로 안 나간다", () => {
  const top = newProblemBoxIn(PAGE, { y0: 0, y1: 0 }, []);
  nearBox(top, { x: 0.15, y: 0, w: 0.7, h: 0.18 }, "위 끝");
  const bottom = newProblemBoxIn(PAGE, { y0: 1, y1: 1 }, []);
  nearBox(bottom, { x: 0.15, y: 0.82, w: 0.7, h: 0.18 }, "아래 끝");
  assert.ok(inside(top) && inside(bottom));
});

test("새 문제 박스: 쪽이 납작해 18% 가 최소 크기(20px)보다 작으면 최소 크기로 — 만들어 놓고 못 쓰는 박스가 없다", () => {
  const flat = { width: 1000, height: 100 }; // 18% = 18px < 20px
  const box = newProblemBoxIn(flat, { y0: 0, y1: 1 }, []);
  assert.ok(box.h * flat.height >= MIN_BOX_PX - EPS, `높이 ${box.h * flat.height}px`);
  assert.ok(box.w * flat.width >= MIN_BOX_PX && inside(box));
  // 쪽 크기를 모르면(0) 비율 그대로
  nearBox(newProblemBoxIn({ width: 0, height: 0 }, { y0: 0.5, y1: 0.5 }, []), { x: 0.15, y: 0.41, w: 0.7, h: 0.18 });
});

test("새 문제 박스: 같은 자리에 이미 같은 박스가 있으면 겹쳐 쌓지 않고 비켜 놓는다 — 연속으로 눌러도 전부 다른 자리", () => {
  const band = { y0: 0.3, y1: 0.5 };
  const placed: NormBox[] = [];
  for (let i = 0; i < 4; i++) placed.push(newProblemBoxIn(PAGE, band, placed));
  for (let i = 0; i < placed.length; i++) {
    assert.ok(inside(placed[i]), `${i}번째가 쪽 안`);
    for (let j = i + 1; j < placed.length; j++) assert.ok(!sameBox(placed[i], placed[j]), `${i}·${j} 같은 자리`);
  }
  // 쪽 아래 끝에 몰려 더 못 내려가도 비킨다 — 여섯 번을 연달아 눌러 오른쪽 끝에 닿은 뒤에도 겹치지 않는다(반대 방향으로 되돌아온다)
  const edge = { y0: 1, y1: 1 };
  const crowded: NormBox[] = [];
  for (let i = 0; i < 6; i++) crowded.push(newProblemBoxIn(PAGE, edge, crowded));
  for (let i = 0; i < crowded.length; i++) {
    assert.ok(inside(crowded[i]), `${i}번째가 쪽 안`);
    for (let j = i + 1; j < crowded.length; j++) assert.ok(!nearSameSpot(crowded[i], crowded[j]), `${i}·${j} 겹침`);
  }
});

test("새 그림 박스: 문제 박스 안 가운데, 폭 60%·높이 50%", () => {
  const parent: NormBox = { x: 0.1, y: 0.2, w: 0.5, h: 0.3 };
  const box = newFigureBoxIn(parent, PAGE, []);
  nearBox(box, { x: 0.1 + 0.5 * 0.2, y: 0.2 + 0.3 * 0.25, w: 0.3, h: 0.15 });
});

test("새 그림 박스: 아주 작은 문제 박스에서도 최소 크기를 지키되 부모 밖으로는 안 나간다", () => {
  const tiny: NormBox = { x: 0.4, y: 0.4, w: 0.03, h: 0.02 }; // 30 × 28 px
  const box = newFigureBoxIn(tiny, PAGE, []);
  assert.ok(box.w * PAGE.width >= MIN_BOX_PX - EPS && box.h * PAGE.height >= MIN_BOX_PX - EPS);
  assert.ok(box.x >= tiny.x - EPS && box.y >= tiny.y - EPS && box.x + box.w <= tiny.x + tiny.w + EPS && box.y + box.h <= tiny.y + tiny.h + EPS);
});

test("새 그림 박스: 이미 있는 그림과 같은 자리면 비켜 놓고 부모 안에 머문다", () => {
  const parent: NormBox = { x: 0.1, y: 0.2, w: 0.5, h: 0.3 };
  const first = newFigureBoxIn(parent, PAGE, []);
  const second = newFigureBoxIn(parent, PAGE, [first]);
  assert.ok(!sameBox(first, second));
  for (const b of [first, second]) assert.ok(b.x >= parent.x - EPS && b.y >= parent.y - EPS && b.x + b.w <= parent.x + parent.w + EPS && b.y + b.h <= parent.y + parent.h + EPS);
  // 다섯 번을 연달아 눌러 부모의 끝에 닿아도 부모 밖으로 나가지 않고 겹치지도 않는다
  const placed: NormBox[] = [];
  for (let i = 0; i < 5; i++) placed.push(newFigureBoxIn(parent, PAGE, placed));
  for (let i = 0; i < placed.length; i++) {
    const b = placed[i];
    assert.ok(b.x >= parent.x - EPS && b.y >= parent.y - EPS && b.x + b.w <= parent.x + parent.w + EPS && b.y + b.h <= parent.y + parent.h + EPS, `${i}번째가 부모 안`);
    for (let j = i + 1; j < placed.length; j++) assert.ok(!nearSameSpot(b, placed[j]), `${i}·${j} 겹침`);
  }
});

test("새 그림 박스를 실제로 붙이면 그 문제에 그림이 정확히 하나 늘고 모양이 그대로 들어간다(자르지 않는다)", () => {
  const pages = doc(prob("a", LEFT), prob("b", RIGHT));
  const box = newFigureBoxIn(LEFT, PAGE, []);
  const out = addFigure(pages, 0, "new", box, PAGE, "a");
  assert.deepEqual(figuresOf(out, "a"), ["new"]);
  assert.deepEqual(figuresOf(out, "b"), []);
  nearBox(allProblems(out)[0].figures[0].box, box);
});

test("그림 부모 고르기: 고른 문제가 보이면 그것, 안 보이면 보이는 것 중 화면 가운데에 가장 가까운 문제", () => {
  const cands = [
    { pageIndex: 0, id: "far", distance: 500, visible: true },
    { pageIndex: 0, id: "near", distance: 80, visible: true },
    { pageIndex: 1, id: "off", distance: 40, visible: false },
  ];
  assert.equal(chooseFigureParent(cands, "far")?.id, "far", "고른 문제가 보이면 거리와 관계없이 그것");
  assert.equal(chooseFigureParent(cands, null)?.id, "near");
  assert.equal(chooseFigureParent(cands, "off")?.id, "near", "고른 문제가 화면 밖이면 보이는 것 중에서");
  assert.equal(chooseFigureParent(cands, "ghost")?.id, "near", "없는 id 는 고른 게 없는 것과 같다");
});

test("그림 부모 고르기: 보이는 문제가 하나도 없으면 가장 가까운 것(화면으로 불러온다) — 문제가 아예 없으면 null", () => {
  const offscreen = [
    { pageIndex: 0, id: "a", distance: 900, visible: false },
    { pageIndex: 1, id: "b", distance: 300, visible: false },
  ];
  assert.equal(chooseFigureParent(offscreen, null)?.id, "b");
  assert.equal(chooseFigureParent([], null), null);
  assert.equal(chooseFigureParent([], "a"), null);
});

test("그림 부모 고르기: 거리가 같으면 앞의 것", () => {
  const tie = [
    { pageIndex: 0, id: "first", distance: 100, visible: true },
    { pageIndex: 0, id: "second", distance: 100, visible: true },
  ];
  assert.equal(chooseFigureParent(tie, null)?.id, "first");
});

test("고른 박스가 속한 문제: 문제 id 는 자기 자신, 그림 id 는 부모 문제, 없는 id·null 은 null", () => {
  const pages: PageBoxes[] = [
    { status: "done", problems: [prob("a", LEFT, { figures: [fig("f", { x: 0.1, y: 0.15, w: 0.1, h: 0.1 })] })] },
    { status: "done", problems: [prob("b", RIGHT)] },
  ];
  assert.equal(owningProblemId(pages, "a"), "a");
  assert.equal(owningProblemId(pages, "f"), "a");
  assert.equal(owningProblemId(pages, "b"), "b");
  assert.equal(owningProblemId(pages, "zzz"), null);
  assert.equal(owningProblemId(pages, null), null);
});
