// 첫 웹 변환 뒤 'PC 프로그램 안내' 팝업의 규칙(2026-12-12) — 계정당 한 번.
// 2026-12-26(F3): 시점을 '[한글 파일 받기]를 처음 누른 직후'에서 '결과 화면이 처음 열릴 때'로 옮겼다. 받기를 누른 직후에 띄우면
// 링크를 먼저 누르거나·카카오톡으로 먼저 보내거나·다른 화면에 다녀오면 안 뜨는 길이 생겨 사용자가 '변환이 끝나도 안 뜬다'고 느꼈다.
// DOM 없음(Node 시험 가능).
//
// 판정의 근거는 서버가 센 값 둘(me.web_converted — 이 계정이 웹에서 변환을 성공한 적이 있는지, me.app_converted — PC 프로그램으로 성공한 적이
// 있는지)뿐이다. 이미 앱으로 변환해 본 계정에는 띄우지 않는다(2026-12-13 사용자 결정 — 팝업은 웹만 써 본 사람을 설치로 이끄는 안내다).
// 브라우저에는 앞사람 계정 번호도 '봤다' 표시도 남기지 않는다(공용 PC 규칙, account-guard.ts) — 이 파일은 localStorage·sessionStorage·
// IndexedDB·쿠키를 쓰지 않고(시험이 글자로 잠근다), 상태는 화면 메모리에만 둔다. 로그아웃·다른 계정이 확인되면
// 화면이 열어 둔 것을 모두 버리는 자리(ConvertApp 의 forgetEverything)에서 reset 을 부른다.

/** 서버 /me 의 한 칸 — null = 서버가 모른다고 했거나 값이 없다(옛 서버) → 띄우지 않는다 */
export interface PromoMe {
  web_converted: boolean | null;
  /** true = 앱으로 변환해 본 계정 → 띄우지 않는다. null·없음(옛 서버·조회 실패) = 모름 → 막지 않고 web_converted 규칙만 따른다 */
  app_converted?: boolean | null;
}

/**
 * 변환 하나마다 하나. first: 이 변환이 계정의 첫 웹 변환인지(시작할 때 정해 둔다), shown: 이 변환에서 이미 띄웠는지(링크로 직접 연 것 포함).
 * 변환을 가리키는 객체와 함께 다니므로(다른 화면에 다녀와도 같은 변환이면 같은 gate) 같은 변환에서는 한 번만 뜬다.
 */
export interface PromoGate {
  first: boolean;
  shown: boolean;
}

/**
 * 이 변환이 '계정의 첫 웹 변환'인가 — 시작할 때의 서버 값이 false(성공한 웹 변환 없음)이고,
 * 이 화면에서 이미 변환을 마친 적이 없고, 앱으로 변환해 본 계정(app_converted === true)이 아닐 때만.
 * web_converted 가 true·null·없음이면 아니다(띄우지 않는 쪽이 안전하다). app_converted 는 true 일 때만 막는다 —
 * null·없음(모름)이면 지금 규칙 그대로다(앱 이력을 모른다고 안내를 통째로 끄지 않는다).
 */
export function isFirstWebConversion(me: PromoMe | null | undefined, convertedHere: boolean): boolean {
  return me?.web_converted === false && me.app_converted !== true && !convertedHere;
}

/** 화면 하나(ConvertApp 한 번 열림)의 메모리 상태 */
export function createPromoSession() {
  /** 이 화면에서 변환을 마쳤다 — 서버 값을 새로 읽기 전에 두 번째 변환이 첫 변환으로 오해되지 않게 */
  let convertedHere = false;
  return {
    /** 변환을 시작할 때 — 서버가 알려 준 값으로 이 변환이 첫 웹 변환인지 정한다 */
    start(me: PromoMe | null | undefined): PromoGate {
      return { first: isFirstWebConversion(me, convertedHere), shown: false };
    },
    /** 지난 결과·남겨 둔 변환을 다시 연 화면 — 첫 변환 안내 대상이 아니다 */
    none(): PromoGate {
      return { first: false, shown: false };
    },
    /** 변환이 끝나 받을 결과가 생겼다 */
    converted(): void {
      convertedHere = true;
    },
    /** 로그아웃·다른 계정 — 앞사람의 기억을 남기지 않는다 */
    reset(): void {
      convertedHere = false;
    },
  };
}

/**
 * 결과 화면이 열려 있는지 — 첫 변환 안내를 띄울 수 있는 때. 변환이 끝났고(done) 변환에 성공한 문제가 1개 이상이고(0문제면
 * '하나도 못 바꿨어요' 안내 화면이 뜬다), 막힘·로그인 안내가 결과 화면을 덮고 있지 않고, 문제 확인으로 돌아가는 중(leaving)이 아닐 때만 true.
 * okCount 는 결과 화면을 고르는 규칙(summarize().ok)과 같은 값이어야 한다 — ConvertStage 가 ok 0 이면 결과 화면 대신 안내를 보인다.
 */
export function isResultOpen(view: { step: string; okCount: number; noticeOpen: boolean; leaving: boolean }): boolean {
  return view.step === "done" && view.okCount > 0 && !view.noticeOpen && !view.leaving;
}

/**
 * 결과 화면이 열린 뒤 부른다(짧은 지연 뒤 — 결과가 열리자마자 덮지 않게). 띄워야 하면 true — 같은 변환에서는 한 번만 true 다.
 * 지난 결과를 다시 연 화면(none)·앱 사용 계정·첫 변환이 아닌 계정은 gate.first 가 false 라 늘 false 다.
 */
export function consumeResultPromo(gate: PromoGate | null | undefined): boolean {
  if (!gate || !gate.first || gate.shown) return false;
  gate.shown = true;
  return true;
}

/** 결과 화면이 열린 뒤 안내를 띄우기까지의 지연(ms) — 결과를 먼저 보여 주고 그 위에 얹는다. 1초 안 */
export const PROMO_DELAY_MS = 700;

/** 결과 화면 맨 아래 링크로 직접 열었다 — 같은 변환에서 또 뜨지 않게 표시만 남긴다. */
export function markPromoOpened(gate: PromoGate | null | undefined): void {
  if (gate) gate.shown = true;
}
