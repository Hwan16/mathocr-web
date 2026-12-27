// node:test 전용 모듈 로더 — 라우트 특성 시험(routes.characterization.test.ts)이 Next 앱 라우트를
// 그대로 불러올 수 있게 한다. 앱 빌드·배포에는 쓰이지 않는다.
//
// 1) `@/…` 별칭을 src/ 아래 실제 파일로 바꾼다(tsconfig paths 와 같은 규칙).
// 2) 외부 서비스(Supabase·Upstash·Resend)에 닿는 모듈과 next/server 를 stubs/ 의 가짜로 바꾼다.
//    바꾸는 기준은 '해석된 파일 경로'라서 `@/lib/x` 로 부르든 `./x.ts` 로 부르든 같은 가짜를 받는다.
//    가짜 모듈 안에서 부른 import 는 바꾸지 않는다(가짜가 진짜를 감싸 쓸 수 있게).
import { existsSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC_DIR = new URL("../../../", import.meta.url);
const STUB_DIR = new URL("./stubs/", import.meta.url);

const STUB_BY_TARGET = new Map(
  [
    ["lib/supabase/auth-helper.ts", "auth-helper.mjs"],
    ["lib/supabase/credit-guard.ts", "credit-guard.mjs"],
    ["lib/supabase/admin.ts", "supabase-admin.mjs"],
    ["lib/rate-limit.ts", "rate-limit.mjs"],
    ["lib/provider-outage-store.ts", "provider-outage-store.mjs"],
    ["lib/ocr-guard.ts", "ocr-guard.mjs"],
  ].map(([target, stub]) => [new URL(target, SRC_DIR).href, new URL(stub, STUB_DIR).href])
);

function resolveAlias(specifier) {
  const base = fileURLToPath(new URL(specifier.slice(2), SRC_DIR));
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return pathToFileURL(candidate).href;
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  const fromStub = context.parentURL?.startsWith(STUB_DIR.href) ?? false;
  if (!fromStub && (specifier === "next/server" || specifier === "next/server.js")) {
    return { url: new URL("next-server.mjs", STUB_DIR).href, shortCircuit: true };
  }
  const aliased = specifier.startsWith("@/") ? resolveAlias(specifier) : null;
  const resolved = await nextResolve(aliased ?? specifier, context);
  if (!fromStub) {
    const stub = STUB_BY_TARGET.get(resolved.url);
    if (stub) return { url: stub, shortCircuit: true };
  }
  return resolved;
}
