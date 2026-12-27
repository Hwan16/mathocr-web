"use client";

// 정답 한꺼번에 넣기의 [수식 넣기] 패널(12-26 재시험 피드백) — 정답 줄(AnswerRow)의 수식 모드와 같은 입력 칸 + 12개 버튼 + 바로 옆 미리보기 + 안내.
// 수식을 sqrt(2) 처럼 외워 쓰지 않아도 버튼으로 만들어 [넣기]를 누르면 한꺼번에 넣기 입력 칸의 커서 자리에 들어간다.
// 이 컴포넌트는 수식을 만들어 건네는 데까지만 맡는다 — 어디에 어떻게 넣는지(공백 빼기·앞뒤 띄우기·5천 자·넣은 자리 기억)는
// AnswerBulk 와 lib/web-convert/answers.ts(insertFormulaAt·checkBulkFormula) 다.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { FORMULA_MAX_LENGTH } from "@/lib/answer-formula";
import { applyPalette, PALETTE_KEYS, type PaletteAction } from "@/lib/web-convert/answer-palette";
import { checkBulkFormula } from "@/lib/web-convert/answers";
import { ANSWERS } from "@/lib/web-convert/copy";
import { renderLatex } from "./AnswerRow";
import { button, focus } from "./ui";

export interface FormulaPanelProps {
  /** 만든 수식(공백을 뺀 글)을 입력 칸에 넣는다. 넣지 못하면 false(입력 칸이 가득 참) — 패널은 그대로 열어 둔다 */
  onInsert: (formula: string) => boolean;
  onClose: () => void;
  /** 패널 입력 칸에 초점이 들어가고 나갈 때 — 아래 받기 막대가 휴대폰 키보드 위에서 패널을 가리지 않게 */
  onTyping: (typing: boolean) => void;
}

// 정답 줄(AnswerRow)의 입력 칸과 같은 모양
const FIELD = "flex min-w-0 items-center rounded-lg border border-zinc-300 bg-white focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent-border)]";

/** 버튼을 눌러도 입력 칸의 초점·커서를 잃지 않게(휴대폰 키보드가 내려가지 않는다) */
const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();

export default function FormulaPanel({ onInsert, onClose, onTyping }: FormulaPanelProps) {
  const [text, setText] = useState("");
  const [full, setFull] = useState(false);
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const onTypingRef = useRef(onTyping);
  onTypingRef.current = onTyping;

  const check = useMemo(() => checkBulkFormula(text), [text]);
  // 쉼표가 든 수식은 읽히지만 넣을 수 없다(입력 칸에서 쉼표로 갈라진다) — 미리보기는 보여 주되 [넣기]를 막고 안내한다
  const blocked = !check.ok && !check.empty && check.separator === true;
  const previewLatex = check.ok ? check.latex : !check.empty && check.separator ? check.latex : null;
  const html = useMemo(() => (previewLatex !== null ? renderLatex(previewLatex) : null), [previewLatex]);

  useEffect(() => {
    // 열리면 바로 입력 칸에 커서 — 버튼을 먼저 누르든 직접 치든
    const input = inputRef.current;
    input?.focus();
    // '입력 중'(아래 받기 막대 숨김)은 초점 이벤트로도 켜지지만, 개발 모드는 효과를 두 번 돌려 아래 정리(끄기)가 한 번 끼어들고
    // 초점은 이미 있어 다시 켜지지 않는다 — 그래서 열릴 때 직접 켠다
    if (input && document.activeElement === input) onTypingRef.current(true);
    let timer: number | undefined;
    // 휴대폰: 키보드가 올라오면 패널이 가려질 수 있다 — 키보드 애니메이션이 끝난 뒤(0.3초) 패널이 화면 위쪽(키보드에서 먼 쪽)에 오게 옮긴다(정답 줄의 reveal 과 같다)
    if (typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches) {
      timer = window.setTimeout(() => {
        if (document.activeElement === inputRef.current) rootRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      }, 300);
    }
    return () => {
      window.clearTimeout(timer);
      // 입력 칸에 초점이 있는 채 패널이 사라져도 '입력 중' 표시가 남아 받기 막대가 숨은 채로 있지 않게
      onTypingRef.current(false);
    };
  }, []);

  function press(action: PaletteAction) {
    const el = inputRef.current;
    if (!el) return;
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? start;
    const result = applyPalette(action, text, start, end, FORMULA_MAX_LENGTH);
    if (!result) return;
    setText(result.text);
    setFull(false);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(result.caret, result.caret);
    });
  }

  const insert = () => {
    if (!check.ok) return;
    if (!onInsert(check.piece)) setFull(true);
  };

  const errId = `${id}-err`;
  const showError = !check.ok && !check.empty && check.message !== null;
  const atMax = text.length >= FORMULA_MAX_LENGTH;

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label={ANSWERS.bulkFormulaOpen}
      data-bulk-formula-panel=""
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
      className="mt-3 scroll-mt-[72px] rounded-lg border border-zinc-200 bg-zinc-50 p-3"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className={`${FIELD} min-w-[200px] basis-full pr-1.5 md:w-[280px] md:flex-none md:basis-auto`}>
          <input
            ref={inputRef}
            data-bulk-formula-input=""
            type="text"
            value={text}
            maxLength={FORMULA_MAX_LENGTH}
            placeholder={ANSWERS.formulaPlaceholder}
            aria-label={ANSWERS.bulkFormulaInputAria}
            aria-invalid={showError || blocked ? true : undefined}
            aria-describedby={showError || blocked ? errId : undefined}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            onChange={(event) => {
              setText(event.target.value);
              setFull(false);
            }}
            onFocus={() => onTyping(true)}
            onBlur={() => onTyping(false)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                insert();
              }
            }}
            className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-base text-zinc-900 outline-none placeholder:text-zinc-400 md:text-[15px]"
          />
        </div>

        <span aria-label={ANSWERS.formulaPreviewAria} className="flex min-h-9 min-w-0 flex-1 basis-full items-center gap-2 md:basis-auto">
          {previewLatex !== null ? (
            <>
              <span aria-hidden="true" className="shrink-0 text-zinc-400">
                →
              </span>
              {html ? (
                // 분수처럼 줄 높이를 넘는 수식이 세로 스크롤 화살표를 만들지 않게 가로만 스크롤한다
                <span className="min-w-0 overflow-x-auto overflow-y-hidden py-1.5 text-[18px] text-zinc-900" dangerouslySetInnerHTML={{ __html: html }} />
              ) : (
                <span className="min-w-0 truncate font-mono text-[13px] text-zinc-600">{previewLatex}</span>
              )}
            </>
          ) : (
            !check.ok && !check.empty && <span className="text-[13px] text-zinc-500">{ANSWERS.formulaPending}</span>
          )}
        </span>
      </div>

      {showError && !check.ok && !check.empty && (
        <p id={errId} className="mt-2 text-[13px] leading-5 text-zinc-600">
          {check.message}
        </p>
      )}
      {blocked && (
        <p id={errId} className="mt-2 text-[13px] leading-5 text-zinc-600">
          {ANSWERS.bulkFormulaSeparator}
        </p>
      )}

      <div role="group" aria-label={ANSWERS.paletteAria} className="mt-2.5 grid grid-cols-6 gap-1.5 md:max-w-[440px]">
        {PALETTE_KEYS.map((key) => (
          <button
            key={key.action}
            type="button"
            aria-label={key.name}
            onMouseDown={keepFocus}
            onClick={() => press(key.action)}
            className={`h-11 rounded-md border border-zinc-200 bg-white text-[15px] leading-none text-zinc-800 hover:bg-zinc-100 ${focus}`}
          >
            {key.label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-[13px] leading-5 text-zinc-500">{ANSWERS.formulaHelp}</p>

      {atMax && <p className="mt-2 text-[13px] leading-5 text-zinc-500">{ANSWERS.formulaMax(FORMULA_MAX_LENGTH)}</p>}
      {full && (
        <p role="alert" className="mt-2 text-[13px] leading-5 text-red-700">
          {ANSWERS.bulkFormulaFull}
        </p>
      )}

      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onMouseDown={keepFocus} onClick={onClose} className={`btn-outline ${button.md}`}>
          {ANSWERS.bulkFormulaClose}
        </button>
        <button type="button" onMouseDown={keepFocus} onClick={insert} disabled={!check.ok} className={`btn-primary ${button.md} ${button.disabledPrimary}`}>
          {ANSWERS.bulkFormulaInsert}
        </button>
      </div>
    </div>
  );
}
