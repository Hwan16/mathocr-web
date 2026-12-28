// 웹 체험판(첫 판)의 숫자 — 설계서 §3·§5-8. 화면과 서버가 함께 볼 수 있게 순수 상수만 둔다.

/**
 * 무료 칸의 기본 칸 수 — 지금 가입 무료 크레딧(10)과 같다(B2, D-060·D-063).
 * 2026-12-12 사용자 결정: 가입 무료 크레딧을 웹에서 전부 쓸 수 있게(5 → 15). 2026-12-27(D-071): 가입 무료가 10으로 줄어 10.
 * 2026-12-28 사용자 결정: 웹 무료의 '누적 사용 한도'를 없앴다 — 웹도 크레딧에서만 뺀다(가입 크레딧을 웹에서든 프로그램에서든 다 쓴다).
 *   이 값은 이제 한도가 아니라 화면에 그리는 칸 수의 기준이다(free-display.ts). DB 함수에는 WEB_FREE_LIMIT_OFF 를 넘긴다.
 *   이름과 값은 남긴다(약관 예고문 주석이 가리킨다).
 */
export const WEB_FREE_PROBLEM_LIMIT = 10;
/**
 * DB 함수 start_web_conversion 의 p_free_limit 로 넘기는 값 — 웹 무료 누적 한도를 '사실상 끈' 큰 수다(SQL 변경 없이 상수만).
 * 함수는 null·음수를 invalid_limits 로 거절하므로 큰 정수를 넘긴다. web_free_used 는 함수가 계속 기록한다.
 * 크레딧이 모자라면 함수의 insufficient_credits 가 거절한다(크레딧이 유일한 한도).
 */
export const WEB_FREE_LIMIT_OFF = 1_000_000;
/** 한 번에 변환할 수 있는 최대 문제 수(모든 회원). 2026-12-12: 5 → 30. DB 함수의 p_max_problems 로 넘긴다. */
export const WEB_MAX_PROBLEMS = 30;

/** 이미지 base64 글자 수 상한 — 기존 OCR 통로와 같다(Vercel 요청 본문 4.5MB 안) */
export const WEB_MAX_IMAGE_BASE64_LENGTH = 2_800_000;

// ── 칸(문제)별 시도 ──
export const WEB_MAX_ATTEMPTS = 3;
/** 시작한 지 이 시간이 지난 변환에는 새 시도를 받지 않는다 */
export const WEB_MAX_AGE_MINUTES = 60;
/** 'running' 칸이 이 시간 안이면 살아 있는 시도로 본다(함수 상한 120초 + 여유) */
export const WEB_RUNNING_GRACE_SECONDS = 130;

// ── 문제 1개 처리 시간 ──
/** 서버 자체 마감(브라우저 110초·함수 상한 120초보다 짧게) */
export const WEB_PROBLEM_DEADLINE_MS = 105_000;
/** JSON 이 깨졌을 때 Claude 를 한 번 더 부를 수 있는 최소 남은 시간 */
export const WEB_JSON_RETRY_MIN_REMAINING_MS = 50_000;
/** 기존 앱 Claude 통로의 텍스트 상한 — 같은 한도를 지킨다 */
export const WEB_MAX_PROMPT_TEXT_LENGTH = 40_000;

// ── 문제 찾기 ──
export const WEB_DETECT_DEADLINE_MS = 55_000;
export const WEB_DETECT_TIMEOUT_MS = 45_000;
/** 결제 이력 없는 계정의 하루 쪽 수 */
export const WEB_FREE_DETECT_PAGES_PER_USER = 30;
export const WEB_FREE_DETECT_PAGES_PER_IP = 60;

// ── 접속 주소(IP)별 하루 상한(결제 이력 없는 계정) ──
export const WEB_IP_ACCOUNTS_PER_DAY = 3;
/** 계정 3개 × 무료 10문제(2026-12-12: 15 → 45, 2026-12-27: 10 → 30). 계정 수 상한은 그대로 3. */
export const WEB_IP_PROBLEMS_PER_DAY = 30;

// ── 계정별 하루 상한(결제 이력 없는 계정) ──
/**
 * 하루(KST)에 '시작한' 무료 문제 수의 계정별 상한 — 무료 10 × 3회(2026-12-12 15 × 3 = 45, D-065 검수 반영 → 2026-12-27 10 × 3 = 30).
 * 실패한 칸은 크레딧·웹 무료 사용 수를 돌려받는 설계라, 한 계정이 IP 만 바꿔 가며 실패를 되풀이하면
 * 웹 무료 하루 비용 상한을 혼자 채워 그날 다른 신규 가입자의 체험을 닫을 수 있다. 그 길을 막는다.
 * 환불로 줄지 않는다(시작한 수를 센다) — 시작이 확정되지 않은 거절·오류일 때만 되돌린다.
 */
export const WEB_USER_FREE_PROBLEMS_PER_DAY = 30;

// ── 분당 호출 상한(사용자별) ──
export const WEB_RATE_WINDOW_MS = 60_000;
export const WEB_RATE_DETECT = 30;
export const WEB_RATE_START = 10;
export const WEB_RATE_PROBLEM = 30;
export const WEB_RATE_FINISH = 30;
export const WEB_RATE_ME = 60;

// ── 방치 정산 cron ──
export const WEB_SETTLE_IDLE_MINUTES = 15;
export const WEB_SETTLE_MAX_AGE_MINUTES = 60;
export const WEB_SETTLE_CANCELLING_IDLE_MINUTES = 3;
export const WEB_SETTLE_MAX_PER_RUN = 100;
/** 앱 방치 환불 cron 이 웹 행을 잡는 마지막 안전망 */
export const WEB_STALE_AFTER_HOURS = 24;
