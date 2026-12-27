// 결과 화면의 작은 규칙들(관문 3 재검수 B3·B4·B5·T2). T3(파일 이름)은 file-box.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import temml from "temml";

import { kstDateKo, kstMonthDay } from "./kst-date.ts";
import { copyText } from "./browser/clipboard.ts";
import type { Settlement } from "./browser/run-conversion.ts";
import { resultNotes } from "./outcome.ts";
import { safeImageSrc } from "./preview.ts";
import { TEMML_MAX_SIZE } from "./math-options.ts";

const settlement = (patch: Partial<Settlement> = {}): Settlement => ({
  status: "completed",
  okCount: 1,
  refunded: 2,
  running: null,
  remainingCredits: 5,
  webFreeRemaining: 3,
  providerOutage: false,
  ...patch,
});

test("B3: 일부 성공 + 제공사 장애 + 정산을 끝까지 확인하지 못해도 '정상화되면 메일' 안내는 빠지지 않는다", () => {
  const notes = resultNotes("server", settlement({ status: "cancelling", providerOutage: true }));
  assert.equal(notes.outage, true);
  assert.equal(notes.unsettled, true);
  assert.equal(notes.stop, null, "장애 안내가 있으면 중단 사유 줄은 따로 보이지 않는다");
});

test("B3: 정산이 끝났을 때의 안내 — 장애면 반환 총계 대신 장애 안내, 아니면 중단 사유와 반환 총계", () => {
  const outage = resultNotes("server", settlement({ providerOutage: true }));
  assert.deepEqual([outage.outage, outage.unsettled, outage.refunded], [true, false, 0]);
  const plain = resultNotes("cancel", settlement());
  assert.deepEqual([plain.outage, plain.stop, plain.unsettled, plain.refunded], [false, "cancel", false, 2]);
  const none = resultNotes(null, null);
  assert.deepEqual([none.outage, none.stop, none.unsettled, none.refunded], [false, null, true, 0]);
});

test("B4: 클립보드 복사 — 성공했을 때만 true, 막히거나 없으면 false(성공이라고 말하지 않는다)", async () => {
  const written: string[] = [];
  assert.equal(await copyText("https://x/y", { clipboard: { writeText: async (t: string) => void written.push(t) } }), true);
  assert.deepEqual(written, ["https://x/y"]);
  const denied = {
    clipboard: {
      writeText: async () => {
        throw new DOMException("not allowed", "NotAllowedError");
      },
    },
  };
  assert.equal(await copyText("a", denied), false);
  const sync = {
    clipboard: {
      writeText: () => {
        throw new Error("sync throw");
      },
    },
  };
  assert.equal(await copyText("a", sync), false);
  assert.equal(await copyText("a", {}), false);
  assert.equal(await copyText("a", undefined), false);
});

/** 시간대를 바꿔 가며 — 만료 시각은 한국 시간 23:59:59 */
function inTimeZone<T>(tz: string, run: () => T): T {
  const previous = process.env.TZ;
  process.env.TZ = tz;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
}

test("B5: 보관 만료 날짜는 브라우저 시간대와 상관없이 한국 날짜", () => {
  const expires = new Date("2027-01-14T14:59:59Z"); // 한국 2027-01-14 23:59:59
  for (const tz of ["Asia/Seoul", "UTC", "America/Los_Angeles", "Pacific/Auckland", "Pacific/Kiritimati"]) {
    inTimeZone(tz, () => {
      assert.equal(kstDateKo(expires), "2027년 1월 14일", `${tz}: 보관 안내`);
      assert.equal(kstMonthDay(expires), "1월 14일", `${tz}: 카카오톡 카드`);
    });
  }
});

test("T2: 그림 주소는 브라우저 안 그림(blob·png/jpeg data)일 때만 쓴다", () => {
  assert.equal(safeImageSrc("blob:https://mathocr.ai.kr/1234-abcd"), "blob:https://mathocr.ai.kr/1234-abcd");
  assert.equal(safeImageSrc("data:image/png;base64,iVBORw0KGgo="), "data:image/png;base64,iVBORw0KGgo=");
  assert.equal(safeImageSrc("data:image/jpeg;base64,/9j/4AAQ"), "data:image/jpeg;base64,/9j/4AAQ");
  for (const bad of [
    "javascript:alert(1)",
    "data:text/html;base64,PHNjcmlwdD4=",
    "data:image/svg+xml;base64,PHN2Zz4=",
    "https://evil.example/pixel.png",
    "//evil.example/x.png",
    "/api/files/1/download",
    "",
    undefined,
    null,
  ]) {
    assert.equal(safeImageSrc(bad as string | undefined), undefined, String(bad));
  }
});

test("T2: 수식 크기는 20em 로 제한 — \\rule{100000em}{100000em} 가 거대한 요소를 만들지 못한다", () => {
  const render = (latex: string, maxSize?: unknown) =>
    temml.renderToString(latex, { throwOnError: false, ...(maxSize ? ({ maxSize } as object) : {}) });
  const bomb = "\\rule{100000em}{100000em}";
  assert.match(render(bomb), /100000em/, "제한이 없으면 그대로 커진다(시험 전제)");
  // temml 의 maxSize 는 숫자가 아니라 [em, pt] 배열 — 숫자는 조용히 무시된다(그래서 숫자 20 은 막지 못한다)
  assert.match(render(bomb, 20), /100000em/);
  const limited = render(bomb, TEMML_MAX_SIZE);
  assert.doesNotMatch(limited, /100000em/);
  assert.match(limited, /width="20em" height="20em"/);
  assert.doesNotMatch(render("\\hspace{99999em}x", TEMML_MAX_SIZE), /99999em/);
  assert.doesNotMatch(render("\\rule{99999pt}{99999pt}", TEMML_MAX_SIZE), /99999pt/);
  // 보통 수식은 영향 없음
  assert.match(render("\\frac{1}{2}\\rule{2em}{0.5em}", TEMML_MAX_SIZE), /<mfrac[\s\S]*width="2em" height="0.5em"/);
});
