import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import FileBox from "@/components/file-box/FileBox";
import { isWebEntryOpen } from "@/lib/web-entry";

// 내 파일함(D-054) — 로그인 필수(proxy 가 /files 를 막고 로그인 뒤 돌아오게 한다).
export const metadata: Metadata = {
  title: "내 파일함",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function FilesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login?redirect=/files");
  // 웹 변환 입구가 열려 있을 때만 상단 [새 시험지 변환] 버튼을 보인다(홈·/start 와 같은 판정 — 못 읽으면 닫힘, 12-26 F5)
  const webOpen = await isWebEntryOpen();
  return (
    <Suspense fallback={null}>
      <FileBox email={user.email ?? ""} webOpen={webOpen} />
    </Suspense>
  );
}
