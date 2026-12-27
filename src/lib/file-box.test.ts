// 내 파일함(D-054) 규칙 테스트 — npm run test:filebox
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeExpiresAt,
  decideConversionLink,
  decodePreviewPng,
  isMissingTableError,
  isShareToken,
  newShareToken,
  removeInChunks,
  sanitizeFileName,
  sanitizePreview,
  wellFormedConversionId,
  withDownloadName,
  looksLikeHangulFile,
  fetchHeadBytes,
} from "./file-box.ts";
import { expiryInfo, formatDay } from "./file-box-types.ts";

const kst = (iso: string) => new Date(iso + "+09:00");

test("만료일 = 변환일(한국 날짜) + 30일째 23:59:59 KST", () => {
  // 10/06 변환 → 11/05 밤 (사용자와 정한 예시)
  assert.equal(computeExpiresAt(kst("2026-10-06T13:02:00")).toISOString(), "2026-11-05T14:59:59.999Z");
  // 한국 새벽 0시 30분(UTC로는 전날)도 한국 날짜 기준
  assert.equal(computeExpiresAt(kst("2026-10-06T00:30:00")).toISOString(), "2026-11-05T14:59:59.999Z");
  // 한국 밤 23시 59분 변환도 같은 날 기준
  assert.equal(computeExpiresAt(kst("2026-10-06T23:59:00")).toISOString(), "2026-11-05T14:59:59.999Z");
  // 해·달 넘김
  assert.equal(computeExpiresAt(kst("2026-12-15T10:00:00")).toISOString(), "2027-01-14T14:59:59.999Z");
});

test("보관 기한 단계 — 오늘·내일·7일 이하·보통·만료", () => {
  const now = kst("2026-11-05T10:00:00");
  const f = (createdKst: string) => ({
    expires_at: computeExpiresAt(kst(createdKst)).toISOString(),
    expired: false,
  });
  assert.equal(expiryInfo(f("2026-10-06T13:02:00"), now).state, "today");
  assert.equal(expiryInfo(f("2026-10-07T19:15:00"), now).state, "tomorrow");
  assert.equal(expiryInfo(f("2026-10-12T16:48:00"), now).state, "soon"); // 6일 남음
  assert.equal(expiryInfo(f("2026-10-12T16:48:00"), now).daysLeft, 6);
  assert.equal(expiryInfo(f("2026-10-13T09:00:00"), now).state, "soon"); // 7일 남음 — 주황 시작
  assert.equal(expiryInfo(f("2026-10-14T09:00:00"), now).state, "normal"); // 8일 남음
  assert.equal(expiryInfo(f("2026-10-03T22:10:00"), now).state, "expired");
  assert.equal(expiryInfo({ ...f("2026-11-03T14:22:00"), expired: true }, now).state, "expired");
  // 오늘 23:59 지나면 만료
  assert.equal(expiryInfo(f("2026-10-06T13:02:00"), kst("2026-11-06T00:00:01")).state, "expired");
});

test("날짜 표시는 브라우저 시간대와 상관없이 한국 날짜", () => {
  const now = kst("2026-11-05T10:00:00");
  assert.equal(formatDay(new Date("2026-11-05T14:59:59.999Z"), now), "11.05 (목)");
  assert.equal(formatDay(new Date("2027-01-14T14:59:59.999Z"), now), "2027.01.14 (목)");
});

test("파일 이름 — 경로·제어 문자 제거, 확장자 보장, 길이 제한", () => {
  assert.equal(sanitizeFileName("미적분 (3) 변형_변환.hwp"), "미적분 (3) 변형_변환.hwp");
  assert.equal(sanitizeFileName("..\\..\\a/b:c.hwp"), ".. .. a b c.hwp");
  assert.equal(sanitizeFileName("시험지"), "시험지.hwp");
  assert.equal(sanitizeFileName("  "), null);
  assert.equal(sanitizeFileName(123), null);
  const long = sanitizeFileName("가".repeat(300) + ".hwp")!;
  assert.ok(long.length <= 120 && long.endsWith(".hwp"));
});

test("A7 파일 이름 — 길이는 코드 포인트 경계에서 자른다(그림 문자 한가운데를 가르지 않는다)", () => {
  // 119칸을 채운 뒤 그림 문자(UTF-16 두 칸)가 한도에 걸친다 — 반쪽(고아 서로게이트)이 남으면 안 된다
  const name = sanitizeFileName("가".repeat(119) + "😀😀😀")!;
  assert.ok(name.length <= 120, `길이 ${name.length}`);
  assert.ok(name.endsWith(".hwp"));
  assert.equal(name.isWellFormed(), true, "깨진 글자 없음");
  assert.equal(name, "가".repeat(116) + ".hwp");
  // 그림 문자가 한도 안에 들어가면 그대로 둔다
  const fits = sanitizeFileName("😀".repeat(40))!;
  assert.equal(fits, "😀".repeat(40) + ".hwp");
  // .hwpx 확장자는 길어도 늘 남는다
  const long = sanitizeFileName("나".repeat(300) + ".hwpx")!;
  assert.equal(long.length, 120);
  assert.ok(long.endsWith(".hwpx"));
});

test("A7 파일 이름 — 점·공백뿐인 이름은 기본 이름('시험지')으로", () => {
  assert.equal(sanitizeFileName("..."), "시험지.hwp");
  assert.equal(sanitizeFileName(". . ."), "시험지.hwp");
  assert.equal(sanitizeFileName(".hwp"), "시험지.hwp");
  assert.equal(sanitizeFileName("..hwpx"), "시험지.hwpx");
  // 이름 끝의 점·공백은 Windows 가 지운다 — 미리 정리한다
  assert.equal(sanitizeFileName("중간고사."), "중간고사.hwp");
  assert.equal(sanitizeFileName("중간고사 .hwp"), "중간고사.hwp");
  // 앞의 점은 그대로(숨김 파일처럼 보이는 이름이어도 점 아닌 글자가 있으면 이름이다)
  assert.equal(sanitizeFileName(".시험지.hwp"), ".시험지.hwp");
});

test("A7 파일 이름 — Windows 예약 이름(CON·PRN·AUX·NUL·COM1~9·LPT1~9, 대소문자 무관)은 뒤에 _ 를 붙인다 — 웹 exam-name.ts 와 같은 규칙", () => {
  assert.equal(sanitizeFileName("CON"), "CON_.hwp");
  assert.equal(sanitizeFileName("con.hwp"), "con_.hwp");
  assert.equal(sanitizeFileName("Prn.hwpx"), "Prn_.hwpx");
  assert.equal(sanitizeFileName("aux"), "aux_.hwp");
  assert.equal(sanitizeFileName("NUL"), "NUL_.hwp");
  assert.equal(sanitizeFileName("COM1.hwp"), "COM1_.hwp");
  assert.equal(sanitizeFileName("lpt9"), "lpt9_.hwp");
  // 점 뒤에 무엇이 붙어도 예약(Windows 는 CON.txt 도 장치로 본다)
  assert.equal(sanitizeFileName("CON.backup.hwp"), "CON_.backup.hwp");
  // 비슷하지만 예약이 아닌 이름은 그대로
  assert.equal(sanitizeFileName("COM0.hwp"), "COM0.hwp");
  assert.equal(sanitizeFileName("CONSOLE.hwp"), "CONSOLE.hwp");
  assert.equal(sanitizeFileName("COM10.hwp"), "COM10.hwp");
  assert.equal(sanitizeFileName("LPT.hwp"), "LPT.hwp");
});

test("A7 파일 이름 — 평범한 한글 이름은 그대로(앱이 보내는 이름 포함)", () => {
  assert.equal(sanitizeFileName("2026학년도 1학기 중간고사 수학Ⅱ_변환.hwp"), "2026학년도 1학기 중간고사 수학Ⅱ_변환.hwp");
  assert.equal(sanitizeFileName("미적분 (3) 변형_변환.hwp"), "미적분 (3) 변형_변환.hwp");
  assert.equal(sanitizeFileName("수능특강 수학영역 1.2 (최종).hwpx"), "수능특강 수학영역 1.2 (최종).hwpx");
  assert.equal(sanitizeFileName("시험지.HWP"), "시험지.HWP");
});

const OWN = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

test("A3b 변환 번호 연결 — 웹이 남의(또는 없는) 변환 번호를 보내면 거절한다", () => {
  assert.deepEqual(decideConversionLink({ appVersion: "web", conversionId: OTHER, ownedId: null, lookupFailed: false }), { action: "reject" });
});

test("A3b 변환 번호 연결 — 내 변환이면 그 번호로 잇는다(웹·앱 모두)", () => {
  assert.deepEqual(decideConversionLink({ appVersion: "web", conversionId: OWN, ownedId: OWN, lookupFailed: false }), { action: "link", conversionId: OWN });
  assert.deepEqual(decideConversionLink({ appVersion: "1.8.0", conversionId: OWN, ownedId: OWN, lookupFailed: false }), { action: "link", conversionId: OWN });
});

test("A3b 변환 번호 연결 — 앱은 예전 그대로: 남의 번호여도 거절하지 않고 이음 없이 보관한다", () => {
  assert.deepEqual(decideConversionLink({ appVersion: "1.8.0", conversionId: OTHER, ownedId: null, lookupFailed: false }), { action: "link", conversionId: null });
  assert.deepEqual(decideConversionLink({ appVersion: null, conversionId: OTHER, ownedId: null, lookupFailed: false }), { action: "link", conversionId: null });
  assert.deepEqual(decideConversionLink({ appVersion: undefined, conversionId: OTHER, ownedId: null, lookupFailed: true }), { action: "link", conversionId: null });
});

test("A3b 변환 번호 연결 — 번호가 없거나 모양이 틀리면(웹·앱 모두) 예전 그대로 이음 없이 보관한다", () => {
  for (const conversionId of [undefined, null, "", "not-a-uuid", 123, "x".repeat(36)]) {
    assert.deepEqual(decideConversionLink({ appVersion: "web", conversionId, ownedId: null, lookupFailed: false }), { action: "link", conversionId: null }, String(conversionId));
    assert.deepEqual(decideConversionLink({ appVersion: "1.8.0", conversionId, ownedId: null, lookupFailed: false }), { action: "link", conversionId: null }, String(conversionId));
  }
});

test("C4 변환 번호 모양 — 표준 UUID(8-4-4-4-12 16진수)만 번호로 본다 · 36자 하이픈·엉뚱한 덩어리는 번호 없음", () => {
  // 앱·웹이 보내는 정상 UUID 는 그대로(대문자도)
  assert.equal(wellFormedConversionId(OWN), OWN);
  assert.equal(wellFormedConversionId("A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D"), "A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D");
  assert.equal(wellFormedConversionId("00000000-0000-0000-0000-000000000000"), "00000000-0000-0000-0000-000000000000");
  // 36자지만 UUID 가 아닌 값 — 예전 느슨한 검사는 통과시켜 DB 조회 오류(503)로 갔다
  for (const odd of ["-".repeat(36), "a".repeat(36), "0".repeat(36), "1111111-11111-4111-8111-111111111111", "11111111-1111-4111-8111-1111111111-1", "11111111111111111111111111111111----"]) {
    assert.equal(wellFormedConversionId(odd), null, odd);
  }
  // 길이가 틀리거나 16진수가 아닌 값
  for (const bad of ["11111111-1111-4111-8111-11111111111", "11111111-1111-4111-8111-1111111111111", "g1111111-1111-4111-8111-111111111111", " 11111111-1111-4111-8111-111111111111", "11111111-1111-4111-8111-111111111111\n", 123, null, undefined]) {
    assert.equal(wellFormedConversionId(bad), null, String(bad));
  }
});

test("C4 변환 번호 연결 — 이상한 36자 값은 웹이어도 '번호 없음' 취급(조회·503 없이 이음 없이 보관)", () => {
  for (const odd of ["-".repeat(36), "a".repeat(36)]) {
    assert.deepEqual(decideConversionLink({ appVersion: "web", conversionId: odd, ownedId: null, lookupFailed: false }), { action: "link", conversionId: null }, odd);
    // 조회가 실패했다고 해도(이 값은 조회하지 않는다) 다시 시도로 가지 않는다
    assert.deepEqual(decideConversionLink({ appVersion: "web", conversionId: odd, ownedId: null, lookupFailed: true }), { action: "link", conversionId: null }, odd);
  }
});

test("A3b 변환 번호 연결 — 웹인데 내 변환인지 확인하지 못했으면(DB 오류) 거절이 아니라 다시 시도", () => {
  assert.deepEqual(decideConversionLink({ appVersion: "web", conversionId: OWN, ownedId: null, lookupFailed: true }), { action: "retry" });
});

test("파일 이름 — 글자 방향을 뒤집는 제어문자(U+202A–202E, U+2066–2069, U+200E·200F·061C)를 뺀다", () => {
  // 시험 소스에도 눈에 안 보이는 글자를 그대로 두지 않는다(Trojan Source 경고) — 모두 이스케이프로 쓴다
  // '시험(U+202E)txt.pdf'처럼 확장자를 다른 것으로 보이게 꾸미는 이름
  assert.equal(sanitizeFileName("시험\u{202e}txt.pdf"), "시험txt.pdf.hwp");
  assert.equal(sanitizeFileName("\u{202a}abc\u{202b}\u{202c}\u{202d}\u{202e}.hwp"), "abc.hwp");
  assert.equal(sanitizeFileName("a\u{2066}b\u{2067}c\u{2068}d\u{2069}.hwpx"), "abcd.hwpx");
  assert.equal(sanitizeFileName("\u{202e}"), null);
  // 방향 표시(LRM·RLM·ALM)도 뺀다
  assert.equal(sanitizeFileName("시험\u{200e}지\u{200f}\u{061c}.hwp"), "시험지.hwp");
  assert.equal(sanitizeFileName("\u{200e}\u{200f}\u{061c}"), null);
  // 다른 글자는 그대로 — 한글·공백·괄호
  assert.equal(sanitizeFileName("미적분 (3).hwp"), "미적분 (3).hwp");
});

test("소스 파일에 눈에 안 보이는 방향 제어문자가 원문으로 들어 있지 않다", async () => {
  const { readFileSync } = await import("node:fs");
  const hidden = /[\u{202a}-\u{202e}\u{2066}-\u{2069}\u{200e}\u{200f}\u{061c}]/u;
  for (const path of ["./file-box.ts", "./file-box.test.ts", "./web-convert/browser/assemble.ts"]) {
    assert.equal(hidden.test(readFileSync(new URL(path, import.meta.url), "utf8")), false, `${path} 에 방향 제어문자가 있다`);
  }
});

test("받기 링크 토큰 — 32자 주소 안전 문자", () => {
  const t = newShareToken();
  assert.equal(t.length, 32);
  assert.ok(isShareToken(t));
  assert.ok(!isShareToken("../../etc"));
  assert.ok(!isShareToken(t + "x"));
});

test("미리보기 — 허용된 블록만 남기고 모르는 값은 버린다", () => {
  const p = sanitizePreview({
    number: 1,
    body: [
      { t: "text", v: "곡선 " },
      { t: "math", v: "y=x^2" },
      { t: "script", v: "<script>alert(1)</script>" },
      { t: "img", src: "http://evil" },
      { t: "box", kind: "weird", items: [{ t: "text", v: "(가)" }] },
    ],
    choices: [{ label: "①", items: [{ t: "math", v: "\\frac{2}{3}" }] }],
    answer: "③",
    extra: "버려짐",
  });
  assert.deepEqual(p, {
    v: 1,
    number: 1,
    body: [
      { t: "text", v: "곡선 " },
      { t: "math", v: "y=x^2" },
      { t: "img" },
      { t: "box", kind: "condition", items: [{ t: "text", v: "(가)" }] },
    ],
    choices: [{ label: "①", items: [{ t: "math", v: "\\frac{2}{3}" }] }],
    answer: "③",
  });
  assert.equal(sanitizePreview({ body: [] }), null);
  assert.equal(sanitizePreview("문자열"), null);
  assert.equal(sanitizePreview({ body: [{ t: "text", v: "x".repeat(70_000) }] }), null); // 64KB 초과
});

test("받을 이름 — &·#·한글이 서명 URL 에서 잘리지 않는다", () => {
  const u = new URL(withDownloadName("https://x.supabase.co/storage/v1/object/sign/file-box/a/b/file.hwp?token=abc", "문제 & 해설 #1.hwp"));
  assert.equal(u.searchParams.get("token"), "abc");
  assert.equal(u.searchParams.get("download"), "문제 & 해설 #1.hwp");
  assert.equal(u.hash, "");
});

test("표 없음 오류만 구분", () => {
  assert.ok(isMissingTableError({ code: "42P01", message: 'relation "public.stored_files" does not exist' }));
  assert.ok(isMissingTableError({ code: "PGRST205", message: "Could not find the table 'public.stored_files'" }));
  assert.ok(!isMissingTableError({ code: "57014", message: "canceling statement due to statement timeout" }));
  assert.ok(!isMissingTableError(null));
});

test("나눠 지우기 — 1,000개씩, 실패하면 멈춤", async () => {
  const calls: number[] = [];
  const ok = { remove: async (p: string[]) => (calls.push(p.length), { error: null }) };
  assert.equal(await removeInChunks(ok, Array.from({ length: 2500 }, (_, i) => `p${i}`)), null);
  assert.deepEqual(calls, [1000, 1000, 500]);
  const bad = { remove: async () => ({ error: { message: "down" } }) };
  assert.equal(await removeInChunks(bad, ["a"]), "down");
  assert.equal(await removeInChunks(bad, []), null);
});

test("미리보기 그림 — PNG 서명과 크기 확인", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.ok(decodePreviewPng(png.toString("base64")));
  assert.equal(decodePreviewPng(Buffer.from("GIF89a....").toString("base64")), null);
  assert.equal(decodePreviewPng(Buffer.alloc(500 * 1024, 1).toString("base64")), null);
  assert.equal(decodePreviewPng(42), null);
});

test("한/글 파일 머리 — HWP(OLE2)·HWPX(ZIP)만 통과", () => {
  const hwp = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const hwpx = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0]);
  assert.equal(looksLikeHangulFile(hwp), true);
  assert.equal(looksLikeHangulFile(hwpx), true);
  assert.equal(looksLikeHangulFile(Uint8Array.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0])), false); // exe
  assert.equal(looksLikeHangulFile(Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])), false); // pdf
  assert.equal(looksLikeHangulFile(Uint8Array.from([0xd0, 0xcf, 0x11])), false); // 잘린 머리
  assert.equal(looksLikeHangulFile(new Uint8Array(0)), false);
});

test("앞부분 읽기 — Range 무시하고 전체를 보내도 8바이트만, 실패면 null", async () => {
  const realFetch = globalThis.fetch;
  try {
    const big = new Uint8Array(1024).fill(7);
    big.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    globalThis.fetch = (async () => new Response(big, { status: 200 })) as typeof fetch;
    const head = await fetchHeadBytes("https://example.invalid/x");
    assert.equal(head?.length, 8);
    assert.equal(looksLikeHangulFile(head!), true);
    globalThis.fetch = (async () => new Response(Uint8Array.from([0x50, 0x4b]), { status: 206 })) as typeof fetch;
    assert.deepEqual(Array.from((await fetchHeadBytes("https://example.invalid/x"))!), [0x50, 0x4b]);
    globalThis.fetch = (async () => new Response("no", { status: 404 })) as typeof fetch;
    assert.equal(await fetchHeadBytes("https://example.invalid/x"), null);
    globalThis.fetch = (async () => { throw new Error("down"); }) as typeof fetch;
    assert.equal(await fetchHeadBytes("https://example.invalid/x"), null);
  } finally {
    globalThis.fetch = realFetch;
  }
});
