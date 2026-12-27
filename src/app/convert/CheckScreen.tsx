"use client";

// 문제 확인 — 올리면 바로 이 화면이다(12-15). 쪽마다 박스를 직접 긋고, 고르고(누르기=선택만), 박스 위 도구줄에서 빼기·지우기, 옮기기·크기 조절.
// AI 자동 인식은 오른쪽 카드(휴대폰은 위 카드)의 버튼을 눌렀을 때만 돈다. 쪽 머리줄의 ↑ ↓ 로 쪽 순서를 바꾼다.
// 처음 고르기는 ConvertApp 이 한다(auto-pick.ts): 찾은 문제를 문서 순서로 한도만큼만 넣고, 잘렸으면 이유(autoNotice)를 제목 아래 안내 줄에 띄운다.
// 사용자가 직접 한도를 넘게 고르면 변환 버튼 대신 이유를 말한다(§9 #7). 로그인 전(limit=null)에는 막대가 가입을 권한다.
// 쪽마다의 상태(찾는 중·다시 찾기)는 올린 순서(page.orig)로 붙어 있어 쪽 순서를 바꿔도 그 쪽을 따라간다. 박스 목록(boxes)은 화면 순서(page.index)다.
// 마우스 기준 안내는 화면 폭이 아니라 포인터 종류(pointer: fine)로 가른다 — 손가락 태블릿은 끌어 긋지 못하니 [추가] 버튼으로 새 박스를 놓는다.
// 박스를 고치는 안내 문구는 CHECK_EDIT·AI_CARD(12-15 초안 — 2026-12-26 사용자 승인)이다.
// 화면 모양은 디자인 방향서 §5-5(docs/WEB_CONVERT_DESIGN_2026-12-13.md): 제목 아래 안내 줄 · 붙어 다니는 도구줄(새 박스 종류 + 범례) · 쪽 머리 · 아래 버튼.

import { useEffect, useRef, useState } from "react";
import type { BarBlock } from "@/lib/web-convert/bar-model";
import { autoNoteParts, CHECK, CHECK_EDIT, DETECT, EXAM_NAME, PAGE_ORDER, PREVIEW } from "@/lib/web-convert/copy";
import { EXAM_NAME_MAX_UNITS } from "@/lib/web-convert/exam-name";
import { MAX_AUTO_PAGES } from "@/lib/web-convert/detect-merge";
import { WEB_MAX_PROBLEMS } from "@/lib/web-convert/limits";
import { neighborIndex } from "@/lib/web-convert/page-order";
import { autoNoteVisible, type AutoPickNotice } from "@/lib/web-convert/auto-pick";
import type { Checking } from "@/lib/web-convert/check-lock";
import {
  allProblems,
  chooseFigureParent,
  figureCount,
  includedCount,
  newFigureBoxIn,
  newProblemBoxIn,
  numberProblems,
  owningProblemId,
  pickLimit,
  pickVisiblePage,
  type BoxTarget,
  type FigureParentCandidate,
  type LimitInput,
  type PageBoxes,
} from "@/lib/web-convert/selection";
import type { NormBox } from "@/lib/web-convert/browser/layout-refine";
import AiCard, { type AiCardState } from "@/components/convert/AiCard";
import AppHint from "@/components/convert/AppHint";
import BoxLayer, { type DrawKind } from "@/components/convert/BoxLayer";
import CheckBar from "@/components/convert/CheckBar";
import PageCanvas from "@/components/convert/PageCanvas";
import { BoxDrawIcon, ChevronDownIcon, ChevronUpIcon, InfoIcon, PlusCircleIcon, Spinner } from "@/components/convert/icons";
import type { DocPage } from "./load-document";

export default function CheckScreen({
  kind,
  examName,
  onExamName,
  pages,
  boxes,
  limit,
  block,
  autoNotice,
  flowNote,
  activeId,
  canAddPhoto,
  busy,
  checking,
  working,
  retrying,
  ai,
  aiCanRun,
  aiTouched,
  orderLocked,
  onAiStart,
  onAiStop,
  onMovePage,
  onActivate,
  onToggle,
  onDeleteProblem,
  onDeleteFigure,
  onDraw,
  onDrawFigure,
  onAdjust,
  onRetryPage,
  onClearSelection,
  onConvert,
  onAddPhotos,
  onNewDocument,
}: {
  kind: "pdf" | "photos";
  /** 칸에 보일 시험지 이름(고친 적 없으면 올린 파일 이름에서 온 이름) */
  examName: string;
  /**
   * 적은 글자를 그대로 넘긴다(정리·저장은 ConvertApp). final=false 는 글자를 칠 때마다(메모리만 — [변환하기]를 바로 눌러도 방금 친 이름이 쓰이게),
   * final=true 는 칸을 벗어나거나 Enter 를 눌렀을 때(저장소에 적는다)
   */
  onExamName: (raw: string, final: boolean) => void;
  pages: DocPage[];
  boxes: PageBoxes[];
  /** 서버가 알려 준 한도. null 이면 로그인 전 */
  limit: LimitInput | null;
  /** 계정이 막혀 있으면 그 이유(웹 무료 소진·크레딧 0·유효기간 끝) — 하단 막대가 한도 말 대신 이유와 [크레딧 충전]을 보인다(12-15 G1) */
  block: BarBlock | null;
  /** 한도 때문에 앞에서부터만 골라 둔 경우(사용자가 고치기 전까지) */
  autoNotice: AutoPickNotice | null;
  /** 가입·로그인 뒤 돌아왔을 때 같은 한 줄 안내(사용자가 박스를 고치면 거둔다) */
  flowNote: string | null;
  activeId: string | null;
  canAddPhoto: boolean;
  busy: boolean;
  /** 서버가 로그인·크레딧을 확인하는 중인 일(없으면 null) — 누른 버튼에 '확인하는 중'을 보인다. 그 사이 다른 행동 버튼은 busy 로 잠긴다 */
  checking: Checking | null;
  /** AI 가 지금 찾고 있는 쪽(올린 순서 번호) */
  working: ReadonlySet<number>;
  /** 쪽 하나만 다시 찾는 중인 쪽(올린 순서 번호) */
  retrying: number | null;
  ai: AiCardState;
  /** 앞 20쪽 중 AI 가 찾을 쪽이 남았다 */
  aiCanRun: boolean;
  /** AI 를 한 번이라도 돌렸다 — 안 찾은 쪽에 [이 쪽 찾기]를 보인다(21쪽부터는 늘 보인다) */
  aiTouched: boolean;
  /** AI 인식·변환 중에는 쪽 순서를 못 바꾼다 */
  orderLocked: boolean;
  onAiStart: () => void;
  onAiStop: () => void;
  /** 쪽 from(화면 순서)을 to 자리로 */
  onMovePage: (from: number, to: number) => void;
  onActivate: (id: string | null) => void;
  onToggle: (pageIndex: number, id: string) => void;
  onDeleteProblem: (pageIndex: number, id: string) => void;
  onDeleteFigure: (pageIndex: number, figureId: string) => void;
  onDraw: (pageIndex: number, box: NormBox) => void;
  /** 그림 박스를 새로 그렸다 — parentId: 끌기를 시작한 문제 박스 */
  onDrawFigure: (pageIndex: number, box: NormBox, parentId: string) => void;
  /** 박스를 옮기거나 크기를 바꾸고 놓았다 */
  onAdjust: (pageIndex: number, target: BoxTarget, box: NormBox) => void;
  onRetryPage: (pageIndex: number) => void;
  onClearSelection: () => void;
  onConvert: () => void;
  onAddPhotos: (files: File[]) => void;
  onNewDocument: () => void;
}) {
  /** 이름 칸에 적는 중인 글자(없으면 examName 을 그대로 보인다) — 벗어날 때 한 번만 저장한다 */
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const addRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const sectionRefs = useRef<(HTMLElement | null)[]>([]);
  /** 새로 놓을 박스의 종류. 쪽마다 따로 두지 않고 화면 하나에 하나 */
  const [drawMode, setDrawMode] = useState<DrawKind>("problem");
  /** 그림 모드에서 놓을 문제 박스가 없거나 문제 박스 밖을 끌었을 때의 안내(잠깐) */
  const [figureNote, setFigureNote] = useState(false);
  useEffect(() => {
    if (!figureNote) return;
    const timer = setTimeout(() => setFigureNote(false), 3500);
    return () => clearTimeout(timer);
  }, [figureNote]);

  /** 쪽 내용이 실제로 보이는 세로 범위(px) — 위는 붙어 다니는 도구줄 아래, 아래는 고정 막대 위 */
  const visibleView = () => {
    const top = stripRef.current?.getBoundingClientRect().bottom ?? 0;
    const bar = mainRef.current?.nextElementSibling;
    const barTop = bar instanceof HTMLElement ? bar.getBoundingClientRect().top : window.innerHeight;
    return { top: Math.max(0, top), bottom: Math.min(window.innerHeight, barTop > top ? barTop : window.innerHeight) };
  };
  /** [추가]로 놓은 박스가 화면 밖이면 불러올 때 쓰는 표시(잠깐) */
  const reveal = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (reveal.current) clearTimeout(reveal.current);
  }, []);
  useEffect(() => {
    if (!reveal.current || !activeId) return;
    clearTimeout(reveal.current);
    reveal.current = null;
    const el = document.querySelector<HTMLElement>(`[data-part="body"][data-id="${CSS.escape(activeId)}"]`);
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const view = visibleView();
    if (rect.bottom < view.top + 8 || rect.top > view.bottom - 8) el.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [activeId]);

  /**
   * [추가] — 끌어서 그릴 수 없는 기기(손가락)에서 고른 종류의 새 박스를 화면에 보이는 자리에 놓는다.
   * 문제: 가장 많이 보이는 쪽의 보이는 영역 가운데. 그림: 고른(없으면 화면 가운데에 가장 가까운) 문제 박스 안 가운데.
   * 끌어 그린 박스와 같은 길(onDraw·onDrawFigure)로 들어가므로 곧바로 선택되고, 저장·한도 규칙도 같다.
   */
  const addBox = () => {
    if (busy) return;
    const view = visibleView();
    const rects = pages.flatMap((p) => {
      const img = sectionRefs.current[p.index]?.querySelector("img");
      if (!img) return [];
      const r = img.getBoundingClientRect();
      return [{ index: p.index, top: r.top, height: r.height, left: r.left, width: r.width }];
    });
    const markReveal = () => {
      if (reveal.current) clearTimeout(reveal.current);
      reveal.current = setTimeout(() => (reveal.current = null), 800);
    };

    if (drawMode === "problem") {
      const hit = pickVisiblePage(rects, view);
      const page = hit && pages.find((p) => p.index === hit.index);
      const state = hit && boxes[hit.index];
      if (!hit || !page || !state) return;
      markReveal();
      onDraw(hit.index, newProblemBoxIn({ width: page.width, height: page.height }, hit.band, state.problems.map((p) => p.box)));
      return;
    }

    const centerX = window.innerWidth / 2;
    const centerY = (view.top + view.bottom) / 2;
    const candidates: FigureParentCandidate[] = [];
    for (const r of rects) {
      for (const p of boxes[r.index]?.problems ?? []) {
        const top = r.top + p.box.y * r.height;
        const bottom = top + p.box.h * r.height;
        const midX = r.left + (p.box.x + p.box.w / 2) * r.width;
        candidates.push({
          pageIndex: r.index,
          id: p.id,
          distance: Math.hypot(midX - centerX, (top + bottom) / 2 - centerY),
          visible: bottom > view.top && top < view.bottom,
        });
      }
    }
    const parent = chooseFigureParent(candidates, owningProblemId(boxes, activeId));
    const page = parent && pages.find((p) => p.index === parent.pageIndex);
    const problem = parent && boxes[parent.pageIndex]?.problems.find((p) => p.id === parent.id);
    if (!parent || !page || !problem) {
      setFigureNote(true);
      return;
    }
    markReveal();
    onDrawFigure(parent.pageIndex, newFigureBoxIn(problem.box, { width: page.width, height: page.height }, problem.figures.map((f) => f.box)), parent.id);
  };
  const found = allProblems(boxes);
  const numbers = numberProblems(boxes);
  const picked = includedCount(boxes);
  // 로그인 전에는 서버가 정한 한도가 없다 — 한 번에 최대(30)만 본다(CheckBar 도 같다)
  const { max } = limit ? pickLimit(limit) : { max: WEB_MAX_PROBLEMS };
  // 자동으로 잘라 뒀다는 안내를 지금 보여도 되는지는 auto-pick.ts 가 정한다(시험 있음)
  const autoNote = autoNotice && autoNoteVisible(autoNotice, picked, max) ? autoNoteParts(autoNotice) : null;
  const multi = pages.length > 1;

  /** 쪽을 한 칸 옮긴 뒤 같은 쪽이 화면에 남도록 따라가고, 눌렀던 방향 버튼(끝에 닿으면 반대 방향)에 초점을 돌려준다 */
  const move = (page: DocPage, dir: -1 | 1) => {
    const to = neighborIndex(page.index, dir, pages.length);
    if (to === null || orderLocked || busy) return;
    onMovePage(page.index, to);
    requestAnimationFrame(() => {
      const section = sectionRefs.current[to];
      if (!section) return;
      section.scrollIntoView({ block: "nearest", behavior: "smooth" });
      const sameDir = neighborIndex(to, dir, pages.length) !== null ? dir : (-dir as -1 | 1);
      section.querySelector<HTMLButtonElement>(`[data-order="${sameDir === -1 ? "up" : "down"}"]`)?.focus({ preventScroll: true });
    });
  };

  return (
    <>
      <main ref={mainRef} className="mx-auto max-w-[900px] px-4 pb-48 pt-6 md:px-6 md:pb-36 md:pt-8 lg:max-w-[1172px]">
        <h2 className="text-[20px] font-semibold leading-7 tracking-[-0.02em] text-zinc-900 md:text-[24px] md:leading-8">
          {CHECK.title(found.length, figureCount(found))}
        </h2>
        <p className="mt-1.5 text-sm leading-[22px] text-zinc-600 md:text-[15px]">
          <span className="pointer-fine:hidden">{found.length > 0 ? CHECK_EDIT.descMobile : CHECK.emptyMobile}</span>
          <span className="hidden pointer-fine:inline">{CHECK_EDIT.descPc}</span>
        </p>
        {/* 시험지 이름(12-26 §2) — 올린 파일 이름으로 미리 채워 두고, 고치면 받는 .hwpx·내 파일함·카카오톡 제목이 된다. 비우면 파일 이름으로 돌아간다 */}
        <div className="mt-4 max-w-[480px]">
          <label htmlFor="wc-exam-name" className="block text-[13px] font-medium text-zinc-700">
            {EXAM_NAME.label}
          </label>
          <input
            id="wc-exam-name"
            type="text"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="done"
            maxLength={EXAM_NAME_MAX_UNITS}
            placeholder={EXAM_NAME.placeholder}
            aria-describedby="wc-exam-name-hint"
            value={nameDraft ?? examName}
            onChange={(e) => {
              setNameDraft(e.target.value);
              onExamName(e.target.value, false);
            }}
            onBlur={() => {
              if (nameDraft === null) return;
              onExamName(nameDraft, true);
              setNameDraft(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
            }}
            className="mt-1 h-11 w-full rounded-lg border border-zinc-300 bg-white px-3.5 text-base text-zinc-900 placeholder:text-zinc-500 focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/20 md:text-[15px]"
          />
          <p id="wc-exam-name-hint" className="mt-1 text-[13px] leading-5 text-zinc-500">
            {EXAM_NAME.hint}
          </p>
        </div>
        {/* 안내 줄 — 박스를 고치면 거둔다(autoNotice·flowNote 는 ConvertApp 이 거둔다) */}
        {flowNote && (
          <p role="status" className="mt-3 flex gap-2.5 rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm leading-[22px] text-zinc-700">
            <InfoIcon size={18} className="mt-0.5 shrink-0 text-zinc-500" />
            <span className="font-semibold text-zinc-900">{flowNote}</span>
          </p>
        )}
        {autoNote && (
          <p role="status" className="mt-3 flex gap-2.5 rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm leading-[22px] text-zinc-700">
            <InfoIcon size={18} className="mt-0.5 shrink-0 text-zinc-500" />
            <span>
              <span className="font-semibold text-zinc-900">{autoNote.lead}</span> {autoNote.rest}
            </span>
          </p>
        )}

        {/* PC(md 이상)는 쪽 목록 오른쪽에 AI 카드가 붙어 스크롤해도 따라오고, 휴대폰은 쪽 목록 위(DOM 순서 그대로)에 눈에 띄게 놓인다 */}
        <div className="mt-5 md:grid md:grid-cols-[minmax(0,1fr)_232px] md:items-start md:gap-6 lg:grid-cols-[minmax(0,1fr)_288px] lg:gap-8">
          <aside className="md:sticky md:top-[76px] md:col-start-2 md:row-start-1">
            <AiCard
              state={ai}
              canRun={aiCanRun}
              overPages={pages.length > MAX_AUTO_PAGES}
              disabled={busy}
              checking={checking === "detect"}
              onStart={onAiStart}
              onStop={onAiStop}
            />
          </aside>
          <div className="mt-5 min-w-0 md:col-start-1 md:row-start-1 md:mt-0">

        {/* 새 박스의 종류 + (손가락 기기) [추가] + 범례. 쪽을 내려가도 보이게 머리글(휴대폰 h-12, md 이상 h-14) 바로 아래에 붙는다.
            마우스·펜은 끌어서 그리고, 끌 수 없는 손가락 기기(any-pointer: coarse — 터치 노트북 포함)는 [추가] 버튼으로 놓는다.
            찾은 문제가 하나도 없어도(직접 넣어야 할 때) 보인다 */}
        <div
          ref={stripRef}
          className="sticky top-12 z-30 -mx-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-y border-zinc-200 bg-white/95 px-4 py-2.5 backdrop-blur md:top-14 md:mx-0 md:rounded-lg md:border md:px-3"
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="flex items-center gap-1.5 text-[13px] text-zinc-600">
              <BoxDrawIcon size={16} className="text-zinc-500" />
              {CHECK_EDIT.drawTarget}
            </span>
            <div role="group" aria-label={CHECK_EDIT.drawTarget} className="inline-flex h-8 overflow-hidden rounded-md border border-zinc-300 text-[13px] font-medium pointer-coarse:h-10">
              {(
                [
                  ["problem", CHECK_EDIT.drawProblem, "border-sky-600"],
                  ["figure", CHECK_EDIT.drawFigure, "border-emerald-600"],
                ] as const
              ).map(([value, label, swatch], i) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={drawMode === value}
                  onClick={() => {
                    setDrawMode(value);
                    setFigureNote(false);
                  }}
                  className={`flex cursor-pointer items-center gap-1.5 px-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)] pointer-coarse:px-4 ${
                    i > 0 ? "border-l border-zinc-300" : ""
                  } ${drawMode === value ? "bg-zinc-900 text-white" : "bg-white text-zinc-700 hover:bg-zinc-50"}`}
                >
                  <span aria-hidden="true" className={`inline-block h-2.5 w-3.5 border-2 ${swatch}`} />
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={addBox}
              aria-label={drawMode === "figure" ? CHECK_EDIT.addAriaFigure : CHECK_EDIT.addAriaProblem}
              className="hidden h-8 cursor-pointer items-center gap-1.5 rounded-md border border-zinc-300 bg-white px-3 text-[13px] font-medium text-zinc-900 hover:bg-zinc-50 active:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] pointer-coarse:h-10 pointer-coarse:px-4 [@media(any-pointer:coarse)]:inline-flex"
            >
              <PlusCircleIcon size={16} />
              {CHECK_EDIT.add}
            </button>
            {figureNote ? (
              <span role="status" className="basis-full text-[13px] font-medium text-red-700 pointer-fine:basis-auto">
                {CHECK_EDIT.figureOutside}
              </span>
            ) : (
              // 12-26(#2): 마우스용 '빈 곳을 끌어 그려요' 힌트는 없앴다. 손가락 기기의 '고른 문제 박스 안에 넣어요'(addHintFigure)는 이번 범위가 아니라 그대로
              drawMode === "figure" && <span className="hidden basis-full text-[13px] text-zinc-500 pointer-coarse:block">{CHECK_EDIT.addHintFigure}</span>
            )}
          </div>
          <ul aria-label={CHECK_EDIT.legend} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-zinc-600 pointer-fine:ml-auto">
            <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block h-2.5 w-3.5 border-2 border-sky-600 bg-sky-500/[0.06]" />
              {CHECK_EDIT.legendIn}
            </li>
            <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block h-2.5 w-3.5 border-2 border-dashed border-zinc-500" />
              {CHECK_EDIT.legendOut}
            </li>
            <li className="flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block h-2.5 w-3.5 border-2 border-emerald-600" />
              {CHECK_EDIT.legendFigure}
            </li>
          </ul>
        </div>

        <div className="mt-6 space-y-10">
          {pages.map((page) => {
            const state = boxes[page.index];
            if (!state) return null;
            // "1쪽 · 문제 5개 · 그림 1개" — 쪽 번호만 진하게
            const [pageHead, ...pageRest] = CHECK.pageCaption(page.index + 1, state.problems.length, figureCount(state.problems)).split(" · ");
            const isWorking = working.has(page.orig) || retrying === page.orig;
            // 안 찾은 쪽의 [이 쪽 찾기] — AI 카드가 앞 20쪽을 맡으니 21쪽부터, 그리고 AI 를 한 번 돌린 뒤(멈췄거나 못 찾은 쪽)에 보인다
            const findable = state.status === "pending" && !isWorking && (aiTouched || page.index >= MAX_AUTO_PAGES);
            return (
              <section
                key={page.orig}
                ref={(el) => {
                  sectionRefs.current[page.index] = el;
                }}
                aria-label={PREVIEW.page(page.index + 1)}
              >
                <div className="mb-2.5 flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1.5">
                  <p className="text-[13px] text-zinc-500 tabular-nums">
                    <span className="font-semibold text-zinc-800">{pageHead}</span>
                    {pageRest.length > 0 && ` · ${pageRest.join(" · ")}`}
                  </p>
                  {findable && (
                    <button
                      type="button"
                      disabled={retrying !== null || busy}
                      onClick={() => onRetryPage(page.index)}
                      className="btn-outline rounded-lg px-3 py-1 text-[13px] disabled:opacity-60"
                    >
                      {CHECK.findPage}
                    </button>
                  )}
                  {multi && (
                    <div role="group" aria-label={`${PAGE_ORDER.group} ${page.index + 1}쪽`} className="ml-auto flex items-center gap-1">
                      {(
                        [
                          ["up", -1, ChevronUpIcon, PAGE_ORDER.up(page.index + 1)],
                          ["down", 1, ChevronDownIcon, PAGE_ORDER.down(page.index + 1)],
                        ] as const
                      ).map(([which, dir, Icon, label]) => (
                        <button
                          key={which}
                          type="button"
                          data-order={which}
                          aria-label={label}
                          title={label}
                          disabled={orderLocked || busy || neighborIndex(page.index, dir, pages.length) === null}
                          onClick={() => move(page, dir)}
                          className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-md border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50 active:bg-zinc-100 disabled:cursor-not-allowed disabled:border-zinc-200 disabled:text-zinc-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] md:h-8 md:w-8 pointer-coarse:h-11 pointer-coarse:w-11"
                        >
                          <Icon size={18} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {state.status === "failed" && (
                  <div className="mb-3 flex flex-wrap items-center gap-3 text-sm text-red-700">
                    <span>{CHECK.pageFailed}</span>
                    <button
                      type="button"
                      disabled={retrying !== null || busy}
                      onClick={() => onRetryPage(page.index)}
                      className="btn-outline rounded-lg px-3 py-1.5 text-sm disabled:opacity-60"
                    >
                      {retrying === page.orig ? DETECT.working : CHECK.retry}
                    </button>
                  </div>
                )}
                <PageCanvas src={page.previewUrl} width={page.width} height={page.height} alt={PREVIEW.pageAlt(page.index + 1)}>
                  {isWorking && (
                    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 flex items-start justify-center bg-white/55 pt-6">
                      <span className="inline-flex items-center gap-2 rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-[13px] font-medium text-zinc-800 shadow-[0_2px_8px_rgba(24,24,27,0.12)]">
                        <Spinner />
                        {CHECK.finding}
                      </span>
                    </div>
                  )}
                  <BoxLayer
                    problems={state.problems}
                    numbers={numbers}
                    pageWidth={page.width}
                    pageHeight={page.height}
                    activeId={activeId}
                    drawMode={drawMode}
                    onActivate={onActivate}
                    onToggle={(id) => onToggle(page.index, id)}
                    onDeleteProblem={(id) => onDeleteProblem(page.index, id)}
                    onDeleteFigure={(id) => onDeleteFigure(page.index, id)}
                    onDraw={(box) => onDraw(page.index, box)}
                    onDrawFigure={(box, parentId) => onDrawFigure(page.index, box, parentId)}
                    onAdjust={(target, box) => onAdjust(page.index, target, box)}
                    onFigureOutside={() => setFigureNote(true)}
                  />
                </PageCanvas>
              </section>
            );
          })}
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
          {canAddPhoto && (
            <button
              type="button"
              disabled={busy}
              onClick={() => addRef.current?.click()}
              className="btn-outline flex h-10 items-center gap-2 rounded-lg px-4 text-sm disabled:cursor-not-allowed disabled:opacity-60"
            >
              <PlusCircleIcon size={16} />
              <span className="pointer-fine:hidden">{PREVIEW.addShot}</span>
              <span className="hidden pointer-fine:inline">{PREVIEW.addPhoto}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onNewDocument}
            className="text-sm text-zinc-700 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          >
            {CHECK.newDoc}
          </button>
        </div>
        <input
          ref={addRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) onAddPhotos(files);
          }}
        />
          </div>
        </div>

        <div className="mt-10">
          <AppHint location="web_check" quiet />
        </div>
      </main>

      <CheckBar limit={limit} block={block} picked={picked} busy={busy} checking={checking === "convert"} onConvert={onConvert} onClearSelection={onClearSelection} />
    </>
  );
}
