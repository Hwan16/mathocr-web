// 파일함 라우트 시험의 가짜 DB·저장소 — world.ts(쿠키 로그인·가짜 Redis·시계)에 끼워 쓴다(world().admin 을 바꿔 둔다).
//
// stored_files 의 조건부 UPDATE/DELETE 를 '한 문장에 조건 검사와 쓰기가 같이 일어나는 것'으로 흉내 낸다(Postgres 한 줄 잠금과 같은 성질).
// 경합은 hooks 로 끼워 넣는다 — 지정한 일이 일어나기 직전에 다른 요청의 결과를 적어 둔다.
// 이 가짜는 SQL 이 아니다: 여기 없는 조건(or·ilike 등)은 일부러 만들지 않았다(쓰면 TypeError 로 바로 드러난다).
// id·user_id 는 실제 DB 의 uuid 칸처럼 본다 — 모양이 틀리면 조회 오류, 대소문자는 같은 값(저장소 경로는 대소문자를 가린다).

import { world } from "./world.ts";

type Row = Record<string, unknown>;

const UUID_COLUMNS = new Set(["id", "user_id"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface FileBoxHooks {
  /** 저장소에 올리기 직전 */
  beforeUpload?: (path: string) => unknown;
  /** 저장소에 올린 직후 */
  afterUpload?: (path: string) => unknown;
  /** 저장소 목록을 읽기 직전(시계를 보내 '오래 걸림'을 흉내) */
  beforeList?: (prefix: string) => unknown;
  /** stored_files 의 UPDATE 를 실행하기 직전(patch 를 보고 어느 단계인지 가린다) */
  beforeUpdate?: (patch: Row) => unknown;
  /** stored_files 의 DELETE 를 실행하기 직전 */
  beforeDelete?: () => unknown;
}

export interface FileBoxFake {
  tables: Record<string, Row[]>;
  objects: Map<string, { bytes: Uint8Array; contentType: string }>;
  /** 저장소에 일어난 쓰기(upload·remove)의 기록 — '아무것도 쓰지 않았다'를 확인한다 */
  writes: string[];
  lists: string[];
  /** 지운 auth 계정 */
  deletedUsers: string[];
  hooks: FileBoxHooks;
  errors: {
    upload?: string;
    remove?: string;
    list?: string;
    /** 이 patch 의 UPDATE 를 오류로 답한다(applied=true 면 쓰고 나서 오류 — 응답만 잃은 경우) */
    update?: (patch: Row) => null | { message: string; applied: boolean };
    select?: string;
    upsert?: { message: string; code?: string };
    /** 받기용 서명 URL 을 못 만든다 */
    signedUrl?: string;
  };
}

const compare = (a: unknown, b: unknown) => {
  const x = typeof a === "string" && /^\d{4}-\d\d-\d\dT/.test(a) ? Date.parse(a) : (a as number);
  const y = typeof b === "string" && /^\d{4}-\d\d-\d\dT/.test(b as string) ? Date.parse(b as string) : (b as number);
  return x < y ? -1 : x > y ? 1 : 0;
};

class Query {
  private filters: Array<(row: Row) => boolean> = [];
  private op: "select" | "update" | "delete" | "insert" | "upsert" = "select";
  private patch: Row = {};
  private returning: string[] | null = null;
  private columns: string[] | null = null;
  private max: number | null = null;
  private window: [number, number] | null = null;
  private sort: { column: string; ascending: boolean } | null = null;
  private typeError: string | null = null;
  private fake: FileBoxFake;
  private table: string;

  constructor(fake: FileBoxFake, table: string) {
    this.fake = fake;
    this.table = table;
  }

  select(columns = "*") {
    const list = columns === "*" ? null : columns.split(",").map((c) => c.trim());
    if (this.op === "select") this.columns = list;
    else this.returning = list ?? [];
    return this;
  }
  update(patch: Row) {
    this.op = "update";
    this.patch = patch;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  insert(row: Row) {
    this.op = "insert";
    this.patch = row;
    return this;
  }
  upsert(row: Row) {
    this.op = "upsert";
    this.patch = row;
    return this;
  }
  private where(test: (row: Row) => boolean) {
    this.filters.push(test);
    return this;
  }
  /** 비교할 값 — uuid 칸이면 모양을 보고 소문자로 */
  private value(column: string, value: unknown): unknown {
    if (!UUID_COLUMNS.has(column)) return value;
    if (typeof value !== "string" || !UUID.test(value)) this.typeError = `invalid input syntax for type uuid: "${String(value)}"`;
    return String(value).toLowerCase();
  }
  private stored(column: string, row: Row): unknown {
    return UUID_COLUMNS.has(column) ? String(row[column]).toLowerCase() : row[column];
  }
  eq(column: string, value: unknown) {
    const wanted = this.value(column, value);
    return this.where((r) => this.stored(column, r) === wanted);
  }
  in(column: string, values: unknown[]) {
    const wanted = values.map((v) => this.value(column, v));
    return this.where((r) => wanted.includes(this.stored(column, r)));
  }
  is(column: string, value: null) {
    return this.where((r) => (r[column] ?? null) === value);
  }
  not(column: string, operator: "is", value: null) {
    return this.where((r) => (r[column] ?? null) !== value);
  }
  lt(column: string, value: unknown) {
    return this.where((r) => r[column] !== null && r[column] !== undefined && compare(r[column], value) < 0);
  }
  gt(column: string, value: unknown) {
    return this.where((r) => r[column] !== null && r[column] !== undefined && compare(r[column], value) > 0);
  }
  order(column: string, options?: { ascending?: boolean }) {
    this.sort = { column, ascending: options?.ascending ?? true };
    return this;
  }
  limit(count: number) {
    this.max = count;
    return this;
  }
  range(from: number, to: number) {
    this.window = [from, to];
    return this;
  }

  private pick(row: Row, columns: string[] | null): Row {
    return columns && columns.length ? Object.fromEntries(columns.map((c) => [c, row[c] ?? null])) : { ...row };
  }

  private async run(): Promise<{ data: Row[] | null; error: { message: string; code?: string } | null; count?: number }> {
    const rows = (this.fake.tables[this.table] ??= []);
    if (this.typeError) return { data: null, error: { message: this.typeError, code: "22P02" } };
    if (this.op === "upsert" && this.fake.errors.upsert) return { data: null, error: this.fake.errors.upsert };
    if (this.op === "select") {
      if (this.fake.errors.select) return { data: null, error: { message: this.fake.errors.select } };
      let found = rows.filter((r) => this.filters.every((f) => f(r)));
      if (this.sort) {
        const { column, ascending } = this.sort;
        found = [...found].sort((a, b) => compare(a[column], b[column]) * (ascending ? 1 : -1));
      }
      const count = found.length;
      if (this.window) found = found.slice(this.window[0], this.window[1] + 1);
      if (this.max !== null) found = found.slice(0, this.max);
      return { data: found.map((r) => this.pick(r, this.columns)), error: null, count };
    }
    if (this.op === "insert" || this.op === "upsert") {
      rows.push({ ...this.patch });
      return { data: [{ ...this.patch }], error: null };
    }
    if (this.table === "stored_files") {
      if (this.op === "update") await this.fake.hooks.beforeUpdate?.(this.patch);
      else await this.fake.hooks.beforeDelete?.();
    }
    const failure = this.op === "update" ? this.fake.errors.update?.(this.patch) : null;
    if (failure && !failure.applied) return { data: null, error: { message: failure.message } };
    // 조건 검사와 쓰기 사이에 await 가 없다 — 한 문장과 같다
    const matched = rows.filter((r) => this.filters.every((f) => f(r)));
    if (this.op === "update") for (const r of matched) Object.assign(r, this.patch);
    else this.fake.tables[this.table] = rows.filter((r) => !matched.includes(r));
    if (failure) return { data: null, error: { message: failure.message } };
    return { data: this.returning ? matched.map((r) => this.pick(r, this.returning)) : null, error: null };
  }

  async maybeSingle() {
    const { data, error } = await this.run();
    return { data: data?.[0] ?? null, error };
  }
  async single() {
    return this.maybeSingle();
  }
  then<T>(onFulfilled: (value: Awaited<ReturnType<Query["run"]>>) => T, onRejected?: (reason: unknown) => T) {
    return this.run().then(onFulfilled, onRejected);
  }
}

function storageBucket(fake: FileBoxFake) {
  return {
    async upload(path: string, bytes: Uint8Array, options: { contentType?: string; upsert?: boolean } = {}) {
      await fake.hooks.beforeUpload?.(path);
      if (fake.errors.upload) return { data: null, error: { message: fake.errors.upload } };
      if (fake.objects.has(path) && !options.upsert) return { data: null, error: { message: "The resource already exists" } };
      fake.writes.push(`upload ${path}`);
      fake.objects.set(path, { bytes: new Uint8Array(bytes), contentType: options.contentType ?? "" });
      await fake.hooks.afterUpload?.(path);
      return { data: { path }, error: null };
    },
    async remove(paths: string[]) {
      if (fake.errors.remove) return { data: null, error: { message: fake.errors.remove } };
      for (const path of paths) {
        fake.writes.push(`remove ${path}`);
        fake.objects.delete(path);
      }
      return { data: [], error: null };
    },
    async info(path: string) {
      const found = fake.objects.get(path);
      return found ? { data: { size: found.bytes.byteLength }, error: null } : { data: null, error: { message: "Object not found" } };
    },
    async list(prefix: string, options: { limit?: number; search?: string } = {}) {
      await fake.hooks.beforeList?.(prefix);
      fake.lists.push(`${prefix} limit=${options.limit ?? 100}`);
      if (fake.errors.list) return { data: null, error: { message: fake.errors.list } };
      const names = new Map<string, { name: string; id: string | null }>();
      for (const path of fake.objects.keys()) {
        if (!path.startsWith(`${prefix}/`)) continue;
        const rest = path.slice(prefix.length + 1);
        const slash = rest.indexOf("/");
        const name = slash < 0 ? rest : rest.slice(0, slash);
        names.set(name, { name, id: slash < 0 ? `obj-${name}` : null });
      }
      return { data: [...names.values()].slice(0, options.limit ?? 100), error: null };
    },
    async createSignedUrl(path: string) {
      if (fake.errors.signedUrl) return { data: null, error: { message: fake.errors.signedUrl } };
      if (!fake.objects.has(path)) return { data: null, error: { message: "Object not found" } };
      return { data: { signedUrl: `https://storage.test/sign/${path}?token=t` }, error: null };
    },
    async createSignedUploadUrl(path: string) {
      return { data: { signedUrl: `https://storage.test/upload/${path}` }, error: null };
    },
  };
}

/** world() 의 admin 을 파일함용 가짜로 바꾼다. */
export function installFileBoxFake(): FileBoxFake {
  const fake: FileBoxFake = {
    tables: { stored_files: [], profiles: [], file_box_purges: [], conversion_reports: [], payments: [], ai_usage_log: [] },
    objects: new Map(),
    writes: [],
    lists: [],
    deletedUsers: [],
    hooks: {},
    errors: {},
  };
  const admin = {
    from: (table: string) => new Query(fake, table),
    rpc: async () => ({ data: null, error: null }),
    storage: { from: () => storageBucket(fake) },
    auth: { admin: { deleteUser: async (id: string) => (fake.deletedUsers.push(id), { error: null }) } },
  };
  world().admin = admin as unknown as ReturnType<typeof world>["admin"];
  return fake;
}

export const HOUR = 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

/** 올리기를 마친 보관 줄 하나(기본: 하루 전 만들어 한 달 남은 file.hwp) */
export function seedStoredFile(fake: FileBoxFake, userId: string, patch: Row = {}): Row {
  const now = Date.now();
  const id = (patch.id as string | undefined) ?? crypto.randomUUID();
  const row: Row = {
    id,
    user_id: userId,
    file_name: "중간고사.hwpx",
    size_bytes: 10,
    problem_count: 3,
    solution_count: 0,
    figure_count: 0,
    preview: null,
    has_preview_image: false,
    created_at: iso(now - 24 * HOUR),
    uploaded_at: iso(now - 24 * HOUR),
    expires_at: iso(now + 30 * 24 * HOUR),
    file_deleted_at: null,
    deleted_at: null,
    share_token: null,
    object_name: "file.hwp",
    pending_nonce: null,
    pending_upload_at: null,
    replaced_at: null,
    ...patch,
  };
  fake.tables.stored_files.push(row);
  const folder = `${userId}/${id}`;
  fake.objects.set(`${folder}/${row.object_name as string}`, { bytes: hangulBytes("old"), contentType: "application/octet-stream" });
  fake.objects.set(`${folder}/preview.png`, { bytes: new Uint8Array([1]), contentType: "image/png" });
  return row;
}

export const rowOf = (fake: FileBoxFake, id: unknown) => fake.tables.stored_files.find((r) => r.id === id) as Row | undefined;

/** 앞 8바이트가 한글 파일(HWPX=ZIP)인 바이트 */
export function hangulBytes(tag: string, size = 0): Uint8Array {
  const head = [0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00];
  const body = new TextEncoder().encode(tag);
  const out = new Uint8Array(Math.max(size, head.length + body.length));
  out.set(head);
  out.set(body, head.length);
  return out;
}
