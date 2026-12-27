// '웹 변환이 꺼져 있으면 홈이 바뀌지 않는다'를 잠그는 기준 화면(closed-home.golden.html)을 만든다. 시험이 아니라 한 번 돌리는 도구다.
//   node --experimental-strip-types --no-warnings src/components/home/test-support/make-closed-home-golden.mjs
//   (git 기록에 아래 커밋이 있어야 한다)
//
// 기준은 '올리는 화면' 작업 직전 홈의 코드 자체다 — 사람이 옮겨 적다 틀리는 일이 없게, 그 커밋의 src/ 를 임시 폴더에 풀어
// 그 코드로 로그아웃 첫 화면(서버 HTML)을 그린다. 웹 변환 스위치는 DB 플래그(web_convert_disabled=true)로 끈다.
// 임시 폴더는 이 저장소 안에 둔다(node_modules 를 위쪽에서 찾게 — 링크를 만들지 않아 남의 폴더를 건드릴 일이 없다). 끝나면 지운다.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const BASE_COMMIT = "85313d5"; // 웹 변환 첫 화면 작업 직전 — 웹 변환이 꺼진 홈은 이 코드와 글자 하나까지 같아야 한다
const ROOT = here("../../../../"); // 저장소 루트
const TEMP = path.join(ROOT, ".golden-base-home");
const OUT = here("../closed-home.golden.html");

if (existsSync(TEMP)) throw new Error(`임시 폴더가 이미 있습니다 — 확인 후 직접 지워 주세요: ${TEMP}`);

mkdirSync(TEMP);
try {
  const tar = execFileSync("git", ["archive", "--format=tar", BASE_COMMIT, "src", "package.json", "tsconfig.json"], {
    cwd: ROOT,
    maxBuffer: 1 << 28,
  });
  execFileSync("tar", ["-xf", "-"], { cwd: TEMP, input: tar, maxBuffer: 1 << 28 });

  writeFileSync(
    path.join(TEMP, "render-closed.mjs"),
    `import { register } from "node:module";
import { writeFileSync } from "node:fs";

register("./src/components/home/test-support/tsx-loader.mjs", import.meta.url);
const { renderToStaticMarkup } = await import("react-dom/server");
const { default: Home } = await import("./src/app/page.tsx");
const { fakeAdminClient, newDbControl } = await import("./src/lib/web-convert/server/test-support/fake-db.ts");

delete process.env.WEB_CONVERT_KILL_SWITCH;
const db = newDbControl(() => 0, { tables: { service_flags: [{ key: "web_convert_disabled", value: true }] }, tableErrors: {} });
globalThis.__webWorld = { admin: fakeAdminClient(db) };
const element = await Home();
if (element.props.webOpen !== false) throw new Error("기준 화면이 '닫힘'이 아닙니다");
writeFileSync(process.argv[2], renderToStaticMarkup(element));
`,
  );

  const render = () =>
    execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "render-closed.mjs", OUT], { cwd: TEMP, stdio: "inherit" });
  render();
  // 33개의 줄바꿈은 원문 문자열 안의 것이다. 윈도에서 git 이 LF 를 CRLF 로 바꿔 받을 수 있어 시험 쪽에서 되돌려 비교한다.
  console.log("기준 화면 저장:", OUT);
} finally {
  rmSync(TEMP, { recursive: true, force: true });
}
