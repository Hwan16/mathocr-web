"use client";

// 변환 결과 미리보기 — 표 하나(방향서 §5-9). 문제마다 따로 카드를 두르지 않고, 한 표 안에서 줄로만 나눈다.
//   PC     번호 | 원본 | 변환 결과 세 칸(머리줄 있음)
//   휴대폰  번호 줄(오른쪽에 변환됨 표시) → 원본 → 변환 결과로 쌓는다
// 변환에 실패한 문제는 한글 파일에 원본 그림으로 들어간다 — 줄에 이유를 적고, 정산이 확인됐으면 '크레딧 반환됨'.
// 수식은 FirstProblem(내 파일함 첫 문제 미리보기와 같은 그림 도구)이 그린다.

import FirstProblem from "@/components/file-box/FirstProblem";
import type { FlowItem } from "@/lib/web-convert/browser/conversion-flow";
import { defaultAnswerKind, filledCount, type AnswerEntry, type AnswerKind, type AnswerList } from "@/lib/web-convert/answers";
import { RESULT } from "@/lib/web-convert/copy";
import AnswerBulk from "./AnswerBulk";
import AnswerRow from "./AnswerRow";
import type { ProblemView } from "./ProblemRow";
import { AlertIcon, CheckIcon } from "./icons";
import { text } from "./ui";

export interface RowNote {
  /** 줄 안에 적는 문장(한글 파일에 원본 그림으로 들어갔다는 이유 등) */
  text: string | null;
  /** 정산이 확인되어 크레딧이 돌아갔다고 말할 수 있는 실패 줄 */
  refunded: boolean;
}

/** 정답 입력(§4) — 없으면 미리보기만 보인다 */
export interface AnswerInput {
  list: AnswerList;
  set: (idx: number, entry: AnswerEntry | null) => void;
  setMany: (updates: Array<{ idx: number; entry: AnswerEntry | null }>) => void;
  /** 글 입력 칸에 초점이 들어가고 나갈 때 — 받기 막대가 입력 칸을 가리지 않게 숨기려고 */
  onTyping: (typing: boolean) => void;
}

const COLS = "md:grid md:grid-cols-[56px_minmax(0,1fr)_minmax(0,1fr)]";

/** 건드리지 않았을 때의 정답 종류 — 보기가 있는 문제는 객관식, 없거나 한글 변환에 실패해 사진으로 들어간 문제는 주관식(앱과 같은 규칙) */
const kindOf = (item: FlowItem): AnswerKind => (item.state === "ok" ? defaultAnswerKind(item.problem) : "short");

export default function PreviewTable({
  views,
  items,
  noteFor,
  answers,
}: {
  views: readonly ProblemView[];
  items: readonly FlowItem[];
  noteFor: (item: FlowItem) => RowNote;
  answers?: AnswerInput;
}) {
  const defaults = items.map(kindOf);
  return (
    <section aria-labelledby="wc-preview-title" className="mt-12">
      <div className="flex items-baseline justify-between gap-4">
        <h3 id="wc-preview-title" className={text.section}>
          {RESULT.previewTitle}
        </h3>
        <p className={`hidden md:block ${text.small}`}>{RESULT.caption}</p>
      </div>
      <p className={`mt-1 md:hidden ${text.small}`}>{RESULT.caption}</p>

      {answers && (
        <div className="mt-4">
          <AnswerBulk count={items.length} answers={answers.list} defaults={defaults} onApply={answers.setMany} filled={filledCount(answers.list)} onTyping={answers.onTyping} />
        </div>
      )}

      <div className="mt-4 overflow-hidden rounded-xl border border-zinc-200 bg-white">
        <div className={`hidden bg-zinc-50 text-[12px] font-medium text-zinc-500 ${COLS}`} aria-hidden="true">
          <span className="px-4 py-2.5 whitespace-nowrap">{RESULT.numberHead}</span>
          <span className="border-l border-zinc-200 px-4 py-2.5">{RESULT.original}</span>
          <span className="border-l border-zinc-200 px-4 py-2.5">{RESULT.converted}</span>
        </div>
        <ul className="divide-y divide-zinc-200 md:border-t md:border-zinc-200">
          {views.map((view, i) => (
            <Row key={view.number} view={view} item={items[i]} note={noteFor(items[i])} answers={answers} defaultKind={defaults[i]} index={i} />
          ))}
        </ul>
      </div>
    </section>
  );
}

function Row({
  view,
  item,
  note,
  answers,
  defaultKind,
  index,
}: {
  view: ProblemView;
  item: FlowItem;
  note: RowNote;
  answers?: AnswerInput;
  defaultKind: AnswerKind;
  index: number;
}) {
  const ok = item.state === "ok";
  return (
    <li data-problem={view.number} data-state={item.state} className={COLS}>
      {/* 휴대폰 — 번호 줄. 오른쪽에 변환됨 / 크레딧 반환됨 */}
      <div className="flex items-center justify-between px-4 pt-4 md:hidden">
        <span className="flex items-center gap-1.5 text-[15px] font-semibold text-zinc-900 tabular-nums">
          {RESULT.problem(view.number)}
          {!ok && <AlertIcon size={14} className="text-red-700" />}
        </span>
        {ok ? (
          <span className="flex items-center gap-1 text-[12px] font-medium text-emerald-700">
            <CheckIcon size={13} />
            {RESULT.rowOk}
          </span>
        ) : (
          note.refunded && <span className="text-[13px] text-zinc-600">{RESULT.refunded}</span>
        )}
      </div>
      {/* PC — 번호 칸 */}
      <div className="hidden flex-col items-start gap-1.5 px-4 pt-4 text-[15px] font-semibold text-zinc-900 tabular-nums md:flex">
        <span>
          {view.number}
          <span className="sr-only">번</span>
        </span>
        {ok ? (
          <span className="text-emerald-700">
            <CheckIcon size={13} />
            <span className="sr-only">{RESULT.rowOk}</span>
          </span>
        ) : (
          <span className="text-red-700">
            <AlertIcon size={14} />
          </span>
        )}
      </div>

      <div className="min-w-0 bg-zinc-50 px-4 py-4 md:border-l md:border-zinc-200">
        <p className={`mb-2 md:hidden ${text.small}`}>{RESULT.original}</p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={view.originalUrl} alt={RESULT.originalAlt(view.number)} className="max-h-[180px] max-w-full mix-blend-multiply" />
      </div>

      <div className="min-w-0 px-4 py-4 text-[14px] leading-[26px] md:border-l md:border-zinc-200">
        <p className={`mb-2 md:hidden ${text.small}`}>{RESULT.converted}</p>
        {view.preview && (
          <div className="overflow-x-auto">
            <FirstProblem preview={view.preview} figureUrl={null} quiet />
          </div>
        )}
        {note.text && <p className="text-sm leading-relaxed text-zinc-600">{note.text}</p>}
        {!ok && note.refunded && <p className="mt-1 hidden text-[13px] text-zinc-600 md:block">{RESULT.refunded}</p>}
      </div>

      {/* 정답 칸(§4) — 문제 줄 아래를 가로로 채운다. 한글 변환에 실패해 사진으로 들어간 문제에도 정답은 들어간다 */}
      {answers && (
        <div className="border-t border-zinc-200 md:col-span-3">
          <AnswerRow
            number={view.number}
            entry={answers.list[index] ?? null}
            defaultKind={defaultKind}
            onChange={(entry) => answers.set(index, entry)}
            onTyping={answers.onTyping}
          />
        </div>
      )}
    </li>
  );
}
