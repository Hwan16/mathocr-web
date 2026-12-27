// 홈의 '넘어가는 중' 잠금(설계서 §4) — 파일을 받으면 첫 번째 것만 받는다. router.push 는 실패를 알려 주지 않으므로
// 10초가 지나도 아직 홈이면 버튼만 다시 풀어 준다. 맡긴 파일은 여기서 건드리지 않는다(늦게 넘어가도 이어지고, 다시 고르면 새것이 대신한다).

export const MOVE_RELEASE_AFTER_MS = 10_000;

export type MoveLock = {
  /** 잠겨 있지 않으면 잠그고 true. 이미 넘어가는 중이면 false */
  lock(): boolean;
  release(): void;
  /** 화면을 떠날 때 — 타이머만 거둔다(사라진 화면의 상태는 건드리지 않는다) */
  dispose(): void;
};

export function createMoveLock(onChange: (moving: boolean) => void): MoveLock {
  let locked = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const dispose = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const release = () => {
    dispose();
    locked = false;
    onChange(false);
  };
  return {
    lock() {
      if (locked) return false;
      locked = true;
      onChange(true);
      timer = setTimeout(release, MOVE_RELEASE_AFTER_MS);
      return true;
    },
    release,
    dispose,
  };
}
