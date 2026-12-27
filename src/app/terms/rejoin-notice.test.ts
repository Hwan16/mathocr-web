// 약관 공지 ④(2027-02-01 시행 — 가입 무료 혜택 중복 제공 제한·프로모션 코드 제한·일일 이용 제한, D-068)의
// 날짜·기준 문장이 실제 동작(0022·0032·정규화 코드·한도 상수)과 어긋나지 않게 묶는 시험.
// node --experimental-strip-types --test src/app/terms/rejoin-notice.test.ts
//
// terms/page.tsx 는 "use client" TSX 라 Node 에서 불러올 수 없다. 그래서 파일 본문을 읽어 공지 문장과 날짜를 확인한다
// (실제 렌더는 화면 캡처로 따로 본다). 한계: 문장이 어디서 덮어써지는지까지는 못 본다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { normalizeEmailAlias } from "../../lib/email.ts";
import { EMAIL_LEDGER_RETENTION_DAYS } from "../../lib/email-ledger.ts";

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");
// JSX 안 문장은 줄바꿈으로 나뉘어 있으므로 공백을 하나로 모아 문장 단위로 대조한다
const flat = (text: string) => text.replace(/\s+/g, " ");
const page = read("./page.tsx");
const dashboard = flat(read("../dashboard/page.tsx"));
const consent = read("../../lib/consent.ts");
const sql0022 = read("../../../supabase/migrations/0022_expiry_regrant.sql");
const sql0032 = read("../../../supabase/migrations/0032_email_abuse_ledger.sql");
const deleteRoute = read("../api/account/delete/route.ts");
const limits = read("../../lib/web-convert/limits.ts");
const ocrGuard = read("../../lib/ocr-guard.ts");
const signupCredits = read("../../lib/signup-credits.ts");
const webStart = read("../api/web-convert/start/route.ts");
const webDetect = read("../api/web-convert/detect/route.ts");
const webHttp = read("../../lib/web-convert/server/http.ts");
const webCopy = read("../../lib/web-convert/copy.ts");

/** 공지 ④ 본문: 문장 상수 + 컴포넌트 (주석 제외) */
const noticeStart = page.indexOf("const REJOIN_TERMS_6_1_ADDED");
const noticeEnd = page.indexOf("export function TermsContent");
const notice = flat(page.slice(noticeStart, noticeEnd));
/** 조문 상수(시행일에 본문으로 옮길 문장). 상자 요약문이 아니라 이 상수를 대조해야 조문이 틀렸을 때 잡힌다 */
const clauseText = (name: string, isArray: boolean) => {
  // 이름 뒤가 단어 경계여야 한다 — REJOIN_TERMS_6_10 이 REJOIN_TERMS_6_10_LEAD 에 걸리지 않게
  const start = page.search(new RegExp(`const ${name}\\b`));
  assert.ok(start > 0, `${name} 상수를 찾았다`);
  const end = page.indexOf(isArray ? "];" : '";', start);
  assert.ok(end > start, `${name} 상수의 끝을 찾았다`);
  return flat(page.slice(start, end));
};
const clause1 = clauseText("REJOIN_TERMS_6_1_ADDED", false);
const clause10Lead = clauseText("REJOIN_TERMS_6_10_LEAD", false);
const clause10 = clauseText("REJOIN_TERMS_6_10", true);
const clause11Lead = clauseText("REJOIN_TERMS_6_11_LEAD", false);
const clause11 = clauseText("REJOIN_TERMS_6_11", true);
const clause12 = clauseText("REJOIN_TERMS_6_12", true);
/** 공지 ③ 컴포넌트 */
const notice3 = flat(page.slice(page.indexOf("function WebFreeLimitAmendmentNotice"), page.indexOf("// 약관 개정 사전 공지 ④")));

const DAY_MS = 24 * 60 * 60 * 1000;
const utc = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);

test("공지 ④: 공지일 2026-12-28(공개일) · 시행일 2027-02-01(공개일+35일), 불리한 변경이라 30일 이상 앞서 공지한다", () => {
  assert.ok(noticeStart > 0 && noticeEnd > noticeStart, "공지 ④ 블록을 찾았다");
  assert.match(notice, /공지일: 2026년 12월 28일 · 시행일: 2027년 2월 1일/);
  assert.equal((utc(2027, 2, 1) - utc(2026, 12, 28)) / DAY_MS, 35, "공개일 + 35일");
  assert.ok((utc(2027, 2, 1) - utc(2026, 12, 28)) / DAY_MS >= 30, "제10조 제1항 단서: 시행일 30일 전부터 공지");
  // 개별 이메일(제3항)은 하루 100통씩 나눠 보내 며칠이 걸린다 — 마지막 구간(늦어도 01-01)도 시행 30일 전을 지킨다
  assert.ok((utc(2027, 2, 1) - utc(2027, 1, 1)) / DAY_MS >= 30, "개별 고지 마지막 날(01-01)도 시행 30일 전");
  // 초일 불산입으로 센다(메일 파일 머리 주석과 같은 규칙): 01-01 발송은 01-02~01-31 = 30일(통과), 01-02 발송은 29일(모자람)
  assert.equal((utc(2027, 2, 1) - utc(2027, 1, 1)) / DAY_MS - 1, 30, "01-01 발송 = 초일 불산입 30일");
  assert.ok((utc(2027, 2, 1) - utc(2027, 1, 2)) / DAY_MS - 1 < 30, "01-02 발송은 초일 불산입 29일이라 모자란다 — 마지노선은 01-01");
  assert.equal(/(?<!\d)1월 18일/.test(page), false, "옛 시행일(1월 18일 — 11월 18일은 다른 날)이 약관 페이지 어디에도 남아 있지 않다");
  assert.match(notice, /제10조 제1항 단서에 따라 시행일 30일/);
  assert.match(notice, /제10조 제3항에 따라 기존 회원께는 이메일로 개별 안내/);
  // 공지 ③(기존 이용자에게 불리하지 않은 변경)은 7일 규칙 그대로 — 두 공지를 섞지 않았다
  assert.match(notice3, /공지일: 2026년 12월 28일 · 시행일: 2027년 1월 5일/);
  assert.equal((utc(2027, 1, 5) - utc(2026, 12, 28)) / DAY_MS, 8, "③ 시행일 = 공개일 + 8일(7일 전 공지 + 시간 경계 여유)");
  assert.equal(notice3.includes("30일"), false, "공지 ③에는 불리한 변경용 30일 문구가 없다");
});

test("공개일 확정(12-28) 전에 잡았던 옛 예정일(12월 18일·26일·27일, 2027년 1월 4일·22일·31일)이 약관·처리방침·마이페이지에 남아 있지 않다", () => {
  const privacy = read("../privacy/page.tsx");
  // '11월 18일'(HWPX 공지일) 같은 다른 달·옛 사실과 헷갈리지 않게 앞이 숫자가 아닌 것만 본다. 줄바꿈으로 갈린 '12월\n18일'도 잡는다
  const OLD = /(?<!\d)(12월\s+(?:18|26|27)일|1월\s+(?:4|22|31)일)/;
  assert.equal(OLD.test(page), false, "약관 페이지");
  assert.equal(OLD.test(privacy), false, "처리방침");
  assert.equal(OLD.test(read("../dashboard/page.tsx")), false, "마이페이지");
  assert.equal(OLD.test(read("../../lib/terms-notice-mail-2027-02-01.ts")), false, "개별 고지 메일");
  // 처리방침 시행일 = 공개일
  assert.match(flat(privacy), /시행일: 2026년 12월 28일 \(최초 시행 2026년 7월 8일/);
});

test("공지 ④: 끝에 제10조 제2항 문장(동의하지 않으면 시행일 전 탈퇴, 계속 이용하면 동의로 봄)", () => {
  assert.match(notice, /위 개정 내용은 2027년 2월 1일부터 적용됩니다/);
  assert.match(notice, /시행일 전까지 서비스 이용을 중단하고 탈퇴하실 수 있으며/);
  assert.match(notice, /시행일 이후에도 서비스를 계속 이용하시는 경우 개정 약관에 동의하신 것으로 봅니다/);
});

test("공지 ④의 [1월 5일 시행 문장]은 공지 ③의 [개정]과 같은 상수이고, 12월 19일 문장(누적 5개)을 기준으로 쓰지 않는다", () => {
  assert.match(page, /const WEB_FREE_LIMIT_TERMS_6_1_FROM_0105 =\s*\n\s*"[^"]*누적 10개\(문제만 변환할 경우 10문제 분량\)까지/);
  assert.match(notice3, /const after = WEB_FREE_LIMIT_TERMS_6_1_FROM_0105/);
  assert.equal((notice.match(/WEB_FREE_LIMIT_TERMS_6_1_FROM_0105/g) ?? []).length, 2, "④가 이 상수를 [시행 문장]과 [개정] 두 곳에 쓴다");
  assert.equal(notice.includes("누적 5개"), false, "④에는 12-19 시행 문장의 '누적 5개'가 없다");
  assert.match(notice, /\[1월 5일 시행 문장\]/);
  assert.equal(notice.includes("[12월 19일 시행 문장]"), false);
});

test("제10항: 같은 이메일 판정 문장 = 실제 정규화 규칙(대소문자·'+' 별칭·지메일 점·googlemail)", () => {
  assert.match(clause10, /영문 대소문자를 구분하지 않고, 주소 중 ‘\+’ 뒤의 부분\(별칭\)을 제외하며, 지메일\(gmail\.com·googlemail\.com\)은 점\(\.\)을 제외하여 판단/);
  assert.equal(normalizeEmailAlias("MathTeacher@Gmail.com"), "mathteacher@gmail.com", "대소문자");
  assert.equal(normalizeEmailAlias("a+tag@example.com"), "a@example.com", "'+' 뒤는 모든 도메인에서 제외");
  assert.equal(normalizeEmailAlias("a.b.c@gmail.com"), "abc@gmail.com", "지메일 점");
  assert.equal(normalizeEmailAlias("a.b@googlemail.com"), "ab@gmail.com", "googlemail = gmail, 점 제외");
  assert.equal(normalizeEmailAlias("a.b@school.ac.kr"), "a.b@school.ac.kr", "지메일이 아니면 점을 제외하지 않는다");
  // DB 쪽 같은 규칙(0032 normalize_email_alias)이 같은 모양인지
  assert.match(sql0032, /v_domain := case when v_parts\[2\] = 'googlemail\.com' then 'gmail\.com'/);
  assert.match(sql0032, /v_plus := position\('\+' in v_local\)/);
  assert.match(sql0032, /if v_domain = 'gmail\.com' then\s*\n\s*v_local := replace\(v_local, '\.', ''\)/);
});

test("제10항: '탈퇴한 날부터 1년' = 원장 보유 365일(코드 상수·삭제 트리거·탈퇴 RPC 인자), 이메일 원문은 보관하지 않는다", () => {
  assert.equal(EMAIL_LEDGER_RETENTION_DAYS, 365);
  assert.match(sql0032, /now\(\) \+ make_interval\(days => p_retention_days\)/);
  assert.match(sql0032, /old\.web_free_used > old\.web_free_inherited,\s*\n\s*365\)/, "삭제 트리거도 365일");
  assert.match(deleteRoute, /p_retention_days: EMAIL_LEDGER_RETENTION_DAYS/);
  assert.match(clause10, /탈퇴한 날부터 1년간 보관/);
  assert.match(clause10, /탈퇴한 날부터 1년 이내에 같은 이메일로 다시 가입하면 무료 체험 크레딧은 다시 제공되지 않습니다/);
  assert.match(notice, /탈퇴한 날부터 1년 이내에 같은 이메일로 다시 가입하면 무료 체험 크레딧이 다시 제공되지 않고/, "상자 요약도 같은 뜻");
  assert.match(sql0032, /원문 이메일 없음/);
});

test("제10항 제3호: '이메일을 바꾼 경우' 기준 범위 = 코드가 실제로 기록하는 이메일 전부(가입 당시·지급 확인/웹 변환 시작 때·탈퇴 당시)", () => {
  assert.match(
    clause10,
    /이용자가 이메일을 바꾼 경우에는 가입 당시의 이메일, 가입 무료 크레딧 지급 확인이나 웹사이트 변환 시작 때 쓴 이메일, 탈퇴 당시의 이메일을 모두 기준으로 합니다/
  );
  assert.equal(clause10.includes("가입 당시의 이메일과 탈퇴 당시의 이메일이 다른 경우"), false, "두 시점만 적던 옛 문장이 없다");

  // ① 가입 당시: profiles.email(처음 가입한 주소)로 대조하고, 탈퇴 때도 그 값을 남긴다
  assert.match(sql0032, /public\.normalize_email_alias\(email\) = v_alias/, "다른 계정의 profiles.email(가입 당시 주소)과도 대조");
  assert.match(deleteRoute, /const signupLedger = emailLedgerHmac\(profile\?\.email\)/, "처음 가입한 이메일(profiles.email)");
  assert.match(deleteRoute, /if \(signupLedger\.ok\) fingerprints\.add\(signupLedger\.hmac\)/);
  // ② 이용 중: 가입 크레딧 지급 확인(grant_signup_credits)과 웹 변환 시작(start_web_conversion) 때 그 시점 로그인 이메일 지문을 계정에 덧붙인다
  assert.match(signupCredits, /const ledger = emailLedgerHmac\(user\.email\)[\s\S]{0,900}rpc\("grant_signup_credits", \{[\s\S]{0,200}p_email_hmac: ledger\.hmac/, "지급 확인 — 그때의 로그인 이메일");
  assert.match(webStart, /const ledger = emailLedgerHmac\(user\.email\)/, "웹 변환 시작 — 그때의 로그인 이메일");
  assert.match(webStart, /\.\.\.\(ledger\.ok \? \{ p_email_hmac: ledger\.hmac \} : \{\}\)/);
  assert.match(sql0032, /array_append\(v_own\.email_hmacs, p_email_hmac\)/, "계정이 써 온 지문 목록에 덧붙이며 덮어쓰지 않는다");
  assert.match(sql0032, /select \* into v_id from public\.email_identity_resolve\(p_user_id, p_email_hmac\)/);
  // ③ 탈퇴 당시: 그때의 로그인 이메일 + 계정에 쌓인 지문 전부가 원장으로 간다
  assert.match(deleteRoute, /const ledger = emailLedgerHmac\(user\.email\)/, "탈퇴 당시 로그인 이메일");
  assert.match(sql0032, /for v_hmac in\s*\n\s*select distinct t\.h from unnest\(old\.email_hmacs\) as t\(h\)/, "지워지는 순간 쌓인 지문 전부를 원장에 반영");
});

test("제10항 제1·2호: 가입 크레딧은 같은 메일함 이력이 있으면 미지급, 웹 무료 사용 수는 이어받는다(0032)", () => {
  assert.match(sql0032, /v_denied := not v_already and v_id\.o_granted_before/);
  assert.match(sql0032, /o_granted_before := v_other_granted or v_ledger\.signup_credits_granted_at is not null/);
  assert.match(sql0032, /o_web_free_used := greatest\(v_own\.web_free_used, v_target\)/);
  assert.match(sql0032, /where email_hmac = p_email_hmac and expires_at > now\(\)/, "원장은 보유 기간 안의 행만 본다");
  assert.match(clause10, /같은 이메일로 이미 사용한 만큼 이어서 계산/);
  assert.match(clause1, /같은 이메일당 최초 가입 1회에 한하며/);
  assert.match(clause1, /제10항에 따릅니다/);
});

test("제11항: 프로모션 — 코드당 계정 1회·이메일 1회(탈퇴 후에도), 같은 IP 같은 코드 24시간 2회, 인원·종료", () => {
  assert.match(sql0022, /where promo_code_id = v_promo\.id and user_id = p_user_id/, "계정당 1회");
  assert.match(sql0022, /where promo_code_id = v_promo\.id and normalized_email = p_normalized_email/, "이메일(정규화)당 1회");
  assert.match(sql0022, /탈퇴한 이력\(user_id null\)도 normalized_email 이 남아 있어 함께 걸린다/);
  assert.match(sql0022, /and created_at > now\(\) - interval '24 hours'/);
  assert.match(sql0022, /if v_ip_count >= 2 then/);
  assert.match(sql0022, /v_use_count >= v_promo\.max_uses/);
  assert.match(sql0022, /not v_promo\.is_active and p_source <> 'system'/);
  assert.match(clause11, /같은 코드를 계정당 1회, 같은 이메일\(제10항 제3호 첫 문장의 기준\)당 1회만 사용/);
  assert.match(clause11, /같은 접속 주소\(IP\)에서는 같은 코드를 24시간 안에 2회까지만 사용/);
  assert.match(clause11, /지급일로부터 1년간 보관/);
  assert.match(clause11, /사용 가능 인원을 모두 사용했거나 제공자가 해당 코드의 사용을 종료한 경우/);
  assert.match(notice, /같은 코드를 24시간 안에\s*2회까지만 사용할 수 있습니다/, "상자 요약도 같은 뜻");
});

test("제12항: 일일 제한 — 계정별·IP별(계정 수·이용량)·서비스 전체 일일 무료 한도가 실제로 있다(KST 하루)", () => {
  assert.match(limits, /export const WEB_USER_FREE_PROBLEMS_PER_DAY = \d+/);
  assert.match(limits, /export const WEB_IP_ACCOUNTS_PER_DAY = \d+/);
  assert.match(limits, /export const WEB_IP_PROBLEMS_PER_DAY = \d+/);
  assert.match(limits, /export const WEB_FREE_DETECT_PAGES_PER_USER = \d+/);
  assert.match(limits, /export const WEB_FREE_DETECT_PAGES_PER_IP = \d+/);
  assert.match(ocrGuard, /export function webFreeDailyCostLimitUsd/);
  assert.match(ocrGuard, /function webFreeCostKey\(\)[\s\S]*kstDayKey\(\)/, "서비스 전체 한도는 KST 하루 키");
  assert.match(clause12, /계정별 일일 이용량 상한, 같은 접속 주소\(IP\)에서 하루에 이용할 수 있는 계정 수와 이용량의 상한, 서비스 전체의 일일 무료 제공 한도/);
  assert.match(clause12, /한국 시간 기준 그날이 끝날 때까지/);
  assert.match(clause12, /유료로 크레딧을 충전한 이력이 없는 이용자/, "한도는 결제 이력 없는 계정에만");
});

test("제12항: VPN·프록시 등 일부 네트워크에서 이용이 제한되고, 제한되면 화면으로 안내한다(데이터센터·VPN IP 차단 — detect·start 라우트)", () => {
  assert.match(clause12, /또한 VPN·프록시 등 일부 네트워크에서는 이 이용이 제한될 수 있으며, 이 경우 그 사실을 화면으로 안내합니다/);
  // 실제 차단: 웹 변환 시작·자동 영역 인식 둘 다, 결제 이력이 없는 계정에만
  assert.match(webStart, /if \(isDatacenterIp\(ip\)\) return webError\(403, "datacenter_ip", WEB_MESSAGES\.datacenterIp\);/);
  assert.match(webDetect, /if \(!paid\) \{\s*if \(isDatacenterIp\(ip\)\) return webError\(403, "datacenter_ip", WEB_MESSAGES\.datacenterIp\);/);
  assert.match(webStart, /const rejectFreeStart = async[\s\S]{0,400}isDatacenterIp\(ip\)/, "시작은 무료 시작 거절 안에서만 — 유료 회원은 대상이 아니다");
  // 화면 안내: 서버 문구와 웹 화면 문구(copy.ts BLOCKED.datacenter)에 VPN 이 적혀 있다
  assert.match(webHttp, /datacenterIp: "접속 환경\(VPN 등\)에서는 웹 무료 변환을 이용할 수 없습니다\./);
  assert.match(webCopy, /datacenter: \{ title: "VPN을 끄고 다시 해 주세요", body: "VPN·프록시 연결에서는 웹 무료 변환을 쓸 수 없어요\." \}/);
  assert.match(page, /VPN·프록시 등 일부\s+네트워크에서의 이용 제한 포함/, "공지 상자 요약에도 있다");
});

test("제6조 제1항 끝 문장: 제10항으로 넘기는 범위에 무료 체험 크레딧 제공 여부와 웹사이트 무료 이용 한도의 합산이 모두 들어 있고, 제10항 제1·2호가 그 둘을 다룬다", () => {
  assert.match(
    clause1,
    /무료 체험 크레딧의 제공 여부와 웹사이트 무료 이용 한도의 합산에 관한 구체적인 기준은 제10항에 따릅니다/
  );
  assert.match(clause10, /1\. 회원가입 시 제공되는 무료 체험 크레딧은/, "제10항 제1호 = 크레딧 제공 여부");
  assert.match(clause10, /2\. 유료로 크레딧을 충전한 이력이 없는 이용자의 웹사이트 무료 이용 한도\(제1항\)는 같은 이메일로 이미 사용한 만큼 이어서 계산/, "제10항 제2호 = 웹 한도 합산");
});

test("R7 표기 체계: 약관의 다른 조(제9조 '다음 각 호' → 제1호)와 같게 제10·11항의 하위는 '1. 2. 3. 4.'(호)이고 인용도 '제N호'다", () => {
  // 기존 약관의 호 체계: 제9조는 '다음 각 호' 아래 번호 목록, 공지에서도 '제9조 (금지행위) — 제1호'로 부른다
  assert.match(page, /이용자는 다음 각 호의 행위를 하여서는 안 됩니다/);
  // (12-19 시행분 공지 상자는 시행일에 지웠다 — 그 상자가 쓰던 호칭은 공지 기준 사본에 남아 있다)
  assert.match(read("./notice-1219.fixture.json"), /제9조 \(금지행위\) — 제1호/);
  // 새 항의 하위 번호: 동그라미 숫자가 아니라 '1.' 형식, 순서대로
  const marks = (text: string) => [...text.matchAll(/"(\d)\. /g)].map((m) => Number(m[1]));
  assert.deepEqual(marks(clause10), [1, 2, 3, 4], "제10항 제1~4호");
  assert.deepEqual(marks(clause11), [1, 2, 3], "제11항 제1~3호");
  for (const clause of [clause10, clause11]) {
    assert.equal(/[①②③④⑤]/.test(clause), false, "조문 상수에 동그라미 숫자가 남아 있지 않다");
  }
  // 인용도 호로
  assert.match(clause10, /4\. 제공자는 제1호와 제2호를 확인하기 위하여/);
  assert.match(clause11, /같은 이메일\(제10항 제3호 첫 문장의 기준\)/);
  assert.equal(/제10항 ③|제10항 ①|제10항 ②/.test(page), false, "옛 '제10항 ③' 식 인용이 없다");
});

test("R11 도입 문장: 호가 있는 제10·11항은 호 목록 앞에 '다음 각 호에 따릅니다' 문장이 있고, 공지 상자가 그 문장을 호 앞에 그린다(제12항은 호가 없어 없음)", () => {
  assert.match(clause10Lead, /무료 체험 크레딧의 제공 여부와 웹사이트 무료 이용 한도의 합산에 관한 기준은 다음 각 호에 따릅니다\./);
  assert.match(clause11Lead, /프로모션 코드의 사용에 관한 기준은 다음 각 호에 따릅니다\./);
  // 제6조 제1항 끝 문장(제10항으로 넘김)과 같은 말을 받는다 — 호 1·2가 바로 그 두 가지를 다룬다
  assert.match(clause1, /무료 체험 크레딧의 제공 여부와 웹사이트 무료 이용 한도의 합산에 관한 구체적인 기준은 제10항에 따릅니다/);
  for (const lead of [clause10Lead, clause11Lead]) {
    assert.equal(/[⑩⑪]/.test(lead), false, "항 번호를 문장에 넣지 않는다 — 본문 목록이 매겨 번호가 겹치지 않는다");
  }
  assert.equal(/다음 각 호/.test(clause12), false, "제12항은 호가 없다");
  // 상자는 표제 → 도입 문장 → 들여 쓴 호 순서로 그린다
  assert.match(notice, /lead: REJOIN_TERMS_6_10_LEAD, items: REJOIN_TERMS_6_10/);
  assert.match(notice, /lead: REJOIN_TERMS_6_11_LEAD, items: REJOIN_TERMS_6_11/);
  assert.equal(/lead: [^}]*items: REJOIN_TERMS_6_12/.test(notice), false, "제12항에는 lead 가 없다");
  assert.match(
    notice,
    /\{c\.lead && <p className="mb-1\.5">\{c\.lead\}<\/p>\} <div className=\{c\.lead \? "space-y-1\.5 pl-3" : "space-y-1\.5"\}> \{c\.items\.map/
  );
  assert.ok(notice.indexOf("{c.title}") < notice.indexOf("{c.lead}"), "표제 줄이 도입 문장보다 앞");
  assert.ok(notice.indexOf("{c.lead}") < notice.indexOf("c.items.map"), "도입 문장이 호 목록보다 앞");
});

test("R7 문구: 처리방침은 'AI 해설 생성' 표기로 통일(맨몸 '해설 생성' 없음), 공지 ④ 제목 끝 '등', 마이페이지 줄에 웹사이트 무료 이용분 합산", () => {
  const privacy = read("../privacy/page.tsx");
  const bare = (text: string) => text.replaceAll("AI 해설 생성", "").includes("해설 생성");
  assert.equal(bare(privacy), false, "처리방침에 'AI' 없는 '해설 생성'이 없다");
  assert.equal(bare(page), false, "약관에도 없다");
  assert.match(flat(privacy), /자동 영역 인식 이용 기록, AI 해설 생성 처리 기록, 오류 로그/);
  assert.match(notice, /시행 예정 약관 개정 안내 — 가입 무료 혜택 중복 제공 제한 등 <\/h2>/);
  assert.match(dashboard, /무료 체험 크레딧이 다시 제공되지 않음 · 웹사이트 무료 이용분 합산 · 프로모션 코드 사용 제한 · 일일 이용 제한 추가\)/);
});

test("머리 예고 줄·마이페이지 공지에 2027-02-01 개정이 들어 있고, 이동 링크가 공지 ④ 상자 id 와 맞는다", () => {
  assert.match(page, /id="rejoin-limit-notice"/);
  assert.match(page, /href="#rejoin-limit-notice"/);
  assert.match(page, /2027년 2월 1일 시행 예정 개정 안내/);
  assert.match(dashboard, /2027년 2월 1일부터 서비스 이용약관이 또 일부 개정됩니다/);
  assert.equal(/(?<!\d)1월 18일/.test(dashboard), false, "마이페이지 공지에도 옛 시행일이 없다");
  assert.match(dashboard, /href="\/terms#rejoin-limit-notice"/);
  // 1월 5일 줄은 그대로 남아 있고, 지난 시행일(12-19)의 줄만 지웠다(지난 시행일에 해당 줄만 지운다는 L1 구조)
  assert.equal(/2026년 12월 19일부터 서비스 이용약관이 일부 개정됩니다/.test(dashboard), false);
  assert.match(dashboard, /2027년 1월 5일부터 서비스 이용약관이 일부 개정됩니다/);
});

test("시행일 전에는 동의 버전(CONSENT_VERSION)을 올리지 않는다 — 지금은 방침 시행일 2026-12-28, 2027-01-05 에 2027-01-05, 2027-02-01 에 2027-02-01 로", () => {
  assert.match(consent, /export const CONSENT_VERSION = "2026-12-28"/);
});
