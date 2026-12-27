// 시험지 이름 규칙(§2) — 문제 확인 화면의 '시험지 이름' 칸이 받는 .hwpx 이름·내 파일함 이름·카톡 공유 제목에 그대로 이어지는 규칙.
// node --experimental-strip-types --test src/lib/web-convert/exam-name.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_EXAM_NAME, EXAM_NAME_MAX_UNITS, cleanExamName, defaultExamName, effectiveExamName, examFileName, normalizeExamNameInput } from "./exam-name.ts";

test("올린 파일 이름에서 확장자를 뺀 것이 미리 채울 이름이다", () => {
  assert.equal(defaultExamName("2학년 중간고사.pdf"), "2학년 중간고사");
  assert.equal(defaultExamName("IMG_0001.JPG"), "IMG_0001");
  assert.equal(defaultExamName("v1.2 모의고사"), "v1.2 모의고사", "확장자가 아닌 점은 그대로");
  assert.equal(defaultExamName("사진 3장"), "사진 3장", "여러 장 사진은 앱이 붙인 이름 그대로");
});

test("이름 없는 파일·기호뿐인 이름은 기본 이름 '시험지'", () => {
  assert.equal(DEFAULT_EXAM_NAME, "시험지");
  assert.equal(defaultExamName("시험지.pdf"), "시험지");
  assert.equal(defaultExamName(""), "시험지");
  assert.equal(defaultExamName("   "), "시험지");
  assert.equal(defaultExamName("  .pdf"), "시험지");
  assert.equal(defaultExamName('\\/:*?"<>|'), "시험지");
  assert.equal(defaultExamName("..."), "시험지");
});

test("빈 값·공백만 넣으면 파일 이름으로 되돌린다", () => {
  assert.equal(effectiveExamName("", "기말.pdf"), "기말");
  assert.equal(effectiveExamName("   ", "기말.pdf"), "기말");
  assert.equal(effectiveExamName("\t\n", "기말.pdf"), "기말");
  assert.equal(effectiveExamName(null, "기말.pdf"), "기말", "고친 적 없으면 파일 이름");
  assert.equal(effectiveExamName(undefined, "기말.pdf"), "기말", "옛 보관본(이름 칸이 없음)");
  assert.equal(effectiveExamName("", ""), "시험지");
});

test("앞뒤 공백·연속 공백을 정리한다", () => {
  assert.equal(cleanExamName("  3월   모의고사  "), "3월 모의고사");
  assert.equal(cleanExamName("a 　b"), "a b", "줄바꿈 없는 공백·전각 공백도 한 칸");
});

test("파일 이름에 못 쓰는 글자(\\ / : * ? \" < > |)와 제어문자는 공백으로 바꾼다", () => {
  assert.equal(cleanExamName('a/b\\c:d*e?f"g<h>i|j'), "a b c d e f g h i j");
  assert.equal(cleanExamName("앞\u0000뒤\u001f끝\u007f"), "앞 뒤 끝");
  assert.equal(cleanExamName("1:1 수업"), "1 1 수업");
});

test("글자 방향을 뒤집는 제어문자는 뺀다(확장자를 속이지 못하게)", () => {
  assert.equal(cleanExamName("시험\u{202e}txt.pdf"), "시험txt");
  assert.equal(cleanExamName("a\u{2066}b\u{2067}c\u{2068}d\u{2069}"), "abcd");
  assert.equal(cleanExamName("시험\u{200e}지\u{200f}\u{061c}"), "시험지");
  assert.equal(cleanExamName("\u{202e}\u{200f}"), "");
});

test("끝의 점·공백은 뗀다(Windows 가 이름 끝의 점을 지운다)", () => {
  assert.equal(cleanExamName("모의고사."), "모의고사");
  assert.equal(cleanExamName("모의고사 . . "), "모의고사");
  assert.equal(cleanExamName("a..."), "a");
});

test("Windows 예약 이름(CON·NUL 등)은 뒤에 _ 를 붙여 피한다 — 대소문자·확장자가 붙은 꼴도", () => {
  for (const name of ["CON", "con", "Nul", "PRN", "AUX", "COM1", "com9", "LPT1", "lpt9"]) {
    assert.equal(cleanExamName(name), `${name}_`, name);
  }
  assert.equal(cleanExamName("CON.1"), "CON_.1", "점 앞이 예약 이름이면 확장자가 붙어도 예약");
  assert.equal(cleanExamName("nul.txt"), "nul_.txt");
  assert.equal(examFileName("CON"), "CON_.hwpx");
  // 비슷하지만 예약이 아닌 것
  assert.equal(cleanExamName("CONSOLE"), "CONSOLE");
  assert.equal(cleanExamName("COM0"), "COM0");
  assert.equal(cleanExamName("COM10"), "COM10");
  assert.equal(cleanExamName("CON 1"), "CON 1");
});

test("100자(UTF-16 기준) 넘는 이름은 자른다 — 그림 문자 한가운데는 자르지 않는다", () => {
  assert.equal(EXAM_NAME_MAX_UNITS, 100);
  assert.equal(cleanExamName("가".repeat(300)).length, 100);
  assert.equal(examFileName("가".repeat(300)).length, 105);
  const emoji = cleanExamName("😀".repeat(80));
  assert.equal(emoji.length, 100, "😀 은 2칸이라 50개");
  assert.equal(Array.from(emoji).length, 50);
  assert.ok(!/[\ud800-\udbff]$/.test(emoji), "끝이 짝 잃은 서로게이트가 아니다");
  assert.equal(cleanExamName("가".repeat(99) + "😀"), "가".repeat(99), "99칸 + 2칸짜리는 100칸을 넘어 통째로 뺀다");
  // 자른 끝이 공백이면 다시 뗀다
  assert.equal(cleanExamName("가".repeat(99) + " 나"), "가".repeat(99));
});

test("한글·이모지·영문 이름은 그대로", () => {
  assert.equal(cleanExamName("고1 3월 모의고사 📝"), "고1 3월 모의고사 📝");
  assert.equal(examFileName("수학 (상) 기말.pdf"), "수학 (상) 기말.hwpx");
});

test("이름에 직접 쓴 확장자(.pdf·.hwpx 등)는 떼고 .hwpx 는 한 번만 붙는다", () => {
  assert.equal(cleanExamName("기말.hwpx"), "기말");
  assert.equal(cleanExamName("기말.HWP"), "기말");
  assert.equal(examFileName("기말.hwpx"), "기말.hwpx");
  assert.equal(examFileName("기말.pdf"), "기말.hwpx");
});

test("B6(12-26): 확장자 뒤에 공백·못 쓰는 글자가 붙어도 확장자를 뗀다 — '기말고사.hwpx ' 가 '기말고사.hwpx.hwpx' 가 되지 않는다", () => {
  assert.equal(cleanExamName("기말고사.hwpx "), "기말고사");
  assert.equal(examFileName("기말고사.hwpx "), "기말고사.hwpx");
  assert.equal(cleanExamName("  기말고사.hwpx  "), "기말고사");
  assert.equal(cleanExamName("기말고사.pdf\t"), "기말고사");
  assert.equal(cleanExamName("기말고사.hwpx　"), "기말고사", "전각 공백도");
  assert.equal(cleanExamName("기말고사.hwpx*"), "기말고사", "못 쓰는 글자가 뒤에 붙어도");
  assert.equal(cleanExamName("기말고사.‮hwpx"), "기말고사", "방향 제어문자를 끼워도");
  assert.equal(examFileName("기말고사.hwpx?"), "기말고사.hwpx");
  // 확장자만 있는 이름은 비어서 기본 이름이 된다
  assert.equal(cleanExamName("  .hwpx  "), "");
  assert.equal(examFileName("  .hwpx  "), "시험지.hwpx");
  // 확장자를 떼고 남은 끝의 공백·점도 정리
  assert.equal(cleanExamName("기말고사 .hwpx"), "기말고사");
  assert.equal(cleanExamName("기말고사..pdf"), "기말고사");
  // 평범한 이름·가운데의 점은 그대로
  assert.equal(cleanExamName("2학기 1.2 단원"), "2학기 1.2 단원");
  assert.equal(cleanExamName("v1.5 시험"), "v1.5 시험");
});

test("받는 파일 이름은 비어 있으면 '시험지.hwpx'", () => {
  assert.equal(examFileName(""), "시험지.hwpx");
  assert.equal(examFileName("///"), "시험지.hwpx");
});

test("입력 칸에 적은 값 → 칸에 되돌려 보여 줄 값(칸을 벗어날 때): 정리한 이름, 파일 이름과 같으면 null(따라가기)", () => {
  assert.equal(normalizeExamNameInput("  모의고사  ", "원본.pdf"), "모의고사");
  assert.equal(normalizeExamNameInput("원본", "원본.pdf"), null, "파일 이름 그대로면 따로 저장하지 않는다");
  assert.equal(normalizeExamNameInput(" 원본 ", "원본.pdf"), null);
  assert.equal(normalizeExamNameInput("", "원본.pdf"), null);
  assert.equal(normalizeExamNameInput("///", "원본.pdf"), null, "정리하면 비는 값은 되돌림");
});
