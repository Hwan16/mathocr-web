// 서버로 보낼 문제 이미지를 서버 용량 한도에 맞춘다 — 앱 `src/upload_image.py` fit_for_upload 와 같은 규칙.
//  · 한도(base64 2,800,000자) 안이면 한 바이트도 바꾸지 않는다(PNG 그대로).
//  · 넘으면 ① 같은 크기 JPEG(품질 90) ② 그래도 넘으면 0.8배씩 최대 8번 줄인다.
//  · 어떤 오류든 원본을 돌려준다(서버가 413 으로 거절 → 그 문제는 '원본 이미지 대체', 앱과 같음).
// 서버 값(`web:src/app/api/ocr/*` MAX_IMAGE_BASE64_LENGTH)을 바꾸면 여기와 앱을 함께 바꾼다.

import { pyRound } from "./py-math.ts";
import { canvasToBlob, context2d, createCanvas, fillWhite, releaseCanvas } from "./canvas.ts";

export const SERVER_MAX_BASE64_LENGTH = 2_800_000;
export const JPEG_QUALITY = 0.9; // 앱 PIL quality=90
const SCALE_STEP = 0.8;
const MAX_SHRINKS = 8;

/** byteCount 바이트를 base64 로 바꾼 글자 수. */
export function base64Length(byteCount: number): number {
  return 4 * Math.floor((byteCount + 2) / 3);
}

export function fitsServerLimit(byteCount: number): boolean {
  return base64Length(byteCount) <= SERVER_MAX_BASE64_LENGTH;
}

/** 2단계에서 차례로 시도할 크기(앱과 같은 누적 배율·파이썬 반올림) — 최대 8개. */
export function shrinkSizes(width: number, height: number): [number, number][] {
  const out: [number, number][] = [];
  let scale = 1.0;
  for (let i = 0; i < MAX_SHRINKS; i++) {
    scale *= SCALE_STEP;
    out.push([Math.max(1, pyRound(width * scale)), Math.max(1, pyRound(height * scale))]);
  }
  return out;
}

/** 그림을 주어진 크기의 JPEG 로 굽는 쪽(브라우저 기본 구현: 캔버스). 시험에서는 가짜로 바꾼다. */
export interface JpegEncoder {
  size(): { width: number; height: number };
  encode(width: number, height: number): Promise<Blob>;
  close(): void;
}

export interface FitResult {
  blob: Blob;
  subtype: string; // "png" | "jpeg" …
  changed: boolean;
}

/** 순수 흐름(인코더 주입) — 앱 fit_for_upload 와 같은 순서. */
export async function fitWithEncoder(
  data: Blob,
  subtype: string,
  openEncoder: (data: Blob) => Promise<JpegEncoder>,
): Promise<FitResult> {
  if (fitsServerLimit(data.size)) return { blob: data, subtype, changed: false };
  let enc: JpegEncoder | null = null;
  try {
    enc = await openEncoder(data);
    const { width, height } = enc.size();
    let out = await enc.encode(width, height);
    const sizes = shrinkSizes(width, height);
    for (let i = 0; i < sizes.length && !fitsServerLimit(out.size); i++) {
      out = await enc.encode(sizes[i][0], sizes[i][1]);
    }
    if (!fitsServerLimit(out.size)) {
      console.warn(`[web-convert] 업로드 이미지 축소 실패: ${data.size}B ${width}x${height} — 원본 전송`);
      return { blob: data, subtype, changed: false };
    }
    return { blob: out, subtype: "jpeg", changed: true };
  } catch (err) {
    console.warn("[web-convert] 업로드 이미지 축소 중 오류 — 원본 전송", err);
    return { blob: data, subtype, changed: false };
  } finally {
    enc?.close();
  }
}

/** 브라우저 캔버스 인코더 — 투명 부분은 흰 종이로(앱 _to_rgb). */
export async function openCanvasJpegEncoder(data: Blob): Promise<JpegEncoder> {
  const bitmap = await createImageBitmap(data);
  return {
    size: () => ({ width: bitmap.width, height: bitmap.height }),
    async encode(width, height) {
      const canvas = createCanvas(width, height);
      try {
        const ctx = context2d(canvas);
        fillWhite(ctx, width, height);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(bitmap, 0, 0, width, height);
        return await canvasToBlob(canvas, "image/jpeg", JPEG_QUALITY);
      } finally {
        releaseCanvas(canvas);
      }
    },
    close: () => bitmap.close(),
  };
}

/** 서버 한도에 맞춘 이미지. subtype 은 'png'·'jpeg' 같은 하위 타입. */
export function fitForUpload(data: Blob, subtype: string): Promise<FitResult> {
  return fitWithEncoder(data, subtype, openCanvasJpegEncoder);
}
