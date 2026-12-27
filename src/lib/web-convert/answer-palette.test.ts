// 수식 정답 버튼 12개 — 앱 정답 수식 창(answer_formula_dialog.py _insert_formula)과 같은 글·같은 커서 위치.
import { test } from "node:test";
import assert from "node:assert/strict";

import { FORMULA_MAX_LENGTH } from "../answer-formula.ts";
import { checkFormula } from "./answers.ts";
import { applyPalette, PALETTE_KEYS, type PaletteAction } from "./answer-palette.ts";

const MAX = FORMULA_MAX_LENGTH;
const press = (action: PaletteAction, text: string, start = text.length, end = start) => applyPalette(action, text, start, end, MAX)!;

test("버튼은 12개이고 앱 창과 같은 순서다", () => {
  assert.deepEqual(
    PALETTE_KEYS.map((k) => k.label),
    ["분수", "√", "xⁿ", "xₙ", "( )", "|x|", "±", "π", "∞", "≤", "≥", "≠"],
  );
  assert.equal(new Set(PALETTE_KEYS.map((k) => k.action)).size, 12);
  assert.ok(PALETTE_KEYS.every((k) => k.name.length > 0), "스크린리더 이름");
});

test("선택이 없을 때: 괄호 안에 커서(√·괄호·절댓값·분수 분자), 지수·첨자는 x 를 붙인다", () => {
  assert.deepEqual(press("sqrt", ""), { text: "sqrt()", caret: 5 });
  assert.deepEqual(press("fraction", ""), { text: "()/()", caret: 1 });
  assert.deepEqual(press("power", ""), { text: "x^()", caret: 3 });
  assert.deepEqual(press("subscript", ""), { text: "x_()", caret: 3 });
  assert.deepEqual(press("paren", ""), { text: "()", caret: 1 });
  assert.deepEqual(press("abs", ""), { text: "abs()", caret: 4 });
});

test("선택이 있을 때: 선택을 감싼다(분수는 분자, 지수·첨자는 뒤에 붙인다) — 커서는 앱과 같은 자리", () => {
  // "2x+1" 의 가운데 "x" 를 선택(1~2)
  assert.deepEqual(press("sqrt", "2x+1", 1, 2), { text: "2sqrt(x)+1", caret: 8 });
  assert.deepEqual(press("fraction", "2x+1", 1, 2), { text: "2(x)/()+1", caret: 6 }, "분모 괄호 안");
  assert.deepEqual(press("power", "2x+1", 1, 2), { text: "2x^()+1", caret: 4 }, "괄호 안");
  assert.deepEqual(press("subscript", "2x+1", 1, 2), { text: "2x_()+1", caret: 4 }, "괄호 안");
  assert.deepEqual(press("paren", "2x+1", 1, 2), { text: "2(x)+1", caret: 4 }, "닫는 괄호 뒤");
  assert.deepEqual(press("abs", "2x+1", 1, 2), { text: "2abs(x)+1", caret: 7 }, "닫는 괄호 뒤");
});

test("기호 6개는 그 글자를 그대로 넣고(커서는 뒤), 선택이 있으면 바꿔 넣는다", () => {
  const symbols: Array<[PaletteAction, string]> = [["plusminus", "±"], ["pi", "π"], ["infinity", "∞"], ["lte", "≤"], ["gte", "≥"], ["neq", "≠"]];
  for (const [action, glyph] of symbols) {
    assert.deepEqual(press(action, "3x", 1), { text: `3${glyph}x`, caret: 2 }, action);
    assert.deepEqual(press(action, "3x", 0, 2), { text: glyph, caret: 1 }, `${action} 선택 바꾸기`);
  }
});

test("커서·선택 범위가 글 밖이거나 거꾸로여도 글 안으로 맞춘다", () => {
  assert.deepEqual(press("sqrt", "ab", 99, 120), { text: "absqrt()", caret: 7 });
  assert.deepEqual(press("paren", "ab", -5, -1), { text: "()ab", caret: 1 });
  assert.deepEqual(press("paren", "ab", 2, 0), { text: "ab()", caret: 3 }, "끝이 시작보다 앞이면 시작 위치로");
});

test("글자 수 상한을 넘기면 넣지 않는다(null) — 상한 딱 맞는 것은 들어간다", () => {
  assert.equal(applyPalette("sqrt", "a".repeat(MAX - 5), MAX - 5, MAX - 5, MAX), null);
  assert.equal(applyPalette("sqrt", "a".repeat(MAX - 6), MAX - 6, MAX - 6, MAX)?.text.length, MAX);
  assert.equal(applyPalette("pi", "a".repeat(MAX), MAX, MAX, MAX), null);
  // 선택을 바꿔 넣어 길이가 줄면 들어간다
  assert.ok(applyPalette("pi", "a".repeat(MAX), 0, 10, MAX));
});

test("버튼으로 만든 모양은 앱 수식 해석기가 읽는다 — 채워 넣으면 완성된 수식", () => {
  // 분수: (1)/(3)
  let r = press("fraction", "");
  r = applyPalette("paren", r.text, 0, 0, MAX)!; // 아무 버튼이나 이어 눌러도 깨지지 않는다
  assert.ok(r.text.length > 0);

  const fill = (action: PaletteAction, inside: string, closing = "") => {
    const first = press(action, "");
    return first.text.slice(0, first.caret) + inside + first.text.slice(first.caret) + closing;
  };
  const cases: Array<[string, string]> = [
    [fill("sqrt", "6"), "sqrt(6)"],
    [fill("power", "2"), "x^(2)"],
    [fill("subscript", "n"), "x_(n)"],
    [fill("abs", "x-1"), "abs(x-1)"],
    [fill("paren", "1+2"), "(1+2)"],
  ];
  for (const [text, want] of cases) {
    assert.equal(text, want);
    assert.equal(checkFormula(text).ok, true, text);
  }
  // 분수는 분자·분모 둘을 채운다
  const f = press("fraction", "");
  const withNumerator = f.text.slice(0, f.caret) + "1" + f.text.slice(f.caret); // (1)/()
  const full = withNumerator.slice(0, withNumerator.length - 1) + "3)"; // (1)/(3)
  assert.equal(full, "(1)/(3)");
  const parsed = checkFormula(full);
  assert.equal(parsed.ok, true);
  assert.ok(parsed.ok && /\\frac/.test(parsed.latex));
  // 빈 칸이 남은 수식은 '덜 쓴 수식'으로 읽힌다(오류 문장이 나온다)
  for (const text of [press("sqrt", "").text, press("fraction", "").text, press("power", "").text]) {
    assert.equal(checkFormula(text).ok, false, text);
  }
});

test("기호 버튼으로 넣은 글도 수식으로 읽힌다(±3 · π · x≤3 · x≥3 · x≠3 · ∞)", () => {
  for (const text of ["±3", "2π", "x≤3", "x≥3", "x≠3", "∞"]) {
    const result = checkFormula(text);
    assert.equal(result.ok, true, `${text}: ${result.ok ? "" : "message" in result ? result.message : "empty"}`);
  }
});
