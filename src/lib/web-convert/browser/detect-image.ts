// 자동 인식(서버 /api/web-convert/detect)에 보낼 쪽 그림 — 앱 layout_analyzer.analyze_page_server 와 같은 규칙:
// 긴 변이 2400 넘으면 줄이고, **반드시 JPEG 품질 87**(PNG 는 사진이 서버 한도 2.8M자를 넘음 — 앱 2026-07-26 실측).
// 응답의 box_2d 는 이 전송 그림 기준 0~1000 이라, 다듬기(layout-refine)에 전송 크기를 함께 넘긴다.

import { computeSendSize } from "./layout-refine.ts";
import { canvasToBlob, context2d, createCanvas, fillWhite, releaseCanvas } from "./canvas.ts";

export const DETECT_JPEG_QUALITY = 0.87;

export interface DetectImage {
  blob: Blob; // image/jpeg
  /** 전송 그림 크기 — refineDetectedPage 의 sendWidth/sendHeight. */
  width: number;
  height: number;
}

/** page = 쪽 그림 캔버스(PDF 150dpi 상당 또는 사진). */
export async function pageToDetectJpeg(page: HTMLCanvasElement): Promise<DetectImage> {
  const send = computeSendSize(page.width, page.height);
  if (send.scale === 1) {
    return { blob: await canvasToBlob(page, "image/jpeg", DETECT_JPEG_QUALITY), width: page.width, height: page.height };
  }
  const canvas = createCanvas(send.width, send.height);
  try {
    const ctx = context2d(canvas);
    fillWhite(ctx, send.width, send.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(page, 0, 0, send.width, send.height);
    return { blob: await canvasToBlob(canvas, "image/jpeg", DETECT_JPEG_QUALITY), width: send.width, height: send.height };
  } finally {
    releaseCanvas(canvas);
  }
}
