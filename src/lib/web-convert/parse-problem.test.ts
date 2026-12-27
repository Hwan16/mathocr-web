import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { type RecordedEntry, compareEntries } from "../hwpx/parity.ts";
import { buildHwpx } from "../hwpx/writer.ts";
import { splitTextAndLatex as webToolSplit } from "../latex-to-hwp.ts";
import { OCR_FAILED_TEXT, attachFigures, failedProblem } from "./assemble-input.ts";
import {
  ProblemParseError,
  isRetryableParseError,
  parseContent,
  parseProblemPayload,
  parseProblemResponse,
  pyJsonLoads,
  sanitizeInvalidJsonEscapes,
} from "./parse-problem.ts";
import { type WebProblem, toAssemblerProblems } from "./types.ts";

// 앱(부모 repo src/structure_analyzer.py·ocr_pipeline.py)이 같은 응답으로 낸 결과 — 부모 repo
// `python tools/web_convert_parity/make_parse_parity.py small --web <web 폴더>`로 다시 만든다.
// 출처: 공개 모의고사 기록 응답 원문 + 합성 응답(케이스별 출처는 JSON "sources").
type Expected = { problem?: WebProblem; error?: string; retried?: boolean };
const parity = JSON.parse(readFileSync(new URL("./parse-problem.parity.json", import.meta.url), "utf8")) as {
  now: string;
  sources: Record<string, string>;
  cases: Array<Expected & { name: string; number: number; raw?: string; payload?: unknown }>;
  contents: Array<{ name: string; content: unknown; elements?: unknown[]; error?: string }>;
  assembled: Array<{
    name: string;
    items: Array<{
      kind: "raw" | "failed";
      raw?: string;
      number: number;
      image?: string;
      figures?: string[];
      answer?: string;
      answerMode?: "auto" | "multiple_choice" | "short_answer";
    }>;
    entries: RecordedEntry[];
  }>;
  images: Record<string, { b64: string }>;
  blobs: Record<string, string>;
};

/** 실패를 앱 모양(예외 이름·재시도 여부)으로 */
function outcome(run: () => WebProblem): Expected {
  try {
    return { problem: run() };
  } catch (e) {
    if (!(e instanceof ProblemParseError)) throw e;
    return { error: e.pyType, retried: e.retryable };
  }
}

test("모든 케이스에 출처가 있다(공개 저장소 점검)", () => {
  const names = [...parity.cases, ...parity.contents, ...parity.assembled].map((c) => c.name);
  assert.deepEqual(names.filter((n) => !parity.sources[n]), []);
});

test(`앱과 같은 해석 — 응답 원문·본문 (${parity.cases.length}건)`, () => {
  const diffs: string[] = [];
  for (const c of parity.cases) {
    const got = outcome(() =>
      c.payload !== undefined ? parseProblemPayload(c.payload, c.number) : parseProblemResponse(c.raw!, c.number),
    );
    const want: Expected = c.problem ? { problem: c.problem } : { error: c.error, retried: c.retried };
    try {
      assert.deepEqual(got, want);
    } catch {
      diffs.push(`${c.name}\n  앱: ${JSON.stringify(want).slice(0, 600)}\n  웹: ${JSON.stringify(got).slice(0, 600)}`);
    }
  }
  assert.equal(diffs.length, 0, diffs.join("\n\n"));
});

test(`앱과 같은 content 해석 — 해설·보기 자리 (${parity.contents.length}건)`, () => {
  for (const c of parity.contents) {
    if (c.error) {
      assert.throws(() => parseContent(c.content as never, false), (e) => e instanceof ProblemParseError && e.pyType === c.error, c.name);
    } else {
      assert.deepEqual(parseContent(c.content as never, false), c.elements, c.name);
    }
  }
});

const images = new Map<string, Uint8Array>();
const loadImage = (ref: string) => {
  let v = images.get(ref);
  if (!v) {
    const rec = parity.images[ref];
    if (!rec) throw new Error(`모르는 그림 ${ref}`);
    v = new Uint8Array(Buffer.from(rec.b64, "base64"));
    images.set(ref, v);
  }
  return v;
};

for (const a of parity.assembled) {
  test(`해석 → 조립: 앱과 같은 HWPX — ${a.name} (${a.items.length}문제)`, () => {
    const problems = a.items.map((it) => {
      const p =
        it.kind === "raw"
          ? parseProblemResponse(it.raw!, it.number)
          : failedProblem(it.number, it.image!, { answer: it.answer, answerMode: it.answerMode });
      return attachFigures(p, it.figures ?? []);
    });
    const zip = buildHwpx(toAssemblerProblems(problems, loadImage), { now: new Date(parity.now) });
    const diffs = compareEntries(a.entries, zip, (sha) => parity.blobs[sha]);
    assert.equal(diffs.length, 0, diffs.join("\n\n"));
  });
}

// ── 앱과 일부러 다른 곳(parse-problem.ts 머리말) — 앱은 조립 때 문서 전체가 실패하거나 str()로 찍는 값 ──

const one = (item: string) => `{"content": [${item}]}`;
const failsWith = (raw: string, pyType: string, retryable = false) =>
  assert.throws(
    () => parseProblemResponse(raw, 1),
    (e) => e instanceof ProblemParseError && e.pyType === pyType && e.retryable === retryable,
    raw,
  );

test("글 값이 글이 아니면 그 문제만 실패(재시도 안 함) — 앱은 글 자리에 두었다가 문서 전체가 실패", () => {
  for (const v of ["null", "0", "false", "[]", "{}", "0.0"]) failsWith(one(`{"type": "text", "value": ${v}}`), "TypeError");
});

test("수식 값이 거짓(0·false·[]·{})이면 null(앱: 빈 수식), 참인 글 아닌 값이면 실패", () => {
  for (const v of ["null", "0", "false", "[]", "{}"]) {
    const p = parseProblemResponse(one(`{"type": "math_inline", "value": ${v}}`), 1);
    assert.deepEqual(p.elements, [{ type: "equation", content: "", inline: true, latex: null }], v);
  }
  for (const v of ["5", "true", '["x"]', '{"a": 1}', "NaN"]) failsWith(one(`{"type": "math_block", "value": ${v}}`), "TypeError");
});

test("보기 번호가 글이 아니면 실패 — 앱은 str()로 찍음", () => {
  for (const v of ["1", "null", "true"]) failsWith(`{"content": [], "choices": [{"label": ${v}, "content": []}]}`, "TypeError");
});

test("아주 깊은 중첩은 스택이 넘치지 않고 RecursionError(재시도 안 함)", () => {
  const deep = '{"content": ' + "[".repeat(5000) + "]".repeat(5000) + "}";
  failsWith(deep, "RecursionError");
  // 얕은 중첩은 그대로 읽는다
  assert.deepEqual(pyJsonLoads("[".repeat(50) + "]".repeat(50)), JSON.parse("[".repeat(50) + "]".repeat(50)));
});

// ── 작은 단위 ──

test("JSON 깨짐 판정 — JSONDecodeError·KeyError·IndexError·API 오류만 재시도", () => {
  const err = (f: () => unknown) => {
    try {
      f();
    } catch (e) {
      return e;
    }
    throw new Error("실패해야 함");
  };
  assert.equal(isRetryableParseError(err(() => parseProblemResponse("```json\n{\"content\": [", 1))), true);
  assert.equal(isRetryableParseError(err(() => parseProblemPayload({ error: "overloaded" }, 1))), true);
  assert.equal(isRetryableParseError(err(() => parseProblemPayload({ content: [] }, 1))), true);
  assert.equal(isRetryableParseError(err(() => parseProblemResponse("[1]", 1))), false);
  assert.equal(isRetryableParseError(err(() => parseProblemResponse('{"content": null}', 1))), false);
  assert.equal(isRetryableParseError(new Error("x")), false);
});

test("pyJsonLoads — Python json.loads처럼 NaN·Infinity를 받고 BOM·후행 쉼표·날 제어 문자는 거절", () => {
  const v = pyJsonLoads('{"a": NaN, "b": -Infinity, "c": [1, 2.5e1, -0], "d": "\\ud83d\\ude00\\u00e9"}') as Record<string, unknown>;
  assert.ok(Number.isNaN(v.a));
  assert.equal(v.b, -Infinity);
  assert.deepEqual(v.c, [1, 25, -0]);
  assert.equal(v.d, "😀é");
  for (const bad of ["﻿{}", "[1,]", '{"a": 1,}', '"a\nb"', "01", "1.", "-", "", "  ", "{} x", "nul", "'a'"]) {
    assert.throws(() => pyJsonLoads(bad), (e) => e instanceof ProblemParseError && e.pyType === "JSONDecodeError", JSON.stringify(bad));
  }
  // __proto__ 키는 그냥 키
  const p = pyJsonLoads('{"__proto__": {"x": 1}}') as Record<string, unknown>;
  assert.deepEqual(Object.keys(p), ["__proto__"]);
  assert.equal(Object.getPrototypeOf(p), null);
});

test("백슬래시 정리 — LaTeX 명령은 두 개로, JSON 이스케이프는 그대로(코드 포인트 단위)", () => {
  assert.equal(sanitizeInvalidJsonEscapes("\\frac \\leq \\n 1 \\\\ \\\" \\/ \\u00e9 \\uZZ"), "\\\\frac \\\\leq \\n 1 \\\\ \\\" \\/ \\u00e9 \\\\uZZ");
  assert.equal(sanitizeInvalidJsonEscapes("\\b𝑥 \\t😀 끝\\"), "\\\\b𝑥 \\t😀 끝\\\\");
});

test("글 속 LaTeX 떼기는 Python strip 기준 — BOM(\\ufeff)은 글자, \\x85는 공백 (웹 수식 변환기 splitTextAndLatex와 다른 점)", () => {
  const p = parseProblemResponse(one('{"type": "text", "value": "가\\ufeff\\\\beta\\ufeff나\\u0085\\\\gamma\\u0085"}'), 1);
  assert.deepEqual(p.elements, [
    { type: "text", content: "가" },
    { type: "equation", content: "", inline: true, latex: "﻿\\beta﻿" },
    { type: "text", content: "나\x85" },
    { type: "equation", content: "", inline: true, latex: "\\gamma" },
    { type: "text", content: "\x85" },
  ]);
  // 웹 수식 변환기(lib/latex-to-hwp.ts)는 JS \s로 벗겨 BOM을 공백으로 본다 — 결과 해석은 그 함수를 쓰지 않는다
  assert.notDeepEqual(webToolSplit("나﻿\\beta﻿"), [["text", "나"], ["math", "﻿\\beta﻿"]]);
});

test("실패 대체·그림 붙이기 — 앱 converter_worker와 같은 모양, 원본은 그대로", () => {
  const f = failedProblem(3, "failcrop:3", { answer: "", answerLatex: "", answerMode: null });
  assert.deepEqual(f, {
    number: 3,
    elements: [{ type: "text", content: OCR_FAILED_TEXT }, { type: "image", ref: "failcrop:3", width: null, height: null }],
    choices: [],
    answer: null,
    answerLatex: null,
    answerMode: "auto",
    solutionElements: [],
    endnoteNote: null,
  });
  const g = attachFigures(f, ["fig:p1:k1", "fig:p1:k2"]);
  assert.equal(f.elements.length, 2);
  assert.deepEqual(g.elements.slice(2), [
    { type: "line_break" },
    { type: "image", ref: "fig:p1:k1", width: null, height: null },
    { type: "line_break" },
    { type: "image", ref: "fig:p1:k2", width: null, height: null },
  ]);
  assert.equal(attachFigures(f, []), f);
});

test("toAssemblerProblems — ref를 바이트로, 모르는 ref는 오류, 원본은 그대로", () => {
  const web: WebProblem[] = [
    {
      number: 1,
      elements: [
        { type: "box", kind: "bogi", elements: [{ type: "text", content: "ㄱ" }] },
        { type: "table", rows: [[[{ type: "image", ref: "a" }], []]] },
        { type: "image", ref: "a", width: 30, height: 20 },
      ],
      choices: [{ label: "①", elements: [{ type: "image", ref: "a" }] }],
    },
  ];
  const bytes = new Uint8Array([1, 2, 3]);
  const [p] = toAssemblerProblems(web, (ref) => {
    if (ref !== "a") throw new Error(ref);
    return bytes;
  });
  assert.deepEqual(p.elements[2], { type: "image", data: bytes, width: 30, height: 20 });
  assert.equal((p.choices![0].elements[0] as { data: Uint8Array }).data, bytes);
  assert.equal(p.solutionElements, undefined);
  assert.equal(web[0].elements[2].type, "image");
  assert.throws(() => toAssemblerProblems([{ number: 1, elements: [{ type: "image", ref: "b" }] }], () => {
    throw new Error("모르는 그림 b");
  }), /모르는 그림/);
});
