// 카카오톡 보내기 — 보관을 기다린 뒤 사용자의 누름(활성화)이 끝났을 때의 처리(12-26 검수 A5).
// Safari·휴대폰은 누름이 끝난 뒤 부른 공유(sendDefault)를 조용히 막는다 → 보내지 않고 '한 번 더 누르게' 하고, 그 두 번째 누름에서 동기로 보낸다.
import { test } from "node:test";
import assert from "node:assert/strict";

import { KAKAO_JS_KEY, preloadKakaoSdk, readyKakaoSend, shareFileLinkWhenActive, userActivationActive, userActivationLost, type KakaoSdk } from "./kakao-share.ts";

const OPTS = { url: "https://mathocr.ai.kr/s/abc", title: "중간고사", description: "문제 9 · 1월 12일까지 받을 수 있어요" };

/** 가짜 카카오 SDK — sendDefault 로 받은 카드를 모은다 */
function fakeSdk(options: { initialized?: boolean; throws?: boolean } = {}) {
  const sent: Array<Record<string, unknown>> = [];
  const inits: string[] = [];
  let initialized = options.initialized ?? false;
  const sdk: KakaoSdk = {
    init: (key) => {
      inits.push(key);
      initialized = true;
    },
    isInitialized: () => initialized,
    Share: {
      sendDefault: (settings) => {
        if (options.throws) throw new Error("카카오톡을 열 수 없음");
        sent.push(settings);
      },
    },
  };
  return { sdk, sent, inits, load: async () => sdk };
}

test("A5: 보관을 기다린 뒤 누름이 끝났으면(isActive=false) 보내지 않고 두 번째 누름을 기다린다", async () => {
  const kakao = fakeSdk();
  const attempt = await shareFileLinkWhenActive(OPTS, { waited: true, source: { userActivation: { isActive: false } }, load: kakao.load });
  assert.equal(attempt.status, "need_tap");
  assert.equal(kakao.sent.length, 0, "누름이 끝난 뒤에는 sendDefault 를 부르지 않는다");
  assert.deepEqual(kakao.inits, [KAKAO_JS_KEY], "SDK 는 미리 초기화해 둔다 — 두 번째 누름이 기다리지 않게");

  // 두 번째 누름 — 준비된 카드를 그 자리에서(동기로) 보낸다
  assert.equal(attempt.status === "need_tap" && attempt.send(), true);
  assert.equal(kakao.sent.length, 1);
  const card = kakao.sent[0] as { content: { title: string; link: { webUrl: string; mobileWebUrl: string } }; buttons: Array<{ title: string }> };
  assert.equal(card.content.title, OPTS.title);
  assert.equal(card.content.link.webUrl, OPTS.url);
  assert.equal(card.content.link.mobileWebUrl, OPTS.url);
  assert.equal(card.buttons[0].title, "파일 받기");
});

test("A5: 누름이 아직 살아 있으면(isActive=true) 바로 한 번 보낸다", async () => {
  const kakao = fakeSdk();
  const attempt = await shareFileLinkWhenActive(OPTS, { waited: true, source: { userActivation: { isActive: true } }, load: kakao.load });
  assert.equal(attempt.status, "sent");
  assert.equal(kakao.sent.length, 1);
});

test("A5: userActivation API 가 없는 브라우저는 기다린 뒤에도 지금까지처럼 바로 보낸다", async () => {
  const kakao = fakeSdk();
  assert.equal((await shareFileLinkWhenActive(OPTS, { waited: true, source: {}, load: kakao.load })).status, "sent");
  assert.equal((await shareFileLinkWhenActive(OPTS, { waited: true, source: null, load: kakao.load })).status, "sent");
  assert.equal((await shareFileLinkWhenActive(OPTS, { waited: true, source: { userActivation: {} }, load: kakao.load })).status, "sent");
  assert.equal(kakao.sent.length, 3);
});

test("A5: 기다리지 않았으면(이미 보관된 결과) 누름 상태와 상관없이 한 번에 보낸다 — 지금과 같다", async () => {
  const kakao = fakeSdk();
  const attempt = await shareFileLinkWhenActive(OPTS, { waited: false, source: { userActivation: { isActive: false } }, load: kakao.load });
  assert.equal(attempt.status, "sent");
  assert.equal(kakao.sent.length, 1);
});

test("A5: SDK 를 못 받으면 failed(화면은 링크 복사로 대신한다) · 보내다 던지면 failed, 두 번째 누름에서 던지면 send() 가 false", async () => {
  const none = await shareFileLinkWhenActive(OPTS, {
    waited: true,
    source: { userActivation: { isActive: true } },
    load: async () => {
      throw new Error("kakao sdk load failed");
    },
  });
  assert.equal(none.status, "failed");

  const broken = fakeSdk({ throws: true });
  assert.equal((await shareFileLinkWhenActive(OPTS, { waited: false, load: broken.load })).status, "failed");
  const lost = await shareFileLinkWhenActive(OPTS, { waited: true, source: { userActivation: { isActive: false } }, load: broken.load });
  assert.equal(lost.status, "need_tap");
  assert.equal(lost.status === "need_tap" && lost.send(), false);
});

test("C2: 이미 보관된 결과(기다리지 않음)도 — 클릭 순간엔 누름이 살아 있었는데 보내기 직전 끝났으면 보내지 않고 두 번째 누름", async () => {
  const kakao = fakeSdk();
  const attempt = await shareFileLinkWhenActive(OPTS, {
    waited: false,
    activeAtStart: true,
    source: { userActivation: { isActive: false } },
    load: kakao.load,
  });
  assert.equal(attempt.status, "need_tap");
  assert.equal(kakao.sent.length, 0, "누름이 끝난 뒤에는 sendDefault 를 부르지 않는다");
  assert.equal(attempt.status === "need_tap" && attempt.send(), true);
  assert.equal(kakao.sent.length, 1, "두 번째 누름에서 한 번 보낸다");
});

test("C2: 클릭 순간 살아 있었고 보내기 직전에도 살아 있으면 한 번에 보낸다", async () => {
  const kakao = fakeSdk();
  const attempt = await shareFileLinkWhenActive(OPTS, { waited: false, activeAtStart: true, source: { userActivation: { isActive: true } }, load: kakao.load });
  assert.equal(attempt.status, "sent");
  assert.equal(kakao.sent.length, 1);
});

test("C2: 처음부터 누름이 살아 있지 않았거나(false) 알 수 없던(없음) 경우는 예전처럼 바로 보낸다", async () => {
  const kakao = fakeSdk();
  // 클릭 순간에도 isActive 가 false 였다(합성 클릭 등) — 보내기 직전에 false 인 것은 새로 끊긴 것이 아니다
  assert.equal((await shareFileLinkWhenActive(OPTS, { waited: false, activeAtStart: false, source: { userActivation: { isActive: false } }, load: kakao.load })).status, "sent");
  // 지정하지 않은 옛 호출도 같다
  assert.equal((await shareFileLinkWhenActive(OPTS, { waited: false, source: { userActivation: { isActive: false } }, load: kakao.load })).status, "sent");
  // API 가 없으면 알 수 없다
  assert.equal((await shareFileLinkWhenActive(OPTS, { waited: false, activeAtStart: false, source: {}, load: kakao.load })).status, "sent");
  assert.equal((await shareFileLinkWhenActive(OPTS, { waited: false, activeAtStart: false, source: null, load: kakao.load })).status, "sent");
  assert.equal(kakao.sent.length, 4);
});

test("C2: 기다린 경우(waited)는 클릭 순간 상태와 상관없이 끊겼으면 두 번째 누름 — 기존 A5 와 같다", async () => {
  const kakao = fakeSdk();
  for (const activeAtStart of [true, false, undefined]) {
    const attempt = await shareFileLinkWhenActive(OPTS, { waited: true, activeAtStart, source: { userActivation: { isActive: false } }, load: kakao.load });
    assert.equal(attempt.status, "need_tap", String(activeAtStart));
  }
  assert.equal(kakao.sent.length, 0);
});

test("C2: userActivationActive — isActive 가 true 일 때만 true", () => {
  assert.equal(userActivationActive({ userActivation: { isActive: true } }), true);
  assert.equal(userActivationActive({ userActivation: { isActive: false } }), false);
  assert.equal(userActivationActive({ userActivation: {} }), false);
  assert.equal(userActivationActive({}), false);
  assert.equal(userActivationActive(null), false);
  assert.equal(userActivationActive(undefined), false);
});

test("A5: 이미 초기화된 SDK 는 다시 초기화하지 않는다", async () => {
  const kakao = fakeSdk({ initialized: true });
  await shareFileLinkWhenActive(OPTS, { waited: false, load: kakao.load });
  assert.deepEqual(kakao.inits, []);
});

test("A5: userActivationLost — isActive 가 false 일 때만 true", () => {
  assert.equal(userActivationLost({ userActivation: { isActive: false } }), true);
  assert.equal(userActivationLost({ userActivation: { isActive: true } }), false);
  assert.equal(userActivationLost({ userActivation: {} }), false);
  assert.equal(userActivationLost({}), false);
  assert.equal(userActivationLost(null), false);
  assert.equal(userActivationLost(undefined), false);
});

test("A5: preloadKakaoSdk 는 브라우저가 아니면(서버·시험) 아무 일도 하지 않는다", () => {
  assert.doesNotThrow(() => preloadKakaoSdk());
});

test("한 번에 보내기: SDK 가 이미 있으면 기다리지 않고 보낼 함수를 준다(12-28 단위 B)", () => {
  const kakao = fakeSdk();
  const send = readyKakaoSend(OPTS, kakao.sdk);
  assert.ok(send);
  assert.deepEqual(kakao.inits, [KAKAO_JS_KEY]);
  assert.equal(kakao.sent.length, 0, "부르기 전에는 보내지 않는다");
  assert.equal(send(), true);
  const card = kakao.sent[0] as { content: { link: { webUrl: string } }; buttons: Array<{ title: string }> };
  assert.equal(card.content.link.webUrl, OPTS.url);
  assert.equal(card.buttons[0].title, "파일 받기");
});

test("한 번에 보내기: SDK 가 아직 없거나(차단·로딩 중) 보낼 수 없으면 null·false", () => {
  assert.equal(readyKakaoSend(OPTS, undefined), null);
  assert.equal(readyKakaoSend(OPTS), null, "브라우저가 아니면");
  assert.equal(readyKakaoSend(OPTS, fakeSdk({ throws: true }).sdk)?.(), false);
});
