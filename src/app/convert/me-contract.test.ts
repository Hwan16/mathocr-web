// 서버 /api/web-convert/me 의 '실제 응답'과 화면 해석기(api.ts fetchMe·parseUserId)가 맞물리는지 — 계약 시험.
//
// 서버 라우트를 가짜 세계(world.ts: DB·Redis·쿠키 로그인)에서 진짜로 실행하고, 그 JSON 을 그대로 화면 해석기에 넣는다.
// 서버가 응답 필드를 바꾸거나 화면의 Me 타입이 어긋나면 여기서 깨진다(합치기 실수·한쪽만 고친 경우를 잡는 자리).
// 서버·화면 어느 쪽을 고쳤든 이 시험을 돌린다(package.json: test:webconvert-server·test:webconvert-ui 둘 다 포함).

import test, { afterEach, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

import { installWorld, request, seedUser, signIn, world } from "../../lib/web-convert/server/test-support/world.ts";
import { fetchMe, parseUserId, type Me, type MeState } from "./api.ts";

register("../../lib/web-convert/server/test-support/loader.mjs", import.meta.url);

const { GET: meGET } = await import("../api/web-convert/me/route.ts");
const { installWebConvertMock } = await import("./dev-mock.ts");

/**
 * 화면 Me 타입의 모든 필드. Me 에 필드를 더하거나 빼면 여기서 타입 오류가 난다(satisfies) —
 * 그러면 이 목록을 고치고, 서버가 그 필드를 같은 이름으로 주는지 아래 시험이 확인한다.
 */
const ME_KEYS = {
  logged_in: true,
  user_id: true,
  credits: true,
  expires_at: true,
  expired: true,
  paid: true,
  web_free_limit: true,
  web_free_remaining: true,
  file_box: true,
  enabled: true,
  max_problems: true,
  web_converted: true,
  app_converted: true,
} satisfies Record<keyof Me, true>;
const SORTED_ME_KEYS = Object.keys(ME_KEYS).sort();

type Raw = { status: number; text: string; headers: Headers; json: Record<string, unknown> | null };

const parse = (text: string): Record<string, unknown> | null => {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
};

/** 화면의 fetch("/api/web-convert/me") 를 서버 라우트 진짜 실행으로 이어 준다. 서버가 실제로 보낸 것(raw)도 남긴다. */
function bridge(transform?: (raw: Raw) => { status: number; text: string }) {
  const sent: Array<{ url: string; cache?: RequestCache }> = [];
  const raw: Raw[] = [];
  const base = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url !== "/api/web-convert/me") return base(input, init);
    sent.push({ url, cache: init?.cache });
    const req = request(url, undefined, {}, "GET");
    const res = await world().requestHeaders.run(req.headers, () => meGET());
    const text = await res.text();
    const entry: Raw = { status: res.status, text, headers: res.headers, json: parse(text) };
    raw.push(entry);
    const out = transform?.(entry) ?? { status: res.status, text };
    return new Response(out.text, { status: out.status, headers: res.headers });
  }) as typeof fetch;
  return { sent, raw };
}

/** 서버의 200 본문을 고쳐서(필드 빼기·값 바꾸기) 화면에 보낸다 */
const patched = (patch: (body: Record<string, unknown>) => void) => (raw: Raw) => {
  const body = { ...(raw.json ?? {}) };
  patch(body);
  return { status: raw.status, text: JSON.stringify(body) };
};

let restore: () => void = () => {};
beforeEach(() => {
  restore = installWorld();
});
afterEach(() => {
  const unexpected = world().unexpected;
  restore();
  assert.deepEqual(unexpected, [], "준비하지 않은 바깥 호출이 없어야 한다");
});

const okMe = (state: MeState): Me => {
  assert.equal(state.status, "ok", JSON.stringify(state));
  return (state as Extract<MeState, { status: "ok" }>).me;
};

describe("서버 me 200 → 화면 Me", () => {
  test("무료 회원: 서버가 보낸 모든 필드가 이름·값 그대로 이어지고, 필드 목록이 화면 Me 와 같다", async () => {
    const userId = signIn(seedUser({ webFreeUsed: 3 }));
    const { raw, sent } = bridge();
    const me = okMe(await fetchMe());

    const server = raw[0];
    assert.equal(server.status, 200);
    const body = server.json!;
    // 필드 목록: 서버가 주는 것 = 화면 Me 가 아는 것 = fetchMe 가 돌려주는 것
    assert.deepEqual(Object.keys(body).sort(), SORTED_ME_KEYS, "서버 응답 필드가 화면 Me 와 다르다 — api.ts 의 Me·fetchMe 와 이 시험의 ME_KEYS 를 같이 고친다");
    assert.deepEqual(Object.keys(me).sort(), SORTED_ME_KEYS);
    // 값
    assert.equal(me.user_id, userId, "서버가 쿠키로 확인한 계정 번호가 그대로 와야 한다");
    assert.match(me.user_id ?? "", /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "소문자 UUID");
    for (const key of SORTED_ME_KEYS) assert.deepEqual(me[key as keyof Me], body[key], key);
    // 2026-12-28: 비결제의 칸은 남은 크레딧 — 15크레딧이면 15칸(웹에서 쓴 3은 영향 없음). 서버가 실제로 준 값이 화면까지 그대로 온다
    assert.equal(me.web_free_limit, 15);
    assert.equal(me.web_free_remaining, 15);
    assert.equal(me.max_problems, 30);
    assert.equal(me.web_converted, false);
    assert.equal(me.app_converted, false);
    assert.equal(me.enabled, true);
    assert.equal(me.paid, false);
    assert.deepEqual(me.file_box, { enabled: true, needs_choice: true });
    // 요청: 캐시를 쓰지 않는다 · 한 번만
    assert.deepEqual(sent, [{ url: "/api/web-convert/me", cache: "no-store" }]);
  });

  test("서버 응답은 사용자별이라 공유 캐시에 남지 않는다 — 200·401 모두 private, no-store", async () => {
    const { raw } = bridge();
    await fetchMe(); // 401
    signIn(seedUser());
    await fetchMe(); // 200
    assert.deepEqual(raw.map((r) => r.status), [401, 200]);
    for (const r of raw) {
      const value = (r.headers.get("cache-control") ?? "").toLowerCase();
      assert.ok(value.includes("private") && value.includes("no-store"), `${r.status}: ${value}`);
    }
  });

  test("서버가 기본값과 다른 값을 주면 화면이 그대로 받는다 — max_problems 3·web_free_limit 7·남은 4·크레딧 9 를 30·10·10·15 같은 기본값으로 덮지 않는다", async () => {
    signIn(seedUser({ webFreeUsed: 3 }));
    bridge(
      patched((body) => {
        body.max_problems = 3;
        body.web_free_limit = 7;
        body.web_free_remaining = 4;
        body.credits = 9;
        body.expired = true;
        body.enabled = false;
        body.expires_at = "2027-02-03T00:00:00+09:00";
      }),
    );
    const me = okMe(await fetchMe());
    assert.equal(me.max_problems, 3, "max_problems: 화면 기본값 30 이 아니라 서버 값");
    assert.equal(me.web_free_limit, 7, "web_free_limit: 서버 값");
    assert.equal(me.web_free_remaining, 4, "web_free_remaining: 서버 값");
    assert.equal(me.credits, 9, "credits: 서버 값");
    assert.equal(me.expired, true, "expired: 서버 값");
    assert.equal(me.enabled, false, "enabled: 서버 값(false 도 그대로)");
    assert.equal(me.expires_at, "2027-02-03T00:00:00+09:00", "expires_at: 서버 값");
  });

  test("서버가 max_problems 를 0 으로 줘도 0 이다(없는 값으로 오해해 기본값 30 으로 되돌리지 않는다)", async () => {
    signIn(seedUser());
    bridge(patched((body) => void (body.max_problems = 0)));
    assert.equal(okMe(await fetchMe()).max_problems, 0);
  });

  test("web_converted: 웹에서 변환을 성공한 계정은 true, 새 계정은 false, 서버가 모른다고(null)·값을 빼면 null — 화면은 모르는 값으로 본다(안내를 띄우지 않는다)", async () => {
    const user = signIn(seedUser());
    bridge();
    assert.equal(okMe(await fetchMe()).web_converted, false, "새 계정");
    world().db.tables.conversions.push({ id: "00000000-0000-4000-8000-0000000000c1", user_id: user, source: "web", status: "completed" });
    assert.equal(okMe(await fetchMe()).web_converted, true, "웹 변환 성공 이력");

    bridge(patched((body) => void (body.web_converted = null)));
    assert.equal(okMe(await fetchMe()).web_converted, null, "서버가 조회 실패로 null");
    bridge(patched((body) => void delete body.web_converted));
    assert.equal(okMe(await fetchMe()).web_converted, null, "옛 서버(값 없음)");
    bridge(patched((body) => void (body.web_converted = "true")));
    assert.equal(okMe(await fetchMe()).web_converted, null, "형식이 틀리면 믿지 않는다");
  });

  test("app_converted: 앱으로 변환을 성공한 계정은 true, 새 계정은 false, 서버가 모른다고(null)·값을 빼면(옛 서버)·형식이 틀리면 null — web_converted 와 따로 읽는다", async () => {
    const user = signIn(seedUser());
    bridge();
    const fresh = okMe(await fetchMe());
    assert.deepEqual([fresh.web_converted, fresh.app_converted], [false, false], "새 계정");
    world().db.tables.conversions.push({ id: "00000000-0000-4000-8000-0000000000a1", user_id: user, source: "app", status: "completed" });
    const used = okMe(await fetchMe());
    assert.deepEqual([used.web_converted, used.app_converted], [false, true], "앱 변환 성공 이력은 app_converted 만 true");

    bridge(patched((body) => void (body.app_converted = null)));
    assert.equal(okMe(await fetchMe()).app_converted, null, "서버가 조회 실패로 null");
    bridge(patched((body) => void delete body.app_converted));
    const old = okMe(await fetchMe());
    assert.equal(old.app_converted, null, "옛 서버(값 없음)");
    assert.equal(old.web_converted, false, "다른 필드는 영향 없음");
    bridge(patched((body) => void (body.app_converted = "true")));
    assert.equal(okMe(await fetchMe()).app_converted, null, "형식이 틀리면 믿지 않는다");
  });

  test("비결제 크레딧 16개 이상: 서버가 null 을 주고 화면은 오류 없이 ok — 결제 회원과 같은 막대(2026-12-28)", async () => {
    signIn(seedUser({ credits: 40 }));
    const { raw } = bridge();
    const me = okMe(await fetchMe());
    assert.equal(raw[0].json!.web_free_remaining, null);
    assert.deepEqual([me.paid, me.credits, me.web_free_limit, me.web_free_remaining], [false, 40, 10, null]);
  });

  test("결제 회원: web_free_remaining 은 null(칸 없음)로 이어진다", async () => {
    signIn(seedUser({ paid: true, webFreeUsed: 15 }));
    const { raw } = bridge();
    const me = okMe(await fetchMe());
    assert.equal(raw[0].json!.web_free_remaining, null);
    assert.equal(me.paid, true);
    assert.equal(me.web_free_remaining, null);
  });

  test("크레딧을 다 쓴 비결제 회원: 남은 수 0 이 그대로 이어진다(null 로 오해하지 않는다)", async () => {
    signIn(seedUser({ credits: 0, webFreeUsed: 15 }));
    bridge();
    const me = okMe(await fetchMe());
    assert.equal(me.web_free_remaining, 0);
    assert.equal(me.paid, false);
  });

  test("이용 기간이 끝난 회원·파일함을 끈 회원·비상 스위치: expired·file_box·enabled 가 이어진다", async () => {
    const userId = signIn(seedUser({ expiresAt: "2026-01-01T00:00:00+09:00" }));
    bridge();
    const expired = okMe(await fetchMe());
    assert.equal(expired.expired, true);
    assert.equal(expired.expires_at, "2026-01-01T00:00:00+09:00");

    const profile = world().db.tables.profiles.find((row) => row.id === userId)!;
    profile.file_box_enabled = false;
    assert.deepEqual(okMe(await fetchMe()).file_box, { enabled: false, needs_choice: false });
    profile.file_box_enabled = true;
    profile.file_box_choice_at = "2026-12-01T00:00:00Z";
    assert.deepEqual(okMe(await fetchMe()).file_box, { enabled: true, needs_choice: false });

    process.env.WEB_CONVERT_KILL_SWITCH = "true";
    assert.equal(okMe(await fetchMe()).enabled, false, "꺼 둔 동안은 enabled false");
  });

  test("같은 브라우저에서 다른 계정으로 바뀌면 새 계정 번호가 온다", async () => {
    const first = signIn(seedUser());
    const second = seedUser();
    bridge();
    assert.equal(okMe(await fetchMe()).user_id, first);
    signIn(second);
    assert.equal(okMe(await fetchMe()).user_id, second);
  });
});

describe("서버 me 401·오류 → 화면", () => {
  test("로그아웃 401: logged_out, 서버가 싣는 켜짐 스위치(enabled)가 이어지고 계정 번호는 없다", async () => {
    const { raw } = bridge();
    assert.deepEqual(await fetchMe(), { status: "logged_out", enabled: true });
    assert.equal(raw[0].status, 401);
    assert.equal(raw[0].json!.logged_in, false);
    assert.ok(!("user_id" in raw[0].json!), "401 에는 계정 번호가 없다");

    process.env.WEB_CONVERT_KILL_SWITCH = "true";
    assert.deepEqual(await fetchMe(), { status: "logged_out", enabled: false });
  });

  test("서버 오류(프로필 없음 404·계정 확인 실패 503)는 error — 로그아웃으로 오해하지 않는다", async () => {
    signIn("00000000-0000-4000-8000-000000000000"); // 프로필이 없는 계정
    const { raw } = bridge();
    assert.deepEqual(await fetchMe(), { status: "error" });
    assert.equal(raw[0].status, 404);

    signIn(seedUser());
    world().db.tableErrors.payments = "down";
    assert.deepEqual(await fetchMe(), { status: "error" });
    assert.equal(raw[1].status, 503);
  });

  test("분당 제한 429: Retry-After 만큼(최대 10초) 쉬고 한 번 더 묻는다 — 계속 429 면 error", async () => {
    signIn(seedUser());
    for (let i = 0; i < 60; i++) assert.equal((await world().requestHeaders.run(new Headers(), () => meGET())).status, 200);
    const { raw, sent } = bridge();
    const delays: number[] = [];
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((fn: () => void, ms?: number) => {
      delays.push(Number(ms));
      return realSetTimeout(fn, 0);
    }) as typeof setTimeout;
    try {
      assert.deepEqual(await fetchMe(), { status: "error" });
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
    assert.equal(raw[0].status, 429);
    const retryAfter = Number(raw[0].headers.get("retry-after"));
    assert.ok(retryAfter > 0);
    // (서버 안쪽 Redis 호출 시간 제한 같은 다른 타이머도 섞이므로, 화면이 쉰 시간이 그 안에 있는지만 본다)
    assert.ok(delays.includes(Math.min(retryAfter, 10) * 1000), `쉰 시간 ${delays.join(",")}ms 에 Retry-After(${retryAfter}s, 최대 10s) 가 없다`);
    assert.equal(sent.length, 2, "한 번만 다시 묻는다");
  });

  test("깨진 본문: 401 이 JSON 이 아니어도 로그아웃, 200 이 JSON 이 아니면 error", async () => {
    bridge((raw) => ({ status: raw.status, text: "<html>gateway</html>" }));
    assert.deepEqual(await fetchMe(), { status: "logged_out", enabled: true }, "401 + 깨진 본문");
    signIn(seedUser());
    assert.deepEqual(await fetchMe(), { status: "error" }, "200 + 깨진 본문");
  });

  test("서버가 로그인 상태에서 필수 값을 빼면(credits·비결제 회원의 남은 수) error — 값을 지어내지 않는다", async () => {
    signIn(seedUser());
    bridge(patched((body) => delete body.credits));
    assert.deepEqual(await fetchMe(), { status: "error" });
    bridge(patched((body) => delete body.web_free_remaining));
    assert.deepEqual(await fetchMe(), { status: "error" });
    bridge(patched((body) => (body.web_free_remaining = "5")));
    assert.deepEqual(await fetchMe(), { status: "error" });
  });
});

describe("계정 번호(user_id)가 믿을 수 없는 모양일 때 — '계정 확인 안 됨'(null)", () => {
  const userIdWith = async (patch: (body: Record<string, unknown>) => void) => {
    signIn(seedUser());
    bridge(patched(patch));
    return okMe(await fetchMe()).user_id;
  };

  test("대문자는 소문자로 맞추고, 앞뒤 공백·비UUID·null·빈 값·필드 없음은 null", async () => {
    const real = signIn(seedUser());
    bridge(patched((body) => (body.user_id = real.toUpperCase())));
    assert.equal(okMe(await fetchMe()).user_id, real, "대문자 → 소문자");

    for (const bad of [` ${real}`, `${real} `, `${real}\n`, "mock-user", real.replace(/-/g, ""), "", null, 123, {}, [real]]) {
      assert.equal(await userIdWith((body) => (body.user_id = bad)), null, JSON.stringify(bad));
    }
    assert.equal(await userIdWith((body) => delete body.user_id), null, "필드 없음(옛 서버)");
  });

  test("서버 응답의 user_id 는 parseUserId 를 거쳐도 그대로다(서버가 UUID 를 소문자로 준다)", async () => {
    const id = signIn(seedUser());
    const { raw } = bridge();
    await fetchMe();
    assert.equal(raw[0].json!.user_id, id);
    assert.equal(parseUserId(raw[0].json!.user_id), id);
  });
});

describe("개발용 가짜 응답(dev-mock.ts)이 서버 모양을 따른다", () => {
  /** window 가 있는 척하고 mock 을 깔아, 화면 코드가 보는 것과 같은 fetch 로 me 를 부른다 */
  function mockWindow(search: string) {
    const memory = new Map<string, string>();
    const win = {
      location: { search, href: `https://mathocr.ai.kr/convert${search}`, origin: "https://mathocr.ai.kr" },
      sessionStorage: {
        getItem: (key: string) => memory.get(key) ?? null,
        setItem: (key: string, value: string) => void memory.set(key, String(value)),
        removeItem: (key: string) => void memory.delete(key),
      },
      fetch: (async () => {
        throw new Error("mock 이 가로채야 하는 요청이 밖으로 나갔다");
      }) as typeof fetch,
    };
    const g = globalThis as { window?: unknown };
    const previousWindow = g.window;
    const previousFetch = globalThis.fetch;
    g.window = win;
    installWebConvertMock();
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => win.fetch(input, init)) as typeof fetch;
    return () => {
      globalThis.fetch = previousFetch;
      if (previousWindow === undefined) delete g.window;
      else g.window = previousWindow;
    };
  }

  /** 서버의 같은 상황(무료 회원 200·로그아웃 401) 필드 목록 */
  async function serverKeys() {
    signIn(seedUser());
    const { raw } = bridge();
    await fetchMe();
    world().cookieUser = null;
    await fetchMe();
    return { ok: Object.keys(raw[0].json!).sort(), out: Object.keys(raw[1].json!).sort() };
  }

  test("로그인한 가짜 응답 200 의 필드가 서버와 같고, 모든 시나리오가 화면 해석기를 통과한다", async () => {
    const server = await serverKeys();
    const expected: Record<string, (me: Me) => void> = {
      free: (me) => assert.deepEqual([me.web_free_limit, me.web_free_remaining, me.max_problems, me.web_converted], [10, 10, 30, false]),
      paid: (me) => assert.deepEqual([me.paid, me.web_free_remaining], [true, null]),
      paid0: (me) => assert.deepEqual([me.paid, me.credits, me.web_free_remaining], [true, 0, null]),
      used3: (me) => assert.deepEqual([me.web_free_remaining, me.web_converted], [7, true]),
      appused: (me) => assert.deepEqual([me.credits, me.web_free_remaining, me.app_converted], [3, 3, true]),
      free12: (me) => assert.deepEqual([me.web_free_limit, me.web_free_remaining], [15, 12]),
      many: (me) => assert.deepEqual([me.paid, me.credits, me.web_free_remaining], [false, 40, null]),
      paid7: (me) => assert.deepEqual([me.paid, me.credits, me.web_free_remaining], [true, 7, null]),
      exhausted: (me) => assert.deepEqual([me.credits, me.web_free_remaining], [0, 0]),
      nocredits: (me) => assert.equal(me.credits, 0),
      expired: (me) => assert.equal(me.expired, true),
      disabled: (me) => assert.equal(me.enabled, false),
      daily: (me) => assert.equal(me.enabled, true),
    };
    for (const [scenario, check] of Object.entries(expected)) {
      const unmock = mockWindow(`?mock=${scenario}&login=1`);
      try {
        const res = await globalThis.fetch("/api/web-convert/me");
        assert.equal(res.status, 200, scenario);
        assert.deepEqual(Object.keys(await res.clone().json()).sort(), server.ok, `${scenario}: 가짜 응답 필드가 서버와 다르다`);
        const me = okMe(await fetchMe());
        assert.ok(parseUserId(me.user_id), `${scenario}: 가짜 계정 번호도 UUID`);
        check(me);
      } finally {
        unmock();
      }
    }
  });

  test("로그아웃 가짜 응답 401 의 필드가 서버와 같고, 끈 시나리오는 방문자에게도 enabled false", async () => {
    const server = await serverKeys();
    const unmock = mockWindow("?mock=free&login=0");
    try {
      const res = await globalThis.fetch("/api/web-convert/me");
      assert.equal(res.status, 401);
      assert.deepEqual(Object.keys(await res.json()).sort(), server.out, "가짜 401 필드가 서버와 다르다");
      assert.deepEqual(await fetchMe(), { status: "logged_out", enabled: true });
    } finally {
      unmock();
    }
    const unmockOff = mockWindow("?mock=disabled&login=0");
    try {
      assert.deepEqual(await fetchMe(), { status: "logged_out", enabled: false });
    } finally {
      unmockOff();
    }
  });

  test("서버가 못 답하는 시나리오(offline)는 error", async () => {
    const unmock = mockWindow("?mock=offline&login=1");
    try {
      assert.deepEqual(await fetchMe(), { status: "error" });
    } finally {
      unmock();
    }
  });
});
