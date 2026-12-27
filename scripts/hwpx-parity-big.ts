// 큰 대조 세트(로컬 전용) — 앱 조립기가 기록된 AI 결과 JSON 전부로 만든 문서와 웹 조립기 결과를 비교한다.
//
//   1) 부모 repo: python tools/hwpx_web_parity.py big --out <폴더>     (HWPX_DATA_ROOT=<원본 저장소> — 시험 재료 위치)
//   2) web:      node --experimental-strip-types scripts/hwpx-parity-big.ts <폴더> [--limit N] [--show N]
//
// 재료(학교 내신 시험지·시험지 사진 등)는 공개 저장소에 올리지 않으므로 이 시험은 커밋된 고정 세트(npm run test:hwpx)와
// 따로 로컬에서만 돌린다. 결과: 몇 건 중 몇 건 일치 + 다른 것은 원인(첫 차이 항목)별로.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

import { type ImageTable, type RecordedCase, compareEntries, toProblems } from "../src/lib/hwpx/parity.ts";
import { buildHwpx } from "../src/lib/hwpx/writer.ts";

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--"));
if (!dir) {
  console.error("사용법: node --experimental-strip-types scripts/hwpx-parity-big.ts <python big --out 폴더> [--limit N] [--show N]");
  process.exit(2);
}
const opt = (name: string, def: number) => {
  const i = args.indexOf(name);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const limit = opt("--limit", Infinity);
const show = opt("--show", 5);
const NOW = new Date("2026-12-19T00:00:00Z"); // python 쪽 FIXED_NOW와 같게

const imageCache = new Map<string, Uint8Array>();
const blob = (sha: string) => readFileSync(join(dir, "blobs", `${sha}.txt`), "utf8");

let total = 0;
let same = 0;
let ms = 0;
const byCause = new Map<string, string[]>();
const samples = new Map<string, string>();

const lines = readFileSync(join(dir, "cases.jsonl"), "utf8").split("\n").filter(Boolean);
for (const line of lines) {
  if (total >= limit) break;
  const c = JSON.parse(line) as RecordedCase & { images: ImageTable };
  total++;
  const load = (id: string) => {
    const p = c.images[id].path!;
    let v = imageCache.get(p);
    if (!v) {
      v = new Uint8Array(readFileSync(p));
      imageCache.set(p, v);
    }
    return v;
  };
  let diffs: string[];
  try {
    const t = performance.now();
    const zip = buildHwpx(toProblems(c.problems, load), { now: NOW });
    ms += performance.now() - t;
    diffs = c.error ? [`앱은 실패(${c.error})했는데 웹은 만들었음`] : compareEntries(c.entries!, zip, blob);
  } catch (e) {
    diffs = c.error ? [] : [`웹 조립 실패: ${(e as Error).message}`];
  }
  if (!diffs.length) {
    same++;
    continue;
  }
  const cause = diffs.map((d) => d.split(":")[0]).join(" + ");
  if (!byCause.has(cause)) byCause.set(cause, []);
  byCause.get(cause)!.push(c.name);
  if (!samples.has(cause)) samples.set(cause, `${c.name}\n${diffs.join("\n").slice(0, 2400)}`);
}

console.log(`\n큰 세트 대조: ${total}건 중 ${same}건 일치 (${((same / total) * 100).toFixed(2)}%) · 웹 조립 합계 ${(ms / 1000).toFixed(1)}초`);
for (const [cause, names] of [...byCause].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`\n■ ${cause} — ${names.length}건: ${names.slice(0, show).join(", ")}${names.length > show ? " …" : ""}`);
  console.log(samples.get(cause));
}
process.exit(same === total ? 0 : 1);
