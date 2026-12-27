// '이 탭에서 올린 시험지' 표시 — 가입·인증을 마치고 돌아왔을 때 묻지 않고 이어 가도 되는지 가르는 데 쓴다(12-12 결정).
// sessionStorage 는 탭마다 따로라서, 새 탭에서 인증 링크로 돌아온 경우(또는 다른 사람이 연 탭)에는 표시가 없다.
// 저장소를 못 쓰는 환경에서는 '같은 탭 아님'으로 둔다 — 카드를 보여 주는 쪽이 안전하다.

const KEY = "mathocr-wc-tab-session";

type TabStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function tabStorage(): TabStorage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** 이 탭에서 올린 시험지로 표시한다(앞의 표시는 대신된다). */
export function markUploadedHere(sessionId: string, storage: TabStorage | null = tabStorage()): void {
  try {
    storage?.setItem(KEY, sessionId);
  } catch {
    // 표시를 못 남기면 다음에 카드로 보인다
  }
}

export function wasUploadedHere(sessionId: string, storage: TabStorage | null = tabStorage()): boolean {
  try {
    return storage?.getItem(KEY) === sessionId;
  } catch {
    return false;
  }
}

export function clearUploadedHere(storage: TabStorage | null = tabStorage()): void {
  try {
    storage?.removeItem(KEY);
  } catch {
    // 못 지워도 시험지가 없으면 번호가 맞지 않는다
  }
}
