// [변환] 뒤 흐름 전체 — 가짜 서버·저장·파일함으로(conversion-flow.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomFillSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";

import { looksLikeHangulFile } from "../../file-box.ts";
import { answersKey, boxIsStale, invalidFormulaRows, STORED_TEXT_MAX, type AnswerEntry } from "../answers.ts";
import { blockedByStaleBox, classifyStartReply, openPastFlow, startFlow, type FileBoxHint, type Flow, type FlowDeps } from "./conversion-flow.ts";
import { saveToFileBox, type BoxResult, type BoxSaveInput, type ReplaceOutcome, type ShareReply } from "./file-box-client.ts";
import { sha256Hex } from "./fingerprint.ts";
import { mergeJob, type JobImages, type StoredJob } from "./job-store.ts";
import type { PreparedProblem } from "./prepare-problems.ts";
import type { ApiReply, FinishReason } from "./run-conversion.ts";

const parity = JSON.parse(readFileSync(new URL("../parse-problem.parity.json", import.meta.url), "utf8")) as {
  images: Record<string, { b64: string }>;
};
const PNG = new Uint8Array(Buffer.from(Object.values(parity.images)[0].b64, "base64"));
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);

const reply = (status: number, body: Record<string, unknown>, retryAfter: number | null = null): ApiReply => ({ status, body, retryAfter });
const okProblem = (idx: number) => reply(200, { status: "ok", idx, problem: { number: idx + 1, elements: [{ type: "text", content: `문제 ${idx + 1}` }] } });

/** jpegAt: 크기를 줄여 JPEG 로 보내는 문제 */
async function prepared(count: number, jpegAt: number[] = []): Promise<PreparedProblem[]> {
  return Promise.all(
    Array.from({ length: count }, async (_, i) => {
      const upload = jpegAt.includes(i) ? JPEG : PNG;
      return {
        image: PNG,
        upload,
        mediaType: jpegAt.includes(i) ? ("image/jpeg" as const) : ("image/png" as const),
        sha256: await sha256Hex(upload),
        figures: i === 0 ? [PNG] : [],
        original: i === 0 ? PNG : null,
      };
    }),
  );
}

interface Options {
  count?: number;
  jpegAt?: number[];
  start?: Array<ApiReply | Error>;
  problem?: (idx: number, call: number) => ApiReply | Promise<ApiReply>;
  box?: BoxResult[];
  choose?: boolean;
  finishRunning?: number;
  /** 열리기 전까지 첫 저장(save)이 끝나지 않는다 — 줄 서 있는 쓰기를 겹쳐 보려고 */
  saveGate?: Promise<void>;
  /** 시험지 보관본 지우기가 저장소 오류로 실패한다 */
  discardFails?: boolean;
  /** 열리기 전까지 보관 여부 답(choose, 서버 PATCH)이 끝나지 않는다 */
  chooseGate?: Promise<void>;
  /** 열리기 전까지 미리보기 그림 만들기(thumbnail)가 끝나지 않는다 */
  thumbGate?: Promise<void>;
}

function harness(options: Options = {}) {
  const log = {
    starts: [] as Parameters<FlowDeps["api"]["start"]>[0][],
    sent: [] as Array<{ idx: number; sha: string; mediaType: string; magic: string }>,
    finishes: [] as FinishReason[],
    guards: [] as Array<{ id: string | null; released: boolean }>,
    jobs: [] as StoredJob[],
    /** store.update 가 불린 횟수 */
    updates: 0,
    /** store.remove 가 지운 작업 번호(저장 도중 로그아웃으로 되살아난 기록을 지울 때) */
    removes: [] as string[],
    savedImages: [] as number[],
    boxes: [] as BoxSaveInput[],
    choices: [] as boolean[],
    events: [] as Array<[string, Record<string, unknown>]>,
    /** 올린 시험지 보관본을 지우라고 부른 세션 번호(§3 — 결과가 도착하면 그 시험지를 지운다) */
    discarded: [] as string[],
  };
  const ok = new Set<number>();
  const calls = new Map<number, number>();
  const starts = [...(options.start ?? [])];
  const boxes = [...(options.box ?? [])];
  let ids = 0;
  /** 가짜 IndexedDB — 실물처럼 없는 작업은 되살리지 않는다 */
  const stored = new Map<string, StoredJob>();
  const queues = new Map<string, Promise<unknown>>();

  const deps: FlowDeps = {
    prepare: async (onProgress) => {
      const list = await prepared(options.count ?? 3, options.jpegAt);
      onProgress(list.length, list.length);
      return list;
    },
    api: {
      start: async (body) => {
        log.starts.push(body);
        const next = starts.shift();
        if (next instanceof Error) throw next;
        return next ?? reply(200, { conversion_id: "conv-1", remaining_credits: 10, paid: false, web_free_remaining: 2, max_attempts: 3 });
      },
      problem: async (_conversionId, body) => {
        const bytes = Buffer.from(body.image.data, "base64");
        log.sent.push({
          idx: body.idx,
          sha: createHash("sha256").update(bytes).digest("hex"),
          mediaType: body.image.media_type,
          magic: bytes.subarray(0, 3).toString("hex"),
        });
        const call = (calls.get(body.idx) ?? 0) + 1;
        calls.set(body.idx, call);
        const result = await (options.problem?.(body.idx, call) ?? okProblem(body.idx));
        if (result.body.status === "ok") ok.add(body.idx);
        return result;
      },
      finish: async (_conversionId, reason) => {
        log.finishes.push(reason);
        return reply(200, {
          status: ok.size ? "completed" : "failed",
          ok_count: ok.size,
          refunded: (options.count ?? 3) - ok.size,
          remaining_credits: 12,
          web_free_remaining: 5 - ok.size,
        });
      },
    },
    store: {
      save: async (job, images) => {
        await options.saveGate;
        log.savedImages.push(images.length);
        log.jobs.push(structuredClone(job));
        stored.clear();
        stored.set(job.id, structuredClone(job));
      },
      update: async (job) => {
        log.updates++;
        log.jobs.push(structuredClone(job));
        const prev = stored.get(job.id);
        if (prev) stored.set(job.id, structuredClone(mergeJob(prev, job)));
      },
      read: async (id) => structuredClone(stored.get(id) ?? null),
      remove: async (id) => {
        log.removes.push(id);
        stored.delete(id);
      },
    },
    exclusive: <T,>(name: string, fn: () => Promise<T>) => {
      const run = (queues.get(name) ?? Promise.resolve()).then(fn);
      queues.set(name, run.catch(() => {}));
      return run;
    },
    fileBox: {
      save: async (input) => {
        log.boxes.push(input);
        return boxes.shift() ?? { status: "saved", id: "file-1", expiresAt: "2027-01-10T00:00:00Z" };
      },
      choose: async (enabled) => {
        log.choices.push(enabled);
        await options.chooseGate;
        return options.choose ?? true;
      },
    },
    session: {
      discard: async (id) => {
        if (options.discardFails) throw new Error("저장소 오류");
        log.discarded.push(id);
      },
    },
    thumbnail: async () => {
      await options.thumbGate;
      return "dGh1bWI=";
    },
    guard: (id) => {
      const entry = { id, released: false };
      log.guards.push(entry);
      return () => {
        entry.released = true;
      };
    },
    lock: () => () => {},
    sleep: async () => {},
    now: () => Date.now(),
    newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
    track: (name, params) => void log.events.push([name, params]),
  };
  return { deps, log, stored };
}

const start = (deps: FlowDeps) => startFlow({ fileName: "중간고사.pdf", accountId: "user-a", sessionId: "sess-1" }, deps);
/**
 * 조건이 참이 될 때까지 기다린다 — 흐름 상태가 바뀌면 바로 깨고(아니면 5ms 마다), 실제 시간(기본 2초)으로 끊는다.
 * 예전에는 setImmediate 200번이었다: sha256 이 스레드 풀에서 돌아 병렬 실행처럼 느린 환경에서는 200번이 너무 짧아 가끔 실패했다.
 * 조건은 깬 직후 setImmediate 한 번을 지난 뒤에 본다 — 흐름이 상태를 바꾸는 코드 한가운데가 아니라, 대기 중이던 보관 쓰기 같은 일이
 * 한 바퀴 돈 뒤여야 예전(setImmediate 마다 확인)과 같은 순간을 보게 된다.
 */
const until = async (flow: Flow, done: () => boolean, timeoutMs = 2000) => {
  const deadline = Date.now() + timeoutMs;
  while (!done() && Date.now() < deadline) {
    await new Promise<void>((resolve) => {
      let unsubscribe: (() => void) | undefined;
      const wake = () => {
        clearTimeout(timer);
        unsubscribe?.();
        resolve();
      };
      const timer = setTimeout(wake, 5);
      unsubscribe = flow.subscribe(wake);
    });
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(done(), `기다리던 상태가 안 됨: ${flow.getState().step}`);
};

test("성공: 보낸 바이트 = start 지문, 형식 = 첫 바이트, 한글 파일·파일함·정산", async () => {
  const { deps, log } = harness({ jpegAt: [1] });
  const flow = start(deps);
  await flow.idle();
  const s = flow.getState();

  assert.equal(s.step, "done");
  assert.equal(log.starts.length, 1);
  assert.equal(log.starts[0].problem_count, 3);
  assert.equal(log.starts[0].file_name, "중간고사.pdf");
  for (const sent of log.sent) {
    assert.equal(sent.sha, log.starts[0].image_sha256[sent.idx], `${sent.idx}번 지문`);
    assert.equal(sent.magic, sent.mediaType === "image/jpeg" ? "ffd8ff" : "89504e", `${sent.idx}번 형식`);
  }
  assert.deepEqual(log.sent.map((x) => x.mediaType).sort(), ["image/jpeg", "image/png", "image/png"]);

  assert.equal(s.file.status, "ready");
  assert.equal(s.file.name, "중간고사.hwpx");
  assert.equal(looksLikeHangulFile(s.file.bytes!.subarray(0, 8)), true);
  assert.equal(s.settlement?.okCount, 3);
  assert.equal(s.remainingCredits, 12);
  assert.equal(s.freeRemaining, 2);
  assert.deepEqual(log.finishes, ["done"]);

  // 12-26(사용자 결정 ⓐ): 변환이 끝나도 저절로 보관하지 않는다 — 첫 [한글 파일 받기]·[카카오톡 보내기]를 누를 때 한 번
  assert.equal(s.box.status, "idle");
  assert.equal(log.boxes.length, 0);
  assert.equal(log.jobs.at(-1)!.fileBox, null);
  await flow.ensureBox();
  assert.equal(flow.getState().box.status, "saved");
  assert.equal(log.boxes.length, 1);
  assert.equal(log.boxes[0].fileName, "중간고사.hwpx");
  assert.equal(log.boxes[0].conversionId, "conv-1");
  assert.equal(log.boxes[0].problemCount, 3);
  assert.equal(log.boxes[0].figureCount, 1);
  assert.equal(log.boxes[0].previewImage, "dGh1bWI=");
  assert.ok(log.boxes[0].preview!.body.some((b) => b.t === "img" && !("src" in b && b.src)));

  // 창 닫기 감시: 시작 전(확인창만) → 변환 중(정산 알림 포함) → 둘 다 해제
  assert.deepEqual(log.guards.map((g) => g.id), [null, "conv-1"]);
  assert.ok(log.guards.every((g) => g.released));

  const job = log.jobs.at(-1)!;
  assert.deepEqual(log.savedImages, [3]);
  assert.equal(job.finished, true);
  assert.equal(job.accountId, "user-a");
  assert.equal(job.conversionId, "conv-1");
  assert.deepEqual(job.items.map((i) => i.state), ["ok", "ok", "ok"]);
  assert.deepEqual(job.fileBox, { id: "file-1", expiresAt: "2027-01-10T00:00:00Z", answersKey: "[null,null,null]" });
  assert.deepEqual(log.events.map((e) => e[0]), ["web_convert_start", "web_convert_done"]);
  assert.equal(log.events[1][1].ok, 3);
});

test("일부 실패: 파일은 만들고, 보관 여부를 아직 안 정한 회원에게 묻는다", async () => {
  const { deps, log } = harness({
    problem: (idx) => (idx === 1 ? reply(200, { status: "failed", idx, reason: "unreadable", retryable: false }) : okProblem(idx)),
    box: [{ status: "needs_choice" }],
  });
  const flow = start(deps);
  await flow.idle();
  assert.equal(flow.getState().file.status, "ready");
  assert.equal(flow.getState().box.status, "idle", "끝났다고 저절로 묻지 않는다 — 첫 받기에서 서버가 알려 준다");
  await flow.ensureBox();
  assert.equal(flow.getState().box.status, "ask");
  assert.deepEqual(flow.getState().items.map((i) => i.state), ["ok", "failed", "ok"]);

  await flow.chooseBox(true);
  assert.deepEqual(log.choices, [true]);
  assert.equal(flow.getState().box.status, "saved");
  assert.equal(log.boxes.length, 2);
});

test("보관 안 함을 고르면 올리지 않는다 · 선택 저장이 실패하면 다시 묻는다", async () => {
  const no = harness({ box: [{ status: "needs_choice" }] });
  const flow = start(no.deps);
  await flow.idle();
  await flow.ensureBox();
  await flow.chooseBox(false);
  assert.equal(flow.getState().box.status, "disabled");
  assert.equal(no.log.boxes.length, 1);

  const broken = harness({ box: [{ status: "needs_choice" }], choose: false });
  const again = start(broken.deps);
  await again.idle();
  await again.ensureBox();
  await again.chooseBox(true);
  assert.equal(again.getState().box.status, "ask");
});

test("전부 실패: 파일도 보관도 없다", async () => {
  const { deps, log } = harness({ problem: (idx) => reply(200, { status: "failed", idx, reason: "unreadable", retryable: false }) });
  const flow = start(deps);
  await flow.idle();
  const s = flow.getState();
  assert.equal(s.step, "done");
  assert.equal(s.file.status, "none");
  assert.equal(s.settlement?.refunded, 3);
  assert.equal(log.boxes.length, 0);
});

test("로그인이 풀리면 finish·파일함을 부르지 않고, 받은 결과로 파일은 만든다", async () => {
  const { deps, log } = harness({ count: 5, problem: (idx) => (idx === 0 ? okProblem(0) : reply(401, { code: "unauthorized" })) });
  const flow = start(deps);
  await flow.idle();
  const s = flow.getState();
  assert.equal(s.stop, "auth");
  assert.equal(s.file.status, "ready");
  assert.equal(s.box.status, "idle", "저절로 보관을 시도하지 않는다 — 받으려 누를 때 서버가 거절하면 그때 '보관 못 함'");
  assert.equal(log.finishes.length, 0);
  assert.equal(log.boxes.length, 0);
});

test("그만두기: 보낸 문제는 받고, 안 보낸 문제는 건너뛴다", async () => {
  const gate: Array<() => void> = [];
  const { deps, log } = harness({
    count: 5,
    problem: (idx) => new Promise((resolve) => gate.push(() => resolve(okProblem(idx)))),
  });
  const flow = start(deps);
  await until(flow, () => gate.length === 3);
  flow.cancel();
  assert.equal(flow.getState().stopping, true);
  gate.forEach((open) => open());
  await flow.idle();
  const s = flow.getState();
  assert.equal(s.stop, "cancel");
  assert.deepEqual(s.items.map((i) => i.state), ["ok", "ok", "ok", "failed", "failed"]);
  assert.deepEqual(s.items.slice(3).map((i) => i.kind), ["skipped", "skipped"]);
  assert.equal(log.sent.length, 3);
  assert.equal(log.finishes[0], "cancel");
  assert.equal(s.file.status, "ready");
});

test("start 응답 분류", () => {
  const code = (status: number, c: string, extra: Record<string, unknown> = {}) => classifyStartReply(reply(status, { code: c, ...extra }));
  assert.deepEqual(classifyStartReply(null), { kind: "retry" });
  assert.deepEqual(code(401, "unauthorized"), { kind: "auth" });
  assert.deepEqual(code(402, "web_free_limit", { remaining: 2 }), { kind: "free_limit", remaining: 2 });
  assert.deepEqual(code(402, "insufficient_credits", { credits: 1, required: 3 }), { kind: "insufficient", credits: 1, required: 3 });
  assert.deepEqual(code(403, "expired"), { kind: "block", code: "expired", serverCode: "expired" });
  assert.deepEqual(code(403, "disabled"), { kind: "block", code: "disabled", serverCode: "disabled" });
  assert.deepEqual(code(403, "datacenter_ip"), { kind: "block", code: "datacenter", serverCode: "datacenter_ip" });
  assert.deepEqual(code(403, "no_profile"), { kind: "block", code: "server", serverCode: "no_profile" });
  assert.deepEqual(code(429, "ip_daily"), { kind: "block", code: "convert_daily", serverCode: "ip_daily" });
  // 계정별 하루 시작 상한(D-065 검수) — 같은 '시작할 때의 하루 한도' 막힘 화면으로 간다(재시도 아님: 다시 눌러도 같다)
  assert.deepEqual(code(429, "user_daily"), { kind: "block", code: "convert_daily", serverCode: "user_daily" });
  assert.deepEqual(code(503, "cost_cap"), { kind: "block", code: "convert_daily", serverCode: "cost_cap" });
  assert.deepEqual(code(503, "web_free_cost_cap"), { kind: "block", code: "free_cost_cap", serverCode: "web_free_cost_cap" });
  assert.deepEqual(code(409, "request_mismatch"), { kind: "mismatch" });
  for (const [status, c] of [[429, "rate"], [503, "paid_check_failed"], [500, "start_failed"], [500, "server_config"], [400, "bad_body"]] as const) {
    assert.deepEqual(code(status, c), { kind: "retry" }, c);
  }
});

test("시작 실패 뒤 다시 시도는 같은 요청 번호·같은 지문(두 번 차감 없음)", async () => {
  const { deps, log } = harness({ start: [new Error("offline")] });
  const flow = start(deps);
  await flow.idle();
  assert.equal(flow.getState().step, "stopped");
  assert.deepEqual(flow.getState().error, { kind: "retry" });
  assert.ok(log.guards.every((g) => g.released));
  assert.equal(log.sent.length, 0);

  flow.retryStart();
  await flow.idle();
  assert.equal(flow.getState().step, "done");
  assert.equal(log.starts.length, 2);
  assert.deepEqual(log.starts[1], log.starts[0]);
});

test("요청 번호가 어긋나면 새 번호로 한 번만", async () => {
  const mismatch = reply(409, { code: "request_mismatch" });
  const once = harness({ start: [mismatch] });
  const flow = start(once.deps);
  await flow.idle();
  assert.equal(flow.getState().step, "done");
  assert.notEqual(once.log.starts[0].request_id, once.log.starts[1].request_id);

  const twice = harness({ start: [mismatch, mismatch, mismatch] });
  const stuck = start(twice.deps);
  await stuck.idle();
  assert.equal(stuck.getState().step, "stopped");
  assert.equal(twice.log.starts.length, 2);
});

test("무료 한도 초과로 시작이 막히면 아무 문제도 보내지 않는다", async () => {
  const { deps, log } = harness({ start: [reply(402, { code: "web_free_limit", remaining: 1 })] });
  const flow = start(deps);
  await flow.idle();
  assert.deepEqual(flow.getState().error, { kind: "free_limit", remaining: 1 });
  flow.retryStart();
  await flow.idle();
  assert.equal(log.starts.length, 1);
  assert.equal(log.sent.length, 0);
});

test("시작 응답을 기다리는 동안 화면을 떠나면 바로 취소 정산", async () => {
  const { deps, log } = harness();
  let open = () => {};
  const original = deps.api.start;
  deps.api.start = async (body) => {
    await new Promise<void>((resolve) => (open = resolve));
    return original(body);
  };
  const flow = start(deps);
  await until(flow, () => flow.getState().step === "starting");
  flow.dispose();
  open();
  await flow.idle();
  assert.deepEqual(log.finishes, ["cancel"]);
  assert.equal(log.sent.length, 0);
});

test("문제 사진을 못 만들면 시작하지 않는다", async () => {
  const { deps, log } = harness();
  deps.prepare = async () => {
    throw new Error("canvas");
  };
  const flow = start(deps);
  await flow.idle();
  assert.deepEqual(flow.getState().error, { kind: "prepare" });
  assert.equal(log.starts.length, 0);
});

const pastJob = (patch: Partial<StoredJob> = {}): StoredJob => ({
  id: "job-1",
  accountId: "user-a",
  createdAt: Date.now() - 1000,
  heartbeatAt: Date.now() - 100_000,
  fileName: "지난 시험.pdf",
  conversionId: "conv-9",
  items: [
    { state: "ok", figureCount: 0, problem: { number: 1, elements: [{ type: "text", content: "가" }] } },
    { state: "waiting", figureCount: 0 },
  ],
  finished: false,
  stop: null,
  settlement: null,
  fileBox: null,
  ...patch,
});
const pastImages: JobImages[] = [0, 1].map(() => ({ image: PNG, figures: [], upload: null, original: null }));

test("지난 결과 열기: 정산을 확인하고 파일을 다시 만든다 — 문제는 보내지 않고, 파일함 보관은 첫 받기 때 한 번", async () => {
  const { deps, log } = harness({ count: 2 });
  const flow = openPastFlow(pastJob(), pastImages, deps);
  assert.equal(flow.getState().file.status, "ready");
  assert.equal(flow.getState().fromPast, true);
  await flow.idle();
  assert.deepEqual(log.finishes, ["done"]);
  assert.equal(log.sent.length, 0);
  assert.equal(log.starts.length, 0);
  // 12-26: 지난 결과를 열었다고 저절로 보관하지 않는다
  assert.equal(log.boxes.length, 0);
  assert.equal(flow.getState().box.status, "idle");
  await flow.ensureBox();
  assert.equal(log.boxes.length, 1);
  assert.equal(flow.getState().box.status, "saved");
  assert.deepEqual(flow.getState().items.map((i) => i.state), ["ok", "failed"]);
});

test("첫 보관: 보관한 뒤에는 다시 불러도 올리지 않는다", async () => {
  const { deps, log, stored } = harness();
  const flow = start(deps);
  await flow.idle();
  await flow.ensureBox();
  assert.equal(flow.getState().box.status, "saved");
  await flow.retryBox();
  await flow.retryBox();
  await flow.ensureBox();
  assert.equal(log.boxes.length, 1);

  // 새로고침 뒤 '지난 변환 결과'로 열어도
  const job = [...stored.values()][0];
  const past = openPastFlow(job, flow.getState().images, deps);
  await past.idle();
  assert.equal(log.boxes.length, 1);
  assert.equal(past.getState().box.id, "file-1");
});

test("첫 보관 실패: 파일은 그대로 받을 수 있고, 올리다 끊긴 줄부터 마저 끝낸다", async () => {
  const { deps, log, stored } = harness({
    box: [{ status: "failed", pendingId: "row-1" }, { status: "failed" }, { status: "saved", id: "row-1", expiresAt: "x" }],
  });
  const flow = start(deps);
  await flow.idle();
  await flow.ensureBox();
  assert.equal(flow.getState().box.status, "failed");
  assert.equal(flow.getState().file.status, "ready");
  assert.equal(looksLikeHangulFile(flow.getState().file.bytes!.subarray(0, 8)), true);
  assert.equal([...stored.values()][0].boxPending, "row-1");

  await flow.retryBox(); // 오프라인 — 새 줄도 못 만들면 옛 줄 번호를 잃지 않는다
  await flow.retryBox();
  assert.deepEqual(log.boxes.map((b) => b.pendingId), [null, "row-1", "row-1"]);
  assert.equal(flow.getState().box.status, "saved");
  assert.equal([...stored.values()][0].boxPending, null);
});

test("두 탭이 같은 지난 결과를 열어도 한 번만 보관", async () => {
  const { deps, log, stored } = harness({ count: 2 });
  stored.set("job-1", pastJob());
  const a = openPastFlow(pastJob(), pastImages, deps);
  const b = openPastFlow(pastJob(), pastImages, deps);
  await Promise.all([a.idle(), b.idle()]);
  await Promise.all([a.ensureBox(), b.ensureBox()]);
  assert.equal(log.boxes.length, 1);
  assert.equal(a.getState().box.status, "saved");
  assert.equal(b.getState().box.status, "saved");
});

test("보내는 중에 닫힌 문제는 '안 보냄'이 아니라 '결과를 못 받음'", async () => {
  const gate: Array<() => void> = [];
  const { deps, stored } = harness({
    count: 4,
    problem: (idx) => new Promise((resolve) => gate.push(() => resolve(okProblem(idx)))),
  });
  const flow = start(deps);
  await until(flow, () => gate.length === 3 && [...stored.values()][0]?.items[2]?.kind === "lost");
  const job = [...stored.values()][0];
  assert.deepEqual(job.items.map((i) => [i.state, i.kind]), [
    ["waiting", "lost"],
    ["waiting", "lost"],
    ["waiting", "lost"],
    ["waiting", undefined],
  ]);
  const past = openPastFlow(job, flow.getState().images, harness({ count: 4 }).deps);
  assert.deepEqual(past.getState().items.map((i) => i.kind), ["lost", "lost", "lost", "skipped"]);
  flow.forget(); // 남은 문제를 보내지 않게 하고
  gate.forEach((open) => open()); // 걸려 있는 요청을 풀어 준다(안 풀면 시간 초과 타이머가 남는다)
  await Promise.all([flow.idle(), past.idle()]);
});

test("로그아웃(forget): 새 문제를 보내지 않고, 보관 기록·파일함에 더 쓰지 않는다", async () => {
  const gate: Array<() => void> = [];
  const { deps, log, stored } = harness({
    count: 5,
    problem: (idx) => new Promise((resolve) => gate.push(() => resolve(okProblem(idx)))),
  });
  const flow = start(deps);
  await until(flow, () => gate.length === 3);
  flow.forget();
  stored.clear(); // 로그아웃이 지운다
  const writes = log.jobs.length;
  gate.forEach((open) => open());
  await flow.idle();
  assert.equal(log.sent.length, 3);
  assert.equal(log.jobs.length, writes);
  assert.equal(log.boxes.length, 0);
  assert.equal(stored.size, 0);
  assert.ok(log.guards.every((g) => g.released));
});

test("지난 결과 열기: 이미 보관·정산한 것은 다시 올리지도 묻지도 않는다", async () => {
  const { deps, log } = harness();
  const flow = openPastFlow(
    pastJob({
      finished: true,
      settlement: { status: "completed", okCount: 1, refunded: 1, running: null, remainingCredits: 9, webFreeRemaining: 4, providerOutage: false },
      fileBox: { id: "file-7", expiresAt: "2027-01-01T00:00:00Z" },
    }),
    pastImages,
    deps,
  );
  await flow.idle();
  assert.equal(log.finishes.length, 0);
  assert.equal(log.boxes.length, 0);
  assert.equal(flow.getState().box.id, "file-7");
});

const brokenProblem = (idx: number) => reply(200, { status: "ok", idx, problem: { number: idx + 1, elements: [{ type: "table", rows: "깨진 표" }] } });

test("B1: 한글 파일에 넣지 못해 사진으로 대신한 문제만 성공했으면, 미리보기 없이 파일함에 보관한다", async () => {
  // 조립기를 깨는 데이터는 미리보기 만들기도 깬다 — 예외가 보관 전체를 막으면 [다시 보관]도 계속 실패한다
  const { deps, log } = harness({ count: 1, problem: (idx) => brokenProblem(idx) });
  const flow = start(deps);
  await flow.idle();
  assert.deepEqual(flow.getState().replaced, [1]);
  assert.equal(flow.getState().file.status, "ready");
  await flow.ensureBox();
  assert.equal(flow.getState().box.status, "saved");
  assert.equal(log.boxes.length, 1);
  assert.equal(log.boxes[0].preview, null);
  assert.equal(log.boxes[0].previewImage, null);
});

test("N11: 첫 성공 문제가 사진으로 대신됐으면 대신되지 않은 다음 성공 문제로 미리보기를 만든다", async () => {
  const { deps, log } = harness({ count: 3, problem: (idx) => (idx === 0 ? brokenProblem(idx) : okProblem(idx)) });
  const flow = start(deps);
  await flow.idle();
  assert.deepEqual(flow.getState().replaced, [1]);
  await flow.ensureBox();
  assert.equal(flow.getState().box.status, "saved");
  assert.ok(log.boxes[0].preview, "대신되지 않은 문제로 미리보기가 만들어져야 한다");
  assert.deepEqual(log.boxes[0].preview!.body, [{ t: "text", v: "문제 2" }]);
  assert.equal(log.boxes[0].preview!.number, 2);
});

test("N11: 실패한 문제는 건너뛰고 첫 성공 문제를 고른다(대신된 문제와 상관없이)", async () => {
  const { deps, log } = harness({
    count: 3,
    problem: (idx) => (idx === 0 ? reply(200, { status: "failed", idx, reason: "unreadable", retryable: false }) : okProblem(idx)),
  });
  const flow = start(deps);
  await flow.idle();
  await flow.ensureBox();
  assert.equal(log.boxes[0].preview!.number, 2);
});

test("N13: 죽은 줄(pendingId)을 버린 뒤 새 줄 만들기가 실패하면 보관 기록의 boxPending 도 비운다", async () => {
  const { deps, log, stored } = harness({
    box: [{ status: "failed", pendingId: "row-1" }, { status: "failed", pendingId: null }, { status: "saved", id: "row-2", expiresAt: "x" }],
  });
  const flow = start(deps);
  await flow.idle();
  await flow.ensureBox();
  assert.equal([...stored.values()][0].boxPending, "row-1");
  await flow.retryBox(); // 그 줄은 쓸 수 없었고 새 줄도 못 만들었다 — 죽은 줄을 쥐고 있으면 안 된다
  assert.equal([...stored.values()][0].boxPending, null);
  await flow.retryBox();
  assert.deepEqual(log.boxes.map((b) => b.pendingId), [null, "row-1", null]);
  assert.equal(flow.getState().box.id, "row-2");
});

test("N14: web_convert_start 는 시작에 성공했을 때 한 번, web_convert_done 은 정산이 끝났을 때 한 번 — 개인정보 없이", async () => {
  const { deps, log } = harness({ count: 3, problem: (idx) => (idx === 1 ? reply(200, { status: "failed", idx, reason: "unreadable", retryable: false }) : okProblem(idx)) });
  const flow = start(deps);
  await flow.idle();
  await flow.ensureBox(); // 첫 받기 때의 보관 — 파일함에 올려도 변환 이벤트는 더 나가지 않는다
  assert.deepEqual(log.events.map((e) => e[0]), ["web_convert_start", "web_convert_done"]);
  assert.deepEqual(log.events[0][1], { n: 3, paid: false, free_remaining: 2 });
  const done = log.events[1][1];
  assert.deepEqual(Object.keys(done).sort(), ["failed", "ok", "reason", "sec"]);
  assert.equal(done.ok, 2);
  assert.equal(done.failed, 1);
  assert.equal(done.reason, "done");
  assert.equal(typeof done.sec, "number");
  // 파일 이름·문제 내용은 실리지 않는다
  assert.equal(JSON.stringify(log.events).includes("중간고사"), false);
  assert.equal(JSON.stringify(log.events).includes("문제 1"), false);
});

test("N14: 시작에 실패한 변환은 이벤트가 없고, 다시 시도해 성공하면 start 는 한 번만", async () => {
  const { deps, log } = harness({ start: [new Error("offline")] });
  const flow = start(deps);
  await flow.idle();
  assert.deepEqual(log.events, []);
  flow.retryStart();
  await flow.idle();
  assert.deepEqual(log.events.map((e) => e[0]), ["web_convert_start", "web_convert_done"]);
});

test("N14: 그만두기·차단기·로그인 만료로 멈추면 reason 에 그 이유가 실린다", async () => {
  const gate: Array<() => void> = [];
  const cancelled = harness({ count: 5, problem: (idx) => new Promise((resolve) => gate.push(() => resolve(okProblem(idx)))) });
  const flow = start(cancelled.deps);
  await until(flow, () => gate.length === 3);
  flow.cancel();
  gate.forEach((open) => open());
  await flow.idle();
  assert.equal(cancelled.log.events.filter((e) => e[0] === "web_convert_done").length, 1);
  assert.equal(cancelled.log.events.find((e) => e[0] === "web_convert_done")![1].reason, "cancel");

  const expired = harness({ count: 5, problem: (idx) => (idx === 0 ? okProblem(0) : reply(401, { code: "unauthorized" })) });
  const stopped = start(expired.deps);
  await stopped.idle();
  assert.equal(expired.log.events.find((e) => e[0] === "web_convert_done")![1].reason, "auth");
});

test("N14: 지난 결과를 다시 열어도 변환 이벤트는 나가지 않는다", async () => {
  const { deps, log } = harness({ count: 2 });
  const flow = openPastFlow(pastJob(), pastImages, deps);
  await flow.idle();
  assert.deepEqual(log.events, []);
});

// ------------------------------------------------------------------ N1: 계정 번호 없는 변환은 저장소에 남기지 않는다

test("N1: 계정이 확인되지 않은 채(accountId=null) 변환하면 결과·사진을 저장소에 남기지 않는다 — 앞사람 결과가 다음 사람에게 보이지 않게", async () => {
  const { deps, log } = harness({ count: 2 });
  const flow = startFlow({ fileName: "중간고사.pdf", accountId: null }, deps);
  await flow.idle();
  const s = flow.getState();
  // 화면에는 그대로 보여 준다(받기·파일함)
  assert.equal(s.step, "done");
  assert.equal(s.file.status, "ready");
  await flow.ensureBox();
  assert.equal(flow.getState().box.status, "saved");
  // 저장소에는 아무것도 쓰지 않는다
  assert.deepEqual(log.savedImages, []);
  assert.equal(log.updates, 0);
  assert.equal(log.jobs.length, 0);
});

test("N1: 파일함 보관의 pendingId 도 계정이 없는 변환은 보관 기록에 남기지 않는다(기록 자체가 없다)", async () => {
  const { deps, log } = harness({ count: 2, box: [{ status: "failed", pendingId: "row-1" }] });
  const flow = startFlow({ fileName: "중간고사.pdf", accountId: null }, deps);
  await flow.idle();
  await flow.ensureBox();
  assert.equal(flow.getState().box.status, "failed");
  assert.equal(log.jobs.length, 0);
});

test("P4: 로그아웃(forget) 전에 줄 서 있던 보관 쓰기는 앞의 쓰기가 끝난 뒤에도 하지 않는다 — 지운 것을 되살리지 않게", async () => {
  let open!: () => void;
  const saveGate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const { deps, log } = harness({ count: 2, saveGate });
  const flow = start(deps);
  await until(flow, () => flow.getState().step === "done");
  flow.forget(); // 로그아웃 — 저장소는 비워진다
  open(); // 느리던 첫 저장이 이제야 끝난다
  await flow.idle();
  assert.equal(log.updates, 0, "forget 뒤에 줄 서 있던 update 가 지워진 기록에 다시 쓴다");
  assert.equal(log.boxes.length, 0);
});

test("D-4: 보관 기록을 쓰는 도중 로그아웃(forget)이 지나가면 방금 쓴 기록도 지운다 — 지운 뒤에 앞사람 결과가 되살아나지 않게", async () => {
  let open!: () => void;
  const saveGate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const { deps, log, stored } = harness({ count: 2, saveGate });
  const flow = start(deps);
  await until(flow, () => flow.getState().step === "converting" || flow.getState().step === "done");
  flow.forget(); // 로그아웃 — 저장소는 비워졌는데
  open(); // 느리던 첫 저장이 그 뒤에야 끝나 기록을 다시 썼다
  await flow.idle();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(log.savedImages.length, 1, "첫 저장은 이미 시작돼 있었다");
  assert.deepEqual(log.removes, [log.jobs[0].id], "쓰고 난 직후 같은 작업을 지운다");
  assert.equal(stored.size, 0, "되살아난 기록이 남아 있으면 앞사람의 결과가 다음 사람에게 보일 수 있다");
  assert.equal(log.updates, 0, "forget 뒤에는 더 쓰지 않는다(P4)");
});

test("D-4: 로그아웃이 없었으면 쓴 기록을 지우지 않는다", async () => {
  const { deps, log, stored } = harness({ count: 2 });
  const flow = start(deps);
  await flow.idle();
  assert.deepEqual(log.removes, []);
  assert.equal(stored.size, 1);
});

test("D-4: 계정이 확인되지 않은 변환(accountId=null)은 쓰지도 지우지도 않는다", async () => {
  const { deps, log } = harness({ count: 2 });
  const flow = startFlow({ fileName: "중간고사.pdf", accountId: null }, deps);
  flow.forget();
  await flow.idle();
  assert.equal(log.savedImages.length, 0);
  assert.deepEqual(log.removes, []);
});

// ------------------------------------------------------------------ C. 서버가 start·begin 에서 거절할 때의 화면 처리

const SERVER_CONFIG = reply(500, { code: "server_config", error: "서버 설정 문제로 변환을 시작하지 못했습니다." });

test("C-1: start 500 server_config(운영에서 이메일 지문 키가 없을 때 등)는 조용히 멈추지 않고 '시작하지 못함' 안내(retry)로 간다 — 크레딧이 빠졌다는 값도, 로그인 필요도 아니다", async () => {
  const { deps, log } = harness({ start: [SERVER_CONFIG] });
  const flow = start(deps);
  await flow.idle();
  const s = flow.getState();
  assert.equal(s.step, "stopped", "멈춘 채 아무 안내도 없는 상태가 아니다");
  assert.deepEqual(s.error, { kind: "retry" }, "안내 화면(START_ERROR.retryTitle)으로 간다 — auth(로그인 필요)·insufficient(크레딧 부족)가 아니다");
  assert.equal(log.sent.length, 0, "문제를 보내지 않는다");
  assert.deepEqual(log.finishes, [], "서버에 변환이 생기지 않았으니 정산할 것도 없다");
  assert.equal(s.remainingCredits, null, "크레딧이 줄었다는 숫자를 만들지 않는다");
  assert.equal(s.freeRemaining, null);
  assert.equal(s.paid, null);
  assert.ok(log.guards.every((g) => g.released), "창 닫기 감시를 풀었다");
  assert.deepEqual(log.events, [], "시작하지 못한 변환은 변환 이벤트가 없다");
  assert.equal(log.jobs.length, 0, "보관 기록도 만들지 않는다");
});

test("C-1: server_config 뒤 [다시 시도]는 같은 요청 번호·같은 지문으로 다시 보낸다 — 서버가 고쳐졌으면 그대로 변환된다(두 번 차감 없음)", async () => {
  const { deps, log } = harness({ start: [SERVER_CONFIG] });
  const flow = start(deps);
  await flow.idle();
  flow.retryStart();
  await flow.idle();
  assert.equal(log.starts.length, 2);
  assert.deepEqual(log.starts[1], log.starts[0], "같은 request_id·같은 지문");
  assert.equal(flow.getState().step, "done");
});

test("C-1: server_config 가 계속되면 몇 번을 눌러도 같은 안내에서 같은 요청 번호로 다시 시도할 수 있다", async () => {
  const { deps, log } = harness({ start: [SERVER_CONFIG, SERVER_CONFIG, SERVER_CONFIG] });
  const flow = start(deps);
  await flow.idle();
  for (let i = 0; i < 2; i++) {
    flow.retryStart();
    await flow.idle();
    assert.deepEqual(flow.getState().error, { kind: "retry" });
  }
  assert.equal(log.starts.length, 3);
  assert.deepEqual(new Set(log.starts.map((b) => b.request_id)).size, 1, "같은 요청 번호");
});

test("C-2: 재가입 계정은 /me 가 5 로 보여도 start 가 402 web_free_limit 로 거절할 수 있다 — 남은 수를 담아 안내로 이어진다(문제를 보내지 않는다)", async () => {
  for (const remaining of [3, 1, 0]) {
    const { deps, log } = harness({ start: [reply(402, { code: "web_free_limit", error: `웹 무료는 ${remaining}문제 남았어요. 그 안에서 골라 주세요.`, remaining })] });
    const flow = start(deps);
    await flow.idle();
    assert.deepEqual(flow.getState().error, { kind: "free_limit", remaining }, `남은 ${remaining}`);
    assert.equal(flow.getState().step, "stopped");
    assert.equal(log.sent.length, 0);
    assert.equal(flow.getState().remainingCredits, null);
  }
  // 남은 수가 없거나 이상한 값이면 0(= 무료 소진 안내) — 더 많이 남았다고 말하지 않는다
  for (const remaining of [undefined, null, "2", -1, Number.NaN]) {
    const { deps } = harness({ start: [reply(402, { code: "web_free_limit", remaining })] });
    const flow = start(deps);
    await flow.idle();
    const error = flow.getState().error;
    assert.equal(error?.kind, "free_limit");
    assert.ok(error?.kind === "free_limit" && error.remaining <= 0, `이상한 남은 수 ${String(remaining)}`);
  }
});

test("C-2: free_limit 뒤 [다시 시도]는 의미가 없다 — 같은 거절을 반복하지 않고 서버에 다시 보내지 않는다", async () => {
  const { deps, log } = harness({ start: [reply(402, { code: "web_free_limit", remaining: 2 })] });
  const flow = start(deps);
  await flow.idle();
  flow.retryStart();
  await flow.idle();
  assert.equal(log.starts.length, 1);
});

test("C: 500 → (다시) 409 request_mismatch → 새 요청 번호로 한 번 → 402 web_free_limit 이 연달아 와도 마지막 거절(free_limit)이 안내가 되고, 번호는 같은 번호로 재시도 → 어긋나면 새 번호", async () => {
  const { deps, log } = harness({
    start: [SERVER_CONFIG, reply(409, { code: "request_mismatch" }), reply(402, { code: "web_free_limit", remaining: 2 })],
  });
  const flow = start(deps);
  await flow.idle();
  assert.deepEqual(flow.getState().error, { kind: "retry" });
  flow.retryStart();
  await flow.idle();
  assert.deepEqual(flow.getState().error, { kind: "free_limit", remaining: 2 });
  assert.equal(log.starts.length, 3);
  const ids = log.starts.map((b) => b.request_id);
  assert.equal(ids[0], ids[1], "다시 시도는 같은 요청 번호");
  assert.notEqual(ids[2], ids[1], "어긋났다는 답에만 새 번호");
  assert.deepEqual(log.starts[2].image_sha256, log.starts[0].image_sha256, "지문은 그대로");
  assert.equal(log.sent.length, 0);
  assert.deepEqual(log.finishes, []);
});

test("C-3: begin 단계의 409 not_retryable 은 그 문제를 실패로 확정하고 자동으로 다시 보내지 않는다 — 나머지 문제는 계속 변환한다", async () => {
  let calls = 0;
  const { deps, log } = harness({
    count: 3,
    problem: (idx) => {
      if (idx !== 1) return okProblem(idx);
      calls++;
      return reply(409, { code: "not_retryable", error: "이 문제는 다시 시도할 수 없습니다." });
    },
  });
  const flow = start(deps);
  await flow.idle();
  const s = flow.getState();
  assert.equal(calls, 1, "다시 시도할 수 없다고 한 문제는 한 번만 보낸다");
  assert.equal(log.sent.filter((x) => x.idx === 1).length, 1);
  assert.deepEqual(s.items.map((i) => i.state), ["ok", "failed", "ok"]);
  assert.equal(s.items[1].kind, "rejected", "다시 해도 같다 — 실패 확정");
  assert.equal(s.step, "done");
  assert.equal(s.stop, null, "차단기·중단이 아니다");
  assert.equal(s.file.status, "ready", "성공한 문제로 한글 파일을 만든다");
  assert.deepEqual(log.finishes, ["done"]);
});

test("C-3: 모든 문제가 not_retryable 이면 반복 없이 '하나도 못 바꿈' 상태로 끝난다", async () => {
  const { deps, log } = harness({ count: 2, problem: () => reply(409, { code: "not_retryable" }) });
  const flow = start(deps);
  await flow.idle();
  assert.equal(log.sent.length, 2, "문제마다 한 번");
  assert.deepEqual(flow.getState().items.map((i) => i.state), ["failed", "failed"]);
  assert.equal(flow.getState().step, "done");
  assert.equal(flow.getState().file.status, "none");
});

// ── §3(12-26 확정): 변환이 끝나 결과 화면에 오면 그 시험지의 브라우저 보관본(올린 파일·박스)을 지운다. 결과(job)는 남는다 ──

test("§3: 결과 화면에 오면 그 시험지의 보관본만 지우고, 지난 변환 결과 기록은 그대로 남는다", async () => {
  const { deps, log, stored } = harness();
  const flow = start(deps);
  await flow.idle();
  assert.equal(flow.getState().step, "done");
  assert.deepEqual(log.discarded, ["sess-1"], "이 변환의 시험지 한 개만");
  assert.equal(stored.size, 1, "job-store 의 결과는 24시간 남는다");
  assert.equal(log.jobs.at(-1)!.finished, true);
});

test("§3: 일부 문제가 실패했어도 지운다(실패한 문제는 크레딧이 돌아오고 다시 올리면 된다)", async () => {
  const { deps, log } = harness({ problem: (idx) => (idx === 1 ? reply(200, { status: "failed", idx, reason: "unreadable", retryable: false }) : okProblem(idx)) });
  const flow = start(deps);
  await flow.idle();
  assert.deepEqual(flow.getState().items.map((i) => i.state), ["ok", "failed", "ok"]);
  assert.deepEqual(log.discarded, ["sess-1"]);
});

test("§3: 하나도 못 바꿨으면(전부 실패) 지우지 않는다 — 받을 결과가 없고, 같은 시험지로 다시 시도할 수 있다", async () => {
  const { deps, log } = harness({ problem: (idx) => reply(200, { status: "failed", idx, reason: "unreadable", retryable: false }) });
  const flow = start(deps);
  await flow.idle();
  assert.equal(flow.getState().file.status, "none");
  assert.deepEqual(log.discarded, []);
});

test("§3: [그만두기]로 멈춰도 받을 결과가 있으면 지운다 · 성공 0개면 지우지 않는다", async () => {
  const gate: Array<() => void> = [];
  const some = harness({ count: 5, problem: (idx) => new Promise((resolve) => gate.push(() => resolve(okProblem(idx)))) });
  const flowSome = start(some.deps);
  await until(flowSome, () => gate.length === 3);
  flowSome.cancel();
  assert.deepEqual(some.log.discarded, [], "변환이 끝나기 전에는 지우지 않는다");
  gate.forEach((open) => open());
  await flowSome.idle();
  assert.equal(flowSome.getState().stop, "cancel");
  assert.deepEqual(some.log.discarded, ["sess-1"]);

  const failGate: Array<() => void> = [];
  const none = harness({
    count: 4,
    problem: (idx) => new Promise((resolve) => failGate.push(() => resolve(reply(200, { status: "failed", idx, reason: "unreadable", retryable: false })))),
  });
  const flowNone = start(none.deps);
  await until(flowNone, () => failGate.length === 3);
  flowNone.cancel();
  failGate.forEach((open) => open());
  await flowNone.idle();
  assert.equal(flowNone.getState().file.status, "none");
  assert.deepEqual(none.log.discarded, []);
});

test("§3: 로그인이 풀려 중단돼도(stop auth) 받은 결과가 있으면 지운다", async () => {
  const { deps, log } = harness({ count: 5, problem: (idx) => (idx === 0 ? okProblem(0) : reply(401, { code: "unauthorized" })) });
  const flow = start(deps);
  await flow.idle();
  assert.equal(flow.getState().stop, "auth");
  assert.deepEqual(log.discarded, ["sess-1"]);
});

test("§3: 변환 도중(진행 중)에는 지우지 않는다 — 시작이 막히거나 창을 닫아도 시험지는 남는다", async () => {
  const blocked = harness({ start: [reply(402, { code: "insufficient_credits", credits: 0, required: 3 })] });
  const flow = start(blocked.deps);
  await flow.idle();
  assert.equal(flow.getState().step, "stopped");
  assert.deepEqual(blocked.log.discarded, []);
});

test("§3: 지난 변환 결과를 다시 연 화면은 시험지 보관본을 건드리지 않는다", async () => {
  const { deps, log } = harness();
  const first = start(deps);
  await first.idle();
  log.discarded.length = 0;
  const job = log.jobs.at(-1)!;
  const past = openPastFlow(job, [{ image: PNG, figures: [PNG], upload: null, original: PNG }, { image: PNG, figures: [], upload: null, original: null }, { image: PNG, figures: [], upload: null, original: null }], deps);
  await past.idle();
  assert.deepEqual(log.discarded, []);
});

test("§3: 시험지 보관본 지우기가 저장소 오류로 실패해도 결과 화면·파일은 멀쩡하다", async () => {
  const { deps } = harness({ discardFails: true });
  const flow = start(deps);
  await flow.idle();
  assert.equal(flow.getState().step, "done");
  assert.equal(flow.getState().file.status, "ready");
});

test("§3: 시험지 번호 없이 시작해도(메모리로만 둔 시험지) 오류 없이 끝난다", async () => {
  const { deps, log } = harness();
  const flow = startFlow({ fileName: "중간고사.pdf", accountId: "user-a" }, deps);
  await flow.idle();
  assert.equal(flow.getState().step, "done");
  assert.deepEqual(log.discarded, []);
});

// ───────────────────────────── §4 정답 입력 · 파일함 보관 시점(12-26) ─────────────────────────────
const MC3: AnswerEntry = { kind: "mc", text: "3" };
const SHORT12: AnswerEntry = { kind: "short", text: "12" };
const FORMULA2: AnswerEntry = { kind: "formula", text: "sqrt(2)" };

/** zip 안 한 항목을 푼다 — 중앙 디렉터리에서 찾는다(시험용 최소 구현, 한글 파일은 deflate 또는 저장) */
function zipText(zip: Uint8Array, name: string): string {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocd = zip.length - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--;
  assert.ok(eocd >= 0, "zip 끝 표시");
  let at = view.getUint32(eocd + 16, true);
  for (let n = view.getUint16(eocd + 10, true); n > 0; n--) {
    assert.equal(view.getUint32(at, true), 0x02014b50);
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const entryName = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLen));
    if (entryName === name) {
      const data = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const raw = zip.subarray(data, data + compressed);
      return new TextDecoder().decode(method === 0 ? raw : inflateRawSync(raw));
    }
    at += 46 + nameLen + extraLen + commentLen;
  }
  assert.fail(`zip 에 ${name} 없음`);
}
/** 한글 파일 속 미주(정답) 수 */
const endnotes = (zip: Uint8Array | null | undefined) => (zipText(zip!, "Contents/section0.xml").match(/<hp:endNote\b/g) ?? []).length;

/** 변환이 끝난 흐름 */
async function finished(options: Options = {}) {
  const h = harness(options);
  const flow = start(h.deps);
  await flow.idle();
  return { ...h, flow };
}

test("§4: 정답을 넣으면 받는 파일이 그 자리에서(동기) 바뀐다 — 타이머를 기다리지 않는다", async () => {
  const { flow } = await finished();
  const before = flow.ensureFile();
  assert.equal(before.status, "ready");
  assert.equal(endnotes(before.bytes), 0);

  flow.setAnswers([{ idx: 0, entry: MC3 }, { idx: 1, entry: SHORT12 }, { idx: 2, entry: FORMULA2 }]);
  const after = flow.ensureFile();
  assert.equal(endnotes(after.bytes), 3);
  assert.notEqual(after.bytes, before.bytes);
  assert.equal(flow.ensureFile().bytes, after.bytes, "정답이 그대로면 다시 만들지 않는다(같은 바이트)");

  const doc = zipText(after.bytes!, "Contents/section0.xml");
  assert.ok(/[③]/.test(doc), "객관식 3 은 ③ 으로");
  assert.ok(doc.includes("12"), "주관식 글");
});

test("§4: 정답을 지우면 정답 없는 파일로 돌아가고, 종류만 바꾸거나 덜 쓴 수식은 파일을 바꾸지 않는다", async () => {
  const { flow } = await finished();
  flow.setAnswer(0, MC3);
  const withIt = flow.ensureFile().bytes;
  assert.equal(endnotes(withIt), 1);
  flow.setAnswer(0, null);
  assert.equal(endnotes(flow.ensureFile().bytes), 0);

  // 주관식 12 와 '객관식인데 보기 번호가 아닌 12'는 한글 파일에 같은 정답(글 12)이 들어간다 → 다시 만들지 않는다
  flow.setAnswer(1, SHORT12);
  const a = flow.ensureFile().bytes;
  flow.setAnswer(1, { kind: "mc", text: "12" });
  assert.equal(flow.ensureFile().bytes, a);
  // 덜 쓴 수식(괄호가 안 닫힘)은 파일에 못 들어간다 — 파일은 그대로, 화면은 몇 번이 문제인지 안다
  flow.setAnswer(2, { kind: "formula", text: "sqrt(" });
  assert.equal(flow.ensureFile().bytes, a);
  assert.deepEqual(invalidFormulaRows(flow.getState().answers), [3]);
  flow.setAnswer(2, { kind: "formula", text: "sqrt(2)" });
  // 미주는 정답이 있는 마지막 문제(3번)까지 이어진다 — 앞 문제의 미주는 비어 있다(앱과 같다. answers-parity 가 한 건씩 대조)
  assert.equal(endnotes(flow.ensureFile().bytes), 3);
});

test("§4: 목록 밖 번호·종류가 아닌 값은 무시하고, 너무 긴 글은 상한에서 자른다", async () => {
  const { flow } = await finished();
  flow.setAnswers([
    { idx: 0, entry: MC3 },
    { idx: 99, entry: SHORT12 },
    { idx: -1, entry: SHORT12 },
    { idx: 1.5, entry: SHORT12 },
    { idx: 2, entry: { kind: "weird", text: "x" } as never },
  ]);
  assert.deepEqual(flow.getState().answers, [MC3, null, null]);
  flow.setAnswer(1, { kind: "short", text: "가".repeat(5000) });
  assert.equal(flow.getState().answers[1]!.text.length, STORED_TEXT_MAX);
  // 같은 값을 다시 넣어도 상태가 바뀌지 않는다(구독자를 깨우지 않는다)
  let woke = 0;
  const off = flow.subscribe(() => woke++);
  flow.setAnswer(0, { ...MC3 });
  off();
  assert.equal(woke, 0);
});

test("§4: 변환이 끝나기 전과 로그아웃(forget) 뒤에는 정답을 받지 않는다", async () => {
  const gate: Array<() => void> = [];
  const running = harness({ count: 2, problem: (idx) => new Promise((resolve) => gate.push(() => resolve(okProblem(idx)))) });
  const flow = start(running.deps);
  await until(flow, () => gate.length === 2);
  flow.setAnswer(0, MC3);
  assert.deepEqual(flow.getState().answers, [null, null]);
  gate.forEach((open) => open());
  await flow.idle();
  flow.setAnswer(0, MC3);
  assert.deepEqual(flow.getState().answers, [MC3, null]);

  const { flow: other, log } = await finished();
  other.forget();
  other.setAnswer(0, MC3);
  assert.deepEqual(other.getState().answers, [null, null, null]);
  const writes = log.jobs.length;
  await other.saveAnswers();
  assert.equal(log.jobs.length, writes, "로그아웃한 뒤에는 보관 기록에 쓰지 않는다");
});

test("§4: 정답은 보관 기록(지난 변환 결과)에 적히고, 지난 결과를 열면 같은 정답·같은 파일로 되살아난다", async () => {
  const { flow, log, deps } = await finished();
  flow.setAnswers([{ idx: 0, entry: MC3 }, { idx: 2, entry: FORMULA2 }]);
  await flow.saveAnswers();
  const job = log.jobs.at(-1)!;
  assert.deepEqual(job.answers, [MC3, null, FORMULA2]);

  const past = openPastFlow(structuredClone(job), flow.getState().images, deps);
  assert.deepEqual(past.getState().answers, [MC3, null, FORMULA2]);
  assert.equal(past.getState().file.status, "ready");
  assert.equal(endnotes(past.getState().file.bytes), 3, "정답이 있는 마지막 문제(3번)까지 미주가 이어진다");
  assert.equal(
    zipText(past.getState().file.bytes!, "Contents/section0.xml"),
    zipText(flow.ensureFile().bytes!, "Contents/section0.xml"),
    "지난 결과 파일 본문 = 방금 받던 파일 본문",
  );
  await past.idle();

  // 지난 결과 화면에서 정답을 고쳐도 같은 기록에 다시 적힌다
  past.setAnswer(1, SHORT12);
  await past.saveAnswers();
  assert.deepEqual(log.jobs.at(-1)!.answers, [MC3, SHORT12, FORMULA2]);
});

test("§4: 고치는 대로 잠깐(0.4초) 뒤 한 번에 저절로 적는다 — 고치는 동안에는 쓰지 않는다", async () => {
  const { flow, log } = await finished();
  const writes = log.jobs.length;
  flow.setAnswer(0, { kind: "short", text: "1" });
  flow.setAnswer(0, { kind: "short", text: "12" });
  flow.setAnswer(0, { kind: "short", text: "123" });
  assert.equal(log.jobs.length, writes, "바로 적지 않는다");
  await until(flow, () => log.jobs.length > writes, 3000);
  assert.deepEqual(log.jobs.at(-1)!.answers![0], { kind: "short", text: "123" });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(log.jobs.length, writes + 1, "여러 번 고쳐도 한 번만 쓴다");
});

test("§4: 로그인 확인이 안 된 변환(accountId=null)은 정답도 보관소에 남기지 않고, 파일에는 그대로 넣는다", async () => {
  const h = harness();
  const flow = startFlow({ fileName: "중간고사.pdf", accountId: null }, h.deps);
  await flow.idle();
  flow.setAnswer(0, MC3);
  await flow.saveAnswers();
  assert.equal(h.log.jobs.length, 0);
  assert.equal(endnotes(flow.ensureFile().bytes), 1);
});

test("§4: 정답 기능 전의 옛 기록(answers·answersKey 없음)도 그대로 열리고, 깨진 정답 값은 걸러낸다", async () => {
  const { deps } = harness({ count: 2 });
  const old = openPastFlow(
    pastJob({ finished: true, settlement: { status: "completed", okCount: 1, refunded: 1, running: null, remainingCredits: 9, webFreeRemaining: 4, providerOutage: false }, fileBox: { id: "file-7", expiresAt: "2027-01-01T00:00:00Z" } }),
    pastImages,
    deps,
  );
  assert.deepEqual(old.getState().answers, [null, null]);
  assert.equal(old.getState().file.status, "ready");
  assert.equal(old.getState().box.status, "saved");
  assert.equal(old.getState().boxAnswersKey, answersKey([null, null]), "정답 기능 전에 보관한 파일 = 정답 없는 파일");
  await old.idle();

  for (const garbage of ["문자열", 7, { a: 1 }, [{ kind: "x", text: "1" }, "y", null, { kind: "mc", text: 5 }]]) {
    const flow = openPastFlow(pastJob({ answers: garbage as never }), pastImages, deps);
    assert.deepEqual(flow.getState().answers, [null, null], JSON.stringify(garbage));
    assert.equal(flow.getState().file.status, "ready");
    await flow.idle();
  }
});

test("§4 보관 시점: 변환이 끝나도(성공·일부 실패) 파일함에는 아무것도 올라가지 않는다", async () => {
  const ok = await finished();
  await ok.flow.saveAnswers();
  assert.equal(ok.log.boxes.length, 0);
  assert.equal(ok.flow.getState().box.status, "idle");
  assert.equal(ok.log.jobs.at(-1)!.fileBox, null);

  const partial = await finished({ problem: (idx) => (idx === 1 ? reply(200, { status: "failed", idx, reason: "unreadable", retryable: false }) : okProblem(idx)) });
  assert.equal(partial.log.boxes.length, 0);
  assert.equal(partial.flow.getState().box.status, "idle");
});

test("§4 보관 시점: 첫 받기에서 한 번 — 그때까지 넣은 정답이 보관 파일에 들어 있다", async () => {
  const { flow, log } = await finished();
  flow.setAnswers([{ idx: 0, entry: MC3 }, { idx: 1, entry: SHORT12 }]);
  await flow.ensureBox();
  assert.equal(log.boxes.length, 1);
  assert.equal(endnotes(log.boxes[0].bytes), 2);
  assert.equal(flow.getState().box.status, "saved");
  assert.equal(flow.getState().boxAnswersKey, answersKey(flow.getState().answers));
  assert.equal(log.jobs.at(-1)!.fileBox!.answersKey, answersKey(flow.getState().answers));
});

test("§4 보관 시점: 보관한 뒤 정답을 고쳐도 다시 올리지 않는다 — 받는 파일만 새 정답, 보관본은 옛 정답", async () => {
  const { flow, log, deps } = await finished();
  await flow.ensureBox();
  flow.setAnswer(0, MC3);
  await flow.ensureBox();
  await flow.retryBox();
  await flow.ensureBox();
  assert.equal(log.boxes.length, 1);
  assert.equal(endnotes(log.boxes[0].bytes), 0, "보관본은 정답을 넣기 전 모습");
  assert.equal(endnotes(flow.ensureFile().bytes), 1, "내려받는 파일은 새 정답");
  assert.notEqual(flow.getState().boxAnswersKey, answersKey(flow.getState().answers), "보관본이 낡았다는 표시");

  // 새로고침 뒤 지난 결과로 열어도 보관본이 낡았는지 안다
  await flow.saveAnswers();
  const past = openPastFlow(structuredClone(log.jobs.at(-1)!), flow.getState().images, deps);
  assert.equal(past.getState().boxAnswersKey, answersKey([null, null, null]));
  assert.notEqual(answersKey(past.getState().answers), past.getState().boxAnswersKey);
  await past.idle();
  assert.equal(log.boxes.length, 1);
});

test("§4 보관 시점: 받기를 연달아 눌러도(더블클릭) 한 번만 올린다", async () => {
  const { flow, log } = await finished();
  await Promise.all([flow.ensureBox(), flow.ensureBox(), flow.ensureBox()]);
  assert.equal(log.boxes.length, 1);
});

test("§4 보관 시점: 올리기가 실패해도 받기는 되고, 다음 받기에서 그때의 정답으로 다시 시도한다", async () => {
  const { flow, log } = await finished({ box: [{ status: "failed", pendingId: "row-1" }, { status: "saved", id: "file-2", expiresAt: "2027-01-10T00:00:00Z" }] });
  await flow.ensureBox();
  assert.equal(flow.getState().box.status, "failed");
  assert.equal(flow.getState().file.status, "ready");
  flow.setAnswer(0, MC3);
  assert.equal(endnotes(flow.ensureFile().bytes), 1, "보관이 실패했어도 받는 파일은 정답까지");
  await flow.ensureBox();
  assert.equal(flow.getState().box.status, "saved");
  assert.equal(log.boxes.length, 2);
  assert.equal(log.boxes[1].pendingId, "row-1", "올리다 끊긴 줄부터 마저");
  assert.equal(endnotes(log.boxes[1].bytes), 1);
});

test("§4 보관 시점: 보관을 안 하기로 했거나(disabled) 아직 답을 기다리면(ask) 받기가 다시 올리거나 묻지 않는다", async () => {
  const { flow, log } = await finished({ box: [{ status: "needs_choice" }] });
  await flow.ensureBox();
  assert.equal(flow.getState().box.status, "ask");
  await flow.ensureBox();
  await flow.ensureBox();
  assert.equal(log.boxes.length, 1, "ask 에서는 다시 서버를 부르지 않는다");
  await flow.chooseBox(false);
  assert.equal(flow.getState().box.status, "disabled");
  flow.setAnswer(0, MC3);
  await flow.ensureBox();
  assert.equal(log.boxes.length, 1);
  assert.equal(endnotes(flow.ensureFile().bytes), 1, "파일은 정답까지 받을 수 있다");
});

test("§4 보관 시점: 보관 여부를 '보관하기'로 답하면 그때의 정답이 들어간 파일을 올린다", async () => {
  const { flow, log } = await finished({ box: [{ status: "needs_choice" }] });
  await flow.ensureBox();
  flow.setAnswer(1, SHORT12); // 묻는 동안 정답을 넣었다
  await flow.chooseBox(true);
  assert.equal(flow.getState().box.status, "saved");
  assert.equal(log.boxes.length, 2);
  assert.equal(endnotes(log.boxes[1].bytes), 2, "2번 문제까지 미주");
  assert.ok(zipText(log.boxes[1].bytes, "Contents/section0.xml").includes("12"));
});

test("§4 보관 시점: 지난 결과 — 이미 보관한 것은 다시 올리지 않고, 아직인 것은 첫 받기에서 한 번(되살린 정답 포함)", async () => {
  const { deps, log } = harness({ count: 2 });
  const fresh = openPastFlow(pastJob({ answers: [MC3, null] }), pastImages, deps);
  await fresh.idle();
  assert.equal(log.boxes.length, 0);
  await fresh.ensureBox();
  assert.equal(log.boxes.length, 1);
  assert.equal(endnotes(log.boxes[0].bytes), 1);

  const kept = openPastFlow(
    pastJob({ finished: true, settlement: { status: "completed", okCount: 1, refunded: 1, running: null, remainingCredits: 9, webFreeRemaining: 4, providerOutage: false }, fileBox: { id: "file-7", expiresAt: "2027-01-01T00:00:00Z" } }),
    pastImages,
    deps,
  );
  await kept.ensureBox();
  assert.equal(log.boxes.length, 1);
});

test("§4 보관 시점: 로그아웃(forget) 뒤에는 받기가 와도 올리지 않는다", async () => {
  const { flow, log } = await finished();
  flow.forget();
  await flow.ensureBox();
  assert.equal(log.boxes.length, 0);
});

test("§4 보관 시점: 올리는 도중에 정답을 고쳐도 올리던 파일은 그대로이고, 보관본이 낡았다고 표시된다", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const h = harness();
  const slow = h.deps.fileBox.save;
  h.deps.fileBox.save = async (input) => {
    await gate;
    return slow(input);
  };
  const flow = start(h.deps);
  await flow.idle();
  const saving = flow.ensureBox();
  await until(flow, () => flow.getState().box.status === "saving");
  flow.setAnswer(0, MC3);
  release();
  await saving;
  assert.equal(h.log.boxes.length, 1);
  assert.equal(endnotes(h.log.boxes[0].bytes), 0);
  assert.notEqual(flow.getState().boxAnswersKey, answersKey(flow.getState().answers));
});

// ── 서버가 /me 로 알려 준 파일함 설정(fileBox 힌트) — 처음 받기 전에도 '보관 안 함'·'보관할까요?'가 보인다 ──
const startWithHint = (deps: FlowDeps, fileBox: { enabled: boolean; needsChoice: boolean } | null) =>
  startFlow({ fileName: "중간고사.pdf", accountId: "user-a", sessionId: "sess-1", fileBox }, deps);

test("§4 보관 시점(힌트): 보관을 끈 계정은 처음부터 '보관 안 함' — 받기가 올리지 않는다", async () => {
  const h = harness();
  const flow = startWithHint(h.deps, { enabled: false, needsChoice: false });
  await flow.idle();
  assert.equal(flow.getState().box.status, "disabled");
  await flow.ensureBox();
  assert.equal(h.log.boxes.length, 0);
  assert.equal(h.log.jobs.at(-1)!.fileBox, null);
});

test("§4 보관 시점(힌트): 아직 정하지 않은 계정은 결과가 뜨자 '보관할까요?'가 보이고, 받기 전에 답하면 첫 받기에서 올린다", async () => {
  const h = harness();
  const flow = startWithHint(h.deps, { enabled: true, needsChoice: true });
  await flow.idle();
  assert.equal(flow.getState().box.status, "ask");
  assert.equal(h.log.boxes.length, 0, "묻는 것만으로 서버에 올리지 않는다");
  flow.setAnswer(0, MC3);
  await flow.chooseBox(true);
  assert.deepEqual(h.log.choices, [true]);
  assert.equal(flow.getState().box.status, "idle", "선택만 기록 — 아직 올리지 않는다(정답을 넣을 시간)");
  assert.equal(h.log.boxes.length, 0);
  await flow.ensureBox();
  assert.equal(h.log.boxes.length, 1);
  assert.equal(endnotes(h.log.boxes[0].bytes), 1, "그때까지 넣은 정답이 들어 있다");
  assert.equal(flow.getState().box.status, "saved");
});

test("§4 보관 시점(힌트): 묻는 중에 받기를 먼저 눌렀다면 '보관하기'를 고르는 즉시 올린다", async () => {
  const h = harness();
  const flow = startWithHint(h.deps, { enabled: true, needsChoice: true });
  await flow.idle();
  await flow.ensureBox(); // 받기 — 파일은 받지만 보관은 답을 기다린다
  assert.equal(h.log.boxes.length, 0);
  assert.equal(flow.getState().box.status, "ask");
  await flow.chooseBox(true);
  assert.equal(h.log.boxes.length, 1);
  assert.equal(flow.getState().box.status, "saved");
});

test("§4 보관 시점(힌트): '보관 안 함'을 고르면 어느 쪽이든 올리지 않는다 · 힌트가 없으면(모름) 첫 받기에서 서버가 알려 준다", async () => {
  const no = harness();
  const a = startWithHint(no.deps, { enabled: true, needsChoice: true });
  await a.idle();
  await a.chooseBox(false);
  assert.equal(a.getState().box.status, "disabled");
  await a.ensureBox();
  assert.equal(no.log.boxes.length, 0);

  const unknown = harness({ box: [{ status: "needs_choice" }] });
  const b = startWithHint(unknown.deps, null);
  await b.idle();
  assert.equal(b.getState().box.status, "idle");
  await b.ensureBox();
  assert.equal(b.getState().box.status, "ask");
});

test("§4 보관 시점(힌트): 받을 파일이 없으면(전부 실패) 힌트를 쓰지 않는다 · 지난 결과도 같은 규칙, 이미 보관한 기록은 힌트보다 앞선다", async () => {
  const failed = harness({ problem: (idx) => reply(200, { status: "failed", idx, reason: "unreadable", retryable: false }) });
  const none = startWithHint(failed.deps, { enabled: true, needsChoice: true });
  await none.idle();
  assert.equal(none.getState().file.status, "none");
  assert.equal(none.getState().box.status, "idle");

  const { deps } = harness({ count: 2 });
  const past = openPastFlow(pastJob(), pastImages, deps, { enabled: false, needsChoice: false });
  assert.equal(past.getState().box.status, "disabled");
  const kept = openPastFlow(
    pastJob({ finished: true, settlement: { status: "completed", okCount: 1, refunded: 1, running: null, remainingCredits: 9, webFreeRemaining: 4, providerOutage: false }, fileBox: { id: "file-7", expiresAt: "2027-01-01T00:00:00Z" } }),
    pastImages,
    deps,
    { enabled: false, needsChoice: true },
  );
  assert.equal(kept.getState().box.status, "saved");
  await Promise.all([past.idle(), kept.idle()]);
});

// ───────────────────────── 12-26 출시 전 검수 지적(묶음 A) — 파일함 보관 흐름 ─────────────────────────
const gateOf = () => {
  let open: () => void = () => {};
  const wait = new Promise<void>((resolve) => (open = resolve));
  return { wait, open };
};
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

type NetReply = { status: number; body?: unknown } | Error;
/** 실제 saveToFileBox 가 부르는 fetch 를 순서대로 답하는 가짜 네트워크 — fileBox.save 를 통째로 바꾸지 않고 실물 코드를 태운다 */
function fakeBoxNet(replies: NetReply[]) {
  const calls: Array<{ method: string; url: string }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ method: init?.method ?? "GET", url: String(input) });
    const next = replies.shift();
    if (!next) throw new Error(`예상하지 못한 요청: ${init?.method ?? "GET"} ${String(input)}`);
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body ?? {}), { status: next.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return {
    calls,
    created: () => calls.filter((c) => c.method === "POST" && c.url === "/api/files").length,
    restore: () => void (globalThis.fetch = original),
  };
}
const rowCreated = (id: string): NetReply => ({
  status: 200,
  body: { id, upload_url: "https://storage.example/upload", expires_at: "2027-01-10T14:59:59Z", enabled: true },
});
const completed: NetReply = { status: 200, body: { success: true, expires_at: "2027-01-10T14:59:59Z" } };

/** fileBox.save 를 실물 saveToFileBox 로 — 기록은 그대로 남긴다 */
function useRealBoxSave(h: ReturnType<typeof harness>) {
  h.deps.fileBox.save = (input) => {
    h.log.boxes.push(input);
    return saveToFileBox(input);
  };
}

test("A1a: 보관하는 동안 [카카오톡]·[받기]를 또 눌러도 그 보관을 기다린다 — 곧바로 '보관 못 함'으로 떨어지지 않는다", async () => {
  const g = gateOf();
  const h = harness();
  const fast = h.deps.fileBox.save;
  h.deps.fileBox.save = async (input) => {
    await g.wait;
    return fast(input);
  };
  const flow = start(h.deps);
  await flow.idle();
  void flow.ensureBox(); // [한글 파일 받기]
  await until(flow, () => flow.getState().box.status === "saving");

  let returned = 0;
  const second = flow.ensureBox().then(() => returned++); // [카카오톡으로 보내기]
  const third = flow.ensureBox().then(() => returned++); // 앱 안 브라우저에서 [받기]를 또 눌렀다
  await tick();
  await tick();
  assert.equal(returned, 0, "보관이 끝나기 전에는 돌아오지 않는다");
  g.open();
  await Promise.all([second, third]);
  assert.equal(flow.getState().box.status, "saved");
  assert.equal(h.log.boxes.length, 1, "두 번 올리지 않는다");
});

test("A1b: '보관하기' 답을 보내는 도중에 받기를 눌러도, 답이 끝나면 올린다(눌렀던 일을 잊지 않는다)", async () => {
  const g = gateOf();
  const h = harness({ chooseGate: g.wait });
  const flow = startWithHint(h.deps, { enabled: true, needsChoice: true });
  await flow.idle();
  assert.equal(flow.getState().box.status, "ask");
  const choosing = flow.chooseBox(true);
  await until(flow, () => flow.getState().box.status !== "ask");
  const press = flow.ensureBox(); // 답이 가는 중에 [한글 파일 받기]
  await tick();
  assert.equal(h.log.boxes.length, 0, "답이 끝나기 전에는 올리지 않는다");
  g.open();
  await Promise.all([choosing, press]);
  assert.equal(h.log.boxes.length, 1, "답이 끝나면 한 번 올린다");
  assert.equal(flow.getState().box.status, "saved");
});

test("A1c: '보관 안 함' 답을 보내는 동안은 '올리는 중(saving)'이 아니다 — 카카오톡 버튼이 잠깐 켜지지 않게 따로 표시한다", async () => {
  const g = gateOf();
  const h = harness({ chooseGate: g.wait });
  const flow = startWithHint(h.deps, { enabled: true, needsChoice: true });
  await flow.idle();
  const seen = new Set<string>();
  flow.subscribe(() => seen.add(flow.getState().box.status));
  const choosing = flow.chooseBox(false);
  await until(flow, () => flow.getState().box.status !== "ask");
  assert.equal(flow.getState().box.status, "choosing");
  g.open();
  await choosing;
  assert.equal(flow.getState().box.status, "disabled");
  assert.equal(seen.has("saving"), false, "'보관 안 함'을 고르는 동안 saving 으로 보인 적이 없다");
  assert.equal(h.log.boxes.length, 0);
});

test("A1c: 답이 실패하면 다시 '묻는 중(ask)'으로 돌아온다 · 받기를 눌렀어도 답이 실패하면 올리지 않는다", async () => {
  const h = harness({ choose: false });
  const flow = startWithHint(h.deps, { enabled: true, needsChoice: true });
  await flow.idle();
  const choosing = flow.chooseBox(true);
  void flow.ensureBox();
  await choosing;
  assert.equal(flow.getState().box.status, "ask");
  assert.equal(h.log.boxes.length, 0);
});

test("A2: 마감이 끊긴 줄을 나중에 마저 끝내면 그 보관본은 '그 줄을 올린 때의 정답' — 지금 정답과 달라 낡았다고 표시된다(새로고침 뒤에도)", async () => {
  const net = fakeBoxNet([rowCreated("ROW"), { status: 200 }, { status: 500 }, completed]);
  try {
    const h = harness();
    useRealBoxSave(h);
    const flow = start(h.deps);
    await flow.idle();
    await flow.ensureBox(); // 정답 없이 첫 누름 — 올리기는 됐는데 마감이 500
    assert.equal(flow.getState().box.status, "failed");
    assert.equal([...h.stored.values()][0].boxPending, "ROW");

    flow.setAnswer(0, MC3);
    await flow.retryBox(); // 정답을 넣고 다시 — 새 파일을 올리지 않고 ROW 만 마감한다
    const s = flow.getState();
    assert.equal(s.box.status, "saved");
    assert.equal(s.box.id, "ROW");
    assert.equal(net.created(), 1, "새 줄을 만들지 않았다(= 정답 든 새 파일은 올라가지 않았다)");
    const none = answersKey([null, null, null]);
    assert.equal(s.boxAnswersKey, none, "ROW 에 올라가 있는 건 정답이 없던 때의 파일");
    assert.equal(boxIsStale({ box: s.box, boxAnswersKey: s.boxAnswersKey, answers: s.answers }), true, "보관본이 낡았다");
    assert.equal(h.log.jobs.at(-1)!.fileBox!.answersKey, none);

    // 새로고침 뒤 지난 결과로 열어도 같다
    await flow.saveAnswers();
    const past = openPastFlow(structuredClone(h.log.jobs.at(-1)!), s.images, h.deps);
    assert.equal(past.getState().boxAnswersKey, none);
    assert.equal(boxIsStale({ box: past.getState().box, boxAnswersKey: past.getState().boxAnswersKey, answers: past.getState().answers }), true);
    await past.idle();
  } finally {
    net.restore();
  }
});

test("A2: 새로고침한 지난 결과에서 이어 마감해도 열쇠는 그 줄을 올린 때의 정답이다(기록에 줄의 열쇠가 남는다)", async () => {
  const net = fakeBoxNet([rowCreated("ROW"), { status: 200 }, { status: 500 }, completed]);
  try {
    const h = harness();
    useRealBoxSave(h);
    const first = start(h.deps);
    await first.idle();
    await first.ensureBox();
    const none = answersKey([null, null, null]);
    const record = structuredClone([...h.stored.values()][0]);
    assert.equal(record.boxPending, "ROW");
    assert.equal(record.boxPendingKey, none, "줄을 올린 때의 정답 열쇠가 기록에 있다");

    const past = openPastFlow({ ...record, answers: [MC3, null, null] }, first.getState().images, h.deps);
    await past.idle();
    await past.ensureBox();
    assert.equal(past.getState().box.id, "ROW");
    assert.equal(past.getState().boxAnswersKey, none);
    assert.equal(net.created(), 1);
  } finally {
    net.restore();
  }
});

test("A2: 이어 마감할 줄이 죽어 있으면(409) 새 줄에 지금 정답으로 올리므로 열쇠는 지금 정답 — 낡지 않았다", async () => {
  const net = fakeBoxNet([rowCreated("ROW"), { status: 200 }, { status: 500 }, { status: 409 }, rowCreated("NEW"), { status: 200 }, completed]);
  try {
    const h = harness();
    useRealBoxSave(h);
    const flow = start(h.deps);
    await flow.idle();
    await flow.ensureBox();
    flow.setAnswer(0, MC3);
    await flow.retryBox();
    const s = flow.getState();
    assert.equal(s.box.id, "NEW");
    assert.equal(net.created(), 2);
    assert.equal(s.boxAnswersKey, answersKey(s.answers));
    assert.equal(boxIsStale({ box: s.box, boxAnswersKey: s.boxAnswersKey, answers: s.answers }), false);
    assert.equal([...h.stored.values()][0].boxPending, null);
  } finally {
    net.restore();
  }
});

test("A3a: 미리보기를 만드는 도중 로그아웃(forget)하면 파일함에 올리지 않고 보관소에도 쓰지 않는다", async () => {
  const g = gateOf();
  const h = harness({ thumbGate: g.wait });
  const flow = start(h.deps);
  await flow.idle();
  const updates = h.log.updates;
  const press = flow.ensureBox();
  await tick();
  await tick();
  flow.forget();
  g.open();
  await press;
  assert.equal(h.log.boxes.length, 0, "save 호출 0회");
  assert.equal(h.log.updates, updates, "forget 뒤에는 기록을 쓰지 않는다");
});

test("A3a: 보관 기록을 읽는 도중 로그아웃(forget)해도 올리지 않는다", async () => {
  const g = gateOf();
  const h = harness();
  const read = h.deps.store.read;
  h.deps.store.read = async (id) => {
    await g.wait;
    return read(id);
  };
  const flow = start(h.deps);
  await flow.idle();
  const press = flow.ensureBox();
  await tick();
  flow.forget();
  g.open();
  await press;
  assert.equal(h.log.boxes.length, 0);
});

test("A3a: 올리는 도중에 로그아웃(forget)하면 돌아온 결과를 상태·보관소에 쓰지 않는다 · 화면만 닫힌(dispose) 경우는 올라간 줄을 기록에 남긴다(두 번 올리지 않게)", async () => {
  const run = async (close: "forget" | "dispose") => {
    const g = gateOf();
    const h = harness();
    const fast = h.deps.fileBox.save;
    let entered = false;
    h.deps.fileBox.save = async (input) => {
      entered = true;
      await g.wait;
      return fast(input);
    };
    const flow = start(h.deps);
    await flow.idle();
    const updates = h.log.updates;
    const press = flow.ensureBox();
    await until(flow, () => entered);
    flow[close]();
    g.open();
    await press;
    return { h, updates, status: flow.getState().box.status };
  };
  const forgotten = await run("forget");
  assert.equal(forgotten.h.log.updates, forgotten.updates, "forget: 보관소에 쓰지 않는다");
  assert.equal(forgotten.status, "saving", "forget: 상태도 건드리지 않는다");
  const disposed = await run("dispose");
  assert.equal([...disposed.h.stored.values()][0].fileBox?.id, "file-1", "dispose: 이미 올라간 줄은 기록에 남아 다음에 다시 올리지 않는다");
});

test("A3b: 서버가 '남의 변환 번호'라고 거절하면 끝난 실패 — 다시 시도·재보관 없이 파일 받기는 된다", async () => {
  const { flow, log } = await finished({ box: [{ status: "rejected" }] });
  await flow.ensureBox();
  assert.equal(flow.getState().box.status, "rejected");
  await flow.ensureBox();
  await flow.retryBox();
  assert.equal(log.boxes.length, 1, "같은 거절을 되풀이해 서버를 부르지 않는다");
  assert.equal(flow.getState().file.status, "ready");
  assert.equal(log.jobs.at(-1)!.boxPending, null);
});

test("A4: 보관 줄을 건드리지 않은 쓰기는 다른 탭이 남긴 boxPending 을 지우지 않는다 · 보관 쓰기가 명시적으로 비우면(N13) 지운다", () => {
  const prev = pastJob({ boxPending: "ROW", boxPendingKey: "k-none" });
  const untouched = mergeJob(prev, pastJob()); // boxPending 이 아예 없는 기록(정답 저장·지난 결과 열기)
  assert.equal(untouched.boxPending, "ROW");
  assert.equal(untouched.boxPendingKey, "k-none");
  const cleared = mergeJob(prev, pastJob({ boxPending: null, boxPendingKey: null })); // N13 — 서버가 죽은 줄이라 해서 버렸다
  assert.equal(cleared.boxPending, null);
  const replaced = mergeJob(prev, pastJob({ boxPending: "ROW-2", boxPendingKey: "k2" }));
  assert.equal(replaced.boxPending, "ROW-2");
  // 다른 탭이 이미 보관했으면 그 기록이 앞선다(줄은 비운다)
  const kept = mergeJob(pastJob({ fileBox: { id: "F", expiresAt: "x" }, boxPending: null }), pastJob({ boxPending: "ROW" }));
  assert.equal(kept.fileBox?.id, "F");
  assert.equal(kept.boxPending, null);
});

test("A4: 두 탭 — 한 탭이 올리다 끊긴 줄을, 다른 탭의 정답 저장(pagehide)·지난 결과 열기가 지우지 않는다(두 번 올리지 않는다)", async () => {
  const net = fakeBoxNet([rowCreated("ROW"), { status: 200 }, { status: 500 }, completed]);
  try {
    const h = harness();
    useRealBoxSave(h);
    const a = start(h.deps);
    await a.idle();
    // 탭 B 는 A 가 끊기기 전에 같은 결과를 열었다 — 줄(ROW)을 모른다
    const b = openPastFlow(structuredClone([...h.stored.values()][0]), a.getState().images, h.deps);
    await b.idle();

    await a.ensureBox();
    assert.equal([...h.stored.values()][0].boxPending, "ROW");

    b.setAnswer(0, MC3);
    await b.saveAnswers(); // B 가 정답을 저장한다 — 보관 줄에는 손대지 않는다
    assert.equal([...h.stored.values()][0].boxPending, "ROW", "다른 탭의 정답 저장이 줄 번호를 지우지 않는다");

    await b.ensureBox(); // B 의 첫 [받기] — 모르던 줄을 보관소에서 읽어 마저 끝낸다
    assert.equal(b.getState().box.id, "ROW");
    assert.equal(net.created(), 1, "새 줄을 만들지 않았다");
  } finally {
    net.restore();
  }
});

// ───────────────────── 휴대폰: 파일함 미리 보관 · 같은 줄 갈아 끼우기 · 한 번에 보내기(12-28 단위 B) ─────────────────────

const LINK = `https://mathocr.ai.kr/s/${"t".repeat(32)}`;
const OTHER_LINK = `https://mathocr.ai.kr/s/${"u".repeat(32)}`;
const EXPIRES = "2027-01-10T00:00:00Z";
const okLink = (patch: Partial<{ url: string; active: boolean }> = {}): ShareReply => ({ kind: "ok", url: LINK, expiresAt: EXPIRES, active: true, ...patch });
const HINT = { enabled: true, needsChoice: false };
/** 시험에서 줄인 '조용해지는 시간' */
const QUIET = 40;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** 예약된 갈아 끼우기가 있었다면 돌았을 만큼 */
const quietPassed = () => wait(QUIET * 3);

interface PhoneOptions {
  /** 갈아 끼우기 답(차례대로, 비면 성공) */
  replies?: ReplaceOutcome[];
  /** 켜기 답(차례대로, 비면 성공) */
  enable?: ShareReply[];
  /** 미리 받기 답 */
  prepare?: ShareReply;
  replaceGate?: () => Promise<void>;
  enableGate?: () => Promise<void>;
}

function phoneFake(options: PhoneOptions = {}) {
  const calls = {
    replaces: [] as Array<{ id: string; bytes: Uint8Array }>,
    prepares: [] as string[],
    enables: [] as string[],
    visible: new Set<() => void>(),
  };
  const replies = [...(options.replies ?? [])];
  const enable = [...(options.enable ?? [])];
  const phone: NonNullable<FlowDeps["phone"]> = {
    quietMs: QUIET,
    replace: async (id, bytes) => {
      calls.replaces.push({ id, bytes: bytes.slice() });
      await options.replaceGate?.();
      return replies.shift() ?? "replaced";
    },
    link: (id, mode) => {
      if (mode === "prepare") {
        calls.prepares.push(id);
        return Promise.resolve(options.prepare ?? okLink({ active: false }));
      }
      calls.enables.push(id);
      const reply = enable.shift() ?? okLink();
      return (async () => {
        await options.enableGate?.();
        return reply;
      })();
    },
    whenVisible: (fn) => {
      calls.visible.add(fn);
      return () => void calls.visible.delete(fn);
    },
  };
  return { phone, calls };
}

function phoneHarness(options: Options & PhoneOptions = {}) {
  const h = harness(options);
  const fake = phoneFake(options);
  h.deps.phone = fake.phone;
  return { ...h, ...fake };
}

const startOn = (deps: FlowDeps, fileBox: FileBoxHint = HINT) => startFlow({ fileName: "중간고사.pdf", accountId: "user-a", sessionId: "sess-1", fileBox }, deps);

/** 휴대폰에서 변환을 마치고 미리 보관·주소 받기까지 끝난 흐름 */
async function onPhone(options: Options & PhoneOptions = {}) {
  const h = phoneHarness(options);
  const flow = startOn(h.deps);
  await flow.idle();
  await wait(0);
  return { ...h, flow };
}

const gate = () => {
  let open!: () => void;
  const closed = new Promise<void>((resolve) => (open = resolve));
  return { open, closed };
};
/** 첫 번째만 문 앞에서 기다린다 */
const firstWaits = (closed: Promise<void>) => {
  let first = true;
  return () => {
    if (!first) return Promise.resolve();
    first = false;
    return closed;
  };
};
/** 지금 정답이 든 파일 */
const latest = (flow: Flow) => flow.ensureFile().bytes!;
const press = (flow: Flow) => flow.linkInClick(() => () => true);

test("PC: 결과를 열고 정답을 고쳐도 파일함·받기 링크 요청 0건", async () => {
  const h = harness();
  const flow = startOn(h.deps);
  await flow.idle();
  flow.setAnswer(0, MC3);
  await quietPassed();
  assert.equal(flow.getState().phone, false);
  assert.equal(flow.getState().box.status, "idle");
  assert.equal(h.log.boxes.length, 0);
  assert.equal(press(flow), null);
});

test("휴대폰: 파일이 준비되면 미리 보관하고 주소만 받아 둔다 — 링크는 켜지 않는다", async () => {
  const { flow, log, calls } = await onPhone();
  const s = flow.getState();
  assert.equal(s.phone, true);
  assert.equal(s.box.status, "saved");
  assert.equal(log.boxes.length, 1);
  assert.deepEqual(log.boxes[0].bytes, s.file.bytes);
  assert.deepEqual(calls.prepares, ["file-1"]);
  assert.deepEqual(calls.enables, [], "누르기 전에는 켜지 않는다");
  assert.deepEqual(s.share, { boxId: "file-1", url: LINK, expiresAt: EXPIRES, active: false });
  assert.equal(s.boxSync, "idle");
  assert.deepEqual(calls.replaces, []);
});

for (const [name, hint] of [
  ["보관을 꺼 둔 회원", { enabled: false, needsChoice: false }],
  ["아직 안 고른 회원", { enabled: true, needsChoice: true }],
  ["설정을 모를 때", null],
] as const) {
  test(`휴대폰: ${name} — 누르기 전에는 파일함 요청 0건`, async () => {
    const h = phoneHarness();
    const flow = startOn(h.deps, hint);
    await flow.idle();
    flow.setAnswer(0, MC3);
    await quietPassed();
    assert.deepEqual([h.log.boxes.length, h.calls.prepares.length, h.calls.replaces.length, h.calls.enables.length], [0, 0, 0, 0]);
  });
}

test("휴대폰: '보관하기'를 고르면 그때 미리 보관한다", async () => {
  const h = phoneHarness();
  const flow = startOn(h.deps, { enabled: true, needsChoice: true });
  await flow.idle();
  assert.equal(flow.getState().box.status, "ask");
  await flow.chooseBox(true);
  await until(flow, () => flow.getState().share !== null);
  assert.deepEqual(h.log.choices, [true]);
  assert.equal(h.log.boxes.length, 1);
});

test("휴대폰: 정산을 확인하지 못했으면 미리 보관하지 않는다", async () => {
  const h = phoneHarness();
  h.deps.api.finish = async () => reply(500, {});
  const flow = startOn(h.deps);
  await flow.idle();
  await quietPassed();
  assert.equal(flow.getState().settlement, null);
  assert.equal(h.log.boxes.length, 0);
});

test("휴대폰: 정답을 고치고 조용해지면 같은 줄의 파일만 갈아 끼운다 — 보관 상태·줄 번호는 그대로", async () => {
  const { flow, log, calls, stored } = await onPhone();
  flow.setAnswer(0, MC3);
  flow.setAnswer(1, SHORT12);
  assert.equal(calls.replaces.length, 0, "입력 중에는 보내지 않는다");
  await until(flow, () => calls.replaces.length === 1 && flow.getState().boxSync === "idle");
  await quietPassed();
  const s = flow.getState();
  assert.equal(calls.replaces.length, 1, "마지막 입력 뒤 한 번");
  assert.deepEqual(calls.replaces[0], { id: "file-1", bytes: latest(flow) });
  assert.equal(endnotes(calls.replaces[0].bytes), 2);
  assert.deepEqual([s.box.status, s.box.id, log.boxes.length], ["saved", "file-1", 1]);
  assert.equal(s.boxAnswersKey, answersKey(s.answers));
  await flow.saveAnswers();
  assert.equal([...stored.values()][0].fileBox?.answersKey, answersKey(s.answers), "다시 열었을 때도 최신으로 안다");
});

test("휴대폰: 조용해지기 전에 누르면 — 예약을 거두고 그 자리에서 누른 순간의 정답으로 갈아 끼운다", async () => {
  const { flow, calls } = await onPhone();
  flow.setAnswer(0, MC3);
  assert.equal(press(flow), null, "갈아 끼우기가 예약돼 있으면 한 번에 보내지 않는다");
  await flow.ensureBox();
  assert.equal(calls.replaces.length, 1);
  assert.equal(endnotes(calls.replaces[0].bytes), 1);
  await quietPassed();
  assert.equal(calls.replaces.length, 1);
});

test("휴대폰: 미리 보관 중에 고치고 누르면 — 끝나기를 기다려 갈아 끼운다. 줄은 하나", async () => {
  const h = phoneHarness();
  const saving = gate();
  const save = h.deps.fileBox.save;
  h.deps.fileBox.save = async (input) => {
    const result = await save(input);
    await saving.closed;
    return result;
  };
  const flow = startOn(h.deps);
  await until(flow, () => h.log.boxes.length === 1);
  flow.setAnswer(0, MC3);
  assert.equal(press(flow), null);
  const pressed = flow.ensureBox();
  await wait(0);
  assert.equal(h.calls.replaces.length, 0);
  saving.open();
  await pressed;
  assert.deepEqual([h.log.boxes.length, h.calls.replaces.length], [1, 1]);
  assert.equal(endnotes(h.log.boxes[0].bytes), 0);
  assert.equal(endnotes(h.calls.replaces[0].bytes), 1);
  assert.equal(flow.getState().boxAnswersKey, answersKey(flow.getState().answers));
});

test("휴대폰: 갈아 끼우는 중에 또 고치고 누르면 — 끝난 뒤 최신 정답으로 한 번 더", async () => {
  const replacing = gate();
  const { flow, calls } = await onPhone({ replaceGate: firstWaits(replacing.closed) });
  flow.setAnswer(0, MC3);
  await until(flow, () => calls.replaces.length === 1);
  assert.equal(flow.getState().boxSync, "syncing");
  assert.equal(flow.getState().box.status, "saved", "줄 번호를 잃지 않게 보관 상태는 그대로");
  assert.equal(press(flow), null);
  flow.setAnswer(1, SHORT12);
  const pressed = flow.ensureBox();
  replacing.open();
  await pressed;
  assert.equal(calls.replaces.length, 2);
  assert.equal(endnotes(calls.replaces[1].bytes), 2);
  assert.equal(flow.getState().boxAnswersKey, answersKey(flow.getState().answers));
  await quietPassed();
  assert.equal(calls.replaces.length, 2);
});

test("휴대폰: 누르지 않아도, 갈아 끼우는 중에 바뀐 정답은 다시 예약해 갈아 끼운다", async () => {
  const replacing = gate();
  const { flow, calls } = await onPhone({ replaceGate: firstWaits(replacing.closed) });
  flow.setAnswer(0, MC3);
  await until(flow, () => calls.replaces.length === 1);
  flow.setAnswer(1, SHORT12);
  await quietPassed();
  assert.equal(calls.replaces.length, 1, "한 번에 하나만");
  replacing.open();
  await until(flow, () => calls.replaces.length === 2 && flow.getState().boxSync === "idle");
  assert.equal(endnotes(calls.replaces[1].bytes), 2);
});

test("휴대폰: 서버가 '이미 공유한 줄'이라 하면 shared — 더는 갈아 끼우지 않는다", async () => {
  const { flow, calls } = await onPhone({ replies: ["shared"] });
  flow.setAnswer(0, MC3);
  await until(flow, () => flow.getState().boxSync === "shared");
  flow.setAnswer(1, SHORT12);
  await quietPassed();
  await flow.ensureBox();
  assert.equal(calls.replaces.length, 1);
  assert.deepEqual([flow.getState().box.status, flow.getState().box.id], ["saved", "file-1"]);
});

test("휴대폰: busy 는 잠깐 뒤 한 번 더, 그래도 안 되면 failed — 다음 누름에서 다시", async () => {
  const { flow, calls } = await onPhone({ replies: ["busy", "busy", "replaced"] });
  flow.setAnswer(0, MC3);
  await until(flow, () => flow.getState().boxSync === "failed");
  await quietPassed();
  assert.equal(calls.replaces.length, 2);
  await flow.ensureBox();
  assert.equal(calls.replaces.length, 3);
  assert.equal(flow.getState().boxSync, "idle");
});

test("휴대폰: 갈아 끼우기에 실패해도 줄 번호를 잃지 않는다. 정답을 되돌리면 낡지 않아 failed 를 거둔다", async () => {
  const { flow, calls } = await onPhone({ replies: ["failed"] });
  flow.setAnswer(0, MC3);
  await until(flow, () => flow.getState().boxSync === "failed");
  assert.deepEqual([flow.getState().box.status, flow.getState().box.id], ["saved", "file-1"]);
  flow.setAnswer(0, null);
  assert.equal(flow.getState().boxSync, "idle");
  await quietPassed();
  assert.equal(calls.replaces.length, 1);
});

test("휴대폰: 4MB 를 넘는 파일은 미리 보관하지 않고(지금처럼 누를 때 한 번), 갈아 끼우지도 않는다", async () => {
  const big = new Uint8Array(PNG.length + 5 * 1024 * 1024);
  randomFillSync(big);
  big.set(PNG);
  const h = phoneHarness({ count: 2, problem: (idx) => (idx === 1 ? reply(200, { status: "failed", idx, reason: "unreadable", retryable: false }) : okProblem(idx)) });
  const prepare = h.deps.prepare;
  h.deps.prepare = async (onProgress, signal) => (await prepare(onProgress, signal)).map((p, i) => (i === 1 ? { ...p, image: big } : p));
  const flow = startOn(h.deps);
  await flow.idle();
  assert.ok(flow.getState().file.bytes!.length > 4 * 1024 * 1024, "시험용 파일이 4MB 를 넘어야 한다");
  await quietPassed();
  assert.equal(h.log.boxes.length, 0);
  await flow.ensureBox();
  assert.equal(h.log.boxes.length, 1);
  flow.setAnswer(0, MC3);
  const pressKey = answersKey(flow.getState().answers);
  await flow.ensureBox();
  assert.equal(h.calls.replaces.length, 0);
  assert.equal(flow.getState().boxSync, "failed");
  assert.equal(blockedByStaleBox(flow.getState(), pressKey), false, "바꿀 수 없는 크기는 지금처럼 보관본을 보내고 안내한다");
});

test("한 번에 보내기: 같은 클릭 안에서 링크 켜기 1번 → 보내기 1번(사이에 await 없음), 200 이면 shared", async () => {
  const { flow, calls } = await onPhone();
  const order: string[] = [];
  const result = flow.linkInClick((link) => () => {
    order.push(`send:${link.url}`, `enables:${calls.enables.length}`);
    return true;
  });
  order.push("returned");
  assert.deepEqual(order, [`send:${LINK}`, "enables:1", "returned"]);
  assert.deepEqual(result, { value: true, url: LINK });
  assert.equal(flow.getState().boxSync, "shared", "누른 순간부터 그 파일은 잠긴다");
  await until(flow, () => flow.getState().share?.active === true);
  assert.equal(flow.getState().linkNotice, null);
  assert.deepEqual(press(flow), { value: true, url: LINK });
  assert.equal(calls.enables.length, 1, "켜진 링크는 다시 켜지 않는다");
});

test("한 번에 보내기: 보낼 준비(SDK)가 안 됐으면 링크를 켜지 않는다", async () => {
  const { flow, calls } = await onPhone();
  assert.equal(flow.linkInClick(() => null), null);
  assert.deepEqual(calls.enables, []);
});

test("한 번에 보내기: 주소를 못 받았으면 지금 흐름으로, 누를 때 다시 받는다", async () => {
  const { flow, calls } = await onPhone({ prepare: { kind: "retry" } });
  assert.equal(flow.getState().share, null);
  assert.equal(press(flow), null);
  await flow.ensureBox();
  await wait(0);
  assert.equal(calls.prepares.length, 2);
});

test("미리 받은 답이 이미 켜진 링크면 shared — 정답을 고쳐도 갈아 끼우지 않고, 켜기 없이 바로 보낸다", async () => {
  const { flow, calls } = await onPhone({ prepare: okLink({ active: true }) });
  assert.equal(flow.getState().boxSync, "shared");
  flow.setAnswer(0, MC3);
  await quietPassed();
  assert.equal(calls.replaces.length, 0);
  assert.deepEqual(press(flow), { value: true, url: LINK });
  assert.equal(calls.enables.length, 0);
});

test("켜기 답: 주소가 다르면 새 주소로 바꾸고 '아직 열리지 않아요'", async () => {
  const { flow } = await onPhone({ enable: [okLink({ url: OTHER_LINK })] });
  press(flow);
  await until(flow, () => flow.getState().linkNotice === "not_open");
  assert.equal(flow.getState().share?.url, OTHER_LINK);
  assert.equal(flow.getState().boxSync, "shared");
});

for (const [kind, label] of [
  ["auth", "401"],
  ["gone", "404·410"],
] as const) {
  test(`켜기 답: ${label} — 다시 하지 않고 받아 둔 주소를 거둔다`, async () => {
    const { flow, calls } = await onPhone({ enable: [{ kind }] });
    press(flow);
    await until(flow, () => flow.getState().linkNotice === kind);
    await quietPassed();
    assert.equal(flow.getState().share, null);
    assert.equal(flow.getState().boxSync, "shared", "이미 내보낸 주소라 파일은 더 바꾸지 않는다");
    assert.equal(calls.enables.length, 1);
  });
}

test("켜기 답: 네트워크·5xx·429 는 3번까지 다시, 안 되면 안내. 화면으로 돌아오면 한 번 더", async () => {
  const retry: ShareReply = { kind: "retry" };
  const { flow, calls } = await onPhone({ enable: [retry, retry, retry, retry] });
  press(flow);
  await until(flow, () => flow.getState().linkNotice === "not_open");
  assert.equal(calls.enables.length, 4);
  assert.equal(flow.getState().share?.active, false);
  assert.equal(flow.getState().boxSync, "shared", "켜기에 실패했어도 내보낸 주소라 파일은 잠긴다");
  assert.equal(calls.visible.size, 1);
  [...calls.visible].forEach((fn) => fn());
  await until(flow, () => flow.getState().share?.active === true);
  assert.equal(flow.getState().linkNotice, null);
  assert.equal(calls.enables.length, 5);
  assert.equal(calls.visible.size, 0, "확인됐으면 더 지켜보지 않는다");
});

test("켜기 답: 다시 해서 되면 안내 없이 shared", async () => {
  const { flow, calls } = await onPhone({ enable: [{ kind: "retry" }, okLink()] });
  press(flow);
  await until(flow, () => flow.getState().share?.active === true);
  assert.equal(calls.enables.length, 2);
  assert.equal(flow.getState().linkNotice, null);
});

test("켜는 중에는 갈아 끼우지 않는다 — 켜진 뒤에는 shared 라 파일이 바뀌지 않는다", async () => {
  const enabling = gate();
  const { flow, calls } = await onPhone({ enableGate: () => enabling.closed });
  press(flow);
  flow.setAnswer(0, MC3);
  await quietPassed();
  assert.equal(calls.replaces.length, 0);
  enabling.open();
  await until(flow, () => flow.getState().share?.active === true);
  await quietPassed();
  assert.equal(calls.replaces.length, 0);
});

test("느린 길의 켜기(enableLink): 성공이면 shared, 401 이면 auth", async () => {
  const ok = await onPhone();
  assert.deepEqual(await ok.flow.enableLink(), okLink());
  assert.equal(ok.flow.getState().boxSync, "shared");
  assert.equal(ok.flow.getState().share?.active, true);

  const out = await onPhone({ enable: [{ kind: "auth" }] });
  assert.deepEqual(await out.flow.enableLink(), { kind: "auth" });
  assert.equal(out.flow.getState().linkNotice, "auth");
  assert.equal(out.flow.getState().share, null);
});

test("누른 순간의 정답을 파일함에 못 넣었으면 보내지 않는다(blockedByStaleBox) — 누른 뒤에 고친 것은 막지 않는다", async () => {
  const failing = await onPhone({ replies: ["failed"] });
  failing.flow.setAnswer(0, MC3);
  const pressKey = answersKey(failing.flow.getState().answers);
  await failing.flow.ensureBox();
  assert.equal(blockedByStaleBox(failing.flow.getState(), pressKey), true);

  const fine = await onPhone();
  fine.flow.setAnswer(0, MC3);
  const key = answersKey(fine.flow.getState().answers);
  await fine.flow.ensureBox();
  fine.flow.setAnswer(1, SHORT12); // 누른 뒤에 고친 것
  assert.equal(blockedByStaleBox(fine.flow.getState(), key), false);

  const shared = await onPhone({ replies: ["shared"] });
  shared.flow.setAnswer(0, MC3);
  const sharedKey = answersKey(shared.flow.getState().answers);
  await shared.flow.ensureBox();
  assert.equal(blockedByStaleBox(shared.flow.getState(), sharedKey), false, "이미 공유한 파일은 정해진 대로 보낸다");
});

test("휴대폰: 지난 결과를 다시 열면 주소를 받고, 보관본이 낡았으면 갈아 끼운다", async () => {
  const h = harness();
  const first = start(h.deps);
  await first.idle();
  await first.ensureBox(); // PC 에서 정답 없이 보관
  first.setAnswer(0, MC3);
  await first.saveAnswers();

  const fake = phoneFake();
  h.deps.phone = fake.phone;
  const past = openPastFlow(structuredClone([...h.stored.values()][0]), first.getState().images, h.deps, HINT);
  await past.idle();
  await until(past, () => fake.calls.replaces.length === 1 && past.getState().boxSync === "idle");
  assert.deepEqual(fake.calls.prepares, ["file-1"]);
  assert.equal(endnotes(fake.calls.replaces[0].bytes), 1);
  assert.equal(h.log.boxes.length, 1, "새 줄을 만들지 않는다");
  assert.deepEqual(fake.calls.enables, [], "내보낸 적 없는 줄은 열었다고 켜지 않는다");
});

test("휴대폰: 보관한 적 없는 지난 결과를 열면 그때 미리 보관한다", async () => {
  const h = harness();
  const first = start(h.deps);
  await first.idle();
  const fake = phoneFake();
  h.deps.phone = fake.phone;
  const past = openPastFlow(structuredClone([...h.stored.values()][0]), first.getState().images, h.deps, HINT);
  await past.idle();
  await wait(0);
  assert.equal(past.getState().box.status, "saved");
  assert.equal(h.log.boxes.length, 1);
  assert.deepEqual(fake.calls.prepares, ["file-1"]);
});

test("휴대폰: 로그아웃·다른 계정이면 받아 둔 주소를 버리고 더는 요청하지 않는다", async () => {
  const { flow, calls } = await onPhone();
  flow.setAnswer(0, MC3);
  flow.forget();
  await quietPassed();
  assert.equal(flow.getState().share, null);
  assert.equal(calls.replaces.length, 0);
  assert.equal(press(flow), null);
  assert.equal(calls.enables.length, 0);
});

test("보관 기록: 파일함 쓰기가 아닌 저장은 적혀 있는 보관 기록(정답 열쇠)을 되돌리지 않는다", () => {
  const prev = pastJob({ fileBox: { id: "F", expiresAt: "x", answersKey: "new" } });
  assert.equal(mergeJob(prev, pastJob({ fileBox: { id: "F", expiresAt: "x", answersKey: "old" } })).fileBox?.answersKey, "new");
  assert.equal(mergeJob(prev, pastJob({ fileBox: { id: "F", expiresAt: "x", answersKey: "newer" }, boxPending: null })).fileBox?.answersKey, "newer");
});

// ───────────── 독립 검수 반영(12-28): 링크 안내 거두기 · 내보낸 주소의 파일 잠금 ─────────────

/** 켜기의 답이 다른 주소 — 먼저 보낸 링크는 열리지 않아 안내가 떠 있다. 다시 켜도 서버는 같은 주소를 준다 */
async function mismatched() {
  const h = await onPhone({ enable: [okLink({ url: OTHER_LINK }), okLink({ url: OTHER_LINK })] });
  press(h.flow);
  await until(h.flow, () => h.flow.getState().linkNotice === "not_open");
  return h;
}
const failedSend = (flow: Flow) => flow.linkInClick(() => () => false);
const copyPress = (flow: Flow, copied: boolean) => flow.linkInClick(() => () => Promise.resolve(copied));
const retries = (): ShareReply[] => Array.from({ length: 4 }, (): ShareReply => ({ kind: "retry" }));

test("안내 거두기: 주소가 달랐던 뒤 켜진 주소로 보내기·복사가 성공하면 '아직 열리지 않아요'를 거둔다", async () => {
  const sent = await mismatched();
  assert.deepEqual(press(sent.flow), { value: true, url: OTHER_LINK });
  assert.equal(sent.flow.getState().linkNotice, null);

  const copied = await mismatched();
  const result = copyPress(copied.flow, true)!;
  assert.equal(copied.flow.getState().linkNotice, "not_open", "복사가 끝나기 전에는 그대로");
  await result.value;
  assert.equal(copied.flow.getState().linkNotice, null);
});

test("안내 거두기: 실패한 보내기·복사는 안내를 남긴다", async () => {
  const { flow } = await mismatched();
  failedSend(flow);
  assert.equal(flow.getState().linkNotice, "not_open");
  await copyPress(flow, false)!.value;
  assert.equal(flow.getState().linkNotice, "not_open");
});

test("안내 거두기: 느린 길 — 켜기 확인만으로는 거두지 않고, 전해졌다고 알리면(linkDelivered) 거둔다", async () => {
  const { flow } = await mismatched();
  await flow.enableLink();
  assert.equal(flow.getState().linkNotice, "not_open", "아직 새 주소를 보내지 않았다");
  flow.linkDelivered(LINK); // 열리지 않는 옛 주소
  assert.equal(flow.getState().linkNotice, "not_open");
  flow.linkDelivered(OTHER_LINK);
  assert.equal(flow.getState().linkNotice, null);
});

test("느린 길의 켜기가 네트워크로 실패하면 앞선 '로그인 풀림·파일 없음' 안내를 거둔다(안내는 하나만)", async () => {
  for (const kind of ["auth", "gone"] as const) {
    const { flow } = await onPhone({ enable: [{ kind }, { kind: "retry" }] });
    press(flow);
    await until(flow, () => flow.getState().linkNotice === kind);
    assert.deepEqual(await flow.enableLink(), { kind: "retry" });
    assert.equal(flow.getState().linkNotice, null);
  }
});

test("갈아 끼우기에 실패해 낡은 채 멈춘 파일은 한 번에 보내지 않는다 — 켜기도 없다", async () => {
  const { flow, calls } = await onPhone({ replies: ["failed"] });
  flow.setAnswer(0, MC3);
  await until(flow, () => flow.getState().boxSync === "failed");
  await quietPassed(); // 예약도 도는 일도 없다
  assert.equal(press(flow), null);
  assert.deepEqual(calls.enables, []);
});

test("덜 쓴 수식만 넣으면 파일이 그대로라 갈아 끼우지 않고 바로 보낸다", async () => {
  const { flow, calls } = await onPhone();
  flow.setAnswer(0, { kind: "formula", text: "sqrt(" });
  await quietPassed();
  assert.equal(calls.replaces.length, 0);
  assert.deepEqual(press(flow), { value: true, url: LINK });
});

test("켜기(느린 길)가 끝날 때까지 갈아 끼우기는 줄을 선다 — 안 켜졌으면 그 뒤에 바꾼다", async () => {
  const enabling = gate();
  const { flow, calls } = await onPhone({ enable: [{ kind: "auth" }], enableGate: () => enabling.closed });
  const enabled = flow.enableLink();
  flow.setAnswer(0, MC3);
  await quietPassed();
  assert.equal(calls.replaces.length, 0);
  enabling.open();
  await enabled;
  await until(flow, () => calls.replaces.length === 1);
  assert.equal(calls.replaces.length, 1);
});

test("켜기를 기다리는 사이 화면이 닫혔으면(dispose) 갈아 끼우지 않는다", async () => {
  const enabling = gate();
  const { flow, calls } = await onPhone({ enable: [{ kind: "auth" }], enableGate: () => enabling.closed });
  const enabled = flow.enableLink();
  flow.setAnswer(0, MC3);
  await quietPassed();
  flow.dispose();
  enabling.open();
  await enabled;
  await quietPassed();
  assert.equal(calls.replaces.length, 0);
});

for (const [name, enable, notice] of [
  ["켜기 4번 실패", retries(), "not_open"],
  ["켜기 401", [{ kind: "auth" }] as ShareReply[], "auth"],
] as const) {
  test(`내보낸 주소: ${name} 뒤에 정답을 고쳐도 그 줄의 파일을 바꾸지 않는다`, async () => {
    const { flow, calls } = await onPhone({ enable: [...enable] });
    press(flow);
    await until(flow, () => flow.getState().linkNotice === notice);
    flow.setAnswer(0, MC3);
    await quietPassed();
    await flow.ensureBox();
    assert.equal(calls.replaces.length, 0);
    assert.equal(flow.getState().boxSync, "shared");
  });
}

test("내보낸 주소: 보내기가 실패로 돌아와도(false) 안전한 쪽 — 바꾸지 않는다", async () => {
  const { flow, calls } = await onPhone({ enable: retries() });
  failedSend(flow);
  flow.setAnswer(0, MC3);
  await quietPassed();
  await flow.ensureBox();
  assert.equal(calls.replaces.length, 0);
});

test("내보내지 않았으면(보낼 준비가 안 됨) 지금처럼 갈아 끼운다", async () => {
  const { flow, calls } = await onPhone();
  assert.equal(flow.linkInClick(() => null), null);
  flow.setAnswer(0, MC3);
  await until(flow, () => calls.replaces.length === 1);
  assert.equal(calls.replaces.length, 1);
});

test("내보낸 주소: 화면에 돌아와 다시 켜는 동안에도 갈아 끼우기는 나가지 않는다", async () => {
  let enables = 0;
  const back = gate();
  const { flow, calls } = await onPhone({ enable: retries(), enableGate: () => (++enables === 5 ? back.closed : Promise.resolve()) });
  press(flow);
  await until(flow, () => flow.getState().linkNotice === "not_open");
  [...calls.visible].forEach((fn) => fn());
  flow.setAnswer(0, MC3);
  await quietPassed();
  assert.equal(calls.replaces.length, 0);
  back.open();
  await until(flow, () => flow.getState().linkNotice === null);
  await quietPassed();
  assert.equal(calls.replaces.length, 0);
});

test("내보낸 주소: 지난 변환 기록에 남기고, 뒤의 정답 저장이 지우지 않는다", async () => {
  const { flow, stored } = await onPhone({ enable: retries() });
  const box = () => [...stored.values()][0].fileBox;
  assert.equal(box()?.sent, undefined, "준비만 한 것은 적지 않는다");
  press(flow);
  await wait(10);
  assert.equal(box()?.sent, true);
  flow.setAnswer(0, MC3);
  await flow.saveAnswers();
  assert.equal(box()?.sent, true);
});

/** 보내기를 눌렀지만 켜기를 확인하지 못한 채 화면이 닫힌 기록(그 뒤 정답을 고쳤다) */
async function closedAfterSend() {
  const h = await onPhone({ enable: retries() });
  press(h.flow);
  h.flow.setAnswer(0, MC3);
  await h.flow.saveAnswers();
  await until(h.flow, () => h.flow.getState().linkNotice === "not_open");
  h.flow.dispose();
  return { ...h, job: structuredClone([...h.stored.values()][0]) };
}

test("내보낸 주소: 다시 열면 파일을 바꾸지 않고, 꺼져 있으면 켠다", async () => {
  const h = await closedAfterSend();
  const again = phoneFake();
  h.deps.phone = again.phone;
  const past = openPastFlow(h.job, h.flow.getState().images, h.deps, HINT);
  assert.equal(past.getState().boxSync, "shared");
  await past.idle();
  await until(past, () => past.getState().share?.active === true);
  await quietPassed();
  await past.ensureBox();
  assert.equal(again.calls.replaces.length, 0);
  assert.deepEqual(again.calls.enables, ["file-1"]);
});

test("내보낸 주소: 다시 열었을 때 이미 켜져 있으면 켜기를 부르지 않는다", async () => {
  const h = await closedAfterSend();
  const again = phoneFake({ prepare: okLink({ active: true }) });
  h.deps.phone = again.phone;
  const past = openPastFlow(h.job, h.flow.getState().images, h.deps, HINT);
  await past.idle();
  await quietPassed();
  assert.deepEqual([again.calls.replaces.length, again.calls.enables.length], [0, 0]);
});

test("내보낸 주소: 주소를 받는 사이 화면이 닫히면 켜기를 시작하지 않는다 — 지켜보기도 남지 않는다", async () => {
  const h = await closedAfterSend();
  const again = phoneFake();
  let past!: Flow;
  h.deps.phone = {
    ...again.phone,
    link: (id, mode) => {
      if (mode === "prepare") past.dispose();
      return again.phone.link(id, mode);
    },
  };
  past = openPastFlow(h.job, h.flow.getState().images, h.deps, HINT);
  await past.idle();
  await quietPassed();
  assert.deepEqual([again.calls.enables.length, again.calls.visible.size], [0, 0]);
});

test("내보낸 주소: 다른 탭이 내보낸 줄이면(기록) 이 탭도 바꾸지 않는다", async () => {
  const { flow, calls, stored } = await onPhone();
  const [id, job] = [...stored.entries()][0];
  stored.set(id, { ...job, fileBox: { ...job.fileBox!, sent: true } });
  flow.setAnswer(0, MC3);
  await quietPassed();
  await flow.ensureBox();
  assert.equal(calls.replaces.length, 0);
  assert.equal(flow.getState().boxSync, "shared");
});

test("보관 기록: '주소를 내보냄' 표시는 같은 줄이면 어느 쪽 저장에도 지워지지 않는다", () => {
  const box = { id: "F", expiresAt: "x" };
  const sent = pastJob({ fileBox: { ...box, sent: true } });
  const plain = pastJob({ fileBox: box });
  assert.equal(mergeJob(sent, plain).fileBox?.sent, true);
  assert.equal(mergeJob(plain, sent).fileBox?.sent, true);
  assert.equal(mergeJob(sent, pastJob({ fileBox: box, boxPending: null })).fileBox?.sent, true);
  assert.equal(mergeJob(sent, pastJob({ fileBox: null, boxPending: null })).fileBox?.sent, true);
  assert.equal(mergeJob(pastJob({ fileBox: null }), sent).fileBox?.sent, true);
  assert.equal(mergeJob(sent, pastJob({ fileBox: { id: "G", expiresAt: "x" }, boxPending: null })).fileBox?.sent, undefined, "다른 줄이면 따라가지 않는다");
  assert.equal(mergeJob(plain, plain).fileBox?.sent, undefined);
});
