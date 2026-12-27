import { createClient } from "@/lib/supabase/server";
import { headers } from "next/headers";
import type { User } from "@supabase/supabase-js";

/**
 * 웹 변환 통로 전용 인증 — 쿠키 세션만 본다(설계서 §2-3).
 *
 * Authorization 헤더가 붙은 요청은 바로 거절한다. getAuthUser()는 Bearer 를 먼저 받으므로
 * 웹 통로에 쓰지 않는다 — 앱 토큰으로 웹 전용 규칙(Origin·B2·IP 상한)을 우회하지 못하게.
 */
export async function getCookieAuthUser(): Promise<User | null> {
  const headerStore = await headers();
  if (headerStore.get("authorization") !== null) return null;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user;
}
