// 변환 흐름(conversion-flow.ts)에 브라우저의 실물(서버 호출·보관·창 닫기 감시)을 끼운다.

import { trackEvent } from "@/lib/analytics";
import { convertApi, finishUrl, sendBeaconBody } from "@/lib/web-convert/browser/convert-api";
import type { FlowDeps } from "@/lib/web-convert/browser/conversion-flow";
import { replaceInFileBox, requestShareLink, saveToFileBox, setFileBoxChoice, thumbnailPng } from "@/lib/web-convert/browser/file-box-client";
import { holdJobLock, readJob, removeJob, runExclusive, saveJob, updateJob } from "@/lib/web-convert/browser/job-store";
import { guardUnload, sleep } from "@/lib/web-convert/browser/run-conversion";
import { deleteSession, newId } from "@/lib/web-convert/browser/session-store";

/**
 * 손가락이 주 입력인 기기(휴대폰·태블릿)만 — 파일함에 미리 보관하고 한 번 눌러 카카오톡으로 보낸다(12-28).
 * 화면의 pointer-fine: 표시와 같은 기준이라, 마우스가 주 입력인 PC 는 지금처럼 누를 때만 파일함을 부른다.
 */
function phoneDeps(): FlowDeps["phone"] {
  if (typeof window === "undefined" || !window.matchMedia?.("(pointer: coarse)").matches) return undefined;
  return {
    replace: replaceInFileBox,
    link: requestShareLink,
    whenVisible: (fn) => {
      const onChange = () => {
        if (document.visibilityState === "visible") fn();
      };
      document.addEventListener("visibilitychange", onChange);
      return () => document.removeEventListener("visibilitychange", onChange);
    },
  };
}

export function browserFlowDeps(prepare: FlowDeps["prepare"]): FlowDeps {
  return {
    prepare,
    phone: phoneDeps(),
    api: convertApi,
    store: { save: saveJob, update: updateJob, read: readJob, remove: removeJob },
    // 12-26(§3): 변환을 마치면 그 시험지의 올린 파일 저장본을 지운다(번호로 — 다른 탭의 새 시험지는 건드리지 않는다)
    session: { discard: deleteSession },
    fileBox: { save: saveToFileBox, choose: setFileBoxChoice },
    exclusive: runExclusive,
    thumbnail: thumbnailPng,
    guard: (conversionId) => guardUnload(window, sendBeaconBody, conversionId ? finishUrl(conversionId) : null),
    lock: holdJobLock,
    sleep,
    now: () => Date.now(),
    newId,
    track: trackEvent,
  };
}
