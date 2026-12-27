// 시험 전용 PNG 읽기·쓰기(Node) — 브라우저에는 캔버스가 있어 쓰지 않는다.
// 8비트 비인터레이스 PNG(회색·RGB·회색+알파·RGBA)만 푼다. 압축은 fflate(zlib).

import { unzlibSync, zlibSync } from "fflate";

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** 화소(RGB 3채널 또는 RGBA 4채널, 인터리브)를 PNG 로. */
export function encodePng(
  pixels: ArrayLike<number>,
  width: number,
  height: number,
  channels: 3 | 4 = 3,
): Uint8Array {
  const stride = width * channels;
  const raw = new Uint8Array((stride + 1) * height); // 줄마다 필터 바이트 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < stride; x++) raw[y * (stride + 1) + 1 + x] = pixels[y * stride + x];
  }
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr[8] = 8; // 비트 깊이
  ihdr[9] = channels === 4 ? 6 : 2; // 색 종류
  const parts = [new Uint8Array(SIGNATURE), chunk("IHDR", ihdr), chunk("IDAT", zlibSync(raw, { level: 6 })), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export interface DecodedPng {
  width: number;
  height: number;
  channels: number;
  data: Uint8Array;
}

/** PNG → 화소. 깨졌거나 지원하지 않는 형식이면 예외. */
export function decodePng(png: Uint8Array): DecodedPng {
  for (let i = 0; i < 8; i++) if (png[i] !== SIGNATURE[i]) throw new Error("PNG 서명이 아님");
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Uint8Array[] = [];
  while (pos + 12 <= png.length) {
    const len = view.getUint32(pos);
    const type = String.fromCharCode(png[pos + 4], png[pos + 5], png[pos + 6], png[pos + 7]);
    const body = png.subarray(pos + 8, pos + 8 + len);
    if (body.length !== len) throw new Error("PNG 덩어리가 잘림");
    if (type === "IHDR") {
      width = view.getUint32(pos + 8);
      height = view.getUint32(pos + 12);
      const depth = png[pos + 16];
      const color = png[pos + 17];
      const interlace = png[pos + 20];
      if (depth !== 8 || interlace !== 0) throw new Error("지원하지 않는 PNG");
      channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[color];
      if (!channels) throw new Error("지원하지 않는 PNG 색 종류");
    } else if (type === "IDAT") {
      idat.push(body);
    } else if (type === "IEND") {
      break;
    }
    pos += 12 + len;
  }
  if (!width || !height || idat.length === 0) throw new Error("PNG 자료 없음");
  const joined = new Uint8Array(idat.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of idat) {
    joined.set(p, o);
    o += p.length;
  }
  const raw = unzlibSync(joined);
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) throw new Error("PNG 자료가 모자람");
  const data = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? data[dst + x - channels] : 0;
      const b = y > 0 ? data[dst - stride + x] : 0;
      const c = x >= channels && y > 0 ? data[dst - stride + x - channels] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`알 수 없는 PNG 필터 ${filter}`);
      data[dst + x] = (raw[src + x] + add) & 0xff;
    }
  }
  return { width, height, channels, data };
}

/** 디코드한 PNG 를 RGBA 로(알파 없으면 255, 투명은 흰 종이 위에 올림 — 브라우저 어댑터와 같은 약속). */
export function toRgbaOnWhite(img: DecodedPng): Uint8ClampedArray {
  const n = img.width * img.height;
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const p = i * img.channels;
    let r: number, g: number, b: number, a = 255;
    if (img.channels === 1 || img.channels === 2) {
      r = g = b = img.data[p];
      if (img.channels === 2) a = img.data[p + 1];
    } else {
      r = img.data[p];
      g = img.data[p + 1];
      b = img.data[p + 2];
      if (img.channels === 4) a = img.data[p + 3];
    }
    out[i * 4] = Math.round((r * a + 255 * (255 - a)) / 255);
    out[i * 4 + 1] = Math.round((g * a + 255 * (255 - a)) / 255);
    out[i * 4 + 2] = Math.round((b * a + 255 * (255 - a)) / 255);
    out[i * 4 + 3] = 255;
  }
  return out;
}
