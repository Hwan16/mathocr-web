// node:test 전용 모듈 로더 — 웹 변환 라우트 시험(routes.test.ts)이 Next 앱 라우트를 그대로 불러올 수 있게 한다.
// 앱 빌드·배포에는 쓰이지 않는다.
//
// 1) `@/…` 별칭을 src/ 아래 실제 파일로 바꾼다.
// 2) 바깥 세계에 닿는 모듈(Supabase·next/headers·장애 알림·가입 크레딧)을 stubs/ 의 가짜로 바꾼다.
//    인증(cookie-auth·auth-helper), 상한(rate-limit·ocr-guard), 라우트는 진짜를 쓴다 —
//    Redis·AI 공급자는 가짜 fetch 로 흉내 낸다(world.ts).
import { existsSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC_DIR = new URL("../../../../", import.meta.url);
const STUB_DIR = new URL("./stubs/", import.meta.url);

const STUB_BY_SPECIFIER = new Map([
  ["next/server", "next-server.mjs"],
  ["next/headers", "next-headers.mjs"],
  ["@supabase/supabase-js", "supabase-js.mjs"],
]);

const STUB_BY_TARGET = new Map(
  [
    ["lib/supabase/admin.ts", "supabase-admin.mjs"],
    ["lib/supabase/server.ts", "supabase-server.mjs"],
    ["lib/datacenter-ip.ts", "datacenter-ip.mjs"],
    ["lib/provider-outage-store.ts", "provider-outage-store.mjs"],
    ["lib/signup-credits.ts", "signup-credits.mjs"],
  ].map(([target, stub]) => [new URL(target, SRC_DIR).href, new URL(stub, STUB_DIR).href])
);

function resolveAlias(specifier) {
  const base = fileURLToPath(new URL(specifier.slice(2), SRC_DIR));
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return pathToFileURL(candidate).href;
  }
  return null;
}

/**
 * 확장자 없는 상대 경로(`./ai-solution`)는 번들러가 풀어 주지만 Node 는 못 푼다 — src/ 안에서만 .ts·.tsx·index.ts 를 찾아 준다.
 * 가입 라우트(plans.ts → ai-solution)처럼 그런 import 를 거치는 라우트를 시험하려고 둔 것. 확장자가 있거나 못 찾으면 원래대로 둔다.
 */
function resolveRelative(specifier, parentURL) {
  if (!/^\.\.?\//.test(specifier) || /\.[a-z0-9]+$/i.test(specifier) || !parentURL?.startsWith(SRC_DIR.href)) return null;
  const base = fileURLToPath(new URL(specifier, parentURL));
  for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return pathToFileURL(candidate).href;
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  const fromStub = context.parentURL?.startsWith(STUB_DIR.href) ?? false;
  if (!fromStub && STUB_BY_SPECIFIER.has(specifier)) {
    return { url: new URL(STUB_BY_SPECIFIER.get(specifier), STUB_DIR).href, shortCircuit: true };
  }
  const aliased = specifier.startsWith("@/") ? resolveAlias(specifier) : resolveRelative(specifier, context.parentURL);
  const resolved = await nextResolve(aliased ?? specifier, context);
  if (!fromStub) {
    const stub = STUB_BY_TARGET.get(resolved.url);
    if (stub) return { url: stub, shortCircuit: true };
  }
  return resolved;
}
