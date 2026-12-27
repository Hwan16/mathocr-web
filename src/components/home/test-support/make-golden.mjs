// 홈 웹 입구 시험(home-entry.test.ts)이 비교하는 '옛 홈 조각'(home-entry.golden.json)을 만든다. 시험이 아니라 한 번 돌리는 도구다.
//   node --experimental-strip-types --no-warnings src/components/home/test-support/make-golden.mjs
//   (git 기록에 99a20d2 가 있어야 한다 — 이 저장소 안에서만 돈다)
//
// 기준은 **옛 홈 코드 자체**에서 뽑는다 — 사람이 옮겨 적다 틀리는 일이 없게.
//   · 닫힘(옛 홈) = 웹 입구가 생기기 전 홈 99a20d2 의 상단 메뉴·히어로 버튼 부분
//   (닫힘 홈 '전체' 화면은 make-closed-home-golden.mjs 가 따로 만든다. 2026-12-27 첫 화면이 '올리는 화면'으로 바뀌면서
//    열림 조각(0115b7c)은 더 이상 기준이 아니라 뺐다)
// 커밋의 src/app/page.tsx 에서 해당 구간(줄 단위)을 잘라 임시 .tsx 로 만들어 그려 보고, 결과 HTML 을 JSON 으로 남긴다.
// 구간을 못 찾으면 멈춘다(홈 구조가 바뀐 것이니 사람이 확인).
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { fileURLToPath } from "node:url";

const here = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const OLD_HOME = "99a20d2"; // 웹 입구가 생기기 전 홈
const TEMP = here("./_baseline.tsx");

function gitShow(commit) {
  return execFileSync("git", ["show", `${commit}:src/app/page.tsx`], { encoding: "utf8", maxBuffer: 1 << 26 }).split("\n");
}

function indexOfLine(lines, marker, from = 0) {
  const index = lines.findIndex((line, i) => i >= from && line.includes(marker));
  if (index < 0) throw new Error(`구간 표시를 찾지 못함: ${marker}`);
  return index;
}

/** start 가 든 줄부터 end 가 든 줄 앞까지 */
function between(lines, startMarker, endMarker) {
  const start = indexOfLine(lines, startMarker);
  const end = indexOfLine(lines, endMarker, start + 1);
  return lines.slice(start, end);
}

/** 히어로 버튼 구간 — 왼쪽 열을 닫는 </div> 와 빈 줄은 뺀다 */
function heroBlock(lines, startMarker) {
  const block = between(lines, startMarker, "{/* 우: 데스크톱 앱 화면 목업");
  while (block.length && block[block.length - 1].trim() === "") block.pop();
  if (block.pop()?.trim() !== "</div>") throw new Error("히어로 왼쪽 열 닫는 줄이 예상과 다름");
  return block.join("\n").trim();
}

const oldLines = gitShow(OLD_HOME);

const pieces = {
  // 줄 앞 들여쓰기가 '글자'로 남지 않게 trim (JSX 는 같은 줄의 공백을 그대로 둔다)
  navClosed: between(oldLines, '<a href="#features"', '<a href="#pricing"').join("\n").trim(),
  heroClosed: heroBlock(oldLines, '<div className="flex flex-col 2xl:flex-row gap-3">'),
};

writeFileSync(
  TEMP,
  `import SendToPcButton from "@/components/SendToPcButton";
import { trackEvent } from "@/lib/analytics";
// 가입 무료 수는 숫자 대신 자리표시자로 남긴다 — 상수가 바뀌어도 이 기준 파일은 그대로고, 시험이 지금 값을 끼운다
const SIGNUP_FREE_CREDITS = "{SIGNUP_FREE_CREDITS}";

export const navClosed = () => (<>${pieces.navClosed}</>);
export const heroClosed = ({ isLoggedIn }) => (<>${pieces.heroClosed}</>);
`
);

try {
  register(new URL("./tsx-loader.mjs", import.meta.url));
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const baseline = await import(`${new URL("./_baseline.tsx", import.meta.url).href}`);
  const render = (component, props = {}) => renderToStaticMarkup(createElement(component, props));
  const golden = {
    _설명: "make-golden.mjs 가 옛 홈(99a20d2)의 page.tsx 에서 뽑아 그린 HTML — 손으로 고치지 않는다",
    navClosed: render(baseline.navClosed),
    heroClosedLoggedOut: render(baseline.heroClosed, { isLoggedIn: false }),
    heroClosedLoggedIn: render(baseline.heroClosed, { isLoggedIn: true }),
  };
  writeFileSync(here("../home-entry.golden.json"), JSON.stringify(golden, null, 2) + "\n");
  console.log("기준 화면 저장:", Object.entries(golden).filter(([key]) => !key.startsWith("_")).map(([key, html]) => `${key}=${html.length}자`).join(" "));
} finally {
  rmSync(TEMP, { force: true });
}
