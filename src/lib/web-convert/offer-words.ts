// 올리기 화면 맨 위 '막힘' 카드(FreeOffer used)가 하는 말 — 새 문구 없이 BLOCKED 를 그대로 쓴다(시험: offer-words.test.ts).
// 제목은 같은 상태의 문제 확인 화면 하단 막대(bar-words.ts)·막힘 안내와 같은 BLOCKED[reason].title 이다.
// 2026-12-28: 웹 누적 한도가 없어 '무료를 다 썼는데 크레딧은 남은' 상태(PC 프로그램에서 쓰라는 말)는 없다.

import { BLOCKED } from "./copy.ts";

/** 맨 위 카드가 말하는 막힘 이유 — 무료 크레딧 소진·크레딧 0·유효기간 끝(12-15 G2). 웹 변환 꺼짐·서버 오류는 카드가 아니라 막힘 안내가 맡는다 */
export type UsedReason = "web_free_exhausted" | "no_credits" | "expired";

export function usedOfferWords(reason: UsedReason): { title: string; body: string } {
  return { title: BLOCKED[reason].title, body: BLOCKED[reason].body };
}
