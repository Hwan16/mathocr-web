// HWPX 조립기 바깥 입구 — 브라우저와 서버(Node) 양쪽에서 쓴다.
//
// 웹 변환은 브라우저에서 조립한다(D-064, 설계서 §2-7 (c): 앱처럼 회원 기기에서 만들고 결과만 파일함에 올림).
// 그래서 예전의 'server-only' 표시를 뺐다. 조립 코드와 틀은 공개 JS 에 실린다.
// node 전용 모듈(node:*·Buffer)을 들이지 말 것 — parity.ts 는 시험 전용이라 여기서 내보내지 않는다.

export { buildHwpx } from "./writer.ts";
export { UnsupportedImageError } from "./image-info.ts";
export type * from "./types.ts";
