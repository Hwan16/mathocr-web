// node --experimental-strip-types --test src/lib/web-convert/charge-route.test.ts
// F6(12-26): 크레딧이 0이면 새 변환을 시작하려는 때 요금제 페이지로 — 규칙(순수 함수) 시험.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Me } from "../../app/convert/api.ts";
import { blockFromMe } from "../../app/convert/gate.ts";
import { webFreeDisplay } from "./free-display.ts";

import {
  CHARGE_FROM,
  CHARGE_PATH,
  chargeHref,
  chargeRedirect,
  fromWebKind,
  outOfCredits,
  resultChargeHref,
  serverReportedOutOfCredits,
  type ChargeRedirectInput,
  type ChargeState,
} from "./charge-route.ts";

const ok = (credits: number, paid = false, enabled = true): ChargeState => ({ status: "ok", me: { credits, paid, enabled } });

test("outOfCredits: 로그인 확인 상태에서 크레딧이 0 이하일 때만 true — 0·음수 모두", () => {
  assert.equal(outOfCredits(ok(0)), true);
  assert.equal(outOfCredits(ok(-1)), true, "음수(환불 정산 직후 등)도 바닥");
  assert.equal(outOfCredits(ok(-100, true)), true);
  assert.equal(outOfCredits(ok(1)), false);
  assert.equal(outOfCredits(ok(15)), false);
});

test("outOfCredits: me 를 모르거나(null·undefined) 실패·로그아웃이면 false — 모르는 사람을 결제 화면으로 끌고 가지 않는다", () => {
  assert.equal(outOfCredits(null), false);
  assert.equal(outOfCredits(undefined), false);
  assert.equal(outOfCredits({ status: "error" }), false);
  assert.equal(outOfCredits({ status: "logged_out" }), false);
});

test("outOfCredits: 크레딧이 남은 사람(만료됐어도)은 false(사용자 결정 — 지금 화면 유지)", () => {
  // 이 규칙은 web_free_remaining 을 보지 않고 크레딧만 본다
  assert.equal(outOfCredits({ status: "ok", me: { credits: 10, paid: false, enabled: true } }), false);
  assert.equal(outOfCredits(ok(3)), false, "만료됐어도 크레딧이 남아 있으면 지금 그대로");
});

test("outOfCredits: 결제 회원이 0개가 된 경우는 true(사용자 결정)", () => {
  assert.equal(outOfCredits(ok(0, true)), true);
});

test("outOfCredits: 웹 변환이 꺼져 있으면(enabled false) 크레딧 0이어도 false — '웹 변환을 잠시 멈췄어요' 안내가 맞다. 값이 없으면 켜진 것으로 본다", () => {
  assert.equal(outOfCredits(ok(0, false, false)), false);
  assert.equal(outOfCredits({ status: "ok", me: { credits: 0, paid: false } }), true, "enabled 칸이 없는 옛 응답은 막지 않는다");
});

test("outOfCredits: 숫자가 아닌 크레딧(NaN·문자)과 유한하지 않은 숫자(±Infinity)는 false — 모르는 값으로 결제 화면에 보내지 않는다(resultChargeHref 와 같은 기준)", () => {
  assert.equal(outOfCredits({ status: "ok", me: { credits: Number.NaN, paid: false } }), false);
  assert.equal(outOfCredits({ status: "ok", me: { credits: "0" as unknown as number, paid: false } }), false);
  assert.equal(outOfCredits({ status: "ok", me: { credits: Number.NEGATIVE_INFINITY, paid: false } }), false);
  assert.equal(outOfCredits({ status: "ok", me: { credits: Number.POSITIVE_INFINITY, paid: false } }), false);
  assert.equal(outOfCredits({ status: "ok", me: { credits: undefined as unknown as number, paid: false } }), false);
});

test("chargeHref: 결제 안 한 회원 /charge?from=web_free, 결제 회원 /charge?from=web — 고정 문자열", () => {
  assert.equal(chargeHref(ok(0, false)), "/charge?from=web_free");
  assert.equal(chargeHref(ok(0, true)), "/charge?from=web");
  assert.equal(CHARGE_FROM.free, "web_free");
  assert.equal(CHARGE_FROM.paid, "web");
  assert.equal(CHARGE_PATH, "/charge");
});

test("chargeHref: 로그인 확인이 없으면 쿼리 없는 /charge — 받은 값을 이어 붙이지 않는다", () => {
  assert.equal(chargeHref(null), "/charge");
  assert.equal(chargeHref({ status: "error" }), "/charge");
  assert.equal(chargeHref({ status: "logged_out" }), "/charge");
});

test("chargeHref: 어떤 입력에서도 같은 몸·두 값 중 하나 — 바깥 주소·//·javascript: 가 나올 수 없다", () => {
  const states: ChargeState[] = [ok(0), ok(0, true), ok(-5), null, { status: "error" }, { status: "logged_out" }];
  for (const state of states) {
    const href = chargeHref(state);
    assert.ok(["/charge", "/charge?from=web_free", "/charge?from=web"].includes(href), href);
    assert.ok(href.startsWith("/charge") && !href.startsWith("//") && !href.includes("http") && !href.includes(":"), href);
  }
});

// ------------------------------------------------------------ chargeRedirect

const base = (over: Partial<ChargeRedirectInput> = {}): ChargeRedirectInput => ({
  from: "open",
  state: ok(0),
  trusted: true,
  running: false,
  hasResult: false,
  busy: false,
  ...over,
});

test("open(부팅): 크레딧 0·받을 결과 없음·파일 안 만짐 → 요금제로. 결제 0 → from=web, 무료 0 → from=web_free", () => {
  assert.equal(chargeRedirect(base()), "/charge?from=web_free");
  assert.equal(chargeRedirect(base({ state: ok(0, true) })), "/charge?from=web");
});

test("open: 지난 결과가 있으면 열 때 이동하지 않는다(그 카드부터 보여 준다)", () => {
  assert.equal(chargeRedirect(base({ hasResult: true })), null);
});

test("open: 올려 둔 시험지 세션만 있으면 이동한다(hasResult 와 busy 가 모두 false) — 브라우저에 24시간 남아 돌아오면 이어진다", () => {
  // 올려 둔 시험지(이어서 하기)는 결과가 아니다. busy 는 '이 화면에서 지금 파일을 올리거나 읽는 중'일 때만 true
  assert.equal(chargeRedirect(base({ hasResult: false, busy: false })), "/charge?from=web_free");
});

test("open: 사용자가 파일을 넣기 시작한 뒤 /me 가 늦게 와도 끌고 가지 않는다(busy)", () => {
  assert.equal(chargeRedirect(base({ busy: true })), null);
});

test("open: 뒤로·앞으로 가기로 열린 문서(traversal)에서는 이동하지 않는다 — 요금제에서 뒤로 온 사람을 다시 요금제로 되튕기지 않는다. 다른 자리는 영향 없음", () => {
  assert.equal(chargeRedirect(base({ traversal: true })), null);
  assert.equal(chargeRedirect(base({ traversal: false })), "/charge?from=web_free");
  assert.equal(chargeRedirect(base({ traversal: undefined })), "/charge?from=web_free", "값이 없으면 보통 열기");
  assert.equal(chargeRedirect(base({ from: "new_doc", traversal: true })), "/charge?from=web_free", "사용자가 누른 일에는 보지 않는다");
  assert.equal(chargeRedirect(base({ from: "blocked", code: "no_credits", traversal: true })), "/charge?from=web_free");
});

test("open: me 를 모르거나 실패·로그아웃이면 이동하지 않는다", () => {
  assert.equal(chargeRedirect(base({ state: null })), null);
  assert.equal(chargeRedirect(base({ state: { status: "error" } })), null);
  assert.equal(chargeRedirect(base({ state: { status: "logged_out" } })), null);
});

test("공통: 변환이 도는 중에는 어떤 자리에서도 이동하지 않는다", () => {
  for (const from of ["new_doc", "open", "blocked"] as const) {
    assert.equal(chargeRedirect(base({ from, code: "no_credits", running: true })), null, from);
  }
});

test("공통: 다른 계정을 확인하는 중(guard.trusted() 없음)에는 이동하지 않는다 — 앞 계정의 숫자로 결제 화면에 보내지 않는다", () => {
  for (const from of ["new_doc", "open", "blocked"] as const) {
    assert.equal(chargeRedirect(base({ from, code: "no_credits", trusted: false })), null, from);
  }
});

test("공통: 크레딧이 남아 있으면 어떤 자리에서도 이동하지 않는다", () => {
  for (const from of ["new_doc", "open", "blocked"] as const) {
    assert.equal(chargeRedirect(base({ from, code: "no_credits", state: ok(1) })), null, from);
  }
});

test("new_doc(결과 화면 [새 시험지 변환하기]): 크레딧 0이면 이동한다 — 결과를 들고 있어도(누른 것이 결과 화면이라 hasResult 는 보지 않는다)", () => {
  assert.equal(chargeRedirect(base({ from: "new_doc", hasResult: true, busy: true })), "/charge?from=web_free");
  assert.equal(chargeRedirect(base({ from: "new_doc", hasResult: true, state: ok(0, true) })), "/charge?from=web");
  assert.equal(chargeRedirect(base({ from: "new_doc", state: ok(4) })), null, "크레딧이 남았으면 지금처럼 새 시험지 올리기");
});

test("blocked: 크레딧 없음·웹 무료 소진 + 크레딧 0이고 받을 결과가 없을 때만 이동한다", () => {
  assert.equal(chargeRedirect(base({ from: "blocked", code: "no_credits" })), "/charge?from=web_free");
  assert.equal(chargeRedirect(base({ from: "blocked", code: "web_free_exhausted" })), "/charge?from=web_free");
  assert.equal(chargeRedirect(base({ from: "blocked", code: "no_credits", state: ok(0, true) })), "/charge?from=web");
});

test("blocked: 결과를 들고 있으면(showLeaveBlock 처럼) 지금 화면을 유지한다", () => {
  assert.equal(chargeRedirect(base({ from: "blocked", code: "no_credits", hasResult: true })), null);
});

test("blocked: 최신 me 가 크레딧이 남았다고 하면(web_free_exhausted·credits>0 — 낡은 화면 값) 옮기지 않는다", () => {
  assert.equal(chargeRedirect(base({ from: "blocked", code: "web_free_exhausted", state: ok(10) })), null);
});

// ── 비결제 회원(2026-12-28: 웹 누적 한도 없음 — 남은 무료 = 남은 크레딧): 화면 판정(gate)부터 이동 규칙까지 ──
/** /api/web-convert/me 가 결제 안 한 회원에게 주는 모양 */
const unpaidMe = (credits: number): Me => {
  const cells = webFreeDisplay(false, credits);
  return {
    logged_in: true,
    user_id: "00000000-0000-0000-0000-000000000001",
    credits,
    expires_at: null,
    expired: false,
    paid: false,
    web_free_limit: cells.limit,
    web_free_remaining: cells.remaining,
    file_box: { enabled: true, needs_choice: false },
    enabled: true,
    max_problems: 30,
    web_converted: true,
    app_converted: false,
  };
};

test("비결제 크레딧이 남아 있으면(전환 전 가입자 15가 웹에서 10을 쓰고 5 남음) 막힘이 아니다 — 요금제로 끌고 가지 않는다", () => {
  const me = unpaidMe(5);
  assert.equal(blockFromMe(me), null);
  assert.equal(outOfCredits({ status: "ok", me }), false);
});

test("비결제 크레딧 0: '무료 크레딧을 모두 썼어요' → 요금제 안내(/charge?from=web_free)", () => {
  const me = unpaidMe(0);
  assert.equal(blockFromMe(me), "web_free_exhausted");
  assert.equal(chargeRedirect(base({ from: "blocked", code: "web_free_exhausted", state: { status: "ok", me } })), "/charge?from=web_free");
});

test("비결제 회원 start 402 insufficient_credits: 최신 /me 가 크레딧 0이면 요금제로, 조금 남았으면 지금 화면(고른 수를 줄인다)", () => {
  // 서버가 준 이유라 화면의 낡은 me 가 아니라 최신 /me 로 정한다(ConvertApp chargeAfterRefresh)
  assert.equal(serverReportedOutOfCredits("no_credits", "insufficient_credits"), true);
  const blocked = (credits: number) => chargeRedirect(base({ from: "blocked", code: "no_credits", state: { status: "ok", me: unpaidMe(credits) } }));
  assert.equal(blocked(0), "/charge?from=web_free");
  assert.equal(blocked(3), null);
  assert.equal(blocked(40), null, "칸이 없는 16개 이상도 같다");
});

test("blocked: 크레딧이 조금 남았는데 모자란 경우(credits>0 인 no_credits 응답)는 이동하지 않는다", () => {
  assert.equal(chargeRedirect(base({ from: "blocked", code: "no_credits", state: ok(2) })), null);
});

test("blocked: 다른 이유(유효기간·꺼짐·하루 한도·서버·VPN·비용 상한)와 이유 없음은 크레딧이 0이어도 이동하지 않는다", () => {
  for (const code of ["expired", "disabled", "daily", "free_cost_cap", "convert_daily", "datacenter", "server", "", "unknown"]) {
    assert.equal(chargeRedirect(base({ from: "blocked", code })), null, code);
  }
  assert.equal(chargeRedirect(base({ from: "blocked" })), null, "code 없음");
});

test("blocked: 파일을 만지는 중(busy)이어도 사용자가 누른 일이라 이동한다 — busy 는 부팅 때만 본다", () => {
  assert.equal(chargeRedirect(base({ from: "blocked", code: "no_credits", busy: true })), "/charge?from=web_free");
});

// ------------------------------------------------------------ 요금제 페이지 안내(허용 목록)

test("serverReportedOutOfCredits: 서버 응답이 이유인 크레딧 없음·웹 무료 소진만 true — 이때는 최신 /me 를 받은 뒤에 이동을 정한다(낡은 me 로 정하지 않는다)", () => {
  assert.equal(serverReportedOutOfCredits("no_credits", "no_credits"), true);
  assert.equal(serverReportedOutOfCredits("web_free_exhausted", "web_free_limit"), true);
  assert.equal(serverReportedOutOfCredits("no_credits", "insufficient"), true, "서버 글자가 무엇이든 서버가 준 이유면 true");
  // 화면이 가진 me 로 정한 막힘(serverCode 없음)은 지금 아는 값으로 곧바로 정한다
  assert.equal(serverReportedOutOfCredits("no_credits", undefined), false);
  assert.equal(serverReportedOutOfCredits("web_free_exhausted", undefined), false);
  // 이동 대상이 아닌 이유는 서버가 줬어도 false
  for (const code of ["expired", "disabled", "server", "datacenter", "convert_daily", "free_cost_cap", "daily", ""]) {
    assert.equal(serverReportedOutOfCredits(code, "x"), false, code);
  }
});

test("fromWebKind: web_free·web 만 안내가 된다 — 그 밖(없음·바깥 주소·이상한 글자·대소문자)은 null", () => {
  assert.equal(fromWebKind("web_free"), "free");
  assert.equal(fromWebKind("web"), "paid");
  for (const bad of [null, undefined, "", "https://evil.example", "//evil.example", "javascript:alert(1)", "WEB", "Web_Free", " web", "web ", "web_free&x=1", "web_free/../x", "<b>web</b>", "free", "web_paid"]) {
    assert.equal(fromWebKind(bad as string | null | undefined), null, String(bad));
  }
});
