// GEO: AI 검색엔진·구글이 서비스를 정확히 이해하도록 구조화 데이터(JSON-LD) 제공.
// 사이트 전역에 들어가는 "안정적인" 정보(회사·사이트·소프트웨어)는 StructuredData(전역, layout)에,
// 홈 FAQ처럼 특정 페이지 콘텐츠 기반 데이터는 FaqStructuredData(홈 전용, page.tsx)에 둔다.
import { PLANS, SIGNUP_FREE_CREDITS } from "@/lib/plans";
import { SOCIAL_LINKS } from "@/lib/social";
import { hasTimezone, isoDuration, type WebGuideVideo } from "@/lib/web-guide";

const SITE_URL = "https://mathocr.ai.kr";

// 한글 이름 표기 — 광고·검색에서 실제로 쓰이는 '매쓰OCR'·'매쓰오씨알'을 'AI'와 붙여
// 이름이 같은 다른 서비스(MathOCR, 에듀허브)와 구분한다(10-25 검색광고 점검 §5 ②).
const ALTERNATE_NAMES = ["AI 매쓰OCR", "에이아이 매쓰오씨알"];

const organization = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "AI MathOCR",
  alternateName: ALTERNATE_NAMES,
  url: SITE_URL,
  logo: `${SITE_URL}/mathocr-icon.png`,
  sameAs: [SOCIAL_LINKS.instagram, SOCIAL_LINKS.youtube, SOCIAL_LINKS.threads],
};

const website = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: "AI MathOCR",
  alternateName: ALTERNATE_NAMES,
  url: SITE_URL,
  inLanguage: "ko-KR",
};

const softwareApplication = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "AI MathOCR",
  applicationCategory: "BusinessApplication",
  operatingSystem: "Windows 10, Windows 11",
  url: SITE_URL,
  inLanguage: "ko-KR",
  description:
    "수학문제 OCR Windows 프로그램. 수학 시험지·교재의 수식을 이미지가 아닌 한글(HWP) 수식편집기 객체로 변환하며, 프론티어 AI 이중 검증으로 정확도를 높입니다.",
  featureList: [
    "PDF·이미지 수식 OCR",
    "한글(HWP) 수식편집기 객체 변환",
    "프론티어 AI 이중 검증",
    "시험지 레이아웃·답안 자동 생성",
  ],
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "KRW",
    // 가격은 요금제(lib/plans.ts)의 Starter 에서 — 가격이 바뀌면 여기도 따라간다
    description: `가입 시 ${SIGNUP_FREE_CREDITS}문제 무료 제공. ${PLANS[0].credits}문제 ${PLANS[0].price.toLocaleString("ko-KR")}원부터 · 월 구독 없음.`,
  },
};

export default function StructuredData() {
  const graphs = [organization, website, softwareApplication];
  return (
    <>
      {graphs.map((data, i) => (
        <script
          key={i}
          type="application/ld+json"
          // JSON-LD는 신뢰된 내부 정적 데이터라 안전
          dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
        />
      ))}
    </>
  );
}

// FAQPage — 홈(page.tsx)에서만 렌더한다. 구글 가이드상 FAQ 구조화 데이터는
// 실제 FAQ가 "보이는" 페이지에만 넣어야 하므로 전역 StructuredData에 두지 않는다.
// 질문/답은 화면과 동일한 단일 출처(@/lib/faqs)에서 가져와 둘이 어긋나지 않는다.
// 어떤 질문을 싣는지는 홈이 정한다(웹 변환 스위치에 따라 웹 항목을 뺀다 — lib/home-faq.ts):
// 화면에 그린 목록을 그대로 받아야 하므로 faqs 는 필수 인자다.
type FaqItem = { q: string; a: string; linkHref?: string };

function buildFaqPage(faqs: readonly FaqItem[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: {
        "@type": "Answer",
        // 링크가 있는 답변은 화면과 내용이 일치하도록 전체 URL을 텍스트로 덧붙인다
        text: item.linkHref
          ? `${item.a}\n\n해결 가이드: ${SITE_URL}${item.linkHref}`
          : item.a,
      },
    })),
  };
}

// VideoObject — 홈 #guide 섹션의 자체 호스팅 사용법 영상(public/guide/usage-guide.mp4).
// 영상 교체 시 uploadDate·duration(ISO 8601)·thumbnailUrl을 함께 갱신할 것.
const usageVideo = {
  "@context": "https://schema.org",
  "@type": "VideoObject",
  name: "AI MathOCR 사용법 — 수학문제 PDF를 편집 가능한 HWP로 변환하기",
  description:
    "회원가입과 설치부터 PDF·사진 열기, AI 자동 인식으로 문제·그림 영역 지정, 정답·수식 답안과 해설 연결, 해설지가 없는 문제의 해설 생성, 변환, 완성된 한글(HWP) 파일 확인까지 AI MathOCR 전체 사용 과정을 보여주는 동영상 가이드입니다.",
  thumbnailUrl: `${SITE_URL}/guide/usage-guide-poster.jpg`,
  uploadDate: "2026-10-09",
  duration: "PT2M20S",
  contentUrl: `${SITE_URL}/guide/usage-guide.mp4`,
  inLanguage: "ko-KR",
};

/**
 * 웹 사용법 영상의 VideoObject(홈 #guide, 열림 홈) — 영상이 있을 때만 만든다(lib/web-guide.ts 의 WEB_GUIDE_VIDEO).
 * 칸: name·description·thumbnailUrl(poster)·uploadDate(시간대 포함)·duration·contentUrl. 값이 모자라면(길이·공개한 때·시간대) null — 잘못된 구조화 데이터를 내보내지 않는다.
 */
export function buildWebGuideVideo(video: WebGuideVideo | null): Record<string, unknown> | null {
  if (!video) return null;
  const duration = isoDuration(video.durationSeconds);
  if (!duration || !video.uploadDate || !hasTimezone(video.uploadDate)) return null;
  return {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: video.name,
    description: video.description,
    thumbnailUrl: `${SITE_URL}${video.poster}`,
    uploadDate: video.uploadDate,
    duration,
    contentUrl: `${SITE_URL}${video.src}`,
    inLanguage: "ko-KR",
  };
}

export function WebGuideVideoStructuredData({ video }: { video: WebGuideVideo | null }) {
  const data = buildWebGuideVideo(video);
  if (!data) return null;
  return (
    <script
      type="application/ld+json"
      // JSON-LD는 신뢰된 내부 정적 데이터라 안전
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  );
}

export function UsageVideoStructuredData() {
  return (
    <script
      type="application/ld+json"
      // JSON-LD는 신뢰된 내부 정적 데이터라 안전
      dangerouslySetInnerHTML={{ __html: JSON.stringify(usageVideo) }}
    />
  );
}

export function FaqStructuredData({ faqs }: { faqs: readonly FaqItem[] }) {
  return (
    <script
      type="application/ld+json"
      // JSON-LD는 신뢰된 내부 정적 데이터라 안전
      dangerouslySetInnerHTML={{ __html: JSON.stringify(buildFaqPage(faqs)) }}
    />
  );
}
