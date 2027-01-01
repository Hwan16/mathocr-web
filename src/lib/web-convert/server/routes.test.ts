// 웹 변환 서버 API 시험 — 라우트를 그대로 불러 가짜 DB·Redis·AI 로 흐름을 확인한다(설계서 §2·§3, W5).
// 실제 AI·유료 API·운영 DB 는 건드리지 않는다.

import test, { afterEach, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { register } from "node:module";

import {
  CRON_SECRET,
  HOME_IP,
  claudeOk,
  claudeOverloaded,
  claudeText,
  conversionOf,
  geminiOk,
  image,
  imageBytes,
  imageHash,
  installWorld,
  invoke,
  itemOf,
  mathpixOk,
  profileOf,
  redisNumber,
  redisSet,
  request,
  rpcNames,
  seedUser,
  signIn,
  world,
} from "./test-support/world.ts";
import { PROBLEM_PROMPT_APP_ORIGINAL, PROBLEM_PROMPT_SONNET_5_5 } from "../../ocr-prompts.ts";
import {
  WEB_FREE_LIMIT_OFF as LIMIT_OFF,
  WEB_FREE_PROBLEM_LIMIT as FREE,
  WEB_IP_PROBLEMS_PER_DAY as IP_PER_DAY,
  WEB_MAX_PROBLEMS as MAX_RUN,
  WEB_USER_FREE_PROBLEMS_PER_DAY as USER_PER_DAY,
} from "../limits.ts";

register("./test-support/loader.mjs", import.meta.url);

const { LEGACY_MODEL, MODEL_SONNET_5_5, estimateClaudeCostUsd } = await import("../../ocr-claude.ts");
const { conservativeGeminiCostUsd } = await import("../../ocr/gemini-layout-call.ts");
const { mathpixCostPerCallUsd, webFreeDailyCostLimitUsd } = await import("../../ocr-guard.ts");
const { emailLedgerHmac } = await import("../../email-ledger.ts");

const route = (path: string) => import(`../../../app/api/${path}/route.ts`);
const { GET: meGET } = await route("web-convert/me");
const { POST: detectPOST } = await route("web-convert/detect");
const { POST: startPOST } = await route("web-convert/start");
const { POST: problemPOST } = await route("web-convert/[id]/problem");
const { POST: finishPOST } = await route("web-convert/[id]/finish");
const { PATCH: conversionPATCH } = await route("conversions/[id]");
const { GET: settleCronGET } = await route("cron/web-convert-settle");
const { GET: staleCronGET } = await route("cron/stale-conversions");

let restore: () => void = () => {};
beforeEach(() => {
  restore = installWorld();
});
afterEach(() => {
  const unexpected = world().unexpected;
  restore();
  assert.deepEqual(unexpected, [], "준비하지 않은 바깥 호출이 없어야 한다");
});

// ── 호출 도우미 ──

type StartOptions = { count?: number; requestId?: string; hashes?: string[]; headers?: Record<string, string | null> };

function start(options: StartOptions = {}) {
  const count = options.count ?? 1;
  return invoke(
    startPOST,
    request(
      "/api/web-convert/start",
      {
        request_id: options.requestId ?? randomUUID(),
        file_name: "중간고사",
        problem_count: count,
        image_sha256: options.hashes ?? Array.from({ length: count }, (_, i) => imageHash(i)),
      },
      options.headers
    )
  );
}

async function startOk(options: StartOptions = {}): Promise<string> {
  const res = await start(options);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.conversion_id as string;
}

function problem(id: string, idx: number, body?: unknown) {
  return invoke(
    problemPOST,
    request(`/api/web-convert/${id}/problem`, body ?? { idx, image: image(idx) }),
    { id }
  );
}

/** 공급자 응답을 준비하고 문제 1개를 인식한다(기본: 성공). */
async function recognize(id: string, idx: number, replies = {}) {
  const { mathpix = [mathpixOk()], claude = [claudeOk()] } = replies as {
    mathpix?: ReturnType<typeof mathpixOk>[];
    claude?: ReturnType<typeof claudeOk>[];
  };
  world().replies.mathpix.push(...mathpix);
  world().replies.claude.push(...claude);
  return problem(id, idx);
}

function finish(id: string, reason = "done", headers?: Record<string, string | null>) {
  return invoke(finishPOST, request(`/api/web-convert/${id}/finish`, { reason }, headers), { id });
}

function detect(body?: unknown) {
  return invoke(
    detectPOST,
    request("/api/web-convert/detect", body ?? { upload_id: randomUUID(), page_index: 0, image: image(0, "image/jpeg") })
  );
}

const aiCallCount = () => {
  const { mathpix, claude, gemini } = world().calls;
  return mathpix.length + claude.length + gemini.length;
};

// ── 공통 관문 ──

describe("공통 관문", () => {
  test("Origin 이 없거나 다른 곳이면 웹 변환 POST 4개 모두 403 — DB·AI 를 건드리지 않는다", async () => {
    signIn(seedUser());
    const id = randomUUID();
    const cases = [
      [detectPOST, "detect", undefined],
      [startPOST, "start", undefined],
      [problemPOST, `${id}/problem`, { id }],
      [finishPOST, `${id}/finish`, { id }],
    ] as const;
    const foreign: Array<Record<string, string | null>> = [
      { origin: null },
      { origin: "https://evil.example" },
      { origin: "null" },
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-site" },
    ];
    for (const [handler, path, params] of cases) {
      for (const headers of foreign) {
        const res = await invoke(handler, request(`/api/web-convert/${path}`, { reason: "done" }, headers), params);
        assert.equal(res.status, 403, `${path} ${JSON.stringify(headers)}`);
        assert.equal(res.body.code, "origin");
      }
    }
    assert.equal(world().db.rpcCalls.length, 0);
    assert.equal(aiCallCount(), 0);
  });

  test("Authorization 헤더가 붙으면 쿠키가 있어도 401(앱 토큰으로 웹 통로를 쓸 수 없다)", async () => {
    const userId = signIn(seedUser());
    world().bearerUsers.set("app-token", { id: userId });
    const bearer = { authorization: "Bearer app-token" };
    const id = randomUUID();
    const results = [
      await invoke(detectPOST, request("/api/web-convert/detect", {}, bearer)),
      await start({ headers: bearer }),
      await invoke(problemPOST, request(`/api/web-convert/${id}/problem`, {}, bearer), { id }),
      await finish(id, "done", bearer),
      await invoke(meGET, request("/api/web-convert/me", undefined, bearer, "GET")),
    ];
    for (const res of results) assert.equal(res.status, 401);
    assert.equal(world().db.rpcCalls.length, 0);
  });

  test("로그인하지 않으면 401", async () => {
    const res = await start();
    assert.equal(res.status, 401);
    assert.equal(res.body.code, "unauthorized");
  });
});

// ── 시작 ──

describe("start", () => {
  test("무료 계정 성공 — 선차감·예약·IP 문제 수, 같은 request_id 재요청은 재생(이중 차감·이중 셈 없음)", async () => {
    const userId = signIn(seedUser());
    const requestId = randomUUID();
    const first = await start({ count: 3, requestId });
    assert.equal(first.status, 200);
    assert.deepEqual(first.body, {
      conversion_id: first.body.conversion_id,
      remaining_credits: 12,
      paid: false,
      web_free_remaining: 12, // 비결제의 칸은 남은 크레딧(15 − 3)
      max_attempts: 3,
    });
    assert.deepEqual(profileOf(userId), { ...profileOf(userId), credits: 12, web_free_used: 3 });
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 3);

    const replay = await start({ count: 3, requestId });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.replayed, true);
    assert.equal(replay.body.conversion_id, first.body.conversion_id);
    assert.equal(profileOf(userId).credits, 12);
    assert.equal(profileOf(userId).web_free_used, 3);
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 3);
    assert.equal(world().db.tables.conversions.length, 1);
  });

  test("같은 request_id 가 동시에 두 번 와도 한 번만 차감·한 번만 센다", async () => {
    const userId = signIn(seedUser());
    const requestId = randomUUID();
    const [a, b] = await Promise.all([start({ count: 2, requestId }), start({ count: 2, requestId })]);
    assert.deepEqual([a.status, b.status], [200, 200]);
    assert.equal(a.body.conversion_id, b.body.conversion_id);
    assert.equal(profileOf(userId).credits, 13);
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 2);
  });

  test("같은 request_id 에 다른 이미지 → 409 request_mismatch, 카운터 그대로", async () => {
    signIn(seedUser());
    const requestId = randomUUID();
    await startOk({ requestId });
    const res = await start({ requestId, hashes: [imageHash(9)] });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "request_mismatch");
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 1);
  });

  // ── 2026-12-28: 웹 무료 누적 한도를 없애고 크레딧에서만 뺀다(web_free_used 는 DB 가 기록만 한다) ──
  const getMe = () => invoke(meGET, request("/api/web-convert/me", undefined, {}, "GET"));

  test("웹 무료 누적 한도는 없다 — 이미 8개를 쓴 비결제 계정도 크레딧이 있으면 3문제가 200, 사용 수는 계속 기록한다", async () => {
    const userId = signIn(seedUser({ webFreeUsed: FREE - 2 }));
    const res = await start({ count: 3 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.remaining_credits, 12);
    assert.equal(res.body.web_free_remaining, 12, "남은 크레딧 12 — DB 가 준 (무제한 − 사용) 값이 새지 않는다");
    assert.equal(profileOf(userId).credits, 12);
    assert.equal(profileOf(userId).web_free_used, FREE + 1, "10을 넘겨도 기록한다");
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 3);
  });

  test("비결제 15크레딧(전환 전 가입자): 10문제 + 5문제로 웹에서 전부 쓴다 — 그다음 시작은 402 insufficient_credits(차감은 고른 수만큼 한 번씩)", async () => {
    const userId = signIn(seedUser({ credits: 15 }));
    const first = await start({ count: 10 });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual([first.body.remaining_credits, first.body.web_free_remaining], [5, 5]);
    const second = await start({ count: 5 });
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.deepEqual([second.body.remaining_credits, second.body.web_free_remaining], [0, 0]);
    assert.equal(profileOf(userId).web_free_used, 15);
    const next = await start({ count: 1 });
    assert.deepEqual([next.status, next.body.code, next.body.credits, next.body.required], [402, "insufficient_credits", 0, 1]);
    assert.equal(profileOf(userId).credits, 0);
  });

  test("비결제 15크레딧은 한 번에 15문제도 된다(10을 넘는 시작)", async () => {
    const userId = signIn(seedUser({ credits: 15 }));
    const res = await start({ count: 15 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.remaining_credits, res.body.web_free_remaining], [0, 0]);
    assert.equal(profileOf(userId).credits, 0);
  });

  test("비결제 10크레딧(새 가입자): 웹에서 10까지 다 쓰면 크레딧 0(요금제 안내 경로)", async () => {
    const userId = signIn(seedUser({ credits: 10 }));
    const all = await start({ count: 10 });
    assert.equal(all.status, 200, JSON.stringify(all.body));
    assert.equal(all.body.web_free_remaining, 0);
    assert.equal(all.body.remaining_credits, 0);
    assert.equal(profileOf(userId).web_free_used, 10);
    const next = await start({ count: 1 });
    assert.deepEqual([next.status, next.body.code], [402, "insufficient_credits"]);
  });

  test("전환 전에 웹을 12개 쓴 계정(시험 환경): 크레딧 3은 그대로 웹에서 쓸 수 있고, me 는 크레딧 기준으로 말한다", async () => {
    const userId = signIn(seedUser({ webFreeUsed: 12, credits: 3 }));
    const before = await getMe();
    assert.equal(before.status, 200);
    assert.deepEqual([before.body.web_free_limit, before.body.web_free_remaining], [10, 3]);
    const res = await start({ count: 1 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.web_free_remaining, 2);
    assert.equal(profileOf(userId).web_free_used, 13);
    assert.equal(profileOf(userId).credits, 2);
  });

  test("web_free_remaining 은 15를 넘지 않는다 — me·start(재생 포함)·finish 모두(크레딧 500·200짜리 계정)", async () => {
    const userId = signIn(seedUser({ credits: 500, webFreeUsed: 40 }));
    const me = await getMe();
    assert.deepEqual([me.body.web_free_limit, me.body.web_free_remaining], [10, null]);
    const requestId = randomUUID();
    const first = await start({ count: 2, requestId });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.web_free_remaining, null);
    const replay = await start({ count: 2, requestId });
    assert.equal(replay.body.replayed, true);
    assert.equal(replay.body.web_free_remaining, null);
    const done = await finish(first.body.conversion_id as string, "cancel");
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.web_free_remaining, null);
    assert.equal(profileOf(userId).credits, 500);
  });

  test("전액 환불된 결제(refunded)만 있는 계정은 me·start 에서 비결제로 다룬다 — 무료 칸이 나오고 하루 상한(IP)도 비결제대로 센다", async () => {
    const userId = signIn(seedUser({ credits: 12 }));
    world().db.tables.payments.push({ id: randomUUID(), user_id: userId, status: "refunded", amount: 9900 });
    const me = await getMe();
    assert.deepEqual([me.body.paid, me.body.web_free_limit, me.body.web_free_remaining], [false, 15, 12]);
    const res = await start({ count: 2 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.paid, res.body.web_free_remaining], [false, 10]);
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 2, "비결제 계정만 세는 IP 하루 문제 수");
  });

  test("결제 회원은 바뀐 것이 없다 — 웹 무료 한도 없이 30문제까지, 남은 무료 수는 null", async () => {
    const userId = signIn(seedUser({ paid: true, credits: 40, webFreeUsed: 12 }));
    const me = await getMe();
    assert.equal(me.body.web_free_remaining, null);
    const res = await start({ count: 30 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.web_free_remaining, null);
    assert.equal(profileOf(userId).credits, 10);
  });

  test("한 번에 30문제까지(결제 회원): 30문제 200, 31문제 400 bad_body — 서버가 DB 함수에 p_max_problems 30·p_free_limit 1,000,000(무료 한도 끔)을 넘긴다", async () => {
    signIn(seedUser({ paid: true, credits: 100 }));
    assert.equal((await start({ count: 31 })).body.code, "bad_body");
    assert.equal(rpcNames().length, 0, "31문제는 DB 함수까지 가지 않는다");
    const ok = await start({ count: 30 });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.remaining_credits, 70);
    const call = world().db.rpcCalls.filter((c) => c.name === "start_web_conversion").at(-1);
    assert.equal(call?.args.p_max_problems, 30);
    assert.equal(call?.args.p_free_limit, LIMIT_OFF);
    assert.equal(call?.args.p_problem_count, 30);
  });

  test("한도 숫자 고정: 무료 칸 10·한 번 30·IP 하루 30·계정 하루 30·IP 계정 3 — 바꿀 때는 화면 문구·약관 예고문도 함께 본다", () => {
    assert.deepEqual([FREE, MAX_RUN, IP_PER_DAY, USER_PER_DAY], [10, 30, 30, 30]);
    assert.equal(USER_PER_DAY, FREE * 3, "계정 하루 상한 = 가입 무료 크레딧 × 3회");
  });

  test("비결제 크레딧이 많아도 하루 상한(계정 30문제)은 그대로 — 크레딧 100 계정의 31번째 문제는 429 user_daily", async () => {
    const userId = signIn(seedUser({ credits: 100 }));
    assert.equal((await start({ count: 30 })).status, 200);
    const over = await start({ count: 1 });
    assert.deepEqual([over.status, over.body.code], [429, "user_daily"]);
    assert.equal(profileOf(userId).credits, 70, "상한에 걸린 시작은 차감하지 않는다");
  });

  test("잔액 부족 → 402 insufficient_credits(잔액·필요 수), 카운터 되돌림", async () => {
    signIn(seedUser({ credits: 2 }));
    const res = await start({ count: 3 });
    assert.equal(res.status, 402);
    assert.deepEqual(
      { code: res.body.code, credits: res.body.credits, required: res.body.required },
      { code: "insufficient_credits", credits: 2, required: 3 }
    );
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 0);
  });

  test("만료 계정 → 403 expired — DB 가 만료일(expires_at)을 같이 돌려줘도 응답은 { error, code } 뿐", async () => {
    const expiresAt = new Date(world().clock - 1000).toISOString();
    signIn(seedUser({ expiresAt }));
    const res = await start();
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "expired");
    assert.deepEqual(Object.keys(res.body).sort(), ["code", "error"]);
    const dbResult = await world().admin.rpc("start_web_conversion", {
      p_user_id: world().cookieUser?.id,
      p_problem_count: 1,
      p_pdf_name: "x",
      p_request_id: randomUUID(),
      p_image_hashes: [imageHash(0)],
      p_free_limit: 5,
      p_max_problems: 5,
    });
    assert.deepEqual(dbResult.data, { success: false, error: "expired", expires_at: expiresAt });
  });

  test("한 IP 의 네 번째 계정은 429 ip_daily — 문제 수 카운터는 그대로", async () => {
    for (let i = 0; i < 3; i++) {
      signIn(seedUser());
      await startOk();
    }
    const fourth = signIn(seedUser());
    const res = await start();
    assert.equal(res.status, 429);
    assert.equal(res.body.code, "ip_daily");
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 3);
    assert.equal(profileOf(fourth).credits, 15);
    // 이미 쓴 계정은 계속 쓸 수 있고, 다른 IP 의 네 번째 계정도 된다
    signIn(world().db.tables.profiles[0].id as string);
    await startOk();
    signIn(fourth);
    await startOk({ headers: { "x-forwarded-for": "175.1.2.3" } });
  });

  test("IP 하루 30문제를 넘으면 429 — 거절을 반복해도 카운터는 줄지 않는다", async () => {
    signIn(seedUser());
    redisSet(`webday:ip:problems:${HOME_IP}`, IP_PER_DAY - 1);
    for (let i = 0; i < 3; i++) {
      const res = await start({ count: 3 });
      assert.equal(res.status, 429);
      assert.equal(res.body.code, "ip_daily");
      assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), IP_PER_DAY - 1);
    }
    assert.equal(rpcNames().length, 0);
  });

  test("IP 하루 30문제 경계: 30까지 채우면 통과(카운터 30) — 10문제 계정 3개가 같은 IP에서 모두 쓸 수 있고, 한 문제 더는 막힌다", async () => {
    for (let i = 0; i < 3; i++) {
      signIn(seedUser());
      assert.equal((await start({ count: FREE })).status, 200, `계정 ${i + 1}`);
    }
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 30);
    // 이미 쓴 계정은 크레딧(5)이 남아 있어도 IP 문제 수(30)에서 429 — 카운터는 그대로
    signIn(world().db.tables.profiles[0].id as string);
    const used = await start({ count: 1 });
    assert.equal(used.status, 429);
    assert.equal(used.body.code, "ip_daily");
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 30);
    // 새 계정은 IP 계정 수(3)에서 429 — 문제 수 카운터는 그대로
    signIn(seedUser());
    const over = await start({ count: 1 });
    assert.equal(over.status, 429);
    assert.equal(over.body.code, "ip_daily");
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 30);
  });

  // ── 계정별 하루 시작 문제 수 상한(D-065 검수) ──
  // 실패한 칸은 크레딧·웹 무료 사용 수를 돌려받는다. 그래서 한 계정이 IP 만 바꿔 가며 실패를 되풀이하면 웹 무료 하루 비용 상한을
  // 혼자 채울 수 있다 — 하루에 '시작한' 문제 수를 계정별로 센다(환불로 줄지 않는다).

  const userKey = (id: string) => `webday:user:problems:${id}`;
  const ipKey = `webday:ip:problems:${HOME_IP}`;
  const startCallCount = () => world().db.rpcCalls.filter((call) => call.name === "start_web_conversion").length;

  test("계정 하루 30문제: 30까지는 통과(카운터 30), 한 문제 더는 429 user_daily — 거절을 반복해도 계정·IP 카운터는 그대로, DB 함수도 부르지 않는다", async () => {
    const { WEB_MESSAGES } = await import("./http.ts");
    const userId = signIn(seedUser());
    redisSet(userKey(userId), USER_PER_DAY - 5);
    const ok = await start({ count: 5 });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(redisNumber(userKey(userId)), USER_PER_DAY, "정확히 30 은 통과");
    assert.equal(redisNumber(ipKey), 5);
    assert.equal(startCallCount(), 1);

    for (let i = 0; i < 3; i++) {
      const res = await start({ count: 1 });
      assert.equal(res.status, 429);
      assert.equal(res.body.code, "user_daily");
      assert.deepEqual(Object.keys(res.body).sort(), ["code", "error"]);
      assert.equal(res.body.error, WEB_MESSAGES.userDaily);
      assert.equal(redisNumber(userKey(userId)), USER_PER_DAY, "거절한 시작은 계정 카운터를 올리지 않는다");
      assert.equal(redisNumber(ipKey), 5, "거절한 시작은 IP 문제 수도 올리지 않는다");
    }
    assert.equal(startCallCount(), 1, "거절한 시작은 DB 함수까지 가지 않는다");
    assert.equal(profileOf(userId).web_free_used, 5);
    assert.equal(profileOf(userId).credits, 10);
  });

  test("계정 하루 경계: 21 + 10 = 31 은 거절, 20 + 10 = 30 은 통과 — 다른 날짜의 카운터는 세지 않는다", async () => {
    const userId = signIn(seedUser());
    redisSet(userKey(userId), 21);
    world().redis.set(`${userKey(userId)}:2000-01-01`, "30"); // 옛 날짜 키(오늘 키 뒤에 둔다 — redisNumber 는 앞의 키를 읽는다)
    const over = await start({ count: 10 });
    assert.deepEqual([over.status, over.body.code], [429, "user_daily"]);
    assert.equal(redisNumber(userKey(userId)), 21);
    assert.equal(redisNumber(ipKey), 0);
    assert.equal(startCallCount(), 0);

    redisSet(userKey(userId), 20);
    const at = await start({ count: 10 });
    assert.equal(at.status, 200, JSON.stringify(at.body));
    assert.equal(redisNumber(userKey(userId)), 30);
    assert.equal(redisNumber(ipKey), 10);
  });

  test("환불로 계정 카운터는 줄지 않는다 — 10문제 시작 → 전부 실패 정산을 3번 되풀이하면 4번째 시작은 429 user_daily", async () => {
    const userId = signIn(seedUser());
    for (let round = 1; round <= 3; round++) {
      const id = await startOk({ count: FREE });
      const settled = await finish(id, "cancel");
      assert.equal(settled.status, 200, JSON.stringify(settled.body));
      assert.equal(conversionOf(id).status, "failed", `${round}번째 변환은 전부 실패로 정산`);
      assert.deepEqual(
        [profileOf(userId).credits, profileOf(userId).web_free_used],
        [15, 0],
        `${round}번째: 크레딧·웹 무료 사용 수는 전부 돌아온다`
      );
      assert.equal(redisNumber(userKey(userId)), FREE * round, `${round}번째: 시작한 수는 그대로 쌓인다`);
    }
    // 같은 IP 의 문제 수(30)도 찼지만 계정 상한을 먼저 본다 — 어느 쪽 문구가 나가는지가 아니라 둘 다 올리지 않는 것이 핵심
    const blocked = await start({ count: 1 });
    assert.deepEqual([blocked.status, blocked.body.code], [429, "user_daily"]);
    assert.equal(redisNumber(userKey(userId)), USER_PER_DAY);
    assert.equal(redisNumber(ipKey), IP_PER_DAY);
    assert.equal(startCallCount(), 3);
  });

  test("IP 한도에 걸린 시작은 계정 카운터를 남기지 않는다(IP 문제 수·IP 계정 수 거절 모두)", async () => {
    const userId = signIn(seedUser());
    redisSet(ipKey, IP_PER_DAY - 1);
    const overIp = await start({ count: 3 });
    assert.deepEqual([overIp.status, overIp.body.code], [429, "ip_daily"]);
    assert.equal(redisNumber(userKey(userId)), 0, "IP 문제 수에서 거절돼도 계정 카운터는 되돌린다");
    assert.equal(redisNumber(ipKey), IP_PER_DAY - 1);

    // 네 번째 계정(IP 계정 수 거절)은 계정 카운터에도 닿지 않는다
    redisSet(ipKey, 0);
    for (let i = 0; i < 3; i++) {
      signIn(seedUser());
      await startOk();
    }
    const fourth = signIn(seedUser());
    const res = await start();
    assert.deepEqual([res.status, res.body.code], [429, "ip_daily"]);
    assert.equal(redisNumber(userKey(fourth)), 0);
  });

  test("시작이 확정되지 않은 오류(DB 오류·잔액 부족·한도 인자 거절)는 계정 카운터를 되돌린다 — 되풀이해도 음수가 되지 않는다", async () => {
    const userId = signIn(seedUser({ credits: 2 }));
    const insufficient = await start({ count: 3 });
    assert.deepEqual([insufficient.status, insufficient.body.code], [402, "insufficient_credits"]);
    assert.equal(redisNumber(userKey(userId)), 0);

    world().db.rpcErrors.start_web_conversion = "connection reset";
    for (let i = 0; i < 2; i++) {
      const res = await start({ count: 2 });
      assert.deepEqual([res.status, res.body.code], [500, "start_failed"]);
      assert.equal(redisNumber(userKey(userId)), 0, `DB 오류 ${i + 1}번째`);
    }
    delete world().db.rpcErrors.start_web_conversion;

    const real = world().admin.rpc.bind(world().admin);
    world().admin.rpc = (async (name: string, args: Record<string, unknown>) =>
      real(name, name === "start_web_conversion" ? { ...args, p_free_limit: null } : args)) as unknown as typeof real;
    const rejected = await start({ count: 2 });
    assert.deepEqual([rejected.status, rejected.body.code], [500, "server_config"]);
    assert.equal(redisNumber(userKey(userId)), 0);
  });

  test("결제 확인 뒤 시작 사이에 결제가 끝나면 계정 카운터도 되돌린다(무료 체험 셈에 넣지 않는다)", async () => {
    const userId = signIn(seedUser());
    const real = world().admin.rpc.bind(world().admin);
    world().admin.rpc = (async (name: string, args: Record<string, unknown>) => {
      if (name === "start_web_conversion") {
        world().db.tables.payments.push({ id: randomUUID(), user_id: userId, status: "completed", amount: 9900 });
      }
      return real(name, args);
    }) as unknown as typeof real;
    const res = await start({ count: 2 });
    assert.equal(res.body.paid, true);
    assert.equal(redisNumber(userKey(userId)), 0);
    assert.equal(redisNumber(ipKey), 0);
  });

  test("결제 회원은 계정 하루 상한을 받지 않고 카운터도 만들지 않는다 — 찬 값이 있어도 30문제 200", async () => {
    const userId = signIn(seedUser({ paid: true, credits: 100 }));
    redisSet(userKey(userId), USER_PER_DAY);
    const res = await start({ count: 30 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.paid, true);
    assert.equal(redisNumber(userKey(userId)), USER_PER_DAY, "올리지도 줄이지도 않는다");

    const other = signIn(seedUser({ paid: true, credits: 100 }));
    assert.equal((await start({ count: 5 })).status, 200);
    assert.deepEqual([...world().redis.keys()].filter((key) => key.startsWith(`webday:user:problems:${other}`)), []);
  });

  test("같은 request_id 재생은 계정 카운터를 올리지 않고, 상한이 찬 뒤에도 그대로 돌려준다", async () => {
    const userId = signIn(seedUser());
    const requestId = randomUUID();
    const first = await start({ count: 3, requestId });
    assert.equal(first.status, 200);
    assert.equal(redisNumber(userKey(userId)), 3);

    const replay = await start({ count: 3, requestId });
    assert.equal(replay.body.replayed, true);
    assert.equal(redisNumber(userKey(userId)), 3, "재생은 세지 않는다");

    redisSet(userKey(userId), USER_PER_DAY);
    const afterFull = await start({ count: 3, requestId });
    assert.equal(afterFull.status, 200, JSON.stringify(afterFull.body));
    assert.equal(afterFull.body.replayed, true);
    assert.equal(afterFull.body.conversion_id, first.body.conversion_id);
    assert.equal(redisNumber(userKey(userId)), USER_PER_DAY);
  });

  test("같은 계정의 동시 시작 둘이 상한을 함께 넘으면 한쪽만 통과한다(원자적 선점) — 거절된 쪽만 되돌린다", async () => {
    const userId = signIn(seedUser());
    redisSet(userKey(userId), USER_PER_DAY - 10);
    const [a, b] = await Promise.all([start({ count: 5 }), start({ count: 6 })]);
    const results = [a, b];
    const passed = results.filter((res) => res.status === 200);
    const rejected = results.filter((res) => res.status === 429);
    assert.equal(passed.length, 1, JSON.stringify(results.map((res) => [res.status, res.body.code])));
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].body.code, "user_daily");
    const accepted = a.status === 200 ? 5 : 6;
    assert.equal(redisNumber(userKey(userId)), USER_PER_DAY - 10 + accepted, "통과한 쪽의 수만 남는다");
    assert.equal(redisNumber(ipKey), accepted);
    assert.equal(profileOf(userId).web_free_used, accepted);
  });

  test("Redis 가 죽어도 계정 상한은 메모리로 센다 — 시작은 막지 않고, 상한을 넘으면 그대로 거절한다", async () => {
    world().redisDown = true;
    const { reserveDayCount } = await import("./day-limits.ts");
    const userId = signIn(seedUser());
    await reserveDayCount(`user:problems:${userId}`, USER_PER_DAY - 5);
    assert.equal((await start({ count: 5 })).status, 200);
    const over = await start({ count: 1 });
    assert.deepEqual([over.status, over.body.code], [429, "user_daily"]);
    assert.equal((await reserveDayCount(`user:problems:${userId}`, 0)).count, USER_PER_DAY, "거절분은 되돌렸다");
  });

  // ── 비결제 + 크레딧보다 많은 시작은 카운터를 건드리기 전에 402(D-065 검수 2의 자리 — 2026-12-28 부터 크레딧 기준) ──

  test("비결제가 크레딧(10)보다 많은 11문제 시작: 402 insufficient_credits(잔액·필요 수) — IP·계정 카운터 0, DB 함수 호출 0, 응답 모양은 DB 함수가 주는 것과 같다", async () => {
    const userId = signIn(seedUser({ credits: 10 }));
    const res = await start({ count: 11 });
    assert.equal(res.status, 402);
    assert.equal(res.body.code, "insufficient_credits");
    assert.deepEqual([res.body.credits, res.body.required], [10, 11]);
    assert.deepEqual(Object.keys(res.body).sort(), ["code", "credits", "error", "required"]);
    assert.equal(redisNumber(ipKey), 0);
    assert.equal(redisNumber(userKey(userId)), 0);
    assert.deepEqual([...world().redis.keys()].filter((key) => key.startsWith("webday:")), [], "하루 카운터를 만들지도 않았다");
    assert.equal(rpcNames().length, 0, "DB 함수를 부르지 않는다");
    assert.equal(profileOf(userId).web_free_used, 0);
    assert.equal(profileOf(userId).credits, 10);

    // 같은 계정이 DB 함수까지 가서 거절당할 때(프로필 조회 실패로 앞단을 건너뜀)와 같은 모양·문구
    world().db.tableErrors.profiles = "timeout";
    const viaDb = await start({ count: 11 });
    delete world().db.tableErrors.profiles;
    assert.equal(startCallCount(), 1, "앞단을 건너뛰면 DB 함수가 최종 판정한다");
    assert.deepEqual(viaDb.body, res.body);
    assert.equal(viaDb.status, 402);
    assert.equal(redisNumber(ipKey), 0, "DB 가 거절해도 IP 선점분은 되돌린다");
    assert.equal(redisNumber(userKey(userId)), 0);
  });

  test("앞단 402 는 크레딧 기준 — 크레딧 5 계정이 6문제는 402(카운터 0), 5문제는 통과", async () => {
    const userId = signIn(seedUser({ webFreeUsed: FREE, credits: 5 }));
    const over = await start({ count: 6 });
    assert.deepEqual([over.status, over.body.code, over.body.credits, over.body.required], [402, "insufficient_credits", 5, 6]);
    assert.equal(rpcNames().length, 0);
    assert.equal(redisNumber(ipKey), 0);
    assert.equal(redisNumber(userKey(userId)), 0);
    const ok = await start({ count: 5 });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.web_free_remaining, 0);
    assert.equal(ok.body.remaining_credits, 0);
    assert.equal(redisNumber(userKey(userId)), 5);
  });

  test("앞단 402 는 결제 회원·재생·만료 계정에는 나가지 않는다 — 결제 회원 30문제 200, 재생은 그대로, 만료는 DB 가 말하는 403", async () => {
    signIn(seedUser({ paid: true, credits: 100, webFreeUsed: FREE }));
    assert.equal((await start({ count: 30 })).status, 200);

    // 재생: 크레딧을 다 쓴 뒤(0)에 같은 request_id 로 다시 와도 앞단이 막지 않는다
    const requestId = randomUUID();
    signIn(seedUser({ credits: 10 }));
    assert.equal((await start({ count: 10, requestId })).status, 200);
    const replay = await start({ count: 10, requestId });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.replayed, true);

    // 만료된 비결제 계정은 DB 함수가 만료(403)로 답한다 — 앞단이 먼저 402 로 가로채지 않는다
    const before = startCallCount();
    const expiredUser = signIn(seedUser({ credits: 5, expiresAt: new Date(world().clock - 1000).toISOString() }));
    const expired = await start({ count: 6 });
    assert.deepEqual([expired.status, expired.body.code], [403, "expired"]);
    assert.equal(startCallCount(), before + 1);
    assert.equal(redisNumber(userKey(expiredUser)), 0, "되돌렸다");
  });

  test("만료된 비결제 계정이 크레딧보다 많이 시작해도 앞단 402 가 아니라 DB 의 403 expired — 카운터는 되돌린다(S6)", async () => {
    const userId = signIn(seedUser({ credits: 5, expiresAt: new Date(world().clock - 1000).toISOString() }));
    const res = await start({ count: 6 });
    assert.deepEqual([res.status, res.body.code], [403, "expired"]);
    assert.deepEqual(Object.keys(res.body).sort(), ["code", "error"]);
    assert.equal(startCallCount(), 1, "DB 함수가 최종 판정했다");
    assert.equal(redisNumber(userKey(userId)), 0);
    assert.equal(redisNumber(ipKey), 0);
    assert.equal(profileOf(userId).web_free_used, 0);
    assert.equal(profileOf(userId).credits, 5);
  });

  // ── 같은 request_id 시작이 겹칠 때 ──
  // B 가 '기존 변환 조회'를 마친 뒤 A(같은 계정·같은 request_id)가 확정되면, B 는 앞단 402·계정/IP 429 로 거절하기 직전에
  // 같은 행을 한 번 더 본다. 있으면 카운터를 되돌린 채 DB 함수로 넘겨 replay(200)를 받는다 — 이전 코드에서도 B 는 200 replayed 였다.

  /** B 의 결제 조회(조회 순서: 변환 → 결제 → 프로필)가 시작될 때 A 가 같은 요청 번호로 확정되게 가짜 DB 에 끼워 넣는다 */
  function commitSameRequestWhenPaymentsRead(userId: string, requestId: string, count: number, mimicCounters: () => void) {
    let fired = false;
    world().db.onQuery = (table) => {
      if (table !== "payments" || fired) return;
      fired = true;
      void world().admin.rpc("start_web_conversion", {
        p_user_id: userId,
        p_problem_count: count,
        p_pdf_name: "중간고사",
        p_request_id: requestId,
        p_image_hashes: Array.from({ length: count }, (_, i) => imageHash(i)),
        p_free_limit: LIMIT_OFF,
        p_max_problems: MAX_RUN,
      });
      mimicCounters(); // A 가 확정하면서 올려 둔 하루 카운터
    };
  }

  test("경합 ① 앞단 402 직전: A 가 10문제를 확정한 뒤(크레딧 5) 같은 요청의 B 는 402 insufficient_credits 가 아니라 200 replayed", async () => {
    const userId = signIn(seedUser());
    const requestId = randomUUID();
    commitSameRequestWhenPaymentsRead(userId, requestId, FREE, () => {
      redisSet(userKey(userId), FREE);
      redisSet(ipKey, FREE);
    });
    const res = await start({ count: FREE, requestId });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.replayed, true);
    assert.equal(world().db.tables.conversions.length, 1);
    assert.equal(res.body.conversion_id, (world().db.tables.conversions[0] as { id: string }).id);
    assert.deepEqual([profileOf(userId).credits, profileOf(userId).web_free_used], [15 - FREE, FREE], "이중 차감 없음");
    assert.equal(redisNumber(userKey(userId)), FREE, "B 는 카운터를 올리지 않는다");
    assert.equal(redisNumber(ipKey), FREE);
  });

  test("경합 ② 계정 하루 상한 직전: A 가 확정한 뒤 같은 요청의 B 는 429 user_daily 가 아니라 200 replayed — B 의 선점분은 되돌린다", async () => {
    const userId = signIn(seedUser());
    const requestId = randomUUID();
    redisSet(userKey(userId), USER_PER_DAY - 7); // 23: A(5) 는 28, B(5) 는 33 > 30 이 되는 자리
    commitSameRequestWhenPaymentsRead(userId, requestId, 5, () => {
      redisSet(userKey(userId), USER_PER_DAY - 2);
      redisSet(ipKey, 5);
    });
    const res = await start({ count: 5, requestId });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.replayed, true);
    assert.equal(world().db.tables.conversions.length, 1);
    assert.equal(redisNumber(userKey(userId)), USER_PER_DAY - 2, "B 가 올렸던 5 는 되돌렸다");
    assert.equal(redisNumber(ipKey), 5);
    assert.equal(profileOf(userId).web_free_used, 5);
  });

  test("경합 ③ IP 하루 상한 직전: A 가 확정한 뒤 같은 요청의 B 는 429 ip_daily 가 아니라 200 replayed — 계정·IP 선점분을 모두 되돌린다", async () => {
    const userId = signIn(seedUser());
    const requestId = randomUUID();
    redisSet(ipKey, IP_PER_DAY - 7);
    commitSameRequestWhenPaymentsRead(userId, requestId, 5, () => {
      redisSet(userKey(userId), 5);
      redisSet(ipKey, IP_PER_DAY - 2);
    });
    const res = await start({ count: 5, requestId });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.replayed, true);
    assert.equal(redisNumber(userKey(userId)), 5);
    assert.equal(redisNumber(ipKey), IP_PER_DAY - 2);
  });

  test("경합 ④ IP 계정 수 상한 직전도 같다 — 네 번째 계정으로 보여도 같은 요청의 확정된 행이 있으면 200 replayed", async () => {
    const userId = signIn(seedUser());
    const requestId = randomUUID();
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
    world().redis.set(`webday:ip:accounts:${HOME_IP}:${day}`, new Set([randomUUID(), randomUUID(), randomUUID()]));
    commitSameRequestWhenPaymentsRead(userId, requestId, 2, () => {});
    const res = await start({ count: 2, requestId });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.replayed, true);
    assert.equal(redisNumber(userKey(userId)), 0);
    assert.equal(redisNumber(ipKey), 0);
  });

  test("경합 ⑤ 다시 봐도 행이 없으면 원래 거절 그대로 — 다른 계정의 같은 request_id 는 replay 로 보지 않는다", async () => {
    const userId = signIn(seedUser());
    const requestId = randomUUID();
    redisSet(userKey(userId), USER_PER_DAY);
    let fired = false;
    world().db.onQuery = (table) => {
      if (table !== "payments" || fired) return;
      fired = true;
      world().db.tables.conversions.push({ id: randomUUID(), user_id: randomUUID(), request_id: requestId }); // 남의 행
    };
    const res = await start({ count: 1, requestId });
    assert.deepEqual([res.status, res.body.code], [429, "user_daily"]);
    assert.equal(redisNumber(userKey(userId)), USER_PER_DAY);
    assert.equal(startCallCount(), 0, "거절은 DB 함수까지 가지 않는다");
  });

  test("경합 ⑥ 거절 직전의 재조회가 DB 오류면 원래 거절 그대로 — 오류 한 번으로 거절을 건너뛰고 DB 함수까지 가지 않는다", async () => {
    /** 변환 표 조회 중 두 번째(거절 직전 재확인)만 실패시킨다. 첫 조회(재생 판정)는 정상이라 요청은 거절 판정까지 간다. 읽은 횟수를 돌려준다. */
    const failSecondConversionsRead = () => {
      let seen = 0;
      world().db.onQuery = (table) => {
        if (table !== "conversions") return;
        seen += 1;
        if (seen === 2) world().db.tableErrors.conversions = "down";
      };
      return () => seen;
    };
    const restoreConversionsRead = () => {
      world().db.onQuery = null;
      delete world().db.tableErrors.conversions;
    };

    // (가) 계정 하루 상한(429): 선점했던 카운터는 되돌려 선점 전 값 그대로
    const userId = signIn(seedUser());
    redisSet(userKey(userId), USER_PER_DAY);
    redisSet(ipKey, 7);
    const readsA = failSecondConversionsRead();
    const daily = await start({ count: 1 });
    restoreConversionsRead();
    assert.equal(readsA(), 2, "재조회까지 갔다(이 시험이 빈 시험이 아니다)");
    assert.deepEqual([daily.status, daily.body.code], [429, "user_daily"]);
    assert.equal(redisNumber(userKey(userId)), USER_PER_DAY, "계정 카운터는 선점 전 값");
    assert.equal(redisNumber(ipKey), 7, "IP 카운터는 선점 전 값");
    assert.equal(startCallCount(), 0, "DB 함수를 부르지 않았다");
    assert.equal(world().db.tables.conversions.length, 0, "변환이 만들어지지 않았다");

    // (나) 앞단 402: 카운터는 처음부터 건드리지 않고, 마찬가지로 DB 함수까지 가지 않는다
    const otherId = signIn(seedUser({ credits: 10 }));
    const readsB = failSecondConversionsRead();
    const overFree = await start({ count: 11 });
    restoreConversionsRead();
    assert.equal(readsB(), 2, "재조회까지 갔다");
    assert.deepEqual([overFree.status, overFree.body.code], [402, "insufficient_credits"]);
    assert.equal(redisNumber(userKey(otherId)), 0);
    assert.equal(redisNumber(ipKey), 7);
    assert.equal(startCallCount(), 0, "DB 함수를 부르지 않았다");
    assert.equal(profileOf(otherId).web_free_used, 0);
    assert.equal(world().db.tables.conversions.length, 0);
  });

  test("DB 함수가 실패하면 500 start_failed, 선점한 IP 문제 수를 되돌린다(음수가 되지 않는다)", async () => {
    signIn(seedUser());
    world().db.rpcErrors.start_web_conversion = "connection reset";
    for (let i = 0; i < 2; i++) {
      const res = await start({ count: 2 });
      assert.equal(res.status, 500);
      assert.equal(res.body.code, "start_failed");
      assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 0);
    }
  });

  test("Redis 가 죽으면 메모리로 센다 — 네 번째 계정 거절은 유지, 시작은 막지 않는다", async () => {
    world().redisDown = true;
    const headers = { "x-forwarded-for": "58.120.9.9" };
    for (let i = 0; i < 3; i++) {
      signIn(seedUser());
      await startOk({ headers });
    }
    signIn(seedUser());
    assert.equal((await start({ headers })).status, 429);
  });

  test("결제 회원은 IP 상한·데이터센터 차단·웹 무료 한도를 적용하지 않는다", async () => {
    signIn(seedUser({ paid: true, credits: 50, webFreeUsed: FREE }));
    world().datacenterIps.add(HOME_IP);
    redisSet(`webday:ip:problems:${HOME_IP}`, IP_PER_DAY);
    redisSet("ocrcost:web_free", 100_000_000);
    const res = await start({ count: 5 });
    assert.equal(res.status, 200);
    assert.equal(res.body.paid, true);
    assert.equal(res.body.web_free_remaining, null);
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), IP_PER_DAY);
  });

  test("무료 계정: 데이터센터 IP 403, 웹 무료 비용 상한 503", async () => {
    signIn(seedUser());
    world().datacenterIps.add(HOME_IP);
    const dc = await start();
    assert.equal(dc.status, 403);
    assert.equal(dc.body.code, "datacenter_ip");
    world().datacenterIps.clear();
    redisSet("ocrcost:web_free", 10_000_000);
    const capped = await start();
    assert.equal(capped.status, 503);
    assert.equal(capped.body.code, "web_free_cost_cap");
    assert.equal(rpcNames().length, 0);
  });

  test("웹 무료 하루 비용 상한 기본값은 $10 — $9.99 까지는 시작하고 $10 부터 막는다(환경변수로 바꾸기 전)", async () => {
    assert.equal(webFreeDailyCostLimitUsd(), 10, "env 가 없을 때의 기본값");
    signIn(seedUser());
    redisSet("ocrcost:web_free", 9_990_000);
    assert.equal((await start()).status, 200, "$9.99 는 아직 열려 있다");
    signIn(seedUser());
    redisSet("ocrcost:web_free", 10_000_000);
    const capped = await start();
    assert.equal(capped.status, 503);
    assert.equal(capped.body.code, "web_free_cost_cap");
  });

  test("결제 여부를 확인하지 못하면 503 paid_check_failed(무료로 잘못 보고 상한을 건너뛰지 않는다)", async () => {
    signIn(seedUser());
    world().db.tableErrors.payments = "timeout";
    const res = await start();
    assert.equal(res.status, 503);
    assert.equal(res.body.code, "paid_check_failed");
    assert.equal(rpcNames().length, 0);
  });

  test("끄기 스위치(env·DB) → 403 disabled", async () => {
    signIn(seedUser());
    process.env.WEB_CONVERT_KILL_SWITCH = "true\n";
    assert.equal((await start()).body.code, "disabled");
    delete process.env.WEB_CONVERT_KILL_SWITCH;
    world().db.tables.service_flags.push({ key: "web_convert_disabled", value: true });
    const res = await start();
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "disabled");
    assert.equal(rpcNames().length, 0);
  });

  test("본문 검증: 31문제·잘못된 request_id·지문 개수/형식. 대문자 지문은 소문자로 저장", async () => {
    signIn(seedUser());
    assert.equal((await start({ count: MAX_RUN + 1 })).body.code, "bad_body");
    assert.equal((await start({ count: 0, hashes: [] })).body.code, "bad_body");
    assert.equal((await start({ requestId: "abc" })).body.code, "invalid_request_id");
    assert.equal((await start({ count: 2, hashes: [imageHash(0)] })).body.code, "invalid_hashes");
    assert.equal((await start({ hashes: ["z".repeat(64)] })).body.code, "invalid_hashes");
    assert.equal(rpcNames().length, 0);
    const id = await startOk({ hashes: [imageHash(0).toUpperCase()] });
    assert.equal(itemOf(id, 0).image_sha256, imageHash(0));
  });

  test("request_id 는 대소문자가 달라도 같은 요청이다", async () => {
    signIn(seedUser());
    const requestId = randomUUID();
    const first = await start({ requestId: requestId.toUpperCase() });
    const second = await start({ requestId });
    assert.equal(second.body.replayed, true);
    assert.equal(second.body.conversion_id, first.body.conversion_id);
  });

  test("IPv6 는 /64 가 같으면 한 곳으로 센다 — 끝자리를 바꿔도 네 번째 계정은 429", async () => {
    for (let i = 1; i <= 3; i++) {
      signIn(seedUser());
      await startOk({ headers: { "x-forwarded-for": `2001:db8:1:2::${i}` } });
    }
    signIn(seedUser());
    const res = await start({ headers: { "x-forwarded-for": "2001:0DB8:1:2:abcd::9" } });
    assert.equal(res.status, 429);
    assert.equal(res.body.code, "ip_daily");
    assert.equal(redisNumber("webday:ip:problems:2001:db8:1:2::/64"), 3);

    world().replies.gemini.push(geminiOk());
    const page = { upload_id: randomUUID(), page_index: 0, image: image(0, "image/jpeg") };
    await invoke(detectPOST, request("/api/web-convert/detect", page, { "x-forwarded-for": "2001:db8:1:2::77" }));
    assert.equal(redisNumber("webday:detect:ip:2001:db8:1:2::/64"), 1);
  });

  test("결제 확인 뒤 시작 사이에 결제가 끝나면 무료 체험의 IP 셈에 넣지 않는다", async () => {
    const userId = signIn(seedUser());
    const real = world().admin.rpc.bind(world().admin);
    world().admin.rpc = (async (name: string, args: Record<string, unknown>) => {
      if (name === "start_web_conversion") {
        world().db.tables.payments.push({ id: randomUUID(), user_id: userId, status: "completed", amount: 9900 });
      }
      return real(name, args);
    }) as unknown as typeof real;
    const res = await start({ count: 2 });
    assert.equal(res.body.paid, true);
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 0);
    assert.deepEqual([...world().redis.keys()].filter((key) => key.startsWith("webday:ip:accounts:")), []);
  });

  test("DB 가 한도 인자를 거절하면(invalid_limits) 500 server_config — 선점분은 되돌린다", async () => {
    signIn(seedUser());
    const real = world().admin.rpc.bind(world().admin);
    world().admin.rpc = (async (name: string, args: Record<string, unknown>) =>
      real(name, name === "start_web_conversion" ? { ...args, p_free_limit: null } : args)) as unknown as typeof real;
    const res = await start({ count: 2 });
    assert.equal(res.status, 500);
    assert.equal(res.body.code, "server_config");
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 0);
  });

  // ── 이메일 지문(0032) — 2026-12-28 부터 웹 무료 누적 한도는 꺼졌다. 재가입 반복을 막는 것은 가입 크레딧을 다시 주지 않는
  // 0032 grant_signup_credits 이고, 여기 start 는 지문으로 사용 수(web_free_used)를 이어받아 '기록'만 한다 ──

  const LEDGER_KEY = "ledger-test-key-".repeat(3); // 32자 이상이어야 '키 있음'

  /** 시험 중 로그를 모은다(installWorld 가 평소엔 로그를 삼킨다). 각 줄 앞에 `[error] ` 같은 수준 표시가 붙는다. */
  function captureLogs() {
    const lines: string[] = [];
    const saved = { log: console.log, info: console.info, warn: console.warn, error: console.error };
    const record = (level: string) => (...args: unknown[]) =>
      void lines.push(`[${level}] ${args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ")}`);
    console.log = record("log");
    console.info = record("info");
    console.warn = record("warn");
    console.error = record("error");
    return { lines, stop: () => Object.assign(console, saved) };
  }

  /** 로그 전체에 이 값들이 하나도 없어야 한다(이메일 원문·키·지문은 로그에 남기지 않는다) */
  function assertNoSecrets(lines: string[], secrets: Array<string | undefined>, message: string) {
    const logged = lines.join("\n");
    for (const secret of secrets) {
      if (secret) assert.ok(!logged.includes(secret), `${message}: 로그에 '${secret.slice(0, 6)}…' 가 있다`);
    }
  }

  const startCall = () => world().db.rpcCalls.filter((call) => call.name === "start_web_conversion").at(-1);

  test("이메일 지문: 키가 있으면 DB 함수에 p_email_hmac(소문자 16진수 64자)을 넘기고, 로그에 이메일·지문을 싣지 않는다", async () => {
    process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
    const email = "teacher.kim@example.com";
    signIn(seedUser({ email }));
    const logs = captureLogs();
    try {
      const res = await start({ count: 2 });
      assert.equal(res.status, 200, JSON.stringify(res.body));
    } finally {
      logs.stop();
    }
    const hmac = startCall()?.args.p_email_hmac;
    assert.match(String(hmac), /^[0-9a-f]{64}$/);
    const expected = emailLedgerHmac(email, LEDGER_KEY);
    assert.ok(expected.ok);
    assert.equal(hmac, expected.hmac);
    assertNoSecrets(logs.lines, [email, String(hmac), LEDGER_KEY], "성공 경로");
  });

  test("이메일 지문: 탈퇴 전 10문제를 쓴 같은 이메일의 새 계정 — 가입 크레딧이 없으면(0) 402 insufficient_credits, 크레딧이 있으면 200(사용 수는 이어받아 기록)", async () => {
    process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
    const email = "again@example.com";
    const ledger = emailLedgerHmac(email, LEDGER_KEY);
    assert.ok(ledger.ok);
    world().db.ledger.set(ledger.hmac, FREE); // 탈퇴 때 원장에 남은 사용 수
    // 실제 가입에서는 0032 가 이 계정에 가입 크레딧을 주지 않는다(크레딧 0)
    const none = signIn(seedUser({ email, credits: 0 }));
    const blocked = await start({ count: 1 });
    assert.deepEqual([blocked.status, blocked.body.code], [402, "insufficient_credits"]);
    assert.equal(profileOf(none).web_free_used, 0, "거절은 기록하지 않는다(앞단에서 끝난다)");
    assert.equal(world().db.tables.conversions.length, 0);
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 0);

    // 크레딧을 가진 같은 메일함(예: 충전·지급) — 웹 무료 한도는 없으니 통과하고, 이어받은 사용 수에 더해 기록한다
    const userId = signIn(seedUser({ email: "again+2@example.com", credits: 3 }));
    const res = await start({ count: 1 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(profileOf(userId).web_free_used, FREE + 1);
    assert.equal(profileOf(userId).credits, 2);
  });

  test("시험 도구: 이메일을 안 준 계정끼리는 서로 다른 메일함이다 — 키를 켜도 한 계정이 쓴 무료 횟수를 다른 계정이 이어받지 않는다", async () => {
    process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
    const first = seedUser();
    const second = seedUser();
    const emails = world().db.tables.profiles.map((p) => p.email);
    assert.equal(new Set(emails).size, 2, "기본 이메일이 계정마다 달라야 한다");
    signIn(first);
    assert.equal((await start({ count: 5 })).status, 200);
    assert.equal(profileOf(first).web_free_used, 5);
    signIn(second);
    const res = await start({ count: 1 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(profileOf(second).web_free_used, 1, "첫 계정이 쓴 5문제를 이어받지 않는다");
  });

  test("이메일 지문: 일부를 이어받아도 크레딧만큼 쓴다(8개 사용 이력 + 크레딧 15 → 3문제 200, 사용 수 11)", async () => {
    process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
    const email = "partly@example.com";
    const ledger = emailLedgerHmac(email, LEDGER_KEY);
    assert.ok(ledger.ok);
    world().db.ledger.set(ledger.hmac, FREE - 2);
    const userId = signIn(seedUser({ email }));
    const ok = await start({ count: 3 });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.web_free_remaining, 12);
    assert.equal(profileOf(userId).web_free_used, FREE + 1);
  });

  test("이메일 지문: 키가 없으면 인자를 빼고 그대로 진행(200) — 경고 한 줄, 이메일 원문은 로그에 없다", async () => {
    const email = "nokey@example.com";
    signIn(seedUser({ email }));
    const logs = captureLogs();
    try {
      const res = await start({ count: 2 });
      assert.equal(res.status, 200, JSON.stringify(res.body));
    } finally {
      logs.stop();
    }
    assert.ok(!("p_email_hmac" in (startCall()?.args ?? {})), "키가 없으면 p_email_hmac 인자를 넣지 않는다");
    const warned = logs.lines.filter((line) => line.includes("email ledger"));
    assert.equal(warned.length, 1);
    assert.ok(warned[0].startsWith("[warn]"), "운영이 아니면 경고(오류 아님)");
    assert.ok(warned[0].includes("missing_key"));
    assertNoSecrets(logs.lines, [email], "키 없음");
  });

  test("이메일 지문: 너무 짧은 키(32자 미만)도 '키 없음' — 인자를 빼고 진행, 로그에 짧은 키 값도 없다", async () => {
    const shortKey = "short-key-do-not-log";
    process.env.EMAIL_LEDGER_HMAC_KEY = shortKey;
    const email = "shortkey@example.com";
    signIn(seedUser({ email }));
    const logs = captureLogs();
    try {
      assert.equal((await start()).status, 200);
    } finally {
      logs.stop();
    }
    assert.ok(!("p_email_hmac" in (startCall()?.args ?? {})));
    assert.ok(logs.lines.some((line) => line.includes("email ledger")));
    assertNoSecrets(logs.lines, [email, shortKey], "짧은 키");
  });

  // ── 운영 배포(VERCEL_ENV=production)에서 지문 키가 없을 때: 조용히 뚫리지 않게 막는다(fail-closed) ──
  // 키가 없으면 DB 가 탈퇴 원장뿐 아니라 '같은 메일함의 다른 계정' 대조까지 건너뛰어, 탈퇴 없이도 무료 문제를 반복해 얻을 수 있다.

  const BAD_KEYS: Array<[string, string | undefined]> = [
    ["키 없음", undefined],
    ["빈 값", ""],
    ["공백뿐", "   "],
    ["너무 짧은 키", "short-key-do-not-log"],
    ["31자(한 글자 모자람)", "k".repeat(31)],
  ];

  for (const [name, key] of BAD_KEYS) {
    test(`이메일 지문(운영): ${name} → 새 시작은 500 server_config — DB 함수·차감·IP 셈 없음, 로그엔 고정 문구만`, async () => {
      process.env.VERCEL_ENV = "production";
      if (key === undefined) delete process.env.EMAIL_LEDGER_HMAC_KEY;
      else process.env.EMAIL_LEDGER_HMAC_KEY = key;
      const email = "prod.nokey@example.com";
      const userId = signIn(seedUser({ email }));
      const logs = captureLogs();
      let res;
      try {
        res = await start({ count: 2 });
      } finally {
        logs.stop();
      }
      assert.equal(res.status, 500);
      assert.equal(res.body.code, "server_config");
      assert.deepEqual(Object.keys(res.body).sort(), ["code", "error"]);
      assert.ok(!rpcNames().includes("start_web_conversion"), "DB 함수를 부르지 않는다");
      assert.equal(profileOf(userId).credits, 15);
      assert.equal(profileOf(userId).web_free_used, 0);
      assert.equal(world().db.tables.conversions.length, 0);
      assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 0, "IP 문제 수 셈이 남지 않는다");
      const tagged = logs.lines.filter((line) => line.includes("[email-ledger] missing key"));
      assert.equal(tagged.length, 1, logs.lines.join("\n"));
      assert.ok(tagged[0].startsWith("[error]"), "운영자가 오류 수준 로그로 찾는다");
      assertNoSecrets(logs.lines, [email, key?.trim()], name);
    });
  }

  test("이메일 지문(운영): 키가 정상이면 막지 않는다 — 지문이 DB 함수로 간다", async () => {
    process.env.VERCEL_ENV = "production";
    process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
    signIn(seedUser({ email: "prod.ok@example.com" }));
    const res = await start({ count: 2 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(String(startCall()?.args.p_email_hmac), /^[0-9a-f]{64}$/);
  });

  for (const env of [undefined, "preview", "development"]) {
    test(`이메일 지문(${env ?? "VERCEL_ENV 없음"}): 시험·미리보기 배포에서는 키가 없어도 지금처럼 진행(200) — 경고만`, async () => {
      if (env) process.env.VERCEL_ENV = env;
      const email = "nonprod@example.com";
      signIn(seedUser({ email }));
      const logs = captureLogs();
      try {
        assert.equal((await start({ count: 2 })).status, 200);
      } finally {
        logs.stop();
      }
      assert.ok(!("p_email_hmac" in (startCall()?.args ?? {})));
      assert.ok(logs.lines.some((line) => line.startsWith("[warn]") && line.includes("email ledger")));
      assert.ok(!logs.lines.some((line) => line.includes("[email-ledger] missing key")), "운영이 아니면 오류 로그를 올리지 않는다");
      assertNoSecrets(logs.lines, [email], "운영 아님");
    });
  }

  test("이메일 지문(운영): 키가 빠져도 이미 시작된 같은 request_id 의 재생은 그대로 돌려준다(새 무료 문제가 생기지 않는다) — 오류 로그는 남긴다", async () => {
    process.env.VERCEL_ENV = "production";
    process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
    const userId = signIn(seedUser({ email: "replay.prod@example.com" }));
    const requestId = randomUUID();
    const first = await start({ count: 2, requestId });
    assert.equal(first.status, 200);

    delete process.env.EMAIL_LEDGER_HMAC_KEY; // 그 뒤 배포에서 키가 빠졌다
    const logs = captureLogs();
    let again;
    try {
      again = await start({ count: 2, requestId });
    } finally {
      logs.stop();
    }
    assert.equal(again.status, 200);
    assert.equal(again.body.replayed, true);
    assert.equal(again.body.conversion_id, first.body.conversion_id);
    assert.equal(profileOf(userId).credits, 13);
    assert.ok(logs.lines.some((line) => line.startsWith("[error]") && line.includes("[email-ledger] missing key")));

    // 같은 계정이 새 request_id 로 새로 시작하려는 것은 막힌다
    const fresh = await start({ count: 1 });
    assert.equal(fresh.status, 500);
    assert.equal(fresh.body.code, "server_config");
    assert.equal(profileOf(userId).credits, 13);
  });

  test("이메일 지문(운영): 키는 있는데 로그인 이메일을 지문으로 만들 수 없으면(invalid_email) 막지 않는다 — 회원이 만든 상황이 아니다", async () => {
    process.env.VERCEL_ENV = "production";
    process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
    signIn(seedUser({ email: "" }));
    assert.equal((await start()).status, 200);
    assert.ok(!("p_email_hmac" in (startCall()?.args ?? {})));
  });

  test("이메일 지문: 대문자·별칭 변형도 같은 메일함으로 본다(원장 again@gmail.com ↔ 재가입 A.gain+1@Googlemail.com)", async () => {
    process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
    const original = emailLedgerHmac("again@gmail.com", LEDGER_KEY);
    assert.ok(original.ok);
    world().db.ledger.set(original.hmac, FREE); // 탈퇴 때 원장에 남은 사용 수
    const userId = signIn(seedUser({ email: "A.gain+1@Googlemail.com" }));
    const res = await start({ count: 1 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(startCall()?.args.p_email_hmac, original.hmac, "별칭을 접은 값의 지문이 간다");
    assert.equal(profileOf(userId).credits, 14);
    assert.equal(profileOf(userId).web_free_used, FREE + 1, "원장의 사용 수를 이어받아 기록한다");
  });

  // 탈퇴하지 않아도 같은 메일함의 다른 활성 계정이 쓴 수를 이어받는다(0032 email_identity_resolve).
  // 이 대조는 지문을 보냈을 때만 일어난다 — 키가 빠지면 이것도 같이 꺼진다(그래서 운영은 키 없이 시작을 막는다).
  test("이메일 지문: 탈퇴 없이도 같은 메일함의 다른 활성 계정(별칭 변형)이 쓴 수를 이어받아 기록한다", async () => {
    process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
    const first = seedUser({ email: "mailbox@gmail.com", webFreeUsed: FREE });
    // GoTrue 로 직접 만든 별칭 계정(앱 가입 라우트는 +별칭·점을 막지만 거기를 거치지 않는 길)
    const second = signIn(seedUser({ email: "m.ailbox+2@Googlemail.com" }));
    const res = await start({ count: 1 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(profileOf(second).credits, 14);
    assert.equal(profileOf(second).web_free_used, FREE + 1);
    assert.equal(profileOf(first).web_free_used, FREE, "먼저 만든 계정의 값은 그대로");
  });

  test("이메일 지문: 지문 목록(email_hmacs)에 이 메일함이 있는 다른 계정(이메일을 바꾼 계정)의 사용 수도 이어받는다", async () => {
    process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
    const mailbox = emailLedgerHmac("moved@example.com", LEDGER_KEY);
    assert.ok(mailbox.ok);
    const old = seedUser({ email: "new.address@example.org", webFreeUsed: FREE - 1 });
    (world().db.tables.profiles.find((p) => p.id === old) as Record<string, unknown>).email_hmacs = [mailbox.hmac];
    const moved = signIn(seedUser({ email: "moved@example.com" }));
    const res = await start({ count: 2 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(profileOf(moved).web_free_used, FREE + 1, "이전 계정의 9에 이번 2를 더한다");
  });

  test("이메일 지문: 다른 메일함 계정의 사용 수는 이어받지 않는다", async () => {
    process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
    seedUser({ email: "someone.else@gmail.com", webFreeUsed: FREE });
    seedUser({ email: "ab@example.com", webFreeUsed: FREE }); // gmail 이 아니면 점이 의미를 가진다 — a.b@ 와 ab@ 는 다른 사람
    const userId = signIn(seedUser({ email: "a.b@example.com" }));
    assert.equal((await start({ count: 1 })).status, 200);
    assert.equal(profileOf(userId).web_free_used, 1);
  });

  test("이메일 지문: 지문 없이(시험·미리보기에서 키가 없을 때) 시작하면 같은 메일함 대조가 꺼진다 — 운영이 키 없이 시작을 막는 이유", async () => {
    seedUser({ email: "mailbox@gmail.com", webFreeUsed: FREE });
    const userId = signIn(seedUser({ email: "mailbox+2@gmail.com" }));
    assert.equal((await start({ count: 1 })).status, 200);
    assert.equal(profileOf(userId).web_free_used, 1, "이어받지 못했다");
  });

  // (한 시험에서 두 번 가입시키면 앞 계정이 '같은 메일함의 다른 활성 계정'이 되어 만료 판정이 가려진다 — 따로 돈다)
  for (const [name, expiresInMs, expectedUsed] of [
    ["아직 하루 남은 행은 이어받는다", 86_400_000, FREE + 1],
    ["방금 만료된 행은 이어받지 않는다", -1, 1],
  ] as const) {
    test(`이메일 지문: 원장 행의 보유 기간(탈퇴 후 1년) — ${name}`, async () => {
      process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
      const email = "oldleaver@example.com";
      const ledger = emailLedgerHmac(email, LEDGER_KEY);
      assert.ok(ledger.ok);
      world().db.ledger.set(ledger.hmac, FREE);
      world().db.ledgerExpiresAt.set(ledger.hmac, world().clock + expiresInMs);
      const userId = signIn(seedUser({ email }));
      assert.equal((await start({ count: 1 })).status, 200);
      assert.equal(profileOf(userId).web_free_used, expectedUsed);
    });
  }

  test("이메일 지문: 다른 메일함은 접히지 않는다(다른 도메인·gmail 이 아닌 곳의 점은 다른 사람)", async () => {
    process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
    for (const used of ["again@gmail.com", "a.b@example.com"]) {
      const ledger = emailLedgerHmac(used, LEDGER_KEY);
      assert.ok(ledger.ok);
      world().db.ledger.set(ledger.hmac, FREE);
    }
    const other = signIn(seedUser({ email: "again@outlook.com" }));
    assert.equal((await start({ count: 1 })).status, 200);
    assert.equal(profileOf(other).web_free_used, 1, "이어받지 않았다");
    const dotless = signIn(seedUser({ email: "ab@example.com" }));
    assert.equal((await start({ count: 1 })).status, 200);
    assert.equal(profileOf(dotless).web_free_used, 1, "이어받지 않았다");
  });

  test("이메일 지문: 로그인 이메일이 비었으면(지문을 만들 수 없음) 인자를 빼고 진행", async () => {
    process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
    signIn(seedUser({ email: "" }));
    assert.equal((await start()).status, 200);
    assert.ok(!("p_email_hmac" in (startCall()?.args ?? {})));
  });

  test("이메일 지문: DB 가 지문 형식 오류(invalid_email_hmac)를 돌려주면 500 server_config — 회원 잘못이 아니고 선점분은 되돌린다", async () => {
    process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
    const email = "bughunt@example.com";
    signIn(seedUser({ email }));
    const real = world().admin.rpc.bind(world().admin);
    world().admin.rpc = (async (name: string, args: Record<string, unknown>) =>
      real(name, name === "start_web_conversion" ? { ...args, p_email_hmac: "not-a-fingerprint" } : args)) as unknown as typeof real;
    const logs = captureLogs();
    let res;
    try {
      res = await start({ count: 2 });
    } finally {
      logs.stop();
    }
    assert.equal(res.status, 500);
    assert.equal(res.body.code, "server_config");
    assert.deepEqual(Object.keys(res.body).sort(), ["code", "error"]);
    assert.equal(redisNumber(`webday:ip:problems:${HOME_IP}`), 0);
    assert.equal(world().db.tables.conversions.length, 0);
    const logged = logs.lines.filter((line) => line.includes("invalid_email_hmac"));
    assert.equal(logged.length, 1, "서버 버그라 로그가 남아야 한다");
    assert.ok(logged[0].startsWith("[error]"));
    // 이메일 원문뿐 아니라 키·진짜 지문·DB 가 거절한 값도 로그에 없어야 한다
    const fingerprint = emailLedgerHmac(email, LEDGER_KEY);
    assert.ok(fingerprint.ok);
    assertNoSecrets(logs.lines, [email, LEDGER_KEY, fingerprint.hmac, "not-a-fingerprint"], "invalid_email_hmac");
  });

  test("이메일 지문: 같은 request_id 재생은 지문이 있든 없든 같은 결과 — 이중 차감 없음", async () => {
    const email = "replay@example.com";
    const userId = signIn(seedUser({ email }));
    const requestId = randomUUID();
    const first = await start({ count: 2, requestId }); // 키 없음 → 지문 없이 시작
    assert.equal(first.status, 200);
    const withoutKey = await start({ count: 2, requestId });

    process.env.EMAIL_LEDGER_HMAC_KEY = LEDGER_KEY;
    const ledger = emailLedgerHmac(email, LEDGER_KEY);
    assert.ok(ledger.ok);
    world().db.ledger.set(ledger.hmac, 5); // 원장에 더 큰 값이 있어도 재생은 앞서 확정한 결과를 그대로
    const withKey = await start({ count: 2, requestId });
    assert.ok("p_email_hmac" in (startCall()?.args ?? {}), "이번에는 지문이 함께 갔다");

    assert.equal(withoutKey.status, 200);
    assert.equal(withKey.status, 200);
    assert.deepEqual(withKey.body, withoutKey.body);
    assert.equal(withKey.body.replayed, true);
    assert.equal(withKey.body.conversion_id, first.body.conversion_id);
    assert.equal(profileOf(userId).credits, 13);
    assert.equal(profileOf(userId).web_free_used, 2);
    assert.equal(world().db.tables.conversions.length, 1);
  });

  test("하루 카운터의 선점 되돌리기는 두 번 불러도 한 번만 뺀다(Redis·메모리)", async () => {
    const { reserveDayCount } = await import("./day-limits.ts");
    for (const redisDown of [false, true]) {
      world().redisDown = redisDown;
      const name = `test:release:${randomUUID()}`;
      await reserveDayCount(name, 3);
      const second = await reserveDayCount(name, 2);
      await second.release();
      await second.release();
      assert.equal((await reserveDayCount(name, 0)).count, 3, String(redisDown));
    }
  });
});

// ── 문제 인식 ──

describe("problem", () => {
  test("성공 흐름: 시작 → 2문제 인식 → 마무리(2차감). 지시문은 서버가 붙이고 원본 이미지를 보낸다", async () => {
    const userId = signIn(seedUser());
    const id = await startOk({ count: 2 });

    const first = await recognize(id, 0, { mathpix: [mathpixOk("x^2 의 값")] });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.status, "ok");
    assert.equal(first.body.idx, 0);
    assert.equal((first.body.problem as unknown as { number: number }).number, 1);
    assert.match(JSON.stringify(first.body.problem), /1\+1의 값은\?/);

    const mathpix = world().calls.mathpix[0];
    assert.deepEqual(mathpix.body.formats, ["text"]);
    assert.equal(mathpix.body.src, `data:image/png;base64,${image(0).data}`);
    assert.equal(mathpix.timeoutMs, 15_000);

    const claude = world().calls.claude[0];
    assert.equal(claude.body.model, "claude-sonnet-5-5");
    // 5.5 에는 서버 완성본 지시문(요청 본문에 클라이언트 글이 지시문으로 들어갈 자리가 없다)
    assert.ok(JSON.stringify(claude.body.system).includes(JSON.stringify(PROBLEM_PROMPT_SONNET_5_5).slice(1, -1)));
    const content = (claude.body.messages as Array<{ content: Array<Record<string, never>> }>)[0].content;
    assert.equal((content[0] as unknown as { source: { data: string } }).source.data, image(0).data);
    assert.match((content[1] as unknown as { text: string }).text, /x\^2 의 값/);
    assert.ok(claude.timeoutMs! > 0 && claude.timeoutMs! <= 40_000);

    assert.equal((await recognize(id, 1)).body.status, "ok");
    const done = await finish(id);
    assert.deepEqual(done.body, {
      status: "completed",
      ok_count: 2,
      refunded: 0,
      remaining_credits: 13,
      web_free_remaining: 13,
    });
    assert.equal(profileOf(userId).web_free_used, 2);
    assert.ok(itemOf(id, 0).est_cost_usd > 0);
    assert.ok(redisNumber("ocrcost:web_free") > 0);
    assert.ok(redisNumber("ocrcost:claude") > 0);
    assert.ok(redisNumber("ocrcost:mathpix") > 0);

    const again = await finish(id);
    assert.equal(again.body.refunded, 0);
    assert.equal(profileOf(userId).credits, 13);
  });

  test("실패한 문제는 마무리 때 돌려받는다(크레딧·웹 무료 한도 모두)", async () => {
    const userId = signIn(seedUser());
    const id = await startOk({ count: 2 });
    await recognize(id, 0);
    const failed = await recognize(id, 1, { mathpix: [{ status: 400, json: { error: "bad image" } }], claude: [] });
    assert.deepEqual(failed.body, { status: "failed", idx: 1, reason: "unreadable", retryable: false });
    const done = await finish(id);
    assert.equal(done.body.refunded, 1);
    assert.equal(done.body.ok_count, 1);
    // 응답은 환불까지 반영한 값 — 남은 크레딧 14, 무료 칸도 그 크레딧 그대로
    assert.deepEqual([done.body.remaining_credits, done.body.web_free_remaining], [14, 14]);
    assert.equal(profileOf(userId).credits, 14);
    assert.equal(profileOf(userId).web_free_used, 1);
  });

  test("결제 회원의 비용은 웹 무료 상한에 넣지 않는다", async () => {
    signIn(seedUser({ paid: true }));
    const id = await startOk();
    await recognize(id, 0);
    assert.equal(redisNumber("ocrcost:web_free"), 0);
    assert.ok(redisNumber("ocrcost:claude") > 0);
  });

  test("지문이 다른 이미지 → 409 image_mismatch, AI 호출 없음", async () => {
    signIn(seedUser());
    const id = await startOk();
    const res = await problem(id, 0, { idx: 0, image: image(7) });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "image_mismatch");
    assert.equal(aiCallCount(), 0);
  });

  test("남의 변환 ID 는 404(문제·마무리 모두), 주인의 변환은 그대로", async () => {
    const owner = signIn(seedUser());
    const id = await startOk();
    signIn(seedUser());
    const res = await problem(id, 0);
    assert.equal(res.status, 404);
    assert.equal((await finish(id)).status, 404);
    assert.equal((await finish(randomUUID())).status, 404);
    assert.equal((await problem("not-a-uuid", 0)).status, 404);
    assert.equal(aiCallCount(), 0);
    assert.equal(conversionOf(id).status, "started");
    assert.equal(profileOf(owner).credits, 14);
  });

  test("성공한 칸·세 번 실패한 칸은 다시 못 부른다", async () => {
    signIn(seedUser());
    const id = await startOk({ count: 2 });
    await recognize(id, 0);
    assert.equal((await problem(id, 0)).body.code, "already_ok");
    // 일시 오류(service_outage)는 시도 상한(3)까지 다시 할 수 있다
    for (let i = 0; i < 3; i++) {
      const failed = await recognize(id, 1, { claude: [claudeOverloaded(), claudeOverloaded()] });
      assert.equal(failed.body.status, "failed");
      assert.equal(failed.body.retryable, true);
    }
    assert.equal(itemOf(id, 1).attempts, 3);
    const res = await problem(id, 1);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "attempts_exhausted");
  });

  test("읽을 수 없는 문제(unreadable)는 한 번 실패하면 다시 못 부른다 — 409 not_retryable, AI 호출·시도 수 그대로(0031 begin_web_item)", async () => {
    signIn(seedUser());
    const id = await startOk();
    const failed = await recognize(id, 0, { mathpix: [{ status: 400, json: {} }], claude: [] });
    assert.deepEqual(failed.body, { status: "failed", idx: 0, reason: "unreadable", retryable: false });
    assert.equal(itemOf(id, 0).error_code, "unreadable");
    const callsBefore = aiCallCount();
    const retry = await problem(id, 0);
    assert.equal(retry.status, 409);
    assert.equal(retry.body.code, "not_retryable");
    assert.equal(aiCallCount(), callsBefore);
    assert.equal(itemOf(id, 0).attempts, 1);
  });

  test("같은 칸 동시 3건은 1건만 실행 — 나머지는 409 already_running", async () => {
    signIn(seedUser());
    const id = await startOk();
    let others: Awaited<ReturnType<typeof problem>>[] = [];
    const first = await recognize(id, 0, {
      claude: [claudeOk({ before: async () => void (others = await Promise.all([problem(id, 0), problem(id, 0)])) })],
    });
    assert.equal(first.body.status, "ok");
    assert.deepEqual(
      others.map((r) => [r.status, r.body.code]),
      [
        [409, "already_running"],
        [409, "already_running"],
      ]
    );
    assert.equal(world().calls.claude.length, 1);
    assert.equal(itemOf(id, 0).attempts, 1);
  });

  test("공급자 오류 분류: 429 는 재시도 가능, 401 은 재시도 불가(회원 로그인 만료가 아님), 400 은 읽기 실패", async () => {
    signIn(seedUser());
    const id = await startOk({ count: 3 });
    const cases = [
      [429, { reason: "service", retryable: true }],
      [401, { reason: "service", retryable: false }],
      [400, { reason: "unreadable", retryable: false }],
    ] as const;
    for (const [idx, [status, expected]] of cases.entries()) {
      const error = { status, json: { error: { type: "x", message: "model-name secret" } } };
      const res = await recognize(id, idx, { claude: [error, error] });
      assert.deepEqual(res.body, { status: "failed", idx, ...expected }, String(status));
    }
    assert.equal(world().outage.marked.length, 0);
  });

  test("정산 뒤에 도착한 결과는 409 already_settled — 결과 본문을 주지 않는다", async () => {
    const userId = signIn(seedUser());
    const id = await startOk();
    const res = await recognize(id, 0, {
      claude: [
        claudeOk({
          before: async () => {
            world().clock += 131_000; // 진행 중 칸이 130초를 넘겨 cron 이 죽은 시도로 정산
            await world().admin.rpc("settle_web_conversion", {
              p_conversion_id: id,
              p_user_id: userId,
              p_reason: "timeout",
              p_running_grace_seconds: 130,
            });
          },
        }),
      ],
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "already_settled");
    assert.equal(res.body.problem, undefined);
    assert.equal(conversionOf(id).status, "failed");
    assert.equal(profileOf(userId).credits, 15);
  });

  test("record_web_item 이 DB 오류면 500 record_failed — 결과를 내주지 않는다", async () => {
    signIn(seedUser());
    const id = await startOk();
    world().db.rpcErrors.record_web_item = "deadlock";
    const res = await recognize(id, 0);
    assert.equal(res.status, 500);
    assert.equal(res.body.code, "record_failed");
    assert.equal(res.body.problem, undefined);
  });

  test("그만두기 중 마지막 칸이 끝나면 응답 전에 정산한다", async () => {
    const userId = signIn(seedUser());
    const id = await startOk({ count: 2 });
    let cancelled: Awaited<ReturnType<typeof finish>> | null = null;
    const res = await recognize(id, 0, {
      claude: [claudeOk({ before: async () => void (cancelled = await finish(id, "cancel")) })],
    });
    assert.deepEqual(cancelled!.body, {
      status: "cancelling",
      running: 1,
      remaining_credits: 13,
      web_free_remaining: 13,
    });
    assert.equal(res.body.status, "ok");
    assert.equal(conversionOf(id).status, "completed");
    assert.equal(profileOf(userId).credits, 14);
    // 그만두기 뒤 새 칸은 시작하지 못한다
    assert.equal((await problem(id, 1)).body.code, "already_settled");
  });

  test("Mathpix 중에 그만두면 Claude 를 부르지 않는다", async () => {
    const userId = signIn(seedUser());
    const id = await startOk();
    const res = await recognize(id, 0, {
      mathpix: [{ ...mathpixOk(), before: async () => void (await finish(id, "cancel")) }],
      claude: [],
    });
    assert.equal(res.body.status, "failed");
    assert.equal(res.body.retryable, false);
    assert.equal(world().calls.claude.length, 0);
    assert.equal(itemOf(id, 0).error_code, "cancelled");
    assert.equal(profileOf(userId).credits, 15);
  });

  test("Mathpix 가 재시도 가능한 실패면 앱처럼 Claude 단독으로 읽는다", async () => {
    signIn(seedUser());
    const id = await startOk();
    const res = await recognize(id, 0, { mathpix: [{ status: 503, json: { error: "busy" } }] });
    assert.equal(res.body.status, "ok");
    const content = (world().calls.claude[0].body.messages as Array<{ content: Array<{ text?: string }> }>)[0].content;
    assert.match(content[1].text!, /Mathpix/);
  });

  test("앞 단계가 마감을 다 써 버리면 상한 없는 호출을 하지 않는다", async () => {
    signIn(seedUser());
    const id = await startOk();
    const res = await recognize(id, 0, { mathpix: [{ ...mathpixOk(), delayMs: 200_000 }], claude: [] });
    assert.deepEqual(res.body, { status: "failed", idx: 0, reason: "service", retryable: true });
    assert.equal(world().calls.claude.length, 0);
  });

  test("남은 시간이 적으면 Claude 상한을 마감까지로 줄인다", async () => {
    signIn(seedUser());
    const id = await startOk();
    await recognize(id, 0, { mathpix: [{ ...mathpixOk(), delayMs: 80_000 }] });
    assert.equal(world().calls.claude[0].timeoutMs, 25_000);
  });

  test("결과 글이 깨지면 시간이 넉넉할 때 한 번 더 — 두 호출 비용을 모두 센다", async () => {
    signIn(seedUser());
    const id = await startOk();
    const res = await recognize(id, 0, { claude: [claudeText("설명만 적음"), claudeOk()] });
    assert.equal(res.body.status, "ok");
    assert.equal(world().calls.claude.length, 2);
    const oneCall = (1000 * 2 + 200 * 10) / 1_000_000;
    assert.ok(itemOf(id, 0).est_cost_usd >= oneCall * 2);
  });

  test("남은 시간이 50초 미만이면 다시 부르지 않고 실패", async () => {
    signIn(seedUser());
    const id = await startOk();
    const res = await recognize(id, 0, { claude: [claudeText("설명만 적음", { delayMs: 60_000 })] });
    assert.deepEqual(res.body, { status: "failed", idx: 0, reason: "unreadable", retryable: false });
    assert.equal(world().calls.claude.length, 1);
  });

  test("5.5 가 실패하면 4.6 폴백의 지시문은 앱 원문이다", async () => {
    signIn(seedUser());
    const id = await startOk();
    const res = await recognize(id, 0, { claude: [claudeOverloaded(), claudeOk()] });
    assert.equal(res.body.status, "ok");
    const fallback = world().calls.claude[1].body;
    assert.equal(fallback.model, "claude-sonnet-4-6");
    assert.ok(JSON.stringify(fallback.system).includes(JSON.stringify(PROBLEM_PROMPT_APP_ORIGINAL).slice(1, -1)));
    assert.equal(world().outage.marked.length, 0);
  });

  test("제공사 장애: provider_outage → 차단기 마무리에서 관리자 알림 1번, 반복 호출에는 알림 없음", async () => {
    const userId = signIn(seedUser());
    const id = await startOk({ count: 2 });
    const res = await recognize(id, 0, { claude: [claudeOverloaded(), claudeOverloaded()] });
    assert.deepEqual(res.body, { status: "failed", idx: 0, reason: "service", retryable: true, provider_outage: true });
    assert.equal(world().outage.marked.length, 1);
    assert.equal(itemOf(id, 0).error_code, "service_outage");

    const done = await finish(id, "breaker");
    assert.equal(done.body.provider_outage, true);
    assert.equal(done.body.refunded, 2);
    assert.equal(profileOf(userId).credits, 15);
    assert.equal(profileOf(userId).web_free_used, 0);
    assert.equal(world().afterCallbacks.length, 1);
    await world().afterCallbacks[0]();
    assert.equal(world().outage.notified.length, 1);
    assert.equal(world().outage.notified[0].conversionId, id);

    const again = await finish(id, "breaker");
    assert.equal(again.body.provider_outage, true);
    assert.equal(world().afterCallbacks.length, 1);
    assert.equal(world().db.tables.error_logs.length, 1);
  });

  test("본문 검증: 엉터리 base64·형식·idx·크기 → 400/413, AI·DB 호출 없음", async () => {
    signIn(seedUser());
    const id = await startOk();
    const before = rpcNames().length;
    const bad = [
      { idx: 0, image: { media_type: "image/png", data: "not base64!!" } },
      { idx: 0, image: { media_type: "image/png", data: "abcde" } },
      { idx: 0, image: { media_type: "image/gif", data: image(0).data } },
      // 이름과 첫 바이트가 다르거나 이미지가 아닌 데이터
      { idx: 0, image: { media_type: "image/jpeg", data: image(0).data } },
      { idx: 0, image: { media_type: "image/png", data: image(0, "image/jpeg").data } },
      { idx: 0, image: { media_type: "image/png", data: Buffer.from("not an image at all").toString("base64") } },
      { idx: -1, image: image(0) },
      { idx: 1.5, image: image(0) },
      { image: image(0) },
      "{",
    ];
    for (const body of bad) assert.equal((await problem(id, 0, body)).status, 400, JSON.stringify(body));
    const huge = await problem(id, 0, { idx: 0, image: { media_type: "image/png", data: "A".repeat(2_800_004) } });
    assert.equal(huge.status, 413);
    assert.equal(huge.body.code, "too_large");
    assert.equal(rpcNames().length, before);
    assert.equal(aiCallCount(), 0);
  });

  test("공급자 비용 상한·사용자 하루 호출 상한이면 시작하지 않는다", async () => {
    signIn(seedUser());
    const id = await startOk();
    redisSet("ocrcost:claude", 20_000_000);
    const capped = await problem(id, 0);
    assert.equal(capped.status, 503);
    assert.equal(capped.body.code, "cost_cap");
    world().redis.clear();
    process.env.OCR_USER_DAILY_CALL_LIMIT = "1";
    await recognize(id, 0, { claude: [claudeText("x", { delayMs: 60_000 })] });
    const limited = await problem(id, 0);
    assert.equal(limited.status, 429);
    assert.equal(limited.body.code, "daily_calls");
  });

  test("웹 무료 비용 상한을 넘으면 미리 시작해 둔 무료 변환도 멈춘다 — 시도 횟수·AI 호출 없음", async () => {
    signIn(seedUser());
    const id = await startOk({ count: 2 });
    redisSet("ocrcost:web_free", 10_000_000);
    const res = await problem(id, 0);
    assert.equal(res.status, 503);
    assert.equal(res.body.code, "web_free_cost_cap");
    assert.equal(itemOf(id, 0).attempts, 0);
    assert.ok(!rpcNames().includes("begin_web_item"));
    assert.equal(aiCallCount(), 0);
  });

  test("결제 회원의 변환은 웹 무료 비용 상한과 무관하고, 상한 전에는 begin 앞에 추가 조회가 없다", async () => {
    signIn(seedUser({ paid: true }));
    const paid = await startOk();
    redisSet("ocrcost:web_free", 10_000_000);
    assert.equal((await recognize(paid, 0)).body.status, "ok");

    world().redis.clear();
    signIn(seedUser());
    const free = await startOk();
    const before = rpcNames().filter((name) => name === "begin_web_item").length;
    const early: string[] = [];
    world().db.onQuery = (table) => {
      if (rpcNames().filter((name) => name === "begin_web_item").length === before) early.push(table);
    };
    assert.equal((await recognize(free, 0)).body.status, "ok");
    assert.ok(!early.includes("conversions"), early.join());
  });

  // 거절·잘림 응답(과금된다)
  const claudeStopped = (stopReason: string, text = "설명만 적음") =>
    ({
      status: 200,
      json: {
        content: [{ type: "text", text }],
        stop_reason: stopReason,
        usage: { input_tokens: 1000, output_tokens: 200 },
      },
    }) as ReturnType<typeof claudeOk>;

  test("요청 1건의 Claude 호출은 많아야 2번 — 4.6 폴백·거절·잘림 뒤에는 다시 부르지 않는다", async () => {
    signIn(seedUser());
    const id = await startOk({ count: 3 });
    const unreadable = { reason: "unreadable", retryable: false };
    const cases = [
      { claude: [claudeStopped("refusal"), claudeText("설명만 적음")], calls: 2 },
      { claude: [claudeOverloaded(), claudeText("설명만 적음")], calls: 2 },
      { claude: [claudeStopped("max_tokens")], calls: 1, model: "claude-sonnet-4-6" },
    ];
    for (const [idx, { claude, calls, model }] of cases.entries()) {
      if (model) process.env.CLAUDE_MODEL = model;
      const before = world().calls.claude.length;
      const res = await recognize(id, idx, { claude });
      assert.deepEqual(res.body, { status: "failed", idx, ...unreadable }, String(idx));
      assert.equal(world().calls.claude.length - before, calls, String(idx));
    }
  });

  test("Claude 가 요청을 거절하면(400) 이유를 사용 로그에 남긴다 — 회원 응답은 그대로", async () => {
    signIn(seedUser());
    const id = await startOk();
    const message = "image dimensions exceed max allowed size: 8000 pixels";
    const rejected = () =>
      ({
        status: 400,
        json: { type: "error", error: { type: "invalid_request_error", message: message + "x".repeat(500) } },
      }) as unknown as ReturnType<typeof claudeOk>;
    const lines: string[] = [];
    const saved = console.log;
    console.log = (...args: unknown[]) => void lines.push(String(args[0]));
    let res;
    try {
      res = await recognize(id, 0, { claude: [rejected(), rejected()] });
    } finally {
      console.log = saved;
    }
    assert.deepEqual(res.body, { status: "failed", idx: 0, reason: "unreadable", retryable: false });
    const claude = lines.filter((l) => l.startsWith("{")).map((l) => JSON.parse(l)).filter((l) => l.provider === "claude");
    assert.equal(claude.length, 2);
    for (const l of claude) {
      assert.ok(l.provider_message.startsWith(message));
      assert.equal(l.provider_message.length, 200);
    }
  });

  test("'한 번 더'에서 5.5 가 실패해도 4.6 까지 세 번째로 부르지 않는다 — 판정은 그 실패로", async () => {
    signIn(seedUser());
    const id = await startOk({ count: 2 });
    const outage = await recognize(id, 0, { claude: [claudeText("설명만 적음"), claudeOverloaded()] });
    assert.deepEqual(outage.body, {
      status: "failed",
      idx: 0,
      reason: "service",
      retryable: true,
      provider_outage: true,
    });
    assert.equal(world().calls.claude.length, 2);
    assert.equal(world().outage.marked.length, 1);

    const refused = await recognize(id, 1, { claude: [claudeText("설명만 적음"), claudeStopped("refusal")] });
    assert.deepEqual(refused.body, { status: "failed", idx: 1, reason: "unreadable", retryable: false });
    assert.equal(world().calls.claude.length, 4);
  });

  test("Claude 가 200 으로 답했는데 본문을 못 읽으면 서비스 오류(다시 시도 가능)", async () => {
    signIn(seedUser());
    const id = await startOk();
    const html = { status: 200, text: "<html>gateway</html>" } as unknown as ReturnType<typeof claudeOk>;
    const res = await recognize(id, 0, { claude: [html, html] });
    assert.deepEqual(res.body, { status: "failed", idx: 0, reason: "service", retryable: true });
    assert.equal(itemOf(id, 0).error_code, "service");
  });

  test("CLAUDE_MODEL 이 틀렸으면 돈 드는 호출 전에 internal·재시도 불가", async () => {
    signIn(seedUser());
    const id = await startOk();
    process.env.CLAUDE_MODEL = "claude-nope";
    const res = await problem(id, 0);
    assert.deepEqual(res.body, { status: "failed", idx: 0, reason: "service", retryable: false });
    assert.equal(itemOf(id, 0).error_code, "internal");
    assert.equal(aiCallCount(), 0);
  });

  test("Mathpix 중에 이미 정산됐으면 Claude 를 부르지 않고 409 already_settled", async () => {
    const userId = signIn(seedUser());
    const id = await startOk();
    const res = await recognize(id, 0, {
      mathpix: [
        {
          ...mathpixOk(),
          before: async () => {
            // 시계는 그대로 두고(남은 시간 때문에 멈추지 않게) 이 칸만 죽은 시도로 만들어 정산되게 한다
            const item = itemOf(id, 0) as unknown as { updated_at: string };
            item.updated_at = new Date(world().clock - 131_000).toISOString();
            await world().admin.rpc("settle_web_conversion", {
              p_conversion_id: id,
              p_user_id: userId,
              p_reason: "timeout",
              p_running_grace_seconds: 130,
            });
            assert.equal(conversionOf(id).status, "failed");
          },
        },
      ],
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "already_settled");
    assert.equal(world().calls.claude.length, 0, "정산된 변환에는 비싼 호출을 쓰지 않는다");
  });

  test("5.5 가 거절·잘림으로 끝나 4.6 이 답해도 5.5 비용까지 적립한다", async () => {
    signIn(seedUser());
    const id = await startOk({ count: 2 });
    const usage = { input_tokens: 1000, output_tokens: 200 };
    const claudeUsd = ([MODEL_SONNET_5_5, LEGACY_MODEL] as const).map((model) => estimateClaudeCostUsd(usage, model));
    for (const [idx, stopReason] of ["refusal", "max_tokens"].entries()) {
      world().redis.clear();
      const res = await recognize(id, idx, { claude: [claudeStopped(stopReason), claudeOk()] });
      assert.equal(res.body.status, "ok", stopReason);
      const micro = claudeUsd.reduce((sum, usd) => sum + Math.round(usd * 1e6), 0);
      assert.equal(redisNumber("ocrcost:claude"), micro, stopReason);
      const total = claudeUsd[0] + claudeUsd[1] + mathpixCostPerCallUsd();
      assert.equal(itemOf(id, idx).est_cost_usd, Number(total.toFixed(6)), stopReason);
    }
  });

  test("AI 에는 받은 글자가 아니라 지문을 잰 바이트를 다시 인코딩한 값을 보낸다", async () => {
    signIn(seedUser());
    // 10바이트 → "==" 로 끝나고, 그 앞 글자의 남는 비트를 켜도 같은 바이트로 풀린다
    const bytes = Buffer.concat([imageBytes(0).subarray(0, 8), Buffer.from("xy")]);
    const canonical = bytes.toString("base64");
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const last = canonical.length - 3;
    const odd = canonical.slice(0, last) + alphabet[alphabet.indexOf(canonical[last]) + 1] + "==";
    assert.notEqual(odd, canonical);
    assert.deepEqual(Buffer.from(odd, "base64"), bytes);

    const id = await startOk({ hashes: [createHash("sha256").update(bytes).digest("hex")] });
    world().replies.mathpix.push(mathpixOk());
    world().replies.claude.push(claudeOk());
    const res = await problem(id, 0, { idx: 0, image: { media_type: "image/png", data: odd } });
    assert.equal(res.body.status, "ok", JSON.stringify(res.body));
    assert.equal(world().calls.mathpix[0].body.src, `data:image/png;base64,${canonical}`);
    const messages = world().calls.claude[0].body.messages as Array<{ content: Array<{ source?: { data: string } }> }>;
    assert.equal(messages[0].content[0].source!.data, canonical);
  });

  test("DB 가 '다시 시도할 수 없는 칸'이라고 하면 409 not_retryable", async () => {
    signIn(seedUser());
    const id = await startOk();
    const real = world().admin.rpc.bind(world().admin);
    world().admin.rpc = (async (name: string, args: Record<string, unknown>) =>
      name === "begin_web_item"
        ? { data: { allowed: false, error: "not_retryable" }, error: null }
        : real(name, args)) as unknown as typeof real;
    const res = await problem(id, 0);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "not_retryable");
    assert.equal(aiCallCount(), 0);
  });
});

// ── 마무리 ──

describe("finish", () => {
  test("sendBeacon 의 text/plain 본문도 받는다", async () => {
    const userId = signIn(seedUser());
    const id = await startOk({ count: 2 });
    const res = await finish(id, "unload", { "content-type": "text/plain;charset=UTF-8" });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, "failed");
    assert.equal(profileOf(userId).credits, 15);
  });

  test("서버 전용 사유·모르는 사유는 400", async () => {
    signIn(seedUser());
    const id = await startOk();
    for (const reason of ["timeout", "stale_24h", "whatever", ""]) {
      assert.equal((await finish(id, reason)).status, 400, reason);
    }
    assert.equal(conversionOf(id).status, "started");
  });

  test("장애 칸이 없으면 breaker 여도 알림이 없다", async () => {
    signIn(seedUser());
    const id = await startOk();
    const res = await finish(id, "breaker");
    assert.equal(res.body.provider_outage, undefined);
    assert.equal(world().afterCallbacks.length, 0);
  });

  test("다른 칸이 진행 중이라 '그만두는 중'이 되는 차단기 마무리도 장애를 알려 준다", async () => {
    signIn(seedUser());
    const id = await startOk({ count: 2 });
    await recognize(id, 0, { claude: [claudeOverloaded(), claudeOverloaded()] });
    let during: Awaited<ReturnType<typeof finish>> | null = null;
    await recognize(id, 1, {
      claude: [claudeOk({ before: async () => void (during = await finish(id, "breaker")) })],
    });
    assert.equal(during!.body.status, "cancelling");
    assert.equal(during!.body.provider_outage, true);
  });

  test("결제 회원의 마무리에는 웹 무료 남은 수가 없다(null)", async () => {
    signIn(seedUser({ paid: true }));
    const id = await startOk();
    await recognize(id, 0);
    const res = await finish(id);
    assert.equal(res.status, 200);
    assert.equal(res.body.web_free_remaining, null);
  });

  test("변환 도중 결제해 크레딧이 16개 이상이 되면 마무리의 남은 무료 수는 null(칸 없음)", async () => {
    const userId = signIn(seedUser({ credits: 10 }));
    const id = await startOk({ count: 2 }); // 시작 때는 비결제 — 선차감 뒤 8
    await recognize(id, 0);
    await recognize(id, 1);
    world().db.tables.payments.push({ id: randomUUID(), user_id: userId, status: "completed", amount: 19900 });
    profileOf(userId).credits += 100; // 결제가 크레딧을 더한다
    const res = await finish(id);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.status, res.body.remaining_credits, res.body.web_free_remaining], ["completed", 108, null]);
  });
});

// ── 문제 찾기 ──

describe("detect", () => {
  test("성공: 문제 상자와 남은 쪽 수, Gemini 비용을 공급자·웹 무료 카운터에 적립", async () => {
    signIn(seedUser());
    world().replies.gemini.push(geminiOk());
    const res = await detect();
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((res.body.problems as unknown as unknown[]).length, 1);
    assert.equal(res.body.pages_left_today, 29);
    assert.equal(world().calls.gemini[0].timeoutMs, 45_000);
    assert.ok(redisNumber("ocrcost:gemini") > 0);
    assert.ok(redisNumber("ocrcost:web_free") > 0);
    assert.equal(rpcNames().length, 0, "크레딧은 건드리지 않는다");
  });

  test("결제 회원은 쪽 수 상한·남은 쪽 표시 없음", async () => {
    signIn(seedUser({ paid: true, webFreeUsed: FREE }));
    world().replies.gemini.push(geminiOk());
    const res = await detect();
    assert.equal(res.status, 200);
    assert.equal(res.body.pages_left_today, undefined);
    assert.equal(redisNumber("webday:detect:"), 0);
  });

  test("웹 무료 누적 한도는 없다(2026-12-28) — web_free_used 가 10 이상이어도 크레딧이 있으면 문제 찾기가 된다", async () => {
    signIn(seedUser({ webFreeUsed: FREE + 5, credits: 3 }));
    world().replies.gemini.push(geminiOk());
    const res = await detect();
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(world().calls.gemini.length, 1);
  });

  test("자격 관문: 만료·잔액 0·데이터센터·웹 무료 비용 상한·끄기 → 호출 없음", async () => {
    const expect = async (status: number, code: string) => {
      const res = await detect();
      assert.deepEqual([res.status, res.body.code], [status, code]);
    };
    signIn(seedUser({ expiresAt: new Date(world().clock - 1000).toISOString() }));
    await expect(403, "expired");
    signIn(seedUser({ credits: 0, webFreeUsed: FREE }));
    await expect(402, "no_credits");
    signIn(seedUser());
    world().datacenterIps.add(HOME_IP);
    await expect(403, "datacenter_ip");
    world().datacenterIps.clear();
    redisSet("ocrcost:web_free", 10_000_000);
    await expect(503, "web_free_cost_cap");
    world().redis.clear();
    process.env.WEB_CONVERT_KILL_SWITCH = "true";
    await expect(403, "disabled");
    assert.equal(aiCallCount(), 0);
  });

  test("하루 쪽 수 상한: 계정 30·IP 60 — 거절한 요청은 카운터에 남지 않는다", async () => {
    const userId = signIn(seedUser());
    redisSet(`webday:detect:user:${userId}`, 30);
    const mine = await detect();
    assert.deepEqual([mine.status, mine.body.code], [429, "daily_pages"]);
    assert.equal(redisNumber(`webday:detect:user:${userId}`), 30);

    const other = signIn(seedUser());
    redisSet(`webday:detect:ip:${HOME_IP}`, 60);
    const shared = await detect();
    assert.deepEqual([shared.status, shared.body.code], [429, "ip_daily"]);
    assert.equal(redisNumber(`webday:detect:ip:${HOME_IP}`), 60);
    assert.equal(redisNumber(`webday:detect:user:${other}`), 0);
    assert.equal(aiCallCount(), 0);
  });

  test("공급자 실패: HTTP 오류·연결 실패·해석 불가는 502, 429 는 429", async () => {
    signIn(seedUser());
    world().replies.gemini.push(
      { status: 500, json: { error: { message: "model-name internal" } } },
      { error: new TypeError("fetch failed") },
      { status: 200, text: "<html>" },
      { status: 200, json: { candidates: [] } },
      { status: 429, json: { error: {} } }
    );
    for (let i = 0; i < 4; i++) {
      const res = await detect();
      assert.deepEqual([res.status, res.body.code], [502, "detect_failed"], String(i));
      assert.doesNotMatch(JSON.stringify(res.body), /model-name/);
    }
    const busy = await detect();
    assert.deepEqual([busy.status, busy.body.code], [429, "rate"]);
  });

  test("계정·결제 확인에 실패하면 503 paid_check_failed — 부르지 않는다", async () => {
    signIn(seedUser());
    for (const table of ["payments", "profiles"] as const) {
      world().db.tableErrors = { [table]: "timeout" };
      const res = await detect();
      assert.deepEqual([res.status, res.body.code], [503, "paid_check_failed"], table);
    }
    assert.equal(aiCallCount(), 0);
  });

  test("200 인데 본문이 깨지면 보수 추정 비용을 공급자·웹 무료 카운터에 적립한다", async () => {
    signIn(seedUser());
    world().replies.gemini.push({ status: 200, text: "<html>" });
    assert.equal((await detect()).status, 502);
    const micro = Math.round(conservativeGeminiCostUsd() * 1e6);
    assert.ok(micro > 0);
    assert.equal(redisNumber("ocrcost:gemini"), micro);
    assert.equal(redisNumber("ocrcost:web_free"), micro);
  });

  test("앞 단계가 시간을 다 써 버리면 상한 없이 부르지 않는다", async () => {
    signIn(seedUser());
    world().db.onQuery = (table) => {
      if (table === "profiles") world().clock += 60_000;
    };
    const res = await detect();
    assert.deepEqual([res.status, res.body.code], [503, "detect_failed"]);
    assert.equal(aiCallCount(), 0);
  });

  test("잘못된 본문은 400, 큰 이미지는 413 — 카운터를 올리지 않는다", async () => {
    signIn(seedUser());
    assert.equal((await detect({ upload_id: "x", page_index: 0, image: image(0) })).status, 400);
    assert.equal((await detect({ upload_id: randomUUID(), page_index: -1, image: image(0) })).status, 400);
    const huge = { upload_id: randomUUID(), page_index: 0, image: { media_type: "image/jpeg", data: "A".repeat(2_800_004) } };
    assert.equal((await detect(huge)).status, 413);
    assert.equal(world().redis.size, 0);
  });

  test("분당 30회를 넘으면 429 와 Retry-After", async () => {
    signIn(seedUser({ paid: true }));
    for (let i = 0; i < 30; i++) world().replies.gemini.push(geminiOk());
    for (let i = 0; i < 30; i++) assert.equal((await detect()).status, 200);
    const res = await detect();
    assert.equal(res.status, 429);
    assert.ok(Number(res.headers.get("retry-after")) > 0);
  });
});

// ── 첫 화면 상태 ──

describe("me", () => {
  const me = () => invoke(meGET, request("/api/web-convert/me", undefined, {}, "GET"));

  test("로그아웃 401, 무료·결제 계정의 남은 수, 파일함 선택 필요, 끄기 반영", async () => {
    const out = await me();
    assert.equal(out.status, 401);
    assert.equal(out.body.logged_in, false);

    const userId = signIn(seedUser({ webFreeUsed: 3 }));
    const free = await me();
    assert.equal(free.status, 200);
    assert.deepEqual(free.body, {
      logged_in: true,
      user_id: userId,
      credits: 15,
      expires_at: null,
      expired: false,
      paid: false,
      web_free_limit: 15, // 크레딧 15 — 칸도 15. 웹에서 쓴 3은 화면에 영향이 없다
      web_free_remaining: 15,
      file_box: { enabled: true, needs_choice: true },
      enabled: true,
      max_problems: 30,
      web_converted: false,
      app_converted: false,
    });
    assert.deepEqual(world().signupClaims, [userId]);

    signIn(seedUser({ paid: true }));
    process.env.WEB_CONVERT_KILL_SWITCH = "true";
    const paid = await me();
    assert.equal(paid.body.web_free_remaining, null);
    assert.equal(paid.body.enabled, false);
  });

  // 첫 웹 변환 뒤 PC 프로그램 안내 팝업을 계정당 한 번만 띄우는 근거(2026-12-12) — 브라우저에는 계정 번호도 '봤다' 표시도 남기지 않는다
  describe("web_converted — 이 계정이 웹에서 변환을 성공한 적이 있는지", () => {
    const completedWebConversion = async () => {
      const id = await startOk({ count: 1 });
      assert.equal((await recognize(id, 0)).body.status, "ok");
      assert.equal((await finish(id)).body.status, "completed");
      return id;
    };

    test("새 계정은 false, 웹 변환을 하나라도 성공하면 true — 결제 회원도 같다", async () => {
      signIn(seedUser());
      assert.equal((await me()).body.web_converted, false);
      await completedWebConversion();
      assert.equal((await me()).body.web_converted, true);

      signIn(seedUser({ paid: true }));
      assert.equal((await me()).body.web_converted, false, "다른 계정의 변환은 세지 않는다");
      await completedWebConversion();
      assert.equal((await me()).body.web_converted, true);
    });

    test("실패해 전액 돌려받은 변환·진행 중인 변환·앱 변환은 세지 않는다 — 첫 '성공'만 첫 변환", async () => {
      const userId = signIn(seedUser());
      // 진행 중(started)
      const running = await startOk({ count: 1 });
      assert.equal((await me()).body.web_converted, false, "아직 끝나지 않았다");
      // 전부 실패 → failed 로 정산
      const failed = await recognize(running, 0, { mathpix: [{ status: 400, json: { error: "bad image" } }], claude: [] });
      assert.equal(failed.body.status, "failed");
      assert.equal((await finish(running)).body.status, "failed");
      assert.equal((await me()).body.web_converted, false, "성공한 문제가 없으면 첫 변환이 아니다");
      // 앱에서 한 변환
      world().db.tables.conversions.push({ id: randomUUID(), user_id: userId, source: "app", status: "completed" });
      assert.equal((await me()).body.web_converted, false, "앱 변환은 웹 변환이 아니다");
    });

    test("조회가 실패하면 null — 응답은 그대로 200(화면은 모르는 값으로 보고 안내를 띄우지 않는다)", async () => {
      signIn(seedUser());
      world().db.tableErrors.conversions = "down";
      const out = await me();
      assert.equal(out.status, 200);
      assert.equal(out.body.web_converted, null);
      assert.equal(out.body.credits, 15, "다른 필드는 영향 없음");
    });
  });

  // 이미 PC 프로그램(앱)으로 변환해 본 계정에는 그 팝업을 띄우지 않는다(2026-12-13 사용자 결정) — 근거는 앱의 'completed' 행
  describe("app_converted — 이 계정이 PC 프로그램(앱)으로 변환을 성공한 적이 있는지", () => {
    const addConversion = (userId: string, source: string, status: string) =>
      world().db.tables.conversions.push({ id: randomUUID(), user_id: userId, source, status });
    const flags = async () => {
      const out = await me();
      assert.equal(out.status, 200, JSON.stringify(out.body));
      return [out.body.web_converted, out.body.app_converted];
    };
    /** /me 의 변환 표 조회는 둘(웹 → 앱 순서) — n 번째 것만 실패시킨다. 읽은 횟수를 돌려준다. */
    const failConversionsRead = (nth: 1 | 2) => {
      let seen = 0;
      world().db.onQuery = (table) => {
        if (table !== "conversions") return;
        seen += 1;
        if (seen === nth) world().db.tableErrors.conversions = "down";
        else delete world().db.tableErrors.conversions;
      };
      return () => seen;
    };

    test("새 계정은 false, 앱에서 변환을 성공(completed)했으면 true — 결제 회원도 같고, 다른 계정의 앱 변환은 세지 않는다", async () => {
      const userId = signIn(seedUser());
      assert.deepEqual(await flags(), [false, false], "새 계정");
      addConversion(userId, "app", "completed");
      assert.deepEqual(await flags(), [false, true], "앱 성공 이력은 app_converted 만 true");

      signIn(seedUser());
      assert.deepEqual(await flags(), [false, false], "다른 계정의 앱 변환은 세지 않는다");
      const paidId = signIn(seedUser({ paid: true }));
      assert.deepEqual(await flags(), [false, false], "결제 회원도 자기 이력만 본다");
      addConversion(paidId, "app", "completed");
      assert.deepEqual(await flags(), [false, true]);
    });

    test("앱의 진행 중(started)·실패(failed) 행과 웹 변환은 세지 않는다 — 앱 completed 만, 웹 completed 와 서로 영향 없다", async () => {
      const userId = signIn(seedUser());
      addConversion(userId, "app", "started");
      addConversion(userId, "app", "failed");
      assert.deepEqual(await flags(), [false, false], "끝나지 않았거나 전액 환불된 앱 변환은 앱 사용으로 보지 않는다");
      addConversion(userId, "web", "completed");
      assert.deepEqual(await flags(), [true, false], "웹 변환 성공은 web_converted 만 true");
      addConversion(userId, "app", "completed");
      assert.deepEqual(await flags(), [true, true], "둘 다 있으면 둘 다 true");
    });

    test("조회가 실패하면 null — 다른 값은 막지 않는다(앱 조회만 실패해도 web_converted 는 그대로, 웹 조회만 실패해도 app_converted 는 그대로)", async () => {
      const userId = signIn(seedUser());
      addConversion(userId, "web", "completed");
      addConversion(userId, "app", "completed");

      const appFails = failConversionsRead(2);
      const a = await me();
      assert.equal(appFails(), 2, "변환 표를 두 번 읽었다(이 시험이 빈 시험이 아니다)");
      assert.equal(a.status, 200);
      assert.deepEqual([a.body.web_converted, a.body.app_converted], [true, null], "앱 조회 실패 → app_converted 만 null");
      assert.equal(a.body.credits, 15, "다른 필드는 영향 없음");

      const webFails = failConversionsRead(1);
      const w = await me();
      assert.equal(webFails(), 2);
      assert.equal(w.status, 200);
      assert.deepEqual([w.body.web_converted, w.body.app_converted], [null, true], "웹 조회 실패 → web_converted 만 null");

      world().db.onQuery = null;
      world().db.tableErrors.conversions = "down";
      const both = await me();
      assert.equal(both.status, 200, "변환 표 전체가 실패해도 응답은 200");
      assert.deepEqual([both.body.web_converted, both.body.app_converted], [null, null]);
      assert.equal(both.body.credits, 15);
      assert.equal(both.body.web_free_remaining, 15);
    });
  });

  // 화면은 계정 번호를 이 값에서만 얻는다(공용 PC 에서 앞사람의 결과가 보이지 않게) — 서버가 쿠키로 확인한 계정이어야 한다
  test("200 에 서버가 확인한 로그인 계정의 user_id 가 실린다 — 다른 계정 쿠키면 그 계정 번호, 401 에는 없다", async () => {
    const out = await me();
    assert.equal(out.status, 401);
    assert.ok(!("user_id" in out.body), "로그아웃 응답에는 계정 번호가 없어야 한다");

    const first = signIn(seedUser());
    const second = seedUser({ email: "second@example.com" });
    assert.notEqual(first, second);
    assert.equal((await me()).body.user_id, first);

    // 같은 브라우저 창에서 다른 계정으로 바꿔 들어오면(공용 PC) 새 계정 번호가 온다
    signIn(second);
    const next = await me();
    assert.equal(next.status, 200);
    assert.equal(next.body.user_id, second);
    assert.match(String(next.body.user_id), /^[0-9a-f-]{36}$/);
  });

  test("사용자별 응답이라 200·401·429·오류 모두 공유 캐시에 남지 않는다(Cache-Control: private, no-store)", async () => {
    const noStore = (headers: Headers) => {
      const value = (headers.get("cache-control") ?? "").toLowerCase();
      return value.includes("private") && value.includes("no-store");
    };
    assert.ok(noStore((await me()).headers), "401");

    signIn(seedUser());
    assert.ok(noStore((await me()).headers), "200");

    signIn("00000000-0000-4000-8000-000000000000"); // 프로필이 없는 계정
    const noProfile = await me();
    assert.equal(noProfile.status, 404);
    assert.ok(noStore(noProfile.headers), "404");

    signIn(seedUser());
    world().db.tableErrors.payments = "down";
    const failed = await me();
    assert.equal(failed.status, 503);
    assert.ok(noStore(failed.headers), "503");
    delete world().db.tableErrors.payments;
  });

  test("분당 60번을 넘으면 429 와 Retry-After", async () => {
    signIn(seedUser());
    for (let i = 0; i < 60; i++) assert.equal((await me()).status, 200);
    const limited = await me();
    assert.equal(limited.status, 429);
    assert.equal(limited.body.code, "rate");
    assert.ok(Number(limited.headers.get("Retry-After")) > 0);
    assert.match(String(limited.headers.get("cache-control")), /private/i, "429 도 캐시에 남지 않는다");
    assert.match(String(limited.headers.get("cache-control")), /no-store/i);
  });
});

// ── 끄기 스위치 ──

describe("끄기 스위치", () => {
  const me = () => invoke(meGET, request("/api/web-convert/me", undefined, {}, "GET"));
  const turnOffInDb = () => world().db.tables.service_flags.push({ key: "web_convert_disabled", value: true });

  test("비로그인 401 에도 스위치 상태(enabled)를 싣는다", async () => {
    const open = await me();
    assert.equal(open.status, 401);
    assert.equal(open.body.enabled, true);
    turnOffInDb();
    world().clock += 15_000;
    assert.equal((await me()).body.enabled, false);
    // 환경변수 스위치는 기억해 둔 값과 상관없이 바로 반영
    world().db.tables.service_flags.length = 0;
    world().clock += 15_000;
    assert.equal((await me()).body.enabled, true);
    process.env.WEB_CONVERT_KILL_SWITCH = "true";
    assert.equal((await me()).body.enabled, false);
  });

  test("비로그인 방문의 스위치 조회는 15초 기억한다 — 몰려와도 DB 는 한 번", async () => {
    const queried: string[] = [];
    world().db.onQuery = (table) => queried.push(table);
    await Promise.all(Array.from({ length: 5 }, () => me()));
    await me();
    assert.deepEqual(queried, ["service_flags"]);
    world().clock += 15_000;
    await me();
    assert.deepEqual(queried, ["service_flags", "service_flags"]);
  });

  test("꺼져 있을 때의 관리자 조회도 분당 제한 안에서만 한다", async () => {
    signIn(seedUser());
    process.env.WEB_CONVERT_KILL_SWITCH = "true";
    let profileReads = 0;
    world().db.onQuery = (table) => {
      if (table === "profiles") profileReads++;
    };
    const cases = [
      [() => start(), 10],
      [() => detect(), 30],
      [() => problem(randomUUID(), 0), 30],
    ] as const;
    for (const [call, limit] of cases) {
      profileReads = 0;
      for (let i = 0; i < limit; i++) assert.equal((await call()).body.code, "disabled");
      assert.equal((await call()).body.code, "rate");
      assert.equal(profileReads, limit);
    }
  });

  test("환경변수 비상 스위치는 진행 중 변환의 /problem 도 멈춘다(DB 플래그는 새 시작만) — 마무리는 열려 있다", async () => {
    const userId = signIn(seedUser());
    const id = await startOk({ count: 2 });
    turnOffInDb();
    assert.equal((await recognize(id, 0)).body.status, "ok");

    process.env.WEB_CONVERT_KILL_SWITCH = "true";
    const calls = aiCallCount();
    const blocked = await problem(id, 1);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, "disabled");
    assert.equal(itemOf(id, 1).attempts, 0);
    assert.equal(aiCallCount(), calls);
    assert.equal((await finish(id)).status, 200);
    assert.equal(profileOf(userId).credits, 14);
  });

  test("관리자 계정은 꺼져 있어도(env·DB) me·detect·start·problem 을 쓴다", async () => {
    signIn(seedUser({ role: "admin" }));
    for (const off of ["env", "db"]) {
      delete process.env.WEB_CONVERT_KILL_SWITCH;
      if (off === "env") process.env.WEB_CONVERT_KILL_SWITCH = "true";
      else turnOffInDb();
      assert.equal((await me()).body.enabled, true, off);
      world().replies.gemini.push(geminiOk());
      assert.equal((await detect()).status, 200, off);
      const id = await startOk();
      assert.equal((await recognize(id, 0)).body.status, "ok", off);
    }
  });

  test("관리자 확인을 못 하면 꺼진 상태 그대로", async () => {
    signIn(seedUser({ role: "admin" }));
    process.env.WEB_CONVERT_KILL_SWITCH = "true";
    world().db.tableErrors.profiles = "timeout";
    assert.equal((await start()).body.code, "disabled");
    assert.equal((await detect()).body.code, "disabled");
    assert.equal((await problem(randomUUID(), 0)).body.code, "disabled");
  });
});

// ── 앱 PATCH ──

describe("PATCH /api/conversions/[id]", () => {
  const patch = (id: string, headers: Record<string, string | null>) =>
    invoke(conversionPATCH, request(`/api/conversions/${id}`, { status: "completed" }, headers, "PATCH"), { id });

  test("쿠키만 있으면 401, 앱 토큰으로도 웹 변환은 409(자기 보고 정산 차단)", async () => {
    const userId = signIn(seedUser());
    const id = await startOk();
    world().bearerUsers.set("app-token", { id: userId });
    assert.equal((await patch(id, {})).status, 401);
    const res = await patch(id, { authorization: "Bearer app-token" });
    assert.equal(res.status, 409);
    assert.equal(conversionOf(id).status, "started");
    assert.ok(!rpcNames().includes("finalize_conversion"));
  });

  test("앱 변환은 지금처럼 완료 처리", async () => {
    const userId = seedUser();
    world().bearerUsers.set("app-token", { id: userId });
    const id = randomUUID();
    world().db.tables.conversions.push({ id, user_id: userId, status: "started", source: "app", credits_used: 2 });
    const res = await patch(id, { authorization: "Bearer app-token", origin: null });
    assert.deepEqual(res.body, { success: true, status: "completed", refunded: 0 });
  });
});

// ── cron ──

describe("cron", () => {
  const cron = (handler: unknown, secret = CRON_SECRET) =>
    invoke(handler, request("/api/cron/x", undefined, { authorization: `Bearer ${secret}` }, "GET"));
  const minutesAgo = (m: number) => new Date(world().clock - m * 60_000).toISOString();

  function seedConversion(userId: string, row: Record<string, unknown>) {
    const id = randomUUID();
    world().db.tables.conversions.push({
      id,
      user_id: userId,
      source: "web",
      status: "started",
      credits_used: 1,
      refunded_credits: 0,
      web_free_reserved: 0,
      web_outage_logged_at: null,
      created_at: minutesAgo(0),
      web_last_activity_at: minutesAgo(0),
      ...row,
    });
    return id;
  }

  test("10분 cron: 15분 방치·60분 경과·3분 넘은 '그만두는 중'만 정산, 앱 행은 보지 않는다", async () => {
    const userId = seedUser({ credits: 0 });
    const idle = seedConversion(userId, { created_at: minutesAgo(20), web_last_activity_at: minutesAgo(16) });
    const old = seedConversion(userId, { created_at: minutesAgo(61), web_last_activity_at: minutesAgo(1) });
    const stuck = seedConversion(userId, { status: "cancelling", created_at: minutesAgo(5), web_last_activity_at: minutesAgo(4) });
    const fresh = seedConversion(userId, { created_at: minutesAgo(10), web_last_activity_at: minutesAgo(5) });
    const cancelling = seedConversion(userId, { status: "cancelling", web_last_activity_at: minutesAgo(2) });
    const app = seedConversion(userId, { source: "app", created_at: minutesAgo(90), web_last_activity_at: null });

    assert.equal((await cron(settleCronGET, "wrong")).status, 401);
    const res = await cron(settleCronGET);
    assert.deepEqual(res.body, { checked: 3, settled: 3, pending: 0, failed: 0 });
    for (const id of [idle, old, stuck]) assert.equal(conversionOf(id).status, "failed");
    for (const id of [fresh, app]) assert.equal(conversionOf(id).status, "started");
    assert.equal(conversionOf(cancelling).status, "cancelling");
    assert.equal(profileOf(userId).credits, 3);
    assert.equal(world().db.rpcCalls.every((c) => c.args.p_reason === "timeout"), true);
  });

  test("때가 안 된 행이 앞에 많아도 뒤의 대상을 정산하고, 두 조건에 걸린 행은 한 번만", async () => {
    const userId = seedUser({ credits: 0 });
    for (let i = 0; i < 600; i++) seedConversion(userId, { created_at: minutesAgo(30), web_last_activity_at: minutesAgo(1) });
    const idle = seedConversion(userId, { created_at: minutesAgo(20), web_last_activity_at: minutesAgo(16) });
    const idleAndOld = seedConversion(userId, { created_at: minutesAgo(70), web_last_activity_at: minutesAgo(20) });

    const res = await cron(settleCronGET);
    assert.deepEqual(res.body, { checked: 2, settled: 2, pending: 0, failed: 0 });
    assert.deepEqual(
      world().db.rpcCalls.map((c) => c.args.p_conversion_id),
      [idleAndOld, idle]
    );
  });

  test("대상 조회에 실패하면 500 — 정산하지 않는다", async () => {
    world().db.tableErrors.conversions = "timeout";
    const res = await cron(settleCronGET);
    assert.equal(res.status, 500);
    assert.equal(world().db.rpcCalls.length, 0);
  });

  test("24시간 안전망: 웹 행은 3시간 전액 환불 대상이 아니고, 24시간 지나면 웹 정산으로", async () => {
    const userId = seedUser({ credits: 0 });
    const appStale = seedConversion(userId, { source: "app", created_at: minutesAgo(4 * 60) });
    const webRecent = seedConversion(userId, { created_at: minutesAgo(4 * 60) });
    const webStale = seedConversion(userId, { created_at: minutesAgo(25 * 60) });

    const res = await cron(staleCronGET);
    assert.equal(res.status, 200);
    assert.equal(res.body.checked, 1);
    assert.deepEqual(res.body.web, { checked: 1, settled: 1, failed: 0, queryFailed: false });
    assert.equal(conversionOf(appStale).status, "failed");
    assert.equal(conversionOf(webRecent).status, "started");
    assert.equal(conversionOf(webStale).status, "failed");
    const settle = world().db.rpcCalls.find((c) => c.name === "settle_web_conversion");
    assert.equal(settle?.args.p_reason, "stale_24h");
  });
});
