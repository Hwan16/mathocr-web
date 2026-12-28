// 결과 화면의 카카오톡 버튼 표시·안내 합치기(share-rules.ts) — 12-26 출시 전 검수 A1c·A3b·A6
import { test } from "node:test";
import assert from "node:assert/strict";

import type { BoxStatus } from "./browser/conversion-flow.ts";
import { chargeLink, joinNotes, kakaoButtonVisible, linkBlockPlaces, messageInBar, nameReceiveButton, nextReceived, oneAtATime, resultEmphasis, staleNoticeVisible, tapButtonPlaces, type ReceiveEvent } from "./share-rules.ts";

test("A1c·A3b: 카카오톡 버튼 — 보관 전·보관 중·보관됨·실패는 보이고, 안 씀·묻는 중·답 보내는 중·거절은 숨긴다", () => {
  const expected: Record<BoxStatus, boolean> = {
    idle: true, // 보관 전에도 보인다 — 누르면 보관한 뒤 보낸다
    saving: true,
    saved: true,
    failed: true, // 눌러 보면 '보관 못 함' 안내와 다시 시도
    disabled: false,
    ask: false,
    choosing: false, // '보관 안 함'으로 끝날 수 있다 — 잠깐도 켜지지 않는다
    rejected: false,
  };
  for (const [status, visible] of Object.entries(expected) as Array<[BoxStatus, boolean]>) {
    assert.equal(kakaoButtonVisible(status), visible, status);
  }
});

test("C1: [카카오톡 열기] 자리 — 두 번째 누름이 없으면 어디에도 없다", () => {
  assert.deepEqual(tapButtonPlaces({ tap: false, barShown: false }), { bar: false, inlinePhone: false, inlinePc: false });
  assert.deepEqual(tapButtonPlaces({ tap: false, barShown: true }), { bar: false, inlinePhone: false, inlinePc: false });
});

test("C1: [카카오톡 열기] 자리 — 휴대폰은 아래 막대가 보이면 막대에만, 아니면 카드 아래에만(같은 버튼이 동시에 두 군데 보이지 않는다)", () => {
  const underBar = tapButtonPlaces({ tap: true, barShown: true });
  assert.equal(underBar.bar, true, "막대가 보이면 막대의 카카오톡 자리에 나온다");
  assert.equal(underBar.inlinePhone, false, "그때 카드 아래(화면 밖)에는 휴대폰용 버튼을 두지 않는다");
  const underCard = tapButtonPlaces({ tap: true, barShown: false });
  assert.equal(underCard.bar, false);
  assert.equal(underCard.inlinePhone, true);
  // 어느 쪽이든 휴대폰에서 동시에 보이는 자리는 하나
  for (const barShown of [true, false]) {
    const places = tapButtonPlaces({ tap: true, barShown });
    assert.equal([places.bar, places.inlinePhone].filter(Boolean).length, 1, `barShown=${barShown}`);
  }
});

test("C1: [카카오톡 열기] 자리 — PC 는 막대에 카카오톡이 없으니 늘 카드 아래 한 곳", () => {
  assert.equal(tapButtonPlaces({ tap: true, barShown: true }).inlinePc, true);
  assert.equal(tapButtonPlaces({ tap: true, barShown: false }).inlinePc, true);
});

// ------------------------------------------------------------ F5·F6: [한글 파일 받기]와 [새 시험지 변환하기]의 강조

test("F5: 받기 전 — PC 는 [한글 파일 받기]가 보라 주 버튼, [새 시험지 변환하기]는 테두리 버튼", () => {
  assert.deepEqual(resultEmphasis({ received: false, kakaoLeads: false }), { download: "primary", next: "outline" });
  assert.deepEqual(resultEmphasis({ received: false }), { download: "primary", next: "outline" }, "kakaoLeads 를 안 주면 PC 와 같다");
});

test("F5: 받은 뒤(받기를 시작했거나 카카오톡을 보냈다) — [새 시험지 변환하기]가 보라 주 버튼, [한글 파일 받기]는 테두리 버튼", () => {
  assert.deepEqual(resultEmphasis({ received: true, kakaoLeads: false }), { download: "outline", next: "primary" });
  assert.deepEqual(resultEmphasis({ received: true, kakaoLeads: true }), { download: "outline", next: "primary" });
});

test("F5: 휴대폰에서 노란 [카카오톡으로 보내기]가 앞서면 받기는 받기 전에도 테두리(지금과 같다) — 새 시험지는 받기 전 테두리, 받은 뒤 보라", () => {
  assert.deepEqual(resultEmphasis({ received: false, kakaoLeads: true }), { download: "outline", next: "outline" });
  // 어느 경우에도 보라 주 버튼은 한 화면에 하나 이하 — 두 개가 동시에 보라이면 한 화면 한 주인공이 깨진다
  for (const received of [false, true]) {
    for (const kakaoLeads of [false, true]) {
      const roles = resultEmphasis({ received, kakaoLeads });
      assert.ok([roles.download, roles.next].filter((r) => r === "primary").length <= 1, `received=${received} kakaoLeads=${kakaoLeads}`);
    }
  }
  // 받은 뒤에는 새 시험지 변환하기가 보라 — 반드시 하나는 주 버튼
  assert.equal(resultEmphasis({ received: true, kakaoLeads: true }).next, "primary");
  assert.equal(resultEmphasis({ received: false, kakaoLeads: false }).download, "primary");
});

test("F5: '받았다' — 받기를 시작하면(파일이 있어 저장·받기 링크로 갔다) 받았다, 카카오톡 공유 창이 열렸으면(sent) 받았다", () => {
  assert.equal(nextReceived(false, { type: "download", started: true }), true);
  assert.equal(nextReceived(false, { type: "share", status: "sent" }), true);
});

test("F5: '받았다'가 아닌 것 — 파일 만들기 실패(받기 시작 못 함)·카카오톡 need_tap(아직 안 보냄)·카카오톡 실패·링크 복사 대체", () => {
  assert.equal(nextReceived(false, { type: "download", started: false }), false, "파일 만들기 실패");
  assert.equal(nextReceived(false, { type: "share", status: "need_tap" }), false, "아직 안 보냄 — [카카오톡 열기]를 한 번 더 눌러야 한다");
  assert.equal(nextReceived(false, { type: "share", status: "failed" }), false, "SDK 실패·복사로 대신");
  assert.equal(nextReceived(false, { type: "share", status: "failed" }), false);
});

test("F5: 한 번 받았으면 그 화면에서는 계속 받은 것 — 뒤의 실패·need_tap 이 되돌리지 않는다, 이벤트 순서 시험", () => {
  const events: ReceiveEvent[] = [
    { type: "share", status: "need_tap" },
    { type: "download", started: false },
    { type: "share", status: "failed" },
  ];
  let received = false;
  for (const event of events) received = nextReceived(received, event);
  assert.equal(received, false, "아무것도 받지 못한 채 실패만 이어졌다");
  received = nextReceived(received, { type: "share", status: "sent" });
  assert.equal(received, true);
  for (const event of events) received = nextReceived(received, event);
  assert.equal(received, true, "받은 뒤의 실패가 '받았다'를 되돌리지 않는다");
  // need_tap → 두 번째 누름이 sent 면 그때부터 받았다
  let tapFlow = nextReceived(false, { type: "share", status: "need_tap" });
  assert.equal(tapFlow, false);
  tapFlow = nextReceived(tapFlow, { type: "share", status: "sent" });
  assert.equal(tapFlow, true);
});

test("F5: 받았다는 화면 메모리에만 — 처음 값은 늘 '받기 전'이다(지난 결과로 다시 연 화면도)", () => {
  // 순수 함수는 이전 값을 인자로만 받는다 — 저장소를 읽지 않는다. 화면의 시작 값 false 에서 이벤트가 없으면 그대로
  assert.equal(nextReceived(false, { type: "share", status: "need_tap" }), false);
  assert.equal(resultEmphasis({ received: false, kakaoLeads: true }).next, "outline");
});

test("F6: [충전하고 계속 변환하기] 주소 — 충전 화면('/charge'·'/charge?…')만 받는다(그 밖은 무시하고 [새 시험지 변환하기]로)", () => {
  // 지금 부르는 쪽(resultChargeHref)이 넘기는 값은 그대로 통과
  assert.equal(chargeLink("/charge?from=web_free"), "/charge?from=web_free");
  assert.equal(chargeLink("/charge?from=web"), "/charge?from=web");
  assert.equal(chargeLink("/charge"), "/charge");
  assert.equal(chargeLink("/charge?from=web&next=%2Fconvert"), "/charge?from=web&next=%2Fconvert");
  assert.equal(chargeLink("  /charge?from=web  "), "/charge?from=web", "앞뒤 공백은 잘라서 쓴다");
  for (const bad of [
    undefined, null, "", "   ", "charge", "https://evil.example/charge", "http://x", "//evil.example/charge", "/\\evil.example", "javascript:alert(1)", "data:text/html,x",
    "/charge\nx", "/ch\u0000arge", " //x",
    // 같은 사이트여도 충전 화면이 아닌 경로 — 이 버튼이 로그아웃·API 로 보내면 안 된다
    "/api/auth/logout", "/api/auth/logout?next=/charge", "/files", "/convert", "/", "/dashboard?from=/charge",
    // '/charge' 로 시작해 보이지만 다른 경로
    "/chargex", "/charge/", "/charge/success", "/charge/../x", "/charge#x", "/charge ?from=web", "/charge\\?from=web", "/CHARGE", "/charge%2f..", "/charge;x",
    "/charge?from=web\nSet-Cookie: x", "/charge?a b",
  ]) {
    assert.equal(chargeLink(bad as string | null | undefined), null, JSON.stringify(bad));
  }
});

test("F6: chargeHref 가 있어도 강조 규칙은 같다 — 받기 전 테두리, 받은 뒤 보라 주 버튼(충전 링크가 자리를 대신할 뿐)", () => {
  for (const received of [false, true]) {
    const roles = resultEmphasis({ received, kakaoLeads: false });
    assert.equal(roles.next, received ? "primary" : "outline");
  }
});

test("A6: 안내 합치기 — 빈 안내는 빼고, 덜 쓴 수식 안내는 다른 안내 뒤에 붙는다", () => {
  assert.equal(joinNotes("카카오톡을 열 수 없어 링크를 복사했어요", "3번 정답의 수식이 덜 써져 한글 파일에 넣지 못했어요."), "카카오톡을 열 수 없어 링크를 복사했어요 3번 정답의 수식이 덜 써져 한글 파일에 넣지 못했어요.");
  assert.equal(joinNotes("안내", ""), "안내");
  assert.equal(joinNotes("", "수식 안내"), "수식 안내");
  assert.equal(joinNotes("", null, undefined, false), "");
  assert.equal(joinNotes(), "");
  assert.equal(joinNotes("  ", "수식 안내"), "수식 안내");
});

test("'고친 정답이 아직' 안내: PC 는 낡으면 늘, 휴대폰은 공유했거나 갈아 끼우기에 실패했을 때만(12-28 단위 B)", () => {
  for (const boxSync of ["idle", "syncing", "failed", "shared"] as const) {
    assert.equal(staleNoticeVisible({ stale: true, phone: false, boxSync }), true, `PC ${boxSync}`);
    assert.equal(staleNoticeVisible({ stale: false, phone: true, boxSync }), false, `최신 ${boxSync}`);
  }
  assert.equal(staleNoticeVisible({ stale: true, phone: true, boxSync: "idle" }), false, "곧 갈아 끼운다");
  assert.equal(staleNoticeVisible({ stale: true, phone: true, boxSync: "syncing" }), false);
  assert.equal(staleNoticeVisible({ stale: true, phone: true, boxSync: "failed" }), true);
  assert.equal(staleNoticeVisible({ stale: true, phone: true, boxSync: "shared" }), true);
});

test("보낸 뒤 한 줄·링크 안내 자리: 휴대폰에서만, 막대가 보이면 막대에만 — 두 번째 누름이 있을 땐 숨긴다", () => {
  const base = { phone: true, sent: true, hasLink: true, notice: false, tap: false, barShown: false };
  assert.deepEqual(linkBlockPlaces(base), { bar: false, inline: true, resend: true });
  assert.deepEqual(linkBlockPlaces({ ...base, barShown: true }), { bar: true, inline: false, resend: true });
  assert.deepEqual(linkBlockPlaces({ ...base, sent: false }), { bar: false, inline: false, resend: false }, "보내기 전");
  assert.deepEqual(linkBlockPlaces({ ...base, hasLink: false }), { bar: false, inline: false, resend: false }, "주소를 거뒀으면 버튼 없음");
  assert.deepEqual(linkBlockPlaces({ ...base, sent: false, notice: true }), { bar: false, inline: true, resend: false }, "안내는 보낸 것으로 안 세도 보인다");
  assert.deepEqual(linkBlockPlaces({ ...base, hasLink: false, notice: true, barShown: true }), { bar: true, inline: false, resend: false });
  assert.deepEqual(linkBlockPlaces({ ...base, tap: true }), { bar: false, inline: false, resend: false });
  assert.deepEqual(linkBlockPlaces({ ...base, phone: false, notice: true }), { bar: false, inline: false, resend: false }, "PC 는 없다");
});

test("안내 속 받기 버튼 이름: 휴대폰은 실제로 보이는 버튼 이름으로, PC 는 문구 그대로", () => {
  const line = "보관하지 못했어요. [한글 파일 받기]로 받아 주세요.";
  assert.equal(nameReceiveButton(line, true, "이 휴대폰에 받기"), "보관하지 못했어요. [이 휴대폰에 받기]로 받아 주세요.");
  assert.equal(nameReceiveButton(line, false, "이 휴대폰에 받기"), line);
  assert.equal(nameReceiveButton("받기 링크를 복사했어요", true, "이 휴대폰에 받기"), "받기 링크를 복사했어요");
});

test("누른 결과 안내 자리: 휴대폰에서 아래 막대가 보이면 막대에 — [카카오톡 열기] 안내가 막대에 있으면 겹치지 않게, PC 는 그대로", () => {
  const base = { phone: true, barShown: true, tapInBar: false, message: "받기 링크를 복사했어요" };
  assert.equal(messageInBar(base), true);
  assert.equal(messageInBar({ ...base, barShown: false }), false, "카드가 보이면 카드 아래에");
  assert.equal(messageInBar({ ...base, tapInBar: true }), false);
  assert.equal(messageInBar({ ...base, message: "" }), false);
  assert.equal(messageInBar({ ...base, phone: false }), false, "PC 는 지금 그대로");
});

test("겹쳐 누름: 도는 동안의 두 번째 호출은 버리고, 첫 호출은 부른 그 자리(클릭 안)에서 시작한다", async () => {
  const busy = { current: false };
  const ran: number[] = [];
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const first = oneAtATime(busy, async () => {
    ran.push(1);
    await gate;
  });
  assert.deepEqual(ran, [1], "부르자마자 시작한다");
  await oneAtATime(busy, async () => void ran.push(2));
  assert.deepEqual(ran, [1]);
  open();
  await first;
  await oneAtATime(busy, async () => void ran.push(3));
  assert.deepEqual(ran, [1, 3]);
  await assert.rejects(oneAtATime(busy, async () => Promise.reject(new Error("x"))));
  assert.equal(busy.current, false, "실패해도 다음 누름을 막지 않는다");
});
