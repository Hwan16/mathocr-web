// 머리줄 크레딧 칸의 유효기간 글자 — 데스크톱 앱 계정 칩(main_window.py `_set_info_bar_logged_in`)과 같은 규칙이다(2026-12-28 사용자 요청).
// 평소 회색 "2027. 01. 31까지 (D-34)" / 7일 이내 빨강 / 오늘 끝나면 "(오늘 만료)" / 끝났으면 "(만료됨)" / 기한이 없으면 "기간 무제한".
// 앱과 다른 점 하나: 끝났는지는 날짜가 아니라 시각으로 본다(서버가 막는 기준 expires_at < now 와 같게) — 오늘 아침에 끝났으면 '오늘 만료'가 아니라 '만료됨'.
// 시험: credit-expiry.test.ts

import { kstDateDots, kstDayNumber } from "./kst-date.ts";

/** 며칠 안으로 남으면 빨강 — 앱 EXPIRY_SOON_DAYS, 만료 안내 메일 REMIND_BEFORE_DAYS(api/cron/expiry-reminder)와 같게 */
export const EXPIRY_SOON_DAYS = 7;

export interface CreditExpiry {
  tone: "normal" | "soon" | "expired";
  /** PC — 날짜와 남은 날수 */
  full: string;
  /** 휴대폰 — 자리가 좁아 날짜만(7일 이내·만료는 색과 글자로 가린다) */
  short: string;
}

/** 서버가 준 유효기간 → 보여 줄 글자. 날짜를 읽을 수 없으면 null(그 줄만 뺀다) */
export function creditExpiry(expiresAt: string | null, expired: boolean, nowMs: number = Date.now()): CreditExpiry | null {
  if (expiresAt === null) return { tone: "normal", full: "기간 무제한", short: "기간 무제한" };
  const end = new Date(expiresAt);
  if (Number.isNaN(end.getTime())) return null;
  const long = kstDateDots(end, true);
  const brief = kstDateDots(end, false);
  if (expired || end.getTime() < nowMs) return { tone: "expired", full: `${long} (만료됨)`, short: `${brief} 만료` };
  const left = kstDayNumber(end) - kstDayNumber(new Date(nowMs));
  if (left <= 0) return { tone: "expired", full: `${long} (오늘 만료)`, short: "오늘 만료" };
  return { tone: left <= EXPIRY_SOON_DAYS ? "soon" : "normal", full: `${long}까지 (D-${left})`, short: `${brief}까지` };
}
