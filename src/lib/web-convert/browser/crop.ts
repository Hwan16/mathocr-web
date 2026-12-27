// 문제 자르기 + 그림 가리기 — 앱과 같은 좌표 규칙.
//  · PDF : 앱 `src/pdf_handler.py` crop_region / crop_polygon_masked — 150dpi 화면 좌표 × 2 →
//          300dpi 픽셀로 반올림(파이썬 round), 쪽 경계로 클램프, PNG. 가릴 그림은 문제 왼쪽 위 기준
//          ×2 좌표의 다각형을 흰색으로(Pillow 12 실측: 꼭짓점은 0 쪽으로 자른 정수, 경계 픽셀 포함).
//  · 사진: 앱 `src/image_document.py` — 화면 = 자르기 해상도(긴 변 1600으로 읽은 그림), floor/ceil 클램프.
// 대조: `crop.parity.json`(앱 함수를 직접 돌린 결과) — `crop.test.ts`.
// 좌표 계산은 순수 함수, 캔버스 그리기는 아래 어댑터(브라우저 전용).

import type { PxBox } from "./layout-refine.ts";
import { pyInt, pyRound } from "./py-math.ts";
import {
  canvasFitScale,
  canvasToBlob,
  context2d,
  createCanvas,
  fillWhite,
  releaseCanvas,
} from "./canvas.ts";

/** 앱 화면 해상도(main_window.DISPLAY_DPI)와 자르기 해상도. */
export const DISPLAY_DPI = 150;
export const CROP_DPI = 300;

/** 자를 사각형(정수, right·bottom 은 포함하지 않음). */
export interface CropRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 자른 그림 안에서 흰색으로 칠할 사각형(정수, x1·y1 포함). */
export interface MaskRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * 앱 영역 꼭짓점(pdf_viewer._create_region: left/top/right/bottom) → crop_polygon 이 만드는 QRectF.
 * right = x + w 를 먼저 구하고 width = right - left 로 되돌리는 것까지 앱과 같게(부동소수 차이까지).
 */
function pointsRect([x, y, w, h]: PxBox): { x: number; y: number; w: number; h: number } {
  const xr = x + w;
  const yb = y + h;
  const left = Math.min(x, xr);
  const top = Math.min(y, yb);
  return { x: left, y: top, w: Math.max(x, xr) - left, h: Math.max(y, yb) - top };
}

/** PDF 자르기 사각형(300dpi 픽셀). page300 = 쪽을 300dpi 로 그렸을 때 크기. */
export function pdfCropRect(
  box: PxBox,
  page300Width: number,
  page300Height: number,
  displayDpi: number = DISPLAY_DPI,
  cropDpi: number = CROP_DPI,
): CropRect {
  const r = pointsRect(box);
  const px = cropDpi / displayDpi;
  let left = pyRound(r.x * px);
  let top = pyRound(r.y * px);
  let right = pyRound((r.x + r.w) * px);
  let bottom = pyRound((r.y + r.h) * px);
  left = Math.max(0, Math.min(left, page300Width - 1));
  top = Math.max(0, Math.min(top, page300Height - 1));
  right = Math.max(left + 1, Math.min(right, page300Width));
  bottom = Math.max(top + 1, Math.min(bottom, page300Height));
  return { left, top, right, bottom };
}

/**
 * Pillow ImageDraw.polygon(채움) — 꼭짓점을 0 쪽으로 자른 정수(C int 변환)로 만들고, 축에 나란한
 * 사각형이면 경계 픽셀까지 포함해 칠한다(Pillow 12.2 실측: 10.99→10, -0.9→0 이라 그림이 문제
 * 왼쪽 밖에 걸쳐도 0열은 칠해진다). 자른 그림 밖은 잘라 낸다. 칠할 게 없으면 null.
 */
function polygonRect(xs: number[], ys: number[], width: number, height: number): MaskRect | null {
  const ix = xs.map(pyInt);
  const iy = ys.map(pyInt);
  const x0 = Math.max(0, Math.min(...ix));
  const y0 = Math.max(0, Math.min(...iy));
  const x1 = Math.min(width - 1, Math.max(...ix));
  const y1 = Math.min(height - 1, Math.max(...iy));
  if (x1 < x0 || y1 < y0) return null;
  return { x0, y0, x1, y1 };
}

/** PDF 그림 가리기 — 앱 crop_polygon_masked: 문제 왼쪽 위(반올림 전) 기준으로 ×2. */
export function pdfMaskRects(
  problem: PxBox,
  figures: readonly PxBox[],
  crop: CropRect,
  displayDpi: number = DISPLAY_DPI,
  cropDpi: number = CROP_DPI,
): MaskRect[] {
  const p = pointsRect(problem);
  const s = cropDpi / displayDpi;
  const width = crop.right - crop.left;
  const height = crop.bottom - crop.top;
  const out: MaskRect[] = [];
  for (const fig of figures) {
    const [fx, fy, fw, fh] = fig;
    const xs = [fx, fx + fw, fx + fw, fx].map((v) => (v - p.x) * s);
    const ys = [fy, fy, fy + fh, fy + fh].map((v) => (v - p.y) * s);
    const m = polygonRect(xs, ys, width, height);
    if (m) out.push(m);
  }
  return out;
}

/** 사진 자르기 사각형 — 앱 ImageDocument._clamp_rect(floor/ceil). */
export function imageCropRect(box: PxBox, pageWidth: number, pageHeight: number): CropRect {
  const r = pointsRect(box);
  let left = Math.max(0, Math.min(pageWidth, Math.floor(r.x)));
  let top = Math.max(0, Math.min(pageHeight, Math.floor(r.y)));
  let right = Math.max(0, Math.min(pageWidth, Math.ceil(r.x + r.w)));
  let bottom = Math.max(0, Math.min(pageHeight, Math.ceil(r.y + r.h)));
  if (right <= left) {
    left = Math.max(0, Math.min(pageWidth - 1, left));
    right = Math.min(pageWidth, left + 1);
  }
  if (bottom <= top) {
    top = Math.max(0, Math.min(pageHeight - 1, top));
    bottom = Math.min(pageHeight, top + 1);
  }
  return { left, top, right, bottom };
}

/** 사진 그림 가리기 — 앱: 꼭짓점에서 자른 위치(정수)를 뺀 좌표. */
export function imageMaskRects(figures: readonly PxBox[], crop: CropRect): MaskRect[] {
  const width = crop.right - crop.left;
  const height = crop.bottom - crop.top;
  const out: MaskRect[] = [];
  for (const [fx, fy, fw, fh] of figures) {
    const xs = [fx, fx + fw, fx + fw, fx].map((v) => v - crop.left);
    const ys = [fy, fy, fy + fh, fy + fh].map((v) => v - crop.top);
    const m = polygonRect(xs, ys, width, height);
    if (m) out.push(m);
  }
  return out;
}

/** 시험용: 가릴 사각형들을 자른 그림 크기의 0/1 지도로. */
export function rasterizeMasks(masks: readonly MaskRect[], width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (const m of masks) {
    for (let y = m.y0; y <= m.y1; y++) out.fill(1, y * width + m.x0, y * width + m.x1 + 1);
  }
  return out;
}

// ------------------------------------------------------------ 캔버스 어댑터(브라우저 전용)

/** PDF 한 쪽을 원하는 dpi 로 그려 주는 쪽(구현: pdf-render.ts 의 PdfPageHandle). */
export interface PdfRegionSource {
  /** 박스 좌표가 기준한 화면 그림의 dpi(보통 150 — 거대한 쪽을 줄여 그렸을 때만 더 낮음). */
  displayDpi?: number;
  /** dpi 로 그린 쪽 전체의 픽셀 크기(앱 pypdfium2 와 같게 올림). */
  pixelSize(dpi: number): { width: number; height: number };
  /** dpi 로 그린 쪽에서 rect 영역만 그린 캔버스. drawScale(<1)은 캔버스 한도 때문에 줄일 때만. */
  renderRegion(dpi: number, rect: CropRect, drawScale?: number): Promise<HTMLCanvasElement>;
}

export interface CropResult {
  blob: Blob; // PNG
  width: number;
  height: number;
  rect: CropRect; // 자르기 해상도 기준 위치
  /** 캔버스 한도 때문에 줄여 그렸으면 그 배율(평소 1). */
  drawScale: number;
}

function paintMasks(ctx: CanvasRenderingContext2D, masks: readonly MaskRect[], scale: number): void {
  if (masks.length === 0) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#ffffff";
  for (const m of masks) {
    const x = Math.floor(m.x0 * scale);
    const y = Math.floor(m.y0 * scale);
    ctx.fillRect(x, y, Math.ceil((m.x1 + 1) * scale) - x, Math.ceil((m.y1 + 1) * scale) - y);
  }
  ctx.restore();
}

/**
 * PDF 문제(또는 그림) 자르기. box·figures 는 150dpi 화면 좌표. figures 를 주면 흰색으로 가린다
 * (문제 이미지 = AI 입력), 주지 않으면 그대로(그림 이미지 = 한글 파일에 넣을 그림).
 * 쪽 전체를 300dpi 로 그리지 않고 자를 영역만 그린다(휴대폰 메모리 보호).
 */
export async function cropPdfRegion(
  page: PdfRegionSource,
  box: PxBox,
  figures: readonly PxBox[] = [],
): Promise<CropResult> {
  const displayDpi = page.displayDpi ?? DISPLAY_DPI;
  const size = page.pixelSize(CROP_DPI);
  const rect = pdfCropRect(box, size.width, size.height, displayDpi);
  const w = rect.right - rect.left;
  const h = rect.bottom - rect.top;
  const drawScale = canvasFitScale(w, h);
  const canvas = await page.renderRegion(CROP_DPI, rect, drawScale);
  try {
    const ctx = context2d(canvas);
    paintMasks(ctx, pdfMaskRects(box, figures, rect, displayDpi), drawScale);
    const blob = await canvasToBlob(canvas, "image/png");
    return { blob, width: canvas.width, height: canvas.height, rect, drawScale };
  } finally {
    releaseCanvas(canvas);
  }
}

/** 사진 문제(또는 그림) 자르기 — source 는 image-load.ts 가 만든 쪽 캔버스(긴 변 ≤ 1600). */
export async function cropImageRegion(
  source: HTMLCanvasElement,
  box: PxBox,
  figures: readonly PxBox[] = [],
): Promise<CropResult> {
  const rect = imageCropRect(box, source.width, source.height);
  const w = rect.right - rect.left;
  const h = rect.bottom - rect.top;
  const canvas = createCanvas(w, h);
  try {
    const ctx = context2d(canvas);
    fillWhite(ctx, w, h);
    ctx.drawImage(source, rect.left, rect.top, w, h, 0, 0, w, h);
    paintMasks(ctx, imageMaskRects(figures, rect), 1);
    const blob = await canvasToBlob(canvas, "image/png");
    return { blob, width: w, height: h, rect, drawScale: 1 };
  } finally {
    releaseCanvas(canvas);
  }
}
