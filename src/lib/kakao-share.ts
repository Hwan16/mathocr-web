// 카카오톡 공유(내 파일함 '받기 링크' 보내기, D-054).
// 카카오 개발자 앱 'AI MathOCR'(ID 1639096). JavaScript 키는 브라우저에 그대로 나가는 공개 키라
// 코드에 둔다(REST·어드민 키는 절대 여기 두지 않는다). 등록 도메인: mathocr.ai.kr·localhost:3000.
// SDK 는 카카오 CDN 2.8.4 + SRI(2026-11-05 원본에서 계산). 버전을 바꾸면 해시도 다시 계산한다.

export const KAKAO_JS_KEY = "3974b4b8042d4f580db6b4886347019c";
const SDK_SRC = "https://t1.kakaocdn.net/kakao_js_sdk/2.8.4/kakao.min.js";
const SDK_INTEGRITY = "sha384-BGX7Wb16GmRFagri4bLJV2DgipVZaU2AI812GZtHtHzzDQJnfHasDXN5houxv45w";

type KakaoSdk = {
  init(key: string): void;
  isInitialized(): boolean;
  Share: { sendDefault(settings: Record<string, unknown>): void };
};
export type { KakaoSdk };

declare global {
  interface Window {
    Kakao?: KakaoSdk;
  }
}

let loading: Promise<KakaoSdk> | null = null;

function loadSdk(): Promise<KakaoSdk> {
  if (window.Kakao) return Promise.resolve(window.Kakao);
  if (loading) return loading;
  loading = new Promise<KakaoSdk>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SDK_SRC;
    s.integrity = SDK_INTEGRITY;
    s.crossOrigin = "anonymous";
    s.async = true;
    s.onload = () => (window.Kakao ? resolve(window.Kakao) : reject(new Error("kakao sdk missing")));
    s.onerror = () => {
      loading = null;
      reject(new Error("kakao sdk load failed"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/** 받기 링크(내 파일함)를 카카오톡 카드로 보낸다. 실패하면 false — 화면은 링크 복사로 대신한다. */
export function shareFileLink(opts: {
  url: string;
  title: string;
  description: string;
}): Promise<boolean> {
  return shareLink({ ...opts, buttonTitle: "파일 받기" });
}

/**
 * 링크를 카카오톡 카드로 보낸다 — 받을 채팅방은 사용자가 카카오톡 공유 창에서 고른다.
 * 실패하면 false(SDK 로드 실패·카카오톡 미설치 등) — 화면은 링크 복사로 대신한다.
 * url 은 카카오 앱에 등록된 도메인(mathocr.ai.kr)이어야 카드 링크가 열린다.
 */
export async function shareLink(opts: ShareCardOpts): Promise<boolean> {
  try {
    const kakao = await loadSdk();
    if (!kakao.isInitialized()) kakao.init(KAKAO_JS_KEY);
    kakao.Share.sendDefault(cardSettings(opts));
    return true;
  } catch (e) {
    console.error("[kakao-share]", e);
    return false;
  }
}

interface ShareCardOpts {
  url: string;
  title: string;
  description: string;
  buttonTitle: string;
}

/** 카카오톡 카드 모양(sendDefault 에 넘길 값) */
function cardSettings(opts: ShareCardOpts): Record<string, unknown> {
  const link = { webUrl: opts.url, mobileWebUrl: opts.url };
  return {
    objectType: "feed",
    content: {
      title: opts.title,
      description: opts.description,
      // 공유 전용 그림(마스코트 + 글자 로고, 2:1) — og-image.jpg 는 가로로 긴 홍보 문구가 있어
      // 공유 창 미리보기(가운데 정사각형)와 채팅 카드에서 글자가 잘렸다. 크기를 함께 알려
      // 카드가 2:1 그대로 나오게 한다(카카오 권장 800x400, 파일은 그 2배 해상도).
      imageUrl: "https://mathocr.ai.kr/kakao-share-file.jpg",
      imageWidth: 800,
      imageHeight: 400,
      link,
    },
    buttons: [{ title: opts.buttonTitle, link }],
  };
}

/**
 * SDK 를 미리 받아 둔다 — 결과 화면에서 카카오톡 버튼이 보이는 동안 부른다.
 * 첫 [카카오톡으로 보내기]는 파일함 보관을 기다린 뒤에 보내는데, 그동안 사용자의 누름이 끝난다(사파리·휴대폰은 그 뒤의
 * 공유 창·앱 전환을 막는다). 그때 나오는 두 번째 누름 버튼은 SDK 를 기다리지 않고 그 자리에서(동기로) 보내야 하므로 SDK 가 이미 있어야 한다.
 * 받지 못해도(오프라인·차단) 조용히 넘어간다 — 보낼 때 다시 받아 보고, 안 되면 링크 복사로 대신한다.
 */
export function preloadKakaoSdk(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  loadSdk().catch(() => {});
}

/**
 * SDK 가 이미 있으면 기다리지 않고 '보내는 함수'를 준다 — 버튼을 누른 그 클릭 안에서 바로 보내려고(휴대폰 결과 화면).
 * 아직 없으면 null. source 는 시험에서 가짜 SDK 를 넣는 자리.
 */
export function readyKakaoSend(
  opts: { url: string; title: string; description: string },
  source: KakaoSdk | undefined = typeof window === "undefined" ? undefined : window.Kakao,
): (() => boolean) | null {
  if (!source) return null;
  try {
    if (!source.isInitialized()) source.init(KAKAO_JS_KEY);
  } catch (e) {
    console.error("[kakao-share]", e);
    return null;
  }
  return sender(source, cardSettings({ ...opts, buttonTitle: "파일 받기" }));
}

/** 준비한 카드를 보내는 함수 — 보냈으면 true */
function sender(kakao: KakaoSdk, settings: Record<string, unknown>): () => boolean {
  return () => {
    try {
      kakao.Share.sendDefault(settings);
      return true;
    } catch (e) {
      console.error("[kakao-share]", e);
      return false;
    }
  };
}

/** navigator.userActivation 의 모양(Chrome·Edge·Safari 16.4+·Firefox 120+) — 시험에서 가짜로 넣을 수 있게 필요한 칸만 */
type ActivationSource = { userActivation?: { isActive?: boolean } } | null | undefined;

/**
 * 사용자의 누름(활성화)이 이미 끝났다고 브라우저가 알려 주는가. 그 API 가 없는 브라우저는 알 수 없으니 false —
 * 지금까지처럼 기다린 뒤에도 바로 보낸다(막히면 링크 복사로 떨어진다).
 */
export function userActivationLost(source?: ActivationSource): boolean {
  const activation = source?.userActivation;
  return !!activation && activation.isActive === false;
}

/**
 * 지금 사용자의 누름이 살아 있다고 브라우저가 알려 주는가(isActive === true). 알 수 없으면(API 없음) false.
 * 클릭 핸들러의 맨 앞(await 전)에서 불러 shareFileLinkWhenActive 의 activeAtStart 로 넘긴다 — 그 뒤 끝났는지 알아보는 기준이다.
 */
export function userActivationActive(source?: ActivationSource): boolean {
  return source?.userActivation?.isActive === true;
}

export type ShareAttempt =
  | { status: "sent" }
  | { status: "failed" }
  /** 누름이 끝나 지금 보내지 않았다 — send() 를 사용자가 다시 누른 그 자리에서(동기로) 부른다. 보냈으면 true */
  | { status: "need_tap"; send: () => boolean };

/**
 * 받기 링크를 카카오톡 카드로 보낸다 — 보관을 기다린 뒤라 누름이 끝났을 수 있는 경우(waited)를 다룬다.
 *  · 브라우저가 '누름이 끝났다'고 하면 보내지 않고 need_tap 으로 돌려준다(공유 창이 막혀 아무 일도 안 일어나는 것보다 낫다).
 *    그 대상은 보관을 기다린 경우(waited)와, 기다리지 않았어도 클릭 순간에는 누름이 살아 있었는데(activeAtStart)
 *    받기 링크·SDK 를 기다리다 끝난 경우다.
 *  · 그 밖(처음부터 누름이 살아 있지 않았다·API 없음·아직 누름이 살아 있다)에는 바로 보낸다.
 * SDK 를 못 받으면 failed — 화면은 링크 복사로 대신한다.
 */
export async function shareFileLinkWhenActive(
  opts: { url: string; title: string; description: string },
  options: { waited: boolean; activeAtStart?: boolean; source?: ActivationSource; load?: () => Promise<KakaoSdk> },
): Promise<ShareAttempt> {
  let send: () => boolean;
  try {
    const kakao = await (options.load ?? loadSdk)();
    if (!kakao.isInitialized()) kakao.init(KAKAO_JS_KEY);
    send = sender(kakao, cardSettings({ ...opts, buttonTitle: "파일 받기" }));
  } catch (e) {
    console.error("[kakao-share]", e);
    return { status: "failed" };
  }
  const source = options.source ?? (typeof navigator === "undefined" ? undefined : navigator);
  if ((options.waited || options.activeAtStart === true) && userActivationLost(source)) return { status: "need_tap", send };
  return send() ? { status: "sent" } : { status: "failed" };
}
