// 웹 변환 '문제 찾기' — 쪽 1장 자동 인식(설계서 §2-3). 크레딧은 차감하지 않는다.
// Gemini 지시문·모델·호출은 앱 통로와 같은 공용 함수(gemini-layout-call.ts)를 쓴다.
// 순서: Origin → 로그인 → 본문 검증 → 분당 → 켜짐 → 웹 사용 자격 → (무료) 데이터센터 IP·웹 무료 비용 상한
//       → (무료) 하루 쪽 수 → 사용자 하루 Gemini → 공급자 비용 상한 → 호출

import { NextRequest, NextResponse } from "next/server";

import { isDatacenterIp } from "@/lib/datacenter-ip";
import {
  checkAndCountUserCall,
  isDailyCostBlocked,
  isWebFreeCostBlocked,
  logOcrUsage,
  recordCost,
  recordWebFreeCost,
} from "@/lib/ocr-guard";
import {
  callGeminiLayout,
  geminiApiKeyFromEnv,
  parseLayoutProblems,
  resolveGeminiLayoutModel,
} from "@/lib/ocr/gemini-layout-call";
import { checkRateLimit } from "@/lib/rate-limit";
import { isWebConvertDisabled } from "@/lib/service-flags";
import { getCookieAuthUser } from "@/lib/supabase/cookie-auth";
import {
  WEB_DETECT_DEADLINE_MS,
  WEB_DETECT_TIMEOUT_MS,
  WEB_FREE_DETECT_PAGES_PER_IP,
  WEB_FREE_DETECT_PAGES_PER_USER,
  WEB_FREE_PROBLEM_LIMIT,
  WEB_RATE_DETECT,
  WEB_RATE_WINDOW_MS,
} from "@/lib/web-convert/limits";
import { isAllowedWebOrigin } from "@/lib/web-convert/origin";
import { isAdminAccount, isExpired, loadPaidStatus, loadWebProfile } from "@/lib/web-convert/server/account";
import { reserveDayCount } from "@/lib/web-convert/server/day-limits";
import {
  UUID_RE,
  WEB_MESSAGES,
  checkWebImage,
  clientIp,
  isRecord,
  readJson,
  webError,
} from "@/lib/web-convert/server/http";

export const maxDuration = 60;

// 브라우저 처리(detect-image.ts)는 JPEG 로 보낸다
const ALLOWED_TYPES = ["image/jpeg", "image/png"] as const;
const FAILED_MESSAGE = "문제를 찾는 서버에 일시적인 문제가 발생했습니다. 잠시 후 다시 시도해주세요.";

export async function POST(request: NextRequest) {
  const startedAt = Date.now();
  if (!isAllowedWebOrigin(request.headers)) return webError(403, "origin", WEB_MESSAGES.origin);
  const user = await getCookieAuthUser();
  if (!user) return webError(401, "unauthorized", WEB_MESSAGES.unauthorized);

  // 본문 검증은 카운터를 올리기 전에
  const body = await readJson(request);
  if (
    !isRecord(body) ||
    typeof body.upload_id !== "string" ||
    !UUID_RE.test(body.upload_id) ||
    !Number.isInteger(body.page_index) ||
    (body.page_index as number) < 0 ||
    (body.page_index as number) >= 1000
  ) {
    return webError(400, "bad_body", WEB_MESSAGES.badBody);
  }
  const image = checkWebImage(body.image, ALLOWED_TYPES);
  if (!image.ok) {
    return image.status === 413
      ? webError(413, "too_large", WEB_MESSAGES.tooLarge)
      : webError(400, "bad_body", WEB_MESSAGES.badBody);
  }

  const rate = await checkRateLimit(`web:detect:${user.id}`, WEB_RATE_DETECT, WEB_RATE_WINDOW_MS);
  if (!rate.allowed) {
    return webError(429, "rate", WEB_MESSAGES.rate, {}, { "Retry-After": String(rate.retryAfter) });
  }
  // 꺼 둔 동안에도 관리자는 확인용으로 쓸 수 있다(관리자 조회는 분당 제한 안에서만)
  if ((await isWebConvertDisabled()) && !(await isAdminAccount(user.id))) {
    return webError(403, "disabled", WEB_MESSAGES.disabled);
  }

  // 웹 사용 자격: 결제 회원이거나 웹 무료가 남았고, 잔액이 있고 만료 전. 조회 실패는 막는다.
  const [lookup, paid] = await Promise.all([loadWebProfile(user.id), loadPaidStatus(user.id)]);
  if (!lookup.ok || paid === null) return webError(503, "paid_check_failed", WEB_MESSAGES.paidCheckFailed);
  const profile = lookup.profile;
  if (!profile) return webError(403, "no_profile", "프로필을 확인할 수 없습니다.");
  if (isExpired(profile.expires_at)) return webError(403, "expired", WEB_MESSAGES.expired);
  if (profile.credits <= 0) {
    return webError(402, "no_credits", "크레딧이 부족합니다. 충전 후 다시 시도해주세요.");
  }
  if (!paid && profile.web_free_used >= WEB_FREE_PROBLEM_LIMIT) {
    return webError(402, "web_free_exhausted", "웹 무료 문제를 모두 사용했어요. 충전하거나 PC 프로그램을 이용해 주세요.");
  }

  const ip = clientIp(request.headers);
  if (!paid) {
    if (isDatacenterIp(ip)) return webError(403, "datacenter_ip", WEB_MESSAGES.datacenterIp);
    if (await isWebFreeCostBlocked()) return webError(503, "web_free_cost_cap", WEB_MESSAGES.webFreeCostCap);
  }

  const apiKey = geminiApiKeyFromEnv();
  let model: string;
  try {
    if (!apiKey) throw new Error("GEMINI_API_KEY not configured");
    model = resolveGeminiLayoutModel();
  } catch (error) {
    console.error("[web-convert/detect] config", { error: error instanceof Error ? error.message : String(error) });
    return webError(500, "server_config", WEB_MESSAGES.serverConfig);
  }

  // 하루 쪽 수 선점 — 뒤의 관문에서 막혀 호출하지 않으면 되돌린다
  const releases: Array<() => Promise<void>> = [];
  let called = false;
  try {
    let pagesLeft: number | null = null;
    if (!paid) {
      const mine = await reserveDayCount(`detect:user:${user.id}`, 1);
      releases.push(mine.release);
      if (mine.count > WEB_FREE_DETECT_PAGES_PER_USER) {
        return webError(429, "daily_pages", "오늘 찾을 수 있는 쪽 수를 모두 사용했어요. 내일 다시 시도해주세요.");
      }
      const shared = await reserveDayCount(`detect:ip:${ip}`, 1);
      releases.push(shared.release);
      if (shared.count > WEB_FREE_DETECT_PAGES_PER_IP) {
        return webError(429, "ip_daily", WEB_MESSAGES.ipDaily);
      }
      pagesLeft = Math.min(
        WEB_FREE_DETECT_PAGES_PER_USER - mine.count,
        WEB_FREE_DETECT_PAGES_PER_IP - shared.count
      );
    }

    const callCheck = await checkAndCountUserCall("gemini", user.id);
    if (!callCheck.allowed) {
      return webError(429, "daily_pages", "오늘 처리 가능한 횟수를 초과했습니다. 내일 다시 시도해주세요.");
    }
    if ((await isDailyCostBlocked("gemini")).blocked) return webError(503, "cost_cap", WEB_MESSAGES.costCap);

    const timeoutMs = Math.min(WEB_DETECT_TIMEOUT_MS, startedAt + WEB_DETECT_DEADLINE_MS - Date.now());
    // 0 이하의 상한은 호출 함수에서 '상한 없음'이 되므로 부르기 전에 막는다
    if (!(timeoutMs > 0)) return webError(503, "detect_failed", FAILED_MESSAGE);

    called = true;
    const attempt = await callGeminiLayout(
      apiKey,
      model,
      { mediaType: image.mediaType, data: image.bytes.toString("base64") },
      { timeoutMs }
    );

    // 비용 적립은 응답 해석보다 먼저
    const costUsd =
      attempt.kind === "response" ? attempt.estCostUsd : attempt.kind === "unreadable_body" ? attempt.costUsd : 0;
    await recordCost("gemini", costUsd);
    if (!paid) await recordWebFreeCost(costUsd);

    const log = (ok: boolean, status: number, extra: { blocked_reason?: string } = {}) =>
      logOcrUsage({
        provider: "gemini",
        user_id: user.id,
        source: "web",
        ok,
        status,
        duration_ms: attempt.durationMs,
        est_cost_usd: Number(costUsd.toFixed(6)),
        ...extra,
      });

    if (attempt.kind === "transport_error") {
      log(false, 0, { blocked_reason: attempt.transport });
      return webError(502, "detect_failed", FAILED_MESSAGE);
    }
    if (attempt.kind === "unreadable_body") {
      log(false, attempt.status, { blocked_reason: "unreadable_body" });
      return webError(502, "detect_failed", FAILED_MESSAGE);
    }
    if (!attempt.ok) {
      // 업스트림 원문(모델명 포함 가능)은 서버 로그에만
      console.error("[web-convert/detect] upstream error", {
        status: attempt.status,
        message: typeof attempt.data?.error?.message === "string" ? attempt.data.error.message : null,
      });
      log(false, attempt.status);
      return attempt.status === 429
        ? webError(429, "rate", "요청이 많아 잠시 후 다시 시도해주세요.")
        : webError(502, "detect_failed", FAILED_MESSAGE);
    }
    const problems = parseLayoutProblems(attempt.data);
    if (!problems) {
      log(false, 502, { blocked_reason: "unparseable_response" });
      return webError(502, "detect_failed", FAILED_MESSAGE);
    }
    log(true, 200);

    return NextResponse.json({
      problems,
      ...(pagesLeft === null ? {} : { pages_left_today: Math.max(pagesLeft, 0) }),
    });
  } finally {
    if (!called) for (const release of releases) await release();
  }
}
