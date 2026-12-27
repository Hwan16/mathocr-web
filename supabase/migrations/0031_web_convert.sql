-- ============================================================
-- 0031_web_convert.sql (2026-12-11, 웹에서 바로 변환 — D-064)
--
-- 왜: 홈페이지에서 올린 시험지를 서버가 인식하고 서버가 정산하는 '웹 체험판'용 DB.
--     앱 변환과 같은 conversions 표를 쓰되, 정산을 브라우저 자기 보고에 맡기지 않는다.
-- 무엇:
--   1) conversions.source / web_free_reserved / web_last_activity_at / web_outage_logged_at,
--      status 에 'cancelling' 추가
--   2) profiles.web_free_used — 결제한 적 없는 계정의 웹 누적 사용 문제 수(B2)
--   3) web_convert_items — 문제 칸별 상태·이미지 지문(SHA-256). 인식 내용은 저장하지 않는다
--   4) RPC start_web_conversion / begin_web_item / record_web_item / settle_web_conversion
--   5) deduct_credits / finalize_conversion / complete_conversion_with_refund 는 앱 행만 다룬다
--   6) stored_files 파일 교체용 칸(브라우저 조립)
--   7) finalize_conversion / complete_conversion_with_refund / reward_report 는 profiles 부터 잠근다
--
-- ── 잠금 순서 (0031·0032 와 앞으로 만드는 함수 모두) ─────────────────────────────
--   ① 같은 메일함 잠금(advisory, 한 트랜잭션에 하나)
--   ② auth.users 행 ― 계정 삭제만 잡는다
--   ③ profiles 행
--   ④ email_abuse_ledger 행(여러 개면 지문 순)
--   ⑤ conversions 등 profiles 를 가리키는 행(conversion_reports·stored_files …)
--   ⑥ web_convert_items
--   건너뛰는 것은 되지만, 뒤 번호를 잡은 채 앞 번호를 잡지 않는다.
--   ⚠️ 한 트랜잭션에서 같은 profiles 행을 두 번 UPDATE 하지 않는다. 두 번째 UPDATE 는 외래키를
--      다시 확인하면서 ② 를 잠가, 탈퇴(② → ③)와 교착한다. (SELECT … FOR UPDATE 뒤의 UPDATE 한 번은 괜찮다)
--
--   경로                                                        잡는 순서
--   start_web_conversion                                        ①(지문 있을 때) → ③ → ⑤ 새 행 → ⑥ 새 행
--   begin_web_item · record_web_item                            ⑤ → ⑥ (③ 은 잡지 않는다)
--   settle_web_conversion                                       ③ → ⑤ → ⑥
--   deduct_credits                                              ③ → ⑤ 새 행
--   finalize_conversion(3시간 cron) · complete_conversion_with_refund   ③ → ⑤
--   reward_report                                               ③ → ⑤ conversion_reports
--   grant_signup_credits · apply_email_identity (0032)          ①(지문 있을 때) → ③
--   ledger_record_deletion (0032)                               ③ → ④
--   계정 삭제(로그인 서버·관리 화면, 0032 삭제 트리거 포함)         ② → ③ → ④ → ⑤ → ⑥ (바꿀 수 없어 나머지가 맞춘다)
--   파일함·오류 기록 INSERT(외래키 확인)                           ③ 공유 → ⑤ 공유
--   결제·프로모션 지급(0009·0013)                                  profiles 를 한 번만 고친다
-- 시험: tools/web_convert_db 의 10_lock_order 가 모든 두 요청 × 겹침 지점을 훑는다.
-- ──────────────────────────────────────────────────────────────────────────
--
-- 적용: Supabase SQL Editor에서 이 파일 전체를 한 번에 실행(전체가 한 트랜잭션).
--       다시 실행해도 안전하다. 반드시 0030까지 적용된 DB에 적용한다.
--       한산한 시간에 적용하고, 'lock timeout' 으로 실패하면 아무것도 바뀌지 않은 것이니
--       그대로 다시 실행한다.
-- 배포 순서: 이 마이그레이션 → 0032 → 웹 코드 배포. 이것만 먼저 적용해도 기존 앱은 그대로
--           동작한다(source 기본 'app', 예약분 기본 0).
-- ============================================================

begin;

-- 0. 운영 중 적용 안전장치
--    적용 전(0030까지) 함수들의 잠금 순서가 서로 반대다(차감 profiles→conversions,
--    완료·환불 conversions→profiles, 파일함 stored_files→profiles). 어느 순서로 잠가도 어떤 요청과는 엇갈릴 수 있으므로,
--    이 트랜잭션이 DB의 교착 검출(deadlock_timeout, 기본 1초)보다 먼저 포기하게 한다.
--    → 엇갈리면 죽는 쪽은 회원 요청이 아니라 이 마이그레이션이다. 1초 이상으로 늘리지 말 것.
set local lock_timeout = '700ms';
lock table public.profiles, public.conversions, public.stored_files in access exclusive mode;

-- 1. 칸·제약 추가 (profiles → conversions, stored_files 는 11절)
alter table public.profiles
  add column if not exists web_free_used integer not null default 0;

do $$ begin
  alter table public.profiles
    add constraint profiles_web_free_used_nonneg check (web_free_used >= 0);
exception when duplicate_object then null; end $$;

alter table public.conversions
  add column if not exists source text not null default 'app',
  add column if not exists web_free_reserved integer not null default 0,
  add column if not exists web_last_activity_at timestamptz null,
  add column if not exists web_outage_logged_at timestamptz null;  -- 장애 중단 기록은 변환당 1번

do $$ begin
  alter table public.conversions
    add constraint conversions_source_check check (source in ('app', 'web'));
exception when duplicate_object then null; end $$;

-- status 에 'cancelling' 추가 (지금 허용값 started/completed/failed).
-- 운영 DB의 제약 이름을 짐작하지 않는다 — status 를 검사하는 CHECK 를 찾아 모두 지운다.
-- (이름이 다르면 'drop constraint if exists conversions_status_check' 는 조용히 넘어가고
--  옛 제약이 남아 첫 'cancelling' 전환이 CHECK 위반으로 실패한다)
do $$
declare r record;
begin
  for r in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.conversions'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%status%'
      and pg_get_constraintdef(c.oid) ilike '%started%'
  loop
    execute format('alter table public.conversions drop constraint %I', r.conname);
  end loop;
end $$;
alter table public.conversions
  add constraint conversions_status_check
  check (status in ('started', 'cancelling', 'completed', 'failed'));

create index if not exists idx_conversions_web_open
  on public.conversions (created_at)
  where source = 'web' and status in ('started', 'cancelling');

-- 2. 문제 칸 표 (서버 전용)
create table if not exists public.web_convert_items (
  conversion_id uuid not null references public.conversions(id) on delete cascade,
  idx           smallint not null check (idx >= 0),
  image_sha256  text not null check (image_sha256 ~ '^[0-9a-f]{64}$'),  -- 칸에 묶인 이미지 지문
  status        text not null default 'pending'
                check (status in ('pending', 'running', 'ok', 'failed')),
  attempts      smallint not null default 0,
  error_code    text null,  -- 'service' | 'service_outage' | 'unreadable' | 'auth' | 'cancelled' | 'internal' | 'settled_*' — 코드만(내용 저장 금지)
  est_cost_usd  numeric(10, 6) not null default 0,
  updated_at    timestamptz not null default now(),  -- running 이면 '이번 시도 시작 시각'
  primary key (conversion_id, idx)
);
alter table public.web_convert_items enable row level security;  -- 정책 없음
revoke all on table public.web_convert_items from public, anon, authenticated;
grant select, insert, update, delete on table public.web_convert_items to service_role;

-- 2-1. 재생 검증 도우미 (재생·동시 충돌 두 분기가 함께 씀 — 외부 호출 불가)
create or replace function public.web_conversion_replay(
  p_user_id uuid,
  p_request_id text,
  p_problem_count integer,
  p_image_hashes text[],
  p_credits integer,
  p_free_used integer,
  p_paid boolean,
  p_free_limit integer
)
returns jsonb as $$
declare
  v_row record;
  v_hashes text[];
begin
  select id, source, credits_used into v_row
  from public.conversions
  where user_id = p_user_id and request_id = p_request_id;
  if not found then
    return null;  -- 재생할 행 없음
  end if;
  select array_agg(image_sha256 order by idx) into v_hashes
  from public.web_convert_items where conversion_id = v_row.id;
  if v_row.source <> 'web'
     or v_row.credits_used <> p_problem_count
     or v_hashes is distinct from p_image_hashes then
    return jsonb_build_object('success', false, 'error', 'request_mismatch');
  end if;
  return jsonb_build_object(
    'success', true, 'replayed', true,
    'conversion_id', v_row.id,
    'remaining_credits', p_credits,
    'paid', p_paid,
    'web_free_remaining', case when p_paid then null
                               else greatest(p_free_limit - p_free_used, 0) end
  );
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

-- 3. 시작: B2·잔액·만료·멱등 확인 + 선차감 + 행·칸·지문 생성
--    잠금: (같은 메일함 잠금) → profiles(FOR UPDATE) → conversions(insert) → web_convert_items(insert)
--          profiles UPDATE 는 어느 갈래든 한 번뿐(머리 주석의 ⚠️)
--    p_email_hmac 을 주면 같은 메일함(탈퇴 원장·다른 계정)의 웹 무료 사용 수를 먼저 이어받는다.
--    그 일에 쓰는 email_identity_resolve·apply_email_identity 는 0032 가 만든다
--    → 서버가 지문을 보내기 전에 0032 가 있어야 한다.
drop function if exists public.start_web_conversion(uuid, integer, text, text, text[], integer, integer);
create or replace function public.start_web_conversion(
  p_user_id uuid,
  p_problem_count integer,
  p_pdf_name text,
  p_request_id text,         -- 라우트가 UUID 형식을 먼저 확인. 여기서는 null·공백만 거절
  p_image_hashes text[],     -- 칸 순서대로 SHA-256(소문자 16진수 64자 — 라우트가 소문자로 정규화), 개수 = 문제 수
  p_free_limit integer,      -- 5 (서버 상수)
  p_max_problems integer,    -- 첫 판 5, MVP 30
  p_email_hmac text default null  -- 로그인 이메일의 지문(src/lib/email-ledger.ts). null 이면 이어받기 없음
)
returns jsonb as $$
declare
  v_credits integer;
  v_expires_at timestamptz;
  v_free_used integer;
  v_paid boolean;
  v_reserve integer;
  v_conversion_id uuid;
  v_replay jsonb;
  v_email_hmacs text[];        -- 아래 둘은 지문이 있을 때만(0032)
  v_free_inherited integer;
begin
  -- 검증 순서 = 한도 인자 → request_id → 문제 수 → 해시 → 이메일 지문.
  -- SQL 의 NULL 비교는 '참도 거짓도 아님'이라, 한도가 NULL 이면 아래 상한·B2 비교가 통째로 건너뛰어진다.
  -- 서버 설정 오류(env 파싱 실패 등)이므로 라우트는 이 오류를 500 으로 바꾼다(회원 잘못이 아님).
  if p_max_problems is null or p_max_problems < 1
     or p_free_limit is null or p_free_limit < 0 then
    return jsonb_build_object('success', false, 'error', 'invalid_limits');
  end if;
  if p_request_id is null or btrim(p_request_id) = '' then
    return jsonb_build_object('success', false, 'error', 'invalid_request_id');
  end if;
  if p_problem_count is null or p_problem_count < 1 or p_problem_count > p_max_problems then
    return jsonb_build_object('success', false, 'error', 'invalid_count');
  end if;
  -- 해시 배열: 1차원(2차원 배열은 array_length(…,1) 을 속이고 unnest 는 모든 칸을 펼친다),
  -- 원소 수(cardinality) = 문제 수, NULL 원소 없음(NULL !~ … 은 NULL 이라 검사를 빠져나간다)
  if p_image_hashes is null
     or array_ndims(p_image_hashes) is distinct from 1
     or cardinality(p_image_hashes) <> p_problem_count
     or exists (
       select 1 from unnest(p_image_hashes) h
       where h is null or h !~ '^[0-9a-f]{64}$'
     ) then
    return jsonb_build_object('success', false, 'error', 'invalid_hashes');
  end if;
  if p_email_hmac is not null then
    if p_email_hmac !~ '^[0-9a-f]{64}$' then
      return jsonb_build_object('success', false, 'error', 'invalid_email_hmac');
    end if;
    -- 같은 메일함의 두 계정이 동시에 시작해 무료 문제를 두 번 쓰지 못하게 줄 세운다.
    -- 반드시 profiles 행보다 먼저 잡는다(가입 지급 함수와 같은 순서 — 반대면 교착)
    perform pg_advisory_xact_lock(hashtextextended(p_email_hmac, 0));
  end if;

  select credits, expires_at, web_free_used
    into v_credits, v_expires_at, v_free_used
  from public.profiles where id = p_user_id
  for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'user_not_found');
  end if;

  -- 결제 회원 판정 (completed · amount > 0, 전액 환불(refunded) 제외)
  -- profiles 잠금 안에서 판정 — 결제 지급(grant_plan_credits)과는 profiles 잠금으로 직렬화
  v_paid := exists (
    select 1 from public.payments
    where user_id = p_user_id and status = 'completed' and amount > 0
  );

  -- 멱등 재생 (같은 request_id) — 출처·문제 수·지문이 모두 같을 때만 기존 결과
  -- (같은 계정의 동시 요청은 위 profiles 잠금으로 줄 서므로 뒤 요청은 여기서 앞 요청 행을 본다)
  v_replay := public.web_conversion_replay(p_user_id, p_request_id, p_problem_count,
                p_image_hashes, v_credits, v_free_used, v_paid, p_free_limit);
  if v_replay is not null then
    return v_replay;
  end if;

  if v_expires_at is not null and v_expires_at < now() then
    return jsonb_build_object('success', false, 'error', 'expired', 'expires_at', v_expires_at);
  end if;
  if v_credits < p_problem_count then
    return jsonb_build_object('success', false, 'error', 'insufficient_credits',
      'credits', v_credits, 'required', p_problem_count);
  end if;

  -- 이어받은 값으로 B2 를 본다 (0032 — 탈퇴 원장·같은 메일함 계정의 사용 수 중 큰 값).
  -- 여기서는 읽기만 한다. profiles 는 아래 두 갈래(거절·차감) 중 하나에서 '한 번만' 고친다.
  if p_email_hmac is not null then
    select o_email_hmacs, o_web_free_used, o_web_free_inherited
      into v_email_hmacs, v_free_used, v_free_inherited
    from public.email_identity_resolve(p_user_id, p_email_hmac);
  end if;

  if not v_paid and v_free_used + p_problem_count > p_free_limit then
    -- 거절해도 이어받은 값은 남긴다
    if p_email_hmac is not null then
      update public.profiles
      set email_hmacs = v_email_hmacs,
          web_free_used = v_free_used,
          web_free_inherited = v_free_inherited
      where id = p_user_id;
    end if;
    return jsonb_build_object('success', false, 'error', 'web_free_limit',
      'remaining', greatest(p_free_limit - v_free_used, 0));
  end if;
  v_reserve := case when v_paid then 0 else p_problem_count end;

  begin
    if p_email_hmac is null then  -- 0032 의 칸을 건드리지 않는 갈래(0031 만 적용된 상태에서도 동작)
      update public.profiles
      set credits = credits - p_problem_count,
          web_free_used = web_free_used + v_reserve
      where id = p_user_id;
    else
      update public.profiles
      set credits = credits - p_problem_count,
          web_free_used = v_free_used + v_reserve,
          web_free_inherited = v_free_inherited,
          email_hmacs = v_email_hmacs
      where id = p_user_id;
    end if;

    insert into public.conversions (
      user_id, pdf_name, problem_count, solution_count, credits_used, status,
      request_id, source, web_free_reserved, web_last_activity_at
    ) values (
      p_user_id, left(p_pdf_name, 255), p_problem_count, 0, p_problem_count, 'started',
      p_request_id, 'web', v_reserve, now()
    ) returning id into v_conversion_id;

    insert into public.web_convert_items (conversion_id, idx, image_sha256)
    select v_conversion_id, (t.ord - 1)::smallint, t.h
    from unnest(p_image_hashes) with ordinality as t(h, ord);
  exception when unique_violation then
    -- 동시 같은 request_id(방어용 — 위 profiles 잠금 때문에 보통 오지 않음):
    -- 이 블록의 변경(차감·이어받기)은 되돌려졌다. 이어받기만 다시 남기고,
    -- 재생 분기와 똑같이 출처·문제 수·지문을 검증해 돌려준다.
    if p_email_hmac is not null then
      perform public.apply_email_identity(p_user_id, p_email_hmac);
    end if;
    v_replay := public.web_conversion_replay(p_user_id, p_request_id, p_problem_count,
                  p_image_hashes, v_credits, v_free_used, v_paid, p_free_limit);
    if v_replay is null then raise; end if;
    return v_replay;
  end;

  return jsonb_build_object(
    'success', true,
    'conversion_id', v_conversion_id,
    'remaining_credits', v_credits - p_problem_count,
    'paid', v_paid,
    'web_free_remaining', case when v_paid then null
                               else p_free_limit - (v_free_used + v_reserve) end
  );
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

-- 4. 칸 시도 허가 (호출을 '시작된 변환'의 '그 칸·그 이미지'에 묶기)
--    잠금: conversions(FOR UPDATE, 상태 확인) → web_convert_items(FOR UPDATE). profiles 는 잠그지 않음.
create or replace function public.begin_web_item(
  p_conversion_id uuid,
  p_user_id uuid,
  p_idx integer,
  p_image_sha256 text,             -- 라우트가 받은 이미지 바이트로 계산
  p_max_attempts integer,          -- 3
  p_max_age_minutes integer,       -- 60
  p_running_grace_seconds integer  -- 130 (함수 상한 120초 + 여유)
)
returns jsonb as $$
declare
  v_conv record;
  v_item record;
  -- NULL 이면 아래 시도 수·시간·진행 중 비교가 통째로 건너뛰어진다(서버 설정 실수 한 번에
  -- 무제한 시도·같은 칸 동시 실행이 열린다) → 문서에 적힌 값으로 대신한다.
  v_max_attempts integer := coalesce(p_max_attempts, 3);
  v_max_age integer := coalesce(p_max_age_minutes, 60);
  v_grace integer := greatest(coalesce(p_running_grace_seconds, 130), 0);
begin
  select status, created_at, web_free_reserved into v_conv
  from public.conversions
  where id = p_conversion_id and user_id = p_user_id and source = 'web'
  for update;
  if not found then
    return jsonb_build_object('allowed', false, 'error', 'not_found');
  end if;
  if v_conv.status = 'cancelling' then
    return jsonb_build_object('allowed', false, 'error', 'cancelling');
  end if;
  if v_conv.status <> 'started' then
    return jsonb_build_object('allowed', false, 'error', 'already_settled');
  end if;
  if v_conv.created_at <= now() - make_interval(mins => v_max_age) then
    return jsonb_build_object('allowed', false, 'error', 'not_active');
  end if;

  select status, attempts, image_sha256, updated_at, error_code into v_item
  from public.web_convert_items
  where conversion_id = p_conversion_id and idx = p_idx
  for update;
  if not found then
    return jsonb_build_object('allowed', false, 'error', 'bad_index');
  end if;
  if v_item.image_sha256 is distinct from lower(p_image_sha256) then
    return jsonb_build_object('allowed', false, 'error', 'image_mismatch');
  end if;
  if v_item.status = 'ok' then
    return jsonb_build_object('allowed', false, 'error', 'already_ok');
  end if;
  if v_item.status = 'running'
     and v_item.updated_at > now() - make_interval(secs => v_grace) then
    return jsonb_build_object('allowed', false, 'error', 'already_running');
  end if;
  -- 다시 해도 같은 실패(읽을 수 없는 문제·그만둔 칸)는 재시도를 막는다 — 일부러 실패시켜
  -- AI 비용만 늘리는 길 차단. 일시 오류(service 등)는 시도 상한까지 다시 할 수 있다.
  if v_item.status = 'failed' and v_item.error_code in ('unreadable', 'cancelled') then
    return jsonb_build_object('allowed', false, 'error', 'not_retryable');
  end if;
  if v_item.attempts >= v_max_attempts then
    return jsonb_build_object('allowed', false, 'error', 'attempts_exhausted');
  end if;

  update public.web_convert_items
  set status = 'running', attempts = attempts + 1, error_code = null, updated_at = now()
  where conversion_id = p_conversion_id and idx = p_idx;
  update public.conversions set web_last_activity_at = now() where id = p_conversion_id;

  return jsonb_build_object('allowed', true,
    'attempt', v_item.attempts + 1,
    'is_free', v_conv.web_free_reserved > 0);   -- 웹 무료 비용 카운터 적립 대상인지
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

-- 5. 칸 결과 기록 — '이번 시도'이고 정산 전일 때만 셈에 넣는다
--    잠금: conversions(FOR UPDATE) → web_convert_items. 정산은 직접 부르지 않고 settle_now 로 알린다
--    (라우트가 별도 트랜잭션으로 settle_web_conversion 호출 — profiles 를 나중에 잠그는 일이 없게).
create or replace function public.record_web_item(
  p_conversion_id uuid,
  p_user_id uuid,
  p_idx integer,
  p_attempt integer,               -- begin_web_item 이 준 번호
  p_ok boolean,
  p_error_code text,
  p_cost_usd numeric,
  p_running_grace_seconds integer  -- 130
)
returns jsonb as $$
declare
  v_status text;
  v_updated integer;
  v_alive integer := 0;
  v_ok boolean := coalesce(p_ok, false);   -- NULL 이면 실패로(ok 로 세지 않음)
  v_grace integer := greatest(coalesce(p_running_grace_seconds, 130), 0);  -- NULL 이면 '진행 중 칸 없음'으로 오판하지 않게
  -- 'NaN' 은 비교에서 가장 큰 값이라 greatest 로 걸러지지 않고, 한 번 더해지면 합계가 영영 NaN 이 된다
  v_cost numeric := case when p_cost_usd = 'NaN'::numeric then 0
                         else least(greatest(coalesce(p_cost_usd, 0), 0), 100) end;
begin
  select status into v_status
  from public.conversions
  where id = p_conversion_id and user_id = p_user_id and source = 'web'
  for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'not_found');
  end if;

  -- 원가 기록은 셈과 무관하게 남긴다(실제로 돈이 나갔으므로)
  update public.web_convert_items
  set est_cost_usd = est_cost_usd + v_cost
  where conversion_id = p_conversion_id and idx = p_idx;

  if v_status not in ('started', 'cancelling') then
    -- 이미 정산됨: 칸을 ok 로 바꾸지 않는다 → 라우트는 결과 본문 없이 409 already_settled
    return jsonb_build_object('success', true, 'counted', false, 'error', 'already_settled');
  end if;

  update public.web_convert_items
  set status = case when v_ok then 'ok' else 'failed' end,
      error_code = case when v_ok then null else left(coalesce(p_error_code, 'other'), 40) end,
      updated_at = now()
  where conversion_id = p_conversion_id and idx = p_idx
    and status = 'running' and attempts = p_attempt;
  get diagnostics v_updated = row_count;

  if v_updated = 0 then
    -- 더 나중 시도가 있거나 이미 닫힌 칸 → 결과를 돌려주지 않는다.
    -- 마지막 활동 시각도 밀지 않는다(옛 시도가 'cancelling' 의 3분 cron 정산을 늦추지 않게)
    return jsonb_build_object('success', true, 'counted', false, 'error', 'stale_attempt');
  end if;

  update public.conversions set web_last_activity_at = now() where id = p_conversion_id;

  if v_status = 'cancelling' then
    select count(*) into v_alive from public.web_convert_items
    where conversion_id = p_conversion_id and status = 'running'
      and updated_at > now() - make_interval(secs => v_grace);
  end if;

  -- 라우트: settle_now 면 응답 전에 await 로 settle_web_conversion 호출(실패는 로그만 — cron 안전망).
  --         이 함수 호출 자체가 DB 오류면 결과 본문 없이 500
  return jsonb_build_object('success', true, 'counted', true, 'ok', v_ok,
    'settle_now', v_status = 'cancelling' and v_alive = 0);
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

-- 6. 정산 (멱등) — 서버가 센 ok 수만 차감, 나머지·예약분 반환
--    잠금: profiles(FOR UPDATE) → conversions(FOR UPDATE) → web_convert_items(FOR UPDATE)
--    진행 중(130초 안) 칸이 있으면 정산하지 않고 'cancelling'으로만 바꾼다(새 시도 차단).
--    breaker 이고 서버가 남긴 장애 칸(service_outage)이 있으면 변환당 1번만 error_logs 기록.
--    모든 분기가 web_free_reserved(>0 이면 시작 때 무료 계정)·provider_outage·outage_logged 를 돌려준다
--    → /finish 라우트가 payments 를 다시 조회하지 않고 응답을 만든다.
create or replace function public.settle_web_conversion(
  p_conversion_id uuid,
  p_user_id uuid,
  p_reason text,                   -- 'done' | 'cancel' | 'breaker' | 'unload' | 'timeout' | 'stale_24h'
  p_running_grace_seconds integer  -- 130
)
returns jsonb as $$
declare
  v_credits integer;
  v_free_used integer;
  v_conv record;
  v_ok integer;
  v_alive integer;
  v_refund integer;
  v_release integer;
  v_final text;
  v_outage boolean;
  v_logged boolean := false;
  v_grace integer := greatest(coalesce(p_running_grace_seconds, 130), 0);  -- NULL 이면 진행 중 칸까지 환불하지 않게
begin
  select credits, web_free_used into v_credits, v_free_used
  from public.profiles where id = p_user_id
  for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'not_found');
  end if;

  select id, status, credits_used, refunded_credits, web_free_reserved into v_conv
  from public.conversions
  where id = p_conversion_id and user_id = p_user_id and source = 'web'
  for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'not_found');
  end if;

  -- 장애 판정 근거 = 서버가 남긴 칸 기록 하나(공유 장애 기록과 AND 하지 않음).
  -- conversions 를 FOR UPDATE 로 잡고 있어 record_web_item 이 칸을 동시에 바꾸지 못한다.
  v_outage := exists (select 1 from public.web_convert_items
                      where conversion_id = p_conversion_id and error_code = 'service_outage');
  -- 이미 정산된 행(completed·failed)은 바꾸지 않는다 — 늦게 온 breaker 가 닫힌 변환에 기록을 남기지 않게
  if p_reason = 'breaker' and v_outage and v_conv.status in ('started', 'cancelling') then
    update public.conversions set web_outage_logged_at = now()
    where id = p_conversion_id and web_outage_logged_at is null;
    v_logged := found;   -- 이번 호출이 처음 잡았을 때만 true (반복·동시 호출은 false)
    if v_logged then
      -- 앱이 /api/logs 로 남기는 것과 같은 모양 — 관리자 장애 안내가 읽는 조건
      -- (error_type='conversion_error', metadata.category='ai_service_down')
      insert into public.error_logs (user_id, conversion_id, error_type, error_message, metadata)
      values (p_user_id, p_conversion_id, 'conversion_error',
              '웹 변환: AI 서비스 장애로 중단',
              jsonb_build_object('category', 'ai_service_down', 'provider_outage', true,
                                 'source', 'web', 'reason', 'breaker',
                                 'service_detail', '웹 변환: AI 서비스 장애로 중단'));
    end if;
  end if;

  -- 이미 정산됨 → 재생. 칸을 다시 세지 않는다(정산 뒤 칸은 바뀌지 않지만, 정의상 값을 고정)
  if v_conv.status in ('completed', 'failed') then
    return jsonb_build_object('success', true, 'replayed', true, 'status', v_conv.status,
      'ok_count', v_conv.credits_used - v_conv.refunded_credits,
      'refunded', v_conv.refunded_credits,
      'new_credits', v_credits, 'web_free_used', v_free_used,
      'web_free_reserved', v_conv.web_free_reserved,
      'provider_outage', v_outage, 'outage_logged', v_logged);
  end if;

  perform 1 from public.web_convert_items
  where conversion_id = p_conversion_id
  for update;

  select count(*) into v_alive from public.web_convert_items
  where conversion_id = p_conversion_id and status = 'running'
    and updated_at > now() - make_interval(secs => v_grace);

  if v_alive > 0 then
    update public.conversions
    set status = 'cancelling', web_last_activity_at = now()
    where id = p_conversion_id and status = 'started';
    return jsonb_build_object('success', true, 'pending', true, 'status', 'cancelling',
      'running', v_alive, 'new_credits', v_credits, 'web_free_used', v_free_used,
      'web_free_reserved', v_conv.web_free_reserved,
      'provider_outage', v_outage, 'outage_logged', v_logged);
  end if;

  -- 최종 정산: 남은 pending 과 130초 넘은 running(죽은 시도)은 failed 로 닫는다
  update public.web_convert_items
  set status = 'failed',
      error_code = coalesce(error_code, 'settled_' || left(coalesce(p_reason, ''), 20)),
      updated_at = now()
  where conversion_id = p_conversion_id and status in ('pending', 'running');

  select count(*) into v_ok from public.web_convert_items
  where conversion_id = p_conversion_id and status = 'ok';
  v_ok := least(v_ok, v_conv.credits_used);
  v_refund := v_conv.credits_used - v_ok;
  v_release := v_conv.web_free_reserved - least(v_ok, v_conv.web_free_reserved);
  v_final := case when v_ok > 0 then 'completed' else 'failed' end;

  update public.conversions
  set status = v_final, refunded_credits = v_refund
  where id = p_conversion_id;

  update public.profiles
  set credits = credits + v_refund,
      web_free_used = greatest(web_free_used - v_release, 0)
  where id = p_user_id
  returning credits, web_free_used into v_credits, v_free_used;

  -- /finish 라우트: outage_logged 면 after(() => notifyConversionStopped({ providerOutage: true, … })).
  --                reason='breaker' 이고 provider_outage 면 응답에 provider_outage: true (두 분기 모두).
  --                web_free_remaining = web_free_reserved > 0 ? max(limit - web_free_used, 0) : null
  --                ('시작 때 판정만 본다' 규칙 — 결제 여부를 다시 조회하지 않음)
  return jsonb_build_object('success', true, 'status', v_final,
    'ok_count', v_ok, 'refunded', v_refund,
    'new_credits', v_credits, 'web_free_used', v_free_used,
    'web_free_reserved', v_conv.web_free_reserved,
    'provider_outage', v_outage, 'outage_logged', v_logged);
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

-- 7. deduct_credits 재정의 (0028판 + 재생은 앱 행만)
--    0028 본문 그대로이고 바뀐 곳은 둘: ① 첫 재생 분기에 source 확인 ② 동시 충돌(unique_violation)
--    분기도 첫 재생 분기와 똑같이 출처·금액·해설 수를 비교(기존에는 비교 없이 'replayed').
--    웹 변환의 request_id 를 앱 POST /api/credits 로 보내 웹 행을 앱 변환처럼 재생하는 것을 막는다.
create or replace function public.deduct_credits(
  p_user_id uuid,
  p_amount integer,
  p_pdf_name text default null,
  p_solution_count integer default 0,
  p_request_id text default null,
  p_ai_solution_count integer default 0,
  p_ai_solution_credits integer default 0
)
returns jsonb as $$
declare
  v_credits integer;
  v_expires_at timestamptz;
  v_conversion_id uuid;
  v_solution integer;
  v_ai_count integer;
  v_ai_credits integer;
  v_replay_amount integer;
  v_replay_solution integer;
  v_replay_ai_count integer;
  v_replay_ai_credits integer;
  v_replay_source text;
begin
  -- 해설 수·AI 해설 크레딧은 0 이상, 합이 총 차감분을 넘지 않게 제한(문제 수가 음수가 되지 않도록)
  v_ai_count := greatest(coalesce(p_ai_solution_count, 0), 0);
  v_ai_credits := least(greatest(coalesce(p_ai_solution_credits, 0), 0), p_amount);
  v_solution := least(greatest(coalesce(p_solution_count, 0), 0), p_amount - v_ai_credits);

  select credits, expires_at into v_credits, v_expires_at
  from public.profiles
  where id = p_user_id
  for update;

  if not found then
    return jsonb_build_object('success', false, 'error', 'user_not_found');
  end if;

  if p_request_id is not null then
    select id, credits_used, solution_count, ai_solution_count, ai_solution_credits, source
      into v_conversion_id, v_replay_amount, v_replay_solution, v_replay_ai_count, v_replay_ai_credits, v_replay_source
    from public.conversions
    where user_id = p_user_id and request_id = p_request_id;

    if found then
      if v_replay_source <> 'app' then
        return jsonb_build_object('success', false, 'error', 'request_mismatch');
      end if;

      if v_replay_amount is distinct from p_amount
         or v_replay_solution is distinct from v_solution
         or v_replay_ai_count is distinct from v_ai_count
         or v_replay_ai_credits is distinct from v_ai_credits then
        return jsonb_build_object('success', false, 'error', 'request_mismatch');
      end if;

      return jsonb_build_object(
        'success', true,
        'conversion_id', v_conversion_id,
        'remaining_credits', v_credits,
        'replayed', true
      );
    end if;
  end if;

  if v_expires_at is not null and v_expires_at < now() then
    return jsonb_build_object('success', false, 'error', 'expired', 'expires_at', v_expires_at);
  end if;

  if v_credits < p_amount then
    return jsonb_build_object('success', false, 'error', 'insufficient_credits', 'credits', v_credits, 'required', p_amount);
  end if;

  begin
    update public.profiles
    set credits = credits - p_amount
    where id = p_user_id;

    insert into public.conversions (
      user_id, pdf_name, problem_count, solution_count, credits_used, status, request_id,
      ai_solution_count, ai_solution_credits
    )
    values (
      p_user_id, p_pdf_name, p_amount - v_solution - v_ai_credits, v_solution, p_amount, 'started', p_request_id,
      v_ai_count, v_ai_credits
    )
    returning id into v_conversion_id;
  exception when unique_violation then
    select id, credits_used, solution_count, ai_solution_count, ai_solution_credits, source
      into v_conversion_id, v_replay_amount, v_replay_solution, v_replay_ai_count, v_replay_ai_credits, v_replay_source
    from public.conversions
    where user_id = p_user_id and request_id = p_request_id;

    if not found then
      raise;
    end if;

    if v_replay_source <> 'app'
       or v_replay_amount is distinct from p_amount
       or v_replay_solution is distinct from v_solution
       or v_replay_ai_count is distinct from v_ai_count
       or v_replay_ai_credits is distinct from v_ai_credits then
      return jsonb_build_object('success', false, 'error', 'request_mismatch');
    end if;

    return jsonb_build_object(
      'success', true,
      'conversion_id', v_conversion_id,
      'remaining_credits', v_credits,
      'replayed', true
    );
  end;

  return jsonb_build_object(
    'success', true,
    'conversion_id', v_conversion_id,
    'remaining_credits', v_credits - p_amount
  );
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

-- 8. finalize_conversion (0004판 + 앱 행만) — 웹 행은 settle_web_conversion 으로만 정산
--    잠금: profiles → conversions (0004판은 반대라 계정 삭제와 교착했다)
create or replace function public.finalize_conversion(
  p_conversion_id uuid,
  p_user_id uuid,
  p_status text
)
returns jsonb as $$
declare
  v_credits_used integer;
  v_updated integer;
begin
  if p_status not in ('completed', 'failed') then
    return jsonb_build_object('success', false, 'error', 'invalid_status');
  end if;

  -- 변환 행부터 잡으면, 그 사이에 시작된 탈퇴(profiles → conversions 연쇄 삭제)와 서로를 기다린다
  perform 1 from public.profiles where id = p_user_id for no key update;

  update public.conversions
  set status = p_status,
      refunded_credits = case when p_status = 'failed' then credits_used else refunded_credits end
  where id = p_conversion_id
    and user_id = p_user_id
    and status = 'started'
    and source = 'app'            -- 0031 추가
  returning credits_used into v_credits_used;

  get diagnostics v_updated = row_count;

  if v_updated = 0 then
    return jsonb_build_object('success', false, 'error', 'not_pending');
  end if;

  if p_status = 'failed' and v_credits_used > 0 then
    update public.profiles
    set credits = credits + v_credits_used
    where id = p_user_id;
  end if;

  return jsonb_build_object(
    'success', true,
    'status', p_status,
    'refunded', case when p_status = 'failed' then coalesce(v_credits_used, 0) else 0 end
  );
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

-- 9. complete_conversion_with_refund (0004판 + 앱 행만) — 브라우저 자기 보고 환불 차단
--    잠금: profiles → conversions (8절과 같은 이유)
create or replace function public.complete_conversion_with_refund(
  p_conversion_id uuid,
  p_user_id uuid,
  p_failed_count integer
)
returns jsonb as $$
declare
  v_refund integer;
  v_updated integer;
  v_new_credits integer;
begin
  perform 1 from public.profiles where id = p_user_id for no key update;

  update public.conversions
  set status = 'completed',
      refunded_credits = least(greatest(coalesce(p_failed_count, 0), 0), credits_used)
  where id = p_conversion_id
    and user_id = p_user_id
    and status = 'started'
    and source = 'app'            -- 0031 추가
  returning refunded_credits into v_refund;

  get diagnostics v_updated = row_count;

  if v_updated = 0 then
    return jsonb_build_object('success', false, 'error', 'not_pending');
  end if;

  if v_refund > 0 then
    update public.profiles
    set credits = credits + v_refund
    where id = p_user_id
    returning credits into v_new_credits;
  end if;

  return jsonb_build_object('success', true, 'status', 'completed', 'refunded', coalesce(v_refund, 0), 'new_credits', v_new_credits);
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

-- 9-1. reward_report (0002판 + 잠금 순서) — 바뀐 것은 profiles 를 먼저 잠그는 한 문장뿐
--      잠금: profiles → conversion_reports. 신고 행부터 잡으면 그 회원의 탈퇴와 교착한다.
create or replace function public.reward_report(
  p_report_id uuid,
  p_credits integer
)
returns jsonb as $$
declare
  v_user_id uuid;
  v_updated integer;
  v_new_credits integer;
begin
  perform 1 from public.profiles
  where id = (select user_id from public.conversion_reports where id = p_report_id)
  for no key update;

  update public.conversion_reports
  set rewarded = true,
      rewarded_at = now(),
      status = 'accepted'
  where id = p_report_id
    and rewarded = false
  returning user_id into v_user_id;

  get diagnostics v_updated = row_count;

  if v_updated = 0 then
    -- 이미 지급됐거나 존재하지 않음
    return jsonb_build_object('success', false, 'error', 'already_rewarded_or_not_found');
  end if;

  update public.profiles
  set credits = credits + p_credits
  where id = v_user_id
  returning credits into v_new_credits;

  -- 보상 지급 이력 (payments 재사용 — 관리자 0원 지급과 동일 패턴)
  insert into public.payments (user_id, amount, credits_added, pg_transaction_id, status)
  values (v_user_id, 0, p_credits, 'report_reward_' || p_report_id::text, 'completed');

  return jsonb_build_object('success', true, 'user_id', v_user_id, 'new_credits', v_new_credits);
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

-- 10. 실행 권한 — 전부 service_role 전용. create or replace 로 다시 만든 기존 함수도 다시 선언한다.
-- 도우미는 security definer 함수 안에서만 부른다 — service_role 도 열지 않는다
-- (Supabase 는 새 함수에 service_role 실행 권한을 기본으로 주므로 명시해서 거둔다).
revoke execute on function public.web_conversion_replay(uuid, text, integer, text[], integer, integer, boolean, integer) from public, anon, authenticated, service_role;
revoke execute on function public.start_web_conversion(uuid, integer, text, text, text[], integer, integer, text) from public, anon, authenticated;
grant  execute on function public.start_web_conversion(uuid, integer, text, text, text[], integer, integer, text) to service_role;
revoke execute on function public.begin_web_item(uuid, uuid, integer, text, integer, integer, integer) from public, anon, authenticated;
grant  execute on function public.begin_web_item(uuid, uuid, integer, text, integer, integer, integer) to service_role;
revoke execute on function public.record_web_item(uuid, uuid, integer, integer, boolean, text, numeric, integer) from public, anon, authenticated;
grant  execute on function public.record_web_item(uuid, uuid, integer, integer, boolean, text, numeric, integer) to service_role;
revoke execute on function public.settle_web_conversion(uuid, uuid, text, integer) from public, anon, authenticated;
grant  execute on function public.settle_web_conversion(uuid, uuid, text, integer) to service_role;
-- 재정의한 기존 함수
revoke execute on function public.deduct_credits(uuid, integer, text, integer, text, integer, integer) from public, anon, authenticated;
grant  execute on function public.deduct_credits(uuid, integer, text, integer, text, integer, integer) to service_role;
revoke execute on function public.finalize_conversion(uuid, uuid, text) from public, anon, authenticated;
grant  execute on function public.finalize_conversion(uuid, uuid, text) to service_role;
revoke execute on function public.complete_conversion_with_refund(uuid, uuid, integer) from public, anon, authenticated;
grant  execute on function public.complete_conversion_with_refund(uuid, uuid, integer) to service_role;
revoke execute on function public.reward_report(uuid, integer) from public, anon, authenticated;
grant  execute on function public.reward_report(uuid, integer) to service_role;

-- 11. 파일함 교체용 칸 (브라우저 조립 — 교체 통로 코드는 나중 판에서 추가)
--     기존 행은 object_name 기본값 'file.hwp' 라 지금 동작 그대로.
alter table public.stored_files
  add column if not exists object_name text not null default 'file.hwp',   -- 활성 객체 이름(받기·공유가 이것을 씀)
  add column if not exists pending_nonce text null,
  add column if not exists pending_upload_at timestamptz null,
  add column if not exists replaced_at timestamptz null;

-- 제약마다 블록을 나눠, 하나만 있는 상태에서 다시 돌려도 나머지가 빠지지 않게
do $$ begin
  alter table public.stored_files add constraint stored_files_object_name_check
    check (object_name ~ '^(file|pending-[0-9a-f]{32})\.hwp$');
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.stored_files add constraint stored_files_pending_nonce_check
    check (pending_nonce is null or pending_nonce ~ '^[0-9a-f]{32}$');
exception when duplicate_object then null; end $$;

commit;
