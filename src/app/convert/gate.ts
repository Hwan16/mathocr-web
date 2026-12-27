// [AI 자동 인식]·[변환하기]를 눌렀을 때(그리고 가입·로그인을 마치고 돌아왔을 때) 무엇을 할지 — 서버가 확인한 계정 상태(MeState)에서만 정한다.
// 올리기·박스 그리기는 로그인 없이도 되고, 비용이 드는 일(AI 인식·변환)만 여기를 지난다(WEB_CONVERT_FLOW_SPEC §0·§1-A).
// 화면(ConvertApp)은 이 결정을 그대로 따르고, 돈과 맞닿은 규칙('가입 뒤 변환을 저절로 시작하지 않는다', '막힌 계정은 시작하지 않는다')이 여기서 시험으로 잠긴다.
// 시험: gate.test.ts.

import type { BarBlock } from "../../lib/web-convert/bar-model.ts";
import type { BlockCode } from "../../lib/web-convert/copy.ts";
import type { SignupIntent } from "../../lib/web-convert/signup-intent.ts";
import type { Me, MeState } from "./api.ts";

/** 로그인한 회원이 AI 인식·변환을 시작할 수 없는 이유 */
export function blockFromMe(me: Me): BlockCode | null {
  if (!me.enabled) return "disabled";
  if (me.expired) return "expired";
  // 크레딧도 0이면 '다 쓴 화면'의 충전 안내가 맞다 — no_credits 보다 먼저 본다
  if (!me.paid && me.web_free_remaining !== null && me.web_free_remaining <= 0) return "web_free_exhausted";
  if (me.credits <= 0) return "no_credits";
  return null;
}

/**
 * 문제 확인 화면 하단 막대가 말할 막힘 이유 — blockFromMe 와 같은 순서(꺼짐 → 유효기간 → 무료 소진 → 크레딧 0)로 정한 뒤,
 * 막대가 맡는 셋(유효기간 끝·웹 무료 소진·크레딧 0)만 돌려준다. 웹 변환 꺼짐(disabled)은 막대에 오기 전에 막힘 안내가 맡는다. 막히지 않았으면 null.
 */
export function barBlockFromMe(me: Me): BarBlock | null {
  const code = blockFromMe(me);
  return code === "expired" || code === "web_free_exhausted" || code === "no_credits" ? code : null;
}

export type GateDecision =
  /** 로그아웃 — 가입·로그인 창을 연다(열기 전에는 아무것도 시작하지 않는다) */
  | { kind: "signup" }
  /** 막힘 — 이유를 보여 주고 시작하지 않는다(웹 변환 꺼짐·서버 오류 포함) */
  | { kind: "block"; code: BlockCode }
  /** 시작해도 된다 */
  | { kind: "go" };

/** 비용이 드는 일을 시작하려 할 때 */
export function decideGate(state: MeState): GateDecision {
  if (state.status === "error") return { kind: "block", code: "server" };
  if (state.status === "logged_out") return state.enabled ? { kind: "signup" } : { kind: "block", code: "disabled" };
  const code = blockFromMe(state.me);
  return code ? { kind: "block", code } : { kind: "go" };
}

/** decideGate 의 결정 + 'review' */
export type StartDecision =
  | GateDecision
  /** 시작하지 않고 확인 화면에 머문다 — 바뀐 한도·크레딧 막대와 안내를 먼저 보여 주고, 사용자가 [변환하기]를 다시 눌러야 시작한다 */
  | { kind: "review" };

/**
 * [AI 자동 인식]·[변환하기]를 눌렀을 때 정한다. before: 누른 '순간' 화면이 알던 계정 상태(서버 확인 전이면 null), after: 서버가 방금 확인한 상태.
 *
 * 변환은 크레딧이 드는 일이라 '사용자가 로그인 상태의 막대(남은 문제·크레딧·한도)를 보고 누른' 경우에만 곧바로 시작한다.
 * 화면이 로그아웃·오류로 알고 있었는데 확인해 보니 로그인이었다면(다른 탭에서 로그인한 경우) 사용자가 본 막대([가입하고 변환하기]·게스트 한도)는
 * 이 계정의 것이 아니다 — 바로 시작하면 바뀐 한도·크레딧을 못 본 채 선차감된다. 그래서 시작하지 않고 review 로 돌려
 * 같은 탭에서 가입하고 돌아왔을 때(afterSignupAction 의 back)와 같게 막대를 먼저 보여 준다(WEB_CONVERT_FLOW_SPEC §1-A-5·§6).
 * 막힌 계정이면 review 가 아니라 막힘 이유를 그대로 말한다(어차피 시작하지 않는다).
 * AI 인식은 비용이 들지 않는 일이라 로그인 뒤에도 이어서 시작한다(decideGate 와 같다).
 */
export function decideStart(intent: SignupIntent, before: MeState | null, after: MeState): StartDecision {
  const decision = decideGate(after);
  if (intent === "convert" && decision.kind === "go" && before?.status !== "ok") return { kind: "review" };
  return decision;
}

/**
 * [변환하기]가 서버에 다시 묻지 않고 화면이 알던 로그인 상태(known)를 그대로 써도 되는가 — 되면 그 상태를, 아니면 null(서버에 새로 묻는다).
 * cached: 부른 쪽이 캐시를 써도 된다고 한 경우(변환), known: 화면이 아는 서버 상태(guard.me()), trusted: 서버가 확인한 계정 번호(guard.trusted()).
 *
 * 12-26 출시 전 검수 B8: 다른 탭에서 계정을 바꿔 로그인하고 돌아온 탭은 계정 확인(guard.visible) 동안 me() 가 앞 계정의 ok 인 채로 있다.
 * 이때 캐시를 쓰면 새 계정 쿠키로 /start(크레딧 선차감)가 불린다. 확인 중에는 trusted() 가 null 이므로(account-guard.ts) 그때는 캐시를 쓰지 않는다.
 */
export function reusableMe<S extends { status: string }>(cached: boolean, known: S | null, trusted: string | null): Extract<S, { status: "ok" }> | null {
  return cached && known?.status === "ok" && trusted !== null ? (known as Extract<S, { status: "ok" }>) : null;
}

/** 막힘 안내의 [다시 시도]가 할 일 */
export type RetryAction =
  | { kind: "convert" }
  /** 앞 20쪽 AI 자동 인식 */
  | { kind: "detect" }
  /** [이 쪽 찾기]로 눌렀던 쪽 하나(index: 지금 화면 순서) */
  | { kind: "page"; index: number }
  /** 그 쪽이 더는 없다 — 아무것도 시작하지 않는다(앞 20쪽을 대신 돌리지 않는다) */
  | { kind: "none" };

/**
 * 막힌 안내(AI 인식·변환을 누르다 막힘)에서 [다시 시도]를 눌렀을 때. page: [이 쪽 찾기]로 눌렀던 쪽의 올린 순서(orig) 번호(없으면 undefined),
 * origs: 지금 화면 순서대로 늘어놓은 각 쪽의 올린 순서 번호 — 쪽 순서가 바뀌었어도 그 쪽을 따라간다.
 * 21쪽 이후 [이 쪽 찾기]가 막힌 뒤 [다시 시도]가 그 쪽이 아니라 앞 20쪽 AI 인식을 돌리던 것을 막는다(12-26).
 */
export function retryActionFor(intent: SignupIntent, page: number | undefined, origs: readonly number[]): RetryAction {
  if (intent === "convert") return { kind: "convert" };
  if (page === undefined) return { kind: "detect" };
  const index = origs.indexOf(page);
  return index >= 0 ? { kind: "page", index } : { kind: "none" };
}

export type AfterSignup =
  | { kind: "signup" }
  | { kind: "block"; code: BlockCode }
  /** AI 인식을 이어서 시작한다 */
  | { kind: "detect" }
  /** 확인 화면으로 돌아와 안내만 한다 — 변환은 사용자가 [변환하기]를 다시 눌러야 시작한다 */
  | { kind: "back" };

/**
 * 가입·로그인을 마치고 돌아왔을 때(같은 탭 복귀·인증 메일 확인·새로고침 뒤 이어서 하기) 이어 갈 일.
 * AI 인식은 비용이 들지 않는 일이라 이어서 시작하지만, 변환은 크레딧이 드는 일이라 어떤 경우에도 저절로 시작하지 않는다.
 */
export function afterSignupAction(intent: SignupIntent, state: MeState): AfterSignup {
  const gate = decideGate(state);
  if (gate.kind !== "go") return gate;
  return intent === "detect" ? { kind: "detect" } : { kind: "back" };
}
