"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { trackEvent } from "@/lib/analytics";
import { FAQS } from "@/lib/faqs";
import { FaqStructuredData, UsageVideoStructuredData } from "./structured-data";
import { PLANS, SIGNUP_FREE_CREDITS, SIGNUP_FREE_VALIDITY_DAYS, CREDIT_RULE, AI_SOLUTION_RULE, creditsAsProblems } from "@/lib/plans";
import AutoDetectShowcase from "@/components/AutoDetectShowcase";
import AnswerToolsShowcase, { AnswerPanelPreview, RootTwo } from "@/components/AnswerToolsShowcase";
import RomanTypeShowcase from "@/components/RomanTypeShowcase";
import RealSolutionShowcase from "@/components/RealSolutionShowcase";
import FileBoxShowcase from "@/components/FileBoxShowcase";
import FolderIcon from "@/components/FolderIcon";
import RevealPair from "@/components/RevealPair";
import AiSolutionPromoBanner from "@/components/AiSolutionPromoBanner";
import AnnouncementBar from "@/components/AnnouncementBar";
import Changelog from "@/components/Changelog";
import DownloadGuideModal from "@/components/DownloadGuideModal";
import SendToPcButton from "@/components/SendToPcButton";
// 다운로드 링크 단일 출처 — 릴리스 시 lib/download.ts만 갱신 (홈·/start·마이페이지 공유)
import { DOWNLOAD_URL, DOWNLOAD_LABEL } from "@/lib/download";
import { SOCIAL_LINKS } from "@/lib/social";
import Wordmark from "@/components/Wordmark";

// 결제 오픈 게이트 — Vercel 환경변수에 NEXT_PUBLIC_PAYMENTS_ENABLED=true 를
// 넣기 전까지 구매 버튼은 기존 "곧 오픈" 안내를 유지한다.
const PAYMENTS_ENABLED = process.env.NEXT_PUBLIC_PAYMENTS_ENABLED === "true";

// 사업자 정보 (전자상거래법 제10조 표시 의무).
// 사업자등록·통신판매업 신고 완료 후 아래 값을 채우고 SHOW_BUSINESS_INFO 를
// true 로 바꾸면 푸터에 노출된다. (미등록 상태에서는 노출하지 않는다.)
const SHOW_BUSINESS_INFO = true;
const BUSINESS_INFO = {
  company: "환희에듀테크랩", // 상호
  ceo: "김기환", // 대표자명
  privacyOfficer: "김기환", // 개인정보 보호책임자
  bizRegNo: "880-61-00784", // 사업자등록번호
  mailOrderNo: "2026-인천연수구-1787", // 통신판매업 신고번호
  address: "인천광역시 연수구 송도문화로84번길 24, 206동 201호", // 사업장 주소
  phone: "010-4552-5994", // 전화번호
  email: "aimathocr.official@gmail.com",
};

export default function Home() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  // 구매 버튼 placeholder 안내(결제 연동 전). 클릭 시 잠깐 토스트로 안내한다.
  const [purchaseNotice, setPurchaseNotice] = useState(false);
  // 다운로드 클릭 시 SmartScreen 경고 대처 안내 모달 (다운로드는 그대로 진행)
  const [downloadGuideOpen, setDownloadGuideOpen] = useState(false);
  const guideVideoRef = useRef<HTMLVideoElement>(null);

  // 사용법 단계 → 영상의 그 장면으로 이동해 재생
  const playGuideAt = (seconds: number) => {
    const video = guideVideoRef.current;
    if (!video) return;
    if (video.readyState >= 1) {
      video.currentTime = seconds;
    } else {
      video.addEventListener("loadedmetadata", () => { video.currentTime = seconds; }, { once: true });
    }
    video.play().catch(() => {});
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    video.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
  };

  useEffect(() => {
    const supabase = createClient();
    // getSession()은 브라우저에 저장된 세션을 즉시 읽는다. 이전의 getUser()는
    // 인증 서버 왕복이라 모바일에서 수 초간(통신 불안 시 계속) 로그아웃 상태로
    // 보이는 문제가 있었다. 상태 변화(onAuthStateChange)도 구독해 항상 동기화.
    supabase.auth.getSession().then(({ data: { session } }) => {
      setIsLoggedIn(!!session);
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setIsLoggedIn(!!session);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!purchaseNotice) return;
    const t = setTimeout(() => setPurchaseNotice(false), 5000);
    return () => clearTimeout(t);
  }, [purchaseNotice]);

  return (
    <>
      {/* ── 띠 배너 + 상단 네비게이션을 한 덩어리로 sticky: 배너는 X를 누르기 전까지 항상 위에(사용자 요청 10-09) ── */}
      <div className="sticky top-0 z-50">
      <AnnouncementBar />

      {/* ── 상단 네비게이션 (풀폭) ── */}
      <header className="relative bg-white/95 backdrop-blur border-b border-zinc-200">
        <div className="max-w-screen-2xl mx-auto px-4 md:px-6 lg:px-12 h-16 flex items-center gap-4 md:gap-10">
          <a href="/" className="flex items-center gap-2 md:gap-2.5 shrink-0">
            <img
              src="/mathocr-icon.png"
              alt="AI MathOCR"
              width={40}
              height={40}
              className="w-8 h-8 md:w-10 md:h-10"
            />
            <Wordmark decorative className="h-[13px] md:h-[15px] w-auto text-zinc-900" />
          </a>

          <nav className="hidden md:flex items-center gap-5 lg:gap-8 text-[15px] text-zinc-600 whitespace-nowrap">
            <a href="#features" onClick={() => trackEvent("nav_click", { label: "features" })} className="hover:text-zinc-900 transition-colors">기능</a>
            <a href="#showcase" onClick={() => trackEvent("nav_click", { label: "showcase" })} className="hover:text-zinc-900 transition-colors">변환 결과</a>
            <a href="#guide" onClick={() => trackEvent("nav_click", { label: "guide" })} className="hover:text-zinc-900 transition-colors">사용법</a>
            <a href="#pricing" onClick={() => trackEvent("nav_click", { label: "pricing" })} className="hover:text-zinc-900 transition-colors">가격</a>
            <a href="#download" onClick={() => trackEvent("nav_click", { label: "download" })} className="hover:text-zinc-900 transition-colors">다운로드</a>
            {/* md·lg 폭은 메뉴가 이미 꽉 차 [15문제 무료]가 잘린다(10-14 실측) — 자료실은 xl 이상에서만, 좁은 화면은 푸터 링크 */}
            <a href="/guides" onClick={() => trackEvent("nav_click", { label: "guides" })} className="hidden xl:inline hover:text-zinc-900 transition-colors">자료실</a>
            {/* md·lg(768~1279px)에서는 전체 표기가 헤더를 넘치게 해(실측 36~47px) 짧은 표기로 전환 */}
            <a href="#faq" onClick={() => trackEvent("nav_click", { label: "faq" })} className="hover:text-zinc-900 transition-colors">
              <span className="xl:hidden">FAQ</span>
              <span className="hidden xl:inline 2xl:hidden">FAQ · 업데이트</span>
              <span className="hidden 2xl:inline">자주 묻는 질문 &amp; 업데이트</span>
            </a>
          </nav>

          <div className="flex items-center gap-2 md:gap-3 ml-auto shrink-0">
            {/* PC 전용 기능이라 모바일(md 미만)에서는 숨긴다.
                홈에서 /report로 가는 유일한 입구라 없애지 않고, 처음 온 방문자에게 불안을 주지 않게
                빨간 경고 버튼 → 차분한 글자 링크로 바꿨다(2026-12-03, 성장 제안 판정). */}
            <a
              href="/report"
              onClick={() => trackEvent("nav_click", { label: "report_header" })}
              className="hidden lg:inline-flex items-center text-sm text-zinc-500 px-2 py-2.5 hover:text-zinc-900 transition-colors whitespace-nowrap"
            >
              오류 신고
            </a>
            {isLoggedIn ? (
              <a href="/dashboard" className="btn-primary text-sm px-3.5 py-2 md:px-5 md:py-2.5 rounded-lg whitespace-nowrap">
                마이페이지
              </a>
            ) : (
              <>
                <a
                  href="/auth/login"
                  onClick={() => trackEvent("cta_click", { label: "login", location: "header" })}
                  className="text-sm text-zinc-600 hover:text-zinc-900 transition-colors px-1.5 md:px-2 whitespace-nowrap"
                >
                  로그인
                </a>
                <a href="/auth/signup" onClick={() => trackEvent("cta_click", { label: "sign_up_free_15", location: "header" })} className="btn-primary text-sm px-3.5 py-2 md:px-5 md:py-2.5 rounded-lg whitespace-nowrap">
                  15문제 무료
                </a>
              </>
            )}
          </div>
        </div>
      </header>
      </div>

      {/* ── Hero ── */}
      <section className="border-b border-zinc-200 bg-gradient-to-b from-[var(--accent-soft)] to-white">
        <div className="max-w-screen-2xl mx-auto px-6 lg:px-12 pt-16 pb-20 lg:pt-24 lg:pb-28">
          <div className="grid lg:grid-cols-[5fr_7fr] gap-12 lg:gap-16 items-center">
            {/* 좌: 카피 */}
            <div>
              <div className="inline-flex items-center gap-2 text-sm font-medium text-[var(--accent)] bg-white border border-[var(--accent-border)] rounded-full px-4 py-1.5 mb-7">
                회원가입하면 문제 {SIGNUP_FREE_CREDITS}개 무료
              </div>

              <h1 className="text-4xl lg:text-[3.4rem] font-bold leading-[1.2] lg:leading-[1.18] mb-6 tracking-tight">
                수학문제 OCR,
                <br />
                PDF와 이미지를 편집 가능한 <span className="text-[var(--accent)]">HWP</span>로
              </h1>

              {/* 둘째 줄 — 카테고리(H1) 위에 얹는 차별점. 전 채널 공통 문장 (2026-10-09 사용자 결정).
                  2026-10-12: 'AI 해설'만 빼는 원칙(D-043)이지만 이 문장은 사용자 지시로 그대로 유지 */}
              <p className="text-xl lg:text-2xl font-semibold text-[var(--accent)] tracking-tight mb-5">
                해설까지, AI로 한 번에.
              </p>

              <p className="text-lg lg:text-xl text-zinc-600 leading-relaxed mb-9">
                수식이 이미지가 아닌 <strong className="text-zinc-900 font-semibold">한글 수식편집기 객체</strong>로
                변환됩니다. PDF는 물론 핸드폰으로 찍은 사진도 그대로 올릴 수
                있어, 시험지·교재 제작에 쓰는 수식 입력 시간이 문제당 몇 초로
                줄어듭니다. 해설 PDF가 없어도{" "}
                <strong className="text-zinc-900 font-semibold">모의고사 해설처럼 담백한 풀이</strong>를 함께 넣습니다.
              </p>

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
            </div>

            {/* 우: 데스크톱 앱 화면 목업 — placeholder 아님, 의도된 디자인(사용자 결정 2026-07-11).
                실제 스크린샷은 하단 가이드·쇼케이스 섹션에 충분해서 히어로는 깔끔한 목업으로 유지.
                실사진으로 교체하지 말 것 — 앱 UI가 크게 바뀌면 목업 디테일만 동기화. */}
            <div className="hidden sm:block min-w-0">
              <div className="rounded-xl border border-zinc-300 bg-white shadow-[0_24px_64px_-16px_rgba(24,24,27,0.18)] overflow-hidden">
                {/* 타이틀바 */}
                <div className="flex items-center gap-2 px-4 h-9 bg-zinc-100 border-b border-zinc-200">
                  <img src="/mathocr-icon.png" alt="" width={16} height={16} />
                  <span className="text-[11px] text-zinc-600">
                    AI MathOCR — 수학문제 PDF/이미지 → HWP 변환
                  </span>
                  <div className="ml-auto flex gap-3 text-zinc-400 text-[10px]">
                    <span>─</span><span>□</span><span>✕</span>
                  </div>
                </div>
                {/* 툴바: 파일 · 모드 토글(문제/그림/해설) · 설정 · 계정 칩 */}
                <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 min-h-11 border-b border-zinc-200 bg-white">
                  <span className="px-2 py-1 border border-zinc-200 rounded-md text-[10px] text-zinc-600">파일 열기</span>
                  <span className="ml-1.5 px-2.5 py-1 rounded-lg bg-sky-500 text-white text-[10px] font-semibold">문제</span>
                  <span className="px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-zinc-500 text-[10px]">그림</span>
                  <span className="px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-zinc-500 text-[10px]">해설</span>
                  {/* v2.2.0 자동 인식 — 앱 툴바와 동일 위치·그라데이션 (기능 섹션에서 상세 소개) */}
                  <span className="ml-1.5 px-2.5 py-1 rounded-lg bg-gradient-to-br from-[#7C3AED] to-[#8B5CF6] text-white text-[10px] font-semibold">✨ 자동 인식</span>
                  <span className="ml-1.5 px-2 py-1 border border-zinc-200 rounded-md text-[10px] text-zinc-600">설정</span>
                  {/* 계정 칩: 이메일 · 크레딧 pill. 고정 날짜(유효기간)는 시간이 지나면 '지난 날짜'로 보여 뺐다(2026-12-03) */}
                  <div className="ml-auto flex items-center gap-1.5 bg-zinc-100 rounded-full pl-2.5 pr-1.5 py-[3px]">
                    <span className="text-[10px] font-medium text-zinc-700">teacher@naver.com</span>
                    <span className="text-[10px] bg-[var(--accent)] text-white font-semibold rounded-full px-2 py-[1px]">크레딧 105</span>
                  </div>
                </div>
                {/* 본문: PDF 뷰 + 우측 패널 */}
                <div className="grid grid-cols-[minmax(0,1fr)_230px] xl:grid-cols-[minmax(0,1fr)_260px] min-h-[380px]">
                  <div className="relative min-w-0 p-3 xl:p-5 pb-14 xl:pb-14 bg-zinc-100/70 border-r border-zinc-200">
                    <div className="bg-white border border-zinc-200 p-3 xl:p-5 h-full shadow-sm">
                      {/* 문제 영역 박스 (파랑·직각) */}
                      <div className="border-2 border-sky-500 p-3 mb-4 relative">
                        <span className="absolute -top-2.5 left-2 bg-sky-500 text-white text-[10px] px-1.5">1</span>
                        <p className="text-[12px] text-zinc-700 leading-relaxed">
                          1. 방정식 <em>x</em>² − 5<em>x</em> + 6 = 0의 두 근의 합은?
                        </p>
                        <p className="mt-2 text-[10px] text-zinc-500">① 3 &nbsp; ② 4 &nbsp; ③ 5 &nbsp; ④ 6 &nbsp; ⑤ 7</p>
                      </div>
                      {/* 문제+그림 영역 */}
                      <div className="border-2 border-sky-500 p-3 relative">
                        <span className="absolute -top-2.5 left-2 bg-sky-500 text-white text-[10px] px-1.5">2</span>
                        <p className="text-[12px] text-zinc-700 leading-relaxed mb-2">
                          2. 함수 y = <em>x</em>²의 그래프에서 y = 2일 때, 양수 <em>x</em>의 값을 구하시오.
                        </p>
                        <div className="border-2 border-emerald-500 h-16 flex items-center justify-center relative">
                          <span className="absolute -top-2.5 left-2 bg-emerald-500 text-white text-[10px] px-1.5">그림</span>
                          <svg width="72" height="44" viewBox="0 0 72 44" className="text-zinc-400">
                            <path d="M4 40 L4 4 M4 40 L68 40" stroke="currentColor" strokeWidth="1.5" fill="none" />
                            <path d="M5 39 Q42 39 65 5" stroke="#7c3aed" strokeWidth="1.5" fill="none" />
                          </svg>
                        </div>
                      </div>
                    </div>
                    {/* 플로팅 뷰어 컨트롤: 페이지 네비 + 줌 (실제 앱은 뷰어 하단 중앙 알약) */}
                    <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-2 bg-white border border-zinc-200 rounded-full px-3.5 py-1.5 shadow-sm text-[10px] text-zinc-500 whitespace-nowrap">
                      <span className="text-zinc-300">◀</span>
                      <span className="font-semibold text-zinc-800">1</span>
                      <span className="text-zinc-400">/ 12</span>
                      <span>▶</span>
                      <span className="text-zinc-200">│</span>
                      <span className="relative inline-block w-14 h-[3px] bg-zinc-200 rounded-full">
                        <span className="absolute left-[18%] -top-[4px] w-[11px] h-[11px] bg-[var(--accent)] rounded-full" />
                      </span>
                      <span>100%</span>
                      <span className="px-1.5 py-0.5 border border-zinc-200 rounded-md text-zinc-600">맞춤</span>
                    </div>
                  </div>
                  {/* v2.3.0: 객/주 선택 · 수식 답안 · 한글 출력 예시 */}
                  <div className="min-w-0 p-2.5 xl:p-3.5 bg-white flex flex-col">
                    <div className="border border-zinc-200 rounded-md px-3 py-2 text-[11px] text-zinc-400">
                      시험지 명 입력 (선택)
                    </div>
                    <div className="mt-2.5"><AnswerPanelPreview /></div>
                    <div className="flex items-center gap-1.5 mt-auto pt-2.5 text-[10px] text-zinc-500">
                      <span className="px-2 py-1 border border-zinc-200 rounded-md">▲</span>
                      <span className="px-2 py-1 border border-zinc-200 rounded-md">▼</span>
                      <span className="ml-auto px-2 py-1 border border-zinc-200 rounded-md">삭제</span>
                    </div>
                    <div className="mt-2.5 btn-primary rounded-md text-center text-[12px] py-2.5">
                      변환하기
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── 해설 생성 출시 기념가 배너 (D-040 — 기념가가 꺼지면 사라짐) ── */}
      <AiSolutionPromoBanner />

      {/* ── 핵심 사실 스트립 ── */}
      <section className="border-b border-zinc-200">
        <div className="max-w-screen-2xl mx-auto px-6 lg:px-12 py-10">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-8">
            {/* "왜 써야 하나" 4가지. 결제 방식("필요한 만큼 충전")은 가격 섹션 몫이라 뺐다 (2026-10-09).
                2026-10-12: 완성된 시험지 폐기(D-042)로 10-09 구성으로 되돌림, 해설 칸은 'AI' 없이(D-043) */}
            {[
              ["수식편집기 객체", "이미지가 아닌 편집 가능한 한글 수식", false],
              ["💡 해설 생성", "해설 PDF가 없어도 문제별 해설까지 함께", true],
              ["그림은 무료", "문제 속 그래프·도형은 크레딧 차감 없이", false],
              ["AI 교차 검증", "프론티어 AI가 인식부터 구조까지 검증", false],
            ].map(([title, desc, isNew]) => (
              <div key={title as string}>
                <div className="font-semibold text-zinc-900 mb-1 flex items-center gap-2">
                  {title as string}
                  {isNew && (
                    <span className="inline-block rounded-md bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-violet-700">
                      NEW
                    </span>
                  )}
                </div>
                <div className="text-sm text-zinc-500 leading-relaxed">{desc as string}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── 기능 ── */}
      <section id="features" className="py-20 lg:py-28">
        <div className="max-w-screen-2xl mx-auto px-6 lg:px-12">
          <div className="max-w-3xl mb-14">
            <div className="text-sm font-semibold text-[var(--accent)] mb-3">기능</div>
            <h2 className="text-3xl lg:text-4xl font-bold tracking-tight mb-4">
              지저분한 원본도, 편집 가능한 HWP 시험지로
            </h2>
            <p className="text-lg text-zinc-600 leading-relaxed">
              수학문제 OCR의 품질은 원본 처리에서 갈립니다.
              <br />
              AI가 원문만 골라 복원하고, 문제·그림·해설 영역을 원하는 대로
              지정해 완성된 HWP로 만들어 드립니다.
            </p>
          </div>

          {/* 대표 기능: 해설 생성 (v2.4.0 신규, D-037) — 텍스트 + 실제 변환 결과 2단 카드.
              2026-10-12: 'AI' 표현을 빼고 앱 목업 대신 실제 시험지 사진 → 실제 변환 결과를 보여 준다(D-043) */}
          {/* 2026-10-13: 대표 기능이라 예전 '완성된 시험지' 카드와 같은 배너 색(짙은 보라 + 라임)으로 눈에 띄게 (사용자) */}
          <div id="ai-solution" className="relative overflow-hidden rounded-xl bg-[#1B0B45] text-white p-6 sm:p-8 lg:p-10 mb-5">
            <div
              aria-hidden
              className="pointer-events-none absolute -left-40 -top-56 h-[560px] w-[560px] rounded-full bg-[radial-gradient(circle,rgba(139,92,246,0.38),rgba(139,92,246,0)_65%)]"
            />
            <div className="relative grid md:grid-cols-2 gap-10 lg:gap-12 items-center">
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1 text-[11px] font-extrabold tracking-widest text-[#1B0B45] bg-[#D9F99D] rounded-full px-3 py-1 mb-4">
                  💡 NEW · v2.4.0
                </span>
                <h3 className="text-2xl lg:text-3xl font-bold mb-4 leading-snug">
                  문제 변환부터,
                  <br />
                  <span className="text-[#D9F99D]">해설까지 한 번에</span>
                </h3>
                <p className="text-violet-200 leading-relaxed mb-4">
                  해설지가 없는 시험지도 괜찮습니다. 우측 목록의{" "}
                  <strong className="text-white font-semibold">[💡] 칸을 체크</strong>하면 변환할 때 그 문제의 풀이를
                  모의고사 해설처럼 담백하게 써서{" "}
                  <strong className="text-white font-semibold">정답·해설에 함께</strong> 넣습니다.
                  문제별로 켜고 끄거나 한 번에 적용할 수 있고, 학년을 고르면 그 학년까지 배운 방법으로만 풉니다.
                </p>
                <p className="text-violet-200 leading-relaxed mb-4">
                  함께 보이는 그림은 실제 학교 시험지 사진을 변환한 결과 그대로입니다. 학생 풀이 낙서는 빼고 문제만
                  옮기고, 해설까지 붙여 한글 파일 하나로 받습니다.
                </p>
                <p className="text-violet-200 leading-relaxed mb-6">
                  해설 생성은 <strong className="text-white font-semibold">
                    {AI_SOLUTION_RULE.promoActive && `${AI_SOLUTION_RULE.promoNote} `}문제당 {AI_SOLUTION_RULE.current}크레딧
                  </strong>이 추가로 들어갑니다.
                  변환 전에 추가 차감 크레딧을 미리 보여 드리고, 만들지 못한 해설은 크레딧을 돌려드립니다.
                </p>
                <div className="flex flex-wrap gap-1.5 text-[12px] sm:text-[13px] font-bold leading-none">
                  {["문제별로 켜고 끄기", "학년 맞춤 풀이", "실패하면 크레딧 환불"].map((t) => (
                    <span key={t} className="inline-flex items-center rounded-full border border-[#4C3A8C] px-2.5 py-1.5 text-violet-200">
                      {t}
                    </span>
                  ))}
                  <span className="inline-flex items-center rounded-full border border-[#D9F99D] bg-[#D9F99D] px-2.5 py-1.5 text-[#1B0B45]">
                    문제당 +{AI_SOLUTION_RULE.current}크레딧
                  </span>
                </div>
              </div>
              <div className="md:pt-2 md:pb-2">
                <RealSolutionShowcase />
              </div>
            </div>
          </div>

          {/* 내 파일함 (v2.6.0 신규, D-054) — 변환 결과 30일 보관·다시 받기·휴대폰 받기·카카오톡 공유.
              찾아가는 길([마이페이지] → [내 파일함])을 꼭 보여 준다(사용자 11-06) */}
          <div id="file-box" className="card rounded-xl p-6 sm:p-8 lg:p-10 mb-5 !border-[var(--accent-border)]">
            <div className="grid md:grid-cols-2 gap-8 lg:gap-12 items-center">
              <div className="min-w-0">
                <span className="inline-block text-[11px] font-bold tracking-widest text-violet-700 bg-violet-100 rounded-full px-3 py-1 mb-4">
                  NEW · v2.6.0
                </span>
                <h3 className="text-2xl lg:text-3xl font-bold mb-4 leading-snug">
                  변환한 한글 파일은
                  <br />
                  내 파일함에 30일 보관
                </h3>
                <p className="text-zinc-600 leading-relaxed mb-4">
                  변환이 끝나면 내 PC에 저장이 될 뿐만 아니라, 홈페이지{" "}
                  <strong className="text-zinc-900 font-semibold">내 파일함</strong>에도{" "}
                  <strong className="text-zinc-900 font-semibold">30일 동안 무료</strong>로 보관됩니다.
                  다른 컴퓨터에서도 로그인만 하면 다시 받을 수 있고, 여러 개를 골라 한 번에 받을 수도 있습니다.
                </p>
                <p className="text-zinc-600 leading-relaxed mb-5">
                  파일을 누르면 첫 문제가 보여 어떤 시험지인지 바로 알 수 있습니다.{" "}
                  <strong className="text-zinc-900 font-semibold">PC와 휴대폰 모두</strong>에서 [한글 파일 받기]로 받거나
                  [카카오톡]으로 다운로드 링크를 공유할 수 있습니다.
                </p>
                <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-3">
                  <div className="text-xs font-semibold text-zinc-500 mb-2">찾아가는 길</div>
                  <div className="flex flex-wrap items-center gap-1.5 text-sm">
                    <span className="text-zinc-600">홈페이지 로그인</span>
                    <span className="text-zinc-400" aria-hidden="true">→</span>
                    {/* 좁은 화면에서 줄이 바뀌어도 [마이페이지] → [내 파일함]은 한 줄로 */}
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <span className="rounded-md border border-zinc-200 bg-white px-2 py-0.5 font-semibold text-zinc-900">마이페이지</span>
                      <span className="text-zinc-400" aria-hidden="true">→</span>
                      <span className="inline-flex items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-0.5 font-semibold text-zinc-900">
                        <FolderIcon className="h-4 w-4 text-violet-600" />
                        내 파일함
                      </span>
                    </span>
                  </div>
                  {/* 두 문장을 각각 한 줄로(사용자 11-06) — 넓은 화면(xl)에선 줄바꿈 없이, 좁은 화면에선 문장 안에서만 줄바꿈 */}
                  <div className="mt-2 text-xs leading-relaxed text-zinc-500">
                    <p className="xl:whitespace-nowrap">
                      프로그램에서는 변환 완료 창의 &lsquo;내 파일함에서 보기&rsquo;나 위쪽 [내 파일함] 버튼으로 바로 열립니다.
                    </p>
                    <p className="xl:whitespace-nowrap">자동 보관은 내 파일함에서 언제든 끌 수 있습니다.</p>
                  </div>
                </div>
              </div>
              <FileBoxShowcase />
            </div>
          </div>

          <div id="answer-tools" className="card rounded-xl p-6 sm:p-8 lg:p-10 mb-5 !border-[var(--accent-border)]">
            <div className="grid md:grid-cols-2 gap-8 lg:gap-12 items-center">
              <div className="min-w-0">
                <span className="inline-block text-[11px] font-bold tracking-widest text-violet-700 bg-violet-100 rounded-full px-3 py-1 mb-4">
                  NEW · v2.3.0
                </span>
                <h3 className="text-2xl lg:text-3xl font-bold mb-4">
                  <span className="inline-flex items-center">
                    정답이&nbsp;<span className="inline-flex items-center" role="img" aria-label="루트 2">{/* 검색엔진용: SVG 안의 "2"와 합쳐 텍스트 "√2"가 되도록 √만 숨김 텍스트로 */}<span className="sr-only">√</span><RootTwo className="h-[1.05em] w-[1.4em]" /></span>여도,
                  </span><br />바로 입력하세요
                </h3>
                <p className="text-zinc-600 leading-relaxed mb-4">
                  주관식 정답도 미리 넣어두세요. <strong className="text-zinc-900 font-semibold">[fx] 버튼</strong>에서
                  루트·분수·지수 같은 수식을 입력하면, 문제와 함께{" "}
                  <strong className="text-zinc-900 font-semibold">편집 가능한 한글 수식</strong>으로 들어갑니다.
                  완성된 한글 문서에서도 더블클릭해 수정할 수 있습니다.
                </p>
                <p className="text-zinc-600 leading-relaxed">
                  객관식은 숫자만 넣으면 됩니다. 기본은 객관식, 주관식 적용이 필요한 문항만{" "}
                  <strong className="text-zinc-900 font-semibold">[주]</strong>로 바꾸세요.
                  입력한 3이 객관식에서는 ③, 주관식에서는 3으로 알맞게 표시됩니다.
                  여러 문항의 유형도 한 번에 바꿀 수 있습니다.
                </p>
              </div>
              <AnswerToolsShowcase />
            </div>
          </div>

          {/* 대표 기능: AI 자동 인식 (v2.2.0 신규) — 텍스트 + 목업 2단 카드 */}
          <div className="card rounded-xl p-8 lg:p-10 mb-5 !border-[var(--accent-border)]">
            <div className="grid md:grid-cols-2 gap-8 lg:gap-12 items-center">
              <div>
                <span className="inline-block text-[11px] font-bold tracking-widest text-violet-700 bg-violet-100 rounded-full px-3 py-1 mb-4">
                  NEW · v2.2.0
                </span>
                <h3 className="text-2xl lg:text-3xl font-bold mb-4">
                  박스는 AI가 먼저 그려드립니다
                </h3>
                <p className="text-zinc-600 leading-relaxed mb-4">
                  파일을 열고 <strong className="text-zinc-900 font-semibold">[✨ 자동 인식] 버튼
                  하나</strong>면 문제·그림 영역 초안이 페이지마다 자동으로
                  그려집니다. 초안을 확인하며 다듬기만 하면 되고,{" "}
                  <strong className="text-zinc-900 font-semibold">크레딧 차감 없이 무료</strong>입니다.
                </p>
                <p className="text-zinc-600 leading-relaxed">
                  손글씨 풀이가 가득한 시험지 사진에서도 인쇄된 문제와 그림만
                  골라 잡아냅니다.
                </p>
              </div>
              <AutoDetectShowcase />
            </div>
          </div>

          {/* 로만체 수식 표기 (2026-10 변환 엔진 업데이트 — 앱 새 버전 없이 서버에서 적용돼 버전 배지 대신 이름) */}
          <div id="roman-type" className="card rounded-xl p-6 sm:p-8 lg:p-10 mb-5 !border-[var(--accent-border)]">
            <div className="grid md:grid-cols-2 gap-8 lg:gap-12 items-center">
              <div className="min-w-0">
                <span className="inline-block text-[11px] font-bold tracking-widest text-violet-700 bg-violet-100 rounded-full px-3 py-1 mb-4">
                  NEW · 변환 엔진 업데이트
                </span>
                <h3 className="text-2xl lg:text-3xl font-bold mb-4">
                  점 <span className="font-normal" style={{ fontFamily: '"Times New Roman", Times, serif', fontSize: "1.12em" }}>P</span>,
                  선분 <span className="font-normal" style={{ fontFamily: '"Times New Roman", Times, serif', fontSize: "1.12em" }}>AB</span>는
                  <br />로만체 수식으로
                </h3>
                <p className="text-zinc-600 leading-relaxed mb-4">
                  점·선분·도형의 이름이나 단위처럼{" "}
                  <strong className="text-zinc-900 font-semibold">이름으로 쓰는 알파벳은 로만체(정자체)</strong>로,
                  변수·함수는 이탤릭체로 구분해 한글 수식에 넣습니다. 수식마다{" "}
                  <strong className="text-zinc-900 font-semibold">rm을 직접 입력할 필요가 없습니다.</strong>
                </p>
                <p className="text-zinc-600 leading-relaxed">
                  편집 가능한 한글 수식으로 들어가므로 더블클릭해 바로 수정할 수 있습니다.
                  최신 버전 앱이라면 새로 설치할 필요 없이 바로 적용됩니다.
                </p>
              </div>
              <RomanTypeShowcase />
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-5">
            {[
              {
                title: "더러운 원본도, 깔끔한 문제만",
                desc: "스캔 얼룩·인쇄 잡티·회색 배경이 있어도 프론티어 AI가 원문 수식과 텍스트만 골라 복원합니다. 그림 배경의 음영은 자동으로 흰색 처리하고, 인식을 방해하는 요소는 걸러냅니다.",
              },
              {
                // 영역 지정 카드는 위 자동 인식 카드·첫 화면 "그림은 무료"와 겹쳐 뺐다(2026-10-09). 대신 분량·속도 안내.
                title: "한 번에 최대 50문제",
                desc: "시험지 한 장이든 여러 페이지 PDF든 한 번에 최대 50문제까지 변환합니다. 진행률이 실시간으로 보이고, 인식에 실패한 문제는 크레딧이 자동으로 돌아옵니다.",
              },
              {
                title: "문제뿐 아니라 해설·정답까지",
                desc: "해설 PDF가 있으면 해설 영역을 지정해 정답과 풀이 과정을 함께 변환하고, 없으면 해설 생성을 켜서 문제별 해설을 만들어 넣을 수 있습니다. 정답과 해설은 미주로 문제와 자동 연결돼 시험지와 해설지가 한 번에 완성됩니다.",
              },
              {
                title: "진짜 한글 수식편집기 객체",
                desc: "분수·루트·적분·시그마·극한·행렬·조건분기까지 21개 유형의 수식이 이미지가 아닌 편집 가능한 객체로 들어갑니다. 첨자 종속, 부등호(≤·≥·≠), 집합·각도(°) 표기까지 한국 중·고등학교 시험지 규칙에 맞춰 자동 교정하고, 더블클릭하면 바로 수정됩니다.",
              },
            ].map((f) => (
              <div key={f.title} className="card rounded-xl p-8">
                <h3 className="text-xl font-semibold mb-3">{f.title}</h3>
                <p className="text-zinc-600 leading-relaxed">{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── 변환 결과 쇼케이스 (Before → After) ── */}
      <section id="showcase" className="py-20 lg:py-28 border-t border-zinc-200">
        <div className="max-w-screen-2xl mx-auto px-6 lg:px-12">
          <div className="max-w-3xl mb-14">
            <div className="text-sm font-semibold text-[var(--accent)] mb-3">변환 결과</div>
            <h2 className="text-3xl lg:text-4xl font-bold tracking-tight mb-4">
              결과물로 보여드립니다
            </h2>
            <p className="text-lg text-zinc-600 leading-relaxed">
              말로 하는 설명보다 실제 변환 결과가 정확합니다.
              <br />
              왼쪽이 원본, 오른쪽이 AI MathOCR의 수학문제 OCR이 만든
              HWP입니다.
            </p>
          </div>

          <div className="space-y-20">
            {/* 1. 연필 필기 자동 제거 */}
            <div>
              <h3 className="text-2xl font-bold mb-3">
                연필 필기 자국은 AI가 알아서 지웁니다
              </h3>
              <p className="text-zinc-600 leading-relaxed text-lg mb-7">
                필기·낙서·채점 자국은 걸러내고 <strong className="text-zinc-900 font-semibold">원래
                문제의 텍스트와 수식만 골라</strong> 깨끗한 HWP로 복원합니다.
              </p>
              <RevealPair className="grid md:grid-cols-2 gap-5 items-start">
                <figure className="card rounded-xl overflow-hidden">
                  <figcaption className="flex items-center gap-2 px-5 py-3 border-b border-zinc-200 bg-zinc-50 text-sm font-semibold text-zinc-500">
                    <span className="w-2 h-2 rounded-full bg-zinc-300" aria-hidden />
                    원본
                  </figcaption>
                  <div className="p-5">
                    <img
                      src="/showcase/pencil-before.webp"
                      alt="연필 필기가 가득한 수학 문제 사진"
                      width={613}
                      height={216}
                      className="w-full h-auto rounded-md"
                      loading="lazy"
                    />
                  </div>
                </figure>
                <figure className="card rounded-xl overflow-hidden !border-[var(--accent-border)]">
                  <figcaption className="flex items-center gap-2 px-5 py-3 border-b border-[var(--accent-border)] bg-[var(--accent-soft)] text-sm font-semibold text-[var(--accent)]">
                    <span className="w-2 h-2 rounded-full bg-[var(--accent)]" aria-hidden />
                    변환된 HWP
                  </figcaption>
                  <div className="p-5">
                    <img
                      src="/showcase/pencil-after.webp"
                      alt="필기가 제거되고 문제만 남은 HWP 변환 결과"
                      width={617}
                      height={363}
                      className="w-full h-auto rounded-md"
                      loading="lazy"
                    />
                  </div>
                </figure>
              </RevealPair>
            </div>

            {/* 2. 평가원 스타일 박스·보기 */}
            <div>
              <h3 className="text-2xl font-bold mb-3">
                조건 [박스]와 &lt;보기&gt;까지, 평가원 스타일 그대로
              </h3>
              <p className="text-zinc-600 leading-relaxed text-lg mb-7">
                (가)·(나) 조건 박스도, <strong className="text-zinc-900 font-semibold">&lt;보 기&gt; 라벨이
                윗선에 얹힌 모양</strong>도 실제 시험지 규격 그대로 재현됩니다.
              </p>
              {/* 조건 [박스] 쌍 */}
              <h4 className="text-lg font-bold text-zinc-800 mb-4">조건 [박스]</h4>
              <RevealPair className="grid md:grid-cols-2 gap-5 items-start mb-10">
                <figure className="card rounded-xl overflow-hidden">
                  <figcaption className="flex items-center gap-2 px-5 py-3 border-b border-zinc-200 bg-zinc-50 text-sm font-semibold text-zinc-500">
                    <span className="w-2 h-2 rounded-full bg-zinc-300" aria-hidden />
                    원본
                  </figcaption>
                  <img
                    src="/showcase/box14-before.webp"
                    alt="조건 박스가 포함된 수학 시험지 원본"
                    width={772}
                    height={418}
                    className="w-full h-auto"
                    loading="lazy"
                  />
                </figure>
                <figure className="card rounded-xl overflow-hidden !border-[var(--accent-border)]">
                  <figcaption className="flex items-center gap-2 px-5 py-3 border-b border-[var(--accent-border)] bg-[var(--accent-soft)] text-sm font-semibold text-[var(--accent)]">
                    <span className="w-2 h-2 rounded-full bg-[var(--accent)]" aria-hidden />
                    변환된 HWP
                  </figcaption>
                  <img
                    src="/showcase/box14-after.webp"
                    alt="조건 박스가 그대로 재현된 HWP 변환 결과"
                    width={650}
                    height={587}
                    className="w-full h-auto"
                    loading="lazy"
                  />
                </figure>
              </RevealPair>

              {/* <보기> 박스 쌍 */}
              <h4 className="text-lg font-bold text-zinc-800 mb-4">&lt;보기&gt; 박스</h4>
              <RevealPair className="grid md:grid-cols-2 gap-5 items-start">
                <figure className="card rounded-xl overflow-hidden">
                  <figcaption className="flex items-center gap-2 px-5 py-3 border-b border-zinc-200 bg-zinc-50 text-sm font-semibold text-zinc-500">
                    <span className="w-2 h-2 rounded-full bg-zinc-300" aria-hidden />
                    원본
                  </figcaption>
                  <img
                    src="/showcase/box7-before.webp"
                    alt="보기 박스가 포함된 수학 시험지 원본"
                    width={673}
                    height={508}
                    className="w-full h-auto"
                    loading="lazy"
                  />
                </figure>
                <figure className="card rounded-xl overflow-hidden !border-[var(--accent-border)]">
                  <figcaption className="flex items-center gap-2 px-5 py-3 border-b border-[var(--accent-border)] bg-[var(--accent-soft)] text-sm font-semibold text-[var(--accent)]">
                    <span className="w-2 h-2 rounded-full bg-[var(--accent)]" aria-hidden />
                    변환된 HWP
                  </figcaption>
                  <img
                    src="/showcase/box7-after.webp"
                    alt="보기 박스가 그대로 재현된 HWP 변환 결과"
                    width={632}
                    height={610}
                    className="w-full h-auto"
                    loading="lazy"
                  />
                </figure>
              </RevealPair>
            </div>
          </div>
        </div>
      </section>

      {/* ── 사용법 (캡쳐 + 영상 구조) ── */}
      <section id="guide" className="py-20 lg:py-28 bg-zinc-50 border-y border-zinc-200">
        <div className="max-w-screen-2xl mx-auto px-6 lg:px-12">
          <div className="max-w-3xl mb-14">
            <div className="text-sm font-semibold text-[var(--accent)] mb-3">사용법</div>
            <h2 className="text-3xl lg:text-4xl font-bold tracking-tight mb-4">
              처음 쓰는 분도 2분이면 충분합니다
            </h2>
            <p className="text-lg text-zinc-600 leading-relaxed">
              아래 순서를 그대로 따라 하면 첫 변환까지 한 번에 끝납니다.
            </p>
          </div>

          {/* 동영상 가이드 — 영상 교체 시 H.264+AAC 코덱 유지(브라우저 호환), 비율 16:9(1920x1080). 원본: tools/reels_motion/projects/261009_usage_guide_ai (유튜브판은 261003_usage_guide) */}
          <UsageVideoStructuredData />
          <figure className="card rounded-xl overflow-hidden max-w-4xl mx-auto mb-20">
            <figcaption className="flex items-center gap-2 px-5 py-3 border-b border-zinc-200 bg-zinc-50 text-sm font-semibold text-zinc-500">
              <iconify-icon
                icon="solar:play-bold"
                width="14"
                className="text-[var(--accent)]"
              />
              전체 과정 동영상 가이드
            </figcaption>
            <video
              ref={guideVideoRef}
              id="guide-video"
              className="w-full aspect-video bg-zinc-100"
              src="/guide/usage-guide.mp4"
              poster="/guide/usage-guide-poster.jpg"
              controls
              playsInline
              preload="metadata"
            >
              브라우저가 동영상 재생을 지원하지 않습니다.
            </video>
          </figure>

          {/* 스텝 1~5 — 1~4는 실제 앱 창 캡처(영상용 재구성 화면 금지). 다시 만들 때: 부모 저장소 tools/guide_steps/compose_step_images.py
              at = 위 영상에서 그 단계가 시작하는 초. 영상을 바꾸면 같이 고친다(원본 타임라인: 261009_usage_guide_ai/timeline.js의 L·CH) */}
          <div className="space-y-16 lg:space-y-20">
            {[
              {
                n: 1,
                at: 5,
                title: "회원가입 후 프로그램 설치",
                desc: `홈페이지에서 회원가입하면 무료 크레딧 ${SIGNUP_FREE_CREDITS}개가 지급됩니다. Windows용 설치 파일을 다운로드해 실행하세요.`,
                img: "step-1.webp",
                imgW: 1600,
                imgH: 1104,
                imgLabel: "설치 후 로그인된 AI MathOCR 첫 화면 — PDF·이미지 파일을 끌어다 놓는 업로드 영역",
              },
              {
                n: 2,
                at: 10,
                title: "로그인하고 PDF 또는 이미지 열기",
                desc: "프로그램을 실행해 가입한 계정으로 로그인합니다. 시험지 PDF나 핸드폰으로 찍은 문제 이미지(JPG/PNG, 최대 10장)를 드래그해서 놓거나, [파일 열기]로 업로드하세요. PDF와 이미지 모두 여러 개를 함께 첨부할 수 있고, 회전된 이미지도 프로그램 안에서 바로 회전시킬 수 있으니 방향 걱정 없이 자유롭게 올리면 됩니다.",
                img: "step-2.webp",
                imgW: 1600,
                imgH: 1104,
                imgLabel: "시험지 사진 1장을 연 화면 — 왼쪽 목록에서 회전·삭제 가능",
              },
              {
                n: 3,
                at: 16,
                title: "자동 인식 또는 드래그로 문제 영역 지정",
                desc: "[✨ 자동 인식] 버튼을 누르면 AI가 문제·그림 박스 초안을 자동으로 그려줍니다(무료). 물론 직접 드래그로 감싸서 만들 수도 있어요. 문제 안에 그래프나 도형이 있으면 [그림] 모드로 그림 영역을, 해설이 있으면 [해설] 모드로 해설 영역을 따로 지정하세요. 우측 목록에 답안도 미리 입력할 수 있으며, 입력한 답안과 해설은 모두 해당 문제에 미주로 연결됩니다.",
                img: "step-3.webp",
                imgW: 1600,
                imgH: 1104,
                imgLabel: "자동 인식으로 문제 6개가 파란 박스로, 그림 영역이 초록 박스로 지정된 화면과 우측 답안 입력 목록",
              },
              {
                n: 4,
                at: 94,
                title: "변환하기 버튼 클릭",
                desc: "시험지 명을 입력하고 [변환하기]를 누르면 AI가 문제별로 수식을 인식합니다. 진행률이 실시간으로 표시되고, 문제 수에 따라 수십 초 안에 완료됩니다.",
                img: "step-4.webp",
                imgW: 1600,
                imgH: 1104,
                imgLabel: "변환 진행 중 화면 — 진행률 50%와 문제별 OCR 완료 표시, 변환 취소 버튼",
              },
              {
                n: 5,
                at: 112,
                title: "완성된 HWP 확인",
                desc: "변환이 끝나면 시험지 명으로 저장된 HWP 파일이 열립니다. 수식을 더블클릭해 보세요 — 수식편집기에서 바로 수정할 수 있습니다.",
                img: "step-5.webp",
                imgW: 1600,
                imgH: 1316,
                imgLabel: "변환된 HWP를 한/글에서 연 모습 — 2단 시험지에 수식과 문항 배치",
              },
            ].map((step, i) => (
              <div
                key={step.n}
                className={`grid lg:grid-cols-2 gap-8 lg:gap-14 items-center ${
                  i % 2 === 1 ? "lg:[direction:rtl]" : ""
                }`}
              >
                <div className="lg:[direction:ltr]">
                  <div className="flex items-center gap-3 mb-4">
                    <span className="w-9 h-9 rounded-lg bg-[var(--accent)] text-white flex items-center justify-center font-bold">
                      {step.n}
                    </span>
                    <div className="h-px flex-1 bg-zinc-200" />
                  </div>
                  <h3 className="text-2xl font-bold mb-3">{step.title}</h3>
                  <p className="text-zinc-600 leading-relaxed text-lg">{step.desc}</p>
                  <a
                    href="#guide-video"
                    onClick={(e) => {
                      e.preventDefault();
                      trackEvent("guide_video_jump", { step: step.n });
                      playGuideAt(step.at);
                    }}
                    className="mt-5 inline-flex items-center gap-2 rounded-lg border border-zinc-300 bg-white px-3.5 py-2 text-sm font-medium text-zinc-700 transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <iconify-icon icon="solar:play-bold" width="12" className="text-[var(--accent)]" />
                    영상에서 보기
                    <span className="tabular-nums text-zinc-500">
                      · {Math.floor(step.at / 60)}:{String(step.at % 60).padStart(2, "0")}
                    </span>
                  </a>
                </div>
                <figure className="lg:[direction:ltr] card rounded-xl overflow-hidden">
                  <img
                    src={`/guide/${step.img}`}
                    alt={step.imgLabel}
                    width={step.imgW}
                    height={step.imgH}
                    className="w-full h-auto"
                    loading="lazy"
                  />
                </figure>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── 가격 ── */}
      <section id="pricing" className="py-20 lg:py-28">
        <div className="max-w-screen-2xl mx-auto px-6 lg:px-12">
          <div className="max-w-3xl mb-14">
            <div className="text-sm font-semibold text-[var(--accent)] mb-3">가격</div>
            <h2 className="text-3xl lg:text-4xl font-bold tracking-tight mb-4">
              많이 담을수록, 더 저렴하게
            </h2>
            <p className="text-lg text-zinc-600 leading-relaxed">
              월 구독 없이 필요한 만큼만 충전하세요. 많이 살수록 크레딧당 단가가
              낮아지고, 문제 속 그림은 크레딧 차감 없이 함께 넣을 수 있습니다.
            </p>
            {/* 유효기간 연장 정책 강조 — grant_plan_credits(0009)의 실제 동작과 일치 */}
            <div className="mt-5 inline-flex items-start gap-2.5 rounded-xl border border-[var(--accent-border)] bg-white px-4 py-2.5 text-[15px] text-zinc-800">
              <iconify-icon
                icon="solar:check-circle-bold"
                width="18"
                className="shrink-0 mt-0.5"
                style={{ color: "var(--accent)" }}
              />
              <span>
                만료 전에 충전하면 <strong>남은 크레딧도 새 유효기간으로 함께 연장</strong>됩니다
                — 쓰던 크레딧이 사라지지 않아요.
              </span>
            </div>
          </div>

          <div className="grid md:grid-cols-3 gap-5">
            {PLANS.map((plan) => (
              <div
                key={plan.id}
                className="card rounded-xl p-8 relative"
                // featured 테두리는 accent 고정 대신 플랜 색을 따라감 (Pro=자주색)
                style={plan.featured ? { borderColor: plan.color } : undefined}
              >
                {plan.featured && (
                  // "가장 인기"는 판매량 근거가 필요한 최상급 표현이라 주관적
                  // 추천 표현으로 교체 (Codex 리뷰 — 판매 데이터 쌓이면 재검토)
                  <div
                    className="absolute -top-3 left-8 text-white text-xs font-semibold px-3 py-1 rounded-full"
                    style={{ backgroundColor: plan.color }}
                  >
                    추천
                  </div>
                )}
                <div className="mb-2">
                  <span
                    className="inline-block text-base font-bold px-3.5 py-1 rounded-full tracking-wide"
                    style={{ color: plan.color, backgroundColor: plan.color + "1a" }}
                  >
                    {plan.name}
                  </span>
                </div>
                {/* 크레딧(계산 단위) + 환산 눈금(규모 가늠). 2026-07-23 DM 문의로 추가 */}
                <div className="text-sm text-zinc-500 mb-1">
                  {plan.credits} 크레딧 · 유효기간 {plan.validityDays}일
                </div>
                <div
                  className="text-sm font-semibold mb-4"
                  style={{ color: plan.color }}
                >
                  ≈ {creditsAsProblems(plan.credits)}
                </div>

                {/* 절약률은 실재하는 우리 판매가(Starter 단가) 대비 비교만 표시 —
                    가상 정가 취소선·할인율은 표시광고법 리스크로 제거(LA-01) */}
                <div className="flex items-center gap-2 mb-1 min-h-[22px]">
                  {plan.savePctVsStarter && (
                    <span
                      className="text-xs font-semibold px-2 py-0.5 rounded-full"
                      style={{ color: plan.color, backgroundColor: plan.color + "1a" }}
                    >
                      Starter 대비 크레딧당 {plan.savePctVsStarter}% 절약
                    </span>
                  )}
                </div>
                <div className="flex items-baseline gap-1.5 mb-1">
                  <span className="text-4xl font-bold">
                    {plan.price.toLocaleString()}원
                  </span>
                </div>
                <div className="text-sm text-zinc-500 mb-7">
                  크레딧당 {plan.perUnit}원
                </div>

                <ul className="space-y-3 mb-8 text-[15px] text-zinc-600">
                  <li className="flex items-center gap-2.5">
                    <iconify-icon
                      icon="solar:check-circle-bold"
                      width="18"
                      className="shrink-0"
                      style={{ color: plan.color }}
                    />
                    {plan.credits} 크레딧 충전
                  </li>
                  {plan.validityDays >= PLANS[0].validityDays * 2 ? (
                    // Starter보다 2배 이상 긴 유효기간(Basic·Pro)은 박스로 별도 강조.
                    // "Starter의 N배"는 실재하는 우리 플랜끼리의 비교라 LA-01 원칙에 부합.
                    // 2배 미만이면 'Starter의 1배'가 되므로 강조하지 않는다(재검토 S-5).
                    <li
                      className="-mx-3 flex items-start gap-2.5 rounded-lg border px-3 py-2"
                      style={{
                        backgroundColor: plan.color + "14",
                        borderColor: plan.color + "4d",
                      }}
                    >
                      <iconify-icon
                        icon="solar:check-circle-bold"
                        width="18"
                        className="shrink-0 mt-0.5"
                        style={{ color: plan.color }}
                      />
                      <span>
                        <span className="font-bold text-zinc-900">
                          유효기간 {plan.validityDays}일
                        </span>
                        <span
                          className="ml-2 inline-block align-[2px] text-[11px] font-bold px-2 py-0.5 rounded-full text-white"
                          style={{ backgroundColor: plan.color }}
                        >
                          Starter의 {Math.floor(plan.validityDays / PLANS[0].validityDays)}배
                        </span>
                        <span className="block text-[13px] text-zinc-500 mt-0.5">
                          재충전 시 함께 연장
                        </span>
                      </span>
                    </li>
                  ) : (
                    <li className="flex items-center gap-2.5">
                      <iconify-icon
                        icon="solar:check-circle-bold"
                        width="18"
                        className="shrink-0"
                        style={{ color: plan.color }}
                      />
                      유효기간 {plan.validityDays}일 · 재충전 시 함께 연장
                    </li>
                  )}
                  {["문제 속 그림은 무료", "실패한 문제는 차감 안 됨"].map((t) => (
                    <li key={t} className="flex items-center gap-2.5">
                      <iconify-icon
                        icon="solar:check-circle-bold"
                        width="18"
                        className="shrink-0"
                        style={{ color: plan.color }}
                      />
                      {t}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => {
                    trackEvent("cta_click", {
                      label: "purchase",
                      location: `pricing_${plan.id}`,
                    });
                    if (PAYMENTS_ENABLED) {
                      window.location.href = `/charge?plan=${plan.id}`;
                    } else {
                      setPurchaseNotice(true);
                    }
                  }}
                  className={`block w-full text-center px-6 py-3.5 rounded-lg text-[15px] ${
                    plan.featured ? "btn-primary" : "btn-outline"
                  }`}
                  // btn-primary가 var(--accent)를 쓰므로 변수만 플랜 색으로 덮어
                  // hover 동작을 유지한 채 버튼 색을 카드와 맞춘다
                  style={
                    plan.featured
                      ? ({
                          "--accent": plan.color,
                          "--accent-hover": plan.colorHover,
                        } as React.CSSProperties)
                      : undefined
                  }
                >
                  구매하기
                </button>
              </div>
            ))}
          </div>

          {/* 크레딧 차감 기준(구조화 표) + 무료 체험 */}
          <div className="mt-10 rounded-2xl border border-zinc-200 bg-zinc-50 p-6 lg:p-8">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-5">
              <h3 className="text-base font-bold text-zinc-900">크레딧 차감 기준</h3>
              <a
                href="/auth/signup"
                onClick={() => trackEvent("cta_click", { label: "sign_up", location: "pricing_free" })}
                className="btn-outline text-center px-5 py-2.5 rounded-lg text-sm whitespace-nowrap"
              >
                가입하고 {SIGNUP_FREE_CREDITS} 크레딧 무료 체험 ({SIGNUP_FREE_VALIDITY_DAYS}일)
              </a>
            </div>
            <dl className="grid sm:grid-cols-2 gap-x-10">
              {CREDIT_RULE.map((row) => (
                <div
                  key={row.label}
                  className="flex items-center justify-between border-b border-zinc-200 py-2.5"
                >
                  <dt className="text-sm text-zinc-600">{row.label}</dt>
                  <dd
                    className={`text-sm font-semibold ${
                      row.free ? "text-emerald-600" : "text-zinc-900"
                    }`}
                  >
                    {row.value}
                  </dd>
                </div>
              ))}
              {AI_SOLUTION_RULE.launched && (
                <div className="flex items-center justify-between border-b border-zinc-200 py-2.5">
                  <dt className="text-sm text-zinc-600">
                    <span className="mr-1.5 inline-block rounded-md bg-violet-100 px-1.5 py-0.5 text-[11px] font-bold text-violet-700">
                      NEW
                    </span>
                    💡 {AI_SOLUTION_RULE.label}
                  </dt>
                  <dd className="text-sm font-semibold text-zinc-900 text-right">
                    {AI_SOLUTION_RULE.promoActive ? (
                      <>
                        <span className="mr-1.5 inline-block rounded-md bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-700">
                          {AI_SOLUTION_RULE.promoNote}
                        </span>
                        {AI_SOLUTION_RULE.promo} 크레딧
                        <span className="block text-[11px] font-normal text-zinc-400">
                          {AI_SOLUTION_RULE.promoFinePrint}
                        </span>
                      </>
                    ) : (
                      <>{AI_SOLUTION_RULE.regular} 크레딧</>
                    )}
                  </dd>
                </div>
              )}
            </dl>
            {/* 카드의 "≈ 문제 N개 분량"이 왜 '분량'인지 — 해설을 함께 담으면 달라진다 */}
            <ul className="mt-4 space-y-1.5 text-sm text-zinc-500 leading-relaxed list-disc pl-5 marker:text-zinc-300">
              <li>
                그래서 <strong className="text-zinc-700">100 크레딧이면 문제 100개</strong>를 변환할 수 있습니다.
                해설까지 담으면 해설 1개당 1크레딧이 더 들어 문제 50개 + 해설 50개가 됩니다.
              </li>
              <li>
                <strong className="text-zinc-700">문제 속 그래프·도형은 몇 개가 있든 무료</strong>입니다.
              </li>
              {AI_SOLUTION_RULE.launched && (
                <li>
                  해설 PDF가 없는 문제는 <strong className="text-zinc-700">해설 생성</strong>을 켜면
                  풀이를 만들어 함께 담습니다. 문제당{" "}
                  {AI_SOLUTION_RULE.promoActive
                    ? `${AI_SOLUTION_RULE.promo}크레딧이 추가로 들어갑니다 (출시 기념가 · 기념가가 끝나면 ${AI_SOLUTION_RULE.regular}크레딧)`
                    : `${AI_SOLUTION_RULE.regular}크레딧이 추가로 들어갑니다`}
                  .
                </li>
              )}
            </ul>
          </div>
        </div>
      </section>

      {/* ── 다운로드 (PC/모바일 분기) ── */}
      <section id="download" className="py-20 lg:py-28 bg-zinc-50 border-y border-zinc-200">
        <div className="max-w-screen-2xl mx-auto px-6 lg:px-12">
          <div className="max-w-2xl mx-auto text-center">
            <div className="text-sm font-semibold text-[var(--accent)] mb-3">다운로드</div>
            <h2 className="text-3xl lg:text-4xl font-bold tracking-tight mb-4">
              Windows PC에서 시작하세요
            </h2>

            {/* PC 전용: 다운로드 버튼 */}
            <div className="hidden md:block">
              <p className="text-lg text-zinc-600 mb-9">
                설치 후 로그인하면 무료 크레딧 {SIGNUP_FREE_CREDITS}개가 자동 지급됩니다.
              </p>
              <a
                href={DOWNLOAD_URL}
                onClick={() => {
                  // 다운로드는 그대로 진행하면서 SmartScreen 경고 대처 안내를 띄운다
                  trackEvent("app_download", { version: DOWNLOAD_LABEL });
                  setDownloadGuideOpen(true);
                }}
                className="btn-primary btn-lift inline-flex items-center gap-2.5 px-10 py-4 text-lg rounded-lg"
              >
                <iconify-icon icon="solar:download-minimalistic-linear" width="22" />
                Windows용 다운로드
                <span className="text-sm opacity-75">{DOWNLOAD_LABEL}</span>
              </a>
              <div className="mt-6 text-sm text-zinc-500 space-y-1.5">
                <p>Windows 10 / 11 · 정품 한글(한컴오피스) 필요</p>
                <p>
                  <span className="text-zinc-700 font-medium">한글 뷰어(무료)로는 변환되지 않습니다</span>{" "}
                  · 한글 2014 이상 권장
                </p>
                <p>
                  설치 시 보안 경고가 나타나면{" "}
                  <span className="text-zinc-700 font-medium">&ldquo;추가 정보&rdquo;</span> →{" "}
                  <span className="text-zinc-700 font-medium">&ldquo;실행&rdquo;</span>을 눌러주세요
                </p>
              </div>
            </div>

            {/* 모바일 전용: PC 안내 */}
            <div className="md:hidden">
              <div className="card rounded-xl p-8 text-left">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-11 h-11 rounded-lg bg-[var(--accent-soft)] flex items-center justify-center shrink-0">
                    <iconify-icon
                      icon="solar:monitor-linear"
                      width="24"
                      className="text-[var(--accent)]"
                    />
                  </div>
                  <h3 className="font-bold text-lg">Windows PC 전용 프로그램입니다</h3>
                </div>
                <p className="text-zinc-600 leading-relaxed mb-5">
                  AI MathOCR은 한글(HWP)과 연동되는 Windows 데스크톱 프로그램이라
                  모바일에서는 설치할 수 없습니다.
                </p>
                <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-4 text-sm text-zinc-700 leading-relaxed mb-5">
                  PC에서 <strong className="font-semibold text-[var(--accent)]">mathocr.ai.kr</strong>에
                  접속한 뒤 이 페이지에서 다운로드하세요.
                </div>
                <SendToPcButton
                  location="download"
                  path={isLoggedIn ? "/start" : "/"}
                  hint="카톡 '나와의 채팅'이나 메일로 주소를 보내 두면 PC에서 바로 열 수 있어요"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── FAQ ── */}
      <section id="faq" className="py-20 lg:py-28">
        {/* 홈 전용 FAQPage 구조화 데이터 (질문/답은 아래 화면과 동일한 @/lib/faqs 출처) */}
        <FaqStructuredData />
        <div className="max-w-screen-2xl mx-auto px-6 lg:px-12">
          <div className="max-w-3xl mb-12">
            <div className="text-sm font-semibold text-[var(--accent)] mb-3">FAQ</div>
            <h2 className="text-3xl lg:text-4xl font-bold tracking-tight">
              자주 묻는 질문 &amp; 업데이트 내역
            </h2>
          </div>
          {/* 좌: FAQ 목록 · 우: 업데이트 내역 패널.
              items-start 필수 — 열이 늘어나면 사이드바의 sticky가 움직일 여지가 없어진다. */}
          <div className="grid lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_360px] gap-12 lg:gap-14 xl:gap-20 items-start">
            {/* group(faqs.ts) 단위로 소제목을 붙여 유저 여정 순으로 묶어 보여준다 */}
            <div className="space-y-10">
              {Array.from(new Set(FAQS.map((f) => f.group))).map((group) => (
                <div key={group}>
                  <div className="text-sm font-semibold text-zinc-400 mb-1">{group}</div>
                  <div className="divide-y divide-zinc-200">
                    {FAQS.filter((f) => f.group === group).map((item) => (
                      <details key={item.q} className="group py-5">
                        <summary className="flex items-center justify-between cursor-pointer list-none font-semibold text-lg text-zinc-900">
                          {item.q}
                          <iconify-icon
                            icon="solar:alt-arrow-down-linear"
                            width="20"
                            className="text-zinc-400 group-open:rotate-180 transition-transform shrink-0 ml-4"
                          />
                        </summary>
                        {/* whitespace-pre-line: 답변 문자열의 \n을 줄바꿈으로 렌더 (조작법 FAQ처럼 단계식 답변용) */}
                        <p className="text-zinc-600 leading-relaxed mt-3 pr-8 whitespace-pre-line">{item.a}</p>
                        {item.linkHref && (
                          <a
                            href={item.linkHref}
                            onClick={() => trackEvent("nav_click", { label: `faq_link:${item.linkHref}` })}
                            className="inline-flex items-center gap-1 mt-3 text-sm font-semibold text-[var(--accent)] hover:underline"
                          >
                            {item.linkLabel} →
                          </a>
                        )}
                      </details>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <Changelog />
          </div>
        </div>
      </section>

      {/* ── 하단 CTA ── */}
      <section className="bg-[var(--accent)] text-white">
        <div className="max-w-screen-2xl mx-auto px-6 lg:px-12 py-16 lg:py-20 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-8">
          <div>
            <h2 className="text-3xl lg:text-4xl font-bold tracking-tight mb-3">
              오늘 시험지 작업부터 줄여보세요
            </h2>
            <p className="text-white/85 text-lg">
              회원가입하면 무료 크레딧 {SIGNUP_FREE_CREDITS}개로 바로 시작할 수 있습니다.
            </p>
          </div>
          <div className="flex gap-3 shrink-0">
            <a
              href="/auth/signup"
              onClick={() => trackEvent("cta_click", { label: "sign_up", location: "bottom" })}
              className="btn-lift bg-white text-[var(--accent)] font-semibold px-8 py-4 rounded-lg hover:bg-violet-50"
            >
              무료 회원가입
            </a>
            <a
              href="#download"
              onClick={() => trackEvent("nav_click", { label: "download_bottom" })}
              className="btn-lift border border-white/40 text-white font-medium px-8 py-4 rounded-lg hover:bg-white/10"
            >
              다운로드
            </a>
          </div>
        </div>
      </section>

      {/* ── Footer ── */}
      <footer className="border-t border-zinc-200 py-10 bg-white">
        <div className="max-w-screen-2xl mx-auto px-6 lg:px-12 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
            <div className="flex items-center gap-2">
              <img src="/mathocr-icon.png" alt="AI MathOCR" width={28} height={28} />
              <Wordmark decorative className="h-[12px] w-auto text-zinc-900" />
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-zinc-500">
              <a href="/guides" className="font-medium text-zinc-600 hover:text-zinc-900 transition-colors">
                자료실
              </a>
              <a href="/help/hwp-equation" className="hover:text-zinc-900 transition-colors">
                한글 수식 입력 방법
              </a>
              <a href="/help/latex-to-hwp" className="hover:text-zinc-900 transition-colors">
                ChatGPT 수식 변환기
              </a>
              <a href="/terms" className="hover:text-zinc-900 transition-colors">
                이용약관
              </a>
              <a
                href="/privacy"
                className="font-medium text-zinc-600 hover:text-zinc-900 transition-colors"
              >
                개인정보처리방침
              </a>
              <a
                href="mailto:aimathocr.official@gmail.com"
                className="hover:text-zinc-900 transition-colors"
              >
                문의하기
              </a>
              {/* 공식 SNS — 로고 아이콘, 새 탭으로 이동 */}
              <div className="flex items-center gap-2">
                <a
                  href={SOCIAL_LINKS.instagram}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="AI MathOCR 인스타그램 (새 탭)"
                  title="인스타그램"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-zinc-200 text-zinc-500 transition-colors hover:border-[#E1306C] hover:text-[#E1306C]"
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <rect x="3" y="3" width="18" height="18" rx="5" />
                    <circle cx="12" cy="12" r="4.2" />
                    <circle cx="17.4" cy="6.6" r="1.1" fill="currentColor" stroke="none" />
                  </svg>
                </a>
                <a
                  href={SOCIAL_LINKS.youtube}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="AI MathOCR 유튜브 (새 탭)"
                  title="유튜브"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-zinc-200 text-zinc-500 transition-colors hover:border-[#FF0000] hover:text-[#FF0000]"
                >
                  <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
                    <rect x="2" y="5" width="20" height="14" rx="4.5" fill="currentColor" />
                    <path d="M10 9.2v5.6l4.8-2.8z" fill="#fff" />
                  </svg>
                </a>
              </div>
            </div>
          </div>

          {/* 사업자 정보 (전자상거래법 제10조) — 등록 완료 후 SHOW_BUSINESS_INFO=true */}
          {SHOW_BUSINESS_INFO ? (
            <div className="border-t border-zinc-100 pt-5 text-xs text-zinc-400 leading-relaxed space-y-0.5">
              <p>
                상호: {BUSINESS_INFO.company} | 대표자: {BUSINESS_INFO.ceo} |
                개인정보 보호책임자: {BUSINESS_INFO.privacyOfficer}
              </p>
              <p>
                사업자등록번호: {BUSINESS_INFO.bizRegNo} | 통신판매업 신고번호:{" "}
                {BUSINESS_INFO.mailOrderNo}
              </p>
              <p>
                주소: {BUSINESS_INFO.address} | 전화: {BUSINESS_INFO.phone} |
                이메일: {BUSINESS_INFO.email}
              </p>
              <p className="pt-1.5">
                &copy; 2026 AI MathOCR. All rights reserved.
              </p>
            </div>
          ) : (
            <div className="border-t border-zinc-100 pt-5 text-sm text-zinc-400">
              &copy; 2026 AI MathOCR. All rights reserved.
            </div>
          )}
        </div>
      </footer>

      {/* 구매 버튼 placeholder 안내 토스트 (결제 연동 전) */}
      {purchaseNotice && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] w-[92vw] max-w-md">
          <div className="flex items-center gap-3 bg-zinc-900 text-white text-sm px-5 py-3.5 rounded-xl shadow-lg">
            <iconify-icon
              icon="solar:info-circle-bold"
              width="18"
              className="text-[var(--accent)] shrink-0"
            />
            <span className="leading-relaxed">
              결제 기능은 곧 오픈됩니다. 지금은 가입 후 {SIGNUP_FREE_CREDITS} 크레딧을
              무료로 체험할 수 있어요.
            </span>
            <button
              type="button"
              onClick={() => setPurchaseNotice(false)}
              className="ml-auto text-white/60 hover:text-white shrink-0"
              aria-label="닫기"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* ── 다운로드 보안 경고 안내 모달 (다운로드 버튼 클릭 시) ── */}
      <DownloadGuideModal
        open={downloadGuideOpen}
        onClose={() => setDownloadGuideOpen(false)}
      />
    </>
  );
}
