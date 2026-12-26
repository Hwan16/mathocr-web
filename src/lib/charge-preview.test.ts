// 충전 화면 '오늘 충전하면' 계산 — DB grant_plan_credits(0009)와 같은 결과인지 확인한다.
// 실행: node --experimental-strip-types --test src/lib/charge-preview.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";

const { previewCharge, parseTime } = await import("./charge-preview.ts");

// 하루 길이는 시험 대상에서 가져오지 않고 따로 둔다 — 대상의 상수가 틀려도 시험이 잡게(검수 Minor #2)
const DAY_MS = 86_400_000;
const NOW = Date.parse("2026-12-26T03:00:00Z");

test("달력 날짜로도 맞다: 2026-12-26 + 180일 = 2027-06-24, + 365일 = 2027-12-26", () => {
  assert.equal(
    previewCharge(0, null, { credits: 200, validityDays: 180 }, NOW).newExpMs,
    Date.parse("2027-06-24T03:00:00Z")
  );
  assert.equal(
    previewCharge(0, null, { credits: 500, validityDays: 365 }, NOW).newExpMs,
    Date.parse("2027-12-26T03:00:00Z")
  );
});
const BASIC = { credits: 200, validityDays: 180 };
const STARTER = { credits: 100, validityDays: 90 };
const iso = (ms: number) => new Date(ms).toISOString();

test("유효한 크레딧이 있으면 더하고, 만료일은 새 유효기간으로 늘어난다", () => {
  const p = previewCharge(563, iso(NOW + 40 * DAY_MS), BASIC, NOW);
  assert.equal(p.expired, false);
  assert.equal(p.newCredits, 763);
  assert.equal(p.newExpMs, NOW + 180 * DAY_MS);
  assert.equal(p.carried, 563);
  assert.equal(p.keepsExpiry, false);
});

test("이미 만료됐으면 새 충전분만 남고, 만료일은 오늘 + 유효기간", () => {
  const p = previewCharge(563, iso(NOW - 2 * DAY_MS), BASIC, NOW);
  assert.equal(p.expired, true);
  assert.equal(p.newCredits, 200);
  assert.equal(p.newExpMs, NOW + 180 * DAY_MS);
  assert.equal(p.carried, 0);
  assert.equal(p.keepsExpiry, false);
});

test("지금 만료일이 더 늦으면 그대로 유지된다(greatest)", () => {
  const later = NOW + 300 * DAY_MS;
  const p = previewCharge(300, iso(later), STARTER, NOW);
  assert.equal(p.newCredits, 400);
  assert.equal(p.newExpMs, later);
  assert.equal(p.keepsExpiry, true);
  assert.equal(p.carried, 300);
});

test("만료일이 새 유효기간과 정확히 같으면 '그대로'로 본다", () => {
  const same = NOW + 90 * DAY_MS;
  const p = previewCharge(10, iso(same), STARTER, NOW);
  assert.equal(p.newExpMs, same);
  assert.equal(p.keepsExpiry, true);
});

test("만료 시각과 지금이 같은 순간이면 아직 유효(DB는 expires_at < now 일 때만 만료)", () => {
  const p = previewCharge(50, iso(NOW), STARTER, NOW);
  assert.equal(p.expired, false);
  assert.equal(p.newCredits, 150);
});

test("크레딧 0이면 넘어가는 크레딧 없음", () => {
  const p = previewCharge(0, iso(NOW + 3 * DAY_MS), BASIC, NOW);
  assert.equal(p.newCredits, 200);
  assert.equal(p.carried, 0);
});

test("만료일이 없으면(coalesce → now) 오늘 + 유효기간으로 정해진다", () => {
  const p = previewCharge(50, null, BASIC, NOW);
  assert.equal(p.expired, false);
  assert.equal(p.newCredits, 250);
  assert.equal(p.newExpMs, NOW + 180 * DAY_MS);
  assert.equal(p.keepsExpiry, false);
  assert.equal(p.carried, 50);
  assert.equal(previewCharge(0, null, BASIC, NOW).carried, 0);
});

test("같은 날 몇 시간 먼저 산 경우: 만료일이 몇 시간 늘어날 뿐 '그대로'는 아니다(화면은 날짜로 판단)", () => {
  const boughtThisMorning = NOW - 2 * 60 * 60 * 1000 + 180 * DAY_MS;
  const p = previewCharge(200, iso(boughtThisMorning), BASIC, NOW);
  assert.equal(p.keepsExpiry, false);
  assert.equal(p.newExpMs, NOW + 180 * DAY_MS);
  assert.equal(p.newCredits, 400);
});

test("잘못된 날짜 문자열은 만료일 없음으로 다룬다(화면에 NaN이 나오지 않게)", () => {
  assert.equal(parseTime("not-a-date"), null);
  assert.equal(parseTime(""), null);
  assert.equal(parseTime(undefined), null);
  const p = previewCharge(5, "not-a-date", STARTER, NOW);
  assert.ok(Number.isFinite(p.newExpMs));
  assert.equal(p.newExpMs, NOW + 90 * DAY_MS);
});
