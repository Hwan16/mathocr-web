// 무료 칸 — 문제 하나 = 칸 하나(설계 방향서 §2-7). 어떤 칸이 어떤 상태인지만 정한다(모양은 components/convert/ui.ts 의 meter).
//
//   left   남은 무료(아직 안 골랐을 때)
//   this   이번 변환이 쓰는 칸
//   after  변환한 뒤에도 남는 칸(테두리만)
//   used   이미 쓴 칸
//   over   한도를 넘은 칸(빨강 테두리)
//
// 순서는 남은 쪽이 앞이다: 안 골랐을 때 [left … used …], 한도 안일 때 [this … after … used …].
// 한도를 넘으면 [this(=남은 칸 전부) … over …]만 그린다 — 쓴 칸까지 그리면 넘은 칸이 너무 작아 안 보인다.
// 넘은 칸이 4개 이상이면 3칸만 그리고 나머지 수를 more 로 준다('+n'은 화면이 붙인다).

export type MeterCell = "left" | "this" | "used" | "after" | "over";

export interface MeterModel {
  cells: MeterCell[];
  /** 그리지 않은 넘은 칸 수(넘은 칸이 4개 이상일 때만 0보다 큼) */
  more: number;
}

const MAX_OVER_CELLS = 3;

const whole = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);
const fill = (kind: MeterCell, n: number): MeterCell[] => Array.from({ length: n }, () => kind);

export function meterModel({ total, left, picked }: { total: number; left: number; picked?: number }): MeterModel {
  const all = whole(total);
  const remaining = Math.min(whole(left), all);
  const chosen = whole(picked ?? 0);
  const spent = all - remaining;

  if (chosen === 0) return { cells: [...fill("left", remaining), ...fill("used", spent)], more: 0 };

  if (chosen <= remaining) {
    return { cells: [...fill("this", chosen), ...fill("after", remaining - chosen), ...fill("used", spent)], more: 0 };
  }

  const over = chosen - remaining;
  const shown = Math.min(over, MAX_OVER_CELLS);
  return { cells: [...fill("this", remaining), ...fill("over", shown)], more: over - shown };
}
