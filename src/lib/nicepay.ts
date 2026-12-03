// 나이스페이 신결제(Server 승인) 서버 전용 헬퍼 — 서명 검증·승인 API.
//
// 신뢰 모델(토스 연동과 동일한 원칙):
//  - 금액은 클라이언트 값을 믿지 않고 orderId의 플랜에서 재계산해 승인 API에 보낸다.
//  - returnUrl·웹훅 페이로드는 시크릿 키 기반 signature 검증을 통과해야만 신뢰한다.
//  - 지급은 grant_plan_credits(멱등: tid가 거래 ID)라 return·웹훅이 중복 실행돼도
//    한 번만 지급된다.
//
// 샌드박스: 키가 S1_/S2_로 시작하면 테스트 상점이며, API 호출도
// sandbox-api.nicepay.co.kr 로 보내야 한다(NICEPAY_API_BASE로 지정).
import { createHash, timingSafeEqual } from "crypto";

const API_BASE = process.env.NICEPAY_API_BASE ?? "https://api.nicepay.co.kr";

export function nicepayConfigured(): boolean {
  return (
    !!process.env.NEXT_PUBLIC_NICEPAY_CLIENT_KEY &&
    !!process.env.NICEPAY_SECRET_KEY
  );
}

function keys(): { clientKey: string; secretKey: string } {
  const clientKey = process.env.NEXT_PUBLIC_NICEPAY_CLIENT_KEY;
  const secretKey = process.env.NICEPAY_SECRET_KEY;
  if (!clientKey || !secretKey) {
    throw new Error("nicepay keys not configured");
  }
  return { clientKey, secretKey };
}

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

// 서명 비교 — 글자 하나씩 비교하다 멈추는 === 대신 일정 시간 비교(2026-12-03 점검 M3, 위생 차원).
// 길이가 다르면 바로 false(서명 길이는 비밀이 아니다).
function safeEqual(expected: string, received: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(received, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

// 결제창 인증 결과(returnUrl POST)의 위변조 검증
// signature = hex(sha256(authToken + clientId + amount + secretKey))
export function verifyAuthSignature(p: {
  authToken: string;
  amount: string;
  signature: string;
}): boolean {
  const { clientKey, secretKey } = keys();
  return (
    safeEqual(sha256Hex(p.authToken + clientKey + p.amount + secretKey), p.signature)
  );
}

// 웹훅 페이로드의 위변조 검증
// signature = hex(sha256(tid + amount + ediDate + secretKey))
export function verifyWebhookSignature(p: {
  tid: string;
  amount: string | number;
  ediDate: string;
  signature: string;
}): boolean {
  const { secretKey } = keys();
  return safeEqual(sha256Hex(`${p.tid}${p.amount}${p.ediDate}${secretKey}`), p.signature);
}

export type NicePayment = {
  resultCode?: string;
  resultMsg?: string;
  status?: string;
  tid?: string;
  orderId?: string;
  amount?: number;
} | null;

// 결제 승인 — POST /v1/payments/{tid} (Basic 인증: base64(clientKey:secretKey))
//
// null = 승인 결과를 모른다(시간 초과·연결 끊김·응답 해석 불가) — 카드 승인이 실제로 됐을 수도
// 있으므로 부르는 쪽은 '실패'로 단정하지 말고 '확인 중'으로 안내해야 한다. 승인이 됐다면 나이스
// 웹훅(승인 통보)이 따로 와서 크레딧을 지급한다(2026-12-03 점검 M3: 시간 제한이 없어 나이스가
// 응답하지 않으면 함수가 끝까지 붙잡혀 있던 것).
const APPROVE_TIMEOUT_MS = 25_000;

export async function approvePayment(
  tid: string,
  amount: number
): Promise<NicePayment> {
  const { clientKey, secretKey } = keys();
  try {
    const res = await fetch(
      `${API_BASE}/v1/payments/${encodeURIComponent(tid)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${clientKey}:${secretKey}`).toString("base64")}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ amount }),
        cache: "no-store",
        signal: AbortSignal.timeout(APPROVE_TIMEOUT_MS),
      }
    );
    // 응답을 글자로 먼저 받아 해석한다 — 게이트웨이 502/504 HTML이나 resultCode 없는 5xx JSON은
    // 승인 여부를 알 수 없는 응답이라 '실패(청구 안 됨)'가 아니라 null(결과 모름)로 돌려준다.
    // 사후 원인 분석용으로 상태 코드와 본문 앞부분을 남긴다(2026-12-03 묶음 S 리뷰 m-1).
    const rawText = await res.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }
    const isObject =
      !!parsed && typeof parsed === "object" && !Array.isArray(parsed);
    const hasResultCode =
      isObject && typeof (parsed as { resultCode?: unknown }).resultCode === "string";
    // resultCode가 없을 때: 5xx·408(요청 시간 초과)·2xx는 승인 여부를 알 수 없어 null,
    // 그 밖의 4xx는 승인 단계 전 거절(키 오류 등)이라 '실패'로 두되 원인 로그를 남긴다
    // (묶음 S 재검토 S-2).
    const unknownWithoutCode =
      !hasResultCode && (res.status >= 500 || res.status === 408 || res.ok);
    if (!isObject || unknownWithoutCode) {
      console.error("[nicepay] approve response unreadable (result unknown)", {
        tid,
        status: res.status,
        body: rawText.slice(0, 200),
      });
      return null;
    }
    if (!hasResultCode) {
      console.warn("[nicepay] approve rejected without resultCode", {
        tid,
        status: res.status,
        body: rawText.slice(0, 200),
      });
    }
    return parsed as NicePayment;
  } catch (error) {
    console.error("[nicepay] approve request failed (result unknown)", {
      tid,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    });
    return null;
  }
}
