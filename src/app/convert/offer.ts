// 올리기 화면 맨 위 안내 카드를 누구에게 어떤 모양으로 보일지 — 서버가 확인한 계정 상태(MeState)에서만 정한다.
// 화면(FreeOffer.tsx)은 이 결과를 그리기만 한다. 시험: offer.test.ts.

import { webFreeLeft } from "../../lib/web-convert/selection.ts";
import type { UploadOffer } from "../../components/convert/FreeOffer.tsx";
import type { MeState } from "./api.ts";

/** 서버가 준 사용 기한 — 읽을 수 없으면 null(그 줄만 뺀다) */
function parseUntil(iso: string | null): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * me: null = 서버 확인 전(자리만 잡는다), logged_out = 가입 유도, ok = 무료 남은 양 또는 결제 회원 크레딧.
 * 서버 오류에는 카드를 띄우지 않는다(AI 인식·변환을 누를 때 막힌 안내가 이유를 말한다).
 * 결제 안 한 회원도 크레딧 16개 이상이면(web_free_remaining null) 결제 회원과 같은 크레딧 카드다(2026-12-28).
 * 유효기간이 끝난(expired)·무료 크레딧을 다 썼거나(web_free_exhausted) 크레딧이 0인(no_credits) 회원도 올리기 화면은 열려 있다 —
 * 이 카드가 '지금 상태'를 정확히 말하고 [크레딧 충전]을 준다(WEB_CONVERT_FLOW_SPEC §1-A-7, 유효기간 끝은 12-15 G2).
 * 순서는 gate.ts blockFromMe 와 같다: 웹 변환 꺼짐 → 유효기간 → 무료 소진 → 크레딧 0. 꺼진 서비스에 '충전하면 다시 쓸 수 있어요'를 말하면 거짓이라
 * 꺼짐이면 어떤 상태든 카드를 띄우지 않는다.
 */
export function offerOf(me: MeState | null, loginHref: string): UploadOffer {
  if (!me) return { kind: "loading" };
  if (me.status === "logged_out") {
    // 가입 무료 문제 수·유효 일수는 plans.ts 상수라(Node 시험에서 못 불러온다) 화면(FreeOffer)이 직접 읽는다
    return { kind: "guest", loginHref };
  }
  if (me.status !== "ok") return { kind: "none" };
  // 서비스가 꺼졌으면 어떤 상태든 카드가 없다 — blockFromMe 처럼 꺼짐이 맨 앞이다(안 그러면 부팅 중 1프레임 '충전하면 다시 쓸 수 있어요' 카드가 비친다, 12-26)
  if (!me.me.enabled) return { kind: "none" };
  if (me.me.expired) return { kind: "used", reason: "expired", credits: Math.max(0, me.me.credits) };
  const left = webFreeLeft(me.me);
  if (left === null) return { kind: "paid", credits: me.me.credits };
  if (left <= 0) {
    // 남은 무료가 0이면 '다 썼어요'(지금 서버는 남은 무료 = 크레딧이라 크레딧 0인 비결제 회원이 여기), 낡은 값으로 무료만 남아 보이면 '크레딧이 부족해요'
    const exhausted = (me.me.web_free_remaining ?? 0) <= 0;
    return { kind: "used", reason: exhausted ? "web_free_exhausted" : "no_credits", credits: Math.max(0, me.me.credits) };
  }
  return { kind: "free", total: me.me.web_free_limit, left, until: parseUntil(me.me.expires_at) };
}
