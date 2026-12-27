// PDF 쪽 그리기 — pdf.js(pdfjs-dist, Apache-2.0). 앱 `src/pdf_handler.py`(pypdfium2)와 같은 좌표 규칙:
//  · 화면 = 150dpi 상당: 쪽 크기 = ceil(pt × 150/72) (pypdfium2 render 와 같은 올림, 쪽 회전 반영)
//  · 자르기 = 300dpi 상당: **자를 영역만** 그린다(쪽 전체 300dpi 는 휴대폰 메모리를 터뜨릴 수 있음)
// 그림 엔진이 달라 픽셀은 같지 않다(대조 불필요 — 설계서 §1-1 조각 1). 좌표 공간만 같다.
//
// ⚠️ 정적 파일(같은 출처) — `public/pdfjs/`:
//   pdf.worker.min.mjs · cmaps/(글꼴 없는 한글 PDF 필수) · standard_fonts/ · wasm/*_nowasm_fallback.js · LICENSE*
//   지금 CSP(next.config.ts)는 외부 CDN·blob worker·WebAssembly 컴파일('wasm-unsafe-eval' 없음)을 막는다.
//   그래서 worker 는 /pdfjs/ 의 같은 출처 파일(script-src 'self' 로 허용), 이미지 해독기는 wasm 대신
//   JS 대체본(useWasm:false)을 쓴다. CSP 를 바꾸지 않는다.
//   **pdfjs-dist 버전을 올리면 `npm run pdfjs:copy` 로 public/pdfjs 를 다시 복사**해야 한다
//   (안 하면 worker 버전 불일치로 PDF 가 안 열림 — `test:webconvert-browser` 의 pdfjs-assets 시험이 잡는다).

import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { canvasFitScale, createCanvas, releaseCanvas } from "./canvas.ts";
import { CROP_DPI, DISPLAY_DPI, type CropRect, type PdfRegionSource } from "./crop.ts";

export const PDFJS_ASSET_BASE = "/pdfjs/";

/** 같은 출처 정적 파일 주소(절대 URL — worker 안에서도 같은 곳을 가리키게). */
export function pdfjsAssetUrls(pageUrl: string) {
  const base = new URL(PDFJS_ASSET_BASE, pageUrl).href;
  return {
    workerSrc: `${base}pdf.worker.min.mjs`,
    cMapUrl: `${base}cmaps/`,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
  };
}

/** 앱 pypdfium2: ceil(쪽 pt × dpi/72). */
export function pdfPixelSize(widthPt: number, heightPt: number, dpi: number): { width: number; height: number } {
  const scale = dpi / 72.0;
  return { width: Math.ceil(widthPt * scale), height: Math.ceil(heightPt * scale) };
}

export class PdfOpenError extends Error {
  code: "password" | "invalid" | "unknown";
  constructor(code: "password" | "invalid" | "unknown", message: string) {
    super(message);
    this.name = "PdfOpenError";
    this.code = code;
  }
}

type PdfjsModule = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfjsModule> | null = null;

function loadPdfjs(): Promise<PdfjsModule> {
  if (!pdfjsPromise) {
    // legacy 빌드 — 휴대폰의 조금 옛 사파리·삼성 인터넷까지(modern 빌드는 최신 브라우저 전용)
    pdfjsPromise = import("pdfjs-dist/legacy/build/pdf.mjs").then((mod) => {
      const m = mod as unknown as PdfjsModule;
      m.GlobalWorkerOptions.workerSrc = pdfjsAssetUrls(window.location.href).workerSrc;
      return m;
    });
    pdfjsPromise.catch(() => {
      pdfjsPromise = null;
    });
  }
  return pdfjsPromise;
}

/** 쪽 하나. crop.ts 의 PdfRegionSource 를 구현한다. */
export class PdfPageHandle implements PdfRegionSource {
  readonly pageIndex: number;
  /** 쪽 크기(pt, 회전 반영). */
  readonly widthPt: number;
  readonly heightPt: number;
  /**
   * 화면 그림의 실제 dpi. 보통 150. 쪽이 비정상적으로 커서(72dpi 로 저장된 스캔본 등) 150dpi 그림이
   * 캔버스 한도를 넘으면 줄여 그리고 그만큼 낮아진다 — 자르기(cropPdfRegion)가 이 값을 쓴다.
   */
  displayDpi: number = DISPLAY_DPI;
  private readonly page: PDFPageProxy;

  constructor(page: PDFPageProxy, pageIndex: number) {
    this.page = page;
    this.pageIndex = pageIndex;
    const vp = page.getViewport({ scale: 1 });
    this.widthPt = vp.width;
    this.heightPt = vp.height;
  }

  pixelSize(dpi: number) {
    return pdfPixelSize(this.widthPt, this.heightPt, dpi);
  }

  /**
   * dpi 로 그린 쪽에서 rect(그 dpi 픽셀)만 그린다. pdfium 처럼 쪽이 올림한 정수 크기에 꼭 맞게
   * 가로·세로를 아주 조금 늘린다(앱과 같은 좌표 공간).
   */
  async renderRegion(dpi: number, rect: CropRect, drawScale = 1): Promise<HTMLCanvasElement> {
    const full = this.pixelSize(dpi);
    const scale = (dpi / 72) * drawScale;
    const viewport = this.page.getViewport({ scale });
    const sx = (full.width * drawScale) / viewport.width;
    const sy = (full.height * drawScale) / viewport.height;
    const width = Math.max(1, Math.round((rect.right - rect.left) * drawScale));
    const height = Math.max(1, Math.round((rect.bottom - rect.top) * drawScale));
    const canvas = createCanvas(width, height);
    try {
      await this.page.render({
        canvas,
        viewport,
        transform: [sx, 0, 0, sy, -rect.left * drawScale, -rect.top * drawScale],
        background: "#ffffff",
      }).promise;
    } catch (err) {
      releaseCanvas(canvas);
      throw err;
    }
    return canvas;
  }

  /** 화면·자동 인식용 쪽 전체(150dpi 상당). */
  async renderDisplay(): Promise<{ canvas: HTMLCanvasElement; width: number; height: number; dpi: number }> {
    const full = this.pixelSize(DISPLAY_DPI);
    const s = canvasFitScale(full.width, full.height);
    this.displayDpi = DISPLAY_DPI * s;
    const size = this.pixelSize(this.displayDpi);
    const canvas = await this.renderRegion(this.displayDpi, { left: 0, top: 0, right: size.width, bottom: size.height });
    return { canvas, width: canvas.width, height: canvas.height, dpi: this.displayDpi };
  }

  /** 자르기 해상도(300dpi 상당) 쪽 크기. */
  cropPixelSize() {
    return this.pixelSize(CROP_DPI);
  }

  cleanup(): void {
    this.page.cleanup();
  }
}

export interface PdfHandle {
  numPages: number;
  getPage(pageIndex: number): Promise<PdfPageHandle>;
  destroy(): Promise<void>;
}

/** PDF 열기. data 는 파일 바이트(브라우저 안에서만 쓰고 서버로 보내지 않는다). */
export async function openPdf(data: ArrayBuffer | Uint8Array, opts?: { password?: string }): Promise<PdfHandle> {
  const pdfjs = await loadPdfjs();
  const urls = pdfjsAssetUrls(window.location.href);
  const task = pdfjs.getDocument({
    data: data instanceof Uint8Array ? data : new Uint8Array(data),
    password: opts?.password,
    cMapUrl: urls.cMapUrl,
    cMapPacked: true,
    standardFontDataUrl: urls.standardFontDataUrl,
    wasmUrl: urls.wasmUrl,
    useWasm: false, // CSP 에 'wasm-unsafe-eval' 없음 → JPX·JBIG2 는 JS 대체본
    enableXfa: false,
  });
  let doc: PDFDocumentProxy;
  try {
    doc = await task.promise;
  } catch (err) {
    const name = (err as { name?: string })?.name;
    if (name === "PasswordException") throw new PdfOpenError("password", "암호가 걸린 PDF");
    if (name === "InvalidPDFException") throw new PdfOpenError("invalid", "PDF 형식이 아님");
    throw new PdfOpenError("unknown", String((err as Error)?.message ?? err));
  }
  return {
    numPages: doc.numPages,
    async getPage(pageIndex: number) {
      return new PdfPageHandle(await doc.getPage(pageIndex + 1), pageIndex);
    },
    // v6: 문서 닫기 = 불러오기 작업(task) 끝내기 — worker 와 메모리를 돌려준다
    destroy: () => task.destroy(),
  };
}
