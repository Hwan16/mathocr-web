// 파일함 서버 통로 시험 — 갈아 끼우기(PUT content)·받기 주소 미리 알기·지우기(남는 파일 0).
// 라우트를 그대로 불러 가짜 DB·저장소·Redis 로 돌린다. 실제 Supabase·카카오는 부르지 않는다.
import test, { afterEach, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { register } from "node:module";

import { CRON_SECRET, ORIGIN, installWorld, invoke, world } from "./web-convert/server/test-support/world.ts";
import { HOUR, hangulBytes, installFileBoxFake, rowOf, seedStoredFile, type FileBoxFake } from "./web-convert/server/test-support/file-box-world.ts";

register("./web-convert/server/test-support/loader.mjs", import.meta.url);

const { NextRequest } = await import("next/server");
const route = (path: string) => import(`../app/api/${path}/route.ts`);
const { PUT: contentPUT } = await route("files/[id]/content");
const { POST: sharePOST } = await route("files/[id]/share");
const { GET: downloadGET } = await route("files/[id]/download");
const { GET: fileGET, DELETE: fileDELETE } = await route("files/[id]");
const { POST: completePOST } = await route("files/[id]/complete");
const { GET: shareDownloadGET } = await route("share/[token]");
const { GET: cleanupGET } = await route("cron/file-box-cleanup");
const { POST: accountDeletePOST } = await route("account/delete");

const MB = 1024 * 1024;
const SERVICE_KEY = "test-only-fake-service-role-key";
const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

let restore: () => void = () => {};
let fake: FileBoxFake;
beforeEach(() => {
  restore = installWorld();
  fake = installFileBoxFake();
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
  world().cookieUser = { id: USER, email: "teacher@example.com" };
});
afterEach(() => {
  const unexpected = world().unexpected;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.EMAIL_LEDGER_HMAC_KEY;
  restore();
  assert.deepEqual(unexpected, [], "준비하지 않은 바깥 호출이 없어야 한다");
});

// ── 호출 도우미 ──

type Headers = Record<string, string | null>;
function req(path: string, init: { method?: string; headers?: Headers; body?: unknown } = {}) {
  const merged: Record<string, string> = {};
  const all: Headers = { origin: ORIGIN, "x-forwarded-for": "211.36.1.10", ...init.headers };
  for (const [key, value] of Object.entries(all)) if (value !== null) merged[key] = value;
  return new NextRequest(`${ORIGIN}${path}`, { method: init.method ?? "POST", headers: merged, ...(init.body === undefined ? {} : { body: init.body as never }) });
}
const replace = (id: string, bytes: Uint8Array | null = hangulBytes("new"), headers: Headers = {}) =>
  invoke(contentPUT, req(`/api/files/${id}/content`, { method: "PUT", headers: { "content-type": "application/octet-stream", ...headers }, body: bytes ?? undefined }), { id });
const share = (id: string, body?: unknown, headers: Headers = {}) =>
  invoke(sharePOST, req(`/api/files/${id}/share`, { headers, body: body === undefined ? undefined : JSON.stringify(body) }), { id });
const del = (id: string) => invoke(fileDELETE, req(`/api/files/${id}`, { method: "DELETE" }), { id });
const download = (id: string) => invoke(downloadGET, req(`/api/files/${id}/download`, { method: "GET" }), { id });
const cleanup = () => invoke(cleanupGET, req("/api/cron/file-box-cleanup", { method: "GET", headers: { authorization: `Bearer ${CRON_SECRET}` } }));
const view = (id: string) => invoke(fileGET, req(`/api/files/${id}`, { method: "GET" }), { id });
/** 데스크톱 앱이 파일을 올린 뒤 부르는 것(본문은 앱 모양) */
const complete = (id: string, body: unknown = {}) => invoke(completePOST, req(`/api/files/${id}/complete`, { body: JSON.stringify(body) }), { id });

const folderFiles = (userId: string, fileId: unknown) =>
  [...fake.objects.keys()].filter((p) => p.startsWith(`${userId}/${fileId as string}/`)).map((p) => p.split("/")[2]).sort();
const textOf = (path: string) => new TextDecoder().decode(fake.objects.get(path)!.bytes.subarray(8));
const PENDING = /^pending-[0-9a-f]{32}\.hwp$/;
const sharedUrlToken = (url: unknown) => String(url).split("/s/")[1];
const derived = (id: string) => createHmac("sha256", SERVICE_KEY).update(`file-share:v1:${id}`).digest().subarray(0, 24).toString("base64url");

// ── 갈아 끼우기 ──

describe("PUT /api/files/[id]/content — 같은 줄에서 파일만 갈아 끼우기", () => {
  test("새 파일을 올리고 한 번에 갈아 끼운 뒤 옛 파일을 지운다 — 줄 번호·기한·이름·미리보기는 그대로", async () => {
    const row = seedStoredFile(fake, USER, { preview: { v: 1 }, has_preview_image: true });
    const before = { expires_at: row.expires_at, file_name: row.file_name, preview: row.preview, created_at: row.created_at };
    const bytes = hangulBytes("with-answers", 2000);
    const res = await replace(row.id as string, bytes);

    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { success: true, expires_at: before.expires_at });
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    const after = rowOf(fake, row.id)!;
    assert.match(after.object_name as string, PENDING);
    assert.equal(after.size_bytes, 2000);
    assert.ok(after.replaced_at);
    assert.equal(after.pending_nonce, null);
    assert.ok(after.pending_upload_at, "자리 잡은 시각은 남긴다 — 지우는 쪽이 폴더를 통째로 본다");
    assert.deepEqual({ expires_at: after.expires_at, file_name: after.file_name, preview: after.preview, created_at: after.created_at }, before);
    assert.equal(fake.tables.stored_files.length, 1, "줄이 늘지 않는다");
    assert.deepEqual(folderFiles(USER, row.id), [after.object_name as string, "preview.png"].sort());
    assert.equal(textOf(`${USER}/${row.id}/${after.object_name}`), "with-answers".padEnd(bytes.length - 8, "\u0000"));
    assert.equal(fake.objects.get(`${USER}/${row.id}/${after.object_name}`)!.contentType, "application/octet-stream");
  });

  test("두 번 갈아 끼우면 앞선 판은 남지 않는다", async () => {
    const row = seedStoredFile(fake, USER);
    assert.equal((await replace(row.id as string, hangulBytes("one"))).status, 200);
    const first = rowOf(fake, row.id)!.object_name as string;
    assert.equal((await replace(row.id as string, hangulBytes("two"))).status, 200);
    const second = rowOf(fake, row.id)!.object_name as string;
    assert.notEqual(first, second);
    assert.deepEqual(folderFiles(USER, row.id), [second, "preview.png"].sort());
  });

  test("번호를 대문자로 보내도 그 줄의 폴더(소문자)에 올린다 — 받기가 끊기지 않고, 지울 때도 남지 않는다", async () => {
    const id = "abcdefab-1234-4abc-8def-abcdefabcdef";
    seedStoredFile(fake, USER, { id });
    assert.equal((await replace(id.toUpperCase())).status, 200);
    const name = rowOf(fake, id)!.object_name as string;
    assert.deepEqual(folderFiles(USER, id), [name, "preview.png"].sort());
    assert.ok([...fake.objects.keys()].every((path) => path === path.toLowerCase()));

    assert.equal((await del(id.toUpperCase())).status, 200);
    assert.deepEqual(folderFiles(USER, id), []);
  });

  const rejected: Array<[string, number, Record<string, unknown>, (() => Headers)?, string?]> = [
    ["남의 줄", 404, { user_id: OTHER }],
    ["지운 줄", 404, { deleted_at: new Date().toISOString() }],
    ["올리기를 마치지 않은 줄", 404, { uploaded_at: null }],
    ["만료된 줄", 410, { expires_at: new Date(Date.now() - 1000).toISOString() }],
    ["파일을 지운 줄", 410, { file_deleted_at: new Date().toISOString() }],
    ["받기 링크가 켜진 줄", 409, { share_token: "a".repeat(32) }, undefined, "already_shared"],
    ["다른 요청이 올리는 중인 줄", 409, { pending_nonce: "b".repeat(32), pending_upload_at: new Date().toISOString() }, undefined, "busy"],
    ["로그인 없음", 401, {}, () => ({})],
    ["앱 토큰(Authorization)", 401, {}, () => ({ authorization: "Bearer app-token" })],
    ["다른 사이트", 403, {}, () => ({ origin: "https://evil.example" })],
    ["Origin 없음", 403, {}, () => ({ origin: null })],
    ["cross-site", 403, {}, () => ({ "sec-fetch-site": "cross-site" })],
  ];
  for (const [name, status, patch, headers, code] of rejected) {
    test(`거절: ${name} → ${status}, 저장소에 아무것도 쓰지 않는다`, async () => {
      const row = seedStoredFile(fake, USER, patch);
      if (name === "로그인 없음") world().cookieUser = null;
      const snapshot = JSON.stringify(row);
      const res = await replace(row.id as string, hangulBytes("x"), headers?.() ?? {});
      assert.equal(res.status, status);
      if (code) assert.equal(res.body.code, code);
      assert.equal(res.headers.get("cache-control"), "private, no-store");
      assert.deepEqual(fake.writes, []);
      assert.equal(JSON.stringify(rowOf(fake, row.id)), snapshot, "줄도 그대로");
    });
  }

  test("거절: 없는 줄 404 · 잘못된 번호 400", async () => {
    assert.equal((await replace(randomUUID())).status, 404);
    assert.equal((await replace("not-an-id")).status, 400);
    assert.deepEqual(fake.writes, []);
  });

  test("거절: 한글 파일이 아니면 422 · 빈 본문 400 — 줄도 저장소도 그대로", async () => {
    const row = seedStoredFile(fake, USER);
    const snapshot = JSON.stringify(row);
    assert.equal((await replace(row.id as string, new TextEncoder().encode("<html>nope</html>"))).status, 422);
    assert.equal((await replace(row.id as string, new Uint8Array(0))).status, 400);
    assert.equal((await replace(row.id as string, null)).status, 400);
    assert.deepEqual(fake.writes, []);
    assert.equal(JSON.stringify(rowOf(fake, row.id)), snapshot);
  });

  test("거절: 4MB 초과 413 — Content-Length 만 커도, 실제 바이트만 커도. 4MB 딱은 통과", async () => {
    const row = seedStoredFile(fake, USER);
    const id = row.id as string;
    assert.equal((await replace(id, hangulBytes("x"), { "content-length": String(4 * MB + 1) })).status, 413, "머리값");
    assert.equal((await replace(id, hangulBytes("x", 4 * MB + 1))).status, 413, "실제 바이트(머리값 없음)");
    assert.equal((await replace(id, hangulBytes("x", 4 * MB + 1), { "content-length": "100" })).status, 413, "머리값을 속임");
    assert.deepEqual(fake.writes, []);
    assert.equal((await replace(id, hangulBytes("x", 4 * MB))).status, 200);
  });

  test("거절: 하루 100번을 넘으면 429(Retry-After), 분당 제한도", async () => {
    const row = seedStoredFile(fake, USER);
    world().redis.set(`rl:file-replace-day:${USER}:${Math.floor(Date.now() / 86_400_000)}`, "100");
    const res = await replace(row.id as string);
    assert.equal(res.status, 429);
    assert.ok(Number(res.headers.get("retry-after")) > 0);
    assert.deepEqual(fake.writes, []);

    world().redis.clear();
    world().redis.set(`rl:file-replace:${USER}:${Math.floor(Date.now() / 60_000)}`, "30");
    assert.equal((await replace(row.id as string)).status, 429);
    assert.deepEqual(fake.writes, []);
  });

  test("자리만 잡고 끊긴 줄은 2분 뒤 다시 가능, 2분 안이면 busy", async () => {
    const stuck = (ago: number) => seedStoredFile(fake, USER, { pending_nonce: "c".repeat(32), pending_upload_at: new Date(Date.now() - ago).toISOString() });
    assert.equal((await replace(stuck(90_000).id as string)).status, 409);
    assert.equal((await replace(stuck(3 * 60_000).id as string)).status, 200);
  });

  // ── 켜기와 갈아 끼우기가 겹치는 세 순서(B-6 ③) ──

  const turnOn = (id: unknown) => () => {
    rowOf(fake, id)!.share_token = "t".repeat(32);
  };
  const untouched = (row: Record<string, unknown>) => {
    assert.equal(rowOf(fake, row.id)!.object_name, "file.hwp");
    assert.equal(rowOf(fake, row.id)!.replaced_at, null);
    assert.deepEqual(folderFiles(USER, row.id), ["file.hwp", "preview.png"], "새로 올린 파일도 남지 않는다");
    assert.equal(textOf(`${USER}/${row.id}/file.hwp`), "old");
  };

  test("③-1 자리 잡기 직전에 켜짐 → 409 already_shared, 아무것도 올리지 않는다", async () => {
    const row = seedStoredFile(fake, USER);
    fake.hooks.beforeUpdate = (patch) => {
      if (typeof patch.pending_nonce === "string") turnOn(row.id)();
    };
    const res = await replace(row.id as string);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "already_shared");
    assert.deepEqual(fake.writes, []);
    untouched(row);
  });

  test("③-2 올리는 중에 켜짐 → 409 already_shared, 올린 파일은 지운다", async () => {
    const row = seedStoredFile(fake, USER);
    fake.hooks.beforeUpload = turnOn(row.id);
    const res = await replace(row.id as string);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "already_shared");
    untouched(row);
  });

  test("③-3 갈아 끼우기 직전에 켜짐 → 409 already_shared, object_name 그대로", async () => {
    const row = seedStoredFile(fake, USER);
    fake.hooks.beforeUpdate = (patch) => {
      if (typeof patch.object_name === "string") turnOn(row.id)();
    };
    const res = await replace(row.id as string);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "already_shared");
    untouched(row);
  });

  test("③ 진짜 켜기 요청이 올리는 중에 끼어들어도 같다 — 켠 링크의 파일은 안 바뀐다", async () => {
    const row = seedStoredFile(fake, USER);
    let link = "";
    fake.hooks.beforeUpload = async () => {
      const on = await share(row.id as string);
      assert.equal(on.status, 200);
      link = sharedUrlToken(on.body.url);
    };
    assert.equal((await replace(row.id as string)).status, 409);
    untouched(row);
    const got = await invoke(shareDownloadGET, req(`/api/share/${link}`, { method: "GET" }), { token: link } as never);
    assert.equal(got.status, 302);
    assert.match(got.headers.get("location")!, /\/file\.hwp\?/);
  });

  test("갈아 끼운 뒤에 켜면 링크는 새 파일을 준다 — 받기도 같다", async () => {
    const row = seedStoredFile(fake, USER);
    await replace(row.id as string);
    const name = rowOf(fake, row.id)!.object_name as string;
    const on = await share(row.id as string);
    const token = sharedUrlToken(on.body.url);
    const viaLink = await invoke(shareDownloadGET, req(`/api/share/${token}`, { method: "GET" }), { token } as never);
    assert.equal(viaLink.status, 302);
    assert.ok(viaLink.headers.get("location")!.includes(`/${name}?`), viaLink.headers.get("location")!);
    const mine = await download(row.id as string);
    assert.equal(mine.status, 200);
    assert.ok(String(mine.body.url).includes(`/${name}?`));
  });

  test("올리는 중에 지움(3시간 지난 줄도) → 404, 폴더에 아무것도 남지 않는다", async () => {
    const row = seedStoredFile(fake, USER);
    fake.hooks.beforeUpload = async () => {
      assert.equal((await del(row.id as string)).status, 200);
    };
    const res = await replace(row.id as string);
    assert.equal(res.status, 404);
    assert.deepEqual(folderFiles(USER, row.id), []);
    assert.ok(rowOf(fake, row.id)!.deleted_at, "올리던 줄이라 '지움 표시'로 남겨 cron 이 다시 거둔다");
  });

  test("올리는 중에 만료 → 410, 올린 파일은 지운다", async () => {
    const row = seedStoredFile(fake, USER);
    fake.hooks.beforeUpload = () => {
      rowOf(fake, row.id)!.expires_at = new Date(Date.now() - 1).toISOString();
    };
    assert.equal((await replace(row.id as string)).status, 410);
    assert.deepEqual(folderFiles(USER, row.id), ["file.hwp", "preview.png"]);
  });

  test("2분 넘게 걸려 다른 요청이 자리를 가져갔으면 내 파일은 지우고 busy — 남의 자리는 건드리지 않는다", async () => {
    const row = seedStoredFile(fake, USER);
    fake.hooks.beforeUpload = () => {
      rowOf(fake, row.id)!.pending_nonce = "d".repeat(32);
    };
    const res = await replace(row.id as string);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "busy");
    assert.equal(rowOf(fake, row.id)!.pending_nonce, "d".repeat(32));
    assert.deepEqual(folderFiles(USER, row.id), ["file.hwp", "preview.png"]);
  });

  test("올리기 실패 → 500, 내 자리만 비운다(2분 동안 busy 에 걸리지 않게)", async () => {
    const row = seedStoredFile(fake, USER);
    fake.errors.upload = "storage down";
    assert.equal((await replace(row.id as string)).status, 500);
    assert.equal(rowOf(fake, row.id)!.pending_nonce, null);
    assert.ok(rowOf(fake, row.id)!.pending_upload_at);
    assert.equal(rowOf(fake, row.id)!.object_name, "file.hwp");
    assert.ok(fake.writes.some((w) => /remove .*pending-/.test(w)), "올라갔을지 모르는 조각도 지워 본다");
    fake.errors.upload = undefined;
    assert.equal((await replace(row.id as string)).status, 200, "바로 다시 된다");
  });

  test("갈아 끼우기 UPDATE 가 오류(적용 안 됨) → 500, 올린 파일을 지우고 자리를 비운다", async () => {
    const row = seedStoredFile(fake, USER);
    fake.errors.update = (patch) => (typeof patch.object_name === "string" ? { message: "db down", applied: false } : null);
    assert.equal((await replace(row.id as string)).status, 500);
    assert.deepEqual(folderFiles(USER, row.id), ["file.hwp", "preview.png"]);
    assert.equal(rowOf(fake, row.id)!.pending_nonce, null);
  });

  test("갈아 끼우기는 됐는데 응답만 잃음 → 새 파일을 지우지 않는다(지우면 줄이 없는 파일을 가리킨다)", async () => {
    const row = seedStoredFile(fake, USER);
    fake.errors.update = (patch) => (typeof patch.object_name === "string" ? { message: "timeout", applied: true } : null);
    const res = await replace(row.id as string);
    const name = rowOf(fake, row.id)!.object_name as string;
    assert.match(name, PENDING);
    assert.ok(fake.objects.has(`${USER}/${row.id}/${name}`), "줄이 가리키는 파일은 있어야 한다");
    assert.equal(res.status, 200);
  });

  test("옛 파일 지우기가 실패해도 200 — 줄은 새 파일을 가리키고, 지울 때 폴더째 거둔다", async () => {
    const row = seedStoredFile(fake, USER);
    fake.errors.remove = "remove failed";
    assert.equal((await replace(row.id as string)).status, 200);
    assert.match(rowOf(fake, row.id)!.object_name as string, PENDING);
  });
});

// ── 받기 링크 주소 미리 알기 ──

describe("POST /api/files/[id]/share — 누를 때 켠다", () => {
  test("prepare 는 저장하지 않고 주소만, 켜면 같은 주소가 저장된다", async () => {
    const row = seedStoredFile(fake, USER);
    const id = row.id as string;
    const ready = await share(id, { prepare: true });
    assert.equal(ready.status, 200);
    assert.equal(ready.headers.get("cache-control"), "private, no-store");
    assert.equal(ready.body.active, false);
    assert.equal(ready.body.url, `${ORIGIN}/s/${derived(id)}`);
    assert.equal(ready.body.file_name, "중간고사.hwpx");
    assert.equal(ready.body.expires_at, row.expires_at);
    assert.equal(rowOf(fake, id)!.share_token, null, "누르기 전에는 토큰이 저장되지 않는다");

    const on = await share(id);
    assert.equal(on.status, 200);
    assert.equal(on.body.active, true);
    assert.equal(on.body.url, ready.body.url, "미리 받은 주소와 같다");
    assert.equal(rowOf(fake, id)!.share_token, derived(id));
    const again = await share(id, { prepare: true });
    assert.deepEqual([again.body.active, again.body.url], [true, ready.body.url]);
  });

  test("본문이 비었거나 prepare 가 아니면 지금처럼 켠다(내 파일함은 본문 없이 부른다)", async () => {
    for (const body of [undefined, {}, { prepare: false }, { prepare: "true" }]) {
      const row = seedStoredFile(fake, USER);
      const res = await share(row.id as string, body);
      assert.equal(res.status, 200, JSON.stringify(body));
      assert.equal(rowOf(fake, row.id)!.share_token, derived(row.id as string));
    }
  });

  test("전에 저장한(무작위) 토큰은 그대로 쓴다", async () => {
    const row = seedStoredFile(fake, USER, { share_token: "z".repeat(32) });
    const ready = await share(row.id as string, { prepare: true });
    assert.deepEqual([ready.body.url, ready.body.active], [`${ORIGIN}/s/${"z".repeat(32)}`, true]);
    assert.equal((await share(row.id as string)).body.url, `${ORIGIN}/s/${"z".repeat(32)}`);
  });

  test("줄 번호를 대문자로 보내도 같은 주소", async () => {
    const id = "abcdefab-1234-4abc-8def-abcdefabcdef";
    seedStoredFile(fake, USER, { id });
    const upper = await invoke(sharePOST, req(`/api/files/${id.toUpperCase()}/share`, { body: JSON.stringify({ prepare: true }) }), { id: id.toUpperCase() });
    assert.equal(upper.body.url, `${ORIGIN}/s/${derived(id)}`);
  });

  test("비밀이 없으면 prepare 는 500, 켜기는 무작위 토큰", async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const row = seedStoredFile(fake, USER);
    assert.equal((await share(row.id as string, { prepare: true })).status, 500);
    assert.equal(rowOf(fake, row.id)!.share_token, null);
    const on = await share(row.id as string);
    assert.equal(on.status, 200);
    assert.match(sharedUrlToken(on.body.url), /^[A-Za-z0-9_-]{32}$/);
    assert.equal(rowOf(fake, row.id)!.share_token, sharedUrlToken(on.body.url));
  });

  test("거절: 비로그인 401 · 남의 줄 404 · 만료 410 — 아무것도 저장하지 않고 캐시하지 않는다", async () => {
    const mine = seedStoredFile(fake, USER, { expires_at: new Date(Date.now() - 1).toISOString() });
    const theirs = seedStoredFile(fake, OTHER);
    for (const [id, status] of [[mine.id, 410], [theirs.id, 404], [randomUUID(), 404]] as const) {
      for (const body of [{ prepare: true }, undefined]) {
        const res = await share(id as string, body);
        assert.equal(res.status, status);
        assert.equal(res.headers.get("cache-control"), "private, no-store");
      }
    }
    world().cookieUser = null;
    assert.equal((await share(theirs.id as string)).status, 401);
    assert.equal(rowOf(fake, mine.id)!.share_token, null);
    assert.equal(rowOf(fake, theirs.id)!.share_token, null);
  });

  test("사용자당 분당 제한 429", async () => {
    const row = seedStoredFile(fake, USER);
    world().redis.set(`rl:file-share:${USER}:${Math.floor(Date.now() / 60_000)}`, "120");
    const res = await share(row.id as string);
    assert.equal(res.status, 429);
    assert.ok(Number(res.headers.get("retry-after")) > 0);
    assert.equal(rowOf(fake, row.id)!.share_token, null);
  });

  test("켜는 사이에 지워진 줄에는 토큰을 저장했다고 답하지 않는다", async () => {
    const row = seedStoredFile(fake, USER);
    fake.hooks.beforeUpdate = (patch) => {
      if (typeof patch.share_token === "string") rowOf(fake, row.id)!.deleted_at = new Date().toISOString();
    };
    const res = await share(row.id as string);
    assert.equal(res.status, 404);
    assert.equal(rowOf(fake, row.id)!.share_token, null);
  });

  // 조회 오류를 '없는 파일'로 답하면 화면이 "보관함에서 지워졌어요"라고 말해 버린다
  test("첫 조회가 DB 오류면 404 가 아니라 500 — 미리 받기도 켜기도, 저장하지 않는다", async () => {
    const row = seedStoredFile(fake, USER);
    fake.errors.select = "db down";
    for (const body of [{ prepare: true }, undefined]) {
      const res = await share(row.id as string, body);
      assert.equal(res.status, 500);
      assert.equal(res.headers.get("cache-control"), "private, no-store");
    }
    assert.equal(rowOf(fake, row.id)!.share_token, null);
    assert.deepEqual(fake.writes, []);
  });

  test("저장한 뒤 다시 읽기만 DB 오류면 500(404 아님) — 다시 누르면 같은 주소로 켜진 것을 안다", async () => {
    const row = seedStoredFile(fake, USER);
    fake.hooks.beforeUpdate = () => {
      fake.errors.select = "db down"; // 저장은 되고, 그 뒤 읽기만 막힌다
    };
    assert.equal((await share(row.id as string)).status, 500);
    assert.equal(rowOf(fake, row.id)!.share_token, derived(row.id as string));

    fake.errors.select = undefined;
    fake.hooks.beforeUpdate = undefined;
    const again = await share(row.id as string);
    assert.equal(again.status, 200);
    assert.equal(again.body.active, true);
    assert.equal(sharedUrlToken(again.body.url), derived(row.id as string));
  });
});

// ── 줄 번호 모양 — 대문자는 같은 줄, 표준 모양이 아니면 DB 에 묻지 않고 거절 ──

describe("줄 번호(id) 확인", () => {
  const ID = "abcdefab-1234-4abc-8def-abcdefabcdef";
  const UPPER = ID.toUpperCase();

  test("대문자 번호로 받기 → 저장소 경로는 소문자", async () => {
    seedStoredFile(fake, USER, { id: ID });
    const res = await download(UPPER);
    assert.equal(res.status, 200);
    assert.ok(String(res.body.url).includes(`${USER}/${ID}/file.hwp`), String(res.body.url));
  });

  test("대문자 번호로 미리보기 → 그림 주소가 나온다", async () => {
    seedStoredFile(fake, USER, { id: ID, preview: { v: 1 }, has_preview_image: true });
    const res = await view(UPPER);
    assert.equal(res.status, 200);
    assert.ok(String(res.body.image_url).includes(`${USER}/${ID}/preview.png`), String(res.body.image_url));
  });

  for (const sent of [ID, UPPER]) {
    test(`앱의 올리기 완료(complete) — ${sent === ID ? "지금과 같은 응답" : "대문자 번호도 같은 줄"}`, async () => {
      const row = seedStoredFile(fake, USER, { id: ID, uploaded_at: null });
      fake.errors.signedUrl = "no head check"; // 시험에서는 앞부분을 실제로 받지 않는다
      const res = await complete(sent);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, { success: true, expires_at: row.expires_at });
      assert.ok(rowOf(fake, ID)!.uploaded_at);
      assert.equal(rowOf(fake, ID)!.size_bytes, fake.objects.get(`${USER}/${ID}/file.hwp`)!.bytes.byteLength);
    });
  }

  test("36자여도 표준 모양이 아니면 400 — DB 오류가 500·404 로 새지 않는다", async () => {
    for (const bad of ["-".repeat(36), "a".repeat(36)]) {
      assert.equal((await download(bad)).status, 400, `download ${bad}`);
      assert.equal((await share(bad)).status, 400, `share ${bad}`);
      assert.equal((await replace(bad)).status, 400, `content ${bad}`);
      assert.equal((await complete(bad)).status, 400, `complete ${bad}`);
      // 미리보기·지우기는 모양이 틀린 번호를 지금처럼 '없는 것'으로 답한다
      assert.equal((await view(bad)).status, 404, `GET ${bad}`);
      assert.equal((await del(bad)).status, 200, `DELETE ${bad}`);
    }
    assert.deepEqual(fake.writes, []);
  });
});

// ── 지우는 곳: 남는 파일 0(B-6 ⑥) ──

/** 갈아 끼운 흔적이 있는 줄 — 폴더에 옛 조각·자리만 잡힌 조각까지 섞여 있다 */
function traced(userId = USER, patch: Record<string, unknown> = {}) {
  const row = seedStoredFile(fake, userId, { object_name: `pending-${"e".repeat(32)}.hwp`, replaced_at: new Date(Date.now() - 5 * HOUR).toISOString(), ...patch });
  fake.objects.set(`${userId}/${row.id}/pending-${"f".repeat(32)}.hwp`, { bytes: hangulBytes("orphan"), contentType: "" });
  fake.objects.set(`${userId}/${row.id}/file.hwp`, { bytes: hangulBytes("re-uploaded"), contentType: "" });
  return row;
}

describe("DELETE /api/files/[id]", () => {
  test("갈아 끼운 줄은 폴더 안의 것을 모두 지우고 줄을 지운다(100개가 넘어도)", async () => {
    const row = traced();
    for (let i = 0; i < 120; i++) fake.objects.set(`${USER}/${row.id}/pending-${String(i).padStart(32, "0")}.hwp`, { bytes: hangulBytes("x"), contentType: "" });
    assert.equal((await del(row.id as string)).status, 200);
    assert.deepEqual(folderFiles(USER, row.id), []);
    assert.equal(rowOf(fake, row.id), undefined);
    assert.ok(fake.lists.every((l) => l.endsWith("limit=1000")), fake.lists.join(","));
  });

  test("갈아 끼운 적 없는 줄은 지금처럼 두 경로만 — 목록을 읽지 않는다", async () => {
    const row = seedStoredFile(fake, USER);
    assert.equal((await del(row.id as string)).status, 200);
    assert.deepEqual(folderFiles(USER, row.id), []);
    assert.deepEqual(fake.lists, []);
    assert.equal(rowOf(fake, row.id), undefined);
  });

  for (const column of ["pending_upload_at", "replaced_at"]) {
    test(`${column} 이 3시간 안이면 '지움 표시'로 남겨 cron 이 다시 거둔다`, async () => {
      const row = traced(USER, { replaced_at: null, [column]: new Date(Date.now() - HOUR).toISOString() });
      assert.equal((await del(row.id as string)).status, 200);
      assert.deepEqual(folderFiles(USER, row.id), []);
      const left = rowOf(fake, row.id)!;
      assert.ok(left.deleted_at && left.file_deleted_at);
      assert.equal(left.share_token, null);
    });
  }

  test("자리만 잡힌 줄(pending_nonce)도 폴더째", async () => {
    const row = seedStoredFile(fake, USER, { pending_nonce: "a".repeat(32), pending_upload_at: new Date(Date.now() - 5 * HOUR).toISOString() });
    fake.objects.set(`${USER}/${row.id}/pending-${"a".repeat(32)}.hwp`, { bytes: hangulBytes("x"), contentType: "" });
    assert.equal((await del(row.id as string)).status, 200);
    assert.deepEqual(folderFiles(USER, row.id), []);
  });

  test("지우는 사이에 새 올리기가 자리를 잡으면 바로 지우지 않고 '지움 표시'", async () => {
    const row = seedStoredFile(fake, USER);
    fake.hooks.beforeDelete = () => {
      Object.assign(rowOf(fake, row.id)!, { pending_nonce: "a".repeat(32), pending_upload_at: new Date().toISOString() });
    };
    assert.equal((await del(row.id as string)).status, 200);
    assert.ok(rowOf(fake, row.id)?.deleted_at, "줄이 남아야 cron 이 올라온 파일을 거둔다");
  });

  test("만료로 파일을 이미 지운 줄이라도 흔적이 있으면 폴더를 다시 비운다", async () => {
    const row = traced(USER, { file_deleted_at: new Date().toISOString() });
    assert.equal((await del(row.id as string)).status, 200);
    assert.deepEqual(folderFiles(USER, row.id), []);
  });

  test("목록을 못 읽으면 500 — 줄을 남겨 경로를 잃지 않는다", async () => {
    const row = traced();
    fake.errors.list = "list down";
    assert.equal((await del(row.id as string)).status, 500);
    assert.ok(rowOf(fake, row.id));
  });

  test("파일을 이미 지운 표시가 있어도 줄을 없애기 전에 저장소를 한 번 더 지운다 — 다시 올라온 파일이 남지 않는다", async () => {
    const row = seedStoredFile(fake, USER, { file_deleted_at: new Date().toISOString() });
    assert.deepEqual(folderFiles(USER, row.id), ["file.hwp", "preview.png"], "서명 업로드 URL 로 뒤늦게 올라온 파일");
    assert.equal((await del(row.id as string)).status, 200);
    assert.deepEqual(folderFiles(USER, row.id), []);
    assert.equal(rowOf(fake, row.id), undefined);
  });

  test("줄을 읽다 DB 오류면 '이미 없음'(200)이 아니라 500 — 아무것도 지우지 않는다", async () => {
    const row = seedStoredFile(fake, USER);
    fake.errors.select = "db down";
    assert.equal((await del(row.id as string)).status, 500);
    assert.equal((await view(row.id as string)).status, 500, "미리보기도 '없는 파일'이 아니다");
    assert.ok(rowOf(fake, row.id));
    assert.deepEqual(folderFiles(USER, row.id), ["file.hwp", "preview.png"]);
  });
});

describe("cron 정리", () => {
  test("만료: 갈아 끼운 줄은 폴더 안의 것을 모두, 아닌 줄은 두 경로만", async () => {
    const past = new Date(Date.now() - HOUR).toISOString();
    const a = traced(USER, { expires_at: past });
    const b = seedStoredFile(fake, USER, { expires_at: past });
    const res = await cleanup();
    assert.equal(res.status, 200);
    assert.equal(res.body.expired, 2);
    assert.deepEqual(folderFiles(USER, a.id), []);
    assert.deepEqual(folderFiles(USER, b.id), []);
    assert.ok(rowOf(fake, a.id)!.file_deleted_at);
    assert.equal(fake.lists.length, 1, "갈아 끼운 줄만 목록을 읽는다");
  });

  test("지운 지 3시간 지난 줄: 폴더를 비우고 줄을 지운다", async () => {
    const gone = new Date(Date.now() - 4 * HOUR).toISOString();
    const row = traced(USER, { deleted_at: gone, file_deleted_at: gone });
    const res = await cleanup();
    assert.equal(res.body.deletedRows, 1);
    assert.deepEqual(folderFiles(USER, row.id), []);
    assert.equal(rowOf(fake, row.id), undefined);
  });

  test("만료 30일 지난 줄도 폴더째", async () => {
    const row = traced(USER, { expires_at: new Date(Date.now() - 40 * 24 * HOUR).toISOString(), file_deleted_at: new Date().toISOString() });
    await cleanup();
    assert.deepEqual(folderFiles(USER, row.id), []);
    assert.equal(rowOf(fake, row.id), undefined);
  });

  test("목록을 못 읽으면 그 줄은 그대로 두고 다음 실행에서", async () => {
    const row = traced(USER, { expires_at: new Date(Date.now() - HOUR).toISOString() });
    fake.errors.list = "list down";
    const res = await cleanup();
    assert.ok((res.body.failed as number) > 0);
    assert.equal(rowOf(fake, row.id)!.file_deleted_at, null);
  });

  test("탈퇴 3시간 뒤 비우기: 하위 폴더의 목록을 읽어 모두 지우고 기록을 지운다", async () => {
    const a = traced(OTHER);
    const b = seedStoredFile(fake, OTHER);
    fake.tables.stored_files = []; // 계정과 함께 줄은 이미 없다
    fake.tables.file_box_purges.push({ user_id: OTHER, purge_after: new Date(Date.now() - 1000).toISOString() });
    const res = await cleanup();
    assert.equal(res.body.purgedAccounts, 1);
    assert.deepEqual(folderFiles(OTHER, a.id), []);
    assert.deepEqual(folderFiles(OTHER, b.id), []);
    assert.deepEqual(fake.tables.file_box_purges, []);
  });

  test("탈퇴 비우기에서 저장소가 실패하면 기록을 남겨 다음 실행에서", async () => {
    traced(OTHER);
    fake.tables.stored_files = [];
    fake.tables.file_box_purges.push({ user_id: OTHER, purge_after: new Date(Date.now() - 1000).toISOString() });
    fake.errors.remove = "remove down";
    const res = await cleanup();
    assert.ok((res.body.failed as number) > 0);
    assert.equal(fake.tables.file_box_purges.length, 1);
  });
});

describe("탈퇴", () => {
  beforeEach(() => {
    process.env.EMAIL_LEDGER_HMAC_KEY = "test-only-fake-key-not-a-secret-000";
    fake.tables.profiles.push({ id: USER, role: "user", email: "teacher@example.com" });
  });
  const leave = () => invoke(accountDeletePOST, req("/api/account/delete", { body: JSON.stringify({ confirmEmail: "teacher@example.com" }) }));

  test("갈아 끼운 줄·자리만 잡힌 줄까지 그 회원 폴더에 파일이 남지 않는다", async () => {
    const a = traced();
    const b = seedStoredFile(fake, USER, { pending_nonce: "a".repeat(32), pending_upload_at: new Date().toISOString() });
    fake.objects.set(`${USER}/${b.id}/pending-${"a".repeat(32)}.hwp`, { bytes: hangulBytes("x"), contentType: "" });
    const c = seedStoredFile(fake, USER);
    assert.equal((await leave()).status, 200);
    for (const row of [a, b, c]) assert.deepEqual(folderFiles(USER, row.id), []);
    assert.equal(fake.lists.length, 2, "흔적이 있는 두 줄만 목록을 읽는다");
    assert.equal(fake.tables.file_box_purges.length, 1, "3시간 뒤 한 번 더");
  });

  test("목록을 못 읽으면 탈퇴를 멈춘다 — 경로를 잃은 채 계정이 지워지면 파일이 남는다", async () => {
    traced();
    fake.errors.list = "list down";
    assert.equal((await leave()).status, 500);
    assert.equal(fake.tables.file_box_purges.length, 0);
    assert.deepEqual(fake.deletedUsers, []);
  });

  // 만료 30일 동안 갈아 끼운 줄이 쌓인 회원 — 폴더를 하나씩 비우다 함수 시간이 끝나면 탈퇴가 안 된다

  const days = (n: number) => new Date(Date.now() - n * 24 * HOUR).toISOString();

  test("이미 비운 줄(파일 지움 + 올린 지 3시간 지남)은 폴더를 다시 열지 않는다", async () => {
    for (let i = 0; i < 12; i++) traced(USER, { file_deleted_at: days(1), replaced_at: days(2), pending_upload_at: days(2) });
    const live = traced();
    // 지움 표시는 있어도 방금 올리던 줄은 늦게 올라온 조각이 있을 수 있다
    const recent = traced(USER, { file_deleted_at: days(0), pending_upload_at: new Date(Date.now() - HOUR).toISOString() });
    assert.equal((await leave()).status, 200);
    assert.equal(fake.lists.length, 2, fake.lists.join(","));
    assert.deepEqual(folderFiles(USER, live.id), []);
    assert.deepEqual(folderFiles(USER, recent.id), []);
  });

  /** 목록 한 번 읽는 데 20초가 걸리는 저장소 */
  const slowStorage = () => {
    fake.hooks.beforeList = () => {
      world().clock = Date.now() + 20_000;
    };
  };
  const manyFolders = () => Array.from({ length: 35 }, () => traced());
  const leftFolders = (rows: Array<Record<string, unknown>>) => rows.filter((row) => folderFiles(USER, row.id).length > 0).length;

  test("시간 안에 다 못 비우면 남은 것은 3시간 뒤 정리에 맡기고 탈퇴를 마친다 — 그 정리가 남은 폴더를 비운다", async () => {
    const rows = manyFolders();
    slowStorage();
    assert.equal((await leave()).status, 200);
    assert.deepEqual(fake.deletedUsers, [USER]);
    assert.ok(leftFolders(rows) > 0, "시간 예산에서 멈춘다");
    assert.ok(leftFolders(rows) < rows.length, "멈추기 전까지는 비운다");
    assert.equal(fake.tables.file_box_purges.length, 1);

    // 계정과 함께 줄은 사라지고 기록만 남는다(외래키 없음)
    fake.tables.stored_files = [];
    fake.hooks.beforeList = undefined;
    // 3시간이 지난 것으로(cron 의 `new Date()` 는 시험의 가짜 시계를 따르지 않아 기록의 시각을 당긴다)
    fake.tables.file_box_purges[0].purge_after = new Date(0).toISOString();
    assert.equal((await cleanup()).body.purgedAccounts, 1);
    assert.equal(leftFolders(rows), 0);
    assert.deepEqual(fake.tables.file_box_purges, []);
  });

  for (const code of ["XX000", "42P01"]) {
    test(`다 못 비웠는데 정리 예약 기록이 실패(${code})하면 탈퇴를 멈춘다 — 계정은 그대로`, async () => {
      manyFolders();
      slowStorage();
      fake.errors.upsert = { message: "no record", code };
      assert.equal((await leave()).status, 500);
      assert.deepEqual(fake.deletedUsers, []);
    });
  }
});

describe("/s/<토큰> — 없는 토큰으로 연 횟수 로그", () => {
  test("모양은 맞는데 줄이 없을 때만 한 줄 — 토큰은 싣지 않는다(화면 코드 확인)", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("../app/s/[token]/page.tsx", import.meta.url), "utf8");
    // 적힌 글이 고정 문자열뿐이라 토큰이 섞일 수 없다
    assert.match(source, /if \(!error && !data\) console\.log\("\[share\] unknown token opened"\);/);
  });
});
