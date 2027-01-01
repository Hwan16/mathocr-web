# 웹 변환 — 브라우저 처리 (W7)

설계서: 부모 repo `docs/WEB_CONVERT_BUILD_SPEC_2026-12-10.md` §1-1 조각 1·3·4·5, §1-3, §5-8.
앱(파이썬) 규칙을 그대로 옮겼다. 화면(W8)은 이 함수들을 가져다 쓴다.

| 파일 | 하는 일 | 앱 원본 |
|---|---|---|
| `pdf-render.ts` | PDF 열기(pdf.js)·쪽 그리기(150dpi 상당)·영역만 300dpi로 그리기 | `pdf_handler.py` |
| `image-load.ts` | 사진 읽기: EXIF 회전 → 흰 바탕 → 긴 변 1600 | `image_document.py` `load_image_file` |
| `detect-image.ts` | 자동 인식 전송 그림(긴 변 2400 이하, JPEG q87) | `layout_analyzer.py` `analyze_page_server` |
| `layout-refine.ts` | 자동 인식 박스 다듬기(여백·중복 제거·잉크 따라 늘리기·그림 넣기) | `layout_analyzer.py` `_finalize` 흐름 |
| `crop.ts` | 문제 자르기(150 → 300dpi)·그림 가리기 | `pdf_handler.py`·`image_document.py` `crop_polygon_masked` |
| `fit-upload.ts` | 서버 한도(base64 2,800,000자)·AI 한 변 한도(8,000화소) 맞추기 | `upload_image.py` |
| `whiten.ts` | 그림 배경 하얗게(AUTO) — **그림에만**, 문제 크롭(AI 입력)·원본엔 안 씀. 실패하면 원본 바이트 | `figure_cleanup.py` `whiten_figure_png` |
| `prepare-problems.ts` | [변환] 직후 문제 자르기 + 그림 따로 자르기(그림은 `whiten.ts` 를 거침) + 서버 한도 맞추기 + 지문 | `converter_worker.py` |
| `input-limits.ts` | 올린 파일 한도(§5-8 제안값 — 🙋 숫자 결정 전) | — |
| `canvas.ts` | 캔버스 한도(iOS 16,777,216화소)·해제·Blob 변환 | — |
| `py-math.ts` | 파이썬 `round`(짝수 쪽)·`int` 등 숫자 규칙 | — |

## 좌표 약속
- 박스는 **쪽 그림 픽셀 (x, y, w, h)** — PDF는 150dpi 상당, 사진은 긴 변 ≤ 1600 그림. 저장·화면은 `toNormBox`로 0~1.
- 앱처럼 사진은 2배로 자르지 않는다(화면 그림 = 자르기 그림). PDF만 300dpi로 자른다.

## 시험
`npm run test:webconvert-browser` — DOM 없이 Node에서.
- `layout-refine.parity.json`: 부모 repo `tools/web_convert_parity/make_layout_parity.py`가 **앱 함수를 직접 실행**해 만든 정답(합성 쪽 그림 + 합성 box_2d — 기록된 Gemini 응답이 저장소에 없음). 결과 박스 ±1px(현재 전부 0px).
- `crop.parity.json`: `make_crop_parity.py`(앱 자르기·가리기·업로드 축소·사진 크기 함수 직접 실행).
- `whiten.parity.json`: 웹 repo `scripts/whiten-parity/make_whiten_parity.py`(앱 `whiten_figure_png`·`_estimate_background` 직접 실행). 표본은 공개 모의고사 그림(스캔형 21·사진처럼 열화 6·극단 모양 3) + 크기별 배경 추정 14. Pillow 의 resize·MaxFilter·GaussianBlur·ImageMath 숫자 규칙을 그대로 옮겨 **비트 단위로 같다**(최대 차 0). 앱 알고리즘을 바꾸면 `whiten.ts`·재료를 함께 고친다.
  - 로컬 전용(실제 시험지 사진 그림, 커밋 금지): 같은 스크립트에 `--extra-dir <PNG 폴더> --extra-out tmp/x.json` → `WEB_CONVERT_WHITEN_EXTRA=tmp/x.json npm run test:webconvert-browser`.
  - 알아 둘 앱 동작(웹도 같음): 색은 그대로 두고 밝기만 올리므로 누런 종이는 연노랑으로 남는다. 아주 옅은 회색 그러데이션(구 그림 등)은 배경으로 보고 하얗게 만든다.
- 로컬 실제 시험지 대조(커밋 금지 재료): `make_layout_parity.py --pdf … --out tmp/x.json` 후 `WEB_CONVERT_LAYOUT_EXTRA=tmp/x.json npm run test:webconvert-browser`.

## ⚠️ pdf.js 정적 파일(`public/pdfjs/`) — 버전 올릴 때 꼭
CSP(`next.config.ts`)가 외부 CDN·blob worker·WebAssembly를 막아서, worker·cmaps(글꼴 없는 한글 PDF에 필수)·표준 글꼴·이미지 해독 JS 대체본을 같은 출처에서 내려준다.
1. `npm i pdfjs-dist@x.y.z --save-exact` (버전은 `^` 없이 고정)
2. `npm run pdfjs:copy` → `public/pdfjs/` 다시 복사 + `manifest.json`(버전·해시) 갱신
3. `npm run test:webconvert-browser` — 버전·해시가 어긋나면 `pdfjs-assets.test.ts`가 실패
4. 두 변경(package·public/pdfjs)을 같은 커밋에

worker와 본체 버전이 다르면 PDF가 열리지 않는다. 라이선스: pdf.js Apache-2.0(`public/pdfjs/LICENSE`), cmaps Adobe BSD(`cmaps/LICENSE`), 표준 글꼴 Foxit·Liberation(`standard_fonts/LICENSE_*`), 해독기(`wasm/LICENSE_*`).
