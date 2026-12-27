"use client";

// 휴대폰 → PC: '/start'의 승인된 '카카오톡으로 나에게 보내기'와 같은 모양(노랑+말풍선+글자)·보내는 내용.
// /start 쪽 코드는 그 페이지 안에 있어 고치지 않고, 같은 공용 조각(shareLink·KakaoIcon·.kakao-btn)으로 만든다.

import { useState } from "react";
import { trackEvent } from "@/lib/analytics";
import { shareLink } from "@/lib/kakao-share";
import KakaoIcon from "@/components/KakaoIcon";
import { SEND_TO_ME } from "@/lib/web-convert/copy";

const START_URL = "https://mathocr.ai.kr/start";
// 나에게 보낸 링크를 PC에서 연 비율을 웹 변환 몫으로 따로 센다
const SHARE_URL = `${START_URL}?utm_source=kakao_self&utm_medium=share&utm_campaign=web_convert`;

export default function SendToMeButton({ location, className = "" }: { location: string; className?: string }) {
  const [sharing, setSharing] = useState(false);
  const [notice, setNotice] = useState("");

  async function send() {
    if (sharing) return;
    setSharing(true);
    setNotice("");
    trackEvent("web_app_card_click", { location, method: "kakao" });
    const ok = await shareLink({
      url: SHARE_URL,
      title: SEND_TO_ME.cardTitle,
      description: SEND_TO_ME.cardDescription,
      buttonTitle: SEND_TO_ME.cardButton,
    });
    if (!ok) {
      try {
        await navigator.clipboard.writeText(START_URL);
        setNotice(SEND_TO_ME.copied);
      } catch {
        setNotice(SEND_TO_ME.manual);
      }
    }
    setSharing(false);
  }

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => void send()}
        disabled={sharing}
        className="kakao-btn inline-flex w-full items-center justify-center gap-2 rounded-lg px-5 py-3 text-[15px] leading-6 disabled:opacity-70"
      >
        <KakaoIcon />
        {SEND_TO_ME.button}
      </button>
      <p className="mt-2 text-center text-[13px] leading-5 text-zinc-500">{SEND_TO_ME.hint}</p>
      <p role="status" className={notice ? "mt-2 text-center text-[13px] leading-5 text-zinc-700" : "sr-only"}>
        {notice}
      </p>
    </div>
  );
}
