-- ============================================================
-- 0032_email_abuse_ledger.sql (2026-12-11, 같은 메일함의 무료 혜택 반복 차단 — D-064)
--
-- 왜: 탈퇴 → 같은 이메일로 재가입, 또는 로그인 이메일을 바꿔 원래 주소를 비운 뒤 재가입하면
--     가입 15크레딧과 웹 무료 5문제가 다시 생겼다. (0027 지급 판정은 그 계정의 profiles 만 본다)
-- 무엇: '이메일 지문' = HMAC-SHA256(서버 비밀키, 정규화 이메일). 비밀키는 DB에 두지 않는다
--       (계산은 서버 코드 src/lib/email-ledger.ts).
--       ① 활성 계정: 그 계정이 써 온 지문을 profiles.email_hmacs 에 모은다(계정과 함께 지워짐).
--       ② 탈퇴 계정: email_abuse_ledger 에 지문·지급 여부·웹 무료 사용 수만 1년 보관(원문 이메일 없음).
--       지급·웹 변환 시작 때 둘 다 본다.
--
-- ⚠️ 0031 다음에 적용한다(profiles.web_free_used 를 쓴다).
-- ⚠️ 배포 순서: 이 마이그레이션을 DB에 먼저 → 그다음 웹 코드. 새 grant_signup_credits 는
--    p_email_hmac 기본값이 null · p_credits 기본값이 15 라, 0032만 적용된 상태에서도 기존 코드의 1인자 호출이
--    그대로 동작한다(같은 메일함 확인만 건너뛰고, 가입 크레딧은 종전 15). 코드가 먼저 나가면 2·3인자 호출이
--    '함수 없음'으로 실패해 가입 크레딧 지급이 멈춘다.
--    (2026-12-27 가입 15 → 10: 가입 크레딧 수는 p_credits 로 받는다. 웹 코드가 가입 시각으로 정해 보낸다 —
--     10은 약관 공지 ③ 시행일 다음 날 가입자부터, 그 전 가입자는 15. 전환 시각은 src/lib/plans.ts SIGNUP_FREE_CREDITS_10_FROM.)
-- ⚠️ 이 파일 적용 뒤에는 0027을 다시 실행하지 않는다 — 1인자 판이 되살아나
--    'function is not unique' 로 가입 크레딧 지급이 전부 실패한다.
-- ⚠️ 적용 뒤에는 계정을 어떤 방법으로 지워도(Supabase 화면 포함) 지문이 있으면 원장에 남는다.
--    시험 계정을 지우고 같은 이메일로 다시 받으려면 email_abuse_ledger 의 그 행도 지운다.
--
-- 적용: Supabase SQL Editor에서 이 파일 전체를 한 번에 실행. 다시 실행해도 안전하다.
--       'lock timeout' 으로 실패하면 아무것도 바뀌지 않은 것이니 그대로 다시 실행한다.
-- ============================================================

begin;  -- 옛 함수 삭제와 새 판 생성 사이에 함수가 없는 순간이 밖에서 보이지 않게

-- 회원 요청과 엇갈리면 이쪽이 먼저 포기한다(0031 의 0절과 같은 이유 — 1초 미만 유지)
set local lock_timeout = '700ms';

-- 1. 탈퇴 뒤에도 남는 '이메일 지문' 원장 (서버 전용)
create table if not exists public.email_abuse_ledger (
  email_hmac                 text primary key check (email_hmac ~ '^[0-9a-f]{64}$'),
                             -- HMAC-SHA256(서버 비밀키, normalizeEmailAlias(email))
  signup_credits_granted_at  timestamptz null,   -- 가입 크레딧을 '실제로' 받은 시각
  web_free_used              integer not null default 0 check (web_free_used >= 0),
  last_deleted_at            timestamptz not null default now(),
  expires_at                 timestamptz not null  -- 보유 기간 끝(탈퇴일 + 1년)
);
alter table public.email_abuse_ledger enable row level security;  -- 정책 없음
revoke all on table public.email_abuse_ledger from public, anon, authenticated;
grant select, insert, update, delete on table public.email_abuse_ledger to service_role;
create index if not exists idx_email_abuse_ledger_expires
  on public.email_abuse_ledger (expires_at);   -- 만료 정리가 표 전체를 훑지 않게

-- 2. 활성 계정 쪽 칸. 클라이언트 쓰기 정책은 없다(0001에서 profiles UPDATE 정책 제거).
--    signup_credits_denied_at: 같은 메일함이 이미 받아 '주지 않은' 계정. 지급을 거절할 때도
--      signup_credits_granted_at 을 채워(다시 시도하지 않게) 두므로, 이 칸이 있어야 실제 지급과
--      구분된다('크레딧 내역'·환영 메일·관리자 화면).
--    email_hmacs: 이 계정이 써 온 지문 전부(덮어쓰지 않음 — 이메일을 여러 번 바꿔도 남게).
--    web_free_inherited: web_free_used 중 남(원장·다른 계정)에게서 이어받은 몫.
alter table public.profiles
  add column if not exists signup_credits_denied_at timestamptz null,
  add column if not exists email_hmacs text[] not null default '{}',
  add column if not exists web_free_inherited integer not null default 0;

do $$ begin
  alter table public.profiles
    add constraint profiles_web_free_inherited_nonneg check (web_free_inherited >= 0);
exception when duplicate_object then null; end $$;

create index if not exists idx_profiles_email_hmacs
  on public.profiles using gin (email_hmacs);

-- 3. 같은 메일함 판정용 정규화 — src/lib/email.ts 의 normalizeEmailAlias 와 같은 규칙(시험이 대조).
--    0032 이전부터 있던 계정은 지문이 없으므로 profiles.email(처음 가입한 주소)로도 대조한다.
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

-- 4. 원장 한 줄 쓰기 (탈퇴 RPC 와 삭제 트리거가 함께 씀 — 외부 호출 불가)
create or replace function public.ledger_upsert(
  p_email_hmac text,
  p_granted_at timestamptz,     -- 실제로 지급받은 시각(거절된 계정은 null)
  p_web_free_used integer,      -- 이 계정의 웹 무료 사용 수(이어받은 몫 포함)
  p_web_free_own boolean,       -- 이어받은 것 말고 이 계정이 직접 쓴 것이 있는지
  p_retention_days integer
)
returns void as $$
begin
  insert into public.email_abuse_ledger as l
    (email_hmac, signup_credits_granted_at, web_free_used, last_deleted_at, expires_at)
  values (p_email_hmac, p_granted_at,
          -- 이어받기만 한 값은 쓰지 않는다 — 그 값은 원장이나 원래 계정에 이미 있다. 여기서 다시 쓰면
          -- 보유 기간이 끝난 사용 수가 '재가입 → 탈퇴'만으로 1년씩 늘어난다
          case when p_web_free_own then p_web_free_used else 0 end,
          now(), now() + make_interval(days => p_retention_days))
  on conflict (email_hmac) do update
    -- 보유 기간이 지났지만 아직 정리 전인 옛 행의 값은 새 보유 기간으로 끌고 가지 않는다
    set signup_credits_granted_at = case
          when l.expires_at > now()
            then coalesce(l.signup_credits_granted_at, excluded.signup_credits_granted_at)
          else excluded.signup_credits_granted_at end,
        web_free_used = case
          when l.expires_at > now() then greatest(l.web_free_used, excluded.web_free_used)
          else excluded.web_free_used end,
        last_deleted_at = now(),
        -- 보유 기간 끝: 아직 기간 안인 행에 같은 메일이 재가입했다가 '지급도 못 받고 직접 쓴 것도 없이' 다시 탈퇴한 경우에는
        -- 기존 끝을 그대로 둔다. 새로 남길 정보가 없는데 '재가입 → 탈퇴'만으로 보유 기간이 1년씩 늘어나지 않게 하려는 것이다
        -- (위 web_free_used 주석과 같은 이유 — 처리방침 제3조 '탈퇴일로부터 1년'). 새 계정이 지급을 받았거나 직접 쓴 것이 있으면,
        -- 그리고 이미 기간이 끝난 옛 행이면 지금부터 새 1년.
        expires_at = case
          when l.expires_at > now() and p_granted_at is null and not p_web_free_own
            then l.expires_at
          else excluded.expires_at end;
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

-- 잠금 순서와 '같은 profiles 행은 한 트랜잭션에 한 번만 UPDATE' 규칙은 0031 머리 주석 참고.

-- 5-1. 같은 메일함의 흔적을 읽어 이 계정에 '적을 값'을 계산한다. 아무것도 쓰지 않는다(외부 호출 불가).
--      쓰기를 부른 쪽에 맡기는 이유: 부른 쪽(지급·웹 시작)이 자기 변경과 합쳐 profiles 를 한 번만 고치게.
--      잠금: 같은 메일함 잠금 → profiles 자기 행(FOR NO KEY UPDATE).
--      o_found = false 면 계정이 없음(방금 탈퇴).
create or replace function public.email_identity_resolve(
  p_user_id uuid,
  p_email_hmac text,
  out o_found boolean,
  out o_granted_before boolean,       -- 이 메일함은 가입 크레딧을 이미 받은 적 있음
  out o_granted_at timestamptz,       -- 이 계정의 지금 signup_credits_granted_at
  out o_email_hmacs text[],           -- 이하 셋: 이 계정에 적을 값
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
  -- 같은 메일함의 두 계정이 동시에 '아직 아무도 안 받았다'고 판단하지 못하게 (트랜잭션 끝까지 유지)
  perform pg_advisory_xact_lock(hashtextextended(p_email_hmac, 0));

  select email, email_hmacs, web_free_used, web_free_inherited, signup_credits_granted_at into v_own
  from public.profiles where id = p_user_id
  for no key update;
  o_found := found;
  v_alias := public.normalize_email_alias(v_own.email);

  -- 다른 활성 계정을 원장보다 먼저 읽는다(그사이 그 계정이 지워져도 원장에서 잡힌다)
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

  if o_found then  -- 계정이 없으면 '적을 값'도 없다(greatest 는 null 을 건너뛰므로 따로 막는다)
    o_granted_at := v_own.signup_credits_granted_at;
    o_email_hmacs := case when v_own.email_hmacs @> array[p_email_hmac] then v_own.email_hmacs
                          else array_append(v_own.email_hmacs, p_email_hmac) end;
    o_web_free_used := greatest(v_own.web_free_used, v_target);
    o_web_free_inherited := v_own.web_free_inherited + greatest(v_target - v_own.web_free_used, 0);
  end if;
end;
$$ language plpgsql security definer set search_path = public, pg_temp;

-- 5-2. 같은 메일함의 흔적을 모아 이 계정에 적용: 지문 기록 + 웹 무료 사용 수 이어받기.
--      부르는 곳: 서버(지급을 거절하는 계정), start_web_conversion(0031)의 방어 분기.
--      잠금: 같은 메일함 잠금 → profiles 자기 행.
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

-- 6. 탈퇴 직전 기록 (account/delete 라우트가 deleteUser 전에 부름 — 실패하면 탈퇴를 멈춘다)
--    잠금: profiles → email_abuse_ledger. 같은 메일함 잠금은 잡지 않는다(profiles 뒤에 잡으면 순서가 뒤집힌다)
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

  -- 지문을 계정 행에도 남긴다 → 실제로 지워지는 순간(7절 트리거)에 최종값이 다시 기록된다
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

-- 7. 계정이 실제로 지워지는 순간의 값을 원장에 반영한다.
--    6절의 기록과 계정 삭제 사이에 가입 크레딧을 받거나 웹 무료를 더 쓰는 틈을 없앤다.
--    365 = src/lib/email-ledger.ts 의 EMAIL_LEDGER_RETENTION_DAYS (시험이 대조).
--    잠금: (삭제가 이미 잡은 auth.users → profiles) → email_abuse_ledger.
--          여기서 같은 메일함 잠금을 잡으면 안 된다 — 지급·웹 시작(그 잠금 → profiles)과 교착한다.
create or replace function public.ledger_on_profile_delete()
returns trigger as $$
declare
  v_hmac text;
begin
  -- 정렬해서 쓴다: 지문이 겹치는 두 계정이 동시에 지워져도 원장 행을 같은 순서로 잠근다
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

-- 8. 가입 크레딧 지급 — 0027 판(1인자)을 지우고 같은 메일함을 보는 새 판으로
--    잠금: (지문이 있으면 같은 메일함 잠금) → profiles. profiles UPDATE 는 한 번뿐(0031 머리 주석의 ⚠️)
--    p_credits(2026-12-27, D-071 — 가입 15 → 10): 이 계정이 받을 가입 크레딧 수. 서버(src/lib/signup-credits.ts)가
--    가입 시각으로 정해 보낸다(전환 시각 = 약관 공지 ③ 시행일 다음 날 0시, 그 전 가입 15 · 후 10). DB 는 값을 그대로 지급하고 1~15 밖이면 거절한다.
--    기본값 15 = 0032 가 적용된 직후, 아직 p_credits 를 모르는 옛 웹 코드가 부르는 동안(화면이 15라고 말하는 동안) 15를 주기 위한 것.
--    ⚠️ 시험 DB 에는 (uuid, text) 2인자 판이 있을 수 있다 — 남겨 두면 호출이 모호해지므로 둘 다 지운다.
--    ⚠️ 이 함수를 바꿀 때는 아래 drop 두 줄과 권한 두 줄(9절)의 인자 목록을 함께 맞춘다.
drop function if exists public.grant_signup_credits(uuid);
drop function if exists public.grant_signup_credits(uuid, text);

create or replace function public.grant_signup_credits(
  p_user_id uuid,
  p_email_hmac text default null,  -- null 이면 같은 메일함 확인 없음(0032 적용 직후 옛 코드 호환)
  p_credits integer default 15     -- 받을 가입 크레딧 수(1~15). 기본 15 = 옛 코드 호환(위 설명)
)
returns jsonb as $$
declare
  v_id record;
  v_denied boolean := false;          -- 같은 메일함이 이미 받음 → 주지 않음
  v_already boolean := false;         -- 이 계정이 이미 받았거나 거절됨
  v_email_hmacs text[];               -- 이하 셋: 지문이 있을 때만 값(없으면 칸을 그대로 둠)
  v_web_free_used integer;
  v_web_free_inherited integer;
  v_credits integer;
  v_expires timestamptz;
begin
  -- 아무것도 읽거나 바꾸기 전에 거른다: null·범위 밖이면 profiles·원장 모두 그대로
  if p_credits is null or p_credits < 1 or p_credits > 15 then
    return jsonb_build_object('success', false, 'error', 'invalid_credits');
  end if;

  if p_email_hmac is not null then
    if p_email_hmac !~ '^[0-9a-f]{64}$' then
      return jsonb_build_object('success', false, 'error', 'invalid_email_hmac');
    end if;
    -- 내 profiles 행을 잠근 채 읽는다. 쓰기는 아래 UPDATE 한 번에 모두 한다.
    -- 웹 무료 사용 수는 가입 크레딧을 받았는지와 상관없이 늘 이어받는다
    -- (프로모션·운영자 지급 크레딧으로 웹 5문제를 쓴 뒤 탈퇴·재가입한 경우도 초기화되지 않게)
    select * into v_id from public.email_identity_resolve(p_user_id, p_email_hmac);
    v_already := v_id.o_granted_at is not null;
    -- 가입 크레딧은 '예전에 받은 기록'이 있을 때만 막는다
    v_denied := not v_already and v_id.o_granted_before;
    v_email_hmacs := v_id.o_email_hmacs;
    v_web_free_used := v_id.o_web_free_used;
    v_web_free_inherited := v_id.o_web_free_inherited;
  end if;

  -- 지급 수는 p_credits(서버가 plans.ts 의 SIGNUP_FREE_CREDITS·PREVIOUS_SIGNUP_FREE_CREDITS 로 정해 보낸다), 유효 7일은
  -- web/src/lib/plans.ts 의 SIGNUP_FREE_VALIDITY_DAYS 와 반드시 일치시킬 것. 지급 규칙은 0027 그대로.
  -- 멱등성: 지문이 없으면 signup_credits_granted_at is null 조건부 UPDATE 한 번으로, 지문이 있으면
  -- 위에서 잠근 행의 값으로 판정한다. 동시 로그인(웹+앱)이 겹쳐도 한쪽만 지급한다.
  update public.profiles
  set credits = case
        when signup_credits_granted_at is not null or v_denied then credits
        -- 방어적 처리: 만료된 잔액 위에 지급하는 경우 만료분을 버리고 p_credits 로
        -- 재설정 (redeem_promo_code 와 동일한 규칙). 정상 흐름에서는 지급
        -- 전 잔액이 0·만료일 null 이라 이 분기를 타지 않는다.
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

-- 9. 실행 권한. 서버가 부르는 것만 service_role 에 연다.
--    도우미(정규화·원장 쓰기·트리거 함수)는 security definer 함수 안에서만 쓴다 —
--    Supabase 는 새 함수에 service_role 실행 권한을 기본으로 주므로 명시해서 거둔다.
revoke execute on function public.normalize_email_alias(text) from public, anon, authenticated, service_role;
revoke execute on function public.ledger_upsert(text, timestamptz, integer, boolean, integer) from public, anon, authenticated, service_role;
revoke execute on function public.ledger_on_profile_delete() from public, anon, authenticated, service_role;
revoke execute on function public.email_identity_resolve(uuid, text) from public, anon, authenticated, service_role;
revoke execute on function public.apply_email_identity(uuid, text) from public, anon, authenticated;
grant  execute on function public.apply_email_identity(uuid, text) to service_role;
revoke execute on function public.ledger_record_deletion(uuid, text, integer) from public, anon, authenticated;
grant  execute on function public.ledger_record_deletion(uuid, text, integer) to service_role;
--    옛 (uuid)·(uuid, text) 판의 권한은 함수와 함께 사라졌으므로 새 서명 (uuid, text, integer)에 다시 선언한다.
revoke execute on function public.grant_signup_credits(uuid, text, integer) from public, anon, authenticated;
grant  execute on function public.grant_signup_credits(uuid, text, integer) to service_role;

-- 만료 정리: cron(/api/cron/signup-surge)이 하루 1회 expires_at 지난 행을 지운다.

notify pgrst, 'reload schema';  -- 커밋 때 API 서버가 새 함수·칸을 다시 읽게

commit;
