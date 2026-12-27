// 브라우저 조립 입구(설계서 §2-7 (c), D-064) — 서버가 준 문제 데이터 + 이 기기의 그림 바이트 → HWPX.
// 조립 규칙은 lib/hwpx 그대로다.
// 앱 converter_worker 와 같은 손질: 인식 실패 문제는 안내 글 + 그 문제 크롭, 문제마다 그림을 끝에 붙인다.
// 앱과 다른 점: 그림 배경 하얗게(W15)는 첫 판에 없다 — 자른 그대로 넣는다.
// DOM 을 쓰지 않는다(Node 시험이 이 파일로 앱 결과와 대조한다 — assemble.test.ts).

import { buildHwpx } from "../../hwpx/index.ts";
import { attachFigures, failedProblem } from "../assemble-input.ts";
import { examFileName } from "../exam-name.ts";
import { toAssemblerProblems, type AnswerMode, type WebProblem } from "../types.ts";

export interface AssembleItem {
  /** 문서 속 문제 번호 */
  number: number;
  /** 서버 결과. 없으면(실패) 문제 사진으로 대신 */
  problem: WebProblem | null;
  /** 이 문제를 자른 PNG(그림 자리를 가린 것 — 앱 region image) */
  image: Uint8Array;
  /** 이 문제의 그림들(자른 PNG) */
  figures: Uint8Array[];
  /** 정답(정식판의 정답 입력용 — 첫 판 화면은 넣지 않는다) */
  answers?: { answer?: string; answerLatex?: string; answerMode?: AnswerMode };
}

export interface Assembled {
  bytes: Uint8Array;
  /** 조립이 안 돼 문제 사진으로 바꿔 넣은 문제 번호(평소 빈 배열) */
  replaced: number[];
}

/** 조립기에 넣을 문제 데이터(그림은 이름)와 이름 → 바이트 */
export function toDocument(items: readonly AssembleItem[]): { problems: WebProblem[]; images: Map<string, Uint8Array> } {
  const images = new Map<string, Uint8Array>();
  const problems = items.map((item) => {
    let problem: WebProblem;
    if (item.problem) {
      problem = { ...item.problem, ...item.answers, number: item.number };
    } else {
      const ref = `failcrop:${item.number}`;
      images.set(ref, item.image);
      problem = failedProblem(item.number, ref, item.answers);
    }
    const refs = item.figures.map((bytes, i) => {
      const ref = `fig:${item.number}:${i + 1}`;
      images.set(ref, bytes);
      return ref;
    });
    return attachFigures(problem, refs);
  });
  return { problems, images };
}

function build(items: readonly AssembleItem[], now: Date | undefined): Uint8Array {
  const { problems, images } = toDocument(items);
  const resolve = (ref: string) => {
    const bytes = images.get(ref);
    if (!bytes) throw new Error(`모르는 그림 ${ref}`);
    return bytes;
  };
  return buildHwpx(toAssemblerProblems(problems, resolve), now ? { now } : {});
}

/**
 * HWPX 만들기. 문제 하나의 데이터 때문에 문서 전체가 안 만들어지면, 그 문제만 사진으로 바꿔 다시 만든다
 * (크레딧을 쓴 다른 문제의 결과를 잃지 않게).
 */
export function assembleHwpx(items: readonly AssembleItem[], options: { now?: Date } = {}): Assembled {
  try {
    return { bytes: build(items, options.now), replaced: [] };
  } catch (err) {
    console.warn("[web-convert] 조립 실패 — 문제별로 확인", err);
    const replaced: number[] = [];
    const safe = items.map((item) => {
      if (!item.problem) return item;
      try {
        build([item], options.now);
        return item;
      } catch {
        replaced.push(item.number);
        return { ...item, problem: null };
      }
    });
    if (replaced.length === 0) throw err;
    return { bytes: build(safe, options.now), replaced };
  }
}

export const HWPX_MIME = "application/hwp+zip";

/**
 * 받을 파일 이름: 이름.hwpx — 시험지 이름 칸의 값(또는 올린 파일 이름)에서. 정리 규칙은 exam-name.ts
 * (BiDi 제어문자·못 쓰는 글자·Windows 예약 이름·길이 100칸·빈 이름은 '시험지').
 */
export function hwpxFileName(original: string): string {
  return examFileName(original);
}
