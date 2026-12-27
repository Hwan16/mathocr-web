import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

import { unzipSync } from "fflate";

import { type EqFontName, measureEquation } from "./eq-metrics.ts";
import { type ImageTable, type RecordedCase, toProblems } from "./parity.ts";
import { buildHwpx } from "./writer.ts";

// 한/글 수식 크기 계산기 시험 — 앱(src/hwp_eq_metrics.py)과 같은 숫자를 내는지, 한/글이 잰 값에 얼마나 가까운지.
// 표본(eq-metrics.parity.json, 수식 문장 300개)은 부모 repo `python tools/eq_metrics/export_samples.py <이 파일 경로>`로 만든다.
// 수천 개짜리 큰 대조는 커밋하지 않고 로컬에서 scripts/eq-metrics-parity-big.ts 로 돌린다.

interface Sample {
  font: EqFontName;
  script: string;
  truth: [number, number, number]; // 한/글이 직접 잰 값
  calc: [number, number, number]; // 앱(파이썬) 계산기 출력
  src: "corpus" | "synth";
}

const FONTS: EqFontName[] = ["HancomEQN", "HYhwpEQ"];
const samples = (
  JSON.parse(readFileSync(new URL("./eq-metrics.parity.json", import.meta.url), "utf8")) as { samples: Sample[] }
).samples;

const rel = (pred: number, truth: number) => (pred - truth) / truth;
const frac = (rows: Sample[], ok: (s: Sample) => boolean) => rows.filter(ok).length / rows.length;
const m = (script: string, font: EqFontName | string = "HancomEQN"): [number, number, number] => {
  const r = measureEquation(script, font);
  return [r.width, r.height, r.baseLine];
};

test("표본: 300개 이하이고 두 글꼴이 모두 있다", () => {
  assert.ok(samples.length > 0 && samples.length <= 300, String(samples.length));
  assert.deepEqual(new Set(samples.map((s) => s.font)), new Set(FONTS));
});

test("앱과 같은 숫자 — 표본 전부(폭·높이·기준선 한 글자도 다르지 않음)", () => {
  const bad = samples
    .map((s) => ({ s, got: m(s.script, s.font) }))
    .filter(({ s, got }) => got.some((v, i) => v !== s.calc[i]))
    .map(({ s, got }) => `${s.font} ${JSON.stringify(s.script)} py=${s.calc} ts=${got}`);
  assert.equal(bad.length, 0, bad.slice(0, 5).join("\n"));
});

for (const font of FONTS) {
  test(`${font} 말뭉치 표본 — 폭·높이·기준선이 한/글 실측에 가깝다`, () => {
    const rows = samples.filter((s) => s.font === font && s.src === "corpus");
    const g = (s: Sample) => m(s.script, font);
    const w1 = frac(rows, (s) => Math.abs(rel(g(s)[0], s.truth[0])) <= 0.01);
    const w3 = frac(rows, (s) => Math.abs(rel(g(s)[0], s.truth[0])) <= 0.03);
    const h1 = frac(rows, (s) => Math.abs(rel(g(s)[1], s.truth[1])) <= 0.01);
    const h3 = frac(rows, (s) => Math.abs(rel(g(s)[1], s.truth[1])) <= 0.03);
    const b1 = frac(rows, (s) => Math.abs(g(s)[2] - s.truth[2]) <= 1);
    assert.ok(w1 >= 0.95 && w3 >= 0.98, `폭 ±1% ${w1} · ±3% ${w3}`);
    assert.ok(h1 >= 0.95 && h3 >= 0.98, `높이 ±1% ${h1} · ±3% ${h3}`);
    assert.ok(b1 >= 0.98, `기준선 ±1 ${b1}`);
    const under = rows.filter((s) => rel(g(s)[0], s.truth[0]) < -0.05).map((s) => s.script);
    assert.equal(under.length, 0, `폭을 5% 넘게 작게 어림: ${under.slice(0, 3).join(" | ")}`);
  });

  test(`${font} 구조별 합성 표본 — 조금 느슨한 기준`, () => {
    const rows = samples.filter((s) => s.font === font && s.src === "synth");
    const g = (s: Sample) => m(s.script, font);
    const w3 = frac(rows, (s) => Math.abs(rel(g(s)[0], s.truth[0])) <= 0.03);
    const h3 = frac(rows, (s) => Math.abs(rel(g(s)[1], s.truth[1])) <= 0.03);
    assert.ok(w3 >= 0.9 && h3 >= 0.95, `폭 ±3% ${w3} · 높이 ±3% ${h3}`);
  });
}

test("글꼴에 따라 크기가 달라지는 수식이 있다(글꼴별 표)", () => {
  const both = new Map<string, Map<string, string>>();
  for (const s of samples) {
    if (!both.has(s.script)) both.set(s.script, new Map());
    both.get(s.script)!.set(s.font, m(s.script, s.font).join(","));
  }
  const differ = [...both.values()].filter((v) => v.size === 2 && v.get("HancomEQN") !== v.get("HYhwpEQ")).length;
  assert.ok(differ > 0, String(differ));
});

// 한/글(COM)이 직접 잰 값 — (수식, 폭, 높이, 기준선). 폭·높이는 정확히, 기준선은 ±1. 앱 시험(test_hwp_eq_metrics.py)과 같은 목록.
const EXACT_HANCOM: Array<[string, number, number, number]> = [
  ["A", 825, 975, 86],
  ["A^{2}", 1350, 1163, 89], // 대문자 뒤 위첨자: 기울임 여백 150이 뒤에 붙는다
  ["x^{2}", 975, 1163, 89], // 소문자는 여백 없음
  ["A^{2}B", 2100, 1163, 89],
  ["A^{2}+1", 2890, 1163, 89], // 뒤에 연산자(표 간격 200)가 오면 여백은 들어가지 않는다
  ["A^{2}LEQ B", 3510, 1163, 89],
  ["(A^{2})", 2050, 1163, 89],
  ["A_{2x}^{2}", 1800, 1365, 76], // 아래·위첨자가 같이 있으면 더 넓은 쪽 + 여백
  ["hat{a}^{2}", 900, 1358, 90], // 장식 뒤 첨자: 장식이 내용+첨자 전체를 씌운다
  ["vec{a}^{2}", 1005, 1358, 90],
  ["arch{a}", 600, 1235, 84], // 호: 위 195·아래 65, 최소 폭 600
  ["dot{i}", 525, 1170, 89], // 점류 최소 폭 525
  ["bar{.}", 630, 1170, 89], // 위줄류 최소 폭 630
  ["vec{i}", 525, 1170, 89],
  ['"x+1"', 2230, 975, 86], // 따옴표 글 안에서도 글자 갈래 간격이 붙는다
  ['"정답: "', 2945, 1000, 86],
  ["A over B", 1325, 2250, 66],
  ["{A^{2}} over {B}", 1850, 2438, 69],
];

test(`한/글 실측과 같은 대표 수식 ${EXACT_HANCOM.length}개`, () => {
  const bad: string[] = [];
  for (const [script, w, h, bl] of EXACT_HANCOM) {
    const got = m(script, "HancomEQN");
    if (got[0] !== w || got[1] !== h || Math.abs(got[2] - bl) > 1) bad.push(`${script}: 기대 ${w},${h},${bl} 실제 ${got}`);
  }
  assert.equal(bad.length, 0, bad.join("\n"));
});

test("엉뚱한 입력: 예외 없이 정수·0 아님·기준선 0~100", () => {
  const odd = ["", " ", "{", "}", "^", "_", "over", "{}", "left(", "right)", "cases{", "#", "&", "sqrt", "root", "matrix{", "x^", "x_",
    "\x00", '"abc', "$", "\\frac{1}{2}", "∑∫", "𝑥²", "가나다라마바사"];
  const bad: string[] = [];
  for (const s of odd) {
    for (const f of FONTS) {
      const r = measureEquation(s, f);
      const ok = Number.isInteger(r.width) && Number.isInteger(r.height) && Number.isInteger(r.baseLine) &&
        r.width >= 1 && r.height >= 1 && r.baseLine >= 0 && r.baseLine <= 100;
      if (!ok) bad.push(`${JSON.stringify(s)} ${f} ${JSON.stringify(r)}`);
    }
  }
  assert.equal(bad.length, 0, bad.slice(0, 3).join("\n"));
});

test("글꼴 이름이 틀리면 HancomEQN, 값이 없어도 크기를 돌려준다", () => {
  assert.deepEqual(m("x^{2}", "엉터리"), m("x^{2}", "HancomEQN"));
  assert.deepEqual(m("toString", "constructor"), m("toString", "HancomEQN")); // 객체 기본 이름이 글꼴·낱말로 새지 않는다
  assert.ok(measureEquation(null as unknown as string, "HancomEQN").width > 0);
  assert.ok(measureEquation(undefined as unknown as string, "HYhwpEQ").height > 0);
});

test("모르는 기호는 큰 쪽(한 글자 폭 1050)으로 어림한다", () => {
  assert.ok(m("△")[0] >= 1050, String(m("△")));
  assert.ok(m("bar{△}")[0] >= 1050 + 105, String(m("bar{△}")));
  // 파이썬(코드 포인트)과 달리 UTF-16 으로 세면 글자 수가 어긋나는 '𝑥²' 같은 입력도 같은 값:
  // 알 수 없는 기호 둘(코드 포인트 2개)이 한 글자 폭 1050 씩 → 폭 2100 (앱 시험과 같은 기대값)
  assert.deepEqual(m("𝑥²"), [2100, 975, 86]);
  assert.deepEqual(m("𝑥²", "HYhwpEQ"), [2100, 975, 86]);
  assert.notDeepEqual(m("𝑥²"), [3 * 1050, 975, 86]); // UTF-16 으로 세면(3) 이 값이 나온다 — 그렇게 세지 않는다
});

test("병적으로 깊은 중첩·무작위 문장에도 멈추지 않고 큰 쪽 어림값을 낸다", () => {
  const deep = ["{".repeat(200) + "x" + "}".repeat(200), "sqrt ".repeat(500) + "x", "x" + "^2".repeat(500), "a over b ".repeat(300),
    "x" + "^{2".repeat(300) + "}".repeat(300)];
  const t0 = performance.now();
  const res = deep.map((s) => m(s));
  const dt = performance.now() - t0;
  assert.ok(res.every(([w, h]) => w > 0 && h > 0), JSON.stringify(res));
  assert.ok(dt < 1000, `${dt}ms`);

  // 파이썬 시험과 같은 무작위 생성기는 아니지만(결과 대조는 큰 대조 스크립트가 맡음) 같은 재료로 예외·0 크기가 없는지 본다
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const alpha = [..."abcxyzAB012+-=()[]{}^_#&~`\"' \t\n.,"].concat(["over ", "sqrt", "left", "right", "cases{", "pile{", "rm ", "bold ", "hat",
    "vec", "sum", "int", "root", "of ", "atop", "TIMES", "alpha", "가나다", "→", "△"]);
  let errs = 0;
  for (let i = 0; i < 3000; i++) {
    const n = Math.floor(rnd() * 41);
    let s = "";
    for (let k = 0; k < n; k++) s += alpha[Math.floor(rnd() * alpha.length)];
    const f = FONTS[Math.floor(rnd() * 2)];
    const r = measureEquation(s, f);
    if (!(r.width >= 1 && r.height >= 1 && r.baseLine >= 0 && r.baseLine <= 100 && Number.isInteger(r.width + r.height + r.baseLine))) errs++;
  }
  assert.equal(errs, 0);
});

test("속도 — 수식 300개(30문제 분량)를 50ms 안에", () => {
  const scripts = samples.filter((s) => s.src === "corpus").map((s) => s.script);
  const batch = [...scripts, ...scripts, ...scripts].slice(0, 300);
  measureEquation(batch[0], "HancomEQN"); // 첫 호출(표 적재)은 빼고
  let ms = Infinity;
  for (let k = 0; k < 3; k++) {
    // 순간적으로 바쁜 PC 에서 한 번 튀는 것은 빼고 가장 빠른 쪽
    const t0 = performance.now();
    for (const s of batch) measureEquation(s, "HancomEQN");
    ms = Math.min(ms, performance.now() - t0);
  }
  assert.ok(ms < 50, `${ms.toFixed(1)}ms`);
});

// ── 검수 반영(2차) ─────────────────────────────────────────────────────────────────────────────────
// 앱 시험(tests/test_hwp_eq_metrics.py)과 같은 표를 읽는다(eq-metrics.cases.json — `python tools/eq_metrics/export_cases.py <이 폴더>/eq-metrics.cases.json`).
// 수식은 전부 합성식(특정 시험지 수식이 아님)이다. 한/글(COM)이 두 글꼴로 직접 잰 값.
type ExactRow = [string, EqFontName, number, number, number]; // 수식, 글꼴, 폭, 높이, 기준선
type NearRow = [string, EqFontName, number, number, number, number, number, number]; // + 계산기 폭·높이·기준선
const cases = JSON.parse(readFileSync(new URL("./eq-metrics.cases.json", import.meta.url), "utf8")) as {
  exact: ExactRow[];
  near: NearRow[];
  braceTail: NearRow[];
};
interface ReproSample {
  font: EqFontName;
  script: string;
  truth: [number, number, number] | null;
  calc: [number, number, number];
  dev: "" | "under" | "over";
}
const repro = JSON.parse(readFileSync(new URL("./eq-metrics.repro.json", import.meta.url), "utf8")) as {
  samples: ReproSample[];
  meta: { under: number; over: number };
};

test(`한/글이 두 글꼴로 직접 잰 값과 같은 수식 ${cases.exact.length}개(굵게·밑줄·그리스·행렬·cases·짝 없는 }·left/right 뒤 잘못된 것·상자·묶음…)`, () => {
  const bad: string[] = [];
  for (const [script, font, w, h, bl] of cases.exact) {
    const got = m(script, font);
    if (got[0] !== w || got[1] !== h || Math.abs(got[2] - bl) > 1) bad.push(`${font} ${script}: 기대 ${w},${h},${bl} 실제 ${got}`);
  }
  assert.ok(cases.exact.length >= 100, String(cases.exact.length));
  assert.equal(bad.length, 0, bad.slice(0, 4).join("\n"));
});

test(`한/글 실측에 아주 가까운 수식 ${cases.near.length}개 — 작게 어림 ≤1%·크게 ≤+15%·계산기 값 고정`, () => {
  const bad: string[] = [];
  for (const [script, font, tw, th, , cw, ch, cb] of cases.near) {
    const got = m(script, font);
    if (got[0] !== cw || got[1] !== ch || got[2] !== cb) bad.push(`값 변함 ${font} ${script}: ${got} (기록 ${cw},${ch},${cb})`);
    if (got[0] < tw * 0.99 || got[1] < th * 0.99) bad.push(`실측보다 1% 넘게 작음 ${font} ${script}: ${got} (실측 ${tw},${th})`);
    if (got[0] > tw * 1.15 || got[1] > th * 1.15) bad.push(`실측보다 15% 넘게 큼 ${font} ${script}: ${got} (실측 ${tw},${th})`);
  }
  assert.equal(bad.length, 0, bad.slice(0, 4).join("\n"));
});

test(`윗·아랫묶음 뒤에 다른 요소가 오면 높이가 쌓인다 — 높이 실측 -1%~+10%·폭은 작게 어림하지 않음 ${cases.braceTail.length}개`, () => {
  const bad: string[] = [];
  for (const [script, font, tw, th, , cw, ch, cb] of cases.braceTail) {
    const got = m(script, font);
    if (got[0] !== cw || got[1] !== ch || got[2] !== cb) bad.push(`값 변함 ${font} ${script}: ${got} (기록 ${cw},${ch},${cb})`);
    if (got[1] < th * 0.99 || got[1] > th * 1.1) bad.push(`높이 범위 밖 ${font} ${script}: ${got[1]} (실측 ${th})`);
    if (got[0] < tw * 0.99 || got[0] > tw * 1.6) bad.push(`폭 범위 밖 ${font} ${script}: ${got[0]} (실측 ${tw})`);
  }
  assert.equal(bad.length, 0, bad.slice(0, 4).join("\n"));
  assert.ok(m("underbrace{a}_{n} x")[1] - m("underbrace{a}_{n}")[1] >= 900); // 뒤 요소가 있으면 한 줄(약 975) 더 커진다
  assert.ok(m("x underbrace{a}_{n}")[1] < 1800); // 앞 요소는 쌓이지 않는다
});

test("재현 표본(검수가 찾은 틀린 입력과 같은 갈래의 합성식 — 한/글 실측) — 앱과 같은 값·작게 어림한 건 알려진 것뿐", () => {
  const rows = repro.samples.filter((s) => s.truth !== null) as Array<ReproSample & { truth: [number, number, number] }>;
  assert.ok(rows.length >= 1000 && new Set(rows.map((s) => s.font)).size === 2, String(rows.length));
  const drift = rows
    .map((s) => ({ s, got: m(s.script, s.font) }))
    .filter(({ s, got }) => got.some((v, i) => v !== s.calc[i]))
    .map(({ s, got }) => `${s.font} ${JSON.stringify(s.script)} py=${s.calc} ts=${got}`);
  assert.equal(drift.length, 0, `앱(파이썬)과 값이 다름 ${drift.length}개\n${drift.slice(0, 4).join("\n")}`);
  let under = 0;
  let over = 0;
  let deep = 0;
  let deepH = 0;
  const flagWrong: string[] = [];
  for (const s of rows) {
    const got = m(s.script, s.font);
    const u = got[0] < s.truth[0] * 0.99 || got[1] < s.truth[1] * 0.99;
    const o = got[0] > s.truth[0] * 1.15 || got[1] > s.truth[1] * 1.15;
    if (u) under++;
    else if (o) over++;
    if (got[0] < s.truth[0] * 0.95) deep++;
    if (got[1] < s.truth[1] * 0.95) deepH++;
    if (s.dev !== (u ? "under" : o ? "over" : "")) flagWrong.push(`${s.font} ${s.script} dev=${s.dev}`);
  }
  assert.equal(flagWrong.length, 0, flagWrong.slice(0, 3).join("\n"));
  assert.ok(under <= repro.meta.under, `1% 넘게 작게 어림 ${under} > 기록 ${repro.meta.under}`);
  assert.ok(over <= repro.meta.over, `15% 넘게 크게 어림 ${over} > 기록 ${repro.meta.over}`);
  assert.ok(deep <= 17, `폭을 5% 넘게 작게 어림 ${deep} > 알려진 17`);
  // 높이도 잠근다 — 알려진 것은 'a left dyad x right| b' 2건(두 글꼴, 앱 시험과 같음)
  assert.ok(deepH <= 2, `높이를 5% 넘게 작게 어림 ${deepH} > 알려진 2`);
});

test("표본에서 폭·높이를 1% 넘게 작게 어림한 것이 하나도 없다(말뭉치·구조별 합성) — 작으면 한/글 화면에서 겹친다", () => {
  for (const src of ["synth", "corpus"] as const) {
    const rows = samples.filter((s) => s.src === src);
    const bad = rows
      .map((s) => ({ s, got: m(s.script, s.font) }))
      .filter(({ s, got }) => got[0] < s.truth[0] * 0.99 || got[1] < s.truth[1] * 0.99)
      .map(({ s, got }) => `${s.font} ${s.script} 실측 ${s.truth} 계산 ${got}`);
    assert.ok(rows.length >= 100, String(rows.length));
    assert.equal(bad.length, 0, `${src}: ${bad.slice(0, 3).join("\n")}`);
  }
});

test("병적 입력(약 5,000~10,000자) 13종 × 두 글꼴 — 각각 100ms 안, 행렬 칸 채우기는 칸 수에 제곱으로 늘지 않는다", () => {
  const inputs: Record<string, string> = {
    "행렬 '&'×2500+'#'×2500": "matrix{" + "&".repeat(2500) + "#".repeat(2500) + "}",
    "행렬 '&'×5000+'#'×5000(약 10,000자 — 자바스크립트는 빨라서 5,000자로는 제곱 늘어남을 못 잡는다)": "matrix{" + "&".repeat(5000) + "#".repeat(5000) + "}",
    "행렬 200줄×최대 30칸": "matrix{" + Array.from({ length: 200 }, (_, i) => Array.from({ length: (i * 7) % 30 + 1 }, () => "a").join(" & ")).join(" # ") + "}",
    "cases 300줄": "cases{" + Array.from({ length: 300 }, (_, i) => "x & " + "1+".repeat(i % 10) + "1").join(" # ") + "}",
    "left ( ×800": "left ( ".repeat(800),
    "{ ×5000": "{".repeat(5000),
    "} ×5000": "}".repeat(5000),
    "x_{1} ×1000": "x_{1}".repeat(1000),
    "a over b ×550": "a over b ".repeat(550),
    "첨자 x^{2}_{3} ×500": "x^{2}_{3}".repeat(500),
    "right ×800": "right ".repeat(800),
    "a_{n} 더하기 ×900": Array(900).fill("a_{n}").join("+"),
    "따옴표 글 ×800": '"abc" '.repeat(800),
  };
  const slow: string[] = [];
  for (const [name, s] of Object.entries(inputs)) {
    for (const f of FONTS) {
      const t0 = performance.now();
      const [w, h, bl] = m(s, f);
      const ms = performance.now() - t0;
      if (ms > 100 || w < 1 || h < 1 || bl < 0 || bl > 100) slow.push(`${name} ${f} ${ms.toFixed(0)}ms ${[w, h, bl]}`);
    }
  }
  assert.equal(slow.length, 0, slow.join("\n"));
  assert.deepEqual(m("matrix{" + "&".repeat(2500) + "#".repeat(2500) + "}"), [1750500, 2876000, 50]); // 앱 시험과 같은 값
});

test("중첩 한도(MAX_DEPTH): 99겹까지는 정상 계산, 100겹부터는 글자 수×700·높이 2400·기준선 66", () => {
  const ok = "{".repeat(99) + "x" + "}".repeat(99);
  const deep = "{".repeat(100) + "x" + "}".repeat(100);
  for (const f of FONTS) {
    assert.deepEqual(m(ok, f), [600, 975, 86], f);
    assert.deepEqual(m(deep, f), [deep.length * 700, 2400, 66], f);
  }
  const s = "x" + "^2".repeat(500);
  assert.deepEqual(m(s), [s.length * 700, 2400, 66]);
  // 글자 수는 코드 포인트로 센다(파이썬 len 과 같게) — U+1D465(수학 이탤릭 x)는 UTF-16 두 칸이지만 한 글자(12-15 재검수 지적)
  const astral = "{".repeat(100) + "\u{1D465}" + "}".repeat(100);
  assert.deepEqual(m(astral), [201 * 700, 2400, 66]);
});

test("글꼴 이름 정규화·글자 아닌 입력·키 큰 괄호·굵게·PILE·overbrace 같은 낱말 처리", () => {
  // 모르는 글꼴 이름은 HancomEQN 표 하나만 쓴다(HYhwpEQ 가 아님) — 글꼴마다 폭이 다른 수식(HancomEQN 600 · HYhwpEQ 525)으로 구분
  const pile = "PILE{a # b # c # d}";
  assert.deepEqual(m(pile, "HYHWPEQ"), [600, 4350, 58]);
  assert.deepEqual(m(pile, "HancomEQN"), [600, 4350, 58]);
  assert.deepEqual(m(pile, "HYhwpEQ"), [525, 4350, 58]);
  assert.deepEqual(m(pile, "toString"), [600, 4350, 58]); // 객체 기본 이름도 같다
  assert.deepEqual(m(pile, undefined as unknown as string), [600, 4350, 58]);
  for (const bad of [123, ["x"], { a: 1 }, 4.5]) {
    assert.deepEqual(m(bad as unknown as string), [700, 2400, 66]); // 글자 아닌 입력은 글자 수 1 로 보고 큰 쪽(앱과 같은 값)
  }
  assert.ok(m("left lbrace cases{x # x # x # x} right .")[0] > m("left lbrace cases{x} right .")[0]); // 키 큰 중괄호는 본문이 높을수록 넓다
  assert.ok(m("bold{xyz}")[0] > m("xyz")[0]); // 굵게가 더 넓다
  assert.notDeepEqual(m("PILE{a # b}"), m("PI le{a # b}")); // PILE 은 PI+le 로 쪼개지지 않는다
  assert.ok(m("overbrace{a+b}")[1] < 2000); // overbrace 가 over+brace(분수)로 쪼개지지 않는다
});

// ── 조립기 연동: 문서에 들어간 모든 수식의 sz·baseLine 이 계산기 값과 같고, 0 이 없다 ──
const parity = JSON.parse(readFileSync(new URL("./hwpx.parity.json", import.meta.url), "utf8")) as {
  now: string;
  images: ImageTable;
  cases: RecordedCase[];
};
const imageCache = new Map<string, Uint8Array>();
const loadImage = (id: string) => {
  let v = imageCache.get(id);
  if (!v) {
    v = new Uint8Array(Buffer.from(parity.images[id].b64!, "base64"));
    imageCache.set(id, v);
  }
  return v;
};
const unescapeXml = (s: string) => s.replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
const EQ = /<hp:equation\b[^>]*?baseLine="(\d+)"[^>]*?font="([^"]+)"><hp:sz width="(\d+)" widthRelTo="ABSOLUTE" height="(\d+)"[^>]*?>[\s\S]*?<hp:script>([\s\S]*?)<\/hp:script><\/hp:equation>/g;

test("조립기: 문서 속 모든 수식의 sz·baseLine 이 계산기 값과 같고 0이 없다", () => {
  let total = 0;
  const fontsSeen = new Set<string>();
  for (const c of parity.cases) {
    const zip = buildHwpx(toProblems(c.problems, loadImage), { now: new Date(parity.now) });
    const xml = new TextDecoder().decode(unzipSync(zip)["Contents/section0.xml"]);
    const count = (xml.match(/<hp:equation\b/g) ?? []).length;
    let seen = 0;
    for (const mt of xml.matchAll(EQ)) {
      seen++;
      total++;
      const [, bl, font, w, h, rawScript] = mt;
      fontsSeen.add(font);
      const want = measureEquation(unescapeXml(rawScript), font);
      assert.ok(Number(w) > 0 && Number(h) > 0, `${c.name}: 크기 0 수식`);
      assert.deepEqual([Number(w), Number(h), Number(bl)], [want.width, want.height, want.baseLine], `${c.name}: ${rawScript}`);
    }
    assert.equal(seen, count, `${c.name}: 수식 ${count}개 중 ${seen}개만 읽힘(정규식 점검)`);
    assert.ok(!/<hp:sz width="0" widthRelTo="ABSOLUTE" height="0"/.test(xml), `${c.name}: width=0 수식이 남음`);
  }
  assert.ok(total > 100, String(total));
  // 미주가 있는 문서는 HYhwpEQ, 없으면 HancomEQN — 두 글꼴 다 시험에 나온다
  assert.deepEqual([...fontsSeen].sort(), ["HYhwpEQ", "HancomEQN"]);
});
