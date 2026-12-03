"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

// 승인 결과를 모를 때(나이스 무응답 — return 라우트의 APPROVAL_PENDING)는 '청구되지 않았다'고
// 말하지 않는다. 승인이 됐다면 웹훅이 크레딧을 넣으므로, 다시 결제(이중 결제)하지 않게
// [다시 시도하기] 대신 마이페이지로 보낸다(2026-12-03 점검 M3).
function PendingInner() {
  return (
    <main className="min-h-screen bg-zinc-50 flex items-center justify-center px-6">
      <div className="card rounded-2xl bg-white p-10 max-w-md w-full text-center">
        <div className="text-4xl mb-4" aria-hidden>
          ⏳
        </div>
        <h1 className="text-xl font-bold mb-2">결제 결과를 확인하고 있어요</h1>
        <p className="text-sm text-zinc-600 mb-1">
          카드사 응답이 늦어 결과를 아직 받지 못했어요.
        </p>
        <p className="text-xs text-zinc-400 mb-6">
          결제가 됐다면 몇 분 안에 크레딧이 자동으로 들어옵니다. 중복 결제를 막기 위해
          바로 다시 결제하지 마시고, 10분이 지나도 크레딧이 들어오지 않으면
          aimathocr.official@gmail.com 으로 알려 주세요.
        </p>
        <a
          href="/dashboard"
          className="btn-primary px-5 py-2.5 rounded-lg text-sm inline-block"
        >
          마이페이지에서 크레딧 확인
        </a>
      </div>
    </main>
  );
}

// 카드 승인은 됐는데 크레딧 지급이 실패했을 때(return 라우트의 GRANT_PENDING). 돈은 나갔으므로
// '청구되지 않았다'·[다시 시도하기]를 보이면 이중 결제로 이어진다(2026-12-03 묶음 S 리뷰 M-3).
// 지급은 웹훅 재전송이 다시 시도하고, 관리자에게 'grant_failed' 경보가 간다.
function GrantPendingInner() {
  return (
    <main className="min-h-screen bg-zinc-50 flex items-center justify-center px-6">
      <div className="card rounded-2xl bg-white p-10 max-w-md w-full text-center">
        <div className="text-4xl mb-4" aria-hidden>
          ⏳
        </div>
        <h1 className="text-xl font-bold mb-2">결제는 완료됐어요</h1>
        <p className="text-sm text-zinc-600 mb-1">
          크레딧을 넣는 중에 문제가 생겨 조금 늦어지고 있어요.
        </p>
        <p className="text-xs text-zinc-400 mb-6">
          보통 몇 분 안에 자동으로 들어오고, 저희에게도 알림이 와서 확인하고 있어요.
          중복 결제를 막기 위해 다시 결제하지 마시고, 10분이 지나도 크레딧이 들어오지
          않으면 aimathocr.official@gmail.com 으로 알려 주세요.
        </p>
        <a
          href="/dashboard"
          className="btn-primary px-5 py-2.5 rounded-lg text-sm inline-block"
        >
          마이페이지에서 크레딧 확인
        </a>
      </div>
    </main>
  );
}

function FailInner() {
  const sp = useSearchParams();
  const message = sp.get("message") ?? "결제가 완료되지 않았습니다.";
  const code = sp.get("code");

  if (code === "APPROVAL_PENDING") return <PendingInner />;
  if (code === "GRANT_PENDING") return <GrantPendingInner />;

  return (
    <main className="min-h-screen bg-zinc-50 flex items-center justify-center px-6">
      <div className="card rounded-2xl bg-white p-10 max-w-md w-full text-center">
        <div className="text-4xl mb-4" aria-hidden>
          💳
        </div>
        <h1 className="text-xl font-bold mb-2">결제가 진행되지 않았어요</h1>
        <p className="text-sm text-zinc-600 mb-1">{message}</p>
        {code && <p className="text-xs text-zinc-400 mb-6">오류 코드: {code}</p>}
        <p className="text-xs text-zinc-400 mb-6">
          카드 금액은 청구되지 않았습니다. 다시 시도하시거나, 문제가 계속되면
          aimathocr.official@gmail.com 으로 문의해주세요.
        </p>
        <a
          href="/charge"
          className="btn-primary px-5 py-2.5 rounded-lg text-sm inline-block"
        >
          다시 시도하기
        </a>
      </div>
    </main>
  );
}

export default function ChargeFailPage() {
  return (
    <Suspense fallback={null}>
      <FailInner />
    </Suspense>
  );
}
