// AI 자동 인식(WEB_CONVERT_FLOW_SPEC §1-A) 결과를 확인 화면의 박스 목록에 합치는 순수 규칙. DOM 없음(Node 시험 가능).
//
//  · AI 가 찾을 쪽: 앞 MAX_AUTO_PAGES(20)쪽 중 아직 '찾음(done)'이 아닌 쪽. 실패했던 쪽·못 찾은 쪽(pending)은 다시 찾는다(앱 MAX_AUTO_PAGES 와 같다).
//  · AI 가 찾기 전에 사용자가 직접 그린 박스는 그대로 남긴다(넣기/빼기 상태도 그대로).
//    AI 가 찾은 박스 중 직접 그린 박스와 '작은 쪽 넓이의 50% 이상' 겹치는 것은 버린다 — 같은 문제가 두 번 변환·차감되지 않게.
//  · 합친 박스는 읽는 순서대로: AI 박스끼리의 순서(모델이 준 순서)는 그대로, 직접 그린 박스는 읽는 순서 자리에 끼운다(selection.ts insertByReadingOrder).

import type { NormBox } from "./browser/layout-refine.ts";
import { insertByReadingOrder, intersectBox, type PageBoxes, type ProblemBox } from "./selection.ts";

/** 앱 `MAX_AUTO_PAGES` — AI 자동 인식은 한 번에 앞 20쪽까지 */
export const MAX_AUTO_PAGES = 20;
/** 겹침이 작은 쪽 넓이의 이 비율 이상이면 같은 문제로 본다(경계 포함) */
export const OVERLAP_DROP_RATIO = 0.5;

const EPS = 1e-9;
const area = (b: NormBox) => b.w * b.h;

/** 겹친 넓이 ÷ 작은 쪽 넓이(0~1). 넓이가 없는 박스가 있으면 0 */
export function overlapRatio(a: NormBox, b: NormBox): number {
  const small = Math.min(area(a), area(b));
  if (!(small > 0)) return 0;
  const inter = intersectBox(a, b);
  return inter ? area(inter) / small : 0;
}

/** AI 가 찾은 문제에서, 직접 그린 박스와 크게 겹치는 것(OVERLAP_DROP_RATIO 이상)을 뺀다. 그림은 문제와 함께 빠진다 */
export function dropOverlapping(found: readonly ProblemBox[], manual: readonly ProblemBox[]): ProblemBox[] {
  if (manual.length === 0) return [...found];
  return found.filter((f) => !manual.some((m) => overlapRatio(f.box, m.box) >= OVERLAP_DROP_RATIO - EPS));
}

/**
 * 쪽 index(화면 순서 번호)의 찾기 결과를 합친다.
 *  · status: 찾았으면 "done", 실패했으면 "failed"(found 는 비워 둔다).
 *  · 그 쪽에 있던 직접 그린 박스는 그대로 두고, 이전에 AI 가 찾았던 박스(있다면)는 새 결과로 바꾼다.
 * 쪽이 없으면(범위 밖) 받은 배열을 그대로 돌려준다.
 */
export function integrateDetected(pages: readonly PageBoxes[], index: number, status: "done" | "failed", found: readonly ProblemBox[]): PageBoxes[] {
  const page = pages[index];
  if (!page) return pages as PageBoxes[];
  const manual = page.problems.filter((p) => p.manual);
  const kept = status === "done" ? dropOverlapping(found, manual) : [];
  const problems = manual.reduce<ProblemBox[]>((list, m) => insertByReadingOrder(list, m), kept);
  return pages.map((p, i) => (i === index ? { status, problems } : p));
}

/** 이번에 AI 가 찾을 쪽의 화면 순서 번호 — 앞 limit 쪽 중 이미 찾은(done) 쪽은 건너뛴다 */
export function pickDetectTargets(pages: readonly PageBoxes[], limit: number = MAX_AUTO_PAGES): number[] {
  const out: number[] = [];
  for (let i = 0; i < Math.min(limit, pages.length); i++) if (pages[i].status !== "done") out.push(i);
  return out;
}
