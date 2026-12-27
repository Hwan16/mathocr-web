// 그림 배경 하얗게(AUTO) — 앱 `src/figure_cleanup.py` whiten_figure_png 와 같은 규칙(D-066: 웹도 앱과 같은 품질).
//  사진으로 찍은 시험지의 누런·회색 배경이 한글 파일에 그대로 들어가지 않게, 그림 한 장마다
//  ① 지역 종이 밝기(저주파 배경)를 추정하고 ② 그 위치의 배경만 흰색으로 끌어올린다.
//  검은 선·글자·의도된 회색 음영(빗금)은 살린다. 문제·해설 크롭(OCR 입력)에는 쓰지 않는다 — 그림 영역 전용.
//
// 앱은 Pillow 로 한다. 같은 결과가 나오도록 쓰이는 Pillow 12.2 함수의 숫자 규칙을 그대로 옮겼다:
//   · L 변환(ITU-R 601 고정소수점) · 히스토그램 백분위
//   · Image.resize(BILINEAR) — Resample.c(축소 때 필터 폭을 늘리는 방식, 22비트 고정소수점, 가로 → 세로)
//   · MaxFilter(k) — 가장자리를 복제해 늘린 뒤 k×k 최댓값
//   · GaussianBlur(σ) — BoxBlur.c(상자 흐림 3번, 분수 반지름, 24비트 고정소수점)
//   · ImageMath — float32 연산과 F→L 변환
// 순수 계산부(whitenPixels)는 DOM 이 없어 Node 시험에서 앱 결과와 대조한다(`whiten.test.ts`).
// 브라우저 입출력(PNG 읽기·쓰기)은 맨 아래 어댑터. 어떤 문제가 생겨도 원본 바이트를 그대로 돌려준다 — 변환이 깨지지 않게.

import { pyRound } from "./py-math.ts";
import { MAX_CANVAS_AREA, MAX_CANVAS_SIDE, canvasToBlob, context2d, createCanvas, fillWhite, releaseCanvas } from "./canvas.ts";

// ------------------------------------------------------------ 튜닝 값(앱 figure_cleanup.py 와 같게 — 바꾸면 앱과 어긋난다)

/** 배경 추정용 다운스케일 목표 변(px). */
export const BG_SCALE = 256;
/** 어두운 획을 지우는 최댓값 필터 커널(홀수). */
export const BG_MAXFILTER = 21;
/** 배경 평활화 반경(σ). */
export const BG_BLUR = 10;
/** 지역 종이 밝기의 이 비율 이상이면 흰색으로. */
export const WHITE_RATIO = 0.9;
/** 배경 추정 하한(어두운 이웃에서 잉크 보호). */
export const BG_FLOOR_RATIO = 0.6;
/** 가우시안 흐림이 상자 흐림을 몇 번 겹치는가(Pillow 기본). */
const BLUR_PASSES = 3;

/**
 * 이보다 한 변이 짧은 그림은 그림이 아니라 잘못 잡힌 칸(박스가 1px 로 눌린 경우 등)이다 — 손대지 않는다.
 * (앱은 그런 것도 처리하지만 결과가 의미 없다. 앱과 달라지는 유일한 지점.)
 */
export const MIN_WHITEN_SIDE = 8;

/** 한 장의 처리 상한(화소). 캔버스 한도와 같다 — 넘으면 메모리·시간 때문에 원본을 쓴다. */
export const MAX_WHITEN_PIXELS = MAX_CANVAS_AREA;

const f32 = Math.fround;

// ------------------------------------------------------------ 기본 부품

/** Pillow `convert("L")` — (R·19595 + G·38470 + B·7471 + 0x8000) >> 16. rgba 는 RGBA 4바이트씩. */
export function rgbaToGray(rgba: ArrayLike<number>, n: number): Uint8Array {
  const g = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    g[i] = (rgba[p] * 19595 + rgba[p + 1] * 38470 + rgba[p + 2] * 7471 + 0x8000) >> 16;
  }
  return g;
}

/** 앱 `_percentile` — 256칸 히스토그램에서 백분위 밝기값. */
export function percentile(hist: ArrayLike<number>, pct: number): number {
  let total = 0;
  for (let i = 0; i < hist.length; i++) total += hist[i];
  if (total <= 0) return 0;
  const target = (total * pct) / 100.0;
  let cum = 0;
  for (let v = 0; v < hist.length; v++) {
    cum += hist[v];
    if (cum >= target) return v;
  }
  return 255;
}

// ---- Image.resize(BILINEAR), 8비트 1채널 — Pillow Resample.c

const PRECISION_BITS = 22; // 32 - 8 - 2

interface ResampleCoeffs {
  ksize: number;
  bounds: Int32Array; // [xmin, 개수] 쌍
  kk: Int32Array; // 고정소수점 계수 (출력 칸 × ksize)
}

function bilinearFilter(x: number): number {
  if (x < 0) x = -x;
  return x < 1 ? 1 - x : 0;
}

function precomputeCoeffs(inSize: number, outSize: number): ResampleCoeffs {
  const scale = inSize / outSize;
  const filterscale = Math.max(scale, 1);
  const support = 1.0 * filterscale; // 쌍선형 폭 1.0
  const ksize = Math.ceil(support) * 2 + 1;
  const bounds = new Int32Array(outSize * 2);
  const kk = new Int32Array(outSize * ksize);
  const w = new Float64Array(ksize);
  for (let xx = 0; xx < outSize; xx++) {
    const center = (xx + 0.5) * scale;
    const ss = 1.0 / filterscale;
    let xmin = Math.trunc(center - support + 0.5);
    if (xmin < 0) xmin = 0;
    let xmax = Math.trunc(center + support + 0.5);
    if (xmax > inSize) xmax = inSize;
    xmax -= xmin;
    let ww = 0;
    for (let x = 0; x < xmax; x++) {
      const v = bilinearFilter((x + xmin - center + 0.5) * ss);
      w[x] = v;
      ww += v;
    }
    for (let x = 0; x < ksize; x++) {
      let c = x < xmax ? w[x] : 0;
      if (x < xmax && ww !== 0) c /= ww;
      // normalize_coeffs_8bpc — 0 쪽으로 자르는 (int) 변환
      kk[xx * ksize + x] = Math.trunc(c < 0 ? -0.5 + c * (1 << PRECISION_BITS) : 0.5 + c * (1 << PRECISION_BITS));
    }
    bounds[xx * 2] = xmin;
    bounds[xx * 2 + 1] = xmax;
  }
  return { ksize, bounds, kk };
}

/** Pillow `L 이미지.resize((dw, dh), Image.BILINEAR)` 과 같은 8비트 결과. */
export function resizeBilinearGray(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  const needH = dw !== sw;
  const needV = dh !== sh;
  if (!needH && !needV) return src.slice();
  const hc = precomputeCoeffs(sw, dw);
  const vc = precomputeCoeffs(sh, dh);
  const yFirst = vc.bounds[0]; // 세로 패스가 쓰는 첫 행
  const yLast = vc.bounds[(dh - 1) * 2] + vc.bounds[(dh - 1) * 2 + 1];

  let cur = src;
  let curW = sw;
  let vOffset = 0; // 세로 패스에서 cur 의 첫 행이 원본 몇 번째 행인가
  if (needH) {
    const rows = yLast - yFirst;
    const tmp = new Uint8Array(dw * rows);
    for (let yy = 0; yy < rows; yy++) {
      const rowBase = (yy + yFirst) * sw;
      for (let xx = 0; xx < dw; xx++) {
        const xmin = hc.bounds[xx * 2];
        const xmax = hc.bounds[xx * 2 + 1];
        const kBase = xx * hc.ksize;
        let ss = 1 << (PRECISION_BITS - 1);
        for (let x = 0; x < xmax; x++) ss += src[rowBase + x + xmin] * hc.kk[kBase + x];
        const q = ss >> PRECISION_BITS;
        tmp[yy * dw + xx] = q < 0 ? 0 : q > 255 ? 255 : q;
      }
    }
    cur = tmp;
    curW = dw;
    vOffset = yFirst;
  }
  if (!needV) return cur;

  const out = new Uint8Array(curW * dh);
  for (let yy = 0; yy < dh; yy++) {
    const ymin = vc.bounds[yy * 2] - vOffset;
    const ymax = vc.bounds[yy * 2 + 1];
    const kBase = yy * vc.ksize;
    for (let xx = 0; xx < curW; xx++) {
      let ss = 1 << (PRECISION_BITS - 1);
      for (let y = 0; y < ymax; y++) ss += cur[(y + ymin) * curW + xx] * vc.kk[kBase + y];
      const q = ss >> PRECISION_BITS;
      out[yy * curW + xx] = q < 0 ? 0 : q > 255 ? 255 : q;
    }
  }
  return out;
}

// ---- MaxFilter(k) — Pillow ImageFilter.RankFilter: 가장자리를 복제해 늘린 뒤 k×k 최댓값

/** 가장자리 복제 + 최댓값 = 창을 그림 안으로 잘라 낸 최댓값. 가로·세로로 나눠 계산한다. */
export function maxFilterGray(src: Uint8Array, w: number, h: number, k: number): Uint8Array {
  const r = k >> 1;
  const tmp = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const base = y * w;
    for (let x = 0; x < w; x++) {
      let m = 0;
      const lo = x - r < 0 ? 0 : x - r;
      const hi = x + r > w - 1 ? w - 1 : x + r;
      for (let i = lo; i <= hi; i++) if (src[base + i] > m) m = src[base + i];
      tmp[base + x] = m;
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let m = 0;
      const lo = y - r < 0 ? 0 : y - r;
      const hi = y + r > h - 1 ? h - 1 : y + r;
      for (let i = lo; i <= hi; i++) if (tmp[i * w + x] > m) m = tmp[i * w + x];
      out[y * w + x] = m;
    }
  }
  return out;
}

// ---- GaussianBlur(σ) — Pillow BoxBlur.c: 분수 반지름 상자 흐림 3번(가로) → 뒤집어 3번(세로)

/** BoxBlur.c `_gaussian_blur_radius` — float32 로 계산(C 의 float 변수). */
export function gaussianBoxRadius(sigma: number, passes: number): number {
  const sigma2 = f32(f32(sigma * sigma) / passes);
  const L = f32(Math.sqrt(12.0 * sigma2 + 1.0));
  const l = f32(Math.floor((L - 1.0) / 2.0));
  let a = f32(f32(f32(2 * l + 1)) * f32(f32(l * f32(l + 1)) - f32(3 * sigma2)));
  a = f32(a / f32(6 * f32(sigma2 - f32(f32(l + 1) * f32(l + 1)))));
  return f32(l + a);
}

/** ImagingLineBoxBlur8 + ImagingHorizontalBoxBlur: 한 줄씩 가장자리 복제 상자 흐림. 제자리가 아니라 새 배열. */
function horizontalBoxBlur(src: Uint8Array, w: number, h: number, floatRadius: number): Uint8Array {
  const radius = Math.trunc(floatRadius);
  const ww = Math.trunc(f32(16777216 / f32(f32(floatRadius * 2) + 1))); // (UINT32)(1<<24) / float
  const fw = Math.floor((16777216 - (radius * 2 + 1) * ww) / 2);
  const edgeA = Math.min(radius + 1, w);
  const edgeB = Math.max(w - radius - 1, 0);
  const lastx = w - 1;
  const out = new Uint8Array(w * h);
  const save = (base: number, x: number, bulk: number) => {
    out[base + x] = Math.floor((bulk + 8388608) / 16777216);
  };
  for (let y = 0; y < h; y++) {
    const b = y * w;
    const at = (i: number) => src[b + i];
    let acc = at(0) * (radius + 1);
    for (let x = 0; x < edgeA - 1; x++) acc += at(x);
    acc += at(lastx) * (radius - edgeA + 1);
    if (edgeA <= edgeB) {
      for (let x = 0; x < edgeA; x++) {
        acc += at(x + radius) - at(0);
        save(b, x, acc * ww + (at(0) + at(x + radius + 1)) * fw);
      }
      for (let x = edgeA; x < edgeB; x++) {
        acc += at(x + radius) - at(x - radius - 1);
        save(b, x, acc * ww + (at(x - radius - 1) + at(x + radius + 1)) * fw);
      }
      for (let x = edgeB; x <= lastx; x++) {
        acc += at(lastx) - at(x - radius - 1);
        save(b, x, acc * ww + (at(x - radius - 1) + at(lastx)) * fw);
      }
    } else {
      for (let x = 0; x < edgeB; x++) {
        acc += at(x + radius) - at(0);
        save(b, x, acc * ww + (at(0) + at(x + radius + 1)) * fw);
      }
      for (let x = edgeB; x < edgeA; x++) {
        acc += at(lastx) - at(0);
        save(b, x, acc * ww + (at(0) + at(lastx)) * fw);
      }
      for (let x = edgeA; x <= lastx; x++) {
        acc += at(lastx) - at(x - radius - 1);
        save(b, x, acc * ww + (at(x - radius - 1) + at(lastx)) * fw);
      }
    }
  }
  return out;
}

function transpose(src: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[x * h + y] = src[y * w + x];
  return out;
}

/** Pillow `ImageFilter.GaussianBlur(sigma)` 과 같은 8비트 결과(L 이미지). */
export function gaussianBlurGray(src: Uint8Array, w: number, h: number, sigma: number): Uint8Array {
  const radius = gaussianBoxRadius(sigma, BLUR_PASSES);
  let cur = src;
  for (let i = 0; i < BLUR_PASSES; i++) cur = horizontalBoxBlur(cur, w, h, radius);
  let t = transpose(cur, w, h);
  for (let i = 0; i < BLUR_PASSES; i++) t = horizontalBoxBlur(t, h, w, radius);
  return transpose(t, h, w);
}

// ------------------------------------------------------------ 배경 추정과 하얗게 만들기

/** 앱 `_estimate_background` — 다운스케일 → 최댓값 필터(어두운 획 제거) → 흐림 → 원래 크기로. */
export function estimateBackground(gray: Uint8Array, w: number, h: number): Uint8Array {
  const longest = Math.max(w, h);
  let small = gray;
  let sw = w;
  let sh = h;
  if (longest > BG_SCALE) {
    const scale = BG_SCALE / longest;
    sw = Math.max(1, pyRound(w * scale));
    sh = Math.max(1, pyRound(h * scale));
    small = resizeBilinearGray(gray, w, h, sw, sh);
  }
  // 최댓값 필터 커널은 홀수 & 이미지보다 작아야 한다
  let k = BG_MAXFILTER;
  const minSide = Math.min(sw, sh);
  if (minSide < k + 2) k = Math.max(3, Math.floor(minSide / 2) * 2 - 1);
  small = maxFilterGray(small, sw, sh, k);
  small = gaussianBlurGray(small, sw, sh, BG_BLUR);
  if (sw !== w || sh !== h) return resizeBilinearGray(small, sw, sh, w, h);
  return small;
}

/**
 * 밝기 이득표 gain[L][bg] — 앱의 ImageMath 식을 float32 로 그대로:
 *   white_from = max(bg·0.9, floor)
 *   gain = min(max((L − black)/max(white_from − black, 1), 0), 1) · 255 / max(L, 1)
 * L(0~255)과 bg(0~255) 두 값에만 달려 있어 65,536칸 표로 미리 계산해 두면 화소마다 한 번 찾기만 하면 된다.
 */
function gainTable(black: number, floor: number): Float32Array {
  const black32 = f32(black);
  const floor32 = f32(floor);
  const ratio32 = f32(WHITE_RATIO);
  const lut = new Float32Array(65536);
  for (let bg = 0; bg < 256; bg++) {
    const bgScaled = f32(bg * ratio32);
    const whiteFrom = bgScaled > floor32 ? bgScaled : floor32;
    const span = f32(whiteFrom - black32);
    const denom = span > 1 ? span : 1;
    for (let L = 0; L < 256; L++) {
      let t = f32(f32(L - black32) / denom);
      if (t < 0) t = 0;
      if (t > 1) t = 1;
      const num = f32(t * 255);
      const den = L > 1 ? L : 1;
      lut[(L << 8) | bg] = f32(num / den);
    }
  }
  return lut;
}

/**
 * RGBA 화소(알파는 이미 흰 종이 위에 올려 불투명하다고 본다) → 배경을 하얗게 정리한 RGBA(알파 255).
 * 앱 `whiten_figure_png` 의 계산부. 기본은 순수 함수(입력을 바꾸지 않고 새 배열을 돌려줌).
 * dest 에 rgba 와 같은 배열을 주면 제자리로 쓴다 — 화소마다 읽은 뒤에 쓰므로 안전하고, 큰 그림의 복사본 하나를 아낀다.
 */
export function whitenPixels(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  dest?: Uint8ClampedArray,
): Uint8ClampedArray {
  const n = width * height;
  const gray = rgbaToGray(rgba, n);
  const hist = new Array<number>(256).fill(0);
  for (let i = 0; i < n; i++) hist[gray[i]]++;
  const paper = percentile(hist, 75); // 종이(배경) 밝기
  // 최암부. 내용이 거의 없는 성긴 그림(흰 바탕+선 몇 개)에서는 1퍼센타일이 종이 밝기에 붙어 대비 폭이 사라지므로
  // paper 의 절반 이하로 하한을 건다.
  const black = Math.min(percentile(hist, 1), 0.5 * paper);
  const floor = BG_FLOOR_RATIO * paper;

  const bg = estimateBackground(gray, width, height);
  const lut = gainTable(black, floor);
  const out = dest ?? new Uint8ClampedArray(n * 4);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const g = lut[(gray[i] << 8) | bg[i]];
    // 색 보존: 세 채널에 같은 이득. ImageMath convert(min(c·g, 255), 'L') — float32 곱, 255 로 막고, 소수는 버린다
    for (let c = 0; c < 3; c++) {
      const v = f32(rgba[p + c] * g);
      out[p + c] = v >= 255 ? 255 : v <= 0 ? 0 : Math.trunc(v);
    }
    out[p + 3] = 255;
  }
  return out;
}

// ------------------------------------------------------------ PNG 입출력(브라우저 전용) — 실패하면 원본

export interface PixelImage {
  width: number;
  height: number;
  /** RGBA 4바이트씩, 알파 255(투명은 흰 종이 위에 올린 뒤). */
  data: Uint8ClampedArray;
}

/** PNG 읽기·쓰기 — 브라우저 기본 구현 아래. Node 시험은 가짜를 끼워 넣는다. */
export interface ImageIo {
  decode(png: Uint8Array): Promise<PixelImage>;
  encode(image: PixelImage): Promise<Uint8Array>;
}

/** PNG 머리(IHDR)에서 크기만 읽는다 — 그림 전체를 풀기 전에 너무 작거나 큰 그림을 걸러 낸다. 깨졌으면 null. */
export function readPngSize(b: Uint8Array): { width: number; height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 24) return null;
  for (let i = 0; i < 8; i++) if (b[i] !== sig[i]) return null;
  // 첫 덩어리는 IHDR(길이 13)
  if (b[8] !== 0 || b[9] !== 0 || b[10] !== 0 || b[11] !== 13) return null;
  if (b[12] !== 0x49 || b[13] !== 0x48 || b[14] !== 0x44 || b[15] !== 0x52) return null;
  const u32 = (o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const width = u32(16);
  const height = u32(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

async function decodeWithImageElement(png: Uint8Array): Promise<PixelImage> {
  const url = URL.createObjectURL(new Blob([png as BlobPart], { type: "image/png" }));
  let img: HTMLImageElement;
  try {
    img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
  } finally {
    URL.revokeObjectURL(url);
  }
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  if (!(width > 0 && height > 0)) throw new Error("그림 크기 0");
  const canvas = createCanvas(width, height);
  try {
    const ctx = context2d(canvas, { willReadFrequently: true });
    fillWhite(ctx, width, height); // 투명한 곳은 흰 종이
    ctx.drawImage(img, 0, 0);
    return { width, height, data: ctx.getImageData(0, 0, width, height).data };
  } finally {
    releaseCanvas(canvas);
  }
}

async function encodeWithCanvas(image: PixelImage): Promise<Uint8Array> {
  const canvas = createCanvas(image.width, image.height);
  try {
    const ctx = context2d(canvas);
    ctx.putImageData(new ImageData(image.data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), 0, 0);
    const blob = await canvasToBlob(canvas, "image/png");
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    releaseCanvas(canvas);
  }
}

export const browserImageIo: ImageIo = { decode: decodeWithImageElement, encode: encodeWithCanvas };

/**
 * 그림 PNG 바이트 → 배경을 하얗게 정리한 PNG 바이트. 앱 `whiten_figure_png` 와 같다.
 * 실패하면(깨진 PNG·빈 파일·너무 작거나 큰 그림·캔버스를 못 만드는 환경·메모리 부족) 원본 바이트를 그대로 돌려주고
 * 예외를 밖으로 던지지 않는다 — 그림 한 장 때문에 변환이 멈추면 안 된다.
 */
export async function whitenFigurePng(png: Uint8Array, io: ImageIo = browserImageIo): Promise<Uint8Array> {
  try {
    const size = readPngSize(png);
    if (!size) return png;
    if (Math.min(size.width, size.height) < MIN_WHITEN_SIDE) return png;
    if (size.width * size.height > MAX_WHITEN_PIXELS) return png;
    // 화소 수는 한도 안이어도 한 변이 캔버스 한계를 넘는 길쭉한 그림은 캔버스를 못 만든다 — 풀기 전에 원본(12-15 2차 F6)
    if (Math.max(size.width, size.height) > MAX_CANVAS_SIDE) return png;
    const image = await io.decode(png);
    if (image.width !== size.width || image.height !== size.height) return png;
    // 읽어 온 화소는 우리 것이라 제자리로 쓴다(큰 그림의 메모리 복사본 하나 절약)
    const out = whitenPixels(image.data, image.width, image.height, image.data);
    return await io.encode({ width: image.width, height: image.height, data: out });
  } catch {
    return png;
  }
}
