import { getAuthUser } from "@/lib/supabase/auth-helper";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { emailLedgerHmac, EMAIL_LEDGER_RETENTION_DAYS } from "@/lib/email-ledger";
import {
  FILE_BOX_BUCKET,
  UPLOAD_URL_GRACE_MS,
  emptyFolder,
  filePath,
  hasReplaceTrace,
  isMissingTableError,
  previewImagePath,
  removeInChunks,
} from "@/lib/file-box";
import { NextRequest, NextResponse } from "next/server";

// 오입력·자동화 시도 방지: 계정당 10분에 5회
const DELETE_RATE_LIMIT = 5;
const DELETE_RATE_LIMIT_WINDOW_MS = 10 * 60_000;

export const maxDuration = 60;
/** 갈아 끼운 줄의 폴더를 비우는 데 쓰는 시간. 넘으면 남은 것은 3시간 뒤 cron 이 회원 폴더째 비운다 */
const FOLDER_BUDGET_MS = 30_000;

/**
 * 회원 탈퇴(B8). 마이페이지에서 이메일 재입력 확인 후 호출된다.
 *
 * 처리 순서(순서가 중요):
 *   1) 본인 확인 — body.confirmEmail 이 로그인 계정 이메일과 일치해야 함
 *   2) 결제 기록에 이메일 스냅샷 기록 — 전자상거래법상 5년 보존(개인정보처리방침
 *      제3조). 이 단계가 실패하면(예: 0010 마이그레이션 미적용) 계정 삭제로
 *      진행하지 않는다 → 보존 의무 기록이 유실되는 일이 없다.
 *   2-1) 재가입 초기화 차단 원장에 이메일 지문 기록(0032, 보유 1년) — 실패하면 탈퇴 중단
 *   3) 오변환 신고 이미지(Storage 'reports' 버킷) 삭제 — DB cascade 로는
 *      Storage 객체가 지워지지 않으므로 명시적으로 제거
 *   3-1) 내 파일함 보관 파일(Storage 'file-box' 버킷) 삭제 — 같은 이유(D-054)
 *   4) AI 해설 사용 기록(ai_usage_log)의 user_id 비우기 — 이 표는 외래키가 없어
 *      cascade 가 걸리지 않는다. 행은 원가 통계용으로 남기고 회원과의 연결만 끊는다
 *      (개인정보처리방침 제3조 — 2026-10-10 개정)
 *   5) auth 계정 삭제 → profiles cascade → conversions/error_logs/
 *      conversion_reports 함께 삭제, user_consents/promo_redemptions/payments 는
 *      링크만 해제(SET NULL)되고 이메일 스냅샷으로 보존
 */
export async function POST(request: NextRequest) {
  const user = await getAuthUser();
  if (!user) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }

  const rate = await checkRateLimit(
    `account-delete:${user.id}`,
    DELETE_RATE_LIMIT,
    DELETE_RATE_LIMIT_WINDOW_MS
  );
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "시도가 너무 잦습니다. 잠시 후 다시 시도해주세요." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfter) } }
    );
  }

  let body: { confirmEmail?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "잘못된 요청 형식입니다." }, { status: 400 });
  }

  const confirmEmail =
    typeof body?.confirmEmail === "string" ? body.confirmEmail.trim().toLowerCase() : "";
  if (!user.email || confirmEmail !== user.email.toLowerCase()) {
    return NextResponse.json(
      { error: "이메일이 일치하지 않습니다. 가입 이메일을 정확히 입력해주세요." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();

  // 관리자 계정은 셀프 탈퇴 차단 (운영 단일 계정 오삭제 방지). email 은 아래 원장 기록에 쓴다.
  // 조회에 실패하면 관리자 여부를 모르므로 지우지 않는다.
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("role, email")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) {
    console.error("[account/delete] profile lookup failed", {
      user_id: user.id,
      error: profileError.message,
    });
    return NextResponse.json(
      { error: "탈퇴 처리에 실패했습니다. 잠시 후 다시 시도해주세요." },
      { status: 500 }
    );
  }
  if (profile?.role === "admin") {
    return NextResponse.json(
      { error: "관리자 계정은 이 화면에서 탈퇴할 수 없습니다." },
      { status: 403 }
    );
  }

  // 1) 결제 기록 이메일 스냅샷 (실패 시 탈퇴 중단 — 법정 보존 기록 유실 방지)
  const { error: stampError } = await admin
    .from("payments")
    .update({ email: user.email })
    .eq("user_id", user.id);
  if (stampError) {
    console.error("[account/delete] payments email stamp failed", {
      user_id: user.id,
      error: stampError.message,
    });
    return NextResponse.json(
      { error: "탈퇴 처리에 실패했습니다. 잠시 후 다시 시도해주세요." },
      { status: 500 }
    );
  }

  // 1-1) 재가입 초기화 차단 원장(0032) — 이메일 지문·가입 크레딧 지급 여부·웹 무료 사용 수를
  //      남긴다(원문 이메일 저장 없음, 보유 1년). profiles 가 지워지기 전이어야 하고, 되돌릴 수
  //      없는 삭제보다 먼저 한다. 기록하지 못하면 탈퇴를 멈춘다 — 그냥 지우면 같은 이메일로
  //      다시 가입해 무료 크레딧을 또 받을 수 있다. (키 누락·지문 생성 불가도 같은 처리)
  //      로그인 이메일을 바꾼 계정은 처음 가입한 이메일(profiles.email — 가입 때 한 번 기록되고
  //      회원이 고칠 수 없음)도 함께 남긴다. 안 그러면 '이메일 변경 → 탈퇴 → 처음 이메일로 재가입'
  //      으로 다시 받을 수 있다.
  //      여기서 남긴 지문은 profiles 행에도 저장돼, 계정이 실제로 지워지는 순간 삭제 트리거(0032)가
  //      그때의 최종 지급 여부·사용 수를 한 번 더 반영한다(아래 단계가 도는 사이에 지급받는 틈 차단).
  const ledger = emailLedgerHmac(user.email);
  if (!ledger.ok) {
    console.error("[account/delete] email ledger fingerprint failed", {
      user_id: user.id,
      reason: ledger.reason,
    });
    return NextResponse.json(
      { error: "탈퇴 처리에 실패했습니다. 잠시 후 다시 시도해주세요." },
      { status: 500 }
    );
  }
  const fingerprints = new Set([ledger.hmac]);
  const signupLedger = emailLedgerHmac(profile?.email);
  if (signupLedger.ok) fingerprints.add(signupLedger.hmac);
  for (const fingerprint of fingerprints) {
    const { error: ledgerError } = await admin.rpc("ledger_record_deletion", {
      p_user_id: user.id,
      p_email_hmac: fingerprint,
      p_retention_days: EMAIL_LEDGER_RETENTION_DAYS,
    });
    if (ledgerError) {
      console.error("[account/delete] email ledger record failed", {
        user_id: user.id,
        error: ledgerError.message,
      });
      return NextResponse.json(
        { error: "탈퇴 처리에 실패했습니다. 잠시 후 다시 시도해주세요." },
        { status: 500 }
      );
    }
  }

  // 2) 신고 이미지 Storage 객체 삭제 (경로는 conversion_reports 행에서 수집)
  const { data: reports, error: reportsError } = await admin
    .from("conversion_reports")
    .select("original_image_path, converted_image_path")
    .eq("user_id", user.id);
  if (reportsError) {
    console.error("[account/delete] report path lookup failed", {
      user_id: user.id,
      error: reportsError.message,
    });
    return NextResponse.json(
      { error: "탈퇴 처리에 실패했습니다. 잠시 후 다시 시도해주세요." },
      { status: 500 }
    );
  }
  const imagePaths = (reports ?? [])
    .flatMap((r) => [r.original_image_path, r.converted_image_path])
    .filter((p): p is string => typeof p === "string" && p.length > 0);
  if (imagePaths.length > 0) {
    const { error: storageError } = await admin.storage.from("reports").remove(imagePaths);
    if (storageError) {
      console.error("[account/delete] report image removal failed", {
        user_id: user.id,
        error: storageError.message,
      });
      return NextResponse.json(
        { error: "탈퇴 처리에 실패했습니다. 잠시 후 다시 시도해주세요." },
        { status: 500 }
      );
    }
  }

  // 2-1) 내 파일함 보관 파일 삭제 (D-054) — 행은 profiles cascade 로 지워지지만
  //      Storage 객체는 남으므로 먼저 지운다. 행은 1,000개씩 끝까지 읽고, 저장소도 1,000개씩
  //      나눠 지운다(요청당 상한). 표가 아직 없을 때(0030 미적용)만 건너뛰고, 그 밖의 조회
  //      오류는 탈퇴를 멈춘다 — 경로를 잃은 채 계정이 지워지면 파일이 영영 남는다.
  const fileBoxPaths: string[] = [];
  const replacedFolders: string[] = []; // 파일을 갈아 끼운 흔적이 있는 줄 — 이름이 정해져 있지 않아 폴더째 비운다
  const within = (at: string | null) => !!at && Date.now() - new Date(at).getTime() < UPLOAD_URL_GRACE_MS;
  for (let from = 0; ; from += 1000) {
    const { data: stored, error: storedError } = await admin
      .from("stored_files")
      .select("id, replaced_at, pending_nonce, pending_upload_at, file_deleted_at")
      .eq("user_id", user.id)
      .order("id")
      .range(from, from + 999);
    if (storedError) {
      if (isMissingTableError(storedError)) break;
      console.error("[account/delete] file box lookup failed", {
        user_id: user.id,
        error: storedError.message,
      });
      return NextResponse.json(
        { error: "탈퇴 처리에 실패했습니다. 잠시 후 다시 시도해주세요." },
        { status: 500 }
      );
    }
    for (const r of stored ?? []) {
      if (!hasReplaceTrace(r)) fileBoxPaths.push(filePath(user.id, r.id), previewImagePath(user.id, r.id));
      // 이미 비운 줄(지움 표시 + 늦게 올라올 것이 없을 만큼 지남)은 다시 열지 않는다
      else if (!r.file_deleted_at || within(r.pending_upload_at) || within(r.replaced_at)) replacedFolders.push(`${user.id}/${r.id}`);
    }
    if (!stored || stored.length < 1000) break;
  }
  const fileBoxStorage = admin.storage.from(FILE_BOX_BUCKET);
  let fileBoxError = await removeInChunks(fileBoxStorage, fileBoxPaths);
  const foldersStarted = Date.now();
  let foldersLeft = 0;
  for (let i = 0; !fileBoxError && i < replacedFolders.length; i += 10) {
    if (Date.now() - foldersStarted >= FOLDER_BUDGET_MS) {
      foldersLeft = replacedFolders.length - i;
      console.warn("[account/delete] file box folders left for cron", { user_id: user.id, left: foldersLeft });
      break;
    }
    const errors = await Promise.all(replacedFolders.slice(i, i + 10).map((folder) => emptyFolder(fileBoxStorage, folder)));
    fileBoxError = errors.find((e) => e !== null) ?? null;
  }
  if (fileBoxError) {
    console.error("[account/delete] file box removal failed", {
      user_id: user.id,
      error: fileBoxError,
    });
    return NextResponse.json(
      { error: "탈퇴 처리에 실패했습니다. 잠시 후 다시 시도해주세요." },
      { status: 500 }
    );
  }
  // 탈퇴 직전에 발급된 업로드 주소(2시간 유효)로 파일이 다시 생길 수 있어, 3시간 뒤 cron 이
  // 이 회원 폴더를 한 번 더 비우도록 남긴다(행은 계정과 함께 지워지므로 경로를 따로 기록).
  const { error: purgeError } = await admin.from("file_box_purges").upsert({
    user_id: user.id,
    purge_after: new Date(Date.now() + UPLOAD_URL_GRACE_MS).toISOString(),
  });
  // 못 비운 폴더가 있으면 이 기록이 유일한 뒤처리 길이다 — 표가 없는 경우라도 멈춘다
  if (purgeError && (foldersLeft > 0 || !isMissingTableError(purgeError))) {
    console.error("[account/delete] file box purge record failed", {
      user_id: user.id,
      error: purgeError.message,
    });
    return NextResponse.json(
      { error: "탈퇴 처리에 실패했습니다. 잠시 후 다시 시도해주세요." },
      { status: 500 }
    );
  }

  // 3) AI 해설 사용 기록과 회원 연결 끊기 (FK 없음 → cascade 대상 아님)
  const { error: aiLogError } = await admin
    .from("ai_usage_log")
    .update({ user_id: null })
    .eq("user_id", user.id);
  if (aiLogError) {
    console.error("[account/delete] ai_usage_log unlink failed", {
      user_id: user.id,
      error: aiLogError.message,
    });
    return NextResponse.json(
      { error: "탈퇴 처리에 실패했습니다. 잠시 후 다시 시도해주세요." },
      { status: 500 }
    );
  }

  // 4) auth 계정 삭제 (profiles 이하 cascade)
  const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
  if (deleteError) {
    console.error("[account/delete] auth user deletion failed", {
      user_id: user.id,
      error: deleteError.message,
    });
    return NextResponse.json(
      { error: "탈퇴 처리에 실패했습니다. 잠시 후 다시 시도해주세요." },
      { status: 500 }
    );
  }

  console.log("[account/delete] account deleted", { user_id: user.id });
  return NextResponse.json({ success: true });
}
