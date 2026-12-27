"use client";

// 충전 완료 화면의 [웹에서 이어서 변환하기] → /convert(2026-12-26 F6). 올려 둔 시험지는 브라우저에 24시간 남아 있어 그대로 이어진다.
// 결제 승인·금액·PG·주문 처리와 아무 관계가 없다 — 결제 코드(success/page.tsx 의 승인 효과)는 건드리지 않는다.
//   · 보일지는 부른 쪽이 정한다(enabled): 충전 완료 화면은 서버 레이아웃(success/layout.tsx)이 isWebEntryOpen() 으로 읽은 값(useWebEntryOpen)을 넘긴다.
//     웹 변환이 닫혀 있거나 스위치를 못 읽으면 숨긴다(모르면 보이지 않는다 — 닫힌 기능으로 사람을 보내지 않는다). 이 부품은 어떤 API 도 부르지 않는다.
//   · 가기 전에 어떤 값도 이어 붙이지 않는다 — 고정 주소 /convert.

import { trackEvent } from "@/lib/analytics";
import { WEB_LINKS } from "@/lib/web-convert/copy";

export default function ContinueOnWebButton({ enabled }: { enabled: boolean }) {
  if (!enabled) return null;
  return (
    <a
      href="/convert"
      onClick={() => trackEvent("web_charge_continue_click")}
      className="btn-primary mb-3 block rounded-lg px-5 py-2.5 text-sm"
    >
      {WEB_LINKS.continueOnWeb}
    </a>
  );
}
