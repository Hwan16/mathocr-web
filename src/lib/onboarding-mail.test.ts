// 온보딩 메일 2통의 문구 시험 — 사용자 승인본(2026-12-27)을 잠근다. 메일을 보내지 않는다.
// node --experimental-strip-types --test src/lib/onboarding-mail.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { buildReminderEmail, buildWelcomeEmail } from "./onboarding-mail.ts";

const NOW = Date.parse("2026-12-27T03:00:00.000Z");
const EXPIRES = "2026-12-31T03:00:00.000Z";
const FOOTER = "<p>수신거부 링크 자리</p>";
const input = (webOpen: boolean, credits = 3) => ({ credits, expiresAtIso: EXPIRES, webOpen, footerHtml: FOOTER });

const links = (html: string) =>
  [...html.matchAll(/<a href="([^"]+)"[^>]*>\s*([^<]*?)\s*<\/a>/g)].map((m) => `${m[2]} → ${m[1]}`);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

const WEB_LINKS = [
  "웹에서 바로 변환하기 → https://mathocr.ai.kr/convert",
  "PC 프로그램으로 쓰고 싶다면 다운로드 → https://mathocr.ai.kr/#download",
];
const PROGRAM_LINKS = [
  "프로그램 다운로드 → https://mathocr.ai.kr/#download",
  "📺 2분 사용법 영상 보기 → https://mathocr.ai.kr/help/usage",
];

test("환영 메일(웹 켜짐): 설치가 아니라 웹 변환으로 안내한다", () => {
  const { html } = buildWelcomeEmail(input(true));
  assert.deepEqual(links(html), WEB_LINKS);
  const body = text(html);
  assert.ok(body.includes("1️⃣ 아래 버튼을 눌러 로그인 (설치 없이 윈도우·맥·휴대폰 어디서나)"));
  assert.ok(body.includes("2️⃣ 시험지 PDF나 사진을 올리고 [AI로 문제 찾기]"));
  assert.ok(body.includes("3️⃣ [변환하기] — 수식까지 편집 가능한 한글(HWP) 파일 완성"));
  assert.ok(!body.includes("프로그램을 설치") && !body.includes("영상"));
});

test("환영 메일(웹 꺼짐): 프로그램 설치 안내 그대로", () => {
  const { html } = buildWelcomeEmail(input(false));
  assert.deepEqual(links(html), PROGRAM_LINKS);
  const body = text(html);
  assert.ok(body.includes("1️⃣ 아래 버튼으로 프로그램을 설치하고 로그인"));
  assert.ok(body.includes("2️⃣ 시험지 PDF나 사진을 올리고, [✨ 자동 인식]으로 문제 영역 지정"));
  assert.ok(!html.includes("/convert"));
});

test("환영 메일: N은 남은 크레딧이라 '지급'이라고 쓰지 않는다(웹에서 먼저 쓴 사람에게 틀린 말이 된다)", () => {
  for (const webOpen of [true, false]) {
    const { subject, html } = buildWelcomeEmail(input(webOpen));
    assert.equal(subject, "(광고) [AI MathOCR] 무료 크레딧이 3개 남아 있어요 — 2026년 12월 31일까지 쓸 수 있어요");
    assert.ok(text(html).includes("무료 크레딧 3개 (1크레딧 = 문제 1개)가 남아 있고, 2026년 12월 31일 까지 사용하실 수 있습니다."));
    assert.ok(!`${subject}${html}`.includes("지급"));
  }
});

test("D+4 메일: 웹이 켜지면 버튼을 바꾸고, 영상을 보라는 문장을 뺀다", () => {
  const web = buildReminderEmail(input(true, 15), NOW);
  assert.deepEqual(links(web.html), WEB_LINKS);
  assert.ok(!web.html.includes("영상"));
  assert.ok(text(web.html).includes("바로 아실 수 있어요. 처음이어도 2분이면 충분합니다."));

  const program = buildReminderEmail(input(false, 15), NOW);
  assert.deepEqual(links(program.html), PROGRAM_LINKS);
  assert.ok(text(program.html).includes("처음이어도 2분이면 충분합니다 — 사용법 영상을 보며 그대로 따라 해 보세요."));

  for (const mail of [web, program]) {
    assert.equal(mail.subject, "(광고) [AI MathOCR] 무료 크레딧 15개가 아직 그대로예요 — 2026년 12월 31일에 사라집니다");
    assert.ok(text(mail.html).includes("(약 4일 뒤)에 만료됩니다."));
  }
});

// 웹 변환 안내에서 '이 프로그램'은 PC 프로그램만 가리키는 것처럼 읽혀 제품 이름으로 부른다(2026-12-27)
test("D+4 메일: 웹이 켜져도 꺼져도 제품 이름으로 말한다('이 프로그램' 없음)", () => {
  for (const webOpen of [true, false]) {
    const { html } = buildReminderEmail(input(webOpen), NOW);
    assert.ok(text(html).includes("시험지 한 장만 변환해 보셔도 AI MathOCR이 시간을 얼마나 아껴 주는지"), `webOpen=${webOpen}`);
    for (const mail of [html, buildWelcomeEmail(input(webOpen)).html]) assert.ok(!text(mail).includes("이 프로그램이 시간을"));
  }
});

test("광고성 메일 요건: 네 가지 모두 제목 (광고)와 하단(수신거부·사업자)을 싣는다", () => {
  for (const webOpen of [true, false]) {
    for (const mail of [buildWelcomeEmail(input(webOpen)), buildReminderEmail(input(webOpen), NOW)]) {
      assert.ok(mail.subject.startsWith("(광고) "));
      assert.equal(mail.html.split(FOOTER).length, 2);
    }
  }
});

test("라우트: 스위치는 진입 버튼과 같은 판정(isWebEntryOpen — 못 읽으면 프로그램 안내)을 쓰고, 두 메일이 같은 판정을 거친다", () => {
  const route = readFileSync(new URL("../app/api/cron/onboarding-mail/route.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.ok(route.includes('import { isWebEntryOpen } from "@/lib/web-entry";'));
  assert.equal(route.split("const webOpen = await isWebEntryOpen();").length, 2);
  // 사람별로는 '스위치가 켜져 있고 웹 무료가 남은 사람'만 웹 안내(실제 발송 내용은 email-ledger.routes.test.ts 가 확인)
  assert.ok(route.includes("if (webOpen && targetIds.length > 0)"));
  assert.match(route, /const input = \{\n\s+credits: p\.credits,\n\s+expiresAtIso: p\.expires_at,\n\s+webOpen: webGuideIds\.has\(p\.id\),\n\s+footerHtml: adFooterHtml\(p\.id\),\n\s+\};/);
  assert.ok(route.includes('kind === "welcome" ? buildWelcomeEmail(input) : buildReminderEmail(input)'));
});
