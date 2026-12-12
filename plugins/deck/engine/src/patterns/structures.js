// 구조 도식: hierarchy(위계) · hub(허브) · stack(층 · 피라미드) · steps(계단) · swot(네 칸 분석) — DESIGN.md §6.
// 규칙: 노드 7개 이하(DV-10) · 연결선은 한 종류(diagram.line · stroke.rule — 구조를 잇는 선이라 화살표 없음) ·
// 라운드 radius.node(DV-11) · 노드는 흰 면 채움(diagram.node-fill), 테두리 없음 · 강조 노드 하나만 강조색 면 + on-accent 글자(DV-12) ·
// 아이콘은 선택(DV-13 — 쓰면 그 묶음 모두에). 배치 계산: 위계는 d3-hierarchy tree(DOM 없음, 버전 고정), 나머지는 격자 계산.
// 그리는 일은 render.js. 색 · 두께 · 여백은 디자인 값(design/base.yaml)의 diagram · stroke · radius · grid · spacing에서만.
import { hierarchy as d3Hierarchy, tree as d3Tree } from 'd3-hierarchy';
import { text, icon, NOTE_BUDGET } from './common.js';
import { stepIcons, maxNodes, noteRight } from './diagrams.js';
import { lineWidth } from '../text.js';

const r2 = (v) => Math.round(v * 100) / 100;
const noteSchema = { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 3 };
const nodeProps = { label: { type: 'string' }, desc: { type: 'string' }, icon: { type: 'string' } };
const nodeSchema = { type: 'object', required: ['label'], properties: nodeProps };
const plainNode = { type: 'object', required: ['label'], properties: { label: { type: 'string' }, desc: { type: 'string' } } };

const strong = (ctx) => ctx.tokens.fm.weights.strong;
const PAD = (ctx) => ctx.tokens.diagram().nodePad; // 노드 안 여백 — flow 노드와 같은 토큰
const fillOf = (ctx, hi) => (hi ? ctx.tokens.fm.diagram['highlight-fill'] : ctx.tokens.fm.diagram['node-fill']);
const lineOf = (ctx) => ({ color: ctx.tokens.fm.diagram.line, width: ctx.tokens.fm.stroke.rule });
const insetOf = (ctx, ic) => {
  const pad = PAD(ctx);
  return [pad, pad, pad, pad + (ic ? ic.size + ic.gap : 0)]; // [왼, 오, 아래, 위] — 아이콘은 노드 안 위
};

function nodeParas(ctx, it, hi) {
  // 이름 굵기는 카드 이름과 같은 card.label-weight — 흰 면 + 이름 + 설명이 같은 부품으로 읽히게(DS-33, backlog #74)
  const p = [{ text: it.label, role: 'body', weight: ctx.tokens.fm.card['label-weight'], color: hi ? 'on-accent' : 'ink' }];
  if (it.desc) p.push({ text: it.desc, role: 'caption', gapBefore: 4, color: hi ? 'on-accent' : 'ink-2' });
  return p;
}

/** 노드 높이: 폭 w에 이름 · 설명(· 아이콘)을 넣었을 때 */
function nodeHeight(ctx, id, w, it, hi, ic) {
  return text(ctx, id, 'body', { x: 0, y: 0, w }, nodeParas(ctx, it, hi), { inset: insetOf(ctx, ic) }).h;
}

/** 노드 하나: 둥근 사각 면 + 이름 · 설명. 아이콘은 글 위.
 *  center = 가로 · 세로 가운데 — 단(위계) · 둘레(허브)마다 높이를 맞춘 노드에서 글이 위로 쏠리지 않게 */
function node(ctx, id, iconId, box, it, hi, ic, center = false) {
  const inset = insetOf(ctx, ic);
  const el = text(ctx, id, 'body', box, nodeParas(ctx, it, hi), {
    inset, align: center ? 'center' : 'left', valign: center ? 'middle' : undefined,
    shape: { fill: fillOf(ctx, hi), radius: ctx.tokens.fm.radius.node },
  });
  const els = [el];
  if (ic && it.icon) {
    const pad = PAD(ctx);
    // 세로 가운데면 글 묶음(위 여백 + 아이콘 + 글)이 내려온 만큼 아이콘도 내린다
    const dy = center ? Math.max(0, (box.h - (el.layout.height + inset[2] + inset[3])) / 2) : 0;
    const ix = center ? box.x + (box.w - ic.size) / 2 : box.x + pad;
    const ie = icon(ctx, iconId, it.icon, ix, box.y + dy + pad, { color: hi ? 'on-accent' : undefined });
    if (ie) els.push(ie);
  }
  return els;
}

// ── 위계: 맨 위 하나에서 아래로 갈라진다(조직도 · 분해 트리) ─────────
const hierNodes = (h) => (h && h.root ? [h.root, ...(h.children || []).flatMap((c) => [c, ...(c.children || [])])] : []);

export const hierarchy = {
  name: 'hierarchy',
  chrome: true,
  nodeDesc: 'caption', // 노드 설명 크기 — 아래 받침 줄(points) 설명도 같게(DS-10, backlog #52)
  summary: '위계(조직도 · 분해 트리): 맨 위 하나에서 아래로 갈라진다. 강조 노드 하나(+ 오른쪽 메모 선택)',
  budget: ['노드 7개 이하(맨 위 포함, DV-10) · 3단까지', 'children: 2–6개 · 그 아래 children: 1–4개', 'label: 10자 안팎 · desc: 2줄 이내', 'highlight: 강조할 노드의 label', 'icon: 선택 — 쓰면 모든 노드에, 노드마다 다르게(DV-13)', `${NOTE_BUDGET}(오른쪽)`],
  schema: {
    required: ['hierarchy'],
    properties: {
      hierarchy: {
        type: 'object',
        required: ['root', 'children'],
        properties: {
          root: nodeSchema,
          children: {
            type: 'array', minItems: 2, maxItems: 6,
            items: { type: 'object', required: ['label'], properties: { ...nodeProps, children: { type: 'array', minItems: 1, maxItems: 4, items: nodeSchema } } },
          },
          highlight: { type: 'string' },
        },
      },
      note: noteSchema,
    },
  },
  master: () => 'CONTENT',
  iconGroups: (s) => [['hierarchy', hierNodes(s.hierarchy)]],
  build(ctx, s, a) {
    const { tokens, grid } = ctx;
    const h = s.hierarchy;
    const id = `${s.id}.hierarchy`;
    const nodes = hierNodes(h);
    maxNodes(ctx, s, nodes.length, id);
    const ic = stepIcons(ctx, nodes, id);
    if (h.highlight != null && !nodes.some((nd) => nd.label === h.highlight)) ctx.issue('warn', id, `highlight 「${h.highlight}」인 노드가 없습니다`, 'DV-12');
    const region = s.note ? { ...grid.span(0, 8), y: a.y, h: a.h } : { x: a.x, w: a.w, y: a.y, h: a.h };
    const g = tokens.fm.grid.gutter;
    const root = d3Hierarchy({ ...h.root, children: h.children });
    const leaves = root.leaves().length;
    const w = Math.min(grid.span(0, 3).w, (region.w - (leaves - 1) * g) / leaves);
    if (w < grid.span(0, 2).w - 0.5) ctx.issue('warn', id, `맨 아래 노드가 ${leaves}개라 노드 폭이 ${w.toFixed(0)}pt로 좁습니다 — 이름이 여러 줄로 갈립니다. ${s.note ? 'note를 빼거나 ' : ''}갈래를 줄입니다`, 'DS-12');
    d3Tree().nodeSize([w + g, 1]).separation(() => 1)(root); // 잎 사이 간격을 모두 같게
    const all = root.descendants(); // 단 순서(맨 위 → 아래), 단 안에서는 왼쪽부터
    const hiNode = h.highlight != null ? all.find((nd) => nd.data.label === h.highlight) : null;
    // 단마다 가장 높은 노드에 높이를 맞춘다
    const rowH = [];
    all.forEach((nd, k) => {
      rowH[nd.depth] = Math.max(rowH[nd.depth] || 0, nodeHeight(ctx, `${s.id}.node${k + 1}`, w, nd.data, nd === hiNode, ic));
    });
    const sumH = rowH.reduce((x, y) => x + y, 0);
    // 단 사이: 남는 높이의 절반을 나눠 주되 2–3 거터 — 얇은 2단 위계가 가운데 띠처럼 보이지 않게
    let vgap = Math.min(3 * g, Math.max(2 * g, (region.h - sumH) / (rowH.length - 1) / 2));
    // 좁은 자리(칸 배치의 칸)에서는 단 사이를 1 거터까지 줄인다 — 그래도 넘치면 아래 오류
    if (sumH + vgap * (rowH.length - 1) > region.h) vgap = Math.max(g, (region.h - sumH) / (rowH.length - 1));
    const total = sumH + vgap * (rowH.length - 1);
    if (total > region.h + 0.5) ctx.issue('error', id, `위계도가 본문 영역 높이를 넘습니다(${total.toFixed(0)}pt > ${region.h.toFixed(0)}pt) — 설명을 줄이거나 단을 줄입니다`, 'DS-12');
    const rowY = [];
    let y = region.y; // 위끝 맞춤 — 다른 본문 패턴과 같은 시작선. 아래가 많이 비면 DS-41이 알린다
    rowH.forEach((rh, d) => {
      rowY[d] = y;
      y += rh + vgap;
    });
    const xs = all.map((nd) => nd.x);
    const minX = Math.min(...xs);
    const spanW = Math.max(...xs) - minX + w;
    const X = (nd) => region.x + (region.w - spanW) / 2 + (nd.x - minX); // 노드 왼쪽 끝
    const els = [];
    const line = lineOf(ctx);
    // 연결선(뒤): 부모 아래 가운데 → 두 단 사이 가로선 → 자식 위 가운데
    let li = 0;
    for (const p of all) {
      if (!p.children) continue;
      const px = X(p) + w / 2;
      const yb = rowY[p.depth] + rowH[p.depth];
      const yc = rowY[p.depth + 1];
      const ym = (yb + yc) / 2;
      els.push({ kind: 'line', id: `${s.id}.link${++li}`, x1: px, y1: yb, x2: px, y2: ym, ...line });
      const cxs = p.children.map((c) => X(c) + w / 2);
      if (cxs.length > 1) els.push({ kind: 'line', id: `${s.id}.link${++li}`, x1: Math.min(...cxs), y1: ym, x2: Math.max(...cxs), y2: ym, ...line });
      for (const cx of cxs) els.push({ kind: 'line', id: `${s.id}.link${++li}`, x1: cx, y1: ym, x2: cx, y2: yc, ...line });
    }
    all.forEach((nd, k) => {
      els.push(...node(ctx, `${s.id}.node${k + 1}`, `${s.id}.icon${k + 1}`, { x: X(nd), y: rowY[nd.depth], w, h: rowH[nd.depth] }, nd.data, nd === hiNode, ic, true));
    });
    if (s.note) els.push(noteRight(ctx, s, a));
    return els;
  },
};

// ── 허브: 가운데 하나를 둘레 항목이 둘러싼다 ─────────────────────────
export const hub = {
  name: 'hub',
  chrome: true,
  nodeDesc: 'caption', // 노드 설명 크기 — 아래 받침 줄(points) 설명도 같게(DS-10, backlog #52)
  summary: '허브: 가운데 하나를 둘레 항목이 둘러싼다(플랫폼 · 생태계 · 이해관계자). 강조는 가운데(기본) 또는 둘레 하나',
  budget: ['items: 3–6개(가운데 포함 노드 7개 이하, DV-10)', 'center · label: 10자 안팎 · desc: 2줄 이내', 'highlight: 비우면 가운데, 번호(0부터)면 그 둘레 항목', 'icon: 선택, 둘레 항목에 — 쓰면 모두에, 항목마다 다르게(DV-13)', `${NOTE_BUDGET}(오른쪽)`],
  schema: {
    required: ['hub'],
    properties: {
      hub: {
        type: 'object',
        required: ['center', 'items'],
        properties: {
          center: plainNode,
          items: { type: 'array', minItems: 3, maxItems: 6, items: nodeSchema },
          highlight: { type: 'integer', minimum: 0 },
        },
      },
      note: noteSchema,
    },
  },
  master: () => 'CONTENT',
  iconGroups: (s) => [['hub.items', s.hub?.items]],
  build(ctx, s, a) {
    const { grid } = ctx;
    const hb = s.hub;
    const id = `${s.id}.hub`;
    const n = hb.items.length;
    maxNodes(ctx, s, n + 1, id);
    const ic = stepIcons(ctx, hb.items, id);
    const hiAt = hb.highlight ?? -1; // -1 = 가운데
    if (hiAt >= n) ctx.issue('warn', id, `highlight ${hiAt} — 둘레 항목 번호는 0–${n - 1}`, 'DV-12');
    const region = s.note ? { ...grid.span(0, 8), y: a.y, h: a.h } : { x: a.x, w: a.w, y: a.y, h: a.h };
    const w = Math.min(grid.span(0, 3).w, region.w / 4);
    const ih = Math.max(...hb.items.map((it, i) => nodeHeight(ctx, `${s.id}.item${i + 1}`, w, it, hiAt === i, ic)));
    const ch = Math.max(ih, nodeHeight(ctx, `${s.id}.center`, w, hb.center, hiAt < 0, null));
    const cx = region.x + region.w / 2;
    const cy = region.y + region.h / 2;
    const rx = region.w / 2 - w / 2;
    const ry = region.h / 2 - ih / 2;
    // 둘레: 12시에서 시계 방향으로 고르게(타원 위)
    const boxes = hb.items.map((_, i) => {
      const t = ((-90 + (i * 360) / n) * Math.PI) / 180;
      return { x: cx + rx * Math.cos(t) - w / 2, y: cy + ry * Math.sin(t) - ih / 2, w, h: ih };
    });
    const cbox = { x: cx - w / 2, y: cy - ch / 2, w, h: ch };
    const hit = (p, q) => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
    // 타원 위 자리가 가운데 상자에 붙으면(항목 5개일 때 아래 두 자리 등 — 바퀴살이 토막이 됨) 가로로 2거터 띄운다.
    // 위 · 아래 정가운데 자리는 그대로
    const g = ctx.tokens.fm.grid.gutter;
    for (const b of boxes) {
      const off = b.x + w / 2 - cx;
      const sep = Math.max(Math.abs(off) - w, Math.abs(b.y + ih / 2 - cy) - (ih + ch) / 2); // 두 상자 사이 빈틈(가로 · 세로 중 큰 쪽)
      if (Math.abs(off) > 0.5 && sep < 2 * g) b.x = cx + Math.sign(off) * (w + 2 * g) - w / 2;
    }
    if (boxes.some((b, i) => hit(b, cbox) || boxes.some((c, j) => j > i && hit(b, c)))) {
      ctx.issue('error', id, '허브 항목이 서로 겹칩니다 — 설명을 줄이거나 항목을 줄입니다', 'DS-12');
    }
    // 바퀴살(뒤): 가운데 상자 가장자리 → 항목 상자 가장자리(두 상자 가운데를 잇는 선 위)
    const edge = (x, y, hw, hh, dx, dy) => {
      const t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
      return [x + dx * t, y + dy * t];
    };
    const els = [];
    const line = lineOf(ctx);
    boxes.forEach((b, i) => {
      const bx = b.x + w / 2;
      const by = b.y + ih / 2;
      const [x1, y1] = edge(cx, cy, w / 2, ch / 2, bx - cx, by - cy);
      const [x2, y2] = edge(bx, by, w / 2, ih / 2, cx - bx, cy - by);
      els.push({ kind: 'line', id: `${s.id}.spoke${i + 1}`, x1, y1, x2, y2, ...line });
    });
    els.push(...node(ctx, `${s.id}.center`, null, cbox, hb.center, hiAt < 0, null, true));
    boxes.forEach((b, i) => els.push(...node(ctx, `${s.id}.item${i + 1}`, `${s.id}.icon${i + 1}`, b, hb.items[i], hiAt === i, ic, true)));
    if (s.note) els.push(noteRight(ctx, s, a));
    return els;
  },
};

// ── 층: 위아래로 쌓인 구조 · 피라미드 ───────────────────────────────
function layerBands(ctx, s, a) {
  const { tokens } = ctx;
  const st = s.stack;
  const n = st.layers.length;
  const pad = PAD(ctx);
  const gap = tokens.fm.spacing.base; // 층 사이 바탕색 틈
  const sw = strong(ctx);
  const labelW = Math.min(a.w * 0.3, Math.max(...st.layers.map((l) => Math.ceil(lineWidth(tokens, 'body', l.label, sw)))) + 3 * pad);
  const descX = a.x + labelW;
  const descW = a.w - labelW - pad;
  const heights = st.layers.map((l, i) => Math.max(
    text(ctx, `${s.id}.label${i + 1}`, 'body', { x: 0, y: 0, w: labelW - 2 * pad }, [l.label], { weight: sw }).h,
    l.desc ? text(ctx, `${s.id}.desc${i + 1}`, 'body', { x: 0, y: 0, w: descW }, [l.desc]).h : 0,
  ));
  const need = Math.max(...heights) + 2 * pad;
  const fill = (a.h - gap * (n - 1)) / n;
  const bh = Math.max(need, Math.min(fill, need * 2)); // 영역을 채우되 글 높이의 두 배보다 두껍게 하지 않는다
  const total = bh * n + gap * (n - 1);
  if (total > a.h + 0.5) ctx.issue('error', `${s.id}.stack`, `층이 본문 영역 높이를 넘습니다(${total.toFixed(0)}pt > ${a.h.toFixed(0)}pt) — 설명을 줄이거나 층을 줄입니다`, 'DS-12');
  const top = a.y; // 위끝 맞춤(위계와 같음)
  const els = [];
  st.layers.forEach((l, i) => {
    const hi = st.highlight === i;
    const y = top + i * (bh + gap);
    const band = { kind: 'rect', id: `${s.id}.layer${i + 1}`, x: a.x, y, w: a.w, h: bh, fill: fillOf(ctx, hi), radius: tokens.fm.radius.node };
    els.push(band);
    els.push(text(ctx, `${s.id}.label${i + 1}`, 'body', { x: a.x + pad, y, w: labelW - 2 * pad, h: bh }, [l.label], { weight: sw, color: hi ? 'on-accent' : 'ink', valign: 'middle' }));
    if (l.desc) els.push(text(ctx, `${s.id}.desc${i + 1}`, 'body', { x: descX, y, w: descW, h: bh }, [l.desc], { color: hi ? 'on-accent' : 'ink-2', valign: 'middle' }));
  });
  return els;
}

function pyramidBands(ctx, s, a) {
  const { tokens, grid } = ctx;
  const st = s.stack;
  const n = st.layers.length;
  const pad = PAD(ctx);
  const gap = tokens.fm.spacing.base;
  const sw = strong(ctx);
  const hasDesc = st.layers.some((l) => l.desc);
  const W = hasDesc ? grid.span(0, 5).w : grid.span(0, 8).w; // 설명이 있으면 왼쪽 피라미드 + 오른쪽 설명
  const px = hasDesc ? a.x : a.x + (a.w - W) / 2;
  const H = a.h;
  const bh = (H - gap * (n - 1)) / n;
  const lineH = tokens.style('body').lineSpacing;
  // 꼭대기 폭: 첫 층 이름이 그 줄 높이에서 들어가는 만큼(피라미드 폭의 18–70%)
  const L0 = Math.ceil(lineWidth(tokens, 'body', st.layers[0].label, sw));
  const f = (bh - lineH) / 2 / H;
  const wTop = Math.min(W * 0.7, Math.max(W * 0.18, (L0 + 2 * pad - W * f) / (1 - f)));
  const widthAt = (yy) => wTop + (W - wTop) * ((yy - a.y) / H);
  const els = [];
  st.layers.forEach((l, i) => {
    const hi = st.highlight === i;
    const y = a.y + i * (bh + gap);
    const wt = widthAt(y);
    const wb = widthAt(y + bh);
    const d = `M${r2((W - wt) / 2)} 0L${r2((W + wt) / 2)} 0L${r2((W + wb) / 2)} ${r2(bh)}L${r2((W - wb) / 2)} ${r2(bh)}Z`;
    els.push({ kind: 'path', id: `${s.id}.layer${i + 1}`, x: px, y, w: W, h: bh, d, fill: fillOf(ctx, hi) });
    const lw = widthAt(y + (bh - lineH) / 2) - 2 * pad; // 이름 윗줄 높이의 층 폭
    const lab = text(ctx, `${s.id}.label${i + 1}`, 'body', { x: px + (W - lw) / 2, y: 0, w: lw }, [l.label], { maxLines: 2, align: 'center', weight: sw, color: hi ? 'on-accent' : 'ink' });
    lab.y = y + (bh - lab.h) / 2;
    els.push(lab);
    if (l.desc) {
      const dx = px + W + 2 * tokens.fm.grid.gutter;
      const de = text(ctx, `${s.id}.desc${i + 1}`, 'body', { x: dx, y: 0, w: a.x + a.w - dx }, [l.desc], { maxLines: 3, color: 'ink-2' });
      de.y = y + (bh - de.h) / 2;
      els.push(de);
    }
  });
  return els;
}

export const stack = {
  name: 'stack',
  chrome: true,
  summary: '층: 위아래로 쌓인 구조(서비스 층 · 역량 층) 또는 피라미드(shape: pyramid — 위로 갈수록 좁아짐). 강조 층 하나',
  budget: ['layers: 2–6개, 위 → 아래 순서', 'label: 10자 안팎 · desc: 1–2줄(층 안 오른쪽, 피라미드는 오른쪽 칸)', 'shape: layers(기본) | pyramid', 'highlight: 강조 층 번호(0부터)'],
  schema: {
    required: ['stack'],
    properties: {
      stack: {
        type: 'object',
        required: ['layers'],
        properties: {
          layers: { type: 'array', minItems: 2, maxItems: 6, items: plainNode },
          shape: { enum: ['layers', 'pyramid'] },
          highlight: { type: 'integer', minimum: 0 },
        },
      },
    },
  },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    maxNodes(ctx, s, s.stack.layers.length, `${s.id}.stack`);
    return s.stack.shape === 'pyramid' ? pyramidBands(ctx, s, a) : layerBands(ctx, s, a);
  },
};

// ── 계단: 단계를 밟아 올라간다 ──────────────────────────────────────
export const steps = {
  name: 'steps',
  chrome: true,
  nodeDesc: 'caption', // 노드 설명 크기 — 아래 받침 줄(points) 설명도 같게(DS-10, backlog #52)
  summary: '계단: 단계를 밟아 올라간다(성숙도 · 성장 단계). 왼쪽 아래 → 오른쪽 위, 강조 단계는 제목이 짚을 때 하나',
  budget: ['items: 3–5개, 낮은 단계 → 높은 단계', 'label: 10자 안팎 · desc: 3줄 이내', 'highlight: 강조 단계 번호(0부터) — 제목이 짚는 목표 단계가 있을 때만(DS-01)', 'icon: 선택 — 쓰면 모든 단계에, 단계마다 다르게(DV-13)'],
  schema: {
    required: ['steps'],
    properties: {
      steps: {
        type: 'object',
        required: ['items'],
        properties: { items: { type: 'array', minItems: 3, maxItems: 5, items: nodeSchema }, highlight: { type: 'integer', minimum: 0 } },
      },
    },
  },
  master: () => 'CONTENT',
  iconGroups: (s) => [['steps.items', s.steps?.items]],
  build(ctx, s, a) {
    const { tokens } = ctx;
    const sp = s.steps;
    const id = `${s.id}.steps`;
    const n = sp.items.length;
    maxNodes(ctx, s, n, id);
    const ic = stepIcons(ctx, sp.items, id);
    const g = tokens.fm.grid.gutter;
    const w = (a.w - g * (n - 1)) / n;
    // 가장 낮은 단 = 가장 긴 글이 들어가는 높이, 한 단마다 같은 만큼 오른다(바닥은 본문 끝선)
    const h0 = Math.max(...sp.items.map((it, i) => nodeHeight(ctx, `${s.id}.step${i + 1}`, w, it, sp.highlight === i, ic)));
    const rise = Math.max(0, (a.h - h0) / (n - 1));
    if (rise < tokens.style('body').lineSpacing) ctx.issue('warn', id, `단마다 ${rise.toFixed(0)}pt만 오릅니다 — 설명을 줄여 계단이 보이게 합니다`, 'DS-12');
    const els = [];
    const D = tokens.fm.diagram;
    const r = tokens.fm.radius.node;
    // 디딤판(글 칸)만 노드 면으로, 오른 높이는 아래에 옅은 면으로 — 바닥까지 칠한 면이 글보다 훨씬 커 빈 덩어리로 보이던 것(backlog #73)
    sp.items.forEach((it, i) => {
      const x = a.x + i * (w + g);
      const y = a.y + a.h - h0 - rise * i;
      const hi = sp.highlight === i;
      if (rise * i > 0.5) els.push({ kind: 'rect', id: `${s.id}.riser${i + 1}`, x, y: y + h0 - r, w, h: rise * i + r, fill: hi ? D['riser-highlight'] : D['riser-fill'], radius: r });
      els.push(...node(ctx, `${s.id}.step${i + 1}`, `${s.id}.icon${i + 1}`, { x, y, w, h: h0 }, it, hi, ic));
    });
    return els;
  },
};

// ── SWOT: 강점 · 약점 · 기회 · 위협 네 칸 ────────────────────────────
const QUADS = [['strengths', '강점'], ['weaknesses', '약점'], ['opportunities', '기회'], ['threats', '위협']];
const quadSchema = { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 3 };

export const swot = {
  name: 'swot',
  chrome: true,
  summary: 'SWOT: 강점 · 약점(안) / 기회 · 위협(밖) 네 칸. 강조 칸 하나 선택',
  budget: ['strengths · weaknesses · opportunities · threats: 칸마다 1–3줄, 한 줄 25자 안팎', 'highlight: 강조할 칸(strengths · weaknesses · opportunities · threats)'],
  schema: {
    required: ['swot'],
    properties: {
      swot: {
        type: 'object',
        required: QUADS.map(([k]) => k),
        properties: { ...Object.fromEntries(QUADS.map(([k]) => [k, quadSchema])), highlight: { enum: QUADS.map(([k]) => k) } },
      },
    },
  },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    const { tokens } = ctx;
    const sw = s.swot;
    const g = tokens.fm.grid.gutter;
    const cw = (a.w - g) / 2;
    const ch = (a.h - g) / 2;
    const pad = PAD(ctx);
    return QUADS.map(([k, name], i) => {
      const hi = sw.highlight === k;
      const paras = [
        { text: name, role: 'body', weight: strong(ctx), color: hi ? 'on-accent' : 'ink' },
        ...sw[k].map((t) => ({ text: t, role: 'body', gapBefore: tokens.card().stack, color: hi ? 'on-accent' : 'ink-2' })),
      ];
      const box = { x: a.x + (i % 2) * (cw + g), y: a.y + Math.floor(i / 2) * (ch + g), w: cw, h: ch };
      return text(ctx, `${s.id}.${k}`, 'body', box, paras, { inset: [pad, pad, pad, pad], shape: { fill: fillOf(ctx, hi), radius: tokens.fm.radius.node } });
    });
  },
};
