"use client";

// 홈 첫 화면에서 올린 파일이 [새 시험지 열기]를 기다리는 한 장(설계서 §4-3).
// 지난 변환 결과가 내 파일함에 온전히 없을 때, 새 시험지를 열면 그 결과가 지워지므로 사용자가 보고 정하게 한다.
// 지난 결과 카드(past)가 아직 있으면 '지워진다'는 안내 한 줄을 보이고, 사용자가 그 카드를 [지우기]하면 안내만 사라지고 버튼은 남는다.

import { HANDOFF } from "@/lib/web-convert/copy";
import { button, surface, text } from "./ui";

export default function PendingNewCard({
  name,
  showNotice,
  busy,
  onOpen,
  onCancel,
}: {
  /** 온 파일 이름 — 파일 하나면 그 이름, 사진 여러 장이면 '사진 N장' */
  name: string;
  /** 지난 변환 결과 카드가 아직 있다 — 있을 때만 '지워져요' 안내 */
  showNotice: boolean;
  busy: boolean;
  onOpen: () => void;
  onCancel: () => void;
}) {
  return (
    <div data-card="pending-new" className={`mt-4 flex flex-col gap-3 px-4 py-4 md:flex-row md:items-center md:gap-4 md:px-5 ${surface.card}`}>
      <div className="min-w-0 flex-1">
        <p className={`truncate ${text.cardTitle}`}>{name}</p>
        {showNotice && (
          <p role="status" className={`mt-0.5 ${text.small}`}>
            {HANDOFF.confirm}
          </p>
        )}
      </div>
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={onOpen} className={`btn-primary ${button.sm} ${button.disabledPrimary}`}>
          {HANDOFF.open}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className={`btn-outline ${button.sm} ${button.disabledOutline}`}>
          {HANDOFF.cancel}
        </button>
      </div>
    </div>
  );
}
