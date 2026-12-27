// pdf.js 정적 파일을 같은 출처(public/pdfjs/)로 복사한다 — 웹 변환(W7) 쪽 그리기용.
//
// 왜 복사하나: CSP(next.config.ts)가 외부 CDN·blob worker·WebAssembly 컴파일을 막는다. 그래서
//   worker·cmaps(글꼴이 내장되지 않은 한글 PDF를 그리려면 필수)·표준 글꼴·이미지 해독 JS 대체본을
//   우리 도메인에서 내려준다.
// 언제 돌리나: **pdfjs-dist 버전을 올릴 때마다**(npm i pdfjs-dist@x.y.z --save-exact 직후)
//   `npm run pdfjs:copy` → public/pdfjs 변경분을 함께 커밋. worker 와 본체 버전이 다르면 PDF 가 열리지 않는다.
//   `npm run test:webconvert-browser` 의 pdfjs-assets 시험이 버전·파일 해시 불일치를 잡는다.
//
// 실행: node scripts/copy-pdfjs-assets.mjs

import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "pdfjs-dist");
const dest = join(root, "public", "pdfjs");

if (!existsSync(join(src, "package.json"))) {
  console.error("node_modules/pdfjs-dist 가 없습니다 — npm ci 먼저");
  process.exit(1);
}
const version = JSON.parse(readFileSync(join(src, "package.json"), "utf-8")).version;

// [원본 상대 경로, public/pdfjs 안 경로]
const files = [
  ["legacy/build/pdf.worker.min.mjs", "pdf.worker.min.mjs"],
  ["LICENSE", "LICENSE"],
];
const dirs = [
  ["cmaps", "cmaps", () => true],
  ["standard_fonts", "standard_fonts", () => true],
  // wasm 은 CSP 로 못 쓰므로(useWasm:false) JS 대체본과 라이선스만
  ["wasm", "wasm", (name) => name.endsWith("_nowasm_fallback.js") || name.startsWith("LICENSE")],
];

rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
for (const [from, to] of files) cpSync(join(src, from), join(dest, to));
for (const [from, to, keep] of dirs) {
  mkdirSync(join(dest, to), { recursive: true });
  for (const name of readdirSync(join(src, from))) {
    if (statSync(join(src, from, name)).isFile() && keep(name)) cpSync(join(src, from, name), join(dest, to, name));
  }
}

const manifest = { package: "pdfjs-dist", version, note: "scripts/copy-pdfjs-assets.mjs 가 만든 파일 — 손으로 고치지 않음", files: {} };
const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
let total = 0;
for (const p of walk(dest).sort()) {
  const rel = relative(dest, p).split("\\").join("/");
  const buf = readFileSync(p);
  total += buf.length;
  manifest.files[rel] = createHash("sha256").update(buf).digest("hex");
}
writeFileSync(join(dest, "manifest.json"), JSON.stringify(manifest, null, 1) + "\n");
console.log(`public/pdfjs ← pdfjs-dist ${version}: 파일 ${Object.keys(manifest.files).length}개, ${(total / 1024 / 1024).toFixed(2)}MB`);
