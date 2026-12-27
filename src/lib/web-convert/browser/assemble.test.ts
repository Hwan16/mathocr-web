// 브라우저 조립 입구(assemble.ts)로 만든 HWPX 가 앱 결과와 같은지 — 같은 재료(parse-problem.parity.json)의
// zip 항목 전부를 비교한다. 재료 출처는 그 JSON 의 "sources"(공개 모의고사 기록 응답·합성).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { compareEntries, type RecordedEntry, zipDirectory } from "../../hwpx/parity.ts";
import { looksLikeHangulFile } from "../../file-box.ts";
import { OCR_FAILED_TEXT } from "../assemble-input.ts";
import { parseProblemResponse } from "../parse-problem.ts";
import { assembleHwpx, hwpxFileName, toDocument, type AssembleItem } from "./assemble.ts";

const parity = JSON.parse(readFileSync(new URL("../parse-problem.parity.json", import.meta.url), "utf8")) as {
  now: string;
  assembled: Array<{
    name: string;
    items: Array<{
      kind: "raw" | "failed";
      raw?: string;
      number: number;
      image?: string;
      figures?: string[];
      answer?: string;
      answerMode?: "auto" | "multiple_choice" | "short_answer";
    }>;
    entries: RecordedEntry[];
  }>;
  images: Record<string, { b64: string }>;
  blobs: Record<string, string>;
};

const bytesOf = (ref: string) => new Uint8Array(Buffer.from(parity.images[ref].b64, "base64"));
const now = new Date(parity.now);

const cases = parity.assembled;

test("대조할 재료가 있다(성공·실패·그림 포함)", () => {
  const items = cases.flatMap((c) => c.items);
  assert.ok(cases.length > 0);
  assert.ok(items.some((it) => it.kind === "raw"));
  assert.ok(items.some((it) => it.kind === "failed"), "인식 실패 대체");
  assert.ok(items.some((it) => (it.figures?.length ?? 0) > 0), "그림");
});

for (const c of cases) {
  test(`브라우저 입구 조립 = 앱 HWPX — ${c.name} (${c.items.length}문제)`, () => {
    const items: AssembleItem[] = c.items.map((it) => ({
      number: it.number,
      // 서버가 돌려주는 모양: JSON 을 한 번 거친 문제 데이터
      problem: it.kind === "raw" ? JSON.parse(JSON.stringify(parseProblemResponse(it.raw!, it.number))) : null,
      image: it.image ? bytesOf(it.image) : new Uint8Array(),
      figures: (it.figures ?? []).map(bytesOf),
      answers: it.answer ? { answer: it.answer, answerMode: it.answerMode } : undefined,
    }));
    const { bytes, replaced } = assembleHwpx(items, { now });
    assert.deepEqual(replaced, []);
    const diffs = compareEntries(c.entries, bytes, (sha) => parity.blobs[sha]);
    assert.equal(diffs.length, 0, diffs.join("\n\n"));
  });
}

const PNG = bytesOf(Object.keys(parity.images)[0]);

test("결과는 파일함의 한글 파일 확인을 통과한다(ZIP 머리 + mimetype)", () => {
  const { bytes } = assembleHwpx([{ number: 1, problem: { number: 1, elements: [{ type: "text", content: "가" }] }, image: PNG, figures: [] }]);
  assert.equal(looksLikeHangulFile(bytes.subarray(0, 8)), true);
  const first = zipDirectory(bytes)[0];
  assert.equal(first.name, "mimetype");
  assert.equal(new TextDecoder().decode(bytes.subarray(38, 38 + 19)), "application/hwp+zip");
});

test("조립이 안 되는 문제 하나는 사진으로 바꿔 넣고 나머지는 살린다", () => {
  const good = { number: 1, elements: [{ type: "text" as const, content: "정상" }] };
  const bad = { number: 2, elements: [{ type: "box" as const, kind: "condition", elements: null as never }] };
  const { replaced, bytes } = assembleHwpx([
    { number: 1, problem: good, image: PNG, figures: [] },
    { number: 2, problem: bad, image: PNG, figures: [PNG] },
  ]);
  assert.deepEqual(replaced, [2]);
  assert.ok(bytes.length > 1000);
});

test("실패 문제는 안내 글 + 문제 사진, 그림은 번호별 이름으로 끝에 붙는다", () => {
  const { problems, images } = toDocument([{ number: 3, problem: null, image: PNG, figures: [PNG] }]);
  assert.deepEqual(
    problems[0].elements.map((e) => e.type),
    ["text", "image", "line_break", "image"],
  );
  assert.equal((problems[0].elements[0] as { content: string }).content, OCR_FAILED_TEXT);
  assert.deepEqual([...images.keys()], ["failcrop:3", "fig:3:1"]);
});

test("파일 이름 — 원본이름.hwpx", () => {
  assert.equal(hwpxFileName("2학년 중간고사.pdf"), "2학년 중간고사.hwpx");
  assert.equal(hwpxFileName("IMG_0001.JPG"), "IMG_0001.hwpx");
  assert.equal(hwpxFileName('a/b:c*?"<>|.png'), "a b c.hwpx");
  assert.equal(hwpxFileName("  .pdf"), "시험지.hwpx");
  assert.equal(hwpxFileName("v1.2 모의고사"), "v1.2 모의고사.hwpx");
  assert.equal(hwpxFileName("가".repeat(300)).length, 105);
});

test("N10: 받을 파일 이름에서 글자 방향을 뒤집는 제어문자를 뺀다(받기 목록에서 확장자를 속이지 못하게)", () => {
  // 소스에 눈에 안 보이는 글자를 그대로 두지 않는다 — \u{...} 로 쓴다
  assert.equal(hwpxFileName("시험\u{202e}txt.pdf"), "시험txt.hwpx");
  assert.equal(hwpxFileName("\u{202a}abc\u{202b}\u{202c}\u{202d}\u{202e}.png"), "abc.hwpx");
  assert.equal(hwpxFileName("a\u{2066}b\u{2067}c\u{2068}d\u{2069}"), "abcd.hwpx");
  assert.equal(hwpxFileName("시험\u{200e}지\u{200f}\u{061c}.pdf"), "시험지.hwpx");
  assert.equal(hwpxFileName("\u{202e}\u{200f}.pdf"), "시험지.hwpx");
  // 다른 글자는 그대로
  assert.equal(hwpxFileName("2학년 (중간)고사.pdf"), "2학년 (중간)고사.hwpx");
});
