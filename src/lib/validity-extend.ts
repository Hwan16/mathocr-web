// D-062(2026-12-03) 충전 크레딧 유효기간 연장(Starter 30→90 · Basic 60→180 · Pro 180→365)을
// 이미 결제한 회원에게도 1회 적용하기 위한 대상 계산. 순수 함수라 DB 없이 시험한다.
//
// ✅ 실행 완료(2026-12-03 20시대, 연장 13·메일 13). 실행 라우트 `/api/admin/validity-extend`는
// 다시 대상이 생길 수 있어(보상 크레딧으로 잔액이 생긴 옛 결제 회원 등) 실행 뒤 삭제했다
// — 원본은 web 커밋 a9b336d. 이 파일과 메일 본문(validity-extend-mail-2026-12.ts)은
// '어떤 규칙으로 누구에게 무엇을 보냈나'의 기록으로 남긴다. 비슷한 일괄 소급을 다시 만들 땐
// 잔액이 유료 충전분인지(재지급·보상 크레딧이 아닌지)도 대조할 것(재검토 ③ m-2).
//
// 규칙(사용자 12-03 "남은 회원도 늘려 주기"):
//   - 결정 시각(eligibleSinceMs, 2026-12-03 00:00 KST) 뒤에 만료됐거나 아직 남은, 잔액 있는 계정만.
//     결정 뒤 실행 전에 만료된 계정도 포함한다 — 만료 크레딧은 다음 충전 전까지 DB 잔액에 그대로 있고
//     (grant_plan_credits가 충전 때 지움), 결정 당시 살아 있던 크레딧이라 같은 대우가 맞다.
//     그보다 먼저 만료된 크레딧은 되살리지 않는다.
//   - 완료된 유료 결제(status=completed, amount>0)마다 '결제 시각 + 새 기간'을 계산하고,
//     그중 가장 늦은 날과 지금 만료일 중 더 늦은 쪽으로 — 지금 결제했다면 받았을 만료일과 같다
//     (grant_plan_credits의 greatest 규칙). 줄어드는 사람은 없다.
//   - 플랜은 결제 행의 credits_added로 판별(100/200/500). 판별 안 되는 결제는 건너뛰고 보고한다.

export type PaidPayment = {
  user_id: string | null;
  amount: number;
  credits_added: number;
  status: string;
  created_at: string;
};

export type ProfileRow = {
  id: string;
  email: string | null;
  credits: number | null;
  expires_at: string | null;
};

export type ExtensionTarget = {
  user_id: string;
  email: string;
  credits: number;
  current_expires_at: string;
  new_expires_at: string;
  basis_paid_at: string;
  basis_credits_added: number;
};

const DAY_MS = 86_400_000;

export function computeExtensionTargets(
  payments: PaidPayment[],
  profiles: ProfileRow[],
  eligibleSinceMs: number,
  daysByCredits: Record<number, number>
): { targets: ExtensionTarget[]; unknownPlanPayments: PaidPayment[] } {
  const best = new Map<string, { untilMs: number; pay: PaidPayment }>();
  const unknownPlanPayments: PaidPayment[] = [];
  for (const p of payments) {
    if (!p.user_id || p.status !== "completed" || !(p.amount > 0)) continue;
    const days = daysByCredits[p.credits_added];
    const paidMs = Date.parse(p.created_at);
    if (!days || !Number.isFinite(paidMs)) {
      unknownPlanPayments.push(p);
      continue;
    }
    const untilMs = paidMs + days * DAY_MS;
    const cur = best.get(p.user_id);
    if (!cur || untilMs > cur.untilMs) best.set(p.user_id, { untilMs, pay: p });
  }

  const targets: ExtensionTarget[] = [];
  for (const pr of profiles) {
    const b = best.get(pr.id);
    if (!b) continue;
    const email = (pr.email ?? "").trim();
    const expMs = pr.expires_at ? Date.parse(pr.expires_at) : NaN;
    if (!email || !Number.isFinite(expMs) || expMs <= eligibleSinceMs) continue;
    if (!(typeof pr.credits === "number" && pr.credits > 0)) continue;
    if (b.untilMs <= expMs) continue;
    targets.push({
      user_id: pr.id,
      email,
      credits: pr.credits,
      current_expires_at: pr.expires_at as string,
      new_expires_at: new Date(b.untilMs).toISOString(),
      basis_paid_at: b.pay.created_at,
      basis_credits_added: b.pay.credits_added,
    });
  }
  targets.sort((a, b) => a.current_expires_at.localeCompare(b.current_expires_at));
  return { targets, unknownPlanPayments };
}

/** 미리 보기와 실행 사이에 대상이 바뀌면 실행을 막기 위한 지문(순서 무관). */
export function targetsFingerprint(targets: ExtensionTarget[]): string {
  return targets
    .map((t) => `${t.user_id}:${t.current_expires_at}:${t.new_expires_at}`)
    .sort()
    .join("|");
}
