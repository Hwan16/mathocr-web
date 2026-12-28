// 확인 화면(ConvertApp)·가입 창(SignupSheet)의 '배선' 시험 — 순수 함수(gate.ts·signup-intent.ts)는 gate.test.ts 가 잠그지만,
// 그 함수를 화면이 실제로 부르는지는 코드 모양으로 확인한다(api.test.ts 의 D-3/D-5 와 같은 방식 — 글자 그대로·좁은 정규식).
// 12-26 재검수: 검수자가 아래 배선을 지워도 536건이 전부 통과했다. 각 단언은 해당 줄을 지우면 실패한다(변이 시험으로 확인).
// 실행: node --experimental-strip-types --test src/app/convert/wiring.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { defaultExamName } from "../../lib/web-convert/exam-name.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const app = read("./ConvertApp.tsx");
const sheet = read("../../components/convert/SignupSheet.tsx");

/** start 표지부터 end 표지 앞까지 — 표지가 없으면 시험이 먼저 소리 내어 실패한다(조용히 통과하지 않게) */
function between(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `시작 표지를 찾지 못함: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.ok(to > from, `끝 표지를 찾지 못함: ${end}`);
  return source.slice(from, to);
}

const passGate = between(app, "async function passGate(", "async function startAi()");
const findOnePage = between(app, "async function findOnePage(", "async function resumeIntent(");
const resumeIntent = between(app, "async function resumeIntent(", "function retryIntent(");
const retryIntent = between(app, "function retryIntent(", "async function handleFiles(");
const continueSaved = between(app, "async function continueSaved(", "function backToUpload()");
const afterSignup = between(app, "async function afterSignup(", "async function afterVerified(");
const startConvert = between(app, "function startConvert()", "function launchConvert(");
const signupJsx = between(app, "<SignupSheet", '{gate?.kind === "verify"');
const verifyJsx = between(app, "<VerifyWait", "/>");
const checkScreenJsx = between(app, "<CheckScreen", "onAiStart=");

describe("12-26 Minor — 핵심 배선이 시험에 잠겨 있다(검수자가 지워도 통과하던 것들)", () => {
  test("continueSaved → autoPickForRestored: 이어서 하기는 저장된 선택을 덮어쓰지 않고 새로 찾은 문제만 한도 안에서 넣는다", () => {
    assert.match(continueSaved, /autoRef\.current\s*=\s*autoPickForRestored\(\s*savedBoxes\s*\)/);
  });

  test("passGate → checkLock.run: 서버 확인은 자물쇠 안에서 한 번만(연타해도 /me 1회, M3) — 이미 도는 확인이 있으면 새로 시작하지 않는다", () => {
    assert.match(passGate, /checkLock\.run\(\s*what\s*,\s*refreshMe\s*\)/);
    assert.match(passGate, /if\s*\(\s*!reuse\s*&&\s*checkLock\.current\s*!==\s*null\s*\)\s*return false/);
  });

  test("SignupSheet.onClose → signupSheetClosed(): 가입 창을 닫으면 하려던 일 기록을 지우고 창을 닫는다(F4)", () => {
    const onClose = between(signupJsx, "onClose={", "onSignedUp=");
    assert.match(onClose, /patchSession\(\s*signupSheetClosed\(\)\s*\)/);
    assert.match(onClose, /setGate\(\s*null\s*\)/);
  });

  test("CheckScreen → barBlockFromMe: 막힌 계정의 막대는 서버가 확인한 me 로 막힘 이유를 받는다(G1)", () => {
    assert.match(checkScreenJsx, /block=\{\s*me\?\.status\s*===\s*"ok"\s*\?\s*barBlockFromMe\(\s*me\.me\s*\)\s*:\s*null\s*\}/);
    assert.match(checkScreenJsx, /limit=\{\s*me\?\.status\s*===\s*"ok"\s*\?\s*me\.me\s*:\s*null\s*\}/);
  });
});

describe("12-26 Major — 다른 탭에서 로그인한 뒤 누른 [변환하기]는 바뀐 막대를 먼저 보여 준다", () => {
  test("passGate 는 decideStart(의도, 누른 순간 화면이 알던 상태, 서버가 방금 확인한 상태)로 정한다 — decideGate 를 직접 쓰지 않는다", () => {
    assert.match(passGate, /decideStart\(\s*intent\s*,\s*known\s*,\s*state\s*\)/);
    assert.equal(passGate.includes("decideGate("), false, "decideGate(state)로 돌아가면 이전 화면 상태를 잊고 바로 시작한다");
    // known 은 서버 확인을 기다리기 '전'에 읽는다 — 확인 뒤에 읽으면 방금 받은 로그인 상태가 되어 막대가 바뀐 줄 모른다
    assert.ok(passGate.indexOf("const known = guard.me()") >= 0 && passGate.indexOf("const known = guard.me()") < passGate.indexOf("checkLock.run("), "known 을 확인 전에 읽는다");
  });

  test("review: 변환을 시작하지 않고(return false) 확인 화면에서 '로그인됐어요' 안내를 보인다(B11 — 가입인지 로그인인지 모르니 사실인 쪽)", () => {
    assert.match(
      passGate,
      /decision\.kind\s*===\s*"review"\s*\)\s*\{[^}]*setFlowNote\(\s*AI_CARD\.afterLoginConvert\s*\)[^}]*return false;[^}]*\}/,
      "review 가지가 안내(AI_CARD.afterLoginConvert)를 보이고 false 로 끝난다",
    );
    assert.equal(passGate.includes("afterSignupConvert"), false, "다른 탭 로그인 안내에 '가입이 끝났어요' 문구가 되살아나지 않았다");
  });

  test("변환은 passGate 를 통과한 경우에만 시작한다 — startConvert 의 launchConvert 는 관문 뒤", () => {
    // 둘째 인자 pressedAt: 누른 때(R1 — 안내가 보인 뒤의 누름만 동의)
    assert.match(startConvert, /if\s*\(\s*await passGate\(\s*"convert"\s*,\s*true\s*\)\s*\)\s*launchConvert\(\s*true\s*,\s*pressedAt\s*\)/);
  });

  test("로그인 상태 화면에서는 서버를 다시 묻지 않는 경로(reuse)가 그대로다 — 단 계정이 확인된(guard.trusted()) 때만(B8)", () => {
    // 12-26 B8: 다른 탭 로그인 뒤 돌아온 탭에서 계정 확인(guard.visible → verifying) 중에는 me() 가 앞 계정의 ok 이다 — trusted() 가 null 이므로 캐시를 쓰지 않는다.
    // 이 줄에서 guard.trusted() 를 빼면(예전 모양) 확인이 끝나기 전의 [변환하기]가 앞 계정 상태로 통과해 새 계정 쿠키로 /start 가 불린다.
    assert.match(passGate, /const reuse\s*=\s*reusableMe\(\s*cached\s*,\s*known\s*,\s*guard\.trusted\(\)\s*\)\s*;/);
    assert.equal(/const reuse\s*=\s*cached\s*&&\s*known\?\.status\s*===\s*"ok"\s*\?\s*known\s*:\s*null/.test(passGate), false, "옛 캐시 규칙으로 돌아가면 안 된다");
    // known 은 여전히 서버 확인 전에 읽는다(decideStart 의 '누른 순간 화면이 알던 상태')
    assert.ok(passGate.indexOf("const known = guard.me()") < passGate.indexOf("reusableMe("));
  });

  test("캐시를 쓰지 않으면 /me 를 새로 받는다 — 그 확인이 이미 돌고 있으면 새로 시작하지 않는 규칙은 그대로", () => {
    assert.match(passGate, /if\s*\(\s*!reuse\s*&&\s*checkLock\.current\s*!==\s*null\s*\)\s*return false/);
    assert.match(passGate, /const checked = await checkLock\.run\(\s*what\s*,\s*refreshMe\s*\)/);
  });
});

describe("12-26 B9 — 변환이 끝나면 화면의 시험지 기록을 '읽을 파일 없음'으로 맞춘다", () => {
  const doneStep = between(app, 'if (state.step === "done") {', 'if (state.step === "stopped"');

  test("받을 결과가 생긴 경우에만(fromPast 가 아니고 ok 가 하나 이상) sessionRef 의 files 를 비운다 — 흐름이 올린 파일을 지운 것과 같은 조건", () => {
    // 흐름(finishRun)이 올린 파일을 지우는 조건과 같다(ok > 0). 이 줄을 지우면 [이어서 하기] 카드가 지운 시험지로 다시 뜬다.
    assert.match(doneStep, /if\s*\(\s*!state\.fromPast\s*&&\s*state\.items\.some\(\s*\(i\)\s*=>\s*i\.state\s*===\s*"ok"\s*\)\s*\)\s*\{/);
    assert.match(doneStep, /if\s*\(\s*sessionRef\.current\s*\)\s*sessionRef\.current\s*=\s*\{\s*\.\.\.sessionRef\.current\s*,\s*files:\s*\[\]\s*\}\s*;/);
    // 비우는 줄은 그 조건 안에 있다
    const gate = doneStep.indexOf("state.items.some");
    const clear = doneStep.indexOf("files: []");
    assert.ok(gate >= 0 && clear > gate, "files: [] 는 'ok 가 있을 때' 가지 안에 있다");
    // 저장소에는 이 기록을 쓰지 않는다 — 빈 목록 기록이 저장된 파일 열쇠를 덮지 않는다(session-store updateSession·appendSessionFiles 가 막는다)
    assert.equal(/updateSession\(/.test(doneStep), false);
  });
});

describe("12-26 Minor — 하려던 일은 창을 '열 때'가 아니라 '실제 인증으로 들어갈 때' 적는다", () => {
  test("창을 여는 자리(passGate·resumeIntent)는 pendingSignup·pendingPage 를 적지 않는다 — 창만 열고 새로고침·이동해도 기록이 남지 않는다", () => {
    assert.equal(passGate.includes("pendingSignup"), false, "passGate 가 창을 열면서 기록하면 공용 PC 에서 다음 사람의 로그인에 AI 가 저절로 돈다");
    assert.equal(passGate.includes("pendingPage"), false);
    assert.match(passGate, /setGate\(\s*\{\s*kind:\s*"signup"\s*,\s*intent\s*,\s*page:\s*targetOrig\s*\}\s*\)/, "열 때는 하려던 일을 창 상태(gate)에만 둔다");
    const reopen = between(resumeIntent, 'action.kind === "signup"', "const pageToFind");
    assert.equal(reopen.includes("pendingSignup"), false, "아직 로그아웃이라 창을 다시 여는 자리도 새로 적지 않는다(적어 둔 것이 세션에 이미 있다)");
    assert.match(reopen, /setGate\(\s*\{\s*kind:\s*"signup"/);
  });

  test("가입 제출 성공(afterSignup)에서 적는다 — 인증 메일을 다른 탭에서 열어도 이어 간다", () => {
    assert.match(afterSignup, /patchSession\(\s*signupEntered\(\s*entry\s*,\s*"signup"\s*\)\s*\)/, "가입 제출은 via 'signup' 으로 적는다(B11)");
    // 로그인 시도·인증 대기 창보다 먼저 적는다
    assert.ok(afterSignup.indexOf("signupEntered(") < afterSignup.indexOf("if (!needsConfirmation)"), "기록이 로그인 시도·인증 대기보다 앞선다");
    assert.ok(afterSignup.indexOf("signupEntered(") < afterSignup.indexOf('setGate({ kind: "verify"'), "기록이 인증 대기 창보다 앞선다");
    assert.match(afterSignup, /setGate\(\s*\{\s*kind:\s*"verify"\s*,\s*email\s*,\s*password\s*,\s*intent:\s*entry\.intent\s*,\s*page:\s*entry\.page\s*\}\s*\)/, "쪽 번호(F8a)가 인증 대기 창까지 이어진다");
  });

  test("가입 창의 [로그인] 이동에서 적는다 — 같은 탭 로그인 복귀·새로고침 뒤 이어서 하기", () => {
    assert.match(signupJsx, /onEnterLogin=\{\s*\(\)\s*=>\s*patchSession\(\s*signupEntered\(\s*gate\s*,\s*"login"\s*\)\s*\)\s*\}/, "[로그인] 이동은 via 'login' 으로 적는다(B11)");
    assert.match(signupJsx, /onSignedUp=\{\s*\(r\)\s*=>\s*void afterSignup\(\s*r\s*,\s*gate\s*\)\s*\}/);
  });

  test("SignupSheet 의 로그인 링크는 모두 onEnterLogin 을 부른다(왼쪽 클릭·가운데 버튼으로 새 탭 열기) — 오른쪽 버튼(메뉴 열기)은 적지 않는다(B10)", () => {
    const anchors = sheet.match(/<a\s+href=\{loginHref\}[^>]*>/g) ?? [];
    assert.equal(anchors.length, 2, "가입 창의 로그인 링크는 둘('이미 가입된 이메일' 줄·맨 아래) — 늘면 이 시험도 함께 본다");
    for (const tag of anchors) {
      assert.ok(tag.includes("onClick={onEnterLogin}"), `onClick 이 없다: ${tag.slice(0, 80)}`);
      assert.ok(tag.includes("onAuxClick={onLoginAuxClick}"), `onAuxClick 이 가운데 버튼만 거르는 핸들러가 아니다: ${tag.slice(0, 80)}`);
      assert.equal(tag.includes("onAuxClick={onEnterLogin}"), false, "onAuxClick 이 오른쪽 버튼에도 하려던 일을 적는다");
    }
    // 핸들러는 가운데 버튼(button === 1, isMiddleClick)일 때만 onEnterLogin 을 부른다
    assert.match(sheet, /const onLoginAuxClick = \(event: MouseEvent<HTMLAnchorElement>\) => \{\s*if \(isMiddleClick\(event\.button\)\) onEnterLogin\(\);\s*\};/);
    assert.match(sheet, /import \{ isMiddleClick \} from "@\/lib\/web-convert\/signup-intent";/);
    assert.match(sheet, /onEnterLogin\??:\s*\(\)\s*=>\s*void/);
  });

  test("B11: 로그인으로 돌아오면 '로그인됐어요'를, 가입으로(옛 기록 포함) 돌아오면 '가입이 끝났어요'를 보인다 — 기록을 지우기 전에 읽는다", () => {
    const ri = resumeIntent;
    // via 는 지우기(patchSession) 전에 읽는다 — 지운 뒤에 읽으면 늘 가입 문구가 된다
    const read = ri.indexOf("pendingViaOf(sessionRef.current?.pendingVia)");
    const clear = ri.indexOf("patchSession({ pendingSignup: false, pendingPage: null, pendingVia: null })");
    assert.ok(read >= 0 && clear > read, "via 읽기가 지우기보다 앞선다");
    assert.match(ri, /setFlowNote\(\s*via\s*===\s*"login"\s*\?\s*AI_CARD\.afterLoginConvert\s*:\s*AI_CARD\.afterSignupConvert\s*\)/);
  });

  test("B11: 로그인이 풀려 다시 로그인하러 가는 세 자리(AI 도중·변환 도중·결과에서 돌아올 때)도 via 'login' 으로 적는다 — 이미 가입한 사람에게 '가입이 끝났어요'를 말하지 않는다", () => {
    assert.match(app, /patchSession\(\{ pendingSignup: "detect", pendingPage: targetOrig, pendingVia: "login" \}\)/);
    const login = app.match(/patchSession\(\{ pendingSignup: "convert", pendingVia: "login" \}\)/g) ?? [];
    assert.equal(login.length, 2, "변환 도중(startFailed)·결과에서 돌아올 때 두 곳");
    assert.equal(/patchSession\(\{ pendingSignup: "convert" \}\)/.test(app), false, "via 없이 적는 자리가 남아 있다");
  });

  test("B5: 헤더와 [이어서 하기] 카드는 고친 시험지 이름을 보인다(effectiveExamName) — 옛 파일 이름이 아니다", () => {
    assert.match(app, /<ResumeCard[\s\S]*?name=\{effectiveExamName\(resume\.examName, resume\.name\)\}/);
    assert.match(app, /fileName=\{doc \? effectiveExamName\(examNameEdited, doc\.name\) : flowState\?\.fileName\}/);
    assert.equal(/fileName=\{doc\?\.name \?\? flowState\?\.fileName\}/.test(app), false, "옛 파일 이름을 헤더에 쓰던 모양이 남아 있다");
    assert.equal(/name=\{resume\.name\}/.test(app), false, "카드가 옛 이름을 쓰던 모양이 남아 있다");
  });

  test("인증 대기 창에서 이메일을 고치러 가도 하려던 일(의도·쪽 번호)이 이어진다", () => {
    assert.match(verifyJsx, /onEditEmail=\{\s*\(\)\s*=>\s*setGate\(\s*\{\s*kind:\s*"signup"\s*,\s*intent:\s*gate\.intent\s*,\s*page:\s*gate\.page\s*\}\s*\)\s*\}/);
  });

  test("인증 대기 창(VerifyWait)을 닫아도 기록은 남는다 — 가입이 끝났으니 다른 탭 인증 복귀를 이어 간다(기존 동작 그대로)", () => {
    assert.match(verifyJsx, /onClose=\{\s*\(\)\s*=>\s*setGate\(\s*null\s*\)\s*\}/);
    assert.equal(verifyJsx.includes("signupSheetClosed"), false);
  });
});

describe("12-26 Minor — 21쪽 이후 [이 쪽 찾기]가 막힌 뒤 [다시 시도]는 그 쪽만 다시 찾는다", () => {
  test("막힌 안내(notice)는 쪽 번호(올린 순서)를 함께 들고 있다", () => {
    assert.match(app, /setNotice\(\s*\{\s*kind:\s*"blocked"\s*,\s*code\s*,\s*back\s*,\s*intent\s*,\s*page\s*\}\s*\)/);
    assert.match(app, /intent\?:\s*SignupIntent;\s*page\?:\s*number\s*\}/, "Notice 타입에 page 가 있다");
  });

  test("passGate 가 막히면 누른 쪽(targetOrig)을 안내에 남긴다", () => {
    assert.match(passGate, /block\(\s*decision\.code\s*,\s*undefined\s*,[^;]*,\s*intent\s*,\s*targetOrig\s*\?\?\s*undefined\s*\)/);
  });

  test("쪽 하나 찾기가 도중에 막혀도(비용 상한·VPN 등) 그 쪽을 안내에 남긴다", () => {
    assert.match(findOnePage, /block\(\s*stop\.code\s*,\s*stop\.serverCode\s*,\s*"check"\s*,\s*"detect"\s*,\s*page\.orig\s*\)/);
  });

  test("[이 쪽 찾기]로 가입하러 갔다 돌아와 막혀도 그 쪽을 남긴다(F8a)", () => {
    assert.match(resumeIntent, /block\(\s*action\.code\s*,\s*undefined\s*,[^;]*,\s*intent\s*,\s*pageOrig\s*\)/);
  });

  test("[다시 시도]는 쪽 번호까지 넘기고, retryIntent 는 retryActionFor 가 정한 것만 한다", () => {
    const retryButton = between(app, 'current.back !== "result" && (', "BLOCKED_ACTIONS.retry");
    assert.match(retryButton, /retryIntent\(\s*current\.intent\s*,\s*current\.page\s*\)/);
    assert.match(retryIntent, /retryActionFor\(\s*intent\s*,\s*page\s*,/);
    assert.match(retryIntent, /action\.kind\s*===\s*"page"[^;]*retryPage\(\s*action\.index\s*\)/);
    assert.match(retryIntent, /startAi\(\)/);
    assert.match(retryIntent, /startConvert\(\)/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// 12-26 F3·F6 — 첫 변환 안내의 시점(결과 화면이 열릴 때)과 크레딧 0 자동 이동(요금제)의 배선.
// 규칙 자체(언제 옮기나·언제 띄우나)는 charge-route.test.ts · app-promo.test.ts 가 잠그고, 여기서는 화면이 그 규칙을 실제로 부르는 자리를 잠근다.

/** 주석을 뺀 코드만 — 주석에 쓴 설명 글자가 '이 코드가 있다·없다' 단언을 속이지 않게 */
const codeOnly = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const openedByHistoryFn = between(app, "function openedByHistory()", "/** 계측(§7-1)");
const chargeTargetFn = between(app, "const chargeTarget = (", "/** 요금제로 옮긴다");
const leaveForChargeFn = between(app, "const leaveForCharge = (", "const goCharge = (");
const goChargeFn = between(app, "const goCharge = (", "/** 이 화면이 받을 결과");
const chargeAfterRefreshFn = between(app, "const chargeAfterRefresh = async (", "/** 세션 기록을 고쳐 둔다");
const blockFn = between(app, "const block = (", "/** 새 문서로 갈아 끼운다.");
const startFailedFn = between(app, "function startFailed(", "function cancelConvert()");
const leaveResultFn = between(app, "async function leaveResult(", "function pickAgain()");
const nextDocumentFn = between(app, "function nextDocument()", "// -------------------------------------------------------------- 지난 변환 결과");
const attachOwnerFn = between(app, "async function attachResumeOwner(", "async function continueSaved(");
const promoEffect = between(app, "const resultOpen =", "// 로그아웃·계정 바뀜 알아채기");
const bootThen = between(app, "// F6(b):", "// 단계가 바뀔 때 할 일");

describe("12-26 F6 — 크레딧 0 이면 요금제로: chargeTarget 은 charge-route 규칙에 지금 화면의 사실을 넣어 따른다", () => {
  test("chargeTarget → chargeRedirect: 계정 상태는 넘겨 준 최신 me(없으면 guard.me()), 확인된 계정(trusted)이 있어야 하고, 변환이 도는 단계(준비·시작·변환)와 다른 탭 변환 중이면 옮기지 않는다", () => {
    assert.match(chargeTargetFn, /chargeRedirect\(\s*\{/);
    assert.match(chargeTargetFn, /state:\s*context\.state\s*\?\?\s*guard\.me\(\)/);
    assert.match(chargeTargetFn, /trusted:\s*trustedAccount\(\)\s*!==\s*null/);
    assert.match(chargeTargetFn, /running:\s*step\s*===\s*"preparing"\s*\|\|\s*step\s*===\s*"starting"\s*\|\|\s*step\s*===\s*"converting"\s*\|\|\s*context\.runningElsewhere\s*===\s*true/);
    assert.match(chargeTargetFn, /hasResult:\s*context\.hasResult\s*\?\?\s*false/);
    assert.match(chargeTargetFn, /busy:\s*context\.busy\s*\?\?\s*false/);
    assert.match(chargeTargetFn, /code:\s*context\.code/);
  });

  test("(3) 부팅(open)에는 뒤로·앞으로 가기로 열렸는지(traversal)를 넘기고, 그 판단은 저장소 없이 탐색 기록 정보(back_forward)만 본다", () => {
    assert.match(chargeTargetFn, /traversal:\s*from\s*===\s*"open"\s*&&\s*openedByHistory\(\)/);
    const code = codeOnly(openedByHistoryFn);
    assert.match(code, /performance\.getEntriesByType\("navigation"\)\[0\]/);
    assert.match(code, /entry\?\.type\s*===\s*"back_forward"/);
    assert.match(code, /catch\s*\{\s*return false;\s*\}/, "알 수 없으면 false(지금까지처럼 움직임)");
    assert.doesNotMatch(code, /localStorage|sessionStorage|document\.cookie|indexedDB/i);
  });

  test("(3) goCharge: 이동 직전에 web_charge_redirect 를 보내고(beacon), 사용자가 누른 새 시험지(new_doc)만 assign — 부팅(open)·막힘(blocked)은 replace(뒤로 가기가 되돌아와 다시 튕기지 않게)", () => {
    const track = leaveForChargeFn.indexOf('trackEvent("web_charge_redirect", { from, transport_type: "beacon" })');
    const assign = leaveForChargeFn.indexOf("window.location.assign(href)");
    const replace = leaveForChargeFn.indexOf("window.location.replace(href)");
    assert.ok(track >= 0 && assign > track && replace > assign, "이벤트가 이동보다 먼저");
    assert.match(leaveForChargeFn, /if\s*\(\s*from\s*===\s*"new_doc"\s*\)\s*window\.location\.assign\(href\);\s*else\s*window\.location\.replace\(href\);/);
    assert.match(goChargeFn, /const href = chargeTarget\(from, context\);\s*if\s*\(\s*!href\s*\)\s*return false;\s*leaveForCharge\(from, href\);\s*return true;/);
    // 받은 값(쿼리·주소)을 이어 붙이지 않는다 — href 는 chargeRedirect 가 준 것뿐
    assert.doesNotMatch(codeOnly(leaveForChargeFn + goChargeFn + chargeTargetFn), /location\.(search|href)\b|searchParams|URLSearchParams/);
  });

  test("(2b) block(): 서버 응답이 이유인 크레딧 없음·웹 무료 소진은 낡은 me 로 정하지 않는다 — 안내를 세운 뒤 최신 /me(onlyOk)를 받아 정하고, 곧바로 goCharge 하지 않는다", () => {
    const track = blockFn.indexOf('trackEvent("web_convert_blocked"');
    const serverBranch = blockFn.indexOf("if (serverReportedOutOfCredits(code, serverCode))");
    const refresh = blockFn.indexOf('void chargeAfterRefresh(code, { onlyOk: true });', serverBranch);
    const immediate = blockFn.indexOf('goCharge("blocked"');
    assert.ok(track >= 0 && serverBranch > track && refresh > serverBranch && immediate > refresh, "순서: 계측 → 서버 응답 갈래(최신 me 뒤 이동) → 화면이 아는 me 로 정한 막힘");
    const branch = blockFn.slice(serverBranch, immediate);
    assert.match(branch, /setNotice\(\{ kind: "blocked", code, back, intent, page \}\);\s*void chargeAfterRefresh\(code, \{ onlyOk: true \}\);\s*return;/);
    assert.doesNotMatch(codeOnly(branch), /goCharge\(/, "서버 갈래에서는 낡은 me 로 곧바로 옮기지 않는다");
    // 예전 갈래(web_free_exhausted 일 때만 refresh)는 없다 — 이제 두 코드 모두 chargeAfterRefresh 가 새로 받는다
    assert.doesNotMatch(codeOnly(blockFn), /guard\.refresh\(/);
  });

  test("(c) block(): 화면이 아는 me 로 정한 막힘(서버 응답이 이유 아님)은 안내(setNotice)를 세우기 전에 goCharge('blocked') — 옮기면 안내를 세우지 않고, 결과가 있으면 규칙이 막는다", () => {
    const immediate = blockFn.indexOf('goCharge("blocked"');
    const notice = blockFn.indexOf('setNotice({ kind: "blocked", code, back, intent, page });', immediate);
    assert.ok(immediate > 0 && notice > immediate, "순서: 이동 시도 → 안내");
    assert.match(blockFn, /if\s*\(\s*goCharge\(\s*"blocked"\s*,\s*\{\s*code\s*,\s*hasResult:\s*holdsResult\(\)\s*\}\s*\)\s*\)\s*return;/);
    assert.match(app, /const holdsResult = \(\) => !!flowRef\.current\?\.getState\(\)\.items\.some\(\(i\) => i\.state === "ok"\);/);
  });

  test("(2b) chargeAfterRefresh: 최신 /me 를 받아(그 사이 계정·로그아웃이 바뀌었으면 포기) 그 값으로 goCharge('blocked') — 받지 못하면 옮기지 않는다(규칙이 모르는 me 에서 막는다)", () => {
    const code = codeOnly(chargeAfterRefreshFn);
    assert.match(code, /const epoch = guard\.epoch\(\);\s*const state = await guard\.refresh\(\{ onlyOk: options\.onlyOk \}\);\s*if \(epoch !== guard\.epoch\(\)\) return false;\s*return goCharge\("blocked", \{ code, state, hasResult: holdsResult\(\) \}\);/);
  });

  test("(2b) startFailed: 크레딧 부족(insufficient)은 계측 뒤 최신 /me 로 정한다 — 예전의 단순 새로고침(refreshMe)이 아니다. 시작 거절(block)·무료 소진(free_limit)은 block() 의 서버 갈래를 탄다", () => {
    const insufficient = between(startFailedFn, 'error.kind === "insufficient"', 'error.kind === "auth"');
    assert.match(insufficient, /trackEvent\("web_convert_blocked", \{ code: "insufficient" \}\);/);
    assert.match(insufficient, /void chargeAfterRefresh\("no_credits", \{ onlyOk: false \}\);/);
    assert.doesNotMatch(codeOnly(insufficient), /refreshMe\(\)/);
    assert.match(startFailedFn, /block\(error\.code, error\.serverCode, /, "서버 코드(serverCode)를 block 에 넘긴다 — 그래야 서버 갈래를 탄다");
    assert.match(startFailedFn, /if \(error\.remaining <= 0\) block\("web_free_exhausted", "web_free_limit"\);/);
  });

  test("(2a) leaveResult: 서버가 확인한 최신 me(state.status ok)로 chargeFrom 이동을 정한다 — 확인 실패·로그아웃 안내 뒤, 막힘 판정(blockFromMe) 앞에서", () => {
    assert.match(leaveResultFn, /options: \{ chargeFrom\?: ChargeRedirectFrom \} = \{\}/);
    const failed = leaveResultFn.indexOf('if (state.status !== "ok") {');
    const go = leaveResultFn.indexOf("if (options.chargeFrom && goCharge(options.chargeFrom, { state })) return;");
    const block = leaveResultFn.indexOf("const code = blockFromMe(state.me);");
    assert.ok(failed > 0 && go > failed && block > go, "자리: 확인 실패 처리 → chargeFrom 이동 → blockFromMe");
  });

  test("(2a) nextDocument(): 정산이 확정한 '남은 크레딧 0'(confirmedRemaining)일 때만 서버 확인 없이 곧바로 옮기고, 그 밖(ok 0·정산 없음·지난 결과)은 leaveResult 가 받은 최신 me 로 정한다", () => {
    assert.match(nextDocumentFn, /const current = flowRef\.current;\s*if \(current && confirmedRemaining\(current\.getState\(\)\) === 0 && goCharge\("new_doc"\)\) return;/);
    assert.match(nextDocumentFn, /\{ chargeFrom: "new_doc" \},?\s*\);\s*\}\s*$/);
    // 곧바로 옮기는 갈래는 confirmedRemaining 뒤에만 있다 — 맨 처음의 무조건 goCharge('new_doc')가 아니다
    assert.equal((codeOnly(nextDocumentFn).match(/goCharge\("new_doc"\)/g) ?? []).length, 1);
    assert.ok(nextDocumentFn.indexOf("confirmedRemaining(") < nextDocumentFn.indexOf('goCharge("new_doc")'));
    assert.ok(nextDocumentFn.indexOf('goCharge("new_doc")') < nextDocumentFn.indexOf("leaveResult("));
  });

  test("(b)(5) 부팅: 막힘(blocked) 처리 뒤·지난 결과 카드(setPast) 전에 옮길지 정하고, 옮기기로 했으면 이동 전에 주인을 적은 뒤 다시 확인해 옮긴다 — 지난 결과·올리는 중·다른 탭 변환·계정 바뀜을 규칙에 넘긴다", () => {
    const blockedBranch = app.indexOf('if (plan.kind === "blocked")');
    const decide = app.indexOf('if (chargeTarget("open", openContext()))');
    const setPastAfter = app.indexOf("if (!flowRef.current) setPast(plan.past);", decide);
    assert.ok(blockedBranch > 0 && decide > blockedBranch && setPastAfter > decide, "자리: blocked 분기 → 옮길지 결정 → setPast");
    assert.match(bootThen, /outOfCredits\(guard\.me\(\)\)\s*\?\s*await\s+jobRunningElsewhere\(\)/);
    assert.match(bootThen, /plan\.past\s*===\s*null\s*&&/);
    assert.match(bootThen, /if\s*\(\s*epoch\s*!==\s*guard\.epoch\(\)\s*\)\s*return;\s*\n\s*const openContext = \(\) => \(\{ hasResult: plan\.past !== null, busy: interrupted\(\) \|\| !!flowRef\.current, runningElsewhere: otherTabRunning \}\);/);
    // 결정 → 주인 적기 → (계정이 안 바뀌었으면) 다시 결정해 옮김. 적는 동안 사용자가 파일을 올렸으면 openContext() 가 새 값으로 막는다
    assert.match(
      bootThen,
      /if \(chargeTarget\("open", openContext\(\)\)\) \{[\s\S]*?await attachResumeOwner\(plan\.resume\);\s*if \(epoch !== guard\.epoch\(\)\) return;\s*if \(goCharge\("open", openContext\(\)\)\) return;\s*\}/,
    );
    assert.doesNotMatch(codeOnly(bootThen).slice(0, codeOnly(bootThen).indexOf("chargeTarget(")), /goCharge\(/, "결정 전에 곧바로 옮기는 호출이 없다");
  });

  test("(5) attachResumeOwner: 묻지 않고 이어 가는 경우(mode continue)에만, 확인된 계정을 주인 없는 시험지에 적는다(ownerToAttach) — 카드를 눌러야 하는 card 는 적지 않는다", () => {
    const code = codeOnly(attachOwnerFn);
    assert.match(code, /if \(resume\?\.mode !== "continue"\) return;/);
    assert.match(code, /const owner = ownerToAttach\(resume\.session\.accountId, trustedAccount\(\)\);\s*if \(owner\) await updateSession\(\{ \.\.\.resume\.session, accountId: owner \}\);/);
    // 보관 기간 설명이 사실과 맞다: 주인 있음 7일·없음 1시간(24시간은 변환 결과의 보관)
    assert.match(bootThen, /SESSION_TTL_MS\), 로그인 전에 올려 주인이 없으면 1시간\(ANON_SESSION_TTL_MS\)/);
    assert.doesNotMatch(bootThen, /24시간 브라우저에 남아/, "시험지 보관을 24시간이라고 쓰지 않는다");
  });

  test("(2c) 결과 화면의 [충전하고 계속 변환하기]: ConvertStage 에 resultChargeHref(me, confirmedRemaining(flowState))를 넘긴다 — 정산을 못 받은 화면의 낡은 선차감 값(remainingCredits)을 믿지 않는다", () => {
    const stage = between(app, "<ConvertStage", "/>");
    assert.match(stage, /chargeHref=\{resultChargeHref\(me,\s*confirmedRemaining\(flowState\)\)\}/);
    assert.doesNotMatch(stage, /resultChargeHref\(me,\s*flowState\.remainingCredits\)/);
    assert.doesNotMatch(app, /(?<![A-Za-z])chargeHref\(/, "ConvertApp 은 chargeHref 함수를 직접 쓰지 않는다 — 자동 이동은 goCharge→chargeRedirect, 결과 버튼은 resultChargeHref 로만");
  });

  test("요금제로 보낼 때 localStorage·sessionStorage·쿠키를 쓰지 않는다(공용 PC 원칙)", () => {
    for (const chunk of [chargeTargetFn, leaveForChargeFn, goChargeFn, chargeAfterRefreshFn, blockFn, leaveResultFn, nextDocumentFn, bootThen, attachOwnerFn]) {
      assert.doesNotMatch(codeOnly(chunk), /localStorage|sessionStorage|document\.cookie|indexedDB/i);
    }
  });
});

describe("12-26 F3 — PC 프로그램 안내는 결과 화면이 처음 열릴 때 한 번(받기 직후가 아니다)", () => {
  test("효과: isResultOpen 이 참일 때만 PROMO_DELAY_MS 뒤에 consumeResultPromo 로 한 번 소비하고 'done' 으로 띄운다 — 닫히면 타이머를 거둔다", () => {
    assert.match(promoEffect, /isResultOpen\(\s*\{[\s\S]*?step:\s*flowState\.step[\s\S]*?okCount:\s*summarize\(flowState\.items,\s*flowState\.stop,\s*flowState\.settlement\)\.ok[\s\S]*?noticeOpen:\s*!!notice[\s\S]*?leaving[\s\S]*?\}\s*\)/);
    assert.match(promoEffect, /if\s*\(\s*!resultOpen\s*\)\s*return;/);
    assert.match(promoEffect, /window\.setTimeout\(\s*\(\)\s*=>\s*\{\s*if\s*\(\s*consumeResultPromo\(\s*gateRef\.current\s*\)\s*\)\s*setAppPromo\(\s*"done"\s*\)/);
    assert.match(promoEffect, /\}\s*,\s*PROMO_DELAY_MS\s*\)/);
    assert.match(promoEffect, /return\s*\(\)\s*=>\s*window\.clearTimeout\(\s*timer\s*\)/);
    assert.match(promoEffect, /\[\s*resultOpen\s*,\s*flow\s*\]/);
  });

  test("받기(onDownloaded)는 더 이상 안내를 띄우지 않는다 — consumeDownloadPromo 는 어디에도 없다", () => {
    const stage = between(app, "<ConvertStage", "onOpenAppPromo=");
    assert.match(stage, /onDownloaded=\{noop\b/);
    assert.equal(app.includes("consumeDownloadPromo"), false);
    assert.match(app, /const noop = \(\) => \{\};/);
  });

  test("바닥 링크로 직접 여는 길은 그대로 — 열면서 표시를 남겨 결과가 열릴 때 또 뜨지 않게 한다", () => {
    const link = between(app, "onOpenAppPromo={", "onChooseBox=");
    assert.match(link, /markPromoOpened\(\s*gateRef\.current\s*\)/);
    assert.match(link, /setAppPromo\(\s*"link"\s*\)/);
  });

  test("AppPromoDialog 의 trigger 값은 done·link 둘뿐 — download 는 없다", () => {
    const dialog = read("../../components/convert/AppPromoDialog.tsx");
    assert.match(dialog, /export type AppPromoTrigger = "done" \| "link";/);
    assert.match(app, /useState<AppPromoTrigger \| null>/);
    assert.doesNotMatch(dialog.replace(/\/\/.*$/gm, ""), /"download"/);
  });

  test("변환이 끝나 받을 결과가 생기면 이 변환을 '첫 변환 처리됨'으로 적는다(promoRef.converted) — 소비 규칙(once)의 바탕", () => {
    assert.match(app, /if\s*\(\s*!state\.fromPast\s*&&\s*state\.items\.some\(\(i\)\s*=>\s*i\.state\s*===\s*"ok"\)\s*\)\s*\{\s*promoRef\.current\.converted\(\)/);
  });
});

// 2026-12-27 홈 첫 화면 올리기(docs/HOME_UPLOAD_SPEC_2026-12-27.md §4) — 파일 하나가 '사용자의 변환 결과'를 지우거나 AI 를 부르지 않게 하는 배선.
// 판단 규칙(decideHandoff 등)은 boot-plan.test.ts 가 잠그고, 여기서는 화면이 그 규칙을 실제로 따르는지 코드 모양으로 확인한다.
describe("§4-4 부팅 중에 직접 올린 파일 — 부팅 판단이 끝나기를 기다리고, 읽기·저장 전에 꺼짐·도는 변환·계정 바뀜을 본다(85313d5 에서는 실패)", () => {
  // 함수 구간은 시험 안에서 찾는다 — 옛 코드(85313d5)를 읽혀도 이 시험들이 돌고 '실패'로 보이게(새 표지에 기대지 않는다)
  const region = (name: string): string => {
    const from = app.indexOf(`async function ${name}(`);
    assert.ok(from >= 0, `함수 없음: ${name}`);
    const next = app.slice(from + 1).search(/\n  (async )?function /);
    return next < 0 ? app.slice(from) : app.slice(from, from + 1 + next);
  };

  test("handleFiles: 서버 확인(bootRef)이 아니라 부팅 판단(bootDoneRef)을 기다린다", () => {
    const code = codeOnly(region("handleFiles"));
    assert.match(code, /await bootDoneRef\.current;/);
    assert.doesNotMatch(code, /await bootRef\.current/, "서버 확인만 기다리면 꺼짐 안내가 놓이기 전에 읽는 중이 끼어든다");
  });

  test("handleFiles: 읽기(openFiles → loadDocument)보다 먼저 ① epoch ② 부팅 결과 꺼짐 ③ 지금의 flowRef 를 본다 — 하나라도 맞으면 멈춘다", () => {
    const code = codeOnly(region("handleFiles"));
    const wait = code.indexOf("await bootDoneRef.current;");
    const epochCheck = code.indexOf("if (epoch !== guard.epoch()) return;", wait);
    const disabled = code.indexOf("if (bootDisabledRef.current) return;", wait);
    const running = code.indexOf("if (flowRef.current) return;", wait);
    const open = code.indexOf("openFiles(files, method, epoch, null, seen)", wait);
    assert.ok(wait >= 0 && epochCheck > wait && disabled > epochCheck && running > disabled && open > running, "순서: 기다림 → epoch → 꺼짐 → 도는 변환 → 열기");
    // 꺼짐은 guard.me() 가 아니라 부팅 결과(bootDisabledRef)로 본다 — 부팅 중 로그아웃이 지나가면 me() 는 enabled: true 로 덮인다
    assert.doesNotMatch(code.slice(wait, open), /guard\.me\(\)/);
    // 변환은 옛 부팅 결과가 아니라 '지금의' flowRef
    assert.doesNotMatch(code.slice(wait, open), /\bkept\b/);
    // 읽는 중은 어느 길로 끝나든 거둔다
    assert.match(code, /finally\s*\{\s*setLoadProgress\(null\);\s*busyEnd\(\);\s*\}/);
  });

  test("openFiles 가 loadDocument·createSession 을 부르는 유일한 자리 — handleFiles 가 그 앞의 확인을 건너뛰고 읽는 길이 없다", () => {
    assert.equal((codeOnly(app).match(/\bloadDocument\(/g) ?? []).length, 2, "loadDocument 호출: openFiles 와 continueSaved(보관본 이어 하기) 둘뿐");
    assert.equal((codeOnly(app).match(/\bcreateSession\(/g) ?? []).length, 1);
    assert.match(region("openFiles"), /loadDocument\(files/);
    assert.match(region("openFiles"), /createSession\(/);
    assert.doesNotMatch(codeOnly(region("handleFiles")), /loadDocument\(|createSession\(/);
    // 꺼짐은 읽기 전에 막으므로 읽은 뒤의 꺼짐 확인(refreshMe)은 직접 올린 파일에서만 남는다 — 부팅이 연 홈 파일은 다시 묻지 않는다
    assert.match(codeOnly(region("handleFiles")), /const state = await refreshMe\(\);[\s\S]*?block\("disabled"\)/);
  });

  test("직접 올린 파일이 지난 결과 지우기와 겹치지 않는다 — 새 저장(createSession) 앞에서 pastDeletionRef 를 기다린다", () => {
    const code = codeOnly(region("openFiles"));
    assert.ok(code.indexOf("await pastDeletionRef.current;") > 0 && code.indexOf("await pastDeletionRef.current;") < code.indexOf("createSession("));
    assert.match(app, /function discardPast\(\) \{[\s\S]*?pastDeletionRef\.current = deleting;/);
  });
});

const handleFilesFn = between(app, "async function handleFiles(", "async function openFiles(");
const startPendingNewFn = between(app, "async function startPendingNew()", "async function addPhotos(");
const bootEffect = between(app, "const handed = takeHandoff();", "// 단계가 바뀔 때 할 일");

describe("§4-1·§4-2·§4-3 홈에서 온 파일 — 부팅 배선", () => {
  test("맡긴 것은 첫 효과의 '처음 한 번만' 갈래 안에서 한 번 꺼내고, handleFiles 를 병렬로 부르지 않는다", () => {
    const code = codeOnly(bootEffect);
    assert.equal((code.match(/takeHandoff\(\)/g) ?? []).length, 1);
    assert.doesNotMatch(code, /handleFiles\(/, "부팅 판단이 끝나기 전에 읽고 저장하면 안 된다");
    assert.ok(codeOnly(app).indexOf("if (bootRef.current) return;") < codeOnly(app).indexOf("takeHandoff()"), "StrictMode 의 두 번째 실행은 꺼내지 않는다");
    assert.match(code, /if \(handed\?\.kind === "files"\) \{\s*handoffBusyRef\.current = true;\s*busyStart\(\);/);
  });

  test("'읽는 중'(busyEnd)과 부팅 대기(settleBoot)는 어느 길로 끝나든 finally 한 곳에서 푼다", () => {
    const code = codeOnly(bootEffect);
    assert.match(code, /\.finally\(\(\) => \{\s*settleBoot\(\);\s*if \(handoffBusyRef\.current\) \{\s*handoffBusyRef\.current = false;\s*busyEnd\(\);\s*\}\s*\}\);/);
  });

  test("끝난 내 결과는 파일함 보관이 끝나기를 기다렸다 닫고(saveAnswers → dispose → kept=null), 결정(planBoot) 전에 한다", () => {
    const code = codeOnly(app);
    const closer = between(code, "async function closeFinishedKept(", "const LOGGED_OUT");
    assert.ok(closer.indexOf("waitForBoxToSettle(") < closer.indexOf("saveAnswers()"));
    assert.ok(closer.indexOf("saveAnswers()") < closer.indexOf("target.flow.dispose()"));
    assert.ok(closer.indexOf("target.flow.dispose()") < closer.indexOf("kept = null;"));
    assert.match(closer, /if \(!settled \|\| kept !== target \|\| !stillValid\(\)\) return false;/, "10초가 지나도 보관 중이면 닫지 않는다");
    const boot = codeOnly(bootEffect);
    assert.ok(boot.indexOf("shouldCloseFinishedKept(") < boot.indexOf("await planBoot("));
    assert.ok(boot.indexOf("await closeFinishedKept(") < boot.indexOf("await planBoot("));
  });

  test("온 것이 있으면 요금제 이동(chargeTarget)과 이어서 하기 자동 실행(continueSaved)에 닿기 전에 모두 반환한다", () => {
    const boot = codeOnly(bootEffect);
    const handoffBranch = boot.indexOf('if (handoff.kind !== "none") {');
    const charge = boot.indexOf('chargeTarget("open", openContext())');
    const auto = boot.indexOf("await continueSaved(saved)");
    assert.ok(boot.indexOf('if (plan.kind === "blocked")') < handoffBranch && handoffBranch < charge && charge < auto);
    const branch = boot.slice(handoffBranch, charge);
    // 세 갈래(바로 열기·기다리기·만료)가 모두 return 으로 끝난다
    assert.equal((branch.match(/\n\s*return;/g) ?? []).length, 3);
    assert.doesNotMatch(branch, /goCharge\(|chargeTarget\(|continueSaved\(/);
    // 메모리의 변환을 다시 보여 주면 온 파일을 쓰지 않고 진행·결과 화면 위에 한 줄만 — 화면에만 있는 결과라 안 닫았으면 그 문구, 그 밖은 '작업이 끝난 뒤에'
    assert.match(boot, /if \(plan\.kind === "attach-kept"\) \{[\s\S]*?setHandoffNote\(screenOnly \? "screen_only" : "busy"\);\s*return;\s*\}/);
    // 꺼짐이면 닫힘 안내만 — 온 파일은 쓰지 않는다
    assert.match(boot, /if \(plan\.kind === "blocked"\) \{\s*block\(plan\.code\);\s*if \(!flowRef\.current\) setPast\(plan\.past\);\s*return;\s*\}/);
  });

  test("[새 시험지 열기]는 먼저 서버 확인으로 꺼짐을 보고(꺼졌으면 열지 않는다), 누르는 순간 기다리던 파일을 비운다", () => {
    const code = codeOnly(startPendingNewFn);
    assert.ok(code.indexOf("setPendingNew(null);") < code.indexOf("await refreshMe()"));
    assert.ok(code.indexOf("await refreshMe()") < code.indexOf('decision.code === "disabled"'));
    assert.ok(code.indexOf('decision.code === "disabled"') < code.indexOf("await openFiles("));
    assert.match(code, /block\("disabled"\);\s*return;/);
  });

  test("기다리던 파일은 지난 결과 열기·다른 파일 올리기·로그아웃(계정 바뀜)·[취소]에서 비운다", () => {
    const clears = (chunk: string) => /setPendingNew\(null\)/.test(codeOnly(chunk));
    assert.ok(clears(between(app, "async function openPast(", "function discardPast()")), "지난 결과 열기");
    assert.ok(clears(handleFilesFn), "다른 파일 올리기");
    assert.ok(clears(between(app, "const forgetEverything = () => {", "// 서버가 확인한 계정이 앞사람과 다르면")), "로그아웃·계정 바뀜");
    assert.ok(clears(between(app, "function cancelPendingNew()", "// ----")), "[취소]");
    assert.match(between(app, "const forgetEverything = () => {", "dropFlow(true);"), /clearHandoff\(\);/, "메모리에 맡긴 파일도");
  });

  test("지난 결과 [지우기]는 카드 한 장을 지울 뿐 기다리던 파일(버튼)은 건드리지 않는다", () => {
    assert.doesNotMatch(codeOnly(between(app, "function discardPast()", "function cancelPendingNew()")), /setPendingNew/);
  });

  test("바로 열지 못하면(파일 오류·다른 탭에서 도는 중) 올리기 화면에 카드를 되놓고, 다른 탭이 그 사이 시작했으면 지난 결과를 다시 읽는다", () => {
    const boot = codeOnly(bootEffect);
    const open = between(boot, 'if (handoff.kind === "open" && incoming?.kind === "files") {', 'if (handoff.kind === "confirm"');
    assert.match(open, /const result = await openIncoming\(incoming\.files, incoming\.method, epoch\);/);
    assert.match(open, /\} else if \(result !== "opened" && epoch === guard\.epoch\(\) && !unmountedRef\.current\) \{\s*showCards\(\);/);
    assert.match(open, /if \(result === "busy"\) await loadPast\(trustedAccount\(\)\);/);
  });

  test("맡긴 지 2분이 지난 파일의 갈래는 만료 안내 뒤 지난 결과·이어서 하기 카드를 그대로 놓는다(showCards)", () => {
    assert.match(codeOnly(bootEffect), /setHandoffNote\("expired"\);\s*showCards\(\);\s*return;/);
  });

  test("지난 결과가 파일함에 온전히 없으면 기다리기만 한다 — 그 갈래에서는 열지 않는다", () => {
    const boot = codeOnly(bootEffect);
    const confirm = between(boot, 'if (handoff.kind === "confirm" && incoming?.kind === "files") {', 'setHandoffNote("expired");');
    assert.match(confirm, /setPast\(plan\.past\);/);
    assert.match(confirm, /setPendingNew\(\{ files: incoming\.files, method: incoming\.method, name: incomingName\(incoming\.files\), pastId: plan\.past\?\.id \?\? null \}\);\s*return;/);
    assert.doesNotMatch(confirm, /openIncoming\(|openFiles\(|createSession\(/);
  });

  test("화면은 스스로 정하지 않고 decideHandoff 의 결정을 따른다", () => {
    const boot = codeOnly(bootEffect);
    assert.match(boot, /const handoff = decideHandoff\(plan, incoming\?\.kind \?\? null\);/);
    assert.equal((boot.match(/\bhandoff = /g) ?? []).length, 1);
    assert.match(boot, /if \(handoff\.kind !== "none"\) \{/);
    assert.match(boot, /if \(handoff\.kind === "open" && incoming\?\.kind === "files"\) \{/);
    assert.match(boot, /if \(handoff\.kind === "confirm" && incoming\?\.kind === "files"\) \{/);
  });

  test("올리기 화면에는 [이어서 하기] 카드를 기다리는 동안 보이지 않게 하고, 안내·카드는 올리기 화면 안에 둔다(토스트는 올리기·진행 화면에 그리지 않는다)", () => {
    const upload = between(app, "<UploadDrop", "past={pastCard}");
    assert.match(upload, /resumeClear === resume && resume && !pendingNew && \(/);
    assert.match(upload, /expiredNote=\{handoffNote === "expired"\}/);
    assert.match(upload, /waitNote=\{handoffNote === "busy"\}/);
    assert.match(upload, /<PendingNewCard/);
    assert.match(upload, /showNotice=\{!!past\}/);
    // 도는 변환 안내는 진행 화면(ConvertStage) 위 — 토스트가 아니라 화면 안의 한 줄
    assert.match(between(app, 'handoffNote === "busy" && (', "<ConvertStage"), /HANDOFF\.busy/);
    assert.match(between(app, 'handoffNote === "screen_only" && (', "<ConvertStage"), /HANDOFF\.screenOnly/);
    const drop = read("../../components/convert/UploadDrop.tsx");
    assert.match(drop, /\{waitNote && \(\s*<p role="status"[^>]*>\s*<AlertIcon[^>]*\/>\s*\{HANDOFF\.busy\}/, "올리기 화면에 실제로 보인다");
  });
});

// 2026-12-27 검수 1회차 — 저장 직전 확인(§4-2b)과 떠난 화면(§4-5 E16). 판단 규칙은 boot-plan.test.ts 가 잠그고 여기서는 화면이 부르는 자리를 잠근다.
describe("§4-2b 새 시험지 저장 직전 — 지워질 것을 다시 읽고, 확인하는 사이 떠났거나 로그아웃이면 아무것도 하지 않는다", () => {
  const openFilesFn = () => codeOnly(between(app, "async function openFiles(", "async function openIncoming("));

  test("홈에서 온 파일과 직접 올리기가 같은 함수(checkBeforeReplace)를 거친다 — 저장(createSession) 앞, 지난 결과 지우기를 기다린 뒤", () => {
    const code = openFilesFn();
    assert.match(code, /const check = await checkBeforeReplace\(\s*\{ from: home \? "home" : "direct", account: accountId, agreedPastId: home\?\.agreedPastId, seenPastId: seen, shown: shownResults\.ids \},\s*\{ peekLatestJob, isJobRunningElsewhere \},\s*\);/);
    const wait = code.indexOf("await pastDeletionRef.current;");
    const check = code.indexOf("await checkBeforeReplace(");
    const create = code.indexOf("await createSession(");
    assert.ok(wait > 0 && check > wait && create > check, "순서: 지우기 기다림 → 확인 → 저장");
    assert.match(codeOnly(app), /openFiles\(files, method, epoch, \{ agreedPastId: null \}\)/, "홈에서 온 파일(부팅)");
    assert.match(codeOnly(app), /openFiles\(pending\.files, pending\.method, epoch, \{ agreedPastId: pending\.pastId \}\)/, "[새 시험지 열기]");
    assert.match(codeOnly(app), /const result = await openFiles\(files, method, epoch, null, seen\);/, "직접 올리기");
  });

  test("확인 뒤 저장 전에: 떠남·로그아웃이면 버리고, busy 면 안내만, confirm 이면 §4-3 화면, 못 읽었으면(memory-only) 비우지 않는다", () => {
    const code = openFilesFn();
    const after = between(code, "await checkBeforeReplace(", "await createSession(");
    assert.match(after, /if \(epoch !== guard\.epoch\(\) \|\| unmountedRef\.current\) \{\s*next\.dispose\(\);\s*return "dropped";\s*\}\s*if \(check\.kind === "busy"\) \{\s*next\.dispose\(\);\s*setHandoffNote\("busy"\);\s*return "busy";\s*\}/);
    assert.match(after, /if \(check\.kind === "confirm"\) \{\s*next\.dispose\(\);\s*setPast\(check\.past\);\s*setPendingNew\(\{ files, method, name: incomingName\(files\), pastId: check\.past\.id \}\);\s*return "confirm";\s*\}/);
    assert.match(after, /const store = allowed && check\.kind === "save";/);
    assert.match(code, /const allowed = mayStoreUpload\(guard\.me\(\)\?\.status, accountId, browserAccount\);/);
  });

  test("저장이 도는 사이 떠났으면 시험지는 남기고, 그 사이 로그아웃 표시가 바뀌었을 때만 방금 쓴 것 하나를 지운다(다음 사람 것을 건드리지 않게)", () => {
    const code = openFilesFn();
    assert.match(code, /const stamp = readSignOutStamp\(\);\s*const session = await createSession\(/);
    const after = between(code, "await createSession(", "markUploadedHere(session.id);");
    assert.match(after, /if \(unmountedRef\.current\) \{\s*next\.dispose\(\);\s*if \(signedOutSince\(stamp, readSignOutStamp\(\)\)\) await deleteSession\(session\.id\);\s*return "dropped";\s*\}/);
    // 로그아웃·계정 바뀜(epoch)의 지금 규칙은 그대로 — 전부 지운다
    assert.match(after, /if \(epoch !== guard\.epoch\(\)\) \{\s*next\.dispose\(\);\s*await Promise\.all\(\[deleteAllSessions\(\), deleteJobs\(\)\]\);\s*return "dropped";\s*\}/);
  });
});

describe("§4-5 E16 떠난 화면은 닫기·저장·이동·주인 적기를 하지 않는다", () => {
  test("언마운트 정리가 떠남을 표시하고, 다시 걸리면(개발 모드 두 번 마운트) 푼다", () => {
    const code = codeOnly(app);
    assert.match(code, /useEffect\(\(\) => \{\s*unmountedRef\.current = false;\s*return \(\) => \{\s*unmountedRef\.current = true;\s*abortRef\.current\?\.abort\(\);\s*docRef\.current\?\.dispose\(\);/);
  });

  test("부팅: 서버 확인 뒤·끝난 결과를 닫은 뒤·요금제 판단 앞·이어서 하기 앞에서 멈춘다", () => {
    const boot = codeOnly(bootEffect);
    const view = boot.indexOf('trackEvent("web_convert_view"');
    const first = boot.indexOf("if (unmountedRef.current) return;", view);
    assert.ok(first > view && first < boot.indexOf("incomingRef.current = null;"), "서버를 확인하는 사이 떠났으면 온 것도 쓰지 않는다");
    assert.match(boot, /const closed = await closeFinishedKept\(\s*\(\) => epoch === guard\.epoch\(\) && !unmountedRef\.current,\s*\(\) => !guard\.storageUnverified\(\),\s*\);\s*if \(epoch !== guard\.epoch\(\) \|\| unmountedRef\.current\) return;/);
    assert.match(boot, /if \(unmountedRef\.current\) return;\s*if \(epoch !== guard\.epoch\(\)\) return;\s*const openContext/);
    assert.match(boot, /if \(goCharge\("open", openContext\(\)\)\) return;\s*\}\s*if \(unmountedRef\.current\) return;\s*if \(!flowRef\.current\) setPast\(plan\.past\);/);
  });

  test("요금제 이동은 어느 길에서든 떠난 화면에서 일어나지 않는다(chargeTarget 첫 줄)", () => {
    assert.match(codeOnly(chargeTargetFn), /const chargeTarget = \(from: ChargeRedirectFrom, context: ChargeContext = \{\}\): string \| null => \{\s*if \(unmountedRef\.current\) return null;/);
  });
});

describe("§4-2b 끝난 결과 닫기 · 맡긴 계정 · 파일 이름 · 부팅 실패", () => {
  test("닫기 전에 정답을 적고 다시 읽어, 잃는 것이 없을 때만 닫는다(keptResultIsSafe)", () => {
    const closer = between(codeOnly(app), "async function closeFinishedKept(", "const LOGGED_OUT");
    assert.match(closer, /const stored = storageTrusted\(\) \? await peekLatestJob\(\) : null;\s*if \(kept !== target \|\| !stillValid\(\)\) return false;\s*if \(!keptResultIsSafe\(target\.flow\.getState\(\), target\.owner, stored\?\.ok \? stored\.job : null\)\) return false;\s*target\.flow\.dispose\(\);/);
    assert.ok(closer.indexOf("saveAnswers()") < closer.indexOf("peekLatestJob()"));
    // 12-28: 휴대폰의 파일 갈아 끼우기(syncing)도 '도는 중'이라 boxWorkState 로 본다
    assert.match(codeOnly(bootEffect), /screenOnly = !closed && !!kept && !isBoxBusy\(boxWorkState\(kept\.flow\.getState\(\)\)\);/);
  });

  test("맡길 때의 계정과 확인한 계정이 다르면 파일 대신 만료 안내", () => {
    assert.match(codeOnly(bootEffect), /const incoming: Handoff \| null = taken\?\.kind === "files" && isForeignHandoff\(taken\.account, trustedAccount\(\)\) \? \{ kind: "expired" \} : taken;/);
  });

  test("N8: 기다리는 카드의 이름은 파일 이름 정리 규칙(exam-name.ts)을 거친다 — 방향 제어문자·제어문자·긴 이름, 비면 '시험지'", () => {
    assert.match(codeOnly(app), /const incomingName = \(files: File\[\]\) => \(files\.length === 1 \? defaultExamName\(files\[0\]\.name\) : UPLOAD\.photosName\(files\.length\)\);/);
    assert.equal(defaultExamName("‮fdp.exe\u0007중간.pdf"), "fdp.exe 중간");
    assert.ok(defaultExamName(`${"가".repeat(400)}.pdf`).length <= 100);
    assert.equal(defaultExamName("‮‏.pdf"), "시험지");
  });

  test("부팅이 예기치 못한 오류로 끝나도 '읽는 중'이 풀리고, 홈에서 온 파일을 못 열었으면 다시 골라 달라고 한다", () => {
    const boot = codeOnly(bootEffect);
    assert.match(boot, /\.catch\(\(err\) => \{\s*console\.warn\("\[web-convert\] 부팅 실패", err\);\s*if \(handed\?\.kind === "files" && !docRef\.current && !pendingNewRef\.current && !unmountedRef\.current\) setHandoffNote\("expired"\);\s*\}\)\s*\.finally\(/);
  });
});

describe("E17 [새 시험지 열기]가 열지 못하면 가려 둔 '이어서 하기' 카드가 되살아난다", () => {
  const startFn = () => codeOnly(between(app, "async function startPendingNew()", "async function addPhotos("));

  test("비우기(setPendingNew(null)) 전에 쥐어 두고, 오류·다른 탭에서 도는 중이면 되살린다 — 꺼짐·로그아웃이면 되살리지 않는다", () => {
    const code = startFn();
    const held = code.indexOf("const hidden = hiddenResumeRef.current;");
    assert.ok(held > 0 && held < code.indexOf("setPendingNew(null);"));
    assert.match(code, /if \(result === "busy"\) restoreResume\(hidden\);\s*else if \(result === "confirm"\) hiddenResumeRef\.current = hidden;/);
    assert.match(code, /catch \(err\) \{\s*setFileError\(problemCodeOf\(err\)\);\s*if \(epoch === guard\.epoch\(\)\) restoreResume\(hidden\);/);
    assert.equal((code.match(/restoreResume\(/g) ?? []).length, 2, "busy·오류 두 곳뿐 — 꺼짐(block)·로그아웃(epoch) 길에는 없다");
    assert.match(codeOnly(app), /const restoreResume = \(hidden: StoredSession \| null\) => \{\s*if \(!hidden\) return;\s*sessionRef\.current = hidden;\s*setResume\(hidden\);\s*\};/);
    assert.match(codeOnly(between(app, "function cancelPendingNew()", "// ----")), /const hidden = hiddenResumeRef\.current;\s*setPendingNew\(null\);\s*restoreResume\(hidden\);/);
  });

  test("기다리던 파일을 두고 직접 올렸다가 열지 못해도 되살린다", () => {
    const code = codeOnly(between(app, "async function handleFiles(", "async function openFiles("));
    assert.ok(code.indexOf("const hidden = hiddenResumeRef.current;") < code.indexOf("setPendingNew(null);"));
    assert.match(code, /if \(result === "busy"\) restoreResume\(hidden\);/);
    assert.match(code, /if \(epoch === guard\.epoch\(\)\) restoreResume\(hidden\);/);
    // 직접 올리기도 §4-3 화면으로 갈 수 있다(S1) — 거기서 [취소]하면 되살리게 계속 쥔다
    assert.match(code, /if \(result === "busy"\) restoreResume\(hidden\);\s*else if \(result === "confirm"\) hiddenResumeRef\.current = hidden;/);
  });
});

// 2026-12-27 S1·S4·T2: 판단 규칙은 boot-plan.test.ts, 여기서는 화면이 '보고 있던 결과'를 넘기고 남은 결과를 확인하는 자리를 잠근다.
describe("§4-2b S1 직접 올리기 — 파일을 고른 때 카드로 보이던 결과와 결과 화면을 보여 준 결과에만 묻지 않는다", () => {
  const code = codeOnly(app);
  const handle = () => codeOnly(between(app, "async function handleFiles(", "async function openFiles("));

  test("handleFiles 는 읽기·기다림보다 먼저 '고른 때'의 카드를 쥔다 — 고르기 창을 거친 것은 창을 연 때", () => {
    const fn = handle();
    assert.match(fn, /const pickedAt = \(\(method === "pick" \|\| method === "camera"\) && pickerOpenedRef\.current\) \|\| performance\.now\(\);\s*pickerOpenedRef\.current = 0;\s*const seen = seenPastId\(shownCardRef\.current, pickedAt\);\s*busyStart\(\);/);
    assert.ok(fn.indexOf("seenPastId(") < fn.indexOf("await "), "읽는 사이에 생긴 카드는 본 것이 아니다");
    assert.match(
      code,
      /const onClick = \(e: Event\) => \{\s*if \(e\.target instanceof HTMLInputElement && e\.target\.type === "file"\) pickerOpenedRef\.current = performance\.now\(\);\s*\};\s*document\.addEventListener\("click", onClick, true\);/,
    );
  });

  test("'카드로 보인다'는 올리기 화면에 지난 결과가 있을 때 — 보이기 시작한 때를 적는다", () => {
    assert.match(code, /const onUploadScreen = !flow && !notice && \(phase === "upload" \|\| !doc\);\s*const cardOnScreen = onUploadScreen && past \? past\.id : null;\s*useEffect\(\(\) => \{\s*shownCardRef\.current = cardOnScreen \? \{ id: cardOnScreen, since: performance\.now\(\) \} : null;\s*\}, \[cardOnScreen\]\);/);
  });

  test("올리기 화면에 올 때와 이 탭으로 돌아올 때 지난 결과를 다시 읽는다 — 보여 주기만 하고, 기다리는 파일(§4-3)은 건드리지 않는다", () => {
    assert.match(
      code,
      /if \(!onUploadScreen \|\| loading\) return;\s*let stale = false;\s*const reread = \(\) => void rereadPast\(\(\) => stale\);\s*reread\(\);\s*const onVisible = \(\) => \{\s*if \(document\.visibilityState === "visible"\) reread\(\);\s*\};\s*document\.addEventListener\("visibilitychange", onVisible\);\s*return \(\) => \{\s*stale = true;\s*document\.removeEventListener\("visibilitychange", onVisible\);\s*\};\s*\}, \[onUploadScreen, loading\]\);/,
    );
    const reread = between(code, "async function rereadPast(", "async function openPast(");
    assert.match(reread, /await bootDoneRef\.current;\s*await pastDeletionRef\.current;\s*if \(cancelled\(\) \|\| pendingNewRef\.current\) return;/);
    assert.match(reread, /if \(guard\.storageUnverified\(\) && \(await peekLatestJob\(\)\)\.ok\) await refreshMe\(\);/, "가려내지 못했던 화면은 읽히면 다시 확인한 뒤");
    assert.match(reread, /guard\.storageUnverified\(\) \? null : await findPast\(trustedAccount\(\), \{ \.\.\.storedDeps, deleteJobs: async \(\) => \{\} \}\);/, "다시 읽기는 지우지 않는다");
    assert.match(reread, /if \(cancelled\(\) \|\| epoch !== guard\.epoch\(\) \|\| flowRef\.current \|\| docRef\.current \|\| pendingNewRef\.current\) return;\s*setPast\(job && job\.id !== droppedPastRef\.current \? job : null\);/);
    assert.match(between(code, "function discardPast()", "function cancelPendingNew()"), /droppedPastRef\.current = shown\.id;/, "[지우기]한 것은 되살리지 않는다");
    assert.match(code, /droppedPastRef\.current = job\.id;\s*void deleteJobsIfLatest\(job\.id\);/);
  });

  test("시험지를 열 때 다시 묻지 않을 결과(본 것·동의한 것)를 적는다 — 새로 올린 것도 [이어서 하기]도", () => {
    assert.match(between(code, "const adopt = (", "const indexOfOrig"), /knownPastRef\.current = new Set\(known\.filter\(\(id\): id is string => !!id\)\);/);
    assert.match(codeOnly(between(app, "async function openFiles(", "async function openIncoming(")), /adopt\(next, session, Date\.now\(\), \[seen, home\?\.agreedPastId\]\);/);
    assert.match(codeOnly(continueSaved), /adopt\(next, saved, openedAt, \[seen\]\);/);
  });
});

// 다른 탭에서 변환이 도는 동안(같은 시험지를 또 변환하면 크레딧이 두 번, 도는 탭의 기록이 비워진다). 판정 규칙은 boot-plan.test.ts 가 잠근다.
describe("다른 탭 변환 중 — 이어서 하기·변환 시작·지난 결과 삭제·떠난 화면의 배선", () => {
  const code = codeOnly(app);

  test("P1: [이어서 하기] 카드는 다른 탭 변환이 없다고 확인한 시험지만 — 놓을 때·올리기 뒤·이 탭으로 돌아올 때 확인한다", () => {
    assert.match(between(app, "<UploadDrop", "past={pastCard}"), /resumeClear === resume && resume && !pendingNew && \(/);
    assert.match(
      code,
      /if \(!resume\) return;\s*let stale = false;\s*const check = \(\) =>\s*void isOtherTabConverting\(replaceDeps\)\.then\(async \(converting\) => \{\s*const openable = !converting && \(await loadLatestSession\(\)\)\?\.id === resume\.id;\s*if \(!stale\) setResumeClear\(openable \? resume : null\);/,
      "도는 중이 아니고 그 시험지의 보관본이 아직 있을 때만 — 다른 탭이 끝내며 지운 시험지의 카드를 되살리지 않는다",
    );
    assert.match(code, /check\(\);\s*const onVisible = \(\) => \{\s*if \(document\.visibilityState === "visible"\) check\(\);\s*\};/, "놓자마자 한 번, 돌아올 때마다 다시");
    assert.match(code, /document\.addEventListener\("visibilitychange", onVisible\);\s*return \(\) => \{\s*stale = true;\s*document\.removeEventListener\("visibilitychange", onVisible\);\s*\};\s*\}, \[resume, handoffNote, loading\]\);/);
  });

  test("P1: 가입하고 돌아온 자동 이어 하기는 다른 탭 변환이 도는 동안 하지 않는다", () => {
    assert.match(code, /const converting = await isOtherTabConverting\(replaceDeps\);\s*if \(unmountedRef\.current \|\| epoch !== guard\.epoch\(\) \|\| interrupted\(\)\) return;\s*if \(converting\) \{\s*setResume\(saved\);\s*return;\s*\}\s*settleBoot\(\);\s*await continueSaved\(saved\);/);
  });

  test("Q2: 새 변환을 만드는 길(startFlow)은 하나 — 시작 전 확인을 지나고, 시작 API 는 guardStart 로 감싸 직전에 한 번 더 본다", () => {
    assert.equal((code.match(/\bstartFlow\(/g) ?? []).length, 1);
    assert.equal((code.match(/\bbeginConvert\(/g) ?? []).length, 2, "정의와 launchConvert 안의 한 곳");
    assert.match(code, /function launchConvert\(track: boolean, pressedAt: number\) \{\s*const current = docRef\.current;\s*if \(!current \|\| flowRef\.current\) return;\s*void startUnlessConvertingElsewhere\(\(\) => beginConvert\(current, track\), sayConvertingElsewhere, pressedAt\);\s*\}/);
    const begin = between(code, "function beginConvert(", "function serverBoxHint()");
    assert.match(begin, /const start = guardStart\(send, \{\s*blocked: \(\) => isStartBlocked\(replaceDeps\),\s*alive: \(\) => kept\?\.flow === started,\s*onBlocked: \(sent\) => \{\s*if \(started\) blockedStarts\.set\(started, sent \? "resend" : "first"\);/);
    assert.match(begin, /\{ \.\.\.deps, api: \{ \.\.\.deps\.api, start \} \},\s*\);\s*attachFlow\(started, owner, gate\);/);
  });

  test("T3: 계정을 몰라 화면만 닫을 때(부팅) 도는 변환의 '변환 중' 잠금은 끝날 때까지 쥔다 — forget 과 평소 끝남은 그대로", () => {
    const begin = between(code, "function beginConvert(", "function serverBoxHint()");
    assert.match(begin, /const base = browserFlowDeps\([^\n]*\);\s*const jobLock = keepableJobLock\(base\.lock\);\s*const deps = \{ \.\.\.base, lock: jobLock\.lock \};/);
    assert.match(begin, /attachFlow\(started, owner, gate\);\s*flowLocks\.set\(started, jobLock\);/);
    assert.match(codeOnly(bootEffect), /if \(plan\.kept === "forget"\) kept\.flow\.forget\(\);\s*else \{\s*flowLocks\.get\(kept\.flow\)\?\.keepUntil\(kept\.flow\.idle\(\)\);\s*kept\.flow\.dispose\(\);\s*\}\s*kept = null;/);
    assert.equal((code.match(/\bkeepUntil\(/g) ?? []).length, 1, "forget·평소 끝남 길에서는 부르지 않는다");
    // 흐름을 닫는 곳은 넷 — 부팅(위) 말고는 도는 변환에 닿지 않는다. 늘어나면 그곳도 도는 중일 수 있는지 봐야 한다
    assert.equal((code.match(/\b(?:flow|current)\.dispose\(\)/g) ?? []).length, 4);
    assert.match(code, /if \(current && \["preparing", "stopped"\]\.includes\(current\.getState\(\)\.step\)\) \{\s*current\.dispose\(\);/, "떠날 때: 시작 전·멈춤만");
    assert.match(code, /if \(current\.getState\(\)\.step === "preparing"\) dropFlow\(\);\s*else current\.cancel\(\);/, "[그만두기]: 도는 중이면 닫지 않는다");
    // 끝난 내 결과 닫기(closeFinishedKept): 끝난 것만(step 'done' 판정은 boot-plan.test.ts)
    assert.match(code, /shouldCloseFinishedKept\(\{ incoming: "files", kept, account: trustedAccount\(\), step: kept\.flow\.getState\(\)\.step \}\)\s*\) \{\s*const closed = await closeFinishedKept\(/);
  });

  test("Q2: 멈춘 화면의 [다시 시도](retryStart)도 같은 확인 뒤에만 다시 보낸다", () => {
    assert.match(code, /onRetryStart=\{retryStart\}/);
    assert.equal((code.match(/\.retryStart\b/g) ?? []).length, 1, "흐름의 retryStart 를 부르는 곳은 확인 뒤 한 곳");
    const retry = between(code, "function retryStart()", "function launchConvert(");
    assert.match(retry, /void startUnlessConvertingElsewhere\(\s*\(\) => \{\s*setHandoffNote\(\(note\) => \(note === "elsewhere" \? null : note\)\);\s*current\.retryStart\(\);\s*\},\s*\(\) => setHandoffNote\("elsewhere"\),\s*\);/);
  });

  test("Q2: 확인을 기다린 뒤 떠남·로그아웃·문서·박스·변환 화면·AI·읽는 중을 다시 보고, 두 번 눌러도 한 번만", () => {
    const gate = between(code, "async function startUnlessConvertingElsewhere(", "function sayConvertingElsewhere()");
    assert.match(gate, /if \(startCheckRef\.current\) return;\s*startCheckRef\.current = true;/);
    // 저장소를 읽는 두 번(도는 중·다른 창의 결과)을 모두 기다린 뒤에 다시 본다
    assert.match(gate, /const reading = readingOnce\(replaceDeps\);\s*const converting = await isStartBlocked\(reading\);\s*const unseen =[\s\S]*?: await findResultElsewhere\([\s\S]*?reading\);\s*const left =[\s\S]*?: await findResultLeft\([\s\S]*?reading\);\s*const moved =\s*unmountedRef\.current \|\|\s*epoch !== guard\.epoch\(\) \|\|\s*gen !== generation\.current \|\|\s*shownDoc !== docRef\.current \|\|\s*picked !== boxesRef\.current \|\|\s*current !== flowRef\.current \|\|\s*aiBusyRef\.current \|\|\s*loadingRef\.current \|\|\s*checkLock\.current !== null;\s*if \(moved\) return;\s*const ask = unseen \?\? left;\s*if \(converting\) blocked\(\);\s*else if \(ask !== null && !consentRef\.current\.press\(ask, pressedAt!\)\) askAgain\(unseen !== null \? HANDOFF\.resultElsewhere : HANDOFF\.resultLeft\);\s*else start\(\);/);
    assert.match(gate, /finally \{\s*startCheckRef\.current = false;\s*\}/);
  });

  test("Q3: 막으면 문제 확인 화면에 새 한 줄(파일 오류에 가리지 않게). 서버에 보낸 적이 있으면 흐름(요청 번호)을 버리지 않는다", () => {
    assert.match(code, /function sayConvertingElsewhere\(\) \{\s*setFileError\(null\);\s*setHint\(HANDOFF\.convertingElsewhere\);\s*\}/);
    const blocked = between(code, "function startBlocked(", "function retryStart()");
    assert.match(blocked, /if \(kind === "resend"\) \{\s*setHandoffNote\("elsewhere"\);\s*return;\s*\}\s*dropFlow\(\);\s*if \(docRef\.current\) \{\s*setPhase\("check"\);\s*sayConvertingElsewhere\(\);/);
    assert.match(code, /const blocked = blockedStarts\.get\(flow\);\s*if \(blocked\) \{\s*blockedStarts\.delete\(flow\);\s*startBlocked\(blocked\);\s*\} else startFailed\(state\.error\);/);
    assert.match(between(app, 'handoffNote === "elsewhere" && (', "<ConvertStage"), /HANDOFF\.convertingElsewhere/);
    assert.match(code, /function beginConvert\([\s\S]*?setHint\(null\);\s*setPast\(null\);/, "다시 눌러 시작되면 토스트를 거둔다");
  });

  test("P2: 지난 결과의 [지우기]와 '사진 없음'은 그 작업이 저장된 마지막 작업일 때만 지운다", () => {
    assert.match(code, /if \(!images\) \{\s*droppedPastRef\.current = job\.id;\s*void deleteJobsIfLatest\(job\.id\);\s*return;\s*\}/);
    const discard = between(code, "function discardPast()", "function cancelPendingNew()");
    assert.match(discard, /const deleting = deleteJobsIfLatest\(shown\.id\)\.catch\(noop\);/);
    assert.doesNotMatch(discard, /deleteJobs\(\)/);
  });

  test("R1: [변환하기]·시작 막힘의 [다시 시도]는 누른 때를 넘겨 확인을 지난다 — 같은 요청의 [다시 시도](retryStart)와 직전 확인에는 이 규칙이 없다", () => {
    const start = between(code, "function startConvert()", "async function startUnlessConvertingElsewhere(");
    assert.match(start, /const pressedAt = performance\.now\(\);\s*void \(async \(\) => \{\s*if \(await passGate\("convert", true\)\) launchConvert\(true, pressedAt\);/);
    assert.match(code, /function retryConvert\(\) \{\s*setNotice\(null\);\s*launchConvert\(false, performance\.now\(\)\);\s*\}/);
    assert.equal((code.match(/\blaunchConvert\(/g) ?? []).length, 3, "정의 + [변환하기] + retryConvert");
    assert.match(code, /async function startUnlessConvertingElsewhere\(start: \(\) => void, blocked: \(\) => void, pressedAt: number \| null = null\)/);
    assert.match(code, /const unseen =\s*converting \|\| pressedAt === null\s*\? null/);
    assert.equal((code.match(/\bfindResultElsewhere\(/g) ?? []).length, 1, "시작 전 확인 한 곳 — guardStart 쪽에는 없다");
  });

  test("R1: 판정에는 확인된 계정·이 시험지를 연 때·이 화면이 결과를 보여 준 번호를 넣는다 — 연 때는 올리기·이어서 하기(adopt)에서만 적고, 동의는 새 시험지·로그아웃이면 비운다", () => {
    assert.match(code, /findResultElsewhere\(\{ account: trustedAccount\(\), openedAt: openedAtRef\.current, shown: shownResults\.ids \}, reading\)/);
    assert.equal((code.match(/openedAtRef\.current = /g) ?? []).length, 1, "사진 더하기·쪽 순서는 바꾸지 않는다");
    assert.match(between(code, "const adopt = (", "const indexOfOrig"), /openedAt: number = Date\.now\(\), known: [^)]*\) => \{[\s\S]*?openedAtRef\.current = openedAt;\s*consentRef\.current\.clear\(\);/);
    assert.match(between(code, "const forgetEverything = () => {", "createAccountGuard<MeState>"), /consentRef\.current\.clear\(\);/);
    assert.match(between(code, "function beginConvert(", "function serverBoxHint()"), /const send = \(body: Parameters<typeof deps\.api\.start>\[0\]\) => \{\s*if \(started\) shownResults\.made\(started, body\.request_id\);\s*return deps\.api\.start\(body\);\s*\};/);
  });

  test("T4: '보여 준 결과'는 화면에 붙은 흐름이 done 일 때만 더한다 — 이 탭이 만들었다는 것만으로는 아니다", () => {
    assert.equal((code.match(/^const shownResults = createShownResults\(\);/gm) ?? []).length, 1, "모듈에 하나 — 화면을 다시 열어도 남는다");
    assert.doesNotMatch(code, /sentRequestIds/);
    assert.equal((code.match(/shownResults\.show\(/g) ?? []).length, 1, "보여 줬다고 적는 곳은 단계 효과 하나");
    assert.match(code, /step = state\.step;\s*if \(state\.step === "done"\) \{\s*shownResults\.show\(flow\);/);
    // 지난 결과 카드로 연 것도 번호를 적어 둔다(붙으면 곧바로 done)
    assert.match(code, /const opened = openPastFlow\(job, images, browserFlowDeps\(async \(\) => \[\]\), serverBoxHint\(\)\);\s*shownResults\.made\(opened, job\.id\);\s*attachFlow\(opened, job\.accountId, promoRef\.current\.none\(\)\);/);
    assert.equal((code.match(/shownResults\.made\(/g) ?? []).length, 2);
  });

  test("R1: 안내는 같은 토스트 자리에 새 한 줄 — 화면에 그려진 뒤의 때를 적는다", () => {
    assert.match(code, /function askAgain\(line: string\) \{\s*setFileError\(null\);\s*setHint\(line\);\s*requestAnimationFrame\(\(\) => requestAnimationFrame\(\(\) => consentRef\.current\.shown\(performance\.now\(\)\)\)\);\s*\}/);
    const copy = readFileSync(new URL("../../lib/web-convert/copy.ts", import.meta.url), "utf8");
    assert.ok(copy.includes('resultElsewhere: "다른 창에서 변환을 마친 결과가 있어요. 그 파일을 먼저 받아 주세요. 한 번 더 누르면 크레딧을 쓰고 새로 변환해요.",'));
    assert.ok(copy.includes('resultLeft: "지난 변환 결과가 남아 있어요. 받으려면 [새 시험지]를 눌러 주세요. 변환하기를 한 번 더 누르면 그 결과는 지워져요.",'));
  });

  test("T1: 안내가 가리키는 [새 시험지]는 문제 확인 화면에 두 폭 모두 있고, 눌러도 변환 기록을 지우지 않는다", () => {
    const copy = readFileSync(new URL("../../lib/web-convert/copy.ts", import.meta.url), "utf8");
    const label = /\bnewDoc: "([^"]+)",/.exec(between(copy, "export const CHECK = {", "\n}"))?.[1];
    assert.ok(label && between(copy, "resultLeft:", "\n").includes(`[${label}]`), "버튼 이름을 바꾸면 안내도 함께");
    const screen = codeOnly(read("./CheckScreen.tsx"));
    // 폭에 따라 숨기지 않는다(‹ 는 휴대폰에만 있다)
    assert.match(screen, /<button\s+type="button"\s+onClick=\{onNewDocument\}\s+className="(?![^"]*\bhidden\b)[^"]*"\s*>\s*\{CHECK\.newDoc\}\s*<\/button>/);
    assert.match(app, /onNewDocument=\{newDocument\}/);
    const erasesJobs = /deleteJobs|clearWebConvertData|wipeStoredData|wipeAll|saveJob|removeJob/;
    for (const [from, to] of [["function backToUpload()", "function newDocument()"], ["function newDocument()", "function discardSaved()"], ["function discardSaved()", "async function afterSignup("]]) {
      assert.doesNotMatch(between(code, from, to), erasesJobs, from);
    }
    assert.match(between(code, "function newDocument()", "function discardSaved()"), /backToUpload\(\);\s*discardSaved\(\);/);
  });

  test("S4·T2: 첫 [변환하기]는 늘 열기 전의 결과를 본다(보관하지 않고 연 시험지·[이어서 하기]) — 확인된 계정·연 때·본 것과 동의한 것. 다른 창의 결과가 먼저다", () => {
    const gate = between(code, "async function startUnlessConvertingElsewhere(", "function sayConvertingElsewhere()");
    assert.match(gate, /const left =\s*converting \|\| pressedAt === null \|\| unseen !== null\s*\? null\s*: await findResultLeft\(\{ account: trustedAccount\(\), openedAt: openedAtRef\.current, known: knownPastRef\.current \}, reading\);/);
    assert.equal((code.match(/\bfindResultLeft\(/g) ?? []).length, 1, "시작 전 확인 한 곳");
  });

  test("R2: 카드의 [이어서 하기]는 다른 창이 변환 중인지 확인한 뒤에만 연다 — 도는 중이면 busy 한 줄만 보이고 카드를 거둔다(보관본은 두고)", () => {
    assert.match(between(app, "<UploadDrop", "past={pastCard}"), /onContinue=\{\(\) => void continueFromCard\(resume\)\}/);
    assert.equal((code.match(/\bcontinueSaved\(/g) ?? []).length, 3, "정의 + 부팅의 자동 이어 하기(따로 확인) + 카드");
    const fromCard = between(code, "async function continueFromCard(", "function backToUpload()");
    // T2: '보고 있던 지난 결과'는 누른 때로 정한다(기다리는 사이에 뜬 카드는 본 것이 아니다)
    assert.match(fromCard, /if \(resumeCheckRef\.current \|\| loadingRef\.current\) return;\s*resumeCheckRef\.current = true;\s*const epoch = guard\.epoch\(\);\s*const gen = generation\.current;\s*const seen = seenPastId\(shownCardRef\.current, performance\.now\(\)\);\s*const converting = await isOtherTabConverting\(replaceDeps\);\s*resumeCheckRef\.current = false;/);
    // 기다리는 사이의 떠남·로그아웃·다른 파일·[지우기]
    assert.match(fromCard, /if \(unmountedRef\.current \|\| epoch !== guard\.epoch\(\) \|\| gen !== generation\.current \|\| loadingRef\.current \|\| docRef\.current \|\| sessionRef\.current\?\.id !== saved\.id\) return;\s*if \(converting\) \{\s*setResumeClear\(null\);\s*setHandoffNote\("busy"\);\s*return;\s*\}\s*await continueSaved\(saved, seen\);/);
    assert.doesNotMatch(fromCard, /delete|discard/);
  });

  test("R2: 카드로 연 시험지의 '연 때'는 읽기 전이다 — 읽는 사이에 다른 창이 시작한 변환도 안내한다", () => {
    const resumed = codeOnly(continueSaved);
    assert.match(resumed, /const openedAt = Date\.now\(\);\s*try \{\s*const files = await loadSessionFiles\(saved\);/);
    assert.match(resumed, /adopt\(next, saved, openedAt, \[seen\]\);/);
  });

  test("R2: 카드의 [지우기]는 시험지 보관본만 지운다 — 다른 창이 변환 중인 작업 기록은 건드리지 않는다", () => {
    const discard = between(code, "function discardSaved()", "async function afterSignup(");
    assert.match(discard, /void deleteAllSessions\(\);/);
    assert.doesNotMatch(discard, /deleteJobs/);
  });

  test("P3: 이어 하기(continueSaved → resumeIntent) 중에 떠나면 AI 인식을 시작하지 않는다", () => {
    assert.match(codeOnly(continueSaved), /if \(epoch !== guard\.epoch\(\) \|\| unmountedRef\.current\) \{\s*read\.dispose\(\);\s*return;\s*\}/);
    assert.match(codeOnly(resumeIntent), /const state = await refreshMe\(\);\s*if \(unmountedRef\.current \|\| gen !== generation\.current \|\| seq !== proceedSeq\.current\) return;/);
  });
});
