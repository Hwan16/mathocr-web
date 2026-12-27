// 웹 변환이 이 브라우저에 보관하는 것(IndexedDB `mathocr-web-convert`)의 바탕과 '한 번에 지우기'.
//   sessions·blobs   올린 시험지(session-store.ts)
//   jobs·jobBlobs    마지막 변환의 문제 사진·결과(job-store.ts)
// 저장이 안 되는 환경(시크릿 모드·저장 공간 부족)에서도 화면은 그대로 동작해야 하므로 실패를 삼킨다.
//
// 이 파일은 로그아웃 화면(대시보드·내 파일함)에서도 가져오므로 다른 모듈을 끌어오지 않는다.

const DB_NAME = "mathocr-web-convert";
const DB_VERSION = 2;

export const STORE = {
  sessions: "sessions",
  blobs: "blobs",
  jobs: "jobs",
  jobBlobs: "jobBlobs",
} as const;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("indexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE.sessions)) db.createObjectStore(STORE.sessions, { keyPath: "id" });
      if (!db.objectStoreNames.contains(STORE.blobs)) {
        db.createObjectStore(STORE.blobs, { keyPath: "key" }).createIndex("sessionId", "sessionId");
      }
      if (!db.objectStoreNames.contains(STORE.jobs)) db.createObjectStore(STORE.jobs, { keyPath: "id" });
      if (!db.objectStoreNames.contains(STORE.jobBlobs)) db.createObjectStore(STORE.jobBlobs, { keyPath: "key" });
    };
    req.onsuccess = () => {
      const db = req.result;
      // 다른 탭이 새 버전으로 올리려 할 때 길을 막지 않는다
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error("indexedDB open failed"));
    req.onblocked = () => reject(new Error("indexedDB blocked"));
  });
}

export function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
  });
}

export function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("request failed"));
  });
}

export async function withDb<T>(fn: (db: IDBDatabase) => Promise<T>, fallback: T): Promise<T> {
  let db: IDBDatabase | null = null;
  try {
    db = await open();
    return await fn(db);
  } catch (err) {
    console.warn("[web-convert] 브라우저 보관 실패", err);
    return fallback;
  } finally {
    db?.close();
  }
}

/**
 * 보관한 시험지·결과를 모두 지운다 — 로그아웃·다른 계정으로 로그인(공용 PC 대비).
 * 지웠으면(또는 보관 공간이 아예 없으면) true. 실패·시간 초과면 false.
 */
export async function clearWebConvertData(timeoutMs = 1500): Promise<boolean> {
  // 저장소에 손대는 것 자체가 예외인 브라우저(쿠키 차단 등)가 있다 — 던지지 않고 '못 지웠다'로 돌려 다음에 다시 본다
  try {
    if (typeof indexedDB === "undefined") return true;
  } catch {
    return false;
  }
  const wipe = withDb(async (db) => {
    const names = Object.values(STORE);
    const tx = db.transaction(names, "readwrite");
    for (const name of names) tx.objectStore(name).clear();
    await done(tx);
    return true;
  }, false);
  // 저장소가 응답하지 않아도 로그아웃은 막지 않는다
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  return Promise.race([wipe, timeout]).finally(() => clearTimeout(timer));
}
