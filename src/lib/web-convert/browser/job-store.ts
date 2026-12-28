// 마지막 변환의 문제 사진·결과를 이 브라우저에 보관 — 창을 닫았거나 못 받은 채 나가도 24시간 안에
// '지난 변환 결과'로 한글 파일을 다시 만들 수 있게(설계서 §2-6·§5-7 #14, AI·크레딧 0).
// 한 번에 하나만 둔다. 새 시험지를 올리거나 로그아웃·다른 계정 로그인이면 지운다(idb.ts).

import { done, request, STORE, withDb } from "./idb.ts";
import type { FailKind, Settlement, StopCause } from "./run-conversion.ts";
import { isFromFuture, isStale } from "./stored-age.ts";
import type { AnswerEntry } from "../answers.ts";
import type { WebProblem } from "../types.ts";

export const JOB_TTL_MS = 24 * 60 * 60 * 1000;
export const HEARTBEAT_MS = 5_000;
/** Web Locks 가 없는 브라우저에서 '다른 탭이 변환 중'으로 보는 시간 */
const ACTIVE_WITHIN_MS = 90_000;

export interface JobItem {
  state: "waiting" | "ok" | "failed";
  kind?: FailKind;
  problem?: WebProblem;
  figureCount: number;
}

export interface StoredJob {
  /** 서버에 보낸 request_id 와 같음 */
  id: string;
  accountId: string | null;
  createdAt: number;
  heartbeatAt: number;
  /** 원본 파일 이름 */
  fileName: string;
  conversionId: string | null;
  /** 문서 순서(= idx) */
  items: JobItem[];
  /** 변환이 끝났는지(결과·정산 확정 또는 포기) */
  finished: boolean;
  stop: StopCause | null;
  settlement: Settlement | null;
  /**
   * answersKey: 보관된 파일에 들어 있는 정답의 열쇠(answers.ts answersKey). 보관은 첫 [받기]·[카카오톡] 때 한 번뿐이라 그 뒤에 정답을
   * 고치면 지금 정답과 달라진다. 정답 기능 전에 보관한 기록에는 없다(= 정답 없는 파일).
   */
  /**
   * sent: 이 줄의 받기 주소를 밖으로 내보냈다(카카오톡 보내기 시도·복사) — 링크 켜기를 확인하지 못했어도 그 파일은 더 바꾸지 않고,
   * 다시 열었을 때 꺼져 있으면 켠다. 한 번 적히면 같은 줄에서는 지워지지 않는다(mergeJob).
   */
  fileBox: { id: string; expiresAt: string; answersKey?: string; sent?: boolean } | null;
  /**
   * 파일함에 올리다 끝을 확인하지 못한 줄 — 다음에 이 줄부터 마저 끝낸다(두 번 보관 막기).
   * 없음(undefined) = 이 쓰기는 파일함 줄을 건드리지 않았다(정답 저장·지난 결과 열기 등) → 다른 탭이 남긴 줄을 그대로 둔다(mergeJob).
   * null = 보관 쪽이 일부러 비웠다(보관이 끝났거나 서버가 죽은 줄이라 해서 버렸다).
   */
  boxPending?: string | null;
  /**
   * 그 줄에 올라가 있는 파일이 가진 정답의 열쇠(answers.ts answersKey) — 줄을 만든 때의 정답이다.
   * 나중에 그 줄을 마저 끝내면 보관된 파일은 그때의 정답이라, 지금 정답과 비교해 낡았는지 안다. 없으면(옛 기록) '정답 없음'으로 본다.
   */
  boxPendingKey?: string | null;
  /**
   * 결과 화면에서 넣은 정답(§4, 문서 순서). 새로고침·'지난 변환 결과'에서 되살린다. 옛 기록에는 없다(→ 모두 비어 있음).
   * 이 기록과 함께 저장되므로 로그아웃·다른 계정·24시간·새 시험지에서 같이 지워진다.
   */
  answers?: Array<AnswerEntry | null>;
}

export interface JobImages {
  /** 문제를 자른 PNG */
  image: Uint8Array;
  figures: Uint8Array[];
  /** 서버에 보낸 바이트가 image 와 다를 때만(크기를 줄여 JPEG) */
  upload: Uint8Array | null;
  /** 그림을 가리지 않은 문제 사진(그림이 있을 때만) — 결과 화면의 '원본' */
  original: Uint8Array | null;
}

interface JobBlob {
  key: string;
  data: ArrayBuffer;
}

const key = (jobId: string, idx: number, name: string) => `${jobId}:${idx}:${name}`;
const copy = (bytes: Uint8Array) => bytes.slice().buffer as ArrayBuffer;

export async function saveJob(job: StoredJob, images: readonly JobImages[]): Promise<void> {
  await withDb(async (db) => {
    const tx = db.transaction([STORE.jobs, STORE.jobBlobs], "readwrite");
    tx.objectStore(STORE.jobs).clear();
    const blobs = tx.objectStore(STORE.jobBlobs);
    blobs.clear();
    images.forEach((item, idx) => {
      blobs.put({ key: key(job.id, idx, "image"), data: copy(item.image) } satisfies JobBlob);
      item.figures.forEach((figure, i) => blobs.put({ key: key(job.id, idx, `figure${i}`), data: copy(figure) } satisfies JobBlob));
      if (item.upload) blobs.put({ key: key(job.id, idx, "upload"), data: copy(item.upload) } satisfies JobBlob);
      if (item.original) blobs.put({ key: key(job.id, idx, "original"), data: copy(item.original) } satisfies JobBlob);
    });
    tx.objectStore(STORE.jobs).put(job);
    await done(tx);
  }, undefined);
}

/**
 * 이 작업의 기록과 문제 사진만 지운다(다른 작업은 건드리지 않는다) — 저장하는 도중 로그아웃이 지나가 되살아난 기록을 지울 때.
 * 사진 열쇠는 saveJob 이 쓴 이름 그대로(image·figureN·upload·original). 지웠으면 true.
 */
export async function removeJob(jobId: string, images: readonly JobImages[]): Promise<boolean> {
  return withDb(async (db) => {
    const tx = db.transaction([STORE.jobs, STORE.jobBlobs], "readwrite");
    tx.objectStore(STORE.jobs).delete(jobId);
    const blobs = tx.objectStore(STORE.jobBlobs);
    images.forEach((item, idx) => {
      blobs.delete(key(jobId, idx, "image"));
      item.figures.forEach((_, i) => blobs.delete(key(jobId, idx, `figure${i}`)));
      blobs.delete(key(jobId, idx, "upload"));
      blobs.delete(key(jobId, idx, "original"));
    });
    await done(tx);
    return true;
  }, false);
}

export async function readJob(id: string): Promise<StoredJob | null> {
  return withDb<StoredJob | null>(
    async (db) =>
      (await request(db.transaction(STORE.jobs, "readonly").objectStore(STORE.jobs).get(id) as IDBRequest<StoredJob | undefined>)) ?? null,
    null,
  );
}

/**
 * 같은 기록을 여러 탭이 쓴다 — 다른 탭이 남긴 파일함 상태를 내 쓰기가 지우지 않게 합친다.
 * ① 다른 탭이 이미 보관했으면 그 보관이 앞선다(남은 줄은 없다).
 * ② 내 쓰기가 파일함 줄을 건드리지 않았으면(boxPending 없음) 저장돼 있던 줄을 그대로 둔다 — 정답 저장(pagehide)·지난 결과 열기가
 *    다른 탭의 '올리다 끊긴 줄'을 지우면 그 줄을 모르는 탭이 같은 결과를 또 올린다.
 * ③ 내 쓰기가 줄을 적었으면(null 포함) 그대로 따른다 — 서버가 죽은 줄이라 해서 버린 경우(N13)에 비울 수 있어야 한다.
 */
export function mergeJob(prev: StoredJob, next: StoredJob): StoredJob {
  const merged = mergeBox(prev, next);
  // '주소를 내보냄'은 어느 쪽 저장에 있었든 같은 줄이면 남는다 — 내보낸 것은 되돌릴 수 없다
  const box = merged.fileBox;
  const sent = !!box && [prev.fileBox, next.fileBox].some((b) => b?.sent && b.id === box.id);
  return sent ? { ...merged, fileBox: { ...box, sent: true } } : merged;
}

function mergeBox(prev: StoredJob, next: StoredJob): StoredJob {
  // 파일함 쓰기가 아닌 저장(boxPending 없음 — 정답 저장·지난 결과 열기)은 적혀 있는 보관 기록을 바꾸지 않는다.
  // 다른 탭의 옛 정답 저장이, 갈아 끼운 파일의 정답 열쇠(fileBox.answersKey)를 되돌리지 못하게
  if (next.boxPending === undefined) {
    return { ...next, fileBox: prev.fileBox ?? next.fileBox, boxPending: prev.boxPending ?? null, boxPendingKey: prev.boxPendingKey ?? null };
  }
  if (!next.fileBox && prev.fileBox) return { ...next, fileBox: prev.fileBox, boxPending: null, boxPendingKey: null };
  return next;
}

/** 지운 작업(새 업로드·로그아웃)은 되살리지 않는다. */
export async function updateJob(job: StoredJob): Promise<void> {
  await withDb(async (db) => {
    const tx = db.transaction(STORE.jobs, "readwrite");
    const store = tx.objectStore(STORE.jobs);
    const prev = await request(store.get(job.id) as IDBRequest<StoredJob | undefined>);
    if (prev) store.put(mergeJob(prev, job));
    await done(tx);
  }, undefined);
}

/** 변환 기록을 모두 지운다. 지웠으면 true, 저장소 오류로 못 지웠으면 false. */
export async function deleteJobs(): Promise<boolean> {
  return withDb(async (db) => {
    const tx = db.transaction([STORE.jobs, STORE.jobBlobs], "readwrite");
    tx.objectStore(STORE.jobs).clear();
    tx.objectStore(STORE.jobBlobs).clear();
    await done(tx);
    return true;
  }, false);
}

/**
 * 가장 최근 작업이 **이 작업일 때만** 변환 기록을 지운다 — 낡은 '지난 변환 결과' 카드의 [지우기](와 사진이 없어 못 여는 경우)가 그 사이
 * 다른 탭이 만든 새 작업을 지우지 않게. 읽기와 지우기를 한 트랜잭션에서 해 그 사이에 끼어들 수 없다. 못 읽었으면 지우지 않는다. 지웠으면 true.
 */
export async function deleteJobsIfLatest(jobId: string): Promise<boolean> {
  return withDb(async (db) => {
    const tx = db.transaction([STORE.jobs, STORE.jobBlobs], "readwrite");
    const jobs = await request(tx.objectStore(STORE.jobs).getAll() as IDBRequest<StoredJob[]>);
    if (jobs.sort((a, b) => b.createdAt - a.createdAt)[0]?.id !== jobId) return false;
    tx.objectStore(STORE.jobs).clear();
    tx.objectStore(STORE.jobBlobs).clear();
    await done(tx);
    return true;
  }, false);
}

/**
 * 보관 중인 모든 변환 기록의 주인 — 공용 PC 의 남의 흔적을 찾는 데 쓴다.
 * 저장소를 읽지 못하면 null — '보관분 없음'과 다르다(N7).
 */
export async function listJobOwners(): Promise<Array<string | null | undefined> | null> {
  return withDb<Array<string | null | undefined> | null>(async (db) => {
    const all = await request(db.transaction(STORE.jobs, "readonly").objectStore(STORE.jobs).getAll() as IDBRequest<StoredJob[]>);
    return all.map((job) => job?.accountId);
  }, null);
}

/** 24시간 안의 마지막 작업. 지난 것·시각이 미래인 것(시계가 뒤로 감)은 지운다. */
export async function loadLatestJob(now: number = Date.now()): Promise<StoredJob | null> {
  const jobs = await withDb<StoredJob[]>(
    async (db) => request(db.transaction(STORE.jobs, "readonly").objectStore(STORE.jobs).getAll() as IDBRequest<StoredJob[]>),
    [],
  );
  const latest = jobs.sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
  if (latest && isStale(latest.createdAt, JOB_TTL_MS, now)) {
    await deleteJobs();
    return null;
  }
  return latest;
}

/** 읽기만 한 결과 — '기록 없음'(ok: true, job: null)과 '저장소를 못 읽음'(ok: false)을 구분한다 */
export type LatestJobRead = { ok: true; job: StoredJob | null } | { ok: false };

/** peekLatestJob 이 답을 기다리는 시간 — 보관함이 오류 없이 응답만 안 하는 브라우저에서 누른 버튼이 영영 멎지 않게 */
export const PEEK_TIMEOUT_MS = 3_000;

/**
 * 가장 최근 작업을 **읽기만** 한다(지우지 않는다) — 새 시험지 저장이 무엇을 지우게 되는지 저장 직전에 확인할 때.
 * 보관 기한(24시간)이 지났거나 시각이 미래인 기록은 없는 것으로 본다(loadLatestJob 이 지우는 것과 같은 기준).
 * timeoutMs 안에 답이 없으면 '못 읽음'이다 — 저장 직전·변환 시작·카드 누름의 확인이 모두 이것으로 읽는다.
 */
export async function peekLatestJob(now: number = Date.now(), timeoutMs: number = PEEK_TIMEOUT_MS): Promise<LatestJobRead> {
  const read = withDb<LatestJobRead>(
    async (db) => {
      const jobs = await request(db.transaction(STORE.jobs, "readonly").objectStore(STORE.jobs).getAll() as IDBRequest<StoredJob[]>);
      const latest = jobs.sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
      return { ok: true, job: latest && !isStale(latest.createdAt, JOB_TTL_MS, now) ? latest : null };
    },
    { ok: false },
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<LatestJobRead>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false }), timeoutMs);
  });
  return Promise.race([read, timeout]).finally(() => clearTimeout(timer));
}

/** 작업의 사진들. 하나라도 없으면 null. */
export async function loadJobImages(job: StoredJob): Promise<JobImages[] | null> {
  return withDb<JobImages[] | null>(async (db) => {
    const store = db.transaction(STORE.jobBlobs, "readonly").objectStore(STORE.jobBlobs);
    const names = job.items.flatMap((item, idx) => [
      key(job.id, idx, "image"),
      key(job.id, idx, "upload"),
      key(job.id, idx, "original"),
      ...Array.from({ length: item.figureCount }, (_, i) => key(job.id, idx, `figure${i}`)),
    ]);
    const records = await Promise.all(names.map((k) => request(store.get(k) as IDBRequest<JobBlob | undefined>)));
    const found = new Map(names.map((k, i) => [k, records[i] ? new Uint8Array(records[i]!.data) : null]));
    const out: JobImages[] = [];
    for (const [idx, item] of job.items.entries()) {
      const image = found.get(key(job.id, idx, "image"));
      const figures = Array.from({ length: item.figureCount }, (_, i) => found.get(key(job.id, idx, `figure${i}`)));
      if (!image || figures.some((f) => !f)) return null;
      out.push({
        image,
        figures: figures as Uint8Array[],
        upload: found.get(key(job.id, idx, "upload")) ?? null,
        original: found.get(key(job.id, idx, "original")) ?? null,
      });
    }
    return out;
  }, null);
}

// ------------------------------------------------------------ 다른 탭이 변환 중인지

const lockName = (jobId: string) => `wc-job:${jobId}`;

/** 변환하는 동안 이 탭이 잠금을 쥔다(탭이 닫히면 저절로 풀림). 돌려주는 함수로 놓는다. */
export function holdJobLock(jobId: string): () => void {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  if (typeof navigator !== "undefined" && navigator.locks) {
    void navigator.locks.request(lockName(jobId), () => held).catch(() => {});
  }
  return () => release();
}

/**
 * 화면만 닫을 수 있는 변환의 '변환 중' 잠금(T3). 흐름(conversion-flow.ts)은 dispose 때 잠금을 놓지만 시작한 변환과 크레딧 차감은
 * 계속된다 — 그 사이 새 시험지가 작업 기록을 비우면 돈 낸 결과가 사라진다. keepUntil 을 부른 뒤에는 흐름이 놓으려 해도
 * 그 변환이 끝날 때(성공이든 오류든)까지 쥔다. 부르지 않으면 holdJobLock 과 같다(평소 끝남·forget).
 */
export function keepableJobLock(hold: (jobId: string) => () => void = holdJobLock) {
  let until: Promise<unknown> | null = null;
  return {
    lock(jobId: string): () => void {
      const release = hold(jobId);
      return () => {
        if (until) void until.then(release, release);
        else release();
      };
    },
    /** dispose() 바로 전에 flow.idle() 을 넘긴다. forget() 할 때는 부르지 않는다 */
    keepUntil(done: Promise<unknown>): void {
      until = done;
    },
  };
}

/** 여러 탭이 같은 일(파일함 보관)을 동시에 하지 않게 차례로 돌린다. Web Locks 가 없으면 그냥 돌린다. */
export async function runExclusive<T>(name: string, fn: () => Promise<T>): Promise<T> {
  if (typeof navigator === "undefined" || !navigator.locks) return fn();
  return (await navigator.locks.request(name, fn)) as T;
}

export async function isJobRunningElsewhere(job: StoredJob, now: number = Date.now()): Promise<boolean> {
  // 잠금을 볼 수 있으면 기록의 '끝남'과 상관없이 잠금이 정한다. 변환 중인 탭이 뒤로 숨는 순간 정답 저장(conversion-flow saveAnswers)이
  // 다음 심장 박동까지 finished: true 를 적고, 모든 문제가 끝나 정산 답을 기다리는 동안에도 그렇게 적힌다 — 둘 다 잠금은 쥔 채다.
  // 잠금은 변환이 끝나면(정상·그만두기·멈춤) 풀리고, 탭이 닫히면 저절로 풀린다.
  if (typeof navigator !== "undefined" && navigator.locks?.query) {
    try {
      const state = await navigator.locks.query();
      return (state.held ?? []).some((lock) => lock.name === lockName(job.id));
    } catch {
      // 아래 기록 기준으로
    }
  }
  // 잠금을 볼 수 없는 브라우저: 끝났다고 적혔고 남은 문제가 없으면 끝난 것, 아니면 살아 있는 표시(heartbeatAt)가 최근인가
  if (job.finished && !job.items.some((item) => item.state === "waiting")) return false;
  // 하트비트가 지금보다 5분 넘게 미래면(시계가 뒤로 감) '변환 중'으로 영영 붙잡히지 않게 아니다로 본다
  return !isFromFuture(job.heartbeatAt, now) && now - job.heartbeatAt < ACTIVE_WITHIN_MS;
}
