// 처리방침 제7조 '웹사이트 변환 화면의 브라우저 보관' 문장이 코드의 실제 동작과 맞는지 잠그는 시험(출시 전 검수 B2, 12-26).
// node --experimental-strip-types --test src/app/privacy/web-storage.test.ts
//
// privacy/page.tsx 는 TSX 라 Node 에서 불러올 수 없어 파일 본문을 읽어 대조한다(contact.test.ts 와 같은 방식).
// 바꾸는 건 세 구절뿐이다(법무 검수는 바뀐 구절만 받는다) — 그래서 이 시험은 '세 구절이 있고, 옛 구절이 없고,
// 구절 밖 문장은 그대로'를 잠근다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");
const flat = (text: string) => text.replace(/\s+/g, " ");
const privacy = read("./page.tsx");

// 제7조 본문(JSX 주석을 뺀 <p> 두 개) — JSX 주석은 코드 대조 메모라 본문이 아니다
function article7Body(): string {
  const start = privacy.indexOf("{/* 제7조 */}");
  const end = privacy.indexOf("{/* 제7조의2");
  assert.ok(start > 0 && end > start, "제7조 구역을 찾지 못함");
  const section = privacy.slice(start, end);
  return flat(section.replace(/\{\/\*[\s\S]*?\*\/\}/g, ""));
}

test("제7조(B2-1): 올린 파일은 '한 문제 이상' 변환을 마쳤을 때 지워진다 — 전부 실패하면 남는다는 코드와 맞는다", () => {
  const body = article7Body();
  assert.ok(body.includes("한 문제 이상 변환을 마쳤을 때(올린 파일)"), "'한 문제 이상 변환을 마쳤을 때(올린 파일)' 구절이 없다");
  assert.ok(!/(?<!이상) 변환을 마쳤을 때\(올린 파일\)/.test(body), "옛 구절 '변환을 마쳤을 때(올린 파일)' 이 남아 있다(한 문제 이상 앞말 없이)");
});

test("제7조(B2-2): 결과 화면에서 입력한 정답도 변환 결과와 같이 24시간 보관한다고 적는다(job-store answers)", () => {
  const body = article7Body();
  assert.ok(body.includes("변환 결과(결과 화면에서 입력한 정답 포함)를 이용자의 기기(브라우저 저장 공간)에 임시로 보관합니다"), "정답 포함 구절이 없다");
  assert.ok(!body.includes("과 변환 결과를 이용자의 기기"), "옛 구절 '변환 결과를 이용자의 기기' 가 남아 있다");
  // 기간 문장은 그대로 — 변환 결과(정답 포함)는 24시간
  assert.ok(body.includes("변환 결과는 24시간 동안 보관하며"), "24시간 보관 문장이 달라졌다");
});

test("제7조(B2-3): 시험지 이름이 올린 파일 보관본에 함께 저장된다(session-store examName)", () => {
  const body = article7Body();
  assert.ok(body.includes("올린 파일(시험지 이름·그려 둔 문제 영역·쪽 순서 포함)"), "시험지 이름 구절이 없다");
  assert.ok(!body.includes("올린 파일(그려 둔 문제 영역·쪽 순서 포함)"), "옛 구절 '올린 파일(그려 둔 문제 영역·쪽 순서 포함)' 이 남아 있다");
});

test("제7조: 세 구절 밖의 문장·기간은 그대로다(1시간·7일·24시간·삭제 시점 목록)", () => {
  const body = article7Body();
  for (const keep of [
    "로그인하지 않은 상태에서는 올린 때부터 1시간",
    "로그인한 상태에서 올렸거나 로그인한 뒤 이어서 작업(이어서 하기·문제 찾기·변환)한 경우에는 올린 때부터 7일 동안",
    "새 파일을 올리거나 해당 항목의 [지우기]를 누를 때,",
    "이용자가 직접 로그아웃할 때, 다른 계정으로 로그인해 변환 화면을 열 때, 보관 기간이 지난 뒤 변환 화면을 다시 열 때 삭제됩니다.",
    "로그인 유효시간만 끝난 경우에는 지우지 않고 화면에서 숨깁니다.",
    "이 보관본 자체는 서비스에 저장되지 않습니다(문제 찾기·변환·내 파일함 보관을 위한 전송과 보관은 제1조에 따릅니다).",
  ]) {
    assert.ok(body.includes(keep), `바뀌면 안 되는 문장이 달라졌다: ${keep}`);
  }
});

test("코드 대조 주석: '[그만두기]면 남긴다' 가 아니라 '성공한 문제가 없을 때만 남긴다'로 적혀 있다(finishRun ok > 0)", () => {
  const text = flat(privacy);
  assert.ok(!/\[그만두기\]면 다시 시도할 수 있게 남긴다/.test(text), "옛 주석('[그만두기]면 … 남긴다')이 남아 있다");
  assert.match(text, /성공한 문제가 하나도 없을 때만 남긴다/);
  assert.match(text, /한 문제 이상 성공한 뒤의 \[그만두기\]는 지운다/);
});

test("코드 대조: 주석이 말하는 동작이 실제 코드에 있다 — finishRun 은 ok > 0 일 때만 올린 파일을 지운다", () => {
  const flow = read("../../lib/web-convert/browser/conversion-flow.ts");
  assert.match(flow, /if \(ok > 0 && internal\.sessionId\) \{\s*try \{\s*await deps\.session\.discard\(internal\.sessionId\)/);
  const jobStore = read("../../lib/web-convert/browser/job-store.ts");
  assert.match(jobStore, /answers\?: Array<AnswerEntry \| null>;/, "결과 기록에 정답 칸이 있다(job-store)");
  const sessionStore = read("../../lib/web-convert/browser/session-store.ts");
  assert.match(sessionStore, /examName\?: string \| null;/, "올린 파일 보관본에 시험지 이름 칸이 있다(session-store)");
});
