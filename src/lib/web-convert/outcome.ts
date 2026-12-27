// 변환이 끝난 뒤 화면에 무엇을 말할지(설계서 §5-7 #4·5·16) — 순수 규칙.

import type { FailKind, Settlement, StopCause } from "./browser/run-conversion.ts";

export interface OutcomeItem {
  state: "ok" | "failed" | "waiting" | "running" | "retrying";
  kind?: FailKind;
}

/**
 * 실패한 문제마다 '크레딧 반환됨'을 말해도 되는지 — 정산이 확인됐고, 서버가 차감한 수가 우리가 받은
 * 결과 수와 같을 때만. 더 많이 차감됐으면(응답을 못 받은 성공) 어느 문제 몫인지 알 수 없다.
 */
export function canClaimRefund(items: readonly OutcomeItem[], settlement: Settlement | null): boolean {
  if (!settlement || settlement.status === "cancelling") return false;
  return settlement.okCount === items.filter((i) => i.state === "ok").length;
}

export interface ResultNotes {
  /** '서비스 장애 — 정상화되면 메일로 알려 드림' 안내를 보일지 */
  outage: boolean;
  /** 중단 사유 줄(장애 안내가 있으면 따로 보이지 않는다) */
  stop: StopCause | null;
  /** '아직 정산 중' 줄 */
  unsettled: boolean;
  /** 돌려드린 크레딧 총계 줄(0 이면 없음) */
  refunded: number;
}

/**
 * 결과 화면 위쪽에 어떤 안내 줄을 보일지 — 화면(ResultScreen)과 summarize 가 같은 규칙을 쓴다.
 * 장애 판정(providerOutage)은 정산 확인 횟수를 넘겨 'cancelling' 으로 남았어도 서버가 이미 내린 판정이라 그대로 말한다.
 */
export function resultNotes(stop: StopCause | null, settlement: Settlement | null): ResultNotes {
  const final = settlement && settlement.status !== "cancelling" ? settlement : null;
  const outage = settlement?.providerOutage === true;
  return { outage, stop: outage ? null : stop, unsettled: !final, refunded: final && !outage ? (final.refunded ?? 0) : 0 };
}

export interface Outcome {
  total: number;
  ok: number;
  failed: number;
  /** 정산이 끝난 숫자. 확인 못 했으면 null */
  used: number | null;
  refunded: number | null;
  /** 정산을 아직(또는 끝까지) 확인하지 못함 — 서버가 마저 정산한다 */
  unsettled: boolean;
  /** 서버가 제공사 장애로 판정(정상화 메일 안내) */
  outage: boolean;
  stop: StopCause | null;
  /** 하나도 못 바꿨을 때 [다시 시도]를 둘 만한지 — 서비스 오류·중단 때문이면 */
  canRetry: boolean;
}

export function summarize(items: readonly OutcomeItem[], stop: StopCause | null, settlement: Settlement | null): Outcome {
  const ok = items.filter((i) => i.state === "ok").length;
  const final = settlement && settlement.status !== "cancelling" ? settlement : null;
  const retryKinds = items.some((i) => i.state !== "ok" && (i.kind === "service" || i.kind === "skipped" || i.state === "waiting"));
  return {
    total: items.length,
    ok,
    failed: items.length - ok,
    used: final?.okCount ?? null,
    refunded: final?.refunded ?? null,
    unsettled: !final,
    outage: settlement?.providerOutage === true,
    stop,
    canRetry: ok === 0 && retryKinds && stop !== "disabled" && stop !== "daily" && stop !== "free_cap" && stop !== "auth",
  };
}
