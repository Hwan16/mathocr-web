// /convert 머리줄 — PC 는 로고·파일 이름·진행 단계·크레딧 칸, 휴대폰은 뒤로·화면 이름(2/4)·크레딧(방향서 §5-2).
// 진행 단계 밖의 화면(무료를 다 씀 같은 막힌 상태 한 장 — stage "notice")에서는 단계·진행 띠를 숨긴다.

import Wordmark from "@/components/Wordmark";
import { HEADER, PREVIEW } from "@/lib/web-convert/copy";
import type { CreditExpiry } from "@/lib/web-convert/credit-expiry";
import { CheckIcon, ChevronLeftIcon, CloseIcon } from "./icons";
import { focus, header } from "./ui";

export type HeaderStage = keyof typeof HEADER.mobileTitle;

/** 지금 몇 번째 단계인지(0부터). -1 은 단계 밖 */
const STEP_OF: Record<HeaderStage, number> = { upload: 0, check: 1, converting: 2, done: 3, notice: -1 };

/** 유효기간 색 — 데스크톱 앱과 같게 평소 회색, 7일 이내·만료는 빨강 */
const EXPIRY_TONE: Record<CreditExpiry["tone"], string> = {
  normal: "text-zinc-500",
  soon: "font-semibold text-red-600",
  expired: "font-semibold text-red-600",
};

export default function ConvertHeader({
  stage,
  fileName,
  pageCount,
  credits,
  expiry,
  loggedIn,
  loginHref,
  onBack,
}: {
  stage: HeaderStage;
  fileName?: string;
  pageCount?: number;
  credits?: number;
  /** 크레딧 유효기간 — null 이면 그 줄을 그리지 않는다 */
  expiry: CreditExpiry | null;
  loggedIn: boolean | null;
  loginHref: string;
  onBack?: () => void;
}) {
  const current = STEP_OF[stage];
  const inFlow = current >= 0;
  const total = HEADER.steps.length;
  return (
    <header className="sticky top-0 z-30 h-12 border-b border-zinc-200 bg-white md:h-14">
      {/* 휴대폰·태블릿(lg 미만, 단계 글자가 없는 폭) — 머리줄 아래 가는 4칸 진행 표시(지금 단계까지 보라, 나머지 회색). 글자는 화면 이름이 말하므로 장식 */}
      {inFlow && (
        <div aria-hidden="true" className="absolute inset-x-0 bottom-0 flex gap-1 px-3 lg:hidden">
          {HEADER.steps.map((label, i) => (
            <span key={label} className={`h-[3px] flex-1 rounded-full ${i <= current ? "bg-[var(--accent)]" : "bg-zinc-200"}`} />
          ))}
        </div>
      )}
      {/* 휴대폰 */}
      <div className="flex h-full items-center px-2 md:hidden">
        <div className="flex w-24 items-center">
          {onBack ? (
            <button type="button" onClick={onBack} aria-label={HEADER.back} className={`flex h-10 w-10 items-center justify-center rounded-md text-zinc-700 ${focus}`}>
              <ChevronLeftIcon size={22} />
            </button>
          ) : (
            <a href="/" aria-label={HEADER.home} className={`flex h-10 w-10 items-center justify-center rounded-md ${focus}`}>
              <img src="/mathocr-icon.png" alt="" width={26} height={26} />
            </a>
          )}
        </div>
        <h1 className="flex flex-1 items-baseline justify-center gap-1.5 truncate text-center text-[15px] font-semibold">
          {HEADER.mobileTitle[stage]}
          {inFlow && (
            // 아주 좁은 폰(360 미만)에서는 유효기간과 닿지 않게 숫자를 화면에서만 뺀다(아래 진행 띠가 단계를 보여 준다)
            <span className="text-[13px] font-normal text-zinc-500 tabular-nums max-[359px]:sr-only">
              <span className="sr-only">{HEADER.stepsLabel} </span>
              {current + 1}/{total}
            </span>
          )}
        </h1>
        <div className="w-24 pr-2 text-right text-[13px] leading-tight text-zinc-500 tabular-nums">
          {loggedIn && typeof credits === "number" ? (
            <>
              {HEADER.credits} <b className="font-semibold text-zinc-900">{credits}</b>
              {expiry && (
                <span className={`-ml-3 block whitespace-nowrap text-[11px] ${EXPIRY_TONE[expiry.tone]}`}>
                  <span className="sr-only">{HEADER.expiry} </span>
                  {expiry.short}
                </span>
              )}
            </>
          ) : loggedIn === false ? (
            <a href={loginHref} className={`rounded-sm text-sm text-zinc-700 ${focus}`}>
              {HEADER.login}
            </a>
          ) : null}
        </div>
      </div>

      {/* PC — 왼쪽(로고·파일 이름) · 가운데(진행 단계) · 오른쪽을 1fr·auto·1fr 로 나눈다.
          가운데는 늘 한가운데이고, 왼쪽 칸이 모자라면 파일 이름만 말줄임으로 줄어든다 — 폭·단계 문구가 달라져도 겹치지 않는다. */}
      <div className="hidden h-full items-center gap-x-6 px-5 md:grid md:grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div className="flex min-w-0 items-center gap-4">
          <a href="/" className={`flex shrink-0 items-center gap-2 rounded-sm ${focus}`} aria-label={HEADER.home}>
            <img src="/mathocr-icon.png" alt="" width={28} height={28} />
            <Wordmark decorative className="h-[13px] w-auto text-zinc-900" />
          </a>
          {fileName && (
            <>
              <span className="h-4 w-px shrink-0 bg-zinc-200" aria-hidden="true" />
              <span className="min-w-0 max-w-[180px] truncate text-sm text-zinc-600 xl:max-w-[300px]">
                {fileName}
                {!!pageCount && <span className="text-zinc-500"> · {PREVIEW.page(pageCount)}</span>}
              </span>
            </>
          )}
        </div>
        {inFlow ? (
          <ol className="hidden items-center gap-2.5 text-sm lg:flex" aria-label={HEADER.stepsLabel}>
            {HEADER.steps.map((label, i) => (
              <li key={label} className="flex items-center gap-2.5" aria-current={i === current ? "step" : undefined}>
                {/* 지금 단계만 보라 동그라미 — 지난 단계는 검정 체크, 남은 단계는 테두리 번호(글자 대비는 모두 4.5:1 이상) */}
                <span className={`flex items-center gap-2 ${i === current ? "font-semibold text-zinc-900" : i < current ? "text-zinc-600" : "text-zinc-500"}`}>
                  <span className={`${header.marker} ${i === current ? header.markerNow : i < current ? header.markerDone : header.markerTodo}`}>
                    {i < current ? <CheckIcon size={12} /> : i + 1}
                  </span>
                  {label}
                </span>
                {i < total - 1 && <span aria-hidden="true" className={`h-px w-7 ${i < current ? "bg-zinc-900" : "bg-zinc-200"}`} />}
              </li>
            ))}
          </ol>
        ) : (
          <span className="hidden lg:block" />
        )}
        <div className="flex shrink-0 items-center gap-4 justify-self-end">
          {loggedIn && typeof credits === "number" ? (
            <>
              {/* 크레딧은 테두리 칸 — 눈이 머리줄에서 먼저 찾는 숫자라 칸으로 묶는다 */}
              <span className="inline-flex h-10 flex-col items-end justify-center rounded-md border border-zinc-200 px-2.5 text-[13px] leading-tight text-zinc-600 tabular-nums">
                <span>
                  {HEADER.credits} <b className="font-semibold text-zinc-900">{credits}</b>
                </span>
                {expiry && (
                  <span className={`whitespace-nowrap text-[11px] ${EXPIRY_TONE[expiry.tone]}`}>
                    <span className="sr-only">{HEADER.expiry} </span>
                    {expiry.full}
                  </span>
                )}
              </span>
              <a href="/files" className={`rounded-sm text-sm text-zinc-600 hover:text-zinc-900 ${focus}`}>
                {HEADER.files}
              </a>
            </>
          ) : loggedIn === false ? (
            <a href={loginHref} className={`rounded-sm text-sm text-zinc-600 hover:text-zinc-900 ${focus}`}>
              {HEADER.login}
            </a>
          ) : null}
          <a href="/" aria-label={HEADER.close} className={`rounded-sm text-zinc-500 hover:text-zinc-700 ${focus}`}>
            <CloseIcon size={20} />
          </a>
        </div>
      </div>
    </header>
  );
}
