// node --experimental-strip-types --test src/app/convert/gate.test.ts
// [AI 자동 인식]·[변환하기]를 눌렀을 때와 가입·로그인을 마치고 돌아왔을 때의 결정(WEB_CONVERT_FLOW_SPEC §1-A·§6).
// 돈과 맞닿은 두 규칙을 잠근다: ⑦ 가입 뒤 변환을 저절로 시작하지 않는다 · 막힌 계정은 AI 인식·변환을 시작하지 않는다.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Me, MeState } from "./api.ts";
import { afterSignupAction, blockFromMe, decideGate, decideStart, retryActionFor, reusableMe } from "./gate.ts";
import { createAccountGuard, type LoginState } from "../../lib/web-convert/browser/account-guard.ts";
import { isMiddleClick, pendingIntentOf, pendingPageIndex, pendingViaOf, signupEntered, signupSheetClosed } from "../../lib/web-convert/signup-intent.ts";
import { readFileSync } from "node:fs";

const okMe = (over: Partial<Me> = {}): MeState => ({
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
const OUT: MeState = { status: "logged_out", enabled: true };
const OUT_DISABLED: MeState = { status: "logged_out", enabled: false };
const ERR: MeState = { status: "error" };

/** 막힌 계정들 — 막힘 이유가 서로 다른 것 */
const BLOCKED: Array<[string, MeState, string]> = [
  ["웹 무료 소진", okMe({ credits: 10, web_free_remaining: 0 }), "web_free_exhausted"],
  ["웹 무료 소진 + 크레딧 0", okMe({ credits: 0, web_free_remaining: 0 }), "web_free_exhausted"],
  ["크레딧 0(무료는 남음)", okMe({ credits: 0 }), "no_credits"],
  ["유효기간 끝", okMe({ expired: true }), "expired"],
  ["웹 변환 꺼짐(로그인)", okMe({ enabled: false }), "disabled"],
  ["웹 변환 꺼짐(로그아웃)", OUT_DISABLED, "disabled"],
  ["서버 오류", ERR, "server"],
  ["결제 회원인데 크레딧 0", okMe({ paid: true, web_free_remaining: null, credits: 0 }), "no_credits"],
];

describe("비용이 드는 일을 누르면 — decideGate", () => {
  test("로그아웃: 가입·로그인 창(아무것도 시작하지 않는다)", () => {
    assert.deepEqual(decideGate(OUT), { kind: "signup" });
  });

  test("로그인·막힘 없음(무료·결제 회원): 시작", () => {
    assert.deepEqual(decideGate(okMe()), { kind: "go" });
    assert.deepEqual(decideGate(okMe({ paid: true, web_free_remaining: null, credits: 188 })), { kind: "go" });
    assert.deepEqual(decideGate(okMe({ credits: 1, web_free_remaining: 1 })), { kind: "go" });
  });

  for (const [name, state, code] of BLOCKED) {
    test(`막힘: ${name} → ${code} — 시작하지 않고 이유만`, () => {
      assert.deepEqual(decideGate(state), { kind: "block", code });
    });
  }

  test("blockFromMe: 무료 소진이 크레딧 0 보다 먼저 보인다(다 쓴 화면의 충전 안내가 맞다)", () => {
    assert.equal(blockFromMe((okMe({ credits: 0, web_free_remaining: 0 }) as Extract<MeState, { status: "ok" }>).me), "web_free_exhausted");
  });
});

describe("⑦ 가입·로그인을 마치고 돌아오면 — afterSignupAction", () => {
  const STATES: Array<[string, MeState]> = [["로그인·정상", okMe()], ["결제 회원", okMe({ paid: true, web_free_remaining: null, credits: 188 })], ...BLOCKED.map(([n, s]) => [n, s] as [string, MeState]), ["로그아웃", OUT]];

  test("변환하려던 사람은 어떤 상태에서도 변환이 저절로 시작되지 않는다 — 확인 화면으로 돌아오거나 막힘 안내뿐", () => {
    for (const [name, state] of STATES) {
      const action = afterSignupAction("convert", state);
      assert.ok(["back", "block", "signup"].includes(action.kind), `${name}: ${action.kind}`);
      assert.notEqual(action.kind, "detect", `${name}: 변환 의도로 AI 인식도 시작하지 않는다`);
    }
    assert.deepEqual(afterSignupAction("convert", okMe()), { kind: "back" });
  });

  test("AI 인식하려던 사람은 막힘이 없을 때만 이어서 AI 인식을 시작한다", () => {
    assert.deepEqual(afterSignupAction("detect", okMe()), { kind: "detect" });
    assert.deepEqual(afterSignupAction("detect", okMe({ paid: true, web_free_remaining: null, credits: 50 })), { kind: "detect" });
    for (const [name, state, code] of BLOCKED) {
      assert.deepEqual(afterSignupAction("detect", state), { kind: "block", code }, `${name}: 막힌 계정은 AI 인식을 시작하지 않는다`);
    }
    assert.deepEqual(afterSignupAction("detect", OUT), { kind: "signup" }, "아직 로그아웃이면 다시 가입·로그인 창");
  });

  test("막힌 계정은 의도와 상관없이 결과가 같다 — 시작 가능한 일이 하나도 없다", () => {
    for (const [name, state] of BLOCKED) {
      for (const intent of ["detect", "convert"] as const) {
        const a = afterSignupAction(intent, state);
        assert.equal(a.kind, "block", `${name}/${intent}`);
      }
    }
  });
});

// 12-26 재검수 Major — 다른 탭에서 로그인한 뒤 원래 탭의 [가입하고 변환하기]를 누르면, 바뀐 한도·크레딧 막대를 보여 주지 않고 바로 변환(선차감)이 시작됐다.
// 규칙(FLOW_SPEC §1-A-5·§6): 비로그인 → 로그인이 된 직후에는 변환을 저절로 시작하지 않고, 바뀐 막대를 먼저 보여 준 뒤 사용자가 다시 누르게 한다.
describe("12-26 다른 탭에서 로그인한 뒤 누른 [변환하기] — decideStart", () => {
  /** 화면이 알던 상태(누르는 순간) 중 로그인이 아닌 것들 — 막대가 [가입하고 변환하기]·게스트 한도로 보이던 때 */
  const NOT_LOGGED_IN_VIEW: Array<[string, MeState | null]> = [
    ["로그아웃으로 알고 있었다", OUT],
    ["웹 변환 꺼짐 로그아웃으로 알고 있었다", OUT_DISABLED],
    ["서버 오류로 알고 있었다(막대는 게스트 모양)", ERR],
    ["아직 서버 확인 전(null)", null],
  ];
  /** 다른 탭에서 로그인한 계정들 — 시작해도 되는 것 */
  const GOOD: Array<[string, MeState]> = [
    ["유료(크레딧 충분)", okMe({ paid: true, web_free_remaining: null, credits: 188 })],
    ["무료(남은 무료가 고른 수보다 적다)", okMe({ credits: 15, web_free_remaining: 3 })],
    ["무료(충분)", okMe()],
  ];

  for (const [viewName, before] of NOT_LOGGED_IN_VIEW) {
    for (const [accountName, after] of GOOD) {
      test(`변환: ${viewName} → ${accountName}가 로그인돼 있다 → 시작하지 않고 바뀐 막대부터(review)`, () => {
        assert.deepEqual(decideStart("convert", before, after), { kind: "review" });
      });
    }
  }

  test("변환: 화면이 이미 로그인 상태로 보여 준 막대를 보고 누른 것은 그대로 시작", () => {
    for (const [name, state] of GOOD) assert.deepEqual(decideStart("convert", state, state), { kind: "go" }, name);
  });

  test("변환: 확인해 보니 막힌 계정이면 review 가 아니라 막힘 이유(어차피 시작하지 않는다 — 바뀐 사실을 그대로 말한다)", () => {
    for (const [viewName, before] of NOT_LOGGED_IN_VIEW) {
      for (const [name, state, code] of BLOCKED) {
        if (state.status === "logged_out" || state.status === "error") continue;
        assert.deepEqual(decideStart("convert", before, state), { kind: "block", code }, `${viewName} → ${name}`);
      }
    }
  });

  test("변환: 확인해 보니 아직 로그아웃이면 가입·로그인 창(다른 탭에서 로그인했다가 다시 로그아웃한 경우 포함)", () => {
    for (const [viewName, before] of NOT_LOGGED_IN_VIEW) {
      assert.deepEqual(decideStart("convert", before, OUT), { kind: "signup" }, viewName);
    }
    assert.deepEqual(decideStart("convert", okMe(), OUT), { kind: "signup" }, "로그인으로 알던 화면이 로그아웃이 됐다");
  });

  test("변환: 서버 오류·웹 변환 꺼짐은 이전 화면 상태와 무관하게 막힘", () => {
    for (const before of [okMe(), OUT, ERR, null]) {
      assert.deepEqual(decideStart("convert", before, ERR), { kind: "block", code: "server" });
      assert.deepEqual(decideStart("convert", before, OUT_DISABLED), { kind: "block", code: "disabled" });
    }
  });

  test("돈의 규칙: 변환이 'go'(곧바로 시작)가 되는 것은 화면이 로그인 상태로 알던 경우뿐이다 — 모든 조합", () => {
    const BEFORE: Array<MeState | null> = [null, OUT, OUT_DISABLED, ERR, okMe(), okMe({ credits: 0 }), okMe({ paid: true, web_free_remaining: null, credits: 5 })];
    const AFTER: MeState[] = [OUT, OUT_DISABLED, ERR, ...BLOCKED.map(([, s]) => s), ...GOOD.map(([, s]) => s)];
    for (const before of BEFORE) {
      for (const after of AFTER) {
        const decision = decideStart("convert", before, after);
        if (decision.kind === "go") assert.equal(before?.status, "ok", `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
      }
    }
  });

  test("AI 인식(무료)은 로그인 뒤 이어서 시작하는 지금 설계 그대로 — 이전 화면 상태와 상관없이 decideGate 와 같다", () => {
    for (const [, before] of [...NOT_LOGGED_IN_VIEW, ["로그인", okMe()] as [string, MeState]]) {
      for (const [, after] of [...GOOD, ...BLOCKED.map(([n, s]) => [n, s] as [string, MeState]), ["로그아웃", OUT] as [string, MeState]]) {
        assert.deepEqual(decideStart("detect", before, after), decideGate(after));
      }
    }
    assert.deepEqual(decideStart("detect", OUT, okMe()), { kind: "go" });
  });

  test("가입 복귀(afterSignupAction)와 같은 결과 — 변환 의도로 로그인된 계정은 '확인 화면으로 돌아와 안내만'이다", () => {
    // decideStart 의 review 는 afterSignupAction('convert') 의 back 과 같은 일을 한다(화면: 확인 화면에서 같은 안내 한 줄)
    for (const [, state] of GOOD) {
      assert.deepEqual(afterSignupAction("convert", state), { kind: "back" });
      assert.deepEqual(decideStart("convert", OUT, state), { kind: "review" });
    }
  });
});

// 12-26 Minor — 21쪽 이후 [이 쪽 찾기]가 막힌 뒤, 안내의 [다시 시도]가 그 쪽이 아니라 앞 20쪽 AI 인식을 돌렸다
describe("12-26 막힘 안내의 [다시 시도] — retryActionFor", () => {
  test("변환을 누르다 막혔으면 변환 관문부터", () => {
    assert.deepEqual(retryActionFor("convert", undefined, [0, 1, 2]), { kind: "convert" });
  });

  test("AI 자동 인식(쪽 번호 없음)이면 앞 20쪽 AI 인식부터", () => {
    assert.deepEqual(retryActionFor("detect", undefined, [0, 1, 2]), { kind: "detect" });
  });

  test("[이 쪽 찾기]로 막혔으면 그 쪽만 — 앞 20쪽을 통째로 돌리지 않는다", () => {
    assert.deepEqual(retryActionFor("detect", 24, Array.from({ length: 30 }, (_, i) => i)), { kind: "page", index: 24 });
    assert.deepEqual(retryActionFor("detect", 0, [0, 1]), { kind: "page", index: 0 }, "첫 쪽(올린 순서 0번)도 쪽 번호로 읽는다 — 0 은 '없음'이 아니다");
  });

  test("다시 시도 전에 쪽 순서가 바뀌었어도 올린 순서(orig) 번호로 그 쪽을 따라간다", () => {
    // 올린 순서 24번 쪽이 화면에서 맨 앞으로 옮겨졌다
    assert.deepEqual(retryActionFor("detect", 24, [24, 0, 1, 2]), { kind: "page", index: 0 });
  });

  test("그 쪽이 더는 없으면 아무것도 시작하지 않는다 — 대신 앞 20쪽을 돌리지 않는다", () => {
    assert.deepEqual(retryActionFor("detect", 99, [0, 1, 2]), { kind: "none" });
  });
});

describe("④ 가입 의도 저장·복원 — pendingIntentOf", () => {
  test("detect·convert 는 그대로", () => {
    assert.equal(pendingIntentOf("detect"), "detect");
    assert.equal(pendingIntentOf("convert"), "convert");
  });
  test("옛 저장분 pendingSignup: true 는 AI 인식으로 읽는다", () => {
    assert.equal(pendingIntentOf(true), "detect");
  });
  test("false·없음·알 수 없는 값은 이어 갈 일이 없다", () => {
    for (const v of [false, undefined, null, "", "other", 1, 0, {}, []]) assert.equal(pendingIntentOf(v), null, String(JSON.stringify(v)));
  });
});

// 12-26 Minor — 가입·로그인 창을 '여는' 순간이 아니라 '실제로 인증으로 들어갈' 때 하려던 일을 적는다(공용 PC: 창만 열고 떠나면 기록이 남아 다음 사람의 로그인에 AI 가 저절로 돌았다)
describe("12-26 하려던 일은 인증으로 들어갈 때 적는다 — signupEntered", () => {
  test("의도와 [이 쪽 찾기]의 쪽 번호(올린 순서)를 세션 기록 모양으로 돌려준다", () => {
    assert.deepEqual(signupEntered({ intent: "detect", page: 24 }), { pendingSignup: "detect", pendingPage: 24, pendingVia: "signup" });
    assert.deepEqual(signupEntered({ intent: "convert", page: null }), { pendingSignup: "convert", pendingPage: null, pendingVia: "signup" });
    assert.deepEqual(signupEntered({ intent: "detect", page: 0 }), { pendingSignup: "detect", pendingPage: 0, pendingVia: "signup" }, "0번 쪽도 지우지 않는다");
  });

  // 12-26 출시 전 검수 B11 — 로그인으로 돌아왔는데 '가입이 끝났어요' 라고 말하던 것을 가른다. 가입 창의 [로그인]으로 떠나거나 로그인이 풀려 다시
  // 로그인하러 간 경우는 via 'login', 가입 제출 성공은 'signup'. 옛 기록(via 칸 없음)은 예전 그대로 가입 문구로 읽는다.
  test("B11: 가입 제출은 via 'signup', [로그인]으로 떠나면 'login' 으로 적는다 — 같은 의도·쪽 번호와 함께", () => {
    assert.deepEqual(signupEntered({ intent: "convert", page: null }, "login"), { pendingSignup: "convert", pendingPage: null, pendingVia: "login" });
    assert.deepEqual(signupEntered({ intent: "detect", page: 24 }, "signup"), { pendingSignup: "detect", pendingPage: 24, pendingVia: "signup" });
  });

  test("B10: 로그인 링크의 보조 클릭 중 가운데 버튼(휠 클릭, button 1)만 '하려던 일'을 적는다 — 오른쪽 버튼(2)·뒤로/앞으로 버튼(3·4)·왼쪽(0)은 아니다", () => {
    assert.equal(isMiddleClick(1), true);
    for (const button of [0, 2, 3, 4, -1]) assert.equal(isMiddleClick(button), false, `button ${button}`);
  });

  test("B11: 적힌 via 를 읽는다 — 'login' 만 로그인, 옛 기록(없음)·알 수 없는 값은 가입(예전 문구)", () => {
    assert.equal(pendingViaOf("login"), "login");
    assert.equal(pendingViaOf("signup"), "signup");
    for (const v of [undefined, null, "", "other", true, false, 1, {}, []]) assert.equal(pendingViaOf(v), "signup", String(JSON.stringify(v)));
    // 적고 읽는 짝
    assert.equal(pendingViaOf(signupEntered({ intent: "convert", page: null }, "login").pendingVia), "login");
    assert.equal(pendingViaOf(signupEntered({ intent: "convert", page: null }).pendingVia), "signup");
    // 창을 닫으면 지워져 다음 복귀에 새지 않는다
    assert.equal(signupSheetClosed().pendingVia, null);
    assert.equal(pendingViaOf(signupSheetClosed().pendingVia), "signup");
  });

  test("B11: 로그인으로 돌아온 안내 문구는 승인된 글자 그대로이고, 가입으로 돌아온 문구·다른 탭 로그인 안내와 구분된다", () => {
    const copy = readFileSync(new URL("../../lib/web-convert/copy.ts", import.meta.url), "utf8");
    assert.match(copy, /afterLoginConvert: "로그인됐어요\. 고른 문제를 확인하고 \[변환하기\]를 눌러 주세요\."/);
    assert.match(copy, /afterSignupConvert: "가입이 끝났어요\. 고른 문제를 확인하고 \[변환하기\]를 눌러 주세요\."/, "가입으로 돌아온 문구는 그대로");
    const at = copy.indexOf("afterLoginConvert:");
    assert.ok(copy.slice(Math.max(0, at - 400), at).includes("2026-12-26 사용자 승인"), "새 문구 바로 위에 '2026-12-26 사용자 승인' 주석");
  });

  test("적은 값은 복귀 때 그대로 읽힌다 — pendingIntentOf·pendingPageIndex 와 맞물린다(F8a·같은 탭 복귀·새로고침 뒤 이어서 하기)", () => {
    const written = signupEntered({ intent: "detect", page: 24 });
    assert.equal(pendingIntentOf(written.pendingSignup), "detect");
    assert.equal(pendingPageIndex(written.pendingPage, [0, 1, 24, 2]), 2);
    const convert = signupEntered({ intent: "convert", page: null });
    assert.equal(pendingIntentOf(convert.pendingSignup), "convert");
    assert.equal(pendingPageIndex(convert.pendingPage, [0, 1, 2]), null);
  });

  test("창을 닫을 때 지우는 값(signupSheetClosed)과 짝이다 — 둘 다 같은 두 칸", () => {
    assert.deepEqual(Object.keys(signupEntered({ intent: "detect", page: null })).sort(), Object.keys(signupSheetClosed()).sort());
  });
});

// 12-26 출시 전 검수 B8 — 다른 탭에서 계정을 바꿔 로그인하고 돌아온 탭에서, 계정 확인(guard.visible, verifying)이 끝나기 전에 [변환하기]를
// 누르면 passGate 가 guard.me() 캐시(앞 계정의 ok)로 통과해 새 계정 쿠키로 /start(선차감)가 불릴 수 있었다.
// 캐시는 guard.trusted()(확인이 끝난 계정 번호)가 있을 때만 쓴다 — 아니면 /me 를 새로 받아 decideStart 로 판단한다.
describe("12-26 B8 — 계정 확인 중에는 캐시한 로그인 상태로 변환을 시작하지 않는다(reusableMe)", () => {
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  test("reusableMe: cached 이고 이미 로그인(ok)이며 계정이 확인(trusted)됐을 때만 캐시를 쓴다", () => {
    const known = okMe();
    assert.equal(reusableMe(true, known, A), known);
    assert.equal(reusableMe(false, known, A), null, "cached 가 아니면(AI 자동 인식 등) 늘 서버에 묻는다");
    assert.equal(reusableMe(true, known, null), null, "계정 확인 중이거나 번호를 못 받았으면 쓰지 않는다");
    assert.equal(reusableMe(true, null, A), null, "아는 상태가 없으면 쓰지 않는다");
    assert.equal(reusableMe(true, OUT, A), null);
    assert.equal(reusableMe(true, ERR, A), null);
  });

  type S = LoginState & { tag?: string };
  const ok = (id: string | null): S => ({ status: "ok", me: { user_id: id } });
  const OUT_S: S = { status: "logged_out", tag: "out" };

  /** 계정 A 로 열려 있는 탭 — 쿠키는 B 로 바뀌었고, 서버 확인(두 번째 /me)은 아직 돌아오지 않았다 */
  async function tabBackWhileVerifying() {
    let release!: (state: S) => void;
    const pending = new Promise<S>((resolve) => (release = resolve));
    const fetches: Array<S | Promise<S>> = [ok(A), pending];
    const forgotten: string[] = [];
    const guard = createAccountGuard<S>({
      fetchMe: async () => (await fetches.shift()) ?? OUT_S,
      browserAccount: async () => B,
      readSignOutStamp: () => null,
      purgeForeign: async () => "clean",
      deleteAll: async () => {},
      wipeAll: async () => true,
      forgetEverything: () => void forgotten.push("forget"),
      setMe: () => {},
      loggedOutState: OUT_S,
    });
    await guard.refresh();
    const visible = guard.visible();
    await Promise.resolve();
    await Promise.resolve();
    return { guard, release, visible, forgotten };
  }

  test("탭 복귀로 계정을 확인하는 동안: guard.me() 는 앞 계정의 ok 인데 trusted() 는 null — 캐시를 쓰지 않는다", async () => {
    const { guard, release, visible } = await tabBackWhileVerifying();
    assert.equal(guard.me()?.status, "ok", "화면이 아는 상태는 아직 앞 계정의 로그인");
    assert.equal(guard.trusted(), null, "그러나 계정은 아직 믿을 수 없다");
    assert.equal(reusableMe(true, guard.me(), guard.trusted()), null, "→ passGate 는 /me 를 새로 받아야 한다");
    release(ok(B));
    await visible;
    // 확인이 끝났다 — 서버가 다른 계정(B)을 확인해 열려 있던 것을 버렸다. 이 뒤에는 새 계정의 확인된 상태를 캐시로 쓸 수 있다
    assert.equal(guard.trusted(), B);
    assert.equal(reusableMe(true, guard.me(), guard.trusted())?.status, "ok");
  });

  test("확인이 끝난 뒤(같은 계정)에는 다시 서버에 묻지 않는 경로(캐시)가 그대로다 — 회귀", async () => {
    const guard = createAccountGuard<S>({
      fetchMe: async () => ok(A),
      browserAccount: async () => A,
      readSignOutStamp: () => null,
      purgeForeign: async () => "clean",
      deleteAll: async () => {},
      wipeAll: async () => true,
      forgetEverything: () => {},
      setMe: () => {},
      loggedOutState: OUT_S,
    });
    await guard.refresh();
    await guard.visible();
    assert.equal(guard.trusted(), A);
    assert.equal(reusableMe(true, guard.me(), guard.trusted())?.status, "ok");
  });

  test("계정 확인 뒤의 판단은 그대로 decideStart — 앞 화면이 ok 였어도 새로 받은 상태가 막힘이면 막힘 이유를 말한다", () => {
    assert.deepEqual(decideStart("convert", okMe(), okMe({ credits: 0 })), { kind: "block", code: "no_credits" });
    assert.deepEqual(decideStart("convert", okMe(), okMe()), { kind: "go" });
  });
});
