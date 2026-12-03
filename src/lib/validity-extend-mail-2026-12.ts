// 유효기간 연장(D-062) 개별 안내 메일 — 2026-12 1회 발송분.
//
// ⚠️ 발송 증거의 일부다. 보낸 뒤에는 문구를 바꾸지 마라(받은 내용과 저장소 기록이 달라진다).
// 성격: 회원이 산 크레딧의 거래 조건이 회원에게 유리하게 바뀌었음을 알리는 통지(비광고).
//       충전 유도·새 기능 홍보·수신거부 링크를 넣지 않는다 — 넣는 순간 광고성 정보가 되어
//       마케팅 미동의자 발송이 정보통신망법 제50조 위반이 된다.

export const VALIDITY_EXTEND_BATCH = "validity-extend-2026-12";
export const VALIDITY_EXTEND_SUBJECT = "[AI MathOCR] 남은 크레딧의 유효기간이 늘어났어요";

const SITE_URL = "https://mathocr.ai.kr";

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

/** KST 날짜 '2027년 4월 3일' */
export function kstDateLabel(iso: string): string {
  const d = new Date(Date.parse(iso) + 9 * 3_600_000);
  return `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
}

export function buildValidityExtendHtml(input: { credits: number; currentExpiresAt: string; newExpiresAt: string }): string {
  const before = escapeHtml(kstDateLabel(input.currentExpiresAt));
  const after = escapeHtml(kstDateLabel(input.newExpiresAt));
  const credits = Math.max(0, Math.floor(input.credits));
  return `
<div style="max-width:520px;margin:0 auto;padding:32px 24px;font-family:'Malgun Gothic',Pretendard,Apple SD Gothic Neo,sans-serif;color:#18181b;line-height:1.7;">
  <p style="margin:0 0 16px;">안녕하세요, AI MathOCR입니다.</p>
  <p style="margin:0 0 16px;">
    2026년 12월 3일부터 충전 크레딧의 유효기간을 늘렸습니다
    (Starter 30일 → 90일 · Basic 60일 → 180일 · Pro 180일 → 365일).
    이미 결제하신 회원님께도 마지막 결제일을 기준으로 새 기간을 적용했어요.
  </p>
  <div style="border:1px solid #e4e4e7;border-radius:12px;padding:16px 20px;margin:0 0 20px;">
    <p style="margin:0 0 6px;font-size:14px;color:#3f3f46;">남은 크레딧 <strong style="color:#18181b;">${credits}크레딧</strong></p>
    <p style="margin:0;font-size:14px;color:#3f3f46;">유효기간 ${before} → <strong style="color:#18181b;">${after}</strong>까지</p>
  </div>
  <p style="margin:0 0 16px;">
    따로 하실 일은 없습니다. 바뀐 유효기간은
    <a href="${SITE_URL}/dashboard" style="color:#7c3aed;">마이페이지</a>에서 확인하실 수 있어요.
  </p>
  <p style="margin:0 0 24px;">궁금한 점이 있으시면 이 메일에 답장해 주세요.</p>
  <p style="margin:0;color:#52525b;">AI MathOCR 드림</p>
</div>`;
}
