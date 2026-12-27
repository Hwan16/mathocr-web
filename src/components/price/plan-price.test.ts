// 요금 표시 조각(PlanPrice·LaunchPriceNote) — `npm run test:pricing`.
// 홈 카드(card)와 충전 줄(row) 두 모양, 기념가를 켠 상태와 끈 상태를 그려서 확인한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import { createElement, type ReactNode } from "react";

register("../home/test-support/tsx-loader.mjs", import.meta.url);

// @types/react-dom 이 없어 이름으로 바로 import 하면 tsc 가 막는다 — 변수로 불러 형식만 적어 둔다
const SERVER_RENDERER = "react-dom/server";
const { renderToStaticMarkup } = (await import(SERVER_RENDERER)) as {
  renderToStaticMarkup: (element: ReactNode) => string;
};
const { default: PlanPrice, LaunchPriceNote } = await import("./PlanPrice.tsx");
const { buildPlans, LAUNCH_PRICE } = await import("../../lib/plans.ts");

const ON = buildPlans(true);
const OFF = buildPlans(false);
const [STARTER, BASIC, PRO] = ON;

const card = (plan: (typeof ON)[number]) => renderToStaticMarkup(createElement(PlanPrice, { plan, variant: "card" }));
const row = (plan: (typeof ON)[number]) => renderToStaticMarkup(createElement(PlanPrice, { plan, variant: "row" }));

/** 화면에 보이는 글자만(태그 제거). sr-only 글자도 포함된다 — 화면 읽기 프로그램이 읽는 순서 확인용. */
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** 가장 바깥 요소 수 — 홈 카드는 subgrid 로 줄을 맞추므로 플랜·상태와 상관없이 같아야 한다. */
function topLevelCount(html: string): number {
  let depth = 0;
  let count = 0;
  for (const [tag] of html.matchAll(/<\/?[a-z][^>]*?>/gi)) {
    if (tag.startsWith("</")) depth -= 1;
    else {
      if (depth === 0) count += 1;
      if (!tag.endsWith("/>")) depth += 1;
    }
  }
  return count;
}

const FORBIDDEN = ["마감 임박", "마지막 기회", "오늘만", "카운트다운", "한정"];
const LAUNCH_WORDS = ["<s>", "<s ", "원래 가격", "지금 가격", "할인", "기념가"];

for (const [variant, draw] of [["card", card], ["row", row]] as const) {
  test(`${variant}: 할인 플랜 — 원래 가격(취소선) → 지금 가격 순서, 배지, 단가`, () => {
    for (const [plan, list, price, off, perUnit] of [
      [BASIC, "34,900원", "32,900원", "2,000원 할인", "크레딧당 165원"],
      [PRO, "69,900원", "65,900원", "4,000원 할인", "크레딧당 132원"],
    ] as const) {
      const html = draw(plan);
      const t = text(html);
      assert.match(html, new RegExp(`<s[^>]*>${list}</s>`), "원래 가격에 취소선");
      const order = ["원래 가격", list, "지금 가격", price].map((s) => t.indexOf(s));
      assert.ok(order.every((at) => at >= 0), `빠진 글자: ${t}`);
      assert.deepEqual([...order].sort((a, b) => a - b), order, `읽는 순서: ${t}`);
      // 화면 읽기 프로그램용 구분 글자는 눈에는 안 보인다
      assert.match(html, /<span class="sr-only">원래 가격 ?<\/span>/);
      assert.match(html, /<span class="sr-only">지금 가격 ?<\/span>/);
      assert.ok(t.includes(LAUNCH_PRICE.label), "배지 이름");
      assert.ok(t.includes(off), `배지 할인액: ${t}`);
      assert.ok(t.includes(perUnit), `단가: ${t}`);
      // 할인액은 빨강으로 채운 표시 안에 — 플랜 색 표시들(절약·추천·N배)에 묻히지 않게(12-28 사용자 요청)
      assert.match(html, new RegExp(`<span class="[^"]*bg-red-600[^"]*text-white[^"]*">[^<]*${off}</span>`), html);
      // 배지의 할인은 '원'으로만 — 절약률(%)과 섞여 '17% 할인'으로 읽히지 않게
      assert.ok(!/%\s*할인/.test(t), t);
      for (const word of FORBIDDEN) assert.ok(!t.includes(word), `${word} 금지`);
    }
  });

  test(`${variant}: Starter 는 할인 표시가 하나도 없다`, () => {
    const html = draw(STARTER);
    assert.ok(text(html).includes("19,900원"));
    assert.ok(text(html).includes("크레딧당 199원"));
    for (const word of LAUNCH_WORDS) assert.ok(!html.includes(word), `${word} 가 보이면 안 됨: ${html}`);
  });

  test(`${variant}: 기념가를 끄면 세 플랜 모두 할인 표시가 없고 원래 가격을 보여 준다`, () => {
    const all = OFF.map(draw).join("");
    for (const word of LAUNCH_WORDS) assert.ok(!all.includes(word), `${word} 가 보이면 안 됨`);
    const t = text(all);
    for (const s of ["19,900원", "34,900원", "69,900원", "크레딧당 175원", "크레딧당 140원"]) assert.ok(t.includes(s), s);
    for (const s of ["32,900원", "65,900원"]) assert.ok(!t.includes(s), s);
  });
}

test("card: 절약 표시는 새 숫자(켜짐 17·33% / 꺼짐 12·29%)", () => {
  assert.ok(text(card(BASIC)).includes("Starter 대비 크레딧당 17% 절약"));
  assert.ok(text(card(PRO)).includes("Starter 대비 크레딧당 33% 절약"));
  assert.ok(!card(STARTER).includes("절약"));
  assert.ok(text(card(OFF[1])).includes("Starter 대비 크레딧당 12% 절약"));
  assert.ok(text(card(OFF[2])).includes("Starter 대비 크레딧당 29% 절약"));
});

test("card: 플랜·상태와 상관없이 줄 수가 같다(홈 카드 줄 맞춤)", () => {
  assert.deepEqual([...ON, ...OFF].map((plan) => topLevelCount(card(plan))), [5, 5, 5, 5, 5, 5]);
});

test("홈: 실제로 그린 요금 카드 세 장의 줄 수가 row-span-10 과 같다", async () => {
  const { default: HomeClient } = await import("../../app/HomeClient.tsx");
  const html = renderToStaticMarkup(createElement(HomeClient, { webOpen: true, business: null }));
  const cards = html.split(/<div class="[^"]*md:row-span-10[^"]*"[^>]*>/).slice(1);
  assert.equal(cards.length, 3);
  for (const rest of cards) {
    // 카드의 직계 자식만 센다. 카드가 닫히면 멈춘다. 떠 있는 '추천' 표시(absolute)는 줄을 차지하지 않는다
    let depth = 0;
    let rows = 0;
    for (const [tag] of rest.matchAll(/<\/?[a-z][^>]*>/gi)) {
      if (tag.startsWith("</")) {
        if (depth === 0) break;
        depth -= 1;
        continue;
      }
      if (depth === 0 && !/class="absolute /.test(tag)) rows += 1;
      if (!tag.endsWith("/>") && !/^<(?:img|br|hr|input)\b/i.test(tag)) depth += 1;
    }
    assert.equal(rows, 10);
  }
});

test("할인액은 두 가격의 차이로 계산한다(금액을 따로 적지 않음)", () => {
  const made = { ...BASIC, price: 30000, listPrice: 35000 };
  assert.ok(text(card(made)).includes("5,000원 할인"));
  assert.ok(text(row(made)).includes("5,000원 할인"));
});

test("안내 줄: 평소 / 끝 날짜를 알린 뒤 / 꺼짐(끝 날짜 표시가 켜져 있어도 아무것도 없음)", () => {
  const note = (launch: typeof LAUNCH_PRICE) => renderToStaticMarkup(createElement(LaunchPriceNote, { launch }));
  assert.equal(text(note({ ...LAUNCH_PRICE, active: true, endAnnounced: false })), "웹 출시 기념가는 끝나기 2주 전에 홈페이지에서 알려 드려요.");
  assert.equal(text(note({ ...LAUNCH_PRICE, active: true, endAnnounced: true })), "웹 출시 기념가는 2027년 2월 27일까지예요.");
  assert.equal(note({ ...LAUNCH_PRICE, active: false, endAnnounced: false }), "");
  assert.equal(note({ ...LAUNCH_PRICE, active: false, endAnnounced: true }), "");
});

test("홈 요금 카드와 충전 화면이 이 조각을 쓴다(따로 그리지 않음)", () => {
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  const home = read("../../app/HomeClient.tsx");
  const charge = read("../../app/charge/page.tsx");
  assert.match(home, /<PlanPrice plan=\{plan\} variant="card" \/>/);
  assert.match(charge, /<PlanPrice plan=\{plan\} variant="row" \/>/);
  for (const source of [home, charge]) {
    assert.match(source, /<LaunchPriceNote\b/);
    assert.ok(!source.includes("listPrice"), "원래 가격 표시는 PlanPrice 안에서만");
  }
  // 카드의 줄 수(이름·크레딧·환산 3 + 가격 5 + 혜택 목록·버튼 2)만큼 subgrid 를 차지해야 줄이 맞는다
  assert.match(home, /md:grid-rows-subgrid md:row-span-10/);
  // 결제 직전 확인 문구와 결제 버튼은 지금 가격
  assert.match(charge, /\{selectedPlan\.price\.toLocaleString\(\)\}원 \] 상품 내용/);
  assert.match(charge, /getPlan\(selectedId\)\?\.price\.toLocaleString\(\)\}원 결제하기/);
});
