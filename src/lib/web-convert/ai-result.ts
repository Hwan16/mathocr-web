// AI 자동 인식이 끝났을 때 카드에 보일 결과 한 줄을 고른다(ConvertApp 이 부르고, 시험은 ai-result.test.ts).
//
// 핵심 규칙(12-15 2차 F8b): 문구에 [다시 찾기]가 나오면 화면에 그 버튼이 실제로 있어야 한다. [다시 찾기]는 '실패한(failed) 쪽'에만 붙는다 —
// 쪽은 다 '찾음(done)'인데 문제가 0개(또는 새로 찾은 박스가 전부 직접 그은 박스와 겹쳐 버려짐)인 경우에는 누를 버튼이 없으니 직접 그어 달라고만 말한다.

import { AI_CARD } from "./copy.ts";

export interface AiResultInput {
  /** 이번에 찾으려던 쪽 수 */
  targets: number;
  /** 이번에 새로 찾아 남은 문제 수(직접 그은 박스 제외) */
  found: number;
  /** 이번에 못 찾은(failed) 쪽 수 — 쪽마다 [다시 찾기]가 붙는다 */
  failed: number;
}

export function aiResultLine({ targets, found, failed }: AiResultInput): { message: string; tone: "ok" | "warn" } {
  if (failed > 0) return { message: failed === targets ? AI_CARD.foundNone : AI_CARD.someFailed(failed), tone: "warn" };
  if (found > 0) return { message: AI_CARD.found(found), tone: "ok" };
  // 다 찾았는데 문제가 없다 — [다시 찾기] 버튼이 없는 상태
  return { message: AI_CARD.foundNoneDone, tone: "warn" };
}
