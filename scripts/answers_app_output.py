"""웹 변환 '정답 입력'이 한글 파일에 넣는 정답(미주)이 앱과 같은지 대조할 재료를 **앱 코드로** 만든다.

앱 규칙(src/gui/region_panel.py·converter_worker.py)을 그대로 따른다:
  객관식 — answer=글자, answer_mode="multiple_choice"
  주관식 — answer=글자, answer_mode="short_answer"
  수식   — parse_formula(글자) → answer=result.source, answer_latex=result.latex, answer_mode="short_answer"
  정답 없음 — answer=None, answer_mode="auto"
문제는 기록된 AI 응답 원문(parse-problem.parity.json 의 조립 재료 — AI·유료 호출 없음)을 앱 해석 경로
(tools/web_convert_parity/make_parse_parity.py)로 Problem 으로 만들고, 인식 실패 대체는 앱 converter_worker 의
_process_one_problem 을 그대로 부른다. 조립은 앱 HwpxWriter(tools/hwpx_web_parity.py 의 build)다.
앱 src/ 는 읽기만 한다.

앱 코드는 이 작업 사본에 없으므로(웹 repo 만 있다) 두 곳을 가리킨다.
  --app-root   앱 저장소 중 **수식 크기 계산기(src/hwp_eq_metrics.py)가 들어간** 최신 조립기를 가진 작업 사본
               (웹 조립기 src/lib/hwpx/ 가 따라가는 판 — 수식 sz·baseLine 을 0 이 아닌 값으로 채운다)
  --tools-root 대조 도구(tools/hwpx_web_parity.py, tools/web_convert_parity/make_parse_parity.py)가 있는 작업 사본
두 곳의 src·assets/hwpx_template·tools 를 읽기만 하고, 도구가 자기 위치로 앱 폴더를 찾기 때문에 임시 폴더에 복사해 쓴다.

    python -I scripts/answers_app_output.py --app-root <앱 저장소> --tools-root <도구 저장소> \
        --parity src/lib/web-convert/parse-problem.parity.json \
        --out src/lib/web-convert/browser/answers.app-output.json

결과(answers.app-output.json)는 시험 재료일 뿐 대조표(*.parity.json)가 아니다 — 웹 시험(answers-parity.test.ts)이
같은 입력(문제 원문 + 정답 칸)으로 웹 조립기를 돌려 zip 항목 전부가 같은지 비교한다.
앱 정답 규칙이나 조립 규칙을 고쳤으면 이 스크립트를 다시 돌려 재료를 갱신하고 웹 시험을 실행할 것.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

# 이 스크립트가 만든 임시 폴더 — 끝나면(오류로 멈춰도) 아래 맨 끝 try/finally 가 모두 지운다(12-26 출시 전 검수 B12).
# 앱 코드를 복사한 폴더·로그 폴더·합성 이미지 폴더가 실행할 때마다 임시 폴더에 쌓이던 것을 막는다. 출력 JSON 은 그대로다.
_TEMP_DIRS: list[Path] = []


def _mkdtemp(prefix: str) -> Path:
    path = Path(tempfile.mkdtemp(prefix=prefix))
    _TEMP_DIRS.append(path)
    return path


# 앱 모듈은 가져오는 순간 %LOCALAPPDATA%\MathOCR\debug_logs 에 로그 파일을 만든다 — 이 PC 의 실제 앱 로그를 건드리지 않게
os.environ["LOCALAPPDATA"] = str(_mkdtemp("mathocr_answers_parity_"))


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")  # 한글 Windows 콘솔(cp949)에서 '—' 같은 글자로 멈추지 않게
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--app-root", required=True, help="앱 저장소 경로(수식 크기 계산기가 든 최신 src/hwpx_writer.py 가 있는 곳)")
    ap.add_argument("--tools-root", required=True, help="대조 도구(tools/hwpx_web_parity.py 등)가 있는 저장소 경로")
    ap.add_argument("--parity", required=True, help="parse-problem.parity.json (기록된 AI 응답 원문의 출처)")
    ap.add_argument("--out", required=True, help="결과 JSON")
    args = ap.parse_args()

    app, tools = Path(args.app_root).resolve(), Path(args.tools_root).resolve()
    assert (app / "src" / "hwp_eq_metrics.py").is_file(), "--app-root 에 수식 크기 계산기(src/hwp_eq_metrics.py)가 없다"
    stage = _mkdtemp("answers_parity_app_")
    shutil.copytree(app / "src", stage / "src", ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copytree(app / "assets" / "hwpx_template", stage / "assets" / "hwpx_template")
    (stage / "tools" / "web_convert_parity").mkdir(parents=True)
    shutil.copy(tools / "tools" / "hwpx_web_parity.py", stage / "tools" / "hwpx_web_parity.py")
    shutil.copy(tools / "tools" / "web_convert_parity" / "make_parse_parity.py",
                stage / "tools" / "web_convert_parity" / "make_parse_parity.py")
    root = stage
    sys.path.insert(0, str(root))
    sys.path.insert(0, str(root / "tools"))
    sys.path.insert(0, str(root / "tools" / "web_convert_parity"))

    import hwpx_web_parity as hp  # noqa: E402  (앱 조립 → zip 항목 기록, 고정 날짜)
    import make_parse_parity as mp  # noqa: E402  (앱 해석 경로·인식 실패 대체)
    from src.answer_formula import parse_formula  # noqa: E402

    parity = json.loads(Path(args.parity).read_text(encoding="utf-8"))
    # 기록 원문(공개 모의고사) — 조립 재료와 해석 재료에서 보기 있는 것·없는 것을 고른다.
    # 재료가 작게 유지되도록 짧고 표·박스가 없는 문제 중에서 앞쪽(기록 순서)을 쓴다.
    raws = [it["raw"] for case in parity["assembled"] for it in case["items"] if it["kind"] == "raw"]
    raws += [c["raw"] for c in parity["cases"] if c.get("raw")]
    with_choices: list[str] = []
    without_choices: list[str] = []
    for raw in raws:
        if len(raw) > 700 or '"table"' in raw or '"box"' in raw:
            continue
        p, _rec = mp.app_parse(mp.text_payload(raw))
        if p is None:
            continue
        bucket = with_choices if p.choices else without_choices
        if raw not in bucket:
            bucket.append(raw)
        if len(with_choices) >= 3 and len(without_choices) >= 4:
            break
    assert len(with_choices) >= 2 and len(without_choices) >= 3, "재료가 모자란다"

    tmp = _mkdtemp("answers_parity_img_")
    kit = hp.ImageKit(tmp, public=True)
    imgs = hp.Images(embed=True)
    blobs: dict[str, str] = {}

    def app_fields(entry: dict | None) -> dict:
        """앱 영역 칸이 갖는 값 — 이 값이 앱 Problem 의 answer·answer_latex·answer_mode 가 된다"""
        if not entry:
            return {"answer": None, "answerLatex": None, "answerMode": "auto"}
        kind, text = entry["kind"], entry["text"]
        if kind == "mc":
            return {"answer": text, "answerLatex": None, "answerMode": "multiple_choice"}
        if kind == "short":
            return {"answer": text, "answerLatex": None, "answerMode": "short_answer"}
        if kind == "formula":
            result = parse_formula(text)
            return {"answer": result.source, "answerLatex": result.latex, "answerMode": "short_answer"}
        raise ValueError(kind)

    def scenario(name: str, source: str, spec: list[dict]) -> dict:
        """spec 한 줄 = {raw 또는 failed(그림 크기), entry}. 앱 Problem 목록을 만들어 조립하고 항목을 기록한다."""
        items, problems = [], []
        for n, row in enumerate(spec, 1):
            fields = app_fields(row.get("entry"))
            item: dict = {"number": n, "entry": row.get("entry"), "app": fields}
            if "raw" in row:
                p, _rec = mp.app_parse(mp.text_payload(row["raw"]), n)
                assert p is not None
                p.answer = fields["answer"]
                p.answer_latex = fields["answerLatex"]
                p.answer_mode = fields["answerMode"]
                item.update({"kind": "raw", "raw": row["raw"]})
            else:
                path = kit.synth(f"fail_{name}_{n}.png", tuple(row["failed"]))
                p = mp.app_failed_problem(n, path, answer=fields["answer"], answer_latex=fields["answerLatex"],
                                          answer_mode=fields["answerMode"])
                item.update({"kind": "failed", "image": imgs.ref(path)})
            items.append(item)
            problems.append(p)
        data = hp.build(problems)
        return {"name": name, "source": source, "items": items, "entries": hp.entries_of(data, blobs), "bytes": len(data)}

    mc = [{"kind": "mc", "text": t} for t in ("1", "2", "3", "4", "5")]
    A, B = with_choices[0], with_choices[1]
    S1, S2, S3 = without_choices[0], without_choices[1], without_choices[2]

    scenarios = [
        scenario("정답없음_기준", "정답 기능 전과 같은 결과(정답 칸이 모두 비어 있다)",
                 [{"raw": A}, {"raw": S1}, {"failed": (600, 240)}]),
        scenario("객관식", "보기 있는 문제에 ①~⑤ 정답 · 보기 없는 문제에 번호 정답 · 무응답 하나",
                 [{"raw": A, "entry": mc[2]}, {"raw": B, "entry": mc[4]}, {"raw": S1, "entry": mc[0]}, {"raw": S2}]),
        scenario("주관식", "글자 정답(숫자·한글·XML 예약 글자·따옴표·긴 글) · 보기 있는 문제에 주관식",
                 [{"raw": S1, "entry": {"kind": "short", "text": "12"}},
                  {"raw": S2, "entry": {"kind": "short", "text": "x<3 이고 y>2 & z=\"가\""}},
                  {"raw": S3, "entry": {"kind": "short", "text": ("정답은 마흔두 개이다. " * 6).strip()}},   # 웹은 앞뒤 공백을 다듬는다(앱은 친 그대로) — 같은 입력만 대조
                  {"raw": A, "entry": {"kind": "short", "text": "7"}}]),
        scenario("수식", "분수·루트·지수·아래첨자·절댓값·기호 수식 정답(앱 수식 해석 결과 그대로)",
                 [{"raw": S1, "entry": {"kind": "formula", "text": "sqrt(2)"}},
                  {"raw": S2, "entry": {"kind": "formula", "text": "(1+sqrt(2))/3"}},
                  {"raw": S3, "entry": {"kind": "formula", "text": "x^2"}},
                  {"raw": A, "entry": {"kind": "formula", "text": "a_n + abs(x-1) <= pi"}},
                  {"raw": B, "entry": {"kind": "formula", "text": "1/2"}}]),
        scenario("세종류_섞음_실패사진", "객관식·주관식·수식·무응답이 섞이고, 인식 실패 대체(사진)에도 정답이 들어간 문서",
                 [{"raw": A, "entry": mc[3]},
                  {"raw": S1, "entry": {"kind": "short", "text": "3<x"}},
                  {"raw": S2, "entry": {"kind": "formula", "text": "sqrt(6)/4"}},
                  {"failed": (600, 240), "entry": mc[1]},
                  {"raw": S3},
                  {"failed": (500, 200), "entry": {"kind": "formula", "text": "3/4"}},
                  {"failed": (400, 160), "entry": {"kind": "short", "text": "없음"}},
                  {"failed": (300, 120)}]),
    ]

    out = {
        "generatedFrom": "scripts/answers_app_output.py — 앱 해석(make_parse_parity)·앱 인식 실패 대체·앱 HwpxWriter 로 만든 앱 출력",
        "now": hp.FIXED_NOW,
        "scenarios": scenarios,
        "images": imgs.table,
        "blobs": blobs,
    }
    Path(args.out).write_text(hp.dumps(out), encoding="utf-8")
    size = Path(args.out).stat().st_size
    print(f"wrote {args.out} — 시나리오 {len(scenarios)}건 · {size / 1024:.0f}KB")
    for s in scenarios:
        print(f"  {s['name']}: {len(s['items'])}문제 · zip 항목 {len(s['entries'])}개 · {s['bytes']}바이트")


if __name__ == "__main__":
    try:
        main()
    finally:
        # 앱 모듈이 로그 파일을 열어 둔 채일 수 있다(Windows) — 못 지운 것은 건너뛴다(임시 폴더라 OS 가 나중에 치운다)
        for _dir in _TEMP_DIRS:
            shutil.rmtree(_dir, ignore_errors=True)
