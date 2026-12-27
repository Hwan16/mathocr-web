// 웹 오픈소스 고지 목록 만들기 — `npm run oss:list` → src/lib/oss/licenses.json (/open-source 가 읽는다).
//
// 손으로 적지 않고 실제로 내려가는 것을 센다:
//  ① 브라우저 묶음: OSS_SOURCEMAPS=1 로 next build → .next/static 소스맵의 원본 경로 중 node_modules
//  ② 소스맵이 없는 파일: Next 의 구형 브라우저 보완 파일(polyfill-nomodule) 안의 라이브러리
//  ③ CSS 로 가져오는 패키지(글꼴·Tailwind): src 의 import
//  ④ 묶음 밖 정적 파일: public/pdfjs (manifest.json)
//  ⑤ 저장소에 담아 둔 남의 자료: 아이콘 데이터
//
// 언제 다시 돌리나: 화면에 새 라이브러리를 쓰거나, 의존성 버전을 올리거나, 브랜치를 합쳐 화면이 늘었을 때.
//   npm run oss:list                 빌드부터 한다. 빌드에는 가짜 환경값을 넣는다(운영 키 불필요).
//   npm run oss:list -- --skip-build 이미 소스맵 빌드가 있을 때
// 끝나면 src/lib/oss/licenses.json 의 변경분을 커밋한다.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT = "src/lib/oss/licenses.json";
const LICENSE_FILE = /^(licen[cs]e|copying|notice|copyright)([._-].*)?$/i;
const COMPILED = "node_modules/next/dist/compiled/";
/** pdf.js 가 소스맵에 적는 자기 원본 경로의 머리 */
const PDFJS_SOURCE_PREFIX = "webpack://pdf.js/";

/** 패키지에 원문 파일이 없을 때 쓰는 원문(scripts/oss-texts/, 각 프로젝트 저장소에서 그대로 옮김) */
const FALLBACK_TEXTS = { pretendard: "pretendard.txt" };

/** Next 가 구형 브라우저에만 내려보내는 파일 — 소스맵이 없어 안에 든 것을 여기 적는다 */
const POLYFILL = "node_modules/next/dist/build/polyfills/polyfill-nomodule.js";
const POLYFILL_PARTS = [
  { name: "core-js", license: "MIT", homepage: "https://github.com/zloirock/core-js", version: /version:"([\d.]+)",mode:"global"/ },
  { name: "whatwg-fetch", license: "MIT", homepage: "https://github.com/JakeChampion/fetch" },
  { name: "object-assign", license: "MIT", homepage: "https://github.com/sindresorhus/object-assign" },
];

/** public/pdfjs 의 묶음. manifest 의 모든 파일은 정확히 한 묶음에 들어가야 한다(아니면 멈춘다). */
const PDFJS_GROUPS = [
  {
    name: "PDF.js (pdfjs-dist) 작업 스레드 — pdf.worker.min.mjs",
    license: "Apache-2.0",
    homepage: "https://github.com/mozilla/pdf.js",
    match: /^(pdf\.worker\.min\.mjs|LICENSE)$/,
  },
  {
    name: "PDF.js 문자표 (cmaps)",
    license: "BSD-3-Clause",
    homepage: "https://github.com/adobe-type-tools/cmap-resources",
    match: /^cmaps\//,
  },
  {
    name: "PDF.js 표준 글꼴 (standard_fonts) — Foxit",
    license: "BSD-3-Clause",
    homepage: "https://pdfium.googlesource.com/pdfium/",
    match: /^standard_fonts\/(Foxit|LICENSE_FOXIT)/,
  },
  {
    name: "PDF.js 표준 글꼴 (standard_fonts) — Liberation",
    license: "GPL-2.0 (글꼴 예외 조항)",
    homepage: "https://github.com/liberationfonts",
    match: /^standard_fonts\/(Liberation|LICENSE_LIBERATION)/,
  },
  {
    name: "PDF.js 이미지 해독기 (JavaScript 대체본)",
    license: "BSD·MIT·Apache-2.0 (구성 요소별 원문)",
    homepage: "https://github.com/mozilla/pdf.js",
    match: /^wasm\//,
  },
];

/** 패키지 매니저를 거치지 않고 저장소에 담은 남의 자료. 파일이 있을 때만 싣는다. */
const VENDORED = [
  {
    source: "src/lib/solar-icons.json",
    name: "Solar Icons (아이콘 일부)",
    license: "CC-BY-4.0",
    homepage: "https://www.figma.com/community/file/1166831539721848736",
    text: [
      "Solar Icon Set by 480 Design",
      "https://www.figma.com/community/file/1166831539721848736",
      "",
      "Licensed under Creative Commons Attribution 4.0 International (CC BY 4.0)",
      "https://creativecommons.org/licenses/by/4.0/",
      "",
      "This website includes a subset of the icons.",
    ].join("\n"),
  },
];

const readText = (file) =>
  readFileSync(file, "utf8").replace(/\r\n?/g, "\n").replace(/[ \t\f]+$/gm, "").replace(/^\n+|\n+$/g, "");

const byName = (a, b) => {
  const x = `${a.name} ${a.version}`.toLowerCase();
  const y = `${b.name} ${b.version}`.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
};

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

export function sourcesFromMap(map) {
  if (Array.isArray(map.sections)) return map.sections.flatMap((section) => sourcesFromMap(section.map ?? {}));
  return map.sources ?? [];
}

/** 소스맵의 원본 경로 → 그 파일이 속한 패키지 폴더("node_modules/…"). 우리 코드면 null. */
export function packageDirFromSource(source) {
  // pdf.js(pdfjs-dist)는 자기 소스맵(pdf.mjs.map)이 묶음 소스맵에 합쳐져 원본 경로가 `webpack://pdf.js/./src/…` 로 나온다 —
  // node_modules 가 없어 아래 규칙으로는 못 잡는다. 그 안에 든 core-js 사본(`webpack://pdf.js/./node_modules/core-js/…`)도
  // 설치된 패키지가 아니라 pdf.js 묶음의 일부라 같이 pdfjs-dist 로 센다(안 그러면 설치되지 않은 core-js 로 경고가 수백 줄 난다).
  if (source.startsWith(PDFJS_SOURCE_PREFIX)) return "node_modules/pdfjs-dist";
  const start = source.indexOf("node_modules/");
  if (start === -1) return null;
  const parts = source.slice(start).split("/");
  const dir = [];
  let i = 0;
  const takeName = () => {
    const name = parts.slice(i, i + (parts[i]?.startsWith("@") ? 2 : 1));
    i += name.length;
    return name;
  };
  while (parts[i] === "node_modules") {
    i += 1;
    dir.push("node_modules", ...takeName());
  }
  // Next 안에 통째로 들어 있는 남의 패키지(React 등)는 따로 센다
  if (dir.join("/").endsWith("node_modules/next") && parts[i] === "dist" && parts[i + 1] === "compiled") {
    i += 2;
    dir.push("dist", "compiled", ...takeName());
  }
  return dir.join("/");
}

/** package.json 에 적힌 주소들 → http(s) 주소. 그 밖의 형식은 버린다(화면에 링크로 나간다). */
function toWebUrl(raw) {
  if (!raw) return "";
  let url = raw
    .replace(/^git\+/, "")
    .replace(/^git:\/\//, "https://")
    .replace(/^ssh:\/\/git@/, "https://")
    .replace(/\.git(?=$|#)/, "")
    .replace(/^github:/, "https://github.com/");
  if (/^[\w.-]+\/[\w.-]+$/.test(url)) url = `https://github.com/${url}`;
  return /^https?:\/\//.test(url) ? url : "";
}

const repositoryUrl = (pkg) => toWebUrl(typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url);

const webUrl = (pkg) => toWebUrl(pkg.homepage) || repositoryUrl(pkg);

function licenseName(pkg, texts) {
  const declared =
    typeof pkg.license === "string" ? pkg.license : pkg.license?.type ?? pkg.licenses?.map((l) => l.type).join(" OR ");
  if (declared) return declared;
  const body = texts.map((t) => t.text).join("\n");
  if (/Permission is hereby granted, free of charge/.test(body)) return "MIT";
  if (/Apache License/.test(body)) return "Apache-2.0";
  return "원문 참조";
}

const fallbackText = (file) => ({ file: "LICENSE", text: readText(path.join(SCRIPT_DIR, "oss-texts", file)) });

const readPackage = (folder) => JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8"));

const licenseTexts = (folder) =>
  readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && LICENSE_FILE.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1))
    .map((file) => ({ file, text: readText(path.join(folder, file)) }));

/** 한 저장소에서 여러 패키지를 내는 곳(supabase-js 등)은 원문을 일부에만 담기도 한다 — 형제 것을 빌린다 */
function siblingTexts(root, pkg) {
  const repository = repositoryUrl(pkg).toLowerCase();
  const modules = path.join(root, "node_modules");
  if (!repository || !existsSync(modules)) return null;
  const folders = readdirSync(modules).sort().flatMap((name) =>
    name.startsWith("@") ? readdirSync(path.join(modules, name)).sort().map((sub) => `${name}/${sub}`) : [name]
  );
  for (const name of folders) {
    const folder = path.join(modules, name);
    if (name === pkg.name || !existsSync(path.join(folder, "package.json"))) continue;
    const other = readPackage(folder);
    if (repositoryUrl(other).toLowerCase() !== repository || other.license !== pkg.license) continue;
    const texts = licenseTexts(folder);
    if (texts.length) return { name: other.name, texts };
  }
  return null;
}

function describePackage(root, dir) {
  const folder = path.join(root, dir);
  const pkg = readPackage(folder);
  const compiled = dir.startsWith(COMPILED);
  const name = compiled ? dir.slice(COMPILED.length) : (pkg.name ?? dir.split("node_modules/").pop());
  let note = compiled ? "Next.js에 포함된 사본" : "";
  let texts = licenseTexts(folder);
  if (texts.length === 0 && FALLBACK_TEXTS[name]) texts = [fallbackText(FALLBACK_TEXTS[name])];
  if (texts.length === 0) {
    const sibling = siblingTexts(root, pkg);
    if (sibling) {
      texts = sibling.texts;
      note = `원문은 같은 저장소의 ${sibling.name} 패키지 것`;
    }
  }
  return {
    name,
    version: pkg.version ?? "",
    license: licenseName(pkg, texts),
    homepage: webUrl(pkg),
    dir,
    ...(note ? { note } : {}),
    texts,
  };
}

/** src 가 CSS 로 가져오는 패키지(글꼴·Tailwind) — 자바스크립트 소스맵에는 안 나온다 */
function cssPackageDirs(root) {
  const found = new Set();
  for (const file of walk(path.join(root, "src")).filter((f) => /\.(tsx?|jsx?|css)$/.test(f))) {
    const pattern = file.endsWith(".css")
      ? /@import\s+(?:url\()?["']([^"')]+)["']/g
      : /^\s*import\s+["']([^"']+\.css)["']/gm;
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(pattern)) {
      if (/^(\.|\/|@\/|https?:)/.test(specifier)) continue;
      const name = specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
      if (existsSync(path.join(root, "node_modules", name, "package.json"))) found.add(`node_modules/${name}`);
    }
  }
  return found;
}

function bundleDirs(root, maps, warnings) {
  const dirs = new Set();
  for (const map of maps) {
    for (const source of sourcesFromMap(JSON.parse(readFileSync(map, "utf8")))) {
      let dir = packageDirFromSource(source);
      if (!dir) continue;
      const installed = (d) => existsSync(path.join(root, d, "package.json"));
      if (!installed(dir) && dir.startsWith(COMPILED)) dir = "node_modules/next";
      if (installed(dir)) dirs.add(dir);
      else warnings.push(`패키지를 찾지 못함: ${source}`);
    }
  }
  return dirs;
}

/** 소스맵 없는 묶음 파일 — 아는 것(polyfill)은 목록에 넣고, 모르는 것은 알린다 */
function unmappedParts(root, files, warnings) {
  const polyfillPath = path.join(root, POLYFILL);
  const polyfill = existsSync(polyfillPath) ? readFileSync(polyfillPath, "utf8") : null;
  const parts = [];
  for (const file of files) {
    // Next 가 만드는 경로 목록 파일(_buildManifest 등)은 남의 코드가 아니다
    if (!file.endsWith(".js") || /[\\/]_\w*Manifest\.js$/.test(file)) continue;
    const code = readFileSync(file, "utf8");
    if (code.includes("//# sourceMappingURL=")) continue;
    if (polyfill !== null && code === polyfill) {
      for (const part of POLYFILL_PARTS) {
        parts.push({
          name: part.name,
          version: (part.version && code.match(part.version)?.[1]) || "",
          license: part.license,
          homepage: part.homepage,
          note: "구형 브라우저 보완 파일(Next.js)에 포함",
          texts: [fallbackText(`${part.name}.txt`)],
        });
      }
    } else {
      warnings.push(`소스맵이 없어 안을 확인하지 못한 묶음 파일: ${path.basename(file)}`);
    }
  }
  return parts;
}

function pdfjsAssets(root) {
  const manifestPath = path.join(root, "public/pdfjs/manifest.json");
  if (!existsSync(manifestPath)) return [];
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const all = Object.keys(manifest.files);
  const unknown = all.filter((file) => PDFJS_GROUPS.filter((g) => g.match.test(file)).length !== 1);
  if (unknown.length) {
    throw new Error(`public/pdfjs 에 어느 묶음인지 모르는 파일이 있습니다(PDFJS_GROUPS 를 고치세요): ${unknown.join(", ")}`);
  }
  return PDFJS_GROUPS.flatMap((group) => {
    const files = all.filter((file) => group.match.test(file));
    if (files.length === 0) return [];
    const licenses = files.filter((file) => /(^|\/)LICENSE/.test(file));
    // 작업 스레드의 LICENSE 는 pdf.js 전체의 것이라 늘 있어야 한다. 다른 묶음도 원문 없이는 내보내지 않는다.
    if (licenses.length === 0) throw new Error(`라이선스 파일이 없습니다: ${group.name}`);
    return [
      {
        name: group.name,
        package: manifest.package,
        version: manifest.version,
        license: group.license,
        homepage: group.homepage,
        note: `/pdfjs/ 에서 내려받는 파일 ${files.length - licenses.length}개`,
        files: licenses.map((file) => ({ name: file, href: `/pdfjs/${file}` })),
        texts: licenses.map((file) => ({ file, text: readText(path.join(root, "public/pdfjs", file)) })),
      },
    ];
  });
}

function vendoredAssets(root) {
  return VENDORED.filter((item) => existsSync(path.join(root, item.source))).map((item) => ({
    name: item.name,
    version: "",
    license: item.license,
    homepage: item.homepage,
    files: [],
    texts: [{ file: "저작자 표시", text: item.text }],
  }));
}

export function buildLicenseData({ root, staticDir }) {
  const warnings = [];
  const files = walk(staticDir);
  const maps = files.filter((file) => file.endsWith(".map"));
  if (maps.length === 0) {
    throw new Error(`소스맵이 없습니다(${staticDir}) — OSS_SOURCEMAPS=1 로 빌드해야 합니다: npm run oss:list`);
  }
  const dirs = new Set([...bundleDirs(root, maps, warnings), ...cssPackageDirs(root)]);
  const entries = [...dirs].sort().map((dir) => describePackage(root, dir));
  entries.push(...unmappedParts(root, files, warnings));

  // 같은 이름·버전이 여러 자리에 깔려 있으면 한 번만
  const unique = new Map();
  for (const entry of entries) unique.set(`${entry.name}@${entry.version}`, entry);
  const packages = [...unique.values()].sort(byName);
  for (const entry of packages) {
    if (entry.texts.length === 0) warnings.push(`라이선스 원문 파일이 없음: ${entry.name}@${entry.version} (${entry.license})`);
  }

  return {
    data: {
      note: "scripts/oss-list.mjs 가 만든 파일 — 손으로 고치지 않음. 다시 만들기: npm run oss:list",
      packages,
      assets: [...pdfjsAssets(root), ...vendoredAssets(root)],
    },
    warnings,
  };
}

function build(root) {
  // /open-source 가 이 파일을 가져오므로, 처음 만드는 곳에서도 빌드가 되게 빈 목록을 먼저 둔다
  const output = path.join(root, OUTPUT);
  if (!existsSync(output)) {
    mkdirSync(path.dirname(output), { recursive: true });
    writeFileSync(output, `${JSON.stringify({ packages: [], assets: [] })}\n`);
  }
  const result = spawnSync(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "build"], {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      OSS_SOURCEMAPS: "1",
      NEXT_TELEMETRY_DISABLED: "1",
      // 목록을 만드는 빌드는 어떤 서비스에도 접속하지 않는다
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "oss-list",
      SUPABASE_SERVICE_ROLE_KEY: "oss-list",
    },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function main() {
  const root = path.resolve(SCRIPT_DIR, "..");
  if (!process.argv.includes("--skip-build")) build(root);
  const { data, warnings } = buildLicenseData({ root, staticDir: path.join(root, ".next/static") });
  mkdirSync(path.dirname(path.join(root, OUTPUT)), { recursive: true });
  writeFileSync(path.join(root, OUTPUT), `${JSON.stringify(data, null, 1)}\n`);
  console.log(`${OUTPUT}: 패키지 ${data.packages.length}개 + 정적 자료 ${data.assets.length}묶음`);
  for (const warning of warnings) console.warn(`⚠ ${warning}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
