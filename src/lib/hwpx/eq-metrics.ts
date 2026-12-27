// 한/글 수식 크기 계산기 — 수식 문장(script)에서 한/글이 화면 배치에 쓰는 (폭, 높이, 기준선)을 한/글 없이 계산한다.
//
// 앱 `src/hwp_eq_metrics.py`를 줄 단위로 옮긴 것이다. **같은 입력이면 같은 숫자**를 내야 하고(eq-metrics.test.ts 가
// 앱이 낸 값 eq-metrics.parity.json 과 100% 대조), **한쪽 규칙을 고치면 다른 쪽도 같이 고치고 표본을 다시 만들 것**
// (부모 repo `python tools/eq_metrics/export_samples.py <이 repo>/src/lib/hwpx/eq-metrics.parity.json`).
//
// 왜 필요한가: HWPX 수식의 `<hp:sz>`를 0으로 비워 두면 한/글이 문서를 '화면'에서 열 때 크기를 다시 계산하지 않고
// 0 그대로 써서 수식이 글자·다음 줄과 겹친다(PDF로 저장할 때만 다시 계산된다 — 2026-12-13 실측). 그래서 한/글이
// 수식을 그릴 때 내는 숫자를 똑같이 계산해 넣는다. 표(eq-tables.ts)는 한/글 COM 실측으로 자동 생성한 것이다.
//
// 단위: 한글단위(1/7200 인치). baseUnit 1000 = 글자 크기 10pt = 1000. baseLine 은 위쪽에서 기준선까지가 전체 높이의 몇 %인지(정수).
// 못 알아보는 문장은 0 대신 '크게 잡는 쪽'으로 어림한다(겹치는 것보다 빈칸이 낫다).
// 브라우저에서도 쓰므로 node 전용 모듈을 들이지 않는다(index.ts 머리말 참고).

import { EQ_CLASSES, EQ_FONTS, type EqWordInfo } from "./eq-tables.ts";

export type EqFontName = "HancomEQN" | "HYhwpEQ";

export interface EqMetrics {
  width: number;
  height: number;
  baseLine: number;
}

// ── 세로 상수 (level 0 = 본문, 한/글 실측) ──
const A0 = 842.5; // 보통 글자 상자: 기준선 위
const D0 = 132.5; // 아래 (합 975)
const SPC_A = 860.0; // 띄어쓰기·rm/it·빈 자리 상자 (합 1000)
const SPC_D = 140.0;
const VS = [1.0, 0.7, 0.5, 0.41]; // level별 세로 축척
const FRAC_GAP = 300.0; // 분수: 위아래 사이 300
const FRAC_AXIS = 360.0; // 기준선은 분수선 아래 360
const SQRT_TOP = 148.0; // 근호: 내용 위로 148
const DECOR_TOP = 195.0; // 위줄·벡터·모자 등: 내용 위로 195
const ARCH_TOP = 260.0; // 호(arch): 위로 195 + 아래로 65
const SUP_MIN = 348.0; // 위첨자: 첨자 아래끝이 기준선 위 max(348, 바탕 위끝 − 515.5)
const SUP_BASE = 515.5;
const EMPTY_BASE_A = 690.0; // 맨 앞 빈 묶음 `{}_{n}`의 바탕 상자(앞 요소가 없을 때만)
const EMPTY_BASE_D = 120.0;
const SUB_DROP = 202.0; // 아래첨자: 바탕 아래끝에서 202 더 내림
const SUB_KA = 0.72; // 아래첨자 상자가 보통 크기보다 위·아래로 큰 만큼의 반영 비율(실측 회귀)
const SUB_KD = 1.17;
const ROW_GAP = 150.0; // 행렬 행 사이
const LINE_GAP = 100.0; // 줄바꿈(#) 줄 사이
const MATRIX_AXIS = 357.0; // 행렬 기준선 = 중앙 + 357
const LIM_K = 0.989; // 큰 연산자 위아래 한도 상자 높이 보정
const MAX_LEVEL = 3;
const MAX_DEPTH = 100; // 구문 중첩 한도(묶음 하나가 2단계) — 넘으면 못 알아본 문장으로 보고 크게 어림한다(파이썬과 같게 동작하도록)
const DOT_W = 525.0;

const STRUCT_BASES = new Set(["sqrt", "root", "decor", "bold"]); // 이 바탕 뒤의 첨자는 뒤 간격이 0(STRUCT)
// 구조 낱말(표에 폭이 없고 엔진이 직접 계산)
const STRUCT_KW = (
  "over atop sqrt root of left right LEFT RIGHT matrix pmatrix bmatrix dmatrix cases eqalign pile lpile rpile cpile " +
  "overline underline bar hat tilde vec dyad dot ddot arch acute grave check rm it bold sub sup"
).split(" ");
const DECOR_WIDE = new Set(["overline", "underline", "bar", "vec", "dyad"]); // 폭 + 장식 여백
const DECOR_NARROW = new Set(["hat", "tilde", "check", "arch"]); // 폭 = max(내용, 모자 폭 600)
const DECOR_DOT = new Set(["dot", "ddot", "acute", "grave"]); // 폭 = max(내용, 점 폭 525)
const LIMIT_OPS = new Set([
  "sum", "prod", "coprod", "lim", "Lim", "limsup", "liminf", "bigcup", "bigcap", "bigoplus", "bigotimes",
  "bigsqcup", "bigvee", "bigwedge",
]);
const INT_OPS = new Set(["int", "oint"]);
const MATRIX_KW = new Set(["matrix", "pmatrix", "bmatrix", "dmatrix", "cases", "eqalign", "pile", "lpile", "rpile", "cpile"]);
const MATRIX_BRACKET: Record<string, [string, string]> = { pmatrix: ["(", ")"], bmatrix: ["[", "]"], dmatrix: ["|", "|"] };
const ROOT_IDX_EXTRA: Record<string, number> = { HancomEQN: 508.0, HYhwpEQ: 845.0 };
// 본문이 높아지면 폭이 늘어나는 괄호들: 폭 = max(기본 폭, 본문 높이 ÷ 4 의 정수 부분)(실측: 높이 975~11,850, 두 글꼴).
// 둥근·모난·세로선 괄호와 pmatrix·bmatrix·dmatrix·cases의 괄호는 높이와 상관없이 폭이 일정하다.
const TALL_BRACKETS = new Set(["lbrace", "rbrace", "langle", "rangle", "lfloor", "rfloor", "lceil", "rceil", "<", ">"]);
// 구분 기호 자리에 온 한 글자(영문·숫자·기호)의 폭은 한/글로 잰 표(consts.delim1)에서 읽는다.
// 표에 없는 낱말(sin·rarrow·forall·`<=` 같은 여러 글자 낱말)은 그 낱말 자신의 폭을 [DELIM_MIN, DELIM_MAX]로 눌러 쓴다.
const DELIM_MIN = 525.0;
const DELIM_MAX = 1050.0;
const OP_DELIM_EXTRA = 225.0; // 연산자·관계 기호 낱말이 구분 기호가 되면 앞뒤 여백이 폭에 들어간다(+ 825→1050)
const DELIM1_KINDS = new Set(["space", "chars", "num", "op", "nl", "amp"]);
// box{…}: 내용 폭 + 105, 위로 80·아래로 115 더 나온다(중첩해도 같은 만큼씩 — 실측). 빈 box는 내용 폭을 525로 본다.
const BOX_PAD = 105.0;
const BOX_TOP = 80.0;
const BOX_BOT = 115.0;
const BOX_EMPTY_W = 525.0;
// overbrace{…}^{…}: 내용 폭(최소 3150) + 첨자 폭, 내용 위로 341 더 나오고 첨자는 보통 첨자 규칙을 따른다(실측).
// underbrace{…}_{…}: 내용을 한 단계 작게(level+1) 놓고 첨자는 두 단계 작게(level+2), 폭 = max(3150, 내용 폭 + 첨자 폭),
//   높이는 내용 높이 + 333(기준선은 위에서 358), 첨자가 있으면 그 높이의 0.89배 − 250 만큼 아래로 늘어난다(어림 — 실측보다 크게).
const BRACE_MIN_W = 3150.0;
const OB_TOP = 341.0;
const UB_ASC = 358.0;
const UB_EXTRA_H = 333.0;
const UB_SCRIPT_K = 0.89;
const UB_SCRIPT_B = 250.0;
const OB_SUP_EXTRA = 21.0; // overbrace 위첨자가 있으면 위쪽이 21 더 늘어난다
// 윗·아랫묶음 뒤에 다른 요소(`underbrace{a}_{n} + y` 같은)가 오면 괄호 덩어리가 나머지 요소 줄 아래(윗묶음은 위)에 쌓인다.
// 윗묶음 덩어리는 단독일 때보다 300 낮다(overbrace{a}^{n} y: 2179 = 975 + 1504 − 300). 폭은 합치지 않는다(어림은 크게).
const OB_STACK_CUT = 300.0;
const BRACE_KW = ["box", "overbrace", "underbrace"];
const STRAY_RIGHT_LEAD = 500.0; // 맨 앞에 짝 없는 right가 오면 비어 있는 왼쪽 자리(500)가 먼저 놓인다
// `left` 바로 뒤에 오면 한/글이 문장을 더 읽지 못하고 거기서부터 끝까지를 빈 칸 하나로 바꾸는 낱말들(구분 기호가 될 수 없는 구조 낱말).
// bar·hat·vec·dot·bold·box·of 같은 것은 구분 기호로 읽힌다(실측).
const INVALID_LEFT_KW = new Set(
  ("over atop sqrt root left right LEFT RIGHT matrix pmatrix bmatrix dmatrix cases eqalign pile lpile rpile cpile " +
    "overline underline rm it sub sup overbrace underbrace").split(" "),
);
// bold: 굵은 글자는 보통 글자보다 글자 하나당 75 넓다(모든 크기 단계에서). 표(chars.bold)에는 영문·숫자만 있고, 그 밖의 기호·낱말은 보통 폭에 이만큼 보탠다.
// bold{…} 바로 뒤의 첨자도 굵은 글자로 읽힌다(`bold{x}^{2}`의 2가 굵다 — 실측).
const BOLD_EXTRA = 75.0;
// 그리스 대문자 낱말은 영문 대문자처럼 위첨자 앞에 기울임 여백이 붙는다(ALPHA^{2} … OMEGA^{2} 열두 개 모두 +150 실측)
const GREEK_UPPER = new Set(
  ("ALPHA BETA GAMMA DELTA EPSILON ZETA ETA THETA IOTA KAPPA LAMBDA MU NU XI OMICRON PI RHO SIGMA TAU UPSILON " +
    "PHI CHI PSI OMEGA").split(" "),
);

/** 배치된 덩어리. ital = 마지막 글자의 기울임 보정, sym = 기호 글꼴 낱말인가, fk = 함수 낱말의 '기호 낱말 뒤' 간격 보정값,
 *  trail = 뒤에 붙는 기울임 여백(대문자 위첨자 뒤) — 다음 요소와의 표 간격이 0일 때만(맨 끝 포함) 폭에 더해진다. */
class Box {
  w: number;
  asc: number;
  desc: number;
  lc: string;
  rc: string;
  ital: number;
  sym: boolean;
  fk: number | null;
  trail: number;
  bk: string; // "u"=underbrace·"o"=overbrace 상자(뒤에 다른 요소가 오면 높이가 더 늘어난다)

  constructor(
    w: number, asc: number, desc: number, lc = "ORD", rc = "ORD",
    ital = 0.0, sym = false, fk: number | null = null, trail = 0.0, bk = "",
  ) {
    this.bk = bk;
    this.w = w;
    this.asc = asc;
    this.desc = desc;
    this.lc = lc;
    this.rc = rc;
    this.ital = ital;
    this.sym = sym;
    this.fk = fk;
    this.trail = trail;
  }

  get h(): number {
    return this.asc + this.desc;
  }
}

interface Tok {
  k: string;
  t: string;
}

/** left·right 뒤의 구분 기호: 낱말, "."(없음), "?"(right 뒤가 비어 한/글이 기본 폭을 둔 것), null. */
type Delim = Tok | string | null;

// 항목: ["tok", Tok] ["group", items] ["frac", [num], [den]] ["sqrt", items] ["root", idx, items] ["lr", l, items, r]
//       ["lbfrac", g, d, t, r, rest?] ["decor", name, items] ["bold", items] ["box", items] ["obrace", items] ["ubrace", items]
//       ["matrix", kind, rows] ["script", base, sub, sup] ["mode", "rm"|"it"] ["nl"] ["skip"] ["rdelim", tok, first] ["pad", w] ["ghost"]
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Item = any[];

/** 코드 포인트 수(파이썬 len 과 같게). */
function cpLen(s: string): number {
  return Array.from(s).length;
}

function sortByLenDesc(words: Iterable<string>): string[] {
  // 파이썬 sorted(key=len, reverse=True)와 같게: 긴 것 먼저, 같은 길이는 원래 순서(안정 정렬)
  return Array.from(words).sort((a, b) => cpLen(b) - cpLen(a));
}

const isAsciiLetter = (c: string) => /^[A-Za-z]$/.test(c);
const isAsciiDigit = (c: string) => /^[0-9]$/.test(c);
const isAsciiOnly = (s: string) => /^[\x00-\x7f]*$/.test(s);
const startsWithLetter = (s: string) => /^\p{L}/u.test(s); // 파이썬 s[0].isalpha() (유니코드 글자)

/** 객체 자신의 키만 읽는다(`constructor` 같은 이름이 낱말 표에 끼어들지 않게). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getOwn(obj: Record<string, any> | undefined | null, key: string): any {
  if (obj === undefined || obj === null) return undefined;
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

/** 글꼴 하나의 표 모음. */
class Font {
  name: string;
  classes: Map<string, string[]>;
  chars: Record<string, Map<string, number[]>>;
  words: Map<string, EqWordInfo>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  consts: Record<string, any>;
  gaps: Record<string, Record<string, Record<string, number>>>;
  funcKern: Map<string, number>;
  symPrev: Set<string>;
  italCh: Map<string, number>;
  italLv: number[];
  kwset: Set<string>;
  kwMax: number;
  ciSet: Set<string>;
  ciMax: number;
  upperSet: Set<string>;
  upperMax: number;
  opsByFirst: Map<string, string[]>;

  constructor(name: string) {
    const t = EQ_FONTS[name];
    this.name = name;
    this.classes = new Map(Object.entries(EQ_CLASSES));
    this.chars = {};
    for (const [mode, tab] of Object.entries(t.chars)) this.chars[mode] = new Map(Object.entries(tab));
    this.words = new Map(Object.entries(t.words));
    this.consts = t.consts;
    this.gaps = t.gaps;
    // 대문자로 써도 같은 키워드 — 엔진이 실제로 다루는 것(표에 폭이 있는 낱말·구조 낱말·box·overbrace·underbrace)만 쓴다.
    const handled = new Set<string>([...this.words.keys(), ...STRUCT_KW, ...BRACE_KW]);
    const ci = sortByLenDesc(((this.consts.ci_kw ?? []) as string[]).filter((w) => handled.has(w)));
    this.ciSet = new Set(ci);
    this.ciMax = ci.length ? cpLen(ci[0]) : 0;
    const upperKw = sortByLenDesc(
      Array.from(this.words.keys()).filter((w) => /^[A-Z]+$/.test(w) && cpLen(w) >= 2),
    ); // ALPHA·PI·DEG … (Alpha·Pi 도 이것으로 읽힘)
    this.upperSet = new Set(upperKw);
    this.upperMax = upperKw.length ? cpLen(upperKw[0]) : 0;
    this.funcKern = new Map(Object.entries((this.consts.func_kern ?? {}) as Record<string, number>));
    this.symPrev = new Set((this.consts.sym_prev ?? []) as string[]);
    this.italCh = new Map(Object.entries((this.consts.ital_ch ?? {}) as Record<string, number>));
    const lv: number[] = this.consts.ital_lv ?? [0];
    this.italLv = lv[0] ? lv.slice() : [1];
    const kw = sortByLenDesc(
      Array.from(this.words.keys()).filter((w) => isAsciiOnly(w) && isAsciiLetter(w[0])),
    );
    this.kwset = new Set<string>([...kw, ...STRUCT_KW]);
    const kwsorted = sortByLenDesc(this.kwset);
    this.kwMax = kwsorted.length ? cpLen(kwsorted[0]) : 0;
    const ops = sortByLenDesc(
      Array.from(this.words.keys()).filter((w) => !startsWithLetter(w) && cpLen(w) > 1),
    );
    // 가장 긴 접두사 찾기를 빠르게 하는 색인(결과는 '긴 것부터 차례로 startsWith'와 같다)
    this.opsByFirst = new Map();
    for (const op of ops) {
      const first = String.fromCodePoint(op.codePointAt(0)!);
      const lst = this.opsByFirst.get(first);
      if (lst) lst.push(op);
      else this.opsByFirst.set(first, [op]);
    }
  }
}

const FONT_CACHE = new Map<string, Font>();

function getFont(name: string): Font {
  // 모르는 글꼴 이름(문자열이 아닌 값 포함)도 같은 표 하나만 쓴다(캐시 키를 정규화)
  const key = typeof name === "string" && Object.prototype.hasOwnProperty.call(EQ_FONTS, name) ? name : "HancomEQN";
  let f = FONT_CACHE.get(key);
  if (!f) {
    f = new Font(key);
    FONT_CACHE.set(key, f);
  }
  return f;
}

// ── 낱말 쪼개기 ──
/** run 의 앞부분이 words 에 든 낱말 중 가장 긴 것(없으면 null). */
function longestPrefix(run: string, words: Set<string>, maxLen: number): string | null {
  for (let k = Math.min(run.length, maxLen); k > 0; k--) {
    const p = run.slice(0, k);
    if (words.has(p)) return p;
  }
  return null;
}

function tokenize(src: string, F: Font): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = String.fromCodePoint(src.codePointAt(i)!);
    if (c === " " || c === "\t" || c === "\r" || c === "\n") {
      i += 1;
    } else if (c === '"') {
      let j = src.indexOf('"', i + 1);
      if (j < 0) j = n;
      toks.push({ k: "text", t: src.slice(i + 1, j) });
      i = j + 1;
    } else if (c === "{") {
      toks.push({ k: "lb", t: c });
      i += 1;
    } else if (c === "}") {
      toks.push({ k: "rb", t: c });
      i += 1;
    } else if (c === "^") {
      toks.push({ k: "sup", t: c });
      i += 1;
    } else if (c === "_") {
      toks.push({ k: "sub", t: c });
      i += 1;
    } else if (c === "#") {
      toks.push({ k: "nl", t: c });
      i += 1;
    } else if (c === "&") {
      toks.push({ k: "amp", t: c });
      i += 1;
    } else if (c === "~" || c === "`") {
      toks.push({ k: "space", t: c });
      i += 1;
    } else if (isAsciiLetter(c)) {
      let j = i;
      while (j < n && isAsciiLetter(src[j])) j++;
      const run = src.slice(i, j);
      let hit = longestPrefix(run, F.kwset, F.kwMax);
      let nUsed = hit !== null ? hit.length : 0;
      // 한/글 키워드는 대소문자를 가리지 않는 것이 많다(TIMES·GEQ·OVER·PILE·BOX). 함수 낱말(SIN)과 그리스 소문자는 가린다.
      // 대소문자 무시로 읽은 쪽이 더 길면 그쪽을 쓴다(`PILE`을 `PI`+`LE`로 쪼개지 않도록, `overbrace`를 `over`+`brace`로 쪼개지 않도록).
      const ciHit = longestPrefix(run.toLowerCase(), F.ciSet, F.ciMax);
      if (ciHit !== null && (hit === null || ciHit.length > nUsed)) {
        hit = ciHit;
        nUsed = ciHit.length;
      }
      if (hit === null && /^[A-Z]/.test(run)) {
        // Alpha·Pi → ALPHA·PI(그리스 대문자)
        const up = longestPrefix(run.toUpperCase(), F.upperSet, F.upperMax);
        if (up !== null) {
          hit = up;
          nUsed = up.length;
        }
      }
      if (hit === null) {
        toks.push({ k: "chars", t: run });
        i = j;
      } else {
        toks.push({ k: "kw", t: hit });
        i += nUsed;
      }
    } else if (isAsciiDigit(c)) {
      let j = i;
      while (j < n && isAsciiDigit(src[j])) j++;
      toks.push({ k: "num", t: src.slice(i, j) });
      i = j;
    } else {
      let hit: string | null = null;
      for (const op of F.opsByFirst.get(c) ?? []) {
        if (src.startsWith(op, i)) {
          hit = op;
          break;
        }
      }
      if (hit !== null) {
        toks.push({ k: "op", t: hit });
        i += hit.length;
      } else {
        toks.push({ k: "op", t: c });
        i += c.length;
      }
    }
  }
  return toks;
}

const isEmptyGroup = (it: Item) => it[0] === "group" && it[1].length === 0;

/** 항목의 맨 오른쪽 끝이 첨자 항목이면 그것을, 아니면 null.
 *  내려갈 수 있는 길은 '묶음 → 첨자'와 '장식 → (묶음 →) 첨자'뿐이다(묶음 → 장식 → … 은 쌓이지 않는 것으로 측정됨). */
function tailScript(item: Item, path = ""): Item | null {
  const k = item[0];
  if (k === "script") return item;
  if (k === "group" && item[1].length && (path === "" || path === "decor")) {
    return tailScript(item[1][item[1].length - 1], path ? path + ",group" : "group");
  }
  if (k === "decor" && item[2].length && path === "") {
    return tailScript(item[2][item[2].length - 1], "decor");
  }
  return null;
}

/** 끝 첨자의 비어 있는 자리(아래↔위)에 새 첨자를 쌓는다 — `{a_{n}}^{2}`·`hat{a_{n}}^{2}`는 a_{n}^{2}와 같다. 쌓을 수 없으면 null. */
function stack(item: Item, sub: Item[] | null, sup: Item[] | null, path = ""): Item | null {
  const k = item[0];
  if (k === "script") {
    const b = item[1], s0 = item[2], p0 = item[3];
    if ((sub !== null && s0 !== null) || (sup !== null && p0 !== null)) return null;
    return ["script", b, sub === null ? s0 : sub, sup === null ? p0 : sup];
  }
  if (k === "group" && item[1].length && (path === "" || path === "decor")) {
    const inner = stack(item[1][item[1].length - 1], sub, sup, path ? path + ",group" : "group");
    return inner === null ? null : ["group", [...item[1].slice(0, -1), inner]];
  }
  if (k === "decor" && item[2].length && path === "") {
    const inner = stack(item[2][item[2].length - 1], sub, sup, "decor");
    return inner === null ? null : ["decor", item[1], [...item[2].slice(0, -1), inner]];
  }
  return null;
}

/** 바탕에 첨자를 붙인 항목. 바탕 끝에 이미 첨자가 있으면 한/글처럼 쌓거나 안쪽 첨자에 잇는다. */
function attach(base: Item, sub: Item[] | null, sup: Item[] | null, depth = 0): Item {
  if (depth > MAX_DEPTH) throw new Error("중첩이 너무 깊음");
  if (tailScript(base) !== null) {
    const stacked = stack(base, sub, sup);
    if (stacked !== null) return stacked;
    if (base[0] === "script") {
      // `x^{2}^{3}`·`a_{n}_{2}` — 같은 종류가 또 오면 안쪽 첨자 안으로(x^{2^{3}})
      // 위·아래 둘 다 온 경우 한쪽만 겹치고 다른 쪽은 비어 있을 수 있다 — 안 겹친 쪽을 잃지 않고 바탕에 붙인다
      // (`x_{1}_{2}^{a+b+c}` = x_{1_{2}}^{a+b+c}, `x^{2}^{3}_{a+b+c}` = x^{2^{3}}_{a+b+c})
      const b = base[1], s0 = base[2], p0 = base[3];
      if (sub !== null && s0 !== null && p0 === null) {
        // 아래가 겹침: 위도 같이 안쪽 아래첨자로 들어간다
        return ["script", b, [...s0.slice(0, -1), attach(s0[s0.length - 1], sub, sup, depth + 1)], null];
      }
      if (sup !== null && p0 !== null && s0 === null) {
        // 위가 겹침: 아래도 같이 안쪽 위첨자로 들어간다
        return ["script", b, null, [...p0.slice(0, -1), attach(p0[p0.length - 1], sub, sup, depth + 1)]];
      }
      // 둘 다 겹침 — 각각 자기 쪽 안쪽 첨자로
      let newS = s0;
      let newP = p0;
      if (sup !== null) newP = [...p0.slice(0, -1), attach(p0[p0.length - 1], null, sup, depth + 1)];
      if (sub !== null) newS = [...s0.slice(0, -1), attach(s0[s0.length - 1], sub, null, depth + 1)];
      return ["script", b, newS, newP];
    }
  }
  return ["script", base, sub, sup];
}

const isScriptTok = (t: Tok) => t.k === "sup" || t.k === "sub" || (t.k === "kw" && (t.t === "sub" || t.t === "sup"));

// ── 구문 분석 ──
class Parser {
  toks: Tok[];
  F: Font;
  i = 0;
  depth = 0;
  strays = 0; // 지금까지 건너뛴 짝 없는 `}`의 수(두 번째에서 읽기를 끝낸다)

  constructor(toks: Tok[], F: Font) {
    this.toks = toks;
    this.F = F;
  }

  /** `x{}_{n}`처럼 빈 묶음이 바탕인 첨자가 앞 요소(prev)에 붙는가. 한/글은 낱글자·숫자·묶음·분수·근호 같은 '내용' 뒤에서만 붙이고,
   *  연산자·관계 기호(`=`·`+`), 큰 연산자(`sum`·`int`), 장식(`hat`), 그리고 이미 같은 자리에 첨자가 있는 앞 요소 뒤에서는
   *  붙이지 않고 빈 바탕 위의 따로 선 첨자로 둔다(실측). */
  canMerge(prev: Item, sub: Item[] | null, sup: Item[] | null): boolean {
    const k = prev[0];
    if (k === "tok") {
      const t: Tok = prev[1];
      if (LIMIT_OPS.has(t.t) || INT_OPS.has(t.t)) return false;
      const cl = this.F.classes.get(t.t);
      return !(cl !== undefined && (cl[1] === "BINPM" || cl[1] === "REL"));
    }
    if (k === "script") return stack(prev, sub, sup) !== null;
    return ["group", "frac", "sqrt", "root", "lr", "lbfrac", "matrix", "bold", "box", "obrace", "ubrace"].includes(k);
  }

  peek(): Tok | null {
    return this.i < this.toks.length ? this.toks[this.i] : null;
  }

  next(): Tok | null {
    const t = this.peek();
    if (t !== null) this.i += 1;
    return t;
  }

  kwIs(t: Tok | null, ...names: string[]): boolean {
    return t !== null && t.k === "kw" && names.includes(t.t);
  }

  seq(stops: string[] = [], stray = false): Item[] {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) throw new Error("중첩이 너무 깊음");
    const items = this.seqInner(stops, stray);
    this.depth -= 1;
    return items;
  }

  /** left·right 뒤의 구분 기호 낱말 하나(없으면 null). 낱글자·낱숫자 덩어리는 첫 글자만 구분 기호가 되고
   *  나머지는 뒤에 남는다(`left ab` = 구분 기호 a + 본문 b, `left 12` = 1 + 2). 닫는 중괄호는 가져가지 않는다. */
  takeDelim(): Tok | null {
    const t = this.peek();
    if (t === null || t.k === "rb") return null;
    this.next();
    if ((t.k === "chars" || t.k === "num") && t.t.length > 1) {
      this.i -= 1;
      this.toks[this.i] = { k: t.k, t: t.t.slice(1) };
      return { k: t.k, t: t.t[0] };
    }
    return t;
  }

  /** 본문 뒤의 `right <기호>` — 있으면 그 기호(없으면 한/글의 기본 폭 "?"), right 자체가 없으면 ".". */
  rightPart(): Delim {
    if (this.kwIs(this.peek(), "right", "RIGHT")) {
      this.next();
      const nt = this.peek();
      if (nt !== null && nt.k === "kw" && INVALID_LEFT_KW.has(nt.t)) {
        this.i = this.toks.length; // right 뒤에 구분 기호가 될 수 없는 낱말: 한/글은 right부터 끝까지를 버린다(실측)
        return ".";
      }
      const rt = this.takeDelim();
      return rt !== null ? rt : "?";
    }
    return ".";
  }

  /** 첨자 낱말 t(이미 먹음) 뒤의 피연산자(위·아래 하나씩 최대 둘)를 읽어 바탕 base에 붙인 항목. */
  scripts(t: Tok, base: Item): Item {
    const [sub, sup] = this.scriptArgs(t);
    return attach(base, sub, sup);
  }

  /** 첨자 낱말 t(이미 먹음) 뒤의 피연산자(위·아래 하나씩 최대 둘)를 읽어 [아래, 위]로 돌려준다. */
  scriptArgs(t: Tok): [Item[] | null, Item[] | null] {
    let sub: Item[] | null = null;
    let sup: Item[] | null = null;
    let kind = t.k === "sup" || t.t === "sup" ? "sup" : "sub";
    for (let round = 0; round < 2; round++) {
      const operand = this.atom();
      if (kind === "sup" && sup === null) sup = [operand];
      else if (kind === "sub" && sub === null) sub = [operand];
      const nt = this.peek();
      if (nt !== null && isScriptTok(nt)) {
        const nk = nt.k === "sup" || nt.t === "sup" ? "sup" : "sub";
        if ((nk === "sup" && sup === null) || (nk === "sub" && sub === null)) {
          this.next();
          kind = nk;
          continue;
        }
      }
      break;
    }
    return [sub, sup];
  }

  /** `left {…}` — 구분 기호 자리에 온 `{`는 구분 기호로 먹히고, 그 짝인 `}`는 짝 없는 것이 된다(실측).
   *  짝 없는 `}` 뒤에 `over`가 오면 한/글은 분수를 이렇게 그린다: 분모 쪽 = [구분 기호 `{`, 앞 묶음 내용, `over`의 분모],
   *  분자 쪽 = 그 뒤에 이어지는 것(오른쪽 기호까지). 폭 = max(두 쪽) + 분수 여백. 그 밖의 경우는 이어 붙여 놓는다. */
  leftBrace(): Item {
    const lb = this.next();
    const g = this.seq(["right", "RIGHT"]);
    let nt = this.peek();
    const closed = nt !== null && nt.k === "rb";
    if (closed) this.next();
    nt = this.peek();
    if (closed && nt !== null && nt.k === "kw" && (nt.t === "over" || nt.t === "atop")) {
      this.next();
      const d = this.atom();
      const t = this.seq(["right", "RIGHT"], true);
      const rt = this.rightPart();
      let r: Item | null = null;
      if (rt !== ".") {
        // 오른쪽 기호(와 그 첨자)는 이어지는 것 쪽에 든다
        r = ["rdelim", rt, false];
        nt = this.peek();
        if (nt !== null && isScriptTok(nt)) {
          this.next();
          r = this.scripts(nt, r);
        }
      }
      return ["lbfrac", g, d, t, r];
    }
    const rest = closed ? this.seq(["right", "RIGHT"], true) : [];
    return ["lr", lb, [...g, ...rest], this.rightPart()];
  }

  /** stops 에 든 낱말(종류 또는 kw 이름)을 만나면 그 앞에서 멈춘다(소비하지 않음).
   *  stray가 참이면 짝 없는 `}`를 건너뛰고 계속 읽는다(한/글이 그렇게 한다) — 최상위와 left…right 본문에서만 켠다. */
  private seqInner(stops: string[], stray: boolean): Item[] {
    const items: Item[] = [];
    let arm = false; // `right {` 로 닫은 left…right 뒤에서 짝 없는 `}`를 건너뛴 적이 있는가(아래 over 참고)
    let skipped = false;
    for (;;) {
      const t = this.peek();
      if (t === null) break;
      if (stops.includes(t.k) || (t.k === "kw" && stops.includes(t.t))) break;
      if (t.k === "rb") {
        if (stray) {
          this.next();
          skipped = true;
          this.strays += 1;
          if (this.strays >= 2) this.i = this.toks.length; // 짝 없는 `}`가 두 번째로 나오면 한/글은 거기서 읽기를 끝낸다(뒤는 버려진다 — 실측)
          continue;
        }
        break; // 묶음·행렬 안의 닫는 중괄호 — 바깥 구조가 처리한다
      }
      if (t.k === "kw" && (t.t === "right" || t.t === "RIGHT")) {
        // 짝 없는 right: 뒤의 낱말 하나를 오른쪽 구분 기호로 먹는다(맨 앞이면 빈 왼쪽 자리가 먼저 놓인다)
        this.next();
        const nt = this.peek();
        if (nt !== null && nt.k === "kw" && INVALID_LEFT_KW.has(nt.t)) {
          this.i = this.toks.length; // 구분 기호가 될 수 없는 낱말이 뒤따르면 right부터 끝까지를 버린다(실측)
          continue;
        }
        const first = items.length === 0;
        const rd = this.takeDelim();
        items.push(["rdelim", rd, first]);
        if (first && rd !== null && rd.k === "lb") {
          arm = true; // 맨 앞의 짝 없는 right가 `{`를 먹은 경우도 아래 over 규칙이 같다(실측)
          skipped = false;
        }
        continue;
      }
      if (t.k === "kw" && (t.t === "over" || t.t === "atop")) {
        this.next();
        let num: Item;
        if (arm && skipped && items.length) {
          // `left … right {a} over {b}` — `right`가 `{`를 구분 기호로 먹어 짝 없는 `}`가 생기면 한/글은
          // 그 앞의 모든 것(left…right 포함)을 분자로 삼는다(폭은 같고 높이만 달라진다 — 실측)
          num = ["group", items.splice(0, items.length)];
        } else {
          num = items.length ? items.pop()! : ["group", []];
        }
        arm = false;
        skipped = false;
        const den = this.atom();
        items.push(["frac", [num], [den]]);
        continue;
      }
      if (isScriptTok(t)) {
        this.next();
        let base: Item = items.length ? items.pop()! : ["group", []];
        const [sub, sup] = this.scriptArgs(t);
        if (isEmptyGroup(base) && items.length) {
          if (this.canMerge(items[items.length - 1], sub, sup)) {
            base = items.pop()!; // `x{}^{2}` — 빈 묶음 뒤 첨자는 (붙일 수 있는) 앞 요소에 붙는다
          } else {
            base = ["ghost"]; // 못 붙으면 폭 0, 높이는 앞 요소와 같은 빈 바탕 위의 따로 선 첨자
          }
        }
        items.push(attach(base, sub, sup));
        continue;
      }
      const it = this.item();
      if (it[0] !== "skip") {
        items.push(it);
        const rd = it[3];
        if (it[0] === "lr" && rd !== null && typeof rd !== "string" && rd.k === "lb") {
          arm = true;
          skipped = false;
        }
      }
    }
    for (let idx = 0; idx < items.length; idx++) {
      if (items[idx][0] === "lbfrac") {
        // `left {a} over {b} … right| 뒤에 이어지는 것`도 분수의 아래쪽에 든다(실측: `right| c` 의 c 가 폭을 늘리지 않음)
        return [...items.slice(0, idx), [...items[idx], items.slice(idx + 1)]];
      }
    }
    return items;
  }

  atom(): Item {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) throw new Error("중첩이 너무 깊음");
    const it = this.atomInner();
    this.depth -= 1;
    return it;
  }

  /** 연산자의 피연산자 하나: {묶음} 또는 낱말 하나(구조물이면 그 전체). */
  private atomInner(): Item {
    const t = this.peek();
    if (t === null) return ["group", []];
    if (t.k === "lb") {
      this.next();
      const items = this.seq();
      const p = this.peek();
      if (p !== null && p.k === "rb") this.next();
      return ["group", items];
    }
    if (t.k === "rb" || t.k === "sup" || t.k === "sub" || t.k === "amp" || t.k === "nl") return ["group", []];
    return this.item();
  }

  item(): Item {
    const t = this.next()!;
    if (t.k === "lb") {
      const items = this.seq();
      const p = this.peek();
      if (p !== null && p.k === "rb") this.next();
      return ["group", items];
    }
    if (t.k === "nl") return ["nl"];
    if (t.k === "amp") return ["group", []];
    if (t.k === "kw") {
      const name = t.t;
      if (name === "sqrt") return ["sqrt", [this.atom()]];
      if (name === "root") {
        const idx = this.atom();
        if (this.kwIs(this.peek(), "of")) this.next();
        const body = this.atom();
        return ["root", [idx], [body]];
      }
      if (name === "left" || name === "LEFT") {
        const nt = this.peek();
        if (nt !== null && nt.k === "lb") return this.leftBrace();
        if (nt !== null && nt.k === "kw" && INVALID_LEFT_KW.has(nt.t)) {
          this.i = this.toks.length; // 구분 기호가 될 수 없는 낱말: 한/글은 여기서부터 끝까지를 빈 칸 하나(500×1000)로 바꾼다(실측)
          return ["errpad"];
        }
        const lt = this.takeDelim();
        const body = this.seq(["right", "RIGHT"], true);
        return ["lr", lt !== null ? lt : ".", body, this.rightPart()];
      }
      if (name === "box") return ["box", [this.atom()]];
      if (name === "overbrace") return ["obrace", [this.atom()]];
      if (name === "underbrace") return ["ubrace", [this.atom()]];
      if (MATRIX_KW.has(name)) return this.matrix(name);
      if (DECOR_WIDE.has(name) || DECOR_NARROW.has(name) || DECOR_DOT.has(name)) return ["decor", name, [this.atom()]];
      if (name === "bold") return ["bold", [this.atom()]];
      if (name === "rm" || name === "it") return ["mode", name];
      if (name === "of" || name === "right" || name === "RIGHT") return ["skip"]; // 짝 없는 right·of — 한/글은 아무것도 그리지 않는다
    }
    return ["tok", t];
  }

  matrix(kind: string): Item {
    let t = this.peek();
    if (t === null || t.k !== "lb") return ["matrix", kind, []];
    this.next();
    const rows: Item[][] = [[]];
    for (;;) {
      const cell = this.seq(["nl", "amp"]);
      rows[rows.length - 1].push(cell);
      t = this.peek();
      if (t === null) break;
      if (t.k === "amp") {
        this.next();
        continue;
      }
      if (t.k === "nl") {
        this.next();
        rows.push([]);
        continue;
      }
      if (t.k === "rb") {
        this.next();
        break;
      }
      break;
    }
    return ["matrix", kind, rows];
  }
}

const roundHalfUp = (x: number): number => Math.trunc(x + 0.5);

// ── 배치 ──
class Layout {
  F: Font;
  depth = 0;
  prevBox: Box | null = null;

  constructor(F: Font) {
    this.F = F;
  }

  /** 글자 폭 */
  charW(ch: string, level: number, mode: string): number {
    const tab = this.F.chars[mode] ?? this.F.chars["it"];
    let v = tab.get(ch);
    let extra = 0.0;
    if (v === undefined) {
      v = this.F.chars["it"].get(ch);
      if (mode === "bold") extra = BOLD_EXTRA; // 굵은 글자 표에 없는 글자는 보통 폭 + 75
    }
    if (v !== undefined) return v[Math.min(level, MAX_LEVEL)] + extra;
    const wd = this.F.words.get(ch);
    if (wd !== undefined) return wd.lv[Math.min(level, MAX_LEVEL)] + (mode === "bold" ? BOLD_EXTRA : 0.0);
    const o = ch.codePointAt(0)!;
    const base = this.F.words.get("가");
    if (o >= 0x80) {
      // 표에 없는 ASCII 밖 글자(한글·기호·도형 …)는 한 글자 폭(1050)으로 넉넉히 어림한다 — 겹침을 피하려고 큰 쪽으로
      return (base ?? { lv: [1050, 750, 525, 375] }).lv[Math.min(level, MAX_LEVEL)];
    }
    return 525.0 * [1.0, 0.7, 0.46, 0.31][Math.min(level, MAX_LEVEL)];
  }

  /** 글자들의 폭 합(단순 누적 — 파이썬과 같은 순서로 더해 1단위 어긋남을 막는다). */
  charsW(text: string, level: number, mode: string): number {
    let w = 0.0;
    for (const c of text) w += this.charW(c, level, mode);
    return w;
  }

  vs(level: number): number {
    return VS[Math.min(level, MAX_LEVEL)];
  }

  stdBox(w: number, level: number, lc = "ORD", rc = "ORD"): Box {
    const s = this.vs(level);
    return new Box(w, A0 * s, D0 * s, lc, rc);
  }

  spaceBox(w: number, level: number, lc = "ORD", rc = "ORD"): Box {
    const s = this.vs(level);
    return new Box(w, SPC_A * s, SPC_D * s, lc, rc);
  }

  placeholder(level: number): Box {
    const wd = this.F.words.get("~");
    const w = wd ? wd.lv[Math.min(level, MAX_LEVEL)] : 500.0 * this.vs(level);
    return this.spaceBox(w, level);
  }

  /** 낱말의 [rc, lc] — rc는 왼쪽 이웃일 때의 갈래(오른쪽 간격을 정함), lc는 오른쪽 이웃일 때의 갈래. */
  cls(tok: string): string[] {
    return this.F.classes.get(tok) ?? ["ORD", "ORD"];
  }

  gap(rc: string, lc: string, level: number): number {
    const g = this.F.gaps[String(Math.min(level, 2))] ?? this.F.gaps["0"];
    const row = g[rc];
    if (row === undefined) return 0.0;
    const v = row[lc];
    return v !== undefined && v !== null ? v : 0.0;
  }

  /** 순서열 */
  seq(itemsIn: Item[], level: number, mode: string): Box {
    if (!itemsIn.length) return this.placeholder(level);
    let items = itemsIn;
    if (items.length > 1) {
      // 다른 요소와 나란히 놓인 빈 묶음 `a{}b`는 아무것도 그리지 않는다(혼자 있을 때만 빈칸 상자)
      const nonempty = items.filter((it) => !isEmptyGroup(it));
      if (nonempty.length) items = nonempty;
    }
    const boxes: (Box | null)[] = [];
    let curMode = mode;
    for (const it of items) {
      if (it[0] === "mode") {
        curMode = it[1];
        const s = this.vs(level);
        boxes.push(new Box(0.0, SPC_A * s, SPC_D * s, "ORD", it[1] === "it" ? "STRUCT" : "ORD"));
        continue;
      }
      if (it[0] === "nl") {
        boxes.push(null); // 줄 나눔
        continue;
      }
      this.prevBox = boxes.length ? boxes[boxes.length - 1] : null; // 빈 바탕(ghost) 첨자가 앞 요소의 높이를 빌린다
      boxes.push(this.item(it, level, curMode));
    }
    // 줄(#)로 나누기
    const lines: Box[][] = [[]];
    for (const b of boxes) {
      if (b === null) lines.push([]);
      else lines[lines.length - 1].push(b);
    }
    if (lines.length === 1) return this.line(lines[0], level);
    const s = this.vs(level);
    const ls = lines.map((l) => (l.length ? this.line(l, level) : this.placeholder(level)));
    let w = ls[0].w;
    for (const b of ls) w = Math.max(w, b.w);
    let hs = 0;
    for (const b of ls) hs += b.h;
    const h = hs + LINE_GAP * s * (ls.length - 1);
    const asc = ls[0].asc;
    return new Box(w, asc, h - asc, ls[0].lc, ls[ls.length - 1].rc);
  }

  line(boxes: Box[], level: number): Box {
    if (!boxes.length) return this.placeholder(level);
    let x = 0.0;
    let asc = 0.0;
    let desc = 0.0;
    const s = this.vs(level);
    let prev: Box | null = null;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (prev !== null) {
        let g: number;
        if (b.fk !== null && prev.sym && i >= 2) {
          // 기호 글꼴 낱말(×·≤·그리스 …) 뒤의 함수 낱말: 피연산자가 앞에 있으면 표 간격 대신 낱말별 보정을 쓴다
          g = this.gap(prev.rc, "ORD", level) + b.fk * s;
        } else {
          g = this.gap(prev.rc, b.lc, level);
          if (b.lc === "FUNC" && g > this.gap(prev.rc, "ORD", level)) {
            asc = Math.max(asc, SPC_A * s); // 함수 낱말 앞 얇은 빈칸은 높이 1000짜리 요소다
            desc = Math.max(desc, SPC_D * s);
          }
        }
        if (g === 0 && prev.trail) g = prev.trail; // 표 간격이 0이면 위첨자 뒤 기울임 여백이 대신 들어간다
        x += g;
      }
      x += b.w;
      asc = Math.max(asc, b.asc);
      desc = Math.max(desc, b.desc);
      prev = b;
    }
    x += prev!.trail; // 맨 끝(뒤에 아무것도 없음)에서도 여백이 폭에 든다
    // underbrace/overbrace 뒤에 다른 요소가 오면 한/글은 괄호 덩어리를 나머지 요소의 줄 아래(윗묶음은 위)에 쌓는다:
    // 높이 = 나머지 요소 줄 높이 + 괄호 덩어리 높이(윗묶음은 그보다 300 작게). 폭은 합치지 않고 그대로 크게 둔다(안전한 쪽)
    for (let j = 0; j < boxes.length - 1; j++) {
      const bj = boxes[j];
      if (!bj.bk) continue; // 폭 0짜리 글자 모양 낱말(`it` 같은)이 뒤에 와도 쌓인다(실측)
      let ao = 0.0;
      let d0 = 0.0;
      for (let k = 0; k < boxes.length; k++) {
        const t = boxes[k];
        if (k !== j && !t.bk) {
          ao = Math.max(ao, t.asc);
          d0 = Math.max(d0, t.desc);
        }
      }
      if (bj.bk === "u") {
        desc = Math.max(desc, d0 + bj.h);
        asc = Math.max(asc, ao);
      } else {
        asc = Math.max(asc, ao + bj.h - OB_STACK_CUT * s);
        desc = Math.max(desc, d0);
      }
    }
    return new Box(x, asc, desc, boxes[0].lc, boxes[boxes.length - 1].rc, boxes[boxes.length - 1].ital);
  }

  /** 항목 하나 */
  item(it: Item, level: number, mode: string): Box {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) throw new Error("중첩이 너무 깊음");
    const b = this.itemInner(it, level, mode);
    this.depth -= 1;
    return b;
  }

  private itemInner(it: Item, level: number, mode: string): Box {
    const kind = it[0];
    if (kind === "tok") return this.token(it[1], level, mode);
    if (kind === "group") return this.seq(it[1], level, mode);
    if (kind === "frac") return this.frac(it, level, mode);
    if (kind === "sqrt") return this.sqrt(it, level, mode);
    if (kind === "root") return this.root(it, level, mode);
    if (kind === "lr") return this.lr(it, level, mode);
    if (kind === "lbfrac") return this.lbfrac(it, level, mode);
    if (kind === "box") return this.box(it, level, mode);
    if (kind === "obrace" || kind === "ubrace") return this.script(["script", it, null, null], level, mode);
    if (kind === "rdelim") {
      // 짝 없는 right + 구분 기호
      const s = this.vs(level);
      const w = this.delimW(it[1] !== null ? it[1] : "?", level, 1) + (it[2] ? STRAY_RIGHT_LEAD * s : 0.0);
      return this.spaceBox(w, level);
    }
    if (kind === "pad") return this.spaceBox(it[1] * this.vs(level), level); // 폭만 차지하는 빈 상자(왼쪽 구분 기호 `{` 자리)
    if (kind === "errpad") return this.placeholder(level); // 읽다가 멈춘 자리 — 한/글이 두는 빈 칸(500×1000)
    if (kind === "decor") return this.decor(it, level, mode);
    if (kind === "bold") {
      const b = this.seq(it[1], level, "bold");
      return new Box(b.w, b.asc, b.desc, "ORD", "STRUCT", b.ital); // 굵은 대문자 뒤 위첨자의 기울임 여백도 그대로
    }
    if (kind === "matrix") return this.matrix(it, level, mode);
    if (kind === "script") return this.script(it, level, mode);
    if (kind === "skip" || kind === "mode") {
      const s = this.vs(level);
      return new Box(0.0, SPC_A * s, SPC_D * s); // 폭 0짜리 요소(rm·it 같은 글자 모양 바꿈)
    }
    return this.placeholder(level);
  }

  token(t: Tok, level: number, mode: string): Box {
    const L = Math.min(level, MAX_LEVEL);
    const s = this.vs(level);
    const k = t.k;
    if (k === "chars") {
      const w = this.charsW(t.t, level, mode);
      const b = this.stdBox(w, level);
      if (mode === "it" || mode === "rm" || mode === "bold") {
        const c0 = this.F.italCh.get(t.t[t.t.length - 1]);
        if (c0) {
          const lv = this.F.italLv;
          b.ital = c0 * (lv[Math.min(level, lv.length - 1)] / lv[0]);
        }
      }
      return b;
    }
    if (k === "num") return this.stdBox(this.charsW(t.t, level, mode), level, "ORD", "NUM");
    if (k === "space") {
      const wd = this.F.words.get(t.t);
      const w = wd ? wd.lv[L] : (t.t === "~" ? 500.0 : 125.0) * s;
      const [rc, lc] = this.cls(t.t);
      return this.spaceBox(w, level, lc, rc);
    }
    if (k === "text") {
      let w = 0.0;
      let hasSpace = false;
      let prevRc: string | null = null;
      for (const ch of t.t) {
        // 따옴표 글 안에서도 글자 갈래(수식 기호·쉼표·숫자)에 따라 낱말 사이 간격이 붙는다
        let rc: string, lc: string;
        if (ch === " ") {
          rc = "ORD";
          lc = "ORD";
        } else {
          [rc, lc] = this.F.classes.get(ch) ?? ["ORD", "ORD"];
        }
        if (prevRc !== null) w += this.gap(prevRc, lc, level);
        if (ch === " ") {
          const sp = this.F.words.get("`");
          w += sp ? sp.lv[L] : 125.0 * s;
          hasSpace = true;
        } else {
          w += this.charW(ch, level, mode);
        }
        prevRc = rc;
      }
      if (!t.t) return this.placeholder(level);
      return hasSpace ? this.spaceBox(w, level) : this.stdBox(w, level);
    }
    if (k === "kw" || k === "op") {
      const wd = this.F.words.get(t.t);
      const [rc, lc] = this.cls(t.t);
      const sym = this.F.symPrev.has(t.t);
      const fkRaw = lc === "FUNC" ? this.F.funcKern.get(t.t) : undefined;
      const fk = fkRaw === undefined ? null : fkRaw;
      let b: Box;
      let boldN = 0; // 굵게 읽을 때 폭에 보탤 글자 수(함수 낱말은 글자마다, 그 밖의 낱말·기호는 하나)
      if (wd !== undefined) {
        const w = wd.lv[L];
        boldN = lc === "FUNC" && /^[A-Za-z]+$/.test(t.t) ? cpLen(t.t) : 1;
        if (wd.h !== undefined) {
          const h = wd.h * s;
          const bl = wd.bl as number;
          const asc = (h * bl) / 100.0;
          b = new Box(w, asc, h - asc, lc, rc);
        } else {
          b = this.stdBox(w, level, lc, rc);
        }
      } else {
        const tab = this.F.chars["it"].get(t.t);
        let w: number;
        if (tab !== undefined) {
          w = tab[L];
          boldN = 1;
        }
        // 표에 없는 낱말: 낱글자는 글자 폭, 여러 글자는 글자 수에 비례(고정 525 어림은 긴 낱말에서 모자랐다)
        else w = cpLen(t.t) === 1 ? this.charW(String.fromCodePoint(t.t.codePointAt(0)!), level, mode) : this.charsW(t.t, level, mode);
        b = this.stdBox(w, level, lc, rc);
      }
      if (mode === "bold" && boldN) b.w += BOLD_EXTRA * boldN;
      b.sym = sym;
      b.fk = fk;
      if (GREEK_UPPER.has(t.t) && (mode === "it" || mode === "rm" || mode === "bold")) {
        const c0 = this.F.italCh.get("A"); // 그리스 대문자도 영문 대문자처럼 위첨자 앞 기울임 여백이 붙는다
        if (c0) {
          const lv = this.F.italLv;
          b.ital = c0 * (lv[Math.min(level, lv.length - 1)] / lv[0]);
        }
      }
      return b;
    }
    return this.placeholder(level);
  }

  frac(it: Item, level: number, mode: string): Box {
    const s = this.vs(level);
    const num = this.seq(it[1], level, mode);
    const den = this.seq(it[2], level, mode);
    const pad: number = this.F.consts.frac_pad[Math.min(level, 2)];
    const h = num.h + den.h + FRAC_GAP * s;
    const asc = num.h + (FRAC_GAP / 2 + FRAC_AXIS) * s;
    return new Box(Math.max(num.w, den.w) + pad, asc, h - asc, "ORD", "STRUCT");
  }

  sqrt(it: Item, level: number, mode: string): Box {
    const c = this.seq(it[1], level, mode);
    const sign: number = this.F.consts.sqrt_sign[Math.min(level, 2)];
    return new Box(sign + c.w, c.asc + SQRT_TOP * this.vs(level), c.desc, "ORD", "STRUCT", c.ital);
  }

  root(it: Item, level: number, mode: string): Box {
    const idx = this.seq(it[1], level + 2, mode);
    const c = this.seq(it[2], level, mode);
    const sign: number = this.F.consts.sqrt_sign[Math.min(level, 2)];
    const extra = ROOT_IDX_EXTRA[this.F.name] ?? 508.0;
    return new Box(Math.max(sign, idx.w + extra) + c.w, c.asc + SQRT_TOP * this.vs(level), c.desc, "ORD", "STRUCT", c.ital);
  }

  /** 괄호 이름 하나의 폭. 키 큰 괄호(TALL_BRACKETS)는 본문 높이 h가 크면 h÷4(정수 부분)까지 넓어진다. */
  bracketW(name: string, level: number, side: number, h = 0.0): number {
    const b = getOwn(this.F.consts.brackets, name);
    if (b === undefined || b === null) return 525.0 * this.vs(level);
    const v = b[Math.min(level, 2)][side];
    let base = v !== null && v !== undefined ? Number(v) : 525.0;
    if (TALL_BRACKETS.has(name)) base = Math.max(base, Math.floor(roundHalfUp(h) / 4));
    return base;
  }

  /** left·right의 구분 기호 d(낱말 또는 ".": 없음, "?": right 뒤가 비어 한/글이 기본 폭을 둔 것)의 폭. */
  delimW(d: Delim, level: number, side: number, h = 0.0): number {
    const s = this.vs(level);
    if (d === "." || d === null) return 0.0;
    if (d === "?") return 525.0 * s;
    if (typeof d === "string") return 525.0 * s;
    const d1 = this.F.consts.delim1;
    const isBracket = getOwn(this.F.consts.brackets, d.t) !== undefined && getOwn(this.F.consts.brackets, d.t) !== null;
    if (d1 !== undefined && d1 !== null && cpLen(d.t) === 1 && DELIM1_KINDS.has(d.k) && getOwn(d1, d.t) !== undefined && !isBracket) {
      return Number(d1[d.t]) * s; // 한 글자 구분 기호는 한/글로 잰 폭 표(measure_delims.py)
    }
    if (d.k === "space" || d.t === ".") return 0.0; // `~`·`.`은 아무것도 그리지 않는다
    if (d.k === "kw" || d.k === "op" || d.k === "chars" || d.k === "num") {
      if (isBracket) return this.bracketW(d.t, level, side, h);
      if (d.k !== "op" || this.F.words.has(d.t) || this.F.chars["it"].has(d.t)) {
        const b = this.token(d, level, "it");
        let w = b.w;
        if (b.lc === "BINPM" || b.lc === "REL") w += OP_DELIM_EXTRA * s;
        return Math.min(Math.max(w, DELIM_MIN * s), DELIM_MAX * s);
      }
    }
    return 525.0 * s; // `{`·`#`·`&`·따옴표 글 등 — 기본 폭
  }

  lr(it: Item, level: number, mode: string): Box {
    const c = this.seq(it[2], level, mode);
    const h = c.asc + c.desc;
    const lw = this.delimW(it[1], level, 0, h);
    const rw = this.delimW(it[3], level, 1, h);
    return new Box(lw + c.w + rw, c.asc, c.desc, "ORD", "STRUCT");
  }

  /** box{…} — 내용을 네모로 감싼다. */
  box(it: Item, level: number, mode: string): Box {
    const s = this.vs(level);
    const c = isEmptyGroup(it[1][0]) ? this.spaceBox(BOX_EMPTY_W * s, level) : this.seq(it[1], level, mode);
    return new Box(c.w + BOX_PAD * s, c.asc + BOX_TOP * s, c.desc + BOX_BOT * s, "ORD", "STRUCT");
  }

  /** underbrace{…}_{…} — 내용(level+1)을 큰 괄호 위에 두고 첨자(level+2)를 그 아래에 단다. 위·아래 첨자 폭은 같게 쓴다. */
  underbrace(baseIt: Item, subItems: Item[] | null, supItems: Item[] | null, level: number, mode: string): Box {
    const s = this.vs(level);
    const c = this.seq(baseIt[1], level + 1, mode);
    let sw = 0.0;
    let extra = 0.0;
    for (const items of [subItems, supItems]) {
      if (items !== null) {
        const b = this.seq(items, level + 2, mode);
        sw = Math.max(sw, b.w); // 폭은 둘 중 넓은 쪽, 높이는 각각 따로 늘어난다
        extra += Math.max(0.0, b.h * UB_SCRIPT_K - UB_SCRIPT_B * s);
      }
    }
    const w = Math.max(BRACE_MIN_W * s, c.w + sw);
    const h = c.h + UB_EXTRA_H * s + extra;
    const asc = UB_ASC * s;
    return new Box(w, asc, h - asc, "ORD", "STRUCT", 0.0, false, null, 0.0, "u");
  }

  /** `left {G} over {D} T right R` — 분모 쪽 [`{` G D], 분자 쪽 [T R] 로 쌓은 분수(leftBrace 참고). */
  lbfrac(it: Item, level: number, mode: string): Box {
    const s = this.vs(level);
    const g: Item[] = it[1].length ? it[1] : [["pad", 500.0]]; // 빈 `{}`도 빈 자리(500)를 차지한다
    const top = this.seq([["pad", 525.0], ...g, it[2]], level, mode); // 위: [`{`, 앞 묶음 내용, over의 분모]
    const t0 = this.seq(it[3], level, mode); // 아래: 이어지는 것 + 오른쪽 기호
    let bottom = t0;
    const rd: Item | null = it[4];
    if (rd !== null) {
      // 오른쪽 기호는 이어지는 것의 높이만큼 큰 기호이고, 그 첨자는 큰 기호의 위·아래에 붙는다
      const baseIt: Item = rd[0] === "script" ? rd[1] : rd;
      const tall = new Box(this.delimW(baseIt[1] !== null ? baseIt[1] : "?", level, 1, t0.h), t0.asc, t0.desc);
      const rbox = rd[0] === "script" ? this.scriptApply(tall, baseIt, null, rd[2], rd[3], level, mode) : tall;
      bottom = this.line([t0, rbox], level);
    }
    if (it.length > 5 && it[5].length) bottom = this.line([bottom, this.seq(it[5], level, mode)], level); // 오른쪽 기호 뒤에 이어지는 것
    const pad: number = this.F.consts.frac_pad[Math.min(level, 2)];
    const h = top.h + bottom.h + FRAC_GAP * s;
    const asc = top.h + (FRAC_GAP / 2 + FRAC_AXIS) * s;
    return new Box(Math.max(top.w, bottom.w) + pad, asc, h - asc, "ORD", "STRUCT");
  }

  decor(it: Item, level: number, mode: string): Box {
    return this.decorWrap(it[1], this.seq(it[2], level, mode), level);
  }

  /** 내용 상자 c에 장식(위줄·모자·점 …)을 씌운다. 장식 뒤의 첨자는 장식 안쪽(내용+첨자) 전체를 씌운 것처럼 잰다. */
  decorWrap(name: string, c: Box, level: number): Box {
    const s = this.vs(level);
    const k = this.F.consts;
    const pad: number = k.decor_pad[Math.min(level, 2)];
    const scale = pad ? pad / 105.0 : 1.0;
    let w: number;
    if (DECOR_WIDE.has(name)) {
      // 내용 폭 + 장식 여백, 다만 전체가 최소 폭(위줄류 630, 화살표 525)보다 좁아지진 않는다
      w = Math.max(c.w + pad, (name === "vec" ? 525.0 : 630.0) * scale);
    } else if (DECOR_NARROW.has(name)) {
      w = Math.max(c.w, Number(k.hat_w) * scale);
    } else if (DECOR_DOT.has(name)) {
      w = Math.max(c.w, DOT_W * scale);
    } else {
      w = c.w;
    }
    let asc = c.asc;
    let desc = c.desc;
    if (name === "underline") {
      desc += DECOR_TOP * s;
    } else if (name === "arch") {
      asc += DECOR_TOP * s; // 호는 위로 195, 아래로 65 더 나온다(합 260)
      desc += (ARCH_TOP - DECOR_TOP) * s;
    } else {
      asc += DECOR_TOP * s;
    }
    return new Box(w, asc, desc, "ORD", "STRUCT", c.ital, false, null, c.trail); // 위줄 아래 마지막 글자의 기울임 보정은 그대로
  }

  matrix(it: Item, level: number, mode: string): Box {
    const kind: string = it[1];
    const rows: Item[][] = it[2];
    const s = this.vs(level);
    const grid: Box[][] = rows.map((row) => row.map((cell) => this.seq(cell, level, mode)));
    let ncols = 0;
    for (const r of grid) ncols = Math.max(ncols, r.length);
    if (!grid.length || !ncols) return this.placeholder(level);
    const ph = this.placeholder(level);
    // 모자란 칸은 빈 칸 상자(ph)로 채워 잰 것과 같은 값을 칸 수(O(행×열))만큼 채우지 않고 O(칸 수)로 구한다
    let minlen = grid[0].length;
    for (const r of grid) minlen = Math.min(minlen, r.length);
    const colw: number[] = new Array(ncols).fill(0.0);
    for (const r of grid) {
      for (let c = 0; c < r.length; c++) {
        if (r[c].w > colw[c]) colw[c] = r[c].w;
      }
    }
    for (let c = minlen; c < ncols; c++) {
      if (ph.w > colw[c]) colw[c] = ph.w;
    }
    const gap: number = this.F.consts.col_gap[Math.min(level, 2)];
    let w = 0.0;
    for (const cw of colw) w += cw;
    w += gap * (ncols - 1);
    let total = 0.0;
    let firstAsc = 0.0;
    for (let ri = 0; ri < grid.length; ri++) {
      const r = grid[ri];
      let a = 0.0;
      let d = 0.0;
      for (const b of r) {
        if (b.asc > a) a = b.asc;
        if (b.desc > d) d = b.desc;
      }
      if (r.length < ncols) {
        a = Math.max(a, ph.asc);
        d = Math.max(d, ph.desc);
      }
      if (ri === 0) firstAsc = a;
      total += a + d;
    }
    total += ROW_GAP * s * (grid.length - 1);
    const asc = kind === "eqalign" ? firstAsc : total / 2 + MATRIX_AXIS * s;
    if (Object.prototype.hasOwnProperty.call(MATRIX_BRACKET, kind)) {
      const [l, r] = MATRIX_BRACKET[kind];
      w += this.bracketW(l, level, 0) + this.bracketW(r, level, 1);
    } else if (kind === "cases") {
      w += this.F.consts.cases_brace[Math.min(level, 2)];
    }
    return new Box(w, asc, total - asc, "ORD", "STRUCT");
  }

  script(it: Item, level: number, mode: string): Box {
    const baseIt: Item = it[1];
    const subItems: Item[] | null = it[2];
    const supItems: Item[] | null = it[3];
    if (baseIt[0] === "ubrace") return this.underbrace(baseIt, subItems, supItems, level, mode);
    const s = this.vs(level);
    let decorName: string | null = null;
    const pb = this.prevBox; // (중첩된 seq가 덮어쓰기 전에 지금 읽는다)
    let base: Box;
    if (baseIt[0] === "ghost" && pb !== null) {
      base = new Box(0.0, pb.asc, pb.desc); // 앞 요소에 못 붙은 `{}_{n}` — 폭 0, 높이는 앞 요소와 같다(실측)
    } else if (isEmptyGroup(baseIt) || baseIt[0] === "ghost") {
      // 맨 앞 `{}_{n}rm C_{r}`처럼 앞 요소가 없는 빈 묶음: 폭 0, 한/글이 쓰는 가상 바탕 상자
      base = new Box(0.0, EMPTY_BASE_A * s, EMPTY_BASE_D * s);
    } else if (baseIt[0] === "decor" && baseIt[2].length) {
      // 장식 뒤 첨자(`hat{a}^{2}`): 첨자는 장식 안쪽 내용에 붙고, 장식은 그 전체를 씌운다
      decorName = baseIt[1];
      base = this.seq(baseIt[2], level, mode);
    } else if (baseIt[0] === "obrace") {
      const c = this.seq(baseIt[1], level, mode); // overbrace{…}: 내용 위로 341 더 나오고, 첨자는 보통 첨자 규칙
      base = new Box(c.w, c.asc + OB_TOP * s, c.desc, "ORD", "STRUCT");
    } else {
      base = this.item(baseIt, level, mode);
    }
    return this.scriptApply(base, baseIt, decorName, subItems, supItems, level, mode);
  }

  /** 이미 잰 바탕 상자 base에 아래·위 첨자를 단 상자. */
  scriptApply(
    base: Box, baseIt: Item, decorName: string | null, subItems: Item[] | null, supItems: Item[] | null,
    level: number, mode: string,
  ): Box {
    const L1 = level + 1;
    const s = this.vs(level);
    const smode = baseIt[0] === "bold" ? "bold" : mode; // bold{x}^{2}의 첨자도 굵은 글자(실측)
    const sup = supItems !== null ? this.seq(supItems, L1, smode) : null;
    const sub = subItems !== null ? this.seq(subItems, L1, smode) : null;
    // 큰 연산자
    let bname: string | null = null;
    if (baseIt[0] === "tok" && (baseIt[1] as Tok).k === "kw") bname = (baseIt[1] as Tok).t;
    if (bname !== null && LIMIT_OPS.has(bname)) {
      const w = Math.max(base.w, sup ? sup.w : 0.0, sub ? sub.w : 0.0);
      const asc = base.asc + (sup ? sup.h * LIM_K : 0.0);
      const desc = base.desc + (sub ? sub.h * LIM_K : 0.0);
      return new Box(w, asc, desc, "ORD", "STRUCT");
    }
    if (bname !== null && INT_OPS.has(bname)) {
      let w = base.w;
      if (sup) w = Math.max(w, base.w + sup.w);
      if (sub) w = Math.max(w, base.w / 2 + sub.w);
      const asc = base.asc + (sup ? sup.h / 2 : 0.0);
      const desc = base.desc + (sub ? sub.h / 2 : 0.0);
      return new Box(w, asc, desc, "ORD", "STRUCT");
    }
    // 아래·위첨자는 같은 자리에서 시작해 더 넓은 쪽이 폭을 정한다. 대문자 위첨자 뒤엔 기울임 여백(trail)이 따라붙는다
    const w = base.w + (sup ? Math.max(sup.w, sub ? sub.w : 0.0) : sub ? sub.w : 0.0);
    const trail = sup ? base.ital : 0.0;
    let asc = base.asc;
    let desc = base.desc;
    if (sup) {
      const top = Math.max(SUP_MIN * s, base.asc - SUP_BASE * s) + sup.h;
      asc = Math.max(asc, top);
    }
    if (sub) {
      // 아래첨자 상자가 보통 상자(위 589.75·아래 92.75)보다 위·아래로 더 큰 만큼(dA·dD) 전체 아래쪽이 늘어난다(실측 회귀)
      const s1 = this.vs(L1);
      desc = Math.max(desc, base.desc + SUB_DROP * s + SUB_KA * (sub.asc - A0 * s1) + SUB_KD * (sub.desc - D0 * s1));
    }
    if (sup && baseIt[0] === "obrace") asc += OB_SUP_EXTRA * s;
    // 위줄·근호 같은 구조물 뒤의 첨자는 뒤 간격이 0이고, 글자·괄호 뒤의 첨자는 SCR 간격을 낸다
    const out = new Box(w, asc, desc, base.lc, "SCR", 0.0, false, null, trail);
    if (decorName !== null) return this.decorWrap(decorName, out, level);
    if (baseIt[0] === "obrace") {
      out.w = Math.max(out.w, BRACE_MIN_W * s); // 큰 괄호 자체의 최소 폭
      out.rc = "STRUCT";
      out.bk = "o";
    } else if (STRUCT_BASES.has(baseIt[0])) {
      out.rc = "STRUCT";
    }
    return out;
  }
}

/** 수식 문장의 폭·높이·기준선(%) — 한/글이 화면 배치에 쓰는 값. font 는 문서가 쓰는 수식 글꼴(미주 있으면 HYhwpEQ, 없으면 HancomEQN). */
export function measureEquation(script: string, font: EqFontName | string = "HancomEQN"): EqMetrics {
  const F = getFont(font);
  try {
    if (script !== null && script !== undefined && typeof script !== "string") throw new TypeError("수식 문장이 문자열이 아님");
    const toks = tokenize(script || "", F);
    const items = new Parser(toks, F).seq([], true);
    const box = new Layout(F).seq(items, 0, "it");
    const den = box.asc + box.desc;
    if (!(den !== 0)) throw new Error("zero height"); // 파이썬 ZeroDivisionError 와 같은 취급 → 아래 어림값
    const w = roundHalfUp(box.w);
    const h = Math.max(roundHalfUp(box.asc + box.desc), 1);
    const bl = roundHalfUp((100.0 * box.asc) / den);
    if (!Number.isFinite(w) || !Number.isFinite(h) || !Number.isFinite(bl)) throw new Error("not finite");
    return { width: Math.max(w, 1), height: h, baseLine: Math.min(Math.max(bl, 0), 100) };
  } catch {
    // 못 알아보는 문장(문자열이 아닌 값 포함) — 겹침을 피하려고 글자 수로 넉넉히 어림한다
    const n = Math.max(typeof script === "string" ? cpLen(script) : 0, 1);
    return { width: n * 700, height: 2400, baseLine: 66 };
  }
}
