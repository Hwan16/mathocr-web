"use client";

// 문제 한 줄 아래의 정답 칸(§4, 12-26 — 목업 PC_5·PC_5c): "정답 [입력 칸 · 수식 표시] … 객관식 ⇆"
//   객관식  ①~⑤ 다섯 칸 — 누르면 고르고 다시 누르면 지운다(손가락으로 누르기 쉽게 숫자 입력 대신)
//   주관식  글 한 줄(숫자·글자 아무거나, 300자까지)
//   수식    앱 정답 수식 창과 같은 짧은 표기(sqrt(2), 1/2, x^2) + 12개 버튼 + 바로 옆 미리보기(temml)
// 기본 종류는 문제 모양이 정한다(보기가 있으면 객관식, 없거나 사진으로 대신한 문제는 주관식) — 오른쪽 '⇆'와 '수식' 표시로 바꾼다.
// 정답을 쓰는 곳(글→한글 파일 필드)은 lib/web-convert/answers.ts 다. 이 컴포넌트는 입력만 맡는다.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import temml from "temml";
import "temml/dist/Temml-Local.css";
import { FORMULA_MAX_LENGTH } from "@/lib/answer-formula";
import { applyPalette, PALETTE_KEYS, type PaletteAction } from "@/lib/web-convert/answer-palette";
import { checkFormula, circled, MC_NUMBERS, SHORT_ANSWER_MAX, toMcDigit, type AnswerEntry, type AnswerKind } from "@/lib/web-convert/answers";
import { ANSWERS } from "@/lib/web-convert/copy";
import { TEMML_MAX_SIZE } from "@/lib/web-convert/math-options";
import { focus } from "./ui";

export interface AnswerRowProps {
  /** 문제 번호(1부터) */
  number: number;
  entry: AnswerEntry | null;
  /** 건드리지 않았을 때의 종류 */
  defaultKind: AnswerKind;
  onChange: (entry: AnswerEntry | null) => void;
  /** 글 입력 칸에 초점이 들어가거나 나갈 때 — 아래 받기 막대가 입력 칸을 가리지 않게 부르는 쪽이 숨긴다 */
  onTyping?: (typing: boolean) => void;
}

/** 수식(LaTeX) → 화면용 MathML. 결과 표의 수식 미리보기와 한꺼번에 넣기 칩이 같은 것을 쓴다. 그릴 수 없으면 null */
export function renderLatex(latex: string): string | null {
  try {
    return temml.renderToString(latex, { throwOnError: true, maxSize: TEMML_MAX_SIZE });
  } catch {
    return null;
  }
}

const FIELD = "flex min-w-0 items-center rounded-lg border border-zinc-300 bg-white focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent-border)]";

/** 다음 정답 입력 칸으로(Enter) — 객관식 줄은 건너뛴다 */
function focusNextAnswer(from: HTMLElement) {
  const all = Array.from(document.querySelectorAll<HTMLInputElement>("input[data-answer-input]"));
  all[all.indexOf(from as HTMLInputElement) + 1]?.focus();
}

export default function AnswerRow({ number, entry, defaultKind, onChange, onTyping }: AnswerRowProps) {
  const kind = entry?.kind ?? defaultKind;
  const text = entry?.text ?? "";
  const id = useId();
  const rowRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [inside, setInside] = useState(false);
  const typingRef = useRef(false);
  const onTypingRef = useRef(onTyping);
  onTypingRef.current = onTyping;
  const [refocus, setRefocus] = useState(false);
  const kindRef = useRef(kind);
  kindRef.current = kind;

  const setTyping = (value: boolean) => {
    if (typingRef.current === value) return;
    typingRef.current = value;
    onTypingRef.current?.(value);
  };
  // 입력 중에 줄이 사라져도(문제 목록이 바뀜) '입력 중' 표시가 남아 받기 막대가 숨은 채로 있지 않게
  useEffect(() => () => setTyping(false), []);

  /** 아직 아무것도 안 적고 기본 종류면 '건드리지 않음'(null) — 그 밖에는 종류를 기억한다(빈 글이어도) */
  const emit = (nextKind: AnswerKind, nextText: string) => onChange(nextText === "" && nextKind === defaultKind ? null : { kind: nextKind, text: nextText });

  const switchKind = (next: AnswerKind) => {
    if (next === kind) return;
    // 객관식은 1~5 만 가진다 — 다른 글은 비운다. 주관식·수식끼리는 글을 그대로 가져간다
    emit(next, next === "mc" ? (toMcDigit(text) ?? "") : text);
    if (next !== "mc") setRefocus(true);
  };
  useEffect(() => {
    if (refocus && kind !== "mc") {
      inputRef.current?.focus();
      setRefocus(false);
    }
  }, [refocus, kind]);

  const leave = () =>
    setTimeout(() => {
      if (!rowRef.current?.contains(document.activeElement)) setInside(false);
    }, 0);

  const check = useMemo(() => (kind === "formula" ? checkFormula(text) : null), [kind, text]);
  const html = useMemo(() => (check && check.ok ? renderLatex(check.latex) : null), [check]);

  function press(action: PaletteAction) {
    const el = inputRef.current;
    if (!el) return;
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? start;
    const result = applyPalette(action, text, start, end, FORMULA_MAX_LENGTH);
    if (!result) return;
    emit("formula", result.text);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(result.caret, result.caret);
    });
  }

  // 휴대폰: 키보드가 올라오면 입력 칸이 가려질 수 있다 — 키보드 애니메이션이 끝난 뒤(0.3초) 칸이 보이게 옮긴다.
  // 수식은 입력 칸 아래에 미리보기와 버튼 패널이 붙으므로 줄 전체를 화면 위쪽(키보드에서 먼 쪽)에 맞춘다
  const reveal = (el: HTMLElement) => {
    if (typeof window === "undefined" || !window.matchMedia("(pointer: coarse)").matches) return;
    window.setTimeout(() => {
      if (document.activeElement !== el) return;
      if (kindRef.current === "formula" && rowRef.current) rowRef.current.scrollIntoView({ block: "start", behavior: "smooth" });
      else el.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 300);
  };

  const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();
  const base = kind === "mc" ? "mc" : "short";
  const errId = `${id}-err`;
  const showError = !!check && !check.ok && !check.empty;
  const atFormulaMax = kind === "formula" && text.length >= FORMULA_MAX_LENGTH;
  const atShortMax = kind === "short" && text.length >= SHORT_ANSWER_MAX;

  const chip = (
    <button
      type="button"
      onMouseDown={keepFocus}
      onClick={() => switchKind(kind === "formula" ? "short" : "formula")}
      aria-pressed={kind === "formula"}
      aria-label={kind === "formula" ? ANSWERS.formulaChipOn : ANSWERS.formulaChipOff}
      className={`ml-1 shrink-0 rounded-md px-2 py-1 text-[12px] leading-4 font-medium ${
        kind === "formula" ? "bg-[var(--accent-soft)] text-[var(--accent-hover)]" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
      } ${focus}`}
    >
      {ANSWERS.formulaChip}
    </button>
  );

  return (
    <div
      ref={rowRef}
      data-answer={number}
      data-kind={kind}
      onFocus={() => setInside(true)}
      onBlur={leave}
      className="scroll-mt-[72px] bg-white px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {/* 휴대폰은 '정답 … 객관식 ⇆' 한 줄 → 입력 칸 → 미리보기 순으로 쌓는다(order). PC 는 한 줄에 '정답 [칸] 미리보기 … 객관식 ⇆' */}
        <span className="order-1 shrink-0 text-[13px] font-medium text-zinc-600">{ANSWERS.rowLabel}</span>

        {kind === "mc" ? (
          <div role="group" aria-label={ANSWERS.mcGroup(number)} className={`${FIELD} order-3 gap-0.5 py-1 pr-1.5 pl-1 md:order-2`}>
            {MC_NUMBERS.map((n) => {
              const selected = text === String(n);
              return (
                <button
                  key={n}
                  type="button"
                  aria-pressed={selected}
                  aria-label={ANSWERS.mcOption(n)}
                  onClick={() => emit("mc", selected ? "" : String(n))}
                  className={`h-9 w-9 rounded-md text-[18px] leading-none md:h-8 md:w-8 ${selected ? "bg-zinc-900 text-white" : "text-zinc-700 hover:bg-zinc-100"} ${focus}`}
                >
                  {circled(n)}
                </button>
              );
            })}
            {chip}
          </div>
        ) : (
          <div className={`${FIELD} order-3 min-w-[200px] basis-full pr-1.5 md:order-2 md:w-[280px] md:flex-none md:basis-auto`}>
            <input
              ref={inputRef}
              data-answer-input=""
              type="text"
              value={text}
              maxLength={kind === "formula" ? FORMULA_MAX_LENGTH : SHORT_ANSWER_MAX}
              placeholder={kind === "formula" ? ANSWERS.formulaPlaceholder : ANSWERS.shortPlaceholder}
              aria-label={ANSWERS.rowAria(number)}
              aria-invalid={showError ? true : undefined}
              aria-describedby={showError ? errId : undefined}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              onChange={(event) => emit(kind, event.target.value)}
              onFocus={(event) => {
                setTyping(true);
                reveal(event.currentTarget);
              }}
              onBlur={() => setTyping(false)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  focusNextAnswer(event.currentTarget);
                }
              }}
              className="min-w-0 flex-1 bg-transparent px-3 py-2 text-base text-zinc-900 outline-none placeholder:text-zinc-400 md:text-[15px]"
            />
            {chip}
          </div>
        )}

        {kind === "formula" && check && (
          <span aria-label={ANSWERS.formulaPreviewAria} className="order-4 flex min-h-9 min-w-0 flex-1 basis-full items-center gap-2 md:order-3 md:basis-auto">
            {check.ok ? (
              <>
                <span aria-hidden="true" className="shrink-0 text-zinc-400">
                  →
                </span>
                {html ? (
                  // 분수처럼 줄 높이를 넘는 수식이 세로 스크롤 화살표를 만들지 않게 가로만 스크롤한다
                  <span className="min-w-0 overflow-x-auto overflow-y-hidden py-1.5 text-[18px] text-zinc-900" dangerouslySetInnerHTML={{ __html: html }} />
                ) : (
                  <span className="min-w-0 truncate font-mono text-[13px] text-zinc-600">{check.latex}</span>
                )}
              </>
            ) : (
              !check.empty && <span className="text-[13px] text-zinc-500">{ANSWERS.formulaPending}</span>
            )}
          </span>
        )}

        <button
          type="button"
          onMouseDown={keepFocus}
          onClick={() => switchKind(kind === "mc" ? "short" : "mc")}
          aria-label={ANSWERS.kindSwitch(ANSWERS.kinds[base])}
          className={`order-2 -mr-1 ml-auto flex shrink-0 items-center gap-1 rounded-md px-1.5 py-2 text-[13px] leading-5 text-zinc-500 hover:text-zinc-900 md:order-4 ${focus}`}
        >
          {ANSWERS.kinds[base]}
          <span aria-hidden="true">⇆</span>
        </button>
      </div>

      {/* 틀린 곳 안내는 입력 칸 바로 아래 — 버튼 패널 아래로 밀려 안 보이지 않게 */}
      {showError && check && !check.ok && !check.empty && (
        <p id={errId} role={inside ? undefined : "alert"} className={`mt-2 text-[13px] leading-5 ${inside ? "text-zinc-600" : "text-red-700"}`}>
          {check.message}
        </p>
      )}

      {kind === "formula" && inside && (
        <div role="group" aria-label={ANSWERS.paletteAria} className="mt-2.5 rounded-lg border border-zinc-200 bg-zinc-50 p-2.5">
          <div className="grid grid-cols-6 gap-1.5 md:max-w-[440px]">
            {PALETTE_KEYS.map((key) => (
              <button
                key={key.action}
                type="button"
                aria-label={key.name}
                onMouseDown={keepFocus}
                onClick={() => press(key.action)}
                className={`h-10 rounded-md border border-zinc-200 bg-white text-[15px] leading-none text-zinc-800 hover:bg-zinc-100 ${focus}`}
              >
                {key.label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[13px] leading-5 text-zinc-500">{ANSWERS.formulaHelp}</p>
        </div>
      )}

      {(atFormulaMax || atShortMax) && <p className="mt-2 text-[13px] leading-5 text-zinc-500">{atFormulaMax ? ANSWERS.formulaMax(FORMULA_MAX_LENGTH) : ANSWERS.shortMax}</p>}
    </div>
  );
}
