// 크레딧이 0이면 새 변환을 시작하려는 때 요금제 페이지(/charge)로 데려가는 규칙(2026-12-26 F6) — 순수 함수라 DOM 없이 Node 시험이 된다.
// 화면(ConvertApp)은 이 결정을 그대로 따른다. 이동 주소는 **고정 문자열 둘뿐**이다 — 받은 주소·쿼리를 이어 붙이지 않는다(바깥 사이트로 튀는 구멍 금지).
//
// 사용자 결정(12-26):
//   · 크레딧이 남은 사람은 옮기지 않는다(남은 크레딧을 두고 결제하라면 불만). 2026-12-28 웹 누적 한도 폐지로 '무료는 다 썼는데 크레딧이 남은' 상태는 없어졌다 —
//     비결제 회원의 '무료 소진'은 크레딧 0과 같은 말이다. 이 규칙은 크레딧만 본다.
//   · 결제 회원이 크레딧 0개가 된 경우는 옮긴다.
//   · 마지막 무료로 방금 변환한 결과 화면은 옮기지 않는다(파일을 받아야 한다) — 대신 그 화면의 주 버튼이 [충전하고 계속 변환하기](chargeHref prop).
// 이 파일은 /charge 쪽을 아무 데로도 자동으로 보내지 않는다(되돌아가기 주소를 받지 않는다) — 무한 이동이 생길 수 없다.

/** 돌려보내는 곳 — 쿼리 문자열도 이 둘 중 하나로만 만든다 */
export const CHARGE_PATH = "/charge";
/** 요금제 페이지가 안내 한 줄을 보이는 `from` 값(허용 목록) — 이 밖의 값은 아무것도 보이지 않는다 */
export const CHARGE_FROM = { free: "web_free", paid: "web" } as const;
export type ChargeFrom = (typeof CHARGE_FROM)[keyof typeof CHARGE_FROM];

/** 화면이 알려 주는 계정 상태 중 이 규칙이 보는 칸만(ConvertApp 의 MeState 가 이 모양을 만족한다) */
export type ChargeState =
  | { status: "ok"; me: { credits: number; paid: boolean; enabled?: boolean } }
  | { status: "logged_out" | "error" }
  | null
  | undefined;

/**
 * 크레딧이 바닥났나 — 서버가 로그인을 확인한 상태(status === "ok")이고 크레딧이 0 이하일 때만 true.
 * me 를 모르거나(null·아직 확인 전) 실패·로그아웃이면 false(모르는 사람을 결제 화면으로 끌고 가지 않는다).
 * 웹 변환이 꺼져 있으면(enabled === false) false — 충전해도 웹에서 계속할 수 없으니 '웹 변환을 잠시 멈췄어요' 안내가 맞다.
 * 크레딧이 남아 있으면(credits > 0) 만료됐어도 false 다.
 * 크레딧이 유한한 숫자가 아니면(NaN·±Infinity·없음) 모르는 값이라 false — resultChargeHref 와 같은 기준이다(12-26 수정 라운드 1).
 */
export function outOfCredits(state: ChargeState): boolean {
  if (!state || state.status !== "ok") return false;
  const { credits, enabled } = state.me;
  if (enabled === false) return false;
  return Number.isFinite(credits) && credits <= 0;
}

/** 요금제 페이지 주소 — 결제 안 한 회원 `?from=web_free`, 결제 회원 `?from=web`. 로그인 확인이 없으면 쿼리 없는 /charge */
export function chargeHref(state: ChargeState): string {
  if (!state || state.status !== "ok") return CHARGE_PATH;
  return `${CHARGE_PATH}?from=${state.me.paid ? CHARGE_FROM.paid : CHARGE_FROM.free}`;
}

/** 결과 화면(flow 상태)에서 크레딧 판단에 쓰는 칸만 — ConvertApp 의 FlowState 가 이 모양을 만족한다 */
export interface ResultFlowLike {
  /** '지난 변환 결과'에서 연 화면 */
  fromPast: boolean;
  items: readonly { state: string }[];
  /** 서버가 /finish 로 알려 준 정산. 못 받았으면 null */
  settlement?: { status: string; remainingCredits: number | null } | null;
}

/**
 * 이 결과 화면의 '남은 크레딧'을 믿을 수 있을 때 그 값, 아니면 null(모른다 — 최신 me 를 봐야 한다).
 * 믿는 조건(모두): 방금 한 변환이고(지난 결과 아님) · 받은 문제가 있고 · 서버가 정산(settlement)을 확정해(completed·failed — 취소 정리 중이 아님)
 * 최종 남은 크레딧을 유한한 숫자로 알려 줬을 때.
 * 정산을 못 받은 화면(/finish 실패)의 flowState.remainingCredits 는 변환을 시작할 때 선차감한 값(0 일 수 있다)이라, 그 뒤에 환불이 끝나 크레딧이 돌아와도
 * 그대로 남는다 — 그 낡은 값을 믿고 충전 버튼을 보이거나 [새 시험지 변환하기]에서 요금제로 보내면 안 된다. 받은 문제가 없는 화면(ok 0)도 환불이 늦게
 * 끝날 수 있어 모른 것으로 본다. 아는 값이 없으면 호출한 쪽이 me(서버가 최근에 알려 준 값)를 쓴다.
 */
export function confirmedRemaining(flow: ResultFlowLike): number | null {
  if (flow.fromPast) return null;
  if (!flow.items.some((item) => item.state === "ok")) return null;
  const settlement = flow.settlement;
  if (!settlement || settlement.status === "cancelling") return null;
  const left = settlement.remainingCredits;
  return typeof left === "number" && Number.isFinite(left) ? left : null;
}

/**
 * 결과 화면의 주 버튼 [충전하고 계속 변환하기]가 가리킬 주소(ResultScreen 의 `chargeHref` prop) — 충전이 필요 없으면 undefined.
 * remainingCredits: 서버가 확정해 알려 준 방금 변환 뒤의 남은 크레딧(confirmedRemaining 이 준 값). 있으면 그 값을, null·undefined(모른다)면 me.credits 를 쓴다.
 * 유한한 숫자가 아니면(NaN·±Infinity) 모르는 값이라 버튼을 내지 않는다.
 * 결과 화면은 자동으로 옮기지 않는다 — 방금 변환한 파일을 받아야 하기 때문이다. 이 주소는 버튼에만 쓴다.
 */
export function resultChargeHref(state: ChargeState, remainingCredits: number | null | undefined): string | undefined {
  if (!state || state.status !== "ok" || state.me.enabled === false) return undefined;
  const left = typeof remainingCredits === "number" ? remainingCredits : state.me.credits;
  if (!Number.isFinite(left) || left > 0) return undefined;
  return chargeHref(state);
}

/** 자동 이동이 일어난 자리 — 계측 이벤트 web_charge_redirect 의 from 값이기도 하다 */
export type ChargeRedirectFrom = "new_doc" | "open" | "blocked";

/** 막힘 안내 중 이동 대상: 크레딧 없음·무료 크레딧 소진(크레딧이 0일 때만 outOfCredits 가 true). 크레딧이 조금 남은 모자람(insufficient)은 여기 오지 않는다 */
const REDIRECTING_BLOCKS: readonly string[] = ["no_credits", "web_free_exhausted"];

export interface ChargeRedirectInput {
  from: ChargeRedirectFrom;
  /** 서버가 방금 알려 준(또는 화면이 아는) 계정 상태 */
  state: ChargeState;
  /** 서버가 계정 번호까지 확인했다(guard.trusted() 가 있다) — 다른 계정을 확인하는 중에는 앞 계정의 숫자를 믿지 않는다 */
  trusted: boolean;
  /** 변환이 돌고 있다(이 화면의 flow 가 준비·시작·변환 중이거나 다른 탭에서 도는 중) — 절대 옮기지 않는다 */
  running: boolean;
  /** 받을 결과를 들고 있다 — 이 화면의 결과 또는 '지난 변환 결과' 카드. new_doc 에는 보지 않는다(결과 화면에서 누른 것이라 늘 true) */
  hasResult: boolean;
  /** 사용자가 파일을 올리거나 고르는 중이다(문서가 열렸거나 읽는 중) — open 에서만 본다 */
  busy: boolean;
  /** from === "blocked" 일 때 막힌 이유 */
  code?: string;
  /**
   * 이 문서가 '뒤로·앞으로 가기'로 열렸다 — open 에서만 본다. 요금제에서 뒤로 온 사람을 다시 요금제로 되튕기지 않는다
   * (부팅 이동은 replace 라 보통 기록에 남지 않지만, 결과 화면에서 누른 [새 시험지 변환하기](assign)는 변환 화면이 기록에 남는다). 모르면 false.
   */
  traversal?: boolean;
}

/**
 * 요금제 페이지로 옮겨야 하면 그 주소, 아니면 null.
 *   new_doc — 결과 화면 [새 시험지 변환하기]를 눌렀다(사용자가 새 변환을 하려는 것): 크레딧 0이면 옮긴다.
 *   open    — 변환 화면을 열었다(부팅): 받을 지난 결과가 없고 사용자가 아직 파일을 넣지 않았을 때만.
 *   blocked — [문제 찾기]·[변환하기]가 크레딧 없음·웹 무료 소진으로 막혔다: 받을 결과를 들고 있지 않을 때만.
 * 공통: 계정이 확인됐고 변환이 돌고 있지 않을 때만(그 밖엔 어떤 경우에도 옮기지 않는다).
 * state 는 '서버가 방금 확인한' 값이어야 한다 — 낡았을 수 있는 자리(서버 응답이 이유인 막힘·결과 화면)는 부른 쪽이 최신 /me 를 받아 넣는다.
 */
export function chargeRedirect(input: ChargeRedirectInput): string | null {
  const { from, state, trusted, running, hasResult, busy, code, traversal } = input;
  if (!trusted || running || !outOfCredits(state)) return null;
  if (from === "open" && (hasResult || busy || traversal === true)) return null;
  if (from === "blocked" && (hasResult || !code || !REDIRECTING_BLOCKS.includes(code))) return null;
  return chargeHref(state);
}

/**
 * 막힘이 '서버가 방금 크레딧이 없다고 답해서' 생긴 것인가 — 맞으면 이 화면이 들고 있는 me 는 낡았을 수 있다(다른 탭·PC 앱이 크레딧을 먼저 썼다).
 * 그래서 이동 여부를 정하기 전에 서버에서 최신 /me 를 받아 그 값으로 정한다(받지 못하면 옮기지 않고 안내만 둔다).
 * serverCode 는 서버 응답에서 온 이유 글자(없으면 화면이 가진 me 로 정한 막힘 — 그때는 지금 아는 값으로 곧바로 정해도 된다).
 * 최신 me 가 크레딧이 남았다고 말하면(> 0) 옮기지 않는다(사용자 결정).
 */
export function serverReportedOutOfCredits(code: string, serverCode: string | undefined): boolean {
  return serverCode !== undefined && REDIRECTING_BLOCKS.includes(code);
}

/**
 * 요금제 페이지 맨 위 안내의 종류 — 허용 목록(`web_free`·`web`)이 아닌 값(없음·바깥 주소·이상한 글자)은 null.
 * 값을 글자로 되돌려 쓰지 않는다: 안내 문구는 copy.ts 의 고정 문장이고, from 은 그중 하나를 고르는 열쇠일 뿐이다.
 */
export function fromWebKind(from: string | null | undefined): "free" | "paid" | null {
  if (from === CHARGE_FROM.free) return "free";
  if (from === CHARGE_FROM.paid) return "paid";
  return null;
}
