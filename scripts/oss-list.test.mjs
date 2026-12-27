// 웹 오픈소스 고지 목록 도구(oss-list.mjs) 시험 — `npm run test:oss`. 빌드는 하지 않고 가짜 소스맵을 만든다.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildLicenseData, packageDirFromSource, sourcesFromMap } from "./oss-list.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => JSON.parse(readFileSync(path.join(ROOT, file), "utf8"));

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "oss-list-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(root, file, content) {
  const target = path.join(root, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, typeof content === "string" ? content : JSON.stringify(content));
}

/** sources 를 담은 가짜 브라우저 묶음 하나 */
function fakeBundle(dir, sources) {
  write(dir, "chunks/a.js", "x();\n//# sourceMappingURL=a.js.map");
  write(dir, "chunks/a.js.map", { version: 3, sources });
  return dir;
}

const names = (data) => data.packages.map((p) => p.name);
const project = (name) => `turbopack:///[project]/node_modules/${name}`;

test("소스맵의 원본 목록 — 일반형과 구획(sections)형", () => {
  assert.deepEqual(sourcesFromMap({ sources: ["a", "b"] }), ["a", "b"]);
  assert.deepEqual(sourcesFromMap({ sections: [{ map: { sources: ["a"] } }, { map: { sections: [{ map: { sources: ["b"] } }] } }] }), ["a", "b"]);
  assert.deepEqual(sourcesFromMap({}), []);
});

test("원본 경로 → 패키지 폴더", () => {
  const dir = packageDirFromSource;
  assert.equal(dir(project("temml/dist/temml.mjs")), "node_modules/temml");
  assert.equal(dir("../../../node_modules/@next/third-parties/dist/google/ga.js"), "node_modules/@next/third-parties");
  assert.equal(dir(project("a/node_modules/@b/c/index.js")), "node_modules/a/node_modules/@b/c");
  assert.equal(dir(project("next/dist/compiled/react-dom/cjs/x.js")), "node_modules/next/dist/compiled/react-dom");
  assert.equal(dir(project("next/dist/compiled/@next/font/x.js")), "node_modules/next/dist/compiled/@next/font");
  assert.equal(dir(project("next/dist/client/app-index.js")), "node_modules/next");
  assert.equal(dir("turbopack:///[project]/src/lib/x.ts"), null);
  assert.equal(dir("turbopack:///[turbopack]/browser/runtime/base/runtime-base.ts"), null);
  // pdf.js 는 자기 소스맵(pdf.mjs.map)이 묶음에 합쳐져 원본 경로가 `webpack://pdf.js/…` 로 나온다(node_modules 가 없다)
  assert.equal(dir("webpack://pdf.js/./src/display/api.js"), "node_modules/pdfjs-dist");
  assert.equal(dir("webpack://pdf.js/webpack/runtime/define property getters"), "node_modules/pdfjs-dist");
  // 그 안에 들어 있는 core-js 사본도 pdf.js 묶음의 일부다(설치된 core-js 가 아니다)
  assert.equal(dir("webpack://pdf.js/./node_modules/core-js/modules/es.set.union.v2.js"), "node_modules/pdfjs-dist");
  // 다른 이름의 webpack 소스는 건드리지 않는다
  assert.equal(dir("webpack://other/./src/x.js"), null);
});

test("pdf.js 가 자기 소스맵(webpack://pdf.js/…)으로만 묶음에 있어도 pdfjs-dist 를 잡고, 그 안의 core-js 사본으로 경고를 내지 않는다", (t) => {
  const staticDir = fakeBundle(tempDir(t), [
    "webpack://pdf.js/./src/display/api.js",
    "webpack://pdf.js/./node_modules/core-js/internals/a-string.js",
    "webpack://pdf.js/webpack/bootstrap",
    project("temml/dist/temml.mjs"),
  ]);
  const { data, warnings } = buildLicenseData({ root: ROOT, staticDir });
  const entry = data.packages.find((p) => p.name === "pdfjs-dist");
  assert.ok(entry, "pdfjs-dist 빠짐");
  assert.equal(entry.version, read("node_modules/pdfjs-dist/package.json").version);
  assert.equal(entry.license, "Apache-2.0");
  assert.ok(entry.texts.some((x) => x.text.includes("Apache License")), "pdfjs-dist 라이선스 원문이 없음");
  assert.deepEqual(warnings.filter((w) => w.includes("core-js") || w.includes("pdf.js")), [], "pdf.js 안의 사본 때문에 경고가 나면 진짜 경고가 묻힌다");
});

test("묶음에 pdfjs-dist·fflate·temml 이 있으면 라이선스 원문과 함께 잡는다", (t) => {
  const staticDir = fakeBundle(tempDir(t), [
    project("pdfjs-dist/legacy/build/pdf.mjs"),
    project("fflate/esm/browser.js"),
    project("temml/dist/temml.mjs"),
    "turbopack:///[project]/src/app/page.tsx",
  ]);
  const { data } = buildLicenseData({ root: ROOT, staticDir });
  for (const name of ["pdfjs-dist", "fflate", "temml"]) {
    const entry = data.packages.find((p) => p.name === name);
    assert.ok(entry, `${name} 빠짐`);
    assert.equal(entry.version, read(`node_modules/${name}/package.json`).version);
    assert.ok(entry.license, `${name} 라이선스 이름 없음`);
    assert.ok(entry.texts.some((x) => x.text.length > 200), `${name} 원문 없음`);
  }
});

test("묶음에 없는 패키지는 넣지 않고, CSS 로 가져오는 글꼴·Tailwind 는 넣는다", (t) => {
  const staticDir = fakeBundle(tempDir(t), [project("temml/dist/temml.mjs")]);
  const { data } = buildLicenseData({ root: ROOT, staticDir });
  assert.ok(!names(data).includes("fflate"));
  assert.ok(!names(data).includes("pdfjs-dist"));
  for (const name of ["pretendard", "tailwindcss"]) {
    const entry = data.packages.find((p) => p.name === name);
    assert.ok(entry?.texts.length, `${name} 원문 없음`);
  }
});

test("public/pdfjs 의 파일과 라이선스가 하나도 빠지지 않는다", (t) => {
  const staticDir = fakeBundle(tempDir(t), [project("temml/dist/temml.mjs")]);
  const { data } = buildLicenseData({ root: ROOT, staticDir });
  const pdfjs = data.assets.filter((a) => a.package === "pdfjs-dist");
  const hrefs = new Set(pdfjs.flatMap((a) => a.files.map((f) => f.href)));
  const licenses = [".", "cmaps", "standard_fonts", "wasm"].flatMap((folder) =>
    readdirSync(path.join(ROOT, "public/pdfjs", folder))
      .filter((n) => n.startsWith("LICENSE"))
      .map((n) => path.posix.join(folder, n))
  );
  assert.ok(licenses.length >= 8, "pdf.js 라이선스 파일을 찾지 못함");
  const shown = pdfjs.flatMap((a) => a.texts.map((x) => x.file));
  for (const file of licenses) {
    assert.ok(shown.includes(file), `${file} 원문이 목록에 없음`);
    assert.ok(hrefs.has(`/pdfjs/${file}`), `${file} 링크가 없음`);
  }
  assert.ok(pdfjs.some((a) => /cmaps/.test(a.name)), "cmaps 항목 없음");
  assert.ok(pdfjs.some((a) => /standard_fonts/.test(a.name)), "standard_fonts 항목 없음");
  assert.ok(pdfjs.every((a) => a.version === read("public/pdfjs/manifest.json").version));
});

test("같은 패키지의 두 버전은 따로, 라이선스 파일이 없는 패키지는 이름만 남기고 알린다", (t) => {
  const root = tempDir(t);
  write(root, "node_modules/a/package.json", { name: "a", version: "1.0.0", license: "MIT" });
  write(root, "node_modules/a/LICENSE", "a 의 원문");
  write(root, "node_modules/b/package.json", { name: "b", version: "3.0.0", license: "ISC", repository: { url: "git+https://github.com/x/b.git" } });
  write(root, "node_modules/b/node_modules/a/package.json", { name: "a", version: "2.0.0", license: "MIT" });
  write(root, "node_modules/b/node_modules/a/license.md", "a 의 옛 원문");
  write(root, "node_modules/b/node_modules/a/NOTICE", "고지");
  const staticDir = fakeBundle(path.join(root, "static"), [
    project("a/index.js"),
    project("b/index.js"),
    project("b/node_modules/a/index.js"),
  ]);
  const { data, warnings } = buildLicenseData({ root, staticDir });
  assert.deepEqual(
    data.packages.map((p) => `${p.name}@${p.version}`),
    ["a@1.0.0", "a@2.0.0", "b@3.0.0"]
  );
  assert.deepEqual(data.packages[1].texts.map((x) => x.file), ["license.md", "NOTICE"]);
  assert.deepEqual(data.packages[2].texts, []);
  assert.equal(data.packages[2].homepage, "https://github.com/x/b");
  assert.ok(warnings.some((w) => w.includes("b@3.0.0")), warnings.join("\n"));
});

test("원문 파일이 없으면 같은 저장소에서 같은 라이선스로 나온 설치 패키지의 원문을 빌리고 출처를 적는다", (t) => {
  const root = tempDir(t);
  const repository = { url: "git+https://github.com/x/mono.git" };
  write(root, "node_modules/@x/web/package.json", { name: "@x/web", version: "1.0.0", license: "MIT", repository });
  write(root, "node_modules/@x/core/package.json", { name: "@x/core", version: "1.0.0", license: "MIT", repository: "x/mono" });
  write(root, "node_modules/@x/core/LICENSE", "공통 원문");
  // 같은 저장소라도 라이선스가 다르면 빌리지 않는다
  write(root, "node_modules/other/package.json", { name: "other", version: "1.0.0", license: "Apache-2.0", repository });
  const staticDir = fakeBundle(path.join(root, "static"), [project("@x/web/index.js"), project("other/index.js")]);
  const { data, warnings } = buildLicenseData({ root, staticDir });
  const web = data.packages.find((p) => p.name === "@x/web");
  assert.deepEqual(web.texts, [{ file: "LICENSE", text: "공통 원문" }]);
  assert.match(web.note, /@x\/core/);
  assert.deepEqual(data.packages.find((p) => p.name === "other").texts, []);
  assert.deepEqual(warnings.filter((w) => w.includes("@x/web")), []);
});

test("소스맵이 하나도 없으면 빈 목록을 만들지 않고 멈춘다", (t) => {
  const staticDir = tempDir(t);
  write(staticDir, "chunks/a.js", "x();");
  assert.throws(() => buildLicenseData({ root: ROOT, staticDir }), /소스맵/);
  assert.throws(() => buildLicenseData({ root: ROOT, staticDir: path.join(staticDir, "없는-폴더") }), /소스맵/);
});

test("저장소에 담긴 목록이 지금 설치본과 맞는다(어긋나면 npm run oss:list)", () => {
  const file = "src/lib/oss/licenses.json";
  assert.ok(existsSync(path.join(ROOT, file)), `${file} 없음`);
  const data = read(file);
  // pdfjs-dist: /convert 가 PDF.js 본체를 묶음에 싣는다(load-document.ts → pdf-render.ts) — 자산 항목(작업 스레드·글꼴)과 별개로 본체도 있어야 한다
  for (const name of ["next", "react", "temml", "pretendard", "tailwindcss", "iconify-icon", "pdfjs-dist"]) {
    assert.ok(names(data).includes(name), `${name} 빠짐`);
  }
  for (const entry of data.packages.filter((p) => p.dir && p.version)) {
    const installed = path.join(ROOT, entry.dir, "package.json");
    assert.ok(existsSync(installed), `${entry.name}: 설치되어 있지 않음`);
    assert.equal(entry.version, read(`${entry.dir}/package.json`).version, `${entry.name} 버전이 다름 — npm run oss:list`);
  }
  assert.deepEqual(data.packages.filter((p) => p.texts.length === 0).map((p) => p.name), [], "라이선스 원문이 없는 항목");
  const assets = data.assets.map((a) => a.name).join("\n");
  for (const word of [/cmaps/, /standard_fonts/, /pdf\.worker/, /Solar/]) assert.match(assets, word);
  const version = read("public/pdfjs/manifest.json").version;
  for (const asset of data.assets.filter((a) => a.package === "pdfjs-dist")) assert.equal(asset.version, version);
});
