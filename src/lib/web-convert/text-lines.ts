// 문장 줄 나누기 — 한 문단의 문장을 문장마다 한 줄로 보이게 할 때(12-26 F4 보관 묻기 카드).
// 글자는 바꾸지 않는다: 줄을 공백 한 칸으로 이으면 원문과 같다. 승인 문구(FILE_BOX_ASK 등)를 건드리지 않고 화면에서만 나눈다.

/** 마침표·물음표·느낌표 뒤 공백에서 문장을 나눈다(소수점·마침표 없는 끝 글은 나누지 않는다). 앞뒤 공백은 뗀다 */
export function sentenceLines(text: string): string[] {
  return text
    .trim()
    .split(/(?<=[.?!])\s+/)
    .filter((line) => line !== "");
}
