// 한/글 문서 배치 규칙 — 앱 `src/hwp_layout.py`(HwpLayout)를 줄 단위로 옮긴 것.
//
// 숫자 설정(용지·단·간격·표·그림)과 점 좌표 합치기·긴 수식 줄 나누기·쉼표 나누기·그림 크기 계산·미주 규칙.
// 두 구현이 같은 결과를 내는지는 hwpx.test.ts(앱 결과와 전체 XML 대조)로 확인한다 —
// **한쪽 규칙을 고치면 다른 쪽도 고칠 것.**

import { latexToHwp } from "../latex-to-hwp.ts";
import {
  PY_B_AFTER,
  PY_B_BEFORE,
  PY_S,
  PY_W,
  pyInt,
  pyLen,
  pyLstrip,
  pyRound,
  pyRstrip,
  pyStrip,
  pyStripChars,
  pySum,
} from "./py.ts";
import { type Dpi, pxPerDpi } from "./image-info.ts";
import type { Element, EquationElement, Problem } from "./types.ts";

// 원숫자 매핑 (1~50) — 1~20: U+2460~U+2473, 21~35: U+3251~U+325F, 36~50: U+32B1~U+32BF
const CIRCLED_DIGITS = [
  ..."①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳" + "㉑㉒㉓㉔㉕㉖㉗㉘㉙㉚㉛㉜㉝㉞㉟" + "㊱㊲㊳㊴㊵㊶㊷㊸㊹㊺㊻㊼㊽㊾㊿",
];

export function circledNumber(n: number): string {
  if (n >= 1 && n <= 50) return CIRCLED_DIGITS[n - 1];
  return `(${n})`;
}

// ── 수식 폭 어림 ──
const EQ_FORMAT_WORDS = new RegExp(
  `${PY_B_BEFORE}(rm|it|bold|left|right|vec|overline|bar|hat|dot|under|UNDERLINE)${PY_B_AFTER}`,
  "gu",
);
const EQ_SYMBOL_WORDS = new RegExp(
  `${PY_B_BEFORE}(times|cdot|cdots|cup|cap|rightarrow|leftarrow|inf|pi|theta|alpha|beta|gamma|TRIANGLE|angle` +
    `|leq|geq|bot|parallel|DEG|therefore|because|sum|int|prod)${PY_B_AFTER}`,
  "gu",
);
const EQ_MM_PER_UNIT = 1.95; // 실측 18개 식에 맞춘 비율(10-13)
// 줄이 여럿인 묶음 — 폭은 가장 긴 줄(칸은 더함)
const EQ_MULTIROW_RE = new RegExp(`${PY_B_BEFORE}(cases|[pbd]?matrix|[lr]?pile|eqalign)${PY_S}*\\{`, "u");
const EQ_FILL = "■"; // 계산이 끝난 부분의 폭 자리표시(1글자 = 1단위)
const EQ_FRACTION_RE = new RegExp(`\\{([^{}]*)\\}${PY_S}*over${PY_S}*\\{([^{}]*)\\}`, "u");
const EQ_SCRIPT_GROUP_RE = /[\^_]\{([^{}]*)\}/u;
const EQ_SCRIPT_CHAR_RE = new RegExp(`[\\^_]${PY_W}`, "gu");
const EQ_SQRT_RE = new RegExp(`${PY_B_BEFORE}sqrt${PY_B_AFTER}`, "gu");
const EQ_STRIP_RE = new RegExp(`[{}${PY_S.slice(1, -1)}\`]`, "gu");

const fill = (n: number) => EQ_FILL.repeat(Math.max(0, n));

/** 중괄호 밖의 '#'(한글 수식 줄바꿈)에서 나눈 줄들. 빈 줄은 뺀다. */
function splitEqRows(s: string): string[] {
  const rows: string[] = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") depth = Math.max(0, depth - 1);
    else if (ch === "#" && depth === 0) {
      rows.push(s.slice(last, i));
      last = i + 1;
    }
  }
  rows.push(s.slice(last));
  return rows.filter((r) => pyStrip(r) !== "");
}

function closingBrace(s: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < s.length; i++) {
    if (s[i] === "{") depth += 1;
    else if (s[i] === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** 한글 수식 문자열의 '보이는 폭' 단위(서식 단어는 빼고, 분수는 긴 쪽, 첨자는 0.6배, 여러 줄은 가장 긴 줄). */
function equationUnits(input: string): number {
  const rows = splitEqRows(input);
  if (rows.length > 1) return Math.max(...rows.map(equationUnits));
  let s = input.replace(EQ_FORMAT_WORDS, " ");
  for (;;) {
    const m = EQ_MULTIROW_RE.exec(s);
    const mEnd = m ? m.index + m[0].length : 0;
    const end = m ? closingBrace(s, mEnd - 1) : -1;
    if (!m || end < 0) break;
    let w = 0.0;
    for (const row of splitEqRows(s.slice(mEnd, end))) {
      const cells = row.split("&");
      w = Math.max(w, pySum(cells.map(equationUnits)) + 1.5 * (cells.length - 1));
    }
    s = s.slice(0, m.index) + fill(pyRound(w + 1.5)) + s.slice(end + 1);
  }
  for (;;) {
    const m = EQ_FRACTION_RE.exec(s);
    if (!m) break;
    const w = Math.max(equationUnits(m[1]), equationUnits(m[2])) + 1.5;
    s = s.slice(0, m.index) + fill(pyRound(w)) + s.slice(m.index + m[0].length);
  }
  for (;;) {
    const m = EQ_SCRIPT_GROUP_RE.exec(s);
    if (!m) break;
    s = s.slice(0, m.index) + fill(pyRound(0.6 * equationUnits(m[1]))) + s.slice(m.index + m[0].length);
  }
  s = s.replace(EQ_SCRIPT_CHAR_RE, EQ_FILL);
  s = s.replace(EQ_SYMBOL_WORDS, "§");
  s = s.replace(EQ_SQRT_RE, "√");
  s = s.replace(EQ_STRIP_RE, "");
  let units = 0.0;
  for (const ch of s) {
    if ("+-=<>§".includes(ch)) units += 1.9; // 앞뒤 여백이 붙는 연산자·기호
    else if (ch === ",") units += 0.9;
    else if ("()[]|".includes(ch)) units += 0.7;
    else if (ch === "~") units += 0.5; // 한글 수식 띄어쓰기(\quad → ~~)
    else units += 1.0;
  }
  return units;
}

/** 한글 수식(기본 10pt)의 가로 폭 어림값(mm). */
export function estimateEquationWidthMm(hwpEq: string): number {
  try {
    return equationUnits(hwpEq) * EQ_MM_PER_UNIT;
  } catch {
    return 0.0;
  }
}

const SPLIT_GUARD_WORDS = new RegExp(`${PY_B_BEFORE}(times|cdot|over|leq|geq|bot|sqrt)$`, "u");

/** 괄호·중괄호 밖의 ops 문자 앞에서 나눈다(연산자는 뒤 조각의 맨 앞). 원문을 그대로 이어 붙이면 s가 된다.
 *  '='는 <=, >=, != 의 일부면 나누지 않는다. '+'·'−'는 이항 연산자일 때만. */
function splitTopLevel(s: string, ops: string): string[] {
  const pieces: string[] = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if ("{([".includes(ch)) {
      depth += 1;
      continue;
    }
    if ("})]".includes(ch)) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth || !ops.includes(ch) || i === 0) continue;
    const prev = pyRstrip(s.slice(0, i));
    if (!prev) continue;
    const prevLast = prev[prev.length - 1];
    if (ch === "=" && "<>!=".includes(prevLast)) continue;
    if (ch === "+" || ch === "-") {
      const nxt = s.slice(i + 1, i + 2);
      if ("=+-<>,({[".includes(prevLast) || nxt === "+" || nxt === "-") continue;
      if (SPLIT_GUARD_WORDS.test(prev)) continue;
    }
    pieces.push(s.slice(last, i));
    last = i;
  }
  pieces.push(s.slice(last));
  return pieces.filter((p) => pyStrip(p) !== "");
}

/** 별도 줄 수식을 단 폭에 맞게 여러 줄로 나눈다. 짧으면 [원문]. (앱 wrap_display_equation) */
export function wrapDisplayEquation(hwpEq: string, maxMm: number, triggerMm: number | null = null): string[] {
  const trigger = triggerMm || maxMm;
  if (estimateEquationWidthMm(hwpEq) <= trigger) return [hwpEq];
  const rows = splitEqRows(hwpEq);
  if (rows.length > 1) return rows.flatMap((row) => wrapDisplayEquation(pyStrip(row), maxMm, triggerMm));
  const atoms: string[] = [];
  for (const piece of splitTopLevel(hwpEq, "=")) {
    if (estimateEquationWidthMm(piece) > maxMm) atoms.push(...splitTopLevel(piece, "+-"));
    else atoms.push(piece);
  }
  const lines: string[] = [];
  let current = "";
  for (const atom of atoms) {
    if (current && estimateEquationWidthMm(current + atom) > maxMm) {
      lines.push(pyStrip(current));
      current = atom;
    } else {
      current += atom;
    }
  }
  if (pyStrip(current)) lines.push(pyStrip(current));
  if (lines.length >= 2 && estimateEquationWidthMm(lines[lines.length - 1]) < 15.0) {
    const merged = lines[lines.length - 2] + lines[lines.length - 1];
    if (estimateEquationWidthMm(merged) <= trigger) lines.splice(lines.length - 2, 2, merged);
  }
  return lines.length ? lines : [hwpEq];
}

// ── 점 좌표 A(1, 2)는 점 이름과 좌표를 한 수식으로 (앱 11-07) ──
const POINT_LABEL =
  `(?:rm${PY_S}*\\{${PY_S}*[A-Z]${PY_S}*(?:\`?${PY_S}*'+${PY_S}*)?\\}(?:${PY_S}*_${PY_S}*\\{[^{}()]*\\})?${PY_S}*it` +
  `|[A-Z](?:${PY_S}*_${PY_S}*\\{[^{}()]*\\})?)` +
  `(?:${PY_S}*\`?${PY_S}*'+)?` +
  `(?:${PY_S}*_${PY_S}*\\{[^{}()]*\\})?`;
const POINT_LABEL_FULL = new RegExp(`^(?:${POINT_LABEL})$`, "u");
const NUM = `[-−–]?${PY_S}*(?:\\p{Nd}+(?:\\.\\p{Nd}+)?|\\p{Nd}*[a-z])`;
const TEXT_POINT_COORDS = new RegExp(
  `^[ \\t]*(\\(${PY_S}*${NUM}${PY_S}*(?:,${PY_S}*${NUM}${PY_S}*){1,2}\\))`,
  "u",
);
const EQ_POINT_COORDS_FULL = new RegExp(`^(?:${PY_S}*\\([^()]*,[^()]*\\)${PY_S}*)$`, "u");
const POINT_NOTATION_FULL = new RegExp(`^(?:${PY_S}*(${POINT_LABEL})${PY_S}*(\\([^()"]*\\))${PY_S}*)$`, "u");

/** 괄호·중괄호·대괄호 밖의 쉼표 개수. */
function topLevelCommas(s: string): number {
  let depth = 0;
  let count = 0;
  for (const ch of s) {
    if ("({[".includes(ch)) depth += 1;
    else if (")}]".includes(ch)) depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) count += 1;
  }
  return count;
}

function balancedBraces(s: string): boolean {
  let depth = 0;
  for (const ch of s) {
    depth += Number(ch === "{") - Number(ch === "}");
    if (depth < 0) return false;
  }
  return depth === 0;
}

function hwpOf(el: EquationElement): string {
  return pyStrip(el.latex ? latexToHwp(el.latex) : el.content ?? "");
}

/** 인라인 수식이 점 이름(A·\mathrm{A}·A'·A_1)이면 그 한글 수식 문자열, 아니면 null. */
function pointLabelOf(el: Element): string | null {
  if (!(el.type === "equation" && (el.inline ?? true))) return null;
  const raw = el.latex || el.content || "";
  if (!raw || pyLen(raw) > 40) return null;
  const label = hwpOf(el);
  return POINT_LABEL_FULL.test(label) ? label : null;
}

/** 점 이름 수식 바로 뒤의 좌표 — 숫자 좌표 글자 '(1, 2)' 또는 좌표 괄호 수식 '(a, b)' — 를 그 수식에 붙인 새
 *  목록을 돌려준다(원본은 그대로). (앱 merge_point_coordinates) */
export function mergePointCoordinates(elements: Element[]): Element[] {
  const out: Element[] = [];
  let i = 0;
  while (i < elements.length) {
    const el = elements[i];
    const nxt = i + 1 < elements.length ? elements[i + 1] : null;
    if (nxt && nxt.type === "text" && !nxt.bold) {
      const m = TEXT_POINT_COORDS.exec(nxt.content);
      const label = m ? pointLabelOf(el) : null;
      if (m && label) {
        const coords = m[1].replace(/[−–]/g, "-");
        out.push({ type: "equation", content: `${label} ${coords}`, inline: true });
        const rest = nxt.content.slice(m[0].length);
        if (rest) out.push({ type: "text", content: rest });
        i += 2;
        continue;
      }
    } else if (
      nxt &&
      nxt.type === "equation" &&
      (nxt.inline ?? true) &&
      pyLstrip(nxt.latex || nxt.content || "").startsWith("(")
    ) {
      const label = pointLabelOf(el);
      const coords = label ? hwpOf(nxt) : "";
      if (label && EQ_POINT_COORDS_FULL.test(coords)) {
        out.push({ type: "equation", content: `${label} ${coords}`, inline: true });
        i += 2;
        continue;
      }
    }
    out.push(el);
    i += 1;
  }
  return out;
}

/** 최상위 쉼표 기준으로 인라인 수식을 여러 수식 조각으로 나눈다. */
export function splitInlineEquationOnCommas(hwpEq: string): string[] {
  const parts: string[] = [];
  let current = "";
  let brace = 0;
  let paren = 0;
  let bracket = 0;
  const finish = (s: string) => pyStrip(pyStripChars(pyStrip(s), "~`"));
  for (const ch of hwpEq) {
    if (ch === "{") brace += 1;
    else if (ch === "}") brace = Math.max(0, brace - 1);
    else if (ch === "(") paren += 1;
    else if (ch === ")") paren = Math.max(0, paren - 1);
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket = Math.max(0, bracket - 1);
    if (ch === "," && brace === 0 && paren === 0 && bracket === 0) {
      parts.push(finish(current));
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(finish(current));
  return parts.filter((p) => p);
}

/** A(1, 2), B(0, -3) 같은 점 좌표 표기를 [점 이름, 좌표 괄호] 쌍으로. 점 좌표가 아니면 null. */
export function parsePointNotationSequence(hwpEq: string): Array<[string, string]> | null {
  const parts = splitInlineEquationOnCommas(hwpEq);
  if (!parts.length) return null;
  const parsed: Array<[string, string]> = [];
  for (const part of parts) {
    const m = POINT_NOTATION_FULL.exec(part);
    if (!m) return null;
    const [, label, coords] = m;
    const inner = coords.slice(1, -1);
    const values = balancedBraces(coords) ? splitInlineEquationOnCommas(inner) : [];
    if (values.length < 2 || values.length !== topLevelCommas(inner) + 1) return null;
    parsed.push([pyStrip(label), coords]);
  }
  return parsed;
}

/** 점 하나를 한 수식 문자열로 — 쉼표 뒤만 1/4칸(`): ('rm {A} it', '(1, -3)') → 'rm {A} it (1,`-3)'. */
export function formatPointEquation(label: string, coords: string): string {
  const values = splitInlineEquationOnCommas(pyStrip(coords).slice(1, -1));
  return `${label} (${values.join(",`")})`;
}

// ── 숫자 설정(HwpLayout) ──
export const FONT_NAME = "함초롬바탕";
export const PROBLEM_GAP_LINES = 8; // 문제 사이 빈 줄 수
export const SOLUTION_GAP_LINES = 3; // 미주 해설 사이 빈 줄 수
export const COLUMN_COUNT = 2;
export const COLUMN_GAP_MM = 8;
export const PAPER_WIDTH = 240;
export const LEFT_MARGIN = 20;
export const RIGHT_MARGIN = 20;

/** 단 하나의 너비(mm) */
export const COLUMN_WIDTH_MM = (PAPER_WIDTH - LEFT_MARGIN - RIGHT_MARGIN - COLUMN_GAP_MM) / COLUMN_COUNT;

export const MAX_IMAGE_WIDTH_RATIO = 0.95;
export const MIN_IMAGE_WIDTH_RATIO = 0.7;
export const MAX_IMAGE_HEIGHT_MM = 160.0;

export const BOGI_LABEL_TEXT = "<보  기>";
export const BOGI_LABEL_WIDTH_MM = 20;
export const BOGI_TABLE_SIDE_GAP_MM = 4;
export const BOGI_HALF_ROW_MM = 2.6;

export const TABLE_SIDE_GAP_MM = 10;
export const TABLE_MAX_COL_WIDTH_MM = 26;
export const TABLE_ROW_HEIGHT_MM = 7;

export const DISPLAY_EQ_SPLIT_MM = 92.0;
export const DISPLAY_EQ_MAX_MM = 86.0;

export const EMPTY_ENDNOTE_TEXT = "정답·해설 없음";

/** 그림을 단 너비의 [70%, 95%]로 맞춘 (가로 mm, 세로 mm). 세로는 160mm 상한이 우선. (앱 _fit_image_to_column)
 *  dpi는 그림 파일에 적힌 가로 해상도(없으면 300). */
export function fitImageToColumn(pxW: number, pxH: number, dpiX: Dpi): [number, number] {
  const col = COLUMN_WIDTH_MM;
  const maxW = col * MAX_IMAGE_WIDTH_RATIO;
  const minW = col * MIN_IMAGE_WIDTH_RATIO;
  const wMm = pxPerDpi(pxW, dpiX) * 25.4;
  const hMm = pxPerDpi(pxH, dpiX) * 25.4;
  let scale: number;
  if (wMm > maxW) scale = maxW / wMm;
  else if (wMm < minW) scale = minW / wMm;
  else scale = 1.0;
  if (hMm === 0) throw new Error("그림 세로가 0입니다");
  scale = Math.min(scale, MAX_IMAGE_HEIGHT_MM / hMm);
  return [wMm * scale, hMm * scale];
}

// ── 미주·정답 규칙 ──
export function hasEndnoteContent(p: Problem): boolean {
  return Boolean(p.answer || p.answerLatex || (p.solutionElements && p.solutionElements.length) || p.endnoteNote);
}

/** 정답·해설·안내가 있는 마지막 문제의 위치(없으면 -1). */
export function lastEndnoteIndex(problems: Problem[]): number {
  let last = -1;
  problems.forEach((p, i) => {
    if (hasEndnoteContent(p)) last = i;
  });
  return last;
}

/** 명시 설정을 우선하고, 자동일 때만 선택지 유무를 따른다. */
export function isMultipleChoiceProblem(p: Problem): boolean {
  if (p.answerMode === "multiple_choice") return true;
  if (p.answerMode === "short_answer") return false;
  return Boolean(p.choices && p.choices.length);
}

/** 객관식이고 답이 1~50 정수면 원숫자로, 아니면 입력값 그대로. */
export function formatAnswerForDisplay(answer: string, isMultipleChoice: boolean): string {
  if (!isMultipleChoice) return answer;
  const n = pyInt(answer);
  if (n === null) return answer;
  if (n >= 1 && n <= 50) return circledNumber(n);
  return answer;
}

export function isDisplayEquation(el: Element | null): boolean {
  return el !== null && el.type === "equation" && !(el.inline ?? true);
}

/** 박스 안 앞뒤의 잉여 줄바꿈 제거 */
export function trimLineBreaks(elements: Element[]): Element[] {
  let start = 0;
  let end = elements.length;
  while (start < end && elements[start].type === "line_break") start++;
  while (end > start && elements[end - 1].type === "line_break") end--;
  return elements.slice(start, end);
}

/** 박스/표 앞과 박스 뒤의 줄바꿈 제거(표 뒤 줄바꿈은 유지). */
export function normalizeBoxSpacing(elements: Element[]): Element[] {
  const out: Element[] = [];
  for (const el of elements) {
    if (el.type === "box" || el.type === "table") {
      while (out.length && out[out.length - 1].type === "line_break") out.pop();
    } else if (el.type === "line_break" && out.length && out[out.length - 1].type === "box") {
      continue;
    }
    out.push(el);
  }
  return out;
}
