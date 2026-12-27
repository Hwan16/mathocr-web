// 쪽마다 문제 찾기 — 쪽 그림 → 전송 JPEG → /api/web-convert/detect → 박스 다듬기(W7 layout-refine) → 0~1 좌표.

import { blobToBase64, readRgba, releaseCanvas } from "@/lib/web-convert/browser/canvas";
import { pageToDetectJpeg } from "@/lib/web-convert/browser/detect-image";
import { refineDetectedPage, toNormBox } from "@/lib/web-convert/browser/layout-refine";
import { newId } from "@/lib/web-convert/browser/session-store";
import type { ProblemBox } from "@/lib/web-convert/selection";
import type { BlockCode } from "@/lib/web-convert/copy";
import { postDetect, type DetectOutcome } from "./api";
import type { DocPage } from "./load-document";

const CONCURRENCY = 2;

export type DetectStop = { kind: "auth" } | { kind: "blocked"; code: BlockCode; serverCode: string };

/**
 * 쪽 번호는 모두 올린 순서(orig) — 화면 순서(index)가 아니다. 찾는 동안 쪽 순서가 바뀌어도 결과가 옳은 쪽에 붙는다
 * (받는 쪽이 지금 화면 순서로 바꿔 쓴다). 서버 요청의 page_index 도 올린 순서다(서버는 0~999 정수만 본다).
 */
export interface DetectHooks {
  onPageStart(orig: number): void;
  onPageDone(orig: number, problems: ProblemBox[]): void;
  onPageFailed(orig: number): void;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(new DOMException("aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

async function detectOne(uploadId: string, page: DocPage, signal: AbortSignal): Promise<ProblemBox[] | DetectStop | null> {
  const canvas = await page.render();
  try {
    const image = await pageToDetectJpeg(canvas);
    const request = {
      upload_id: uploadId,
      page_index: page.orig,
      image: { media_type: "image/jpeg" as const, data: await blobToBase64(image.blob) },
    };
    let outcome: DetectOutcome = await postDetect(request, signal);
    if (outcome.kind === "rate") {
      await sleep(outcome.retryAfterSec * 1000, signal);
      outcome = await postDetect(request, signal);
    } else if (outcome.kind === "failed" && outcome.retryable) {
      await sleep(2000, signal);
      outcome = await postDetect(request, signal);
    }
    if (outcome.kind === "auth" || outcome.kind === "blocked") return outcome;
    if (outcome.kind !== "ok") return null;

    const refined = refineDetectedPage({
      response: outcome.body,
      width: canvas.width,
      height: canvas.height,
      rgba: readRgba(canvas),
      sendWidth: image.width,
      sendHeight: image.height,
    });
    return refined.map((p) => ({
      id: newId(),
      box: toNormBox(p.box, canvas.width, canvas.height),
      figures: p.figures.map((f) => ({ id: newId(), box: toNormBox(f, canvas.width, canvas.height) })),
      included: true,
      initialIncluded: true,
    }));
  } finally {
    releaseCanvas(canvas);
  }
}

/**
 * 주어진 쪽들을 찾는다(동시 2). 로그인 만료·한도 같은 '더 해도 소용없는' 답이 오면 남은 쪽을 멈추고
 * 그 이유를 돌려준다. 취소는 signal — AbortError 를 던진다.
 */
export async function detectPages(
  uploadId: string,
  pages: readonly DocPage[],
  signal: AbortSignal,
  hooks: DetectHooks,
): Promise<DetectStop | null> {
  let next = 0;
  let stop: DetectStop | null = null;
  const worker = async () => {
    while (!stop && next < pages.length) {
      const page = pages[next++];
      signal.throwIfAborted();
      hooks.onPageStart(page.orig);
      let result: Awaited<ReturnType<typeof detectOne>>;
      try {
        result = await detectOne(uploadId, page, signal);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") throw err;
        console.warn("[web-convert] 문제 찾기 실패", err);
        result = null;
      }
      signal.throwIfAborted();
      if (result === null) hooks.onPageFailed(page.orig);
      else if (Array.isArray(result)) hooks.onPageDone(page.orig, result);
      else stop ??= result;
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pages.length) }, worker));
  return stop;
}
