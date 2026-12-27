// 쪽 순서 바꾸기(WEB_CONVERT_FLOW_SPEC §1-C) — 순수 규칙. DOM 없음(Node 시험 가능).
//
// 쪽 하나는 두 가지 번호를 가진다.
//  · index: 화면 순서(0부터). 박스 배열(PageBoxes[])·쪽 찾기 상태·변환 입력이 모두 이 번호로 같은 자리를 가리킨다.
//  · orig:  올린 순서. 올린 파일 안의 쪽(PDF 쪽 번호·사진 순서)을 가리키는 바뀌지 않는 번호 — 저장(세션)·서버 요청에 쓴다.
// 순서를 바꾸면 쪽 목록과 박스 목록을 함께 옮기고 index 를 새 자리로 다시 매긴다. orig 는 그대로다.
// 보관 세션에는 화면 순서대로 orig 를 적은 배열(pageOrder)만 더 둔다 — 파일은 원본 그대로, 순서만 저장한다.

import { isPageBoxesList, type PageBoxes } from "./selection.ts";

export interface PageRef {
  index: number;
  orig: number;
}

export const identityOrder = (count: number): number[] => Array.from({ length: Math.max(0, count) }, (_, i) => i);

/** 0..count-1 을 한 번씩 담은 배열인지 — 저장돼 있던 값이 깨졌는지 가린다 */
export function isValidOrder(order: unknown, count: number): order is number[] {
  if (!Array.isArray(order) || order.length !== count) return false;
  const seen = new Set<number>();
  for (const v of order) {
    if (!Number.isInteger(v) || v < 0 || v >= count || seen.has(v)) return false;
    seen.add(v);
  }
  return true;
}

/** 쪽 index 를 위(-1)·아래(+1)로 한 칸 옮길 때의 새 자리. 옮길 수 없으면(맨 위·맨 아래·범위 밖) null */
export function neighborIndex(index: number, dir: -1 | 1, count: number): number | null {
  if (!Number.isInteger(index) || index < 0 || index >= count) return null;
  const to = index + dir;
  return to < 0 || to >= count ? null : to;
}

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

/** 목록 순서대로 index 를 다시 매긴다(내용은 그대로 — render·미리보기 같은 것은 그대로 이어진다) */
export function reindex<T extends { index: number }>(pages: readonly T[]): T[] {
  return pages.map((p, i) => (p.index === i ? p : { ...p, index: i }));
}

/** 화면 순서대로 본 올린 순서 번호(보관 세션에 적는 값) */
export const orderOf = (pages: readonly { orig: number }[]): number[] => pages.map((p) => p.orig);

/**
 * 쪽 from 을 to 자리로 옮긴다 — 쪽 목록과 박스 목록을 같이. 박스·쪽 상태(찾는 중·실패 등)·문제 번호가 쪽을 따라간다.
 * 같은 자리거나 범위 밖이거나 두 목록 길이가 다르면 null(아무것도 바꾸지 않는다).
 */
export function movePage<P extends PageRef>(
  pages: readonly P[],
  boxes: readonly PageBoxes[],
  from: number,
  to: number,
): { pages: P[]; boxes: PageBoxes[]; order: number[] } | null {
  const n = pages.length;
  if (boxes.length !== n || from === to) return null;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < 0 || from >= n || to >= n) return null;
  const nextPages = reindex(moveItem(pages, from, to));
  return { pages: nextPages, boxes: moveItem(boxes, from, to), order: orderOf(nextPages) };
}

/** 올린 순서대로 읽은 쪽들을 저장해 둔 화면 순서(order[i] = i번째 자리에 올 올린 순서 번호)로 놓는다. 잘못된 order 면 null */
export function applyOrder<P extends PageRef>(pagesInUploadOrder: readonly P[], order: readonly number[]): P[] | null {
  if (!isValidOrder(order, pagesInUploadOrder.length)) return null;
  const byOrig = new Map(pagesInUploadOrder.map((p) => [p.orig, p]));
  const out: P[] = [];
  for (const orig of order) {
    const page = byOrig.get(orig);
    if (!page) return null;
    out.push(page);
  }
  return reindex(out);
}

/**
 * 보관 세션을 다시 열 때의 쪽 순서와 박스.
 *  · pageOrder 가 없다 → 옛 저장분(순서를 안 바꿨다): 올린 순서 그대로, 박스도 그대로.
 *  · pageOrder 가 맞다 → 그 순서로 놓고, 박스는 화면 순서대로 저장돼 있으니 그대로.
 *  · pageOrder 가 깨졌다 → 올린 순서로 놓되 박스는 버린다(어느 쪽의 박스인지 알 수 없다 — 다시 찾으면 된다).
 */
export function restoreLayout(saved: { pageOrder?: unknown; detection?: unknown }, pageCount: number): { order: number[] | null; boxes: PageBoxes[] | null } {
  const boxes = isPageBoxesList(saved.detection, pageCount) ? saved.detection : null;
  if (saved.pageOrder === undefined || saved.pageOrder === null) return { order: null, boxes };
  if (isValidOrder(saved.pageOrder, pageCount)) return { order: saved.pageOrder, boxes };
  return { order: null, boxes: null };
}
