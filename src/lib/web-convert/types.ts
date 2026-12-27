// 웹 변환 문제 데이터 — 결과 해석(parse-problem.ts)·조립(@/lib/hwpx)·미리보기가 같이 쓰는 모양(설계서 §1-3·부록 B).
//
// 조립기 입력 타입(lib/hwpx/types.ts — 앱 src/models.py를 camelCase로 옮긴 것)과 같고, 그림만 바이트 대신 ref다.
// 서버 응답(JSON)에는 바이트를 못 실으니 ref("fig:p2:k1"·"failcrop:7" 같은 이름)로 가리키고, 조립 직전에
// toAssemblerProblems로 바이트를 채워 buildHwpx에 넘긴다.
//
// 이 파일은 타입과 작은 순수 함수뿐이라 브라우저·서버 어디서 가져와도 된다(타입은 ../hwpx/types.ts에서 직접).

import type {
  Choice,
  Element,
  EquationElement,
  LineBreakElement,
  Problem,
  TextElement,
} from "../hwpx/types.ts";

export type { AnswerMode, EquationElement, LineBreakElement, TextElement } from "../hwpx/types.ts";

/** 그림 — 바이트 대신 이름(ref). 크기는 mm, 둘 다 있으면(0이 아니면) 그 크기, 아니면 단 너비에 맞춰 자동 */
export interface WebImageElement {
  type: "image";
  ref: string;
  width?: number | null;
  height?: number | null;
}

export interface WebBoxElement {
  type: "box";
  /** "bogi" = <보기> 표, 그 밖(기본 "condition") = 조건 박스 */
  kind?: string;
  elements: WebElement[];
}

export interface WebTableElement {
  type: "table";
  /** rows[행][열] = 칸 내용 */
  rows: WebElement[][][];
}

export type WebElement =
  | TextElement
  | EquationElement
  | LineBreakElement
  | WebImageElement
  | WebBoxElement
  | WebTableElement;

export interface WebChoice {
  label: string;
  elements: WebElement[];
}

/** 문제 하나 — 조립기 Problem과 같고 요소만 WebElement(그림 = ref) */
export interface WebProblem extends Omit<Problem, "elements" | "choices" | "solutionElements"> {
  elements: WebElement[];
  choices?: WebChoice[];
  solutionElements?: WebElement[];
}

/** 그림 ref → 바이트. 모르는 ref면 오류를 던지게 둔다(빠진 그림을 조용히 넘기지 않음). */
export type ImageResolver = (ref: string) => Uint8Array;

/** 웹 문제 데이터 → 조립기 입력(그림 ref를 바이트로). 원본은 바꾸지 않는다. */
export function toAssemblerProblems(problems: WebProblem[], resolve: ImageResolver): Problem[] {
  const el = (e: WebElement): Element => {
    switch (e.type) {
      case "image":
        return { type: "image", data: resolve(e.ref), width: e.width, height: e.height };
      case "box":
        return { type: "box", kind: e.kind, elements: e.elements.map(el) };
      case "table":
        return { type: "table", rows: e.rows.map((row) => row.map((cell) => cell.map(el))) };
      default:
        return e;
    }
  };
  const choice = (c: WebChoice): Choice => ({ label: c.label, elements: c.elements.map(el) });
  return problems.map((p) => ({
    ...p,
    elements: p.elements.map(el),
    choices: p.choices?.map(choice),
    solutionElements: p.solutionElements?.map(el),
  }));
}
