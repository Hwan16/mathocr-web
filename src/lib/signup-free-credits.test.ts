// 가입 무료 15 → 10 (D-071) 정책 잠금 — 상수·웹 한도·DB 함수 글자 (`npm run test:ledger`).
// 지급 동작(누가 15·10을 받는가)은 email-ledger.routes.test.ts, 약관 문장은 app/terms/amendment-1219.test.ts 가 본다.
// SQL 은 글자로만 확인한다 — 실제 DB(PostgreSQL)에서 함수를 돌리는 시험은 따로 한다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { test } from "node:test";

register("../components/home/test-support/tsx-loader.mjs", import.meta.url);

const plans = (await import("./plans.ts")) as typeof import("./plans");
const limits = (await import("./web-convert/limits.ts")) as typeof import("./web-convert/limits");

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");
const sql0032 = read("../../supabase/migrations/0032_email_abuse_ledger.sql");
const schema = read("../../supabase/schema.sql");

test("정책: 새 가입 10개 · 전환 시각 전 가입 15개 · 2026-08-14 전 5개(내역 표시 전용) · 유효 7일", () => {
  assert.equal(plans.SIGNUP_FREE_CREDITS, 10);
  assert.equal(plans.PREVIOUS_SIGNUP_FREE_CREDITS, 15);
  assert.equal(plans.LEGACY_SIGNUP_FREE_CREDITS, 5);
  assert.equal(plans.SIGNUP_FREE_VALIDITY_DAYS, 7);
});

test("전환 시각은 공지 ③ 시행일(2027-01-05) 다음 날 0시(KST)보다 이르지 않다 — 늦추는 것만 된다", () => {
  const from = Date.parse(plans.SIGNUP_FREE_CREDITS_10_FROM);
  assert.ok(Number.isFinite(from), "읽을 수 있는 시각이다");
  assert.ok(from >= Date.parse("2027-01-06T00:00:00+09:00"), "약관 본문이 15라고 말하는 동안(시행일 당일까지)의 가입자는 15를 받아야 한다");
  assert.match(plans.SIGNUP_FREE_CREDITS_10_FROM, /\+09:00$/, "KST 로 적는다");
});

test("웹 숫자: 칸 기준 10(누적 한도는 2026-12-28 폐지) · 접속 주소 하루 30(3계정 × 10) · 계정 하루 시작 30(10 × 3) · 한 번 30 · 주소당 계정 3", () => {
  assert.equal(limits.WEB_FREE_PROBLEM_LIMIT, 10);
  assert.equal(limits.WEB_IP_PROBLEMS_PER_DAY, 30);
  assert.equal(limits.WEB_USER_FREE_PROBLEMS_PER_DAY, 30);
  assert.equal(limits.WEB_MAX_PROBLEMS, 30);
  assert.equal(limits.WEB_IP_ACCOUNTS_PER_DAY, 3);
  assert.equal(limits.WEB_IP_PROBLEMS_PER_DAY, limits.WEB_IP_ACCOUNTS_PER_DAY * limits.WEB_FREE_PROBLEM_LIMIT);
  assert.equal(limits.WEB_USER_FREE_PROBLEMS_PER_DAY, limits.WEB_FREE_PROBLEM_LIMIT * 3);
});

/** `create or replace function public.grant_signup_credits(` 부터 함수 끝(`$$ language …;`)까지 — 주석을 걷고 공백을 하나로 */
function grantFunction(sql: string): string {
  const start = sql.indexOf("create or replace function public.grant_signup_credits(");
  assert.ok(start >= 0, "지급 함수를 찾았다");
  const end = sql.indexOf("$$ language plpgsql", start);
  assert.ok(end > start, "지급 함수의 끝을 찾았다");
  return sql
    .slice(start, end)
    .replace(/--[^\n]*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

for (const [name, sql] of [["0032", sql0032], ["schema.sql", schema]] as const) {
  test(`${name}: p_credits 기본값 15 — p_credits 를 모르는 옛 호출(인자 없이)은 15를 받는다`, () => {
    assert.match(grantFunction(sql), /^create or replace function public\.grant_signup_credits\( p_user_id uuid, p_email_hmac text default null, p_credits integer default 15 \)/);
  });

  test(`${name}: null·1~15 밖은 아무것도 읽거나 바꾸기 전에 invalid_credits 로 거절한다`, () => {
    const body = grantFunction(sql);
    const guard = "if p_credits is null or p_credits < 1 or p_credits > 15 then return jsonb_build_object('success', false, 'error', 'invalid_credits'); end if;";
    const at = body.indexOf(guard);
    assert.ok(at > 0, "거절 구문");
    assert.ok(at < body.indexOf("email_identity_resolve"), "원장·프로필 읽기(잠금)보다 앞");
    assert.ok(at < body.indexOf("update public.profiles"), "쓰기보다 앞");
  });

  test(`${name}: 지급·만료 재설정·응답의 수가 모두 p_credits 이고 고정 숫자 15 가 남아 있지 않다`, () => {
    const body = grantFunction(sql);
    assert.match(body, /when expires_at is not null and expires_at < now\(\) then p_credits else credits \+ p_credits end/);
    assert.match(body, /'credits_granted', p_credits,/);
    const afterGuard = body.slice(body.indexOf("end if;", body.indexOf("invalid_credits")));
    assert.equal(/\b15\b/.test(afterGuard), false, "거절 구문 뒤에 15 가 없다");
    // 지급 규칙(거절·이미 지급 판정·UPDATE 한 번)은 그대로
    assert.equal((body.match(/update public\.profiles/g) ?? []).length, 1, "profiles UPDATE 는 한 번");
    for (const error of ["already_granted", "already_granted_before", "user_not_found", "invalid_email_hmac"]) {
      assert.ok(body.includes(`'error', '${error}'`), error);
    }
  });

  test(`${name}: 옛 1·2인자 판을 지운 뒤 새 판을 만들고, 권한은 (uuid, text, integer) 에 service_role 만`, () => {
    const create = sql.indexOf("create or replace function public.grant_signup_credits(");
    const drop1 = sql.indexOf("drop function if exists public.grant_signup_credits(uuid);");
    const drop2 = sql.indexOf("drop function if exists public.grant_signup_credits(uuid, text);");
    assert.ok(drop1 >= 0 && drop1 < create, "1인자 판 삭제");
    assert.ok(drop2 >= 0 && drop2 < create, "2인자 판 삭제(남으면 호출이 모호해진다)");
    assert.match(sql, /revoke execute on function public\.grant_signup_credits\(uuid, text, integer\) from public, anon, authenticated;/);
    assert.match(sql, /grant\s+execute on function public\.grant_signup_credits\(uuid, text, integer\) to service_role;/);
    assert.equal(/(revoke|grant)\s+execute on function public\.grant_signup_credits\(uuid(, text)?\)/.test(sql), false, "옛 서명에 대한 권한 문이 남아 있지 않다");
  });
}

/** 이름이 `name` 인 함수의 마지막 정의(머리부터 `$$ language` 줄 끝 `;` 까지) — 주석을 걷고 공백을 하나로 */
function sqlFunction(sql: string, name: string): string {
  const start = sql.lastIndexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `함수를 찾았다: ${name}`);
  const tail = sql.indexOf("$$ language", start);
  assert.ok(tail > start, `함수의 끝을 찾았다: ${name}`);
  return sql
    .slice(start, sql.indexOf(";", tail))
    .replace(/--[^\n]*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// schema.sql 은 새 DB 를 한 번에 만드는 사본이라, 0032 파일을 고치고 여기를 빠뜨리면 조용히 어긋난다(596fa19 의 ledger_upsert 가 그랬다)
const functions0032 = [...sql0032.matchAll(/^create or replace function public\.(\w+)\(/gm)].map((match) => match[1]);

test("0032 에서 함수를 읽었다(지급·원장 함수 포함)", () => {
  assert.ok(functions0032.includes("grant_signup_credits") && functions0032.includes("ledger_upsert"), functions0032.join(", "));
});

for (const name of functions0032) {
  test(`0032 와 schema.sql 의 ${name} 은 주석·공백을 빼면 같다`, () => {
    assert.equal(sqlFunction(schema, name), sqlFunction(sql0032, name));
  });
}
