// node --experimental-strip-types --test src/lib/web-convert/page-order.test.ts
// 쪽 순서 바꾸기(WEB_CONVERT_FLOW_SPEC §1-C): 박스·쪽 상태·문제 번호·변환 입력 순서가 쪽을 따라가고, 저장·복원 뒤에도 유지된다.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { applyOrder, identityOrder, isValidOrder, movePage, moveItem, neighborIndex, orderOf, reindex, restoreLayout, type PageRef } from "./page-order.ts";
import { integrateDetected } from "./detect-merge.ts";
import { allProblems, numberProblems, toggleProblem, type PageBoxes, type ProblemBox } from "./selection.ts";

interface FakePage extends PageRef {
  name: string;
}

/** 올린 순서 a,b,c,... 로 이름 붙인 쪽 n개 */
const pagesOf = (n: number): FakePage[] => Array.from({ length: n }, (_, i) => ({ index: i, orig: i, name: String.fromCharCode(97 + i) }));
const q = (id: string, included = true): ProblemBox => ({ id, box: { x: 0.1, y: 0.1, w: 0.4, h: 0.2 }, figures: [], included, initialIncluded: included });
/** 쪽마다 문제 id 목록 — 'a1','a2' 처럼 쪽 이름이 앞에 붙는다 */
const boxesOf = (...perPage: string[][]): PageBoxes[] => perPage.map((ids) => ({ status: "done" as const, problems: ids.map((id) => q(id)) }));
const ids = (b: readonly PageBoxes[]) => allProblems(b).map((p) => p.id);

describe("① 쪽 옮기기 — 박스·상태·번호가 쪽을 따라간다", () => {
  test("아래로 한 칸: 쪽 목록과 박스 목록이 같이 옮겨지고 index 가 새 자리로 다시 매겨진다", () => {
    const pages = pagesOf(3);
    const boxes = boxesOf(["a1", "a2"], ["b1"], ["c1", "c2", "c3"]);
    const moved = movePage(pages, boxes, 0, 1)!;
    assert.deepEqual(moved.pages.map((p) => p.name), ["b", "a", "c"]);
    assert.deepEqual(moved.pages.map((p) => p.index), [0, 1, 2], "index 는 화면 자리");
    assert.deepEqual(moved.pages.map((p) => p.orig), [1, 0, 2], "orig 는 올린 순서 그대로");
    assert.deepEqual(moved.order, [1, 0, 2]);
    assert.deepEqual(ids(moved.boxes), ["b1", "a1", "a2", "c1", "c2", "c3"]);
    // 모든 자리에서 쪽 i 의 박스는 boxes[i] — 박스 목록과 쪽 목록이 어긋나지 않는다
    moved.pages.forEach((p, i) => assert.equal(moved.boxes[i].problems[0].id[0], p.name));
  });

  test("위로 한 칸·여러 칸(처음↔끝)도 같다", () => {
    const pages = pagesOf(4);
    const boxes = boxesOf(["a1"], ["b1"], ["c1"], ["d1"]);
    assert.deepEqual(movePage(pages, boxes, 3, 2)!.pages.map((p) => p.name), ["a", "b", "d", "c"]);
    assert.deepEqual(movePage(pages, boxes, 0, 3)!.pages.map((p) => p.name), ["b", "c", "d", "a"]);
    assert.deepEqual(ids(movePage(pages, boxes, 3, 0)!.boxes), ["d1", "a1", "b1", "c1"]);
  });

  test("쪽 상태(찾음·실패·안 찾음)와 넣기/빼기 상태가 쪽을 따라간다", () => {
    const pages = pagesOf(3);
    const boxes: PageBoxes[] = [
      { status: "done", problems: [q("a1", false)] },
      { status: "failed", problems: [] },
      { status: "pending", problems: [{ ...q("c1"), manual: true }] },
    ];
    const moved = movePage(pages, boxes, 2, 0)!;
    assert.deepEqual(moved.boxes.map((b) => b.status), ["pending", "done", "failed"]);
    assert.equal(moved.boxes[0].problems[0].manual, true);
    assert.equal(moved.boxes[1].problems[0].included, false, "뺀 문제는 옮겨도 빠진 채");
  });

  test("문제 번호(1,2,3…)는 화면 순서를 따른다 — 변환 결과의 문제 순서도 같다", () => {
    const pages = pagesOf(3);
    const boxes = boxesOf(["a1", "a2"], ["b1"], ["c1"]);
    assert.deepEqual([...numberProblems(boxes).entries()], [["a1", 1], ["a2", 2], ["b1", 3], ["c1", 4]]);
    const moved = movePage(pages, boxes, 2, 0)!; // c 를 맨 앞으로
    assert.deepEqual([...numberProblems(moved.boxes).entries()], [["c1", 1], ["a1", 2], ["a2", 3], ["b1", 4]]);
    // 변환에 보내는 문제 = 넣은 문제를 쪽 순서대로(prepareProblems 가 pages[i] ↔ boxes[i] 로 읽는다)
    const withOut = [moved.boxes[0], toggleProblem(moved.boxes, 1, "a1")[1], moved.boxes[2]];
    assert.deepEqual(allProblems(withOut).filter((p) => p.included).map((p) => p.id), ["c1", "a2", "b1"]);
  });

  test("옮긴 뒤에도 같은 쪽을 다시 옮기면 처음 상태로 돌아온다", () => {
    const pages = pagesOf(3);
    const boxes = boxesOf(["a1"], ["b1"], ["c1"]);
    const down = movePage(pages, boxes, 0, 1)!;
    const back = movePage(down.pages, down.boxes, 1, 0)!;
    assert.deepEqual(back.pages.map((p) => p.name), ["a", "b", "c"]);
    assert.deepEqual(back.order, identityOrder(3));
    assert.deepEqual(ids(back.boxes), ["a1", "b1", "c1"]);
  });

  test("범위 밖·같은 자리·목록 길이가 다르면 아무것도 바꾸지 않는다(null)", () => {
    const pages = pagesOf(2);
    const boxes = boxesOf(["a1"], ["b1"]);
    assert.equal(movePage(pages, boxes, 0, 0), null);
    assert.equal(movePage(pages, boxes, 0, 2), null);
    assert.equal(movePage(pages, boxes, -1, 0), null);
    assert.equal(movePage(pages, boxes, 0.5, 1), null);
    assert.equal(movePage(pages, boxes.slice(0, 1), 0, 1), null);
    assert.equal(movePage(pagesOf(1), boxesOf(["a1"]), 0, 0), null, "쪽이 하나면 옮길 곳이 없다");
  });

  test("↑↓ 버튼 자리: 맨 위는 위로, 맨 아래는 아래로 못 간다 · 쪽 1개면 둘 다 못 간다", () => {
    assert.equal(neighborIndex(0, -1, 3), null);
    assert.equal(neighborIndex(0, 1, 3), 1);
    assert.equal(neighborIndex(2, 1, 3), null);
    assert.equal(neighborIndex(2, -1, 3), 1);
    assert.equal(neighborIndex(0, -1, 1), null);
    assert.equal(neighborIndex(0, 1, 1), null);
    assert.equal(neighborIndex(5, 1, 3), null, "범위 밖");
  });

  test("옮긴 뒤 '다시 찾기' 결과는 그 쪽(옮겨 간 자리)에 붙는다 — 쪽 상태를 index 로 가리키는 곳이 화면 자리를 따른다", () => {
    const pages = pagesOf(3);
    const boxes: PageBoxes[] = [
      { status: "done", problems: [q("a1")] },
      { status: "failed", problems: [] }, // b — 실패
      { status: "done", problems: [q("c1")] },
    ];
    const moved = movePage(pages, boxes, 1, 0)!; // b 를 맨 앞으로 → 실패한 쪽이 index 0
    const failedPage = moved.pages.find((p) => p.name === "b")!;
    assert.equal(failedPage.index, 0);
    const after = integrateDetected(moved.boxes, failedPage.index, "done", [q("b-new")]);
    assert.deepEqual(ids(after), ["b-new", "a1", "c1"], "b 의 새 결과가 b(맨 앞)에 붙고 a·c 는 그대로");
    assert.deepEqual(after.map((x) => x.status), ["done", "done", "done"]);
  });
});

describe("② 저장·복원 — 바뀐 순서가 유지된다", () => {
  test("movePage 의 order 를 저장해 두면 올린 순서로 다시 읽은 쪽에 applyOrder 로 같은 화면 순서를 만든다", () => {
    const pages = pagesOf(5);
    const boxes = boxesOf(["a1"], ["b1"], ["c1"], ["d1"], ["e1"]);
    const m1 = movePage(pages, boxes, 4, 1)!; // e 를 둘째로
    const m2 = movePage(m1.pages, m1.boxes, 0, 3)!; // a 를 넷째로
    const saved = m2.order; // 세션에 적는 값
    assert.ok(isValidOrder(saved, 5));
    // 새로고침: 올린 순서 그대로 읽은 쪽 → 저장된 순서로
    const restored = applyOrder(pagesOf(5), saved)!;
    assert.deepEqual(restored.map((p) => p.name), m2.pages.map((p) => p.name));
    assert.deepEqual(restored.map((p) => p.index), [0, 1, 2, 3, 4]);
    assert.deepEqual(orderOf(restored), saved);
  });

  test("restoreLayout: 순서를 안 바꾼 옛 저장분은 올린 순서 그대로, 박스도 그대로", () => {
    const detection = boxesOf(["a1"], ["b1"]);
    const r = restoreLayout({ detection }, 2);
    assert.equal(r.order, null);
    assert.deepEqual(ids(r.boxes!), ["a1", "b1"]);
  });

  test("restoreLayout: 맞는 순서는 돌려주고 박스는 화면 순서대로 저장돼 있으니 그대로 쓴다", () => {
    const detection = boxesOf(["c1"], ["a1"], ["b1"]); // 화면 순서 c,a,b 로 저장
    const r = restoreLayout({ pageOrder: [2, 0, 1], detection }, 3);
    assert.deepEqual(r.order, [2, 0, 1]);
    assert.deepEqual(ids(r.boxes!), ["c1", "a1", "b1"]);
  });

  test("restoreLayout: 깨진 순서(중복·범위 밖·길이 다름)는 올린 순서로 읽되 박스는 버린다 — 엉뚱한 쪽에 박스가 붙지 않게", () => {
    const detection = boxesOf(["c1"], ["a1"], ["b1"]);
    for (const bad of [[0, 0, 1], [0, 1, 3], [0, 1], "x", [0, 1, 2, 3], [0.5, 1, 2]]) {
      const r = restoreLayout({ pageOrder: bad, detection }, 3);
      assert.equal(r.order, null, JSON.stringify(bad));
      assert.equal(r.boxes, null, JSON.stringify(bad));
    }
  });

  test("restoreLayout: 찾지 않은 쪽(pending)에 직접 그린 박스만 있는 저장분도 복원된다", () => {
    const detection: PageBoxes[] = [
      { status: "pending", problems: [{ ...q("m1"), manual: true }] },
      { status: "pending", problems: [] },
    ];
    const r = restoreLayout({ detection, pageOrder: [1, 0] }, 2);
    assert.deepEqual(r.order, [1, 0]);
    assert.ok(r.boxes, "pending 쪽도 저장분으로 인정");
    assert.equal(r.boxes![0].problems[0].manual, true);
  });

  test("applyOrder: 잘못된 순서는 null — 쪽을 잃거나 겹치지 않는다", () => {
    assert.equal(applyOrder(pagesOf(3), [0, 0, 1]), null);
    assert.equal(applyOrder(pagesOf(3), [0, 1]), null);
    assert.equal(applyOrder(pagesOf(0), []) !== null, true, "쪽 0개는 빈 목록");
  });

  test("사진을 더하면 새 쪽이 맨 뒤에 붙고 순서 배열도 그 뒤에 이어진다(올린 순서 번호 = 기존 쪽 수부터)", () => {
    const pages = pagesOf(3);
    const moved = movePage(pages, boxesOf(["a1"], ["b1"], ["c1"]), 0, 2)!; // b,c,a
    const added: FakePage[] = [{ index: 3, orig: 3, name: "d" }, { index: 4, orig: 4, name: "e" }];
    const after = [...moved.pages, ...added];
    assert.deepEqual(orderOf(after), [1, 2, 0, 3, 4]);
    assert.ok(isValidOrder(orderOf(after), 5));
  });
});

describe("기본 도구", () => {
  test("isValidOrder", () => {
    assert.ok(isValidOrder([], 0));
    assert.ok(isValidOrder([2, 0, 1], 3));
    assert.ok(!isValidOrder(undefined, 3));
    assert.ok(!isValidOrder([0, 1, 2], 2));
    assert.ok(!isValidOrder([0, NaN, 2], 3));
  });
  test("moveItem·reindex 는 원래 목록을 건드리지 않는다", () => {
    const list = [{ index: 0 }, { index: 1 }, { index: 2 }];
    const moved = reindex(moveItem(list, 2, 0));
    assert.deepEqual(list.map((p) => p.index), [0, 1, 2]);
    assert.deepEqual(moved.map((p) => p.index), [0, 1, 2]);
  });
});
