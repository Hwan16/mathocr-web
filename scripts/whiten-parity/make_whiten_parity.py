"""웹 변환 — 그림 배경 하얗게(whiten.ts)의 py·ts 대조 재료 생성.

앱의 실제 함수 `src/figure_cleanup.py` 의 `whiten_figure_png` 를 그대로 불러 정답을 만든다(앱 코드를 복사하지 않는다).

표본(전부 공개 모의고사 — 이 저장소는 공개라 학교 내신·사용자 사진은 쓰지 않는다):
  · 'pdf'   : 2026 모평 문제지 PDF 에서 그림 한 장씩을 100dpi 로 자른 것(선 그림·음영·표·삽화) — 스캔형·흰 배경.
  · 'photo' : 같은 그림을 '사진으로 찍은 시험지'처럼 열화시킨 것(누런 종이 색, 한쪽이 어두운 조명, 그림자 띠,
              흐림, 잡음, JPEG 흔적). 회색 배경에서 배경이 하얗게 되는지 보는 표본.
  · 'edge'  : 아주 가늘고 긴 그림(2000×40) 등 모양이 극단인 그림.
  + 'stages': 배경 추정(축소 → 최댓값 필터 → 흐림 → 확대)을 크기별로 정확히 맞는지 보는 L 이미지(전부 비트 단위 대조).

입력·정답은 RGB 화소를 zlib 으로 눌러 base64 로 적는다(crop.parity.json 과 같은 방식).

실행(웹 repo 루트에서, 앱 파이썬 환경 — Pillow·pypdfium2·numpy):
    python scripts/whiten-parity/make_whiten_parity.py \
        --app <부모 repo 루트(src/figure_cleanup.py 가 있는 곳)> \
        --samples <부모 repo>/samples \
        --out src/lib/web-convert/browser/whiten.parity.json

로컬 전용 — 실제 시험지 사진에서 자른 그림으로 대조(⚠️ 결과 JSON 을 커밋하지 않는다):
    python scripts/whiten-parity/make_whiten_parity.py --app <부모 repo> \
        --extra-dir <그림 PNG 폴더> --extra-out tmp/whiten-extra.json
    WEB_CONVERT_WHITEN_EXTRA=tmp/whiten-extra.json npm run test:webconvert-browser
"""
from __future__ import annotations

import argparse
import base64
import io
import json
import random
import sys
import zlib
from pathlib import Path

import numpy as np
import pypdfium2 as pdfium
from PIL import Image, ImageFilter, ImageOps

# 그림을 그리는 해상도(dpi). 앱은 300dpi 로 자르지만 재료를 작게 두려고 100dpi 로 — 알고리즘이 가로·세로 256 으로
# 줄여 배경을 구하므로 대조에는 충분하다(긴 변이 256 을 넘어 축소 길을 타고, 작은 그림은 넘지 않아 안 타는 길도 본다).
FIG_DPI = 100

# (id, PDF(samples 기준), 쪽(0부터), 상자(pt: 왼쪽·위·오른쪽·아래), 설명)
FIGURES = [
    ("hex-pentagons", "2026_03_고1_모평/문제지.pdf", 10, [69.2, 232.9, 291.2, 380.3], "선 그림(육각형·오각형)"),
    ("graph-shade", "2026_03_고1_모평/문제지.pdf", 10, [310.5, 295.1, 532.5, 449.7], "그래프 + 회색 음영"),
    ("triangle", "2026_03_고1_모평/문제지.pdf", 1, [69.2, 171.4, 291.2, 273.9], "선 그림(삼각형)"),
    ("scatter-grid", "2026_03_고1_모평/문제지.pdf", 2, [310.5, 154.2, 532.5, 296.9], "산점도 격자(가는 선 많음)"),
    ("tablet-hands", "2026_03_고1_모평/문제지.pdf", 4, [69.2, 154.2, 291.2, 274.4], "삽화(태블릿을 든 손 — 사진 같은 그림)"),
    ("hexagon-shade", "2026_03_고1_모평/문제지.pdf", 5, [310.5, 165.9, 532.5, 286.6], "선 그림 + 회색 음영"),
    ("small-square", "2026_03_고1_모평/문제지.pdf", 7, [93.3, 169.1, 167.3, 240.6], "작은 그림(한 변 120 안팎 — 다운스케일 없는 길)"),
    ("square-fold", "2026_03_고1_모평/문제지.pdf", 7, [93.3, 263.5, 167.3, 334.9], "작은 그림 + 음영"),
    ("parabolas", "2026_03_고1_모평/문제지.pdf", 7, [310.5, 244.7, 532.5, 396.6], "그래프(곡선)"),
    ("trapezoid-shade", "2026_06_고1_모평/문제지.pdf", 6, [501.1, 359.6, 686.6, 519.5], "도형 + 회색 음영(A3 쪽)"),
    ("semicircle-shade", "2026_06_고2_모평/문제지.pdf", 10, [441.7, 284.8, 750.4, 479.1], "원 + 회색 음영"),
    ("table-gray-head", "2026_06_고2_모평/문제지.pdf", 1, [116.4, 194.8, 393.3, 309.3], "표(회색 머리줄, 가는 줄)"),
    ("graph-two-shades", "2026_06_고2_모평/문제지.pdf", 5, [474.7, 301.4, 717.4, 517.3], "그래프 + 진한 음영 2곳"),
    ("circles-tangent", "2026_06_고2_모평/문제지.pdf", 6, [465.1, 264.1, 727.0, 411.7], "원 두 개 선 그림"),
    ("cards-dark", "2026_06_고3_모평/문제지.pdf", 10, [462.0, 513.8, 739.8, 576.8], "카드(진한 회색 면 + 흰 면)"),
    ("vectors", "2026_06_고3_모평/문제지.pdf", 18, [110.0, 287.0, 394.4, 410.0], "벡터 화살표 선 그림"),
    ("triangle-clipped", "2026_09_고2_모평/문제지.pdf", 4, [132.8, 258.8, 362.4, 345.2], "가로로 긴 선 그림(라벨이 잘림)"),
    ("graph-sine-shade", "2026_09_고2_모평/문제지.pdf", 5, [463.4, 384.9, 718.1, 518.7], "곡선 + 회색 음영"),
    ("bag-illustration", "2026_09_고3_모평/문제지.pdf", 11, [548.9, 307.0, 651.5, 418.0], "삽화(주머니 — 그러데이션 있는 사진 같은 그림)"),
    ("cylinder", "2026_09_고3_모평/문제지.pdf", 17, [500.6, 252.7, 699.8, 437.5], "입체(원기둥, 점선)"),
    ("sphere-shading", "2026_09_고3_모평/문제지.pdf", 18, [511.7, 379.2, 688.7, 556.2], "입체(구 — 부드러운 회색 그러데이션)"),
]

# 사진처럼 열화시킬 그림 → (그림 id, 배율, 종이 색 RGB, 조명 기울기(가로, 세로), 그림자 띠, 흐림, 잡음 σ, JPEG 품질, 시드)
# 잡음은 밝기에만(세 채널이 같이 흔들림) 줘서 실제 카메라처럼 하고, 재료가 커지지 않게 한다.
PHOTOS = [
    ("hex-pentagons", 1.0, (236, 226, 196), (0.30, 0.12), 0.30, 0.8, 2.0, 80, 11),   # 누런 종이
    ("scatter-grid", 1.0, (222, 220, 214), (0.12, 0.35), 0.25, 0.7, 1.5, 85, 12),    # 회색 종이
    ("graph-shade", 1.0, (214, 214, 214), (0.45, 0.05), 0.35, 0.9, 2.0, 80, 13),     # 한쪽이 어두운 회색
    ("cylinder", 1.0, (228, 224, 208), (0.20, 0.25), 0.40, 0.6, 1.5, 85, 14),
    ("tablet-hands", 1.0, (226, 224, 220), (0.25, 0.30), 0.30, 0.8, 1.5, 85, 15),    # 삽화(사진 같은 그림)를 사진으로
    ("sphere-shading", 1.0, (230, 228, 222), (0.40, 0.15), 0.30, 0.8, 1.5, 85, 16),  # 그러데이션 그림 + 조명 기울기
]

# 배경 추정 단계 대조용 L 이미지 크기
STAGE_SIZES = [(1, 1), (2, 2), (3, 3), (5, 40), (40, 5), (22, 22), (23, 23), (37, 23), (257, 100),
               (301, 199), (479, 324), (1000, 40), (2000, 40), (40, 2000)]


def _sub(plane: np.ndarray) -> np.ndarray:
    """가로 차분(mod 256) — PNG 'Sub' 필터. 되돌리기는 줄마다 누적합(mod 256)."""
    p = plane.astype(np.int16)
    d = p.copy()
    d[:, 1:] = p[:, 1:] - p[:, :-1]
    return (d & 255).astype(np.uint8)


def pack_rgb(arr: np.ndarray) -> str:
    """RGB(H×W×3) → 초록 · (빨강−초록) · (파랑−초록) 세 평면을 각각 가로 차분해 zlib 로. 재료를 작게 두려는 것."""
    g = arr[..., 1].astype(np.int16)
    planes = [g, (arr[..., 0].astype(np.int16) - g) & 255, (arr[..., 2].astype(np.int16) - g) & 255]
    raw = b"".join(_sub(p.astype(np.uint8)).tobytes() for p in planes)
    return base64.b64encode(zlib.compress(raw, 9)).decode()


def pack_gray(arr: np.ndarray) -> str:
    """L(H×W) → 가로 차분 + zlib."""
    return base64.b64encode(zlib.compress(_sub(arr).tobytes(), 9)).decode()


def render_figure(samples: Path, pdf: str, page_index: int, box: list[float], dpi: int = FIG_DPI) -> Image.Image:
    """앱 PDF 그림 크롭과 같은 모양: 상자 + 4pt 여백을 그린다."""
    doc = pdfium.PdfDocument(str(samples / pdf))
    page = doc[page_index]
    width, height = page.get_size()
    pad = 4
    clip = (max(0, box[0] - pad), max(0, box[1] - pad), min(width, box[2] + pad), min(height, box[3] + pad))
    img = page.render(scale=dpi / 72, crop=(clip[0], height - clip[3], width - clip[2], clip[1])).to_pil()
    return img.convert("RGB")


def photoize(img: Image.Image, scale: float, paper, light, band, blur, sigma, jpeg_q, seed) -> Image.Image:
    """흰 바탕 그림을 '사진으로 찍은 시험지'처럼 만든다(결정적: 시드 고정)."""
    if scale != 1.0:
        img = img.resize((max(1, round(img.width * scale)), max(1, round(img.height * scale))), Image.LANCZOS)
    if blur > 0:
        img = img.filter(ImageFilter.GaussianBlur(blur))
    a = np.asarray(img, dtype=np.float32) / 255.0
    h, w = a.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    # 조명: 가로·세로로 어두워지는 기울기 + 가장자리 어두워짐(비네팅)
    lighting = 1.0 - light[0] * (xx / max(w - 1, 1)) - light[1] * (yy / max(h - 1, 1))
    cx, cy = (w - 1) / 2, (h - 1) / 2
    vignette = 1.0 - 0.18 * (((xx - cx) / max(cx, 1)) ** 2 + ((yy - cy) / max(cy, 1)) ** 2) / 2
    # 그림자 띠: 비스듬한 부드러운 어두운 띠
    d = (xx * 0.6 + yy * 0.8) - (0.55 * (w * 0.6 + h * 0.8))
    shadow = 1.0 - band * np.exp(-(d / (0.12 * max(w, h))) ** 2)
    tint = np.asarray(paper, dtype=np.float32) / 255.0
    out = a * tint[None, None, :] * (lighting * vignette * shadow)[:, :, None]
    rng = np.random.default_rng(seed)
    out = out * 255.0 + rng.normal(0.0, sigma, size=(h, w, 1)).astype(np.float32)  # 밝기 잡음(세 채널 같이)
    im = Image.fromarray(np.clip(np.rint(out), 0, 255).astype(np.uint8), "RGB")
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=jpeg_q)
    return Image.open(io.BytesIO(buf.getvalue())).convert("RGB")


def edge_cases() -> list[tuple[str, str, Image.Image]]:
    """모양이 극단인 그림 — 시험지 한 줄·가는 막대 등(합성)."""
    out: list[tuple[str, str, Image.Image]] = []
    # 가로 2000 × 세로 40: 흰 바탕에 선·글자 같은 덩어리 몇 개
    wide = Image.new("RGB", (2000, 40), (255, 255, 255))
    px = wide.load()
    rnd = random.Random(5)
    for _ in range(60):
        x0 = rnd.randrange(0, 1990)
        for x in range(x0, min(2000, x0 + rnd.randint(2, 9))):
            for y in range(rnd.randint(8, 20), rnd.randint(22, 34)):
                px[x, y] = (30, 30, 30)
    out.append(("edge-wide-2000x40", "edge", wide))
    # 같은 모양을 회색 종이 위에
    gray = wide.point(lambda v: int(v * 0.72))
    out.append(("edge-wide-gray", "edge", gray))
    # 세로로 아주 긴 그림
    out.append(("edge-tall-40x1200", "edge", ImageOps.mirror(wide.rotate(90, expand=True).crop((0, 0, 40, 1200)))))
    return out


def make_stage_gray(w: int, h: int, rnd: random.Random) -> Image.Image:
    """블록·그러데이션이 섞인 L 이미지(잡음 없음 — 압축이 잘 된다)."""
    im = Image.new("L", (w, h), 200)
    px = im.load()
    for y in range(h):
        for x in range(w):
            px[x, y] = max(0, min(255, 150 + int(80 * x / max(w, 1)) - int(40 * y / max(h, 1))))
    for _ in range(max(2, w * h // 4000)):
        x0, y0 = rnd.randrange(w), rnd.randrange(h)
        x1, y1 = min(w, x0 + rnd.randint(1, max(2, w // 4))), min(h, y0 + rnd.randint(1, max(2, h // 4)))
        v = rnd.choice([0, 20, 60, 255])
        for y in range(y0, y1):
            for x in range(x0, x1):
                px[x, y] = v
    return im


def run_case(fc, cid: str, kind: str, note: str, img: Image.Image) -> dict:
    """그림 한 장을 앱 함수에 통과시켜 입력·정답을 한 묶음으로."""
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    out_png = fc.whiten_figure_png(buf.getvalue())
    out = Image.open(io.BytesIO(out_png)).convert("RGB")
    assert out.size == img.size, (cid, out.size, img.size)
    return {
        "id": cid, "kind": kind, "note": note, "width": img.width, "height": img.height,
        "input": pack_rgb(np.asarray(img, dtype=np.uint8)), "expected": pack_rgb(np.asarray(out, dtype=np.uint8)),
    }


def meta() -> dict:
    import PIL
    return {
        "generator": "scripts/whiten-parity/make_whiten_parity.py",
        "pillow": PIL.__version__,
        "note": "입력·정답 모두 RGB 화소(가로 차분·평면 분리 후 zlib+base64). 정답 = 앱 figure_cleanup.whiten_figure_png 의 결과.",
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--app", required=True, help="부모 repo 루트(src/figure_cleanup.py 가 있는 곳)")
    ap.add_argument("--samples", help="공개 모의고사 PDF 폴더(samples) — --out 을 만들 때 필요")
    ap.add_argument("--out", help="커밋하는 대조 재료(공개 표본만)")
    ap.add_argument("--extra-dir", help="[로컬 전용·커밋 금지] 실제 시험지 그림 PNG 폴더 — 같은 방식으로 정답을 만든다")
    ap.add_argument("--extra-out", help="--extra-dir 결과를 쓸 JSON(whiten.test.ts 가 WEB_CONVERT_WHITEN_EXTRA 로 읽는다)")
    args = ap.parse_args()
    sys.path.insert(0, str(Path(args.app).resolve()))
    from src import figure_cleanup as fc  # noqa: E402 — 앱 원본

    if args.extra_dir:
        if not args.extra_out:
            ap.error("--extra-dir 에는 --extra-out 이 필요하다")
        extra = [run_case(fc, p.stem, "extra", "로컬 실제 그림", Image.open(p).convert("RGB"))
                 for p in sorted(Path(args.extra_dir).glob("*.png"))]
        Path(args.extra_out).write_text(json.dumps({"meta": meta(), "cases": extra, "stages": []}, separators=(",", ":")), encoding="utf-8")
        print(f"extra cases={len(extra)} -> {args.extra_out}")
    if not args.out:
        return
    if not args.samples:
        ap.error("--out 에는 --samples 가 필요하다")

    samples = Path(args.samples)
    inputs: list[tuple[str, str, str, Image.Image]] = []  # (id, kind, 설명, 그림)
    base: dict[str, Image.Image] = {}
    for fid, pdf, page, box, note in FIGURES:
        img = render_figure(samples, pdf, page, box)
        base[fid] = img
        inputs.append((fid, "pdf", note, img))
    for fid, scale, paper, light, band, blur, sigma, q, seed in PHOTOS:
        inputs.append((f"photo-{fid}", "photo", f"{fid}를 사진처럼(종이 {paper}, 조명 {light}, 그림자 {band}, JPEG q{q})",
                       photoize(base[fid], scale, paper, light, band, blur, sigma, q, seed)))
    for cid, kind, img in edge_cases():
        inputs.append((cid, kind, "모양이 극단인 합성 그림", img))

    cases = [run_case(fc, cid, kind, note, img) for cid, kind, note, img in inputs]

    rnd = random.Random(7)
    stages = []
    for w, h in STAGE_SIZES:
        gray = make_stage_gray(w, h, rnd)
        bg = fc._estimate_background(gray)
        stages.append({"width": w, "height": h, "gray": pack_gray(np.asarray(gray, dtype=np.uint8)),
                       "bg": pack_gray(np.asarray(bg, dtype=np.uint8))})

    data = {"meta": meta(), "cases": cases, "stages": stages}
    Path(args.out).write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    size = Path(args.out).stat().st_size
    print(f"cases={len(cases)} stages={len(stages)} bytes={size:,}")


if __name__ == "__main__":
    main()
