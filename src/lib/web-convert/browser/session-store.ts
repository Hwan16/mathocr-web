// 올린 파일을 이 브라우저(IndexedDB)에 보관 — 인증 메일을 보러 다녀오거나 탭이 꺼져도 이어서 하게(설계서 §4-2).
// 회사가 수집하는 것이 아니라 회원 기기 안 보관이다. 회원이 올린 것은 7일, 로그인 전에 올린 것(주인 없음)은
// 1시간이 지나거나(다음에 변환 화면을 열 때 지운다), [지우기]를 누르거나, 새 시험지를 올리면 지운다(그때 지난
// 변환 결과도 함께). 로그아웃·다른 계정 로그인 때도 지운다(idb.ts clearWebConvertData).
//
// `sessions`(세션 한 줄) · `blobs`(파일 바이트, 세션 번호로 찾음).
// 파일은 Blob 대신 ArrayBuffer 로 넣는다 — 일부 iOS 사파리에서 Blob 저장이 불안정하다.

import type { PendingSignup } from "../signup-intent.ts";
import { done, request, STORE, withDb } from "./idb.ts";
import { isStale } from "./stored-age.ts";
import { clearUploadedHere, wasUploadedHere } from "./tab-marker.ts";

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** 로그인 전에 올린 시험지(주인 없음)는 공용 PC 의 다음 사람에게 보일 수 있어 짧게만 둔다 */
export const ANON_SESSION_TTL_MS = 60 * 60 * 1000;

export interface StoredFileMeta {
  key: string;
  name: string;
  type: string;
  size: number;
}

export interface StoredSession {
  id: string;
  createdAt: number;
  updatedAt: number;
  kind: "pdf" | "photos";
  name: string;
  pageCount: number;
  files: StoredFileMeta[];
  /** 올리거나 이어 한 계정. 로그인 전에 올렸으면 없음 */
  accountId?: string | null;
  /**
   * 가입·로그인하러 다녀오는 중 — 로그인된 채 돌아오면 묻지 않고 이어 간다. 무엇을 하려던 참이었는지('detect' AI 인식 · 'convert' 변환)도 적는다.
   * 옛 저장분은 불리언(true = AI 인식)이다(signup-intent.ts pendingIntentOf).
   */
  pendingSignup?: PendingSignup;
  /**
   * 가입·로그인하러 가기 전에 [이 쪽 찾기]로 찾으려던 쪽 — '올린 순서' 번호(page.orig). 돌아오면 앞 20쪽 대신 이 쪽만 찾는다(signup-intent.ts pendingPageIndex).
   * pendingSignup 이 없어지면 같이 지운다.
   */
  pendingPage?: number | null;
  /**
   * 어떻게 인증으로 들어갔는지('signup' 가입 제출 · 'login' 로그인으로 떠남/로그인이 풀려 다시 로그인) — 돌아왔을 때 안내 문구('가입이 끝났어요'/'로그인됐어요')를 가른다
   * (12-26 B11, signup-intent.ts pendingViaOf). 옛 보관본에는 없다 → 'signup'(예전 문구). pendingSignup 이 없어지면 같이 지운다.
   */
  pendingVia?: "signup" | "login" | null;
  /** 문제 찾기 결과(PageBoxes[]) — 화면 순서(pageOrder)대로 쪽마다 한 칸. 찾지 않은 쪽(pending)에는 직접 그린 박스만 있다 */
  detection?: unknown;
  /**
   * 화면에 놓은 쪽 순서 — pageOrder[i] = i번째 자리에 놓인 쪽의 '올린 순서' 번호(page-order.ts). 순서를 바꾸지 않았으면 없다.
   * 파일은 올린 그대로 두고 순서만 저장한다.
   */
  pageOrder?: number[];
  /** 지운 박스 수(계측) */
  deleted?: number;
  /**
   * 사용자가 '시험지 이름' 칸에 적은 이름(§2) — 받는 .hwpx 이름·내 파일함 이름·카톡 공유 제목이 된다. 고친 적 없으면 없다(올린 파일 이름을 따라간다).
   * 옛 보관본에는 이 칸이 없다 — 없으면 올린 파일 이름(name)으로 읽는다(exam-name.ts effectiveExamName).
   */
  examName?: string | null;
}

interface BlobRecord {
  key: string;
  sessionId: string;
  data: ArrayBuffer;
}

async function readFiles(files: readonly File[], sessionId: string): Promise<{ metas: StoredFileMeta[]; records: BlobRecord[] }> {
  const metas: StoredFileMeta[] = [];
  const records: BlobRecord[] = [];
  for (const file of files) {
    const key = `${sessionId}:${newId()}`;
    metas.push({ key, name: file.name, type: file.type, size: file.size });
    records.push({ key, sessionId, data: await file.arrayBuffer() });
  }
  return { metas, records };
}

/** 추측할 필요가 없는 식별자 — 세션 번호는 서버 upload_id 로도 쓴다(UUID). */
export function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * 새 시험지의 세션을 만든다. store=false 면 저장소를 열지도 쓰지도 않고 화면 메모리로만 쓴다(D-3: ownership.ts mayStoreUpload).
 * 메모리로만 쓰는 세션은 updateSession·appendSessionFiles 가 저장소에 되살리지 않는다(없는 세션은 쓰지 않는다).
 */
export async function createSession(
  input: Pick<StoredSession, "id" | "kind" | "name" | "pageCount" | "accountId">,
  files: readonly File[],
  options: { store: boolean },
): Promise<StoredSession> {
  if (options.store) return saveNewSession(input, files);
  const now = Date.now();
  return { ...input, createdAt: now, updatedAt: now, files: [] };
}

/**
 * 새 시험지를 올리면 앞의 것(지난 변환 결과 포함)은 지우고 이것만 남긴다.
 * 저장에 실패해도(용량 초과·저장소를 못 열음) 세션 정보는 돌려주지만, 파일 목록(files)은 실제로 쓴 뒤에만 채운다 —
 * 목록이 있는 세션은 [이어서 하기] 카드가 되는데, 저장소에 파일이 없으면 눌렀을 때 '빈 파일' 오류로 시험지를 잃는다.
 * 쓰기에 실패하면 files 가 빈 세션(메모리로만 둔 세션과 같다 — 이 탭에서는 그대로 계속)을 돌려준다.
 */
export async function saveNewSession(
  input: Pick<StoredSession, "id" | "kind" | "name" | "pageCount" | "accountId">,
  files: readonly File[],
): Promise<StoredSession> {
  const now = Date.now();
  const session: StoredSession = { ...input, createdAt: now, updatedAt: now, files: [] };
  try {
    const { metas, records } = await readFiles(files, input.id);
    const stored: StoredSession = { ...session, files: metas };
    const written = await withDb(async (db) => {
      const tx = db.transaction([STORE.sessions, STORE.blobs, STORE.jobs, STORE.jobBlobs], "readwrite");
      tx.objectStore(STORE.sessions).clear();
      tx.objectStore(STORE.blobs).clear();
      tx.objectStore(STORE.jobs).clear();
      tx.objectStore(STORE.jobBlobs).clear();
      for (const r of records) tx.objectStore(STORE.blobs).put(r);
      tx.objectStore(STORE.sessions).put(stored);
      await done(tx);
      return true;
    }, false);
    if (written) return stored;
  } catch (err) {
    console.warn("[web-convert] 올린 파일 읽기 실패 — 보관하지 않고 진행", err);
  }
  return session;
}

/**
 * 사진을 더 올렸을 때 — 같은 세션에 파일을 붙인다.
 * 그 사이 시험지가 지워졌으면(다른 탭의 로그아웃·[지우기]) 쓰지 않는다 — 지운 것을 되살리면 앞사람 사진이 남는다.
 */
export async function appendSessionFiles(session: StoredSession, files: readonly File[], pageCount: number, name: string): Promise<StoredSession> {
  try {
    const { metas, records } = await readFiles(files, session.id);
    let next: StoredSession = { ...session, files: [...session.files, ...metas], pageCount, name, updatedAt: Date.now() };
    const written = await withDb(async (db) => {
      const tx = db.transaction([STORE.sessions, STORE.blobs], "readwrite");
      const sessions = tx.objectStore(STORE.sessions);
      const existing = await request(sessions.get(session.id) as IDBRequest<StoredSession | undefined>);
      if (!existing) {
        await done(tx);
        return false;
      }
      // 파일 목록은 '저장된 기록'을 기준으로 붙인다(12-26 B9) — 화면 메모리의 기록이 빈 목록일 수 있다: 변환을 마쳐 올린 파일을 지웠다고 맞춰 뒀는데
      // 저장소 지우기가 실패해 기록이 남은 경우. 메모리 목록을 기준으로 쓰면 저장된 앞 사진의 열쇠를 덮어써 그 바이트가 고아로 남는다.
      if (Array.isArray(existing.files)) next = { ...next, files: [...existing.files, ...metas] };
      for (const r of records) tx.objectStore(STORE.blobs).put(r);
      sessions.put(next);
      await done(tx);
      return true;
    }, false);
    return written ? next : { ...session, pageCount, name };
  } catch (err) {
    console.warn("[web-convert] 더 올린 파일 보관 실패", err);
    return { ...session, pageCount, name };
  }
}

export async function updateSession(session: StoredSession): Promise<void> {
  // 파일 목록이 빈 세션(메모리로만 둔 세션, 변환을 마쳐 올린 파일을 지운 세션)은 저장소에 쓰지 않는다 — 저장된 기록을 빈 목록으로
  // 덮어쓰면 deleteSession 이 지울 파일 열쇠를 잃어 올린 파일이 저장소에 남는다(§3). 저장된 세션의 파일은 늘기만 한다(appendSessionFiles).
  if (session.files.length === 0) return;
  await withDb(async (db) => {
    const tx = db.transaction(STORE.sessions, "readwrite");
    const store = tx.objectStore(STORE.sessions);
    // 지운 세션을 되살리지 않는다
    const existing = await request(store.get(session.id));
    if (existing) store.put({ ...session, updatedAt: Date.now() });
    await done(tx);
  }, undefined);
}

/** 보관 중인 가장 최근 세션(만료분은 지우고). 없으면 null. */
export async function loadLatestSession(now: number = Date.now()): Promise<StoredSession | null> {
  await purgeExpiredSessions(now);
  return withDb<StoredSession | null>(async (db) => {
    const all = await request(db.transaction(STORE.sessions, "readonly").objectStore(STORE.sessions).getAll() as IDBRequest<StoredSession[]>);
    const sorted = all.filter((s) => s?.files?.length > 0).sort((a, b) => b.updatedAt - a.updatedAt);
    return sorted[0] ?? null;
  }, null);
}

/** 세션의 파일들을 올린 순서대로. 하나라도 없으면 null. */
export async function loadSessionFiles(session: StoredSession): Promise<File[] | null> {
  return withDb<File[] | null>(async (db) => {
    const store = db.transaction(STORE.blobs, "readonly").objectStore(STORE.blobs);
    const records = await Promise.all(session.files.map((f) => request(store.get(f.key) as IDBRequest<BlobRecord | undefined>)));
    if (records.some((r) => !r)) return null;
    return records.map((r, i) => new File([r!.data], session.files[i].name, { type: session.files[i].type }));
  }, null);
}

/**
 * 올려 둔 시험지만 지운다(지난 변환 결과는 job-store 가 따로).
 * 이 탭의 '같은 탭에서 올림' 표시도 함께 지운다 — 지운 시험지의 표시가 남아 다음 사람의 자동 이어 가기에 쓰이지 않게(N5).
 * 지웠으면 true, 저장소 오류로 못 지웠으면 false(대부분의 부르는 쪽은 신경 쓰지 않는다 — 공용 PC 정리(shared-pc.ts)는 본다).
 */
export async function deleteAllSessions(): Promise<boolean> {
  clearUploadedHere();
  return withDb(async (db) => {
    const tx = db.transaction([STORE.sessions, STORE.blobs], "readwrite");
    tx.objectStore(STORE.sessions).clear();
    tx.objectStore(STORE.blobs).clear();
    await done(tx);
    return true;
  }, false);
}

/**
 * 이 시험지 하나만 지운다(기록·올린 파일) — 변환이 끝나 결과 화면에 왔을 때(§3). 다른 시험지는 건드리지 않는다
 * (다른 탭이 그 사이 새 시험지를 올렸다면 그것을 지우면 안 된다 — deleteAllSessions 와 다르다).
 * 이 탭의 '같은 탭에서 올림' 표시도 이 시험지의 것이면 함께 지운다. 지웠으면 true, 저장소 오류로 못 지웠으면 false.
 */
export async function deleteSession(sessionId: string): Promise<boolean> {
  if (wasUploadedHere(sessionId)) clearUploadedHere();
  return withDb(async (db) => {
    const tx = db.transaction([STORE.sessions, STORE.blobs], "readwrite");
    const sessions = tx.objectStore(STORE.sessions);
    const record = await request(sessions.get(sessionId) as IDBRequest<StoredSession | undefined>);
    sessions.delete(sessionId);
    for (const f of record?.files ?? []) tx.objectStore(STORE.blobs).delete(f.key);
    await done(tx);
    return true;
  }, false);
}

/** 만료 — 오래됐거나, 지금보다 5분 넘게 미래(시계가 뒤로 갔거나 이상한 기록: stored-age.ts) */
export function isExpired(session: Pick<StoredSession, "createdAt" | "accountId">, now: number = Date.now()): boolean {
  const ttl = session.accountId ? SESSION_TTL_MS : ANON_SESSION_TTL_MS;
  return isStale(session.createdAt, ttl, now);
}

/**
 * 보관 중인 모든 시험지의 주인(파일이 비어 있는 줄도 포함) — 공용 PC 의 남의 흔적을 찾는 데 쓴다.
 * 저장소를 읽지 못하면 null — '보관분 없음'과 다르다(남의 흔적을 못 본 것이지 없는 것이 아니다, N7).
 */
export async function listSessionOwners(): Promise<Array<string | null | undefined> | null> {
  return withDb<Array<string | null | undefined> | null>(async (db) => {
    const all = await request(db.transaction(STORE.sessions, "readonly").objectStore(STORE.sessions).getAll() as IDBRequest<StoredSession[]>);
    return all.map((s) => s?.accountId);
  }, null);
}

export async function purgeExpiredSessions(now: number = Date.now()): Promise<void> {
  await withDb(async (db) => {
    const all = await request(db.transaction(STORE.sessions, "readonly").objectStore(STORE.sessions).getAll() as IDBRequest<StoredSession[]>);
    const expired = all.filter((s) => isExpired(s, now));
    if (expired.length === 0) return;
    const tx = db.transaction([STORE.sessions, STORE.blobs], "readwrite");
    for (const s of expired) {
      tx.objectStore(STORE.sessions).delete(s.id);
      for (const f of s.files ?? []) tx.objectStore(STORE.blobs).delete(f.key);
    }
    await done(tx);
  }, undefined);
}
