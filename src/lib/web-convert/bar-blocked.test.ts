// 계정이 막힌 채 문제 확인 화면에 온 사람의 하단 막대(12-15 G1) — 웹 무료 소진·크레딧 0·유효기간 끝. `npm run test:webconvert-ui`.
//
// 막대는 거짓을 말하지 않는다: '1문제를 빼면 변환할 수 있어요'(빼도 못 한다)·'(무료)'·'변환하면 무료 N문제 남아요'·'무료는 0문제 남음'은
// 이 세 상태에서 나오면 안 된다. 이유 한 줄은 맨 위 카드·막힘 안내와 같은 말(BLOCKED[code].title)이고, 옆에 [크레딧 충전] 링크가 있다.
// 세 상태는 모양이 같고 이유 한 줄만 다르다 — [변환하기]는 셋 다 꺼져 있다(눌러서 막힘 안내를 보는 길 대신, 이 막대가 이유와 다음 행동을 직접 말한다).
// 막힘 코드는 gate.ts blockFromMe 와 같은 순서(꺼짐 → 유효기간 → 무료 소진 → 크레딧 0)로 정한다.

import assert from "node:assert/strict";
import { register } from "node:module";
import { describe, test } from "node:test";
import { createElement, type ReactNode } from "react";
import type { Me } from "../../app/convert/api.ts";
import * as gate from "../../app/convert/gate.ts";
import { barModel } from "./bar-model.ts";
import type { LimitInput } from "./selection.ts";

// copy.ts 는 plans.ts 의 확장자 없는 import 때문에 Node 가 바로 못 연다, 화면 조각(.tsx)도 마찬가지 — 화면 시험용 로더(라우트 시험 로더 + TSX)로 푼다(앱 빌드에는 쓰이지 않는다)
register("../../components/home/test-support/tsx-loader.mjs", import.meta.url);
const { BAR, BLOCKED } = await import("./copy.ts");
const words = await import("./bar-words.ts");
const SERVER_RENDERER = "react-dom/server";
const { renderToStaticMarkup } = (await import(SERVER_RENDERER)) as { renderToStaticMarkup: (element: ReactNode) => string };
const { default: CheckBar } = await import("../../components/convert/CheckBar.tsx");
const { meter } = await import("../../components/convert/ui.ts");

const me = (over: Partial<Me> = {}): Me => ({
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
});

/**
 * d1·c1 와 같은 세 계정 — 비결제 크레딧 0(무료 소진)·결제 회원 크레딧 0·유효기간 끝(무료도 남아 있어 옛 막대가 '(무료)'를 말하던 계정).
 * 2026-12-28 부터 웹 누적 한도가 없어 '크레딧은 남았는데 무료 소진'인 계정은 서버에서 나오지 않는다.
 */
const BLOCKED_ACCOUNTS = [
  ["web_free_exhausted", me({ credits: 0, web_free_limit: 10, web_free_remaining: 0 })],
  ["no_credits", me({ credits: 0, paid: true, web_free_remaining: null })],
  ["expired", me({ expired: true, credits: 14, web_free_remaining: 14 })],
] as const;

// 이 세 상태의 막대에 나오면 안 되는 말
const LIES: Array<[string, RegExp]> = [
  ["N문제를 빼면 변환할 수 있어요", /문제를 빼면/],
  ["(무료)", /\(무료\)/],
  ["변환하면 무료 N문제 남아요", /변환하면 무료/],
  ["무료는 N문제 남음", /무료는 \d+문제 남음/],
  ["무료 N문제 남아 있어요", /무료 \d+문제 남아/],
  ["이번 변환 N문제", /이번 변환/],
];

function modelOf(account: Me, picked: number) {
  return barModel(account, picked, gate.barBlockFromMe(account));
}

function barText(account: Me, picked: number): string {
  const m = modelOf(account, picked);
  assert.ok(m.block, "막힌 계정은 막대에 막힘 코드가 있다");
  const w = words.blockedBarWords(m.block, m.picked);
  return [w.strong, w.reason, w.charge].join(" | ");
}

describe("막힌 계정의 막대 — 모양", () => {
  for (const [code, account] of BLOCKED_ACCOUNTS) {
    for (const picked of [0, 1, 7]) {
      test(`${code} · ${picked}문제 — 'blocked' 모양: 변환 못 함 · 충전 링크 · 무료 칸·남는 수 없음`, () => {
        const m = modelOf(account, picked);
        assert.equal(m.kind, "blocked");
        assert.equal(m.block, code);
        assert.equal(m.canConvert, false, "[변환하기]는 꺼져 있다");
        assert.equal(m.canCharge, true, "[크레딧 충전] 링크가 옆에 있다");
        assert.equal(m.meter, null, "무료 칸을 그리지 않는다");
        assert.equal(m.left, null, "'무료 N문제 남음'을 말하지 않는다");
        assert.equal(m.after, null, "'변환하면 N 남아요'를 말하지 않는다");
        assert.equal(m.overBy, 0, "'N문제를 빼면'을 말하지 않는다");
        assert.equal(m.picked, picked);
      });
    }
  }
});

describe("막힌 계정의 막대 — 말", () => {
  for (const [code, account] of BLOCKED_ACCOUNTS) {
    for (const picked of [0, 1, 7]) {
      test(`${code} · ${picked}문제 — 거짓 문구가 하나도 없다`, () => {
        const text = barText(account, picked);
        for (const [name, pattern] of LIES) assert.doesNotMatch(text, pattern, `'${name}' 가 나왔다: ${text}`);
      });
    }

    test(`${code} — 이유 한 줄은 맨 위 카드·막힘 안내와 같은 말(BLOCKED[code].title), 링크는 BAR.charge`, () => {
      const m = modelOf(account, 3);
      assert.ok(m.block);
      const w = words.blockedBarWords(m.block, m.picked);
      assert.equal(w.reason, BLOCKED[code].title);
      assert.equal(w.charge, BAR.charge);
    });
  }

  test("세 상태는 이유 한 줄만 다르고 나머지(고른 수 말·모양·버튼·충전 링크)는 같다", () => {
    for (const picked of [0, 2]) {
      const rows = BLOCKED_ACCOUNTS.map(([, account]) => {
        const m = modelOf(account, picked);
        assert.ok(m.block);
        return { m, w: words.blockedBarWords(m.block, m.picked) };
      });
      const [first, ...rest] = rows;
      for (const row of rest) {
        assert.equal(row.m.kind, first.m.kind);
        assert.equal(row.m.canConvert, first.m.canConvert);
        assert.equal(row.m.canCharge, first.m.canCharge);
        assert.equal(row.w.strong, first.w.strong);
        assert.equal(row.w.charge, first.w.charge);
      }
      assert.equal(new Set(rows.map((r) => r.w.reason)).size, 3, "이유 한 줄은 상태마다 다르다");
    }
  });

  test("고른 수는 사실 그대로 말한다 — 0이면 '문제를 골라 주세요', 있으면 'N문제를 골랐어요'", () => {
    const [, account] = BLOCKED_ACCOUNTS[0];
    const none = modelOf(account, 0);
    const some = modelOf(account, 4);
    assert.ok(none.block && some.block);
    assert.equal(words.blockedBarWords(none.block, none.picked).strong, BAR.pickFirst);
    assert.equal(words.blockedBarWords(some.block, some.picked).strong, BAR.picked(4));
  });
});

describe("막힘 코드 — gate.ts blockFromMe 와 같은 순서", () => {
  test("유효기간 끝이 무료 소진·크레딧 0 보다 먼저", () => {
    assert.equal(gate.barBlockFromMe(me({ expired: true, credits: 0, web_free_remaining: 0 })), "expired");
    assert.equal(gate.barBlockFromMe(me({ expired: true, paid: true, web_free_remaining: null, credits: 0 })), "expired");
  });

  test("무료 소진이 크레딧 0 보다 먼저(다 쓴 화면의 충전 안내가 맞다)", () => {
    assert.equal(gate.barBlockFromMe(me({ credits: 0, web_free_remaining: 0 })), "web_free_exhausted");
  });

  test("결제 회원은 무료 소진이 없다 — 크레딧 0 이면 no_credits", () => {
    assert.equal(gate.barBlockFromMe(me({ paid: true, web_free_remaining: null, credits: 0 })), "no_credits");
  });

  test("웹 변환 꺼짐(disabled)은 막대가 아니라 앞의 막힘 안내가 맡는다 — 막대에는 코드가 없다", () => {
    assert.equal(gate.barBlockFromMe(me({ enabled: false })), null);
    assert.equal(gate.barBlockFromMe(me({ enabled: false, expired: true })), null);
  });

  test("모든 조합에서 blockFromMe 가 정한 코드를 그대로 따른다(바뀌는 것은 disabled → 없음 뿐)", () => {
    const BAR_CODES = new Set(["expired", "web_free_exhausted", "no_credits"]);
    for (const enabled of [true, false])
      for (const expired of [true, false])
        for (const paid of [true, false])
          for (const remaining of paid ? [null] : [0, 5, 15])
            for (const credits of [0, 1, 20]) {
              const account = me({ enabled, expired, paid, web_free_remaining: remaining, credits });
              const code = gate.blockFromMe(account);
              const expected = code && BAR_CODES.has(code) ? code : null;
              assert.equal(gate.barBlockFromMe(account), expected, JSON.stringify({ enabled, expired, paid, remaining, credits }));
            }
  });
});

describe("막히지 않은 계정의 막대는 그대로", () => {
  const FINE: Array<[string, Me]> = [
    ["무료 15문제 남음", me()],
    ["무료 6문제 남음(크레딧 6)", me({ credits: 6, web_free_limit: 10, web_free_remaining: 6 })],
    ["비결제 크레딧 40(칸 없음)", me({ credits: 40, web_free_limit: 10, web_free_remaining: null })],
    ["결제 회원 크레딧 7(칸 10)", me({ paid: true, web_free_remaining: null, credits: 7 })],
    ["결제 회원 크레딧 188", me({ paid: true, web_free_remaining: null, credits: 188 })],
  ];

  for (const [name, account] of FINE) {
    test(`${name} — 막힘 코드 없음, 막대 모델은 막힘 인자 없이 만든 것과 같다`, () => {
      assert.equal(gate.barBlockFromMe(account), null);
      for (const picked of [0, 3, 7, 40]) {
        const withCode = barModel(account, picked, gate.barBlockFromMe(account));
        assert.deepEqual(withCode, barModel(account, picked));
        assert.notEqual(withCode.kind, "blocked");
        assert.equal(withCode.block, null);
      }
    });
  }

  test("한도 안이면 변환할 수 있다(canConvert), 넘었거나 안 골랐으면 못 한다 — 옛 규칙 그대로", () => {
    const account = me({ credits: 6, web_free_limit: 10, web_free_remaining: 6 });
    assert.equal(barModel(account, 0).canConvert, false);
    assert.equal(barModel(account, 6).canConvert, true);
    assert.equal(barModel(account, 7).canConvert, false);
  });
});

describe("칸의 읽어 주는 글(화면 낭독기) — 결제 회원은 '크레딧', 비결제는 '무료'", () => {
  const paid7 = me({ paid: true, web_free_remaining: null, credits: 7 });
  const label = (account: Me, picked: number) => words.meterLabel(barModel(account, picked));

  test("결제 1~10 — 안 골랐을 때·고른 뒤·크레딧보다 더 골랐을 때", () => {
    assert.equal(label(paid7, 0), "크레딧 10칸 중 7 남음");
    assert.equal(label(paid7, 4), "이번 변환 4크레딧, 변환하면 크레딧 3 남음");
    assert.equal(label(paid7, 9), "크레딧 7 남았는데 2문제 더 골랐음");
    for (const picked of [0, 1, 7, 8, 40]) assert.doesNotMatch(label(paid7, picked), /무료/, `picked ${picked}`);
  });

  test("비결제 — 옛 문구 그대로(칸 수는 서버가 준 10·15)", () => {
    const free12 = me({ credits: 12, web_free_limit: 15, web_free_remaining: 12 });
    assert.equal(label(free12, 0), "무료 15문제 중 12문제 남음");
    assert.equal(label(free12, 5), "이번 변환 5문제, 변환하면 무료 7문제 남음");
    assert.equal(label(free12, 14), "무료 12문제 남았는데 2문제 더 골랐음");
    const free6 = me({ credits: 6, web_free_limit: 10, web_free_remaining: 6 });
    assert.equal(label(free6, 0), "무료 10문제 중 6문제 남음");
  });

  test("한 번 상한만 넘었을 때(넘은 칸 0개)는 '더 골랐음'이라고 말하지 않는다", () => {
    const paidTiny = me({ paid: true, web_free_remaining: null, credits: 7, max_problems: 5 });
    assert.equal(barModel(paidTiny, 6).reason, "per_run");
    assert.equal(label(paidTiny, 6), "크레딧 10칸 중 7 남음");
    const freeTiny = me({ credits: 12, web_free_limit: 15, web_free_remaining: 12, max_problems: 10 });
    assert.equal(label(freeTiny, 11), "무료 15문제 중 12문제 남음");
  });

  test("칸이 없는 막대(크레딧 11개 이상 결제·16개 이상 비결제·막힘)는 빈 글", () => {
    assert.equal(label(me({ paid: true, web_free_remaining: null, credits: 188 }), 3), "");
    assert.equal(label(me({ credits: 40, web_free_limit: 10, web_free_remaining: null }), 3), "");
    assert.equal(words.meterLabel(barModel(paid7, 3, "expired")), "");
  });
});

describe("확인 막대(CheckBar) 실제 그리기 — 칸 수와 읽어 주는 글이 화면에 이어져 있다", () => {
  const bar = (limit: LimitInput, picked: number) =>
    renderToStaticMarkup(
      createElement(CheckBar, { limit, picked, busy: false, checking: false, onConvert: () => {}, onClearSelection: () => {} }),
    );
  const meterLabels = (html: string) => [...html.matchAll(/role="img" aria-label="([^"]*)"/g)].map((m) => m[1]);
  const cellCount = (html: string) => html.split(meter.cell).length - 1;

  test("결제 회원 7크레딧 — 10칸, 읽어 주는 글은 '크레딧'", () => {
    const account = me({ paid: true, web_free_limit: 10, web_free_remaining: null, credits: 7 });
    const idle = bar(account, 0);
    assert.deepEqual(meterLabels(idle), ["크레딧 10칸 중 7 남음"]);
    assert.equal(cellCount(idle), 10);
    assert.deepEqual(meterLabels(bar(account, 3)), ["이번 변환 3크레딧, 변환하면 크레딧 4 남음"]);
  });

  test("비결제 12크레딧 — 15칸, 읽어 주는 글은 '무료'", () => {
    const html = bar(me({ credits: 12, web_free_limit: 15, web_free_remaining: 12 }), 0);
    assert.deepEqual(meterLabels(html), ["무료 15문제 중 12문제 남음"]);
    assert.equal(cellCount(html), 15);
  });

  test("결제 회원 11크레딧 — 칸 없음", () => {
    const html = bar(me({ paid: true, web_free_limit: 10, web_free_remaining: null, credits: 11 }), 0);
    assert.deepEqual(meterLabels(html), []);
    assert.equal(cellCount(html), 0);
  });
});
