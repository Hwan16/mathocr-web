// 막힌 상태 한 화면(방향서 §5-8) — 위쪽 표시 하나(무료를 다 쓴 경우 꽉 찬 무료 칸(한도 칸 수만큼), 그 밖엔 원형 아이콘), 제목, 이유, 행동, 맨 아래 한 줄.
// 카드 없이 흰 바탕 가운데 정렬 — '오류 페이지'가 아니라 서비스 안의 안내로 보이게 한다. 모양 값은 ui.ts.

import type { ReactNode } from "react";
import { WEB_FREE_PROBLEM_LIMIT } from "@/lib/web-convert/limits";
import { meterModel } from "@/lib/web-convert/meter";
import { BAR } from "@/lib/web-convert/copy";
import { AlertIcon, InfoIcon, LockIcon } from "./icons";
import Meter from "./Meter";
import { page, text } from "./ui";

const ICONS = { info: InfoIcon, alert: AlertIcon, lock: LockIcon } as const;

/** info(안내) · alert(문제가 생김) · lock(로그인) · used(무료를 다 씀 — 아이콘 대신 한도 칸 수만큼의 무료 칸) */
export type NoticeIcon = keyof typeof ICONS | "used";

export default function StateNotice({
  title,
  body,
  actions,
  extra,
  footnote,
  icon = "info",
}: {
  title: string;
  body: ReactNode;
  actions: ReactNode;
  /** 아래에 이어 붙는 카드(지난 변환 결과 등) */
  extra?: ReactNode;
  /** 맨 아래 가는 줄 아래 한 줄 */
  footnote?: ReactNode;
  icon?: NoticeIcon;
}) {
  return (
    <main className={`${page.notice} pb-16 pt-12 text-center md:pt-24`}>
      {icon === "used" ? (
        <Meter
          model={meterModel({ total: WEB_FREE_PROBLEM_LIMIT, left: 0 })}
          label={BAR.meterLeft(WEB_FREE_PROBLEM_LIMIT, 0)}
          className="mx-auto max-w-[300px]"
        />
      ) : (
        <NoticeIconCircle icon={icon} />
      )}
      <h2 className={`${icon === "used" ? "mt-7" : "mt-5"} text-[24px] leading-8 font-semibold tracking-[-0.02em] text-zinc-900 md:text-[30px] md:leading-10`}>{title}</h2>
      <p className={`mt-3 ${text.lead}`}>{typeof body === "string" ? sentences(body) : body}</p>
      <div className="mt-8 flex flex-col items-stretch gap-2.5 md:flex-row md:flex-wrap md:items-center md:justify-center [&>*]:w-full md:[&>*]:w-auto">{actions}</div>
      {footnote && <p className="mt-10 border-t border-zinc-200 pt-6 text-sm text-zinc-500">{footnote}</p>}
      {extra && <div className="text-left">{extra}</div>}
    </main>
  );
}

/** 문장마다 줄을 나눈다(시안 m1 — 한 문장이 중간에서 꺾이지 않게). 마침표 뒤 공백 기준. */
function sentences(body: string) {
  return body.split(/(?<=\.)\s+/).map((line, i) => (
    <span key={i} className="block">
      {line}
    </span>
  ));
}

function NoticeIconCircle({ icon }: { icon: keyof typeof ICONS }) {
  const Icon = ICONS[icon];
  return (
    <span aria-hidden="true" className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-zinc-100 text-zinc-600">
      <Icon size={22} />
    </span>
  );
}
