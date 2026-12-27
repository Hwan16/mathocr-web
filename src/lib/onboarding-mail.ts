// 온보딩 메일 2통(환영·D+4 리마인드)의 제목과 본문 — api/cron/onboarding-mail 이 보낸다.
//
// 문구는 사용자 승인본(2026-12-27)이다. 대외 발송이라 고칠 때는 다시 확인받는다.
//   · 웹 변환이 켜져 있으면(webOpen) 설치 없이 /convert 로 바로 가게 안내하고,
//     꺼져 있으면 예전처럼 PC 프로그램 설치를 안내한다.
//   · 환영 메일의 N 은 '지급한 수'가 아니라 **발송 시점에 남은 수**다. 메일은 지급 후 최대 1시간 안에 나가서
//     그사이 웹에서 변환한 사람에게 "3개 지급 완료"처럼 틀린 말이 될 수 있다 → "남아 있어요"로 쓴다.

export const SITE_URL = "https://mathocr.ai.kr";

export interface OnboardingMailInput {
  /** 발송 시점에 남은 크레딧 */
  credits: number;
  expiresAtIso: string;
  /** 웹 변환 스위치(isWebEntryOpen) */
  webOpen: boolean;
  /** 광고성 메일 하단(수신거부·사업자 표기) — 사람마다 토큰이 달라 라우트가 만든다 */
  footerHtml: string;
}

export function formatKst(iso: string): string {
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(new Date(iso));
}

function headerHtml(): string {
  return `
  <p style="font-size:18px;font-weight:700;margin:0 0 4px;">
    AI Math<span style="color:#7c3aed;">OCR</span>
  </p>`;
}

/** 큰 버튼 + 아래 작은 링크 — 두 메일이 같은 것을 쓴다 */
function ctaHtml(webOpen: boolean): string {
  const main = webOpen
    ? { href: `${SITE_URL}/convert`, text: "웹에서 바로 변환하기" }
    : { href: `${SITE_URL}/#download`, text: "프로그램 다운로드" };
  // 영상은 /help/usage(고정 주소)로 보낸다 — 홈 #guide 의 내용은 스위치에 따라 바뀌지만, 이 주소는 늘 프로그램 사용법으로 이어진다
  const sub = webOpen
    ? { href: `${SITE_URL}/#download`, text: "PC 프로그램으로 쓰고 싶다면 다운로드" }
    : { href: `${SITE_URL}/help/usage`, text: "📺 2분 사용법 영상 보기" };
  return `
  <a href="${main.href}"
     style="display:block;text-align:center;background:#7c3aed;color:#ffffff;text-decoration:none;border-radius:10px;padding:14px 0;font-size:15px;font-weight:700;">
    ${main.text}
  </a>
  <p style="margin:12px 0 0;text-align:center;font-size:13px;">
    <a href="${sub.href}" style="color:#7c3aed;">${sub.text}</a>
  </p>`;
}

function wrapHtml(body: string, footerHtml: string): string {
  return `
<div style="max-width:520px;margin:0 auto;padding:32px 24px;font-family:'Malgun Gothic',Pretendard,Apple SD Gothic Neo,sans-serif;color:#18181b;line-height:1.7;">
${headerHtml()}${body}
${footerHtml}
</div>`;
}

// ① 환영 메일 — 남은 크레딧 + 만료일 + 첫 변환 3단계 + 버튼
export function buildWelcomeEmail({ credits, expiresAtIso, webOpen, footerHtml }: OnboardingMailInput) {
  const dateStr = formatKst(expiresAtIso);
  const steps = webOpen
    ? ["아래 버튼을 눌러 로그인 (설치 없이 윈도우·맥·휴대폰 어디서나)", "시험지 PDF나 사진을 올리고 [AI로 문제 찾기]"]
    : ["아래 버튼으로 프로그램을 설치하고 로그인", "시험지 PDF나 사진을 올리고, [✨ 자동 인식]으로 문제 영역 지정"];
  const subject = `(광고) [AI MathOCR] 무료 크레딧이 ${credits}개 남아 있어요 — ${dateStr}까지 쓸 수 있어요`;
  const html = wrapHtml(
    `
  <h1 style="font-size:20px;margin:20px 0 12px;">무료 크레딧이 들어왔어요 🎉</h1>
  <p style="margin:0 0 16px;">안녕하세요, AI MathOCR입니다.<br />가입해 주셔서 감사합니다.</p>
  <div style="background:#f5f3ff;border-radius:12px;padding:16px 20px;margin:0 0 16px;">
    <p style="margin:0;font-size:15px;">
      무료 크레딧 <strong>${credits}개</strong>(1크레딧 = 문제 1개)가 남아 있고,<br />
      <strong style="color:#7c3aed;">${dateStr}</strong>까지 사용하실 수 있습니다.
    </p>
  </div>
  <p style="margin:0 0 16px;">
    사용 기간이 길지 않으니, 갖고 계신 시험지 한 세트로 지금 바로
    시작해 보세요. <strong>처음이어도 2분이면 충분합니다.</strong>
  </p>
  <div style="border:1px solid #e4e4e7;border-radius:12px;padding:16px 20px;margin:0 0 20px;">
    <p style="margin:0 0 8px;font-weight:700;">첫 변환, 이렇게 하면 됩니다</p>
    <p style="margin:0;font-size:14px;color:#3f3f46;">
      1️⃣ ${steps[0]}<br />
      2️⃣ ${steps[1]}<br />
      3️⃣ [변환하기] — 수식까지 편집 가능한 한글(HWP) 파일 완성
    </p>
  </div>${ctaHtml(webOpen)}`,
    footerHtml
  );
  return { subject, html };
}

// ② D+4 리마인드 — 아직 변환 이력이 없는 사용자에게, 남은 기간 안내 + 재시도 유도
export function buildReminderEmail(
  { credits, expiresAtIso, webOpen, footerHtml }: OnboardingMailInput,
  nowMs: number = Date.now()
) {
  const dateStr = formatKst(expiresAtIso);
  const daysLeft = Math.max(1, Math.ceil((new Date(expiresAtIso).getTime() - nowMs) / (24 * 60 * 60 * 1000)));
  // 웹 안내에는 아직 사용법 영상이 없다 — 영상을 보라는 문장은 프로그램 안내에만 둔다
  const lastLine = webOpen
    ? "<strong>처음이어도 2분이면 충분합니다.</strong>"
    : "<strong>처음이어도 2분이면 충분합니다</strong> —\n    사용법 영상을 보며 그대로 따라 해 보세요.";
  const subject = `(광고) [AI MathOCR] 무료 크레딧 ${credits}개가 아직 그대로예요 — ${dateStr}에 사라집니다`;
  const html = wrapHtml(
    `
  <h1 style="font-size:20px;margin:20px 0 12px;">무료 크레딧, 아직 사용 전이시네요</h1>
  <p style="margin:0 0 16px;">안녕하세요, AI MathOCR입니다.</p>
  <div style="background:#f5f3ff;border-radius:12px;padding:16px 20px;margin:0 0 16px;">
    <p style="margin:0;font-size:15px;">
      무료 크레딧 <strong>${credits}개</strong>가 남아 있고,
      <strong style="color:#7c3aed;">${dateStr}</strong>(약 ${daysLeft}일 뒤)에 만료됩니다.<br />
      만료된 크레딧은 복구되지 않습니다.
    </p>
  </div>
  <p style="margin:0 0 16px;">
    시험지 한 장만 변환해 보셔도 AI MathOCR이 시간을 얼마나 아껴 주는지
    바로 아실 수 있어요. ${lastLine}
  </p>${ctaHtml(webOpen)}`,
    footerHtml
  );
  return { subject, html };
}
