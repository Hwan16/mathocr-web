"use client";

// 미리보기 표 위의 [정답 한꺼번에 넣기] 카드(§4, 12-26 — 목업 PC_5·PC_5b). 12-26 F2 에서 버튼 뒤에 숨겨 두지 않고 처음부터 펼쳐 둔다 —
// 소제목 '정답 한꺼번에 넣기' 아래에 안내·입력 칸·미리보기 칩·[N문제에 넣기]가 모두 보인다.
// 붙여 넣은 글을 1번부터 차례로(또는 '1번 ③' 같은 번호표대로) 읽어 문제에 나눠 넣는다.
// 넣기 전에 읽은 결과를 칩('1 ⑤ 2 ① …')으로 먼저 보여 주어 잘못 읽힌 것을 알아챌 수 있게 한다. 띄우지 않고 쓴 수식 꼴(sqrt(2)·3/4·x^2)은
// 한 칸 수식 입력과 같은 해석기로 읽어 수식 정답으로 넣고, 칩에도 결과 표의 수식 미리보기와 같은 렌더러로 수식 모양을 보여 준다.
// 12-26 재시험 피드백: 수식을 외워 쓰게 하지 않고 [수식 넣기] 패널(FormulaPanel — 정답 줄과 같은 수식 입력기)로 만든 수식을 입력 칸의
// 커서 자리에 넣는다. 패널로 넣은 조각은 '넣은 자리'(FormulaMark)를 기억해 수식 꼴 판정과 상관없이 수식으로 읽는다 — 화면에 표시를 남기지 않는다.
// 읽는 규칙은 lib/web-convert/answers.ts 다.

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  applyBulk,
  bulkNote,
  checkFormula,
  circled,
  clampBulkInput,
  countOverwritten,
  insertFormulaAt,
  parseBulkWithMarks,
  shiftMarks,
  shiftMarksByEdit,
  type AnswerEntry,
  type AnswerKind,
  type AnswerList,
  type FormulaMark,
} from "@/lib/web-convert/answers";
import { ANSWERS } from "@/lib/web-convert/copy";
import { renderLatex } from "./AnswerRow";
import FormulaPanel from "./FormulaPanel";
import { button, surface, text } from "./ui";

export interface AnswerBulkProps {
  /** 문제 수(문서 순서) */
  count: number;
  /** 지금 들어 있는 정답 */
  answers: AnswerList;
  /** 건드리지 않았을 때의 종류(문제마다) */
  defaults: readonly AnswerKind[];
  /** 읽은 값을 한꺼번에 넣는다 */
  onApply: (updates: Array<{ idx: number; entry: AnswerEntry }>) => void;
  /** 정답을 넣은 문제 수 — 카드 오른쪽 '3/12문제' */
  filled: number;
  /** 입력 칸에 초점이 들어가고 나갈 때 — 아래 받기 막대(이제 두 줄)가 휴대폰 키보드 위에서 입력 칸을 가리지 않게 부르는 쪽이 막대를 숨긴다 */
  onTyping?: (typing: boolean) => void;
}

/** 칩 안의 값 — 객관식은 ①~⑤, 수식은 수식 모양(렌더가 안 되면 쓴 글), 주관식은 글 */
function ChipValue({ entry }: { entry: AnswerEntry }) {
  const frame = "border-l border-zinc-300 py-1 pr-2 pl-2";
  if (entry.kind === "mc") return <span className={`${frame} text-[15px]`}>{circled(Number(entry.text))}</span>;
  if (entry.kind === "formula") {
    const check = checkFormula(entry.text);
    const html = check.ok ? renderLatex(check.latex) : null;
    // 분수처럼 줄 높이를 넘는 수식이 세로 스크롤을 만들지 않게 가로만 스크롤한다(결과 표의 수식 미리보기와 같은 처리)
    if (html) return <span title={entry.text} className={`${frame} max-w-[12rem] overflow-x-auto overflow-y-hidden text-[16px] text-zinc-900`} dangerouslySetInnerHTML={{ __html: html }} />;
  }
  return <span className={`${frame} max-w-[10rem] truncate`}>{entry.text}</span>;
}

export default function AnswerBulk({ count, answers, defaults, onApply, filled, onTyping }: AnswerBulkProps) {
  const [input, setInput] = useState("");
  // 입력 중에 카드가 사라져도(문제 목록이 바뀜) '입력 중' 표시가 남아 받기 막대가 숨은 채로 있지 않게 — AnswerRow 와 같은 처리
  const onTypingRef = useRef(onTyping);
  onTypingRef.current = onTyping;
  const typingRef = useRef(false);
  const setTyping = (value: boolean) => {
    if (typingRef.current === value) return;
    typingRef.current = value;
    onTypingRef.current?.(value);
  };
  useEffect(() => () => setTyping(false), []);
  // 5천 자에서 잘렸는가(12-26 B7) — 입력이 다시 한도 안으로 줄면 사라진다
  const [truncated, setTruncated] = useState(false);
  // [수식 넣기] 패널 — 12-26 재시험 피드백. marks = 패널로 넣은 수식 조각이 입력 칸 글의 어디에 있는가(글을 고치면 따라 옮기고, 고친 조각은 버린다)
  const [panelOpen, setPanelOpen] = useState(false);
  const [marks, setMarks] = useState<FormulaMark[]>([]);
  const panelId = useId();
  const areaRef = useRef<HTMLTextAreaElement>(null);
  /** 입력 칸의 마지막 커서·선택 영역 — 한 번도 커서를 둔 적 없으면 null(수식은 맨 끝에 들어간다) */
  const selRef = useRef<{ start: number; end: number } | null>(null);
  const remember = (el: HTMLTextAreaElement) => {
    selRef.current = { start: el.selectionStart, end: el.selectionEnd };
  };

  const read = useMemo(() => parseBulkWithMarks(input, count, marks), [input, count, marks]);
  const parse = read.parse;
  const updates = useMemo(() => applyBulk(answers, defaults, parse.assigned, read.forced), [answers, defaults, parse.assigned, read.forced]);
  const overwritten = useMemo(() => countOverwritten(answers, updates), [updates, answers]);
  const note = useMemo(() => bulkNote(parse, updates, count, overwritten, ANSWERS), [parse, updates, count, overwritten]);

  /** 입력을 비운다 — [취소]·넣은 뒤. 넣은 수식 조각의 기억과 열려 있던 패널도 함께 닫는다 */
  const reset = () => {
    setInput("");
    setTruncated(false);
    setMarks([]);
    setPanelOpen(false);
    selRef.current = null;
  };
  /** 입력 칸으로 초점을 돌린다 — caret 이 있으면 그 자리에, null 이면 마지막 커서(없으면 맨 끝)에 */
  const focusArea = (caret: number | null) => {
    requestAnimationFrame(() => {
      const el = areaRef.current;
      if (!el) return;
      el.focus();
      // 이미 초점이 있었으면 onFocus 가 불리지 않는다 — 패널이 닫히며 끈 '입력 중'을 다시 켠다(휴대폰에서 받기 막대가 키보드 위로 올라오지 않게)
      if (document.activeElement === el) setTyping(true);
      const at = caret !== null ? { start: caret, end: caret } : (selRef.current ?? { start: el.value.length, end: el.value.length });
      el.setSelectionRange(Math.min(at.start, el.value.length), Math.min(at.end, el.value.length));
    });
  };
  /** 패널이 알리는 '입력 중' — 패널이 닫힐 때 입력 칸에 초점이 남아 있으면(패널이 열린 채 입력 칸을 눌러 커서를 옮긴 뒤 [닫기]) 끄지 않는다 */
  const panelTyping = (value: boolean) => setTyping(value || document.activeElement === areaRef.current);
  const closePanel = () => {
    setPanelOpen(false);
    focusArea(null);
  };
  /** 패널의 수식을 입력 칸의 커서 자리(선택 영역이 있으면 그 부분을 바꿔)에 넣는다. 5천 자를 넘게 되면 넣지 않고 false */
  const insertFormula = (formula: string): boolean => {
    const at = selRef.current ?? { start: input.length, end: input.length };
    const result = insertFormulaAt(input, at.start, at.end, formula);
    if (!result) return false;
    setMarks((prev) => [...shiftMarksByEdit(prev, result.edit), result.mark]);
    setInput(result.text);
    setTruncated(false);
    setPanelOpen(false);
    selRef.current = { start: result.caret, end: result.caret };
    focusArea(result.caret);
    return true;
  };
  const apply = () => {
    if (updates.length === 0) return;
    onApply(updates);
    reset();
  };

  return (
    <section aria-labelledby="wc-bulk-title" className={`${surface.card} p-4 md:p-5`}>
      <div className="flex items-baseline justify-between gap-4">
        <h4 id="wc-bulk-title" className={text.cardTitle}>
          {ANSWERS.bulkOpen}
        </h4>
        {filled > 0 && <span className="shrink-0 text-[13px] text-zinc-500 tabular-nums">{ANSWERS.filled(filled, count)}</span>}
      </div>
      <p className="mt-1 text-sm leading-6 text-zinc-700">{ANSWERS.info}</p>

      <div className="mt-4 border-t border-zinc-200 pt-4">
        <p className="text-sm font-medium text-zinc-900">{ANSWERS.bulkTitle}</p>
        <p className="mt-1 text-[13px] leading-5 text-zinc-600">{ANSWERS.bulkHint}</p>
        <p className="text-[13px] leading-5 text-zinc-600">{ANSWERS.bulkFormulaHint}</p>
        <textarea
          ref={areaRef}
          value={input}
          onChange={(event) => {
            const clamped = clampBulkInput(event.target.value);
            // 넣은 수식 조각의 자리를 바뀐 글에 맞춰 옮긴다(고친 조각은 버려 평소 규칙으로 돌아간다).
            // 편집 직후 커서(selectionStart)로 실제 편집 자리를 알아 같은 글이 되풀이돼도('3 3') 엉뚱한 조각을 옮기지 않는다
            const caret = event.target.selectionStart;
            setMarks((prev) => shiftMarks(prev, input, clamped.text, caret));
            setInput(clamped.text);
            setTruncated(clamped.truncated);
            remember(event.currentTarget);
          }}
          onSelect={(event) => remember(event.currentTarget)}
          onFocus={() => setTyping(true)}
          onBlur={() => setTyping(false)}
          rows={3}
          aria-label={ANSWERS.bulkAria}
          placeholder={ANSWERS.bulkPlaceholder}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className={`mt-3 block w-full resize-y rounded-lg border border-zinc-300 bg-white px-3 py-2.5 text-base leading-6 text-zinc-900 placeholder:text-zinc-400 md:text-[15px] focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-border)]`}
        />

        {/* 수식은 외워 쓰지 않고 버튼으로 — 누르기 직전의 커서·선택 영역이 그대로 남도록 입력 칸의 초점을 뺏지 않는다 */}
        <div className="mt-3">
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => (panelOpen ? closePanel() : setPanelOpen(true))}
            aria-expanded={panelOpen}
            aria-controls={panelId}
            className={`btn-outline ${button.md}`}
          >
            {ANSWERS.bulkFormulaOpen}
          </button>
        </div>
        {panelOpen && (
          <div id={panelId}>
            <FormulaPanel onInsert={insertFormula} onClose={closePanel} onTyping={panelTyping} />
          </div>
        )}

        {updates.length > 0 && (
          <ul aria-label={ANSWERS.bulkTitle} className="mt-3 flex flex-wrap gap-1.5">
            {updates.map(({ idx, entry }) => (
              <li key={idx} className="inline-flex items-center rounded-md bg-zinc-100 text-[13px] leading-5 text-zinc-800">
                <span className="px-2 py-1 text-zinc-500 tabular-nums">{idx + 1}</span>
                <ChipValue entry={entry} />
              </li>
            ))}
          </ul>
        )}

        {(note || truncated) && (
          <p role="status" className="mt-3 text-[13px] leading-5 text-zinc-600">
            {[truncated ? ANSWERS.bulkTooLong : "", note].filter(Boolean).join(" ")}
          </p>
        )}

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          {/* 입력이 있을 때만 — 누르면 입력을 비운다 */}
          {input !== "" && (
            <button type="button" onClick={reset} className={`btn-outline ${button.md}`}>
              {ANSWERS.bulkCancel}
            </button>
          )}
          <button type="button" onClick={apply} disabled={updates.length === 0} className={`btn-primary ${button.md} ${button.disabledPrimary}`}>
            {updates.length > 0 ? ANSWERS.bulkApply(updates.length) : ANSWERS.bulkApply(count)}
          </button>
        </div>
      </div>
    </section>
  );
}
