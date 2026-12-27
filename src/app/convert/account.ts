// 이 브라우저(쿠키)가 아는 로그인 계정 — 화면은 이것으로 '로그아웃했다·계정이 바뀐 듯하다'만 알아챈다.
// ⚠️ 보관한 시험지·결과의 주인을 정하는 번호로 쓰지 않는다. 그 번호는 서버가 확인한 /api/web-convert/me 의 user_id 뿐이다
// (서버에서 무효화된 세션의 앞사람 번호를 쿠키가 돌려주거나, 만료 토큰 갱신이 막혀 못 읽는 경우가 있다 — 관문 3 재검증 N1).
// 알아챈 뒤에는 account-guard.ts 가 서버에 다시 확인한다. 권한 판단은 언제나 서버가 한다.

import { createClient } from "@/lib/supabase/client";

/** id=null 은 '로그인 안 함'. 확인에 실패하면 undefined — 모르는 상태로는 아무것도 지우지 않는다. */
export async function currentAccountId(): Promise<string | null | undefined> {
  if (process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_WEB_CONVERT_MOCK === "1") {
    return (await import("./dev-mock")).mockAccountId();
  }
  try {
    const { data, error } = await createClient().auth.getSession();
    if (data.session) return data.session.user.id;
    return error ? undefined : null;
  } catch (err) {
    console.warn("[web-convert] 계정 확인 실패", err);
    return undefined;
  }
}
