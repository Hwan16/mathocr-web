// 정답 수식 파서 py·ts 대조 — 앱(src/answer_formula.py)이 만든 answer-formula.parity.json과 한 건씩 맞춘다.
// 묶음 다시 만들기: (도구 작업 사본에서) python tools/hwpx_web_parity.py formula --web <web 폴더>
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  FORMULA_MAX_LENGTH,
  FormulaInternalError,
  FormulaSyntaxError,
  parseFormula,
  type FormulaNode,
} from "./answer-formula.ts";
import { latexToHwp } from "./latex-to-hwp.ts";

type Tree = [string, string, Tree[]];

interface OkCase {
  source: string;
  ok: true;
  cleaned: string;
  latex: string;
  hwp: string;
  tree: Tree;
}
interface ErrorCase {
  source: string;
  ok: false;
  error?: string;
  crash?: string;
}
type Case = OkCase | ErrorCase;

const fixture = JSON.parse(readFileSync(new URL("./answer-formula.parity.json", import.meta.url), "utf8")) as {
  generatedFrom: string;
  cases: Case[];
};

function toTree(n: FormulaNode): Tree {
  return [n.kind, n.value, n.children.map(toTree)];
}

function label(s: string): string {
  return JSON.stringify(s.length > 40 ? `${s.slice(0, 40)}…(${s.length})` : s);
}

test("대조 묶음이 비어 있지 않다", () => {
  assert.ok(fixture.cases.length >= 150, `cases=${fixture.cases.length}`);
  assert.ok(fixture.cases.some((c) => c.ok));
  assert.ok(fixture.cases.some((c) => !c.ok && c.error));
});

for (const c of fixture.cases) {
  test(`앱과 같음: ${label(c.source)}`, () => {
    if (c.ok) {
      const r = parseFormula(c.source);
      assert.equal(r.source, c.cleaned, "벗긴 입력");
      assert.equal(r.latex, c.latex, "LaTeX");
      assert.deepEqual(toTree(r.previewNode), c.tree, "미리보기 구조");
      assert.equal(latexToHwp(r.latex), c.hwp, "한글 수식");
      return;
    }
    if (c.error !== undefined) {
      assert.throws(
        () => parseFormula(c.source),
        (e: unknown) => e instanceof FormulaSyntaxError && e.message === c.error,
        `오류 문구가 앱과 같아야 함: ${c.error}`,
      );
      return;
    }
    // 앱에서 Python 내부 예외가 나는 입력 — 웹은 FormulaInternalError로 같은 자리에서 멈춘다
    assert.throws(() => parseFormula(c.source), FormulaInternalError);
  });
}

test("정답 버튼 12개 표기가 모두 대조 묶음에 들어 있다", () => {
  // src/gui/answer_formula_dialog.py 버튼: 분수·√·xⁿ·xₙ·( )·|x|·±·π·∞·≤·≥·≠
  const buttons = ["()/()", "sqrt()", "x^()", "x_()", "()", "abs()", "±", "π", "∞", "≤", "≥", "≠"];
  const sources = new Set(fixture.cases.map((c) => c.source));
  for (const b of buttons) assert.ok(sources.has(b), b);
});

test("길이 제한은 코드 포인트 기준", () => {
  assert.equal(FORMULA_MAX_LENGTH, 240);
  assert.doesNotThrow(() => parseFormula("1".repeat(240)));
  assert.throws(() => parseFormula("1".repeat(241)), /240자 이내/);
});
