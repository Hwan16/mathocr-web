import { SUPPORT_EMAIL } from "@/lib/mail";
import { unsubscribeToken } from "@/lib/unsubscribe";

// ── 웹 변환 안내 + 20크레딧 메일 본문 (2027-01 캠페인) ──
//
// 대상: 가입하고 변환을 한 번도 안 한 회원 중 마케팅 수신 동의자(고르는 규칙은 web-trial-campaign.ts).
// 광고성 정보(정보통신망법 제50조) — 제목 "(광고)" + 수신거부 링크 + 발신 사업자 표기 필수.
// 문구·디자인: 2026-12-30 사용자 승인(제목·미리보기 문장·첫 버튼은 12-31에 웹 강조로 바꿈). 시안 원본은 앱 저장소 docs/mockups/mail-web-trial/.
// 모양은 표 + 인라인 스타일만 쓴다 — 네이버·지메일·아웃룩은 <style>·flex·배경 그림을 지우거나 다르게 그린다.
// 그림이 막혀도 뜻이 통하게 글과 버튼은 글자로 둔다. 그림은 실제 변환 화면이다(학교 이름은 지웠다).

export const WEB_TRIAL_SUBJECT =
  "(광고) 이제 설치 없이 웹에서 바로 한글 파일로 — 20문제 무료로 넣어 뒀어요";

const SITE_URL = "https://mathocr.ai.kr";
const IMG = `${SITE_URL}/mail/web-trial-2027-01`;
const CTA_URL = `${SITE_URL}/convert?utm_source=email&amp;utm_medium=email&amp;utm_campaign=web_trial_2612`;
// 받은편지함에서 제목 옆에 보이는 문장(본문에는 보이지 않음)
const PREHEADER = "홈페이지에 수학 문제 사진만 올리면 돼요. 1월 31일까지 쓰시면 돼요.";
// 광고성 메일 발신자 표기 (정보통신망법 시행령 — 전송자 명칭·주소·전화번호)
const BUSINESS_FOOTER =
  "환희에듀테크랩 · 대표 김기환 · 인천광역시 연수구 송도문화로84번길 24, 206동 201호 · 전화 010-4552-5994";

const FONT = "font-family:'Apple SD Gothic Neo','Malgun Gothic',sans-serif;word-break:keep-all;";
const P = `margin:0 0 16px;${FONT}font-size:16px;line-height:1.75;color:#27272a;`;
const TABLE = `role="presentation" cellpadding="0" cellspacing="0" border="0"`;

// 1~4단계 제목은 홈 사용법(web-entry-copy.ts WEB_GUIDE_COPY)과 같다
const STEPS = [
  { title: "시험지 올리기", text: "PDF를 끌어다 놓거나, 휴대폰으로 찍은 사진을 올려요." },
  { title: "문제 확인하기", text: "[AI로 문제 찾기]를 누르면 문제마다 박스가 그려져요. 변환할 문제만 골라 주세요." },
  { title: "변환하기", text: "한 문제에 1크레딧이에요. 문제 속 그림은 크레딧이 들지 않아요." },
  { title: "한글 파일로 받기", text: "수식이 한글 수식으로 들어가 있어요. 더블클릭하면 바로 고칠 수 있어요." },
];

function button(label: string): string {
  return `<table ${TABLE} width="100%"><tr><td align="center" bgcolor="#7c3aed" style="border-radius:12px;"><a href="${CTA_URL}" style="display:block;padding:17px 0;${FONT}font-size:17px;font-weight:700;color:#ffffff;text-decoration:none;">${label}</a></td></tr></table>`;
}

function stepRow(step: (typeof STEPS)[number], index: number): string {
  return `<tr><td style="padding:${index === 0 ? 0 : 36}px 0 0;">
<table ${TABLE}><tr>
<td width="28" height="28" align="center" valign="middle" bgcolor="#7c3aed" style="border-radius:8px;${FONT}font-size:15px;font-weight:700;color:#ffffff;line-height:28px;">${index + 1}</td>
<td style="padding-left:10px;${FONT}font-size:18px;font-weight:700;color:#18181b;">${step.title}</td></tr></table>
<p style="margin:8px 0 14px;${FONT}font-size:15px;line-height:1.65;color:#52525b;">${step.text}</p>
<img src="${IMG}/step${index + 1}.jpg" width="544" alt="${step.title} 화면" style="display:block;width:100%;height:auto;border:1px solid #e4e4e7;border-radius:12px;" /></td></tr>`;
}

/** 수신거부 링크를 만들 수 없으면(CRON_SECRET 없음) 던진다 — 수신거부 없는 광고 메일이 나가지 않게 */
export function buildWebTrialHtml(userId: string): string {
  const token = unsubscribeToken(userId, "user");
  if (!token) throw new Error("unsubscribe token unavailable");
  const unsubscribeUrl = `${SITE_URL}/api/unsubscribe?kind=user&amp;uid=${userId}&amp;token=${token}`;
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AI MathOCR</title></head>
<body style="margin:0;padding:0;background:#f4f4f5;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${PREHEADER}</div>
<table ${TABLE} width="100%" bgcolor="#f4f4f5"><tr><td align="center" style="padding:24px 0;">
<table ${TABLE} width="600" bgcolor="#ffffff" style="width:100%;max-width:600px;">
<tr><td><a href="${CTA_URL}"><img src="${IMG}/hero.jpg" width="600" alt="20문제, 무료로 넣어 뒀어요. 설치 없이, 올리면 바로 한글 파일로." style="display:block;width:100%;height:auto;border:0;" /></a></td></tr>
<tr><td style="padding:36px 28px 0;">
<p style="${P}">방학 특강 교재 만드실 때죠.<br />문제 옮겨 치는 시간이라도 아끼시라고, 선생님 계정에 <strong style="color:#6d28d9;">20크레딧</strong>을 넣어 뒀어요. 한 문제에 1크레딧이니 <strong>20문제를 무료로</strong> 변환할 수 있어요. <strong>1월 31일까지</strong> 쓰시면 돼요.</p>
<p style="${P}">가입하셨을 때와 달라진 게 하나 있어요. 이제 <strong>프로그램을 설치하지 않아도 돼요.</strong> 홈페이지에 시험지 PDF나 사진을 올리면 바로 한글 파일로 나와요. 휴대폰이나 맥에서도요.</p>
<div style="height:8px;line-height:8px;font-size:1px;">&nbsp;</div>
${button("웹에서 바로 20문제 변환해 보기")}
<p style="margin:12px 0 0;${FONT}font-size:13px;line-height:1.6;color:#71717a;text-align:center;">이 메일을 받은 주소로 로그인하면 돼요.<br />비밀번호가 기억나지 않으면 로그인 화면에서 다시 정할 수 있어요.</p>
</td></tr>
<tr><td style="padding:44px 28px 0;">
<div style="border-top:1px solid #e4e4e7;height:1px;line-height:1px;font-size:1px;">&nbsp;</div>
<p style="margin:36px 0 28px;${FONT}font-size:22px;line-height:1.4;font-weight:700;color:#18181b;">올리고, 확인하고, 받으면 끝이에요</p>
<table ${TABLE} width="100%">${STEPS.map(stepRow).join("\n")}</table>
<div style="height:36px;line-height:36px;font-size:1px;">&nbsp;</div>
${button("시험지 올리러 가기")}
</td></tr>
<tr><td style="padding:36px 28px 32px;${FONT}font-size:12px;line-height:1.7;color:#a1a1aa;">
본 메일은 마케팅 수신에 동의하신 분께 보내드리는 광고성 메일입니다.<br />
${BUSINESS_FOOTER}<br />
문의: ${SUPPORT_EMAIL} · <a href="${SITE_URL}" style="color:#a1a1aa;">mathocr.ai.kr</a> · <a href="${unsubscribeUrl}" style="color:#a1a1aa;text-decoration:underline;">수신거부 Unsubscribe</a>
</td></tr>
</table></td></tr></table></body></html>`;
}
