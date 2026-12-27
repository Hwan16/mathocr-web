"use client";

import { Suspense, useEffect, useState, type CSSProperties } from "react";
import { useSearchParams } from "next/navigation";
import Script from "next/script";
import { loadTossPayments } from "@tosspayments/tosspayments-sdk";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { PLANS, creditsAsProblems } from "@/lib/plans";
import { buildOrderId, getPlan, type Plan } from "@/lib/payments";
// '오늘 충전하면' 계산 — DB grant_plan_credits와 같은 규칙(시험: src/lib/charge-preview.test.ts)
import { parseTime, previewCharge } from "@/lib/charge-preview";
import { trackEvent } from "@/lib/analytics";
import Wordmark from "@/components/Wordmark";
import { ChargeSkeleton } from "@/components/Skeleton";
import FromWebNotice from "@/components/charge/FromWebNotice";
import PlanPrice, { LaunchPriceNote } from "@/components/price/PlanPrice";

// PG 선택 — 기본은 나이스페이(포스타트). 토스 심사 통과 후 되돌리려면
// NEXT_PUBLIC_PG_PROVIDER=toss 로 전환한다(토스 경로 보존).
const TOSS_CLIENT_KEY = process.env.NEXT_PUBLIC_TOSS_CLIENT_KEY;
const NICE_CLIENT_KEY = process.env.NEXT_PUBLIC_NICEPAY_CLIENT_KEY;
const PG: "nice" | "toss" =
  process.env.NEXT_PUBLIC_PG_PROVIDER === "toss" || !NICE_CLIENT_KEY
    ? "toss"
    : "nice";
const CLIENT_KEY = PG === "nice" ? NICE_CLIENT_KEY : TOSS_CLIENT_KEY;
const PAYMENTS_ENABLED =
  process.env.NEXT_PUBLIC_PAYMENTS_ENABLED === "true" && !!CLIENT_KEY;

function formatDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}. ${String(d.getMonth() + 1).padStart(2, "0")}. ${String(d.getDate()).padStart(2, "0")}`;
}

// 모든 상품 공통 혜택 — 홈 요금제 카드의 같은 줄과 뜻을 맞춘다(그림 무료·실패 미차감·만료 전 재충전 연장).
const COMMON_BENEFITS = [
  "문제 속 그림은 무료",
  "실패한 문제는 차감 안 됨",
  // '크레딧이 연장'이 아니라 '기간이 연장'임이 보이게(강사 시선 점검 12-26)
  "유효기간 안에 충전하면 남은 크레딧 기간도 연장",
] as const;

// btn-primary가 var(--accent)를 쓰므로 변수만 플랜 색으로 덮어 hover·포커스 동작을 유지한다(홈 요금제 카드와 같은 방식).
function planAccent(plan: Plan): CSSProperties {
  return { "--accent": plan.color, "--accent-hover": plan.colorHover } as CSSProperties;
}

function ChargeInner() {
  const searchParams = useSearchParams();
  const preselect = searchParams.get("plan");

  const [loadingUser, setLoadingUser] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [credits, setCredits] = useState<number | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  // 결제 비공개(PAYMENTS_ENABLED=false) 기간에도 관리자에게는 결제 UI를 노출한다
  // — 실도메인 결제 테스트·카드사 심사용 결제경로 캡처 목적.
  const [role, setRole] = useState<string | null>(null);
  // 홈 추천 카드는 Pro지만 기본 선택은 부담이 적은 Basic 유지 (2026-07-21 사용자 결정)
  const [selectedId, setSelectedId] = useState<string>(
    getPlan(preselect ?? "") ? (preselect as string) : "basic"
  );
  const [paying, setPaying] = useState(false);
  // 상품 내용(유효기간 포함)·환불 규정 확인 체크 — 미체크 시 결제 불가.
  // 분쟁 시 "고지받지 못했다" 주장을 차단하는 핵심 증거라 플랜을 바꾸면 다시 받는다.
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 결제 kill switch (LA-06) — 서버가 승인을 거부하는 상태면 결제창을 열기 전에
  // 안내한다. 조회 실패 시 false 유지(진짜 차단은 서버 승인 라우트가 한다).
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    fetch("/api/payments/status")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setPaused(data?.paused === true))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const supabase = createClient();
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      setUser(user);
      if (user) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("credits, expires_at, role")
          .eq("id", user.id)
          .single();
        if (profile) {
          setCredits(profile.credits);
          setExpiresAt(profile.expires_at);
          setRole(profile.role);
        }
      }
      setLoadingUser(false);
    })();
  }, []);

  const selectedPlan = getPlan(selectedId);
  // 공개 전이라도 관리자는 결제 UI 접근 가능 (실도메인 테스트·심사 캡처용)
  const payAllowed = (PAYMENTS_ENABLED || role === "admin") && !!CLIENT_KEY;
  // 미리 보기 기준 시각 — 화면을 연 시점에 한 번 정한다(다시 그릴 때마다 날짜가 흔들리지 않게).
  const [nowMs] = useState(() => Date.now());
  const expMs = parseTime(expiresAt);
  const expiredNow = expMs !== null && expMs < nowMs;
  const preview =
    selectedPlan && credits !== null
      ? previewCharge(credits, expiresAt, selectedPlan, nowMs)
      : null;
  // 화면엔 날짜만 보이므로 '그대로'도 날짜로 판단한다 — 같은 날 다시 충전하면 몇 시간 차이로
  // 'A → A까지'처럼 보이지 않게(검수 Minor #1, 12-26)
  const oldExpDay =
    preview && expMs !== null && !preview.expired ? formatDay(expMs) : null;
  const newExpDay = preview ? formatDay(preview.newExpMs) : null;
  const sameExpDay = oldExpDay !== null && oldExpDay === newExpDay;

  const onPay = async () => {
    const plan = getPlan(selectedId);
    if (!plan || !user || !CLIENT_KEY || !confirmed || paused) return;
    setError(null);
    setPaying(true);
    trackEvent("cta_click", { label: "charge_pay", location: `charge_${plan.id}` });

    if (PG === "nice") {
      // 나이스 결제창 — 인증 완료 시 returnUrl(서버)이 승인·지급까지 처리한다.
      const AUTHNICE = (
        window as unknown as {
          AUTHNICE?: { requestPay: (options: Record<string, unknown>) => void };
        }
      ).AUTHNICE;
      if (!AUTHNICE) {
        setError("결제 모듈을 불러오지 못했습니다. 새로고침 후 다시 시도해주세요.");
        setPaying(false);
        return;
      }
      // 충전업종 입점기준(나이스 2026-10-16 안내): 신용카드 일시불만 — 간편결제·할부 불가.
      // cardQuota "00" = 일시불만. 할부는 5만 원 이상에서만 열리므로 그 금액에만 붙인다
      // (나이스 문서상 cardQuota 최소금액 50,000원).
      AUTHNICE.requestPay({
        clientId: CLIENT_KEY,
        method: "card",
        ...(plan.price >= 50000 ? { cardQuota: "00" } : {}),
        orderId: buildOrderId(plan.id, user.id),
        amount: plan.price,
        goodsName: `AI MathOCR ${plan.name} ${plan.credits}크레딧`,
        returnUrl: `${window.location.origin}/api/payments/nice/return`,
        buyerEmail: user.email ?? undefined,
        fnError: (result: { errorMsg?: string }) => {
          setError(result?.errorMsg ?? "결제창을 여는 중 문제가 발생했습니다.");
          setPaying(false);
        },
      });
      // 결제창(레이어)이 열린 뒤 버튼을 다시 활성화 — 사용자가 창을 닫아도 재시도할
      // 수 있게 한다. 승인·지급은 서버에서 멱등 처리라 중복 결제 위험은 없다.
      window.setTimeout(() => setPaying(false), 3000);
      return;
    }

    try {
      const tossPayments = await loadTossPayments(CLIENT_KEY);
      const payment = tossPayments.payment({ customerKey: user.id });
      await payment.requestPayment({
        method: "CARD",
        amount: { currency: "KRW", value: plan.price },
        orderId: buildOrderId(plan.id, user.id),
        orderName: `AI MathOCR ${plan.name} ${plan.credits}크레딧`,
        successUrl: `${window.location.origin}/charge/success`,
        failUrl: `${window.location.origin}/charge/fail`,
        customerEmail: user.email ?? undefined,
      });
    } catch (e) {
      // 사용자가 결제창을 닫은 경우는 조용히 복귀, 그 외에는 메시지 표시
      const err = e as { code?: string; message?: string };
      if (err?.code !== "PAY_PROCESS_CANCELED") {
        setError(err?.message ?? "결제창을 여는 중 문제가 발생했습니다.");
      }
      setPaying(false);
    }
  };

  return (
    <main className="min-h-screen bg-zinc-50">
      {PG === "nice" && (
        <Script src="https://pay.nicepay.co.kr/v1/js/" strategy="afterInteractive" />
      )}
      <div className="max-w-3xl mx-auto px-6 py-12">
        <a href="/" className="inline-flex items-center gap-2 mb-10">
          <img src="/mathocr-icon.png" alt="" width={22} height={22} />
          <Wordmark className="h-[12px] w-auto text-zinc-900" />
        </a>

        <h1 className="text-2xl lg:text-3xl font-bold tracking-tight mb-2">
          크레딧 충전
        </h1>
        {/* 결제 직전엔 '정기결제 아님'이 가장 큰 안심 — 홈 요금 섹션 첫 문장과 같은 말.
            '남은 크레딧도 함께 연장'은 아래 공통 혜택 줄과 '오늘 충전하면'이 내 숫자로 보여 준다 */}
        <p className="text-zinc-600 mb-8">월 구독 없이 필요한 만큼만 충전하세요.</p>
        {/* 웹 변환에서 크레딧이 바닥나 넘어온 사람에게만 한 줄(from 허용 목록 밖이면 아무것도 안 그림 — FromWebNotice) */}
        <FromWebNotice from={searchParams.get("from")} />

        {loadingUser ? (
          <ChargeSkeleton />
        ) : paused ? (
          <div className="card rounded-xl p-8 bg-white text-center">
            <p className="text-zinc-700 font-medium mb-1">
              결제가 일시 중단되었습니다.
            </p>
            <p className="text-sm text-zinc-500">
              시스템 점검 중입니다. 잠시 후 다시 시도해주세요.
            </p>
          </div>
        ) : !user && PAYMENTS_ENABLED ? (
          <div className="card rounded-xl p-8 bg-white text-center">
            <p className="text-zinc-700 font-medium mb-4">
              크레딧 충전에는 로그인이 필요합니다.
            </p>
            <a
              href="/auth/login?redirect=%2Fcharge"
              className="btn-primary inline-block px-6 py-3 rounded-lg text-sm"
            >
              로그인하고 계속하기
            </a>
          </div>
        ) : !user || !payAllowed ? (
          <div className="card rounded-xl p-8 bg-white text-center">
            <p className="text-zinc-700 font-medium mb-1">
              결제 기능을 준비하고 있어요.
            </p>
            <p className="text-sm text-zinc-500">
              오픈 소식은 홈페이지와 이메일로 안내드릴게요.
            </p>
          </div>
        ) : (
          <>
            {!PAYMENTS_ENABLED && (
              <div className="mb-6 rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
                관리자 미리보기 — 일반 사용자에게는 아직 결제가 공개되지
                않았습니다.
              </div>
            )}
            {/* 지금 보유 현황 — 한 줄로 조용하게. 아래 '오늘 충전하면'이 바뀐 뒤 모습을 보여 준다.
                프로필을 못 불러왔으면(credits null) 줄 자체를 숨긴다 — '유효기간 무제한'으로 잘못 보이지 않게 */}
            {credits !== null && (
            <p className="mb-4 text-sm text-zinc-500">
              지금 보유{" "}
              <strong className="font-semibold text-zinc-900">
                {credits.toLocaleString()} 크레딧
              </strong>
              <span aria-hidden="true" className="mx-2 text-zinc-300">
                ·
              </span>
              {expMs === null ? (
                <>유효기간 무제한</>
              ) : expiredNow ? (
                <>{formatDay(expMs)} 만료됨</>
              ) : (
                <>
                  유효기간{" "}
                  <strong className="font-semibold text-zinc-900">
                    {formatDay(expMs)}
                  </strong>
                  까지
                </>
              )}
            </p>
            )}

            {/* 상품 고르기 — 홈 요금제 카드가 강조하는 것(추천·유효기간 N배·절약률·환산 눈금)을 그대로 싣는다.
                진짜 라디오 단추라 화살표 키로 고를 수 있다. 플랜을 바꾸면 결제 전 확인을 다시 받는다. */}
            <fieldset className="mb-4">
              <legend className="sr-only">충전할 상품 고르기</legend>
              <div className="space-y-3">
                {PLANS.map((plan) => {
                  const selected = plan.id === selectedId;
                  // 'Starter의 N배'는 실재하는 우리 플랜끼리의 비교(LA-01). 2배 미만이면 붙이지 않는다(홈과 같은 기준)
                  const validityMultiple = Math.floor(
                    plan.validityDays / PLANS[0].validityDays
                  );
                  return (
                    <label
                      key={plan.id}
                      className={`relative grid grid-cols-[20px_1fr_auto] gap-x-3 sm:gap-x-4 gap-y-2 rounded-xl border bg-white p-4 sm:p-5 cursor-pointer transition-[border-color,box-shadow] duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 ${
                        selected ? "" : "border-zinc-200 hover:border-zinc-300"
                      }`}
                      style={{
                        outlineColor: plan.color,
                        ...(selected
                          ? {
                              borderColor: plan.color,
                              boxShadow: `0 0 0 1px ${plan.color}`,
                            }
                          : {}),
                      }}
                    >
                      <input
                        type="radio"
                        name="plan"
                        value={plan.id}
                        checked={selected}
                        onChange={() => {
                          setSelectedId(plan.id);
                          setConfirmed(false); // 플랜이 바뀌면 확인을 다시 받는다
                        }}
                        className="sr-only"
                      />
                      {/* 라디오 동그라미(보이는 쪽) */}
                      <span
                        aria-hidden="true"
                        className="col-start-1 row-start-1 self-start mt-1 sm:mt-1.5 flex h-5 w-5 items-center justify-center rounded-full border-2 bg-white transition-colors"
                        style={{ borderColor: selected ? plan.color : "#d4d4d8" }}
                      >
                        {selected && (
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: plan.color }}
                          />
                        )}
                      </span>

                      {/* 이름 줄 높이를 가격 첫 줄(text-xl 28px / sm:text-2xl 32px)에 맞춰 동그라미·이름표·가격이 한 줄로 보이게 */}
                      <span className="col-start-2 row-start-1 self-start min-h-7 sm:min-h-8 flex flex-wrap items-center gap-2">
                        {/* 이름표 글자는 한 단계 진한 색 — 연한 바탕 위 대비 4.5:1 이상(Pro 기본색은 4.05:1) */}
                        <span
                          className="inline-block text-sm font-bold px-2.5 py-0.5 rounded-full"
                          style={{ color: plan.colorHover, backgroundColor: plan.color + "1a" }}
                        >
                          {plan.name}
                        </span>
                        {plan.featured && (
                          // 홈과 같은 '추천'(판매량 근거가 필요한 '가장 인기'는 쓰지 않는다)
                          <span
                            className="text-[11px] font-semibold px-2 py-0.5 rounded-full text-white"
                            style={{ backgroundColor: plan.color }}
                          >
                            추천
                          </span>
                        )}
                      </span>

                      {/* 가격 — 폰에서는 이름 줄 오른쪽, 넓은 화면에서는 두 줄에 걸쳐 오른쪽 */}
                      {/* col-span·row-span은 시작 칸까지 덮어써서(grid-column 단축 속성) 시작·끝 칸으로 지정한다 */}
                      <span className="col-start-3 row-start-1 row-end-2 sm:row-end-3 self-start text-right">
                        <PlanPrice plan={plan} variant="row" />
                      </span>

                      <span className="col-start-2 col-end-4 sm:col-end-3 row-start-2 block space-y-2">
                        {/* 환산 눈금 — 홈 요금제 카드와 같은 표기 (2026-07-23 DM 문의) */}
                        <span className="block text-sm text-zinc-600">
                          {plan.credits} 크레딧
                          <span aria-hidden="true" className="mx-1.5 text-zinc-300">
                            ·
                          </span>
                          <span className="font-semibold" style={{ color: plan.color }}>
                            ≈ {creditsAsProblems(plan.credits)}
                          </span>
                        </span>
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                          <span className="text-sm font-semibold text-zinc-900">
                            유효기간 {plan.validityDays}일
                          </span>
                          {validityMultiple >= 2 && (
                            <span
                              className="text-[11px] font-bold px-2 py-0.5 rounded-full text-white"
                              style={{ backgroundColor: plan.color }}
                            >
                              Starter의 {validityMultiple}배
                            </span>
                          )}
                          {/* Starter 단가 대비 비교 — 원래 가격 할인(PlanPrice)과는 따로 */}
                          {plan.savePctVsStarter && (
                            <span
                              className="text-xs font-semibold px-2 py-0.5 rounded-full"
                              style={{ color: plan.colorHover, backgroundColor: plan.color + "1a" }}
                            >
                              Starter 대비 크레딧당 {plan.savePctVsStarter}% 절약
                            </span>
                          )}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <LaunchPriceNote className="-mt-1 mb-4 px-1" />

            <ul className="mb-8 flex flex-wrap gap-x-5 gap-y-2 px-1 text-sm text-zinc-700">
              {COMMON_BENEFITS.map((t) => (
                <li key={t} className="flex items-center gap-1.5">
                  <iconify-icon
                    icon="solar:check-circle-bold"
                    width="16"
                    className="shrink-0"
                    style={{ color: "var(--accent)" }}
                  />
                  {t}
                </li>
              ))}
            </ul>

            {/* 오늘 충전하면 — 홈의 '남은 크레딧도 함께 연장'을 내 숫자로 보여 준다 */}
            {selectedPlan && preview && (
              <section
                aria-live="polite"
                className="mb-8 rounded-xl border p-5"
                style={{
                  borderColor: selectedPlan.color + "4d",
                  backgroundColor: selectedPlan.color + "0d",
                }}
              >
                <h2 className="mb-3 text-sm font-semibold text-zinc-900">
                  오늘 충전하면
                </h2>
                <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
                  <dt className="text-zinc-500">보유 크레딧</dt>
                  <dd className="text-zinc-500">
                    {!preview.expired && credits !== null && (
                      <>
                        {credits.toLocaleString()}
                        <span aria-hidden="true" className="mx-1.5 text-zinc-400">
                          →
                        </span>
                        <span className="sr-only">에서 </span>
                      </>
                    )}
                    <strong className="text-base font-bold text-zinc-900">
                      {preview.newCredits.toLocaleString()}
                    </strong>
                    <span className="text-zinc-900"> 크레딧</span>
                  </dd>
                  <dt className="text-zinc-500">유효기간</dt>
                  <dd className="text-zinc-500">
                    {preview.keepsExpiry || sameExpDay ? (
                      <>
                        <strong className="font-bold text-zinc-900">{newExpDay}</strong>
                        <span className="text-zinc-900">까지</span> (지금과 같음)
                      </>
                    ) : (
                      <>
                        {/* 만료일 없는(무제한) 계정도 충전하면 만료일이 생긴다(DB coalesce) — 그 변화를 숨기지 않는다 */}
                        {(oldExpDay !== null || expMs === null) && (
                          <>
                            {oldExpDay ?? "무제한"}
                            <span aria-hidden="true" className="mx-1.5 text-zinc-400">
                              →
                            </span>
                            <span className="sr-only">에서 </span>
                          </>
                        )}
                        <strong className="font-bold text-zinc-900">{newExpDay}</strong>
                        <span className="text-zinc-900">까지</span>
                      </>
                    )}
                  </dd>
                </dl>
                {preview.carried > 0 ? (
                  <p
                    className="mt-4 border-t pt-3 text-sm font-medium"
                    style={{
                      color: selectedPlan.colorHover,
                      borderColor: selectedPlan.color + "33",
                    }}
                  >
                    {sameExpDay
                      ? `지금 남은 ${preview.carried.toLocaleString()} 크레딧과 새로 충전한 크레딧 모두 ${newExpDay}까지 쓸 수 있어요.`
                      : preview.keepsExpiry
                        ? "지금 유효기간이 더 길어서 그대로 유지되고, 새로 충전한 크레딧도 같은 날까지 쓸 수 있어요."
                        : `지금 남은 ${preview.carried.toLocaleString()} 크레딧도 ${newExpDay}까지 함께 쓸 수 있어요.`}
                  </p>
                ) : preview.expired && credits !== null && credits > 0 && expMs !== null ? (
                  <p
                    className="mt-4 border-t pt-3 text-sm text-zinc-600"
                    style={{ borderColor: selectedPlan.color + "33" }}
                  >
                    {formatDay(expMs)}에 만료된 {credits.toLocaleString()} 크레딧은
                    포함되지 않아요.
                  </p>
                ) : null}
              </section>
            )}

            {/* 결제 전 안내 — 두 상자를 회색 바탕 하나로 묶어 상품보다 조용하게. 문구는 그대로 둔다(결제 전 고지).
                결제수단: 충전업종 입점기준(신용카드 일시불만)과 카드사 충전 한도.
                한도는 카드사 정책이라 결제창에서 거절될 수 있음을 미리 알린다 (2026-10-16). */}
            <section className="mb-6 rounded-xl bg-zinc-100 px-5 py-5 text-sm text-zinc-600 leading-relaxed">
              <h2 className="text-sm font-semibold text-zinc-900 mb-1.5">
                결제수단 안내
              </h2>
              <ul className="list-disc pl-5 space-y-1">
                <li>
                  <strong className="text-zinc-800">신용카드 일시불</strong>{" "}
                  결제만 가능합니다. (간편결제·계좌이체·할부 미지원)
                </li>
                <li>
                  카드사별 충전 결제 한도가 있어 금액에 따라 결제가 거절될 수
                  있습니다. (예: 신한카드 1일 5만 원)
                </li>
              </ul>

              {/* 환불·유효기간 안내 — 결제 전 고지 (전자상거래법상 거래조건 표시 + 분쟁 예방) */}
              <h2 className="text-sm font-semibold text-zinc-900 mt-5 mb-1.5">
                환불·유효기간 안내
              </h2>
              <ul className="list-disc pl-5 space-y-1">
                <li>결제 완료 즉시 크레딧이 지급됩니다.</li>
                <li>
                  결제 후 <strong className="text-zinc-800">7일 이내</strong>에는
                  미사용 크레딧 전액을 환불받을 수 있습니다. (일부 사용 시
                  사용분 차감)
                </li>
                <li>
                  7일이 지난 후에는 미사용 크레딧 금액에서{" "}
                  <strong className="text-zinc-800">10%를 공제</strong>한 금액이
                  환불됩니다.
                </li>
                <li>
                  <strong className="text-zinc-800">
                    유효기간이 지난 크레딧은 자동 소멸되며 환불 대상이
                    아닙니다.
                  </strong>{" "}
                  만료 전에 충전하면 남아 있는 크레딧의 유효기간도 새 충전분
                  기준으로 함께 연장됩니다.
                </li>
                <li>카드 결제 건의 환불은 카드 매출 취소로 진행됩니다.</li>
                <li>
                  자세한 내용은{" "}
                  <a
                    href="/terms"
                    className="underline hover:text-zinc-900"
                    target="_blank"
                  >
                    이용약관
                  </a>
                  에서 확인할 수 있습니다.
                </li>
              </ul>
            </section>

            {/* 최종 확인 — 유효기간 있는 상품임을 결제 직전에 명시적으로 확인받는다. 문구는 그대로 둔다 */}
            {selectedPlan && (
              <label
                className="mb-3 flex items-start gap-3 rounded-xl border bg-white p-4 cursor-pointer select-none text-sm text-zinc-700 leading-relaxed transition-colors"
                style={{ borderColor: confirmed ? selectedPlan.color : "#e4e4e7" }}
              >
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-0.5 h-[18px] w-[18px] shrink-0 cursor-pointer"
                  style={{ accentColor: selectedPlan.color }}
                />
                <span>
                  [ {selectedPlan.name} / {selectedPlan.credits}크레딧 /{" "}
                  <strong className="text-zinc-900">
                    유효기간 {selectedPlan.validityDays}일
                  </strong>{" "}
                  / {selectedPlan.price.toLocaleString()}원 ] 상품 내용과 위
                  환불·유효기간 안내를 확인했습니다.
                </span>
              </label>
            )}

            {error && (
              <p className="text-sm text-red-600 mb-4" role="alert">
                {error}
              </p>
            )}

            {/* 결제 단추 — 고른 플랜 색. 확인 전에는 '흐린 보라' 대신 분명한 회색 비활성 + 이유 한 줄 */}
            <button
              type="button"
              onClick={onPay}
              disabled={paying || !confirmed}
              className={`w-full py-4 rounded-lg text-base font-semibold ${
                confirmed
                  ? "btn-primary disabled:opacity-70"
                  : "bg-zinc-200 text-zinc-500 cursor-not-allowed"
              }`}
              style={confirmed && selectedPlan ? planAccent(selectedPlan) : undefined}
            >
              {paying
                ? "결제창 여는 중…"
                : `${getPlan(selectedId)?.price.toLocaleString()}원 결제하기`}
            </button>
            {!confirmed && (
              <p className="mt-2 text-center text-[13px] text-zinc-600">
                위 확인란에 체크하면 결제할 수 있어요.
              </p>
            )}
          </>
        )}
      </div>
    </main>
  );
}

export default function ChargePage() {
  return (
    <Suspense fallback={null}>
      <ChargeInner />
    </Suspense>
  );
}
