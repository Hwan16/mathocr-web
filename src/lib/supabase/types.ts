export type UserRole = "user" | "admin";

export interface Profile {
  id: string;
  email: string;
  role: UserRole;
  credits: number;
  expires_at: string | null;
  /** 가입 무료 크레딧 지급(또는 거절) 처리 시각 (0027) */
  signup_credits_granted_at: string | null;
  /** 탈퇴 전에 받은 적 있어 지급하지 않은 계정 (0032) */
  signup_credits_denied_at: string | null;
  /** 결제한 적 없는 계정의 웹 누적 사용 문제 수 — 진행 중 예약 포함 (0031) */
  web_free_used: number;
  /** 같은 메일함(탈퇴 전 계정·다른 계정)에서 이어받은 웹 사용 수 (0032) */
  web_free_inherited: number;
  /** 이 계정이 써 온 이메일의 지문(HMAC) 목록 — 원문 아님 (0032) */
  email_hmacs: string[];
  created_at: string;
  updated_at: string;
}

export interface Payment {
  id: string;
  user_id: string;
  amount: number;
  credits_added: number;
  pg_transaction_id: string | null;
  status: "pending" | "completed" | "failed" | "refunded";
  created_at: string;
}

/** 'cancelling' 은 웹 변환만: 그만두는 중(진행 중인 칸이 끝나면 정산) (0031) */
export type ConversionStatus = "started" | "cancelling" | "completed" | "failed";
export type ConversionSource = "app" | "web";

export interface Conversion {
  id: string;
  user_id: string;
  pdf_name: string | null;
  problem_count: number;
  solution_count: number;
  ai_solution_count: number;
  ai_solution_credits: number;
  credits_used: number;
  refunded_credits: number;
  status: ConversionStatus;
  request_id: string | null;
  source: ConversionSource;
  /** 이 변환이 profiles.web_free_used 에 올려 둔 수 (결제 회원은 0) */
  web_free_reserved: number;
  web_last_activity_at: string | null;
  web_outage_logged_at: string | null;
  created_at: string;
}

/** 웹 변환의 문제 칸 (0031). 인식 내용은 저장하지 않는다. */
export interface WebConvertItem {
  conversion_id: string;
  idx: number;
  image_sha256: string;
  status: "pending" | "running" | "ok" | "failed";
  attempts: number;
  error_code: string | null;
  est_cost_usd: number;
  updated_at: string;
}

// ── 웹 변환 RPC 반환값 (0031) — 서버(service_role)만 부른다 ──

export type StartWebConversionResult =
  | {
      success: true;
      conversion_id: string;
      remaining_credits: number;
      paid: boolean;
      /** 결제 회원은 null */
      web_free_remaining: number | null;
      replayed?: true;
    }
  | { success: false; error: "expired"; expires_at: string }
  | { success: false; error: "insufficient_credits"; credits: number; required: number }
  | { success: false; error: "web_free_limit"; remaining: number }
  | {
      success: false;
      error:
        | "invalid_limits"
        | "invalid_request_id"
        | "invalid_count"
        | "invalid_hashes"
        | "invalid_email_hmac"
        | "user_not_found"
        | "request_mismatch";
    };

export type BeginWebItemResult =
  | { allowed: true; attempt: number; is_free: boolean }
  | {
      allowed: false;
      error:
        | "not_found"
        | "cancelling"
        | "already_settled"
        | "not_active"
        | "bad_index"
        | "image_mismatch"
        | "already_ok"
        | "already_running"
        | "attempts_exhausted"
        /** 읽을 수 없는 문제·취소한 칸 — 다시 시도해도 AI 비용만 든다 */
        | "not_retryable";
    };

/** apply_email_identity 반환값 (0032) */
export type ApplyEmailIdentityResult =
  // web_free_used: 프로필이 없으면(방금 탈퇴) null — 0032 는 그때 '적을 값'을 만들지 않는다
  | { success: true; granted_before: boolean; web_free_used: number | null }
  | { success: false; error: "invalid_email_hmac" };

export type RecordWebItemResult =
  | { success: false; error: "not_found" }
  | { success: true; counted: false; error: "already_settled" | "stale_attempt" }
  | { success: true; counted: true; ok: boolean; settle_now: boolean };

interface SettleCommon {
  success: true;
  new_credits: number;
  web_free_used: number;
  web_free_reserved: number;
  /** 서버가 남긴 칸 기록에 AI 서비스 장애가 있음 */
  provider_outage: boolean;
  /** 이번 호출이 장애 기록(error_logs)을 처음 남김 → 이때만 관리자 알림 */
  outage_logged: boolean;
}

export type SettleWebConversionResult =
  | { success: false; error: "not_found" }
  | (SettleCommon & { pending: true; status: "cancelling"; running: number })
  | (SettleCommon & {
      pending?: undefined;
      /** 이미 정산된 변환을 다시 부름 */
      replayed?: true;
      status: "completed" | "failed";
      ok_count: number;
      refunded: number;
    });

export interface ErrorLog {
  id: string;
  user_id: string;
  conversion_id: string | null;
  error_type: string;
  error_message: string;
  stack_trace: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface UserConsent {
  id: string;
  user_id: string | null; // 탈퇴 시 SET NULL (증적은 보존)
  email: string | null; // 탈퇴 후 식별용 이메일 스냅샷
  doc_type: "terms" | "privacy";
  version: string;
  agreed: boolean;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
}

export interface DeductCreditsResult {
  success: boolean;
  error?: string;
  conversion_id?: string;
  remaining_credits?: number;
  credits?: number;
  required?: number;
  expires_at?: string;
}

export interface AddCreditsResult {
  success: boolean;
  payment_id?: string;
  new_credits?: number;
}
