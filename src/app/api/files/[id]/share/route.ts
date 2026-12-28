import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/supabase/auth-helper";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { isExpired, newShareToken, rowIdFrom, shareTokenFor } from "@/lib/file-box";

// 내 파일함(D-054) — 카카오톡으로 보낼 '받기 링크'.
//   본문 { "prepare": true } → 저장하지 않고 주소만 알려 준다(active: 이미 켜졌는지). 웹 결과 화면이 누르는 순간 바로 보내려고 미리 받는다.
//   그 밖(본문 없음 포함) → 켠다(토큰 저장, 이후 같은 링크).
// 링크를 받은 사람은 로그인 없이 받을 수 있다. 파일이 만료되거나 지워지면 링크도 끊긴다.
// 켜진 줄의 파일은 더 바뀌지 않는다(PUT content 가 share_token 이 빈 줄만 갈아 끼운다).

export const dynamic = "force-dynamic";

/** 정상 사용(결과 하나에 미리 받기 1번·누르기 몇 번, 내 파일함에서 여러 개)이 걸리지 않게 넉넉히 */
const PER_MINUTE = 120;

function answer(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store", ...headers } });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser();
  if (!user) return answer(401, { error: "로그인이 필요합니다." });
  const id = rowIdFrom((await params).id);
  if (!id) return answer(400, { error: "잘못된 파일입니다." });
  const rl = await checkRateLimit(`file-share:${user.id}`, PER_MINUTE, 60_000);
  if (!rl.allowed) {
    return answer(429, { error: "받기 링크 요청이 많아요. 잠시 뒤 다시 눌러 주세요." }, { "Retry-After": String(rl.retryAfter) });
  }
  const body: unknown = await request.json().catch(() => null);
  const prepare = (body as { prepare?: unknown } | null)?.prepare === true;

  const admin = createAdminClient();
  const notFound = () => answer(404, { error: "파일을 찾을 수 없습니다." });
  const gone = () => answer(410, { error: "보관 기간이 지난 파일은 보낼 수 없습니다." });
  const notSaved = () => answer(500, { error: "받기 링크를 만들지 못했습니다." });
  const { data: row, error: readError } = await admin
    .from("stored_files")
    .select("id, file_name, problem_count, solution_count, expires_at, file_deleted_at, uploaded_at, deleted_at, share_token")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  // 조회 오류를 '없는 파일'로 답하면 화면이 보관함에서 지워졌다고 말한다
  if (readError) {
    console.error("[files:share] row read failed", { user_id: user.id, error: readError.message });
    return notSaved();
  }
  if (!row || !row.uploaded_at || row.deleted_at) return notFound();
  if (row.file_deleted_at || isExpired(row.expires_at)) return gone();

  // 토큰은 줄 번호에서 정해진다 — 미리 알려 준 주소와 켤 때 저장하는 주소가 같다. 줄 번호는 DB 의 모양(소문자)으로
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const derived = secret ? shareTokenFor(row.id as string, secret) : null;
  let token = row.share_token as string | null;
  let active = !!token;

  if (prepare) {
    token ??= derived;
    if (!token) {
      console.error("[files:share] no secret to derive token", { user_id: user.id });
      return notSaved();
    }
  } else if (!token) {
    const { error } = await admin
      .from("stored_files")
      .update({ share_token: derived ?? newShareToken() })
      .eq("id", id)
      .eq("user_id", user.id)
      .is("share_token", null)
      .is("deleted_at", null)
      .is("file_deleted_at", null);
    if (error) {
      console.error("[files:share] token save failed", { user_id: user.id, error: error.message });
      return notSaved();
    }
    // 동시에 두 번 눌러 다른 토큰이 먼저 저장됐거나, 그 사이에 지워졌을 수 있다 — 저장된 값을 다시 읽는다
    const { data: saved, error: savedError } = await admin
      .from("stored_files")
      .select("share_token, deleted_at, file_deleted_at")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (savedError) {
      console.error("[files:share] token re-read failed", { user_id: user.id, error: savedError.message });
      return notSaved();
    }
    if (!saved || saved.deleted_at) return notFound();
    if (saved.file_deleted_at) return gone();
    token = saved.share_token as string | null;
    if (!token) return notSaved();
    active = true;
  }

  return answer(200, {
    url: `${request.nextUrl.origin}/s/${token}`,
    file_name: row.file_name,
    problem_count: row.problem_count,
    solution_count: row.solution_count,
    expires_at: row.expires_at,
    active,
  });
}
