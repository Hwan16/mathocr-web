"use client";

// /convert 화면 흐름(12-15 개정 — docs/WEB_CONVERT_FLOW_SPEC_2026-12-15.md): 올리기 → 곧바로 문제 확인(직접 긋기) → 변환·받기.
//   · 올리자마자 문제 확인 화면이다. AI 자동 인식은 카드의 버튼을 눌렀을 때만 돈다(앞 20쪽, 찾은 쪽은 건너뜀, 직접 그린 박스는 남김).
//   · 로그인은 비용이 드는 [AI 자동 인식]·[변환하기]를 누를 때만 요구한다(gate.ts). 가입·로그인 뒤에는 AI 인식은 이어서 하고,
//     변환은 저절로 시작하지 않는다 — 확인 화면으로 돌아와 [변환하기]를 다시 눌러야 한다. 무엇을 하려던 것인지는 세션에 적어 둔다(signup-intent.ts).
//   · 쪽은 화면 순서(index)와 올린 순서(orig)를 따로 가진다. 쪽별 상태(찾는 중·다시 찾기)는 orig 로 붙어 순서를 바꿔도 그 쪽을 따라간다(page-order.ts).
// [변환] 뒤의 일은 conversion-flow.ts 가 하고, 이 화면은 지켜보며 보여 준다(ConvertStage).
//
// 올린 파일·찾은 박스·쪽 순서·마지막 변환은 IndexedDB 에 둔다(인증 메일·로그인 화면에 다녀와도 이어서 하게).
// 늦게 끝난 비동기 작업이 새 문서를 덮지 않도록, 문서를 바꿀 때마다 generation 을 올려 확인한다.

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { trackEvent } from "@/lib/analytics";
import {
  AI_CARD,
  APP_PROMO,
  AUTH_EXPIRED,
  BLOCKED,
  BLOCKED_ACTIONS,
  FILE_ERROR,
  FREE_USED,
  HANDOFF,
  RESULT,
  SIGNUP,
  START_ERROR,
  UPLOAD,
  type BlockCode,
  type FileProblemCode,
} from "@/lib/web-convert/copy";
import { integrateDetected, MAX_AUTO_PAGES, pickDetectTargets } from "@/lib/web-convert/detect-merge";
import { defaultExamName, effectiveExamName, normalizeExamNameInput } from "@/lib/web-convert/exam-name";
import { movePage, orderOf, restoreLayout } from "@/lib/web-convert/page-order";
import { pendingIntentOf, pendingPageIndex, pendingViaOf, signupEntered, signupSheetClosed, type SignupEntry, type SignupIntent } from "@/lib/web-convert/signup-intent";
import {
  appendSessionFiles,
  createSession,
  deleteAllSessions,
  deleteSession,
  loadLatestSession,
  loadSessionFiles,
  newId,
  purgeExpiredSessions,
  updateSession,
  type StoredSession,
} from "@/lib/web-convert/browser/session-store";
import { createAccountGuard, type AccountGuard } from "@/lib/web-convert/browser/account-guard";
import { browserAccountForStore, mayStoreUpload, ownerToAttach, resumableSession } from "@/lib/web-convert/ownership";
import {
  checkBeforeReplace,
  createReplaceConsent,
  createShownResults,
  decideHandoff,
  findResultElsewhere,
  findResultLeft,
  guardStart,
  isOtherTabConverting,
  isStartBlocked,
  findPast,
  isBoxBusy,
  isForeignHandoff,
  keptResultIsSafe,
  planBoot,
  readingOnce,
  seenPastId,
  shouldCloseFinishedKept,
  waitForBoxToSettle,
  type BootDeps,
  type ReplaceDeps,
} from "@/lib/web-convert/browser/boot-plan";
import { clearHandoff, takeHandoff, type Handoff } from "@/lib/web-convert/browser/handoff";
import { checkPhotoCount } from "@/lib/web-convert/browser/input-limits";
import type { NormBox } from "@/lib/web-convert/browser/layout-refine";
import {
  addFigure,
  addProblem,
  allProblems,
  clearSelection,
  deleteFigure,
  deleteProblem,
  editStats,
  emptyPages,
  figureCount,
  isPageBoxesList,
  setBoxGeometry,
  toggleProblem,
  type LimitInput,
  type PageBoxes,
} from "@/lib/web-convert/selection";
import {
  afterUserEdit,
  applyAutoPick,
  autoPickForRestored,
  freshAutoPick,
  refitToLimit,
  type AutoPickNotice,
  type AutoPickState,
} from "@/lib/web-convert/auto-pick";
import { aiResultLine } from "@/lib/web-convert/ai-result";
import { createCheckLock, type CheckLock, type Checking } from "@/lib/web-convert/check-lock";
import { consumeResultPromo, createPromoSession, isResultOpen, markPromoOpened, PROMO_DELAY_MS, type PromoGate } from "@/lib/web-convert/app-promo";
import {
  chargeRedirect,
  confirmedRemaining,
  outOfCredits,
  resultChargeHref,
  serverReportedOutOfCredits,
  type ChargeRedirectFrom,
} from "@/lib/web-convert/charge-route";
import { summarize } from "@/lib/web-convert/outcome";
import { openPastFlow, startFlow, type FileBoxHint, type Flow, type StartError } from "@/lib/web-convert/browser/conversion-flow";
import { deleteJobs, deleteJobsIfLatest, isJobRunningElsewhere, keepableJobLock, loadJobImages, loadLatestJob, peekLatestJob, type StoredJob } from "@/lib/web-convert/browser/job-store";
import { prepareProblems } from "@/lib/web-convert/browser/prepare-problems";
import { purgeForeignStored } from "@/lib/web-convert/browser/shared-pc";
import { finishPendingWipe, readSignOutStamp, signedOutSince, watchSignOut, wipeStoredData } from "@/lib/web-convert/browser/sign-out";
import { clearUploadedHere, markUploadedHere, wasUploadedHere } from "@/lib/web-convert/browser/tab-marker";
import ConvertHeader, { type HeaderStage } from "@/components/convert/ConvertHeader";
import { creditExpiry } from "@/lib/web-convert/credit-expiry";
import AppPromoDialog, { type AppPromoTrigger } from "@/components/convert/AppPromoDialog";
import PastResultCard from "@/components/convert/PastResultCard";
import PendingNewCard from "@/components/convert/PendingNewCard";
import UploadDrop, { ResumeCard, type UploadMethod } from "@/components/convert/UploadDrop";
import type { AiCardState } from "@/components/convert/AiCard";
import SignupSheet from "@/components/convert/SignupSheet";
import VerifyWait from "@/components/convert/VerifyWait";
import StateNotice from "@/components/convert/StateNotice";
import SendToMeButton from "@/components/convert/SendToMeButton";
import { AlertIcon, CloseIcon, FolderIcon } from "@/components/convert/icons";
import { button, page as pageClass, surface } from "@/components/convert/ui";
import CheckScreen from "./CheckScreen";
import ConvertStage from "./ConvertStage";
import { currentAccountId } from "./account";
import { fetchMe, reconcileFreeLimit, type Me, type MeState } from "./api";
import { detectPages } from "./detect-pages";
import { browserFlowDeps } from "./flow-deps";
import { afterSignupAction, barBlockFromMe, blockFromMe, decideGate, decideStart, retryActionFor, reusableMe } from "./gate";
import { appendPhotos, FileProblemError, loadDocument, withPageOrder, withPages, type LoadedDocument } from "./load-document";
import { offerOf } from "./offer";

const LOGIN_HREF = "/auth/login?redirect=%2Fconvert";

/** 올리기 → 문제 확인(12-15: 올린 직후 미리보기·찾는 중 화면은 없다) */
type Phase = "upload" | "check";
/** 홈에서 올려 [새 시험지 열기]를 기다리는 파일. pastId: 그때 보인 '지워지는' 지난 결과의 번호(동의의 대상) */
type PendingNew = { files: File[]; method: UploadMethod; name: string; pastId: string | null };
/** openFiles 의 끝 — opened: 열었다 · busy: 다른 탭에서 도는 중이라 열지 않았다 · confirm: §4-3 화면을 놓았다 · dropped: 로그아웃·떠남으로 버렸다 */
type OpenResult = "opened" | "busy" | "confirm" | "dropped";
/** 가입·로그인 창 — 하려던 일(intent)과 [이 쪽 찾기]로 눌렀던 쪽(page)은 창 상태에만 두고, 인증으로 들어갈 때 세션에 적는다(signupEntered) */
type Gate = ({ kind: "signup" } & SignupEntry) | ({ kind: "verify"; email: string; password: string } & SignupEntry) | null;
/**
 * 화면 전체를 대신하는 안내. afterConvert: 방금 변환을 마친 경우.
 * back: 안내를 닫고 돌아갈 곳(문제 확인 / 받은 결과)
 * intent: [AI 자동 인식]·[변환하기]를 눌러 막힌 경우 — [다시 시도]가 그 일을 다시 시도한다(없으면 변환 시작이 막힌 안내)
 * page: [이 쪽 찾기]로 막힌 경우 그 쪽(올린 순서 번호) — [다시 시도]가 앞 20쪽이 아니라 그 쪽만 다시 찾는다
 */
type Notice =
  | { kind: "blocked"; code: BlockCode; afterConvert?: boolean; back?: "check" | "result"; intent?: SignupIntent; page?: number }
  | { kind: "auth"; back?: "check" | "result" }
  | null;

/**
 * 앱 안에서 다른 화면에 다녀와도 하던 변환을 잃지 않게(새로고침·창 닫기에는 남지 않는다).
 * promo: 이 변환의 '첫 변환 뒤 PC 프로그램 안내' 판정(app-promo.ts) — 변환과 함께 다니므로 다녀와도 한 번만 뜬다. 저장소에는 아무것도 남기지 않는다.
 */
let kept: { flow: Flow; owner: string | null; promo: PromoGate } | null = null;

/**
 * 시작 API 직전의 확인(guardStart)에 막힌 변환. first: 서버에 아무것도 보낸 적 없다 · resend: 전에 보낸 적이 있어 요청 번호를 지켜야 한다.
 * 흐름에 붙여 두어, 그 사이 화면을 나갔다 돌아왔어도 지금 보고 있는 화면이 처리한다(단계 변화 효과).
 */
const blockedStarts = new WeakMap<Flow, "first" | "resend">();
/** 흐름의 '변환 중' 잠금 — 화면만 닫을 때(부팅에서 계정을 모름) 도는 변환이 끝날 때까지 이어 쥔다(T3) */
const flowLocks = new WeakMap<Flow, ReturnType<typeof keepableJobLock>>();
/** 결과 화면을 보여 준 작업 번호 — 그 결과에는 다시 묻지 않는다. 이 탭이 만들었어도 화면이 보여 준 적 없으면 묻는다 */
const shownResults = createShownResults();
// 이 화면이 닫혀 있을 때(대시보드 등) 로그아웃해도 남겨 둔 변환은 버린다 — 다른 탭의 로그아웃(BroadcastChannel·storage 이벤트)과
// 같은 탭의 로그아웃(BroadcastChannel 이 없는 브라우저는 window 이벤트, N3) 모두.
const dropKept = () => {
  if (!kept) return;
  kept.flow.forget();
  kept = null;
};
if (typeof window !== "undefined") watchSignOut(dropKept);
const noSubscribe = () => () => {};
const noFlowState = () => null;
const noop = () => {};

/**
 * 홈에서 파일이 왔는데 메모리에 남은 내 변환이 이미 끝나 있으면(받은 결과 화면) 그 변환 화면을 닫는다(§4-1) — 닫아야 부팅 판단이 만료 정리·꺼짐 판정·
 * 지난 결과·이어서 하기를 빠짐없이 탄다(메모리의 변환을 다시 보여 주는 길은 그 넷을 건너뛴다). 사용자가 고친 정답은 닫기 전에 적어 둔다.
 *   · 파일함 보관이 도는 중(saving·choosing)이면 최대 10초 기다린다 — 끊지 않고, 보관이 안 돈 idle·failed 에서 새로 시작시키지도 않는다.
 *   · 10초가 지나도 도는 중이면 닫지 않는다(false) — 호출하는 쪽이 '아직 도는 중'으로 보고 그 화면을 그대로 보여 준다.
 *   · 닫아도 잃는 것이 없을 때만 닫는다(§4-2b) — 파일함에도 보관함에도 없이 이 화면 메모리에만 있는 결과는 남긴다(boot-plan.ts keptResultIsSafe).
 * 닫았으면 true. 기다리는 사이 로그아웃·계정 바뀜이 지나갔거나 화면을 떠났거나 변환이 바뀌었으면 건드리지 않는다(false).
 */
async function closeFinishedKept(stillValid: () => boolean, storageTrusted: () => boolean): Promise<boolean> {
  const target = kept;
  if (!target) return false;
  const settled = await waitForBoxToSettle(() => target.flow.getState().box.status, {
    sleep: (ms) => new Promise<void>((resolve) => window.setTimeout(resolve, ms)),
    now: () => Date.now(),
  });
  if (!settled || kept !== target || !stillValid()) return false;
  await target.flow.saveAnswers().catch(noop);
  if (kept !== target || !stillValid()) return false;
  // 방금 적은 것을 읽어 확인한다 — 저장 공간이 차거나 막혀 못 적었을 수 있다
  const stored = storageTrusted() ? await peekLatestJob() : null;
  if (kept !== target || !stillValid()) return false;
  if (!keptResultIsSafe(target.flow.getState(), target.owner, stored?.ok ? stored.job : null)) return false;
  target.flow.dispose();
  kept = null;
  return true;
}

/** 서버 확인 결과가 로그아웃일 때 화면 상태 */
const LOGGED_OUT: MeState = { status: "logged_out", enabled: true };

/** 보관한 시험지·결과 읽기·지우기(boot-plan.ts 가 쓴다) */
const storedDeps: BootDeps = { loadLatestJob, deleteJobs, isJobRunningElsewhere, loadLatestSession, purgeExpiredSessions, deleteAllSessions, wasUploadedHere };

/** '다른 탭에서 변환 중인가'를 읽는 것(boot-plan.ts isOtherTabConverting) — 읽기만 한다 */
const replaceDeps: ReplaceDeps = { peekLatestJob, isJobRunningElsewhere };

/** 다른 탭에서 변환이 도는 중인가 — 보관한 마지막 작업이 끝나지 않았고 다른 탭이 그 잠금을 쥐고 있을 때(F6: 그 사이에는 요금제로 옮기지 않는다) */
async function jobRunningElsewhere(): Promise<boolean> {
  const job = await loadLatestJob();
  return !!job && (await isJobRunningElsewhere(job));
}

/**
 * 이 문서가 '뒤로·앞으로 가기'로 열렸나(F6 수정 라운드 1) — 요금제에서 뒤로 온 사람을 부팅 이동이 다시 요금제로 되튕기지 않게 한다.
 * 브라우저의 탐색 기록 정보(performance navigation timing)만 본다 — 아무것도 저장하지 않는다(공용 PC 원칙: 저장소·쿠키 금지).
 * 알 수 없으면(옛 브라우저·오류) false 라 지금까지처럼 움직인다.
 */
function openedByHistory(): boolean {
  try {
    const entry = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    return entry?.type === "back_forward";
  } catch {
    return false;
  }
}

/** 계측(§7-1)의 code 값. 표에 없는 이유(서버 장애)는 보내지 않는다. */
function blockedEventCode(code: BlockCode, serverCode?: string): string | null {
  switch (code) {
    case "no_credits":
      return "insufficient";
    case "expired":
      return "expired";
    case "web_free_exhausted":
      return "web_free_limit";
    case "disabled":
      return "disabled";
    case "daily":
    case "convert_daily":
      return serverCode?.includes("cost_cap") ? "cost_cap" : "ip_limit";
    case "free_cost_cap":
      return "cost_cap";
    case "datacenter":
      return "ip_limit";
    default:
      return null;
  }
}

function sizeBucket(files: readonly File[]): string {
  const mb = files.reduce((n, f) => n + f.size, 0) / (1024 * 1024);
  return mb < 1 ? "0-1" : mb < 5 ? "1-5" : mb < 10 ? "5-10" : mb <= 30 ? "10-30" : "30+";
}

const problemCodeOf = (err: unknown): FileProblemCode => {
  if (err instanceof FileProblemError) return err.code;
  console.warn("[web-convert] 파일 열기 실패", err);
  return "unknown";
};

/** 화면을 바꾸지 않고 알릴 때 — 사진 더하기 실패, 다시 찾기가 하루 한도에 막힘 */
function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <div
      role="alert"
      className="fixed inset-x-4 bottom-40 z-40 mx-auto flex max-w-[520px] items-start gap-2.5 rounded-lg border border-zinc-200 bg-white px-4 py-3 text-sm text-red-700 shadow-[0_8px_24px_-12px_rgba(24,24,27,.3)] md:bottom-28"
    >
      <AlertIcon size={18} className="mt-px shrink-0" />
      <span className="flex-1">{message}</span>
      <button type="button" onClick={onClose} aria-label={SIGNUP.close} className="shrink-0 text-zinc-500 hover:text-zinc-700">
        <CloseIcon size={18} />
      </button>
    </div>
  );
}

export default function ConvertApp() {
  const [phase, setPhase] = useState<Phase>("upload");
  const [me, setMeState] = useState<MeState | null>(null);
  const [doc, setDoc] = useState<LoadedDocument | null>(null);
  const [boxes, setBoxesState] = useState<PageBoxes[]>([]);
  /** AI 가 지금 찾고 있는 쪽(올린 순서 번호) — 쪽 순서를 바꿔도 그 쪽을 따라간다 */
  const [working, setWorking] = useState<ReadonlySet<number>>(() => new Set());
  /** AI 자동 인식 진행(null = 돌고 있지 않음) */
  const [aiRun, setAiRun] = useState<{ done: number; total: number; stopping: boolean } | null>(null);
  /** AI 카드의 결과 한 줄(다 찾음·멈춤·일부 실패·하루 한도·로그인 풀림 — 풀림은 [로그인] 링크가 붙는다) */
  const [aiMsg, setAiMsg] = useState<{ message: string; tone: "ok" | "warn"; login?: { href: string; label: string } } | null>(null);
  /** AI 를 한 번이라도 돌렸다 — 안 찾은 쪽에 [이 쪽 찾기]를 보인다 */
  const [aiTouched, setAiTouched] = useState(false);
  /** 가입·로그인 뒤 확인 화면으로 돌아왔을 때의 한 줄 안내(박스를 고치면 거둔다) */
  const [flowNote, setFlowNote] = useState<string | null>(null);
  /** 쪽이 많은 PDF 를 읽는 동안의 진행 */
  const [loadProgress, setLoadProgress] = useState<{ done: number; total: number } | null>(null);
  const [gate, setGate] = useState<Gate>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [resume, setResume] = useState<StoredSession | null>(null);
  const [fileError, setFileError] = useState<FileProblemCode | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  /** 쪽 하나만 찾는 중인 쪽(올린 순서 번호) */
  const [retrying, setRetrying] = useState<number | null>(null);
  /** 서버가 로그인·크레딧을 확인하는 중인 일 — 누른 버튼에 '확인하는 중'을 보이고 다른 행동 버튼을 잠근다(check-lock.ts) */
  const [checking, setChecking] = useState<Checking | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  /** 이 브라우저에 남은 지난 변환 */
  const [past, setPast] = useState<StoredJob | null>(null);
  /**
   * 홈에서 올린 파일이 [새 시험지 열기]를 기다린다(§4-3) — 지난 결과가 내 파일함에 온전히 없어, 새 시험지를 열면 지워지기 때문이다.
   * 파일은 이 메모리에만 있다. 지난 결과를 열거나 다른 파일을 올리거나 로그아웃·계정이 바뀌거나 [취소]·[새 시험지 열기]를 누르면 비운다.
   */
  const [pendingNew, setPendingNewState] = useState<PendingNew | null>(null);
  const pendingNewRef = useRef<PendingNew | null>(null);
  /**
   * 파일을 쓰지 않았거나 시작하지 않았을 때 보이는 한 줄 — busy: 도는 변환(이 탭 또는 다른 탭)이 있다(진행 화면 위·올리기 화면) ·
   * screen_only: 끝난 결과가 이 화면에만 있어 닫지 않았다(결과 화면 위) · expired: 홈에서 맡긴 파일을 잃었거나 앞사람 것이다(올리기 화면) ·
   * elsewhere: 다른 탭에서 변환이 도는 중이라 [다시 시도]를 보내지 않았다(멈춘 화면 위)
   */
  const [handoffNote, setHandoffNote] = useState<"busy" | "expired" | "screen_only" | "elsewhere" | null>(null);
  /** 다른 탭에서 변환이 돌지 않는다고 확인한 '이어서 하기' 시험지 — 확인한 것만 카드로 보인다 */
  const [resumeClear, setResumeClear] = useState<StoredSession | null>(null);
  /** 시작 전 '다른 탭에서 변환 중인가' 확인이 도는 중 — 두 번 눌러도 한 번만 시작한다 */
  const startCheckRef = useRef(false);
  /** 지금 시험지를 연 때(올리기·이어서 하기 — 사진 더하기·쪽 순서로는 바뀌지 않는다)와, 다른 창의 결과 안내에 대한 동의 */
  const openedAtRef = useRef(0);
  const consentRef = useRef(createReplaceConsent());
  /** 카드의 [이어서 하기]가 다른 창을 확인하는 중 — 두 번 눌러도 한 번만 연다 */
  const resumeCheckRef = useRef(false);
  /** 화면에 '지난 변환 결과' 카드로 보이는 작업(번호·보이기 시작한 때)과 파일 고르기 창을 연 때 — 직접 올리기가 '보고 올린 것'을 가린다(§4-2b) */
  const shownCardRef = useRef<{ id: string; since: number } | null>(null);
  const pickerOpenedRef = useRef(0);
  /** 지금 시험지를 열 때 보았거나 동의한 지난 결과 번호 — [변환하기]가 다시 묻지 않는다(findResultLeft) */
  const knownPastRef = useRef<ReadonlySet<string>>(new Set());
  /** [지우기]했거나 사진이 없어 버린 지난 결과 — 다시 읽을 때 되살리지 않는다 */
  const droppedPastRef = useRef<string | null>(null);
  /**
   * 이 화면을 떠났다(앱 안 뒤로 가기 등) — 언마운트된 화면의 남은 비동기 일은 저장·이동·주인 적기·메모리의 변환 닫기를 하지 않는다(§4-5 E16).
   * 로그아웃은 epoch 가 따로 본다. 개발 모드의 두 번 마운트는 정리 뒤 곧바로 다시 걸려(동기) 떠난 것으로 남지 않는다.
   */
  const unmountedRef = useRef(false);
  /** 한도 때문에 앞에서부터만 골라 둔 경우의 안내(사용자가 박스를 고치면 거둔다) */
  const [autoNotice, setAutoNotice] = useState<AutoPickNotice | null>(null);
  /** PC 프로그램 안내 팝업 — 무엇이 열었는지(분석용: done = 첫 변환의 결과 화면이 열려 자동으로, link = 맨 아래 링크). 닫혀 있으면 null */
  const [appPromo, setAppPromo] = useState<AppPromoTrigger | null>(null);
  /**
   * 결과 화면에서 [문제 다시 고르기]를 눌렀고 서버 확인(로그인·막힘·한도)이 끝나기 전 — 문제 확인 화면을 먼저 보여 주고,
   * 받은 결과(flow)는 그대로 쥐고 있어 확인에서 막히면 [받은 결과 보기]로 돌아올 수 있다.
   */
  const [leaving, setLeaving] = useState(false);
  const flowState = useSyncExternalStore(flow?.subscribe ?? noSubscribe, flow?.getState ?? noFlowState, noFlowState);

  const leavingRef = useRef(false);
  /** 결과 화면에서 돌아온 시각 — 같은 자리를 두 번 눌렀을 때 새 화면의 박스·변환 버튼이 눌리지 않게 잠깐 무시한다 */
  const arrivedAt = useRef(Number.NEGATIVE_INFINITY);
  const proceedSeq = useRef(0);
  const docRef = useRef<LoadedDocument | null>(null);
  const sessionRef = useRef<StoredSession | null>(null);
  /** 시험지 이름 칸에 사용자가 적어 정리한 이름(§2). null = 고친 적 없음(올린 파일 이름을 따라간다). 화면(state)과 [변환하기]가 읽는 값(ref)을 같이 둔다 */
  const examNameRef = useRef<string | null>(null);
  const [examNameEdited, setExamNameEdited] = useState<string | null>(null);
  const boxesRef = useRef<PageBoxes[]>([]);
  const deletedRef = useRef(0);
  const generation = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const loadingRef = useRef(false);
  /** AI 인식·쪽 하나 찾기가 돌고 있다 — 같은 틱의 연타를 막는 동기 자물쇠(state 는 다음 그리기에야 바뀐다). 문서를 바꾸면 풀린다 */
  const aiBusyRef = useRef(false);
  /** 서버 확인 하나가 도는 동안 같은 일을 다시 시작하지 않는 동기 자물쇠(연타 한 번으로, 12-15 2차 F3) */
  const checkLockRef = useRef<CheckLock | null>(null);
  if (!checkLockRef.current) checkLockRef.current = createCheckLock(setChecking);
  const checkLock = checkLockRef.current;
  const bootRef = useRef<Promise<MeState> | null>(null);
  /**
   * 부팅 판단(꺼짐·지난 결과·이어서 하기 카드·홈에서 온 파일까지)이 끝나면 풀리는 약속 — 절대 실패하지 않는다. 부팅 중에 직접 올린 파일은
   * 서버 확인(bootRef)이 아니라 이 판단이 끝나기를 기다린다(§4-4). 꺼짐이 판정된 화면에 올리기가 끼어들어 읽는 중만 남지 않게.
   */
  const bootDoneRef = useRef<Promise<void> | null>(null);
  /** 부팅 결과가 '웹 변환 꺼짐'이었다 — guard.me() 는 부팅 중 로그아웃이 지나가면 enabled: true 로 덮이므로 부팅 결과를 따로 쥔다(로그아웃·계정 바뀜이면 비운다) */
  const bootDisabledRef = useRef(false);
  /** 홈에서 맡긴 것 — 첫 효과에서 한 번만 꺼내 부팅 판단이 쓴다 */
  const incomingRef = useRef<Handoff | null>(null);
  /** 홈에서 파일이 와서 부팅 동안 '읽는 중'을 내가 켰다 — 이때의 loadingRef 는 사용자가 올린 것이 아니다 */
  const handoffBusyRef = useRef(false);
  /** [새 시험지 열기]를 기다리는 동안 가려 둔 '이어서 하기' 시험지 — [취소]하면 카드로 되살린다 */
  const hiddenResumeRef = useRef<StoredSession | null>(null);
  /** 지난 결과 지우기가 끝나기를 기다리는 약속 — 그 전에 새 시험지를 저장하지 않는다(§4-3) */
  const pastDeletionRef = useRef<Promise<unknown> | null>(null);
  const flowRef = useRef<Flow | null>(null);
  /** 문서마다 하나 — 자동 고르기를 아직 해도 되는지(사용자가 고치거나 복원한 문서는 아니다) */
  const autoRef = useRef<AutoPickState>(freshAutoPick());
  /** 이 화면의 메모리에만 두는 '첫 변환 뒤 안내' 상태 — 저장소·쿠키에 남기지 않고, 로그아웃·다른 계정이면 forgetEverything 이 비운다 */
  const promoRef = useRef(createPromoSession());
  /** 지금 보고 있는 변환의 안내 판정(없으면 안내 없음) */
  const gateRef = useRef<PromoGate | null>(null);
  /**
   * 지금 누가 로그인해 있는지 지키는 컨트롤러(account-guard.ts) — 서버가 확인한 계정 번호(me.user_id)만 믿고,
   * 계정이 바뀌거나 로그아웃되면 열려 있던 것을 버린다. 서버 상태와 화면 상태(me)는 늘 같이 바뀐다.
   */
  const guardRef = useRef<AccountGuard<MeState> | null>(null);

  const setBoxes = (next: PageBoxes[]) => {
    boxesRef.current = next;
    setBoxesState(next);
  };
  const busyStart = () => {
    loadingRef.current = true;
    setLoading(true);
  };
  const busyEnd = () => {
    loadingRef.current = false;
    setLoading(false);
  };
  /** 기다리던 파일을 맡기거나(값) 비운다(null) — 화면(state)과 버튼이 읽는 값(ref)을 같이 바꾼다 */
  const setPendingNew = (next: PendingNew | null) => {
    pendingNewRef.current = next;
    if (!next) hiddenResumeRef.current = null;
    setPendingNewState(next);
  };
  /** 가려 뒀던 '이어서 하기' 카드를 되살린다 — 기다리던 파일을 버렸는데 새 시험지를 열지 않았을 때(E17) */
  const restoreResume = (hidden: StoredSession | null) => {
    if (!hidden) return;
    sessionRef.current = hidden;
    setResume(hidden);
  };

  const attachFlow = (next: Flow, owner: string | null, promo: PromoGate) => {
    kept = { flow: next, owner, promo };
    flowRef.current = next;
    gateRef.current = promo;
    setFlow(next);
  };

  const beginLeaving = () => {
    leavingRef.current = true;
    setLeaving(true);
  };
  const endLeaving = () => {
    if (!leavingRef.current) return;
    leavingRef.current = false;
    setLeaving(false);
  };

  /** 변환 화면을 닫는다. forget: 로그아웃·다른 계정 — 보관 기록에 더 쓰지 않는다. */
  const dropFlow = (forget = false) => {
    const current = flowRef.current;
    if (!current) return;
    if (forget) current.forget();
    else current.dispose();
    flowRef.current = null;
    gateRef.current = null;
    kept = null;
    endLeaving();
    setAppPromo(null);
    // 도는 변환이 끝나 닫으면(또는 화면에만 있던 결과를 닫으면) 그 안내도 거둔다
    setHandoffNote((note) => (note === "busy" || note === "screen_only" || note === "elsewhere" ? null : note));
    setFlow(null);
  };

  /**
   * 처음 고르기 — 사용자가 아직 박스를 고치지 않은 문서는 한도만큼 앞에서부터, 복원한 문서는 새로 찾은 쪽의 문제만 남은 한도 안에서(auto-pick.ts).
   * 한도는 서버가 방금 알려 준 값 — 서버 확인 전이면(me 없음) 아무것도 바꾸지 않는다.
   */
  const autoPickBoxes = (pages: PageBoxes[]): PageBoxes[] => {
    const status = guardRef.current?.me();
    const result = applyAutoPick(autoRef.current, pages, status?.status === "ok" ? status.me : null);
    autoRef.current = result.state;
    setAutoNotice(result.state.notice);
    return result.pages;
  };

  /** 사용자가 박스를 넣고·빼고·긋고·지우고·옮기고·크기를 바꿨다 — 이 문서에서는 이제 자동으로 바꾸지 않는다. */
  const userEdit = (next: PageBoxes[]) => {
    autoRef.current = afterUserEdit(autoRef.current, next);
    setAutoNotice(null);
    setFlowNote(null);
    edit(next);
  };

  /** AI 인식·쪽 순서·찾는 중 표시 — 문서를 갈아 끼우거나 버릴 때 모두 되돌린다 */
  const resetAi = () => {
    aiBusyRef.current = false;
    checkLock.reset();
    setAiRun(null);
    setAiMsg(null);
    setAiTouched(false);
    setWorking(new Set());
    setFlowNote(null);
    setRetrying(null);
  };

  /**
   * 결과 화면에서 돌아왔을 때 — 변환으로 줄어든 새 한도에 고른 문제를 다시 맞춘다(auto-pick.ts refitToLimit).
   * 한도를 넘으면 앞에서부터 한도만큼만 남기고 그 안내를 띄운다. 한도 안이면 아무것도 바꾸지 않는다.
   */
  const refitSelection = (limit: LimitInput) => {
    const result = refitToLimit(autoRef.current, boxesRef.current, limit);
    autoRef.current = result.state;
    setAutoNotice(result.state.notice);
    if (result.pages !== boxesRef.current) edit(result.pages);
  };

  /** 변환 중이 아닐 때만 박스를 고칠 수 있다(결과 화면에서 돌아오는 중에는 고칠 수 있다) */
  const canEditBoxes = () => !flowRef.current || leavingRef.current;
  /** 돌아온 직후 잠깐 — 같은 자리를 두 번 누른 클릭이 새 화면의 박스·변환 버튼에 닿지 않게 한다 */
  const justArrived = () => performance.now() - arrivedAt.current < 600;

  /** 로그아웃·다른 계정 — 이 화면에 열린 것도 모두 버린다(저장소는 부르는 쪽·sign-out.ts 가 지운다). */
  const forgetEverything = () => {
    proceedSeq.current++;
    generation.current++;
    consentRef.current.clear();
    // 홈에서 맡긴 파일·기다리던 파일은 앞사람의 것이다 — 다음 사람이 이어받지 않게
    clearHandoff();
    incomingRef.current = null;
    setPendingNew(null);
    setHandoffNote(null);
    bootDisabledRef.current = false;
    dropFlow(true);
    abortRef.current?.abort();
    docRef.current?.dispose();
    docRef.current = null;
    sessionRef.current = null;
    setExamNameValue(null);
    // 이 탭의 '같은 탭에서 올림' 표시도 — 다음 사람이 이 탭에서 로그인해도 앞사람 시험지를 자동으로 이어 가지 않게(N5)
    clearUploadedHere();
    // 앞사람이 '변환했다'는 기억·열려 있던 안내 팝업도 — 다음 계정의 첫 변환에서 안내가 정확히 한 번 뜨게
    promoRef.current.reset();
    gateRef.current = null;
    autoRef.current = freshAutoPick();
    endLeaving();
    setAppPromo(null);
    setAutoNotice(null);
    resetAi();
    setDoc(null);
    setBoxes([]);
    setGate(null);
    setNotice(null);
    setActiveId(null);
    setFileError(null);
    setHint(null);
    setResume(null);
    setPast(null);
    setPhase("upload");
  };

  // 서버가 확인한 계정이 앞사람과 다르면 앞사람 것을 버리고, 확인되는 즉시(어떤 화면 분기든) 저장소의 남의 흔적도 지운다 — account-guard.ts.
  // 계정 번호는 /api/web-convert/me 의 user_id 에서만 얻는다. 브라우저 쿠키(currentAccountId)는 로그아웃·바뀜을 알아채는 용도뿐.
  const guard = (guardRef.current ??= createAccountGuard<MeState>({
    fetchMe: () => fetchMe(),
    browserAccount: currentAccountId,
    readSignOutStamp,
    purgeForeign: purgeForeignStored,
    deleteAll: async () => void (await Promise.all([deleteAllSessions(), deleteJobs()])),
    wipeAll: () => wipeStoredData(),
    forgetEverything: () => forgetEverything(),
    setMe: setMeState,
    loggedOutState: LOGGED_OUT,
  }));
  const refreshMe = () => guard.refresh();
  /** 지금 믿을 수 있는 계정 번호 — 서버가 로그인과 번호를 확인한 상태에서만(아니면 null = 주인 없음) */
  const trustedAccount = () => guard.trusted();

  /**
   * F6(12-26): 크레딧이 0인 사람이 새 변환을 하려 하면 요금제 페이지(/charge)로 곧바로 보낸다. 언제 보낼지는 charge-route.ts(chargeRedirect)가 정하고,
   * 여기서는 그 규칙에 지금 화면의 사실(변환이 도는가·받을 결과를 들고 있는가·계정이 확인됐는가)을 넣어 따르기만 한다. 보냈으면 true.
   *   · 계측 web_charge_redirect 를 이동 직전에 보낸다(transport_type: beacon — 페이지가 바뀌어도 전송이 잘리지 않게).
   *   · open(부팅)·blocked(막힘)는 location.replace — 변환 화면이 기록에 남지 않아 '뒤로 가기'가 되돌아와 다시 튕기는 일이 없다(막힘 뒤 이동은 지금 화면이
   *     곧 요금제로 가야 하는 화면이라 기록에 남길 이유가 없다). new_doc 만 assign — 결과 화면에서 사용자가 누른 일이라 기록에 남아 뒤로 오면 결과 카드를 다시 본다.
   *     그렇게 뒤로 와 부팅이 다시 열려도(traversal) open 이동은 하지 않는다 — 요금제로 되튕기지 않는다.
   *   · 주소는 charge-route 의 고정 문자열뿐이다(받은 값을 이어 붙이지 않는다).
   *   · context.state: 서버에서 방금 받은 최신 me — 낡았을 수 있는 자리(서버 응답이 이유인 막힘·결과 화면)는 그것으로 정한다. 없으면 화면이 아는 me.
   */
  type ChargeContext = { code?: string; hasResult?: boolean; busy?: boolean; runningElsewhere?: boolean; state?: MeState | null };
  /** 옮겨야 하면 요금제 주소, 아니면 null — 규칙은 chargeRedirect 가 정하고 여기서는 지금 화면의 사실을 넣기만 한다(옮기지는 않는다) */
  const chargeTarget = (from: ChargeRedirectFrom, context: ChargeContext = {}): string | null => {
    // 떠난 화면은 어떤 경우에도 주소를 바꾸지 않는다(지금 보고 있는 화면을 끌고 가지 않게)
    if (unmountedRef.current) return null;
    const step = flowRef.current?.getState().step;
    return chargeRedirect({
      from,
      state: context.state ?? guard.me(),
      trusted: trustedAccount() !== null,
      // 이 화면에서 변환이 도는 중이거나, 다른 탭에서 도는 중이면 어떤 경우에도 옮기지 않는다
      running: step === "preparing" || step === "starting" || step === "converting" || context.runningElsewhere === true,
      hasResult: context.hasResult ?? false,
      busy: context.busy ?? false,
      code: context.code,
      traversal: from === "open" && openedByHistory(),
    });
  };
  /** 요금제로 옮긴다 — 계측을 이동 직전에 보내고, new_doc 만 assign(기록에 남김), 나머지는 replace */
  const leaveForCharge = (from: ChargeRedirectFrom, href: string) => {
    trackEvent("web_charge_redirect", { from, transport_type: "beacon" });
    if (from === "new_doc") window.location.assign(href);
    else window.location.replace(href);
  };
  const goCharge = (from: ChargeRedirectFrom, context: ChargeContext = {}): boolean => {
    const href = chargeTarget(from, context);
    if (!href) return false;
    leaveForCharge(from, href);
    return true;
  };

  /** 이 화면이 받을 결과(받은 문제가 있는 결과)를 들고 있나 */
  const holdsResult = () => !!flowRef.current?.getState().items.some((i) => i.state === "ok");

  /**
   * 서버 응답이 '크레딧이 없다'였던 자리(막힘·시작 거절) — 화면이 들고 있는 me 는 낡았을 수 있다(다른 탭·PC 앱이 크레딧을 먼저 썼다).
   * 그래서 최신 /me 를 받은 뒤에 이동을 정한다. 받지 못하면(오류·로그아웃·그 사이 계정 바뀜) 옮기지 않고 지금 안내를 그대로 둔다.
   * 웹 무료만 소진되고 크레딧이 남은 사람은 최신 me 가 크레딧을 > 0 으로 말하므로 옮기지 않는다(사용자 결정).
   * onlyOk: 실패·로그아웃 응답으로는 화면 상태를 바꾸지 않는다. 옮겼으면 true.
   */
  const chargeAfterRefresh = async (code: BlockCode, options: { onlyOk: boolean }): Promise<boolean> => {
    const epoch = guard.epoch();
    const state = await guard.refresh({ onlyOk: options.onlyOk });
    if (epoch !== guard.epoch()) return false;
    return goCharge("blocked", { code, state, hasResult: holdsResult() });
  };

  /** 세션 기록을 고쳐 둔다(저장 실패는 session-store 가 삼킨다). */
  const patchSession = (patch: Partial<StoredSession>) => {
    if (!sessionRef.current) return;
    sessionRef.current = { ...sessionRef.current, ...patch };
    void updateSession(sessionRef.current);
  };

  const setExamNameValue = (value: string | null) => {
    examNameRef.current = value;
    setExamNameEdited(value);
  };
  /** 이름 칸에서 온 글자를 정리해 쥔다(§2). persist=false 는 치는 중(메모리만), true 는 칸을 벗어났을 때(보관 세션에도 적는다) */
  const commitExamName = (raw: string, persist: boolean) => {
    const current = docRef.current;
    if (!current) return;
    const next = normalizeExamNameInput(raw, current.name);
    setExamNameValue(next);
    if (persist) patchSession({ examName: next });
  };

  /** 박스를 보관 세션에 적는다 — 올리면 바로 확인 화면이라 '아직 안 찾은 쪽'(직접 그린 박스만 있는 쪽)도 그대로 적는다(selection.ts isPageBoxesList) */
  const persistBoxes = () => {
    patchSession({ detection: boxesRef.current, deleted: deletedRef.current });
  };

  const edit = (next: PageBoxes[]) => {
    setBoxes(next);
    persistBoxes();
  };

  const block = (code: BlockCode, serverCode?: string, back?: "check" | "result", intent?: SignupIntent, page?: number) => {
    const event = blockedEventCode(code, serverCode);
    if (event) trackEvent("web_convert_blocked", { code: event });
    // 서버가 방금 '크레딧이 없다·웹 무료를 다 썼다'고 답한 막힘: 이 화면의 me 는 낡았을 수 있어(다른 탭·PC 앱이 먼저 썼다) 이동을 낡은 값으로 정하지 않는다.
    // 안내를 먼저 두고 최신 /me 를 받아 크레딧 0 이 확인되면 요금제로 옮긴다(받지 못하면 안내가 그대로 남는다). 화면에 적을 남은 크레딧도 이때 새로 받는다.
    // 웹 무료만 소진되고 크레딧이 남은 사람은 최신 me 가 > 0 이라 옮기지 않는다(사용자 결정).
    if (serverReportedOutOfCredits(code, serverCode)) {
      setNotice({ kind: "blocked", code, back, intent, page });
      void chargeAfterRefresh(code, { onlyOk: true });
      return;
    }
    // F6(c): 화면이 아는 me 로 정한 막힘(서버 응답이 이유가 아님)에서 크레딧 0 이고 받을 결과를 들고 있지 않으면 막힘 안내 대신 곧바로 요금제로
    // (결과가 있으면 showLeaveBlock 처럼 지금 화면을 유지한다). 크레딧이 조금 남았는데 모자란 경우(insufficient)는 이 길로 오지 않는다 — ConvertStage 의 안내 그대로.
    if (goCharge("blocked", { code, hasResult: holdsResult() })) return;
    setNotice({ kind: "blocked", code, back, intent, page });
  };

  /** 새 문서로 갈아 끼운다. openedAt: 이 시험지를 연 때 — 이보다 뒤에 다른 창이 만든 결과는 [변환하기]가 한 번 안내한다(findResultElsewhere).
   * known: 카드로 보았거나 '지워져요'에 동의한 지난 결과 — 그 결과가 남아 있어도 [변환하기]가 다시 묻지 않는다(findResultLeft) */
  const adopt = (next: LoadedDocument, session: StoredSession, openedAt: number = Date.now(), known: ReadonlyArray<string | null | undefined> = []) => {
    generation.current++;
    abortRef.current?.abort();
    docRef.current?.dispose();
    docRef.current = next;
    sessionRef.current = session;
    openedAtRef.current = openedAt;
    consentRef.current.clear();
    knownPastRef.current = new Set(known.filter((id): id is string => !!id));
    // 이어서 하기 때 고쳐 둔 이름을 되살린다(옛 보관본은 이름이 없다 → 파일 이름을 따라간다)
    setExamNameValue(session.examName ?? null);
    deletedRef.current = session.deleted ?? 0;
    // 새 문서는 문제 찾기가 끝나면 한도만큼 자동으로 고른다(복원한 문서는 continueSaved 가 저장된 선택을 지킨다)
    autoRef.current = freshAutoPick();
    setAutoNotice(null);
    resetAi();
    setDoc(next);
    setBoxes(emptyPages(next.pages.length));
    setGate(null);
    setNotice(null);
    setActiveId(null);
    setResume(null);
    setPast(null);
    setPendingNew(null);
    setHandoffNote(null);
    setFileError(null);
    setHint(null);
  };

  // -------------------------------------------------------------- 로그인 관문 · AI 자동 인식

  /** 올린 순서(orig)의 쪽이 지금 화면 순서로 몇 번째인지(없으면 -1) — 찾는 사이 쪽 순서가 바뀌어도 결과가 옳은 쪽에 붙게 */
  const indexOfOrig = (orig: number) => docRef.current?.pages.findIndex((p) => p.orig === orig) ?? -1;

  /**
   * 비용이 드는 일(AI 인식·변환)을 시작하기 전 관문 — 로그인·막힘을 서버가 확인한 상태로 정한다(gate.ts decideGate).
   * 로그아웃이면 가입·로그인 창(하려던 일은 인증으로 들어갈 때 세션에 적는다 — 창을 연 것만으로는 적지 않는다)을, 막혔으면 이유를 보여 주고 시작하지 않는다. true 일 때만 시작한다.
   * 화면이 로그아웃으로 알고 있었는데 확인해 보니 로그인이었다면(다른 탭 로그인) 변환은 시작하지 않고 바뀐 막대를 먼저 보여 준다(decideStart 의 review).
   * cached: 서버가 방금 알려 준 로그인 상태가 있으면 다시 묻지 않는다(변환은 서버가 시작할 때 한 번 더 강제한다).
   * targetOrig: [이 쪽 찾기]로 쪽 하나만 찾으려던 쪽(올린 순서 번호) — 가입·로그인하러 가면 같이 적어 두었다가 돌아와서 그 쪽만 찾는다(F8a).
   */
  async function passGate(
    intent: SignupIntent,
    cached = false,
    what: Checking = intent === "convert" ? "convert" : "detect",
    targetOrig: number | null = null,
  ): Promise<boolean> {
    const gen = generation.current;
    const known = guard.me();
    // 캐시는 계정 확인이 끝난 상태(guard.trusted())에서만 쓴다 — 다른 탭 로그인 뒤 돌아와 확인하는 동안 me() 는 앞 계정의 ok 라서(B8)
    const reuse = reusableMe(cached, known, guard.trusted());
    // 서버 확인이 이미 돌고 있으면 같은 확인을 또 시작하지 않는다 — 연타해도 /me 는 한 번(누른 버튼은 아래에서 '확인하는 중'으로 바뀐다)
    if (!reuse && checkLock.current !== null) return false;
    // 연달아 다른 일을 시작하면(가입 뒤 이어 가기 등) 마지막 한 번만 이어 간다
    const seq = ++proceedSeq.current;
    setNotice(null);
    let state: MeState;
    if (reuse) {
      state = reuse;
    } else {
      const checked = await checkLock.run(what, refreshMe);
      if (!checked.started) return false;
      state = checked.value;
    }
    if (gen !== generation.current || seq !== proceedSeq.current) return false;
    const decision = decideStart(intent, known, state);
    if (decision.kind === "signup") {
      setGate({ kind: "signup", intent, page: targetOrig });
      trackEvent("web_signup_gate", { from: intent });
      return false;
    }
    // 로그인 전에 올린 시험지는 이어 하는 계정의 것이 된다
    const account = state.status === "ok" ? trustedAccount() : null;
    if (account) patchSession({ accountId: account });
    if (decision.kind === "review") {
      // 다른 탭에서 로그인했다 — 사용자는 아직 이 계정의 한도·크레딧을 못 봤다. 시작하지 않고 막대를 먼저 보여 준다.
      // 가입이었는지 로그인이었는지는 모르지만 '지금 로그인된 상태'는 사실이라 로그인 문구를 쓴다(B11)
      setFlowNote(AI_CARD.afterLoginConvert);
      window.scrollTo(0, 0);
      return false;
    }
    if (decision.kind === "block") {
      block(decision.code, undefined, decision.code === "disabled" ? undefined : "check", intent, targetOrig ?? undefined);
      return false;
    }
    return true;
  }

  /** [AI 자동 인식] — 앞 20쪽 중 아직 안 찾은 쪽을 찾는다. 로그아웃이면 가입·로그인 창부터(가입 뒤 이어서 시작) */
  async function startAi() {
    if (!docRef.current || aiBusyRef.current || loadingRef.current || checkLock.current !== null || (flowRef.current && !leavingRef.current)) return;
    const gen = generation.current;
    aiBusyRef.current = true;
    try {
      trackEvent("web_detect_click", { pages: docRef.current.pages.length, logged_in: guard.me()?.status === "ok" });
      setFlowNote(null);
      setAiMsg(null);
      if (await passGate("detect")) await runAiDetect();
    } finally {
      // 그 사이 문서가 바뀌었으면 resetAi 가 이미 풀었다 — 새 문서의 자물쇠를 건드리지 않는다
      if (gen === generation.current) aiBusyRef.current = false;
    }
  }

  /** [멈추기] — 찾은 쪽은 남고 아직 못 찾은 쪽은 '안 찾음'으로 남는다 */
  function stopAi() {
    if (!aiRun || aiRun.stopping) return;
    setAiRun({ ...aiRun, stopping: true });
    abortRef.current?.abort();
  }

  async function runAiDetect() {
    const current = docRef.current;
    const session = sessionRef.current;
    if (!current || !session) return;
    const targetIndexes = pickDetectTargets(boxesRef.current, MAX_AUTO_PAGES);
    if (targetIndexes.length === 0) {
      setAiMsg({ message: AI_CARD.nothingToFind, tone: "ok" });
      return;
    }
    const targets = targetIndexes.map((i) => current.pages[i]);
    const gen = generation.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setNotice(null);
    setAiTouched(true);
    setAiRun({ done: 0, total: targets.length, stopping: false });
    setWorking(new Set());

    const alive = () => gen === generation.current && !controller.signal.aborted;
    let finished = 0;
    const settle = (orig: number, status: "done" | "failed", problems: PageBoxes["problems"]) => {
      if (!alive()) return;
      const index = indexOfOrig(orig);
      if (index < 0) return;
      // 직접 그린 박스는 그대로 두고 AI 박스만 새로 — 직접 그린 박스와 크게 겹치는 AI 박스는 버린다(detect-merge.ts).
      // 처음 고르기는 쪽이 끝날 때마다 다시 한다(새 문제는 남은 한도 안에서만, 직접 그린 박스도 한도에 센다)
      setBoxes(autoPickBoxes(integrateDetected(boxesRef.current, index, status, problems)));
      persistBoxes();
      setWorking((w) => {
        const next = new Set(w);
        next.delete(orig);
        return next;
      });
      finished++;
      setAiRun((r) => r && { ...r, done: finished });
    };

    const startedAt = Date.now();
    let stop;
    try {
      stop = await detectPages(session.id, targets, controller.signal, {
        onPageStart: (orig) => alive() && setWorking((w) => new Set(w).add(orig)),
        onPageDone: (orig, problems) => settle(orig, "done", problems),
        onPageFailed: (orig) => settle(orig, "failed", []),
      });
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") throw err;
      // 멈춤(또는 문서가 바뀜 — 그때는 이미 새 문서의 것이라 건드리지 않는다)
      if (gen === generation.current) {
        setAiRun(null);
        setWorking(new Set());
        setAiMsg({ message: AI_CARD.stopped, tone: "ok" });
      }
      return;
    }
    if (!alive()) return;
    setAiRun(null);
    setWorking(new Set());

    // 로그인이 풀렸다 — 확인 화면과 박스는 그대로 두고 AI 카드에 로그인 안내(다시 로그인하면 남은 쪽을 이어서 찾는다)
    if (stop?.kind === "auth") {
      authExpiredInline();
      return;
    }
    if (stop?.kind === "blocked") {
      // 하루 한도 — 찾은 쪽은 그대로 두고 카드에 한 줄. 그 밖의 이유(비용 상한·VPN 등)는 안내
      if (stop.code === "daily") setAiMsg({ message: `${BLOCKED.daily.title}. ${BLOCKED.daily.body}`, tone: "warn" });
      else block(stop.code, stop.serverCode, "check", "detect");
      return;
    }

    const targetStates = targets.map((p) => boxesRef.current[indexOfOrig(p.orig)]).filter(Boolean);
    const found = targetStates.flatMap((p) => p.problems.filter((q) => !q.manual));
    const failed = targetStates.filter((p) => p.status === "failed").length;
    trackEvent("web_detect_done", {
      pages: targets.length,
      problems: found.length,
      figures: figureCount(found),
      failed_pages: failed,
      sec: Math.round((Date.now() - startedAt) / 1000),
    });
    // 문구에 [다시 찾기]가 나오는 것은 실패한 쪽이 있을 때뿐이다(그 쪽에만 버튼이 붙는다) — ai-result.ts
    setAiMsg(aiResultLine({ targets: targets.length, found: found.length, failed }));
  }

  /**
   * AI 인식 도중 로그인이 풀렸다 — 화면을 덮지 않는다(§A: 확인 화면·박스 그대로). 하려던 일(AI)을 세션에 적어 두고
   * AI 카드에 기존 로그인 안내 문구와 [로그인] 링크만 보인다. 다시 로그인해 돌아오면 저장된 시험지로 이어서 찾는다.
   */
  function authExpiredInline(targetOrig: number | null = null) {
    patchSession({ pendingSignup: "detect", pendingPage: targetOrig, pendingVia: "login" });
    guard.setMe(LOGGED_OUT);
    setAiMsg({ message: `${AUTH_EXPIRED.title}. ${AUTH_EXPIRED.body}`, tone: "warn", login: { href: LOGIN_HREF, label: AUTH_EXPIRED.login } });
  }

  /** 안내를 닫고 문제 확인으로(직접 그리기) */
  function drawManually() {
    setNotice(null);
    window.scrollTo(0, 0);
  }

  /** 쪽 하나만 찾는다 — [이 쪽 찾기](안 찾은 쪽, 21쪽부터)·[다시 찾기](실패한 쪽). index 는 누른 순간의 화면 순서 */
  async function retryPage(index: number) {
    const current = docRef.current;
    const session = sessionRef.current;
    const page = current?.pages[index];
    if (!current || !session || !page || aiBusyRef.current || loadingRef.current || checkLock.current !== null || (flowRef.current && !leavingRef.current)) return;
    const gen = generation.current;
    aiBusyRef.current = true;
    try {
      setHint(null);
      setFlowNote(null);
      // 서버 확인(몇 초 걸릴 수 있다)부터 그 쪽에 '찾는 중'을 보인다 — 멍하니 기다리는 것처럼 보이지 않게(F3)
      setRetrying(page.orig);
      // 로그아웃이면 가입·로그인 창을 열고, 이 쪽을 찾으려던 것도 같이 적는다 — 돌아와서 앞 20쪽이 아니라 이 쪽을 찾는다(F8a)
      if (!(await passGate("detect", false, "page", page.orig))) return;
      if (gen !== generation.current) return;
      await findOnePage(session.id, page, gen);
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") throw err;
    } finally {
      if (gen === generation.current) {
        aiBusyRef.current = false;
        setRetrying(null);
      }
    }
  }

  /**
   * 관문을 지난 뒤 쪽 하나를 AI 로 찾는다(결과를 박스에 합치고, 로그인 풀림·막힘을 안내한다). 호출하는 쪽이 aiBusyRef·retrying 을 잡고 푼다.
   * AbortError(문서가 바뀜·멈춤)는 그대로 던진다.
   */
  async function findOnePage(sessionId: string, page: LoadedDocument["pages"][number], gen: number) {
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    const stop = await detectPages(sessionId, [page], controller.signal, {
      onPageStart: () => {},
      // 결과는 올린 순서(orig)로 돌아온다 — 그 사이 쪽 순서가 바뀌어도 그 쪽에 붙는다. 직접 그린 박스는 남는다
      onPageDone: (orig, problems) => {
        if (gen !== generation.current) return;
        const i = indexOfOrig(orig);
        // 사용자가 아직 고치지 않았다면 다시 찾은 쪽까지 포함해 문서 순서로 다시 고른다(이미 고친 문서는 건드리지 않는다)
        if (i >= 0) edit(autoPickBoxes(integrateDetected(boxesRef.current, i, "done", problems)));
      },
      onPageFailed: (orig) => {
        if (gen !== generation.current) return;
        const i = indexOfOrig(orig);
        if (i >= 0) edit(integrateDetected(boxesRef.current, i, "failed", []));
      },
    });
    if (gen !== generation.current) return;
    if (stop?.kind === "auth") {
      authExpiredInline(page.orig);
    } else if (stop?.kind === "blocked") {
      // 하루 한도는 화면을 덮지 않는다 — 이미 고른 문제는 그대로 변환할 수 있다
      if (stop.code === "daily") setHint(BLOCKED.daily.title);
      else block(stop.code, stop.serverCode, "check", "detect", page.orig);
    }
  }

  /**
   * 가입·로그인을 마치고 돌아왔다(같은 탭 복귀·인증 메일 확인·새로고침 뒤 이어서 하기) — 무엇을 하려던 것이었는지에 따라 이어 간다(gate.ts afterSignupAction).
   * AI 인식은 이어서 시작하고, 변환은 저절로 시작하지 않는다(크레딧이 드는 일) — 확인 화면에서 한 줄 안내만 한다.
   */
  async function resumeIntent(intent: SignupIntent) {
    const gen = generation.current;
    const seq = ++proceedSeq.current;
    setNotice(null);
    const state = await refreshMe();
    // 확인하는 사이에 이 화면을 떠났으면 AI 인식을 시작하지 않는다 — 하려던 일 기록은 남겨 돌아오면 이어 간다(P3)
    if (unmountedRef.current || gen !== generation.current || seq !== proceedSeq.current) return;
    const account = state.status === "ok" ? trustedAccount() : null;
    if (account) patchSession({ accountId: account });
    const action = afterSignupAction(intent, state);
    if (action.kind === "signup") {
      // 아직 로그인이 안 됐다 — 가입·로그인 창을 다시 연다(하려던 일은 인증으로 들어갈 때 이미 세션에 적혀 있다 — 열 때 새로 적지 않는다)
      setGate({ kind: "signup", intent, page: sessionRef.current?.pendingPage ?? null });
      return;
    }
    // [이 쪽 찾기]를 누르고 가입하러 갔었다면 그 쪽(올린 순서 번호) — 지우기 전에 읽어 둔다(F8a)
    const pageToFind = pendingPageIndex(sessionRef.current?.pendingPage, docRef.current?.pages.map((p) => p.orig) ?? []);
    const pageOrig = pageToFind !== null ? docRef.current?.pages[pageToFind]?.orig : undefined;
    // 가입으로 돌아왔는지 로그인으로 돌아왔는지(B11) — 안내 문구가 다르다. 옛 기록(칸 없음)은 가입 문구 그대로. 기록은 지우기 전에 읽는다
    const via = pendingViaOf(sessionRef.current?.pendingVia);
    patchSession({ pendingSignup: false, pendingPage: null, pendingVia: null });
    if (action.kind === "block") {
      block(action.code, undefined, action.code === "disabled" ? undefined : "check", intent, pageOrig);
    } else if (action.kind === "back") {
      setFlowNote(via === "login" ? AI_CARD.afterLoginConvert : AI_CARD.afterSignupConvert);
      window.scrollTo(0, 0);
    } else if (!aiBusyRef.current) {
      aiBusyRef.current = true;
      const current = docRef.current;
      const session = sessionRef.current;
      const page = pageToFind !== null ? current?.pages[pageToFind] : undefined;
      try {
        if (page && session) {
          // 누르려던 쪽 하나만 찾는다 — 앞 20쪽을 통째로 돌리지 않는다
          setRetrying(page.orig);
          await findOnePage(session.id, page, gen);
        } else {
          await runAiDetect();
        }
      } catch (err) {
        if ((err as Error)?.name !== "AbortError") throw err;
      } finally {
        if (gen === generation.current) {
          aiBusyRef.current = false;
          setRetrying(null);
        }
      }
    }
  }

  /** 막힌 안내에서 [다시 시도] — AI 인식·변환을 누르다 막힌 것이면 그 관문부터 다시. [이 쪽 찾기]로 막혔으면 앞 20쪽이 아니라 그 쪽만(retryActionFor) */
  function retryIntent(intent: SignupIntent, page?: number) {
    setNotice(null);
    const action = retryActionFor(intent, page, docRef.current?.pages.map((p) => p.orig) ?? []);
    if (action.kind === "page") void retryPage(action.index);
    else if (action.kind === "detect") void startAi();
    else if (action.kind === "convert") startConvert();
  }

  // -------------------------------------------------------------- 올리기·이어서 하기

  async function handleFiles(files: File[], method: UploadMethod) {
    if (loadingRef.current) return;
    // 파일을 고른 때 카드로 보이던 지난 결과(§4-2b) — 고르기 창을 거친 것은 창을 연 때가 '고른 때'다(창 뒤에서 뜬 카드는 본 것이 아니다)
    const pickedAt = ((method === "pick" || method === "camera") && pickerOpenedRef.current) || performance.now();
    pickerOpenedRef.current = 0;
    const seen = seenPastId(shownCardRef.current, pickedAt);
    busyStart();
    // 다른 파일을 올리면 홈에서 와 기다리던 파일은 비운다(§4-3). 열지 못하면(오류·다른 탭에서 도는 중) 가려 둔 카드는 되살린다
    const hidden = hiddenResumeRef.current;
    setPendingNew(null);
    setHandoffNote(null);
    setFileError(null);
    setLoadProgress(null);
    const epoch = guard.epoch();
    let opened = false;
    try {
      // 서버 확인(refreshMe)만이 아니라 부팅 판단이 끝나기를 기다린다 — 꺼짐이 판정된 화면에 읽는 중·저장이 끼어들지 않게(§4-4)
      await bootDoneRef.current;
      // 읽기·저장을 시작하기 전에: ① 로그아웃·계정 바뀜이 지나갔나 ② 부팅 결과가 꺼짐인가 ③ 지금 열려 있는 변환이 있나 — 하나라도 맞으면 파일을 쓰지 않는다.
      // 꺼짐·변환은 옛 부팅 결과가 아니라 지금의 값으로 본다(나중에 올리기 화면으로 돌아와 새로 올리는 사람을 막지 않게).
      if (epoch !== guard.epoch()) return;
      // 꺼짐이면 부팅이 이미 닫힘 안내와 지난 결과 카드를 놓았다 — 여기서는 파일을 읽지도 저장하지도 않고 '읽는 중'만 거둔다
      if (bootDisabledRef.current) return;
      if (flowRef.current) return;
      const result = await openFiles(files, method, epoch, null, seen);
      opened = result === "opened";
      if (result === "busy") restoreResume(hidden);
      // 보여 준 적 없는 지난 결과가 있어 §4-3 화면으로 갔다 — 가려 둔 카드는 계속 쥔다
      else if (result === "confirm") hiddenResumeRef.current = hidden;
    } catch (err) {
      setFileError(problemCodeOf(err));
      if (epoch === guard.epoch()) restoreResume(hidden);
      return;
    } finally {
      setLoadProgress(null);
      busyEnd();
    }
    if (!opened) return;
    // 올린 직후 서버 상태를 한 번 새로 받는다 — 웹 변환이 꺼져 있으면 지금 알리고(킬 스위치는 화면을 막는다), 아니면 막대의 한도·남은 양을 새로 맞춘다
    const state = await refreshMe();
    if (epoch !== guard.epoch() || !docRef.current) return;
    const decision = decideGate(state);
    if (decision.kind === "block" && decision.code === "disabled") block("disabled");
  }

  /**
   * 올린 파일을 읽어 저장하고 문제 확인 화면으로 연다 — 직접 올리기(handleFiles)와 홈에서 온 파일(부팅·[새 시험지 열기])이 같이 쓴다.
   * home: 홈에서 온 파일(또는 [새 시험지 열기])이면 { agreedPastId }, 직접 올리기면 null. seen: 직접 올리기에서 파일을 고를 때 카드로 보이던 지난 결과.
   * 호출하는 쪽이 '읽는 중'(busyStart·busyEnd)과 오류 표시를 쥔다. 파일이 문제면 FileProblemError 를 던진다.
   */
  async function openFiles(files: File[], method: UploadMethod, epoch: number, home: { agreedPastId: string | null } | null = null, seen: string | null = null): Promise<OpenResult> {
    const next = await loadDocument(files, (done, total) => setLoadProgress({ done, total }));
    // 읽는 사이에 로그아웃·계정 바뀜이 지나갔으면 이 시험지는 쓰지 않는다
    if (epoch !== guard.epoch()) {
      next.dispose();
      return "dropped";
    }
    // 브라우저 쿠키의 로그인 상태 — 저장해도 되는지를 좁히는 데만 쓴다(계정 번호로는 쓰지 않는다: N1).
    // 서버가 '로그아웃'이라 했을 때만 읽고, 2~3초 안에 못 읽으면 '모름'(보관하지 않음) — 인증 서버가 안 닿아도 업로드가 멈추지 않게
    const browserAccount = await browserAccountForStore(guard.me()?.status, currentAccountId);
    if (epoch !== guard.epoch()) {
      next.dispose();
      return "dropped";
    }
    // 서버가 로그인을 확인한 상태에서만 계정을 적는다 — 쿠키만으로는 앞사람 번호가 남아 있을 수 있다(없으면 주인 없음)
    const accountId = trustedAccount();
    // 저장소에 남기는 때: '로그인+계정 번호'를 서버가 확인했을 때, 또는 서버가 '로그아웃'이라 했고 쿠키도 로그인 정보가 없을 때
    // (로그인 전 업로드 1시간 보관). 서버 확인이 실패했거나(error)·번호가 없거나·서버는 401 인데 쿠키에 세션이 있으면
    // (인증 서버 장애로 401 이 온 로그인 회원일 수 있다) 이 화면 메모리에서만 진행한다(D-3).
    const allowed = mayStoreUpload(guard.me()?.status, accountId, browserAccount);
    // 지난 결과 [지우기]가 아직 도는 중이면 끝난 뒤에 저장한다 — 새 저장과 지우기가 겹치지 않게(§4-3)
    await pastDeletionRef.current;
    if (epoch !== guard.epoch()) {
      next.dispose();
      return "dropped";
    }
    // 저장(createSession)은 이 브라우저의 시험지·변환 기록을 모두 비운다 — 무엇이 지워지는지 저장 직전에 다시 읽어 정한다(§4-2b)
    const check = await checkBeforeReplace(
      { from: home ? "home" : "direct", account: accountId, agreedPastId: home?.agreedPastId, seenPastId: seen, shown: shownResults.ids },
      { peekLatestJob, isJobRunningElsewhere },
    );
    // 확인하는 사이(그리고 파일을 읽는 사이) 로그아웃·계정 바뀜이 지나갔거나 이 화면을 떠났으면(뒤로 가기) 아무것도 하지 않는다
    if (epoch !== guard.epoch() || unmountedRef.current) {
      next.dispose();
      return "dropped";
    }
    if (check.kind === "busy") {
      // 다른 탭에서 변환이 도는 중 — 열지 않는다. 올리기 화면의 카드는 그대로 두고 한 줄만
      next.dispose();
      setHandoffNote("busy");
      return "busy";
    }
    if (check.kind === "confirm") {
      // 파일함에 온전히 없는 지난 결과를 묻지 않고 지울 수 없다(홈에서 온 파일, 또는 직접 올리기에서 보여 준 적 없는 결과) — §4-3 화면으로
      next.dispose();
      setPast(check.past);
      setPendingNew({ files, method, name: incomingName(files), pastId: check.past.id });
      return "confirm";
    }
    // 보관함을 읽지 못했거나 계정을 몰라 지난 결과를 가릴 수 없으면 비우지 않고 이 화면 메모리에서만 연다
    const store = allowed && check.kind === "save";
    // 떠난 뒤에는 로그아웃 신호가 이 화면에 닿지 않는다 — 쓰기 전의 로그아웃 표시를 적어 두고 쓴 뒤에 견준다
    const stamp = readSignOutStamp();
    const session = await createSession({ id: newId(), kind: next.kind, name: next.name, pageCount: next.pages.length, accountId }, next.files, { store });
    if (epoch !== guard.epoch()) {
      // 쓰는 사이에 지나갔다 — 방금 쓴 것도 되살리지 않는다
      next.dispose();
      await Promise.all([deleteAllSessions(), deleteJobs()]);
      return "dropped";
    }
    if (unmountedRef.current) {
      // 쓰는 사이에 떠났다 — 저장이 끝난 시험지는 '이어서 하기'로 남는다(E16). 그 사이 로그아웃이 지나갔으면 방금 쓴 이 시험지만 지운다
      next.dispose();
      if (signedOutSince(stamp, readSignOutStamp())) await deleteSession(session.id);
      return "dropped";
    }
    markUploadedHere(session.id);
    adopt(next, session, Date.now(), [seen, home?.agreedPastId]);
    trackEvent("web_upload", {
      kind: next.kind === "pdf" ? "pdf" : "image",
      pages: next.pages.length,
      method,
      size_mb_bucket: sizeBucket(next.files),
    });
    // 12-15: 올리면 기다림 없이 바로 문제 확인 화면 — 로그인은 [AI 자동 인식]·[변환하기]를 누를 때 요구한다
    setPhase("check");
    window.scrollTo(0, 0);
    return "opened";
  }

  /** 홈에서 맡긴 파일을 연다(부팅이 '바로 연다'로 정했을 때) — 부팅 판단은 이미 끝났다. 파일이 문제면 'error'(오류 문구는 올리기 화면에 둔다) */
  async function openIncoming(files: File[], method: UploadMethod, epoch: number): Promise<OpenResult | "error"> {
    setFileError(null);
    setLoadProgress(null);
    try {
      return await openFiles(files, method, epoch, { agreedPastId: null });
    } catch (err) {
      setFileError(problemCodeOf(err));
      return "error";
    } finally {
      setLoadProgress(null);
    }
  }

  /** 홈에서 올린 파일의 표시 이름 — 하나면 정리한 파일 이름(글자 방향·제어문자·너무 긴 이름, exam-name.ts), 사진 여러 장이면 '사진 N장' */
  const incomingName = (files: File[]) => (files.length === 1 ? defaultExamName(files[0].name) : UPLOAD.photosName(files.length));

  /**
   * [새 시험지 열기](§4-3) — 먼저 서버 확인으로 꺼짐을 본다(꺼졌으면 닫힘 안내로 가고 지난 결과는 그대로 남는다). 기다리던 파일은 누르는 순간 비운다(오류로 끝나도).
   * 열기가 오류로 끝나면 올리기 화면에 기존 오류 문구가 뜨고, 지난 결과 카드는 열기 전 그대로(지우는 것은 새 시험지가 저장될 때뿐이다).
   */
  async function startPendingNew() {
    const pending = pendingNewRef.current;
    if (!pending || loadingRef.current) return;
    // 가려 둔 '이어서 하기' — 열지 못하면 되살린다(E17). setPendingNew(null) 이 비우기 전에 쥔다
    const hidden = hiddenResumeRef.current;
    busyStart();
    setPendingNew(null);
    setHandoffNote(null);
    setFileError(null);
    setLoadProgress(null);
    const epoch = guard.epoch();
    try {
      const state = await refreshMe();
      if (epoch !== guard.epoch()) return;
      const decision = decideGate(state);
      if (decision.kind === "block" && decision.code === "disabled") {
        block("disabled");
        return;
      }
      const result = await openFiles(pending.files, pending.method, epoch, { agreedPastId: pending.pastId });
      if (result === "busy") restoreResume(hidden);
      // 그 사이 다른 결과가 생겨 다시 묻는다 — 가려 둔 카드는 계속 쥐고 있는다
      else if (result === "confirm") hiddenResumeRef.current = hidden;
    } catch (err) {
      setFileError(problemCodeOf(err));
      if (epoch === guard.epoch()) restoreResume(hidden);
    } finally {
      setLoadProgress(null);
      busyEnd();
    }
  }

  async function addPhotos(files: File[]) {
    const current = docRef.current;
    const session = sessionRef.current;
    // AI 인식 중에는 쪽을 더하지 않는다 — 더한 쪽은 '안 찾음'으로 붙고 AI 는 자동으로 돌지 않는다(12-15)
    if (!current || !session || loadingRef.current || aiBusyRef.current || checkLock.current !== null) return;
    busyStart();
    setFileError(null);
    const epoch = guard.epoch();
    try {
      const next = await appendPhotos(current, files);
      // 읽는 사이·쓰는 사이에 로그아웃·계정 바뀜이 지나갔으면 이어 붙이지 않는다(저장소에도 쓰지 않는다)
      if (epoch !== guard.epoch()) {
        next.dispose();
        return;
      }
      const stored = await appendSessionFiles(session, files, next.pages.length, next.name);
      if (epoch !== guard.epoch()) {
        next.dispose();
        await Promise.all([deleteAllSessions(), deleteJobs()]);
        return;
      }
      docRef.current = next;
      sessionRef.current = stored;
      setDoc(next);
      setBoxes([...boxesRef.current, ...emptyPages(next.pages.length - current.pages.length)]);
      // 더한 쪽은 올린 순서 맨 끝, 화면에서도 맨 끝에 붙는다 — 쪽 순서를 바꿨어도 순서 기록을 이어 적는다
      patchSession({ pageOrder: orderOf(next.pages), detection: boxesRef.current, deleted: deletedRef.current });
      trackEvent("web_upload", { kind: "image", pages: files.length, method: "pick", size_mb_bucket: sizeBucket(files) });
    } catch (err) {
      setFileError(problemCodeOf(err));
    } finally {
      busyEnd();
    }
  }

  /** [↑][↓] — 쪽 from(화면 순서)을 to 자리로. 박스·쪽 상태·번호·변환 순서가 같이 따라가고 순서는 세션에 적는다(page-order.ts) */
  function movePageTo(from: number, to: number) {
    const current = docRef.current;
    if (!current || aiBusyRef.current || loadingRef.current || checkLock.current !== null || (flowRef.current && !leavingRef.current)) return;
    const moved = movePage(current.pages, boxesRef.current, from, to);
    if (!moved) return;
    const next = withPages(current, moved.pages);
    docRef.current = next;
    setDoc(next);
    // 처음 고르기는 화면 순서를 따른다 — 사용자가 아직 박스를 고치지 않은 문서는 새 순서로 다시 고른다(고친 문서는 그대로)
    setBoxes(autoPickBoxes(moved.boxes));
    // 쪽 순서와 박스를 한 번에 적는다 — 쪽을 옮길 때마다 저장소 쓰기가 두 번 나가던 것(F8c)
    patchSession({ pageOrder: moved.order, detection: boxesRef.current, deleted: deletedRef.current });
  }

  /**
   * 부팅 때 요금제로 옮기기 직전에, 로그인 전에 올려 주인이 없던 시험지에 확인된 계정을 적어 둔다(보관 1시간 → 7일) — 충전하고 돌아올 때까지 남게.
   * 묻지 않고 이어 가는 경우(mode "continue" — 이 탭에서 올렸고 로그인 확인됨)만 적는다. 카드를 눌러 이어 가는 경우(mode "card")는 적지 않는다:
   * 보기만 해서는 적지 않는다는 규칙(ownership.ts ownerToAttach)을 지킨다. 저장 실패는 session-store 가 삼킨다(이동은 그대로 진행).
   */
  async function attachResumeOwner(resume: { session: StoredSession; mode: "continue" | "card" } | null) {
    if (resume?.mode !== "continue") return;
    const owner = ownerToAttach(resume.session.accountId, trustedAccount());
    if (owner) await updateSession({ ...resume.session, accountId: owner });
  }

  /** seen: 카드의 [이어서 하기]를 누를 때 지난 결과 카드로 보이던 작업 번호 — 저절로 이어 갈 때는 없다 */
  async function continueSaved(saved: StoredSession, seen: string | null = null) {
    if (loadingRef.current) return;
    busyStart();
    setFileError(null);
    const epoch = guard.epoch();
    // 가입·로그인하러 다녀온 시험지는 무엇을 하려던 것이었는지(AI 인식/변환)를 기억한다 — 옛 저장분 true 는 'AI 인식'(signup-intent.ts)
    const intent = pendingIntentOf(saved.pendingSignup);
    // 읽기 전의 때를 '연 때'로 — 쪽이 많은 시험지를 읽는 사이에 다른 창이 시작한 변환도 그 뒤의 것으로 센다
    const openedAt = Date.now();
    try {
      const files = await loadSessionFiles(saved);
      if (!files) throw new FileProblemError("unknown");
      setLoadProgress(null);
      const read = await loadDocument(files, (done, total) => setLoadProgress({ done, total }));
      // 읽는 사이에 로그아웃·계정 바뀜이 지나갔거나 이 화면을 떠났으면 열지 않는다 — 떠난 화면에서 AI 인식까지 가지 않게(P3)
      if (epoch !== guard.epoch() || unmountedRef.current) {
        read.dispose();
        return;
      }
      // 저장해 둔 쪽 순서·박스를 되살린다(page-order.ts restoreLayout) — 순서가 깨졌으면 올린 순서로 두고 박스는 버린다
      const layout = restoreLayout(saved, read.pages.length);
      const next = withPageOrder(read, layout.order);
      adopt(next, saved, openedAt, [seen]);
      // 눌러서 이어 간 시험지는 이 탭의 것 — 인증하고 돌아오면(같은 탭) 묻지 않고 이어 간다
      markUploadedHere(saved.id);
      // 로그인 전에 올려 주인이 없던 시험지는 이어 가는 순간 서버가 확인한 계정의 것이 된다(보관 1시간 → 7일, F5). 로그아웃 상태면 적지 않는다
      const owner = ownerToAttach(saved.accountId, trustedAccount());
      if (owner) patchSession({ accountId: owner });
      // 이미 찾아 둔 결과(고친 것 포함)는 그대로 쓴다 — AI 인식은 '완료'가 아닌 쪽만 다시 찾는다(detect-merge.ts pickDetectTargets)
      const savedBoxes = layout.boxes;
      if (savedBoxes) setBoxes(savedBoxes);
      // 저장된 선택(자동으로 골랐든 사용자가 고쳤든, 직접 그린 박스의 넣기/빼기 포함)은 덮어쓰지 않는다. 다만 이어서 못 찾았던 쪽을 새로 찾으면
      // 그 새 문제는 남은 한도 안에서만 넣는다(저장된 문제를 '이미 정리된 것'으로 적어 둔다). 박스가 하나도 없는 시험지만 새 문서처럼 처음 고르기를 한다
      autoRef.current = autoPickForRestored(savedBoxes);
      setPhase("check");
    } catch (err) {
      setFileError(problemCodeOf(err));
      setResume(null);
      void deleteAllSessions();
      return;
    } finally {
      setLoadProgress(null);
      busyEnd();
    }
    // 로그인이 확인된 상태에서만 하던 일을 이어 간다 — 로그아웃 상태로 [이어서 하기]를 눌렀다면 확인 화면에서 기다린다
    if (intent && guard.me()?.status === "ok") await resumeIntent(intent);
  }

  /**
   * 카드의 [이어서 하기] — 열기 전에 다른 창이 변환 중인지 한 번 더 본다. 카드는 놓을 때·올리기 뒤·이 탭으로 돌아올 때만 다시 확인해서, 두 창을
   * 나란히 띄우면 낡은 카드가 남는다. 도는 중이면 열지 않고 한 줄만 보이고 카드를 거둔다(보관본은 그대로). 확인하는 사이 두 번 눌렀거나,
   * 로그아웃·떠남·다른 파일 올림·[지우기]가 지나갔으면 아무것도 하지 않는다. 저장소를 못 읽으면 연다(isOtherTabConverting).
   */
  async function continueFromCard(saved: StoredSession) {
    if (resumeCheckRef.current || loadingRef.current) return;
    resumeCheckRef.current = true;
    const epoch = guard.epoch();
    const gen = generation.current;
    // 누른 때 이 화면에 지난 결과 카드로 보이던 작업 — 기다리는 사이에 뜬 카드는 본 것이 아니다
    const seen = seenPastId(shownCardRef.current, performance.now());
    const converting = await isOtherTabConverting(replaceDeps);
    resumeCheckRef.current = false;
    if (unmountedRef.current || epoch !== guard.epoch() || gen !== generation.current || loadingRef.current || docRef.current || sessionRef.current?.id !== saved.id) return;
    if (converting) {
      setResumeClear(null);
      setHandoffNote("busy");
      return;
    }
    await continueSaved(saved, seen);
  }

  /** 지금 문서를 두고 올리기 화면으로(뒤로·다른 파일 올리기) — 보관분은 [이어서 하기]로 남는다. */
  function backToUpload() {
    generation.current++;
    abortRef.current?.abort();
    docRef.current?.dispose();
    docRef.current = null;
    setDoc(null);
    setBoxes([]);
    setGate(null);
    setNotice(null);
    setFileError(null);
    setHint(null);
    resetAi();
    // 저장소에 파일이 있는 세션만 [이어서 하기] 카드로 남긴다 — 메모리로만 둔 시험지(D-3)는 눌러도 읽을 파일이 없어 시험지를 잃는다(D-5)
    const resumable = resumableSession(sessionRef.current);
    sessionRef.current = resumable;
    setResume(resumable);
    setPhase("upload");
    window.scrollTo(0, 0);
  }

  /** [새 시험지] — 보관분까지 지우고 처음부터(§4-2). */
  function newDocument() {
    // 결과에서 돌아오는 중(서버 확인 전)에 눌렀다면 결과 화면에서 [새 시험지]를 누른 것과 같다 — 받은 결과는 지난 변환 카드로 남는다
    const fromResult = leavingRef.current;
    if (fromResult) dropFlow();
    backToUpload();
    discardSaved();
    if (fromResult) void loadPast(trustedAccount());
  }

  function discardSaved() {
    setResume(null);
    sessionRef.current = null;
    void deleteAllSessions();
  }

  // -------------------------------------------------------------- 가입·인증

  async function afterSignup({ email, password, needsConfirmation }: { email: string; password: string; needsConfirmation: boolean }, entry: SignupEntry) {
    // 가입이 됐다 — 이제 인증으로 들어간 것이다. 하려던 일(과 [이 쪽 찾기]의 쪽)을 이때 세션에 적는다(창을 연 것만으로는 적지 않는다, 12-26)
    patchSession(signupEntered(entry, "signup"));
    if (!needsConfirmation) {
      // 인증 없이 가입이 끝나는 설정이면 바로 로그인
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      }).catch(() => null);
      if (res?.ok) return afterVerified(entry.intent);
    }
    setGate({ kind: "verify", email, password, intent: entry.intent, page: entry.page });
  }

  /** 인증(또는 로그인)을 마쳤다 — 하려던 일(AI 인식/변환)에 따라 이어 간다(resumeIntent) */
  async function afterVerified(intent: SignupIntent) {
    setGate(null);
    await resumeIntent(intent);
  }

  // -------------------------------------------------------------- 변환·받기(W10)

  function startConvert() {
    // 결과 화면의 [문제 다시 고르기]를 두 번 누른 클릭이 막 열린 확인 화면의 [변환하기]에 닿지 않게(크레딧이 드는 동작)
    if (justArrived()) return;
    // AI 인식·쪽 찾기가 도는 중에는 시작하지 않는다(찾는 사이 박스가 바뀐다). 서버 확인 중에 또 누른 것도 무시한다(check-lock.ts — /me 는 한 번)
    if (aiBusyRef.current || loadingRef.current || checkLock.current !== null) return;
    // 로그아웃이면 가입·로그인 창, 막힌 계정이면 이유를 보여 주고 시작하지 않는다(gate.ts). 로그인한 회원은 서버가 방금 알려 준 상태를 쓰고,
    // 크레딧·한도는 서버가 변환을 시작할 때 한 번 더 강제한다. 가입 뒤에도 여기를 다시 눌러야 시작한다(저절로 시작하지 않음)
    const pressedAt = performance.now();
    void (async () => {
      if (await passGate("convert", true)) launchConvert(true, pressedAt);
    })();
  }

  /**
   * 다른 탭에서 변환이 도는 중이면 시작하지 않고 blocked 를 부른다 — 아니면 start(시작 API 를 부르기 전의 첫 확인).
   * 확인을 기다리는 사이에 두 번 눌러도 한 번만 하고, 그 사이 화면이 달라졌으면(떠남·로그아웃·다른 문서·박스 수정·AI 인식 시작)
   * 아무것도 하지 않는다. 저장소를 못 읽으면 막지 않는다(isOtherTabConverting).
   * pressedAt: 새 변환을 만드는 [변환하기]를 누른 때 — 이때만 '다른 창이 마친 결과'를 본다. 같은 요청을 다시 보내는 [다시 시도]는 null.
   */
  async function startUnlessConvertingElsewhere(start: () => void, blocked: () => void, pressedAt: number | null = null) {
    if (startCheckRef.current) return;
    startCheckRef.current = true;
    const epoch = guard.epoch();
    const gen = generation.current;
    const shownDoc = docRef.current;
    const picked = boxesRef.current;
    const current = flowRef.current;
    try {
      // 한 번의 누름은 보관함을 한 번만 읽는다(응답이 없을 때의 시간 제한이 겹치지 않게)
      const reading = readingOnce(replaceDeps);
      const converting = await isStartBlocked(reading);
      const unseen =
        converting || pressedAt === null
          ? null
          : await findResultElsewhere({ account: trustedAccount(), openedAt: openedAtRef.current, shown: shownResults.ids }, reading);
      // 열기 전부터 남아 있는, 이 화면이 보여 준 적 없는 결과도 새 변환이 대신한다(보관하지 않고 열었거나 [이어서 하기]로 연 시험지)
      const left =
        converting || pressedAt === null || unseen !== null
          ? null
          : await findResultLeft({ account: trustedAccount(), openedAt: openedAtRef.current, known: knownPastRef.current }, reading);
      const moved =
        unmountedRef.current ||
        epoch !== guard.epoch() ||
        gen !== generation.current ||
        shownDoc !== docRef.current ||
        picked !== boxesRef.current ||
        current !== flowRef.current ||
        aiBusyRef.current ||
        loadingRef.current ||
        checkLock.current !== null;
      if (moved) return;
      const ask = unseen ?? left;
      if (converting) blocked();
      else if (ask !== null && !consentRef.current.press(ask, pressedAt!)) askAgain(unseen !== null ? HANDOFF.resultElsewhere : HANDOFF.resultLeft);
      else start();
    } finally {
      startCheckRef.current = false;
    }
  }

  /** 문제 확인 화면에서 시작하지 않았다는 한 줄 — 막대 위 토스트(스크롤 위치·고른 박스는 그대로). 다시 눌러 시작되면 거둔다 */
  function sayConvertingElsewhere() {
    // 파일 오류 문구가 토스트 자리를 차지하지 않게 먼저 비운다
    setFileError(null);
    setHint(HANDOFF.convertingElsewhere);
  }

  /**
   * 새로 변환하면 지난 결과가 지워지거나 크레딧이 또 나간다는 한 줄(resultElsewhere·resultLeft) — 같은 토스트 자리.
   * 화면에 그려진 뒤의 때를 적는다(그 전의 누름은 동의가 아니다)
   */
  function askAgain(line: string) {
    setFileError(null);
    setHint(line);
    requestAnimationFrame(() => requestAnimationFrame(() => consentRef.current.shown(performance.now())));
  }

  /** 시작 API 직전의 확인에 막혔다(blockedStarts) */
  function startBlocked(kind: "first" | "resend") {
    // 전에 보낸 요청이 있으면 서버에 변환이 만들어졌을 수 있다 — 흐름(요청 번호)을 버리지 않고 멈춘 화면에서 알린다
    if (kind === "resend") {
      setHandoffNote("elsewhere");
      return;
    }
    // 아무것도 보내지 않았다 — 고른 그대로 문제 확인 화면으로
    dropFlow();
    if (docRef.current) {
      setPhase("check");
      sayConvertingElsewhere();
    } else setHandoffNote("busy"); // 그 사이 화면을 나갔다 돌아와 문서가 없다 — 올리기 화면
  }

  /** 시작 실패 뒤 [다시 시도] — 같은 요청 번호로 다시 보내기 전에도 같은 확인을 한다(그 뒤의 새 기록이 다른 탭의 기록을 비운다) */
  function retryStart() {
    const current = flowRef.current;
    if (!current) return;
    void startUnlessConvertingElsewhere(
      () => {
        setHandoffNote((note) => (note === "elsewhere" ? null : note));
        current.retryStart();
      },
      () => setHandoffNote("elsewhere"),
    );
  }

  /** track: 문제 확인 화면에서 처음 누른 것(고친 박스 계측)인지 — 다시 시도는 다시 세지 않는다 */
  function launchConvert(track: boolean, pressedAt: number) {
    const current = docRef.current;
    if (!current || flowRef.current) return;
    void startUnlessConvertingElsewhere(() => beginConvert(current, track), sayConvertingElsewhere, pressedAt);
  }

  function beginConvert(current: LoadedDocument, track: boolean) {
    if (track) trackEvent("web_box_edit", editStats(boxesRef.current, deletedRef.current));
    const pages = current.pages.map(({ width, height, pdf, photo }) => ({ width, height, pdf, photo }));
    const picked = boxesRef.current;
    const owner = trustedAccount();
    const base = browserFlowDeps((onProgress, signal) => prepareProblems(pages, picked, onProgress, signal));
    const jobLock = keepableJobLock(base.lock);
    const deps = { ...base, lock: jobLock.lock };
    // 이 변환이 계정의 첫 웹 변환인지는 시작할 때 서버가 알려 준 값으로 정해 둔다(app-promo.ts) — 끝난 뒤 값이 바뀌어도 이 변환의 판정은 그대로
    const status = guard.me();
    const gate = promoRef.current.start(status?.status === "ok" ? status.me : null);
    setHint(null);
    setPast(null);
    // 문제 사진을 만드는 동안 다른 탭이 변환을 시작했을 수 있다 — 시작 API 직전에 한 번 더 본다
    let started: Flow | null = null;
    const send = (body: Parameters<typeof deps.api.start>[0]) => {
      if (started) shownResults.made(started, body.request_id);
      return deps.api.start(body);
    };
    const start = guardStart(send, {
      blocked: () => isStartBlocked(replaceDeps),
      alive: () => kept?.flow === started,
      onBlocked: (sent) => {
        if (started) blockedStarts.set(started, sent ? "resend" : "first");
      },
    });
    // 받는 파일 이름·내 파일함 이름·카카오톡 제목은 시험지 이름 칸의 이름이다(§2). sessionId: 변환을 마치면 그 시험지의 올린 파일 저장본을 지운다(§3)
    started = startFlow(
      { fileName: effectiveExamName(examNameRef.current, current.name), accountId: owner, sessionId: sessionRef.current?.id ?? null, fileBox: serverBoxHint() },
      { ...deps, api: { ...deps.api, start } },
    );
    attachFlow(started, owner, gate);
    flowLocks.set(started, jobLock);
    window.scrollTo(0, 0);
  }

  /** 서버(/me)가 알려 준 파일함 설정 — 첫 [받기] 전에도 '보관 안 함'·'보관할까요?'를 보여 주려고 변환 화면에 넘긴다. 모르면 null */
  function serverBoxHint(): FileBoxHint {
    const status = guard.me();
    const box = status?.status === "ok" ? status.me.file_box : undefined;
    return box ? { enabled: box.enabled, needsChoice: box.needs_choice } : null;
  }

  /** 시작이 막힌 안내에서 [다시 시도] — 같은 선택으로 변환을 다시 시작한다(막힌 이유가 풀렸는지 서버가 본다) */
  function retryConvert() {
    setNotice(null);
    launchConvert(false, performance.now());
  }

  /** 시작하지 못함(크레딧은 빠지지 않았다). 크레딧 부족·일시 오류·사진 만들기 실패는 ConvertStage 가 말한다. */
  function startFailed(error: StartError) {
    if (error.kind === "insufficient") {
      trackEvent("web_convert_blocked", { code: "insufficient" });
      // 서버가 '크레딧이 모자라다'고 답했다 — 이 화면의 me 는 낡았을 수 있으니 최신 /me 를 받은 뒤 0 이면 요금제로 옮긴다(F6 수정 라운드 1).
      // 조금 남았는데 모자란 경우는 최신 me 가 > 0 이라 옮기지 않고 ConvertStage 의 안내 그대로다. 받지 못하면 옮기지 않는다.
      void chargeAfterRefresh("no_credits", { onlyOk: false });
    } else if (error.kind === "auth") {
      dropFlow();
      // 변환하다 로그인이 풀렸다 — 다시 로그인하면 확인 화면으로 돌아온다(변환은 저절로 시작하지 않는다)
      patchSession({ pendingSignup: "convert", pendingVia: "login" });
      guard.setMe(LOGGED_OUT);
      setPhase("check");
      setNotice({ kind: "auth", back: "check" });
    } else if (error.kind === "block") {
      dropFlow();
      block(error.code, error.serverCode, error.code === "disabled" ? undefined : "check");
    } else if (error.kind === "free_limit") {
      dropFlow();
      if (error.remaining <= 0) block("web_free_exhausted", "web_free_limit");
      // 남은 수가 줄었으면 확인 화면이 '남은 n문제까지'를 보여 준다. /me 가 아직 더 많이 말하면 start 가 알려 준 값으로 낮춘다
      // (재가입 이어받기 직후 등 — 안 그러면 [변환]을 눌러도 같은 거절이 되풀이된다)
      // 거절받은 계정과 /me 를 받는 사이의 계정이 같을 때만 낮춘다(reconcileFreeLimit — 앞 계정의 숫자가 새 계정 화면에 나가지 않게)
      else void reconcileFreeLimit(guard, error.remaining);
    }
  }

  function cancelConvert() {
    const current = flowRef.current;
    if (!current) return;
    // 서버에 아무것도 보내기 전이면 그냥 확인 화면으로
    if (current.getState().step === "preparing") dropFlow();
    else current.cancel();
  }

  /** 결과 화면에서 더 할 수 없는 이유(막힘)를 말한다 — 받은 결과가 있으면 [받은 결과 보기]로 돌아올 수 있게 flow 를 남긴다. */
  function showLeaveBlock(current: Flow, code: BlockCode) {
    const hasResult = current.getState().items.some((i) => i.state === "ok");
    if (!hasResult) dropFlow();
    setPhase("check");
    const afterConvert = hasResult && !current.getState().fromPast;
    setNotice({ kind: "blocked", code, afterConvert, back: hasResult ? "result" : undefined });
    const event = blockedEventCode(code);
    if (event) trackEvent("web_convert_blocked", { code: event });
  }

  /**
   * 결과 화면에서 더 하려 할 때 — 더 할 수 없으면 이유를 먼저 말한다(받은 결과로 돌아갈 수 있게).
   * then 은 서버가 확인한 최신 값(me)을 받는다. 서버 확인을 기다리는 동안 보이는 화면은 부르는 쪽이 정한다(pickAgain 은 leaving).
   * options.chargeFrom: 서버가 확인한 최신 me 가 크레딧 0 이면 안내·then 대신 요금제로 옮긴다(F6 수정 라운드 1 — 새 시험지 변환하기).
   * 확인하지 못했으면(로그아웃·오류) 옮기지 않는다 — 아래의 기존 안내가 그대로 나온다.
   */
  async function leaveResult(then: (me: Me) => void, options: { chargeFrom?: ChargeRedirectFrom } = {}) {
    const current = flowRef.current;
    if (!current) return;
    const state = await refreshMe();
    // 확인이 끝났다 — 이어서 문제 확인으로 가든 안내를 띄우든 '나가는 중' 화면은 거둔다(같은 틱이라 깜빡이지 않는다)
    endLeaving();
    if (flowRef.current !== current) return;
    // 로그인이 풀렸거나(변환 중 세션 만료 등) 서버를 확인하지 못했으면 '문제 확인' 화면으로 갈 수 없다.
    // 받은 결과를 잃지 않게 안내를 띄우고 [받은 결과 보기]로 돌아오게 한다.
    if (state.status !== "ok") {
      const hasResult = current.getState().items.some((i) => i.state === "ok");
      if (!hasResult) dropFlow();
      if (!hasResult) setPhase(docRef.current ? "check" : "upload");
      if (state.status === "logged_out") {
        patchSession({ pendingSignup: "convert", pendingVia: "login" });
        setNotice({ kind: "auth", back: hasResult ? "result" : docRef.current ? "check" : undefined });
      } else {
        block("server", undefined, hasResult ? "result" : undefined);
      }
      return;
    }
    // 서버가 방금 확인한 크레딧이 0 이면(계정 확인됨) 요금제로 — 방금 변환이 ok 0 으로 끝나 환불이 늦게 반영된 화면도 낡은 me 가 아닌 이 최신 값으로 정한다
    if (options.chargeFrom && goCharge(options.chargeFrom, { state })) return;
    const code = blockFromMe(state.me);
    if (code) {
      showLeaveBlock(current, code);
      return;
    }
    dropFlow();
    then(state.me);
  }

  /**
   * 문제 다시 고르기 · 시작 실패 뒤 '문제 확인으로'.
   * 받은 결과에서는 눌렀을 때 바로 문제 확인 화면으로 간다 — 서버 확인(로그인 풀림·막힘·한도)은 뒤에서 하고(leaveResult),
   * 문제가 있으면 그때 안내한다. 방금 받은 한도로 이미 막혀 있으면(웹 무료를 다 씀 등) 기다리지 않고 바로 그 안내를 띄운다.
   */
  function pickAgain() {
    const toCheck = () => {
      setPhase("check");
      window.scrollTo(0, 0);
    };
    const current = flowRef.current;
    if (current?.getState().step === "stopped") {
      dropFlow();
      toCheck();
      void refreshMe();
      return;
    }
    if (!current || leavingRef.current) return; // 연달아 눌러도 한 번만
    const known = guard.me();
    // 서버가 방금 알려 준 값이 없거나(로그인 풀림·오류) 확인 화면을 바로 열 수 없는 상태면 예전처럼 서버 확인을 기다린다
    if (known?.status !== "ok" || !docRef.current || phase !== "check" || current.getState().step !== "done") {
      void leaveResult((fresh) => {
        arrivedAt.current = performance.now();
        refitSelection(fresh);
        toCheck();
      });
      return;
    }
    const code = blockFromMe(known.me);
    if (code) {
      showLeaveBlock(current, code);
      void refreshMe();
      return;
    }
    arrivedAt.current = performance.now();
    beginLeaving();
    refitSelection(known.me); // 변환으로 줄어든 한도에 먼저 맞춘다(아래 확인에서 더 줄었으면 한 번 더)
    window.scrollTo(0, 0);
    // 확인이 끝나면 서버가 알려 준 최신 한도로 한 번 더 맞춘다(화면은 이미 문제 확인이라 다시 옮기지 않는다)
    void leaveResult((fresh) => refitSelection(fresh));
  }

  function nextDocument() {
    // F6(a): 크레딧이 0이면 새 시험지를 올려도 변환할 수 없다 — 요금제로.
    // (결과는 이 브라우저에 24시간 남고 내 파일함에도 있어 돌아와 받을 수 있다. 크레딧이 남았다면 아래 서버 확인이 지금처럼 안내한다)
    // 서버가 변환 정산으로 '남은 크레딧 0'을 확정해 준 정상 결과 화면(confirmedRemaining)이면 서버 확인을 기다리지 않고 곧바로 옮긴다.
    // 그 밖(받은 문제가 0개인 실패 화면·정산을 못 받은 화면·지난 결과)은 이 화면의 me 가 변환 시작 때 선차감한 낡은 0 일 수 있어(환불이 늦게 반영) 최신 /me 를 받아 정한다.
    const current = flowRef.current;
    if (current && confirmedRemaining(current.getState()) === 0 && goCharge("new_doc")) return;
    void leaveResult(
      () => {
        // 지난 결과에서 연 화면이면 올려 둔 다른 시험지는 지우지 않는다
        if (docRef.current) newDocument();
        else backToUpload();
        void loadPast(trustedAccount());
      },
      { chargeFrom: "new_doc" },
    );
  }

  // -------------------------------------------------------------- 지난 변환 결과

  /** 주인이 맞고(주인 없는 결과는 어떤 경우에도 안 보인다), 만들 결과가 있고, 다른 탭에서 도는 중이 아닐 때만 보여 준다(boot-plan.ts). */
  async function loadPast(account: string | null) {
    const epoch = guard.epoch();
    // 저장소를 못 읽어 남의 보관분을 가려내지 못했으면 보이지 않는다(N7)
    const job = guard.storageUnverified() ? null : await findPast(account, storedDeps);
    // 읽는 사이에 로그아웃·계정 바뀜이 지나갔으면 보여 주지 않는다
    if (!flowRef.current && epoch === guard.epoch()) setPast(job);
  }

  /**
   * 올리기 화면의 지난 결과 카드를 다시 읽는다(§4-2b — 다른 창이 그 사이 끝냈거나, 문제 확인 화면에서 뒤로 왔다). 보여 주기만 하고 지우지 않는다.
   * §4-3 화면(기다리는 파일)은 건드리지 않는다. 저장소를 못 읽어 가려내지 못했던 화면은 지금 읽히면 계정을 다시 확인한 뒤에 보인다.
   */
  async function rereadPast(cancelled: () => boolean) {
    await bootDoneRef.current;
    await pastDeletionRef.current;
    if (cancelled() || pendingNewRef.current) return;
    if (guard.storageUnverified() && (await peekLatestJob()).ok) await refreshMe();
    const epoch = guard.epoch();
    const job = guard.storageUnverified() ? null : await findPast(trustedAccount(), { ...storedDeps, deleteJobs: async () => {} });
    if (cancelled() || epoch !== guard.epoch() || flowRef.current || docRef.current || pendingNewRef.current) return;
    setPast(job && job.id !== droppedPastRef.current ? job : null);
  }

  async function openPast(job: StoredJob) {
    if (loadingRef.current || flowRef.current) return;
    busyStart();
    // 지난 결과를 열면 홈에서 와 기다리던 파일은 비운다(§4-3) — 결과를 본 뒤에는 새 시험지를 다시 올리게
    setPendingNew(null);
    setHandoffNote(null);
    const epoch = guard.epoch();
    try {
      const images = await loadJobImages(job);
      // 읽는 사이에 로그아웃·계정 바뀜이 지나갔으면 열지 않는다(앞사람 결과가 되살아나지 않게)
      if (epoch !== guard.epoch()) return;
      setPast(null);
      if (!images) {
        // 사진이 없는 것이 다른 탭의 새 작업에 밀려서일 수 있다 — 저장된 마지막 작업이 이 카드의 작업일 때만 지운다(P2)
        droppedPastRef.current = job.id;
        void deleteJobsIfLatest(job.id);
        return;
      }
      setNotice(null);
      // 지난 결과를 다시 연 화면 — 첫 변환 안내 대상이 아니다
      const opened = openPastFlow(job, images, browserFlowDeps(async () => []), serverBoxHint());
      shownResults.made(opened, job.id);
      attachFlow(opened, job.accountId, promoRef.current.none());
      window.scrollTo(0, 0);
    } finally {
      busyEnd();
    }
  }

  function discardPast() {
    const shown = past;
    setPast(null);
    if (!shown) return;
    droppedPastRef.current = shown.id;
    // 지우는 일이 끝나기 전에 새 시험지 저장이 겹치지 않게 약속을 쥐어 둔다(openFiles 가 기다린다). 기다리던 파일은 그대로 두고 안내 한 줄만 사라진다(§4-3)
    // 낡은 카드일 수 있다 — 다른 탭이 그 사이 새 작업을 만들었으면 지우지 않고 카드만 거둔다(P2)
    const deleting = deleteJobsIfLatest(shown.id).catch(noop);
    pastDeletionRef.current = deleting;
    void deleting.then(() => {
      if (pastDeletionRef.current === deleting) pastDeletionRef.current = null;
    });
  }

  /** [취소](§4-3) — 홈에서 온 파일을 버린다. 지난 결과는 그대로 남는다 */
  function cancelPendingNew() {
    // 가려 둔 '이어서 하기' 카드가 있으면 되살린다
    const hidden = hiddenResumeRef.current;
    setPendingNew(null);
    restoreResume(hidden);
  }

  // -------------------------------------------------------------- 처음 열 때

  useEffect(() => {
    if (bootRef.current) return;
    // 홈에서 맡긴 파일을 꺼낸다(§4-5) — 한 번만. handleFiles 는 부르지 않는다: 부팅 판단(꺼짐·도는 변환·지난 결과)이 끝나기 전에 읽고 저장하면 안 된다.
    // 파일이 왔으면 '읽는 중'을 판단이 끝날 때까지 켜 두어 그 사이 직접 올리기·카드 누르기가 끼어들지 않게 한다(풀어 주는 곳은 아래 finally 하나).
    const handed = takeHandoff();
    incomingRef.current = handed;
    if (handed?.kind === "files") {
      handoffBusyRef.current = true;
      busyStart();
    }
    let settleBoot: () => void = noop;
    bootDoneRef.current = new Promise<void>((resolve) => {
      settleBoot = resolve;
    });
    bootRef.current = (async () => {
      if (process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_WEB_CONVERT_MOCK === "1") {
        const { installWebConvertMock } = await import("./dev-mock");
        installWebConvertMock();
      }
      // 지난번 로그아웃 때 못 지운 것이 있으면 아무것도 읽기 전에 지운다
      await finishPendingWipe();
      return refreshMe();
    })();
    void bootRef.current
      .then(async (state) => {
      trackEvent("web_convert_view", {
        device: window.matchMedia("(pointer: coarse)").matches ? "mobile" : "pc",
        logged_in: state.status === "ok",
      });
      // 서버를 확인하는 사이에 이 화면을 떠났으면(뒤로 가기) 아무것도 닫지·저장하지·옮기지 않는다(E16)
      if (unmountedRef.current) return;
      const epoch = guard.epoch();
      // 부팅 결과의 꺼짐 — 직접 올린 파일(handleFiles)이 이것을 본다(§4-4). 로그아웃·계정 바뀜이면 forgetEverything 이 비운다
      const disabled = (state.status === "ok" && !state.me.enabled) || (state.status === "logged_out" && !state.enabled);
      bootDisabledRef.current = disabled;
      const taken = incomingRef.current;
      incomingRef.current = null;
      // 홈에서 맡길 때의 계정과 서버가 확인한 계정이 다르면 앞사람의 파일이다 — 버리고 다시 골라 달라고 한다(§10 나-7)
      const incoming: Handoff | null = taken?.kind === "files" && isForeignHandoff(taken.account, trustedAccount()) ? { kind: "expired" } : taken;
      // 서버가 로그인과 계정 번호(user_id)를 확인한 계정만 믿는다(아니면 주인 없음 — 보관분을 보이지 않는다).
      // 남의 보관분은 guard.refresh 가 계정을 확인하는 즉시, 아래 어떤 화면 분기보다 먼저 지웠다.
      // 홈에서 온 파일 때문에 켠 '읽는 중'(handoffBusyRef)은 사용자가 올린 것이 아니라 끼어들기로 보지 않는다
      const interrupted = () => !!docRef.current || (loadingRef.current && !handoffBusyRef.current) || epoch !== guard.epoch();
      // 홈에서 파일이 왔고 메모리에 남은 내 변환이 이미 끝나 있으면 먼저 닫는다(§4-1) — 그래야 아래 판단이 지난 결과·이어서 하기를 빠짐없이 본다.
      // 도는 중이거나 파일함 보관이 10초 안에 안 끝나거나 그 결과가 이 화면에만 있으면 닫지 않는다(그 화면을 그대로 보여 주고 온 파일은 쓰지 않는다)
      let screenOnly = false;
      if (
        incoming?.kind === "files" &&
        kept &&
        shouldCloseFinishedKept({ incoming: "files", kept, account: trustedAccount(), step: kept.flow.getState().step })
      ) {
        const closed = await closeFinishedKept(
          () => epoch === guard.epoch() && !unmountedRef.current,
          () => !guard.storageUnverified(),
        );
        if (epoch !== guard.epoch() || unmountedRef.current) return;
        // 파일함 보관이 도는 것이 아닌데 닫지 않았으면 결과가 이 화면에만 있는 것이다 — 안내 문구가 다르다
        screenOnly = !closed && !!kept && !isBoxBusy(kept.flow.getState().box.status);
      }
      // 무엇을 보여 줄지는 boot-plan.ts 가 정하고(Node 시험으로 잠겨 있다), 여기서는 그대로 따른다.
      const plan = await planBoot(
        {
          serverLoggedIn: state.status === "ok",
          account: trustedAccount(),
          disabled,
          kept,
          storageUnverified: guard.storageUnverified(),
          interrupted,
        },
        storedDeps,
      );
      // 읽는 사이에 로그아웃·계정 바뀜이 지나갔으면(그때 열려 있던 것은 이미 버려졌다) 건드리지 않는다
      if (epoch !== guard.epoch()) return;
      // 홈에서 온 것과 부팅 계획으로 화면이 할 일을 정한다(boot-plan.ts decideHandoff)
      const handoff = decideHandoff(plan, incoming?.kind ?? null);
      if (plan.kind === "attach-kept") {
        if (kept) attachFlow(kept.flow, kept.owner, kept.promo);
        // 온 파일은 쓰지 않았다 — 그 진행·결과 화면 위에 까닭 한 줄(토스트는 진행 화면에 그리지 않는다)
        if (handoff.kind === "attach-kept" && handoff.note) setHandoffNote(screenOnly ? "screen_only" : "busy");
        return;
      }
      if (kept && plan.kept) {
        if (plan.kept === "forget") kept.flow.forget();
        else {
          // 계정을 몰라 화면만 닫는다. 도는 변환과 크레딧 차감은 계속되니 '변환 중' 잠금은 끝날 때까지 쥔다 —
          // 놓으면 새 시험지·[변환하기]가 그 작업 기록을 비워 돈 낸 결과가 사라진다(T3)
          flowLocks.get(kept.flow)?.keepUntil(kept.flow.idle());
          kept.flow.dispose();
        }
        kept = null;
      }
      if (plan.kind === "blocked") {
        block(plan.code);
        if (!flowRef.current) setPast(plan.past);
        return;
      }
      // 홈에서 온 것이 있으면 요금제 이동과 '이어서 하기' 자동 실행은 하지 않는다 — 자동으로 이어 가면 AI 인식이 저절로 불린다(§4-2)
      if (handoff.kind !== "none") {
        // 파일을 여는 데 실패했거나 만료 안내일 때 올리기 화면에 카드로 남길 것 — 지난 결과와, 이어서 할 시험지(자동으로 잇지 않고 카드로만)
        const showCards = () => {
          if (!flowRef.current) setPast(plan.past);
          if (plan.resume && !interrupted()) {
            sessionRef.current = plan.resume.session;
            setResume(plan.resume.session);
          }
        };
        if (handoff.kind === "open" && incoming?.kind === "files") {
          // 지난 결과가 파일함에 온전히 있거나 없다 — 바로 연다. 열지 못하면(오류·다른 탭에서 도는 중) 올리기 화면에 문구와 카드
          const result = await openIncoming(incoming.files, incoming.method, epoch);
          if (result === "confirm") {
            // 저장 직전에 보니 지난 결과가 새로 생겼다 — openFiles 가 §4-3 화면을 놓았다
            hiddenResumeRef.current = plan.resume && !interrupted() ? plan.resume.session : null;
          } else if (result !== "opened" && epoch === guard.epoch() && !unmountedRef.current) {
            showCards();
            // 다른 탭이 그 사이 새 작업을 시작했다 — 부팅 때 읽은 지난 결과는 이미 없을 수 있어 다시 읽는다
            if (result === "busy") await loadPast(trustedAccount());
          }
          return;
        }
        if (handoff.kind === "confirm" && incoming?.kind === "files") {
          // 지난 결과가 파일함에 온전히 없다 — 새 시험지를 열면 그 결과가 지워지므로 사용자가 [새 시험지 열기]를 누를 때까지 기다린다(§4-3).
          // '이어서 하기' 카드는 함께 보이지 않게 하되(고를 행동을 줄인다) [취소]하면 되살린다
          setPast(plan.past);
          hiddenResumeRef.current = plan.resume && !interrupted() ? plan.resume.session : null;
          setPendingNew({ files: incoming.files, method: incoming.method, name: incomingName(incoming.files), pastId: plan.past?.id ?? null });
          return;
        }
        // 맡긴 지 2분이 지나 파일을 잃었다 — 올리기 화면에서 한 줄로 알린다
        setHandoffNote("expired");
        showCards();
        return;
      }
      // F6(b): 크레딧이 0이고 받을 지난 결과가 없고 사용자가 아직 파일을 올리거나 고르는 중이 아니면 곧바로 요금제로.
      // 올려 둔 시험지 세션(이어서 하기)만 있어도 간다 — 보관 시험지는 주인이 있으면 7일(SESSION_TTL_MS), 로그인 전에 올려 주인이 없으면 1시간(ANON_SESSION_TTL_MS)
      // 브라우저에 남아 충전하고 돌아오면 이어진다(변환 결과는 24시간). 주인 없는 시험지는 이동하기 전에 확인된 계정을 적어 7일로 늘린다 — 묻지 않고 이어 가는
      // 경우(mode "continue")만: 카드를 눌러야 이어 가는 경우(mode "card")는 보기만 해서는 적지 않는다는 규칙(ownerToAttach)이라 그대로 두고 1시간이다.
      // 지난 결과가 있으면 그 카드부터 보여 준다. 뒤로·앞으로 가기로 열린 문서는 옮기지 않는다(요금제에서 뒤로 온 사람을 되튕기지 않는다 — chargeRedirect traversal).
      // 다른 탭에서 변환이 도는 중이면(그 변환이 크레딧을 먼저 뺐다) 옮기지 않는다 — 지난 결과 카드는 그 변환이 끝나야 생긴다. 크레딧 0 일 때만 확인한다
      const otherTabRunning = plan.past === null && outOfCredits(guard.me()) ? await jobRunningElsewhere() : false;
      if (unmountedRef.current) return;
      if (epoch !== guard.epoch()) return;
      const openContext = () => ({ hasResult: plan.past !== null, busy: interrupted() || !!flowRef.current, runningElsewhere: otherTabRunning });
      if (chargeTarget("open", openContext())) {
        // 옮기기로 했다 — 이동하면 이 화면의 일이 끝나므로 그 전에 주인을 적는다. 적는 사이 사용자가 파일을 올렸거나 계정이 바뀌었으면 다시 확인한다
        await attachResumeOwner(plan.resume);
        if (epoch !== guard.epoch()) return;
        if (goCharge("open", openContext())) return;
      }
      // 주인을 적는 사이에 떠났으면 이어서 하기(AI 인식까지 갈 수 있다)를 시작하지 않는다
      if (unmountedRef.current) return;
      if (!flowRef.current) setPast(plan.past);
      // 그 사이 파일을 올렸으면 이어서 하기를 건드리지 않는다
      if (!plan.resume || interrupted()) return;
      const saved = plan.resume.session;
      sessionRef.current = saved;
      // 가입·인증하러 다녀온 시험지: 이 탭에서 올렸고 로그인이 확인된 경우에만 묻지 않고 이어 간다.
      // 그 밖(새 탭에서 인증 링크로 돌아온 경우 포함)에는 파일 이름이 보이는 카드를 눌러야 이어 간다.
      if (plan.resume.mode === "continue") {
        // 다른 탭에서 변환이 도는 중이면 저절로 이어 가지 않는다(P1) — 카드도 그 변환이 도는 동안에는 보이지 않는다
        const converting = await isOtherTabConverting(replaceDeps);
        if (unmountedRef.current || epoch !== guard.epoch() || interrupted()) return;
        if (converting) {
          setResume(saved);
          return;
        }
        // 이어 가는 일(AI 인식까지 갈 수 있다)은 오래 걸린다 — 부팅 판단은 여기서 끝났으니 기다리던 것을 먼저 풀어 준다
        settleBoot();
        await continueSaved(saved);
      } else setResume(saved);
    })
      .catch((err) => {
        // 예기치 못한 오류(저장소에 손대는 것 자체가 예외인 브라우저 등)에도 '읽는 중'에 갇히지 않는다 — 홈에서 온 파일을 열지 못했으면 다시 골라 달라고 알린다
        console.warn("[web-convert] 부팅 실패", err);
        if (handed?.kind === "files" && !docRef.current && !pendingNewRef.current && !unmountedRef.current) setHandoffNote("expired");
      })
      .finally(() => {
        // 어느 길로 끝나든(로그아웃·계정 바뀜으로 일찍 나가도, 오류가 나도) 부팅 판단을 기다리던 것을 풀고, 홈에서 온 파일 때문에 켠 '읽는 중'을 거둔다
        settleBoot();
        if (handoffBusyRef.current) {
          handoffBusyRef.current = false;
          busyEnd();
        }
      });
    // 처음 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 단계가 바뀔 때 할 일(끝나면 크레딧 새로 받기, 시작 실패면 알맞은 화면으로)
  useEffect(() => {
    if (!flow) return;
    let step = "";
    const react = () => {
      const state = flow.getState();
      if (state.step === step) return;
      step = state.step;
      if (state.step === "done") {
        // 결과 화면이 떴다 — 화면이 닫힌 흐름은 구독하지 않아 여기 오지 않는다
        shownResults.show(flow);
        void refreshMe();
        // 받을 결과가 생겼다 — 서버 값(web_converted)을 새로 읽기 전에 다음 변환이 첫 변환으로 오해되지 않게 이 화면에 적어 둔다
        if (!state.fromPast && state.items.some((i) => i.state === "ok")) {
          promoRef.current.converted();
          // §3: 변환이 끝나면 흐름이 이 시험지의 올린 파일 저장본을 지운다 — 이 화면의 기억도 '읽을 파일 없음'으로 맞춰
          // [이어서 하기] 카드가 다시 뜨지 않게 한다. 문서는 메모리에 있어 [문제 다시 고르기]는 된다(다시 저장하지는 않는다)
          if (sessionRef.current) sessionRef.current = { ...sessionRef.current, files: [] };
        }
      }
      if (state.step === "stopped" && state.error) {
        const blocked = blockedStarts.get(flow);
        if (blocked) {
          blockedStarts.delete(flow);
          startBlocked(blocked);
        } else startFailed(state.error);
      }
    };
    const unsubscribe = flow.subscribe(react);
    react();
    return unsubscribe;
    // 안에서 부르는 것은 ref 와 setState 만 쓴다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow]);

  // 다른 탭에서 변환이 도는 동안에는 '이어서 하기' 카드를 보이지 않는다(같은 시험지를 또 변환하지 않게, P1). 보관본은 지우지 않는다.
  // 카드를 새로 놓을 때, 올리기가 막히거나 끝날 때(handoffNote·loading), 이 탭으로 돌아올 때 다시 본다.
  // 그 변환이 성공하면 그 시험지의 보관본은 지워진다 — 아직 남아 있을 때만 다시 보인다(눌러도 열 파일이 없는 카드를 내지 않게)
  useEffect(() => {
    if (!resume) return;
    let stale = false;
    const check = () =>
      void isOtherTabConverting(replaceDeps).then(async (converting) => {
        const openable = !converting && (await loadLatestSession())?.id === resume.id;
        if (!stale) setResumeClear(openable ? resume : null);
      });
    check();
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stale = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [resume, handoffNote, loading]);

  // 파일 고르기 창을 연 때 — 창이 떠 있는 동안 뜬 지난 결과 카드는 본 것이 아니다(§4-2b, seenPastId)
  useEffect(() => {
    const onClick = (e: Event) => {
      if (e.target instanceof HTMLInputElement && e.target.type === "file") pickerOpenedRef.current = performance.now();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // 올리기 화면에 '지난 변환 결과' 카드로 보이는 작업과 보이기 시작한 때(§4-2b) — 직접 올리기는 보고 있던 결과에는 묻지 않는다
  const onUploadScreen = !flow && !notice && (phase === "upload" || !doc);
  const cardOnScreen = onUploadScreen && past ? past.id : null;
  useEffect(() => {
    shownCardRef.current = cardOnScreen ? { id: cardOnScreen, since: performance.now() } : null;
  }, [cardOnScreen]);

  // 올리기 화면에 올 때(부팅 뒤·문제 확인에서 뒤로)와 이 탭으로 돌아올 때 지난 결과를 다시 읽는다. 돌아왔다는 신호가 없는 경우(창을 나란히
  // 띄움)는 저장 직전의 확인(checkBeforeReplace)이 막으므로 주기적으로 읽지 않는다
  useEffect(() => {
    if (!onUploadScreen || loading) return;
    let stale = false;
    const reread = () => void rereadPast(() => stale);
    reread();
    const onVisible = () => {
      if (document.visibilityState === "visible") reread();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stale = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
    // rereadPast 는 ref 와 setState·한 번 만든 guard 만 쓴다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onUploadScreen, loading]);

  // F3(12-26): 첫 웹 변환이 끝나 결과 화면이 처음 열리면 'PC 프로그램에서는 이런 것도' 안내를 한 번 띄운다(받기를 누른 직후에서 옮겼다 —
  // 링크를 먼저 누르거나 카카오톡으로 먼저 보내거나 다른 화면에 다녀오면 안 뜨던 길이 없다). 규칙은 app-promo.ts: 계정의 첫 웹 변환만·같은 변환에서 한 번만·
  // 지난 결과 다시 열기와 앱 사용 계정은 안 뜸. 결과가 열리자마자 덮지 않게 짧게(PROMO_DELAY_MS) 기다렸다 띄운다 — 그 사이 결과 화면이 닫히면(문제 확인으로 돌아감·
  // 막힘 안내가 덮음·변환 화면을 나감) 타이머를 거두고 표시도 남기지 않는다(소비는 띄우는 순간에 한다 — 개발 모드의 효과 두 번 실행에도 안전하다).
  const resultOpen =
    !!flow &&
    !!flowState &&
    isResultOpen({
      step: flowState.step,
      okCount: summarize(flowState.items, flowState.stop, flowState.settlement).ok,
      noticeOpen: !!notice,
      leaving,
    });
  useEffect(() => {
    if (!resultOpen) return;
    const timer = window.setTimeout(() => {
      if (consumeResultPromo(gateRef.current)) setAppPromo("done");
    }, PROMO_DELAY_MS);
    return () => window.clearTimeout(timer);
    // flow: 다른 변환으로 바뀌면 그 변환의 gate 로 다시 본다
  }, [resultOpen, flow]);

  // 로그아웃·계정 바뀜 알아채기 — 다른 탭(BroadcastChannel·storage 이벤트)과 같은 탭(BroadcastChannel 이 없으면 window 이벤트, N3),
  // 숨어 있다 돌아왔을 때의 확인. 판단은 account-guard.ts 가 한다(받은 신호의 표시를 맞춰 두는 것까지, N2).
  useEffect(() => {
    const unwatch = watchSignOut(() => guard.loggedOut());
    const onVisible = () => {
      if (document.visibilityState === "visible") void guard.visible();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      unwatch();
      document.removeEventListener("visibilitychange", onVisible);
    };
    // guard 는 처음 만든 하나를 계속 쓴다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // §4: 정답은 고친 뒤 0.4초 뒤에 보관소에 적는다 — 그 사이에 탭을 닫거나 앱을 바꿔도(휴대폰) 적어 두도록 숨는 순간 바로 적는다
  useEffect(() => {
    const flush = () => void flowRef.current?.saveAnswers();
    const onHidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, []);

  useEffect(() => {
    // 개발 모드의 두 번 마운트(정리 → 다시 걸기)는 동기로 이어져, 남은 비동기 일이 보기 전에 '떠남'이 풀린다
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      abortRef.current?.abort();
      docRef.current?.dispose();
      const current = flowRef.current;
      // 시작 전이면 버리고, 변환 중·끝난 것은 남겨 돌아오면 다시 보여 준다
      if (current && ["preparing", "stopped"].includes(current.getState().step)) {
        current.dispose();
        kept = null;
      }
    };
  }, []);

  // -------------------------------------------------------------- 그리기

  // 시작하지 못했거나 하나도 못 바꾼 화면은 '문제 확인' 단계로 보인다
  const flowStage: HeaderStage | null = !flowState || leaving
    ? null
    : flowState.step === "stopped" || (flowState.step === "done" && !flowState.items.some((i) => i.state === "ok"))
      ? "check"
      : flowState.step === "done"
        ? "done"
        : "converting";
  // 막힌 상태 한 장(안내)은 진행 단계 밖이라 머리줄이 단계를 숨긴다(방향서 §5-2·§5-8)
  const stage: HeaderStage = notice ? "notice" : flowStage || phase;
  const loggedIn = me?.status === "ok" ? true : me?.status === "logged_out" ? false : null;
  const canAddPhoto = !!doc && doc.kind === "photos" && !checkPhotoCount(doc.files.length + 1);
  const aiCard: AiCardState = aiRun ? { kind: "running", ...aiRun } : aiMsg ? { kind: "result", ...aiMsg } : { kind: "idle" };
  // 변환 중에는 서버가 방금 알려 준 남은 크레딧이 me 보다 새것이다
  const credits = flowState?.remainingCredits ?? (me?.status === "ok" ? me.me.credits : undefined);
  const pastCard = past && (
    <PastResultCard
      fileName={past.fileName}
      ok={past.items.filter((i) => i.state === "ok").length}
      total={past.items.length}
      busy={loading}
      onOpen={() => void openPast(past)}
      onDiscard={discardPast}
    />
  );

  function renderNotice(current: NonNullable<Notice>) {
    if (current.kind === "auth") {
      return (
        <StateNotice
          icon="lock"
          title={AUTH_EXPIRED.title}
          body={AUTH_EXPIRED.body}
          actions={
            <>
              <a href={LOGIN_HREF} className={`btn-primary ${button.md}`}>
                {AUTH_EXPIRED.login}
              </a>
              {/* 받은 결과가 있으면 로그인이 풀려도 지금 받을 수 있다 — 변환·AI 인식 중이었다면 확인 화면과 박스는 그대로다 */}
              {current.back && (
                <button type="button" onClick={() => setNotice(null)} className={`btn-outline ${button.md}`}>
                  {current.back === "result" ? RESULT.backToResult : START_ERROR.back}
                </button>
              )}
            </>
          }
        />
      );
    }
    const { code } = current;
    // PC 는 설치 안내로, 휴대폰은 설치할 수 없어 '카카오톡으로 나에게 보내기'(무료 소진 화면과 같다)
    const getApp = (primary: boolean) => (
      <>
        <a
          href="/start"
          target="_blank"
          rel="noreferrer"
          onClick={() => trackEvent("web_app_card_click", { location: "web_blocked", method: "link" })}
          className={`${primary ? "btn-primary" : "btn-outline"} hidden ${button.md} pointer-fine:inline-block`}
        >
          {APP_PROMO.cta}
        </a>
        <SendToMeButton location="web_blocked" className="w-full pointer-fine:hidden" />
      </>
    );
    const charge = (primary: boolean, label: string = BLOCKED_ACTIONS.charge) => (
      <a href="/charge" className={`${primary ? "btn-primary" : "btn-outline"} ${button.md} text-center`}>
        {label}
      </a>
    );
    const back = current.back && (
      <button type="button" onClick={() => setNotice(null)} className={`btn-outline ${button.md}`}>
        {current.back === "result" ? RESULT.backToResult : START_ERROR.back}
      </button>
    );
    // 막힌 화면에서도 남아 있는 지난 결과는 받을 수 있다
    const extra = current.back ? undefined : pastCard;

    if (code === "web_free_exhausted") {
      const credits = me?.status === "ok" ? me.me.credits : 0;
      return (
        <StateNotice
          icon="used"
          extra={extra}
          title={BLOCKED[code].title}
          footnote={FREE_USED.footnote}
          body={
            <>
              {current.afterConvert && <span className="mb-1 block font-medium text-zinc-900">{FREE_USED.keepResult}</span>}
              {credits > 0 ? FREE_USED.useInApp(credits) : BLOCKED[code].body}
            </>
          }
          actions={
            <>
              {credits > 0 ? (
                // 남은 무료가 있으면 프로그램이 주 버튼 — 휴대폰은 설치할 수 없어 나에게 보내기
                <div className="flex w-full flex-col gap-2.5 pointer-fine:w-auto pointer-fine:flex-row">
                  <a
                    href="/start"
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => trackEvent("web_app_card_click", { location: "web_free_used", method: "link" })}
                    className={`btn-primary hidden ${button.md} pointer-fine:inline-block`}
                  >
                    {APP_PROMO.cta}
                  </a>
                  <SendToMeButton location="web_free_used" className="pointer-fine:hidden" />
                  {charge(false, FREE_USED.charge)}
                </div>
              ) : (
                <>
                  {charge(true, FREE_USED.charge)}
                  <a href="/files" className={`btn-outline inline-flex items-center justify-center gap-2 ${button.md}`}>
                    <FolderIcon size={18} />
                    {FREE_USED.files}
                  </a>
                </>
              )}
              {back}
            </>
          }
        />
      );
    }

    return (
      <StateNotice
        icon={code === "server" || code === "datacenter" ? "alert" : "info"}
        extra={extra}
        title={BLOCKED[code].title}
        body={BLOCKED[code].body}
        actions={
          <>
            {(code === "no_credits" || code === "expired" || code === "free_cost_cap") && charge(true)}
            {/* [AI 자동 인식]·[변환하기]를 누르다 막힌 안내(intent)에서는 [다시 시도]가 그 일의 관문부터 다시 한다.
                변환 시작이 막힌 안내(back=check, intent 없음)에서는 같은 선택으로 변환을 다시 시작한다 — [문제 확인으로]와 다른 동작 */}
            {(code === "server" || code === "datacenter") && current.back !== "result" && (
              <button
                type="button"
                onClick={() => {
                  if (current.intent) retryIntent(current.intent, current.page);
                  else if (current.back === "check") retryConvert();
                  else if (doc) {
                    setNotice(null);
                    void refreshMe();
                  } else window.location.reload();
                }}
                className={`btn-primary ${button.md}`}
              >
                {BLOCKED_ACTIONS.retry}
              </button>
            )}
            {(code === "server" || code === "daily") && !current.back && doc && loggedIn && (
              <button type="button" onClick={drawManually} className={`btn-outline hidden ${button.md} pointer-fine:inline-block`}>
                {BLOCKED_ACTIONS.draw}
              </button>
            )}
            {(code === "disabled" || code === "daily" || code === "free_cost_cap") && getApp(false)}
            {code === "convert_daily" && getApp(true)}
            {back}
            {/* 돌아갈 곳이 있으면 거기서 새 시험지를 고를 수 있다 */}
            {doc && code !== "disabled" && !current.back && (
              <button type="button" onClick={newDocument} className={`btn-outline ${button.md}`}>
                {BLOCKED_ACTIONS.newDoc}
              </button>
            )}
          </>
        }
      />
    );
  }

  function renderPhase() {
    if (phase === "upload" || !doc) {
      return (
        <UploadDrop
          onFiles={(files, method) => void handleFiles(files, method)}
          busy={loading}
          loadProgress={loadProgress}
          error={fileError}
          offer={offerOf(me, LOGIN_HREF)}
          expiredNote={handoffNote === "expired"}
          waitNote={handoffNote === "busy"}
          incoming={
            pendingNew && (
              <PendingNewCard
                name={pendingNew.name}
                showNotice={!!past}
                busy={loading}
                onOpen={() => void startPendingNew()}
                onCancel={cancelPendingNew}
              />
            )
          }
          resume={
            // [새 시험지 열기]를 기다리는 동안은 '이어서 하기' 카드를 함께 보이지 않는다(고를 행동을 줄인다, §4-3).
            // 다른 탭에서 변환이 도는 동안에도 보이지 않는다 — 확인한 시험지(resumeClear)만 보인다
            resumeClear === resume && resume && !pendingNew && (
              <ResumeCard
                kind={resume.kind}
                name={effectiveExamName(resume.examName, resume.name)}
                pageCount={resume.pageCount}
                busy={loading}
                onContinue={() => void continueFromCard(resume)}
                onDiscard={discardSaved}
              />
            )
          }
          past={pastCard}
        />
      );
    }
    {
      // 올리면 바로 문제 확인 화면(12-15) — 로그인 전에도 박스를 그려 볼 수 있다(limit=null → 막대는 가입을 권한다)
      return (
        <CheckScreen
          kind={doc.kind}
          examName={effectiveExamName(examNameEdited, doc.name)}
          onExamName={commitExamName}
          pages={doc.pages}
          boxes={boxes}
          limit={me?.status === "ok" ? me.me : null}
          block={me?.status === "ok" ? barBlockFromMe(me.me) : null}
          autoNotice={autoNotice}
          flowNote={flowNote}
          activeId={activeId}
          canAddPhoto={canAddPhoto}
          busy={loading || leaving || aiRun !== null || retrying !== null || checking !== null}
          checking={checking}
          working={working}
          retrying={retrying}
          ai={aiCard}
          aiCanRun={pickDetectTargets(boxes, MAX_AUTO_PAGES).length > 0}
          aiTouched={aiTouched}
          orderLocked={aiRun !== null || retrying !== null || checking !== null || loading || !!flow}
          onAiStart={() => void startAi()}
          onAiStop={stopAi}
          onMovePage={movePageTo}
          onActivate={setActiveId}
          onToggle={(page, id) => {
            if (justArrived()) return; // 돌아온 직후 두 번 누른 클릭이 박스를 뒤집지 않게
            userEdit(toggleProblem(boxesRef.current, page, id));
          }}
          onDeleteProblem={(page, id) => {
            if (!canEditBoxes()) return;
            deletedRef.current++;
            userEdit(deleteProblem(boxesRef.current, page, id));
          }}
          onDeleteFigure={(page, id) => {
            if (!canEditBoxes()) return;
            deletedRef.current++;
            userEdit(deleteFigure(boxesRef.current, page, id));
          }}
          onDraw={(page, box: NormBox) => {
            if (!canEditBoxes()) return;
            const id = newId();
            userEdit(addProblem(boxesRef.current, page, id, box));
            setActiveId(id);
          }}
          onDrawFigure={(page, box, parentId) => {
            const size = docRef.current?.pages[page];
            if (!size || !canEditBoxes()) return;
            const id = newId();
            const next = addFigure(boxesRef.current, page, id, box, { width: size.width, height: size.height }, parentId);
            if (next === boxesRef.current) return;
            userEdit(next);
            setActiveId(id);
          }}
          onAdjust={(page, target, box) => {
            if (!canEditBoxes()) return;
            const next = setBoxGeometry(boxesRef.current, page, target, box);
            if (next !== boxesRef.current) userEdit(next);
          }}
          onRetryPage={(page) => void retryPage(page)}
          onClearSelection={() => {
            if (justArrived()) return;
            userEdit(clearSelection(boxesRef.current));
          }}
          onConvert={startConvert}
          onAddPhotos={(files) => void addPhotos(files)}
          onNewDocument={newDocument}
        />
      );
    }
  }

  return (
    <div className="min-h-dvh bg-zinc-50 text-zinc-900">
      <ConvertHeader
        stage={stage}
        fileName={doc ? effectiveExamName(examNameEdited, doc.name) : flowState?.fileName}
        pageCount={doc?.kind === "pdf" ? doc.pages.length : undefined}
        credits={credits}
        expiry={me?.status === "ok" ? creditExpiry(me.me.expires_at, me.me.expired) : null}
        loggedIn={loggedIn}
        loginHref={LOGIN_HREF}
        onBack={!flow && doc && phase !== "upload" ? backToUpload : undefined}
      />
      {notice ? (
        renderNotice(notice)
      ) : flow && flowState && !leaving ? (
        <>
        {handoffNote === "busy" && (
          // 홈에서 올린 파일은 쓰지 않았다 — 하던 작업이 끝난 뒤에 다시 올리라는 한 줄(토스트는 이 화면에 그리지 않는다)
          <div className={`${pageClass.wide} pt-4`}>
            <p role="status" className={surface.note}>
              {HANDOFF.busy}
            </p>
          </div>
        )}
        {handoffNote === "elsewhere" && (
          <div className={`${pageClass.wide} pt-4`}>
            <p role="status" className={surface.note}>
              {HANDOFF.convertingElsewhere}
            </p>
          </div>
        )}
        {handoffNote === "screen_only" && (
          // 끝난 결과가 이 화면에만 있어 닫지 않았다 — 받은 뒤에 올려 달라는 한 줄
          <div className={`${pageClass.wide} pt-4`}>
            <p role="status" className={surface.note}>
              {HANDOFF.screenOnly}
            </p>
          </div>
        )}
        <ConvertStage
          state={flowState}
          // F6(12-26): 방금 변환으로 크레딧이 0이 됐으면 [새 시험지 변환하기] 자리가 [충전하고 계속 변환하기](결과 화면은 자동으로 옮기지 않는다 — 파일을 받아야 한다)
          chargeHref={resultChargeHref(me, confirmedRemaining(flowState))}
          flow={flow}
          canPickAgain={!!doc}
          onCancel={cancelConvert}
          onRetryStart={retryStart}
          onRestart={() => {
            dropFlow();
            startConvert();
          }}
          onDownloaded={noop /* 12-26 F3: 받기 직후에는 안내를 띄우지 않는다(결과 화면이 열릴 때 띄운다). ResultScreen 이 아직 이 콜백을 부르므로 prop 만 남겼다 */}
          onOpenAppPromo={() => {
            // 링크로 먼저 열었으면 결과가 열릴 때 또 뜨지 않는다
            markPromoOpened(gateRef.current);
            setAppPromo("link");
          }}
          onChooseBox={(enabled) => void flow.chooseBox(enabled)}
          onRetryBox={() => void flow.retryBox()}
          onRemake={flow.remake}
          onAgain={pickAgain}
          onNewDocument={nextDocument}
        />
        </>
      ) : (
        renderPhase()
      )}
      {phase !== "upload" && !notice && (!flow || leaving) && (fileError || hint) && (
        <Toast
          message={fileError ? FILE_ERROR[fileError] : hint!}
          onClose={() => {
            setFileError(null);
            setHint(null);
          }}
        />
      )}

      {appPromo && <AppPromoDialog trigger={appPromo} onClose={() => setAppPromo(null)} />}

      {gate?.kind === "signup" && !notice && (
        // 가입을 시작하기 전에 창을 닫으면 아무 일도 시작하지 않고, 하려던 일 기록도 지운다 — 공용 PC 에서 나중에 로그인해도 AI 가 저절로 돌지 않게(F4).
        // 하려던 일은 창을 열 때가 아니라 [로그인]으로 이동하거나 가입을 제출해 성공했을 때 적는다(창만 열고 떠나도 남지 않게, 12-26).
        // (가입을 마친 뒤 인증 메일을 기다리는 창 VerifyWait 는 닫아도 기록을 남겨, 다른 탭에서 인증하고 돌아와도 이어 간다)
        <SignupSheet
          loginHref={LOGIN_HREF}
          onClose={() => {
            patchSession(signupSheetClosed());
            setGate(null);
          }}
          onEnterLogin={() => patchSession(signupEntered(gate, "login"))}
          onSignedUp={(r) => void afterSignup(r, gate)}
        />
      )}
      {gate?.kind === "verify" && !notice && (
        <VerifyWait
          email={gate.email}
          password={gate.password}
          loginHref={LOGIN_HREF}
          onVerified={() => void afterVerified(gate.intent)}
          onEditEmail={() => setGate({ kind: "signup", intent: gate.intent, page: gate.page })}
          onClose={() => setGate(null)}
        />
      )}
    </div>
  );
}
