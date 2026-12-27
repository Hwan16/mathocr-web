// 머리줄 크레딧 칸의 유효기간 — 데스크톱 앱과 같은 규칙인지.
// node --experimental-strip-types --test src/lib/web-convert/credit-expiry.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { EXPIRY_SOON_DAYS, creditExpiry } from "./credit-expiry.ts";

/** 2026-12-28 12:00 한국 시간 */
const NOW = Date.parse("2026-12-28T12:00:00+09:00");

test("평소: 날짜와 남은 날수, 회색", () => {
  assert.deepEqual(creditExpiry("2027-01-31T00:00:00+09:00", false, NOW), {
    tone: "normal",
    full: "2027. 01. 31까지 (D-34)",
    short: "2027. 1. 31까지",
  });
});

test("7일 이내부터 빨강 — 8일 남으면 아직 회색(앱·만료 안내 메일과 같은 경계)", () => {
  assert.equal(EXPIRY_SOON_DAYS, 7);
  assert.equal(creditExpiry("2027-01-05T09:00:00+09:00", false, NOW)?.tone, "normal");
  const soon = creditExpiry("2027-01-04T09:00:00+09:00", false, NOW);
  assert.equal(soon?.tone, "soon");
  assert.equal(soon?.full, "2027. 01. 04까지 (D-7)");
  assert.equal(creditExpiry("2026-12-29T00:00:00+09:00", false, NOW)?.full, "2026. 12. 29까지 (D-1)");
  // 메일 기준이 바뀌면 여기서 걸린다
  const cron = readFileSync(new URL("../../app/api/cron/expiry-reminder/route.ts", import.meta.url), "utf8");
  assert.match(cron, new RegExp(`REMIND_BEFORE_DAYS = ${EXPIRY_SOON_DAYS};`));
});

test("오늘 끝나지만 아직 쓸 수 있으면 '오늘 만료', 시각이 지났으면 '만료됨'", () => {
  assert.deepEqual(creditExpiry("2026-12-28T23:59:59+09:00", false, NOW), {
    tone: "expired",
    full: "2026. 12. 28 (오늘 만료)",
    short: "오늘 만료",
  });
  assert.equal(creditExpiry("2026-12-28T09:00:00+09:00", false, NOW)?.full, "2026. 12. 28 (만료됨)");
});

test("만료: 날짜와 '만료됨' — 서버가 만료라고 하면 이 컴퓨터 시계가 늦어도 만료", () => {
  assert.deepEqual(creditExpiry("2026-12-24T18:57:00+09:00", true, NOW), {
    tone: "expired",
    full: "2026. 12. 24 (만료됨)",
    short: "2026. 12. 24 만료",
  });
  assert.equal(creditExpiry("2027-01-31T00:00:00+09:00", true, NOW)?.tone, "expired");
});

test("서버 시각(UTC)은 한국 날짜로 — 앞 10자리만 자르면 하루 어긋나는 새벽 값", () => {
  assert.equal(creditExpiry("2027-01-30T16:00:00+00:00", false, NOW)?.full, "2027. 01. 31까지 (D-34)");
  assert.equal(creditExpiry("2027-01-30T16:00:00Z", false, NOW)?.short, "2027. 1. 31까지");
  // 한국 자정 직후에 봐도 남은 날수는 한국 날짜로 센다(UTC 로는 아직 전날)
  assert.equal(creditExpiry("2027-01-31T00:00:00+09:00", false, Date.parse("2026-12-28T00:30:00+09:00"))?.full, "2027. 01. 31까지 (D-34)");
});

test("기한 없음은 무제한, 읽을 수 없는 값은 줄을 뺀다", () => {
  assert.deepEqual(creditExpiry(null, false, NOW), { tone: "normal", full: "기간 무제한", short: "기간 무제한" });
  assert.equal(creditExpiry("내일", false, NOW), null);
  assert.equal(creditExpiry("", false, NOW), null);
});

test("화면 연결: 서버가 준 유효기간이 머리줄까지 간다", () => {
  const app = readFileSync(new URL("../../app/convert/ConvertApp.tsx", import.meta.url), "utf8");
  assert.match(app, /expiry=\{me\?\.status === "ok" \? creditExpiry\(me\.me\.expires_at, me\.me\.expired\) : null\}/);
  const header = readFileSync(new URL("../../components/convert/ConvertHeader.tsx", import.meta.url), "utf8");
  assert.ok(header.includes("{expiry.full}") && header.includes("{expiry.short}"), "PC·휴대폰 둘 다");
});
