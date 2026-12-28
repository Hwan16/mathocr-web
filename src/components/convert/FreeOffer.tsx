// 올리기 화면 맨 위 혜택 카드(방향서 §5-3) — 이 화면에서 눈이 먼저 가야 할 '한 곳'(보라 면은 여기 하나).
//   guest  로그인 전·막 가입한 사람: "가입하면 10문제 무료로 변환해요" + [이미 회원이에요]
//   free   로그인한 비결제 회원(크레딧 1~15): "무료 10문제 중 6문제 남았어요" + [크레딧 충전] + 무료 칸(10·15) + 사용 기한
//   paid   결제 회원(과 크레딧 16개 이상 비결제): 남은 크레딧(보라 면 대신 흰 카드 — 무료 소구가 아니라 잔액 표시) + [충전].
//          크레딧이 1~10개로 줄면 같은 카드 안 둘째 줄에 10칸(2026-12-28)
//   loading 서버 확인 전 — 같은 높이의 회색 면으로 자리만 잡아 아래 칸이 밀리지 않게
//   used   무료 크레딧을 다 썼거나(web_free_exhausted) 크레딧이 0이거나(no_credits) 유효기간이 끝난(expired) 회원: 올리기는 열어 둔 채 지금 상태를 그대로 말하고 [크레딧 충전]
//          (12-15 2차 — 예전에는 올리기 칸 전체를 '모두 썼어요' 한 장으로 갈아 끼웠고, 크레딧 0도 같은 말을 했다. G2 — 유효기간 끝도 같은 카드로 말한다)
// 문구는 copy.ts(UPLOAD.offer · 막힘 안내 BLOCKED · 10칸 읽어 주는 글 BAR, used 카드의 고르기는 offer-words.ts), 모양은 ui.ts, 칸은 Meter.

import { SIGNUP_FREE_CREDITS } from "@/lib/plans";
import { BAR, UPLOAD } from "@/lib/web-convert/copy";
import { paidCells } from "@/lib/web-convert/free-display";
import { kstMonthDay } from "@/lib/web-convert/kst-date";
import { meterModel } from "@/lib/web-convert/meter";
import { usedOfferWords, type UsedReason } from "@/lib/web-convert/offer-words";
import Meter from "./Meter";
import { button, focus, surface, text } from "./ui";

export type UploadOffer =
  | { kind: "loading" }
  | { kind: "none" }
  | { kind: "guest"; loginHref: string }
  | { kind: "free"; total: number; left: number; until: Date | null }
  /** 계정이 AI 인식·변환을 할 수 없는 상태 — reason 은 gate.ts blockFromMe 와 같은 말, credits 는 남은 크레딧 */
  | { kind: "used"; reason: UsedReason; credits: number }
  | { kind: "paid"; credits: number };

/** 제목 한 줄 — 앞뒤는 검정, 강조 부분(숫자)만 보라 진한 톤 */
function OfferTitle({ id, lead, strong, tail }: { id: string; lead: string; strong: string; tail: string }) {
  return (
    <h3 id={id} className={text.offer}>
      {lead}
      <span className={surface.accentText}>{strong}</span>
      {tail}
    </h3>
  );
}

export default function FreeOffer({ offer }: { offer: UploadOffer }) {
  const t = UPLOAD.offer;

  if (offer.kind === "none") return null;

  if (offer.kind === "loading") {
    return <div aria-hidden="true" className={`mt-7 min-h-[112px] md:mt-8 md:min-h-[104px] ${surface.skeleton}`} />;
  }

  if (offer.kind === "guest") {
    const title = t.guestTitle(SIGNUP_FREE_CREDITS);
    return (
      <section aria-labelledby="wc-offer" className={`mt-7 p-5 md:mt-8 md:p-6 ${surface.accent}`}>
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-8">
          <div className="min-w-0">
            <OfferTitle id="wc-offer" {...title} />
            <p className="mt-1.5 text-sm leading-relaxed text-zinc-700">{t.guestBody}</p>
          </div>
          <a href={offer.loginHref} className={`shrink-0 self-start rounded-sm md:self-center ${button.link} ${focus}`}>
            {t.guestLogin}
          </a>
        </div>
      </section>
    );
  }

  if (offer.kind === "free") {
    const title = t.freeTitle(offer.total, offer.left);
    const model = meterModel({ total: offer.total, left: offer.left });
    return (
      <section aria-labelledby="wc-offer" className={`mt-7 p-5 md:mt-8 md:p-6 ${surface.accent}`}>
        <div className="flex items-baseline justify-between gap-4">
          <OfferTitle id="wc-offer" {...title} />
          <a href="/charge" className={`shrink-0 rounded-sm ${button.link} ${focus}`}>
            {t.charge}
          </a>
        </div>
        <Meter model={model} label={t.freeMeter(offer.total, offer.left)} className="mt-4" />
        {offer.until && <p className="mt-3 text-sm text-zinc-700">{t.freeUntil(kstMonthDay(offer.until))}</p>}
      </section>
    );
  }

  if (offer.kind === "used") {
    // 한 줄 이유 + 풀이 — 고르는 규칙은 offer-words.ts(시험 있음)
    const { title, body } = usedOfferWords(offer.reason);
    return (
      <section aria-labelledby="wc-offer" className={`mt-7 p-5 md:mt-8 md:p-6 ${surface.accent}`}>
        <div className="flex items-baseline justify-between gap-4">
          <h3 id="wc-offer" className={text.offer}>
            {title}
          </h3>
          <a href="/charge" className={`shrink-0 rounded-sm ${button.link} ${focus}`}>
            {t.charge}
          </a>
        </div>
        <p className="mt-1.5 text-sm leading-relaxed text-zinc-700">{body}</p>
      </section>
    );
  }

  const cells = paidCells(offer.credits);
  return (
    <section aria-label={t.paidLabel} className={`mt-7 px-5 py-4 md:mt-8 md:px-6 md:py-5 ${surface.card}`}>
      <div className="flex items-center justify-between gap-4">
        <p className="flex items-baseline gap-2.5 text-sm text-zinc-600">
          {t.paidLabel}
          <b className="text-[22px] leading-7 font-semibold text-zinc-900 tabular-nums">{offer.credits}</b>
        </p>
        <p className="hidden text-sm text-zinc-500 md:block">{t.paidMid}</p>
        <a href="/charge" className={`shrink-0 rounded-sm ${button.link} ${focus}`}>
          {t.chargeShort}
        </a>
      </div>
      {cells !== null && (
        <Meter model={meterModel({ total: cells, left: offer.credits })} label={BAR.meterLeftPaid(cells, offer.credits)} className="mt-3" />
      )}
    </section>
  );
}
