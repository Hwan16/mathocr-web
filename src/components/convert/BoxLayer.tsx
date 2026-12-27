"use client";

// 쪽 위 박스 층. 문제 박스와 그림 박스를 눌러서 넣기/빼기·지우기, 끌어서 옮기기, 손잡이 8개로 크기 조절하고,
// PC(마우스·펜)는 빈 곳을 끌어 새 문제 박스(그림 모드에서는 문제 박스 안을 끌어 새 그림 박스)를 그린다.
//
// 규칙(규칙 계산은 selection.ts — 여기서는 포인터를 받아 그 함수를 부르고 화면에 미리 보여 줄 뿐이다)
//  · 누르기(끌지 않음) = 박스를 고르기만 한다(12-15) — 넣기/빼기는 고른 박스 위 도구줄의 [변환에서 빼기]/[다시 넣기]로만 바뀐다.
//    끌기 시작 문턱(DRAG_START_PX)이 누르기와 끌기를 가른다.
//  · 마우스·펜: 박스 몸통을 끌면 옮겨지고, 가려진 손잡이(마우스를 올리거나 고른 박스에만 보임)를 끌면 크기가 바뀐다. Esc 로 취소, Delete·Backspace 로 지운다.
//  · 손가락: 화면 스크롤을 빼앗지 않는다 — 몸통·빈 곳은 끌어도 스크롤이다. 먼저 눌러 고른 박스의 손잡이·옮기기 단추만 끌 수 있고
//    (touch-action: none 은 그 둘에만 있다), 새 박스는 못 긋는다.
//  · 끌기는 놓을 때 한 번만 반영한다(onAdjust·onDraw·onDrawFigure). 끄는 중에는 이 층의 임시 값으로만 보여 준다.
//  · 그림 박스는 문제 박스 안에 있어야 한다 — 끄는 중 그림 중심이 어느 문제 박스 밖으로 나가면 마지막으로 안에 있던 자리에 머문다.
//
// 고른(마지막으로 만진) 박스 위에는 작은 도구줄 하나가 뜬다 — [변환에서 빼기/다시 넣기] [박스 지우기](그림은 [그림 지우기]), 손가락 화면은 맨 앞에 옮기기 손잡이.
// 휴대폰에서 실수로 지우지 않게 지우기는 박스를 한 번 눌러 고른 뒤에만 보인다. Delete·Backspace 키도 같다.
// 시각 규격은 디자인 방향서 §5-6(docs/WEB_CONVERT_DESIGN_2026-12-13.md): 테두리 2px·직각, 뺀 문제는 점선(면 없음), 번호표 20px 박스 밖 왼쪽 위,
// 고른 박스는 바깥 3px 고리, 손잡이는 10×10 직각 흰 면. 색은 앱과 같은 계열(문제 하늘·그림 초록)이고 글자 대비를 위해 번호표는 한 단계 진하게 쓴다.

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { MIN_BOX_PX, type NormBox } from "@/lib/web-convert/browser/layout-refine";
import {
  HANDLES,
  findParentProblem,
  intersectBox,
  moveBox,
  resizeBox,
  sameBox,
  type BoxTarget,
  type Handle,
  type ProblemBox,
} from "@/lib/web-convert/selection";
import { CHECK, CHECK_EDIT } from "@/lib/web-convert/copy";
import { MinusCircleIcon, MoveIcon, PlusCircleIcon, TrashIcon } from "./icons";

const DRAG_START_PX = 6;
/** 화면에서 이보다 작게는 줄이지 않는다 — 쪽 그림이 작게 보이는 휴대폰에서 손잡이가 겹쳐 다시 키울 수 없게 되는 것을 막는다 */
const MIN_BOX_CSS_PX = 20;

/** 새로 그릴 박스의 종류 */
export type DrawKind = "problem" | "figure";

/** 고른 박스 바깥 3px 고리(색 면은 바꾸지 않는다) */
const RING = {
  problem: "shadow-[0_0_0_3px_rgba(2,132,199,0.22)]",
  figure: "shadow-[0_0_0_3px_rgba(5,150,105,0.22)]",
  off: "shadow-[0_0_0_3px_rgba(113,113,122,0.22)]",
};
/** 박스 위에 도구줄을 둘 공간이 이보다 좁으면(쪽 위쪽 가장자리) 박스 아래에 둔다 — 화면 px. 번호표 줄 20 + 틈 6 + 도구줄(손가락 화면 36) 보다 조금 넉넉하게 */
const TOOLBAR_ROOM_PX = 64;

const pct = (b: NormBox): CSSProperties => ({
  left: `${b.x * 100}%`,
  top: `${b.y * 100}%`,
  width: `${b.w * 100}%`,
  height: `${b.h * 100}%`,
});

const clamp = (v: number) => Math.min(1, Math.max(0, v));

type Point = { x: number; y: number };

function rectFrom(a: Point, b: Point): NormBox {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

interface SessionBase {
  pointer: number;
  clientX: number;
  clientY: number;
  /** 누른 자리(쪽 기준 0~1) */
  start: Point;
  /** 이 거리(화면 px)를 넘게 움직여야 끌기로 본다 — 0 이면 첫 움직임부터 */
  threshold: number;
  moved: boolean;
}
type Session =
  | (SessionBase & {
      type: "draw";
      kind: DrawKind;
      /** 그림: 이 박스 안으로만 그린다(앱과 같다). 문제는 null */
      limit: NormBox | null;
      parentId: string | null;
      /** 그림 모드인데 문제 박스 밖에서 시작했다 — 끌어도 아무것도 그리지 않고 안내만 한다 */
      blocked: boolean;
    })
  | (SessionBase & {
      type: "edit";
      target: BoxTarget;
      op: "move" | Handle;
      startBox: NormBox;
      /** 끄는 동안 마지막으로 유효했던 값 — 놓을 때 이 값을 반영한다 */
      last: NormBox;
      /** 손잡이·옮기기 단추에서 시작했다 — 끌지 않고 뗐어도 뒤따르는 click 이 '빈 곳 눌림'으로 새지 않게 한다 */
      grabbed: boolean;
    });

const RESIZE_CURSOR: Record<Handle, string> = {
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
};

export default function BoxLayer({
  problems,
  numbers,
  pageWidth,
  pageHeight,
  activeId,
  drawMode,
  onActivate,
  onToggle,
  onDeleteProblem,
  onDeleteFigure,
  onDraw,
  onDrawFigure,
  onAdjust,
  onFigureOutside,
}: {
  problems: ProblemBox[];
  numbers: Map<string, number>;
  pageWidth: number;
  pageHeight: number;
  activeId: string | null;
  /** 빈 곳(그림 모드에서는 문제 박스 안)을 끌 때 그릴 박스 */
  drawMode: DrawKind;
  onActivate: (id: string | null) => void;
  onToggle: (id: string) => void;
  onDeleteProblem: (id: string) => void;
  onDeleteFigure: (figureId: string) => void;
  onDraw: (box: NormBox) => void;
  /** parentId: 끌기를 시작한 문제 박스 */
  onDrawFigure: (box: NormBox, parentId: string) => void;
  /** 옮기거나 크기를 바꾸고 놓았다 */
  onAdjust: (target: BoxTarget, box: NormBox) => void;
  /** 그림 모드에서 문제 박스 밖을 끌었다 */
  onFigureOutside?: () => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const session = useRef<Session | null>(null);
  const swallowClick = useRef(false);
  const escaped = useRef(false);
  const [draft, setDraft] = useState<{ box: NormBox; kind: DrawKind } | null>(null);
  const [live, setLive] = useState<{ target: BoxTarget; box: NormBox } | null>(null);
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  /** 쪽 그림의 화면 크기 — 도구줄을 박스 위·아래 어디에 둘지, 쪽 밖으로 안 나가게 하는 데 쓴다 */
  const [layerSize, setLayerSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = layer.current;
    if (!el) return;
    const read = () => {
      const r = el.getBoundingClientRect();
      setLayerSize((prev) => (prev.w === r.width && prev.h === r.height ? prev : { w: r.width, h: r.height }));
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const pointOf = (e: { clientX: number; clientY: number }): Point => {
    const r = layer.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };

  /** 최소 크기(쪽 px) — 앱과 같은 MIN_BOX_PX 에, 화면에서 너무 작아지지 않게 하는 바닥을 더한다 */
  const minPx = () => {
    const width = layer.current?.getBoundingClientRect().width ?? 0;
    return Math.max(MIN_BOX_PX, width > 0 ? (MIN_BOX_CSS_PX * pageWidth) / width : 0);
  };
  const bigEnough = (b: NormBox) => b.w * pageWidth >= MIN_BOX_PX && b.h * pageHeight >= MIN_BOX_PX;

  const boxOf = (target: BoxTarget): NormBox | null =>
    target.kind === "problem"
      ? (problems.find((p) => p.id === target.id)?.box ?? null)
      : (problems.flatMap((p) => p.figures).find((f) => f.id === target.id)?.box ?? null);

  const targetOf = (el: HTMLElement): BoxTarget | null => {
    const { kind, id } = el.dataset;
    return id && (kind === "problem" || kind === "figure") ? { kind, id } : null;
  };

  const swallowNextClick = () => {
    swallowClick.current = true;
    setTimeout(() => {
      swallowClick.current = false;
    }, 0);
  };

  const endSession = () => {
    session.current = null;
    setDraft(null);
    setLive(null);
    setCursor(undefined);
  };

  /** 끌던 것을 버린다(Esc·포인터 취소·창 벗어남) — 아무것도 반영하지 않는다 */
  const cancel = () => {
    const had = session.current?.moved;
    endSession();
    if (had) escaped.current = true;
  };

  const onPointerDown = (e: PointerEvent) => {
    escaped.current = false;
    // 이미 끌고 있으면(두 번째 손가락·다른 버튼) 무시. 우클릭·휠 클릭도 무시
    if (session.current || e.button !== 0) return;
    const part = (e.target as Element).closest<HTMLElement>("[data-part]");
    const kind = part?.dataset.part;
    if (kind === "tool") return; // 도구줄의 단추 — 누르기·끌기 어느 쪽도 박스 편집이 아니다
    const start = pointOf(e);
    const base = { pointer: e.pointerId, clientX: e.clientX, clientY: e.clientY, start, moved: false };

    if (part && (kind === "handle" || kind === "grip")) {
      // 손잡이·옮기기 단추는 손가락도 쓴다(touch-action: none 이라 스크롤이 가로채지 않는다)
      const target = targetOf(part);
      const box = target && boxOf(target);
      if (!target || !box) return;
      session.current = {
        type: "edit",
        ...base,
        threshold: 0,
        target,
        op: kind === "grip" ? "move" : (part.dataset.handle as Handle),
        startBox: box,
        last: box,
        grabbed: true,
      };
      return;
    }
    // 몸통·빈 곳은 손가락으로 끌지 않는다 — 화면 스크롤이다
    if (e.pointerType === "touch") return;

    if (kind === "body") {
      const target = part && targetOf(part);
      const box = target && boxOf(target);
      if (!target || !box) return;
      if (drawMode === "figure" && target.kind === "problem") {
        // 그림 모드: 문제 박스 안을 끌면 그림 박스를 그린다
        session.current = { type: "draw", ...base, threshold: DRAG_START_PX, kind: "figure", limit: box, parentId: target.id, blocked: false };
      } else {
        session.current = { type: "edit", ...base, threshold: DRAG_START_PX, target, op: "move", startBox: box, last: box, grabbed: false };
      }
      return;
    }
    // 빈 곳
    session.current = {
      type: "draw",
      ...base,
      threshold: DRAG_START_PX,
      kind: drawMode,
      limit: null,
      parentId: null,
      blocked: drawMode === "figure",
    };
  };

  const onPointerMove = (e: PointerEvent) => {
    const s = session.current;
    if (!s || s.pointer !== e.pointerId) return;
    if (!s.moved) {
      if (Math.hypot(e.clientX - s.clientX, e.clientY - s.clientY) < Math.max(s.threshold, 1)) return;
      // 손가락은 누른 요소(손잡이)가 이미 포인터를 잡고 있다 — 층으로 옮기면 lostpointercapture 가 끌기를 취소로 오해한다.
      // 그래서 잡는 것은 마우스·펜만, 그리고 moved 를 켜기 전에 잡는다
      if (e.pointerType !== "touch") {
        try {
          layer.current?.setPointerCapture(e.pointerId);
        } catch {
          // 이미 끝난 포인터 — pointerup 이 오지 않으면 lostpointercapture·blur 가 거둔다
        }
      }
      s.moved = true;
      if (s.type === "edit") {
        onActivate(s.target.id);
        setCursor(s.op === "move" ? "grabbing" : RESIZE_CURSOR[s.op]);
      } else if (s.blocked) {
        onFigureOutside?.();
      }
    }
    const p = pointOf(e);
    if (s.type === "draw") {
      if (s.blocked) return;
      const box = s.limit ? intersectBox(rectFrom(s.start, p), s.limit) : rectFrom(s.start, p);
      setDraft(box ? { box, kind: s.kind } : null);
      return;
    }
    const dx = p.x - s.start.x;
    const dy = p.y - s.start.y;
    let box = s.op === "move" ? moveBox(s.startBox, dx, dy) : resizeBox(s.startBox, s.op, dx, dy, { width: pageWidth, height: pageHeight }, minPx());
    // 그림은 문제 박스 안에 있어야 한다 — 중심이 모든 문제 박스 밖으로 나가면 마지막 자리에 머문다
    if (s.target.kind === "figure" && !findParentProblem(problems, box)) box = s.last;
    s.last = box;
    setLive({ target: s.target, box });
  };

  const onPointerUp = (e: PointerEvent) => {
    const s = session.current;
    if (!s) {
      // Esc 로 취소한 뒤 버튼을 놓을 때 — 뒤따르는 click 이 박스 넣기/빼기로 이어지지 않게
      if (escaped.current) {
        escaped.current = false;
        swallowNextClick();
      }
      return;
    }
    if (s.pointer !== e.pointerId) return;
    endSession();
    if (s.type === "edit" && s.grabbed) swallowNextClick();
    if (!s.moved) return;
    // 끌기 끝의 click 이 박스 넣기/빼기로 이어지지 않게
    swallowNextClick();
    if (s.type === "edit") {
      if (!sameBox(s.last, s.startBox)) onAdjust(s.target, s.last);
      return;
    }
    if (s.blocked) return;
    const p = pointOf(e);
    const box = s.limit ? intersectBox(rectFrom(s.start, p), s.limit) : rectFrom(s.start, p);
    if (!box || !bigEnough(box)) return;
    if (s.kind === "figure") onDrawFigure(box, s.parentId!);
    else onDraw(box);
  };

  const onClickCapture = (e: MouseEvent) => {
    if (!swallowClick.current) return;
    swallowClick.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  // Esc 로 끌던 것 취소 · 창을 벗어나면(탭 전환 등) 끌던 것 버리기 · 고른 박스를 Delete/Backspace 로 지우기
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && session.current?.moved) {
        e.preventDefault();
        cancel();
        return;
      }
      if ((e.key !== "Delete" && e.key !== "Backspace") || !activeId || session.current) return;
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      // 이 쪽의 박스일 때만 — 쪽마다 이 층이 하나씩 있다
      if (problems.some((p) => p.id === activeId)) {
        e.preventDefault();
        onDeleteProblem(activeId);
      } else if (problems.some((p) => p.figures.some((f) => f.id === activeId))) {
        e.preventDefault();
        onDeleteFigure(activeId);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", cancel);
    };
    // cancel 은 ref·setState 만 쓴다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, problems, onDeleteProblem, onDeleteFigure]);

  // 작은 박스가 위에 오게(큰 박스에 가려 못 누르는 일이 없게)
  const ordered = [...problems].sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
  const shown = (target: BoxTarget, box: NormBox) => (live && live.target.kind === target.kind && live.target.id === target.id ? live.box : box);
  const figureMode = drawMode === "figure";

  return (
    <div
      ref={layer}
      className="absolute inset-0 isolate select-none md:cursor-crosshair"
      style={cursor ? { cursor } : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={cancel}
      onLostPointerCapture={(e) => {
        if (session.current?.moved && session.current.pointer === e.pointerId) cancel();
      }}
      onClickCapture={onClickCapture}
      onClick={(e) => e.target === e.currentTarget && onActivate(null)}
    >
      {ordered.map((p) => {
        const n = numbers.get(p.id);
        const active = activeId === p.id;
        const box = shown({ kind: "problem", id: p.id }, p.box);
        return (
          <div key={p.id} className="group absolute" style={pct(box)}>
            <button
              type="button"
              data-part="body"
              data-kind="problem"
              data-id={p.id}
              aria-label={p.included ? CHECK.boxIncluded(n ?? 0) : CHECK.boxExcluded}
              onClick={() => onActivate(p.id)}
              onFocus={() => onActivate(p.id)}
              className={`absolute inset-0 border-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${bodyCursor(active, figureMode)} ${
                p.included
                  ? `border-sky-600 bg-sky-500/[0.06] hover:bg-sky-500/[0.12] ${active ? RING.problem : ""}`
                  : `border-dashed border-zinc-500 hover:bg-zinc-500/[0.07] ${active ? RING.off : ""}`
              }`}
            />
            <Tag tone={p.included ? "problem" : "off"}>{p.included ? n : CHECK_EDIT.tagOut}</Tag>
            <EditHandles kind="problem" id={p.id} tone={p.included ? "problem" : "off"} active={active} />
            {active && (
              <BoxToolbar
                key={p.id}
                kind="problem"
                id={p.id}
                box={box}
                layer={layerSize}
                included={p.included}
                onToggle={() => onToggle(p.id)}
                onDelete={() => onDeleteProblem(p.id)}
                deleteLabel={CHECK_EDIT.toolDelete}
              />
            )}
          </div>
        );
      })}
      {ordered.flatMap((p) =>
        p.figures.map((f) => {
          const active = activeId === f.id;
          const box = shown({ kind: "figure", id: f.id }, f.box);
          // 뺀 문제 안의 그림은 변환되지 않는다 — 50% 투명으로 보여 준다
          const dim = p.included ? "" : "opacity-50";
          return (
            <div key={f.id} className="group absolute" style={pct(box)}>
              <button
                type="button"
                data-part="body"
                data-kind="figure"
                data-id={f.id}
                aria-label={CHECK.figureBox}
                onClick={() => onActivate(f.id)}
                onFocus={() => onActivate(f.id)}
                className={`absolute inset-0 border-2 border-emerald-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${bodyCursor(active, false)} ${dim} ${
                  p.included ? "hover:bg-emerald-500/[0.08]" : ""
                } ${active ? RING.figure : ""}`}
              />
              <span className={dim}>
                <Tag tone="figure">{CHECK.tagFigure}</Tag>
              </span>
              <EditHandles kind="figure" id={f.id} tone="figure" active={active} />
              {active && (
                <BoxToolbar
                  key={f.id}
                  kind="figure"
                  id={f.id}
                  box={box}
                  layer={layerSize}
                  onDelete={() => onDeleteFigure(f.id)}
                  deleteLabel={CHECK_EDIT.toolDeleteFigure}
                />
              )}
            </div>
          );
        }),
      )}
      {draft && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute border-2 border-dashed ${
            draft.kind === "figure" ? "border-emerald-600 bg-emerald-500/[0.08]" : "border-sky-600 bg-sky-500/[0.08]"
          }`}
          style={pct(draft.box)}
        />
      )}
    </div>
  );
}

/** 몸통 커서 — 고른 박스는 옮길 수 있다는 표시(마우스·펜), 그 밖은 누르는 손 모양. 그림 모드에서 문제 박스 안은 그리기 십자 */
function bodyCursor(active: boolean, drawFigureInside: boolean): string {
  if (drawFigureInside) return "cursor-pointer pointer-fine:cursor-crosshair";
  return active ? "cursor-pointer pointer-fine:cursor-move" : "cursor-pointer";
}

/** 번호표 — 박스 밖 왼쪽 위(테두리 바깥 끝에 맞춘다), 높이 20px */
function Tag({ tone, children }: { tone: "problem" | "figure" | "off"; children: React.ReactNode }) {
  const bg = tone === "problem" ? "bg-sky-700" : tone === "figure" ? "bg-emerald-700" : "bg-zinc-500";
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute -left-0.5 top-0 flex h-5 min-w-5 -translate-y-full items-center justify-center px-1.5 text-[11px] font-semibold leading-none text-white tabular-nums ${bg}`}
    >
      {children}
    </span>
  );
}

/**
 * 손잡이 자리 — 10×10 네모의 중심이 2px 테두리 선의 한가운데(바깥 끝에서 1px 안)에 오게 한다(-4px).
 * 눈에 보이는 것보다 넓은 누름 면적은 before 로 둔다.
 */
const HANDLE_POS: Record<Handle, string> = {
  nw: "-left-1 -top-1",
  n: "left-1/2 -top-1 -translate-x-1/2",
  ne: "-right-1 -top-1",
  e: "-right-1 top-1/2 -translate-y-1/2",
  se: "-bottom-1 -right-1",
  s: "-bottom-1 left-1/2 -translate-x-1/2",
  sw: "-bottom-1 -left-1",
  w: "-left-1 top-1/2 -translate-y-1/2",
};
const HANDLE_CURSOR: Record<Handle, string> = {
  nw: "cursor-nwse-resize",
  se: "cursor-nwse-resize",
  ne: "cursor-nesw-resize",
  sw: "cursor-nesw-resize",
  n: "cursor-ns-resize",
  s: "cursor-ns-resize",
  e: "cursor-ew-resize",
  w: "cursor-ew-resize",
};

/**
 * 크기 조절 손잡이 8개 — 10×10 직각 흰 면 + 1.5px 테두리(번호표와 같은 색). 마우스를 올렸거나 고른 박스에만 보인다.
 * touch-action: none 은 여기와 도구줄의 옮기기 손잡이에만 있다 — 그것을 끌 때만 화면이 스크롤되지 않는다.
 */
function EditHandles({ kind, id, tone, active }: { kind: "problem" | "figure"; id: string; tone: "problem" | "figure" | "off"; active: boolean }) {
  const border = tone === "problem" ? "border-sky-700" : tone === "figure" ? "border-emerald-700" : "border-zinc-500";
  return (
    <>
      {HANDLES.map((h) => (
        <span
          key={h}
          aria-hidden="true"
          data-part="handle"
          data-handle={h}
          data-kind={kind}
          data-id={id}
          className={`absolute z-30 box-border h-2.5 w-2.5 touch-none border-[1.5px] bg-white before:absolute before:-inset-2 pointer-coarse:before:-inset-3 ${border} ${HANDLE_POS[h]} ${HANDLE_CURSOR[h]} ${
            active ? "opacity-100" : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100"
          }`}
        />
      ))}
    </>
  );
}

/**
 * 고른 박스 위의 작은 도구줄 하나 — [빼기/넣기] [지우기], 손가락 화면은 맨 앞에 옮기기 손잡이(누른 채 끌면 박스가 옮겨진다).
 * 박스 오른쪽 위, 번호표 줄 위에 두고, 쪽 위쪽 가장자리라 공간이 모자라면 박스 아래에 둔다.
 * 쪽 왼쪽 밖으로 나가지 않게 가로로 밀어 준다. 손잡이(z-30)의 누름 면적과 겹치지 않도록 그 바깥에 띄운다.
 */
function BoxToolbar({
  kind,
  id,
  box,
  layer,
  included,
  onToggle,
  onDelete,
  deleteLabel,
}: {
  kind: "problem" | "figure";
  id: string;
  box: NormBox;
  layer: { w: number; h: number };
  /** 문제 박스만 */
  included?: boolean;
  onToggle?: () => void;
  onDelete: () => void;
  deleteLabel: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);
  const [on, setOn] = useState(false);
  const right = (box.x + box.w) * layer.w;
  const below = layer.h > 0 && box.y * layer.h < TOOLBAR_ROOM_PX;

  // 오른쪽 끝을 박스에 맞추면 좁은 박스가 쪽 왼쪽 밖으로 나가는 만큼만 오른쪽으로 민다
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setShift(Math.max(0, Math.min(el.offsetWidth - right, layer.w - right)));
  }, [right, layer.w, included]);
  // 나타날 때만 120ms 로 흐리게 → 선명하게(움직임 줄이기 설정이면 바로)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setOn(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  const button = "flex h-full cursor-pointer items-center gap-1 px-2.5 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)] pointer-coarse:px-3";
  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={CHECK_EDIT.boxTools}
      data-part="tool"
      data-kind={kind}
      data-id={id}
      style={{ right: -shift }}
      className={`absolute z-20 flex h-7 items-stretch overflow-hidden whitespace-nowrap rounded-md border border-zinc-200 bg-white text-[13px] text-zinc-700 shadow-[0_2px_8px_rgba(24,24,27,0.12)] transition-opacity duration-[120ms] motion-reduce:transition-none pointer-coarse:h-9 ${
        below ? "top-[calc(100%+14px)] pointer-coarse:top-[calc(100%+18px)]" : "-top-[26px] -translate-y-full"
      } ${on ? "opacity-100" : "opacity-0"}`}
    >
      <span
        role="img"
        aria-label={CHECK_EDIT.grip}
        title={CHECK_EDIT.grip}
        data-part="grip"
        data-kind={kind}
        data-id={id}
        className="hidden w-9 touch-none cursor-move items-center justify-center text-zinc-600 pointer-coarse:flex"
      >
        <MoveIcon size={15} />
      </span>
      {kind === "problem" && (
        <button type="button" onClick={onToggle} className={`${button} pointer-coarse:border-l pointer-coarse:border-zinc-100`}>
          {included ? <MinusCircleIcon size={15} /> : <PlusCircleIcon size={15} />}
          {included ? CHECK_EDIT.toolOut : CHECK_EDIT.toolIn}
        </button>
      )}
      <button
        type="button"
        onClick={onDelete}
        className={`${button} ${kind === "problem" ? "border-l border-zinc-100" : "pointer-coarse:border-l pointer-coarse:border-zinc-100"}`}
      >
        <TrashIcon size={15} />
        {deleteLabel}
      </button>
    </div>
  );
}
