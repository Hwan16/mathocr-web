// 웹 출시 기념가(D-072) — 가격의 단일 출처(plans.ts)와 화면 밖 가격 표기를 잠근다. `npm run test:pricing`
//   · 켠 값·끈 값, 과거 금액 찾기(플랜에 묶은 결제 확인 / 내역 표시), 끝나는 날 표시
//   · 화면 코드에 우리 가격을 글자로 적지 않았는지, llms.txt 가 PLANS 와 맞는지
// 결제 라우트가 실제로 얼마를 받는지는 payments.routes.test.ts, 화면 조각은 components/price/plan-price.test.ts.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { register } from "node:module";
import { test } from "node:test";

register("../components/home/test-support/tsx-loader.mjs", import.meta.url);

const P = (await import("./plans.ts")) as typeof import("./plans");

const byId = (plans: readonly import("./plans").Plan[]) => Object.fromEntries(plans.map((p) => [p.id, p]));
const shown = (p: import("./plans").Plan) => [p.price, p.listPrice, p.perUnit, p.savePctVsStarter];

test("켠 상태 = 명세 표: 지금 받는 금액·원래 가격·크레딧당(올림)·Starter 대비(내림)", () => {
  const on = byId(P.buildPlans(true));
  assert.deepEqual(shown(on.starter), [19900, null, 199, null]);
  assert.deepEqual(shown(on.basic), [32900, 34900, 165, 17]);
  assert.deepEqual(shown(on.pro), [65900, 69900, 132, 33]);
});

test("끈 상태 = 기념가 전 값 그대로(175·12 / 140·29, listPrice 없음)", () => {
  const off = byId(P.buildPlans(false));
  assert.deepEqual(shown(off.starter), [19900, null, 199, null]);
  assert.deepEqual(shown(off.basic), [34900, null, 175, 12]);
  assert.deepEqual(shown(off.pro), [69900, null, 140, 29]);
});

test("크레딧 수·유효기간·추천·색은 켜고 꺼도 같다", () => {
  const strip = (plans: readonly import("./plans").Plan[]) =>
    plans.map(({ price: _p, listPrice: _l, perUnit: _u, savePctVsStarter: _s, ...rest }) => rest);
  assert.deepEqual(strip(P.buildPlans(true)), strip(P.buildPlans(false)));
  assert.deepEqual(
    P.buildPlans(true).map((p) => [p.id, p.credits, p.validityDays, p.featured]),
    [["starter", 100, 90, false], ["basic", 200, 180, false], ["pro", 500, 365, true]],
  );
});

test("PLANS 는 스위치 상수(LAUNCH_PRICE.active)를 따른다", () => {
  assert.deepEqual(P.PLANS, P.buildPlans(P.LAUNCH_PRICE.active));
});

test("스위치 상수: 이름표·예정 종료일 모양. 날짜가 되면 저절로 바뀌는 코드는 없다", () => {
  assert.equal(P.LAUNCH_PRICE.label, "웹 출시 기념가");
  assert.match(P.LAUNCH_PRICE.lastDay, /^\d{4}-\d{2}-\d{2}$/);
  const source = readFileSync(new URL("./plans.ts", import.meta.url), "utf8");
  const code = source.replace(/(?<!:)\/\/.*$/gm, "");
  // 기념가 구역 = 상수부터 가입 크레딧 구역 앞까지(가입 시각 판정은 날짜를 쓰는 다른 규칙이다)
  const launchPart = code.slice(code.indexOf("LAUNCH_PRICE"), code.indexOf("export const SIGNUP_FREE_CREDITS"));
  assert.ok(launchPart.includes("buildPlans"), "가격 구역을 찾았다");
  assert.doesNotMatch(launchPart, /Date\.now|new Date|Date\.parse/);
});

// ── 과거 금액 찾기 ──

test("isKnownPlanPrice: 그 플랜의 원래 가격과 기념가만 — 다른 플랜 금액·빈 값·소수는 아니다", () => {
  for (const [plan, amount] of [["starter", 19900], ["basic", 32900], ["basic", 34900], ["pro", 65900], ["pro", 69900]] as const) {
    assert.equal(P.isKnownPlanPrice(plan, amount), true, `${plan} ${amount}`);
  }
  for (const [plan, amount] of [
    ["pro", 32900], ["pro", 34900], ["pro", 19900], ["basic", 19900], ["basic", 65900], ["basic", 69900],
    ["starter", 32900], ["basic", 1], ["basic", 0], ["basic", 32900.5], ["basic", Number.NaN], ["basic", -32900],
    ["unknown", 32900], ["", 32900],
  ] as const) {
    assert.equal(P.isKnownPlanPrice(plan, amount), false, `${plan || "(빈 값)"} ${amount}`);
  }
  // 문자열을 그대로 넣으면(형 무시) 지급하지 않는다
  assert.equal(P.isKnownPlanPrice("basic", "32900" as unknown as number), false);
  // 기념가가 없는 Starter 의 launchPrice(null)와 빈 금액이 '같다'고 나오면 안 된다
  for (const empty of [null, undefined]) {
    for (const plan of ["starter", "basic", "pro"]) assert.equal(P.isKnownPlanPrice(plan, empty as unknown as number), false, `${plan} ${empty}`);
    assert.equal(P.planByPaidAmount(empty as unknown as number), null);
    assert.equal(P.planByPaidAmount(empty as unknown as number, 100), null);
  }
});

test("planByPaidAmount: 네 금액 모두 맞는 플랜 — 크레딧을 주면 크레딧 수도 맞아야 한다", () => {
  assert.equal(P.planByPaidAmount(19900)?.id, "starter");
  assert.equal(P.planByPaidAmount(32900)?.id, "basic");
  assert.equal(P.planByPaidAmount(34900)?.id, "basic");
  assert.equal(P.planByPaidAmount(65900)?.id, "pro");
  assert.equal(P.planByPaidAmount(69900)?.id, "pro");
  assert.equal(P.planByPaidAmount(32900, 200)?.name, "Basic");
  assert.equal(P.planByPaidAmount(65900, 500)?.name, "Pro");
  assert.equal(P.planByPaidAmount(32900, 500), null);
  assert.equal(P.planByPaidAmount(34900, 0), null);
  // 부분 환불 등으로 알려진 가격이 아니게 된 행은 플랜 이름 없이
  for (const amount of [0, 1, 30000, 32901]) assert.equal(P.planByPaidAmount(amount), null, String(amount));
});

test("서로 다른 플랜에 같은 금액이 없다(금액만으로 플랜을 정할 수 있다)", () => {
  const owners = new Map<number, Set<string>>();
  for (const plan of [...P.buildPlans(true), ...P.buildPlans(false)]) {
    for (const amount of [plan.price, plan.listPrice]) {
      if (amount === null) continue;
      owners.set(amount, (owners.get(amount) ?? new Set()).add(plan.id));
    }
  }
  assert.equal(owners.size, 5);
  for (const [amount, ids] of owners) assert.equal(ids.size, 1, `${amount}원이 ${[...ids]} 에 겹침`);
});

// ── 끝나는 날·안내 한 줄 ──

test("날짜는 문자열을 나눠 적는다 — 시간대와 상관없이 같은 날", () => {
  assert.equal(P.formatLaunchDay("2027-02-27"), "2027년 2월 27일");
  assert.equal(P.formatLaunchDay("2027-12-01"), "2027년 12월 1일");
  const source = readFileSync(new URL("./plans.ts", import.meta.url), "utf8");
  const fn = source.slice(source.indexOf("export function formatLaunchDay"), source.indexOf("export function launchPriceNote"));
  assert.doesNotMatch(fn, /new Date|Date\./);
});

test("안내 한 줄: 평소엔 날짜 없이, 종료 예고 때만 날짜, 끄면 예고 여부와 상관없이 없음", () => {
  const base = { active: true, label: "웹 출시 기념가", lastDay: "2027-02-27", endAnnounced: false };
  assert.equal(P.launchPriceNote(base), "웹 출시 기념가는 끝나기 2주 전에 홈페이지에서 알려 드려요.");
  assert.equal(P.launchPriceNote({ ...base, endAnnounced: true }), "웹 출시 기념가는 2027년 2월 27일까지예요.");
  assert.equal(P.launchPriceNote({ ...base, active: false }), null);
  assert.equal(P.launchPriceNote({ ...base, active: false, endAnnounced: true }), null);
  assert.equal(/\d{4}년|\d월|\d일/.test(P.launchPriceNote(base) ?? ""), false, "평소 문장에 날짜를 적지 않는다");
});

test("문제당 단가 범위: 켜면 132~199, 끄면 140~199", () => {
  assert.deepEqual(P.perUnitRange(P.buildPlans(true)), { min: 132, max: 199 });
  assert.deepEqual(P.perUnitRange(P.buildPlans(false)), { min: 140, max: 199 });
  assert.deepEqual(P.perUnitRange(), P.perUnitRange(P.PLANS));
});

test("쓰지 않는 재촉 말이 가격 쪽 코드에 없다", () => {
  for (const file of ["./plans.ts", "../components/price/PlanPrice.tsx"]) {
    const code = readFileSync(new URL(file, import.meta.url), "utf8").replace(/(?<!:)\/\/.*$/gm, "");
    assert.doesNotMatch(code, /마감\s*임박|마지막\s*기회|오늘만|카운트다운|한정/, file);
  }
});

// ── 화면 코드에 우리 가격을 글자로 적지 않는다 ──

const SRC = new URL("../", import.meta.url);
const listTsx = (dir: string): string[] =>
  readdirSync(new URL(dir, SRC), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? listTsx(`${dir}${entry.name}/`)
      : /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
        ? [`${dir}${entry.name}`]
        : [],
  );
/** 주석을 뺀 코드 — 주소의 `//` 는 지우지 않는다 */
const withoutComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(?<![:"'`])\/\/.*$/gm, "");

const PRICE_LITERAL = new RegExp(
  [
    "(?<![\\d,])(?:19,900|34,900|32,900|69,900|65,900)(?![\\d,])", // 쉼표 표기
    "(?<![\\d#.])(?:19900|34900|32900|69900|65900)(?![\\d])", // 숫자
    "1[3-9]\\d\\s*[~∼–-]\\s*1[3-9]\\d\\s*원", // '문제당 140~199원'
    "(?<![\\d,])[24],000원\\s*할인", // 할인액
  ].join("|"),
);

test("홈·충전·구조화 데이터·자료실 화면 코드에 우리 가격이 글자로 적혀 있지 않다", () => {
  const files = [
    "app/HomeClient.tsx",
    "app/page.tsx",
    "app/layout.tsx",
    "app/structured-data.tsx",
    "app/charge/page.tsx",
    ...listTsx("app/help/"),
    ...listTsx("app/guides/"),
    ...listTsx("components/"),
  ];
  assert.ok(files.length > 30, `검사 대상 ${files.length}개`);
  const found = files.flatMap((file) => {
    const hit = withoutComments(readFileSync(new URL(file, SRC), "utf8")).match(PRICE_LITERAL);
    return hit ? [`${file}: ${hit[0]}`] : [];
  });
  assert.deepEqual(found, []);
});

test("자료실의 문제당 단가 네 곳은 perUnitRange() 에서 온다(숫자를 따로 적지 않는다)", () => {
  for (const file of [
    "components/article/ExamCostCalculator.tsx",
    "app/help/exam-paper-template/page.tsx",
    "app/help/math-exam-to-hwp/page.tsx",
    "app/help/wrong-answer-note/page.tsx",
  ]) {
    const code = withoutComments(readFileSync(new URL(file, SRC), "utf8"));
    assert.match(code, /= perUnitRange\(\);/, file);
    assert.doesNotMatch(code, /(?<![\w.#-])(?:132|140|199)(?![\w.%])/, `${file} 에 단가 숫자`);
  }
});

test("약관 공지 ④·02-01 고지 메일은 '요금이 바뀌지 않는다'고 말하지 않는다(요금은 기념가로 바뀐다)", () => {
  for (const file of ["app/terms/page.tsx", "lib/terms-notice-mail-2027-02-01.ts"]) {
    const text = readFileSync(new URL(file, SRC), "utf8").replace(/\s+/g, " ");
    assert.ok(text.includes("이번 개정으로 크레딧 차감 기준과 환불 기준은 바뀌지 않습니다."), file);
    assert.doesNotMatch(text, /요금과 환불 기준은 바뀌지/, file);
  }
});

test("위 검사식은 실제로 가격 글자를 잡는다(헛통과 방지)", () => {
  for (const bad of ["100문제 19,900원부터", "price: 32900,", "문제당 140~199원", "약 132 ~ 199 원", "4,000원 할인", "`65,900원`"]) {
    assert.match(bad, PRICE_LITERAL, bad);
  }
  for (const fine of ["문제당 400~1,300원", "문제당 수십~200원 안팎", "color: \"#19900a\"", "119,900"]) {
    assert.doesNotMatch(fine, PRICE_LITERAL, fine);
  }
});

// ── llms.txt (정적 파일이라 저절로 바뀌지 않는다) ──

test("llms.txt 가격 줄이 PLANS·LAUNCH_PRICE 와 맞는다", () => {
  const lines = readFileSync(new URL("../../public/llms.txt", import.meta.url), "utf8").split(/\r?\n/);
  const won = (n: number) => `${n.toLocaleString("en-US")}원`;
  const expected = `- ${P.PLANS.map((p) => {
    const discount = p.listPrice === null ? "" : `${P.LAUNCH_PRICE.label}, 원래 ${won(p.listPrice)}, `;
    const inside = p.listPrice === null ? `유효기간 ${p.validityDays}일` : `${discount}${p.validityDays}일`;
    return `${p.name}: ${p.credits}크레딧 ${won(p.price)}(${inside})`;
  }).join(" · ")}.`;
  assert.deepEqual(lines.filter((line) => line.includes("Starter:")), [expected]);
});
