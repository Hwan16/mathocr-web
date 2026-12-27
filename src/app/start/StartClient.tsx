"use client";

// 시작 안내(/start) — 이메일 인증을 마친 사람이 첫 로그인 직후 도착하는 페이지.
// 배경(2026-07-23 점검): 가입 38명 중 17명(44.7%)이 변환 0건. 릴스·인스타 유입은
// 전원 휴대폰인데, 인증을 마쳐도 "Windows PC에서 프로그램을 받으라"는 안내를
// 받을 통로가 없었다(안내 메일은 마케팅 동의자 한정 → 동의율 5%).
// 이 페이지는 기기를 감지해 PC에는 다운로드 버튼을, 휴대폰에는 "PC에서 여는
// 방법"을 먼저 보여준다. 로그인 여부와 무관하게 공개 페이지다.
// 2026-12-03 휴대폰 안내를 '카카오톡으로 나에게 보내기'(나와의 채팅 → PC 카카오톡에서 열기)
// 중심으로 바꿨다 — 이메일로 링크 받기 대신 카톡(사용자 결정, CHECKLIST A1-2). 카톡이 없는
// 사람을 위해 주소 복사를 아래에 남긴다. 설치 단계 카드 끝에 채팅 상담 연결을 붙였다.
// 2026-12-11 웹 체험판: 서버(page.tsx)가 webOpen 을 주면, 기기에 맞는 첫 카드의 첫 행동이
// '웹에서 변환'이 되고 설치 다운로드 버튼은 둘째(테두리) 모양이 된다. webOpen=false 면 예전 화면 그대로.

import { useEffect, useState } from "react";
import { trackEvent } from "@/lib/analytics";
import { DOWNLOAD_URL, DOWNLOAD_LABEL } from "@/lib/download";
import { shareLink } from "@/lib/kakao-share";
import { START_WEB_COPY, WEB_CONVERT_PATH } from "@/lib/web-entry-copy";
import DownloadGuideModal from "@/components/DownloadGuideModal";
import KakaoIcon from "@/components/KakaoIcon";
import Wordmark from "@/components/Wordmark";

const START_URL = "https://mathocr.ai.kr/start";
// 카톡 카드 링크 — 나에게 보낸 링크를 PC에서 연 비율을 GA4 에서 utm 으로 센다
const KAKAO_START_URL =
  "https://mathocr.ai.kr/start?utm_source=kakao_self&utm_medium=share&utm_campaign=start_mobile";
const SUPPORT_EMAIL = "aimathocr.official@gmail.com";

const ChatIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z" />
  </svg>
);

// 채널톡(전역 ChannelTalk 컴포넌트가 부팅)의 메신저를 연다. 키가 없거나 스크립트가 막혀
// 채널톡이 없으면 문의 메일로 대신한다.
function openChat() {
  trackEvent("start_chat_open");
  const w = window as Window & { ChannelIO?: (...args: unknown[]) => void };
  if (typeof w.ChannelIO === "function") {
    w.ChannelIO("showMessenger");
    return;
  }
  window.location.href = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("설치 문의")}`;
}

/** 웹 변환 화면으로 가는 첫 행동 버튼 — 켜져 있을 때 첫 카드에만 놓는다(로그인 여부는 /convert 가 처리). */
function WebConvertButton({ device, label }: { device: "pc" | "mobile"; label: string }) {
  return (
    <a
      href={WEB_CONVERT_PATH}
      onClick={() => trackEvent("cta_click", { label: "web_convert", location: "start", device })}
      className="btn-primary flex w-full sm:inline-flex sm:w-auto items-center justify-center rounded-lg px-6 py-3 text-sm"
    >
      {label}
    </a>
  );
}

function PcCard({
  first,
  webOpen,
  onDownload,
}: {
  first: boolean;
  webOpen: boolean;
  onDownload: () => void;
}) {
  return (
    <div
      className={`card rounded-2xl p-7 shadow-sm ${
        first ? "border-2 border-[var(--accent)]/30" : ""
      }`}
    >
      <div className="text-2xl mb-2" aria-hidden>
        💻
      </div>
      <h2 className="text-lg font-bold text-zinc-900 mb-2">
        지금 PC로 보고 계시다면
      </h2>
      {webOpen && first && (
        <div className="mt-4 mb-6 border-b border-zinc-100 pb-6">
          <WebConvertButton device="pc" label={START_WEB_COPY.pcButton} />
          <p className="mt-2 text-sm text-zinc-600 leading-relaxed break-keep">
            {START_WEB_COPY.pcDescription}
          </p>
        </div>
      )}
      <p className="text-sm text-zinc-600 leading-relaxed mb-5">
        아래 버튼으로 설치 파일을 받고, 설치 후 앱에서{" "}
        <strong className="text-zinc-900">가입한 이메일로 로그인</strong>하면
        바로 변환할 수 있어요.
      </p>
      <a
        href={DOWNLOAD_URL}
        onClick={onDownload}
        // 웹 버튼이 있으면 한 화면의 주 버튼은 그쪽 하나 — 다운로드는 테두리 버튼으로
        className={`${webOpen ? "btn-outline" : "btn-primary"} inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 px-6 py-3 rounded-lg text-sm font-semibold`}
      >
        {/* 좁은 휴대폰 폭에서 글자가 2×2로 쪼개지지 않게 — 넘치면 버전만 다음 줄로 */}
        <span className="whitespace-nowrap">Windows용 다운로드</span>
        <span className="whitespace-nowrap opacity-75 font-normal">{DOWNLOAD_LABEL}</span>
      </a>
      <div className="mt-4 text-xs text-zinc-500 space-y-1">
        <p>Windows 10 / 11 · 정품 한글(한컴오피스) 필요 · 한글 2014 이상 권장</p>
        <p>한글 뷰어(무료)로는 변환되지 않습니다</p>
      </div>
    </div>
  );
}

async function copyStartUrl(): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(START_URL);
    return true;
  } catch {
    // 클립보드 권한이 없으면 주소 칸(select-all)을 길게 눌러 직접 복사한다
    return false;
  }
}

function MobileCard({ first, webOpen }: { first: boolean; webOpen: boolean }) {
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [notice, setNotice] = useState("");

  async function copyLink() {
    if (!(await copyStartUrl())) return;
    setCopied(true);
    trackEvent("start_copy_link");
    setTimeout(() => setCopied(false), 2000);
  }

  async function sendToKakao() {
    if (sharing) return;
    setSharing(true);
    setNotice("");
    const ok = await shareLink({
      url: KAKAO_START_URL,
      title: "AI MathOCR 설치 안내",
      description: "PC에서 열면 Windows 프로그램을 바로 받을 수 있어요",
      buttonTitle: "설치 안내 열기",
    });
    trackEvent("start_kakao_share", { result: ok ? "opened" : "fallback" });
    if (!ok) {
      setNotice(
        (await copyStartUrl())
          ? "카카오톡을 열 수 없어 주소를 복사했어요. PC에서 열어 주세요."
          : "카카오톡을 열 수 없어요. 아래 주소를 PC에서 열어 주세요."
      );
    }
    setSharing(false);
  }

  return (
    <div
      className={`card rounded-2xl p-7 shadow-sm ${
        first ? "border-2 border-[var(--accent)]/30" : ""
      }`}
    >
      <div className="text-2xl mb-2" aria-hidden>
        📱
      </div>
      <h2 className="text-lg font-bold text-zinc-900 mb-2">
        휴대폰으로 보고 계시다면
      </h2>
      {webOpen && first && (
        <div className="mt-4 mb-6 border-b border-zinc-100 pb-6">
          <WebConvertButton device="mobile" label={START_WEB_COPY.mobileButton} />
        </div>
      )}
      <p className="text-sm text-zinc-600 leading-relaxed mb-5">
        {/* 웹이 켜지면 'Windows에서 실행' 안내는 머리 문장이 대신한다 */}
        {!webOpen && (
          <>
            이 프로그램은 <strong className="text-zinc-900">Windows PC에서 실행</strong>
            돼요.{" "}
          </>
        )}
        설치 안내를 카카오톡으로 나에게 보내 두면, PC&nbsp;카카오톡에서
        열어 바로 받을 수 있어요.
      </p>
      <button
        type="button"
        onClick={sendToKakao}
        disabled={sharing}
        // 휴대폰에선 화면 폭 전체(첫 행동), 태블릿·PC에선 이 카드가 둘째라 글자 폭만 —
        // PC 다운로드 버튼보다 눈에 띄지 않게
        className="kakao-btn w-full sm:w-auto rounded-lg px-5 py-3 text-sm inline-flex items-center justify-center gap-2 disabled:opacity-70"
      >
        <KakaoIcon />
        카카오톡으로 나에게 보내기
      </button>
      <p className="mt-2 text-center sm:text-left text-xs text-zinc-500">
        카카오톡이 열리면 &lsquo;나와의 채팅&rsquo;을 골라 주세요
      </p>
      <p
        role="status"
        className={notice ? "mt-3 rounded-lg bg-zinc-100 px-3 py-2 text-xs text-zinc-700" : "sr-only"}
      >
        {notice}
      </p>

      <div className="mt-5 border-t border-zinc-100 pt-5">
        <p className="mb-2 text-xs text-zinc-500">
          카카오톡이 없다면 이 주소를 PC에서 열어 주세요
        </p>
        <div className="flex items-stretch gap-2">
          <div className="flex-1 min-w-0 rounded-lg border border-zinc-300 bg-zinc-50 px-4 py-2.5 text-sm font-mono text-zinc-800 select-all overflow-x-auto whitespace-nowrap">
            mathocr.ai.kr/start
          </div>
          <button
            type="button"
            onClick={copyLink}
            className="btn-outline shrink-0 px-4 rounded-lg text-sm"
          >
            {copied ? "복사됨" : "복사"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function StartClient({ webOpen }: { webOpen: boolean }) {
  // null = 아직 감지 전(SSR 포함) → PC 우선 순서로 렌더. 감지 후 순서만 바뀐다.
  const [device, setDevice] = useState<"pc" | "mobile" | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    setDevice(mobile ? "mobile" : "pc");
    trackEvent("start_view", { device: mobile ? "mobile" : "pc" });
  }, []);

  function handleDownload() {
    trackEvent("app_download", { version: DOWNLOAD_LABEL, source: "start" });
    // 코드서명 미적용 상태라 브라우저 보안 경고가 뜬다 — 유지 절차 안내 모달
    setGuideOpen(true);
  }

  const mobileFirst = device === "mobile";

  return (
    <div className="min-h-screen bg-zinc-50">
      <nav className="border-b border-zinc-200 bg-white">
        <div className="max-w-3xl mx-auto px-6 h-16 flex items-center justify-between">
          <a href="/" className="flex items-center gap-2">
            <img src="/mathocr-icon.png" alt="" width={28} height={28} />
            <Wordmark className="h-[12px] w-auto text-zinc-900" />
          </a>
          <a
            href="/dashboard"
            className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
          >
            마이페이지
          </a>
        </div>
      </nav>

      <main className="max-w-3xl mx-auto px-6 py-12">
        <div className="text-center mb-10">
          <div className="text-4xl mb-4" aria-hidden>
            🎉
          </div>
          <h1 className="text-2xl md:text-3xl font-bold text-zinc-900 mb-3">
            {webOpen ? START_WEB_COPY.title : "가입 완료! 이제 프로그램만 설치하면 돼요"}
          </h1>
          <p className="text-sm md:text-base text-zinc-600 leading-relaxed">
            이메일 인증을 마치고 로그인하면 크레딧이 지급돼요 —{" "}
            <a
              href="/dashboard"
              className="text-[var(--accent)] font-medium hover:underline"
            >
              마이페이지에서 확인
            </a>
            <br />
            {webOpen ? (
              <span className="break-keep">{START_WEB_COPY.headNotice}</span>
            ) : (
              "시험지 변환은 Windows PC 프로그램에서 진행됩니다."
            )}
          </p>
        </div>

        <div className="space-y-4">
          {mobileFirst ? (
            <>
              <MobileCard first webOpen={webOpen} />
              <PcCard first={false} webOpen={webOpen} onDownload={handleDownload} />
            </>
          ) : (
            <>
              <PcCard first webOpen={webOpen} onDownload={handleDownload} />
              <MobileCard first={false} webOpen={webOpen} />
            </>
          )}
        </div>

        {/* 설치 3단계 미니 가이드 */}
        <div className="mt-8 card rounded-2xl p-7 shadow-sm">
          <h2 className="text-base font-bold text-zinc-900 mb-4">
            설치는 3단계면 끝나요
          </h2>
          <ol className="space-y-3 text-sm text-zinc-600 leading-relaxed">
            <li className="flex gap-3">
              <span className="shrink-0 w-6 h-6 rounded-full bg-[var(--accent)]/10 text-[var(--accent)] text-xs font-bold flex items-center justify-center">
                1
              </span>
              <span>설치 파일을 다운로드해 실행합니다.</span>
            </li>
            <li className="flex gap-3">
              <span className="shrink-0 w-6 h-6 rounded-full bg-[var(--accent)]/10 text-[var(--accent)] text-xs font-bold flex items-center justify-center">
                2
              </span>
              <span>
                브라우저에 보안 경고가 뜨면{" "}
                <strong className="text-zinc-900">[유지] → [그래도 계속]</strong>
                을 누르면 됩니다. (아직 서명 등록 전이라 뜨는 정상 안내예요)
              </span>
            </li>
            <li className="flex gap-3">
              <span className="shrink-0 w-6 h-6 rounded-full bg-[var(--accent)]/10 text-[var(--accent)] text-xs font-bold flex items-center justify-center">
                3
              </span>
              <span>
                앱을 열고 <strong className="text-zinc-900">가입한 이메일로 로그인</strong>
                하면 바로 변환을 시작할 수 있어요.
              </span>
            </li>
          </ol>
          <div className="mt-6 flex flex-col gap-3 border-t border-zinc-100 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-zinc-600">설치하다 막히면 채팅으로 물어보세요.</p>
            <button
              type="button"
              onClick={openChat}
              className="btn-outline shrink-0 inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2.5 text-sm"
            >
              <ChatIcon />
              채팅으로 물어보기
            </button>
          </div>
        </div>

        <p className="mt-8 text-center text-xs text-zinc-400">
          막히는 부분이 있으면{" "}
          <a href="/help/usage" className="underline hover:text-zinc-600">
            사용법 안내
          </a>
          나{" "}
          <a href="/#faq" className="underline hover:text-zinc-600">
            자주 묻는 질문
          </a>
          을 확인해주세요.
        </p>
      </main>

      <DownloadGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
}
