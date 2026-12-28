// 내 파일함(D-054) — 서버 공용 규칙. 마이그레이션 0030_file_box.sql 과 짝.
//
// 보관: 결과 한글 파일만, 변환일(한국 날짜) + 30일째 23:59:59(KST)까지. 만료되면 cron이
// 파일·미리보기 그림을 지우고, 만료 30일 뒤에는 목록 줄(행)도 지운다.
// 미리보기: 변환 때 이미 인식한 첫 문제만(앱이 만든 블록 목록 + 그림이 있으면 작은 PNG).
import { createHmac, randomBytes } from "node:crypto";
import type { Preview, PreviewBlock } from "./file-box-types";

export type { Preview, PreviewBlock };

export const FILE_BOX_BUCKET = "file-box";
export const KEEP_DAYS = 30;
export const LIST_GRACE_DAYS = 30; // 만료 뒤 목록에 남겨 두는 기간
export const MAX_FILE_BYTES = 50 * 1024 * 1024; // 버킷 file_size_limit 과 같게
export const MAX_PREVIEW_IMAGE_BYTES = 400 * 1024;
export const MAX_PREVIEW_JSON_CHARS = 64 * 1024;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 변환일(한국 날짜) + 30일째 23:59:59.999 KST 를 UTC 시각으로. 예: 10/06 변환 → 11/05 밤. */
export function computeExpiresAt(created: Date): Date {
  const kst = new Date(created.getTime() + KST_OFFSET_MS);
  const endKstAsUtc = Date.UTC(
    kst.getUTCFullYear(),
    kst.getUTCMonth(),
    kst.getUTCDate() + KEEP_DAYS,
    23,
    59,
    59,
    999
  );
  return new Date(endKstAsUtc - KST_OFFSET_MS);
}

/** 만료 뒤 목록에서도 지우는 기준 시각(이보다 먼저 만료된 행을 지운다). */
export function listRemovalCutoff(now: Date): Date {
  return new Date(now.getTime() - LIST_GRACE_DAYS * DAY_MS);
}

export function isExpired(expiresAt: string | Date, now = new Date()): boolean {
  return new Date(expiresAt).getTime() < now.getTime();
}

/** 서명 업로드 URL 유효 시간(Supabase 고정 2시간) + 여유. 이 안에 지운 파일은 행을 남겨 cron 이 다시 지운다. */
export const UPLOAD_URL_GRACE_MS = 3 * 60 * 60 * 1000;

/** Storage remove 는 요청당 1,000개까지 — 나눠서 지우고 하나라도 실패하면 오류를 돌려준다. */
export async function removeInChunks(
  storage: { remove(paths: string[]): Promise<{ error: { message: string } | null }> },
  paths: string[]
): Promise<string | null> {
  for (let i = 0; i < paths.length; i += 1000) {
    const { error } = await storage.remove(paths.slice(i, i + 1000));
    if (error) return error.message;
  }
  return null;
}

// ── 갈아 끼운 흔적이 있는 줄 ──
// 파일을 갈아 끼우는 통로(PUT /api/files/[id]/content)를 거친 줄의 폴더에는 정해진 두 경로 말고도 파일이 있을 수 있다
// (옛 파일 지우기 실패·올리다 끊긴 조각·첫 보관의 업로드 주소로 다시 올라온 file.hwp). 지울 때 폴더째 지운다.

/** 흔적 칸 — 지우는 곳은 replaced_at · pending_nonce · pending_upload_at 을 함께 읽는다 */
export interface ReplaceTrace {
  replaced_at?: string | null;
  pending_nonce?: string | null;
  pending_upload_at?: string | null;
}
export const hasReplaceTrace = (row: ReplaceTrace): boolean => !!(row.replaced_at || row.pending_nonce || row.pending_upload_at);

type FolderStorage = {
  list(prefix: string, options: { limit: number }): Promise<{ data: { name: string }[] | null; error: { message: string } | null }>;
  remove(paths: string[]): Promise<{ error: { message: string } | null }>;
};

/** 폴더 안의 파일을 모두 지운다(한 번에 1,000개씩 — 기본 100개에서 잘리지 않게). 실패하면 오류 글, 다 지웠으면 null */
export async function emptyFolder(storage: FolderStorage, folder: string): Promise<string | null> {
  for (let round = 0; round < 10; round++) {
    const { data, error } = await storage.list(folder, { limit: 1000 });
    if (error) return error.message;
    if (!data?.length) return null;
    const failed = await removeInChunks(storage, data.map((object) => `${folder}/${object.name}`));
    if (failed) return failed;
    if (data.length < 1000) return null;
  }
  return "folder not emptied";
}

/** 서명 URL 에 받을 이름을 안전하게 붙인다(SDK 의 download 옵션은 이름을 인코딩하지 않아 &·# 에서 잘린다). */
export function withDownloadName(signedUrl: string, fileName: string): string {
  const u = new URL(signedUrl);
  u.searchParams.set("download", fileName);
  return u.toString();
}

/** 표가 아직 없음(0030 미적용) — 탈퇴 등에서 이 경우만 건너뛴다. */
export function isMissingTableError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  return err.code === "42P01" || err.code === "PGRST205" || /stored_files/.test(err.message ?? "") && /exist|find/i.test(err.message ?? "");
}

/** 첫 보관이 올리는 객체 이름(= stored_files.object_name 기본값) */
export const FIRST_OBJECT_NAME = "file.hwp";
// 0031 의 stored_files_object_name_check 와 같은 모양 — 이 밖의 이름으로는 저장소 경로를 만들지 않는다
const OBJECT_NAME = /^(file|pending-[0-9a-f]{32})\.hwp$/;
export const isObjectName = (name: unknown): name is string => typeof name === "string" && OBJECT_NAME.test(name);
/** 갈아 끼우려고 새로 올리는 파일의 이름(nonce = 32자리 16진수) */
export const pendingObjectName = (nonce: string) => `pending-${nonce}.hwp`;

export function filePath(userId: string, fileId: string, objectName: string = FIRST_OBJECT_NAME): string {
  if (!isObjectName(objectName)) throw new Error("bad file box object name");
  return `${userId}/${fileId}/${objectName}`;
}

export function previewImagePath(userId: string, fileId: string): string {
  return `${userId}/${fileId}/preview.png`;
}

/** 카톡 '받기 링크' 토큰 — 192비트 무작위, 주소에 바로 쓸 수 있는 문자만. */
export function newShareToken(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * 줄 번호에서 정해지는 받기 링크 토큰 — 저장하지 않고도 주소를 미리 알 수 있게(웹이 누르는 순간 바로 보낼 수 있게).
 * 비밀은 서버에만 있어 줄 번호를 알아도 토큰은 만들 수 없다. 저장(=켜기)하기 전까지 이 주소는 아무것도 열지 않는다.
 */
export function shareTokenFor(fileId: string, secret: string): string {
  return createHmac("sha256", secret).update(`file-share:v1:${fileId}`).digest().subarray(0, 24).toString("base64url");
}

export function isShareToken(raw: string): boolean {
  return /^[A-Za-z0-9_-]{32}$/.test(raw);
}

/** 이름이 점·공백뿐이거나 정리하면 비어 쓸 수 없을 때의 이름 — 웹 exam-name.ts 의 DEFAULT_EXAM_NAME 과 같다 */
const DEFAULT_FILE_STEM = "시험지";
/** 확장자까지 합친 이름 길이 한도(UTF-16 코드 단위) */
const MAX_FILE_NAME_UNITS = 120;
/** Windows 예약 이름(점 뒤에 확장자가 붙어도 예약) — 웹 exam-name.ts 의 RESERVED 와 같은 규칙 */
const RESERVED_FILE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** UTF-16 코드 단위가 max 를 넘지 않게 코드 포인트 단위로 자른다(그림 문자 한가운데를 가르지 않는다) */
function cutUnits(text: string, max: number): string {
  let units = 0;
  let out = "";
  for (const ch of text) {
    if (units + ch.length > max) break;
    units += ch.length;
    out += ch;
  }
  return out;
}

/** 받을 때 쓰는 파일 이름 — 경로·제어 문자를 빼고 길이를 줄이고 확장자를 보장한다. */
export function sanitizeFileName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // 글자 방향을 뒤집는 제어문자(U+202A–202E, U+2066–2069, 방향 표시 U+200E·U+200F·U+061C)는
  // 이름을 다른 확장자처럼 보이게 꾸밀 수 있어 뺀다(소스에는 눈에 안 보이는 글자를 그대로 두지 않는다 — 이스케이프)
  const cleaned = raw
    .replace(/[\u{202a}-\u{202e}\u{2066}-\u{2069}\u{200e}\u{200f}\u{061c}]/gu, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  const hasExt = /\.hwpx?$/i.test(cleaned);
  const ext = hasExt ? (cleaned.match(/\.hwpx?$/i)?.[0] ?? ".hwp") : ".hwp";
  let stem = hasExt ? cleaned.slice(0, -ext.length) : cleaned;
  // 길이는 코드 포인트 경계에서(확장자 몫을 빼고). 자르다 남은 글자 이음(ZWJ)·끝의 점·공백은 뗀다 — Windows 는 이름 끝의 점·공백을 지운다
  stem = cutUnits(stem, MAX_FILE_NAME_UNITS - ext.length)
    .replace(/\u{200d}+$/u, "")
    .replace(/[.\s]+$/u, "");
  // 점·공백뿐이던 이름("...", ".hwp")은 기본 이름으로
  if (!stem) stem = DEFAULT_FILE_STEM;
  const dot = stem.indexOf(".");
  const base = dot < 0 ? stem : stem.slice(0, dot);
  if (RESERVED_FILE_NAME.test(base.trimEnd())) stem = `${base}_${dot < 0 ? "" : stem.slice(dot)}`;
  return stem + ext;
}

// ── 웹 변환 번호 연결(A3b) ──
/** 웹 변환 화면이 파일함에 보관할 때 app_version 에 넣는 값(앱은 앱 버전을 넣는다) */
export const WEB_APP_VERSION = "web";
/** 표준 UUID 모양(8-4-4-4-12 16진수) — 36자 하이픈 덩어리 같은 값이 DB 조회 오류(503)로 가지 않게 */
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 주소의 줄 번호 — 표준 모양일 때만, 소문자로. 저장소 폴더 이름은 대소문자를 가리므로 DB 가 돌려주는 모양에 맞춘다 */
export function rowIdFrom(raw: string): string | null {
  return UUID_SHAPE.test(raw) ? raw.toLowerCase() : null;
}

/** 요청의 변환 번호 — 모양이 맞을 때만 돌려준다(내 변환인지 DB 에서 확인할 대상) */
export function wellFormedConversionId(raw: unknown): string | null {
  return typeof raw === "string" && UUID_SHAPE.test(raw) ? raw : null;
}

export type ConversionLink =
  /** 이 번호로 잇는다(null = 이음 없이 보관) */
  | { action: "link"; conversionId: string | null }
  /** 웹이 보낸 변환 번호가 이 계정의 변환이 아니다 — 거절(403 conversion_not_owned) */
  | { action: "reject" }
  /** 웹인데 내 변환인지 확인하지 못했다(DB 오류) — 일시 오류로 다시 시도 */
  | { action: "retry" };

/**
 * 파일함 보관을 시작할 때 변환 이력과 잇는 규칙. ownedId: 이 계정의 변환 중 그 번호가 있으면 그 번호(없으면 null).
 *  · 웹 + 모양이 맞는 번호 + 내 변환이 아님 → 거절. 예전에는 조용히 이음 없이 보관해 '다른 계정의 변환 번호로 보관 시도'가 흔적 없이 지나갔다.
 *  · 앱·번호 없음·모양이 틀림 → 예전 그대로(남의 번호를 붙이지는 않고, 이음 없이 보관한다).
 */
export function decideConversionLink(input: {
  appVersion: unknown;
  conversionId: unknown;
  ownedId: string | null;
  lookupFailed: boolean;
}): ConversionLink {
  const wanted = wellFormedConversionId(input.conversionId);
  if (wanted === null) return { action: "link", conversionId: null };
  const web = input.appVersion === WEB_APP_VERSION;
  if (input.lookupFailed) return web ? { action: "retry" } : { action: "link", conversionId: null };
  if (input.ownedId !== null) return { action: "link", conversionId: input.ownedId };
  return web ? { action: "reject" } : { action: "link", conversionId: null };
}

export function toCount(raw: unknown, max = 10_000): number {
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0
    ? Math.min(Math.floor(raw), max)
    : 0;
}

// ── 첫 문제 미리보기 블록 ──
// 앱(src/file_box.py build_preview)이 만든다. 웹은 text 는 글자로, math 는 temml(MathML)로 그린다.
// 모양 정의는 브라우저와 함께 쓰는 file-box-types.ts 에 있다.
const MAX_NODES = 3000;
const MAX_TEXT = 4000;

/** 앱이 보낸 미리보기를 허용된 모양만 남겨 다시 만든다. 모양이 틀리면 null(미리보기 없음). */
export function sanitizePreview(raw: unknown): Preview | null {
  if (!raw || typeof raw !== "object") return null;
  try {
    if (JSON.stringify(raw).length > MAX_PREVIEW_JSON_CHARS) return null;
  } catch {
    return null;
  }
  let nodes = 0;
  const str = (v: unknown) => (typeof v === "string" ? v.slice(0, MAX_TEXT) : null);

  const blocks = (list: unknown, depth: number): PreviewBlock[] => {
    if (!Array.isArray(list) || depth > 3) return [];
    const out: PreviewBlock[] = [];
    for (const item of list) {
      if (++nodes > MAX_NODES) break;
      if (!item || typeof item !== "object") continue;
      const b = item as Record<string, unknown>;
      switch (b.t) {
        case "text": {
          const v = str(b.v);
          if (v !== null) out.push(b.b === true ? { t: "text", v, b: true } : { t: "text", v });
          break;
        }
        case "math":
        case "mathd":
        case "hwp": {
          const v = str(b.v);
          if (v) out.push({ t: b.t, v });
          break;
        }
        case "br":
        case "img":
          out.push({ t: b.t });
          break;
        case "box":
          out.push({
            t: "box",
            kind: b.kind === "bogi" ? "bogi" : "condition",
            items: blocks(b.items, depth + 1),
          });
          break;
        case "table": {
          const rows = Array.isArray(b.rows)
            ? b.rows.slice(0, 30).map((row) =>
                Array.isArray(row) ? row.slice(0, 12).map((cell) => blocks(cell, depth + 1)) : []
              )
            : [];
          out.push({ t: "table", rows });
          break;
        }
      }
    }
    return out;
  };

  const r = raw as Record<string, unknown>;
  const body = blocks(r.body, 0);
  if (body.length === 0) return null;
  const choices = Array.isArray(r.choices)
    ? r.choices.slice(0, 10).flatMap((c) => {
        if (!c || typeof c !== "object") return [];
        const cc = c as Record<string, unknown>;
        return [{ label: str(cc.label)?.slice(0, 8) ?? "", items: blocks(cc.items, 1) }];
      })
    : undefined;
  const answer = str(r.answer)?.slice(0, 200) ?? null;
  return {
    v: 1,
    number: toCount(r.number, 999),
    body,
    ...(choices && choices.length ? { choices } : {}),
    answer,
  };
}

/** base64 PNG 를 바이트로 — PNG 서명과 크기 상한을 확인한다. 아니면 null. */
export function decodePreviewPng(raw: unknown): Uint8Array | null {
  if (typeof raw !== "string" || raw.length > MAX_PREVIEW_IMAGE_BYTES * 1.4) return null;
  const buf = Buffer.from(raw, "base64");
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 8 || buf.length > MAX_PREVIEW_IMAGE_BYTES) return null;
  if (!sig.every((v, i) => buf[i] === v)) return null;
  return new Uint8Array(buf);
}

// 한/글 파일 머리 — HWP 5.0 은 OLE2 복합 문서, HWPX 는 ZIP. 내 파일함은 결과 한글 파일만 보관한다
// (2026-12-03 점검 C2: 아무 파일이나 .hwp 로 꾸며 올린 뒤 받기 링크로 퍼뜨리는 것을 막는다).
const HWP_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const HWPX_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];
export const HEAD_BYTES = HWP_SIGNATURE.length;

export function looksLikeHangulFile(head: Uint8Array): boolean {
  const starts = (sig: number[]) => head.length >= sig.length && sig.every((v, i) => head[i] === v);
  return starts(HWP_SIGNATURE) || starts(HWPX_SIGNATURE);
}

/** 서명 URL 로 파일 앞부분만 읽는다(Range). 읽지 못하면 null — 판단은 부르는 쪽이 한다. */
export async function fetchHeadBytes(
  url: string,
  bytes = HEAD_BYTES,
  timeoutMs = 5000
): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url, {
      headers: { Range: `bytes=0-${bytes - 1}` },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if ((res.status !== 206 && res.status !== 200) || !res.body) return null;
    // 저장소가 Range 를 무시하고 전체를 보내도 앞부분만 읽고 끊는다
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (total < bytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      total += value.length;
    }
    await reader.cancel().catch(() => {});
    const out = new Uint8Array(Math.min(total, bytes));
    let offset = 0;
    for (const c of chunks) {
      if (offset >= out.length) break;
      const take = c.subarray(0, out.length - offset);
      out.set(take, offset);
      offset += take.length;
    }
    return out;
  } catch {
    return null;
  }
}

/** 요청자 IP (Vercel 이 x-forwarded-for 첫 값에 실제 접속 IP를 넣는다). */
export function clientIp(headers: Headers): string {
  return (
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    headers.get("x-real-ip") ||
    "unknown"
  );
}
