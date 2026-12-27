// 정답 입력 규칙(answers.ts) — 종류별 변환·수식 검사·한꺼번에 넣기·저장본 복원.
// 한글 파일 속 모양이 앱과 같은지는 browser/answers-parity.test.ts 가 앱이 만든 파일과 대조한다.

import assert from "node:assert/strict";
import { test } from "node:test";
import { FORMULA_MAX_LENGTH } from "../answer-formula.ts";
import { isMultipleChoiceProblem } from "../hwpx/layout.ts";
import type { Problem } from "../hwpx/types.ts";
import {
  answerFields,
  answersKey,
  applyBulk,
  bulkChip,
  bulkFormulaEntry,
  bulkNote,
  boxIsStale,
  BULK_MAX_CHARS,
  checkBulkFormula,
  checkFormula,
  clampBulkInput,
  circled,
  cleanShortText,
  countOverwritten,
  defaultAnswerKind,
  diffEdit,
  editAtCaret,
  filledCount,
  insertFormulaAt,
  invalidFormulaRows,
  looksLikeFormula,
  normalizeBulkInput,
  normalizeStored,
  parseBulkAnswers,
  parseBulkWithMarks,
  shiftMarks,
  shiftMarksByEdit,
  SHORT_ANSWER_MAX,
  toMcDigit,
  type AnswerEntry,
  type FormulaMark,
} from "./answers.ts";

const mc = (text: string): AnswerEntry => ({ kind: "mc", text });
const short = (text: string): AnswerEntry => ({ kind: "short", text });
const formula = (text: string): AnswerEntry => ({ kind: "formula", text });

// ------------------------------------------------------------ 종류별 변환

test("처음 정답 종류는 앱 규칙(isMultipleChoiceProblem)과 같다 — 보기가 있으면 객관식, 없으면 주관식, 사진으로 들어간 문제는 주관식", () => {
  const withChoices = { choices: [{}, {}] };
  assert.equal(defaultAnswerKind(withChoices), "mc");
  assert.equal(defaultAnswerKind({ choices: [] }), "short");
  assert.equal(defaultAnswerKind({}), "short");
  assert.equal(defaultAnswerKind(null), "short");
  const cases: Array<{ choices?: unknown[] }> = [withChoices, { choices: [] }, {}];
  for (const p of cases) {
    const app = isMultipleChoiceProblem({ answerMode: "auto", choices: p.choices } as unknown as Problem);
    assert.equal(defaultAnswerKind(p) === "mc", app);
  }
});

test("객관식: 1~5 만 객관식 필드가 된다 · 원숫자·전각 숫자도 받는다", () => {
  assert.deepEqual(answerFields(mc("3")), { answer: "3", answerMode: "multiple_choice" });
  assert.deepEqual(answerFields(mc("①")), { answer: "1", answerMode: "multiple_choice" });
  assert.deepEqual(answerFields(mc("５")), { answer: "5", answerMode: "multiple_choice" });
  assert.deepEqual(answerFields(mc(" 2 ")), { answer: "2", answerMode: "multiple_choice" });
  assert.equal(toMcDigit("0"), null);
  assert.equal(toMcDigit("6"), null);
  assert.equal(toMcDigit("51"), null);
  assert.equal(toMcDigit("3,4"), null);
});

test("객관식 칸에 1~5 가 아닌 값이 들어 있으면(옛 저장본·복원 오류) 이상한 보기 번호 대신 글로 넣는다", () => {
  assert.deepEqual(answerFields(mc("0")), { answer: "0", answerMode: "short_answer" });
  assert.deepEqual(answerFields(mc("6")), { answer: "6", answerMode: "short_answer" });
  assert.deepEqual(answerFields(mc("51")), { answer: "51", answerMode: "short_answer" });
  assert.deepEqual(answerFields(mc("3,4")), { answer: "3,4", answerMode: "short_answer" });
  assert.equal(answerFields(mc("")), undefined);
  assert.equal(answerFields(mc("   ")), undefined);
});

test("주관식: 앞뒤 공백을 떼고 줄바꿈은 공백으로, < & \" 같은 글자와 한글은 그대로(XML 이스케이프는 조립기)", () => {
  assert.deepEqual(answerFields(short("  x < 3 & y > \"2\"  ")), { answer: 'x < 3 & y > "2"', answerMode: "short_answer" });
  assert.deepEqual(answerFields(short("삼각형 ABC\n의 넓이")), { answer: "삼각형 ABC 의 넓이", answerMode: "short_answer" });
  assert.equal(answerFields(short("")), undefined);
  assert.equal(answerFields(short(" \n\t")), undefined);
  assert.equal(answerFields(null), undefined);
  assert.equal(answerFields(undefined), undefined);
});

test("주관식: 너무 긴 글은 한도에서 자른다(코드 포인트 단위 — 그림 문자 한가운데를 자르지 않는다)", () => {
  const long = "가".repeat(SHORT_ANSWER_MAX + 50);
  assert.equal(Array.from(cleanShortText(long)).length, SHORT_ANSWER_MAX);
  const emoji = "😀".repeat(SHORT_ANSWER_MAX + 5);
  const cut = cleanShortText(emoji);
  assert.equal(Array.from(cut).length, SHORT_ANSWER_MAX);
  assert.equal(/[\ud800-\udbff]$/.test(cut), false, "쪼개진 서로게이트가 끝에 남지 않는다");
});

test("수식: 완성된 표기는 source·latex 와 함께 주관식 모드로 넣는다(앱과 같다)", () => {
  assert.deepEqual(answerFields(formula("sqrt(2)")), { answer: "sqrt(2)", answerLatex: "\\sqrt{2}", answerMode: "short_answer" });
  assert.deepEqual(answerFields(formula("  1/2  ")), { answer: "1/2", answerLatex: "\\frac{1}{2}", answerMode: "short_answer" });
  const squared = answerFields(formula("x^2"));
  assert.equal(squared?.answer, "x^2");
  assert.match(squared?.answerLatex ?? "", /x\^\{2\}/);
});

test("수식: 완성되지 않았거나 지원하지 않는 표기·비어 있는 입력은 정답에 넣지 않는다", () => {
  assert.equal(answerFields(formula("")), undefined);
  assert.equal(answerFields(formula("   ")), undefined);
  assert.equal(answerFields(formula("sqrt(")), undefined);
  assert.equal(answerFields(formula("1/")), undefined);
  assert.equal(answerFields(formula("x".repeat(241))), undefined, "240자 넘는 수식");
});

test("수식 검사 메시지: 문법 오류는 parseFormula 의 문장 그대로, 내부 예외는 '입력 내용을 확인해주세요.', 비어 있으면 오류가 아니다", () => {
  const empty = checkFormula("");
  assert.deepEqual(empty, { ok: false, empty: true });
  const tooLong = checkFormula("x".repeat(241));
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.ok === false && !tooLong.empty ? tooLong.message : "", "수식은 240자 이내로 입력해주세요.");
  const bad = checkFormula("sqrt(");
  assert.equal(bad.ok, false);
  assert.ok(bad.ok === false && !bad.empty && bad.message.length > 0 && bad.message !== "입력 내용을 확인해주세요.");
  // 앱에서 Python 내부 예외가 나는 입력(② 같은 위첨자 숫자) → 같은 자리에서 '입력 내용을 확인해주세요.'
  const internal = checkFormula("x²");
  assert.equal(internal.ok, false);
  assert.equal(internal.ok === false && !internal.empty ? internal.message : "", "입력 내용을 확인해주세요.");
  const ok = checkFormula("1/2");
  assert.ok(ok.ok);
});

test("정답 열쇠: 파일에 들어가는 정답이 같으면 같다 — 종류만 바꾸거나 완성되지 않은 수식을 고치는 것은 파일을 바꾸지 않는다", () => {
  const base = [mc("3"), null, short("12")];
  assert.equal(answersKey(base), answersKey([mc("3"), null, short("12")]));
  assert.notEqual(answersKey(base), answersKey([mc("4"), null, short("12")]));
  // 빈 칸·건드린 흔적만 있는 칸은 같은 열쇠
  assert.equal(answersKey([null, null]), answersKey([short(""), formula("sqrt(")]));
  // 같은 글이라도 객관식 3 과 주관식 3 은 한글 파일 모양이 다르다(① 표기)
  assert.notEqual(answersKey([mc("3")]), answersKey([short("3")]));
  assert.equal(filledCount([mc("3"), short(""), formula("1/2"), formula("1/")]), 2);
});

test("완성되지 않은 수식 정답의 문제 번호를 알려 준다(받을 때 '못 넣었어요' 안내)", () => {
  assert.deepEqual(invalidFormulaRows([formula("1/2"), formula("sqrt("), short("a"), formula(""), formula("1/")]), [2, 5]);
  assert.deepEqual(invalidFormulaRows([]), []);
});

test("저장본 복원: 없음·깨진 값·길이가 다른 목록도 안전하게 읽는다(옛 보관본 호환)", () => {
  assert.deepEqual(normalizeStored(undefined, 3), [null, null, null]);
  assert.deepEqual(normalizeStored(null, 2), [null, null]);
  assert.deepEqual(normalizeStored("x", 2), [null, null]);
  assert.deepEqual(normalizeStored([mc("2"), { kind: "bad", text: "1" }, { kind: "short" }, 5, null], 5), [mc("2"), null, null, null, null]);
  // 문제 수보다 긴 목록은 자르고, 짧으면 채운다
  assert.deepEqual(normalizeStored([short("a"), short("b"), short("c")], 2), [short("a"), short("b")]);
  assert.deepEqual(normalizeStored([short("a")], 3), [short("a"), null, null]);
});

test("원숫자: 1~20 은 ①~⑳, 그 밖은 숫자 그대로", () => {
  assert.equal(circled(1), "①");
  assert.equal(circled(5), "⑤");
  assert.equal(circled(20), "⑳");
  assert.equal(circled(21), "21");
  assert.equal(circled(0), "0");
});

// ------------------------------------------------------------ 한꺼번에 넣기

const values = (input: string, count: number) => parseBulkAnswers(input, count).assigned.map((a) => a.value);

test("한꺼번에: 공백·쉼표·줄바꿈으로 나눠 1번 문제부터 차례로 넣는다(섞여 있어도)", () => {
  assert.deepEqual(values("5 1 4 3 4 2 3 2 3 1 1 3", 12), ["5", "1", "4", "3", "4", "2", "3", "2", "3", "1", "1", "3"]);
  assert.deepEqual(values("1,2,3", 3), ["1", "2", "3"]);
  assert.deepEqual(values("1, 2\n3\r\n4\r5\t6", 6), ["1", "2", "3", "4", "5", "6"]);
  assert.equal(parseBulkAnswers("5 1 4", 3).mode, "sequence");
});

test("한꺼번에: 붙어 있는 원숫자는 한 글자씩 나눈다(③①④ → 3 1 4), 전각 숫자도 받는다", () => {
  assert.deepEqual(values("③①④②⑤", 5), ["3", "1", "4", "2", "5"]);
  assert.deepEqual(values("③ ① ④", 3), ["3", "1", "4"]);
  assert.deepEqual(values("１ ２ ３", 3), ["1", "2", "3"]);
  assert.deepEqual(values("❶❷❸", 3), ["1", "2", "3"]);
});

test("한꺼번에: 값이 문제보다 적으면 앞의 문제만 넣고 나머지는 그대로 둔다(건너뛴 값 0)", () => {
  const parse = parseBulkAnswers("3 1 4", 6);
  assert.equal(parse.assigned.length, 3);
  assert.equal(parse.skipped, 0);
  assert.equal(parse.total, 3);
  assert.deepEqual(parse.assigned.map((a) => a.idx), [0, 1, 2]);
});

test("한꺼번에: 값이 문제보다 많으면 앞의 N개만 넣고 넘친 수를 알린다", () => {
  const parse = parseBulkAnswers("1 2 3 4 5 6", 4);
  assert.equal(parse.assigned.length, 4);
  assert.equal(parse.skipped, 2);
  assert.equal(parse.total, 6);
  assert.deepEqual(parse.assigned.map((a) => a.value), ["1", "2", "3", "4"]);
});

test("한꺼번에: 비어 있거나 구분 글자뿐이면 넣을 것이 없다", () => {
  for (const input of ["", "   ", "\n\n", ", , ,", " \t\r\n "]) {
    const parse = parseBulkAnswers(input, 5);
    assert.equal(parse.assigned.length, 0, JSON.stringify(input));
    assert.equal(parse.total, 0);
  }
});

test("한꺼번에: 번호가 붙은 값('1번 ③ 2번 ①', '1. 3 2. 1', '1) ③ 2) ①')은 번호 자리에 넣는다 — 건너뛴 번호는 비워 둔다", () => {
  assert.deepEqual(parseBulkAnswers("1번 ③ 2번 ①", 3).assigned, [
    { idx: 0, value: "3" },
    { idx: 1, value: "1" },
  ]);
  assert.deepEqual(parseBulkAnswers("1. 3 2. 1 4. 5", 5).assigned, [
    { idx: 0, value: "3" },
    { idx: 1, value: "1" },
    { idx: 3, value: "5" },
  ]);
  assert.deepEqual(parseBulkAnswers("1) ③ 2) ①", 2).assigned.map((a) => a.value), ["3", "1"]);
  assert.deepEqual(parseBulkAnswers("1번③ 2번①", 2).assigned.map((a) => a.value), ["3", "1"], "붙여 쓴 것도");
  assert.equal(parseBulkAnswers("1번 ③ 2번 ①", 3).mode, "labeled");
  // 문제 수 밖의 번호는 건너뛴다
  const far = parseBulkAnswers("1번 3 9번 2", 3);
  assert.equal(far.assigned.length, 1);
  assert.equal(far.skipped, 1);
});

test("한꺼번에: 정답표를 복사해 붙인 모양 — 줄마다 '번호 값'(머리줄 포함), 번호 줄 + 정답 줄 — 도 읽는다", () => {
  assert.deepEqual(values("1\t3\n2\t1\n3\t4", 3), ["3", "1", "4"]);
  assert.deepEqual(values("번호 정답\n1 3\n2 1\n3 4", 3), ["3", "1", "4"]);
  assert.deepEqual(parseBulkAnswers("1 ③\n2 ①\n4 ⑤", 5).assigned.map((a) => [a.idx, a.value]), [[0, "3"], [1, "1"], [3, "5"]]);
  assert.deepEqual(values("1 2 3 4 5\n③ ① ④ ② ⑤", 5), ["3", "1", "4", "2", "5"]);
  assert.equal(parseBulkAnswers("1 3\n2 1", 2).mode, "table");
  // 값이 숫자 2개씩인 평범한 두 줄은 표가 아니라 차례대로다(번호가 늘어나지 않으면)
  assert.equal(parseBulkAnswers("5 1\n4 3", 4).mode, "sequence");
});

test("한꺼번에(B4): 숫자 없는 첫 줄이 진짜 답이면 버리지 않는다 — 나머지가 표가 아닐 때('없음\\n5\\n12', 'ㄱ ㄴ\\n3 4')", () => {
  // 1번이 '없음'인데 머리줄로 오해해 버리면 5·12 가 1·2번에 들어가 한 칸씩 밀린다
  assert.deepEqual(values("없음\n5\n12", 3), ["없음", "5", "12"]);
  assert.deepEqual(parseBulkAnswers("없음\n5\n12", 3).assigned.map((a) => a.idx), [0, 1, 2]);
  assert.equal(parseBulkAnswers("없음\n5\n12", 3).mode, "sequence");
  assert.deepEqual(values("ㄱ ㄴ\n3 4", 4), ["ㄱ", "ㄴ", "3", "4"]);
  assert.deepEqual(parseBulkAnswers("ㄱ ㄴ\n3 4", 4).assigned.map((a) => a.idx), [0, 1, 2, 3]);
  // 둘째 줄부터가 표 모양이 아니면(번호가 늘지 않음·열 수가 다름) 첫 줄도 값이다
  assert.deepEqual(values("없음\n5 1\n4 3", 5), ["없음", "5", "1", "4", "3"]);
  assert.deepEqual(values("ㄱ ㄴ\n1 3 2\n2 1 4", 8), ["ㄱ", "ㄴ", "1", "3", "2", "2", "1", "4"]);
  // 두 줄만 있어도(첫 줄 + 값 한 줄) 머리줄이 아니다
  assert.deepEqual(values("없음\n5", 2), ["없음", "5"]);
});

test("한꺼번에: 한글 호환 자모(ㄱ ㄴ ㄷ)는 다른 글자로 바뀌지 않고 그대로 들어간다 — 전각 숫자는 여전히 보통 숫자로", () => {
  assert.deepEqual(values("ㄱ, ㄷ ㄴ ㄹ", 4), ["ㄱ", "ㄷ", "ㄴ", "ㄹ"]);
  assert.deepEqual(values("ㄱ ㄷ ㄴㄹ", 3), ["ㄱ", "ㄷ", "ㄴㄹ"]);
  assert.ok(values("ㄱ ㄴ", 2).every((v) => !/[ᄀ-ᇿ]/.test(v)), "조합용 자모로 바뀌었다");
  assert.deepEqual(values("１ ２ ㄱ", 3), ["1", "2", "ㄱ"]);
});

test("한꺼번에(B4): 진짜 머리줄은 계속 건너뛴다 — 첫 줄 열 수가 아래 표와 맞을 때만", () => {
  // 번호-값 두 칸 표(머리줄 2칸)
  assert.deepEqual(values("번호 정답\n1 3\n2 1\n3 4", 3), ["3", "1", "4"]);
  assert.equal(parseBulkAnswers("번호 정답\n1 3\n2 1\n3 4", 3).mode, "table");
  assert.deepEqual(values("문항 답\n1\t③\n2\t①", 2), ["3", "1"]);
  // 가로 표(번호 줄 + 값 줄) 위의 머리줄은 열 수가 같을 때
  assert.deepEqual(values("가 나 다 라 마\n1 2 3 4 5\n③ ① ④ ② ⑤", 5), ["3", "1", "4", "2", "5"]);
  // 열 수가 안 맞는 첫 줄은 머리줄이 아니다 — 표는 그대로 읽히지 않고 차례대로가 된다(미리보기에서 보인다)
  assert.equal(parseBulkAnswers("정답표\n1 3\n2 1", 3).mode, "sequence");
  assert.deepEqual(values("정답표\n1 3\n2 1", 5), ["정답표", "1", "3", "2", "1"]);
  assert.equal(parseBulkAnswers("가 나 다\n1 2 3 4 5\n③ ① ④ ② ⑤", 5).mode, "sequence");
});

test("한꺼번에(B7): 5천 자를 넘으면 앞부분만 받고 잘랐다고 알린다 — 넘지 않으면 그대로, 줄이면 안내가 사라진다", () => {
  assert.deepEqual(clampBulkInput("1 2 3"), { text: "1 2 3", truncated: false });
  assert.deepEqual(clampBulkInput(""), { text: "", truncated: false });
  const exact = "1".repeat(BULK_MAX_CHARS);
  assert.deepEqual(clampBulkInput(exact), { text: exact, truncated: false }, "딱 5천 자는 자르지 않았다");
  const over = clampBulkInput(`${exact}2`);
  assert.equal(over.text, exact);
  assert.equal(over.truncated, true);
  const pasted = clampBulkInput("3 ".repeat(5000));
  assert.equal(pasted.text.length, BULK_MAX_CHARS);
  assert.equal(pasted.truncated, true);
});

test("한꺼번에: 소수·분수 같은 값('1.5', '3/4')은 번호표로 오해하지 않는다", () => {
  assert.deepEqual(values("1.5 2.5 3/4", 3), ["1.5", "2.5", "3/4"]);
});

test("한꺼번에: 입력이 너무 길면 앞부분만 읽는다(5천 자)", () => {
  const parse = parseBulkAnswers("1 ".repeat(10_000), 5);
  assert.ok(parse.total <= 2500);
  assert.equal(parse.assigned.length, 5);
});

test("한꺼번에 넣기 적용: 객관식 칸은 1~5 만 받고 그 밖의 값은 그 문제만 주관식으로, 주관식 칸은 글 그대로, 수식 칸은 수식 그대로", () => {
  const defaults = ["mc", "mc", "short", "formula", "mc"] as const;
  const parse = parseBulkAnswers("3 6 12 sqrt(2) ⑤", 5);
  const updates = applyBulk([], defaults, parse.assigned);
  assert.deepEqual(updates, [
    { idx: 0, entry: mc("3") },
    { idx: 1, entry: short("6") },
    { idx: 2, entry: short("12") },
    { idx: 3, entry: formula("sqrt(2)") },
    { idx: 4, entry: mc("5") },
  ]);
});

test("한꺼번에 넣기 적용: 사용자가 이미 바꿔 둔 종류를 따른다(주관식으로 바꾼 객관식 문제에는 글로 들어간다)", () => {
  const current = [short("")];
  const updates = applyBulk(current, ["mc"], [{ idx: 0, value: "3" }]);
  assert.deepEqual(updates, [{ idx: 0, entry: short("3") }]);
});

// copy.ts 의 문장과 같은 모양의 표식 — 실제 문구는 copy.test.ts 가 잠그고, 여기서는 '어떤 문장을 어떤 순서로 붙이는가'를 본다
const T = {
  bulkNone: "<none>",
  bulkAll: (n: number) => `<all ${n}>`,
  bulkFewer: (n: number, count: number) => `<fewer ${n}/${count}>`,
  bulkMore: (count: number, skipped: number) => `<more ${count}+${skipped}>`,
  bulkSome: (n: number) => `<some ${n}>`,
  bulkSkipped: (k: number) => `<skipped ${k}>`,
  bulkOverwrite: (k: number) => `<overwrite ${k}>`,
  bulkLabeled: "<labeled>",
  bulkMc: "<mc>",
};

// ------------------------------------------------------------ 한꺼번에 넣기의 수식 읽기(12-26 F2)

test("한꺼번에(F2): 수식 꼴 판정 표 — 띄우지 않고 쓴 sqrt( ^ / pi √ π 가 든 값만 수식, 순수 숫자·객관식 값·한글·비율·그냥 글자는 글자 그대로", () => {
  const asFormula = [
    "sqrt(2)",
    "2sqrt(3)",
    "-sqrt(2)",
    "(1+sqrt(2))/3",
    "1/2",
    "3/4",
    "-1/2",
    "10/3",
    "x/2",
    "2/x",
    "pi",
    "2pi",
    "pi/2",
    "x^2",
    "2^10",
    "x^2+1",
    "e^2",
    "√2",
    "2π",
  ];
  for (const value of asFormula) {
    assert.equal(looksLikeFormula(value), true, `${value} 는 수식 꼴`);
    assert.deepEqual(bulkFormulaEntry(value), formula(value), `${value} → 수식 정답`);
  }
  const asText = [
    "3",
    "-3",
    "2.5",
    "0.5",
    "12",
    "①",
    "1",
    "5",
    "ㄱ",
    "ㄱ,ㄷ",
    "없음",
    "a",
    "x=3",
    "a=1",
    "x>3",
    "1,2",
    "3:4",
    "O/X",
    "a/b",
    "T/F",
    "2026/12/26",
    "1/2/3",
    "http://a.b",
    "sqrt(",
    "sqrt",
    "^",
    "/",
    "x^",
    "1/",
    "(2,3)",
    "ab",
    "sin(x)",
    "pink",
    "spin",
    "",
    "   ",
  ];
  for (const value of asText) assert.equal(bulkFormulaEntry(value), null, `${JSON.stringify(value)} 는 글자 그대로`);
});

test("한꺼번에(F2): looksLikeFormula 를 직접 — pi·sqrt 는 낱말일 때만, 루트는 한글 단어 안이 아닐 때만, 평범한 값은 전부 글자", () => {
  // checkFormula 가 어차피 못 읽는 값(pink·spin)도 문지기 단계에서 걸러져야 한다 — 문지기 시험은 bulkFormulaEntry 가 아니라 이 함수를 직접 부른다
  const notFormula = [
    "pink", "spin", "pie", "pip", "pioneer", "api", "sqrtx", "isqrt", "xabs(", "플루트",
    "O/X", "T/F", "a/b", "2026/12/26", "1/2/3", "a/b/c",
    "3", "-3", "2.5", "①", "ㄱ", "x=3", "a=1", "x>3", "3:4", "없음", "a", "ab", "|x|", "a_1", "inf", "(2,3)", "1,2", "sin(x)",
    "", " ", "1 / 2", "sqrt( 2 )", "x ^ 2", "pi 2", "루트 2", " 1/2", "1/2 ",
  ];
  for (const value of notFormula) assert.equal(looksLikeFormula(value), false, `${JSON.stringify(value)} 는 수식 꼴이 아니다`);
  const isFormula = [
    "pi", "2pi", "pi/2", "(pi)", "-pi", "pi^2", "2pi+1", "sqrt(2)", "sqrt2", "2sqrt3", "3/4", "x^2", "√2", "π", "2π",
    // 넓힌 표지(12-26 수정 1회)
    "루트2", "루트(2)", "2루트3", "-루트2", "∞", "-∞", "±2", "abs(x)", "abs(-3)", "1/2",
  ];
  for (const value of isFormula) assert.equal(looksLikeFormula(value), true, `${JSON.stringify(value)} 는 수식 꼴이다`);
  // 사용자 입력이 아닌 값도 던지지 않는다
  assert.equal(looksLikeFormula(undefined as unknown as string), false);
  assert.equal(looksLikeFormula(null as unknown as string), false);
});

test("한꺼번에(F2): 넓힌 표지(루트·sqrt 붙여 쓰기·∞·±·abs)도 한 칸 수식 입력과 같은 해석기로 확인한 뒤에만 수식이 된다", () => {
  for (const value of ["루트2", "루트(2)", "sqrt2", "∞", "±2", "abs(x)", "2루트3"]) {
    assert.deepEqual(bulkFormulaEntry(value), formula(value), `${value} → 수식`);
  }
  assert.equal(answerFields(formula("루트2"))?.answerLatex, "\\sqrt{2}");
  // 표지만 있고 해석이 안 되는 값은 글자로 — 덜 쓴 것·한글 단어·표지뿐인 값
  for (const value of ["루트", "±", "abs(", "abs()", "sqrt", "플루트", "루트이다", "루트ㄱ", "∞∞∞(", "abs(ㄱ)"]) {
    assert.equal(bulkFormulaEntry(value), null, `${JSON.stringify(value)} → 글자`);
  }
  // 한꺼번에 넣기를 거치면: 루트2 는 수식으로, '플루트'는 글자 그대로(객관식 문제여도 1~5 가 아니니 주관식 글자)
  const updates = applyBulk([], ["mc", "short", "short", "short"], parseBulkAnswers("루트2 플루트 ±2 ∞", 4).assigned);
  assert.deepEqual(updates.map((u) => u.entry), [formula("루트2"), short("플루트"), formula("±2"), formula("∞")]);
});

test("한꺼번에(F2): 덮어쓰기 개수 — 글이 달라지거나 같은 글이어도 종류가 바뀌면 센다, 빈 칸·같은 값은 세지 않는다", () => {
  // 글자 1/2 → 수식 1/2 : 글은 같지만 파일에 들어가는 정답이 글→수식으로 달라진다
  assert.equal(countOverwritten([short("1/2")], [{ idx: 0, entry: formula("1/2") }]), 1);
  assert.equal(countOverwritten([short("old")], [{ idx: 0, entry: formula("sqrt(2)") }]), 1, "글이 달라지면 센다");
  assert.equal(countOverwritten([formula("1/2")], [{ idx: 0, entry: formula("1/2") }]), 0, "글도 종류도 같으면 그대로");
  assert.equal(countOverwritten([mc("3")], [{ idx: 0, entry: mc("3") }]), 0);
  assert.equal(countOverwritten([mc("3")], [{ idx: 0, entry: short("3") }]), 1, "객관식 3 → 주관식 3 도 종류가 바뀐다");
  assert.equal(countOverwritten([formula("3")], [{ idx: 0, entry: short("3") }]), 1);
  // 빈 칸은 덮어쓰기가 아니다 — 종류만 달라도
  assert.equal(countOverwritten([null], [{ idx: 0, entry: formula("1/2") }]), 0);
  assert.equal(countOverwritten([], [{ idx: 3, entry: formula("1/2") }]), 0, "아직 없는 칸");
  assert.equal(countOverwritten([short("")], [{ idx: 0, entry: formula("1/2") }]), 0, "빈 글은 빈 칸");
  assert.equal(countOverwritten([formula("")], [{ idx: 0, entry: short("1") }]), 0);
  // 여러 칸을 한꺼번에: 바뀌는 것만 센다
  const current = [short("1/2"), mc("3"), null, short("old"), formula("x^2")];
  const updates = applyBulk(current, ["short", "mc", "short", "short", "short"], parseBulkAnswers("1/2 3 4 sqrt(2) x^2", 5).assigned);
  assert.equal(countOverwritten(current, updates), 2, "1번(글→수식)·4번(old→sqrt(2))만 — 2번 같은 3·5번 같은 수식·3번 빈 칸은 아님");
});

test("한꺼번에(F2): 수식 최대 길이를 넘는 값·한 칸 수식 입력이 못 읽는 값은 글자로 남는다", () => {
  const atMax = "x^" + "2".repeat(FORMULA_MAX_LENGTH - 2);
  assert.equal(atMax.length, FORMULA_MAX_LENGTH);
  assert.deepEqual(bulkFormulaEntry(atMax), formula(atMax), "딱 최대 길이는 수식");
  const over = atMax + "2";
  assert.equal(bulkFormulaEntry(over), null, "최대 길이를 넘으면 글자");
  for (const value of ["sqrt(2", "1/", "x^2^", "1/ㄱ", "sqrt(ㄱ)", "x²/2"]) assert.equal(bulkFormulaEntry(value), null, `${value} → 글자`);
  // 띄어 쓴 값은 한꺼번에 넣기에서 이미 따로따로 읽히지만, 함수에 들어와도 수식으로 보지 않는다
  assert.equal(bulkFormulaEntry("1 / 2"), null);
  assert.equal(bulkFormulaEntry("sqrt( 2 )"), null);
});

test("한꺼번에(F2): 수식 정답은 한 칸 수식 입력과 같은 answer·answerLatex·answerMode 를 만든다 — 문제가 객관식이든 주관식이든", () => {
  const input = "sqrt(2) 2sqrt(3) (1+sqrt(2))/3 1/2 x^2 pi -3 2.5 ① 3 ㄱ 없음 a x=3 3:4";
  const parse = parseBulkAnswers(input, 15);
  assert.equal(parse.assigned.length, 15);
  for (const defaultKind of ["mc", "short", "formula"] as const) {
    const updates = applyBulk([], Array.from({ length: 15 }, () => defaultKind), parse.assigned);
    for (const { idx, entry } of updates) {
      const value = parse.assigned[idx].value;
      if (!bulkFormulaEntry(value)) continue;
      // 한 칸 수식 입력이 만드는 값(AnswerRow 가 emit("formula", 글)) 과 같다
      assert.deepEqual(entry, formula(value), `${defaultKind}: ${idx + 1}번 ${value}`);
      assert.deepEqual(answerFields(entry), answerFields(formula(value)), `${defaultKind}: ${idx + 1}번 필드`);
      const fields = answerFields(entry);
      assert.equal(fields?.answerMode, "short_answer");
      assert.ok(fields?.answerLatex, `${value} 의 answerLatex`);
    }
  }
  const updates = applyBulk([], Array.from({ length: 15 }, () => "short" as const), parse.assigned);
  assert.deepEqual(answerFields(updates[0].entry), { answer: "sqrt(2)", answerLatex: "\\sqrt{2}", answerMode: "short_answer" });
  assert.deepEqual(answerFields(updates[3].entry), { answer: "1/2", answerLatex: "\\frac{1}{2}", answerMode: "short_answer" });
  assert.equal(answerFields(updates[4].entry)?.answerLatex, "x^{2}");
});

test("한꺼번에(F2): 수식이 아닌 값은 지금 규칙 그대로 — 객관식 문제는 1~5 면 객관식·아니면 글, 주관식 문제는 글", () => {
  const parse = parseBulkAnswers("-3 2.5 ① 3 ㄱ 없음 a x=3 3:4", 9);
  const asMc = applyBulk([], Array.from({ length: 9 }, () => "mc" as const), parse.assigned).map((u) => u.entry);
  assert.deepEqual(asMc, [short("-3"), short("2.5"), mc("1"), mc("3"), short("ㄱ"), short("없음"), short("a"), short("x=3"), short("3:4")]);
  const asShort = applyBulk([], Array.from({ length: 9 }, () => "short" as const), parse.assigned).map((u) => u.entry);
  assert.deepEqual(asShort, [short("-3"), short("2.5"), short("1"), short("3"), short("ㄱ"), short("없음"), short("a"), short("x=3"), short("3:4")]);
});

test("한꺼번에(F2): 덜 쓴 수식·수식 칸에 들어온 한글은 수식 칸에서 빠지지 않고 글로 들어간다(칩에 보인 값이 파일에 들어간다)", () => {
  // 수식 칸으로 바꿔 둔 문제에 'ㄱ'·'sqrt(' 를 넣으면 한 칸 수식 입력은 못 읽어 파일에서 빠진다 — 한꺼번에 넣기는 글로 넣는다
  const updates = applyBulk([formula(""), formula("1/2"), formula("")], ["short", "short", "short"], [
    { idx: 0, value: "ㄱ" },
    { idx: 1, value: "sqrt(" },
    { idx: 2, value: "3" },
  ]);
  assert.deepEqual(updates.map((u) => u.entry), [short("ㄱ"), short("sqrt("), formula("3")]);
  assert.deepEqual(answerFields(updates[0].entry), { answer: "ㄱ", answerMode: "short_answer" });
  assert.deepEqual(answerFields(updates[1].entry), { answer: "sqrt(", answerMode: "short_answer" });
  // 숫자는 사용자가 정한 수식 칸을 따른다(지금처럼)
  assert.deepEqual(answerFields(updates[2].entry), { answer: "3", answerLatex: "3", answerMode: "short_answer" });
});

test("한꺼번에(F2): 이미 정답이 든 문제도 수식으로 덮어쓴다 — 칩·덮어쓰기 안내가 같은 목록을 본다(객관식 안내는 객관식이 들어갈 때만)", () => {
  const current = [mc("3"), short("old"), null];
  const parse = parseBulkAnswers("1/2 sqrt(2) 4", 3);
  const updates = applyBulk(current, ["mc", "short", "mc"], parse.assigned);
  assert.deepEqual(updates.map((u) => u.entry), [formula("1/2"), formula("sqrt(2)"), mc("4")]);
  const overwritten = countOverwritten(current, updates);
  assert.equal(overwritten, 2);
  assert.equal(bulkNote(parse, updates, 3, overwritten, T), "<all 3> <overwrite 2> <mc>");
  // 수식만 들어가면 ①~⑤ 안내를 붙이지 않는다
  const onlyFormula = applyBulk(current, ["mc", "short", "mc"], parseBulkAnswers("1/2 sqrt(2) x^2", 3).assigned);
  assert.equal(bulkNote(parseBulkAnswers("1/2 sqrt(2) x^2", 3), onlyFormula, 3, 2, T), "<all 3> <overwrite 2>");
});

test("한꺼번에(F2): 문제 1개·50문제에서도 같다 — 값이 문제 수보다 많거나 적어도, 번호표·정답표여도", () => {
  assert.deepEqual(applyBulk([], ["mc"], parseBulkAnswers("sqrt(2)", 1).assigned), [{ idx: 0, entry: formula("sqrt(2)") }]);
  assert.deepEqual(applyBulk([], ["mc"], parseBulkAnswers("sqrt(2) 3", 1).assigned), [{ idx: 0, entry: formula("sqrt(2)") }], "넘치는 값은 넣지 않는다");
  const fifty = Array.from({ length: 50 }, (_, i) => (i % 3 === 0 ? `${i + 1}/2` : i % 3 === 1 ? `x^${i + 1}` : String((i % 5) + 1)));
  const parse = parseBulkAnswers(fifty.join(" "), 50);
  assert.equal(parse.assigned.length, 50);
  const updates = applyBulk([], Array.from({ length: 50 }, () => "mc" as const), parse.assigned);
  assert.equal(updates.length, 50);
  assert.equal(updates.filter((u) => u.entry.kind === "formula").length, 34);
  assert.equal(updates.filter((u) => u.entry.kind === "mc").length, 16);
  // 번호표('1번 1/2 2번 ③')·정답표(줄마다 '번호 값')에서도 수식을 읽는다
  assert.deepEqual(
    applyBulk([], ["mc", "mc", "mc"], parseBulkAnswers("1번 1/2 2번 ③ 3번 sqrt(2)", 3).assigned).map((u) => u.entry),
    [formula("1/2"), mc("3"), formula("sqrt(2)")],
  );
  assert.deepEqual(
    applyBulk([], ["short", "short"], parseBulkAnswers("번호 정답\n1 3/4\n2 x^2", 2).assigned).map((u) => u.entry),
    [formula("3/4"), formula("x^2")],
  );
  assert.deepEqual(parseBulkAnswers("1/2 3/4", 5).assigned.map((a) => a.value), ["1/2", "3/4"], "분수를 번호표로 오해하지 않는다");
});

test("한꺼번에 미리보기 칩: '1⑤ 2① 3 12' 모양", () => {
  assert.equal(bulkChip(0, mc("5")), "1⑤");
  assert.equal(bulkChip(1, mc("1")), "2①");
  assert.equal(bulkChip(2, short("12")), "312");
  assert.equal(bulkChip(3, formula("sqrt(2)")), "4sqrt(2)");
});

test("한꺼번에 넣기 설명: 맞을 때·모자랄 때·넘칠 때·번호표·덮어쓰기를 순서대로 알려 준다", () => {
  const note = (input: string, count: number, current: Array<ReturnType<typeof mc> | null> = [], kinds: Array<"mc" | "short" | "formula"> = []) => {
    const parse = parseBulkAnswers(input, count);
    const updates = applyBulk(current, kinds.length ? kinds : Array.from({ length: count }, () => "mc" as const), parse.assigned);
    const overwritten = updates.filter((u) => (current[u.idx]?.text ?? "").trim() !== "").length;
    return bulkNote(parse, updates, count, overwritten, T);
  };
  assert.equal(note("5 1 4 3 4 2 3 2 3 1 1 3", 12), "<all 12> <mc>");
  assert.equal(note("5 1 4", 12), "<fewer 3/12> <mc>");
  assert.equal(note("1 2 3 4 5 1", 4), "<more 4+2> <mc>");
  assert.equal(note("1번 3 3번 5", 4), "<some 2> <labeled> <mc>");
  assert.equal(note("1번 3 9번 5", 4), "<some 1> <skipped 1> <labeled> <mc>");
  assert.equal(note("3 4", 2, [mc("1"), null]), "<all 2> <overwrite 1> <mc>");
  // 주관식·수식만 들어가면 ①~⑤ 안내를 붙이지 않는다
  assert.equal(note("12 7", 2, [], ["short", "short"]), "<all 2>");
  // 읽을 것이 없거나 들어갈 곳이 없으면
  assert.equal(note("", 3), "");
  assert.equal(note("9번 3 8번 4", 3), "<none>");
});

test("보관본이 낡았는가: 보관했고 그때의 정답이 지금과 다를 때만", () => {
  const answers = [mc("3"), null];
  const key = answersKey(answers);
  assert.equal(boxIsStale({ box: { status: "saved" }, boxAnswersKey: key, answers }), false);
  assert.equal(boxIsStale({ box: { status: "saved" }, boxAnswersKey: answersKey([null, null]), answers }), true);
  assert.equal(boxIsStale({ box: { status: "idle" }, boxAnswersKey: null, answers }), false, "보관 전");
  assert.equal(boxIsStale({ box: { status: "saved" }, boxAnswersKey: null, answers }), false, "열쇠를 모르면 낡았다고 말하지 않는다");
  // 종류만 바꾸거나 덜 쓴 수식은 파일을 바꾸지 않으므로 낡은 것이 아니다
  assert.equal(boxIsStale({ box: { status: "saved" }, boxAnswersKey: key, answers: [mc("3"), formula("sqrt(")] }), false);
  assert.equal(boxIsStale({ box: { status: "saved" }, boxAnswersKey: key, answers: [mc("4"), null] }), true);
});

// ------------------------------------------------------------ 한꺼번에 넣기의 [수식 넣기] 패널(12-26 재시험)

/** AnswerBulk 화면이 하는 일을 그대로 흉내 낸다 — 타이핑·붙여넣기(type)·패널로 넣기(insert)·취소(reset)·읽기(read) */
function bulkBox(initial = "") {
  let input = initial;
  let marks: FormulaMark[] = [];
  return {
    get input() {
      return input;
    },
    get marks() {
      return marks;
    },
    /** caret = 편집 직후 커서 자리(textarea 의 selectionStart). 안 주면 화면이 커서를 모르는 것과 같다 */
    type(next: string, caret?: number) {
      marks = shiftMarks(marks, input, next, caret);
      input = next;
    },
    insert(piece: string, start = input.length, end = start) {
      const result = insertFormulaAt(input, start, end, piece);
      if (!result) return null;
      marks = [...shiftMarksByEdit(marks, result.edit), result.mark];
      input = result.text;
      return result;
    },
    reset() {
      input = "";
      marks = [];
    },
    read(count: number, current: Array<AnswerEntry | null> = [], defaults: Array<"mc" | "short" | "formula"> = []) {
      const { parse, forced } = parseBulkWithMarks(input, count, marks);
      return applyBulk(current, defaults.length ? defaults : Array.from({ length: count }, () => "short" as const), parse.assigned, forced).map((u) => u.entry);
    },
  };
}

test("[수식 넣기]: 커서 자리에 넣는다 — 맨 앞·단어 한가운데·맨 끝·줄바꿈 바로 뒤·쉼표 뒤·빈 입력 칸", () => {
  const cases: Array<{ input: string; at: number; text: string; caret: number; why: string }> = [
    { input: "", at: 0, text: "sqrt(2)", caret: 7, why: "빈 입력 칸" },
    { input: "1 2", at: 0, text: "sqrt(2) 1 2", caret: 7, why: "맨 앞 — 뒤 글과 붙으니 공백 하나" },
    { input: "1 2", at: 3, text: "1 2 sqrt(2)", caret: 11, why: "맨 끝 — 앞 글과 붙으니 공백 하나" },
    { input: "1234", at: 2, text: "12 sqrt(2) 34", caret: 10, why: "단어 한가운데 — 앞뒤로 공백" },
    { input: "1\n2", at: 2, text: "1\nsqrt(2) 2", caret: 9, why: "줄바꿈 바로 뒤 — 앞은 이미 떨어져 있다" },
    { input: "1\n2", at: 1, text: "1 sqrt(2)\n2", caret: 9, why: "줄바꿈 바로 앞 — 뒤는 이미 떨어져 있다" },
    { input: "1,2", at: 2, text: "1,sqrt(2) 2", caret: 9, why: "쉼표 뒤 — 쉼표도 정답을 가른다" },
    { input: "1 2", at: 2, text: "1 sqrt(2) 2", caret: 9, why: "공백 뒤" },
  ];
  for (const { input, at, text, caret, why } of cases) {
    const result = insertFormulaAt(input, at, at, "sqrt(2)");
    assert.ok(result, why);
    assert.equal(result.text, text, why);
    assert.equal(result.caret, caret, `${why}: 커서는 넣은 수식 바로 뒤`);
    assert.equal(text.slice(result.mark.start, result.mark.end), "sqrt(2)", `${why}: 넣은 자리`);
    assert.equal(result.mark.end, result.caret);
  }
});

test("[수식 넣기]: 선택 영역은 수식으로 바뀐다 — 일부·전체·단어 일부", () => {
  assert.equal(insertFormulaAt("1 old 3", 2, 5, "x+1")?.text, "1 x+1 3");
  assert.equal(insertFormulaAt("1 2 3", 0, 5, "x")?.text, "x", "전체 선택");
  assert.equal(insertFormulaAt("ab12cd", 2, 4, "x")?.text, "ab x cd", "단어 일부 선택");
  const r = insertFormulaAt("1 old 3", 2, 5, "x+1");
  assert.deepEqual([r?.caret, r?.mark], [5, { start: 2, end: 5, text: "x+1" }]);
});

test("[수식 넣기]: 수식의 공백·줄바꿈·전각 공백은 모두 뺀다(공백이 있으면 정답이 둘로 나뉘므로)", () => {
  assert.equal(insertFormulaAt("", 0, 0, "x + 1")?.text, "x+1");
  assert.equal(insertFormulaAt("", 0, 0, " \t x\n+ 1 ")?.text, "x+1");
  assert.equal(insertFormulaAt("", 0, 0, "x　+1")?.text, "x+1");
  assert.equal(insertFormulaAt("1", 1, 1, "sqrt( 2 )")?.text, "1 sqrt(2)");
  assert.equal(insertFormulaAt("1", 1, 1, ""), null, "빈 수식은 넣지 않는다");
  assert.equal(insertFormulaAt("1", 1, 1, " \n\t"), null, "공백뿐인 수식도");
});

test("[수식 넣기]: 범위를 벗어난·뒤집힌·숫자가 아닌 커서 값도 던지지 않고 안쪽으로 맞춘다", () => {
  assert.equal(insertFormulaAt("12", -5, 999, "x")?.text, "x", "범위를 넘어선 선택은 전체");
  assert.equal(insertFormulaAt("12", Number.NaN, Number.NaN, "x")?.text, "12 x", "알 수 없는 커서는 맨 끝");
  assert.equal(insertFormulaAt("1234", 3, 1, "x")?.text, "123 x 4", "끝이 앞서면 커서 자리에 넣는다");
  assert.equal(insertFormulaAt("12", 1.5 as number, 1.5 as number, "x") !== undefined, true);
});

test("[수식 넣기]: 넣고 나서 5천 자를 넘으면 넣지 않는다 — 딱 5천 자는 들어가고, 선택 영역을 바꾸는 만큼은 줄어든다", () => {
  const room = BULK_MAX_CHARS - 1 - "sqrt(2)".length; // 앞 글 + 공백 하나 + 수식 = 5천 자
  const exact = insertFormulaAt("1".repeat(room), room, room, "sqrt(2)");
  assert.equal(exact?.text.length, BULK_MAX_CHARS, "딱 5천 자는 들어간다");
  assert.equal(insertFormulaAt("1".repeat(room + 1), room + 1, room + 1, "sqrt(2)"), null, "5001자가 되면 넣지 않는다(잘린 수식이 들어가지 않게)");
  const full = "1".repeat(BULK_MAX_CHARS);
  assert.equal(insertFormulaAt(full, full.length, full.length, "x"), null, "꽉 찼으면 못 넣는다");
  assert.equal(insertFormulaAt(full, 10, 17, "sqrt(2)"), null, "7글자를 바꾸면 5002자");
  const swapped = insertFormulaAt(full, 10, 20, "sqrt(2)");
  assert.equal(swapped?.text.length, 4999, "10글자를 바꾸면 4999자 — 선택한 만큼은 빠진다");
  assert.equal(clampBulkInput(swapped!.text).truncated, false, "넣은 글은 clampBulkInput 에 잘리지 않는다");
});

test("[수식 넣기]: 넣을 수식 검사 — 한 칸 수식 입력과 같은 해석, 공백을 빼면 뜻이 달라지는 값('1 2' → 12)은 넣지 않는다", () => {
  assert.deepEqual(checkBulkFormula("x + 1"), { ok: true, piece: "x+1", latex: "x + 1" });
  assert.deepEqual(checkBulkFormula(" sqrt( 2 ) "), { ok: true, piece: "sqrt(2)", latex: "\\sqrt{2}" });
  assert.deepEqual(checkBulkFormula(""), { ok: false, empty: true });
  assert.deepEqual(checkBulkFormula("  \t"), { ok: false, empty: true });
  const half = checkBulkFormula("sqrt(");
  const direct = checkFormula("sqrt(");
  assert.equal(direct.ok, false);
  assert.deepEqual(half, direct.ok ? null : direct, "덜 쓴 수식의 안내는 한 칸 수식 입력과 같은 문장");
  // '1 2' 는 한 칸 수식 입력이 못 읽는다 — 공백을 빼 12 로 바꿔 넣지 않는다
  assert.equal(checkFormula("12").ok, true, "공백을 빼면 읽히는 값이지만");
  assert.equal(checkBulkFormula("1 2").ok, false, "사용자가 본 것과 다르게 넣지 않는다");
  // 한 칸 수식 입력은 읽지만 공백을 빼면 못 읽는 값 — 공백을 빼 넣으면 미리보기와 다른 글이 들어가므로 넣지 않는다(안내 문장은 없음)
  for (const raw of ["x y", "sqrt x", "pi r", "a sqrt(2)", "x y z"]) {
    assert.equal(checkFormula(raw).ok, true, `${raw} 는 한 칸 수식 입력이 읽는다`);
    assert.equal(checkFormula(raw.replace(/\s+/g, "")).ok, false, `${raw} 는 공백을 빼면 못 읽는다`);
    assert.deepEqual(checkBulkFormula(raw), { ok: false, empty: false, message: null }, raw);
  }
  // 공백이 있어도 없어도 같은 수식이면 그대로 넣는다
  for (const raw of ["x + 1", "2 x + 1", "sqrt( 2 )", "1 / 2"]) {
    const stripped = raw.replace(/\s+/g, "");
    assert.equal(checkBulkFormula(raw).ok, true, raw);
    assert.equal((checkBulkFormula(raw) as { piece: string }).piece, stripped);
  }
});

test("[수식 넣기] 쉼표가 든 수식은 넣지 않는다 — 입력 칸에서 쉼표로 갈라져 정답 둘이 되므로(미리보기용 latex 는 준다, 안내는 패널이)", () => {
  // 한 칸 수식 입력(checkFormula)은 쉼표를 받는다 — 그래서 [넣기]가 켜졌고, 넣으면 '(1,2)' 가 '(1' 과 '2)' 둘로 읽혔다(검수 라운드 2)
  for (const raw of ["(1, 2)", "(2, -3)", "x=1, x=2", "(1,2)", "f(x,y)", "1,2", "a ,b", " ( 3 , 4 ) "]) {
    const direct = checkFormula(raw);
    assert.equal(direct.ok, true, `${raw} 는 한 칸 수식 입력이 읽는다`);
    assert.deepEqual(checkBulkFormula(raw), { ok: false, empty: false, message: null, separator: true, latex: (direct as { latex: string }).latex }, raw);
  }
  // 그 까닭: 읽는 규칙은 쉼표에서 가른다(이 라운드에서 읽는 규칙은 바꾸지 않았다)
  assert.deepEqual(parseBulkAnswers("(1,2)", 5).assigned, [{ idx: 0, value: "(1" }, { idx: 1, value: "2)" }]);
  // 구분 글자 전부(BULK_SEPARATOR 에서 공백을 뺀 것) — 한 칸 수식 입력이 받으면 넣지 않고, 받지 않으면 그쪽 안내 그대로
  let blockedByGuard = 0;
  for (const ch of [",", "，", "、", ";", "；"]) {
    const raw = `a${ch}b`;
    const direct = checkFormula(raw);
    const result = checkBulkFormula(raw);
    assert.equal(result.ok, false, raw);
    if (direct.ok) {
      assert.equal((result as { separator?: true }).separator, true, `${raw}: 넣지 않는다`);
      blockedByGuard++;
    } else {
      assert.deepEqual(result, { ok: false, empty: false, message: direct.empty ? null : direct.message }, `${raw}: 한 칸 수식 입력의 안내 그대로`);
    }
    // 어느 쪽이든 그 글자는 실제로 입력 칸에서 정답을 가른다
    assert.equal(parseBulkAnswers(raw, 3).assigned.length, 2, `${raw} 는 입력 칸에서 둘로 읽힌다`);
  }
  assert.ok(blockedByGuard >= 1, "쉼표(,)는 한 칸 수식 입력이 받으므로 이 가드가 막는다");
  // 쉼표가 없는 수식은 그대로 넣는다(공백이 든 것도)
  for (const raw of ["x = 1", "(1+2)/3", "sqrt( 2 )", "3.5", "-3", "x^2 - 5x + 6"]) {
    assert.equal(checkBulkFormula(raw).ok, true, raw);
  }
});

test("[수식 넣기]: 넣은 자리를 따라 옮긴다 — 앞·뒤 글이 바뀌어도 그대로, 고치면 그 조각만 버린다", () => {
  const base = "1 sqrt(2) 3";
  const mark: FormulaMark = { start: 2, end: 9, text: "sqrt(2)" };
  const check = (next: string, expected: FormulaMark[]) => assert.deepEqual(shiftMarks([mark], base, next), expected, `${JSON.stringify(base)} → ${JSON.stringify(next)}`);
  check("91 sqrt(2) 3", [{ ...mark, start: 3, end: 10 }]); // 앞에 한 글자
  check(" sqrt(2) 3", [{ ...mark, start: 1, end: 8 }]); // 앞 글자를 지움
  check("1 sqrt(2) 35", [mark]); // 뒤에 한 글자
  check("1 sqrt(2)", [mark]); // 뒤를 지움
  check("1 sqrt(2) 3\n4 5", [mark]); // 줄을 이어 씀
  check(base, [mark]); // 그대로
  check("1 sqr9t(2) 3", []); // 안에서 고침
  check("1 sqrt(2 3", []); // ')' 를 지움
  check("1  3", []); // 통째로 지움
  check("7 8 9", []); // 전부 바꿈
  // 두 조각 — 첫 조각 앞에서 바꾸면 둘 다 옮기고, 첫 조각만 고치면 둘째만 남는다
  const two: FormulaMark[] = [mark, { start: 12, end: 15, text: "x+1" }];
  const twoBase = "1 sqrt(2) 3 x+1";
  assert.deepEqual(shiftMarks(two, twoBase, "12 sqrt(2) 3 x+1").map((m) => [m.start, m.end]), [[3, 10], [13, 16]]);
  assert.deepEqual(shiftMarks(two, twoBase, "1 sqrt(3) 3 x+1").map((m) => m.text), ["x+1"]);
  // diffEdit 는 바뀐 가운데만 돌려준다
  assert.deepEqual(diffEdit("abc", "abXc"), { start: 2, oldEnd: 2, newEnd: 3 });
  assert.deepEqual(diffEdit("abc", "ac"), { start: 1, oldEnd: 2, newEnd: 1 });
  assert.deepEqual(diffEdit("abc", "abc"), { start: 3, oldEnd: 3, newEnd: 3 });
  assert.deepEqual(diffEdit("aaa", "aaaa"), { start: 3, oldEnd: 3, newEnd: 4 });
  // 넣는 순간의 바꿈(insertFormulaAt 의 edit)은 앞의 조각을 잃지 않는다 — 같은 글이 이어져도
  const box = bulkBox();
  box.insert("x+1");
  box.insert("x+1");
  box.insert("x+1", 0);
  assert.equal(box.input, "x+1 x+1 x+1");
  assert.deepEqual(box.marks.map((m) => m.start).sort((a, b) => a - b), [0, 4, 8], "같은 글을 세 번 넣어도 셋 다 자리를 지킨다");
});

test("[수식 넣기]: 패널로 넣은 값은 수식 꼴 판정과 상관없이 수식이다 — 2x+1·x+1·-3·3·x≤3, 객관식 문제여도", () => {
  for (const value of ["2x+1", "x+1", "-3", "3", "x", "x≤3", "x_1", "y=2x+1"]) {
    assert.equal(looksLikeFormula(value), false, `${value} 는 평소엔 글자(이 시험의 전제)`);
    assert.equal(checkFormula(value).ok, true, `${value} 는 한 칸 수식 입력이 읽는다`);
    const box = bulkBox("5 ");
    box.insert(value);
    const [first, second] = box.read(2, [], ["mc", "mc"]);
    assert.deepEqual(first, mc("5"), "손으로 친 5 는 객관식 그대로");
    assert.deepEqual(second, formula(value), `${value} → 수식`);
    assert.equal(answerFields(second)?.answerLatex, (checkFormula(value) as { latex: string }).latex, `${value} 의 한글 수식 변환`);
    assert.equal(answerFields(second)?.answerMode, "short_answer");
  }
});

test("[수식 넣기]: 자리 기준이다 — 같은 글을 손으로 따로 친 조각은 수식이 되지 않고, 넣은 조각을 고치면 평소 규칙으로 돌아간다", () => {
  const box = bulkBox("3 3 ");
  box.insert("3");
  assert.equal(box.input, "3 3 3");
  assert.deepEqual(box.read(3, [], ["mc", "mc", "mc"]), [mc("3"), mc("3"), formula("3")], "셋째만 수식 — 같은 글이라고 객관식 ③ 이 수식으로 바뀌지 않는다");
  // 손으로 같은 글을 다시 친 조각도 마찬가지
  box.type("3 3 3 2x+1");
  assert.deepEqual(box.read(4, [], ["mc", "mc", "mc", "mc"]), [mc("3"), mc("3"), formula("3"), short("2x+1")], "손으로 친 2x+1 은 평소 규칙(글자)");
  // 넣은 조각을 고치면 그 조각만 평소 규칙 — '3' 을 '35' 로
  box.type("3 3 35 2x+1");
  assert.deepEqual(box.read(4, [], ["mc", "mc", "mc", "mc"]), [mc("3"), mc("3"), short("35"), short("2x+1")]);
  // 바로 옆에 글자를 붙이면 더는 한 조각이 아니라 평소 규칙 — 그 글자를 지우면 되돌아온다
  const next = bulkBox("1");
  next.insert("2x+1");
  assert.equal(next.input, "1 2x+1");
  next.type("1 2x+15");
  assert.deepEqual(next.read(2), [short("1"), short("2x+15")]);
  next.type("1 2x+1");
  assert.deepEqual(next.read(2), [short("1"), formula("2x+1")], "붙인 글자를 지우면 다시 한 조각");
});

test("[수식 넣기]: 처음부터 끝까지 — 가운데 커서에 넣기·앞뒤를 고쳐도 유지·넣은 수식을 고치면 평소 규칙·취소하면 기억을 비움", () => {
  const box = bulkBox();
  box.type("5 1 4 3");
  const result = box.insert("x + 1", "5 1".length);
  assert.equal(box.input, "5 1 x+1 4 3");
  assert.equal(result?.caret, "5 1 x+1".length, "커서는 넣은 수식 바로 뒤");
  const mcs = ["mc", "mc", "mc", "mc", "mc", "mc"] as Array<"mc">;
  assert.deepEqual(box.read(5, [], mcs.slice(0, 5)), [mc("5"), mc("1"), formula("x+1"), mc("4"), mc("3")]);
  // 앞뒤를 고쳐도 넣은 수식은 그대로(입력 이벤트 하나는 한 군데만 바꾼다 — 뒤에 덧붙이고, 앞을 고치고)
  box.type("5 1 x+1 4 3 2");
  box.type("55 1 x+1 4 3 2");
  assert.deepEqual(box.read(6, [], mcs), [short("55"), mc("1"), formula("x+1"), mc("4"), mc("3"), mc("2")]);
  // 넣은 수식을 고치면 그 조각만 평소 규칙(객관식 문제에서 글자)
  box.type("55 1 x+12 4 3 2");
  assert.deepEqual(box.read(6, [], mcs)[2], short("x+12"));
  // 취소 — 기억을 비운다. 같은 글을 다시 쳐도 평소 규칙(글자)
  box.reset();
  assert.deepEqual(box.marks, []);
  box.type("x+1");
  assert.deepEqual(box.read(1), [short("x+1")]);
  // 수식 문제 칸이면 평소 규칙대로 수식(사용자가 정한 종류)
  assert.deepEqual(box.read(1, [], ["formula"]), [formula("x+1")]);
});

test("[수식 넣기]: 번호표·정답표·원숫자 곁에서도 넣은 조각이 그 문제 칸의 수식으로 읽힌다", () => {
  const labeled = bulkBox("1번 ③ 2번 ");
  labeled.insert("2x+1");
  assert.equal(labeled.input, "1번 ③ 2번 2x+1");
  assert.deepEqual(labeled.read(3, [], ["mc", "short", "mc"]), [mc("3"), formula("2x+1")], "번호표 — 2번 칸이 수식");
  const table = bulkBox("번호 정답\n1 ");
  table.insert("2x+1");
  table.type(`${table.input}\n2 4`);
  assert.deepEqual(table.read(2), [formula("2x+1"), short("4")], "정답표 — 1번 칸이 수식");
  const circled = bulkBox("① ");
  circled.insert("2x+1");
  circled.type(`${circled.input} ②`);
  assert.deepEqual(circled.read(3, [], ["mc", "mc", "mc"]), [mc("1"), formula("2x+1"), mc("2")], "원숫자 사이");
  // 원숫자·글자가 바로 앞에 붙으면 더는 한 조각이 아니다 — 평소 규칙으로 읽고, 보이지 않는 표시 글자가 값에 섞이지 않는다
  const attached = bulkBox("5 ");
  attached.insert("2x+1");
  attached.type("5 ③2x+1");
  assert.deepEqual(attached.read(3, [], ["mc", "mc", "mc"]), [mc("5"), mc("3"), short("2x+1")], "③ 바로 뒤에 붙임");
  attached.type("5 a2x+1");
  const glued = attached.read(2);
  assert.deepEqual(glued, [short("5"), short("a2x+1")], "글자가 앞에 붙은 값");
  assert.equal(glued[1]?.text, "a2x+1", "값은 보이는 글 그대로 — 조각 표시용 글자가 섞이지 않는다");
  // 넣은 수식이 문제 수를 넘으면 들어가지 않는다(읽은 값은 건너뜀)
  const over = bulkBox("1 2 ");
  over.insert("x+1");
  assert.deepEqual(over.read(2), [short("1"), short("2")], "셋째 값은 문제 수를 넘어 건너뛴다");
});

test("[수식 넣기]: 넣은 조각이 없으면 parseBulkAnswers 와 똑같이 읽고, 깨진 기록은 믿지 않는다(사설 영역 글자도 그냥 글자)", () => {
  const inputs = ["", "5 1 4 3", "1번 ③ 2번 ①", "번호 정답\n1 3\n2 4", "① ② ③", "1 2\n3 4", "sqrt(2) 1/2 x^2", "ㄱ ㄴ 없음", "1,2;3"];
  for (const input of inputs) {
    const plain = parseBulkAnswers(input, 5);
    assert.deepEqual(parseBulkWithMarks(input, 5, []), { parse: plain, forced: new Set() }, JSON.stringify(input));
  }
  const bad: FormulaMark[] = [
    { start: -1, end: 3, text: "x" },
    { start: 5, end: 99, text: "x" },
    { start: 2, end: 2, text: "" },
    { start: 0, end: 1, text: "zz" },
  ];
  assert.deepEqual(parseBulkWithMarks("1 2 3", 3, bad), { parse: parseBulkAnswers("1 2 3", 3), forced: new Set() });
  // 겹치는 기록이 둘이면 앞의 것만
  const dup = parseBulkWithMarks("x+1 x+1", 2, [{ start: 0, end: 3, text: "x+1" }, { start: 0, end: 3, text: "x+1" }]);
  assert.deepEqual([...dup.forced], [0]);
  assert.deepEqual(dup.parse.assigned.map((a) => a.value), ["x+1", "x+1"]);
  // 사설 영역(U+E000~) 글자도 그냥 글자다 — 조각 표시로 쓰지 않으니 읽기에 아무 영향이 없다
  const pua = bulkBox(`${String.fromCharCode(0xe000)} `);
  pua.insert("2x+1");
  const read = parseBulkWithMarks(pua.input, 2, pua.marks);
  assert.deepEqual([...read.forced], [1], "조각은 둘째 칸");
  assert.deepEqual(read.parse, parseBulkAnswers(pua.input, 2));
});

test("[수식 넣기]: applyBulk 의 forced — 수식으로 넣고 이미 정답이 있으면 덮어쓰기로 센다, 읽히지 않는 값은 글로 남는다", () => {
  assert.deepEqual(applyBulk([], ["mc"], [{ idx: 0, value: "3" }], new Set([0])), [{ idx: 0, entry: formula("3") }]);
  assert.deepEqual(applyBulk([], ["mc"], [{ idx: 0, value: "3" }], new Set()), [{ idx: 0, entry: mc("3") }]);
  assert.deepEqual(applyBulk([], ["mc"], [{ idx: 0, value: "3" }]), [{ idx: 0, entry: mc("3") }], "forced 를 안 주면 지금 규칙 그대로");
  // 해석 못 하는 값이 forced 로 와도 칩에 보인 값이 파일에서 빠지지 않게 글로
  assert.deepEqual(applyBulk([], ["short"], [{ idx: 0, value: "sqrt(" }], new Set([0])), [{ idx: 0, entry: short("sqrt(") }]);
  // 같은 글이어도 객관식 ③ → 수식 3 이면 파일에 들어가는 정답이 달라지므로 덮어쓰기
  const current = [mc("3"), null];
  const updates = applyBulk(current, ["mc", "mc"], [{ idx: 0, value: "3" }, { idx: 1, value: "x+1" }], new Set([0, 1]));
  assert.deepEqual(updates.map((u) => u.entry), [formula("3"), formula("x+1")]);
  assert.equal(countOverwritten(current, updates), 1);
  // 읽은 순서(번호표)와 상관없이 문제 칸 기준 — 둘째 칸만 forced
  assert.deepEqual(
    applyBulk([], ["mc", "mc"], [{ idx: 0, value: "3" }, { idx: 1, value: "3" }], new Set([1])).map((u) => u.entry),
    [mc("3"), formula("3")],
  );
});

// ------------------------------------------------------------ 수정 라운드 1(12-26 검수): 읽기 방식은 보이는 글 그대로, 같은 글 되풀이는 커서로

/** 시드가 같으면 같은 수열 — 무작위 시험이 실패해도 같은 입력을 다시 만들 수 있게 */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HAND_TOKENS = ["1", "2", "3", "4", "5", "10", "③", "①", "1번", "2번", "3.", "4)", "5:", "ㄱ", "ㄱㄴ", "없음", "sqrt(2)", "1/2", "x^2", "2x+1", "번호", "정답", "１２", "㈜", "3", "x", "-3", "1.5"];
/** 숫자가 있는 조각·없는 조각·숫자뿐인 조각을 섞는다(머리줄 판정은 '숫자가 있는가'를 본다) */
const PIECE_BASES = ["1/2", "2x", "3", "x^2", "sqrt(2)", "-3", "2x+1", "1", "2", "pi", "sqrt(x)", "x/y", "a+b"];
const SEPARATORS = [" ", " ", "\n", ", ", "\t", String.fromCharCode(0x3000), "\r\n", "  ", "\n\n", "，", "; "];

interface RandomBox {
  input: string;
  marks: FormulaMark[];
  tokens: string[];
  isPiece: boolean[];
  count: number;
}

/** 손으로 친 칸과 패널로 넣은 조각이 섞인 입력 칸 — unique 이면 조각마다 글이 달라 다른 칸의 글과 겹치지 않는다 */
function randomBox(rand: () => number, unique: boolean): RandomBox {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
  const n = 1 + Math.floor(rand() * 9);
  const tokens: string[] = [];
  const isPiece: boolean[] = [];
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (rand() < 0.4) {
      tokens.push(unique ? pick(PIECE_BASES) + String.fromCharCode(97 + k++) : pick(PIECE_BASES));
      isPiece.push(true);
    } else {
      tokens.push(pick(HAND_TOKENS));
      isPiece.push(false);
    }
  }
  let input = rand() < 0.15 ? pick(SEPARATORS) : "";
  const marks: FormulaMark[] = [];
  tokens.forEach((token, i) => {
    if (i > 0) input += pick(SEPARATORS);
    if (isPiece[i]) marks.push({ start: input.length, end: input.length + token.length, text: token });
    input += token;
  });
  if (rand() < 0.15) input += pick(SEPARATORS);
  return { input, marks, tokens, isPiece, count: 1 + Math.floor(rand() * 8) };
}

/** 조각이 있어도 입력 칸을 읽는 방식은 보이는 글 그대로와 같고, 조각이 바꾸는 건 forced 뿐이다 */
function assertReadsAsVisible(input: string, marks: readonly FormulaMark[], count: number, label: string) {
  const plain = parseBulkAnswers(input, count);
  const read = parseBulkWithMarks(input, count, marks);
  assert.deepEqual(read.parse, plain, `${label}: 읽는 방식(배치·문제 칸 배정·건너뜀)이 보이는 글 그대로와 같다 — ${JSON.stringify(input)}`);
  const pieceTexts = new Set(marks.map((m) => m.text));
  const candidates = new Set(plain.assigned.filter((a) => pieceTexts.has(a.value)).map((a) => a.idx));
  for (const idx of read.forced) assert.ok(candidates.has(idx), `${label}: 조각과 다른 글이 forced 가 됐다(${idx}) — ${JSON.stringify(input)}`);
  assert.ok(read.forced.size <= marks.length, `${label}: 조각 수보다 많이 forced — ${JSON.stringify(input)}`);
  return { plain, read, candidates };
}

test("[수식 넣기] 1: 패널 조각 때문에 첫 줄이 표 머리줄로 오판돼 사라지지 않는다 — 손으로 친 것과 같은 개수가 들어간다", () => {
  // 재현 ①: 패널로 1/2, 3/4 를 넣고 번호 두 칸 줄을 이어 침 — 조각이 숫자 없는 글자로 바뀌어 읽히면 첫 줄이 '번호 정답' 머리줄로 버려졌다
  const a = bulkBox();
  a.insert("1/2");
  a.insert("3/4");
  assert.equal(a.input, "1/2 3/4");
  a.type(`${a.input}\n1 5\n2 4`);
  assert.equal(parseBulkAnswers(a.input, 9).assigned.length, 6, "손으로 친 것: 6개");
  const readA = parseBulkWithMarks(a.input, 9, a.marks);
  assert.equal(readA.parse.assigned.length, 6, "패널로 넣어도 6개");
  assert.deepEqual([...readA.forced], [0, 1], "조각 둘만 수식");
  assert.deepEqual(a.read(6), [formula("1/2"), formula("3/4"), short("1"), short("5"), short("2"), short("4")]);

  // 재현 ②: 조각 셋 + 가로 번호줄처럼 보이는 두 줄 — 9개가 3개로 줄던 것
  const b = bulkBox();
  for (const piece of ["2x", "3x", "4x"]) b.insert(piece);
  b.type(`${b.input}\n1 2 3\n4 5 6`);
  assert.equal(parseBulkAnswers(b.input, 9).assigned.length, 9, "손으로 친 것: 9개");
  assert.equal(parseBulkWithMarks(b.input, 9, b.marks).parse.assigned.length, 9, "패널로 넣어도 9개");
  assert.deepEqual(b.read(9), [formula("2x"), formula("3x"), formula("4x"), short("1"), short("2"), short("3"), short("4"), short("5"), short("6")]);

  // 숫자가 하나도 없는 조각이 첫 줄에 있어도 — 보이는 글 그대로 읽으면 머리줄이니 똑같이 머리줄(조각은 값이 아니라 forced 도 아님)
  const c = bulkBox();
  c.insert("pi");
  c.insert("sqrt(x)");
  c.type(`${c.input}\n1 5\n2 4`);
  const readC = parseBulkWithMarks(c.input, 9, c.marks);
  assert.deepEqual(readC.parse, parseBulkAnswers(c.input, 9), "보이는 글 그대로와 같다");
  assert.equal(readC.forced.size, 0, "머리줄로 읽혀 값이 아니면 forced 도 아니다");
});

test("[수식 넣기] 1: 불변식 — 무작위 입력 칸(손으로 친 칸과 조각 섞기)에서 조각이 있어도 읽는 방식은 보이는 글 그대로와 같다", () => {
  const rand = prng(20261226);
  let sequenceHits = 0;
  let forcedHits = 0;
  for (let i = 0; i < 600; i++) {
    const box = randomBox(rand, false);
    const { plain, read } = assertReadsAsVisible(box.input, box.marks, box.count, `#${i}`);
    if (read.forced.size > 0) forcedHits++;
    // 차례 읽기로 읽힌 글은 정답을 가를 수 있다 — i 번째 칸이 조각이면 그 문제 칸이 forced, 같은 글을 손으로 친 칸은 아니다
    if (plain.mode === "sequence" && plain.total === box.tokens.length) {
      sequenceHits++;
      const expected = box.tokens.map((_, k) => k).filter((k) => box.isPiece[k] && k < box.count);
      assert.deepEqual([...read.forced].sort((x, y) => x - y), expected, `#${i} 차례 읽기: 조각 자리만 forced — ${JSON.stringify(box.input)}`);
    }
  }
  assert.ok(sequenceHits >= 100, `차례 읽기 사례가 충분히 나온다(${sequenceHits})`);
  assert.ok(forcedHits >= 100, `forced 가 있는 사례가 충분히 나온다(${forcedHits})`);
});

test("[수식 넣기] 1: 불변식 — 조각 글이 입력 칸에서 유일하면 그 글이 들어간 문제 칸이 정확히 forced", () => {
  const rand = prng(1226);
  let tableHits = 0;
  for (let i = 0; i < 600; i++) {
    const box = randomBox(rand, true);
    const { plain, read, candidates } = assertReadsAsVisible(box.input, box.marks, box.count, `#${i}`);
    assert.deepEqual([...read.forced].sort((x, y) => x - y), [...candidates].sort((x, y) => x - y), `#${i} 조각 글이 읽힌 칸은 모두 forced — ${JSON.stringify(box.input)}`);
    if (plain.mode !== "sequence") tableHits++;
  }
  assert.ok(tableHits >= 30, `번호표·정답표로 읽힌 사례도 나온다(${tableHits})`);
});

test("[수식 넣기] 1: 불변식 — 번호표·정답표·머리줄·원숫자 모양의 틀마다 조각을 넣어 보이는 글 그대로 읽는다", () => {
  const templates = [
    "{} {}\n1 5\n2 4",
    "{} {} {}\n1 2 3\n4 5 6",
    "번호 정답\n1 {}\n2 {}\n3 {}",
    "1 2 3\n{} {} {}",
    "1 {}\n2 {}",
    "1번 {} 2번 {}",
    "1. {} 2. {}",
    "{} {}\n{} {}\n{} {}",
    "{}\n1 2\n3 4",
    "정답\n{}\n{}",
    "① {} ③ {}",
    "{}, {}; {}",
    "{} {} {}\n{} {} {}",
    "번호 정답\n{} {}\n2 4\n3 5",
    "\n{} {}\n1 5\n2 4\n",
  ];
  let forcedHits = 0;
  let exactHits = 0;
  for (const template of templates) {
    const literal = new Set(normalizeBulkInput(template.replace(/\{\}/g, " ")).split(/[\s,，、;；]+/).filter(Boolean));
    for (let shift = 0; shift < PIECE_BASES.length; shift++) {
      let j = 0;
      let input = "";
      const marks: FormulaMark[] = [];
      for (const part of template.split(/(\{\})/)) {
        if (part === "{}") {
          const text = PIECE_BASES[(shift + j++) % PIECE_BASES.length];
          marks.push({ start: input.length, end: input.length + text.length, text });
          input += text;
        } else {
          input += part;
        }
      }
      const { read, candidates } = assertReadsAsVisible(input, marks, 6, `${JSON.stringify(template)} / ${shift}`);
      if (read.forced.size > 0) forcedHits++;
      // 조각 글이 틀에 손으로 적힌 칸(1·5·번호 …)과 겹치지 않으면 조각이 읽힌 문제 칸이 정확히 forced
      if (!marks.some((m) => literal.has(m.text))) {
        exactHits++;
        assert.deepEqual([...read.forced].sort((x, y) => x - y), [...candidates].sort((x, y) => x - y), `${JSON.stringify(template)} / ${shift}: 조각이 읽힌 칸 = forced — ${JSON.stringify(input)}`);
      }
    }
  }
  assert.ok(forcedHits >= 100, `조각이 forced 로 읽힌 사례가 충분하다(${forcedHits})`);
  assert.ok(exactHits >= 100, `정확히 대조한 사례가 충분하다(${exactHits})`);
});

test("[수식 넣기] 1: 원숫자·전각·㈜ 처럼 정규화로 글자 수가 달라지는 글 뒤에서도 조각이 제 칸을 찾는다", () => {
  const box = bulkBox("① ㈜ １２ ③ ");
  box.insert("2x+1");
  box.insert("x^2");
  assert.equal(box.input, "① ㈜ １２ ③ 2x+1 x^2");
  const read = parseBulkWithMarks(box.input, 8, box.marks);
  assert.deepEqual(read.parse.assigned.map((a) => a.value), ["1", "(주)", "12", "3", "2x+1", "x^2"], "읽은 값(정규화한 글)");
  assert.deepEqual([...read.forced].sort((x, y) => x - y), [4, 5], "정규화로 앞 글이 길어져도 조각의 칸을 정확히 찾는다");
  // 조각이 앞에 있고 정규화되는 글이 뒤에 있어도
  const front = bulkBox();
  front.insert("2x+1");
  front.type(`${front.input} ① ㈜ １２`);
  assert.deepEqual([...parseBulkWithMarks(front.input, 8, front.marks).forced], [0]);
  // 조각 사이에 정규화되는 글이 끼어 있어도(앞 조각의 끝 자리 계산이 다음 조각까지 이어진다)
  const between = bulkBox();
  between.insert("2x+1");
  between.type(`${between.input} ② ㈜ ３`);
  between.insert("x^2");
  assert.equal(between.input, "2x+1 ② ㈜ ３ x^2");
  assert.deepEqual([...parseBulkWithMarks(between.input, 8, between.marks).forced].sort((x, y) => x - y), [0, 4]);
  assert.deepEqual(between.read(5, [], ["mc", "mc", "mc", "mc", "mc"]), [formula("2x+1"), mc("2"), short("(주)"), mc("3"), formula("x^2")]);
  // 조각 글 자체가 정규화로 바뀌어도(전각 ｘ+１ → x+1) 제 칸을 찾는다 — 읽은 값은 정규화한 글
  const wide = parseBulkWithMarks("ｘ+１ 3", 2, [{ start: 0, end: 3, text: "ｘ+１" }]);
  assert.deepEqual(wide.parse.assigned, [{ idx: 0, value: "x+1" }, { idx: 1, value: "3" }]);
  assert.deepEqual([...wide.forced], [0]);
  // 조각 바로 뒤에 원숫자·글자가 붙으면(앞이 붙은 것과 마찬가지로) 더는 한 조각이 아니다 — 평소 규칙
  const tail = bulkBox();
  tail.insert("2x+1");
  tail.type("2x+1③");
  assert.deepEqual(tail.read(2, [], ["mc", "mc"]), [short("2x+1"), mc("3")], "뒤에 ③ 을 붙임");
  tail.type("2x+1a");
  assert.deepEqual(tail.read(1), [short("2x+1a")], "뒤에 글자를 붙임");
});

test("[수식 넣기] 4: 편집 직후 커서로 바뀐 자리를 안다 — 타이핑·붙여넣기·지우기·선택 바꾸기, 맞지 않는 커서는 쓰지 않는다", () => {
  assert.deepEqual(editAtCaret("abc", "abXc", 3), { start: 2, oldEnd: 2, newEnd: 3 }, "가운데 입력");
  assert.deepEqual(editAtCaret("abcd", "aXd", 2), { start: 1, oldEnd: 3, newEnd: 2 }, "선택('bc')을 바꿔 입력");
  assert.deepEqual(editAtCaret("3 3", "3", 0), { start: 0, oldEnd: 2, newEnd: 0 }, "앞의 '3 ' 를 지움 — 커서는 맨 앞");
  assert.deepEqual(editAtCaret("3 ", "3 3 ", 2), { start: 0, oldEnd: 0, newEnd: 2 }, "맨 앞에 '3 ' 를 붙임 — 같은 글이 이어져도 맨 앞");
  assert.deepEqual(editAtCaret("abc", "abc", 3), { start: 3, oldEnd: 3, newEnd: 3 }, "바뀐 것 없음");
  for (const [prev, next, caret] of [
    ["abc", "axc", 0], // 커서 뒤가 그대로가 아님
    ["abc", "abcd", 0], // 커서 앞쪽으로 계산한 옛 끝이 음수
    ["abc", "abXc", 99],
    ["abc", "abXc", -1],
    ["abc", "abXc", 1.5],
    ["abc", "abXc", Number.NaN],
  ] as Array<[string, string, number]>) {
    assert.equal(editAtCaret(prev, next, caret), null, `${prev} → ${next} @${caret}`);
  }
  // shiftMarks 는 커서가 맞지 않으면 diffEdit 로 돌아간다(던지지 않고 같은 결과)
  const marks: FormulaMark[] = [{ start: 2, end: 5, text: "x+1" }];
  assert.deepEqual(shiftMarks(marks, "1 x+1 2", "91 x+1 2", 99), shiftMarks(marks, "1 x+1 2", "91 x+1 2"));
  assert.deepEqual(shiftMarks(marks, "1 x+1 2", "91 x+1 2", 1), [{ start: 3, end: 6, text: "x+1" }]);
});

test("[수식 넣기] 4: 같은 글이 되풀이돼도 편집한 자리를 따라 넣은 조각이 옮겨 간다(커서 기준)", () => {
  // 재현 a: '3 3'(뒤의 3 이 패널로 넣은 것)에서 앞의 '3 ' 를 지우면 남은 3 이 넣은 수식이다 — 앞에서부터 맞추면 표시가 사라져 객관식 ③ 이 됐다
  const a = bulkBox("3 ");
  a.insert("3");
  assert.equal(a.input, "3 3");
  assert.deepEqual(a.read(2, [], ["mc", "mc"]), [mc("3"), formula("3")], "처음엔 둘째만 수식");
  a.type("3", 0);
  assert.deepEqual(a.marks, [{ start: 0, end: 1, text: "3" }]);
  assert.deepEqual(a.read(1, [], ["mc"]), [formula("3")], "남은 3 은 패널로 넣은 수식 그대로");

  // 재현 b: '3 '(패널 3) 맨 앞에 '3 ' 를 붙여 넣으면 표시는 원래 3 을 따라 뒤로 간다 — 앞에서부터 맞추면 새로 붙인 3 으로 옮겨 갔다
  const b = bulkBox();
  b.insert("3");
  b.type("3 ", 2);
  b.type("3 3 ", 2);
  assert.deepEqual(b.marks, [{ start: 2, end: 3, text: "3" }]);
  assert.deepEqual(b.read(2, [], ["mc", "mc"]), [mc("3"), formula("3")], "새로 붙인 앞의 3 은 객관식 그대로");

  // 여러 번 되풀이되는 글 — 셋 중 가운데를 지워도 나머지 둘이 제 자리를 지킨다
  const c = bulkBox();
  c.insert("x+1");
  c.insert("x+1");
  c.insert("x+1");
  assert.equal(c.input, "x+1 x+1 x+1");
  c.type("x+1 x+1", 3); // 가운데 ' x+1' 을 지움(커서는 첫 x+1 바로 뒤)
  assert.deepEqual(c.marks.map((m) => [m.start, m.end]), [[0, 3], [4, 7]]);
  assert.deepEqual(c.read(2, [], ["short", "short"]), [formula("x+1"), formula("x+1")]);
  // 같은 글을 손으로 맨 앞에 붙여 넣으면(커서는 붙여넣은 글 바로 뒤) 앞의 것은 글자, 넣은 둘만 수식
  c.type("x+1 x+1 x+1", 4);
  assert.deepEqual(c.marks.map((m) => [m.start, m.end]), [[4, 7], [8, 11]]);
  assert.deepEqual(c.read(3, [], ["short", "short", "short"]), [short("x+1"), formula("x+1"), formula("x+1")]);
});

test("[수식 넣기] 4: 무작위 편집 — 커서로 옮긴 조각은 항상 제 글에 붙어 있고, 실제 편집 자리 기준의 결과를 잃지 않는다", () => {
  const rand = prng(88);
  const alphabet = ["3", " ", "x", "+", "1", "\n", ",", "2x", "3 ", " 3"];
  let checked = 0;
  for (let i = 0; i < 800; i++) {
    const box = randomBox(rand, false);
    const prev = box.input;
    const s = Math.floor(rand() * (prev.length + 1));
    const e = Math.min(prev.length, s + Math.floor(rand() * 4));
    let inserted = "";
    for (let k = Math.floor(rand() * 4); k > 0; k--) inserted += alphabet[Math.floor(rand() * alphabet.length)];
    const next = prev.slice(0, s) + inserted + prev.slice(e);
    const caret = s + inserted.length;
    const moved = shiftMarks(box.marks, prev, next, caret);
    // 옮긴 조각은 새 글에서 같은 글을 가리킨다
    for (const m of moved) assert.equal(next.slice(m.start, m.end), m.text, `#${i} ${JSON.stringify(prev)} → ${JSON.stringify(next)}`);
    // 실제로 바뀐 자리 밖에 있던 조각은 하나도 잃지 않는다
    const truth = shiftMarksByEdit(box.marks, { start: s, oldEnd: e, newEnd: caret });
    for (const m of truth) assert.ok(moved.some((x) => x.start === m.start && x.end === m.end && x.text === m.text), `#${i} 잃은 조각 ${JSON.stringify(m)}`);
    checked += box.marks.length;
  }
  assert.ok(checked >= 500, `조각이 충분히 있었다(${checked})`);
});
