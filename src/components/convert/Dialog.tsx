"use client";

// 가입·인증 대기 창 — PC(≥768)는 가운데 창, 휴대폰은 아래에서 올라온 시트(시안과 같음).
// 열리면 첫 칸에 초점, Tab 은 창 안에서 돌고, Esc 로 닫히며, 닫으면 초점을 돌려준다. 뒤 화면은 스크롤 잠금.
// dismissOnBackdrop: 창 밖(어두운 배경)을 눌러도 닫힌다 — 입력 중인 가입·인증 창은 끄고(기본), 읽기만 하는 안내 창만 켠다.

import { useEffect, useRef, type ReactNode } from "react";
import { CloseIcon } from "./icons";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

export default function Dialog({
  labelledBy,
  closeLabel,
  onClose,
  dismissOnBackdrop = false,
  children,
}: {
  labelledBy: string;
  closeLabel: string;
  onClose: () => void;
  dismissOnBackdrop?: boolean;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  /** 배경에서 눌렀다가 배경에서 뗀 경우만 닫는다 — 창 안 글자를 끌어 고르다 배경에서 뗀 것은 닫지 않는다 */
  const backdropDown = useRef(false);

  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const previous = document.activeElement as HTMLElement | null;
    const focusables = () => Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.offsetParent !== null);
    (el.querySelector<HTMLElement>("[data-autofocus]") ?? el).focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const list = focusables();
      if (list.length === 0) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      previous?.focus?.({ preventScroll: true });
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-900/45 md:items-center md:p-6"
      onPointerDown={dismissOnBackdrop ? (e) => void (backdropDown.current = e.target === e.currentTarget) : undefined}
      onClick={
        dismissOnBackdrop
          ? (e) => {
              const direct = backdropDown.current && e.target === e.currentTarget;
              backdropDown.current = false;
              if (direct) onClose();
            }
          : undefined
      }
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className="relative max-h-[92dvh] w-full overflow-y-auto rounded-t-2xl bg-white px-5 pb-[max(24px,env(safe-area-inset-bottom))] pt-3 shadow-[0_-12px_40px_-12px_rgba(24,24,27,.35)] outline-none md:w-[440px] md:max-w-full md:rounded-xl md:px-7 md:py-7 md:shadow-[0_24px_64px_-16px_rgba(24,24,27,.35)]"
      >
        {/* 휴대폰 시트 손잡이 — 장식(끌어서 닫기는 없다. 닫기는 오른쪽 위 버튼·Esc) */}
        <div aria-hidden="true" className="mx-auto mb-4 h-1 w-10 rounded-full bg-zinc-300 md:hidden" />
        <button
          type="button"
          onClick={onClose}
          aria-label={closeLabel}
          className="absolute right-3 top-5 rounded-md p-1.5 text-zinc-500 hover:text-zinc-700 focus-visible:outline-2 focus-visible:outline-[var(--accent)] md:top-4"
        >
          <CloseIcon size={20} />
        </button>
        {children}
      </div>
    </div>
  );
}
