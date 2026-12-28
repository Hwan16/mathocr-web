import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCookieAuthUser } from "@/lib/supabase/cookie-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { isAllowedWebOrigin } from "@/lib/web-convert/origin";
import { checkRateLimit } from "@/lib/rate-limit";
import { FILE_BOX_BUCKET, filePath, isExpired, isObjectName, looksLikeHangulFile, pendingObjectName, rowIdFrom } from "@/lib/file-box";
import { REPLACE_MAX_BYTES } from "@/lib/file-box-types";

// 내 파일함 — 같은 줄에서 파일만 갈아 끼우기(웹 결과 화면이 정답을 고친 파일로 바꿀 때). 웹 전용(쿠키 로그인 + 우리 화면).
// 줄 번호·받기 링크·보관 기한·이름은 그대로라 두 줄이 남거나 링크가 끊길 일이 없다.
//
// 순서: ① 자리 잡기(pending_nonce) ② 새 이름으로 올리기 ③ 조건부 UPDATE 하나로 갈아 끼우기 ④ 옛 파일 지우기.
// ①③ 의 조건에 '받기 링크가 꺼져 있음'이 있고 링크 켜기도 같은 줄의 조건부 UPDATE 라 둘 중 하나만 먼저 된다 —
// 링크가 켜진 뒤에는 ③ 이 0줄이라, 받은 사람이 보는 파일은 바뀌지 않는다.

export const dynamic = "force-dynamic";

/** 자리만 잡고 끊긴 요청을 다음 요청이 넘겨받기까지 */
const STALE_CLAIM_MS = 2 * 60 * 1000;
const PER_MINUTE = 30;
const PER_DAY = 100;

function answer(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store", ...headers } });
}

const tooMany = (retryAfter: number) =>
  answer(429, { error: "파일을 바꾼 횟수가 많아요. 잠시 후 다시 시도해 주세요." }, { "Retry-After": String(retryAfter) });

/** 본문을 max 바이트까지만 읽는다 — 넘으면 null(Content-Length 를 믿지 않는다) */
async function readCapped(request: Request, max: number): Promise<Uint8Array | null> {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // 앱 토큰(Authorization)은 받지 않는다 — 웹 전용 통로
  const user = await getCookieAuthUser();
  if (!user) return answer(401, { error: "로그인이 필요합니다." });
  if (!isAllowedWebOrigin(request.headers)) return answer(403, { error: "이 화면에서만 할 수 있습니다." });
  const id = rowIdFrom((await params).id);
  if (!id) return answer(400, { error: "잘못된 파일입니다." });

  const minute = await checkRateLimit(`file-replace:${user.id}`, PER_MINUTE, 60_000);
  if (!minute.allowed) return tooMany(minute.retryAfter);
  const day = await checkRateLimit(`file-replace-day:${user.id}`, PER_DAY, 24 * 60 * 60 * 1000);
  if (!day.allowed) return tooMany(day.retryAfter);

  const tooBig = () => answer(413, { error: "바꿀 수 있는 파일 크기(4MB)를 넘었습니다." });
  if (Number(request.headers.get("content-length")) > REPLACE_MAX_BYTES) return tooBig();
  let bytes: Uint8Array | null;
  try {
    bytes = await readCapped(request, REPLACE_MAX_BYTES);
  } catch {
    return answer(400, { error: "파일을 읽지 못했습니다." });
  }
  if (!bytes) return tooBig();
  if (bytes.byteLength === 0) return answer(400, { error: "파일이 비어 있습니다." });
  if (!looksLikeHangulFile(bytes)) return answer(422, { error: "한글 파일이 아닙니다." });

  const admin = createAdminClient();
  const storage = admin.storage.from(FILE_BOX_BUCKET);
  const failed = () => answer(500, { error: "파일을 바꾸지 못했습니다. 잠시 후 다시 시도해 주세요." });

  /** 지금도 갈아 끼울 수 있는 내 줄에만 걸리는 UPDATE — 링크가 꺼져 있고, 지워지지 않았고, 만료 전 */
  const openRow = (patch: Record<string, unknown>) =>
    admin
      .from("stored_files")
      .update(patch)
      .eq("id", id)
      .eq("user_id", user.id)
      .not("uploaded_at", "is", null)
      .is("deleted_at", null)
      .is("file_deleted_at", null)
      .gt("expires_at", new Date().toISOString())
      .is("share_token", null);

  /** 왜 0줄이었는지 다시 읽어 답한다 */
  const refusal = async () => {
    const { data: row, error } = await admin
      .from("stored_files")
      .select("uploaded_at, expires_at, deleted_at, file_deleted_at, share_token")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) return failed();
    if (!row || !row.uploaded_at || row.deleted_at) return answer(404, { error: "파일을 찾을 수 없습니다." });
    if (row.file_deleted_at || isExpired(row.expires_at)) return answer(410, { error: "보관 기간이 지난 파일입니다." });
    if (row.share_token) return answer(409, { error: "받기 링크가 켜진 파일은 바꿀 수 없습니다.", code: "already_shared" });
    return answer(409, { error: "이 파일을 바꾸는 중입니다.", code: "busy" });
  };

  // ① 자리 잡기 — 빈 자리이거나, 2분 넘게 끝나지 않은 자리
  const nonce = randomBytes(16).toString("hex");
  const claim = { pending_nonce: nonce, pending_upload_at: new Date().toISOString() };
  let claimed = await openRow(claim).is("pending_nonce", null).select("object_name");
  if (!claimed.error && !claimed.data?.length) {
    claimed = await openRow(claim)
      .lt("pending_upload_at", new Date(Date.now() - STALE_CLAIM_MS).toISOString())
      .select("object_name");
  }
  if (claimed.error) {
    console.error("[files:content] claim failed", { user_id: user.id, error: claimed.error.message });
    return failed();
  }
  if (!claimed.data?.length) return refusal();
  const oldName: unknown = claimed.data[0].object_name;

  /** 내 자리표를 거둔다 — 거뒀으면(true) 갈아 끼우기는 적용되지 않았고 앞으로도 적용되지 않는다 */
  const releaseClaim = async () => {
    const { data } = await admin
      .from("stored_files")
      .update({ pending_nonce: null })
      .eq("id", id)
      .eq("user_id", user.id)
      .eq("pending_nonce", nonce)
      .select("id");
    return !!data?.length;
  };

  // ② 새 이름으로 올리기
  const newName = pendingObjectName(nonce);
  const path = filePath(user.id, id, newName);
  const { error: uploadError } = await storage.upload(path, bytes, { contentType: "application/octet-stream", upsert: false });
  if (uploadError) {
    console.error("[files:content] upload failed", { user_id: user.id, error: uploadError.message });
    await storage.remove([path]);
    await releaseClaim();
    return failed();
  }

  // ③ 갈아 끼우기
  const swapped = await openRow({
    object_name: newName,
    size_bytes: bytes.byteLength,
    replaced_at: new Date().toISOString(),
    pending_nonce: null,
  })
    .eq("pending_nonce", nonce)
    .select("expires_at");
  let expiresAt: unknown = swapped.data?.[0]?.expires_at;
  if (swapped.error) {
    console.error("[files:content] swap failed", { user_id: user.id, error: swapped.error.message });
    // 적용됐는지 모른다. 자리표를 거둘 수 있으면 적용 안 된 것 → 올린 파일을 지워도 된다.
    // 거두지 못하면 다시 읽어 확인한다 — 줄이 새 파일을 가리키는데 지우면 파일이 없어진다(남는 쪽은 지울 때 폴더째 거둔다)
    if (await releaseClaim()) {
      await storage.remove([path]);
      return failed();
    }
    const { data: row } = await admin.from("stored_files").select("object_name, expires_at").eq("id", id).eq("user_id", user.id).maybeSingle();
    if (row?.object_name !== newName) return failed();
    expiresAt = row.expires_at;
  } else if (!swapped.data?.length) {
    // 올리는 사이에 켜졌거나 지워졌거나 만료됐거나 다른 요청이 자리를 가져갔다
    await storage.remove([path]);
    await releaseClaim();
    return refusal();
  }

  // ④ 옛 파일 — 실패해도 성공이다(갈아 끼운 줄은 지울 때 폴더째 거둔다)
  if (isObjectName(oldName) && oldName !== newName) {
    const { error } = await storage.remove([filePath(user.id, id, oldName)]);
    if (error) console.warn("[files:content] old object remove failed", { user_id: user.id, error: error.message });
  }
  return answer(200, { success: true, expires_at: expiresAt });
}
