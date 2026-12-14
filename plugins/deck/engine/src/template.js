// 회사 PPTX 양식 분석 — 어느 레이아웃을 표지 · 간지 · 본문 · 맺음으로 쓰고, 본문을 어디에 그릴 수 있는지(안전 영역) 찾는다.
// 회사 마스터 · 레이아웃(배경 · 로고 · 머리 · 바닥글 · 쪽번호 · 제목 자리)은 그대로 쓰고, 본문은 우리 패턴이 안전 영역 안에 그린다.
// 분석 결과는 덱 폴더 brand/template.yaml(+ 양식 사본 brand/template.pptx)로 남고, 엔진은 그 파일만 읽는다:
//   값 층 tokens.js(격자 · 제목 글) → 패턴(common.js · frames.js) → 이식 post/template.js → 검사 check.js
//
// 1차 범위: 본문 레이아웃의 바탕이 밝은 양식, 슬라이드 높이 540~600pt. 벗어나면 ok: false와 사유를 돌려주고
// 부르는 쪽이 지금 방식(색 · 서체 · 로고만 — brand.js)으로 떨어진다.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { openPptx, readDeck } from './pptx-read.js';
import { decodePNG, luminance, rgbOf } from './png.js';
import { loadTokens } from './tokens.js';

export const TEMPLATE_DIR = 'brand';
export const TEMPLATE_YAML = 'brand/template.yaml';
export const TEMPLATE_PPTX = 'brand/template.pptx';
export const ROLES = ['cover', 'section', 'content', 'closing'];
export const ROLE_NAME = { cover: '표지', section: '간지', content: '본문', closing: '맺음' };

const r1 = (v) => Math.round(v * 10) / 10;
const isHex = (v) => /^[0-9A-F]{6}$/i.test(String(v || ''));
const lumOf = (hex) => luminance(...rgbOf(hex));
const INSETS = [7.2, 3.6, 7.2, 3.6]; // PowerPoint 기본 안 여백(왼 · 위 · 오 · 아래, pt)

/** 테마 파트 → { colors: { dk1 … folHlink }, fonts: { major, minor }(한글 글꼴 먼저) } */
async function readTheme(z, part) {
  const xml = part ? await z.text(part) : '';
  const colors = {};
  for (const k of ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']) {
    const m = xml.match(new RegExp(`<a:${k}>\\s*<a:(?:srgbClr\\s+val|sysClr\\b[^>]*?lastClr)="([0-9A-Fa-f]{6})"`));
    if (m) colors[k] = m[1].toUpperCase();
  }
  const font = (tag) => {
    const block = (xml.match(new RegExp(`<a:${tag}>([\\s\\S]*?)</a:${tag}>`)) || [])[1] || '';
    const face = (re) => (block.match(re) || [])[1] || '';
    return { latin: face(/<a:latin\b[^>]*typeface="([^"]*)"/), ea: face(/<a:font\b[^>]*script="Hang"[^>]*typeface="([^"]*)"/) || face(/<a:ea\b[^>]*typeface="([^"]*)"/) };
  };
  return { colors, fonts: { major: font('majorFont'), minor: font('minorFont') } };
}

/** 색 이름(테마 · 지도) 또는 hex → hex. 모르면 null */
function resolveColor(v, clrMap, theme) {
  if (!v) return null;
  if (isHex(v)) return String(v).toUpperCase();
  const key = String(v).toLowerCase();
  const mapped = { bg1: clrMap.bg1 || 'lt1', bg2: clrMap.bg2 || 'lt2', tx1: clrMap.tx1 || 'dk1', tx2: clrMap.tx2 || 'dk2' }[key] || Object.keys(theme.colors).find((k) => k.toLowerCase() === key) || '';
  return theme.colors[mapped] || null;
}

/** 글꼴 이름 — 테마 글꼴(+mj-lt · +mn-ea)은 풀어서. 한글 문서이므로 ea가 있으면 ea */
function resolveFont(face, theme) {
  if (!face) return '';
  const m = /^\+(mj|mn)-(lt|ea|cs)$/.exec(face);
  if (!m) return face;
  const f = theme.fonts[m[1] === 'mj' ? 'major' : 'minor'];
  return f.ea || f.latin || '';
}

const visible = (s) => !s.hidden && s.box && s.box[2] >= 0 && s.box[3] >= 0;
const titleLike = (t) => t === 'title' || t === 'ctrTitle';
const firstRun = (sh) => sh?.paras?.flatMap((p) => p.runs).find((r) => r.text && r.text.trim()) || null;
const pick = (...list) => list.find((v) => v != null && v !== '');

/** PNG 그림의 평균 밝기(0~1) — 풀 수 없으면 null */
async function imageLum(z, part) {
  if (!/\.png$/i.test(part || '')) return null;
  try {
    const buf = await z.bytes(part);
    const img = buf && decodePNG(buf);
    if (!img) return null;
    const { width, height, data } = img;
    const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 4000)));
    let sum = 0;
    let n = 0;
    for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 128) continue;
      sum += luminance(data[i], data[i + 1], data[i + 2]);
      n += 1;
    }
    return n ? sum / n : null;
  } catch {
    return null;
  }
}

const maxSize = (sh) => Math.max(0, ...(sh.paras || []).flatMap((p) => p.runs.filter((r) => r.text && r.text.trim()).map((r) => r.size || 0)));

/**
 * 제목 자리가 없는 레이아웃 — 그 레이아웃을 쓴 장들에서 제목으로 쓴 글 상자를 찾는다(디자이너가 글 상자로 제목을 그린 양식이 많다).
 * 본문형: 위쪽 30% 안에서 가장 큰 글이 절반 넘는 장에서 같은 자리 · 같은 크기일 때. 틀 장형(쓴 장이 적을 때): 장에서 가장 큰 글.
 * 반환 { shape, kind: 'top' | 'frame' } 또는 null
 */
function inferTitle(slides, [W, H]) {
  if (!slides.length) return null;
  // 번호(01 · 44%)만 든 글은 제목이 아니다 — 간지의 큰 번호, 본문의 큰 숫자
  const wordy = (x) => !/^[\d\s.,\-–·/%+]*$/.test(x.text || '');
  const texts = (s) => s.shapes.filter((x) => x.kind === 'text' && visible(x) && !['sldNum', 'ftr', 'dt'].includes(x.ph?.type) && x.box[2] > W * 0.2 && maxSize(x) > 0 && wordy(x));
  const bySize = (a, b) => maxSize(b) - maxSize(a) || a.box[1] - b.box[1];
  const median = (list) => list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)] || 0;
  const biggest = slides.map((s) => texts(s).sort(bySize)[0]).filter(Boolean);
  if (!biggest.length) return null;
  const top = new Map();
  for (const s of slides) {
    const c = texts(s).filter((x) => x.box[1] < H * 0.3).sort(bySize)[0];
    if (!c) continue;
    const k = `${Math.round(c.box[0] / 2)},${Math.round(c.box[1] / 2)}|${maxSize(c)}`;
    top.set(k, [...(top.get(k) || []), c]);
  }
  const best = [...top.values()].sort((a, b) => b.length - a.length)[0];
  // 본문형: 같은 자리 · 같은 크기의 위쪽 글이 절반 넘는 장에 있고, 그 장에서 가장 큰 글과 견줄 만할 때(아니면 작은 머리 이름표다)
  if (best && slides.length >= 2 && best.length >= Math.max(2, slides.length / 2) && maxSize(best[0]) >= median(biggest.map(maxSize)) * 0.6) {
    return { shape: best.slice().sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3])[0], kind: 'top' };
  }
  // 틀 장형: 장에서 가장 큰 글. 쓴 장이 많으면 같은 자리에 되풀이될 때만
  const size = median(biggest.map(maxSize));
  if (size < 18) return null;
  const same = biggest.filter((x) => maxSize(x) === size);
  if (slides.length > 6) {
    const at = new Map();
    for (const x of same) {
      const k = `${Math.round(x.box[0] / 4)},${Math.round(x.box[1] / 4)}`;
      at.set(k, [...(at.get(k) || []), x]);
    }
    const group = [...at.values()].sort((a, b) => b.length - a.length)[0];
    return group && group.length >= slides.length / 2 ? { shape: group[0], kind: 'frame' } : null;
  }
  return { shape: same[0], kind: 'frame' };
}

/** 레이아웃 하나를 풀어 쓴다 — 자리(마스터 상속) · 장식 · 바탕 · 제목 글 모양 · 안전 영역. slides: 이 레이아웃을 쓴 장 */
async function describe(z, L, M, theme, [W, H], slides = [], T = {}) {
  const color = (v) => resolveColor(v, M.clrMap || {}, theme);
  const own = L.shapes.filter(visible);
  const inherited = L.showMasterSp === false ? [] : M.shapes.filter((s) => !s.ph && visible(s));
  const masterPh = (...types) => M.shapes.find((s) => s.ph && types.includes(s.ph.type)) || null;
  const ownPh = (...types) => L.shapes.find((s) => s.ph && types.includes(s.ph.type)) || null;
  const boxOf = (sh, ...types) => sh?.box || masterPh(...types)?.box || null;

  // 장식: 자리 표시자가 아닌 도형 · 그림 · 선 · 글(바닥글을 글 상자로 그린 양식이 많다)
  const decor = [...inherited, ...own.filter((s) => !s.ph)].map((s) => ({ box: s.box.map(r1), kind: s.kind, fill: color(s.fill), stroke: s.line ? color(s.stroke) || '' : '', strokeW: s.strokeW || 0, media: s.media || '', text: (s.text || '').trim() }));

  // 바탕: 레이아웃 → 마스터 → 흰색. 장 전체를 덮는 도형 · 그림도 바탕으로 친다
  const raw = (p) => (p.bg ? p.bg.fill ?? p.bg.ref : null);
  let bg = color(raw(L)) || color(raw(M));
  let bgKind = bg ? 'color' : raw(L) || raw(M) || 'none';
  if (!bg && bgKind === 'none') bg = 'FFFFFF';
  let bgLum = bg ? lumOf(bg) : null;
  let bgMedia = L.bg?.media || (!L.bg && M.bg?.media) || '';
  if (!bg && bgMedia) bgLum = await imageLum(z, bgMedia);
  for (const d of decor) {
    const covers = d.box[0] <= 2 && d.box[1] <= 2 && d.box[0] + d.box[2] >= W - 2 && d.box[1] + d.box[3] >= H - 2;
    if (!covers) continue;
    d.cover = true;
    if (d.fill) [bg, bgKind, bgLum] = [d.fill, 'color', lumOf(d.fill)];
    else if (d.kind === 'pic') [bg, bgKind, bgLum, bgMedia] = [null, 'picture', await imageLum(z, d.media), d.media];
  }
  const parts = decor.filter((d) => !d.cover);
  /** 그 점 아래의 색 — 맨 위에 놓인 색 도형, 없으면 바탕 */
  const under = (x, y) => parts.filter((d) => d.fill && d.kind !== 'line' && x >= d.box[0] && x <= d.box[0] + d.box[2] && y >= d.box[1] && y <= d.box[1] + d.box[3]).at(-1)?.fill || bg;

  // 제목 자리
  const t = ownPh('title', 'ctrTitle');
  const mt = masterPh('title', 'ctrTitle');
  let title = null;
  if (t) {
    const box = boxOf(t, 'title', 'ctrTitle');
    const run = firstRun(t);
    const mrun = firstRun(mt);
    const ins = (t.insets || mt?.insets || []).map((v, i) => v ?? INSETS[i]);
    const size = pick(t.lst?.size, run?.size, mt?.lst?.size, mrun?.size, M.titleStyle?.size, 44);
    const align = { l: 'left', ctr: 'center', r: 'right', just: 'left' }[pick(t.lst?.align, t.paras?.[0]?.align, mt?.lst?.align, mt?.paras?.[0]?.align, M.titleStyle?.align, 'l')] || 'left';
    const anchor = { t: 'top', ctr: 'middle', b: 'bottom' }[pick(t.anchor, mt?.anchor, 't')] || 'top';
    if (box) {
      title = {
        type: t.ph.type, ...(t.ph.idx ? { idx: t.ph.idx } : {}),
        box: box.map(r1), size,
        color: color(pick(t.lst?.color, run?.color, mt?.lst?.color, mrun?.color, M.titleStyle?.color, 'tx1')) || '000000',
        bold: !!pick(t.lst?.bold, run?.bold, mt?.lst?.bold, mrun?.bold, M.titleStyle?.bold, false),
        align, anchor,
        insets: INSETS.map((v, i) => r1(ins[i] ?? v)),
        font: resolveFont(pick(t.lst?.eaFont, t.lst?.font, run?.eaFont, run?.font, mt?.lst?.eaFont, mt?.lst?.font, M.titleStyle?.eaFont, M.titleStyle?.font, '+mj-ea'), theme),
      };
      title.on = under(box[0] + Math.min(box[2] / 2, 40), box[1] + box[3] / 2);
    }
  }
  // 제목 자리가 없으면 장에서 짐작한다 — 장에 「주인 없는 제목 자리」로 그 자리에 넣는다
  let inferred = '';
  if (!title) {
    const got = inferTitle(slides, [W, H]);
    if (got) {
      const sh = got.shape;
      const run = sh.paras.flatMap((p) => p.runs).filter((r) => r.text && r.text.trim()).sort((a, b) => (b.size || 0) - (a.size || 0))[0];
      const ins = (sh.insets || []).map((v, i) => v ?? INSETS[i]);
      inferred = got.kind;
      title = {
        type: 'title', inferred: true,
        box: sh.box.map(r1), size: run.size,
        color: color(pick(run.color, 'tx1')) || '000000',
        bold: !!run.bold,
        align: { l: 'left', ctr: 'center', r: 'right' }[sh.paras.find((p) => p.text.trim())?.align || 'l'] || 'left',
        anchor: { t: 'top', ctr: 'middle', b: 'bottom' }[sh.anchor || 't'] || 'top',
        insets: INSETS.map((v, i) => r1(ins[i] ?? v)),
        font: resolveFont(pick(run.eaFont, run.font, '+mn-ea'), theme),
      };
      title.on = under(sh.box[0] + Math.min(sh.box[2] / 2, 40), sh.box[1] + sh.box[3] / 2);
    }
  }
  // 부제 자리(표지 · 간지) — subTitle, 없으면 제목 아래의 body
  const subPh = ownPh('subTitle') || (title && L.shapes.find((s) => s.ph?.type === 'body' && s.box && s.box[1] >= title.box[1] + title.box[3] - 4)) || null;
  const sub = subPh?.box ? { box: subPh.box.map(r1) } : null;
  // 쪽번호 · 바닥글 자리 — 레이아웃에 있어야 장에 보인다(pptxgenjs가 만든 양식은 마스터에만 둔다)
  const numPh = ownPh('sldNum') || masterPh('sldNum');
  const numBox = numPh && (numPh.box || masterPh('sldNum')?.box);
  const number = numBox ? { box: numBox.map(r1), from: ownPh('sldNum') ? 'layout' : 'master', ...(numPh.ph.idx ? { idx: numPh.ph.idx } : {}) } : null;
  const ftrPh = ownPh('ftr');
  const ftrBox = ftrPh && (ftrPh.box || masterPh('ftr')?.box);
  const footer = ftrBox ? { box: ftrBox.map(r1), text: (ftrPh.text || '').trim(), ...(ftrPh.ph.idx ? { idx: ftrPh.ph.idx } : {}) } : null;

  // 안전 영역 — 제목 아래 ~ 바닥글 위, 좌우 띠 · 위아래 띠 · 로고를 피한다
  const GAP = T['decor-gap'] ?? 12;
  const RAIL = T['rail-gap'] ?? 24;
  const EDGE = T.edge ?? 24;
  let left = title ? title.box[0] + title.insets[0] : EDGE * 2;
  let right = Math.min(W - EDGE, Math.max(title ? title.box[0] + title.box[2] - title.insets[2] : 0, W - left));
  let top = title ? title.box[1] + title.box[3] : EDGE * 2;
  let bottom = H - EDGE;
  const notes = [];
  // 좌우 세로 띠부터 — 띠 안에 든 장식(로고 따위)은 위아래 한계에 넣지 않는다
  const isRail = (d) => d.box[3] >= H * 0.6 && d.box[2] < W * 0.5;
  for (const d of parts.filter(isRail)) {
    const [x, , w] = d.box;
    if (x + w <= W * 0.45) left = Math.max(left, x + w + RAIL);
    else if (x >= W * 0.55) right = Math.min(right, x - RAIL);
  }
  for (const d of parts.filter((d) => !isRail(d))) {
    const [x, y, w, h] = d.box;
    if (x + w <= left || x >= right) continue;
    const isTall = h >= H * 0.6;
    const isWide = w >= W * 0.5;
    const mid = y + h / 2;
    if (mid < H * 0.35) {
      // 위쪽 띠 · 선 · 로고: 제목 자리와 겹치는 머리 영역이면 그 아래부터
      if (isWide || y < top) top = Math.max(top, y + h);
    } else if (mid > H * 0.7) {
      bottom = Math.min(bottom, y);
    } else if (!isTall && w * h > 0 && (w > W * 0.2 || h > H * 0.2)) {
      notes.push('본문 영역 한가운데에 장식이 있습니다');
    }
  }
  top += GAP;
  if (bottom < H - EDGE) bottom -= GAP;
  // 쪽번호 · 바닥글 자리(장에 실제로 그리는 것만): 출처 줄(왼쪽 10단)과 가로로 겹치면 그 위까지, 오른쪽 끝에 따로 있으면 같은 줄을 나눠 쓴다
  const srcRight = left + (right - left) * 0.84;
  for (const p of [number, footer?.text ? footer : null]) {
    if (p?.box && p.box[1] > H * 0.6 && p.box[0] < srcRight && p.box[0] + p.box[2] > left) bottom = Math.min(bottom, p.box[1] - 4);
  }
  const safe = [left, top, right - left, bottom - top].map(r1);

  // 제목 위에 구역 이름을 둘 자리가 있나(밝은 면 · 14pt 이상 · 다른 장식과 겹치지 않음)
  const labelTop = title ? title.box[1] - 22 : -1;
  const label = !!title && labelTop >= 8 && lumOf(under(left + 20, labelTop + 8) || 'FFFFFF') > 0.5 && lumOf(title.on || 'FFFFFF') > 0.5
    && !parts.some((d) => d.box[1] < title.box[1] && d.box[1] + d.box[3] > labelTop && d.box[0] < left + 300 && d.box[0] + d.box[2] > left);

  // 본문이 놓일 자리의 밝기 — 색을 모르는 그림 바탕이면 본문 글 색으로 짐작한다
  const bodyOn = under(safe[0] + safe[2] / 2, safe[1] + safe[3] / 2);
  let dark = bodyOn ? lumOf(bodyOn) < 0.4 : bgLum != null ? bgLum < 0.4 : null;
  if (dark == null) {
    const ink = color(pick(M.bodyStyle?.color, 'tx1'));
    dark = ink ? lumOf(ink) > 0.6 : null;
  }
  return {
    part: L.part, name: L.name || path.posix.basename(L.part, '.xml'), type: L.type || '', uses: L.uses || 0,
    bg: bg || null, bgKind, ...(bgMedia ? { bgMedia } : {}), dark, inferred,
    title, sub, number, footer,
    safe, label,
    decor: parts.map(({ box, kind, fill, stroke, strokeW, media }) => ({ box, kind, ...(fill ? { fill } : {}), ...(stroke ? { stroke, ...(strokeW ? { strokeW } : {}) } : {}), ...(media ? { media } : {}) })),
    notes,
  };
}

const NAME = {
  cover: /표지|title slide|제목 슬라이드|cover|opening/i,
  section: /간지|구역|section|divider|chapter|목차 구분/i,
  closing: /맺음|마무리|끝|closing|thank|감사|end\b|마지막/i,
  titleOnly: /제목만|title only/i,
  content: /제목 및 내용|title and content|본문|내용|content|body/i,
};

/** 역할마다 레이아웃 하나 — 종류(type) · 이름, 그것이 없으면 회사 덱에서 실제 쓴 자리(첫 장 · 마지막 장 · 사이 장)로 고른다 */
function pickRoles(layouts, slides) {
  const withTitle = layouts.filter((l) => l.title);
  const total = slides.length;
  const is = {
    cover: (l) => l.type === 'title' || NAME.cover.test(l.name),
    section: (l) => l.type === 'secHead' || NAME.section.test(l.name),
    closing: (l) => NAME.closing.test(l.name),
  };
  const frameLike = (l) => is.cover(l) || is.section(l) || is.closing(l) || l.inferred === 'frame';
  const best = (list, score) => list.map((l) => [score(l), l]).sort((a, b) => b[0] - a[0])[0]?.[1] || null;
  const of = (part) => layouts.find((l) => l.part === part) || null;

  // 본문: 실제로 많이 쓴 본문형 레이아웃이 먼저(회사가 정말 쓰는 모양), 다음이 「제목만」 → 「제목 및 내용」
  const bodyish = withTitle.filter((l) => !frameLike(l) && l.title.type === 'title');
  const content = best(bodyish, (l) => (l.type === 'titleOnly' || NAME.titleOnly.test(l.name) ? 60 : l.type === 'obj' || l.type === 'tx' || NAME.content.test(l.name) ? 40 : 10) + (total ? Math.round((l.uses / total) * 100) : 0) + (l.dark ? -200 : 0))
    || best(withTitle.filter((l) => !is.cover(l) && !is.section(l) && !is.closing(l)), (l) => l.uses);
  const first = slides[0] && of(slides[0].layout);
  // 마지막 장의 레이아웃은 본문형이 아닐 때만 맺음으로 본다(본문 장으로 끝나는 덱이 많다)
  const bodyLike = (l) => l === content || ['obj', 'tx', 'titleOnly', 'twoObj', 'twoTxTwoObj', 'objTx', 'picTx'].includes(l.type) || NAME.titleOnly.test(l.name) || NAME.content.test(l.name) || (l.sub && l.sub.box[3] > 200);
  const lastL = slides.length > 1 && of(slides.at(-1).layout);
  const last = lastL && lastL.title && !bodyLike(lastL) ? lastL : null;
  const cover = best(withTitle.filter(is.cover), (l) => l.uses + (l.type === 'title' ? 1 : 0)) || (first && first.title && first !== content ? first : null) || content;
  // 간지: 이름 · 종류 → 첫 장 · 마지막 장 사이에서 가장 많이 쓴 틀 장형 레이아웃 → 표지
  const between = new Map();
  for (const sl of slides.slice(1, -1)) {
    const l = of(sl.layout);
    if (l && l.title && l !== content && !bodyLike(l)) between.set(l, (between.get(l) || 0) + 1);
  }
  const section = best(withTitle.filter(is.section), (l) => l.uses + (l.type === 'secHead' ? 1 : 0)) || [...between.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || cover;
  const closing = best(withTitle.filter(is.closing), (l) => l.uses) || last || cover;
  return { cover, section, content, closing };
}

/** 가장 가까운 크기 묶음(design/base.yaml sizes) — 높이 595pt 안팎이면 a4, 아니면 폭으로 16x9 · 4x3. 캔버스 자체는 양식 것을 그대로 쓴다 */
const sizeKey = (W, H) => (H > 570 ? 'a4' : W >= 900 ? '16x9' : '4x3');

/**
 * 회사 PPTX(경로 · Buffer) → 분석 결과.
 * { ok, why: [쓸 수 없는 까닭], notes: [알릴 것], size, canvas: [W, H], master, theme, fonts: { title, body }, colors, roles: { cover · section · content · closing }, layouts: [이름 · 쓰임] }
 */
export async function analyzeTemplate(input) {
  const z = await openPptx(input);
  const deck = await readDeck(input, { charts: false });
  const [W, H] = deck.size;
  // 마스터가 여럿이면 장이 가장 많이 쓰는 것(같으면 첫째)
  const masters = Object.values(deck.masters);
  if (!masters.length) throw new Error('슬라이드 마스터가 없는 파일입니다');
  const usesOf = (m) => m.layouts.reduce((n, p) => n + (deck.layouts[p]?.uses || 0), 0);
  const M = masters.slice().sort((a, b) => usesOf(b) - usesOf(a))[0];
  const theme = await readTheme(z, M.theme);
  const layouts = [];
  const T = loadTokens({}).fm.template || {}; // 장식과 본문 사이 간격(design/base.yaml template)
  for (const p of M.layouts) if (deck.layouts[p] && !deck.layouts[p].hidden) layouts.push(await describe(z, deck.layouts[p], M, theme, [W, H], deck.slides.filter((sl) => sl.layout === p), T));
  const roles = pickRoles(layouts, deck.slides.filter((s) => deck.layouts[s.layout]?.master === M.part));

  const why = [];
  const notes = [];
  const c = roles.content;
  if (H < 539 || H > 600 || W < 719 || W > 961) why.push(`슬라이드 크기(${r1(W / 72)} × ${r1(H / 72)}in)가 지원 범위 밖입니다 — 16:9(13.33 × 7.5in) · 4:3(10 × 7.5in) · A4 가로를 지원합니다`);
  if (!c) why.push('제목 자리가 있는 본문 레이아웃을 찾지 못했습니다');
  else {
    if (c.dark) why.push(`본문 레이아웃(${c.name})의 바탕이 어둡습니다 — 지금은 밝은 본문 양식만 그대로 씁니다`);
    if (c.dark == null) notes.push(`본문 레이아웃(${c.name})의 바탕이 그림이라 밝기를 알 수 없어 밝은 것으로 보았습니다`);
    if (c.safe[2] < W * 0.6 || c.safe[3] < H * 0.45) why.push(`본문을 그릴 자리가 좁습니다(${Math.round(c.safe[2])} × ${Math.round(c.safe[3])}pt)`);
    if (c.title.box[3] < c.title.size * 1.1) notes.push('제목 자리가 낮아 제목은 한 줄로 씁니다');
    for (const n of c.notes) notes.push(`${c.name}: ${n}`);
    if (c.title.inferred) notes.push(`본문 레이아웃(${c.name})에 제목 자리가 없어, 회사 덱이 제목을 둔 자리(위 ${Math.round(c.title.box[1])}pt · ${c.title.size}pt)를 따랐습니다`);
  }
  if (masters.length > 1) notes.push(`슬라이드 마스터가 ${masters.length}개입니다 — 장이 가장 많이 쓰는 마스터만 씁니다`);
  for (const k of ROLES) if (roles[k] && k !== 'content' && roles[k] === roles.content) notes.push(`${ROLE_NAME[k]}에 맞는 레이아웃이 따로 없어 본문 레이아웃을 씁니다`);
  const titleFont = c?.title.font || theme.fonts.major.ea || theme.fonts.major.latin || '';
  // 양식이 정한 서체 이름들(테마의 영문 · 한글 + 마스터 · 고른 레이아웃에 적힌 것) — 쪽번호 · 바닥글 · 양식에 적힌 글은 이 서체로 그려진다
  const faces = new Set([theme.fonts.major.latin, theme.fonts.major.ea, theme.fonts.minor.latin, theme.fonts.minor.ea].filter(Boolean));
  for (const part of new Set([M.part, ...ROLES.map((k) => roles[k]?.part).filter(Boolean)])) {
    for (const m of (await z.text(part)).matchAll(/\btypeface="([^"+][^"]*)"/g)) faces.add(m[1]);
  }
  return {
    ok: !why.length, why, notes,
    size: sizeKey(W, H), canvas: [r1(W), r1(H)],
    master: M.part, theme: M.theme,
    fonts: { title: titleFont, body: theme.fonts.minor.ea || theme.fonts.minor.latin || '', faces: [...faces] },
    colors: theme.colors,
    roles: Object.fromEntries(ROLES.map((k) => [k, roles[k] || null])),
    layouts: layouts.map((l) => ({ part: l.part, name: l.name, type: l.type, uses: l.uses, hasTitle: !!l.title, dark: l.dark })),
    slides: deck.slides.length,
  };
}

/** 사람이 읽는 요약 — 명령 출력과 작업 화면이 같이 쓴다 */
export function templateSummary(a) {
  const lines = [`양식: 슬라이드 ${a.canvas[0]} × ${a.canvas[1]}pt(${a.size}) · 레이아웃 ${a.layouts.length}개 · 예시 장 ${a.slides}장`];
  for (const k of ROLES) {
    const r = a.roles[k];
    lines.push(`  ${ROLE_NAME[k]} ← ${r ? `「${r.name}」${r.uses ? `(${r.uses}장에서 씀)` : ''} · 제목 ${r.title.size}pt ${r.dark ? '· 어두운 면' : ''}`.trim() : '없음'}`);
  }
  const c = a.roles.content;
  if (c) lines.push(`  본문을 그릴 자리: 왼쪽 ${Math.round(c.safe[0])} · 위 ${Math.round(c.safe[1])} · 폭 ${Math.round(c.safe[2])} · 높이 ${Math.round(c.safe[3])}pt${c.number ? ' · 쪽번호는 양식 것' : ''}${c.footer?.text ? ` · 바닥글 「${c.footer.text}」` : ''}`);
  if (a.fonts.title) lines.push(`  제목 서체: ${a.fonts.title}`);
  for (const n of a.notes) lines.push(`  알림: ${n}`);
  for (const w of a.why) lines.push(`  쓸 수 없음: ${w}`);
  return lines.join('\n');
}

/**
 * 덱 폴더에 양식을 둔다 — brand/template.pptx(사본) · brand/template.yaml(엔진이 읽는 값). 쓸 수 없는 양식이면 쓰지 않고 사유를 던진다.
 * 반환 { file(yaml 경로), rel: 'brand/template.yaml', analysis }
 */
export async function writeTemplate(deckDir, input, { source = '' } = {}) {
  const buf = Buffer.isBuffer(input) ? input : fs.readFileSync(input);
  const a = await analyzeTemplate(buf);
  if (!a.ok) throw Object.assign(new Error(`이 양식은 그대로 쓸 수 없습니다 — ${a.why.join(' · ')}. 색 · 제목 서체 · 로고만 가져옵니다(deck brand)`), { analysis: a });
  const dir = path.join(deckDir, TEMPLATE_DIR);
  fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
  fs.writeFileSync(path.join(deckDir, TEMPLATE_PPTX), buf);
  // 미리 보기가 바탕에 깔 그림(로고 · 바탕 사진)을 풀어 둔다 — 브라우저가 못 그리는 형식(emf · wmf)은 건너뛴다
  const z = await openPptx(buf);
  const files = new Map();
  const media = async (part) => {
    if (!part || !/\.(png|jpe?g|gif|svg)$/i.test(part)) return '';
    if (!files.has(part)) {
      const bytes = await z.bytes(part);
      const rel = `${TEMPLATE_DIR}/media/${path.posix.basename(part)}`;
      if (bytes) fs.writeFileSync(path.join(deckDir, rel), bytes);
      files.set(part, bytes ? rel : '');
    }
    return files.get(part);
  };
  const role = async (r) => {
    if (!r) return null;
    const decor = [];
    for (const d of r.decor) {
      const { media: part, ...rest } = d;
      const file = await media(part);
      decor.push({ ...rest, ...(file ? { file } : {}) });
    }
    const bgFile = await media(r.bgMedia);
    return {
      layout: r.name, part: r.part, dark: !!r.dark, ...(r.bg ? { bg: r.bg } : {}), ...(bgFile ? { bgFile } : {}),
      title: r.title, ...(r.sub ? { sub: r.sub } : {}), ...(r.number ? { number: r.number } : {}), ...(r.footer ? { footer: r.footer } : {}),
      safe: r.safe, label: r.label, decor,
    };
  };
  const roles = {};
  for (const k of ROLES) roles[k] = await role(a.roles[k]);
  // 강조색 기본값: 회사 덱이 실제로 쓴 색 가운데 가장 두드러진 것(brand.js) — deck.accent를 적으면 그 값이 이긴다
  let accent = '';
  try {
    const { extractBrand } = await import('./brand.js');
    accent = (await extractBrand(buf)).colors.find((c) => c.from !== 'theme')?.hex || '';
  } catch { /* 색을 못 뽑으면 기본 강조색 */ }
  const data = {
    source: source || (Buffer.isBuffer(input) ? 'template.pptx' : path.basename(input)),
    sha: crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16),
    size: a.size, canvas: a.canvas, master: a.master, theme: a.theme,
    fonts: a.fonts, colors: a.colors, ...(accent ? { accent } : {}),
    roles,
    notes: a.notes,
  };
  const file = path.join(deckDir, TEMPLATE_YAML);
  fs.writeFileSync(file, `# bin/deck template이 만든 파일 — 회사 양식의 어느 레이아웃을 어느 역할로 쓰고 본문을 어디에 그리는지. 손으로 고치지 않고 양식을 바꾸면 명령을 다시 돌린다\n${yaml.dump(data, { lineWidth: 200, flowLevel: 4 })}`);
  return { file, rel: TEMPLATE_YAML, analysis: a };
}

/** 덱이 쓰는 양식(deck.template) 읽기 — 없으면 null. 사본이 없거나 지문이 다르면 멈춘다 */
export function loadTemplate(deckDir, rel) {
  if (!rel) return null;
  const file = path.isAbsolute(rel) ? rel : path.join(deckDir, rel);
  if (!fs.existsSync(file)) throw new Error(`양식 파일이 없습니다: ${rel} — bin/deck template <회사.pptx>로 다시 만듭니다`);
  const t = yaml.load(fs.readFileSync(file, 'utf8'));
  if (!t?.roles?.content?.title || !Array.isArray(t.canvas)) throw new Error(`양식 파일을 읽지 못했습니다: ${rel} — bin/deck template <회사.pptx>로 다시 만듭니다`);
  const pptx = path.join(path.dirname(file), 'template.pptx');
  if (!fs.existsSync(pptx)) throw new Error(`양식 사본이 없습니다: ${path.relative(deckDir, pptx)} — bin/deck template <회사.pptx>로 다시 만듭니다`);
  return { ...t, file, pptx };
}

/** 패턴 → 양식 역할 */
export const roleOf = (pattern) => ({ cover: 'cover', section: 'section', statement: 'section', closing: 'closing' }[pattern] || 'content');
