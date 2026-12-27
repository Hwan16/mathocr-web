// 날짜 글자 — 화면 문구용(copy.ts 가 쓴다). copy.ts 는 Node 에서 못 불러서(plans.ts 가 확장자 없이 가져옴) 따로 둔다.
// 보관 만료는 한국 시간 23:59:59 라서, 브라우저 시간대(해외·여행 중)와 상관없이 한국 날짜로 보여 준다
// (file-box-types.ts 의 formatDay 와 같은 계산).

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

function kstParts(d: Date) {
  const k = new Date(d.getTime() + KST_OFFSET_MS);
  return { y: k.getUTCFullYear(), m: k.getUTCMonth() + 1, d: k.getUTCDate() };
}

/** 2027년 1월 14일 */
export function kstDateKo(d: Date): string {
  const p = kstParts(d);
  return `${p.y}년 ${p.m}월 ${p.d}일`;
}

/** 2027. 01. 14 (pad 끄면 2027. 1. 14) */
export function kstDateDots(d: Date, pad: boolean): string {
  const p = kstParts(d);
  const two = (n: number) => (pad ? String(n).padStart(2, "0") : String(n));
  return `${p.y}. ${two(p.m)}. ${two(p.d)}`;
}

/** 한국 날짜의 일련번호 — 두 날짜의 차이(D-n)를 셀 때 쓴다 */
export function kstDayNumber(d: Date): number {
  return Math.floor((d.getTime() + KST_OFFSET_MS) / 86_400_000);
}

/** 1월 14일 */
export function kstMonthDay(d: Date): string {
  const p = kstParts(d);
  return `${p.m}월 ${p.d}일`;
}
