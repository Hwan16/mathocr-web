// 파일 받는 쪽의 순수 규칙(file-intake.ts) — 끌어오는 것이 파일인가·붙여 넣은 파일·입력칸 판별·맥 단축키 표기.
// 실행: node --experimental-strip-types --test src/lib/web-convert/browser/file-intake.test.ts
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { dragHasFiles, filesFromClipboard, isEditableTarget, pasteKeyLabel } from "./file-intake.ts";

describe("끌어오는 것이 파일인가", () => {
  test("Files 가 있을 때만 — 글자·링크만 끌어오는 것은 건드리지 않는다", () => {
    assert.equal(dragHasFiles(["Files"]), true);
    assert.equal(dragHasFiles(["text/plain", "Files"]), true);
    assert.equal(dragHasFiles(["text/plain", "text/uri-list"]), false);
    assert.equal(dragHasFiles([]), false);
    assert.equal(dragHasFiles(null), false);
    assert.equal(dragHasFiles(undefined), false);
  });
});

describe("붙여 넣은 파일", () => {
  const png = new File(["p"], "shot.png", { type: "image/png" });
  test("파일 항목만 꺼낸다", () => {
    const data = {
      items: [
        { kind: "string", getAsFile: () => null },
        { kind: "file", getAsFile: () => png },
      ],
    };
    assert.deepEqual(filesFromClipboard(data), [png]);
  });

  test("E9: 글자만 붙여 넣으면 빈 목록 — 가로채지 않는다", () => {
    assert.deepEqual(filesFromClipboard({ items: [{ kind: "string", getAsFile: () => null }] }), []);
    assert.deepEqual(filesFromClipboard({ items: [] }), []);
    assert.deepEqual(filesFromClipboard(null), []);
    assert.deepEqual(filesFromClipboard(undefined), []);
  });

  test("파일 항목인데 꺼낼 수 없으면(null) 건너뛴다", () => {
    assert.deepEqual(filesFromClipboard({ items: [{ kind: "file", getAsFile: () => null }] }), []);
  });
});

describe("E9: 글을 적는 칸이면 방해하지 않는다", () => {
  test("input·textarea·select 와 contenteditable(채팅창 같은 것)", () => {
    assert.equal(isEditableTarget({ tagName: "INPUT" }), true);
    assert.equal(isEditableTarget({ tagName: "textarea" }), true);
    assert.equal(isEditableTarget({ tagName: "SELECT" }), true);
    assert.equal(isEditableTarget({ tagName: "DIV", isContentEditable: true }), true);
    assert.equal(isEditableTarget({ tagName: "SPAN", isContentEditable: false, closest: (s: string) => (s.includes("contenteditable") ? {} : null) }), true, "contenteditable 안쪽 자식");
    assert.equal(isEditableTarget({ tagName: "DIV", closest: (s: string) => (s.includes('role="textbox"') ? {} : null) }), true);
  });

  test("일반 요소·문서·알 수 없는 것은 입력칸이 아니다", () => {
    assert.equal(isEditableTarget({ tagName: "BODY", isContentEditable: false, closest: () => null }), false);
    assert.equal(isEditableTarget({ tagName: "BUTTON" }), false);
    assert.equal(isEditableTarget(null), false);
    assert.equal(isEditableTarget(undefined), false);
    assert.equal(isEditableTarget({}), false);
    assert.equal(isEditableTarget("INPUT"), false);
  });

  test("closest 가 던져도(이상한 노드) 입력칸이 아니라고 본다", () => {
    assert.equal(
      isEditableTarget({
        tagName: "DIV",
        closest: () => {
          throw new Error("x");
        },
      }),
      false,
    );
  });
});

describe("§3-6 맥에서는 ⌘ + V", () => {
  test("맥·아이폰·아이패드는 ⌘, 윈도우·리눅스는 Ctrl", () => {
    assert.equal(pasteKeyLabel({ platform: "MacIntel" }), "⌘");
    assert.equal(pasteKeyLabel({ userAgentData: { platform: "macOS" } }), "⌘");
    assert.equal(pasteKeyLabel({ platform: "iPad" }), "⌘");
    assert.equal(pasteKeyLabel({ platform: "Win32" }), "Ctrl");
    assert.equal(pasteKeyLabel({ userAgentData: { platform: "Windows" }, platform: "Win32" }), "Ctrl");
    assert.equal(pasteKeyLabel({ platform: "Linux x86_64" }), "Ctrl");
  });

  test("platform 을 안 주는 브라우저는 userAgent 로 본다. 아무것도 모르면 Ctrl(서버 HTML 과 같다)", () => {
    assert.equal(pasteKeyLabel({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" }), "⌘");
    assert.equal(pasteKeyLabel({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" }), "Ctrl");
    assert.equal(pasteKeyLabel({}), "Ctrl");
    assert.equal(pasteKeyLabel(null), "Ctrl");
    assert.equal(pasteKeyLabel(undefined), "Ctrl");
  });
});
