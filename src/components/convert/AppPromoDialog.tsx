"use client";

// 첫 웹 변환 뒤 'PC 프로그램에서는 더 할 수 있어요' 안내 팝업(2026-12-12) — 한 번만, 결과 화면이 처음 열릴 때(2026-12-26 F3: 받기 직후에서 옮김).
// trigger: done = 결과 화면이 열려 자동으로 뜸, link = 결과 화면 맨 아래 링크를 사용자가 눌러 열었음(분석용 web_app_popup_open 의 trigger 값 — download 는 없앴다).
// 받기를 막지 않는다(받기 버튼은 팝업 뒤에서도 그대로다). 닫기: [닫기]·Esc·창 밖 누르기(Dialog 가 초점을 창 안에 가둔다).
// PC 는 /start 설치 안내로, 휴대폰은 설치할 수 없어 '카카오톡으로 나에게 보내기'(SendToMeButton). 문구는 copy.ts APP_POPUP.
// 브라우저에 아무것도 남기지 않는다 — '봤다' 판단은 app-promo.ts 가 화면 메모리와 서버 값으로만 한다(공용 PC 규칙).

import { useEffect } from "react";
import { trackEvent } from "@/lib/analytics";
import { APP_POPUP } from "@/lib/web-convert/copy";
import Dialog from "./Dialog";
import SendToMeButton from "./SendToMeButton";
import { button, text } from "./ui";

const TITLE_ID = "wc-app-promo-title";

export type AppPromoTrigger = "done" | "link";

export default function AppPromoDialog({ trigger, onClose }: { trigger: AppPromoTrigger; onClose: () => void }) {
  useEffect(() => {
    trackEvent("web_app_popup_open", { trigger });
    // 열릴 때 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Dialog labelledBy={TITLE_ID} closeLabel={APP_POPUP.close} onClose={onClose} dismissOnBackdrop>
      <div className="pr-8 text-left">
        {/* text-balance·break-keep: 제목·설명이 두 줄로 꺾여도 '돼요'·'PC' 같은 한 단어가 줄 끝에 혼자 남지 않게 */}
        <h2 id={TITLE_ID} className="text-[20px] leading-7 font-semibold tracking-[-0.02em] break-keep text-balance text-zinc-900">
          {APP_POPUP.title}
        </h2>
        <p className={`mt-2 break-keep text-pretty ${text.body}`}>{APP_POPUP.desc}</p>
      </div>
      {/* 목록 — 줄 앞의 이모지가 표시(12-15 초안)라 따로 체크 아이콘은 두지 않는다. 보라는 아래 주 버튼 하나뿐 */}
      <ul className="mt-5 flex flex-col gap-3 text-left">
        {APP_POPUP.features.map((line) => (
          <li key={line} className="text-sm leading-[22px] text-zinc-800">
            {line}
          </li>
        ))}
      </ul>
      <p className={`mt-4 text-left ${text.small}`}>{APP_POPUP.costNote}</p>

      <div className="mt-6 flex flex-col gap-2.5">
        <a
          href="/start"
          target="_blank"
          rel="noreferrer"
          onClick={() => trackEvent("web_app_card_click", { location: "web_app_popup", method: "link" })}
          className={`btn-primary hidden text-center ${button.md} pointer-fine:block`}
        >
          {APP_POPUP.cta}
        </a>
        <SendToMeButton location="web_app_popup" className="pointer-fine:hidden" />
        <button type="button" onClick={onClose} className={`btn-outline ${button.md}`}>
          {APP_POPUP.later}
        </button>
      </div>
    </Dialog>
  );
}
