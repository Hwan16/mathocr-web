// node --experimental-strip-types --test src/lib/web-convert/app-promo.test.ts
// 첫 웹 변환 뒤 PC 프로그램 안내 팝업 — 계정당 한 번, 결과 화면이 처음 열릴 때(12-26 F3: 받기 직후에서 옮김). 공용 PC 규칙(account-guard)과 충돌하지 않는다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { createAccountGuard, type LoginState } from "./browser/account-guard.ts";
import { consumeResultPromo, createPromoSession, isFirstWebConversion, isResultOpen, markPromoOpened, PROMO_DELAY_MS } from "./app-promo.ts";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

test("첫 변환 판정은 서버가 센 값(web_converted)이 false 일 때만 — true·null(모름)·값 없음·로그인 확인 전은 첫 변환이 아니다", () => {
  assert.equal(isFirstWebConversion({ web_converted: false }, false), true);
  assert.equal(isFirstWebConversion({ web_converted: true }, false), false);
  assert.equal(isFirstWebConversion({ web_converted: null }, false), false, "서버가 모른다고 하면 띄우지 않는다");
  assert.equal(isFirstWebConversion(undefined, false), false);
  assert.equal(isFirstWebConversion(null, false), false);
  assert.equal(isFirstWebConversion({ web_converted: false }, true), false, "이 화면에서 이미 변환을 마쳤으면 (me 가 아직 옛 값이어도) 아니다");
});

test("앱으로 변환해 본 계정(app_converted === true)은 첫 웹 변환이어도 아니다 — false·null(모름)·값 없음(옛 서버)이면 지금 규칙 그대로(2026-12-13 사용자 결정)", () => {
  assert.equal(isFirstWebConversion({ web_converted: false, app_converted: true }, false), false, "앱 사용 계정");
  assert.equal(isFirstWebConversion({ web_converted: false, app_converted: false }, false), true, "앱을 안 써 본 계정은 지금처럼");
  assert.equal(isFirstWebConversion({ web_converted: false, app_converted: null }, false), true, "앱 이력을 모르면 막지 않는다(조회 실패)");
  assert.equal(isFirstWebConversion({ web_converted: false }, false), true, "값이 없으면(옛 서버) 막지 않는다");
  // 앱 이력이 있어도 없어도, 웹 쪽 판정이 먼저 막는 경우는 그대로 막힌다
  assert.equal(isFirstWebConversion({ web_converted: true, app_converted: false }, false), false);
  assert.equal(isFirstWebConversion({ web_converted: null, app_converted: false }, false), false);
  assert.equal(isFirstWebConversion({ web_converted: null, app_converted: true }, false), false);
  assert.equal(isFirstWebConversion({ web_converted: false, app_converted: false }, true), false, "이 화면에서 이미 변환을 마쳤으면");
});

test("앱 사용 계정은 첫 웹 변환이 끝나 결과가 열려도 팝업이 안 뜬다 — 앱 이력이 모름·없음이면 지금처럼 한 번 뜬다", () => {
  const session = createPromoSession();
  const appUser = session.start({ web_converted: false, app_converted: true });
  assert.equal(appUser.first, false);
  assert.equal(consumeResultPromo(appUser), false, "결과가 처음 열릴 때");
  assert.equal(consumeResultPromo(appUser), false, "다시 열려도");
  for (const me of [{ web_converted: false, app_converted: null }, { web_converted: false }, { web_converted: false, app_converted: false }]) {
    const gate = createPromoSession().start(me);
    assert.equal(consumeResultPromo(gate), true, JSON.stringify(me));
    assert.equal(consumeResultPromo(gate), false, "같은 변환에서는 한 번만");
  }
  // 결과 화면 맨 아래 링크는 앱 사용 계정에도 있다 — 눌러서 열린 것은 표시만 남기고 판정 규칙은 건드리지 않는다
  markPromoOpened(appUser);
  assert.equal(appUser.first, false);
  assert.equal(appUser.shown, true);
});

test("첫 변환: 결과 화면이 처음 열릴 때 한 번 뜨고, 같은 변환에서 다시 열려도(다른 화면에 다녀와도) 또 뜨지 않는다", () => {
  const session = createPromoSession();
  const gate = session.start({ web_converted: false });
  assert.equal(consumeResultPromo(gate), true, "결과가 처음 열림");
  assert.equal(consumeResultPromo(gate), false, "다른 화면에 다녀와 같은 변환의 결과가 다시 열림(kept flow — gate 는 변환과 함께 다닌다)");
  assert.equal(consumeResultPromo(gate), false);
});

test("두 번째 변환에는 없다 — 서버가 true 로 알려 줬을 때도, 아직 옛 값(false)을 갖고 있을 때도", () => {
  const session = createPromoSession();
  const first = session.start({ web_converted: false });
  assert.equal(consumeResultPromo(first), true);
  session.converted(); // 첫 변환 결과가 나왔다
  // ① 서버가 새로 알려 준 값
  assert.equal(consumeResultPromo(session.start({ web_converted: true })), false);
  // ② 새로 읽기 전의 옛 값(false)을 그대로 들고 있어도
  assert.equal(consumeResultPromo(session.start({ web_converted: false })), false);
});

test("지난 결과·남겨 둔 변환을 다시 연 화면은 첫 변환이 아니다 — 결과가 열려도 뜨지 않는다", () => {
  const session = createPromoSession();
  const past = session.none();
  assert.equal(consumeResultPromo(past), false);
  assert.equal(consumeResultPromo(null), false, "변환 화면이 없을 때");
  assert.equal(consumeResultPromo(undefined), false);
});

test("결과 화면 맨 아래 링크로 먼저 열었으면 결과가 열릴 때 또 뜨지 않는다 — 링크는 첫 변환이 아니어도 언제나 열린다(사용자가 누른 것)", () => {
  const session = createPromoSession();
  const gate = session.start({ web_converted: false });
  markPromoOpened(gate);
  assert.equal(consumeResultPromo(gate), false);
  // 링크는 대상 여부와 상관없이 열 수 있다 — 표시만 남기고 그 밖의 규칙은 건드리지 않는다
  const past = session.none();
  markPromoOpened(past);
  assert.equal(past.first, false);
});

test("변환이 시작된 것만으로는 뜨지 않는다 — 판정은 결과가 열린 뒤 consumeResultPromo 를 부를 때만(gate 를 만드는 것은 표시가 아니다)", () => {
  const gate = createPromoSession().start({ web_converted: false });
  assert.equal(gate.shown, false, "변환을 시작하고 진행하는 동안에는 띄우지 않는다");
  assert.equal(gate.first, true);
});

test("F3: 받기를 눌렀는지는 판정에 관여하지 않는다 — consumeDownloadPromo 는 없다(링크·카카오톡·파일함에 다녀옴으로 놓치지 않게)", () => {
  const source = readFileSync(new URL("./app-promo.ts", import.meta.url), "utf8");
  assert.equal(/consumeDownloadPromo/.test(source.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")), false);
});

// ------------------------------------------------------------ 언제 '결과 화면이 열린' 것으로 보나

const view = (over: Partial<Parameters<typeof isResultOpen>[0]> = {}) => ({ step: "done", okCount: 5, noticeOpen: false, leaving: false, ...over });

test("결과가 열린 때: 변환이 끝났고 성공한 문제가 1개 이상일 때 — 일부만 성공해도 열린다", () => {
  assert.equal(isResultOpen(view()), true);
  assert.equal(isResultOpen(view({ okCount: 1 })), true, "5개 중 1개만 성공해도 결과 화면이 열린다");
});

test("안 뜨는 경우: 변환 성공 0문제(결과 대신 '하나도 못 바꿨어요' 안내)", () => {
  assert.equal(isResultOpen(view({ okCount: 0 })), false);
});

test("안 뜨는 경우: 결과 대신 막힘·로그인 안내가 덮고 있을 때·문제 확인으로 돌아가는 중일 때", () => {
  assert.equal(isResultOpen(view({ noticeOpen: true })), false);
  assert.equal(isResultOpen(view({ leaving: true })), false);
});

test("안 뜨는 경우: 아직 변환 중(준비·시작·변환)·시작하지 못해 멈춤(stopped)", () => {
  for (const step of ["preparing", "starting", "converting", "stopped", ""]) assert.equal(isResultOpen(view({ step })), false, step);
});

test("결과가 열린 뒤 짧은 지연(1초 이내)을 둔다 — 결과를 먼저 보여 주고 그 위에 얹는다", () => {
  assert.ok(PROMO_DELAY_MS > 0 && PROMO_DELAY_MS <= 1000, String(PROMO_DELAY_MS));
});

test("시나리오: 부분 성공·0문제·두 번째 변환·지난 결과·결과가 막힘 화면에 덮임 — 화면이 부르는 순서(열림 판정 → consume)대로 한 번만", () => {
  /** ConvertApp 의 효과와 같은 순서: 열려 있을 때만 consume */
  const showIf = (gate: ReturnType<ReturnType<typeof createPromoSession>["start"]>, v: ReturnType<typeof view>) => isResultOpen(v) && consumeResultPromo(gate);
  const session = createPromoSession();
  // 첫 변환, 5개 중 2개 성공 → 열릴 때 한 번
  const first = session.start({ web_converted: false, app_converted: false });
  assert.equal(showIf(first, view({ step: "converting", okCount: 1 })), false, "변환 중");
  assert.equal(showIf(first, view({ okCount: 2 })), true, "결과가 열림");
  assert.equal(showIf(first, view({ okCount: 2 })), false, "같은 변환의 결과가 다시 열려도");
  session.converted();
  // 0문제 성공: 안 뜨고, gate 도 쓰지 않는다(이 변환은 안내 대상이었지만 결과 화면이 없었다)
  const none = createPromoSession().start({ web_converted: false });
  assert.equal(showIf(none, view({ okCount: 0 })), false);
  assert.equal(none.shown, false, "안 띄웠으니 표시도 남기지 않는다");
  // 막힘 화면이 결과를 덮고 있는 동안은 안 뜨고, 덮개가 걷혀 결과가 열릴 때 한 번
  const covered = createPromoSession().start({ web_converted: false });
  assert.equal(showIf(covered, view({ noticeOpen: true })), false);
  assert.equal(showIf(covered, view()), true);
  // 지난 결과 다시 열기
  assert.equal(showIf(session.none(), view()), false);
  // 이 화면에서 이미 변환을 마쳤으니 두 번째 변환(서버 값이 아직 옛 false)도 아니다
  assert.equal(showIf(session.start({ web_converted: false }), view()), false);
});

// ------------------------------------------------------------ 공용 PC(account-guard)와의 관계

type State = LoginState & { me?: { user_id: string | null; web_converted: boolean | null; app_converted?: boolean | null } };
const ok = (id: string, converted: boolean | null, appConverted?: boolean | null): State => ({
  status: "ok",
  me: { user_id: id, web_converted: converted, ...(appConverted === undefined ? {} : { app_converted: appConverted }) },
});
const OUT: State = { status: "logged_out" };

/** ConvertApp 과 같은 연결: 계정이 바뀌거나 로그아웃되면 forgetEverything 에서 promo 상태를 비운다 */
function harness(fetches: State[]) {
  const session = createPromoSession();
  const log: string[] = [];
  const guard = createAccountGuard<State>({
    fetchMe: async () => fetches.shift() ?? { status: "error" },
    browserAccount: async () => undefined,
    readSignOutStamp: () => null,
    purgeForeign: async () => "clean",
    deleteAll: async () => void log.push("deleteAll"),
    wipeAll: async () => true,
    forgetEverything: () => {
      log.push("forget");
      session.reset();
    },
    setMe: () => {},
    loggedOutState: OUT,
  });
  const meOf = () => {
    const state = guard.me();
    return state?.status === "ok" ? state.me : null;
  };
  return { session, guard, log, meOf };
}

test("공용 PC: 앞사람이 첫 변환을 마친 뒤 다른 계정이 열면 앞사람의 '변환했다' 기억이 넘어가지 않는다 — 새 계정의 첫 변환에서 한 번 뜬다", async () => {
  const { session, guard, log, meOf } = harness([ok(A, false), ok(B, false)]);
  await guard.refresh();
  const gateA = session.start(meOf());
  assert.equal(consumeResultPromo(gateA), true);
  session.converted();

  await guard.refresh(); // 다른 계정 B 가 서버에서 확인됨 → 앞사람 것 모두 버림
  assert.ok(log.includes("forget"), "계정 바뀜 처리가 돌았다");
  const gateB = session.start(meOf());
  assert.equal(gateB.first, true, "B 는 아직 웹 변환을 한 적이 없다(서버 값)");
  assert.equal(consumeResultPromo(gateB), true);
});

test("공용 PC: 같은 PC 에서 이미 변환해 본 계정(서버 true)이 다음에 와도 뜨지 않는다 — 브라우저 기억이 아니라 서버 값만 본다", async () => {
  const { session, guard, meOf } = harness([ok(A, false), OUT, ok(A, true)]);
  await guard.refresh();
  assert.equal(consumeResultPromo(session.start(meOf())), true);
  await guard.refresh(); // 로그아웃
  await guard.refresh(); // 같은 계정이 다시 로그인 — 서버는 '변환한 적 있음'
  assert.equal(consumeResultPromo(session.start(meOf())), false);
});

test("공용 PC: 앱을 써 본 계정 A 는 첫 웹 변환 뒤에도 안 뜨고, 이어 앱을 안 써 본 계정 B 가 열면 B 의 첫 변환에서는 뜬다 — 앞 계정의 값이 넘어가지 않는다", async () => {
  const { session, guard, meOf } = harness([ok(A, false, true), ok(B, false, false)]);
  await guard.refresh();
  const gateA = session.start(meOf());
  assert.equal(consumeResultPromo(gateA), false, "A: 앱 사용 계정");
  session.converted();
  await guard.refresh(); // 다른 계정 B 가 서버에서 확인됨
  assert.equal(consumeResultPromo(session.start(meOf())), true, "B: 앱 이력 없음");
});

test("로그아웃은 화면 메모리의 변환 기록을 비운다 — 같은 화면에서 다른 계정이 첫 변환을 해도 뜬다", async () => {
  const { session, guard, log, meOf } = harness([ok(A, false), OUT, ok(B, false)]);
  await guard.refresh();
  session.start(meOf());
  session.converted();
  await guard.refresh(); // 로그아웃 확인
  guard.loggedOut(); // 로그아웃 신호(다른 탭·같은 탭)
  assert.ok(log.includes("forget"));
  await guard.refresh();
  assert.equal(consumeResultPromo(session.start(meOf())), true);
});

test("앞사람 계정 번호도 '봤다' 표시도 브라우저에 남기지 않는다 — app-promo.ts 와 팝업 부품은 저장소·쿠키를 쓰지 않는다(소스 글자 검사)", () => {
  const files = ["./app-promo.ts", "../../components/convert/AppPromoDialog.tsx"];
  for (const file of files) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const forbidden of ["localStorage", "sessionStorage", "indexedDB", "document.cookie", "caches.", "navigator.storage"]) {
      assert.ok(!text.includes(forbidden), `${file}: ${forbidden} 를 쓰면 안 된다`);
    }
  }
});
