-- ============================================================
-- 0033_regrant_10.sql (2026-12-27, 만료 크레딧 재지급 15 → 10)
--
-- 왜: 만료 크레딧 재지급(re_earlybird)을 10크레딧으로 줄인다. 대상도 '10개 이상 남긴 계정' →
--     '7개 이상 남긴 계정'으로 바뀌는데, 그 기준은 코드(api/cron/expiry-regrant 의 MIN_LOST)에 있다.
-- 무엇: re_earlybird 코드의 지급 수만 바꾼다. 비활성(is_active=false)·유효 7일·계정당 1회는 그대로이고,
--       이미 받은 계정의 크레딧·이력은 건드리지 않는다.
--
-- ⚠️ 적용 순서: 이 파일을 DB에 먼저 → 그다음 웹 코드. 코드가 먼저 나가면 7~9개를 남긴 계정에도 15개가 간다.
-- 적용: Supabase SQL Editor에서 실행. 여러 번 실행해도 결과가 같다.
--       re_earlybird 코드가 없으면 아무것도 바꾸지 않고 실패한다(0022 적용 여부 확인).
-- 되돌리기: update public.promo_codes set credits = 15 where code = 're_earlybird';
-- ============================================================

do $$
begin
  update public.promo_codes
  set credits = 10
  where code = 're_earlybird';

  if not found then
    raise exception '0033: promo_codes 에 re_earlybird 코드가 없습니다 — 0022 적용 여부를 확인하세요';
  end if;
end;
$$;
