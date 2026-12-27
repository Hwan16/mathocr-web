// 정답이 들어간 HWPX — 웹이 만든 파일이 앱이 만든 파일과 zip 항목 전부(미주 XML 포함) 같은지.
// 재료 answers.app-output.json 은 scripts/answers_app_output.py 가 앱 코드(해석·인식 실패 대체·HwpxWriter)로 만든 것이다
// (객관식·주관식·수식 정답, XML 예약 글자·한글·긴 글, 인식 실패 사진에 붙은 정답, 무응답).
// 웹 쪽은 실제 흐름과 같은 길(toAssembleItems → assembleHwpx)로 같은 입력을 조립한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { compareEntries, type RecordedEntry, zipDirectory } from "../../hwpx/parity.ts";
import { answerFields, applyBulk, parseBulkAnswers, type AnswerEntry, type AnswerKind } from "../answers.ts";
import { parseProblemResponse } from "../parse-problem.ts";
import { assembleHwpx } from "./assemble.ts";
import { toAssembleItems, type FlowItem } from "./conversion-flow.ts";
import type { JobImages } from "./job-store.ts";

interface Scenario {
  name: string;
  items: Array<{
    kind: "raw" | "failed";
    number: number;
    raw?: string;
    image?: string;
    entry: { kind: AnswerKind; text: string } | null;
    app: { answer: string | null; answerLatex: string | null; answerMode: "auto" | "multiple_choice" | "short_answer" };
  }>;
  entries: RecordedEntry[];
}

const fixture = JSON.parse(readFileSync(new URL("./answers.app-output.json", import.meta.url), "utf8")) as {
  now: string;
  scenarios: Scenario[];
  images: Record<string, { b64: string }>;
  blobs: Record<string, string>;
};

const now = new Date(fixture.now);
const bytesOf = (ref: string) => new Uint8Array(Buffer.from(fixture.images[ref].b64, "base64"));
const ANY_PNG = bytesOf(Object.keys(fixture.images)[0]);

/** 시나리오 → 흐름이 쓰는 입력(문제 목록·사진·정답 칸) */
function inputsOf(s: Scenario, answered = true) {
  const items: FlowItem[] = s.items.map((it, i) =>
    it.kind === "raw"
      ? // 서버가 돌려주는 모양: JSON 을 한 번 거친 문제 데이터
        { idx: i, state: "ok", problem: JSON.parse(JSON.stringify(parseProblemResponse(it.raw!, it.number))) }
      : { idx: i, state: "failed", kind: "unreadable" },
  );
  const images: JobImages[] = s.items.map((it) => ({
    image: it.image ? bytesOf(it.image) : ANY_PNG,
    figures: [],
    upload: null,
    original: null,
  }));
  const answers: Array<AnswerEntry | null> = s.items.map((it) => (answered ? it.entry : null));
  return { items, images, answers };
}

const build = (s: Scenario, answered = true) => {
  const { items, images, answers } = inputsOf(s, answered);
  return assembleHwpx(toAssembleItems(items, images, answers), { now });
};

test("대조 재료에 객관식·주관식·수식·무응답·인식 실패 사진의 정답이 모두 있다", () => {
  const entries = fixture.scenarios.flatMap((s) => s.items.map((it) => it.entry));
  for (const kind of ["mc", "short", "formula"] as const) assert.ok(entries.some((e) => e?.kind === kind), kind);
  assert.ok(entries.some((e) => e === null), "무응답");
  assert.ok(
    fixture.scenarios.some((s) => s.items.some((it) => it.kind === "failed" && it.entry)),
    "인식 실패 사진에 붙은 정답",
  );
  const texts = entries.map((e) => e?.text ?? "").join("\n");
  assert.ok(/[<>&"]/.test(texts), "XML 예약 글자");
  assert.ok(/[가-힣]/.test(texts), "한글");
  assert.ok(entries.some((e) => (e?.text.length ?? 0) > 40), "긴 글");
});

for (const s of fixture.scenarios) {
  test(`웹 정답 조립 = 앱 HWPX — ${s.name} (${s.items.length}문제)`, () => {
    const { bytes, replaced } = build(s);
    assert.deepEqual(replaced, [], "조립이 안 돼 사진으로 바뀐 문제 없음");
    const diffs = compareEntries(s.entries, bytes, (sha) => fixture.blobs[sha]);
    assert.equal(diffs.length, 0, diffs.join("\n\n"));
  });

  test(`웹이 정답 칸에서 만든 필드 = 앱 영역 칸의 값 — ${s.name}`, () => {
    for (const it of s.items) {
      const fields = answerFields(it.entry);
      if (!it.entry) {
        assert.equal(fields, undefined, `${it.number}번: 정답 없음`);
        assert.equal(it.app.answer, null);
        continue;
      }
      assert.ok(fields, `${it.number}번: 정답이 있다`);
      assert.equal(fields.answer ?? null, it.app.answer, `${it.number}번 answer`);
      assert.equal(fields.answerLatex ?? null, it.app.answerLatex, `${it.number}번 answerLatex`);
      assert.equal(fields.answerMode, it.app.answerMode, `${it.number}번 answerMode`);
    }
  });
}

test("F2: 정답 한꺼번에 넣기로 넣은 수식 = 한 칸 수식 입력으로 넣은 수식 — 같은 answer·answerLatex, 같은 HWPX(미주 포함)", () => {
  const s = fixture.scenarios.find((x) => x.items.length >= 3 && x.items.some((it) => it.kind === "raw"));
  assert.ok(s, "문제가 3개 이상인 시나리오");
  const { items, images } = inputsOf(s, false);
  const values = ["sqrt(2)", "(1+sqrt(2))/3", "1/2", "x^2", "pi", "2sqrt(3)"].slice(0, items.length);
  // 객관식 문제로 친 줄·주관식으로 친 줄·이미 정답이 든 줄이 섞여도 같아야 한다
  const defaults: AnswerKind[] = values.map((_, i) => (i % 2 === 0 ? "mc" : "short"));
  const parse = parseBulkAnswers(values.join(" "), items.length);
  assert.equal(parse.assigned.length, values.length);
  const bulkAnswers: Array<AnswerEntry | null> = items.map(() => null);
  for (const { idx, entry } of applyBulk(bulkAnswers, defaults, parse.assigned)) bulkAnswers[idx] = entry;
  const cellAnswers: Array<AnswerEntry | null> = items.map((_, i) => (i < values.length ? { kind: "formula", text: values[i] } : null));
  for (let i = 0; i < values.length; i++) {
    assert.deepEqual(bulkAnswers[i], cellAnswers[i], `${i + 1}번 정답 칸`);
    assert.deepEqual(answerFields(bulkAnswers[i]), answerFields(cellAnswers[i]), `${i + 1}번 필드`);
    assert.ok(answerFields(bulkAnswers[i])?.answerLatex, `${i + 1}번 answerLatex`);
  }
  const viaBulk = assembleHwpx(toAssembleItems(items, images, bulkAnswers), { now }).bytes;
  const viaCell = assembleHwpx(toAssembleItems(items, images, cellAnswers), { now }).bytes;
  assert.deepEqual(viaBulk, viaCell, "두 길이 만든 한글 파일이 같다");
  const none = assembleHwpx(toAssembleItems(items, images, items.map(() => null)), { now }).bytes;
  assert.notDeepEqual(viaBulk, none, "대조가 수식 정답을 실제로 본다");
  // 같은 '1/2' 라도 글(주관식)로 넣으면 다른 파일이다 — 수식으로 읽은 것과 글로 넣은 것이 구별된다(옛 동작: 글자 그대로)
  const asText = items.map((_, i) => (i === 0 ? ({ kind: "short", text: "1/2" } as AnswerEntry) : cellAnswers[i]));
  assert.notDeepEqual(assembleHwpx(toAssembleItems(items, images, asText), { now }).bytes, viaCell, "수식과 글은 한글 파일 모양이 다르다");
});

test("정답이 있는 파일은 정답이 없는 파일과 다르다(대조가 정답을 실제로 본다)", () => {
  for (const s of fixture.scenarios) {
    if (s.items.every((it) => !it.entry)) continue;
    const withAnswers = build(s, true).bytes;
    const without = build(s, false).bytes;
    assert.notDeepEqual(withAnswers, without, s.name);
  }
});

test("정답 칸이 모두 비면 정답 기능 전과 같은 파일이다(앱 기준과도 같다)", () => {
  const base = fixture.scenarios.find((s) => s.items.every((it) => !it.entry));
  assert.ok(base, "기준 시나리오");
  const diffs = compareEntries(base.entries, build(base).bytes, (sha) => fixture.blobs[sha]);
  assert.equal(diffs.length, 0, diffs.join("\n\n"));
});

test("정답을 일부러 틀리게 넣으면 대조가 잡아낸다(시험의 실효성)", () => {
  const s = fixture.scenarios.find((x) => x.name.includes("객관식"))!;
  const { items, images, answers } = inputsOf(s);
  // 객관식 3번을 4번으로 — 앱 출력과 달라져야 한다
  const wrong = answers.map((e, i) => (i === 0 && e ? { ...e, text: "4" } : e));
  const { bytes } = assembleHwpx(toAssembleItems(items, images, wrong), { now });
  const diffs = compareEntries(s.entries, bytes, (sha) => fixture.blobs[sha]);
  assert.ok(diffs.length > 0);
});

test("앱 기록의 미주에 객관식은 ①~⑤ 로, 주관식 글은 그대로 들어 있다(대조가 비어 있지 않다)", () => {
  const section = (name: string) => {
    const recorded = fixture.scenarios.find((x) => x.name === name)!.entries.find((e) => e.name === "Contents/section0.xml");
    assert.ok(recorded?.text, `${name}: section0.xml 전문 기록`);
    return fixture.blobs[recorded.sha256];
  };
  assert.ok(/[③⑤①]/.test(section("객관식")), "객관식 미주에 ①~⑤");
  assert.ok(section("주관식").includes("마흔두 개"), "주관식 글");
  assert.ok(section("주관식").includes("&amp;") && section("주관식").includes("&lt;"), "XML 예약 글자는 이스케이프");
  assert.ok(zipDirectory(build(fixture.scenarios[0]).bytes).length > 5, "zip 이 읽힌다");
});
