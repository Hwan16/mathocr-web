import { test } from "node:test";
import assert from "node:assert/strict";
import { computeExtensionTargets, targetsFingerprint, type PaidPayment, type ProfileRow } from "./validity-extend.ts";

const DAYS = { 100: 90, 200: 180, 500: 365 };
const NOW = Date.parse("2026-12-03T12:00:00Z");

function pay(user: string, credits: number, at: string, extra: Partial<PaidPayment> = {}): PaidPayment {
  return { user_id: user, amount: credits * 199, credits_added: credits, status: "completed", created_at: at, ...extra };
}
function prof(id: string, credits: number, exp: string | null, email = `${id}@x.com`): ProfileRow {
  return { id, email, credits, expires_at: exp };
}

test("Starter 결제 회원은 결제일 + 90일로 늘어난다", () => {
  const { targets } = computeExtensionTargets(
    [pay("a", 100, "2026-11-03T00:00:00Z")],
    [prof("a", 25, "2026-12-03T23:00:00Z")],
    NOW,
    DAYS
  );
  assert.equal(targets.length, 1);
  assert.equal(targets[0].new_expires_at, "2027-02-01T00:00:00.000Z");
});

test("결정 시각 전에 만료됐거나 잔액 0이면 대상이 아니다", () => {
  const { targets } = computeExtensionTargets(
    [pay("a", 100, "2026-11-01T00:00:00Z"), pay("b", 100, "2026-11-20T00:00:00Z")],
    [prof("a", 10, "2026-12-01T00:00:00Z"), prof("b", 0, "2026-12-20T00:00:00Z")],
    NOW,
    DAYS
  );
  assert.equal(targets.length, 0);
});

test("결제 이력이 없으면(무료·재지급만) 대상이 아니다", () => {
  const { targets } = computeExtensionTargets(
    [pay("a", 100, "2026-11-01T00:00:00Z", { amount: 0 }), pay("b", 100, "2026-11-01T00:00:00Z", { status: "refunded" })],
    [prof("a", 15, "2026-12-10T00:00:00Z"), prof("b", 15, "2026-12-10T00:00:00Z"), prof("c", 15, "2026-12-10T00:00:00Z")],
    NOW,
    DAYS
  );
  assert.equal(targets.length, 0);
});

test("여러 결제 중 가장 늦은 '결제일 + 새 기간'을 쓰고, 줄어드는 경우는 없다", () => {
  const { targets } = computeExtensionTargets(
    [pay("a", 500, "2026-08-11T00:00:00Z"), pay("a", 100, "2026-11-20T00:00:00Z")],
    [prof("a", 400, "2027-02-07T00:00:00Z")],
    NOW,
    DAYS
  );
  assert.equal(targets[0].new_expires_at, "2027-08-11T00:00:00.000Z");
  assert.equal(targets[0].basis_credits_added, 500);

  const none = computeExtensionTargets(
    [pay("b", 100, "2026-10-01T00:00:00Z")],
    [prof("b", 50, "2027-05-01T00:00:00Z")], // 프로모션 등으로 이미 더 길다
    NOW,
    DAYS
  );
  assert.equal(none.targets.length, 0);
});

test("판별 안 되는 결제(크레딧 수)는 건너뛰고 따로 보고한다", () => {
  const { targets, unknownPlanPayments } = computeExtensionTargets(
    [pay("a", 300, "2026-11-01T00:00:00Z")],
    [prof("a", 100, "2026-12-20T00:00:00Z")],
    NOW,
    DAYS
  );
  assert.equal(targets.length, 0);
  assert.equal(unknownPlanPayments.length, 1);
});

test("지문은 순서와 무관하고 만료일이 바뀌면 달라진다", () => {
  const base = computeExtensionTargets(
    [pay("a", 100, "2026-11-03T00:00:00Z"), pay("b", 200, "2026-10-05T00:00:00Z")],
    [prof("a", 25, "2026-12-20T00:00:00Z"), prof("b", 9, "2026-12-04T00:00:00Z")],
    NOW,
    DAYS
  ).targets;
  assert.equal(targetsFingerprint(base), targetsFingerprint([...base].reverse()));
  const moved = base.map((t) => ({ ...t, current_expires_at: t.user_id === "a" ? "2026-12-21T00:00:00Z" : t.current_expires_at }));
  assert.notEqual(targetsFingerprint(base), targetsFingerprint(moved));
});

test("결정 시각 뒤·실행 전에 만료된 계정은 포함한다(만료 크레딧은 DB 잔액에 남아 있음)", () => {
  const since = Date.parse("2026-12-03T00:00:00+09:00");
  const runAt = Date.parse("2026-12-04T10:00:00+09:00");
  const { targets } = computeExtensionTargets(
    [pay("a", 100, "2026-11-03T18:07:00Z")],
    [prof("a", 25, "2026-12-03T18:07:00Z")], // 12-04 03:07 KST 만료 — 실행보다 먼저
    since,
    DAYS
  );
  assert.equal(targets.length, 1);
  assert.ok(Date.parse(targets[0].new_expires_at) > runAt);
});
