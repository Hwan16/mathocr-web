import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/supabase/auth-helper";
import { createAdminClient } from "@/lib/supabase/admin";
import { FILE_BOX_BUCKET, UPLOAD_URL_GRACE_MS, emptyFolder, filePath, hasReplaceTrace, isExpired, previewImagePath, rowIdFrom } from "@/lib/file-box";

// 내 파일함(D-054)
//  GET    — 첫 문제 미리보기(+그림 서명 URL 5분). 만료된 파일은 미리보기도 없다.
//  DELETE — 파일·미리보기 그림을 지우고 목록 줄도 지운다(되돌릴 수 없음 — 화면에서 확인 창).

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** 내 줄. error 는 조회 자체의 실패 — '없는 줄'과 섞으면 지우지도 않고 지웠다고 답하게 된다 */
async function ownRow(id: string, userId: string) {
  const { data, error } = await createAdminClient()
    .from("stored_files")
    .select("id, preview, has_preview_image, expires_at, file_deleted_at, uploaded_at, deleted_at, created_at, replaced_at, pending_nonce, pending_upload_at")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) console.error("[files:id] row read failed", { user_id: userId, error: error.message });
  return { row: data, error };
}

export async function GET(_req: Request, { params }: Ctx) {
  const user = await getAuthUser();
  if (!user) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }
  const id = rowIdFrom((await params).id);
  const notFound = () => NextResponse.json({ error: "파일을 찾을 수 없습니다." }, { status: 404 });
  if (!id) return notFound();
  const { row, error: readError } = await ownRow(id, user.id);
  if (readError) {
    return NextResponse.json({ error: "파일을 받을 수 없습니다. 잠시 후 다시 시도해 주세요." }, { status: 500 });
  }
  if (!row || !row.uploaded_at || row.deleted_at) return notFound();
  if (row.file_deleted_at || isExpired(row.expires_at)) {
    return NextResponse.json({ error: "보관 기간이 지난 파일입니다." }, { status: 410 });
  }

  let imageUrl: string | null = null;
  if (row.has_preview_image) {
    const { data } = await createAdminClient()
      .storage.from(FILE_BOX_BUCKET)
      .createSignedUrl(previewImagePath(user.id, id), 300);
    imageUrl = data?.signedUrl ?? null;
  }
  return NextResponse.json({ preview: row.preview, image_url: imageUrl });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const user = await getAuthUser();
  if (!user) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }
  const id = rowIdFrom((await params).id);
  const gone = () => NextResponse.json({ success: true }); // 이미 없음
  if (!id) return gone();
  const notRemoved = () => NextResponse.json({ error: "파일을 지우지 못했습니다. 잠시 후 다시 시도해 주세요." }, { status: 500 });
  const { row, error: readError } = await ownRow(id, user.id);
  if (readError) return notRemoved();
  if (!row) return gone();

  const admin = createAdminClient();
  const storage = admin.storage.from(FILE_BOX_BUCKET);
  // 파일을 갈아 끼운 적이 있는 줄은 폴더 안의 것을 모두 지운다. '파일 지움' 표시가 있는 줄도 저장소를 한 번 더 지운다
  // — 줄을 없애면 뒤늦게 올라온 파일을 거둘 길이 없다
  const rmError = hasReplaceTrace(row)
    ? await emptyFolder(storage, `${user.id}/${id}`)
    : ((await storage.remove([filePath(user.id, id), previewImagePath(user.id, id)])).error?.message ?? null);
  if (rmError) {
    console.error("[files:DELETE] storage remove failed", { user_id: user.id, error: rmError });
    return notRemoved();
  }
  // 서명 업로드 URL(2시간)이 살아 있거나 갈아 끼우려고 올리는 중일 수 있으면 파일이 다시 생길 수 있다 — 행을 지우지 않고
  // '지움'으로 표시해 목록에서만 빼 두고, cron 이 유효 시간이 지난 뒤 저장소를 한 번 더 지우고 행을 지운다.
  const within = (at: string | null) => !!at && Date.now() - new Date(at).getTime() < UPLOAD_URL_GRACE_MS;
  const markDeleted = async () =>
    (
      await admin
        .from("stored_files")
        .update({
          deleted_at: new Date().toISOString(),
          file_deleted_at: new Date().toISOString(),
          preview: null,
          has_preview_image: false,
          share_token: null,
        })
        .eq("id", id)
        .eq("user_id", user.id)
    ).error;
  let error: { message: string } | null;
  if (within(row.created_at) || within(row.pending_upload_at) || within(row.replaced_at)) {
    error = await markDeleted();
  } else {
    // 읽은 뒤에 새 올리기가 자리를 잡았으면 바로 지우지 않는다 — 올라올 파일의 경로를 잃지 않게
    const own = admin.from("stored_files").delete().eq("id", id).eq("user_id", user.id);
    const removed = await (row.pending_upload_at ? own.eq("pending_upload_at", row.pending_upload_at) : own.is("pending_upload_at", null)).select("id");
    error = removed.error ?? (removed.data?.length ? null : await markDeleted());
  }
  if (error) {
    console.error("[files:DELETE] row delete failed", { user_id: user.id, error: error.message });
    return NextResponse.json({ error: "목록에서 지우지 못했습니다." }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}
