// 웹 변환 서버 호출 — 경로·응답 모양은 설계서 §2-3·부록 B. 모두 같은 출처 쿠키 인증이고
// Authorization 헤더는 붙이지 않는다(서버 getCookieAuthUser 가 거절한다).

import type { AccountGuard } from "@/lib/web-convert/browser/account-guard";
import type { BlockCode } from "@/lib/web-convert/copy";
import { WEB_FREE_PROBLEM_LIMIT, WEB_MAX_PROBLEMS } from "../../lib/web-convert/limits.ts";

export interface Me {
  logged_in: true;
  /**
   * 서버가 쿠키로 확인한 계정 번호(UUID). 이 브라우저에 보관한 시험지·결과의 주인을 가리는 데 쓰는 유일한 번호다 —
   * 브라우저 쿠키(getSession)는 서버에서 무효화된 세션의 번호를 돌려주거나, 갱신이 막히면 아예 못 읽는다.
   * null = 서버가 번호를 주지 않았거나 형식이 틀렸다(옛 서버·오류) → '계정 확인 안 됨': 보관분은 숨기고, 이 상태에서 만든 결과는 보관하지 않는다.
   */
  user_id: string | null;
  credits: number;
  expires_at: string | null;
  expired: boolean;
  paid: boolean;
  /** 무료 칸 전체 수(10 또는 15) */
  web_free_limit: number;
  /** 남은 무료 칸(비결제 크레딧 0~15). 결제 회원과 크레딧 16개 이상 비결제는 null — 칸 없이 크레딧으로 말한다 */
  web_free_remaining: number | null;
  file_box?: { enabled: boolean; needs_choice: boolean };
  /** 웹 변환 켜짐 여부(켜짐 스위치) */
  enabled: boolean;
  max_problems: number;
  /**
   * 이 계정이 웹에서 변환을 성공한 적이 있는지(서버가 센 값). 첫 웹 변환 뒤 PC 프로그램 안내를 계정당 한 번만 띄우는 근거다 —
   * 브라우저에는 계정 번호도 '봤다' 표시도 남기지 않는다(공용 PC 규칙). null = 서버가 모른다고 했거나 값이 없다 → 안내를 띄우지 않는다.
   */
  web_converted: boolean | null;
  /**
   * 이 계정이 PC 프로그램(앱)으로 변환을 성공한 적이 있는지(서버가 센 값). 이미 앱을 써 본 계정에는 위 안내 팝업을 띄우지 않는다(2026-12-13 사용자 결정).
   * null = 서버가 모른다고 했거나 값이 없다(옛 서버) → 막지 않고 web_converted 규칙을 그대로 따른다.
   */
  app_converted: boolean | null;
}

export type MeState =
  | { status: "ok"; me: Me }
  | { status: "logged_out"; enabled: boolean }
  | { status: "error" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 서버가 준 계정 번호 — UUID 만 믿는다(소문자로 맞춤). 없거나 형식이 틀리면 null */
export function parseUserId(raw: unknown): string | null {
  return typeof raw === "string" && UUID.test(raw) ? raw.toLowerCase() : null;
}

/**
 * 비로그인은 401 {logged_in:false, enabled} — 서버가 방문자에게도 켜짐 스위치 상태를 싣는다(가입 전에 닫힌 것을 알려 주려고).
 * 로그인한 회원은 200 에 enabled 가 오고(관리자는 꺼 둔 동안에도 켜진 것으로), 값이 없으면 켜진 것으로 본다.
 * 200 에는 서버가 쿠키로 확인한 계정 번호 user_id(UUID)도 온다 — 이 값에서만 계정 번호를 얻는다(N1).
 * (서버: wc-server `src/app/api/web-convert/me/route.ts` — user_id 는 통합 때 서버가 싣는다)
 */
export async function fetchMe(signal?: AbortSignal): Promise<MeState> {
  try {
    let res = await fetch("/api/web-convert/me", { cache: "no-store", signal });
    // 분당 제한(429)이면 잠깐 쉬고 한 번 더
    if (res.status === 429) {
      const sec = Number(res.headers.get("Retry-After"));
      await new Promise((resolve) => setTimeout(resolve, Math.min(Number.isFinite(sec) && sec > 0 ? sec : 3, 10) * 1000));
      res = await fetch("/api/web-convert/me", { cache: "no-store", signal });
    }
    if (!res.ok && res.status !== 401) return { status: "error" };
    const body = (await res.json().catch(() => ({}))) as Partial<Omit<Me, "logged_in" | "user_id">> & { logged_in?: boolean; user_id?: unknown };
    if (res.status === 401 || body.logged_in === false) return { status: "logged_out", enabled: body.enabled !== false };
    const paid = body.paid === true;
    const remaining = body.web_free_remaining;
    // 무료 칸 열쇠는 늘 있어야 한다 — null(결제 회원·크레딧 16개 이상)이거나 유한한 숫자. 없거나 다른 모양이면 이상한 응답이다
    const readable = remaining === null || (typeof remaining === "number" && Number.isFinite(remaining));
    if (typeof body.credits !== "number" || !readable) return { status: "error" };
    return {
      status: "ok",
      me: {
        logged_in: true,
        user_id: parseUserId(body.user_id),
        credits: body.credits,
        expires_at: body.expires_at ?? null,
        expired: body.expired === true,
        paid,
        // 칸 수가 비었거나 0 이하·숫자가 아니면 기본 10칸 — 올리기 카드가 0칸을 그리지 않게
        web_free_limit: typeof body.web_free_limit === "number" && body.web_free_limit > 0 ? body.web_free_limit : WEB_FREE_PROBLEM_LIMIT,
        web_free_remaining: paid ? null : remaining,
        file_box: body.file_box,
        enabled: body.enabled !== false,
        max_problems: typeof body.max_problems === "number" ? body.max_problems : WEB_MAX_PROBLEMS,
        web_converted: typeof body.web_converted === "boolean" ? body.web_converted : null,
        app_converted: typeof body.app_converted === "boolean" ? body.app_converted : null,
      },
    };
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    return { status: "error" };
  }
}

/**
 * start 가 거절하며 알려 준 남은 무료 수(402 web_free_limit)가 /me 의 남은 수보다 적으면 그 값으로 낮춘다.
 * 재가입 계정은 /me 가 5 로 보여도 start 가 거절할 수 있다 — 화면이 /me 만 믿으면 같은 거절이 되풀이된다.
 * 낮출 게 없으면(많거나 같음·결제 회원·로그아웃·오류) 받은 상태 그대로(같은 객체)를 돌려준다.
 */
export function limitFreeRemaining(state: MeState, remaining: number): MeState {
  if (state.status !== "ok" || state.me.paid || state.me.web_free_remaining === null) return state;
  const limit = Math.max(0, remaining);
  if (state.me.web_free_remaining <= limit) return state;
  return { status: "ok", me: { ...state.me, web_free_remaining: limit } };
}

/**
 * start 가 402(web_free_limit)로 거절한 뒤 — /me 를 새로 받아 start 가 알려 준 남은 무료 수로 화면 상태를 낮춘다.
 * 그 숫자는 '거절받은 그 계정'의 것이라, /me 를 받는 사이에 계정이 바뀌었거나(다른 계정이 확인됨·로그아웃·계정 번호 없음)
 * 화면이 더 나중의 사실을 알게 됐으면 낮추지 않는다 — 앞 계정의 숫자가 새 계정의 화면에 나가면 안 된다.
 * 낮추는 일은 adjustMe 로 한다: 받은 그 상태가 아직 현재일 때만 바꾸고, 보낸 순번은 올리지 않는다
 * (낮춘 상태는 새 사실이 아니라 받은 답의 변형이라, 그 사이 보낸 더 나중의 /me 답을 밀어내면 안 된다).
 */
export async function reconcileFreeLimit(
  guard: Pick<AccountGuard<MeState>, "trusted" | "epoch" | "refresh" | "adjustMe">,
  remaining: number,
): Promise<void> {
  const owner = guard.trusted();
  const epoch = guard.epoch();
  const state = await guard.refresh();
  if (!owner || guard.epoch() !== epoch || state.status !== "ok" || state.me.user_id !== owner) return;
  const limited = limitFreeRemaining(state, remaining);
  if (limited !== state) guard.adjustMe(state, limited);
}

export interface DetectRequest {
  upload_id: string;
  page_index: number;
  image: { media_type: "image/jpeg"; data: string };
}

export type DetectOutcome =
  /** body: { problems: [{label, box_2d, figures}], pages_left_today } — layout-refine 이 해석한다 */
  | { kind: "ok"; body: unknown }
  /** 로그인 만료 */
  | { kind: "auth" }
  /** 이 계정·오늘은 더 못 함 — 전체를 멈춘다. serverCode 는 계측에서 이유를 가르는 데 쓴다 */
  | { kind: "blocked"; code: BlockCode; serverCode: string }
  /** 분당 제한 — 잠깐 쉬고 다시 */
  | { kind: "rate"; retryAfterSec: number }
  /** 이 쪽만 실패. retryable 이면 한 번 더 */
  | { kind: "failed"; retryable: boolean };

export async function postDetect(body: DetectRequest, signal: AbortSignal): Promise<DetectOutcome> {
  let res: Response;
  try {
    res = await fetch("/api/web-convert/detect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    return { kind: "failed", retryable: true };
  }
  const data = (await res.json().catch(() => null)) as { code?: unknown } | null;
  if (res.ok) return data ? { kind: "ok", body: data } : { kind: "failed", retryable: true };
  return classifyDetectError(res.status, typeof data?.code === "string" ? data.code : "", res.headers.get("Retry-After"));
}

export function classifyDetectError(status: number, code: string, retryAfter: string | null): DetectOutcome {
  const blocked = (block: BlockCode): DetectOutcome => ({ kind: "blocked", code: block, serverCode: code });
  if (status === 401) return { kind: "auth" };
  if (status === 402) return blocked(code === "web_free_exhausted" ? "web_free_exhausted" : "no_credits");
  if (status === 403) {
    if (code === "expired") return blocked("expired");
    if (code === "disabled") return blocked("disabled");
    if (code === "datacenter_ip") return blocked("datacenter");
    return blocked("server");
  }
  if (status === 429) {
    if (code === "daily_pages" || code === "ip_daily") return blocked("daily");
    const sec = Number(retryAfter);
    return { kind: "rate", retryAfterSec: Number.isFinite(sec) && sec > 0 ? Math.min(sec, 60) : 10 };
  }
  if (status === 503 && code === "web_free_cost_cap") return blocked("free_cost_cap");
  if (status === 503 && code === "cost_cap") return blocked("daily");
  // 400·413 은 같은 그림을 다시 보내도 같다
  return { kind: "failed", retryable: status >= 500 };
}
