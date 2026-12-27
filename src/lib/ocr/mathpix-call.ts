// Mathpix 호출 — 서버 공용 (W2, 2026-12-11). 앱 프록시(/api/ocr/mathpix)와 웹 변환이 함께 쓴다.
//
// 입력은 부르는 쪽이 이미 검사한 값이다. 인증·분당/일일 호출 상한·공급자 비용 상한·비용 적립·
// 사용 로그는 부르는 쪽(라우트) 몫이다 — 앱 통로와 웹 통로는 확인 순서와 적립처가 다르다.

export const MATHPIX_API_URL = "https://api.mathpix.com/v3/text";

// 웹 변환의 Mathpix 시간 상한 [제안 — 설계서 §2-4-1]. 앱 프록시는 지금처럼 상한 없이 부른다
// (앱은 60초를 기다린다 — 여기서 상한을 새로 걸면 회원 변환 동작이 바뀐다).
export const MATHPIX_WEB_TIMEOUT_MS = 15_000;

export type MathpixCredentials = { appId: string; appKey: string };

/** 서버 env 의 Mathpix 키. 하나라도 비어 있으면 null. */
export function mathpixCredentialsFromEnv(): MathpixCredentials | null {
  const appId = process.env.MATHPIX_APP_ID;
  const appKey = process.env.MATHPIX_APP_KEY;
  if (!appId || !appKey) return null;
  return { appId, appKey };
}

/** 검사를 마친 요청 값 — src 는 data: URL, formats 는 문자열 배열. */
export type MathpixInput = { src: string; formats: string[] };

/** Mathpix 로 보낼 본문. 구분자·rm_spaces·데이터 보존 거부는 서버가 고정한다
 *  (옛 앱이 보내는 구분자·rm_spaces 값은 받지 않는다). */
export function buildMathpixBody(input: MathpixInput) {
  return {
    src: input.src,
    formats: input.formats,
    math_inline_delimiters: ["$", "$"],
    math_display_delimiters: ["$$", "$$"],
    rm_spaces: true,
    // Mathpix 기본값은 입력 이미지를 최대 90일 보존(품질 개선 활용) —
    // 개인정보처리방침(목적 달성 시 삭제)과 맞추기 위해 서버에서 opt-out 고정.
    metadata: { improve_mathpix: false },
  };
}

/** Mathpix 응답 본문(JSON). 200 이어도 error 필드가 올 수 있다(인식 불가 등). */
export type MathpixData = Record<string, unknown>;

export type MathpixAttempt =
  // 응답을 받아 JSON 까지 읽었다(상태는 성공·실패 모두)
  | { kind: "response"; ok: boolean; status: number; data: MathpixData; durationMs: number }
  // 응답을 못 받았다(연결 실패·시간 초과)
  | { kind: "transport_error"; error: unknown; transport: "timeout" | "network"; durationMs: number }
  // 응답은 받았는데 본문이 JSON 이 아니다(앞단 오류 페이지 등)
  | { kind: "unreadable_body"; error: unknown; status: number; durationMs: number };

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

/** Mathpix 를 한 번 부른다. 예외를 던지지 않고 결과 종류로 돌려준다.
 *  timeoutMs 를 주면 그 시간에 끊는다(주지 않으면 상한 없음 — 앱 프록시 동작). */
export async function callMathpix(
  credentials: MathpixCredentials,
  input: MathpixInput,
  options: { timeoutMs?: number } = {}
): Promise<MathpixAttempt> {
  const mathpixBody = buildMathpixBody(input);

  const startedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(MATHPIX_API_URL, {
      method: "POST",
      headers: {
        "app_id": credentials.appId,
        "app_key": credentials.appKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(mathpixBody),
      ...(options.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : {}),
    });
  } catch (error) {
    return {
      kind: "transport_error",
      error,
      transport: isTimeoutError(error) ? "timeout" : "network",
      durationMs: Date.now() - startedAt,
    };
  }

  let data: MathpixData;
  try {
    data = await response.json();
  } catch (error) {
    return { kind: "unreadable_body", error, status: response.status, durationMs: Date.now() - startedAt };
  }
  const durationMs = Date.now() - startedAt;
  return { kind: "response", ok: response.ok, status: response.status, data, durationMs };
}

export type MathpixOutcome =
  | { ok: true; text: string }
  | { ok: false; retryable: boolean; reason: string };

/** 앱과 같은 실패 분류 (app: ocr_pipeline._is_retryable · ocr_engine._call_api · api_client.APIError).
 *  - 재시도 가능: 시간 초과·연결 실패·본문 해석 실패·429·5xx, 그리고 200 인데 error 필드
 *    (앱은 이것을 "Mathpix API 오류"로 보고 재시도한다). 앱은 재시도 뒤에도 실패하면 Claude 단독으로 넘어간다.
 *  - 재시도 불가: 그 밖의 4xx — 이 문제는 실패. */
export function classifyMathpixAttempt(attempt: MathpixAttempt): MathpixOutcome {
  if (attempt.kind === "transport_error") {
    return { ok: false, retryable: true, reason: attempt.transport };
  }
  if (attempt.kind === "unreadable_body") {
    return { ok: false, retryable: true, reason: `unreadable_http_${attempt.status}` };
  }
  if (!attempt.ok) {
    const retryable = attempt.status === 429 || attempt.status >= 500;
    return { ok: false, retryable, reason: `http_${attempt.status}` };
  }
  if (attempt.data !== null && typeof attempt.data === "object" && "error" in attempt.data) {
    return { ok: false, retryable: true, reason: "mathpix_error" };
  }
  const text = attempt.data?.text;
  return { ok: true, text: typeof text === "string" ? text : "" };
}
