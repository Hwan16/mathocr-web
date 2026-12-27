// 계정이 막힌 채 문제 확인 화면에 온 사람의 하단 막대가 하는 말(12-15 G1) — CheckBar.tsx 가 그대로 쓰고, 시험은 bar-blocked.test.ts.
// 새 문구는 없다. 이유 한 줄은 맨 위 카드·막힘 안내와 같은 BLOCKED[code].title, 링크는 기존 BAR.charge, 고른 수 말은 기존 BAR.picked·pickFirst.

import type { BarBlock } from "./bar-model.ts";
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
