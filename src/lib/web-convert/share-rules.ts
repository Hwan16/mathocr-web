// 결과 화면의 카카오톡·보관 줄 규칙(12-26 출시 전 검수 A1c·A3b·A6)과 큰 버튼 강조 규칙(12-26 F5·F6) — 화면(ResultScreen)이 쓰는 순수 함수.
// 화면은 Node 에서 시험할 수 없어서(React·copy.ts), 판단만 여기 두고 시험으로 잠근다. 문구는 부르는 쪽이 넘긴다(copy.ts 는 여기서 가져오지 않는다).
import type { BoxStatus } from "./browser/conversion-flow.ts";

/**
 * [카카오톡으로 보내기]를 보일지. 파일함을 안 쓰는 회원(disabled)·아직 보관 여부를 고르지 않은 회원(ask)에게는 보이지 않는다.
 * choosing(보관 여부 답을 보내는 중)에도 숨긴다 — 답이 '보관 안 함'으로 끝나는데 그동안 버튼이 켜졌다 꺼지면 안 된다.
 * rejected(서버가 이 결과의 보관을 거절)에도 숨긴다 — 보낼 파일함 파일이 없다.
 */
export function kakaoButtonVisible(status: BoxStatus): boolean {
  return status !== "disabled" && status !== "ask" && status !== "choosing" && status !== "rejected";
}

/**
 * 두 번째 누름 버튼 [카카오톡 열기]를 어디에 둘지(12-26 재검증 C1).
 * 휴대폰은 아래 고정 막대가 보이면(카드가 화면 밖) 막대의 카카오톡 자리에, 아니면 카드 아래에 둔다 —
 * 막대에서 [카카오톡으로 보내기]를 눌렀는데 버튼이 화면 밖 카드 아래에만 그려지면 첫 누름이 아무 반응 없어 보인다.
 * 같은 버튼이 휴대폰에서 동시에 두 군데 보이지 않게 둘 중 하나만 켠다. PC 는 막대에 카카오톡이 없어 늘 카드 아래 한 곳.
 */
export function tapButtonPlaces(input: { tap: boolean; barShown: boolean }): { bar: boolean; inlinePhone: boolean; inlinePc: boolean } {
  return {
    bar: input.tap && input.barShown,
    inlinePhone: input.tap && !input.barShown,
    inlinePc: input.tap,
  };
}

export type Emphasis = "primary" | "outline";

/**
 * 결과 화면 두 큰 버튼의 강조(12-26 F5·F6) — 카드 안·아래 막대 모두 이 값 하나를 쓴다. `next` 는 [새 시험지 변환하기](충전 링크가 있으면 [충전하고 계속 변환하기]).
 *  · 받기 전: [한글 파일 받기]가 보라 주 버튼, next 는 테두리 버튼.
 *  · 한 번이라도 받기를 시작했거나 카카오톡을 보냈으면(received): next 가 보라 주 버튼, [한글 파일 받기]는 테두리 버튼.
 *  · 휴대폰에서 노란 [카카오톡으로 보내기]가 앞서면(kakaoLeads) 받기는 받기 전에도 테두리다(지금 그대로) — 보라는 받은 뒤 next 하나뿐.
 * 한 화면에 보라 주 버튼은 하나 이하다(한 화면 한 주인공).
 */
export function resultEmphasis(input: { received: boolean; kakaoLeads?: boolean }): { download: Emphasis; next: Emphasis } {
  if (input.received) return { download: "outline", next: "primary" };
  return { download: input.kakaoLeads ? "outline" : "primary", next: "outline" };
}

/** '받았다'를 바꾸는 일 — 받기를 시작했는가(파일이 있어 저장·받기 링크로 갔다) · 카카오톡 보내기가 어떻게 끝났는가 */
export type ReceiveEvent =
  | { type: "download"; started: boolean }
  /** sent = 카카오톡 공유 창이 열렸다 · need_tap = 아직 안 보냄(한 번 더 눌러야 한다) · failed = 보내지 못해 링크 복사로 대신 */
  | { type: "share"; status: "sent" | "need_tap" | "failed" };

/**
 * 이 화면에서 받았는가(화면 메모리에만 둔다 — 저장소에 적지 않아, 지난 결과로 다시 연 화면은 늘 받기 전에서 시작한다).
 * 한 번 받았으면 그 화면에서는 계속 받은 것이다. 파일 만들기 실패·카카오톡 need_tap·실패는 받은 것이 아니다.
 */
export function nextReceived(previous: boolean, event: ReceiveEvent): boolean {
  if (previous) return true;
  if (event.type === "download") return event.started;
  return event.status === "sent";
}

/**
 * [충전하고 계속 변환하기]가 가는 주소 — 충전 화면('/charge' 또는 '/charge?…')만 받는다. 아니면 null(그러면 [새 시험지 변환하기]).
 * 주소는 부르는 쪽(ConvertApp)이 넘기지만, 바깥 주소나 다른 경로(/api/auth/logout 같은)가 들어와도 이 버튼이 거기로 보내지 않게 여기서 막는다.
 * '//'·'\\'·제어 문자·공백이 든 값도 받지 않는다. 앞뒤 공백은 잘라서 쓴다.
 */
export function chargeLink(href: string | null | undefined): string | null {
  if (typeof href !== "string") return null;
  const value = href.trim();
  if (value !== "/charge" && !value.startsWith("/charge?")) return null;
  if (/[\\\s\u0000-\u001f\u007f]/.test(value)) return null;
  return value;
}

/** 한 줄 안내로 합친다 — 비어 있는 것(빈 글·null·false)은 뺀다 */
export function joinNotes(...parts: ReadonlyArray<string | null | undefined | false>): string {
  return parts.filter((part): part is string => typeof part === "string" && part.trim() !== "").join(" ");
}
