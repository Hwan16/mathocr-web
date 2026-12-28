// 홈(/)의 웹 변환 스위치에 따라 화면이 어떻게 보이는지 — `npm run test:web-entry`.
//
// 원칙(사용자 결정 12-17 · 12-27, docs/HOME_UPLOAD_SPEC_2026-12-27.md):
//   · 꺼져 있으면 홈은 '올리는 화면' 작업 직전(85313d5) 그대로다 — **전체 HTML 이 글자 하나까지 같다**(closed-home.golden.html).
//     로그인 상태의 히어로 버튼만 옛 홈(99a20d2) 조각(home-entry.golden.json)으로 따로 잠근다(서버 HTML 은 로그아웃 모습이라).
//   · 켜져 있으면 첫 화면이 '올리는 화면'(HeroOpen)이고, 4가지 장점 띠 아래에 웹 사용법(WebGuide)이 오며, 프로그램 사용법은 /help/program-guide 로 옮겨 간다.
//     그 밖의 구역은 꺼짐과 글자 하나까지 같다.
// 기준 파일은 손으로 고치지 않는다(test-support/make-golden.mjs · make-closed-home-golden.mjs).
// 눌렀을 때 나가는 GA 이벤트는 HTML 에 안 남으니 따로 눌러 보거나(HomeEntry) 소스의 호출을 확인한다(상태를 가진 HeroOpen).

import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";

register("./test-support/tsx-loader.mjs", import.meta.url);

// @types/react-dom 이 없어 이름으로 바로 import 하면 tsc 가 막는다 — 변수로 불러 형식만 적어 둔다
const SERVER_RENDERER = "react-dom/server";
const { renderToStaticMarkup } = (await import(SERVER_RENDERER)) as {
  renderToStaticMarkup: (element: ReactNode) => string;
};
const { NavSectionLinks, HeroActions } = await import("./HomeEntry.tsx");
const { default: AnnouncementBar } = await import("../AnnouncementBar.tsx");
const { default: HeroOpen } = await import("./HeroOpen.tsx");
const { default: WebGuide } = await import("./WebGuide.tsx");
const { default: ProgramGuide } = await import("./ProgramGuide.tsx");
const { default: PlanPrice, LaunchPriceNote } = await import("../price/PlanPrice.tsx");
const { faqsForHome } = await import("../../lib/home-faq.ts");
const { FAQS } = await import("../../lib/faqs.ts");
const copy = await import("../../lib/web-entry-copy.ts");
const { HOME_WEB_COPY, HOME_UPLOAD_COPY, WEB_GUIDE_COPY, WEB_CONVERT_FAQ, WEB_MAC_FAQ, WEB_CONVERT_PATH, PROGRAM_GUIDE_PATH, DOWNLOAD_GUIDE_LINK, WEB_ONLY_FAQ_QUESTIONS } = copy;
const { FaqStructuredData, buildWebGuideVideo } = await import("../../app/structured-data.tsx");
const { WEB_GUIDE_IMAGES, WEB_GUIDE_NARROW_MEDIA, WEB_GUIDE_VIDEO, isoDuration, hasTimezone } = await import("../../lib/web-guide.ts");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, "../..");
const ROOT = path.resolve(SRC, "..");
const golden = JSON.parse(readFileSync(path.join(HERE, "home-entry.golden.json"), "utf8")) as Record<string, string>;
const { PLANS, SIGNUP_FREE_CREDITS } = await import("../../lib/plans.ts");

const count = (html: string, part: string) => html.split(part).length - 1;
const render = (component: unknown, props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(component as never, props as never));
const read = (relative: string) => readFileSync(path.join(SRC, relative), "utf8");

/** 옛 홈 조각의 가입 무료 수 자리({SIGNUP_FREE_CREDITS})에 지금 값을 끼운다 — 자리 수는 조각마다 잠근다 */
function oldPiece(name: string, spots: number): string {
  const mark = "{SIGNUP_FREE_CREDITS}";
  assert.equal(count(golden[name], mark), spots, `${name}: 자리표시자 수`);
  return golden[name].replaceAll(mark, String(SIGNUP_FREE_CREDITS));
}

/**
 * 닫힘 홈 기준(closed-home.golden.html)은 85313d5 코드에서 뽑은 그대로 두고, 상수·요금제(lib/plans.ts)에서 나오는 자리만 지금 값으로 바꿔 끼운다.
 * 자리는 앞뒤 글까지 적고 자리 수를 잠근다 — 같은 숫자라도 다른 자리(색 값·좌표·환불 기한 등)는 건드리지 않는다.
 */
function closedExpected(): string {
  // 윈도에서 git 이 LF 를 CRLF 로 바꿔 받을 수 있다 — 만들 때는 LF 뿐이라 되돌려 비교한다
  const base = readFileSync(path.join(HERE, "closed-home.golden.html"), "utf8").replace(/\r\n/g, "\n");
  const free = SIGNUP_FREE_CREDITS;
  const [starter, basic, pro] = PLANS;
  // 가격 다섯 줄(절약·원래 가격·지금 가격·기념가·단가)은 요금 표시 조각(PlanPrice — 모양과 숫자는 price/plan-price.test.ts 가 잠근다)이 그린다.
  // 기준의 옛 세 줄을 그 조각으로 바꿔 끼운다 — 카드의 나머지와 구역 밖은 여전히 글자 하나까지 비교한다
  const oldPrice = (badge: string, price: string, perUnit: string) =>
    `<div class="flex items-center gap-2 mb-1 min-h-[22px]">${badge}</div><div class="flex items-baseline gap-1.5 mb-1"><span class="text-4xl font-bold">${price}</span></div><div class="text-sm text-zinc-500 mb-7">크레딧당 ${perUnit}</div>`;
  const oldBadge = (color: string, pct: number) =>
    `<span class="text-xs font-semibold px-2 py-0.5 rounded-full" style="color:${color};background-color:${color}1a">Starter 대비 크레딧당 ${pct}% 절약</span>`;
  const priceNow = (plan: (typeof PLANS)[number]) => render(PlanPrice, { plan, variant: "card" });
  const CARD = '<div class="card rounded-xl p-8 relative"';
  const CARD_NOW = '<div class="card rounded-xl p-8 relative md:grid md:grid-rows-subgrid md:row-span-10 md:gap-y-0 md:content-start"';
  const CRITERIA = '<div class="mt-10 rounded-2xl border border-zinc-200 bg-zinc-50 p-6 lg:p-8">';
  const times = (days: number) => Math.floor(days / starter.validityDays);
  // [기준의 글, 지금 값으로 바꾼 글, 자리 수]
  const spots: Array<[string, string, number]> = [
    // 가입 무료 수
    [">15문제 무료</a>", `>${free}문제 무료</a>`, 1],
    ["회원가입하면 문제 15개 무료<", `회원가입하면 문제 ${free}개 무료<`, 1],
    ["회원가입하고 15문제 무료로 시작<", `회원가입하고 ${free}문제 무료로 시작<`, 1],
    ["회원가입 시 15크레딧 무료지급<", `회원가입 시 ${free}크레딧 무료지급<`, 1],
    ["무료 크레딧 15개가 지급됩니다", `무료 크레딧 ${free}개가 지급됩니다`, 1],
    ["가입하고 15 크레딧 무료 체험", `가입하고 ${free} 크레딧 무료 체험`, 1],
    ["무료 크레딧 15개가 자동 지급됩니다", `무료 크레딧 ${free}개가 자동 지급됩니다`, 1],
    ["무료 크레딧 15개로 바로 시작", `무료 크레딧 ${free}개로 바로 시작`, 1],
    // 요금제 — 가격 조각(카드마다 하나)과 카드 세 장이 줄을 함께 쓰는 모양(subgrid), 카드 아래 기념가 한 줄
    [oldPrice("", "19,900원", "199원"), priceNow(starter), 1],
    [oldPrice(oldBadge("#7c3aed", 12), "34,900원", "175원"), priceNow(basic), 1],
    [oldPrice(oldBadge("#c026d3", 29), "69,900원", "140원"), priceNow(pro), 1],
    [`<div class="grid md:grid-cols-3 gap-5">${CARD}`, `<div class="grid md:grid-cols-3 gap-5 md:gap-y-0">${CARD_NOW}`, 1],
    [CARD, CARD_NOW, 2],
    [CRITERIA, `${render(LaunchPriceNote, { className: "mt-4" })}${CRITERIA}`, 1],
    // 유효기간(과 거기서 나온 'N배')
    ["크레딧 · 유효기간 90일<", `크레딧 · 유효기간 ${starter.validityDays}일<`, 1],
    ["유효기간 90일 · 재충전 시 함께 연장<", `유효기간 ${starter.validityDays}일 · 재충전 시 함께 연장<`, 1],
    ["크레딧 · 유효기간 180일<", `크레딧 · 유효기간 ${basic.validityDays}일<`, 1],
    [">유효기간 180일<", `>유효기간 ${basic.validityDays}일<`, 1],
    ["Starter의 2배<", `Starter의 ${times(basic.validityDays)}배<`, 1],
    ["크레딧 · 유효기간 365일<", `크레딧 · 유효기간 ${pro.validityDays}일<`, 1],
    [">유효기간 365일<", `>유효기간 ${pro.validityDays}일<`, 1],
    ["Starter의 4배<", `Starter의 ${times(pro.validityDays)}배<`, 1],
  ];
  // FAQ 의 유효기간 예시 문장(lib/faqs.ts)의 숫자는 출시 세션이 고친다 — 문장 모양은 잠그고 숫자만 지금 faqs.ts 를 따른다(화면·JSON-LD 두 곳)
  const example = /예를 들어 \d+크레딧\(7일 남음\)이 있을 때 \d+크레딧\(\d+일\)을 충전하면 \d+크레딧을 \d+일 동안 쓸 수 있습니다\./;
  const before = base.match(example)?.[0];
  const now = FAQS.map((item) => item.a.match(example)?.[0]).find(Boolean);
  assert.ok(before && now, "FAQ 유효기간 예시 문장");
  spots.push([before, now, 2]);

  // 표식으로 먼저 바꾸고 마지막에 채운다 — 새 값이 다른 자리의 옛 값과 겹쳐 두 번 바뀌지 않게
  let out = base;
  spots.forEach(([from, , expected], i) => {
    const parts = out.split(from);
    assert.equal(parts.length - 1, expected, `바꿔 끼울 자리 수: ${from}`);
    out = parts.join(`\u0000${i}\u0000`);
  });
  return out.replace(/\u0000(\d+)\u0000/g, (_, i: string) => spots[Number(i)][1]);
}

// ───────────────────────── 서버: 홈 page.tsx 를 실제로 불러 스위치 → 화면까지 ─────────────────────────
// 진짜 홈(page.tsx → HomeClient → 모든 구역 컴포넌트)을 Node 에서 그린다. DB 는 가짜(web-entry.test.ts 와 같은 방식),
// 브라우저 상태(isLoggedIn)는 처음 그릴 때처럼 로그아웃이다.

const { default: Home } = await import("../../app/page.tsx");
const { fakeAdminClient, newDbControl } = await import("../../lib/web-convert/server/test-support/fake-db.ts");

type DbControl = ReturnType<typeof newDbControl>;
type World = { __webWorld?: { admin: unknown } };
type HomeElement = ReactElement<{ webOpen: boolean; business: { phone: string; privacyOfficer: string } | null }>;
const FLAG = "web_convert_disabled";

/** env 와 가짜 DB 를 깔고 홈을 서버에서 만든다 — 시험끼리 섞이지 않게 끝나면 되돌린다 */
async function renderHome(options: { env?: string; rows?: Array<{ key: string; value: unknown }>; error?: string; brokenClient?: boolean } = {}) {
  const before = process.env.WEB_CONVERT_KILL_SWITCH;
  if (options.env === undefined) delete process.env.WEB_CONVERT_KILL_SWITCH;
  else process.env.WEB_CONVERT_KILL_SWITCH = options.env;
  const db = newDbControl(() => 0, {
    tables: { service_flags: options.rows ?? [] } as unknown as DbControl["tables"],
    tableErrors: options.error ? { service_flags: options.error } : {},
  });
  (globalThis as World).__webWorld = {
    get admin(): unknown {
      if (options.brokenClient) throw new Error("supabaseUrl is required.");
      return fakeAdminClient(db);
    },
  };
  const log = console.error;
  console.error = () => {};
  try {
    const element = (await Home()) as HomeElement;
    return { element, html: renderToStaticMarkup(element) };
  } finally {
    console.error = log;
    delete (globalThis as World).__webWorld;
    if (before === undefined) delete process.env.WEB_CONVERT_KILL_SWITCH;
    else process.env.WEB_CONVERT_KILL_SWITCH = before;
  }
}

const openHtml = () => renderHome().then((r) => r.html);
const closedHtml = () => renderHome({ rows: [{ key: FLAG, value: true }] }).then((r) => r.html);

/** `<section …id="x"…>` 부터 그 구역의 </section> 까지(홈의 구역은 서로 겹치지 않는다). 없으면 빈 문자열 */
const sectionById = (html: string, id: string) => html.match(new RegExp(`<section id="${id}"[\\s\\S]*?</section>`))?.[0] ?? "";
/** 첫 화면 구역 = 상단 </header> 뒤의 첫 <section> */
const heroOf = (html: string) => {
  const from = html.indexOf("<section", html.indexOf("</header>"));
  return html.slice(from, html.indexOf("</section>", from) + "</section>".length);
};

// ───────────────────────── 꺼짐 = 작업 직전 홈 그대로 ─────────────────────────

test("홈 서버(꺼짐): 전체 HTML 이 작업 직전 홈(85313d5)과 글자 하나까지 같다 — 가입 무료 수·요금제 값 자리만 지금 상수", async () => {
  const html = await closedHtml();
  const expected = closedExpected();
  if (html === expected) return;
  let at = 0;
  while (at < html.length && html[at] === expected[at]) at++;
  assert.fail(`닫힘 홈이 달라졌다(길이 ${html.length} / 기준 ${expected.length}). 첫 차이 위치 ${at}\n지금: …${html.slice(Math.max(0, at - 120), at + 160)}…\n기준: …${expected.slice(Math.max(0, at - 120), at + 160)}…`);
});

test("상단 메뉴: 닫힘 = 옛 홈(변환하기 없음, 기능 · 변환 결과 · 사용법 순)", () => {
  assert.equal(renderToStaticMarkup(NavSectionLinks({ webOpen: false })), oldPiece("navClosed", 0));
});

test("히어로 버튼(닫힘 전용): 옛 홈 99a20d2 그대로(로그아웃·로그인)", () => {
  assert.equal(renderToStaticMarkup(HeroActions({ isLoggedIn: false })), oldPiece("heroClosedLoggedOut", 2));
  assert.equal(renderToStaticMarkup(HeroActions({ isLoggedIn: true })), oldPiece("heroClosedLoggedIn", 1));
});

test("가격·가입 무료 수는 글자로 적지 않는다(홈 화면 코드·구조화 데이터) — lib/plans.ts·limits.ts 의 상수에서만", async () => {
  const files = [
    "app/HomeClient.tsx",
    "app/structured-data.tsx",
    "app/help/program-guide/page.tsx",
    "components/AnnouncementBar.tsx",
    "components/home/HeroOpen.tsx",
    "components/home/HomeEntry.tsx",
    "components/home/ProgramGuide.tsx",
    "components/home/ProgramWindowMock.tsx",
    "components/home/WebGuide.tsx",
    "lib/web-entry-copy.ts",
    "lib/web-guide.ts",
  ];
  const literal = /\d{1,3}(,\d{3})+\s?원|\d{4,}\s?원|\d+\s?(문제|개|크레딧)\s?(까지\s)?무료|무료\s(크레딧\s)?\d+\s?(문제|개|크레딧)/;
  for (const file of files) {
    const code = read(file)
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n");
    assert.equal(code.match(literal)?.[0], undefined, `${file}: 숫자를 글자로 적었다`);
  }
  // 검색용 구조화 데이터의 가격 문장은 Starter 요금제에서 만든다
  const { default: StructuredData } = await import("../../app/structured-data.tsx");
  const html = render(StructuredData);
  const expected = `가입 시 ${SIGNUP_FREE_CREDITS}문제 무료 제공. ${PLANS[0].credits}문제 ${PLANS[0].price.toLocaleString("ko-KR")}원부터 · 월 구독 없음.`;
  assert.ok(html.includes(`"description":"${expected}"`), expected);
});

test("꺼짐 화면에는 웹 입구·웹 안내의 글자와 주소가 하나도 없고, 옛 문구는 그대로다", async () => {
  const closed = await closedHtml();
  const webOnly = [
    `href="${WEB_CONVERT_PATH}"`,
    PROGRAM_GUIDE_PATH,
    HOME_UPLOAD_COPY.tagline,
    HOME_UPLOAD_COPY.dropHere,
    HOME_UPLOAD_COPY.everywhere,
    WEB_GUIDE_COPY.title,
    DOWNLOAD_GUIDE_LINK,
    "이제 웹에서도 변환돼요",
    WEB_CONVERT_FAQ.q,
    WEB_MAC_FAQ.q,
    'type="file"',
  ];
  for (const text of webOnly) assert.ok(!closed.includes(text), `닫힘 홈에 웹 입구가 보임: ${text}`);
  const N = SIGNUP_FREE_CREDITS;
  for (const text of ["Windows용 다운로드", "내 카톡으로 보내 두기", `회원가입 시 ${N}크레딧 무료지급`, "Windows 10/11 전용 · 문제 속 그림은 크레딧 차감 없이", "해설까지, AI로 한 번에.", `회원가입하면 문제 ${N}개 무료`, `회원가입하고 ${N}문제 무료로 시작`, "해설 생성 기능 출시"]) {
    assert.ok(closed.includes(text), `닫힘 홈에 옛 문구가 없음: ${text}`);
  }
  const loggedIn = renderToStaticMarkup(HeroActions({ isLoggedIn: true }));
  assert.ok(loggedIn.includes("사용법 보기") && loggedIn.includes('href="#guide"'));
  assert.ok(!loggedIn.includes("회원가입하고"), "로그인 상태에 가입 버튼이 보임");
});

// ───────────────────────── 켜짐 — 첫 화면은 '올리는 화면' ─────────────────────────

test("상단 메뉴(켜짐): 변환하기 · 사용법(lg 이상) · 기능 · 변환 결과(xl 이상) 순서", () => {
  const nav = renderToStaticMarkup(NavSectionLinks({ webOpen: true }));
  const links = [...nav.matchAll(/<a href="([^"]+)" class="([^"]*)">([^<]*)<\/a>/g)].map((m) => ({ href: m[1], cls: m[2], text: m[3] }));
  assert.deepEqual(
    links.map((l) => [l.href, l.text]),
    [[WEB_CONVERT_PATH, HOME_WEB_COPY.nav], ["#guide", "사용법"], ["#features", "기능"], ["#showcase", "변환 결과"]],
  );
  assert.match(links[1].cls, /(^| )hidden lg:inline( |$)/);
  assert.match(links[3].cls, /(^| )hidden xl:inline( |$)/);
  assert.ok(!/hidden/.test(links[0].cls) && !/hidden/.test(links[2].cls), "변환하기·기능은 늘 보여야 한다");
});

test("홈(켜짐): h1 은 하나 — 첫 화면의 '수학문제 OCR, PDF와 이미지를, 편집 가능한 HWP로', 옛 알약·해설 한 줄은 없다", async () => {
  const open = await openHtml();
  assert.equal(count(open, "<h1"), 1);
  const hero = heroOf(open);
  assert.match(hero, /<h1[^>]*>수학문제 OCR,<br\/>PDF와 이미지를<br\/>편집 가능한 <span class="text-\[var\(--accent\)\]">HWP<\/span>로<\/h1>/);
  assert.ok(hero.includes(HOME_UPLOAD_COPY.tagline));
  // 숫자가 무엇이든 잡는다(상수가 바뀌거나 글자로 적힌 옛 숫자가 새어 나와도)
  assert.doesNotMatch(open, /회원가입하면 문제 \d+개 무료/, "열림에 닫힘의 알약 배지가 남음");
  assert.ok(!hero.includes("해설까지, AI로 한 번에."));
  assert.ok(hero.includes(HOME_UPLOAD_COPY.dropHere) && hero.includes(HOME_UPLOAD_COPY.pick));
  assert.ok(!hero.includes("mathocr.ai.kr"), "브라우저 창 모양 틀은 없다 — 예시 그림으로 보인다(12-28 사용자)");
  assert.ok(!open.includes(HOME_UPLOAD_COPY.loading), "파일을 받기 전에는 '넘어가는 중' 문구가 없어야 한다");
  assert.ok(!hero.includes('href="/convert"'), "첫 화면은 링크가 아니라 파일 고르기다");
});

test("홈(켜짐): 파일 입력 — 고르기는 여러 개(사진·PDF), 카메라는 촬영", () => {
  const hero = render(HeroOpen, { isLoggedIn: false, downloadGuideOpen: false });
  assert.match(hero, /<input type="file" accept="image\/\*,application\/pdf,\.pdf" multiple="" class="hidden"\/>/);
  assert.match(hero, /<input type="file" accept="image\/\*" capture="environment" class="hidden"\/>/);
  assert.equal(count(hero, 'type="file"'), 2);
});

test("홈(켜짐): 손가락 기기·좁은 창 = 사진 찍기(주) → 사진·PDF 고르기 / 마우스 md 이상 = 올리기 칸 — 둘 중 하나만 보인다", () => {
  const hero = render(HeroOpen, { isLoggedIn: false, downloadGuideOpen: false });
  // 손가락 묶음은 pointer-fine:md:hidden, 올리기 칸은 hidden pointer-fine:md:flex — 서로 정확히 반대다
  const camera = hero.indexOf(HOME_UPLOAD_COPY.camera);
  assert.ok(camera > 0 && camera < hero.indexOf(HOME_UPLOAD_COPY.pickMobile), "휴대폰 순서: 촬영 → 고르기");
  assert.match(hero, /<div class="pointer-fine:md:hidden"><button[^>]*class="btn-primary [^"]*h-14 w-full/);
  assert.match(hero, /<div class="hidden min-h-[^"]* border-dashed [^"]*pointer-fine:md:flex/);
});

// 12-28 사용자 결정: 첫 화면에 프로그램 안내가 있으면 웹 변환과 헷갈린다 — 상단 메뉴 [다운로드]와 #download 구역에만 둔다
test("홈(켜짐): 첫 화면에는 PC 프로그램 안내가 없고(로그인 여부 무관), 다운로드 구역에는 PC 버튼·휴대폰 보내기 버튼이 그대로 있다", async () => {
  for (const isLoggedIn of [false, true]) {
    const hero = render(HeroOpen, { isLoggedIn, downloadGuideOpen: false });
    assert.doesNotMatch(hero, /프로그램|설치 링크|다운로드|<a /);
  }
  const open = await openHtml();
  assert.match(open.slice(0, open.indexOf("</header>")), /<a href="#download"[^>]*>다운로드<\/a>/);
  const download = sectionById(open, "download");
  assert.ok(download.includes("Windows용 다운로드") && download.includes("내 카톡으로 보내 두기"));
});

test("홈(켜짐): '가입하면 N문제 무료'는 로그아웃일 때만", () => {
  const out = render(HeroOpen, { isLoggedIn: false, downloadGuideOpen: false });
  const logged = render(HeroOpen, { isLoggedIn: true, downloadGuideOpen: false });
  assert.ok(out.includes(HOME_UPLOAD_COPY.everywhere) && out.includes(HOME_UPLOAD_COPY.free));
  assert.ok(logged.includes(HOME_UPLOAD_COPY.everywhere) && !logged.includes(HOME_UPLOAD_COPY.free));
  assert.doesNotMatch(logged, /가입하면 \d+문제 무료/);
});

test("홈(켜짐): 첫 화면 → 4가지 장점 → 웹 사용법(#guide) → 기능 순서(12-28 사용자 결정)", async () => {
  const open = await openHtml();
  const afterHero = open.slice(open.indexOf(heroOf(open)) + heroOf(open).length);
  const benefits = afterHero.slice(0, afterHero.indexOf("</section>") + "</section>".length);
  assert.match(benefits, /^<section /);
  let at = -1;
  for (const title of ["수식편집기 객체", "해설 생성", "그림은 무료", "AI 교차 검증"]) {
    const next = benefits.indexOf(title);
    assert.ok(next > at, `첫 화면 바로 아래 장점 띠에 순서대로 있어야 한다: ${title}`);
    at = next;
  }
  const guide = sectionById(open, "guide");
  assert.ok(afterHero.startsWith(benefits + guide), "장점 띠 바로 다음이 웹 사용법");
  assert.ok(afterHero.startsWith('<section id="features"', benefits.length + guide.length), "웹 사용법 바로 다음이 기능");
});

test("홈(켜짐): 웹 사용법(#guide) — 영상 하나·4단계·그림 4장", async () => {
  const open = await openHtml();
  assert.equal(count(open, 'id="guide"'), 1);
  const guide = sectionById(open, "guide");
  assert.deepEqual([...guide.matchAll(/<h3[^>]*>([^<]*)<\/h3>/g)].map((m) => m[1]), WEB_GUIDE_COPY.steps.map((s) => s.title));
  const images = [...guide.matchAll(/<img [^>]*>/g)].map((m) => m[0]);
  assert.equal(images.length, 4);
  images.forEach((tag, i) => {
    assert.ok(tag.includes(`src="${WEB_GUIDE_IMAGES[i].src}"`), tag);
    assert.ok(tag.includes(`width="${WEB_GUIDE_IMAGES[i].width}"`) && tag.includes(`height="${WEB_GUIDE_IMAGES[i].height}"`), tag);
    assert.ok(tag.includes('loading="lazy"') && /alt="[^"]{20,}"/.test(tag), tag);
  });
  assert.ok(!guide.includes("준비 중"));
  // 영상은 4단계보다 앞에 하나 — 누르기 전에는 첫 화면 그림만 받는다(약 7MB 를 모두에게 내려보내지 않게)
  assert.ok(WEB_GUIDE_VIDEO);
  const videos = [...guide.matchAll(/<video [^>]*>/g)].map((m) => m[0]);
  assert.equal(videos.length, 1);
  assert.ok(videos[0].includes(`src="${WEB_GUIDE_VIDEO.src}"`) && videos[0].includes(`poster="${WEB_GUIDE_VIDEO.poster}"`), videos[0]);
  assert.ok(videos[0].includes('preload="none"') && videos[0].includes("controls") && /playsinline/i.test(videos[0]), videos[0]);
  assert.doesNotMatch(videos[0], /autoplay/i);
  assert.ok(guide.indexOf("<video ") < guide.indexOf("<h3"), "영상이 4단계보다 앞");
  assert.ok(guide.includes(`href="${PROGRAM_GUIDE_PATH}"`) && guide.includes(WEB_GUIDE_COPY.programLink));
  // 붙여넣기 단축키: 서버 렌더는 Ctrl(맥 ⌘ 는 마운트 뒤에 바뀐다)
  assert.ok(guide.includes("Ctrl+V") && !guide.includes("⌘"));
  // 붙여넣기 안내는 손가락 기기에서 숨긴다 — CSS 라 서버가 그린 첫 화면부터 맞다(올리기 창과 같은 pointer-fine 기준)
  assert.match(guide, /<span class="hidden pointer-fine:inline"> 캡처한 이미지는 Ctrl\+V로 붙여 넣어도 돼요\.<\/span>/);
  assert.equal(count(guide, "붙여 넣어도"), 1, "숨김 칸 밖에 같은 문장이 있으면 안 된다");
});

test("웹 사용법 그림: 767px 이하에서만 휴대폰 그림(<picture>), 쓰지 않는 쪽은 미리 받지 않고, 휴대폰에서는 최대 390px 가운데", async () => {
  const open = await openHtml();
  const guide = sectionById(open, "guide");
  assert.equal(WEB_GUIDE_NARROW_MEDIA, "(max-width: 767px)");
  const pictures = [...guide.matchAll(/<picture>(.*?)<\/picture>/g)].map((m) => m[1]);
  assert.equal(pictures.length, 4);
  pictures.forEach((inner, i) => {
    const { narrow, src } = WEB_GUIDE_IMAGES[i];
    // source 가 img 보다 앞에 있어야 브라우저가 휴대폰 그림만 받는다
    assert.match(inner, /^<source [^>]*\/?><img [^>]*\/?>$/, inner);
    const source = inner.match(/<source [^>]*>/)![0];
    assert.ok(source.includes(`media="${WEB_GUIDE_NARROW_MEDIA}"`), source);
    assert.match(source, new RegExp(`srcset="${narrow.src}"`, "i"));
    assert.ok(source.includes(`width="${narrow.width}"`) && source.includes(`height="${narrow.height}"`), source);
    assert.ok(inner.includes(`src="${src}"`), inner);
    assert.notEqual(narrow.src, src);
  });
  assert.doesNotMatch(open, /<link[^>]*rel="preload"[^>]*guide\/web/);
  assert.equal([...guide.matchAll(/<figure class="[^"]*\bmax-md:mx-auto max-md:w-full max-md:max-w-\[390px\][^"]*">/g)].length, 4);
  for (const image of WEB_GUIDE_IMAGES) assert.doesNotMatch(image.alt, /\d+\s*문제\s*무료|무료\s*\d/, image.alt);
});

test("웹 사용법 그림: public/ 에 있고, WebP 이고, 150KB 이하이며, 선언한 크기와 같다(PC·휴대폰 8장)", () => {
  const all = WEB_GUIDE_IMAGES.flatMap((image) => [image, image.narrow]);
  assert.equal(new Set(all.map((image) => image.src)).size, 8);
  for (const image of all) {
    const file = path.join(ROOT, "public", image.src);
    assert.ok(existsSync(file), `그림 없음: ${image.src}`);
    const bytes = readFileSync(file);
    assert.ok(bytes.length <= 150 * 1024, `${image.src} 가 150KB 를 넘음: ${bytes.length}`);
    assert.equal(bytes.toString("latin1", 0, 4), "RIFF", image.src);
    assert.equal(bytes.toString("latin1", 8, 12), "WEBP", image.src);
    const chunk = bytes.toString("latin1", 12, 16);
    let width = 0;
    let height = 0;
    if (chunk === "VP8 ") {
      width = bytes.readUInt16LE(26) & 0x3fff;
      height = bytes.readUInt16LE(28) & 0x3fff;
    } else if (chunk === "VP8L") {
      const bits = bytes.readUInt32LE(21);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
    } else {
      assert.equal(chunk, "VP8X", image.src);
      width = bytes.readUIntLE(24, 3) + 1;
      height = bytes.readUIntLE(27, 3) + 1;
    }
    assert.deepEqual([width, height], [image.width, image.height], image.src);
  }
});

test("웹 사용법 영상: public/ 에 있고, 받는 대로 재생되는 mp4(moov 가 mdat 앞)이고, 길이가 선언과 같으며, 첫 화면 그림은 150KB 이하 WebP", () => {
  assert.ok(WEB_GUIDE_VIDEO);
  const mp4 = readFileSync(path.join(ROOT, "public", WEB_GUIDE_VIDEO.src));
  assert.ok(mp4.length <= 10 * 1024 * 1024, `영상이 10MB 를 넘음: ${mp4.length}`);
  assert.equal(mp4.toString("latin1", 4, 8), "ftyp");
  const moov = mp4.indexOf("moov", 0, "latin1");
  const mdat = mp4.indexOf("mdat", 0, "latin1");
  assert.ok(moov > 0 && moov < mdat, "moov 가 뒤에 있으면 다 받은 뒤에야 재생된다");
  assert.ok(mp4.includes("avc1", 0, "latin1") && mp4.includes("mp4a", 0, "latin1"), "H.264 + AAC");
  // mvhd(판 0): 표시 4 + 판·표시 4 + 만든 때 4 + 고친 때 4 뒤에 시간 단위·길이
  const mvhd = mp4.indexOf("mvhd", 0, "latin1");
  assert.equal(mp4[mvhd + 4], 0);
  const seconds = mp4.readUInt32BE(mvhd + 20) / mp4.readUInt32BE(mvhd + 16);
  assert.ok(Math.abs(seconds - WEB_GUIDE_VIDEO.durationSeconds) < 0.5, `실제 길이 ${seconds}초`);
  const poster = readFileSync(path.join(ROOT, "public", WEB_GUIDE_VIDEO.poster));
  assert.ok(poster.length <= 150 * 1024);
  assert.equal(poster.toString("latin1", 8, 12), "WEBP");
});

test("웹 사용법 영상: 값이 채워지면 VideoObject 를 만들고, 공개한 때가 없거나 길이·시간대가 틀리면 만들지 않는다", async () => {
  const video = { src: "/guide/web/usage.mp4", poster: "/guide/web/usage.jpg", durationSeconds: 140, uploadDate: "2027-01-05T09:00:00+09:00", name: "웹 변환 사용법", description: "올리고 받는 순서" };
  const data = buildWebGuideVideo(video) as Record<string, unknown> | null;
  assert.ok(data);
  assert.equal(data["@type"], "VideoObject");
  assert.equal(data.duration, "PT2M20S");
  assert.equal(data.uploadDate, video.uploadDate);
  assert.equal(buildWebGuideVideo({ ...video, durationSeconds: 0 }), null);
  assert.equal(buildWebGuideVideo({ ...video, uploadDate: "2027-01-05" }), null);
  assert.equal(buildWebGuideVideo({ ...video, uploadDate: null }), null);
  // 홈의 실제 영상 — 공개한 때를 채우면 VideoObject 가 하나 나가고, 비어 있는 동안에는 영상만 보인다. 채운 값은 시간대가 있어야 한다
  assert.ok(WEB_GUIDE_VIDEO);
  const { uploadDate, src } = WEB_GUIDE_VIDEO;
  assert.ok(uploadDate === null || hasTimezone(uploadDate), String(uploadDate));
  const guide = sectionById(await openHtml(), "guide");
  assert.equal(count(guide, '"@type":"VideoObject"'), uploadDate === null ? 0 : 1);
  assert.equal(count(guide, `${src}"}`) + count(guide, `${src}",`), uploadDate === null ? 0 : 1);
  assert.equal(isoDuration(61), "PT1M1S");
  assert.equal(isoDuration(3600), "PT1H");
  assert.equal(isoDuration(Number.NaN), null);
  assert.equal(hasTimezone("2027-01-05T09:00:00Z"), true);
  assert.equal(hasTimezone("2027-01-05T09:00:00"), false);
});

test("옛 프로그램 사용법 영상(VideoObject): 켜짐 홈에는 0번, 꺼짐 홈에는 1번, /help/program-guide 에는 1번", async () => {
  // 새 웹 사용법 영상(/guide/web/)의 구조화 데이터와 섞이지 않게 옛 영상의 주소로 센다
  const video = (html: string) => count(html, '/guide/usage-guide.mp4","inLanguage"');
  assert.equal(video(await openHtml()), 0);
  assert.equal(video(await closedHtml()), 1);
  const { default: ProgramGuidePage, metadata } = await import("../../app/help/program-guide/page.tsx");
  const page = render(ProgramGuidePage);
  assert.equal(video(page), 1);
  assert.equal(count(page, "<h1"), 1);
  assert.match(page, /<h1[^>]*>처음 쓰는 분도 2분이면 충분합니다<\/h1>/);
  assert.equal(count(page, "<video"), 1);
  assert.equal(count(page, ">Windows 프로그램 사용법</div>"), 1, "탭 제목만이 아니라 화면에도 무엇의 사용법인지 보인다");
  assert.equal((metadata as { title?: unknown }).title, "Windows 프로그램 사용법");
  assert.equal((metadata as { alternates?: { canonical?: unknown } }).alternates?.canonical, PROGRAM_GUIDE_PATH);
});

test("프로그램 사용법 구역: 꺼짐 홈의 h2 판과 /help/program-guide 의 h1 판은 제목 태그와 위의 작은 글만 다르다", () => {
  const h2 = render(ProgramGuide, { heading: "h2" });
  const h1 = render(ProgramGuide, { heading: "h1", label: "Windows 프로그램 사용법" });
  assert.equal(h1.replace("<h1 ", "<h2 ").replace("</h1>", "</h2>").replace(">Windows 프로그램 사용법</div>", ">사용법</div>"), h2);
  assert.equal(count(h2, "<h1"), 0);
});

test("/convert 미리 받기: 손가락 기기의 두 버튼도 손을 댄 순간 받고, 첫 화면이 뜰 때는 받지 않는다(직접 부르는 자리 없음, 한 번만)", () => {
  const code = read("components/home/HeroOpen.tsx");
  const touch = code.slice(code.indexOf('<div className="pointer-fine:md:hidden">'), code.indexOf("<input ref={pickRef}"));
  assert.equal(count(touch, "onPointerDown={prefetch}"), 2, "[시험지 사진 찍기]·[사진·PDF 고르기]");
  assert.match(code, /if \(prefetched\.current\) return;\s*prefetched\.current = true;\s*router\.prefetch\(WEB_CONVERT_PATH\);/);
  assert.equal(count(code, "router.prefetch("), 1);
  assert.doesNotMatch(code, /\bprefetch\(\)/);
});

test("홈(켜짐): 프로그램 창 그림은 첫 화면이 아니라 다운로드 구역에, 그 아래 프로그램 사용법 링크", async () => {
  const MOCK = "AI MathOCR — 수학문제 PDF/이미지 → HWP 변환";
  const open = await openHtml();
  const closed = await closedHtml();
  assert.equal(count(open, MOCK), 1);
  assert.ok(!heroOf(open).includes(MOCK));
  assert.ok(sectionById(open, "download").includes(MOCK));
  assert.ok(heroOf(closed).includes(MOCK));
  assert.ok(!sectionById(closed, "download").includes(MOCK));
  const link = sectionById(open, "download").match(/<a href="\/help\/program-guide"[^>]*>([^<]*)<\/a>/);
  assert.equal(link?.[1], DOWNLOAD_GUIDE_LINK);
});

test("홈 서버: 켜짐·꺼짐의 차이는 배너·상단 메뉴·첫 화면·사용법·다운로드 덧붙임·FAQ·해설과 문제 수 문장뿐 — 나머지는 글자 하나까지 같다", async () => {
  const open = await openHtml();
  const closed = await closedHtml();
  const cut = (html: string, part: string, name: string) => {
    assert.ok(part.length > 0 && count(html, part) === 1, `${name}: 한 번만 있어야 한다`);
    return html.replace(part, () => `[${name}]`);
  };
  const fold = (html: string, web: boolean) => {
    let out = cut(html, render(AnnouncementBar, { webOpen: web }), "배너");
    out = cut(out, renderToStaticMarkup(NavSectionLinks({ webOpen: web })), "상단 메뉴");
    out = cut(out, heroOf(out), "첫 화면");
    out = cut(out, sectionById(out, "faq"), "FAQ");
    return out;
  };
  // 사용법: 켜짐은 장점 띠 바로 뒤의 #guide, 꺼짐은 기능 뒤의 #guide — 둘 다 빼면 같은 자리 흔적만 남는다
  let openRest = fold(open, true);
  openRest = openRest.replace(sectionById(openRest, "guide"), "");
  let closedRest = fold(closed, false);
  closedRest = closedRest.replace(sectionById(closedRest, "guide"), "");
  // 다운로드 구역: 켜짐에만 덧붙는 두 덩어리(링크 문단 · 프로그램 창)를 빼면 같다
  const linkParagraph = openRest.match(/<p class="mt-8 text-sm"><a href="\/help\/program-guide"[\s\S]*?<\/p>/)?.[0] ?? "";
  openRest = cut(openRest, linkParagraph, "링크").replace("[링크]", "");
  const mockBlock = openRest.match(/<div class="hidden sm:block min-w-0 max-w-4xl mx-auto mt-14">[\s\S]*?<\/div>(?=<\/div><\/section>)/)?.[0] ?? "";
  openRest = cut(openRest, mockBlock, "그림").replace("[그림]", "");
  // 12-28: 해설은 프로그램에만, 문제 수는 웹 30·프로그램 50 — 켜짐에서만 달라지는 문장(켜짐 글 → 꺼짐 글). 이 밖의 글이 달라지면 실패한다.
  const { WEB_MAX_PROBLEMS } = await import("../../lib/web-convert/limits.ts");
  const swaps: Array<[string, string]> = [
    ["Windows 프로그램에서 문제별 해설까지 함께", "해설 PDF가 없어도 문제별 해설까지 함께"],
    ['<p class="-mt-1 mb-4 text-sm font-semibold text-[#D9F99D]">해설 생성은 Windows 프로그램에서 쓸 수 있습니다.</p>', ""],
    ["해설지가 없는 시험지도 괜찮습니다. 프로그램 우측 목록의", "해설지가 없는 시험지도 괜찮습니다. 우측 목록의"],
    ["여러 페이지도 한 번에</h3>", "한 번에 최대 50문제</h3>"],
    [`한 번에 변환합니다. 웹은 최대 ${WEB_MAX_PROBLEMS}문제, Windows 프로그램은 최대 50문제까지입니다. 진행률이`, "한 번에 최대 50문제까지 변환합니다. 진행률이"],
    ["Windows 프로그램에서는 해설 PDF가 있으면", "해설 PDF가 있으면"],
    // 다운로드 구역 — 휴대폰에서도 웹으로 변환되니 '모바일에서는 설치할 수 없습니다'로 끝내지 않는다(12-28 사용자 승인 문구)
    ["PC 프로그램도 있어요</h2>", "Windows PC에서 시작하세요</h2>"],
    [
      "해설 생성까지 필요하면 Windows PC에 프로그램을 설치해 보세요. 문제 변환은 지금 이 휴대폰에서도 바로 됩니다.",
      "AI MathOCR은 한글(HWP)과 연동되는 Windows 데스크톱 프로그램이라 모바일에서는 설치할 수 없습니다.",
    ],
  ];
  for (const [openText, closedText] of swaps) {
    assert.equal(count(openRest, openText), 1, `켜짐에 한 번만: ${openText}`);
    assert.equal(count(closedRest, openText), 0, `꺼짐에 새어 나옴: ${openText}`);
    openRest = openRest.replace(openText, () => closedText);
  }
  assert.equal(openRest, closedRest);
});

test("홈 서버: 스위치가 켜져 있으면(플래그 행 없음·false) 올리는 화면이, 그 밖에는 모두 닫힘", async () => {
  for (const rows of [[], [{ key: FLAG, value: false }]]) {
    const { element, html } = await renderHome({ rows });
    assert.equal(element.props.webOpen, true);
    assert.ok(html.includes(HOME_UPLOAD_COPY.dropHere) && html.includes(`>${HOME_WEB_COPY.nav}</a>`));
  }
  const cases: Array<[string, Parameters<typeof renderHome>[0]]> = [
    ["DB web_convert_disabled=true", { rows: [{ key: FLAG, value: true }] }],
    ["env 킬스위치(개행 포함)", { env: "true\r\n", rows: [{ key: FLAG, value: false }] }],
    ["DB 조회 오류", { error: "connection refused" }],
    ["DB 클라이언트 예외", { brokenClient: true }],
  ];
  for (const [name, options] of cases) {
    const { element, html } = await renderHome(options);
    assert.equal(element.props.webOpen, false, name);
    assert.equal(html, closedExpected(), `${name}: 닫힘 홈이 기준과 다름`);
  }
});

// ───────────────────────── 눌렀을 때 나가는 GA 이벤트 ─────────────────────────

type Sent = { name: string; params: Record<string, unknown> };
type Link = { href: string; sent: Sent[] };

/** 요소 트리에서 <a> 를 모아 각각 눌러 보고, 나간 GA 이벤트를 적는다(함수 컴포넌트는 펼치지 않는다) */
function clickAllLinks(node: ReactNode): Link[] {
  const links: Link[] = [];
  const walk = (child: ReactNode): void => {
    if (Array.isArray(child)) return child.forEach(walk);
    if (!isValidElement(child)) return;
    const element = child as ReactElement<{ href?: string; onClick?: () => void; children?: ReactNode }>;
    if (element.type === "a") {
      const sent: Sent[] = [];
      const world = globalThis as { window?: unknown };
      const before = world.window;
      world.window = { gtag: (_command: string, name: string, params: Record<string, unknown>) => sent.push({ name, params }) };
      try {
        element.props.onClick?.();
      } finally {
        if (before === undefined) delete world.window;
        else world.window = before;
      }
      links.push({ href: String(element.props.href), sent });
    }
    walk(element.props.children);
  };
  walk(node);
  return links;
}

const events = (links: Link[]) => links.map((link) => `${link.href} → ${link.sent.map((s) => `${s.name}:${s.params.label}${s.params.location ? `@${s.params.location}` : ""}`).join(",")}`);

test("GA: 상단 메뉴 — 닫힘은 옛 라벨·순서, 켜짐은 web_convert_nav 가 맨 앞이고 사용법이 그 다음(이름은 그대로)", () => {
  assert.deepEqual(events(clickAllLinks(NavSectionLinks({ webOpen: false }))), [
    "#features → nav_click:features",
    "#showcase → nav_click:showcase",
    "#guide → nav_click:guide",
  ]);
  assert.deepEqual(events(clickAllLinks(NavSectionLinks({ webOpen: true }))), [
    "/convert → nav_click:web_convert_nav",
    "#guide → nav_click:guide",
    "#features → nav_click:features",
    "#showcase → nav_click:showcase",
  ]);
});

test("GA: 닫힘 히어로 — 옛 라벨(가입 cta_click sign_up_free_15/hero 등)", () => {
  assert.deepEqual(events(clickAllLinks(HeroActions({ isLoggedIn: false }))), [
    "/auth/signup → cta_click:sign_up_free_15@hero",
    "#download → nav_click:download_hero_secondary",
  ]);
  assert.deepEqual(events(clickAllLinks(HeroActions({ isLoggedIn: true }))), [
    "#download → nav_click:download_hero",
    "#guide → nav_click:guide_hero",
  ]);
});

test("GA: 켜짐 첫 화면·사용법·다운로드 구역의 호출 이름", () => {
  const hero = read("components/home/HeroOpen.tsx");
  assert.match(hero, /trackEvent\("cta_click", \{ label: "home_upload", location: "hero", method \}\)/);
  assert.match(read("components/home/WebGuide.tsx"), /trackEvent\("nav_click", \{ label: "program_guide_link" \}\)/);
  assert.match(read("app/HomeClient.tsx"), /trackEvent\("nav_click", \{ label: "program_guide_download" \}\)/);
});

// ───────────────────────── FAQ — 화면과 구조화 데이터(JSON-LD) 양쪽 ─────────────────────────

// 웹 전용 항목(웹 변환 · 맥)은 켜졌을 때만. 꺼짐 목록은 '웹 전용 항목을 뺀 기본 목록'이다
const WEB_ITEMS = [WEB_CONVERT_FAQ, WEB_MAC_FAQ].map((item) => ({ group: "시작하기 전에", ...item }));
const BASE = FAQS.filter((item) => !WEB_ONLY_FAQ_QUESTIONS.includes(item.q));
/** 웹 항목이 목록 안에 들어 있는 상태 */
const WITH_WEB_ITEM = [BASE[0], BASE[1], ...WEB_ITEMS, ...BASE.slice(2)];

/** 열림 목록의 기대값 — webA 가 있는 항목만 a 가 webA 로 바뀌고(webA 칸은 사라짐), 나머지는 그대로 */
const openExpected = <T extends { q: string; webA?: string }>(list: readonly T[]) =>
  list.map((item) => {
    if (typeof item.webA !== "string") return item;
    const { webA, ...rest } = item;
    return { ...rest, a: webA };
  });

test("FAQ: 웹 전용 질문 목록은 웹 변환 FAQ 와 맥 FAQ 둘이고, 둘 다 FAQS 에 한 번씩 있다", () => {
  assert.deepEqual([...WEB_ONLY_FAQ_QUESTIONS], [WEB_CONVERT_FAQ.q, WEB_MAC_FAQ.q]);
  for (const q of WEB_ONLY_FAQ_QUESTIONS) assert.equal(FAQS.filter((item) => item.q === q).length, 1, q);
});

test("FAQ: 열림이면 목록 그대로(webA 가 있는 항목만 답이 바뀐다), 닫힘이면 웹 항목만 빠진다(순서·나머지 그대로)", () => {
  assert.deepEqual(faqsForHome(WITH_WEB_ITEM, true), openExpected(WITH_WEB_ITEM));
  assert.deepEqual(faqsForHome(WITH_WEB_ITEM, false), BASE);
  assert.equal(faqsForHome(WITH_WEB_ITEM, false).length, WITH_WEB_ITEM.length - 2);
});

test("FAQ: 진짜 FAQS — 열림은 webA 만 바뀌고, 닫힘은 웹 질문이 없다", () => {
  assert.deepEqual(faqsForHome(FAQS, true), openExpected(FAQS));
  assert.deepEqual(faqsForHome(FAQS, false), BASE);
  assert.ok(!faqsForHome(FAQS, false).some((item) => WEB_ONLY_FAQ_QUESTIONS.includes(item.q)));
});

// B1(12-26): '한글(HWP) 프로그램이 꼭 필요한가요?' 는 웹 변환이 열렸을 때만 웹 얘기까지 담은 답(webA)을 쓴다 —
// 바로 위 웹 변환 FAQ('설치 없이 웹에서도…')와 엇갈리지 않게. 닫혀 있으면 지금 문장 그대로다.
const HWP_Q = "한글(HWP) 프로그램이 꼭 필요한가요?";
const DIFFERENCE_Q = "다른 수학문제 OCR 서비스와 무엇이 다른가요?";
const COUNT_Q = "한 번에 변환 가능한 문제 개수가 정해져 있나요?";
const hwpAnswer = (list: ReadonlyArray<{ q: string; a: string }>) => list.find((item) => item.q === HWP_Q)?.a ?? "";
const PC_ONLY_ANSWER =
  "네. 변환 결과를 한글 수식편집기 객체로 만들기 위해 PC에 정품 한글(한컴오피스, 2014 이상 권장)이 설치되어 있어야 합니다. 한글 뷰어(무료)로는 변환되지 않습니다.";

test("FAQ(B1): 웹 변환이 꺼져 있으면 '한글 프로그램이 꼭 필요한가요?' 답이 지금 문장 그대로다", () => {
  assert.equal(hwpAnswer(faqsForHome(FAQS, false)), PC_ONLY_ANSWER);
  // 꺼짐 목록에는 '웹에서도 변환' 얘기가 한 글자도 없다(아직 못 쓰는 기능을 알리지 않는다)
  assert.ok(!/웹에서 변환할 때|HWPX|설치 없이/.test(hwpAnswer(faqsForHome(FAQS, false))));
});

test("FAQ(B1): 웹 변환이 열려 있으면 같은 질문의 답이 'PC 프로그램은 필요 · 웹은 없어도 변환'을 함께 말한다", () => {
  const open = hwpAnswer(faqsForHome(FAQS, true));
  assert.notEqual(open, PC_ONLY_ANSWER);
  assert.match(open, /^PC 프로그램으로 변환할 때는 네\. /);
  assert.match(open, /정품 한글\(한컴오피스, 2014 이상 권장\)/);
  assert.match(open, /한글 뷰어\(무료\)로는 변환되지 않습니다/);
  assert.match(open, /웹에서 변환할 때는 PC에 한\/글이 없어도 변환할 수 있고/);
  assert.match(open, /HWPX\)을 열거나 편집할 때 한\/글\(2014 VP 이상\)이 필요합니다/);
  // 웹 변환 FAQ 와 같은 목록 안에서 서로 엇갈리지 않는다: 두 항목 모두 '웹에서는 설치 없이 변환'
  const openList = faqsForHome(FAQS, true);
  assert.ok(openList.some((item) => item.q === WEB_CONVERT_FAQ.q));
  assert.ok(!openList.some((item) => item.q === HWP_Q && /^네\. 변환 결과를/.test(item.a)), "열림인데 PC 전용 문장이 남았다");
});

test("FAQ(B1): 답만 바뀐다 — 질문·그룹·순서는 웹 항목을 빼면 닫힘과 같고, 원본 FAQS 는 그대로", () => {
  const before = JSON.stringify(FAQS);
  const open = faqsForHome(FAQS, true);
  const closed = faqsForHome(FAQS, false);
  assert.equal(open.length, closed.length + WEB_ONLY_FAQ_QUESTIONS.length);
  const openWithoutWeb = open.filter((item) => !WEB_ONLY_FAQ_QUESTIONS.includes(item.q));
  assert.deepEqual(openWithoutWeb.map((item) => [item.q, item.group]), closed.map((item) => [item.q, item.group]));
  // 바뀌는 답은 이 세 항목뿐(12-28: 해설·문제 수를 프로그램과 웹으로 나눠 적은 두 항목 추가)
  const changed = openWithoutWeb.filter((item, i) => item.a !== closed[i].a).map((item) => item.q);
  assert.deepEqual(changed, [DIFFERENCE_Q, HWP_Q, COUNT_Q]);
  assert.equal(JSON.stringify(FAQS), before);
});

test("FAQ(B1): 구조화 데이터(JSON-LD)도 화면과 같은 답을 싣는다 — 열림은 웹 답, 닫힘은 PC 답", () => {
  const answerIn = (faqs: typeof FAQS) => {
    const script = FaqStructuredData({ faqs }) as ReactElement<{ dangerouslySetInnerHTML: { __html: string } }>;
    const data = JSON.parse(script.props.dangerouslySetInnerHTML.__html) as { mainEntity: Array<{ name: string; acceptedAnswer: { text: string } }> };
    return data.mainEntity.find((entity) => entity.name === HWP_Q)?.acceptedAnswer.text ?? "";
  };
  assert.equal(answerIn(faqsForHome(FAQS, false)), PC_ONLY_ANSWER);
  assert.equal(answerIn(faqsForHome(FAQS, true)), hwpAnswer(faqsForHome(FAQS, true)));
  assert.match(answerIn(faqsForHome(FAQS, true)), /웹에서 변환할 때는/);
});

// 12-28: 웹은 한 번에 30문제이고 해설이 없다 — 웹이 열려 있는데 '50문제'·해설을 구분 없이 적으면 웹에서도 되는 줄 안다.
test("홈(12-28): 웹이 열려 있으면 해설은 Windows 프로그램, 문제 수는 웹·프로그램을 나눠 적는다 — 닫힘은 예전 글 그대로", async () => {
  const { WEB_MAX_PROBLEMS } = await import("../../lib/web-convert/limits.ts");
  const answer = (webOpen: boolean, q: string) => faqsForHome(FAQS, webOpen).find((item) => item.q === q)?.a ?? "";
  assert.ok(answer(true, COUNT_Q).includes(`웹에서는 한 번에 최대 ${WEB_MAX_PROBLEMS}문제, Windows 프로그램에서는 최대 50문제`));
  assert.match(answer(true, COUNT_Q), /Windows 프로그램에서는 각 문제에 연결된 해설도/);
  assert.match(answer(true, DIFFERENCE_Q), /Windows 프로그램에서 해설 생성을 켜면/);
  assert.match(answer(false, COUNT_Q), /^네\. 한 번에 최대 50문제까지/);
  assert.doesNotMatch(answer(false, DIFFERENCE_Q), /Windows 프로그램/);

  const open = await openHtml();
  const card = open.slice(open.indexOf('id="ai-solution"'), open.indexOf('id="file-box"'));
  assert.match(card, /해설 생성은 Windows 프로그램에서 쓸 수 있습니다\.<\/p>/);
  assert.match(open, new RegExp(`웹은 최대 ${WEB_MAX_PROBLEMS}문제, Windows 프로그램은 최대 50문제까지입니다`));
  assert.match(open, /Windows 프로그램에서는 해설 PDF가 있으면/);
  assert.doesNotMatch(open, /한 번에 최대 50문제/, "열림 홈에 웹·프로그램을 나누지 않은 '50문제'가 남았다");
});

test("FAQ: 원본 목록을 건드리지 않는다", () => {
  const before = JSON.stringify(WITH_WEB_ITEM);
  faqsForHome(WITH_WEB_ITEM, false);
  faqsForHome(WITH_WEB_ITEM, true);
  assert.equal(JSON.stringify(WITH_WEB_ITEM), before);
});

/** 구조화 데이터(JSON-LD)에 실린 질문 목록 */
function jsonLdQuestions(faqs: typeof FAQS): string[] {
  const script = FaqStructuredData({ faqs }) as ReactElement<{ dangerouslySetInnerHTML: { __html: string } }>;
  const data = JSON.parse(script.props.dangerouslySetInnerHTML.__html) as { mainEntity: Array<{ name: string }> };
  return data.mainEntity.map((entity) => entity.name);
}

test("FAQ 구조화 데이터: 받은 목록과 같은 질문을 같은 순서로 싣는다 — 닫힘이면 웹 질문이 없다", () => {
  const open = jsonLdQuestions(faqsForHome(WITH_WEB_ITEM, true));
  const closed = jsonLdQuestions(faqsForHome(WITH_WEB_ITEM, false));
  assert.deepEqual(open, WITH_WEB_ITEM.map((item) => item.q));
  for (const q of WEB_ONLY_FAQ_QUESTIONS) assert.ok(open.includes(q), q);
  assert.deepEqual(closed, BASE.map((item) => item.q));
  for (const q of WEB_ONLY_FAQ_QUESTIONS) assert.ok(!closed.includes(q), q);
});

test("홈 서버: FAQ 화면·구조화 데이터는 서로 같은 질문을 싣는다(열림·닫힘 모두) — 웹 항목(맥 포함)은 열림에만 양쪽에", async () => {
  for (const [rows, webOpen] of [[[], true], [[{ key: FLAG, value: true }], false]] as const) {
    const { html } = await renderHome({ rows: [...rows] });
    const section = html.match(/<section id="faq"[\s\S]*?<\/section>/)?.[0] ?? "";
    const ld = html.match(/<script type="application\/ld\+json">(\{"@context":"https:\/\/schema\.org","@type":"FAQPage"[\s\S]*?)<\/script>/)?.[1] ?? "{}";
    const asked = (JSON.parse(ld) as { mainEntity: Array<{ name: string }> }).mainEntity.map((entity) => entity.name);
    assert.ok(asked.length > 0);
    // 화면의 <summary> 질문 글자 = 구조화 데이터의 질문 (HTML 이스케이프 풀고 비교)
    const shown = [...section.matchAll(/<summary[^>]*>([\s\S]*?)<iconify-icon/g)].map((match) => match[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#x27;/g, "'").replace(/&quot;/g, '"'));
    assert.deepEqual(shown, asked);
    // 질문·답은 화면과 JSON-LD 두 곳(켜짐) / 아무 데도 없음(꺼짐)
    for (const item of [WEB_CONVERT_FAQ, WEB_MAC_FAQ]) {
      assert.equal(count(html, item.q), webOpen ? 2 : 0, item.q);
      assert.equal(count(html, item.a), webOpen ? 2 : 0, item.q);
    }
  }
});

test("홈 서버(B1): '한글 프로그램이 꼭 필요한가요?' — 열림은 웹 답이 화면·JSON-LD 양쪽에, 닫힘은 PC 답이 양쪽에(서로 섞이지 않는다)", async () => {
  const WEB_TAIL = "웹에서 변환할 때는 PC에 한/글이 없어도 변환할 수 있고, 받은 결과 파일(HWPX)을 열거나 편집할 때 한/글(2014 VP 이상)이 필요합니다.";
  const open = await openHtml();
  const closed = await closedHtml();
  // 화면 <p> 한 번 + JSON-LD text 한 번
  assert.equal(count(open, WEB_TAIL), 2, "열림: 웹 답이 화면·JSON-LD 양쪽에 있어야 한다");
  assert.equal(count(open, PC_ONLY_ANSWER), 0, "열림: 'PC 에 꼭 필요' 단독 답이 남았다(웹 FAQ 와 엇갈림)");
  assert.equal(count(closed, WEB_TAIL), 0, "닫힘: 웹 답이 새어 나왔다");
  assert.equal(count(closed, PC_ONLY_ANSWER), 2, "닫힘: 예전 PC 답이 화면·JSON-LD 양쪽에 그대로 있어야 한다");
});

test("홈 서버: 사업자 정보 푸터는 열림·닫힘 모두 그대로 나온다(값은 page.tsx 가 갖고 있다)", async () => {
  for (const rows of [[], [{ key: FLAG, value: true }]]) {
    const { element, html } = await renderHome({ rows });
    assert.equal(element.props.business?.phone, "010-4552-5994");
    assert.equal(element.props.business?.privacyOfficer, "김기환");
    assert.ok(html.includes("전화: 010-4552-5994"));
  }
});

// ───────────────────────── 배선 — 서버가 스위치를 읽고, 화면과 JSON-LD 가 같은 목록을 쓴다 ─────────────────────────

test("홈 page.tsx 는 서버 컴포넌트: 60초 ISR + 스위치를 서버에서 읽어 화면에 넘긴다", () => {
  const page = read("app/page.tsx");
  assert.ok(!/^\s*["']use client["']/m.test(page), "page.tsx 가 클라이언트 컴포넌트다 — 서버에서 스위치를 읽을 수 없다");
  assert.match(page, /export const revalidate = 60;/);
  assert.match(page, /<HomeClient webOpen=\{await isWebEntryOpen\(\)\}/);
  assert.ok(!/NEXT_PUBLIC_WEB_CONVERT_MOCK/.test(page), "운영 동작을 바꾸는 모의 분기가 들어 있다");
  assert.ok(!/dynamic\s*=\s*["']force-dynamic["']|revalidate\s*=\s*0/.test(page), "요청마다 DB 를 읽게 되면 안 된다(60초 ISR 유지)");
});

test("HomeClient: 스위치는 서버가 준 webOpen 만 쓰고, FAQ 화면과 JSON-LD 는 같은 목록이다", () => {
  const client = read("app/HomeClient.tsx");
  assert.match(client, /^"use client";/);
  assert.match(client, /webOpen/);
  // 서버 전용 모듈(DB·환경변수)을 브라우저 쪽으로 끌어오지 않는다
  assert.ok(!/@\/lib\/web-entry["']/.test(client), "HomeClient 가 서버 전용 web-entry 를 import 한다");
  assert.ok(!/@\/lib\/service-flags/.test(client));
  assert.ok(!/supabase\/admin/.test(client));
  // FAQ 는 한 번 거른 목록만 쓴다 — FAQS 를 직접 돌리면 닫혀도 웹 항목이 샌다
  assert.match(client, /faqsForHome\(FAQS, webOpen\)/);
  assert.ok(!/\bFAQS\.(map|filter)\(/.test(client), "HomeClient 가 FAQS 를 직접 돌린다");
  assert.match(client, /<FaqStructuredData faqs=\{faqs\} \/>/);
  // 웹 입구 조각은 HomeEntry·HeroOpen·WebGuide 를 거친다(옛 홈과 같은 글자가 HomeClient 에 흩어져 남지 않게)
  assert.ok(!/HOME_WEB_COPY|HOME_UPLOAD_COPY/.test(client), "HomeClient 가 웹 입구 문구를 직접 쓴다");
  assert.match(client, /<NavSectionLinks webOpen=\{webOpen\} \/>/);
  assert.match(client, /<AnnouncementBar webOpen=\{webOpen\} \/>/);
  // accountId: 고른 파일에 지금 아는 계정 번호를 적어, /convert 가 다른 계정이면 버린다(boot-plan.ts isForeignHandoff)
  assert.match(client, /<HeroOpen isLoggedIn=\{isLoggedIn\} accountId=\{accountId\} downloadGuideOpen=\{downloadGuideOpen\} \/>/);
  assert.match(client, /supabase\.auth\.getSession\(\)\.then\(\(\{ data: \{ session \} \}\) => \{\s*setIsLoggedIn\(!!session\);\s*setAccountId\(session\?\.user\?\.id \?\? null\);/);
  assert.match(client, /onAuthStateChange\(\(_event, session\) => \{\s*setIsLoggedIn\(!!session\);\s*setAccountId\(session\?\.user\?\.id \?\? null\);/);
  const hero = readFileSync(new URL("./HeroOpen.tsx", import.meta.url), "utf8");
  assert.match(hero, /putHandoff\(files, method, Date\.now\(\), accountId\);/);
  assert.match(hero, /\[accountId, moveLock, router\],/, "옛 계정 번호를 쥔 채 맡기지 않게");
  assert.match(client, /<HeroActions isLoggedIn=\{isLoggedIn\} \/>/);
  assert.match(client, /\{webOpen && <WebGuide \/>\}/);
  assert.match(client, /\{!webOpen && <ProgramGuide heading="h2" \/>\}/);
});

/** 파일이 끌어오는 로컬 모듈(타입만 쓰는 import 는 빼고)을 따라가며 모은다. 외부 패키지 이름은 따로 모은다 */
function importGraph(entries: string[]) {
  const files = new Set<string>();
  const packages = new Set<string>();
  const resolve = (from: string, spec: string) => {
    const base = spec.startsWith("@/") ? path.join(SRC, spec.slice(2)) : path.resolve(path.dirname(from), spec);
    return [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")].find((c) => existsSync(c) && statSync(c).isFile());
  };
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    const source = readFileSync(file, "utf8");
    for (const m of source.matchAll(/^\s*(?:import|export)(\s+type)?\s+(?:[^;"']*?\sfrom\s+)?["']([^"']+)["']/gm)) {
      if (m[1]) continue;
      const spec = m[2];
      if (!spec.startsWith("@/") && !spec.startsWith(".")) {
        packages.add(spec);
        continue;
      }
      const target = resolve(file, spec);
      if (target) visit(target);
      else packages.add(`(못 찾음) ${spec}`);
    }
  };
  entries.forEach((e) => visit(path.join(SRC, e)));
  return { files: [...files].map((f) => path.relative(SRC, f).split(path.sep).join("/")), packages: [...packages] };
}

test("첫 화면·웹 사용법이 끌어오는 코드에는 pdf.js·변환 API·/convert 화면이 없다(파일을 고르는 것만으로 호출·차감이 없고, 홈이 무거워지지 않게)", () => {
  const graph = importGraph(["components/home/HeroOpen.tsx", "components/home/WebGuide.tsx"]);
  assert.ok(graph.files.includes("lib/web-convert/browser/handoff.ts"));
  assert.ok(!graph.packages.some((p) => /pdfjs|pdf-lib|jszip/.test(p) || p.startsWith("(못 찾음)")), graph.packages.join(", "));
  const banned = graph.files.filter((f) => f.startsWith("app/convert/") || /(^|\/)(pdf-render|convert-api|conversion-flow|run-conversion|detect-image|load-document|file-box-client)\.tsx?$/.test(f));
  assert.deepEqual(banned, []);
  // HeroOpen 은 서버를 부르지 않는다
  assert.ok(!/\bfetch\(|\/api\//.test(read("components/home/HeroOpen.tsx")));
  assert.ok(!/\bfetch\(|\/api\//.test(read("lib/web-convert/browser/handoff.ts")));
});

// E8·E9: 파일을 받는 길의 두 잠금 — 눌러 보는 시험이 없어 소스의 배선을 잠근다(이 줄을 지우면 연타로 두 번 넘어가거나, 채팅창 붙여넣기를 가로챈다)
test("HeroOpen: 넘어가는 잠금(moveLock.lock())을 쥔 뒤에만 파일을 맡기고(E8), 입력칸·채팅창 붙여넣기는 건드리지 않는다(E9, skipEditable)", () => {
  const hero = read("components/home/HeroOpen.tsx");
  assert.match(hero, /if \(files\.length === 0 \|\| !moveLock\.lock\(\)\) return;\s*putHandoff\(files, method, Date\.now\(\), accountId\);/);
  assert.equal(count(hero, "putHandoff("), 1, "맡기는 곳은 잠금 뒤 한 곳");
  assert.match(hero, /useFileIntake\(\{[\s\S]*?skipEditable: true,[\s\S]*?\}\);/);
  assert.match(read("components/convert/useFileIntake.ts"), /if \(skipEditable && isEditableTarget\(e\.target\)\) return;/);
});

test("홈 컴포넌트를 다른 곳이 끌어 쓰지 않는다(page.tsx 만)", () => {
  const importers: string[] = [];
  const visit = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) visit(full);
      else if (/\.(ts|tsx)$/.test(name) && !full.endsWith("home-entry.test.ts") && /from\s+["'](?:@\/app\/HomeClient|\.\/HomeClient|\.\.\/HomeClient|@\/app\/page)["']/.test(readFileSync(full, "utf8"))) {
        importers.push(path.relative(SRC, full).split(path.sep).join("/"));
      }
    }
  };
  visit(SRC);
  assert.deepEqual(importers, ["app/page.tsx"]);
});

test("홈 page.tsx·HomeClient 에는 metadata 가 없다(layout.tsx 가 맡는다) — 클라이언트로 옮겨도 잃는 게 없다", () => {
  assert.ok(!/export const metadata|generateMetadata/.test(read("app/page.tsx")));
  assert.ok(!/export const metadata|generateMetadata/.test(read("app/HomeClient.tsx")));
});

test("/help/usage 는 새 프로그램 사용법 페이지로 302(요청 주소 기준)", async () => {
  const { GET } = await import("../../app/help/usage/route.ts");
  const res = GET(new Request("https://preview.example/help/usage")) as { status: number; headers: Headers };
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "https://preview.example/help/program-guide");
});

test("사용법 글의 링크는 /help/program-guide 를 가리킨다(수식 사전·본문 조각·오답노트 글)", () => {
  for (const file of ["components/article/Prose.tsx", "components/EquationDictionary.tsx", "app/help/wrong-answer-note/page.tsx"]) {
    const source = read(file);
    assert.ok(source.includes("/help/program-guide"), file);
    assert.ok(!source.includes('"/#guide"'), `${file} 에 옛 링크가 남음`);
  }
});

test("SendToPcButton: 모양은 btn-outline 하나", async () => {
  const { default: SendToPcButton } = await import("../SendToPcButton.tsx");
  const html = render(SendToPcButton, { location: "download" });
  assert.match(html, /<button type="button" class="btn-outline w-full rounded-lg inline-flex items-center justify-center gap-2 px-8 py-4 text-base">/);
});
