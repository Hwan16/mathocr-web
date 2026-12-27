"use client";

// 올리기 — PC 는 끌어 놓기·파일 고르기·Ctrl+V, 휴대폰은 [사진 찍기]·[사진·PDF 고르기](설계서 §5-6).
// 손가락 태블릿은 폭이 넓어도 끌어 놓기가 어려워 휴대폰과 같은 버튼을 쓴다.
// 이 화면이 떠 있는 동안에는 창 어디에 파일을 놓아도 받고, 브라우저가 파일을 열어 버리지 않게 막는다(창 이벤트는 useFileIntake 공용 훅).

import { useRef, type ChangeEvent, type ReactNode } from "react";
import { FILE_ERROR, HANDOFF, PREVIEW, RESUME, UPLOAD, type FileProblemCode } from "@/lib/web-convert/copy";
import FreeOffer, { type UploadOffer } from "./FreeOffer";
import { AlertIcon, CameraIcon, FileIcon, FolderIcon, ImageIcon, Spinner, UploadIcon } from "./icons";
import { button, page, surface, text } from "./ui";
import { useFileIntake, usePasteKeyLabel, type UploadMethod } from "./useFileIntake";

export type { UploadMethod };

const ACCEPT = "image/*,application/pdf,.pdf";

export default function UploadDrop({
  onFiles,
  busy,
  error,
  resume,
  past,
  incoming,
  expiredNote,
  waitNote,
  offer,
  loadProgress,
}: {
  onFiles: (files: File[], method: UploadMethod) => void;
  busy: boolean;
  /** 쪽이 많은 PDF 를 읽는 동안의 진행(읽은 쪽 수 / 전체) — 없으면 '읽고 있어요'만 */
  loadProgress?: { done: number; total: number } | null;
  error: FileProblemCode | null;
  resume?: ReactNode;
  /** 지난 변환 결과 카드 — 올리기 버튼은 그대로 주 버튼 */
  past?: ReactNode;
  /** 홈에서 온 파일이 [새 시험지 열기]를 기다리는 한 장(§4-3) — 이 카드가 있으면 올리기 버튼은 조용하게 */
  incoming?: ReactNode;
  /** 홈에서 맡긴 파일이 2분 지나 사라졌을 때의 한 줄(§4-5) */
  expiredNote?: boolean;
  /** 다른 탭에서 변환이 도는 중이라 올린 파일을 열지 않았을 때의 한 줄(§4-2b) */
  waitNote?: boolean;
  /** 맨 위 안내 카드 — 가입 유도 / 무료 남은 양 / 결제 회원 크레딧(offer.ts 가 정한다) */
  offer: UploadOffer;
}) {
  const pickRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const { dragging } = useFileIntake({ onFiles, busy });
  const pasteKey = usePasteKeyLabel();

  const picked = (method: UploadMethod) => (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = ""; // 같은 파일을 다시 골라도 반응하게
    if (files.length > 0) onFiles(files, method);
  };

  // 웹 무료를 다 쓴 회원·크레딧이 0인 회원도 올리기 칸은 그대로 연다(12-15 2차 F2). 상태는 맨 위 카드(FreeOffer used)가 말하고,
  // AI 인식·변환을 누를 때 gate.ts 가 막는다. 지난 결과 카드(past)도 이 화면 안에 그대로 있다.

  // 보관해 둔 시험지가 있으면 [이어서 하기]가 이 화면의 주 버튼 — 올리기 버튼은 조용하게
  // 홈에서 온 파일이 기다릴 때(incoming)도 같다 — 그 카드의 [새 시험지 열기]가 이 화면의 할 일이다.
  const mainButton = resume || incoming ? `btn-outline ${button.disabledOutline}` : `btn-primary ${button.disabledPrimary}`;

  return (
    <main className={`${page.narrow} pb-16 pt-8 md:pt-14`}>
      <h2 className={text.hero}>{UPLOAD.title}</h2>
      <p className={`mt-2 ${text.lead}`}>{UPLOAD.desc}</p>

      {/* 이 화면의 주인공 한 곳 — 가입 유도·무료 남은 양·결제 회원 크레딧 */}
      <FreeOffer offer={offer} />

      {expiredNote && (
        <p role="status" className="mt-4 flex items-start gap-2 text-sm text-zinc-700">
          <AlertIcon size={18} className="mt-px shrink-0 text-zinc-500" />
          {HANDOFF.expired}
        </p>
      )}
      {waitNote && (
        <p role="status" className="mt-4 flex items-start gap-2 text-sm text-zinc-700">
          <AlertIcon size={18} className="mt-px shrink-0 text-zinc-500" />
          {HANDOFF.busy}
        </p>
      )}

      {resume}
      {past}
      {incoming}

      <input ref={pickRef} type="file" accept={ACCEPT} multiple className="hidden" onChange={picked("pick")} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={picked("camera")} />

      {/* 휴대폰·손가락 태블릿 — 한 장의 카드 안에 [사진 찍기]·[사진·PDF 고르기] */}
      <div className={`mt-4 p-4 pointer-fine:md:hidden ${surface.card}`}>
        <button type="button" disabled={busy} onClick={() => cameraRef.current?.click()} className={`${mainButton} w-full ${button.xl}`}>
          <CameraIcon size={20} />
          {UPLOAD.camera}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => pickRef.current?.click()}
          className={`btn-outline mt-2.5 w-full ${button.xl} ${button.disabledOutline}`}
        >
          <ImageIcon size={20} />
          {UPLOAD.pickMobile}
        </button>
      </div>

      {/* PC — 끌어 놓는 칸 하나. 올릴 수 있는 크기·장수 줄은 12-15에 없앴다(넘을 때만 아래 오류 줄로 알린다) */}
      <div
        className={`mt-4 hidden rounded-xl border-2 border-dashed px-6 pb-8 pt-12 text-center pointer-fine:md:block ${
          dragging ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-zinc-300 bg-zinc-50/60"
        }`}
      >
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-zinc-200 bg-white text-zinc-700">
          <UploadIcon size={24} />
        </span>
        <p className="mt-5 text-[18px] leading-7 font-semibold text-zinc-900">{dragging ? UPLOAD.dropActive : UPLOAD.dropHere}</p>
        <p className="mt-1.5 text-sm text-zinc-500">
          {UPLOAD.pasteBefore} <Key>{pasteKey}</Key> + <Key>V</Key> {UPLOAD.pasteAfter}
        </p>
        <button type="button" disabled={busy} onClick={() => pickRef.current?.click()} className={`${mainButton} mt-6 ${button.lg}`}>
          {UPLOAD.pick}
        </button>
      </div>

      <div aria-live="polite">
        {busy && (
          <p className="mt-4 flex items-center gap-2 text-sm text-zinc-700">
            <Spinner />
            {loadProgress && loadProgress.total > 1 ? UPLOAD.loadingProgress(loadProgress.done, loadProgress.total) : UPLOAD.loading}
          </p>
        )}
        {error && !busy && (
          <p role="alert" className="mt-4 flex items-start gap-2 text-sm text-red-700">
            <AlertIcon size={18} className="mt-px shrink-0" />
            {FILE_ERROR[error]}
          </p>
        )}
      </div>

      <UploadInfo />
    </main>
  );
}

/**
 * 맨 아래 약속 상자 — 제목 있는 두 칸(서버 저장 안내 · 결과 안내). 데스크톱은 좌우, 휴대폰은 위아래로 쌓고 칸 사이는 가는 선으로 나눈다.
 * 칸 안에 아이콘 상자는 없다(제목 앞 아이콘만). 개인정보 칸의 제목·본문은 처리방침과 같은 뜻으로 승인받은 문장이라 copy.ts 의 글을 그대로 쓴다.
 */
function UploadInfo() {
  const info = UPLOAD.info;
  return (
    <section aria-label={info.label} className={`mt-10 ${surface.panel}`}>
      <div className="min-w-0 p-5 md:p-6">
        {/* 12-15: 제목은 정확히 두 줄 — 줄마다 한 덩어리(nowrap)라 어느 폭에서도 이 자리에서만 줄이 바뀐다.
            좁은 휴대폰(≈320px)에서는 두 줄이 한 줄에 들어가도록 글자만 줄인다(360px부터 15px) */}
        <h3 className={`flex items-center gap-2 ${text.cardTitle} max-[359px]:text-[12.5px]`}>
          {/* 12-26(F1): 제목이 '내 파일함에서 다시 받을 수 있어요'라 자물쇠가 아니라 폴더 */}
          <FolderIcon size={18} className="shrink-0 text-zinc-700" />
          <span>
            <span className="block whitespace-nowrap">{info.privacy.titleLines[0]}</span> <span className="block whitespace-nowrap">{info.privacy.titleLines[1]}</span>
          </span>
        </h3>
        <p className={`mt-1.5 ${text.body}`}>
          {info.privacy.body}{" "}
          <a href="/privacy" target="_blank" rel="noreferrer" className={`whitespace-nowrap ${text.link}`}>
            {info.more}
          </a>
        </p>
      </div>
      <div className="min-w-0 p-5 md:p-6">
        <h3 className={`flex items-center gap-2 ${text.cardTitle}`}>
          <FileIcon size={18} className="shrink-0 text-zinc-700" />
          {info.result.title}
        </h3>
        <p className={`mt-1.5 ${text.body}`}>{info.result.body}</p>
      </div>
    </section>
  );
}

function Key({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-b-2 border-zinc-300 bg-white px-1.5 py-0.5 text-xs font-medium text-zinc-700">{children}</kbd>;
}

/** 보관해 둔 시험지가 있을 때의 한 줄 */
export function ResumeCard({
  kind,
  name,
  pageCount,
  onContinue,
  onDiscard,
  busy,
}: {
  kind: "pdf" | "photos";
  name: string;
  pageCount: number;
  onContinue: () => void;
  onDiscard: () => void;
  busy: boolean;
}) {
  return (
    <div className={`mt-4 flex flex-col gap-3 px-4 py-4 md:flex-row md:items-center md:gap-4 md:px-5 ${surface.card}`}>
      <div className="min-w-0 flex-1">
        <p className={text.cardTitle}>{RESUME.title}</p>
        <p className={`mt-0.5 truncate ${text.body}`}>
          {/* 사진 묶음은 이름('사진 2장')에 이미 수가 있다 */}
          {kind === "pdf" ? `${name} · ${PREVIEW.page(pageCount)}` : name}
        </p>
      </div>
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={onContinue} className={`btn-primary ${button.sm} ${button.disabledOutline}`}>
          {RESUME.continue}
        </button>
        <button type="button" disabled={busy} onClick={onDiscard} className={`btn-outline ${button.sm} ${button.disabledOutline}`}>
          {RESUME.discard}
        </button>
      </div>
    </div>
  );
}
