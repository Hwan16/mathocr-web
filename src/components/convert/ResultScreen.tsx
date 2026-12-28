"use client";

// 결과·받기(방향서 §5-9) — 파일 카드가 먼저, 미리보기는 표 하나로.
// 주 행동: PC 는 [한글 파일 받기], 휴대폰은 노란 [카카오톡으로 보내기](파일함에 보관됐을 때) → [이 휴대폰에 받기].
// 휴대폰(state.phone)은 결과가 나오면 파일함에 미리 보관돼 [카카오톡으로 보내기]가 한 번에 열린다 — 보낸 뒤 [다시 보내기]·[링크 복사] 한 줄(12-28).
// 카드가 화면에서 벗어나면 아래에 받기 막대가 올라온다(IntersectionObserver — 카드가 보이는 동안은 숨겨 같은 버튼이 두 번 보이지 않게).
// PC 프로그램 안내는 카드 대신 맨 아래 글 링크 한 줄(2026-12-12) — 누르면 안내 팝업이 열린다. 첫 변환 뒤 받기 직후의 자동 팝업도 같은 팝업이다.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import KakaoIcon from "@/components/KakaoIcon";
import { trackEvent } from "@/lib/analytics";
import { preloadKakaoSdk, readyKakaoSend, shareFileLinkWhenActive, userActivationActive } from "@/lib/kakao-share";
import { answersKey, boxIsStale, filledCount, invalidFormulaRows } from "@/lib/web-convert/answers";
import { HWPX_MIME } from "@/lib/web-convert/browser/assemble";
import { blockedByStaleBox, type Flow, type FlowState } from "@/lib/web-convert/browser/conversion-flow";
import { copyText } from "@/lib/web-convert/browser/clipboard";
import { downloadUrlFor, shareLinkFor } from "@/lib/web-convert/browser/file-box-client";
import { ANSWERS, APP_PROMO, FILE_BOX_ASK, NONE_OK, RESULT } from "@/lib/web-convert/copy";
import { canClaimRefund, resultNotes } from "@/lib/web-convert/outcome";
import { chargeLink, joinNotes, kakaoButtonVisible, linkBlockPlaces, messageInBar, nameReceiveButton, nextReceived, oneAtATime, resultEmphasis, staleNoticeVisible, tapButtonPlaces, type Emphasis } from "@/lib/web-convert/share-rules";
import { sentenceLines } from "@/lib/web-convert/text-lines";
import { useHideChannelButton } from "./ActionBar";
import PreviewTable, { type RowNote } from "./PreviewTable";
import { useProblemViews } from "./ProblemRow";
import { CheckIcon, DownloadIcon, FileIcon, FolderIcon, InfoIcon, PlusIcon, Spinner } from "./icons";
import { bar, button, focus, page, surface, text } from "./ui";

/** 앱 안 브라우저 — 브라우저 안에서 만든 파일 받기가 막히는 곳 */
const IN_APP = /KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|Line\//i;

const parseDate = (iso: string | null) => {
  const date = iso ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

function saveBytes(bytes: Uint8Array, name: string) {
  const href = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: HWPX_MIME }));
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

/** 파일 이름 — 길면 앞쪽이 줄고 확장자(.hwpx)는 늘 보인다(확장자가 잘리면 어떤 파일인지 모른다) */
function FileName({ name, className = "" }: { name: string; className?: string }) {
  const match = /^(.*?)(\.hwpx?)$/i.exec(name);
  const stem = match ? match[1] : name;
  const extension = match ? match[2] : "";
  return (
    <span className={`flex min-w-0 ${className}`} title={name}>
      <span className="min-w-0 truncate">{stem}</span>
      <span className="shrink-0">{extension}</span>
    </span>
  );
}

/** 문서 모양 그림 — 접힌 모서리 대신 가는 줄 몇 개와 HWPX 표시(그림이라 스크린 리더에는 숨김) */
function DocGraphic() {
  return (
    <span
      aria-hidden="true"
      className="flex h-[68px] w-[54px] shrink-0 flex-col justify-between rounded-md border border-zinc-300 bg-white p-2 shadow-[2px_2px_0_0_#e4e4e7]"
    >
      <span className="space-y-1">
        <span className="block h-[3px] rounded-full bg-zinc-200" />
        <span className="block h-[3px] w-4/5 rounded-full bg-zinc-200" />
        <span className="block h-[3px] w-3/5 rounded-full bg-zinc-200" />
      </span>
      <span className="text-[10px] font-semibold leading-none text-zinc-500">HWPX</span>
    </span>
  );
}

/** 카카오 노랑 작은 네모 + 말풍선 — 글줄 속 '카카오톡으로 보내기' */
function KakaoMark() {
  return (
    <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center rounded-[5px] bg-[#fee500]">
      <KakaoIcon size={13} />
    </span>
  );
}

export default function ResultScreen({
  state,
  flow,
  onDownloaded,
  onOpenAppPromo,
  onChooseBox,
  onRetryBox,
  onRemake,
  onAgain,
  onNewDocument,
  chargeHref,
}: {
  state: FlowState;
  /** 정답을 넣고(setAnswer) 받을 때 정답이 든 최신 파일을 만들고(ensureFile) 첫 받기에서 파일함에 보관하는(ensureBox) 흐름. 휴대폰은 링크까지(linkInClick·enableLink) */
  flow: Pick<Flow, "ensureFile" | "ensureBox" | "setAnswer" | "setAnswers" | "getState" | "linkInClick" | "enableLink" | "linkDelivered">;
  /**
   * 12-26 F6 — 있으면 [새 시험지 변환하기] 자리에 [충전하고 계속 변환하기]가 이 주소로 가는 링크로 나온다(크레딧이 0일 때, 부르는 쪽이 넘긴다).
   * 없으면 지금과 같다. 같은 사이트 안 경로('/charge?…')만 받는다(share-rules.ts chargeLink). 강조 규칙은 [새 시험지 변환하기]와 같다.
   */
  chargeHref?: string;
  /** [한글 파일 받기]를 눌러 받기를 시작한 직후(첫 변환 뒤 안내 팝업을 띄울지는 부르는 쪽이 정한다) */
  onDownloaded: () => void;
  /** 맨 아래 [해설 생성은 PC 프로그램에서 →] */
  onOpenAppPromo: () => void;
  onChooseBox: (enabled: boolean) => void;
  onRetryBox: () => void;
  onRemake: () => void;
  /** 같은 시험지에서 문제 다시 고르기. 지난 결과에서 연 화면에는 없다 */
  onAgain?: () => void;
  onNewDocument: () => void;
}) {
  const views = useProblemViews(state.images, state.items);
  const [message, setMessage] = useState("");
  const [sharing, setSharing] = useState(false);
  /**
   * 첫 [카카오톡으로 보내기]가 보관을 기다리는 사이 브라우저가 '누름이 끝났다'고 하면(사파리·휴대폰은 그 뒤의 공유 창을 막는다)
   * 보내지 않고 이것을 둔다 — 사용자가 [카카오톡 열기]를 한 번 더 누르면 그 클릭 안에서 준비된 카드를 보낸다.
   */
  const [tap, setTap] = useState<{ send: () => boolean; url: string; notice: string } | null>(null);
  /** 정답 글 칸에 글을 쓰는 중 — 휴대폰에서 아래 받기 막대가 키보드 위에서 입력 칸을 가리지 않게 막대를 숨긴다 */
  const [typing, setTyping] = useState(false);
  /**
   * 이 화면에서 받았는가(12-26 F5) — 받기를 시작했거나 카카오톡 공유 창을 열었으면 true. 화면 메모리에만 둔다(저장소 금지) —
   * 지난 결과로 다시 연 화면은 새 화면이라 늘 받기 전에서 시작한다. 파일 만들기 실패·카카오톡 need_tap 은 받은 것이 아니다(share-rules.ts nextReceived).
   */
  const [received, setReceived] = useState(false);
  /** 이 화면에서 카카오톡 공유 창을 열었는가 — 휴대폰은 그 뒤 [다시 보내기]·[링크 복사] 한 줄을 보인다 */
  const [kakaoSent, setKakaoSent] = useState(false);
  /** [링크 복사]의 결과 — 누른 자리(그 한 줄 아래)에 보인다. 위쪽 안내 줄은 막대에서 누르면 화면 밖이다 */
  const [copyNote, setCopyNote] = useState("");
  /** [링크 복사]가 도는 중 — 겹쳐 누르면 켜기·복사가 두 번 나간다 */
  const copying = useRef(false);
  const inApp = typeof navigator !== "undefined" && IN_APP.test(navigator.userAgent);

  // 파일 카드가 화면에서 벗어났을 때만 아래 받기 막대를 올린다. 처음(관찰 전)에는 카드가 보인다고 본다
  const cardRef = useRef<HTMLElement>(null);
  const [cardInView, setCardInView] = useState(true);
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setCardInView(false);
      return;
    }
    const io = new IntersectionObserver(([entry]) => setCardInView(entry.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const showBar = !cardInView && !typing;
  useHideChannelButton(!cardInView);

  const settlement = state.settlement && state.settlement.status !== "cancelling" ? state.settlement : null;
  /** 위쪽 안내 줄(장애·중단 사유·정산·반환) — 규칙은 outcome.ts 에서 시험으로 잠근다 */
  const notes = resultNotes(state.stop, state.settlement);
  const ok = state.items.filter((i) => i.state === "ok").length;
  const figures = state.items.reduce((n, item, i) => (item.state === "ok" ? n + (state.images[i]?.figures.length ?? 0) : n), 0);
  const used = settlement?.okCount ?? null;
  const { box, file } = state;
  // §4(사용자 결정 ⓐ): PC 는 첫 받기·카카오톡을 누를 때 파일함에 보관한다(휴대폰은 결과가 나오면 미리) — 카카오톡 버튼은 보관 전에도 보이고(누르면 보관한 뒤 보낸다),
  // 파일함을 안 쓰는 회원(disabled)과 아직 보관 여부를 고르지 않은 회원(ask, 아래 카드에서 고른다)에게는 보이지 않는다
  // choosing(보관 여부 답을 보내는 중)·rejected(서버가 보관을 거절)에도 숨긴다 — 규칙은 share-rules.ts
  const canShare = kakaoButtonVisible(box.status);
  const ready = file.status === "ready";
  // 카카오톡 버튼이 보이는 동안 SDK 를 미리 받아 둔다 — 보관을 기다린 뒤의 두 번째 누름이 그 자리에서(동기로) 보내려면 SDK 가 이미 있어야 한다
  const kakaoShown = canShare && file.status !== "failed";
  useEffect(() => {
    if (kakaoShown) preloadKakaoSdk();
  }, [kakaoShown]);
  const stale = useMemo(
    () => boxIsStale({ box: state.box, boxAnswersKey: state.boxAnswersKey, answers: state.answers }),
    [state.box, state.boxAnswersKey, state.answers],
  );
  // 휴대폰은 곧 갈아 끼우므로, 이미 공유했거나 갈아 끼우지 못했을 때만 알린다(share-rules.ts)
  /** 안내 속 '[한글 파일 받기]'를 이 화면에 실제로 보이는 버튼 이름으로(휴대폰은 [이 휴대폰에 받기]) */
  const receiveName = (line: string) => nameReceiveButton(line, state.phone, RESULT.receiveMobile);
  const showStale = staleNoticeVisible({ stale, phone: state.phone, boxSync: state.boxSync });
  const hasNotes = !!(notes.outage || notes.stop || notes.unsettled || notes.refunded);

  const noteFor = (item: (typeof state.items)[number]): RowNote => {
    if (item.state === "ok") return { text: state.replaced.includes(item.idx + 1) ? RESULT.replaced : null, refunded: false };
    const kind = item.kind ?? "skipped";
    // 반환 표시는 정산이 확인됐고 서버가 성공으로 세지 않은 것이 분명할 때만
    return { text: RESULT.rowFailed[kind], refunded: canClaimRefund(state.items, state.settlement) };
  };

  /**
   * [한글 파일 받기] — 누르는 순간의 정답이 든 파일을 받는다(ensureFile 은 정답이 바뀌었으면 그 자리에서 다시 만든다).
   * 일반(PC·휴대폰) 경로는 첫 await 전에 저장을 시작한다 — iOS 사파리는 클릭이 끝난 뒤의 저장을 막는다. 파일함 보관은 저장을 시작한 다음에 한다.
   */
  async function download() {
    setMessage("");
    setTap(null);
    setCopyNote("");
    const latest = flow.ensureFile();
    // 파일이 있어 저장·받기 링크로 가면 받기를 시작한 것이다 — 파일 만들기 실패(bytes 없음)는 받은 것이 아니다
    setReceived((prev) => nextReceived(prev, { type: "download", started: !!latest.bytes }));
    if (!latest.bytes) return;
    const now = flow.getState();
    trackEvent("web_download", { with_answers: filledCount(now.answers) > 0 });
    // 덜 쓴 수식은 한글 파일에 못 들어간다 — 받은 직후에 어느 문제인지 알린다
    const incomplete = invalidFormulaRows(now.answers);
    const notice = incomplete.length ? ANSWERS.skippedFormula(incomplete) : "";

    if (!inApp) {
      saveBytes(latest.bytes, latest.name);
      void flow.ensureBox();
      if (notice) setMessage(notice);
      // 받기를 먼저 시작한 뒤에 알린다 — 안내 팝업이 받기를 막거나 늦추지 않게
      onDownloaded();
      return;
    }

    // 앱 안 브라우저 — 브라우저 안에서 만든 파일 받기가 막혀 파일함의 받기 링크로 받는다. 보관한 뒤에 정답을 고쳤으면 그 파일은 낡았다
    await flow.ensureBox();
    const after = flow.getState();
    const outdated = boxIsStale({ box: after.box, boxAnswersKey: after.boxAnswersKey, answers: after.answers });
    const notes = notice ? [notice] : [];
    if (after.box.status === "saved" && after.box.id && !outdated) {
      const url = await downloadUrlFor(after.box.id);
      if (url) {
        window.location.href = url;
        if (notice) setMessage(notice);
        onDownloaded();
        return;
      }
      notes.push(RESULT.downloadFailed);
    } else if (outdated) {
      notes.push(RESULT.inAppStale);
    }
    saveBytes(latest.bytes, latest.name);
    if (notes.length) setMessage(notes.join(" "));
    onDownloaded();
  }

  /** 받기 주소 복사 — 됐으면 흐름에 알린다('아직 열리지 않아요' 안내를 거둘 수 있게) */
  async function copyShareLink(url: string) {
    const copied = await copyText(url);
    if (copied) flow.linkDelivered(url);
    return copied;
  }

  /** 카카오톡 카드에 담을 것 */
  const card = (link: { url: string; expiresAt: string }) => ({
    url: link.url,
    title: RESULT.shareTitle(file.name),
    description: RESULT.shareDescription(state.items.length, parseDate(link.expiresAt)),
  });

  /** [카카오톡으로 보내기] — 카카오톡은 파일함의 받기 링크를 보낸다. 아직 보관 전이면 보관하고(첫 받기와 같은 보관) 보낸다 */
  async function share() {
    // 클릭 순간에 누름이 살아 있었는지 — 첫 await 전에 읽어야 한다. 이미 보관된 결과도 받기 링크·SDK 를 기다리는 사이 끝날 수 있다
    const activeAtClick = userActivationActive(typeof navigator === "undefined" ? undefined : navigator);
    if (sharing || !canShare) return;
    setSharing(true);
    setMessage("");
    setTap(null);
    setCopyNote("");
    // 덜 쓴 수식은 한글 파일에 못 들어간다 — 받기와 같이, 보낸 직후에 어느 문제인지 알린다(안내가 겹치면 이어 붙인다)
    const incomplete = invalidFormulaRows(flow.getState().answers);
    const notice = incomplete.length ? ANSWERS.skippedFormula(incomplete) : "";
    // 휴대폰: 보관 파일·받아 둔 주소·SDK 가 준비돼 있으면 이 클릭 안에서 바로(링크 켜기 → 카카오톡). 여기까지 await 가 없어야 한다
    const quick = flow.linkInClick((link) => readyKakaoSend(card(link)));
    trackEvent("web_share_kakao", { one_tap: !!quick });
    if (quick) {
      setReceived((prev) => nextReceived(prev, { type: "share", status: quick.value ? "sent" : "failed" }));
      if (quick.value) {
        setKakaoSent(true);
        if (notice) setMessage(notice);
      } else setMessage(joinNotes((await copyShareLink(quick.url)) ? RESULT.shareCopied : RESULT.shareCopyFailed, notice));
      setSharing(false);
      return;
    }
    const pressKey = answersKey(flow.getState().answers);
    // 보관을 기다려야 하면(처음 누름·다른 눌림이 올리는 중) 그동안 누름(사용자 동작)이 끝날 수 있다 — 이미 보관된 결과는 기다릴 일이 없다
    const waited = flow.getState().box.status !== "saved";
    await flow.ensureBox();
    const after = flow.getState();
    if (after.box.status !== "saved" || !after.box.id) {
      const reason = after.box.status === "ask" ? RESULT.shareChooseFirst : after.box.status === "rejected" ? RESULT.boxRejected : RESULT.shareNeedsBox;
      setMessage(joinNotes(reason, notice));
      setSharing(false);
      return;
    }
    // 휴대폰: 누른 순간의 정답을 파일함 파일에 못 넣었으면 고치기 전 파일을 보내지 않는다
    if (blockedByStaleBox(after, pressKey)) {
      setMessage(joinNotes(RESULT.shareStaleFailed, notice));
      setSharing(false);
      return;
    }
    let link: { url: string; expiresAt: string } | null;
    if (after.phone) {
      // 휴대폰은 링크를 켠 것을 확인하고 보낸다
      const reply = await flow.enableLink();
      // 로그인이 풀렸거나 파일이 없어진 것은 아래 링크 안내(linkNotice)가 말한다
      if (reply.kind === "auth" || reply.kind === "gone") {
        setSharing(false);
        return;
      }
      link = reply.kind === "ok" ? reply : null;
    } else link = await shareLinkFor(after.box.id);
    if (!link) {
      // 앞선 '아직 열리지 않아요'가 남아 있으면 그것 하나만 말한다
      if (flow.getState().linkNotice !== "not_open") setMessage(joinNotes(RESULT.shareFailed, notice));
    } else {
      const attempt = await shareFileLinkWhenActive(card(link), { waited, activeAtStart: activeAtClick });
      // 공유 창이 열렸으면(sent) 보낸 것이다 — need_tap(아직 안 보냄)·failed(링크 복사로 대신)는 받은 것이 아니다
      setReceived((prev) => nextReceived(prev, { type: "share", status: attempt.status }));
      if (attempt.status === "sent") {
        flow.linkDelivered(link.url);
        setKakaoSent(true);
        if (notice) setMessage(notice);
      } else if (attempt.status === "need_tap") {
        // 보관을 기다리는 사이 누름이 끝나 지금 부르면 브라우저가 막는다 — 한 번 더 누르게 한다(그 클릭 안에서 보낸다)
        setTap({ send: attempt.send, url: link.url, notice });
        setMessage(joinNotes(RESULT.shareTapNotice, notice));
      } else {
        // 복사가 거절되면(iOS 사파리는 비동기 뒤 사용자 동작이 풀려 거절하기도 한다) 복사했다고 말하지 않는다
        setMessage(joinNotes((await copyShareLink(link.url)) ? RESULT.shareCopied : RESULT.shareCopyFailed, notice));
      }
    }
    setSharing(false);
  }

  /** [카카오톡 열기] — 두 번째 누름. 이 클릭 안에서(await 앞에서) 준비해 둔 카드를 보낸다 */
  function sendTap() {
    const pending = tap;
    if (!pending) return;
    const sent = pending.send();
    setTap(null);
    setReceived((prev) => nextReceived(prev, { type: "share", status: sent ? "sent" : "failed" }));
    if (sent) {
      flow.linkDelivered(pending.url);
      setKakaoSent(true);
      setMessage(pending.notice);
      return;
    }
    void copyShareLink(pending.url).then((copied) => setMessage(joinNotes(copied ? RESULT.shareCopied : RESULT.shareCopyFailed, pending.notice)));
  }

  /** [링크 복사](휴대폰, 보낸 뒤 한 줄) — 준비돼 있으면 누른 그 자리에서 복사한다 */
  function copyLink() {
    return oneAtATime(copying, async () => {
      setMessage("");
      setCopyNote("");
      const note = (copied: boolean) => setCopyNote(copied ? RESULT.linkCopied : RESULT.linkCopyFailed);
      const quick = flow.linkInClick((link) => () => copyShareLink(link.url));
      if (quick) return note(await quick.value);
      // 정답을 고쳐 파일함 파일이 낡았다 — 바꾼 뒤 복사한다. 아이폰은 기다린 뒤의 복사를 막을 수 있고, 그때는 한 번 더 누르면 바로 된다
      const pressKey = answersKey(flow.getState().answers);
      await flow.ensureBox();
      const after = flow.getState();
      if (after.box.status !== "saved") return setCopyNote(RESULT.shareFailed);
      if (blockedByStaleBox(after, pressKey)) return setCopyNote(RESULT.shareStaleFailed);
      const reply = await flow.enableLink();
      if (reply.kind === "ok") return note(await copyShareLink(reply.url));
      if (reply.kind === "retry" && flow.getState().linkNotice !== "not_open") setCopyNote(RESULT.shareFailed);
    });
  }

  const storage: ReactNode =
    box.status === "idle" ? (
      <span className="inline-flex items-center gap-1.5">
        <FolderIcon size={14} className="shrink-0" />
        {RESULT.keepOnReceive}
      </span>
    ) : box.status === "saving" || box.status === "choosing" ? (
      <span className="inline-flex items-center gap-1.5">
        <Spinner size={12} />
        {RESULT.saving}
      </span>
    ) : box.status === "saved" ? (
      <span className="inline-flex items-center gap-1.5">
        <FolderIcon size={14} className="shrink-0" />
        {RESULT.keptUntil(parseDate(box.expiresAt))}
      </span>
    ) : box.status === "disabled" ? (
      RESULT.disabled(null)
    ) : box.status === "rejected" ? (
      // 서버가 이 결과의 보관을 거절했다 — 끝난 실패라 [다시 보관]이 없다(파일 받기는 그대로 된다)
      RESULT.boxRejected
    ) : box.status === "failed" ? (
      <span>
        {RESULT.boxFailed}{" "}
        <button type="button" onClick={onRetryBox} className={`whitespace-nowrap rounded-sm underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900 ${focus}`}>
          {RESULT.boxRetry}
        </button>
      </span>
    ) : null;

  // 두 곳(카드·아래 막대)에서 같은 버튼을 쓴다 — 휴대폰은 카카오톡(주)이 앞, 받기가 뒤.
  // 보이고 숨기는 건 버튼이 아니라 감싼 칸이 한다(버튼 크기 값이 display 를 가져 hidden 과 겹치지 않게)
  // 큰 두 버튼의 강조(12-26 F5) — [한글 파일 받기]와 [새 시험지 변환하기](충전 링크가 있으면 [충전하고 계속 변환하기])의 보라 주 버튼은 한 번에 하나.
  // PC 와 휴대폰은 받기 전 [한글 파일 받기]의 강조만 다르다(휴대폰은 노란 카카오톡이 앞서면 받기가 처음부터 테두리) — 규칙은 share-rules.ts resultEmphasis
  const pcRoles = resultEmphasis({ received, kakaoLeads: false });
  const phoneRoles = resultEmphasis({ received, kakaoLeads: canShare });
  const emphasisClass = (emphasis: Emphasis) =>
    emphasis === "primary" ? `btn-primary ${button.disabledPrimary}` : `btn-outline ${button.disabledOutline}`;
  const downloadButton = (className: string, label: string) => (
    <button type="button" data-action="download" disabled={!ready} onClick={() => void download()} className={className}>
      {label}
    </button>
  );
  const pcDownloadButton = (
    <button
      type="button"
      data-action="download"
      disabled={!ready}
      onClick={() => void download()}
      className={`${emphasisClass(pcRoles.download)} whitespace-nowrap ${button.lg}`}
    >
      <DownloadIcon size={18} />
      {RESULT.download}
    </button>
  );
  // 다음 변환으로 가는 큰 버튼 — 카드 바로 아래·아래 막대에 같은 모양으로. 크레딧이 0이면(chargeHref) 같은 자리에 충전 링크가 나온다
  const chargeUrl = chargeLink(chargeHref);
  const nextControl = (emphasis: Emphasis, className: string) => {
    const classes = `${emphasis === "primary" ? "btn-primary" : "btn-outline"} whitespace-nowrap ${button.lg} ${className}`;
    const inner = (
      <>
        <PlusIcon size={18} />
        {chargeUrl ? RESULT.chargeContinue : RESULT.newDoc}
      </>
    );
    return chargeUrl ? (
      <a href={chargeUrl} data-action="charge-continue" className={classes}>
        {inner}
      </a>
    ) : (
      <button type="button" data-action="new-document" onClick={onNewDocument} className={classes}>
        {inner}
      </button>
    );
  };
  const kakaoButton = (className: string) => (
    <button
      type="button"
      data-action="share"
      disabled={sharing || !ready}
      onClick={() => void share()}
      className={`kakao-btn ${button.lg} ${className} disabled:opacity-70`}
    >
      <KakaoIcon />
      {RESULT.kakao}
    </button>
  );

  // 휴대폰: 보낸 뒤 한 줄([다시 보내기]·[링크 복사])과 링크 안내 — [카카오톡 열기]와 같은 규칙으로 막대 아니면 카드 아래 한 곳
  const linkPlaces = linkBlockPlaces({
    phone: state.phone,
    // '아직 열리지 않아요'는 보낸 뒤의 안내다 — 다시 열어 이 화면에서 보낸 적이 없어도 [다시 보내기]·[링크 복사]를 준다
    sent: kakaoSent || state.linkNotice === "not_open",
    hasLink: !!state.share,
    notice: !!state.linkNotice,
    tap: !!tap,
    barShown: showBar,
  });
  const linkNoticeText =
    state.linkNotice === "not_open" ? RESULT.linkNotOpen : state.linkNotice === "auth" ? RESULT.linkAuth : state.linkNotice === "gone" ? RESULT.shareFailed : null;
  /** 아래 막대(좁은 자리) — 물음과 두 버튼을 한 줄로. 링크 안내가 있으면 물음 대신 그 안내를 보인다 */
  const linkBarBlock = (
    <div data-block="sent-link">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        {linkNoticeText ? (
          <p role="status" className="py-1.5 text-[13px] leading-5 text-zinc-900">
            {linkNoticeText}
          </p>
        ) : (
          <p className="py-1.5 text-[13px] leading-5 text-zinc-600">{RESULT.sentAskShort}</p>
        )}
        {linkPlaces.resend && (
          <div className="ml-auto flex shrink-0 gap-4 whitespace-nowrap">
            <button type="button" data-action="share-again" disabled={sharing} onClick={() => void share()} className={`rounded-sm py-1.5 ${button.link} ${focus}`}>
              {RESULT.sentAgain}
            </button>
            <button type="button" data-action="share-copy" onClick={() => void copyLink()} className={`rounded-sm py-1.5 ${button.link} ${focus}`}>
              {RESULT.sentCopy}
            </button>
          </div>
        )}
      </div>
      {linkPlaces.resend && copyNote && (
        <p role="status" className="text-[13px] leading-5 text-zinc-900">
          {copyNote}
        </p>
      )}
    </div>
  );
  /** 카드 안 — [카카오톡으로 보내기]·[이 휴대폰에 받기] 바로 아래 */
  const linkCardBlock = (
    <div data-block="sent-link" className="space-y-1.5 pt-1">
      {linkNoticeText && (
        <p role="status" className="text-[13px] leading-5 text-zinc-900">
          {linkNoticeText}
        </p>
      )}
      {linkPlaces.resend && (
        <>
          <p className="text-[13px] leading-5 text-zinc-600">{RESULT.sentAsk}</p>
          <div className="flex gap-2">
            <button type="button" data-action="share-again" disabled={sharing} onClick={() => void share()} className={`btn-outline whitespace-nowrap ${button.sm}`}>
              {RESULT.sentAgain}
            </button>
            <button type="button" data-action="share-copy" onClick={() => void copyLink()} className={`btn-outline whitespace-nowrap ${button.sm}`}>
              {RESULT.sentCopy}
            </button>
          </div>
          {copyNote && (
            <p role="status" className="text-[13px] leading-5 text-zinc-900">
              {copyNote}
            </p>
          )}
        </>
      )}
    </div>
  );

  // 두 번째 누름 [카카오톡 열기] — 휴대폰은 아래 막대가 보이면 막대의 카카오톡 자리에, 아니면 카드 아래에(같은 버튼이 동시에 두 군데 보이지 않게). PC 는 카드 아래
  const tapPlaces = tapButtonPlaces({ tap: !!tap, barShown: showBar });
  // 누른 결과 안내 줄은 카드 아래라, 휴대폰에서 막대로 눌렀으면 화면 밖이다 — 그때는 막대에 보인다(share-rules.ts)
  const barMessage = messageInBar({ phone: state.phone, barShown: showBar && ready, tapInBar: tapPlaces.bar, message });
  const tapButton = (className: string) => (
    <button type="button" data-action="share-tap" onClick={sendTap} className={`kakao-btn ${button.lg} ${className}`}>
      <KakaoIcon />
      {RESULT.shareTapButton}
    </button>
  );

  return (
    <>
      {/* 아래 여백 = 아래 막대보다 넉넉하게. 손가락 화면(휴대폰·태블릿)의 막대는 버튼이 두 줄로 쌓여(약 129px, 아이폰은 아래 안전 영역이 더해지고
          [카카오톡 열기] 안내가 붙으면 더 커진다) 128px 로는 마지막 내용이 가려졌다 — CheckScreen 과 같은 pb-48(192px). PC(마우스) 막대는 한 줄이라 낮다 */}
      <main className={`${page.wide} pb-48 pt-8 pointer-fine:pb-32 md:pt-12 md:pointer-fine:pb-28`}>
        <div className="flex items-center gap-3">
          {/* 끝났다는 표시 — 전부 변환됐으면 초록 체크, 일부면 회색 체크(의미 색은 초록·빨강 둘뿐) */}
          <span
            aria-hidden="true"
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${ok === state.items.length ? "bg-emerald-50 text-emerald-700" : "bg-zinc-100 text-zinc-700"}`}
          >
            <CheckIcon size={17} />
          </span>
          <h2 className="text-[22px] leading-9 font-semibold tracking-[-0.02em] text-zinc-900 md:text-[28px]">{RESULT.title(ok, state.items.length)}</h2>
        </div>
        {inApp && <p className={`mt-2 ${text.body}`}>{RESULT.inApp}</p>}

        {/* 파일 카드 — 이 화면의 주인공. PC 는 한 줄(왼쪽 파일 정보·오른쪽 받기), 휴대폰은 카드 안에 받기 버튼이 쌓인다 */}
        <section ref={cardRef} aria-label={file.name} className={`mt-6 p-5 md:flex md:items-center md:gap-6 md:p-6 ${surface.card}`}>
          <div className="flex min-w-0 items-center gap-4 md:flex-1">
            <DocGraphic />
            <div className="min-w-0">
              <FileName name={file.name} className="text-[17px] leading-6 font-semibold text-zinc-900" />
              <p className="mt-1 text-sm text-zinc-600 tabular-nums">{RESULT.cardInfo(ok, figures, used)}</p>
              {/* §8: 받은 파일 형식 안내 — 파일 정보 줄 아래 작은 회색 한 줄(PC·휴대폰 같은 문장) */}
              <p className="mt-1 text-[13px] leading-5 text-zinc-500">{RESULT.hwpxNote}</p>
              {storage && <p className="mt-1 text-[13px] leading-5 text-zinc-500">{storage}</p>}
              {/* 보관한 뒤에 정답을 고쳤다 — 파일함·카카오톡으로 가는 파일은 보관한 그때의 파일이다(휴대폰은 갈아 끼우지 못한 때만) */}
              {showStale && (
                <p role="status" className="mt-1 text-[13px] leading-5 text-zinc-700">
                  {receiveName(RESULT.boxStale)}
                </p>
              )}
            </div>
          </div>

          {file.status === "failed" ? (
            <div className="mt-4 md:mt-0 md:shrink-0">
              <p role="alert" className="mb-2 text-sm text-red-700">
                {RESULT.makeFailed}
              </p>
              <button type="button" onClick={onRemake} className={`btn-primary w-full md:w-auto ${button.lg}`}>
                {RESULT.remake}
              </button>
            </div>
          ) : (
            <>
              {/* 휴대폰·손가락 태블릿 */}
              <div className="mt-5 grid gap-2.5 pointer-fine:hidden">
                {canShare && kakaoButton("w-full")}
                {downloadButton(`${emphasisClass(phoneRoles.download)} w-full ${button.lg}`, RESULT.receiveMobile)}
                {linkPlaces.inline && linkCardBlock}
              </div>
              {/* PC */}
              <div className="mt-5 hidden pointer-fine:block md:mt-0 md:shrink-0 [&>button]:w-full md:[&>button]:w-auto">{pcDownloadButton}</div>
            </>
          )}
        </section>

        {/* 카드 바로 아래 — [＋ 새 시험지 변환하기]를 회색 글줄이 아니라 큰 버튼으로(12-26 F5). 받기 전엔 테두리, 받은 뒤엔 보라 주 버튼.
            휴대폰은 카드 아래 한 줄을 다 쓰고, PC 는 그 오른쪽에 조용한 글줄(카카오톡 보내기·내 파일함)이 이어진다 */}
        <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
          {nextControl(pcRoles.next, "w-full pointer-fine:w-auto")}
          {(canShare || box.status === "saved") && (
            <div className="hidden flex-wrap items-center gap-x-5 gap-y-2 whitespace-nowrap pointer-fine:flex">
              {canShare && (
                <button type="button" data-action="share" disabled={sharing || !ready} onClick={() => void share()} className={`inline-flex items-center gap-2 rounded-sm text-zinc-700 hover:text-zinc-900 disabled:opacity-60 ${focus}`}>
                  <KakaoMark />
                  {RESULT.kakao}
                </button>
              )}
              {canShare && box.status === "saved" && <span aria-hidden="true" className="h-3.5 w-px bg-zinc-200 max-md:hidden" />}
              {box.status === "saved" && (
                <a href="/files" className={`rounded-sm text-zinc-700 hover:text-zinc-900 ${focus}`}>
                  {RESULT.filesQuiet}
                </a>
              )}
            </div>
          )}
        </div>

        {/* 막대에 같은 안내가 보이는 동안 손가락 화면에서는 투명하게 — 자리와 읽어 주기는 그대로 */}
        <p role="status" className={message ? `mt-3 text-sm text-zinc-900${barMessage ? " opacity-0 pointer-fine:opacity-100" : ""}` : "sr-only"}>
          {receiveName(message)}
        </p>
        {(tapPlaces.inlinePhone || tapPlaces.inlinePc) && (
          // 두 번째 누름 — 기다리느라 첫 누름이 끝났다. 눌린 이 클릭 안에서 바로 카카오톡 공유 창을 연다.
          // 휴대폰에서 아래 막대가 보일 때는 이 자리가 화면 밖이라 막대 쪽에 둔다(휴대폰만 숨김, PC 는 그대로)
          <div className={tapPlaces.inlinePhone ? "" : "hidden pointer-fine:block"}>{tapButton("mt-3 w-full md:w-auto")}</div>
        )}

        {hasNotes && (
          <div className={`mt-4 ${surface.note}`}>
            <InfoIcon size={18} className="mt-0.5 shrink-0 text-zinc-500" />
            <div className="min-w-0 space-y-1">
              {notes.outage ? <p className="whitespace-pre-line">{NONE_OK.outage}</p> : notes.stop && <p>{RESULT.stopped[notes.stop]}</p>}
              {notes.unsettled ? <p>{RESULT.unsettled}</p> : !!notes.refunded && <p>{RESULT.refundTotal(notes.refunded)}</p>}
            </div>
          </div>
        )}

        {box.status === "ask" && (
          // 12-26(#7): 흰 카드라 눈에 안 띄어서 — 연한 보라 바탕(이 화면의 유일한 강조 면) + 📁(사용자 지정, 장식이라 스크린리더는 건너뜀)
          // + 채운 [보관하기]. 주 행동인 [한글 파일 받기]의 보라와 다투지 않게 채운 버튼은 짙은 회색으로 둔다. 문구는 그대로.
          <section aria-labelledby="wc-box-ask" className={`mt-4 flex gap-3 px-4 py-4 md:gap-4 md:px-5 ${surface.accent}`}>
            <span aria-hidden="true" className="mt-px text-[26px] leading-none select-none">
              📁
            </span>
            <div className="min-w-0 flex-1">
              <h3 id="wc-box-ask" className={text.cardTitle}>
                {FILE_BOX_ASK.title}
              </h3>
              {/* 12-26 F4: 두 번째 문장('내 파일함에서 언제든 끌 수 있어요.')을 새 줄로 — 글자는 FILE_BOX_ASK.body 그대로(앱과 같은 승인 문구), 화면에서만 문장마다 한 줄.
                  글자를 이어 붙이면 원문과 같게 문장 뒤 공백을 남긴다. 한국어가 단어 중간에서 끊기지 않게 break-keep(전역 keep-all 과 같지만 이 카드에 명시) */}
              <p className={`mt-1 break-keep ${text.body}`}>
                {sentenceLines(FILE_BOX_ASK.body).map((line, i, lines) => (
                  <span key={i} className="block">
                    {i < lines.length - 1 ? `${line} ` : line}
                  </span>
                ))}
              </p>
              <div className="mt-3 flex justify-end gap-2">
                <button type="button" onClick={() => onChooseBox(false)} className={`rounded-lg ${button.sm} text-zinc-600 hover:text-zinc-900 ${focus}`}>
                  {FILE_BOX_ASK.no}
                </button>
                <button type="button" onClick={() => onChooseBox(true)} className={`${button.sm} bg-zinc-900 font-semibold text-white hover:bg-zinc-700 ${focus}`}>
                  {FILE_BOX_ASK.yes}
                </button>
              </div>
            </div>
          </section>
        )}

        <PreviewTable
          views={views}
          items={state.items}
          noteFor={noteFor}
          answers={{
            list: state.answers,
            set: (idx, entry) => flow.setAnswer(idx, entry),
            setMany: (updates) => flow.setAnswers(updates),
            onTyping: setTyping,
          }}
        />

        {/* 결과 다음에 할 일 — 주 행동(받기·새 시험지 변환하기)은 위 카드 아래와 아래 막대에 있으니 여기는 조용한 줄.
            PC 는 카드 아래 줄에 내 파일함이 이미 있어 '문제 다시 고르기'만 */}
        {(onAgain || box.status === "saved") && (
          <div className={`mt-8 flex flex-wrap items-center gap-x-5 gap-y-3 pointer-fine:mt-6 ${onAgain ? "" : "pointer-fine:hidden"}`}>
            {onAgain && (
              <button type="button" onClick={onAgain} className={`rounded-sm ${button.link} ${focus}`}>
                {RESULT.again}
              </button>
            )}
            {box.status === "saved" && (
              <a href="/files" className={`rounded-sm pointer-fine:hidden ${button.link} ${focus}`}>
                {RESULT.filesQuiet}
              </a>
            )}
          </div>
        )}

        <div className="mt-8 border-t border-zinc-200 pt-6">
          <button type="button" data-action="app-promo" onClick={onOpenAppPromo} className={`rounded-sm ${button.link} ${focus}`}>
            {APP_PROMO.link}
          </button>
        </div>
        {/* 아래 막대에 '보낸 뒤 한 줄'이 붙으면 막대가 그만큼 높아진다 — 마지막 내용이 가려지지 않게 */}
        {linkPlaces.bar && <div aria-hidden="true" className="h-16 pointer-fine:hidden" />}
        {barMessage && <div aria-hidden="true" className="h-16 pointer-fine:hidden" />}
      </main>

      {/* 아래 받기 막대 — 파일 카드가 화면 밖일 때만. 움직임이 싫으면(reduce) 바로 나타났다 사라진다 */}
      {ready && (
        <div
          className={`${bar.root} transition-transform duration-200 ease-out motion-reduce:transition-none ${showBar ? "translate-y-0" : "translate-y-full"}`}
          inert={!showBar}
          aria-hidden={!showBar}
        >
          <div className={bar.inner}>
            <p className="hidden min-w-0 items-center gap-2.5 text-sm font-medium text-zinc-900 pointer-fine:flex">
              <FileIcon size={18} className="shrink-0 text-zinc-600" />
              <FileName name={file.name} className="min-w-0" />
              <span className="shrink-0 font-normal text-zinc-500 tabular-nums">· {ok}문제</span>
            </p>
            <div className="flex w-full flex-col gap-2 pointer-fine:hidden">
              {/* 막대에서 [카카오톡으로 보내기]를 눌러 두 번째 누름이 필요해지면 그 자리에서 바로 [카카오톡 열기]가 보이게 한다 — 안내는 버튼 위에 짧게 */}
              {tapPlaces.bar && <p className="text-[13px] leading-5 text-zinc-700">{RESULT.shareTapNotice}</p>}
              {barMessage && (
                // 읽어 주기는 위의 안내 줄이 한다
                <p aria-hidden="true" data-block="bar-message" className="text-[13px] leading-5 text-zinc-900">
                  {receiveName(message)}
                </p>
              )}
              {linkPlaces.bar && linkBarBlock}
              <div className="flex w-full gap-2.5">
                {canShare && (tapPlaces.bar ? tapButton("min-w-0 flex-1 px-3! whitespace-nowrap") : kakaoButton("min-w-0 flex-1 px-3! whitespace-nowrap"))}
                {downloadButton(`${emphasisClass(phoneRoles.download)} ${button.lg} min-w-0 flex-1 px-3! whitespace-nowrap`, RESULT.receiveMobile)}
              </div>
              {/* 12-26 F5: 막대에도 같은 규칙 — 받기 전 테두리, 받은 뒤 보라 주 버튼. [카카오톡 열기](tapPlaces.bar)는 윗줄 카카오톡 자리라 겹치지 않는다 */}
              {nextControl(phoneRoles.next, "w-full")}
            </div>
            <div className="hidden gap-3 md:ml-auto md:shrink-0 pointer-fine:flex">
              {pcDownloadButton}
              {nextControl(pcRoles.next, "")}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
