// 문제 확인 아래 막대의 말 중 화면 밖에서 시험할 수 있는 것 — CheckBar.tsx 가 그대로 쓰고, 시험은 bar-blocked.test.ts.
//   · 계정이 막힌 사람의 막대(12-15 G1): 새 문구는 없다. 이유 한 줄은 맨 위 카드·막힘 안내와 같은 BLOCKED[code].title, 링크는 기존 BAR.charge,
//     고른 수 말은 기존 BAR.picked·pickFirst.
//   · 칸의 읽어 주는 글(meterLabel): 결제 회원 10칸은 '크레딧', 비결제 칸은 '무료'라고 말한다(2026-12-28).

import type { BarBlock, BarModel } from "./bar-model.ts";
import { BAR, BLOCKED } from "./copy.ts";

export interface BlockedBarWords {
  /** 막대 강한 줄 — 몇 문제를 골랐는지(사실만. 한도·무료 이야기는 하지 않는다) */
  strong: string;
  /** 막힌 이유 한 줄 — 맨 위 카드·막힘 안내와 같은 말 */
  reason: string;
  /** 이유 옆 링크 글자 */
  charge: string;
}

export function blockedBarWords(block: BarBlock, picked: number): BlockedBarWords {
  return {
    strong: picked === 0 ? BAR.pickFirst : BAR.picked(picked),
    reason: BLOCKED[block].title,
    charge: BAR.charge,
  };
}

/**
 * 칸의 읽어 주는 글 — 칸이 없는 막대는 빈 글.
 * '더 골랐음'은 남은 수보다 실제로 더 골랐을 때만(빨간 칸이 있을 때만) — 한 번 상한에만 걸린 넘침은 남은 수를 말한다.
 */
export function meterLabel(m: BarModel): string {
  if (!m.meter || m.meterLeft === null) return "";
  const left = m.meterLeft;
  const over = m.picked - left;
  if (m.kind === "over" && over > 0) return m.paid ? BAR.meterOverPaid(left, over) : BAR.meterOver(left, over);
  if (m.kind === "ok") {
    const after = m.after ?? 0;
    return m.paid ? BAR.meterPickPaid(m.picked, after) : BAR.meterPick(m.picked, after);
  }
  return m.paid ? BAR.meterLeftPaid(m.meter.cells.length, left) : BAR.meterLeft(m.meter.cells.length, left);
}
