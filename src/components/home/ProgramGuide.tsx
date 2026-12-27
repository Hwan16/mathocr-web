"use client";

// Windows 프로그램 사용법(캡쳐 + 영상 구조) — 예전 홈의 #guide 구역을 그대로 떼어 낸 것이다.
// 웹 변환이 닫혀 있으면 홈에 그대로 두고(제목은 h2), 열려 있으면 홈에서는 웹 사용법(WebGuide)으로 바뀌고 이 구역은 /help/program-guide 에서 보인다(제목은 h1).
// 제목 태그와 그 위의 작은 글(label — 전용 페이지는 무엇의 사용법인지 적는다)만 다르고 클래스는 같다. 홈은 기본값을 써서
// 닫힘 홈의 HTML 이 바뀌지 않는다는 것을 home-entry.test.ts 가 옛 홈 전체 HTML 과 대조해 잠근다.

import { useRef } from "react";
import { trackEvent } from "@/lib/analytics";
import { SIGNUP_FREE_CREDITS } from "@/lib/plans";
import { UsageVideoStructuredData } from "@/app/structured-data";

// 스텝 1~5 — 1~4는 실제 앱 창 캡처(영상용 재구성 화면 금지). 다시 만들 때: 부모 저장소 tools/guide_steps/compose_step_images.py
// at = 위 영상에서 그 단계가 시작하는 초. 영상을 바꾸면 같이 고친다(원본 타임라인: 261009_usage_guide_ai/timeline.js의 L·CH)
const STEPS = [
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
];

export default function ProgramGuide({ heading, label = "사용법" }: { heading: "h1" | "h2"; label?: string }) {
  const guideVideoRef = useRef<HTMLVideoElement>(null);
  const Heading = heading;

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

  return (
    <section id="guide" className="py-20 lg:py-28 bg-zinc-50 border-y border-zinc-200">
      <div className="max-w-screen-2xl mx-auto px-6 lg:px-12">
        <div className="max-w-3xl mb-14">
          <div className="text-sm font-semibold text-[var(--accent)] mb-3">{label}</div>
          <Heading className="text-3xl lg:text-4xl font-bold tracking-tight mb-4">
            처음 쓰는 분도 2분이면 충분합니다
          </Heading>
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

        <div className="space-y-16 lg:space-y-20">
          {STEPS.map((step, i) => (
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
  );
}
