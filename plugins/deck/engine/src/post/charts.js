// 차트 계열별 라벨 후처리: pptxgenjs는 라벨 표시·색을 차트 전체로만 받는다.
// plans = [{ objectName, plan: [{ show, color, … }] (계열 순서), chart?: { xFormat } }]
// 도형 이름(objectName) → 슬라이드 관계 → chartN.xml을 찾아, c:ser 순서대로 c:dLbls를 고친다.
import fs from 'node:fs';
import JSZip from 'jszip';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';

const C_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';

const kids = (node, ns, name) => {
  const out = [];
  for (let c = node.firstChild; c; c = c.nextSibling) if (c.nodeType === 1 && c.namespaceURI === ns && (!name || c.localName === name)) out.push(c);
  return out;
};

/** 슬라이드 XML·관계에서 도형 이름 → 차트 파트 경로 */
async function chartParts(zip) {
  const map = new Map();
  for (const name of Object.keys(zip.files)) {
    const m = name.match(/^ppt\/slides\/(slide\d+)\.xml$/);
    if (!m) continue;
    const xml = await zip.file(name).async('string');
    const relsFile = zip.file(`ppt/slides/_rels/${m[1]}.xml.rels`);
    if (!relsFile) continue;
    const rels = await relsFile.async('string');
    const frames = xml.split('<p:graphicFrame>').slice(1);
    for (const f of frames) {
      const nm = f.match(/<p:cNvPr[^>]*\bname="([^"]*)"/);
      const rid = f.match(/<c:chart[^>]*\br:id="([^"]+)"/);
      if (!nm || !rid) continue;
      const rel = rels.match(new RegExp(`<Relationship[^>]*Id="${rid[1]}"[^>]*Target="([^"]+)"`)) || rels.match(new RegExp(`<Relationship[^>]*Target="([^"]+)"[^>]*Id="${rid[1]}"`));
      if (!rel) continue;
      const t = rel[1];
      const target = t.startsWith('/') ? t.slice(1) : t.startsWith('../') ? `ppt/${t.slice(3)}` : `ppt/slides/${t}`;
      map.set(nm[1], target);
    }
  }
  return map;
}

function setLabelColor(doc, dLbls, color) {
  for (const txPr of kids(dLbls, C_NS, 'txPr')) {
    const list = txPr.getElementsByTagNameNS(A_NS, 'defRPr');
    for (let i = 0; i < list.length; i++) {
      const rpr = list.item(i);
      for (const f of [...kids(rpr, A_NS, 'solidFill'), ...kids(rpr, A_NS, 'noFill')]) rpr.removeChild(f);
      const fill = doc.createElementNS(A_NS, 'a:solidFill');
      const clr = doc.createElementNS(A_NS, 'a:srgbClr');
      clr.setAttribute('val', color);
      fill.appendChild(clr);
      const ln = kids(rpr, A_NS, 'ln')[0];
      rpr.insertBefore(fill, ln ? ln.nextSibling : rpr.firstChild);
    }
  }
}

const el = (doc, ns, name, attrs = {}, children = []) => {
  const e = doc.createElementNS(ns, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  for (const ch of children) e.appendChild(ch);
  return e;
};
const solid = (doc, color) => el(doc, A_NS, 'a:solidFill', {}, [el(doc, A_NS, 'a:srgbClr', { val: color })]);

/** 계열 채움 없음(폭포 차트의 기준 계열) */
function clearFill(doc, ser) {
  for (const old of kids(ser, C_NS, 'spPr')) ser.removeChild(old);
  const spPr = el(doc, C_NS, 'c:spPr', {}, [el(doc, A_NS, 'a:noFill'), el(doc, A_NS, 'a:ln', {}, [el(doc, A_NS, 'a:noFill')])]);
  const after = kids(ser, C_NS, 'tx')[0] || kids(ser, C_NS, 'order')[0];
  ser.insertBefore(spPr, after ? after.nextSibling : ser.firstChild);
}

/** 계열 안에서 이름 목록 가운데 처음 나오는 자식(스키마 순서상 그 앞에 넣을 자리) */
const firstOf = (ser, names) => {
  for (let c = ser.firstChild; c; c = c.nextSibling) if (c.nodeType === 1 && c.namespaceURI === C_NS && names.includes(c.localName)) return c;
  return null;
};
// c:dPt 다음에 오는 요소들(CT_BarSer · CT_LineSer · CT_ScatterSer · CT_BubbleSer 공통 앞부분)
const AFTER_DPT = ['dLbls', 'trendline', 'errBars', 'cat', 'val', 'xVal', 'yVal', 'bubbleSize', 'smooth', 'shape', 'bubble3D', 'extLst'];

/** 점별 채움(c:dPt) — 스키마 순서상 invertIfNegative 다음, dLbls 앞(버블은 xVal 앞) */
function pointFills(doc, ser, fills) {
  const anchor = firstOf(ser, AFTER_DPT);
  for (const [idx, color] of Object.entries(fills).sort((a, b) => a[0] - b[0])) {
    const dPt = el(doc, C_NS, 'c:dPt', {}, [
      el(doc, C_NS, 'c:idx', { val: idx }),
      el(doc, C_NS, 'c:invertIfNegative', { val: 0 }),
      el(doc, C_NS, 'c:bubble3D', { val: 0 }),
      el(doc, C_NS, 'c:spPr', {}, [solid(doc, color)]),
    ]);
    ser.insertBefore(dPt, anchor);
  }
}

/** 산점 강조 점: c:dPt의 표지(채움 · 크기). CT_ScatterSer 순서상 marker 다음, dLbls 앞 */
function markerFills(doc, ser, fills) {
  const anchor = firstOf(ser, AFTER_DPT);
  for (const [idx, m] of Object.entries(fills).sort((a, b) => a[0] - b[0])) {
    const dPt = el(doc, C_NS, 'c:dPt', {}, [
      el(doc, C_NS, 'c:idx', { val: idx }),
      el(doc, C_NS, 'c:marker', {}, [
        el(doc, C_NS, 'c:symbol', { val: 'circle' }),
        el(doc, C_NS, 'c:size', { val: m.size }),
        el(doc, C_NS, 'c:spPr', {}, [solid(doc, m.color), el(doc, A_NS, 'a:ln', { w: 9525 }, [solid(doc, m.color)])]),
      ]),
      el(doc, C_NS, 'c:bubble3D', { val: 0 }),
    ]);
    ser.insertBefore(dPt, anchor);
  }
}

/**
 * 산점 · 버블의 점 이름 라벨: 점마다 c:dLbl에 글자(c:tx/c:rich)를 적는다(값이 아니라 이름이라 데이터와 묶지 않음).
 * 계열 c:dLbls를 새로 만들어 dPt 다음 · xVal 앞에 넣는다. 글자는 ko-KR, latin · ea · cs를 모두 적고 굵게 속성 없이(굵기는 서체 이름).
 * 줄바꿈 없음(wrap none) — 이름은 짧게
 */
function pointTexts(doc, ser, o) {
  for (const old of kids(ser, C_NS, 'dLbls')) ser.removeChild(old);
  const noBox = () => el(doc, C_NS, 'c:spPr', {}, [el(doc, A_NS, 'a:noFill'), el(doc, A_NS, 'a:ln', {}, [el(doc, A_NS, 'a:noFill')])]);
  const flags = (show) => ['showLegendKey', 'showVal', 'showCatName', 'showSerName', 'showPercent', 'showBubbleSize']
    .map((n) => el(doc, C_NS, `c:${n}`, { val: n === 'showVal' ? show : 0 }));
  const rpr = (tag, face, color) => el(doc, A_NS, tag, { lang: 'ko-KR', altLang: 'en-US', sz: Math.round(o.size * 100), b: 0 }, [
    solid(doc, color),
    el(doc, A_NS, 'a:latin', { typeface: face }),
    el(doc, A_NS, 'a:ea', { typeface: face }),
    el(doc, A_NS, 'a:cs', { typeface: face }),
  ]);
  const dLbls = el(doc, C_NS, 'c:dLbls');
  o.texts.forEach((txt, i) => {
    const strong = o.strong && o.strong.idx === i;
    const face = strong ? o.strong.face : o.face;
    const color = strong ? o.strong.color : o.color;
    dLbls.appendChild(el(doc, C_NS, 'c:dLbl', {}, [
      el(doc, C_NS, 'c:idx', { val: i }),
      el(doc, C_NS, 'c:tx', {}, [el(doc, C_NS, 'c:rich', {}, [
        el(doc, A_NS, 'a:bodyPr', { wrap: 'none', anchor: 'ctr' }, [el(doc, A_NS, 'a:spAutoFit')]),
        el(doc, A_NS, 'a:lstStyle'),
        el(doc, A_NS, 'a:p', {}, [
          el(doc, A_NS, 'a:pPr', { eaLnBrk: 0 }, [rpr('a:defRPr', face, color)]),
          el(doc, A_NS, 'a:r', {}, [rpr('a:rPr', face, color), el(doc, A_NS, 'a:t', {}, [doc.createTextNode(String(txt))])]),
        ]),
      ])]),
      noBox(),
      el(doc, C_NS, 'c:dLblPos', { val: o.positions?.[i] || o.pos }),
      ...flags(1),
    ]));
  });
  dLbls.appendChild(noBox());
  for (const f of flags(0)) dLbls.appendChild(f);
  ser.insertBefore(dLbls, firstOf(ser, ['trendline', 'errBars', 'xVal', 'yVal', 'bubbleSize', 'smooth', 'bubble3D', 'extLst']));
}

/** 차트 단위 고침: 산점 · 버블의 x축(첫 c:valAx, 아래쪽) 눈금 형식 */
function applyChartLevel(doc, chart) {
  if (!chart.xFormat) return;
  const axes = doc.getElementsByTagNameNS(C_NS, 'valAx');
  for (let i = 0; i < axes.length; i++) {
    const ax = axes.item(i);
    if (kids(ax, C_NS, 'axPos')[0]?.getAttribute('val') !== 'b') continue;
    for (const nf of kids(ax, C_NS, 'numFmt')) {
      nf.setAttribute('formatCode', chart.xFormat);
      nf.setAttribute('sourceLinked', '0');
    }
  }
}

function setFormat(dLbls, code) {
  for (const nf of kids(dLbls, C_NS, 'numFmt')) {
    nf.setAttribute('formatCode', code);
    nf.setAttribute('sourceLinked', '0');
  }
}

// c:dLbl이 c:dLbls 설정을 덮어쓸 때 함께 적어야 하는 요소(CT_DLbl 순서)
const DLBL_PARTS = ['numFmt', 'spPr', 'txPr', 'dLblPos', 'showLegendKey', 'showVal', 'showCatName', 'showSerName', 'showPercent', 'showBubbleSize', 'separator'];

/**
 * 점별 라벨 덮어쓰기 — 숨김(hide: c:delete), 옮김(offsets: c:layout), 점별 설정(points: { idx: { pos, serName, val } }).
 * 옮김 값 = 차트 높이에 대한 비율(숫자, 세로만) 또는 { dx, dy }(차트 폭 · 높이에 대한 비율) — 면적 차트 끝 라벨을 띠 끝 오른쪽으로.
 * pos = dLblPos(t · b · l · r · ctr), serName = 계열 이름을 앞에(구분자 공백 — c:separator는 직접 넣는다), val: false = 값을 뺌(이름만).
 * 점 하나를 덮어쓸 때는 c:dLbls의 numFmt · spPr · txPr · dLblPos · show*를 함께 적는다. showLeaderLines는 넣지 않는다(tech-notes)
 */
function pointLabels(doc, dLbls, hide = [], offsets = {}, points = {}) {
  const parts = DLBL_PARTS.flatMap((n) => kids(dLbls, C_NS, n));
  const hidden = new Set(hide.map(Number));
  const custom = [...new Set([...Object.keys(offsets), ...Object.keys(points)].map(Number))].filter((i) => !hidden.has(i));
  const body = (idx) => {
    const off = offsets[idx];
    const pt = points[idx] || {};
    const by = new Map(parts.map((p) => [p.localName, p.cloneNode(true)]));
    if (pt.pos) by.set('dLblPos', el(doc, C_NS, 'c:dLblPos', { val: pt.pos }));
    if (pt.serName) {
      by.set('showSerName', el(doc, C_NS, 'c:showSerName', { val: 1 }));
      by.set('separator', el(doc, C_NS, 'c:separator', {}, [doc.createTextNode(' ')]));
    }
    if (pt.val === false) by.set('showVal', el(doc, C_NS, 'c:showVal', { val: 0 }));
    const layout = off == null ? [] : [el(doc, C_NS, 'c:layout', {}, [el(doc, C_NS, 'c:manualLayout', {}, [
      el(doc, C_NS, 'c:x', { val: typeof off === 'object' ? off.dx || 0 : 0 }),
      el(doc, C_NS, 'c:y', { val: typeof off === 'object' ? off.dy || 0 : off }),
    ])])];
    return [el(doc, C_NS, 'c:idx', { val: idx }), ...layout, ...DLBL_PARTS.filter((n) => by.has(n)).map((n) => by.get(n))];
  };
  const items = [
    ...[...hidden].map((idx) => [idx, el(doc, C_NS, 'c:dLbl', {}, [el(doc, C_NS, 'c:idx', { val: idx }), el(doc, C_NS, 'c:delete', { val: 1 })])]),
    ...custom.map((idx) => [idx, el(doc, C_NS, 'c:dLbl', {}, body(idx))]),
  ].sort((a, b) => a[0] - b[0]);
  // c:dLbl은 c:dLbls의 맨 앞에, idx 순서로
  const first = dLbls.firstChild;
  for (const [, node] of items) dLbls.insertBefore(node, first);
}

function hideLabels(doc, dLbls) {
  while (dLbls.firstChild) dLbls.removeChild(dLbls.firstChild);
  const del = doc.createElementNS(C_NS, 'c:delete');
  del.setAttribute('val', '1');
  dLbls.appendChild(del);
}

export async function applyChartPlans(pptxPath, plans) {
  if (!plans.length) return [];
  const zip = await JSZip.loadAsync(fs.readFileSync(pptxPath));
  const parts = await chartParts(zip);
  const changed = [];
  for (const { objectName, plan, chart } of plans) {
    const part = parts.get(objectName);
    if (!part || !zip.file(part)) throw new Error(`차트 파트를 찾지 못했습니다: ${objectName}`);
    const xml = await zip.file(part).async('string');
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    if (chart) applyChartLevel(doc, chart);
    const sers = doc.getElementsByTagNameNS(C_NS, 'ser');
    for (let i = 0; i < sers.length && i < plan.length; i++) {
      const ser = sers.item(i);
      const p = plan[i];
      if (p.noFill) clearFill(doc, ser);
      if (p.pointFills && Object.keys(p.pointFills).length) pointFills(doc, ser, p.pointFills);
      if (p.markerFills && Object.keys(p.markerFills).length) markerFills(doc, ser, p.markerFills);
      if (p.pointTexts) {
        pointTexts(doc, ser, p.pointTexts);
        continue;
      }
      const dLbls = kids(ser, C_NS, 'dLbls')[0];
      if (!dLbls) continue;
      if (!p.show) hideLabels(doc, dLbls);
      else {
        if (p.color) setLabelColor(doc, dLbls, p.color);
        if (p.format) setFormat(dLbls, p.format);
        pointLabels(doc, dLbls, p.hide || [], p.offsets || {}, p.points || {});
      }
    }
    let out = new XMLSerializer().serializeToString(doc);
    if (!out.startsWith('<?xml')) out = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' + out;
    zip.file(part, out, { createFolders: false });
    changed.push(part);
  }
  for (const name of Object.keys(zip.files)) if (zip.files[name].dir) delete zip.files[name];
  fs.writeFileSync(pptxPath, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } }));
  return changed;
}
