// 웹 체험판 진입 문구 — **12-14 초안, 2026-12-26 사용자 승인**(docs/WEB_CONVERT_COPY_2026-12-11.md C절).
// 문구를 바꿀 땐 이 파일만 고치면 /start 와 홈 FAQ 가 함께 바뀐다.
// (public/llms.txt 와 도움말 본문처럼 상수를 가져올 수 없는 글은 각 파일에 있다.)
// 웹 변환 화면(/convert)의 문구는 여기가 아니라 lib/web-convert/copy.ts 에 있다.

import { WEB_FREE_PROBLEM_LIMIT } from "./web-convert/limits.ts";

export const WEB_CONVERT_PATH = "/convert";

/** /start — 웹 변환이 켜져 있을 때만 쓰는 문장. 꺼져 있으면 예전 화면 그대로다. */
export const START_WEB_COPY = {
  /** 큰 제목. 초안(C절)에 없어 지금 제목 그대로 두었다 — 바꾸려면 여기서 */
  title: "가입 완료! 이제 프로그램만 설치하면 돼요",
  headNotice: "PC 프로그램은 Windows에서 실행돼요. 설치 없이 써 보려면 웹에서 바로 변환해 보세요.",
  pcButton: "웹에서 바로 변환해 보기",
  pcDescription: `설치 없이 ${WEB_FREE_PROBLEM_LIMIT}문제까지 한글 파일로 바로 변환해 볼 수 있어요`,
  mobileButton: "사진으로 바로 변환해 보기",
};

/**
 * 홈 첫 화면·상단 메뉴의 웹 변환 입구(12-14 초안, 2026-12-26 사용자 승인 문구 — 바뀌면 여기만 고친다).
 * 입구는 출시에 넣기로 확정(12-12)이라 '시안'이 아니다. 앱 설치가 막힌 휴대폰에서도 같은 입구다.
 */
export const HOME_WEB_COPY = {
  /** 상단 메뉴 글자 — 1차 "변환하기" 유지(시안은 "웹에서 변환". 승인 때 하나로) */
  nav: "변환하기",
  /** 히어로 주 버튼(12-13 디자인 방향서 §5-11 A) — PC / 휴대폰 */
  primary: "웹에서 바로 변환하기",
  primaryMobile: "사진으로 바로 변환하기",
  /** 주 버튼 바로 아래 가운데 한 줄 */
  primaryNote: `설치 없이 브라우저에서 · 가입하면 ${WEB_FREE_PROBLEM_LIMIT}문제 무료`,
  /** 둘째 버튼 — PC 는 프로그램 다운로드, 휴대폰은 PC로 보낼 설치 링크 받기 */
  download: "Windows 프로그램 다운로드",
  sendToPc: "PC 프로그램 설치 링크 받기",
  /** 버튼 아래 캡션 — 부제(해설) 바로 밑 주 버튼이 웹으로 가므로, 해설은 프로그램 기능임을 분명히 한다 */
  caption: "해설 생성은 Windows 프로그램(10/11)에서 · 문제 속 그림은 크레딧 차감 없이",
};

/** 프로그램 사용법 페이지 — 옛 홈 #guide 구역(Windows 프로그램 캡쳐 + 영상)이 옮겨 간 곳. 설치된 앱의 [?] 버튼(/help/usage)과 도움말 글의 '사용법 영상' 링크가 여기로 온다 */
export const PROGRAM_GUIDE_PATH = "/help/program-guide";

/**
 * 홈 첫 화면 올리기 칸의 문구(docs/HOME_UPLOAD_SPEC_2026-12-27.md §3-1·§9 — 2026-12-28 사용자 확인 완료).
 * 올리기 화면(/convert)의 같은 문장은 lib/web-convert/copy.ts 의 UPLOAD 에 있다 — 홈이 그 파일을 끌어오면 /convert 문구 전체가 홈 번들에 실리므로
 * 같은 글을 여기에 따로 두고, 둘이 어긋나지 않는다는 것은 home-upload-copy.test.ts 가 잠근다(글자 하나만 달라도 실패).
 */
export const HOME_UPLOAD_COPY = {
  /** 보라 한 줄 — 제목 바로 아래 */
  tagline: "설치 없이, 올리면 바로.",
  /** 본문(lg 이상) — 두 줄. 강조는 첫 줄의 '한글 수식편집기 객체' */
  bodyBefore: "수식이 이미지가 아닌 ",
  bodyStrong: "한글 수식편집기 객체",
  bodyAfter: "로 들어가요.",
  bodySecond: "휴대폰으로 찍은 시험지 사진도 그대로 올리면 돼요.",
  /** 올리기 칸(웹 창 안) */
  address: "mathocr.ai.kr",
  dropHere: "시험지 PDF나 사진을 여기에 끌어다 놓으세요",
  dropActive: "여기에 놓으면 올라가요",
  pasteBefore: "캡처한 이미지는",
  pasteAfter: "로 바로 붙여 넣어도 돼요",
  pick: "파일 고르기",
  /** 손가락 기기(휴대폰·태블릿) */
  camera: "시험지 사진 찍기",
  pickMobile: "사진·PDF 고르기",
  /** 칸 아래 한 줄 — 앞부분은 늘, 뒷부분(무료 안내)은 로그인하지 않은 사람에게만 */
  everywhere: "설치 없이 윈도우·맥·휴대폰 어디서나",
  free: `가입하면 ${WEB_FREE_PROBLEM_LIMIT}문제 무료`,
  /** 파일을 받아 /convert 로 넘어가는 동안 */
  loading: "시험지를 읽고 있어요",
  /** 조용한 프로그램 안내 */
  downloadNote: "해설 생성은 Windows 프로그램에서 돼요",
};

/** 홈 #guide(웹 사용법) 문구 — 열림 홈에서만 보인다. 2026-12-27 초안 */
export const WEB_GUIDE_COPY = {
  title: "올리고, 확인하고, 받으면 끝이에요",
  desc: "설치 없이 브라우저에서 이 순서대로 하면 돼요.",
  /** 4단계 — 1단계 글의 붙여넣기 단축키는 맥에서 ⌘ 로 바뀐다(keyBefore + 단축키 + keyAfter) */
  steps: [
    { title: "시험지 올리기", text: "PDF를 끌어다 놓거나, 휴대폰으로 찍은 사진을 올려요.", keyBefore: "캡처한 이미지는 ", keyAfter: "+V로 붙여 넣어도 돼요." },
    { title: "문제 확인하기", text: "[AI로 문제 찾기]를 누르면 문제와 그림에 박스가 그려져요. 변환할 문제만 골라 주세요." },
    { title: "변환하기", text: "고른 문제만 변환해요. 변환한 문제만 1크레딧이고, 그림은 크레딧이 들지 않아요." },
    { title: "한글 파일로 받기", text: "수식이 한글 수식으로 들어간 파일을 받아요. 더블클릭하면 바로 고칠 수 있어요." },
  ],
  /** 구역 맨 아래 조용한 링크 — 이미 보낸 메일의 /#guide 링크로 온 사람용 */
  programLink: "Windows 프로그램 사용법 영상 보기",
};

/** 다운로드 구역(열림)의 조용한 링크 */
export const DOWNLOAD_GUIDE_LINK = "프로그램 사용법 보기";

/** 홈 FAQ 새 항목(화면과 구조화 데이터에 함께 실린다 — lib/faqs.ts) */
export const WEB_CONVERT_FAQ = {
  q: "설치 없이 웹에서도 변환할 수 있나요?",
  a: `네. 홈페이지에서 시험지 PDF나 사진을 올리면 한글 파일로 변환해 드려요. 크레딧을 충전하기 전에는 웹에서 ${WEB_FREE_PROBLEM_LIMIT}문제까지 해 볼 수 있어요. 웹에서 쓰고 남은 무료 크레딧은 PC 프로그램에서도 쓸 수 있고, 충전하면 웹에서도 계속 쓸 수 있어요. 해설 영역 지정과 해설 생성은 PC 프로그램에서 돼요.`,
};

/** 맥에서도 되는지 묻는 항목 — 2026-12-27 초안(웹 변환이 열려 있을 때만. 꺼져 있으면 화면과 구조화 데이터 양쪽에서 빠진다 — lib/home-faq.ts) */
export const WEB_MAC_FAQ = {
  q: "맥(Mac)에서도 쓸 수 있나요?",
  a: "네. 웹 변환은 설치 없이 브라우저에서 돼서 윈도우, 맥, 휴대폰 어디서나 쓸 수 있어요. 받은 파일(HWPX)을 고치려면 맥용 한글처럼 HWPX를 지원하는 프로그램이 필요해요. 해설 생성은 윈도우용 PC 프로그램에서 돼요.",
};

/** 웹 변환이 꺼져 있으면 홈에서 빼는 질문들 — 항목을 더하면 여기에 질문 글자를 넣는다 */
export const WEB_ONLY_FAQ_QUESTIONS: readonly string[] = [WEB_CONVERT_FAQ.q, WEB_MAC_FAQ.q];
