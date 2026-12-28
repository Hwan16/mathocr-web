// 변환 화면을 열 때(그리고 [다음 시험지]로 돌아올 때) 이 브라우저에 보관한 것을 어떻게 다룰지 정하는 규칙 —
// 화면(ConvertApp)이 아니라 여기에 두어 Node 시험으로 잠근다(관문 3 재검증 N12).
// 화면은 이 계획대로 보여 주기만 한다. 규칙의 근거는 ownership.ts.

import { answersKey, boxIsStale, normalizeStored } from "../answers.ts";
import { resultVerdict, ownerVerdict, resumeMode } from "../ownership.ts";
import type { FlowState } from "./conversion-flow.ts";
import type { LatestJobRead, StoredJob } from "./job-store.ts";
import type { StoredSession } from "./session-store.ts";

/** 메모리에 남겨 둔 변환(앱 안 다른 화면에 다녀온 사이)을 어떻게 할지 */
export type KeptAction = "attach" | "forget" | "dispose" | "none";

/**
 * attach: 주인이 지금 계정과 같다 — 다시 보여 준다.
 * forget: 다른 계정이거나, 주인이 없는 결과다(계정이 확인됐다) — 버리고 보관 기록에 더 쓰지 않는다.
 * dispose: 지금 계정을 모른다 — 숨기고 버린다(보관 기록은 두어 본인이 다시 로그인하면 이어 간다).
 */
export function keptAction(kept: { owner: string | null } | null, account: string | null): KeptAction {
  if (!kept) return "none";
  const verdict = resultVerdict(kept.owner, account);
  return verdict === "show" ? "attach" : verdict === "delete" ? "forget" : "dispose";
}

export interface PastDeps {
  loadLatestJob(): Promise<StoredJob | null>;
  deleteJobs(): Promise<unknown>;
  isJobRunningElsewhere(job: StoredJob): Promise<boolean>;
}

/**
 * '지난 변환 결과' 카드로 보여 줄 작업. 주인이 지금 계정이고, 받을 결과가 있고, 다른 탭에서 도는 중이 아닐 때만.
 * 주인이 없는 결과는 어떤 경우에도 보여 주지 않고, 계정이 확인되면 지운다(N1).
 */
export async function findPast(account: string | null, deps: PastDeps): Promise<StoredJob | null> {
  const job = await deps.loadLatestJob();
  if (!job) return null;
  const verdict = resultVerdict(job.accountId, account);
  if (verdict === "delete") await deps.deleteJobs();
  if (verdict !== "show") return null;
  if (!job.items.some((item) => item.state === "ok")) return null;
  if (await deps.isJobRunningElsewhere(job)) return null;
  return job;
}

export interface ResumeDeps {
  loadLatestSession(): Promise<StoredSession | null>;
  deleteAllSessions(): Promise<unknown>;
  wasUploadedHere(sessionId: string): boolean;
  /** 읽는 사이에 파일을 올렸거나 로그아웃·계정 바뀜이 지나갔다 — 건드리지 않는다 */
  interrupted(): boolean;
}

/**
 * 이어서 할 시험지와 방식. 주인이 지금 계정이거나 로그인 전에 올린 것(주인 없음)만.
 * continue 는 로그인이 확인됐고 가입하러 다녀오는 중이었고 이 탭에서 올린 시험지일 때만(ownership.ts resumeMode).
 */
export async function findResume(
  account: string | null,
  serverLoggedIn: boolean,
  deps: ResumeDeps,
): Promise<{ session: StoredSession; mode: "continue" | "card" } | null> {
  const saved = await deps.loadLatestSession();
  if (!saved || deps.interrupted()) return null;
  const verdict = ownerVerdict(saved.accountId, account);
  if (verdict === "delete") await deps.deleteAllSessions();
  if (verdict !== "show") return null;
  return { session: saved, mode: resumeMode({ serverLoggedIn, pendingSignup: saved.pendingSignup, uploadedHere: deps.wasUploadedHere(saved.id) }) };
}

export interface BootInput {
  /** 서버가 로그인을 확인했다 */
  serverLoggedIn: boolean;
  /** 서버가 확인한 계정 번호(없으면 null) — 컨트롤러의 trusted() */
  account: string | null;
  /** 웹 변환이 꺼져 있다(켜짐 스위치) — 화면을 막는 것은 이것뿐이다 */
  disabled: boolean;
  kept: { owner: string | null } | null;
  /** 저장소를 읽지 못해 남의 보관분을 가려내지 못했다 — 보관분을 보이지 않는다(N7) */
  storageUnverified: boolean;
  /** 지금 이미 파일을 올렸거나 읽는 중이다(이어 하기를 덮지 않게) */
  interrupted(): boolean;
}

/**
 * 저장소 읽기·지우기 — 이어서 하기의 '끼어들기 확인'(interrupted)은 입력(BootInput)에서 받는다.
 * purgeExpiredSessions: 기한이 지난 올린 시험지(로그인 전 1시간·계정 연결 7일)를 지운다 — 부팅 때 어느 경로에서나 가장 먼저 부른다.
 */
export type BootDeps = PastDeps & Omit<ResumeDeps, "interrupted"> & { purgeExpiredSessions(): Promise<unknown> };

export type BootPlan =
  /** 메모리에 남겨 둔 변환을 다시 보여 준다 */
  | { kind: "attach-kept" }
  /** 안내를 띄운다(꺼짐). 지난 결과는 그 안내에도 받을 수 있게 남긴다 */
  | { kind: "blocked"; code: "disabled"; past: StoredJob | null; kept: Exclude<KeptAction, "attach" | "none"> | null }
  /** 올리기 화면. 지난 결과 카드·이어서 하기를 곁들인다 */
  | {
      kind: "ready";
      past: StoredJob | null;
      resume: { session: StoredSession; mode: "continue" | "card" } | null;
      kept: Exclude<KeptAction, "attach" | "none"> | null;
    };

export async function planBoot(input: BootInput, deps: BootDeps): Promise<BootPlan> {
  const action = keptAction(input.kept, input.account);
  if (action === "attach") return { kind: "attach-kept" };
  const kept = action === "none" ? null : action;

  // 기한이 지난 시험지는 어느 화면으로 가든 먼저 지운다(2026-12-15 법무 검수 C2). 예전에는 '이어서 하기'를 찾는 길(findResume →
  // loadLatestSession)에서만 지워서, 웹 변환이 꺼졌거나 웹 무료를 다 쓴 계정은 일찍 반환해 만료된 시험지 원본이 기기에 남았다.
  // 저장소를 읽지 못한 때(storageUnverified)는 저장소를 건드리지 않는다. 메모리에 남긴 변환을 다시 보여 주는 길(위)은 저장소를 읽지 않는다.
  if (!input.storageUnverified) await deps.purgeExpiredSessions();

  const past = async () => (input.storageUnverified ? null : findPast(input.account, deps));

  if (input.disabled) return { kind: "blocked", code: "disabled", past: await past(), kept };
  // 계정 단위 막힘(웹 무료 소진·크레딧 0·유효기간 만료)은 여기서 막지 않는다 — 올리기·박스 그리기는 되고,
  // 비용이 드는 일(AI 인식·변환)을 누를 때 gate.ts 가 알린다(WEB_CONVERT_FLOW_SPEC §1-A-7)

  const pastJob = await past();
  const resume = input.storageUnverified ? null : await findResume(input.account, input.serverLoggedIn, { ...deps, interrupted: input.interrupted });
  return { kind: "ready", past: pastJob, resume, kept };
}

// ──────────────────────────────────────────────────────────────────────────────
// 홈 첫 화면에서 파일을 들고 온 사람(docs/HOME_UPLOAD_SPEC_2026-12-27.md §4)
// 파일을 고른 것만으로 AI 인식·변환이 불리거나 사용자의 변환 결과가 지워지는 길이 없어야 한다 — 그 판단을 여기에 모아 Node 시험으로 잠근다.
// 화면(ConvertApp)은 이 결정을 따르기만 한다. 온 것의 내용(파일)은 여기서 보지 않는다.
// ──────────────────────────────────────────────────────────────────────────────

/** 홈에서 맡긴 것의 종류 — files: 파일이 왔다 · expired: 맡긴 지 2분이 지나 버렸다 · null: 직접 /convert 를 열었다(지금까지와 같다) */
export type Incoming = "files" | "expired" | null;

/**
 * 지난 변환 결과가 **내 파일함에 온전히 있나** — 새 시험지를 열어 이 브라우저의 보관본이 지워져도 잃을 것이 없는 경우.
 * 보관된 적이 없거나(fileBox 없음), 보관한 뒤 정답을 고쳐서 보관본이 고치기 전 모습이면(boxIsStale) 온전하지 않다.
 * 정답 기능 전에 보관한 기록(answersKey 없음)은 '정답 없는 파일'이다 — 열 때(openPastFlow)와 같은 규칙으로 읽는다.
 */
export function pastIsSafeInBox(job: Pick<StoredJob, "fileBox" | "items" | "answers">): boolean {
  if (!job.fileBox) return false;
  const answers = normalizeStored(job.answers, job.items.length);
  const boxAnswersKey = job.fileBox.answersKey ?? answersKey(Array.from({ length: job.items.length }, () => null));
  return !boxIsStale({ box: { status: "saved" }, boxAnswersKey, answers });
}

export type HandoffAction =
  /** 온 것이 없다 — 지금 코드 그대로 */
  | { kind: "none" }
  /** 메모리에 남은 변환 화면을 그대로 보여 준다(도는 중, 또는 닫지 못한 끝난 결과). 파일이 왔으면 안내 한 줄(note) — 온 파일은 쓰지 않는다 */
  | { kind: "attach-kept"; note: boolean }
  /** 웹 변환 꺼짐 — 닫힘 안내와 지난 결과 카드를 그대로. 온 것은 쓰지 않는다 */
  | { kind: "blocked" }
  /** 올리기 화면 + 만료 안내. 크레딧 0 요금제 이동과 이어서 하기 자동 실행은 건너뛴다(카드는 그대로) */
  | { kind: "expired" }
  /** 지난 결과가 파일함에 온전히 없다 — 바로 열지 않고 [새 시험지 열기]를 기다린다(§4-3) */
  | { kind: "confirm" }
  /** 바로 연다(요금제 이동·이어서 하기 자동 실행은 건너뛴다) */
  | { kind: "open" };

/**
 * 부팅 계획(planBoot)과 온 것으로 화면이 할 일을 하나로 정한다. 여기서 'open' 이어도 다른 탭의 변환·그 사이 생긴 결과는
 * 저장 직전(checkBeforeReplace)에 다시 본다.
 */
export function decideHandoff(plan: BootPlan, incoming: Incoming): HandoffAction {
  if (!incoming) return { kind: "none" };
  if (plan.kind === "attach-kept") return { kind: "attach-kept", note: incoming === "files" };
  if (plan.kind === "blocked") return { kind: "blocked" };
  if (incoming === "expired") return { kind: "expired" };
  return plan.past && !pastIsSafeInBox(plan.past) ? { kind: "confirm" } : { kind: "open" };
}

/** 맡길 때의 계정과 /convert 에서 서버가 확인한 계정이 **둘 다 있고 다르면** 앞사람의 파일이다 — 한쪽이라도 모르면 이어 간다(§10 나-7) */
export const isForeignHandoff = (handedAccount: string | null, confirmed: string | null): boolean =>
  !!handedAccount && !!confirmed && handedAccount !== confirmed;

// ── 저장 직전 확인(§4-2b) ────────────────────────────────────────────────────────
// 새 시험지 저장(createSession → saveNewSession)은 이 브라우저의 시험지·변환 기록(sessions·blobs·jobs·jobBlobs)을 모두 비운다.
// 부팅 때의 판단만 믿지 않고, 지워질 것을 저장 직전에 다시 읽어 정한다. 떠남·로그아웃은 화면(ConvertApp openFiles)이 바로 뒤에서 본다.

/**
 * 직접 올리기(/convert)도 지워질 것을 지키는가(§4-2b, 출시 담당 요청) — 다른 탭에서 도는 변환, 이 화면이 보여 준 적 없는 끝난 결과,
 * 계정을 모를 때 남아 있는 결과. **이 값만 false 로 바꾸면** 직접 올리기는 예전처럼 새 파일이 대신한다 — 홈에서 온 파일의 확인,
 * 못 읽었을 때 보관하지 않기, 떠남·로그아웃 확인은 그대로다.
 */
export const DIRECT_UPLOAD_CHECKS_OTHER_TAB: boolean = true;

export interface ReplaceDeps {
  peekLatestJob(): Promise<LatestJobRead>;
  isJobRunningElsewhere(job: StoredJob): Promise<boolean>;
}

/** 한 번의 누름 안에서는 보관함을 한 번만 읽는다 — 이어지는 확인들이 같은 답을 쓰고, 응답이 없을 때의 시간 제한이 겹겹이 걸리지 않게 */
export function readingOnce(deps: ReplaceDeps): ReplaceDeps {
  let read: Promise<LatestJobRead> | null = null;
  return {
    peekLatestJob: () => (read ??= deps.peekLatestJob()),
    isJobRunningElsewhere: (job) => deps.isJobRunningElsewhere(job),
  };
}

export interface ReplaceInput {
  /** home: 홈 첫 화면에서 온 파일 · direct: /convert 에서 직접 올린 파일 */
  from: "home" | "direct";
  /** 서버가 확인한 계정 번호(trusted) */
  account: string | null;
  /** [새 시험지 열기]로 '지워져요'에 동의한 지난 결과의 번호 — 그 결과에는 다시 묻지 않는다(다른 작업으로 바뀌었으면 묻는다) */
  agreedPastId?: string | null;
  /** 직접 올리기: 파일을 고른 때 이 화면에 지난 결과 카드로 보이던 작업 번호(seenPastId) — 그 결과에는 묻지 않는다 */
  seenPastId?: string | null;
  /** 직접 올리기: 이 화면이 결과 화면을 보여 준 작업 번호(createShownResults) — 그 결과에는 묻지 않는다 */
  shown?: ReadonlySet<string>;
  /** 기본은 DIRECT_UPLOAD_CHECKS_OTHER_TAB(시험이 끈 모양도 확인한다) */
  directChecksOtherTab?: boolean;
}

export type ReplaceCheck =
  /** 저장해도 된다 */
  | { kind: "save" }
  /** 보관함을 읽지 못했거나, 주인 있는 결과가 남았는데 지금 계정을 모른다 — 비우지 않고 이 화면 메모리에서만 연다(store: false) */
  | { kind: "memory-only" }
  /** 다른 탭에서 변환이 도는 중 — 열지 않는다 */
  | { kind: "busy" }
  /** 파일함에 온전히 없는 지난 결과가 있는데 묻지 않고 지울 수 없다 — §4-3 화면으로 */
  | { kind: "confirm"; past: StoredJob };

export async function checkBeforeReplace(input: ReplaceInput, deps: ReplaceDeps): Promise<ReplaceCheck> {
  try {
    const read = await deps.peekLatestJob();
    if (!read.ok) return { kind: "memory-only" };
    const job = read.job;
    if (!job) return { kind: "save" };
    const direct = input.from === "direct";
    if (direct && !(input.directChecksOtherTab ?? DIRECT_UPLOAD_CHECKS_OTHER_TAB)) return { kind: "save" };
    // 누구의 것이든, 성공한 문제가 아직 0개여도 도는 중이면 막는다. 끝난 작업은 도는 것이 아니다(이 탭이 방금 닫은 결과를 헷갈리지 않는다)
    if (await deps.isJobRunningElsewhere(job)) return { kind: "busy" };
    // 잃을 것이 없으면(성공한 문제가 없거나 파일함에 온전히 있으면) 그대로 대신한다
    if (!job.items.some((item) => item.state === "ok") || pastIsSafeInBox(job)) return { kind: "save" };
    // 주인이 있는데 지금 계정을 모르면(로그인 풀림·서버 확인 실패) 보이지도 지우지도 않는다 — 비우지 않고 연다
    if (job.accountId && !input.account) return { kind: "memory-only" };
    // 지금 계정에 보일 결과(findPast 와 같은 조건)만 묻는다 — 확인된 다른 계정의 것·주인 없는 것은 지금까지처럼 대신한다
    if (resultVerdict(job.accountId, input.account) !== "show" || job.id === input.agreedPastId) return { kind: "save" };
    // 직접 올리기: 파일을 고를 때 카드로 보고 있었거나 결과 화면을 이미 본 결과면 묻지 않는다
    if (direct && (job.id === input.seenPastId || input.shown?.has(job.id))) return { kind: "save" };
    return { kind: "confirm", past: job };
  } catch {
    // 확인하지 못했으면 지우지 않는다
    return { kind: "memory-only" };
  }
}

// ── 다른 탭에서 변환이 도는 동안 ──────────────────────────────────────────────
// 같은 시험지를 한 번 더 변환하면 크레딧이 두 번 나가고, 새 작업의 저장(saveJob)이 도는 탭의 기록을 비운다.
// 그동안 '이어서 하기' 카드를 보이지 않고 저절로 이어 가지 않으며, 변환을 시작하지 않는다. 올려 둔 시험지 보관본은 지우지 않는다.

/**
 * 다른 탭에서 변환이 도는 중인가. 읽지 못했거나 판정이 실패하면 아니다(막지 않는다 — 평소대로).
 * 이 탭이 도는 것도 잠금이 잡혀 true 이므로, 이 탭의 변환이 도는 화면에서는 부르지 않는다.
 */
export async function isOtherTabConverting(deps: ReplaceDeps): Promise<boolean> {
  try {
    const read = await deps.peekLatestJob();
    return read.ok && !!read.job && (await deps.isJobRunningElsewhere(read.job));
  } catch {
    return false;
  }
}

/** 변환 **시작**도 막는가 — 이 값만 false 로 바꾸면 시작 전·시작 API 직전의 확인이 꺼진다(카드 숨김·저장 직전 확인은 그대로) */
export const START_CHECKS_OTHER_TAB: boolean = true;

export const isStartBlocked = (deps: ReplaceDeps): Promise<boolean> =>
  START_CHECKS_OTHER_TAB ? isOtherTabConverting(deps) : Promise.resolve(false);

/**
 * 시작 API 직전의 두 번째 확인 — 문제 사진을 만드는 동안(길 수 있다) 다른 탭이 변환을 시작했을 수 있다.
 * 막히면 서버에 아무것도 보내지 않고 onBlocked 를 부른 뒤 던진다(conversion-flow 는 '같은 요청 다시'로 멈춘다).
 * sent: 이 변환이 전에 시작 요청을 보낸 적이 있는가 — 있으면 서버에 이미 만들어졌을 수 있어 요청 번호를 버리면 안 된다.
 * 기다리는 사이에 이 변환이 버려졌으면(alive: false — 로그아웃·다른 계정) 역시 보내지 않는다.
 */
export function guardStart<Body, Reply>(
  start: (body: Body) => Promise<Reply>,
  checks: { blocked(): Promise<boolean>; alive(): boolean; onBlocked(sent: boolean): void },
): (body: Body) => Promise<Reply> {
  let sent = false;
  return async (body) => {
    const blocked = await checks.blocked();
    if (!checks.alive()) throw new Error("버려진 변환 — 시작 요청을 보내지 않음");
    if (blocked) {
      checks.onBlocked(sent);
      throw new Error("다른 탭에서 변환이 도는 중 — 시작 요청을 보내지 않음");
    }
    sent = true;
    return start(body);
  };
}

// ── 다른 창이 변환을 마친 뒤의 [변환하기] ──────────────────────────────────────
// 그대로 시작하면 크레딧이 또 나가고 새 작업의 저장(saveJob)이 그 결과의 보관본을 대신한다. 같은 시험지인지는 알 수 없어 묻지 않고,
// 첫 누름에는 안내만 하고 안내를 본 뒤 한 번 더 누르면 시작한다.

/**
 * 안내해야 하는 작업의 번호 — 보관한 마지막 작업이 ① 이 탭이 지금 시험지를 연 때보다 나중에 만들어졌고 ② 이 화면이 결과 화면을 보여 준
 * 것이 아니고(createShownResults) ③ 지금 확인된 계정의 것이며 성공한 문제가 있고 ④ 도는 중이 아닐 때만. 그 밖에는(못 읽음·판정 오류 포함)
 * null — 지금처럼 시작한다.
 */
export async function findResultElsewhere(
  input: { account: string | null; openedAt: number; shown: ReadonlySet<string> },
  deps: ReplaceDeps,
): Promise<string | null> {
  try {
    const read = await deps.peekLatestJob();
    if (!read.ok || !read.job) return null;
    const job = read.job;
    if (job.createdAt <= input.openedAt) return null;
    if (input.shown.has(job.id)) return null;
    if (resultVerdict(job.accountId, input.account) !== "show" || !job.items.some((item) => item.state === "ok")) return null;
    return (await deps.isJobRunningElsewhere(job)) ? null : job.id;
  } catch {
    return null;
  }
}

/**
 * 시험지를 열 때 앞 결과가 비워지지 않았으면(보관하지 않고 열었다 — 계정을 모름·보관함을 못 읽음·보관 거절 — 또는 [이어서 하기]로 보관본을
 * 다시 열었다) 열기 전의 결과가 보관함에 남아 있고, 새 변환의 저장(saveJob)이 그것을 대신한다. 새로 보관하며 연 시험지는 createSession 이
 * 그때 비워 걸릴 것이 없으므로 화면은 가리지 않고 늘 부른다. 안내해야 하는 작업의 번호 — ① 연 때보다 먼저(같은 때 포함) 만들어졌고(그 뒤의
 * 것은 findResultElsewhere) ② 지금 확인된 계정의 것이며 성공한 문제가 있고 파일함에 온전히 없고 ③ 이 화면이 카드로 보여 준 것도 동의한
 * 것도 아니고(known) ④ 도는 중이 아닐 때만. 결과 화면을 본 것이어도 뺄 이유가 없다(새 변환이 그 보관본을 대신하기는 같다). 그 밖에는(못 읽음·판정 오류 포함) null.
 */
export async function findResultLeft(
  input: { account: string | null; openedAt: number; known: ReadonlySet<string> },
  deps: ReplaceDeps,
): Promise<string | null> {
  try {
    const read = await deps.peekLatestJob();
    if (!read.ok || !read.job) return null;
    const job = read.job;
    if (job.createdAt > input.openedAt || input.known.has(job.id)) return null;
    if (resultVerdict(job.accountId, input.account) !== "show" || !job.items.some((item) => item.state === "ok") || pastIsSafeInBox(job)) return null;
    return (await deps.isJobRunningElsewhere(job)) ? null : job.id;
  } catch {
    return null;
  }
}

/** 안내가 화면에 보이고 이만큼 지난 누름만 동의다 — 더블클릭(윈도 기본 0.5초)이나 Enter 를 누르고 있는 것이 '안내 + 동의'가 되지 않게 */
export const AGREE_AFTER_MS = 800;

/**
 * 파일을 **고른 때**(pickedAt) 이 화면에 지난 결과 카드로 보이던 작업 번호(§4-2b). 고른 뒤에 뜬 카드(파일을 읽는 사이·파일 고르기 창 뒤)나
 * 막 뜬 카드(AGREE_AFTER_MS 안)는 본 것이 아니다.
 */
export const seenPastId = (card: { id: string; since: number } | null, pickedAt: number): string | null =>
  card && pickedAt - card.since >= AGREE_AFTER_MS ? card.id : null;

/**
 * 이 화면이 결과 화면(done)을 보여 준 작업의 번호 — 그 결과에는 묻지 않는다(checkBeforeReplace·findResultElsewhere).
 * 이 탭이 변환을 시작했다는 것은 근거가 아니다: 화면만 닫힌 변환(T3)은 끝나도 아무도 본 적이 없다.
 */
export function createShownResults() {
  /** 흐름마다 마지막으로 정해진 작업 번호 */
  const jobOf = new WeakMap<object, string>();
  const shown = new Set<string>();
  return {
    /** 흐름의 작업 번호를 적는다 — 시작 요청을 보낼 때(번호를 바꿔 다시 보내면 덮어쓴다), 지난 결과를 열 때 */
    made(flow: object, jobId: string): void {
      jobOf.set(flow, jobId);
    },
    /** 화면이 그 흐름의 결과 화면을 보여 주었다 */
    show(flow: object): void {
      const id = jobOf.get(flow);
      if (id !== undefined) shown.add(id);
    },
    ids: shown as ReadonlySet<string>,
  };
}

/** '한 번 더 누르면 새로 변환'의 동의 — 작업 번호 하나에만 유효하다. 화면은 새 시험지를 열거나 로그아웃·계정이 바뀌면 clear 한다. */
export function createReplaceConsent() {
  let jobId: string | null = null;
  /** 안내가 보인 때(또는 그 뒤의 너무 빠른 누름) — 아직 안 보였으면 null */
  let since: number | null = null;
  return {
    /** [변환하기]를 누름(at: 누른 때). true 면 시작해도 된다. false 면 안내를 보이고, 화면에 그려지면 shown 을 부른다 */
    press(id: string, at: number): boolean {
      if (id !== jobId) {
        jobId = id;
        since = null;
        return false;
      }
      if (since === null) return false;
      if (at - since >= AGREE_AFTER_MS) return true;
      // 너무 빠른 누름은 세지 않고 여기서부터 다시 잰다
      since = Math.max(since, at);
      return false;
    },
    shown(at: number): void {
      if (jobId !== null && since === null) since = at;
    },
    clear(): void {
      jobId = null;
      since = null;
    },
  };
}

/**
 * 메모리에 남은 끝난 결과를 닫아도 잃는 것이 없는가(§4-2b) — ① 성공한 문제가 없다 ② 파일함에 지금 정답 그대로 보관돼 있다
 * ③ 보관함(stored: saveAnswers 뒤에 읽은 것. 저장소를 믿을 수 없으면 null 을 넘긴다)에서 같은 작업이 지금 정답 그대로 읽힌다.
 * 작업 번호는 흐름 밖에 알려지지 않아, 주인·이름·문제별 결과·정답이 모두 같은 것을 '같은 작업'으로 본다(그러면 지난 결과에서 똑같이 다시 열린다).
 */
export function keptResultIsSafe(
  state: Pick<FlowState, "fileName" | "items" | "answers" | "box" | "boxAnswersKey">,
  owner: string | null,
  stored: StoredJob | null,
): boolean {
  if (!state.items.some((item) => item.state === "ok")) return true;
  if (state.box.status === "saved" && !boxIsStale(state)) return true;
  if (!stored || !owner || stored.accountId !== owner) return false;
  return (
    stored.fileName === state.fileName &&
    stored.items.length === state.items.length &&
    stored.items.every((item, i) => {
      const shown = state.items[i];
      return shown.state === "ok" ? item.state === "ok" && JSON.stringify(item.problem) === JSON.stringify(shown.problem) : item.state !== "ok";
    }) &&
    answersKey(normalizeStored(stored.answers, stored.items.length)) === answersKey(state.answers)
  );
}

/**
 * 파일이 왔고, 메모리에 남은 변환이 **내 것이며 이미 끝난 결과**면 부팅 판단 전에 먼저 닫는다 — 그래야 planBoot 가 만료 정리·꺼짐 판정·지난 결과·이어서 하기를
 * 빠짐없이 탄다(attach-kept 는 이 넷을 건너뛴다). 도는 중인 변환·남의 것·만료 알림(expired)은 닫지 않는다.
 */
export function shouldCloseFinishedKept(input: {
  incoming: Incoming;
  kept: { owner: string | null } | null;
  account: string | null;
  step: string | null;
}): boolean {
  return input.incoming === "files" && keptAction(input.kept, input.account) === "attach" && input.step === "done";
}

/** 파일함 보관·갈아 끼우기가 도는 중인 상태 — 이 동안은 끝난 결과를 닫지 않는다(끊지 않는다) */
export const isBoxBusy = (status: string): boolean => status === "saving" || status === "choosing" || status === "syncing";

/** 지금 파일함에서 하는 일 — 휴대폰에서 같은 줄의 파일을 갈아 끼우는 중이면 box 는 saved 그대로라 boxSync 를 본다 */
export const boxWorkState = (state: { box: { status: string }; boxSync: string }): string =>
  state.boxSync === "syncing" ? "syncing" : state.box.status;

export const BOX_WAIT_MS = 10_000;

/**
 * 파일함 보관이 끝나기를 기다린다(최대 maxMs). 끝났으면(또는 처음부터 안 돌았으면) true, 시간이 다 되도록 안 끝났으면 false.
 * 끊지 않는다 — idle·failed 에서 새 보관을 시작시키지도 않는다(상태만 읽는다).
 */
export async function waitForBoxToSettle(
  status: () => string,
  options: { sleep(ms: number): Promise<void>; now(): number; maxMs?: number; pollMs?: number },
): Promise<boolean> {
  const maxMs = options.maxMs ?? BOX_WAIT_MS;
  const pollMs = options.pollMs ?? 100;
  const startedAt = options.now();
  while (isBoxBusy(status())) {
    if (options.now() - startedAt >= maxMs) return false;
    await options.sleep(pollMs);
  }
  return true;
}
