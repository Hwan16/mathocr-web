// 계정 상태 읽기 — 잔액·만료·웹 무료 사용 수·결제 이력·관리자 여부.

import { createAdminClient } from "../../supabase/admin.ts";
import { WEB_FREE_PROBLEM_LIMIT } from "../limits.ts";

export type WebProfile = {
  credits: number;
  expires_at: string | null;
  web_free_used: number;
  file_box_enabled: boolean | null;
  file_box_choice_at: string | null;
};

export type ProfileLookup =
  | { ok: true; profile: WebProfile | null }
  | { ok: false };

export async function loadWebProfile(userId: string): Promise<ProfileLookup> {
  try {
    const { data, error } = await createAdminClient()
      .from("profiles")
      .select("credits, expires_at, web_free_used, file_box_enabled, file_box_choice_at")
      .eq("id", userId)
      .maybeSingle();
    if (error) {
      console.error("[web-convert] profile lookup failed", { error: error.message });
      return { ok: false };
    }
    return { ok: true, profile: (data as WebProfile | null) ?? null };
  } catch (error) {
    console.error("[web-convert] profile lookup threw", {
      error: error instanceof Error ? error.message : String(error),
    });
    return { ok: false };
  }
}

/** 결제 회원 판정(D-061·D-063): completed 이고 amount > 0 인 결제가 하나라도 있으면 true.
 *  조회 실패는 null — 부르는 쪽은 막는 쪽(503)으로 처리한다(무료로 잘못 보고 상한을 건너뛰지 않게). */
export async function loadPaidStatus(userId: string): Promise<boolean | null> {
  try {
    const { data, error } = await createAdminClient()
      .from("payments")
      .select("id")
      .eq("user_id", userId)
      .eq("status", "completed")
      .gt("amount", 0)
      .limit(1);
    if (error) {
      console.error("[web-convert] paid check failed", { error: error.message });
      return null;
    }
    return (data?.length ?? 0) > 0;
  } catch (error) {
    console.error("[web-convert] paid check threw", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** 이 계정의 변환 중 status 'completed' 인 것이 source 별로 하나라도 있는지. 조회 실패는 null(모름). */
async function hasCompletedConversion(userId: string, source: "web" | "app"): Promise<boolean | null> {
  try {
    const { data, error } = await createAdminClient()
      .from("conversions")
      .select("id")
      .eq("user_id", userId)
      .eq("source", source)
      .eq("status", "completed")
      .limit(1);
    if (error) {
      console.error(`[web-convert] ${source} conversion check failed`, { error: error.message });
      return null;
    }
    return (data?.length ?? 0) > 0;
  } catch (error) {
    console.error(`[web-convert] ${source} conversion check threw`, {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/**
 * 이 계정이 웹에서 변환을 성공한 적이 있는지 — status 'completed'(성공한 문제가 하나 이상, 0031 settle)인 웹 변환이 있으면 true.
 * 첫 웹 변환 뒤 PC 프로그램 안내 팝업을 계정당 한 번만 띄우는 근거다(2026-12-12). 브라우저에는 계정 번호도 '봤다' 표시도 남기지 않는다.
 * 조회 실패는 null(모름) — 화면은 모르는 값으로 보고 안내를 띄우지 않는다. /me 의 다른 값은 막지 않는다.
 */
export async function loadHasWebConversion(userId: string): Promise<boolean | null> {
  return hasCompletedConversion(userId, "web");
}

/**
 * 이 계정이 PC 프로그램(앱)으로 변환을 성공한 적이 있는지 — source 'app'(0031 이전 행은 전부 기본값 'app')이고 status 'completed' 인 행이
 * 하나라도 있으면 true. 앱은 한글 파일을 만들었을 때만 'completed' 를 보내고(일부 문제가 실패해도 이미지로 대체해 파일은 나오고 그 몫만 부분
 * 환불), 오류·취소는 'failed'(전액 환불), 3시간 넘게 끝나지 않은 'started' 는 stale cron 이 'failed' 로 바꾼다 — 그래서 'completed' 만 센다.
 * 이미 앱으로 변환해 본 계정에는 첫 웹 변환 뒤 PC 프로그램 안내 팝업을 띄우지 않는다(2026-12-13 사용자 결정).
 * 조회 실패는 null(모름) — 화면은 모르는 값으로 보고 지금 규칙을 따른다. /me 의 다른 값은 막지 않는다.
 */
export async function loadHasAppConversion(userId: string): Promise<boolean | null> {
  return hasCompletedConversion(userId, "app");
}

/** 관리자 계정인지 — 관리자 API 와 같은 기준(profiles.role, 회원은 바꿀 수 없다).
 *  웹 변환을 꺼 둔 동안 확인용으로 열어 줄 때만 쓴다. 조회 실패는 false(꺼진 상태 그대로). */
export async function isAdminAccount(userId: string): Promise<boolean> {
  try {
    const { data, error } = await createAdminClient()
      .from("profiles")
      .select("role")
      .eq("id", userId)
      .maybeSingle();
    if (error) {
      console.error("[web-convert] admin check failed", { error: error.message });
      return false;
    }
    return data?.role === "admin";
  } catch (error) {
    console.error("[web-convert] admin check threw", {
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

export function isExpired(expiresAt: string | null): boolean {
  return expiresAt !== null && new Date(expiresAt).getTime() < Date.now();
}

export function webFreeRemaining(used: number): number {
  return Math.max(WEB_FREE_PROBLEM_LIMIT - used, 0);
}
