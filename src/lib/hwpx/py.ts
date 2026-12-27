// Python 동작을 그대로 흉내 내는 작은 도구 — 앱(Python)과 한 글자도 다르지 않게 하려고 둔다.
//
// JS와 Python이 다르게 동작해 결과가 갈릴 수 있는 곳(대조 시험으로 잡는다):
//   - 정규식 \s·\w·\d·\b: Python(str 패턴)은 유니코드 기준, JS는 \w·\d·\b가 ASCII 기준이고 \s의 범위가 조금 다르다.
//   - round(): Python은 '짝수 쪽 반올림'(2.5 → 2), JS Math.round는 올림(2.5 → 3).
//   - sum(): Python 3.12+는 실수 합을 Neumaier 보정 합으로 더한다(그냥 차례로 더한 값과 끝자리가 다를 수 있다).
//   - int(): 앞뒤 공백·부호·밑줄(1_0)·유니코드 숫자(５)를 받는다.

/** Python str.isspace()·정규식 \s가 공백으로 보는 글자(문자 집합 안에 넣는 본문). JS \s와 달리 \x1c-\x1f·\x85를
 *  넣고 \ufeff는 뺀다. */
export const PY_WS = "\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
/** Python 정규식 \s 대신 (u 플래그와 함께) */
export const PY_S = `[${PY_WS}]`;
/** Python 정규식 \w 대신 (u 플래그와 함께) */
export const PY_W = "[\\p{L}\\p{N}_]";
/** Python `\b단어` 의 앞 경계(단어가 글자로 시작할 때) */
export const PY_B_BEFORE = `(?<!${PY_W})`;
/** Python `단어\b` 의 뒤 경계(단어가 글자로 끝날 때) */
export const PY_B_AFTER = `(?!${PY_W})`;

const LEADING_WS = new RegExp(`^${PY_S}+`, "u");
const TRAILING_WS = new RegExp(`${PY_S}+$`, "u");

/** Python str.strip() (인자 없음) */
export function pyStrip(s: string): string {
  return s.replace(LEADING_WS, "").replace(TRAILING_WS, "");
}

export function pyLstrip(s: string): string {
  return s.replace(LEADING_WS, "");
}

export function pyRstrip(s: string): string {
  return s.replace(TRAILING_WS, "");
}

/** Python str.strip(chars) — 양끝에서 chars에 든 글자를 모두 벗긴다 */
export function pyStripChars(s: string, chars: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && chars.includes(s[start])) start++;
  while (end > start && chars.includes(s[end - 1])) end--;
  return s.slice(start, end);
}

/** Python round(x) (정수로) — 정확히 .5면 짝수 쪽 */
export function pyRound(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

/** Python 3.12+ sum(실수들) — 시작값 정수 0, 첫 실수부터 Neumaier 보정 합(CPython builtin_sum_impl) */
export function pySum(xs: number[]): number {
  if (xs.length === 0) return 0;
  let f = xs[0];
  let c = 0;
  for (let i = 1; i < xs.length; i++) {
    const x = xs[i];
    const t = f + x;
    if (Math.abs(f) >= Math.abs(x)) c += f - t + x;
    else c += x - t + f;
    f = t;
  }
  if (c !== 0 && Number.isFinite(c)) f += c;
  return f;
}

/** Python 문자열 길이(코드 포인트 수). JS .length는 UTF-16 단위라 그림 문자 등에서 다르다 */
export function pyLen(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

const ONE_SPACE = new RegExp(`^${PY_S}$`, "u");
const ONE_LETTER = /^\p{L}$/u;

/** Python str.isspace() — 글자 하나(코드 포인트) */
export function pyIsSpace(ch: string): boolean {
  return ONE_SPACE.test(ch);
}

/** Python str.isalpha() — 글자 하나. 유니코드 일반 분류 L(Lu·Ll·Lt·Lm·Lo) */
export function pyIsAlpha(ch: string): boolean {
  return ONE_LETTER.test(ch);
}

/** Python isdigit()이 참이지만 10진 숫자(Nd, 정규식 \d)는 아닌 글자(위첨자 ²·원 숫자 ① 등) — Python 3.13(유니코드 15.1)에서
 *  뽑은 128자. JS 정규식에는 이 분류(Numeric_Type=Digit)가 없어 목록으로 둔다. */
const DIGIT_NOT_DECIMAL: ReadonlyArray<readonly [number, number]> = [
  [0xb2, 0xb3], [0xb9, 0xb9], [0x1369, 0x1371], [0x19da, 0x19da], [0x2070, 0x2070], [0x2074, 0x2079],
  [0x2080, 0x2089], [0x2460, 0x2468], [0x2474, 0x247c], [0x2488, 0x2490], [0x24ea, 0x24ea], [0x24f5, 0x24fd],
  [0x24ff, 0x24ff], [0x2776, 0x277e], [0x2780, 0x2788], [0x278a, 0x2792], [0x10a40, 0x10a43], [0x10e60, 0x10e68],
  [0x11052, 0x1105a], [0x1f100, 0x1f10a],
];

/** Python str.isdigit() — 글자 하나. 10진 숫자(Nd) + 위 목록 */
export function pyIsDigit(ch: string): boolean {
  if (ND.test(ch)) return true;
  const cp = ch.codePointAt(0);
  if (cp === undefined) return false;
  return DIGIT_NOT_DECIMAL.some(([a, b]) => cp >= a && cp <= b);
}

const ND = /^\p{Nd}$/u;
const PY_INT_RE = /^[+-]?\p{Nd}+(?:_\p{Nd}+)*$/u;

/** 유니코드 10진 숫자 한 글자의 값. 10진 숫자는 0~9가 이어진 묶음으로만 들어 있다(유니코드 안정성 규칙) —
 *  이어진 숫자 구간의 첫 글자부터 센 위치를 10으로 나눈 나머지가 값이다. */
function digitValue(ch: string): number {
  const cp = ch.codePointAt(0)!;
  let start = cp;
  while (ND.test(String.fromCodePoint(start - 1))) start--;
  return (cp - start) % 10;
}

/** Python int(s) (10진). 못 읽으면 null(Python ValueError 자리) */
export function pyInt(s: string): number | null {
  const t = pyStrip(s);
  if (!PY_INT_RE.test(t)) return null;
  let sign = 1;
  let body = t;
  if (body[0] === "+" || body[0] === "-") {
    if (body[0] === "-") sign = -1;
    body = body.slice(1);
  }
  let n = 0;
  for (const ch of body) {
    if (ch === "_") continue;
    n = n * 10 + digitValue(ch);
  }
  return sign * n;
}
