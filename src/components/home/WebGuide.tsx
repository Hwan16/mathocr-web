"use client";

// 홈 #guide — 웹 사용법(웹 변환이 열려 있을 때만, 첫 화면·4가지 장점 띠 바로 아래. 설계서 §3-2).
// 큰 화면 그림과 짧은 글을 좌우로 번갈아 놓는다(옛 #guide 와 같은 방식 — 사용자가 작은 그림을 싫어한다). 그림은 실사이트에서 실제 시험지를 변환하며 녹화한 화면이다(2026-12-28).
// 영상(WEB_GUIDE_VIDEO)은 누르기 전에는 내려받지 않는다(preload="none" — 첫 화면 그림만). null 이면 영상 틀 자체를 그리지 않는다(빈 상자·'준비 중' 금지).
// 옛 #guide(Windows 프로그램 사용법)는 /help/program-guide 로 갔고, 이미 보낸 메일의 /#guide 링크로 온 사람을 위해 맨 아래에 조용한 링크를 둔다.

import { usePasteKeyLabel } from "@/components/convert/useFileIntake";
import { WebGuideVideoStructuredData } from "@/app/structured-data";
import { trackEvent } from "@/lib/analytics";
import { WEB_GUIDE_IMAGES, WEB_GUIDE_NARROW_MEDIA, WEB_GUIDE_VIDEO } from "@/lib/web-guide";
import { PROGRAM_GUIDE_PATH, WEB_GUIDE_COPY as G } from "@/lib/web-entry-copy";

export default function WebGuide() {
  const pasteKey = usePasteKeyLabel();
  const video = WEB_GUIDE_VIDEO;

  return (
    <section id="guide" className="py-20 lg:py-28 bg-zinc-50 border-b border-zinc-200">
      <div className="max-w-screen-2xl mx-auto px-6 lg:px-12">
        <div className="max-w-3xl mb-14">
          <div className="text-sm font-semibold text-[var(--accent)] mb-3">사용법</div>
          <h2 className="text-3xl lg:text-4xl font-bold tracking-tight mb-4">{G.title}</h2>
          <p className="text-lg text-zinc-600 leading-relaxed">{G.desc}</p>
        </div>

        {video && (
          <>
            <WebGuideVideoStructuredData video={video} />
            <figure className="card rounded-xl overflow-hidden max-w-4xl mx-auto mb-20">
              <video
                className="w-full aspect-video bg-zinc-100"
                src={video.src}
                poster={video.poster}
                aria-label={video.name}
                controls
                playsInline
                preload="none"
              >
                브라우저가 동영상 재생을 지원하지 않습니다.
              </video>
            </figure>
          </>
        )}

        <div className="space-y-16 lg:space-y-20">
          {G.steps.map((step, i) => {
            const image = WEB_GUIDE_IMAGES[i];
            return (
              <div
                key={step.title}
                // 글은 짧고 화면 그림이 주인공이라 그림 칸을 더 넓게(rtl 로 좌우를 바꿔도 첫 칸=글 5, 둘째 칸=그림 7)
                className={`grid lg:grid-cols-[5fr_7fr] gap-8 lg:gap-14 items-center ${i % 2 === 1 ? "lg:[direction:rtl]" : ""}`}
              >
                <div className="lg:[direction:ltr]">
                  <div className="flex items-center gap-3 mb-4">
                    <span className="w-9 h-9 rounded-lg bg-[var(--accent)] text-white flex items-center justify-center font-bold">{i + 1}</span>
                    <div className="h-px flex-1 bg-zinc-200" />
                  </div>
                  <h3 className="text-2xl font-bold mb-3">{step.title}</h3>
                  <p className="text-zinc-600 leading-relaxed text-lg">
                    {step.text}
                    {/* 붙여넣기 단축키는 마우스가 있는 기기에만(올리기 창 UploadDrop 과 같은 pointer-fine 기준). CSS 로 숨겨 서버가 그린 첫 화면부터 맞다 */}
                    {"keyBefore" in step && (
                      <span className="hidden pointer-fine:inline">
                        {" "}
                        {step.keyBefore}
                        {pasteKey}
                        {step.keyAfter}
                      </span>
                    )}
                  </p>
                </div>
                {/* 휴대폰에서는 휴대폰 그림을 최대 390px 로 가운데에. 폭을 함께 정해 그림이 뜨기 전에도 칸이 접히지 않는다 */}
                <figure className="lg:[direction:ltr] card rounded-xl overflow-hidden max-md:mx-auto max-md:w-full max-md:max-w-[390px]">
                  <picture>
                    <source media={WEB_GUIDE_NARROW_MEDIA} srcSet={image.narrow.src} width={image.narrow.width} height={image.narrow.height} />
                    <img src={image.src} alt={image.alt} width={image.width} height={image.height} className="w-full h-auto" loading="lazy" />
                  </picture>
                </figure>
              </div>
            );
          })}
        </div>

        <p className="mt-14 text-center text-sm text-zinc-500">
          <a
            href={PROGRAM_GUIDE_PATH}
            onClick={() => trackEvent("nav_click", { label: "program_guide_link" })}
            className="font-medium text-zinc-600 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900"
          >
            {G.programLink}
          </a>
        </p>
      </div>
    </section>
  );
}
