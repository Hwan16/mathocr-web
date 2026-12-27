// 서버 전용 경계 (W16·관문 2) — 비밀 키·지시문·서비스 권한을 다루는 서버 코드는 브라우저 번들에
// 들어가면 안 된다. `server-only` 패키지(의존성 추가) 대신, 브라우저에서 도는 파일에서 import 를
// 끝까지 따라가 닿는지 본다. 화면과 함께 쓸 타입·상수는 서버 전용이 아닌 파일에 둔다.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SRC = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));

// src 기준 경로. 끝이 '/' 면 폴더 전체, '*' 는 파일 이름의 일부
const SERVER_ONLY = [
  "lib/ocr/*-call.ts",
  "lib/web-convert/server/",
  "lib/web-convert/parse-problem.ts",
  "lib/ocr-prompts.ts",
  "lib/ocr-claude.ts",
  "lib/ocr-guard.ts",
  "lib/explain-prompt.ts",
  "lib/supabase/admin.ts",
  "lib/supabase/server.ts",
  "lib/supabase/auth-helper.ts",
  "lib/supabase/cookie-auth.ts",
  "lib/supabase/credit-guard.ts",
  "lib/service-flags.ts",
  "lib/provider-outage-store.ts",
  "lib/rate-limit.ts",
  "lib/datacenter-ip.ts",
  "lib/datacenter-ranges.ts",
  "lib/email-ledger.ts",
];

// "use client" 표시가 없어도 브라우저(워커 포함)에서 도는 폴더
const BROWSER_DIRS = ["lib/web-convert/browser", "lib/hwpx"];
const USE_CLIENT = /^﻿?(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*["']use client["']/;
// 타입만 가져오는 import·export 는 번들에 남지 않는다
const TYPE_ONLY = /\b(?:import|export)\s+type\s+(?:\{[^}]*\}|\*(?:\s+as\s+\w+)?|\w+)\s*from\s*["'][^"']+["']/g;
// from "…" · import "…" · import("…") · require("…") · new URL("…", …)(워커) 중 우리 파일을 가리키는 것
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\bnew URL\(\s*)["']((?:@\/|\.{1,2}\/)[^"']+)["']/g;

const relative = (src: string, file: string) => path.relative(src, file).replaceAll("\\", "/");

function matches(pattern: string, file: string): boolean {
  if (pattern.endsWith("/")) return file.startsWith(pattern);
  return new RegExp(`^${pattern.replaceAll(".", "\\.").replace("*", "[^/]+")}$`).test(file);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "test-support" ? [] : sourceFiles(full);
    return /\.(ts|tsx|js|jsx|mjs)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [full] : [];
  });
}

function resolveImport(src: string, from: string, specifier: string): string | null {
  const base = specifier.startsWith("@/")
    ? path.join(src, specifier.slice(2))
    : path.resolve(path.dirname(from), specifier);
  // TypeScript 는 "./x.js" 라고 쓰고 x.ts·x.tsx 를 가리킬 수 있다
  const stem = base.replace(/\.(js|jsx|mjs)$/, "");
  const candidates = [
    base,
    ...(stem === base ? [] : [`${stem}.ts`, `${stem}.tsx`]),
    ...[".ts", ".tsx", ".js", ".mjs"].map((ext) => base + ext),
    ...["index.ts", "index.tsx"].map((name) => path.join(base, name)),
  ];
  return candidates.find((file) => existsSync(file) && statSync(file).isFile()) ?? null;
}

/** roots 에서 닿는 서버 전용 파일을 "거쳐 온 경로"로 돌려준다. */
function serverOnlyChains(src: string, roots: string[]): string[] {
  const queue = roots.map((file) => [file]);
  const seen = new Set(roots);
  const found: string[] = [];
  while (queue.length > 0) {
    const chain = queue.shift()!;
    const file = chain[chain.length - 1];
    if (SERVER_ONLY.some((pattern) => matches(pattern, relative(src, file)))) {
      found.push(chain.map((step) => relative(src, step)).join(" → "));
      continue;
    }
    if (!/\.(ts|tsx|js|jsx|mjs)$/.test(file)) continue;
    for (const match of readFileSync(file, "utf8").replace(TYPE_ONLY, "").matchAll(SPECIFIER)) {
      const next = resolveImport(src, file, match[1]);
      if (next && !seen.has(next)) {
        seen.add(next);
        queue.push([...chain, next]);
      }
    }
  }
  return found;
}

function browserRoots(src: string): string[] {
  const dirs = BROWSER_DIRS.map((dir) => path.join(src, dir) + path.sep);
  return sourceFiles(src).filter(
    (file) => dirs.some((dir) => file.startsWith(dir)) || USE_CLIENT.test(readFileSync(file, "utf8"))
  );
}

test("브라우저에서 도는 코드는 서버 전용 모듈에 닿지 않는다", () => {
  const roots = browserRoots(SRC);
  // 대상이 비면 시험이 아무것도 안 본 채 통과한다
  assert.ok(roots.some((file) => file.endsWith(`${path.sep}page.tsx`)), "\"use client\" 화면을 찾지 못함");
  assert.ok(roots.some((file) => relative(SRC, file).startsWith(BROWSER_DIRS[0])), "브라우저 변환 코드를 찾지 못함");
  assert.deepEqual(serverOnlyChains(SRC, roots), []);
});

test("감시 목록은 실제 파일을 가리킨다(이름이 바뀌면 알 수 있게)", () => {
  const files = sourceFiles(SRC).map((file) => relative(SRC, file));
  for (const pattern of SERVER_ONLY) {
    assert.ok(files.some((file) => matches(pattern, file)), pattern);
  }
});

test("경계 검사 자체 확인 — 위반이 있는 가짜 트리에서는 잡는다", () => {
  const src = mkdtempSync(path.join(tmpdir(), "client-boundary-"));
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(src, file)), { recursive: true });
    writeFileSync(path.join(src, file), text);
  };
  try {
    write(
      "app/page.tsx",
      '"use client";\nimport { a } from "@/lib/helper";\nimport type { T } from "@/lib/ocr-guard";\nimport { b } from "@/lib/datacenter-ip";\n'
    );
    // 두 다리 건너 + ".js" 로 적은 경로
    write("lib/helper.ts", 'export * from "./web-convert/server/http.js";\n');
    write("lib/web-convert/server/http.ts", "export const a = 1;\n");
    write("lib/ocr-guard.ts", "export type T = string;\n");
    write("lib/datacenter-ip.ts", "export const b = 1;\n");
    write("lib/hwpx/make.ts", 'const load = () => import("../ocr/claude-call.ts");\n');
    write("lib/ocr/claude-call.ts", "export const c = 1;\n");

    assert.deepEqual(serverOnlyChains(src, browserRoots(src)).sort(), [
      "app/page.tsx → lib/datacenter-ip.ts",
      "app/page.tsx → lib/helper.ts → lib/web-convert/server/http.ts",
      "lib/hwpx/make.ts → lib/ocr/claude-call.ts",
    ]);
  } finally {
    rmSync(src, { recursive: true, force: true });
  }
});

test("경계 검사 자체 확인 — 서버 라우트에서는 *-call.ts 까지 따라간다", () => {
  const chains = serverOnlyChains(SRC, [path.join(SRC, "app/api/web-convert/detect/route.ts")]);
  assert.ok(chains.some((chain) => chain.endsWith("lib/ocr/gemini-layout-call.ts")), chains.join("\n"));
});
