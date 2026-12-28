// 웹 변환 화면 문구 중 법무 검수(2026-12-15 S1·S3·S4)로 고정한 것이 되돌아가지 않게.
// node --experimental-strip-types --test src/lib/web-convert/copy.test.ts
//
// copy.ts 는 plans.ts → ai-solution(확장자 없는 import)을 거쳐 Node 에서 직접 불러올 수 없다. 그래서 파일 본문을 읽어
// 문구 줄을 확인한다(실제 렌더는 화면 캡처로 따로 본다). 한계: 문구가 다른 곳에서 덮어써지는 것까지는 못 본다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { test } from "node:test";

// 함수 문장처럼 '실제로 나오는 글'을 잠글 때만 시험 로더로 진짜 copy.ts 를 불러온다
register("./server/test-support/loader.mjs", import.meta.url);
const { ANSWERS } = await import("./copy.ts");

test("정답 한꺼번에 넣기: 남는 문제가 하나면 'n번은 그대로', 둘 이상이면 'a번부터 b번까지는'(2026-12-27)", () => {
  assert.equal(ANSWERS.bulkFewer(4, 5), "4개를 1번부터 넣어요. 5번은 그대로 둬요.");
  assert.equal(ANSWERS.bulkFewer(3, 5), "3개를 1번부터 넣어요. 4번부터 5번까지는 그대로 둬요.");
});

const source = readFileSync(new URL("./copy.ts", import.meta.url), "utf8");
/** 주석(//, /* *​/ 안)을 뺀 코드 줄만 — 문구 규칙은 사용자에게 보이는 문자열에만 건다 */
const code = source
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .split("\n")
  .filter((line) => !line.trim().startsWith("//"))
  .join("\n");

test("S1→F1(12-26 사용자 승인으로 줄임): 올리기 화면 약속 — 제목은 '내 파일함 30일'이고 정확히 두 줄, 본문은 원본 미보관과 AI 처리만 말한다", () => {
  // 12-15 법무 검수(S1·L8)가 넣었던 '그림·인식 실패 문제 사진 포함' 괄호와 '끌 수 있어요'는 12-26 사용자 승인으로 이 카드에서 빠졌다 —
  // 처리방침 제1조(내 파일함 이용 시 항목·190행)와 결과 화면 보관 묻기 카드(FILE_BOX_ASK)에 남아 있다(아래에서 그 자리를 확인한다).
  assert.match(code, /titleLines: \["변환한 파일은 내 파일함에서", "30일 동안 다시 받을 수 있어요"\] as const/);
  assert.match(code, /title: "변환한 파일은 내 파일함에서 30일 동안 다시 받을 수 있어요"/, "두 줄을 이으면 제목과 같다");
  assert.match(code, /body: "올린 시험지 원본은 서버에 남기지 않아요\. 변환할 때만 문제 사진을 AI로 보내요\."/);
  // 두 줄 제목: 줄을 이은 글자가 title 과 한 글자도 다르지 않다(공백 하나로 잇는다)
  const lines = /titleLines: \["([^"]+)", "([^"]+)"\]/.exec(code);
  const title = /privacy: \{[\s\S]*?title: "([^"]+)"/.exec(code)?.[1];
  assert.ok(lines && title);
  assert.equal(`${lines![1]} ${lines![2]}`, title);
  // 옛 문장들이 되살아나지 않았다
  assert.equal(code.includes("시험지 원본은 AI MathOCR 서버에"), false, "옛 제목");
  assert.equal(code.includes("올린 시험지는 AI MathOCR 서버에"), false, "더 옛 문장");
  assert.equal(code.includes("원본 파일은 내 브라우저에만 있어요"), false, "옛 본문");
  // 빠진 내용이 있는 자리 — 이 근거가 사라지면 카드를 줄인 이유가 없어진다
  const privacyPage = readFileSync(new URL("../../app/privacy/page.tsx", import.meta.url), "utf8");
  assert.match(privacyPage, /원본에서 잘라 낸 그림 영역과, 인식에 실패해 이미지로 넣은/, "처리방침 제1조: 보관 파일에 그림·인식 실패 사진이 들어간다");
  assert.match(privacyPage, /내 파일함 화면에서 끌 수 있습니다/, "처리방침 제1조: 보관을 끌 수 있다");
  assert.match(code, /내 파일함에서 언제든 끌 수 있어요/, "결과 화면 보관 묻기 카드(FILE_BOX_ASK)에 끄는 방법");
  // 화면은 이 문구를 copy.ts 에서 가져다 쓴다(컴포넌트에 직접 적지 않는다)
  const upload = readFileSync(new URL("../../components/convert/UploadDrop.tsx", import.meta.url), "utf8");
  assert.match(upload, /info\.privacy\.titleLines\[0\]/);
  assert.match(upload, /info\.privacy\.titleLines\[1\]/);
  assert.match(upload, /info\.privacy\.body/);
});

test("F1: 안내 카드의 아이콘은 '자물쇠'가 아니라 내 파일함(폴더) — 새 제목이 가리키는 곳과 같다", () => {
  const upload = readFileSync(new URL("../../components/convert/UploadDrop.tsx", import.meta.url), "utf8");
  const info = upload.slice(upload.indexOf("function UploadInfo()"));
  const firstCell = info.slice(0, info.indexOf("info.result.title"));
  assert.match(firstCell, /<FolderIcon /);
  assert.equal(firstCell.includes("<LockIcon"), false);
});

test("F5·F6(12-26): 상단 [새 시험지 변환]·[웹에서 이어서 변환하기]·요금제 안내 문구는 승인된 글자 그대로(web 문구도 2026-12-26 승인)", () => {
  assert.match(code, /newConvert: "새 시험지 변환"/);
  assert.match(code, /continueOnWeb: "웹에서 이어서 변환하기"/);
  // 2026-12-28 웹 누적 한도 폐지: 가입 때 받은 수가 계정마다 달라 숫자를 말하지 않는다
  assert.match(code, /web_free: "무료 크레딧을 모두 썼어요\. 충전하면 웹에서 계속 변환할 수 있어요\."/);
  assert.match(code, /web: "크레딧을 모두 썼어요\. 충전하면 웹에서 계속 변환할 수 있어요\."/);
  // 승인 표시: web 문구도 2026-12-26 사용자 승인이다(주석으로 남긴다)
  assert.match(source, /\/\/ 2026-12-26 사용자 승인\s*\n\s*web: "크레딧을 모두 썼어요/);
  // 빈 파일함의 [새 시험지 변환하기]는 결과 화면과 같은 문구(RESULT.newDoc)
  assert.match(code, /newDoc: "새 시험지 변환하기"/);
});

test("2026-12-28: 웹 누적 한도 말이 사라졌다 — 다 씀 제목은 숫자 없이, 로그인 전 '가입하면 N문제'는 새 가입 크레딧", () => {
  assert.match(code, /title: "무료 크레딧을 모두 썼어요"/);
  assert.equal(code.includes("PC 프로그램에서 쓸 수 있어요. 웹에서 계속 쓰려면"), false, "'남은 무료는 PC 프로그램에서'(FREE_USED.useInApp)는 없다");
  assert.equal(code.includes("WEB_FREE_PROBLEM"), false, "문구가 옛 웹 누적 상수를 읽지 않는다");
  const bar = readFileSync(new URL("../../components/convert/CheckBar.tsx", import.meta.url), "utf8");
  assert.match(bar, /BAR\.guestFree\(SIGNUP_FREE_CREDITS\)/);
  assert.match(bar, /import \{ SIGNUP_FREE_CREDITS \} from "@\/lib\/plans";/);
});

test("S3: 웹 가입 시트 선택 동의는 기존 가입 화면과 같은 법정 표기 '광고성 정보 수신 동의(이메일)'", () => {
  assert.match(code, /marketing: "광고성 정보 수신 동의\(이메일\)"/);
  assert.match(code, /marketingNote: "[^"]*마이페이지[^"]*"/, "끄는 곳을 밝힌다");
  assert.equal(code.includes("할인·새 기능 소식 메일 받기"), false);
});

test("S4: 한글 파일 조립 실패 문구는 크레딧이 다시 빠지지 않는다고 알린다", () => {
  assert.match(code, /makeFailed: "한글 파일을 만들지 못했어요\. 크레딧은 다시 빠지지 않아요\."/);
});

test("D1: 가입 화면 두 곳(웹 가입 시트·/auth/signup)에 '같은 이메일당 최초 가입 1회' 안내가 있다(약관 공지 ④와 같은 뜻)", () => {
  // 12-26(#4): 확인 줄 두 개를 없애고 작은 줄 하나로 합쳤다 — 유효기간 숫자는 상수(SIGNUP_FREE_VALIDITY_DAYS)에서 온다
  assert.match(
    code,
    /once: `가입 무료 크레딧은 \$\{SIGNUP_FREE_VALIDITY_DAYS\}일 동안 쓸 수 있고, 같은 이메일당 최초 가입 1회만 받을 수 있어요\.`/,
  );
  assert.match(code, /import \{[^}]*SIGNUP_FREE_VALIDITY_DAYS[^}]*\} from "\.\.\/plans\.ts"/, "7 을 글자로 박지 않고 상수를 쓴다");
  assert.equal(/가입 후 \$\{SIGNUP_FREE_VALIDITY_DAYS\}일 안에 웹에서 바로 써요|문제 찾기는 무료, 변환한 문제만 1크레딧/.test(code), false, "지운 확인 줄 두 개가 되살아나지 않았다");
  assert.equal(/\bchecks:/.test(code.slice(code.indexOf("export const SIGNUP"), code.indexOf("export const AUTH_EXPIRED"))), false, "SIGNUP.checks 는 없다");
  const sheet = readFileSync(new URL("../../components/convert/SignupSheet.tsx", import.meta.url), "utf8");
  assert.match(sheet, /\{SIGNUP\.once\}/, "웹 가입 시트가 이 문구를 보여 준다");
  assert.equal(sheet.includes("SIGNUP.checks"), false, "시트가 지운 확인 줄을 더는 그리지 않는다");
  const signupPage = readFileSync(new URL("../../app/auth/signup/page.tsx", import.meta.url), "utf8");
  assert.match(signupPage, /무료 체험 크레딧은 같은 이메일당 최초 가입 1회만 제공됩니다/);
  // 약관 본문의 같은 구절(웹·앱 공통 약관)과 글자가 같다 — 이 구절을 한쪽만 고치지 않게
  const terms = readFileSync(new URL("../../app/terms/page.tsx", import.meta.url), "utf8");
  assert.match(terms, /같은 이메일당 최초 가입 1회/);
  // 무료 크레딧 안내와 같은 자리(가까이)에 있어야 한다 — 가입 페이지는 크레딧 안내 문단 안
  assert.ok(signupPage.indexOf("최초 가입 1회만 제공됩니다") > signupPage.indexOf("무료 체험 크레딧 {SIGNUP_FREE_CREDITS}개가 제공됩니다"));
});

test("12-26 문구 확정: 박스 고치기 안내(#1)·그리기 힌트 삭제(#2)·범례(#3)", () => {
  assert.match(code, /descPc: "빈 곳을 끌어 박스를 그려요\. 박스를 누르면 옮기거나 크기를 바꿀 수 있어요\."/);
  assert.equal(code.includes("위 도구줄에서 빼거나 지울 수 있어요"), false);
  assert.equal(code.includes("drawHintProblem"), false);
  assert.equal(code.includes("drawHintFigure"), false);
  const check = readFileSync(new URL("../../app/convert/CheckScreen.tsx", import.meta.url), "utf8");
  assert.equal(/drawHintProblem|drawHintFigure/.test(check), false, "화면도 지운 힌트를 쓰지 않는다");
  assert.match(code, /legendFigure: "그림 \(크레딧 없음\)"/);
  assert.match(code, /figureOutside: "그림 박스는 문제 박스 안에서 그려 주세요\."/, "figureOutside 안내는 그대로");
  assert.match(code, /addHintFigure: "고른 문제 박스 안에 넣어요"/, "휴대폰 addHintFigure 는 이번 범위가 아니다");
});

test("§8: 결과 화면 HWPX 안내 한 줄은 사용자 승인 문장 그대로, 파일 카드 안 파일 정보 줄 아래에 있다", () => {
  assert.match(code, /hwpxNote: "받은 파일은 HWPX라서 한\/글 2014 VP 이상에서 열려요\."/);
  const result = readFileSync(new URL("../../components/convert/ResultScreen.tsx", import.meta.url), "utf8");
  assert.match(result, /RESULT\.hwpxNote/);
  const info = result.indexOf("RESULT.cardInfo(");
  const note = result.indexOf("RESULT.hwpxNote");
  const sectionEnd = result.indexOf("</section>", info);
  assert.ok(info > 0 && note > info && note < sectionEnd, "파일 정보 줄 아래, 같은 파일 카드 안");
});

const component = (name: string) => readFileSync(new URL(`../../components/convert/${name}`, import.meta.url), "utf8");
/** 컴포넌트의 코드 줄만(주석 뺌) — 화면 문구를 컴포넌트에 직접 적지 않았는지 보려고 */
const codeOf = (text: string) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");

test("§4: 정답 입력 안내·한꺼번에 넣기 문장은 목업·지시문 그대로", () => {
  assert.match(code, /info: "정답을 넣으면 한글 파일의 미주에 들어가요\. 넣거나 고쳐도 크레딧은 들지 않아요\."/);
  assert.match(code, /bulkOpen: "정답 한꺼번에 넣기"/);
  assert.match(code, /bulkTitle: "1번부터 차례로 적어 주세요"/);
  assert.match(code, /bulkHint: "띄어 쓰거나 줄을 바꾸면 돼요\. 정답표를 복사해 붙여 넣어도 돼요\."/);
  assert.match(code, /bulkApply: \(n: number\) => `\$\{n\}문제에 넣기`/);
  assert.match(code, /bulkCancel: "취소"/);
  assert.match(code, /bulkAll: \(n: number\) => `\$\{n\}문제 모두 맞춰 들어가요\.`/);
  assert.match(code, /bulkMc: "객관식은 ①~⑤로 바뀌어요\."/);
  assert.match(code, /kinds: \{ mc: "객관식", short: "주관식", formula: "수식" \}/);
  assert.match(code, /formulaHelp: "버튼 대신 sqrt\(6\), 3\/4, x\^2 처럼 쳐도 돼요"/, "수식 버튼 위 안내");
  // 이 안내는 서버를 부르지 않는 정답 입력이라는 사실 — 크레딧 이야기를 지우면 안 된다
  assert.ok(/info: "[^"]*크레딧은 들지 않아요/.test(code));
});

test("B3(12-26): 첫 변환 안내 팝업의 'PC 프로그램에서만' 목록에 웹에서도 되는 정답 입력이 없다 — 2줄, 해설·50문제", () => {
  const block = /features: \[([\s\S]*?)\],\s*costNote/.exec(code)?.[1] ?? "";
  assert.ok(block, "APP_POPUP.features 를 찾았다");
  const lines = [...block.matchAll(/"([^"\n]+)"/g)].map((m) => m[1]);
  assert.deepEqual(lines, ["📝 해설지가 있으면 해설도 함께 변환하고, 없으면 해설을 만들어 줘요", "📚 한 번에 최대 50문제까지 변환해요"]);
  assert.equal(code.includes("정답을 입력하면 정답표까지 넣어 줘요"), false, "빼기로 한 줄이 되살아나지 않았다");
  assert.equal(lines.some((line) => /정답/.test(line)), false, "정답 입력은 웹도 되니 'PC 프로그램에서만' 목록에 두지 않는다");
});

test("B7(12-26): 한꺼번에 넣기가 5천 자에서 입력을 자를 때 '너무 길어서 앞부분만 읽었어요.' 를 보인다", () => {
  assert.match(code, /bulkTooLong: "너무 길어서 앞부분만 읽었어요\."/);
  const body = codeOf(component("AnswerBulk.tsx"));
  assert.match(body, /clampBulkInput\(/, "자르는 곳이 clampBulkInput 하나다");
  assert.match(body, /ANSWERS\.bulkTooLong/, "자르면 안내를 띄운다");
  assert.equal(/\.slice\(0, BULK_MAX_CHARS\)/.test(body), false, "컴포넌트가 직접 자르지 않는다(안내 없이 자르는 길이 없다)");
});

test("F2(12-26): 정답 한꺼번에 넣기는 처음부터 펼쳐져 있고, 수식 안내 한 줄이 bulkHint 아래에 있다", () => {
  assert.match(code, /bulkFormulaHint: "수식은 \[수식 넣기\]를 눌러 넣어요\."/, "사용자가 정한 문장 그대로(재시험 피드백) — sqrt(2) 를 외워 쓰라고 하지 않는다");
  assert.equal(code.includes("처럼 띄우지 않고 쓰면 수식으로 들어가요"), false, "옛 안내가 되살아나지 않았다");
  const body = codeOf(component("AnswerBulk.tsx"));
  // 소제목 = bulkOpen 문자열을 제목 요소로
  assert.match(body, /<h4[^>]*>\s*\{ANSWERS\.bulkOpen\}\s*<\/h4>/, "소제목 '정답 한꺼번에 넣기'");
  // 카드 자체가 눌러야 열리는 상태가 없다 — open·setOpen·autoFocus 가 모두 사라졌다(처음부터 보이고, 열 때 초점을 뺏지 않는다)
  assert.equal(/setOpen|const \[open|autoFocus/.test(body), false, "펼침 상태·자동 초점이 없다");
  // aria-expanded 는 [수식 넣기] 패널을 여닫는 버튼 하나에만(카드가 아니라)
  assert.deepEqual(body.match(/aria-expanded=\{[^}]*\}/g), ["aria-expanded={panelOpen}"], "aria-expanded 는 패널 버튼 하나뿐");
  // 안내 순서: info(카드 안내) → bulkTitle → bulkHint → bulkFormulaHint → 입력 칸
  const order = ["ANSWERS.info", "ANSWERS.bulkTitle", "ANSWERS.bulkHint", "ANSWERS.bulkFormulaHint", "<textarea"].map((key) => body.indexOf(key));
  assert.ok(order.every((at) => at > 0), "모두 있다");
  assert.deepEqual([...order].sort((a, b) => a - b), order, "안내가 입력 칸 위에 이 순서로");
  // 'n/총문제' 표시는 그대로, [취소]는 입력이 있을 때만·누르면 입력을 비운다
  assert.match(body, /ANSWERS\.filled\(filled, count\)/);
  assert.match(body, /input !== ""[\s\S]*?onClick=\{reset\}[\s\S]*?ANSWERS\.bulkCancel/, "[취소]는 입력이 있을 때만");
  assert.match(body, /const reset = \(\) => \{\s*setInput\(""\)/, "취소는 입력을 비운다");
  // 수식 칩은 결과 표의 수식 미리보기와 같은 렌더러(AnswerRow 가 내보낸 renderLatex)를 쓴다
  assert.match(body, /import \{ renderLatex \} from "\.\/AnswerRow"/);
  assert.match(component("AnswerRow.tsx"), /export function renderLatex\(/);
  assert.match(body, /checkFormula\(entry\.text\)/, "칩도 한 칸 수식 입력과 같은 해석기로 그린다");
  // 처음부터 보이는 입력 칸에 글을 쓰는 동안은 휴대폰 아래 받기 막대(이제 두 줄)를 숨긴다 — AnswerRow 와 같은 처리
  assert.match(body, /onFocus=\{\(\) => setTyping\(true\)\}/);
  assert.match(body, /onBlur=\{\(\) => setTyping\(false\)\}/);
  assert.match(codeOf(component("PreviewTable.tsx")), /<AnswerBulk[^>]*onTyping=\{answers\.onTyping\}/, "결과 화면의 typing 상태로 이어진다");
  // 덮어쓰기 개수는 글자만이 아니라 종류 변화도 센다 — 화면이 직접 세지 않고 시험으로 잠근 함수(countOverwritten)를 쓴다
  assert.match(body, /countOverwritten\(answers, updates\)/, "덮어쓰기 개수는 answers.ts 의 countOverwritten");
  assert.equal(/updates\.filter\(/.test(body), false, "화면이 글자만 비교하는 식을 따로 두지 않는다");
});

test("F2·F5(12-26 수정 1회): 결과 화면 아래 여백이 아래 받기 막대(손가락 화면은 두 줄 약 129px + 아이폰 안전 영역)보다 넉넉하다 — CheckScreen 과 같은 pb-48", () => {
  const result = component("ResultScreen.tsx");
  const main = result.match(/<main className=\{`([^`]*)`\}>/);
  assert.ok(main, "결과 화면 main");
  const classes = main![1].split(/\s+/);
  // 기본(손가락 화면·좁은 창)은 pb-48. 마우스 PC(막대가 한 줄)만 더 줄인다
  assert.ok(classes.includes("pb-48"), "기본 아래 여백은 pb-48(192px)");
  assert.equal(classes.includes("pb-32"), false, "128px 여백이 두 줄 막대에 가려지던 때의 값이 아니다");
  assert.equal(classes.includes("md:pb-28"), false, "md 이상의 손가락 태블릿도 두 줄 막대라 md 에서 여백을 줄이지 않는다");
  for (const cls of classes.filter((c) => /pb-/.test(c))) assert.ok(cls === "pb-48" || cls.startsWith("pointer-fine:") || cls.startsWith("md:pointer-fine:"), `${cls} 는 마우스 PC 에서만 줄인다`);
  const check = readFileSync(new URL("../../app/convert/CheckScreen.tsx", import.meta.url), "utf8");
  assert.match(check, /<main[^>]*pb-48/, "CheckScreen 이 쓰는 값과 같다");
});

test("재시험 피드백(12-26): 시험지 이름 칸 안내는 사용자가 확정한 문장 그대로 — '변환하는 한글 파일의 이름이 돼요.'", () => {
  assert.match(code, /export const EXAM_NAME = \{[\s\S]*?hint: "변환하는 한글 파일의 이름이 돼요\."/);
  assert.equal(code.includes("받는 한글 파일의 이름이 돼요"), false, "옛 문장이 남지 않았다");
  const check = readFileSync(new URL("../../app/convert/CheckScreen.tsx", import.meta.url), "utf8");
  assert.match(codeOf(check), /\{EXAM_NAME\.hint\}/, "확인 화면이 이 문장을 그대로 보인다");
});

test("재시험 피드백(12-26): [수식 넣기] 문구 — 버튼 셋은 사용자가 정한 글자 그대로, 새 문장 둘은 2026-12-26 사용자 승인 표시", () => {
  assert.match(code, /bulkFormulaOpen: "수식 넣기"/);
  assert.match(code, /bulkFormulaInsert: "넣기"/);
  assert.match(code, /bulkFormulaClose: "닫기"/);
  assert.match(code, /bulkFormulaInputAria: "넣을 수식"/, "패널 입력 칸을 읽어 주는 말");
  assert.match(code, /bulkFormulaFull: "입력이 너무 길어서 수식을 넣을 수 없어요\."/, "5천 자에 가까워 못 넣을 때");
  assert.match(source, /\[수식 넣기\] 패널 — 12-26 재시험 피드백\. 2026-12-26 사용자 승인/, "copy.ts 주석(code 는 주석을 뺀 것이라 source)에 2026-12-26 사용자 승인이라고 적었다");
  // 정답 줄의 안내(formulaHelp·formulaPending)를 패널이 그대로 쓴다 — 새 문장을 만들지 않았다
  assert.match(code, /formulaHelp: "버튼 대신 sqrt\(6\), 3\/4, x\^2 처럼 쳐도 돼요"/);
  assert.match(code, /formulaPending: "수식을 완성하면 여기에 보여요"/);
});

test("[수식 넣기] 쉼표가 든 수식(검수 수정 라운드 2): 2026-12-26 사용자 승인 새 문장 한 줄 — 패널이 미리보기는 보이고 [넣기]는 막고 이 문장을 보인다", () => {
  assert.match(code, /bulkFormulaSeparator: "쉼표가 든 수식은 아래 문제별 정답 칸에 넣어 주세요\."/);
  assert.match(source, /12-26 검수 수정 라운드 2, 2026-12-26 사용자 승인\(새 문장\)/, "copy.ts 주석에 2026-12-26 사용자 승인이라고 적었다");
  const panel = codeOf(component("FormulaPanel.tsx"));
  assert.match(panel, /const blocked = !check\.ok && !check\.empty && check\.separator === true/);
  assert.match(panel, /\{blocked && \([\s\S]*?\{ANSWERS\.bulkFormulaSeparator\}/, "막힌 이유를 한 줄로 안내");
  assert.match(panel, /const previewLatex = check\.ok \? check\.latex : !check\.empty && check\.separator \? check\.latex : null/, "미리보기는 보인다");
  assert.match(panel, /onClick=\{insert\} disabled=\{!check\.ok\}/, "[넣기]는 읽히고 넣을 수 있는 수식일 때만");
  assert.match(panel, /if \(!check\.ok\) return;\s*if \(!onInsert\(check\.piece\)\)/, "Enter 로도 막힌 수식은 넣지 않는다");
  assert.equal(codeOf(component("AnswerRow.tsx")).includes("bulkFormulaSeparator"), false, "정답 줄은 그대로 — 쉼표 수식을 계속 받는다");
});

test("[수식 넣기] 연결(12-26 재시험): 입력 칸 아래 버튼·패널, 커서 자리에 넣고 넣은 자리를 기억해 읽는다 — 취소·넣은 뒤 비운다", () => {
  const bulk = codeOf(component("AnswerBulk.tsx"));
  assert.match(bulk, /import FormulaPanel from "\.\/FormulaPanel"/);
  assert.match(bulk, /<FormulaPanel[^>]*onInsert=\{insertFormula\}[^>]*onClose=\{closePanel\}/);
  // 안내(bulkFormulaHint) → 입력 칸 → [수식 넣기] 버튼 → 패널
  const order = ["ANSWERS.bulkFormulaHint", "<textarea", "ANSWERS.bulkFormulaOpen", "<FormulaPanel"].map((key) => bulk.indexOf(key));
  assert.ok(order.every((at) => at > 0), "모두 있다");
  assert.deepEqual([...order].sort((a, b) => a - b), order, "입력 칸 바로 아래에 버튼, 그 아래에 패널");
  // 읽을 때 넣은 자리를 함께 본다(직접 parseBulkAnswers 를 부르면 넣은 조각이 수식이 되지 못한다)
  assert.match(bulk, /parseBulkWithMarks\(input, count, marks\)/);
  assert.equal(/parseBulkAnswers\(/.test(bulk), false, "parseBulkAnswers 를 직접 부르지 않는다");
  assert.match(bulk, /applyBulk\(answers, defaults, parse\.assigned, read\.forced\)/, "넣은 조각의 문제 칸을 applyBulk 에 건넨다");
  // 글이 바뀔 때마다 넣은 자리를 옮긴다 — 5천 자 자르기는 그대로 clampBulkInput 한 곳
  // 편집 직후 커서(selectionStart)를 함께 넘겨 같은 글이 되풀이돼도 실제 편집 자리를 따라 옮긴다
  assert.match(bulk, /const caret = event\.target\.selectionStart;\s*setMarks\(\(prev\) => shiftMarks\(prev, input, clamped\.text, caret\)\)/);
  assert.match(bulk, /clampBulkInput\(event\.target\.value\)/);
  // 마지막 커서·선택 영역을 기억하고, 한 번도 커서를 둔 적 없으면 맨 끝에 넣는다
  assert.match(bulk, /onSelect=\{\(event\) => remember\(event\.currentTarget\)\}/);
  assert.match(bulk, /selRef\.current \?\? \{ start: input\.length, end: input\.length \}/, "커서를 둔 적 없으면 맨 끝");
  assert.match(bulk, /insertFormulaAt\(input, at\.start, at\.end, formula\)/, "선택 영역이 있으면 그 부분을 바꾼다");
  // 넣으면 패널을 닫고, 입력 칸으로 돌아와 커서를 넣은 수식 바로 뒤에 둔다. 못 넣으면(5천 자) false 로 패널에 알린다
  assert.match(bulk, /setPanelOpen\(false\);\s*selRef\.current = \{ start: result\.caret, end: result\.caret \};\s*focusArea\(result\.caret\)/);
  assert.match(bulk, /if \(!result\) return false/);
  // 누르는 순간 입력 칸이 초점을 잃지 않게 — 누르기 직전의 커서 자리가 그대로 남는다
  assert.match(bulk, /onMouseDown=\{\(event\) => event\.preventDefault\(\)\}[\s\S]*?\{ANSWERS\.bulkFormulaOpen\}/);
  // [취소]·[N문제에 넣기] 뒤(reset): 입력·넣은 자리 기억·열려 있던 패널·커서를 모두 비운다
  const reset = /const reset = \(\) => \{([\s\S]*?)\r?\n  \};/.exec(bulk)?.[1] ?? "";
  for (const call of ['setInput("")', "setTruncated(false)", "setMarks([])", "setPanelOpen(false)", "selRef.current = null"]) assert.ok(reset.includes(call), `reset 이 ${call}`);
  // 정답 줄(AnswerRow)은 이 패널과 상관없다 — 동작을 바꾸지 않았다
  assert.equal(component("AnswerRow.tsx").includes("FormulaPanel"), false);
});

test("[수식 넣기] 휴대폰: 패널이 열린 채 입력 칸을 눌러 커서를 옮긴 뒤 [닫기]·[넣기]를 눌러도 '입력 중'이 남아 받기 막대가 다시 올라오지 않는다", () => {
  const bulk = codeOf(component("AnswerBulk.tsx"));
  // 패널이 닫히며 보내는 '입력 중 끔'은 입력 칸에 초점이 남아 있으면 무시한다(keepFocus 로 초점이 입력 칸에 있는 채 패널이 사라지는 경우)
  assert.match(bulk, /const panelTyping = \(value: boolean\) => setTyping\(value \|\| document\.activeElement === areaRef\.current\)/);
  assert.match(bulk, /<FormulaPanel[^>]*onTyping=\{panelTyping\}/, "패널은 이 문지기를 거쳐 알린다");
  assert.equal(/<FormulaPanel[^>]*onTyping=\{setTyping\}/.test(bulk), false, "setTyping 을 바로 건네지 않는다");
  // 입력 칸으로 초점을 돌릴 때 이미 초점이 있어 onFocus 가 안 불려도 '입력 중'을 켠다
  assert.match(bulk, /el\.focus\(\);\s*if \(document\.activeElement === el\) setTyping\(true\);/);
  // 입력 칸 자체의 onFocus·onBlur 는 그대로
  assert.match(bulk, /onFocus=\{\(\) => setTyping\(true\)\}/);
  assert.match(bulk, /onBlur=\{\(\) => setTyping\(false\)\}/);
});

test("[수식 넣기] 패널(12-26 재시험): 정답 줄과 같은 12개 버튼·미리보기·안내, Enter=넣기·Esc=닫기, 손가락 크기, 휴대폰 키보드에 가리지 않는다", () => {
  const panel = codeOf(component("FormulaPanel.tsx"));
  // 정답 줄과 같은 부품
  assert.match(panel, /PALETTE_KEYS\.map\(/, "12개 버튼");
  assert.match(panel, /applyPalette\(action, text, start, end, FORMULA_MAX_LENGTH\)/);
  assert.match(panel, /renderLatex\(previewLatex\)/, "정답 줄·칩과 같은 렌더러");
  for (const key of ["ANSWERS.formulaHelp", "ANSWERS.formulaPending", "ANSWERS.formulaPreviewAria", "ANSWERS.paletteAria", "ANSWERS.formulaPlaceholder", "ANSWERS.formulaMax("]) assert.ok(panel.includes(key), `${key} 를 그대로 쓴다`);
  assert.match(panel, /maxLength=\{FORMULA_MAX_LENGTH\}/);
  // 넣을 수 있는 수식만 — 못 읽는 수식이면 [넣기]가 눌리지 않는다. 문구는 copy.ts 에서만
  assert.match(panel, /checkBulkFormula\(text\)/);
  assert.match(panel, /onClick=\{insert\} disabled=\{!check\.ok\}/);
  assert.match(panel, /ANSWERS\.bulkFormulaInsert/);
  assert.match(panel, /ANSWERS\.bulkFormulaClose/);
  assert.match(panel, /ANSWERS\.bulkFormulaFull/, "5천 자 때문에 못 넣었다고 알린다");
  assert.equal(/"(?:넣기|닫기|수식 넣기)"/.test(panel), false, "화면 문구를 컴포넌트에 직접 적지 않았다");
  // 키: Enter = [넣기](IME 조합 중이 아닐 때), Esc = [닫기]
  assert.match(panel, /event\.key === "Enter" && !event\.nativeEvent\.isComposing\) \{\s*event\.preventDefault\(\);\s*insert\(\)/);
  assert.match(panel, /event\.key === "Escape" && !event\.nativeEvent\.isComposing\) \{\s*event\.preventDefault\(\);\s*event\.stopPropagation\(\);\s*onClose\(\)/);
  // 손가락으로 누를 크기(44px) — 기호 버튼 h-11, [넣기]·[닫기] 는 button.md(48px)
  assert.match(panel, /className=\{`h-11 rounded-md border/);
  assert.equal(/className=\{`h-10 /.test(panel), false, "정답 줄의 40px 버튼보다 작지 않다");
  assert.equal((panel.match(/\$\{button\.md\}/g) ?? []).length, 2, "[닫기]·[넣기]");
  // 누르는 순간 초점을 잃지 않는다(휴대폰 키보드가 내려가지 않는다)
  assert.equal((panel.match(/onMouseDown=\{keepFocus\}/g) ?? []).length, 3, "기호 버튼(map 한 곳, 12개) + [닫기] + [넣기]");
  // 휴대폰: 키보드 위로 패널이 오게 옮기고, 입력 중에는 아래 받기 막대를 숨긴다(정답 줄과 같은 처리)
  assert.match(panel, /\(pointer: coarse\)/);
  assert.match(panel, /rootRef\.current\?\.scrollIntoView\(\{ block: "start", behavior: "smooth" \}\)/);
  assert.match(panel, /onFocus=\{\(\) => onTyping\(true\)\}/);
  assert.match(panel, /onBlur=\{\(\) => onTyping\(false\)\}/);
  assert.match(panel, /onTypingRef\.current\(true\)/, "열릴 때 '입력 중'을 직접 켠다(개발 모드의 효과 두 번 실행에서도 남도록)");
  assert.match(panel, /return \(\) => \{\s*window\.clearTimeout\(timer\);\s*onTypingRef\.current\(false\);\s*\};/, "패널이 사라져도 '입력 중'이 남지 않는다");
  assert.match(panel, /scroll-mt-\[72px\]/, "맨 위 막대에 가리지 않는다");
});

test("F5·F6(12-26): [충전하고 계속 변환하기]는 승인 문구 그대로, 결과 화면·ConvertStage 가 chargeHref 를 받아 같은 자리·같은 강조로 쓴다", () => {
  assert.match(code, /chargeContinue: "충전하고 계속 변환하기"/);
  assert.match(code, /newDoc: "새 시험지 변환하기"/, "새 시험지 변환하기 문구는 그대로");
  const result = codeOf(component("ResultScreen.tsx"));
  assert.match(result, /chargeHref\?: string/, "선택 prop");
  assert.match(result, /chargeLink\(chargeHref\)/, "주소는 같은 사이트 안 경로만");
  assert.match(result, /RESULT\.chargeContinue/);
  assert.match(result, /RESULT\.newDoc/);
  const stage = readFileSync(new URL("../../app/convert/ConvertStage.tsx", import.meta.url), "utf8");
  assert.match(stage, /chargeHref\?: string/, "ConvertStage 가 선택 prop 으로 받는다");
  assert.match(stage, /chargeHref=\{chargeHref\}/, "결과 화면으로 그대로 넘긴다");
  // 주소를 이 화면 코드가 직접 만들지 않는다(/charge 글자가 없다) — 부르는 쪽(ConvertApp)이 넘긴다
  assert.equal(/["'`]\/charge/.test(result), false, "결과 화면은 충전 주소를 직접 적지 않는다");
});

test("F5(12-26): 결과 화면의 '받았다'는 화면 메모리(useState)에만 — 저장소에 적지 않고, 받기·카카오톡 보내기가 share-rules 규칙으로만 바꾼다", () => {
  const result = codeOf(component("ResultScreen.tsx"));
  assert.match(result, /const \[received, setReceived\] = useState\(false\)/, "시작은 늘 받기 전");
  assert.equal(/localStorage|sessionStorage|indexedDB/.test(result), false, "저장소를 쓰지 않는다");
  assert.equal(/setReceived\(true\)/.test(result), false, "규칙 함수 밖에서 직접 true 로 만들지 않는다");
  // 받기(download)·카카오톡 시도(share)·두 번째 누름(sendTap) 세 곳이 nextReceived 로 바꾼다
  assert.match(result, /nextReceived\(prev, \{ type: "download", started: !!latest\.bytes \}\)/, "받기: 파일이 있을 때만 시작");
  assert.match(result, /nextReceived\(prev, \{ type: "share", status: attempt\.status \}\)/, "카카오톡: 보내기 결과(sent/need_tap/failed)");
  assert.match(result, /nextReceived\(prev, \{ type: "share", status: sent \? "sent" : "failed" \}\)/, "[카카오톡 열기] 두 번째 누름");
  // 두 큰 버튼의 강조는 resultEmphasis 한 곳에서 — 카드·아래 막대가 같은 값을 쓴다
  assert.match(result, /resultEmphasis\(\{ received, kakaoLeads: false \}\)/, "PC");
  assert.match(result, /resultEmphasis\(\{ received, kakaoLeads: canShare \}\)/, "휴대폰: 노란 카카오톡이 앞서면 받기는 처음부터 테두리");
  // 이모지가 아니라 SVG 아이콘(PlusIcon)
  assert.match(result, /<PlusIcon size=\{18\} \/>/);
  // [새 시험지 변환하기]가 카드 아래 큰 버튼 + 아래 막대(휴대폰·PC) 세 곳에 — 회색 글줄 버튼은 없다
  assert.equal((result.match(/nextControl\(/g) ?? []).length, 3, "카드 아래·막대 휴대폰·막대 PC 세 곳에서 쓴다");
  assert.equal(/rounded-sm text-zinc-700 hover:text-zinc-900 \$\{focus\}`\}>\s*\{RESULT\.newDoc\}/.test(result), false, "옛 회색 글줄 [새 시험지 변환하기]는 없다");
});

test("F4(12-26): 보관 묻기 카드 본문은 FILE_BOX_ASK.body 글자 그대로 두고 문장마다 한 줄로 그린다(break-keep)", () => {
  assert.match(code, /body: "앞으로 변환하는 한글 파일을 홈페이지 '내 파일함'에 30일 동안 보관해, 다시 받거나 카카오톡으로 보낼 수 있어요\. 내 파일함에서 언제든 끌 수 있어요\."/, "승인 문구 한 글자도 안 바뀜");
  const result = codeOf(component("ResultScreen.tsx"));
  assert.match(result, /sentenceLines\(FILE_BOX_ASK\.body\)/);
  assert.match(result, /break-keep/);
  assert.equal(/\{FILE_BOX_ASK\.body\}/.test(result), false, "본문을 통째로 한 문단에 넣지 않는다");
});

test("§4: 정답 화면 컴포넌트는 문구를 직접 적지 않고 ANSWERS·RESULT 에서 가져온다", () => {
  for (const name of ["AnswerRow.tsx", "AnswerBulk.tsx"]) {
    const body = codeOf(component(name));
    assert.match(body, /ANSWERS\./, `${name} 는 ANSWERS 를 쓴다`);
    // JSX 안 한글 글자(따옴표·중괄호 밖) — 번호·기호·props 이름 말고 한글이 직접 적혀 있으면 문구가 copy.ts 밖으로 새는 것
    const jsxText = [...body.matchAll(/>([^<>{}]*[가-힣][^<>{}]*)</g)].map((m) => m[1].trim());
    assert.deepEqual(jsxText, [], `${name} 의 JSX 에 한글 문구를 직접 적지 않았다`);
    const literals = [...body.matchAll(/"([^"\n]*[가-힣][^"\n]*)"/g)].map((m) => m[1]);
    assert.deepEqual(literals, [], `${name} 의 문자열에 한글 문구를 직접 적지 않았다`);
  }
});

test("§4: 보관 전·보관 뒤 정답을 고쳤을 때·카카오톡 문구는 결과 화면이 RESULT 에서 가져다 쓴다", () => {
  assert.match(code, /keepOnReceive: "한글 파일을 받으면 내 파일함에도 보관돼요"/);
  assert.match(code, /boxStale: "내 파일함과 카카오톡으로 보내는 파일에는 고친 정답이 아직 들어 있지 않아요\./);
  assert.match(code, /shareNeedsBox: "카카오톡으로 보내려면 파일함에 보관돼야 하는데 보관하지 못했어요\./);
  assert.match(code, /shareChooseFirst: "카카오톡으로 보내려면 먼저 아래에서 내 파일함에 보관할지 골라 주세요\."/);
  assert.match(code, /inAppStale: "이 앱 안에서는 정답을 넣은 새 파일이 안 받아질 수 있어요\./);
  const result = codeOf(component("ResultScreen.tsx"));
  for (const key of ["RESULT.keepOnReceive", "RESULT.boxStale", "RESULT.shareNeedsBox", "RESULT.shareChooseFirst", "RESULT.inAppStale", "ANSWERS.skippedFormula"]) {
    assert.ok(result.includes(key), `${key} 를 결과 화면이 쓴다`);
  }
  // 보관 줄의 '30일'은 보관이 실제로 이뤄지기 전에는 말하지 않는다(보관 전·실패 가능)
  assert.equal(/keepOnReceive:[^\n]*30일/.test(code), false);
  // 결과 화면은 받을 때 정답이 든 최신 파일을 쓰고(ensureFile), 계측도 실제 값을 보낸다
  assert.match(result, /flow\.ensureFile\(\)/);
  assert.equal(/with_answers: false/.test(result), false, "web_download 의 with_answers 는 더는 고정값이 아니다");
  assert.match(result, /with_answers: filledCount\(/);
});

test("12-28 단위 B: 휴대폰 보내기 문구는 RESULT 에 두고 결과 화면이 가져다 쓴다 · 한 번에 보냈는지 계측한다", () => {
  assert.match(code, /sentAsk: "카카오톡이 안 열렸거나 공유에 실패했나요\?"/);
  assert.match(code, /sentAgain: "다시 보내기"/);
  assert.match(code, /sentCopy: "링크 복사"/);
  assert.match(code, /linkNotOpen: "보낸 링크가 아직 열리지 않아요\. \[다시 보내기\]를 눌러 주세요\."/);
  const result = codeOf(component("ResultScreen.tsx"));
  assert.match(code, /sentAskShort: "공유에 실패했나요\?"/);
  for (const key of ["sentAsk", "sentAskShort", "sentAgain", "sentCopy", "linkNotOpen", "linkAuth", "linkCopied", "linkCopyFailed", "shareStaleFailed"]) {
    assert.ok(result.includes(`RESULT.${key}`), `${key} 를 결과 화면이 쓴다`);
  }
  assert.match(result, /trackEvent\("web_share_kakao", \{ one_tap: /);
  // 안내가 가리키는 받기 버튼 이름은 화면에 보이는 이름으로 바꿔 보인다(휴대폰은 [이 휴대폰에 받기])
  assert.match(result, /\{receiveName\(RESULT\.boxStale\)\}/);
  assert.match(result, /\{receiveName\(message\)\}/);
});

test("12-28 검수 반영: 결과 화면 — 전해진 주소를 흐름에 알리고, 막대가 보이면 안내를 막대에도, 안내는 한 번에 하나", () => {
  const result = codeOf(component("ResultScreen.tsx"));
  // 복사는 한 곳(copyShareLink)만 거쳐 성공을 알린다. 느린 길의 보내기도 알린다
  assert.equal(result.match(/copyText\(/g)?.length, 1);
  assert.match(result, /if \(copied\) flow\.linkDelivered\(url\);/);
  assert.match(result, /flow\.linkDelivered\(link\.url\)/);
  assert.match(result, /flow\.linkDelivered\(pending\.url\)/);
  // 막대가 보이면(휴대폰) 누른 결과 안내를 막대에 보이고, 카드 아래 것은 손가락 화면에서만 안 보이게(읽어 주기는 그대로)
  assert.match(result, /messageInBar\(\{ phone: state\.phone, barShown: showBar && ready, tapInBar: tapPlaces\.bar, message \}\)/);
  assert.match(result, /opacity-0 pointer-fine:opacity-100/);
  // '아직 열리지 않아요'가 보이는 중이면 실패 안내를 덧붙이지 않는다
  assert.equal(result.match(/linkNotice !== "not_open"/g)?.length, 2);
  assert.match(result, /sent: kakaoSent \|\| state\.linkNotice === "not_open"/);
  assert.match(result, /oneAtATime\(copying, /);
});

test("대외 문구 규칙: 화면 문구(주석 제외)에 'AI 해설'·'수학 OCR' 표현이 없다", () => {
  assert.equal(code.includes("AI 해설"), false, "'해설 생성'이라고 쓴다");
  assert.equal(code.includes("수학 OCR"), false);
});
