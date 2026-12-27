// 홈 첫 화면에서 고른 파일을 /convert 로 넘기는 '맡겨 두는 곳' — **모듈 메모리에만** 둔다.
// 브라우저 저장소(IndexedDB·localStorage·sessionStorage)에는 쓰지 않는다: 저장은 /convert 가 파일을 실제로 열 때(createSession)만 일어난다.
// (처리방침 제7조 "변환 화면은 올린 파일을 브라우저에 임시로 보관" 과 맞는 이유 — docs/HOME_UPLOAD_SPEC_2026-12-27.md §4-5)
//
//   putHandoff   홈이 맡긴다. 앞에 맡긴 것은 새것이 대신한다.
//   takeHandoff  /convert 가 한 번만 꺼낸다(꺼내면 비워진다). 맡긴 지 2분이 넘었으면 { kind: "expired" } — 올리기 화면이 다시 골라 달라고 알린다.
//   clearHandoff 비운다. 맡겨 둔 동안 로그아웃 신호가 오면 저절로 비운다(다른 사람이 같은 브라우저에서 이어받지 않게).
// 로그아웃 신호는 sign-out.ts 의 watchSignOut(BroadcastChannel·storage·window 이벤트)을 그대로 쓴다 — 맡겨 둔 동안에만 듣는다.

import type { UploadMethod } from "./file-intake.ts";
import { watchSignOut } from "./sign-out.ts";

/** 느린 휴대폰이 /convert 코드를 받는 시간까지 넉넉히 */
export const HANDOFF_TTL_MS = 2 * 60 * 1000;

/** account: 맡길 때 홈이 알던 계정 번호(모르면 null) — /convert 가 서버로 확인한 계정과 다르면 버린다(boot-plan.ts isForeignHandoff) */
export type Handoff = { kind: "files"; files: File[]; method: UploadMethod; account: string | null } | { kind: "expired" };

let held: { files: File[]; method: UploadMethod; account: string | null; at: number } | null = null;
let stopWatching: (() => void) | null = null;

export function clearHandoff(): void {
  held = null;
  const stop = stopWatching;
  stopWatching = null;
  stop?.();
}

export function putHandoff(files: readonly File[], method: UploadMethod, now: number = Date.now(), account: string | null = null): void {
  clearHandoff();
  if (files.length === 0) return;
  held = { files: [...files], method, account, at: now };
  stopWatching = watchSignOut(clearHandoff);
}

export function takeHandoff(now: number = Date.now()): Handoff | null {
  const current = held;
  clearHandoff();
  if (!current) return null;
  const age = now - current.at;
  // 시계가 뒤로 간 경우(age < 0)도 믿지 않고 다시 고르게 한다
  if (age > HANDOFF_TTL_MS || age < 0) return { kind: "expired" };
  return { kind: "files", files: current.files, method: current.method, account: current.account };
}

/** 지금 맡겨 둔 것이 있나(시험용 — 꺼내지 않는다) */
export function hasHandoff(): boolean {
  return held !== null;
}
