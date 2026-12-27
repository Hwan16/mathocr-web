// 내 파일함 첫 보관의 실행부(saveToFileBox) — 가짜 fetch 로. 특히 재시도 때 같은 결과가 두 번 보관되지 않게(관문 3 재검수 B2).
import { test } from "node:test";
import assert from "node:assert/strict";

import { saveToFileBox, type BoxSaveInput } from "./file-box-client.ts";

interface Call {
  method: string;
  url: string;
}

type Reply = { status: number; body?: unknown } | Error;

/** 요청 순서대로 답한다. 남은 답이 없으면 시험이 틀린 것 */
function fakeFetch(replies: Reply[]) {
  const calls: Call[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ method: init?.method ?? "GET", url: String(input) });
    const next = replies.shift();
    if (!next) throw new Error(`예상하지 못한 요청: ${init?.method ?? "GET"} ${String(input)}`);
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body ?? {}), { status: next.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { calls, restore: () => void (globalThis.fetch = original) };
}

const input = (patch: Partial<BoxSaveInput> = {}): BoxSaveInput => ({
  fileName: "중간고사.hwpx",
  bytes: new Uint8Array([1, 2, 3]),
  conversionId: "conv-1",
  problemCount: 3,
  figureCount: 0,
  preview: null,
  previewImage: null,
  ...patch,
});

const created = (id = "11111111-1111-4111-8111-111111111111") => ({
  status: 200,
  body: { id, upload_url: "https://storage.example/upload", expires_at: "2027-01-10T14:59:59Z", enabled: true },
});

const posts = (calls: Call[]) => calls.filter((c) => c.method === "POST" && c.url === "/api/files").length;

test("처음 보관: 줄 만들기 → 올리기 → 마감", async () => {
  const net = fakeFetch([created("A"), { status: 200 }, { status: 200, body: { success: true, expires_at: "2027-01-10T14:59:59Z" } }]);
  try {
    assert.deepEqual(await saveToFileBox(input()), { status: "saved", id: "A", expiresAt: "2027-01-10T14:59:59Z" });
    assert.equal(posts(net.calls), 1);
  } finally {
    net.restore();
  }
});

test("재시도: 지난번 줄을 마감해 보고, 이미 올라가 있었으면 새 줄을 만들지 않는다", async () => {
  const net = fakeFetch([{ status: 200, body: { success: true, expires_at: "2027-01-10T14:59:59Z" } }]);
  try {
    const result = await saveToFileBox(input({ pendingId: "P" }));
    assert.deepEqual(result, { status: "saved", id: "P", expiresAt: "2027-01-10T14:59:59Z" });
    assert.equal(posts(net.calls), 0);
  } finally {
    net.restore();
  }
});

for (const status of [500, 502, 503, 429, 401]) {
  test(`재시도: 마감이 일시 오류(${status})면 새 줄을 만들지 않고 그 줄을 쥔 채 실패로 돌려준다 — 두 번 보관 막기`, async () => {
    const net = fakeFetch([{ status }]);
    try {
      assert.deepEqual(await saveToFileBox(input({ pendingId: "P" })), { status: "failed", pendingId: "P" });
      assert.equal(posts(net.calls), 0, "새 POST /api/files 로 내려가면 같은 결과가 파일함에 두 번 들어간다");
    } finally {
      net.restore();
    }
  });
}

test("재시도: 마감 요청이 네트워크 오류로 끊겨도 그 줄을 잃지 않는다", async () => {
  const net = fakeFetch([new TypeError("network")]);
  try {
    assert.deepEqual(await saveToFileBox(input({ pendingId: "P" })), { status: "failed", pendingId: "P" });
    assert.equal(posts(net.calls), 0);
  } finally {
    net.restore();
  }
});

for (const status of [404, 409, 422, 400]) {
  test(`재시도: 그 줄로는 끝낼 수 없음(${status})이면 새 줄로 처음부터 올린다`, async () => {
    const net = fakeFetch([{ status }, created("B"), { status: 200 }, { status: 200, body: { success: true, expires_at: "2027-02-01T14:59:59Z" } }]);
    try {
      assert.deepEqual(await saveToFileBox(input({ pendingId: "P" })), { status: "saved", id: "B", expiresAt: "2027-02-01T14:59:59Z" });
      assert.equal(posts(net.calls), 1);
    } finally {
      net.restore();
    }
  });
}

for (const status of [404, 409, 422, 400]) {
  test(`N13: 그 줄로는 끝낼 수 없음(${status})이라 새 줄을 만들려다 실패하면, 죽은 줄 번호를 쥐고 있지 않는다(pendingId: null)`, async () => {
    const net = fakeFetch([{ status }, { status: 500 }]);
    try {
      assert.deepEqual(await saveToFileBox(input({ pendingId: "P" })), { status: "failed", pendingId: null });
      assert.equal(posts(net.calls), 1);
    } finally {
      net.restore();
    }
  });
}

test("N13: 죽은 줄을 버린 뒤 새 줄을 만들고 올리다 끊기면 새 줄을 쥔다", async () => {
  const net = fakeFetch([{ status: 404 }, created("N"), { status: 503 }]);
  try {
    assert.deepEqual(await saveToFileBox(input({ pendingId: "P" })), { status: "failed", pendingId: "N" });
  } finally {
    net.restore();
  }
});

test("N13: 죽은 줄을 버린 뒤 새 줄 만들기가 네트워크 오류로 끊겨도 죽은 줄을 쥐지 않는다", async () => {
  const net = fakeFetch([{ status: 404 }, new TypeError("network")]);
  try {
    assert.deepEqual(await saveToFileBox(input({ pendingId: "P" })), { status: "failed", pendingId: null });
  } finally {
    net.restore();
  }
});

test("올리기가 끊기면 만든 줄을 쥐고 실패 — 다음엔 그 줄부터", async () => {
  const net = fakeFetch([created("C"), { status: 503 }]);
  try {
    assert.deepEqual(await saveToFileBox(input()), { status: "failed", pendingId: "C" });
  } finally {
    net.restore();
  }
});

test("보관 꺼짐·선택 필요는 그대로 알린다", async () => {
  const off = fakeFetch([{ status: 200, body: { enabled: false } }]);
  try {
    assert.deepEqual(await saveToFileBox(input()), { status: "disabled" });
  } finally {
    off.restore();
  }
  const ask = fakeFetch([{ status: 200, body: { needs_choice: true } }]);
  try {
    assert.deepEqual(await saveToFileBox(input()), { status: "needs_choice" });
  } finally {
    ask.restore();
  }
});

test("A3b: 서버가 '남의 변환 번호'(403 conversion_not_owned)라고 거절하면 끝난 실패(rejected) — 다시 시도(failed)와 다르다", async () => {
  const net = fakeFetch([{ status: 403, body: { error: "남의 변환", code: "conversion_not_owned" } }]);
  try {
    assert.deepEqual(await saveToFileBox(input()), { status: "rejected" });
    assert.equal(posts(net.calls), 1);
  } finally {
    net.restore();
  }
  // 이어 마감할 줄이 죽어 있다가 새 줄 만들기가 거절돼도 같다 — 죽은 줄을 쥐지도 않는다
  const afterDead = fakeFetch([{ status: 404 }, { status: 403, body: { code: "conversion_not_owned" } }]);
  try {
    assert.deepEqual(await saveToFileBox(input({ pendingId: "P" })), { status: "rejected" });
  } finally {
    afterDead.restore();
  }
});

test("A3b: 다른 403(코드 없음)·5xx 는 거절이 아니라 일시 실패 — 다시 시도할 수 있다", async () => {
  for (const reply of [{ status: 403 }, { status: 403, body: { code: "other" } }, { status: 503 }, { status: 500 }]) {
    const net = fakeFetch([reply]);
    try {
      assert.deepEqual(await saveToFileBox(input()), { status: "failed" }, String(reply.status));
    } finally {
      net.restore();
    }
  }
});
