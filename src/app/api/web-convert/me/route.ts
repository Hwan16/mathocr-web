// 웹 변환 화면의 첫 상태 — 잔액·만료·결제 여부·무료 칸·파일함 설정·켜짐 여부(설계서 §2-3·부록 B).

import { NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/rate-limit";
import { claimSignupCredits } from "@/lib/signup-credits";
import { isWebConvertDisabled, isWebConvertDisabledForVisitor } from "@/lib/service-flags";
import { getCookieAuthUser } from "@/lib/supabase/cookie-auth";
import { webFreeDisplay } from "@/lib/web-convert/free-display";
import { WEB_MAX_PROBLEMS, WEB_RATE_ME, WEB_RATE_WINDOW_MS } from "@/lib/web-convert/limits";
import {
  isAdminAccount,
  isExpired,
  loadHasAppConversion,
  loadHasWebConversion,
  loadPaidStatus,
  loadWebProfile,
} from "@/lib/web-convert/server/account";
import { WEB_MESSAGES, webError } from "@/lib/web-convert/server/http";

export const dynamic = "force-dynamic";

// 로그인한 사람마다 다른 응답이다 — CDN·브라우저 공유 캐시에 남으면 앞사람의 상태가 다음 사람에게 보인다.
// (화면은 계정 번호를 이 응답의 user_id 에서만 얻는다.) 오류 응답도 같은 규칙.
const PRIVATE = { "Cache-Control": "private, no-store" } as const;

export async function GET() {
  const user = await getCookieAuthUser();
  if (!user) {
    // 방문자도 가입 전에 닫힌 것을 알 수 있게 스위치 상태를 싣는다(관리자 예외 없는 값)
    return webError(
      401,
      "unauthorized",
      WEB_MESSAGES.unauthorized,
      { logged_in: false, enabled: !(await isWebConvertDisabledForVisitor()) },
      PRIVATE
    );
  }
  const rate = await checkRateLimit(`web:me:${user.id}`, WEB_RATE_ME, WEB_RATE_WINDOW_MS);
  if (!rate.allowed) {
    return webError(429, "rate", WEB_MESSAGES.rate, {}, { ...PRIVATE, "Retry-After": String(rate.retryAfter) });
  }

  // 가입 크레딧 안전망 — 인증 링크 세션·비밀번호 재설정으로 들어와 로그인 라우트를 건너뛴 계정이
  // 첫 문제 찾기에서 '크레딧 0'으로 막히지 않게(GET /api/credits 와 같은 역할). 계정당 1회는 RPC 가 보장.
  await claimSignupCredits(user);

  const [lookup, paid, disabled, webConverted, appConverted] = await Promise.all([
    loadWebProfile(user.id),
    loadPaidStatus(user.id),
    isWebConvertDisabled(),
    loadHasWebConversion(user.id),
    loadHasAppConversion(user.id),
  ]);
  if (!lookup.ok || paid === null) {
    return webError(503, "paid_check_failed", WEB_MESSAGES.paidCheckFailed, {}, PRIVATE);
  }
  const profile = lookup.profile;
  if (!profile) {
    return webError(404, "no_profile", "프로필을 찾을 수 없습니다.", {}, PRIVATE);
  }

  const fileBoxEnabled = profile.file_box_enabled ?? true;
  // 무료 칸은 남은 크레딧 그대로(비결제 1~15). 결제 회원과 크레딧 16개 이상은 null — 결제 회원의 1~10 칸은 화면이 크레딧으로 그린다
  const freeCells = webFreeDisplay(paid, profile.credits);
  return NextResponse.json(
    {
      logged_in: true,
      // 서버가 쿠키 세션으로 확인한 계정 번호 — 화면이 '누구의 상태인지' 가리는 유일한 근거
      user_id: user.id,
      credits: profile.credits,
      expires_at: profile.expires_at,
      expired: isExpired(profile.expires_at),
      paid,
      web_free_limit: freeCells.limit,
      web_free_remaining: freeCells.remaining,
      file_box: { enabled: fileBoxEnabled, needs_choice: fileBoxEnabled && !profile.file_box_choice_at },
      // 꺼 둔 동안에도 관리자에게는 켜진 것으로(확인용)
      enabled: !disabled || (await isAdminAccount(user.id)),
      max_problems: WEB_MAX_PROBLEMS,
      // 웹에서 변환을 성공한 적이 있는지(null = 조회 실패·모름). 첫 변환 뒤 PC 프로그램 안내를 계정당 한 번만 띄우는 근거
      web_converted: webConverted,
      // PC 프로그램(앱)으로 변환을 성공한 적이 있는지(null = 조회 실패·모름). 이미 앱을 써 본 계정에는 그 안내 팝업을 띄우지 않는다(2026-12-13)
      app_converted: appConverted,
    },
    { headers: PRIVATE }
  );
}
