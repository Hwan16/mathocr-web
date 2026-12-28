// 올리기 화면 안내 카드(FreeOffer) 고르기·그리기 시험 — `npm run test:webconvert-ui`.
// 누구에게 어떤 카드를 보이는지(가입 유도 / 무료 남은 양 / 다 씀 / 결제 회원 크레딧)가 이 함수 하나로 정해진다.

import assert from "node:assert/strict";
import { register } from "node:module";
import { describe, test } from "node:test";
import { createElement, type ReactNode } from "react";
import type { UploadOffer } from "../../components/convert/FreeOffer.tsx";
import type { Me, MeState } from "./api.ts";
import { offerOf } from "./offer.ts";

// 화면 조각(.tsx)을 Node 에서 그려 보기 위한 시험 로더(앱 빌드에는 쓰이지 않는다)
register("../../components/home/test-support/tsx-loader.mjs", import.meta.url);
const SERVER_RENDERER = "react-dom/server";
const { renderToStaticMarkup } = (await import(SERVER_RENDERER)) as { renderToStaticMarkup: (element: ReactNode) => string };
const { default: FreeOffer } = await import("../../components/convert/FreeOffer.tsx");
const card = (offer: UploadOffer) => renderToStaticMarkup(createElement(FreeOffer, { offer }));
/** 카드에 그려진 칸 묶음의 읽어 주는 글(없으면 null) */
const meterOf = (html: string) => /role="img" aria-label="([^"]*)"/.exec(html)?.[1] ?? null;

const LOGIN = "/auth/login?redirect=%2Fconvert";

const me = (over: Partial<Me> = {}): MeState => ({
  status: "ok",
  me: {
    logged_in: true,
    user_id: null,
    credits: 15,
    expires_at: "2027-01-31T00:00:00+09:00",
    expired: false,
    paid: false,
    web_free_limit: 15,
    web_free_remaining: 15,
    enabled: true,
    max_problems: 30,
    web_converted: false,
    app_converted: false,
    ...over,
  },
});

describe("올리기 화면 안내 카드 고르기", () => {
  test("서버 확인 전(null)이면 자리만 잡는다 — 가입 유도가 잠깐 비쳤다 사라지지 않게", () => {
    assert.deepEqual(offerOf(null, LOGIN), { kind: "loading" });
  });

  test("로그인 전이면 '가입하면 N문제 무료' 카드 — 로그인 주소를 싣는다(N·유효 일수는 화면이 plans.ts 상수에서 읽는다)", () => {
    assert.deepEqual(offerOf({ status: "logged_out", enabled: true }, LOGIN), { kind: "guest", loginHref: LOGIN });
    // 웹 변환이 꺼져 있어도(enabled false) 카드 자체는 같다 — 꺼짐 안내는 올린 뒤 막힌 화면이 한다
    assert.deepEqual(offerOf({ status: "logged_out", enabled: false }, LOGIN), { kind: "guest", loginHref: LOGIN });
  });

  test("비결제 회원은 무료 총량과 남은 수를 보인다(15 중 12)", () => {
    const offer = offerOf(me({ web_free_remaining: 12, credits: 12 }), LOGIN);
    assert.equal(offer.kind, "free");
    if (offer.kind !== "free") return;
    assert.equal(offer.total, 15);
    assert.equal(offer.left, 12);
    assert.equal(offer.until?.toISOString(), new Date("2027-01-31T00:00:00+09:00").toISOString());
  });

  test("화면 값이 낡아 크레딧이 더 적으면 남은 수는 둘 중 작은 쪽(15 중 8)", () => {
    const offer = offerOf(me({ web_free_remaining: 15, credits: 8 }), LOGIN);
    assert.equal(offer.kind, "free");
    if (offer.kind !== "free") return;
    assert.equal(offer.left, 8);
    assert.equal(offer.total, 15);
  });

  test("결제 안 한 회원이 크레딧을 다 쓰면 '모두 썼어요' 카드 — 올리기는 막지 않는다", () => {
    // 크레딧 0 → '다 쓴 화면'이 크레딧 부족보다 먼저(gate.ts blockFromMe 와 같은 순서)
    assert.deepEqual(offerOf(me({ credits: 0, web_free_limit: 10, web_free_remaining: 0 }), LOGIN), { kind: "used", reason: "web_free_exhausted", credits: 0 });
    // 방어: 서버는 이제 이런 값(크레딧이 남았는데 남은 무료 0)을 주지 않지만, 와도 '다 썼어요'로 본다
    assert.deepEqual(offerOf(me({ web_free_remaining: 0, credits: 10 }), LOGIN), { kind: "used", reason: "web_free_exhausted", credits: 10 });
  });

  test("무료는 남았는데 크레딧이 0이면(낡은 화면 값) '크레딧이 부족해요' — 무료를 다 썼다고 잘못 말하지 않는다", () => {
    assert.deepEqual(offerOf(me({ web_free_remaining: 7, credits: 0 }), LOGIN), { kind: "used", reason: "no_credits", credits: 0 });
  });

  test("결제 안 한 회원이라도 크레딧 16개 이상이면(남은 무료 null) 결제 회원 모양의 크레딧 카드(2026-12-28)", () => {
    assert.deepEqual(offerOf(me({ credits: 40, web_free_limit: 10, web_free_remaining: null }), LOGIN), { kind: "paid", credits: 40 });
  });

  test("결제 회원은 크레딧이 0이어도 '남은 크레딧 0' 카드 그대로(충전 링크가 있다)", () => {
    assert.deepEqual(offerOf(me({ paid: true, web_free_remaining: null, credits: 0 }), LOGIN), { kind: "paid", credits: 0 });
  });

  test("결제 회원은 무료 표시 없이 남은 크레딧만", () => {
    const offer = offerOf(me({ paid: true, credits: 188, web_free_remaining: null }), LOGIN);
    assert.deepEqual(offer, { kind: "paid", credits: 188 });
  });

  test("서버 오류에는 카드를 띄우지 않는다(막힌 안내가 대신 말한다)", () => {
    assert.deepEqual(offerOf({ status: "error" }, LOGIN), { kind: "none" });
  });

  // 12-15 G1·G2 — 유효기간이 끝난 계정도 맨 위 카드가 지금 상태를 말한다(예전엔 카드가 없어 '무료 14문제 남았어요'가 비치던 자리)
  test("유효기간이 끝난 회원은 '유효기간이 끝났어요' 카드 — 올리기는 열려 있고 [크레딧 충전]을 준다", () => {
    assert.deepEqual(offerOf(me({ expired: true }), LOGIN), { kind: "used", reason: "expired", credits: 15 });
    assert.deepEqual(offerOf(me({ expired: true, credits: 0 }), LOGIN), { kind: "used", reason: "expired", credits: 0 });
  });

  test("유효기간 끝이 무료 소진·크레딧 0·결제 회원 카드보다 먼저다(gate.ts blockFromMe 와 같은 순서)", () => {
    // 무료도 다 쓴 계정: 유효기간이 먼저 — 충전하면 다시 쓸 수 있다는 말이 둘 다 푼다
    assert.deepEqual(offerOf(me({ expired: true, web_free_remaining: 0, credits: 10 }), LOGIN), { kind: "used", reason: "expired", credits: 10 });
    assert.deepEqual(offerOf(me({ expired: true, web_free_remaining: 0, credits: 0 }), LOGIN), { kind: "used", reason: "expired", credits: 0 });
    // 유효기간이 끝난 결제 회원: '남은 크레딧 188' 카드가 아니라 끝났다는 말
    assert.deepEqual(offerOf(me({ expired: true, paid: true, web_free_remaining: null, credits: 188 }), LOGIN), { kind: "used", reason: "expired", credits: 188 });
  });

  test("웹 변환이 꺼진 서비스(enabled false)는 blockFromMe 처럼 꺼짐이 먼저 — 유효기간 카드를 띄우지 않는다(옛 동작 그대로 카드 없음)", () => {
    assert.deepEqual(offerOf(me({ expired: true, enabled: false }), LOGIN), { kind: "none" });
  });

  // 12-26 Suggestion — 서비스가 꺼졌을 때 부팅 중 1프레임 충전 카드가 비칠 수 있었다(expired 만 enabled 를 봤다)
  test("웹 변환이 꺼진 서비스는 무엇이든 카드가 없다 — blockFromMe 의 우선순위(꺼짐이 먼저)와 같다", () => {
    const off = { enabled: false };
    assert.deepEqual(offerOf(me({ ...off }), LOGIN), { kind: "none" }, "무료 회원");
    assert.deepEqual(offerOf(me({ ...off, web_free_remaining: 0, credits: 10 }), LOGIN), { kind: "none" }, "웹 무료 소진 — '충전하면 다시 쓸 수 있어요'는 꺼진 서비스에 거짓");
    assert.deepEqual(offerOf(me({ ...off, web_free_remaining: 0, credits: 0 }), LOGIN), { kind: "none" }, "소진 + 크레딧 0");
    assert.deepEqual(offerOf(me({ ...off, web_free_remaining: 7, credits: 0 }), LOGIN), { kind: "none" }, "크레딧 부족");
    assert.deepEqual(offerOf(me({ ...off, paid: true, web_free_remaining: null, credits: 188 }), LOGIN), { kind: "none" }, "결제 회원");
    assert.deepEqual(offerOf(me({ ...off, paid: true, web_free_remaining: null, credits: 0 }), LOGIN), { kind: "none" }, "결제 회원 크레딧 0");
    assert.deepEqual(offerOf(me({ ...off, expired: true }), LOGIN), { kind: "none" }, "유효기간 끝(옛 동작)");
  });

  test("유효기간이 남은 회원은 그대로 — 무료·결제·소진 카드는 바뀌지 않는다", () => {
    assert.equal(offerOf(me({ expired: false }), LOGIN).kind, "free");
    assert.equal(offerOf(me({ expired: false, paid: true, web_free_remaining: null, credits: 188 }), LOGIN).kind, "paid");
    assert.equal(offerOf(me({ expired: false, web_free_remaining: 0, credits: 10 }), LOGIN).kind, "used");
  });

  test("사용 기한을 읽을 수 없으면(null·이상한 글자) 기한 줄만 뺀다", () => {
    for (const expires_at of [null, "내일", ""]) {
      const offer = offerOf(me({ expires_at }), LOGIN);
      assert.equal(offer.kind, "free");
      if (offer.kind !== "free") continue;
      assert.equal(offer.until, null);
    }
  });
});

describe("올리기 화면 안내 카드 그리기 — 10칸(2026-12-28)", () => {
  test("결제 회원 크레딧 1~10: 크레딧 카드 안 둘째 줄에 10칸 — 읽어 주는 글은 '크레딧'", () => {
    for (const credits of [1, 7, 10]) {
      const html = card({ kind: "paid", credits });
      assert.equal(meterOf(html), `크레딧 10칸 중 ${credits} 남음`, `credits ${credits}`);
      assert.match(html, /남은 크레딧/, "크레딧 카드 그대로");
      assert.match(html, /href="\/charge"/);
      assert.equal(html.match(/<section\b/g)?.length, 1, "카드는 하나 — 안에 둘째 줄");
      assert.ok(html.indexOf("남은 크레딧") < html.indexOf('role="img"') && html.indexOf('role="img"') < html.indexOf("</section>"), "칸은 카드 안, 잔액 아래");
    }
  });

  test("크레딧 0·11 이상 결제 회원과 16 이상 비결제(같은 paid 카드)는 칸이 없다", () => {
    for (const credits of [0, 11, 16, 40, 188]) assert.equal(meterOf(card({ kind: "paid", credits })), null, `credits ${credits}`);
  });

  test("무료 회원 카드는 그대로 — 칸 10·15, 읽어 주는 글은 '무료'", () => {
    assert.equal(meterOf(card({ kind: "free", total: 15, left: 12, until: null })), "무료 15문제 중 12문제 남음");
    assert.equal(meterOf(card({ kind: "free", total: 10, left: 3, until: null })), "무료 10문제 중 3문제 남음");
  });

  test("로그인 전 카드의 '10문제 무료'는 새 가입 크레딧(SIGNUP_FREE_CREDITS)이다", async () => {
    const { SIGNUP_FREE_CREDITS } = await import("../../lib/plans.ts");
    assert.equal(SIGNUP_FREE_CREDITS, 10);
    assert.match(card({ kind: "guest", loginHref: LOGIN }), new RegExp(`${SIGNUP_FREE_CREDITS}문제 무료`));
  });

  test("다 쓴 카드(결제 안 함)는 '무료 크레딧을 모두 썼어요' — PC 프로그램으로 남은 무료를 쓰라는 말은 없다", () => {
    const html = card({ kind: "used", reason: "web_free_exhausted", credits: 0 });
    assert.match(html, /무료 크레딧을 모두 썼어요/);
    assert.doesNotMatch(html, /PC 프로그램에서 쓸 수 있어요/);
    assert.equal(meterOf(html), null);
  });

  test("크레딧 0 으로 막힌 안내 화면(StateNotice used)의 빈 10칸은 숫자 없는 말로 읽어 준다", async () => {
    const { default: StateNotice } = await import("../../components/convert/StateNotice.tsx");
    const html = renderToStaticMarkup(createElement(StateNotice, { icon: "used", title: "제목", body: "본문", actions: null }));
    assert.equal(meterOf(html), "남은 무료 크레딧 없음");
  });
});
