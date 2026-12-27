-- MathOCR Database Schema — 새 프로젝트 설치용 (마이그레이션 0032까지 반영)
-- Supabase SQL Editor에서 실행하세요.
-- ⚠️ 운영 DB에는 이 파일이 아니라 migrations/ 의 새 번호만 실행합니다.

-- ============================================
-- 1. profiles 테이블 (auth.users 확장)
-- ============================================
create table public.profiles (
  id uuid references auth.users(id) on delete cascade primary key,
  email text not null,
  role text not null default 'user' check (role in ('user', 'admin')),
  credits integer not null default 0,  -- 가입 시 0 — 무료 가입 크레딧은 이메일 인증 후 지급 (0027)
  expires_at timestamptz,              -- null이면 만료 없음
  signup_credits_granted_at timestamptz, -- 가입 무료 크레딧 지급 시각 (0027) — null = 미지급
  utm_source text,                     -- 가입 출처 (M4, 0012) — null = 직접 유입
  utm_medium text,
  utm_campaign text,
  marketing_opt_in boolean not null default false, -- 마케팅 메일 수신 동의 (0013, 얼리버드 혜택 조건)
  earlybird_mail_sent_at timestamptz,  -- 얼리버드 오픈 메일 발송 시각 (0014) — null = 미발송
  onboarding_welcome_sent_at timestamptz,  -- 온보딩 환영 메일 발송 시각 (0018) — null = 미발송
  onboarding_reminder_sent_at timestamptz, -- 온보딩 D+4 미사용 리마인드 발송 시각 (0018) — null = 미발송
  regrant_mail_due jsonb,              -- 만료 재지급 안내 메일 대기 (0022)
  expiry_reminder_sent_at timestamptz, -- 만료 임박 안내 메일 마지막 발송 시각 (0024)
  file_box_enabled boolean not null default true, -- 내 파일함 자동 보관 (0030)
  file_box_choice_at timestamptz,      -- 보관 여부를 정한 시각 (0030) — null = 아직 안 물음
  web_free_used integer not null default 0   -- 결제한 적 없는 계정의 웹 누적 사용 문제 수 (0031)
    constraint profiles_web_free_used_nonneg check (web_free_used >= 0),
  signup_credits_denied_at timestamptz, -- 같은 메일함이 이미 받아 가입 크레딧을 주지 않은 시각 (0032)
  email_hmacs text[] not null default '{}',  -- 이 계정이 써 온 이메일 지문 (0032)
  web_free_inherited integer not null default 0   -- web_free_used 중 이어받은 몫 (0032)
    constraint profiles_web_free_inherited_nonneg check (web_free_inherited >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_expiry_reminder
  on public.profiles (expires_at)
  where credits > 0;

create index if not exists idx_profiles_email_hmacs
  on public.profiles using gin (email_hmacs);

-- 새 사용자 가입 시 profiles 자동 생성 — 크레딧은 0 (0027)
-- 무료 가입 크레딧(10개 · 전환 시각 전 가입자는 15개)은 이메일 인증 후 첫 로그인 때 grant_signup_credits 가 지급한다.
-- 가입 라우트의 방어를 우회한 직접 GoTrue 가입이 잔액을 들고 시작하지 못하게 함.
create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, email, credits, expires_at)
  values (new.id, new.email, 0, null);
  return new;
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 가입 무료 크레딧 지급 (0027·0032) — 이메일 인증 후 첫 로그인 시점에 서버가 호출.
-- 지급 수는 p_credits(서버가 가입 시각으로 정해 보냄 — 전환 시각(약관 공지 ③ 시행일 다음 날 0시) 전 가입 15 · 후 10, plans.ts), 유효 7일은 web/src/lib/plans.ts 와 반드시 일치시킬 것.
-- p_credits 기본값 15 는 옛 코드 호환(0032 직후 p_credits 를 모르는 웹이 부르는 동안 15). 1~15 밖·null 이면 아무것도 바꾸지 않고 invalid_credits.
-- 멱등: signup_credits_granted_at is null 조건부 UPDATE 로 계정당 평생 1회.
-- p_email_hmac 이 있으면 같은 메일함(탈퇴 원장·다른 계정)을 본다 (아래 19절 email_identity_resolve).
-- 잠금: (같은 메일함 잠금) → profiles. profiles UPDATE 는 한 번뿐(18절 머리의 잠금 순서).
drop function if exists public.grant_signup_credits(uuid);
drop function if exists public.grant_signup_credits(uuid, text);

create or replace function public.grant_signup_credits(
  p_user_id uuid,
  p_email_hmac text default null,
  p_credits integer default 15
)
returns jsonb as $$
declare
  v_id record;
  v_denied boolean := false;
  v_already boolean := false;
  v_email_hmacs text[];
  v_web_free_used integer;
  v_web_free_inherited integer;
  v_credits integer;
  v_expires timestamptz;
begin
  if p_credits is null or p_credits < 1 or p_credits > 15 then
    return jsonb_build_object('success', false, 'error', 'invalid_credits');
  end if;

  if p_email_hmac is not null then
    if p_email_hmac !~ '^[0-9a-f]{64}$' then
      return jsonb_build_object('success', false, 'error', 'invalid_email_hmac');
    end if;
    select * into v_id from public.email_identity_resolve(p_user_id, p_email_hmac);
    v_already := v_id.o_granted_at is not null;
    v_denied := not v_already and v_id.o_granted_before;
    v_email_hmacs := v_id.o_email_hmacs;
    v_web_free_used := v_id.o_web_free_used;
    v_web_free_inherited := v_id.o_web_free_inherited;
  end if;

  update public.profiles
  set credits = case
        when signup_credits_granted_at is not null or v_denied then credits
        when expires_at is not null and expires_at < now() then p_credits
        else credits + p_credits
      end,
      expires_at = case
        when signup_credits_granted_at is not null or v_denied then expires_at
        else greatest(coalesce(expires_at, now()), now() + interval '7 days')
      end,
      signup_credits_granted_at = coalesce(signup_credits_granted_at, now()),
      signup_credits_denied_at = case when v_denied then now() else signup_credits_denied_at end,
      email_hmacs = coalesce(v_email_hmacs, email_hmacs),
      web_free_used = coalesce(v_web_free_used, web_free_used),
      web_free_inherited = coalesce(v_web_free_inherited, web_free_inherited)
  where id = p_user_id
    and (p_email_hmac is not null or signup_credits_granted_at is null)
  returning credits, expires_at into v_credits, v_expires;

  if not found then
    if exists (select 1 from public.profiles where id = p_user_id) then
      return jsonb_build_object('success', false, 'error', 'already_granted');
    end if;
    return jsonb_build_object('success', false, 'error', 'user_not_found');
  end if;
  if v_already then
    return jsonb_build_object('success', false, 'error', 'already_granted');
  end if;
  if v_denied then
    return jsonb_build_object('success', false, 'error', 'already_granted_before');
  end if;

  return jsonb_build_object(
    'success', true,
    'credits_granted', p_credits,
    'new_credits', v_credits,
    'expires_at', v_expires
  );
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

revoke execute on function public.grant_signup_credits(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.grant_signup_credits(uuid, text, integer) to service_role;

-- 가입 차단 기록 (0027) — 어뷰징 방어 4종의 사유별 차단 건수·오탐 측정용
create table if not exists public.blocked_signups (
  id bigint generated always as identity primary key,
  reason text not null check (
    reason in (
      'disposable_email', 'plus_alias', 'dotted_gmail', 'datacenter_ip',
      'grant_refused'
    )
  ),
  email_domain text,
  ip text,
  created_at timestamptz not null default now()
);

create index if not exists idx_blocked_signups_created_at
  on public.blocked_signups (created_at desc);

alter table public.blocked_signups enable row level security;
revoke all on table public.blocked_signups from public, anon, authenticated;
-- delete 는 90일 경과분 자동 정리(cron/signup-surge)에 필요하다
grant select, insert, delete on table public.blocked_signups to service_role;

-- updated_at 자동 갱신
create or replace function public.update_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

create trigger profiles_updated_at
  before update on public.profiles
  for each row execute function public.update_updated_at();

-- ============================================
-- 2. payments 테이블 (결제 이력)
-- ============================================
-- 탈퇴(프로필 삭제) 후에도 대금결제 기록(5년, 전자상거래법)으로 보존하기 위해
-- user_id 는 nullable + ON DELETE SET NULL 이며, email 스냅샷으로 식별한다.
-- 스냅샷은 탈퇴 API가 계정 삭제 직전에 기록한다. (0010)
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  email text,                           -- 탈퇴 후 식별용 이메일 스냅샷 (0010)
  amount integer not null,              -- 결제 금액 (원)
  credits_added integer not null,       -- 추가된 크레딧
  pg_transaction_id text,               -- 토스페이먼츠 거래 ID
  status text not null default 'pending' check (status in ('pending', 'completed', 'failed', 'refunded')),
  created_at timestamptz not null default now()
);

create index idx_payments_user_id on public.payments(user_id);
create index idx_payments_status on public.payments(status);

-- 같은 PG 거래로 크레딧이 두 번 지급되는 것을 차단 (웹훅 재시도 대비, 0009)
create unique index uq_payments_pg_transaction_id
  on public.payments (pg_transaction_id)
  where pg_transaction_id is not null;

-- ============================================
-- 3. conversions 테이블 (변환 이력)
-- ============================================
create table public.conversions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  pdf_name text,
  problem_count integer not null default 0,
  solution_count integer not null default 0,  -- 해설 수(표시용). credits_used = problem_count + solution_count
  credits_used integer not null default 0,
  refunded_credits integer not null default 0,  -- 이 변환에서 환불된 크레딧(부분/전액 공통)
  status text not null default 'started'
    constraint conversions_status_check
    check (status in ('started', 'cancelling', 'completed', 'failed')),  -- 'cancelling' 은 웹만 (0031)
  request_id text,                              -- 차감 멱등 키 (0016)
  ai_solution_count integer not null default 0,   -- AI 해설 요청 수 (0028)
  ai_solution_credits integer not null default 0, -- 그 크레딧 차감분 (0028)
  source text not null default 'app'              -- 'app' | 'web' (0031)
    constraint conversions_source_check check (source in ('app', 'web')),
  web_free_reserved integer not null default 0,   -- profiles.web_free_used 에 올려 둔 수 (0031)
  web_last_activity_at timestamptz,               -- 방치 정산 판단용 (0031)
  web_outage_logged_at timestamptz,               -- 장애 중단 기록은 변환당 1번 (0031)
  created_at timestamptz not null default now()
);

create index idx_conversions_user_id on public.conversions(user_id);
create index idx_conversions_created_at on public.conversions(created_at);
create unique index uq_conversions_user_request
  on public.conversions (user_id, request_id)
  where request_id is not null;
create index idx_conversions_web_open
  on public.conversions (created_at)
  where source = 'web' and status in ('started', 'cancelling');

-- ============================================
-- 4. error_logs 테이블 (오류 로그)
-- ============================================
create table public.error_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  conversion_id uuid references public.conversions(id) on delete set null,
  error_type text not null,
  error_message text not null,
  stack_trace text,
  metadata jsonb,                       -- 추가 정보 (PDF명, 문제 번호 등)
  created_at timestamptz not null default now()
);

create index idx_error_logs_user_id on public.error_logs(user_id);
create index idx_error_logs_created_at on public.error_logs(created_at);
create index idx_error_logs_error_type on public.error_logs(error_type);

-- ============================================
-- 5. RLS (Row Level Security) 정책
-- ============================================

-- profiles
alter table public.profiles enable row level security;

-- profiles: 본인 행 "조회"만 허용. 쓰기(role/credits 변경 포함)는 전부
-- 서버(service_role) 라우트를 거친다. 클라이언트 UPDATE를 허용하면 본인을
-- admin 으로 승격하거나 크레딧을 자가 지급할 수 있으므로 UPDATE 정책은 두지 않는다.
create policy "본인 프로필 조회"
  on public.profiles for select
  using (auth.uid() = id);

-- payments
alter table public.payments enable row level security;

create policy "본인 결제 이력 조회"
  on public.payments for select
  using (auth.uid() = user_id);

-- conversions: 본인 행 "조회"만 허용. 생성/상태변경은 서버(service_role)에서만.
alter table public.conversions enable row level security;

create policy "본인 변환 이력 조회"
  on public.conversions for select
  using (auth.uid() = user_id);

-- error_logs: 클라이언트 직접 접근 없음. 적재는 /api/logs(service_role)에서만,
-- 조회는 관리자 API(/api/admin/logs)에서만. 따라서 클라이언트 정책을 두지 않는다.
alter table public.error_logs enable row level security;

-- ============================================
-- 6. 크레딧 차감 함수 (원자적 트랜잭션)
-- ============================================
-- p_amount = 총 차감분(문제+해설+AI 해설 크레딧). p_request_id = 멱등 키(같은 내용이면 재생).
-- credits_used 는 총액, problem_count 는 문제만. 웹 변환 행(source='web')은 재생하지 않는다.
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
  v_ai_count := greatest(coalesce(p_ai_solution_count, 0), 0);
  v_ai_credits := least(greatest(coalesce(p_ai_solution_credits, 0), 0), p_amount);
  v_solution := least(greatest(coalesce(p_solution_count, 0), 0), p_amount - v_ai_credits);

  -- 현재 크레딧/유효기간 조회 (행 잠금)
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

  -- 유효기간 체크
  if v_expires_at is not null and v_expires_at < now() then
    return jsonb_build_object('success', false, 'error', 'expired', 'expires_at', v_expires_at);
  end if;

  -- 크레딧 부족 체크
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

-- ============================================
-- 7. 크레딧 추가 함수 (레거시 — 유효기간 미설정)
-- ============================================
-- ⚠ 유효기간(expires_at)을 건드리지 않으므로 플랜 충전에는 쓰지 말 것.
--    신규 충전 경로는 7-b의 grant_plan_credits를 사용한다.
create or replace function public.add_credits(
  p_user_id uuid,
  p_credits integer,
  p_amount integer,
  p_transaction_id text
)
returns jsonb as $$
declare
  v_payment_id uuid;
  v_new_credits integer;
begin
  -- 결제 기록 생성
  insert into public.payments (user_id, amount, credits_added, pg_transaction_id, status)
  values (p_user_id, p_amount, p_credits, p_transaction_id, 'completed')
  returning id into v_payment_id;

  -- 크레딧 추가
  update public.profiles
  set credits = credits + p_credits
  where id = p_user_id
  returning credits into v_new_credits;

  return jsonb_build_object(
    'success', true,
    'payment_id', v_payment_id,
    'new_credits', v_new_credits
  );
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

-- ============================================
-- 8. 크레딧 직접 추가 함수 (관리자/환불용)
-- ============================================
create or replace function public.add_credits_raw(
  p_user_id uuid,
  p_credits integer
)
returns void as $$
begin
  update public.profiles
  set credits = credits + p_credits
  where id = p_user_id;
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

-- ============================================
-- 7-b. 플랜 충전 함수 (유효기간 연장 모델, 0009)
-- ============================================
-- 토스 결제 웹훅·관리자 수동 충전의 공통 진입점. service_role 전용.
--  · 유효기간 = greatest(기존 만료일, now() + 플랜 유효기간) — 절대 안 줄어듦
--  · 만료 전 재충전: 잔여 크레딧까지 새 유효기간으로 함께 연장
--  · 만료 후 충전: 만료된 잔여분 소멸, 신규 크레딧만 지급
--  · 같은 거래 ID 재처리는 uq_payments_pg_transaction_id가 차단 → 'duplicate_transaction'
create or replace function public.grant_plan_credits(
  p_user_id uuid,
  p_credits integer,
  p_validity_days integer,
  p_amount integer default 0,
  p_transaction_id text default null
)
returns jsonb as $$
declare
  v_txn_id text;
  v_new_credits integer;
  v_new_expires timestamptz;
begin
  if p_credits is null or p_credits <= 0 then
    return jsonb_build_object('success', false, 'error', 'invalid_credits');
  end if;
  if p_validity_days is null or p_validity_days <= 0 then
    return jsonb_build_object('success', false, 'error', 'invalid_validity_days');
  end if;

  v_txn_id := coalesce(p_transaction_id, 'grant_' || p_user_id::text || '_' || gen_random_uuid()::text);

  begin
    insert into public.payments (user_id, amount, credits_added, pg_transaction_id, status)
    values (p_user_id, coalesce(p_amount, 0), p_credits, v_txn_id, 'completed');
  exception when unique_violation then
    return jsonb_build_object('success', false, 'error', 'duplicate_transaction');
  end;

  update public.profiles
  set credits = case
        when expires_at is not null and expires_at < now() then p_credits
        else credits + p_credits
      end,
      expires_at = greatest(
        coalesce(expires_at, now()),
        now() + make_interval(days => p_validity_days)
      )
  where id = p_user_id
  returning credits, expires_at into v_new_credits, v_new_expires;

  if not found then
    raise exception 'grant_plan_credits: profile not found (%)', p_user_id;
  end if;

  return jsonb_build_object(
    'success', true,
    'new_credits', v_new_credits,
    'expires_at', v_new_expires
  );
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

revoke execute on function public.grant_plan_credits(uuid, integer, integer, integer, text) from public, anon, authenticated;
grant execute on function public.grant_plan_credits(uuid, integer, integer, integer, text) to service_role;

-- ============================================
-- 9. 변환 종료(완료/실패) 원자적 처리 + 실패 1회 환불
-- ============================================
-- started → completed/failed 전환을 조건부 UPDATE로 처리하여 동시 요청 중
-- 1건만 통과시킨다. 실패 전환에 성공한 호출만 환불 → 이중 환불 불가.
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

  -- 잠금: profiles → conversions (계정 삭제 연쇄와 같은 순서, 0031)
  perform 1 from public.profiles where id = p_user_id for no key update;

  update public.conversions
  set status = p_status,
      refunded_credits = case when p_status = 'failed' then credits_used else refunded_credits end
  where id = p_conversion_id
    and user_id = p_user_id
    and status = 'started'
    and source = 'app'   -- 웹 변환은 settle_web_conversion 으로만 정산 (0031)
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

-- 완료 + 부분 환불: 변환 완료 시 실패 개수만큼(credits_used 이하) 환불. 0004 동기화.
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
    and source = 'app'   -- 웹 변환은 settle_web_conversion 으로만 정산 (0031)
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

-- ============================================
-- 10. 함수 실행 권한 (서버 service_role 전용)
-- ============================================
-- PostgREST는 public 함수를 RPC로 노출하므로, 크레딧/환불 함수는 반드시
-- PUBLIC 권한을 회수하고 service_role 에게만 부여한다.
revoke execute on function public.deduct_credits(uuid, integer, text, integer, text, integer, integer) from public, anon, authenticated;
revoke execute on function public.add_credits(uuid, integer, integer, text) from public, anon, authenticated;
revoke execute on function public.add_credits_raw(uuid, integer) from public, anon, authenticated;
revoke execute on function public.finalize_conversion(uuid, uuid, text) from public, anon, authenticated;

grant execute on function public.deduct_credits(uuid, integer, text, integer, text, integer, integer) to service_role;
grant execute on function public.add_credits(uuid, integer, integer, text) to service_role;
grant execute on function public.add_credits_raw(uuid, integer) to service_role;
grant execute on function public.finalize_conversion(uuid, uuid, text) to service_role;

revoke execute on function public.complete_conversion_with_refund(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.complete_conversion_with_refund(uuid, uuid, integer) to service_role;

-- ============================================
-- 10.5. 결제 안전장치 (0020) — kill switch 플래그 + 취소 웹훅 이벤트
-- ============================================
-- 상세는 migrations/0020_payment_safety.sql 참고. 둘 다 RLS 정책 없음
-- (= 서버 service_role 전용).
create table if not exists public.service_flags (
  key text primary key,
  value boolean not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.service_flags enable row level security;
insert into public.service_flags (key, value)
values ('payments_disabled', false)
on conflict (key) do nothing;

create table if not exists public.payment_events (
  id uuid primary key default gen_random_uuid(),
  received_at timestamptz not null default now(),
  event_type text not null,
  tid text,
  order_id text,
  amount text,                    -- 원결제금액(NICE 최상위 amount)
  cancelled_amount text,          -- 이번 취소액(cancels[].amount, 0021)
  cancelled_tid text,             -- 취소 거래키(cancelledTid, 0021)
  balance_amt text,               -- 취소 가능 잔액(balanceAmt, 0021)
  event_key text,                 -- 멱등 키(cancelledTid ?? tid:status, 0021)
  signature_valid boolean not null default false,
  raw jsonb not null
);
create index if not exists idx_payment_events_received_at
  on public.payment_events(received_at);
create index if not exists idx_payment_events_tid
  on public.payment_events(tid);
-- 재전송 웹훅의 행·경보 중복 방지 (0021). NULL 다수 허용.
create unique index if not exists uq_payment_events_event_key
  on public.payment_events(event_key);
alter table public.payment_events enable row level security;

-- ============================================
-- 11. conversion_reports 테이블 (변환 실패/오변환 사용자 신고)
-- ============================================
-- 상세는 migrations/0002_conversion_reports.sql 참고. 이미지는 Storage
-- 'reports'(비공개) 버킷에 저장하고 경로만 여기에 기록한다.
create table if not exists public.conversion_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  comment text not null,
  original_image_path text,
  converted_image_path text,
  status text not null default 'received'
    check (status in ('received', 'reviewed', 'accepted', 'rejected')),
  rewarded boolean not null default false,
  rewarded_at timestamptz,
  -- 신고 종결(확인/반려/채택) 시 Storage 이미지를 파기한 시각 (0019).
  -- 방침 제3조 "검수·보상 완료 시 지체 없이 파기" 이행 증빙. null = 미파기.
  images_deleted_at timestamptz,
  created_at timestamptz not null default now(),
  -- '채택'은 보상 지급된 신고에만 허용(채택은 reward_report() 경로로만). 0003 동기화.
  constraint conversion_reports_accepted_requires_reward
    check (status <> 'accepted' or rewarded = true)
);

create index if not exists idx_conversion_reports_user_id on public.conversion_reports(user_id);
create index if not exists idx_conversion_reports_created_at on public.conversion_reports(created_at);
create index if not exists idx_conversion_reports_status on public.conversion_reports(status);

-- RLS: 본인 신고 조회만. 생성/상태변경/보상은 서버(service_role)에서만.
alter table public.conversion_reports enable row level security;

create policy "본인 신고 조회"
  on public.conversion_reports for select
  using (auth.uid() = user_id);

-- Storage 버킷 'reports' (비공개)
insert into storage.buckets (id, name, public)
values ('reports', 'reports', false)
on conflict (id) do nothing;

-- 신고 채택 보상 함수 (원자적 50크레딧 지급 + 중복 방지)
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
  -- 잠금: profiles → conversion_reports (계정 삭제 연쇄와 같은 순서, 0031)
  perform 1 from public.profiles
  where id = (select user_id from public.conversion_reports where id = p_report_id)
  for no key update;

  update public.conversion_reports
  set rewarded = true, rewarded_at = now(), status = 'accepted'
  where id = p_report_id and rewarded = false
  returning user_id into v_user_id;

  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    return jsonb_build_object('success', false, 'error', 'already_rewarded_or_not_found');
  end if;

  update public.profiles
  set credits = credits + p_credits
  where id = v_user_id
  returning credits into v_new_credits;

  insert into public.payments (user_id, amount, credits_added, pg_transaction_id, status)
  values (v_user_id, 0, p_credits, 'report_reward_' || p_report_id::text, 'completed');

  return jsonb_build_object('success', true, 'user_id', v_user_id, 'new_credits', v_new_credits);
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

revoke execute on function public.reward_report(uuid, integer) from public, anon, authenticated;
grant execute on function public.reward_report(uuid, integer) to service_role;

-- ============================================
-- 12. user_consents 테이블 (약관/개인정보 동의 이력)
-- ============================================
-- 상세는 migrations/0006_user_consents.sql, 0007_user_consents_retention.sql 참고.
-- 회원가입 시 서버(service_role)가 'terms'/'privacy' 각 1건을 append-only 로
-- 적재한다(감사·분쟁 대비). 탈퇴(프로필 삭제) 후에도 계약기록(5년)으로 보존하기
-- 위해 user_id 는 nullable + ON DELETE SET NULL 이며, email 스냅샷으로 식별한다.
create table if not exists public.user_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  email text,                            -- 탈퇴 후 식별용 이메일 스냅샷
  doc_type text not null check (doc_type in ('terms', 'privacy', 'marketing')),
  version text not null,
  agreed boolean not null default true,
  ip text,
  user_agent text,
  created_at timestamptz not null default now()
);

create index if not exists idx_user_consents_user_id on public.user_consents(user_id);
create index if not exists idx_user_consents_created_at on public.user_consents(created_at);

alter table public.user_consents enable row level security;

create policy "본인 동의 이력 조회"
  on public.user_consents for select
  using (auth.uid() = user_id);

-- ============================================
-- 13. 프로모션 코드 (DB 관리) + 사용 이력
-- ============================================
-- 상세는 migrations/0008_promo_codes.sql 참고. 관리자가 코드·크레딧·최대 사용
-- 횟수를 직접 지정해 생성하고, 사용자는 마이페이지/회원가입에서 상환한다.
-- 같은 코드는 계정당 1회. 클라이언트 직접 접근 없음(서버 service_role 전용).
create table if not exists public.promo_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique
    check (code = lower(btrim(code)) and char_length(code) between 2 and 50),
  credits integer not null check (credits between 1 and 100000),
  max_uses integer check (max_uses is null or max_uses >= 1),
  is_active boolean not null default true,
  -- null = 유효기간 연장 없음(계정 만료일 따름), n = 상환 시 만료일을 최소 now()+n일로 연장 (0011)
  validity_days integer
    check (validity_days is null or (validity_days >= 1 and validity_days <= 3650)),
  memo text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.promo_redemptions (
  id uuid primary key default gen_random_uuid(),
  promo_code_id uuid not null references public.promo_codes(id),
  user_id uuid references public.profiles(id) on delete set null,
  email text,
  credits_granted integer not null,
  source text not null default 'mypage' check (source in ('mypage', 'signup', 'system')),
  normalized_email text, -- 알리아스 접은 이메일 (0013 어뷰징 가드 — 탈퇴 후에도 남아 재수령 차단)
  ip text,               -- 상환 요청 IP (0013 — 같은 코드 IP당 24시간 2회 제한)
  created_at timestamptz not null default now(),
  unique (promo_code_id, user_id)
);

create index if not exists idx_promo_redemptions_code_id on public.promo_redemptions(promo_code_id);
create index if not exists idx_promo_redemptions_user_id on public.promo_redemptions(user_id);
-- 같은 코드는 같은 사람(정규화 이메일)당 1회 (0013)
create unique index if not exists uq_promo_redemptions_code_normemail
  on public.promo_redemptions (promo_code_id, normalized_email)
  where normalized_email is not null;
create index if not exists idx_promo_redemptions_code_ip
  on public.promo_redemptions (promo_code_id, ip)
  where ip is not null;

alter table public.promo_codes enable row level security;
alter table public.promo_redemptions enable row level security;

-- 얼리버드 종료 시점의 미상환 대상 고정 명단(0026). user_metadata는 회원이
-- 수정할 수 있으므로 지급 자격에는 이 서버 전용 테이블만 사용한다.
create table if not exists public.earlybird_grandfathered_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  snapshotted_at timestamptz not null default now(),
  redeemed_at timestamptz
);
alter table public.earlybird_grandfathered_users enable row level security;
revoke all on table public.earlybird_grandfathered_users from public, anon, authenticated;
grant select, insert, update, delete on table public.earlybird_grandfathered_users to service_role;

-- 상환 함수 (원자적). 본문은 migrations/0013_earlybird.sql 과 동일하게 유지.
-- 가드(0013): 알리아스 정규화 이메일 중복 차단 + 같은 IP 24시간 2회 제한
drop function if exists public.redeem_promo_code(uuid, text, text);

create or replace function public.redeem_promo_code(
  p_user_id uuid,
  p_code text,
  p_source text default 'mypage',
  p_normalized_email text default null,
  p_ip text default null
)
returns jsonb as $$
declare
  v_promo record;
  v_email text;
  v_use_count integer;
  v_ip_count integer;
  v_new_credits integer;
  v_new_expires timestamptz;
  v_earlybird_eligible boolean;
begin
  if p_source not in ('mypage', 'signup', 'system') then
    return jsonb_build_object('success', false, 'error', 'invalid_source');
  end if;

  select id, code, credits, max_uses, is_active, validity_days into v_promo
  from public.promo_codes
  where code = lower(btrim(coalesce(p_code, '')))
  for update;

  if not found then
    return jsonb_build_object('success', false, 'error', 'invalid_code');
  end if;

  if not v_promo.is_active and p_source <> 'system' then
    return jsonb_build_object('success', false, 'error', 'inactive_code');
  end if;

  if v_promo.code = 'earlybird' then
    select exists (
      select 1
      from public.earlybird_grandfathered_users eg
      where eg.user_id = p_user_id
        and eg.redeemed_at is null
    ) into v_earlybird_eligible;

    if p_source <> 'signup' or not v_earlybird_eligible then
      return jsonb_build_object('success', false, 'error', 'not_eligible');
    end if;
  end if;

  select email into v_email
  from public.profiles
  where id = p_user_id;

  if not found then
    return jsonb_build_object('success', false, 'error', 'user_not_found');
  end if;

  if exists (
    select 1 from public.promo_redemptions
    where promo_code_id = v_promo.id and user_id = p_user_id
  ) then
    return jsonb_build_object('success', false, 'error', 'already_redeemed');
  end if;

  -- 가드 A: 같은 사람의 이메일 알리아스 변형 재수령 차단 (탈퇴 이력 포함)
  if p_normalized_email is not null and exists (
    select 1 from public.promo_redemptions
    where promo_code_id = v_promo.id and normalized_email = p_normalized_email
  ) then
    return jsonb_build_object('success', false, 'error', 'already_redeemed');
  end if;

  -- 가드 B: 같은 IP 에서 같은 코드 24시간 내 2회까지
  if p_ip is not null then
    select count(*) into v_ip_count
    from public.promo_redemptions
    where promo_code_id = v_promo.id
      and ip = p_ip
      and created_at > now() - interval '24 hours';

    if v_ip_count >= 2 then
      return jsonb_build_object('success', false, 'error', 'ip_limit');
    end if;
  end if;

  if v_promo.max_uses is not null then
    select count(*) into v_use_count
    from public.promo_redemptions
    where promo_code_id = v_promo.id;

    if v_use_count >= v_promo.max_uses then
      return jsonb_build_object('success', false, 'error', 'exhausted');
    end if;
  end if;

  begin
    insert into public.promo_redemptions
      (promo_code_id, user_id, email, credits_granted, source, normalized_email, ip)
    values
      (v_promo.id, p_user_id, v_email, v_promo.credits, p_source, p_normalized_email, p_ip);
  exception when unique_violation then
    return jsonb_build_object('success', false, 'error', 'already_redeemed');
  end;

  if v_promo.validity_days is not null then
    -- 유효기간 지정 코드: 플랜 충전(grant_plan_credits)과 동일한 연장 모델 (0011)
    update public.profiles
    set credits = case
          when expires_at is not null and expires_at < now() then v_promo.credits
          else credits + v_promo.credits
        end,
        expires_at = greatest(
          coalesce(expires_at, now()),
          now() + make_interval(days => v_promo.validity_days)
        )
    where id = p_user_id
    returning credits, expires_at into v_new_credits, v_new_expires;
  else
    -- 유효기간 미지정 코드: 크레딧만 지급, 만료일 그대로
    update public.profiles
    set credits = credits + v_promo.credits
    where id = p_user_id
    returning credits, expires_at into v_new_credits, v_new_expires;
  end if;

  insert into public.payments (user_id, amount, credits_added, pg_transaction_id, status)
  values (p_user_id, 0, v_promo.credits, 'promo_' || v_promo.id::text || '_' || p_user_id::text, 'completed');

  if v_promo.code = 'earlybird' then
    update public.earlybird_grandfathered_users
    set redeemed_at = now()
    where user_id = p_user_id;
  end if;

  return jsonb_build_object(
    'success', true,
    'credits_granted', v_promo.credits,
    'new_credits', v_new_credits,
    'expires_at', v_new_expires
  );
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

revoke execute on function public.redeem_promo_code(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.redeem_promo_code(uuid, text, text, text, text) to service_role;

-- ============================================
-- 14. 얼리버드 사전 신청 (0015 — 신청제)
-- ============================================
-- 과거 얼리버드 이메일 리드 보존용. 캠페인은 2026-08-14 종료됨.
create table if not exists public.earlybird_signups (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  normalized_email text not null unique, -- 알리아스 접은 이메일 (중복 신청 차단)
  utm_source text,
  utm_medium text,
  utm_campaign text,
  ip text,
  user_agent text,
  mail_sent_at timestamptz,      -- 오픈 메일 발송 기록 (중복 발송 방지)
  unsubscribed_at timestamptz,   -- 수신거부 (발송 대상 제외)
  created_at timestamptz not null default now()
);

create index if not exists idx_earlybird_signups_created_at
  on public.earlybird_signups (created_at);

alter table public.earlybird_signups enable row level security;

-- ============================================
-- 15. 자동 인식 사용 기록 (0023)
-- ============================================
-- 관리자 유저 상세의 "자동 인식 사용" 섹션용. 호출 1건 = 페이지 1장 분석.
-- 크레딧 차감 없는 무료 기능이라 conversions에는 안 남으므로 별도 테이블.
create table if not exists public.auto_detect_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  problem_count integer not null default 0,  -- 이 페이지에서 인식된 문제 수
  figure_count integer not null default 0,   -- 이 페이지에서 인식된 그림 수
  created_at timestamptz not null default now()
);

create index if not exists idx_auto_detect_usage_user_created
  on public.auto_detect_usage (user_id, created_at desc);
create index if not exists idx_auto_detect_usage_created_at
  on public.auto_detect_usage (created_at);

alter table public.auto_detect_usage enable row level security;

-- ============================================
-- 16. AI 사용량·원가 기록 (0029) — 서버 전용(정책 없음)
-- ============================================
create table if not exists public.ai_usage_log (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  user_id       uuid null,
  provider      text not null,
  kind          text not null,
  ok            boolean not null,
  status        integer not null default 0,
  model         text null,
  input_tokens  integer not null default 0,
  output_tokens integer not null default 0,
  cache_read_tokens integer not null default 0,
  est_cost_usd  numeric(12, 6) not null default 0,
  duration_ms   integer not null default 0,
  blocked_reason text null,
  app_version   text null
);
create index if not exists ai_usage_log_created_at_idx on public.ai_usage_log (created_at desc);
create index if not exists ai_usage_log_kind_created_idx on public.ai_usage_log (kind, created_at desc);
alter table public.ai_usage_log enable row level security;

-- ============================================
-- 17. 내 파일함 (0030, 교체용 칸 0031) — 쓰기는 서버만, 회원은 자기 행 조회
-- ============================================
create table if not exists public.stored_files (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles(id) on delete cascade,
  conversion_id    uuid null references public.conversions(id) on delete set null,
  file_name        text not null,
  size_bytes       bigint not null default 0,
  problem_count    integer not null default 0,
  solution_count   integer not null default 0,
  figure_count     integer not null default 0,
  preview          jsonb null,
  has_preview_image boolean not null default false,
  created_at       timestamptz not null default now(),
  uploaded_at      timestamptz null,
  expires_at       timestamptz not null,
  file_deleted_at  timestamptz null,
  deleted_at       timestamptz null,
  share_token      text null unique,
  app_version      text null,
  object_name      text not null default 'file.hwp'   -- 활성 객체 이름 (0031)
    constraint stored_files_object_name_check
    check (object_name ~ '^(file|pending-[0-9a-f]{32})\.hwp$'),
  pending_nonce    text null
    constraint stored_files_pending_nonce_check
    check (pending_nonce is null or pending_nonce ~ '^[0-9a-f]{32}$'),
  pending_upload_at timestamptz null,
  replaced_at      timestamptz null
);
create index if not exists stored_files_user_created_idx
  on public.stored_files (user_id, created_at desc);
create index if not exists stored_files_expiry_idx
  on public.stored_files (expires_at)
  where file_deleted_at is null;
create index if not exists stored_files_deleted_idx
  on public.stored_files (deleted_at)
  where deleted_at is not null;
create index if not exists stored_files_pending_idx
  on public.stored_files (created_at)
  where uploaded_at is null;
alter table public.stored_files enable row level security;
create policy "본인 보관 파일 조회"
  on public.stored_files for select
  using (auth.uid() = user_id and uploaded_at is not null and deleted_at is null);

create table if not exists public.file_box_purges (
  user_id      uuid primary key,
  purge_after  timestamptz not null
);
alter table public.file_box_purges enable row level security;

insert into storage.buckets (id, name, public, file_size_limit)
values ('file-box', 'file-box', false, 52428800)
on conflict (id) do nothing;

-- ============================================
-- 18. 웹 변환 (0031) — 설명 주석은 migrations/0031_web_convert.sql 참고
--     잠금 순서(모든 함수): 같은 메일함 잠금 → auth.users(계정 삭제만) → profiles → email_abuse_ledger
--       → profiles 를 가리키는 행(conversions·conversion_reports …) → web_convert_items.
--     ⚠️ 한 트랜잭션에서 같은 profiles 행을 두 번 UPDATE 하지 않는다(auth.users 를 잠가 탈퇴와 교착).
--     경로별 표는 0031 머리 주석.
-- ============================================
create table if not exists public.web_convert_items (
  conversion_id uuid not null references public.conversions(id) on delete cascade,
  idx           smallint not null check (idx >= 0),
  image_sha256  text not null check (image_sha256 ~ '^[0-9a-f]{64}$'),
  status        text not null default 'pending'
                check (status in ('pending', 'running', 'ok', 'failed')),
  attempts      smallint not null default 0,
  error_code    text null,
  est_cost_usd  numeric(10, 6) not null default 0,
  updated_at    timestamptz not null default now(),
  primary key (conversion_id, idx)
);
alter table public.web_convert_items enable row level security;
revoke all on table public.web_convert_items from public, anon, authenticated;
grant select, insert, update, delete on table public.web_convert_items to service_role;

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
    return null;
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

create or replace function public.start_web_conversion(
  p_user_id uuid,
  p_problem_count integer,
  p_pdf_name text,
  p_request_id text,
  p_image_hashes text[],
  p_free_limit integer,
  p_max_problems integer,
  p_email_hmac text default null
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
  v_email_hmacs text[];
  v_free_inherited integer;
begin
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
    perform pg_advisory_xact_lock(hashtextextended(p_email_hmac, 0));
  end if;

  select credits, expires_at, web_free_used
    into v_credits, v_expires_at, v_free_used
  from public.profiles where id = p_user_id
  for update;
  if not found then
    return jsonb_build_object('success', false, 'error', 'user_not_found');
  end if;

  v_paid := exists (
    select 1 from public.payments
    where user_id = p_user_id and status = 'completed' and amount > 0
  );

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

  if p_email_hmac is not null then
    select o_email_hmacs, o_web_free_used, o_web_free_inherited
      into v_email_hmacs, v_free_used, v_free_inherited
    from public.email_identity_resolve(p_user_id, p_email_hmac);
  end if;

  if not v_paid and v_free_used + p_problem_count > p_free_limit then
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
    if p_email_hmac is null then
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

create or replace function public.begin_web_item(
  p_conversion_id uuid,
  p_user_id uuid,
  p_idx integer,
  p_image_sha256 text,
  p_max_attempts integer,
  p_max_age_minutes integer,
  p_running_grace_seconds integer
)
returns jsonb as $$
declare
  v_conv record;
  v_item record;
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
    'is_free', v_conv.web_free_reserved > 0);
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

create or replace function public.record_web_item(
  p_conversion_id uuid,
  p_user_id uuid,
  p_idx integer,
  p_attempt integer,
  p_ok boolean,
  p_error_code text,
  p_cost_usd numeric,
  p_running_grace_seconds integer
)
returns jsonb as $$
declare
  v_status text;
  v_updated integer;
  v_alive integer := 0;
  v_ok boolean := coalesce(p_ok, false);
  v_grace integer := greatest(coalesce(p_running_grace_seconds, 130), 0);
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

  update public.web_convert_items
  set est_cost_usd = est_cost_usd + v_cost
  where conversion_id = p_conversion_id and idx = p_idx;

  if v_status not in ('started', 'cancelling') then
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
    return jsonb_build_object('success', true, 'counted', false, 'error', 'stale_attempt');
  end if;

  update public.conversions set web_last_activity_at = now() where id = p_conversion_id;

  if v_status = 'cancelling' then
    select count(*) into v_alive from public.web_convert_items
    where conversion_id = p_conversion_id and status = 'running'
      and updated_at > now() - make_interval(secs => v_grace);
  end if;

  return jsonb_build_object('success', true, 'counted', true, 'ok', v_ok,
    'settle_now', v_status = 'cancelling' and v_alive = 0);
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

create or replace function public.settle_web_conversion(
  p_conversion_id uuid,
  p_user_id uuid,
  p_reason text,
  p_running_grace_seconds integer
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
  v_grace integer := greatest(coalesce(p_running_grace_seconds, 130), 0);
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

  v_outage := exists (select 1 from public.web_convert_items
                      where conversion_id = p_conversion_id and error_code = 'service_outage');
  if p_reason = 'breaker' and v_outage and v_conv.status in ('started', 'cancelling') then
    update public.conversions set web_outage_logged_at = now()
    where id = p_conversion_id and web_outage_logged_at is null;
    v_logged := found;
    if v_logged then
      insert into public.error_logs (user_id, conversion_id, error_type, error_message, metadata)
      values (p_user_id, p_conversion_id, 'conversion_error',
              '웹 변환: AI 서비스 장애로 중단',
              jsonb_build_object('category', 'ai_service_down', 'provider_outage', true,
                                 'source', 'web', 'reason', 'breaker',
                                 'service_detail', '웹 변환: AI 서비스 장애로 중단'));
    end if;
  end if;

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

  return jsonb_build_object('success', true, 'status', v_final,
    'ok_count', v_ok, 'refunded', v_refund,
    'new_credits', v_credits, 'web_free_used', v_free_used,
    'web_free_reserved', v_conv.web_free_reserved,
    'provider_outage', v_outage, 'outage_logged', v_logged);
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

revoke execute on function public.web_conversion_replay(uuid, text, integer, text[], integer, integer, boolean, integer) from public, anon, authenticated, service_role;
revoke execute on function public.start_web_conversion(uuid, integer, text, text, text[], integer, integer, text) from public, anon, authenticated;
grant  execute on function public.start_web_conversion(uuid, integer, text, text, text[], integer, integer, text) to service_role;
revoke execute on function public.begin_web_item(uuid, uuid, integer, text, integer, integer, integer) from public, anon, authenticated;
grant  execute on function public.begin_web_item(uuid, uuid, integer, text, integer, integer, integer) to service_role;
revoke execute on function public.record_web_item(uuid, uuid, integer, integer, boolean, text, numeric, integer) from public, anon, authenticated;
grant  execute on function public.record_web_item(uuid, uuid, integer, integer, boolean, text, numeric, integer) to service_role;
revoke execute on function public.settle_web_conversion(uuid, uuid, text, integer) from public, anon, authenticated;
grant  execute on function public.settle_web_conversion(uuid, uuid, text, integer) to service_role;

-- ============================================
-- 19. 같은 메일함의 무료 혜택 반복 차단 (0032) — 이메일 지문만 저장, 서버 전용
--     설명 주석은 migrations/0032_email_abuse_ledger.sql 참고
-- ============================================
create table if not exists public.email_abuse_ledger (
  email_hmac                 text primary key check (email_hmac ~ '^[0-9a-f]{64}$'),
  signup_credits_granted_at  timestamptz null,
  web_free_used              integer not null default 0 check (web_free_used >= 0),
  last_deleted_at            timestamptz not null default now(),
  expires_at                 timestamptz not null
);
alter table public.email_abuse_ledger enable row level security;
revoke all on table public.email_abuse_ledger from public, anon, authenticated;
grant select, insert, update, delete on table public.email_abuse_ledger to service_role;
create index if not exists idx_email_abuse_ledger_expires
  on public.email_abuse_ledger (expires_at);

create or replace function public.normalize_email_alias(p_email text)
returns text as $$
declare
  v_parts text[];
  v_local text;
  v_domain text;
  v_plus integer;
begin
  v_parts := regexp_match(lower(btrim(coalesce(p_email, ''), E' \t\r\n')), '^(.+)@([^@]+)$');
  if v_parts is null then
    return null;
  end if;
  v_local := v_parts[1];
  v_domain := case when v_parts[2] = 'googlemail.com' then 'gmail.com' else v_parts[2] end;
  v_plus := position('+' in v_local);
  if v_plus > 1 then
    v_local := left(v_local, v_plus - 1);
  end if;
  if v_domain = 'gmail.com' then
    v_local := replace(v_local, '.', '');
  end if;
  if v_local = '' then
    return null;
  end if;
  return v_local || '@' || v_domain;
end;
$$ language plpgsql immutable security definer set search_path = public, pg_temp;

create or replace function public.ledger_upsert(
  p_email_hmac text,
  p_granted_at timestamptz,
  p_web_free_used integer,
  p_web_free_own boolean,
  p_retention_days integer
)
returns void as $$
begin
  insert into public.email_abuse_ledger as l
    (email_hmac, signup_credits_granted_at, web_free_used, last_deleted_at, expires_at)
  values (p_email_hmac, p_granted_at,
          case when p_web_free_own then p_web_free_used else 0 end,
          now(), now() + make_interval(days => p_retention_days))
  on conflict (email_hmac) do update
    set signup_credits_granted_at = case
          when l.expires_at > now()
            then coalesce(l.signup_credits_granted_at, excluded.signup_credits_granted_at)
          else excluded.signup_credits_granted_at end,
        web_free_used = case
          when l.expires_at > now() then greatest(l.web_free_used, excluded.web_free_used)
          else excluded.web_free_used end,
        last_deleted_at = now(),
        -- 기간 안의 행에 '지급도 못 받고 직접 쓴 것도 없는' 재탈퇴는 보유 끝을 늘리지 않는다(596fa19, 0032 와 같은 본문)
        expires_at = case
          when l.expires_at > now() and p_granted_at is null and not p_web_free_own
            then l.expires_at
          else excluded.expires_at end;
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

create or replace function public.email_identity_resolve(
  p_user_id uuid,
  p_email_hmac text,
  out o_found boolean,
  out o_granted_before boolean,
  out o_granted_at timestamptz,
  out o_email_hmacs text[],
  out o_web_free_used integer,
  out o_web_free_inherited integer
)
as $$
declare
  v_own record;
  v_alias text;
  v_other_used integer;
  v_other_granted boolean;
  v_ledger record;
  v_target integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_email_hmac, 0));

  select email, email_hmacs, web_free_used, web_free_inherited, signup_credits_granted_at into v_own
  from public.profiles where id = p_user_id
  for no key update;
  o_found := found;
  v_alias := public.normalize_email_alias(v_own.email);

  select coalesce(max(web_free_used), 0),
         coalesce(bool_or(signup_credits_granted_at is not null and signup_credits_denied_at is null), false)
    into v_other_used, v_other_granted
  from public.profiles
  where id <> p_user_id
    and (email_hmacs @> array[p_email_hmac]
         or public.normalize_email_alias(email) = v_alias);

  select signup_credits_granted_at, web_free_used into v_ledger
  from public.email_abuse_ledger
  where email_hmac = p_email_hmac and expires_at > now();
  if found then
    v_target := greatest(v_other_used, v_ledger.web_free_used);
    o_granted_before := v_other_granted or v_ledger.signup_credits_granted_at is not null;
  else
    v_target := v_other_used;
    o_granted_before := v_other_granted;
  end if;

  if o_found then
    o_granted_at := v_own.signup_credits_granted_at;
    o_email_hmacs := case when v_own.email_hmacs @> array[p_email_hmac] then v_own.email_hmacs
                          else array_append(v_own.email_hmacs, p_email_hmac) end;
    o_web_free_used := greatest(v_own.web_free_used, v_target);
    o_web_free_inherited := v_own.web_free_inherited + greatest(v_target - v_own.web_free_used, 0);
  end if;
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

create or replace function public.apply_email_identity(
  p_user_id uuid,
  p_email_hmac text
)
returns jsonb as $$
declare
  v_id record;
begin
  if p_email_hmac is null or p_email_hmac !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('success', false, 'error', 'invalid_email_hmac');
  end if;

  select * into v_id from public.email_identity_resolve(p_user_id, p_email_hmac);

  if v_id.o_found then
    update public.profiles
    set email_hmacs = v_id.o_email_hmacs,
        web_free_used = v_id.o_web_free_used,
        web_free_inherited = v_id.o_web_free_inherited
    where id = p_user_id;
  end if;

  return jsonb_build_object('success', true,
    'granted_before', v_id.o_granted_before,
    'web_free_used', v_id.o_web_free_used);
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

create or replace function public.ledger_record_deletion(
  p_user_id uuid, p_email_hmac text, p_retention_days integer
) returns void as $$
declare
  v_p record;
begin
  if p_retention_days is null or p_retention_days < 1 then
    raise exception 'invalid retention days: %', p_retention_days;
  end if;
  if p_email_hmac is null or p_email_hmac !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid email_hmac';
  end if;

  update public.profiles
  set email_hmacs = case when email_hmacs @> array[p_email_hmac] then email_hmacs
                         else array_append(email_hmacs, p_email_hmac) end
  where id = p_user_id
  returning signup_credits_granted_at, signup_credits_denied_at, web_free_used, web_free_inherited
    into v_p;
  if not found then
    return;
  end if;

  perform public.ledger_upsert(
    p_email_hmac,
    case when v_p.signup_credits_denied_at is null then v_p.signup_credits_granted_at end,
    v_p.web_free_used,
    v_p.web_free_used > v_p.web_free_inherited,
    p_retention_days);
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

create or replace function public.ledger_on_profile_delete()
returns trigger as $$
declare
  v_hmac text;
begin
  for v_hmac in
    select distinct t.h from unnest(old.email_hmacs) as t(h) where t.h is not null order by t.h
  loop
    perform public.ledger_upsert(
      v_hmac,
      case when old.signup_credits_denied_at is null then old.signup_credits_granted_at end,
      old.web_free_used,
      old.web_free_used > old.web_free_inherited,
      365);
  end loop;
  return old;
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

drop trigger if exists profiles_ledger_on_delete on public.profiles;
create trigger profiles_ledger_on_delete
  before delete on public.profiles
  for each row execute function public.ledger_on_profile_delete();

revoke execute on function public.normalize_email_alias(text) from public, anon, authenticated, service_role;
revoke execute on function public.ledger_upsert(text, timestamptz, integer, boolean, integer) from public, anon, authenticated, service_role;
revoke execute on function public.ledger_on_profile_delete() from public, anon, authenticated, service_role;
revoke execute on function public.email_identity_resolve(uuid, text) from public, anon, authenticated, service_role;
revoke execute on function public.apply_email_identity(uuid, text) from public, anon, authenticated;
grant  execute on function public.apply_email_identity(uuid, text) to service_role;
revoke execute on function public.ledger_record_deletion(uuid, text, integer) from public, anon, authenticated;
grant  execute on function public.ledger_record_deletion(uuid, text, integer) to service_role;
