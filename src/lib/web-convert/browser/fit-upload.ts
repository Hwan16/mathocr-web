// 서버로 보낼 문제 이미지를 서버 용량 한도에 맞춘다 — 앱 `src/upload_image.py` fit_for_upload 와 같은 규칙.
//  · 한도(base64 2,800,000자) 안이면 한 바이트도 바꾸지 않는다(PNG 그대로).
//  · 넘으면 ① 같은 크기 JPEG(품질 90) ② 그래도 넘으면 0.8배씩 최대 8번 줄인다.
//  · 용량이 작아도 한 변이 SERVER_MAX_SIDE 를 넘으면 먼저 그 안으로 비율대로 줄인다(AI 가 거절하는 크기).
//  · 어떤 오류든 원본을 돌려준다(서버가 413 으로 거절 → 그 문제는 '원본 이미지 대체', 앱과 같음).
// 서버 값(`web:src/app/api/ocr/*` MAX_IMAGE_BASE64_LENGTH)을 바꾸면 여기와 앱을 함께 바꾼다.

import { pyRound } from "./py-math.ts";
import { canvasToBlob, context2d, createCanvas, fillWhite, releaseCanvas } from "./canvas.ts";

export const SERVER_MAX_BASE64_LENGTH = 2_800_000;
export const JPEG_QUALITY = 0.9; // 앱 PIL quality=90
/**
 * 한 변의 최대 화소. Claude 는 가로나 세로가 8,000 을 넘는 그림을 400 으로 거절한다(2027-01-01 회원 실패 —
 * 쪽 크기가 큰 PDF 의 가로로 긴 문제가 9,000 을 넘음). 반올림 여유를 두고 7,900.
 */
export const SERVER_MAX_SIDE = 7_900;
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

const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** PNG 머리(앞 24바이트)만 읽어 크기를 안다 — 그림을 풀지 않아 느려지지 않는다. PNG 가 아니면 null. */
export async function pngSize(data: Blob): Promise<{ width: number; height: number } | null> {
  const head = new Uint8Array(await data.slice(0, 24).arrayBuffer());
  if (head.length < 24 || !PNG_HEAD.every((b, i) => head[i] === b)) return null;
  const view = new DataView(head.buffer);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** 긴 변을 SERVER_MAX_SIDE 안으로(비율 유지). 이미 안이면 그대로. */
function withinMaxSide({ width, height }: { width: number; height: number }): [number, number] {
  const scale = Math.min(1, SERVER_MAX_SIDE / Math.max(width, height));
  return scale < 1 ? [Math.max(1, pyRound(width * scale)), Math.max(1, pyRound(height * scale))] : [width, height];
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
  const fitsBytes = fitsServerLimit(data.size);
  let enc: JpegEncoder | null = null;
  try {
    const png = await pngSize(data);
    const fitsSide = png === null || Math.max(png.width, png.height) <= SERVER_MAX_SIDE;
    if (fitsBytes && fitsSide) return { blob: data, subtype, changed: false };
    enc = await openEncoder(data);
    const [width, height] = withinMaxSide(enc.size());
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
