// 짧은 표기 정답 수식 → LaTeX. 앱 src/answer_formula.py를 그대로 옮긴 것이다(결과·오류 문구까지 같아야 한다).
//
// 정답 입력창에서는 LaTeX 문법을 보여 주지 않고 `sqrt(2)`, `1/2`, `x^2` 같은 짧은 표기를 받는다. 지원 범위만
// 엄격하게 파싱해 latex-to-hwp 변환기에 넘길 표준 LaTeX와 미리보기 구조를 만든다.
//
// 앱과 같은지는 answer-formula.test.ts가 앱이 만든 answer-formula.parity.json과 한 건씩 대조한다
// (`npm run test:answer-formula`, 묶음은 tools/hwpx_web_parity.py formula로 다시 만든다).
//
// Python과 JS가 갈리는 곳을 맞춘 것:
//   - 글자 위치·길이는 코드 포인트 기준(Python str). JS 문자열 인덱스(UTF-16)로 세면 그림 문자 등에서 갈린다.
//   - isspace·isdigit·isalpha·정규식 \d는 Python 유니코드 기준(hwpx/py.ts).
//   - 앱에서 isdigit()은 참인데 \d는 아닌 글자(², ① 등)는 Python 쪽 assert가 터진다(입력창이 받아
//     '입력 내용을 확인해주세요.'로 보여 준다). 여기서는 FormulaSyntaxError가 아닌 FormulaInternalError로 같은 자리에서 멈춘다.

import { pyIsAlpha, pyIsDigit, pyIsSpace, pyStrip } from "./hwpx/py.ts";

/** 지원하지 않거나 완성되지 않은 수식. message를 그대로 사용자에게 보여 준다 */
export class FormulaSyntaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FormulaSyntaxError";
  }
}

/** 앱이라면 Python 내부 예외가 났을 자리. 입력창은 이것을 '입력 내용을 확인해주세요.'로 보여 준다(앱 입력창과 같게) */
export class FormulaInternalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FormulaInternalError";
  }
}

export const FORMULA_MAX_LENGTH = 240;

export type FormulaNodeKind =
  | "atom"
  | "paren"
  | "root"
  | "abs"
  | "fraction"
  | "sup"
  | "sub"
  | "unary"
  | "binary"
  | "sequence";

export interface FormulaNode {
  readonly kind: FormulaNodeKind;
  readonly value: string;
  readonly children: readonly FormulaNode[];
}

export interface FormulaResult {
  /** 앞뒤 공백을 벗긴 입력 */
  readonly source: string;
  readonly latex: string;
  readonly previewNode: FormulaNode;
}

type TokenKind =
  | "OP"
  | "REL"
  | "POST"
  | "LPAREN"
  | "RPAREN"
  | "BAR"
  | "COMMA"
  | "ROOT"
  | "ABS"
  | "NUMBER"
  | "CONST"
  | "IDENT"
  | "EOF";

interface Token {
  readonly kind: TokenKind;
  readonly value: string;
  readonly pos: number;
}

function node(kind: FormulaNodeKind, value = "", children: readonly FormulaNode[] = []): FormulaNode {
  return { kind, value, children };
}

const TWO_CHAR_OPS: Readonly<Record<string, string>> = { "<=": "≤", ">=": "≥", "!=": "≠", "<>": "≠" };
const SINGLE: Readonly<Record<string, TokenKind>> = {
  "+": "OP", "-": "OP", "−": "OP", "±": "OP",
  "*": "OP", "×": "OP", "·": "OP", "÷": "OP", "/": "OP",
  "=": "REL", "<": "REL", ">": "REL", "≤": "REL", "≥": "REL", "≠": "REL",
  "^": "POST", "_": "POST", "(": "LPAREN", ")": "RPAREN",
  "|": "BAR", ",": "COMMA", "√": "ROOT",
};
// 붙여 쓰기 곱셈은 2x, 3sqrt(2), (a+b)(a-b)처럼 다음 항이 문자·상수·괄호인 경우만 허용한다.
// 숫자끼리 붙은 `1..2` 등을 곱셈으로 오인하지 않는다.
const IMPLICIT_ATOM_START: ReadonlySet<TokenKind> = new Set(["IDENT", "CONST", "LPAREN", "ROOT"]);
const STOPS: ReadonlySet<TokenKind> = new Set(["EOF", "RPAREN", "BAR", "COMMA"]);

// Python 정규식 \d(str 패턴) = 유니코드 10진 숫자(Nd)
const NUMBER_RE = /^(?:\p{Nd}+(?:\.\p{Nd}+)?|\.\p{Nd}+)/u;
const ASCII_WORD_RE = /^[A-Za-z]+/;
const HANGUL_ONE_RE = /^[가-힣ㄱ-ㅎㅏ-ㅣ]/u;
const HANGUL_RUN_RE = /^[가-힣ㄱ-ㅎㅏ-ㅣ]+/u;

function tokenize(source: string): Token[] {
  // Python str과 같이 코드 포인트 단위로 센다
  const cps = Array.from(source);
  const rest = (i: number) => cps.slice(i).join("");
  const tokens: Token[] = [];
  let i = 0;
  while (i < cps.length) {
    const ch = cps[i];
    if (pyIsSpace(ch)) {
      i += 1;
      continue;
    }
    const pair = ch + (cps[i + 1] ?? "");
    if (Object.prototype.hasOwnProperty.call(TWO_CHAR_OPS, pair)) {
      tokens.push({ kind: "REL", value: TWO_CHAR_OPS[pair], pos: i });
      i += 2;
      continue;
    }
    if (pyIsDigit(ch) || (ch === "." && i + 1 < cps.length && pyIsDigit(cps[i + 1]))) {
      const match = NUMBER_RE.exec(rest(i));
      if (match === null) {
        // 앱: assert match is not None 이 터지는 자리(², ① 처럼 isdigit만 참인 글자)
        throw new FormulaInternalError(`숫자를 읽지 못했습니다: ${ch}`);
      }
      const value = match[0];
      tokens.push({ kind: "NUMBER", value, pos: i });
      i += Array.from(value).length;
      continue;
    }
    if (ch === "π" || ch === "∞") {
      tokens.push({ kind: "CONST", value: ch, pos: i });
      i += 1;
      continue;
    }
    if (ch.codePointAt(0)! < 0x80 && pyIsAlpha(ch)) {
      const match = ASCII_WORD_RE.exec(rest(i));
      if (match === null) throw new FormulaSyntaxError("영문 입력을 확인해주세요.");
      const value = match[0];
      if (value === "sqrt") {
        tokens.push({ kind: "ROOT", value, pos: i });
      } else if (value === "pi" || value === "infty" || value === "inf") {
        tokens.push({ kind: "CONST", value: value === "pi" ? "π" : "∞", pos: i });
      } else if (value === "abs") {
        tokens.push({ kind: "ABS", value, pos: i });
      } else if (value.length === 1) {
        tokens.push({ kind: "IDENT", value, pos: i });
      } else {
        throw new FormulaSyntaxError(
          `'${value}'은 현재 수식 범위에서 지원하지 않습니다. ` + "한글 변환 후 후보정해주세요.",
        );
      }
      i += value.length;
      continue;
    }
    // Windows 한글 입력기는 조합 중인 글자를 ㄱ/ㅏ처럼 낱자로 잠시 전달한다.
    // 그 상태도 일반 입력 오류로 처리해 오류창으로 번지지 않게 한다.
    if (HANGUL_ONE_RE.test(ch)) {
      const match = HANGUL_RUN_RE.exec(rest(i));
      const value = match ? match[0] : ch;
      if (value === "루트") {
        tokens.push({ kind: "ROOT", value, pos: i });
        i += 2;
        continue;
      }
      throw new FormulaSyntaxError("한글은 수식 입력에서 지원하지 않습니다.");
    }
    if (pyIsAlpha(ch)) {
      throw new FormulaSyntaxError(`'${ch}' 문자는 수식 입력에서 지원하지 않습니다.`);
    }
    const kind = Object.prototype.hasOwnProperty.call(SINGLE, ch) ? SINGLE[ch] : undefined;
    if (kind) {
      tokens.push({ kind, value: ch === "−" ? "-" : ch, pos: i });
      i += 1;
      continue;
    }
    throw new FormulaSyntaxError(`'${ch}' 문자는 수식 입력에서 지원하지 않습니다.`);
  }
  tokens.push({ kind: "EOF", value: "", pos: cps.length });
  return tokens;
}

class Parser {
  private index = 0;
  private readonly tokens: Token[];

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private get current(): Token {
    return this.tokens[this.index];
  }

  private take(): Token {
    const token = this.current;
    this.index += 1;
    return token;
  }

  private accept(kind: TokenKind): Token | null {
    return this.current.kind === kind ? this.take() : null;
  }

  private expect(kind: TokenKind, message: string): Token {
    const token = this.accept(kind);
    if (token === null) throw new FormulaSyntaxError(message);
    return token;
  }

  parse(): FormulaNode {
    if (this.current.kind === "EOF") throw new FormulaSyntaxError("수식을 입력해주세요.");
    const result = this.parseSequence();
    const end: Token = this.current;
    if (end.kind !== "EOF") {
      if (end.kind === "RPAREN") throw new FormulaSyntaxError("닫는 괄호가 하나 더 있습니다.");
      throw new FormulaSyntaxError(`'${end.value}' 앞뒤를 확인해주세요.`);
    }
    return result;
  }

  private parseSequence(): FormulaNode {
    const nodes = [this.parseRelation()];
    while (this.accept("COMMA")) {
      const kind = this.current.kind;
      if (kind === "EOF" || kind === "RPAREN" || kind === "BAR") {
        throw new FormulaSyntaxError("쉼표 뒤에 값을 입력해주세요.");
      }
      nodes.push(this.parseRelation());
    }
    if (nodes.length === 1) return nodes[0];
    return node("sequence", "", nodes);
  }

  private parseRelation(): FormulaNode {
    let left = this.parseSum();
    while (this.current.kind === "REL") {
      const op = this.take().value;
      if (STOPS.has(this.current.kind)) throw new FormulaSyntaxError(`'${op}' 뒤에 값을 입력해주세요.`);
      const right = this.parseSum();
      left = node("binary", op, [left, right]);
    }
    return left;
  }

  private parseSum(): FormulaNode {
    let left = this.parseProduct();
    while (this.current.kind === "OP" && (this.current.value === "+" || this.current.value === "-" || this.current.value === "±")) {
      const op = this.take().value;
      if (STOPS.has(this.current.kind)) throw new FormulaSyntaxError(`'${op}' 뒤에 값을 입력해주세요.`);
      const right = this.parseProduct();
      left = node("binary", op, [left, right]);
    }
    return left;
  }

  private parseProduct(): FormulaNode {
    let left = this.parseUnary();
    for (;;) {
      const cur = this.current;
      if (cur.kind === "OP" && ["*", "×", "·", "÷", "/"].includes(cur.value)) {
        const op = this.take().value;
        if (STOPS.has(this.current.kind)) throw new FormulaSyntaxError(`'${op}' 뒤에 값을 입력해주세요.`);
        const right = this.parseUnary();
        if (op === "/") {
          // (a+b)/(c-d)의 괄호는 입력 구조를 묶기 위한 것이므로 분수선이 이미 그 역할을 하는
          // 최종 수식에서는 바깥 한 겹을 제거한다.
          const numerator = left.kind === "paren" ? left.children[0] : left;
          const denominator = right.kind === "paren" ? right.children[0] : right;
          left = node("fraction", op, [numerator, denominator]);
        } else {
          left = node("binary", op, [left, right]);
        }
        continue;
      }
      // 2x, 3sqrt(2), (a+b)(a-b) 같은 붙여 쓰기
      if (IMPLICIT_ATOM_START.has(cur.kind) || cur.kind === "ABS") {
        const right = this.parseUnary();
        left = node("binary", "implicit", [left, right]);
        continue;
      }
      return left;
    }
  }

  private parseUnary(): FormulaNode {
    const cur = this.current;
    if (cur.kind === "OP" && (cur.value === "+" || cur.value === "-" || cur.value === "±")) {
      const op = this.take().value;
      return node("unary", op, [this.parseUnary()]);
    }
    if (this.accept("ROOT")) {
      let child: FormulaNode;
      if (this.accept("LPAREN")) {
        child = this.parseSequence();
        this.expect("RPAREN", "루트의 닫는 괄호가 필요합니다.");
      } else {
        child = this.parseUnary();
      }
      return this.parsePostfix(node("root", "", [child]));
    }
    if (this.accept("ABS")) {
      this.expect("LPAREN", "절댓값은 abs(값)처럼 입력해주세요.");
      const child = this.parseSequence();
      this.expect("RPAREN", "절댓값의 닫는 괄호가 필요합니다.");
      return this.parsePostfix(node("abs", "", [child]));
    }
    return this.parsePostfix(this.parsePrimary());
  }

  private parsePostfix(base: FormulaNode): FormulaNode {
    let result = base;
    while (this.current.kind === "POST") {
      const op = this.take().value;
      if (STOPS.has(this.current.kind)) {
        const name = op === "^" ? "지수" : "아래첨자";
        throw new FormulaSyntaxError(`${name} 값을 입력해주세요.`);
      }
      let value: FormulaNode;
      if (this.accept("LPAREN")) {
        value = this.parseSequence();
        this.expect("RPAREN", "첨자의 닫는 괄호가 필요합니다.");
      } else {
        value = this.parseUnary();
      }
      result = node(op === "^" ? "sup" : "sub", "", [result, value]);
    }
    return result;
  }

  private parsePrimary(): FormulaNode {
    const token = this.current;
    if (token.kind === "NUMBER" || token.kind === "IDENT" || token.kind === "CONST") {
      this.take();
      return node("atom", token.value);
    }
    if (this.accept("LPAREN")) {
      if (this.current.kind === "RPAREN") throw new FormulaSyntaxError("괄호 안에 값을 입력해주세요.");
      const child = this.parseSequence();
      this.expect("RPAREN", "닫는 괄호가 필요합니다.");
      return node("paren", "", [child]);
    }
    if (this.accept("BAR")) {
      if (this.current.kind === "BAR") throw new FormulaSyntaxError("절댓값 안에 값을 입력해주세요.");
      const child = this.parseSequence();
      this.expect("BAR", "절댓값을 닫는 | 기호가 필요합니다.");
      return node("abs", "", [child]);
    }
    if (token.kind === "RPAREN") throw new FormulaSyntaxError("괄호 안의 수식을 확인해주세요.");
    throw new FormulaSyntaxError("숫자나 문자를 입력해주세요.");
  }
}

const LATEX_OP: Readonly<Record<string, string>> = {
  "±": "\\pm", "*": "\\times", "×": "\\times", "·": "\\cdot",
  "÷": "\\div", "≤": "\\leq", "≥": "\\geq", "≠": "\\neq",
};

function latexOp(op: string): string {
  return Object.prototype.hasOwnProperty.call(LATEX_OP, op) ? LATEX_OP[op] : op;
}

function toLatex(n: FormulaNode): string {
  const [a, b] = n.children;
  switch (n.kind) {
    case "atom":
      if (n.value === "π") return "\\pi";
      if (n.value === "∞") return "\\infty";
      return n.value;
    case "paren":
      return `\\left(${toLatex(a)}\\right)`;
    case "root":
      return `\\sqrt{${toLatex(a)}}`;
    case "abs":
      return `\\left|${toLatex(a)}\\right|`;
    case "fraction":
      return `\\frac{${toLatex(a)}}{${toLatex(b)}}`;
    case "sup":
    case "sub":
      return `${toLatex(a)}${n.kind === "sup" ? "^" : "_"}{${toLatex(b)}}`;
    case "unary":
      return `${latexOp(n.value)}${toLatex(a)}`;
    case "sequence":
      return n.children.map(toLatex).join(", ");
    case "binary":
      if (n.value === "implicit") return `${toLatex(a)} ${toLatex(b)}`;
      return `${toLatex(a)} ${latexOp(n.value)} ${toLatex(b)}`;
    default:
      throw new FormulaSyntaxError("수식을 변환하지 못했습니다.");
  }
}

/** 지원 표기를 LaTeX와 미리보기 구조로 바꾼다. 지원하지 않거나 덜 쓴 수식은 FormulaSyntaxError */
export function parseFormula(source: string): FormulaResult {
  const cleaned = pyStrip(source);
  if (Array.from(cleaned).length > FORMULA_MAX_LENGTH) {
    throw new FormulaSyntaxError(`수식은 ${FORMULA_MAX_LENGTH}자 이내로 입력해주세요.`);
  }
  const tokens = tokenize(cleaned);
  const tree = new Parser(tokens).parse();
  return { source: cleaned, latex: toLatex(tree), previewNode: tree };
}
