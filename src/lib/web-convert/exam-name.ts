// 시험지 이름 규칙(§2, 2026-12-26 사용자 확정) — 문제 확인 화면의 '시험지 이름' 칸에 적은 이름이
// 받는 .hwpx 이름 · 내 파일함 이름 · 카카오톡 공유 제목이 된다. 문서 안에는 넣지 않는다(앱도 hwpx_writer 에 제목을 쓰는 곳이 없다).
//
// 이름은 올린 파일 이름(확장자 뺀 것)으로 미리 채워지고, 사용자가 고치면 이 규칙으로 정리한다.
//  · 파일 이름에 못 쓰는 글자(\ / : * ? " < > |)·제어문자 → 공백, 연속 공백 → 한 칸, 앞뒤 공백·끝의 점 제거
//  · 글자 방향을 뒤집는 제어문자(BiDi)는 뺀다 — 서버 file-box.ts sanitizeFileName 과 같은 목록
//  · Windows 예약 이름(CON·PRN·AUX·NUL·COM1~9·LPT1~9 — 점 뒤에 확장자가 붙어도 예약)은 뒤에 _ 를 붙인다
//  · 길이는 UTF-16 100칸까지(그림 문자 한가운데는 자르지 않는다). 서버 sanitizeFileName 이 120칸(확장자 포함)에서 자르므로 그 밑이라 서버가 또 자르지 않는다
//  · 정리하면 비는 이름은 '시험지'
// 앱(src/gui)은 시험지 이름을 넣으면 '_변환'을 붙이지 않는다 — 웹은 처음부터 붙이지 않으므로 같은 규칙이다.
//
// 순수 함수만 둔다(브라우저·Node 어디서든 시험할 수 있게). assemble.ts 의 hwpxFileName 이 이 파일을 쓴다.

export const DEFAULT_EXAM_NAME = "시험지";
/** 이름 한도(UTF-16 코드 단위) */
export const EXAM_NAME_MAX_UNITS = 100;

const BIDI = /[\u{202a}-\u{202e}\u{2066}-\u{2069}\u{200e}\u{200f}\u{061c}]/gu;
/** 올린 파일·직접 쓴 확장자 — 이름 끝의 이 확장자는 뗀다(.hwpx 는 우리가 한 번만 붙인다) */
const EXTENSION = /\.(pdf|png|jpe?g|webp|heic|heif|gif|bmp|hwpx?)$/i;
const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** UTF-16 코드 단위가 max 를 넘지 않게 코드 포인트 단위로 자른다 */
function cutUnits(text: string, max: number): string {
  let units = 0;
  let out = "";
  for (const ch of text) {
    if (units + ch.length > max) break;
    units += ch.length;
    out += ch;
  }
  return out;
}

/** 파일 이름으로 쓸 수 있게 정리한 이름(확장자 없음). 정리하면 비는 값은 "" — 부르는 쪽이 기본 이름으로 바꾼다. */
export function cleanExamName(raw: string): string {
  // 앞뒤 공백·못 쓰는 글자를 먼저 정리한 '뒤에' 확장자를 뗀다(12-26 B6) — 거꾸로면 '기말고사.hwpx ' 의 확장자를 못 알아봐
  // 공백이 정리된 뒤 '기말고사.hwpx' 가 남고, 받는 파일 이름이 '기말고사.hwpx.hwpx' 가 된다.
  let name = raw.replace(BIDI, "").replace(ILLEGAL, " ").replace(/\s+/g, " ").trim().replace(EXTENSION, "");
  name = cutUnits(name, EXAM_NAME_MAX_UNITS)
    // 자르다 남은 글자 이음(ZWJ)·끝의 점·공백
    .replace(/\u{200d}+$/u, "")
    .replace(/[.\s]+$/u, "");
  // Windows 는 이름 끝의 점·공백을 지운다 — 점으로만 된 이름("...")은 빈 이름이 된다
  if (!name) return "";
  const dot = name.indexOf(".");
  const base = dot < 0 ? name : name.slice(0, dot);
  if (RESERVED.test(base.trimEnd())) name = `${base}_${dot < 0 ? "" : name.slice(dot)}`;
  return name;
}

/** 올린 파일 이름 → 칸에 미리 채울 이름 */
export function defaultExamName(uploadName: string): string {
  return cleanExamName(uploadName) || DEFAULT_EXAM_NAME;
}

/**
 * 변환에 쓸 이름. edited: 사용자가 칸에 적은 값(고친 적 없거나 옛 보관본이면 null·undefined).
 * 빈 값·정리하면 빈 값이면 파일 이름으로 되돌린다.
 */
export function effectiveExamName(edited: string | null | undefined, uploadName: string): string {
  return (edited ? cleanExamName(edited) : "") || defaultExamName(uploadName);
}

/** 받는 파일 이름: 이름.hwpx */
export function examFileName(name: string): string {
  return `${cleanExamName(name) || DEFAULT_EXAM_NAME}.hwpx`;
}

/**
 * 칸을 벗어날 때 저장할 값. 정리한 이름이 파일 이름에서 온 기본 이름과 같거나 비면 null('고친 적 없음' — 파일 이름을 따라간다.
 * 사진을 더 올려 '사진 3장'이 '사진 4장'으로 바뀌어도 따라간다).
 */
export function normalizeExamNameInput(input: string, uploadName: string): string | null {
  const cleaned = cleanExamName(input);
  return cleaned && cleaned !== defaultExamName(uploadName) ? cleaned : null;
}
