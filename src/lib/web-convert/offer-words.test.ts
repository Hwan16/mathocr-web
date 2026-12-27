// 올리기 화면 맨 위 '막힘' 카드(FreeOffer used)의 말(12-15 G2) — 새 문구 없이 BLOCKED·FREE_USED 를 그대로 쓴다. `npm run test:webconvert-ui`.
// 같은 상태의 문제 확인 화면 하단 막대(bar-words.ts)·막힘 안내와 이유 한 줄이 같은 말이어야 한다.

import assert from "node:assert/strict";
import { register } from "node:module";
import { describe, test } from "node:test";

// copy.ts 는 plans.ts 의 확장자 없는 import 때문에 Node 가 바로 못 연다 — 라우트 시험과 같은 로더로 푼다(앱 빌드에는 쓰이지 않는다)
register("./server/test-support/loader.mjs", import.meta.url);
const { BLOCKED, FREE_USED } = await import("./copy.ts");
const { usedOfferWords } = await import("./offer-words.ts");
const { blockedBarWords } = await import("./bar-words.ts");

describe("막힘 카드의 말", () => {
  test("유효기간 끝 — BLOCKED.expired 의 제목·본문 그대로", () => {
    assert.deepEqual(usedOfferWords("expired", 14), { title: BLOCKED.expired.title, body: BLOCKED.expired.body });
    assert.deepEqual(usedOfferWords("expired", 0), { title: BLOCKED.expired.title, body: BLOCKED.expired.body });
  });

  test("웹 무료 소진 — 남은 크레딧이 있으면 프로그램용이라고 알리고, 0이면 충전 안내(옛 말 그대로)", () => {
    assert.deepEqual(usedOfferWords("web_free_exhausted", 10), { title: BLOCKED.web_free_exhausted.title, body: FREE_USED.useInApp(10) });
    assert.deepEqual(usedOfferWords("web_free_exhausted", 0), { title: BLOCKED.web_free_exhausted.title, body: BLOCKED.web_free_exhausted.body });
  });

  test("크레딧 0 — BLOCKED.no_credits 의 제목·본문 그대로", () => {
    assert.deepEqual(usedOfferWords("no_credits", 0), { title: BLOCKED.no_credits.title, body: BLOCKED.no_credits.body });
  });

  test("세 상태 모두 맨 위 카드 제목 = 하단 막대의 이유 한 줄(같은 말)", () => {
    for (const code of ["expired", "web_free_exhausted", "no_credits"] as const) {
      assert.equal(usedOfferWords(code, 3).title, blockedBarWords(code, 1).reason, code);
    }
  });
});
