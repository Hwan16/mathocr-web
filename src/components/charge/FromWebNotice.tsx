"use client";

// 웹 변환에서 크레딧이 바닥나 요금제 페이지로 넘어온 사람에게 보이는 맨 위 한 줄 안내(2026-12-26 F6).
//   · from 은 허용 목록(`web_free`·`web`)일 때만 안내가 된다. 그 밖(없음·바깥 주소·이상한 글자)은 아무것도 그리지 않는다 —
//     from 의 값을 글자로 되돌려 쓰지 않는다(고정 문장 중 하나를 고르는 열쇠일 뿐이라 주소·글자가 화면에 새지 않는다). 규칙은 charge-route.ts fromWebKind.
//   · 문구는 copy.ts WEB_LINKS.chargeNotice(web_free·web 모두 2026-12-26 사용자 승인).
//   · 이 부품은 어디로도 자동으로 보내지 않는다(되돌아가기 주소를 받지 않는다). 이어서 변환하는 길은 충전 완료 화면의 [웹에서 이어서 변환하기]다.
// 붙은 자리: src/app/charge/page.tsx 제목·부제 바로 아래 — `<FromWebNotice from={searchParams.get("from")} />` (12-26 오퍼레이터가 충전 화면 디자인 개선 3eca0fb 위에 붙임, 자리 잠금 시험: charge-web.test.ts)

import { useEffect } from "react";
import { trackEvent } from "@/lib/analytics";
import { fromWebKind } from "@/lib/web-convert/charge-route";
import { WEB_LINKS } from "@/lib/web-convert/copy";

export default function FromWebNotice({ from }: { from: string | null | undefined }) {
  const kind = fromWebKind(from);
  useEffect(() => {
    // 자동 이동으로 요금제 화면에 도착했다 — 어느 자리에서 왔는지(허용된 두 값뿐)
    if (kind) trackEvent("web_charge_arrive", { from: kind === "free" ? "web_free" : "web" });
  }, [kind]);
  if (!kind) return null;
  return (
    <p className="mb-6 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-3 text-sm leading-relaxed text-[var(--accent-hover)]">
      {kind === "free" ? WEB_LINKS.chargeNotice.web_free : WEB_LINKS.chargeNotice.web}
    </p>
  );
}
