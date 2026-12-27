// 자르기·가리기·업로드 맞추기·사진 크기 규칙 대조 — 실행: npm run test:webconvert-browser
// 정답 fixture: 부모 repo `tools/web_convert_parity/make_crop_parity.py`(앱 함수 직접 실행).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { unzlibSync } from "fflate";
import type { PxBox } from "./layout-refine.ts";
import {
  imageCropRect,
  imageMaskRects,
  pdfCropRect,
  pdfMaskRects,
  rasterizeMasks,
} from "./crop.ts";
import { base64Length, shrinkSizes, SERVER_MAX_BASE64_LENGTH, fitsServerLimit } from "./fit-upload.ts";
import { thumbnailSize } from "./image-load.ts";
import { canvasFitScale, MAX_CANVAS_AREA } from "./canvas.ts";

interface CropCase {
  kind: "pdf" | "image";
  page300?: [number, number];
  page?: [number, number];
  box: PxBox;
  masks: PxBox[];
  expected: {
    left: number;
    top: number;
    width: number;
    height: number;
    white: string;
    whiteCount: number;
    originMasked: boolean;
  };
}

const fx = JSON.parse(readFileSync(fileURLToPath(new URL("./crop.parity.json", import.meta.url)), "utf-8")) as {
  crops: CropCase[];
  shrink: { size: [number, number]; encodedSizes: [number, number][] }[];
  base64: [number, number][];
  thumbnail: { src: [number, number]; out: [number, number] }[];
};

function unpackBits(b64: string, n: number): Uint8Array {
  const packed = unzlibSync(new Uint8Array(Buffer.from(b64, "base64")));
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (packed[i >> 3] >> (7 - (i & 7))) & 1;
  return out;
}

test("자르기 위치·크기와 가린 픽셀이 앱과 같다(PDF·사진)", () => {
  let masked = 0;
  for (const [i, c] of fx.crops.entries()) {
    const rect =
      c.kind === "pdf"
        ? pdfCropRect(c.box, c.page300![0], c.page300![1])
        : imageCropRect(c.box, c.page![0], c.page![1]);
    const w = rect.right - rect.left;
    const h = rect.bottom - rect.top;
    const tag = `#${i} ${c.kind} box=${JSON.stringify(c.box)}`;
    assert.equal(w, c.expected.width, `${tag} 너비`);
    assert.equal(h, c.expected.height, `${tag} 높이`);
    if (!c.expected.originMasked) {
      assert.equal(rect.left, c.expected.left, `${tag} left`);
      assert.equal(rect.top, c.expected.top, `${tag} top`);
    }
    const masks = c.kind === "pdf" ? pdfMaskRects(c.box, c.masks, rect) : imageMaskRects(c.masks, rect);
    const got = rasterizeMasks(masks, w, h);
    const want = unpackBits(c.expected.white, w * h);
    let diff = 0;
    for (let k = 0; k < got.length; k++) if (got[k] !== want[k]) diff++;
    assert.equal(diff, 0, `${tag} 가린 픽셀 ${diff}개 다름 (앱 ${c.expected.whiteCount}개)`);
    if (c.expected.whiteCount > 0) masked++;
  }
  assert.ok(fx.crops.length >= 200 && masked >= 30, `사례 부족 ${fx.crops.length}/${masked}`);
  console.log(`  자르기 대조: ${fx.crops.length}건(그림 가리기 ${masked}건) 모두 일치`);
});

test("150dpi → 300dpi 좌표 산식(손 계산)", () => {
  // A4 300dpi 2481×3508. x=100.25 → 200.5 → 파이썬 round → 200(짝수 쪽)
  assert.deepEqual(pdfCropRect([100.25, 50, 300, 200.75], 2481, 3508), { left: 200, top: 100, right: 800, bottom: 502 });
  // 쪽 밖으로 나간 박스는 쪽 경계로 클램프, 최소 1px
  assert.deepEqual(pdfCropRect([-10, -10, 5, 5], 2481, 3508), { left: 0, top: 0, right: 1, bottom: 1 });
  assert.deepEqual(pdfCropRect([1300, 1800, 50, 50], 2481, 3508), { left: 2480, top: 3507, right: 2481, bottom: 3508 });
  // 사진: floor/ceil
  assert.deepEqual(imageCropRect([10.2, 20.7, 30.1, 40.1], 1200, 1600), { left: 10, top: 20, right: 41, bottom: 61 });
  // 가리기: 문제 왼쪽 위 기준 ×2, 경계 포함
  const crop = pdfCropRect([100, 100, 200, 200], 2481, 3508);
  assert.deepEqual(pdfMaskRects([100, 100, 200, 200], [[150, 120, 50, 40]], crop), [{ x0: 100, y0: 40, x1: 200, y1: 120 }]);
});

test("업로드 한도: base64 길이 계산·축소 순서가 앱과 같다", () => {
  for (const [n, want] of fx.base64) assert.equal(base64Length(n), want, `bytes=${n}`);
  assert.equal(SERVER_MAX_BASE64_LENGTH, 2_800_000);
  assert.equal(fitsServerLimit(2_100_000), true);
  assert.equal(fitsServerLimit(2_100_001), false);
  for (const s of fx.shrink) {
    // 앱 기록 = [원래 크기(JPEG q90 1회), 0.8배씩 8번]
    assert.deepEqual([s.size, ...shrinkSizes(s.size[0], s.size[1])], s.encodedSizes, `size=${s.size}`);
  }
});

test("사진 긴 변 1600 축소 크기 = Pillow thumbnail", () => {
  for (const t of fx.thumbnail) {
    assert.deepEqual(thumbnailSize(t.src[0], t.src[1], 1600), t.out, `src=${t.src}`);
  }
});

test("캔버스 한도(iOS 16,777,216화소) 배율", () => {
  assert.equal(canvasFitScale(2481, 3508), 1);
  const s = canvasFitScale(4961, 7016); // A3 300dpi 상당
  assert.ok(s < 1);
  assert.ok(Math.ceil(4961 * s) * Math.ceil(7016 * s) <= MAX_CANVAS_AREA);
  const tall = canvasFitScale(1000, 40000);
  assert.ok(Math.ceil(40000 * tall) <= 16384);
});
