// 요금 표시 — 홈 요금 카드(card)와 충전 화면 줄(row)이 함께 쓴다. 숫자는 전부 lib/plans.ts 에서 온다.
// 기념가 플랜: 원래 가격(취소선) → 지금 가격, 그 곁에 빨간 할인 표시. 기념가를 끄면 지금 가격만 남는다.
//
// 취소선은 실제로 그 값에 팔아 온 가격에만 쓴다(표시광고법, lib/plans.ts 머리말). 'Starter 대비 N% 절약'은
// 플랜끼리의 단가 비교라 할인과 섞여 읽히지 않게 자리와 모양을 따로 둔다(절약 = 플랜 색의 연한 둥근 알약,
// 기념가 = 빨강으로 채운 네모, 할인액은 '원'으로만).
// 빨강은 이 화면들에서 할인에만 쓴다 — 플랜 색(보라·자주)으로 두면 '추천'·'Starter의 N배' 표시에 묻힌다(12-28 사용자 요청).
import { LAUNCH_PRICE, launchPriceNote, type LaunchPrice, type Plan } from "@/lib/plans";

const won = (amount: number) => `${amount.toLocaleString("ko-KR")}원`;

// 흰 글자와의 대비 4.8:1
const SALE_FILL = "inline-block whitespace-nowrap rounded-md bg-red-600 font-bold leading-snug text-white";

export default function PlanPrice({
  plan,
  variant,
  launch = LAUNCH_PRICE,
}: {
  plan: Plan;
  variant: "card" | "row";
  launch?: LaunchPrice;
}) {
  const { listPrice } = plan;

  if (variant === "row") {
    // 충전 화면의 오른쪽 좁은 칸(폰 390px) — 원래 가격은 지금 가격 왼쪽에 작게 붙이고, 넘치면 윗줄로 올라간다
    return (
      <>
        <span className="flex flex-wrap items-baseline justify-end gap-x-1.5">
          {listPrice !== null && (
            <>
              <span className="sr-only">원래 가격 </span>
              <s className="text-xs sm:text-sm text-zinc-500">{won(listPrice)}</s>
              <span className="sr-only">지금 가격 </span>
            </>
          )}
          <span className="text-xl sm:text-2xl font-bold tracking-tight text-zinc-900">{won(plan.price)}</span>
        </span>
        {listPrice !== null && (
          <span className="block mt-1">
            <span className={`${SALE_FILL} px-2 py-0.5 text-xs sm:text-[13px]`}>
              {launch.label} · {won(listPrice - plan.price)} 할인
            </span>
          </span>
        )}
        <span className={`block text-xs text-zinc-500 ${listPrice !== null ? "mt-1.5" : "mt-0.5"}`}>크레딧당 {plan.perUnit}원</span>
      </>
    );
  }

  // 홈 카드 — 늘 다섯 줄을 낸다. 카드 세 장이 줄을 함께 쓰므로(subgrid, HomeClient 의 md:row-span-10)
  // 할인 없는 카드의 빈 줄이 옆 카드 줄만큼 자리를 차지해 가격·버튼 높이가 맞는다. 줄 수를 바꾸면 그 숫자도 바꾼다.
  return (
    <>
      <div className="flex items-center gap-2 mb-1 min-h-[22px]">
        {plan.savePctVsStarter && (
          <span
            className="text-xs font-semibold px-2 py-0.5 rounded-full"
            style={{ color: plan.color, backgroundColor: plan.color + "1a" }}
          >
            Starter 대비 크레딧당 {plan.savePctVsStarter}% 절약
          </span>
        )}
      </div>
      <div className="self-end">
        {listPrice !== null && (
          // 768px 안팎(카드 세 장이 나란하면서 가장 좁은 폭)에선 한 줄에 들어가게 한 단계 작게
          <p className="mt-2 mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 md:max-lg:gap-x-1.5">
            <span className="sr-only">원래 가격 </span>
            <s className="text-lg text-zinc-500 md:max-lg:text-sm">{won(listPrice)}</s>
            <span className={`${SALE_FILL} px-2.5 py-1 text-base md:max-lg:px-1.5 md:max-lg:py-0.5 md:max-lg:text-xs`}>
              {won(listPrice - plan.price)} 할인
            </span>
          </p>
        )}
      </div>
      <div className="flex items-baseline gap-1.5 mb-1">
        {listPrice !== null && <span className="sr-only">지금 가격 </span>}
        <span className="text-4xl font-bold">{won(plan.price)}</span>
      </div>
      <div>{listPrice !== null && <p className="mb-1 text-sm font-bold text-red-600">{launch.label}</p>}</div>
      <div className="text-sm text-zinc-500 mb-7">크레딧당 {plan.perUnit}원</div>
    </>
  );
}

/** 요금 카드 아래 작은 한 줄 — 평소엔 '끝나기 2주 전에 알림', 끝 날짜를 알리면 날짜. 기념가를 끄면 아무것도 없다. */
export function LaunchPriceNote({ launch = LAUNCH_PRICE, className = "" }: { launch?: LaunchPrice; className?: string }) {
  const note = launchPriceNote(launch);
  return note === null ? null : <p className={`text-sm text-zinc-500 ${className}`}>{note}</p>;
}
