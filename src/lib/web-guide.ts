// 홈 #guide(웹 사용법)의 영상·그림 설정 — 한 곳에서 바꾼다(2026-12-27, docs/HOME_UPLOAD_SPEC_2026-12-27.md §3-2).
// 홈 화면(WebGuide.tsx)과 검색엔진용 VideoObject(structured-data.tsx)가 같은 값을 쓴다.

/** 웹 사용법 영상 — null 이면 영상 틀도 구조화 데이터도 없다. 화면(WebGuide.tsx)과 VideoObject(structured-data.tsx)가 같은 값을 쓴다 */
export interface WebGuideVideo {
  /** 자체 호스팅 영상 주소(public/ 아래 — 사이트 안 경로) */
  src: string;
  /** 영상 첫 화면 그림(미리보기). 영상은 preload="none" 이라 이 그림이 먼저 보인다 */
  poster: string;
  /** 영상 길이(초) */
  durationSeconds: number;
  /** 홈에 공개한 때 — 시간대를 포함한 ISO 8601(예: 2027-01-05T09:00:00+09:00). 시간대가 없으면 구글이 경고한다. 아직 정해지지 않았으면 null: 영상은 보이고 구조화 데이터만 내지 않는다 */
  uploadDate: string | null;
  name: string;
  description: string;
}

/**
 * 지금 영상(2026-12-27, 1분 26초). 영상 교체 시 H.264+AAC 코덱·16:9 유지, durationSeconds 도 함께 고친다.
 * 원본: 부모 저장소 tools/reels_motion/projects/261227_usage_guide_web
 * ⚠️ 출시할 때 uploadDate 를 그 날짜로 채운다 — 그 전에는 검색엔진용 VideoObject 가 나가지 않는다.
 */
export const WEB_GUIDE_VIDEO: WebGuideVideo | null = {
  src: "/guide/web/usage-guide.mp4",
  poster: "/guide/web/usage-guide-poster.webp",
  durationSeconds: 86.4,
  uploadDate: "2026-12-28T09:00:00+09:00",
  name: "AI MathOCR 웹 사용법 — 시험지를 올려 한글 파일로 받기",
  description:
    "설치 없이 홈페이지에서 수학 시험지 PDF나 사진을 올리고, AI로 문제를 찾아 변환할 문제를 고르고, 정답을 넣어 한글(HWPX) 파일로 받기까지의 순서를 보여주는 동영상입니다.",
};

/** 휴대폰 그림을 쓰는 화면 폭 — 이 조건이 아닌 화면은 휴대폰 그림을, 맞는 화면은 PC 그림을 내려받지 않는다(<picture>) */
export const WEB_GUIDE_NARROW_MEDIA = "(max-width: 767px)";

/**
 * 4단계 화면 그림 — 실제 /convert 화면을 개발용 가짜 응답(dev-mock)으로 띄워 캡처한 WebP 다(재구성 그림 금지). 파일은 public/guide/web/
 * narrow 는 같은 단계를 휴대폰 화면에서 찍은 것이다. 대체 글(alt)은 두 그림 모두에 맞아야 하고, 무료 문제 수 같은 숫자는 넣지 않는다.
 */
export const WEB_GUIDE_IMAGES = [
  {
    src: "/guide/web/step-1.webp", width: 1280, height: 800,
    narrow: { src: "/guide/web/step-1-m.webp", width: 780, height: 1000 },
    alt: "웹 변환 올리기 화면 — 시험지 PDF나 사진을 고르는 버튼과 가입 무료 변환 안내",
  },
  {
    src: "/guide/web/step-2.webp", width: 1280, height: 800,
    narrow: { src: "/guide/web/step-2-m.webp", width: 780, height: 1000 },
    alt: "문제 확인 화면 — 시험지 위에 문제 4개는 파란 박스, 직각삼각형 그림은 초록 박스로 그려져 있고 아래에 [4문제 변환하기] 버튼이 있다",
  },
  {
    src: "/guide/web/step-3.webp", width: 1280, height: 800,
    narrow: { src: "/guide/web/step-3-m.webp", width: 780, height: 1000 },
    alt: "변환 중 화면 — 4문제 가운데 2문제를 마친 진행 막대와 끝난 문제의 원본 그림",
  },
  {
    src: "/guide/web/step-4.webp", width: 1280, height: 800,
    narrow: { src: "/guide/web/step-4-m.webp", width: 780, height: 1000 },
    alt: "결과 화면 — 4문제를 한글 파일로 만들었다는 안내와 파일을 받거나 카카오톡으로 보내는 버튼",
  },
] as const;

/** 초 → ISO 8601 길이(PT2M20S). 0 이하·숫자가 아닌 값은 null */
export function isoDuration(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `PT${h ? `${h}H` : ""}${m ? `${m}M` : ""}${s || (!h && !m) ? `${s}S` : ""}`;
}

/** 구글이 받아 주는 uploadDate 인가 — 날짜와 시각, 그리고 시간대(Z 또는 ±hh:mm)가 모두 있어야 한다 */
export function hasTimezone(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(date);
}
