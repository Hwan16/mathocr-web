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
 * 지금 영상(2026-12-28, 1분 26초) — 사용자가 실사이트에서 실제 시험지를 변환하며 녹화한 화면으로 만들었다. 시험지의 학교 이름은 지웠다. 영상 교체 시 H.264+AAC 코덱·16:9 유지, durationSeconds 도 함께 고친다.
 * 원본: 부모 저장소 tools/reels_motion/projects/261228_usage_guide_web_real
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
 * 4단계 화면 그림 — 사용자가 실사이트에서 실제 시험지를 변환하며 녹화한 화면(PC·휴대폰, 2026-12-28)에서 잘라 낸 WebP 다(재구성 그림 금지). 파일은 public/guide/web/
 * 시험지의 학교 이름은 지웠다 — 다시 만들 때도 지운다. 휴대폰 1단계만 홈 첫 화면을 따로 캡처했다.
 * narrow 는 같은 단계의 휴대폰 화면이다. 대체 글(alt)은 두 그림 모두에 맞아야 하고, 무료 문제 수 같은 숫자는 넣지 않는다.
 */
export const WEB_GUIDE_IMAGES = [
  {
    src: "/guide/web/step-1.webp", width: 1600, height: 1000,
    narrow: { src: "/guide/web/step-1-m.webp", width: 780, height: 1000 },
    alt: "홈 첫 화면 — 시험지 PDF나 사진을 골라 올리는 버튼",
  },
  {
    src: "/guide/web/step-2.webp", width: 1600, height: 1000,
    narrow: { src: "/guide/web/step-2-m.webp", width: 780, height: 1000 },
    alt: "문제 확인 화면 — 손글씨가 있는 시험지 사진 위에 변환할 문제마다 파란 박스가 그려져 있다",
  },
  {
    src: "/guide/web/step-3.webp", width: 1600, height: 1000,
    narrow: { src: "/guide/web/step-3-m.webp", width: 780, height: 1000 },
    alt: "변환 중 화면 — 진행 막대와, 변환을 마친 1번 문제의 원본 사진",
  },
  {
    src: "/guide/web/step-4.webp", width: 1600, height: 1000,
    narrow: { src: "/guide/web/step-4-m.webp", width: 780, height: 1000 },
    alt: "변환 결과 — PC에서는 받은 파일을 한글에서 열어 수식 편집기로 고치는 화면, 휴대폰에서는 파일을 받거나 카카오톡으로 보내는 버튼",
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
