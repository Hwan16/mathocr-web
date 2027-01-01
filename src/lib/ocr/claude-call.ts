// Claude 변환 호출 — 서버 공용 (W2, 2026-12-11). 앱 프록시(/api/ocr/claude)와 웹 변환이 함께 쓴다.
//
// '모델 ↔ 지시문' 정책·5.5 → 4.6 폴백 판단·응답 마무리(responsePayload)·단가는 ocr-claude.ts 가
// 소유하고, 여기는 실제 HTTP 호출·시간 상한·비용 계산 보조만 둔다.
// 입력은 부르는 쪽이 이미 검사한 값이다. 인증·분당/일일 호출 상한·공급자 비용 상한·지시문 해시
// 식별·비용 적립·사용 로그·장애 기록은 부르는 쪽(라우트) 몫이다.

import {
  ALLOWED_MODELS,
  DEFAULT_MODEL,
  type ClaudeAttempt,
  type ClaudeCallPlan,
  type ClaudeModel,
  type ClaudeRunResult,
  estimateClaudeCostUsd,
  runClaudeCall,
} from "../ocr-claude.ts";

export const CLAUDE_API_URL = "https://api.anthropic.com/v1/messages";

// 모델은 서버가 고른다(기본값은 ocr-claude.ts). CLAUDE_MODEL env 로 되돌릴 수 있다 —
// claude-sonnet-4-6 으로 두면 전환 전 동작(앱 프롬프트 그대로 4.6 호출)으로 돌아간다.
export function resolveClaudeModel(): ClaudeModel {
  const configuredModel = process.env.CLAUDE_MODEL?.trim() || DEFAULT_MODEL;
  if (!(ALLOWED_MODELS as readonly string[]).includes(configuredModel)) {
    throw new Error(`Invalid CLAUDE_MODEL: ${configuredModel}`);
  }
  return configuredModel as ClaudeModel;
}

/** 호출별 시간 상한(밀리초). */
export type ClaudeTimeouts = {
  /** 서버 완성본 지시문(5.5) 시도 */
  serverPromptMs: number;
  /** 5.5 실패 뒤 4.6 폴백: 요청 시작부터 이 시각까지 남은 시간만 준다 */
  fallbackDeadlineMs: number;
  /** 폴백에 주는 최소 시간 */
  fallbackMinMs: number;
  /** 앱 프롬프트 단독 호출(구세대 앱·CLAUDE_MODEL=4.6). 없으면 상한 없음(전환 전 동작) */
  legacyMs?: number;
};

// 앱 프록시(/api/ocr/claude)의 값.
// 데스크톱 앱은 60초를 기다린다(api_client._ocr_timeout). 5.5 시도가 그 시간을 다 쓰면
// 4.6 폴백이 앱에 도달하지 못하므로 5.5 시도에만 상한을 둔다(실측 최장 약 17초).
// 5.5 실패 뒤의 4.6 폴백은 앱이 기다리는 60초 안에 끝나게 남은 시간만 준다(D-059) —
// 넘기면 앱은 원인 없는 '시간 초과'만 받아 제공사 장애 안내·복구 감시가 빠진다.
// 요청 시작부터 57초(네트워크 여유 3초). 구세대 앱의 4.6 단독 호출은 전환 전처럼 상한 없음.
export const APP_PROXY_CLAUDE_TIMEOUTS: ClaudeTimeouts = {
  serverPromptMs: 40_000,
  fallbackDeadlineMs: 57_000,
  fallbackMinMs: 5_000,
};

/** 이번 호출의 시간 상한. elapsedMs = 요청 시작부터 지금까지. */
export function claudeCallTimeoutMs(
  plan: ClaudeCallPlan,
  isFallback: boolean,
  elapsedMs: number,
  timeouts: ClaudeTimeouts
): number | undefined {
  return plan.serverPrompt
    ? timeouts.serverPromptMs
    : isFallback
      ? Math.max(timeouts.fallbackMinMs, timeouts.fallbackDeadlineMs - elapsedMs)
      : timeouts.legacyMs;
}

/** Anthropic Messages API 를 한 번 부른다. 예외를 던지지 않고 '시도'로 돌려준다. */
export async function callAnthropic(
  apiKey: string,
  plan: ClaudeCallPlan,
  timeoutMs?: number
): Promise<ClaudeAttempt> {
  const startedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(CLAUDE_API_URL, {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(plan.body),
      signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
    });
  } catch (error) {
    // 연결 실패·시간 초과 — 전환 전과 같은 500 "프록시 오류" 로 나가되, "실패한 시도"로
    // 돌려줘 5.5 → 4.6 폴백 판단을 한곳(runClaudeCall)에서 하게 한다.
    const message = error instanceof Error ? error.message : "알 수 없는 오류";
    const timedOut =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      ok: false,
      status: 500,
      data: { error: { type: "proxy_error", message: `프록시 오류: ${message}` } },
      durationMs: Date.now() - startedAt,
      transport: timedOut ? "timeout" : "network",
    };
  }
  try {
    const data = (await response.json()) as Record<string, unknown>;
    return {
      ok: response.ok,
      status: response.status,
      data,
      durationMs: Date.now() - startedAt,
      upstreamStatus: response.status,
    };
  } catch (error) {
    // JSON 이 아닌 본문(앞단 오류 페이지 등) — 앱에는 전처럼 500 "프록시 오류"로 보내되,
    // 제공사가 실제로 돌려준 상태를 남겨 장애 판정이 401 같은 우리 쪽 오류를 장애로 오인하지
    // 않게 한다(Codex 검토 반영).
    const message = error instanceof Error ? error.message : "알 수 없는 오류";
    return {
      ok: false,
      status: 500,
      data: { error: { type: "proxy_error", message: `프록시 오류: ${message}` } },
      durationMs: Date.now() - startedAt,
      upstreamStatus: response.status,
    };
  }
}

/** 서버 완성본 + 5.5 → 실패하거나 쓸 답이 없으면 앱 프롬프트 + 4.6 으로 한 번 더(runClaudeCall).
 *  startedAt = 요청 시작 시각(폴백에 남은 시간을 잴 기준). */
export function runClaudeWithFallback(
  apiKey: string,
  input: Parameters<typeof runClaudeCall>[0],
  options: { startedAt: number; timeouts: ClaudeTimeouts }
): Promise<ClaudeRunResult> {
  let callCount = 0;
  return runClaudeCall(input, (plan) => {
    const isFallback = callCount++ > 0;
    const timeoutMs = claudeCallTimeoutMs(
      plan,
      isFallback,
      Date.now() - options.startedAt,
      options.timeouts
    );
    return callAnthropic(apiKey, plan, timeoutMs);
  });
}

export type ClaudeUsage = Parameters<typeof estimateClaudeCostUsd>[0];

export function usageOf(data: Record<string, unknown>): ClaudeUsage {
  return (typeof data.usage === "object" && data.usage !== null ? data.usage : {}) as ClaudeUsage;
}

/** 5.5 실패 시도의 비용. 응답을 받았으면(거절·잘림) 과금되므로 그 모델 단가로, 못 받았으면 0. */
export function failedAttemptCostUsd(failed: NonNullable<ClaudeRunResult["failed"]>): number {
  return failed.attempt.ok
    ? estimateClaudeCostUsd(usageOf(failed.attempt.data), failed.plan.model)
    : 0;
}

/**
 * 요청 자체가 거절됐을 때(400·413) 제공사가 알려 준 이유 — 사용 로그에만 짧게 남긴다.
 * 종류(invalid_request_error)만으로는 그림 크기·형식 중 무엇 때문인지 알 수 없었다(2027-01-01 회원 실패).
 * 시험지 내용이 아니라 요청 형식 설명이지만, 만일을 위해 200자에서 자른다.
 */
export function rejectedReason(attempt: ClaudeAttempt): string | undefined {
  if (attempt.ok || (attempt.status !== 400 && attempt.status !== 413)) return undefined;
  const message = (attempt.data.error as { message?: unknown } | undefined)?.message;
  return typeof message === "string" && message ? message.slice(0, 200) : undefined;
}

/** 장애 기록(markProviderOutage)에 남길 원인 — "5.5 <폴백 이유> → <모델> <마지막 실패>". */
export function providerOutageDetail(run: ClaudeRunResult): string {
  const { plan, attempt } = run;
  const upstreamError = attempt.data.error as { message?: string; type?: string } | undefined;
  const last = attempt.transport ?? `http_${attempt.upstreamStatus ?? attempt.status}`;
  return [
    run.failed ? `5.5 ${run.failed.reason}` : null,
    `${plan.model} ${last}${upstreamError?.type ? `:${upstreamError.type}` : ""}`,
  ]
    .filter(Boolean)
    .join(" → ");
}
