// 그림 파일의 형식·픽셀 크기·해상도(dpi) 읽기 — 앱이 쓰는 Pillow(PIL.Image.open → .size·.info["dpi"])와 같게.
//
// 앱 HwpxWriter는 그림 크기를 정하지 않은 그림을 '픽셀 ÷ dpi'로 mm를 구해 단 너비에 맞춘다(hwp_layout
// _fit_image_to_column). dpi가 파일에 없으면 300. 그래서 dpi를 Pillow와 똑같이 읽어야 같은 문서가 된다.
//   - PNG: 첫 IDAT 앞의 pHYs(단위가 미터일 때) → 픽셀/m × 0.0254
//   - JPEG: JFIF(단위 1=인치 그대로, 2=cm × 2.54). 없으면 EXIF(ResolutionUnit·XResolution), EXIF가 깨졌거나
//     값이 빠졌으면 72
//   - BMP: 픽셀/m ÷ 39.3701 (정보 헤더 40바이트 이상)
//   - GIF: 해상도 없음
// 앱은 파일 이름의 확장자로 형식을 정하지만, 서버는 받은 바이트의 머리(매직 넘버)로 정한다.

export type ImageExt = "png" | "jpg" | "gif" | "bmp";

/** dpi가 분수(EXIF XResolution)일 때 앱(Python)은 분수 그대로 나눈다 — 끝자리까지 같게 분자·분모로 들고 있는다 */
export type Dpi = number | { num: number; den: number };

export interface ImageInfo {
  ext: ImageExt;
  width: number;
  height: number;
  /** 가로 해상도. 파일에 없으면 null(앱 기본 300) */
  dpiX: Dpi | null;
}

export class UnsupportedImageError extends Error {}

const u16be = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const u32be = (b: Uint8Array, o: number) => ((b[o] << 24) >>> 0) + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]);
const u16le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32le = (b: Uint8Array, o: number) => ((b[o + 3] << 24) >>> 0) + ((b[o + 2] << 16) | (b[o + 1] << 8) | b[o]);
const s32le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));

function need(b: Uint8Array, end: number) {
  if (end > b.length) throw new UnsupportedImageError("그림 파일이 잘렸습니다");
}

function readPng(b: Uint8Array): ImageInfo {
  need(b, 33);
  if (ascii(b, 12, 4) !== "IHDR") throw new UnsupportedImageError("PNG 머리(IHDR)가 없습니다");
  const width = u32be(b, 16);
  const height = u32be(b, 20);
  let dpiX: Dpi | null = null;
  let o = 8;
  while (o + 8 <= b.length) {
    const len = u32be(b, o);
    const type = ascii(b, o + 4, 4);
    if (type === "IDAT" || type === "IEND") break;
    if (type === "pHYs" && len >= 9) {
      need(b, o + 8 + 9);
      const px = u32be(b, o + 8);
      const unit = b[o + 16];
      if (unit === 1) dpiX = px * 0.0254;
    }
    o += 12 + len;
  }
  return { ext: "png", width, height, dpiX };
}

/** EXIF(TIFF) 0번 IFD에서 태그 하나. 없으면 undefined. 값이 분수면 {num, den} */
function exifTag(tiff: Uint8Array, tag: number): number | { num: number; den: number } | undefined {
  if (tiff.length < 8) throw new Error("EXIF가 잘렸습니다");
  const order = ascii(tiff, 0, 2);
  if (order !== "II" && order !== "MM") throw new Error("EXIF 머리가 이상합니다");
  const le = order === "II";
  const r16 = (o: number) => {
    if (o + 2 > tiff.length) throw new Error("EXIF가 잘렸습니다");
    return le ? u16le(tiff, o) : u16be(tiff, o);
  };
  const r32 = (o: number) => {
    if (o + 4 > tiff.length) throw new Error("EXIF가 잘렸습니다");
    return le ? u32le(tiff, o) : u32be(tiff, o);
  };
  const ifd = r32(4);
  const n = r16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (r16(e) !== tag) continue;
    const type = r16(e + 2);
    const count = r32(e + 4);
    if (count !== 1) throw new Error("EXIF 값 개수가 1이 아닙니다");
    if (type === 3) return r16(e + 8); // SHORT
    if (type === 4) return r32(e + 8); // LONG
    if (type === 5 || type === 10) {
      const at = r32(e + 8);
      let num = r32(at);
      let den = r32(at + 4);
      if (type === 10) {
        num = num | 0;
        den = den | 0;
      }
      return { num, den };
    }
    throw new Error("EXIF 값 형식을 읽지 못했습니다");
  }
  return undefined;
}

function readJpeg(b: Uint8Array): ImageInfo {
  let width = 0;
  let height = 0;
  let dpiX: Dpi | null = null;
  let exif: Uint8Array | null = null;
  let o = 2;
  let sawSof = false;
  while (o < b.length) {
    if (b[o] !== 0xff) {
      o += 1; // 0xFF가 아닌 군더더기는 건너뛴다(Pillow와 같음)
      continue;
    }
    const marker = b[o + 1];
    if (marker === 0xff || marker === 0x00) {
      o += 1;
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      o += 2; // 길이 없는 표지
      continue;
    }
    need(b, o + 4);
    const len = u16be(b, o + 2);
    const seg = b.subarray(o + 4, o + 2 + len);
    need(b, o + 2 + len);
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      height = u16be(seg, 1);
      width = u16be(seg, 3);
      sawSof = true;
    } else if (marker === 0xe0 && ascii(seg, 0, 4) === "JFIF" && seg.length >= 12) {
      const unit = seg[7];
      const dx = u16be(seg, 8);
      if (unit === 1) dpiX = dx;
      else if (unit === 2) dpiX = dx * 2.54;
    } else if (marker === 0xe1 && seg.length >= 6 && ascii(seg, 0, 6) === "Exif\0\0") {
      if (exif === null) exif = seg.slice(6);
      else {
        const joined: Uint8Array = new Uint8Array(exif.length + seg.length - 6);
        joined.set(exif);
        joined.set(seg.subarray(6), exif.length);
        exif = joined;
      }
    } else if (marker === 0xda) {
      break; // 스캔 시작 — Pillow도 여기서 머리 읽기를 멈춘다
    }
    o += 2 + len;
  }
  if (!sawSof) throw new UnsupportedImageError("JPEG 크기(SOF)를 찾지 못했습니다");
  if (dpiX === null && exif !== null) {
    // Pillow JpegImageFile._read_dpi_from_exif — 단위나 해상도가 없거나 깨졌으면 72
    try {
      const unit = exifTag(exif, 0x0128);
      const xres = exifTag(exif, 0x011a);
      if (unit === undefined || xres === undefined) throw new Error("dpi 없음");
      let dpi: Dpi;
      if (typeof xres === "number") dpi = xres;
      else {
        if (xres.den === 0) throw new Error("dpi 분모 0"); // Pillow: 분모 0 = nan → 72
        dpi = { num: xres.num, den: xres.den };
      }
      if (unit === 3) dpi = (typeof dpi === "number" ? dpi : dpi.num / dpi.den) * 2.54;
      dpiX = dpi;
    } catch {
      dpiX = 72;
    }
  }
  return { ext: "jpg", width, height, dpiX };
}

function readGif(b: Uint8Array): ImageInfo {
  need(b, 10);
  return { ext: "gif", width: u16le(b, 6), height: u16le(b, 8), dpiX: null };
}

function readBmp(b: Uint8Array): ImageInfo {
  need(b, 18);
  const headerSize = u32le(b, 14);
  if (headerSize === 12) {
    need(b, 26);
    return { ext: "bmp", width: u16le(b, 18), height: u16le(b, 20), dpiX: null };
  }
  need(b, 14 + 28);
  const width = s32le(b, 18);
  const height = Math.abs(s32le(b, 22));
  const ppm = u32le(b, 14 + 24);
  return { ext: "bmp", width, height, dpiX: ppm / 39.3701 };
}

/** 그림 바이트 → 형식·크기·해상도. PNG·JPEG·GIF·BMP가 아니면 UnsupportedImageError. */
export function readImageInfo(data: Uint8Array): ImageInfo {
  if (data.length >= 8 && data[0] === 0x89 && ascii(data, 1, 3) === "PNG") return readPng(data);
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return readJpeg(data);
  if (data.length >= 6 && (ascii(data, 0, 6) === "GIF87a" || ascii(data, 0, 6) === "GIF89a")) return readGif(data);
  if (data.length >= 2 && ascii(data, 0, 2) === "BM") return readBmp(data);
  // 앱은 그 밖의 형식(WebP·TIFF 등)을 PNG로 바꿔 넣는다. 서버는 그림 변환 도구를 두지 않으므로 받지 않는다
  // (웹 화면은 캔버스에서 PNG로 잘라 보낸다).
  throw new UnsupportedImageError("PNG·JPEG·GIF·BMP 그림만 넣을 수 있습니다");
}

/** 픽셀 ÷ dpi (Python `px / dpi` — dpi가 분수면 분수 그대로 나눈 값) */
export function pxPerDpi(px: number, dpi: Dpi): number {
  if (typeof dpi === "number") {
    if (dpi === 0) throw new Error("그림 해상도가 0입니다");
    return px / dpi;
  }
  if (dpi.num === 0) throw new Error("그림 해상도가 0입니다");
  return (px * dpi.den) / dpi.num;
}
