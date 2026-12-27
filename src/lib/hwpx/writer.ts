// HWPX(한글 문서, 국가표준 KS X 6101 공개 형식) 조립기 — 앱 `src/hwpx_writer.py`(HwpxWriter)를 줄 단위로 옮긴 것.
//
// 앱과 **같은 입력이면 같은 문서**를 만든다(zip 안 모든 항목의 내용이 한 글자도 다르지 않게). 같은지는
// hwpx.test.ts가 앱이 만든 결과(hwpx.parity.json — 부모 repo `python tools/hwpx_web_parity.py small`)와 자르지 않고
// 대조한다. **한쪽 규칙을 고치면 다른 쪽도 고치고 대조 시험을 다시 만들 것.**
//
// 한글이 저장하는 방식에서 실측으로 알아낸 규칙(부모 repo tools/hwpx_spike/README.md):
//   - 수식 크기(sz)·기준선(baseLine)은 eq-metrics.ts 가 한글이 수식을 그릴 때 내는 값을 똑같이 계산해 넣는다.
//     한글은 저장된 크기를 화면의 줄 배치에 그대로 쓰고 0이어도 다시 계산하지 않는다(0이면 화면에서 수식이 글자와
//     겹친다 — 2026-12-13 한글 화면 확인. PDF 내보내기는 다시 계산해서 이 문제가 가려져 있었다).
//   - 표 칸 높이 = 줄 높이(버림 환산) + 위아래 안 여백 282. mm 환산은 버림, 그림 크기만 반올림.
//   - 줄 배치 캐시(linesegarray)는 쓰지 않는다.
//   - 미주가 있을 때만 수식 글꼴 HYhwpEQ·번호 뒤 글자 '.', 없으면 HancomEQN·')'.
//
// 바깥에서는 index.ts 로 가져온다. 브라우저(웹 변환 조립, D-064)에서도 쓰므로 node 전용 모듈을 들이지 않는다.

import { zipSync, type Zippable } from "fflate";

import { ensureSpaceAfterComma, latexToHwp } from "../latex-to-hwp.ts";
import { measureEquation, type EqFontName } from "./eq-metrics.ts";
import { readImageInfo, type ImageExt } from "./image-info.ts";
import {
  BOGI_HALF_ROW_MM,
  BOGI_LABEL_TEXT,
  BOGI_LABEL_WIDTH_MM,
  BOGI_TABLE_SIDE_GAP_MM,
  COLUMN_WIDTH_MM,
  DISPLAY_EQ_MAX_MM,
  DISPLAY_EQ_SPLIT_MM,
  EMPTY_ENDNOTE_TEXT,
  PROBLEM_GAP_LINES,
  SOLUTION_GAP_LINES,
  TABLE_MAX_COL_WIDTH_MM,
  TABLE_ROW_HEIGHT_MM,
  TABLE_SIDE_GAP_MM,
  fitImageToColumn,
  formatAnswerForDisplay,
  formatPointEquation,
  hasEndnoteContent,
  isDisplayEquation,
  isMultipleChoiceProblem,
  lastEndnoteIndex,
  mergePointCoordinates,
  normalizeBoxSpacing,
  parsePointNotationSequence,
  splitInlineEquationOnCommas,
  trimLineBreaks,
  wrapDisplayEquation,
} from "./layout.ts";
import { templateFile } from "./template.ts";
import type { BuildHwpxOptions, Choice, Element, ImageElement, Problem, TableElement } from "./types.ts";

const HU_PER_MM = 7200 / 25.4; // 한글 단위(1/7200인치) — 1mm ≈ 283.46

// ── 글자 모양 번호(고정 틀 header.xml) ──
const CH_BODY = 0;
const CH_NOTE = 3;
const CH_NUMBER = 7;
const CH_WHITE = 8;
const CH_TINY = 9;
const CH_TITLE = 10;
const CH_BODY_BOLD = 11;
const CH_NOTE_BOLD = 12;

// ── 문단 모양 번호: (줄간격 묶음, 정렬) ──
type Family = "body" | "box" | "note" | "cell";
type Align = "J" | "C";
const PARA: Record<`${Family}:${Align}`, number> = {
  "body:J": 0,
  "body:C": 21, // 본문 160%
  "box:J": 24,
  "box:C": 25, // 조건 박스(문단 테두리) 160%
  "note:J": 10,
  "note:C": 20, // 미주 130%
  "cell:J": 22,
  "cell:C": 23, // 표 칸 100%
};
const STYLE_BODY = 0;
const STYLE_NOTE = 15;
const BF_NONE = 1;
const BF_GRID = 3;
const BF_LT = 4;
const BF_RT = 5;
const BF_LRB = 6; // 테두리 모양 번호

const CELL_LR_MARGIN = 510 * 2; // 칸 왼쪽·오른쪽 안 여백 합
const CELL_TB_MARGIN = 141 * 2; // 칸 위·아래 안 여백 합

// XML 1.0에 넣을 수 없는 글자(제어 문자·짝 없는 서로게이트·U+FFFE/FFFF) — 한 글자라도 있으면 한글이 못 연다.
// u 플래그: 정상적인 서로게이트 짝(이모지 등)은 한 글자로 보고 지우지 않는다(Python 문자열과 같음).
const XML_INVALID = /[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu;
const PARA_BREAK = /\r\n?/;
const TAB_XML = '<hp:tab width="4000" leader="0" type="1"/>';

/** 한글 MiliToHwpUnit과 같게 '버림' */
function hu(mm: number): number {
  return Math.trunc(mm * HU_PER_MM + 1e-6);
}

/** xml.sax.saxutils.escape(&·<·>만) + 넣을 수 없는 글자 빼기 */
function xmlText(s: string): string {
  return s.replace(XML_INVALID, "").replace(/&/g, "&amp;").replace(/>/g, "&gt;").replace(/</g, "&lt;");
}

type Run = [number, string[]];

class Para {
  family: Family;
  align: Align;
  style: number;
  runs: Run[] = [];

  constructor(family: Family, align: Align, style: number) {
    this.family = family;
    this.align = align;
    this.style = style;
  }

  add(char: number, xml: string) {
    const last = this.runs[this.runs.length - 1];
    if (last && last[0] === char) last[1].push(xml);
    else this.runs.push([char, [xml]]);
  }

  toXml(): string {
    let body = this.runs.map(([c, parts]) => `<hp:run charPrIDRef="${c}">${parts.join("")}</hp:run>`).join("");
    if (!this.runs.length) body = `<hp:run charPrIDRef="${this.family === "note" ? CH_NOTE : CH_BODY}"/>`;
    return (
      `<hp:p id="0" paraPrIDRef="${PARA[`${this.family}:${this.align}`]}" styleIDRef="${this.style}" ` +
      `pageBreak="0" columnBreak="0" merged="0">${body}</hp:p>`
    );
  }
}

/** 문단 흐름 하나(본문·미주 안·표 칸 안). 한글의 '현재 문단 + 현재 글자 모양'을 흉내 낸다. */
class Flow {
  paras: Para[] = [];
  style: number;
  cur: Para;
  char: number;

  constructor(family: Family, char: number, style: number = STYLE_BODY) {
    this.style = style;
    this.cur = new Para(family, "J", style);
    this.char = char;
  }

  private seal() {
    // 빈 문단의 높이는 그 자리의 글자 크기가 정한다 — 빈 run에 글자 모양을 남긴다
    if (!this.cur.runs.length) this.cur.runs.push([this.char, []]);
    this.paras.push(this.cur);
  }

  breakPara() {
    this.seal();
    this.cur = new Para(this.cur.family, this.cur.align, this.style);
  }

  setAlign(a: Align) {
    this.cur.align = a;
  }

  setFamily(f: Family) {
    this.cur.family = f;
  }

  add(xml: string, char: number | null = null) {
    this.cur.add(char === null ? this.char : char, xml);
  }

  /** 한글 InsertText와 같게: '\r\n'·'\r'은 문단 나누기, 홀로 온 '\n'은 버림, '\t'는 탭 개체 */
  text(s: string, char: number | null = null) {
    s.split(PARA_BREAK).forEach((part, i) => {
      if (i > 0) this.breakPara();
      this.rawText(part.split("\n").join(""), char);
    });
  }

  private rawText(raw: string, char: number | null) {
    const s = raw.split("\t").map(xmlText).join(TAB_XML);
    if (!s) return;
    const c = char === null ? this.char : char;
    const runs = this.cur.runs;
    const last = runs[runs.length - 1];
    // 한글은 같은 글자 모양으로 이어 친 글자를 <hp:t> 하나로 저장한다('① ' + '19' → '① 19')
    if (last && last[0] === c && last[1].length && last[1][last[1].length - 1].startsWith("<hp:t>")) {
      const parts = last[1];
      parts[parts.length - 1] = parts[parts.length - 1].slice(0, -"</hp:t>".length) + s + "</hp:t>";
    } else {
      this.add(`<hp:t>${s}</hp:t>`, char);
    }
  }

  close(): string {
    this.seal();
    return this.paras.map((p) => p.toXml()).join("");
  }
}

const MEDIA_TYPE: Record<ImageExt, string> = { png: "png", jpg: "jpeg", gif: "gif", bmp: "bmp" };

/** HWPX 문서 조립기 하나(문서 하나를 만들 때마다 새로). */
class HwpxWriter {
  private nextId = 1_300_000_000;
  private nextZ = 1;
  private images: Array<[string, Uint8Array, ImageExt]> = [];
  private noteNo = 0;
  private eqFont: EqFontName = "HYhwpEQ";

  private id(): number {
    return this.nextId++;
  }

  private z(): number {
    return this.nextZ++;
  }

  build(problems: Problem[], options: BuildHwpxOptions): Uint8Array {
    // 한글은 미주 번호를 자동으로 매기므로, 마지막으로 정답·해설·안내가 있는 문제까지는 빈 문제에도 자리 표시 미주를 단다
    const last = lastEndnoteIndex(problems);
    const hasEndnotes = last >= 0;
    // 앱은 미주가 있을 때만 미주 형식 보정 왕복을 하고, 그때 수식 글꼴·미주 번호 뒤 글자가 바뀐다 — 그대로 따라간다
    this.eqFont = hasEndnotes ? "HYhwpEQ" : "HancomEQN";
    const flow = new Flow("body", CH_BODY);
    let firstRun = templateText("first_run.xml");
    if (!hasEndnotes) firstRun = firstRun.split('suffixChar="."').join('suffixChar=")"');
    flow.cur.runs.push([CH_NUMBER, [firstRun.slice(firstRun.indexOf(">") + 1, -"</hp:run>".length)]]);
    problems.forEach((problem, i) => {
      if (i > 0) for (let k = 0; k < PROBLEM_GAP_LINES; k++) flow.breakPara();
      this.writeProblem(flow, problem, i <= last);
    });
    if (hasEndnotes) {
      const hasSolutions = problems.some((p) => p.solutionElements && p.solutionElements.length);
      for (let k = 0; k < 3; k++) flow.breakPara();
      flow.setAlign("C");
      flow.text(hasSolutions ? "[ 정답 및 해설 ]" : "[ 정답 ]", CH_TITLE);
      flow.breakPara();
      flow.setAlign("J");
    }
    const section = templateText("section_open.xml") + flow.close() + "</hs:sec>";
    return this.pack(section, options.now ?? new Date());
  }

  private pack(section: string, now: Date): Uint8Array {
    const items = this.images
      .map(
        ([iid, , ext]) =>
          `<opf:item id="${iid}" href="BinData/${iid}.${ext}" media-type="image/${MEDIA_TYPE[ext]}" isEmbeded="1"/>`,
      )
      .join("");
    const stamp = now.toISOString().replace(/\.\d{3}Z$/, "Z"); // time.strftime("%Y-%m-%dT%H:%M:%SZ", gmtime())
    const hpf = templateText("content.hpf").split("{{IMAGES}}").join(items).split("{{NOW}}").join(stamp);
    const enc = new TextEncoder();
    const stored = { level: 0 as const, mtime: now };
    const deflated = { level: 6 as const, mtime: now };
    // 항목 순서는 앱과 같게. mimetype은 맨 앞·압축 없이(패키지 형식 규칙), 그림도 압축 없이.
    const files: Zippable = {
      mimetype: [templateFile("mimetype"), { level: 0, mtime: new Date(1980, 0, 1) }],
    };
    for (const name of [
      "version.xml",
      "settings.xml",
      "META-INF/container.xml",
      "META-INF/container.rdf",
      "META-INF/manifest.xml",
      "Scripts/headerScripts.js",
      "Scripts/sourceScripts.js",
    ]) {
      files[name] = [templateFile(name), deflated];
    }
    files["Contents/header.xml"] = [templateFile("header.xml"), deflated];
    files["Contents/section0.xml"] = [enc.encode(section), deflated];
    files["Contents/content.hpf"] = [enc.encode(hpf), deflated];
    for (const [iid, data, ext] of this.images) files[`BinData/${iid}.${ext}`] = [data, stored];
    return zipSync(files);
  }

  // ── 문제 ──
  private writeProblem(flow: Flow, problem: Problem, forceEndnote: boolean) {
    flow.text(`${problem.number}. `, CH_NUMBER);
    flow.char = CH_BODY;
    if (forceEndnote || hasEndnoteContent(problem)) this.insertEndnote(flow, problem);
    const elements = normalizeBoxSpacing(mergePointCoordinates(problem.elements));
    elements.forEach((el, i) => {
      this.writeElement(flow, el, i ? elements[i - 1] : null);
      // 박스 뒤에 본문이 이어지면 빈 줄로 분리
      if (el.type === "box" && i < elements.length - 1) flow.breakPara();
    });
    if (problem.choices && problem.choices.length) this.writeChoices(flow, problem.choices);
  }

  private writeChoices(flow: Flow, choices: Choice[]) {
    flow.breakPara();
    choices.forEach((choice, i) => {
      if (i > 0) flow.breakPara();
      flow.text(`${choice.label} `);
      this.writeElements(flow, mergePointCoordinates(choice.elements));
    });
  }

  private writeElements(flow: Flow, elements: Element[]) {
    let prev: Element | null = null;
    for (const el of elements) {
      this.writeElement(flow, el, prev);
      prev = el;
    }
  }

  // ── 미주(정답·해설) ──
  private insertEndnote(flow: Flow, problem: Problem) {
    const n = this.id();
    const note = new Flow("note", CH_NOTE, STYLE_NOTE);
    this.noteNo += 1;
    const num = this.noteNo;
    note.add(
      `<hp:ctrl><hp:autoNum num="${num}" numType="ENDNOTE"><hp:autoNumFormat type="DIGIT" userChar="" ` +
        `prefixChar="" suffixChar="." supscript="0"/></hp:autoNum></hp:ctrl>`,
    );
    note.text(" ");
    const isMc = isMultipleChoiceProblem(problem);
    let wrote = false;
    if (problem.answerLatex) {
      note.add(this.eqXml(latexToHwp(problem.answerLatex)));
      wrote = true;
    } else if (problem.answer) {
      note.text(formatAnswerForDisplay(problem.answer, isMc));
      wrote = true;
    }
    const solution = problem.solutionElements ?? [];
    if (solution.length) {
      if (wrote) {
        note.breakPara();
        note.breakPara();
      }
      this.writeElements(note, mergePointCoordinates(solution));
      for (let k = 0; k < SOLUTION_GAP_LINES; k++) note.breakPara();
    } else if (problem.endnoteNote || !wrote) {
      if (wrote) note.breakPara();
      note.text(problem.endnoteNote || EMPTY_ENDNOTE_TEXT);
      if (problem.endnoteNote) for (let k = 0; k < SOLUTION_GAP_LINES; k++) note.breakPara();
    }
    const sub =
      `<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP" linkListIDRef="0" ` +
      `linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${note.close()}</hp:subList>`;
    // 본문의 미주 번호는 흰색 글자 모양으로(앱의 '흰색 처리'와 같은 결과)
    flow.add(`<hp:ctrl><hp:endNote number="${num}" suffixChar="46" instId="${n}">${sub}</hp:endNote></hp:ctrl>`, CH_WHITE);
    flow.char = CH_BODY;
  }

  // ── 요소 ──
  private writeElement(flow: Flow, el: Element, prev: Element | null = null) {
    switch (el.type) {
      case "text": {
        const text = ensureSpaceAfterComma(el.content);
        const bold = flow.char === CH_NOTE ? CH_NOTE_BOLD : CH_BODY_BOLD;
        flow.text(text, el.bold ? bold : null);
        break;
      }
      case "equation": {
        const eq = el.latex ? latexToHwp(el.latex) : ensureSpaceAfterComma(el.content ?? "");
        if (el.inline ?? true) {
          this.inlineEquation(flow, eq);
        } else {
          // 바로 앞도 별도 줄 수식이면 그 수식이 이미 새 문단을 열어 두었다
          if (!isDisplayEquation(prev)) flow.breakPara();
          flow.setAlign("C");
          wrapDisplayEquation(eq, DISPLAY_EQ_MAX_MM, DISPLAY_EQ_SPLIT_MM).forEach((line, i) => {
            if (i > 0) flow.breakPara();
            flow.add(this.eqXml(line));
          });
          flow.breakPara();
          flow.setAlign("J");
        }
        break;
      }
      case "image":
        this.picture(flow, el);
        break;
      case "line_break":
        flow.breakPara();
        break;
      case "box": {
        const elements = mergePointCoordinates(trimLineBreaks(el.elements));
        if (elements.length) {
          if (el.kind === "bogi") this.bogiBox(flow, elements);
          else this.conditionBox(flow, elements);
        }
        break;
      }
      case "table":
        this.gridTable(flow, el);
        break;
    }
  }

  private inlineEquation(flow: Flow, eq: string) {
    const parsed = parsePointNotationSequence(eq);
    if (parsed !== null) {
      parsed.forEach(([label, coords], i) => {
        flow.add(this.eqXml(formatPointEquation(label, coords)));
        if (i < parsed.length - 1) flow.text(", ");
      });
      return;
    }
    const parts = splitInlineEquationOnCommas(eq);
    if (parts.length <= 1) {
      flow.add(this.eqXml(eq));
      return;
    }
    parts.forEach((part, i) => {
      flow.add(this.eqXml(part));
      if (i < parts.length - 1) flow.text(", ");
    });
  }

  private eqXml(script: string): string {
    // 수식 크기(sz)와 기준선(baseLine)은 한글이 수식을 직접 그릴 때 내는 값을 똑같이 계산해서 넣는다(eq-metrics.ts).
    // 한글은 저장된 크기를 화면의 줄 배치에 그대로 쓰고, 0으로 두어도 다시 계산해 주지 않는다(0이면 수식이 글자와 겹침).
    // 크기는 수식 글꼴(HancomEQN·HYhwpEQ)마다 다르므로 문서가 실제로 쓰는 글꼴(this.eqFont)로 잰다.
    script = script.replace(XML_INVALID, ""); // 파일에 실제로 들어가는 글(넣을 수 없는 제어문자 뺀 것)로 잰다
    const { width, height, baseLine } = measureEquation(script, this.eqFont);
    const id = this.id();
    const z = this.z();
    return (
      `<hp:equation id="${id}" zOrder="${z}" numberingType="EQUATION" ` +
      `textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" ` +
      `version="Equation Version 60" baseLine="${baseLine}" textColor="#000000" baseUnit="1000" lineMode="CHAR" ` +
      `font="${this.eqFont}"><hp:sz width="${width}" widthRelTo="ABSOLUTE" height="${height}" heightRelTo="ABSOLUTE" ` +
      `protect="0"/><hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" ` +
      `holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" ` +
      `vertOffset="0" horzOffset="0"/><hp:outMargin left="56" right="56" top="0" bottom="0"/>` +
      `<hp:shapeComment>수식입니다.</hp:shapeComment><hp:script>${xmlText(script)}</hp:script></hp:equation>`
    );
  }

  // ── 그림 ──
  private picture(flow: Flow, el: ImageElement) {
    const info = readImageInfo(el.data);
    let wMm: number;
    let hMm: number;
    if (el.width && el.height) {
      wMm = el.width;
      hMm = el.height;
    } else {
      // 단 너비에 맞춘 뒤 mm 정수로 자른다(앱 insert_picture(width=int(w_mm), ...))
      [wMm, hMm] = fitImageToColumn(info.width, info.height, info.dpiX ?? 300);
      wMm = Math.trunc(wMm);
      hMm = Math.trunc(hMm);
    }
    const iid = `image${this.images.length + 1}`;
    this.images.push([iid, el.data, info.ext]);
    // 그림 크기는 한글이 '반올림'한다(표의 버림과 다름)
    const W = Math.trunc(wMm * HU_PER_MM + 0.5);
    const H = Math.trunc(hMm * HU_PER_MM + 0.5);
    // 원본 그림 크기: 한글은 '반올림(픽셀 × 1.25) × 60'으로 적는다
    const dw = Math.trunc(info.width * 1.25 + 0.5) * 60;
    const dh = Math.trunc(info.height * 1.25 + 0.5) * 60;
    const picId = this.id();
    const z = this.z();
    const instId = this.id();
    flow.add(
      `<hp:pic id="${picId}" zOrder="${z}" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" ` +
        `textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" instid="${instId}" reverse="0">` +
        `<hp:offset x="0" y="0"/><hp:orgSz width="${W}" height="${H}"/><hp:curSz width="0" height="0"/>` +
        `<hp:flip horizontal="0" vertical="0"/><hp:rotationInfo angle="0" centerX="${Math.floor(W / 2)}" centerY="${Math.floor(H / 2)}" rotateimage="1"/>` +
        `<hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/>` +
        `<hc:scaMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/>` +
        `<hc:scaMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/>` +
        `</hp:renderingInfo><hc:img binaryItemIDRef="${iid}" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/>` +
        `<hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="${W}" y="0"/><hc:pt2 x="${W}" y="${H}"/><hc:pt3 x="0" y="${H}"/></hp:imgRect>` +
        `<hp:imgClip left="0" right="${dw}" top="0" bottom="${dh}"/><hp:inMargin left="0" right="0" top="0" bottom="0"/>` +
        `<hp:imgDim dimwidth="${dw}" dimheight="${dh}"/><hp:effects/>` +
        `<hp:sz width="${W}" widthRelTo="ABSOLUTE" height="${H}" heightRelTo="ABSOLUTE" protect="0"/>` +
        `<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" ` +
        `vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>` +
        `<hp:outMargin left="0" right="0" top="0" bottom="0"/><hp:shapeComment>그림입니다.</hp:shapeComment></hp:pic>`,
    );
  }

  // ── 박스 ──
  /** 조건 [박스] — 문단 테두리(테두리 문단 모양 묶음 'box'). */
  private conditionBox(flow: Flow, elements: Element[]) {
    flow.breakPara();
    flow.breakPara();
    flow.setFamily("box");
    this.writeElements(flow, elements);
    flow.breakPara();
    flow.setFamily("body");
  }

  private cell(
    content: string,
    row: number,
    col: number,
    w: number,
    h: number,
    bf: number,
    rowSpan = 1,
    colSpan = 1,
    valign = "CENTER",
  ): string {
    return (
      `<hp:tc name="" header="0" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="${bf}">` +
      `<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="${valign}" linkListIDRef="0" ` +
      `linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${content}</hp:subList>` +
      `<hp:cellAddr colAddr="${col}" rowAddr="${row}"/><hp:cellSpan colSpan="${colSpan}" rowSpan="${rowSpan}"/>` +
      `<hp:cellSz width="${w}" height="${h}"/><hp:cellMargin left="510" right="510" top="141" bottom="141"/></hp:tc>`
    );
  }

  private table(rowsXml: string, nRows: number, nCols: number, w: number, h: number, bf: number): string {
    const id = this.id();
    const z = this.z();
    return (
      `<hp:tbl id="${id}" zOrder="${z}" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" ` +
      `textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" repeatHeader="1" rowCnt="${nRows}" ` +
      `colCnt="${nCols}" cellSpacing="0" borderFillIDRef="${bf}" noAdjust="0">` +
      `<hp:sz width="${w}" widthRelTo="ABSOLUTE" height="${h}" heightRelTo="ABSOLUTE" protect="0"/>` +
      `<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" ` +
      `vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>` +
      `<hp:outMargin left="283" right="283" top="283" bottom="283"/>` +
      `<hp:inMargin left="510" right="510" top="141" bottom="141"/>${rowsXml}</hp:tbl>`
    );
  }

  private tinyCellFlow(): string {
    return new Flow("cell", CH_TINY).close();
  }

  /** <보기> 박스 — 라벨이 박스 윗선 중앙에 얹히는 3×3 표. */
  private bogiBox(flow: Flow, elements: Element[]) {
    flow.breakPara();
    flow.breakPara();
    const boxW = COLUMN_WIDTH_MM - BOGI_TABLE_SIDE_GAP_MM;
    const innerTotal = boxW - 3.6 * 3;
    const labelW = BOGI_LABEL_WIDTH_MM;
    const padW = (innerTotal - labelW) / 2;
    const cwPad = hu(padW) + CELL_LR_MARGIN;
    const cwLabel = hu(labelW) + CELL_LR_MARGIN;
    const cwAll = cwPad * 2 + cwLabel;
    const half = hu(BOGI_HALF_ROW_MM) + CELL_TB_MARGIN;
    const label = new Flow("cell", CH_BODY);
    label.setAlign("C");
    label.text(BOGI_LABEL_TEXT);
    const content = new Flow("body", CH_BODY);
    this.writeElements(content, elements);
    const lastEl = elements[elements.length - 1];
    if (!(lastEl.type === "equation" && !(lastEl.inline ?? true))) content.breakPara();
    content.char = CH_TINY;
    content.setFamily("cell");
    const rows =
      "<hp:tr>" +
      this.cell(this.tinyCellFlow(), 0, 0, cwPad, half, BF_NONE) +
      this.cell(label.close(), 0, 1, cwLabel, half * 2, BF_NONE, 2) +
      this.cell(this.tinyCellFlow(), 0, 2, cwPad, half, BF_NONE) +
      "</hp:tr>" +
      "<hp:tr>" +
      this.cell(this.tinyCellFlow(), 1, 0, cwPad, half, BF_LT) +
      this.cell(this.tinyCellFlow(), 1, 2, cwPad, half, BF_RT) +
      "</hp:tr>" +
      "<hp:tr>" +
      this.cell(content.close(), 2, 0, cwAll, hu(10) + CELL_TB_MARGIN, BF_LRB, 1, 3) +
      "</hp:tr>";
    flow.add(this.table(rows, 3, 3, cwAll, half * 2 + hu(10) + CELL_TB_MARGIN, BF_GRID));
  }

  /** 격자형 표([표 1] 등) */
  private gridTable(flow: Flow, table: TableElement) {
    const nRows = table.rows.length;
    const nCols = Math.max(0, ...table.rows.map((r) => r.length));
    if (!nRows || !nCols) return;
    const rows = table.rows.map((r) => [...r, ...Array.from({ length: nCols - r.length }, () => [] as Element[])]);
    flow.breakPara();
    flow.setAlign("C");
    const avail = COLUMN_WIDTH_MM - TABLE_SIDE_GAP_MM;
    const colW = Math.min(TABLE_MAX_COL_WIDTH_MM, avail / nCols);
    const cw = hu(colW - 3.6) + CELL_LR_MARGIN;
    const rh = hu(TABLE_ROW_HEIGHT_MM) + CELL_TB_MARGIN;
    let rowsXml = "";
    rows.forEach((row, r) => {
      rowsXml += "<hp:tr>";
      row.forEach((cell, c) => {
        const f = new Flow("cell", CH_BODY);
        f.setAlign("C");
        this.writeElements(f, mergePointCoordinates(cell));
        rowsXml += this.cell(f.close(), r, c, cw, rh, BF_GRID);
      });
      rowsXml += "</hp:tr>";
    });
    flow.add(this.table(rowsXml, nRows, nCols, cw * nCols, rh * nRows, BF_GRID));
    flow.breakPara();
    flow.setAlign("J");
  }
}

const textDecoder = new TextDecoder("utf-8");

function templateText(name: string): string {
  return textDecoder.decode(templateFile(name));
}

/** 문제 목록 → .hwpx 파일 바이트(zip). 앱 HwpxWriter.generate와 같은 문서. */
export function buildHwpx(problems: Problem[], options: BuildHwpxOptions = {}): Uint8Array {
  return new HwpxWriter().build(problems, options);
}
