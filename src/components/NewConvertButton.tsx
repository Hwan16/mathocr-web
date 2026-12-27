"use client";

// 웹 변환으로 가는 '새 시험지 변환' 버튼(2026-12-26 F5 상단) — 내 파일함·마이페이지 상단 메뉴 오른쪽 맨 앞과, 빈 내 파일함 안내에 쓴다.
//   · variant="nav"   보라 채운 작은 버튼 + ＋ 아이콘(SVG), 문구 WEB_LINKS.newConvert. 휴대폰에서도 보인다(메뉴 링크가 sm 이상에서만 보여도 이 버튼은 늘 보임).
//   · variant="empty" 빈 파일함 안내의 버튼, 문구는 결과 화면과 같은 RESULT.newDoc('새 시험지 변환하기').
// webOpen=false(웹 변환이 닫혀 있거나 서버 스위치를 못 읽음)면 아무것도 그리지 않는다 — 판정은 서버가 isWebEntryOpen()으로 하고(홈과 같은 뜻, 못 읽으면 가림)
// 이 부품은 받은 값만 따른다. 닫혀 있을 때는 자리도 남기지 않는다(메뉴가 비어 보이지 않게).

import { trackEvent } from "@/lib/analytics";
import { RESULT, WEB_LINKS } from "@/lib/web-convert/copy";
import { PlusIcon } from "@/components/convert/icons";

/** 웹 변환 화면 주소 — 고정 */
export const NEW_CONVERT_HREF = "/convert";

export type NewConvertLocation = "files_nav" | "dashboard_nav" | "files_empty";

export default function NewConvertButton({
  webOpen,
  variant,
  location,
}: {
  webOpen: boolean;
  variant: "nav" | "empty";
  location: NewConvertLocation;
}) {
  if (!webOpen) return null;
  const onClick = () => trackEvent("nav_click", { label: `new_convert_${location}` });
  if (variant === "empty") {
    return (
      <a href={NEW_CONVERT_HREF} onClick={onClick} className="btn-primary inline-block rounded-lg px-4 py-2 text-sm">
        {RESULT.newDoc}
      </a>
    );
  }
  return (
    <a
      href={NEW_CONVERT_HREF}
      onClick={onClick}
      className="btn-primary inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg py-1.5 pr-3 pl-2.5 text-[13px] leading-5 sm:gap-1.5 sm:text-sm"
    >
      <PlusIcon size={15} />
      {WEB_LINKS.newConvert}
    </a>
  );
}
