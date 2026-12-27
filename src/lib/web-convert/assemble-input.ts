// 결과 해석 뒤·조립 전에 앱이 문제 데이터에 하는 손질 — 인식 실패 문제의 이미지 대체, 문제 그림 붙이기.
//
// 원본 = 앱 src/gui/converter_worker.py(출시 브랜치 308f219):
//   - _process_one_problem 실패 대체(199-209): '(OCR 인식 실패 — 원본 이미지)' 글 + 그 문제 크롭 그림
//   - _do_convert_inner 문제 본문 그림 부착(949-954): 그림마다 줄바꿈 + 그림을 문제 끝에 덧붙임(인식 실패 문제에도)
// 정답 표기(①~⑤)는 조립기(lib/hwpx — 앱 hwp_layout 499-509)가 하므로 여기서 하지 않는다.
// 같은 결과인지는 parse-problem.test.ts의 '조립' 대조(앱이 같은 손질로 만든 HWPX와 zip 항목 전부 비교)로 확인한다.

import type { AnswerMode, WebProblem } from "./types.ts";

/** 앱 converter_worker와 같은 글자 — 학생 배부 문서에 그대로 찍힌다 */
export const OCR_FAILED_TEXT = "(OCR 인식 실패 — 원본 이미지)";

/** 인식에 실패한 문제 — 안내 글 + 그 문제 크롭 그림(ref). 정답 칸은 앱 문제 칸처럼 빈 값은 null·"auto"로. */
export function failedProblem(
  number: number,
  imageRef: string,
  answers: { answer?: string | null; answerLatex?: string | null; answerMode?: AnswerMode | null } = {},
): WebProblem {
  return {
    number,
    elements: [
      { type: "text", content: OCR_FAILED_TEXT },
      { type: "image", ref: imageRef, width: null, height: null },
    ],
    choices: [],
    answer: answers.answer || null,
    answerLatex: answers.answerLatex || null,
    answerMode: answers.answerMode || "auto",
    solutionElements: [],
    endnoteNote: null,
  };
}

/** 문제 본문에 그림 붙이기 — 그림마다 줄바꿈 + 그림(자동 크기). 원본은 바꾸지 않는다. */
export function attachFigures(problem: WebProblem, refs: string[]): WebProblem {
  if (!refs.length) return problem;
  return {
    ...problem,
    elements: [
      ...problem.elements,
      ...refs.flatMap((ref) => [
        { type: "line_break" as const },
        { type: "image" as const, ref, width: null, height: null },
      ]),
    ],
  };
}
