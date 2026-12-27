// 문장 줄 나누기(text-lines.ts) — 12-26 F4: 보관 묻기 카드 본문의 두 번째 문장을 새 줄로(글자는 그대로)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { sentenceLines } from "./text-lines.ts";

// copy.ts 는 Node 에서 직접 불러올 수 없어서(copy.test.ts 와 같은 이유) 본문 줄을 읽어 온다 — 승인 문구가 바뀌지 않았는지도 같이 본다
const copy = readFileSync(new URL("./copy.ts", import.meta.url), "utf8");
const BODY = /export const FILE_BOX_ASK = \{[\s\S]*?body: "([^"\n]+)"/.exec(copy)?.[1] ?? "";

test("F4: 보관 묻기 카드 본문은 승인 문구 그대로이고, 두 문장이 두 줄로 나뉜다 — 이어 붙이면 원문과 같다", () => {
  assert.equal(
    BODY,
    "앞으로 변환하는 한글 파일을 홈페이지 '내 파일함'에 30일 동안 보관해, 다시 받거나 카카오톡으로 보낼 수 있어요. 내 파일함에서 언제든 끌 수 있어요.",
  );
  const lines = sentenceLines(BODY);
  assert.deepEqual(lines, ["앞으로 변환하는 한글 파일을 홈페이지 '내 파일함'에 30일 동안 보관해, 다시 받거나 카카오톡으로 보낼 수 있어요.", "내 파일함에서 언제든 끌 수 있어요."]);
  assert.equal(lines.join(" "), BODY, "글자는 하나도 바뀌지 않는다");
  assert.equal(lines[1], "내 파일함에서 언제든 끌 수 있어요.", "두 번째 문장이 새 줄");
});

test("문장 나누기: 마침표·물음표·느낌표 뒤 공백에서만 나눈다 — 소수점·마침표 없는 글·빈 글은 한 줄(또는 없음)", () => {
  assert.deepEqual(sentenceLines("가나다. 라마바."), ["가나다.", "라마바."]);
  assert.deepEqual(sentenceLines("정말요? 네! 그래요."), ["정말요?", "네!", "그래요."]);
  assert.deepEqual(sentenceLines("값은 2.5배예요. 다음이에요."), ["값은 2.5배예요.", "다음이에요."], "소수점에서 나누지 않는다");
  assert.deepEqual(sentenceLines("마침표 없는 한 줄"), ["마침표 없는 한 줄"]);
  assert.deepEqual(sentenceLines("끝에만 있어요."), ["끝에만 있어요."]);
  assert.deepEqual(sentenceLines("  앞뒤 공백.  다음.  "), ["앞뒤 공백.", "다음."]);
  assert.deepEqual(sentenceLines(""), []);
  assert.deepEqual(sentenceLines("   "), []);
});
