import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkRateLimit } from "@/lib/rate-limit";
import { isDisposableEmail, emailDomain } from "@/lib/disposable-email";
import { checkSignupSurge, checkBlockedSignupSurge } from "@/lib/signup-alert";
import { isDottedGmail } from "@/lib/email";
import { isDatacenterIp } from "@/lib/datacenter-ip";
import { claimPendingPromo } from "@/lib/promo-claim";
import { claimSignupCredits } from "@/lib/signup-credits";
import { claimPendingMarketingConsent } from "@/lib/marketing-consent";
import { CONSENT_VERSION } from "@/lib/consent";
import { isRetiredSignupPromo } from "@/lib/promo";
import { signupGrantCreditsAt } from "@/lib/plans";
import { NextRequest, NextResponse } from "next/server";

// IP당 가입 시도 제한 (B3 — 무료 크레딧 파밍 봇 방어의 1차 저지선).
// T3에서 Upstash Redis 기반으로 교체 — 서버리스 인스턴스가 바뀌어도 카운트가 유지된다.
// (Upstash 미설정 시 인스턴스 메모리 폴백)
const SIGNUP_IP_LIMIT = 5;
const SIGNUP_IP_WINDOW_MS = 60 * 60 * 1000; // 1시간

const PROFILE_RETRY_DELAYS_MS = [100, 200, 400, 800, 1200];

const ALREADY_REGISTERED_MESSAGE =
  "이미 가입된 이메일입니다. 로그인해 주세요.";

type SignupBody = {
  email?: string;
  password?: string;
  promo_code?: string;
  agreed_terms?: boolean;
  agreed_privacy?: boolean;
  consent_version?: string;
  // 마케팅 수신 동의 (0013·LA-09) — 가입 화면의 순수 선택 체크박스(기본 해제).
  // 혜택 지급 조건이 아니며, true일 때만 동의 기록·프로필 갱신이 일어난다.
  marketing_opt_in?: boolean;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  // 인증 뒤 로그인하고 돌아갈 화면 — 아래 허용 목록에 있는 값만 쓴다
  redirect?: string;
};

const SIGNUP_REDIRECT_ALLOWED: readonly string[] = ["/convert"];

function getClientIp(request: NextRequest): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip");
}

function normalizePromoCode(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

// 가입 출처(M4) UTM 값 정리 — 클라이언트 입력이므로 제어문자 제거·길이 제한.
// 빈 값은 null(= 직접 유입)로 기록한다.
function normalizeUtm(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let cleaned = "";
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 32 && code !== 127) cleaned += ch; // 제어문자(비인쇄)는 버린다
  }
  cleaned = cleaned.trim().toLowerCase().slice(0, 100);
  return cleaned || null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForProfile(
  admin: ReturnType<typeof createAdminClient>,
  userId: string
): Promise<boolean> {
  for (const delayMs of [0, ...PROFILE_RETRY_DELAYS_MS]) {
    if (delayMs > 0) {
      await sleep(delayMs);
    }

    const { data, error } = await admin
      .from("profiles")
      .select("id")
      .eq("id", userId)
      .maybeSingle();

    if (data?.id) {
      return true;
    }

    if (error) {
      console.warn("[signup] profile lookup failed before promo bonus", {
        user_id: userId,
        error: error.message,
      });
    }
  }

  return false;
}

export async function POST(request: NextRequest) {
  const clientIp = getClientIp(request);
  const rl = await checkRateLimit(
    `signup:${clientIp ?? "unknown"}`,
    SIGNUP_IP_LIMIT,
    SIGNUP_IP_WINDOW_MS
  );
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "가입 시도가 너무 많습니다. 잠시 후 다시 시도해주세요." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } }
    );
  }

  // 본문이 JSON `null`·배열·숫자면 구조 분해에서 예외 → 500 이 나던 것을 빈 객체로(묶음 S 리뷰 m-5)
  const rawBody: unknown = await request.json().catch(() => null);
  const body: SignupBody =
    rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
      ? (rawBody as SignupBody)
      : {};
  const {
    email,
    password,
    promo_code,
    agreed_terms,
    agreed_privacy,
    consent_version,
    marketing_opt_in,
    utm_source,
    utm_medium,
    utm_campaign,
  } = body;

  const marketingOptIn = marketing_opt_in === true;

  // 가입 출처(M4): source가 없으면 medium/campaign도 버린다(단독으로는 의미 없음)
  const utmSource = normalizeUtm(utm_source);
  const utmMedium = utmSource ? normalizeUtm(utm_medium) : null;
  const utmCampaign = utmSource ? normalizeUtm(utm_campaign) : null;

  // 문자열이 아닌 값(객체·숫자)이 오면 아래 메일 검사에서 예외 → 500 이 나던 것을 400 으로(2026-12-03 점검 M4)
  if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
    return NextResponse.json(
      { error: "이메일과 비밀번호를 입력해주세요." },
      { status: 400 }
    );
  }

  // 일회용(임시) 메일 차단 — 무료 크레딧 파밍 방어의 2차 저지선.
  // IP 제한(위)은 VPN 로테이션으로 뚫리므로, 계정을 무한히 찍어내는 근원인
  // 임시 메일 주소 자체를 막는다 (2026-08-08 사고 대응, lib/disposable-email.ts).
  if (isDisposableEmail(email)) {
    // 새 도메인으로 갈아타는지 관찰하려면 이 경고를 본다 (Vercel 함수 로그).
    const blockedDomain = emailDomain(email);
    console.warn("[signup] disposable email blocked", {
      domain: blockedDomain,
      ip: clientIp,
    });
    // 차단이 잦아지면 공격이 다시 온 것 — 계정이 안 생겨도 알 수 있게 경보한다.
    await checkBlockedSignupSurge("disposable_email", blockedDomain, clientIp);
    return NextResponse.json(
      {
        error:
          "일회용 이메일 주소로는 가입할 수 없습니다. 평소 사용하는 이메일 주소를 입력해주세요.",
      },
      { status: 400 }
    );
  }

  // 메일 별칭(+) 가입 차단 — 3차 저지선 (2026-08-08 낮 2차 어뷰징 대응).
  // 일회용 도메인이 막히자 같은 공격자가 진짜 MS 계정 ~20개에 +별칭을 붙여
  // 2시간 만에 26계정을 만들었다 (pzfepxa9743f+a, pzfepxa9743f+b, ...).
  // +별칭은 하나의 실계정으로 무한 가입이 가능한 통로라 가입 자체를 막는다.
  // 정상 가입자가 +를 쓰는 경우는 드물고, 기본 주소로 안내하면 그대로 가입 가능.
  // 프로모션 중복은 normalizeEmailAlias(0013)가 이미 접고 있으므로 이 차단은
  // "계정 수 × 가입 무료 크레딧" 증식을 끊는 것이 목적.
  // 해제가 필요하면 env ALLOW_PLUS_ALIAS_SIGNUP=true
  // (⚠️ 저장 후 Vercel Deployments 탭에서 Redeploy 까지 해야 반영된다).
  if (
    process.env.ALLOW_PLUS_ALIAS_SIGNUP !== "true" &&
    email.split("@")[0]?.includes("+")
  ) {
    console.warn("[signup] plus-alias email blocked", {
      domain: emailDomain(email),
      ip: clientIp,
    });
    await checkBlockedSignupSurge("plus_alias", emailDomain(email), clientIp);
    return NextResponse.json(
      {
        error:
          "별칭(+)이 포함된 이메일 주소로는 가입할 수 없습니다. 기본 이메일 주소로 가입해주세요.",
      },
      { status: 400 }
    );
  }

  // 지메일 점(.) 차단 — 4차 저지선 (2026-08-08 사용자 결정).
  // 지메일은 점을 무시하므로 a.b@ / ab@ / a.b.c@ 가 전부 같은 메일함이다.
  // 별칭(+)을 막으면 이게 다음 우회로가 되므로, 지메일 계열만 점을 막아
  // 메일함 하나당 쓸 수 있는 주소를 하나로 고정한다.
  // 회사·학교 메일은 점이 의미를 가지므로 대상이 아니다(lib/email.ts 주석 참조).
  if (isDottedGmail(email)) {
    console.warn("[signup] dotted gmail blocked", { ip: clientIp });
    await checkBlockedSignupSurge("dotted_gmail", emailDomain(email), clientIp);
    return NextResponse.json(
      {
        error:
          "지메일은 점(.)을 무시하기 때문에 점이 없는 주소로만 가입할 수 있습니다. 점을 빼고 입력해주세요. (예: hong.gil@gmail.com → honggil@gmail.com — 같은 메일함으로 도착합니다)",
      },
      { status: 400 }
    );
  }

  // 데이터센터·VPN IP 차단 — 5차 저지선 (2026-08-08).
  // 이메일 트릭은 계속 바뀌지만 접속 경로는 바꾸기 어렵다. 실측상 정상 고객은
  // 전원 한국 가정용·모바일 회선이고 어뷰징은 전원 해외 데이터센터라 겹침이 없다.
  // 판정 불가(IPv6·형식 오류·IP 없음)는 통과시킨다(fail-open).
  if (isDatacenterIp(clientIp)) {
    console.warn("[signup] datacenter/vpn ip blocked", { ip: clientIp });
    await checkBlockedSignupSurge("datacenter_ip", emailDomain(email), clientIp);
    return NextResponse.json(
      {
        error:
          "VPN·프록시 환경에서는 가입할 수 없습니다. VPN을 끄고 다시 시도해주세요.",
      },
      { status: 400 }
    );
  }

  if (password.length < 6) {
    return NextResponse.json(
      { error: "비밀번호는 6자 이상이어야 합니다." },
      { status: 400 }
    );
  }

  // 필수 동의(서비스 이용약관 · 개인정보 수집·이용)를 서버에서 강제한다.
  if (agreed_terms !== true || agreed_privacy !== true) {
    return NextResponse.json(
      { error: "서비스 이용약관 및 개인정보 수집·이용에 동의해야 합니다." },
      { status: 400 }
    );
  }

  // 동의 버전은 서버 상수로 기록한다. 클라이언트가 다른 값을 보내면 스테일
  // 클라이언트일 수 있으므로 경고만 남기고 무시한다.
  if (
    typeof consent_version === "string" &&
    consent_version.trim() &&
    consent_version.trim() !== CONSENT_VERSION
  ) {
    console.warn("[signup] consent version mismatch", {
      client: consent_version,
      server: CONSENT_VERSION,
    });
  }

  // 프로모션 코드는 사용자가 직접 입력한 경우에만 보관한다. 얼리버드는
  // 2026-08-14 신규 적용이 종료됐으므로 오래된 링크가 코드를 보내도 무시한다.
  // 종료 전에 가입해 이미 pending 상태인 계정은 promo-claim에서 별도 보호한다.
  const requestedPromoCode = normalizePromoCode(promo_code);
  const normalizedPromoCode = isRetiredSignupPromo(requestedPromoCode)
    ? ""
    : requestedPromoCode;

  // 계정 생성과 원자적으로 동의 도장을 user_metadata 에 남긴다.
  // (별도 user_consents 기록이 실패하더라도 '동의 없는 계정'은 생기지 않는다.)
  // 프로모션 코드는 여기서 지급하지 않고 pending 으로만 보관한다(LA-02) —
  // 실제 지급은 이메일 인증 후 첫 로그인 시점(claimPendingPromo)에 수행해,
  // 미인증 가입이 선착순 자리를 소진하지 못하게 한다.
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      // 이메일 인증(Confirm email)이 켜진 경우, 인증 링크 클릭 후 로그인
      // 페이지로 돌려보낸다. (Supabase Auth의 Redirect URLs 허용 목록에
      // 이 경로가 등록되어 있어야 한다.)
      emailRedirectTo: `${request.nextUrl.origin}/auth/login?confirmed=1${
        SIGNUP_REDIRECT_ALLOWED.includes(body.redirect ?? "") ? `&redirect=${body.redirect}` : ""
      }`,
      data: {
        consent_version: CONSENT_VERSION,
        consent_terms: true,
        consent_privacy: true,
        consented_at: new Date().toISOString(),
        // 마케팅 수신 체크는 이메일 인증 전에는 pending 으로만 보관한다 (LA-09
        // 보강) — 실제 활성화(user_consents·profiles)는 인증 후 첫 로그인
        // 시점에 claimPendingMarketingConsent 가 수행한다. 타인 이메일 가입이
        // '동의자'로 기록되는 것을 막는다.
        ...(marketingOptIn ? { pending_marketing_opt_in: true } : {}),
        ...(normalizedPromoCode
          ? { pending_promo_code: normalizedPromoCode }
          : {}),
        // 가입 출처 원본 스탬프 — profiles 기록(아래)이 실패해도 백필할 수 있는 사본
        ...(utmSource
          ? {
              utm_source: utmSource,
              utm_medium: utmMedium,
              utm_campaign: utmCampaign,
            }
          : {}),
      },
    },
  });

  if (error) {
    // Confirm email이 꺼진 환경에서는 기존 이메일이 이 오류로 온다
    if (/already registered/i.test(error.message)) {
      return NextResponse.json(
        { error: ALREADY_REGISTERED_MESSAGE, code: "already_registered" },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  // 이미 인증까지 마친 이메일: Confirm email이 켜진 환경(현재 프로덕션)에서
  // Supabase는 계정 존재를 숨기려고 오류 대신 identities가 빈 가짜 사용자를
  // 돌려주고 메일도 보내지 않는다. 그대로 두면 "인증 메일을 보냈습니다"로
  // 안내되므로 여기서 막는다 (2026-10-28 사용자 결정 — 가입 여부 노출 감수).
  // 인증 전 계정은 identities가 있고 Supabase가 인증 메일을 다시 보내므로 통과시킨다.
  if (data.user && data.user.identities?.length === 0) {
    return NextResponse.json(
      { error: ALREADY_REGISTERED_MESSAGE, code: "already_registered" },
      { status: 409 }
    );
  }

  const userId = data.user?.id;
  let promoApplied = false;
  let promoBonusCredits = 0;

  // 프로필 생성(트리거) 이후에 (1) 동의 이력 기록, (2) 프로모션 보너스를 수행.
  if (userId) {
    try {
      const admin = createAdminClient();
      const profileReady = await waitForProfile(admin, userId);

      if (profileReady) {
        // (1) 동의 이력 기록 (append-only 감사 로그, 서버 버전으로 기록).
        // 원자적 도장은 위 signUp user_metadata 에 이미 남았으므로 이 기록 실패가
        // 가입을 막지는 않는다(추후 백필 가능). email 은 탈퇴(user_id=null) 후에도
        // '누가 동의했는지' 식별하기 위한 스냅샷이다.
        const userAgent = request.headers.get("user-agent");
        const { error: consentError } = await admin.from("user_consents").insert([
          { user_id: userId, email, doc_type: "terms", version: CONSENT_VERSION, agreed: true, ip: clientIp, user_agent: userAgent },
          { user_id: userId, email, doc_type: "privacy", version: CONSENT_VERSION, agreed: true, ip: clientIp, user_agent: userAgent },
        ]);
        if (consentError) {
          console.warn("[signup] consent record failed", {
            user_id: userId,
            error: consentError.message,
          });
        }

        // (1.2) 마케팅 수신 동의: 여기서는 기록하지 않는다 (LA-09 보강).
        // user_consents 감사 행·profiles.marketing_opt_in 은 이메일 인증 후
        // 첫 로그인 때 claimPendingMarketingConsent 가 기록한다 — 위 signUp
        // user_metadata 의 pending_marketing_opt_in 이 그때까지의 보관소다.

        // (1.5) 가입 출처(M4)를 프로필에 기록.
        // user_metadata에 사본이 있으므로 실패해도 가입은 막지 않는다.
        // 내 파일함(D-054): 이 코드로 가입하는 회원은 내 파일함 보관이 들어간 방침(2026-11-06~)에
        // 동의했으므로 '보관 여부를 정함'으로 찍어 첫 변환 때 묻지 않고 바로 보관한다. 이 줄 이전
        // 가입자(기존 회원)는 비어 있어 업데이트 후 첫 변환 때 앱이 묻는다. 기록이 실패해도 묻기로 돌 뿐이다.
        const profilePatch: Record<string, unknown> = {
          file_box_choice_at: new Date().toISOString(),
        };
        if (utmSource) {
          profilePatch.utm_source = utmSource;
          profilePatch.utm_medium = utmMedium;
          profilePatch.utm_campaign = utmCampaign;
        }
        if (Object.keys(profilePatch).length > 0) {
          const { error: patchError } = await admin
            .from("profiles")
            .update(profilePatch)
            .eq("id", userId);
          if (patchError) {
            console.warn("[signup] profile attribution/opt-in record failed", {
              user_id: userId,
              error: patchError.message,
            });
          }
        }

        // (2) 무료 크레딧·프로모션·마케팅 동의: 이메일 인증(Confirm email)이
        // 꺼진 환경에서는 가입 즉시 세션과 함께 인증이 완료되므로 여기서 바로
        // 처리한다. 인증이 켜진 환경(현재 프로덕션)에서는 pending 으로 남고,
        // 인증 후 첫 로그인 때 claim-pending / token / login 라우트가 처리한다.
        if (data.session && data.user) {
          await claimSignupCredits(data.user);
        }
        if (normalizedPromoCode && data.session && data.user) {
          const claim = await claimPendingPromo(data.user, clientIp);
          if (claim.applied) {
            promoApplied = true;
            promoBonusCredits = claim.credits_granted;
          }
        }
        if (marketingOptIn && data.session && data.user) {
          await claimPendingMarketingConsent(data.user, clientIp, userAgent);
        }
      } else {
        console.warn("[signup] profile was not ready after signup", {
          user_id: userId,
        });
      }
    } catch (postError) {
      console.warn("[signup] post-signup steps skipped", {
        user_id: userId,
        error:
          postError instanceof Error ? postError.message : String(postError),
      });
    }
  }

  // 가입 급증 감시 — 최근 1시간 가입이 임계를 넘으면 관리자에게 경보 메일.
  // 미인증 가입도 세는 것이 맞다: 어뷰징은 인증까지 자동으로 마치므로 인증 완료만
  // 세면 늦고, 무엇보다 "계정이 폭증하는 중"이라는 사실 자체가 신호다.
  // 내부에서 모든 예외를 삼키므로 가입 성공에는 영향이 없다.
  await checkSignupSurge();

  // 이메일 인증(Confirm email)이 켜져 있으면 세션 없이 반환된다 →
  // 클라이언트는 "인증 메일을 확인하세요" 화면으로 분기한다.
  const needsConfirmation = !data.session;

  return NextResponse.json({
    user: { id: userId, email: data.user?.email },
    needs_confirmation: needsConfirmation,
    message: needsConfirmation
      ? "확인 메일을 보냈습니다. 메일의 인증 링크를 눌러 가입을 완료해주세요."
      : "회원가입이 완료되었습니다.",
    // 인증 후 지급으로 바뀌었으므로(0027), 인증 대기 상태에서는 "지급될 예정"의
    // 의미다. 실제 잔액은 인증 후 첫 로그인 시점에 생긴다.
    // 지급과 같은 판정(가입 시각 → 10 또는 전환 시각 전 15, plans.ts) — 방금 가입한 계정이라 가입 시각은 지금이다.
    credits: signupGrantCreditsAt(data.user?.created_at ?? new Date().toISOString()) + promoBonusCredits,
    credits_pending_verification: needsConfirmation,
    promo_applied: promoApplied,
    // 인증 후 지급 대기 중인 코드 존재 여부 — 가입 화면이 안내 문구에 사용.
    // Confirm email이 꺼진 환경에서 프로필 지연으로 즉시 지급을 건너뛴 경우에도
    // pending은 metadata에 남아 다음 로그인 때 지급되므로 true가 정확하다.
    promo_pending: !promoApplied && !!normalizedPromoCode,
  });
}
