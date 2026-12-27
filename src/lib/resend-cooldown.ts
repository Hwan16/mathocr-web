// 인증 메일 재발송 버튼의 쿨다운 기록 — ResendConfirmationMail 이 쓰고, 로그아웃 정리(web-convert/browser/sign-out.ts)가 지운다.
// localStorage 에 이메일 평문이 남으므로(쿨다운을 이메일별로 걸려고) 공용 PC 에 오래 남지 않게 한다(2026-12-15 법무 검수 C3):
//   · 기한(until)이 지난 값은 읽을 때 지운다
//   · 모양이 틀렸거나 터무니없이 먼 미래의 값도 읽을 때 지운다
//   · 로그아웃하면 지운다(sign-out.ts wipeForSignOut)
// 서버(/api/auth/resend-confirmation)가 IP·이메일 단위로 최종 방어하므로 이 기록은 UX 용 1차 저지선일 뿐이다.

export const RESEND_COOLDOWN_STORAGE_KEY = "mathocr_resend_confirm";
export const RESEND_COOLDOWN_SECONDS = 60;
/** 서버가 줄 수 있는 가장 긴 대기(429 의 retry_after 상한 600초) — 이보다 먼 미래의 기록은 이상한 값이다 */
export const RESEND_COOLDOWN_MAX_SECONDS = 600;

export type StoredCooldown = { email: string; until: number };
type CooldownStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage(): CooldownStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function remove(storage: CooldownStorage) {
  try {
    storage.removeItem(RESEND_COOLDOWN_STORAGE_KEY);
  } catch {
    // 지우지 못해도 서버 제한이 막는다
  }
}

/** 저장된 쿨다운. 없거나, 기한이 지났거나, 모양이 이상하면 null — 기한이 지난·이상한 값은 이 자리에서 지운다. */
export function readStoredCooldown(storage: CooldownStorage | null = browserStorage(), now: number = Date.now()): StoredCooldown | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(RESEND_COOLDOWN_STORAGE_KEY);
    if (!raw) return null;
    let parsed: StoredCooldown | null = null;
    try {
      parsed = JSON.parse(raw) as StoredCooldown;
    } catch {
      parsed = null;
    }
    const valid =
      typeof parsed?.email === "string" &&
      typeof parsed?.until === "number" &&
      Number.isFinite(parsed.until) &&
      parsed.until > now &&
      parsed.until - now <= RESEND_COOLDOWN_MAX_SECONDS * 1000;
    if (!valid) {
      remove(storage);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * 카운트다운이 0이 된 순간 그 이메일의 저장값을 지운다(2026-12-15 법무 재검수 L6) — 읽을 때까지 평문이 남지 않게.
 * 화면 타이머는 1초 틱이라 기록된 기한보다 조금 일찍 0이 될 수 있으므로 '기한이 지났는가'가 아니라 '이 이메일의 값인가'로 판단한다.
 * 다른 이메일의 아직 진행 중인 쿨다운(주소를 바꿔 입력한 경우)은 지우지 않는다. 기한이 지났거나 모양이 이상한 값은 누구 것이든 지운다.
 */
export function clearResendCooldown(
  email: string,
  storage: CooldownStorage | null = browserStorage(),
  now: number = Date.now(),
) {
  if (!storage) return;
  try {
    const raw = storage.getItem(RESEND_COOLDOWN_STORAGE_KEY);
    if (!raw) return;
    let parsed: StoredCooldown | null = null;
    try {
      parsed = JSON.parse(raw) as StoredCooldown;
    } catch {
      parsed = null;
    }
    const valid = typeof parsed?.email === "string" && typeof parsed?.until === "number" && Number.isFinite(parsed.until);
    const mine = valid && parsed!.email === email.trim().toLowerCase();
    if (!valid || mine || parsed!.until <= now) remove(storage);
  } catch {
    // 읽지 못하면 지울 것도 없다 — 서버 제한이 대신 막는다
  }
}

// 가입 직후처럼 "방금 발송됨"을 아는 시점에 쿨다운을 미리 걸어둔다.
export function startResendCooldown(
  email: string,
  seconds: number = RESEND_COOLDOWN_SECONDS,
  storage: CooldownStorage | null = browserStorage(),
  now: number = Date.now(),
) {
  if (!storage) return;
  try {
    storage.setItem(
      RESEND_COOLDOWN_STORAGE_KEY,
      JSON.stringify({
        email: email.trim().toLowerCase(),
        until: now + seconds * 1000,
      } satisfies StoredCooldown),
    );
  } catch {
    // 저장 실패 시 서버 제한이 대신 막는다
  }
}
