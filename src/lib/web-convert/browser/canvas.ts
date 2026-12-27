// 캔버스 얇은 어댑터 + 크기 한도 계산(순수). 브라우저 전용 함수는 부를 때만 DOM을 쓴다
// (이 파일을 Node 시험에서 import 해도 안전).

/**
 * iOS 사파리 캔버스 한도: 넓이 4096×4096 = 16,777,216 화소. 넘으면 그리기가 조용히 빈 캔버스가 된다.
 * 데스크톱 브라우저 한도는 더 크지만, 같은 규칙으로 맞춰 기기마다 결과가 갈리지 않게 한다.
 */
export const MAX_CANVAS_AREA = 16_777_216;
/** 한 변 한도(사파리·크롬 공통으로 안전한 값). */
export const MAX_CANVAS_SIDE = 16_384;

/** w×h 를 한도 안에 넣기 위한 배율(≤ 1). 한도 안이면 1. */
export function canvasFitScale(
  width: number,
  height: number,
  maxArea: number = MAX_CANVAS_AREA,
  maxSide: number = MAX_CANVAS_SIDE,
): number {
  if (!(width > 0 && height > 0)) return 1;
  let s = 1;
  if (width * height > maxArea) s = Math.min(s, Math.sqrt(maxArea / (width * height)));
  if (width > maxSide) s = Math.min(s, maxSide / width);
  if (height > maxSide) s = Math.min(s, maxSide / height);
  // 배율을 곱한 뒤 올림해도 한도를 넘지 않도록 조금씩 줄인다
  while (s < 1 && Math.ceil(width * s) * Math.ceil(height * s) > maxArea) s *= 0.999;
  return s;
}

export function createCanvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  return c;
}

/** 2D 문맥 — 바탕을 흰색으로 칠해 둔다(앱 그림은 투명이 없는 RGB). */
export function context2d(canvas: HTMLCanvasElement, opts?: { willReadFrequently?: boolean }) {
  const ctx = canvas.getContext("2d", { willReadFrequently: opts?.willReadFrequently ?? false });
  if (!ctx) throw new Error("canvas 2d context unavailable");
  return ctx;
}

export function fillWhite(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

/**
 * 다 쓴 캔버스의 메모리를 바로 돌려준다. iOS 사파리는 모든 캔버스 메모리 합에도 한도가 있어
 * (기기에 따라 수백 MB) 큰 캔버스를 버릴 때 크기를 0으로 만들어 두는 게 안전하다.
 */
export function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

export function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error(`toBlob(${type}) failed`))),
      type,
      quality,
    );
  });
}

/** 쪽 그림의 RGBA 픽셀(박스 다듬기 입력). */
export function readRgba(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const ctx = context2d(canvas, { willReadFrequently: true });
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < buf.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, Array.from(buf.subarray(i, i + CHUNK)));
  }
  return btoa(bin);
}
