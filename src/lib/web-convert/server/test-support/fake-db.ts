// 가짜 Supabase — 시험에 필요한 만큼의 조회와 DB 함수.
//
// 웹 DB 함수 4개는 0031_web_convert.sql(웹 변환)·0032_email_abuse_ledger.sql(이메일 지문 원장)의 규칙을
// 옮긴 것이다. 인자 이름이 다르거나 없는 칸을 읽으면 오류를 돌려준다(라우트의 오타를 잡기 위해).
// 12-12 통합 때 실제 SQL 과 한 줄씩 대조해 맞췄다(rpc-types.ts 머리 주석). 그래도 이 가짜는 SQL 이 아니다 —
// 잠금·동시성·교착은 tools/web_convert_db 의 실제 Postgres 시나리오 시험 몫이다.

import { randomUUID } from "node:crypto";

import { normalizeEmailAlias } from "../../../email.ts";

type Row = Record<string, unknown>;

export type Tables = {
  profiles: Row[];
  payments: Row[];
  conversions: Row[];
  web_convert_items: Row[];
  service_flags: Row[];
  error_logs: Row[];
};

const COLUMNS: Record<keyof Tables, readonly string[]> = {
  profiles: [
    "id",
    "email",
    "role",
    "credits",
    "expires_at",
    "web_free_used",
    "web_free_inherited",
    "email_hmacs",
    "file_box_enabled",
    "file_box_choice_at",
  ],
  payments: ["id", "user_id", "status", "amount"],
  conversions: [
    "id",
    "user_id",
    "pdf_name",
    "problem_count",
    "solution_count",
    "status",
    "source",
    "created_at",
    "request_id",
    "credits_used",
    "refunded_credits",
    "web_free_reserved",
    "web_last_activity_at",
    "web_outage_logged_at",
    "ai_solution_count",
    "ai_solution_credits",
  ],
  web_convert_items: [
    "conversion_id",
    "idx",
    "image_sha256",
    "status",
    "attempts",
    "error_code",
    "est_cost_usd",
    "updated_at",
  ],
  service_flags: ["key", "value"],
  error_logs: ["id", "user_id", "conversion_id", "error_type", "error_message", "stack_trace", "metadata"],
};

export type DbControl = {
  tables: Tables;
  /** 표 이름 → 그 표 조회가 낼 오류 */
  tableErrors: Partial<Record<keyof Tables, string>>;
  /** 표 이름 → 아직 DB 에 없는 칸(마이그레이션 전). 그 칸을 읽거나 쓰면 Postgres 의 '칸 없음'(42703) 오류가 난다 */
  missingColumns: Partial<Record<keyof Tables, string[]>>;
  /** DB 함수 이름 → 낼 오류 */
  rpcErrors: Record<string, string>;
  rpcCalls: Array<{ name: string; args: Row }>;
  /** 탈퇴 원장(0032 email_abuse_ledger)의 이메일 지문 → 그 메일함의 웹 무료 사용 수. 탈퇴 기록은 시험이 직접 채운다 */
  ledger: Map<string, number>;
  /** 원장 행의 보유 기간 끝(밀리초). 없으면 만료되지 않은 행. 지난 행은 SQL 처럼(`expires_at > now()`) 없는 것으로 본다 */
  ledgerExpiresAt: Map<string, number>;
  onQuery: ((table: string) => void) | null;
  now: () => number;
};

/** 빈 가짜 DB. 시험이 필요한 칸만 overrides 로 바꾼다. */
export function newDbControl(now: () => number, overrides: Partial<DbControl> = {}): DbControl {
  return {
    tables: { profiles: [], payments: [], conversions: [], web_convert_items: [], service_flags: [], error_logs: [] },
    tableErrors: {},
    missingColumns: {},
    rpcErrors: {},
    rpcCalls: [],
    ledger: new Map(),
    ledgerExpiresAt: new Map(),
    onQuery: null,
    now,
    ...overrides,
  };
}

class Query {
  private filters: Array<(row: Row) => boolean> = [];
  private sort: { column: string; ascending: boolean } | null = null;
  private max: number | null = null;
  private columns: string[] | null = null;
  private badColumn: string | null = null;
  private inserted: Row | null = null;
  private db: DbControl;
  private table: keyof Tables;

  constructor(db: DbControl, table: keyof Tables) {
    this.db = db;
    this.table = table;
  }

  private check(column: string) {
    if (!COLUMNS[this.table].includes(column) || this.db.missingColumns[this.table]?.includes(column)) {
      this.badColumn = column;
    }
  }

  insert(row: Row) {
    Object.keys(row).forEach((c) => this.check(c));
    this.inserted = { id: randomUUID(), ...row };
    return this;
  }

  select(columns: string) {
    this.columns = columns.split(",").map((c) => c.trim());
    this.columns.forEach((c) => this.check(c));
    return this;
  }

  private where(column: string, test: (value: string | number) => boolean) {
    this.check(column);
    this.filters.push((row) => test(row[column] as string | number));
    return this;
  }

  // SQL 처럼 null(칸이 없는 행 포함)은 순서 비교(<, >, <=, >=)에 걸리지 않는다. JS 는 null 을 0 으로 비교해 어긋난다.
  private compare(column: string, test: (value: string | number) => boolean) {
    return this.where(column, (v) => v !== null && v !== undefined && test(v));
  }

  eq(column: string, value: unknown) {
    return this.where(column, (v) => v === value);
  }
  in(column: string, values: unknown[]) {
    return this.where(column, (v) => values.includes(v));
  }
  lt(column: string, value: number | string) {
    return this.compare(column, (v) => v < value);
  }
  gt(column: string, value: number | string) {
    return this.compare(column, (v) => v > value);
  }
  gte(column: string, value: number | string) {
    return this.compare(column, (v) => v >= value);
  }
  lte(column: string, value: number | string) {
    return this.compare(column, (v) => v <= value);
  }
  order(column: string, options: { ascending: boolean }) {
    this.check(column);
    this.sort = { column, ascending: options.ascending };
    return this;
  }
  limit(count: number) {
    this.max = count;
    return this;
  }

  private run(): { data: Row[] | null; error: { message: string; code?: string } | null } {
    this.db.onQuery?.(this.table);
    const injected = this.db.tableErrors[this.table];
    if (injected) return { data: null, error: { message: injected } };
    // PostgREST 가 Postgres 의 undefined_column(42703)을 그대로 전한 모양
    if (this.badColumn) {
      return { data: null, error: { code: "42703", message: `column ${this.table}.${this.badColumn} does not exist` } };
    }
    if (this.inserted) this.db.tables[this.table].push(this.inserted);
    let rows = this.inserted
      ? [this.inserted]
      : this.db.tables[this.table].filter((row) => this.filters.every((f) => f(row)));
    if (this.sort) {
      const { column, ascending } = this.sort;
      rows = [...rows].sort((a, b) => (String(a[column]) < String(b[column]) ? -1 : 1) * (ascending ? 1 : -1));
    }
    if (this.max !== null) rows = rows.slice(0, this.max);
    const columns = this.columns;
    return {
      data: rows.map((row) => (columns ? Object.fromEntries(columns.map((c) => [c, row[c]])) : { ...row })),
      error: null,
    };
  }

  async maybeSingle() {
    const { data, error } = this.run();
    return { data: data?.[0] ?? null, error };
  }

  async single() {
    const { data, error } = this.run();
    if (!error && data?.length !== 1) return { data: null, error: { message: "not exactly one row" } };
    return { data: data?.[0] ?? null, error };
  }

  then<T>(onFulfilled: (value: ReturnType<Query["run"]>) => T) {
    return Promise.resolve(this.run()).then(onFulfilled);
  }
}

/** SQL 에서 `default null` 인 인자 — 빼고 불러도 되고, 넣어도 된다 */
const OPTIONAL_PARAMS: Record<string, readonly string[]> = {
  start_web_conversion: ["p_email_hmac"],
};

const PARAMS: Record<string, readonly string[]> = {
  start_web_conversion: [
    "p_user_id",
    "p_problem_count",
    "p_pdf_name",
    "p_request_id",
    "p_image_hashes",
    "p_free_limit",
    "p_max_problems",
  ],
  begin_web_item: [
    "p_conversion_id",
    "p_user_id",
    "p_idx",
    "p_image_sha256",
    "p_max_attempts",
    "p_max_age_minutes",
    "p_running_grace_seconds",
  ],
  record_web_item: [
    "p_conversion_id",
    "p_user_id",
    "p_idx",
    "p_attempt",
    "p_ok",
    "p_error_code",
    "p_cost_usd",
    "p_running_grace_seconds",
  ],
  settle_web_conversion: ["p_conversion_id", "p_user_id", "p_reason", "p_running_grace_seconds"],
  finalize_conversion: ["p_conversion_id", "p_user_id", "p_status"],
  complete_conversion_with_refund: ["p_conversion_id", "p_user_id", "p_failed_count"],
};

const iso = (ms: number) => new Date(ms).toISOString();

/** 0032 email_identity_resolve 를 옮긴 것 — 아무것도 쓰지 않고 '적을 값'만 계산한다. */
function resolveEmailIdentity(db: DbControl, own: Row, emailHmac: string) {
  const alias = normalizeEmailAlias(String(own.email ?? ""));
  const ownUsed = Number(own.web_free_used ?? 0);
  const others = db.tables.profiles.filter(
    (p) =>
      p.id !== own.id &&
      ((Array.isArray(p.email_hmacs) && p.email_hmacs.includes(emailHmac)) ||
        // SQL: alias 가 null 이면 비교가 null 이라 걸리지 않는다
        (alias !== null && normalizeEmailAlias(String(p.email ?? "")) === alias))
  );
  const otherUsed = Math.max(0, ...others.map((p) => Number(p.web_free_used ?? 0)));
  // 원장: expires_at > now() 인 행만(시험이 만료를 정하지 않은 행은 만료되지 않은 것)
  const expiresAt = db.ledgerExpiresAt.get(emailHmac);
  const ledgerUsed = expiresAt === undefined || expiresAt > db.now() ? (db.ledger.get(emailHmac) ?? 0) : 0;
  const target = Math.max(otherUsed, ledgerUsed);
  const hmacs = Array.isArray(own.email_hmacs) ? (own.email_hmacs as string[]) : [];
  return {
    webFreeUsed: Math.max(ownUsed, target),
    webFreeInherited: Number(own.web_free_inherited ?? 0) + Math.max(target - ownUsed, 0),
    emailHmacs: hmacs.includes(emailHmac) ? hmacs : [...hmacs, emailHmac],
  };
}

function runRpc(db: DbControl, name: string, a: Row): Row {
  const { tables } = db;
  const now = db.now();
  const profile = tables.profiles.find((p) => p.id === a.p_user_id) as
    | (Row & { credits: number; web_free_used: number; expires_at: string | null })
    | undefined;
  const paid = tables.payments.some((p) => p.user_id === a.p_user_id && p.status === "completed" && (p.amount as number) > 0);
  const webConversion = () =>
    tables.conversions.find((c) => c.id === a.p_conversion_id && c.user_id === a.p_user_id && c.source === "web") as
      | (Row & { status: string; credits_used: number; refunded_credits: number; web_free_reserved: number })
      | undefined;
  const itemsOf = (id: unknown) =>
    tables.web_convert_items.filter((i) => i.conversion_id === id) as Array<
      Row & { idx: number; status: string; attempts: number; updated_at: string; error_code: string | null }
    >;
  const alive = (id: unknown, graceSeconds: number) =>
    itemsOf(id).filter((i) => i.status === "running" && Date.parse(i.updated_at) > now - graceSeconds * 1000).length;

  switch (name) {
    case "start_web_conversion": {
      const count = a.p_problem_count as number;
      const hashes = a.p_image_hashes as string[];
      // 한도 인자가 비면 SQL 의 NULL 비교가 상한을 통째로 건너뛰므로 먼저 거절한다
      const max = a.p_max_problems as number | null;
      const free = a.p_free_limit as number | null;
      if (max === null || max < 1 || free === null || free < 0) return { success: false, error: "invalid_limits" };
      // SQL: p_request_id is null or btrim(p_request_id) = '' (btrim 은 기본이 스페이스만)
      if (typeof a.p_request_id !== "string" || a.p_request_id.replace(/^ +| +$/g, "") === "") {
        return { success: false, error: "invalid_request_id" };
      }
      if (!(count >= 1 && count <= (a.p_max_problems as number))) return { success: false, error: "invalid_count" };
      if (hashes.length !== count || !hashes.every((h) => /^[0-9a-f]{64}$/.test(h))) {
        return { success: false, error: "invalid_hashes" };
      }
      // 이메일 지문(0032): 있으면 형식(64자 소문자 16진수)을 본다. null 이면 이어받기 없음
      const emailHmac = (a.p_email_hmac ?? null) as string | null;
      if (emailHmac !== null && !/^[0-9a-f]{64}$/.test(emailHmac)) return { success: false, error: "invalid_email_hmac" };
      if (!profile) return { success: false, error: "user_not_found" };
      const limit = a.p_free_limit as number;
      const existing = tables.conversions.find((c) => c.user_id === a.p_user_id && c.request_id === a.p_request_id);
      if (existing) {
        const stored = itemsOf(existing.id).sort((x, y) => x.idx - y.idx).map((i) => i.image_sha256);
        if (existing.source !== "web" || existing.credits_used !== count || stored.join() !== hashes.join()) {
          return { success: false, error: "request_mismatch" };
        }
        return {
          success: true,
          replayed: true,
          conversion_id: existing.id,
          remaining_credits: profile.credits,
          paid,
          web_free_remaining: paid ? null : Math.max(limit - profile.web_free_used, 0),
        };
      }
      if (profile.expires_at && Date.parse(profile.expires_at) < now) {
        return { success: false, error: "expired", expires_at: profile.expires_at };
      }
      if (profile.credits < count) {
        return { success: false, error: "insufficient_credits", credits: profile.credits, required: count };
      }
      // 같은 메일함의 흔적(0032 email_identity_resolve)에서 큰 값을 이어받는다 — 재생·만료·잔액 부족 판정 '뒤'(SQL 과 같은 순서).
      // 흔적 = ① 다른 활성 계정(지문 목록에 이 지문이 있거나 로그인 이메일의 별칭 정규형이 같음) ② 탈퇴 원장(보유 기간 안의 행)
      const identity = emailHmac === null ? null : resolveEmailIdentity(db, profile, emailHmac);
      const freeUsed = identity?.webFreeUsed ?? profile.web_free_used;
      const record = () => {
        // SQL: 거절·차감 두 갈래 모두 지문 목록·이어받은 몫을 같이 적는다(지문이 있을 때만)
        if (!identity) return;
        profile.email_hmacs = identity.emailHmacs;
        profile.web_free_inherited = identity.webFreeInherited;
      };
      if (!paid && freeUsed + count > limit) {
        // 거절해도 이어받은 값은 남긴다
        profile.web_free_used = freeUsed;
        record();
        return { success: false, error: "web_free_limit", remaining: Math.max(limit - freeUsed, 0) };
      }
      const reserve = paid ? 0 : count;
      profile.credits -= count;
      profile.web_free_used = freeUsed + reserve;
      record();
      const id = randomUUID();
      tables.conversions.push({
        id,
        user_id: a.p_user_id,
        pdf_name: a.p_pdf_name,
        status: "started",
        source: "web",
        created_at: iso(now),
        request_id: a.p_request_id,
        credits_used: count,
        refunded_credits: 0,
        web_free_reserved: reserve,
        web_last_activity_at: iso(now),
        web_outage_logged_at: null,
        ai_solution_count: 0,
        ai_solution_credits: 0,
      });
      hashes.forEach((h, idx) =>
        tables.web_convert_items.push({
          conversion_id: id,
          idx,
          image_sha256: h,
          status: "pending",
          attempts: 0,
          error_code: null,
          est_cost_usd: 0,
          updated_at: iso(now),
        })
      );
      return {
        success: true,
        conversion_id: id,
        remaining_credits: profile.credits,
        paid,
        web_free_remaining: paid ? null : limit - profile.web_free_used,
      };
    }
    case "begin_web_item": {
      const conv = webConversion();
      const deny = (error: string) => ({ allowed: false, error });
      if (!conv) return deny("not_found");
      if (conv.status === "cancelling") return deny("cancelling");
      if (conv.status !== "started") return deny("already_settled");
      if (Date.parse(conv.created_at as string) <= now - (a.p_max_age_minutes as number) * 60_000) return deny("not_active");
      const item = itemsOf(conv.id).find((i) => i.idx === a.p_idx);
      if (!item) return deny("bad_index");
      if (item.image_sha256 !== (a.p_image_sha256 as string).toLowerCase()) return deny("image_mismatch");
      if (item.status === "ok") return deny("already_ok");
      if (item.status === "running" && Date.parse(item.updated_at) > now - (a.p_running_grace_seconds as number) * 1000) {
        return deny("already_running");
      }
      // 읽을 수 없는 문제·그만둔 칸은 다시 해도 같은 결과라 재시도를 막는다(일부러 실패시켜 AI 비용을 늘리는 길 차단)
      if (item.status === "failed" && (item.error_code === "unreadable" || item.error_code === "cancelled")) {
        return deny("not_retryable");
      }
      if (item.attempts >= (a.p_max_attempts as number)) return deny("attempts_exhausted");
      Object.assign(item, { status: "running", attempts: item.attempts + 1, error_code: null, updated_at: iso(now) });
      conv.web_last_activity_at = iso(now);
      return { allowed: true, attempt: item.attempts, is_free: conv.web_free_reserved > 0 };
    }
    case "record_web_item": {
      const conv = webConversion();
      if (!conv) return { success: false, error: "not_found" };
      const item = itemsOf(conv.id).find((i) => i.idx === a.p_idx);
      // SQL: NULL·NaN 은 0, 0~100 USD 로 자른다
      const rawCost = Number(a.p_cost_usd ?? 0);
      const cost = Number.isNaN(rawCost) ? 0 : Math.min(Math.max(rawCost, 0), 100);
      if (item) item.est_cost_usd = (item.est_cost_usd as number) + cost;
      if (conv.status !== "started" && conv.status !== "cancelling") {
        return { success: true, counted: false, error: "already_settled" };
      }
      if (!item || item.status !== "running" || item.attempts !== a.p_attempt) {
        return { success: true, counted: false, error: "stale_attempt" };
      }
      const ok = a.p_ok === true;
      Object.assign(item, {
        status: ok ? "ok" : "failed",
        error_code: ok ? null : String(a.p_error_code ?? "other").slice(0, 40),
        updated_at: iso(now),
      });
      conv.web_last_activity_at = iso(now);
      return {
        success: true,
        counted: true,
        ok,
        settle_now: conv.status === "cancelling" && alive(conv.id, a.p_running_grace_seconds as number) === 0,
      };
    }
    case "settle_web_conversion": {
      const conv = webConversion();
      if (!profile || !conv) return { success: false, error: "not_found" };
      const items = itemsOf(conv.id);
      const outage = items.some((i) => i.error_code === "service_outage");
      const open = conv.status === "started" || conv.status === "cancelling";
      let logged = false;
      if (a.p_reason === "breaker" && outage && open && !conv.web_outage_logged_at) {
        conv.web_outage_logged_at = iso(now);
        logged = true;
        tables.error_logs.push({ user_id: a.p_user_id, conversion_id: conv.id, error_type: "conversion_error" });
      }
      const common = () => ({
        new_credits: profile.credits,
        web_free_used: profile.web_free_used,
        web_free_reserved: conv.web_free_reserved,
        provider_outage: outage,
        outage_logged: logged,
      });
      if (!open) {
        return {
          success: true,
          replayed: true,
          status: conv.status,
          ok_count: conv.credits_used - conv.refunded_credits,
          refunded: conv.refunded_credits,
          ...common(),
        };
      }
      const running = alive(conv.id, a.p_running_grace_seconds as number);
      if (running > 0) {
        if (conv.status === "started") Object.assign(conv, { status: "cancelling", web_last_activity_at: iso(now) });
        return { success: true, pending: true, status: "cancelling", running, ...common() };
      }
      for (const item of items) {
        if (item.status === "pending" || item.status === "running") {
          Object.assign(item, { status: "failed", error_code: item.error_code ?? `settled_${a.p_reason}` });
        }
      }
      const okCount = Math.min(items.filter((i) => i.status === "ok").length, conv.credits_used);
      const refund = conv.credits_used - okCount;
      const release = conv.web_free_reserved - Math.min(okCount, conv.web_free_reserved);
      Object.assign(conv, { status: okCount > 0 ? "completed" : "failed", refunded_credits: refund });
      profile.credits += refund;
      profile.web_free_used = Math.max(profile.web_free_used - release, 0);
      return { success: true, status: conv.status, ok_count: okCount, refunded: refund, ...common() };
    }
    case "finalize_conversion":
    case "complete_conversion_with_refund": {
      if (name === "finalize_conversion" && a.p_status !== "completed" && a.p_status !== "failed") {
        return { success: false, error: "invalid_status" };
      }
      const conv = tables.conversions.find(
        (c) => c.id === a.p_conversion_id && c.user_id === a.p_user_id && c.status === "started" && c.source === "app"
      ) as (Row & { credits_used: number }) | undefined;
      if (!conv || !profile) return { success: false, error: "not_pending" };
      const status = name === "finalize_conversion" ? (a.p_status as string) : "completed";
      const refund =
        name === "finalize_conversion"
          ? status === "failed"
            ? conv.credits_used
            : 0
          : // SQL: least(greatest(coalesce(p_failed_count, 0), 0), credits_used) — 음수·null 은 0 으로 본다
            Math.min(Math.max(Number(a.p_failed_count ?? 0) || 0, 0), conv.credits_used);
      Object.assign(conv, { status, refunded_credits: refund });
      profile.credits += refund;
      // SQL: complete_conversion_with_refund 는 new_credits(환불이 있을 때만 값, 없으면 null)도 돌려준다
      return name === "finalize_conversion"
        ? { success: true, status, refunded: refund }
        : { success: true, status, refunded: refund, new_credits: refund > 0 ? profile.credits : null };
    }
    default:
      throw new Error(`unknown rpc ${name}`);
  }
}

export function fakeAdminClient(db: DbControl) {
  return {
    from(table: keyof Tables) {
      return new Query(db, table);
    },
    async rpc(name: string, args: Row) {
      db.rpcCalls.push({ name, args });
      if (db.rpcErrors[name]) return { data: null, error: { message: db.rpcErrors[name] } };
      const expected = PARAMS[name];
      const optional = OPTIONAL_PARAMS[name] ?? [];
      const given = Object.keys(args);
      // 필수 인자는 모두 있어야 하고, 필수·선택 밖의 이름은 없어야 한다(PostgREST 가 함수를 못 찾는 경우)
      if (
        !expected ||
        !expected.every((key) => given.includes(key)) ||
        !given.every((key) => expected.includes(key) || optional.includes(key))
      ) {
        return { data: null, error: { message: `Could not find the function ${name}(${given.join(", ")})` } };
      }
      return { data: runRpc(db, name, args), error: null };
    },
  };
}
