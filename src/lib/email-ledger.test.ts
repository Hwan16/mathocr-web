import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

import { EMAIL_LEDGER_MIN_KEY_LENGTH, EMAIL_LEDGER_RETENTION_DAYS, emailLedgerHmac } from "./email-ledger.ts";

const KEY = "test-only-fake-key-not-a-secret-000"; // 시험용 가짜 값 — 운영 키 아님
const BOM = String.fromCharCode(0xfeff); // 눈에 안 보이는 문자라 코드값으로 만든다
const hmacOf = (value: string) => createHmac("sha256", KEY).update(value, "utf8").digest("hex");
const ok = (email: string, key = KEY) => {
  const result = emailLedgerHmac(email, key);
  assert.equal(result.ok, true, email);
  return result.ok ? result.hmac : "";
};

test("지문은 정규화한 이메일의 HMAC-SHA256 16진수 64자", () => {
  assert.equal(ok("teacher@example.com"), hmacOf("teacher@example.com"));
  assert.match(ok("teacher@example.com"), /^[0-9a-f]{64}$/); // DB check 제약과 같은 모양
});

test("같은 메일함의 변형 주소는 같은 지문", () => {
  const base = ok("mathteacher@gmail.com");
  for (const variant of [
    "  MathTeacher@Gmail.com ",
    "math.teacher@gmail.com",
    "mathteacher+again@gmail.com",
    "m.a.t.h.teacher+x@googlemail.com",
  ]) {
    assert.equal(ok(variant), base, variant);
  }
});

test("다른 메일함은 다른 지문(회사 메일의 점은 의미가 있다)", () => {
  assert.notEqual(ok("a.b@school.ac.kr"), ok("ab@school.ac.kr"));
  assert.notEqual(ok("teacher@example.com"), ok("teacher@example.org"));
});

test("키가 다르면 지문이 다르고, 붙여 넣다 섞인 공백·BOM 은 무시", () => {
  assert.notEqual(ok("teacher@example.com"), ok("teacher@example.com", "another-fake-key-not-a-secret-111111"));
  assert.equal(ok("teacher@example.com", `${BOM}${KEY}\r\n`), ok("teacher@example.com"));
});

test("키가 없으면 missing_key", () => {
  for (const key of ["", "   ", BOM]) {
    assert.deepEqual(emailLedgerHmac("teacher@example.com", key), { ok: false, reason: "missing_key" });
  }
});

test("32자보다 짧은 키는 없는 것으로 본다(공백은 세지 않음)", () => {
  assert.equal(EMAIL_LEDGER_MIN_KEY_LENGTH, 32);
  for (const key of ["k".repeat(31), `  ${"k".repeat(31)}  `, "changeme"]) {
    assert.deepEqual(emailLedgerHmac("teacher@example.com", key), { ok: false, reason: "missing_key" }, key);
  }
  assert.equal(emailLedgerHmac("teacher@example.com", "k".repeat(32)).ok, true);
});

test("환경변수에서 키를 읽는다(없으면 missing_key)", () => {
  const before = process.env.EMAIL_LEDGER_HMAC_KEY;
  try {
    delete process.env.EMAIL_LEDGER_HMAC_KEY;
    assert.deepEqual(emailLedgerHmac("teacher@example.com"), { ok: false, reason: "missing_key" });
    process.env.EMAIL_LEDGER_HMAC_KEY = KEY;
    assert.deepEqual(emailLedgerHmac("teacher@example.com"), { ok: true, hmac: hmacOf("teacher@example.com") });
  } finally {
    if (before === undefined) delete process.env.EMAIL_LEDGER_HMAC_KEY;
    else process.env.EMAIL_LEDGER_HMAC_KEY = before;
  }
});

test("정규화할 수 없는 이메일은 invalid_email", () => {
  for (const email of [null, undefined, "", "   ", "no-at-sign", "a@", "@b.com", "...@gmail.com"]) {
    assert.deepEqual(emailLedgerHmac(email, KEY), { ok: false, reason: "invalid_email" }, String(email));
  }
});

test("보유 기간은 1년", () => {
  assert.equal(EMAIL_LEDGER_RETENTION_DAYS, 365);
});

// ---------------------------------------------------------------------------------------------------------------------
// 0032 ledger_upsert 의 '이미 있는 행' 갱신 규칙(C1, 2026-12-15 법무 검수)
//
// 이 환경에는 Postgres 가 없어 SQL 을 직접 돌릴 수 없다. 그래서 0032 파일에서 ledger_upsert 의
// `on conflict (email_hmac) do update set …` 절을 뽑아, 그 식(case/when·and/or/not·is null·coalesce·greatest·비교)을
// 아래 작은 해석기로 평가한다(SQL 3값 논리 — null 비교는 null, case 의 when 은 null 을 거짓으로 본다).
// 한계: 진짜 Postgres 실행이 아니다(자료형 변환·잠금·트리거는 보지 않는다). 쓰는 문법을 해석기가 모르면 시험이 던지며 실패한다.
// 운영 DB 적용 전 Supabase SQL Editor 에서 같은 네 경우를 한 번 손으로 확인할 것(보고서 '확인하지 못한 것').
// ---------------------------------------------------------------------------------------------------------------------

type SqlValue = null | boolean | number | string;

function tokenizeSql(text: string): string[] {
  const tokens = text.match(/[a-z_][a-z0-9_.]*|\d+|<>|>=|<=|=>|[=<>(),+;]|'[^']*'/gi);
  return (tokens ?? []).map((t) => (/^[a-z_]/i.test(t) ? t.toLowerCase() : t));
}

function evalSqlTokens(tokens: string[], env: Record<string, SqlValue>, now: number): SqlValue {
  let i = 0;
  const peek = () => tokens[i];
  const take = (expected?: string) => {
    const t = tokens[i++];
    if (expected !== undefined && t !== expected) throw new Error(`SQL 해석: '${expected}' 자리에 '${t}'`);
    return t;
  };
  const isNull = (v: SqlValue) => v === null;

  function parseOr(): SqlValue {
    let left = parseAnd();
    while (peek() === "or") {
      take();
      const right = parseAnd();
      left = left === true || right === true ? true : isNull(left) || isNull(right) ? null : false;
    }
    return left;
  }
  function parseAnd(): SqlValue {
    let left = parseNot();
    while (peek() === "and") {
      take();
      const right = parseNot();
      left = left === false || right === false ? false : isNull(left) || isNull(right) ? null : true;
    }
    return left;
  }
  function parseNot(): SqlValue {
    if (peek() === "not") {
      take();
      const v = parseNot();
      return isNull(v) ? null : !v;
    }
    return parseCompare();
  }
  function parseCompare(): SqlValue {
    const left = parsePrimary();
    if (peek() === "is") {
      take();
      const negate = peek() === "not";
      if (negate) take();
      take("null");
      return negate ? !isNull(left) : isNull(left);
    }
    const op = peek();
    if (op === ">" || op === "<" || op === ">=" || op === "<=" || op === "=" || op === "<>") {
      take();
      const right = parsePrimary();
      if (isNull(left) || isNull(right)) return null;
      const [a, b] = [left as number, right as number];
      return op === ">" ? a > b : op === "<" ? a < b : op === ">=" ? a >= b : op === "<=" ? a <= b : op === "=" ? a === b : a !== b;
    }
    return left;
  }
  function parseArgs(): SqlValue[] {
    take("(");
    const args: SqlValue[] = [];
    if (peek() !== ")") {
      args.push(parseOr());
      while (peek() === ",") {
        take();
        args.push(parseOr());
      }
    }
    take(")");
    return args;
  }
  function parsePrimary(): SqlValue {
    const t = take();
    if (t === undefined) throw new Error("SQL 해석: 식이 끝났다");
    if (t === "(") {
      const v = parseOr();
      take(")");
      return v;
    }
    if (/^\d+$/.test(t)) return Number(t);
    if (t === "null") return null;
    if (t === "true") return true;
    if (t === "false") return false;
    if (t === "case") {
      let result: SqlValue | undefined;
      while (peek() === "when") {
        take();
        const cond = parseOr();
        take("then");
        const value = parseOr();
        if (result === undefined && cond === true) result = value;
      }
      let otherwise: SqlValue = null;
      if (peek() === "else") {
        take();
        otherwise = parseOr();
      }
      take("end");
      return result === undefined ? otherwise : result;
    }
    if (peek() === "(") {
      if (t === "now") {
        take("(");
        take(")");
        return now;
      }
      const args = parseArgs();
      if (t === "coalesce") return args.find((a) => !isNull(a)) ?? null;
      if (t === "greatest") {
        const present = args.filter((a) => !isNull(a)) as number[];
        return present.length ? Math.max(...present) : null;
      }
      throw new Error(`SQL 해석: 모르는 함수 ${t}()`);
    }
    if (!(t in env)) throw new Error(`SQL 해석: 값을 모르는 이름 ${t}`);
    return env[t];
  }

  const value = parseOr();
  if (i !== tokens.length) throw new Error(`SQL 해석: 식 뒤에 남은 토큰 ${tokens.slice(i).join(" ")}`);
  return value;
}

/** ledger_upsert 의 `do update set` 절 → 칸 이름: 식 토큰 */
function ledgerUpsertAssignments(): Map<string, string[]> {
  const sql = readFileSync(new URL("../../supabase/migrations/0032_email_abuse_ledger.sql", import.meta.url), "utf8");
  const start = sql.indexOf("create or replace function public.ledger_upsert(");
  const end = sql.indexOf("$$ language plpgsql", start);
  assert.ok(start >= 0 && end > start, "0032 에서 ledger_upsert 를 찾지 못했다");
  const body = sql.slice(start, end).replace(/--[^\n]*/g, "");
  const doUpdate = body.search(/do update/i);
  assert.ok(doUpdate >= 0, "do update 절이 없다");
  const setText = body.slice(doUpdate).replace(/^do update\s+set/i, "");
  const tokens = tokenizeSql(setText.slice(0, setText.indexOf(";"))); // set 절은 첫 ';' 에서 끝난다
  const assignments = new Map<string, string[]>();
  let current: string[] = [];
  let paren = 0;
  let cases = 0;
  const flush = () => {
    if (!current.length) return;
    assert.equal(current[1], "=", `칸 대입 모양이 아니다: ${current.join(" ")}`);
    assignments.set(current[0], current.slice(2));
    current = [];
  };
  for (const t of tokens) {
    if (t === "(") paren++;
    if (t === ")") paren--;
    if (t === "case") cases++;
    if (t === "end") cases--;
    if (t === "," && paren === 0 && cases === 0) flush();
    else current.push(t);
  }
  flush();
  return assignments;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const LEDGER_NOW = Date.UTC(2026, 11, 20);

/** 이미 있는 원장 행에 같은 지문이 다시 들어올 때 — 갱신 뒤의 칸 값 */
function upsertOnConflict(existing: { grantedAt: number | null; webFreeUsed: number; expiresAt: number }, incoming: { grantedAt: number | null; webFreeUsed: number; own: boolean }) {
  const env: Record<string, SqlValue> = {
    "l.signup_credits_granted_at": existing.grantedAt,
    "l.web_free_used": existing.webFreeUsed,
    "l.expires_at": existing.expiresAt,
    p_granted_at: incoming.grantedAt,
    p_web_free_used: incoming.webFreeUsed,
    p_web_free_own: incoming.own,
    // 새 행으로 들어갈 값(insert 의 values): 이어받기만 한 값은 0, 보유 끝은 지금 + 보유 일수
    "excluded.signup_credits_granted_at": incoming.grantedAt,
    "excluded.web_free_used": incoming.own ? incoming.webFreeUsed : 0,
    "excluded.expires_at": LEDGER_NOW + EMAIL_LEDGER_RETENTION_DAYS * DAY_MS,
  };
  const assignments = ledgerUpsertAssignments();
  const out: Record<string, SqlValue> = {};
  for (const [column, tokens] of assignments) out[column] = evalSqlTokens(tokens, env, LEDGER_NOW);
  return { out, columns: [...assignments.keys()] };
}

const NEW_EXPIRY = LEDGER_NOW + EMAIL_LEDGER_RETENTION_DAYS * DAY_MS;
const OLD_EXPIRY = LEDGER_NOW + 200 * DAY_MS; // 아직 보유 기간 안(탈퇴한 지 165일)

test("C1: ledger_upsert 는 네 칸을 갱신한다(해석기가 SQL 을 제대로 읽었는지 — 칸이 늘거나 줄면 이 시험을 같이 고친다)", () => {
  const { columns } = upsertOnConflict({ grantedAt: null, webFreeUsed: 0, expiresAt: OLD_EXPIRY }, { grantedAt: null, webFreeUsed: 0, own: false });
  assert.deepEqual(columns, ["signup_credits_granted_at", "web_free_used", "last_deleted_at", "expires_at"]);
});

test("C1: 만료 전에 같은 메일로 재가입했다가 지급도 못 받고 직접 쓴 것도 없이 재탈퇴 → 보유 끝(expires_at)을 늘리지 않는다", () => {
  const { out } = upsertOnConflict({ grantedAt: LEDGER_NOW - 165 * DAY_MS, webFreeUsed: 3, expiresAt: OLD_EXPIRY }, { grantedAt: null, webFreeUsed: 3, own: false });
  assert.equal(out.expires_at, OLD_EXPIRY, "기존 expires_at 그대로");
  assert.equal(out.last_deleted_at, LEDGER_NOW, "마지막 탈퇴 시각은 지금으로");
  assert.equal(out.signup_credits_granted_at, LEDGER_NOW - 165 * DAY_MS, "옛 지급 기록은 그대로");
  assert.equal(out.web_free_used, 3, "옛 웹 무료 사용 수는 그대로");
});

test("C1: 만료 전 재가입 뒤 웹 무료를 직접 쓰고 재탈퇴 → 새 1년", () => {
  const { out } = upsertOnConflict({ grantedAt: null, webFreeUsed: 3, expiresAt: OLD_EXPIRY }, { grantedAt: null, webFreeUsed: 8, own: true });
  assert.equal(out.expires_at, NEW_EXPIRY);
  assert.equal(out.web_free_used, 8, "더 큰 쪽");
});

test("C1: 만료 전이어도 새 계정이 가입 크레딧을 실제로 받았으면 → 새 1년(지금 동작 유지)", () => {
  const { out } = upsertOnConflict({ grantedAt: null, webFreeUsed: 0, expiresAt: OLD_EXPIRY }, { grantedAt: LEDGER_NOW - DAY_MS, webFreeUsed: 0, own: false });
  assert.equal(out.expires_at, NEW_EXPIRY);
  assert.equal(out.signup_credits_granted_at, LEDGER_NOW - DAY_MS);
});

test("C1: 보유 기간이 이미 끝난(정리 전) 옛 행 → 옛 값을 끌고 가지 않고 새 값·새 1년", () => {
  const expired = LEDGER_NOW - DAY_MS;
  // 무사용 재탈퇴여도(지급·직접 사용 없음) 만료된 행은 새 1년
  const idle = upsertOnConflict({ grantedAt: LEDGER_NOW - 400 * DAY_MS, webFreeUsed: 9, expiresAt: expired }, { grantedAt: null, webFreeUsed: 0, own: false });
  assert.equal(idle.out.expires_at, NEW_EXPIRY);
  assert.equal(idle.out.signup_credits_granted_at, null, "만료된 옛 지급 기록은 끌고 가지 않는다");
  assert.equal(idle.out.web_free_used, 0, "만료된 옛 사용 수도 끌고 가지 않는다");
  const used = upsertOnConflict({ grantedAt: null, webFreeUsed: 9, expiresAt: expired }, { grantedAt: null, webFreeUsed: 2, own: true });
  assert.equal(used.out.expires_at, NEW_EXPIRY);
  assert.equal(used.out.web_free_used, 2);
});

test("C1: 처음 탈퇴(행 없음)는 insert 로 들어가 보유 끝이 지금 + 보유 일수", () => {
  const sql = readFileSync(new URL("../../supabase/migrations/0032_email_abuse_ledger.sql", import.meta.url), "utf8");
  const start = sql.indexOf("create or replace function public.ledger_upsert(");
  const body = sql.slice(start, sql.indexOf("$$ language plpgsql", start)).replace(/--[^\n]*/g, "");
  assert.match(body, /now\(\)\s*\+\s*make_interval\(days\s*=>\s*p_retention_days\)/, "values 의 expires_at");
  assert.match(body, /on conflict \(email_hmac\) do update/);
});
