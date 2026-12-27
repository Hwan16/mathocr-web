import { createAdminClient } from "@/lib/supabase/admin";
import { sendAdminAlert } from "@/lib/admin-alert";
import type { Plan } from "@/lib/payments";

// ── 승인 성공·지급 실패 주문 복구 (LA-06 잔여) ──
//
// 문제: 나이스 승인(카드 출금)은 성공했는데 크레딧 지급(grant_plan_credits)이
// 실패하면, 웹훅 재전송이라는 안전망은 있지만 그것마저 소진되면 콘솔 로그 외에
// 아무 기록이 남지 않아 "돈은 나갔는데 크레딧이 없는" 주문을 찾을 수 없었다.
//
// 해법: 승인 성공이 확인되는 순간 payment_events에 'approved' 이벤트를 남긴다
// (return·웹훅 양쪽, event_key 멱등). 지급까지 성공하면 payments 테이블에
// pg_transaction_id=tid 행이 생기므로, "approved 이벤트는 있는데 payments 행이
// 없는 tid" = 미지급 주문이다. 관리자 화면이 이 목록을 보여주고 재지급한다.
//
// 원칙:
//  - 기록은 전부 fail-open — 이벤트 기록 실패가 결제·지급 흐름을 막으면 안 된다.
//    (기록이 없어도 기존 안전망(웹훅 500 재전송)은 그대로 동작한다)
//    fail-open 경로의 DB 호출은 짧은 timeout으로 무응답 시 응답 지연도 막는다.
//  - 승인 이벤트에는 승인 시점의 플랜 구성(credits·validity_days·price)을
//    스냅샷으로 저장한다 — 이후 플랜 구성이 바뀌어도 재지급은 결제 당시 조건을
//    따른다(현재 구성으로 오지급 방지, 72.1 P1-3).
//  - 지급 실패는 grant_failed 이벤트로 남기고 관리자 메일 경보를 보낸다.
//    이벤트 생성과 메일 발송은 분리(72.1 P1-4): 발송 성공 시 raw.alert_sent_at을
//    기록하고, 발송이 실패했다면 웹훅 재전송 등으로 다시 이 경로에 들어올 때
//    재시도한다 — 이벤트는 있는데 경보만 0회로 끝나는 창을 줄인다.

// fail-open 기록 경로 전용 timeout — 본 결제 흐름을 오래 붙잡지 않기 위한 값.
const RECORD_TIMEOUT_MS = 5000;

type OrderInfo = {
  tid: string;
  orderId: string;
  amount: number;
};

// 승인 시점의 플랜 구성 스냅샷 — 재지급의 단일 근거.
export type PlanSnapshot = {
  plan_id: string;
  plan_name: string;
  credits: number;
  validity_days: number;
  price: number;
};

// price 는 '지금 요금'이 아니라 '실제로 낸 금액'이다 — 가격을 바꾼 뒤에 옛 가격 결제를 기록해도
// 이벤트 금액과 같아야 관리자 복구가 거절하지 않는다(D-072).
export function toPlanSnapshot(plan: Plan, paidAmount: number): PlanSnapshot {
  return {
    plan_id: plan.id,
    plan_name: plan.name,
    credits: plan.credits,
    validity_days: plan.validityDays,
    price: paidAmount,
  };
}

async function upsertEvent(
  eventKey: string,
  eventType: string,
  info: OrderInfo,
  raw: Record<string, unknown>
): Promise<{ isNew: boolean }> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("payment_events")
    .upsert(
      {
        event_key: eventKey,
        event_type: eventType,
        tid: info.tid,
        order_id: info.orderId,
        amount: String(info.amount),
        // 이 이벤트는 서명 검증을 통과한 흐름(return 인증 서명·웹훅 서명)에서만
        // 기록되므로 true — 취소 웹훅의 위조 판별 필드와 의미를 맞춘다.
        signature_valid: true,
        raw,
      },
      { onConflict: "event_key", ignoreDuplicates: true }
    )
    .select("id")
    .abortSignal(AbortSignal.timeout(RECORD_TIMEOUT_MS));
  if (error) throw new Error(error.message);
  return { isNew: (data?.length ?? 0) > 0 };
}

// 승인 성공 기록 — return 라우트(승인 API 성공 직후)와 웹훅(paid 통보)이 호출.
// 같은 tid는 한 번만 저장된다.
export async function recordApprovedEvent(
  source: "nice_return" | "nice_webhook",
  info: OrderInfo,
  plan: Plan
): Promise<void> {
  try {
    await upsertEvent(`${info.tid}:approved`, "approved", info, {
      source,
      plan_snapshot: toPlanSnapshot(plan, info.amount),
    });
  } catch (e) {
    console.warn(
      "[payment-recovery] approved 이벤트 기록 실패 (흐름은 계속):",
      e instanceof Error ? e.message : String(e)
    );
  }
}

// 승인 결과 불명 기록 — return 라우트에서 승인 API가 답하지 않았을 때(시간 초과·연결 끊김·
// 응답 해석 불가). 관리자 메일이 유실돼도 DB에 tid·주문·플랜 흔적이 남도록 한다
// (2026-12-03 묶음 S 리뷰 M-2). 'approved'가 아니므로 관리자 재지급 대상 조회
// (event_type in approved·grant_failed)에는 섞이지 않는다 — 실제 승인 여부는 나이스에서 확인.
export async function recordApprovalPendingEvent(
  info: OrderInfo,
  plan: Plan
): Promise<void> {
  try {
    await upsertEvent(`${info.tid}:approval_pending`, "approval_pending", info, {
      source: "nice_return",
      plan_snapshot: toPlanSnapshot(plan, info.amount),
    });
  } catch (e) {
    console.warn(
      "[payment-recovery] approval_pending 이벤트 기록 실패 (흐름은 계속):",
      e instanceof Error ? e.message : String(e)
    );
  }
}

// grant_failed 경보 메일 발송 + 성공 시 raw.alert_sent_at 마킹.
// 마킹 실패는 무시한다(다음 재시도에서 메일이 한 번 더 갈 뿐 — 누락보다 낫다).
async function sendGrantFailureAlert(
  eventKey: string,
  info: OrderInfo,
  source: string,
  detail: string,
  currentRaw: Record<string, unknown>
): Promise<void> {
  const sent = await sendAdminAlert(
    "[MathOCR 결제] ⚠️ 결제 승인됐는데 크레딧 지급 실패 — 복구 필요",
    `<p>카드 결제는 <strong>승인 완료</strong>됐지만 크레딧 지급이 실패했습니다.</p>
<p>주문: <strong>${info.orderId}</strong><br/>거래(tid): ${info.tid}<br/>
금액: ${info.amount.toLocaleString()}원<br/>실패 사유: ${detail}<br/>경로: ${source}</p>
<p>웹훅 재전송이 자동 재시도하지만, 계속 실패하면 <strong>관리자 페이지 상단의
"지급 대기 결제" 알림</strong>에서 [크레딧 재지급] 버튼으로 복구하세요.
(재지급은 거래 ID 기준 멱등 — 이미 지급됐다면 중복 지급되지 않습니다)</p>`
  );
  if (!sent) return;
  const admin = createAdminClient();
  const { error } = await admin
    .from("payment_events")
    .update({ raw: { ...currentRaw, alert_sent_at: new Date().toISOString() } })
    .eq("event_key", eventKey)
    .abortSignal(AbortSignal.timeout(RECORD_TIMEOUT_MS));
  if (error) {
    console.warn("[payment-recovery] alert_sent_at 마킹 실패:", error.message);
  }
}

// 지급 실패 기록 + 관리자 경보 — 돈은 나갔는데 크레딧이 안 간 상태.
// 경보는 발송 성공(alert_sent_at) 전까지는 재진입 때마다 재시도한다.
export async function recordGrantFailure(
  source: "nice_return" | "nice_webhook",
  info: OrderInfo,
  detail: string,
  plan: Plan
): Promise<void> {
  const eventKey = `${info.tid}:grant_failed`;
  try {
    const rawPayload: Record<string, unknown> = {
      source,
      detail,
      plan_snapshot: toPlanSnapshot(plan, info.amount),
    };
    const { isNew } = await upsertEvent(
      eventKey,
      "grant_failed",
      info,
      rawPayload
    );
    if (isNew) {
      await sendGrantFailureAlert(eventKey, info, source, detail, rawPayload);
      return;
    }
    // 이미 있는 이벤트(웹훅 재전송 등) — 경보가 아직 안 나갔으면 재시도
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("payment_events")
      .select("raw")
      .eq("event_key", eventKey)
      .abortSignal(AbortSignal.timeout(RECORD_TIMEOUT_MS))
      .maybeSingle();
    if (error) throw new Error(error.message);
    const existingRaw = (data?.raw ?? {}) as Record<string, unknown>;
    if (!existingRaw.alert_sent_at) {
      await sendGrantFailureAlert(eventKey, info, source, detail, existingRaw);
    }
  } catch (e) {
    console.warn(
      "[payment-recovery] grant_failed 이벤트 기록 실패 (흐름은 계속):",
      e instanceof Error ? e.message : String(e)
    );
  }
}
