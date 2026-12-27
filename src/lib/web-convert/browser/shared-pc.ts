// 공용 PC 대비 — 서버가 확인한 계정과 다른 주인의 보관분(앞사람의 시험지·결과)을 지운다(12-11 결정).
// 어떤 화면 분기(켜짐 스위치 꺼짐·무료 소진 등)와도 상관없이, 계정이 확인되는 즉시 부른다.

import { hasForeignStored } from "../ownership.ts";
import { listJobOwners, deleteJobs } from "./job-store.ts";
import { deleteAllSessions, listSessionOwners } from "./session-store.ts";

/**
 * clean: 남의 보관분이 없다(또는 계정을 몰라 지우지 않는다 — 그때는 보이지 않게만 한다, ownership.ts).
 * purged: 남의 보관분이 있어 네 저장소(시험지·시험지 파일·변환 기록·문제 사진)를 모두 비웠다.
 * unknown: 저장소를 읽지 못해 남의 보관분이 있는지 모른다(N7) — '없다'로 지나치지 않는다.
 *   남의 보관분이 있는 걸 읽었는데 지우기가 실패했을 때도 같다(D-6) — 지웠다고 믿지 않는다.
 *   부르는 쪽은 그 화면에서 보관분을 보이지 않고, 통째로 비우기를 시도한다(못 지우면 다음에 열 때 마저 — sign-out.ts).
 */
export type PurgeResult = "clean" | "purged" | "unknown";

export async function purgeForeignStored(current: string | null): Promise<PurgeResult> {
  if (!current) return "clean";
  const [sessions, jobs] = await Promise.all([listSessionOwners(), listJobOwners()]);
  if (sessions === null || jobs === null) return "unknown";
  if (!hasForeignStored(current, sessions, jobs)) return "clean";
  const cleared = await Promise.all([deleteAllSessions(), deleteJobs()]);
  return cleared.every(Boolean) ? "purged" : "unknown";
}
