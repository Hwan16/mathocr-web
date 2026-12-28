// 내 파일함에 첫 보관(설계서 §2-8) — 앱과 같은 길: POST /api/files → 서명 주소에 올림 → /complete.
// 정답을 고친 판으로 바꾸는 것은 휴대폰 결과 화면만 한다 — 같은 줄의 파일만 갈아 끼운다(replaceInFileBox).

import type { Preview } from "../../file-box-types.ts";
import { HWPX_MIME } from "./assemble.ts";
import { context2d, createCanvas, fillWhite, releaseCanvas } from "./canvas.ts";
import { bytesToBase64 } from "./fingerprint.ts";

/** 서버 한도 400KB 보다 조금 아래(앱과 같음) */
const THUMBNAIL_MAX_BYTES = 380 * 1024;

/** 파일함 미리보기 그림 — 흰 바탕, 긴 변 520→400→300 의 PNG(base64). 못 만들면 null. */
export async function thumbnailPng(bytes: Uint8Array): Promise<string | null> {
  const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/png" }));
  try {
    for (const side of [520, 400, 300]) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const canvas = createCanvas(bitmap.width * scale, bitmap.height * scale);
      const ctx = context2d(canvas);
      fillWhite(ctx, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      releaseCanvas(canvas);
      if (blob && blob.size <= THUMBNAIL_MAX_BYTES) return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
    }
    return null;
  } finally {
    bitmap.close();
  }
}

export interface BoxSaveInput {
  fileName: string;
  bytes: Uint8Array;
  conversionId: string | null;
  problemCount: number;
  figureCount: number;
  preview: Preview | null;
  /** 미리보기 그림(base64 PNG) */
  previewImage: string | null;
  /** 지난번에 올리다 끝을 확인하지 못한 줄 — 먼저 마저 끝내 본다(두 번 보관 막기) */
  pendingId?: string | null;
}

export type BoxResult =
  | { status: "saved"; id: string; expiresAt: string }
  | { status: "disabled" }
  | { status: "needs_choice" }
  /**
   * pendingId: 줄은 만들어졌고 올리기·마감 중에 끊긴 경우 그 줄 번호.
   * null = 쥐고 있던 줄이 서버에서 '그 줄로는 못 끝낸다'고 해서 버려졌고 새 줄도 못 만들었다(죽은 줄을 계속 쥐지 않게).
   * 없음(undefined) = 이번 일로 줄 번호가 달라진 것이 없다(쥐고 있던 줄이 있으면 그대로 쥔다).
   */
  | { status: "failed"; pendingId?: string | null }
  /**
   * 서버가 이 변환은 이 계정의 것이 아니라며 줄 만들기를 거절했다(403 conversion_not_owned) — 다시 해도 같다.
   * 일시 오류(failed)와 달리 '끝난 실패'라 다시 시도를 권하지 않는다(파일 받기는 그대로 된다).
   */
  | { status: "rejected" };

async function postJson(path: string, body: unknown, method = "POST"): Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> {
  const res = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data: unknown = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, body: data && typeof data === "object" ? (data as Record<string, unknown>) : {} };
}

/**
 * 그 줄로는 끝낼 수 없다는 서버의 답 — 400(잘못된 번호)·404(없거나 지워짐)·409(올린 파일을 확인 못 함)·422(한글 파일 아님).
 * 이때만 새 줄로 처음부터 올린다. 일시 오류(5xx·429·401 등)는 그 줄이 멀쩡할 수 있어 새로 만들면 같은 결과가 두 번 보관된다.
 */
const ROW_UNUSABLE = new Set([400, 404, 409, 422]);

/** POST /api/files 의 거절 코드 — 웹이 보낸 변환 번호가 이 계정의 변환이 아니다(서버 route.ts 와 같은 글자) */
const CONVERSION_NOT_OWNED = "conversion_not_owned";

type Completion = { kind: "done"; expiresAt: string } | { kind: "unusable" } | { kind: "retry" };

/** 보관 마감. 이미 마감된 줄이면 서버가 그대로 성공을 준다. */
async function completeUpload(id: string, input: BoxSaveInput): Promise<Completion> {
  const complete = await postJson(`/api/files/${encodeURIComponent(id)}/complete`, {
    preview: input.preview,
    preview_image: input.previewImage,
  });
  if (!complete.ok) return ROW_UNUSABLE.has(complete.status) ? { kind: "unusable" } : { kind: "retry" };
  const expiresAt = complete.body.expires_at;
  return { kind: "done", expiresAt: typeof expiresAt === "string" ? expiresAt : "" };
}

export async function saveToFileBox(input: BoxSaveInput): Promise<BoxResult> {
  let created: string | undefined;
  /** 쥐고 있던 줄을 서버가 '못 끝낸다'고 해서 버렸는지 — 그 뒤 새 줄 만들기가 실패해도 죽은 줄 번호를 다시 쥐지 않는다(N13) */
  let abandoned = false;
  const failed = (): BoxResult => (abandoned ? { status: "failed", pendingId: null } : { status: "failed" });
  try {
    // 지난번 업로드가 실은 다 올라갔을 수 있다(응답만 못 받음). 그 줄로는 못 끝낸다고 서버가 말할 때만 새로 올린다
    if (input.pendingId) {
      const done = await completeUpload(input.pendingId, input);
      if (done.kind === "done") return { status: "saved", id: input.pendingId, expiresAt: done.expiresAt };
      if (done.kind === "retry") return { status: "failed", pendingId: input.pendingId };
      abandoned = true;
    }
    const start = await postJson("/api/files", {
      file_name: input.fileName,
      size_bytes: input.bytes.byteLength,
      problem_count: input.problemCount,
      solution_count: 0,
      figure_count: input.figureCount,
      conversion_id: input.conversionId,
      app_version: "web",
    });
    if (!start.ok) {
      // 서버가 '남의 변환 번호'라며 거절 — 끝난 실패. 쥐고 있던 줄은 이미 못 끝내는 줄이라 되돌려 줄 것이 없다(abandoned)
      if (start.status === 403 && start.body.code === CONVERSION_NOT_OWNED) return { status: "rejected" };
      return failed();
    }
    const { enabled, needs_choice, id, upload_url, expires_at } = start.body;
    if (enabled === false) return { status: "disabled" };
    if (needs_choice === true) return { status: "needs_choice" };
    if (typeof id !== "string" || typeof upload_url !== "string") return failed();
    created = id;

    const put = await fetch(upload_url, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream", "x-upsert": "false" },
      body: new Blob([input.bytes as Uint8Array<ArrayBuffer>], { type: HWPX_MIME }),
    });
    if (!put.ok) return { status: "failed", pendingId: id };

    const done = await completeUpload(id, input);
    if (done.kind !== "done") return { status: "failed", pendingId: id };
    return { status: "saved", id, expiresAt: done.expiresAt || (typeof expires_at === "string" ? expires_at : "") };
  } catch (err) {
    console.warn("[web-convert] 파일함 보관 실패", err);
    // 네트워크가 끊겨도 쥐고 있던 줄은 잃지 않는다(다음에 그 줄부터 마저 끝낸다)
    const pending = created ?? (abandoned ? undefined : input.pendingId) ?? undefined;
    return pending ? { status: "failed", pendingId: pending } : failed();
  }
}

/** 보관할지 정하기(기존 회원에게 한 번 묻는 답) */
export async function setFileBoxChoice(enabled: boolean): Promise<boolean> {
  try {
    return (await postJson("/api/files/settings", { enabled }, "PATCH")).ok;
  } catch {
    return false;
  }
}

/** replaced: 갈아 끼움 · shared: 받기 링크가 켜진 줄이라 바꾸지 않음 · busy: 다른 요청이 바꾸는 중 */
export type ReplaceOutcome = "replaced" | "shared" | "busy" | "failed";

/** 같은 줄의 파일만 갈아 끼운다(휴대폰 결과 화면, 정답을 고쳤을 때). 줄 번호·링크·기한은 그대로 */
export async function replaceInFileBox(fileId: string, bytes: Uint8Array): Promise<ReplaceOutcome> {
  try {
    const res = await fetch(`/api/files/${encodeURIComponent(fileId)}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: new Blob([bytes as Uint8Array<ArrayBuffer>]),
    });
    if (res.ok) return "replaced";
    if (res.status !== 409) return "failed";
    const data = (await res.json().catch(() => null)) as { code?: unknown } | null;
    return data?.code === "already_shared" ? "shared" : data?.code === "busy" ? "busy" : "failed";
  } catch (err) {
    console.warn("[web-convert] 파일함 파일 바꾸기 실패", err);
    return "failed";
  }
}

/** auth: 로그인이 풀림 · gone: 그 줄이 없거나 만료 · retry: 잠깐 뒤 다시 하면 될 수 있음 */
export type ShareReply =
  | { kind: "ok"; url: string; expiresAt: string; active: boolean }
  | { kind: "auth" }
  | { kind: "gone" }
  | { kind: "retry" };

/**
 * 받기 링크 — prepare: 저장하지 않고 주소만 미리 받는다 · enable: 켠다.
 * 켜기는 keepalive 로 보낸다 — 바로 다음에 카카오톡 앱으로 넘어가 화면이 가려져도 요청이 나가게.
 */
export async function requestShareLink(fileId: string, mode: "prepare" | "enable"): Promise<ShareReply> {
  try {
    const res = await fetch(`/api/files/${encodeURIComponent(fileId)}/share`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(mode === "prepare" ? { prepare: true } : {}),
      ...(mode === "enable" ? { keepalive: true } : {}),
    });
    if (res.status === 401) return { kind: "auth" };
    if ([400, 403, 404, 410].includes(res.status)) return { kind: "gone" };
    const data = (await res.json().catch(() => null)) as { url?: unknown; expires_at?: unknown; active?: unknown } | null;
    if (!res.ok || typeof data?.url !== "string") return { kind: "retry" };
    // active 칸이 없는 답은 미리 받기를 모르는 옛 서버 — 그 요청으로 이미 켜졌다
    const active = mode === "enable" || data.active !== false;
    return { kind: "ok", url: data.url, expiresAt: typeof data.expires_at === "string" ? data.expires_at : "", active };
  } catch {
    return { kind: "retry" };
  }
}

/** 카카오톡으로 보낼 받기 링크(PC — 누르면 켜고 주소를 받는다) */
export async function shareLinkFor(fileId: string): Promise<{ url: string; expiresAt: string } | null> {
  try {
    const res = await postJson(`/api/files/${encodeURIComponent(fileId)}/share`, {});
    const { url, expires_at } = res.body;
    return res.ok && typeof url === "string" ? { url, expiresAt: typeof expires_at === "string" ? expires_at : "" } : null;
  } catch {
    return null;
  }
}

/** 보관된 파일의 1분짜리 받기 주소(앱 안 브라우저처럼 blob 받기가 안 되는 곳용) */
export async function downloadUrlFor(fileId: string): Promise<string | null> {
  try {
    const res = await fetch(`/api/files/${encodeURIComponent(fileId)}/download`, { cache: "no-store" });
    const data = (await res.json().catch(() => null)) as { url?: unknown } | null;
    return res.ok && typeof data?.url === "string" ? data.url : null;
  } catch {
    return null;
  }
}
