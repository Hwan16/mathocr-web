// 올리기 화면 맨 위 '막힘' 카드(FreeOffer used)가 하는 말 — 새 문구 없이 BLOCKED·FREE_USED 를 그대로 쓴다(시험: offer-words.test.ts).
// 제목은 같은 상태의 문제 확인 화면 하단 막대(bar-words.ts)·막힘 안내와 같은 BLOCKED[reason].title 이다.

import { BLOCKED, FREE_USED } from "./copy.ts";

/** 맨 위 카드가 말하는 막힘 이유 — 웹 무료 소진·크레딧 0·유효기간 끝(12-15 G2). 웹 변환 꺼짐·서버 오류는 카드가 아니라 막힘 안내가 맡는다 */
export type UsedReason = "web_free_exhausted" | "no_credits" | "expired";

export function usedOfferWords(reason: UsedReason, credits: number): { title: string; body: string } {
  // 한 줄 이유 + 풀이. 무료를 다 썼는데 크레딧이 남아 있으면 그 크레딧은 PC 프로그램용이라고 알린다(막힘 안내와 같은 말)
  const title = BLOCKED[reason].title;
  const body =
    reason === "web_free_exhausted"
      ? credits > 0
        ? FREE_USED.useInApp(credits)
        : BLOCKED.web_free_exhausted.body
      : BLOCKED[reason].body;
  return { title, body };
}
