// 문제 찾기 결과의 모양 — 서버와 브라우저가 함께 쓰는 타입만 둔다(런타임 코드 없음).
// `*-call.ts` 는 API 키·비용 계산을 쥔 서버 전용이라 화면 코드는 거기서 import 하지 않고 여기서 가져간다.

/** [ymin, xmin, ymax, xmax] — 0~1000 정규화 정수 */
export type LayoutBox = [number, number, number, number];
export type LayoutProblem = { label: string; box_2d: LayoutBox; figures: LayoutBox[] };
