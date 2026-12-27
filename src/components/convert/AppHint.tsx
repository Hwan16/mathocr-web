"use client";

// PC 프로그램 안내 카드(해설 영역 지정·해설 생성). 문구는 copy.ts APP_PROMO.
// PC 에서는 /start 설치 안내로, 휴대폰에서는 '카카오톡으로 나에게 보내기'.
// 문제 확인 화면에서만 쓴다 — 결과 화면은 2026-12-12부터 카드 대신 맨 아래 글 링크(→ AppPromoDialog)다.
// quiet: [변환]이 주인공인 화면(문제 확인)에서는 휴대폰에 노란 버튼을 두지 않고 글만 보인다.
// 방향서 §5-10: 아이콘 상자 없이 제목·본문·버튼만 — 한 줄 카드.

import { trackEvent } from "@/lib/analytics";
import { APP_PROMO } from "@/lib/web-convert/copy";
import SendToMeButton from "./SendToMeButton";
import { button, focus, surface, text } from "./ui";

export default function AppHint({ location, quiet }: { location: string; quiet?: boolean }) {
  return (
    <div className={`flex flex-col gap-3 px-5 py-4 text-left md:flex-row md:items-center md:gap-6 md:px-6 ${surface.card}`}>
      <div className="min-w-0 flex-1">
        <p className={text.cardTitle}>{APP_PROMO.title}</p>
        <p className={`mt-1 ${text.body}`}>{APP_PROMO.body}</p>
      </div>
      <a
        href="/start"
        target="_blank"
        rel="noreferrer"
        onClick={() => trackEvent("web_app_card_click", { location, method: "link" })}
        className={`btn-outline hidden shrink-0 text-center pointer-fine:inline-block ${button.sm} ${focus}`}
      >
        {APP_PROMO.cta}
      </a>
      {!quiet && <SendToMeButton location={location} className="shrink-0 pointer-fine:hidden" />}
    </div>
  );
}
