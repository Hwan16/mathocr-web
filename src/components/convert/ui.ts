// /convert 화면의 모양 값(글자 위계·면·간격·버튼 크기·막대·무료 칸) — **색·크기·간격을 바꿀 땐 이 파일에서만** 바꾼다.
// 각 화면 파일은 여기 이름만 가져다 쓰고, 같은 값을 다시 적지 않는다.
// 값의 출처: docs/WEB_CONVERT_DESIGN_2026-12-13.md §2(토큰)·§5-1(이 파일의 변경 표).
//
// 규칙(.claude/skills/design-check/rules.md): 강조색은 보라 하나(--accent)이고 한 화면에 4곳 이하, 나머지는 zinc.
//   테두리 중심·직각에 가까운 모서리, 그림자는 떠 있는 것(막대·팝업)에만 부드럽게, 이모지·그라데이션 없음.
// 글자 대비: 흰 바탕 본문은 zinc-600 이상(4.5:1), 연한 보라 바탕 위 글자는 보라 진한 톤(accent-hover)을 쓴다.
//
// 값은 Tailwind 클래스 문자열이다(Tailwind 가 이 파일도 훑는다). 주의: .btn-primary·.btn-outline 은 globals.css 의 비층(unlayered) 규칙이라
// 배경·글자색·테두리색을 utility 로 덮으려면 끝에 ! 를 붙인다(예: disabled:bg-zinc-200!).

/** 화면 폭 — 올리기·진행은 좁게, 확인·결과는 넓게, 안내 한 장은 더 좁게 */
export const page = {
  narrow: "mx-auto max-w-[760px] px-5 md:px-6",
  wide: "mx-auto max-w-[900px] px-4 md:px-6",
  notice: "mx-auto max-w-[560px] px-5 md:px-6",
} as const;

/** 글자 위계 — 화면 제목 · 보조 설명 · 작은 안내. 굵기는 400·500·600 중 쓰는 것만 */
export const text = {
  /** 올리기 화면의 큰 제목 */
  hero: "text-[24px] leading-8 font-semibold tracking-[-0.02em] text-zinc-900 md:text-[32px] md:leading-[42px]",
  /** 다른 화면 제목 */
  title: "text-[20px] leading-7 font-semibold tracking-[-0.02em] text-zinc-900 md:text-[24px] md:leading-8",
  /** 혜택·제안 한 줄(올리기 맨 위 카드 제목) */
  offer: "text-[19px] leading-7 font-semibold tracking-[-0.01em] text-zinc-900 md:text-[22px] md:leading-8",
  /** 화면 안 구역 제목(변환 결과 미리보기 같은) */
  section: "text-[17px] leading-6 font-semibold text-zinc-900",
  /** 제목 바로 아래 설명 */
  lead: "text-[15px] leading-relaxed text-zinc-600 md:text-base",
  /** 카드 안 제목 */
  cardTitle: "text-[15px] font-semibold text-zinc-900",
  /** 카드 안 본문 */
  body: "text-sm leading-relaxed text-zinc-600",
  /** 가장 작은 안내(쪽 이름·보조 숫자) — 대비 4.5:1 이상이 되는 zinc-500 까지만 */
  small: "text-[13px] leading-5 text-zinc-500",
  /** 숫자는 자리가 흔들리지 않게 */
  num: "tabular-nums",
  /** 글줄 링크 */
  link: "underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900",
} as const;

/** 면 — 테두리로 나눈다 */
export const surface = {
  card: "rounded-xl border border-zinc-200 bg-white",
  cardPad: "p-5 md:p-6",
  /** 강조 한 곳 — 무료·남은 양. 한 화면에 하나만 */
  accent: "rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)]",
  /** 연한 보라 바탕 위 큰 글자·숫자 */
  accentText: "text-[var(--accent-hover)]",
  /** 제목 있는 2칸 약속 상자(칸 안에 아이콘 상자 없음) — 휴대폰은 위아래, PC는 좌우 */
  panel: "grid divide-y divide-zinc-200 rounded-xl border border-zinc-200 md:grid-cols-2 md:divide-x md:divide-y-0",
  /** 알림 한 장(중단·정산·반환 같은 줄을 한 상자에 쌓는다) */
  note: "flex gap-3 rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-3.5 text-sm leading-[22px] text-zinc-700",
  /** 자리만 잡아 두는 회색 면(서버 확인 전) */
  skeleton: "rounded-xl border border-zinc-200 bg-zinc-100",
} as const;

/** 버튼 크기 — 색은 .btn-primary / .btn-outline / .kakao-btn 이 정한다 */
export const button = {
  /** 화면의 주 행동 */
  lg: "inline-flex h-12 items-center justify-center gap-2 rounded-lg px-7 text-[15px]",
  /** 휴대폰 올리기·홈 첫 화면처럼 한 화면의 큰 단추 */
  xl: "inline-flex h-14 items-center justify-center gap-2 rounded-lg px-6 text-base",
  /** 높이 48(주) / 40(보조) — display 를 정하지 않는다(hidden·pointer-fine:inline-block 과 함께 쓰는 곳이 있어서) */
  md: "rounded-lg px-5 py-3 text-[15px] leading-6",
  sm: "rounded-lg px-4 py-2.5 text-sm leading-5",
  /** 누를 수 없을 때 — 흐리게가 아니라 회색 면+진한 글자(이유는 옆 글로 말한다) */
  disabledPrimary: "disabled:cursor-not-allowed disabled:bg-zinc-200! disabled:text-zinc-600!",
  disabledOutline: "disabled:cursor-not-allowed disabled:border-zinc-200! disabled:text-zinc-400!",
  /** 글자 버튼(조용한 보조 행동) */
  quiet: "rounded-lg px-2 py-2 text-sm text-zinc-600 hover:text-zinc-900",
  /** 글줄 링크처럼 보이는 행동(이미 회원이에요·모두 빼고 다시 고르기·충전) */
  link: "text-sm text-zinc-700 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-900",
} as const;

/** 키보드 초점 — 전역 .btn-* 말고 링크·입력·글자 버튼에 */
export const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]";

/** 아래 고정 행동 막대 */
export const bar = {
  root: "fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200 bg-white shadow-[0_-10px_24px_-18px_rgba(24,24,27,0.35)]",
  inner:
    "mx-auto flex max-w-[900px] flex-col gap-3 px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] md:flex-row md:items-center md:justify-between md:gap-8 md:px-6 md:py-3.5",
  /** 막대 안 강한 줄(이번 변환·남은 양) / 약한 줄 */
  strong: "text-base leading-6 font-semibold text-zinc-900 tabular-nums",
  weak: "text-[13px] leading-5 text-zinc-600 tabular-nums",
} as const;

/** 무료 칸(문제 하나 = 칸 하나) — 모양만. 어떤 칸이 어떤 상태인지는 lib/web-convert/meter.ts 가 정한다 */
export const meter = {
  row: "flex gap-[3px]",
  cell: "h-2.5 flex-1 rounded-[2px]",
  /** 남은 무료 / 이번 변환이 쓰는 칸 */
  left: "bg-[var(--accent)]",
  this: "bg-[var(--accent)]",
  /** 이미 쓴 칸 */
  used: "bg-zinc-200",
  /** 변환한 뒤에도 남는 칸 */
  after: "bg-white ring-1 ring-inset ring-[var(--accent-border)]",
  /** 한도를 넘은 칸 */
  over: "bg-red-50 ring-[1.5px] ring-inset ring-red-700",
} as const;

/** 머리줄 단계 동그라미 — 지금 단계만 보라 */
export const header = {
  marker: "flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums",
  markerNow: "bg-[var(--accent)] text-white",
  markerDone: "bg-zinc-900 text-white",
  markerTodo: "border border-zinc-300 text-zinc-500",
} as const;

/** 진행 막대(문제 찾기·변환) */
export const progress = {
  track: "h-2 overflow-hidden rounded-full bg-zinc-200",
  fill: "h-full origin-left bg-[var(--accent)] transition-transform duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none",
} as const;
