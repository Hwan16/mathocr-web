// AI 결과 한 줄(ai-result.ts) 시험 — [다시 찾기]를 말하는 문구는 그 버튼이 있는 경우(실패한 쪽이 있을 때)에만 나온다. `npm run test:webconvert-ui`.

import assert from "node:assert/strict";
import { register } from "node:module";
import { describe, test } from "node:test";

// copy.ts 는 plans.ts 의 확장자 없는 import 때문에 Node 가 바로 못 연다 — 라우트 시험과 같은 로더로 푼다(앱 빌드에는 쓰이지 않는다)
register("./server/test-support/loader.mjs", import.meta.url);
const { aiResultLine } = await import("./ai-result.ts");

const MENTIONS_RETRY = /다시 찾기/;

describe("AI 결과 한 줄", () => {
  test("다 찾았는데 문제가 0개 — 누를 [다시 찾기] 버튼이 없으니 그 버튼을 말하지 않는다", () => {
    const line = aiResultLine({ targets: 5, found: 0, failed: 0 });
    assert.doesNotMatch(line.message, MENTIONS_RETRY);
    assert.match(line.message, /직접/);
    assert.equal(line.tone, "warn");
  });

  test("찾은 쪽이 전부 직접 그은 박스와 겹쳐 새 문제가 0개여도 같다(실패한 쪽은 없다)", () => {
    // ConvertApp 은 found 를 '직접 그린 박스를 뺀 AI 박스'로 센다 — 전부 버려지면 0
    assert.doesNotMatch(aiResultLine({ targets: 1, found: 0, failed: 0 }).message, MENTIONS_RETRY);
  });

  test("실패한 쪽이 있으면 [다시 찾기]를 말한다 — 그 쪽 머리에 실제로 있는 버튼", () => {
    const some = aiResultLine({ targets: 5, found: 7, failed: 2 });
    assert.match(some.message, MENTIONS_RETRY);
    assert.match(some.message, /2쪽/);
    assert.equal(some.tone, "warn");
    const all = aiResultLine({ targets: 3, found: 0, failed: 3 });
    assert.match(all.message, MENTIONS_RETRY);
    assert.equal(all.tone, "warn");
  });

  test("문제를 찾았으면 개수를 말하는 안내(회색)", () => {
    const line = aiResultLine({ targets: 4, found: 12, failed: 0 });
    assert.match(line.message, /12문제/);
    assert.equal(line.tone, "ok");
  });
});
