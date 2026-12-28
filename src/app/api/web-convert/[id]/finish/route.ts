// 웹 변환 마무리(정산, 멱등) — 설계서 §2-5·§2-6. sendBeacon(text/plain)·keepalive fetch 로도 온다.
// 서버가 센 성공 칸만 차감한다. 진행 중 칸이 있으면 'cancelling' 으로만 바꾸고 마지막 칸이 끝날 때 정산한다.

import { after, NextRequest, NextResponse } from "next/server";

import { notifyConversionStopped } from "@/lib/provider-outage-store";
import { checkRateLimit } from "@/lib/rate-limit";
import { getCookieAuthUser } from "@/lib/supabase/cookie-auth";
import { webFreeDisplay } from "@/lib/web-convert/free-display";
import { WEB_RATE_FINISH, WEB_RATE_WINDOW_MS } from "@/lib/web-convert/limits";
import { isAllowedWebOrigin } from "@/lib/web-convert/origin";
import { UUID_RE, WEB_MESSAGES, isRecord, readJson, webError } from "@/lib/web-convert/server/http";
import { settleWebConversion } from "@/lib/web-convert/server/settle";

// 브라우저가 보낼 수 있는 사유 — timeout·stale_24h 는 서버 cron 전용
const CLIENT_REASONS = ["done", "cancel", "breaker", "unload"] as const;
type ClientReason = (typeof CLIENT_REASONS)[number];

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAllowedWebOrigin(request.headers)) return webError(403, "origin", WEB_MESSAGES.origin);
  const user = await getCookieAuthUser();
  if (!user) return webError(401, "unauthorized", WEB_MESSAGES.unauthorized);

  const rate = await checkRateLimit(`web:finish:${user.id}`, WEB_RATE_FINISH, WEB_RATE_WINDOW_MS);
  if (!rate.allowed) {
    return webError(429, "rate", WEB_MESSAGES.rate, {}, { "Retry-After": String(rate.retryAfter) });
  }
  const { id } = await params;
  if (!UUID_RE.test(id)) return webError(404, "not_found", WEB_MESSAGES.notFound);

  const body = await readJson(request);
  const reason = isRecord(body) ? body.reason : undefined;
  if (!CLIENT_REASONS.includes(reason as ClientReason)) return webError(400, "bad_body", WEB_MESSAGES.badBody);

  const settled = await settleWebConversion(id, user.id, reason as ClientReason);
  if (settled.error !== null) {
    console.error("[web-convert/finish] settle failed", { conversion_id: id, error: settled.error });
    return webError(500, "settle_failed", WEB_MESSAGES.serverError);
  }
  const result = settled.data;
  if (!result.success) return webError(404, "not_found", WEB_MESSAGES.notFound);

  // D-059: 장애 판정과 '변환당 1번' 기록은 DB 함수가 했다 — 이번에 처음 남겼을 때만 관리자에게 알린다
  if (result.outage_logged) {
    after(async () => {
      try {
        await notifyConversionStopped({
          userId: user.id,
          conversionId: id,
          detail: "웹 변환: AI 서비스 장애로 중단",
          providerOutage: true,
        });
      } catch (error) {
        console.error("[web-convert/finish] outage notify failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });
  }

  const common = {
    remaining_credits: result.new_credits,
    // 시작 때 무료로 판정한 변환만 남은 무료 칸을 알려 준다(결제 여부를 다시 조회하지 않는다). 칸은 정산 뒤 남은 크레딧(16개부터 null)
    web_free_remaining: result.web_free_reserved > 0 ? webFreeDisplay(false, result.new_credits).remaining : null,
    ...(reason === "breaker" && result.provider_outage ? { provider_outage: true } : {}),
  };
  return result.pending
    ? NextResponse.json({ status: "cancelling", running: result.running, ...common })
    : NextResponse.json({ status: result.status, ok_count: result.ok_count, refunded: result.refunded, ...common });
}
