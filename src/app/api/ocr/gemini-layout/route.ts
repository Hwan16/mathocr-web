import { getBearerAuthUser } from "@/lib/supabase/auth-helper";
import { createAdminClient } from "@/lib/supabase/admin";
import { ensureUsableCredits } from "@/lib/supabase/credit-guard";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  checkAndCountUserCall,
  isDailyCostBlocked,
  recordCost,
  logOcrUsage,
} from "@/lib/ocr-guard";
import {
  callGeminiLayout,
  geminiApiKeyFromEnv,
  parseLayoutProblems,
  resolveGeminiLayoutModel,
} from "@/lib/ocr/gemini-layout-call";
import { after, NextRequest, NextResponse } from "next/server";

// 자동 영역 인식 프록시 (v2.2.0)
// 데스크톱 앱 → 우리 서버 → Gemini API (API 키는 서버에만).
//
// claude 라우트와 다른 점: 프롬프트를 서버가 소유한다(지시문·모델·호출은 공용 함수
// gemini-layout-call.ts — 웹 변환과 함께 쓴다). 클라이언트는 페이지 이미지 1장만 보내므로
// 임의 지시문 주입 여지가 아예 없다(해시 허용 목록 불필요).
// 자동 인식 1회 = 최대 20페이지(앱 상한) → 분당 30이면 정상 사용을 막지 않는다
const RATE_LIMIT = 30;
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_IMAGE_BASE64_LENGTH = 2_800_000;
// 데스크톱 layout_analyzer가 보내는 형식과 일치 (structure_analyzer와 동일 목록)
const ALLOWED_IMAGE_MEDIA_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/bmp",
  "image/webp",
]);
const ALLOWED_BODY_KEYS = new Set(["image"]);

function errorResponse(message: string, status: number, headers?: HeadersInit) {
  return NextResponse.json({ error: message }, { status, headers });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateBody(body: unknown):
  | { ok: true; mediaType: string; data: string }
  | { ok: false; message: string; status: number } {
  if (!isRecord(body)) {
    return { ok: false, message: "요청 형식이 올바르지 않습니다.", status: 400 };
  }
  const unknownKeys = Object.keys(body).filter((k) => !ALLOWED_BODY_KEYS.has(k));
  if (unknownKeys.length > 0) {
    return {
      ok: false,
      message: `허용되지 않은 요청 필드입니다: ${unknownKeys.join(", ")}`,
      status: 400,
    };
  }
  const image = body.image;
  if (
    !isRecord(image) ||
    typeof image.media_type !== "string" ||
    !ALLOWED_IMAGE_MEDIA_TYPES.has(image.media_type) ||
    typeof image.data !== "string" ||
    image.data.length === 0
  ) {
    return { ok: false, message: "이미지 형식이 올바르지 않습니다.", status: 400 };
  }
  if (image.data.length > MAX_IMAGE_BASE64_LENGTH) {
    return {
      ok: false,
      message: "이미지 크기가 너무 큽니다. 2MB 이하 이미지로 다시 시도해주세요.",
      status: 413,
    };
  }
  return { ok: true, mediaType: image.media_type, data: image.data };
}

// 앱 토큰(Bearer)만 받는다 — 웹의 문제 찾기는 /api/web-convert/detect (상한이 다르다)
export async function POST(request: NextRequest) {
  const user = await getBearerAuthUser();
  if (!user) {
    return errorResponse("인증되지 않았습니다.", 401);
  }

  const rateLimit = await checkRateLimit(
    `ocr:gemini:${user.id}`,
    RATE_LIMIT,
    RATE_LIMIT_WINDOW_MS
  );
  if (!rateLimit.allowed) {
    return errorResponse("잠시 후 다시 시도해주세요. (분당 시도 횟수 초과)", 429, {
      "Retry-After": String(rateLimit.retryAfter),
    });
  }

  // 자동 인식은 크레딧을 차감하지 않는 무료 기능이지만, 잔액 0·만료 계정의
  // 공짜 API 사용은 막는다 (claude/mathpix 프록시와 동일 게이트)
  const creditCheck = await ensureUsableCredits(user.id);
  if (!creditCheck.ok) {
    return errorResponse(creditCheck.message, creditCheck.status);
  }

  // 키는 BOM·개행을 지워 읽는다(geminiApiKeyFromEnv).
  // 오류 응답에 업스트림/설정 내부 정보를 싣지 않는다 — 모델명은 대외 비공개
  // 방침이고, 데스크톱 앱은 이 error 문자열을 실패 다이얼로그에 그대로 띄운다.
  // 원인은 서버 로그에만 남긴다 (2026-07-26 릴리즈 검증 후속).
  const apiKey = geminiApiKeyFromEnv();
  if (!apiKey) {
    console.error("[gemini-layout] GEMINI_API_KEY not configured");
    return errorResponse(
      "자동 인식 서버 설정에 문제가 있습니다. 잠시 후 다시 시도해주세요.",
      500
    );
  }

  let model: string;
  try {
    model = resolveGeminiLayoutModel();
  } catch (error) {
    console.error("[gemini-layout] invalid model config", {
      error: error instanceof Error ? error.message : String(error),
    });
    return errorResponse(
      "자동 인식 서버 설정에 문제가 있습니다. 잠시 후 다시 시도해주세요.",
      500
    );
  }

  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return errorResponse("요청 JSON을 읽을 수 없습니다.", 400);
    }
    const validated = validateBody(body);
    if (!validated.ok) {
      return errorResponse(validated.message, validated.status);
    }

    const callCheck = await checkAndCountUserCall("gemini", user.id);
    if (!callCheck.allowed) {
      logOcrUsage({
        provider: "gemini", user_id: user.id, ok: false, status: 429,
        duration_ms: 0, blocked_reason: "user_daily_call_limit",
      });
      return errorResponse(
        "오늘 처리 가능한 횟수를 초과했습니다. 내일 다시 시도해주세요.",
        429
      );
    }

    const costGate = await isDailyCostBlocked("gemini");
    if (costGate.blocked) {
      logOcrUsage({
        provider: "gemini", user_id: user.id, ok: false, status: 503,
        duration_ms: 0, blocked_reason: "daily_cost_limit",
      });
      return errorResponse(
        "일일 처리 한도에 도달했습니다. 내일 다시 시도해주세요. 문의: aimathocr.official@gmail.com",
        503
      );
    }

    // 앱 통로는 전처럼 시간 상한 없이 부른다
    const attempt = await callGeminiLayout(apiKey, model, {
      mediaType: validated.mediaType,
      data: validated.data,
    });
    // 연결 실패는 전처럼 바깥 catch(고정 문구 500)로 넘긴다
    if (attempt.kind === "transport_error") {
      throw attempt.error;
    }
    if (attempt.kind === "unreadable_body") {
      // 200인데 본문 수신/파싱이 깨진 드문 경우도 과금은 이미 발생 —
      // 보수 적립 후 바깥 catch(고정 문구 500)로 넘긴다
      if (attempt.ok) {
        await recordCost("gemini", attempt.costUsd);
      }
      throw attempt.error;
    }
    const { data, usage, estCostUsd, durationMs } = attempt;

    // 비용 적립은 응답 "해석"보다 먼저 한다 — 추정(사용량이 없으면 최악치)은 공용 함수가 했다
    await recordCost("gemini", estCostUsd);

    if (!attempt.ok) {
      // 업스트림 원본 메시지(모델명 포함 가능)는 로그에만 — 클라이언트에는 고정 문구
      console.error("[gemini-layout] upstream error", {
        status: attempt.status,
        message:
          typeof data?.error?.message === "string" ? data.error.message : null,
      });
      logOcrUsage({
        provider: "gemini", user_id: user.id, ok: false,
        status: attempt.status, duration_ms: durationMs,
        est_cost_usd: Number(estCostUsd.toFixed(6)),
      });
      return errorResponse(
        attempt.status === 429
          ? "요청이 많아 잠시 후 다시 시도해주세요."
          : "자동 인식 서버에 일시적인 문제가 발생했습니다. 잠시 후 다시 시도해주세요.",
        attempt.status === 429 ? 429 : 502
      );
    }

    const problems = parseLayoutProblems(data);
    if (!problems) {
      logOcrUsage({
        provider: "gemini", user_id: user.id, ok: false, status: 502,
        duration_ms: durationMs, blocked_reason: "unparseable_response",
        est_cost_usd: Number(estCostUsd.toFixed(6)),
      });
      return errorResponse("분석 결과를 해석하지 못했습니다. 다시 시도해주세요.", 502);
    }

    logOcrUsage({
      provider: "gemini", user_id: user.id, ok: true, status: 200,
      duration_ms: durationMs, est_cost_usd: Number(estCostUsd.toFixed(6)),
      input_tokens: usage.promptTokenCount ?? 0,
      output_tokens:
        (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
    });

    // 관리자 유저 상세 "자동 인식 사용" 표시용 영구 기록 (0023). 위 콘솔
    // 로그와 달리 Supabase에 남는다. after()로 응답 반환 뒤에 실행해 분석
    // 응답 지연에 더해지지 않으며(Vercel이 함수 종료 전 완료 보장), 테이블
    // 미적용·일시 장애로 실패해도 로그만 남긴다 (fail-open).
    const figureCount = problems.reduce((n, p) => n + p.figures.length, 0);
    const problemCount = problems.length;
    after(async () => {
      try {
        const { error: usageInsertError } = await createAdminClient()
          .from("auto_detect_usage")
          .insert({
            user_id: user.id,
            problem_count: problemCount,
            figure_count: figureCount,
          });
        if (usageInsertError) {
          console.error("[gemini-layout] usage insert failed", {
            message: usageInsertError.message,
          });
        }
      } catch (usageInsertError) {
        console.error("[gemini-layout] usage insert failed", {
          error:
            usageInsertError instanceof Error
              ? usageInsertError.message
              : String(usageInsertError),
        });
      }
    });

    return NextResponse.json({
      problems,
      usage: {
        input_tokens: usage.promptTokenCount ?? 0,
        output_tokens:
          (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
      },
    });
  } catch (error) {
    // error.message에 업스트림/런타임 내부 정보가 실릴 수 있어 원문은 로그에만
    console.error("[gemini-layout] proxy error", {
      error: error instanceof Error ? error.message : String(error),
    });
    return errorResponse(
      "자동 인식 서버에 일시적인 문제가 발생했습니다. 잠시 후 다시 시도해주세요.",
      500
    );
  }
}
