import type { Metadata } from "next";
import Wordmark from "@/components/Wordmark";
import TrackedLink from "@/components/TrackedLink";
import ProgramGuide from "@/components/home/ProgramGuide";
import { SIGNUP_FREE_CREDITS } from "@/lib/plans";

// Windows 프로그램 사용법 — 홈의 #guide 가 웹 변환 사용법으로 바뀐 뒤에도(웹 변환이 열려 있을 때) 설치 프로그램 사용법 영상·캡처를 볼 수 있는 자리.
// 웹 변환 스위치와 무관하게 늘 열려 있다. 앱 [도움말] 버튼(/help/usage)도 여기로 온다.
// 영상·단계 캡처는 홈(웹 변환이 닫혀 있을 때)과 같은 컴포넌트(ProgramGuide)를 쓴다 — 제목이 h1 이고, 제목 위 작은 글이 'Windows 프로그램 사용법'이다.
// 영상 VideoObject 구조화 데이터는 ProgramGuide 안에 있어 이 페이지에서 한 번만 나온다(2026-12-27, docs/HOME_UPLOAD_SPEC_2026-12-27.md §3-5).

const HREF = "/help/program-guide";
const TITLE = "Windows 프로그램 사용법";
const DESCRIPTION =
  "AI MathOCR Windows 프로그램을 설치해 시험지 PDF·사진을 한글(HWP) 문서로 바꾸는 순서를 영상과 실제 화면으로 안내합니다. 설치부터 자동 인식, 변환, 완성된 문서 확인까지 2분이면 충분합니다.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: HREF },
  openGraph: {
    type: "website",
    locale: "ko_KR",
    url: HREF,
    title: `${TITLE} | AI MathOCR`,
    description: DESCRIPTION,
  },
};

export default function ProgramGuidePage() {
  return (
    <div className="min-h-screen bg-white">
      <header className="bg-white border-b border-zinc-200">
        <div className="max-w-screen-2xl mx-auto px-4 md:px-6 lg:px-12 h-14 flex items-center gap-4">
          <a href="/" className="flex items-center gap-2 shrink-0">
            <img src="/mathocr-icon.png" alt="AI MathOCR" width={28} height={28} />
            <Wordmark decorative className="h-[12px] w-auto text-zinc-900" />
          </a>
          <a
            href="/#download"
            className="ml-auto text-sm text-zinc-600 hover:text-zinc-900 transition-colors whitespace-nowrap"
          >
            프로그램 다운로드
          </a>
          <TrackedLink
            href="/auth/signup"
            label="sign_up_free_15"
            location="program_guide_header"
            className="btn-primary text-[13px] px-3.5 py-2 rounded-lg whitespace-nowrap"
          >
            {SIGNUP_FREE_CREDITS}문제 무료
          </TrackedLink>
        </div>
      </header>

      <main>
        <ProgramGuide heading="h1" label={TITLE} />
      </main>

      <footer className="border-t border-zinc-200 py-8 bg-white">
        <div className="max-w-screen-2xl mx-auto px-6 lg:px-12 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-zinc-500">
          <a href="/" className="hover:text-zinc-900 transition-colors">
            ← 홈으로
          </a>
          <a href="/guides" className="hover:text-zinc-900 transition-colors">
            자료실
          </a>
          <a href="/terms" className="hover:text-zinc-900 transition-colors">
            이용약관
          </a>
          <a href="/privacy" className="hover:text-zinc-900 transition-colors">
            개인정보처리방침
          </a>
        </div>
      </footer>
    </div>
  );
}
