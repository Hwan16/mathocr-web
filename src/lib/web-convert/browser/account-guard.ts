// 변환 화면이 '지금 누가 로그인해 있는지'를 지키는 컨트롤러(공용 PC 대비, 관문 3 재검증 N1·N2·N4).
// 화면(ConvertApp)은 이것을 부르기만 하고, 판단은 여기서 한다 — Node 시험으로 잠그기 위해 DOM·React 없이 짠다.
//
// 지키는 약속:
//  · 계정 번호는 서버가 쿠키로 확인한 user_id(/api/web-convert/me)에서만 얻는다. 브라우저 쿠키(getSession)는 서버에서
//    무효화된 세션의 앞사람 번호를 돌려주거나, 만료 토큰 갱신이 막히면 아예 못 읽는다. 쿠키는 '로그아웃했다·계정이 바뀐 듯하다'를
//    알아채는 데만 쓰고, 알아챈 뒤에는 서버에 다시 확인한다.
//  · 서버가 로그인은 확인했는데 번호를 주지 않으면(옛 서버·오류) '계정 확인 안 됨' — trusted() 는 null 이다(fail-closed).
//  · 서버가 확인한 계정이 앞사람과 다르면 열려 있던 것을 버리고 저장소의 앞사람 흔적을 모두 지운다.
//  · 서버가 확인한 계정이 생기면(어떤 화면 분기든) 저장소에 남은 남의 시험지·결과를 즉시 지운다.
//  · 서버 상태(meRef)와 화면 상태(setMe)는 항상 같이 바뀐다(N4).
//  · 묻는 사이에 로그아웃·계정 바뀜이 지나갔으면 옛 답을 화면에도, 호출한 쪽에도 주지 않는다 — 지금의 상태를 돌려준다(D-2).
//  · 같은 계정 안에서도 먼저 보낸 /me 의 답이 늦게 오면 나중에 보낸 답(또는 화면이 직접 안 더 나중의 사실)을 덮지 않는다 — 보낸 순번으로 가린다.
//    단 서버가 '다른 계정'을 확인해 준 답은 순번이 밀려도 버리지 않는다(서버 답 중 가장 나중에 보낸 것이면) — 계정 바뀜 처리가 돈다.
//  · 받은 상태를 손질만 하는 쪽(adjustMe — 402 뒤 남은 수 낮추기)은 순번을 올리지 않는다 — 이미 보낸 더 나중의 /me 답을 밀어내지 않게.
//  · 탭 복귀 때 쿠키 계정이 달라 보이는데 서버가 계정을 확인해 주지 못하면(오류·로그아웃·번호 없음) 화면·메모리의 것만 버린다(D-1).

import { signedOutSince } from "./sign-out.ts";
import type { PurgeResult } from "./shared-pc.ts";

/** 서버의 로그인 확인 결과 — 화면의 MeState 가 이 모양을 만족한다 */
export type LoginState =
  | { status: "ok"; me: { user_id: string | null } }
  | { status: "logged_out" }
  | { status: "error" };

export interface AccountGuardDeps<S extends LoginState> {
  /** 서버에 로그인을 묻는다(/api/web-convert/me) */
  fetchMe(): Promise<S>;
  /**
   * 브라우저(쿠키)가 아는 로그인 — 계정 번호를 정하는 데 쓰지 않는다. null = 로그인 정보가 없어졌다, undefined = 모른다(읽기 실패).
   */
  browserAccount(): Promise<string | null | undefined>;
  /** 마지막 '로그아웃 표시'(localStorage) */
  readSignOutStamp(): string | null;
  /** 서버가 확인한 계정과 다른 주인의 보관분을 지운다 */
  purgeForeign(accountId: string): Promise<PurgeResult>;
  /** 저장소의 시험지·결과를 모두 지운다(계정이 바뀌었을 때) */
  deleteAll(): Promise<void>;
  /** 저장소를 통째로 비운다(읽지 못해 남의 흔적을 가려내지 못할 때). 지웠으면 true */
  wipeAll(): Promise<boolean>;
  /** 화면·메모리에 열린 시험지·변환·안내를 모두 버린다 */
  forgetEverything(): void;
  /** 화면의 서버 상태를 바꾼다 */
  setMe(state: S): void;
  /** 로그아웃으로 본 화면 상태 */
  loggedOutState: S;
}

export interface AccountGuard<S extends LoginState> {
  /** 서버가 마지막으로 알려 준 로그인 상태 */
  me(): S | null;
  /**
   * 지금 믿을 수 있는 계정 번호 — 서버가 로그인과 번호를 확인한 상태에서만. 아니면 null(주인 없음 취급).
   * 쿠키 계정이 바뀐 듯해 서버에 다시 확인하는 동안에도 null 이다.
   */
  trusted(): string | null;
  /** 로그아웃·계정 바뀜으로 모두 버린 횟수 — 비동기 일이 끝났을 때 그 사이 버려졌는지 본다 */
  epoch(): number;
  /** 저장소를 읽지 못해 남의 보관분을 가려내지 못했다 — 이 화면에서는 보관분을 보이지 않는다(N7) */
  storageUnverified(): boolean;
  /** 서버 상태를 알려 준다(화면과 같이 바뀐다). 서버 응답이 아니라 화면이 직접 아는 로그아웃(401) 등에도 쓴다 */
  setMe(state: S): void;
  /**
   * 받아 둔 서버 상태(current)를 손질한 것(next)으로 바꾼다 — 화면과 같이. 지금 상태가 아직 current 일 때만 바꾸고 true,
   * 그 사이 더 나중의 상태가 적용됐으면 아무것도 하지 않고 false. setMe 와 달리 '보낸 순번'을 올리지 않는다:
   * 손질한 상태는 새 사실이 아니라 받은 답의 변형이라, 이미 보낸 더 나중의 /me 답을 밀어내면 안 된다.
   */
  adjustMe(current: S, next: S): boolean;
  /**
   * 서버에 다시 묻는다. onlyOk: 실패·로그아웃 응답으로는 화면 상태를 바꾸지 않는다(남은 크레딧만 새로 받을 때).
   * 묻는 사이에 로그아웃·계정 바뀜이 지나갔으면 늦게 온 답이 아니라 지금의 상태(없으면 로그아웃 상태)를 돌려준다.
   */
  refresh(options?: { onlyOk?: boolean }): Promise<S>;
  /** 로그아웃 신호를 받았다(다른 탭·같은 탭) */
  loggedOut(): void;
  /** 화면이 다시 보이게 됐다 */
  visible(): Promise<void>;
}

export function createAccountGuard<S extends LoginState>(deps: AccountGuardDeps<S>): AccountGuard<S> {
  let me: S | null = null;
  /** 서버가 마지막으로 확인한 계정 — 바뀌면 열려 있던 것을 버린다. 로그아웃·오류를 지나도 기억한다(같은 사람이 다시 로그인하면 보관분을 되살린다) */
  let account: string | null = null;
  let epoch = 0;
  /** 마지막으로 본 로그아웃 표시 */
  let stamp: string | null = deps.readSignOutStamp();
  let verifying = false;
  let unverified = false;
  /**
   * /me 응답 순서 — 같은 epoch 안에서 먼저 보낸 답이 늦게 도착해 나중에 보낸 새 답(또는 화면이 직접 안 더 나중의 사실)을 덮지 않게 한다.
   * order: 보낸 순번(요청을 보낼 때·setMe·loggedOut 때 올린다), appliedOrder: 지금 화면 상태가 나온 가장 나중의 순번.
   * 답이 도착했을 때 그 요청의 순번이 appliedOrder 보다 작으면(더 나중의 것이 이미 적용됨) 버린다.
   * answeredOrder: 서버 답으로 적용한 가장 나중의 순번(setMe·loggedOut 은 서버 답이 아니라 포함하지 않는다).
   * 서버가 다른 계정을 확인해 준 답은 appliedOrder 가 아니라 이것과 견준다 — 화면이 안 사실(401 등)이 서버의 계정 확인을 가리지 못하게.
   */
  let order = 0;
  let appliedOrder = 0;
  let answeredOrder = 0;

  const forget = () => {
    epoch++;
    account = null;
    deps.forgetEverything();
  };

  const apply = (state: S) => {
    me = state;
    deps.setMe(state);
  };

  /** 서버가 확인한 계정을 알았을 때 */
  async function notice(id: string | null): Promise<void> {
    if (!id) return;
    const previous = account;
    if (previous && previous !== id) {
      forget();
      const mine = epoch;
      await deps.deleteAll();
      // 지우는 사이에 로그아웃 등이 지나갔으면 이 계정을 기억하지 않는다
      if (mine !== epoch) return;
    }
    const mine = epoch;
    account = id;
    const result = await deps.purgeForeign(id);
    if (mine !== epoch) return;
    if (result === "unknown") {
      // 저장소를 못 읽어 남의 흔적이 있는지 모른다 — 보이지 않게 하고 통째로 비운다(못 지우면 다음에 열 때 마저)
      unverified = !(await deps.wipeAll());
    } else {
      unverified = false;
    }
  }

  /** 탭이 다시 보일 때 — 쿠키의 계정이 아는 계정과 다른 듯하면 서버에 다시 확인한다 */
  async function checkBrowserAccount(): Promise<void> {
    if (!account) return;
    const mine = epoch;
    const local = await deps.browserAccount();
    if (mine !== epoch) return;
    // 쿠키에 로그인 정보가 없어졌다 = 로그아웃(또는 세션 끝) — 화면·메모리의 시험지를 비운다.
    // 저장소는 지우지 않는다(로그아웃은 그 경로가 이미 지웠고, 세션만 끝난 본인은 다시 로그인하면 이어 갈 수 있다).
    if (local === null) {
      guard.loggedOut();
      return;
    }
    // 서버가 준 번호(소문자 UUID)와 쿠키의 번호는 대소문자만 달라도 같은 계정이다
    if (!local || local.toLowerCase() === account.toLowerCase()) return;
    // 쿠키의 계정이 바뀐 듯하다 — 번호를 쿠키에서 받지 않고 서버에 다시 확인한다. 확인될 때까지는 계정을 믿지 않는다(N4)
    verifying = true;
    try {
      const state = await guard.refresh();
      // 확인하는 사이에 로그아웃·계정 바뀜이 지나갔으면 그때 이미 버렸다(다른 계정이 확인된 경우도 refresh 가 버렸다)
      if (mine !== epoch) return;
      // 서버가 계정을 확인해 주지 못했다(오류·로그아웃·번호 없음) — 쿠키는 다른 사람이라는데 앞사람의 시험지·결과가 화면에 남으면 안 된다.
      // 화면·메모리의 것만 버린다(저장소는 그대로: 쿠키가 비었을 때와 같은 정책). 서버 상태는 refresh 가 이미 화면에 알렸다.
      if (state.status !== "ok" || !state.me.user_id) forget();
    } finally {
      verifying = false;
    }
  }

  let checking: Promise<void> | null = null;

  const guard: AccountGuard<S> = {
    me: () => me,
    trusted: () => (!verifying && me?.status === "ok" ? me.me.user_id : null),
    epoch: () => epoch,
    storageUnverified: () => unverified,
    setMe(state) {
      // 화면이 직접 안 사실(start 의 401 등)은 이보다 먼저 보낸 /me 의 답보다 나중의 것이다
      appliedOrder = ++order;
      apply(state);
    },
    adjustMe(current, next) {
      // 받아 둔 상태가 이미 더 나중의 상태로 바뀌었으면 손질한 것으로 덮지 않는다
      if (me !== current) return false;
      apply(next);
      return true;
    },
    async refresh(options = {}) {
      const mine = epoch;
      const seq = ++order;
      const state = await deps.fetchMe();
      // 묻는 사이에 로그아웃·계정 바뀜이 지나갔으면 옛 답으로 화면을 되돌리지 않는다.
      // 호출한 쪽(첫 열기의 화면 분기 등)에도 옛 답을 주지 않고 지금의 상태를 준다 — 안 그러면 로그아웃한 화면 아래에
      // 앞사람의 상태('웹 무료를 다 썼어요' 등)로 분기한다. 상태가 아직 없던 때의 버림은 로그아웃뿐이다.
      if (mine !== epoch) return me ?? deps.loggedOutState;
      // 같은 epoch 안에서도 더 나중에 보낸 답이 이미 적용됐으면(순서가 뒤집혀 늦게 도착) 이 옛 답은 쓰지 않는다.
      // 단 서버가 지금 아는 계정과 '다른 계정'을 확인해 준 답은, 서버 답 중 가장 나중에 보낸 것이면 버리지 않는다 —
      // 버리면 계정이 바뀐 걸 놓쳐 앞사람의 보관분·화면이 남는다. (이미 더 나중의 서버 답이 적용됐다면 그쪽이 사실이라 버린다)
      if (seq < appliedOrder) {
        const confirmsOtherAccount = state.status === "ok" && !!state.me.user_id && account !== null && state.me.user_id !== account;
        if (!(confirmsOtherAccount && seq > answeredOrder)) return me ?? state;
      }
      if (options.onlyOk && state.status !== "ok") return state;
      appliedOrder = Math.max(appliedOrder, seq);
      answeredOrder = seq;
      apply(state);
      if (state.status === "ok") await notice(state.me.user_id);
      return state;
    },
    loggedOut() {
      // 이 신호를 이미 받았다고 표시해 둔다 — 안 그러면 같은 탭에서 다음 사람이 로그인·업로드한 뒤 탭을 다녀올 때
      // 옛 표시와 달라 보여 정상 작업을 비운다(N2)
      stamp = deps.readSignOutStamp();
      forget();
      appliedOrder = ++order;
      apply(deps.loggedOutState);
    },
    visible() {
      // 탭이 숨어 있는 사이에 어디선가 로그아웃했으면(알림을 못 받았어도 표시가 남는다) 화면의 시험지를 비운다
      const current = deps.readSignOutStamp();
      if (signedOutSince(stamp, current)) {
        guard.loggedOut();
        return Promise.resolve();
      }
      // 확인 중에 또 돌아왔으면(탭을 빠르게 오간 경우) 같은 확인을 기다린다 — 서버에 한 번만 묻는다
      if (checking) return checking;
      checking = checkBrowserAccount().finally(() => {
        checking = null;
      });
      return checking;
    },
  };
  return guard;
}
