"use client";

// 변환 중(설계서 §5-1·§5-7 #16~18) — 문제 사진 만들기 → 시작 → 문제별 진행, 그만두기.
// 제목·진행 숫자·막대·안내를 한 카드에 모으고, 문제별 줄은 그 아래에 둔다. 모양 값은 ui.ts.

import type { FlowState } from "@/lib/web-convert/browser/conversion-flow";
import { CONVERT } from "@/lib/web-convert/copy";
import ProblemRow, { useProblemViews } from "./ProblemRow";
import { InfoIcon, Spinner } from "./icons";
import { button, page, progress, surface, text } from "./ui";

export default function ConvertProgress({ state, onCancel }: { state: FlowState; onCancel: () => void }) {
  const views = useProblemViews(state.images, state.items);
  const converting = state.step === "converting";
  const total = converting ? state.items.length : state.prepared.total;
  const finished = converting
    ? state.items.filter((i) => i.state === "ok" || i.state === "failed").length
    : state.prepared.done;
  const title = state.step === "preparing" ? CONVERT.preparing : state.step === "starting" ? CONVERT.starting : CONVERT.title;

  return (
    <main className={`${page.wide} pb-16 pt-8 md:pt-12`}>
      <section className={`${surface.card} ${surface.cardPad}`}>
        <div className="flex items-end justify-between gap-4">
          <h2 className={text.title}>{title}</h2>
          {total > 0 && <span className={`shrink-0 text-sm font-medium text-zinc-700 ${text.num}`}>{CONVERT.progress(finished, total)}</span>}
        </div>
        <div
          role="progressbar"
          aria-label={title}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={finished}
          className={`mt-4 ${progress.track}`}
        >
          <div className={progress.fill} style={{ transform: `scaleX(${total ? finished / total : 0})` }} />
        </div>
        {converting && (
          <p className={`mt-4 flex items-start gap-2 ${text.body}`}>
            <InfoIcon size={16} className="mt-0.5 shrink-0 text-zinc-400" />
            <span>
              {CONVERT.charge} {CONVERT.keepOpen}
            </span>
          </p>
        )}

        <div className="mt-4 min-h-[44px]" aria-live="polite">
          {state.stopping ? (
            <p className="flex items-start gap-2 text-sm text-zinc-800">
              <Spinner size={14} className="mt-0.5" />
              <span>
                {state.stop === "breaker" ? CONVERT.stoppingBreaker : CONVERT.stopping}
                {!!state.settlingRunning && <span className="block text-zinc-600">{CONVERT.settling(state.settlingRunning)}</span>}
              </span>
            </p>
          ) : state.settlingRunning ? (
            <p className="flex items-center gap-2 text-sm text-zinc-600">
              <Spinner size={14} />
              {CONVERT.settling(state.settlingRunning)}
            </p>
          ) : (
            state.step !== "starting" && (
              <button type="button" onClick={onCancel} className={`btn-outline ${button.sm}`}>
                {CONVERT.cancel}
              </button>
            )
          )}
        </div>
      </section>

      {views.length > 0 && (
        <ul className="mt-6 flex flex-col gap-3">
          {views.map((view, i) => (
            <ProblemRow key={view.number} view={view} item={state.items[i]} />
          ))}
        </ul>
      )}
    </main>
  );
}
