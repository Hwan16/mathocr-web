// 수식 정답 입력의 12개 버튼(분수·√·지수·아래첨자·괄호·절댓값·±·π·∞·≤·≥·≠) — 눌렀을 때 글이 어떻게 바뀌고 커서가 어디에 서는지.
// 앱 정답 수식 창(src/gui/answer_formula_dialog.py _insert_formula)과 똑같이 한다. 순수 함수라 Node 에서 시험한다(answer-palette.test.ts).
//   √     sqrt(선택)        — 선택이 없으면 괄호 안에 커서
//   분수  (선택)/()          — 선택이 없으면 분자 괄호 안, 있으면 분모 괄호 안
//   지수  선택^() · x^()     — 괄호 안에 커서(선택이 없으면 x 를 앞에 붙인다)
//   첨자  선택_() · x_()
//   괄호  (선택)             — 선택이 없으면 괄호 안
//   절댓값 abs(선택)
//   ± π ∞ ≤ ≥ ≠             — 그 글자를 그대로(선택이 있으면 바꿔 넣는다)
// 글자 수 상한(max)을 넘으면 넣지 않는다(null).

export type PaletteAction =
  | "fraction"
  | "sqrt"
  | "power"
  | "subscript"
  | "paren"
  | "abs"
  | "plusminus"
  | "pi"
  | "infinity"
  | "lte"
  | "gte"
  | "neq";

export interface PaletteKey {
  action: PaletteAction;
  /** 버튼에 보이는 글 */
  label: string;
  /** 스크린리더 이름 */
  name: string;
}

/** 버튼 순서 — 앱 창과 같다(6개씩 두 줄) */
export const PALETTE_KEYS: readonly PaletteKey[] = [
  { action: "fraction", label: "분수", name: "분수" },
  { action: "sqrt", label: "√", name: "제곱근" },
  { action: "power", label: "xⁿ", name: "지수" },
  { action: "subscript", label: "xₙ", name: "아래첨자" },
  { action: "paren", label: "( )", name: "괄호" },
  { action: "abs", label: "|x|", name: "절댓값" },
  { action: "plusminus", label: "±", name: "플러스 마이너스" },
  { action: "pi", label: "π", name: "파이" },
  { action: "infinity", label: "∞", name: "무한대" },
  { action: "lte", label: "≤", name: "작거나 같다" },
  { action: "gte", label: "≥", name: "크거나 같다" },
  { action: "neq", label: "≠", name: "같지 않다" },
];

const SYMBOL: Partial<Record<PaletteAction, string>> = {
  plusminus: "±",
  pi: "π",
  infinity: "∞",
  lte: "≤",
  gte: "≥",
  neq: "≠",
};

export interface PaletteResult {
  text: string;
  /** 바뀐 글에서 커서(코드 단위 위치) */
  caret: number;
}

/**
 * 버튼을 눌렀을 때의 새 글과 커서.
 * @param start·end 선택 범위(선택이 없으면 둘 다 커서 위치). 범위를 벗어나면 글 안으로 맞춘다.
 */
export function applyPalette(action: PaletteAction, text: string, start: number, end: number, max: number): PaletteResult | null {
  const a = Math.max(0, Math.min(start, text.length));
  const b = Math.max(a, Math.min(end, text.length));
  const selected = text.slice(a, b);
  const has = selected.length > 0;
  let inserted: string;
  let caret: number;
  switch (action) {
    case "sqrt":
      inserted = `sqrt(${selected})`;
      caret = a + inserted.length - (has ? 0 : 1);
      break;
    case "fraction":
      inserted = `(${selected})/()`;
      caret = has ? a + inserted.length - 1 : a + 1;
      break;
    case "power":
      inserted = has ? `${selected}^()` : "x^()";
      caret = a + inserted.length - 1;
      break;
    case "subscript":
      inserted = has ? `${selected}_()` : "x_()";
      caret = a + inserted.length - 1;
      break;
    case "paren":
      inserted = `(${selected})`;
      caret = a + inserted.length - (has ? 0 : 1);
      break;
    case "abs":
      inserted = `abs(${selected})`;
      caret = a + inserted.length - (has ? 0 : 1);
      break;
    default: {
      inserted = SYMBOL[action] ?? "";
      caret = a + inserted.length;
    }
  }
  const next = text.slice(0, a) + inserted + text.slice(b);
  if (next.length > max) return null;
  return { text: next, caret };
}
