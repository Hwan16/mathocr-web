// 문제 데이터 → 화면·파일함 미리보기 블록(앱 src/file_box.py build_preview 와 같은 모양).
// 화면(결과 목록)은 그림 이름(ref)을 주소(src)로 바꿔 넣고, 파일함에 보내는 것은 src 없이 만든다.

import type { Preview, PreviewBlock } from "../file-box-types.ts";
import type { WebElement, WebProblem } from "./types.ts";

export type SrcOf = (ref: string) => string | undefined;

export function previewBlocks(elements: readonly WebElement[] | undefined, srcOf?: SrcOf): PreviewBlock[] {
  const out: PreviewBlock[] = [];
  for (const el of elements ?? []) {
    switch (el?.type) {
      case "text":
        if (el.content) out.push(el.bold ? { t: "text", v: el.content, b: true } : { t: "text", v: el.content });
        break;
      case "equation":
        if (el.latex) out.push({ t: el.inline === false ? "mathd" : "math", v: el.latex });
        else if (el.content) out.push({ t: "hwp", v: el.content });
        break;
      case "image": {
        const src = srcOf?.(el.ref);
        out.push(src ? { t: "img", src } : { t: "img" });
        break;
      }
      case "line_break":
        out.push({ t: "br" });
        break;
      case "box":
        out.push({ t: "box", kind: el.kind === "bogi" ? "bogi" : "condition", items: previewBlocks(el.elements, srcOf) });
        break;
      case "table":
        out.push({ t: "table", rows: el.rows.map((row) => row.map((cell) => previewBlocks(cell, srcOf))) });
        break;
    }
  }
  return out;
}

/** 첫 문제 미리보기. 본문이 비면 null. 수식 정답은 웹에서 글자로만 보여 주므로 넣지 않는다. */
export function problemPreview(problem: WebProblem, srcOf?: SrcOf): Preview | null {
  const body = previewBlocks(problem.elements, srcOf);
  if (body.length === 0) return null;
  const choices = (problem.choices ?? []).map((c) => ({ label: c.label, items: previewBlocks(c.elements, srcOf) }));
  return {
    v: 1,
    number: problem.number || 1,
    body,
    ...(choices.length ? { choices } : {}),
    ...(problem.answer && !problem.answerLatex ? { answer: String(problem.answer).slice(0, 200) } : {}),
  };
}

/**
 * 그림 주소로 써도 되는 것만 — 이 브라우저 안에서 만든 그림(blob:, PNG·JPEG data URL).
 * 서버가 거르긴 하지만, 화면 쪽에서도 다른 주소(javascript:·원격 주소 등)는 쓰지 않는다.
 */
export function safeImageSrc(src: string | null | undefined): string | undefined {
  if (typeof src !== "string") return undefined;
  return /^blob:/i.test(src) || /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]*$/.test(src) ? src : undefined;
}

/** 문제 본문 → 보기 순서로 처음 나오는 그림 */
export function firstImageRef(problem: WebProblem): string | null {
  const lists = [problem.elements, ...(problem.choices ?? []).map((c) => c.elements)];
  for (const list of lists) {
    const image = list.find((e) => e?.type === "image");
    if (image?.type === "image") return image.ref;
  }
  return null;
}
