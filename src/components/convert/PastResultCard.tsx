"use client";

// 창을 닫았다 다시 온 경우(§5-7 #14) — 이 브라우저에 남은 마지막 변환으로 한글 파일을 다시 만든다.

import { PAST_RESULT } from "@/lib/web-convert/copy";
import { button, surface, text } from "./ui";

export default function PastResultCard({
  fileName,
  ok,
  total,
  busy,
  onOpen,
  onDiscard,
}: {
  fileName: string;
  ok: number;
  total: number;
  busy: boolean;
  onOpen: () => void;
  onDiscard: () => void;
}) {
  return (
    <div data-card="past" className={`mt-4 flex flex-col gap-3 px-4 py-4 md:flex-row md:items-center md:gap-4 md:px-5 ${surface.card}`}>
      <div className="min-w-0 flex-1">
        <p className={text.cardTitle}>{PAST_RESULT.title}</p>
        <p className={`mt-0.5 truncate ${text.body}`}>{PAST_RESULT.meta(fileName, ok, total)}</p>
        <p className={`mt-0.5 ${text.small}`}>{PAST_RESULT.note}</p>
      </div>
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={onOpen} className={`btn-outline ${button.sm} ${button.disabledOutline}`}>
          {PAST_RESULT.open}
        </button>
        <button type="button" disabled={busy} onClick={onDiscard} className={`btn-outline ${button.sm} ${button.disabledOutline}`}>
          {PAST_RESULT.discard}
        </button>
      </div>
    </div>
  );
}
