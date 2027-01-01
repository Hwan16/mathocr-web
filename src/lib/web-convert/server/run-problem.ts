// 문제 1개 서버 파이프라인(설계서 §2-4): Mathpix → (그만두기 확인) → Claude(지시문은 서버가 붙임) → 결과 해석.
//
// 앞단(본문 검증·상한·지문·begin_web_item)과 뒷단(record_web_item·정산·응답)은 라우트 몫이다.
// 이 함수는 예외를 던지지 않고, 실제로 나간 호출의 비용을 meter 에 더하면서 공급자 상한·웹 무료 상한에도 적립한다.
// 문제 이미지와 인식 글은 메모리에서만 쓰고 저장·로그하지 않는다.

import {
  PROBLEM_CLAUDE_ONLY_OCR_TEXT,
  PROBLEM_PROMPT_APP_ORIGINAL,
  PROBLEM_USER_PROMPT_TEMPLATE,
} from "../../ocr-prompts.ts";
import {
  type ClaudeAttempt,
  type ClaudeModel,
  type ClaudeRunResult,
  estimateClaudeCostUsd,
  responsePayload,
  runClaudeCall,
} from "../../ocr-claude.ts";
import {
  APP_PROXY_CLAUDE_TIMEOUTS,
  callAnthropic,
  claudeCallTimeoutMs,
  failedAttemptCostUsd,
  providerOutageDetail,
  rejectedReason,
  resolveClaudeModel,
  usageOf,
} from "../../ocr/claude-call.ts";
import {
  MATHPIX_WEB_TIMEOUT_MS,
  callMathpix,
  classifyMathpixAttempt,
  mathpixCredentialsFromEnv,
} from "../../ocr/mathpix-call.ts";
import { logOcrUsage, mathpixCostPerCallUsd, recordCost, recordWebFreeCost } from "../../ocr-guard.ts";
import { isProviderOutageAttempt } from "../../provider-outage.ts";
import { markProviderOutage } from "../../provider-outage-store.ts";
import { WEB_JSON_RETRY_MIN_REMAINING_MS, WEB_MAX_PROMPT_TEXT_LENGTH } from "../limits.ts";
import { claudeResponseText, isRetryableParseError, parseProblemResponse } from "../parse-problem.ts";
import type { WebProblem } from "../types.ts";

/** 칸(web_convert_items.error_code)에 남기는 코드 — 코드만 남기고 내용은 남기지 않는다 */
export type ItemErrorCode = "service" | "service_outage" | "unreadable" | "cancelled" | "internal";

export type ProblemFailure = {
  ok: false;
  errorCode: ItemErrorCode;
  /** 화면에 돌려주는 분류(앱 classify_ocr_failure 의 3종) */
  reason: "service" | "unreadable" | "auth";
  retryable: boolean;
  providerOutage: boolean;
};

export type ProblemOutcome = { ok: true; problem: WebProblem } | ProblemFailure;

/** 이번 시도에 실제로 나간 비용 합계 — 예외가 나도 부르는 쪽이 읽을 수 있게 객체로 둔다 */
export type CostMeter = { usd: number };

export type RunProblemInput = {
  userId: string;
  conversionId: string;
  idx: number;
  mediaType: string;
  /** 지문을 잰 바이트를 다시 인코딩한 값 */
  imageBase64: string;
  /** 웹 무료 비용 카운터 적립 대상(begin_web_item 의 is_free) */
  isFree: boolean;
  /** 서버 마감 시각(Date.now() 기준) */
  deadlineAt: number;
  /** 변환이 'cancelling' 인지 — 비싼 호출 직전에 확인한다 */
  isCancelling: () => Promise<boolean>;
  meter: CostMeter;
};

const MAX_TOKENS = 4096; // 앱의 문제 인식 요청과 같다(서버가 5.5 에는 더 크게 올려 보낸다)

// 앱 통로와 같은 상한(5.5 40초 · 4.6 폴백은 Claude 시작부터 57초). 앱에 없는 '4.6 단독' 상한도 둔다 —
// 웹은 서버 마감이 있어 상한 없는 호출을 두지 않는다.
const WEB_CLAUDE_TIMEOUTS = {
  ...APP_PROXY_CLAUDE_TIMEOUTS,
  legacyMs: APP_PROXY_CLAUDE_TIMEOUTS.fallbackDeadlineMs,
};

/** 요청 1건이 부를 수 있는 Claude 호출 수 — 5.5 뒤에 '4.6 폴백'이나 '글이 깨져 한 번 더' 중 하나만 */
const WEB_MAX_CLAUDE_CALLS = 2;

// 부르지 않고 넘긴 시도의 표시(남은 시간 없음 / 호출 몫 소진) — 비용·사용 로그에 넣지 않는다
const NO_TIME_ERROR = "no_time_left";
const CALL_BUDGET_ERROR = "call_budget_spent";

const skippedAttempt = (type: string): ClaudeAttempt => ({
  ok: false,
  status: 500,
  data: { error: { type } },
  durationMs: 0,
});

function skippedReason(attempt: ClaudeAttempt): typeof NO_TIME_ERROR | typeof CALL_BUDGET_ERROR | null {
  const type = (attempt.data.error as { type?: unknown } | undefined)?.type;
  return type === NO_TIME_ERROR || type === CALL_BUDGET_ERROR ? type : null;
}

function failure(
  errorCode: ItemErrorCode,
  reason: ProblemFailure["reason"],
  retryable: boolean,
  providerOutage = false
): ProblemFailure {
  return { ok: false, errorCode, reason, retryable, providerOutage };
}

/** 공급자 HTTP 상태 → 화면 분류. 401·403 은 우리 키·권한 문제라 회원 로그인 만료로 보지 않는다. */
function failureForStatus(status: number): ProblemFailure {
  if (status === 429 || status >= 500) return failure("service", "service", true);
  if (status === 401 || status === 403) return failure("service", "service", false);
  return failure("unreadable", "unreadable", false);
}

export async function runProblem(input: RunProblemInput): Promise<ProblemOutcome> {
  try {
    return await recognize(input);
  } catch (error) {
    console.error("[web-convert] problem pipeline failed", {
      conversion_id: input.conversionId,
      idx: input.idx,
      error: error instanceof Error ? error.message : String(error),
    });
    return failure("internal", "service", true);
  }
}

async function recognize(input: RunProblemInput): Promise<ProblemOutcome> {
  const remaining = () => input.deadlineAt - Date.now();
  const spend = async (provider: "mathpix" | "claude", usd: number) => {
    if (!(usd > 0)) return;
    input.meter.usd += usd;
    await recordCost(provider, usd);
    if (input.isFree) await recordWebFreeCost(usd);
  };
  const logBase = { user_id: input.userId, source: "web" as const, conversion_id: input.conversionId };

  // 0) Claude 설정 — 틀렸으면 돈 드는 호출 전에 멈춘다. 다시 보내도 같으므로 재시도 불가.
  const apiKey = process.env.ANTHROPIC_API_KEY;
  let model: ClaudeModel;
  try {
    if (!apiKey) throw new Error("Anthropic 키가 설정되지 않았습니다.");
    model = resolveClaudeModel();
  } catch (error) {
    console.error("[web-convert] Claude 설정 오류", { error: error instanceof Error ? error.message : String(error) });
    return failure("internal", "service", false);
  }

  // 1) Mathpix — 재시도 가능한 실패면 앱처럼 Claude 단독, 재시도 불가면 이 문제는 실패
  let ocrText = PROBLEM_CLAUDE_ONLY_OCR_TEXT;
  const credentials = mathpixCredentialsFromEnv();
  if (!credentials) {
    // 앱 통로라면 500 → 재시도 뒤 Claude 단독
    console.error("[web-convert] Mathpix 키가 설정되지 않았습니다.");
  } else {
    const timeoutMs = Math.min(MATHPIX_WEB_TIMEOUT_MS, remaining());
    if (!(timeoutMs > 0)) return failure("service", "service", true);
    const attempt = await callMathpix(
      credentials,
      { src: `data:${input.mediaType};base64,${input.imageBase64}`, formats: ["text"] },
      { timeoutMs }
    );
    // 응답을 받은 200 은 과금된다(본문이 깨졌어도)
    const billed =
      (attempt.kind === "response" && attempt.ok) || (attempt.kind === "unreadable_body" && attempt.status === 200);
    const costUsd = billed ? mathpixCostPerCallUsd() : 0;
    await spend("mathpix", costUsd);
    const outcome = classifyMathpixAttempt(attempt);
    logOcrUsage({
      provider: "mathpix",
      ...logBase,
      ok: outcome.ok,
      status: attempt.kind === "transport_error" ? 0 : attempt.status,
      duration_ms: attempt.durationMs,
      est_cost_usd: costUsd,
      ...(outcome.ok ? {} : { blocked_reason: outcome.reason }),
    });
    if (outcome.ok) {
      ocrText = outcome.text;
    } else if (!outcome.retryable) {
      return failureForStatus(attempt.kind === "response" ? attempt.status : 400);
    }
  }

  // 2) 그만두기 중이면 비싼 호출을 쓰지 않는다
  if (await input.isCancelling()) return failure("cancelled", "service", false);

  // 3) Claude — 지시문은 서버가 붙인다(5.5 + 서버 완성본, 4.6 폴백의 system 은 앱 원문)
  // 앱 str.format 과 같은 결과(자리표시는 하나뿐 — 생성 스크립트가 확인). replace 의 '$' 해석을 피해 split/join.
  const userText = PROBLEM_USER_PROMPT_TEMPLATE.split("{ocr_text}").join(ocrText);
  if (userText.length > WEB_MAX_PROMPT_TEXT_LENGTH) return failure("unreadable", "unreadable", false);
  const messages = [
    {
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: input.mediaType, data: input.imageBase64 } },
        { type: "text", text: userText },
      ],
    },
  ];

  let claudeCalls = 0;
  for (let round = 1; ; round++) {
    if (!(remaining() > 0)) return failure("service", "service", true);

    const startedAt = Date.now();
    let callCount = 0;
    const run: ClaudeRunResult = await runClaudeCall(
      {
        configuredModel: model,
        prompt: { kind: "problem", current: true },
        system: PROBLEM_PROMPT_APP_ORIGINAL,
        messages,
        maxTokens: MAX_TOKENS,
      },
      async (plan): Promise<ClaudeAttempt> => {
        const cap =
          claudeCallTimeoutMs(plan, callCount++ > 0, Date.now() - startedAt, WEB_CLAUDE_TIMEOUTS) ??
          WEB_CLAUDE_TIMEOUTS.legacyMs;
        const timeoutMs = Math.min(cap, remaining());
        // 남은 시간이 없으면 부르지 않는다(0 이하의 상한은 호출 함수에서 '상한 없음'이 된다)
        if (!(timeoutMs > 0)) return skippedAttempt(NO_TIME_ERROR);
        if (claudeCalls >= WEB_MAX_CLAUDE_CALLS) return skippedAttempt(CALL_BUDGET_ERROR);
        claudeCalls++;
        return callAnthropic(apiKey, plan, timeoutMs);
      }
    );
    const skipped = skippedReason(run.attempt);

    // 비용: 응답을 받은 모든 호출(5.5 실패분·폴백·JSON 재시도 전의 첫 호출까지)
    if (run.failed) {
      const failedCostUsd = failedAttemptCostUsd(run.failed);
      await spend("claude", failedCostUsd);
      logOcrUsage({
        provider: "claude",
        ...logBase,
        ok: false,
        status: run.failed.attempt.status,
        duration_ms: run.failed.attempt.durationMs,
        model: run.failed.plan.model,
        est_cost_usd: Number(failedCostUsd.toFixed(6)),
        blocked_reason: `fallback:${run.failed.reason}`,
        provider_message: rejectedReason(run.failed.attempt),
      });
    }
    const usage = run.attempt.ok ? usageOf(run.attempt.data) : {};
    const costUsd = run.attempt.ok ? estimateClaudeCostUsd(usage, run.plan.model) : 0;
    await spend("claude", costUsd);
    if (!skipped) {
      logOcrUsage({
        provider: "claude",
        ...logBase,
        ok: run.attempt.ok,
        status: run.attempt.status,
        duration_ms: run.attempt.durationMs,
        model: run.plan.model,
        fallback_from: run.failed?.plan.model,
        provider_message: rejectedReason(run.attempt),
        est_cost_usd: Number(costUsd.toFixed(6)),
        input_tokens: usage.input_tokens ?? 0,
        output_tokens: usage.output_tokens ?? 0,
        cache_read_tokens: usage.cache_read_input_tokens ?? 0,
      });
    }

    if (!run.attempt.ok) {
      // 폴백을 부르지 않았으면 앞선 5.5 시도로 판정한다
      const judged = skipped ? run.failed?.attempt : run.attempt;
      if (judged && isProviderOutageAttempt(judged)) {
        // D-059: 장애 시작을 남겨 cron 이 복구를 확인하게 한다
        await markProviderOutage(
          providerOutageDetail(skipped && run.failed ? { plan: run.failed.plan, attempt: run.failed.attempt } : run)
        );
        return failure("service_outage", "service", true, true);
      }
      if (skipped === NO_TIME_ERROR || !judged) return failure("service", "service", true);
      // 응답은 왔지만 쓸 수 없었다(거절·잘림)
      if (judged.ok) return failure("unreadable", "unreadable", false);
      const status = judged.upstreamStatus ?? judged.status;
      // 제공사가 성공이라 해 놓고 본문을 못 읽은 것은 문제 이미지 탓이 아니다
      if (status >= 200 && status < 400) return failure("service", "service", true);
      return failureForStatus(status);
    }

    // 4) 결과 해석 — JSON 이 깨졌고 시간이 넉넉하면 한 번 더(앱도 다시 부른다)
    try {
      const text = claudeResponseText(responsePayload(run));
      return { ok: true, problem: parseProblemResponse(text, input.idx + 1) };
    } catch (error) {
      // 거절·잘림이거나 이미 4.6 까지 갔으면 다시 불러도 같은 값을 또 낸다(비용 증폭) — 한 번 더는
      // 첫 모델이 정상으로 끝냈는데 글만 깨진 경우뿐
      const stop = run.attempt.data.stop_reason;
      const worthRetry = !run.failed && stop !== "refusal" && stop !== "max_tokens";
      if (
        round === 1 &&
        worthRetry &&
        isRetryableParseError(error) &&
        remaining() >= WEB_JSON_RETRY_MIN_REMAINING_MS
      ) {
        if (await input.isCancelling()) return failure("cancelled", "service", false);
        continue;
      }
      return failure("unreadable", "unreadable", false);
    }
  }
}
