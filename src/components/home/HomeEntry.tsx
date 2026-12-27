"use client";

// 홈(/)의 '웹 변환 입구' 가운데 상단 메뉴 링크들과, 웹 변환이 꺼져 있을 때의 히어로 버튼 묶음.
// 웹 변환 스위치(서버가 읽어 HomeClient 에 webOpen 으로 넘긴다)에 따라 두 모양 중 하나를 그린다.
//   · webOpen=true  — 상단 메뉴 맨 앞에 [변환하기]. 첫 화면 전체는 HeroOpen.tsx 가 그린다(2026-12-27, docs/HOME_UPLOAD_SPEC_2026-12-27.md)
//   · webOpen=false — 웹 입구가 생기기 전 홈(99a20d2). 옛 JSX 를 그대로 되살린 것이다.
// 닫힘 모양은 다른 글자·클래스를 섞지 않는다 — home-entry.test.ts 가 옛 홈을 그린 HTML 과 글자 단위로 대조한다.

import SendToPcButton from "@/components/SendToPcButton";
import { trackEvent } from "@/lib/analytics";
import { SIGNUP_FREE_CREDITS } from "@/lib/plans";
import { HOME_WEB_COPY, WEB_CONVERT_PATH } from "@/lib/web-entry-copy";

/** 상단 메뉴의 앞쪽 링크: [변환하기(열림일 때만)] 사용법 · 기능 · 변환 결과 (닫힘은 기능 · 변환 결과 · 사용법) */
export function NavSectionLinks({ webOpen }: { webOpen: boolean }) {
  if (!webOpen) {
    return (
      <>
        <a href="#features" onClick={() => trackEvent("nav_click", { label: "features" })} className="hover:text-zinc-900 transition-colors">기능</a>
        <a href="#showcase" onClick={() => trackEvent("nav_click", { label: "showcase" })} className="hover:text-zinc-900 transition-colors">변환 결과</a>
        <a href="#guide" onClick={() => trackEvent("nav_click", { label: "guide" })} className="hover:text-zinc-900 transition-colors">사용법</a>
      </>
    );
  }
  return (
    <>
      {/* 웹 변환 입구 — 구역 이동이 아니라 서비스 화면으로 가는 메뉴라 맨 앞에 두고 한 단계 진하게 */}
      <a href={WEB_CONVERT_PATH} onClick={() => trackEvent("nav_click", { label: "web_convert_nav" })} className="font-semibold text-zinc-900 hover:text-[var(--accent)] transition-colors">{HOME_WEB_COPY.nav}</a>
      {/* 12-27: 사용법이 첫 화면 바로 아래(웹 사용법)로 올라와 메뉴에서도 변환하기 다음에 둔다 — 글자·링크·GA 이름은 그대로고 자리만 옮겼다.
          변환하기가 늘어난 만큼(약 84px) 좁은 폭에서는 구역 이동 메뉴 둘을 접는다(12-13 실측: 768px 에서 [15문제 무료]가 78px 밀림) —
          변환 결과는 xl 이상, 사용법은 lg 이상에서만. 두 구역은 페이지를 내리면 그대로 있다 */}
      <a href="#guide" onClick={() => trackEvent("nav_click", { label: "guide" })} className="hidden lg:inline hover:text-zinc-900 transition-colors">사용법</a>
      <a href="#features" onClick={() => trackEvent("nav_click", { label: "features" })} className="hover:text-zinc-900 transition-colors">기능</a>
      <a href="#showcase" onClick={() => trackEvent("nav_click", { label: "showcase" })} className="hidden xl:inline hover:text-zinc-900 transition-colors">변환 결과</a>
    </>
  );
}

/**
 * 히어로 왼쪽 열 맨 아래: 버튼 묶음 + 폰 전용 한 줄 + 캡션 — **웹 변환이 꺼져 있을 때의 옛 홈**(99a20d2) 그대로다.
 * 12-27: 웹 변환이 열려 있으면 첫 화면 전체가 HeroOpen 으로 바뀌어 이 묶음은 쓰지 않는다(옛 '웹에서 바로 변환하기' 버튼 묶음은 없앴다).
 */
export function HeroActions({ isLoggedIn }: { isLoggedIn: boolean }) {
  return (
    <>
      <div className="flex flex-col 2xl:flex-row gap-3">
        {/* 폰은 설치할 수 없으니 다운로드 대신 'PC로 주소 보내 두기' (M1, docs/MOBILE_TO_PC_PLAN_2026-10-28.md) */}
        {isLoggedIn && (
          <SendToPcButton location="hero" path="/start" className="md:hidden" />
        )}
        {isLoggedIn ? (
          <a
            href="#download"
            onClick={() => trackEvent("nav_click", { label: "download_hero" })}
            className="btn-primary btn-lift px-8 py-4 text-base rounded-lg text-center hidden md:inline-flex items-center justify-center gap-2"
          >
            <iconify-icon icon="solar:download-minimalistic-linear" width="20" />
            Windows용 다운로드
          </a>
        ) : (
          <a
            href="/auth/signup"
            onClick={() => trackEvent("cta_click", { label: "sign_up_free_15", location: "hero" })}
            className="btn-primary btn-lift px-8 py-4 text-base rounded-lg text-center inline-flex items-center justify-center gap-2"
          >
            회원가입하고 {SIGNUP_FREE_CREDITS}문제 무료로 시작
            <span aria-hidden className="lift-arrow">→</span>
          </a>
        )}
        {!isLoggedIn && (
          <SendToPcButton location="hero" className="md:hidden" />
        )}
        <a
          href={isLoggedIn ? "#guide" : "#download"}
          onClick={() => trackEvent("nav_click", { label: isLoggedIn ? "guide_hero" : "download_hero_secondary" })}
          className={`btn-outline btn-lift px-8 py-4 text-base rounded-lg text-center items-center justify-center gap-2 ${
            isLoggedIn ? "inline-flex" : "hidden md:inline-flex"
          }`}
        >
          {!isLoggedIn && <iconify-icon icon="solar:download-minimalistic-linear" width="20" />}
          {isLoggedIn ? "사용법 보기" : "Windows용 다운로드"}
        </a>
      </div>

      {/* 폰 전용 기대치 한 줄 (M2) — 폰에서 할 일은 가입이 아니라 '주소 챙기기' */}
      <p className="md:hidden mt-4 flex gap-2 text-sm text-zinc-600 leading-relaxed">
        <iconify-icon icon="solar:monitor-linear" width="18" className="shrink-0 mt-0.5 text-zinc-500" />
        <span>
          PC에서 쓰는 프로그램이에요. 이 주소를 카톡으로 보내 두면, 컴퓨터 앞에서 바로 열 수 있어요.
        </span>
      </p>

      <p className="text-sm text-zinc-500 mt-5 leading-relaxed">
        <strong className="text-[var(--accent)] font-bold">
          회원가입 시 {SIGNUP_FREE_CREDITS}크레딧 무료지급
        </strong>
        <br className="sm:hidden" /> · Windows 10/11 전용 · 문제 속 그림은 크레딧 차감 없이
      </p>
    </>
  );
}
