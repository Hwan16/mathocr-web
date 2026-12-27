"use client";

// 파일 받기 — 창 어디에 놓아도 받고(끌어 놓기), 캡처 이미지를 붙여 넣어도(Ctrl/⌘+V) 받는 창 전체 이벤트를 한 곳에 모은 공용 훅.
// /convert 올리기 화면(UploadDrop)과 홈 첫 화면 올리기 칸이 함께 쓴다 — 홈이 UploadDrop 을 그대로 가져오면 무료 안내 같은 /convert 문구까지 딸려 오므로 따로 뺐다.
// 이 화면이 듣는 동안에는 브라우저가 파일을 열어 버리지 않게 막는다(dragover·drop 의 기본 동작).
// 판별 규칙(파일인가·붙여 넣은 파일·입력칸·맥 단축키)은 lib/web-convert/browser/file-intake.ts 에 있고 Node 시험으로 잠겨 있다.

import { useEffect, useRef, useState } from "react";
import {
  dragHasFiles,
  filesFromClipboard,
  isEditableTarget,
  pasteKeyLabel,
  type UploadMethod,
} from "@/lib/web-convert/browser/file-intake";

export type { UploadMethod };

export interface FileIntakeOptions {
  onFiles: (files: File[], method: "drop" | "paste") => void;
  /** false 면 창 이벤트를 아예 듣지 않는다(홈: 다운로드 안내 창이 떠 있을 때) */
  enabled?: boolean;
  /** true 면 놓거나 붙여 넣은 파일을 받지 않는다 — 브라우저가 파일을 열어 버리지 않게 삼키기만 한다(올리는 중·넘어가는 중) */
  busy?: boolean;
  /** true 면 붙여 넣는 곳이 입력칸·채팅창이면 건드리지 않는다(홈). /convert 는 지금 동작 그대로 */
  skipEditable?: boolean;
  /** 파일을 끌어오기 시작했을 때(홈: /convert 코드 미리 받기) */
  onDragStart?: () => void;
}

/** 돌려주는 dragging: 파일을 끌어오는 중이라 칸을 강조해야 하는가 */
export function useFileIntake({ onFiles, enabled = true, busy = false, skipEditable = false, onDragStart }: FileIntakeOptions): { dragging: boolean } {
  const [dragging, setDragging] = useState(false);
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const onDragStartRef = useRef(onDragStart);
  onDragStartRef.current = onDragStart;

  useEffect(() => {
    if (!enabled) {
      setDragging(false);
      return;
    }
    let depth = 0;
    const hasFiles = (e: DragEvent) => dragHasFiles(e.dataTransfer?.types);
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (depth === 0) onDragStartRef.current?.();
      depth++;
      setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length > 0 && !busyRef.current) onFilesRef.current(files, "drop");
    };
    const paste = (e: ClipboardEvent) => {
      // 입력칸·채팅창에 붙여 넣는 것은 방해하지 않는다(파일이 있어도 건드리지 않는다)
      if (skipEditable && isEditableTarget(e.target)) return;
      const files = filesFromClipboard(e.clipboardData);
      if (files.length > 0 && !busyRef.current) {
        e.preventDefault();
        onFilesRef.current(files, "paste");
      }
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      window.removeEventListener("paste", paste);
    };
  }, [enabled, skipEditable]);

  return { dragging };
}

/**
 * 붙여 넣기 단축키 이름. 서버가 그린 HTML 은 'Ctrl' 이고, 화면이 뜬 뒤 맥이면 '⌘' 로 바뀐다(처음 그릴 때는 서버와 같아 hydration 불일치가 없다).
 * 동작은 paste 이벤트라 어느 키든 그대로다.
 */
export function usePasteKeyLabel(): "⌘" | "Ctrl" {
  const [label, setLabel] = useState<"⌘" | "Ctrl">("Ctrl");
  useEffect(() => {
    setLabel(pasteKeyLabel(navigator as Parameters<typeof pasteKeyLabel>[0]));
  }, []);
  return label;
}
