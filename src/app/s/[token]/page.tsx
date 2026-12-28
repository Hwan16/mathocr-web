import type { Metadata } from "next";
import { createAdminClient } from "@/lib/supabase/admin";
import { isExpired, isShareToken } from "@/lib/file-box";
import { formatMonthDay } from "@/lib/file-box-types";
import Wordmark from "@/components/Wordmark";
import { SIGNUP_FREE_CREDITS } from "@/lib/plans";

// 카카오톡 '받기 링크'(D-054) — 받은 사람이 로그인 없이 한글 파일을 받는 화면.
// 보낸 사람 정보(이메일 등)는 보여 주지 않는다. 검색엔진에 올리지 않는다.
export const metadata: Metadata = {
  title: "한글 파일 받기",
  robots: { index: false, follow: false },
  // 주소(토큰)가 곧 받기 권한 — 다른 사이트·저장소로 이동할 때 Referer 로 새지 않게
  referrer: "no-referrer",
};

export const dynamic = "force-dynamic";

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let file: { file_name: string; problem_count: number; solution_count: number; expires_at: string } | null = null;
  if (isShareToken(token)) {
    const { data, error } = await createAdminClient()
      .from("stored_files")
      .select("file_name, problem_count, solution_count, expires_at, file_deleted_at, uploaded_at, deleted_at")
      .eq("share_token", token)
      .maybeSingle();
    // 모양은 맞는데 저장된 적 없는 주소 — 휴대폰 결과 화면이 미리 받은 주소는 켜기가 끝나야 열린다.
    // 켜기가 실패한 채 보내졌는지 보려고 한 줄 남긴다(토큰은 남기지 않는다. 메신저의 미리보기 수집도 함께 세진다)
    if (!error && !data) console.log("[share] unknown token opened");
    if (data && data.uploaded_at && !data.deleted_at && !data.file_deleted_at && !isExpired(data.expires_at)) file = data;
  }

  return (
    <main className="min-h-screen bg-zinc-50 flex flex-col items-center px-4 py-10">
      {/* rel=noreferrer: metadata no-referrer에 더한 이중 방어 — 일부 인앱 브라우저에서도
          받기 링크 토큰이 Referer로 새지 않게(묶음 S 재검토 S-4) */}
      <a href="/" rel="noreferrer" className="flex items-center gap-2 mb-8">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/mathocr-icon.png" alt="AI MathOCR" width={32} height={32} />
        <Wordmark decorative className="h-[12px] shrink-0 w-auto text-zinc-900" />
      </a>
      <div className="card w-full max-w-md rounded-xl p-6 sm:p-7">
        {file ? (
          <>
            <p className="text-xs text-zinc-500">공유받은 한글 파일</p>
            <h1 className="mt-1 text-lg font-semibold leading-snug break-words">{file.file_name}</h1>
            <p className="mt-2 text-sm text-zinc-500 tabular-nums">
              문제 {file.problem_count}
              {file.solution_count ? ` · 해설 ${file.solution_count}` : ""} ·{" "}
              {formatMonthDay(new Date(file.expires_at))}까지 받을 수 있어요
            </p>
            <a
              href={`/api/share/${token}`}
              className="btn-primary mt-6 flex w-full items-center justify-center gap-1.5 rounded-lg px-4 py-3 text-sm"
            >
              한글 파일 받기
            </a>
            <ul className="mt-5 space-y-1.5 text-xs leading-relaxed text-zinc-500">
              <li>· 한글(HWP) 파일이라 한컴오피스 한글이나 한컴오피스 뷰어로 열 수 있어요.</li>
              <li>· 카카오톡 안에서 받아지지 않으면 오른쪽 위 메뉴에서 &lsquo;다른 브라우저로 열기&rsquo;를 눌러 주세요.</li>
            </ul>
          </>
        ) : (
          <>
            <h1 className="text-lg font-semibold">받을 수 없는 파일이에요</h1>
            <p className="mt-2 text-sm leading-relaxed text-zinc-600">
              보관 기간이 지났거나 보낸 분이 파일을 지웠어요. 보낸 분께 다시 보내 달라고 요청해 주세요.
            </p>
          </>
        )}
      </div>
      {/* 받은 사람에게 서비스 소개 한 줄(2026-12-03, 성장 제안 판정). 받는 사람이 누구인지(동료·학생)
          단정하지 않는다. 이 화면은 추적을 싣지 않으므로 유입은 홈 링크의 utm으로만 센다 —
          utm에는 토큰을 넣지 않고, Referer는 위 metadata의 no-referrer로 막혀 있다. */}
      <div className="mt-6 w-full max-w-md rounded-xl border border-zinc-200 bg-white px-5 py-4">
        <p className="text-sm font-semibold text-zinc-900">
          {file ? "이 파일은 AI MathOCR로 만들었어요" : "AI MathOCR"}
        </p>
        <p className="mt-1 text-sm leading-relaxed text-zinc-600">
          사진·PDF 수학 시험지를 수식까지 고칠 수 있는 한글 파일로 바꿔 줘요. 가입하면{" "}
          {SIGNUP_FREE_CREDITS}문제를 무료로 써 볼 수 있어요.
        </p>
        <a
          href="/?utm_source=filebox_share&utm_medium=referral&utm_campaign=share_page"
          rel="noreferrer"
          className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-[var(--accent)] hover:underline underline-offset-2"
        >
          AI MathOCR 둘러보기 →
        </a>
      </div>
    </main>
  );
}
