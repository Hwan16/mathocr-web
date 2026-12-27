// 이 브라우저에 보관한 것을 지금 사람에게 보여도 되는지(공용 PC 대비, D-064 후속 결정).
//
// 올려 둔 시험지(ownerVerdict):
//  · 로그인 전에 올린 것(주인 없음) → 보여 준다(가입하러 다녀온 흐름). 단 1시간만 남기고, 자동으로 이어 가지는 않는다.
//  · 주인이 있는데 로그인이 안 된 상태 → 보여 주지 않는다. 지우지는 않는다 — 세션이 만료됐을 뿐인
//    본인이 다시 로그인해 이어 갈 수 있게. [로그아웃] 버튼은 그 자리에서 바로 지운다.
//  · 다른 계정으로 로그인 → 지운다.
//
// 변환 결과(resultVerdict) — 로그인 없이는 생길 수 없으므로 '주인 없음'을 허용하지 않는다(12-12 결정):
//  · 주인 없는 결과는 어떤 경우에도 보여 주지 않는다. 계정이 확인되면 남의 흔적으로 보고 지운다.
//  · 그 밖에는 시험지와 같다.
//
// '로그인한 상태'와 계정 번호는 서버(/api/web-convert/me 의 user_id)가 확인한 것만 믿는다 — 브라우저 쿠키(getSession)는
// 서버에서 무효화된 세션도 만료 전까지 앞사람의 계정 번호를 돌려주고, 갱신이 막히면 아예 못 읽는다.

import { pendingIntentOf, type PendingSignup } from "./signup-intent.ts";

export type OwnerVerdict = "show" | "hide" | "delete";

export function ownerVerdict(owner: string | null | undefined, current: string | null): OwnerVerdict {
  if (!owner) return "show";
  if (!current) return "hide";
  return owner === current ? "show" : "delete";
}

/** 변환 결과(지난 결과 카드·메모리에 남겨 둔 변환)의 판정 — 주인 없는 결과는 보여 주지 않는다. */
export function resultVerdict(owner: string | null | undefined, current: string | null): OwnerVerdict {
  if (!owner) return current ? "delete" : "hide";
  if (!current) return "hide";
  return owner === current ? "show" : "delete";
}

/**
 * 지금 계정 번호로 믿을 값. 서버가 로그인을 확인하지 못했으면(로그아웃·오류·계정 번호 없는 응답) null —
 * 그러면 어떤 계정의 보관분도 보이지 않고, 그 상태에서 올린 시험지는 주인 없음으로 쌓이며, 만든 결과는 저장하지 않는다.
 */
export function confirmedAccountId(serverLoggedIn: boolean, serverAccountId: string | null | undefined): string | null {
  return serverLoggedIn && serverAccountId ? serverAccountId : null;
}

/**
 * 새로 올린 시험지를 이 브라우저(IndexedDB)에 보관해도 되는지(D-3).
 * 보관하는 경우는 둘뿐이다.
 *  ① 서버가 로그인과 계정 번호를 확인했을 때(ok + 번호: 그 계정의 보관분).
 *  ② 서버가 로그아웃이라고 했고, 브라우저 쿠키도 로그인 정보가 없다고 확인될 때(browserAccount === null: 진짜 비로그인이
 *     로그인 전에 올린 것 — 1시간 보관, 가입하러 다녀오는 흐름).
 * 그 밖에는 보관하지 않고 화면 메모리로만 진행한다 — ok 인데 번호가 없을 때(서버 회귀·합치기 실수·옛 서버),
 * 확인이 실패했을 때(error: 순간 장애·네트워크 — 로그인한 회원일 수 있다), 아직 상태를 모를 때,
 * 서버는 401(logged_out)인데 쿠키에는 로그인 세션이 있을 때(문자열) 또는 쿠키 확인이 실패했을 때(undefined) —
 * 서버가 인증 서버(Supabase) 오류를 로그아웃으로 돌려준 경우(cookie-auth 가 getUser 의 error 를 보지 않는다)일 수 있다.
 * 이런 때 '주인 없음 1시간'으로 저장되면 공용 PC 의 다음 비로그인 방문자에게 파일 이름 카드가 보이고 원본 시험지를 열 수 있다
 * (변환 결과의 keeps() 와 같은 수준의 fail-closed).
 * 쿠키는 '저장해도 되나'를 더 좁히는 데만 쓴다 — 계정 번호를 정하는 데는 여전히 쓰지 않는다(N1).
 */
export function mayStoreUpload(
  meStatus: "ok" | "logged_out" | "error" | null | undefined,
  accountId: string | null | undefined,
  browserAccount: string | null | undefined,
): boolean {
  if (meStatus === "ok") return !!accountId;
  if (meStatus === "logged_out") return browserAccount === null;
  return false;
}

/** 업로드 때 쿠키 로그인 확인을 기다리는 최대 시간(ms) — 인증 서버가 안 닿아도 업로드를 붙잡지 않는다 */
export const BROWSER_ACCOUNT_TIMEOUT_MS = 2500;

/**
 * 업로드 때 mayStoreUpload 에 넘길 쿠키 로그인 상태를 읽는다.
 *  · 쿠키 상태는 서버가 'logged_out' 이라 했을 때만 보관 여부를 정한다(mayStoreUpload) — 그 밖(ok·error·상태 모름)에서는
 *    읽지 않고 undefined 를 돌려준다. 쿠키 읽기(getSession)는 만료된 토큰을 갱신하려고 인증 서버를 기다리다 수십 초 멈출 수 있어서다.
 *  · 읽을 때는 제한 시간(timeoutMs) 안에 못 읽으면 undefined('모름') — 보관하지 않는 쪽(fail-closed)이라 판정표는 그대로다.
 *    제한 시간 뒤에 늦게 온 답·오류는 이미 내린 결정을 바꾸지 않는다. 제한 시간 타이머는 끝나면 반드시 정리한다.
 */
export async function browserAccountForStore(
  meStatus: "ok" | "logged_out" | "error" | null | undefined,
  read: () => Promise<string | null | undefined>,
  timeoutMs: number = BROWSER_ACCOUNT_TIMEOUT_MS,
): Promise<string | null | undefined> {
  if (meStatus !== "logged_out") return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), timeoutMs);
  });
  // read 가 동기로 던지거나 나중에 거부돼도 '모름'으로 — 제한 시간 뒤의 거부가 처리되지 않은 채 남지 않게 여기서 잡는다
  const reading = Promise.resolve()
    .then(read)
    .catch(() => undefined);
  try {
    return await Promise.race([reading, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 올리기 화면으로 돌아갈 때 [이어서 하기] 카드로 보여도 되는 세션만 돌려준다.
 * 파일이 없는 세션은 저장소에 쓰지 않고 화면 메모리로만 둔 시험지(D-3)다 — 카드를 눌러도 읽을 파일이 없어
 * '빈 파일' 오류가 나면서 시험지를 잃는다. 그런 세션은 카드로 두지 않는다(다시 올리면 된다).
 */
export function resumableSession<T extends { files: readonly unknown[] }>(session: T | null | undefined): T | null {
  return session && session.files.length > 0 ? session : null;
}

/** 확인된 계정과 다른 주인의 시험지가 하나라도 있는지 — 주인 없음(로그인 전 업로드)은 남이 아니다. */
export function hasForeignOwner(current: string | null, owners: ReadonlyArray<string | null | undefined>): boolean {
  if (!current) return false;
  return owners.some((owner) => !!owner && owner !== current);
}

/** 확인된 계정과 다른 주인의 변환 결과가 하나라도 있는지 — 결과는 주인 없음도 남이다(N1). */
export function hasForeignJobOwner(current: string | null, owners: ReadonlyArray<string | null | undefined>): boolean {
  if (!current) return false;
  return owners.some((owner) => !owner || owner !== current);
}

/** 시험지·결과 어느 쪽이든 앞사람의 흔적이 있는지 — 있으면 네 저장소를 통째로 비운다. 계정을 모르면(current=null) 지우지 않는다. */
export function hasForeignStored(
  current: string | null,
  sessionOwners: ReadonlyArray<string | null | undefined>,
  jobOwners: ReadonlyArray<string | null | undefined>,
): boolean {
  return hasForeignOwner(current, sessionOwners) || hasForeignJobOwner(current, jobOwners);
}

/**
 * 가입·로그인하러 다녀온 시험지를 어떻게 이어 갈지.
 * continue: 묻지 않고 이어 간다 — 로그인이 확인됐고, 이 탭에서 올린 시험지일 때만.
 * card: 파일 이름이 보이는 [이어서 하기] 카드 — 사용자가 눌러야 이어 간다(새 탭에서 인증 링크로 돌아온 경우 포함).
 */
export function resumeMode(input: { serverLoggedIn: boolean; pendingSignup: PendingSignup; uploadedHere: boolean }): "continue" | "card" {
  // pendingSignup 은 무엇을 하려다 왔는지('detect'·'convert')이고, 옛 저장분(true)도 이어 간다(signup-intent.ts)
  return input.serverLoggedIn && pendingIntentOf(input.pendingSignup) !== null && input.uploadedHere ? "continue" : "card";
}

/**
 * [이어서 하기]로 보관 시험지를 이어 갈 때 주인으로 적을 계정(없으면 null = 바꾸지 않는다, 12-15 2차 F5).
 * 로그인 전에 올려 주인이 없던 시험지는 지금 서버가 확인한 계정의 것이 된다 — 그래야 보관 기간이 로그인 전 1시간이 아니라 계정의 7일이 된다
 * (session-store.ts SESSION_TTL_MS·ANON_SESSION_TTL_MS). 이미 주인이 있으면(같은 계정이든 아니든) 여기서 바꾸지 않고,
 * 계정이 확인되지 않았으면(로그아웃·서버 확인 실패) 적지 않는다. 시험지를 이어 가려 누른 시점에 적는다 — 보기만 해서는 적지 않는다.
 */
export function ownerToAttach(savedOwner: string | null | undefined, trusted: string | null): string | null {
  return trusted && !savedOwner ? trusted : null;
}
