// public/pdfjs(같은 출처 pdf.js 정적 파일)가 설치된 pdfjs-dist 와 정확히 같은지 — 버전을 올리고
// `npm run pdfjs:copy` 를 잊으면 여기서 깨진다(그대로 배포되면 worker 버전 불일치로 PDF 가 안 열림).

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PDFJS_ASSET_BASE, pdfjsAssetUrls, pdfPixelSize } from "./pdf-render.ts";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (p: string) => readFileSync(root + p);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

const manifest = JSON.parse(read("public/pdfjs/manifest.json").toString("utf-8")) as {
  version: string;
  files: Record<string, string>;
};
const pkg = JSON.parse(read("package.json").toString("utf-8"));
const installed = JSON.parse(read("node_modules/pdfjs-dist/package.json").toString("utf-8")).version;

test("pdfjs-dist 버전 고정 = 설치본 = public/pdfjs", () => {
  assert.match(pkg.dependencies["pdfjs-dist"], /^\d+\.\d+\.\d+$/, "버전은 정확히 고정(^ 없이) — worker 파일과 어긋나지 않게");
  assert.equal(pkg.dependencies["pdfjs-dist"], installed);
  assert.equal(manifest.version, installed, "npm run pdfjs:copy 를 다시 돌리세요");
  assert.ok(read("public/pdfjs/pdf.worker.min.mjs").toString("utf-8").includes(`"${installed}"`));
});

test("public/pdfjs 파일 해시 = 목록 = node_modules 원본", () => {
  const origin: Record<string, string> = {
    "pdf.worker.min.mjs": "legacy/build/pdf.worker.min.mjs",
  };
  for (const [rel, hash] of Object.entries(manifest.files)) {
    const pub = read(`public/pdfjs/${rel}`);
    assert.equal(sha(pub), hash, `public/pdfjs/${rel} 가 목록과 다름`);
    const src = `node_modules/pdfjs-dist/${origin[rel] ?? rel}`;
    assert.ok(existsSync(root + src), `${src} 없음`);
    assert.equal(sha(read(src)), hash, `${rel} 가 설치된 pdfjs-dist 와 다름 — npm run pdfjs:copy`);
  }
});

test("글꼴 없는 한글 PDF·표준 글꼴·이미지 해독 대체본·라이선스가 있다", () => {
  for (const rel of [
    "cmaps/UniKS-UCS2-H.bcmap",
    "cmaps/KSCms-UHC-H.bcmap",
    "cmaps/KSC-EUC-H.bcmap",
    "cmaps/Adobe-Korea1-UCS2.bcmap",
    "cmaps/LICENSE",
    "standard_fonts/FoxitSerif.pfb",
    "standard_fonts/LiberationSans-Regular.ttf",
    "wasm/openjpeg_nowasm_fallback.js",
    "wasm/jbig2_nowasm_fallback.js",
    "LICENSE",
  ]) {
    assert.ok(manifest.files[rel], `${rel} 빠짐`);
  }
  assert.ok(!Object.keys(manifest.files).some((f) => f.endsWith(".wasm")), "CSP 상 wasm 은 못 쓰므로 싣지 않음");
});

test("자산 주소는 같은 출처 /pdfjs/", () => {
  assert.equal(PDFJS_ASSET_BASE, "/pdfjs/");
  const u = pdfjsAssetUrls("https://mathocr.ai.kr/convert?x=1");
  assert.deepEqual(u, {
    workerSrc: "https://mathocr.ai.kr/pdfjs/pdf.worker.min.mjs",
    cMapUrl: "https://mathocr.ai.kr/pdfjs/cmaps/",
    standardFontDataUrl: "https://mathocr.ai.kr/pdfjs/standard_fonts/",
    wasmUrl: "https://mathocr.ai.kr/pdfjs/wasm/",
  });
});

test("쪽 픽셀 크기 = pypdfium2 ceil(pt × dpi/72)", () => {
  // A4 595.276×841.89pt
  assert.deepEqual(pdfPixelSize(595.276, 841.89, 150), { width: 1241, height: 1754 });
  assert.deepEqual(pdfPixelSize(595.276, 841.89, 300), { width: 2481, height: 3508 });
  // 정수로 떨어지면 올리지 않음(72pt = 1인치 → 150px)
  assert.deepEqual(pdfPixelSize(72, 144, 150), { width: 150, height: 300 });
});
