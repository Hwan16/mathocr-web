import { AI_SOLUTION_PROMO_PRICE, AI_SOLUTION_REGULAR_PRICE, isAiSolutionPromoActive } from "./ai-solution";
// 요금제 3종 — 가격/유효기간의 단일 출처(Single Source of Truth).
// 가격 페이지가 이 상수를 사용하고, 결제(나이스) 연동 충전 로직도 같은 값을 재사용한다.
//
// ⚠️ 가격 비교 표시 원칙 (2026-07-12 감사 LA-01):
//   취소선 "정가"와 할인율(listPrice/discountPct)은 제거했다 — 실제로 그 가격에
//   판매한 이력이 없어 표시광고법상 '거짓 할인'(종전거래가격 요건 미충족)이 될
//   수 있다. 대신 실재하는 우리 판매가끼리의 단가 비교(savePctVsStarter)만 쓴다.
//   할인 표시를 되살리려면 해당 정가로 상당 기간 실판매한 증빙이 먼저 필요하다.
//
// perUnit: 크레딧당 단가 원 단위 표기(올림 — 실제보다 싸게 보이지 않는 방향).
// savePctVsStarter: Starter 실단가(199원) 대비 절약률, 내림(과장 방지).
//   Basic: 1 - (34900/200)/199 = 12.3% → 12 / Pro: 1 - (69900/500)/199 = 29.7% → 29
// color: 플랜별 강조색(이름 뱃지·절약 뱃지·체크 아이콘에 사용).
// colorHover: color를 한 단계 진하게 — featured 카드의 구매 버튼 hover에 사용.
// featured: 추천 카드(테두리·추천 뱃지·채운 구매 버튼). 2026-07-21 Basic→Pro 이동
//   (단가 최저·유효기간 최장으로 추천 근거가 가장 강한 플랜이라 사용자 결정).
// validityDays: 2026-07-25 개편 — Starter 30 유지, Basic 30→60, Pro 60→180.
//   2026-12-03 개편(D-062) — Starter 30→90, Basic 60→180, Pro 180→365.
//   경쟁사(타이퍼랩 1년·일타조교 무기한) 대비 짧은 소멸 기간이 약점이라는 판단에 따른
//   사용자 결정. 만료일은 지급 시점에 DB에 저장되므로 이 값은 새 결제부터 적용된다.
//   기존 결제 회원의 연장은 D-062의 1회성 조정으로 따로 했다.
//   ⚠️ 약관 본문에는 일수가 없다(제6조 '결제 화면 등에 표시') — 일수는 여기 하나만 바꾸면 된다.
export const PLANS = [
  {
    id: "starter",
    name: "Starter",
    credits: 100,
    price: 19900,
    validityDays: 90,
    perUnit: 199,
    savePctVsStarter: null,
    featured: false,
    color: "#2563eb", // blue-600
    colorHover: "#1d4ed8", // blue-700
  },
  {
    id: "basic",
    name: "Basic",
    credits: 200,
    price: 34900,
    validityDays: 180,
    perUnit: 175,
    savePctVsStarter: 12,
    featured: false,
    color: "#7c3aed", // violet-600 (brand accent)
    colorHover: "#6d28d9", // violet-700
  },
  {
    id: "pro",
    name: "Pro",
    credits: 500,
    price: 69900,
    validityDays: 365,
    perUnit: 140,
    savePctVsStarter: 29,
    featured: true,
    color: "#c026d3", // fuchsia-600
    colorHover: "#a21caf", // fuchsia-700
  },
] as const;

// 가입 시 무료로 지급되는 크레딧(문제) 수. 홈·가입·약관·구조화 데이터와
// 가입 API 응답이 이 값을 함께 사용한다.
export const SIGNUP_FREE_CREDITS = 15;
// 지급 내역처럼 과거 가입 시점의 정책을 재구성해야 하는 화면에서만 사용한다.
export const LEGACY_SIGNUP_FREE_CREDITS = 5;
export const SIGNUP_FREE_CREDITS_EFFECTIVE_AT = "2026-08-14T00:00:00+09:00";

export function signupFreeCreditsAt(createdAt: string): number {
  const createdAtMs = Date.parse(createdAt);
  const effectiveAtMs = Date.parse(SIGNUP_FREE_CREDITS_EFFECTIVE_AT);
  if (!Number.isFinite(createdAtMs) || createdAtMs < effectiveAtMs) {
    return LEGACY_SIGNUP_FREE_CREDITS;
  }
  return SIGNUP_FREE_CREDITS;
}
// 무료 크레딧 유효기간(일) — DB의 handle_new_user(0009 마이그레이션)와 반드시 일치시킬 것.
export const SIGNUP_FREE_VALIDITY_DAYS = 7;

// 크레딧 "환산 눈금" — 요금제 카드에 붙여 규모를 가늠하게 하는 보조 표기.
//
// 배경(2026-07-23): 인스타 DM 문의 — "요금제별로 몇 문제 정도 타이핑이 되는지
// 알 수 있을까요? 크레딧이라고만 되어있어 가늠이 안되서요". 요금제 카드는
// "100 크레딧 · 30일"만 말하고, "문제 1개 = 1크레딧"은 아래 별도 표에 있어서
// 방문자가 두 정보를 스스로 연결해야 했다. DM을 보낼 만큼 적극적인 사람이
// 걸린 지점이므로, 그러지 않은 방문자는 그냥 이탈했다고 봐야 한다.
//
// ⚠️ "크레딧"이라는 단어를 없애지 않는 이유: 크레딧은 DB·앱 화면·결제 상품명·
//    영수증·약관 제6조·환불 정책이 모두 쓰는 실제 계산 단위다. 표시만 바꾸면
//    구매 화면·앱·환불 규정의 용어가 서로 달라져 더 혼란스럽다.
// ⚠️ "문제 N개"라고 단정하지 않고 "분량"이라 쓰는 이유: 해설도 1개당 1크레딧을
//    쓰므로(아래 CREDIT_RULE) 해설을 함께 변환하면 문제 수는 줄어든다.
//    단정하면 해설 사용자에게는 과장 표시가 된다.
export function creditsAsProblems(credits: number): string {
  return `문제 ${credits}개 분량`;
}

// 크레딧 차감 규칙(정책의 단일 출처). 실제 차감 로직은 이미 앱에 반영됨.
// - 문제 1개 = 1 크레딧 / 해설 1개 = 1 크레딧
// - 문제 속 그림 = 차감 없음 / 변환 실패 = 차감 없음
export const CREDIT_RULE = [
  { label: "문제 1개", value: "1 크레딧", free: false },
  { label: "해설 1개", value: "1 크레딧", free: false },
  { label: "문제 속 그림", value: "무료", free: true },
  { label: "변환 실패", value: "차감 없음", free: true },
] as const;

// AI 해설 생성(D-037·D-038) — 문제당 2크레딧(정가). 단가의 단일 출처는 lib/ai-solution.ts
// (서버 차감과 같은 값). launched 는 앱 v2.4.0 배포와 함께 true 로.
// ⚠️ 표시 원칙(2026-07-12 감사 LA-01): 취소선 비교가는 실제로 받은(받을) 가격일 때만 —
//   2026-10-09 "정가 3 · 기념가 2" 표시를 걷고 2를 정가로 확정했다(D-038). promoActive 는
//   이벤트를 실제로 할 때만 켠다(NEXT_PUBLIC_AI_SOLUTION_PROMO=on).
// D-040(2026-10-11): 출시 기념가 1크레딧 · 종료일 없이 "종료 시 2주 전 미리 공지"(작게 표시 — 사용자 지시).
//   취소선 비교가는 쓰지 않는다 — 기념가가 길어지면 2가 '종전 가격'으로 약해지기 때문.
export const AI_SOLUTION_RULE = {
  launched: true,
  label: "해설 생성 (문제당)",
  regular: AI_SOLUTION_REGULAR_PRICE,
  promo: AI_SOLUTION_PROMO_PRICE,
  promoActive: isAiSolutionPromoActive(),
  // 지금 실제로 차감되는 문제당 크레딧(서버 차감 aiSolutionUnitPrice 와 같은 값) — 화면 문구는 이것만 쓴다
  current: isAiSolutionPromoActive() ? AI_SOLUTION_PROMO_PRICE : AI_SOLUTION_REGULAR_PRICE,
  promoNote: "출시 기념가",
  promoFinePrint: "종료 시 2주 전 미리 공지",
} as const;
