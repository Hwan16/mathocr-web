// '서버에서 지금 상태를 확인하는 중'의 단일 자물쇠 — [AI로 문제 찾기]·[이 쪽 찾기]·[변환하기]·[가입하고 변환하기]가 함께 쓴다.
//
// 이 자물쇠가 없던 때의 문제(12-15 검수 F3):
//  · 로그인 전·서버 확인 전에 [변환하기]를 누르면 /me 확인(몇 초)이 끝날 때까지 화면이 아무 반응이 없고,
//  · 그 사이 연달아 누른 횟수만큼(5번 → 5번) /me 를 다시 불렀다.
// 이제는 확인 하나가 도는 동안 같은 일을 다시 시작하지 않고(조용히 무시), 화면은 이 상태(current)를 읽어
// 누른 버튼에 '확인하는 중' 표시를 하고 다른 행동 버튼을 잠근다. 화면(ConvertApp)은 이 자물쇠를 그대로 따른다.
// 시험: check-lock.test.ts.

/** 무엇을 하려고 확인하는 중인지 — 누른 버튼에 표시를 하려고 구분한다 */
export type Checking = "detect" | "convert" | "page";

export type CheckRun<T> = { started: false } | { started: true; value: T };

export interface CheckLock {
  /** 지금 확인 중인 일(없으면 null) */
  readonly current: Checking | null;
  /**
   * 확인 하나를 시작한다 — 이미 확인 중이면 check 를 부르지 않고 { started: false }(연타를 한 번으로 만든다).
   * check 가 던지면 그대로 던지되 자물쇠는 푼다.
   */
  run<T>(what: Checking, check: () => Promise<T>): Promise<CheckRun<T>>;
  /**
   * 문서가 바뀌었다(새 시험지·뒤로 가기) — 진행 중이던 확인의 '끝났다'가 새 확인의 자물쇠를 풀지 않게 하고 표시를 거둔다.
   * 그 확인의 결과는 부르는 쪽이 문서 번호(generation)로 버린다.
   */
  reset(): void;
}

/** onChange: 확인 중인 일이 바뀔 때(시작 → what, 끝·초기화 → null) 화면 상태를 맞추는 콜백 */
export function createCheckLock(onChange: (current: Checking | null) => void): CheckLock {
  let current: Checking | null = null;
  // 확인마다 새 번호 — reset 뒤에 끝난 옛 확인이 새 확인의 자물쇠를 풀지 못하게 한다
  let epoch = 0;

  return {
    get current() {
      return current;
    },
    async run<T>(what: Checking, check: () => Promise<T>): Promise<CheckRun<T>> {
      if (current !== null) return { started: false };
      const mine = ++epoch;
      current = what;
      onChange(what);
      try {
        return { started: true, value: await check() };
      } finally {
        if (epoch === mine) {
          current = null;
          onChange(null);
        }
      }
    },
    reset() {
      epoch++;
      if (current === null) return;
      current = null;
      onChange(null);
    },
  };
}
