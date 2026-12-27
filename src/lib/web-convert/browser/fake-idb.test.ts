// 가짜 IndexedDB 가 실물만큼 엄격한지(N6) — 실물이 오류를 내는 쓰임을 가짜가 눈감아 주면,
// 시험은 통과하는데 실제 브라우저에서만 깨지는 코드를 못 잡는다.
import { test } from "node:test";
import assert from "node:assert/strict";

import { installFakeIdb } from "./fake-idb.ts";
import { done, request, STORE, withDb } from "./idb.ts";

const nameOf = (err: unknown) => (err as { name?: string })?.name;

async function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("x", 2);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

test("N6: 읽기 전용 트랜잭션에서 put·delete·clear 는 ReadOnlyError", async () => {
  const idb = installFakeIdb();
  try {
    const db = await open();
    const tx = db.transaction(STORE.sessions, "readonly");
    const store = tx.objectStore(STORE.sessions);
    assert.throws(() => store.put({ id: "a" }), (err) => nameOf(err) === "ReadOnlyError");
    assert.throws(() => store.delete("a"), (err) => nameOf(err) === "ReadOnlyError");
    assert.throws(() => store.clear(), (err) => nameOf(err) === "ReadOnlyError");
    // mode 를 안 적으면 읽기 전용이다(실물과 같다)
    assert.throws(() => db.transaction(STORE.sessions).objectStore(STORE.sessions).put({ id: "a" }), (err) => nameOf(err) === "ReadOnlyError");
    await done(tx);
    assert.equal(idb.count("sessions"), 0);
  } finally {
    idb.uninstall();
  }
});

test("N6: 끝난 트랜잭션은 쓸 수 없다(oncomplete 뒤)", async () => {
  const idb = installFakeIdb();
  try {
    const db = await open();
    const tx = db.transaction(STORE.sessions, "readwrite");
    tx.objectStore(STORE.sessions).put({ id: "a" });
    await done(tx);
    assert.throws(() => tx.objectStore(STORE.sessions), (err) => nameOf(err) === "InvalidStateError");
  } finally {
    idb.uninstall();
  }
});

test("N6: 요청 사이에 IndexedDB 와 상관없는 시간(setTimeout)을 기다리면 트랜잭션이 이미 끝나 TransactionInactiveError", async () => {
  const idb = installFakeIdb();
  try {
    const db = await open();
    const tx = db.transaction(STORE.sessions, "readwrite");
    const store = tx.objectStore(STORE.sessions);
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.throws(() => store.put({ id: "a" }), (err) => nameOf(err) === "TransactionInactiveError");
    assert.equal(idb.count("sessions"), 0);
  } finally {
    idb.uninstall();
  }
});

test("N6: 요청이 끝난 직후(await request) 이어 붙이는 get → put 은 된다 — 실물도 그렇다", async () => {
  const idb = installFakeIdb();
  try {
    await withDb(async (db) => {
      const tx = db.transaction(STORE.sessions, "readwrite");
      const store = tx.objectStore(STORE.sessions);
      assert.equal(await request(store.get("a")), undefined);
      store.put({ id: "a", n: 1 });
      const again = await request(store.get("a") as IDBRequest<{ n: number }>);
      assert.equal(again.n, 1);
      store.put({ id: "a", n: 2 });
      await done(tx);
    }, undefined);
    assert.equal(idb.stores.get("sessions")!.get("a")!.n, 2);
  } finally {
    idb.uninstall();
  }
});

test("N6: 키로 쓰는 값이 없는 행은 DataError — 'undefined' 키로 저장하지 않는다", async () => {
  const idb = installFakeIdb();
  try {
    const db = await open();
    const tx = db.transaction([STORE.sessions, STORE.blobs, STORE.jobs, STORE.jobBlobs], "readwrite");
    assert.throws(() => tx.objectStore(STORE.sessions).put({ name: "키 없음" }), (err) => nameOf(err) === "DataError");
    assert.throws(() => tx.objectStore(STORE.blobs).put({ id: "a" }), (err) => nameOf(err) === "DataError");
    assert.throws(() => tx.objectStore(STORE.jobs).put({ id: null }), (err) => nameOf(err) === "DataError");
    assert.throws(() => tx.objectStore(STORE.jobBlobs).put({ key: undefined }), (err) => nameOf(err) === "DataError");
    // 키가 아닌 값(객체)·없는 키로 읽거나 지우기도 DataError
    assert.throws(() => tx.objectStore(STORE.sessions).get(undefined as unknown as string), (err) => nameOf(err) === "DataError");
    assert.throws(() => tx.objectStore(STORE.sessions).delete(undefined as unknown as string), (err) => nameOf(err) === "DataError");
    await done(tx);
    assert.deepEqual([idb.count("sessions"), idb.count("blobs"), idb.count("jobs"), idb.count("jobBlobs")], [0, 0, 0, 0]);
  } finally {
    idb.uninstall();
  }
});

test("N6: 트랜잭션에 넣지 않은 저장소를 열면 NotFoundError", async () => {
  const idb = installFakeIdb();
  try {
    const db = await open();
    const tx = db.transaction(STORE.sessions, "readwrite");
    assert.throws(() => tx.objectStore(STORE.jobs), (err) => nameOf(err) === "NotFoundError");
    await done(tx);
  } finally {
    idb.uninstall();
  }
});
