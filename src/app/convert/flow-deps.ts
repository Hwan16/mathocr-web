// 변환 흐름(conversion-flow.ts)에 브라우저의 실물(서버 호출·보관·창 닫기 감시)을 끼운다.

import { trackEvent } from "@/lib/analytics";
import { convertApi, finishUrl, sendBeaconBody } from "@/lib/web-convert/browser/convert-api";
import type { FlowDeps } from "@/lib/web-convert/browser/conversion-flow";
import { saveToFileBox, setFileBoxChoice, thumbnailPng } from "@/lib/web-convert/browser/file-box-client";
import { holdJobLock, readJob, removeJob, runExclusive, saveJob, updateJob } from "@/lib/web-convert/browser/job-store";
import { guardUnload, sleep } from "@/lib/web-convert/browser/run-conversion";
import { deleteSession, newId } from "@/lib/web-convert/browser/session-store";

export function browserFlowDeps(prepare: FlowDeps["prepare"]): FlowDeps {
  return {
    prepare,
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
