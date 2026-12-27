// 결과 화면의 정답 입력(§4, 2026-12-26) — 순수 함수만 둔다(브라우저·Node 어디서든 시험할 수 있게).
//
// 정답은 문제마다 세 가지 중 하나다(앱 정답 입력과 같다 — models.py·region_panel.py·answer_formula_dialog.py).
//   객관식(mc)    answer = 보기 번호(1~5), answerMode = multiple_choice. 한글 파일에는 ①~⑤ 로 적힌다(formatAnswerForDisplay).
//   주관식(short) answer = 적은 글, answerMode = short_answer.
//   수식(formula) 짧은 표기(sqrt(2), 1/2, x^2) → parseFormula: answer = 정리한 입력(source), answerLatex = 변환 결과, answerMode = short_answer.
// 조립기(AssembleItem.answers)에 넣는 모양으로 바꾸는 것까지가 이 파일이다. 한글 파일 속 미주 모양은 lib/hwpx 가 만든다(앱과 같음 —
// answers.app-output.json 이 앱이 만든 파일과 한 건씩 대조한다).
//
// 한꺼번에 넣기(parseBulkAnswers): 공백·줄바꿈·쉼표로 나눠 1번 문제부터 차례로. 정답표를 복사해 붙여도 되게 '번호 값' 쌍·두 줄 표도 읽는다.
// 읽은 결과는 화면이 '1⑤ 2① …'로 먼저 보여 주고, 사용자가 [N문제에 넣기]를 눌러야 들어간다.

import { FORMULA_MAX_LENGTH, FormulaInternalError, FormulaSyntaxError, parseFormula } from "../answer-formula.ts";
import { isMultipleChoiceProblem } from "../hwpx/layout.ts";
import type { Problem } from "../hwpx/types.ts";
import type { AnswerMode } from "./types.ts";

export type AnswerKind = "mc" | "short" | "formula";

export interface AnswerEntry {
  kind: AnswerKind;
  /** 사용자가 적은 글(객관식은 '1'~'5'). 빈 글 = 정답 없음 */
  text: string;
}

/** 문서 순서(문제 번호 − 1)에 맞춘 목록. null = 건드리지 않음 */
export type AnswerList = ReadonlyArray<AnswerEntry | null>;

/** 조립기에 넣는 정답 필드(AssembleItem.answers) */
export interface AnswerFields {
  answer?: string;
  answerLatex?: string;
  answerMode?: AnswerMode;
}

/** 주관식 글자 수 한도(코드 포인트) — 앱 입력칸에는 한도가 없지만 한 줄 정답이 몇백 자를 넘을 일은 없다 */
export const SHORT_ANSWER_MAX = 300;
/** 보관소에 적고 되살리는 정답 한 칸의 글자 수 상한(코드 단위) — 수식 240자·주관식 300자(코드 포인트)보다 넉넉히. 이보다 긴 값은 깨진 기록으로 보고 자른다 */
export const STORED_TEXT_MAX = FORMULA_MAX_LENGTH * 5;
/** 한꺼번에 넣기에 붙여 넣을 수 있는 글자 수 */
export const BULK_MAX_CHARS = 5000;
export const MC_NUMBERS = [1, 2, 3, 4, 5] as const;

/** 한꺼번에 넣기 입력창이 받은 글 — 5천 자까지만 받고, 잘랐으면 알려 안내(ANSWERS.bulkTooLong)를 띄울 수 있게 한다 */
export function clampBulkInput(raw: string): { text: string; truncated: boolean } {
  return raw.length > BULK_MAX_CHARS ? { text: raw.slice(0, BULK_MAX_CHARS), truncated: true } : { text: raw, truncated: false };
}

export const FORMULA_INTERNAL_MESSAGE = "입력 내용을 확인해주세요.";

const CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳";
/** 1~20 은 ①~⑳, 그 밖은 숫자 그대로 */
export function circled(n: number): string {
  return Number.isInteger(n) && n >= 1 && n <= 20 ? CIRCLED[n - 1] : String(n);
}

/** 객관식 칸의 값('1'~'5', 원숫자·전각 숫자도 받는다). 아니면 null */
export function toMcDigit(raw: string): string | null {
  const token = raw.normalize("NFKC").trim();
  return /^[1-5]$/.test(token) ? token : null;
}

const codePoints = (text: string) => Array.from(text);

/** 주관식으로 넣을 글 — 줄바꿈은 공백으로, 앞뒤 공백 제거, 한도까지만 */
export function cleanShortText(text: string): string {
  const flat = text.replace(/[\r\n\u2028\u2029]+/g, " ").trim();
  const chars = codePoints(flat);
  return chars.length > SHORT_ANSWER_MAX ? chars.slice(0, SHORT_ANSWER_MAX).join("").trim() : flat;
}

export type FormulaCheck =
  | { ok: true; source: string; latex: string }
  /** 비어 있다(오류가 아니다 — 아직 안 적은 것) */
  | { ok: false; empty: true }
  | { ok: false; empty: false; message: string };

/** 수식 표기를 검사한다. 지원하지 않는 표기의 안내는 parseFormula 가 주는 문장 그대로, 내부 예외는 '입력 내용을 확인해주세요.' */
export function checkFormula(text: string): FormulaCheck {
  if (!text.trim()) return { ok: false, empty: true };
  try {
    const result = parseFormula(text);
    return { ok: true, source: result.source, latex: result.latex };
  } catch (err) {
    if (err instanceof FormulaSyntaxError) return { ok: false, empty: false, message: err.message };
    if (err instanceof FormulaInternalError) return { ok: false, empty: false, message: FORMULA_INTERNAL_MESSAGE };
    return { ok: false, empty: false, message: FORMULA_INTERNAL_MESSAGE };
  }
}

/** 문제의 처음 정답 종류 — 앱과 같은 규칙(보기가 있으면 객관식). 한글 변환에 실패해 사진으로 들어간 문제는 주관식 */
export function defaultAnswerKind(problem: { choices?: readonly unknown[] | null } | null | undefined): AnswerKind {
  if (!problem) return "short";
  return isMultipleChoiceProblem({ answerMode: "auto", choices: problem.choices } as unknown as Problem) ? "mc" : "short";
}

/** 한 문제의 정답 → 조립기 필드. 정답이 없거나(빈 글) 완성되지 않은 수식이면 undefined */
export function answerFields(entry: AnswerEntry | null | undefined): AnswerFields | undefined {
  if (!entry || typeof entry.text !== "string") return undefined;
  if (entry.kind === "mc") {
    const digit = toMcDigit(entry.text);
    if (digit) return { answer: digit, answerMode: "multiple_choice" };
    // 1~5 가 아닌 값(옛 저장본·복원 오류)은 객관식으로 두지 않고 글로 넣는다 — 한글 파일에 이상한 보기 번호가 적히지 않게
    const text = cleanShortText(entry.text);
    return text ? { answer: text, answerMode: "short_answer" } : undefined;
  }
  if (entry.kind === "short") {
    const text = cleanShortText(entry.text);
    return text ? { answer: text, answerMode: "short_answer" } : undefined;
  }
  if (entry.kind === "formula") {
    const check = checkFormula(entry.text);
    return check.ok ? { answer: check.source, answerLatex: check.latex, answerMode: "short_answer" } : undefined;
  }
  return undefined;
}

/** 한글 파일에 들어가는 정답이 같은지 비교하는 열쇠 — 종류만 바꾸거나 완성되지 않은 수식을 고치는 것은 파일을 바꾸지 않는다 */
export function answersKey(list: AnswerList): string {
  return JSON.stringify(list.map((entry) => answerFields(entry) ?? null));
}

/** 한글 파일에 실제로 들어가는 정답 수 */
export function filledCount(list: AnswerList): number {
  return list.reduce((n, entry) => (answerFields(entry) ? n + 1 : n), 0);
}

/** 적었지만 완성되지 않아 한글 파일에 못 들어가는 수식 정답의 문제 번호(1부터) */
export function invalidFormulaRows(list: AnswerList): number[] {
  const rows: number[] = [];
  list.forEach((entry, i) => {
    if (entry?.kind === "formula" && entry.text.trim()) {
      if (!checkFormula(entry.text).ok) rows.push(i + 1);
    }
  });
  return rows;
}

/** 저장소에서 읽은 값을 믿지 않고 모양을 맞춘다 — 옛 보관본(없음)·깨진 값은 '건드리지 않음'으로 */
export function normalizeStored(raw: unknown, count: number): (AnswerEntry | null)[] {
  const out: (AnswerEntry | null)[] = Array.from({ length: count }, () => null);
  if (!Array.isArray(raw)) return out;
  for (let i = 0; i < Math.min(count, raw.length); i++) {
    const item = raw[i] as { kind?: unknown; text?: unknown } | null;
    if (!item || typeof item !== "object") continue;
    const kind = item.kind === "mc" || item.kind === "short" || item.kind === "formula" ? item.kind : null;
    if (!kind || typeof item.text !== "string") continue;
    out[i] = { kind, text: item.text.slice(0, STORED_TEXT_MAX) };
  }
  return out;
}

// ------------------------------------------------------------------ 한꺼번에 넣기

export interface BulkParse {
  /** sequence: 1번부터 차례로 · labeled: '1번 ③' 처럼 번호가 붙음 · table: 정답표(번호 줄 + 정답 줄, 또는 번호·정답 두 칸) */
  mode: "sequence" | "labeled" | "table";
  /** 들어갈 값 — idx 는 0부터(문제 번호 − 1), 문제 수 안의 것만 */
  assigned: Array<{ idx: number; value: string }>;
  /** 문제 수를 넘거나 쓰지 못해 건너뛴 값의 수 */
  skipped: number;
  /** 읽은 값의 수(건너뛴 것 포함) */
  total: number;
}

const CIRCLED_RE = /[①-⑳㉑-㉟㊱-㊿❶-❿]/g;
const LABEL_RE = /^(\d{1,3})(번|[.):])$/;

function spaceCircled(text: string): string {
  return text.replace(CIRCLED_RE, (ch) => {
    const code = ch.charCodeAt(0);
    // ❶~❿(U+2776~277F)는 NFKC 가 숫자로 바꿔 주지 않는다
    const n = code >= 0x2776 && code <= 0x277f ? String(code - 0x2775) : ch.normalize("NFKC");
    return ` ${n} `;
  });
}

/**
 * NFKC(전각 숫자·원숫자를 보통 숫자로) — 단, 한글 호환 자모(ㄱ ㄴ ㄷ …, U+3131~318E)는 건드리지 않는다.
 * NFKC 는 이 글자를 조합용 자모(ᄀ ᄂ, U+1100~)로 바꿔 '보기 ㄱ·ㄷ' 같은 답이 다른 글자로 한글 파일에 들어간다(12-26 B4 시험에서 발견).
 */
function nfkcKeepJamo(text: string): string {
  return text
    .split(/([ㄱ-ㆎ]+)/)
    .map((part, i) => (i % 2 === 1 ? part : part.normalize("NFKC")))
    .join("");
}

/** 읽은 글 한 칸 — value 와, 정규화한 글(normalizeBulkInput) 안에서 그 칸이 시작하는 자리 */
interface BulkToken {
  value: string;
  at: number;
}
/** 문제 칸(idx)에 들어갈 값과 그 값이 시작한 자리 */
interface BulkPair {
  idx: number;
  value: string;
  at: number;
}
/** parseBulkAnswers 의 결과에 '값이 어디서 왔는가'(at)를 더한 것 — 넣은 수식 조각을 맞추는 데 쓴다(parseBulkWithMarks) */
interface BulkParseAt extends Omit<BulkParse, "assigned"> {
  assigned: BulkPair[];
}

/**
 * 한꺼번에 넣기가 읽기 전에 글을 다듬는 방법 — 원숫자를 띄우고 NFKC. 읽는 모든 판정은 이 글을 본다.
 * 글자 수가 달라질 수 있어(원숫자 앞뒤 공백·㈜ → (주)) 읽은 값의 자리(at)는 이 글 기준이다.
 */
export function normalizeBulkInput(input: string): string {
  return normalizeBulkText(input.slice(0, BULK_MAX_CHARS));
}
const normalizeBulkText = (text: string): string => nfkcKeepJamo(spaceCircled(text));

/** 줄로 나누고(빈 줄은 뺌) 줄마다 구분 글자로 나눈 칸들. 칸마다 시작 자리(at)를 함께 적는다 */
function tokenizeLines(text: string): BulkToken[][] {
  const lines: BulkToken[][] = [];
  const addLine = (line: string, base: number) => {
    const tokens: BulkToken[] = [];
    for (const m of line.matchAll(/[^\s,，、;；]+/g)) {
      const at = base + (m.index ?? 0);
      // '1번③'·'1)③' 처럼 붙여 쓴 것은 번호와 값으로 가른다(1.5 같은 소수는 가르지 않는다)
      const attached = /^(\d{1,3}(?:번|\)))(.+)$/.exec(m[0]);
      if (attached) tokens.push({ value: attached[1], at }, { value: attached[2], at: at + attached[1].length });
      else tokens.push({ value: m[0], at });
    }
    if (tokens.length > 0) lines.push(tokens);
  };
  const breaks = /\r\n|\r|\n|\u2028|\u2029/g;
  let from = 0;
  for (let m = breaks.exec(text); m !== null; m = breaks.exec(text)) {
    addLine(text.slice(from, m.index), from);
    from = m.index + m[0].length;
  }
  addLine(text.slice(from), from);
  return lines;
}

const labelNumber = (token: string): number | null => {
  const m = LABEL_RE.exec(token);
  return m ? Number(m[1]) : null;
};

/** 두 줄 표: 첫 줄이 1..n, 둘째 줄이 정답 n개(가로 표). 아니면 null */
function horizontalTable(lines: readonly BulkToken[][]): BulkPair[] | null {
  if (lines.length === 2 && lines[0].length >= 2 && lines[0].length === lines[1].length && lines[0].every((t, i) => t.value === String(i + 1))) {
    return lines[1].map((t, idx) => ({ idx, value: t.value, at: t.at }));
  }
  return null;
}

/** 줄마다 '번호 값' 두 칸 — 번호가 늘어나는 두 줄 이상(정답표를 복사해 붙인 모양). 아니면 null */
function pairedTable(lines: readonly BulkToken[][]): BulkPair[] | null {
  if (lines.length < 2 || !lines.every((tokens) => tokens.length === 2)) return null;
  const nums = lines.map((tokens) => {
    const label = labelNumber(tokens[0].value);
    return label ?? (/^\d{1,3}$/.test(tokens[0].value) ? Number(tokens[0].value) : null);
  });
  if (!nums.every((n): n is number => n !== null && n >= 1) || !nums.every((n, i) => i === 0 || n > (nums[i - 1] as number))) return null;
  return lines.map((tokens, i) => ({ idx: (nums[i] as number) - 1, value: tokens[1].value, at: tokens[1].at }));
}

/** 읽는 규칙 전부 — 각 값이 정규화한 글의 어느 자리에서 왔는지(at)까지 돌려준다. 공개 함수는 parseBulkAnswers */
function parseBulkCore(input: string, count: number): BulkParseAt {
  const text = normalizeBulkInput(input);
  let lines = tokenizeLines(text);
  if (lines.length === 0) return { mode: "sequence", assigned: [], skipped: 0, total: 0 };

  const finish = (mode: BulkParse["mode"], pairs: BulkPair[], total: number): BulkParseAt => {
    const seen = new Map<number, BulkPair>();
    for (const pair of pairs) if (pair.idx >= 0 && pair.idx < count) seen.set(pair.idx, pair);
    const assigned = [...seen.values()].sort((a, b) => a.idx - b.idx);
    return { mode, assigned, skipped: Math.max(0, total - assigned.length), total };
  };

  // 머리줄('번호 정답')은 건너뛴다 — 숫자가 하나도 없고 바로 아래가 번호로 시작하며(12-26 출시 전 검수 B4),
  // 나머지 줄이 실제로 표(가로 번호줄+값줄, 또는 번호-값 두 칸 줄들)로 읽히고 첫 줄의 칸 수가 그 표의 칸 수와 같을 때만.
  // 그렇지 않으면 첫 줄은 진짜 답이다('없음\n5\n12' 의 1번 '없음', 'ㄱ ㄴ\n3 4').
  if (lines.length >= 3 && !lines[0].some((t) => /\d/.test(t.value)) && /^\d/.test(lines[1][0].value)) {
    const rest = lines.slice(1);
    const columns = horizontalTable(rest) ? rest[0].length : pairedTable(rest) ? 2 : null;
    if (columns !== null && lines[0].length === columns) lines = rest;
  }

  const horizontal = horizontalTable(lines);
  if (horizontal) return finish("table", horizontal, horizontal.length);

  const paired = pairedTable(lines);
  if (paired) return finish("table", paired, lines.length);

  // 번호표가 붙은 값('1번 ③ 2번 ①', '1. ③ 2. ①') — 번호 표시가 둘 이상일 때
  const flat = lines.flat();
  const labels = flat.filter((t) => labelNumber(t.value) !== null).length;
  if (labels >= 2) {
    const pairs: BulkPair[] = [];
    let stray = 0;
    for (let i = 0; i < flat.length; i++) {
      const n = labelNumber(flat[i].value);
      if (n !== null && n >= 1 && i + 1 < flat.length && labelNumber(flat[i + 1].value) === null) {
        pairs.push({ idx: n - 1, value: flat[i + 1].value, at: flat[i + 1].at });
        i++;
      } else {
        stray++;
      }
    }
    return finish("labeled", pairs, pairs.length + stray);
  }

  // 차례대로
  return finish(
    "sequence",
    flat.map((t, idx) => ({ idx, value: t.value, at: t.at })),
    flat.length,
  );
}

/** 자리(at)를 뗀 공개 모양 */
const bulkParseOf = (core: BulkParseAt): BulkParse => ({ ...core, assigned: core.assigned.map(({ idx, value }) => ({ idx, value })) });

export function parseBulkAnswers(input: string, count: number): BulkParse {
  return bulkParseOf(parseBulkCore(input, count));
}

/**
 * 한꺼번에 넣기에서 이 값이 '수식 꼴'인가(12-26 F2) — 띄우지 않고 쓴 `sqrt` `루트` `abs(` `^` `/` `pi` `√` `π` `∞` `±` 가 든 값.
 * 해석이 되는지는 보지 않는다(그건 한 칸 수식 입력과 같은 checkFormula 가 정한다 — bulkFormulaEntry).
 * 이 판정은 '수식으로 바꿔도 되는 값'을 좁히는 문지기다: checkFormula 는 `3`·`a`·`x=3` 같은 평범한 값도 수식으로 읽어 주기 때문에,
 * 그대로 두면 숫자·글자 정답이 모두 수식 개체로 바뀐다. 아래는 일부러 글자로 남긴다.
 *   순수 숫자(3, -3, 2.5)·객관식 값(①, 1~5)·한글(없음, ㄱ)·비율(3:4)·그냥 글자(a, x=3, O/X)·날짜 같은 사슬(2026/12/26, 1/2/3)
 * `/` 는 숫자나 괄호가 붙어 있을 때만 분수로 본다(1/2, x/2, (1+sqrt(2))/3). a/b·O/X·T/F 는 글자다.
 * `pi`·`sqrt` 는 앞뒤에 영문자가 붙지 않은 낱말일 때만(pink·spin·pie 는 글자), `루트` 는 앞에 한글이 붙지 않을 때만(플루트는 글자).
 * `|x|`·`a_1`·`inf` 는 평범한 답과 겹칠 수 있어 넣지 않는다.
 */
export function looksLikeFormula(value: string): boolean {
  if (typeof value !== "string" || value === "" || /\s/.test(value)) return false;
  // 같은 모양이 이어지는 a/b/c 는 분수가 아니라 날짜·목록이다
  if (/[0-9A-Za-z.]+\/[0-9A-Za-z.]+\/[0-9A-Za-z.]+/.test(value)) return false;
  return (
    /[√π^∞±]/.test(value) ||
    /(?<![A-Za-z])(?:sqrt|pi)(?![A-Za-z])/.test(value) ||
    /(?<![A-Za-z])abs\(/.test(value) ||
    /(?<![가-힣])루트/.test(value) ||
    /[0-9)]\/|\/[0-9(]/.test(value)
  );
}

/**
 * 한꺼번에 넣을 값이 수식 정답이면 그 칸의 값(한 칸 수식 입력이 emit("formula", 글) 로 만드는 것과 같다), 아니면 null.
 * 수식 꼴(looksLikeFormula)이고 한 칸 수식 입력과 같은 해석기(checkFormula)가 읽을 수 있을 때만 — 덜 쓴 `sqrt(`·최대 길이를 넘는 값은 null(글자로 남는다).
 */
export function bulkFormulaEntry(value: string): AnswerEntry | null {
  if (!looksLikeFormula(value)) return null;
  return checkFormula(value).ok ? { kind: "formula", text: value } : null;
}

/**
 * 읽은 값을 문제 종류에 맞게 정답 목록의 바꿀 곳으로 바꾼다.
 * @param forced [수식 넣기] 패널로 넣은 값의 문제 칸(idx) — 수식 꼴 판정(looksLikeFormula)과 상관없이 수식으로(해석되는 값만)
 */
export function applyBulk(
  current: AnswerList,
  defaults: readonly AnswerKind[],
  assigned: ReadonlyArray<{ idx: number; value: string }>,
  forced?: ReadonlySet<number>,
): Array<{ idx: number; entry: AnswerEntry }> {
  return assigned.map(({ idx, value }) => {
    // 수식 꼴이고 해석되면 수식 정답 — 문제가 객관식이든 주관식이든, 이미 정답이 있어도(덮어쓴다)
    const asFormula = forced?.has(idx) && checkFormula(value).ok ? { kind: "formula" as const, text: value } : bulkFormulaEntry(value);
    if (asFormula) return { idx, entry: asFormula };
    const kind = current[idx]?.kind ?? defaults[idx] ?? "short";
    if (kind === "mc") {
      const digit = toMcDigit(value);
      // 1~5 가 아닌 값은 객관식 칸에 넣을 수 없다 — 그 문제만 주관식으로 바꿔 그대로 적는다
      return { idx, entry: digit ? { kind: "mc" as const, text: digit } : { kind: "short" as const, text: value } };
    }
    // 수식 칸에 해석 못 하는 값(한글·덜 쓴 수식)이 들어오면 글로 넣는다 — 칩에 보인 값이 파일에서 조용히 빠지지 않게
    if (kind === "formula" && !checkFormula(value).ok) return { idx, entry: { kind: "short" as const, text: value } };
    return { idx, entry: { kind, text: value } };
  });
}

/**
 * 한꺼번에 넣으면 '이미 적힌 정답을 덮어쓰는' 문제 수 — 빈 칸에 넣는 것은 덮어쓰기가 아니다.
 * 글이 달라지거나, 글이 같아도 종류가 바뀌면(글 `1/2` → 수식 `1/2`) 파일에 들어가는 정답이 달라지므로 덮어쓰기로 센다.
 */
export function countOverwritten(current: AnswerList, updates: ReadonlyArray<{ idx: number; entry: AnswerEntry }>): number {
  return updates.filter(({ idx, entry }) => {
    const before = current[idx];
    if (!before || before.text === "") return false;
    return before.text !== entry.text || before.kind !== entry.kind;
  }).length;
}

// ------------------------------------------------------------------ 한꺼번에 넣기의 [수식 넣기] 패널(12-26 재시험)
//
// 수식을 sqrt(2) 처럼 외워 쓰게 하지 않고, 정답 줄과 같은 수식 입력기(버튼 12개 + 미리보기)로 만든 수식을 입력 칸의 커서 자리에 넣는다.
// 넣는 글은 정답 줄과 같은 짧은 표기이고 공백이 없다(한꺼번에 넣기는 공백·줄바꿈으로 정답을 나누므로).
// 패널로 넣은 값은 '수식으로 넣었다'는 사용자의 뜻이라 수식 꼴 판정(looksLikeFormula)과 상관없이 수식이 된다(2x+1·-3 도).
// 화면에 표시나 기호를 남기지 않으려고 입력 칸 안의 '넣은 자리'(FormulaMark)를 기억한다 — 글자가 같은지가 아니라 자리가 같은지를 본다:
// 같은 글을 손으로 따로 친 조각(예: 객관식 3)은 수식이 되지 않는다. 넣은 조각을 고치면 그 조각만 평소 규칙으로 돌아간다.

/** 입력 칸에서 정답을 가르는 글자 — parseBulkAnswers 의 tokenizeLines 와 같다(공백·줄바꿈·쉼표·세미콜론) */
const BULK_SEPARATOR = /[\s,，、;；]/;

/** 패널로 넣은 수식 조각의 자리 — 입력 칸 글의 [start, end) */
export interface FormulaMark {
  start: number;
  end: number;
  /** 넣은 글(공백 없음). 자리의 글이 이것과 다르면(고쳤으면) 이 조각은 평소 규칙으로 돌아간다 */
  text: string;
}

/** 입력 칸 글의 바뀐 부분 — 옛 글의 [start, oldEnd) 가 새 글의 [start, newEnd) 로 바뀌었다 */
export interface BulkEdit {
  start: number;
  oldEnd: number;
  newEnd: number;
}

export interface FormulaInsert {
  /** 수식을 넣은 뒤의 입력 칸 글 */
  text: string;
  /** 넣은 수식 바로 뒤 커서 자리 */
  caret: number;
  /** 넣은 수식의 자리 */
  mark: FormulaMark;
  edit: BulkEdit;
}

/**
 * 입력 칸의 [start, end)(커서 또는 선택 영역)를 수식으로 바꿔 넣는다. 선택 영역이 있으면 그 부분이 수식으로 바뀐다.
 * 수식의 공백은 모두 뺀다. 앞뒤 글자와 붙으면(공백·줄바꿈·쉼표가 아니면) 공백 하나로 떼어 따로 읽히게 한다.
 * 넣고 나서 BULK_MAX_CHARS 를 넘거나 수식이 비면 null(넣지 않는다 — 중간에서 잘린 수식이 들어가지 않게).
 */
export function insertFormulaAt(input: string, start: number, end: number, formula: string): FormulaInsert | null {
  const piece = formula.replace(/\s+/g, "");
  if (!piece) return null;
  const a = Math.max(0, Math.min(Number.isFinite(start) ? start : input.length, input.length));
  const b = Math.max(a, Math.min(Number.isFinite(end) ? end : a, input.length));
  const before = input.slice(0, a);
  const after = input.slice(b);
  const lead = before !== "" && !BULK_SEPARATOR.test(before.slice(-1)) ? " " : "";
  const trail = after !== "" && !BULK_SEPARATOR.test(after[0]) ? " " : "";
  const text = before + lead + piece + trail + after;
  if (text.length > BULK_MAX_CHARS) return null;
  const at = a + lead.length;
  return {
    text,
    caret: at + piece.length,
    mark: { start: at, end: at + piece.length, text: piece },
    edit: { start: a, oldEnd: b, newEnd: at + piece.length + trail.length },
  };
}

export type BulkFormulaCheck =
  /** piece = 넣을 글(공백을 모두 뺀 것), latex = 그 글의 수식 */
  | { ok: true; piece: string; latex: string }
  | { ok: false; empty: true }
  /** message: 한 칸 수식 입력과 같은 안내(없으면 null — 공백을 빼면 뜻이 달라지는 드문 경우) */
  | { ok: false; empty: false; message: string | null; separator?: undefined }
  /** separator: 수식은 읽히지만 쉼표 같은 구분 글자가 들어 있어 한꺼번에 넣기에 넣을 수 없다 — latex 는 미리보기용 */
  | { ok: false; empty: false; message: null; separator: true; latex: string };

/**
 * [수식 넣기] 패널의 수식을 넣어도 되는가 — 한 칸 수식 입력(checkFormula)이 읽을 수 있어야 하고, 넣는 글(공백을 뺀 것)도 같은 수식으로 읽혀야 한다.
 * 공백을 빼면 뜻이 달라지는 값('1 2' → 12)은 넣지 않는다 — 사용자가 본 미리보기와 한꺼번에 넣기가 읽는 수식이 다르지 않게.
 * 공백을 뺀 뒤에도 한꺼번에 넣기의 구분 글자(쉼표·전각 쉼표·、·세미콜론 — BULK_SEPARATOR 에서 공백을 뺀 것)가 남는 수식 '(1, 2)'·'x=1, x=2' 도 넣지 않는다 —
 * 입력 칸에서 그 글자로 갈라져 정답 둘로 읽히므로(읽는 규칙은 그대로다. 그런 수식은 문제별 정답 칸에 넣는다).
 */
export function checkBulkFormula(raw: string): BulkFormulaCheck {
  const check = checkFormula(raw);
  if (!check.ok) return check.empty ? { ok: false, empty: true } : { ok: false, empty: false, message: check.message };
  const piece = raw.replace(/\s+/g, "");
  if (BULK_SEPARATOR.test(piece)) return { ok: false, empty: false, message: null, separator: true, latex: check.latex };
  const flat = checkFormula(piece);
  if (!flat.ok || flat.latex !== check.latex) return { ok: false, empty: false, message: null };
  return { ok: true, piece, latex: flat.latex };
}

/** 글이 prev 에서 next 로 바뀌었을 때 바뀐 부분 — 앞에서부터·뒤에서부터 같은 만큼을 빼고 남은 가운데 */
export function diffEdit(prev: string, next: string): BulkEdit {
  const max = Math.min(prev.length, next.length);
  let head = 0;
  while (head < max && prev[head] === next[head]) head++;
  let tail = 0;
  while (tail < max - head && prev[prev.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  return { start: head, oldEnd: prev.length - tail, newEnd: next.length - tail };
}

/** 글이 바뀌면 넣은 자리를 따라 옮긴다 — 바뀐 부분과 겹치는 조각은 버린다(고친 조각은 평소 규칙으로) */
export function shiftMarksByEdit(marks: readonly FormulaMark[], edit: BulkEdit): FormulaMark[] {
  const delta = edit.newEnd - edit.oldEnd;
  const out: FormulaMark[] = [];
  for (const mark of marks) {
    if (mark.end <= edit.start) out.push(mark);
    else if (mark.start >= edit.oldEnd) out.push(delta === 0 ? mark : { ...mark, start: mark.start + delta, end: mark.end + delta });
  }
  return out;
}

/**
 * 편집 직후의 커서 자리(caret)로 바뀐 부분을 정한다 — 타이핑·붙여넣기·지우기·잘라내기는 편집이 끝난 자리에 커서가 있어
 * 옛 글의 [start, oldEnd) 가 새 글의 [start, caret) 로 바뀐 것이다(caret 뒤는 그대로).
 * diffEdit 는 같은 글이 되풀이될 때('3 3') 앞에서부터 맞춰 엉뚱한 쪽이 바뀐 것으로 보는데, 커서는 실제 편집 자리를 안다.
 * 커서가 글과 맞지 않으면(다듬어서 잘렸거나 값이 이상함) null — 호출하는 쪽이 diffEdit 로 돌아간다.
 */
export function editAtCaret(prev: string, next: string, caret: number): BulkEdit | null {
  if (!Number.isInteger(caret) || caret < 0 || caret > next.length) return null;
  const oldEnd = caret - (next.length - prev.length);
  if (oldEnd < 0 || oldEnd > prev.length) return null;
  if (next.slice(caret) !== prev.slice(oldEnd)) return null;
  // 새 글의 [0, caret) 와 옛 글의 [0, oldEnd) 가 어디까지 같은지 — 같은 앞부분은 바뀐 곳이 아니다
  const limit = Math.min(caret, oldEnd);
  let start = 0;
  while (start < limit && prev[start] === next[start]) start++;
  return { start, oldEnd, newEnd: caret };
}

/**
 * 글이 prev 에서 next 로 바뀌었을 때(타이핑·붙여넣기·잘라내기) 넣은 자리를 옮긴다.
 * caret(편집 직후 커서)을 알면 실제 편집 자리를 기준으로, 모르거나 글과 맞지 않으면 diffEdit 로 바뀐 부분을 찾는다.
 */
export function shiftMarks(marks: readonly FormulaMark[], prev: string, next: string, caret?: number | null): FormulaMark[] {
  if (marks.length === 0 || prev === next) return marks as FormulaMark[];
  const edit = (typeof caret === "number" ? editAtCaret(prev, next, caret) : null) ?? diffEdit(prev, next);
  return shiftMarksByEdit(marks, edit);
}

/**
 * 입력 칸을 읽는다 — 넣은 조각(자리의 글이 그대로이고, 앞뒤가 공백·쉼표 같은 구분이거나 글의 끝인 '한 조각')은 그 문제 칸을 forced 로 알려 수식으로 읽게 한다.
 * 조각 바로 옆에 글자를 붙이면(예: 2x+1 → 2x+15) 더는 한 조각이 아니어서 평소 규칙으로 읽는다 — 그 글자를 지우면 되돌아온다.
 * 불변식: 조각이 있어도 입력 칸을 어떻게 읽는지(차례·번호표·가로표·짝표·머리줄, 문제 칸 배정)는 보이는 글 그대로 읽은 parseBulkAnswers 와 똑같다.
 * 조각이 바꾸는 건 그 칸이 수식으로 강제되는지(forced)뿐이다.
 * 구현: 글을 그대로 읽고(parseBulkCore), 읽은 값이 정규화한 글의 어느 자리(at)에서 왔는지로 조각을 맞춘다.
 * 조각을 다른 글자로 바꿔 읽으면 숫자 유무 같은 칸의 모양이 달라져 머리줄·표 판정이 달라진다(12-26 검수: 조각 때문에 첫 줄이 머리줄로 오판돼 사라짐).
 */
export function parseBulkWithMarks(
  input: string,
  count: number,
  marks: readonly FormulaMark[],
): { parse: BulkParse; forced: Set<number> } {
  const core = parseBulkCore(input, count);
  const parse = bulkParseOf(core);
  const forced = new Set<number>();
  if (marks.length === 0 || core.assigned.length === 0) return { parse, forced };
  const usable = marks
    .filter(
      (m) =>
        m.start >= 0 &&
        m.end > m.start &&
        m.end <= input.length &&
        input.slice(m.start, m.end) === m.text &&
        (m.start === 0 || BULK_SEPARATOR.test(input[m.start - 1])) &&
        (m.end === input.length || BULK_SEPARATOR.test(input[m.end])),
    )
    .sort((x, y) => x.start - y.start)
    // 서로 겹치는 조각은 앞의 것만(생기지 않지만 깨진 기록을 믿지 않는다)
    .filter((m, i, all) => i === 0 || m.start >= all[i - 1].end);
  if (usable.length === 0) return { parse, forced };

  const text = normalizeBulkInput(input);
  const pairAt = new Map<number, BulkPair>(core.assigned.map((pair) => [pair.at, pair]));
  let done = 0; // 지금까지 본 원래 글의 자리
  let lead = 0; // 원래 글 [0, done) 를 정규화하면 몇 글자인가 = 정규화한 글에서 다음 글이 시작하는 자리
  for (const mark of usable) {
    lead += normalizeBulkText(input.slice(done, mark.start)).length;
    const piece = normalizeBulkText(mark.text);
    const at = lead;
    lead += piece.length;
    done = mark.end;
    // 조각이 정규화한 글에서 제자리에 그대로 있고 한 칸(구분 글자 없음)일 때만 맞춘다 — 틀리면 수식으로 강제하지 않는 쪽
    if (piece === "" || BULK_SEPARATOR.test(piece) || text.slice(at, at + piece.length) !== piece) continue;
    const pair = pairAt.get(at);
    if (pair && pair.value === piece) forced.add(pair.idx);
  }
  return { parse, forced };
}

/** 한꺼번에 넣기 설명에 쓰는 문장들 — 실제 문구는 copy.ts 의 ANSWERS(copy.ts 는 Node 시험에서 못 불러서 문장을 받아 쓴다) */
export interface BulkNoteText {
  bulkNone: string;
  bulkAll(n: number): string;
  bulkFewer(n: number, count: number): string;
  bulkMore(count: number, skipped: number): string;
  bulkSome(n: number): string;
  bulkSkipped(k: number): string;
  bulkOverwrite(k: number): string;
  bulkLabeled: string;
  bulkMc: string;
}

/**
 * 한꺼번에 넣기 미리보기 아래 설명 한 줄 — 읽은 방식과 들어갈 문제 수를 말해 사용자가 잘못 읽은 것을 알아채게 한다.
 * @param overwritten 이미 정답이 적혀 있다가 새 값으로 바뀌는 문제 수
 */
export function bulkNote(
  parse: BulkParse,
  updates: ReadonlyArray<{ idx: number; entry: AnswerEntry }>,
  count: number,
  overwritten: number,
  t: BulkNoteText,
): string {
  if (parse.total === 0) return "";
  const n = updates.length;
  if (n === 0) return t.bulkNone;
  const parts: string[] = [];
  if (parse.mode === "sequence") {
    if (parse.total > count) parts.push(t.bulkMore(count, parse.total - count));
    else if (n === count) parts.push(t.bulkAll(count));
    else parts.push(t.bulkFewer(n, count));
  } else {
    parts.push(n === count && parse.skipped === 0 ? t.bulkAll(count) : t.bulkSome(n));
    if (parse.skipped > 0) parts.push(t.bulkSkipped(parse.skipped));
    parts.push(t.bulkLabeled);
  }
  if (overwritten > 0) parts.push(t.bulkOverwrite(overwritten));
  if (updates.some((u) => u.entry.kind === "mc")) parts.push(t.bulkMc);
  return parts.join(" ");
}

/** 내 파일함에 보관한 파일이 지금 정답과 다른가 — 보관한 뒤 정답을 고치면 그렇다(보관본은 그때의 파일 그대로) */
export function boxIsStale(s: { box: { status: string }; boxAnswersKey: string | null; answers: AnswerList }): boolean {
  return s.box.status === "saved" && s.boxAnswersKey !== null && s.boxAnswersKey !== answersKey(s.answers);
}

/** '1⑤ 2① …' — 넣기 전에 보여 주는 미리보기 한 칸 */
export function bulkChip(idx: number, entry: AnswerEntry): string {
  const shown = entry.kind === "mc" ? circled(Number(entry.text)) : entry.text;
  return `${idx + 1}${shown}`;
}
