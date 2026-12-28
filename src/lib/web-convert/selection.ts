// 문제 확인 화면(/convert)의 순수 규칙 — 박스 목록, 고르기 상태, 번호, 한 번에 고를 수 있는 수.
// DOM 없음(Node 시험 가능). 박스는 쪽 기준 0~1 정규화 좌표(설계서 §1-3).

import { MIN_BOX_PX, type NormBox } from "./browser/layout-refine.ts";

export interface FigureBox {
  id: string;
  box: NormBox;
  /** 사용자가 옮기거나 크기를 바꾸거나 직접 그린 그림 박스. 옛 저장분에는 없다 */
  edited?: boolean;
}

export interface ProblemBox {
  id: string;
  box: NormBox;
  figures: FigureBox[];
  /** 변환에 넣을지 */
  included: boolean;
  /** 처음 정해진 넣기 상태 — web_box_edit 의 'changed' 집계용 */
  initialIncluded: boolean;
  /** 사용자가 직접 그린 박스 */
  manual?: boolean;
  /** 사용자가 옮기거나 크기를 바꾼 박스. 옛 저장분에는 없다 */
  edited?: boolean;
}

export interface PageBoxes {
  status: "pending" | "done" | "failed";
  problems: ProblemBox[];
}

export function emptyPages(count: number): PageBoxes[] {
  return Array.from({ length: count }, () => ({ status: "pending" as const, problems: [] }));
}

// ------------------------------------------------------------ 한 번에 고를 수 있는 수

export interface LimitInput {
  credits: number;
  paid: boolean;
  /** 남은 무료 칸(비결제 크레딧 0~15). 결제 회원·크레딧 16개 이상은 null — 칸 없이 크레딧만 본다 */
  web_free_remaining: number | null;
  /** 무료 칸 전체 수(서버 값 10·15) — 없으면 10(막대의 칸 모델이 쓴다) */
  web_free_limit?: number;
  max_problems: number;
}

export type LimitReason = "per_run" | "web_free" | "credits";

/**
 * 화면에 '무료 m문제 남음'으로 보여 줄 수. 결제 회원과 칸이 없는 비결제(크레딧 16개 이상)는 null.
 * 비결제의 칸은 남은 크레딧과 같은 값이 오지만, start 거절 뒤 화면이 값을 낮춘 경우(api.ts limitFreeRemaining)를 위해 크레딧과 작은 쪽을 쓴다.
 */
export function webFreeLeft(me: LimitInput): number | null {
  if (me.paid || me.web_free_remaining === null) return null;
  return Math.max(0, Math.min(me.web_free_remaining, me.credits));
}

/** 지금 고를 수 있는 최대 문제 수와, 그 수를 정한 이유(안내 문구가 다름). */
export function pickLimit(me: LimitInput): { max: number; reason: LimitReason } {
  const perRun = Math.max(0, me.max_problems);
  const credits = Math.max(0, me.credits);
  const free = me.paid || me.web_free_remaining === null ? Number.POSITIVE_INFINITY : Math.max(0, me.web_free_remaining);
  const max = Math.min(perRun, credits, free);
  // 무료 한도 → 크레딧 → 한 번 상한 순으로 이유를 말한다. 비결제 회원의 무료 남은 수가 한 번 상한과
  // 같을 때(예: 무료 10·한 번 상한 10)도 '웹 무료'라고 해야 한다 — 이번에 다 쓰면 웹에서는 더 못 한다.
  let reason: LimitReason = "per_run";
  if (!me.paid && free === max) reason = "web_free";
  else if (credits === max && credits < perRun) reason = "credits";
  return { max, reason };
}

// ------------------------------------------------------------ 세기·번호

export function allProblems(pages: readonly PageBoxes[]): ProblemBox[] {
  return pages.flatMap((p) => p.problems);
}

export function includedCount(pages: readonly PageBoxes[]): number {
  return allProblems(pages).filter((p) => p.included).length;
}

export function figureCount(problems: readonly ProblemBox[]): number {
  return problems.reduce((n, p) => n + p.figures.length, 0);
}

/** 넣은 문제만 쪽 순서대로 1, 2, 3 … (결과 문서에 들어가는 순서). */
export function numberProblems(pages: readonly PageBoxes[]): Map<string, number> {
  const out = new Map<string, number>();
  let n = 0;
  for (const p of allProblems(pages)) if (p.included) out.set(p.id, ++n);
  return out;
}

// ------------------------------------------------------------ 고르기

/**
 * 모두 빼기 — 찾은 문제가 한도보다 많을 때 하나씩 빼지 않고 필요한 것만 다시 고르게.
 * 처음 상태는 자동 고르기의 결과다 — 한도보다 문제가 많으면 문서 순서로 앞에서부터 한도만큼만 넣어 두고(auto-pick.ts),
 * 사용자가 더 넣어 한도를 넘기면 변환 버튼 대신 안내가 뜬다(설계서 §6-1·§9 #7).
 */
export function clearSelection(pages: readonly PageBoxes[]): PageBoxes[] {
  return pages.map((p) => ({ ...p, problems: p.problems.map((q) => ({ ...q, included: false })) }));
}

// ------------------------------------------------------------ 고치기

function column(b: NormBox): number {
  if (b.w > 0.6) return 0; // 쪽 폭 대부분을 쓰는 박스는 1단
  return b.x + b.w / 2 < 0.5 ? 0 : 1;
}

/**
 * 직접 그린 문제 박스를 읽는 순서(왼쪽 단 위→아래, 그다음 오른쪽 단)에 끼워 넣는다.
 * 자동으로 찾은 박스끼리의 순서(모델이 준 순서, 앱과 같음)는 바꾸지 않는다.
 */
export function insertByReadingOrder(problems: readonly ProblemBox[], added: ProblemBox): ProblemBox[] {
  const col = column(added.box);
  const at = problems.findIndex((p) => {
    const c = column(p.box);
    return c > col || (c === col && p.box.y > added.box.y);
  });
  const out = [...problems];
  out.splice(at < 0 ? out.length : at, 0, added);
  return out;
}

function mapPage(pages: readonly PageBoxes[], index: number, fn: (p: PageBoxes) => PageBoxes): PageBoxes[] {
  return pages.map((p, i) => (i === index ? fn(p) : p));
}

export function toggleProblem(pages: readonly PageBoxes[], pageIndex: number, id: string): PageBoxes[] {
  return mapPage(pages, pageIndex, (p) => ({
    ...p,
    problems: p.problems.map((q) => (q.id === id ? { ...q, included: !q.included } : q)),
  }));
}

export function deleteProblem(pages: readonly PageBoxes[], pageIndex: number, id: string): PageBoxes[] {
  return mapPage(pages, pageIndex, (p) => ({ ...p, problems: p.problems.filter((q) => q.id !== id) }));
}

export function deleteFigure(pages: readonly PageBoxes[], pageIndex: number, figureId: string): PageBoxes[] {
  return mapPage(pages, pageIndex, (p) => ({
    ...p,
    problems: p.problems.map((q) => ({ ...q, figures: q.figures.filter((f) => f.id !== figureId) })),
  }));
}

export function addProblem(pages: readonly PageBoxes[], pageIndex: number, id: string, box: NormBox): PageBoxes[] {
  return mapPage(pages, pageIndex, (p) => ({
    ...p,
    problems: insertByReadingOrder(p.problems, { id, box, figures: [], included: true, initialIncluded: true, manual: true }),
  }));
}

// ------------------------------------------------------------ 박스 옮기기·크기 조절·그림 붙이기
// 화면(BoxLayer)은 끌기 중의 값을 이 함수들로 계산하고, 끝나면 setBoxGeometry·addFigure 로 한 번만 반영한다.
// 앱(region_items.py·pdf_viewer.py)과 같은 규칙: 최소 크기 20px, 쪽 밖으로 못 나감, 그림은 '중심을 품은 문제 박스'에 붙는다.

export interface PageSize {
  /** 박스 좌표의 기준 크기(쪽 그림의 px) — 최소 크기를 px 로 따질 때 쓴다 */
  width: number;
  height: number;
}

/** 크기 조절 손잡이 8개 — n 위·s 아래·w 왼쪽·e 오른쪽(모서리는 두 글자) */
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
export const HANDLES: readonly Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/** 고치는 대상 — 문제 박스 또는 그림 박스 */
export type BoxTarget = { kind: "problem"; id: string } | { kind: "figure"; id: string };

const EPS = 1e-9;
const finite = (v: number) => (Number.isFinite(v) ? v : 0);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function sameBox(a: NormBox, b: NormBox): boolean {
  return Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS && Math.abs(a.w - b.w) < EPS && Math.abs(a.h - b.h) < EPS;
}

/** 쪽(0~1) 밖으로 나간 박스를 크기를 지키며 안으로 밀어 넣는다. 숫자가 아니거나 폭·높이가 없으면 null. */
export function clampBoxToPage(box: NormBox): NormBox | null {
  if (![box.x, box.y, box.w, box.h].every(Number.isFinite) || box.w <= 0 || box.h <= 0) return null;
  const w = Math.min(1, box.w);
  const h = Math.min(1, box.h);
  return { x: clamp(box.x, 0, 1 - w), y: clamp(box.y, 0, 1 - h), w, h };
}

/** 박스를 (dx, dy)(쪽 크기 기준 0~1) 옮긴다. 쪽 밖으로는 못 나가고 가장자리에 붙는다. 크기는 그대로. */
export function moveBox(box: NormBox, dx: number, dy: number): NormBox {
  return { ...box, x: clamp(box.x + finite(dx), 0, Math.max(0, 1 - box.w)), y: clamp(box.y + finite(dy), 0, Math.max(0, 1 - box.h)) };
}

/**
 * 손잡이를 (dx, dy) 끌었을 때의 박스. 끈 변만 움직이고 반대쪽 변은 고정.
 * 최소 크기(minPx, 쪽 px 기준)보다 작아지지 않고 — 반대쪽 변을 넘어 뒤집히지 않는다 — 쪽 밖으로 못 나간다.
 * 이미 최소보다 작은 박스는 손잡이를 끌면 최소 크기까지 커진다.
 */
export function resizeBox(box: NormBox, handle: Handle, dx: number, dy: number, page: PageSize, minPx: number = MIN_BOX_PX): NormBox {
  const minW = Math.min(1, minPx / page.width);
  const minH = Math.min(1, minPx / page.height);
  const mx = finite(dx);
  const my = finite(dy);
  let left = box.x;
  let right = box.x + box.w;
  let top = box.y;
  let bottom = box.y + box.h;
  if (handle.includes("w")) left = clamp(left + mx, 0, Math.max(0, right - minW));
  if (handle.includes("e")) right = clamp(right + mx, Math.min(1, left + minW), 1);
  if (handle.includes("n")) top = clamp(top + my, 0, Math.max(0, bottom - minH));
  if (handle.includes("s")) bottom = clamp(bottom + my, Math.min(1, top + minH), 1);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** 두 박스가 겹치는 부분. 겹치지 않으면 null. */
export function intersectBox(a: NormBox, b: NormBox): NormBox | null {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  return right - left > EPS && bottom - top > EPS ? { x: left, y: top, w: right - left, h: bottom - top } : null;
}

const overlapArea = (a: NormBox, b: NormBox) => {
  const i = intersectBox(a, b);
  return i ? i.w * i.h : 0;
};

const holds = (outer: NormBox, cx: number, cy: number) => cx >= outer.x && cx <= outer.x + outer.w && cy >= outer.y && cy <= outer.y + outer.h;

/**
 * 이 그림 박스를 감싸는 문제 박스(앱 `_find_parent_region`). 그림 중심을 품은 박스 중 그림과 더 많이 겹치는 쪽,
 * 같으면 작은 쪽을 고른다(큰 박스를 고르면 옆 문제를 지울 때 그림까지 지워진다). 넓이 없는 점이면 목록 앞쪽 박스.
 * 넣었는지(included) 는 보지 않는다. 품은 박스가 없으면 null.
 */
export function findParentProblem(problems: readonly ProblemBox[], box: NormBox): ProblemBox | null {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const point = box.w * box.h < EPS;
  let best: ProblemBox | null = null;
  let bestOverlap = -1;
  let bestArea = Number.POSITIVE_INFINITY;
  for (const p of problems) {
    if (!holds(p.box, cx, cy)) continue;
    if (point) return p;
    const overlap = overlapArea(p.box, box);
    const area = p.box.w * p.box.h;
    if (best === null || overlap > bestOverlap + EPS || (Math.abs(overlap - bestOverlap) <= EPS && area < bestArea)) {
      best = p;
      bestOverlap = overlap;
      bestArea = area;
    }
  }
  return best;
}

/** 그림을 문제 안의 읽는 순서(위→아래, 같으면 왼쪽→오른쪽)에 맞는 자리에 끼운다. 이미 있는 그림의 순서는 바꾸지 않는다. */
function insertFigure(figures: readonly FigureBox[], added: FigureBox): FigureBox[] {
  const at = figures.findIndex((f) => f.box.y > added.box.y + EPS || (Math.abs(f.box.y - added.box.y) <= EPS && f.box.x > added.box.x));
  const out = [...figures];
  out.splice(at < 0 ? out.length : at, 0, added);
  return out;
}

/**
 * 박스를 고친 뒤 그림 소속을 지금 위치에 맞춘다(앱 `reattach_figures_after_edit`).
 *  · 직접 고친 그림(editedId)은 다시 찾는다. 나머지 그림은 부모 박스 밖으로 빠졌을 때만 다시 찾는다(겹친 박스로 소속이 튀지 않게).
 *  · 감싸는 문제가 없으면 옛 문제에 그대로 둔다 — 웹은 그림이 문제 안에 딸려 있어 떠돌게 두지 않고, 잃지도 않는다.
 *  · 소속이 바뀐 그림만 새 문제의 읽는 순서 자리에 끼운다.
 */
function placeFigures(problems: readonly ProblemBox[], editedId: string | null): ProblemBox[] {
  const destination = new Map<string, string>();
  const moving = new Map<string, FigureBox>();
  for (const p of problems) {
    for (const f of p.figures) {
      const direct = f.id === editedId;
      if (!direct && holds(p.box, f.box.x + f.box.w / 2, f.box.y + f.box.h / 2)) continue;
      const parent = findParentProblem(problems, f.box);
      if (!parent && !direct) continue;
      destination.set(f.id, parent ? parent.id : p.id);
      moving.set(f.id, f);
    }
  }
  if (destination.size === 0) return problems as ProblemBox[];
  return problems.map((p) => {
    const staying = p.figures.filter((f) => !destination.has(f.id));
    const arriving = [...moving.values()].filter((f) => destination.get(f.id) === p.id);
    if (arriving.length === 0 && staying.length === p.figures.length) return p;
    return { ...p, figures: arriving.reduce(insertFigure, staying) };
  });
}

/**
 * 사용자가 박스를 옮기거나 크기를 바꿨다 — box 를 반영하고(쪽 안으로 넣어서), 손댄 박스로 표시하고, 그림 소속을 다시 맞춘다.
 * 직접 그린 문제 박스는 읽는 순서 자리로 다시 끼운다(그릴 때와 같은 규칙 — 번호가 읽는 순서를 따라간다).
 * 자동으로 찾은 박스의 번호 순서(모델이 준 순서)는 어디로 옮겨도 바뀌지 않는다.
 * 모양이 같거나 대상을 못 찾으면 받은 배열을 그대로 돌려준다.
 */
export function setBoxGeometry(pages: readonly PageBoxes[], pageIndex: number, target: BoxTarget, box: NormBox): PageBoxes[] {
  const page = pages[pageIndex];
  const next = clampBoxToPage(box);
  if (!page || !next) return pages as PageBoxes[];
  const apply = (problems: ProblemBox[]) => mapPage(pages, pageIndex, (p) => ({ ...p, problems }));

  if (target.kind === "problem") {
    const index = page.problems.findIndex((p) => p.id === target.id);
    if (index < 0 || sameBox(page.problems[index].box, next)) return pages as PageBoxes[];
    const moved: ProblemBox = { ...page.problems[index], box: next, edited: true };
    const others = page.problems.filter((_, i) => i !== index);
    const ordered = moved.manual
      ? insertByReadingOrder(others, moved)
      : page.problems.map((p, i) => (i === index ? moved : p));
    return apply(placeFigures(ordered, null));
  }

  const owner = page.problems.find((p) => p.figures.some((f) => f.id === target.id));
  const current = owner?.figures.find((f) => f.id === target.id);
  if (!owner || !current || sameBox(current.box, next)) return pages as PageBoxes[];
  const problems = page.problems.map((p) =>
    p === owner ? { ...p, figures: p.figures.map((f) => (f.id === target.id ? { ...f, box: next, edited: true } : f)) } : p,
  );
  return apply(placeFigures(problems, target.id));
}

/**
 * 그림 박스를 새로 그렸다 — parentId(끌기를 시작한 문제 박스)에 붙이고, 그 박스 밖으로 나간 부분은 자른다(앱: 그리는 동안 부모 안으로 제한).
 * parentId 가 없으면 그림을 가장 많이 감싸는 문제 박스. 감싸는 문제가 없거나, 잘라 낸 뒤 최소 크기보다 작으면
 * 아무것도 만들지 않고 받은 배열을 그대로 돌려준다.
 */
export function addFigure(pages: readonly PageBoxes[], pageIndex: number, id: string, box: NormBox, size: PageSize, parentId?: string): PageBoxes[] {
  const page = pages[pageIndex];
  const drawn = clampBoxToPage(box);
  if (!page || !drawn) return pages as PageBoxes[];
  const parent = parentId === undefined ? findParentProblem(page.problems, drawn) : (page.problems.find((p) => p.id === parentId) ?? null);
  if (!parent) return pages as PageBoxes[];
  const clipped = intersectBox(drawn, parent.box);
  if (!clipped || clipped.w * size.width < MIN_BOX_PX || clipped.h * size.height < MIN_BOX_PX) return pages as PageBoxes[];
  return mapPage(pages, pageIndex, (p) => ({
    ...p,
    problems: p.problems.map((q) => (q === parent ? { ...q, figures: insertFigure(q.figures, { id, box: clipped, edited: true }) } : q)),
  }));
}

// ------------------------------------------------------------ [추가] 버튼 — 끌어서 그릴 수 없는 기기(손가락)에서 새 박스를 놓는 자리·크기
// 화면(CheckScreen)이 쪽·박스의 화면 위치를 재서 이 함수들에 넘기면, 놓을 쪽·자리·부모를 돌려준다.
// 결과는 끌어 그린 박스와 같은 길(onDraw·onDrawFigure → addProblem·addFigure)로 들어가 곧바로 선택된다.

/** 새 문제 박스 크기 — 쪽 폭의 70%, 쪽 높이의 18%(문제 하나가 보통 차지하는 정도) */
export const ADD_PROBLEM_W = 0.7;
export const ADD_PROBLEM_H = 0.18;
/** 새 그림 박스 크기 — 부모 문제 박스의 폭 60%, 높이 50% */
const ADD_FIGURE_W = 0.6;
const ADD_FIGURE_H = 0.5;
/** 같은 자리에 겹쳐 쌓이지 않게 비켜 놓는 한 걸음(쪽 대비, 그림은 부모 대비) */
const ADD_NUDGE = 0.04;
const ADD_NUDGE_TRIES = 8;
/** 이 만큼 이내로 같으면 '같은 자리'로 본다 */
const SAME_SPOT = 0.002;

/** 쪽의 보이는 세로 범위(쪽 높이 기준 0~1, y0 ≤ y1) */
export interface VisibleBand {
  y0: number;
  y1: number;
}

/** 화면(뷰포트) 기준 쪽 그림의 위 끝과 높이(px) */
export interface PageRect {
  index: number;
  top: number;
  height: number;
}

/**
 * 화면에 가장 많이 보이는 쪽과 그 쪽에서 보이는 세로 범위. view 는 보이는 영역(고정 머리글·막대 사이)의 위·아래(px).
 * 두 쪽이 같은 만큼 보이면 앞 쪽. 하나도 안 보이면 화면 가운데에서 가장 가까운 쪽의 가까운 가장자리(위쪽 쪽이면 아래 끝, 아래쪽 쪽이면 위 끝).
 * 쪽이 없거나 높이가 0·숫자가 아닌 쪽뿐이면 null.
 */
export function pickVisiblePage(pages: readonly PageRect[], view: { top: number; bottom: number }): { index: number; band: VisibleBand } | null {
  const usable = pages.filter((p) => Number.isFinite(p.top) && Number.isFinite(p.height) && p.height > 0);
  if (usable.length === 0 || !Number.isFinite(view.top) || !Number.isFinite(view.bottom)) return null;
  let best: PageRect | null = null;
  let bestOverlap = 0;
  for (const p of usable) {
    const overlap = Math.min(view.bottom, p.top + p.height) - Math.max(view.top, p.top);
    if (overlap > bestOverlap + EPS) {
      best = p;
      bestOverlap = overlap;
    }
  }
  if (best) {
    const y0 = (Math.max(view.top, best.top) - best.top) / best.height;
    const y1 = (Math.min(view.bottom, best.top + best.height) - best.top) / best.height;
    return { index: best.index, band: { y0: clamp(y0, 0, 1), y1: clamp(y1, 0, 1) } };
  }
  const center = (view.top + view.bottom) / 2;
  let nearest: PageRect | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const p of usable) {
    const distance = center < p.top ? p.top - center : center - (p.top + p.height);
    if (distance < nearestDistance - EPS) {
      nearest = p;
      nearestDistance = distance;
    }
  }
  if (!nearest) return null;
  const edge = center < nearest.top ? 0 : 1;
  return { index: nearest.index, band: { y0: edge, y1: edge } };
}

const nearSameSpot = (a: NormBox, b: NormBox) =>
  Math.abs(a.x - b.x) < SAME_SPOT && Math.abs(a.y - b.y) < SAME_SPOT && Math.abs(a.w - b.w) < SAME_SPOT && Math.abs(a.h - b.h) < SAME_SPOT;

/** 이미 같은 자리에 박스가 있으면 bounds 안에서 비스듬히 비켜 놓는다. 한쪽 끝에 몰려 더 못 가면 반대쪽으로. */
function nudgeApart(box: NormBox, existing: readonly NormBox[], bounds: NormBox, stepX: number, stepY: number): NormBox {
  let out = box;
  for (let i = 0; i < ADD_NUDGE_TRIES && existing.some((e) => nearSameSpot(e, out)); i++) {
    const to = (sx: number, sy: number): NormBox => ({
      ...out,
      x: clamp(out.x + sx, bounds.x, Math.max(bounds.x, bounds.x + bounds.w - out.w)),
      y: clamp(out.y + sy, bounds.y, Math.max(bounds.y, bounds.y + bounds.h - out.h)),
    });
    const forward = to(stepX, stepY);
    out = sameBox(forward, out) ? to(-stepX, -stepY) : forward;
  }
  return out;
}

/**
 * 새 문제 박스 — 쪽 가로 가운데, 보이는 세로 범위의 가운데에 놓고 쪽 안으로 민다. 최소 크기(minPx)보다 작아지지 않는다.
 * existing(그 쪽의 문제 박스들)과 같은 자리면 비켜 놓는다.
 */
export function newProblemBoxIn(page: PageSize, band: VisibleBand, existing: readonly NormBox[], minPx: number = MIN_BOX_PX): NormBox {
  const w = clamp(Math.max(ADD_PROBLEM_W, page.width > 0 ? minPx / page.width : 0), 0, 1);
  const h = clamp(Math.max(ADD_PROBLEM_H, page.height > 0 ? minPx / page.height : 0), 0, 1);
  const centerY = (finite(band.y0) + finite(band.y1)) / 2;
  const placed = clampBoxToPage({ x: (1 - w) / 2, y: centerY - h / 2, w, h }) ?? { x: 0, y: 0, w, h };
  return nudgeApart(placed, existing, { x: 0, y: 0, w: 1, h: 1 }, ADD_NUDGE, ADD_NUDGE);
}

/**
 * 새 그림 박스 — 부모 문제 박스 안 가운데에 폭 60%·높이 50%로. 최소 크기를 지키되 부모보다 커지지는 않는다.
 * existing(그 문제의 그림들)과 같은 자리면 부모 안에서 비켜 놓는다.
 */
export function newFigureBoxIn(parent: NormBox, page: PageSize, existing: readonly NormBox[], minPx: number = MIN_BOX_PX): NormBox {
  const minW = page.width > 0 ? minPx / page.width : 0;
  const minH = page.height > 0 ? minPx / page.height : 0;
  const w = Math.min(parent.w, Math.max(parent.w * ADD_FIGURE_W, minW));
  const h = Math.min(parent.h, Math.max(parent.h * ADD_FIGURE_H, minH));
  const placed: NormBox = { x: parent.x + (parent.w - w) / 2, y: parent.y + (parent.h - h) / 2, w, h };
  return nudgeApart(placed, existing, parent, parent.w * ADD_NUDGE * 2, parent.h * ADD_NUDGE * 2);
}

/** 그림을 넣을 문제 후보 — distance: 보이는 영역 가운데까지의 거리(화면 px), visible: 보이는 영역과 겹치는가 */
export interface FigureParentCandidate {
  pageIndex: number;
  id: string;
  distance: number;
  visible: boolean;
}

/**
 * 그림을 넣을 문제 박스. 고른 문제(activeProblemId)가 화면에 보이면 그것, 아니면 보이는 문제 중 화면 가운데에 가장 가까운 것.
 * 보이는 문제가 하나도 없으면 전체 중 가장 가까운 것(호출부가 화면으로 불러온다). 거리가 같으면 앞의 것. 문제가 없으면 null.
 */
export function chooseFigureParent(candidates: readonly FigureParentCandidate[], activeProblemId: string | null): FigureParentCandidate | null {
  const active = activeProblemId === null ? undefined : candidates.find((c) => c.id === activeProblemId && c.visible);
  if (active) return active;
  let best: FigureParentCandidate | null = null;
  for (const c of candidates) {
    if (!best || (c.visible && !best.visible) || (c.visible === best.visible && c.distance < best.distance - EPS)) best = c;
  }
  return best;
}

/** 고른 박스(문제 또는 그림)가 속한 문제 박스의 id. 없는 id·null 은 null. */
export function owningProblemId(pages: readonly PageBoxes[], id: string | null): string | null {
  if (id === null) return null;
  for (const page of pages) {
    for (const p of page.problems) {
      if (p.id === id || p.figures.some((f) => f.id === id)) return p.id;
    }
  }
  return null;
}

/** web_box_edit 계측값(설계서 §7-1). deleted 는 지운 문제·그림 박스 수(호출부가 센다). */
export function editStats(pages: readonly PageBoxes[], deleted: number): { added: number; deleted: number; changed: number } {
  const all = allProblems(pages);
  return {
    added: all.filter((p) => p.manual).length,
    deleted,
    changed: all.filter((p) => !p.manual && p.included !== p.initialIncluded).length,
  };
}

/**
 * 저장해 둔 값(IndexedDB)이 이 모양인지 — 옛 버전·깨진 값이면 다시 찾는다.
 * 아직 안 찾은 쪽(pending)도 받는다 — 올리면 바로 문제 확인 화면이 뜨고 AI 인식은 버튼으로만 돌기 때문에(12-15), 직접 그린 박스만 있는 상태로도 저장된다.
 */
export function isPageBoxesList(value: unknown, pageCount: number): value is PageBoxes[] {
  if (!Array.isArray(value) || value.length !== pageCount) return false;
  const isBox = (b: unknown) =>
    !!b && typeof b === "object" && ["x", "y", "w", "h"].every((k) => Number.isFinite((b as Record<string, number>)[k]));
  return value.every(
    (p) =>
      !!p &&
      typeof p === "object" &&
      (p.status === "done" || p.status === "failed" || p.status === "pending") &&
      Array.isArray(p.problems) &&
      p.problems.every(
        (q: ProblemBox) =>
          typeof q?.id === "string" &&
          isBox(q.box) &&
          typeof q.included === "boolean" &&
          Array.isArray(q.figures) &&
          q.figures.every((f) => typeof f?.id === "string" && isBox(f.box)),
      ),
  );
}
