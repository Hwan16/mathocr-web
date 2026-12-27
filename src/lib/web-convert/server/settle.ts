// 정산 호출 한 곳 — finish·문제 라우트(그만두기 중 마지막 칸)·cron 두 곳이 함께 쓴다.
// 웹 행은 settle_web_conversion 으로만 정산된다(서버가 센 ok 칸만 차감, 나머지 반환).

import { createAdminClient } from "../../supabase/admin.ts";
import { WEB_RUNNING_GRACE_SECONDS } from "../limits.ts";
import { callWebRpc, type SettleReason } from "./rpc-types.ts";

export function settleWebConversion(conversionId: string, userId: string, reason: SettleReason) {
  return callWebRpc(createAdminClient(), "settle_web_conversion", {
    p_conversion_id: conversionId,
    p_user_id: userId,
    p_reason: reason,
    p_running_grace_seconds: WEB_RUNNING_GRACE_SECONDS,
  });
}
