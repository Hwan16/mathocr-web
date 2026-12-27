// 앱(파이썬)과 같은 숫자 규칙 — py·ts 대조가 ±1px 안에서 맞으려면 반올림 방식까지 같아야 한다.
// DOM 없음(Node 시험 가능).

/**
 * 파이썬 `round(x)`(정수로) — 딱 .5면 짝수 쪽(은행가 반올림).
 * JS `Math.round`는 .5를 항상 올려서 620.5 → 621 이 되지만 파이썬은 620 이다.
 * `x - Math.floor(x)`는 |x| < 2^52 에서 오차 없이 계산되므로 .5 판정이 정확하다.
 */
export function pyRound(x: number): number {
  if (!Number.isFinite(x)) throw new RangeError(`pyRound: ${x}`);
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** 파이썬 `int(x)` — 0 쪽으로 자름. */
export function pyInt(x: number): number {
  return Math.trunc(x);
}

/**
 * 라벨용 `str(v)`. 서버(`gemini-layout` sanitizeProblems)가 라벨을 늘 문자열로 주므로
 * 문자열·정수만 파이썬과 같게 맞추고, 그 밖(null 등)은 빈 문자열로 둔다
 * (파이썬은 null → "None" 이지만 화면에 'None'을 띄울 이유가 없다 — 박스 좌표와 무관).
 */
export function pyStr(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return "";
}

/** 파이썬 `s[:n]` — 코드 포인트 단위로 자른다(JS slice 는 UTF-16 단위). */
export function pySlice(s: string, n: number): string {
  const cps = Array.from(s);
  return cps.length <= n ? s : cps.slice(0, n).join("");
}
