// 문제 확인 아래 막대의 상태(설계 방향서 §5-7) — 화면(CheckBar.tsx)이 문구와 모양을 붙이기 전의 숫자만 정한다.
//   empty  아직 안 골랐다
//   ok     한도 안 — 변환할 수 있다
//   over   한도를 넘었다 — overBy 문제를 빼야 한다
//   blocked 계정이 막혔다(웹 무료 소진·크레딧 0·유효기간 끝, 12-15 G1) — 몇 문제를 골라도 변환할 수 없고, 빼도 풀리지 않는다. 충전이 길이다.
//          무료 칸·남는 수·'빼면'을 말하지 않는다(그 숫자들은 이 계정에선 거짓이 된다). 막힘 코드는 gate.ts barBlockFromMe 가 정한다.
// 무료 회원은 문제(칸)로, 결제 회원은 크레딧으로 말한다(단위는 한 줄 안에서 섞지 않는다).
// 칸(meter)은 무료 회원(비결제 크레딧 1~15)과 크레딧이 1~10개로 줄어든 결제 회원에게만 있다(2026-12-28). 크레딧 말투는 그대로다.

import { paidCells } from "./free-display.ts";
import { WEB_FREE_PROBLEM_LIMIT } from "./limits.ts";
import { meterModel, type MeterModel } from "./meter.ts";
import { pickLimit, webFreeLeft, type LimitInput, type LimitReason } from "./selection.ts";

export type BarKind = "empty" | "ok" | "over" | "blocked";

/** 막대가 맡는 막힘 이유 — 웹 변환 꺼짐(disabled)·서버 오류는 막대 앞의 막힘 안내가 맡는다 */
export type BarBlock = "expired" | "web_free_exhausted" | "no_credits";

export interface BarModel {
  kind: BarKind;
  /** kind 가 'blocked' 일 때만 그 이유, 아니면 null */
  block: BarBlock | null;
  /** [변환하기]를 누를 수 있는지 — 한도 안(ok)일 때만 */
  canConvert: boolean;
  /** 결제 회원이면 true — 칸 대신 크레딧 */
  paid: boolean;
  picked: number;
  /** 지금 고를 수 있는 최대 문제 수와 그 이유 */
  max: number;
  reason: LimitReason;
  /** 한도를 넘은 만큼(넘지 않았으면 0) */
  overBy: number;
  /** 무료 회원의 남은 무료 문제 수(결제 회원은 null) */
  left: number | null;
  credits: number;
  /** 변환한 뒤 남는 수 — 무료는 문제, 결제는 크레딧. 한도 안일 때만 */
  after: number | null;
  /** 무료 칸, 또는 크레딧 1~10개인 결제 회원의 10칸. 그 밖에는 null */
  meter: MeterModel | null;
  /** 칸이 그린 '남은 수'(무료 회원은 left, 결제 회원은 크레딧) — 읽어 주는 글이 쓴다. meter 가 없으면 null */
  meterLeft: number | null;
  /**
   * '크레딧 충전' 링크를 보일지 — 한도를 넘었고, 충전하면 풀리는 이유(무료 문제·크레딧이 모자람)일 때만.
   * 한 번에 몇 문제 상한(per_run)은 충전해도 그대로라 보이지 않는다.
   */
  canCharge: boolean;
}

/**
 * @param block 계정이 막혀 있으면 그 이유(gate.ts barBlockFromMe) — 있으면 몇 문제를 골랐든 'blocked' 로 그린다.
 *              한도 숫자(limit)는 막힌 계정에선 거짓말의 재료라 쓰지 않는다(무료 칸·남는 수·초과 수를 비운다).
 */
export function barModel(limit: LimitInput, pickedCount: number, block: BarBlock | null = null): BarModel {
  const picked = Number.isFinite(pickedCount) ? Math.max(0, Math.floor(pickedCount)) : 0;
  const { max, reason } = pickLimit(limit);
  const credits = Math.max(0, limit.credits);
  const left = webFreeLeft(limit);
  if (block) {
    return { kind: "blocked", block, canConvert: false, paid: left === null, picked, max: 0, reason, overBy: 0, left: null, credits, after: null, meter: null, meterLeft: null, canCharge: true };
  }
  const over = picked > max;
  const kind: BarKind = picked === 0 ? "empty" : over ? "over" : "ok";
  const after = kind === "ok" ? (left === null ? credits - picked : left - picked) : null;
  // 칸: 무료 회원은 서버가 준 칸 수(10·15), 결제 회원은 지금 크레딧이 1~10일 때만 10칸
  const paidTotal = limit.paid ? paidCells(credits) : null;
  const total = left !== null ? cellTotal(limit.web_free_limit) : paidTotal;
  const meterLeft = left !== null ? left : paidTotal !== null ? credits : null;
  const meter = total === null || meterLeft === null ? null : meterModel({ total, left: meterLeft, picked });
  const canCharge = kind === "over" && reason !== "per_run";
  return { kind, block: null, canConvert: kind === "ok", paid: left === null, picked, max, reason, overBy: over ? picked - max : 0, left, credits, after, meter, meterLeft, canCharge };
}

/** 무료 칸 전체 수 — 서버 값이 없거나 이상하면 10 */
function cellTotal(limit: number | undefined): number {
  return limit !== undefined && Number.isFinite(limit) && limit > 0 ? limit : WEB_FREE_PROBLEM_LIMIT;
}
