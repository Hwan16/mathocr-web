"use client";

// 올린 직후의 가입 창(설계서 §4-2 (가)). 가입 API 는 기존 것 그대로 쓰되 redirect=/convert 를 넘겨
// 인증 메일 링크 → 로그인 → 이 화면으로 돌아오게 한다.
// 약관 동의는 기존 가입 화면처럼 이용약관·개인정보 수집·이용을 따로 받는다(시안은 한 칸이었음).

import { useState, type FormEvent, type MouseEvent } from "react";
import { trackEvent } from "@/lib/analytics";
import { metaPixelTrack } from "@/lib/meta-pixel";
import { CONSENT_VERSION } from "@/lib/consent";
import { getStoredUtm } from "@/lib/utm";
import { isDottedGmail } from "@/lib/email";
import { startResendCooldown } from "@/components/ResendConfirmationMail";
import { SIGNUP } from "@/lib/web-convert/copy";
import { isMiddleClick } from "@/lib/web-convert/signup-intent";
import Dialog from "./Dialog";
import { Spinner } from "./icons";
import { button, focus, surface, text } from "./ui";

const inputClass =
  "mt-1.5 h-12 w-full rounded-lg border border-zinc-300 bg-white px-3.5 text-[15px] text-zinc-900 placeholder:text-zinc-500 focus:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/20";

export default function SignupSheet({
  loginHref,
  onClose,
  onEnterLogin,
  onSignedUp,
}: {
  loginHref: string;
  onClose: () => void;
  /** [로그인] 링크를 눌렀다(로그인 화면으로 떠난다) — 하려던 일을 이때 적는다. 창을 연 것만으로는 적지 않는다(signup-intent.ts signupEntered) */
  onEnterLogin: () => void;
  onSignedUp: (result: { email: string; password: string; needsConfirmation: boolean }) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [error, setError] = useState("");
  const [already, setAlready] = useState(false);
  const [busy, setBusy] = useState(false);

  // 로그인 링크를 가운데 버튼으로 눌러 새 탭에서 열 때만 '하려던 일'을 적는다 — 오른쪽 버튼(메뉴 열기)에도 불리는 onAuxClick 을 그대로 쓰면 떠나지도 않았는데 적힌다(B10)
  const onLoginAuxClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (isMiddleClick(event.button)) onEnterLogin();
  };

  const dotted = isDottedGmail(email);
  const suggestion = dotted
    ? (() => {
        const t = email.trim().toLowerCase();
        const at = t.lastIndexOf("@");
        return `${t.slice(0, at).split(".").join("")}@${t.slice(at + 1)}`;
      })()
    : "";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    setAlready(false);
    if (dotted) return setError(SIGNUP.dottedGmail);
    if (password.length < 6) return setError(SIGNUP.passwordShort);
    if (!terms || !privacy) return setError(SIGNUP.needAgree);

    setBusy(true);
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          agreed_terms: terms,
          agreed_privacy: privacy,
          marketing_opt_in: marketing,
          consent_version: CONSENT_VERSION,
          redirect: "/convert",
          ...(getStoredUtm() ?? {}),
        }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (result.code === "already_registered") {
          setAlready(true);
          setError(SIGNUP.alreadyRegistered);
        } else {
          setError(typeof result.error === "string" ? result.error : SIGNUP.failed);
        }
        return;
      }
      trackEvent("begin_registration", { method: "password", location: "web_convert" });
      metaPixelTrack("Lead");
      const needsConfirmation = result.needs_confirmation !== false;
      if (needsConfirmation) startResendCooldown(email);
      onSignedUp({ email: email.trim(), password, needsConfirmation });
    } catch {
      setError(SIGNUP.network);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog labelledBy="wc-signup-title" closeLabel={SIGNUP.close} onClose={onClose}>
      {/* 가입 창에서도 '10문제 무료'가 먼저 읽히게 — 제목 안의 그 부분만 보라(별도 배지 없음) */}
      <h2 id="wc-signup-title" className="pr-8 text-[22px] leading-[30px] font-semibold tracking-[-0.02em] text-zinc-900">
        {SIGNUP.title.lead}
        <span className={surface.accentText}>{SIGNUP.title.strong}</span>
        {SIGNUP.title.tail}
      </h2>
      <p className={`mt-2 ${text.body}`}>{SIGNUP.desc}</p>
      {/* 12-26: 확인 줄 두 개를 없애고 이 작은 줄 하나로(7일 유효기간 + 같은 이메일당 최초 가입 1회) */}
      <p className="mt-2 text-balance text-[13px] leading-5 text-zinc-500">{SIGNUP.once}</p>

      <form onSubmit={submit} noValidate className="mt-4">
        <label className="block text-[13px] font-medium text-zinc-700" htmlFor="wc-email">
          {SIGNUP.email}
        </label>
        <input
          id="wc-email"
          data-autofocus
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={dotted}
          className={inputClass}
        />
        {dotted && (
          <p className="mt-1.5 text-xs leading-relaxed text-red-700">
            {SIGNUP.dottedGmail}{" "}
            <button type="button" onClick={() => setEmail(suggestion)} className="font-medium underline underline-offset-2">
              {SIGNUP.dottedGmailFix(suggestion)}
            </button>
          </p>
        )}

        <label className="mt-4 block text-[13px] font-medium text-zinc-700" htmlFor="wc-password">
          {SIGNUP.password}
        </label>
        <div className="relative">
          <input
            id="wc-password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={SIGNUP.passwordHint}
            className={`${inputClass} pr-16`}
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-pressed={showPassword}
            className={`absolute right-2 top-1/2 mt-[3px] -translate-y-1/2 rounded px-2 py-1 text-[13px] text-zinc-500 hover:text-zinc-900 ${focus}`}
          >
            {showPassword ? SIGNUP.hidePassword : SIGNUP.showPassword}
          </button>
        </div>

        <fieldset className="mt-4 space-y-2 text-sm">
          <Agree checked={terms} onChange={setTerms}>
            {SIGNUP.required}{" "}
            <a href="/terms" target="_blank" rel="noreferrer" className="underline decoration-zinc-300 underline-offset-2">
              {SIGNUP.termsLink}
            </a>{" "}
            {SIGNUP.agreeSuffix}
          </Agree>
          <Agree checked={privacy} onChange={setPrivacy}>
            {SIGNUP.required}{" "}
            <a href="/privacy" target="_blank" rel="noreferrer" className="underline decoration-zinc-300 underline-offset-2">
              {SIGNUP.privacyLink}
            </a>{" "}
            {SIGNUP.agreeSuffix}
          </Agree>
          <Agree checked={marketing} onChange={setMarketing} muted>
            {SIGNUP.optional} {SIGNUP.marketing}
            <span className="block text-[13px] leading-5 text-zinc-500">{SIGNUP.marketingNote}</span>
          </Agree>
        </fieldset>

        {error && (
          <p role="alert" className="mt-3 text-sm leading-relaxed text-red-700">
            {error}{" "}
            {already && (
              <a href={loginHref} onClick={onEnterLogin} onAuxClick={onLoginAuxClick} className="font-medium underline underline-offset-2">
                {SIGNUP.login}
              </a>
            )}
          </p>
        )}

        <button type="submit" disabled={busy} className={`btn-primary mt-5 w-full ${button.lg} ${button.disabledPrimary}`}>
          {busy && <Spinner />}
          {busy ? SIGNUP.submitting : SIGNUP.submit}
        </button>
      </form>
      <p className="mt-4 text-center text-sm text-zinc-500">
        {SIGNUP.haveAccount}{" "}
        <a href={loginHref} onClick={onEnterLogin} onAuxClick={onLoginAuxClick} className={`rounded-sm font-medium text-zinc-900 underline decoration-zinc-300 underline-offset-4 ${focus}`}>
          {SIGNUP.login}
        </a>
      </p>
    </Dialog>
  );
}

function Agree({
  checked,
  onChange,
  muted,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  muted?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className={`flex items-start gap-2.5 ${muted ? "text-zinc-600" : "text-zinc-700"}`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className={`mt-px h-[18px] w-[18px] shrink-0 accent-zinc-900 ${focus}`} />
      <span>{children}</span>
    </label>
  );
}
