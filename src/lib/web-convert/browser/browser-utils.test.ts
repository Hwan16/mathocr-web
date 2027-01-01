// 사진 읽기(형식 판별·EXIF 방향)·업로드 맞추기 흐름·입력 한도 — DOM 없는 부분 시험.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  orientationMatrix,
  orientedSize,
  readJpegInfo,
  sniffImageKind,
  thumbnailSize,
} from "./image-load.ts";
import { fitWithEncoder, pngSize, SERVER_MAX_BASE64_LENGTH, SERVER_MAX_SIDE, type JpegEncoder } from "./fit-upload.ts";
import { checkPdfBytes, checkPdfPages, checkPhotoCount, INPUT_LIMITS } from "./input-limits.ts";

/** SOI + (EXIF APP1) + SOF0 + SOS 로 된 최소 JPEG 머리. */
function jpegHead(width: number, height: number, orientation: number | null, littleEndian = true): Uint8Array {
  const bytes: number[] = [0xff, 0xd8];
  if (orientation !== null) {
    const u16 = (v: number) => (littleEndian ? [v & 255, v >> 8] : [v >> 8, v & 255]);
    const u32 = (v: number) =>
      littleEndian ? [v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24] : [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255];
    const tiff = [
      ...(littleEndian ? [0x49, 0x49] : [0x4d, 0x4d]),
      ...u16(42),
      ...u32(8),
      ...u16(2), // 항목 2개
      ...u16(0x010f), ...u16(2), ...u32(4), 0x41, 0x42, 0x43, 0x00, // Make "ABC"
      ...u16(0x0112), ...u16(3), ...u32(1), ...u16(orientation), 0, 0,
      ...u32(0),
    ];
    const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const len = payload.length + 2;
    bytes.push(0xff, 0xe1, len >> 8, len & 255, ...payload);
  }
  // APP0 JFIF(건너뛰어야 함)
  bytes.push(0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0);
  bytes.push(0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1);
  bytes.push(0xff, 0xda, 0, 12, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0);
  return new Uint8Array(bytes);
}

test("형식 판별 — 확장자 대신 앞 바이트", () => {
  assert.equal(sniffImageKind(jpegHead(10, 10, null)), "jpeg");
  assert.equal(sniffImageKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "png");
  assert.equal(sniffImageKind(new TextEncoder().encode("%PDF-1.7")), "pdf");
  assert.equal(sniffImageKind(new TextEncoder().encode("\0\0\0\x18ftypheic\0\0\0\0")), "heic");
  assert.equal(sniffImageKind(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ")), "webp");
  assert.equal(sniffImageKind(new Uint8Array([1, 2, 3])), "unknown");
});

test("JPEG 머리: 크기·EXIF 방향(II·MM)", () => {
  assert.deepEqual(readJpegInfo(jpegHead(4032, 3024, 6)), { width: 4032, height: 3024, orientation: 6 });
  assert.deepEqual(readJpegInfo(jpegHead(4032, 3024, 8, false)), { width: 4032, height: 3024, orientation: 8 });
  assert.deepEqual(readJpegInfo(jpegHead(640, 480, null)), { width: 640, height: 480, orientation: 1 });
  assert.equal(readJpegInfo(jpegHead(640, 480, 6).subarray(0, 30)), null); // 잘린 파일
  assert.deepEqual(orientedSize(4032, 3024, 6), { width: 3024, height: 4032 });
  assert.deepEqual(orientedSize(4032, 3024, 3), { width: 4032, height: 3024 });
});

test("EXIF 방향 행렬 — 원래 그림 네 모서리가 세운 캔버스 안에 들어간다", () => {
  const w = 40;
  const h = 30;
  for (let o = 1; o <= 8; o++) {
    const [a, b, c, d, e, f] = orientationMatrix(o, w, h);
    const out = orientedSize(w, h, o);
    const pts = [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
    const xs = pts.map((p) => p[0]).sort((p, q) => p - q);
    const ys = pts.map((p) => p[1]).sort((p, q) => p - q);
    assert.deepEqual([xs[0], xs[3], ys[0], ys[3]], [0, out.width, 0, out.height], `orientation ${o}`);
  }
  // 6(시계 90°): 원래 왼쪽 위 → 세운 그림의 오른쪽 위
  const [a, b, c, d, e, f] = orientationMatrix(6, w, h);
  assert.deepEqual([a * 0 + c * 0 + e, b * 0 + d * 0 + f], [h, 0]);
});

test("사진 크기 — 1600 이하는 그대로, 넘으면 긴 변 1600", () => {
  assert.deepEqual(thumbnailSize(1600, 900), [1600, 900]);
  assert.deepEqual(thumbnailSize(4032, 3024), [1600, 1200]);
  assert.deepEqual(thumbnailSize(3024, 4032), [1200, 1600]);
});

function fakeEncoder(width: number, height: number, bytesFor: (w: number, h: number) => number, calls: string[]) {
  return async (): Promise<JpegEncoder> => ({
    size: () => ({ width, height }),
    async encode(w: number, h: number) {
      calls.push(`${w}x${h}`);
      return new Blob([new Uint8Array(bytesFor(w, h))]);
    },
    close: () => calls.push("close"),
  });
}

test("업로드 맞추기 — 한도 안이면 그대로, 넘으면 JPEG → 0.8배씩", async () => {
  const limitBytes = (SERVER_MAX_BASE64_LENGTH / 4) * 3; // 2,100,000
  const small = new Blob([new Uint8Array(1000)]);
  const calls: string[] = [];
  const same = await fitWithEncoder(small, "png", fakeEncoder(100, 100, () => 1, calls));
  assert.equal(same.blob, small);
  assert.equal(same.changed, false);
  assert.deepEqual(calls, []); // 인코더를 열지도 않음

  const big = new Blob([new Uint8Array(limitBytes + 1)]);
  const calls2: string[] = [];
  // 넓이에 비례하는 가짜 JPEG 크기: 2000×2000 → 4,000,000B(초과), 1600×1600 → 2,560,000(초과), 1280×1280 → 1,638,400(통과)
  const r = await fitWithEncoder(big, "png", fakeEncoder(2000, 2000, (w, h) => w * h, calls2));
  assert.equal(r.changed, true);
  assert.equal(r.subtype, "jpeg");
  assert.deepEqual(calls2, ["2000x2000", "1600x1600", "1280x1280", "close"]);

  const calls3: string[] = [];
  const giveUp = await fitWithEncoder(big, "png", fakeEncoder(2000, 2000, () => limitBytes + 10, calls3));
  assert.equal(giveUp.blob, big); // 8번 줄여도 안 되면 원본
  assert.equal(calls3.length, 1 + 8 + 1);

  const broken = await fitWithEncoder(big, "png", async () => {
    throw new Error("decode fail");
  });
  assert.equal(broken.blob, big); // 오류면 원본(서버가 거절 → 원본 이미지 대체, 앱과 같음)
});

/** 크기만 진짜인 PNG 머리 + 채움 바이트. */
function pngHead(width: number, height: number, totalBytes = 1000): Blob {
  const bytes = new Uint8Array(totalBytes);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new Blob([bytes]);
}

// 2027-01-01 회원 실패: 쪽 크기가 큰 PDF 의 가로로 긴 문제가 9,302×1,462 로 잘려 Claude 가 400 으로 거절(한 변 8,000 초과)
test("업로드 맞추기 — 용량은 작아도 한 변이 AI 한도를 넘으면 비율대로 줄인다", async () => {
  assert.ok(SERVER_MAX_SIDE <= 8000);
  assert.deepEqual(await pngSize(pngHead(9302, 1462)), { width: 9302, height: 1462 });
  assert.equal(await pngSize(new Blob([new Uint8Array(1000)])), null); // PNG 가 아님
  assert.equal(await pngSize(new Blob([new Uint8Array([0x89, 0x50])])), null); // 잘린 파일

  for (const [w, h] of [[9302, 1462], [1462, 9302], [10632, 1575], [16384, 1000]]) {
    const calls: string[] = [];
    const r = await fitWithEncoder(pngHead(w, h), "png", fakeEncoder(w, h, () => 1000, calls));
    assert.equal(r.changed, true, `${w}x${h}`);
    assert.equal(r.subtype, "jpeg");
    assert.equal(calls.length, 2); // 한 번만 굽고 닫는다
    const [cw, ch] = calls[0].split("x").map(Number);
    assert.equal(Math.max(cw, ch), SERVER_MAX_SIDE);
    assert.ok(Math.abs(cw / ch - w / h) / (w / h) < 0.01, `비율 ${calls[0]}`);
  }

  // 한도 안은 한 바이트도 안 바꾸고 인코더도 열지 않는다(평소 시험지 — 품질·속도 그대로)
  for (const [w, h] of [[2232, 877], [3508, 4961], [SERVER_MAX_SIDE, 1500]]) {
    const calls: string[] = [];
    const blob = pngHead(w, h);
    const r = await fitWithEncoder(blob, "png", fakeEncoder(w, h, () => 1, calls));
    assert.equal(r.blob, blob);
    assert.equal(r.changed, false);
    assert.deepEqual(calls, []);
  }

  // 줄여도 용량이 넘으면 줄인 크기에서 0.8배씩 이어 간다 — 한 변 한도를 다시 넘지 않는다
  const limitBytes = (SERVER_MAX_BASE64_LENGTH / 4) * 3;
  const calls: string[] = [];
  const both = await fitWithEncoder(pngHead(10000, 1600, limitBytes + 1), "png", fakeEncoder(10000, 1600, (w, h) => Math.round((w * h) / 4), calls));
  assert.equal(both.changed, true);
  for (const c of calls.slice(0, -1)) assert.ok(Math.max(...c.split("x").map(Number)) <= SERVER_MAX_SIDE, c);
});

// 12-15 사용자 결정으로 한도를 바꿨다(사진 10장, PDF 는 브라우저 안전선 100MB·100쪽). 경계 시험은 input-limits.test.ts 에 따로 있다.
test("입력 한도(12-15 결정: 사진 10장 · PDF 100MB·100쪽)", () => {
  assert.equal(checkPdfBytes(100 * 1024 * 1024), null);
  assert.equal(checkPdfBytes(100 * 1024 * 1024 + 1), "pdf_too_large");
  assert.equal(checkPdfBytes(0), "empty");
  assert.equal(checkPdfPages(100), null);
  assert.equal(checkPdfPages(101), "pdf_too_many_pages");
  assert.equal(checkPhotoCount(10, INPUT_LIMITS), null);
  assert.equal(checkPhotoCount(11, INPUT_LIMITS), "too_many_photos");
});
