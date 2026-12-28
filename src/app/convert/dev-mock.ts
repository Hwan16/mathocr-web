// 개발 전용 가짜 응답 — `next dev` + env NEXT_PUBLIC_WEB_CONVERT_MOCK=1 일 때만 ConvertApp 이 불러온다.
// (운영 빌드에서는 불러오는 코드 자체가 지워진다 — ConvertApp 의 NODE_ENV 조건.)
//
// 서버(W5)가 아직 없어서 `window.fetch` 를 가로채 설계서 부록 B 모양으로 답한다. 가입·로그인·재발송도
// 가로채므로 이 모드에서는 Supabase·외부 호출이 일어나지 않는다.
//
// 주소 뒤 시나리오: ?mock=free(기본, 무료 10)·free12(전환 전 가입자, 칸 15)·many(비결제 40 — 칸 없음)·paid(188)·paid7(결제 회원 7개 — 10칸)·
//   paid0(결제 회원 크레딧 0)·used3·appused(앱에서 먼저 씀)·exhausted(웹에서 다 씀, 크레딧 0)·nocredits(크레딧 0)·expired·
//   disabled·daily·empty·offline·fail(2쪽부터 인식 실패)·down(모든 쪽 인식 실패)·guide(홈 '웹 사용법' 그림 캡처용 — 직접 만든 시험지 한 장에 맞춘 박스·결과)
// 응답 모양은 서버 구현을 따른다: 무료 칸(web_free_limit·web_free_remaining)은 서버와 같은 함수(free-display.ts)로 남은 크레딧에서 만든다
// (결제 회원·크레딧 16개 이상은 null). 비로그인은 401 {logged_in:false}.
//   ?login=1 로그인 상태로 시작, ?login=0 로그아웃, ?slow=1 문제 찾기를 느리게(진행 화면 확인용)
// (guide 시나리오의 가입 무료 수만 lib/plans 상수를 따른다 — 다른 시나리오의 숫자는 시험에 쓰는 고정값)
// 가짜 로그인은 첫 시도에 '인증 전'(403), 두 번째부터 성공 — 인증 대기 화면을 볼 수 있게.

//   ?files=ok 가짜 파일함이 보관을 받아 준다, ?files=ask '보관할까요?'를 먼저 묻는다(답하면 ok), ?files=disabled 꺼짐, ?files=rejected 서버가 변환 번호를 남의 것이라며 거절(403), ?files=off(기본) 503.
//   올리기·마감 기록은 sessionStorage 'wc-mock-files-log' 에 쌓인다(시험·화면 확인용).
//   휴대폰 한 번에 보내기(12-28): ?replace=shared|fail 파일 갈아 끼우기의 답(=ok 로 되돌림), ?share=fail|auth|gone 받기 링크 '켜기'의 답(=ok 로 되돌림),
//   ?kakao=mock 진짜 카카오 SDK 대신 가짜(공유 창을 열지 않고 기록만 — 'KAKAO 주소'), ?kakao=real 로 되돌림.

// 변환(start·problem·finish)도 가짜로 답한다 — 시작하면 고른 문제 수만큼 크레딧이 빠져 /me 에 반영된다(탭을 닫을 때까지 이 탭이 기억).
//   ?used=0 으로 쓴 수를 지운다.
//   ?lag=3000 이면 /me 만 3초 늦게 답한다(결과 화면에서 [문제 다시 고르기]가 서버를 기다리지 않는지 확인용), ?lag=0 으로 끈다.
//   ?afterconv=401 이면 한 번이라도 변환을 시작한 뒤의 /me 가 로그아웃(401)으로, =500 이면 서버 오류로 답한다(돌아올 때의 막힘 확인용), =0 으로 끈다.

import { SIGNUP_FREE_CREDITS } from "@/lib/plans";
import { webFreeDisplay } from "@/lib/web-convert/free-display";

const KEY_SCENARIO = "wc-mock-scenario";
const KEY_LOGIN = "wc-mock-login";
const KEY_TRIES = "wc-mock-login-tries";
const KEY_SLOW = "wc-mock-slow";
const KEY_ACCOUNT = "wc-mock-account";
const KEY_USED = "wc-mock-used";
const KEY_LAG = "wc-mock-lag";
const KEY_AFTER_CONV = "wc-mock-after-conv";
const KEY_CONV_COUNT = "wc-mock-conv-count";

type Layout = { label: string; box_2d: number[]; figures: number[][] }[];

// 합성 시험지(2단) 위치 — [ymin, xmin, ymax, xmax] 0~1000
const q = (label: string, ymin: number, xmin: number, ymax: number, xmax: number, figures: number[][] = []) => ({
  label,
  box_2d: [ymin, xmin, ymax, xmax],
  figures,
});
const LAYOUTS: Layout[] = [
  [q("1", 150, 80, 300, 470), q("2", 520, 80, 670, 470), q("3", 150, 530, 300, 920), q("4", 520, 530, 670, 920)],
  [q("5", 150, 80, 300, 470), q("6", 460, 80, 800, 470, [[600, 130, 780, 400]]), q("7", 150, 530, 300, 920)],
  [q("8", 150, 80, 300, 470), q("9", 150, 530, 300, 920)],
];

// 홈 '웹 사용법' 4단계 그림용(?mock=guide, 2026-12-27) — 직접 만든 시험지 한 장(4문제, 4번에 직각삼각형 그림)에 맞춘 위치와 결과다.
// 캡처에 보이는 박스·수식이 원본과 어긋나면 안 되니, 시험지를 다시 만들면 여기 좌표와 문제도 함께 고친다.
const GUIDE_LAYOUT: Layout = [
  q("1", 212, 56, 338, 474),
  q("2", 438, 56, 545, 474),
  q("3", 212, 527, 358, 944),
  q("4", 458, 527, 904, 944, [[595, 616, 832, 880]]),
];

const text = (content: string) => ({ type: "text", content });
const eq = (latex: string) => ({ type: "equation", latex, inline: true });
const fiveChoices = (latex: string[]) => latex.map((value, i) => ({ label: "①②③④⑤"[i], elements: [eq(value)] }));

const GUIDE_PROBLEMS: unknown[] = [
  { number: 1, elements: [text("함수 "), eq("f(x)=x^{3}-6x^{2}+9x+2"), text("의 극댓값은?")], choices: fiveChoices(["4", "5", "6", "7", "8"]) },
  {
    number: 2,
    elements: [text("등차수열 "), eq("\\{a_{n}\\}"), text("에서 "), eq("a_{2}=5"), text(", "), eq("a_{5}=14"), text("일 때, "), eq("a_{10}"), text("의 값을 구하시오.")],
  },
  { number: 3, elements: [text("정적분 "), eq("\\int_{0}^{2}(3x^{2}+2x)\\,dx"), text("의 값은?")], choices: fiveChoices(["10", "11", "12", "13", "14"]) },
  {
    number: 4,
    elements: [
      text("그림과 같이 "), eq("\\angle C=90^{\\circ}"), text("인 직각삼각형 "), eq("ABC"), text("에서 "),
      eq("\\overline{AC}=3"), text(", "), eq("\\overline{BC}=4"), text("이다. "), eq("\\sin A"), text("의 값은?"),
    ],
    choices: fiveChoices(["\\frac{1}{5}", "\\frac{2}{5}", "\\frac{3}{5}", "\\frac{4}{5}", "1"]),
  },
];

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const store = () => window.sessionStorage;
const scenario = () => store().getItem(KEY_SCENARIO) ?? "free";
const loggedIn = () => store().getItem(KEY_LOGIN) === "1";

/**
 * 가짜 계정 번호 — 서버가 주는 user_id 처럼 UUID 모양이다(화면은 UUID 만 믿는다). 이름이 같으면 같은 번호.
 * 이름의 글자 코드를 16진수로 바꿔 32자리를 채운다(예: a → 61616161-6161-4161-8161-616161616161).
 */
function mockUuid(tag: string): string {
  const hex = Array.from(tag || "a")
    .map((c) => c.charCodeAt(0).toString(16).padStart(2, "0"))
    .join("");
  const body = hex.repeat(Math.ceil(32 / hex.length)).slice(0, 32);
  return `${body.slice(0, 8)}-${body.slice(8, 12)}-4${body.slice(13, 16)}-8${body.slice(17, 20)}-${body.slice(20, 32)}`;
}

function accountTag(): string {
  return store().getItem(KEY_ACCOUNT) ?? "a";
}

/** 이 탭에서 변환을 시작해 쓴 문제 수 */
const used = () => Number(store().getItem(KEY_USED) ?? "0") || 0;

function me() {
  const s = scenario();
  const base = scenarioMe(s);
  // 변환을 시작하면 크레딧이 쓴 수만큼 줄고, 웹에서 변환한 적이 생긴다. 무료 칸은 서버처럼 남은 크레딧에서 만든다
  const n = used();
  const credits = Math.max(0, base.credits - n);
  const cells = webFreeDisplay(base.paid, credits);
  return {
    ...base,
    credits,
    web_free_limit: cells.limit,
    web_free_remaining: cells.remaining,
    ...(n > 0 ? { web_converted: true } : {}),
  };
}

function scenarioMe(s: string) {
  const base = {
    logged_in: true,
    user_id: mockUuid(accountTag()),
    credits: 10,
    expires_at: "2027-01-31T00:00:00+09:00",
    expired: false,
    paid: false,
    // 무료 칸 두 값은 me() 가 남은 크레딧으로 다시 만든다(서버와 같은 함수) — 여기 값은 필드 자리 표시
    web_free_limit: 10,
    web_free_remaining: 10 as number | null,
    // 실제 서버(/api/web-convert/me)처럼 보관 설정을 알려 준다 — ?files=ask 는 '보관할까요?' 아직 안 고름, ?files=disabled 는 보관 꺼짐(12-26)
    file_box: { enabled: store().getItem(KEY_FILES) !== "disabled", needs_choice: store().getItem(KEY_FILES) === "ask" },
    enabled: s !== "disabled",
    max_problems: 30,
    // 서버가 센 '웹에서 변환을 성공한 적'. 새 계정 false — 첫 변환 뒤 PC 프로그램 안내 팝업을 계정당 한 번만 띄운다
    web_converted: false,
    // 서버가 센 'PC 프로그램으로 변환을 성공한 적'. 새 계정 false — true 면 그 팝업을 띄우지 않는다(2026-12-13)
    app_converted: false,
  };
  // 홈 '웹 사용법' 그림에 찍히는 가입 무료 수는 상수를 따른다 — 숫자가 바뀌면 다시 찍기만 하면 된다
  if (s === "guide") return { ...base, credits: SIGNUP_FREE_CREDITS };
  // 전환(D-071) 전 가입자 — 칸 15개 중 12개
  if (s === "free12") return { ...base, credits: 12 };
  // 지급받은 비결제 계정(크레딧 16개 이상) — 칸 없이 크레딧으로 말한다
  if (s === "many") return { ...base, credits: 40 };
  if (s === "paid") return { ...base, paid: true, credits: 188 };
  // 결제 회원이 크레딧 1~10 — 10칸이 다시 나온다
  if (s === "paid7") return { ...base, paid: true, credits: 7, web_converted: true };
  // 결제한 적 있는 회원이 크레딧을 다 쓴 상태 — 열자마자·새 시험지 변환하기에서 /charge?from=web 으로 간다(12-26 F6)
  if (s === "paid0") return { ...base, paid: true, credits: 0, web_converted: true };
  // 웹에서 3문제를 써 본 계정 — 이미 변환한 적이 있어 첫 변환 안내는 없다
  if (s === "used3") return { ...base, credits: 7, web_converted: true };
  // 가입 무료를 프로그램에서 먼저 7문제 쓴 계정 — 크레딧 3. 앱으로 변환해 봤으니 첫 웹 변환 안내 팝업은 없다
  if (s === "appused") return { ...base, credits: 3, app_converted: true };
  // 웹에서 크레딧을 다 쓴 비결제 계정
  if (s === "exhausted") return { ...base, credits: 0, web_converted: true };
  if (s === "nocredits") return { ...base, credits: 0 };
  if (s === "expired") return { ...base, expired: true };
  return base;
}

/** 가짜 파일함 — 서버(`/api/files*`)와 같은 모양으로만 답한다. 올린 파일은 잊는다(받기 주소는 가짜). */
const MOCK_UPLOAD = "/__mock-upload/";
const KEY_FILES = "wc-mock-files";
const KEY_FILES_LOG = "wc-mock-files-log";
const KEY_REPLACE = "wc-mock-replace";
const KEY_SHARE = "wc-mock-share";
const KEY_KAKAO = "wc-mock-kakao";

/**
 * 가짜 변환 결과 한 문제 — 정답 입력(§4) 화면 확인용으로 세 모양을 돌아가며 준다:
 * 0 = 보기 ①~⑤가 있는 객관식(기본 정답 종류 '객관식'), 1 = 수식이 든 주관식, 2 = 글만 있는 주관식
 */
function mockProblem(idx: number): unknown {
  const number = idx + 1;
  const shape = idx % 3;
  if (shape === 0) {
    const labels = ["①", "②", "③", "④", "⑤"];
    return {
      number,
      elements: [
        { type: "text", content: "다음 식의 값은?" },
        { type: "equation", latex: "\\frac{1}{2}+\\sqrt{3}", inline: true },
      ],
      choices: labels.map((label, i) => ({ label, elements: [{ type: "equation", latex: String(i + 1), inline: true }] })),
    };
  }
  if (shape === 1) {
    return {
      number,
      elements: [
        { type: "text", content: "방정식" },
        { type: "equation", latex: "x^{2}-5x+6=0", inline: true },
        { type: "text", content: "의 두 근의 합을 구하시오." },
      ],
    };
  }
  return { number, elements: [{ type: "text", content: `가짜 문제 ${number}` }] };
}

/** 가짜 파일함이 받은 일을 세션에 적어 둔다(화면 확인·시험용: 몇 번 올렸나). */
function logFiles(line: string): void {
  const prev = JSON.parse(store().getItem(KEY_FILES_LOG) ?? "[]") as string[];
  store().setItem(KEY_FILES_LOG, JSON.stringify([...prev, line].slice(-50)));
}

async function handleFiles(path: string, init: RequestInit | undefined): Promise<Response> {
  const mode = store().getItem(KEY_FILES) ?? "off";
  if (mode === "off") return json(503, { error: "mock", code: "unavailable" });
  const method = (init?.method ?? "GET").toUpperCase();
  await wait(200);
  if (path.startsWith(MOCK_UPLOAD)) {
    logFiles(`PUT ${path.slice(MOCK_UPLOAD.length)}`);
    return json(200, {});
  }
  if (path === "/api/files/settings" && method === "PATCH") {
    const body = JSON.parse(String(init?.body ?? "{}")) as { enabled?: boolean };
    store().setItem(KEY_FILES, body.enabled ? "ok" : "disabled");
    return json(200, { enabled: !!body.enabled });
  }
  if (path === "/api/files" && method === "POST") {
    // 서버가 '이 변환 번호는 이 계정의 것이 아니다'라며 거절하는 경우(A3b) — 끝난 실패 화면 확인용
    if (mode === "rejected") return json(403, { error: "mock", code: "conversion_not_owned" });
    if (mode === "disabled") return json(200, { enabled: false });
    if (mode === "ask") return json(200, { needs_choice: true });
    const id = `mock-file-${Date.now()}`;
    logFiles(`POST ${id}`);
    return json(200, { id, upload_url: `${window.location.origin}${MOCK_UPLOAD}${id}`, expires_at: new Date(Date.now() + 30 * 86400_000).toISOString() });
  }
  const sub = /^\/api\/files\/([^/]+)\/(complete|content|share|download)$/.exec(path);
  if (sub) {
    const [, id, kind] = sub;
    if (kind === "complete") {
      logFiles(`COMPLETE ${id}`);
      return json(200, { expires_at: new Date(Date.now() + 30 * 86400_000).toISOString() });
    }
    if (kind === "content") {
      const answer = store().getItem(KEY_REPLACE);
      logFiles(`REPLACE ${id} ${answer ?? "ok"}`);
      if (answer === "shared") return json(409, { error: "mock", code: "already_shared" });
      if (answer === "fail") return json(500, { error: "mock" });
      return json(200, { success: true });
    }
    if (kind === "share") {
      const prepare = (JSON.parse(String(init?.body ?? "{}")) as { prepare?: boolean }).prepare === true;
      const answer = prepare ? null : store().getItem(KEY_SHARE);
      logFiles(`SHARE ${prepare ? "prepare" : `enable ${answer ?? "ok"}`} ${id}`);
      if (answer === "fail") return json(500, { error: "mock" });
      if (answer === "auth") return json(401, { error: "mock" });
      if (answer === "gone") return json(404, { error: "mock" });
      return json(200, { url: `${window.location.origin}/r/mock-${id}`, expires_at: new Date(Date.now() + 7 * 86400_000).toISOString(), active: !prepare });
    }
    return json(200, { url: `${window.location.origin}${MOCK_UPLOAD}${id}` });
  }
  return json(404, { error: "mock" });
}

async function handle(path: string, init: RequestInit | undefined): Promise<Response | null> {
  if (path === "/api/web-convert/me") {
    const lag = Number(store().getItem(KEY_LAG) ?? "0") || 0;
    if (lag > 0) await wait(lag);
    if (scenario() === "offline") return json(500, { error: "mock" });
    // 변환을 시작한 뒤부터 로그아웃(401)·서버 오류(500)로 답하는 시험용 — 결과 화면에서 돌아올 때의 막힘 확인
    const after = store().getItem(KEY_AFTER_CONV);
    if (used() > 0 && after === "500") return json(500, { error: "mock" });
    if (used() > 0 && after === "401") {
      return json(401, { error: "로그인이 필요합니다.", code: "unauthorized", logged_in: false, enabled: scenario() !== "disabled" });
    }
    // 서버 401 과 같은 모양: { error, code, logged_in: false, enabled } — 방문자에게도 켜짐 스위치 상태를 싣는다
    return loggedIn()
      ? json(200, me())
      : json(401, { error: "로그인이 필요합니다.", code: "unauthorized", logged_in: false, enabled: scenario() !== "disabled" });
  }

  if (path === "/api/web-convert/detect") {
    if (!loggedIn()) return json(401, { code: "auth" });
    const body = JSON.parse(String(init?.body ?? "{}")) as { page_index?: number; image?: { data?: string } };
    if (!body.image?.data) return json(400, { code: "bad_body" });
    const slow = store().getItem(KEY_SLOW) === "1";
    await wait(slow ? 4000 : 500);
    const s = scenario();
    const page = body.page_index ?? 0;
    if (s === "daily") return json(429, { code: "daily_pages" });
    if (s === "down" || (s === "fail" && page > 0)) return json(500, { error: "mock" });
    const problems = s === "empty" ? [] : s === "guide" ? GUIDE_LAYOUT : LAYOUTS[page % LAYOUTS.length];
    return json(200, s === "paid" ? { problems } : { problems, pages_left_today: 29 });
  }

  // 변환: 시작하면 문제 수만큼 크레딧이 먼저 빠지고(서버와 같다), 문제마다 성공으로 답한 뒤 정산한다(환불 없음)
  if (path === "/api/web-convert/start") {
    if (!loggedIn()) return json(401, { code: "unauthorized", logged_in: false });
    const body = JSON.parse(String(init?.body ?? "{}")) as { problem_count?: number };
    const count = Math.max(1, Math.floor(body.problem_count ?? 1));
    const before = me();
    store().setItem(KEY_USED, String(used() + count));
    store().setItem(KEY_CONV_COUNT, String(count));
    await wait(300);
    const remaining = Math.max(0, before.credits - count);
    return json(200, {
      conversion_id: `mock-conv-${Date.now()}`,
      remaining_credits: remaining,
      paid: before.paid,
      web_free_remaining: webFreeDisplay(before.paid, remaining).remaining,
      max_attempts: 3,
    });
  }
  const conv = /^\/api\/web-convert\/([^/]+)\/(problem|finish)$/.exec(path);
  if (conv) {
    if (conv[2] === "problem") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { idx?: number };
      const idx = body.idx ?? 0;
      // guide 는 '변환 중' 화면을 찍어야 해서 앞 두 문제만 빨리 답하고 나머지는 오래 걸린다
      await wait(scenario() === "guide" ? (idx < 2 ? 300 : 3500) : 250);
      return json(200, { status: "ok", idx, problem: scenario() === "guide" ? (GUIDE_PROBLEMS[idx] ?? mockProblem(idx)) : mockProblem(idx) });
    }
    const count = Number(store().getItem(KEY_CONV_COUNT) ?? "0") || 0;
    const now = me();
    return json(200, { status: "completed", ok_count: count, refunded: 0, remaining_credits: now.credits, web_free_remaining: now.web_free_remaining });
  }
  // 파일함: 기본은 실패(503)로 답해 '보관 못 함' 경로만 탄다. ?files=ok·ask·off 로 화면 확인용 가짜 파일함을 켠다(12-26)
  if (path.startsWith("/api/files") || path.startsWith(MOCK_UPLOAD)) return handleFiles(path, init);

  if (path === "/api/auth/signup") {
    await wait(400);
    const body = JSON.parse(String(init?.body ?? "{}")) as { email?: string };
    if (body.email?.startsWith("used@")) return json(409, { error: "이미 가입된 이메일입니다.", code: "already_registered" });
    store().setItem(KEY_TRIES, "0");
    return json(200, { needs_confirmation: true });
  }

  if (path === "/api/auth/login") {
    await wait(400);
    const tries = Number(store().getItem(KEY_TRIES) ?? "0") + 1;
    store().setItem(KEY_TRIES, String(tries));
    if (tries < 2) return json(403, { error: "이메일 인증이 필요합니다." });
    store().setItem(KEY_LOGIN, "1");
    return json(200, { user: { id: "mock" } });
  }

  if (path === "/api/auth/resend-confirmation") {
    await wait(300);
    return json(200, { message: "인증 메일을 다시 보냈어요. 스팸함도 확인해주세요." });
  }

  return null;
}

/** account.ts 가 쓰는 가짜 계정 번호. ?account=b 면 다른 계정(보관분 삭제 확인용). */
export function mockAccountId(): string | null {
  if (!loggedIn()) return null;
  return mockUuid(accountTag());
}

export function installWebConvertMock(): void {
  const w = window as unknown as { __webConvertMock?: boolean };
  const params = new URLSearchParams(window.location.search);
  const m = params.get("mock");
  if (m) store().setItem(KEY_SCENARIO, m);
  if (params.get("login") === "1") store().setItem(KEY_LOGIN, "1");
  if (params.get("login") === "0") {
    store().removeItem(KEY_LOGIN);
    store().removeItem(KEY_TRIES);
  }
  const slow = params.get("slow");
  if (slow) store().setItem(KEY_SLOW, slow);
  const usedParam = params.get("used");
  if (usedParam !== null) store().setItem(KEY_USED, usedParam === "0" ? "0" : String(Number(usedParam) || 0));
  const lag = params.get("lag");
  if (lag !== null) store().setItem(KEY_LAG, lag);
  const afterConv = params.get("afterconv");
  if (afterConv !== null) store().setItem(KEY_AFTER_CONV, afterConv);
  const account = params.get("account");
  if (account) store().setItem(KEY_ACCOUNT, account);
  const files = params.get("files");
  if (files) store().setItem(KEY_FILES, files);
  for (const [name, key] of [
    ["replace", KEY_REPLACE],
    ["share", KEY_SHARE],
    ["kakao", KEY_KAKAO],
  ] as const) {
    const value = params.get(name);
    if (value === "ok" || value === "real") store().removeItem(key);
    else if (value) store().setItem(key, value);
  }
  // 가짜 카카오 SDK — 화면 캡처 때 진짜 카카오를 부르지 않게
  if (store().getItem(KEY_KAKAO) === "mock") {
    window.Kakao = {
      init: () => {},
      isInitialized: () => true,
      Share: { sendDefault: (settings) => logFiles(`KAKAO ${(settings.content as { link: { webUrl: string } }).link.webUrl}`) },
    };
  }
  if (w.__webConvertMock) return;
  w.__webConvertMock = true;

  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.href);
    if (url.origin === window.location.origin) {
      const mocked = await handle(url.pathname, init);
      if (mocked) {
        init?.signal?.throwIfAborted();
        return mocked;
      }
    }
    return real(input, init);
  };
  console.info(`[web-convert] 가짜 응답 모드 — 시나리오 ${scenario()}`);
}
