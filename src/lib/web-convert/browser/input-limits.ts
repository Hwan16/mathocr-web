// 올린 파일 한도 — 12-15 사용자 결정(WEB_CONVERT_FLOW_SPEC §1-D).
//  · 사진: 앱 MAX_IMAGE_COUNT 와 같은 10장([사진 더 넣기] 포함 합계).
//  · PDF: 쪽 수는 사실상 제한 없음 — 브라우저가 못 버티는 것만 막는 '안전선'(100MB·100쪽). 넘을 때만 안내한다.
// 화면 문구는 copy.ts FILE_ERROR 가 코드(code)별로 정한다.

export interface InputLimits {
  pdfMaxBytes: number;
  pdfMaxPages: number;
  photoMaxCount: number;
}

const MB = 1024 * 1024;

/** 웹에서 받는 파일 한도(브라우저 안전선). */
export const INPUT_LIMITS: InputLimits = { pdfMaxBytes: 100 * MB, pdfMaxPages: 100, photoMaxCount: 10 };

export type InputLimitCode = "empty" | "pdf_too_large" | "pdf_too_many_pages" | "too_many_photos";

/** 파일 크기만으로(열기 전) 거를 수 있는 것. */
export function checkPdfBytes(byteLength: number, limits: InputLimits = INPUT_LIMITS): InputLimitCode | null {
  if (byteLength <= 0) return "empty";
  return byteLength > limits.pdfMaxBytes ? "pdf_too_large" : null;
}

/** 연 뒤 쪽 수. */
export function checkPdfPages(numPages: number, limits: InputLimits = INPUT_LIMITS): InputLimitCode | null {
  if (numPages <= 0) return "empty";
  return numPages > limits.pdfMaxPages ? "pdf_too_many_pages" : null;
}

export function checkPhotoCount(count: number, limits: InputLimits = INPUT_LIMITS): InputLimitCode | null {
  if (count <= 0) return "empty";
  return count > limits.photoMaxCount ? "too_many_photos" : null;
}
