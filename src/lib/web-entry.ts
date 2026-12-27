// 웹 체험판 진입 버튼(/start)을 보여 줄지 — 서버 전용.
//
// 변환 API 의 스위치(service-flags)와 **같은 값**을 읽되, 판정 방향이 반대다.
//   · API: 상태를 못 읽으면 막지 않는다(DB 가 잠깐 흔들려도 쓰던 사람을 끊지 않기 위해)
//   · 진입 버튼: 상태를 못 읽으면 **가린다** — 아직 열지 않은 기능을 광고하는 쪽이 더 나쁘다.
// 그래서 service-flags 의 isWebConvertDisabled(실패 = 켜짐)를 그대로 쓰지 않는다.
// 관리자 예외는 두지 않는다(모두에게 같은 화면 — 페이지를 캐시한다).

import { isWebConvertKilledByEnv } from "@/lib/service-flags";
import { createAdminClient } from "@/lib/supabase/admin";

/** service-flags.ts 의 WEB_CONVERT_FLAG_KEY 와 같아야 한다(web-entry.test.ts 가 대조) */
const FLAG_KEY = "web_convert_disabled";

export async function isWebEntryOpen(): Promise<boolean> {
  if (isWebConvertKilledByEnv()) return false;
  try {
    const { data, error } = await createAdminClient()
      .from("service_flags")
      .select("value")
      .eq("key", FLAG_KEY)
      .maybeSingle();
    if (error) {
      console.error("[web-entry] 웹 변환 스위치 조회 실패 — 진입 버튼을 가린다", error.message);
      return false;
    }
    // 행이 없으면 켜짐(서버 스위치와 같은 뜻)
    return data?.value !== true;
  } catch (error) {
    console.error(
      "[web-entry] 웹 변환 스위치 조회 예외 — 진입 버튼을 가린다",
      error instanceof Error ? error.message : String(error)
    );
    return false;
  }
}
