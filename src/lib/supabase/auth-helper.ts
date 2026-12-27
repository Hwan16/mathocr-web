import { createClient } from "@/lib/supabase/server";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { headers } from "next/headers";
import type { User } from "@supabase/supabase-js";

/**
 * 인증된 사용자 가져오기
 * 1) Bearer 토큰 (데스크톱 앱)
 * 2) 쿠키 기반 세션 (웹 브라우저)
 * 둘 다 지원
 */
export async function getAuthUser(): Promise<User | null> {
  const headerStore = await headers();
  const authorization = headerStore.get("authorization");

  // Bearer 토큰이 있으면 토큰 기반 인증
  if (authorization?.startsWith("Bearer ")) {
    const token = authorization.slice(7);
    const supabase = createSupabaseClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { autoRefreshToken: false, persistSession: false },
      }
    );
    const { data: { user } } = await supabase.auth.getUser();
    return user;
  }

  // 쿠키 기반 인증 (웹)
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user;
}

/**
 * Bearer 토큰(데스크톱 앱)만 받는다 — 쿠키 세션은 보지 않는다.
 * 앱 전용 통로(크레딧 차감·변환 완료·OCR 프록시·오류 로그)가 웹 쿠키로 불려 웹 무료 상한을 돌아가지 못하게 한다.
 */
export async function getBearerAuthUser(): Promise<User | null> {
  const headerStore = await headers();
  const authorization = headerStore.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return null;

  const token = authorization.slice(7).trim();
  if (!token) return null;
  const supabase = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { autoRefreshToken: false, persistSession: false },
    }
  );
  const { data: { user } } = await supabase.auth.getUser();
  return user;
}
