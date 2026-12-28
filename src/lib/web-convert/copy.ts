// 웹 변환(/convert) 화면 문구 — 한곳에 모음(설계서 §6-1).
//
// ✅ 2026-12-26 사용자 승인(웹 변환 공개 전 문구 확정). 문구를 바꿀 때는 메인 세션이 사용자 승인을 받아 **이 파일만** 고친다.
//   · 초안 출처: docs/WEB_CONVERT_COPY_2026-12-11.md A절(그 밖은 설계서 §5-7·§6-1).
//   · 해설 기능은 '해설 생성'이라고 부른다. 'AI 해설' 표현은 쓰지 않는다.
//   · 2026-12-28 정책: 웹 누적 한도를 없앴다 — 웹은 크레딧에서만 차감하고 무료 크레딧도 웹에서 전부 쓴다.
//     '가입하면 N문제 무료'의 N은 새 가입 크레딧(plans.ts SIGNUP_FREE_CREDITS)이다.
//   · 한도보다 문제가 많으면 처음 고르기가 앞에서부터 한도만큼만 골라 둔다(BAR.autoPicked). [앞에서부터 m문제만 남기기] 버튼은 없다.
//   · 'PC 프로그램이면 해설 영역 박스 지정·해설 생성까지' 안내: 문제 확인 화면의 카드(APP_PROMO),
//     첫 변환 뒤 팝업(APP_POPUP), 결과 화면 아래 글 링크(APP_PROMO.link).
//   · 12-15 초안, 2026-12-26 사용자 승인: 올린 뒤 바로 확인 화면 흐름(WEB_CONVERT_FLOW_SPEC_2026-12-15 §3) — AI_CARD·CHECK_EDIT 도구줄/설명·SIGNUP.submit·
//     PAGE_ORDER·FILE_ERROR(한도 문구)·APP_POPUP. 표시한 곳은 아래에 '12-15 초안'이라고 적었다.
//     (UPLOAD.info.privacy 는 12-26 사용자 승인으로 바뀌었다 — 그 자리 주석.)

import { SIGNUP_FREE_CREDITS, SIGNUP_FREE_VALIDITY_DAYS } from "../plans.ts";
import { INPUT_LIMITS } from "./browser/input-limits.ts";
import { MAX_AUTO_PAGES } from "./detect-merge.ts";
import { kstDateKo, kstMonthDay } from "./kst-date.ts";
import { WEB_MAX_PROBLEMS } from "./limits.ts";
import type { LimitReason } from "./selection.ts";

const MB = 1024 * 1024;
const PDF_MAX_MB = Math.round(INPUT_LIMITS.pdfMaxBytes / MB);
const PDF_MAX_PAGES = INPUT_LIMITS.pdfMaxPages;
const PHOTO_MAX = INPUT_LIMITS.photoMaxCount;

/** 문제 찾기·시작이 막히는 이유(서버 응답 code 를 화면 상태로 모은 것). */
export type BlockCode =
  | "web_free_exhausted"
  | "no_credits"
  | "expired"
  | "disabled"
  | "daily"
  /** 웹 무료 하루 비용 상한(web_free_cost_cap) */
  | "free_cost_cap"
  /** 변환을 시작할 때의 하루 한도(IP·서비스) */
  | "convert_daily"
  | "datacenter"
  | "server";

/** 올린 파일을 못 여는 이유. */
export type FileProblemCode =
  | "empty"
  | "pdf_too_large"
  | "pdf_too_many_pages"
  | "too_many_photos"
  | "mixed"
  | "unsupported"
  | "heic"
  | "decode"
  | "password"
  | "invalid_pdf"
  | "unknown";

export const META = {
  title: "웹에서 바로 변환",
  description: "설치 없이 시험지 PDF·사진에서 문제를 골라 한글 파일로 바꿔 보세요.",
};

export const HEADER = {
  home: "AI MathOCR 홈",
  credits: "크레딧",
  /** 크레딧 아래 날짜 앞에 화면 읽기 프로그램만 읽는 말 */
  expiry: "유효기간",
  files: "내 파일함",
  login: "로그인",
  close: "변환 화면 나가기",
  back: "뒤로",
  stepsLabel: "진행 단계",
  steps: ["올리기", "문제 확인", "변환", "받기"],
  mobileTitle: {
    upload: "시험지 올리기",
    check: "문제 확인",
    converting: "변환 중",
    done: "받기",
    /** 막힌 상태 한 장(무료를 다 씀 등)은 진행 단계 밖이라 단계 표시를 숨긴다 */
    notice: "안내",
  },
};

export const UPLOAD = {
  title: "변환할 시험지를 올려 주세요",
  desc: "PDF, 사진, 캡처 이미지 모두 돼요. 프로그램을 설치하지 않아도 돼요.",
  dropHere: "PDF나 사진을 여기에 끌어다 놓으세요",
  dropActive: "여기에 놓으면 올라가요",
  pick: "파일 고르기",
  camera: "시험지 사진 찍기",
  pickMobile: "사진·PDF 고르기",
  pasteBefore: "캡처한 이미지는",
  pasteAfter: "로 바로 붙여 넣어도 돼요",
  /**
   * 맨 아래 약속 상자 — 제목 있는 두 칸(서버 저장 안내 · 결과 안내). privacy 는 A-3 문장을 제목·본문으로 나눈 것.
   * 2026-12-15 법무 검수(S1)는 '원본'과 '변환한 한글 파일'을 나눠 쓰라고 했다 — 외부 AI로 처리하는 것과 내 파일함에 30일 보관되는 것(기본 켜짐)을
   * 밝히지 않고 '저장되지 않아요'만 쓰면 기만적 표시가 된다. 그래서 '서버에 저장되지 않아요'를 원본 말고 전체로 넓히지 말 것(지금도 '원본'만 말한다).
   * 올릴 수 있는 파일의 크기·장수 줄은 12-15에 없앴다(올리기 칸 안 한도 줄 삭제) — 넘을 때만 FILE_ERROR 로 알린다.
   *
   * 2026-12-26 사용자 승인으로 줄였다(F1): 사용자가 "'서버에 저장 안 해요'가 내 파일함 보관과 헷갈리고 길다"고 해서, 받는 곳(내 파일함 30일)을
   * 제목으로 앞세우고 본문은 원본·AI 처리 두 가지만 남겼다. 12-15 법무 검수가 넣었던 아래 두 가지는 이 카드에서 빠졌다 — 사라진 것이 아니라
   * 다른 자리에 남아 있다(그 자리를 지우면 이 카드를 줄인 근거가 없어지니 함께 볼 것):
   *   · 보관되는 한글 파일에 '그림·인식 실패 문제 사진이 들어간다'(L8 괄호) → 처리방침 제1조 '내 파일함 이용 시' 항목(privacy/page.tsx 150행:
   *     "원본에서 잘라 낸 그림 영역과, 인식에 실패해 이미지로 넣은 문제·해설 영역이 포함될 수 있음") — [자세히] 링크가 처리방침으로 간다.
   *   · '내 파일함에서 끌 수 있어요' → 처리방침 제1조(190행 "내 파일함 화면에서 끌 수 있습니다")·결과 화면의 보관 묻기 카드(FILE_BOX_ASK.body)·
   *     내 파일함의 [변환할 때 자동 보관] 스위치. (12-26 작업 지시는 이 둘을 '제7조'라 했으나 코드로 확인하니 제7조는 브라우저 보관이고 위 두 곳은 제1조다.)
   * 이 카드 제목의 '30일 동안 다시 받을 수 있어요'는 보관 기본값(켜짐)·기간(30일)과 같은 사실이다(내 파일함 화면의 안내와 같다).
   */
  info: {
    label: "이용 안내",
    privacy: {
      /** 12-26 승인(F1): 정확히 이 자리에서 줄이 바뀐다(두 줄 — 줄마다 한 덩어리로 묶어 좁은 폭에서도 3줄로 쪼개지지 않게) */
      titleLines: ["변환한 파일은 내 파일함에서", "30일 동안 다시 받을 수 있어요"] as const,
      title: "변환한 파일은 내 파일함에서 30일 동안 다시 받을 수 있어요",
      /** 12-26 승인(F1) — 원본은 서버에 남기지 않는다는 것과 AI 처리(문제 사진을 보냄)만 말한다 */
      body: "올린 시험지 원본은 서버에 남기지 않아요. 변환할 때만 문제 사진을 AI로 보내요.",
    },
    /** 12-13 초안 — 방향서 §5-12 */
    result: {
      title: "결과는 한글 파일로 받아요",
      body: "수식은 한글 수식으로, 그림은 그림으로 넣어요. 변환한 문제만 1크레딧이고 그림은 크레딧이 들지 않아요.",
    },
    more: "자세히",
  },
  /** 올리기 화면 맨 위 안내 카드 — 누구에게 어떤 카드가 뜨는지는 FreeOffer.tsx. 12-13 초안(방향서 §5-12) */
  offer: {
    /** 로그인 전·막 가입한 사람 */
    guestTitle: (free: number) => ({ lead: "가입하면 ", strong: `${free}문제 무료`, tail: "로 변환해요" }),
    guestBody: "먼저 올려 보세요. 올린 뒤에 가입해도 그 시험지 그대로 이어서 변환돼요.",
    guestLogin: "이미 회원이에요",
    /** 로그인한 비결제 회원 — 무료 total 문제 중 left 문제 */
    freeTitle: (total: number, left: number) => ({ lead: `무료 ${total}문제 중 `, strong: `${left}문제`, tail: " 남았어요" }),
    freeUntil: (date: string) => `${date}까지 쓸 수 있어요`,
    freeMeter: (total: number, left: number) => `무료 ${total}문제 중 ${left}문제 남음`,
    /** 결제 회원 — 한 줄 카드(보라 없음) */
    paidLabel: "남은 크레딧",
    paidMid: "문제 하나에 1크레딧 · 그림은 무료",
    /** 무료 회원 머리 오른쪽 글자 링크 / 결제 회원 오른쪽 글자 링크 */
    charge: "크레딧 충전",
    chargeShort: "충전",
  },
  loading: "시험지를 읽고 있어요",
  /** 12-15 초안(최소 필요) — 쪽이 많은 PDF를 읽는 동안 진행 표시 */
  loadingProgress: (done: number, total: number) => `시험지를 읽고 있어요 (${done}/${total}쪽)`,
  /** 이름 없는 파일을 올렸을 때의 파일 이름 */
  defaultPdfName: "시험지.pdf",
  photosName: (count: number) => `사진 ${count}장`,
};

/**
 * 시험지 이름 칸(§2, 12-26 사용자 확정) — 문제 확인 화면 맨 위. 올린 파일 이름(확장자 뺀 것)이 미리 채워지고, 고친 이름이 받는 .hwpx 이름·
 * 내 파일함 이름·카카오톡 공유 제목이 된다. 문서 안에는 넣지 않는다. 문구는 2026-12-26 사용자 승인.
 */
export const EXAM_NAME = {
  label: "시험지 이름",
  /** 칸 아래 작은 안내 — 이름이 어디에 쓰이는지 */
  /** 12-26 사용자 확정 문장, 글자 그대로(재시험 피드백) */
  hint: "변환하는 한글 파일의 이름이 돼요.",
  placeholder: "시험지 이름",
};

export const RESUME = {
  title: "올려 둔 시험지가 있어요",
  continue: "이어서 하기",
  discard: "지우기",
};

/**
 * 새 시험지를 열 때 지난 결과·도는 변환을 지키는 안내(설계서 §9, 2026-12-28 사용자 확인 완료 — 글자를 바꾸면 다시 확인받는다).
 * 홈 첫 화면에서 온 파일뿐 아니라 /convert 에서 직접 올린 파일도 같은 줄을 쓴다(§4-2b). expired 만 홈에서 온 파일에만 쓴다.
 */
export const HANDOFF = {
  /** 도는 변환이나 파일함 보관이 있어 온 파일을 쓰지 않았을 때 — 진행 화면 위 한 줄 */
  busy: "지금 하던 작업이 끝난 뒤에 새 시험지를 올려 주세요.",
  /** 다른 탭에서 변환이 도는 동안 [변환하기]·[다시 시도]를 눌렀을 때 — 이미 올린 사람이 다시 올려야 하는 줄 알지 않게 busy 와 따로 둔다 */
  convertingElsewhere: "다른 창에서 변환하고 있어요. 그 변환이 끝나면 다시 눌러 주세요.",
  /** 이 시험지를 연 뒤에 다른 창이 변환을 마쳤다 — [변환하기] 첫 누름에는 시작하지 않고 이 한 줄만(boot-plan.ts findResultElsewhere) */
  resultElsewhere: "다른 창에서 변환을 마친 결과가 있어요. 그 파일을 먼저 받아 주세요. 한 번 더 누르면 크레딧을 쓰고 새로 변환해요.",
  /**
   * 지난 결과가 남은 채 연 시험지(보관하지 않고 열었거나 [이어서 하기]) — [변환하기] 첫 누름에는 시작하지 않고 이 한 줄만(boot-plan.ts
   * findResultLeft). 대괄호 안은 문제 확인 화면의 버튼 이름(CHECK.newDoc) 그대로다 — ‹ 는 휴대폰에만 있어 말하지 않는다
   */
  resultLeft: "지난 변환 결과가 남아 있어요. 받으려면 [새 시험지]를 눌러 주세요. 변환하기를 한 번 더 누르면 그 결과는 지워져요.",
  /** 끝난 결과가 이 화면 메모리에만 있어 닫으면 되살릴 수 없을 때 — 결과 화면 위 한 줄(온 파일은 쓰지 않는다) */
  screenOnly: "이 변환 결과는 지금 화면에만 있어요. 파일을 받은 뒤에 새 시험지를 올려 주세요.",
  /** 지난 결과가 파일함에 온전히 없을 때 — 지우기 전에 한 번 더 묻는다 */
  confirm: "새 시험지를 열면 지난 변환 결과는 지워져요.",
  open: "새 시험지 열기",
  cancel: "취소",
  /** 맡긴 지 2분이 지나 파일을 잃었을 때 — 올리기 화면 한 줄 */
  expired: "파일을 이어받지 못했어요. 다시 골라 주세요.",
};

export const FILE_ERROR: Record<FileProblemCode, string> = {
  empty: "빈 파일이에요. 다른 파일을 골라 주세요.",
  /** 12-15 초안(§3 'PDF 안전선'·'사진 한도') — 100쪽·100MB 는 브라우저 안전선이라 넘을 때만 보인다 */
  pdf_too_large: `파일이 너무 커서 브라우저에서 열 수 없어요. ${PDF_MAX_PAGES}쪽·${PDF_MAX_MB}MB 이하로 나눠서 올려 주세요.`,
  pdf_too_many_pages: `파일이 너무 커서 브라우저에서 열 수 없어요. ${PDF_MAX_PAGES}쪽·${PDF_MAX_MB}MB 이하로 나눠서 올려 주세요.`,
  too_many_photos: `사진은 한 번에 ${PHOTO_MAX}장까지 올릴 수 있어요.`,
  mixed: "PDF 하나 또는 사진 여러 장 중 한 가지만 올려 주세요.",
  unsupported: "열 수 없는 형식이에요. PDF나 JPG·PNG 사진을 올려 주세요.",
  heic: "이 브라우저에서는 HEIC 사진을 못 열어요. JPG로 저장해 올리거나 휴대폰에서 올려 주세요.",
  decode: "사진을 읽지 못했어요. 다른 사진으로 다시 올려 주세요.",
  password: "암호가 걸린 PDF예요. 암호를 풀어 저장한 뒤 올려 주세요.",
  invalid_pdf: "PDF가 손상된 것 같아요. 다시 저장해 올려 주세요.",
  unknown: "파일을 여는 데 실패했어요. 다시 시도해 주세요.",
};

/** 쪽 표시 문구 — 확인 화면 머리줄·사진 더 넣기 버튼(옛 '올린 시험지' 미리보기 화면은 12-15에 없앴다) */
export const PREVIEW = {
  addPhoto: "사진 더하기",
  addShot: "한 장 더 찍기",
  page: (n: number) => `${n}쪽`,
  pageAlt: (n: number) => `${n}쪽 미리보기`,
};

export const SIGNUP = {
  /** 12-13 초안(방향서 §5-4·§5-12) — 제목에 '15문제 무료'를 담고 별도 배지는 없앴다. strong 만 보라 진한 톤 */
  title: { lead: "가입하면 ", strong: `${SIGNUP_FREE_CREDITS}문제 무료`, tail: "예요" },
  desc: "올린 시험지는 이 브라우저에 그대로 있어요.",
  /**
   * 12-26 사용자 확정(#4): 확인 줄 두 개(문제 찾기는 무료… / 가입 후 7일 안에…)를 없애고 작은 줄 하나로 합쳤다 — 웹 변환 화면에서 7일 유효기간이
   * 보이는 곳이 이 줄뿐이다. 숫자 7은 SIGNUP_FREE_VALIDITY_DAYS(plans.ts). '같은 이메일당 최초 가입 1회' 구절은 약관 공지 ④(2027-02-01 시행)와
   * 같은 뜻이라 글자를 그대로 둔다 — 약관 문장이 바뀌면 이 줄도 같이 고친다(copy.test.ts D1 이 이 구절을 대조한다). 320폭에서 줄바꿈을 확인한다.
   */
  once: `가입 무료 크레딧은 ${SIGNUP_FREE_VALIDITY_DAYS}일 동안 쓸 수 있고, 같은 이메일당 최초 가입 1회만 받을 수 있어요.`,
  email: "이메일",
  password: "비밀번호",
  passwordHint: "6자 이상",
  showPassword: "보기",
  hidePassword: "숨기기",
  required: "[필수]",
  optional: "[선택]",
  termsLink: "이용약관",
  privacyLink: "개인정보 수집·이용",
  agreeSuffix: "동의",
  /**
   * 선택 동의 — 기존 가입 화면(/auth/signup)과 같은 법정 표기. 같은 marketing_opt_in 을 기록하므로 '광고성 정보 수신 동의'라는 이름을 빼지 말 것
   * (정보통신망법 제50조, 2026-12-15 법무 검수 S3). 보내는 내용·끄는 곳은 아래 한 줄로 밝힌다.
   */
  marketing: "광고성 정보 수신 동의(이메일)",
  marketingNote: "만료 알림·가이드·할인 소식 · 마이페이지에서 언제든 해제",
  /** 12-15 초안 — AI 인식·변환 어디서 열었든 맞는 말 */
  submit: "가입하고 계속하기",
  submitting: "가입하는 중",
  haveAccount: "이미 회원인가요?",
  login: "로그인",
  close: "닫기",
  needAgree: "필수 항목 두 가지에 동의해 주세요.",
  passwordShort: "비밀번호는 6자 이상이어야 해요.",
  dottedGmail: "지메일은 점(.)을 무시해서 같은 메일함으로 도착해요. 점을 빼고 입력해 주세요.",
  dottedGmailFix: (suggestion: string) => `${suggestion}(으)로 고치기`,
  alreadyRegistered: "이미 가입한 이메일이에요. 로그인해 주세요.",
  failed: "가입하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
  network: "가입 요청에 실패했어요. 인터넷 연결을 확인해 주세요.",
};

/** 문제를 찾는 중에 로그인이 만료된 경우 */
export const AUTH_EXPIRED = {
  title: "로그인이 풀렸어요",
  body: "다시 로그인하면 올린 시험지로 이어서 할 수 있어요.",
  login: "로그인",
};

export const VERIFY = {
  title: "메일함에서 인증해 주세요",
  sentSuffix: "(으)로 인증 메일을 보냈어요.",
  how: "메일에서 [인증하기]를 누른 뒤 이 화면으로 돌아와 [이어서 하기]를 눌러 주세요. 휴대폰에서 인증해도 돼요.",
  continue: "인증했어요 — 이어서 하기",
  checking: "인증을 확인하고 있어요",
  notYet: "아직 인증 전이에요. 메일의 [인증하기]를 누른 뒤 다시 눌러 주세요.",
  badLogin: "로그인하지 못했어요. 로그인 화면에서 다시 해 주세요.",
  failed: "확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.",
  spam: "메일이 안 보이면 스팸함도 확인해 주세요.",
  editEmail: "이메일 다시 입력",
  loginPage: "로그인 화면으로",
  close: "닫기",
};

/** 쪽별 찾기 상태 표시 */
export const DETECT = {
  working: "찾는 중",
  failed: "실패",
};

export const CHECK = {
  /** 12-15: 올리자마자 이 화면 — 찾기 전에는 '찾았어요'라고 하지 않고 박스를 그리라고 안내한다(찾은 문제가 있으면 개수) */
  title: (problems: number, figures: number) =>
    problems > 0 ? `문제 ${problems}개${figures > 0 ? `, 그림 ${figures}개` : ""}` : "문제 박스를 그려 주세요",
  /** 한도를 넘게 골랐을 때만 — 하나씩 빼지 않고 필요한 것만 다시 고르게 */
  clearAll: "모두 빼고 다시 고르기",
  /** 박스가 하나도 없을 때(찾기 전·못 찾은 뒤 공통) */
  emptyPc: "빈 곳을 끌어 문제 박스를 직접 그어 주세요.",
  emptyMobile: "[추가]로 문제 박스를 넣거나, [AI로 문제 찾기]를 눌러 주세요.",
  pageCaption: (page: number, problems: number, figures: number) =>
    `${page}쪽 · 문제 ${problems}개${figures > 0 ? ` · 그림 ${figures}개` : ""}`,
  pageFailed: "이 쪽은 문제를 찾지 못했어요.",
  retry: "다시 찾기",
  /** 12-15 초안(§3) — 아직 안 찾은 쪽의 버튼 */
  findPage: "이 쪽 찾기",
  /** 12-15 초안(§3) — 쪽 위 '찾는 중…' 표시 */
  finding: "찾는 중…",
  drawHint: "빈 곳을 끌면 새 문제 박스가 생겨요",
  figureFree: "그림은 크레딧이 들지 않아요",
  newDoc: "새 시험지",
  boxIncluded: (n: number) => `${n}번 문제 — 변환에 넣음`,
  boxExcluded: "변환에서 뺀 문제",
  deleteProblem: "문제 박스 지우기",
  figureBox: "그림 박스",
  deleteFigure: "그림 박스 지우기",
  tagFigure: "그림",
  /** 12-15 초안(§3) — 막대 근처 상시 한 줄 */
  perRunNote: `한 번에 ${WEB_MAX_PROBLEMS}문제까지 변환할 수 있어요.`,
};

/**
 * AI 자동 인식 카드(12-15 초안, 2026-12-26 사용자 승인) — PC 는 쪽 옆 작은 창, 휴대폰은 쪽 목록 위 카드.
 * 앱 '✨ 자동 인식' 버튼과 같은 방식: 누를 때만 돈다. 문구 출처는 방향 명세 §3.
 */
export const AI_CARD = {
  title: "✨ AI 자동 인식",
  desc: "누르면 AI가 쪽마다 문제·그림 박스를 그려 줘요. 직접 그려도 돼요.",
  button: "AI로 문제 찾기",
  /** 12-15 초안 2 — 버튼을 누른 뒤 서버가 로그인·크레딧을 확인하는 동안(몇 초 걸릴 수 있다) 버튼에 */
  checking: "확인하는 중이에요",
  /** 앞 20쪽까지만 찾는다는 안내 — 쪽이 20개를 넘을 때만 보인다 */
  overPages: `AI 자동 인식은 앞 ${MAX_AUTO_PAGES}쪽까지 찾아요. 그 뒤 쪽은 쪽마다 [이 쪽 찾기]를 눌러 주세요.`,
  /** 찾는 중 — done/total 쪽 */
  running: (done: number, total: number) => `AI가 문제를 찾고 있어요 (${done}/${total}쪽)`,
  stop: "멈추기",
  stopping: "멈추는 중이에요",
  /** 다 찾음 — 찾은 문제 수 */
  found: (n: number) => `${n}문제를 찾았어요. 박스를 눌러 고치거나 빼 주세요.`,
  /** 12-15 초안(최소 필요) — 문제를 하나도 못 찾았을 때·멈췄을 때·일부 쪽 실패 */
  foundNone: "문제를 찾지 못했어요. 쪽마다 [다시 찾기]를 누르거나 박스를 직접 그어 주세요.",
  /** 12-15 초안 2 — 쪽은 다 찾았는데 문제가 0개일 때(실패한 쪽이 없어 [다시 찾기] 버튼이 없다) */
  foundNoneDone: "문제를 찾지 못했어요. 박스를 직접 그어 주세요.",
  stopped: "멈췄어요. 찾은 쪽은 그대로 있어요.",
  someFailed: (failed: number) => `${failed}쪽은 찾지 못했어요. 그 쪽의 [다시 찾기]를 누르거나 직접 그어 주세요.`,
  /** 찾는 도중 막힘/오류는 BLOCKED·AUTH_EXPIRED 를 쓴다. 이 줄은 '이미 다 찾은 쪽만 있다'(다시 눌러도 할 일이 없다) */
  nothingToFind: "찾을 쪽이 더 없어요. 안 찾은 쪽은 [이 쪽 찾기]로 찾아 주세요.",
  /** 가입·로그인 뒤 변환으로 돌아온 한 줄(§3) — 가입했다고 자동으로 변환하지 않는다. 가입 제출로 돌아온 경우(옛 기록 포함)만 쓴다 */
  afterSignupConvert: "가입이 끝났어요. 고른 문제를 확인하고 [변환하기]를 눌러 주세요.",
  /**
   * 2026-12-26 사용자 승인(출시 전 검수 B11) — 로그인으로 돌아온 경우(가입 창의 [로그인]·로그인이 풀려 다시 로그인)와 다른 탭에서 로그인한 것을
   * 알아챈 경우. 이미 가입한 사람에게 '가입이 끝났어요'라고 하던 것을 바로잡는다. 다른 탭 로그인은 가입인지 로그인인지 알 수 없지만
   * '지금 로그인된 상태'는 사실이라 같은 문구를 쓴다.
   */
  afterLoginConvert: "로그인됐어요. 고른 문제를 확인하고 [변환하기]를 눌러 주세요.",
};

/** 쪽 순서 바꾸기 버튼의 접근성 이름(12-15) — 화면에는 ↑ ↓ 아이콘만 보인다 */
export const PAGE_ORDER = {
  up: (page: number) => `${page}쪽을 위로 옮기기`,
  down: (page: number) => `${page}쪽을 아래로 옮기기`,
  group: "쪽 순서",
};

export const BAR = {
  convert: (n: number) => `${n}문제 변환하기`,
  /** 12-15 초안 2 — [변환하기]·[가입하고 변환하기]를 누른 뒤 서버가 로그인·크레딧을 확인하는 동안 버튼에(AI_CARD.checking 과 같은 말) */
  checking: "확인하는 중이에요",
  pickFirst: "문제를 골라 주세요",
  /**
   * 한도 때문에 앞에서부터 한도만큼만 골라 뒀을 때(처음 고르기 직후) 한 줄 — 이유별 문구.
   * 사용자가 박스를 하나라도 고치면 거둔다. 한도 이하면 안내 없음.
   */
  autoPicked: {
    credits: (m) => `크레딧이 ${m}개라 앞에서부터 ${m}문제만 골라 뒀어요`,
    per_run: (m) => `한 번에 ${m}문제까지라 앞에서부터 ${m}문제만 골라 뒀어요`,
    web_free: (m) => `무료가 ${m}문제 남아 앞에서부터 ${m}문제만 골라 뒀어요`,
  } satisfies Record<LimitReason, (m: number) => string>,
  /**
   * 초안(2026-12-12 — 2026-12-26 사용자 승인) — 복원했거나 사용자가 고친 문서에서 '새로 찾은 문제'가 한도 때문에 잘렸을 때 한 줄.
   * 기존 선택은 사용자가 고른 것일 수 있어 '앞에서부터 골라 뒀어요'(autoPicked)라고 하지 않는다. 새 문제를 하나도 못 넣은 경우(남은 한도 0)도
   * 맞는 말이 되게 '일부만'이 아니라 '한도 안에서만'으로 쓴다. 한도 이하면 안내 없음.
   */
  autoPickedNew: {
    credits: (m) => `크레딧이 ${m}개라 새로 찾은 문제는 한도 안에서만 골라 뒀어요`,
    per_run: (m) => `한 번에 ${m}문제까지라 새로 찾은 문제는 한도 안에서만 골라 뒀어요`,
    web_free: (m) => `무료가 ${m}문제 남아 새로 찾은 문제는 한도 안에서만 골라 뒀어요`,
  } satisfies Record<LimitReason, (m: number) => string>,
  /** 막대의 강한 줄 — 결제 회원: 이번 변환이 쓰는 크레딧(그림은 0). 무료는 단위를 '문제'로 맞춘다(costFree) */
  cost: (n: number) => `이번 변환 ${n}크레딧`,
  costFree: (n: number) => `이번 변환 ${n}문제`,
  /** 막대의 약한 줄 — 비결제: 무료 남은 수 / 결제 회원: 남은 크레딧 */
  leftFree: (freeLeft: number) => `무료 ${freeLeft}문제 남아 있어요`,
  leftPaid: (credits: number) => `남은 크레딧 ${credits}`,
  /** 아무것도 안 골랐을 때 비활성 버튼의 글자 — 이유(pickFirst)는 막대 왼쪽에 적는다 */
  convertEmpty: "변환하기",

  // ---- 12-13 초안(방향서 §5-7·§5-12) — CheckBar.tsx 가 쓴다.
  /** 막대 강한 줄 — 한도를 넘었거나 몇 개 골랐는지 */
  picked: (n: number) => `${n}문제를 골랐어요`,
  /** 무료 회원이 이번 변환에 쓰는 문제 수 뒤 꼬리표 */
  freeTag: "(무료)",
  /** 한도 초과 때 강한 줄 꼬리 — 무료는 남은 무료, 결제는 남은 크레딧·한 번 상한 */
  tailFree: (m: number) => `· 무료는 ${m}문제 남음`,
  tailCredits: (m: number) => `· 남은 크레딧 ${m}`,
  tailPerRun: (max: number) => `· 한 번에 ${max}문제까지`,
  /** 약한 줄 — 변환한 뒤 남는 양(strong 은 굵게) */
  afterFree: (m: number) => ({ lead: "변환하면 무료 ", strong: `${m}문제`, tail: " 남아요" }),
  afterPaid: (c: number) => ({ lead: "변환하면 크레딧 ", strong: `${c}`, tail: " 남아요" }),
  /** 결제 회원 약한 줄 꼬리 — 그림은 크레딧이 들지 않는다 */
  figureFreeTail: "· 그림은 크레딧이 들지 않아요",
  /** 12-15 초안(§3) — 로그아웃 막대: 약한 줄(무료 문제 수는 새 가입 크레딧) · 버튼 */
  guestFree: (free: number) => `가입하면 ${free}문제까지 무료로 변환돼요`,
  guestConvert: "가입하고 변환하기",
  /** 한도 초과 때 이유 줄 — 빨강 */
  overBy: (k: number) => ({ strong: `${k}문제를 빼면`, tail: " 변환할 수 있어요" }),
  /** 한도 초과 때 이유 줄 옆 글자 링크(12-13 초안, 방향서 §8 질문 2 추천안 — 사용자 결정 대기) → 기존 충전 페이지 */
  charge: "크레딧 충전",
  /** 무료 칸의 읽어 주는 글(스크린 리더) */
  meterLeft: (total: number, left: number) => `무료 ${total}문제 중 ${left}문제 남음`,
  meterPick: (picked: number, after: number) => `이번 변환 ${picked}문제, 변환하면 무료 ${after}문제 남음`,
  meterOver: (left: number, over: number) => `무료 ${left}문제 남았는데 ${over}문제 더 골랐음`,
  /** 크레딧이 1~10개인 결제 회원의 10칸 읽어 주는 글(2026-12-28) — 산 크레딧이라 '무료'라고 하지 않는다 */
  meterLeftPaid: (total: number, left: number) => `크레딧 ${total}칸 중 ${left} 남음`,
  meterPickPaid: (picked: number, after: number) => `이번 변환 ${picked}크레딧, 변환하면 크레딧 ${after} 남음`,
  meterOverPaid: (left: number, over: number) => `크레딧 ${left} 남았는데 ${over}문제 더 골랐음`,
  /** 다 쓴 화면의 빈 칸 읽어 주는 글 — 가입 때 받은 크레딧 수가 계정마다 달라 숫자를 말하지 않는다 */
  meterNone: "남은 무료 크레딧 없음",
};

/**
 * 자동으로 골랐다는 안내 한 줄 — newOnly 이면 새로 찾은 문제만 잘린 경우의 문구(BAR.autoPickedNew), 아니면 처음 고르기 문구(BAR.autoPicked).
 * notice 의 모양은 auto-pick.ts 의 AutoPickNotice 와 같다.
 */
export function autoPickLine(notice: { reason: LimitReason; max: number; newOnly?: boolean }): string {
  return (notice.newOnly ? BAR.autoPickedNew : BAR.autoPicked)[notice.reason](notice.max);
}

export const BLOCKED: Record<BlockCode, { title: string; body: string }> = {
  /** A-1 마지막 줄. 결제 안 한 회원이 크레딧을 다 쓴 때 — 가입 때 받은 수가 계정마다 달라 숫자를 말하지 않는다(2026-12-28) */
  /** 12-13 초안(방향서 §5-8·§5-12 USED) */
  web_free_exhausted: {
    title: "무료 크레딧을 모두 썼어요",
    body: "크레딧을 충전하면 웹에서 계속 변환할 수 있어요. 문제 하나에 1크레딧, 그림은 크레딧이 들지 않아요.",
  },
  no_credits: { title: "크레딧이 부족해요", body: "충전하면 올린 시험지로 바로 이어서 할 수 있어요." },
  expired: { title: "크레딧 유효기간이 끝났어요", body: "충전하면 다시 쓸 수 있어요." },
  disabled: { title: "웹 변환을 잠시 멈췄어요", body: "PC 프로그램은 그대로 쓸 수 있어요." },
  daily: { title: "오늘은 웹에서 더 찾을 수 없어요", body: "내일 다시 하거나 PC 프로그램에서 이어서 해 주세요." },
  /** 본문은 서버 web_free_cost_cap 안내와 같은 뜻 */
  free_cost_cap: { title: "웹 무료 변환이 잠시 닫혔어요", body: "오늘 웹 무료 변환 이용량이 많아 잠시 닫혔어요. 내일 다시 하거나 충전해 주세요." },
  convert_daily: { title: "오늘은 웹에서 더 변환할 수 없어요", body: "내일 다시 하거나 PC 프로그램에서 이어서 해 주세요." },
  datacenter: { title: "VPN을 끄고 다시 해 주세요", body: "VPN·프록시 연결에서는 웹 무료 변환을 쓸 수 없어요." },
  server: { title: "서버에 연결하지 못했어요", body: "잠시 뒤 다시 시도해 주세요. 올린 시험지는 그대로 있어요." },
};

/** 무료 크레딧을 다 쓴 화면(비결제 회원만 도달) */
export const FREE_USED = {
  /** 첫 줄 — 방금 변환을 마친 경우에만(W10) */
  keepResult: "방금 변환한 문제는 그대로 받을 수 있어요.",
  /** 12-13 초안 — 이 화면의 버튼·맨 아래 줄 */
  charge: "크레딧 충전하기",
  files: "내 파일함 보기",
  footnote: "지난 변환 결과는 내 파일함에서 다시 받을 수 있어요.",
};

export const BLOCKED_ACTIONS = {
  charge: "크레딧 충전",
  retry: "다시 시도",
  /** 자동 인식이 안 될 때(PC) — 문제 박스를 직접 긋는 화면으로(§5-7 #3) */
  draw: "직접 긋기",
  newDoc: "새 시험지",
};

/**
 * 웹 변환 입구·요금제 연결 문구(2026-12-26 F5 상단·F6). 홈페이지의 다른 화면(내 파일함·마이페이지·요금제·충전 완료)이 쓴다.
 *   · newConvert — 내 파일함·마이페이지 상단 메뉴 맨 오른쪽 앞의 보라 작은 버튼(＋ 아이콘) → /convert. 사용자 12-26 승인.
 *   · continueOnWeb — 충전 완료 화면의 [웹에서 이어서 변환하기] → /convert. 사용자 12-26 승인.
 *   · chargeNotice — 요금제 페이지 맨 위 한 줄. web_free(결제 안 한 회원이 무료 크레딧을 다 씀)는 2026-12-28 웹 누적 한도 폐지 문구(숫자 없음),
 *     web(결제 회원이 크레딧을 다 씀)은 **2026-12-26 사용자 승인**.
 * 빈 파일함 안내의 [새 시험지 변환하기]는 RESULT.newDoc 을 그대로 쓴다.
 */
export const WEB_LINKS = {
  newConvert: "새 시험지 변환",
  continueOnWeb: "웹에서 이어서 변환하기",
  chargeNotice: {
    web_free: "무료 크레딧을 모두 썼어요. 충전하면 웹에서 계속 변환할 수 있어요.",
    // 2026-12-26 사용자 승인
    web: "크레딧을 모두 썼어요. 충전하면 웹에서 계속 변환할 수 있어요.",
  },
} as const;

/** PC 프로그램 안내 카드(A-2) — 문제 확인 화면 아래(AppHint). 결과 화면에는 카드 대신 아래 link 한 줄만 둔다(2026-12-12). */
export const APP_PROMO = {
  title: "해설까지 넣으려면 PC 프로그램에서",
  body: "해설지가 있으면 해설 부분도 박스로 잡아 함께 변환하고, 해설지가 없으면 해설 생성으로 해설을 만들어 줘요. (Windows PC 프로그램)",
  cta: "PC 프로그램 받기",
  /** 결과 화면 맨 아래 글 링크 — 눌러서 APP_POPUP 을 연다 */
  link: "해설 생성은 PC 프로그램에서 →",
};

/**
 * 첫 웹 변환이 끝나 결과 화면이 처음 열릴 때 한 번 뜨는 안내 팝업(2026-12-12 — 시점은 12-26 사용자 승인으로 '받기 직후'에서 옮겼다, F3). 문구는 12-15 초안(이모지 포함, §3) — 2026-12-26 사용자 승인.
 * 앱 변환 이력이 있으면 생략(2026-12-13 사용자 결정) — 이미 PC 프로그램으로 변환해 본 계정(me.app_converted)에는 뜨지 않는다(app-promo.ts).
 * 결과 화면 맨 아래 링크(APP_PROMO.link)는 누구에게나 그대로 있다. 이 생략은 화면 문구를 바꾸지 않는다.
 * 기능 목록은 앱 코드로 확인한 PC 프로그램만의 것이다: 해설 영역 지정·해설 생성(해설 생성은 크레딧이 추가로 든다),
 * 한 번에 최대 50문제(MAX_PROBLEM_REGIONS), 박스 크기·위치 세밀 조정(웹은 넣기·빼기·새로 긋기·지우기만).
 * 정답 입력(정답표)은 12-26부터 웹 결과 화면에서도 같은 정답을 넣으므로(§4) 이 목록에서 뺐다.
 * 숫자(크레딧 비용)는 적지 않는다. 'AI 해설' 표현 금지 — '해설 생성'.
 */
export const APP_POPUP = {
  title: "🎉 첫 변환 완료! 웹에서도 계속 변환하시면 돼요",
  desc: "문제 변환은 웹에서도 PC 프로그램과 똑같이 돼요. PC 프로그램에서는 이런 것도 할 수 있어요 👇",
  /**
   * 체크 줄 2개(방향서 §5-10). 12-13: 4번째 '박스 크기·위치 세밀 조정'은 뺐다 — 웹에서도 박스를 옮기고 크기를 고칠 수 있게 되어
   * (방향서 §5-6) PC 프로그램만의 장점이 아니다. 12-15: 줄마다 이모지를 앞에 붙였다(§3).
   * 2026-12-26 사용자 승인(출시 전 검수 B3): '✅ 정답을 입력하면 정답표까지 넣어 줘요' 줄을 뺐다 — 웹 결과 화면도 같은 정답을
   * 한글 파일에 넣는다(§4). 'PC 프로그램에서는 이런 것도 할 수 있어요' 목록에 웹에서도 되는 것이 있으면 안 된다.
   */
  features: [
    "📝 해설지가 있으면 해설도 함께 변환하고, 없으면 해설을 만들어 줘요",
    "📚 한 번에 최대 50문제까지 변환해요",
  ],
  costNote: "해설 생성은 크레딧이 추가로 들어요",
  /** PC(마우스) — /start 설치 안내로 */
  cta: "PC 프로그램 받기",
  /** 12-15: '나중에' → '웹에서 계속하기'(§3). 오른쪽 위 닫기 버튼의 이름은 close 그대로 */
  later: "웹에서 계속하기",
  close: "닫기",
};

/** 휴대폰의 '카카오톡으로 나에게 보내기' — 버튼·카드 문구는 /start 의 승인된 것 그대로 */
export const SEND_TO_ME = {
  button: "카카오톡으로 나에게 보내기",
  hint: "PC에서 열면 프로그램을 받을 수 있어요",
  cardTitle: "AI MathOCR 설치 안내",
  cardDescription: "PC에서 열면 Windows 프로그램을 바로 받을 수 있어요",
  cardButton: "설치 안내 열기",
  copied: "카카오톡을 열 수 없어 주소를 복사했어요. PC에서 열어 주세요.",
  manual: "카카오톡을 열 수 없어요. PC에서 mathocr.ai.kr/start 를 열어 주세요.",
};

// ------------------------------------------------------------ 변환 중·결과·받기(W10)

const dateKo = kstDateKo;

export const CONVERT = {
  preparing: "문제 사진을 만들고 있어요",
  starting: "변환을 시작하고 있어요",
  title: "변환하고 있어요",
  progress: (done: number, total: number) => `${done} / ${total}문제`,
  /** A-3, 2026-12-26 사용자 승인 */
  charge: "크레딧은 변환된 문제만큼만 빠져요.",
  keepOpen: "변환 중에는 창을 닫지 말아 주세요.",
  cancel: "그만두기",
  stopping: "그만두는 중이에요",
  stoppingBreaker: "서비스 오류가 이어져 남은 문제는 보내지 않았어요",
  /** §5-7 #16 */
  settling: (n: number) => `진행 중인 문제 ${n}개가 끝나면 정산돼요(최대 2분)`,
  waiting: "대기",
  running: "변환 중",
  retrying: "다시 시도 중",
  ok: "완료",
  failed: "실패",
  skipped: "건너뜀",
};

export const RESULT = {
  /** 12-13 초안(방향서 §5-12) — 일부만 변환됐을 때 문장은 그대로 */
  title: (ok: number, total: number) => (ok === total ? `${total}문제를 한글 파일로 만들었어요` : `${total}문제 중 ${ok}문제를 변환했어요`),
  caption: "화면용 미리보기예요. 정확한 모양은 한글 파일에서 확인해 주세요.",
  /** 변환 결과 미리보기 표의 구역 제목(방향서 §5-9) — 오른쪽 작은 글은 caption */
  previewTitle: "변환 결과 미리보기",
  /** 파일 카드 정보 줄: 문제 9 · 그림 1 · 9크레딧 사용 — 그림이 없으면 그림을, 크레딧을 아직 모르면 크레딧을 뺀다 */
  cardInfo: (problems: number, figures: number, used: number | null) =>
    [`문제 ${problems}`, figures > 0 ? `그림 ${figures}` : null, used === null ? null : `${used}크레딧 사용`].filter(Boolean).join(" · "),
  /**
   * 파일 카드 안, 파일 정보 줄 아래 작은 회색 줄(PC·휴대폰 같은 문장) — 사용자 12-26 승인 문장, 글자 그대로(§8).
   * 이유: 웹 결과는 HWPX 인데 웹 화면 어디에도 이 안내가 없어, 옛 한글(2010 등) 사용자가 '안 열려요'에서 막힌다.
   */
  hwpxNote: "받은 파일은 HWPX라서 한/글 2014 VP 이상에서 열려요.",
  /** 파일 카드 보관 줄: 내 파일함에 1월 12일까지 보관돼요 */
  keptUntil: (expires: Date | null) => (expires ? `내 파일함에 ${dateKo(expires)}까지 보관돼요` : "내 파일함에 보관했어요"),
  /** 휴대폰 받기 버튼 */
  receiveMobile: "이 휴대폰에 받기",
  /** 표 한 줄 — 변환 성공 표시 */
  rowOk: "변환됨",
  problem: (n: number) => `${n}번`,
  /** 12-13 초안 — 미리보기 표 첫 칸 머리글(PC) */
  numberHead: "번호",
  original: "원본",
  converted: "변환 결과",
  originalAlt: (n: number) => `${n}번 문제 원본`,
  /** 실패한 문제 — 한글 파일에는 문제 사진이 들어간다 */
  rowFailed: {
    unreadable: "인식하지 못해 원본 그림으로 넣었어요",
    service: "서비스 오류로 원본 그림으로 넣었어요",
    rejected: "이 사진은 처리하지 못해 원본 그림으로 넣었어요",
    lost: "결과를 받지 못해 원본 그림으로 넣었어요",
    skipped: "변환하지 않아 원본 그림으로 넣었어요",
  },
  /** 실패한 문제 줄 끝 — 정산이 확인된 뒤에만 */
  refunded: "크레딧 반환됨",
  replaced: "한글 파일에 넣지 못해 원본 그림으로 넣었어요",
  refundTotal: (n: number) => `변환되지 않은 ${n}문제의 크레딧은 돌려드렸어요.`,
  /** 정산 확인 전 */
  unsettled: "아직 정산 중이에요. 변환되지 않은 문제의 크레딧은 자동으로 돌려드려요.",
  stopped: {
    cancel: "그만둬서 남은 문제는 보내지 않았어요.",
    breaker: "서비스 오류가 이어져 남은 문제는 보내지 않았어요.",
    daily: "오늘 웹 변환 한도에 닿아 남은 문제는 보내지 않았어요.",
    free_cap: "오늘 웹 무료 변환 이용량이 많아 남은 문제는 보내지 않았어요. 내일 다시 하거나 충전해 주세요.",
    disabled: "웹 변환을 잠시 멈춰 남은 문제는 보내지 않았어요.",
    auth: "로그인이 풀려 남은 문제는 보내지 않았어요. 받은 결과는 지금 받을 수 있어요.",
    ended: "변환이 이미 마감돼 남은 문제는 보내지 않았어요.",
    server: "서버 문제로 남은 문제는 보내지 않았어요.",
  },
  download: "한글 파일 받기",
  fileLabel: (name: string) => `받을 파일: ${name}`,
  kakao: "카카오톡으로 보내기",
  inApp: "앱 안 브라우저에서는 파일이 안 받아질 수 있어요. 안 되면 메뉴에서 '다른 브라우저로 열기'를 눌러 주세요.",
  saving: "내 파일함에 보관하는 중이에요",
  /** A-3, 2026-12-26 사용자 승인(보관 켜짐·꺼짐). used 를 아직 모르면 크레딧 부분을 뺀다 */
  saved: (expires: Date | null, used: number | null) =>
    [expires ? `내 파일함에 ${dateKo(expires)}까지 보관돼요` : "내 파일함에 보관했어요", used === null ? null : `${used}크레딧 사용`].filter(Boolean).join(" · "),
  disabled: (used: number | null) =>
    ["내 파일함에는 저장하지 않았어요(보관 설정 꺼짐)", used === null ? null : `${used}크레딧 사용`].filter(Boolean).join(" · "),
  used: (n: number) => `${n}크레딧 사용`,
  boxFailed: "내 파일함에 보관하지 못했어요. 파일은 지금 받아 주세요.",
  boxRetry: "다시 보관",
  files: "내 파일함 열기",
  /** 파일 카드 아래 조용한 줄(방향서 §5-9) */
  filesQuiet: "내 파일함",
  // 서버 정산은 이미 끝난 뒤라 '크레딧이 또 빠지나' 하는 걱정이 먼저 든다 — 다시 만들기는 크레딧이 들지 않는다(2026-12-15 법무 검수 S4)
  makeFailed: "한글 파일을 만들지 못했어요. 크레딧은 다시 빠지지 않아요.",
  remake: "다시 만들기",
  newDoc: "새 시험지 변환하기",
  /** 12-26 사용자 승인 문구, 글자 그대로(F6) — 크레딧이 0이면 [새 시험지 변환하기] 자리에 같은 모양으로 나오는 충전 링크 */
  chargeContinue: "충전하고 계속 변환하기",
  again: "문제 다시 고르기",
  backToResult: "받은 결과 보기",
  shareTitle: (fileName: string) => fileName.replace(/\.hwpx?$/i, ""),
  shareDescription: (problems: number, expires: Date | null) =>
    expires ? `문제 ${problems} · ${kstMonthDay(expires)}까지 받을 수 있어요` : `문제 ${problems}`,
  shareCopied: "카카오톡을 열 수 없어 받기 링크를 복사했어요",
  /** 카카오톡도 열 수 없고 복사도 안 됐을 때(iOS 사파리 등) — 받기는 그대로 된다 */
  shareCopyFailed: "카카오톡을 열 수 없고 링크도 복사하지 못했어요. [한글 파일 받기]로 받아 주세요.",
  shareFailed: "받기 링크를 만들지 못했어요. 잠시 뒤 다시 눌러 주세요.",
  downloadFailed: "파일을 받지 못했어요. 잠시 뒤 다시 눌러 주세요.",
  // ── 12-26 §4: 파일함에는 첫 [한글 파일 받기]·[카카오톡으로 보내기]를 누를 때 한 번 보관한다(정답을 넣을 시간을 준다) — 2026-12-26 사용자 승인 ──
  /** 아직 보관하기 전 보관 줄 — 보관 설정을 켠 회원에게만 보인다 */
  keepOnReceive: "한글 파일을 받으면 내 파일함에도 보관돼요",
  /** 보관한 뒤 정답을 고쳤을 때 — 내 파일함·카카오톡으로 가는 파일은 보관한 그때의 파일이다(서버·보관 방식은 그대로) */
  boxStale: "내 파일함과 카카오톡으로 보내는 파일에는 고친 정답이 아직 들어 있지 않아요. 고친 정답이 든 파일은 [한글 파일 받기]로 받아 주세요.",
  /** 카카오톡을 눌렀는데 파일함에 보관하지 못해 링크를 만들 수 없을 때 */
  shareNeedsBox: "카카오톡으로 보내려면 파일함에 보관돼야 하는데 보관하지 못했어요. [한글 파일 받기]로 받아 주세요.",
  /** 카카오톡을 눌렀더니 보관 여부를 먼저 물어야 할 때(서버가 아직 안 정했다고 알려 줌) */
  shareChooseFirst: "카카오톡으로 보내려면 먼저 아래에서 내 파일함에 보관할지 골라 주세요.",
  /** 앱 안 브라우저에서 보관한 뒤 정답을 고쳤을 때 — 새 파일을 받기가 막힐 수 있다 */
  inAppStale: "이 앱 안에서는 정답을 넣은 새 파일이 안 받아질 수 있어요. 안 되면 메뉴에서 '다른 브라우저로 열기'를 눌러 주세요.",
  // ── 12-26 출시 전 검수 수정(A5·A3b) — 2026-12-26 사용자 승인 ──
  /** 2026-12-26 사용자 승인 — 첫 [카카오톡으로 보내기]가 보관을 기다리느라 누름이 끝나, 브라우저가 공유 창을 막을 때 한 번 더 누르게 하는 안내 */
  shareTapNotice: "내 파일함에 보관했어요. [카카오톡 열기]를 눌러 보내 주세요.",
  /** 2026-12-26 사용자 승인 — 위 안내 아래의 두 번째 누름 버튼 */
  shareTapButton: "카카오톡 열기",
  /** 2026-12-26 사용자 승인 — 서버가 '이 계정의 변환이 아니다'라며 보관을 거절했을 때(끝난 실패라 다시 보관 버튼이 없다) */
  boxRejected: "이 결과는 내 파일함에 보관할 수 없어요. 파일은 지금 받아 주세요.",
  // ── 12-28 단위 B: 휴대폰에서 한 번에 카카오톡으로 보내기 — 초안, 배포 전 사용자 확인 ──
  /** 보낸 뒤 한 줄 + 버튼 두 개([다시 보내기]·[링크 복사]) */
  sentAsk: "카카오톡이 안 열렸거나 공유에 실패했나요?",
  /** 같은 물음을 아래 막대(좁은 자리)에서 한 줄로 */
  sentAskShort: "공유에 실패했나요?",
  sentAgain: "다시 보내기",
  sentCopy: "링크 복사",
  /** 받기 링크 켜기가 끝내 확인되지 않음(네트워크 등) */
  linkNotOpen: "보낸 링크가 아직 열리지 않아요. [다시 보내기]를 눌러 주세요.",
  linkAuth: "로그인이 풀렸어요. 다시 로그인한 뒤 보내 주세요.",
  linkCopied: "받기 링크를 복사했어요",
  linkCopyFailed: "링크를 복사하지 못했어요. 한 번 더 눌러 주세요.",
  /** 고친 정답을 파일함 파일에 못 넣었을 때 — 고치기 전 파일을 보내지 않는다. 휴대폰 받기 버튼 이름(receiveMobile)을 가리킨다 */
  shareStaleFailed: "고친 정답을 파일함에 넣지 못해 보내지 않았어요. 잠시 뒤 다시 누르거나 [이 휴대폰에 받기]로 받아 주세요.",
};

/**
 * 결과 화면의 정답 입력(§4, 12-26) — 2026-12-26 사용자 승인. info·bulkOpen·bulkTitle·bulkHint·bulkNote(전부 맞을 때)는 목업(PC_5·PC_5b)과 지시문의 문장 그대로.
 * 한글 파일에는 정답이 미주로 들어간다. 정답을 넣거나 고쳐도 크레딧은 들지 않는다(서버를 부르지 않는다).
 */
export const ANSWERS = {
  info: "정답을 넣으면 한글 파일의 미주에 들어가요. 넣거나 고쳐도 크레딧은 들지 않아요.",
  /** 정답이 하나라도 들어갔을 때 안내 카드 오른쪽에 */
  filled: (n: number, total: number) => `${n}/${total}문제`,
  rowLabel: "정답",
  rowAria: (n: number) => `${n}번 문제 정답`,
  kinds: { mc: "객관식", short: "주관식", formula: "수식" },
  /** 종류 바꾸기 버튼(오른쪽 '객관식 ⇆') — 읽어 주는 말 */
  kindSwitch: (current: string) => `정답 종류 바꾸기 (지금 ${current})`,
  /** 객관식 ①~⑤ 칸 */
  mcGroup: (n: number) => `${n}번 문제 객관식 정답`,
  mcOption: (n: number) => `${n}번 보기`,
  shortPlaceholder: "번호나 값",
  shortMax: "정답은 300자까지 쓸 수 있어요.",
  /** 입력 칸 안 작은 표시 — 누르면 수식 입력으로 바뀌고 다시 누르면 돌아온다 */
  formulaChip: "수식",
  formulaChipOn: "수식 입력 끄기",
  formulaChipOff: "수식으로 입력",
  formulaPlaceholder: "예: sqrt(2), (1+sqrt(2))/3, x^2",
  /** 수식 버튼 위쪽 한 줄 안내 */
  formulaHelp: "버튼 대신 sqrt(6), 3/4, x^2 처럼 쳐도 돼요",
  formulaPending: "수식을 완성하면 여기에 보여요",
  formulaMax: (n: number) => `수식은 ${n}자까지 쓸 수 있어요.`,
  /** 수식 입력 칸 옆 미리보기(읽어 주는 말) */
  formulaPreviewAria: "수식 미리보기",
  paletteAria: "수식 기호 버튼",
  // 한꺼번에 넣기
  bulkOpen: "정답 한꺼번에 넣기",
  bulkTitle: "1번부터 차례로 적어 주세요",
  bulkHint: "띄어 쓰거나 줄을 바꾸면 돼요. 정답표를 복사해 붙여 넣어도 돼요.",
  /** 12-26 재시험 피드백, 글자 그대로 — bulkHint 아래 한 줄. 수식을 sqrt(2) 처럼 외워 쓰게 하지 않고 [수식 넣기]로 만들어 넣게 한다 */
  bulkFormulaHint: "수식은 [수식 넣기]를 눌러 넣어요.",
  /**
   * [수식 넣기] 패널 — 12-26 재시험 피드백. 2026-12-26 사용자 승인: 버튼 3개(수식 넣기·넣기·닫기)는 사용자가 정한 글자 그대로,
   * 아래 둘(읽어 주는 말·가득 찼을 때)은 이 기능에 필요해 새로 만든 문장.
   */
  bulkFormulaOpen: "수식 넣기",
  bulkFormulaInsert: "넣기",
  bulkFormulaClose: "닫기",
  /** 패널 입력 칸을 읽어 주는 말 */
  bulkFormulaInputAria: "넣을 수식",
  /** 입력 칸이 5천 자에 가까워 수식을 더 넣을 수 없을 때 */
  bulkFormulaFull: "입력이 너무 길어서 수식을 넣을 수 없어요.",
  /**
   * 12-26 검수 수정 라운드 2, 2026-12-26 사용자 승인(새 문장) — 쉼표가 든 수식('(1, 2)'·'x=1, x=2')은 한꺼번에 넣기 입력 칸에서 쉼표로 갈라져
   * 정답 둘로 읽히므로 [넣기]를 막고 이 한 줄을 보여 준다. 세미콜론 같은 다른 구분 글자도 같은 문장(수식에 들어갈 일이 거의 없다).
   */
  bulkFormulaSeparator: "쉼표가 든 수식은 아래 문제별 정답 칸에 넣어 주세요.",
  bulkAria: "정답 한꺼번에 입력",
  bulkPlaceholder: "예: 5 1 4 3 4 2 3 2 3 1 1 3",
  bulkApply: (n: number) => `${n}문제에 넣기`,
  bulkNone: "넣을 정답이 없어요",
  bulkCancel: "취소",
  /** 읽은 결과가 문제 수와 같을 때 — 목업 그대로 */
  bulkAll: (n: number) => `${n}문제 모두 맞춰 들어가요.`,
  /** 값이 문제 수보다 적을 때 — 앞에서부터 넣고 나머지는 그대로 둔다. 남는 문제가 하나면 '5번부터 5번까지' 대신 '5번은' */
  bulkFewer: (n: number, count: number) =>
    `${n}개를 1번부터 넣어요. ${n + 1 === count ? `${count}번은` : `${n + 1}번부터 ${count}번까지는`} 그대로 둬요.`,
  /** 값이 문제 수보다 많을 때 — 앞의 문제 수만큼만 넣는다 */
  bulkMore: (count: number, skipped: number) => `정답이 문제 수보다 많아요. 앞의 ${count}개만 넣고 나머지 ${skipped}개는 넣지 않아요.`,
  /** 번호가 붙은 값 — 일부 문제에만 들어간다 */
  bulkSome: (n: number) => `${n}문제에 넣어요. 나머지는 그대로 둬요.`,
  /** 번호가 문제 수를 넘거나 읽지 못한 값 */
  bulkSkipped: (k: number) => `읽지 못했거나 문제 수를 넘는 ${k}개는 넣지 않아요.`,
  /** 이미 넣은 정답이 새 값으로 바뀔 때 */
  bulkOverwrite: (k: number) => `이미 넣은 정답 ${k}개는 새 값으로 바뀌어요.`,
  bulkLabeled: "번호가 붙은 정답표로 읽었어요.",
  bulkMc: "객관식은 ①~⑤로 바뀌어요.",
  bulkTooLong: "너무 길어서 앞부분만 읽었어요.",
  /** 받기 직후 알림 — 덜 쓴 수식은 파일에 넣지 못했다 */
  skippedFormula: (rows: number[]) => `수식이 완성되지 않은 ${rows.join("·")}번은 정답에 넣지 않았어요.`,
};

/** 하나도 못 바꾼 경우(§5-7 #5) */
export const NONE_OK = {
  title: "변환한 문제가 없어요",
  unreadable: "문제를 인식하지 못했어요. 글자가 또렷한 사진이나 원본 PDF로 다시 해 주세요.",
  service: "서비스 오류로 변환하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
  lost: "결과를 받지 못했어요. 인터넷 연결을 확인해 주세요.",
  cancel: "그만둬서 변환한 문제가 없어요.",
  retry: "다시 시도",
  /** 서버가 제공사 장애로 판정했을 때 — 앱의 승인된 안내(D-059) 그대로 */
  outage:
    "AI 인식 서비스 제공사에 장애가 생겨 지금 변환이 되지 않고 있습니다.\n이용에 불편을 드려 죄송합니다.\n\n차감된 크레딧은 자동으로 반환됩니다.\n서비스가 정상화되면 가입하신 이메일로 알려드리겠습니다.",
};

/** 변환을 시작하지 못한 경우 */
export const START_ERROR = {
  retryTitle: "변환을 시작하지 못했어요",
  retryBody: "잠시 뒤 다시 시도해 주세요. 변환되지 않은 문제의 크레딧은 빠지지 않아요.",
  retry: "다시 시도",
  prepareTitle: "문제 사진을 만들지 못했어요",
  prepareBody: "브라우저 메모리가 모자랄 수 있어요. 다른 창을 닫거나 문제를 적게 골라 다시 해 주세요.",
  insufficient: (required: number | null, credits: number | null) =>
    required !== null && credits !== null
      ? `이번 변환에는 ${required}크레딧이 필요한데 ${credits}크레딧 남았어요.`
      : BLOCKED.no_credits.body,
  back: "문제 확인으로",
};

/** 파일함에 보관할지 아직 안 정한 회원에게(§5-7 #13) — 앱의 승인된 문구 */
export const FILE_BOX_ASK = {
  title: "변환 결과를 내 파일함에도 보관할까요?",
  body: "앞으로 변환하는 한글 파일을 홈페이지 '내 파일함'에 30일 동안 보관해, 다시 받거나 카카오톡으로 보낼 수 있어요. 내 파일함에서 언제든 끌 수 있어요.",
  no: "보관 안 함",
  yes: "보관하기",
};

/** 창을 닫았다 다시 온 경우(§5-7 #14) */
export const PAST_RESULT = {
  title: "지난 변환 결과가 있어요",
  meta: (name: string, ok: number, total: number) => `${name} · ${total}문제 중 ${ok}문제 변환`,
  note: "크레딧 없이 다시 받을 수 있어요. 24시간 동안 이 브라우저에만 보관해요.",
  open: "한글 파일 만들기",
  discard: "지우기",
};

/**
 * 문제 확인 화면의 박스 고치기(옮기기·크기 조절·그림 그리기) 문구 — 초안(2026-12-13) — 2026-12-26 사용자 승인.
 * descPc·descMobile 은 CHECK.descPc·descMobile 을 대신해 화면 위 안내로 쓴다(기존 묶음은 고치지 않았다).
 * 12-26 사용자 확정: descPc 에서 '위 도구줄에서 빼거나 지울 수 있어요'를 뺐고(#1), 도구줄의 그리기 힌트(drawHintProblem·drawHintFigure)는 없앴다(#2),
 * legendFigure 는 '그림 (크레딧 없음)'(#3).
 */
export const CHECK_EDIT = {
  /** 12-15 초안(§3) — 마우스·펜: 빈 곳 끌기=새 박스, 누르기=선택(옮기기·크기), 빼기·지우기는 박스 위 도구줄 */
  descPc: "빈 곳을 끌어 박스를 그려요. 박스를 누르면 옮기거나 크기를 바꿀 수 있어요.",
  /** 12-15 초안(§3) — 손가락: 끌기는 스크롤이라 점·옮기기 손잡이로만 고치고, 빠진 문제는 [추가]로 넣는다 */
  descMobile: "박스를 누르면 옮기거나 크기를 바꿀 수 있어요. 빠진 문제는 [추가]로 넣어요.",

  /** 제목 아래 붙어 다니는 도구줄 — 왼쪽: 새 박스 종류. 마우스·펜은 끌어서 그리고, 손가락 기기는 [추가] 버튼으로 놓는다 */
  drawTarget: "새 박스",
  drawProblem: "문제",
  drawFigure: "그림",
  /** 손가락 기기의 [추가] 버튼 — 고른 종류의 새 박스를 화면에 보이는 자리에 놓고 곧바로 고른다 */
  add: "추가",
  addAriaProblem: "새 문제 박스 추가",
  addAriaFigure: "새 그림 박스 추가",
  /** 문제를 하나도 못 찾았을 때 손가락 기기의 기존 안내 뒤에 붙인다 */
  emptyAdd: "또는 [추가]로 문제 박스를 직접 넣을 수 있어요.",
  /** 그림 종류일 때만 — 어느 문제에 들어가는지 */
  addHintFigure: "고른 문제 박스 안에 넣어요",
  /** 도구줄 오른쪽 범례 */
  legend: "박스 표시 안내",
  legendIn: "넣을 문제",
  legendOut: "뺀 문제",
  legendFigure: "그림 (크레딧 없음)",
  /** 문제 박스 밖에서 그림을 그으려 했을 때 */
  figureOutside: "그림 박스는 문제 박스 안에서 그려 주세요.",

  /** 고른 박스 위의 작은 도구줄 */
  boxTools: "박스 도구",
  /** 12-15 초안(§3) — 문제 박스는 [변환에서 빼기]↔[다시 넣기], 지우기는 [박스 지우기](그림은 [그림 지우기]) */
  toolOut: "변환에서 빼기",
  toolIn: "다시 넣기",
  toolDelete: "박스 지우기",
  toolDeleteFigure: "그림 지우기",
  /** 휴대폰 도구줄 맨 앞 손잡이(누른 채 끌면 이동) — 접근성 이름 */
  grip: "옮기기",
  handle: "크기 조절",
  /** 뺀 문제의 번호표 */
  tagOut: "뺌",

  /**
   * 처음 고르기 안내 — 제목 아래 안내 줄(앞 문장은 굵게). 사용자가 박스를 고치면 거둔다.
   * newOnly: 복원했거나 고친 문서에서 새로 찾은 문제만 한도 때문에 잘린 경우(기존 BAR.autoPickedNew 와 같은 경우).
   */
  autoNoteLead: {
    web_free: (m) => `남은 무료 ${m}문제에 맞춰 앞에서부터 ${m}문제를 골랐어요.`,
    credits: (m) => `남은 크레딧 ${m}개에 맞춰 앞에서부터 ${m}문제를 골랐어요.`,
    per_run: (m) => `한 번에 ${m}문제까지라 앞에서부터 ${m}문제를 골랐어요.`,
  } satisfies Record<LimitReason, (m: number) => string>,
  autoNoteLeadNew: {
    web_free: (m) => `남은 무료 ${m}문제에 맞춰, 새로 찾은 문제는 그 안에서만 골랐어요.`,
    credits: (m) => `남은 크레딧 ${m}개에 맞춰, 새로 찾은 문제는 그 안에서만 골랐어요.`,
    per_run: (m) => `한 번에 ${m}문제까지라 새로 찾은 문제는 그 안에서만 골랐어요.`,
  } satisfies Record<LimitReason, (m: number) => string>,
  autoNoteRest: "바꾸려면 하나를 빼고 다른 문제를 넣어 주세요.",
};

/** 처음 고르기 안내를 앞 문장(굵게)과 뒷 문장으로 나눠 준다 — CHECK_EDIT.autoNote* */
export function autoNoteParts(notice: { reason: LimitReason; max: number; newOnly?: boolean }): { lead: string; rest: string } {
  const lead = (notice.newOnly ? CHECK_EDIT.autoNoteLeadNew : CHECK_EDIT.autoNoteLead)[notice.reason](notice.max);
  return { lead, rest: CHECK_EDIT.autoNoteRest };
}
