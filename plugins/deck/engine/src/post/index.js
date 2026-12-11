// PPTX XML 후처리 — pptxgenjs가 한국어 덱에 남기는 결함을 고친다.
//
// 1. 한글 줄바꿈: eaLnBrk="1"(음절 단위로 끊김)을 모든 곳에서 "0"(어절 단위)으로.
//    슬라이드 단락 + 슬라이드 마스터 txStyles + presentation defaultTextStyle 모두 —
//    사용자가 PowerPoint에서 새로 만든 글상자도 어절 단위로 끊기게 한다.
// 2. 테마 글꼴: major/minor의 ea와 한글(Hang) 스크립트 글꼴을 브랜드 서체로(기본은 맑은 고딕).
// 3. 차트 글꼴: 차트 텍스트에 latin만 있어 한글이 맑은 고딕으로 대체됨 → ea·cs 추가.
// 4. 언어: lang="en-US" → ko-KR. ea·cs의 중국어 charset 힌트 제거.
// 5. 아이콘(이름이 「….iconN」 또는 카드 안 「….icon」인 사용자 도형): 선 끝·꺾임을 둥글게 — Lucide 원본 모양, 「h.01」 점이 보이게.
// 6. 그림 설명(descr): pptxgenjs는 설명이 없으면 그림 파일의 전체 경로를 적는다(빈 값을 줘도 같다) — 받은 사람에게 폴더 · 계정 이름이 보이므로 비운다.
import fs from 'node:fs';
import JSZip from 'jszip';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';

const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const P_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const ICON_NAME = /\.icon\d*$/;
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function parse(xml) {
  return new DOMParser().parseFromString(xml, 'text/xml');
}

function serialize(doc, original) {
  let out = new XMLSerializer().serializeToString(doc);
  if (!out.startsWith('<?xml')) {
    const m = original.match(/^<\?xml[^>]*\?>/);
    out = (m ? m[0] : DECL) + '\r\n' + out;
  }
  return out;
}

function childElements(node, localName) {
  const out = [];
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (c.nodeType === 1 && c.namespaceURI === A_NS && (!localName || c.localName === localName)) out.push(c);
  }
  return out;
}

/** 문자열 수준 치환: 언어·charset 힌트, (선택) 줄바꿈 규칙 */
function patchStrings(xml, lang, eaLnBrk) {
  let out = xml
    .replace(/(<a:(?:ea|cs)\b[^>]*?)\s+charset="-?\d+"/g, '$1')
    .replace(/\blang="en-US"/g, `lang="${lang}"`);
  if (eaLnBrk) out = out.replace(/eaLnBrk="1"/g, 'eaLnBrk="0"');
  return out;
}

const PATH_DESCR = /(<p:cNvPr\b[^>]*?\sdescr=")(?:\/|file:|[A-Za-z]:[\\/])[^"]*"/g;
/** 파일 경로가 적힌 그림 설명 수 */
export const pathDescrs = (xml) => (xml.match(PATH_DESCR) || []).length;
const stripPathDescrs = (xml) => xml.replace(PATH_DESCR, '$1"');

/** 이미 만든 pptx에서 그림 설명의 파일 경로만 지운 사본을 쓴다. 지울 것이 없으면 그대로 복사. 반환: 지운 수 */
export async function scrubPaths(src, dest) {
  const raw = fs.readFileSync(src);
  const zip = await JSZip.loadAsync(raw, { createFolders: false });
  let n = 0;
  for (const name of Object.keys(zip.files)) {
    if (!SLIDE_LIKE.test(name)) continue;
    const xml = await zip.file(name).async('string');
    const k = pathDescrs(xml);
    if (!k) continue;
    n += k;
    zip.file(name, stripPathDescrs(xml), { createFolders: false });
  }
  fs.writeFileSync(dest, n ? await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } }) : raw);
  return n;
}

/** 슬라이드의 모든 단락에 eaLnBrk="0"을 명시한다(pPr이 없으면 만든다). */
function patchParagraphs(doc) {
  const ps = doc.getElementsByTagNameNS(A_NS, 'p');
  for (let i = 0; i < ps.length; i++) {
    const p = ps.item(i);
    let pPr = childElements(p, 'pPr')[0];
    if (!pPr) {
      pPr = doc.createElementNS(A_NS, 'a:pPr');
      p.insertBefore(pPr, p.firstChild);
    }
    pPr.setAttribute('eaLnBrk', '0');
  }
}

/** 차트 텍스트 속성(defRPr·rPr)에 latin과 같은 서체로 ea·cs를 넣는다. */
function patchChartFonts(doc) {
  for (const tag of ['defRPr', 'rPr']) {
    const list = doc.getElementsByTagNameNS(A_NS, tag);
    for (let i = 0; i < list.length; i++) {
      const rpr = list.item(i);
      const latin = childElements(rpr, 'latin')[0];
      if (!latin) continue;
      const face = latin.getAttribute('typeface');
      let anchor = latin;
      for (const name of ['ea', 'cs']) {
        let el = childElements(rpr, name)[0];
        if (!el) {
          el = doc.createElementNS(A_NS, `a:${name}`);
          rpr.insertBefore(el, anchor.nextSibling);
        }
        el.setAttribute('typeface', face);
        anchor = el;
      }
    }
  }
}

/** 아이콘 도형의 윤곽선: cap="rnd" + <a:round/>(CT_LineProperties 순서: 채움 → 대시 → 꺾임 → 화살표 → extLst) */
function patchIconStrokes(doc) {
  const sps = doc.getElementsByTagNameNS(P_NS, 'sp');
  let n = 0;
  for (let i = 0; i < sps.length; i++) {
    const sp = sps.item(i);
    const cNvPr = sp.getElementsByTagNameNS(P_NS, 'cNvPr').item(0);
    if (!cNvPr || !ICON_NAME.test(cNvPr.getAttribute('name') || '')) continue;
    const spPr = sp.getElementsByTagNameNS(P_NS, 'spPr').item(0);
    const ln = spPr && childElements(spPr, 'ln')[0];
    if (!ln) continue;
    ln.setAttribute('cap', 'rnd');
    for (const old of childElements(ln).filter((c) => ['round', 'bevel', 'miter'].includes(c.localName))) ln.removeChild(old);
    const after = childElements(ln).find((c) => ['headEnd', 'tailEnd', 'extLst'].includes(c.localName));
    const round = doc.createElementNS(A_NS, 'a:round');
    if (after) ln.insertBefore(round, after);
    else ln.appendChild(round);
    n += 1;
  }
  return n;
}

/** 테마 major/minor 글꼴: latin·ea·Hang 스크립트를 지정 서체로 */
function patchThemeFonts(doc, fonts) {
  const targets = { majorFont: fonts.major, minorFont: fonts.minor };
  for (const [tag, face] of Object.entries(targets)) {
    if (!face) continue;
    const el = doc.getElementsByTagNameNS(A_NS, tag).item(0);
    if (!el) continue;
    const latin = childElements(el, 'latin')[0];
    const ea = childElements(el, 'ea')[0];
    if (latin) latin.setAttribute('typeface', face);
    if (ea) ea.setAttribute('typeface', face);
    for (const f of childElements(el, 'font')) {
      if (f.getAttribute('script') === 'Hang') f.setAttribute('typeface', face);
    }
  }
}

const SLIDE_LIKE = /^ppt\/(slides|slideLayouts|slideMasters|notesSlides|notesMasters)\/[^/]+\.xml$/;
const CHART = /^ppt\/charts\/chart\d+\.xml$/;

/**
 * pptxPath를 읽어 고친 뒤 outPath(기본은 같은 파일)에 쓴다.
 * opts = { fonts: { major, minor }, lang = 'ko-KR', eaLnBrk = true }
 * 반환: 바꾼 파트 목록
 */
export async function postProcess(pptxPath, opts = {}) {
  const { outPath = pptxPath, fonts = {}, lang = 'ko-KR', eaLnBrk = true } = opts;
  const zip = await JSZip.loadAsync(fs.readFileSync(pptxPath), { createFolders: false });
  const changed = [];
  // ZIP 폴더 항목 제거 — 클라우드 공동 편집에서 열리지 않는 원인(공식 validate.py 경고).
  // zip.remove(폴더)는 안의 파일까지 지우므로 쓰지 않고, 폴더 항목만 목록에서 뺀다.
  for (const name of Object.keys(zip.files)) {
    if (zip.files[name].dir) {
      delete zip.files[name];
      changed.push(`${name} (폴더 항목 제거)`);
    }
  }
  for (const name of Object.keys(zip.files)) {
    const isSlide = SLIDE_LIKE.test(name);
    const isChart = CHART.test(name);
    const isPres = name === 'ppt/presentation.xml';
    const isTheme = /^ppt\/theme\/theme\d+\.xml$/.test(name);
    if (!isSlide && !isChart && !isPres && !isTheme) continue;
    const original = await zip.file(name).async('string');
    let xml = patchStrings(original, lang, eaLnBrk);
    if (isSlide) xml = stripPathDescrs(xml);
    const isContentSlide = /^ppt\/slides\/slide\d+\.xml$/.test(name);
    if (isContentSlide || isChart || isTheme) {
      const doc = parse(xml);
      if (isContentSlide && eaLnBrk) patchParagraphs(doc);
      if (isContentSlide) patchIconStrokes(doc);
      if (isChart) patchChartFonts(doc);
      if (isTheme) patchThemeFonts(doc, fonts);
      xml = serialize(doc, original);
    }
    if (xml !== original) {
      zip.file(name, xml, { createFolders: false });
      changed.push(name);
    }
  }
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  fs.writeFileSync(outPath, buf);
  return changed;
}
