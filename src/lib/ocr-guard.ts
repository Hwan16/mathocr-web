import { classifySystemPrompt, type PromptInfo } from "./ocr-claude.ts";
import { createAdminClient } from "./supabase/admin.ts";

// OCR 프록시 방어 (LA-04 임시 방어).
//
// /api/ocr/claude·mathpix는 로그인 + 크레딧 보유만 확인하고 외부 유료 API를
// 대신 호출해 준다. 이 모듈은 그 통로가 "내 API 키로 공짜 LLM 쓰기"나
// 비용 폭주에 악용되지 않도록 다음을 제공한다:
//   1. 시스템 프롬프트 SHA-256 허용 목록 — 데스크톱 앱이 보내는 고정 프롬프트만 통과
//   2. 사용자별 일일 호출 상한 — 단일 계정의 대량 호출 차단
//   3. 공급자별 일일 비용 상한 + 50/80/100% 경보(관리자 메일) — 비용 폭탄의 최종 방어선
//   4. 구조화 사용량 로그 — Vercel 함수 로그에서 사용 패턴·악용 추적
//
// 카운터는 Upstash Redis(공유)로 유지하고, Redis 장애 시 인스턴스 메모리로
// 폴백한다. 폴백은 인스턴스별 카운트라 느슨해지지만(rate-limit.ts와 같은 한계)
// 상한 자체는 계속 작동한다 — 완전 fail-open이던 기존 동작의 보강.
// 근본 해결(변환 티켓에 호출 결속)은 LA-04 근본 항목에서 별도 진행.

export type OcrProvider = "claude" | "mathpix" | "gemini";

// ── 1. 시스템 프롬프트 허용 목록 ─────────────────────────────
// 데스크톱 structure_analyzer.py의 SYSTEM_PROMPT / SOLUTION_SYSTEM_PROMPT.
// 해시 목록과 종류·세대 분류는 ocr-claude.ts(모델 ↔ 지시문 정책)가 소유한다.

// 긴급 탈출구: 코드 수정 없이 env로 해시 추가 (쉼표 구분 64자 hex)
// ⚠️ env 저장 후 Vercel Deployments 탭에서 Redeploy 를 해야 반영된다(빌드 없이는 안 됨).
function extraPromptHashes(): string[] {
  return (process.env.OCR_EXTRA_PROMPT_HASHES ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => /^[0-9a-f]{64}$/.test(s));
}

// 허용된 프롬프트면 종류(문제/해설)·세대(현행/구세대)를, 아니면 null.
export function systemPromptInfo(system: string): PromptInfo | null {
  return classifySystemPrompt(system, extraPromptHashes());
}

// ── 상한 설정 ────────────────────────────────────────────────
// 일일 비용 상한 (USD). 정상 규모(사용자 수십 명) 대비 넉넉하고,
// 사고가 나도 하루 손실이 이 금액에서 멈춘다. env로 조정 가능.
const DEFAULT_DAILY_COST_LIMIT_USD: Record<OcrProvider, number> = {
  claude: 20,
  mathpix: 10,
  // 자동 영역 인식(gemini-3.6-flash) — 쪽당 ~$0.009라 $20이면 하루 약 2,200쪽.
  // (2026-07-26 출시 직후 $10 → $20 상향, 사용자 지시)
  // ⚠️ 이 상한은 자동 인식 전용이다. 변환 경로의 Claude 장애 폴백(Phase 89
  //   검증 후 도입 보류)을 나중에 도입할 때 이 "gemini" 키를 재사용하면
  //   무료 기능(자동 인식)이 상한을 소진해 유료 변환 폴백까지 차단된다 —
  //   반드시 별도 공급자 키(예: "gemini_fallback")로 상한을 분리할 것
  //   (2026-07-26 사용자 리스크 지적으로 선제 기록).
  gemini: 20,
};
// 사용자당 일일 호출 상한. 정상 최대치(교사 1명이 하루 종일 변환)보다 크게:
// 50문제 변환 1건 ≈ 문제·해설 각 1회씩 최대 200호출 → 하루 4건 = 800.
const DEFAULT_USER_DAILY_CALL_LIMIT = 800;
// gemini(자동 인식)는 크레딧을 차감하지 않는 무료 기능 — 유료 변환 기준 800을
// 그대로 쓰면 무료 계정 3개(각 800회 × 쪽당 ~$0.009 ≈ $7.2)로 공급자 일일
// 상한($20)을 소진해 전체 사용자의 자동 인식을 막을 수 있다. 자동 인식은
// 페이지당 1회 호출이라 200이면 하루 200쪽(20페이지 실행 10번) — 정상 사용을
// 막지 않으면서 계정당 최대 소진을 $1.8 수준으로 묶는다 (2026-07-26 검증 후속).
const DEFAULT_USER_DAILY_CALL_LIMIT_GEMINI = 200;

export function dailyCostLimitUsd(provider: OcrProvider): number {
  const envByProvider: Record<OcrProvider, string | undefined> = {
    claude: process.env.OCR_DAILY_COST_LIMIT_CLAUDE_USD,
    mathpix: process.env.OCR_DAILY_COST_LIMIT_MATHPIX_USD,
    gemini: process.env.OCR_DAILY_COST_LIMIT_GEMINI_USD,
  };
  const parsed = Number(envByProvider[provider]);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_DAILY_COST_LIMIT_USD[provider];
}

function userDailyCallLimit(provider: OcrProvider): number {
  // gemini는 전용 env(OCR_USER_DAILY_CALL_LIMIT_GEMINI)만 본다 — 공용 env가
  // 유료 변환 기준으로 커져 있어도 무료 기능 상한이 따라 커지지 않게.
  const envRaw =
    provider === "gemini"
      ? process.env.OCR_USER_DAILY_CALL_LIMIT_GEMINI
      : process.env.OCR_USER_DAILY_CALL_LIMIT;
  const fallback =
    provider === "gemini"
      ? DEFAULT_USER_DAILY_CALL_LIMIT_GEMINI
      : DEFAULT_USER_DAILY_CALL_LIMIT;
  const parsed = Number(envRaw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

// ── 비용 추정 ────────────────────────────────────────────────
// Claude 단가·추정은 모델별이라 ocr-claude.ts 의 estimateClaudeCostUsd(usage, model) 를 쓴다.

// Mathpix 단가 (USD/건) — 우리가 쓰는 엔드포인트는 v3/text = **이미지 서비스**라
// 공식 요금표(mathpix.com/pricing/api, 2026-08-12 확인) 기준 0~100만 건 $0.002/이미지.
// (v3/pdf 의 $0.005/페이지는 우리가 쓰지 않는 경로다.)
//
// 2026-08-11 감사 수정: 여기 기본값만 0.004 로 2배 과대였다. 그 결과 차단선이
// 의도의 절반에서 걸렸다 — 상한 $15 설정 시 실제로는 $7.50어치(3,750건)에서
// 전원 503 이 나고, 대시보드는 같은 날 "$7.50 사용"으로 표시해 원인 파악이 막혔다.
//
// env 이름은 대시보드·관리자 화면이 이미 쓰는 MATHPIX_COST_PER_REQUEST 로 통일한다.
//
// ⚠️ 옛 이름(MATHPIX_COST_PER_CALL_USD)은 **일부러 읽지 않는다**. 운영 환경에
// 그 값이 0.004 로 남아 있을 수 있는데, 폴백으로 읽으면 이번 수정이 프로덕션에서만
// 조용히 무효가 된다(어느 쪽이 이겼는지 로그도 안 남는다). 남아 있으면 경고만 찍고
// 무시해, 코드가 항상 정답(0.002 또는 새 env)을 쓰도록 한다.
export function mathpixCostPerCallUsd(): number {
  if (process.env.MATHPIX_COST_PER_CALL_USD) {
    console.warn(
      "[ocr-guard] MATHPIX_COST_PER_CALL_USD 는 더 이상 쓰지 않습니다 — " +
        "MATHPIX_COST_PER_REQUEST 로 옮기고 삭제하세요. 이번 실행에서는 무시합니다."
    );
  }
  const parsed = Number(process.env.MATHPIX_COST_PER_REQUEST);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0.002;
}

// gemini-3.6-flash 단가 (USD/1M tokens, ai.google.dev/gemini-api/docs/pricing
// 2026-07-25 확인): 입력 $1.50 · 출력 $7.50. 내부 추론(thoughts) 토큰도 출력
// 단가로 과금되므로 합산한다.
const GEMINI_USD_PER_MTOK = { input: 1.5, output: 7.5 };

export function estimateGeminiCostUsd(usage: {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
}): number {
  const n = (v: unknown) => (typeof v === "number" && v > 0 ? v : 0);
  return (
    (n(usage.promptTokenCount) * GEMINI_USD_PER_MTOK.input +
      (n(usage.candidatesTokenCount) + n(usage.thoughtsTokenCount)) *
        GEMINI_USD_PER_MTOK.output) /
    1_000_000
  );
}

// ── Redis 헬퍼 (rate-limit.ts와 같은 Upstash REST, 실패 시 null) ──
const REDIS_TIMEOUT_MS = 2000;

export async function redisPipeline(
  commands: (string | number)[][]
): Promise<unknown[] | null> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REDIS_TIMEOUT_MS);
  try {
    const res = await fetch(`${url.replace(/\/$/, "")}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(commands.map((c) => c.map(String))),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      console.warn("[ocr-guard] upstash http error", { status: res.status });
      return null;
    }
    const data: unknown = await res.json();
    if (!Array.isArray(data)) return null;
    return data.map((entry) => (entry as { result?: unknown })?.result);
  } catch (error) {
    console.warn("[ocr-guard] upstash unreachable, falling back to memory", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ── 인스턴스 메모리 폴백 카운터 ──
const globalGuard = globalThis as typeof globalThis & {
  __mathocrOcrGuardCounters?: Map<string, number>;
};
const memCounters =
  globalGuard.__mathocrOcrGuardCounters ?? new Map<string, number>();
globalGuard.__mathocrOcrGuardCounters = memCounters;

function memIncr(key: string, delta: number): number {
  // 지난 날짜 키가 쌓이지 않게 가끔 청소 (키에 날짜가 포함됨)
  if (memCounters.size > 2000) {
    const today = kstDayKey();
    for (const k of memCounters.keys()) {
      if (!k.includes(today)) memCounters.delete(k);
    }
  }
  const next = (memCounters.get(key) ?? 0) + delta;
  memCounters.set(key, next);
  return next;
}

// KST 기준 일자 키 — 운영자(한국)의 하루와 일치시킨다
export function kstDayKey(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date()); // YYYY-MM-DD
}

export const TWO_DAYS_S = 2 * 24 * 60 * 60;

// ── 2. 사용자별 일일 호출 상한 ──────────────────────────────
export async function checkAndCountUserCall(
  provider: OcrProvider,
  userId: string
): Promise<{ allowed: boolean; count: number; limit: number }> {
  const limit = userDailyCallLimit(provider);
  const key = `ocrcalls:${provider}:${userId}:${kstDayKey()}`;

  const results = await redisPipeline([
    ["INCR", key],
    ["EXPIRE", key, TWO_DAYS_S],
  ]);
  const count = results ? Number(results[0]) : NaN;
  const finalCount = Number.isFinite(count) ? count : memIncr(key, 1);

  return { allowed: finalCount <= limit, count: finalCount, limit };
}

// ── 3. 공급자별 일일 비용 상한 + 경보 ────────────────────────
// 카운터는 마이크로달러(정수) 단위 — Redis INCRBY는 정수만 받는다.
function costKey(provider: OcrProvider): string {
  return `ocrcost:${provider}:${kstDayKey()}`;
}

/** 상한 도달 여부 — 외부 API 호출 "전"에 검사한다. */
export async function isDailyCostBlocked(
  provider: OcrProvider
): Promise<{ blocked: boolean; spentUsd: number; limitUsd: number }> {
  const limitUsd = dailyCostLimitUsd(provider);
  const key = costKey(provider);
  const results = await redisPipeline([["GET", key]]);
  const raw = results ? Number(results[0]) : NaN;
  const spentMicro = Number.isFinite(raw) ? raw : (memCounters.get(key) ?? 0);
  const spentUsd = spentMicro / 1e6;
  return { blocked: spentUsd >= limitUsd, spentUsd, limitUsd };
}

const ALERT_THRESHOLD_PCTS = [50, 80, 100];
const ADMIN_ALERT_EMAIL = "aimathocr.official@gmail.com";
const ALERT_FROM = "AI MathOCR <noreply@mathocr.ai.kr>";

// 경보 대상 — 공급자 상한 3개와 웹 무료 하위 상한(web_free)
type CostScope = OcrProvider | "web_free";
type AlertText = { who: string; blocked: string; envName: string };

function providerAlertText(provider: OcrProvider): AlertText {
  return {
    who: `<strong>${provider}</strong> OCR 프록시`,
    blocked: "이후 호출은 자정(KST)까지 차단됩니다.",
    envName: `OCR_DAILY_COST_LIMIT_${provider.toUpperCase()}_USD`,
  };
}

/** 호출 비용을 적립하고, 50/80/100% 문턱을 처음 넘는 순간 경보를 보낸다. */
export async function recordCost(
  provider: OcrProvider,
  usd: number
): Promise<void> {
  await addDailyCost(costKey(provider), usd, dailyCostLimitUsd(provider), provider, providerAlertText(provider));
}

async function addDailyCost(
  key: string,
  usd: number,
  limitUsd: number,
  scope: CostScope,
  alertText: AlertText
): Promise<void> {
  if (!(usd > 0)) return;
  const deltaMicro = Math.max(1, Math.round(usd * 1e6));

  const results = await redisPipeline([
    ["INCRBY", key, deltaMicro],
    ["EXPIRE", key, TWO_DAYS_S],
  ]);
  const newRaw = results ? Number(results[0]) : NaN;
  const newMicro = Number.isFinite(newRaw)
    ? newRaw
    : memIncr(key, deltaMicro);
  const oldMicro = newMicro - deltaMicro;

  const limitMicro = limitUsd * 1e6;
  for (const pct of ALERT_THRESHOLD_PCTS) {
    const threshold = (limitMicro * pct) / 100;
    if (oldMicro < threshold && newMicro >= threshold) {
      await sendCostAlert(scope, alertText, pct, newMicro / 1e6, limitMicro / 1e6);
    }
  }
}

// ── 3-1. 웹 무료 하루 비용 하위 상한 (설계서 §3-4) ─────────────
// 결제 이력 없는 계정의 웹 변환·문제 찾기 AI 비용만 따로 센다. 공급자 상한(앱·웹 공유)을 무료 웹이 다 써
// 전 회원이 막히는 것을 막는 장치라, 넘으면 비결제 계정의 새 웹 변환 시작·문제 찾기만 막는다.
// 기본 $10 — 2026-12-12 웹 무료 15문제·한 번 30문제로 늘린 데 맞춘 값(5 → 10). 2026-12-27(D-071) 웹 무료가 10문제로 줄었어도
// 이 값은 그대로 둔다(결정). env WEB_FREE_DAILY_COST_LIMIT_USD 로 덮어쓴다.
const DEFAULT_WEB_FREE_DAILY_COST_LIMIT_USD = 10;

export function webFreeDailyCostLimitUsd(): number {
  const parsed = Number(process.env.WEB_FREE_DAILY_COST_LIMIT_USD);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_WEB_FREE_DAILY_COST_LIMIT_USD;
}

function webFreeCostKey(): string {
  return `ocrcost:web_free:${kstDayKey()}`;
}

export async function isWebFreeCostBlocked(): Promise<boolean> {
  const key = webFreeCostKey();
  const results = await redisPipeline([["GET", key]]);
  const raw = results ? Number(results[0]) : NaN;
  const spentMicro = Number.isFinite(raw) ? raw : (memCounters.get(key) ?? 0);
  return spentMicro / 1e6 >= webFreeDailyCostLimitUsd();
}

export async function recordWebFreeCost(usd: number): Promise<void> {
  await addDailyCost(webFreeCostKey(), usd, webFreeDailyCostLimitUsd(), "web_free", {
    who: "<strong>웹 무료 체험</strong>(결제 이력 없는 계정)",
    blocked: "이후 비결제 계정의 웹 변환(문제 찾기·새 시작·남은 문제 인식)이 자정(KST)까지 차단됩니다.",
    envName: "WEB_FREE_DAILY_COST_LIMIT_USD",
  });
}

async function sendCostAlert(
  scope: CostScope,
  text: AlertText,
  pct: number,
  spentUsd: number,
  limitUsd: number
): Promise<void> {
  // 동시 요청이 같은 문턱을 함께 넘는 드문 경우의 중복 메일을 SETNX로 억제.
  // Redis 불능이면 그냥 보낸다 (경보 누락보다 중복이 낫다).
  // 발송이 실패하면 키를 지워 다음 문턱 통과 호출이 재시도하게 한다 —
  // SETNX 선점 후 발송 실패 시 경보가 영영 유실되던 문제 수정 (코덱스 2차).
  const dedupeKey = `ocrcost:alerted:${scope}:${kstDayKey()}:${pct}`;
  const results = await redisPipeline([
    ["SET", dedupeKey, "1", "NX", "EX", TWO_DAYS_S],
  ]);
  if (results && results[0] === null) return; // 이미 다른 요청이 발송

  const summary = `[MathOCR 비용 경보] ${scope} 일일 비용 ${pct}% 도달 — $${spentUsd.toFixed(2)} / $${limitUsd.toFixed(2)}`;
  console.error(`[ocr-guard] ${summary}`);

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return; // 키 미설정은 재시도 무의미 — 콘솔 경보만 남긴다
  let delivered = false;
  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: ALERT_FROM,
        to: ADMIN_ALERT_EMAIL,
        subject: summary,
        html: `<div style="font-family:'Malgun Gothic',sans-serif;line-height:1.7;">
  <p>${text.who}의 오늘(KST) 추정 비용이 일일 상한의 <strong>${pct}%</strong>에 도달했습니다.</p>
  <p>현재 $${spentUsd.toFixed(2)} / 상한 $${limitUsd.toFixed(2)}${pct >= 100 ? ` — <strong>${text.blocked}</strong>` : ""}</p>
  <p style="font-size:12px;color:#888;">비정상 사용이 의심되면 Vercel 함수 로그에서 tag=ocr_usage 로그를 확인하세요.
  상한 조정: Vercel env ${text.envName}</p>
</div>`,
      }),
    });
    delivered = resp.ok;
    if (!resp.ok) {
      console.error("[ocr-guard] alert mail rejected", { status: resp.status });
    }
  } catch (error) {
    console.error("[ocr-guard] alert mail failed", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  if (!delivered) {
    await redisPipeline([["DEL", dedupeKey]]);
  }
}

// ── 4. 구조화 사용량 로그 ────────────────────────────────────
export function logOcrUsage(entry: {
  provider: OcrProvider;
  // 같은 공급자 안의 용도 구분 — 생략하면 변환 OCR, "explain" 은 AI 해설 생성(D-037),
  // "explain_route" 는 해설 전 난이도 분류 호출(D-039, 해설 1건이 아니므로 생성 수에 세지 않는다)
  kind?: "explain" | "explain_route";
  user_id: string;
  ok: boolean;
  status: number;
  duration_ms: number;
  est_cost_usd?: number;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  blocked_reason?: string;
  // Claude 전용: 요청이 거절됐을 때(400·413) 제공사가 알려 준 이유(앞 200자) — DB 에는 적지 않는다
  provider_message?: string;
  // Claude 전용: 실제로 응답한 모델, 5.5 실패로 4.6이 대신 응답했으면 원래 모델
  model?: string;
  fallback_from?: string;
  // 앱이 X-App-Version 헤더로 보낸 버전(보내지 않는 구버전은 없음)
  app_version?: string;
  // 웹 변환 통로만 싣는다 — Vercel 로그에서 웹 사용을 따로 본다(설계서 §2-3)
  source?: "web";
  conversion_id?: string;
}): void {
  console.log(
    JSON.stringify({ tag: "ocr_usage", at: new Date().toISOString(), ...entry })
  );
}

// ── 5. 요청별 사용량을 DB에 남긴다 (대시보드용, 0029_ai_usage_log) ─────
// AI 해설(kind=explain)의 "1건당 원가"를 나중에 볼 수 있게 호출 1건 = 1행으로 적는다.
// 실패해도 변환 흐름에 영향을 주지 않는다(조용히 무시). 라우트는 응답 직전에 await 한다 —
// 서버리스는 응답 뒤 남은 작업을 보장하지 않으므로 fire-and-forget 으로 두지 않는다.
export async function recordAiUsage(entry: Parameters<typeof logOcrUsage>[0]): Promise<void> {
  try {
    const admin = createAdminClient();
    const { error } = await admin.from("ai_usage_log").insert({
      user_id: entry.user_id || null,
      provider: entry.provider,
      kind: entry.kind ?? "ocr",
      ok: entry.ok,
      status: entry.status,
      model: entry.model ?? null,
      input_tokens: entry.input_tokens ?? 0,
      output_tokens: entry.output_tokens ?? 0,
      cache_read_tokens: entry.cache_read_tokens ?? 0,
      est_cost_usd: entry.est_cost_usd ?? 0,
      duration_ms: entry.duration_ms,
      blocked_reason: entry.blocked_reason ?? null,
      app_version: entry.app_version ?? null,
    });
    if (error) console.warn("[ocr-guard] ai_usage_log insert failed", error.message);
  } catch (error) {
    console.warn("[ocr-guard] ai_usage_log insert threw", error instanceof Error ? error.message : String(error));
  }
}
