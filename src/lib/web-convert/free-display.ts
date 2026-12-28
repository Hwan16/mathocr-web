// 웹 화면에 보여 줄 '무료 칸' 숫자 — 서버(me·start·finish)와 dev-mock 이 함께 쓴다.
// 2026-12-28 사용자 결정: 웹 무료 누적 한도를 없애고 크레딧에서만 뺀다. 그래서 비결제 회원의 칸은 '남은 크레딧'을 그대로 그린다.
// 결제 회원의 1~10 칸은 서버 값이 아니라 화면이 지금 크레딧으로 그린다(bar-model.ts·FreeOffer.tsx) — 여기서는 null.
import { WEB_FREE_PROBLEM_LIMIT } from "./limits.ts";

/**
 * 칸으로 그릴 수 있는 가장 많은 크레딧 — 전환(D-071) 전 가입자가 받은 가입 크레딧 15(plans.ts PREVIOUS_SIGNUP_FREE_CREDITS 와 같고 시험이 잠근다).
 * 그보다 많으면 크레딧 숫자로 말한다(칸이 늘어나지 않는다).
 */
export const WEB_FREE_CELLS_MAX = 15;

export interface WebFreeDisplay {
  /** 칸 전체 수 — 10 또는 15 */
  limit: number;
  /** 남은 칸 수. 칸을 그리지 않으면(결제 회원·크레딧 16개 이상) null */
  remaining: number | null;
}

/**
 * 결제 회원의 칸 — 남은 크레딧이 1~10일 때만 10칸을 그린다(그 밖에는 칸 없이 크레딧 숫자). 판단은 '지금 남은 크레딧'이다
 * (12개에서 5개를 골라도 칸은 나오지 않는다). 칸을 그리지 않으면 null.
 */
export function paidCells(credits: number): number | null {
  return Number.isFinite(credits) && credits >= 1 && credits <= WEB_FREE_PROBLEM_LIMIT ? WEB_FREE_PROBLEM_LIMIT : null;
}

export function webFreeDisplay(paid: boolean, credits: number): WebFreeDisplay {
  if (paid) return { limit: WEB_FREE_PROBLEM_LIMIT, remaining: null };
  const left = Number.isFinite(credits) ? Math.max(Math.floor(credits), 0) : 0;
  if (left <= WEB_FREE_PROBLEM_LIMIT) return { limit: WEB_FREE_PROBLEM_LIMIT, remaining: left };
  if (left <= WEB_FREE_CELLS_MAX) return { limit: WEB_FREE_CELLS_MAX, remaining: left };
  return { limit: WEB_FREE_PROBLEM_LIMIT, remaining: null };
}
