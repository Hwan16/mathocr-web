"use client";

// 마이페이지 안내 상자 — 변환 이력이 0건인 계정에게 '웹에서 바로 변환'을 알린다(2026-12-26 사용자 재시험 피드백).
// 배경: 웹 변환이 열려 있는데도 이 자리에 '아직 프로그램을 설치하지 않으셨어요'만 있으면 '엥, 웹에서는 변환이 안 되나?'로 읽힌다.
//   · 웹 입구가 열려 있을 때만 이 상자를 보이고 설치 안내 상자는 감춘다. 닫혀 있거나 스위치를 못 읽으면 지금까지의 설치 안내 상자 그대로다(welcomeBox).
//   · 판정은 서버가 isWebEntryOpen() 으로 하고(dashboard/layout.tsx → useWebEntryOpen, 못 읽으면 닫힘) 이 부품은 값을 직접 묻지 않는다.
//   · 주소는 고정 /convert(상단 [＋ 새 시험지 변환]과 같은 목적지). 계측은 같은 이벤트(nav_click)에 자리 이름만 다르게 보낸다.
// 문구: 2026-12-26 사용자 승인(문구 값은 그대로) — 필요하면 copy.ts(WEB_LINKS)로 옮긴다. 크레딧·무료 문제 수 같은 숫자는 넣지 않는다(바뀔 수 있는 값은 화면이 알려 준다).
// 모양: 같은 자리·같은 크기 감. 단색 연보라 바탕 + 가는 테두리 + 보라 버튼 하나(그라데이션·굵은 테두리 없음, design-check rules §2).

import { trackEvent } from "@/lib/analytics";
import { NEW_CONVERT_HREF } from "@/components/NewConvertButton";

/** 2026-12-26 사용자 승인 */
export const DASHBOARD_WEB_BOX = {
  title: "설치 없이 웹에서 바로 변환해 보세요",
  body: "시험지 PDF나 사진을 올리면 한글 파일로 바꿔 드려요. PC·휴대폰 어디서나 돼요.",
  button: "웹에서 변환하기",
} as const;

/**
 * 마이페이지 맨 위 안내 상자의 종류 — 불러오기가 끝났고 변환 이력이 0건일 때만 상자가 있다.
 *   web     웹 변환 입구가 열려 있다 → 웹 변환 안내
 *   install 닫혀 있다(꺼짐·스위치를 못 읽음) → 지금까지의 '프로그램 미설치' 안내
 *   null    불러오는 중이거나 변환 이력이 있다 → 상자 없음
 */
export function welcomeBox(input: { loading: boolean; totalConversions: number; webOpen: boolean }): "web" | "install" | null {
  if (input.loading || input.totalConversions !== 0) return null;
  return input.webOpen ? "web" : "install";
}

export default function DashboardWebBox() {
  return (
    <div className="mb-6 rounded-2xl border border-violet-200 bg-violet-50 p-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="mb-1 text-lg font-bold text-zinc-900">{DASHBOARD_WEB_BOX.title}</h2>
          <p className="text-sm leading-relaxed text-violet-950/80">{DASHBOARD_WEB_BOX.body}</p>
        </div>
        <div className="flex shrink-0 flex-col sm:flex-row">
          <a
            href={NEW_CONVERT_HREF}
            onClick={() => trackEvent("nav_click", { label: "new_convert_dashboard_box" })}
            className="btn-primary rounded-lg px-5 py-2.5 text-center text-sm font-semibold"
          >
            {DASHBOARD_WEB_BOX.button}
          </a>
        </div>
      </div>
    </div>
  );
}
