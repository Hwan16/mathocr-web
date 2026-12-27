// 앱(Python) 조립 결과와 웹 조립 결과를 zip 항목 단위로 자르지 않고 비교하는 도구 — 시험 전용(hwpx.test.ts·
// scripts/hwpx-parity-big.ts). 앱 쪽 기록은 부모 repo `python tools/hwpx_web_parity.py small|big`이 만든다.

import { createHash } from "node:crypto";

import { unzipSync } from "fflate";

import type { Element, Problem } from "./types.ts";

/** 기록 JSON의 요소 — 그림은 바이트 대신 그림 id */
type RecordedElement =
  | Exclude<Element, { type: "image" } | { type: "box" } | { type: "table" }>
  | { type: "image"; image: string; width?: number | null; height?: number | null }
  | { type: "box"; kind?: string; elements: RecordedElement[] }
  | { type: "table"; rows: RecordedElement[][][] };

export interface RecordedProblem extends Omit<Problem, "elements" | "choices" | "solutionElements"> {
  elements: RecordedElement[];
  choices: Array<{ label: string; elements: RecordedElement[] }>;
  solutionElements: RecordedElement[];
}

export interface RecordedEntry {
  name: string;
  /** zip 압축 방식: 0=압축 없음, 8=deflate */
  method: number;
  size: number;
  sha256: string;
  /** true면 글자 항목(XML 등) — 전문이 blobs[sha256]에 있다 */
  text?: boolean;
}

export interface RecordedCase {
  name: string;
  problems: RecordedProblem[];
  entries?: RecordedEntry[];
  /** 앱 조립기 자체가 실패한 입력이면 그 오류 */
  error?: string;
}

export type ImageTable = Record<string, { b64?: string; path?: string }>;

export function sha256(b: Uint8Array): string {
  return createHash("sha256").update(b).digest("hex");
}

/** 기록된 문제 → 조립기 입력(그림 id → 바이트) */
export function toProblems(recorded: RecordedProblem[], loadImage: (id: string) => Uint8Array): Problem[] {
  const el = (e: RecordedElement): Element => {
    if (e.type === "image") return { type: "image", data: loadImage(e.image), width: e.width, height: e.height };
    if (e.type === "box") return { type: "box", kind: e.kind, elements: e.elements.map(el) };
    if (e.type === "table") return { type: "table", rows: e.rows.map((r) => r.map((c) => c.map(el))) };
    return e;
  };
  return recorded.map((p) => ({
    ...p,
    elements: p.elements.map(el),
    choices: p.choices.map((c) => ({ label: c.label, elements: c.elements.map(el) })),
    solutionElements: p.solutionElements.map(el),
  }));
}

/** zip의 중앙 디렉터리에서 항목 이름·압축 방식(순서대로) */
export function zipDirectory(zip: Uint8Array): Array<{ name: string; method: number }> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocd = zip.length - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("zip 끝 기록이 없습니다");
  const count = view.getUint16(eocd + 10, true);
  let o = view.getUint32(eocd + 16, true);
  const out: Array<{ name: string; method: number }> = [];
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(o, true) !== 0x02014b50) throw new Error("zip 중앙 디렉터리가 이상합니다");
    const method = view.getUint16(o + 10, true);
    const nameLen = view.getUint16(o + 28, true);
    const extraLen = view.getUint16(o + 30, true);
    const commentLen = view.getUint16(o + 32, true);
    out.push({ name: dec.decode(zip.subarray(o + 46, o + 46 + nameLen)), method });
    o += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** 첫 차이 위치 앞뒤를 보여 준다 */
function firstDiff(expected: string, actual: string): string {
  let i = 0;
  while (i < expected.length && i < actual.length && expected[i] === actual[i]) i++;
  const from = Math.max(0, i - 160);
  return `위치 ${i} (앱 ${expected.length}자 / 웹 ${actual.length}자)\n  앱: …${expected.slice(from, i + 160)}…\n  웹: …${actual.slice(from, i + 160)}…`;
}

/** 앱 기록과 웹 결과(.hwpx 바이트)를 비교해 다른 점 목록(같으면 빈 목록).
 *  항목 목록·순서·압축 방식·크기·SHA-256을 모두 보고, 글자 항목은 다르면 첫 차이를 보여 준다. */
export function compareEntries(
  expected: RecordedEntry[],
  zip: Uint8Array,
  blob: (sha: string) => string,
): string[] {
  const diffs: string[] = [];
  const dir = zipDirectory(zip);
  const files = unzipSync(zip);
  const expNames = expected.map((e) => e.name).join(", ");
  const gotNames = dir.map((e) => e.name).join(", ");
  if (expNames !== gotNames) diffs.push(`항목 목록·순서가 다름\n  앱: ${expNames}\n  웹: ${gotNames}`);
  const dec = new TextDecoder("utf-8", { fatal: true });
  for (const e of expected) {
    const got = files[e.name];
    if (!got) continue;
    const method = dir.find((d) => d.name === e.name)?.method;
    if (method !== e.method) diffs.push(`${e.name}: 압축 방식 앱 ${e.method} / 웹 ${method}`);
    const gotSha = sha256(got);
    if (gotSha === e.sha256 && got.length === e.size) continue;
    if (e.text) diffs.push(`${e.name}: 내용이 다름 — ${firstDiff(blob(e.sha256), dec.decode(got))}`);
    else diffs.push(`${e.name}: 바이트가 다름(앱 ${e.size}B ${e.sha256.slice(0, 12)} / 웹 ${got.length}B ${gotSha.slice(0, 12)})`);
  }
  return diffs;
}
