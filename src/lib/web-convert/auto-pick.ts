// 문제 찾기가 끝난 직후의 '처음 선택' — 문서 순서로 앞에서부터 한도만큼만 넣고 나머지는 뺀 채 시작한다(2026-12-12 정책).
// 앱도 '보유 크레딧만큼 앞쪽 문제부터' 인식한다. 고르기 버튼을 늘리지 않으려고 처음부터 그렇게 해 둔다.
// DOM 없음(Node 시험 가능). 한도(pickLimit)와 박스 모양은 selection.ts 의 것을 그대로 쓴다.
//
// 규칙
//  · 문서 순서 = 쪽 번호 순서 → 쪽 안의 박스 순서. 쪽별 문제 찾기가 어떤 순서로 끝났든 결과는 같다(최종 쪽 배열만 본다).
//  · 한도 이하면 전부 넣는다(안내 없음). 한도가 0이면 아무것도 넣지 않는다(안내 없음 — '다 씀' 흐름이 맡는다).
//  · 자동으로 정한 선택은 initialIncluded 에도 같이 적는다 — web_box_edit 의 '사용자가 바꾼 수'(changed)로 세지 않는다.
//  · 사용자가 넣기·빼기·새로 긋기·지우기를 한 번이라도 하면 그 문서에서는 더 이상 자동으로 바꾸지 않는다(afterUserEdit).
//    다만 그 뒤 사진을 더하거나 쪽을 다시 찾아 들어오는 새 문제는 복원한 문서와 같이 남은 한도 안에서만 넣는다.
//  · [이어서 하기]로 복원한 문서는 저장된 선택을 덮어쓰지 않는다(restoredAutoPick). 다만 복원 뒤 못 찾았던 쪽을 새로 찾으면
//    새로 찾은 문제만 남은 한도 안에서 문서 순서로 앞에서부터 넣고 나머지는 뺀다(limitNewProblems) — 한도를 넘겨 시작하지 않게.

import { pickLimit, type LimitInput, type LimitReason, type PageBoxes, type ProblemBox } from "./selection.ts";

/** 한도에 걸려 잘렸을 때만 있다. reason 에 따라 안내 문구가 다르다(copy.ts BAR.auto*). */
export interface AutoPickNotice {
  reason: LimitReason;
  max: number;
  /**
   * 새로 찾은 문제만 한도에 잘렸다(복원했거나 사용자가 고친 문서) — 기존 선택은 사용자가 고른 것일 수 있어
   * '앞에서부터 골라 뒀어요'가 아닌 별도 문구(BAR.autoPickedNew)를 쓴다. 처음 고르기의 안내에는 없다.
   */
  newOnly?: boolean;
}

export interface AutoPickResult {
  pages: PageBoxes[];
  notice: AutoPickNotice | null;
}

/**
 * 모든 문제를 문서 순서로 늘어놓고 앞에서부터 max 개만 넣는다. 나머지는 뺀다.
 * 이미 자동 고르기를 거친 배열에 다시 적용해도 같은 결과다(쪽을 다시 찾아 문제 수가 바뀐 뒤 포함).
 */
export function autoPick(pages: readonly PageBoxes[], me: LimitInput): AutoPickResult {
  const { max, reason } = pickLimit(me);
  let seen = 0;
  const picked = pages.map((page) => ({
    ...page,
    problems: page.problems.map((problem) => {
      const included = seen++ < max;
      // 직접 그린 박스는 '처음부터 넣은 것'(addProblem)이라 처음 상태를 건드리지 않는다
      return { ...problem, included, initialIncluded: problem.manual ? problem.initialIncluded : included };
    }),
  }));
  return { pages: picked, notice: max > 0 && seen > max ? { reason, max } : null };
}

/**
 * 자동으로 잘라 뒀다는 안내를 지금 보여도 되는가.
 *  · 처음 고르기 안내: 지금 고른 수가 그 한도 그대로일 때만 맞다 — 사용자가 넘겼거나 이미 달라졌으면 보이지 않는다.
 *  · 새 문제만 잘린 안내(newOnly — 직접 그린 박스가 이미 한도를 채운 채 AI 를 돌린 경우): 고른 수가 한도를 넘어도
 *    'AI 가 찾은 문제는 하나도 안 넣었다'는 말은 맞다. 사용자가 박스를 고치면 afterUserEdit 가 안내를 거둔다.
 */
export function autoNoteVisible(notice: AutoPickNotice | null, picked: number, max: number): boolean {
  if (!notice) return false;
  if (notice.newOnly) return true;
  return picked <= max && picked === notice.max;
}

/** 문서마다 하나 — 자동 고르기를 아직 해도 되는지, 지금 보여 줄 안내가 있는지. */
export interface AutoPickState {
  /** 사용자가 아직 박스를 고치지 않았고 복원한 문서도 아니면 true */
  active: boolean;
  notice: AutoPickNotice | null;
  /**
   * 자동 고르기가 꺼진 문서(복원했거나 사용자가 고친 문서)만 가진다 — 그때까지 이미 정리된 문제의 id.
   * 이 목록에 없는 자동 박스가 새로 나타나면 '새로 찾은 문제'로 보고 남은 한도 안에서만 넣는다(limitNewProblems).
   * 없으면(새 문서, 인자 없이 복원한 옛 방식) 새로 찾은 문제를 따로 다루지 않는다.
   */
  settled?: ReadonlySet<string>;
}

/** 새로 올린 문서 — 문제 찾기가 끝나면 자동으로 고른다. */
export const freshAutoPick = (): AutoPickState => ({ active: true, notice: null });

/**
 * [이어서 하기]로 복원한 문서 — 저장된 선택을 그대로 둔다.
 * restored(저장돼 있던 쪽 배열)를 주면 그 문제들을 '이미 정리된 것'으로 적어 두고, 이후 못 찾았던 쪽을 새로 찾았을 때
 * 새 문제만 남은 한도 안에서 넣는다. 주지 않으면 예전처럼 아무것도 바꾸지 않는다.
 */
export const restoredAutoPick = (restored?: readonly PageBoxes[]): AutoPickState =>
  restored ? { active: false, notice: null, settled: withSettled(undefined, restored) } : { active: false, notice: null };

/**
 * [이어서 하기]·로그인 복귀로 복원한 시험지의 자동 고르기 상태.
 * 찾은 쪽이 있거나 박스(직접 그린 것 포함)가 하나라도 복원되면 저장된 선택을 덮어쓰지 않는다(restoredAutoPick) — 12-15 흐름에서는
 * 쪽이 모두 '안 찾음'인 채 직접 그린 박스에 넣기/빼기를 해 둔 시험지가 흔하다. 이때 처음 고르기(freshAutoPick)를 하면 AI 가 돌 때
 * 사용자가 뺀 박스가 다시 들어가(과금) 넣어 둔 박스가 한도 때문에 빠진다. 박스가 하나도 없는 시험지만 새 문서처럼 처음 고르기를 한다.
 */
export function autoPickForRestored(restored: readonly PageBoxes[] | null | undefined): AutoPickState {
  return restored?.some((p) => p.status === "done" || p.problems.length > 0) ? restoredAutoPick(restored) : freshAutoPick();
}

/**
 * 사용자가 넣기·빼기·새로 긋기·지우기를 했다 — 이 문서에서는 이제 자동으로 바꾸지 않고, 안내 줄도 거둔다.
 * pages 는 고친 결과. 고칠 때마다 지금 있는 문제를 '정리됨'에 더한다 — 그 뒤 사진을 더하거나 쪽을 다시 찾아 들어오는 문제만
 * 새 문제로 보고 남은 한도 안에서 넣는다(복원한 문서와 같은 보호). 복원했는데 /me 가 없어 정리하지 못한 문제를 사용자가 고쳤다면
 * 그 선택도 '정리됨'이 되어 다음 문제 찾기가 덮어쓰지 않는다.
 */
export const afterUserEdit = (state: AutoPickState, pages: readonly PageBoxes[]): AutoPickState => ({
  active: false,
  notice: null,
  settled: withSettled(state.settled, pages),
});

/** settled 에 pages 의 모든 문제 id 를 더한 새 집합 */
function withSettled(settled: ReadonlySet<string> | undefined, pages: readonly PageBoxes[]): ReadonlySet<string> {
  const out = new Set(settled);
  for (const page of pages) for (const problem of page.problems) out.add(problem.id);
  return out;
}

/**
 * 자동 고르기가 꺼진 문서(복원했거나 사용자가 고친 문서)에서 쪽을 새로 찾았을 때 — '새 문제'(직접 그리지 않았고 아직 정리되지 않은 자동 박스)만 문서 순서로
 * 앞에서부터 남은 한도(한도 − 이미 넣은 수, 0 미만이면 0)만큼 넣고 나머지는 뺀다.
 * 이미 있던 쪽의 선택(사용자가 고쳤을 수도 있다)과 직접 그린 박스는 그대로 두고, 넣은 수에만 센다.
 * 새 문제가 없으면 받은 배열·상태를 그대로(같은 객체) 돌려준다.
 */
function limitNewProblems(state: AutoPickState, settled: ReadonlySet<string>, pages: PageBoxes[], me: LimitInput): { state: AutoPickState; pages: PageBoxes[] } {
  const isNew = (problem: ProblemBox) => !problem.manual && !settled.has(problem.id);
  let hasNew = false;
  let used = 0;
  for (const page of pages) {
    for (const problem of page.problems) {
      if (isNew(problem)) hasNew = true;
      else if (problem.included) used++;
    }
  }
  if (!hasNew) return { state, pages };

  const { max, reason } = pickLimit(me);
  const room = Math.max(0, max - used);
  let seen = 0;
  const next = pages.map((page) =>
    page.problems.some(isNew)
      ? {
          ...page,
          problems: page.problems.map((problem) => {
            if (!isNew(problem)) return problem;
            const included = seen++ < room;
            // 자동으로 정한 처음 상태 — 사용자가 고친 것(web_box_edit changed)으로 세지 않는다
            return { ...problem, included, initialIncluded: included };
          }),
        }
      : page,
  );
  const cut = max > 0 && seen > room;
  return { state: { active: false, notice: cut ? { reason, max, newOnly: true } : state.notice, settled: withSettled(settled, next) }, pages: next };
}

/**
 * 결과 화면에서 [문제 다시 고르기]로 돌아왔을 때 — 변환하고 나면 한도(웹 무료 남은 수·크레딧)가 줄어 있다.
 * 방금 변환한 선택이 그대로면 한도를 넘어 변환 버튼이 사라지므로, 새 한도에 다시 맞춘다(2026-12-12 사용자 승인한 '앞에서부터 한도만큼' 규칙).
 *  · 고른 문제 중 문서 순서로 앞에서부터 한도만큼만 두고 나머지는 뺀다. 사용자가 일부러 뺀 문제는 다시 들어오지 않는다.
 *  · 한도 안이면(같거나 적으면) 고른 것을 그대로 둔다. 한도가 0이면 건드리지 않는다 — '다 씀' 안내 흐름이 맡는다.
 *  · 한도 때문에 뺀 문제는 '처음부터 뺀 것'으로 적는다(web_box_edit 의 changed 로 세지 않음). 직접 그린 박스의 처음 상태는 건드리지 않는다.
 *  · 줄였으면 자동 고르기를 끄고 지금 있는 문제를 '정리됨'에 적는다 — 이어서 쪽을 다시 찾아도 이 선택을 덮지 않고 새 문제만 남은 한도 안에서 넣는다.
 *  · 안내(notice): 줄였으면 새 한도의 안내. 안 줄였으면 지금 한도와 같은 이유·수의 묵은 안내만 남기고 나머지는 거둔다.
 * 줄일 게 없으면 받은 배열을 그대로(같은 객체) 돌려준다.
 */
export function refitToLimit(state: AutoPickState, pages: readonly PageBoxes[], me: LimitInput): { state: AutoPickState; pages: PageBoxes[] } {
  const { max, reason } = pickLimit(me);
  if (max <= 0) return { state, pages: pages as PageBoxes[] };

  let picked = 0;
  for (const page of pages) for (const problem of page.problems) if (problem.included) picked++;

  if (picked <= max) {
    const stillTrue = state.notice && state.notice.reason === reason && state.notice.max === max ? state.notice : null;
    return { state: stillTrue === state.notice ? state : { ...state, notice: stillTrue }, pages: pages as PageBoxes[] };
  }

  let seen = 0;
  const next = pages.map((page) =>
    page.problems.some((problem) => problem.included)
      ? {
          ...page,
          problems: page.problems.map((problem) => {
            if (!problem.included || seen++ < max) return problem;
            return { ...problem, included: false, initialIncluded: problem.manual ? problem.initialIncluded : false };
          }),
        }
      : page,
  );
  return { state: { active: false, notice: { reason, max }, settled: withSettled(state.settled, next) }, pages: next };
}

/**
 * 문제 찾기가 끝났을 때(처음·쪽 다시 찾기·사진 더하기 뒤) 부른다.
 * me 가 null(서버 확인 전)이거나 자동으로 고를 수 없는 상태면 받은 배열을 그대로(같은 객체) 돌려준다.
 */
export function applyAutoPick(state: AutoPickState, pages: PageBoxes[], me: LimitInput | null): { state: AutoPickState; pages: PageBoxes[] } {
  if (!me) return { state, pages };
  if (!state.active) return state.settled ? limitNewProblems(state, state.settled, pages, me) : { state, pages };
  const result = autoPick(pages, me);
  return { state: { active: true, notice: result.notice }, pages: result.pages };
}
