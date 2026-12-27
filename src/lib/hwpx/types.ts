// HWPX 조립기 입력 모양 — 앱 `src/models.py`(Problem·Element)를 그대로 옮긴 것.
//
// 앱 조립기(`src/hwpx_writer.py` HwpxWriter.generate)가 받는 문제 목록과 같은 정보를 담는다.
// 필드 이름만 camelCase로 바꿨다(answer_latex → answerLatex 등). 그림은 앱이 파일 경로를 받지만 서버에는
// 파일이 없으므로 그림 바이트를 그대로 받는다(PNG·JPEG·GIF·BMP — 앱 HwpxWriter가 그대로 넣는 형식).

export type AnswerMode = "auto" | "multiple_choice" | "short_answer";

export interface TextElement {
  type: "text";
  content: string;
  bold?: boolean;
}

export interface EquationElement {
  type: "equation";
  /** 한글 수식 문법 문자열. latex가 있으면 latex를 변환해 쓴다(앱과 같음). */
  content?: string;
  /** true=글 안 수식(기본), false=별도 줄 수식 */
  inline?: boolean;
  /** LaTeX 원본 — 있으면(빈 문자열이 아니면) content 대신 쓴다 */
  latex?: string | null;
}

export interface ImageElement {
  type: "image";
  /** 그림 파일 바이트(PNG·JPEG·GIF·BMP) */
  data: Uint8Array;
  /** mm. 둘 다 있으면(0이 아니면) 그 크기로, 아니면 단 너비에 맞춰 자동 */
  width?: number | null;
  height?: number | null;
}

export interface LineBreakElement {
  type: "line_break";
}

export interface BoxElement {
  type: "box";
  /** "bogi" = <보기> 표, 그 밖(기본 "condition") = 조건 박스(문단 테두리) */
  kind?: string;
  elements: Element[];
}

export interface TableElement {
  type: "table";
  /** rows[행][열] = 칸 내용 */
  rows: Element[][][];
}

export type Element =
  | TextElement
  | EquationElement
  | ImageElement
  | LineBreakElement
  | BoxElement
  | TableElement;

export interface Choice {
  /** "①", "ㄱ" 등 */
  label: string;
  elements: Element[];
}

export interface Problem {
  number: number;
  elements: Element[];
  choices?: Choice[];
  /** 정답(미주). 객관식이고 1~50 정수면 ①~㊿로 */
  answer?: string | null;
  /** 수식 정답 LaTeX — 있으면 answer보다 우선 */
  answerLatex?: string | null;
  answerMode?: AnswerMode;
  /** 미주에 들어갈 해설 본문 */
  solutionElements?: Element[];
  /** 해설이 없을 때 미주에 대신 적을 안내(예: 해설 생성 실패) */
  endnoteNote?: string | null;
}

export interface BuildHwpxOptions {
  /** content.hpf의 만든 날짜·고친 날짜(UTC). 기본은 지금 — 대조 시험에서 고정할 때만 넘긴다 */
  now?: Date;
}
