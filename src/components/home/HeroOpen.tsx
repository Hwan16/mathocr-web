"use client";

// 홈 첫 화면 — 웹 변환이 열려 있을 때(설계서 docs/HOME_UPLOAD_SPEC_2026-12-27.md §3-1). 첫 화면이 곧 '올리는 화면'이다.
//   · 마우스 기기(md 이상): 웹 창 틀 안에 끌어 놓는 칸 하나 + [파일 고르기]. 창 어디에 끌어 놓거나 Ctrl/⌘+V 로 붙여 넣어도 받는다.
//   · 손가락 기기·좁은 창: [시험지 사진 찍기] → [사진·PDF 고르기] → [PC 프로그램 설치 링크 받기](조용한 글자 버튼).
// 파일을 고르는 것만으로 AI 인식·변환이 불리거나 크레딧이 빠지는 일은 없다 — 홈은 파일을 읽지도 않고 메모리에 맡긴 채 /convert 로 넘어갈 뿐이다.
// 그 파일을 어떻게 이어받는지는 /convert 의 부팅이 정한다(ConvertApp.tsx, lib/web-convert/browser/handoff.ts).
// 문구는 lib/web-entry-copy.ts 의 HOME_UPLOAD_COPY — /convert 의 같은 문장(copy.ts UPLOAD)과 같다는 것을 시험이 잠근다.

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createMoveLock } from "@/components/home/move-lock";
import SendToPcButton from "@/components/SendToPcButton";
import { CameraIcon, ImageIcon, Spinner, UploadIcon } from "@/components/convert/icons";
import { usePasteKeyLabel, useFileIntake, type UploadMethod } from "@/components/convert/useFileIntake";
import { trackEvent } from "@/lib/analytics";
import { clearHandoff, putHandoff } from "@/lib/web-convert/browser/handoff";
import { HOME_UPLOAD_COPY as C, HOME_WEB_COPY, WEB_CONVERT_PATH } from "@/lib/web-entry-copy";

const ACCEPT = "image/*,application/pdf,.pdf";

function Key({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-b-2 border-zinc-300 bg-white px-1.5 py-0.5 text-xs font-medium text-zinc-700">{children}</kbd>;
}

/** accountId: 홈이 지금 아는 계정 번호(브라우저 세션, 메모리에만) — 맡긴 파일에 적어 /convert 가 다른 계정이면 버리게 한다. 모르면 null */
export default function HeroOpen({ isLoggedIn, accountId = null, downloadGuideOpen }: { isLoggedIn: boolean; accountId?: string | null; downloadGuideOpen: boolean }) {
  const router = useRouter();
  const pickRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const pasteKey = usePasteKeyLabel();
  /** 넘어가는 중 — 잠금(move-lock.ts)이 첫 번째 것만 받고 10초 뒤 버튼만 풀며, state 는 화면을 바꾼다 */
  const [moving, setMoving] = useState(false);
  const [moveLock] = useState(() => createMoveLock(setMoving));
  const prefetched = useRef(false);

  // /convert 코드를 미리 받아 둔다 — 버튼에 손을 대거나(손가락), 마우스를 올리거나 키로 닿거나, 파일을 끌어오기 시작했을 때 한 번만. 첫 화면이 뜰 때는 받지 않는다
  const prefetch = useCallback(() => {
    if (prefetched.current) return;
    prefetched.current = true;
    router.prefetch(WEB_CONVERT_PATH);
  }, [router]);

  // 뒤로 가기로 되살아난 화면(bfcache)은 '넘어가는 중' 그대로 얼어 있다 — 버튼을 풀고 맡긴 파일도 비운다(옛 시험지가 뒤늦게 이어지지 않게)
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      moveLock.release();
      clearHandoff();
    };
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("pageshow", onShow);
      moveLock.dispose();
    };
  }, [moveLock]);

  /** 파일을 실제로 받았다 — 메모리에 맡기고 /convert 로 넘어간다(홈은 파일 내용을 읽지 않는다) */
  const receive = useCallback(
    (files: File[], method: UploadMethod) => {
      if (files.length === 0 || !moveLock.lock()) return;
      putHandoff(files, method, Date.now(), accountId);
      trackEvent("cta_click", { label: "home_upload", location: "hero", method });
      router.push(WEB_CONVERT_PATH);
    },
    [accountId, moveLock, router],
  );

  // 창 전체 끌어 놓기·붙여 넣기 — 다운로드 안내 창이 떠 있으면 듣지 않고, 넘어가는 중에는 브라우저가 파일을 열어 버리지 않게 삼키기만 한다.
  // 입력칸·채팅창에 붙여 넣는 것은 건드리지 않는다(skipEditable)
  const { dragging } = useFileIntake({
    onFiles: receive,
    enabled: !downloadGuideOpen,
    busy: moving,
    skipEditable: true,
    onDragStart: prefetch,
  });

  const picked = (method: UploadMethod) => (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ""; // 같은 파일을 다시 골라도 반응하게
    receive(files, method);
  };

  return (
    <section className="border-b border-zinc-200 bg-gradient-to-b from-[var(--accent-soft)] to-white">
      <div className="max-w-screen-2xl mx-auto px-6 lg:px-12 pt-9 pb-10 lg:pt-12 lg:pb-16">
        {/* 세 덩어리: A(제목·보라 한 줄·본문) · B(올리기) · C(프로그램 다운로드). 좁은 폭에서는 A → B → C 순으로 쌓여
            '업로드 창이 다운로드 버튼보다 위'가 되고, lg 이상에서는 A·C 가 왼쪽, B 가 오른쪽 두 칸을 차지한다 */}
        <div className="grid items-center gap-6 lg:grid-cols-[5fr_7fr] lg:gap-x-14 lg:gap-y-0">
          {/* 손가락 기기의 넓은 화면(가로 태블릿)에서는 C 가 없으니 A 가 두 칸을 차지해 오른쪽 버튼들과 가운데를 맞춘다 */}
          <div className="lg:col-start-1 lg:row-start-1 pointer-coarse:lg:row-span-2 pointer-fine:lg:self-end">
            {/* 1024~1279px 은 왼쪽 칸이 좁아 제목이 네 줄로 깨지지 않게 한 단계 작게 */}
            <h1 className="mb-3 text-[32px] font-bold leading-[1.22] tracking-tight lg:mb-5 lg:text-[2.5rem] lg:leading-[1.2] xl:text-[3.2rem] xl:leading-[1.18]">
              수학문제 OCR,
              <br />
              PDF와 이미지를
              <br />
              편집 가능한 <span className="text-[var(--accent)]">HWP</span>로
            </h1>
            <p className="text-xl font-semibold tracking-tight text-[var(--accent)] lg:text-2xl">{C.tagline}</p>
            {/* 본문은 마우스 기기의 넓은 화면에서만 — 손가락 기기에서는 올리기 버튼이 먼저 보이게 접는다 */}
            <p className="mt-5 hidden break-keep text-base leading-relaxed text-zinc-600 pointer-fine:lg:block xl:text-lg">
              {C.bodyBefore}
              <strong className="font-semibold text-zinc-900">{C.bodyStrong}</strong>
              {C.bodyAfter}
              <br />
              {C.bodySecond}
            </p>
          </div>

          <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            {/* 마우스 기기 — 웹 창 틀 안에 끌어 놓는 칸 하나(전/후 그림은 두지 않는다: 올리는 칸이 주인공) */}
            <div
              className={`hidden overflow-hidden rounded-xl border bg-white shadow-[0_24px_64px_-16px_rgba(24,24,27,0.18)] pointer-fine:md:block ${
                dragging ? "border-[var(--accent)]" : "border-zinc-300"
              }`}
            >
              <div className="flex h-10 items-center border-b border-zinc-200 bg-zinc-100 px-4">
                <span className="mx-auto flex h-6 w-[260px] max-w-full items-center justify-center gap-1.5 rounded-md border border-zinc-200 bg-white text-xs text-zinc-600">
                  <img src="/mathocr-icon.png" alt="" width={13} height={13} />
                  {C.address}
                </span>
              </div>
              <div className="p-5">
                <div
                  className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors ${
                    dragging ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[#c4b5fd] bg-[var(--accent-soft)]/60"
                  }`}
                >
                  <span className="flex h-14 w-14 items-center justify-center rounded-full border border-[var(--accent-border)] bg-white text-[var(--accent)]">
                    <UploadIcon size={24} />
                  </span>
                  <p className="mt-5 text-[20px] font-semibold leading-7 text-zinc-900">{dragging ? C.dropActive : C.dropHere}</p>
                  <p className="mt-1.5 text-sm text-zinc-600">
                    {C.pasteBefore} <Key>{pasteKey}</Key> + <Key>V</Key> {C.pasteAfter}
                  </p>
                  <button
                    type="button"
                    disabled={moving}
                    onClick={() => pickRef.current?.click()}
                    onPointerEnter={prefetch}
                    onFocus={prefetch}
                    className="btn-primary btn-lift mt-6 inline-flex h-14 items-center justify-center rounded-lg px-10 text-[17px] disabled:cursor-not-allowed disabled:bg-zinc-200! disabled:text-zinc-600!"
                  >
                    {C.pick}
                  </button>
                </div>
              </div>
            </div>

            {/* 손가락 기기·좁은 창 — 창 틀 없이 버튼 둘 */}
            <div className="pointer-fine:md:hidden">
              <button
                type="button"
                disabled={moving}
                onClick={() => cameraRef.current?.click()}
                onPointerDown={prefetch}
                onFocus={prefetch}
                className="btn-primary inline-flex h-14 w-full items-center justify-center gap-2 rounded-lg text-[17px] disabled:cursor-not-allowed disabled:bg-zinc-200! disabled:text-zinc-600!"
              >
                <CameraIcon size={20} />
                {C.camera}
              </button>
              <button
                type="button"
                disabled={moving}
                onClick={() => pickRef.current?.click()}
                onPointerDown={prefetch}
                onFocus={prefetch}
                className="btn-outline mt-2.5 inline-flex h-14 w-full items-center justify-center gap-2 rounded-lg text-base disabled:cursor-not-allowed disabled:border-zinc-200! disabled:text-zinc-400!"
              >
                <ImageIcon size={20} />
                {C.pickMobile}
              </button>
            </div>

            <input ref={pickRef} type="file" accept={ACCEPT} multiple className="hidden" onChange={picked("pick")} />
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={picked("camera")} />

            {/* 파일을 받은 뒤에만 — 버튼을 누른 순간이 아니다 */}
            <div aria-live="polite">
              {moving && (
                <p className="mt-3.5 flex items-center justify-center gap-2 text-sm text-zinc-700">
                  <Spinner />
                  {C.loading}
                </p>
              )}
            </div>

            <p className="mt-3.5 text-center text-sm leading-relaxed text-zinc-600">
              {C.everywhere}
              {!isLoggedIn && (
                <>
                  {" · "}
                  <b className="whitespace-nowrap font-semibold text-[var(--accent-hover)]">{C.free}</b>
                </>
              )}
            </p>

            {/* 휴대폰은 설치할 수 없다 — 올리기 버튼보다 한 걸음 물러난 글자 버튼으로 'PC 로 설치 링크 보내 두기'(M1, docs/MOBILE_TO_PC_PLAN_2026-10-28.md) */}
            <SendToPcButton
              location="hero"
              path={isLoggedIn ? "/start" : "/"}
              label={HOME_WEB_COPY.sendToPc}
              icon="solar:monitor-linear"
              buttonClassName="h-11 text-[15px]"
              className="mt-2 pointer-fine:md:hidden"
              quiet
            />
          </div>

          {/* 마우스 기기 — 조용한 프로그램 안내. 좁은 폭에서는 올리기 창 아래로 내려간다(DOM 순서) */}
          <div className="hidden pointer-fine:md:block text-center lg:col-start-1 lg:row-start-2 lg:self-start lg:text-left">
            <a
              href="#download"
              onClick={() => trackEvent("nav_click", { label: isLoggedIn ? "download_hero" : "download_hero_secondary" })}
              className="btn-outline inline-flex h-12 items-center gap-2 rounded-lg px-5 text-[15px] lg:mt-7"
            >
              <iconify-icon icon="solar:download-minimalistic-linear" width="18" />
              {HOME_WEB_COPY.download}
            </a>
            <p className="mt-2.5 text-[13px] text-zinc-500">{C.downloadNote}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
