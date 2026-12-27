// 하루(KST) 단위 카운터 — 웹 무료 체험의 IP·계정 상한(설계서 §3-2).
// Upstash(공유)에 두고, 장애면 인스턴스 메모리로 대신 센다(느슨해질 뿐 요청은 막지 않는다 — rate-limit 과 같은 원칙).
// 최종 방어선은 웹 무료 하루 비용 상한이다.

import { kstDayKey, redisPipeline, TWO_DAYS_S } from "../../ocr-guard.ts";
import { WEB_IP_ACCOUNTS_PER_DAY } from "../limits.ts";

const globalDay = globalThis as typeof globalThis & {
  __mathocrWebDayCounts?: Map<string, number>;
  __mathocrWebDaySets?: Map<string, Set<string>>;
};
const memCounts = (globalDay.__mathocrWebDayCounts ??= new Map<string, number>());
const memSets = (globalDay.__mathocrWebDaySets ??= new Map<string, Set<string>>());

function dayKey(name: string): string {
  return `webday:${name}:${kstDayKey()}`;
}

function pruneMemory(map: Map<string, unknown>) {
  if (map.size <= 2000) return;
  const today = kstDayKey();
  for (const key of map.keys()) if (!key.endsWith(today)) map.delete(key);
}

export type DayReservation = {
  /** 이번 선점까지 포함한 오늘 합계 */
  count: number;
  /** 선점분 되돌리기. 선점한 곳(Redis 또는 메모리)에서 빼고, 두 번 불러도 한 번만 뺀다. */
  release: () => Promise<void>;
};

function once(run: () => Promise<void>): () => Promise<void> {
  let done = false;
  return async () => {
    if (done) return;
    done = true;
    await run();
  };
}

/** 카운터를 amount 만큼 올린다(원자적 선점). 상한 비교는 부르는 쪽이 한다. */
export async function reserveDayCount(name: string, amount: number): Promise<DayReservation> {
  const key = dayKey(name);
  const results = await redisPipeline([
    ["INCRBY", key, amount],
    ["EXPIRE", key, TWO_DAYS_S],
  ]);
  const count = results ? Number(results[0]) : NaN;
  if (Number.isFinite(count)) {
    return {
      count,
      release: once(async () => {
        await redisPipeline([["DECRBY", key, amount]]);
      }),
    };
  }
  pruneMemory(memCounts);
  const next = (memCounts.get(key) ?? 0) + amount;
  memCounts.set(key, next);
  return {
    count: next,
    release: once(async () => {
      memCounts.set(key, Math.max((memCounts.get(key) ?? 0) - amount, 0));
    }),
  };
}

/** 이 IP 에서 오늘 무료 체험을 이 계정이 이미 썼거나, 계정 수가 상한 미만이면 true. */
export async function isIpAccountAllowed(ip: string, userId: string): Promise<boolean> {
  const key = dayKey(`ip:accounts:${ip}`);
  const results = await redisPipeline([
    ["SISMEMBER", key, userId],
    ["SCARD", key],
  ]);
  const member = results ? Number(results[0]) : NaN;
  const size = results ? Number(results[1]) : NaN;
  if (Number.isFinite(member) && Number.isFinite(size)) {
    return member === 1 || size < WEB_IP_ACCOUNTS_PER_DAY;
  }
  const set = memSets.get(key);
  return !set || set.has(userId) || set.size < WEB_IP_ACCOUNTS_PER_DAY;
}

export async function addIpAccount(ip: string, userId: string): Promise<void> {
  const key = dayKey(`ip:accounts:${ip}`);
  const results = await redisPipeline([
    ["SADD", key, userId],
    ["EXPIRE", key, TWO_DAYS_S],
  ]);
  if (results && Number.isFinite(Number(results[0]))) return;
  pruneMemory(memSets);
  const set = memSets.get(key) ?? new Set<string>();
  set.add(userId);
  memSets.set(key, set);
}
