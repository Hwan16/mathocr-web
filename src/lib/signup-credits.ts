import { createAdminClient } from "@/lib/supabase/admin";
import { signupGrantCreditsAt } from "@/lib/plans";
import { isDisposableEmail, emailDomain } from "@/lib/disposable-email";
import { isDottedGmail } from "@/lib/email";
import { EMAIL_LEDGER_MISSING_KEY_LOG, emailLedgerHmac } from "@/lib/email-ledger";

// ── 가입 무료 크레딧: 이메일 인증 후 지급 (A-1, 2026-08-19) ──
//
// 가입 시점에는 profiles 가 0크레딧으로 생성되고(0027 handle_new_user),
// 이메일 인증을 마친 계정의 첫 로그인 시점에 이 헬퍼가 실제 지급을 수행한다.
// 가입 라우트의 방어 5종을 우회해 GoTrue 로 직접 만든 계정은 인증·로그인
// 경로를 거치지 않는 한 잔액 0으로 남는다.
//
// 멱등성: grant_signup_credits RPC 가 profiles.signup_credits_granted_at 을
// 조건부 UPDATE 로 검사·기록하므로, 동시 로그인·재호출이 겹쳐도 계정당
// 평생 1회만 지급된다.
//
// 호출 지점 (claimPendingPromo 와 동일):
//  - /api/promo/claim-pending (웹 로그인 직후 클라이언트가 호출)
//  - /api/auth/token (데스크톱 앱 로그인)
//  - /api/auth/login (웹 로그인 폴백 라우트)
//  - /api/auth/signup (Confirm email 이 꺼진 환경에서 가입 즉시 세션이 생기는 경우)
//
// 지급 수(2026-12-27, D-071): 가입 시각이 전환 시각(plans.ts SIGNUP_FREE_CREDITS_10_FROM — 약관 공지 ③ 시행일 다음 날 0시) 전이면 15,
// 그 뒤면 10. 화면이 10이라 말하는 동안에도 약관 본문이 15인 가입자에게는 15를 준다.
// 이 수를 RPC 의 p_credits 로 항상 보낸다 — DB 는 값을 그대로 지급하고(1~15 밖은 거절), 어느 쪽인지는 이 서버 코드가 정한다.
// 가입 시각은 profiles.created_at(아래 조회에서 함께 읽음) → 없거나 이상하면 인증 서버가 준 user.created_at → 그것도 없으면 15.
// (약속인 종전 15보다 적게 주는 쪽을 피한다. 2026-08-14 전에 가입하고 이제야 인증한 계정도 15 — 5 가 아니다.)
// ⚠️ 배포 순서: DB(0032 새 판의 p_credits)를 먼저 → 그다음 이 코드. 코드가 먼저 나가면 p_credits 를 모르는 함수 호출이
//    실패해 지급이 멈춘다(로그인은 막히지 않고, 다음 로그인 때 다시 시도).
//
// 어떤 실패도 밖으로 던지지 않는다 — 지급 실패가 로그인을 막으면 안 되고,
// 0027 마이그레이션이 아직 적용되지 않은 배포 창에서는 RPC 가 없어 실패하는
// 것이 정상이다(그동안은 기존 트리거가 가입 시점에 지급).

type GrantUser = {
  id: string;
  email?: string | null;
  email_confirmed_at?: string | null;
  created_at?: string | null;
};

const readableDate = (value: unknown): value is string =>
  typeof value === "string" && Number.isFinite(Date.parse(value));

export type SignupCreditsResult = {
  granted: boolean;
  credits_granted: number;
};

export async function claimSignupCredits(
  user: GrantUser
): Promise<SignupCreditsResult> {
  const none: SignupCreditsResult = { granted: false, credits_granted: 0 };

  // 서버가 신뢰할 수 있는 인증 시각으로만 판단한다. 미인증 계정에는 지급하지
  // 않는다 — 이 게이트가 이 기능의 존재 이유다.
  if (!user.email_confirmed_at) {
    return none;
  }

  // 이미 지급된 계정이면 여기서 끝낸다. 이 함수는 /api/credits 를 통해
  // 변환·자동 인식 때마다 불리는 뜨거운 경로다. 이 조기 종료가 없으면
  //  ① 이미 지급받은 기존 회원에게 아래 이메일 검사가 매번 소급 적용돼
  //     차단 기록(blocked_signups)이 호출마다 쌓이고(집계 오염),
  //  ② 지급할 것이 없는데도 RPC 왕복이 매번 발생한다.
  // 검사·기록은 "실제로 지급 직전인 계정"에만 적용하는 것이 맞다.
  // 지급 수를 정할 가입 시각 — 이 조회에서 같이 읽는다(조회가 실패하면 null 로 남아 user.created_at 으로 넘어간다)
  let profileCreatedAt: unknown = null;
  try {
    const { data: profile, error } = await createAdminClient()
      .from("profiles")
      .select("signup_credits_granted_at, created_at")
      .eq("id", user.id)
      .maybeSingle();
    // 조회 실패(0027 미적용 등)는 통과시킨다 — RPC 가 최종 판정한다(멱등).
    if (!error && profile?.signup_credits_granted_at) {
      return none;
    }
    if (!error) profileCreatedAt = profile?.created_at ?? null;
  } catch {
    // 조회 자체가 실패해도 지급을 막지 않는다 (RPC 가 계정당 1회를 보장)
  }
  const grantCredits = signupGrantCreditsAt([profileCreatedAt, user.created_at].find(readableDate) ?? null);

  // 가입 라우트의 이메일 방어를 지급 시점에 한 번 더 적용한다 (교차 리뷰 반영).
  // 일회용 메일함도 인증 메일은 받을 수 있으므로, GoTrue 직접 가입으로 라우트를
  // 우회한 뒤 인증·로그인까지 자동화하면 인증 게이트만으로는 못 막는다.
  // 여기서 같은 검사(일회용 도메인·+별칭·지메일 점)를 하면 그 경로도 잔액 0.
  // 정상 가입자는 라우트에서 이미 걸러졌으므로 여기 걸릴 일이 없고, 검사
  // 오류(예외)는 지급을 막지 않는다(fail-open — 정상 고객 보호 우선).
  try {
    const email = user.email ?? "";
    const plusAliasBlocked =
      process.env.ALLOW_PLUS_ALIAS_SIGNUP !== "true" &&
      email.split("@")[0]?.includes("+");
    if (email && (isDisposableEmail(email) || plusAliasBlocked || isDottedGmail(email))) {
      console.warn("[signup-credits] grant refused by email screen", {
        user_id: user.id,
        domain: emailDomain(email),
      });
      try {
        await createAdminClient()
          .from("blocked_signups")
          .insert({ reason: "grant_refused", email_domain: emailDomain(email), ip: null });
      } catch {
        // 기록 실패는 무시 (0027 미적용 등)
      }
      // 지급은 거절해도 같은 메일함의 웹 무료 사용 수는 이어받게 한다(0032) — 이 계정도 프로모션
      // 코드를 받으면 웹 변환을 쓸 수 있다. 여기서 실패해도 거절은 그대로여야 하므로 따로 감싼다
      // (바깥 catch 로 넘어가면 지급으로 이어진다).
      try {
        const ledger = emailLedgerHmac(email);
        if (ledger.ok) {
          const { error } = await createAdminClient().rpc("apply_email_identity", {
            p_user_id: user.id,
            p_email_hmac: ledger.hmac,
          });
          if (error) {
            console.warn("[signup-credits] email identity apply failed", {
              user_id: user.id,
              error: error.message,
            });
          }
        } else if (ledger.reason === "missing_key") {
          console.error(EMAIL_LEDGER_MISSING_KEY_LOG, { where: "signup-credits" });
        }
      } catch (identityError) {
        console.warn("[signup-credits] email identity apply skipped", {
          user_id: user.id,
          error: identityError instanceof Error ? identityError.message : String(identityError),
        });
      }
      return none;
    }
  } catch (screenError) {
    console.warn("[signup-credits] email screen skipped", {
      user_id: user.id,
      error: screenError instanceof Error ? screenError.message : String(screenError),
    });
  }

  try {
    // 탈퇴 후 재가입 확인(0032): 이메일 지문을 함께 보내면 DB가 원장을 보고 판정한다.
    // 키가 없거나 지문을 만들 수 없으면 원장 확인만 건너뛴다(정상 가입자 지급을 막지 않음 — 운영 중인
    // 앱 가입에도 쓰이는 경로라 fail-open 을 유지한다). 대신 키가 없을 때는 오류 수준의 고정 문구를 남겨
    // 운영자가 로그에서 찾을 수 있게 한다(키·이메일·지문 값은 싣지 않는다).
    // ⚠️ 2인자 호출은 0032 적용 뒤에만 동작한다 — DB를 먼저, 그다음 이 코드를 배포한다.
    const ledger = emailLedgerHmac(user.email);
    if (!ledger.ok) {
      if (ledger.reason === "missing_key") {
        console.error(EMAIL_LEDGER_MISSING_KEY_LOG, { where: "signup-credits" });
      } else {
        console.warn("[signup-credits] email ledger check skipped", {
          user_id: user.id,
          reason: ledger.reason,
        });
      }
    }

    const admin = createAdminClient();
    const { data, error } = await admin.rpc("grant_signup_credits", {
      p_user_id: user.id,
      ...(ledger.ok ? { p_email_hmac: ledger.hmac } : {}),
      p_credits: grantCredits,
    });

    if (error) {
      // 0027 미적용(함수 없음)·일시 오류 — 다음 로그인 때 다시 시도된다.
      console.warn("[signup-credits] grant rpc failed", {
        user_id: user.id,
        error: error.message,
      });
      return none;
    }

    if (data?.success === true) {
      const granted =
        typeof data.credits_granted === "number"
          ? data.credits_granted
          : grantCredits;
      console.info("[signup-credits] granted after verification", {
        user_id: user.id,
        credits: granted,
      });
      return { granted: true, credits_granted: granted };
    }

    // already_granted(정상 — 재로그인) / already_granted_before(탈퇴 전에 받은 적 있음 —
    // DB가 지급 완료로 표시해 두므로 다음부터는 위의 조기 종료에 걸린다) / user_not_found(프로필 지연) 등
    return none;
  } catch (error) {
    console.warn("[signup-credits] grant skipped", {
      user_id: user.id,
      error: error instanceof Error ? error.message : String(error),
    });
    return none;
  }
}
