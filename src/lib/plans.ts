import { AI_SOLUTION_PROMO_PRICE, AI_SOLUTION_REGULAR_PRICE, isAiSolutionPromoActive } from "./ai-solution";
// 요금제 3종 — 가격/유효기간의 단일 출처(Single Source of Truth).
// 가격 페이지가 이 상수를 사용하고, 결제(나이스) 연동 충전 로직도 같은 값을 재사용한다.
//
// ⚠️ 가격 비교 표시 원칙 (2026-07-12 감사 LA-01 → 2026-12-27 D-072):
//   취소선 원래 가격은 '실제로 그 가격에 판 이력'이 있을 때만 쓴다(표시광고법 종전거래가격 요건).
//   2026-07-12에 걷어낸 것은 판 적 없는 가상 정가였다. 지금 취소선에 쓰는 Basic·Pro 원래 가격은
//   2026-07-03부터 계속 받아 온 판매가이고 그 가격의 실결제가 있다(docs/LAUNCH_PRICE_SPEC_2026-12-27.md §1-1).
//   기념가가 길어질수록 '종전 가격' 근거가 약해지므로, 연장할 때는 취소선을 계속 쓸지 다시 판단한다.
//
// price: 지금 실제로 받는 금액. listPrice: 기념가가 켜진 할인 플랜에만 원래 가격, 그 밖에는 null.
// perUnit: 크레딧당 단가 원 단위 표기(올림 — 실제보다 싸게 보이지 않는 방향). price 에서 계산한다.
// savePctVsStarter: Starter 실단가 대비 절약률, 내림(과장 방지). price 에서 계산한다.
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
// ── 웹 출시 기념가 (D-072) ──
// 켜고 끄는 것은 이 상수를 바꿔 배포하는 것이다. 날짜가 지나면 저절로 바뀌는 코드는 만들지 않는다
// (기기·서버 시계에 따라 금액이 어긋나지 않고, 연장을 정할 여지를 남기고, 배포가 늦으면 고객에게 유리한 쪽).
// lastDay: 예정 종료일(화면에는 종료를 정해 알릴 때만 — endAnnounced). 한 번 날짜를 게시하면 그날 끝내고 연장하지 않는다.
// ⚠️ 바꿀 때 함께: public/llms.txt 가격 줄(시험 launch-price.test.ts 가 어긋남을 잡는다).
export type LaunchPrice = { active: boolean; label: string; lastDay: string; endAnnounced: boolean };
export const LAUNCH_PRICE: LaunchPrice = {
  active: true,
  label: "웹 출시 기념가",
  lastDay: "2027-02-27",
  endAnnounced: false,
};

export type PlanId = "starter" | "basic" | "pro";
export type Plan = {
  id: PlanId;
  name: string;
  credits: number;
  price: number; // 지금 받는 금액 — 결제창·승인·지급이 모두 이 값
  listPrice: number | null;
  validityDays: number;
  perUnit: number;
  savePctVsStarter: number | null;
  featured: boolean;
  color: string;
  colorHover: string;
};

// 플랜별 원래 가격·기념가. 둘 다 '알려진 가격'이다 — 기념가를 켜든 끄든 지난 결제의 통보·내역을 알아봐야 한다.
// 값을 바꾸거나 새 가격을 더할 때: 옛 금액을 지우면 그 금액의 지난 결제를 알아보지 못한다. 플랜끼리 금액이 겹치면 안 된다(시험).
type PlanDef = Pick<Plan, "id" | "name" | "credits" | "validityDays" | "featured" | "color" | "colorHover"> & {
  regularPrice: number;
  launchPrice: number | null;
};
const PLAN_DEFS: readonly PlanDef[] = [
  {
    id: "starter",
    name: "Starter",
    credits: 100,
    regularPrice: 19900,
    launchPrice: null,
    validityDays: 90,
    featured: false,
    color: "#2563eb", // blue-600
    colorHover: "#1d4ed8", // blue-700
  },
  {
    id: "basic",
    name: "Basic",
    credits: 200,
    regularPrice: 34900,
    launchPrice: 32900,
    validityDays: 180,
    featured: false,
    color: "#7c3aed", // violet-600 (brand accent)
    colorHover: "#6d28d9", // violet-700
  },
  {
    id: "pro",
    name: "Pro",
    credits: 500,
    regularPrice: 69900,
    launchPrice: 65900,
    validityDays: 365,
    featured: true,
    color: "#c026d3", // fuchsia-600
    colorHover: "#a21caf", // fuchsia-700
  },
];

/** 기념가를 켠/끈 요금제 — 화면·결제가 쓰는 것은 아래 PLANS, 이 함수는 시험이 두 상태를 다 보려고 쓴다. */
export function buildPlans(launchActive: boolean): readonly Plan[] {
  const priceOf = (def: PlanDef) => (launchActive && def.launchPrice !== null ? def.launchPrice : def.regularPrice);
  const starter = PLAN_DEFS[0];
  const starterPrice = priceOf(starter);
  return PLAN_DEFS.map(({ regularPrice, launchPrice, ...def }) => {
    const price = priceOf({ regularPrice, launchPrice, ...def });
    return {
      ...def,
      price,
      listPrice: price < regularPrice ? regularPrice : null,
      perUnit: Math.ceil(price / def.credits),
      // (Starter 단가 - 내 단가) / Starter 단가 를 정수 계산으로 내림 — 소수 오차로 1%가 흔들리지 않게
      savePctVsStarter:
        def.id === starter.id
          ? null
          : Math.floor((100 * (starterPrice * def.credits - price * starter.credits)) / (starterPrice * def.credits)),
    };
  });
}

export const PLANS: readonly Plan[] = buildPlans(LAUNCH_PRICE.active);

/** 숫자인지부터 본다 — 기념가가 없는 플랜의 launchPrice 는 null 이라, 빈 금액(null)이 '아는 가격'으로 통과하면 안 된다. */
const isPriceOf = (def: PlanDef, amount: number) =>
  typeof amount === "number" && (amount === def.regularPrice || amount === def.launchPrice);

/**
 * 결제 확인용 — 이 금액이 '그 플랜'의 알려진 가격(원래 가격·기념가)인가.
 * 주문번호의 플랜에 묶어 본다: Pro 주문에 Basic·Starter 금액이 오면 false.
 */
export function isKnownPlanPrice(planId: string, amount: number): boolean {
  const def = PLAN_DEFS.find((p) => p.id === planId);
  return def !== undefined && isPriceOf(def, amount);
}

/** 내역·통계 표시용 — 낸 금액(과 있으면 크레딧 수)으로 플랜을 찾는다. 알려진 가격이 아니면 null. */
export function planByPaidAmount(amount: number, credits?: number): Plan | null {
  const def = PLAN_DEFS.find((p) => isPriceOf(p, amount) && (credits === undefined || credits === p.credits));
  return def ? (PLANS.find((p) => p.id === def.id) ?? null) : null;
}

/** "2027-02-27" → "2027년 2월 27일". 글자를 나눠 만든다 — 날짜 객체로 바꾸면 시간대에 따라 하루 밀린다. */
export function formatLaunchDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return `${year}년 ${month}월 ${date}일`;
}

/** 요금 카드 아래 한 줄 — 기념가가 꺼져 있으면 없음. */
export function launchPriceNote(launch: LaunchPrice): string | null {
  if (!launch.active) return null;
  return launch.endAnnounced
    ? `${launch.label}는 ${formatLaunchDay(launch.lastDay)}까지예요.`
    : `${launch.label}는 끝나기 2주 전에 홈페이지에서 알려 드려요.`;
}

/** 자료실의 '문제당 N~M원' — 요금제 크레딧당 단가의 최소·최대 */
export function perUnitRange(plans: readonly Plan[] = PLANS): { min: number; max: number } {
  const units = plans.map((p) => p.perUnit);
  return { min: Math.min(...units), max: Math.max(...units) };
}

// 가입 시 무료로 지급되는 크레딧(문제) 수 — 홈·가입·광고 화면과 구조화 데이터가 말하는 값.
// (약관 본문 제6조①은 공지 ③ 시행일까지 PREVIOUS_SIGNUP_FREE_CREDITS 를 쓴다.)
// 2026-12-27(D-071): 15 → 10. 약관 제10조①의 7일 전 공지를 지키려고 공지 ③(시행 2027-01-05)에 담았고, 실제로 10을 주는 것은
// 전환 시각(SIGNUP_FREE_CREDITS_10_FROM) 이후에 가입한 계정부터다. 그 전 가입자는 화면이 10이라 말해도 15를 받는다(약속보다 더 주는 쪽).
// 실제 지급 수는 signupGrantCreditsAt 이 정하고 DB 함수 grant_signup_credits(p_credits)에 넘긴다(가입 API 응답도 같은 판정).
export const SIGNUP_FREE_CREDITS = 10;
// 전환 시각 전에 가입한 계정이 받는 종전 가입 크레딧. 지금 약관 본문(12-19 판)의 숫자이고 DB 기본값(0032 p_credits default 15)과 맞아야 한다.
export const PREVIOUS_SIGNUP_FREE_CREDITS = 15;
// 이 시각(포함) 이후에 가입한 계정부터 SIGNUP_FREE_CREDITS(10)를 받는다. 가입 시각은 profiles.created_at(없으면 auth user.created_at).
// 값 = 공지 ③ 시행일(2027-01-05) 다음 날 0시(KST). 시행일에 본문을 손으로 교체·배포하므로 하루 여유를 둔다(본문이 아직 15라고 말하는 동안 10을 주지 않게).
// ⚠️ 공지 ③ 시행일보다 이르면 안 된다 · 시행일 본문 교체가 늦어지면 이 값도 미룬다 · 시행일을 옮기면 함께 옮긴다.
export const SIGNUP_FREE_CREDITS_10_FROM = "2027-01-06T00:00:00+09:00";
// 지급 내역처럼 과거 가입 시점의 정책을 재구성해야 하는 화면에서만 사용한다.
export const LEGACY_SIGNUP_FREE_CREDITS = 5;
export const SIGNUP_FREE_CREDITS_EFFECTIVE_AT = "2026-08-14T00:00:00+09:00";

/**
 * 크레딧 내역 화면용 — 가입 시점의 정책(5 → 15 → 10)을 재구성한다.
 * 읽을 수 없는 날짜는 5(옛 동작 그대로). 실제 지급에는 쓰지 않는다 — 지급은 signupGrantCreditsAt.
 */
export function signupFreeCreditsAt(createdAt: string): number {
  const createdAtMs = Date.parse(createdAt);
  const effectiveAtMs = Date.parse(SIGNUP_FREE_CREDITS_EFFECTIVE_AT);
  if (!Number.isFinite(createdAtMs) || createdAtMs < effectiveAtMs) {
    return LEGACY_SIGNUP_FREE_CREDITS;
  }
  return signupGrantCreditsAt(createdAt);
}

/**
 * 지금 이 계정이 가입 크레딧을 받는다면 몇 개인가 — 서버가 DB 함수에 넘기는 값(p_credits).
 * 전환 시각 전에 가입한 계정(2026-08-14 전 가입이지만 인증을 이제 마친 계정 포함)은 15, 그 뒤는 10.
 * 읽을 수 없는 날짜·값 없음은 15 — 약속(종전 15)보다 적게 주는 쪽을 피한다. 5는 절대 나오지 않는다.
 */
export function signupGrantCreditsAt(createdAt: string | null | undefined): number {
  const createdAtMs = typeof createdAt === "string" && createdAt ? Date.parse(createdAt) : Number.NaN;
  if (!Number.isFinite(createdAtMs) || createdAtMs < Date.parse(SIGNUP_FREE_CREDITS_10_FROM)) {
    return PREVIOUS_SIGNUP_FREE_CREDITS;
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
