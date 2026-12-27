// 수식(MathML) 보정 CSS 가 globals.css 에서 빠지지 않았는지 지키는 시험.
// 이 두 규칙이 없으면 결과 미리보기·내 파일함의 행렬·연립이 납작해지고 첨자 위치가 틀어진다(12-13 사용자 캡처 4.png).
// 브라우저가 아니라 CSS 글을 읽어 확인한다 — 실제 렌더는 캡처로 본다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** 선택자가 정확히 일치하는 규칙의 선언 본문. 같은 선택자가 여럿이면 모두 이어 붙인다. */
function bodyOf(selector: string): string {
  const out: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    const sels = m[1].split(",").map((s) => s.trim());
    if (sels.includes(selector)) out.push(m[2]);
  }
  return out.join(";");
}

const decl = (body: string, prop: string): string | null => {
  const m = body.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i"));
  return m ? m[1].trim() : null;
};

test("전역 * 규칙이 글꼴을 직접 건다는 전제(이게 바뀌면 아래 보정도 다시 본다)", () => {
  assert.match(decl(bodyOf("*"), "font-family") ?? "", /var\(--font-kr\)/);
});

test("math * 는 글꼴을 상속한다 — 수식 자식 요소가 본문 글꼴로 덮이지 않게", () => {
  assert.equal(decl(bodyOf("math *"), "font-family"), "inherit");
});

test("math mtd 는 브라우저 기본 여백(0.5ex 0.4em)을 되돌린다 — Tailwind 리셋이 지운 행렬 줄 간격", () => {
  assert.equal(decl(bodyOf("math mtd"), "padding"), "0.5ex 0.4em");
});

test("보정 규칙은 !important 를 쓰지 않는다 — temml 이 인라인으로 정한 열 여백(padding-left:0)이 이겨야 한다", () => {
  assert.ok(!/!important/i.test(bodyOf("math mtd")));
  assert.ok(!/!important/i.test(bodyOf("math *")));
});
