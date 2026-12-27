// 약관 개정 개별 고지 '나눠 보내기'(Resend 하루 100통)의 구간 계산·입력 검증·응답 규칙을 묶는 시험.
// node --experimental-strip-types --test src/lib/terms-notice-batch.test.ts
//
// 발송 경로(api/admin/terms-notice)는 부르지 않는다 — DB·Resend 호출 없음. 순수 함수는 직접 부르고, 라우트는 소스 글자로 규칙을 확인한다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  TERMS_NOTICE_DEFAULT_LIMIT,
  TERMS_NOTICE_MAX_PER_CALL,
  TERMS_NOTICE_MAX_TOTAL,
  TERMS_NOTICE_TIME_BUDGET_MS,
  isBearerAuthorized,
  maskEmail,
  parseBatchParams,
  pickNoticeEmail,
  readAllPages,
  redactEmails,
  selectSegment,
  stopReasonAfter,
  summarizeSend,
  type BatchCandidate,
  type BatchSelection,
  type SendAttempt,
} from "./terms-notice-batch.ts";

const route = readFileSync(new URL("../app/api/admin/terms-notice/route.ts", import.meta.url), "utf8");
const batchSource = readFileSync(new URL("./terms-notice-batch.ts", import.meta.url), "utf8");

const NOW = Date.parse("2026-12-20T03:00:00.000Z");
const BEFORE_ISO = "2026-12-20T00:00:00.000Z";
const BEFORE = Date.parse(BEFORE_ISO);

/** n 번째 user_id — 숫자 순서가 곧 오름차순 순서(16 간격이라 그 사이에 끼는 id 를 mid 로 만들 수 있다) */
const uid = (n: number) => `00000000-0000-4000-8000-${(n * 16).toString(16).padStart(12, "0")}`;
/** n 번째 사람과 n+1 번째 사람 '사이'에 끼는 id */
const mid = (n: number) => `00000000-0000-4000-8000-${(n * 16 + 8).toString(16).padStart(12, "0")}`;
const person = (n: number, confirmedAtMs = BEFORE - 86_400_000): BatchCandidate & { n: number } => ({
  user_id: uid(n),
  confirmedAtMs,
  n,
});
const people = (count: number, from = 1) => Array.from({ length: count }, (_, i) => person(from + i));

/** 쿼리 객체 → searchParams.get 모양 */
const q = (o: Record<string, string>) => (key: string) => (key in o ? o[key] : null);

// ─────────────────────────────── parseBatchParams ───────────────────────────────

test("limit: 없으면 80(Resend 하루 100통 중 20통은 서비스 메일 몫), 1~100 정수만 통과, 그 밖(0·음수·101·소수·숫자 아님·빈 값·지수 표기)은 고쳐 보내지 않고 거절", () => {
  assert.equal(TERMS_NOTICE_DEFAULT_LIMIT, 80);
  assert.equal(TERMS_NOTICE_MAX_PER_CALL, 100, "최대는 그대로 100");

  const ok = (limit?: string) => parseBatchParams(q(limit === undefined ? {} : { limit }), NOW, false);
  const good = ok();
  assert.ok(good.ok && good.limit === 80, "limit 없으면 기본 80");
  for (const [raw, want] of [["1", 1], ["50", 50], ["99", 99], ["100", 100], ["007", 7]] as const) {
    const r = ok(raw);
    assert.ok(r.ok && r.limit === want, `limit=${raw} → ${want}`);
  }
  for (const raw of ["0", "-1", "-100", "101", "1000", "1.5", "abc", "", " 5", "5 ", "1e2", "0x10", "+5", "NaN", "Infinity", "99999999999999999999"]) {
    const r = ok(raw);
    assert.equal(r.ok, false, `limit=${JSON.stringify(raw)} 는 거절`);
    if (!r.ok) assert.match(r.error, /limit must be an integer from 1 to 100/);
  }
});

test("after: 없거나 빈 값이면 처음부터(null), uuid 면 소문자로 통과, uuid 가 아니면 거절", () => {
  const run = (o: Record<string, string>) => parseBatchParams(q(o), NOW, false);
  const none = run({});
  assert.ok(none.ok && none.after === null);
  const empty = run({ after: "" });
  assert.ok(empty.ok && empty.after === null);
  const up = run({ after: uid(255).toUpperCase() });
  assert.ok(up.ok && up.after === uid(255), "대문자 uuid 는 소문자로");
  for (const bad of ["abc", "123", "00000000-0000-4000-8000-00000000000", "00000000-0000-4000-8000-0000000000zz", `${uid(1)}x`, "' or 1=1 --", "100"]) {
    const r = run({ after: bad });
    assert.equal(r.ok, false, `after=${bad} 는 거절`);
  }
});

test("before: 발송(send=1)엔 필수, dry run 은 없으면 지금, 잘못된 시각·미래 시각은 거절, 5분 안 오차는 허용", () => {
  const dry = parseBatchParams(q({}), NOW, false);
  assert.ok(dry.ok && dry.beforeMs === NOW && dry.beforeIso === new Date(NOW).toISOString() && dry.beforeWasGiven === false);

  const noBefore = parseBatchParams(q({}), NOW, true);
  assert.equal(noBefore.ok, false, "발송인데 before 가 없으면 거절");
  if (!noBefore.ok) assert.match(noBefore.error, /before is required with send=1/);
  assert.equal(parseBatchParams(q({ before: "" }), NOW, true).ok, false, "빈 before 도 마찬가지");

  const given = parseBatchParams(q({ before: BEFORE_ISO, after: uid(3), limit: "40" }), NOW, true);
  assert.ok(given.ok && given.beforeMs === BEFORE && given.beforeIso === BEFORE_ISO && given.beforeWasGiven && given.after === uid(3) && given.limit === 40);

  for (const bad of ["yesterday", "2026-13-40", "not-a-date"]) {
    assert.equal(parseBatchParams(q({ before: bad }), NOW, true).ok, false, `before=${bad} 는 거절`);
  }
  const future = parseBatchParams(q({ before: new Date(NOW + 10 * 60_000).toISOString() }), NOW, true);
  assert.equal(future.ok, false, "10분 뒤는 미래라 거절");
  if (!future.ok) assert.match(future.error, /must not be in the future/);
  assert.equal(parseBatchParams(q({ before: new Date(NOW + 4 * 60_000).toISOString() }), NOW, true).ok, true, "4분 오차는 허용");
});

// ─────────────────────────────── selectSegment ───────────────────────────────

test("대상 0명: 구간·남은 수·다음 커서 모두 비고, 기준 시각 뒤 인증자만 있어도 같다", () => {
  const empty = selectSegment([], { after: null, beforeMs: BEFORE, limit: 100 });
  assert.deepEqual(empty, { eligible: [], segment: [], afterBaseline: 0, remaining: 0, nextAfter: null });

  const onlyLate = selectSegment([person(1, BEFORE + 1), person(2, BEFORE + 5000)], { after: null, beforeMs: BEFORE, limit: 100 });
  assert.equal(onlyLate.segment.length, 0);
  assert.equal(onlyLate.afterBaseline, 2);
  assert.equal(onlyLate.nextAfter, null);
});

test("정확히 100명: 한 번에 100명, 남은 0, 다음 커서 null(끝) — 두 번째 호출은 필요 없다", () => {
  const sel = selectSegment(people(100), { after: null, beforeMs: BEFORE, limit: 100 });
  assert.equal(sel.segment.length, 100);
  assert.equal(sel.remaining, 0);
  assert.equal(sel.nextAfter, null);
  assert.equal(sel.eligible.length, 100);
});

test("101명: 첫 구간 100명 + 남은 1명, next_after 는 100번째 사람 → 다음 호출은 마지막 1명, 끝", () => {
  const all = people(101);
  const first = selectSegment(all, { after: null, beforeMs: BEFORE, limit: 100 });
  assert.equal(first.segment.length, 100);
  assert.equal(first.remaining, 1);
  assert.equal(first.nextAfter, uid(100));
  assert.equal(first.segment[99].user_id, uid(100));

  const second = selectSegment(all, { after: first.nextAfter, beforeMs: BEFORE, limit: 100 });
  assert.deepEqual(second.segment.map((p) => p.user_id), [uid(101)]);
  assert.equal(second.remaining, 0);
  assert.equal(second.nextAfter, null, "마지막 구간은 커서가 null");
});

test("커서가 끝에 닿았을 때: after 가 마지막 사람이거나 그보다 크면 빈 구간·null, 없는 user_id(탈퇴자)여도 다음 사람부터 이어 간다", () => {
  const all = people(5);
  const atEnd = selectSegment(all, { after: uid(5), beforeMs: BEFORE, limit: 100 });
  assert.deepEqual([atEnd.segment.length, atEnd.remaining, atEnd.nextAfter], [0, 0, null]);
  const beyond = selectSegment(all, { after: uid(9999), beforeMs: BEFORE, limit: 100 });
  assert.deepEqual([beyond.segment.length, beyond.remaining, beyond.nextAfter], [0, 0, null]);
  // 3번이 그 사이 탈퇴해 목록에 없다 — after=3 이어도 4번부터
  const without3 = all.filter((p) => p.n !== 3);
  const resume = selectSegment(without3, { after: uid(3), beforeMs: BEFORE, limit: 100 });
  assert.deepEqual(resume.segment.map((p) => p.n), [4, 5]);
});

test("limit 가 대상보다 크거나 같거나 작을 때 구간 크기·남은 수·커서가 맞는다", () => {
  const all = people(7);
  const small = selectSegment(all, { after: null, beforeMs: BEFORE, limit: 3 });
  assert.deepEqual(small.segment.map((p) => p.n), [1, 2, 3]);
  assert.equal(small.remaining, 4);
  assert.equal(small.nextAfter, uid(3));
  const exact = selectSegment(all, { after: null, beforeMs: BEFORE, limit: 7 });
  assert.equal(exact.segment.length, 7);
  assert.equal(exact.nextAfter, null);
  const big = selectSegment(all, { after: null, beforeMs: BEFORE, limit: 100 });
  assert.equal(big.segment.length, 7);
  assert.equal(big.remaining, 0);
  assert.equal(big.nextAfter, null);
  const one = selectSegment(all, { after: null, beforeMs: BEFORE, limit: 1 });
  assert.deepEqual(one.segment.map((p) => p.n), [1]);
  assert.equal(one.nextAfter, uid(1));
});

test("순서는 user_id 오름차순으로 고정 — 입력이 어떻게 섞여 와도 같은 결과, 입력 배열은 바꾸지 않는다", () => {
  const all = people(40);
  // 결정적 섞기
  let seed = 12345;
  const shuffled = [...all].sort(() => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % 3 - 1;
  });
  assert.notDeepEqual(shuffled.map((p) => p.n), all.map((p) => p.n), "섞였는지 확인");
  const snapshot = shuffled.map((p) => p.user_id);
  const a = selectSegment(all, { after: null, beforeMs: BEFORE, limit: 15 });
  const b = selectSegment(shuffled, { after: null, beforeMs: BEFORE, limit: 15 });
  assert.deepEqual(b.segment.map((p) => p.user_id), a.segment.map((p) => p.user_id));
  assert.deepEqual(b.segment.map((p) => p.n), Array.from({ length: 15 }, (_, i) => i + 1));
  assert.deepEqual(shuffled.map((p) => p.user_id), snapshot, "입력 배열은 그대로");
});

test("250명을 100·100·50 세 번에 보내면 모두 정확히 한 번씩 — 중복 0, 누락 0, 마지막 커서 null", () => {
  const all = people(250);
  const sent: number[] = [];
  let after: string | null = null;
  let calls = 0;
  for (; calls < 10; calls++) {
    const sel: BatchSelection<(typeof all)[number]> = selectSegment(all, { after, beforeMs: BEFORE, limit: 100 });
    sent.push(...sel.segment.map((p) => p.n));
    after = sel.nextAfter;
    if (after === null) break;
  }
  assert.equal(calls, 2, "세 번째 호출(인덱스 2)에서 끝난다");
  assert.equal(sent.length, 250);
  assert.deepEqual(sent, Array.from({ length: 250 }, (_, i) => i + 1), "빠짐·겹침 없이 오름차순");
});

test("기준 시각(before): 그 시각과 같은 인증은 포함, 1ms 뒤는 제외, 제외 수가 센다", () => {
  const sel = selectSegment([person(1, BEFORE - 1), person(2, BEFORE), person(3, BEFORE + 1), person(4, BEFORE + 86_400_000)], {
    after: null,
    beforeMs: BEFORE,
    limit: 100,
  });
  assert.deepEqual(sel.eligible.map((p) => p.n), [1, 2]);
  assert.equal(sel.afterBaseline, 2);
});

test("이틀에 걸친 발송 안정성: 하루 사이 탈퇴·정지·새 가입이 있어도 처음 대상이던 사람은 한 번만, 새 가입자는 한 명도 받지 않는다", () => {
  // 1일 차 — 250명 중 처음 100명
  const day1 = people(250);
  const first = selectSegment(day1, { after: null, beforeMs: BEFORE, limit: 100 });
  assert.equal(first.nextAfter, uid(100));
  const sentDay1 = first.segment.map((p) => p.n);

  // 하루 사이: 이미 받은 3번·7번 탈퇴, 아직 안 받은 150번 탈퇴·200번 정지(목록에서 빠짐),
  //          새 가입자(기준 시각 뒤 인증) — 맨 앞, 커서 앞쪽(50·51번 사이), 커서 뒤쪽(120·121번 사이), 맨 끝
  const gone = new Set([3, 7, 150, 200]);
  const day2 = day1.filter((p) => !gone.has(p.n));
  const lateAfterBaseline = BEFORE + 3_600_000;
  const newcomers = [
    { user_id: "00000000-0000-4000-7fff-ffffffffffff", confirmedAtMs: lateAfterBaseline, n: -1 },
    { user_id: mid(50), confirmedAtMs: lateAfterBaseline, n: -2 },
    { user_id: mid(120), confirmedAtMs: lateAfterBaseline, n: -3 },
    { user_id: "00000000-0000-4000-8001-000000000000", confirmedAtMs: lateAfterBaseline + 1, n: -4 },
  ];
  const stateDay2 = [...day2, ...newcomers];

  const sentDay2: number[] = [];
  let after: string | null = first.nextAfter;
  for (let i = 0; i < 10 && after !== null; i++) {
    const sel: BatchSelection<(typeof stateDay2)[number]> = selectSegment(stateDay2, { after, beforeMs: BEFORE, limit: 100 });
    sentDay2.push(...sel.segment.map((p) => p.n));
    after = sel.nextAfter;
  }
  const all = [...sentDay1, ...sentDay2];
  assert.equal(new Set(all).size, all.length, "한 사람이 두 번 가지 않았다");
  assert.ok(sentDay2.every((n) => n > 0), "새 가입자(기준 시각 뒤 인증)는 한 명도 받지 않았다");
  const expected = day1.map((p) => p.n).filter((n) => !gone.has(n) || sentDay1.includes(n));
  assert.deepEqual([...all].sort((a, b) => a - b), expected, "탈퇴·정지로 사라진 사람 말고는 모두 받았다(2일 차에 빠진 150·200만 제외)");
  assert.ok(sentDay1.includes(3) && sentDay1.includes(7), "1일 차에 받고 나중에 탈퇴한 사람은 그날 받은 것으로 남는다");
  assert.equal(sentDay2.includes(150) || sentDay2.includes(200), false, "탈퇴·정지한 사람은 2일 차에 가지 않았다");
});

test("커서(after)가 가리키던 사람이 하루 사이 탈퇴해도 경계의 다음 사람이 건너뛰어지지 않는다 — 순번(offset)이었다면 빠졌을 자리", () => {
  const day1 = people(10);
  const first = selectSegment(day1, { after: null, beforeMs: BEFORE, limit: 5 });
  assert.equal(first.nextAfter, uid(5));
  const day2 = day1.filter((p) => p.n !== 5); // 경계에 있던 5번이 탈퇴
  const second = selectSegment(day2, { after: first.nextAfter, beforeMs: BEFORE, limit: 5 });
  assert.deepEqual(second.segment.map((p) => p.n), [6, 7, 8, 9, 10]);
  // 비교용: 순번 방식이었다면 offset 5 부터라 6번이 건너뛰어졌을 것이다
  assert.deepEqual(day2.slice(5, 10).map((p) => p.n), [7, 8, 9, 10]);
});

// ─────────────────────────────── 발송 결과 요약(R2) ───────────────────────────────

const OK = (n: number): SendAttempt => ({ user_id: uid(n), ok: true, status: 200 });
const FAIL = (n: number, status = 500): SendAttempt => ({ user_id: uid(n), ok: false, status });
const seg = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ user_id: uid(from + i) }));
const run = (o: { after?: string | null; segment: { user_id: string }[]; attempts: SendAttempt[]; remaining?: number; stopped?: "rate_limited" | "time_budget" | null }) =>
  summarizeSend({
    inputAfter: o.after ?? null,
    segment: o.segment,
    attempts: o.attempts,
    remaining: o.remaining ?? 0,
    stopped: o.stopped ?? null,
  });

test("멈춤 판단: 429 는 즉시, 시간 예산을 넘기면 멈춘다, 그 밖의 오류(500·0)는 계속", () => {
  assert.equal(stopReasonAfter(429, 0), "rate_limited");
  assert.equal(stopReasonAfter(429, TERMS_NOTICE_TIME_BUDGET_MS + 1), "rate_limited", "둘 다면 429 가 먼저");
  assert.equal(stopReasonAfter(200, TERMS_NOTICE_TIME_BUDGET_MS - 1), null);
  assert.equal(stopReasonAfter(200, TERMS_NOTICE_TIME_BUDGET_MS), "time_budget");
  for (const status of [0, 400, 401, 403, 422, 500, 502, 503]) assert.equal(stopReasonAfter(status, 1000), null, `status ${status} 는 계속`);
  assert.ok(TERMS_NOTICE_TIME_BUDGET_MS < 300_000, "라우트 maxDuration(300초)보다 짧다");
});

test("전부 성공: next_after 는 구간 끝, 남은 대상이 없으면 null·finished", () => {
  const segment = seg(1, 5);
  const more = run({ segment, attempts: [1, 2, 3, 4, 5].map(OK), remaining: 12 });
  assert.deepEqual([more.sent, more.failed, more.not_attempted, more.next_after, more.finished, more.gap_after_failure, more.warning], [5, 0, 0, uid(5), false, false, null]);
  assert.deepEqual(more.failed_user_ids, []);
  const last = run({ segment, attempts: [1, 2, 3, 4, 5].map(OK), remaining: 0 });
  assert.deepEqual([last.next_after, last.finished, last.warning], [null, true, null]);
});

test("꼬리 429: 429 를 받은 건과 그 뒤 미시도까지 앞에서부터 연속 성공한 곳으로 되돌아간다", () => {
  // 1~3 성공, 4 가 429 → 5~10 은 시도하지 않음
  const out = run({ after: uid(0), segment: seg(1, 10), attempts: [OK(1), OK(2), OK(3), FAIL(4, 429)], remaining: 20, stopped: "rate_limited" });
  assert.equal(out.sent, 3);
  assert.equal(out.failed, 1);
  assert.equal(out.not_attempted, 6);
  assert.deepEqual(out.failed_user_ids, [uid(4)]);
  assert.equal(out.next_after, uid(3), "3번까지 성공 — 다음엔 4번부터");
  assert.equal(out.finished, false);
  assert.equal(out.stopped, "rate_limited");
  assert.equal(out.gap_after_failure, false, "실패 뒤에 성공이 없으니 구멍은 없다");
  assert.match(out.warning ?? "", /429/);
});

test("첫 건부터 실패(429): next_after 는 입력 after 그대로, 입력이 null 이면 null 이지만 finished 는 false", () => {
  const withAfter = run({ after: uid(40), segment: seg(41, 50), attempts: [FAIL(41, 429)], remaining: 5, stopped: "rate_limited" });
  assert.equal(withAfter.next_after, uid(40));
  assert.equal(withAfter.finished, false);
  assert.equal(withAfter.sent, 0);
  assert.equal(withAfter.not_attempted, 9);
  const fromStart = run({ after: null, segment: seg(1, 10), attempts: [FAIL(1, 429)], remaining: 0, stopped: "rate_limited" });
  assert.equal(fromStart.next_after, null, "처음부터 다시 — after 없음");
  assert.equal(fromStart.finished, false, "next_after 가 null 이어도 끝이 아니다(남은 대상이 0이어도 성공한 사람이 없다)");
});

test("중간 실패 뒤 성공: next_after 는 앞의 연속 성공까지, 실패자는 failed_user_ids 와 경고(gap)로 따로 알린다", () => {
  // 1·2 성공, 3 실패, 4·5 성공
  const out = run({ after: uid(0), segment: seg(1, 5), attempts: [OK(1), OK(2), FAIL(3, 500), OK(4), OK(5)], remaining: 7 });
  assert.equal(out.sent, 4);
  assert.equal(out.failed, 1);
  assert.deepEqual(out.failed_user_ids, [uid(3)]);
  assert.equal(out.next_after, uid(2), "구간 끝(5)이 아니라 2번 — 5로 가면 3번이 영영 빠진다");
  assert.equal(out.gap_after_failure, true);
  assert.equal(out.finished, false);
  assert.equal(out.stopped, null);
  assert.match(out.warning ?? "", /24시간/);
  assert.match(out.warning ?? "", /Idempotency-Key/);
  // 첫 건 실패 뒤 나머지 성공
  const first = run({ after: uid(9), segment: seg(10, 12), attempts: [FAIL(10), OK(11), OK(12)], remaining: 0 });
  assert.equal(first.next_after, uid(9));
  assert.equal(first.gap_after_failure, true);
  // 마지막 건만 실패 — 앞은 모두 이어서 성공이라 구멍이 아니다
  const tail = run({ after: uid(0), segment: seg(1, 3), attempts: [OK(1), OK(2), FAIL(3)], remaining: 0 });
  assert.equal(tail.next_after, uid(2));
  assert.equal(tail.gap_after_failure, false);
  assert.equal(tail.finished, false, "마지막 사람이 실패했으니 끝이 아니다");
});

test("여러 건 실패: failed_user_ids 에 전부, 연속 성공은 첫 실패 직전까지", () => {
  const out = run({ after: null, segment: seg(1, 6), attempts: [OK(1), FAIL(2), OK(3), FAIL(4), FAIL(5), OK(6)], remaining: 0 });
  assert.deepEqual(out.failed_user_ids, [uid(2), uid(4), uid(5)]);
  assert.equal(out.next_after, uid(1));
  assert.equal(out.sent, 3);
  assert.equal(out.failed, 3);
});

test("시간 예산으로 멈춤: 시도한 만큼 성공이면 그 마지막까지, 마지막 건까지 다 보낸 뒤라면 멈춤으로 치지 않는다", () => {
  const cut = run({ after: null, segment: seg(1, 6), attempts: [1, 2, 3].map(OK), remaining: 4, stopped: "time_budget" });
  assert.equal(cut.next_after, uid(3));
  assert.equal(cut.not_attempted, 3);
  assert.equal(cut.stopped, "time_budget");
  assert.equal(cut.finished, false);
  assert.match(cut.warning ?? "", /시간 예산/);
  const done = run({ after: null, segment: seg(1, 3), attempts: [1, 2, 3].map(OK), remaining: 0, stopped: "time_budget" });
  assert.equal(done.stopped, null);
  assert.equal(done.finished, true);
  assert.equal(done.warning, null);
});

test("빈 구간: 보낸 것도 실패도 없고, 남은 대상이 없으면 finished", () => {
  const out = run({ after: uid(999), segment: [], attempts: [], remaining: 0 });
  assert.deepEqual([out.sent, out.failed, out.not_attempted, out.next_after, out.finished], [0, 0, 0, null, true]);
});

// ─────────────────────────────── 라우트 하드닝: R5·R8·R9·R10 ───────────────────────────────

test("R9 before: 시간대(Z 또는 ±HH:MM)까지 있는 ISO 8601 만 — '12'·날짜만·시간대 없음·공백 구분·존재하지 않는 날짜는 400", () => {
  const run9 = (before: string) => parseBatchParams(q({ before }), NOW, true);
  for (const bad of [
    "12",
    "2026-12-18",
    "2026-12-18T00:00:00", // 시간대 없음 — 서버 시간대에 따라 기준이 바뀐다
    "2026-12-18T00:00",
    "2026-12-18 00:00:00Z", // 공백 구분
    "2026-12-18T00:00:00+0900", // 콜론 없는 오프셋
    "2026-12-18T00:00:00 09:00", // 쿼리에서 '+' 가 공백으로 읽힌 모양
    "2026-02-30T00:00:00Z", // Date.parse 는 3월 2일로 읽는다
    "2026-13-01T00:00:00Z",
    "2026-12-18T24:00:00Z",
    "2026-12-18T00:60:00Z",
    "2026-12-18T00:00:00+25:00",
    "1797552000000", // 밀리초 숫자
    "Dec 18 2026 00:00:00 GMT",
  ]) {
    const r = run9(bad);
    assert.equal(r.ok, false, `before=${JSON.stringify(bad)} 는 거절`);
    if (!r.ok) assert.match(r.error, /timezone/);
  }
  for (const [good, ms] of [
    ["2026-12-20T00:00:00.000Z", Date.parse("2026-12-20T00:00:00Z")],
    ["2026-12-20T00:00:00Z", Date.parse("2026-12-20T00:00:00Z")],
    ["2026-12-20T00:00Z", Date.parse("2026-12-20T00:00:00Z")],
    ["2026-12-20T09:00:00+09:00", Date.parse("2026-12-20T00:00:00Z")],
    ["2026-12-19T23:00:00.123-01:00", Date.parse("2026-12-20T00:00:00.123Z")],
  ] as const) {
    const r = run9(good);
    assert.ok(r.ok && r.beforeMs === ms, `before=${good} 는 통과`);
  }
  // 시간대가 있어도 미래면 여전히 거절
  assert.equal(run9("2027-01-01T00:00:00Z").ok, false);
  // 윤년 2월 29일은 있는 날짜
  assert.equal(parseBatchParams(q({ before: "2024-02-29T00:00:00Z" }), Date.parse("2024-03-01T00:00:00Z"), true).ok, true);
  assert.equal(parseBatchParams(q({ before: "2026-02-29T00:00:00Z" }), Date.parse("2026-03-01T00:00:00Z"), true).ok, false, "평년 2월 29일은 없다");
});

test("R10 인증: 정확히 같은 'Bearer <비밀>'만 통과 — 다른 값·길이 다름·헤더 없음·비밀 없음은 거절", () => {
  const secret = "s3cret-value-123";
  assert.equal(isBearerAuthorized(`Bearer ${secret}`, secret), true);
  assert.equal(isBearerAuthorized(`Bearer ${secret}x`, secret), false, "더 긴 값");
  assert.equal(isBearerAuthorized(`Bearer ${secret.slice(0, -1)}`, secret), false, "더 짧은 값");
  assert.equal(isBearerAuthorized(`Bearer s3cret-value-124`, secret), false, "길이가 같고 한 글자만 다름");
  assert.equal(isBearerAuthorized(`bearer ${secret}`, secret), false, "접두사 대소문자");
  assert.equal(isBearerAuthorized(secret, secret), false, "Bearer 없이 비밀만");
  assert.equal(isBearerAuthorized(`Bearer  ${secret}`, secret), false);
  assert.equal(isBearerAuthorized(null, secret), false);
  assert.equal(isBearerAuthorized(undefined, secret), false);
  assert.equal(isBearerAuthorized("", secret), false);
  assert.equal(isBearerAuthorized(`Bearer ${secret}`, undefined), false, "서버에 비밀이 없으면 누구도 못 들어온다");
  assert.equal(isBearerAuthorized("Bearer undefined", undefined), false);
  assert.equal(isBearerAuthorized("Bearer ", ""), false, "빈 비밀 + 빈 토큰");
  assert.equal(isBearerAuthorized("Bearer 한글비밀", "한글비밀"), true, "UTF-8 바이트 길이로 비교(한글 비밀도 통과)");
  assert.equal(isBearerAuthorized("Bearer 한글비밀x", "한글비밀"), false);
  // 일정 시간 비교를 실제로 쓴다
  assert.match(batchSource, /import \{ timingSafeEqual \} from "crypto";/);
  assert.match(batchSource, /expected\.length === received\.length && timingSafeEqual\(expected, received\)/);
});

test("R10 오류 본문의 이메일 가리기: JSON 속 주소·문장 속 주소·한글 주소·여러 개가 모두 가려지고, 이메일이 없는 글은 그대로", () => {
  const resendError = JSON.stringify({
    statusCode: 422,
    name: "validation_error",
    message: "Invalid `to` field: teacher@example.com is not valid. Also cc someone.else@school.ac.kr.",
    to: ["teacher@example.com"],
  });
  const redacted = redactEmails(resendError);
  assert.equal(/teacher@/.test(redacted), false, "아이디 원문이 남지 않는다");
  assert.equal(/someone\.else@/.test(redacted), false);
  assert.match(redacted, /te\*\*\*@example\.com/);
  assert.match(redacted, /so\*\*\*@school\.ac\.kr\./, "문장 끝 마침표는 그대로 둔다");
  assert.doesNotThrow(() => JSON.parse(redacted), "가린 뒤에도 JSON 모양이 깨지지 않는다");
  assert.equal(redactEmails("강사님@네이버.kr 에 보냈다"), "강사***@네이버.kr 에 보냈다");
  assert.equal(redactEmails("rate limit exceeded, retry later"), "rate limit exceeded, retry later");
  assert.equal(redactEmails(""), "");
  assert.equal(redactEmails("a@b"), "a@b", "도메인에 점이 없으면 이메일로 보지 않는다(오탐으로 글을 망치지 않는다)");
  // 라우트가 Resend 본문·예외 메시지 둘 다에 적용한다
  assert.match(route, /redactEmails\(JSON\.stringify\(body\)\)\.slice\(0, 300\)/);
  assert.match(route, /redactEmails\(e instanceof Error \? e\.message : String\(e\)\)\.slice\(0, 300\)/);
  assert.equal(/error: res\.ok \? null : JSON\.stringify\(body\)/.test(route), false, "가리지 않은 본문을 그대로 싣는 줄이 없다");
});

test("R5 발송 주소: 현재 인증 주소(auth.users.email)를 먼저, 없거나 공백이면 가입 때 값(profiles.email), 둘 다 없으면 빈 문자열(= no_email 제외)", () => {
  assert.equal(pickNoticeEmail("new@example.com", "old@example.com"), "new@example.com", "이메일을 바꾼 회원은 새 주소로");
  assert.equal(pickNoticeEmail("  new@example.com  ", "old@example.com"), "new@example.com", "공백 정리");
  assert.equal(pickNoticeEmail(null, "old@example.com"), "old@example.com");
  assert.equal(pickNoticeEmail(undefined, "old@example.com"), "old@example.com");
  assert.equal(pickNoticeEmail("", "old@example.com"), "old@example.com");
  assert.equal(pickNoticeEmail("   ", " old@example.com "), "old@example.com");
  assert.equal(pickNoticeEmail(null, null), "");
  assert.equal(pickNoticeEmail("", "  "), "");
  // 라우트: listUsers 를 돌 때 auth 주소를 함께 모으고, 대상 판정에 pickNoticeEmail 을 쓴다
  assert.match(route, /if \(u\.email\) authEmailById\.set\(u\.id, u\.email\);/);
  assert.match(route, /const email = pickNoticeEmail\(authEmailById\.get\(p\.id\), p\.email\);/);
  assert.equal(/const email = \(p\.email/.test(route), false, "profiles.email 만 보던 옛 줄이 없다");
});

/** 1000행 단위 쪽을 흉내 내는 가짜 조회 — 요청된 범위를 기록한다 */
function fakePages(total: number, opts: { failAtCall?: number; nullAtCall?: number } = {}) {
  const calls: Array<[number, number]> = [];
  const fetchPage = async (from: number, to: number) => {
    calls.push([from, to]);
    if (opts.failAtCall === calls.length) return { data: null, error: { message: "boom" } };
    if (opts.nullAtCall === calls.length) return { data: null, error: null };
    const end = Math.min(to + 1, total);
    const rows = from >= total ? [] : Array.from({ length: end - from }, (_, i) => ({ id: from + i }));
    return { data: rows, error: null };
  };
  return { fetchPage, calls };
}

test("R8 profiles 끝까지 읽기: 0·999·1000·1001·2500행 — 1000행 경계에서도 다음 쪽을 확인해 빠짐·겹침이 없다", async () => {
  for (const [total, wantCalls] of [[0, 1], [1, 1], [999, 1], [1000, 2], [1001, 2], [2000, 3], [2500, 3]] as const) {
    const { fetchPage, calls } = fakePages(total);
    const r = await readAllPages(fetchPage);
    assert.ok(r.ok, `${total}행 읽기 성공`);
    if (r.ok) {
      assert.equal(r.rows.length, total, `${total}행을 전부 읽었다`);
      assert.deepEqual(r.rows.map((x) => (x as { id: number }).id), Array.from({ length: total }, (_, i) => i), "순서·중복 없이");
    }
    assert.equal(calls.length, wantCalls, `${total}행이면 ${wantCalls}번 읽는다`);
  }
  const { fetchPage, calls } = fakePages(2500);
  await readAllPages(fetchPage);
  assert.deepEqual(calls, [[0, 999], [1000, 1999], [2000, 2999]], "범위가 이어진다");
});

test("R8: 조회 오류는 읽은 만큼으로 진행하지 않고 실패로 돌려주고, data 가 null 이면 빈 쪽으로 보고, 쪽 수 상한을 넘으면 실패", async () => {
  const mid = await readAllPages(fakePages(2500, { failAtCall: 2 }).fetchPage);
  assert.deepEqual(mid, { ok: false, reason: "query_failed", message: "boom" }, "두 번째 쪽 오류 — 1000행만 가지고 진행하지 않는다");
  const first = await readAllPages(fakePages(10, { failAtCall: 1 }).fetchPage);
  assert.equal(first.ok, false);
  const nullData = await readAllPages(fakePages(5000, { nullAtCall: 2 }).fetchPage);
  assert.ok(nullData.ok && nullData.rows.length === 1000, "data null 은 빈 쪽 = 끝");
  const capped = await readAllPages(fakePages(1_000_000).fetchPage, { pageSize: 1000, maxPages: 3 });
  assert.deepEqual(capped, { ok: false, reason: "too_many_pages" }, "상한을 넘으면 잘린 목록을 주지 않는다");
  const custom = await readAllPages(fakePages(25).fetchPage, { pageSize: 10 });
  assert.ok(custom.ok && custom.rows.length === 25);
});

test("라우트(R8): profiles 는 .order(\"id\").range() 로 끝까지, 쪽 상한 초과는 507, 조회 오류는 500 — 예전 단발 select 가 없다", () => {
  assert.match(route, /readAllPages<\{ id: string; email: string \| null; marketing_opt_in: boolean \| null \}>\(\(from, to\) =>\s*admin\.from\("profiles"\)\.select\("id, email, marketing_opt_in"\)\.order\("id"\)\.range\(from, to\)/);
  assert.match(route, /profileRead\.reason === "too_many_pages"[\s\S]{0,200}status: 507/);
  assert.match(route, /profiles query failed[\s\S]{0,100}status: 500/);
  assert.equal(/const \{ data: profiles, error: profileError \}/.test(route), false, "한 번만 읽던 옛 코드가 없다");
  // auth 회원 조회가 4000명(20쪽)을 넘으면 조용히 빠지지 않고 조회 실패로 센다 → 발송은 503
  assert.match(route, /if \(page === USERS_MAX_PAGES\) lookupFailures \+= 1;/);
});

// ─────────────────────────────── maskEmail ───────────────────────────────

test("maskEmail: 앞 두 글자 + *** + 도메인, 짧은 아이디·@ 없음·@ 로 시작하면 안전하게 가린다", () => {
  assert.equal(maskEmail("teacher@example.com"), "te***@example.com");
  assert.equal(maskEmail("a@x.com"), "a***@x.com");
  assert.equal(maskEmail("ab@x.com"), "ab***@x.com");
  assert.equal(maskEmail("강사님@네이버.kr"), "강사***@네이버.kr");
  assert.equal(maskEmail("no-at-sign"), "***");
  assert.equal(maskEmail("@x.com"), "***");
  assert.equal(maskEmail(""), "***");
  assert.equal(maskEmail("a@b@c.com"), "a@***@c.com", "@ 가 둘이면 마지막 @ 를 도메인 경계로");
  assert.equal(maskEmail("teacher@example.com").includes("teacher"), false, "아이디 원문이 남지 않는다");
});

// ─────────────────────────────── 라우트 규칙(소스 글자 확인) ───────────────────────────────

test("전체 상한: 1000 이고 라우트가 그 상수로 507 을 낸다 — 옛 200 상수는 없다", () => {
  assert.equal(TERMS_NOTICE_MAX_TOTAL, 1000);
  assert.equal(/MAX_RECIPIENTS/.test(route), false);
  assert.match(route, /selection\.eligible\.length > TERMS_NOTICE_MAX_TOTAL[\s\S]{0,200}status: 507/, "상한 초과는 507 로 멈춘다");
});

test("라우트: 입력 검증은 DB 조회보다 먼저, 잘못된 값은 400, 인증은 CRON_SECRET Bearer(일정 시간 비교)", () => {
  assert.match(route, /if \(!isBearerAuthorized\(auth, secret\)\) \{\s*return NextResponse\.json\(\{ error: "unauthorized" \}, \{ status: 401 \}\);/);
  assert.equal(/auth !== /.test(route), false, "글자 하나씩 비교하는 !== 로 인증하지 않는다");
  assert.match(route, /const secret = process\.env\.CRON_SECRET;/);
  const parse = route.indexOf("parseBatchParams(");
  const db = route.indexOf("createAdminClient()");
  assert.ok(parse > 0 && db > parse, "parseBatchParams 가 createAdminClient() 호출보다 앞");
  assert.match(route, /if \(!params\.ok\) \{\s*return NextResponse\.json\(\{ error: params\.error \}, \{ status: 400 \}\);/);
  // 인증 검사가 파라미터 검증보다 앞 — 인증 없는 호출이 입력 오류 메시지로 구조를 알아내지 못한다
  assert.ok(route.indexOf("unauthorized") < parse);
});

test("라우트: dry run 응답에 이메일 원문이 없다 — 예전 emails 목록 삭제, 개수·범위·커서만", () => {
  const dryStart = route.indexOf("if (!send) {");
  const dryEnd = route.indexOf("const results", dryStart);
  assert.ok(dryStart > 0 && dryEnd > dryStart);
  const dry = route.slice(dryStart, dryEnd);
  assert.equal(/emails\s*:/.test(route), false, "emails: 키 자체가 없다");
  assert.equal(/\.email\b/.test(dry), false, "dry run 블록에서 이메일을 읽지 않는다");
  for (const key of ["before:", "recipients:", "segment:", "remaining_after_segment:", "next_after:"]) {
    assert.ok(route.includes(key), `응답에 ${key}`);
  }
  assert.ok(dryStart < route.indexOf("api.resend.com"), "dry run 은 Resend 호출 전에 끝난다");
});

test("라우트: 발송 결과는 가린 주소만 — email: 원문 필드가 없다", () => {
  assert.equal(/\bemail: t\.email\b/.test(route), false, "results 에 이메일 원문을 담지 않는다");
  assert.equal((route.match(/email_masked: maskEmail\(t\.email\)/g) ?? []).length, 2, "성공·예외 두 곳 모두 가린 주소");
  // 이메일을 쓰는 곳은 Resend 수신자 한 곳(to) 뿐
  assert.equal((route.match(/to: \[t\.email\]/g) ?? []).length, 1);
});

test("라우트: 발송 대상은 구간(segment)뿐이고 한 명씩 보낸다 — 전체 목록을 돌지 않는다", () => {
  assert.match(route, /const targets = selection\.segment;/);
  assert.match(route, /for \(const t of targets\) \{/);
  assert.equal(/for \(const t of (candidates|selection\.eligible)\)/.test(route), false);
  assert.equal((route.match(/api\.resend\.com\/emails/g) ?? []).length, 1);
});

test("라우트: Idempotency-Key 는 배치+user_id 뿐 — 구간·offset·cursor 와 무관해 같은 사람은 어느 구간에서든 같은 키", () => {
  const key = route.match(/"Idempotency-Key": (`[^`]*`)/);
  assert.ok(key, "Idempotency-Key 헤더가 있다");
  assert.equal(key[1], "`${TERMS_NOTICE_BATCH}/${t.user_id}`");
});

test("라우트: 광고성 0 원칙 — 마케팅 수신 여부로 대상을 거르지 않고, 인증·정지·반송 도메인 규칙은 그대로", () => {
  assert.equal(/\.eq\("marketing_opt_in"/.test(route), false);
  assert.equal(/if \([^)]*marketing_opt_in/.test(route), false, "대상 판정에 marketing_opt_in 을 쓰지 않는다");
  for (const reason of ["no_email", "unconfirmed_or_lookup_failed", "banned", "blocked_domain"]) {
    assert.ok(route.includes(`reason: "${reason}"`), `${reason} 제외 규칙이 남아 있다`);
  }
  assert.match(route, /confirmedAtById\.get\(p\.id\)/);
  assert.match(route, /BLOCKED_DOMAINS = \["mathocr\.com"\]/);
});

test("라우트 발송 루프(R2): 429 면 루프를 멈추고, 응답의 next_after·finished 는 발송 결과 요약(summarizeSend)이 정한다", () => {
  const loopStart = route.indexOf("for (const t of targets) {");
  const loopEnd = route.indexOf("const outcome = summarizeSend(", loopStart);
  assert.ok(loopStart > 0 && loopEnd > loopStart);
  const loop = route.slice(loopStart, loopEnd);
  assert.match(loop, /stopped = stopReasonAfter\(status, Date\.now\(\) - startedAt\);\s*if \(stopped\) break;/, "멈춤 판단 뒤 루프를 끊는다");
  assert.match(loop, /status = res\.status;/, "응답 상태를 멈춤 판단에 넘긴다");
  assert.ok(loop.indexOf("if (stopped) break;") < loop.indexOf("await sleep(SEND_INTERVAL_MS)"), "멈추면 대기 없이 바로 나간다");
  // 응답: 계획값(summary.next_after)을 실제 결과(outcome)가 덮는다 — 순서가 바뀌면 계획값이 이긴다
  assert.match(route, /dry_run: false,\s*\.\.\.summary,\s*\.\.\.outcome,\s*results,/);
  assert.match(route, /remaining: selection\.remaining,\s*stopped,/);
  assert.match(route, /inputAfter: params\.after,/);
  // 속도: 건당 간격 0.5초(Resend 기본 초당 2건)
  assert.match(route, /const SEND_INTERVAL_MS = 500;/);
});

test("라우트: 발송인데 회원 인증 조회가 실패하면 503 으로 멈춘다(미인증으로 잘못 빠진 목록으로 구간을 보내지 않는다)", () => {
  assert.match(route, /if \(send && lookupFailures > 0\) \{[\s\S]{0,200}status: 503/);
  assert.ok(route.indexOf("send && lookupFailures > 0") < route.indexOf("api.resend.com"));
});
