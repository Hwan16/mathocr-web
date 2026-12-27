import { createBrowserClient } from "@supabase/ssr";

// 상대 경로로 가져온다 — Node 시험(storage-rules.test.ts)이 이 파일을 그대로 불러 signOut 연결을 잠근다
import { wipeOnSignOut } from "../web-convert/browser/sign-out.ts";

export function createClient() {
  const client = createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );
  // 로그아웃하면 웹 변환이 이 브라우저에 보관한 시험지·결과를 지운다(공용 PC 대비)
  wipeOnSignOut(client.auth);
  return client;
}
