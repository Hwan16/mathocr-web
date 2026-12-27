// 로그아웃 때 이 브라우저에 보관한 시험지·변환 결과 지우기(공용 PC 대비, 12-11 결정).
//
// 로그아웃 단추는 대시보드·내 파일함 등 여러 곳이라, 브라우저 Supabase 클라이언트의 signOut 한 곳에
// 걸어 둔다(lib/supabase/client.ts). 세션이 저절로 끝난 것은 로그아웃이 아니라서 지우지 않는다
// — 그때는 변환 화면이 주인 아닌 사람에게 보여 주지 않는다(ownership.ts).
//
// 지우기가 중간에 끊겨도(화면 이동·저장소 지연) 표시를 남겨 두고, 변환 화면을 다시 열 때 마저 지운다.

import { RESEND_COOLDOWN_STORAGE_KEY } from "../../resend-cooldown.ts";
import { clearWebConvertData } from "./idb.ts";
import { clearUploadedHere } from "./tab-marker.ts";

/** 다른 탭에 열린 변환 화면에 알리는 통로 */
export const SIGN_OUT_CHANNEL = "mathocr-web-convert";
export const SIGNED_OUT_MESSAGE = "signed-out";
/**
 * 같은 탭에 알리는 window 이벤트 — BroadcastChannel 이 없는 브라우저는 storage 이벤트(다른 탭에만 온다)밖에 없어서,
 * SPA 로 대시보드 등에 다녀온 같은 탭의 로그아웃을 알아채지 못한다(N3). BroadcastChannel 이 있으면 같은 탭의 다른 채널 객체도 받으므로 쓰지 않는다.
 */
export const SIGN_OUT_EVENT = "mathocr-web-convert-signed-out";
export const WIPE_PENDING_KEY = "mathocr-web-convert-wipe";
/**
 * '로그아웃했다'는 표시 — BroadcastChannel 이 없는 브라우저도 localStorage 의 storage 이벤트로 알아챈다.
 * 값이 바뀌어야 이벤트가 나므로 로그아웃마다 새 값을 쓴다. 지우지 않는다(탭이 숨어 있던 사이의 로그아웃도 비교로 안다).
 */
export const SIGN_OUT_STAMP_KEY = "mathocr-web-convert-signout";

type StampStorage = Pick<Storage, "getItem">;

export function readSignOutStamp(storage: StampStorage | null = browserStorage()): string | null {
  try {
    return storage?.getItem(SIGN_OUT_STAMP_KEY) ?? null;
  } catch {
    return null;
  }
}

/** 마지막으로 본 표시와 지금 표시를 견주어, 그 사이 어디선가 로그아웃했는지 */
export function signedOutSince(seen: string | null, current: string | null): boolean {
  return !!current && current !== seen;
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

let stampCount = 0;
const newStamp = () => `${Date.now()}-${++stampCount}-${Math.random().toString(36).slice(2, 8)}`;

export interface WipeDeps {
  clear(): Promise<boolean>;
  storage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  announce(): void;
  /** 이 탭의 '같은 탭에서 올림' 표시 지우기(기본: tab-marker) */
  forgetTab?(): void;
}

const browserDeps: WipeDeps = {
  clear: () => clearWebConvertData(),
  storage: browserStorage,
  announce: () => {
    if (typeof BroadcastChannel !== "undefined") {
      try {
        const channel = new BroadcastChannel(SIGN_OUT_CHANNEL);
        try {
          channel.postMessage(SIGNED_OUT_MESSAGE);
        } finally {
          channel.close();
        }
        return;
      } catch (err) {
        // 채널을 못 만들거나 못 보내는 환경(보안 설정·샌드박스·저장소 분할) — 같은 탭에는 아래 window 이벤트로 알린다(D-7)
        console.warn("[web-convert] BroadcastChannel 로 로그아웃을 알리지 못해 같은 탭 이벤트로 대체", err);
      }
    }
    // storage 이벤트는 같은 탭에 오지 않는다 — 같은 탭의 열린(또는 메모리에 남겨 둔) 변환에는 window 이벤트로
    if (typeof window !== "undefined") window.dispatchEvent(new Event(SIGN_OUT_EVENT));
  },
};

/**
 * 어디서든(다른 탭·같은 탭) 로그아웃하면 handler 를 부른다. BroadcastChannel · storage 이벤트(다른 탭) · window 이벤트(같은 탭) 세 길.
 * 같은 신호가 여러 길로 겹쳐 올 수 있어 handler 는 여러 번 불려도 무해해야 한다(화면의 loggedOut 은 그렇다).
 * 돌려주는 함수로 해제.
 */
export function watchSignOut(handler: () => void): () => void {
  const stops: Array<() => void> = [];
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const channel = new BroadcastChannel(SIGN_OUT_CHANNEL);
      stops.push(() => channel.close());
      channel.addEventListener("message", (event) => {
        if (event.data === SIGNED_OUT_MESSAGE) handler();
      });
    } catch (err) {
      // 채널을 못 만드는 환경 — storage 이벤트(다른 탭)와 window 이벤트(같은 탭)만으로 듣는다(D-7)
      console.warn("[web-convert] BroadcastChannel 을 쓸 수 없어 storage·window 이벤트로만 로그아웃을 듣는다", err);
    }
  }
  if (typeof window !== "undefined") {
    const onStorage = (event: StorageEvent) => {
      if (event.key === SIGN_OUT_STAMP_KEY && event.newValue) handler();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(SIGN_OUT_EVENT, handler);
    stops.push(() => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(SIGN_OUT_EVENT, handler);
    });
  }
  return () => stops.forEach((stop) => stop());
}

const quietly = (fn: () => void) => {
  try {
    fn();
  } catch (err) {
    console.warn("[web-convert] 로그아웃 정리 실패", err);
  }
};

/** 지웠으면 true(저장소가 아예 없는 환경 포함). 못 지웠으면 표시를 남긴 채 false. */
async function wipe(deps: WipeDeps): Promise<boolean> {
  const cleared = await deps.clear();
  if (cleared) quietly(() => deps.storage()?.removeItem(WIPE_PENDING_KEY));
  return cleared;
}

export async function wipeForSignOut(deps: WipeDeps = browserDeps): Promise<void> {
  quietly(() => deps.storage()?.setItem(WIPE_PENDING_KEY, "1"));
  // 인증 메일 재발송 쿨다운(localStorage — 이메일 평문)도 지운다(2026-12-15 법무 검수 C3). 저장소(IndexedDB) 지우기의 성공 여부와 상관없이
  quietly(() => deps.storage()?.removeItem(RESEND_COOLDOWN_STORAGE_KEY));
  // 이 탭의 '같은 탭에서 올림' 표시도 지운다(N5) — 다음 사람이 이 탭에서 로그인해도 앞사람 시험지를 자동으로 이어 가지 않게
  quietly(() => (deps.forgetTab ?? clearUploadedHere)());
  // 열린 화면이 메모리의 것을 먼저 버리고 새로 저장하지 않게 — BroadcastChannel · storage 이벤트(다른 탭) · window 이벤트(같은 탭) 길로
  quietly(() => deps.storage()?.setItem(SIGN_OUT_STAMP_KEY, newStamp()));
  quietly(() => deps.announce());
  await wipe(deps);
}

/**
 * 로그아웃 신호 없이 보관한 것을 통째로 비운다 — 저장소를 읽지 못해 남의 흔적을 가려내지 못할 때(N7).
 * 못 지우면 표시를 남겨 다음에 변환 화면을 열 때 마저 지운다(finishPendingWipe). 지웠으면 true.
 */
export async function wipeStoredData(deps: WipeDeps = browserDeps): Promise<boolean> {
  quietly(() => deps.storage()?.setItem(WIPE_PENDING_KEY, "1"));
  return wipe(deps);
}

/** 지난번 로그아웃 때 다 못 지웠으면 지금 지운다. 변환 화면을 열 때 가장 먼저 부른다. */
export async function finishPendingWipe(deps: WipeDeps = browserDeps): Promise<void> {
  let pending = false;
  quietly(() => {
    pending = deps.storage()?.getItem(WIPE_PENDING_KEY) === "1";
  });
  if (pending) await wipe(deps);
}

type SignOutOptions = { scope?: "global" | "local" | "others" };
interface SignOutOwner {
  signOut(options?: SignOutOptions): Promise<unknown>;
}

const hooked = new WeakSet<object>();

/** auth.signOut 을 부르면 먼저 지우게 한다. 같은 객체에는 한 번만. */
export function wipeOnSignOut<T extends SignOutOwner>(auth: T, run: () => Promise<void> = () => wipeForSignOut()): T {
  if (hooked.has(auth)) return auth;
  hooked.add(auth);
  const signOut = auth.signOut.bind(auth);
  auth.signOut = (async (options?: SignOutOptions) => {
    // scope "others" 는 이 브라우저를 로그아웃하지 않는다
    if (options?.scope !== "others") {
      await run().catch((err) => console.warn("[web-convert] 로그아웃 정리 실패", err));
    }
    return signOut(options);
  }) as T["signOut"];
  return auth;
}
