// [변환]을 누른 뒤의 흐름(설계서 §2-2): 문제 사진 만들기 → start(선차감) → 문제별 변환 → 정산 →
// 이 브라우저에서 한글 파일 조립 → 내 파일함에 첫 보관.
// DOM 없음 — 자르기·서버·저장·창 닫기 감시를 밖에서 받는다(Node 시험 conversion-flow.test.ts).
// 화면은 subscribe/getState 로 지켜본다.

import type { Preview } from "../../file-box-types.ts";
import { answerFields, answersKey, normalizeStored, STORED_TEXT_MAX, type AnswerEntry, type AnswerList } from "../answers.ts";
import { problemPreview, firstImageRef } from "../preview.ts";
import type { BlockCode } from "../copy.ts";
import type { WebProblem } from "../types.ts";
import { assembleHwpx, hwpxFileName, toDocument, type AssembleItem } from "./assemble.ts";
import { bytesToBase64 } from "./fingerprint.ts";
import type { BoxResult, BoxSaveInput } from "./file-box-client.ts";
import type { ProblemBody, StartBody } from "./convert-api.ts";
import { HEARTBEAT_MS, type JobImages, type StoredJob } from "./job-store.ts";
import type { PreparedProblem } from "./prepare-problems.ts";
import {
  MAX_ATTEMPTS,
  parseSettlement,
  runConversion,
  type ApiReply,
  type FailKind,
  type FinishReason,
  type Runner,
  type Settlement,
  type StopCause,
} from "./run-conversion.ts";

export type FlowStep = "preparing" | "starting" | "converting" | "done" | "stopped";

export interface FlowItem {
  /** 서버 문제 번호(0부터) — 문서 순서 */
  idx: number;
  state: "waiting" | "running" | "retrying" | "ok" | "failed";
  kind?: FailKind;
  problem?: WebProblem;
}

/** 시작하지 못한 이유(크레딧은 빠지지 않았다) */
export type StartError =
  | { kind: "auth" }
  | { kind: "block"; code: BlockCode; serverCode: string }
  | { kind: "insufficient"; credits: number | null; required: number | null }
  | { kind: "free_limit"; remaining: number }
  /** 같은 요청을 다시 보내면 되는 것(네트워크·서버 오류·분당 제한) */
  | { kind: "retry" }
  /** 문제 사진을 만들지 못함 */
  | { kind: "prepare" };

/**
 * choosing: '보관하기/안 함' 답을 서버에 보내는 중(올리는 중이 아니다 — 카카오톡 버튼이 잠깐 켜지지 않게 saving 과 따로 둔다).
 * rejected: 서버가 이 결과는 이 계정의 것이 아니라며 보관을 거절했다(끝난 실패 — 다시 시도하지 않는다. 파일 받기는 그대로 된다).
 */
export type BoxStatus = "idle" | "saving" | "saved" | "disabled" | "ask" | "failed" | "choosing" | "rejected";

export interface FlowState {
  step: FlowStep;
  fileName: string;
  prepared: { done: number; total: number };
  /** 문제 사진(자른 PNG)과 그림 — 결과 화면의 원본 */
  images: readonly JobImages[];
  items: readonly FlowItem[];
  /** 그만두기·차단기 뒤 진행 중 문제를 기다리는 중 */
  stopping: boolean;
  settlingRunning: number | null;
  stop: StopCause | null;
  settlement: Settlement | null;
  error: StartError | null;
  /** 한글 파일. none = 성공한 문제가 없음 */
  file: { status: "none" | "ready" | "failed"; name: string; bytes: Uint8Array | null };
  /**
   * 결과 화면에서 넣은 정답(§4) — 문서 순서(items 와 같은 길이). null = 건드리지 않음.
   * 한글 파일은 [받기]·[카카오톡]을 누르는 때(ensureFile) 이 목록으로 다시 만든다.
   */
  answers: AnswerList;
  box: { status: BoxStatus; id: string | null; expiresAt: string | null };
  /**
   * 내 파일함에 보관된 파일에 들어 있는 정답의 열쇠(answers.ts answersKey). 보관은 처음 [받기]·[카카오톡]을 누를 때 한 번뿐이라
   * 그 뒤에 정답을 고치면 이 열쇠가 지금 정답과 달라진다 — 화면이 '보관본은 고치기 전 모습'이라고 알린다. 보관 전이면 null
   */
  boxAnswersKey: string | null;
  paid: boolean | null;
  freeRemaining: number | null;
  remainingCredits: number | null;
  /** '지난 변환 결과'에서 연 것 */
  fromPast: boolean;
  /** 변환은 됐지만 한글 파일에 못 넣어 문제 사진으로 대신한 문서 번호(평소 빈 배열) */
  replaced: readonly number[];
}

export interface FlowDeps {
  prepare(onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<PreparedProblem[]>;
  api: {
    start(body: StartBody): Promise<ApiReply>;
    problem(conversionId: string, body: ProblemBody, signal: AbortSignal): Promise<ApiReply>;
    finish(conversionId: string, reason: FinishReason): Promise<ApiReply>;
  };
  store: {
    save(job: StoredJob, images: readonly JobImages[]): Promise<void>;
    update(job: StoredJob): Promise<void>;
    read(jobId: string): Promise<StoredJob | null>;
    /** 쓴 작업(기록·문제 사진)을 지운다 — 저장하는 도중 로그아웃이 지나갔을 때(D-4) */
    remove(jobId: string, images: readonly JobImages[]): Promise<unknown>;
  };
  fileBox: {
    save(input: BoxSaveInput): Promise<BoxResult>;
    choose(enabled: boolean): Promise<boolean>;
  };
  /** 올려 둔 시험지(session-store) — 결과 화면에 오면 그 시험지의 브라우저 보관본(올린 파일·박스)을 지운다(§3) */
  session: {
    discard(sessionId: string): Promise<unknown>;
  };
  /** 같은 이름의 일은 여러 탭이 동시에 하지 않게 */
  exclusive<T>(name: string, fn: () => Promise<T>): Promise<T>;
  /** 파일함 미리보기 그림(base64 PNG) */
  thumbnail(bytes: Uint8Array): Promise<string | null>;
  /** 창 닫기 감시. conversionId 가 있으면 닫힐 때 정산 알림도. 돌려주는 함수로 해제 */
  guard(conversionId: string | null): () => void;
  /** 이 탭이 변환 중임을 알리는 잠금 */
  lock(jobId: string): () => void;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  now(): number;
  newId(): string;
  track(name: "web_convert_start" | "web_convert_done", params: Record<string, string | number | boolean>): void;
}

export interface Flow {
  getState(): FlowState;
  subscribe(listener: () => void): () => void;
  /** 그만두기 — 진행 중인 문제는 끝까지 받고 성공분만 차감 */
  cancel(): void;
  /** 시작 실패 뒤 다시(같은 요청 번호·같은 사진 → 두 번 차감 없음) */
  retryStart(): void;
  /** '파일함에도 보관할까요?'의 답 */
  chooseBox(enabled: boolean): Promise<void>;
  retryBox(): Promise<void>;
  /**
   * 첫 [한글 파일 받기]·[카카오톡 보내기]를 누를 때 부른다(12-26 사용자 결정 ⓐ) — 변환이 끝났다고 저절로 보관하지 않고, 이때 한 번 보관한다.
   * 이미 보관했거나(saved)·저장 중이거나·꺼져 있거나(disabled)·답을 기다리는 중(ask)이면 아무것도 하지 않는다. 처음이거나(idle) 실패했으면(failed) 보관을 시도한다.
   * 보관한 파일은 부른 순간의 정답이 들어 있는 파일이다. 보관 뒤 정답을 고쳐도 다시 올리지 않는다.
   */
  ensureBox(): Promise<void>;
  /**
   * 지금 정답이 들어간 한글 파일 — 정답이 바뀌어 파일이 낡았으면 그 자리에서(동기) 다시 만든다. 받기 버튼의 클릭 안에서 불러
   * 파일 저장을 클릭과 같은 순간에 시작할 수 있게 한다(iOS 사파리는 클릭이 끝난 뒤의 저장을 막는다).
   */
  ensureFile(): FlowState["file"];
  /** 한 문제의 정답을 바꾼다(null = 건드리지 않은 상태로 되돌림). 목록 밖 번호는 무시 */
  setAnswer(idx: number, entry: AnswerEntry | null): void;
  /** 여러 문제의 정답을 한 번에(한꺼번에 넣기) — 화면이 한 번만 바뀐다 */
  setAnswers(updates: ReadonlyArray<{ idx: number; entry: AnswerEntry | null }>): void;
  /** 정답을 보관소(지난 변환 결과)에 지금 적는다 — 평소에는 고친 뒤 잠깐(0.4초) 뒤에 저절로 적는다 */
  saveAnswers(): Promise<void>;
  /** 한글 파일 만들기가 실패했을 때 다시 */
  remake(): void;
  dispose(): void;
  /** 로그아웃·다른 계정 — 보관 기록에 더 쓰지 않고, 변환 중이면 새 문제를 보내지 않고 버린다 */
  forget(): void;
  /** 지금 단계가 끝나면 풀린다(시험용) */
  idle(): Promise<void>;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** start 응답(200 아님) → 화면에서 할 일 */
export function classifyStartReply(reply: ApiReply | null): StartError | { kind: "mismatch" } {
  if (!reply) return { kind: "retry" };
  const { status, body } = reply;
  const code = typeof body.code === "string" ? body.code : "";
  const block = (blockCode: BlockCode): StartError => ({ kind: "block", code: blockCode, serverCode: code });
  if (status === 401) return { kind: "auth" };
  if (status === 402) {
    if (code === "web_free_limit") return { kind: "free_limit", remaining: num(body.remaining) ?? 0 };
    return { kind: "insufficient", credits: num(body.credits), required: num(body.required) };
  }
  if (status === 403) {
    if (code === "expired") return block("expired");
    if (code === "disabled") return block("disabled");
    if (code === "datacenter_ip") return block("datacenter");
    return block("server");
  }
  if (status === 409 && code === "request_mismatch") return { kind: "mismatch" };
  if (status === 503 && code === "web_free_cost_cap") return block("free_cost_cap");
  // user_daily: 이 계정이 오늘 시작한 무료 문제 수가 상한(서버 WEB_USER_FREE_PROBLEMS_PER_DAY)에 닿았다 — IP 상한과 같은 화면
  if ((status === 429 && (code === "ip_daily" || code === "user_daily")) || (status === 503 && code === "cost_cap")) return block("convert_daily");
  return { kind: "retry" };
}

interface Internal {
  jobId: string;
  /** 이 변환의 올린 시험지 보관 번호(session-store). 메모리로만 둔 시험지·옛 호출은 null */
  sessionId: string | null;
  accountId: string | null;
  createdAt: number;
  conversionId: string | null;
  /** 파일함에 올리다 끝을 확인하지 못한 줄 */
  boxPending: string | null;
  /** 그 줄에 올라가 있는 파일이 가진 정답의 열쇠(줄을 만든 때의 정답) — 나중에 그 줄로 보관을 끝내면 이 열쇠가 보관본의 정답이다 */
  boxPendingKey: string | null;
  /** 서버가 /me 로 알려 준 파일함 설정 — 처음 받기 전에도 '보관 안 함'·'보관할까요?'를 알 수 있게(서버 값 그대로, 없으면 null) */
  boxHint: FileBoxHint;
}

/** /me 의 file_box — 파일함을 쓰는지(enabled), 아직 보관 여부를 고르지 않았는지(needsChoice). 모르면 null */
export type FileBoxHint = { enabled: boolean; needsChoice: boolean } | null;

function createStore(initial: FlowState) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(patch: Partial<FlowState>) {
      state = { ...state, ...patch };
      listeners.forEach((fn) => fn());
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

const emptyState = (fileName: string): FlowState => ({
  step: "preparing",
  fileName,
  prepared: { done: 0, total: 0 },
  images: [],
  items: [],
  stopping: false,
  settlingRunning: null,
  stop: null,
  settlement: null,
  error: null,
  file: { status: "none", name: hwpxFileName(fileName), bytes: null },
  answers: [],
  box: { status: "idle", id: null, expiresAt: null },
  boxAnswersKey: null,
  paid: null,
  freeRemaining: null,
  remainingCredits: null,
  fromPast: false,
  replaced: [],
});

/** 조립기에 넣을 문제들 — answers 가 있으면 문제마다 정답을 붙인다(앱 converter_worker 가 Problem 에 answer·answer_latex·answer_mode 를 넣는 것과 같다) */
export const toAssembleItems = (items: readonly FlowItem[], images: readonly JobImages[], answers: AnswerList = []): AssembleItem[] =>
  items.map((item, i) => {
    const fields = answerFields(answers[i]);
    return {
      number: i + 1,
      problem: item.state === "ok" ? (item.problem ?? null) : null,
      image: images[i].image,
      figures: images[i].figures,
      ...(fields ? { answers: fields } : {}),
    };
  });

/** 정답이 하나도 없는 목록의 열쇠 — 정답 기능 전에 보관된 파일(보관 기록에 열쇠 없음)이 가진 정답 */
const NO_ANSWERS_KEY = (count: number) => answersKey(Array.from({ length: count }, () => null));

function createFlow(fileName: string, deps: FlowDeps) {
  const store = createStore(emptyState(fileName));
  const internal: Internal = { jobId: "", sessionId: null, accountId: null, createdAt: 0, conversionId: null, boxPending: null, boxPendingKey: null, boxHint: null };
  const abort = new AbortController();
  let disposed = false;
  let forgotten = false;
  let runner: Runner | null = null;
  let cleanup: (() => void)[] = [];
  let writes: Promise<void> = Promise.resolve();
  let current: Promise<void> = Promise.resolve();
  /** 지금 도는 보관(올리기) — 겹쳐 누른 [받기]·[카카오톡]은 이것이 끝나기를 기다린다(끝나면 null) */
  let boxJob: Promise<void> | null = null;
  /** 지금 도는 '보관하기/안 함' 답 보내기(그 뒤 이어지는 첫 보관까지) */
  let chooseJob: Promise<void> | null = null;
  /** 사용자가 [한글 파일 받기]·[카카오톡 보내기]·[다시 시도]를 한 번이라도 눌렀다 — 그때부터는 '보관하기'를 고르는 즉시 올린다 */
  let boxWanted = false;
  /** 지금 file.bytes 를 만들 때 쓴 정답의 열쇠(answers.ts answersKey) — 정답이 바뀌면 달라져 파일이 낡았음을 안다 */
  let fileKey = "";
  /** 정답을 고친 뒤 잠깐 있다가 보관소에 적고(0.4초), 한글 파일을 미리 다시 만든다(0.6초) — 받기를 누르는 순간 기다리지 않게 */
  let answerTimer: ReturnType<typeof setTimeout> | null = null;
  let rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  const SAVE_ANSWERS_MS = 400;
  const REBUILD_MS = 600;

  const clearTimers = () => {
    if (answerTimer) clearTimeout(answerTimer);
    if (rebuildTimer) clearTimeout(rebuildTimer);
    answerTimer = null;
    rebuildTimer = null;
  };

  const release = () => {
    cleanup.forEach((fn) => fn());
    cleanup = [];
  };

  /** withBox: 파일함 줄(boxPending)을 이번 쓰기에 적는다 — 보관을 시도한 직후에만. 그 밖의 쓰기는 줄을 건드리지 않아 다른 탭이 남긴 줄이 그대로다(mergeJob) */
  const jobRecord = (finished: boolean, withBox = false): StoredJob => {
    const s = store.get();
    return {
      id: internal.jobId,
      accountId: internal.accountId,
      createdAt: internal.createdAt,
      heartbeatAt: deps.now(),
      fileName: s.fileName,
      conversionId: internal.conversionId,
      items: s.items.map((item, i) => {
        const settled = item.state === "ok" || item.state === "failed";
        // 보냈는데 답을 못 받은 채 창이 닫히면 '안 보냄'이 아니라 '결과를 못 받음'이다
        const kind: FailKind | undefined = settled ? item.kind : item.state === "waiting" ? undefined : "lost";
        return {
          state: item.state === "ok" || item.state === "failed" ? item.state : "waiting",
          ...(kind ? { kind } : {}),
          ...(item.problem ? { problem: item.problem } : {}),
          figureCount: s.images[i]?.figures.length ?? 0,
        };
      }),
      finished,
      stop: s.stop,
      settlement: s.settlement,
      fileBox:
        s.box.status === "saved" && s.box.id
          ? { id: s.box.id, expiresAt: s.box.expiresAt ?? "", ...(s.boxAnswersKey !== null ? { answersKey: s.boxAnswersKey } : {}) }
          : null,
      ...(withBox ? { boxPending: internal.boxPending, boxPendingKey: internal.boxPendingKey } : {}),
      // 결과 화면에서 넣은 정답(§4) — 새로고침·'지난 변환 결과'에서 되살린다. 로그아웃·다른 계정이면 이 기록과 함께 지워진다(keeps)
      answers: s.answers.map((entry) => (entry ? { kind: entry.kind, text: entry.text } : null)),
    };
  };

  // 변환 결과는 계정 번호가 있어야 이 브라우저에 보관한다(N1). 서버가 로그인한 계정을 확인하지 못한 채 만든 결과는
  // '주인 없음'이 될 수밖에 없고, 주인 없는 결과는 다음 사람에게 보일 수 있다 — 화면에는 보여 주되 저장소에는 남기지 않는다.
  const keeps = () => !forgotten && !!internal.accountId;

  // 저장은 순서대로(늦게 끝난 옛 기록이 새 기록을 덮지 않게).
  // 줄 서 있는 사이에 로그아웃(forget)이 지나갔을 수 있어, 차례가 왔을 때 한 번 더 본다 — 지운 것을 되살리지 않게.
  const persist = (finished: boolean, withBox = false) => {
    if (!keeps()) return writes;
    const record = jobRecord(finished, withBox);
    writes = writes.then(() => (keeps() ? deps.store.update(record) : undefined)).catch(() => {});
    return writes;
  };

  /** 새 작업을 만든다(사진 포함). 뒤의 persist 는 이것 다음에 적힌다. */
  const create = () => {
    if (!keeps()) return;
    const record = jobRecord(false);
    const { images } = store.get();
    writes = writes
      .then(async () => {
        if (!keeps()) return;
        await deps.store.save(record, images);
        // 쓰는 사이에 로그아웃·다른 계정(forget)이 지나갔으면 방금 쓴 것도 지운다 — 저장소를 비운 뒤에 늦게 끝난 쓰기가
        // 앞사람의 시험 사진·결과를 되살리지 않게(handleFiles·addPhotos 가 저장 뒤 epoch 를 다시 보고 지우는 것과 같은 모양, D-4)
        if (forgotten) await deps.store.remove(record.id, images);
      })
      .catch(() => {});
  };

  function makeFile(): void {
    const s = store.get();
    const name = s.file.name;
    if (!s.items.some((i) => i.state === "ok")) {
      store.set({ file: { status: "none", name, bytes: null } });
      return;
    }
    try {
      const { bytes, replaced } = assembleHwpx(toAssembleItems(s.items, s.images, s.answers));
      fileKey = answersKey(s.answers);
      store.set({ file: { status: "ready", name, bytes }, replaced });
    } catch (err) {
      console.error("[web-convert] 한글 파일 만들기 실패", err);
      store.set({ file: { status: "failed", name, bytes: null } });
    }
  }

  /** 지금 정답이 들어간 파일 — 정답이 바뀌어 낡았으면 여기서(동기) 다시 만든다 */
  function ensureFile(): FlowState["file"] {
    const s = store.get();
    if (s.file.status === "ready" && fileKey !== answersKey(s.answers)) makeFile();
    return store.get().file;
  }

  /** 정답 열쇠(answersKey)는 보관된 파일이 가진 정답을 뜻한다 — 보관 상태가 saved 가 아니면 null */
  const setBox = (status: BoxStatus, id: string | null = null, expiresAt: string | null = null, answersKey: string | null = null) =>
    store.set({ box: { status, id, expiresAt }, boxAnswersKey: status === "saved" ? answersKey : null });

  /**
   * 서버가 알려 준 파일함 설정을 결과 화면에 미리 보인다 — 처음 받기를 누르기 전에도 '보관 안 함'이면 카카오톡 버튼이 없고,
   * '보관할까요?'를 아직 안 정했으면 그 카드가 보인다(12-26 ⓐ 이전과 같은 화면). 이미 보관·시도한 상태는 건드리지 않는다.
   */
  function applyBoxHint(): void {
    const hint = internal.boxHint;
    const s = store.get();
    if (!hint || s.box.status !== "idle" || s.file.status !== "ready") return;
    if (!hint.enabled) setBox("disabled");
    else if (hint.needsChoice) setBox("ask");
  }

  const unrefTimer = (timer: ReturnType<typeof setTimeout>) => (timer as { unref?: () => void }).unref?.();

  function scheduleAnswerWork() {
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      rebuildTimer = null;
      if (!disposed && store.get().step === "done") ensureFile();
    }, REBUILD_MS);
    unrefTimer(rebuildTimer);
    if (answerTimer) clearTimeout(answerTimer);
    answerTimer = setTimeout(() => {
      answerTimer = null;
      void persist(true);
    }, SAVE_ANSWERS_MS);
    unrefTimer(answerTimer);
  }

  function applyAnswers(updates: ReadonlyArray<{ idx: number; entry: AnswerEntry | null }>) {
    const s = store.get();
    if (forgotten || disposed || s.step !== "done") return;
    const next = s.answers.slice();
    let changed = false;
    for (const { idx, entry } of updates) {
      if (!Number.isInteger(idx) || idx < 0 || idx >= next.length) continue;
      // 저장소에 쓰는 값과 같은 규칙으로 모양을 맞춘다(종류·글이 아니면 버린다, 글은 상한까지만)
      const clean = entry ? (normalizeStored([{ kind: entry.kind, text: String(entry.text ?? "").slice(0, STORED_TEXT_MAX) }], 1)[0] ?? null) : null;
      if (JSON.stringify(next[idx]) === JSON.stringify(clean)) continue;
      next[idx] = clean;
      changed = true;
    }
    if (!changed) return;
    store.set({ answers: next });
    scheduleAnswerWork();
  }

  /**
   * 파일함 미리보기(첫 성공 문제의 본문·그림). 만들지 못하면 없이 보관한다(서버는 preview: null 을 받는다).
   * 한글 파일에 못 넣어 사진으로 대신한 문제(replaced)는 데이터가 깨진 것이라 미리보기 만들기도 깨질 수 있다 —
   * 그런 문제는 건너뛰고, 대신되지 않은 첫 성공 문제로 만든다(N11). 그런 문제가 없으면 미리보기 없이.
   */
  async function boxPreview(s: FlowState): Promise<{ preview: Preview | null; previewImage: string | null }> {
    try {
      const sampleIndex = s.items.findIndex((i) => i.state === "ok" && !s.replaced.includes(i.idx + 1));
      if (sampleIndex < 0) return { preview: null, previewImage: null };
      const { problems, images } = toDocument(toAssembleItems(s.items, s.images));
      const sample = problems[sampleIndex];
      const preview = problemPreview(sample);
      const ref = firstImageRef(sample);
      const picture = ref ? images.get(ref) : undefined;
      const previewImage = picture ? await deps.thumbnail(picture).catch(() => null) : null;
      return { preview, previewImage };
    } catch (err) {
      console.warn("[web-convert] 파일함 미리보기를 만들지 못해 미리보기 없이 보관", err);
      return { preview: null, previewImage: null };
    }
  }

  /** 한 번의 보관. 다른 탭과 겹치지 않게 잠금 안에서 부른다. */
  async function uploadOnce(s: FlowState, bytes: Uint8Array, key: string): Promise<void> {
    // 로그아웃(forget)은 dispose 도 부른다 — 기다리는 일(await)이 끝날 때마다 이 흐름이 아직 살아 있는지 본다
    if (disposed) return;
    const stored = await deps.store.read(internal.jobId).catch(() => null);
    if (disposed) return;
    if (stored?.fileBox) {
      // 다른 탭이 이미 보관했다 — 그 파일이 가진 정답은 그 기록의 열쇠(정답 기능 전에 보관한 파일이면 '정답 없음')
      setBox("saved", stored.fileBox.id, stored.fileBox.expiresAt, stored.fileBox.answersKey ?? NO_ANSWERS_KEY(s.items.length));
      return;
    }
    // 쥐고 있던 줄은 보관소(다른 탭이 적었을 수 있다)가 앞선다. 그 줄의 열쇠를 모르면(옛 기록) '정답 없음' — 보관본이 낡았다고 보는 쪽이 안전하다
    const fromStore = !!stored?.boxPending;
    const pendingId = stored?.boxPending ?? internal.boxPending;
    const pendingKey = pendingId ? ((fromStore ? stored?.boxPendingKey : internal.boxPendingKey) ?? NO_ANSWERS_KEY(s.items.length)) : null;
    const { preview, previewImage } = await boxPreview(s);
    if (disposed) return;
    const result = await deps.fileBox.save({
      fileName: s.file.name,
      bytes,
      conversionId: internal.conversionId,
      problemCount: s.items.length,
      figureCount: s.images.reduce((n, i) => n + i.figures.length, 0),
      preview,
      previewImage,
      pendingId,
    });
    // 올리는 사이 로그아웃·다른 계정이 되었으면 그 결과를 이 흐름의 상태·기록에 쓰지 않는다.
    // 화면만 닫힌(dispose) 경우는 아래에서 그대로 기록한다 — 이미 올라간 줄을 잊으면 같은 결과를 다시 열어 [받기]를 누를 때 또 올린다.
    if (forgotten) return;
    // 실패해도 쥐고 있던 줄은 잃지 않는다. 단 서버가 '그 줄로는 못 끝낸다'고 해서 버린 줄(pendingId: null)은 쥐지 않는다(N13)
    if (result.status === "failed") {
      const held = result.pendingId === undefined ? (pendingId ?? null) : result.pendingId;
      internal.boxPending = held;
      // 같은 줄이면 그 줄을 올린 때의 열쇠를, 이번에 새로 만든 줄이면 이번 파일의 열쇠를 쥔다
      internal.boxPendingKey = held === null ? null : held === pendingId ? pendingKey : key;
    } else {
      internal.boxPending = null;
      internal.boxPendingKey = null;
    }
    // 이어 마감한 줄(pendingId)에는 그 줄을 올린 때의 파일이 들어 있다 — 지금 파일이 아니다(A2)
    if (result.status === "saved") setBox("saved", result.id, result.expiresAt, pendingId !== null && result.id === pendingId ? (pendingKey ?? key) : key);
    else setBox(result.status === "needs_choice" ? "ask" : result.status);
    await persist(true, true);
  }

  async function saveBox(): Promise<void> {
    // 이미 도는 보관이 있으면 새로 시작하지 않고 그 끝을 같이 기다린다(겹쳐 누른 [받기]·[카카오톡])
    if (boxJob) return boxJob;
    const before = store.get();
    // 이미 보관한 변환은 다시 올리지 않는다. 거절당한(rejected) 결과는 같은 거절을 되풀이하지 않는다
    if (disposed || before.box.status === "saved" || before.box.status === "rejected") return;
    boxWanted = true;
    // 보관 여부 답을 보내는 중이면 그 답이 끝났을 때(chooseBox) 올린다
    if (before.box.status === "choosing") return;
    // 정답을 넣은 뒤 처음 보관하는 것이면 지금 정답이 들어간 파일로 올린다(보관 뒤 고친 정답은 다시 올리지 않는다)
    const { bytes, status } = ensureFile();
    if (status !== "ready" || !bytes) return;
    const s = store.get();
    const key = fileKey;
    let finish: () => void = () => {};
    boxJob = new Promise<void>((resolve) => (finish = resolve));
    setBox("saving");
    try {
      await deps.exclusive(`wc-box:${internal.jobId}`, () => uploadOnce(s, bytes, key));
    } catch (err) {
      console.warn("[web-convert] 파일함 보관 실패", err);
      setBox("failed");
    } finally {
      boxJob = null;
      finish();
    }
  }

  const flow: Flow = {
    getState: store.get,
    subscribe: store.subscribe,
    cancel() {
      if (store.get().step === "preparing") {
        flow.dispose();
        return;
      }
      runner?.cancel();
    },
    retryStart() {},
    chooseBox(enabled) {
      if (store.get().box.status !== "ask") return Promise.resolve();
      const job: Promise<void> = (async () => {
        // 답을 보내는 중은 '올리는 중'이 아니다 — saving 이면 카카오톡 버튼이 잠깐 켜진다
        setBox("choosing");
        let ok = false;
        try {
          ok = await deps.fileBox.choose(enabled);
        } catch (err) {
          console.warn("[web-convert] 보관 여부 답 보내기 실패", err);
        }
        if (!ok) {
          setBox("ask");
          return;
        }
        if (!enabled) {
          setBox("disabled");
          return;
        }
        // '보관하기'는 계정의 선택일 뿐이다 — 아직 받기·카카오톡을 누른 적이 없으면 첫 누름에서 올리고(정답을 넣을 시간), 이미 눌렀으면(답이 가는 중에 누른 것도) 지금 올린다
        setBox("idle");
        if (boxWanted) await saveBox();
      })().finally(() => {
        if (chooseJob === job) chooseJob = null;
      });
      chooseJob = job;
      return job;
    },
    retryBox: saveBox,
    async ensureBox() {
      const status = store.get().box.status;
      // 답을 기다리는 중(ask)·보내는 중(choosing)에는 올리지 않지만, 받기를 눌렀다는 것은 기억한다 — 답이 끝나는 즉시 올리도록
      if (status === "ask" || status === "choosing") boxWanted = true;
      // 답을 보내는 중이면 그 답과 이어지는 첫 보관이 끝나기를 기다린다(앱 안 브라우저의 [받기]·카카오톡이 끝난 뒤 상태를 보게)
      if (status === "choosing") return void (await chooseJob);
      // 올리는 중이면 그 보관의 끝을 기다린다 — 기다리지 않고 돌아가면 [카카오톡]이 '보관 못 함'으로 잘못 떨어진다
      if (status === "saving") return void (await boxJob);
      // 보관됨·거절됨·꺼짐·답을 기다리는 중에는 하지 않는다. 처음(idle)이거나 지난번 실패(failed)면 시도한다
      if (status === "idle" || status === "failed") await saveBox();
    },
    ensureFile,
    setAnswer: (idx, entry) => applyAnswers([{ idx, entry }]),
    setAnswers: applyAnswers,
    async saveAnswers() {
      if (answerTimer) clearTimeout(answerTimer);
      answerTimer = null;
      await persist(true);
    },
    remake() {
      if (store.get().file.status !== "failed") return;
      makeFile();
    },
    dispose() {
      disposed = true;
      clearTimers();
      abort.abort();
      release();
    },
    forget() {
      forgotten = true;
      if (store.get().step === "converting") runner?.cancel();
      flow.dispose();
    },
    idle: () => current,
  };

  return {
    flow,
    store,
    internal,
    abort,
    deps,
    persist,
    create,
    makeFile,
    saveBox,
    applyBoxHint,
    release,
    isDisposed: () => disposed,
    setRunner: (next: Runner) => {
      runner = next;
    },
    addCleanup: (fn: () => void) => cleanup.push(fn),
    setCurrent: (next: Promise<void>) => {
      current = next;
    },
  };
}

type Core = ReturnType<typeof createFlow>;

async function finishRun(core: Core, startedAt: number, maxAttempts: number): Promise<void> {
  const { store, deps, internal } = core;
  const s = () => store.get();

  const runner = runConversion(
    s().items.length,
    {
      send: (idx, signal) => {
        const item = s().images[idx];
        const bytes = item.upload ?? item.image;
        // 형식은 실제 바이트에서 읽는다 — 서버가 첫 바이트로 확인한다
        const media_type = bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" : "image/png";
        return deps.api.problem(internal.conversionId!, { idx, image: { media_type, data: bytesToBase64(bytes) } }, signal);
      },
      finish: (reason) => deps.api.finish(internal.conversionId!, reason),
      sleep: deps.sleep,
      onItem: (idx, update) => {
        const next: FlowItem =
          update.state === "ok"
            ? { idx, state: "ok", problem: update.problem }
            : update.state === "failed"
              ? { idx, state: "failed", kind: update.kind }
              : { idx, state: update.state };
        store.set({ items: s().items.map((item) => (item.idx === idx ? next : item)) });
        if (update.state !== "retrying") void core.persist(false);
      },
      onStop: (cause) => store.set({ stopping: true, stop: cause }),
      onSettling: (running) => store.set({ settlingRunning: running }),
    },
    { maxAttempts },
  );
  core.setRunner(runner);
  const result = await runner.done;

  core.release();
  if (core.isDisposed()) return;
  const final = result.settlement && result.settlement.status !== "cancelling" ? result.settlement : null;
  store.set({
    stop: result.stop,
    settlement: result.settlement,
    stopping: false,
    settlingRunning: null,
    remainingCredits: final?.remainingCredits ?? s().remainingCredits,
    freeRemaining: final ? final.webFreeRemaining : s().freeRemaining,
  });
  core.makeFile();
  store.set({ step: "done" });
  core.applyBoxHint();
  const ok = s().items.filter((i) => i.state === "ok").length;
  deps.track("web_convert_done", {
    ok,
    failed: s().items.length - ok,
    reason: result.stop ?? "done",
    sec: Math.round((deps.now() - startedAt) / 1000),
  });
  await core.persist(true);
  // §3(12-26): 받을 결과가 있으면 그 시험지의 브라우저 보관본(올린 파일·박스)을 지운다 — 다시 '웹에서 변환하기'로 들어와도 끝난 시험지가
  // 자동으로 열리지 않게. 일부 문제가 실패했어도 지운다(실패한 문제는 크레딧이 돌아오고 다시 올리면 된다). 결과(job-store, 24시간)는 남는다.
  // 하나도 못 바꿨으면 지우지 않는다 — 받을 결과가 없어 같은 시험지로 다시 시도해야 한다.
  if (ok > 0 && internal.sessionId) {
    try {
      await deps.session.discard(internal.sessionId);
    } catch (err) {
      console.warn("[web-convert] 끝난 시험지 보관본 지우기 실패", err);
    }
  }
  // 파일함 보관은 여기서 하지 않는다(12-26 사용자 결정 ⓐ) — 정답을 넣을 시간을 주고, 처음 [한글 파일 받기]·[카카오톡 보내기]를 누를 때
  // 한 번 보관한다(flow.ensureBox). 로그인이 풀린 채라면 그때 서버가 거절해 '보관 못 함'으로 보이고 [다시 시도]가 있다.
}

/** 새 변환. 클릭에서 바로 부른다. */
export function startFlow(
  input: { fileName: string; accountId: string | null; sessionId?: string | null; fileBox?: FileBoxHint },
  deps: FlowDeps,
): Flow {
  const core = createFlow(input.fileName, deps);
  const { store, internal, abort, flow } = core;
  let prepared: PreparedProblem[] = [];
  let starting = false;

  internal.accountId = input.accountId;
  internal.sessionId = input.sessionId ?? null;
  internal.boxHint = input.fileBox ?? null;
  internal.jobId = deps.newId();

  async function start(allowNewId: boolean): Promise<void> {
    store.set({ step: "starting", error: null });
    let reply: ApiReply | null = null;
    try {
      reply = await deps.api.start({
        request_id: internal.jobId,
        file_name: input.fileName,
        problem_count: prepared.length,
        image_sha256: prepared.map((p) => p.sha256),
      });
    } catch (err) {
      console.warn("[web-convert] 시작 요청 실패", err);
    }
    const conversionId = reply?.status === 200 && typeof reply.body.conversion_id === "string" ? reply.body.conversion_id : null;

    if (!conversionId) {
      const error = classifyStartReply(reply);
      if (error.kind === "mismatch") {
        if (allowNewId) {
          internal.jobId = deps.newId();
          return start(false);
        }
        core.release();
        store.set({ step: "stopped", error: { kind: "retry" } });
        return;
      }
      core.release();
      store.set({ step: "stopped", error });
      return;
    }

    internal.conversionId = conversionId;
    internal.createdAt = deps.now();
    // 서버에는 변환이 생겼다 — 화면을 떠났어도 바로 정산해 크레딧을 돌려놓는다
    if (core.isDisposed()) {
      await deps.api.finish(conversionId, "cancel").catch(() => {});
      return;
    }
    const body = reply!.body;
    store.set({
      step: "converting",
      items: prepared.map((_, idx) => ({ idx, state: "waiting" })),
      answers: prepared.map(() => null),
      paid: body.paid === true,
      freeRemaining: num(body.web_free_remaining),
      remainingCredits: num(body.remaining_credits),
    });
    core.release();
    core.addCleanup(deps.guard(conversionId));
    core.addCleanup(deps.lock(internal.jobId));
    core.create();
    const beat = setInterval(() => void core.persist(false), HEARTBEAT_MS);
    core.addCleanup(() => clearInterval(beat));
    deps.track("web_convert_start", {
      n: prepared.length,
      paid: body.paid === true,
      free_remaining: num(body.web_free_remaining) ?? -1,
    });
    // 여기서 바로 실행기를 만든다(그 사이 누른 [그만두기]를 놓치지 않게)
    await finishRun(core, deps.now(), num(body.max_attempts) ?? MAX_ATTEMPTS);
  }

  const launch = () => {
    if (starting) return;
    starting = true;
    core.addCleanup(deps.guard(null));
    core.setCurrent(
      start(true).finally(() => {
        starting = false;
      }),
    );
  };

  flow.retryStart = () => {
    const s = store.get();
    if (s.step !== "stopped" || s.error?.kind !== "retry") return;
    launch();
  };

  core.setCurrent(
    (async () => {
      try {
        prepared = await deps.prepare((done, total) => store.set({ prepared: { done, total } }), abort.signal);
        if (prepared.length === 0) throw new Error("고른 문제가 없음");
      } catch (err) {
        if (abort.signal.aborted) return;
        console.warn("[web-convert] 문제 사진 만들기 실패", err);
        store.set({ step: "stopped", error: { kind: "prepare" } });
        return;
      }
      if (core.isDisposed()) return;
      store.set({
        images: prepared.map((p) => ({
          image: p.image,
          figures: p.figures,
          upload: p.upload === p.image ? null : p.upload,
          original: p.original,
        })),
      });
      launch();
      // launch 가 current 를 바꿨다 — 그 약속까지 기다리게 이어 준다
      await flow.idle();
    })(),
  );

  return flow;
}

/** '지난 변환 결과' — 보관해 둔 사진·결과로 한글 파일을 다시 만든다(AI·크레딧 0). */
export function openPastFlow(job: StoredJob, images: readonly JobImages[], deps: FlowDeps, fileBox: FileBoxHint = null): Flow {
  const core = createFlow(job.fileName, deps);
  const { store, internal, flow } = core;
  internal.boxHint = fileBox;
  internal.jobId = job.id;
  internal.accountId = job.accountId;
  internal.createdAt = job.createdAt;
  internal.conversionId = job.conversionId;
  internal.boxPending = job.boxPending ?? null;
  internal.boxPendingKey = job.boxPendingKey ?? null;

  const items: FlowItem[] = job.items.map((item, idx) =>
    item.state === "ok" && item.problem
      ? { idx, state: "ok", problem: item.problem }
      : { idx, state: "failed", kind: item.kind ?? "skipped" },
  );
  store.set({
    step: "done",
    fromPast: true,
    images,
    items,
    stop: job.stop,
    settlement: job.settlement,
    // 옛 보관본(정답 기능 전)에는 answers 가 없다 → 모두 '건드리지 않음'
    answers: normalizeStored(job.answers, items.length),
    box: job.fileBox
      ? { status: "saved", id: job.fileBox.id, expiresAt: job.fileBox.expiresAt }
      : { status: "idle", id: null, expiresAt: null },
    // 보관된 파일이 가진 정답 — 열쇠가 없는 옛 기록은 정답이 없던 때의 파일이다
    boxAnswersKey: job.fileBox ? (job.fileBox.answersKey ?? NO_ANSWERS_KEY(items.length)) : null,
  });
  core.makeFile();
  core.applyBoxHint();

  core.setCurrent(
    (async () => {
      // 창이 닫혀 정산을 못 확인한 작업은 지금 확인한다(이미 정산됐으면 서버가 그 결과를 준다)
      const settled = job.settlement && job.settlement.status !== "cancelling";
      if (!settled && job.conversionId) {
        const reply = await deps.api.finish(job.conversionId, "done").catch(() => null);
        const settlement = reply && parseSettlement(reply);
        if (settlement && !core.isDisposed()) {
          store.set({
            settlement,
            remainingCredits: settlement.remainingCredits,
            freeRemaining: settlement.webFreeRemaining,
          });
        }
      }
      if (core.isDisposed()) return;
      // 지난 결과를 열었다고 저절로 보관하지 않는다 — 처음 [한글 파일 받기]·[카카오톡 보내기]를 누를 때 한 번(이미 보관한 결과는 그대로)
      await core.persist(true);
    })(),
  );

  return flow;
}
