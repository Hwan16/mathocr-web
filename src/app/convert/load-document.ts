// 올린 파일 → 쪽 그림. 쪽 그리기·사진 읽기는 W7(`lib/web-convert/browser/`)을 그대로 쓴다.
//
// 메모리: 쪽 캔버스를 다 들고 있지 않는다(휴대폰 사파리는 캔버스 메모리 합에도 한도가 있다).
// 화면에는 JPEG 미리보기(object URL)만 두고, 문제 찾기·자르기(W10)가 필요할 때 render() 로 다시 그린다.

import { ImageLoadError, loadPhoto, sniffImageKind } from "@/lib/web-convert/browser/image-load";
import { checkPdfBytes, checkPdfPages, checkPhotoCount } from "@/lib/web-convert/browser/input-limits";
import { openPdf, PdfOpenError, type PdfHandle, type PdfPageHandle } from "@/lib/web-convert/browser/pdf-render";
import { canvasToBlob, releaseCanvas } from "@/lib/web-convert/browser/canvas";
import { UPLOAD, type FileProblemCode } from "@/lib/web-convert/copy";
import { applyOrder } from "@/lib/web-convert/page-order";

const PREVIEW_QUALITY = 0.85;

export class FileProblemError extends Error {
  code: FileProblemCode;
  constructor(code: FileProblemCode) {
    super(code);
    this.name = "FileProblemError";
    this.code = code;
  }
}

export interface DocPage {
  /** 화면 순서(0부터) — 박스 목록(boxes[index])이 같은 번호로 이 쪽을 가리킨다. 쪽 순서를 바꾸면 새로 매긴다(page-order.ts) */
  index: number;
  /** 올린 순서(0부터) — 올린 파일 안의 쪽(PDF 쪽 번호·사진 순서). 바뀌지 않는다. 보관·서버 요청·쪽별 상태(찾는 중·실패)의 식별자 */
  orig: number;
  /** 쪽 그림 픽셀 크기(PDF 150dpi 상당, 사진은 긴 변 ≤ 1600) — 박스 좌표의 기준 */
  width: number;
  height: number;
  previewUrl: string;
  /** 쪽 그림을 새로 그린다. 다 쓰면 releaseCanvas. */
  render(): Promise<HTMLCanvasElement>;
  /** PDF 쪽 — W10 이 300dpi 자르기에 쓴다(displayDpi 포함) */
  pdf?: PdfPageHandle;
  /** 사진 원본 — W10 은 loadPhoto 로 다시 읽어 자른다 */
  photo?: File;
}

export interface LoadedDocument {
  kind: "pdf" | "photos";
  name: string;
  pages: DocPage[];
  files: File[];
  dispose(): void;
}

async function previewUrlFrom(canvas: HTMLCanvasElement): Promise<string> {
  try {
    return URL.createObjectURL(await canvasToBlob(canvas, "image/jpeg", PREVIEW_QUALITY));
  } finally {
    releaseCanvas(canvas);
  }
}

/** 파일 앞 바이트로 PDF 인지 사진인지(확장자·MIME 은 믿지 않음). */
async function kindOf(file: File): Promise<"pdf" | "photo"> {
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  if (head.length === 0) throw new FileProblemError("empty");
  return sniffImageKind(head) === "pdf" ? "pdf" : "photo";
}

/** 쪽을 하나 읽을 때마다 (읽은 쪽 수, 전체 쪽 수)로 알린다 — 쪽이 많은 PDF 는 첫 화면이 늦어서 진행을 보여 준다 */
export type LoadProgress = (done: number, total: number) => void;

async function loadPdf(file: File, onProgress?: LoadProgress): Promise<LoadedDocument> {
  const tooBig = checkPdfBytes(file.size);
  if (tooBig) throw new FileProblemError(tooBig === "empty" ? "empty" : "pdf_too_large");

  let handle: PdfHandle;
  try {
    handle = await openPdf(await file.arrayBuffer());
  } catch (err) {
    if (err instanceof PdfOpenError) {
      throw new FileProblemError(err.code === "password" ? "password" : err.code === "invalid" ? "invalid_pdf" : "unknown");
    }
    throw new FileProblemError("unknown");
  }

  const pages: DocPage[] = [];
  const dispose = () => {
    for (const p of pages) URL.revokeObjectURL(p.previewUrl);
    void handle.destroy();
  };
  try {
    const count = checkPdfPages(handle.numPages);
    if (count) throw new FileProblemError(count === "empty" ? "empty" : "pdf_too_many_pages");
    onProgress?.(0, handle.numPages);
    for (let i = 0; i < handle.numPages; i++) {
      const pdf = await handle.getPage(i);
      const { canvas, width, height } = await pdf.renderDisplay();
      pages.push({
        index: i,
        orig: i,
        width,
        height,
        pdf,
        previewUrl: await previewUrlFrom(canvas),
        render: async () => (await pdf.renderDisplay()).canvas,
      });
      onProgress?.(i + 1, handle.numPages);
    }
  } catch (err) {
    dispose();
    throw err instanceof FileProblemError ? err : new FileProblemError("unknown");
  }
  return { kind: "pdf", name: file.name || UPLOAD.defaultPdfName, pages, files: [file], dispose };
}

async function photoPage(file: File, index: number): Promise<DocPage> {
  let photo;
  try {
    photo = await loadPhoto(file);
  } catch (err) {
    if (err instanceof ImageLoadError) {
      if (err.code === "empty") throw new FileProblemError("empty");
      const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
      if (sniffImageKind(head) === "heic") throw new FileProblemError("heic");
      throw new FileProblemError(err.code === "decode" ? "decode" : "unsupported");
    }
    throw new FileProblemError("unknown");
  }
  const { canvas, width, height } = photo;
  return {
    index,
    orig: index,
    width,
    height,
    photo: file,
    previewUrl: await previewUrlFrom(canvas),
    render: async () => (await loadPhoto(file)).canvas,
  };
}

async function photoPages(files: readonly File[], startIndex: number, onProgress?: LoadProgress): Promise<DocPage[]> {
  const pages: DocPage[] = [];
  try {
    for (const [i, file] of files.entries()) {
      pages.push(await photoPage(file, startIndex + i));
      onProgress?.(i + 1, files.length);
    }
  } catch (err) {
    for (const p of pages) URL.revokeObjectURL(p.previewUrl);
    throw err;
  }
  return pages;
}

function photosDocument(pages: DocPage[], files: File[]): LoadedDocument {
  return {
    kind: "photos",
    name: UPLOAD.photosName(files.length),
    pages,
    files,
    dispose: () => {
      for (const p of pages) URL.revokeObjectURL(p.previewUrl);
    },
  };
}

/** 새로 올린 파일들 → 문서. PDF 하나 또는 사진 여러 장. 못 열면 FileProblemError. */
export async function loadDocument(files: readonly File[], onProgress?: LoadProgress): Promise<LoadedDocument> {
  if (files.length === 0) throw new FileProblemError("empty");
  const kinds = await Promise.all(files.map(kindOf));
  if (kinds.includes("pdf")) {
    if (files.length > 1) throw new FileProblemError("mixed");
    return loadPdf(files[0], onProgress);
  }
  if (checkPhotoCount(files.length)) throw new FileProblemError("too_many_photos");
  return photosDocument(await photoPages(files, 0, onProgress), [...files]);
}

/**
 * 같은 파일을 읽은 문서(쪽 index = orig)에 저장해 둔 화면 순서를 적용한다 — 새로고침·이어서 하기.
 * 잘못된 순서면 올린 순서 그대로 둔다(page-order.ts applyOrder). 쪽 객체는 그대로 다시 쓰고 index 만 새로 매긴다.
 */
export function withPageOrder(doc: LoadedDocument, order: readonly number[] | null): LoadedDocument {
  if (!order) return doc;
  const pages = applyOrder(doc.pages, order);
  return pages ? { ...doc, pages } : doc;
}

/** 쪽 순서를 바꾼 문서 — 쪽 객체(미리보기·PDF 쪽·사진)는 그대로 쓰고 순서만 다르다. dispose 는 원래 것을 그대로 부른다 */
export function withPages(doc: LoadedDocument, pages: DocPage[]): LoadedDocument {
  return { ...doc, pages };
}

/** 사진 문서에 사진을 더한다. 돌려주는 문서는 앞의 쪽을 그대로 쓰므로 앞 문서를 dispose 하지 않는다. */
export async function appendPhotos(doc: LoadedDocument, files: readonly File[]): Promise<LoadedDocument> {
  if (doc.kind !== "photos") throw new FileProblemError("mixed");
  const kinds = await Promise.all(files.map(kindOf));
  if (kinds.includes("pdf")) throw new FileProblemError("mixed");
  if (checkPhotoCount(doc.files.length + files.length)) throw new FileProblemError("too_many_photos");
  const added = await photoPages(files, doc.pages.length);
  return photosDocument([...doc.pages, ...added], [...doc.files, ...files]);
}
