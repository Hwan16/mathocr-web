"use client";

// 인증 대기(설계서 §4-2) — 이 탭이 가진 이메일·비밀번호로 `POST /api/auth/login` 을 시도한다.
// 이 라우트가 쿠키를 만들면서 가입 크레딧·프로모션·마케팅 동의를 처리하므로 브라우저 SDK 로 로그인하지 않는다.
// 자동 시도는 탭이 다시 보일 때 최대 3번. 주기적 확인(폴링)은 하지 않는다. 비밀번호는 메모리에만 둔다.

import { useCallback, useEffect, useRef, useState } from "react";
import ResendConfirmationMail from "@/components/ResendConfirmationMail";
import { VERIFY } from "@/lib/web-convert/copy";
import Dialog from "./Dialog";
import { MailIcon, Spinner } from "./icons";

const AUTO_TRY_LIMIT = 3;

export default function VerifyWait({
  email,
  password,
  loginHref,
  onVerified,
  onEditEmail,
  onClose,
}: {
  email: string;
  password: string;
  loginHref: string;
  onVerified: () => void;
  onEditEmail: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const inFlight = useRef(false);
  const autoTries = useRef(0);
  const onVerifiedRef = useRef(onVerified);
  onVerifiedRef.current = onVerified;

  const tryLogin = useCallback(
    async (manual: boolean) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setBusy(true);
      if (manual) setMessage("");
      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });
        if (res.ok) {
          onVerifiedRef.current();
          return;
        }
        const result = await res.json().catch(() => ({}));
        if (res.status === 403) {
          if (manual) setMessage(VERIFY.notYet);
        } else if (res.status === 401) setMessage(VERIFY.badLogin);
        else if (res.status === 429 && typeof result.error === "string") setMessage(result.error);
        else if (manual) setMessage(VERIFY.failed);
      } catch {
        if (manual) setMessage(VERIFY.failed);
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [email, password],
  );

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || autoTries.current >= AUTO_TRY_LIMIT) return;
      autoTries.current++;
      void tryLogin(false);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [tryLogin]);

  return (
    <Dialog labelledBy="wc-verify-title" closeLabel={VERIFY.close} onClose={onClose}>
      <MailIcon size={30} className="text-zinc-500" />
      <h2 id="wc-verify-title" className="mt-4 text-lg font-semibold tracking-tight md:text-xl">
        {VERIFY.title}
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-zinc-600">
        <b className="break-all font-medium text-zinc-900">{email}</b>
        {VERIFY.sentSuffix}
      </p>
      <p className="mt-2 text-sm leading-relaxed text-zinc-600">{VERIFY.how}</p>

      <button
        type="button"
        data-autofocus
        disabled={busy}
        onClick={() => void tryLogin(true)}
        className="btn-primary mt-5 flex w-full items-center justify-center gap-2 rounded-lg py-3.5 text-base disabled:opacity-60 md:py-3 md:text-[15px]"
      >
        {busy && <Spinner />}
        {busy ? VERIFY.checking : VERIFY.continue}
      </button>
      <p role="status" aria-live="polite" className={`text-sm leading-relaxed text-zinc-900 ${message ? "mt-3" : ""}`}>
        {message}
      </p>

      <p className="mt-4 text-sm leading-relaxed text-zinc-500">{VERIFY.spam}</p>
      <div className="mt-2">
        <ResendConfirmationMail email={email} />
      </div>
      <div className="mt-4 flex gap-4 text-sm text-zinc-600">
        <button type="button" onClick={onEditEmail} className="underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900">
          {VERIFY.editEmail}
        </button>
        <a href={loginHref} className="underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900">
          {VERIFY.loginPage}
        </a>
      </div>
    </Dialog>
  );
}
