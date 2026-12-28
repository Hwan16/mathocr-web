// /api/web-convert/me 응답 해석(fetchMe) — 계정 번호는 서버가 쿠키로 확인해 준 user_id 에서만 얻는다(N1).
import { test } from "node:test";
import assert from "node:assert/strict";

import { createAccountGuard } from "../../lib/web-convert/browser/account-guard.ts";
import { WEB_FREE_PROBLEM_LIMIT, WEB_MAX_PROBLEMS } from "../../lib/web-convert/limits.ts";
import { fetchMe, limitFreeRemaining, parseUserId, reconcileFreeLimit, type MeState } from "./api.ts";

const USER = "0b6c1a52-7f0e-4c58-9a57-3f6d2f6e1c10";
const OTHER = "9d2e5f10-3c4b-4a6d-8e7f-1a2b3c4d5e6f";

function fakeFetch(replies: Array<{ status: number; body?: unknown } | Error>) {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    const next = replies.shift();
    if (!next) throw new Error("예상하지 못한 요청");
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body ?? {}), { status: next.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { calls, restore: () => void (globalThis.fetch = original) };
}

const body = (patch: Record<string, unknown> = {}) => ({
  logged_in: true,
  credits: 15,
  expires_at: "2027-01-31T00:00:00+09:00",
  expired: false,
  paid: false,
  web_free_limit: 5,
  web_free_remaining: 5,
  enabled: true,
  max_problems: 5,
  ...patch,
});

test("N1: user_id 형식 — UUID 만(소문자로 맞춘다)", () => {
  assert.equal(parseUserId(USER), USER);
  assert.equal(parseUserId(USER.toUpperCase()), USER);
  for (const bad of [undefined, null, "", "user-a", "mock", 123, {}, [], `${USER}x`, ` ${USER}`, USER.replace(/-/g, "")]) {
    assert.equal(parseUserId(bad), null, String(bad));
  }
});

test("N1: me 200 에 user_id 가 있으면 계정 번호로 쓴다", async () => {
  const net = fakeFetch([{ status: 200, body: body({ user_id: USER }) }]);
  try {
    const state = await fetchMe();
    assert.equal(state.status, "ok");
    assert.equal(state.status === "ok" && state.me.user_id, USER);
    assert.equal(state.status === "ok" && state.me.credits, 15);
  } finally {
    net.restore();
  }
});

// 2026-12-28: 비결제 크레딧 16개 이상은 web_free_remaining 이 null 이다 — 열쇠는 있어야 한다(없거나 다른 모양이면 이상한 응답)
test("web_free_remaining: 열쇠가 있고 null 이거나 유한한 숫자면 받는다 — 비결제 16개 이상(null)도 오류가 아니다", async () => {
  const read = async (patch: Record<string, unknown>) => {
    const net = fakeFetch([{ status: 200, body: body({ user_id: USER, ...patch }) }]);
    try {
      return await fetchMe();
    } finally {
      net.restore();
    }
  };
  const many = await read({ credits: 500, web_free_limit: 10, web_free_remaining: null });
  assert.equal(many.status, "ok", "비결제 16개 이상은 결제 회원과 같은 막대를 본다(오류 아님)");
  assert.deepEqual(many.status === "ok" && [many.me.paid, many.me.credits, many.me.web_free_remaining], [false, 500, null]);
  const free = await read({ credits: 12, web_free_limit: 15, web_free_remaining: 12 });
  assert.deepEqual(free.status === "ok" && [free.me.web_free_limit, free.me.web_free_remaining], [15, 12]);
  const paid = await read({ paid: true, web_free_remaining: null });
  assert.deepEqual(paid.status === "ok" && [paid.me.paid, paid.me.web_free_remaining], [true, null]);
  const paidNumber = await read({ paid: true, web_free_remaining: 5 });
  assert.equal(paidNumber.status === "ok" && paidNumber.me.web_free_remaining, null, "결제 회원은 늘 null");
});

test("web_free_limit: 비었거나 0 이하·숫자가 아니면 기본 칸 수(10) — 올리기 카드가 0칸을 그리지 않는다", async () => {
  for (const bad of [undefined, null, 0, -5, "15", {}]) {
    const net = fakeFetch([{ status: 200, body: body({ user_id: USER, web_free_limit: bad, web_free_remaining: 3 }) }]);
    try {
      const state = await fetchMe();
      assert.equal(state.status === "ok" && state.me.web_free_limit, WEB_FREE_PROBLEM_LIMIT, JSON.stringify(bad));
    } finally {
      net.restore();
    }
  }
});

test("web_free_remaining: 열쇠가 없거나 다른 모양이면 error — 값을 지어내지 않는다(결제 회원도)", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  for (const paid of [false, true]) {
    for (const bad of ["5", "", true, {}, [], [5]]) bodies.push(body({ paid, web_free_remaining: bad }));
    const omitted = body({ paid }) as Record<string, unknown>;
    delete omitted.web_free_remaining;
    bodies.push(omitted);
  }
  for (const reply of bodies) {
    const net = fakeFetch([{ status: 200, body: reply }]);
    try {
      assert.deepEqual(await fetchMe(), { status: "error" }, JSON.stringify(reply));
    } finally {
      net.restore();
    }
  }
});

test("N1: me 200 인데 user_id 가 없거나 형식이 틀리면 '로그인은 했지만 계정 확인 안 됨'(user_id: null) — fail-closed", async () => {
  for (const bad of [undefined, null, "", "not-a-uuid", 42, "mock-user-a"]) {
    const net = fakeFetch([{ status: 200, body: body(bad === undefined ? {} : { user_id: bad }) }]);
    try {
      const state = await fetchMe();
      assert.equal(state.status, "ok", String(bad));
      assert.equal(state.status === "ok" && state.me.user_id, null, String(bad));
    } finally {
      net.restore();
    }
  }
});

test("N1: 401 은 로그아웃, 5xx·네트워크 오류는 error — 계정 번호는 없다", async () => {
  const net = fakeFetch([{ status: 401, body: { logged_in: false, enabled: true } }, { status: 500 }, new TypeError("network")]);
  try {
    assert.deepEqual(await fetchMe(), { status: "logged_out", enabled: true });
    assert.deepEqual(await fetchMe(), { status: "error" });
    assert.deepEqual(await fetchMe(), { status: "error" });
  } finally {
    net.restore();
  }
});

test("max_problems: 서버가 주면 그 값, 빠뜨렸거나 숫자가 아니면 화면 기본값은 WEB_MAX_PROBLEMS(30) — 한 번에 고를 수 있는 수가 5 로 되돌아가지 않는다", async () => {
  assert.equal(WEB_MAX_PROBLEMS, 30);
  const maxOf = async (patch: Record<string, unknown>, omit = false) => {
    const reply = body({ user_id: USER, ...patch });
    if (omit) delete (reply as Record<string, unknown>).max_problems;
    const net = fakeFetch([{ status: 200, body: reply }]);
    try {
      const state = await fetchMe();
      assert.equal(state.status, "ok");
      return state.status === "ok" ? state.me.max_problems : null;
    } finally {
      net.restore();
    }
  };
  assert.equal(await maxOf({ max_problems: 12 }), 12, "서버 값 우선");
  assert.equal(await maxOf({}, true), WEB_MAX_PROBLEMS, "서버가 빠뜨림");
  assert.equal(await maxOf({ max_problems: null }), WEB_MAX_PROBLEMS, "null");
  assert.equal(await maxOf({ max_problems: "30" }), WEB_MAX_PROBLEMS, "숫자가 아님");
  assert.equal(await maxOf({ max_problems: 0 }), 0, "0 은 서버가 정한 값(다 쓴 상태) — 기본값으로 바꾸지 않는다");
});

test("N1: 계정 번호를 브라우저 세션(getSession)에서 얻지 않는다 — account.ts 는 로그아웃·바뀜을 알아채는 용도뿐", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./ConvertApp.tsx", import.meta.url), "utf8");
  // 계정 번호(accountRef·trustedAccount)를 정하는 자리에 currentAccountId 의 값을 넣지 않는다
  assert.equal(/noticeAccount\(\s*await\s+currentAccountId/.test(source), false);
  assert.equal(/accountRef\.current\s*=\s*(?:await\s+)?currentAccountId/.test(source), false);
});

test("D-3: 새 시험지는 mayStoreUpload 로 보관 여부를 정한다 — 화면이 저장소에 직접 쓰지 않는다(saveNewSession 직접 호출 금지)", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./ConvertApp.tsx", import.meta.url), "utf8");
  // 정규식 대신 글자 그대로 찾는다 — 이스케이프(\b 등)가 실제 제어문자로 들어가 검사가 죽어 있던 적이 있다
  assert.equal(source.includes("saveNewSession("), false, "saveNewSession 을 직접 부르면 계정 번호 없는 로그인 상태에서도 저장된다");
  assert.ok(source.includes("await createSession("), "새 시험지는 createSession 으로 만든다");
  assert.match(
    source,
    /mayStoreUpload\(\s*guard\.me\(\)\?\.status\s*,\s*accountId\s*,\s*browserAccount\s*\)/,
    "서버 상태(ok·logged_out·error)와 쿠키 로그인 상태를 그대로 넘긴다 — 'ok 인가' 불리언으로 줄이면 error 가 비로그인처럼 취급된다",
  );
  assert.ok(source.includes("next.files, { store })"), "보관 여부(store)를 createSession 에 넘긴다");
});

test("D-3(쿠키): 업로드할 때 브라우저 쿠키의 로그인 상태를 실제로 읽어 넘긴다 — 서버가 인증 장애로 401 을 줘도 쿠키에 세션이 있으면 저장하지 않는다", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./ConvertApp.tsx", import.meta.url), "utf8");
  // 쿠키 상태는 저장 여부를 정하는 데에만 쓴다 — 계정 번호(accountId)는 여전히 서버 user_id 에서만 얻는다
  // 쿠키 읽기는 browserAccountForStore 를 거친다 — 서버가 '로그아웃'이라 했을 때만 읽고, 제한 시간 안에 못 읽으면 '모름'
  assert.match(
    source,
    /const browserAccount = await browserAccountForStore\(\s*guard\.me\(\)\?\.status\s*,\s*currentAccountId\s*\)/,
    "handleFiles 가 서버 상태와 함께 browserAccountForStore 로 쿠키 상태를 읽는다",
  );
  assert.equal(source.includes("await currentAccountId()"), false, "쿠키를 곧바로 기다리지 않는다 — 인증 서버가 안 닿으면 업로드가 오래 멈춘다");
  assert.match(source, /const accountId = trustedAccount\(\)/, "계정 번호는 서버가 확인한 것(trusted)에서");
  // 쿠키를 읽는 자리가 mayStoreUpload 호출보다 앞에 있다(읽은 값을 쓴다)
  assert.ok(source.indexOf("const browserAccount = await browserAccountForStore(") < source.indexOf("mayStoreUpload("), "쿠키를 읽은 뒤에 판정한다");
});

test("D-5: 올리기 화면으로 돌아갈 때 파일 없는 세션(메모리로만 둔 시험지)은 카드로 두지 않는다 — resumableSession", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./ConvertApp.tsx", import.meta.url), "utf8");
  const start = source.indexOf("function backToUpload()");
  const end = source.indexOf("function newDocument()");
  assert.ok(start > 0 && end > start, "backToUpload 를 찾지 못함");
  const body = source.slice(start, end);
  assert.ok(body.includes("resumableSession(sessionRef.current)"), "backToUpload 가 resumableSession 으로 카드 후보를 거른다");
  assert.equal(body.includes("setResume(sessionRef.current)"), false, "세션을 그대로 카드로 올리면 메모리 세션의 [이어서 하기]가 빈 파일 오류가 된다");
});

test("src 의 시험 파일에 눈에 안 보이는 제어문자가 없다 — 정규식·문자열의 이스케이프가 깨져 검사가 죽는 것을 막는다", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const files = readdirSync(root, { recursive: true }).map(String).filter((file) => file.endsWith(".test.ts") || file.endsWith(".test.tsx"));
  assert.ok(files.length > 20, `시험 파일을 찾지 못함(${files.length}개)`);
  for (const file of files) {
    const text = readFileSync(`${root}${file}`, "utf8");
    for (const [index, line] of text.split("\n").entries()) {
      // 탭(9)·줄바꿈(10)·캐리지리턴(13)만 허용
      const bad = [...line].find((ch) => {
        const code = ch.charCodeAt(0);
        return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127;
      });
      assert.equal(bad, undefined, `${file}:${index + 1} 제어문자(코드 ${bad?.charCodeAt(0)})`);
    }
  }
});

test("C-2: start 가 거절하며 알려 준 남은 무료 수가 /me 보다 적으면 그 값으로 낮춘다 — 같은 거절이 되풀이되지 않게(많거나 같으면·결제 회원·로그아웃은 그대로)", () => {
  const state = (patch: Record<string, unknown> = {}): MeState => ({
    status: "ok",
    me: {
      logged_in: true,
      user_id: USER,
      credits: 15,
      expires_at: null,
      expired: false,
      paid: false,
      web_free_limit: 5,
      web_free_remaining: 5,
      enabled: true,
      max_problems: 5,
      web_converted: false,
      app_converted: false,
      ...patch,
    },
  });
  const lowered = limitFreeRemaining(state(), 2);
  assert.equal(lowered.status === "ok" && lowered.me.web_free_remaining, 2);
  assert.equal(lowered.status === "ok" && lowered.me.credits, 15, "다른 값은 건드리지 않는다");
  const zero = limitFreeRemaining(state(), 0);
  assert.equal(zero.status === "ok" && zero.me.web_free_remaining, 0);
  const negative = limitFreeRemaining(state(), -3);
  assert.equal(negative.status === "ok" && negative.me.web_free_remaining, 0, "음수는 0");
  for (const same of [state({ web_free_remaining: 2 }), state({ web_free_remaining: 1 }), state({ paid: true, web_free_remaining: null }), state({ web_free_remaining: null })]) {
    assert.equal(limitFreeRemaining(same, 2), same, "그대로(같은 객체)");
  }
  const out: MeState = { status: "logged_out", enabled: true };
  assert.equal(limitFreeRemaining(out, 2), out);
  assert.deepEqual(limitFreeRemaining({ status: "error" }, 2), { status: "error" });
});

// ------------------------------------------------------------------ 402 뒤 /me 맞추기(reconcileFreeLimit) — 계정이 바뀌면 앞 계정의 숫자를 쓰지 않는다

const meOf = (userId: string | null, remaining: number | null = 5, patch: Record<string, unknown> = {}): MeState => ({
  status: "ok",
  me: {
    logged_in: true,
    user_id: userId,
    credits: 15,
    expires_at: null,
    expired: false,
    paid: remaining === null,
    web_free_limit: 5,
    web_free_remaining: remaining,
    enabled: true,
    max_problems: 5,
    web_converted: false,
    app_converted: false,
    ...patch,
  },
});
const LOGGED_OUT: MeState = { status: "logged_out", enabled: true };

function realGuard(
  fetches: Array<MeState | Promise<MeState>>,
  options: { browserAccount?: () => Promise<string | null | undefined>; purgeGate?: () => Promise<void> } = {},
) {
  const shown: MeState[] = [];
  /** 컨트롤러가 정리·버리기를 한 순서 — 'forget' · 'deleteAll' · 'purge:<계정>' */
  const log: string[] = [];
  const queue = [...fetches];
  const guard = createAccountGuard<MeState>({
    fetchMe: async () => (await queue.shift()) ?? { status: "error" },
    browserAccount: options.browserAccount ?? (async () => undefined),
    readSignOutStamp: () => null,
    purgeForeign: async (id) => {
      log.push(`purge:${id}`);
      await options.purgeGate?.();
      return "clean";
    },
    deleteAll: async () => void log.push("deleteAll"),
    wipeAll: async () => true,
    forgetEverything: () => void log.push("forget"),
    setMe: (state) => void shown.push(state),
    loggedOutState: LOGGED_OUT,
  });
  return { guard, shown, log };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** 이미 시작된 비동기 일들이 돌아가게 한 바퀴 양보한다 */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const remainingOf = (state: MeState | null) => (state?.status === "ok" ? state.me.web_free_remaining : "not-ok");

test("C-2: 402 뒤 같은 계정이면 /me 를 새로 받아 start 가 알려 준 남은 수로 화면 상태를 낮춘다", async () => {
  const { guard, shown } = realGuard([meOf(USER, 5), meOf(USER, 5)]);
  await guard.refresh(); // 열었을 때 5 로 보이던 계정
  await reconcileFreeLimit(guard, 2);
  assert.equal(remainingOf(guard.me()), 2);
  assert.equal(remainingOf(shown.at(-1) ?? null), 2, "화면 상태(setMe)도 낮아진다");
});

test("C-2: 402 를 받은 뒤 /me 를 받는 사이에 계정이 바뀌면 앞 계정이 받은 남은 수로 새 계정의 숫자를 낮추지 않는다", async () => {
  const { guard, shown } = realGuard([meOf(USER, 5), meOf(OTHER, 5)]);
  await guard.refresh(); // USER 로 변환을 시작했고 402(남은 2)를 받았다
  await reconcileFreeLimit(guard, 2); // 그 사이 같은 브라우저에 OTHER 가 로그인했다 — 새 /me 는 OTHER
  assert.equal(guard.trusted(), OTHER);
  assert.equal(remainingOf(guard.me()), 5, "OTHER 의 숫자는 그대로");
  assert.ok(shown.every((state) => state.status !== "ok" || state.me.user_id !== OTHER || state.me.web_free_remaining === 5), "OTHER 의 낮춘 상태가 화면에 나간 적이 없다");
});

test("C-2: epoch 가 안 바뀌었어도 /me 가 다른 계정의 번호를 주면 낮추지 않는다 — 번호 비교가 자기 몫을 한다", async () => {
  // 진짜 컨트롤러는 계정이 바뀌면 epoch 도 올리므로, 번호 비교만 따로 보려고 가짜 컨트롤러를 쓴다
  const calls: MeState[] = [];
  const stub = {
    trusted: () => USER,
    epoch: () => 1,
    refresh: async () => meOf(OTHER, 5),
    adjustMe: (_from: MeState, next: MeState) => {
      calls.push(next);
      return true;
    },
  };
  await reconcileFreeLimit(stub, 2);
  assert.deepEqual(calls, [], "다른 계정의 숫자를 낮춘 상태가 나가면 안 된다");
  // 대조: 같은 번호면 낮춘다
  stub.refresh = async () => meOf(USER, 5);
  await reconcileFreeLimit(stub, 2);
  assert.equal(calls.length, 1);
  assert.equal(remainingOf(calls[0]), 2);
});

test("C-2: 계정 번호를 모르는(번호 없는 로그인) 상태에서는 낮추지 않는다", async () => {
  const { guard } = realGuard([meOf(null, 5), meOf(null, 5)]);
  await guard.refresh();
  await reconcileFreeLimit(guard, 2);
  assert.equal(remainingOf(guard.me()), 5);
});

test("C-2: /me 를 받는 사이에 로그아웃을 알게 되면(setMe) 낮추지 않고 로그아웃 상태가 남는다", async () => {
  let release!: (state: MeState) => void;
  const pending = new Promise<MeState>((resolve) => (release = resolve));
  const { guard } = realGuard([meOf(USER, 5), pending]);
  await guard.refresh();
  const done = reconcileFreeLimit(guard, 2);
  guard.setMe(LOGGED_OUT);
  release(meOf(USER, 5));
  await done;
  assert.equal(guard.me(), LOGGED_OUT);
});

test("C-2: 낮출 게 없으면(남은 수가 같거나 많음·결제 회원) 화면 상태를 다시 쓰지 않는다", async () => {
  const { guard, shown } = realGuard([meOf(USER, 1), meOf(USER, 1)]);
  await guard.refresh();
  const before = shown.length;
  await reconcileFreeLimit(guard, 2);
  assert.equal(remainingOf(guard.me()), 1);
  // /me 를 새로 받은 것(1회)만 반영되고, 낮추기 위한 추가 setMe 는 없다
  assert.equal(shown.length, before + 1);
  const paid = realGuard([meOf(USER, null), meOf(USER, null)]);
  await paid.guard.refresh();
  await reconcileFreeLimit(paid.guard, 0);
  assert.equal(remainingOf(paid.guard.me()), null);
});

test("C-2(순서 ①~⑤): 402 뒤 맞추기(/me #2)와 탭 복귀 확인(/me #3)이 겹쳐도, 나중에 보낸 /me 가 다른 계정이면 그 계정으로 바뀐다 — 낮춘 상태가 새 답보다 앞서지 않는다", async () => {
  let cookie: string | null | undefined = USER;
  const second = deferred<MeState>();
  const third = deferred<MeState>();
  const { guard, log } = realGuard([meOf(USER, 5), second.promise, third.promise], { browserAccount: async () => cookie });
  await guard.refresh(); // ① USER 가 확인됐다
  const reconciling = reconcileFreeLimit(guard, 2); // ② start 가 402(남은 2) → /me #2 를 보낸다
  cookie = OTHER; // ③ 탭으로 돌아왔는데 쿠키는 OTHER 로 바뀌어 있다
  const returning = guard.visible(); //   → /me #3 을 보낸다
  await flush();
  second.resolve(meOf(USER, 5)); // ④ #2 의 답(USER) — 먼저 도착: 적용 + 남은 수를 2 로 낮춤
  await flush();
  assert.equal(guard.trusted(), null, "#3 이 끝나기 전에는 번호를 믿지 않는다(확인 중)");
  const before = log.length;
  third.resolve(meOf(OTHER, 5)); // ⑤ #3 의 답(OTHER) — 나중에 보낸 답이 뒤늦게 도착
  await Promise.all([reconciling, returning]);
  assert.equal(guard.trusted(), OTHER, "서버가 확인한 나중 답의 계정이 끝 상태");
  assert.equal(remainingOf(guard.me()), 5, "OTHER 의 숫자는 그대로 — USER 가 받은 2 로 낮추지 않는다");
  assert.deepEqual(log.slice(before), ["forget", "deleteAll", `purge:${OTHER}`], "계정 바뀜 처리(버리기 → 저장소 비우기 → 새 계정 정리)가 돌았다");
});

test("C-2(순서): 나중에 보낸 /me(OTHER)의 답이 먼저 오고 맞추기의 옛 답(USER)이 뒤늦게 와도 OTHER 로 남는다 — 되돌아가지 않는다", async () => {
  let cookie: string | null | undefined = USER;
  const second = deferred<MeState>();
  const third = deferred<MeState>();
  const { guard, log } = realGuard([meOf(USER, 5), second.promise, third.promise], { browserAccount: async () => cookie });
  await guard.refresh();
  const reconciling = reconcileFreeLimit(guard, 2);
  cookie = OTHER;
  const returning = guard.visible();
  await flush();
  third.resolve(meOf(OTHER, 5)); // 나중에 보낸 답이 먼저 도착
  await returning;
  const before = log.length;
  second.resolve(meOf(USER, 5)); // 먼저 보낸 옛 답이 뒤늦게 도착
  await reconciling;
  assert.equal(guard.trusted(), OTHER);
  assert.equal(remainingOf(guard.me()), 5);
  assert.deepEqual(log.slice(before), [], "옛 답으로는 아무것도 다시 하지 않는다");
});

test("C-2: /me 를 받은 뒤 정리(purgeForeign)를 기다리는 사이에 화면이 로그아웃을 알게 되면 낮춘 상태로 덮지 않는다 — '받은 그 상태'일 때만 낮춘다", async () => {
  const held = deferred<void>();
  let holding = false;
  const { guard, shown } = realGuard([meOf(USER, 5), meOf(USER, 5)], { purgeGate: () => (holding ? held.promise : Promise.resolve()) });
  await guard.refresh();
  holding = true;
  const reconciling = reconcileFreeLimit(guard, 2); // /me 를 받고 정리를 기다리는 중
  await flush();
  assert.equal(remainingOf(guard.me()), 5, "정리가 끝나기 전에는 아직 낮추지 않았다");
  guard.setMe(LOGGED_OUT); // 그 사이 화면이 로그아웃을 직접 알았다
  held.resolve();
  await reconciling;
  assert.equal(guard.me(), LOGGED_OUT, "더 나중의 상태가 낮춘 상태에 덮이지 않는다");
  assert.equal(guard.trusted(), null);
  assert.ok(
    shown.every((state) => state.status !== "ok" || state.me.web_free_remaining === 5),
    "낮춘 상태가 화면에 나간 적이 없다",
  );
});

test("C-2: 정리를 기다리는 사이에 더 나중에 보낸 /me 의 새 답이 적용되면 낮춘 상태로 덮지 않는다", async () => {
  const held = deferred<void>();
  let holding = false;
  const { guard, shown } = realGuard([meOf(USER, 5), meOf(USER, 5), meOf(USER, 4)], { purgeGate: () => (holding ? held.promise : Promise.resolve()) });
  await guard.refresh();
  holding = true;
  const reconciling = reconcileFreeLimit(guard, 2);
  await flush();
  const newer = guard.refresh(); // 정리를 기다리는 사이에 더 나중에 보낸 /me 가 새 숫자(4)를 받아 적용됐다
  await flush();
  assert.equal(remainingOf(guard.me()), 4);
  held.resolve();
  await Promise.all([reconciling, newer]);
  assert.equal(remainingOf(guard.me()), 4, "나중의 새 답(4)이 옛 답에서 만든 낮춘 상태(2)에 덮이지 않는다");
  assert.equal(remainingOf(shown.at(-1) ?? null), 4);
});

test("C-2(화면 연결): start 402 처리가 reconcileFreeLimit 으로 /me 를 맞춘다 — 이 줄을 지우면 같은 거절이 되풀이된다", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./ConvertApp.tsx", import.meta.url), "utf8");
  const start = source.indexOf('error.kind === "free_limit"');
  assert.ok(start > 0, "free_limit 분기를 찾지 못함");
  const branch = source.slice(start, start + 900);
  assert.ok(branch.includes("reconcileFreeLimit(guard, error.remaining)"), "free_limit 분기에서 reconcileFreeLimit(guard, error.remaining) 를 부른다");
  assert.equal(branch.includes("limitFreeRemaining("), false, "계정 확인 없이 limitFreeRemaining 을 바로 쓰지 않는다");
});
