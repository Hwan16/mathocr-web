// Node 시험용 가짜 IndexedDB — session-store·job-store·idb 가 쓰는 만큼만(open·transaction·get·getAll·put·delete·clear).
// 실물처럼: 트랜잭션은 요청이 더 없으면 끝나고, 요청 사이의 await 로 이어 붙이는 코드(get → put)는 그대로 동작한다.
// 실물만큼 엄격하다(N6) — 실물이 오류를 내는 쓰임을 눈감아 주면 시험은 통과하고 실제 브라우저에서만 깨진다:
//   · readonly 트랜잭션(mode 를 안 적으면 readonly)의 put·delete·clear → ReadOnlyError
//   · 끝난 트랜잭션·이벤트 루프를 한 바퀴 돈 트랜잭션(요청 사이에 setTimeout 등을 기다림)의 요청 → TransactionInactiveError
//   · 끝난 트랜잭션에서 objectStore() → InvalidStateError, 트랜잭션에 넣지 않은 저장소 → NotFoundError
//   · keyPath 값이 없거나 키가 될 수 없는 행·키 → DataError
// 시험 밖에서는 쓰지 않는다.

type Row = Record<string, unknown>;

const KEY_PATH: Record<string, string> = { sessions: "id", blobs: "key", jobs: "id", jobBlobs: "key" };

export interface FakeIdb {
  /** 저장소 이름 → 키 → 값 */
  stores: Map<string, Map<string, Row>>;
  /** open() 이 불린 횟수 */
  opens: number;
  /** true 면 open() 이 영영 답하지 않는다(저장소가 먹통인 상황) */
  hang: boolean;
  /** true 면 open() 이 오류로 끝난다(저장소가 잠깐 안 열리는 상황 — 시크릿 모드·저장 공간 부족·다른 탭이 막음) */
  failOpen: boolean;
  /** true 면 쓰기 트랜잭션(readwrite)을 만들 때 오류가 난다(읽기는 된다 — 저장 공간 부족·다른 탭이 잠금) */
  failWrites: boolean;
  count(name: string): number;
  uninstall(): void;
}

interface FakeRequest<T> {
  result?: T;
  error?: unknown;
  onsuccess?: () => void;
  onerror?: () => void;
}

const fail = (name: string, message: string) => new DOMException(message, name);

/** 키가 될 수 있는 값(문자열·유한한 수·날짜)인지 */
const isValidKey = (key: unknown): key is string | number => (typeof key === "string" && key !== "") || (typeof key === "number" && Number.isFinite(key));

export function installFakeIdb(): FakeIdb {
  const global = globalThis as { indexedDB?: unknown };
  const previous = global.indexedDB;
  const stores = new Map<string, Map<string, Row>>(Object.keys(KEY_PATH).map((name) => [name, new Map()]));
  const fake: FakeIdb = {
    stores,
    opens: 0,
    hang: false,
    failOpen: false,
    failWrites: false,
    count: (name) => stores.get(name)?.size ?? 0,
    uninstall: () => {
      if (previous === undefined) delete global.indexedDB;
      else global.indexedDB = previous;
    },
  };

  function transaction(names: string | string[], mode: "readonly" | "readwrite" = "readonly") {
    if (mode === "readwrite" && fake.failWrites) throw fail("QuotaExceededError", "쓰기 트랜잭션을 만들 수 없다");
    const allowed = new Set(Array.isArray(names) ? names : [names]);
    let pending = 0;
    let finished = false;
    // 활성: 만든 작업이 끝나기 전, 그리고 요청 결과를 받은 직후(그 안에서 이어 붙이는 await 까지). 이벤트 루프를 한 바퀴 돌면 비활성
    let active = true;
    const deactivate = () => {
      active = false;
    };
    const tx: { oncomplete?: () => void; onerror?: () => void; onabort?: () => void; error?: unknown; objectStore: (name: string) => unknown } = {
      objectStore(name: string) {
        if (finished) throw fail("InvalidStateError", "끝난 트랜잭션에서 저장소를 열 수 없다");
        if (!allowed.has(name)) throw fail("NotFoundError", `트랜잭션에 없는 저장소: ${name}`);
        const rows = stores.get(name)!;
        const keyPath = KEY_PATH[name];
        const request = <T,>(write: boolean, run: () => T): FakeRequest<T> => {
          if (finished || !active) throw fail("TransactionInactiveError", "끝났거나 비활성인 트랜잭션에 요청했다");
          if (write && mode === "readonly") throw fail("ReadOnlyError", "읽기 전용 트랜잭션에서 쓰려 했다");
          const req: FakeRequest<T> = {};
          pending++;
          setImmediate(() => {
            active = true;
            try {
              req.result = run();
              req.onsuccess?.();
            } catch (err) {
              req.error = err;
              req.onerror?.();
            }
            pending--;
            // 결과를 받은 직후의 이어 붙이기(await 뒤의 put 등)가 끝난 뒤에 비활성이 되고, 그 뒤 끝낸다
            setImmediate(deactivate);
            setImmediate(settle);
          });
          return req;
        };
        const keyOf = (key: unknown) => {
          if (!isValidKey(key)) throw fail("DataError", `키가 될 수 없는 값: ${String(key)}`);
          return String(key);
        };
        return {
          get: (key: string) => {
            const k = keyOf(key);
            return request(false, () => structuredClone(rows.get(k)));
          },
          getAll: () => request(false, () => [...rows.values()].map((row) => structuredClone(row))),
          put: (row: Row) => {
            if (mode === "readonly") throw fail("ReadOnlyError", "읽기 전용 트랜잭션에서 쓰려 했다");
            const k = keyOf(row?.[keyPath]);
            return request(true, () => void rows.set(k, structuredClone(row)));
          },
          delete: (key: string) => {
            if (mode === "readonly") throw fail("ReadOnlyError", "읽기 전용 트랜잭션에서 쓰려 했다");
            const k = keyOf(key);
            return request(true, () => void rows.delete(k));
          },
          clear: () => request(true, () => void rows.clear()),
        };
      },
    };
    const settle = () => {
      if (finished || pending > 0) return;
      finished = true;
      active = false;
      tx.oncomplete?.();
    };
    // 만든 작업이 끝나면 비활성 — 그 전까지 같은 작업 안에서 요청을 더 만들 수 있다
    setImmediate(deactivate);
    // 요청이 하나도 없는 트랜잭션도 끝난다
    setImmediate(() => setImmediate(settle));
    return tx;
  }

  global.indexedDB = {
    open: () => {
      fake.opens++;
      const req: FakeRequest<unknown> & { onupgradeneeded?: () => void; onblocked?: () => void } = {};
      if (fake.hang) return req;
      if (fake.failOpen) {
        req.error = fail("UnknownError", "저장소를 열 수 없다");
        setImmediate(() => req.onerror?.());
        return req;
      }
      req.result = {
        close: () => {},
        objectStoreNames: { contains: () => true },
        transaction,
      };
      setImmediate(() => req.onsuccess?.());
      return req;
    },
  };
  return fake;
}
