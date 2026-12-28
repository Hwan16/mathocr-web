"use client";

// [변환] 뒤의 화면 고르기: 진행 → 결과, 하나도 못 바꾼 경우, 시작하지 못한 경우(설계서 §5-7).
// 시작이 막힌 것(한도·만료·로그인)은 ConvertApp 이 문제 확인 단계의 안내로 돌린다.

import ConvertProgress from "@/components/convert/ConvertProgress";
import ResultScreen from "@/components/convert/ResultScreen";
import StateNotice from "@/components/convert/StateNotice";
import { button } from "@/components/convert/ui";
import type { Flow, FlowState } from "@/lib/web-convert/browser/conversion-flow";
import { summarize } from "@/lib/web-convert/outcome";
import { BLOCKED, BLOCKED_ACTIONS, NONE_OK, RESULT, START_ERROR } from "@/lib/web-convert/copy";

const primary = `btn-primary ${button.md}`;
const outline = `btn-outline ${button.md}`;

function noneOkBody(state: FlowState): string {
  const outcome = summarize(state.items, state.stop, state.settlement);
  if (outcome.outage) return NONE_OK.outage;
  const kinds = new Set(state.items.map((i) => i.kind));
  const reason =
    state.stop === "cancel"
      ? NONE_OK.cancel
      : state.stop && state.stop !== "breaker"
        ? RESULT.stopped[state.stop]
        : kinds.has("service")
          ? NONE_OK.service
          : kinds.has("lost")
            ? NONE_OK.lost
            : NONE_OK.unreadable;
  const money = outcome.unsettled
    ? RESULT.unsettled
    : outcome.used
      ? RESULT.used(outcome.used)
      : outcome.refunded
        ? RESULT.refundTotal(outcome.refunded)
        : "";
  return money ? `${reason}\n${money}` : reason;
}

export default function ConvertStage({
  state,
  flow,
  canPickAgain,
  onCancel,
  onRetryStart,
  onRestart,
  onDownloaded,
  onOpenAppPromo,
  onChooseBox,
  onRetryBox,
  onRemake,
  onAgain,
  onNewDocument,
  chargeHref,
}: {
  state: FlowState;
  /** 결과 화면이 정답을 넣고(setAnswer) 받을 때 최신 파일을 만들고 파일함에 보관하는(ensureFile·ensureBox) 데 쓴다 */
  flow: Pick<Flow, "ensureFile" | "ensureBox" | "setAnswer" | "setAnswers" | "getState" | "linkInClick" | "enableLink" | "linkDelivered">;
  /** 문서가 이 화면에 열려 있어 문제를 다시 고를 수 있는지 */
  canPickAgain: boolean;
  onCancel: () => void;
  /** [한글 파일 받기]를 눌러 받기를 시작한 직후 */
  onDownloaded: () => void;
  /** 결과 화면 맨 아래 [해설 생성은 PC 프로그램에서 →] */
  onOpenAppPromo: () => void;
  onRetryStart: () => void;
  onRestart: () => void;
  onChooseBox: (enabled: boolean) => void;
  onRetryBox: () => void;
  onRemake: () => void;
  onAgain: () => void;
  onNewDocument: () => void;
  /**
   * 12-26 F6 — 크레딧이 0이라 새 변환을 시작할 수 없을 때 부르는 쪽(ConvertApp)이 넘기는 충전 화면 주소. 있으면 결과 화면의 [새 시험지 변환하기] 자리에
   * [충전하고 계속 변환하기]가 이 주소로 가는 링크로 나온다(강조 규칙은 같다). 없으면 지금과 같다.
   */
  chargeHref?: string;
}) {
  if (state.step === "preparing" || state.step === "starting" || state.step === "converting") {
    return <ConvertProgress state={state} onCancel={onCancel} />;
  }

  const back = (className: string) => (
    <button type="button" onClick={onAgain} className={className}>
      {START_ERROR.back}
    </button>
  );

  if (state.step === "stopped") {
    const error = state.error;
    if (error?.kind === "insufficient") {
      return (
        <StateNotice
          title={BLOCKED.no_credits.title}
          body={START_ERROR.insufficient(error.required, error.credits)}
          actions={
            <>
              <a href="/charge" className={primary}>
                {BLOCKED_ACTIONS.charge}
              </a>
              {back(outline)}
            </>
          }
        />
      );
    }
    if (error?.kind === "retry") {
      return (
        <StateNotice
          icon="alert"
          title={START_ERROR.retryTitle}
          body={START_ERROR.retryBody}
          actions={
            <>
              <button type="button" onClick={onRetryStart} className={primary}>
                {START_ERROR.retry}
              </button>
              {back(outline)}
            </>
          }
        />
      );
    }
    if (error?.kind === "prepare") {
      return <StateNotice icon="alert" title={START_ERROR.prepareTitle} body={START_ERROR.prepareBody} actions={back(primary)} />;
    }
    return null;
  }

  const outcome = summarize(state.items, state.stop, state.settlement);
  if (outcome.ok === 0) {
    const retry = outcome.canRetry && canPickAgain;
    return (
      <StateNotice
        icon="alert"
        title={NONE_OK.title}
        body={<span className="whitespace-pre-line">{noneOkBody(state)}</span>}
        actions={
          <>
            {retry && (
              <button type="button" onClick={onRestart} className={primary}>
                {NONE_OK.retry}
              </button>
            )}
            {canPickAgain && (
              <button type="button" onClick={onAgain} className={retry ? outline : primary}>
                {RESULT.again}
              </button>
            )}
            <button type="button" onClick={onNewDocument} className={canPickAgain ? outline : primary}>
              {RESULT.newDoc}
            </button>
          </>
        }
      />
    );
  }

  return (
    <ResultScreen
      state={state}
      flow={flow}
      onDownloaded={onDownloaded}
      onOpenAppPromo={onOpenAppPromo}
      onChooseBox={onChooseBox}
      onRetryBox={onRetryBox}
      onRemake={onRemake}
      onAgain={canPickAgain ? onAgain : undefined}
      onNewDocument={onNewDocument}
      chargeHref={chargeHref}
    />
  );
}
