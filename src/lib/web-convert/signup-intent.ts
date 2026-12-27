// 가입·로그인 창을 '무엇을 하려다' 열었는지 — AI 인식(detect)인지 변환(convert)인지.
// 인증 메일을 보러 다녀오거나(같은 탭·다른 탭) 새로고침해도 이어 가도록 보관 세션(session-store.ts pendingSignup)에 같이 적는다.
// 옛 저장분은 true/false 불리언이었다 — true 는 'AI 인식'(그때는 올린 직후 문제 찾기뿐이었다)으로 읽는다.
// DOM 없음(Node 시험 가능).

export type SignupIntent = "detect" | "convert";

/** 세션에 저장되는 값. 옛 저장분(불리언)·없음도 읽을 수 있어야 한다 */
export type PendingSignup = boolean | SignupIntent | undefined | null;

/** 가입·로그인으로 들어가려는 일 — 무엇을 하려던 것인지(intent)와 [이 쪽 찾기]로 눌렀던 쪽의 올린 순서 번호(page, 없으면 null) */
export interface SignupEntry {
  intent: SignupIntent;
  page: number | null;
}

/**
 * 가입·로그인으로 **실제로 들어가는** 순간(가입 제출 성공·창 안의 [로그인] 이동) 세션에 적을 값 — 창을 연 것만으로는 적지 않는다.
 * 창만 열고 닫지 않은 채 새로고침·주소 이동으로 떠나면 기록이 남아, 공용 PC 에서 1시간 안에 다른 사람이 같은 브라우저로 로그인해 오면
 * AI 인식이 저절로 돌았다(앞사람 시험지가 그 계정으로 전송됨, 12-26). 짝: signupSheetClosed(창을 닫으면 지운다).
 */
export function signupEntered(entry: SignupEntry, via: SignupVia = "signup"): { pendingSignup: SignupIntent; pendingPage: number | null; pendingVia: SignupVia } {
  return { pendingSignup: entry.intent, pendingPage: entry.page, pendingVia: via };
}

/**
 * 어떻게 인증으로 들어갔는가(12-26 출시 전 검수 B11) — 'signup': 가입 제출, 'login': 가입 창의 [로그인]으로 떠났거나 로그인이 풀려 다시 로그인하러 갔다.
 * 돌아왔을 때 보일 안내 문구를 가른다('가입이 끝났어요' ↔ '로그인됐어요'). 세션 기록의 pendingVia — 옛 기록에는 없다.
 */
export type SignupVia = "signup" | "login";

/**
 * 링크의 보조 클릭(onAuxClick) 가운데서 '새 탭으로 열기'인 것 — 가운데 버튼(휠 클릭, button === 1)뿐이다(12-26 B10).
 * onAuxClick 은 오른쪽 버튼(button 2, 메뉴 열기)에도 불리는데, 그때는 아직 어디로도 떠나지 않았으니 '하려던 일'을 적으면 안 된다.
 */
export function isMiddleClick(button: number): boolean {
  return button === 1;
}

/** 저장된 값 → 어떻게 들어갔는지. 'login' 만 로그인이고, 없음(옛 기록)·알 수 없는 값은 'signup'(예전 문구 그대로) */
export function pendingViaOf(value: unknown): SignupVia {
  return value === "login" ? "login" : "signup";
}

/**
 * 가입·로그인 창을 **가입을 시작하기 전에** 닫았다 — 하려던 일 기록을 지운다.
 * 안 지우면 같은 PC·같은 탭에서 나중에 누가 로그인할 때 [AI로 문제 찾기]를 안 눌렀는데 AI(크레딧이 드는 일)가 저절로 돈다(12-15 2차 F4).
 * 인증 메일을 기다리는 창(VerifyWait)을 닫는 것은 다르다 — 그때는 가입이 끝났으니 기록을 남겨 다른 탭에서 인증하고 돌아와도 이어 간다.
 */
export function signupSheetClosed(): { pendingSignup: false; pendingPage: null; pendingVia: null } {
  return { pendingSignup: false, pendingPage: null, pendingVia: null };
}

/**
 * [이 쪽 찾기]를 누르고 가입하러 갔다 돌아왔을 때 찾을 쪽의 화면 순서 번호 — 저장해 둔 쪽(올린 순서 번호)이 아직 문서에 있을 때만.
 * origs: 지금 화면 순서대로 늘어놓은 각 쪽의 올린 순서 번호. 없거나 이상한 값이면 null(앞 20쪽 AI 인식으로 이어 간다).
 */
export function pendingPageIndex(value: unknown, origs: readonly number[]): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  const index = origs.indexOf(value);
  return index >= 0 ? index : null;
}

/** 저장된 값 → 이어 갈 일. 없으면(false·없음·알 수 없는 값) null */
export function pendingIntentOf(value: unknown): SignupIntent | null {
  if (value === true) return "detect";
  if (value === "detect" || value === "convert") return value;
  return null;
}
