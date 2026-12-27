// 박스 다듬기 py·ts 대조 — 실행: npm run test:webconvert-browser
// 정답 fixture는 부모 repo `tools/web_convert_parity/make_layout_parity.py`가 앱
// `src/layout_analyzer.analyze_page_server`(가짜 서버 클라이언트)를 직접 돌려 만든 것.
// 로컬 실제 PDF 대조: WEB_CONVERT_LAYOUT_EXTRA=<--pdf 로 만든 json> 을 주면 함께 돈다(커밋 금지 재료).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { unzlibSync } from "fflate";
import {
  colInkProfile,
  computeSendSize,
  growEdge,
  inkFromRgba,
  lumaFromRgb,
  refineDetectedPage,
  rowInkProfile,
  type InkImage,
  type PxBox,
} from "./layout-refine.ts";
import { pyInt, pyRound, pySlice } from "./py-math.ts";

interface Fixture {
  pages: { id: string; width: number; height: number; rgb: string }[];
  cases: {
    name: string;
    page: string;
    response: unknown;
    sendSize: [number, number] | null;
    expected: { label: string; box: PxBox; figures: PxBox[] }[];
  }[];
  luma?: { rgb: string; l: string };
  profiles?: { page: string; items: { kind: "row" | "col"; a: number; b: number; bits: string }[] };
  grow?: { rows: string; start: number; limit: number; dir: 1 | -1; gap: number; out: number }[];
}

const b64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));

function loadFixture(path: string): Fixture {
  return JSON.parse(readFileSync(path, "utf-8")) as Fixture;
}

function decodePages(fx: Fixture): Map<string, { width: number; height: number; rgb: Uint8Array; ink: InkImage }> {
  const map = new Map();
  for (const p of fx.pages) {
    const rgb = unzlibSync(b64(p.rgb));
    assert.equal(rgb.length, p.width * p.height * 3, `${p.id} 픽셀 수`);
    map.set(p.id, { width: p.width, height: p.height, rgb, ink: inkFromRgba(rgb, p.width, p.height, 3) });
  }
  return map;
}

const TOL = 1; // 설계서 §1-1 조각 3: ±1px

function compareCases(fx: Fixture): { cases: number; boxes: number; exact: number; maxDiff: number } {
  const pages = decodePages(fx);
  let boxes = 0;
  let exact = 0;
  let maxDiff = 0;
  for (const c of fx.cases) {
    const page = pages.get(c.page);
    assert.ok(page, `${c.name}: 쪽 없음`);
    const send = computeSendSize(page.width, page.height);
    if (c.sendSize) {
      assert.deepEqual([send.width, send.height], c.sendSize, `${c.name}: 전송 크기`);
    }
    const got = refineDetectedPage({
      response: c.response,
      width: page.width,
      height: page.height,
      rgba: page.rgb,
      channels: 3,
    });
    assert.equal(got.length, c.expected.length, `${c.name}: 문제 수`);
    got.forEach((g, i) => {
      const e = c.expected[i];
      assert.equal(g.label, e.label, `${c.name}#${i}: 라벨`);
      assert.equal(g.figures.length, e.figures.length, `${c.name}#${i}: 그림 수`);
      const pairs: [PxBox, PxBox][] = [[g.box, e.box], ...g.figures.map((f, k) => [f, e.figures[k]] as [PxBox, PxBox])];
      for (const [gb, eb] of pairs) {
        boxes++;
        const d = Math.max(...gb.map((v, k) => Math.abs(v - eb[k])));
        maxDiff = Math.max(maxDiff, d);
        if (d < 1e-9) exact++;
        assert.ok(d <= TOL, `${c.name}#${i}: ${JSON.stringify(gb)} vs 앱 ${JSON.stringify(eb)}`);
      }
    });
  }
  return { cases: fx.cases.length, boxes, exact, maxDiff };
}

const FIXTURE = new URL("./layout-refine.parity.json", import.meta.url);

test("파이썬 round(짝수 쪽)·Pillow 꼭짓점 반올림·코드 포인트 자르기", () => {
  assert.equal(pyRound(620.5), 620);
  assert.equal(pyRound(621.5), 622);
  assert.equal(pyRound(-0.5), 0);
  assert.equal(pyRound(-1.5), -2);
  assert.equal(pyRound(2.4999999999999996), 2);
  assert.equal(pyRound(1240.5000000000002), 1241);
  assert.equal(pyInt(2.9), 2);
  assert.equal(pyInt(-2.9), -2);
  assert.equal(pySlice("서술형 12번 문제의 아주 긴 라벨 텍스트입니다", 5), "서술형 1");
  assert.equal(pySlice("😀😀😀", 2), "😀😀");
});

test("전송 크기 — 긴 변 2400 초과만 축소", () => {
  assert.deepEqual(computeSendSize(1241, 1754), { scale: 1, width: 1241, height: 1754 });
  const big = computeSendSize(1754, 2481);
  assert.equal(big.height, 2400);
  assert.equal(big.width, 1697);
});

test("밝기 변환(Pillow convert L) 대조", () => {
  const fx = loadFixture(fileURLToPath(FIXTURE));
  assert.ok(fx.luma);
  const rgb = b64(fx.luma.rgb);
  const want = b64(fx.luma.l);
  const got = lumaFromRgb(rgb, want.length, 3);
  assert.deepEqual(Array.from(got), Array.from(want));
});

test("잉크 프로파일(Pillow BOX 축소) 대조", () => {
  const fx = loadFixture(fileURLToPath(FIXTURE));
  assert.ok(fx.profiles);
  const page = decodePages({ ...fx, pages: fx.pages.filter((p) => p.id === fx.profiles!.page) }).get(fx.profiles.page)!;
  for (const it of fx.profiles.items) {
    const prof = it.kind === "row" ? rowInkProfile(page.ink, it.a, it.b) : colInkProfile(page.ink, it.a, it.b);
    assert.equal(prof.map((v) => (v ? "1" : "0")).join(""), it.bits, `${it.kind}(${it.a}, ${it.b})`);
  }
});

test("경계 늘리기(_grow_edge) 대조", () => {
  const fx = loadFixture(fileURLToPath(FIXTURE));
  assert.ok(fx.grow && fx.grow.length > 100);
  for (const g of fx.grow) {
    const rows = Array.from(g.rows, (ch) => ch === "1");
    assert.equal(growEdge(rows, g.start, g.limit, g.dir, g.gap), g.out, JSON.stringify({ ...g, rows: g.rows.length }));
  }
});

test("박스 다듬기 py·ts 대조(합성 쪽 그림 + 합성 box_2d 응답)", () => {
  const fx = loadFixture(fileURLToPath(FIXTURE));
  const r = compareCases(fx);
  assert.ok(r.cases >= 50 && r.boxes >= 300, `사례가 너무 적음: ${JSON.stringify(r)}`);
  console.log(`  박스 다듬기 대조: 사례 ${r.cases}개 · 박스 ${r.boxes}개 · 정확히 같음 ${r.exact}개 · 최대 차 ${r.maxDiff}px`);
});

test("박스 다듬기 py·ts 대조(로컬 실제 PDF — WEB_CONVERT_LAYOUT_EXTRA)", (t) => {
  const extra = process.env.WEB_CONVERT_LAYOUT_EXTRA;
  if (!extra || !existsSync(extra)) {
    t.skip("WEB_CONVERT_LAYOUT_EXTRA 없음");
    return;
  }
  const r = compareCases(loadFixture(extra));
  console.log(`  로컬 실제 쪽 대조: 사례 ${r.cases}개 · 박스 ${r.boxes}개 · 정확히 같음 ${r.exact}개 · 최대 차 ${r.maxDiff}px`);
});
