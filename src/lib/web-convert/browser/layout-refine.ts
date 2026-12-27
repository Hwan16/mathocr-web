// 자동 인식 박스 다듬기 — 앱 `src/layout_analyzer.py`의 서버 경로(analyze_page_server)
// 뒤처리 전체(_norm_box → _collect → _refine_problem_boxes → _refine_figure_boxes →
// _clip_figure_into_problem, 묶음은 _finalize)를 그대로 옮긴 순수 함수 모음. DOM 없음.
//
// 입력: 서버 `/api/web-convert/detect`(= 기존 gemini-layout과 같은 모양)의 box_2d 응답 +
//       '150dpi 상당'으로 그린 쪽 그림의 픽셀(RGBA). 출력: 쪽 픽셀 좌표 박스 (x, y, w, h).
// 대조: `layout-refine.parity.json`(부모 repo `tools/web_convert_parity/make_layout_parity.py`가
//       앱 함수를 직접 돌려 만든 정답)과 ±1px — `layout-refine.test.ts`.
//
// ⚠️ 상수·순서·반올림을 앱과 다르게 바꾸면 대조 시험이 깨진다. 앱 쪽 규칙이 바뀌면
//    fixture를 다시 만들고 여기도 같이 고친다.

import { pyInt, pyRound, pySlice, pyStr } from "./py-math.ts";

export const MAX_LONG_EDGE = 2400; // 서버로 보내는 그림의 긴 변 상한(넘으면 줄여 보내고 좌표를 되돌림)
export const MIN_BOX_PX = 20;
export const DEDUPE_IOU = 0.65;
export const PROBLEM_PAD_PX = 6;
export const FIGURE_PAD_PX = 8;
export const GROW_GAP_PX = 24;
export const FIGURE_GROW_GAP_PX = 11;
export const MAX_GROW_PX = 400;
export const INK_THRESHOLD = 200;

/** 쪽 픽셀 좌표 박스 (x, y, w, h) — 앱 튜플과 같은 순서. */
export type PxBox = [number, number, number, number];

/** 전송 그림 픽셀 좌표(정수) — 앱 `_norm_box` 결과 dict. */
export interface RawBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface RawProblem {
  label: string;
  box: RawBox;
  figures: RawBox[];
}

export interface RefinedProblem {
  label: string;
  box: PxBox;
  figures: PxBox[];
}

/** 잉크 그림: 픽셀마다 1 = 잉크(밝기 < 200), 0 = 바탕. */
export interface InkImage {
  width: number;
  height: number;
  ink: Uint8Array;
}

// ------------------------------------------------------------ 전송 크기

/** 앱 analyze_page_server 와 같은 전송 크기 규칙(긴 변 2400 초과 시 축소). */
export function computeSendSize(width: number, height: number): {
  scale: number;
  width: number;
  height: number;
} {
  const longEdge = Math.max(width, height);
  if (longEdge > MAX_LONG_EDGE) {
    const scale = MAX_LONG_EDGE / longEdge;
    return {
      scale,
      width: Math.max(1, pyRound(width * scale)),
      height: Math.max(1, pyRound(height * scale)),
    };
  }
  return { scale: 1.0, width, height };
}

// ------------------------------------------------------------ 잉크 그림

/** Pillow `convert("L")`(RGB→밝기) — L = (R·19595 + G·38470 + B·7471 + 0x8000) >> 16. */
export function lumaFromRgb(
  data: ArrayLike<number>,
  pixelCount: number,
  channels: 3 | 4 = 4,
): Uint8Array {
  const out = new Uint8Array(pixelCount);
  for (let i = 0, p = 0; i < pixelCount; i++, p += channels) {
    out[i] = (data[p] * 19595 + data[p + 1] * 38470 + data[p + 2] * 7471 + 0x8000) >>> 16;
  }
  return out;
}

/**
 * 캔버스 RGBA(getImageData) → 잉크 그림. 앱: `image.convert("L").point(v < 200 → 255)`.
 * 캔버스는 바탕을 흰색으로 칠한 뒤 그리므로 알파는 무시한다(앱 그림도 RGB).
 */
export function inkFromRgba(
  data: ArrayLike<number>,
  width: number,
  height: number,
  channels: 3 | 4 = 4,
): InkImage {
  const n = width * height;
  const ink = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += channels) {
    const l = (data[p] * 19595 + data[p + 1] * 38470 + data[p + 2] * 7471 + 0x8000) >>> 16;
    ink[i] = l < INK_THRESHOLD ? 1 : 0;
  }
  return { width, height, ink };
}

// Pillow BOX 축소(가로 n칸 → 1칸)의 고정소수점 계산을 그대로: 계수 c = floor(0.5 + (1/n)·2^22),
// 값 = (2^21 + Σ픽셀·c) >> 22. 잉크 그림은 0/255 라 Σ픽셀 = 255·잉크 수.
const PRECISION = 4194304; // 1 << 22
const HALF = 2097152; // 1 << 21

function boxCoeff(n: number): number {
  return Math.floor(0.5 + (1.0 / n) * PRECISION);
}

function boxAverage(inkCount: number, coeff: number): number {
  const v = Math.floor((HALF + 255 * inkCount * coeff) / PRECISION);
  return v > 255 ? 255 : v < 0 ? 0 : v;
}

/** 앱 `_row_ink_profile` — 세로 띠(x..x+w)의 행별 잉크 여부(행 평균 ≥ 3). */
export function rowInkProfile(img: InkImage, x: number, w: number): boolean[] {
  const { width, height, ink } = img;
  const left = Math.max(0, Math.min(width - 1, pyRound(x)));
  const right = Math.max(left + 1, Math.min(width, pyRound(x + w)));
  const coeff = boxCoeff(right - left);
  const out = new Array<boolean>(height);
  for (let r = 0; r < height; r++) {
    let count = 0;
    const base = r * width;
    for (let c = left; c < right; c++) count += ink[base + c];
    out[r] = boxAverage(count, coeff) >= 3;
  }
  return out;
}

/** 앱 `_col_ink_profile` — 가로 띠(y..y+h)의 열별 잉크 여부. */
export function colInkProfile(img: InkImage, y: number, h: number): boolean[] {
  const { width, height, ink } = img;
  const top = Math.max(0, Math.min(height - 1, pyRound(y)));
  const bottom = Math.max(top + 1, Math.min(height, pyRound(y + h)));
  const coeff = boxCoeff(bottom - top);
  const counts = new Uint32Array(width);
  for (let r = top; r < bottom; r++) {
    const base = r * width;
    for (let c = 0; c < width; c++) counts[c] += ink[base + c];
  }
  const out = new Array<boolean>(width);
  for (let c = 0; c < width; c++) out[c] = boxAverage(counts[c], coeff) >= 3;
  return out;
}

/** 앱 `_grow_edge` — start 경계를 direction(+1 아래·오른쪽 / -1 위·왼쪽)으로 잉크 런을 따라 늘린다. */
export function growEdge(
  rows: readonly boolean[],
  start: number,
  limit: number,
  direction: 1 | -1,
  gap: number = GROW_GAP_PX,
): number {
  let pos = start;
  let moved = 0;
  const len = rows.length;
  while (moved < MAX_GROW_PX) {
    let found: number | null = null;
    for (let step = 0; step < gap; step++) {
      const r = pos + direction * step;
      if (direction > 0 && (r >= limit || r >= len)) break;
      if (direction < 0 && (r < limit || r < 0)) break;
      if (rows[r]) {
        found = r;
        break;
      }
    }
    if (found === null) break;
    let r = found;
    while (r >= 0 && r < len && rows[r]) {
      if (direction > 0 && r + 1 >= limit) {
        r += 1;
        break;
      }
      if (direction < 0 && r - 1 < limit) {
        r -= 1;
        break;
      }
      r += direction;
    }
    moved += Math.abs(r - pos);
    pos = r;
  }
  return pos;
}

// ------------------------------------------------------------ 서버 응답 → 전송 픽셀

function toFloat(v: unknown): number | null {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string" && /^\s*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?\s*$/.test(v)) {
    return Number(v);
  }
  return null;
}

/** 앱 `_norm_box` — box_2d([ymin,xmin,ymax,xmax], 0~1000) → 전송 그림 픽셀 정수. */
export function normBox(b: unknown, sendWidth: number, sendHeight: number): RawBox | null {
  if (!Array.isArray(b) || b.length !== 4) return null;
  const vals = b.map(toFloat);
  // 파이썬은 inf/nan 에서 round()가 예외로 쪽 전체를 실패시키지만, 서버가 유한 정수만 주므로
  // 여기서는 그 박스만 버린다(앱과 갈리는 유일한 지점 — 서버 응답에선 생기지 않음).
  if (vals.some((v) => v === null || !Number.isFinite(v))) return null;
  const [ymin, xmin, ymax, xmax] = vals as number[];
  return {
    x1: pyRound((xmin / 1000) * sendWidth),
    y1: pyRound((ymin / 1000) * sendHeight),
    x2: pyRound((xmax / 1000) * sendWidth),
    y2: pyRound((ymax / 1000) * sendHeight),
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 서버 응답 `{problems:[{label, box_2d, figures}]}` → 앱 problems_raw. */
export function normalizeDetectResponse(
  data: unknown,
  sendWidth: number,
  sendHeight: number,
): RawProblem[] {
  const list = isRecord(data) && Array.isArray(data.problems) ? data.problems : [];
  const out: RawProblem[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const box = normBox(item.box_2d, sendWidth, sendHeight);
    if (box === null) continue;
    const figures: RawBox[] = [];
    if (Array.isArray(item.figures)) {
      for (const fig of item.figures) {
        const fb = normBox(fig, sendWidth, sendHeight);
        if (fb !== null) figures.push(fb);
      }
    }
    out.push({ label: pySlice(pyStr(item.label), 20), box, figures });
  }
  return out;
}

// ------------------------------------------------------------ 수집·중복 제거

/** 앱 `_clamp_box` — 전송 좌표를 쪽 픽셀로 되돌리고 경계로 자른다. */
export function clampBox(raw: RawBox, width: number, height: number, scale: number): PxBox | null {
  const x1 = raw.x1 / scale;
  const y1 = raw.y1 / scale;
  const x2 = raw.x2 / scale;
  const y2 = raw.y2 / scale;
  let left = Math.min(x1, x2);
  let right = Math.max(x1, x2);
  let top = Math.min(y1, y2);
  let bottom = Math.max(y1, y2);
  left = Math.max(0.0, Math.min(left, width - 1.0));
  right = Math.max(0.0, Math.min(right, width));
  top = Math.max(0.0, Math.min(top, height - 1.0));
  bottom = Math.max(0.0, Math.min(bottom, height));
  if (right - left < MIN_BOX_PX || bottom - top < MIN_BOX_PX) return null;
  return [left, top, right - left, bottom - top];
}

export function iou(a: PxBox, b: PxBox): number {
  const [ax, ay, aw, ah] = a;
  const [bx, by, bw, bh] = b;
  const ix = Math.max(0.0, Math.min(ax + aw, bx + bw) - Math.max(ax, bx));
  const iy = Math.max(0.0, Math.min(ay + ah, by + bh) - Math.max(ay, by));
  const inter = ix * iy;
  const union = aw * ah + bw * bh - inter;
  return union > 0 ? inter / union : 0.0;
}

/** 앱 `_clip_figure_into_problem` — 그림을 문제 안쪽(2px 여유)으로 잘라 넣는다. */
export function clipFigureIntoProblem(fig: PxBox, prob: PxBox): PxBox | null {
  const [px, py, pw, ph] = prob;
  const inner = [px + 2, py + 2, px + pw - 2, py + ph - 2];
  const [fx, fy, fw, fh] = fig;
  const left = Math.max(fx, inner[0]);
  const top = Math.max(fy, inner[1]);
  const right = Math.min(fx + fw, inner[2]);
  const bottom = Math.min(fy + fh, inner[3]);
  if (right - left < MIN_BOX_PX || bottom - top < MIN_BOX_PX) return null;
  return [left, top, right - left, bottom - top];
}

export function expandBox(box: PxBox, width: number, height: number, pad: number): PxBox {
  const [x, y, w, h] = box;
  const left = Math.max(0.0, x - pad);
  const top = Math.max(0.0, y - pad);
  const right = Math.min(width, x + w + pad);
  const bottom = Math.min(height, y + h + pad);
  return [left, top, right - left, bottom - top];
}

/** 앱 `_collect` — 좌표 되돌리기·여백·IoU 중복 제거. */
export function collect(
  raw: readonly RawProblem[],
  width: number,
  height: number,
  scale: number,
): RefinedProblem[] {
  const problems: RefinedProblem[] = [];
  for (const item of raw) {
    let box = clampBox(item.box, width, height, scale);
    if (box === null) continue;
    box = expandBox(box, width, height, PROBLEM_PAD_PX);
    const candidate = box;
    if (problems.some((p) => iou(candidate, p.box) > DEDUPE_IOU)) continue;
    const figures: PxBox[] = [];
    for (const rawFig of item.figures) {
      const fig = clampBox(rawFig, width, height, scale);
      if (fig !== null) figures.push(expandBox(fig, width, height, FIGURE_PAD_PX));
    }
    problems.push({ label: item.label, box, figures });
  }
  return problems;
}

// ------------------------------------------------------------ 잉크 따라 늘리기

/** 앱 `_refine_problem_boxes` — 문제 박스 위·아래 경계를 잉크에 맞춰 늘린다(제자리 수정). */
export function refineProblemBoxes(img: InkImage, problems: RefinedProblem[]): void {
  const { height } = img;
  // 앱은 고치기 전 박스 목록을 장벽으로 쓴다(고친 박스가 다음 박스의 장벽이 되지 않음)
  const barriers = problems.map((p) => p.box);
  problems.forEach((prob, idx) => {
    const [x, y, w, h] = prob.box;
    const top = pyInt(y);
    const bottom = pyInt(y + h);
    const centerY = y + h / 2;
    let upperLimit = 0;
    let lowerLimit = height;
    barriers.forEach(([qx, qy, qw, qh], j) => {
      if (j === idx) return;
      const overlap = Math.min(x + w, qx + qw) - Math.max(x, qx);
      if (overlap < 0.3 * Math.min(w, qw)) return; // 다른 단의 박스는 장벽이 아님
      if (qy + qh / 2 >= centerY) {
        lowerLimit = Math.min(lowerLimit, Math.max(pyInt(qy) - 4, bottom));
      } else {
        upperLimit = Math.max(upperLimit, Math.min(pyInt(qy + qh) + 4, top));
      }
    });
    const rows = rowInkProfile(img, x, w);
    let newBottom = growEdge(rows, bottom, lowerLimit, 1);
    let newTop = growEdge(rows, top, upperLimit, -1);
    newBottom = Math.min(newBottom + 4, lowerLimit, height);
    newTop = Math.max(newTop - 4, upperLimit, 0);
    newBottom = Math.max(newBottom, bottom); // 확장 전용 — 모델 박스보다 줄이지 않음
    newTop = Math.min(newTop, top);
    if (newBottom - newTop >= MIN_BOX_PX) {
      prob.box = [x, newTop, w, newBottom - newTop];
    }
  });
}

/** 앱 `_refine_figure_boxes` — 그림 박스를 붙은 잉크(축 라벨 등, 11px 이내)까지 늘린다. */
export function refineFigureBoxes(img: InkImage, prob: RefinedProblem): void {
  const [px, py, pw, ph] = prob.box;
  prob.figures = prob.figures.map(([fx, fy, fw, fh]) => {
    const rows = rowInkProfile(img, fx, fw);
    const top = growEdge(rows, pyInt(fy), pyInt(py) + 2, -1, FIGURE_GROW_GAP_PX);
    const bottom = growEdge(rows, pyInt(fy + fh), pyInt(py + ph) - 2, 1, FIGURE_GROW_GAP_PX);
    const cols = colInkProfile(img, top, bottom - top);
    const left = growEdge(cols, pyInt(fx), pyInt(px) + 2, -1, FIGURE_GROW_GAP_PX);
    const right = growEdge(cols, pyInt(fx + fw), pyInt(px + pw) - 2, 1, FIGURE_GROW_GAP_PX);
    return [left, top, right - left, bottom - top] as PxBox;
  });
}

/** 앱 `_finalize` — 수집 → (흰 바탕이면) 잉크 보정 → 그림을 문제 안으로. */
export function finalizeLayout(
  img: InkImage | null,
  raw: readonly RawProblem[],
  width: number,
  height: number,
  scale: number,
): RefinedProblem[] {
  const problems = collect(raw, width, height, scale);
  try {
    if (problems.length > 0 && img !== null) {
      const pageRows = rowInkProfile(img, 0, width);
      let inkRows = 0;
      for (const v of pageRows) if (v) inkRows++;
      const blankRatio = 1.0 - inkRows / Math.max(1, pageRows.length);
      // 흰 바탕이 아닌 입력(사진 등)은 잉크 분포가 무의미 — 앱도 보정을 건너뜀
      if (blankRatio >= 0.1) {
        refineProblemBoxes(img, problems);
        for (const prob of problems) refineFigureBoxes(img, prob);
      }
    }
  } catch (err) {
    // 앱과 같이: 보정 실패 시 모델 박스를 그대로 쓴다
    console.warn("[web-convert] 박스 보정 실패 — 모델 박스 사용", err);
  }
  for (const prob of problems) {
    const clipped: PxBox[] = [];
    for (const fig of prob.figures) {
      const c = clipFigureIntoProblem(fig, prob.box);
      if (c !== null) clipped.push(c);
    }
    prob.figures = clipped;
  }
  return problems;
}

/**
 * 한 쪽 다듬기의 입구. `rgba`는 서버에 보낸 그림을 만든 바로 그 쪽 그림(150dpi 상당)의
 * getImageData 결과. sendWidth/Height 를 주지 않으면 앱 규칙(computeSendSize)으로 계산한다.
 */
export function refineDetectedPage(input: {
  response: unknown;
  width: number;
  height: number;
  rgba: ArrayLike<number> | null;
  channels?: 3 | 4;
  sendWidth?: number;
  sendHeight?: number;
}): RefinedProblem[] {
  const { width, height } = input;
  const send = computeSendSize(width, height);
  const sw = input.sendWidth ?? send.width;
  const sh = input.sendHeight ?? send.height;
  const raw = normalizeDetectResponse(input.response, sw, sh);
  const img = input.rgba ? inkFromRgba(input.rgba, width, height, input.channels ?? 4) : null;
  return finalizeLayout(img, raw, width, height, send.scale);
}

// ------------------------------------------------------------ 정규화 좌표(설계서 §1-3)

/** 0~1 정규화 박스 — 저장·화면 공용. */
export interface NormBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function toNormBox([x, y, w, h]: PxBox, pageWidth: number, pageHeight: number): NormBox {
  return { x: x / pageWidth, y: y / pageHeight, w: w / pageWidth, h: h / pageHeight };
}

export function fromNormBox(b: NormBox, pageWidth: number, pageHeight: number): PxBox {
  return [b.x * pageWidth, b.y * pageHeight, b.w * pageWidth, b.h * pageHeight];
}
