// 자동 영역 인식(Gemini 레이아웃 분석) 호출 — 서버 공용 (W2, 2026-12-11).
// 앱 프록시(/api/ocr/gemini-layout)와 웹 변환이 함께 쓴다.
//
// 입력은 부르는 쪽이 이미 검사한 값이다. 인증·분당/일일 호출 상한·공급자 비용 상한·비용 적립·
// 사용 로그·오류 문구는 부르는 쪽(라우트) 몫이다.
//
// 프롬프트는 서버가 소유한다. 클라이언트는 페이지 이미지 1장만 보내므로 임의 지시문 주입 여지가
// 아예 없고(해시 허용 목록 불필요), 프롬프트 개선도 앱 릴리스 없이 서버 배포만으로 가능하다.
//
// 모델 선정 근거: docs/AUTO_DETECT_BETA.md §9 (2026-07-25 실측) — 문제 감지
// Claude와 동률, 사진 시험지에서 인쇄/필기 구분 우세, 쪽당 비용 40%.

import { estimateGeminiCostUsd } from "../ocr-guard.ts";
import type { LayoutBox, LayoutProblem } from "./layout-types.ts";

export const GEMINI_URL_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
export const GEMINI_LAYOUT_ALLOWED_MODELS = ["gemini-3.6-flash"] as const;
export const GEMINI_LAYOUT_DEFAULT_MODEL = "gemini-3.6-flash";
export const GEMINI_LAYOUT_MAX_OUTPUT_TOKENS = 16_000;

// 레이아웃 분석 프롬프트 — 2026-07-25 모델 비교 실험(tools/layout_experiment)에서
// 검증된 문안. 좌표는 Gemini 공식 권장 방식(box_2d, 0~1000 정규화)을 쓴다.
// 소문항은 "묶기" 모드만 제공한다(베타에서 나누기 모드는 실측 검증이 없었음).
export const LAYOUT_PROMPT = `당신은 한국 수학 시험지/문제지 한 페이지의 레이아웃을 분석하는 도구입니다.
각 문제 영역과, 문제 안에 있는 그림 영역의 바운딩 박스를 JSON으로 반환하세요.
모든 박스는 box_2d 형식, 즉 [ymin, xmin, ymax, xmax]를 0~1000으로 정규화한 정수 4개입니다.

[문제 박스 규칙]
- 문제 하나 = 문제 번호부터 그 문제에 속한 모든 내용(발문, 수식, 조건 박스, <보기>, 선택지 ①~⑤, 배점 표시, 답란)을 담는 사각형.
- 경계선에 글자가 닿거나 잘리면 안 됩니다. 여유를 두세요.
- 객관식 선택지 ①~⑤는 반드시 전부 포함하세요. 선택지가 두 줄(윗줄 ①②③ / 아랫줄 ④⑤)인 경우 아랫줄까지 포함했는지 반드시 확인하세요.
- 페이지 머리말/꼬리말, 시험지 제목, 학교·과목·날짜 표시, 단 구분선, 페이지 번호, 로고는 어떤 박스에도 넣지 마세요.
- 2단 레이아웃이면 왼쪽 단 위→아래, 그다음 오른쪽 단 위→아래 순서로 problems 배열에 담으세요.
- 문제 박스끼리는 서로 겹치지 않게 하세요.
- 페이지 끝에서 잘려 다음 페이지로 이어지는 문제도 보이는 부분까지 박스를 만드세요.
- label에는 시험지에 인쇄된 문제 번호를 그대로 적으세요 (예: "1", "13", "서술형 2").
- 한 문제 안에 1), 2) 같은 소문항이 있어도 나누지 말고 큰 문제 번호 단위로 하나의 박스를 만드세요.

[그림 박스 규칙]
- 그림 = 도형, 그래프, 좌표평면, 수직선, 벤다이어그램, 입체도형, 사진 같은 시각 자료.
- 수식, 조건/보기 박스, 선택지, 글자로 된 표는 그림이 아닙니다.
- 그림 박스는 반드시 자기 문제 박스 안에 완전히 포함되어야 합니다.
- 그림의 모든 요소(축, 축 라벨, 눈금 숫자, 꼭짓점 문자, 이름표)가 잘리지 않게 여유를 두세요.
- 그림이 없는 문제는 figures를 빈 배열로 두세요.
- 그림 박스는 시험지에 인쇄된 그림에만 만드세요. 학생이 연필이나 펜으로 손으로 그린 도형, 풀이 스케치, 낙서에는 절대 그림 박스를 만들지 마세요.
- 인쇄된 그림인지 확실하지 않으면 그림 박스를 만들지 마세요.

다음 JSON 형식으로만 답하세요:
{"problems": [{"label": "1", "box_2d": [ymin, xmin, ymax, xmax], "figures": [[ymin, xmin, ymax, xmax]]}]}`;

const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    problems: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          box_2d: { type: "array", items: { type: "integer" } },
          figures: {
            type: "array",
            items: { type: "array", items: { type: "integer" } },
          },
        },
        required: ["label", "box_2d", "figures"],
      },
    },
  },
  required: ["problems"],
};

/** env(GEMINI_LAYOUT_MODEL)의 모델. 허용 목록 밖이면 예외(원인은 부르는 쪽이 서버 로그에만 남긴다). */
export function resolveGeminiLayoutModel(): string {
  const configured = process.env.GEMINI_LAYOUT_MODEL?.trim() || GEMINI_LAYOUT_DEFAULT_MODEL;
  if (!GEMINI_LAYOUT_ALLOWED_MODELS.includes(configured as (typeof GEMINI_LAYOUT_ALLOWED_MODELS)[number])) {
    throw new Error(`Invalid GEMINI_LAYOUT_MODEL: ${configured}`);
  }
  return configured;
}

/** 서버 env 의 Gemini 키(없으면 undefined).
 *  trim(): CLI로 env를 넣을 때 셸 인코딩이 BOM(U+FEFF)·개행을 붙일 수 있고,
 *  그러면 fetch가 헤더 값을 거부한다 (2026-07-26 실사고 — JS trim은 BOM도 제거) */
export function geminiApiKeyFromEnv(): string | undefined {
  return process.env.GEMINI_API_KEY?.trim();
}

/** 검사를 마친 페이지 이미지 1장. */
export type LayoutImage = { mediaType: string; data: string };

export function buildLayoutRequestBody(image: LayoutImage) {
  return {
    contents: [
      {
        role: "user",
        parts: [
          {
            inline_data: {
              mime_type: image.mediaType,
              data: image.data,
            },
          },
          { text: LAYOUT_PROMPT },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: "application/json",
      responseJsonSchema: RESPONSE_SCHEMA,
      maxOutputTokens: GEMINI_LAYOUT_MAX_OUTPUT_TOKENS,
    },
  };
}

export type GeminiUsage = {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
};

/** Gemini 응답 본문(JSON) 중 여기서 읽는 부분. 형태는 믿지 않는다. */
export type GeminiResponseData = {
  usageMetadata?: GeminiUsage;
  error?: { message?: unknown };
  candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>;
} | null;

// 응답의 사용량을 모를 때의 보수 추정 — 입력 2,000 토큰 + 출력 상한 전액
export function conservativeGeminiCostUsd(): number {
  return estimateGeminiCostUsd({
    promptTokenCount: 2_000,
    candidatesTokenCount: GEMINI_LAYOUT_MAX_OUTPUT_TOKENS,
  });
}

export type GeminiLayoutAttempt =
  // 응답을 받아 JSON 까지 읽었다(상태는 성공·실패 모두). estCostUsd = 적립할 비용
  | {
      kind: "response";
      ok: boolean;
      status: number;
      data: GeminiResponseData;
      usage: GeminiUsage;
      estCostUsd: number;
      durationMs: number;
    }
  // 응답을 못 받았다(연결 실패·시간 초과)
  | { kind: "transport_error"; error: unknown; transport: "timeout" | "network"; durationMs: number }
  // 응답은 받았는데 본문을 못 읽었다. 200 이면 과금은 이미 났으므로 costUsd(보수 추정)를 적립한다
  | { kind: "unreadable_body"; ok: boolean; status: number; error: unknown; costUsd: number; durationMs: number };

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

/** 페이지 1장을 레이아웃 분석한다. 예외를 던지지 않고 결과 종류로 돌려준다.
 *  timeoutMs 를 주면 그 시간에 끊는다(주지 않으면 상한 없음 — 앱 프록시 동작). */
export async function callGeminiLayout(
  apiKey: string,
  model: string,
  image: LayoutImage,
  options: { timeoutMs?: number } = {}
): Promise<GeminiLayoutAttempt> {
  const geminiBody = buildLayoutRequestBody(image);

  const startedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(`${GEMINI_URL_BASE}/${model}:generateContent`, {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(geminiBody),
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
  let data: GeminiResponseData;
  try {
    data = await response.json();
  } catch (error) {
    // 200인데 본문 수신/파싱이 깨진 드문 경우도 과금은 이미 발생 — 보수 추정치를 돌려준다
    return {
      kind: "unreadable_body",
      ok: response.ok,
      status: response.status,
      error,
      costUsd: response.ok ? conservativeGeminiCostUsd() : 0,
      durationMs: Date.now() - startedAt,
    };
  }
  const durationMs = Date.now() - startedAt;

  // 비용 추정은 응답 "해석"보다 먼저 한다 — Google 과금은 이미 발생했으므로,
  // 잘리거나 깨진 응답(가장 비싼 호출)이 일일 상한·경보 밖으로 새면 안 된다
  // (2026-07-26 릴리즈 검증에서 발견된 상한 우회 구멍 수정).
  // usageMetadata가 없으면 최악치(출력 상한 전액)로 보수 적립한다.
  const usage = data?.usageMetadata ?? {};
  let estCostUsd = estimateGeminiCostUsd(usage);
  if (response.ok && !(estCostUsd > 0)) {
    estCostUsd = conservativeGeminiCostUsd();
  }
  return { kind: "response", ok: response.ok, status: response.status, data, usage, estCostUsd, durationMs };
}

export type { LayoutBox, LayoutProblem };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Gemini 응답 JSON을 신뢰하지 않고 형태·범위를 검증해 정규화한다.
// 좌표는 0~1000 정수로 클램프, 박스 아닌 항목은 버린다.
export function sanitizeLayoutProblems(parsed: unknown): LayoutProblem[] {
  const clampBox = (b: unknown): LayoutBox | null => {
    if (!Array.isArray(b) || b.length !== 4) return null;
    const vals = b.map((v) =>
      typeof v === "number" && Number.isFinite(v)
        ? Math.min(1000, Math.max(0, Math.round(v)))
        : null
    );
    if (vals.some((v) => v === null)) return null;
    const [ymin, xmin, ymax, xmax] = vals as number[];
    if (ymax <= ymin || xmax <= xmin) return null;
    return [ymin, xmin, ymax, xmax];
  };
  if (!isRecord(parsed) || !Array.isArray(parsed.problems)) return [];
  const out: LayoutProblem[] = [];
  for (const item of parsed.problems.slice(0, 60)) {
    if (!isRecord(item)) continue;
    const box = clampBox(item.box_2d);
    if (!box) continue;
    const figures: LayoutBox[] = [];
    if (Array.isArray(item.figures)) {
      for (const f of item.figures.slice(0, 10)) {
        const fb = clampBox(f);
        if (fb) figures.push(fb);
      }
    }
    out.push({
      label: typeof item.label === "string" ? item.label.slice(0, 20) : "",
      box_2d: box,
      figures,
    });
  }
  return out;
}

/** 성공 응답에서 문제·그림 박스를 꺼낸다. 결과 글이 없거나 JSON 이 아니면 null. */
export function parseLayoutProblems(data: GeminiResponseData): LayoutProblem[] | null {
  try {
    const text: unknown = (data as NonNullable<GeminiResponseData>).candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof text !== "string") throw new Error("no text");
    return sanitizeLayoutProblems(JSON.parse(text));
  } catch {
    return null;
  }
}
