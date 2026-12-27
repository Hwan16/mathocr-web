// 웹 변환 DB 함수(0031_web_convert.sql·0032_email_abuse_ledger.sql)의 이름·인자·반환 모양.
//
// 12-12 통합 때 SQL 본문과 한 줄씩 대조해 맞췄다(인자 이름·기본값·반환 키·오류 코드).
//  · 인자(Args)는 여기, 반환 모양(Result)은 src/lib/supabase/types.ts 한 곳 — 같은 모양을 두 곳에 적어 어긋나지 않게
//    여기서는 가져다 다시 내보낸다. 새 오류 코드·반환 키는 types.ts 에만 더하면 된다(컴파일러가 라우트의 빠진 처리를 알려 준다).
//  · SQL 을 고치면(마이그레이션) 이 파일·types.ts·test-support/fake-db.ts 를 함께 고친다.
//    진짜 SQL 은 tools/web_convert_db 시나리오 시험이 돌려 본다.

import type {
  BeginWebItemResult,
  RecordWebItemResult,
  SettleWebConversionResult,
  StartWebConversionResult,
} from "../../supabase/types.ts";

export type { BeginWebItemResult, RecordWebItemResult, SettleWebConversionResult, StartWebConversionResult };

/** 서버가 오류로 구분해서 다루는 값들 — types.ts 의 반환 모양에서 뽑는다 */
export type StartWebConversionError = Extract<StartWebConversionResult, { success: false }>["error"];
export type BeginWebItemError = Extract<BeginWebItemResult, { allowed: false }>["error"];

export type StartWebConversionArgs = {
  p_user_id: string;
  p_problem_count: number;
  p_pdf_name: string;
  p_request_id: string;
  p_image_hashes: string[];
  p_free_limit: number;
  p_max_problems: number;
  /** 로그인 이메일 지문(src/lib/email-ledger.ts, 64자 소문자 16진수). 빼면(SQL 기본값 null) 같은 메일함 이어받기를 하지 않는다. */
  p_email_hmac?: string;
};

export type BeginWebItemArgs = {
  p_conversion_id: string;
  p_user_id: string;
  p_idx: number;
  p_image_sha256: string;
  p_max_attempts: number;
  p_max_age_minutes: number;
  p_running_grace_seconds: number;
};

export type RecordWebItemArgs = {
  p_conversion_id: string;
  p_user_id: string;
  p_idx: number;
  p_attempt: number;
  p_ok: boolean;
  p_error_code: string | null;
  p_cost_usd: number;
  p_running_grace_seconds: number;
};

export type SettleReason = "done" | "cancel" | "breaker" | "unload" | "timeout" | "stale_24h";

export type SettleWebConversionArgs = {
  p_conversion_id: string;
  p_user_id: string;
  p_reason: SettleReason;
  p_running_grace_seconds: number;
};

export type WebRpc = {
  start_web_conversion: [StartWebConversionArgs, StartWebConversionResult];
  begin_web_item: [BeginWebItemArgs, BeginWebItemResult];
  record_web_item: [RecordWebItemArgs, RecordWebItemResult];
  settle_web_conversion: [SettleWebConversionArgs, SettleWebConversionResult];
};

/** createAdminClient() 처럼 rpc 만 있으면 된다(타입 없는 클라이언트). */
export type RpcCaller = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

/** 웹 DB 함수 호출 — 오류(DB·네트워크)는 예외 대신 error 문자열로 돌려준다. */
export async function callWebRpc<K extends keyof WebRpc>(
  client: RpcCaller,
  name: K,
  args: WebRpc[K][0]
): Promise<{ data: WebRpc[K][1]; error: null } | { data: null; error: string }> {
  try {
    const { data, error } = await client.rpc(name, args as unknown as Record<string, unknown>);
    if (error) return { data: null, error: error.message };
    if (!data || typeof data !== "object") return { data: null, error: "empty rpc result" };
    return { data: data as WebRpc[K][1], error: null };
  } catch (error) {
    return { data: null, error: error instanceof Error ? error.message : String(error) };
  }
}
