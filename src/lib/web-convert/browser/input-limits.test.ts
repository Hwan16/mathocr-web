// node --experimental-strip-types --test src/lib/web-convert/browser/input-limits.test.ts
// 올리기 한도 경계(WEB_CONVERT_FLOW_SPEC §1-D): 사진 10장(10/11) · PDF 100MB·100쪽(100/101) · 빈 파일.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPdfBytes, checkPdfPages, checkPhotoCount, INPUT_LIMITS } from "./input-limits.ts";

const MB = 1024 * 1024;

test("기본 한도: 사진 10장 · PDF 100MB·100쪽", () => {
  assert.deepEqual(INPUT_LIMITS, { pdfMaxBytes: 100 * MB, pdfMaxPages: 100, photoMaxCount: 10 });
});

test("⑤ 사진 10장은 되고 11장은 막힌다", () => {
  assert.equal(checkPhotoCount(10), null);
  assert.equal(checkPhotoCount(11), "too_many_photos");
  assert.equal(checkPhotoCount(1), null);
  assert.equal(checkPhotoCount(0), "empty");
});

test("⑤ [사진 더 넣기]는 합계로 센다 — 3장 + 7장 = 10장은 되고, 4장 + 7장 = 11장은 막힌다", () => {
  assert.equal(checkPhotoCount(3 + 7), null);
  assert.equal(checkPhotoCount(4 + 7), "too_many_photos");
  assert.equal(checkPhotoCount(10 + 1), "too_many_photos", "10장에서 한 장 더");
});

test("⑤ PDF 100쪽은 되고 101쪽은 막힌다", () => {
  assert.equal(checkPdfPages(100), null);
  assert.equal(checkPdfPages(101), "pdf_too_many_pages");
  assert.equal(checkPdfPages(21), null, "20쪽 넘어도 올릴 수 있다 — AI 인식만 앞 20쪽");
  assert.equal(checkPdfPages(0), "empty");
});

test("⑤ PDF 100MB 정확히는 되고 1바이트 넘으면 막힌다 · 0바이트는 빈 파일", () => {
  assert.equal(checkPdfBytes(100 * MB), null);
  assert.equal(checkPdfBytes(100 * MB + 1), "pdf_too_large");
  assert.equal(checkPdfBytes(30 * MB + 1), null, "예전 30MB 한도는 없다");
  assert.equal(checkPdfBytes(0), "empty");
  assert.equal(checkPdfBytes(-1), "empty");
});
