"use client";

// 문제 한 줄 — 원본 사진과 변환 결과(PC 좌우, 휴대폰 위아래). 변환 중에는 끝난 문제부터 결과가 찬다(§5-1).

import { useMemo } from "react";
import FirstProblem from "@/components/file-box/FirstProblem";
import type { Preview } from "@/lib/file-box-types";
import { problemPreview } from "@/lib/web-convert/preview";
import { toDocument } from "@/lib/web-convert/browser/assemble";
import type { FlowItem } from "@/lib/web-convert/browser/conversion-flow";
import { bytesToBase64 } from "@/lib/web-convert/browser/fingerprint";
import type { JobImages } from "@/lib/web-convert/browser/job-store";
import { CONVERT, RESULT } from "@/lib/web-convert/copy";
import { AlertIcon, CheckIcon, Spinner } from "./icons";
import { surface, text } from "./ui";

export interface ProblemView {
  number: number;
  originalUrl: string;
  /** 변환에 성공한 문제만 */
  preview: Preview | null;
}

const dataUrl = (bytes: Uint8Array) => `data:image/png;base64,${bytesToBase64(bytes)}`;

/** 사진은 data 주소로(정리할 것이 없다), 미리보기는 문서에 넣는 모양 그대로 */
export function useProblemViews(images: readonly JobImages[], items: readonly FlowItem[]): ProblemView[] {
  const urls = useMemo(
    () => images.map((i) => ({ original: dataUrl(i.original ?? i.image), figures: i.figures.map(dataUrl) })),
    [images],
  );
  return useMemo(() => {
    if (items.length === 0 || urls.length < items.length) return [];
    const { problems } = toDocument(
      items.map((item, i) => ({
        number: i + 1,
        problem: item.state === "ok" ? (item.problem ?? null) : null,
        image: images[i].image,
        figures: images[i].figures,
      })),
    );
    const srcOf = (ref: string) => {
      const figure = /^fig:(\d+):(\d+)$/.exec(ref);
      return figure ? urls[Number(figure[1]) - 1]?.figures[Number(figure[2]) - 1] : undefined;
    };
    return items.map((item, i) => {
      let preview: Preview | null = null;
      if (item.state === "ok") {
        try {
          preview = problemPreview(problems[i], srcOf);
        } catch (err) {
          console.warn("[web-convert] 미리보기 만들기 실패", err);
        }
      }
      return { number: i + 1, originalUrl: urls[i].original, preview };
    });
  }, [images, items, urls]);
}

function Status({ item }: { item: FlowItem }) {
  const busy = item.state === "running" || item.state === "retrying";
  const label =
    item.state === "failed" ? (item.kind === "skipped" ? CONVERT.skipped : CONVERT.failed) : CONVERT[item.state];
  return (
    <span
      className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
        item.state === "waiting" ? "border-zinc-200 bg-white text-zinc-600" : item.state === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : item.state === "failed" ? "border-red-200 bg-red-50 text-red-800" : "border-zinc-200 bg-white text-zinc-800"
      }`}
    >
      {busy && <Spinner size={12} />}
      {item.state === "ok" && <CheckIcon size={14} />}
      {item.state === "failed" && <AlertIcon size={14} />}
      {label}
    </span>
  );
}

export default function ProblemRow({ view, item, note }: { view: ProblemView; item: FlowItem; note?: string | null }) {
  return (
    <li data-problem={view.number} data-state={item.state} className={`overflow-hidden ${surface.card}`}>
      <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-50 px-4 py-2.5">
        <h3 className={`${text.cardTitle} ${text.num}`}>{RESULT.problem(view.number)}</h3>
        <Status item={item} />
      </div>
      <div className="md:grid md:grid-cols-2">
        <div className="min-w-0 px-4 py-4">
          <p className="text-xs font-medium text-zinc-600">{RESULT.original}</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={view.originalUrl} alt={RESULT.originalAlt(view.number)} className="mt-2 max-h-[320px] max-w-full" />
        </div>
        <div className="min-w-0 border-t border-zinc-200 px-4 py-4 md:border-l md:border-t-0">
          <p className="text-xs font-medium text-zinc-600">{RESULT.converted}</p>
          {view.preview && (
            <div className="mt-2 overflow-x-auto">
              <FirstProblem preview={view.preview} figureUrl={null} quiet />
            </div>
          )}
          {note && <p className="mt-2 text-sm leading-relaxed text-zinc-600">{note}</p>}
        </div>
      </div>
    </li>
  );
}
