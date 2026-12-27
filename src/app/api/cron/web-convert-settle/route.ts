// 방치된 웹 변환 정산 — vercel.json cron 이 10분마다 부른다(설계서 §2-6).
// 창을 닫아 finish 가 오지 않은 변환을 서버가 센 성공 칸 기준으로 정산한다.
//  · started: 마지막 활동 15분 경과 또는 시작 60분 경과
//  · cancelling: 마지막 활동 3분 경과(진행 중 칸이 130초를 넘겼으면 죽은 시도로 본다)

import { NextRequest, NextResponse } from "next/server";

import { createAdminClient } from "@/lib/supabase/admin";
import {
  WEB_SETTLE_CANCELLING_IDLE_MINUTES,
  WEB_SETTLE_IDLE_MINUTES,
  WEB_SETTLE_MAX_AGE_MINUTES,
  WEB_SETTLE_MAX_PER_RUN,
} from "@/lib/web-convert/limits";
import { settleWebConversion } from "@/lib/web-convert/server/settle";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // 대상 조건은 DB 에서 거른다 — 아직 때가 안 된 행이 앞을 채워 뒤의 대상이 밀리지 않게
  const admin = createAdminClient();
  const now = Date.now();
  const dueRows = (status: "started" | "cancelling", column: "web_last_activity_at" | "created_at", minutes: number) =>
    admin
      .from("conversions")
      .select("id, user_id, created_at")
      .eq("source", "web")
      .eq("status", status)
      .lte(column, new Date(now - minutes * 60_000).toISOString())
      .order("created_at", { ascending: true })
      .limit(WEB_SETTLE_MAX_PER_RUN);
  const results = await Promise.all([
    dueRows("cancelling", "web_last_activity_at", WEB_SETTLE_CANCELLING_IDLE_MINUTES),
    dueRows("started", "web_last_activity_at", WEB_SETTLE_IDLE_MINUTES),
    dueRows("started", "created_at", WEB_SETTLE_MAX_AGE_MINUTES),
  ]);
  const queryError = results.find((result) => result.error)?.error;
  if (queryError) {
    console.error("[web-convert-settle] 조회 실패:", queryError.message);
    return NextResponse.json({ error: "query_failed" }, { status: 500 });
  }
  // 방치이면서 오래된 행은 두 조회에 다 나온다
  const unique = new Map(results.flatMap((result) => result.data ?? []).map((row) => [row.id, row]));
  const due = [...unique.values()]
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .slice(0, WEB_SETTLE_MAX_PER_RUN);

  let settled = 0;
  let pending = 0;
  let failed = 0;
  for (const row of due) {
    const result = await settleWebConversion(row.id, row.user_id, "timeout");
    if (result.error !== null || !result.data.success) {
      failed += 1;
      console.error(`[web-convert-settle] 정산 실패: conversion=${row.id} — ${result.error ?? "not_found"}`);
    } else if (result.data.pending) {
      pending += 1;
    } else {
      settled += 1;
    }
  }

  if (due.length > 0) {
    console.info(`[web-convert-settle] 대상 ${due.length}건, 정산 ${settled}, 진행 칸 대기 ${pending}, 실패 ${failed}`);
  }
  return NextResponse.json({ checked: due.length, settled, pending, failed });
}
