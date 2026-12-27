// 무료 칸 — 문제 하나 = 칸 하나. 어떤 칸이 어떤 상태인지는 lib/web-convert/meter.ts, 모양은 ui.ts 의 meter.
// 칸 자체는 그림이라 스크린 리더에는 label 한 줄로 읽어 준다(role="img"). 글이 같은 말을 옆에서 하므로 장식에 가깝다.

import type { MeterModel } from "@/lib/web-convert/meter";
import { meter } from "./ui";

export default function Meter({ model, label, className = "" }: { model: MeterModel; label: string; className?: string }) {
  return (
    <span role="img" aria-label={label} className={`flex items-center gap-1.5 ${className}`}>
      <span aria-hidden="true" className={`${meter.row} min-w-0 flex-1`}>
        {model.cells.map((kind, i) => (
          <span key={i} className={`${meter.cell} ${meter[kind]}`} />
        ))}
      </span>
      {model.more > 0 && (
        <span aria-hidden="true" className="shrink-0 text-[13px] font-medium leading-5 text-red-700 tabular-nums">
          +{model.more}
        </span>
      )}
    </span>
  );
}
