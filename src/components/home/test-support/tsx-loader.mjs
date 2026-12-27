// node:test 전용 모듈 로더 — .tsx 화면 조각을 Node 에서 그려 보기 위한 것(홈 웹 입구 시험 home-entry.test.ts).
// 앱 빌드·배포에는 쓰이지 않는다.
//
// 1) `@/…` 별칭·확장자 없는 상대 경로·Supabase 등 가짜 대체는 웹 변환 시험 로더(resolve)를 그대로 쓴다.
// 2) .tsx 는 Node 가 못 읽으니 TypeScript 로 JS 로 바꿔(JSX → react-jsx) 읽게 한다. 타입 검사는 하지 않는다(그건 tsc 몫).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import { resolve as resolveWebConvert } from "../../../lib/web-convert/server/test-support/loader.mjs";

// next/navigation 은 앱 라우터가 없는 곳(Node 서버 렌더)에서 useRouter 가 던진다 — 홈 첫 화면(HeroOpen)이 라우터를 쓰므로 여기서만 가짜로 바꾼다
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "next/navigation") return { url: new URL("./next-navigation.mjs", import.meta.url).href, shortCircuit: true };
  return resolveWebConvert(specifier, context, nextResolve);
}

export async function load(url, context, nextLoad) {
  if (url.startsWith("file:") && url.endsWith(".tsx")) {
    const source = readFileSync(fileURLToPath(url), "utf8");
    const { outputText } = ts.transpileModule(source, {
      fileName: fileURLToPath(url),
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  }
  return nextLoad(url, context);
}
