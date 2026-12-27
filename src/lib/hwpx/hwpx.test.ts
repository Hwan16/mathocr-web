import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { unzipSync } from "fflate";

import { readImageInfo } from "./image-info.ts";
import {
  type ImageTable,
  type RecordedCase,
  compareEntries,
  sha256,
  toProblems,
  zipDirectory,
} from "./parity.ts";
import { TEMPLATE_SHA256, templateFile } from "./template.ts";
import { buildHwpx } from "./writer.ts";

// 앱 조립기(부모 repo src/hwpx_writer.py)가 실제 AI 결과로 만든 문서의 zip 항목 전부 — 부모 repo
// `python tools/hwpx_web_parity.py small --web <web 폴더>`로 다시 만든다.
const parity = JSON.parse(readFileSync(new URL("./hwpx.parity.json", import.meta.url), "utf8")) as {
  now: string;
  images: ImageTable;
  blobs: Record<string, string>;
  cases: RecordedCase[];
};

const images = new Map<string, Uint8Array>();
const loadImage = (id: string) => {
  let v = images.get(id);
  if (!v) {
    v = new Uint8Array(Buffer.from(parity.images[id].b64!, "base64"));
    images.set(id, v);
  }
  return v;
};
const now = new Date(parity.now);

for (const c of parity.cases) {
  test(`앱과 같은 HWPX — ${c.name} (${c.problems.length}문제)`, () => {
    const zip = buildHwpx(toProblems(c.problems, loadImage), { now });
    const diffs = compareEntries(c.entries!, zip, (sha) => parity.blobs[sha]);
    assert.equal(diffs.length, 0, diffs.join("\n\n"));
  });
}

test("HWPX 패키지 규칙 — mimetype이 맨 앞·압축 없음·여분 필드 없음, 그림은 압축 없음", () => {
  const c = parity.cases.find((x) => x.entries!.some((e) => e.name.startsWith("BinData/")))!;
  const zip = buildHwpx(toProblems(c.problems, loadImage), { now });
  const dir = zipDirectory(zip);
  assert.equal(dir[0].name, "mimetype");
  assert.equal(dir[0].method, 0);
  // 첫 지역 머리(30바이트) + 이름 8바이트 바로 뒤에 내용이 와야 한다(여분 필드 0)
  assert.equal(new TextDecoder().decode(zip.subarray(38, 38 + 19)), "application/hwp+zip");
  for (const e of dir.filter((d) => d.name.startsWith("BinData/"))) assert.equal(e.method, 0, e.name);
});

test("고정 틀이 앱 assets/hwpx_template와 같은 바이트", () => {
  for (const [name, hash] of Object.entries(TEMPLATE_SHA256)) assert.equal(sha256(templateFile(name)), hash, name);
});

test("날짜를 안 넘기면 지금 시각(UTC)이 content.hpf에 들어간다", () => {
  const before = Date.now();
  const zip = buildHwpx([{ number: 1, elements: [{ type: "text", content: "가" }] }]);
  const hpf = new TextDecoder().decode(unzipSync(zip)["Contents/content.hpf"]);
  const stamp = /CreatedDate" content="text">([^<]+)</.exec(hpf)![1];
  assert.match(stamp, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.ok(Math.abs(Date.parse(stamp) - before) < 5000);
});

test("받지 않는 그림 형식은 분명한 오류", () => {
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  assert.throws(() => readImageInfo(webp), /PNG·JPEG·GIF·BMP/);
  assert.throws(
    () => buildHwpx([{ number: 1, elements: [{ type: "image", data: webp }] }]),
    /PNG·JPEG·GIF·BMP/,
  );
});
