// 12-19 시행 약관 개정 2건(공지 2026-11-18 HWPX 전환 · 공지 2026-12-10 웹사이트 변환)이
// '공지했던 [개정] 문장 그대로' 본문(TermsContent)에 들어갔는지 글자 단위로 대조하는 시험 — `npm run test:ledger`.
//
// 기준 문장(notice-1219.fixture.json)은 상자가 있던 통합 브랜치 0a70aa9 의 terms/page.tsx 에서 프로그램이 뽑은 사본이다
// (상자를 지운 뒤에도 '공지한 문장'이 남도록). 손으로 고치지 않는다 — 공지와 다른 문장으로 시행하면 안 된다.
// 본문은 .tsx 를 진짜로 그려서(react-dom/server) 보이는 글자로 대조한다. {SIGNUP_FREE_CREDITS} 같은 상수도 값으로 풀려 있다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { test } from "node:test";
import type { ComponentType, ReactNode } from "react";

register("../../components/home/test-support/tsx-loader.mjs", import.meta.url);

// @types/react-dom 이 없어 이름으로 바로 import 하면 tsc 가 막는다 — 변수로 불러 형식만 적어 둔다
const SERVER_RENDERER = "react-dom/server";
const { renderToStaticMarkup } = (await import(SERVER_RENDERER)) as { renderToStaticMarkup: (element: ReactNode) => string };
const { createElement } = (await import("react")) as { createElement: (type: ComponentType) => ReactNode };
const termsModule = (await import("./page.tsx")) as { default: ComponentType; TermsContent: ComponentType };

type Entry = { title: string; before: string; after: string; beforeLabel?: string };
type Fixture = { hwpx: Entry[]; web: Entry[]; termArticles: Entry[]; termSimple: Entry[] };

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");
const fixture = JSON.parse(read("./notice-1219.fixture.json")) as Fixture;
const page = read("./page.tsx");
const dashboard = read("../dashboard/page.tsx");
const consent = read("../../lib/consent.ts");

const flat = (text: string) => text.replace(/\s+/g, " ").trim();
const decode = (html: string) =>
  html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

const bodyHtml = renderToStaticMarkup(createElement(termsModule.TermsContent));
const bodyText = flat(decode(bodyHtml));

/** 제N조 구역의 항(<li>) 글자 목록 — 제1조처럼 항이 없는 조는 <p> 하나 */
function clauses(article: number): string[] {
  const sections = bodyHtml.split("<section>").slice(1);
  const section = sections.find((html) => new RegExp(`제${article}조 \\(`).test(decode(html)));
  assert.ok(section, `제${article}조 구역을 찾았다`);
  const items = [...section.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((match) => flat(decode(match[1])));
  if (items.length) return items;
  return [flat(decode(section.match(/<p[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? ""))];
}

const find = (list: Entry[], title: string) => {
  const entry = list.find((item) => item.title === title);
  assert.ok(entry, `기준 문장을 찾았다: ${title}`);
  return entry;
};

// ───────────────────────── 본문 = 공지한 [개정] 문장 ─────────────────────────

// 항 위치는 현행 본문 구조(제2조 정의 5개·제7조 4개 항 등)를 따른다
const WHOLE_SENTENCES: { name: string; article: number; index: number; prefix: string; expected: () => string }[] = [
  { name: "제2조 '서비스' (웹 상자 = HWPX 개정을 포함한 최종본)", article: 2, index: 0, prefix: "서비스: ", expected: () => find(fixture.web, "제2조 (용어의 정의) — '서비스'").after },
  { name: "제2조 '내 파일함' (웹 상자)", article: 2, index: 3, prefix: "내 파일함: ", expected: () => find(fixture.web, "제2조 (용어의 정의) — '내 파일함'").after },
  { name: "제3조 제3항 (웹 상자)", article: 3, index: 2, prefix: "", expected: () => find(fixture.web, "제3조 (서비스의 제공 및 제한) — 제3항").after },
  { name: "제5조 제2항 (HWPX 상자)", article: 5, index: 1, prefix: "", expected: () => find(fixture.hwpx, "제5조 (지식재산권의 귀속) — 제2항").after },
  { name: "제6조 제1항 (웹 상자 — 웹 누적 5개)", article: 6, index: 0, prefix: "", expected: () => find(fixture.web, "제6조 (크레딧 및 결제) — 제1항").after },
  { name: "제7조 제3항 (HWPX 상자)", article: 7, index: 2, prefix: "", expected: () => find(fixture.hwpx, "제7조 (개인정보 및 데이터 보호) — 제3항").after },
  { name: "제1조 (용어 정리)", article: 1, index: 0, prefix: "", expected: () => find(fixture.termArticles, "제1조 (목적)").after },
  { name: "제5조 제1항 (용어 정리)", article: 5, index: 0, prefix: "", expected: () => find(fixture.termArticles, "제5조 (지식재산권의 귀속) — 제1항").after },
  { name: "제9조 제1호 (용어 정리)", article: 9, index: 0, prefix: "", expected: () => find(fixture.termArticles, "제9조 (금지행위) — 제1호").after },
];

for (const item of WHOLE_SENTENCES) {
  test(`본문 ${item.name}: 공지한 [개정] 문장과 글자까지 같다`, () => {
    const expected = flat(item.expected());
    assert.ok(expected.length > 20, "기준 문장이 비어 있지 않다");
    assert.equal(clauses(item.article)[item.index], item.prefix + expected);
  });
}

const SIMPLE: { title: string; article: number; index: number }[] = [
  { title: "제3조 제1항", article: 3, index: 0 },
  { title: "제4조 제1항", article: 4, index: 0 },
  { title: "제4조 제3항", article: 4, index: 2 },
  { title: "제8조 제4항(제3자 서비스)", article: 8, index: 3 },
];

for (const item of SIMPLE) {
  test(`본문 ${item.title}: 단순 치환(본 프로그램 → 본 서비스)이 그 항에 반영됐다`, () => {
    const entry = find(fixture.termSimple, item.title);
    const clause = clauses(item.article)[item.index];
    assert.ok(clause.includes(entry.after), `'${entry.after}' 가 있어야 한다: ${clause.slice(0, 50)}…`);
    assert.equal(clause.includes(entry.before), false, `옛 말 '${entry.before}' 가 남아 있다`);
  });
}

test("[현행]·[개정 전] 문장은 본문에 남아 있지 않다(개정 문장의 앞부분이 그대로인 제6조 제1항 [현행]은 제외)", () => {
  const all = [...fixture.hwpx, ...fixture.web, ...fixture.termArticles];
  let checked = 0;
  for (const entry of all) {
    if (entry.after.startsWith(entry.before)) continue;
    assert.equal(bodyText.includes(flat(entry.before)), false, `옛 문장이 남아 있다: ${entry.title}`);
    checked += 1;
  }
  assert.ok(checked >= 8, `대조한 개수: ${checked}`);
});

// ───────────────────────── 용어 정리: 줄바꿈으로 갈린 '본 프로그램'까지 ─────────────────────────

test("본문에 '본 프로그램'이 하나도 없고, '프로그램'은 '데스크톱 프로그램'·'문서 프로그램'으로만 쓰인다(줄바꿈으로 갈린 곳 포함)", () => {
  assert.equal(/본\s*프로그램/.test(bodyText), false, "'본 프로그램'이 남아 있다");
  const stray = [...bodyText.matchAll(/.{0,14}프로그램.{0,8}/g)].map((match) => match[0]).filter((snippet) => !/(데스크톱|문서) 프로그램/.test(snippet));
  assert.deepEqual(stray, [], "허용하지 않은 '프로그램' 표현");
  // 소스 쪽도: JSX 안에서 줄바꿈 때문에 '본' 과 '프로그램' 이 갈린 곳이 없다(렌더 결과는 위에서 이미 확인 — 소스는 읽는 사람을 위해)
  assert.equal(/본\s*\n\s*프로그램/.test(page.slice(page.indexOf("export function TermsContent"))), false, "소스에 줄바꿈으로 갈린 '본 프로그램'");
});

test("본문에 옛 'HWP 파일'·'HWP('·'아래아한글' 표현이 다시 들어오지 않는다(HWPX 전환 뒤 '한글 문서 파일'로 통일)", () => {
  assert.equal(/HWP\s*파일|HWP\(|아래아한글/i.test(bodyText), false);
});

// ───────────────────────── 쪽 구조: 지난 시행분 상자·예고 줄·마이페이지 줄은 없고, ③④는 남는다 ─────────────────────────

const pageHtml = renderToStaticMarkup(createElement(termsModule.default));

test("최종 수정일 = 2026년 12월 19일, 12-19 시행분 머리 예고 줄·상자(HWPX·웹)는 없다", () => {
  assert.match(flat(decode(pageHtml)), /최종 수정일: 2026년 12월 19일/);
  assert.equal(pageHtml.includes("2026년 11월 13일"), false);
  assert.equal(pageHtml.includes('id="hwpx-notice"'), false);
  assert.equal(pageHtml.includes('id="web-convert-notice"'), false);
  assert.equal(pageHtml.includes('href="#hwpx-notice"'), false);
  assert.equal(pageHtml.includes('href="#web-convert-notice"'), false);
  assert.equal(/시행 예정 개정 안내 2건/.test(decode(pageHtml)), false);
  assert.equal(/HwpxAmendmentNotice|WebConvertAmendmentNotice/.test(page), false, "상자 컴포넌트가 소스에 남아 있다");
});

test("2027-01-05·2027-02-01 시행 예정 공지(③④) 상자와 머리 예고 줄은 남아 있다", () => {
  const text = flat(decode(pageHtml));
  assert.ok(pageHtml.includes('id="web-free-limit-notice"'));
  assert.ok(pageHtml.includes('id="rejoin-limit-notice"'));
  assert.ok(pageHtml.includes('href="#web-free-limit-notice"'));
  assert.ok(pageHtml.includes('href="#rejoin-limit-notice"'));
  assert.match(text, /2027년 1월 5일 시행 예정 개정 안내 — 웹사이트 무료 이용 범위·새 가입자 무료 크레딧 \(아래 참조\)/);
  assert.match(text, /2027년 2월 1일 시행 예정 개정 안내 — 가입 무료 혜택 중복 제공 제한 등 \(아래 참조\)/);
  // 공지일은 두 상자 모두 공개일(2026-12-28) — 연도가 다른 시행일(2027)과 한 상자 안에서 헷갈리지 않게 연도까지 적는다
  assert.equal((text.match(/공지일: 2026년 12월 28일/g) ?? []).length, 2, "공지일 2026년 12월 28일이 상자 두 곳에");
  assert.match(text, /공지일: 2026년 12월 28일 · 시행일: 2027년 1월 5일/);
  assert.match(text, /공지일: 2026년 12월 28일 · 시행일: 2027년 2월 1일/);
});

test("마이페이지 공지: 12-19 줄은 없고 2027-01-05·2027-02-01 줄은 남아 있다", () => {
  const text = flat(dashboard);
  assert.equal(/2026년 12월 19일부터 서비스 이용약관이 일부 개정됩니다/.test(text), false, "지난 시행분 줄이 남아 있다");
  // 첫 줄이 된 1월 5일 줄은 '또' 없이, 그 뒤 2027-02-01 줄만 '또'
  assert.match(text, /2027년 1월 5일부터 서비스 이용약관이 일부 개정됩니다/);
  assert.match(text, /2027년 2월 1일부터 서비스 이용약관이 또 일부 개정됩니다/);
  assert.match(text, /href="\/terms#web-free-limit-notice"/);
  assert.match(text, /href="\/terms#rejoin-limit-notice"/);
});

// ───────────────────────── ③④ 기준 문장과 본문은 '서로 다른 시점' 문장이다 ─────────────────────────

/** 공지 ③의 [12월 19일 시행 문장](const before)·[개정](WEB_FREE_LIMIT_TERMS_6_1_FROM_0105) 글자 */
const notice3Before = flat(page.match(/function WebFreeLimitAmendmentNotice\(\) \{\s*const before =\s*"((?:[^"\\]|\\.)*)"/)?.[1] ?? "");
const notice3After = flat(page.match(/const WEB_FREE_LIMIT_TERMS_6_1_FROM_0105 =\s*"((?:[^"\\]|\\.)*)"/)?.[1] ?? "");

test("공지 ③의 [12월 19일 시행 문장] = 지금(12-19 시행) 본문 제6조 제1항 = 웹 상자 [개정] 문장", () => {
  assert.ok(notice3Before.length > 100, "③ 상자의 12-19 문장을 찾았다");
  assert.equal(notice3Before, clauses(6)[0]);
  assert.equal(notice3Before, flat(find(fixture.web, "제6조 (크레딧 및 결제) — 제1항").after));
});

/** 지금 본문(12-19 판) 제6조 제1항의 앞부분 */
const FRONT_NOW =
  "회원가입 시 무료 체험 크레딧 15개가 제공되며, 지급일로부터 7일간 사용할 수 있습니다. 문제만 변환할 경우 15문제 분량이며, 이후 추가 이용을 위해서는 크레딧을 충전해야 합니다. ";
/** 공지 ③ [개정] 앞부분(D-071, 1월 5일 시행) — 정한 글자를 잠그는 것이라 상수를 쓰지 않는다 */
const FRONT_0105 =
  "회원가입 시 무료 체험 크레딧 10개(2027년 1월 5일 전에 가입한 이용자는 15개)가 제공되며, 지급일로부터 7일간 사용할 수 있습니다. 문제만 변환할 경우 크레딧 1개가 1문제 분량이며, 이후 추가 이용을 위해서는 크레딧을 충전해야 합니다. ";

test("공지 ③④의 [1월 5일 시행 문장]은 지금 본문과 다르다 — 1월 5일 시행일에 바뀔 문장이며, 다른 곳은 가입 무료 앞부분과 웹 누적 숫자(5 → 10)뿐이다", () => {
  assert.ok(notice3After.length > 100, "③ 상자의 1월 5일 시행 문장을 찾았다");
  assert.notEqual(notice3After, clauses(6)[0], "1월 5일 시행 문장이 아직 본문에 들어가면 안 된다");
  const body = clauses(6)[0];
  assert.ok(body.startsWith(FRONT_NOW), "지금 본문 앞부분은 12-19 판(15개)이다");
  const tail = body.slice(FRONT_NOW.length);
  assert.ok(tail.startsWith("다만 유료로 크레딧을 충전한 이력"), "뒷부분은 '다만 …'부터다");
  assert.equal(notice3After, FRONT_0105 + tail.replace("누적 5개(문제만 변환할 경우 5문제 분량)", "누적 10개(문제만 변환할 경우 10문제 분량)"));
  // ④ 상자는 이 1월 5일 시행 문장을 기준으로 쓴다(두 곳) — 12-19 문장이 아니다
  const notice4 = flat(page.slice(page.indexOf("function RejoinLimitAmendmentNotice"), page.indexOf("export function TermsContent")));
  assert.equal((notice4.match(/WEB_FREE_LIMIT_TERMS_6_1_FROM_0105/g) ?? []).length, 2);
});

test("2027-02-01 시행분(④) 문장은 아직 본문에 없다 — 제6조에 제10~12항이 없고 가입 무료 혜택 중복 제한 문장도 없다", () => {
  assert.equal(clauses(6).length, 9, "제6조는 아홉 항 그대로");
  assert.equal(bodyText.includes("제10항"), false);
  assert.equal(bodyText.includes("같은 이메일당 최초 가입 1회"), false);
  assert.equal(bodyText.includes("프로모션 코드의 사용에 관한 기준"), false);
  assert.equal(bodyText.includes("일일 이용량 상한"), false);
});

test("공지 ③·마이페이지: 시행 전 10개 선운영 시작일은 웹 공개일(12월 28일) — 웹이 열리지 않았던 12월 19일로 적지 않는다", () => {
  const pageText = flat(decode(pageHtml));
  assert.match(pageText, /이 개정의 시행일 전에도 12월 28일부터 웹사이트에서 누적 10개까지 쓸 수 있도록 운영합니다/);
  assert.match(flat(dashboard), /12월 28일부터 먼저 그렇게 운영합니다/);
  assert.equal(/12월 19일부터 (웹사이트에서|먼저 그렇게)/.test(pageText + flat(dashboard)), false);
});

test("공지 ③ 제목·설명 문단 1·2·3·기준 문장 이름표·끝 문장과 마이페이지 ① 줄이 정한 문장 그대로다(웹 누적 5 → 10 · 새 가입자 15 → 10, 전 가입자 15 유지)", () => {
  const pageText = flat(decode(pageHtml));
  assert.ok(pageText.includes("2027년 1월 5일 시행 예정 약관 개정 안내 — 웹사이트 무료 이용 범위·새 가입자 무료 크레딧"), "제목");
  const paragraphs = [
    "유료로 크레딧을 충전한 이력이 없는 이용자가 웹사이트에서 쓸 수 있는 크레딧을 계정당 누적 5개에서 누적 10개로 늘립니다(다만 부정 이용 방지와 서비스 안정을 위한 일일·네트워크 단위 이용 제한이 적용될 수 있습니다). 이 개정의 시행일 전에도 12월 28일부터 웹사이트에서 누적 10개까지 쓸 수 있도록 운영합니다. 이번 개정으로 크레딧 차감 기준과 환불 기준은 바뀌지 않습니다.",
    "아울러 2027년 1월 5일 이후 새로 가입하는 이용자의 무료 체험 크레딧을 15개에서 10개로 조정합니다(유효기간 7일은 같습니다). 1월 5일 전에 가입한 이용자의 무료 체험 크레딧은 종전과 같이 15개이며, 이미 보유한 크레딧은 줄어들지 않습니다.",
    "이번 개정은 웹사이트에서 쓸 수 있는 범위를 넓히고, 시행일 이후 새로 가입하는 이용자의 무료 체험 크레딧 수를 조정하는 변경입니다. 이미 가입한 이용자에게 불리해지는 내용이 없어 제10조 제1항에 따라 시행일 7일 전부터 공지합니다.",
  ];
  const positions = paragraphs.map((paragraph, i) => {
    assert.ok(pageText.includes(paragraph), `문단 ${i + 1}`);
    return pageText.indexOf(paragraph);
  });
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), "문단 순서");
  assert.ok(pageText.includes("[12월 19일 시행 문장]"), "기준 문장 이름표");
  assert.ok(pageText.includes("위 개정 내용은 2027년 1월 5일부터 적용됩니다(12월 19일 시행 개정 이후의 약관을 기준으로 합니다)."), "끝 문장");
  assert.ok(
    flat(dashboard).includes(
      "2027년 1월 5일부터 서비스 이용약관이 일부 개정됩니다(유료로 크레딧을 충전한 이력이 없는 이용자가 웹사이트에서 쓸 수 있는 크레딧이 누적 5개에서 10개로 늘어나며, 12월 28일부터 먼저 그렇게 운영합니다. 1월 5일 이후 새로 가입하는 이용자의 무료 체험 크레딧은 15개에서 10개로 바뀌고, 그 전에 가입한 이용자는 15개 그대로입니다. 부정 이용 방지와 서비스 안정을 위한 일일·네트워크 단위 이용 제한은 적용될 수 있습니다) —",
    ),
    "마이페이지 ① 줄",
  );
});

// ───────────────────────── 가입 무료 10개를 실제로 주기 시작하는 시각(D-071) ─────────────────────────

const plans = (await import("../../lib/plans.ts")) as typeof import("../../lib/plans");
const DAY_MS = 86_400_000;
/** '2027년 1월 5일' → 그날 0시(KST) */
const kstDay = (text: string) => {
  const match = text.match(/(\d{4})년 (\d{1,2})월 (\d{1,2})일/);
  assert.ok(match, `날짜를 읽었다: '${text}'`);
  return Date.parse(`${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}T00:00:00+09:00`);
};
/** 그려진 공지 ③ 상자의 '시행일: …' */
const notice3Effective =
  flat(decode(pageHtml.slice(pageHtml.indexOf('id="web-free-limit-notice"'), pageHtml.indexOf('id="rejoin-limit-notice"')))).match(
    /시행일: (\d{4}년 \d{1,2}월 \d{1,2}일)/,
  )?.[1] ?? "";

test("전환 시각(SIGNUP_FREE_CREDITS_10_FROM)은 공지 ③ 시행일 다음 날 0시보다 이르지 않고, [개정] 문장의 '…전에 가입한' 날짜는 그 시행일이다", () => {
  const effective = kstDay(notice3Effective);
  assert.ok(Date.parse(plans.SIGNUP_FREE_CREDITS_10_FROM) >= effective + DAY_MS, "시행일을 옮기면 전환 시각도 함께 옮긴다");
  const cutoff = notice3After.match(/(\d{4}년 \d{1,2}월 \d{1,2}일) 전에 가입한 이용자는 15개/)?.[1] ?? "";
  assert.equal(kstDay(cutoff), effective);
});

test("본문이 15개라고 말하는 동안 가입한 사람(공지일~시행일 당일)은 15를 받는다 — 지급·크레딧 내역 모두", () => {
  assert.ok(clauses(6)[0].startsWith("회원가입 시 무료 체험 크레딧 15개가 제공되며"), "지금 본문은 15개");
  const effective = kstDay(notice3Effective);
  for (const [name, at] of [
    ["공지일 0시", "2026-12-28T00:00:00+09:00"],
    ["시행일 0시", new Date(effective).toISOString()],
    ["시행일 마지막 1초", new Date(effective + DAY_MS - 1000).toISOString()],
  ]) {
    assert.equal(plans.signupGrantCreditsAt(at), 15, `${name} 지급`);
    assert.equal(plans.signupFreeCreditsAt(at), 15, `${name} 내역`);
  }
});

// ───────────────────────── 동의 버전 ─────────────────────────

test("CONSENT_VERSION = 2026-12-28(방침 시행일 — 약관 12-19판보다 늦어 이쪽을 따른다)이고 개정 이력에 12-19 두 개정 합본이 한 줄 있다(2027-01-05·2027-02-01 로는 아직 올리지 않는다)", () => {
  assert.match(consent, /export const CONSENT_VERSION = "2026-12-28";/);
  const entry = consent.match(/\/\/ 2026-12-19:[\s\S]*?(?=\nexport const CONSENT_VERSION)/)?.[0] ?? "";
  assert.ok(entry, "2026-12-19 개정 이력을 찾았다");
  assert.match(entry, /HWPX/);
  assert.match(entry, /웹사이트 변환/);
  assert.match(entry, /본 프로그램/);
  assert.ok(consent.indexOf("// 2026-12-19:") < consent.indexOf("// 2026-12-28:"), "이력은 날짜순");
  assert.equal(consent.includes("// 2026-12-18:"), false, "처리방침 시행일이 공개일(12-28)로 옮겨져 옛 12-18 항목은 없다");
});

test("개정 이력 12-28 항목: 본문은 그대로이고 공지 ③이 웹 누적 5→10 · 새 가입자 무료 크레딧 15→10(1월 5일 전 가입자 15 유지)임이 적혀 있다", () => {
  const entry = consent.match(/\/\/ 2026-12-28:[\s\S]*?(?=\nexport const CONSENT_VERSION)/)?.[0] ?? "";
  assert.ok(entry, "2026-12-28 개정 이력을 찾았다");
  assert.match(entry, /약관 본문은 그대로\(12-19 반영판\)/);
  assert.match(entry, /웹 누적 5→10/);
  assert.match(entry, /새 가입자 무료 체험 크레딧 15→10/);
  assert.match(entry, /1월 5일 전 가입자는 15개 유지/);
});
