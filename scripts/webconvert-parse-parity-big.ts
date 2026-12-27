// 결과 해석 큰 대조 세트(로컬 전용) — 앱이 기록된 Claude 응답 원문 전부를 해석한 결과와 웹 parse-problem.ts 결과를 비교한다.
//
//   1) 부모 repo: python tools/web_convert_parity/make_parse_parity.py big --out <폴더>   (HWPX_DATA_ROOT=<원본 저장소>)
//   2) web:      node --experimental-strip-types scripts/webconvert-parse-parity-big.ts <폴더> [--show N]
//
// 재료(학교 내신 시험지·시험지 사진 응답 등)는 공개 저장소에 올리지 않으므로 커밋된 고정 세트(npm run test:webconvert-parse)와
// 따로 로컬에서만 돌린다. 결과: 종류별 몇 건 중 몇 건 일치 + 다른 것은 예시.
//   raw      응답 원문(explain_gen 문제 구조화 기록 · model_ab 남은 원문)
//   payload  서버 응답 본문 그대로(model_ab e2e)
//   wrapped  원문이 안 남은 인식 결과 JSON을 원문 꼴(```json 블록·한 줄)로 감싼 것
//   content  해설 자리 content(allow_box=False) — model_ab 해설 인식 · explain_gen 해설 생성 기록
//   assembled 세트마다 원문 전부 → 해석 → 조립(HWPX zip 항목 전부 비교)

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { type RecordedEntry, compareEntries } from "../src/lib/hwpx/parity.ts";
import { buildHwpx } from "../src/lib/hwpx/writer.ts";
import {
  ProblemParseError,
  parseContent,
  parseProblemPayload,
  parseProblemResponse,
} from "../src/lib/web-convert/parse-problem.ts";
import { type WebProblem, toAssemblerProblems } from "../src/lib/web-convert/types.ts";

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--"));
if (!dir) {
  console.error("사용법: node --experimental-strip-types scripts/webconvert-parse-parity-big.ts <python big --out 폴더> [--show N]");
  process.exit(2);
}
const showIdx = args.indexOf("--show");
const show = showIdx >= 0 ? Number(args[showIdx + 1]) : 3;
const NOW = new Date("2026-12-19T00:00:00Z"); // python 쪽 FIXED_NOW와 같게

type Case = {
  name: string;
  kind: "raw" | "payload" | "wrapped" | "content" | "assembled";
  number?: number;
  raw?: string;
  payload?: unknown;
  content?: unknown;
  problem?: WebProblem;
  elements?: unknown[];
  error?: string;
  retried?: boolean;
  policy?: string;
  items?: Array<{ kind: "raw"; raw: string; number: number }>;
  entries?: RecordedEntry[];
};

function outcome(run: () => unknown): unknown {
  try {
    return { value: run() };
  } catch (e) {
    if (!(e instanceof ProblemParseError)) return { crash: String(e) };
    return { error: e.pyType, retried: e.retryable };
  }
}

const tally = new Map<string, { total: number; same: number; bad: string[] }>();
const note = (kind: string, ok: boolean, detail: string) => {
  const t = tally.get(kind) ?? { total: 0, same: 0, bad: [] };
  t.total++;
  if (ok) t.same++;
  else t.bad.push(detail);
  tally.set(kind, t);
};
const equal = (a: unknown, b: unknown) => {
  try {
    assert.deepEqual(a, b);
    return true;
  } catch {
    return false;
  }
};
const blob = (sha: string) => readFileSync(join(dir, "blobs", `${sha}.txt`), "utf8");

const lines = readFileSync(join(dir, "cases.jsonl"), "utf8").split("\n").filter(Boolean);
for (const line of lines) {
  const c = JSON.parse(line) as Case;
  if (c.kind === "assembled") {
    let diffs: string[];
    try {
      const problems = c.items!.map((it) => parseProblemResponse(it.raw, it.number));
      const zip = buildHwpx(toAssemblerProblems(problems, () => new Uint8Array()), { now: NOW });
      diffs = compareEntries(c.entries!, zip, blob);
    } catch (e) {
      diffs = [`웹 실패: ${String(e)}`];
    }
    note("assembled", !diffs.length, `${c.name} (${c.items!.length}문제)\n${diffs.join("\n").slice(0, 1500)}`);
    continue;
  }
  if (c.kind === "content") {
    const got = outcome(() => parseContent(c.content as never, false));
    const want = c.error ? { error: c.error, retried: false } : { value: c.elements };
    note("content", equal(got, want), `${c.name}\n  앱: ${JSON.stringify(want).slice(0, 400)}\n  웹: ${JSON.stringify(got).slice(0, 400)}`);
    continue;
  }
  const got = outcome(() =>
    c.kind === "payload" ? parseProblemPayload(c.payload, c.number ?? 1) : parseProblemResponse(c.raw!, c.number ?? 1),
  );
  if (c.policy) {
    // 앱은 통과시키지만 웹은 일부러 그 문제만 실패로 하는 값(parse-problem.ts 머리말)
    note(`${c.kind}(정책상 다름)`, equal(got, { error: "TypeError", retried: false }), `${c.name}: ${c.policy}\n  웹: ${JSON.stringify(got)}`);
    continue;
  }
  const want = c.problem ? { value: c.problem } : { error: c.error, retried: c.retried };
  note(c.kind, equal(got, want), `${c.name}\n  앱: ${JSON.stringify(want).slice(0, 400)}\n  웹: ${JSON.stringify(got).slice(0, 400)}`);
}

let total = 0;
let same = 0;
console.log("\n결과 해석 큰 세트 대조");
for (const [kind, t] of tally) {
  total += t.total;
  same += t.same;
  console.log(`  ${kind}: ${t.total}건 중 ${t.same}건 일치`);
  for (const d of t.bad.slice(0, show)) console.log(`\n■ ${d}`);
}
console.log(`\n합계: ${total}건 중 ${same}건 일치 (${((same / Math.max(1, total)) * 100).toFixed(2)}%)`);
process.exit(same === total ? 0 : 1);
