"use client";

// 화면 아래 고정 행동 막대 — 왼쪽(휴대폰은 위)에 지금 상태, 오른쪽(휴대폰은 아래)에 행동 버튼.
//   title  강한 줄 — 이번 변환이 쓰는 크레딧 · 받을 파일 이름 · 버튼을 못 누르는 이유 같은 '지금 알아야 할 한 가지'
//   meta   약한 줄 — 남은 양 · 보관 안내 같은 보조 정보
// 휴대폰은 버튼을 전체 폭으로 쌓고 주 버튼을 맨 아래(엄지 자리)에 둔다(DOM 순서 = 아래에서 위).
// 문제 확인 막대는 이 틀 위에 CheckBar.tsx 가 얹는다(무료 칸·상태별 문구). 아래 안전 여백은 bar.inner 가 가진다.
// 채널톡 버튼(오른쪽 아래, 운영에서만)이 주 버튼을 가리지 않도록, 이 줄이 있는 동안 숨긴다.
// 모양 값은 ui.ts 의 bar.

import { useEffect, type ReactNode } from "react";
import { bar } from "./ui";

type ChannelWindow = Window & { ChannelIO?: (command: string) => void };

/** 행동 막대가 떠 있는 동안 채널톡 버튼(오른쪽 아래)을 숨긴다. active=false 면 건드리지 않는다 */
export function useHideChannelButton(active = true) {
  useEffect(() => {
    if (!active) return;
    const w = window as unknown as ChannelWindow;
    w.ChannelIO?.("hideChannelButton");
    return () => w.ChannelIO?.("showChannelButton");
  }, [active]);
}

export default function ActionBar({ title, meta, wide, children }: { title?: ReactNode; meta?: ReactNode; wide?: boolean; children: ReactNode }) {
  useHideChannelButton();

  return (
    <div className={bar.root}>
      {/* wide: 문제 확인 화면 — PC(lg)에서 쪽 목록 옆 AI 카드까지 넓어진 본문과 같은 폭으로 맞춘다 */}
      <div className={`${bar.inner} ${wide ? "lg:max-w-[1172px]" : ""}`}>
        {(title || meta) && (
          <div className="min-w-0 md:flex-1">
            {title && <div className={bar.strong}>{title}</div>}
            {meta && <div className={`${title ? "mt-0.5 " : ""}${bar.weak}`}>{meta}</div>}
          </div>
        )}
        <div className="flex w-full flex-col-reverse gap-2 md:ml-auto md:w-auto md:shrink-0 md:flex-row md:items-center md:gap-3">{children}</div>
      </div>
    </div>
  );
}
