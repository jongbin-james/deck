// 칸 배치(panels) — DESIGN.md §4.2 「조밀 읽기형」. 본문을 칸 2–6개(2행 이하)로 나누고, 칸마다 제목(선택) + 구성 요소 하나.
// 구성 요소: table · chart · list · text · cards(작은 카드) · flow · cycle · image · kpi · hierarchy · logos · gantt
// 표 · 차트 · 위계 · 순환은 원래 패턴 빌더를 칸 영역에 그대로 부른다(요소 id = `${장}.p${칸}.chart` — 차트 파트 이름이 겹치지 않게).
// 간격 · 색 · 한도는 디자인 값(design/base.yaml)의 panel · card · diagram · table · chart에서만 온다.
import { text, icon } from './common.js';
import { layoutText, lineWidth } from '../text.js';
import { valueTokens, valueWidth, valueUnit, labelParas } from './value.js';
import { chart as chartPattern, table as tablePattern } from './data.js';
import { flow as flowPattern, cycle as cyclePattern, stepIcons, maxNodes } from './diagrams.js';
import { hierarchy as hierarchyPattern } from './structures.js';
import { imageEl } from '../images.js';
import { drawGantt, GANTT_SCHEMA } from './gantt.js';
import { checkStepIcons } from '../icons.js';
import { stretchRows } from '../tables.js';

const strong = (ctx) => ctx.tokens.fm.weights.strong;
const pick = (ctx, v) => (v && typeof v === 'object' ? v[ctx.tokens.mode] : v);
const P = (ctx) => ctx.tokens.fm.panel;

/** 칸을 채우는 구성 요소 — 칸이 높아지면 같이 커진다(2단계 배치가 남는 높이를 이 줄에 준다) */
const GROWS = ['chart', 'image', 'logos'];

export const PANEL_KINDS = ['table', 'chart', 'list', 'text', 'cards', 'flow', 'cycle', 'image', 'kpi', 'hierarchy', 'logos', 'gantt'];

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

// ── 구성 요소 ───────────────────────────────────────────────
const C = {};

C.table = (ctx, sid, t, A) => {
  const maxC = Math.min(ctx.tokens.fm.table['max-cols'], Math.max(2, Math.floor(A.w / P(ctx)['table-col-min'])));
  if ((t.columns || []).length > maxC) ctx.issue('error', `${sid}.table`, `칸 폭 ${A.w.toFixed(0)}pt에 표 ${t.columns.length}열 > ${maxC}열 — 열을 줄이거나 칸을 넓힙니다(span)`, 'DV-24');
  return tablePattern.build(ctx, { id: sid, table: t }, A);
};

C.chart = (ctx, sid, c, A) => chartPattern.build(ctx, { id: sid, chart: c }, A);

C.hierarchy = (ctx, sid, h, A) => hierarchyPattern.build(ctx, { id: sid, hierarchy: h }, A);

// 순환: 칸 크기에 맞춰 반지름 · 라벨 폭을 줄인다(diagrams.js cycle — 옆 칸에 표 · 카드 · 숫자를 둘 수 있게, backlog #42)
C.cycle = (ctx, sid, c, A) => cyclePattern.build(ctx, { id: sid, cycle: c }, A);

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
    if (dated) els.push(text(ctx, `${id}.date`, role, { x: A.x, y, w: dateW - base }, [String(it.date ?? '')], { maxLines: 1, weight: strong(ctx), color: 'ink-2' }));
    else els.push({ kind: 'rect', id: `${id}.mark`, x: A.x, y: y + ls / 2 - m / 2, w: m, h: m, fill: tokens.fm.diagram.line });
    y += el.h + tokens.card().listGap;
  });
  return els;
};

/** 작은 카드(칸 안): 값 = title 크기 · 잉크(quiet면 옅게) · 단위 = body · 이름 = body label-weight · 설명 = caption — 카드 면은 칸을 채우고 글은 위에서부터 */
C.cards = (ctx, sid, K, A) => {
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
  const vrole = valueTokens(tokens).role;
  for (const it of items) if (it.value != null && valueWidth(ctx, it, vrole) > inner + 0.5) ctx.issue('error', `${sid}.cards`, `숫자 「${it.value}${it.unit || ''}」가 카드 안쪽 폭 ${inner.toFixed(0)}pt를 넘습니다 — 짧게 쓰거나 카드를 세로로 쌓습니다(columns: 1)`, 'DS-12');
  const parasOf = (it, hero) => labelParas(ctx, it, { hero, descRole: 'caption' });
  const vs = tokens.style(vrole);
  const nats = items.map((it) => 2 * CT.pad + (ic ? ic.size + ic.gap : 0) + (it.value != null ? vs.lineSpacing + CT.stack : 0) + layoutText(tokens, { role: 'body', paras: parasOf(it, false), w: inner }).height);
  const nat = Math.max(...nats);
  // 글 높이의 stretch-max배까지 · 가장 짧은 카드 아래가 stretch-blank 넘게 비지 않게(DS-46, backlog #76). A.rowH = 다른 카드 칸에 맞춘 높이(evenHeights)
  const rowH = Math.max(nat, Math.min((A.h - g * (rows - 1)) / rows, A.rowH ?? Math.min(nat * CT.stretchMax, (Math.min(...nats) - CT.pad) / (1 - CT.stretchBlank))));
  const els = [];
  items.forEach((it, i) => {
    const hero = K.highlight === i;
    const r = Math.floor(i / cols);
    const c = i % cols;
    const x = A.x + c * (w + g);
    const y0 = A.y + r * (rowH + g);
    const id = `${sid}.card${i + 1}`;
    els.push({ kind: 'rect', id: `${id}.box`, x, y: y0, w, h: rowH, fill: hero ? CT.highlightFill : CT.fill, radius: tokens.fm.radius.box, face: true, nat });
    let y = y0 + CT.pad;
    if (ic && it.icon) {
      const ie = icon(ctx, `${id}.icon`, it.icon, x + CT.pad, y, { color: hero ? 'on-accent' : undefined });
      if (ie) els.push(ie);
      y += ic.size + ic.gap;
    }
    if (it.value != null) {
      const vu = valueUnit(ctx, id, x + CT.pad, y, it, vrole, { hero });
      els.push(...vu.els);
      y += vu.h + CT.stack;
    }
    // 이름 · 설명은 숫자 · 아이콘 바로 아래 — 남는 높이는 카드 아래쪽(엔진 목록 #44)
    els.push(text(ctx, `${id}.text`, 'body', { x: x + CT.pad, y, w: inner, h: y0 + rowH - CT.pad - y }, parasOf(it, hero), { valign: 'top' }));
  });
  return els;
};

/**
 * 큰 숫자 하나(칸 면): 값 = title 크기(DS-18 — 칸이 넓어도 키우지 않는다), 단위 = body. 주인공이면 강조색 면.
 * 면 높이는 글 높이의 stretch-max배까지 — 옆에 놓인 칸의 내용이 더 길면 칸 배치가 그 아래 끝까지 늘린다(grow, DS-46)
 */
C.kpi = (ctx, sid, k, A) => {
  const { tokens } = ctx;
  const CT = tokens.card();
  const inner = A.w - 2 * CT.pad;
  const paras = labelParas(ctx, k, { hero: !!k.highlight });
  const role = valueTokens(tokens).role;
  if (valueWidth(ctx, k, role) > inner + 0.5) ctx.issue('error', `${sid}.kpi`, `숫자 「${k.value}${k.unit || ''}」가 칸 안쪽 폭 ${inner.toFixed(0)}pt를 넘습니다`, 'DS-12');
  const hero = !!k.highlight;
  const textH = layoutText(tokens, { role: 'body', paras, w: inner }).height;
  const nat = 2 * CT.pad + tokens.style(role).lineSpacing + CT.stack + textH;
  const box = { kind: 'rect', id: `${sid}.kpi.box`, x: A.x, y: A.y, w: A.w, h: Math.min(A.h, Math.max(nat, nat * CT.stretchMax)), fill: hero ? CT.highlightFill : CT.fill, radius: tokens.fm.radius.box, face: true, grow: A.y + A.h };
  const els = [box];
  let y = A.y + CT.pad;
  const vu = valueUnit(ctx, `${sid}.kpi`, A.x + CT.pad, y, k, role, { hero });
  els.push(...vu.els);
  y += vu.h + CT.stack;
  els.push(text(ctx, `${sid}.kpi.text`, 'body', { x: A.x + CT.pad, y, w: inner }, paras, { valign: 'top' }));
  return els;
};

/** 흐름(칸 안): 노드 폭이 node-min보다 좁으면 세로 흐름. 흐름은 칸 위끝에서 시작한다 — 옆 칸 구성 요소와 시작선이 같게(DS-44 · 엔진 목록 #46) */
C.flow = (ctx, sid, f, A) => {
  const { tokens, grid } = ctx;
  const PP = P(ctx);
  const n = f.steps.length;
  maxNodes(ctx, { id: sid }, n, `${sid}.flow`);
  const ic = stepIcons(ctx, f.steps, `${sid}.flow`);
  const pad = tokens.diagram().nodePad;
  const inset = [pad, pad, pad, pad + (ic ? ic.size + ic.gap : 0)];
  const base = tokens.fm.spacing.base;
  const rowW = (A.w - PP['flow-gap'] * (n - 1)) / n;
  const parasOf = (st, hi) => {
    const p = [{ text: st.label, role: 'body', weight: tokens.fm.card['label-weight'], color: hi ? 'on-accent' : 'ink' }]; // 카드 이름과 같은 굵기(backlog #74)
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
    const h = Math.max(A.nodeH || 0, ...f.steps.map((st, i) => text(ctx, `${sid}.probe${i}`, 'body', { x: 0, y: 0, w }, parasOf(st, false), { inset }).h));
    const top = A.y;
    for (let i = 0; i < n; i++) {
      const x = A.x + i * (w + PP['flow-gap']);
      node(i, { x, y: top, w, h });
      if (i < n - 1) els.push({ kind: 'line', id: `${sid}.arrow${i + 1}`, x1: x + w + base, y1: top + h / 2, x2: x + w + PP['flow-gap'] - base, y2: top + h / 2, ...line });
    }
    return els;
  }
  const gap = PP['flow-gap-v'];
  let hs = f.steps.map((st, i) => text(ctx, `${sid}.probe${i}`, 'body', { x: 0, y: 0, w: A.w }, parasOf(st, false), { inset }).h);
  const even = Math.max(A.nodeH || 0, ...hs); // 노드 높이를 같게(DS-47) — 칸에 안 들어가면 글 높이대로
  if (even * n + gap * (n - 1) <= A.h + 0.5) hs = hs.map(() => even);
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
  return el ? [el, ...imageMarks(ctx, sid, el, im.marks)] : [];
};

/**
 * 사진 위 표지(backlog #71): 원본 그림 비율 좌표(0–1)의 자리에 강조색 테두리 + 번호 점 — 옆 목록 번호와 사진 속 자리를 잇는다.
 * cover로 잘린 만큼 좌표를 옮기고, 표지가 잘려 나간 자리에 절반 넘게 걸리면 주의. 강조 예산에는 세지 않는다(dv — DS-01 「세지 않는 것」)
 */
function imageMarks(ctx, sid, el, marks) {
  if (!marks?.length) return [];
  const M = ctx.tokens.fm.image?.mark;
  if (!M) throw new Error('디자인 값(design/base.yaml)에 image.mark 칸이 없습니다');
  const c = el.crop || { l: 0, t: 0, r: 0, b: 0 };
  const sx = el.w / (1 - c.l - c.r);
  const sy = el.h / (1 - c.t - c.b);
  const out = [];
  const cut = [];
  marks.forEach((m, i) => {
    const x0 = el.x + (m.x - c.l) * sx;
    const y0 = el.y + (m.y - c.t) * sy;
    const x1 = x0 + m.w * sx;
    const y1 = y0 + m.h * sy;
    const box = { x: Math.max(x0, el.x), y: Math.max(y0, el.y), r: Math.min(x1, el.x + el.w), b: Math.min(y1, el.y + el.h) };
    const seen = Math.max(0, box.r - box.x) * Math.max(0, box.b - box.y);
    if (seen < (x1 - x0) * (y1 - y0) * 0.5) cut.push(m.n ?? i + 1);
    if (seen <= 0) return;
    const id = `${sid}.mark${i + 1}`;
    out.push({ kind: 'rect', id, x: box.x, y: box.y, w: box.r - box.x, h: box.b - box.y, line: { color: M.line, width: M.width }, radius: ctx.tokens.fm.radius.node, dv: true });
    if (m.n == null) return;
    const d = M.dot;
    const dot = { x: Math.min(Math.max(el.x, box.x - d / 2), el.x + el.w - d), y: Math.min(Math.max(el.y, box.y - d / 2), el.y + el.h - d), w: d, h: d };
    out.push({ kind: 'ellipse', id: `${id}.dot`, ...dot, fill: M.line, dv: true });
    const t = text(ctx, `${id}.n`, 'caption', dot, [String(m.n)], { align: 'center', valign: 'middle', maxLines: 1, color: 'on-accent', weight: strong(ctx) });
    t.dv = true;
    out.push(t);
  });
  if (cut.length) ctx.issue('warn', `${sid}.image`, `사진 표지 ${cut.join(' · ')}이(가) 잘려 나간 자리에 절반 넘게 걸립니다 — 좌표(원본 비율 0–1)를 고치거나 fit: contain · crop을 바꿉니다`, 'DS-50');
  return out;
}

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

C.gantt = (ctx, sid, gt, A) => drawGantt(ctx, sid, gt, A);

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

/** 요소들의 아래 끝 */
const lowest = (part) => Math.max(0, ...part.map((el) => extent(el).b));

/**
 * 같은 디자인의 요소는 한 장 안에서 높이를 맞춘다(DS-47 — 2026-12-10 사용자 결정). 가장 높은 것에 맞추고, 자리가 모자라면 같은 줄끼리만.
 *   카드 · 흐름 노드: 장 안의 모든 칸(카드 줄 수 · 숫자 · 아이콘 구성 / 흐름 방향이 같은 것끼리)
 *   표: 같은 줄끼리 아래 끝을 맞춘다 — 본문 행에 고르게 나누되 panel.table-stretch-max배까지(행 수가 크게 다르면 그대로)
 *   차트 · 그림 · 로고는 칸을 채우므로 설명 글 자리(capRoom)만 같으면 맞는다
 */
function evenHeights(ctx, placed, sameBand) {
  const again = (c, extra) => {
    const n = ctx.issues.length;
    c.part = C[c.kind](ctx, c.cid, c.cell[c.kind], { ...c.A, ...extra });
    ctx.issues.length = n; // 같은 문제를 두 번 알리지 않는다
  };
  // 맞출 높이 = 가장 높은 것(늘린 높이). 자리가 모자란 칸이 있으면 그 자리까지 낮추되, 가장 긴 글(need)이 안 들어가면 같은 줄끼리만
  const even = (list, height, room, key, need = height) => {
    if (list.length < 2) return;
    const top = Math.min(Math.max(...list.map(height)), ...list.map(room));
    if (top >= Math.max(...list.map(need)) - 0.5) {
      for (const c of list) if (Math.abs(top - height(c)) > 0.5) again(c, { [key]: top });
      return;
    }
    const rows = new Map();
    for (const c of list) {
      const k = [...rows.keys()].find((o) => sameBand(o.i, c.i)) || c;
      rows.set(k, [...(rows.get(k) || []), c]);
    }
    for (const row of rows.values()) {
      const most = Math.max(...row.map(height));
      for (const c of row) if (most - height(c) > 0.5) again(c, { [key]: Math.min(most, room(c)) });
    }
  };
  const groups = (list, sig) => [...list.reduce((m, c) => m.set(sig(c), [...(m.get(sig(c)) || []), c]), new Map()).values()];
  // 카드
  const faces = (c) => c.part.filter((el) => el.face);
  const lines = (c) => new Set(faces(c).map((el) => Math.round(el.y))).size;
  const gap = ctx.tokens.card().gap;
  const items = (c) => c.cell.cards.items;
  for (const g of groups(placed.filter((c) => c.kind === 'cards' && faces(c).length), (c) => `${lines(c)}|${items(c).some((it) => it.value != null)}|${items(c).some((it) => it.icon)}`)) {
    even(g, (c) => faces(c)[0].h, (c) => (c.A.h - gap * (lines(c) - 1)) / lines(c), 'rowH', (c) => faces(c)[0].nat);
  }
  // 같은 줄에 나란한 카드 한 줄 · 큰 숫자 칸은 구성(숫자 · 아이콘)이 달라도 끝을 맞춘다
  const single = placed.filter((c) => (c.kind === 'cards' || c.kind === 'kpi') && faces(c).length && lines(c) === 1);
  for (const c of single) {
    if (c.kind !== 'cards') continue; // 큰 숫자 칸은 뒤에서 옆 칸 아래 끝까지 늘어난다
    const most = Math.max(...single.filter((o) => sameBand(o.i, c.i)).map((o) => faces(o)[0].h));
    if (most - faces(c)[0].h > 0.5) again(c, { rowH: Math.min(most, c.A.h) });
  }
  // 흐름 노드
  const nodes = (c) => c.part.filter((el) => el.kind === 'text' && el.shape);
  const isRow = (c) => new Set(nodes(c).map((el) => Math.round(el.y))).size === 1;
  for (const g of groups(placed.filter((c) => c.kind === 'flow' && nodes(c).length > 1), (c) => `${isRow(c)}|${c.cell.flow.steps.some((x) => x.icon)}`)) {
    const n = (c) => nodes(c).length;
    even(g, (c) => Math.max(...nodes(c).map((el) => el.h)), (c) => (isRow(c) ? c.A.h : (c.A.h - P(ctx)['flow-gap-v'] * (n(c) - 1)) / n(c)), 'nodeH');
  }
  // 같은 줄에 나란한 카드 한 줄과 가로 흐름: 둘 다 흰 면 + 이름 + 설명이라 높이를 맞춘다(DS-33 · DS-47, backlog #74)
  for (const c of placed.filter((o) => o.kind === 'flow' && nodes(o).length > 1 && isRow(o))) {
    const peers = placed.filter((o) => o.kind === 'cards' && faces(o).length && lines(o) === 1 && sameBand(o.i, c.i));
    if (!peers.length) continue;
    const nodeH = () => Math.max(...nodes(c).map((el) => el.h));
    const top = Math.max(nodeH(), ...peers.map((o) => faces(o)[0].h));
    if (top > Math.min(c.A.h, ...peers.map((o) => o.A.h)) + 0.5) continue;
    if (top - nodeH() > 0.5) again(c, { nodeH: top });
    for (const o of peers) if (top - faces(o)[0].h > 0.5) again(o, { rowH: top });
  }
  // 표
  const tbl = (c) => c.part.find((el) => el.kind === 'table');
  const tables = placed.filter((c) => c.kind === 'table' && tbl(c));
  for (const c of tables) {
    const t = tbl(c);
    const most = Math.max(...tables.filter((o) => sameBand(o.i, c.i)).map((o) => tbl(o).y + tbl(o).args.baseHeight));
    const extra = most - (t.y + t.args.baseHeight);
    if (extra > 0.5 && (t.args.baseHeight + extra) / t.args.baseHeight <= P(ctx)['table-stretch-max'] && most <= c.A.bottom + 0.5) {
      stretchRows(t.args, extra);
      t.h = t.args.height;
    }
  }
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
  summary: '칸 배치: 본문을 칸 2–6개(2행 이하)로 나눈다. 칸마다 제목 + 구성 요소 하나(table · chart · list · text · cards · flow · cycle · image · kpi · hierarchy · logos · gantt). 조밀 읽기형의 기본 틀',
  budget: [
    'cells: 2–4개(조밀 6) · 2행 이하 · 칸 폭 150pt 이상(한 줄 기둥 5칸까지)',
    'layout: 「3」 한 줄 3칸 · 「2+3」 위 2 아래 3 · 「L」 첫 칸이 왼쪽 두 줄 높이 · 「R」 마지막 칸이 오른쪽 두 줄 높이. 기본 2→「2」 3→「3」 4→「2+2」 5→「5」 6→「3+3」',
    'cell.span: 같은 줄 안 폭 비율(기본 1, 예: [2, 1]) · heights: [위, 아래] 높이 비율 · split: [왼, 오] L·R 폭 비율',
    'cell.title: 1–2줄(body 600, 아래 선) · icon: 쓰면 모든 칸에(DV-13) · caption: 내용 바로 아래 한두 줄 설명(caption — 같은 줄끼리 시작선이 맞음)',
    'highlight: true — 강조 칸 하나(옅은 강조 면 + 강조색 선)',
    '구성 요소는 칸마다 하나: table · chart(장당 차트 3개 이하, 조밀) · list(items: 글 | {label, desc} | {date, text}) · text(1–3문단) · cards(작은 카드 1–4, 값마다 quiet 가능) · flow(steps, direction: row|column) · cycle(steps 3–6) · image(src, fit: cover|contain, marks: [{x, y, w, h, n}] 원본 비율 표지) · kpi(value · unit · label · desc · quiet) · hierarchy · logos(items: {src | name}) · gantt',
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
              cycle: cyclePattern.schema.properties.cycle,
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
                    items: { type: 'object', required: ['label'], additionalProperties: false, properties: { value: valueSchema, unit: { type: 'string' }, label: { type: 'string' }, desc: { type: 'string' }, icon: { type: 'string' }, quiet: { type: 'boolean' } } },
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
                properties: {
                  src: { type: 'string' }, fit: { enum: ['cover', 'contain'] }, align: { enum: ['left', 'center', 'right'] }, crop: { enum: ['top', 'center', 'bottom', 'left', 'right'] },
                  marks: {
                    type: 'array', minItems: 1, maxItems: 6,
                    items: {
                      type: 'object', required: ['x', 'y', 'w', 'h'], additionalProperties: false,
                      properties: { x: { type: 'number', minimum: 0, maximum: 1 }, y: { type: 'number', minimum: 0, maximum: 1 }, w: { type: 'number', exclusiveMinimum: 0, maximum: 1 }, h: { type: 'number', exclusiveMinimum: 0, maximum: 1 }, n: { type: ['integer', 'string'] } },
                    },
                  },
                },
              },
              kpi: {
                type: 'object', required: ['value', 'label'], additionalProperties: false,
                properties: { value: valueSchema, unit: { type: 'string' }, label: { type: 'string' }, desc: { type: 'string' }, highlight: { type: 'boolean' }, quiet: { type: 'boolean' } },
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
      if (c.cycle) out.push([`panels.cells.${i}.cycle.steps`, c.cycle.steps]);
      if (c.cards) out.push([`panels.cells.${i}.cards.items`, c.cards.items]);
    });
    return out;
  },
  build(ctx, s, a) {
    const p = s.panels;
    const first = drawPanels(ctx, s, a, p);
    const k = first.rows.length;
    if (p.heights || k !== 2) return first.els;
    // 2단계 배치(backlog #43): 작성자가 heights를 안 줬으면 줄마다 실제로 쓴 높이를 재고 남는 높이를 다시 나눈다.
    //   차트 · 그림만 있는 줄이 있으면 그 줄이 남는 높이를 받는다. 없으면 글 줄끼리 똑같이 나눠 한 틈에 몰리지 않게 한다.
    //   차트 · 그림과 글이 섞인 줄은 그대로 둔다 — 키우면 옆 글 칸이 비고, 줄이면 차트가 작아진다
    const kind = (r) => (r.grow === r.cells ? 'grow' : r.grow ? 'mixed' : 'fixed');
    const grow = first.rows.filter((r) => kind(r) === 'grow');
    const fixed = first.rows.filter((r) => kind(r) === 'fixed');
    if (!fixed.length || fixed.some((r) => r.need > r.h + 1.5)) return first.els; // 이미 넘치는 줄이 있으면 손대지 않는다(그 오류를 그대로 알린다)
    const spare = fixed.reduce((t, r) => t + r.h - r.need, 0);
    const hs = first.rows.map((r) => {
      if (kind(r) === 'mixed') return r.h;
      if (grow.length) return kind(r) === 'grow' ? r.h + spare / grow.length : r.need;
      return r.need + spare / fixed.length;
    });
    if (hs.every((h, r) => Math.abs(h - first.rows[r].h) < 4)) return first.els;
    const before = ctx.issues.slice(first.issueCount);
    ctx.issues.length = first.issueCount;
    const second = drawPanels(ctx, s, a, { ...p, heights: hs });
    const errors = (list) => list.filter((x) => x.level === 'error').length;
    if (errors(ctx.issues.slice(first.issueCount)) <= errors(before)) return second.els;
    ctx.issues.length = first.issueCount; // 다시 나눈 쪽이 오류가 더 많으면 첫 배치를 쓴다
    ctx.issues.push(...before);
    return first.els;
  },
};

/** 칸 배치 그리기 — { els, rows: 줄마다 { h, need(제목 포함 내용 높이), cells(칸 수), grow(차트 · 그림 칸 수) }, issueCount(그리기 전 문제 수) } */
function drawPanels(ctx, s, a, p) {
    const issueCount = ctx.issues.length;
    const { tokens } = ctx;
    const PP = P(ctx);
    const cells = p.cells;
    const n = cells.length;
    const els = [];
    const id = `${s.id}.panels`;
    if (n > PP['max-cells']) ctx.issue('error', id, `칸 ${n}개 > ${PP['max-cells']}개${tokens.density === 'dense' ? '' : '(조밀 모드에서만 6개까지)'}`, 'SPEC');
    const gap = PP.gap;
    const lay = panelBoxes(p, a, { gap, maxRows: PP['max-rows'] });
    for (const m of lay.issues) ctx.issue('error', id, m, 'SPEC');
    if (!lay.boxes.length) return { els, rows: [], issueCount };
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
    const sameBand = (i, j) => rowKey(lay.boxes[i]) === rowKey(lay.boxes[j]) && Math.round(lay.boxes[i].h) === Math.round(lay.boxes[j].h);
    const overlaps = (p1, q) => p1.y < q.y + q.h - 1 && q.y < p1.y + p1.h - 1;
    // 칸 설명 글 자리: 같은 줄에서 가장 긴 설명만큼. 설명이 없는 칸도 같은 종류의 이웃에 설명이 있으면 비워 둔다 — 차트 · 표 높이가 같게
    const capGap = (tokens.fm.image?.['caption-gap'] ?? base) + base;
    const capLay = cells.map((c, i) => (c.caption ? layoutText(tokens, { role: 'caption', paras: [c.caption], w: lay.boxes[i].w }) : null));
    const capRoom = (i) => {
      const row = cells.map((_, j) => j).filter((j) => sameBand(i, j));
      const kind = kindsOf(cells[i])[0];
      if (!row.some((j) => cells[j].caption && (j === i || kindsOf(cells[j])[0] === kind))) return 0;
      return Math.max(...row.map((j) => capLay[j]?.height || 0)) + capGap;
    };
    const placed = []; // 칸마다 { i, cell, cid, box, kind, A, head, part }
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
      const head = [];
      let y = box.y;
      const tH = rowMax.get(rowKey(box)) || 0;
      if (tH) {
        y += tH + base;
        // 제목 없는 칸은 선도 긋지 않는다(선만 남으면 빠뜨린 것처럼 보인다) — 시작선은 이웃 칸과 같게 둔다
        if (cell.title) {
          let tx = box.x;
          if (ic && cell.icon) {
            const ie = icon(ctx, `${cid}.icon`, cell.icon, box.x, box.y, { color: cell.highlight ? 'accent' : undefined });
            if (ie) head.push(ie);
            tx += ic.size + ic.gap;
          }
          head.push(text(ctx, `${cid}.title`, 'body', { x: tx, y: box.y, w: box.x + box.w - tx }, [cell.title], { maxLines: 2, weight: strong(ctx), color: 'ink' }));
          if (ruleColor && ruleColor !== 'none') head.push({ kind: 'line', id: `${cid}.rule`, x1: box.x, y1: y, x2: box.x + box.w, y2: y, color: cell.highlight ? 'accent' : ruleColor, width: tokens.fm.stroke.rule });
        }
        y += PP['title-gap'];
      }
      const bottom = box.y + box.h - capRoom(i);
      const A = { x: box.x, y, w: box.w, h: bottom - y, bottom };
      if (A.h < tokens.style('body').lineSpacing) {
        ctx.issue('error', cid, `칸 ${i + 1}의 구성 요소 자리가 ${A.h.toFixed(0)}pt뿐입니다 — 칸 높이(heights)를 늘리거나 제목 · 설명을 줄입니다`, 'DS-40');
        els.push(...head);
        return;
      }
      const before = ctx.issues.length;
      const part = C[kind](ctx, cid, cell[kind], A);
      const own = ctx.issues.slice(before).some((x) => x.level === 'error');
      if (!own) {
        const b = lowest(part);
        const r = Math.max(0, ...part.map((el) => extent(el).r));
        if (b > A.bottom + 1) ctx.issue('error', cid, `칸 ${i + 1}(${kind})의 내용이 칸 아래로 ${(b - A.bottom).toFixed(0)}pt 넘칩니다 — 항목을 줄이거나 칸 높이(heights) · 폭(span)을 늘립니다`, 'DS-40');
        if (r > A.x + A.w + 1) ctx.issue('error', cid, `칸 ${i + 1}(${kind})의 내용이 칸 오른쪽으로 ${(r - A.x - A.w).toFixed(0)}pt 넘칩니다`, 'DS-40');
      }
      placed.push({ i, cell, cid, box, kind, A, head, part });
    });
    evenHeights(ctx, placed, sameBand);
    // 칸 숫자 면: 옆에 놓인 칸들의 내용 아래 끝까지 늘린다(DS-46) — 설명 글은 빼고 재서 면과 차트 · 표의 끝이 맞게
    const lows = new Map(placed.map((c) => [c, lowest(c.part)]));
    const stacks = new Map(); // 같은 긴 칸 옆에 위아래로 쌓인 큰 숫자 칸 — 높이를 같게(DS-47)
    for (const c of placed) {
      const face = c.part.find((el) => el.grow != null);
      if (!face) continue;
      const beside = placed.filter((o) => o !== c && overlaps(o.box, c.box));
      const nat = face.h;
      face.h = Math.min(face.grow, Math.max(face.y + face.h, ...beside.map((o) => lows.get(o)))) - face.y;
      const tall = beside.find((o) => o.box.h > c.box.h + 1);
      if (tall) stacks.set(tall, [...(stacks.get(tall) || []), { face, nat, room: face.grow - face.y }]);
      delete face.grow;
    }
    for (const list of stacks.values()) {
      const h = Math.min(Math.max(...list.map((x) => x.face.h)), ...list.map((x) => x.room));
      if (list.length > 1 && list.every((x) => h >= x.nat - 0.5)) for (const x of list) x.face.h = h;
    }
    // 설명 글: 내용 바로 아래. 같은 줄의 같은 종류끼리, 그리고 차이가 panel.caption-snap 안이면 다른 종류와도 시작선을 맞춘다
    const capY = new Map(placed.filter((c) => c.cell.caption).map((c) => [c, lowest(c.part) + capGap]));
    const own = new Map(capY);
    for (const c of capY.keys()) {
      const row = [...capY.keys()].filter((o) => sameBand(o.i, c.i));
      const peers = row.filter((o) => o.kind === c.kind);
      capY.set(c, Math.max(...peers.map((o) => own.get(o))));
    }
    const snap = PP['caption-snap'];
    for (const c of capY.keys()) {
      const top = Math.max(...[...capY.keys()].filter((o) => sameBand(o.i, c.i)).map((o) => capY.get(o)));
      if (top - capY.get(c) <= snap) capY.set(c, top);
    }
    const ends = new Map(placed.map((c) => [c, capY.has(c) ? capY.get(c) + capLay[c.i].height : lowest(c.part)]));
    for (const c of placed) {
      const { box, cid, cell } = c;
      if (cell.highlight) {
        const hp = gap / 2;
        const low = Math.min(box.y + box.h, Math.max(...placed.filter((o) => overlaps(o.box, box)).map((o) => ends.get(o))));
        // decor: 빈칸 검사(DS-41)에서 뺀다 — 면이 칸 끝까지 닿아도 내용이 짧으면 빈칸이다. 면은 그 줄 내용 아래 끝까지만
        els.push({ kind: 'rect', id: `${cid}.bg`, x: box.x - hp, y: box.y - hp, w: box.w + 2 * hp, h: low - box.y + 2 * hp, fill: PP['highlight-fill'], radius: tokens.fm.radius.box, decor: true });
      }
      els.push(...c.head, ...c.part);
      if (cell.caption) els.push(text(ctx, `${cid}.caption`, 'caption', { x: box.x, y: capY.get(c), w: box.w, h: capLay[c.i].height }, [cell.caption]));
    }
    // 옆 칸은 길게 찼는데 이 칸만 일찍 끝나 크게 비면 주의(같은 기준) — 설명 글이 칸 바닥에 있을 때는 보이지 않던 빈 곳
    for (const c of placed) {
      const near = Math.min(c.box.y + c.box.h, Math.max(...placed.filter((o) => overlaps(o.box, c.box)).map((o) => ends.get(o))));
      const blank = near - ends.get(c);
      const limit = Math.max(c.box.h * PP['empty-ratio'], PP['empty-cell-min']);
      if (blank > limit) ctx.issue('warn', c.cid, `칸 ${c.i + 1}(${c.kind}) 아래가 옆 칸보다 ${blank.toFixed(0)}pt 일찍 끝나 비었습니다(기준 ${limit.toFixed(0)}pt) — 행 · 항목 · 숫자 카드를 더해 채우거나, 배치를 바꿔 길이를 맞춥니다(짧은 표 + 긴 차트는 위아래 layout: 1+1, 또는 span)`, 'DS-41');
      // 다 보이게(contain) 놓은 그림은 작은 차이도 끝선 어긋남으로 보인다(DS-50 — image.edge-gap · edge-ratio). 칸을 채우는 cover는 해당 없음
      const im = c.kind === 'image' && c.part.find((el) => el.kind === 'image' && !el.crop);
      if (im) {
        const IM = tokens.fm.image || {};
        const over = (gap, len) => gap > (IM['edge-gap'] ?? Infinity) && gap > len * (IM['edge-ratio'] ?? 1);
        const side = c.box.w - im.w;
        const short = [
          ...(blank <= limit && over(blank, im.h) ? [`아래 끝이 옆 칸보다 ${blank.toFixed(0)}pt`] : []),
          ...(over(side, c.box.w) ? [`폭이 칸보다 ${side.toFixed(0)}pt`] : []),
        ];
        if (short.length) ctx.issue('warn', c.cid, `칸 ${c.i + 1} 그림의 ${short.join(' · ')} 짧아 끝선이 어긋납니다 — 칸 폭 · 높이 비율(span · split · heights)을 그림 비율에 맞추거나, 그림을 칸 비율로 다시 만들거나, 잘라도 되면 fit: cover`, 'DS-50');
      }
    }
    // 줄의 모든 칸 아래가 크게 비면 주의(panel.empty-ratio · empty-min) — 칸 높이(heights)를 줄이거나 내용을 채운다
    const rowsUsed = new Map();
    for (const c of placed) {
      const k = rowKey(c.box);
      rowsUsed.set(k, { bottom: Math.max(rowsUsed.get(k)?.bottom || 0, ends.get(c)), box: c.box });
    }
    for (const { bottom, box } of rowsUsed.values()) {
      const gapBelow = box.y + box.h - bottom;
      if (gapBelow > box.h * PP['empty-ratio'] && gapBelow > PP['empty-min']) ctx.issue('warn', id, `칸 줄 아래가 ${gapBelow.toFixed(0)}pt 비었습니다(칸 높이 ${box.h.toFixed(0)}pt) — heights로 그 줄을 줄이거나, 칸 구성 요소를 정보가 더 많은 것(차트 · 표 · 카드 · 숫자 띠)으로 바꿉니다. 핵심 문장 띠는 결론 · 요청 · 조건이 있을 때만`, 'DS-41');
    }
    // 줄(두 줄 높이 칸은 빼고) — 2단계 배치의 입력
    const bands = new Map();
    for (const c of placed) {
      if (c.box.h >= a.h - 0.5 && lay.rows > 1) continue;
      const k = rowKey(c.box);
      const b = bands.get(k) || { y: c.box.y, h: c.box.h, need: 0, cells: 0, grow: 0 };
      b.need = Math.max(b.need, ends.get(c) - c.box.y + 1, c.A.y + tokens.style('body').lineSpacing - c.box.y + 1); // 구성 요소 자리 하한(DS-40) · 1pt 여유(소수 오차)
      b.cells += 1;
      if (GROWS.includes(c.kind)) b.grow += 1;
      bands.set(k, b);
    }
    const rows = [...bands.values()].sort((x, y) => x.y - y.y);
    return { els, rows: rows.length === lay.rows ? rows : [], issueCount };
}

/** 칸 배치의 문안 검사용: 칸 안 글이 없는 칸 구성(글 · 목록만)인지 — lint DS-40 */
export function panelsTextOnly(s) {
  const cells = s.panels?.cells || [];
  return cells.length > 0 && cells.every((c) => ['text', 'list'].includes(kindsOf(c)[0]));
}
