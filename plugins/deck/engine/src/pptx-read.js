// PPTX 읽기 — 어떤 프로그램이 만든 파일이든 장 · 개체 · 글 · 표 · 차트 · 레이아웃을 같은 모양으로 꺼낸다. 원본은 고치지 않는다.
// 쓰는 곳: PowerPoint에서 고친 파일 되읽기(pptx-import.js) · 회사 양식 분석(template.js) · 맞대 시험 구조 실측(scripts/bench/inspect.mjs)
//
// 길이는 모두 pt(EMU ÷ 12700). 상자는 [x, y, w, h], 묶음(grpSp) 안의 개체는 묶음의 배율 · 이동을 풀어 장 기준 좌표로 낸다.
// PowerPoint가 다시 저장한 XML은 속성 순서 · 접두사가 달라지므로 글자 맞추기가 아니라 DOM으로 읽는다.
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';

const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const EMU = 12700;
const MAX_PART = 30 * 1024 * 1024; // 압축을 푼 파트 하나의 상한 — 부풀린 압축 파일 막기
const MAX_PARTS = 4000;
const pt = (v) => Math.round((Number(v) / EMU) * 100) / 100;

const kids = (node, ns, name) => {
  const out = [];
  for (let c = node?.firstChild; c; c = c.nextSibling) if (c.nodeType === 1 && (!ns || c.namespaceURI === ns) && (!name || c.localName === name)) out.push(c);
  return out;
};
const kid = (node, ns, name) => kids(node, ns, name)[0] || null;
const all = (node, ns, name) => {
  const list = node?.getElementsByTagNameNS ? node.getElementsByTagNameNS(ns, name) : null;
  const out = [];
  for (let i = 0; list && i < list.length; i++) out.push(list.item(i));
  return out;
};
const parse = (xml) => new DOMParser({ onError: () => {} }).parseFromString(xml, 'text/xml');

/**
 * input = 파일 경로 또는 Buffer → { names, has, text, bytes, doc, rels, relTypes }
 * - rels(part) → { rId: 대상 경로 }(바깥 링크 제외) · relTypes(part) → [{ id, type(끝 낱말), target, external }]
 */
export async function openPptx(input) {
  let zip;
  try {
    zip = await JSZip.loadAsync(Buffer.isBuffer(input) ? input : fs.readFileSync(input));
  } catch {
    throw new Error('PPTX 파일을 읽지 못했습니다 — 암호가 걸렸거나 옛 형식(.ppt)이면 PowerPoint에서 .pptx로 다시 저장합니다');
  }
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  if (!zip.file('ppt/presentation.xml') || names.length > MAX_PARTS) throw new Error('PowerPoint 파일(.pptx)이 아닙니다');
  const size = (f) => f?._data?.uncompressedSize ?? 0;
  const bytes = async (name) => {
    const f = zip.file(name);
    if (!f || size(f) > MAX_PART) return null;
    const b = await f.async('nodebuffer');
    return b.length > MAX_PART ? null : b;
  };
  const text = async (name) => (await bytes(name))?.toString('utf8') ?? '';
  const docs = new Map();
  const doc = async (name) => {
    if (!docs.has(name)) {
      const xml = await text(name);
      docs.set(name, xml ? parse(xml) : null);
    }
    return docs.get(name);
  };
  const relCache = new Map();
  const relTypes = async (name) => {
    if (!relCache.has(name)) {
      const d = await doc(path.posix.join(path.posix.dirname(name), '_rels', `${path.posix.basename(name)}.rels`));
      const out = [];
      for (const r of d ? all(d, '*', 'Relationship') : []) {
        const target = r.getAttribute('Target') || '';
        const external = r.getAttribute('TargetMode') === 'External';
        out.push({
          id: r.getAttribute('Id'),
          type: (r.getAttribute('Type') || '').split('/').pop(),
          external,
          target: external ? target : target.startsWith('/') ? target.slice(1) : path.posix.normalize(path.posix.join(path.posix.dirname(name), target)),
        });
      }
      relCache.set(name, out);
    }
    return relCache.get(name);
  };
  const rels = async (name) => Object.fromEntries((await relTypes(name)).filter((r) => !r.external).map((r) => [r.id, r.target]));
  return { names, has: (n) => !!zip.file(n), text, bytes, doc, rels, relTypes };
}

// ── 글 ──────────────────────────────────────────────

/** rPr → { bold, italic, sup, size, font, color } (없는 것은 뺀다) */
function runProps(rPr) {
  const out = {};
  if (!rPr) return out;
  if (rPr.getAttribute('b') === '1') out.bold = true;
  if (rPr.getAttribute('i') === '1') out.italic = true;
  const base = Number(rPr.getAttribute('baseline') || 0);
  if (base > 0) out.sup = true;
  if (base < 0) out.sub = true;
  if (rPr.getAttribute('sz')) out.size = Number(rPr.getAttribute('sz')) / 100;
  if (rPr.getAttribute('lang')) out.lang = rPr.getAttribute('lang');
  const face = (kid(rPr, A, 'latin') || kid(rPr, A, 'ea'))?.getAttribute('typeface');
  if (face) out.font = face;
  const ea = kid(rPr, A, 'ea')?.getAttribute('typeface');
  if (ea && ea !== face) out.eaFont = ea;
  const fill = kid(rPr, A, 'solidFill');
  const clr = fill && (kid(fill, A, 'srgbClr')?.getAttribute('val') || kid(fill, A, 'schemeClr')?.getAttribute('val'));
  if (clr) out.color = clr.toUpperCase?.() === clr || /^[0-9a-f]{6}$/i.test(clr) ? clr.toUpperCase() : clr;
  return out;
}

/** txBody → [{ text, runs: [{ text, …속성 }], level, bullet, align, eaLnBrk }] — 줄바꿈(a:br)은 「\n」 */
export function readParas(txBody) {
  const out = [];
  for (const p of kids(txBody, A, 'p')) {
    const pPr = kid(p, A, 'pPr');
    const runs = [];
    for (const n of kids(p, A)) {
      if (n.localName === 'r' || n.localName === 'fld') {
        const t = kids(n, A, 't').map((x) => x.textContent || '').join('');
        runs.push({ text: t, ...runProps(kid(n, A, 'rPr')), ...(n.localName === 'fld' ? { field: n.getAttribute('type') || '' } : {}) });
      } else if (n.localName === 'br') {
        runs.push({ text: '\n' });
      }
    }
    const para = { text: runs.map((r) => r.text).join(''), runs };
    if (pPr) {
      if (pPr.getAttribute('lvl')) para.level = Number(pPr.getAttribute('lvl'));
      if (pPr.getAttribute('algn')) para.align = pPr.getAttribute('algn');
      if (pPr.hasAttribute('eaLnBrk')) para.eaLnBrk = pPr.getAttribute('eaLnBrk');
      if (kid(pPr, A, 'buChar') || kid(pPr, A, 'buAutoNum')) para.bullet = true;
      if (kid(pPr, A, 'buNone')) para.bullet = false;
    }
    out.push(para);
  }
  return out;
}

// ── 개체 ────────────────────────────────────────────

/** xfrm → { box(EMU), flip } */
function xfrmOf(spPr, ns = A) {
  const x = spPr && (kid(spPr, ns, 'xfrm') || kid(spPr, A, 'xfrm') || kid(spPr, P, 'xfrm'));
  const off = x && kid(x, A, 'off');
  const ext = x && kid(x, A, 'ext');
  if (!off || !ext) return null;
  return { x: Number(off.getAttribute('x')), y: Number(off.getAttribute('y')), w: Number(ext.getAttribute('cx')), h: Number(ext.getAttribute('cy')), rot: Number(x.getAttribute('rot') || 0) / 60000, node: x };
}

/** 묶음 변환: 자식 좌표(chOff · chExt) → 부모 좌표(off · ext) */
function groupMap(grpSpPr, outer) {
  const x = grpSpPr && kid(grpSpPr, A, 'xfrm');
  if (!x) return outer;
  const [off, ext, chOff, chExt] = ['off', 'ext', 'chOff', 'chExt'].map((n) => kid(x, A, n));
  if (!off || !ext || !chOff || !chExt) return outer;
  const sx = Number(chExt.getAttribute('cx')) ? Number(ext.getAttribute('cx')) / Number(chExt.getAttribute('cx')) : 1;
  const sy = Number(chExt.getAttribute('cy')) ? Number(ext.getAttribute('cy')) / Number(chExt.getAttribute('cy')) : 1;
  const inner = (b) => ({ x: Number(off.getAttribute('x')) + (b.x - Number(chOff.getAttribute('x'))) * sx, y: Number(off.getAttribute('y')) + (b.y - Number(chOff.getAttribute('y'))) * sy, w: b.w * sx, h: b.h * sy });
  return (b) => outer(inner(b));
}

const fillOf = (spPr) => {
  if (!spPr) return undefined;
  if (kid(spPr, A, 'noFill')) return 'none';
  const f = kid(spPr, A, 'solidFill');
  if (f) return (kid(f, A, 'srgbClr')?.getAttribute('val') || kid(f, A, 'schemeClr')?.getAttribute('val') || 'solid').toUpperCase();
  if (kid(spPr, A, 'gradFill')) return 'gradient';
  if (kid(spPr, A, 'blipFill')) return 'picture';
  if (kid(spPr, A, 'pattFill')) return 'pattern';
  return undefined;
};

function nvOf(node) {
  const nv = kids(node, P).find((c) => /^nv.*Pr$/.test(c.localName));
  const cNvPr = nv && kid(nv, P, 'cNvPr');
  const ph = nv && kid(kid(nv, P, 'nvPr'), P, 'ph');
  return {
    id: cNvPr?.getAttribute('id') || '',
    name: cNvPr?.getAttribute('name') || '',
    descr: cNvPr?.getAttribute('descr') || '',
    hidden: cNvPr?.getAttribute('hidden') === '1',
    ph: ph ? { type: ph.getAttribute('type') || 'body', idx: ph.getAttribute('idx') || '', hasCustomPrompt: ph.getAttribute('hasCustomPrompt') === '1' } : null,
  };
}

/**
 * spTree 아래 개체를 평평하게 — [{ kind, id, name, ph, box, rot, fill, line, geom, paras, text, … }]
 * kind: text(글이 든 도형) · shape(글 없는 도형) · pic · chart · table · line · graphic(그 밖의 graphicFrame) · ole
 */
function readTree(tree, map, rels, out, depth = 0, group = '') {
  for (const node of kids(tree, P)) {
    const tag = node.localName;
    if (tag === 'grpSp') {
      const nv = nvOf(node);
      readTree(node, groupMap(kid(node, P, 'grpSpPr'), map), rels, out, depth + 1, group ? `${group}/${nv.name}` : nv.name);
      continue;
    }
    if (!['sp', 'pic', 'graphicFrame', 'cxnSp', 'contentPart'].includes(tag)) continue;
    const nv = nvOf(node);
    const spPr = kid(node, P, 'spPr');
    const xf = tag === 'graphicFrame' ? xfrmOf(node, P) : xfrmOf(spPr);
    const b = xf ? map(xf) : null;
    const el = { kind: 'shape', id: nv.id, name: nv.name, ph: nv.ph, box: b ? [pt(b.x), pt(b.y), pt(b.w), pt(b.h)] : null };
    if (nv.hidden) el.hidden = true;
    if (nv.descr) el.descr = nv.descr;
    if (group) el.group = group;
    if (xf?.rot) el.rot = xf.rot;
    const fill = fillOf(spPr);
    if (fill) el.fill = fill;
    const ln = spPr && kid(spPr, A, 'ln');
    if (ln && !kid(ln, A, 'noFill') && (kid(ln, A, 'solidFill') || ln.getAttribute('w'))) {
      el.line = true;
      const lf = kid(ln, A, 'solidFill');
      const lc = lf && (kid(lf, A, 'srgbClr')?.getAttribute('val') || kid(lf, A, 'schemeClr')?.getAttribute('val'));
      if (lc) el.stroke = lc.toUpperCase();
      if (ln.getAttribute('w')) el.strokeW = pt(ln.getAttribute('w'));
    }
    const geom = spPr && (kid(spPr, A, 'prstGeom')?.getAttribute('prst') || (kid(spPr, A, 'custGeom') ? 'custom' : ''));
    if (geom) el.geom = geom;

    if (tag === 'cxnSp') el.kind = 'line';
    else if (tag === 'pic') {
      el.kind = 'pic';
      const blip = all(node, A, 'blip')[0];
      el.media = rels[blip?.getAttributeNS(R, 'embed') || blip?.getAttribute('r:embed')] || '';
    } else if (tag === 'graphicFrame') {
      const data = all(node, A, 'graphicData')[0];
      const tbl = data && kid(data, A, 'tbl');
      const chart = data && kids(data, C, 'chart')[0];
      if (tbl) {
        el.kind = 'table';
        el.cols = kids(kid(tbl, A, 'tblGrid'), A, 'gridCol').map((g) => pt(g.getAttribute('w')));
        el.rows = kids(tbl, A, 'tr').map((tr) => ({
          h: pt(tr.getAttribute('h')),
          cells: kids(tr, A, 'tc').map((tc) => {
            const paras = readParas(kid(tc, A, 'txBody'));
            const cell = { text: paras.map((p) => p.text).join('\n'), paras };
            if (tc.getAttribute('gridSpan')) cell.span = Number(tc.getAttribute('gridSpan'));
            if (tc.getAttribute('rowSpan')) cell.rowSpan = Number(tc.getAttribute('rowSpan'));
            if (tc.getAttribute('hMerge') === '1' || tc.getAttribute('vMerge') === '1') cell.merged = true;
            return cell;
          }),
        }));
      } else if (chart) {
        el.kind = 'chart';
        el.part = rels[chart.getAttributeNS(R, 'id') || chart.getAttribute('r:id')] || '';
      } else {
        el.kind = /ole/i.test(data?.getAttribute('uri') || '') ? 'ole' : 'graphic';
        el.uri = (data?.getAttribute('uri') || '').split('/').pop();
      }
    } else {
      const tx = kid(node, P, 'txBody');
      const paras = tx ? readParas(tx) : [];
      if (paras.some((p) => p.text.trim()) || nv.ph) {
        el.kind = paras.some((p) => p.text.trim()) ? 'text' : 'placeholder';
        el.paras = paras;
        el.text = paras.map((p) => p.text).join('\n');
        const bodyPr = tx && kid(tx, A, 'bodyPr');
        const lvl1 = tx && kid(kid(tx, A, 'lstStyle'), A, 'lvl1pPr');
        if (lvl1) {
          const lst = { ...runProps(kid(lvl1, A, 'defRPr')) };
          if (lvl1.getAttribute('algn')) lst.align = lvl1.getAttribute('algn');
          if (kid(lvl1, A, 'defRPr')?.getAttribute('b') === '0') lst.bold = false;
          if (Object.keys(lst).length) el.lst = lst;
        }
        if (bodyPr) {
          if (bodyPr.getAttribute('anchor')) el.anchor = bodyPr.getAttribute('anchor');
          const ins = ['lIns', 'tIns', 'rIns', 'bIns'].map((k) => (bodyPr.hasAttribute(k) ? pt(bodyPr.getAttribute(k)) : null));
          if (ins.some((v) => v != null)) el.insets = ins;
          const fit = kid(bodyPr, A, 'normAutofit') ? 'shrink' : kid(bodyPr, A, 'spAutoFit') ? 'grow' : kid(bodyPr, A, 'noAutofit') ? 'none' : '';
          if (fit) el.autofit = fit;
          if (bodyPr.getAttribute('wrap')) el.wrap = bodyPr.getAttribute('wrap');
          if (kid(bodyPr, A, 'normAutofit')?.getAttribute('fontScale')) el.fontScale = Number(kid(bodyPr, A, 'normAutofit').getAttribute('fontScale')) / 100000;
        }
      }
    }
    out.push(el);
  }
  return out;
}

/** 장 · 레이아웃 · 마스터 파트 하나 → { name, bg, shapes, clrMapOvr, showMasterSp } */
async function readPart(z, part) {
  const d = await z.doc(part);
  if (!d) return { part, name: '', shapes: [], bg: null };
  const root = d.documentElement;
  const cSld = kid(root, P, 'cSld');
  const rels = await z.rels(part);
  const bgNode = cSld && kid(cSld, P, 'bg');
  const bgPr = bgNode && kid(bgNode, P, 'bgPr');
  const bgRef = bgNode && kid(bgNode, P, 'bgRef');
  const bgBlip = bgPr && all(bgPr, A, 'blip')[0];
  const bgMedia = bgBlip ? rels[bgBlip.getAttributeNS(R, 'embed') || bgBlip.getAttribute('r:embed')] || '' : '';
  const bg = bgPr ? { fill: fillOf(bgPr) || 'other', ...(bgMedia ? { media: bgMedia } : {}) } : bgRef ? { ref: kid(bgRef, A, 'schemeClr')?.getAttribute('val') || kid(bgRef, A, 'srgbClr')?.getAttribute('val') || bgRef.getAttribute('idx') } : null;
  const out = { part, name: cSld?.getAttribute('name') || '', bg, shapes: cSld ? readTree(kid(cSld, P, 'spTree'), (b) => b, rels, []) : [] };
  if (root.getAttribute('type')) out.type = root.getAttribute('type');
  if (root.getAttribute('showMasterSp') === '0') out.showMasterSp = false;
  if (root.getAttribute('show') === '0') out.hidden = true;
  return out;
}

// ── 차트 ────────────────────────────────────────────

const CHART_TYPES = ['barChart', 'bar3DChart', 'lineChart', 'line3DChart', 'areaChart', 'area3DChart', 'pieChart', 'pie3DChart', 'doughnutChart', 'scatterChart', 'bubbleChart', 'radarChart', 'stockChart', 'surfaceChart', 'ofPieChart'];
const cache = (node, tag) => {
  // 범주는 여러 단(multiLvlStrCache)으로도 적힌다(pptxgenjs가 그렇게 쓴다) — 가장 안쪽 단을 읽는다
  const multi = node && all(node, C, 'multiLvlStrCache')[0];
  const holder = node && (all(node, C, 'numCache')[0] || all(node, C, 'strCache')[0] || all(node, C, 'numLit')[0] || all(node, C, 'strLit')[0] || (multi && kid(multi, C, 'lvl')));
  if (!holder) return [];
  const out = [];
  for (const p of kids(holder, C, 'pt')) out[Number(p.getAttribute('idx'))] = kid(p, C, 'v')?.textContent ?? '';
  return tag === 'num' ? Array.from(out, (v) => (v === undefined || v === '' ? null : Number(v))) : Array.from(out, (v) => v ?? '');
};

/** 차트 파트 → { part, types, isNative(내장 통합 문서), workbook, series: [{ type, name, cats, values, x?, y?, size? }] } */
export async function readChart(z, part) {
  const d = await z.doc(part);
  if (!d) return { part, types: [], isNative: false, series: [] };
  const rels = await z.relTypes(part);
  const book = rels.find((r) => !r.external && /embeddings\//.test(r.target));
  const out = { part, types: [], isNative: !!book && !!all(d, C, 'externalData')[0], workbook: book?.target || '', series: [] };
  const plot = all(d, C, 'plotArea')[0];
  for (const g of plot ? kids(plot, C) : []) {
    if (!CHART_TYPES.includes(g.localName)) continue;
    const dir = kid(g, C, 'barDir')?.getAttribute('val');
    const grouping = kid(g, C, 'grouping')?.getAttribute('val');
    const type = g.localName.replace(/Chart$/, '') + (dir === 'bar' ? '-h' : '') + (grouping && /stacked/i.test(grouping) ? `-${grouping}` : '');
    out.types.push(type);
    for (const ser of kids(g, C, 'ser')) {
      const s = { type, name: cache(kid(ser, C, 'tx'), 'str')[0] ?? '' };
      if (kid(ser, C, 'xVal')) {
        s.x = cache(kid(ser, C, 'xVal'), 'num');
        s.y = cache(kid(ser, C, 'yVal'), 'num');
        if (kid(ser, C, 'bubbleSize')) s.size = cache(kid(ser, C, 'bubbleSize'), 'num');
      } else {
        const cat = kid(ser, C, 'cat');
        s.cats = cat && all(cat, C, 'numCache')[0] ? cache(cat, 'num').map(String) : cache(cat, 'str');
        s.values = cache(kid(ser, C, 'val'), 'num');
      }
      out.series.push(s);
    }
  }
  return out;
}

// ── 문서 속성 ───────────────────────────────────────

/** docProps/custom.xml의 글 속성 → { 이름: 값 } */
export async function readCustomProps(z) {
  const d = await z.doc('docProps/custom.xml');
  const out = {};
  for (const p of d ? all(d, '*', 'property') : []) {
    const v = kids(p)[0];
    if (p.getAttribute('name') && v) out[p.getAttribute('name')] = v.textContent || '';
  }
  return out;
}

// ── 덱 전체 ─────────────────────────────────────────

/**
 * input = 파일 경로 또는 Buffer → {
 *   size: [w, h] pt, props: { 사용자 속성 }, app: 만든 프로그램,
 *   slides: [{ n, part, id(sldId), layout, master, name, bg, shapes, notes, hidden? }],
 *   layouts: { 파트: { part, name, type, master, bg, shapes, uses } },
 *   masters: { 파트: { part, name, bg, shapes, theme, clrMap, layouts: [파트], titleStyle, bodyStyle, otherStyle } },
 *   charts: { 파트: readChart 결과 }, media: [파트],
 * }
 * opts.charts = false면 차트 파트를 읽지 않는다.
 */
export async function readDeck(input, opts = {}) {
  const z = await openPptx(input);
  const pres = await z.doc('ppt/presentation.xml');
  const links = await z.rels('ppt/presentation.xml');
  const sz = all(pres, P, 'sldSz')[0];
  const size = [pt(sz?.getAttribute('cx') || 12192000), pt(sz?.getAttribute('cy') || 6858000)];
  const rid = (n) => n.getAttributeNS(R, 'id') || n.getAttribute('r:id');
  const deck = { size, props: await readCustomProps(z), app: '', slides: [], layouts: {}, masters: {}, charts: {}, media: z.names.filter((n) => n.startsWith('ppt/media/')) };
  const app = await z.doc('docProps/app.xml');
  deck.app = (app && all(app, '*', 'Application')[0]?.textContent) || '';
  const defStyle = all(pres, P, 'defaultTextStyle')[0];
  deck.defaultEaLnBrk = defStyle ? all(defStyle, A, 'lvl1pPr')[0]?.getAttribute('eaLnBrk') ?? null : null;

  const master = async (part) => {
    if (!part || deck.masters[part]) return deck.masters[part];
    const d = await z.doc(part);
    const base = await readPart(z, part);
    const r = await z.relTypes(part);
    const tx = d && all(d, P, 'txStyles')[0];
    const style = (tag) => {
      const lvl = tx && all(kid(tx, P, tag) || tx, A, 'lvl1pPr')[0];
      const def = lvl && kid(lvl, A, 'defRPr');
      return lvl ? { ...runProps(def), align: lvl.getAttribute('algn') || undefined, eaLnBrk: lvl.getAttribute('eaLnBrk') ?? undefined } : null;
    };
    const map = d && all(d, P, 'clrMap')[0];
    deck.masters[part] = {
      ...base,
      theme: r.find((x) => x.type === 'theme')?.target || '',
      clrMap: map ? Object.fromEntries(Array.from({ length: map.attributes.length }, (_, i) => [map.attributes.item(i).name, map.attributes.item(i).value])) : {},
      layouts: r.filter((x) => x.type === 'slideLayout').map((x) => x.target),
      titleStyle: style('titleStyle'),
      bodyStyle: style('bodyStyle'),
      otherStyle: style('otherStyle'),
    };
    return deck.masters[part];
  };
  const layout = async (part) => {
    if (!part || deck.layouts[part]) return deck.layouts[part];
    const base = await readPart(z, part);
    const m = (await z.relTypes(part)).find((x) => x.type === 'slideMaster')?.target || '';
    await master(m);
    deck.layouts[part] = { ...base, master: m, uses: 0 };
    return deck.layouts[part];
  };

  for (const m of all(pres, P, 'sldMasterId')) {
    const part = links[rid(m)];
    const got = await master(part);
    for (const l of got?.layouts || []) await layout(l);
  }
  let n = 0;
  for (const s of all(pres, P, 'sldId')) {
    const part = links[rid(s)];
    if (!part) continue;
    n += 1;
    const base = await readPart(z, part);
    const r = await z.relTypes(part);
    const lay = r.find((x) => x.type === 'slideLayout')?.target || '';
    const L = await layout(lay);
    if (L) L.uses += 1;
    const notesPart = r.find((x) => x.type === 'notesSlide')?.target;
    let notes = '';
    if (notesPart) {
      const nd = await readPart(z, notesPart);
      notes = nd.shapes.filter((x) => x.ph?.type === 'body').map((x) => x.text || '').join('\n').trim();
    }
    for (const sh of base.shapes) {
      if (sh.kind === 'chart' && sh.part && opts.charts !== false && !deck.charts[sh.part]) deck.charts[sh.part] = await readChart(z, sh.part);
    }
    deck.slides.push({ n, id: s.getAttribute('id'), ...base, layout: lay, master: L?.master || '', notes, links: r.filter((x) => x.external && x.type === 'hyperlink').length });
  }
  return deck;
}

/** 개체 하나의 글을 한 줄로(표는 칸을 「 | 」로) — 보고 · 대조용 */
export function shapeText(sh) {
  if (sh.kind === 'table') return sh.rows.map((r) => r.cells.map((c) => c.text).join(' | ')).join('\n');
  return sh.text || '';
}
