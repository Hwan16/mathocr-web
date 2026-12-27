// [변환] 직후: 고른 문제를 자르고(그림 자리는 흰색) 서버 한도에 맞춘 뒤 지문을 낸다(설계서 §1-3, §5-7 #17).
// 그림은 가리지 않고 따로 잘라 둔다(한글 파일에 넣을 것). 브라우저 전용.

import { releaseCanvas } from "./canvas.ts";
import { cropImageRegion, cropPdfRegion, type PdfRegionSource } from "./crop.ts";
import { fitForUpload } from "./fit-upload.ts";
import { sha256Hex } from "./fingerprint.ts";
import { loadPhoto } from "./image-load.ts";
import { fromNormBox } from "./layout-refine.ts";
import { whitenFigurePng } from "./whiten.ts";
import type { PageBoxes } from "../selection.ts";

export interface PageSource {
  /** 박스 좌표의 기준 크기(PDF 150dpi 상당, 사진 긴 변 ≤ 1600) */
  width: number;
  height: number;
  pdf?: PdfRegionSource;
  photo?: File;
}

export interface PreparedProblem {
  /** 문제를 자른 PNG(그림 가림) — 인식 실패 때 문서에 넣는 그림 */
  image: Uint8Array;
  /** 서버에 보낼 바이트(한도 안이면 image 그대로) */
  upload: Uint8Array;
  /** upload 의 실제 형식 — 서버가 첫 바이트로 확인한다 */
  mediaType: "image/png" | "image/jpeg";
  sha256: string;
  figures: Uint8Array[];
  /** 그림을 가리지 않은 문제 사진 — 결과 화면의 '원본'. 그림이 없으면 null(image 와 같음) */
  original: Uint8Array | null;
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

/** 시험에서 바꿔 끼우는 부품(화면은 안 쓴다). */
export interface PrepareDeps {
  /** 그림 한 장의 배경을 하얗게 — 기본은 앱과 같은 규칙(whiten.ts). 실패하면 원본 바이트를 돌려준다. */
  whiten?: (png: Uint8Array) => Promise<Uint8Array>;
}

export async function prepareProblems(
  pages: readonly PageSource[],
  boxes: readonly PageBoxes[],
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
  deps: PrepareDeps = {},
): Promise<PreparedProblem[]> {
  const whiten = deps.whiten ?? whitenFigurePng;
  const total = boxes.reduce((n, p) => n + p.problems.filter((q) => q.included).length, 0);
  const out: PreparedProblem[] = [];
  onProgress(0, total);

  for (const [pageIndex, state] of boxes.entries()) {
    const picked = state.problems.filter((q) => q.included);
    if (picked.length === 0) continue;
    const page = pages[pageIndex];
    signal.throwIfAborted();
    const photo = page.pdf ? null : (await loadPhoto(page.photo!)).canvas;
    try {
      for (const problem of picked) {
        signal.throwIfAborted();
        const box = fromNormBox(problem.box, page.width, page.height);
        const figureBoxes = problem.figures.map((f) => fromNormBox(f.box, page.width, page.height));
        const cut = (region: typeof box, masks: typeof figureBoxes = []) =>
          page.pdf ? cropPdfRegion(page.pdf, region, masks) : cropImageRegion(photo!, region, masks);
        const crop = await cut(box, figureBoxes);
        // 그림(한글 파일에 넣을 것)만 배경을 하얗게 — 앱 converter_worker 와 같다. 문제 크롭(AI 입력)·원본은 그대로.
        const figures: Uint8Array[] = [];
        for (const figure of figureBoxes) figures.push(await whiten(await bytesOf((await cut(figure)).blob)));
        const original = figureBoxes.length ? await bytesOf((await cut(box)).blob) : null;
        const image = await bytesOf(crop.blob);
        const fit = await fitForUpload(crop.blob, "png");
        const upload = fit.changed ? await bytesOf(fit.blob) : image;
        out.push({
          image,
          upload,
          mediaType: fit.subtype === "jpeg" ? "image/jpeg" : "image/png",
          sha256: await sha256Hex(upload),
          figures,
          original,
        });
        onProgress(out.length, total);
      }
    } finally {
      if (photo) releaseCanvas(photo);
    }
  }
  return out;
}
