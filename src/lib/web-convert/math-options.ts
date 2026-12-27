// 수식 그리기(temml) 공용 설정. 사용자가 넣은 크기(\rule{100000em}{100000em} 등)가 거대한 요소를 만들지 못하게 한다.
// trust 는 기본값(false)을 그대로 둔다 — \href 같은 명령이 링크로 바뀌지 않는다.
//
// ⚠️ temml(0.10.x)의 maxSize 는 숫자가 아니라 [em 한도, pt 한도] 배열이다. 숫자(예: 20)를 주면 조용히 무시되어
// 한도가 풀린다(Settings.js) — 시험(result-rules.test.ts)이 실제로 크기가 잘리는지 잠근다.

/** [em 한도, pt 한도] — 보통 수식은 한 변이 몇 em 안이다 */
export const TEMML_MAX_SIZE: [number, number] = [20, 300];
