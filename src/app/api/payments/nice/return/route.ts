import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseOrderId } from "@/lib/payments";
import { isKnownPlanPrice } from "@/lib/plans";
import { sendAdminAlert } from "@/lib/admin-alert";
import { escapeHtml } from "@/lib/provider-outage";
import { isPaymentsKilled } from "@/lib/service-flags";
import {
  recordApprovalPendingEvent,
  recordApprovedEvent,
  recordGrantFailure,
} from "@/lib/payment-recovery";
import {
  approvePayment,
  nicepayConfigured,
  verifyAuthSignature,
} from "@/lib/nicepay";

// 나이스페이 결제창(Server 승인) returnUrl — 인증 완료 후 브라우저가 POST로 돌아온다.
//
// 흐름: 서명 검증 → 주문 파싱 → 금액 검증(플랜에서 재계산) → 승인 API → 크레딧 지급(멱등)
//       → 결과 페이지로 303 리다이렉트.
//
// 세션에 의존하지 않는다: 지급 대상은 orderId에 인코딩된 userId로 결정한다(웹훅과 동일).
// 브라우저 최상위 내비게이션 응답이므로 실패도 JSON이 아니라 fail 페이지로 보낸다.
// 지급 단계에서 일시 오류가 나도 웹훅(승인 통보)이 안전망으로 재지급을 시도한다.

// 최악 경로: 승인 API 25초 제한 + 승인 불명 기록(5초) + 관리자 메일(8초) ≈ 38초.
// 플랫폼 기본 제한에 먼저 끊기면 '확인 중' 화면·관리자 메일이 둘 다 사라지므로 명시한다
// (2026-12-03 묶음 S 리뷰 M-1).
export const maxDuration = 60;

// 승인은 됐는데 크레딧 지급이 실패한 경우 — fail 페이지가 '청구되지 않았다'·[다시 시도하기]
// 대신 '결제는 완료' 안내를 띄우게 하는 코드(묶음 S 리뷰 M-3).
const GRANT_PENDING = "GRANT_PENDING";

function redirectTo(
  request: NextRequest,
  path: string,
  params: Record<string, string>
): NextResponse {
  const url = new URL(path, request.nextUrl.origin);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return NextResponse.redirect(url, 303);
}

function fail(request: NextRequest, message: string, code?: string) {
  return redirectTo(request, "/charge/fail", {
    message,
    ...(code ? { code } : {}),
  });
}

export async function POST(request: NextRequest) {
  if (!nicepayConfigured()) {
    return fail(request, "결제 기능이 아직 열리지 않았습니다.");
  }

  // 결제 kill switch (LA-06): 사고 시 관리자가 즉시 신규 승인을 차단한다.
  // 승인 API 호출 전이라 여기서 막히면 카드에서 돈이 빠지지 않는다.
  if (await isPaymentsKilled()) {
    console.error("[payments/nice/return] kill switch 활성 — 승인 차단");
    return fail(
      request,
      "결제가 일시 중단되었습니다. 잠시 후 다시 시도해주세요.",
      "PAYMENTS_PAUSED"
    );
  }

  const form = await request.formData().catch(() => null);
  if (!form) {
    return fail(request, "결제 결과를 읽을 수 없습니다.");
  }
  const get = (key: string): string => {
    const v = form.get(key);
    return typeof v === "string" ? v : "";
  };

  const authResultCode = get("authResultCode");
  const authResultMsg = get("authResultMsg");
  const tid = get("tid");
  const orderId = get("orderId");
  const amountStr = get("amount");
  const authToken = get("authToken");
  const signature = get("signature");

  if (authResultCode !== "0000") {
    return fail(
      request,
      authResultMsg || "결제 인증에 실패했습니다.",
      authResultCode || "AUTH_FAILED"
    );
  }
  if (!tid || !orderId || !amountStr || !authToken || !signature) {
    return fail(request, "결제 정보가 누락되었습니다.");
  }
  if (!verifyAuthSignature({ authToken, amount: amountStr, signature })) {
    console.error(`[payments/nice/return] 서명 검증 실패: order=${orderId}`);
    return fail(request, "결제 정보 검증에 실패했습니다.");
  }

  const parsed = parseOrderId(orderId);
  if (!parsed) {
    return fail(request, "주문번호 형식이 올바르지 않습니다.");
  }
  // 승인은 '지금 가격'만 — 가격을 바꾸기 전에 열어 둔 화면에서 온 그 플랜의 다른 알려진 가격은
  // 승인하지 않고(카드에서 돈이 안 빠짐) 새로 열어 달라고 안내한다(D-072).
  const authAmount = Number(amountStr);
  if (authAmount !== parsed.plan.price) {
    console.error(
      `[payments/nice/return] 금액 불일치: order=${orderId} auth=${amountStr} expected=${parsed.plan.price}`
    );
    return fail(
      request,
      isKnownPlanPrice(parsed.plan.id, authAmount)
        ? "요금이 바뀌었어요. 결제되지 않았으니 충전 화면을 새로 열어 다시 결제해 주세요."
        : "결제 금액이 플랜 가격과 일치하지 않습니다."
    );
  }

  // kill switch 재검사 (LA-06): 최초 검사(라우트 진입) 이후 본문 파싱·서명
  // 검증 사이에 관리자가 차단을 켰을 수 있다. 실제 카드 출금이 일어나는
  // 외부 승인 API 호출 "직전"에 한 번 더 확인해 TOCTOU 창을 좁힌다.
  if (await isPaymentsKilled()) {
    console.error("[payments/nice/return] kill switch 활성(승인 직전) — 승인 차단");
    return fail(
      request,
      "결제가 일시 중단되었습니다. 잠시 후 다시 시도해주세요.",
      "PAYMENTS_PAUSED"
    );
  }

  // 승인 — 금액은 플랜에서 재계산한 값을 보낸다. 인증 금액과 다르면 나이스가 거절한다.
  const payment = await approvePayment(tid, parsed.plan.price);
  if (!payment) {
    // 승인 결과를 모른다(시간 초과·연결 끊김·응답 해석 불가) — 카드 승인이 실제로 됐을 수 있으니
    // '청구되지 않았다'고 안내하지 않는다. 승인이 됐다면 나이스 웹훅이 크레딧을 지급한다.
    // 회원이 [다시 시도]로 이중 결제하지 않게 '확인 중' 화면으로 보낸다(2026-12-03 점검 M3).
    console.error(`[payments/nice/return] 승인 결과 불명: order=${orderId} tid=${tid}`);
    // 메일보다 먼저 DB에 흔적을 남긴다 — 메일이 유실돼도 tid로 추적 가능(fail-open).
    await recordApprovalPendingEvent(
      { tid, orderId, amount: parsed.plan.price },
      parsed.plan
    );
    await sendAdminAlert(
      "[MathOCR 결제] 승인 결과 확인 필요 — 나이스 응답 없음",
      `<p>결제 승인 요청에 나이스가 제때 답하지 않아 결과를 모릅니다.</p>
<p>주문: <strong>${escapeHtml(orderId)}</strong><br/>거래(tid): ${escapeHtml(tid)}<br/>금액: ${parsed.plan.price.toLocaleString()}원</p>
<p>승인이 됐다면 웹훅(승인 통보)이 자동으로 크레딧을 지급합니다. 10분 뒤 나이스 상점관리자에서
승인 여부와 관리자 페이지의 지급 여부를 확인하세요. 회원에게는 '결제 확인 중' 화면이 보였습니다.</p>`
    );
    return redirectTo(request, "/charge/fail", { code: "APPROVAL_PENDING" });
  }
  if (
    payment.resultCode !== "0000" ||
    payment.status !== "paid" ||
    (typeof payment.amount === "number" &&
      payment.amount !== parsed.plan.price)
  ) {
    console.error(
      `[payments/nice/return] 승인 실패: order=${orderId} code=${payment?.resultCode} status=${payment?.status} msg=${payment?.resultMsg}`
    );
    return fail(
      request,
      payment?.resultMsg ?? "결제 승인에 실패했습니다.",
      payment?.resultCode
    );
  }

  // 승인 응답 주문 결속 대조 (LA-06 방어심화): 응답이 요청과 다른 주문·거래를
  // 가리키면 지급하지 않는다 — 엇갈린 응답으로 다른 주문에 오지급되는 것 방지.
  // orderId·tid는 나이스 성공 응답에 항상 포함되므로(공식 명세) 누락도 불일치로
  // 간주해 필수화한다(fail-closed) — 값이 없으면 통과하던 기존 fail-open 제거.
  if (payment.orderId !== orderId || payment.tid !== tid) {
    console.error(
      `[payments/nice/return] 승인 응답 불일치: req order=${orderId} tid=${tid} / resp order=${payment.orderId} tid=${payment.tid}`
    );
    return fail(
      request,
      "결제 승인 응답이 주문 정보와 일치하지 않습니다. 고객센터로 문의해주세요."
    );
  }

  // 승인 확정 기록 (LA-06 복구): 이 시점부터는 카드에서 돈이 빠진 상태다.
  // 아래 지급이 실패하고 웹훅 재전송까지 실패해도 이 이벤트로 미지급 주문을
  // 찾아 관리자 화면에서 재지급할 수 있다. 기록 실패는 흐름을 막지 않는다.
  const orderInfo = { tid, orderId, amount: parsed.plan.price };
  await recordApprovedEvent("nice_return", orderInfo, parsed.plan);

  // 크레딧 지급 (원자적 + 멱등: tid)
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("grant_plan_credits", {
    p_user_id: parsed.userId,
    p_credits: parsed.plan.credits,
    p_validity_days: parsed.plan.validityDays,
    p_amount: parsed.plan.price,
    p_transaction_id: tid,
  });

  if (error) {
    // 결제는 완료 — 지급은 웹훅 재전송이 이어받는다. 회원에겐 '결제는 완료됐어요' 화면.
    // 화면이 읽지 않는 message 쿼리는 붙이지 않는다(APPROVAL_PENDING과 같게, 묶음 S 재검토 S-1).
    console.error("[payments/nice/return] grant 실패:", error.message);
    await recordGrantFailure("nice_return", orderInfo, error.message, parsed.plan);
    return redirectTo(request, "/charge/fail", { code: GRANT_PENDING });
  }

  const result = data as { success?: boolean; error?: string } | null;
  if (result?.success !== true && result?.error !== "duplicate_transaction") {
    console.error(
      "[payments/nice/return] 지급 결과 이상:",
      JSON.stringify(result)
    );
    await recordGrantFailure(
      "nice_return",
      orderInfo,
      `grant 결과 이상: ${JSON.stringify(result)}`,
      parsed.plan
    );
    return redirectTo(request, "/charge/fail", { code: GRANT_PENDING });
  }

  // amount는 성공 페이지의 메타 픽셀 Purchase 이벤트(가치 최적화용)에만 쓰인다 —
  // 지급·검증은 위에서 이미 끝났으므로 URL 값이 조작되어도 크레딧에는 영향 없음.
  // ref = 주문번호의 난수 suffix만 (LA-10): 전체 orderId에는 사용자 UUID가
  // 인코딩돼 있어 URL로 노출하면 브라우저 이력·GA 페이지뷰에 개인 식별자가
  // 남는다. 성공 페이지는 Purchase 중복 방지 키로만 쓰므로 suffix면 충분하다.
  return redirectTo(request, "/charge/success", {
    pg: "nice",
    ref: orderId.slice(orderId.lastIndexOf("_") + 1),
    amount: String(parsed.plan.price),
  });
}
