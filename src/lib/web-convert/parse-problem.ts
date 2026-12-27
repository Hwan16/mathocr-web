// 결과 해석 — Claude 문제 인식 응답 → 문제 데이터(WebProblem). 웹 변환 서버 파이프라인(설계서 §2-4 5단계)이 쓴다.
//
// 원본 = 앱(부모 repo, 출시 브랜치 308f219). 줄 단위로 그대로 옮겼다:
//   - src/structure_analyzer.py  StructureAnalyzer._call_api(350-367) — 응답 글 꺼내기 → ``` 블록 벗기기 → json.loads →
//                                실패하면 _sanitize_invalid_json_escapes(26-82, LaTeX 홑 백슬래시 정리) 뒤 다시
//   - src/ocr_pipeline.py        _run_claude_stage(644-662) · _build_problem·_parse_content·_parse_table·_parse_choices(837-948) ·
//                                _strip_leading_label(179-215) · _is_retryable(151-166 — JSON 깨짐이면 Claude를 한 번 더 부름)
//   - src/latex_to_hwp.py        split_text_and_latex(69-117)
// 앱과 같은지는 parse-problem.test.ts가 확인한다 — 부모 repo `python tools/web_convert_parity/make_parse_parity.py small`이
// 앱 코드로 만든 정답(기록된 실제 응답 + 합성 경계 사례 + 해석→조립 HWPX)과 비교. **한쪽 규칙을 고치면 다른 쪽도 고칠 것.**
//
// ⚠️ 서버에서만 import 한다(웹 변환 서버 파이프라인). 성공·실패 판정이 정산 근거라 브라우저가 해석·판정하지 않는다.
//    (Next 'server-only' 표시는 붙이지 않았다 — node 시험 실행기가 그 이름을 모른다. 조립기 lib/hwpx와 같은 사정.)
//
// Python과 같게 하려고 둔 것:
//   - JSON 읽기는 JSON.parse가 아니라 Python json.loads를 그대로 흉내 낸 pyJsonLoads — NaN·Infinity·-Infinity를 받고
//     (JSON.parse는 거절), 토큰 사이 공백은 ' \t\n\r'만, 문자열 안 날 제어 문자는 거절.
//   - 공백 벗기기·\s·\d는 Python 기준(lib/hwpx/py.ts) — JS trim·\s와 달리 \x1c-\x1f·\x85는 공백, ﻿(BOM)는 글자.
//     (lib/latex-to-hwp.ts의 splitTextAndLatex는 JS \s로 벗겨 이 차이가 있어 여기서는 Python 그대로 옮긴 판을 쓴다.)
//   - 참·거짓과 순회는 Python 규칙: 빈 배열·빈 객체는 거짓, NaN은 참, 글은 글자 단위·객체는 키 단위로 돈다.
//   - 앱이 예외로 실패하는 입력은 같은 예외 이름(pyType)과 같은 재시도 여부(retryable)로 실패한다.
//
// 앱과 일부러 다른 곳(대조 정답에서 빼고 단위 시험으로 고정 — 기록된 실제 응답에서는 0건, 큰 세트로 확인):
//   - 글(text) 값이 글이 아니고 거짓(null·0·false·[]·{})일 때: 앱은 그 값을 글 자리에 그대로 두었다가 한글 파일을 만들 때 문서
//     전체가 실패한다(hwpx_writer ensure_space_after_comma(None)). 웹은 그 문제만 실패(TypeError, 재시도 안 함).
//   - 수식 값이 글·null이 아닐 때: 거짓이면 앱은 빈 수식(문서상 null과 같음) → 웹은 null. 참이면 앱은 조립 때 문서 전체가
//     실패 → 웹은 그 문제만 실패.
//   - 보기 번호(label)가 글이 아닐 때: 앱은 str()로 찍는다 → 웹은 그 문제만 실패.
//   - JSON이 아주 깊게(900단 넘게) 중첩될 때: Python RecursionError(재시도 안 함)처럼 실패로 보되, Python의 정확한 한도는
//     실행 환경마다 달라 맞추지 않는다.
//
// 서버가 쓰는 법(설계서 §2-4): text = claudeResponseText(responsePayload(run)) → parseProblemResponse(text, 번호).
// 실패가 isRetryableParseError면(앱도 Claude를 다시 부르는 경우 — JSON 깨짐 등) 남은 시간이 넉넉할 때 한 번 더 부르고,
// 그래도 실패하면 그 문제는 실패다(앱 classify_ocr_failure의 'other' = 웹 reason "unreadable", retryable:false).

import { PY_S, pyIsAlpha, pyLstrip, pyRstrip, pyStrip } from "../hwpx/py.ts";
import type { TextElement, WebChoice, WebElement, WebProblem, WebTableElement } from "./types.ts";

// ── 실패 ──

/** 앱이 같은 입력에서 내는 Python 예외 이름 */
export type PyErrorType =
  | "JSONDecodeError"
  | "KeyError"
  | "IndexError"
  | "TypeError"
  | "AttributeError"
  | "RuntimeError"
  | "RecursionError";

export class ProblemParseError extends Error {
  readonly pyType: PyErrorType;
  /** 앱이 이 실패에서 Claude를 한 번 더 부르는가(앱 _is_retryable — JSON 깨짐·응답 모양 이상·API 오류) */
  readonly retryable: boolean;

  constructor(pyType: PyErrorType, message: string, retryable = false) {
    super(message);
    this.name = "ProblemParseError";
    this.pyType = pyType;
    this.retryable = retryable;
  }
}

/** 'JSON 깨짐' 판정 — 앱이라면 Claude를 한 번 더 불렀을 실패인가 */
export function isRetryableParseError(e: unknown): boolean {
  return e instanceof ProblemParseError && e.retryable;
}

// ── Python 값 다루기 ──

/** Python json.loads가 돌려주는 값(dict는 프로토타입 없는 객체) */
export type PyJson = null | boolean | number | string | PyJson[] | PyDict;
export interface PyDict {
  [key: string]: PyJson;
}

const isDict = (v: unknown): v is PyDict => typeof v === "object" && v !== null && !Array.isArray(v);

function pyTypeName(v: unknown): string {
  if (v === null || v === undefined) return "NoneType";
  if (typeof v === "boolean") return "bool";
  if (typeof v === "number") return Number.isInteger(v) ? "int" : "float";
  if (typeof v === "string") return "str";
  if (Array.isArray(v)) return "list";
  return "dict";
}

/** Python bool(v) */
function pyTruthy(v: PyJson): boolean {
  if (v === null) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0; // NaN은 참
  if (typeof v === "string" || Array.isArray(v)) return v.length > 0;
  return Object.keys(v).length > 0;
}

/** Python `for x in v` — 리스트는 항목, 글은 글자(코드 포인트), dict는 키. 그 밖은 TypeError */
function pyIter(v: PyJson): PyJson[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") return Array.from(v);
  if (isDict(v)) return Object.keys(v);
  throw new ProblemParseError("TypeError", `'${pyTypeName(v)}' object is not iterable`);
}

/** Python dict.get(key, default) */
function get(d: PyDict, key: string, dflt: PyJson): PyJson {
  return Object.hasOwn(d, key) ? d[key] : dflt;
}

/** 항목에 .get을 부르는 자리 — dict가 아니면 AttributeError */
function asDict(v: PyJson): PyDict {
  if (!isDict(v)) throw new ProblemParseError("AttributeError", `'${pyTypeName(v)}' object has no attribute 'get'`);
  return v;
}

// ── Python json.loads ──

const JSON_ESCAPES = new Map([
  ['"', '"'],
  ["\\", "\\"],
  ["/", "/"],
  ["b", "\b"],
  ["f", "\f"],
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
]);
const JSON_NUMBER = /-?(?:0|[1-9][0-9]*)(\.[0-9]+)?([eE][-+]?[0-9]+)?/y;
const HEX4 = /^[0-9a-fA-F]{4}$/;
const MAX_JSON_DEPTH = 900;

/** Python json.loads(s) (str 입력, 기본 설정) — 실패하면 JSONDecodeError(재시도 대상). */
export function pyJsonLoads(s: string): PyJson {
  let depth = 0;
  const fail = (msg: string, pos: number): never => {
    throw new ProblemParseError("JSONDecodeError", `${msg}: char ${pos}`, true);
  };
  const skipWs = (i: number) => {
    while (i < s.length) {
      const c = s.charCodeAt(i);
      if (c !== 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) break;
      i++;
    }
    return i;
  };
  const enter = () => {
    if (++depth > MAX_JSON_DEPTH) {
      throw new ProblemParseError("RecursionError", "maximum recursion depth exceeded while decoding a JSON document");
    }
  };

  // i = 여는 따옴표 다음
  const scanString = (start: number): [string, number] => {
    let out = "";
    let chunk = start;
    let i = start;
    for (;;) {
      if (i >= s.length) fail("Unterminated string starting at", start - 1);
      const c = s.charCodeAt(i);
      if (c === 0x22) return [out + s.slice(chunk, i), i + 1];
      if (c === 0x5c) {
        out += s.slice(chunk, i);
        const e = s[i + 1];
        if (e === undefined) fail("Unterminated string starting at", start - 1);
        if (e === "u") {
          const hex = s.slice(i + 2, i + 6);
          if (!HEX4.test(hex)) fail("Invalid \\uXXXX escape", i + 1);
          out += String.fromCharCode(parseInt(hex, 16)); // 서로게이트 짝은 이어 붙이면 Python과 같은 글이 된다
          i += 6;
        } else {
          const m = JSON_ESCAPES.get(e);
          if (m === undefined) fail("Invalid \\escape", i);
          out += m;
          i += 2;
        }
        chunk = i;
        continue;
      }
      if (c < 0x20) fail("Invalid control character at", i);
      i++;
    }
  };

  const scanValue = (i: number): [PyJson, number] => {
    switch (s[i]) {
      case '"':
        return scanString(i + 1);
      case "{":
        return scanObject(i + 1);
      case "[":
        return scanArray(i + 1);
      case "n":
        if (s.startsWith("null", i)) return [null, i + 4];
        break;
      case "t":
        if (s.startsWith("true", i)) return [true, i + 4];
        break;
      case "f":
        if (s.startsWith("false", i)) return [false, i + 5];
        break;
      case "N":
        if (s.startsWith("NaN", i)) return [NaN, i + 3];
        break;
      case "I":
        if (s.startsWith("Infinity", i)) return [Infinity, i + 8];
        break;
      case "-":
        if (s.startsWith("-Infinity", i)) return [-Infinity, i + 9];
        break;
    }
    JSON_NUMBER.lastIndex = i;
    const m = i < s.length ? JSON_NUMBER.exec(s) : null;
    if (!m) return fail("Expecting value", i);
    // Python: 소수점·지수가 있으면 float, 없으면 int
    return [m[1] || m[2] ? parseFloat(m[0]) : Number(m[0]), i + m[0].length];
  };

  const scanObject = (i: number): [PyDict, number] => {
    enter();
    const obj: PyDict = Object.create(null);
    i = skipWs(i);
    if (s[i] === "}") {
      depth--;
      return [obj, i + 1];
    }
    for (;;) {
      if (s[i] !== '"') fail("Expecting property name enclosed in double quotes", i);
      const [key, afterKey] = scanString(i + 1);
      i = skipWs(afterKey);
      if (s[i] !== ":") fail("Expecting ':' delimiter", i);
      const [value, afterValue] = scanValue(skipWs(i + 1));
      obj[key] = value; // 같은 키가 또 오면 뒤 값(Python dict와 같음)
      i = skipWs(afterValue);
      if (s[i] === "}") {
        depth--;
        return [obj, i + 1];
      }
      if (s[i] !== ",") fail("Expecting ',' delimiter", i);
      i = skipWs(i + 1);
    }
  };

  const scanArray = (i: number): [PyJson[], number] => {
    enter();
    const arr: PyJson[] = [];
    i = skipWs(i);
    if (s[i] === "]") {
      depth--;
      return [arr, i + 1];
    }
    for (;;) {
      const [value, after] = scanValue(i);
      arr.push(value);
      i = skipWs(after);
      if (s[i] === "]") {
        depth--;
        return [arr, i + 1];
      }
      if (s[i] !== ",") fail("Expecting ',' delimiter", i);
      i = skipWs(i + 1);
    }
  };

  const [value, end] = scanValue(skipWs(0));
  const rest = skipWs(end);
  if (rest !== s.length) fail("Extra data", rest);
  return value;
}

// ── 응답 글 꺼내기 ──

/** 앱 _call_api의 `data["content"][0]["text"]`(+ 앞의 `"error" in data` 확인). payload = 서버가 돌려주는 응답 본문 객체. */
export function claudeResponseText(payload: unknown): string {
  if (!isDict(payload)) {
    throw new ProblemParseError("TypeError", `응답 본문이 객체가 아님(${pyTypeName(payload)})`);
  }
  if (Object.hasOwn(payload, "error")) {
    // 앱: RuntimeError("Claude API 오류: …") — 메시지에 'API 오류'가 있어 재시도
    throw new ProblemParseError("RuntimeError", "Claude API 오류", true);
  }
  if (!Object.hasOwn(payload, "content")) throw new ProblemParseError("KeyError", "'content'", true);
  const content = payload.content;
  let first: PyJson;
  if (Array.isArray(content) || typeof content === "string") {
    if (!content.length) throw new ProblemParseError("IndexError", "content[0] — 비어 있음", true);
    first = content[0]; // 글이면 첫 글자(다음 줄에서 TypeError — 앱도 'str'['text'])
  } else if (isDict(content)) {
    throw new ProblemParseError("KeyError", "0", true); // dict[0] — JSON 객체의 키는 글이라 없다
  } else {
    throw new ProblemParseError("TypeError", `'${pyTypeName(content)}' object is not subscriptable`);
  }
  if (!isDict(first)) throw new ProblemParseError("TypeError", `content[0]이 객체가 아님(${pyTypeName(first)})`);
  if (!Object.hasOwn(first, "text")) throw new ProblemParseError("KeyError", "'text'", true);
  const text = first.text;
  if (typeof text === "string") return text;
  // 앱은 이어서 `"```json" in text` → text.strip()을 부른다: 리스트·dict는 strip이 없어 AttributeError, 그 밖은 `in`에서 TypeError
  if (Array.isArray(text) || isDict(text)) {
    throw new ProblemParseError("AttributeError", `'${pyTypeName(text)}' object has no attribute 'strip'`);
  }
  throw new ProblemParseError("TypeError", `argument of type '${pyTypeName(text)}' is not iterable`);
}

/** 앱 _call_api: ```json 블록(없으면 ``` 블록)의 첫 블록 안만 남기고 Python strip */
export function extractJsonText(responseText: string): string {
  let t = responseText;
  if (t.includes("```json")) t = t.split("```json")[1].split("```")[0];
  else if (t.includes("```")) t = t.split("```")[1].split("```")[0];
  return pyStrip(t);
}

const HEX_DIGITS = "0123456789abcdefABCDEF";
const JSON_CONTROL_BUT_LATEX_PREFIX = "bfnrt";

/** 앱 _sanitize_invalid_json_escapes — JSON 글 안의 LaTeX 홑 백슬래시를 두 개로. Python처럼 코드 포인트 단위로 본다.
 *  - \\ \" \/ 그대로 · \uXXXX 그대로
 *  - \b \f \n \r \t 다음이 글자(Python isalpha)면 LaTeX 명령(\frac·\neq…)으로 보고 두 개로, 아니면 JSON 제어 문자로 그대로
 *  - 그 밖의 \X(\leq·\alpha·\mid…)와 끝에 매달린 \ 는 두 개로 */
export function sanitizeInvalidJsonEscapes(text: string): string {
  const cp = Array.from(text);
  const n = cp.length;
  const out: string[] = [];
  let i = 0;
  while (i < n) {
    const ch = cp[i];
    if (ch !== "\\") {
      out.push(ch);
      i++;
      continue;
    }
    if (i + 1 >= n) {
      out.push("\\\\");
      i++;
      continue;
    }
    const nxt = cp[i + 1];
    if (nxt === '"' || nxt === "\\" || nxt === "/") {
      out.push(ch, nxt);
      i += 2;
      continue;
    }
    if (nxt === "u" && i + 5 < n && cp.slice(i + 2, i + 6).every((c) => HEX_DIGITS.includes(c))) {
      out.push(...cp.slice(i, i + 6));
      i += 6;
      continue;
    }
    if (JSON_CONTROL_BUT_LATEX_PREFIX.includes(nxt)) {
      const after = i + 2 < n ? cp[i + 2] : "";
      out.push(after !== "" && pyIsAlpha(after) ? "\\\\" : "\\", nxt);
      i += 2;
      continue;
    }
    out.push("\\\\", nxt);
    i += 2;
  }
  return out.join("");
}

/** 앱 _call_api 뒷부분: 응답 글 → 해석된 JSON(dict). 여기서 난 실패의 재시도 여부는 앱 _is_retryable과 같다. */
export function parseAnalysis(responseText: string): PyDict {
  const jsonText = extractJsonText(responseText);
  let result: PyJson;
  try {
    result = pyJsonLoads(jsonText);
  } catch (e) {
    if (!(e instanceof ProblemParseError && e.pyType === "JSONDecodeError")) throw e;
    // Claude가 LaTeX 백슬래시를 잘못 적은 경우 — 정리 후 한 번 더(여기서도 실패하면 JSONDecodeError)
    result = pyJsonLoads(sanitizeInvalidJsonEscapes(jsonText));
  }
  // 앱은 여기서 result["_usage"] = … 를 넣는다 — dict가 아니면 TypeError(재시도 안 함)
  if (!isDict(result)) {
    throw new ProblemParseError("TypeError", `'${pyTypeName(result)}' object does not support item assignment`);
  }
  return result;
}

// ── 글 속 LaTeX 떼기(앱 split_text_and_latex) ──

const LATEX_CMD = /\\[a-zA-Z]+/;
const HANGUL = /^[가-힣]$/;

type Segment = ["text" | "math", string];

function splitTextAndLatex(value: string): Segment[] {
  if (!value || !LATEX_CMD.test(value)) return [["text", value]];
  const runs: Array<[boolean, string]> = [];
  for (const ch of value) {
    const isH = HANGUL.test(ch);
    if (runs.length && runs[runs.length - 1][0] === isH) runs[runs.length - 1][1] += ch;
    else runs.push([isH, ch]);
  }
  const segs: Segment[] = [];
  for (const [isH, run] of runs) {
    if (!isH && LATEX_CMD.test(run)) {
      const lead = run.slice(0, run.length - pyLstrip(run).length);
      const trail = run.slice(pyRstrip(run).length);
      if (lead) segs.push(["text", lead]);
      segs.push(["math", pyStrip(run)]);
      if (trail) segs.push(["text", trail]);
    } else {
      segs.push(["text", run]);
    }
  }
  const merged: Segment[] = [];
  for (const [kind, text] of segs) {
    const last = merged[merged.length - 1];
    if (kind === "text" && last && last[0] === "text") last[1] += text;
    else merged.push([kind, text]);
  }
  return merged.filter(([k, t]) => k === "math" || t !== "");
}

// ── 문제 데이터 만들기(앱 _parse_content·_parse_table·_parse_choices·_strip_leading_label·_build_problem) ──

/** 글 값 — 글만(앱과 일부러 다른 곳: 머리말) */
function textValue(v: PyJson): string {
  if (typeof v === "string") return v;
  throw new ProblemParseError("TypeError", `글 자리에 ${pyTypeName(v)} — expected string`);
}

/** 수식 값 — 글은 그대로, null·거짓은 null(앱: 빈 수식), 그 밖은 실패(앱과 일부러 다른 곳: 머리말) */
function mathValue(v: PyJson): string | null {
  if (typeof v === "string") return v;
  if (!pyTruthy(v)) return null;
  throw new ProblemParseError("TypeError", `수식 자리에 ${pyTypeName(v)}`);
}

/** 앱 _parse_content — content 배열 → 요소. allowBox=false면 박스는 내용만, 표는 행별 글로 평탄화
 *  (해설·객관식 보기·박스·표 칸처럼 박스가 올 수 없는 자리). */
export function parseContent(contentList: PyJson, allowBox = true): WebElement[] {
  const elements: WebElement[] = [];
  for (const raw of pyIter(contentList)) {
    const item = asDict(raw);
    const itemType = get(item, "type", "text");
    const value = get(item, "value", "");
    if (itemType === "text") {
      // 안전망: 인라인 수식이 text로 와서 \frac 같은 LaTeX가 글로 남은 경우 수식 조각을 떼어 낸다(앱과 같음)
      for (const [kind, seg] of splitTextAndLatex(textValue(value))) {
        elements.push(kind === "math" ? { type: "equation", content: "", inline: true, latex: seg } : { type: "text", content: seg });
      }
    } else if (itemType === "math_inline" || itemType === "math_block") {
      elements.push({ type: "equation", content: "", inline: itemType === "math_inline", latex: mathValue(value) });
    } else if (itemType === "line_break") {
      elements.push({ type: "line_break" });
    } else if (itemType === "box") {
      const content = get(item, "content", []);
      const inner = parseContent(pyTruthy(content) ? content : [], false);
      if (!inner.length) continue; // 빈 박스는 무시
      if (!allowBox) {
        elements.push(...inner); // 중첩·허용 안 되는 자리는 평탄화
        continue;
      }
      const kind = get(item, "box_kind", "condition");
      elements.push({ type: "box", kind: kind === "condition" || kind === "bogi" ? kind : "condition", elements: inner });
    } else if (itemType === "table") {
      const table = parseTable(item);
      if (table === null) continue;
      if (allowBox) {
        elements.push(table);
        continue;
      }
      // 표가 올 수 없는 자리는 행 단위 글로 평탄화
      table.rows.forEach((row, ri) => {
        if (ri > 0) elements.push({ type: "line_break" });
        row.forEach((cell, ci) => {
          if (ci > 0) elements.push({ type: "text", content: "  " });
          elements.push(...cell);
        });
      });
    }
  }
  return elements;
}

/** 앱 _parse_table — 칸은 content 배열이 정상이지만 글·객체 하나도 받는다. 행마다 최대 열 수에 맞춰 빈 칸으로 채움. */
function parseTable(item: PyDict): WebTableElement | null {
  const rows: WebElement[][][] = [];
  const rowsValue = get(item, "rows", []);
  for (const row of pyIter(pyTruthy(rowsValue) ? rowsValue : [])) {
    if (!Array.isArray(row)) continue;
    const cells: WebElement[][] = [];
    for (let cell of row) {
      if (typeof cell === "string") cell = [{ type: "text", value: cell }];
      else if (isDict(cell)) cell = [cell];
      cells.push(Array.isArray(cell) ? parseContent(cell, false) : []);
    }
    if (cells.length) rows.push(cells);
  }
  // 내용이 하나도 없는 표는 무시
  if (!rows.length || !rows.some((row) => row.some((cell) => cell.length > 0))) return null;
  const nCols = Math.max(...rows.map((row) => row.length));
  for (const row of rows) while (row.length < nCols) row.push([]);
  return { type: "table", rows };
}

/** 앱 _parse_choices — 보기 안에는 박스가 올 수 없어 평탄화 */
function parseChoices(choicesList: PyJson): WebChoice[] {
  return pyIter(choicesList).map((raw) => {
    const item = asDict(raw);
    const label = get(item, "label", "");
    if (typeof label !== "string") throw new ProblemParseError("TypeError", `보기 번호가 ${pyTypeName(label)}`);
    return { label, elements: parseContent(get(item, "content", []), false) };
  });
}

// 맨 앞의 "[서답형 3]" 같은 유형 라벨 — 앱이 문제 번호를 따로 붙이므로 지운다(앱 _LEADING_LABEL_RE, Python \s·\d 기준)
const LEADING_LABEL = new RegExp(
  `^${PY_S}*[\\[【]${PY_S}*(?:서답형|서술형|단답형|논술형|주관식|객관식|선택형)` +
    `(?:${PY_S}*문제)?${PY_S}*\\p{Nd}*${PY_S}*[\\]】]${PY_S}*`,
  "u",
);

/** 앱 _strip_leading_label — content 맨 앞의 '[서답형 N]' 라벨을 지운다(앞 줄바꿈도 정리) */
function stripLeadingLabel(elements: WebElement[]): WebElement[] {
  let i = 0;
  while (i < elements.length && elements[i].type === "line_break") i++;
  if (i >= elements.length || elements[i].type !== "text") return elements;
  const el = elements[i] as TextElement;
  const text = el.content || "";
  const stripped = text.replace(LEADING_LABEL, "");
  if (stripped === text) return elements;
  if (pyStrip(stripped)) return [{ ...el, content: stripped }, ...elements.slice(i + 1)];
  // 라벨만 있던 요소 → 지우고 바로 뒤 줄바꿈도 함께
  let j = i + 1;
  while (j < elements.length && elements[j].type === "line_break") j++;
  return elements.slice(j);
}

/** 앱 _build_problem — 해석된 JSON → 문제 하나(정답 칸은 비워 둔다: 정답·그림은 호출부가 채운다) */
export function buildProblem(analysis: PyDict, number: number): WebProblem {
  const elements = stripLeadingLabel(parseContent(get(analysis, "content", [])));
  const choices = parseChoices(get(analysis, "choices", []));
  return {
    number,
    elements,
    choices,
    answer: null,
    answerLatex: null,
    answerMode: "auto",
    solutionElements: [],
    endnoteNote: null,
  };
}

/** 앱 _run_claude_stage의 기록 줄 `len(analysis.get(k, []) or [])` — 길이가 없는 참 값(숫자·true)이면 TypeError */
function checkLoggedLength(analysis: PyDict, key: string): void {
  const v = get(analysis, key, []);
  if (!pyTruthy(v) || typeof v === "string" || Array.isArray(v) || isDict(v)) return;
  throw new ProblemParseError("TypeError", `object of type '${pyTypeName(v)}' has no len()`);
}

/** 응답 글(Claude가 쓴 글 그대로) → 문제 하나. 실패하면 ProblemParseError(앱과 같은 예외 이름·재시도 여부). */
export function parseProblemResponse(responseText: string, number: number): WebProblem {
  const analysis = parseAnalysis(responseText);
  checkLoggedLength(analysis, "content");
  checkLoggedLength(analysis, "choices");
  return buildProblem(analysis, number);
}

/** 서버 응답 본문(content 블록 배열) → 문제 하나 */
export function parseProblemPayload(payload: unknown, number: number): WebProblem {
  return parseProblemResponse(claudeResponseText(payload), number);
}
