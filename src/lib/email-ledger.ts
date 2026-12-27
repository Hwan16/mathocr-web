// 탈퇴 → 재가입으로 가입 크레딧·웹 무료 문제가 다시 생기지 않게 하는 '이메일 지문' (0032, D-064)
//
// 지문 = HMAC-SHA256(서버 비밀키, normalizeEmailAlias(email)) 의 16진수 64자.
// 원문 이메일은 원장에 저장하지 않고, 비밀키(EMAIL_LEDGER_HMAC_KEY)는 서버 환경변수에만 둔다.
// 키 없이 단순 SHA-256 을 쓰면 이메일 후보를 대입해 되맞출 수 있어 키를 섞는다.
//
// ⚠️ 키를 바꾸면 이전 지문과 맞지 않게 되어, 바꾸기 전에 탈퇴한 사람은 다시 받을 수 있다.
//
// 서버 전용 — 클라이언트 컴포넌트에서 가져다 쓰지 않는다.
import { createHmac } from "node:crypto";
import { normalizeEmailAlias } from "./email.ts";

/** 원장 보유 기간(탈퇴일부터). 개인정보처리방침의 보유 기간, 0032 의 삭제 트리거(365)와 같아야 한다. */
export const EMAIL_LEDGER_RETENTION_DAYS = 365;

/** 이보다 짧은 키는 '키 없음'으로 본다 — 자리만 채운 값으로 지문을 만들면 이메일을 되맞출 수 있다 */
export const EMAIL_LEDGER_MIN_KEY_LENGTH = 32;

/** 키가 없거나 짧을 때 오류 수준 로그에 남기는 고정 문구 — 운영자가 로그에서 이 문구로 찾는다.
 *  키·이메일·지문 값은 이 로그에 싣지 않는다. 키가 빠진 채로는 탈퇴 후 재가입·같은 메일함 대조가 통째로 꺼진다. */
export const EMAIL_LEDGER_MISSING_KEY_LOG = "[email-ledger] missing key";

export type EmailLedgerHmac =
  | { ok: true; hmac: string }
  | { ok: false; reason: "missing_key" | "invalid_email" };

export function emailLedgerHmac(
  email: string | null | undefined,
  key: string | undefined = process.env.EMAIL_LEDGER_HMAC_KEY
): EmailLedgerHmac {
  // 앞뒤 공백·BOM 제거 — 환경변수를 붙여 넣을 때 섞여 들어오면 지문이 통째로 달라진다
  const secret = key?.trim();
  if (!secret || secret.length < EMAIL_LEDGER_MIN_KEY_LENGTH) return { ok: false, reason: "missing_key" };
  const normalized = email ? normalizeEmailAlias(email) : null;
  if (!normalized) return { ok: false, reason: "invalid_email" };
  return { ok: true, hmac: createHmac("sha256", secret).update(normalized, "utf8").digest("hex") };
}
