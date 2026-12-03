import { createAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/file-box";
import { NextRequest, NextResponse } from "next/server";

// 데스크톱 앱 전용: refresh_token으로 새 access_token 발급
//
// 2026-12-03 점검 M4: 로그인 없이 부를 수 있는 공개 통로라 ① 깨진 JSON·형식 오류는 500 대신 400,
// ② IP당 호출 상한 — 우리 서버(공유 IP)가 Supabase 인증 서버의 IP별 갱신 한도를 대신 소진해
// 다른 회원의 앱 로그인 유지까지 막히지 않게. 앱은 1시간에 한 번꼴로 부르므로(같은 학원·학교
// 공유 IP 여러 명을 감안해도) 10분 60회면 넉넉하다.
const REFRESH_LIMIT_PER_IP = 60;
const REFRESH_WINDOW_MS = 10 * 60 * 1000;
const MAX_REFRESH_TOKEN_LENGTH = 512;

export async function POST(request: NextRequest) {
  const rl = await checkRateLimit(
    `auth-refresh:${clientIp(request.headers)}`,
    REFRESH_LIMIT_PER_IP,
    REFRESH_WINDOW_MS
  );
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "요청이 너무 많습니다. 잠시 후 다시 시도해주세요." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "요청 JSON을 읽을 수 없습니다." }, { status: 400 });
  }
  const refresh_token =
    body && typeof body === "object" ? (body as Record<string, unknown>).refresh_token : undefined;

  if (typeof refresh_token !== "string" || !refresh_token || refresh_token.length > MAX_REFRESH_TOKEN_LENGTH) {
    return NextResponse.json(
      { error: "refresh_token이 필요합니다." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data, error } = await admin.auth.refreshSession({
    refresh_token,
  });

  if (error || !data.session) {
    return NextResponse.json(
      { error: "세션이 만료되었습니다. 다시 로그인해주세요." },
      { status: 401 }
    );
  }

  return NextResponse.json({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
    expires_at: data.session.expires_at,
  });
}
