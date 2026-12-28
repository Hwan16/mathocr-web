// 웹 변환 시작 — 선차감 + 기록 + 문제 칸·이미지 지문 생성(설계서 §2-3·§3-2).
// 크레딧·잔액·만료·멱등 판정은 DB 함수(start_web_conversion)가 한 트랜잭션에서 한다.
// 2026-12-28: 웹 무료 누적 한도는 없다 — DB 함수에는 WEB_FREE_LIMIT_OFF 를 넘기고, 웹도 크레딧에서만 뺀다(web_free_used 는 DB 가 기록만 한다).
// 여기는 결제 이력 없는 계정의 접속 주소(IP)·계정 하루 상한과 비용 상한, 그리고 크레딧보다 많이 고른 시작의 앞단 거절을 그 앞에서 본다.

import { NextRequest, NextResponse } from "next/server";

import { isDatacenterIp } from "@/lib/datacenter-ip";
import { EMAIL_LEDGER_MISSING_KEY_LOG, emailLedgerHmac } from "@/lib/email-ledger";
import { isWebFreeCostBlocked } from "@/lib/ocr-guard";
import { checkRateLimit } from "@/lib/rate-limit";
import { isWebConvertDisabled } from "@/lib/service-flags";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCookieAuthUser } from "@/lib/supabase/cookie-auth";
import { webFreeDisplay } from "@/lib/web-convert/free-display";
import {
  WEB_FREE_LIMIT_OFF,
  WEB_IP_PROBLEMS_PER_DAY,
  WEB_MAX_ATTEMPTS,
  WEB_MAX_PROBLEMS,
  WEB_RATE_START,
  WEB_RATE_WINDOW_MS,
  WEB_USER_FREE_PROBLEMS_PER_DAY,
} from "@/lib/web-convert/limits";
import { isAllowedWebOrigin } from "@/lib/web-convert/origin";
import { isAdminAccount, isExpired, loadPaidStatus, loadWebProfile } from "@/lib/web-convert/server/account";
import { addIpAccount, isIpAccountAllowed, reserveDayCount, type DayReservation } from "@/lib/web-convert/server/day-limits";
import {
  UUID_RE,
  WEB_MESSAGES,
  clientIp,
  isRecord,
  readJson,
  webError,
} from "@/lib/web-convert/server/http";
import { callWebRpc, type StartWebConversionResult } from "@/lib/web-convert/server/rpc-types";

const SHA256_RE = /^[0-9a-f]{64}$/;

type StartBody = { requestId: string; fileName: string; problemCount: number; hashes: string[] };

function parseBody(body: unknown): { ok: true; value: StartBody } | { ok: false; code: string } {
  if (!isRecord(body)) return { ok: false, code: "bad_body" };
  if (typeof body.request_id !== "string" || !UUID_RE.test(body.request_id)) {
    return { ok: false, code: "invalid_request_id" };
  }
  const count = body.problem_count;
  if (!Number.isInteger(count) || (count as number) < 1 || (count as number) > WEB_MAX_PROBLEMS) {
    return { ok: false, code: "bad_body" };
  }
  const raw = body.image_sha256;
  if (!Array.isArray(raw) || raw.length !== count) return { ok: false, code: "invalid_hashes" };
  // 소문자 16진수로 통일해 저장한다(§1-3) — /problem 은 서버가 계산한 소문자 값과 비교
  const hashes = raw.map((h) => (typeof h === "string" ? h.toLowerCase() : ""));
  if (!hashes.every((h) => SHA256_RE.test(h))) return { ok: false, code: "invalid_hashes" };
  const fileName = typeof body.file_name === "string" ? body.file_name.trim().slice(0, 255) : "";
  return {
    ok: true,
    value: {
      requestId: body.request_id.toLowerCase(),
      fileName: fileName || "web",
      problemCount: count as number,
      hashes,
    },
  };
}

/** 웹 무료 한도 초과(402) — 한도를 끈 뒤에는 나오지 않는다. DB 함수가 옛 한도를 다시 적용해도 화면이 아는 모양으로 답하려고 남긴다. */
function webFreeLimitError(remaining: number | null | undefined) {
  return webError(402, "web_free_limit", `웹 무료는 ${remaining ?? 0}문제 남았어요. 그 안에서 골라 주세요.`, { remaining });
}

/** 크레딧 부족(402) — DB 함수의 거절과 앞단 거절이 같은 모양·문구를 쓴다(화면은 이 응답을 이미 처리한다) */
function insufficientError(credits: number | undefined, required: number | undefined) {
  return webError(402, "insufficient_credits", "크레딧이 부족합니다. 충전 후 다시 시도해주세요.", { credits, required });
}

/**
 * 비결제 계정이 남은 크레딧보다 많은 문제로 시작하려는지 — 카운터(IP·계정)를 건드리기 전에 거르는 앞단 검사.
 * 최종 판정은 DB 함수(잠금 안)가 한다. 그래서 앞단은 '확실히 거절될 때만' 거절하고, 모르면(프로필 조회 실패·프로필 없음) 통과시킨다.
 * 만료된 계정은 DB 함수가 만료(403)로 먼저 답하므로 그 순서를 지킨다.
 * @returns 거절할 때 남은 크레딧, 거절하지 않으면 null
 */
async function creditsWhenShort(userId: string, problemCount: number): Promise<number | null> {
  const lookup = await loadWebProfile(userId);
  if (!lookup.ok || !lookup.profile || isExpired(lookup.profile.expires_at)) return null;
  const { credits } = lookup.profile;
  return problemCount > credits ? credits : null;
}

/** 같은 (계정, 요청 번호)의 변환 행이 있는지 — 재생 판정과 거절 직전의 재확인에 쓴다. 조회에 실패하면 null. */
async function findRequestRow(admin: ReturnType<typeof createAdminClient>, userId: string, requestId: string): Promise<boolean | null> {
  const { data, error } = await admin
    .from("conversions")
    .select("id")
    .eq("user_id", userId)
    .eq("request_id", requestId)
    .maybeSingle();
  if (error) {
    console.error("[web-convert/start] replay lookup failed", { error: error.message });
    return null;
  }
  return data !== null;
}

function rpcFailure(result: Extract<StartWebConversionResult, { success: false }>) {
  switch (result.error) {
    case "insufficient_credits":
      return insufficientError(result.credits, result.required);
    case "web_free_limit":
      return webFreeLimitError(result.remaining);
    case "expired":
      return webError(403, "expired", WEB_MESSAGES.expired);
    case "user_not_found":
      return webError(403, "no_profile", "프로필을 확인할 수 없습니다.");
    case "request_mismatch":
      return webError(409, "request_mismatch", "같은 요청 번호로 다른 내용이 왔습니다. 새로 고친 뒤 다시 시도해주세요.");
    case "invalid_request_id":
      return webError(400, "invalid_request_id", WEB_MESSAGES.badBody);
    case "invalid_hashes":
      return webError(400, "invalid_hashes", WEB_MESSAGES.badBody);
    case "invalid_count":
      return webError(400, "bad_body", WEB_MESSAGES.badBody);
    case "invalid_email_hmac":
      // 우리가 만든 지문의 형식을 DB 가 거절 — 서버 코드 버그다(회원 잘못이 아님). 지문 값은 로그에 싣지 않는다
      console.error("[web-convert/start] rpc rejected the email fingerprint format", { error: result.error });
      return webError(500, "server_config", WEB_MESSAGES.serverConfig);
    case "invalid_limits":
      // 한도 인자가 비었거나 잘못됨 — 서버 설정 문제(회원 잘못이 아님)
      console.error("[web-convert/start] rpc rejected", { error: result.error });
      return webError(500, "server_config", WEB_MESSAGES.serverConfig);
    default: {
      // 모든 오류 코드를 위에서 처리했는지 컴파일러가 확인한다: types.ts 에 새 코드를 더하고 여기서 처리하지 않으면
      // 이 대입이 타입 오류가 된다(rpc-types.ts 머리 주석이 말하는 '컴파일러가 알려 준다'). 런타임에 모르는 코드가
      // 오면(DB 가 먼저 바뀐 경우) 회원 잘못이 아니므로 500 으로 안전하게 끝낸다.
      const unhandled: never = result;
      console.error("[web-convert/start] rpc rejected (unknown code)", {
        error: (unhandled as { error?: unknown }).error,
      });
      return webError(500, "server_config", WEB_MESSAGES.serverConfig);
    }
  }
}

export async function POST(request: NextRequest) {
  if (!isAllowedWebOrigin(request.headers)) return webError(403, "origin", WEB_MESSAGES.origin);
  const user = await getCookieAuthUser();
  if (!user) return webError(401, "unauthorized", WEB_MESSAGES.unauthorized);

  const parsed = parseBody(await readJson(request));
  if (!parsed.ok) return webError(400, parsed.code, WEB_MESSAGES.badBody);
  const { requestId, fileName, problemCount, hashes } = parsed.value;

  const rate = await checkRateLimit(`web:start:${user.id}`, WEB_RATE_START, WEB_RATE_WINDOW_MS);
  if (!rate.allowed) {
    return webError(429, "rate", WEB_MESSAGES.rate, {}, { "Retry-After": String(rate.retryAfter) });
  }
  // 꺼 둔 동안에도 관리자는 확인용으로 쓸 수 있다(관리자 조회는 분당 제한 안에서만)
  if ((await isWebConvertDisabled()) && !(await isAdminAccount(user.id))) {
    return webError(403, "disabled", WEB_MESSAGES.disabled);
  }

  // 같은 요청 번호의 변환이 이미 있으면 IP 셈 없이 바로 DB 함수로(재생·불일치 판정)
  const admin = createAdminClient();
  const existing = await findRequestRow(admin, user.id, requestId);
  if (existing === null) return webError(503, "paid_check_failed", WEB_MESSAGES.paidCheckFailed);

  // 이메일 지문(0032): 지문을 함께 보내면 DB 가 같은 메일함(탈퇴 원장·다른 계정)의 웹 사용 수(web_free_used)를 이어받아 기록한다.
  // 2026-12-28 부터 웹 무료 누적 한도가 없어 이 값으로 시작을 막지는 않는다(재가입 반복은 가입 크레딧을 다시 주지 않는 0032 grant_signup_credits 가 막는다).
  // 지문 키(EMAIL_LEDGER_HMAC_KEY)가 빠지거나 짧으면 그 이어받기가 통째로 꺼지므로,
  // 운영 배포에서는 새 시작을 막는다(fail-closed, 500 server_config). 이미 시작된 변환의 재생은 새 무료 문제를
  // 만들지 않으니 그대로 돌려준다. 시험·미리보기 배포는 키 없이도 돌아가야 해서 경고만 남기고 진행한다.
  // 이메일 원문·키·지문은 로그에 남기지 않는다. (지문을 만들 수 없는 이메일(invalid_email)은 가입 검증을 통과한
  // 계정에서는 생기지 않는 경우라 지금처럼 진행한다.)
  const ledger = emailLedgerHmac(user.email);
  if (!ledger.ok) {
    if (ledger.reason === "missing_key" && process.env.VERCEL_ENV === "production") {
      console.error(EMAIL_LEDGER_MISSING_KEY_LOG, { where: "web-convert/start" });
      if (!existing) return webError(500, "server_config", WEB_MESSAGES.serverConfig);
    } else {
      console.warn("[web-convert/start] email ledger skipped", { user_id: user.id, reason: ledger.reason });
    }
  }

  const ip = clientIp(request.headers);
  // 선점한 하루 카운터 둘 — 둘 다 아래 finally 한 곳에서만 되돌린다(두 번 빼면 카운터가 음수가 된다)
  const held: { user: DayReservation | null; ip: DayReservation | null } = { user: null, ip: null };
  let committed = false;
  /** 새 무료 시작을 막을 이유가 있으면 그 응답, 없으면 null. 카운터를 선점하며(위 held) 거절돼도 되돌리는 곳은 finally 뿐이다. */
  const rejectFreeStart = async (): Promise<NextResponse | null> => {
    if (isDatacenterIp(ip)) return webError(403, "datacenter_ip", WEB_MESSAGES.datacenterIp);
    if (await isWebFreeCostBlocked()) return webError(503, "web_free_cost_cap", WEB_MESSAGES.webFreeCostCap);
    // 크레딧보다 많은 시작은 카운터를 건드리기 전에 거절한다 — 한 번 최대(30)가 가입 크레딧(10)보다 커서,
    // 먼저 IP 문제 수를 차지하면 '크레딧 부족'(402) 대신 429 가 나가고 같은 IP 의 다른 회원 시작까지 잠깐 막을 수 있다.
    const short = await creditsWhenShort(user.id, problemCount);
    if (short !== null) return insufficientError(short, problemCount);
    // 거절될 때 다른 카운터를 부풀리지 않는 순서: 읽기만 하는 IP 계정 수 → 이 계정의 하루 수 → 여럿이 나눠 쓰는 IP 문제 수.
    // 앞에서 막히면 뒤 카운터는 건드리지 않고, 뒤에서 막히면 앞에서 선점한 것도 finally 에서 되돌린다.
    if (!(await isIpAccountAllowed(ip, user.id))) return webError(429, "ip_daily", WEB_MESSAGES.ipDaily);
    held.user = await reserveDayCount(`user:problems:${user.id}`, problemCount);
    if (held.user.count > WEB_USER_FREE_PROBLEMS_PER_DAY) return webError(429, "user_daily", WEB_MESSAGES.userDaily);
    held.ip = await reserveDayCount(`ip:problems:${ip}`, problemCount);
    if (held.ip.count > WEB_IP_PROBLEMS_PER_DAY) return webError(429, "ip_daily", WEB_MESSAGES.ipDaily);
    return null;
  };

  try {
    if (!existing) {
      const paid = await loadPaidStatus(user.id);
      if (paid === null) return webError(503, "paid_check_failed", WEB_MESSAGES.paidCheckFailed);
      if (!paid) {
        const rejection = await rejectFreeStart();
        // 거절하기 직전에 같은 요청 번호의 변환이 그 사이에 확정됐는지 한 번 더 본다 — 같은 request_id 의 시작 두 개가 겹치면
        // 먼저 확정된 쪽 때문에 뒤쪽이 402·429 를 받지 않고 replay(200)를 받아야 한다(위 첫 조회는 확정 전이었다).
        // 행이 있으면 거절하지 않고 DB 함수로 넘긴다 — 재생이라 committed 가 아니므로 선점분은 finally 에서 되돌려진다.
        // 다시 조회하지 못하면(오류) 원래 거절을 그대로 돌려준다.
        if (rejection && !(await findRequestRow(admin, user.id, requestId))) return rejection;
      }
    }

    // 지문은 위에서 만들었다. 만들 수 없을 때(시험·미리보기의 키 없음, 재생)는 인자를 빼고 부른다.
    const result = await callWebRpc(admin, "start_web_conversion", {
      p_user_id: user.id,
      p_problem_count: problemCount,
      p_pdf_name: fileName,
      p_request_id: requestId,
      p_image_hashes: hashes,
      p_free_limit: WEB_FREE_LIMIT_OFF,
      p_max_problems: WEB_MAX_PROBLEMS,
      ...(ledger.ok ? { p_email_hmac: ledger.hmac } : {}),
    });
    if (result.error !== null) {
      console.error("[web-convert/start] rpc failed", { error: result.error });
      return webError(500, "start_failed", WEB_MESSAGES.serverError);
    }
    const data = result.data;
    if (!data.success) return rpcFailure(data);

    // 위 결제 확인 뒤에 결제가 끝났으면(DB 가 결제 회원으로 시작) 무료 체험 셈에 넣지 않는다.
    // 확정된 시작은 이후 실패·환불로 셈이 줄지 않는다(시작한 수를 센다) — 되돌리는 곳은 아래 finally 뿐이다.
    committed = !data.replayed && !data.paid;
    if (committed && held.ip) await addIpAccount(ip, user.id);

    return NextResponse.json({
      conversion_id: data.conversion_id,
      remaining_credits: data.remaining_credits,
      paid: data.paid,
      // DB 가 준 web_free_remaining 은 (끈 한도 − 사용 수)라 쓰지 않는다 — 남은 크레딧으로 다시 만든다(재생 응답도 같다)
      web_free_remaining: webFreeDisplay(data.paid, data.remaining_credits).remaining,
      max_attempts: WEB_MAX_ATTEMPTS,
      ...(data.replayed ? { replayed: true } : {}),
    });
  } finally {
    // 새 무료 변환이 확정되지 않은 모든 경로(거절·실패·재생·결제 회원·예외)에서 선점분을 되돌린다
    if (!committed) {
      await held.user?.release();
      await held.ip?.release();
    }
  }
}
