// 웹 변환 연결 화면 조각 시험 — `npm run test:web-entry` (12-26 F5 상단·F6).
//   · FromWebNotice: 요금제 페이지 맨 위 안내 — 허용 목록(web_free·web)만 문장이 나오고, 그 밖의 값은 아무것도 그리지 않는다.
//   · NewConvertButton: 내 파일함·마이페이지 [새 시험지 변환] — 웹이 닫혀 있으면 자리도 남기지 않는다.
//   · ContinueOnWebButton: 충전 완료 화면 [웹에서 이어서 변환하기] — 웹이 꺼져 있으면 숨긴다(스위치는 success/layout.tsx 가 isWebEntryOpen 으로 읽는다).
//   · DashboardWebBox: 마이페이지 변환 0건 안내 상자 — 웹이 열려 있으면 웹 변환 안내, 닫혀 있으면 설치 안내 그대로(welcomeBox 가 갈린다).
//   · 코드 자리 잠금: 파일함·마이페이지 메뉴 맨 앞, 결제 코드 무변경(승인 효과·금액·주문 번호 줄이 그대로).

import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, type ComponentType, type ReactNode } from "react";

register("../home/test-support/tsx-loader.mjs", import.meta.url);

const SERVER_RENDERER = "react-dom/server";
const { renderToStaticMarkup } = (await import(SERVER_RENDERER)) as {
  renderToStaticMarkup: (element: ReactNode) => string;
};
const { default: FromWebNotice } = await import("./FromWebNotice.tsx");
const { default: ContinueOnWebButton } = await import("./ContinueOnWebButton.tsx");
const { default: NewConvertButton, NEW_CONVERT_HREF } = await import("../NewConvertButton.tsx");
const { default: DashboardWebBox, DASHBOARD_WEB_BOX, welcomeBox } = await import("../DashboardWebBox.tsx");
const { RESULT, WEB_LINKS } = await import("../../lib/web-convert/copy.ts");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, "..", "..");
const read = (rel: string) => readFileSync(path.join(SRC, rel), "utf8");

const render = <P extends object>(Component: ComponentType<P>, props: P) => renderToStaticMarkup(createElement(Component, props));

// ───────────────────────── FromWebNotice ─────────────────────────

test("FromWebNotice: web_free(무료 크레딧을 모두 썼어요…, 2026-12-28 — 숫자 없음)·web(2026-12-26 승인) 문장 — 주소의 값은 글자로 쓰이지 않는다", () => {
  const free = render(FromWebNotice, { from: "web_free" });
  assert.ok(free.includes("무료 크레딧을 모두 썼어요. 충전하면 웹에서 계속 변환할 수 있어요."), free);
  assert.ok(free.includes(WEB_LINKS.chargeNotice.web_free), "문구는 copy.ts 에서");
  assert.ok(free.includes("<p "), "한 줄 안내 한 개");
  const paid = render(FromWebNotice, { from: "web" });
  assert.ok(paid.includes("크레딧을 모두 썼어요. 충전하면 웹에서 계속 변환할 수 있어요."), paid);
  assert.notEqual(free, paid);
});

test("FromWebNotice: 허용 목록 밖의 값(없음·바깥 주소·스크립트·대소문자·공백·덧붙인 글자)은 빈 화면 — 그 값이 마크업에 새지 않는다", () => {
  for (const bad of [null, undefined, "", "https://evil.example", "//evil.example", "javascript:alert(1)", "WEB", "Web_Free", " web", "web ", "web_free&x=1", "<img src=x onerror=alert(1)>", "free", "web_paid"]) {
    const html = render(FromWebNotice, { from: bad as string | null | undefined });
    assert.equal(html, "", `from=${String(bad)}`);
  }
});

test("FromWebNotice: 어디로도 보내지 않는다 — 링크·이동 코드가 없다", () => {
  const source = read("components/charge/FromWebNotice.tsx");
  const code = source.replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /location\.|router\.|redirect|<a\b|href=/);
  assert.doesNotMatch(code, /localStorage|sessionStorage|indexedDB|document\.cookie/);
});

test("FromWebNotice: 요금제 페이지에 붙어 있다 — 주소의 from 값을 그대로 넘기고(판정은 부품 안 허용 목록), 제목 아래 한 번만", () => {
  const code = read("app/charge/page.tsx").replace(/\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
  assert.match(code, /import FromWebNotice from "@\/components\/charge\/FromWebNotice";/);
  const mounts = code.match(/<FromWebNotice\b[^>]*\/>/g) ?? [];
  assert.deepEqual(mounts, ['<FromWebNotice from={searchParams.get("from")} />']);
  assert.ok(code.indexOf("<FromWebNotice") > code.indexOf("<h1"), "제목 뒤");
  assert.ok(code.indexOf("<FromWebNotice") < code.indexOf("<ChargeSkeleton"), "상품 목록(로딩 뼈대 포함)보다 앞");
});

// ───────────────────────── NewConvertButton ─────────────────────────

test("NewConvertButton: 웹이 닫혀 있으면(webOpen=false) 두 모양 모두 아무것도 그리지 않는다 — 자리도 남기지 않는다", () => {
  assert.equal(render(NewConvertButton, { webOpen: false, variant: "nav", location: "files_nav" }), "");
  assert.equal(render(NewConvertButton, { webOpen: false, variant: "nav", location: "dashboard_nav" }), "");
  assert.equal(render(NewConvertButton, { webOpen: false, variant: "empty", location: "files_empty" }), "");
});

test("NewConvertButton: 메뉴 모양은 /convert 링크 + ＋ 아이콘(SVG) + '새 시험지 변환' 글자, 보라 채움 하나", () => {
  const html = render(NewConvertButton, { webOpen: true, variant: "nav", location: "files_nav" });
  assert.equal(NEW_CONVERT_HREF, "/convert");
  assert.match(html, /^<a href="\/convert"/);
  assert.ok(html.includes("<svg"), "＋ 아이콘");
  assert.ok(html.includes(">새 시험지 변환</a>") || html.endsWith("새 시험지 변환</a>"), html);
  assert.equal(WEB_LINKS.newConvert, "새 시험지 변환");
  assert.ok(html.includes("btn-primary"));
  assert.ok(html.includes("whitespace-nowrap"), "좁은 폭에서 글자가 두 줄로 꺾이지 않는다");
  assert.doesNotMatch(html, /class="[^"]*\bhidden\b/, "휴대폰에서도 보인다(메뉴 링크처럼 sm 이상에서만 보이지 않는다)");
});

test("NewConvertButton: 빈 파일함 모양은 결과 화면과 같은 문구(RESULT.newDoc) — 링크는 /convert", () => {
  const html = render(NewConvertButton, { webOpen: true, variant: "empty", location: "files_empty" });
  assert.match(html, /^<a href="\/convert"/);
  assert.ok(html.includes(RESULT.newDoc));
  assert.equal(RESULT.newDoc, "새 시험지 변환하기");
  assert.ok(!html.includes("<svg"), "빈 화면 버튼엔 아이콘 없이 글자만");
});

// ───────────────────────── ContinueOnWebButton ─────────────────────────

test("ContinueOnWebButton: 켜졌을 때만 /convert 로 가는 [웹에서 이어서 변환하기] — 꺼졌거나 아직 모르면 빈 화면", () => {
  assert.equal(render(ContinueOnWebButton, { enabled: false }), "");
  const html = render(ContinueOnWebButton, { enabled: true });
  assert.match(html, /^<a href="\/convert"/);
  assert.ok(html.includes("웹에서 이어서 변환하기"));
  assert.equal(WEB_LINKS.continueOnWeb, "웹에서 이어서 변환하기");
});

// ───────────────────────── 코드 자리 잠금 ─────────────────────────

test("메뉴: 내 파일함·마이페이지 모두 오른쪽 메뉴 묶음의 첫 칸이 [새 시험지 변환] 버튼이고, 웹 열림 값은 서버에서 온다", () => {
  const files = read("components/file-box/FileBox.tsx");
  const nav = files.slice(files.indexOf('className="flex items-center gap-4 sm:gap-5 text-sm min-w-0"'));
  assert.ok(nav.length > 0, "오른쪽 메뉴 묶음을 찾지 못함");
  // 첫 자식 앞의 JSX 주석({/* … */})은 건너뛴다
  const firstChild = nav.slice(nav.indexOf(">") + 1).replace(/^(\s*\{\/\*[\s\S]*?\*\/\}\s*)+/, "").trimStart();
  assert.ok(firstChild.startsWith('<NewConvertButton webOpen={webOpen} variant="nav" location="files_nav"'), firstChild.slice(0, 120));
  assert.match(files, /webOpen = false/, "값을 못 받으면 숨김");
  assert.match(files, /variant="empty" location="files_empty"/);

  const filesPage = read("app/files/page.tsx");
  assert.match(filesPage, /isWebEntryOpen\(\)/);
  assert.match(filesPage, /webOpen=\{webOpen\}/);

  const dash = read("app/dashboard/page.tsx");
  const dashNav = dash.slice(dash.indexOf('location="dashboard_nav"') - 120, dash.indexOf('location="dashboard_nav"') + 40);
  assert.match(dashNav, /<NewConvertButton webOpen=\{webOpen\} variant="nav" location="dashboard_nav"/);
  assert.match(dash, /useWebEntryOpen\(\)/);

  const layout = read("app/dashboard/layout.tsx");
  assert.match(layout, /export const revalidate = 60;/);
  assert.match(layout, /isWebEntryOpen\(\)/);
  assert.match(layout, /<WebEntryProvider open=\{await isWebEntryOpen\(\)\}>/);
  // 기본값은 닫힘(provider 밖·값을 못 받음 → 숨김)
  assert.match(read("components/WebEntryProvider.tsx"), /createContext(<boolean>)?\(false\)/);
});

test("폰 폭: 버튼이 더해지면(웹 열림) 마이페이지·내 파일함 상단은 로고 글자를 숨기고(max-sm), 닫혀 있으면 지금 모양 그대로", () => {
  for (const rel of ["app/dashboard/page.tsx", "components/file-box/FileBox.tsx"]) {
    const source = read(rel);
    assert.match(
      source,
      /<Wordmark decorative className=\{`h-\[13px\] shrink-0 w-auto text-zinc-900\$\{webOpen \? " max-sm:hidden" : ""\}`\} \/>/,
      `${rel}: 닫힘이면 옛 클래스 그대로, 열림이면 max-sm:hidden`,
    );
  }
});

test("충전 완료 화면: 결제 승인 코드는 그대로이고(승인 요청·금액·주문 번호·네이버 전환 줄), 버튼만 더했다", () => {
  const page = read("app/charge/success/page.tsx");
  // 결제 쪽 핵심 줄이 그대로 있는지(변경하지 않았다는 증거 — 줄은 12-26 이전 파일에서 가져온 것)
  assert.match(page, /naverWcsTrans/);
  assert.match(page, /fetch\("\/api\/payments\/confirm"/);
  assert.match(page, /body: JSON\.stringify\(\{ paymentKey, orderId, amount \}\)/);
  assert.match(page, /const requested = useRef\(false\);/);
  assert.match(page, /if \(requested\.current\) return;/);
  // 버튼은 완료(done) 화면 안에만 있다 — 확인 중(confirming)·오류(error) 에서는 안 보인다
  assert.match(page, /ContinueOnWebButton enabled=\{webOpen\}/);
  const done = page.indexOf('<ContinueOnWebButton');
  const doneBlock = page.lastIndexOf('state.phase === "done"', done);
  assert.ok(doneBlock > 0 && doneBlock < done, "done 분기 안에 있어야 한다");
  assert.ok(page.indexOf('state.phase === "error"') > done, "오류 분기보다 앞(done 분기)에만 있다");
  // 새 버튼 코드는 결제 필드를 읽지 않는다
  const btn = read("components/charge/ContinueOnWebButton.tsx").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(btn, /paymentKey|orderId|amount|toss|nice/i);
});

test("충전 완료 화면 [웹에서 이어서 변환하기](12-26 수정 라운드 1): 변환 API(/me)를 부르지 않고, 다른 입구와 같은 서버 판정(isWebEntryOpen — 못 읽으면 닫힘)으로만 보인다", () => {
  const page = read("app/charge/success/page.tsx").replace(/\/\/.*$/gm, "");
  const btn = read("components/charge/ContinueOnWebButton.tsx").replace(/\/\/.*$/gm, "");
  // (4a) 결제 승인과 동시에 /api/web-convert/me 를 부르던 훅이 없다 — 화면·버튼 어디에도 변환 API 호출이 없다
  for (const [name, source] of [["success/page.tsx", page], ["ContinueOnWebButton.tsx", btn]] as const) {
    assert.doesNotMatch(source, /web-convert\/me|useWebConvertEnabled|webEnabledFromMe/, `${name}: 변환 API·옛 훅이 남아 있다`);
  }
  assert.doesNotMatch(btn, /\bfetch\(|useEffect|useState/, "버튼은 값을 받아 그리기만 한다 — 스스로 묻지 않는다");
  // (4b) 스위치 판정은 서버 레이아웃이 isWebEntryOpen() 으로 읽어 내려 준다(env 스위치·DB 오류=닫힘, 홈·/start·마이페이지와 같다)
  assert.match(page, /const webOpen = useWebEntryOpen\(\);/);
  const layout = read("app/charge/success/layout.tsx").replace(/\/\/.*$/gm, "");
  assert.match(layout, /export const revalidate = 60;/);
  assert.match(layout, /import \{ isWebEntryOpen \} from "@\/lib\/web-entry";/);
  assert.match(layout, /<WebEntryProvider open=\{await isWebEntryOpen\(\)\}>\{children\}<\/WebEntryProvider>/);
  assert.doesNotMatch(layout, /isWebConvertDisabled|catch/, "fail-open 판정(isWebConvertDisabled)을 쓰지 않고, 오류를 삼켜 열림으로 만들지도 않는다");
  // 레이아웃이 감싸지 못한 화면은 닫힘이다(WebEntryProvider 기본값 false) → 버튼이 안 보인다
  assert.equal(render(ContinueOnWebButton, { enabled: false }), "");
});

// ───────────────────────── 마이페이지 안내 상자(12-26 재시험 피드백) ─────────────────────────

test("welcomeBox: 불러오기가 끝났고 변환 이력 0건일 때만 상자 — 웹이 열려 있으면 web, 닫혀 있으면 install(지금까지의 설치 안내)", () => {
  assert.equal(welcomeBox({ loading: false, totalConversions: 0, webOpen: true }), "web");
  assert.equal(welcomeBox({ loading: false, totalConversions: 0, webOpen: false }), "install");
  // 변환 이력이 있으면 둘 다 없다
  for (const webOpen of [true, false]) {
    for (const totalConversions of [1, 2, 37, 10_000]) assert.equal(welcomeBox({ loading: false, totalConversions, webOpen }), null, `${totalConversions} 건`);
  }
  // 불러오는 중이면 어느 쪽도 없다(깜빡임 방지)
  for (const webOpen of [true, false]) assert.equal(welcomeBox({ loading: true, totalConversions: 0, webOpen }), null);
  // 숫자가 아니거나 음수인 건수(모르는 값)는 '0건'으로 보지 않는다 — 예전 조건(totalConversions === 0)과 같다
  for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY]) assert.equal(welcomeBox({ loading: false, totalConversions: bad, webOpen: true }), null, String(bad));
});

test("DashboardWebBox: 2026-12-26 승인된 문구 3개와 /convert 링크 — 설치·다운로드 안내와 숫자는 없다", () => {
  assert.equal(DASHBOARD_WEB_BOX.title, "설치 없이 웹에서 바로 변환해 보세요");
  assert.equal(DASHBOARD_WEB_BOX.body, "시험지 PDF나 사진을 올리면 한글 파일로 바꿔 드려요. PC·휴대폰 어디서나 돼요.");
  assert.equal(DASHBOARD_WEB_BOX.button, "웹에서 변환하기");
  const html = render(DashboardWebBox, {});
  assert.ok(html.includes(DASHBOARD_WEB_BOX.title) && html.includes(DASHBOARD_WEB_BOX.body) && html.includes(DASHBOARD_WEB_BOX.button), html);
  // 버튼은 상단 [새 시험지 변환]과 같은 고정 목적지
  assert.equal(NEW_CONVERT_HREF, "/convert");
  const links = [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(links, ["/convert"], "링크는 하나뿐이고 고정 주소");
  // 설치 상자의 말·버튼이 새 상자에 섞이지 않는다
  assert.doesNotMatch(html, /다운로드|Windows|한컴|\/start|프로그램/);
  assert.doesNotMatch(html.replace(DASHBOARD_WEB_BOX.title, ""), /설치/, "'설치'는 제목의 '설치 없이'뿐이다 — 설치 안내 문장이 아니다");
  // 크레딧·무료 문제 수 같은 숫자를 넣지 않는다(문구 안에 숫자 없음)
  assert.doesNotMatch(Object.values(DASHBOARD_WEB_BOX).join(" "), /[0-9]/);
  // 가는 테두리·단색 연보라 — 그라데이션·굵은 테두리를 쓰지 않는다(design-check rules)
  assert.doesNotMatch(html, /gradient|border-2/);
  assert.match(html, /border border-violet-200 bg-violet-50/);
});

test("마이페이지: 웹 안내 상자와 설치 상자는 welcomeBox 한 값으로 갈린다 — 설치 상자는 닫힘일 때만, 내용은 그대로", () => {
  const dash = read("app/dashboard/page.tsx");
  assert.match(dash, /import DashboardWebBox, \{ welcomeBox \} from "@\/components\/DashboardWebBox";/);
  assert.match(dash, /const welcome = welcomeBox\(\{ loading, totalConversions, webOpen \}\);/);
  const web = dash.indexOf('{welcome === "web" && <DashboardWebBox />}');
  const install = dash.indexOf('{welcome === "install" && (');
  assert.ok(web > 0 && install > web, "웹 안내 상자 → 설치 상자 순서(같은 자리)");
  // 예전 조건(변환 0건이면 설치 상자)이 그대로 남아 웹이 열려 있어도 설치 상자가 뜨는 일이 없다
  assert.doesNotMatch(dash, /\{!loading && totalConversions === 0 && \(/);
  // 설치 상자의 말과 버튼은 한 글자도 바뀌지 않았다
  const box = dash.slice(install, dash.indexOf("{/* Stats Cards */}"));
  for (const keep of [
    "아직 프로그램을 설치하지 않으셨어요",
    "PC 프로그램은{\" \"}",
    '<strong className="text-zinc-900">Windows</strong>',
    "에서 실행돼요.{\" \"}",
    "크레딧은 이 계정에 이미 지급되어 있습니다.",
    "크레딧이 아직 반영되지 않았다면 잠시 후 새로고침해 주세요.",
    "Windows 10 / 11 · 정품 한글(한컴오피스) 필요",
    "href={DOWNLOAD_URL}",
    'trackEvent("app_download", {',
    'source: "dashboard",',
    "setDownloadGuideOpen(true);",
    "Windows용 다운로드",
    'href="/start"',
    "휴대폰이신가요? 설치 안내",
    "mb-6 rounded-2xl border-2 border-[var(--accent)]/25 bg-gradient-to-br from-violet-50 to-white p-6",
  ]) {
    assert.ok(box.includes(keep), `설치 상자에서 사라졌다: ${keep}`);
  }
  // 새 문구는 화면 파일이 아니라 상자 부품에 있고(승인 표시), 마이페이지가 직접 쓰지 않는다
  assert.doesNotMatch(dash, /설치 없이 웹에서|웹에서 변환하기/);
  assert.match(read("components/DashboardWebBox.tsx"), /2026-12-26 사용자 승인/);
  assert.doesNotMatch(read("components/DashboardWebBox.tsx"), /승인 전/, "'승인 전' 표시가 남아 있지 않다");
  // 계측: 상단 [새 시험지 변환]과 같은 이벤트·같은 label 규칙(자리 이름만 dashboard_box)
  assert.match(read("components/DashboardWebBox.tsx"), /trackEvent\("nav_click", \{ label: "new_convert_dashboard_box" \}\)/);
  assert.match(read("components/NewConvertButton.tsx"), /label: `new_convert_\$\{location\}`/);
});
