// 홈 첫 화면 올리기 칸(HOME_UPLOAD_COPY)과 올리기 화면(/convert, copy.ts 의 UPLOAD)이 같은 말을 하는지 — `npm run test:web-entry`.
// 홈은 번들 크기 때문에 copy.ts 를 끌어오지 않고 같은 글을 따로 둔다 — 한쪽만 고치면 여기서 걸린다.

import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// copy.ts 는 plans.ts → ai-solution(확장자 없는 import)을 거쳐 Node 가 그냥은 못 읽는다 — 웹 변환 시험 로더로 풀어 준다
register("./web-convert/server/test-support/loader.mjs", import.meta.url);
const { UPLOAD } = await import("./web-convert/copy.ts");
const { HOME_UPLOAD_COPY, WEB_GUIDE_COPY } = await import("./web-entry-copy.ts");

test("홈 올리기 칸의 문장은 /convert 의 같은 문장과 글자 하나까지 같다", () => {
  assert.equal(HOME_UPLOAD_COPY.dropActive, UPLOAD.dropActive);
  assert.equal(HOME_UPLOAD_COPY.pick, UPLOAD.pick);
  assert.equal(HOME_UPLOAD_COPY.camera, UPLOAD.camera);
  assert.equal(HOME_UPLOAD_COPY.pickMobile, UPLOAD.pickMobile);
  assert.equal(HOME_UPLOAD_COPY.pasteBefore, UPLOAD.pasteBefore);
  assert.equal(HOME_UPLOAD_COPY.pasteAfter, UPLOAD.pasteAfter);
  assert.equal(HOME_UPLOAD_COPY.loading, UPLOAD.loading);
});

test("홈의 끌어 놓기 문장은 /convert 문장 앞에 '시험지 '만 붙인 것이다", () => {
  assert.equal(HOME_UPLOAD_COPY.dropHere, `시험지 ${UPLOAD.dropHere}`);
});

test("홈 문구에 '해설' 앞 'AI' 표현이 없다(D-043 — '해설 생성')", () => {
  const texts = [...Object.values(HOME_UPLOAD_COPY), WEB_GUIDE_COPY.title, WEB_GUIDE_COPY.desc, ...WEB_GUIDE_COPY.steps.flatMap((s) => [s.title, s.text])];
  for (const text of texts) assert.ok(!/AI\s*해설/.test(String(text)), `'AI 해설' 표현: ${text}`);
});
