// 이 브라우저에 보관하는 것의 규칙(로그아웃·다른 계정 때 지우기)과 변환 화면의 작은 순수 규칙들.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { classifyDetectError } from "../../../app/convert/api.ts";
import { canClaimRefund } from "../outcome.ts";
import { ownerVerdict } from "../ownership.ts";
import { installFakeIdb } from "./fake-idb.ts";
import { sha256Hex } from "./fingerprint.ts";
import { clearWebConvertData } from "./idb.ts";
import { mergeJob, type StoredJob } from "./job-store.ts";
import type { Settlement } from "./run-conversion.ts";
import { finishPendingWipe, wipeForSignOut, wipeOnSignOut, WIPE_PENDING_KEY, type WipeDeps } from "./sign-out.ts";

test("보관한 것의 주인: 로그인 전 업로드는 보이고, 로그아웃 상태엔 숨기고, 다른 계정이면 지운다", () => {
  assert.equal(ownerVerdict(null, null), "show");
  assert.equal(ownerVerdict(undefined, "b"), "show");
  assert.equal(ownerVerdict("a", "a"), "show");
  assert.equal(ownerVerdict("a", null), "hide");
  assert.equal(ownerVerdict("a", "b"), "delete");
});

function wipeFake(cleared: boolean[]) {
  const items = new Map<string, string>();
  const log: string[] = [];
  const deps: WipeDeps = {
    clear: async () => {
      log.push("clear");
      return cleared.shift() ?? true;
    },
    storage: () => ({
      getItem: (k) => items.get(k) ?? null,
      setItem: (k, v) => void items.set(k, v),
      removeItem: (k) => void items.delete(k),
    }),
    announce: () => void log.push("announce"),
  };
  return { deps, items, log };
}

test("로그아웃: 다른 탭에 먼저 알리고 지운다 — 다 지웠으면 표시를 남기지 않는다", async () => {
  const { deps, items, log } = wipeFake([true]);
  await wipeForSignOut(deps);
  assert.deepEqual(log, ["announce", "clear"]);
  assert.equal(items.has(WIPE_PENDING_KEY), false);
  await finishPendingWipe(deps);
  assert.deepEqual(log, ["announce", "clear"]);
});

test("로그아웃 때 못 지웠으면 다음에 열 때 마저 지운다", async () => {
  const { deps, items, log } = wipeFake([false, false, true]);
  await wipeForSignOut(deps);
  assert.equal(items.get(WIPE_PENDING_KEY), "1");
  await finishPendingWipe(deps); // 또 실패 — 표시는 남는다
  assert.equal(items.get(WIPE_PENDING_KEY), "1");
  await finishPendingWipe(deps);
  assert.equal(items.has(WIPE_PENDING_KEY), false);
  assert.equal(log.filter((x) => x === "clear").length, 3);
});

test("signOut 에 걸기: 지운 뒤 로그아웃, 지우기가 실패해도 로그아웃은 되고, 'others' 는 지우지 않는다", async () => {
  const order: string[] = [];
  const auth = {
    signOut: async (options?: { scope?: "global" | "local" | "others" }) => {
      order.push(`signOut:${options?.scope ?? "global"}`);
      return { error: null };
    },
  };
  let fail = false;
  const run = async () => {
    order.push("wipe");
    if (fail) throw new Error("storage");
  };
  wipeOnSignOut(auth, run);
  wipeOnSignOut(auth, run); // 두 번 걸어도 한 번만

  assert.deepEqual(await auth.signOut(), { error: null });
  assert.deepEqual(order.splice(0), ["wipe", "signOut:global"]);
  await auth.signOut({ scope: "local" });
  assert.deepEqual(order.splice(0), ["wipe", "signOut:local"]);
  await auth.signOut({ scope: "others" });
  assert.deepEqual(order.splice(0), ["signOut:others"]);
  fail = true;
  await auth.signOut();
  assert.deepEqual(order.splice(0), ["wipe", "signOut:global"]);
});

test("한 번에 지우기는 올린 시험지·변환 결과 네 칸을 모두 비운다", async () => {
  const cleared: string[] = [];
  const global = globalThis as { indexedDB?: unknown };
  const db = {
    close: () => {},
    transaction: (names: string[]) => {
      const tx: { oncomplete?: () => void; objectStore: (name: string) => { clear: () => void } } = {
        objectStore: (name) => {
          assert.ok(names.includes(name));
          return { clear: () => void cleared.push(name) };
        },
      };
      setImmediate(() => tx.oncomplete?.());
      return tx;
    },
  };
  global.indexedDB = {
    open: () => {
      const req: { result: unknown; onsuccess?: () => void } = { result: db };
      setImmediate(() => req.onsuccess?.());
      return req;
    },
  };
  try {
    assert.equal(await clearWebConvertData(), true);
  } finally {
    delete global.indexedDB;
  }
  assert.deepEqual(cleared.sort(), ["blobs", "jobBlobs", "jobs", "sessions"]);
});

test("T1: 저장소가 열리지 않아도 지우기는 제한 시간 안에 false 로 돌아온다(로그아웃을 막지 않음)", async () => {
  const idb = installFakeIdb();
  idb.hang = true;
  try {
    const answer = await Promise.race([clearWebConvertData(50), new Promise<string>((resolve) => setTimeout(() => resolve("멈춤"), 2000))]);
    assert.equal(answer, false);
  } finally {
    idb.uninstall();
  }
});

test("T1: 브라우저 Supabase 클라이언트의 signOut 이 보관한 시험지·결과를 먼저 지운다(연결 시험)", async () => {
  const idb = installFakeIdb();
  const env = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY };
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:9";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";
  try {
    // 앞사람이 남긴 것
    for (const name of ["sessions", "blobs", "jobs", "jobBlobs"]) idb.stores.get(name)!.set("k", { id: "k", key: "k" });
    const { createClient } = await import("../../supabase/client.ts");
    await createClient().auth.signOut();
    assert.deepEqual(["sessions", "blobs", "jobs", "jobBlobs"].map((name) => idb.count(name)), [0, 0, 0, 0]);
  } finally {
    idb.uninstall();
    if (env.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = env.url;
    if (env.key === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = env.key;
  }
});

const job = (patch: Partial<StoredJob>): StoredJob => ({
  id: "j",
  accountId: "a",
  createdAt: 1,
  heartbeatAt: 1,
  fileName: "x.pdf",
  conversionId: "c",
  items: [],
  finished: true,
  stop: null,
  settlement: null,
  fileBox: null,
  ...patch,
});

test("보관 기록 합치기: 다른 탭이 적어 둔 파일함 번호를 지우지 않는다", () => {
  const saved = job({ fileBox: { id: "f", expiresAt: "e" } });
  assert.deepEqual(mergeJob(saved, job({ boxPending: "old" })).fileBox, saved.fileBox);
  assert.equal(mergeJob(saved, job({ boxPending: "old" })).boxPending, null);
  assert.equal(mergeJob(job({}), job({ boxPending: "p" })).boxPending, "p");
});

test("'크레딧 반환됨'은 서버가 센 성공 수가 우리가 받은 수와 같을 때만 말한다", () => {
  const settled = (okCount: number, status: Settlement["status"] = "completed"): Settlement => ({
    status,
    okCount,
    refunded: 1,
    running: null,
    remainingCredits: 1,
    webFreeRemaining: 1,
    providerOutage: false,
  });
  const items = [{ state: "ok" as const }, { state: "failed" as const, kind: "lost" as const }];
  assert.equal(canClaimRefund(items, settled(1)), true);
  assert.equal(canClaimRefund(items, settled(2)), false); // 받지 못한 성공이 차감됨
  assert.equal(canClaimRefund(items, settled(1, "cancelling")), false);
  assert.equal(canClaimRefund(items, null), false);
});

test("문제 찾기의 503: 웹 무료 비용 상한과 하루 한도를 가려 말한다", () => {
  assert.deepEqual(classifyDetectError(503, "web_free_cost_cap", null), { kind: "blocked", code: "free_cost_cap", serverCode: "web_free_cost_cap" });
  assert.deepEqual(classifyDetectError(503, "cost_cap", null), { kind: "blocked", code: "daily", serverCode: "cost_cap" });
});

test("지문: 같은 바이트면 같은 값, 소문자 16진수 64자(서버와 같은 SHA-256)", async () => {
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255, 128, 7]);
  const hex = await sha256Hex(bytes);
  assert.match(hex, /^[0-9a-f]{64}$/);
  assert.equal(await sha256Hex(bytes.slice()), hex);
  assert.equal(hex, createHash("sha256").update(bytes).digest("hex"));
  // 큰 버퍼의 일부만 가리키는 배열도 그 부분만 센다
  const wide = new Uint8Array([1, 2, ...bytes, 3]);
  assert.equal(await sha256Hex(wide.subarray(2, 2 + bytes.length)), hex);
});
