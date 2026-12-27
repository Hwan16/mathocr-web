// 웹 조립기 크기·속도 측정(로컬 전용, §12-11) — 실제 재료로 만든 '그림 많은 30문제'·'50문제' 문서로
// Node 조립 시간, .hwpx 크기, 조립 API 요청 본문 크기(문제 JSON + 그림)를 재고 Vercel 함수 본문 한도 4.5MB와 비교한다.
//
//   1) 부모 repo: python tools/hwpx_web_parity.py measure --out <폴더>   (HWPX_DATA_ROOT=<원본 저장소>)
//   2) web:      node --experimental-strip-types scripts/hwpx-measure.ts <폴더> [--runs N]
//
// 결과가 앱(Python) 결과와 같은지도 같이 본다(같지 않으면 측정값이 의미 없으므로).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

import { type ImageTable, type RecordedCase, compareEntries, toProblems } from "../src/lib/hwpx/parity.ts";
import { buildHwpx } from "../src/lib/hwpx/writer.ts";

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--"));
if (!dir) {
  console.error("사용법: node --experimental-strip-types scripts/hwpx-measure.ts <python measure --out 폴더> [--runs N]");
  process.exit(2);
}
const runsIdx = args.indexOf("--runs");
const RUNS = runsIdx >= 0 ? Number(args[runsIdx + 1]) : 15;
const NOW = new Date("2026-12-19T00:00:00Z");
const LIMIT = 4.5 * 1000 * 1000; // Vercel 함수 요청·응답 본문 한도 4.5MB(작은 쪽 해석 — 10진 MB)

const enc = new TextEncoder();
const mb = (n: number) => `${(n / 1e6).toFixed(2)}MB`;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const verdict = (n: number) => (n <= LIMIT ? "한도 안" : `초과(${(n / LIMIT).toFixed(1)}배)`);

const blob = (sha: string) => readFileSync(join(dir, "blobs", `${sha}.txt`), "utf8");
const lines = readFileSync(join(dir, "cases.jsonl"), "utf8").split("\n").filter(Boolean);

console.log(`Node ${process.version} · 조립 ${RUNS}회(앞 3회 예열 제외) 중간값\n`);
for (const line of lines) {
  const c = JSON.parse(line) as RecordedCase & { images: ImageTable };
  const bytes = new Map<string, Uint8Array>();
  for (const [id, v] of Object.entries(c.images)) bytes.set(id, new Uint8Array(readFileSync(v.path!)));
  const problems = toProblems(c.problems, (id) => bytes.get(id)!);

  // 조립 시간
  let out: Uint8Array = new Uint8Array();
  for (let i = 0; i < 3; i++) out = buildHwpx(problems, { now: NOW });
  const ms: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const t = performance.now();
    out = buildHwpx(problems, { now: NOW });
    ms.push(performance.now() - t);
  }
  const diffs = c.entries ? compareEntries(c.entries, out, blob) : ["앱 기록 없음"];

  // 요청 본문 — 문제 JSON(그림은 id만) + 그림
  const problemJson = enc.encode(JSON.stringify(c.problems)).length;
  const imgRaw = [...bytes.values()].reduce((s, b) => s + b.length, 0);
  const b64Body = enc.encode(
    JSON.stringify({
      problems: c.problems,
      images: Object.fromEntries([...bytes].map(([id, b]) => [id, Buffer.from(b).toString("base64")])),
    }),
  ).length;
  const multipart = problemJson + imgRaw + 200 * (bytes.size + 1); // 파트 머리글 어림
  const biggestImg = Math.max(0, ...[...bytes.values()].map((b) => b.length));

  console.log(`■ ${c.name} — 문제 ${c.problems.length} · 그림 ${bytes.size}개(가장 큰 그림 ${mb(biggestImg)})`);
  console.log(`  앱과 같음: ${diffs.length ? `아니오 — ${diffs[0].slice(0, 200)}` : "예(zip 항목 전부)"}`);
  console.log(
    `  조립 시간: 중간값 ${median(ms).toFixed(1)}ms (최소 ${Math.min(...ms).toFixed(1)} · 최대 ${Math.max(...ms).toFixed(1)})`,
  );
  console.log(`  .hwpx 크기: ${mb(out.length)} → 응답으로 바로 돌려주면 ${verdict(out.length)}`);
  console.log(`  요청 본문: 문제 JSON ${mb(problemJson)} + 그림 ${mb(imgRaw)}`);
  console.log(`    - JSON에 그림 base64로 싣기: ${mb(b64Body)} → ${verdict(b64Body)}`);
  console.log(`    - multipart(그림 바이트 그대로): 약 ${mb(multipart)} → ${verdict(multipart)}`);
  console.log(`    - 그림은 저장소에 먼저 올리고 경로만: ${mb(problemJson)} → ${verdict(problemJson)}\n`);
}
