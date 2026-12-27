import type { Metadata } from "next";
import Wordmark from "@/components/Wordmark";

export const metadata: Metadata = {
  title: "개인정보처리방침",
  description: "AI MathOCR 개인정보처리방침입니다.",
  alternates: { canonical: "/privacy" },
};

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 2026-12-28 개정(웹사이트 변환 도입 · 탈퇴 후 재가입 방지 원장 · 법무 검수 12-15 반영 — 공개일 12-28 확정으로 시행일을 옛 12-18 에서 옮김) 메모
// 근거 문서: docs/WEB_CONVERT_COPY_2026-12-11.md B절·B-2 (메인 폴더). 문장마다 아래 코드와 대조해 썼다.
//  · 제1조 일일 한도 기록·IP·계정 식별자 → server/day-limits.ts (Upstash 키 webday:ip:accounts:{ip}·webday:user:problems:{id} 등)
//  · 제1조 웹 변환 처리 기록 → 0031 web_convert_items(상태·시도 횟수·오류 코드·이미지 SHA-256)
//  · 제1조·제3조 탈퇴 원장 → 0032 email_abuse_ledger(지문·지급 일시·웹 무료 사용 수·탈퇴 일시, 보유 1년)
//  · 제1·2·3조 프로모션 코드 중복 사용 방지 기록(D2) → promo_redemptions(0008·0013: email·normalized_email·ip, 탈퇴 시 user_id SET NULL).
//    ⚠️ 방침은 '지급일로부터 1년'이라고 적었지만 지금 파기 배치가 없다 — 첫 만료(2027-07) 전에 배치를 만들 것(CHECKLIST ⏰).
//  · 제1조 내 파일함 기본값 → profiles.file_box_enabled default true(0030), 신규 가입은 api/auth/signup 이 file_box_choice_at 을 찍음
//  · 제6조 쪽 이미지 → 자동 인식(detect-image.ts)은 쪽 전체를 줄인 JPEG 를, 변환은 문제 영역을 보낸다
//  · 제7조 브라우저 보관 → session-store.ts(올린 파일: 계정 연결 7일·미연결 1시간, 올린 때부터), job-store.ts(결과 24시간),
//    sign-out.ts(직접 로그아웃 때 삭제), conversion-flow.ts finishRun(변환을 마치면 — 한 문제라도 성공했을 때(ok > 0) — 올린 파일 삭제, 12-26.
//    성공한 문제가 하나도 없을 때만 남긴다. 결과는 24시간 그대로. 정답은 job-store answers·시험지 이름은 session-store examName 에 같이 담긴다).
//    문장은 흐름 워커 F5(로그인한 채 이어서 하기 → 계정 귀속)가 들어간 규칙 기준 — F5와 함께 맞음
// ⚠️ 웹사이트의 무료 사용은 '무료 이용'으로 쓴다 — 웹은 맛보기가 아니라 정식 서비스다(D-066). 옛 초안의 맛보기 표현을 되살리지 말 것.
// ⚠️ 제6조 위탁 이전의 법적 근거는 제28조의8 제1항 제3호 가목이다(정보주체와의 계약의 체결·이행을 위한 처리위탁·보관 + 제2항 각 호의
//    사항을 방침에 공개). 옛 정보통신망법식 문언('이용자에게 편의를 제공하기 위한')을 되살리지 말 것. 메타 픽셀 블록에는 쓰지 말 것(그 블록 위 주석 참조).
// ⚠️ 제7조 보관 기간 문장은 계정 연결 여부(StoredSession.accountId)로 갈린다(ConvertApp passGate·resumeIntent 의 patchSession 에서 붙는다).
//    F5 수정 전 코드에서는 '로그인만 하고 이어서 하기'가 계정을 붙이지 않는다 — 이 문장은 F5와 같이 배포해야 맞다.
// ⚠️ 이 개정은 탈퇴 원장이 배포되는 순간(12-28)부터 필요하다 — 시행일을 늦추지 말 것(0032 가 그날부터 기록한다).
// ─────────────────────────────────────────────────────────────────────────────────────────────

/**
 * 사업자 연락 전화번호 — 제11조(개인정보 보호책임자 연락처)와 맨 아래 사업자 정보 줄이 같은 값을 쓴다(D-068 D3, 12-15 초안).
 * 홈 푸터의 BUSINESS_INFO.phone(src/app/page.tsx)과 같은 번호여야 한다 — 바뀌면 둘 다 고친다(시험 contact.test.ts 가 대조).
 */
const BUSINESS_PHONE = "010-4552-5994";

/**
 * 국외 수탁자 7곳 — 제5조 표(법인명·이전 국가)와 제6조 표(법인명·이전 국가·개인정보 문의처)가 같은 출처를 쓴다.
 * 각 회사 공식 문서에서 2026-12-15 확인. 법인명·문의처가 바뀌면 이 목록 한 곳만 고친다.
 * 메타 픽셀(Meta Platforms, Inc.)은 위탁이 아니라 별도 블록(제6조 아래쪽)에서 따로 고지한다.
 */
const INTL = {
  supabase: { name: "Supabase Pte. Ltd.", country: "싱가포르", contact: "privacy@supabase.com" },
  vercel: { name: "Vercel Inc.", country: "미국", contact: "privacy@vercel.com" },
  mathpix: { name: "Mathpix, Inc.", country: "미국", contact: "support@mathpix.com" },
  anthropic: { name: "Anthropic, PBC", country: "미국", contact: "privacy@anthropic.com" },
  resend: { name: "Plus Five Five, Inc.(Resend)", country: "미국", contact: "privacy@resend.com" },
  google: { name: "Google LLC", country: "미국", contact: "googlekrsupport@google.com" },
  upstash: { name: "Upstash, Inc.", country: "미국", contact: "support@upstash.com" },
} as const;

export default function PrivacyPage() {
  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-20 bg-zinc-50">
      <div className="w-full max-w-3xl">
        {/* Header */}
        <div className="text-center mb-10">
          <a href="/" className="inline-flex flex-col items-center gap-3">
            <img src="/mathocr-icon.png" alt="AI MathOCR" width={48} height={48} />
            <Wordmark decorative className="h-[17px] w-auto text-zinc-900" />
          </a>
          <h1 className="text-2xl font-bold mt-4">개인정보처리방침</h1>
          <p className="text-zinc-500 text-sm mt-2">
            시행일: 2026년 12월 28일 (최초 시행 2026년 7월 8일 · 7월 11일 개정:
            제7조의2 온라인 맞춤형 광고 고지 신설 · 7월 12일 개정: 수탁자 표에
            나이스페이먼츠·Upstash 추가 · 7월 21일 개정: 제7조의2에 네이버
            프리미엄 로그분석 추가 · 7월 22일 개정: 메타 픽셀 국외 이전 고지 및
            행태정보 항목 보완, 이전받는 자의 연락처·이전의 법적 근거 명시 및
            보유 기간 구체화, 메타 맞춤 타겟 보유 기간을 비즈니스 도구 약관 문언에
            맞게 정정 · 10월 10일 개정: 문제·그림 영역 자동 인식(Google Gemini)
            위탁 및 국외 이전 고지 추가, AI 해설 생성 반영, 수집 항목(가입 경로·부정
            가입 차단 기록)과 보유 기간 보완, 더 이상 이용하지 않는 결제대행사(토스페이먼츠)
            삭제 · 11월 4일 개정: 채팅 상담(채널톡) 도입에 따른 수집 항목·보유 기간 및
            채널코퍼레이션 위탁 추가 · 11월 6일 개정: 내 파일함(변환 결과물 30일 보관·받기
            링크) 도입에 따른 수집 항목·목적·보유 기간·제3자 전달·국외 이전 추가 · 12월
            28일 개정: 개인정보 보호책임자 연락처에 전화번호 명시, 웹사이트에서의 변환 도입에 따른 처리 방식·수집 항목·목적·보유 기간(국외 이전의 법적 근거·이전 항목·시점 보완 포함)
            추가, 탈퇴 후 재가입 시 무료 혜택 중복 방지를 위한 기록 추가, 변환 결과물 형식
            표기 정리, 수탁자 법인명 표기 정정 및 연락처 명시, 프로모션 코드 중복 사용 방지
            기록 고지)
          </p>
        </div>

        {/* Content */}
        <div className="card rounded-xl p-8 md:p-10 shadow-sm">
          <PrivacyContent />
        </div>

        <div className="mt-6 text-center">
          <a
            href="/"
            className="text-sm text-zinc-500 hover:text-zinc-900 transition-colors"
          >
            홈으로 돌아가기
          </a>
        </div>
      </div>
    </div>
  );
}

function PrivacyContent() {
  return (
    <div className="space-y-8 text-sm text-zinc-600 leading-relaxed">
      <p>
        AI MathOCR(이하 &ldquo;서비스&rdquo;)은 「개인정보 보호법」 등 관련 법령을
        준수하며, 이용자의 개인정보를 보호하기 위하여 다음과 같이
        개인정보처리방침을 수립·공개합니다.
      </p>

      {/* 제1조 */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-900 mb-3">
          제1조 (수집하는 개인정보의 항목 및 수집 방법)
        </h2>
        <p className="mb-2">
          서비스는 회원가입 및 서비스 제공을 위해 다음의 개인정보를 수집합니다.
        </p>
        <ul className="list-disc pl-5 space-y-2">
          <li>
            <strong className="text-zinc-900">회원가입(필수):</strong> 이메일
            주소, 비밀번호(암호화하여 저장), (선택) 프로모션 코드, (선택) 광고성 정보 수신
            동의 여부
          </li>
          <li>
            <strong className="text-zinc-900">회원가입 시 자동 생성·수집:</strong>{" "}
            가입 경로 정보(유입된 광고·캠페인 구분값), 크레딧 잔액·유효기간, 부정 가입 방지를
            위한 기록(가입이 제한된 경우 제한 사유, 이메일 도메인, IP 주소)
          </li>
          <li>
            <strong className="text-zinc-900">서비스 이용 시 자동 생성·수집:</strong>{" "}
            변환 이력(업로드 파일명 또는 입력한 시험지명, 문제·해설·AI 해설 수, 차감·환불
            크레딧, 변환 상태 및 일시, 이용 경로(데스크톱 프로그램·웹사이트)), 웹사이트 변환
            처리 기록(문제별 처리 상태·오류 코드·시도 횟수, 요청 확인과 중복 처리 확인을 위해
            문제 영역 이미지를 되돌릴 수 없게 바꾼 값), 웹사이트 무료 이용 사용 수, 웹사이트
            무료 이용 일일 한도 관리 기록(IP 주소, 같은 IP에서 이용한 계정 식별자, IP·계정별
            일일 이용 수), 가입 무료 크레딧과 웹사이트 무료 이용의 중복 수령·사용 방지를 위해
            계정에 쓰인 이메일 주소를 되돌릴 수 없게 바꾼 값(이메일 변경 전·후 주소 포함),
            자동 영역 인식 이용 기록(인식된 문제·그림 수), AI 해설 생성 처리 기록(처리
            결과·처리량), 오류 로그(오류 유형·메시지·기술 정보, 한/글 버전 등 실행 환경 정보,
            파일명), 안내 메일 발송 여부·시각, 접속 및 이용 기록, IP 주소, 쿠키
          </li>
          <li>
            <strong className="text-zinc-900">유료 결제 시:</strong> 결제 금액,
            충전 크레딧, 결제대행사(PG) 거래 식별자, 결제 상태, 결제 승인·지급 실패·취소
            통보 기록(거래 식별자, 회원 식별자가 들어 있는 주문번호, 금액) (신용카드 번호 등
            결제수단 정보는 결제대행사가 처리하며 서비스는 저장하지 않습니다)
          </li>
          <li>
            <strong className="text-zinc-900">내 파일함 이용 시(자동 보관을 끄지 않은 경우):</strong>{" "}
            변환 결과물(한글 문서 파일 — 원본에서 잘라 낸 그림 영역과, 인식에 실패해 이미지로 넣은
            문제·해설 영역이 포함될 수 있음), 첫 문제의 인식 내용(문제 글·수식 및 그림 1장),
            파일명, 변환 일시, 문제·해설·그림 수, 받기 링크를 만든 경우 그 링크 정보
          </li>
          <li>
            <strong className="text-zinc-900">오변환 신고 시:</strong> 신고 내용,
            신고 대상 이미지(원본 및 변환 결과)
          </li>
          <li>
            <strong className="text-zinc-900">채팅 상담 기능 이용 시:</strong> (웹사이트
            방문 시 자동) 채팅 이용자를 구분하기 위한 쿠키 식별값, 접속 기록 및 브라우저 정보 /
            (상담 시) 문의 내용, 이용자가 입력하거나 첨부한 정보(캡처 이미지·파일 등), (선택)
            답변 알림을 받을 이메일 주소
          </li>
          <li>
            <strong className="text-zinc-900">프로모션 코드 사용 시(만료 크레딧 자동 재지급 포함):</strong>{" "}
            사용한 코드와 지급 크레딧, 지급 일시, 같은 코드의 중복 사용을 막기 위한 이메일
            주소(표기를 통일한 값 포함), 회원이 직접 코드를 입력한 경우의 IP 주소
          </li>
          <li>
            <strong className="text-zinc-900">회원 탈퇴 시:</strong> 이메일 주소를 되돌릴 수
            없게 바꾼 값(이 항목에는 이메일 원문이 포함되지 않습니다), 웹사이트 무료 이용 사용
            수, 가입 무료 크레딧 지급 여부·지급 일시, 탈퇴 일시
          </li>
          <li>
            <strong className="text-zinc-900">약관·개인정보 동의 시:</strong> 동의
            여부, 동의한 문서 버전, 동의 일시, 접속 IP 및 브라우저 정보(User-Agent)
          </li>
        </ul>
        <p className="mt-2">
          이용자가 업로드하는 이미지와 그 변환 결과물에는 개인정보(예: 시험지에 포함된
          성명 등)가 포함될 수 있으므로, 이용자는 개인정보가 불필요하게 포함되지 않도록
          유의하여야 합니다.
        </p>
        <p className="mt-2">
          웹사이트에서 올린 PDF·사진 파일은 이용자의 브라우저(기기)에 보관됩니다. 로그인한
          이용자가 문제 찾기·변환을 요청하면 그에 필요한 쪽 또는 문제 영역의 이미지만 서버를
          거쳐 처리되며, 서비스는 이 이미지를 저장하지 않습니다(처리를 맡은 수탁자의 보관
          정책은 제6조에 따릅니다). 웹사이트에서 만든 변환 결과물은 이용자의 브라우저에서
          만들어지며, 내 파일함 자동 보관을 끄지 않은 경우(신규 회원은 기본으로 켜져 있으며,
          내 파일함 화면에서 끌 수 있습니다) 결과물과 첫 문제 인식 내용이 서비스에 보관됩니다.
        </p>
      </section>

      {/* 제2조 */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-900 mb-3">
          제2조 (개인정보의 처리 목적)
        </h2>
        <ul className="list-disc pl-5 space-y-2">
          <li>회원 가입 의사 확인, 본인 식별·인증, 회원 자격 유지·관리</li>
          <li>OCR·AI 변환, 문제·그림 영역 자동 인식 및 AI 해설 생성 서비스의 제공과 크레딧의 관리</li>
          <li>변환 결과물의 보관 및 다시 받기(내 파일함), 이용자가 요청한 받기 링크의 제공</li>
          <li>유료 서비스의 결제, 환불 및 정산 처리</li>
          <li>
            오류 대응, 서비스 품질 개선, 부정 이용 방지 및 이용 제한(웹사이트 무료 이용의 이용
            범위 관리, 탈퇴 후 재가입을 통한 무료 혜택 중복 수령 방지, 프로모션 코드 중복 사용
            방지 포함)
          </li>
          <li>공지사항 전달, 문의 응대 및 분쟁 처리</li>
          <li>서비스 이용 통계 분석 및 서비스 개선</li>
          <li>
            이벤트·혜택 등 마케팅 정보 전달 (수신에 동의한 회원에 한하며,
            수신 거부는 언제든 가능)
          </li>
        </ul>
      </section>

      {/* 제3조 */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-900 mb-3">
          제3조 (개인정보의 보유 및 이용 기간)
        </h2>
        <p className="mb-2">
          서비스는 원칙적으로 개인정보의 처리 목적이 달성되면 지체 없이
          해당 정보를 파기합니다. 다만 다음의 정보는 명시한 기간 동안
          보유합니다.
        </p>
        <ul className="list-disc pl-5 space-y-2">
          <li>
            회원 정보(이메일, 웹사이트 무료 이용 사용 수, 이메일 주소를 되돌릴 수 없게 바꾼 값
            등): 회원 탈퇴 시까지 (탈퇴 시 지체 없이 파기하되, 아래 탈퇴 후 재가입 혜택 중복
            방지 기록은 일반 회원 정보와 분리해 보관)
          </li>
          <li>
            변환 이력(웹사이트 변환 처리 기록 포함) 및 오류 로그: 수집일로부터 1년 (회원 탈퇴 시
            지체 없이 파기)
          </li>
          <li>
            내 파일함 보관 파일 및 첫 문제 인식 내용: 변환일로부터 30일째 되는 날까지 (기간이
            지나면 자동 파기, 이용자가 삭제하거나 탈퇴하면 지체 없이 파기)
          </li>
          <li>
            내 파일함 목록 정보(파일명·변환 일시·문제 수): 보관 기간 만료일로부터 30일
          </li>
          <li>
            AI 해설 생성 처리 기록: 수집일로부터 1년 (회원 탈퇴 시 회원과의 연결을 즉시
            해제하여 개인을 알아볼 수 없는 통계 정보로만 보관)
          </li>
          <li>부정 가입 방지 기록(가입 제한 사유·이메일 도메인·IP 주소): 수집일로부터 90일</li>
          <li>
            탈퇴 후 재가입 혜택 중복 방지 기록(이메일 주소를 되돌릴 수 없게 바꾼 값·웹사이트
            무료 이용 사용 수·가입 무료 크레딧 지급 여부·지급 일시·탈퇴 일시): 회원 탈퇴일로부터
            1년
          </li>
          <li>
            프로모션 코드 중복 사용 방지 기록(이메일 주소·IP 주소, 만료 크레딧 자동 재지급 기록
            포함): 지급일로부터 1년 (회원 탈퇴 시 회원과의 연결을 해제한 채 기간이 끝날 때까지
            보관)
          </li>
          <li>
            웹사이트 무료 이용 일일 한도 관리 기록: 마지막 기록 시점으로부터 2일 (기록할 때마다
            2일이 다시 계산되며, 기간이 지나면 자동 삭제)
          </li>
          <li>
            API 요청 횟수 기록(IP 주소 또는 계정 식별자 기준): 요청 횟수를 세는 단위 시간(최대
            24시간)의 2배가 지나면 자동 삭제되므로 최대 2일
          </li>
          <li>
            오변환 신고 이미지: 신고 검수 및 보상 처리가 완료되면 지체 없이 파기
          </li>
          <li>
            채팅 상담 기록: 마지막 상담·접속일로부터 3년 보관 후 파기(상담하지 않은 방문자의
            구분 정보는 90일). 이용자가 삭제를 요청하면 법령상 보관 의무가 없는 부분은 지체 없이
            파기
          </li>
          <li>
            약관·개인정보 동의 이력: 회원 탈퇴 후에도 「전자상거래법」상 계약에 관한
            기록으로서 5년간 보존
          </li>
          <li>
            관계 법령에 따른 보존
            <ul className="list-[circle] pl-5 mt-1 space-y-1">
              <li>계약 또는 청약철회 등에 관한 기록: 5년 (전자상거래법)</li>
              <li>대금결제 및 재화 등의 공급에 관한 기록: 5년 (전자상거래법)</li>
              <li>소비자의 불만 또는 분쟁처리에 관한 기록: 3년 (전자상거래법)</li>
              <li>표시·광고에 관한 기록: 6개월 (전자상거래법)</li>
              <li>접속(로그인) 기록: 3개월 (통신비밀보호법)</li>
            </ul>
          </li>
        </ul>
      </section>

      {/* 제4조 */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-900 mb-3">
          제4조 (개인정보의 제3자 제공)
        </h2>
        <p>
          서비스는 이용자의 개인정보를 제2조의 목적 범위 내에서만 처리하며,
          이용자의 별도 동의가 있거나 법령에 특별한 규정이 있는 경우를 제외하고는
          개인정보를 제3자에게 제공하지 않습니다. 다만 온라인 맞춤형 광고를 위한
          행태정보의 처리 및 그에 따른 국외 이전은 제6조 및 제7조의2에서 정하는
          바에 따릅니다.
        </p>
        <p className="mt-2">
          이용자가 내 파일함에서 받기 링크를 만들어 다른 사람에게 전달하는 경우, 그 링크를
          가진 사람은 보관 기간 동안 해당 결과물을 받을 수 있습니다. 이는 이용자 본인의
          요청에 따라 이용자가 정한 상대에게 결과물을 전달하는 것으로, 링크의 전달 범위는
          이용자가 정합니다. 카카오톡으로 보내는 경우 파일 이름·문제 수·보관 기한·받기
          링크가 이용자의 카카오톡을 통해 전송됩니다.
        </p>
      </section>

      {/* 제5조 */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-900 mb-3">
          제5조 (개인정보 처리의 위탁)
        </h2>
        <p className="mb-3">
          서비스는 원활한 서비스 제공을 위하여 아래와 같이 개인정보 처리 업무를
          위탁하고 있으며, 관련 법령에 따라 위탁계약 시 개인정보의 안전한 관리를
          위한 사항을 규정하고 있습니다.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs md:text-sm">
            <thead>
              <tr className="border-b border-zinc-300 text-zinc-900">
                <th className="py-2 pr-3 font-semibold">수탁자</th>
                <th className="py-2 pr-3 font-semibold">위탁 업무</th>
                <th className="py-2 font-semibold">이전 국가</th>
              </tr>
            </thead>
            <tbody className="align-top">
              {[
                // 이전 국가 = 프로젝트 리전(대시보드 Settings › General — 2026-11-06 확인: Southeast Asia (Singapore))
                // 국외 수탁자 7곳의 법인명은 각 회사 공식 표기(2026-12-15 확인)이고, 제6조의 연락처 표와 같은 출처(INTL)를 쓴다.
                [INTL.supabase.name, "회원 인증, 데이터베이스 및 파일 저장(내 파일함 포함)", INTL.supabase.country],
                [INTL.vercel.name, "웹사이트 및 서버(API) 호스팅", INTL.vercel.country],
                [INTL.mathpix.name, "수식 광학 문자 인식(OCR) 처리", INTL.mathpix.country],
                [INTL.anthropic.name, "인공지능 이미지 분석 및 AI 해설 생성(Claude)", INTL.anthropic.country],
                [INTL.resend.name, "이메일(인증·안내 메일) 발송", INTL.resend.country],
                [
                  INTL.google.name,
                  "서비스 이용 통계 분석(Google Analytics), 인공지능 문제·그림 영역 자동 인식(Gemini)",
                  INTL.google.country,
                ],
                [
                  INTL.upstash.name,
                  "API 요청 횟수 제한 및 웹사이트 무료 이용의 일일 한도 관리(비정상 접근·부정 이용 방지) 처리",
                  INTL.upstash.country,
                ],
                ["나이스페이먼츠(주)", "신용카드 등 결제 처리", "대한민국"],
                ["주식회사 채널코퍼레이션", "채팅 상담 시스템 운영 및 상담 기록 보관", "대한민국"],
              ].map(([name, work, country]) => (
                <tr key={name} className="border-b border-zinc-100">
                  <td className="py-2 pr-3 text-zinc-900">{name}</td>
                  <td className="py-2 pr-3">{work}</td>
                  <td className="py-2">{country}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 제6조 */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-900 mb-3">
          제6조 (개인정보의 국외 이전)
        </h2>
        <p className="mb-2">
          서비스는 위 제5조의 수탁자 중 국외에 소재한 7개 회사({INTL.supabase.name} ·{" "}
          {INTL.vercel.name} · {INTL.mathpix.name} · {INTL.anthropic.name} ·{" "}
          {INTL.resend.name} · {INTL.google.name} · {INTL.upstash.name})에게 개인정보
          처리를 위탁함에 따라, 서비스 제공에 필요한 범위에서 개인정보가 국외로 이전됩니다.
        </p>
        <p className="mt-3 mb-2 font-semibold text-zinc-900">
          이전받는 자(명칭 및 연락처)
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs md:text-sm">
            <thead>
              <tr className="border-b border-zinc-300 text-zinc-900">
                <th className="py-2 pr-3 font-semibold">이전받는 자</th>
                <th className="py-2 pr-3 font-semibold">이전 국가</th>
                <th className="py-2 font-semibold">개인정보 문의처</th>
              </tr>
            </thead>
            <tbody className="align-top">
              {Object.values(INTL).map((r) => (
                <tr key={r.name} className="border-b border-zinc-100">
                  <td className="py-2 pr-3 text-zinc-900">{r.name}</td>
                  <td className="py-2 pr-3 whitespace-nowrap">{r.country}</td>
                  <td className="py-2 break-all">{r.contact}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="list-disc pl-5 space-y-2 mt-4">
          <li>
            <strong className="text-zinc-900">이전되는 개인정보 항목:</strong> 제1조의 수집 항목
            중 수탁자별로 전달·보관되는 항목은 아래와 같습니다.
            {/* 마이그레이션 기준 점검 2026-12-15(법무 재검수 L2): profiles·payments·payment_events·conversions·error_logs·
                conversion_reports·user_consents·blocked_signups·auto_detect_usage·ai_usage_log·stored_files·web_convert_items·
                email_abuse_ledger. 표를 더하거나 컬럼을 늘리면 제1조와 이 목록을 같이 고칠 것. 목록이 완전하므로 '등'을 붙이지 않는다. */}
            <ul className="list-[circle] pl-5 mt-1 space-y-1">
              <li>
                {INTL.supabase.name}(회원 인증·데이터베이스·파일 저장): 회원 정보(이메일 주소, 암호화한
                비밀번호, 가입 경로 정보, 광고성 정보 수신 동의 여부, 크레딧 잔액·유효기간, 내 파일함
                자동 보관 설정, 웹사이트 무료 이용 사용 수, 이메일 주소를 되돌릴 수 없게 바꾼 값, 안내
                메일 발송 여부·시각), 부정 가입 방지 기록, 약관·개인정보 동의 이력, 변환 이력, 웹사이트
                변환 처리 기록, 자동 영역 인식 이용 기록, AI 해설 생성 처리 기록, 오류 로그, 결제 기록(결제
                승인·지급 실패·취소 통보 기록 포함), 오변환 신고(신고 내용·이미지), 내 파일함 보관
                파일·목록 정보·받기 링크 정보·첫 문제 인식 내용, 탈퇴 후 재가입 혜택 중복 방지 기록,
                프로모션 코드 중복 사용 방지 기록(이메일 주소·IP 주소)
              </li>
              <li>
                {INTL.mathpix.name}·{INTL.anthropic.name}: 인식·변환·분석할 문제·해설 영역 이미지(웹사이트에서는
                브라우저에서 잘라 낸 문제 영역 이미지). {INTL.anthropic.name}에는 AI 해설 생성 시
                선택한 학년도 전달됩니다.
              </li>
              <li>
                {INTL.google.name}: 문제·그림 영역 자동 인식에 보내는 시험지 쪽 이미지(웹사이트에서는
                브라우저에서 만든 쪽 이미지), 이용 통계 분석을 위한 방문·이용 기록과 쿠키 식별값
              </li>
              <li>
                {INTL.vercel.name}: 서비스 서버(API)를 거치는 요청 정보와 IP 주소를 포함한 이용·접속
                기록
              </li>
              <li>{INTL.resend.name}: 이메일 주소와 발송하는 인증·안내 메일의 내용</li>
              <li>
                {INTL.upstash.name}: API 요청 횟수 기록(IP 주소 또는 계정 식별자 기준)과 웹사이트 무료
                이용 일일 한도 관리 기록(IP 주소, 같은 IP에서 이용한 계정 식별자, IP·계정별 일일 이용
                수)
              </li>
            </ul>
          </li>
          <li>
            <strong className="text-zinc-900">이전 국가:</strong> 미국·싱가포르 (각 수탁자의
            서버 소재지는 위 표와 같으며, 데이터베이스와 내 파일함 보관 파일은 싱가포르)
          </li>
          <li>
            <strong className="text-zinc-900">이전 일시 및 방법:</strong> 회원가입·서비스
            이용·안내 메일 발송·회원 탈퇴 시점에 정보통신망을 통하여 전송합니다. 문제·그림
            영역을 인식하거나 변환·AI 해설 생성을 요청하는 때에는 이용자가 요청한 시점에 해당
            이미지가 전송됩니다.
          </li>
          <li>
            <strong className="text-zinc-900">이용 목적 및 보유 기간:</strong>{" "}
            제2조의 목적 범위 내에서 처리합니다. {INTL.supabase.name}에 있는 위 정보는
            제3조에서 정한 기간(관계 법령에 따른 보존 기간 포함)까지 보관한 뒤 파기하고,{" "}
            {INTL.upstash.name}에 있는 API 요청 횟수 기록과 웹사이트 무료 이용 일일 한도 관리
            기록은 마지막 기록 시점으로부터 최대 2일 뒤 자동으로 파기합니다. 이미지
            인식·변환·분석·이메일 발송·서버 처리를 위해{" "}
            {INTL.vercel.name}·{INTL.mathpix.name}·{INTL.anthropic.name}·{INTL.resend.name}·
            {INTL.google.name}에 전달된 처리 데이터는 처리 후 각 수탁자의 보관 정책에 따라
            파기됩니다.
          </li>
          <li>
            <strong className="text-zinc-900">이전의 법적 근거:</strong> 정보주체와의
            서비스 이용계약의 체결 및 이행을 위하여 개인정보의 처리위탁·보관이 필요한
            경우로서, 「개인정보 보호법」 제28조의8 제2항 각 호의 사항을 이 개인정보처리방침에
            공개한 경우에 해당하여 같은 법 제28조의8 제1항 제3호 가목에 근거합니다.
          </li>
          <li>
            <strong className="text-zinc-900">수탁자 연락처:</strong> 위 표의 수탁자별
            개인정보 문의처에 직접 문의할 수 있으며, 서비스의 개인정보 보호책임자(제11조)를
            통해서도 문의할 수 있습니다.
          </li>
        </ul>
        <p className="mt-2">
          내 파일함 보관은 내 파일함 화면의 &lsquo;변환할 때 자동 보관&rsquo;을 꺼서 거부할 수
          있으며, 이 경우에도 변환 서비스 이용에는 제한이 없습니다. 그 밖의 국외 이전은
          이용자가 서비스 이용을 중단(회원 탈퇴)함으로써 거부할 수 있으나, 이 경우 서비스의 전부 또는 일부를 이용할 수 없습니다.
        </p>
        {/* 아래 메타 픽셀 국외 이전 블록 — 위 위탁 이전과 달리 서비스 기능과
            무관하므로, 거부 효과 문장(회원 탈퇴)이 이 블록에 걸리지 않도록
            반드시 이 위치보다 앞에 둘 것.
            2026-07-22 2차 개정: 이전받는 자의 명칭·주소·문의 경로를 본문에 직접
            기재(법 제28조의8 제2항 제3호가 요구하는 '명칭과 연락처'), 이벤트
            데이터 보유 기간(최대 2년 — 메타 비즈니스 도구 약관)을 명시,
            거부 경로를 이 블록 안에 직접 노출.
            ⚠️ '이전의 법적 근거'로 제28조의8 제1항 제3호(계약 이행에 필요한
            처리위탁·보관)를 인용하지 말 것 — 맞춤형 광고는 계약 이행에 필요한
            처리가 아니고, 바로 아래 '거부해도 서비스 이용에 제한 없음'과
            정면으로 모순된다. 동의 기반(제1항 제1호)으로 전환하려면 쿠키 동의
            배너로 이전 전에 동의를 받아야 하는데, 2026-07-22 사용자 결정으로
            배너는 도입하지 않았다(트래픽 확대 시 재검토 — CHECKLIST Phase 81).
            그때까지는 조항을 단정하지 않고 제2항 각 호 공개 사실만 서술한다.
            2026-07-22 3차 개정: 맞춤 타겟 유지 기간 '최대 180일' 삭제(사실 오류).
            ⚠️ 맞춤 타겟 유지 기간을 N일로 적지 말 것 — 메타 비즈니스 도구 약관에는
            일수 자체가 없고, N일은 광고 관리자의 제품 설정 상한일 뿐 보유기간
            보장이 아니다. 상한은 메타가 바꾸면 방침이 자동으로 틀려진다
            (2026-05-18 Purchase 이벤트 기반 맞춤 타겟 180→730일 확대, 기존 타겟
            자동 이관). 약관 문언("이벤트 데이터 최대 2년" + "타겟은 계정 도구로
            삭제할 때까지")만 인용할 것. 이 서비스는 결제 완료 시 Purchase 픽셀을
            실제로 발화하므로(charge/success/page.tsx) 과소 기재 위험이 크다 —
            방침에서 과소 기재는 과다 기재보다 위험하다.
            같은 문장이 제7조의2 '보유·이용 기간'에도 있으니 함께 고칠 것. */}
        <p className="mt-4 mb-2">
          또한 서비스는 온라인 맞춤형 광고 및 광고 성과 측정을 위하여 광고 사업자가
          제공하는 도구(메타 픽셀)를 이용하고 있으며, 이에 따라 아래와 같이
          개인정보가 국외로 이전됩니다. 행태정보의 수집·이용에 관한 자세한 내용은
          제7조의2에서 정합니다.
        </p>
        <ul className="list-disc pl-5 space-y-2">
          <li>
            <strong className="text-zinc-900">이전받는 자(명칭 및 연락처):</strong>{" "}
            Meta Platforms, Inc. · 주소: 1 Meta Way, Menlo Park, California
            94025, USA · 대표 전화: +1-650-543-4800 · 개인정보 관련 문의 및 권리
            행사:{" "}
            <a
              href="https://help.meta.com/support/privacy/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--accent)] hover:underline break-all"
            >
              help.meta.com/support/privacy
            </a>{" "}
            (메타의 개인정보처리방침은{" "}
            <a
              href="https://www.facebook.com/privacy/policy/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--accent)] hover:underline break-all"
            >
              facebook.com/privacy/policy
            </a>
            에서 확인할 수 있습니다)
          </li>
          <li>
            <strong className="text-zinc-900">이전되는 국가:</strong> 미국
          </li>
          <li>
            <strong className="text-zinc-900">이전 일시 및 방법:</strong> 이용자가
            서비스를 이용하는 시점에 이용자의 브라우저에서 정보통신망을 통하여 전송
          </li>
          <li>
            <strong className="text-zinc-900">이전되는 개인정보 항목:</strong>{" "}
            웹사이트 방문·페이지 조회 정보, 쿠키·기기·브라우저 식별 정보,
            회원가입·결제 완료 등 전환 이벤트의 발생 사실 및 결제 금액 (성명·이메일
            등 개인을 직접 식별하는 정보는 이전하지 않습니다)
          </li>
          <li>
            <strong className="text-zinc-900">이용 목적 및 보유 기간:</strong>{" "}
            맞춤형 광고 제공 및 광고 성과 측정을 위하여 이용합니다. 메타는 자사
            비즈니스 도구 약관에 따라 이벤트 데이터를 최대 2년간 보유할 수
            있으며, 해당 데이터로 생성된 맞춤 타겟은 서비스가 메타의 계정 도구를
            통해 삭제할 때까지 보유될 수 있습니다.
          </li>
          <li>
            <strong className="text-zinc-900">이전에 관한 고지:</strong>{" "}
            서비스는 이 이전에 관하여 이전받는 자, 이전되는 국가, 이전 일시 및
            방법, 이전되는 개인정보 항목, 이용 목적 및 보유 기간, 거부 방법·절차
            및 거부의 효과를 이 개인정보처리방침에 공개하고 있습니다. 이용자는
            아래 &lsquo;거부 방법 및 절차&rsquo;에 따라 언제든지 이 이전을 거부할
            수 있습니다.
          </li>
          <li>
            <strong className="text-zinc-900">거부 방법 및 절차:</strong> 이용자는
            다음의 방법으로 이 국외 이전을 거부할 수 있습니다.
            <ul className="list-[circle] pl-5 mt-1 space-y-1">
              <li>
                웹 브라우저의 설정에서 쿠키를 차단하거나 삭제 (브라우저별 설정 &gt;
                개인정보·보안 메뉴)
              </li>
              <li>
                메타 광고 설정(
                <a
                  href="https://www.facebook.com/adpreferences"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[var(--accent)] hover:underline break-all"
                >
                  facebook.com/adpreferences
                </a>
                )에서 맞춤형 광고 표시 해제
              </li>
              <li>
                광고 추적을 차단하는 브라우저 확장 프로그램 사용
              </li>
            </ul>
            <span className="block mt-1">
              메타 픽셀 관련 쿠키를 차단하거나 메타 광고 설정에서 맞춤형 광고를
              해제하더라도 서비스 이용에는 제한이 없으며, 맞춤형 광고 제공과 광고
              성과 측정만 이루어지지 않습니다. 다만 브라우저에서 모든 쿠키를
              차단하는 경우에는 제7조에 따라 로그인 유지 등 서비스 이용에 제한이
              있을 수 있습니다.
            </span>
          </li>
        </ul>
      </section>

      {/* 제7조 */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-900 mb-3">
          제7조 (쿠키 등 자동 수집 장치의 설치·운영 및 거부)
        </h2>
        <p>
          서비스는 이용 통계 분석(Google Analytics), 채팅 상담 기능 제공(채널톡)과
          온라인 맞춤형 광고 및 광고 성과 측정을 위한 광고 사업자의 도구(메타 픽셀 등 —
          자세한 내용은 제7조의2 참조)를 위하여 쿠키를 사용할 수 있습니다. 이용자는 웹 브라우저의
          설정을 통해 쿠키 저장을 거부하거나 삭제할 수 있으며, 이 경우 서비스
          이용에 일부 제한이 있을 수 있습니다.
        </p>
        {/* 웹사이트 변환 화면의 브라우저 보관(2026-12-28 신설). 기간·삭제 조건은 session-store.ts·job-store.ts·sign-out.ts 와 맞춘 것이다.
            ⚠️ 올린 파일의 기간은 저장본에 계정이 붙었는지(StoredSession.accountId)로 갈린다. 이 문장은 흐름 워커의 F5 수정(로그인한 상태에서
            [이어서 하기]를 누르면 주인 없는 저장본이 그 계정에 귀속)이 들어간 규칙을 쓴 것이다 — 'F5가 합쳐지기 전 코드'에서는
            로그인만 하고 이어서 하기를 누르면 계정이 붙지 않아 1시간 그대로이므로, F5와 같이 배포해야 맞는다.
            7일은 올린 때부터 센다(createdAt 기준, 연결된 때부터가 아니다). 규칙을 바꾸면 이 문장도 같이 고칠 것.
            12-26: '한 문제 이상 변환을 마쳤을 때(올린 파일)' 추가 — conversion-flow.ts finishRun 이 step:"done" 에서 그 시험지의 올린 파일 저장본을
            지운다(`ok > 0` — 한 문제라도 성공했을 때. 성공한 문제가 하나도 없을 때만 다시 시도할 수 있게 남긴다. 한 문제도 끝나기 전의 [그만두기]는
            성공이 0이라 남고, 한 문제 이상 성공한 뒤의 [그만두기]는 지운다). 변환 결과(job-store)는 24시간 그대로.
            12-26 출시 전 검수 B2(세 구절만 바꿈, 그 밖의 문장·시행일은 그대로): ① '한 문제 이상' — 위 finishRun 의 ok > 0 과 같게.
            ② '변환 결과(결과 화면에서 입력한 정답 포함)' — job-store.ts StoredJob.answers 가 결과와 같은 기록에 담겨 24시간 보관되고, 로그아웃·
            다른 계정·새 시험지에서 같이 지워진다. ③ '올린 파일(시험지 이름·…)' — session-store.ts StoredSession.examName 이 올린 파일 보관본에
            저장된다(이름 칸에서 고친 이름). 시험: src/app/privacy/web-storage.test.ts. */}
        <p className="mt-2">
          웹사이트의 변환 화면은 이어서 작업할 수 있도록 올린 파일(시험지 이름·그려 둔 문제 영역·쪽 순서
          포함)과 변환 결과(결과 화면에서 입력한 정답 포함)를 이용자의 기기(브라우저 저장 공간)에 임시로 보관합니다. 올린 파일은
          로그인하지 않은 상태에서는 올린 때부터 1시간, 로그인한 상태에서 올렸거나 로그인한 뒤
          이어서 작업(이어서 하기·문제 찾기·변환)한 경우에는 올린 때부터 7일 동안, 변환 결과는
          24시간 동안 보관하며, 새 파일을 올리거나 해당 항목의 [지우기]를 누를 때, 한 문제 이상 변환을
          마쳤을 때(올린 파일), 이용자가 직접 로그아웃할 때, 다른 계정으로 로그인해 변환 화면을 열 때, 보관 기간이 지난 뒤
          변환 화면을 다시 열 때 삭제됩니다. 로그인 유효시간만 끝난 경우에는 지우지 않고
          화면에서 숨깁니다. 이 보관본 자체는 서비스에 저장되지 않습니다(문제 찾기·변환·내
          파일함 보관을 위한 전송과 보관은 제1조에 따릅니다).
        </p>
        <p className="mt-2">
          이용자는 웹 브라우저의 설정(사이트 데이터 삭제·차단)이나 시크릿(프라이빗) 창 사용으로
          이 보관을 거부하거나 직접 지울 수 있습니다. 거부하더라도 지금 열어 둔 화면에서는
          변환할 수 있으나, 화면을 새로 고치거나 닫은 뒤 이어서 하기와 지난 변환 결과 다시
          받기는 이용할 수 없습니다. 학교·학원 등 여러 사람이 쓰는 기기에서는 보관 기간이
          지나도 변환 화면을 다시 열기 전까지 기기에 남아 있을 수 있으니, 사용 후 로그아웃하거나
          [지우기]·브라우저의 사이트 데이터 삭제를 해 주세요.
        </p>
      </section>

      {/* 제7조의2 — 2026-07-11 신설: 메타 픽셀 등 맞춤형 광고 도구 도입 대비 고지.
          2026-07-21 개정: 네이버 프리미엄 로그분석(검색광고 전환 추적) 병기.
          2026-07-22 개정: 전환 이벤트(가입·결제 완료)와 결제 금액을 수집 항목에
          명시, 광고 사업자 소재 국가 병기, 네이버 보유기간·거부 방법 추가.
          2026-07-22 2차 개정: 메타 이벤트 데이터 보유 기간(최대 2년)을 제6조와
          동일 기준으로 명시, 네이버는 공개된 수치가 없어 확인 경로 안내로 변경
          (⚠️ 전환추적기간 15~20일은 광고 성과 집계 창이지 보유기간이 아님 —
          보유기간으로 옮겨 적지 말 것).
          2026-07-22 3차 개정: 맞춤 타겟 유지 기간 '최대 180일' 삭제(사실 오류).
          ⚠️ 맞춤 타겟 유지 기간을 N일로 적지 말 것 — 근거와 배경은 제6조 메타
          국외 이전 블록 위의 주석 참조. 같은 문장이 제6조에도 있으니 함께 고칠 것.
          메타 픽셀의 국외 이전 고지는 제6조 참조.
          ⚠️ 추적 도구 활성화(NEXT_PUBLIC_META_PIXEL_ID·NEXT_PUBLIC_NAVER_WCS_ID
          설정)는 이 조항 배포 이후에만 할 것 */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-900 mb-3">
          제7조의2 (온라인 맞춤형 광고를 위한 행태정보의 수집·이용)
        </h2>
        <p className="mb-2">
          ① 서비스는 이용자에게 관련성 높은 광고를 제공하기 위하여 다음과 같이
          행태정보를 수집·이용할 수 있습니다.
        </p>
        <ul className="list-disc pl-5 space-y-2">
          <li>
            수집하는 행태정보의 항목: 웹사이트 방문 이력, 페이지 조회·클릭 등
            서비스 내 활동 정보, 회원가입·결제 완료 등 전환 이벤트의 발생 사실 및
            결제 금액 (거래를 구분하기 위한 임의의 문자열이 함께 전송될 수 있으며,
            성명·이메일 등 개인을 직접 식별하는 정보는 포함하지 않습니다)
          </li>
          <li>
            수집 방법: 이용자가 웹사이트 방문 시 광고 사업자가 제공하는 도구(메타
            픽셀 — Meta Platforms, Inc. / 미국, 네이버 프리미엄 로그분석 — 네이버
            주식회사 / 대한민국)를 통한 자동 수집. 각 도구의 실제 사용 여부는 광고
            집행 상황에 따라 달라질 수 있습니다.
          </li>
          <li>
            수집 목적: 관심 기반 맞춤형 광고 제공(리타게팅) 및 광고 성과 측정
          </li>
          <li>
            보유·이용 기간: 각 광고 사업자의 정책에 따릅니다. 메타의 경우 자사
            비즈니스 도구 약관에 따라 이벤트 데이터를 최대 2년간 보유할 수
            있으며, 해당 데이터로 생성된 맞춤 타겟은 서비스가 메타의 계정 도구를
            통해 삭제할 때까지 보유될 수 있습니다. 네이버의 경우 네이버가 별도로
            정한 기간에 따르며, 구체적인 기간은 네이버에 문의하여 확인하실 수
            있습니다.
          </li>
        </ul>
        <p className="mt-2 mb-2">
          ② 이용자는 다음 방법으로 맞춤형 광고를 차단하거나 거부할 수 있습니다.
        </p>
        <ul className="list-disc pl-5 space-y-2">
          <li>웹 브라우저의 쿠키 차단 설정 또는 차단 확장 프로그램 사용</li>
          <li>
            메타 광고 설정(facebook.com/adpreferences)에서 맞춤형 광고 표시 해제
          </li>
          <li>
            네이버 계정의 광고 설정에서 맞춤형 광고 표시 해제
          </li>
        </ul>
        <p className="mt-2">
          ③ 행태정보 수집·이용에 관한 문의는 제11조의 개인정보 보호책임자에게 할
          수 있습니다.
        </p>
      </section>

      {/* 제8조 */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-900 mb-3">
          제8조 (정보주체의 권리·의무 및 행사 방법)
        </h2>
        <p className="mb-2">
          이용자는 언제든지 자신의 개인정보에 대하여 다음의 권리를 행사할 수
          있습니다.
        </p>
        <ul className="list-disc pl-5 space-y-2">
          <li>개인정보 열람·정정·삭제 요구</li>
          <li>개인정보 처리 정지 요구</li>
          <li>회원 탈퇴를 통한 개인정보 수집·이용 동의 철회</li>
        </ul>
        <p className="mt-2">
          권리 행사는 서비스 내 기능 또는 아래 개인정보 보호책임자의 연락처를
          통하여 요청할 수 있으며, 서비스는 지체 없이 조치합니다.
        </p>
      </section>

      {/* 제9조 */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-900 mb-3">
          제9조 (개인정보의 파기)
        </h2>
        <p>
          서비스는 보유 기간의 경과 또는 처리 목적의 달성 등 개인정보가 불필요하게
          되었을 때 지체 없이 해당 개인정보를 파기합니다. 파기 절차는 보유 기간이 만료된
          항목을 시스템의 자동 삭제 절차 또는 개인정보 보호책임자의 확인을 거쳐 선정한 뒤
          파기하는 방식으로 진행합니다. 법령에 따라 보존하는 정보(결제·동의 기록)와 프로모션
          코드의 중복 사용 방지를 위해 보관하는 정보는 회원 계정과의 연결을 해제한 상태로
          보관하고, 탈퇴 후 재가입 혜택 중복 방지를 위해 일정 기간 보관하는 정보는 일반 회원
          정보와 구분되는 별도의 저장 영역에 분리하여 보관하며, 모든 경우 이용자 화면에서는
          접근할 수 없고 서비스 서버의 관리 권한으로만 조회·처리하도록 통제하고 해당 목적
          외에는 이용하지 않습니다. 전자적 파일 형태의
          정보는 복구·재생이 불가능한 방법으로 영구 삭제하며, 그 밖의 기록물은 분쇄하거나
          소각합니다.
        </p>
        {/* 제9조 분리 보관 문장은 실제 구조와 맞춘 것이다(법무 재검수 L4, 2026-12-15):
            · email_abuse_ledger(0032) — 별도 테이블, RLS + public·anon·authenticated 권한 회수, service_role 전용
            · payments(0010)·user_consents(0007) — user_id SET NULL + 이메일 스냅샷(연결만 해제, 같은 테이블). RLS '본인 조회'가
              auth.uid() = user_id 라 연결이 풀리면 이용자는 조회할 수 없다. payment_events 는 RLS 정책이 없어 서버 전용이다.
            결제·동의 기록이 '별도 저장소에 분리'된다고 쓰지 말 것 — 같은 테이블에 남는다. */}
      </section>

      {/* 제10조 */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-900 mb-3">
          제10조 (개인정보의 안전성 확보 조치)
        </h2>
        <ul className="list-disc pl-5 space-y-2">
          <li>비밀번호의 암호화 저장 및 전송 구간 암호화(HTTPS)</li>
          <li>접근 권한의 최소화 및 권한 관리, 접근 통제</li>
          <li>개인정보 처리 시스템에 대한 접근 기록의 보관</li>
        </ul>
      </section>

      {/* 제11조 */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-900 mb-3">
          제11조 (개인정보 보호책임자)
        </h2>
        <p className="mb-2">
          서비스는 개인정보 처리에 관한 업무를 총괄하여 책임지고, 개인정보 처리와
          관련한 이용자의 문의·불만·피해 구제 등을 처리하기 위하여 아래와 같이
          개인정보 보호책임자를 지정하고 있습니다.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>개인정보 보호책임자: 김기환 (대표)</li>
          <li>연락처(전화): {BUSINESS_PHONE}</li>
          <li>
            연락처(이메일):{" "}
            <a
              href="mailto:aimathocr.official@gmail.com"
              className="text-[var(--accent)] hover:underline"
            >
              aimathocr.official@gmail.com
            </a>
          </li>
        </ul>
      </section>

      {/* 제12조 */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-900 mb-3">
          제12조 (권익침해 구제 방법)
        </h2>
        <p className="mb-2">
          이용자는 개인정보 침해로 인한 구제를 받기 위하여 아래 기관에 분쟁 해결이나
          상담 등을 신청할 수 있습니다.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>개인정보분쟁조정위원회: (국번없이) 1833-6972 / www.kopico.go.kr</li>
          <li>개인정보침해신고센터: (국번없이) 118 / privacy.kisa.or.kr</li>
          <li>대검찰청 사이버수사과: (국번없이) 1301 / www.spo.go.kr</li>
          <li>경찰청 사이버수사국: (국번없이) 182 / ecrm.police.go.kr</li>
        </ul>
      </section>

      {/* 제13조 */}
      <section>
        <h2 className="text-lg font-semibold text-zinc-900 mb-3">
          제13조 (개인정보처리방침의 변경)
        </h2>
        <p>
          이 개인정보처리방침은 시행일로부터 적용되며, 법령·정책 또는 서비스의
          변경에 따라 내용의 추가·삭제 및 수정이 있는 경우에는 변경 사항을 서비스
          내 공지를 통하여 고지합니다.
        </p>
      </section>

      <p className="text-xs text-zinc-400 pt-2">
        사업자 정보: 환희에듀테크랩 · 대표 김기환 · 사업자등록번호 880-61-00784
        · 통신판매업신고 2026-인천연수구-1787 · 인천광역시 연수구
        송도문화로84번길 24, 206동 201호 · 전화 {BUSINESS_PHONE} · 이메일
        aimathocr.official@gmail.com
      </p>
    </div>
  );
}
