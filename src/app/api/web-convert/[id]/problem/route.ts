// 웹 변환 문제 1개 인식(설계서 §2-3·§2-4).
// AI 호출은 '시작된 변환'의 '그 칸·그 이미지'에만 붙는다 — begin_web_item 이 지문·시도 수를 확인하고,
// 결과는 record_web_item 이 이번 시도를 셈에 넣었을 때만 돌려준다.
// 순서: Origin → 로그인 → 본문 검증 → 분당 → 비상 스위치(env) → (무료 변환) 웹 무료 비용 상한
//       → 사용자 하루 호출 → 공급자 비용 상한 → 지문 → begin → 파이프라인 → (finally) record
//       → (그만두기 중 마지막 칸이면) 정산 → 응답

import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

import { checkAndCountUserCall, isDailyCostBlocked, isWebFreeCostBlocked } from "@/lib/ocr-guard";
import { checkRateLimit } from "@/lib/rate-limit";
import { isWebConvertKilledByEnv } from "@/lib/service-flags";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCookieAuthUser } from "@/lib/supabase/cookie-auth";
import {
  WEB_MAX_AGE_MINUTES,
  WEB_MAX_ATTEMPTS,
  WEB_PROBLEM_DEADLINE_MS,
  WEB_RATE_PROBLEM,
  WEB_RATE_WINDOW_MS,
  WEB_RUNNING_GRACE_SECONDS,
} from "@/lib/web-convert/limits";
import { isAllowedWebOrigin } from "@/lib/web-convert/origin";
import { isAdminAccount } from "@/lib/web-convert/server/account";
import {
  UUID_RE,
  WEB_MESSAGES,
  checkWebImage,
  isRecord,
  readJson,
  webError,
} from "@/lib/web-convert/server/http";
import { callWebRpc, type BeginWebItemError, type RecordWebItemResult } from "@/lib/web-convert/server/rpc-types";
import { runProblem, type CostMeter, type ProblemOutcome } from "@/lib/web-convert/server/run-problem";
import { settleWebConversion } from "@/lib/web-convert/server/settle";

export const maxDuration = 120;

const ALLOWED_TYPES = ["image/png", "image/jpeg"] as const;

const CONFLICT_MESSAGES: Record<Exclude<BeginWebItemError, "not_found"> | "stale_attempt", string> = {
  cancelling: "그만두는 중이라 새 문제를 시작할 수 없습니다.",
  already_settled: "이미 정산이 끝난 변환입니다.",
  not_active: "시작한 지 오래된 변환입니다. 새로 시작해주세요.",
  bad_index: WEB_MESSAGES.badBody,
  image_mismatch: "시작할 때와 다른 이미지입니다.",
  already_ok: "이미 처리한 문제입니다.",
  already_running: "처리 중인 문제입니다. 잠시 후 다시 시도해주세요.",
  attempts_exhausted: "이 문제는 더 시도할 수 없습니다.",
  not_retryable: "이 문제는 다시 시도할 수 없습니다.",
  stale_attempt: "이 시도는 더 새로운 시도로 바뀌었습니다.",
};

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const requestStartedAt = Date.now();
  if (!isAllowedWebOrigin(request.headers)) return webError(403, "origin", WEB_MESSAGES.origin);
  const user = await getCookieAuthUser();
  if (!user) return webError(401, "unauthorized", WEB_MESSAGES.unauthorized);
  const { id } = await params;
  if (!UUID_RE.test(id)) return webError(404, "not_found", WEB_MESSAGES.notFound);

  const body = await readJson(request);
  if (!isRecord(body) || !Number.isInteger(body.idx) || (body.idx as number) < 0 || (body.idx as number) >= 1000) {
    return webError(400, "bad_body", WEB_MESSAGES.badBody);
  }
  const idx = body.idx as number;
  const image = checkWebImage(body.image, ALLOWED_TYPES);
  if (!image.ok) {
    return image.status === 413
      ? webError(413, "too_large", WEB_MESSAGES.tooLarge)
      : webError(400, "bad_body", WEB_MESSAGES.badBody);
  }

  const rate = await checkRateLimit(`web:problem:${user.id}`, WEB_RATE_PROBLEM, WEB_RATE_WINDOW_MS);
  if (!rate.allowed) {
    return webError(429, "rate", WEB_MESSAGES.rate, {}, { "Retry-After": String(rate.retryAfter) });
  }
  // 환경변수 비상 스위치는 진행 중인 변환의 AI 호출도 멈춘다(DB 플래그는 새 시작만 막는다).
  // 마무리(/finish)는 막지 않으므로 남은 문제는 돌려받는다. 관리자는 확인용으로 통과.
  if (isWebConvertKilledByEnv() && !(await isAdminAccount(user.id))) {
    return webError(403, "disabled", WEB_MESSAGES.disabled);
  }
  const admin = createAdminClient();
  // 웹 무료 하루 비용 상한 — 미리 시작해 둔 무료 변환이 상한을 넘겨 공용 상한까지 쓰지 못하게.
  // 상한에 닿지 않은 평소에는 DB 를 보지 않는다. begin 앞이라 막혀도 시도 횟수를 쓰지 않는다.
  if (await isWebFreeCostBlocked()) {
    const { data, error } = await admin
      .from("conversions")
      .select("web_free_reserved")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) {
      console.error("[web-convert/problem] free check failed", { conversion_id: id, error: error.message });
      return webError(503, "paid_check_failed", WEB_MESSAGES.paidCheckFailed);
    }
    // 없는 변환은 begin 이 not_found 로 답한다
    if (data && data.web_free_reserved > 0) {
      return webError(503, "web_free_cost_cap", WEB_MESSAGES.webFreeCostCap);
    }
  }
  // 사용자 하루 호출 상한 — 앱과 같은 카운터(문제 1개 = Mathpix 1 + Claude 1)
  for (const provider of ["mathpix", "claude"] as const) {
    if (!(await checkAndCountUserCall(provider, user.id)).allowed) {
      return webError(429, "daily_calls", "오늘 처리 가능한 횟수를 초과했습니다. 내일 다시 시도해주세요.");
    }
  }
  for (const provider of ["claude", "mathpix"] as const) {
    if ((await isDailyCostBlocked(provider)).blocked) return webError(503, "cost_cap", WEB_MESSAGES.costCap);
  }

  // 지문은 받은 바이트 그대로, AI 에는 그 바이트를 다시 인코딩한 값을 보낸다
  const sha256 = createHash("sha256").update(image.bytes).digest("hex");
  const begin = await callWebRpc(admin, "begin_web_item", {
    p_conversion_id: id,
    p_user_id: user.id,
    p_idx: idx,
    p_image_sha256: sha256,
    p_max_attempts: WEB_MAX_ATTEMPTS,
    p_max_age_minutes: WEB_MAX_AGE_MINUTES,
    p_running_grace_seconds: WEB_RUNNING_GRACE_SECONDS,
  });
  if (begin.error !== null) {
    console.error("[web-convert/problem] begin failed", { error: begin.error });
    return webError(500, "begin_failed", WEB_MESSAGES.serverError);
  }
  if (!begin.data.allowed) {
    const reason = begin.data.error;
    return reason === "not_found"
      ? webError(404, "not_found", WEB_MESSAGES.notFound)
      : webError(409, reason, CONFLICT_MESSAGES[reason]);
  }
  const { attempt, is_free: isFree } = begin.data;

  const meter: CostMeter = { usd: 0 };
  let outcome: ProblemOutcome | null = null;
  let recorded: { data: RecordWebItemResult; error: null } | { data: null; error: string };
  try {
    outcome = await runProblem({
      userId: user.id,
      conversionId: id,
      idx,
      mediaType: image.mediaType,
      imageBase64: image.bytes.toString("base64"),
      isFree,
      deadlineAt: requestStartedAt + WEB_PROBLEM_DEADLINE_MS,
      // 그만두는 중이거나 이미 정산됐으면 true. 조회 실패는 계속 진행(기록 단계가 다시 거른다)
      isCancelling: async () => {
        const { data } = await admin
          .from("conversions")
          .select("status")
          .eq("id", id)
          .eq("user_id", user.id)
          .maybeSingle();
        return data !== null && data.status !== "started";
      },
      meter,
    });
  } finally {
    // 어떤 오류로 끝나도 칸을 'running' 에 두지 않는다
    recorded = await callWebRpc(admin, "record_web_item", {
      p_conversion_id: id,
      p_user_id: user.id,
      p_idx: idx,
      p_attempt: attempt,
      p_ok: outcome?.ok === true,
      p_error_code: outcome ? (outcome.ok ? null : outcome.errorCode) : "internal",
      p_cost_usd: Number(meter.usd.toFixed(6)),
      p_running_grace_seconds: WEB_RUNNING_GRACE_SECONDS,
    });
  }

  // 셈에 들어갔는지 모르는 결과는 내주지 않는다
  if (recorded.error !== null) {
    console.error("[web-convert/problem] record failed", { conversion_id: id, idx, error: recorded.error });
    return webError(500, "record_failed", WEB_MESSAGES.serverError);
  }
  const record = recorded.data;
  if (!record.success) return webError(404, "not_found", WEB_MESSAGES.notFound);
  if (!record.counted) return webError(409, record.error, CONFLICT_MESSAGES[record.error]);

  // 그만두기 중 마지막 칸 — 응답 전에 정산한다(응답 뒤 함수가 멈출 수 있다). 실패하면 cron 이 정산.
  if (record.settle_now) {
    const settled = await settleWebConversion(id, user.id, "cancel");
    if (settled.error !== null) {
      console.error("[web-convert/problem] settle failed", { conversion_id: id, error: settled.error });
    }
  }

  return outcome.ok
    ? NextResponse.json({ status: "ok", idx, problem: outcome.problem })
    : NextResponse.json({
        status: "failed",
        idx,
        reason: outcome.reason,
        retryable: outcome.retryable,
        ...(outcome.providerOutage ? { provider_outage: true } : {}),
      });
}
