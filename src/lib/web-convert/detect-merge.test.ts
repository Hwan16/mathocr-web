// node --experimental-strip-types --test src/lib/web-convert/detect-merge.test.ts
// AI 자동 인식 결과 합치기(WEB_CONVERT_FLOW_SPEC §1-A): 직접 그린 박스와 크게 겹치는 AI 박스 제거(50% 경계 양쪽) · 앞 20쪽·이미 찾은 쪽 건너뛰기.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { dropOverlapping, integrateDetected, MAX_AUTO_PAGES, overlapRatio, pickDetectTargets } from "./detect-merge.ts";
import { applyAutoPick, afterUserEdit, autoPickForRestored, freshAutoPick } from "./auto-pick.ts";
import { addProblem, allProblems, emptyPages, includedCount, toggleProblem, type LimitInput, type PageBoxes, type ProblemBox } from "./selection.ts";

const box =(x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const ai = (id: string, b = box(0.1, 0.1, 0.4, 0.2)): ProblemBox => ({ id, box: b, figures: [{ id: `${id}-f`, box: b }], included: true, initialIncluded: true });
const manual = (id: string, b = box(0.1, 0.1, 0.4, 0.2), included = true): ProblemBox => ({ id, box: b, figures: [], included, initialIncluded: included, manual: true });
const ids = (pages: readonly PageBoxes[]) => allProblems(pages).map((p) => p.id);

describe("③ AI 박스와 직접 그린 박스 겹침 — 작은 쪽 넓이의 50% 이상이면 AI 박스를 버린다", () => {
  // 직접 그린 박스: x 0~0.4, y 0~0.2 (넓이 0.08). AI 박스를 오른쪽으로 밀어 겹침 비율을 정한다
  const m = manual("m", box(0, 0, 0.4, 0.2));
  const aiAt = (shift: number) => ai("a", box(shift, 0, 0.4, 0.2));

  test("겹침 49%: 남긴다", () => {
    // 겹침 폭 = 0.4 - shift → 비율 = (0.4 - shift) / 0.4. shift 0.204 → 0.49
    const a = aiAt(0.204);
    assert.ok(Math.abs(overlapRatio(a.box, m.box) - 0.49) < 1e-9);
    assert.deepEqual(dropOverlapping([a], [m]).map((p) => p.id), ["a"]);
  });

  test("겹침 정확히 50%: 버린다(경계 포함)", () => {
    const a = aiAt(0.2);
    assert.ok(Math.abs(overlapRatio(a.box, m.box) - 0.5) < 1e-9);
    assert.deepEqual(dropOverlapping([a], [m]), []);
  });

  test("겹침 51%: 버린다", () => {
    const a = aiAt(0.196);
    assert.deepEqual(dropOverlapping([a], [m]), []);
  });

  test("겹침 0%·떨어진 박스: 남긴다", () => {
    assert.deepEqual(dropOverlapping([aiAt(0.5)], [m]).map((p) => p.id), ["a"]);
  });

  test("기준은 '작은 쪽' 넓이 — 큰 AI 박스 안에 작은 직접 박스가 통째로 들어가도 버린다(작은 쪽의 100%)", () => {
    const big = ai("big", box(0, 0, 0.9, 0.5));
    const small = manual("small", box(0.1, 0.1, 0.2, 0.1));
    assert.equal(overlapRatio(big.box, small.box), 1);
    assert.deepEqual(dropOverlapping([big], [small]), []);
  });

  test("반대로 직접 박스가 더 커도 작은 AI 박스가 50% 이상 겹치면 버린다", () => {
    const bigManual = manual("bm", box(0, 0, 0.9, 0.5));
    assert.deepEqual(dropOverlapping([ai("tiny", box(0.1, 0.1, 0.1, 0.1))], [bigManual]), []);
  });

  test("버린 AI 박스의 그림도 함께 사라지고, 겹치지 않은 AI 박스(그림 포함)는 그대로", () => {
    const keep = ai("keep", box(0.6, 0.5, 0.3, 0.2));
    const out = integrateDetected(emptyPages(1).map((p) => ({ ...p, problems: [m] })), 0, "done", [aiAt(0.1), keep]);
    assert.deepEqual(ids(out), ["m", "keep"]);
    assert.equal(allProblems(out)[1].figures.length, 1);
  });

  test("넓이 0·숫자 아닌 박스는 겹침 0 — 아무것도 버리지 않는다(깨진 응답이 직접 박스를 지우지 못한다)", () => {
    assert.equal(overlapRatio(box(0, 0, 0, 0.2), m.box), 0);
    assert.equal(overlapRatio(box(NaN, 0, 0.2, 0.2), m.box), 0);
  });
});

describe("합치기 — 직접 그린 박스는 그대로 남는다", () => {
  test("AI 가 찾기 전에 직접 그린 박스는 넣기/빼기 상태까지 그대로", () => {
    const pages: PageBoxes[] = [{ status: "pending", problems: [manual("m-in", box(0.1, 0.6, 0.4, 0.2), true), manual("m-out", box(0.1, 0.8, 0.4, 0.15), false)] }];
    const out = integrateDetected(pages, 0, "done", [ai("a1", box(0.1, 0.1, 0.4, 0.2))]);
    assert.equal(out[0].status, "done");
    const byId = new Map(out[0].problems.map((p) => [p.id, p]));
    assert.equal(byId.get("m-in")!.included, true);
    assert.equal(byId.get("m-out")!.included, false, "뺀 직접 박스는 빠진 채");
    assert.equal(byId.get("m-in")!.manual, true);
  });

  test("합친 박스는 읽는 순서 — AI 박스끼리 순서는 그대로, 직접 박스는 읽는 자리에", () => {
    const pages: PageBoxes[] = [{ status: "pending", problems: [manual("m", box(0.1, 0.45, 0.4, 0.1))] }];
    const found = [ai("a1", box(0.1, 0.1, 0.4, 0.2)), ai("a2", box(0.1, 0.7, 0.4, 0.2))];
    assert.deepEqual(ids(integrateDetected(pages, 0, "done", found)), ["a1", "m", "a2"]);
  });

  test("실패한 쪽: 직접 그린 박스만 남고 status 는 failed", () => {
    const pages: PageBoxes[] = [{ status: "pending", problems: [manual("m")] }];
    const out = integrateDetected(pages, 0, "failed", [ai("ignored")]);
    assert.equal(out[0].status, "failed");
    assert.deepEqual(ids(out), ["m"]);
  });

  test("다시 찾기(실패→성공): 예전 AI 박스는 새 결과로 바뀌고 직접 박스는 남는다", () => {
    const pages: PageBoxes[] = [{ status: "done", problems: [ai("old", box(0.1, 0.1, 0.4, 0.2)), manual("m", box(0.1, 0.7, 0.4, 0.2))] }];
    const out = integrateDetected(pages, 0, "done", [ai("new", box(0.1, 0.1, 0.4, 0.2))]);
    assert.deepEqual(ids(out), ["new", "m"]);
  });

  test("다른 쪽은 건드리지 않고(같은 객체), 범위 밖 쪽이면 받은 배열 그대로", () => {
    const pages: PageBoxes[] = [{ status: "done", problems: [ai("x")] }, { status: "pending", problems: [] }];
    const out = integrateDetected(pages, 1, "done", [ai("y")]);
    assert.equal(out[0], pages[0]);
    assert.equal(integrateDetected(pages, 5, "done", [ai("z")]), pages);
  });
});

describe("⑥ AI 는 앞 20쪽까지 · 이미 찾은 쪽은 건너뛴다", () => {
  const pagesWith = (n: number, done: number[] = [], failed: number[] = []): PageBoxes[] =>
    Array.from({ length: n }, (_, i) => ({ status: done.includes(i) ? ("done" as const) : failed.includes(i) ? ("failed" as const) : ("pending" as const), problems: [] }));

  test("MAX_AUTO_PAGES 는 앱과 같은 20", () => {
    assert.equal(MAX_AUTO_PAGES, 20);
  });

  test("8쪽 문서: 전부 찾는다", () => {
    assert.deepEqual(pickDetectTargets(pagesWith(8)), [0, 1, 2, 3, 4, 5, 6, 7]);
  });

  test("20쪽 문서: 20쪽 전부 · 21쪽 문서: 21쪽(index 20)은 빠진다 · 100쪽: 앞 20쪽", () => {
    assert.equal(pickDetectTargets(pagesWith(20)).length, 20);
    const t21 = pickDetectTargets(pagesWith(21));
    assert.equal(t21.length, 20);
    assert.equal(t21.at(-1), 19);
    assert.ok(!t21.includes(20));
    assert.deepEqual(pickDetectTargets(pagesWith(100)), Array.from({ length: 20 }, (_, i) => i));
  });

  test("이미 찾은(done) 쪽은 건너뛴다 — 실패한 쪽(failed)과 못 찾은 쪽(pending)은 다시 찾는다", () => {
    assert.deepEqual(pickDetectTargets(pagesWith(6, [0, 2], [3])), [1, 3, 4, 5]);
  });

  test("앞 20쪽이 모두 done 이면 할 일이 없다(21쪽부터는 쪽마다 [이 쪽 찾기])", () => {
    assert.deepEqual(pickDetectTargets(pagesWith(25, Array.from({ length: 20 }, (_, i) => i))), []);
  });

  test("쪽 순서를 바꾸면 '앞 20쪽'은 바뀐 화면 순서를 따른다(boxes 가 화면 순서라서)", () => {
    const pages = pagesWith(22);
    const moved = [pages[21], ...pages.slice(0, 21)]; // 22번째 쪽을 맨 앞으로
    // 화면 순서 index 0..19 가 대상 — 원래 21쪽(index 20)이 화면 index 21 로 밀리고, 원래 22쪽이 앞에 들어온다
    assert.deepEqual(pickDetectTargets(moved), Array.from({ length: 20 }, (_, i) => i));
  });
});

describe("처음 고르기 — AI 결과는 남은 한도 안에서만 넣는다(직접 그린 박스도 한도에 들어간다)", () => {
  const me: LimitInput = { credits: 15, paid: false, web_free_remaining: 15, max_problems: 30 };

  /** 사용자가 직접 박스를 n개 그린 문서(쪽 0) — 그릴 때마다 afterUserEdit 를 거친다(ConvertApp.userEdit 와 같다) */
  const drawn = (n: number) => {
    let pages: PageBoxes[] = emptyPages(3);
    let state = freshAutoPick();
    for (let i = 0; i < n; i++) {
      pages = addProblem(pages, 0, `m${i}`, box(0.05, 0.02 + i * 0.03, 0.4, 0.025));
      state = afterUserEdit(state, pages);
    }
    return { pages, state };
  };

  test("직접 그린 박스가 이미 15개: AI 가 찾은 새 문제는 하나도 자동으로 안 넣고 안내가 뜬다", () => {
    const { pages, state } = drawn(15);
    const merged = integrateDetected(pages, 1, "done", [ai("a1", box(0.1, 0.1, 0.4, 0.2)), ai("a2", box(0.1, 0.5, 0.4, 0.2))]);
    const out = applyAutoPick(state, merged, me);
    assert.equal(includedCount(out.pages), 15, "직접 그린 15개만 넣음");
    assert.ok(out.pages[1].problems.every((p) => !p.included));
    assert.deepEqual(out.state.notice, { reason: "web_free", max: 15, newOnly: true });
  });

  test("직접 그린 박스가 5개: AI 새 문제는 남은 10개까지만 넣는다", () => {
    const { pages, state } = drawn(5);
    const found = Array.from({ length: 12 }, (_, i) => ai(`a${i}`, box(0.1, 0.02 + i * 0.07, 0.4, 0.05)));
    const out = applyAutoPick(state, integrateDetected(pages, 1, "done", found), me);
    assert.equal(includedCount(out.pages), 15);
    assert.equal(out.pages[1].problems.filter((p) => p.included).length, 10);
    // 앞에서부터: a0..a9 가 들어가고 a10·a11 이 빠진다
    assert.deepEqual(out.pages[1].problems.filter((p) => !p.included).map((p) => p.id), ["a10", "a11"]);
  });

  test("아무것도 안 건드린 새 문서: 쪽이 끝나는 대로 합쳐도 한도만큼 앞에서부터", () => {
    let pages: PageBoxes[] = emptyPages(3);
    let state = freshAutoPick();
    const step = (i: number, n: number) => {
      pages = integrateDetected(pages, i, "done", Array.from({ length: n }, (_, k) => ai(`p${i}-${k}`, box(0.1, 0.02 + k * 0.09, 0.4, 0.07))));
      const r = applyAutoPick(state, pages, me);
      pages = r.pages;
      state = r.state;
    };
    step(0, 8);
    step(1, 8);
    step(2, 6);
    assert.equal(includedCount(pages), 15);
    assert.deepEqual(state.notice, { reason: "web_free", max: 15 });
  });

  test("직접 박스를 빼 둔 채 AI 를 돌려도 그 박스는 살아나지 않는다", () => {
    const { pages, state } = drawn(3);
    const off = toggleProblem(pages, 0, "m1");
    const st2 = afterUserEdit(state, off);
    const out = applyAutoPick(st2, integrateDetected(off, 1, "done", [ai("a1", box(0.1, 0.1, 0.4, 0.2))]), me);
    assert.equal(out.pages[0].problems.find((p) => p.id === "m1")!.included, false);
  });
});

// F1(검수 반영): 복원·로그인 복귀 뒤에 AI 를 돌려도 사용자가 정한 넣기/빼기를 덮어쓰지 않는다.
// 복원한 시험지는 '찾은(done) 쪽'이 하나도 없고 직접 그린 박스만 있는 경우가 많다 — 이때도 저장된 선택이 우선이다.
describe("복원한 시험지 + AI 합치기 — 직접 그린 박스의 넣기/빼기를 지킨다", () => {
  const me: LimitInput = { credits: 15, paid: false, web_free_remaining: 15, max_problems: 30 };
  /** 저장돼 있던 시험지: 쪽은 모두 아직 안 찾음(pending), 직접 그린 박스만 있다 — page-order.ts restoreLayout 이 돌려주는 모양 */
  const saved = (...pageProblems: ProblemBox[][]): PageBoxes[] => pageProblems.map((problems) => ({ status: "pending" as const, problems }));
  /** ConvertApp.runAiDetect 의 합치기와 같다: 쪽 결과를 합친 뒤 자동 고르기를 적용 */
  const aiMerge = (restored: PageBoxes[], page: number, found: ProblemBox[]) => {
    const state = autoPickForRestored(restored);
    return applyAutoPick(state, integrateDetected(restored, page, "done", found), me);
  };

  test("빼 둔 직접 박스는 AI 합치기 뒤에도 빠져 있다(과금 방지)", () => {
    const restored = saved([manual("m-off", box(0.05, 0.05, 0.4, 0.1), false)], []);
    const out = aiMerge(restored, 1, [ai("a1", box(0.1, 0.1, 0.4, 0.2)), ai("a2", box(0.1, 0.5, 0.4, 0.2))]);
    assert.equal(out.pages[0].problems.find((p) => p.id === "m-off")!.included, false, "사용자가 뺀 박스는 그대로 빠짐");
    assert.equal(out.pages[1].problems.filter((p) => p.included).length, 2, "새 AI 문제는 한도 안에서 들어감");
  });

  test("넣어 둔 직접 박스는 AI 결과가 한도를 채워도 빠지지 않는다", () => {
    const restored = saved([], [manual("m-on", box(0.05, 0.05, 0.4, 0.1), true)]);
    // AI 가 1쪽에서 20문제를 찾았다 — 한도 15 에서 직접 박스 1개가 이미 쓴 자리를 빼고 14개만 들어간다
    const found = Array.from({ length: 20 }, (_, i) => ai(`a${i}`, box(0.1, 0.02 + i * 0.045, 0.4, 0.04)));
    const out = aiMerge(restored, 0, found);
    assert.equal(out.pages[1].problems.find((p) => p.id === "m-on")!.included, true, "사용자가 넣어 둔 박스는 그대로");
    assert.equal(out.pages[0].problems.filter((p) => p.included).length, 14, "새 AI 문제는 남은 한도(15−1) 안에서만");
    assert.equal(includedCount(out.pages), 15);
    assert.deepEqual(out.state.notice, { reason: "web_free", max: 15, newOnly: true });
  });

  test("직접 박스도 AI 가 찾은 쪽도 없는 시험지는 새 문서처럼 처음 고르기를 한다", () => {
    const restored = saved([], []);
    const state = autoPickForRestored(restored);
    assert.equal(state.active, true);
    const found = Array.from({ length: 18 }, (_, i) => ai(`a${i}`, box(0.1, 0.02 + i * 0.05, 0.4, 0.04)));
    const out = applyAutoPick(state, integrateDetected(restored, 0, "done", found), me);
    assert.equal(includedCount(out.pages), 15, "앞에서부터 한도만큼");
  });

  test("복원 직후(AI 전) 상태는 저장된 선택을 그대로 둔다 — 자동 고르기가 꺼져 있다", () => {
    const restored = saved([manual("m1", box(0.05, 0.05, 0.4, 0.1), false)]);
    const state = autoPickForRestored(restored);
    assert.equal(state.active, false);
    assert.equal(applyAutoPick(state, restored, me).pages[0].problems[0].included, false);
  });
});
