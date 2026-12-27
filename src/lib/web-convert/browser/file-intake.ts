// 파일을 받는 쪽(홈 올리기 칸·/convert 올리기 화면)이 함께 쓰는 순수 규칙 — Node 시험으로 잠근다(file-intake.test.ts).
// 화면 조각(훅)은 components/convert/useFileIntake.ts 가 이 함수들을 불러 쓴다. 저장소·네트워크는 건드리지 않는다.

/** 파일이 들어온 길 — GA `web_upload`·`home_upload` 의 method 값 */
export type UploadMethod = "pick" | "drop" | "paste" | "camera";

/** 끌어오는 것에 '파일'이 들어 있나(글자·링크만 끌어오는 것은 건드리지 않는다) */
export function dragHasFiles(types: ArrayLike<string> | null | undefined): boolean {
  return Array.from(types ?? []).includes("Files");
}

interface ClipboardItemLike {
  kind: string;
  getAsFile(): File | null;
}

/** 붙여 넣은 것 중 파일만(캡처 이미지). 글자만 붙여 넣었으면 빈 목록 */
export function filesFromClipboard(data: { items?: ArrayLike<ClipboardItemLike> } | null | undefined): File[] {
  return Array.from(data?.items ?? [])
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter((file): file is File => !!file);
}

interface TargetLike {
  tagName?: unknown;
  isContentEditable?: unknown;
  closest?: (selector: string) => unknown;
}

/** 붙여 넣는 곳이 글을 적는 칸인가 — 입력칸·글상자·고르기 상자·contenteditable(채팅창 같은 것). 이런 곳의 붙여 넣기는 가로채지 않는다 */
export function isEditableTarget(target: unknown): boolean {
  const el = target as TargetLike | null;
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable === true) return true;
  try {
    return !!el.closest?.('[contenteditable=""],[contenteditable="true"],[role="textbox"]');
  } catch {
    return false;
  }
}

interface NavigatorLike {
  platform?: string;
  userAgent?: string;
  userAgentData?: { platform?: string };
}

/** 붙여 넣기 단축키 이름 — 맥은 ⌘, 그 밖은 Ctrl. 서버에서 그린 HTML 은 Ctrl 이고 화면이 뜬 뒤 바꾼다(hydration 불일치 없음) */
export function pasteKeyLabel(nav: NavigatorLike | null | undefined): "⌘" | "Ctrl" {
  const platform = `${nav?.userAgentData?.platform ?? ""} ${nav?.platform ?? ""}`;
  if (/mac|iphone|ipad|ipod/i.test(platform)) return "⌘";
  // platform 을 안 주는 브라우저 — 맥 사파리·크롬은 userAgent 에 Macintosh 가 있다
  if (!platform.trim() && /Macintosh|iPhone|iPad/i.test(nav?.userAgent ?? "")) return "⌘";
  return "Ctrl";
}
