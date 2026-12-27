// 약관 개정 개별 고지 메일(2027-02-01 시행분)이 약관 공지 ④와 같은 문장을 담고, 광고성 요소가 없고, 12-19분 파일을 건드리지 않았는지 묶는 시험.
// node --experimental-strip-types --test src/lib/terms-notice-mail-2027-02-01.test.ts
//
// 발송 경로(api/admin/terms-notice)는 이 시험에서 부르지 않는다 — 메일 본문 문자열만 본다. 실제 발송은 사용자 승인 뒤.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import * as mail from "./terms-notice-mail-2027-02-01.ts";
import * as mail1219 from "./terms-notice-mail-2026-12-19.ts";

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");
const flat = (text: string) => text.replace(/\s+/g, " ");
const page = read("../app/terms/page.tsx");
const html = mail.TERMS_NOTICE_HTML;

/** terms/page.tsx 의 문장 상수(문자열 하나 또는 문자열 배열)에서 따옴표 문자열을 꺼낸다 */
function pageConstStrings(name: string, isArray: boolean): string[] {
  // 이름 뒤가 단어 경계여야 한다 — REJOIN_TERMS_6_10 이 REJOIN_TERMS_6_10_LEAD 에 걸리지 않게
  const start = page.search(new RegExp(`const ${name}\\b`));
  assert.ok(start > 0, `${name} 를 찾았다`);
  const end = page.indexOf(isArray ? "];" : '";', start) + (isArray ? 0 : 1);
  const block = page.slice(start, end).replace(/^const [^=]+=/, "");
  const found = [...block.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
  assert.ok(found.length > 0, `${name} 에 문장이 있다`);
  return found;
}

test("제목·배치: 2027-02-01 시행분이고, 12-19분과 배치 키가 겹치지 않으며 12-19분 파일은 그대로다", () => {
  assert.match(mail.TERMS_NOTICE_SUBJECT, /2027년 2월 1일 시행/);
  assert.equal(mail.TERMS_NOTICE_BATCH, "terms-notice-2027-02-01");
  assert.equal(/(?<!\d)1월 18일/.test(mail.TERMS_NOTICE_SUBJECT + mail.TERMS_NOTICE_HTML), false, "옛 시행일(1월 18일)이 제목·본문에 남아 있지 않다");
  // 공개일 확정(12-28) 전에 잡았던 옛 예정일(시행 1월 22일·31일, 옛 [12월 26일 시행 문장]·[1월 4일 시행 문장] 라벨)도 제목·본문에 남아 있지 않다
  assert.equal(/(?<!\d)1월 (?:4|22|31)일|(?<!\d)12월 (?:26|27)일/.test(mail.TERMS_NOTICE_SUBJECT + mail.TERMS_NOTICE_HTML), false, "옛 예정일(1월 4일·22일·31일, 12월 26일·27일)이 제목·본문에 남아 있지 않다");
  assert.notEqual(mail.TERMS_NOTICE_BATCH, mail1219.TERMS_NOTICE_BATCH, "Idempotency-Key 접두사가 달라야 12-19분 발송 기록과 섞이지 않는다");
  assert.equal(mail1219.TERMS_NOTICE_BATCH, "terms-notice-2026-12-19");
  assert.match(mail1219.TERMS_NOTICE_SUBJECT, /2026년 12월 19일 시행/);
});

test("조문 문장이 약관 공지 ④의 상수와 글자까지 같다(제1항 [현행]·추가 문장·제10·11·12항)", () => {
  assert.deepEqual([mail.TERMS_6_1_FROM_0105], pageConstStrings("WEB_FREE_LIMIT_TERMS_6_1_FROM_0105", false));
  assert.deepEqual([mail.TERMS_6_1_ADDED], pageConstStrings("REJOIN_TERMS_6_1_ADDED", false));
  assert.deepEqual([mail.TERMS_6_10_LEAD], pageConstStrings("REJOIN_TERMS_6_10_LEAD", false), "제10항 도입 문장");
  assert.deepEqual([...mail.TERMS_6_10], pageConstStrings("REJOIN_TERMS_6_10", true));
  assert.deepEqual([mail.TERMS_6_11_LEAD], pageConstStrings("REJOIN_TERMS_6_11_LEAD", false), "제11항 도입 문장");
  assert.deepEqual([...mail.TERMS_6_11], pageConstStrings("REJOIN_TERMS_6_11", true));
  assert.deepEqual([...mail.TERMS_6_12], pageConstStrings("REJOIN_TERMS_6_12", true));
  // 그리고 본문 HTML 에 그 문장이 실제로 들어 있다
  for (const sentence of [
    mail.TERMS_6_1_FROM_0105,
    mail.TERMS_6_1_ADDED,
    mail.TERMS_6_10_LEAD,
    ...mail.TERMS_6_10,
    mail.TERMS_6_11_LEAD,
    ...mail.TERMS_6_11,
    ...mail.TERMS_6_12,
  ]) {
    assert.ok(html.includes(sentence), `본문에 있다: ${sentence.slice(0, 24)}…`);
  }
  assert.ok(html.includes(`${mail.TERMS_6_1_FROM_0105} ${mail.TERMS_6_1_ADDED}`), "제1항 [개정안]은 [현행] 뒤에 한 문장을 덧붙인 것");
});

test("R11: 제10·11항은 호 목록 앞에 '다음 각 호' 도입 문장이 있고(호는 그 뒤·들여 쓴 단락), 제12항은 호가 없어 도입 문장이 없다", () => {
  for (const [lead, items] of [
    [mail.TERMS_6_10_LEAD, mail.TERMS_6_10],
    [mail.TERMS_6_11_LEAD, mail.TERMS_6_11],
  ] as const) {
    assert.match(lead, /다음 각 호에 따릅니다\.$/);
    assert.equal(/[⑩⑪]/.test(lead), false, "항 번호를 문장에 넣지 않는다(본문 목록이 매긴다)");
    const leadAt = html.indexOf(`<p style="margin:0 0 6px;">${lead}</p>`);
    assert.ok(leadAt > 0, "도입 문장이 일반 단락으로 있다");
    items.forEach((item, i) => {
      const itemAt = html.indexOf(`<p style="margin:0 0 6px;padding-left:14px;">${item}</p>`);
      assert.ok(itemAt > leadAt, `제${i + 1}호가 도입 문장 뒤에 들여 쓴 단락으로 있다`);
      if (i > 0) {
        assert.ok(itemAt > html.indexOf(`<p style="margin:0 0 6px;padding-left:14px;">${items[i - 1]}</p>`), "호 순서 그대로");
      }
    });
  }
  // 도입 문장은 각 항 상자 안에서 그 항의 첫 문장이다(다른 항으로 새지 않는다)
  const box10 = html.slice(html.indexOf("제10항 신설"), html.indexOf("제11항 신설"));
  const box11 = html.slice(html.indexOf("제11항 신설"), html.indexOf("제12항 신설"));
  assert.ok(box10.includes(mail.TERMS_6_10_LEAD) && !box10.includes(mail.TERMS_6_11_LEAD));
  assert.ok(box11.includes(mail.TERMS_6_11_LEAD) && !box11.includes(mail.TERMS_6_10_LEAD));
  const box12 = html.slice(html.indexOf("제12항 신설"), html.indexOf("2) 적용일자"));
  assert.equal(box12.includes("다음 각 호"), false, "제12항은 호가 없다");
});

test("1) 요약 세 줄이 약관 공지 ④ 상자의 요약과 같은 뜻의 같은 문장이다", () => {
  const flatPage = flat(page);
  const bullets = [...html.matchAll(/<li style="margin:0 0 4px;">([^<]+)<\/li>/g)].map((m) => m[1]);
  assert.equal(bullets.length, 3);
  // 상자 셋째 줄 끝에는 '(위 1월 5일 시행 개정 안내에서 …)' 참조가 더 붙는다 — 메일에는 그 상자가 없으니 마침표 앞까지만 대조한다
  for (const bullet of bullets) {
    assert.ok(flatPage.includes(bullet.replace(/\.$/, "")), `상자에 같은 문장이 있다: ${bullet.slice(0, 24)}…`);
  }
});

test("R6: 조문 비교의 기준 문장이 12월 19일·1월 5일 시행 개정이 반영된 문장이고 웹사이트 변환 도입·무료 범위 확대는 화면 공지만 했음을 한 줄로 알린다", () => {
  // (4차 (나) Suggestion: 12-19 개정 중 웹사이트 변환 도입도 화면 공지만 했다 — 11-19 메일은 HWPX 전환만 담았다)
  assert.match(
    html,
    /아래 \[1월 5일 시행 문장\]은 12월 19일 시행 개정과 1월 5일 시행 개정이 반영된 약관 문장입니다\(이 가운데 웹사이트 변환 도입과 무료 이용 범위 확대는 서비스 이용 범위를 넓히는 변경이고, 무료 체험 크레딧을 15개에서 10개로 조정한 것은 1월 5일 이후 새로 가입하는 이용자에게만 적용됩니다\. 이미 가입하신 회원께 불리해지는 내용이 없어 서비스 화면에만 공지했습니다\)\. 이 메일의 개정안은 그 문장을 기준으로 합니다\./
  );
  const note = html.indexOf("아래 [1월 5일 시행 문장]");
  assert.ok(note > html.indexOf("1) 무엇이 바뀌나요"), "'무엇이 바뀌나요' 안에 있다");
  assert.ok(note < html.indexOf("① 제6조 (크레딧 및 결제) 제1항"), "첫 조문 비교보다 앞에 있다");
  // 메일에 쓰인 기준 라벨이 실제로 그 이름이다
  assert.ok(html.includes("[1월 5일 시행 문장]"));
});

test("1월 5일 개정 설명은 바로 아래 문장의 가입 무료 감소(15 → 10)와 '새 가입자만'을 빠뜨리지 않는다", () => {
  // 숫자는 아래 [1월 5일 시행 문장]에서 뽑는다 — 문장은 줄었다고 말하는데 설명은 '넓히는 변경'만 말하면 메일이 자기 말과 어긋난다
  const found = /무료 체험 크레딧 (\d+)개\(2027년 1월 5일 전에 가입한 이용자는 (\d+)개\)/.exec(mail.TERMS_6_1_FROM_0105);
  assert.ok(found, "시행 문장에 새 수와 종전 수가 함께 있다");
  const [, next, previous] = found;
  assert.ok(Number(next) < Number(previous), "줄어드는 변경이다");
  const note = /아래 \[1월 5일 시행 문장\][^<]*/.exec(html)?.[0] ?? "";
  assert.ok(note.includes(`무료 체험 크레딧을 ${previous}개에서 ${next}개로 조정한 것은 1월 5일 이후 새로 가입하는 이용자에게만 적용됩니다`), note);
});

test("R3·R4: 제6조 제1항 추가 문장은 웹사이트 무료 이용 한도의 합산까지 제10항으로 넘기고, 제10항 제3호·제12항 문장(VPN·프록시 포함)이 본문과 요약에 있다", () => {
  assert.ok(html.includes("무료 체험 크레딧의 제공 여부와 웹사이트 무료 이용 한도의 합산에 관한 구체적인 기준은 제10항에 따릅니다"));
  assert.ok(html.includes("이용자가 이메일을 바꾼 경우에는 가입 당시의 이메일, 가입 무료 크레딧 지급 확인이나 웹사이트 변환 시작 때 쓴 이메일, 탈퇴 당시의 이메일을 모두 기준으로 합니다"));
  assert.equal(html.includes("가입 당시의 이메일과 탈퇴 당시의 이메일이 다른 경우"), false);
  assert.ok(html.includes("또한 VPN·프록시 등 일부 네트워크에서는 이 이용이 제한될 수 있으며, 이 경우 그 사실을 화면으로 안내합니다"), "제12항 본문");
  assert.ok(html.includes("일일·접속 주소(IP) 단위 이용 제한(VPN·프록시 등 일부 네트워크에서의 이용 제한 포함)을 약관에 정합니다"), "요약 셋째 줄");
});

test("제10조 제3항 고지 요건: 변경될 약관·적용일자·변경 사유·동의하지 않을 때 안내가 모두 있다", () => {
  assert.match(html, /서비스 이용약관이 <strong>2027년 2월 1일<\/strong>부터 아래와 같이 개정됩니다/);
  assert.match(html, /<h2[^>]*>2\) 적용일자<\/h2>\s*<p[^>]*><strong>2027년 2월 1일<\/strong>부터 적용됩니다\./);
  assert.match(html, /<h2[^>]*>3\) 변경 사유<\/h2>/);
  assert.match(html, /<strong>시행일\(2027년 2월 1일\) 전까지<\/strong> 서비스 이용을 중단하고 탈퇴하실 수 있습니다/);
  assert.match(html, /별도의 의사표시 없이 시행일 이후에도 서비스를 계속 이용하시는 경우, 개정 약관에 동의하신 것으로 봅니다/);
  assert.match(html, /시행일 30일 전부터 서비스 화면에 공지/);
  assert.match(html, /마이페이지 &gt; 계정 설정 &gt; 회원 탈퇴/);
});

test("탈퇴 안내가 원장·프로모션 기록의 보관을 숨기지 않는다(처리방침 제3조와 같은 기간)", () => {
  assert.match(html, /탈퇴한 날부터 1년간 계정과 분리하여 보관된 뒤 파기됩니다\(이메일 원문은 이 기록에 보관하지 않습니다\)/);
  assert.match(html, /프로모션 코드 사용 기록\(이메일 주소·IP 주소\)은 회원과의 연결을 해제한 채 지급일로부터 1년간 보관됩니다/);
});

test("시행일 전 처리: 12-28(운영 배포)부터 기록이 작동하므로 '시행일 전까지는 현행 약관이 그대로 적용됩니다' 문장을 넣지 않았다", () => {
  assert.equal(html.includes("그 전까지는 현행 약관이 그대로 적용됩니다"), false);
});

test("비광고(정보통신망법 제50조): 링크는 약관 페이지·문의 메일뿐이고 광고·유도·수신거부 링크 표현이 없다", () => {
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(hrefs.sort(), ["https://mathocr.ai.kr/terms#rejoin-limit-notice", "mailto:aimathocr.official@gmail.com"].sort());
  for (const banned of [/unsubscribe/i, /utm_/i, /할인/, /쿠폰/, /이벤트/, /프로모션 코드를 입력/, /지금 충전/, /구매하/, /무료로 받/, /혜택 받/]) {
    assert.equal(banned.test(html), false, `광고성 표현 없음: ${banned}`);
  }
  assert.match(html, /계약 관련 통지이며, 광고성 정보가 아닙니다/);
  assert.equal(html.includes("<img"), false, "이미지·추적 픽셀 없음");
});

test("발송 라우트는 새 파일의 제목·본문·배치 키를 쓰고, 옛 파일을 가져오지 않는다(라우트의 import 한 줄만 바뀜)", () => {
  const route = read("../app/api/admin/terms-notice/route.ts");
  assert.match(route, /TERMS_NOTICE_SUBJECT,\s*TERMS_NOTICE_HTML,\s*TERMS_NOTICE_BATCH,\s*\} from "@\/lib\/terms-notice-mail-2027-02-01"/);
  assert.equal(route.includes("terms-notice-mail-2027-01-18"), false, "옛 파일 이름을 가리키지 않는다");
  assert.equal(route.includes("terms-notice-mail-2027-01-22"), false, "공개일 확정 전 파일 이름(01-22)도 가리키지 않는다");
  assert.equal(/from "@\/lib\/terms-notice-mail(-2026-12-19)?"/.test(route), false, "옛 안내 파일을 더 가져오지 않는다");
  // 인증·멱등 키는 그대로. 발송 상한은 나눠 보내기(M5)로 바뀌었다 — 전체 상한 TERMS_NOTICE_MAX_TOTAL, 한 번 호출 상한은 limit(최대 100)
  assert.equal(/MAX_RECIPIENTS/.test(route), false, "옛 상한 상수(200)는 없다 — 나눠 보내기가 대신한다");
  assert.match(route, /selection\.eligible\.length > TERMS_NOTICE_MAX_TOTAL/);
  assert.match(route, /isBearerAuthorized\(auth, secret\)/, "CRON_SECRET Bearer 인증은 그대로(일정 시간 비교로 바뀜 — R10)");
  assert.match(route, /"Idempotency-Key": `\$\{TERMS_NOTICE_BATCH\}\/\$\{t\.user_id\}`/);
});

test("HTML 짝이 맞고(div·p·ol·li·h2·h3), 대외 문구 규칙('AI 해설'·'수학 OCR')을 지킨다", () => {
  for (const tag of ["div", "p", "ol", "li", "h2", "h3"]) {
    const open = (html.match(new RegExp(`<${tag}[ >]`, "g")) ?? []).length;
    const close = (html.match(new RegExp(`</${tag}>`, "g")) ?? []).length;
    assert.equal(open, close, `<${tag}> 열고 닫는 수가 같다`);
  }
  assert.equal(html.includes("AI 해설"), false);
  assert.equal(html.includes("수학 OCR"), false);
  assert.equal(/<script|javascript:/i.test(html), false);
});
