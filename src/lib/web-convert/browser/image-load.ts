// 사진(JPEG·PNG, 아이폰 HEIC 가 JPEG 로 바뀌어 오는 경우 포함) 읽기 — 앱 `src/image_document.py`
// load_image_file 과 같은 규칙: EXIF 회전 반영 → 투명은 흰 종이 → 긴 변이 1600 넘으면 1600 으로 축소.
// 앱은 이 그림 하나를 화면·자동 인식·자르기에 모두 쓴다(사진은 2배 해상도로 자르지 않음) — 웹도 같게.
// 순수 함수(형식 판별·JPEG 머리 읽기·크기 계산·회전 행렬)는 Node 시험 가능, loadPhoto 만 브라우저 전용.

import { context2d, createCanvas, fillWhite } from "./canvas.ts";

/** 앱 image_document.DEFAULT_MAX_DIMENSION. */
export const PHOTO_MAX_DIMENSION = 1600;

export type ImageKind = "jpeg" | "png" | "gif" | "webp" | "bmp" | "heic" | "pdf" | "unknown";

export class ImageLoadError extends Error {
  code: "unsupported" | "decode" | "empty";
  constructor(code: "unsupported" | "decode" | "empty", message: string) {
    super(message);
    this.name = "ImageLoadError";
    this.code = code;
  }
}

/** 파일 앞 바이트로 형식 판별(확장자·MIME 은 믿지 않음). */
export function sniffImageKind(b: Uint8Array): ImageKind {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length >= 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return "pdf";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "gif";
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return "bmp";
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  if (b.length >= 12 && ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12);
    if (["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1", "avif"].includes(brand)) return "heic";
  }
  return "unknown";
}

/** JPEG 머리에서 원래 크기(회전 전)와 EXIF 방향(1~8, 없으면 1). 깨진 파일이면 null. */
export function readJpegInfo(b: Uint8Array): { width: number; height: number; orientation: number } | null {
  if (sniffImageKind(b) !== "jpeg") return null;
  let orientation = 1;
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) return null;
    const marker = b[p + 1];
    if (marker === 0xff) {
      p++;
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      p += 2;
      continue;
    }
    const len = (b[p + 2] << 8) | b[p + 3];
    if (len < 2 || p + 2 + len > b.length) return null;
    const seg = p + 4;
    if (marker === 0xe1 && orientation === 1) {
      const o = readExifOrientation(b, seg, p + 2 + len);
      if (o) orientation = o;
    }
    // SOF0~SOF15 (C4 DHT·C8 JPG·CC DAC 제외)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (seg + 5 > b.length) return null;
      const height = (b[seg + 1] << 8) | b[seg + 2];
      const width = (b[seg + 3] << 8) | b[seg + 4];
      return width > 0 && height > 0 ? { width, height, orientation } : null;
    }
    if (marker === 0xda) return null; // 크기 전에 영상 자료가 시작됨
    p += 2 + len;
  }
  return null;
}

function readExifOrientation(b: Uint8Array, start: number, end: number): number | null {
  // "Exif\0\0" + TIFF
  if (end - start < 14) return null;
  if (String.fromCharCode(...b.subarray(start, start + 4)) !== "Exif") return null;
  const t = start + 6;
  const le = b[t] === 0x49 && b[t + 1] === 0x49;
  const be = b[t] === 0x4d && b[t + 1] === 0x4d;
  if (!le && !be) return null;
  const u16 = (o: number) => (o + 2 > end ? -1 : le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
  const u32 = (o: number) =>
    o + 4 > end
      ? -1
      : le
        ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
        : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  if (u16(t + 2) !== 42) return null;
  const ifd = t + u32(t + 4);
  const count = u16(ifd);
  if (count < 0) return null;
  for (let i = 0; i < count; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > end) return null;
    if (u16(e) === 0x0112) {
      const v = u16(e + 8);
      return v >= 1 && v <= 8 ? v : null;
    }
  }
  return null;
}

/** EXIF 방향 5~8 은 가로·세로가 바뀐다. */
export function orientedSize(width: number, height: number, orientation: number): { width: number; height: number } {
  return orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height };
}

/**
 * 원래 방향의 그림(w×h)을 EXIF 방향대로 세워 그릴 때 쓸 캔버스 변환(setTransform a,b,c,d,e,f).
 * 브라우저가 이미 돌려 준 경우엔 쓰지 않는다(loadPhoto 참고).
 */
export function orientationMatrix(o: number, w: number, h: number): [number, number, number, number, number, number] {
  switch (o) {
    case 2: return [-1, 0, 0, 1, w, 0];
    case 3: return [-1, 0, 0, -1, w, h];
    case 4: return [1, 0, 0, -1, 0, h];
    case 5: return [0, 1, 1, 0, 0, 0];
    case 6: return [0, 1, -1, 0, h, 0];
    case 7: return [0, -1, -1, 0, h, w];
    case 8: return [0, -1, 1, 0, 0, w];
    default: return [1, 0, 0, 1, 0, 0];
  }
}

/** Pillow thumbnail((max,max)) 크기 규칙 — 앱 load_image_file 이 긴 변 1600 초과일 때만 부른다. */
export function thumbnailSize(width: number, height: number, max: number = PHOTO_MAX_DIMENSION): [number, number] {
  if (Math.max(width, height) <= max) return [width, height];
  let x = max;
  let y = max;
  if (x >= width && y >= height) return [width, height];
  const aspect = width / height;
  // round_aspect: floor·ceil 중 key 가 작은 쪽(같으면 floor), 최소 1
  const roundAspect = (num: number, key: (n: number) => number) => {
    const f = Math.floor(num);
    const c = Math.ceil(num);
    return Math.max(key(c) < key(f) ? c : f, 1);
  };
  if (x / y >= aspect) {
    x = roundAspect(y * aspect, (n) => Math.abs(aspect - n / y));
  } else {
    y = roundAspect(x / aspect, (n) => (n === 0 ? 0 : Math.abs(aspect - x / n)));
  }
  return [x, y];
}

// ------------------------------------------------------------ 브라우저 어댑터

export interface LoadedPhoto {
  /** 쪽 그림 — 화면·자동 인식·자르기 공용(긴 변 ≤ 1600, 흰 바탕, 회전 반영). */
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  /** 회전 반영 후 원본 크기. */
  sourceWidth: number;
  sourceHeight: number;
  orientation: number;
  kind: ImageKind;
}

async function decodeWithImageElement(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } finally {
    // decode() 가 끝나면 그림 자료는 요소가 들고 있다
    URL.revokeObjectURL(url);
  }
}

/**
 * 사진 한 장을 쪽 그림으로 읽는다. 지금 브라우저(크롬 81+·사파리 13.1+·파이어폭스 77+)는 <img>
 * 디코딩 때 EXIF 방향을 스스로 반영한다. 반영하지 않는 옛 브라우저는 가로·세로가 그대로라서
 * (방향 5~8) 직접 돌려 그린다.
 */
export async function loadPhoto(file: Blob): Promise<LoadedPhoto> {
  const head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
  if (head.length === 0) throw new ImageLoadError("empty", "빈 파일");
  const kind = sniffImageKind(head);
  if (kind === "pdf" || kind === "unknown") throw new ImageLoadError("unsupported", `지원하지 않는 형식(${kind})`);
  const info = kind === "jpeg" ? readJpegInfo(head) : null;
  const orientation = info?.orientation ?? 1;

  let img: HTMLImageElement;
  try {
    img = await decodeWithImageElement(file);
  } catch {
    // HEIC 를 못 읽는 브라우저 등
    throw new ImageLoadError(kind === "heic" ? "unsupported" : "decode", `그림을 읽지 못함(${kind})`);
  }
  let srcW = img.naturalWidth;
  let srcH = img.naturalHeight;
  if (!(srcW > 0 && srcH > 0)) throw new ImageLoadError("decode", "그림 크기 0");

  // 브라우저가 방향을 반영하지 않았는지: 방향 5~8 인데 크기가 원래 그대로(정사각형이면 판별 불가 → 반영된 것으로 봄)
  const manual = info !== null && orientation >= 5 && srcW !== srcH && srcW === info.width && srcH === info.height;
  if (manual) ({ width: srcW, height: srcH } = orientedSize(srcW, srcH, orientation));

  const [w, h] = thumbnailSize(srcW, srcH, PHOTO_MAX_DIMENSION);
  const canvas = createCanvas(w, h);
  const ctx = context2d(canvas, { willReadFrequently: true });
  fillWhite(ctx, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  if (manual) {
    // 세운 좌표계(srcW×srcH)를 캔버스(w×h)로 줄인 뒤, 원래 방향 그림을 방향 행렬로 그린다
    ctx.scale(w / srcW, h / srcH);
    const [a, b, c, d, e, f] = orientationMatrix(orientation, img.naturalWidth, img.naturalHeight);
    ctx.transform(a, b, c, d, e, f);
    ctx.drawImage(img, 0, 0);
  } else {
    ctx.drawImage(img, 0, 0, w, h);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return { canvas, width: w, height: h, sourceWidth: srcW, sourceHeight: srcH, orientation, kind };
}
