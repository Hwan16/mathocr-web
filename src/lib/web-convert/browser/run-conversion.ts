// 문제별 변환 실행기(설계서 §2-5·§2-6). DOM 없음 — 서버 호출·대기를 밖에서 받는다(Node 시험).
//
//  · 동시 3개. 문제마다 서버 시도는 최대 3번 — 다시 하면 될 실패만 5초 뒤(429 는 Retry-After 또는 10초).
//  · 409 already_running 은 시도를 쓰지 않은 거절 → 20초 뒤 한 번 더.
//  · 차단기: 서비스 오류로 끝난 문제가 연속 3개면 남은 문제를 보내지 않는다(앱과 같은 셈). 401 이 연속 2번이면 멈춤.
//  · 멈춰도(그만두기·차단기) 이미 보낸 요청은 끊지 않는다 — 서버가 끝까지 돌려 성공분을 차감하므로 결과를 받아야 한다.
//  · 끝나면 finish 로 정산한다. 서버가 'cancelling'(진행 중 칸 있음)이면 끝날 때까지 다시 물어본다.

import type { WebProblem } from "../types.ts";

export const CONCURRENCY = 3;
export const MAX_ATTEMPTS = 3;
/** 서버 자체 마감 105초·함수 상한 120초 사이 */
export const REQUEST_TIMEOUT_MS = 110_000;
export const RETRY_DELAY_MS = 5_000;
export const RATE_DELAY_MS = 10_000;
export const RUNNING_DELAY_MS = 20_000;
export const SERVICE_BREAKER = 3;
export const AUTH_BREAKER = 2;
export const MAX_RATE_WAITS = 3;
export const SETTLE_POLL_MS = 10_000;
/** 130초(서버가 죽은 시도로 보는 시간)보다 넉넉히 */
export const SETTLE_MAX_POLLS = 18;
const FINISH_RETRY_DELAYS = [2_000, 5_000, 10_000];

export interface ApiReply {
  status: number;
  body: Record<string, unknown>;
  /** Retry-After 헤더(초) */
  retryAfter: number | null;
}

export type FinishReason = "done" | "cancel" | "breaker" | "unload";

/**
 * 결과를 못 받은 이유.
 * unreadable 인식 불가 · service 서비스 오류 · rejected 서버가 이 사진을 거절 ·
 * lost 서버는 성공으로 셌지만 응답을 못 받음 · skipped 보내지 않음(멈춤)
 */
export type FailKind = "unreadable" | "service" | "rejected" | "lost" | "skipped";

/** 중간에 멈춘 이유(null = 끝까지 처리). free_cap = 웹 무료 하루 비용 상한 */
export type StopCause = "cancel" | "breaker" | "auth" | "daily" | "free_cap" | "disabled" | "ended" | "server";

export type ItemUpdate =
  | { state: "running" }
  | { state: "retrying" }
  | { state: "ok"; problem: WebProblem }
  | { state: "failed"; kind: FailKind };

export interface Settlement {
  status: "completed" | "failed" | "cancelling";
  /** cancelling 이면 아직 모름(null) */
  okCount: number | null;
  refunded: number | null;
  /** cancelling 일 때 진행 중인 문제 수 */
  running: number | null;
  remainingCredits: number | null;
  /** 결제 회원은 null */
  webFreeRemaining: number | null;
  /** 서버가 제공사 장애로 판정(차단기일 때만) */
  providerOutage: boolean;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function parseSettlement(reply: ApiReply): Settlement | null {
  const { status, body } = reply;
  const state = body.status;
  if (status !== 200 || (state !== "completed" && state !== "failed" && state !== "cancelling")) return null;
  return {
    status: state,
    okCount: num(body.ok_count),
    refunded: num(body.refunded),
    running: num(body.running),
    remainingCredits: num(body.remaining_credits),
    webFreeRemaining: num(body.web_free_remaining),
    providerOutage: body.provider_outage === true,
  };
}

/** 조립기에 넣어도 되는 모양인지 */
export function isWebProblem(v: unknown): v is WebProblem {
  if (!v || typeof v !== "object") return false;
  const p = v as { elements?: unknown; choices?: unknown };
  return Array.isArray(p.elements) && (p.choices === undefined || p.choices === null || Array.isArray(p.choices));
}

export type Outcome =
  | { type: "ok"; problem: WebProblem }
  | { type: "failed"; kind: "unreadable" | "service" | "rejected" | "lost"; retryable: boolean }
  | { type: "auth" }
  | { type: "wait"; reason: "rate" | "running"; ms: number }
  | { type: "stop"; cause: "daily" | "free_cap" | "disabled" | "ended" | "server" };

const failed = (kind: "unreadable" | "service" | "rejected" | "lost", retryable: boolean): Outcome => ({ type: "failed", kind, retryable });

/** 문제 요청의 응답 하나를 어떻게 다룰지. reply 가 null 이면 네트워크 오류·시간 초과. */
export function classifyProblemReply(reply: ApiReply | null): Outcome {
  if (!reply) return failed("service", true);
  const { status, body } = reply;
  const code = typeof body.code === "string" ? body.code : "";

  if (status === 200) {
    if (body.status === "ok" && isWebProblem(body.problem)) return { type: "ok", problem: body.problem };
    if (body.status === "failed") {
      return failed(body.reason === "unreadable" ? "unreadable" : "service", body.retryable === true);
    }
    return failed("service", true);
  }
  if (status === 401) return { type: "auth" };
  if (status === 403) return { type: "stop", cause: code === "disabled" ? "disabled" : "server" };
  if (status === 404) return { type: "stop", cause: "server" };
  if (status === 400 || status === 413) return failed("rejected", false);
  if (status === 429) {
    if (code === "daily_calls") return { type: "stop", cause: "daily" };
    const ms = reply.retryAfter !== null && reply.retryAfter > 0 ? Math.min(reply.retryAfter, 60) * 1000 : RATE_DELAY_MS;
    return { type: "wait", reason: "rate", ms };
  }
  if (status === 409) {
    switch (code) {
      case "cancelling":
      case "already_settled":
      case "not_active":
        return { type: "stop", cause: "ended" };
      case "already_running":
        return { type: "wait", reason: "running", ms: RUNNING_DELAY_MS };
      case "already_ok":
        return failed("lost", false);
      case "attempts_exhausted":
        return failed("service", false);
      case "stale_attempt":
        return failed("service", true);
      default: // not_retryable · bad_index · image_mismatch 등 — 실패 확정(다시 해도 같다)
        return failed("rejected", false);
    }
  }
  // 비용 상한은 지금 다시 해도 같다 — 자동으로 다시 보내지 않는다
  if (status === 503 && code === "web_free_cost_cap") return { type: "stop", cause: "free_cap" };
  if (status === 503 && code === "cost_cap") return { type: "stop", cause: "daily" };
  if (status >= 500) return failed("service", true);
  return failed("service", false);
}

/** 신호가 끊기면 바로 깨어나는 대기 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const end = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal?.addEventListener("abort", end, { once: true });
  });
}

export interface RunnerDeps {
  /** 문제 idx 를 보낸다. 네트워크 오류는 던진다. */
  send(idx: number, signal: AbortSignal): Promise<ApiReply>;
  finish(reason: FinishReason): Promise<ApiReply>;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  onItem(idx: number, update: ItemUpdate): void;
  /** 멈춤이 정해진 순간(화면: '그만두는 중') */
  onStop?(cause: StopCause): void;
  /** 정산이 'cancelling' — 진행 중 문제 수 */
  onSettling?(running: number): void;
}

export interface RunResult {
  stop: StopCause | null;
  /** null = 정산 결과를 확인하지 못함(서버 cron 이 마저 정산) */
  settlement: Settlement | null;
}

export interface Runner {
  done: Promise<RunResult>;
  cancel(): void;
}

export function runConversion(
  total: number,
  deps: RunnerDeps,
  opts: { maxAttempts?: number; concurrency?: number; timeoutMs?: number } = {},
): Runner {
  const maxAttempts = opts.maxAttempts ?? MAX_ATTEMPTS;
  const concurrency = opts.concurrency ?? CONCURRENCY;
  const timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;

  let stopCause: StopCause | null = null;
  let serviceStreak = 0;
  let authStreak = 0;
  let earlyFinish: Promise<Settlement | null> = Promise.resolve(null);
  const stopped = new AbortController();

  const finishOnce = async (reason: FinishReason): Promise<ApiReply | null> => {
    try {
      return await deps.finish(reason);
    } catch {
      return null;
    }
  };

  function stop(cause: StopCause) {
    if (stopCause) return;
    stopCause = cause;
    stopped.abort(); // 재시도 대기만 깨운다
    deps.onStop?.(cause);
    // 서버가 새 시도를 바로 막게 — 진행 중 문제는 끝까지 돌고 결과를 돌려준다
    if (cause === "cancel" || cause === "breaker" || cause === "daily" || cause === "free_cap" || cause === "disabled") {
      earlyFinish = finishOnce(cause === "breaker" ? "breaker" : "cancel").then((reply) => {
        const s = reply && parseSettlement(reply);
        if (s?.status === "cancelling") deps.onSettling?.(s.running ?? 0);
        return s ?? null;
      });
    }
  }

  async function send(idx: number): Promise<ApiReply | null> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await deps.send(idx, ctrl.signal);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function giveUp(idx: number, kind: FailKind) {
    deps.onItem(idx, { state: "failed", kind });
    if (kind === "service") {
      if (++serviceStreak >= SERVICE_BREAKER) stop("breaker");
    } else if (kind === "unreadable") {
      serviceStreak = 0;
    }
  }

  async function processItem(idx: number) {
    let attempts = 0;
    let rateWaits = 0;
    let runningWaits = 0;
    for (;;) {
      if (stopCause) {
        deps.onItem(idx, { state: "failed", kind: attempts > 0 ? "service" : "skipped" });
        return;
      }
      attempts++;
      deps.onItem(idx, { state: "running" });
      const outcome = classifyProblemReply(await send(idx));
      switch (outcome.type) {
        case "ok":
          serviceStreak = 0;
          authStreak = 0;
          deps.onItem(idx, { state: "ok", problem: outcome.problem });
          return;
        case "failed":
          authStreak = 0;
          if (outcome.retryable && attempts < maxAttempts && !stopCause) {
            deps.onItem(idx, { state: "retrying" });
            await deps.sleep(RETRY_DELAY_MS, stopped.signal);
            continue;
          }
          giveUp(idx, outcome.kind);
          return;
        case "auth":
          attempts--; // 인증 거절은 서버 시도를 쓰지 않는다
          if (++authStreak >= AUTH_BREAKER) {
            stop("auth");
            deps.onItem(idx, { state: "failed", kind: "skipped" });
            return;
          }
          deps.onItem(idx, { state: "retrying" });
          await deps.sleep(RETRY_DELAY_MS, stopped.signal);
          continue;
        case "wait": {
          attempts--;
          const exhausted = outcome.reason === "rate" ? rateWaits++ >= MAX_RATE_WAITS : runningWaits++ >= 1;
          if (exhausted) {
            giveUp(idx, "service");
            return;
          }
          deps.onItem(idx, { state: "retrying" });
          await deps.sleep(outcome.ms, stopped.signal);
          continue;
        }
        case "stop":
          stop(outcome.cause);
          deps.onItem(idx, { state: "failed", kind: "skipped" });
          return;
      }
    }
  }

  async function settle(reason: FinishReason): Promise<Settlement | null> {
    let errors = 0;
    let polls = 0;
    for (;;) {
      const reply = await finishOnce(reason);
      const settlement = reply && parseSettlement(reply);
      if (settlement) {
        if (settlement.status !== "cancelling") return settlement;
        deps.onSettling?.(settlement.running ?? 0);
        if (++polls > SETTLE_MAX_POLLS) return settlement;
        await deps.sleep(SETTLE_POLL_MS);
        continue;
      }
      if (reply && [400, 401, 403, 404].includes(reply.status)) return null;
      if (errors >= FINISH_RETRY_DELAYS.length) return null;
      const retryAfter = reply?.status === 429 && reply.retryAfter ? reply.retryAfter * 1000 : null;
      await deps.sleep(retryAfter ?? FINISH_RETRY_DELAYS[errors]);
      errors++;
    }
  }

  async function run(): Promise<RunResult> {
    const queue = Array.from({ length: total }, (_, i) => i);
    const worker = async () => {
      for (let idx = queue.shift(); idx !== undefined; idx = queue.shift()) {
        await processItem(idx);
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));

    // stop()은 위 작업 안에서 불린다 — 타입이 좁혀지지 않게 다시 읽는다
    const cause = stopCause as StopCause | null;
    // 로그인이 풀리면 finish 도 거절된다 — 서버 cron 이 정산
    if (cause === "auth") return { stop: cause, settlement: null };
    const early = await earlyFinish;
    const settlement = await settle(cause === "breaker" ? "breaker" : cause ? "cancel" : "done");
    if (settlement && early?.providerOutage) settlement.providerOutage = true;
    return { stop: cause, settlement };
  }

  return { done: run(), cancel: () => stop("cancel") };
}

export interface UnloadTarget {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

/**
 * 변환 중 창 닫기: 확인창(beforeunload) + 닫히면 정산 알림(pagehide → sendBeacon, text/plain).
 * url 이 없으면(시작 전) 확인창만. 돌려주는 함수로 해제한다.
 */
export function guardUnload(target: UnloadTarget, beacon: (url: string, body: string) => unknown, url: string | null): () => void {
  const confirmClose = (event: Event) => {
    event.preventDefault();
    (event as unknown as { returnValue: string }).returnValue = "";
  };
  const report = () => {
    if (url) beacon(url, JSON.stringify({ reason: "unload" satisfies FinishReason }));
  };
  target.addEventListener("beforeunload", confirmClose);
  target.addEventListener("pagehide", report);
  return () => {
    target.removeEventListener("beforeunload", confirmClose);
    target.removeEventListener("pagehide", report);
  };
}
