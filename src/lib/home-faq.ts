// 홈 FAQ 를 웹 변환 스위치에 맞춰 거른다 — 화면(HomeClient)과 FAQPage 구조화 데이터가 **같은 결과**를 쓴다.
//
// 웹 변환이 꺼져 있으면 '설치 없이 웹에서도 변환할 수 있나요?'(web-entry-copy.ts 의 WEB_CONVERT_FAQ)를 뺀다 —
// 아직 쓸 수 없는 기능을 화면에서도, 검색엔진에 주는 구조화 데이터에서도 알리지 않기 위해서다.
// (구글 가이드: FAQ 구조화 데이터는 화면에 보이는 내용과 같아야 한다.)
//
// 웹 항목이 faqs.ts 의 FAQS 에 이미 들어 있으면(웹 변환 문구 브랜치가 합쳐진 뒤) 닫힘일 때 걸러 내고,
// 아직 없으면 아무것도 하지 않는다 — 항목을 목록에 넣고 빼는 일은 faqs.ts 가 맡고, 여기는 '보이게 할지'만 정한다.
// 질문 글자(q)로 알아본다: 같은 질문을 가진 다른 항목은 두지 않는다.
//
// 12-26(출시 전 검수 B1): 항목에 webA(웹 변환이 켜졌을 때만 쓰는 답)가 있으면 열림일 때 a 자리에 그 답을 넣는다.
// '한글(HWP) 프로그램이 꼭 필요한가요?'가 바로 위 웹 변환 FAQ 와 엇갈리던 문제를 풀기 위함이다. 닫힘일 때는 예전 문장 그대로.
// 원본 목록·항목은 건드리지 않고 복사해서 돌려준다.

// 12-27: 웹 전용 질문이 둘(웹 변환 · 맥)이 되어 하나씩 거르던 것을 목록(WEB_ONLY_FAQ_QUESTIONS)으로 바꿨다 — 화면과 구조화 데이터가 같은 결과를 쓰는 것은 그대로.

import { WEB_ONLY_FAQ_QUESTIONS } from "./web-entry-copy.ts";

export function faqsForHome<T extends { q: string; a?: string; webA?: string }>(faqs: readonly T[], webOpen: boolean): T[] {
  if (!webOpen) return faqs.filter((item) => !WEB_ONLY_FAQ_QUESTIONS.includes(item.q));
  return faqs.map((item) => {
    if (typeof item.webA !== "string") return item;
    const { webA, ...rest } = item;
    return { ...rest, a: webA } as unknown as T;
  });
}
