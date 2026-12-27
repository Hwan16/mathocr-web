// 그림 배경 하얗게(whiten.ts) 시험 — 실행: npm run test:webconvert-browser
// 정답 fixture: `whiten.parity.json` — 웹 repo `scripts/whiten-parity/make_whiten_parity.py` 가 앱 함수
// (`figure_cleanup.whiten_figure_png`)를 직접 실행해 만든 결과. 표본은 전부 공개 모의고사(2026 모평·수능) 그림이다.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { unzlibSync } from "fflate";
import {
  BG_BLUR,
  MAX_WHITEN_PIXELS,
  MIN_WHITEN_SIDE,
  estimateBackground,
  gaussianBlurGray,
  gaussianBoxRadius,
  maxFilterGray,
  percentile,
  readPngSize,
  resizeBilinearGray,
  rgbaToGray,
  whitenFigurePng,
  whitenPixels,
  type ImageIo,
  type PixelImage,
} from "./whiten.ts";
import { MAX_CANVAS_SIDE } from "./canvas.ts";
import { prepareProblems, type PageSource } from "./prepare-problems.ts";
import { decodePng, encodePng, toRgbaOnWhite } from "./test-support/png-codec.ts";
import type { PageBoxes } from "../selection.ts";

// ------------------------------------------------------------ fixture 읽기

interface Case {
  id: string;
  kind: "pdf" | "photo" | "edge" | "extra";
  note: string;
  width: number;
  height: number;
  input: string;
  expected: string;
}
interface Stage {
  width: number;
  height: number;
  gray: string;
  bg: string;
}

const fx = JSON.parse(readFileSync(fileURLToPath(new URL("./whiten.parity.json", import.meta.url)), "utf-8")) as {
  meta: { pillow: string };
  cases: Case[];
  stages: Stage[];
};

/** 가로 차분(PNG Sub 필터) 되돌리기 — 줄마다 누적합(mod 256). */
function unSub(buf: Uint8Array, offset: number, w: number, h: number): void {
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = 0; x < w; x++) {
      acc = (acc + buf[offset + y * w + x]) & 255;
      buf[offset + y * w + x] = acc;
    }
  }
}

function unpackGray(b64: string, w: number, h: number): Uint8Array {
  const buf = unzlibSync(new Uint8Array(Buffer.from(b64, "base64")));
  assert.equal(buf.length, w * h);
  unSub(buf, 0, w, h);
  return buf;
}

/** 초록 · (빨강−초록) · (파랑−초록) 평면 → RGBA(알파 255). 생성기 pack_rgb 의 역. */
function unpackRgba(b64: string, w: number, h: number): Uint8ClampedArray {
  const n = w * h;
  const buf = unzlibSync(new Uint8Array(Buffer.from(b64, "base64")));
  assert.equal(buf.length, n * 3);
  for (let p = 0; p < 3; p++) unSub(buf, p * n, w, h);
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const g = buf[i];
    out[i * 4] = (g + buf[n + i]) & 255;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = (g + buf[2 * n + i]) & 255;
    out[i * 4 + 3] = 255;
  }
  return out;
}

function rgbaToRgb(rgba: ArrayLike<number>, n: number): Uint8Array {
  const out = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    out[i * 3] = rgba[i * 4];
    out[i * 3 + 1] = rgba[i * 4 + 1];
    out[i * 3 + 2] = rgba[i * 4 + 2];
  }
  return out;
}

interface Stats {
  mean: number;
  max: number;
  within16: number;
}
/** 두 RGBA 의 채널 값 차이(알파 제외). */
function compare(a: ArrayLike<number>, b: ArrayLike<number>, n: number): Stats {
  let sum = 0;
  let max = 0;
  let within = 0;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a[i * 4 + c] - b[i * 4 + c]);
      sum += d;
      if (d > max) max = d;
      if (d <= 16) within++;
    }
  }
  return { mean: sum / (n * 3), max, within16: within / (n * 3) };
}

const grayP = (rgba: ArrayLike<number>, n: number, pct: number): number => {
  const hist = new Array<number>(256).fill(0);
  const g = rgbaToGray(rgba, n);
  for (let i = 0; i < n; i++) hist[g[i]]++;
  return percentile(hist, pct);
};
const countDark = (rgba: ArrayLike<number>, n: number, below: number): number => {
  const g = rgbaToGray(rgba, n);
  let c = 0;
  for (let i = 0; i < n; i++) if (g[i] < below) c++;
  return c;
};
/** '지워진 선' 화소 수: 전에는 분명한 잉크(밝기 < 128)였는데 후에는 종이 흰색(≥ 230)이 된 것. */
const erasedInk = (before: ArrayLike<number>, after: ArrayLike<number>, n: number): number => {
  const gb = rgbaToGray(before, n);
  const ga = rgbaToGray(after, n);
  let c = 0;
  for (let i = 0; i < n; i++) if (gb[i] < 128 && ga[i] >= 230) c++;
  return c;
};

// ------------------------------------------------------------ 앱(Pillow)과 같은가

/** 표본마다 TS 결과를 앱(Pillow) 정답과 대조한다. 요약 통계를 돌려준다. */
function assertParity(cases: readonly Case[]): { sumMean: number; worstMax: number; exact: number; byKind: Record<string, number> } {
  const byKind: Record<string, number> = {};
  let sumMean = 0;
  let worstMax = 0;
  let exact = 0;
  for (const c of cases) {
    byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
    const n = c.width * c.height;
    const input = unpackRgba(c.input, c.width, c.height);
    const want = unpackRgba(c.expected, c.width, c.height);
    const got = whitenPixels(input, c.width, c.height);
    const s = compare(got, want, n);
    // 완료 기준: 평균 절대 픽셀 차 ≤ 3(0~255), ±16 안 픽셀 ≥ 99%
    assert.ok(s.mean <= 3, `${c.id}: 평균 절대 차 ${s.mean.toFixed(4)} > 3`);
    assert.ok(s.within16 >= 0.99, `${c.id}: ±16 안 ${(s.within16 * 100).toFixed(3)}% < 99%`);
    // 위 기준은 허용 오차라 소수 처리·반올림이 달라져도 통과한다(평균 0.09). Pillow 의 정수·float32 연산을 그대로 옮겼으므로
    // 실제로는 비트 단위로 같다 — 최대 차 0 을 지켜 조용한 어긋남(±1)을 잡는다.
    // (앱 알고리즘이 바뀌면 whiten.ts 와 fixture 를 함께 고친다: scripts/whiten-parity/make_whiten_parity.py)
    assert.equal(s.max, 0, `${c.id}: 앱과 비트 단위로 달라짐(최대 차 ${s.max}, 평균 ${s.mean.toFixed(4)})`);
    sumMean += s.mean;
    worstMax = Math.max(worstMax, s.max);
    if (s.max === 0) exact++;
  }
  return { sumMean, worstMax, exact, byKind };
}

test("앱 whiten_figure_png 결과와 같다 — 공개 모의고사 그림(스캔형·사진형·극단 모양) 전부", () => {
  assert.ok(fx.cases.length >= 15, `표본 ${fx.cases.length}장 — 15장 이상이어야 한다`);
  const r = assertParity(fx.cases);
  const k = r.byKind;
  assert.ok(k.pdf >= 10 && k.photo >= 5 && k.edge >= 2, `표본 구성 부족 ${JSON.stringify(k)}`);
  console.log(
    `  앱 대조(Pillow ${fx.meta.pillow}): ${fx.cases.length}장(스캔형 ${k.pdf}·사진형 ${k.photo}·극단 ${k.edge}) ` +
      `평균 절대 차 ${(r.sumMean / fx.cases.length).toFixed(4)} · 최대 차 ${r.worstMax} · 비트 일치 ${r.exact}/${fx.cases.length}`,
  );
});

// 로컬 전용: 실제 시험지 사진에서 자른 그림(비공개 — 저장소에 두지 않는다)으로 같은 대조.
//   만들기: scripts/whiten-parity/make_whiten_parity.py --extra-dir … --extra-out tmp/whiten-extra.json
//   실행:   WEB_CONVERT_WHITEN_EXTRA=tmp/whiten-extra.json npm run test:webconvert-browser
const extraPath = process.env.WEB_CONVERT_WHITEN_EXTRA;
test("(로컬 전용) 실제 시험지 그림도 앱과 같다", { skip: !extraPath }, () => {
  const extra = JSON.parse(readFileSync(extraPath!, "utf-8")) as { cases: Case[] };
  assert.ok(extra.cases.length > 0);
  const r = assertParity(extra.cases);
  console.log(
    `  로컬 실제 그림 대조: ${extra.cases.length}장 평균 절대 차 ${(r.sumMean / extra.cases.length).toFixed(4)} · 최대 차 ${r.worstMax} · 비트 일치 ${r.exact}/${extra.cases.length}`,
  );
});

test("배경 추정이 크기별로 앱과 비트 단위로 같다(1×1 ~ 2000×40, 다운스케일 길·아닌 길)", () => {
  assert.ok(fx.stages.length >= 10);
  for (const s of fx.stages) {
    const gray = unpackGray(s.gray, s.width, s.height);
    const want = unpackGray(s.bg, s.width, s.height);
    const got = estimateBackground(gray, s.width, s.height);
    assert.deepEqual(Array.from(got), Array.from(want), `${s.width}x${s.height}`);
  }
});

// ------------------------------------------------------------ 하얗게: 흰 그림은 그대로, 회색 사진은 흰 배경으로

test("흰 배경 그림은 거의 그대로 남는다 — 선이 지워지지 않는다", () => {
  let checked = 0;
  for (const c of fx.cases.filter((x) => x.kind === "pdf")) {
    const n = c.width * c.height;
    const input = unpackRgba(c.input, c.width, c.height);
    const out = whitenPixels(input, c.width, c.height);
    // 선·글자가 지워지지 않는다: 분명한 잉크(밝기 < 128)가 종이 흰색(≥ 230)이 된 화소가 하나도 없다
    assert.equal(erasedInk(input, out, n), 0, `${c.id}: 선이 지워진 화소가 있다`);
    assert.equal(countDark(out, n, 64) > 0, countDark(input, n, 64) > 0, `${c.id}: 짙은 선 유무가 달라짐`);
    // 종이는 여전히 흰색
    assert.equal(grayP(out, n, 75), 255, `${c.id}: 종이 밝기`);
    // 바뀌는 양: 평균 절대 변화 ≤ 10 (측정 0.7~9.2). 큰 회색 면·옅은 그러데이션이 있으면 앱도 그만큼 밝아진다
    const s = compare(input, out, n);
    assert.ok(s.mean <= 10, `${c.id}: 흰 그림이 평균 ${s.mean.toFixed(2)}만큼 바뀜`);
    checked++;
  }
  assert.ok(checked >= 15);
});

test("회색·누런 배경 사진은 배경이 하얗게 된다 — 선은 남는다", () => {
  const photos = fx.cases.filter((x) => x.kind === "photo");
  assert.ok(photos.length >= 5);
  for (const c of photos) {
    const n = c.width * c.height;
    const input = unpackRgba(c.input, c.width, c.height);
    const out = whitenPixels(input, c.width, c.height);
    const pIn = grayP(input, n, 75);
    const pOut = grayP(out, n, 75);
    assert.ok(pIn <= 235, `${c.id}: 표본이 충분히 어둡지 않다(종이 ${pIn})`);
    assert.ok(pOut >= 250, `${c.id}: 종이 밝기 ${pIn} → ${pOut} (하얗게 안 됨)`);
    // 배경이 하얀 화소 비율: 입력은 거의 없고 출력은 대부분
    const whiteShare = (rgba: ArrayLike<number>) => {
      const g = rgbaToGray(rgba, n);
      let w = 0;
      for (let i = 0; i < n; i++) if (g[i] >= 245) w++;
      return w / n;
    };
    assert.ok(whiteShare(input) < 0.05, `${c.id}: 입력에 이미 흰 화소가 많다`);
    // 측정 58~73%(큰 회색 삽화가 있는 그림은 낮다). 그림 면적의 절반 이상이 흰 배경이 된다
    assert.ok(whiteShare(out) >= 0.5, `${c.id}: 출력 흰 화소 ${(whiteShare(out) * 100).toFixed(1)}% < 50%`);
    // 짙은 선은 남는다(어두운 배경 때문에 선이 사라지지 않음)
    assert.ok(countDark(out, n, 100) > 0, `${c.id}: 선이 모두 사라짐`);
  }
});

test("이미 하얗게 만든 그림을 한 번 더 처리해도 망가지지 않는다", () => {
  for (const c of fx.cases.filter((x) => x.kind !== "edge")) {
    const n = c.width * c.height;
    const once = whitenPixels(unpackRgba(c.input, c.width, c.height), c.width, c.height);
    const twice = whitenPixels(once, c.width, c.height);
    // 처음 처리한 결과는 흰 바탕 그림이다. 한 번 더 처리하면 회색이 또 한 단계 밝아지긴 하지만(측정: 스캔형 평균 ≤ 4.1,
    // 사진 결과 ≤ 8.7) 선이 지워지는 일은 없다.
    const limit = c.kind === "pdf" ? 5 : 10;
    const s = compare(once, twice, n);
    assert.ok(s.mean <= limit, `${c.id}: 두 번째 처리가 평균 ${s.mean.toFixed(2)}만큼 더 바꿈(상한 ${limit})`);
    assert.equal(erasedInk(once, twice, n), 0, `${c.id}: 두 번째 처리에서 선이 지워진 화소가 있다`);
  }
});

test("제자리 처리(dest)는 새 배열 처리와 같고, dest 가 없으면 입력을 바꾸지 않는다", () => {
  const c = fx.cases.find((x) => x.id === "photo-hex-pentagons")!;
  const input = unpackRgba(c.input, c.width, c.height);
  const copy = input.slice();
  const fresh = whitenPixels(input, c.width, c.height);
  assert.ok(Buffer.from(input.buffer).equals(Buffer.from(copy.buffer)), "입력이 바뀌었다");
  const inPlace = input.slice();
  const ret = whitenPixels(inPlace, c.width, c.height, inPlace);
  assert.equal(ret, inPlace);
  assert.ok(Buffer.from(inPlace.buffer).equals(Buffer.from(fresh.buffer)), "제자리 결과가 다르다");
});

test("아주 가늘고 긴 그림(2000×40)도 처리되고, 흰 화소가 늘어난다", () => {
  const c = fx.cases.find((x) => x.id === "edge-wide-gray")!;
  const n = c.width * c.height;
  const input = unpackRgba(c.input, c.width, c.height);
  const out = whitenPixels(input, c.width, c.height);
  assert.equal(c.width, 2000);
  assert.equal(c.height, 40);
  assert.ok(grayP(input, n, 75) < 200 && grayP(out, n, 75) >= 250);
});

// ------------------------------------------------------------ 숫자 규칙 단위 시험

test("Pillow L 변환·백분위", () => {
  // 순수 R/G/B → 19595, 38470, 7471 계수(+0x8000)>>16
  assert.deepEqual(Array.from(rgbaToGray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255], 4)), [76, 150, 29, 255]);
  const hist = new Array<number>(256).fill(0);
  hist[10] = 25;
  hist[100] = 50;
  hist[200] = 25;
  assert.equal(percentile(hist, 1), 10);
  assert.equal(percentile(hist, 25), 10);
  assert.equal(percentile(hist, 26), 100);
  assert.equal(percentile(hist, 75), 100);
  assert.equal(percentile(hist, 76), 200);
  assert.equal(percentile(new Array<number>(256).fill(0), 75), 0);
});

test("Pillow 크기 줄이기·최댓값 필터·흐림 부품(손 계산)", () => {
  // 쌍선형: 줄이면 필터 폭이 2배로 늘어 이웃을 섞고(4→2: 14·86), 키우면 가운데 정렬 보간(2→4: 0·25·75·100) — Pillow 실측값
  assert.deepEqual(Array.from(resizeBilinearGray(Uint8Array.from([0, 0, 100, 100]), 4, 1, 2, 1)), [14, 86]);
  assert.deepEqual(Array.from(resizeBilinearGray(Uint8Array.from([0, 100]), 2, 1, 4, 1)), [0, 25, 75, 100]);
  // 같은 크기면 그대로 복사
  const same = Uint8Array.from([1, 2, 3, 4, 5, 6]);
  assert.deepEqual(Array.from(resizeBilinearGray(same, 3, 2, 3, 2)), [1, 2, 3, 4, 5, 6]);
  // 최댓값 필터: 가운데 밝은 점이 3×3 으로 퍼진다(가장자리는 복제)
  const dot = new Uint8Array(25);
  dot[12] = 200;
  const m = maxFilterGray(dot, 5, 5, 3);
  assert.deepEqual(Array.from(m), [
    0, 0, 0, 0, 0,
    0, 200, 200, 200, 0,
    0, 200, 200, 200, 0,
    0, 200, 200, 200, 0,
    0, 0, 0, 0, 0,
  ]);
  // 흐림: 평평한 그림은 그대로
  const flat = new Uint8Array(30 * 20).fill(173);
  assert.deepEqual(Array.from(gaussianBlurGray(flat, 30, 20, BG_BLUR)), Array.from(flat));
  // 상자 반지름(σ=10, 3번) — Pillow BoxBlur.c 값
  assert.equal(gaussianBoxRadius(10, 3), 9.475000381469727);
});

// ------------------------------------------------------------ 실패하면 원본 — 예외 없이

/** Node 시험용 PNG 입출력(브라우저 어댑터 대신). 부른 횟수를 센다. */
function codecIo(): ImageIo & { decodes: number; encodes: number } {
  const io = {
    decodes: 0,
    encodes: 0,
    async decode(png: Uint8Array): Promise<PixelImage> {
      io.decodes++;
      const img = decodePng(png);
      return { width: img.width, height: img.height, data: toRgbaOnWhite(img) };
    },
    async encode(img: PixelImage): Promise<Uint8Array> {
      io.encodes++;
      return encodePng(img.data, img.width, img.height, 4);
    },
  };
  return io;
}

function solidPng(w: number, h: number, rgb: [number, number, number] = [200, 200, 200]): Uint8Array {
  const px = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) px.set(rgb, i * 3);
  return encodePng(px, w, h, 3);
}

/** 머리(IHDR)만 큰 PNG — 풀어 보면 메모리가 터질 크기. */
function hugeHeaderPng(w: number, h: number): Uint8Array {
  const png = solidPng(16, 16).slice();
  new DataView(png.buffer).setUint32(16, w);
  new DataView(png.buffer).setUint32(20, h);
  return png;
}

test("실패하면 원본을 그대로 돌려준다(예외 없음): 0바이트·깨진 PNG·잘린 PNG", async () => {
  const io = codecIo();
  const empty = new Uint8Array(0);
  assert.equal(await whitenFigurePng(empty, io), empty);
  const text = new TextEncoder().encode("PNG 가 아닌 아무 바이트");
  assert.equal(await whitenFigurePng(text, io), text);
  // 머리만 맞고 몸통이 잘린 PNG — 푸는 중에 터져도 원본
  const good = solidPng(40, 40);
  const truncated = good.slice(0, 40);
  assert.equal(await whitenFigurePng(truncated, io), truncated);
  // 서명만 맞고 IHDR 이 없는 바이트
  const sigOnly = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(await whitenFigurePng(sigOnly, io), sigOnly);
  assert.equal(io.encodes, 0);
});

test("아주 작은 그림(3×3 등)은 그림이 아니라서 원본 그대로 — 풀어 보지도 않는다", async () => {
  const io = codecIo();
  for (const [w, h] of [[1, 1], [3, 3], [7, 500], [500, 7], [MIN_WHITEN_SIDE - 1, MIN_WHITEN_SIDE - 1]]) {
    const png = solidPng(w, h);
    assert.equal(await whitenFigurePng(png, io), png, `${w}x${h}`);
  }
  assert.equal(io.decodes, 0);
  // 경계: 한 변이 MIN_WHITEN_SIDE 이면 처리한다
  const edge = solidPng(MIN_WHITEN_SIDE, MIN_WHITEN_SIDE, [180, 180, 180]);
  const out = await whitenFigurePng(edge, io);
  assert.notEqual(out, edge);
  assert.equal(io.decodes, 1);
});

test("아주 큰 그림은 풀지 않고 원본 그대로(메모리 보호)", async () => {
  const io = codecIo();
  const huge = hugeHeaderPng(20_000, 20_000);
  assert.equal(await whitenFigurePng(huge, io), huge);
  // 한도(16,777,216화소) 경계: 한도 이하는 푼다, 넘으면 안 푼다
  const atLimit = hugeHeaderPng(4096, MAX_WHITEN_PIXELS / 4096);
  const over = hugeHeaderPng(4096, MAX_WHITEN_PIXELS / 4096 + 1);
  assert.equal(await whitenFigurePng(over, io), over);
  assert.equal(io.decodes, 0);
  await whitenFigurePng(atLimit, io); // 몸통이 16×16 뿐이라 풀다가 크기가 안 맞아 원본 — 풀기까지는 시도
  assert.equal(io.decodes, 1);
});

test("F6: 화소 수는 한도 안이어도 한 변이 캔버스 한계(16,384px)를 넘는 길쭉한 그림은 풀지 않고 원본 그대로", async () => {
  const io = codecIo();
  // 17,000 × 800 = 13,600,000화소(한도 16,777,216 이하)지만 한 변이 캔버스 한계 초과 — 예전에는 풀려다가 캔버스를 못 만들었다
  const longStrip = hugeHeaderPng(17_000, 800);
  assert.ok(17_000 * 800 <= MAX_WHITEN_PIXELS, "화소 수 한도만으로는 걸리지 않는 모양");
  assert.equal(await whitenFigurePng(longStrip, io), longStrip);
  const longTall = hugeHeaderPng(800, 17_000);
  assert.equal(await whitenFigurePng(longTall, io), longTall);
  assert.equal(io.decodes, 0, "풀지도 않는다");
  // 경계: 한 변이 한계와 같으면(16,384 × 1,000 = 16,384,000화소) 푼다 — 한도 이하 몸통 크기 불일치라 원본이어도 풀기까지는 시도
  const edge = hugeHeaderPng(MAX_CANVAS_SIDE, 1_000);
  await whitenFigurePng(edge, io);
  assert.equal(io.decodes, 1);
});

test("읽기·쓰기가 터지거나 크기가 어긋나도 원본, 예외는 밖으로 안 나간다", async () => {
  const png = solidPng(64, 64, [190, 190, 190]);
  const throwing: ImageIo = {
    decode: async () => {
      throw new Error("decode 실패(메모리 부족 가정)");
    },
    encode: async () => new Uint8Array(1),
  };
  assert.equal(await whitenFigurePng(png, throwing), png);
  const encodeFails: ImageIo = { decode: codecIo().decode, encode: async () => { throw new Error("toBlob 실패"); } };
  assert.equal(await whitenFigurePng(png, encodeFails), png);
  const wrongSize: ImageIo = {
    decode: async () => ({ width: 10, height: 10, data: new Uint8ClampedArray(400) }),
    encode: async () => new Uint8Array(1),
  };
  assert.equal(await whitenFigurePng(png, wrongSize), png);
  // 이미지·캔버스가 없는 환경(Node)에서 기본 어댑터를 쓰면 원본
  assert.equal(await whitenFigurePng(png), png);
});

test("PNG 머리 읽기", () => {
  assert.deepEqual(readPngSize(solidPng(123, 45)), { width: 123, height: 45 });
  assert.equal(readPngSize(new Uint8Array(0)), null);
  assert.equal(readPngSize(solidPng(10, 10).slice(0, 20)), null);
  const zero = solidPng(10, 10).slice();
  new DataView(zero.buffer).setUint32(16, 0);
  assert.equal(readPngSize(zero), null);
});

test("PNG 로 통째로 돌려도 순수 계산과 같고, 크기·형식이 그대로다(투명은 흰 종이 위로)", async () => {
  const io = codecIo();
  const c = fx.cases.find((x) => x.id === "photo-scatter-grid")!;
  const n = c.width * c.height;
  const rgba = unpackRgba(c.input, c.width, c.height);
  const png = encodePng(rgbaToRgb(rgba, n), c.width, c.height, 3);
  const out = await whitenFigurePng(png, io);
  const dec = decodePng(out);
  assert.equal(dec.width, c.width);
  assert.equal(dec.height, c.height);
  assert.deepEqual(Array.from(toRgbaOnWhite(dec)), Array.from(whitenPixels(rgba, c.width, c.height)));
  // 투명 화소가 있는 PNG: 투명한 곳은 흰 종이로 보고 처리 — 검은 배경으로 오해해 그림이 망가지지 않는다
  const w = 40;
  const h = 30;
  const px = new Uint8Array(w * h * 4); // 전부 투명(0,0,0,0)
  for (let x = 5; x < 35; x++) px.set([20, 20, 20, 255], (15 * w + x) * 4); // 가운데 가로선만 불투명 검정
  const tOut = decodePng(await whitenFigurePng(encodePng(px, w, h, 4), io));
  const rgbaOut = toRgbaOnWhite(tOut);
  const gOut = rgbaToGray(rgbaOut, w * h);
  assert.equal(gOut[0], 255, "투명한 곳은 흰색으로");
  assert.ok(gOut[15 * w + 20] <= 40, "선은 그대로 어둡게");
});

// ------------------------------------------------------------ 속도

test("그림 한 장(1000×800) 처리 시간 ≤ 150ms", () => {
  const w = 1000;
  const h = 800;
  const rgba = new Uint8ClampedArray(w * h * 4);
  let seed = 12345;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let v = 215 - 60 * (x / w) - 30 * (y / h) + (rnd() - 0.5) * 8; // 어두운 쪽이 있는 종이 + 잡음
      if (Math.abs(y - 400) < 2 || Math.abs(x - 500) < 2 || (x - 500) ** 2 + (y - 400) ** 2 === 90000) v = 30; // 선
      rgba[i] = v;
      rgba[i + 1] = v * 0.97;
      rgba[i + 2] = v * 0.9;
      rgba[i + 3] = 255;
    }
  }
  whitenPixels(rgba, w, h); // 예열
  const times: number[] = [];
  for (let k = 0; k < 7; k++) {
    const t0 = performance.now();
    whitenPixels(rgba, w, h);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const median = times[3];
  console.log(`  1000×800 한 장: 중앙값 ${median.toFixed(1)}ms · 최소 ${times[0].toFixed(1)}ms · 최대 ${times[6].toFixed(1)}ms`);
  assert.ok(median <= 150, `중앙값 ${median.toFixed(1)}ms > 150ms`);
});

// ------------------------------------------------------------ 문제 준비 단계 연결: 그림만 하얗게, 문제 크롭·원본은 그대로

/** 시험용 가짜 캔버스 — 그려진 칠(가림)만 기록하고, 블롭 안에 크기·칠 개수를 적는다. */
function fakeCanvas(width: number, height: number): HTMLCanvasElement {
  let fills = 0;
  const ctx = {
    save() {},
    restore() {},
    setTransform() {},
    fillStyle: "",
    fillRect() {
      fills++;
    },
  };
  const canvas = {
    width,
    height,
    getContext: () => ctx,
    toBlob(cb: (b: Blob | null) => void, type: string) {
      cb(new Blob([JSON.stringify({ w: width, h: height, masked: fills })], { type }));
    },
  };
  return canvas as unknown as HTMLCanvasElement;
}

test("prepareProblems: 그림에만 하얗게를 적용하고 문제 크롭·업로드·원본은 건드리지 않는다", async () => {
  const page: PageSource = {
    width: 1000,
    height: 1400,
    pdf: {
      pixelSize: (dpi: number) => ({ width: Math.round((595 * dpi) / 72), height: Math.round((842 * dpi) / 72) }),
      renderRegion: async (_dpi, rect) => fakeCanvas(rect.right - rect.left, rect.bottom - rect.top),
    },
  };
  const norm = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
  const boxes: PageBoxes[] = [
    {
      status: "done",
      problems: [
        {
          id: "p1",
          box: norm(0.1, 0.1, 0.4, 0.2),
          figures: [
            { id: "f1", box: norm(0.2, 0.15, 0.1, 0.08) },
            { id: "f2", box: norm(0.35, 0.15, 0.1, 0.08) },
          ],
          included: true,
          initialIncluded: true,
        },
        { id: "p2", box: norm(0.1, 0.4, 0.4, 0.2), figures: [], included: true, initialIncluded: true },
        { id: "p3", box: norm(0.1, 0.7, 0.4, 0.2), figures: [{ id: "f3", box: norm(0.2, 0.75, 0.1, 0.08) }], included: false, initialIncluded: false },
      ],
    },
  ];
  const seen: { w: number; h: number; masked: number }[] = [];
  const whiten = async (png: Uint8Array) => {
    seen.push(JSON.parse(new TextDecoder().decode(png)));
    return new TextEncoder().encode("WHITENED");
  };
  const out = await prepareProblems([page], boxes, () => {}, new AbortController().signal, { whiten });
  assert.equal(out.length, 2, "고르지 않은 문제(p3)는 만들지 않는다");

  const [p1, p2] = out;
  const text = (b: Uint8Array) => new TextDecoder().decode(b);
  // 그림 두 장은 모두 하얗게를 거쳤고, 그때 받은 것은 '가리지 않은 그림 크롭'(칠 0개)이다
  assert.equal(p1.figures.length, 2);
  for (const f of p1.figures) assert.equal(text(f), "WHITENED");
  assert.equal(seen.length, 2);
  for (const s of seen) assert.equal(s.masked, 0, "그림 크롭은 가리지 않은 채 하얗게 처리된다");
  // 문제 크롭(AI 입력)은 그림 자리를 가린 그대로 — 하얗게를 거치지 않음
  const image = JSON.parse(text(p1.image));
  assert.equal(image.masked, 2, "문제 크롭에는 그림 자리 가림 2개");
  assert.ok(!text(p1.image).includes("WHITENED"));
  assert.deepEqual(Array.from(p1.upload), Array.from(p1.image), "업로드 바이트도 건드리지 않음(한도 안)");
  // 결과 화면의 '원본'(가리지 않은 문제 사진)도 그대로
  assert.ok(p1.original);
  assert.equal(JSON.parse(text(p1.original!)).masked, 0);
  assert.ok(!text(p1.original!).includes("WHITENED"));
  // 그림 없는 문제는 하얗게를 한 번도 부르지 않는다
  assert.equal(p2.figures.length, 0);
  assert.equal(p2.original, null);
  assert.equal(seen.length, 2);
});

test("prepareProblems: 하얗게가 원본을 돌려줘도(실패) 그림은 그대로 실린다", async () => {
  const page: PageSource = {
    width: 1000,
    height: 1000,
    pdf: {
      pixelSize: () => ({ width: 2000, height: 2000 }),
      renderRegion: async (_dpi, rect) => fakeCanvas(rect.right - rect.left, rect.bottom - rect.top),
    },
  };
  const boxes: PageBoxes[] = [
    {
      status: "done",
      problems: [
        {
          id: "p1",
          box: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 },
          figures: [{ id: "f1", box: { x: 0.2, y: 0.2, w: 0.2, h: 0.2 } }],
          included: true,
          initialIncluded: true,
        },
      ],
    },
  ];
  // 기본 하얗게(Node 에는 캔버스가 없어 원본을 돌려줌)
  const out = await prepareProblems([page], boxes, () => {}, new AbortController().signal);
  assert.equal(out.length, 1);
  assert.equal(out[0].figures.length, 1);
  assert.equal(JSON.parse(new TextDecoder().decode(out[0].figures[0])).masked, 0);
});
