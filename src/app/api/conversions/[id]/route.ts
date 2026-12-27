import { getBearerAuthUser } from "@/lib/supabase/auth-helper";
import { createAdminClient } from "@/lib/supabase/admin";
import { NextRequest, NextResponse } from "next/server";

// 변환 상태 업데이트 (완료/실패) — 데스크톱 앱 전용(Bearer).
// 웹 변환은 서버가 센 칸으로만 정산하므로 여기서 완료·실패를 보고할 수 없다(설계서 §3-1-1).
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getBearerAuthUser();
  const { id } = await params;

  if (!user) {
    return NextResponse.json({ error: "인증되지 않았습니다." }, { status: 401 });
  }

  let status: unknown;
  let failedCount: unknown;
  let failedAiCount: unknown;
  try {
    ({ status, failed_count: failedCount, failed_ai_solution_count: failedAiCount } = await request.json());
  } catch {
    return NextResponse.json({ error: "요청 JSON을 읽을 수 없습니다." }, { status: 400 });
  }

  if (typeof status !== "string" || !["completed", "failed"].includes(status)) {
    return NextResponse.json(
      { error: "유효하지 않은 상태입니다. (completed 또는 failed)" },
      { status: 400 }
    );
  }

  const adminClient = createAdminClient();

  const { data: row, error: rowError } = await adminClient
    .from("conversions")
    .select("source, ai_solution_count, ai_solution_credits")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (rowError) {
    console.error("[conversions:PATCH] lookup failed", rowError);
    return NextResponse.json(
      { error: "변환 상태를 업데이트하지 못했습니다." },
      { status: 500 }
    );
  }
  if (row?.source === "web") {
    return NextResponse.json(
      { error: "이미 처리되었거나 찾을 수 없는 변환입니다." },
      { status: 409 }
    );
  }

  // 환불 크레딧 = 실패한 문제·해설 수(1크레딧씩) + 실패한 AI 해설 수 × 그 변환의 AI 해설 단가.
  // 단가는 차감 때 기록된 값(ai_solution_credits / ai_solution_count)을 쓴다 — 기념가가
  // 변환 도중 끝나도 차감한 만큼만 돌려준다 (D-037).
  let refundCredits =
    typeof failedCount === "number" && Number.isFinite(failedCount) && failedCount > 0
      ? Math.floor(failedCount)
      : 0;
  if (
    status === "completed" &&
    typeof failedAiCount === "number" &&
    Number.isFinite(failedAiCount) &&
    failedAiCount > 0
  ) {
    const aiCount = Number(row?.ai_solution_count ?? 0);
    const aiCredits = Number(row?.ai_solution_credits ?? 0);
    if (aiCount > 0 && aiCredits > 0) {
      const perItem = Math.floor(aiCredits / aiCount);
      refundCredits += Math.min(Math.floor(failedAiCount), aiCount) * perItem;
    }
  }

  // 완료 + 환불할 크레딧이 있으면 부분 환불 경로로 처리한다.
  // (started 행 1건만 전환되므로 동시 요청에 의한 이중 환불이 불가능하다.)
  const isPartialRefund = status === "completed" && refundCredits > 0;

  const { data, error } = isPartialRefund
    ? await adminClient.rpc("complete_conversion_with_refund", {
        p_conversion_id: id,
        p_user_id: user.id,
        p_failed_count: refundCredits,
      })
    : await adminClient.rpc("finalize_conversion", {
        p_conversion_id: id,
        p_user_id: user.id,
        p_status: status,
      });

  if (error) {
    console.error("[conversions:PATCH] finalize failed", error);
    return NextResponse.json(
      { error: "변환 상태를 업데이트하지 못했습니다." },
      { status: 500 }
    );
  }

  if (!data?.success) {
    // not_pending: 이미 처리됐거나(중복) 소유자 행이 아니거나 존재하지 않음
    return NextResponse.json(
      { error: "이미 처리되었거나 찾을 수 없는 변환입니다." },
      { status: 409 }
    );
  }

  return NextResponse.json({
    success: true,
    status,
    refunded: data.refunded ?? 0,
  });
}
