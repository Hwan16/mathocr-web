// 수식 크기 계산기 큰 대조(로컬 전용) — 앱(파이썬) 계산기가 낸 값과 웹(TS) 계산기가 낸 값을 전부 비교한다.
//
//   1) 부모 repo: python tools/eq_metrics/export_samples.py --big <파일.json>   (한/글 실측 진실 데이터가 있는 PC에서)
//   2) web:      node --experimental-strip-types scripts/eq-metrics-parity-big.ts <파일.json> [--show N]
//
// 실제 문서의 수식 수천 개는 공개 저장소에 올리지 않으므로 커밋된 시험(eq-metrics.test.ts — 표본 ≤300개)과 따로 로컬에서만 돌린다.
// 결과: 몇 건 중 몇 건 일치 + 다른 것(앞 N개).

import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

import { type EqFontName, measureEquation } from "../src/lib/hwpx/eq-metrics.ts";

const args = process.argv.slice(2);
const path = args.find((a) => !a.startsWith("--"));
if (!path) {
  console.error("사용법: node --experimental-strip-types scripts/eq-metrics-parity-big.ts <python 쪽 export_samples.py --big 파일.json> [--show N]");
  process.exit(2);
}
const showIdx = args.indexOf("--show");
const show = showIdx >= 0 ? Number(args[showIdx + 1]) : 10;

const doc = JSON.parse(readFileSync(path, "utf8")) as { samples: { font: EqFontName; script: string; calc: number[] }[] };
let same = 0;
const bad: string[] = [];
const t0 = performance.now();
for (const s of doc.samples) {
  const m = measureEquation(s.script, s.font);
  if (m.width === s.calc[0] && m.height === s.calc[1] && m.baseLine === s.calc[2]) same++;
  else bad.push(`${s.font} ${JSON.stringify(s.script)}  py=${s.calc.join(",")}  ts=${m.width},${m.height},${m.baseLine}`);
}
const ms = performance.now() - t0;
console.log(`${same}/${doc.samples.length} 일치 (${((same / doc.samples.length) * 100).toFixed(3)}%)  — TS ${ms.toFixed(0)}ms (${(ms / doc.samples.length).toFixed(3)}ms/수식)`);
for (const b of bad.slice(0, show)) console.log("  다름:", b);
process.exit(bad.length ? 1 : 0);
