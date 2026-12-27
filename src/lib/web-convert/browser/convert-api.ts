// 변환 서버 호출 — start·problem·finish (설계서 부록 B, 서버 feat/wc-server 기준).
// 모두 같은 출처 쿠키 인증. 네트워크 오류는 던지고, HTTP 오류는 {status, body} 로 돌려준다.

import type { ApiReply, FinishReason } from "./run-conversion.ts";

export interface StartBody {
  /** 같은 번호로 다시 보내면 서버가 같은 변환을 돌려준다(멱등) */
  request_id: string;
  file_name: string;
  problem_count: number;
  image_sha256: string[];
}

export interface ProblemBody {
  idx: number;
  image: { media_type: "image/png" | "image/jpeg"; data: string };
}

async function call(path: string, init: RequestInit): Promise<ApiReply> {
  const res = await fetch(path, { cache: "no-store", ...init });
  const body: unknown = await res.json().catch(() => null);
  const retryAfter = Number(res.headers.get("Retry-After"));
  return {
    status: res.status,
    body: body && typeof body === "object" ? (body as Record<string, unknown>) : {},
    retryAfter: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
  };
}

const json = (body: unknown, extra: RequestInit = {}): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
  ...extra,
});

const base = (conversionId: string) => `/api/web-convert/${encodeURIComponent(conversionId)}`;

export const finishUrl = (conversionId: string) => `${base(conversionId)}/finish`;

export const convertApi = {
  start: (body: StartBody) => call("/api/web-convert/start", json(body, { signal: AbortSignal.timeout(30_000) })),
  problem: (conversionId: string, body: ProblemBody, signal: AbortSignal) => call(`${base(conversionId)}/problem`, json(body, { signal })),
  finish: (conversionId: string, reason: FinishReason) => call(finishUrl(conversionId), json({ reason }, { keepalive: true })),
};

/** 창이 닫힐 때 — sendBeacon(문자열 → text/plain, 서버가 받음). 못 보내면 keepalive fetch. */
export function sendBeaconBody(url: string, body: string): void {
  if (navigator.sendBeacon?.(url, body)) return;
  void fetch(url, { method: "POST", body, keepalive: true }).catch(() => {});
}
