"use client";

// 문제 확인 아래 행동 막대(방향서 §5-7) — 몇 개 골랐는지·무료/크레딧이 얼마 남는지·왜 못 누르는지를 한눈에.
//   안 골랐다  문제를 골라 주세요 · 남은 무료 칸 · (꺼진) [변환하기]
//   한도 안    이번 변환 9문제 (무료) · 이번 변환 칸 + 남는 칸 · [9문제 변환하기 →]
//   한도 초과  7문제를 골랐어요 · 무료는 6문제 남음 · 넘은 칸 + 빨강 이유 · [모두 빼고 다시 고르기] [꺼진 변환하기]
//   결제 회원  이번 변환 9크레딧 · 변환하면 크레딧 179 남아요 · 그림은 크레딧이 들지 않아요 (칸 없음)
//   계정 막힘  9문제를 골랐어요 · 크레딧 유효기간이 끝났어요(웹 무료 소진·크레딧 0 도 같은 모양, 이유만 다름) [크레딧 충전] · 꺼진 [변환하기] (12-15 G1)
//              무료 칸·남는 수·'빼면'은 말하지 않는다 — 문구는 bar-words.ts(시험 bar-blocked.test.ts)
// 숫자·상태는 lib/web-convert/bar-model.ts(시험 있음), 문구는 copy.ts BAR, 모양은 ui.ts.
// 버튼은 한도를 넘어도 자리를 지킨다 — 꺼져 있고, 이유는 글(#wc-bar-why)이 말하며 aria-describedby 로 이어진다.
// 자동으로 골랐다는 안내(autoNotice)와 그리기 안내는 이 막대가 아니라 문제 확인 본문·도구줄에 둔다(방향서 §5-5).

import type { ReactNode } from "react";
import { barModel, type BarBlock, type BarModel } from "@/lib/web-convert/bar-model";
import { blockedBarWords } from "@/lib/web-convert/bar-words";
import { BAR, CHECK, WEB_FREE_PROBLEMS } from "@/lib/web-convert/copy";
import { WEB_MAX_PROBLEMS } from "@/lib/web-convert/limits";
import type { LimitInput } from "@/lib/web-convert/selection";
import ActionBar from "./ActionBar";
import Meter from "./Meter";
import { AlertIcon, ArrowRightIcon, Spinner } from "./icons";
import { button, focus } from "./ui";

const WHY_ID = "wc-bar-why";

function strongLine(m: BarModel): ReactNode {
  // 막힌 계정: 고른 수만 사실대로 말한다 — 이유는 아래 줄(weakLine)이 말하고 aria-describedby 가 그쪽을 가리킨다
  if (m.block) return blockedBarWords(m.block, m.picked).strong;
  if (m.kind === "empty") return <span id={WHY_ID}>{BAR.pickFirst}</span>;
  if (m.kind === "ok") {
    return (
      <>
        {m.paid ? BAR.cost(m.picked) : BAR.costFree(m.picked)}
        {!m.paid && <span className="ml-1 font-normal text-zinc-500">{BAR.freeTag}</span>}
      </>
    );
  }
  const tail = m.reason === "per_run" ? BAR.tailPerRun(m.max) : m.paid ? BAR.tailCredits(m.credits) : BAR.tailFree(m.left ?? 0);
  return (
    <>
      {BAR.picked(m.picked)} <span className="font-normal text-zinc-500">{tail}</span>
    </>
  );
}

function meterLabel(m: BarModel): string {
  const left = m.left ?? 0;
  if (m.kind === "over") return BAR.meterOver(left, m.overBy);
  if (m.kind === "ok") return BAR.meterPick(m.picked, m.after ?? 0);
  return BAR.meterLeft(m.meter ? m.meter.cells.length : 0, left);
}

/**
 * 막힌 계정(웹 무료 소진·크레딧 0·유효기간 끝)의 둘째 줄 — 맨 위 카드·막힘 안내와 같은 이유 한 줄 + [크레딧 충전].
 * 무료 칸·'무료 N문제 남음'·'변환하면 … 남아요'·'N문제를 빼면'은 이 계정에선 거짓이라 말하지 않는다. 세 상태가 같은 모양이다.
 */
function blockedLine(block: NonNullable<BarModel["block"]>): ReactNode {
  const words = blockedBarWords(block, 0);
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span id={WHY_ID} role="status" className="flex items-start gap-1.5 font-medium text-red-700">
        <AlertIcon size={15} className="mt-0.5 shrink-0" />
        <span>{words.reason}</span>
      </span>
      <a href="/charge" className={`shrink-0 whitespace-nowrap rounded-sm ${button.link} ${focus}`}>
        {words.charge}
      </a>
    </span>
  );
}

function weakLine(m: BarModel): ReactNode {
  if (m.block) return blockedLine(m.block);
  const meter =m.meter ? <Meter model={m.meter} label={meterLabel(m)} className="w-[150px] shrink-0 md:w-[210px]" /> : null;

  let message: ReactNode;
  if (m.kind === "over") {
    const why = BAR.overBy(m.overBy);
    message = (
      <span id={WHY_ID} role="status" className="flex items-start gap-1.5 font-medium text-red-700">
        <AlertIcon size={15} className="mt-0.5 shrink-0" />
        <span>
          <strong className="font-semibold">{why.strong}</strong>
          {why.tail}
        </span>
      </span>
    );
  } else if (m.kind === "ok") {
    const after = m.paid ? BAR.afterPaid(m.after ?? 0) : BAR.afterFree(m.after ?? 0);
    message = (
      <span>
        {after.lead}
        <strong className="font-semibold text-zinc-900">{after.strong}</strong>
        {after.tail}
        {m.paid && <> {BAR.figureFreeTail}</>}
      </span>
    );
  } else {
    message = <span>{m.paid ? BAR.leftPaid(m.credits) : BAR.leftFree(m.left ?? 0)}</span>;
  }

  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {meter}
      {message}
      {/* 무료·크레딧이 모자라 넘었을 때만 — 전부 넣고 싶은 사람의 길. 결제 로직 없이 기존 충전 페이지로 */}
      {m.canCharge && (
        <a href="/charge" className={`shrink-0 whitespace-nowrap rounded-sm ${button.link} ${focus}`}>
          {BAR.charge}
        </a>
      )}
    </span>
  );
}

/**
 * 로그아웃(또는 서버 확인 전)일 때의 한도 — 무료·크레딧은 가입한 뒤에야 정해지니 '한 번에 최대'만 본다.
 * 결제 회원 모양(paid)을 빌려 무료 칸·충전 링크가 나오지 않게 한다. 가입 뒤에는 서버가 준 진짜 한도로 막대가 다시 그려진다.
 */
const GUEST_LIMIT: LimitInput = { credits: WEB_MAX_PROBLEMS, paid: true, web_free_remaining: null, max_problems: WEB_MAX_PROBLEMS };

export default function CheckBar({
  limit,
  block = null,
  picked,
  busy,
  checking,
  onConvert,
  onClearSelection,
}: {
  /** 서버가 알려 준 한도. null 이면 로그인 전 — 막대는 가입을 권한다(12-15) */
  limit: LimitInput | null;
  /** 계정이 막혀 있으면 그 이유(gate.ts barBlockFromMe) — 한도 말 대신 이유와 [크레딧 충전]을 보인다. 로그인 전에는 늘 null */
  block?: BarBlock | null;
  /** 지금 넣은 문제 수 */
  picked: number;
  busy: boolean;
  /** [변환하기]를 누른 뒤 서버가 로그인·크레딧을 확인하는 중 — 버튼이 눌린 채 '확인하는 중'을 보인다(몇 초 걸릴 수 있다) */
  checking: boolean;
  onConvert: () => void;
  onClearSelection: () => void;
}) {
  const guest = limit === null;
  const m = barModel(limit ?? GUEST_LIMIT, picked, guest ? null : block);
  const blocked = !m.canConvert;

  // 로그인 전: 고른 수 + '가입하면 10문제까지 무료로 변환돼요'. 한 번에 최대를 넘으면 로그인 후와 같이 이유를 말하고 막는다
  const title: ReactNode = guest && m.kind === "ok" ? BAR.picked(m.picked) : strongLine(m);
  const meta: ReactNode = guest && m.kind !== "over" ? <span>{BAR.guestFree(WEB_FREE_PROBLEMS)}</span> : weakLine(m);
  const label = guest ? BAR.guestConvert : m.picked === 0 ? BAR.convertEmpty : BAR.convert(m.picked);

  return (
    <ActionBar title={title} meta={meta} wide>
      <div className="flex w-full items-center justify-between gap-4 md:w-auto md:justify-end md:gap-6">
        {m.kind === "over" && (
          <button type="button" onClick={onClearSelection} className={`shrink-0 whitespace-nowrap rounded-sm ${button.link} ${focus}`}>
            {CHECK.clearAll}
          </button>
        )}
        <button
          type="button"
          disabled={blocked || busy}
          aria-busy={checking || undefined}
          aria-describedby={blocked ? WHY_ID : undefined}
          onClick={onConvert}
          className={`btn-primary whitespace-nowrap ${button.lg} ${button.disabledPrimary} ${m.kind === "over" ? "flex-1 md:flex-none" : "w-full md:w-auto"}`}
        >
          {checking ? (
            <>
              <Spinner />
              {BAR.checking}
            </>
          ) : (
            <>
              {label}
              <ArrowRightIcon size={18} />
            </>
          )}
        </button>
      </div>
    </ActionBar>
  );
}
