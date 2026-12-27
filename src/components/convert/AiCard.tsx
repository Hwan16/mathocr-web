"use client";

// AI 자동 인식 카드(12-15, 문구는 copy.ts AI_CARD — 2026-12-26 사용자 승인) — 앱의 '✨ 자동 인식' 버튼과 같은 방식: 누를 때만 돈다.
// PC(md 이상)는 쪽 목록 오른쪽 옆에 붙어 스크롤해도 따라오고, 휴대폰은 쪽 목록 위에 눈에 띄게 놓인다(자리는 CheckScreen 이 정한다).
// 상태 세 가지: 처음/다 찾은 뒤(버튼) · 찾는 중(n/전체쪽 + 멈추기) · 결과 한 줄. 한 번에 변환할 수 있는 문제 수(30)는 늘 보인다.
// 모양 값은 ui.ts — 보라는 이 카드의 면과 버튼(한 화면 4곳 이하 규칙 안).

import { AI_CARD, CHECK } from "@/lib/web-convert/copy";
import { AlertIcon, InfoIcon, Spinner } from "./icons";
import { button, focus, progress, surface, text } from "./ui";

export type AiCardState =
  | { kind: "idle" }
  | { kind: "running"; done: number; total: number; stopping: boolean }
  /** tone: ok(회색 안내) · warn(빨강 — 일부 실패·막힘). login: 도중에 로그인이 풀렸을 때 — 화면은 덮지 않고 카드 안에 링크만 둔다 */
  | { kind: "result"; message: string; tone: "ok" | "warn"; login?: { href: string; label: string } };

export default function AiCard({
  state,
  canRun,
  overPages,
  disabled,
  checking,
  onStart,
  onStop,
}: {
  state: AiCardState;
  /** 찾을 쪽이 남았다(앞 20쪽 중 아직 안 찾은 쪽이 있다) */
  canRun: boolean;
  /** 쪽이 20개를 넘는다 — 그 뒤 쪽은 쪽마다 찾아야 한다는 안내를 보인다 */
  overPages: boolean;
  /** 변환 중·파일 읽는 중 등 지금은 누를 수 없다 */
  disabled: boolean;
  /** 이 버튼을 누른 뒤 서버가 로그인·크레딧을 확인하는 중 — 버튼이 눌린 채 '확인하는 중'을 보인다(몇 초 걸릴 수 있다) */
  checking: boolean;
  onStart: () => void;
  onStop: () => void;
}) {
  const running = state.kind === "running";
  return (
    <section aria-label={AI_CARD.title} className={`p-4 md:p-4 ${surface.accent}`}>
      <h3 className="text-[15px] leading-6 font-semibold text-zinc-900">{AI_CARD.title}</h3>

      {running ? (
        <div role="status" aria-live="polite" className="mt-2">
          <p className="flex items-center gap-2 text-sm leading-[22px] text-zinc-800">
            <Spinner />
            <span className="tabular-nums">{AI_CARD.running(state.done, state.total)}</span>
          </p>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={state.total}
            aria-valuenow={state.done}
            aria-label={AI_CARD.running(state.done, state.total)}
            className={`mt-2.5 ${progress.track}`}
          >
            <div className={progress.fill} style={{ transform: `scaleX(${state.total > 0 ? Math.min(1, state.done / state.total) : 0})` }} />
          </div>
          <button
            type="button"
            disabled={state.stopping}
            onClick={onStop}
            className={`btn-outline mt-3 w-full ${button.sm} ${button.disabledOutline} md:w-auto`}
          >
            {state.stopping ? AI_CARD.stopping : AI_CARD.stop}
          </button>
        </div>
      ) : (
        <>
          <p className={`mt-1.5 ${text.body}`}>{AI_CARD.desc}</p>
          {state.kind === "result" && (
            <p
              role="status"
              className={`mt-3 flex items-start gap-2 text-sm leading-[22px] ${state.tone === "warn" ? "font-medium text-red-700" : "text-zinc-800"}`}
            >
              {state.tone === "warn" ? <AlertIcon size={16} className="mt-[3px] shrink-0" /> : <InfoIcon size={16} className="mt-[3px] shrink-0 text-zinc-500" />}
              <span>{state.message}</span>
            </p>
          )}
          {state.kind === "result" && state.login && (
            <a href={state.login.href} className={`mt-1 inline-flex min-h-11 items-center ${button.link} ${focus}`}>
              {state.login.label}
            </a>
          )}
          {canRun && (
            <button
              type="button"
              disabled={disabled || checking}
              aria-busy={checking || undefined}
              onClick={onStart}
              className={`btn-primary mt-3 inline-flex w-full items-center justify-center gap-2 ${button.md} ${button.disabledPrimary} ${focus}`}
            >
              {checking ? (
                <>
                  <Spinner />
                  {AI_CARD.checking}
                </>
              ) : (
                AI_CARD.button
              )}
            </button>
          )}
        </>
      )}

      {overPages && <p className={`mt-3 ${text.small} text-zinc-600`}>{AI_CARD.overPages}</p>}
      <p className={`mt-2.5 ${text.small} text-zinc-600`}>{CHECK.perRunNote}</p>
    </section>
  );
}
