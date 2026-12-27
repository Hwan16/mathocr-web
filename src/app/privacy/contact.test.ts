// 처리방침 제11조(개인정보 보호책임자) 전화번호가 사업자 정보 줄과 같은 상수를 쓰고, 홈 푸터의 번호와 같은지 묶는 시험(D-068 D3).
// node --experimental-strip-types --test src/app/privacy/contact.test.ts
//
// privacy/page.tsx 는 TSX 라 Node 에서 불러올 수 없어 파일 본문을 읽어 대조한다(실제 렌더는 화면 캡처로 따로 본다).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");
const flat = (text: string) => text.replace(/\s+/g, " ");
const privacy = read("./page.tsx");
const home = read("../page.tsx");

const PHONE = "010-4552-5994";

test("처리방침의 전화번호 글자는 상수 정의 한 곳뿐이고, 제11조와 사업자 정보 줄이 그 상수를 쓴다", () => {
  assert.equal(privacy.split(PHONE).length - 1, 1, "번호 글자가 상수 정의 말고는 어디에도 없다(중복 하드코딩 금지)");
  assert.match(privacy, /const BUSINESS_PHONE = "010-4552-5994";/);
  const article11 = flat(privacy.slice(privacy.indexOf("{/* 제11조 */}"), privacy.indexOf("{/* 제12조 */}")));
  assert.match(article11, /개인정보 보호책임자: 김기환 \(대표\)/);
  assert.match(article11, /연락처\(전화\): \{BUSINESS_PHONE\}/, "제11조에 전화번호");
  assert.match(article11, /연락처\(이메일\):/, "이메일 연락처는 그대로");
  assert.match(flat(privacy), /사업자 정보: [^<]*전화 \{BUSINESS_PHONE\} · 이메일/, "사업자 정보 줄도 같은 상수");
});

test("홈 푸터 사업자 정보의 번호(BUSINESS_INFO.phone)와 같고, 홈이 가리키는 보호책임자도 같은 사람이다", () => {
  assert.match(home, /phone: "010-4552-5994"/);
  assert.match(home, /privacyOfficer: "김기환"/);
});

test("개정 요약(머리 시행일 줄)에 전화번호 명시가 들어 있다", () => {
  assert.match(flat(privacy), /12월 28일 개정: 개인정보 보호책임자 연락처에 전화번호 명시,/);
});
