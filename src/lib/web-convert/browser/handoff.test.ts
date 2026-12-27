// 홈 → /convert 파일 맡기기(handoff.ts) — 한 번만 꺼내짐·2분 만료·비우기·로그아웃 때 비워짐·저장소 미사용.
// 실행: node --experimental-strip-types --test src/lib/web-convert/browser/handoff.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, test } from "node:test";

import { HANDOFF_TTL_MS, clearHandoff, hasHandoff, putHandoff, takeHandoff } from "./handoff.ts";
import { SIGNED_OUT_MESSAGE, SIGN_OUT_CHANNEL, wipeForSignOut } from "./sign-out.ts";

const file = (name: string, body = "x") => new File([body], name, { type: "application/pdf" });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// 모든 시험이 끝나면 맡긴 것을 비운다 — 로그아웃 귀(BroadcastChannel)가 열려 있으면 시험 프로세스가 끝나지 않는다
afterEach(() => clearHandoff());

describe("맡기고 꺼내기", () => {
  test("맡긴 것은 한 번만 꺼내지고, 꺼내면 비워진다", () => {
    const a = file("a.pdf");
    putHandoff([a], "pick", 1_000);
    assert.equal(hasHandoff(), true);
    const first = takeHandoff(1_500);
    assert.deepEqual(first && first.kind === "files" && [first.files, first.method], [[a], "pick"]);
    assert.equal(hasHandoff(), false);
    assert.equal(takeHandoff(1_600), null, "두 번째는 없다(같은 파일이 두 번 들어가지 않는다)");
  });

  test("맡긴 것이 없으면 null — 직접 /convert 를 연 사람은 그대로 기존 화면", () => {
    assert.equal(takeHandoff(), null);
  });

  test("맡길 때의 계정 번호가 파일과 함께 넘어간다 — 모르면 null(/convert 가 확인한 계정과 다르면 버린다)", () => {
    putHandoff([file("a.pdf")], "pick", 1_000, "account-a");
    const got = takeHandoff(1_001);
    assert.ok(got && got.kind === "files");
    assert.equal(got.account, "account-a");
    putHandoff([file("b.pdf")], "pick", 2_000);
    const anonymous = takeHandoff(2_001);
    assert.ok(anonymous && anonymous.kind === "files");
    assert.equal(anonymous.account, null, "앞에 맡긴 계정 번호가 남지 않는다");
  });

  test("앞에 맡긴 것은 새것이 대신한다(파일과 방법 모두)", () => {
    putHandoff([file("old.pdf")], "drop", 1_000);
    const fresh = file("new.png");
    putHandoff([fresh], "paste", 1_100);
    const got = takeHandoff(1_200);
    assert.ok(got && got.kind === "files");
    assert.deepEqual(got.files, [fresh]);
    assert.equal(got.method, "paste");
  });

  test("빈 목록은 맡지 않는다 — 앞에 맡긴 것도 새 맡김이 비운 것으로 본다", () => {
    putHandoff([file("a.pdf")], "pick", 1_000);
    putHandoff([], "pick", 1_100);
    assert.equal(hasHandoff(), false);
    assert.equal(takeHandoff(1_200), null);
  });

  test("사진 여러 장은 한 묶음으로 넘어가고, 넘긴 뒤 원래 배열을 고쳐도 맡긴 것은 그대로", () => {
    const shots = [file("1.png"), file("2.png"), file("3.png")];
    putHandoff(shots, "camera", 1_000);
    shots.length = 0;
    const got = takeHandoff(1_001);
    assert.ok(got && got.kind === "files");
    assert.deepEqual(got.files.map((f) => f.name), ["1.png", "2.png", "3.png"]);
    assert.equal(got.method, "camera");
  });
});

describe("2분 만료", () => {
  test("정확히 2분까지는 유효, 1ms 넘으면 expired 를 돌려주고 비워진다", () => {
    assert.equal(HANDOFF_TTL_MS, 120_000);
    putHandoff([file("a.pdf")], "pick", 10_000);
    assert.equal(takeHandoff(10_000 + HANDOFF_TTL_MS)?.kind, "files");

    putHandoff([file("a.pdf")], "pick", 10_000);
    assert.deepEqual(takeHandoff(10_000 + HANDOFF_TTL_MS + 1), { kind: "expired" });
    assert.equal(takeHandoff(10_000 + HANDOFF_TTL_MS + 2), null, "만료를 한 번 알린 뒤에는 없다");
    assert.equal(hasHandoff(), false);
  });

  test("시계가 뒤로 갔으면(맡긴 시각이 지금보다 뒤) 믿지 않고 다시 고르게 한다", () => {
    putHandoff([file("a.pdf")], "pick", 50_000);
    assert.deepEqual(takeHandoff(49_000), { kind: "expired" });
  });
});

describe("비우기", () => {
  test("clearHandoff 는 맡긴 것을 지운다(꺼낼 것이 없다)", () => {
    putHandoff([file("a.pdf")], "pick", 1_000);
    clearHandoff();
    assert.equal(takeHandoff(1_001), null);
    clearHandoff(); // 비어 있을 때 불러도 무해
  });
});

describe("로그아웃 신호가 오면 비워진다", () => {
  test("다른 탭의 로그아웃(BroadcastChannel)이 오면 맡긴 파일을 버린다", async () => {
    putHandoff([file("a.pdf")], "drop", Date.now());
    const channel = new BroadcastChannel(SIGN_OUT_CHANNEL);
    try {
      channel.postMessage(SIGNED_OUT_MESSAGE);
      await sleep(50);
    } finally {
      channel.close();
    }
    assert.equal(hasHandoff(), false, "로그아웃 신호에도 맡긴 파일이 남았다");
    assert.equal(takeHandoff(), null);
  });

  test("실제 로그아웃 정리(wipeForSignOut)가 알리는 신호로도 비워진다", async () => {
    putHandoff([file("a.pdf")], "pick", Date.now());
    await wipeForSignOut({
      clear: async () => true,
      storage: () => null,
      forgetTab: () => {},
      announce: () => {
        const channel = new BroadcastChannel(SIGN_OUT_CHANNEL);
        channel.postMessage(SIGNED_OUT_MESSAGE);
        channel.close();
      },
    });
    await sleep(50);
    assert.equal(hasHandoff(), false);
  });

  test("로그아웃 신호와 무관한 메시지에는 그대로 둔다", async () => {
    putHandoff([file("a.pdf")], "pick", Date.now());
    const channel = new BroadcastChannel(SIGN_OUT_CHANNEL);
    try {
      channel.postMessage("something-else");
      await sleep(50);
    } finally {
      channel.close();
    }
    assert.equal(hasHandoff(), true);
  });

  test("꺼낸 뒤에는 로그아웃 귀가 닫힌다(신호가 와도 아무 일 없고, 시험 프로세스도 끝난다)", async () => {
    putHandoff([file("a.pdf")], "pick", Date.now());
    takeHandoff();
    const channel = new BroadcastChannel(SIGN_OUT_CHANNEL);
    try {
      channel.postMessage(SIGNED_OUT_MESSAGE);
      await sleep(30);
    } finally {
      channel.close();
    }
    assert.equal(hasHandoff(), false);
  });
});

describe("저장소를 쓰지 않는다", () => {
  test("맡기기·꺼내기·비우기를 하는 동안 IndexedDB·localStorage·sessionStorage·쿠키에 한 번도 닿지 않는다", () => {
    const touched: string[] = [];
    const names = ["indexedDB", "localStorage", "sessionStorage"] as const;
    const saved = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
    for (const name of names) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        get() {
          touched.push(name);
          return undefined;
        },
      });
    }
    try {
      putHandoff([file("a.pdf")], "pick", 1_000);
      takeHandoff(1_001);
      putHandoff([file("b.pdf")], "paste", 2_000);
      clearHandoff();
      putHandoff([file("c.pdf")], "drop", 3_000);
      takeHandoff(3_000 + HANDOFF_TTL_MS + 1);
    } finally {
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete (globalThis as Record<string, unknown>)[name];
      }
    }
    assert.deepEqual(touched, []);
  });

  test("소스에도 저장소 이름이 없다(주석 제외)", () => {
    const source = readFileSync(new URL("./handoff.ts", import.meta.url), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(source, /indexedDB|localStorage|sessionStorage|document\.cookie|idb\.ts/);
  });
});
