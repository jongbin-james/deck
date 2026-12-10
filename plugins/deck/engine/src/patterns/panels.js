// 칸 배치(panels) — DESIGN.md §4.2 「조밀 읽기형」. 본문을 칸 2–6개(2행 이하)로 나누고, 칸마다 제목(선택) + 구성 요소 하나.
// 구성 요소: table · chart · list · text · cards(작은 카드) · flow · image · kpi · hierarchy · logos · gantt
// 표 · 차트 · 위계는 원래 패턴 빌더를 칸 영역에 그대로 부른다(요소 id = `${장}.p${칸}.chart` — 차트 파트 이름이 겹치지 않게).
// 간격 · 색 · 한도는 DESIGN.md 앞머리 panel · card · diagram · table · chart 토큰에서만 온다.
import { text, icon, unitGap } from './common.js';
import { layoutText, lineWidth } from '../text.js';
import { loadFont } from '../fonts.js';
import { chart as chartPattern, table as tablePattern } from './data.js';
import { flow as flowPattern, stepIcons, maxNodes } from './diagrams.js';
import { hierarchy as hierarchyPattern } from './structures.js';
import { imageEl } from '../images.js';
import { drawGantt, GANTT_SCHEMA } from './gantt.js';
import { checkStepIcons } from '../icons.js';

const strong = (ctx) => ctx.tokens.fm.weights.strong;
const pick = (ctx, v) => (v && typeof v === 'object' ? v[ctx.tokens.mode] : v);
const P = (ctx) => ctx.tokens.fm.panel;

export const PANEL_KINDS = ['table', 'chart', 'list', 'text', 'cards', 'flow', 'image', 'kpi', 'hierarchy', 'logos', 'gantt'];

/** 칸의 구성 요소 이름들(정상이면 하나) */
export const kindsOf = (cell) => PANEL_KINDS.filter((k) => cell && cell[k] != null);

/** 배치 서명(AT-24): 배치 + 칸 구성 요소 — 같은 서명이 이어지면 같은 장처럼 보인다 */
export function panelSignature(s) {
  const p = s.panels || {};
  const cells = p.cells || [];
  return `${p.layout || defaultLayout(cells.length)}|${cells.map((c) => kindsOf(c).join('/') || '?').join(',')}`;
}

function defaultLayout(n) {
  return { 2: '2', 3: '3', 4: '2+2', 5: '5', 6: '3+3' }[n] || String(n);
}

/**
 * 배치 계산: 칸 상자 [{ x, y, w, h }] (칸 순서대로). 문제는 issues에 문자열로
 * layout: 「3」(한 줄 3칸) · 「2+3」(위 2 · 아래 3) · 「L」(첫 칸이 왼쪽 두 줄 높이, 나머지는 오른쪽) · 「R」(마지막 칸이 오른쪽 두 줄 높이)
 * cell.span: 같은 줄 안 폭 비율(기본 1) · heights: [위, 아래] 높이 비율 · split: [왼, 오] L · R의 폭 비율
 */
export function panelBoxes(p, a, { gap, maxRows = 2 }) {
  const cells = p.cells || [];
  const n = cells.length;
  const issues = [];
  const layout = String(p.layout || defaultLayout(n));
  const boxes = new Array(n);
  const rowHeights = (k, y0, h0) => {
    const hw = p.heights && p.heights.length === k ? p.heights : new Array(k).fill(1);
    const sum = hw.reduce((x, y) => x + y, 0);
    const out = [];
    let y = y0;
    for (let r = 0; r < k; r++) {
      const h = ((h0 - gap * (k - 1)) * hw[r]) / sum;
      out.push({ y, h });
      y += h + gap;
    }
    return out;
  };
  const placeRow = (idx, x0, w0, y, h) => {
    const spans = idx.map((i) => cells[i].span || 1);
    const sum = spans.reduce((x, y2) => x + y2, 0);
    let x = x0;
    idx.forEach((i, j) => {
      const w = ((w0 - gap * (idx.length - 1)) * spans[j]) / sum;
      boxes[i] = { x, y, w, h };
      x += w + gap;
    });
  };
  if (layout === 'L' || layout === 'R') {
    if (n < 3) issues.push(`layout ${layout}은 칸 3개 이상`);
    const tall = layout === 'L' ? 0 : n - 1;
    const rest = cells.map((_, i) => i).filter((i) => i !== tall);
    const sp = p.split && p.split.length === 2 ? p.split : [1, 1];
    const [lw, rw] = sp.map((v) => ((a.w - gap) * v) / (sp[0] + sp[1]));
    const tallX = layout === 'L' ? a.x : a.x + lw + gap;
    const restX = layout === 'L' ? a.x + lw + gap : a.x;
    const tallW = layout === 'L' ? lw : rw;
    const restW = layout === 'L' ? rw : lw;
    boxes[tall] = { x: tallX, y: a.y, w: tallW, h: a.h };
    const top = Math.floor(rest.length / 2);
    const rows = top ? [rest.slice(0, top), rest.slice(top)] : [rest];
    const hs = rowHeights(rows.length, a.y, a.h);
    rows.forEach((idx, r) => placeRow(idx, restX, restW, hs[r].y, hs[r].h));
    return { boxes, issues, rows: rows.length, layout };
  }
  const m = layout.match(/^(\d)(?:\+(\d))?$/);
  if (!m) {
    issues.push(`layout 「${layout}」을 모릅니다 — 「3」 「2+3」 「L」 「R」 형식`);
    return { boxes: [], issues, rows: 0, layout };
  }
  const counts = [Number(m[1]), ...(m[2] ? [Number(m[2])] : [])];
  if (counts.length > maxRows) issues.push(`칸 줄 ${counts.length}개 > ${maxRows}`);
  const total = counts.reduce((x, y) => x + y, 0);
  if (total !== n) {
    issues.push(`layout 「${layout}」은 칸 ${total}개인데 cells는 ${n}개`);
    return { boxes: [], issues, rows: counts.length, layout };
  }
  const hs = rowHeights(counts.length, a.y, a.h);
  let i0 = 0;
  counts.forEach((k, r) => {
    placeRow(Array.from({ length: k }, (_, j) => i0 + j), a.x, a.w, hs[r].y, hs[r].h);
    i0 += k;
  });
  return { boxes, issues, rows: counts.length, layout };
}

// ── 숫자 + 단위(기준선 맞춤) ────────────────────────────────
function baselineRatio(ps) {
  const f = loadFont(ps);
  return f.ascent / (f.ascent - f.descent);
}
const valuePad = (vs) => Math.ceil(vs.size * 0.06);
function valueWidth(ctx, it, role, unitRole) {
  const vs = ctx.tokens.style(role);
  let w = lineWidth(ctx.tokens, role, String(it.value)) + valuePad(vs);
  if (it.unit) w += unitGap(ctx.tokens) + lineWidth(ctx.tokens, unitRole, it.unit, strong(ctx)) + Math.ceil(ctx.tokens.style(unitRole).size * 0.2);
  return w;
}
function valueUnit(ctx, id, x, y, it, role, unitRole, color) {
  const { tokens } = ctx;
  const vs = tokens.style(role);
  const val = String(it.value);
  const vw = lineWidth(tokens, role, val) + valuePad(vs);
  const els = [text(ctx, `${id}.value`, role, { x, y, w: vw }, [val], { maxLines: 1, color, nowrap: true })];
  if (it.unit) {
    const us = tokens.style(unitRole, { weight: strong(ctx) });
    const uw = lineWidth(tokens, unitRole, it.unit, strong(ctx)) + Math.ceil(us.size * 0.2);
    const base = y + vs.lineSpacing * baselineRatio(vs.ps);
    const uy = base - us.lineSpacing * baselineRatio(us.ps);
    els.push(text(ctx, `${id}.unit`, unitRole, { x: x + vw + unitGap(tokens), y: uy, w: uw }, [it.unit], { maxLines: 1, weight: strong(ctx), color, nowrap: true }));
  }
  return { els, h: vs.lineSpacing };
}

// ── 구성 요소 ───────────────────────────────────────────────
const C = {};

C.table = (ctx, sid, t, A) => {
  const maxC = Math.min(ctx.tokens.fm.table['max-cols'], Math.max(2, Math.floor(A.w / P(ctx)['table-col-min'])));
  if ((t.columns || []).length > maxC) ctx.issue('error', `${sid}.table`, `칸 폭 ${A.w.toFixed(0)}pt에 표 ${t.columns.length}열 > ${maxC}열 — 열을 줄이거나 칸을 넓힙니다(span)`, 'DV-24');
  return tablePattern.build(ctx, { id: sid, table: t }, A);
};

C.chart = (ctx, sid, c, A) => chartPattern.build(ctx, { id: sid, chart: c }, A);

C.hierarchy = (ctx, sid, h, A) => hierarchyPattern.build(ctx, { id: sid, hierarchy: h }, A);

C.text = (ctx, sid, t, A) => {
  const paras = Array.isArray(t) ? t : [t];
  return [text(ctx, `${sid}.text`, 'body', { x: A.x, y: A.y, w: A.w, h: A.h }, paras, { paraGap: ctx.tokens.card().listGap })];
};

/** 목록: 글머리 점 · 이름(600) + 설명 · 날짜 목록(왼쪽 날짜 칸) */
C.list = (ctx, sid, L, A) => {
  const { tokens } = ctx;
  const role = L.role || 'body';
  const ls = tokens.style(role).lineSpacing;
  const base = tokens.fm.spacing.base;
  const items = L.items.map((it) => (typeof it === 'string' ? { text: it } : it));
  const dated = items.some((it) => it.date != null);
  const els = [];
  let dateW = 0;
  if (dated) dateW = Math.max(...items.map((it) => lineWidth(tokens, role, String(it.date ?? ''), strong(ctx)))) + 3 * base;
  const m = P(ctx)['list-marker'];
  const tx = A.x + (dated ? dateW : m + 2 * base);
  const tw = A.x + A.w - tx;
  let y = A.y;
  items.forEach((it, k) => {
    const id = `${sid}.item${k + 1}`;
    const paras = [];
    if (it.label) {
      paras.push({ text: it.label, role, weight: strong(ctx), color: 'ink' });
      if (it.desc) paras.push({ text: it.desc, role, color: 'ink-2', gapBefore: 2 });
    } else paras.push({ text: String(it.text ?? ''), role });
    const el = text(ctx, id, role, { x: tx, y, w: tw }, paras);
    els.push(el);
    if (dated) els.push(text(ctx, `${id}.date`, role, { x: A.x, y, w: dateW - base }, [String(it.date ?? '')], { maxLines: 1, weight: strong(ctx), color: 'accent' }));
    else els.push({ kind: 'rect', id: `${id}.mark`, x: A.x, y: y + ls / 2 - m / 2, w: m, h: m, fill: tokens.fm.diagram.line });
    y += el.h + tokens.card().listGap;
  });
  return els;
};

/** 작은 카드(칸 안): 값 = title 크기 · 단위 = body 600 · 이름 = body 600 · 설명 = caption — 카드 면은 칸을 채우고 글은 위에서부터 */
C.cards = (ctx, sid, K, A, faces) => {
  const { tokens } = ctx;
  const CT = tokens.card();
  const items = K.items;
  const n = items.length;
  const max = Math.min(P(ctx)['card-max'], tokens.fm.card['max-items']);
  if (n > max) ctx.issue('error', `${sid}.cards`, `칸 안 카드 ${n}개 > ${max}개`, 'SPEC');
  const g = CT.gap;
  const fitsRow = (A.w - g * (n - 1)) / n >= P(ctx)['card-min'];
  const cols = Math.min(K.columns || (fitsRow ? n : 1), n);
  const rows = Math.ceil(n / cols);
  const w = (A.w - g * (cols - 1)) / cols;
  const inner = w - 2 * CT.pad;
  const { used } = checkStepIcons(items);
  for (const msg of checkStepIcons(items).problems) ctx.issue('error', `${sid}.cards`, `${msg}(DV-13)`, 'DV-13');
  const ic = used ? tokens.icon() : null;
  for (const it of items) if (it.value != null && valueWidth(ctx, it, 'title', 'body') > inner + 0.5) ctx.issue('error', `${sid}.cards`, `숫자 「${it.value}${it.unit || ''}」가 카드 안쪽 폭 ${inner.toFixed(0)}pt를 넘습니다 — 짧게 쓰거나 카드를 세로로 쌓습니다(columns: 1)`, 'DS-12');
  const parasOf = (it, hero) => {
    const p = [{ text: it.label, role: 'body', weight: strong(ctx), color: hero ? 'on-accent' : 'ink' }];
    if (it.desc) p.push({ text: it.desc, role: 'caption', color: hero ? 'on-accent' : 'ink-2', gapBefore: 2 });
    return p;
  };
  const vs = tokens.style('title');
  const nat = Math.max(...items.map((it) => 2 * CT.pad + (ic ? ic.size + ic.gap : 0) + (it.value != null ? vs.lineSpacing + CT.stack : 0) + layoutText(tokens, { role: 'body', paras: parasOf(it, false), w: inner }).height));
  const rowH = Math.max(nat, (A.h - g * (rows - 1)) / rows);
  const els = [];
  if (K.highlight != null) faces.n += 1;
  items.forEach((it, i) => {
    const hero = K.highlight === i;
    const r = Math.floor(i / cols);
    const c = i % cols;
    const x = A.x + c * (w + g);
    const y0 = A.y + r * (rowH + g);
    const id = `${sid}.card${i + 1}`;
    els.push({ kind: 'rect', id: `${id}.box`, x, y: y0, w, h: rowH, fill: hero ? CT.highlightFill : CT.fill, radius: tokens.fm.radius.box });
    let y = y0 + CT.pad;
    if (ic && it.icon) {
      const ie = icon(ctx, `${id}.icon`, it.icon, x + CT.pad, y, { color: hero ? 'on-accent' : undefined });
      if (ie) els.push(ie);
      y += ic.size + ic.gap;
    }
    if (it.value != null) {
      const vu = valueUnit(ctx, id, x + CT.pad, y, it, 'title', 'body', hero ? 'on-accent' : 'accent');
      els.push(...vu.els);
      y += vu.h + CT.stack;
    }
    // 이름 · 설명은 숫자 · 아이콘 바로 아래 — 남는 높이는 카드 아래쪽(엔진 목록 #44)
    els.push(text(ctx, `${id}.text`, 'body', { x: x + CT.pad, y, w: inner, h: y0 + rowH - CT.pad - y }, parasOf(it, hero), { valign: 'top' }));
  });
  return els;
};

/** 큰 숫자 하나(칸을 채우는 면): 값 = number 크기(넘치면 title), 단위 = title(값이 title이면 body) */
C.kpi = (ctx, sid, k, A, faces) => {
  const { tokens } = ctx;
  const CT = tokens.card();
  const inner = A.w - 2 * CT.pad;
  const paras = [{ text: k.label, role: 'body', weight: strong(ctx), color: k.highlight ? 'on-accent' : 'ink' }];
  if (k.desc) paras.push({ text: k.desc, role: 'body', color: k.highlight ? 'on-accent' : 'ink-2', gapBefore: 2 });
  const textH = layoutText(tokens, { role: 'body', paras, w: inner }).height;
  // number 크기는 폭과 높이가 모두 들어갈 때만 — 아니면 title 크기
  const fits = (role, ur) => valueWidth(ctx, k, role, ur) <= inner + 0.5;
  const tall = (role) => 2 * CT.pad + tokens.style(role).lineSpacing + CT.stack + textH <= A.h + 0.5;
  const [role, unitRole] = fits('number', 'title') && tall('number') ? ['number', 'title'] : ['title', 'body'];
  if (!fits(role, unitRole)) ctx.issue('error', `${sid}.kpi`, `숫자 「${k.value}${k.unit || ''}」가 칸 안쪽 폭 ${inner.toFixed(0)}pt를 넘습니다`, 'DS-12');
  const hero = !!k.highlight;
  if (hero) faces.n += 1;
  const els = [{ kind: 'rect', id: `${sid}.kpi.box`, x: A.x, y: A.y, w: A.w, h: A.h, fill: hero ? CT.highlightFill : CT.fill, radius: tokens.fm.radius.box }];
  let y = A.y + CT.pad;
  const vu = valueUnit(ctx, `${sid}.kpi`, A.x + CT.pad, y, k, role, unitRole, hero ? 'on-accent' : 'accent');
  els.push(...vu.els);
  y += vu.h + CT.stack;
  els.push(text(ctx, `${sid}.kpi.text`, 'body', { x: A.x + CT.pad, y, w: inner, h: A.y + A.h - CT.pad - y }, paras, { valign: 'top' }));
  return els;
};

/** 흐름(칸 안): 노드 폭이 node-min보다 좁으면 세로 흐름. 흐름은 칸 위끝에서 시작한다 — 옆 칸 구성 요소와 시작선이 같게(DS-44 · 엔진 목록 #46) */
C.flow = (ctx, sid, f, A, faces) => {
  const { tokens, grid } = ctx;
  const PP = P(ctx);
  const n = f.steps.length;
  maxNodes(ctx, { id: sid }, n, `${sid}.flow`);
  const ic = stepIcons(ctx, f.steps, `${sid}.flow`);
  if (f.highlight != null) faces.n += 1;
  const pad = tokens.diagram().nodePad;
  const inset = [pad, pad, pad, pad + (ic ? ic.size + ic.gap : 0)];
  const base = tokens.fm.spacing.base;
  const rowW = (A.w - PP['flow-gap'] * (n - 1)) / n;
  const parasOf = (st, hi) => {
    const p = [{ text: st.label, role: 'body', weight: strong(ctx), color: hi ? 'on-accent' : 'ink' }];
    if (st.desc) p.push({ text: st.desc, role: 'caption', gapBefore: 2, color: hi ? 'on-accent' : 'ink-2' });
    return p;
  };
  // 방향: 노드 폭이 node-min 이상이면 가로, 아니면 세로 — 세로가 칸 높이에 안 들어가면 가로
  const colH = () => f.steps.reduce((t, st) => t + layoutText(tokens, { role: 'body', paras: parasOf(st, false), w: A.w - inset[0] - inset[1] }).height + inset[2] + inset[3], 0) + PP['flow-gap-v'] * (n - 1);
  const dir = f.direction || (rowW >= PP['node-min'] || colH() > A.h ? 'row' : 'column');
  const els = [];
  const line = { color: tokens.fm.diagram.line, width: tokens.fm.stroke.rule, tail: 'triangle' };
  const node = (i, box) => {
    const hi = f.highlight === i;
    els.push(text(ctx, `${sid}.step${i + 1}`, 'body', box, parasOf(f.steps[i], hi), { inset, shape: { fill: hi ? 'accent' : tokens.fm.diagram['node-fill'], radius: tokens.fm.radius.node } }));
    if (ic) {
      const ie = icon(ctx, `${sid}.icon${i + 1}`, f.steps[i].icon, box.x + pad, box.y + pad, { color: hi ? 'on-accent' : undefined });
      if (ie) els.push(ie);
    }
  };
  if (dir === 'row') {
    const w = rowW;
    const h = Math.max(...f.steps.map((st, i) => text(ctx, `${sid}.probe${i}`, 'body', { x: 0, y: 0, w }, parasOf(st, false), { inset }).h));
    const top = A.y;
    for (let i = 0; i < n; i++) {
      const x = A.x + i * (w + PP['flow-gap']);
      node(i, { x, y: top, w, h });
      if (i < n - 1) els.push({ kind: 'line', id: `${sid}.arrow${i + 1}`, x1: x + w + base, y1: top + h / 2, x2: x + w + PP['flow-gap'] - base, y2: top + h / 2, ...line });
    }
    return els;
  }
  const gap = PP['flow-gap-v'];
  const hs = f.steps.map((st, i) => text(ctx, `${sid}.probe${i}`, 'body', { x: 0, y: 0, w: A.w }, parasOf(st, false), { inset }).h);
  let y = A.y;
  for (let i = 0; i < n; i++) {
    node(i, { x: A.x, y, w: A.w, h: hs[i] });
    y += hs[i];
    if (i < n - 1) els.push({ kind: 'line', id: `${sid}.arrow${i + 1}`, x1: A.x + A.w / 2, y1: y + base / 2, x2: A.x + A.w / 2, y2: y + gap - base / 2, ...line });
    y += gap;
  }
  return els;
};

/** 그림: fit cover(기본 — 칸을 채우고 잘라 냄) | contain(다 보이게, 칸 왼쪽 위 — 칸 제목 · 캡션과 같은 왼쪽 선, 엔진 목록 #51) */
C.image = (ctx, sid, im, A) => {
  const el = imageEl(ctx, `${sid}.image`, ctx.resolve(im.src), A, { fit: im.fit || 'cover', align: im.align || 'left', valign: 'top', crop: im.crop || 'center' });
  return el ? [el] : [];
};

/** 로고 칸: 같은 크기 칸에 로고를 비율대로(contain). src가 없으면 이름 글자 */
C.logos = (ctx, sid, L, A) => {
  const { tokens } = ctx;
  const PP = P(ctx);
  const items = L.items;
  const n = items.length;
  const g = PP['logo-gap'];
  const cols = Math.min(n, L.columns || Math.max(1, Math.ceil(Math.sqrt((n * A.w) / A.h / 2))));
  const rows = Math.ceil(n / cols);
  const w = (A.w - g * (cols - 1)) / cols;
  const h = (A.h - g * (rows - 1)) / rows;
  const pad = PP['logo-pad'];
  const ls = tokens.style('caption').lineSpacing;
  if (h < ls + 2 * pad) ctx.issue('error', `${sid}.logos`, `로고 칸 높이 ${h.toFixed(0)}pt가 너무 낮습니다(로고 ${n}개 · ${cols}열) — 열을 늘리거나 칸을 키웁니다`, 'DS-40');
  const els = [];
  items.forEach((it, i) => {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const box = { x: A.x + c * (w + g), y: A.y + r * (h + g), w, h };
    const id = `${sid}.logo${i + 1}`;
    els.push({ kind: 'rect', id: `${id}.box`, ...box, fill: tokens.card().fill, radius: tokens.fm.radius.node });
    if (it.src) {
      const el = imageEl(ctx, id, ctx.resolve(it.src), { x: box.x + pad, y: box.y + pad, w: w - 2 * pad, h: h - 2 * pad }, { fit: 'contain' });
      if (el) els.push(el);
    } else {
      els.push(text(ctx, `${id}.name`, 'caption', { x: box.x + pad, y: box.y + pad, w: w - 2 * pad, h: h - 2 * pad }, [it.name || ''], { maxLines: 2, weight: strong(ctx), color: 'ink-2', align: 'center', valign: 'middle' }));
    }
  });
  return els;
};

C.gantt = (ctx, sid, gt, A, faces) => drawGantt(ctx, sid, gt, A, faces);

// ── 칸 틀: 강조 면 · 제목(+ 아이콘) · 아래 선 · 설명 글 ─────────
function titleHeight(ctx, cell, w, ic) {
  if (!cell.title) return 0;
  const tw = w - (ic ? ic.size + ic.gap : 0);
  const h = layoutText(ctx.tokens, { role: 'body', weight: strong(ctx), paras: [cell.title], w: tw, maxLines: 2 }).height;
  return Math.max(h, ic ? ic.size : 0);
}

/** 요소가 차지하는 오른쪽 · 아래 끝(글상자는 글 높이) */
function extent(el) {
  if (el.kind === 'line') return { r: Math.max(el.x1, el.x2), b: Math.max(el.y1, el.y2) };
  if (el.kind === 'text' && !el.shape && !el.placeholder) {
    const ins = el.inset || [0, 0, 0, 0];
    const used = Math.min(el.h, el.layout.height + ins[2] + ins[3]);
    return { r: el.x + el.w, b: el.valign === 'bottom' ? el.y + el.h : el.y + used };
  }
  return { r: el.x + el.w, b: el.y + el.h };
}

const cellSchema = (props) => ({
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    icon: { type: 'string' },
    span: { type: 'number', exclusiveMinimum: 0 },
    highlight: { type: 'boolean' },
    caption: { type: 'string' },
    ...props,
  },
});

const valueSchema = { type: ['string', 'number'] };
const listItem = {
  anyOf: [
    { type: 'string' },
    { type: 'object', additionalProperties: false, properties: { label: { type: 'string' }, desc: { type: 'string' }, date: valueSchema, text: { type: 'string' } } },
  ],
};

export const panels = {
  name: 'panels',
  chrome: true,
  summary: '칸 배치: 본문을 칸 2–6개(2행 이하)로 나눈다. 칸마다 제목 + 구성 요소 하나(table · chart · list · text · cards · flow · image · kpi · hierarchy · logos · gantt). 조밀 읽기형의 기본 틀',
  budget: [
    'cells: 2–4개(조밀 6) · 2행 이하 · 칸 폭 150pt 이상(한 줄 기둥 5칸까지)',
    'layout: 「3」 한 줄 3칸 · 「2+3」 위 2 아래 3 · 「L」 첫 칸이 왼쪽 두 줄 높이 · 「R」 마지막 칸이 오른쪽 두 줄 높이. 기본 2→「2」 3→「3」 4→「2+2」 5→「5」 6→「3+3」',
    'cell.span: 같은 줄 안 폭 비율(기본 1, 예: [2, 1]) · heights: [위, 아래] 높이 비율 · split: [왼, 오] L·R 폭 비율',
    'cell.title: 1–2줄(body 600, 아래 선) · icon: 쓰면 모든 칸에(DV-13) · caption: 칸 아래 한두 줄 설명(caption)',
    'highlight: true — 강조 칸 하나(옅은 강조 면 + 강조색 선)',
    '구성 요소는 칸마다 하나: table · chart(장당 차트 3개 이하, 조밀) · list(items: 글 | {label, desc} | {date, text}) · text(1–3문단) · cards(작은 카드 1–4) · flow(steps, direction: row|column) · image(src, fit: cover|contain) · kpi(value · unit · label · desc) · hierarchy · logos(items: {src | name}) · gantt',
    '칸 안 표 열 수 ≤ 칸 폭 ÷ 64pt · 숫자는 [^F-xx] 또는 chart.series[].fact · table.facts로 출처',
  ],
  schema: {
    required: ['panels'],
    properties: {
      panels: {
        type: 'object',
        required: ['cells'],
        additionalProperties: false,
        properties: {
          layout: { type: 'string' },
          heights: { type: 'array', items: { type: 'number', exclusiveMinimum: 0 }, minItems: 2, maxItems: 2 },
          split: { type: 'array', items: { type: 'number', exclusiveMinimum: 0 }, minItems: 2, maxItems: 2 },
          cells: {
            type: 'array', minItems: 2, maxItems: 6,
            items: cellSchema({
              table: tablePattern.schema.properties.table,
              chart: chartPattern.schema.properties.chart,
              hierarchy: hierarchyPattern.schema.properties.hierarchy,
              text: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 3 }] },
              list: {
                type: 'object', required: ['items'], additionalProperties: false,
                properties: { items: { type: 'array', minItems: 1, maxItems: 12, items: listItem }, role: { enum: ['body', 'caption'] } },
              },
              cards: {
                type: 'object', required: ['items'], additionalProperties: false,
                properties: {
                  items: {
                    type: 'array', minItems: 1, maxItems: 4,
                    items: { type: 'object', required: ['label'], additionalProperties: false, properties: { value: valueSchema, unit: { type: 'string' }, label: { type: 'string' }, desc: { type: 'string' }, icon: { type: 'string' } } },
                  },
                  highlight: { type: 'integer', minimum: 0 },
                  columns: { enum: [1, 2, 3, 4] },
                },
              },
              flow: {
                type: 'object', required: ['steps'], additionalProperties: false,
                properties: { steps: { ...flowPattern.schema.properties.flow.properties.steps, minItems: 2 }, highlight: { type: 'integer', minimum: 0 }, direction: { enum: ['row', 'column'] } },
              },
              image: {
                type: 'object', required: ['src'], additionalProperties: false,
                properties: { src: { type: 'string' }, fit: { enum: ['cover', 'contain'] }, align: { enum: ['left', 'center', 'right'] }, crop: { enum: ['top', 'center', 'bottom', 'left', 'right'] } },
              },
              kpi: {
                type: 'object', required: ['value', 'label'], additionalProperties: false,
                properties: { value: valueSchema, unit: { type: 'string' }, label: { type: 'string' }, desc: { type: 'string' }, highlight: { type: 'boolean' } },
              },
              logos: {
                type: 'object', required: ['items'], additionalProperties: false,
                properties: {
                  items: { type: 'array', minItems: 1, maxItems: 40, items: { type: 'object', additionalProperties: false, properties: { src: { type: 'string' }, name: { type: 'string' } } } },
                  columns: { type: 'integer', minimum: 1, maximum: 10 },
                },
              },
              gantt: GANTT_SCHEMA,
            }),
          },
        },
      },
    },
  },
  master: () => 'CONTENT',
  /** 장 안 차트 · 표 목록(check ② · ②-2 · ⑥ · lint RS-01/02) — 요소 id와 같은 이름 */
  charts: (s) => (s.panels?.cells || []).flatMap((c, i) => (c.chart ? [{ id: `${s.id}.p${i + 1}.chart`, chart: c.chart }] : [])),
  tables: (s) => (s.panels?.cells || []).flatMap((c, i) => (c.table ? [{ id: `${s.id}.p${i + 1}.table`, table: c.table }] : [])),
  /** 아이콘 묶음(DV-13, lint) */
  iconGroups: (s) => {
    const cells = s.panels?.cells || [];
    const out = [];
    if (cells.some((c) => c.title)) out.push(['panels.cells', cells.filter((c) => c.title).map((c) => ({ label: c.title, icon: c.icon }))]);
    cells.forEach((c, i) => {
      if (c.flow) out.push([`panels.cells.${i}.flow.steps`, c.flow.steps]);
      if (c.cards) out.push([`panels.cells.${i}.cards.items`, c.cards.items]);
    });
    return out;
  },
  build(ctx, s, a) {
    const { tokens } = ctx;
    const PP = P(ctx);
    const p = s.panels;
    const cells = p.cells;
    const n = cells.length;
    const els = [];
    const id = `${s.id}.panels`;
    if (n > PP['max-cells']) ctx.issue('error', id, `칸 ${n}개 > ${PP['max-cells']}개${tokens.density === 'dense' ? '' : '(조밀 모드에서만 6개까지)'}`, 'SPEC');
    const gap = PP.gap;
    const lay = panelBoxes(p, a, { gap, maxRows: PP['max-rows'] });
    for (const m of lay.issues) ctx.issue('error', id, m, 'SPEC');
    if (!lay.boxes.length) return els;
    const heroCells = cells.filter((c) => c.highlight).length;
    if (heroCells > 1) ctx.issue('error', id, `강조 칸 ${heroCells}개 — 하나만(DS-01)`, 'DS-01');
    // 칸 제목 아이콘(DV-13): 쓰면 제목 있는 모든 칸에
    const titled = cells.filter((c) => c.title);
    const icons = titled.length ? checkStepIcons(titled.map((c) => ({ label: c.title, icon: c.icon }))) : { used: false, problems: [] };
    for (const msg of icons.problems) ctx.issue('error', id, `칸 제목 아이콘: ${msg}(DV-13)`, 'DV-13');
    const ic = icons.used ? tokens.icon() : null;
    // 같은 줄(같은 y)의 칸은 제목 높이를 맞춘다 — 구성 요소 시작선이 줄마다 같게
    const th = cells.map((c, i) => titleHeight(ctx, c, lay.boxes[i].w, ic));
    const rowKey = (b) => Math.round(b.y);
    const rowMax = new Map();
    lay.boxes.forEach((b, i) => rowMax.set(rowKey(b), Math.max(rowMax.get(rowKey(b)) || 0, th[i])));
    const base = tokens.fm.spacing.base;
    const ruleColor = PP['title-rule'];
    const faces = { n: s.kpis?.some((k) => k.highlight) ? 1 : 0 };
    const used = new Map(); // 줄(y)마다 내용 아래 끝 — 칸 빈칸 검사(DS-41)
    cells.forEach((cell, i) => {
      const box = lay.boxes[i];
      const cid = `${s.id}.p${i + 1}`;
      if (box.w < PP['min-width'] - 0.5) ctx.issue('error', cid, `칸 ${i + 1} 폭 ${box.w.toFixed(0)}pt < ${PP['min-width']}pt — 칸 수를 줄이거나 두 줄로 나눕니다(layout)`, 'SPEC');
      const kinds = kindsOf(cell);
      if (kinds.length !== 1) {
        ctx.issue('error', cid, kinds.length ? `칸 ${i + 1}에 구성 요소가 ${kinds.join(' · ')} ${kinds.length}개 — 하나만` : `칸 ${i + 1}에 구성 요소가 없습니다(${PANEL_KINDS.join(' | ')})`, 'SPEC');
        return;
      }
      const kind = kinds[0];
      if (cell.highlight) {
        const hp = gap / 2;
        // decor: 빈칸 검사(DS-41)에서 뺀다 — 면이 칸 끝까지 닿아도 내용이 짧으면 빈칸이다
        els.push({ kind: 'rect', id: `${cid}.bg`, x: box.x - hp, y: box.y - hp, w: box.w + 2 * hp, h: box.h + 2 * hp, fill: PP['highlight-fill'], radius: tokens.fm.radius.box, decor: true });
      }
      let y = box.y;
      const tH = rowMax.get(rowKey(box)) || 0;
      if (tH) {
        if (cell.title) {
          let tx = box.x;
          if (ic && cell.icon) {
            const ie = icon(ctx, `${cid}.icon`, cell.icon, box.x, y, { color: cell.highlight ? 'accent' : undefined });
            if (ie) els.push(ie);
            tx += ic.size + ic.gap;
          }
          els.push(text(ctx, `${cid}.title`, 'body', { x: tx, y, w: box.x + box.w - tx }, [cell.title], { maxLines: 2, weight: strong(ctx), color: 'ink' }));
        }
        y += tH + base;
        if (ruleColor && ruleColor !== 'none') els.push({ kind: 'line', id: `${cid}.rule`, x1: box.x, y1: y, x2: box.x + box.w, y2: y, color: cell.highlight ? 'accent' : ruleColor, width: tokens.fm.stroke.rule });
        y += PP['title-gap'];
      }
      let bottom = box.y + box.h;
      if (cell.caption) {
        const cap = layoutText(tokens, { role: 'caption', paras: [cell.caption], w: box.w });
        const cy = bottom - cap.height;
        els.push(text(ctx, `${cid}.caption`, 'caption', { x: box.x, y: cy, w: box.w, h: cap.height }, [cell.caption]));
        bottom = cy - (tokens.fm.image?.['caption-gap'] ?? base) - base;
      }
      const A = { x: box.x, y, w: box.w, h: bottom - y, bottom };
      if (A.h < tokens.style('body').lineSpacing) {
        ctx.issue('error', cid, `칸 ${i + 1}의 구성 요소 자리가 ${A.h.toFixed(0)}pt뿐입니다 — 칸 높이(heights)를 늘리거나 제목 · 설명을 줄입니다`, 'DS-40');
        return;
      }
      const before = ctx.issues.length;
      const part = C[kind](ctx, cid, cell[kind], A, faces);
      els.push(...part);
      const own = ctx.issues.slice(before).some((x) => x.level === 'error');
      let r = 0;
      let b = 0;
      for (const el of part) {
        const e = extent(el);
        r = Math.max(r, e.r);
        b = Math.max(b, e.b);
      }
      const k = rowKey(box);
      const lowest = cell.caption ? box.y + box.h : b;
      used.set(k, { bottom: Math.max(used.get(k)?.bottom || 0, lowest), box });
      if (!own) {
        if (b > A.bottom + 1) ctx.issue('error', cid, `칸 ${i + 1}(${kind})의 내용이 칸 아래로 ${(b - A.bottom).toFixed(0)}pt 넘칩니다 — 항목을 줄이거나 칸 높이(heights) · 폭(span)을 늘립니다`, 'DS-40');
        if (r > A.x + A.w + 1) ctx.issue('error', cid, `칸 ${i + 1}(${kind})의 내용이 칸 오른쪽으로 ${(r - A.x - A.w).toFixed(0)}pt 넘칩니다`, 'DS-40');
      }
    });
    // 줄의 모든 칸 아래가 크게 비면 주의(panel.empty-ratio · empty-min) — 칸 높이(heights)를 줄이거나 내용을 채운다
    for (const { bottom, box } of used.values()) {
      const gapBelow = box.y + box.h - bottom;
      if (gapBelow > box.h * PP['empty-ratio'] && gapBelow > PP['empty-min']) ctx.issue('warn', id, `칸 줄 아래가 ${gapBelow.toFixed(0)}pt 비었습니다(칸 높이 ${box.h.toFixed(0)}pt) — heights로 그 줄을 줄이거나, 항목 · 설명을 채우거나, takeaway · points를 둡니다`, 'DS-41');
    }
    if (faces.n > 1) ctx.issue('warn', id, `강조색 면이 ${faces.n}곳(숫자 띠 · 카드 · 흐름 · 큰 숫자 강조) — 장당 하나를 권합니다(DS-01)`, 'DS-01');
    return els;
  },
};

/** 칸 배치의 문안 검사용: 칸 안 글이 없는 칸 구성(글 · 목록만)인지 — lint DS-40 */
export function panelsTextOnly(s) {
  const cells = s.panels?.cells || [];
  return cells.length > 0 && cells.every((c) => ['text', 'list'].includes(kindsOf(c)[0]));
}
