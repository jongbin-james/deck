// 도식 장: matrix(포지셔닝 맵) · cycle(순환) · flow(흐름). DESIGN.md §6:
// 노드 7개 이하 · 선 굵기·화살표·라운드 각 한 종류 · 노드는 흰 면 채움(diagram.node-fill, 테두리 없음) · 강조 노드 하나만 강조색.
import { text, icon, NOTE_BUDGET } from './common.js';
import { layoutText } from '../text.js';
import { checkStepIcons } from '../icons.js';

const noteSchema = { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 3 };
const stepSchema = {
  type: 'array', minItems: 3, maxItems: 9, // 상한은 diagram.max-nodes(조밀 9)가 정한다
  items: { type: 'object', required: ['label'], properties: { label: { type: 'string' }, desc: { type: 'string' }, icon: { type: 'string' } } },
};

/** 단계 아이콘(DV-13): 쓰면 아이콘 토큰, 안 쓰면 null. 문제는 오류로 알린다(린트도 같은 검사) */
export function stepIcons(ctx, steps, id) {
  const { used, problems } = checkStepIcons(steps);
  for (const msg of problems) ctx.issue('error', id, `${msg}(DV-13)`, 'DV-13');
  return used ? ctx.tokens.icon() : null;
}

export function maxNodes(ctx, s, n, id) {
  const max = ctx.tokens.fm.diagram['max-nodes'];
  if (n > max) ctx.issue('error', id, `노드 ${n}개 > ${max}개 — 묶으세요(DV-10)`, 'DV-10');
}

export function noteRight(ctx, s, a, cols = 4) {
  const nb = ctx.grid.span(12 - cols, cols);
  return text(ctx, `${s.id}.note`, 'body', { x: nb.x, y: a.y, w: nb.w, h: a.h }, s.note, { paraGap: ctx.tokens.card().listGap });
}

export const matrix = {
  name: 'matrix',
  chrome: true,
  summary: '포지셔닝 맵: 두 축 위에 항목을 놓는다. 강조 항목은 제목이 짚을 때 하나(+ 오른쪽 메모 선택)',
  budget: ['items: 8개 이하, x·y는 0–1(0 = low, 1 = high)', '축 끝 이름은 6자 안팎', 'quadrants: 선택, 네 칸 이름(왼위·오위·왼아래·오아래)', NOTE_BUDGET],
  schema: {
    required: ['matrix'],
    properties: {
      matrix: {
        type: 'object',
        required: ['x', 'y', 'items'],
        properties: {
          x: { type: 'object', required: ['low', 'high'], properties: { low: { type: 'string' }, high: { type: 'string' } } },
          y: { type: 'object', required: ['low', 'high'], properties: { low: { type: 'string' }, high: { type: 'string' } } },
          items: {
            type: 'array', minItems: 2, maxItems: 8,
            items: { type: 'object', required: ['name', 'x', 'y'], properties: { name: { type: 'string' }, x: { type: 'number', minimum: 0, maximum: 1 }, y: { type: 'number', minimum: 0, maximum: 1 }, highlight: { type: 'boolean' }, label: { enum: ['left', 'right', 'top', 'bottom'] } } },
          },
          quadrants: { type: 'array', items: { type: 'string' }, minItems: 4, maxItems: 4 },
        },
      },
      note: noteSchema,
    },
  },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    const { tokens, grid } = ctx;
    const m = s.matrix;
    const els = [];
    const box = s.note ? { ...grid.span(0, 7), y: a.y, h: a.h } : { ...grid.span(1, 10), y: a.y, h: a.h };
    const cap = tokens.style('caption');
    const capH = cap.lineSpacing;
    // 플롯 영역: 축 이름이 들어갈 여백을 둔다
    const P = { x: box.x, y: box.y + capH + 8, w: box.w, h: box.h - 2 * (capH + 8) };
    const cx = P.x + P.w / 2;
    const cy = P.y + P.h / 2;
    const lineC = tokens.fm.diagram.axis;
    const sw = tokens.fm.stroke.rule;
    els.push({ kind: 'line', id: `${s.id}.axis-x`, x1: P.x, y1: cy, x2: P.x + P.w, y2: cy, color: lineC, width: sw, tail: 'triangle' });
    els.push({ kind: 'line', id: `${s.id}.axis-y`, x1: cx, y1: P.y + P.h, x2: cx, y2: P.y, color: lineC, width: sw, tail: 'triangle' });
    const lw = 120;
    els.push(text(ctx, `${s.id}.x-low`, 'caption', { x: P.x, y: cy + 6, w: lw }, [m.x.low], { maxLines: 1 }));
    els.push(text(ctx, `${s.id}.x-high`, 'caption', { x: P.x + P.w - lw, y: cy + 6, w: lw }, [m.x.high], { maxLines: 1, align: 'right' }));
    els.push(text(ctx, `${s.id}.y-high`, 'caption', { x: cx - lw / 2, y: box.y, w: lw }, [m.y.high], { maxLines: 1, align: 'center' }));
    els.push(text(ctx, `${s.id}.y-low`, 'caption', { x: cx - lw / 2, y: P.y + P.h + 8, w: lw }, [m.y.low], { maxLines: 1, align: 'center' }));
    if (m.quadrants) {
      const qw = P.w / 2 - 24;
      const spots = [
        [P.x + 8, P.y + 8, 'left'],
        [cx + 16, P.y + 8, 'right'],
        [P.x + 8, P.y + P.h - capH - 8, 'left'],
        [cx + 16, P.y + P.h - capH - 8, 'right'],
      ];
      m.quadrants.forEach((q, i) => {
        if (!q) return;
        const [qx, qy, al] = spots[i];
        els.push(text(ctx, `${s.id}.q${i + 1}`, 'caption', { x: al === 'right' ? qx : qx, y: qy, w: qw }, [q], { maxLines: 1, align: al === 'right' ? 'right' : 'left' }));
      });
    }
    const hiCount = m.items.filter((it) => it.highlight).length;
    if (hiCount > 1) ctx.issue('warn', `${s.id}.items`, `강조 항목 ${hiCount}개 — 하나만(DS-01)`, 'DS-01');
    const pad = 20;
    m.items.forEach((it, i) => {
      const px = P.x + pad + it.x * (P.w - 2 * pad);
      const py = P.y + pad + (1 - it.y) * (P.h - 2 * pad);
      const d = it.highlight ? 12 : 8;
      els.push({ kind: 'ellipse', id: `${s.id}.dot${i + 1}`, x: px - d / 2, y: py - d / 2, w: d, h: d, fill: it.highlight ? 'accent' : tokens.fm.diagram.line });
      const role = it.highlight ? 'body' : 'caption';
      const st = tokens.style(role, { weight: it.highlight ? tokens.fm.weights.strong : undefined });
      const w = 140;
      const side = it.label || (it.x > 0.75 ? 'left' : 'right');
      const box2 = {
        right: { x: px + d / 2 + 6, y: py - st.lineSpacing / 2, align: 'left' },
        left: { x: px - d / 2 - 6 - w, y: py - st.lineSpacing / 2, align: 'right' },
        top: { x: px - w / 2, y: py - d / 2 - 4 - st.lineSpacing, align: 'center' },
        bottom: { x: px - w / 2, y: py + d / 2 + 4, align: 'center' },
      }[side];
      els.push(text(ctx, `${s.id}.item${i + 1}`, role, { x: box2.x, y: box2.y, w }, [it.name], { maxLines: 1, align: box2.align, weight: it.highlight ? tokens.fm.weights.strong : undefined, color: 'ink' }));
    });
    if (s.note) els.push(noteRight(ctx, s, a));
    return els;
  },
};

export const cycle = {
  name: 'cycle',
  chrome: true,
  nodeDesc: 'caption', // 노드 설명 크기 — 아래 받침 줄(points) 설명도 같게(DS-10, backlog #52)
  summary: '순환(플라이휠): 원 위의 단계가 화살표로 돈다. 강조 단계는 제목이 짚을 때 하나(+ 가운데 이름 선택)',
  budget: ['steps: 3–6개(노드 7개 이하, DV-10)', 'label: 8자 안팎 · desc: 2줄 이내', 'icon: 선택, Lucide 이름 — 쓰면 모든 단계에, 단계마다 다르게(DV-13)', 'center: 선택, 한 단어'],
  schema: {
    required: ['cycle'],
    properties: {
      cycle: {
        type: 'object',
        required: ['steps'],
        properties: { steps: stepSchema, center: { type: 'string' }, highlight: { type: 'integer', minimum: 0 } },
      },
      note: noteSchema,
    },
  },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    const { tokens, grid } = ctx;
    const c = s.cycle;
    const n = c.steps.length;
    maxNodes(ctx, s, n, `${s.id}.cycle`);
    const ic = stepIcons(ctx, c.steps, `${s.id}.cycle`);
    const iconBlock = ic ? ic.size + ic.gap : 0; // 아이콘은 라벨 위 — 라벨 덩어리 높이에 더한다
    const els = [];
    const region = s.note ? { ...grid.span(0, 8), y: a.y, h: a.h } : { x: a.x, w: a.w, y: a.y, h: a.h };
    const cx = region.x + region.w / 2;
    const sw = tokens.fm.stroke.rule;
    const { base: dot, highlight: dotHi } = tokens.fm.diagram.dot;
    const CY = tokens.fm.diagram.cycle;
    const off = CY.gap;
    const edge = off + 12; // 라벨 바깥 여유(점 → 라벨 간격 + 영역 끝까지)
    // 0° = 3시, 시계 방향. 짝수 단계는 180/n만큼 돌려 12시 · 6시에 점을 두지 않는다 — 위아래 라벨이 빠져 반지름을 키울 수 있다(backlog #11)
    const start = 270 + (n % 2 === 0 ? 180 / n : 0);
    const angleOf = (i) => (start + (i * 360) / n) % 360;
    const parasOf = (st) => {
      const p = [{ text: st.label, role: 'body', weight: tokens.fm.weights.strong }];
      if (st.desc) p.push({ text: st.desc, role: 'caption', gapBefore: 2 });
      return p;
    };
    // 반지름 R에서 라벨 상자 배치(세로는 원 중심 기준 상대값). 위·아래 라벨 높이까지 본문 영역에 들어가야 한다(DS-30 · DS-12)
    const place = (R) => {
      const labelW = Math.min(CY['label-w'], region.w / 2 - R - edge);
      let top = -R - dotHi / 2;
      let bottom = R + dotHi / 2;
      const items = c.steps.map((st, i) => {
        const th = (angleOf(i) * Math.PI) / 180;
        const cos = Math.cos(th);
        const sin = Math.sin(th);
        const px = cx + R * cos;
        const py = R * sin;
        let box;
        let align;
        if (cos > 0.2) {
          box = { x: px + off, w: labelW };
          align = 'left';
        } else if (cos < -0.2) {
          box = { x: px - off - labelW, w: labelW };
          align = 'right';
        } else {
          box = { x: px - labelW / 2, w: labelW };
          align = 'center';
        }
        const h = iconBlock + layoutText(tokens, { role: 'body', paras: parasOf(st), w: labelW, balance: true }).height;
        // 12시 · 6시는 점 위 · 아래, 대각선은 원 바깥쪽으로(위쪽 점은 라벨 아래 끝을 점에, 아래쪽 점은 위 끝을 점에) — 가운데 맞춤이면 점에서 이어지는 호가 라벨을 지난다
        const y = Math.abs(cos) <= 0.2 ? (sin < 0 ? py - off - h : py + off) : Math.abs(sin) > 0.35 ? (sin < 0 ? py + dotHi / 2 - h : py - dotHi / 2) : py - h / 2;
        top = Math.min(top, y);
        bottom = Math.max(bottom, y + h);
        return { box, align, y, px, py };
      });
      return { R, items, top, bottom };
    };
    const R_MIN = CY['r-min'];
    let L = place(Math.max(R_MIN, Math.min(region.h / 2 - edge, CY['r-max'], region.w / 2 - edge - CY['label-min'])));
    while (L.bottom - L.top > region.h && L.R > R_MIN) L = place(L.R - 2);
    if (L.bottom - L.top > region.h + 0.5) ctx.issue('error', `${s.id}.cycle`, `순환도가 본문 영역 높이를 넘습니다(${(L.bottom - L.top).toFixed(0)}pt > ${region.h.toFixed(0)}pt) — 설명을 줄이거나 단계를 줄입니다`, 'DS-12');
    const R = L.R;
    const lw = L.items[0]?.box.w ?? 0;
    if (lw < CY['label-min'] * 0.6) ctx.issue('warn', `${s.id}.cycle`, `순환도 자리가 좁아 단계 이름 칸이 ${Math.round(lw)}pt뿐입니다 — 칸을 넓히거나(span) 단계를 줄입니다`, 'DS-31');
    const cy = region.y + (region.h - (L.bottom - L.top)) / 2 - L.top; // 라벨까지 포함한 덩어리를 세로 가운데에
    const gapDeg = (Math.asin((dotHi / 2 + 8) / R) * 180) / Math.PI;
    for (let i = 0; i < n; i++) {
      const a0 = (angleOf(i) + gapDeg) % 360;
      const a1 = (angleOf(i + 1) - gapDeg + 360) % 360;
      els.push({ kind: 'arc', id: `${s.id}.arc${i + 1}`, x: cx - R, y: cy - R, w: 2 * R, h: 2 * R, start: a0, end: a1, color: tokens.fm.diagram.line, width: sw, tail: 'triangle' });
    }
    c.steps.forEach((st, i) => {
      const it = L.items[i];
      const hi = c.highlight === i;
      const d = hi ? dotHi : dot;
      els.push({ kind: 'ellipse', id: `${s.id}.dot${i + 1}`, x: it.px - d / 2, y: cy + it.py - d / 2, w: d, h: d, fill: hi ? 'accent' : tokens.fm.diagram.line });
      if (ic) {
        const ix = it.align === 'left' ? it.box.x : it.align === 'right' ? it.box.x + it.box.w - ic.size : it.box.x + (it.box.w - ic.size) / 2;
        const ie = icon(ctx, `${s.id}.icon${i + 1}`, st.icon, ix, cy + it.y);
        if (ie) els.push(ie);
      }
      const el = text(ctx, `${s.id}.step${i + 1}`, 'body', { ...it.box, y: 0 }, parasOf(st), { align: it.align, balance: true });
      el.y = cy + it.y + iconBlock;
      els.push(el);
    });
    if (c.center) {
      const w = R * 1.2;
      const ce = text(ctx, `${s.id}.center`, 'body', { x: cx - w / 2, y: 0, w }, [c.center], { maxLines: 2, align: 'center', weight: tokens.fm.weights.strong });
      ce.y = cy - ce.h / 2;
      els.push(ce);
    }
    if (s.note) els.push(noteRight(ctx, s, a));
    return els;
  },
};

export const flow = {
  name: 'flow',
  chrome: true,
  nodeDesc: 'caption', // 노드 설명 크기 — 아래 받침 줄(points) 설명도 같게(DS-10, backlog #52)
  summary: '흐름: 차례로 일어나는 단계(왼→오). 강조 단계는 제목이 짚을 때 하나 — 차례 설명이면 비움(+ 아래 메모 선택)',
  budget: ['steps: 3–6개', 'label: 10자 안팎 · desc: 3줄 이내', 'icon: 선택, Lucide 이름 — 쓰면 모든 단계에, 단계마다 다르게(DV-13)', `${NOTE_BUDGET}(흐름 아래)`],
  schema: {
    required: ['flow'],
    properties: {
      flow: { type: 'object', required: ['steps'], properties: { steps: stepSchema, highlight: { type: 'integer', minimum: 0 } } },
      note: noteSchema,
    },
  },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    const { tokens } = ctx;
    const f = s.flow;
    const n = f.steps.length;
    maxNodes(ctx, s, n, `${s.id}.flow`);
    const ic = stepIcons(ctx, f.steps, `${s.id}.flow`);
    const els = [];
    const gap = tokens.fm.diagram['flow-gap'];
    const base = tokens.fm.spacing.base;
    const w = (a.w - gap * (n - 1)) / n;
    const pad = tokens.diagram().nodePad;
    const inset = [pad, pad, pad, pad + (ic ? ic.size + ic.gap : 0)]; // [왼, 오, 아래, 위] — 아이콘은 노드 안 왼쪽 위
    const r = tokens.fm.radius.node;
    // 먼저 재고 가장 높은 단계에 높이를 맞춘다
    const probes = f.steps.map((st, i) => {
      const hi = f.highlight === i;
      const paras = [{ text: st.label, role: 'body', weight: tokens.fm.card['label-weight'], color: hi ? 'on-accent' : 'ink' }]; // 카드 이름과 같은 굵기(backlog #74)
      if (st.desc) paras.push({ text: st.desc, role: 'caption', gapBefore: 4, color: hi ? 'on-accent' : 'ink-2' });
      return { hi, paras };
    });
    const heights = probes.map((p, i) => text(ctx, `${s.id}.probe${i}`, 'body', { x: 0, y: 0, w }, p.paras, { inset }).h);
    const h = Math.max(...heights, tokens.fm.diagram['flow-min']);
    // 메모가 없으면 본문 영역 세로 가운데(간격 단위로 맞춤) — 홀로 있으면 광학 중심이라 4단위 위로, 아래 받침 줄(points · takeaway)이 있으면 둘 사이 가운데
    const lift = s.points || s.takeaway ? 0 : 4 * base;
    const top = s.note ? a.y : ctx.grid.snap(a.y + (a.h - h) / 2 - lift);
    probes.forEach((p, i) => {
      const x = a.x + i * (w + gap);
      els.push(text(ctx, `${s.id}.step${i + 1}`, 'body', { x, y: top, w, h }, p.paras, {
        inset, shape: { fill: p.hi ? 'accent' : tokens.fm.diagram['node-fill'], radius: r },
      }));
      if (ic) {
        const ie = icon(ctx, `${s.id}.icon${i + 1}`, f.steps[i].icon, x + pad, top + pad, { color: p.hi ? 'on-accent' : undefined });
        if (ie) els.push(ie);
      }
      if (i < n - 1) {
        const yMid = top + h / 2;
        els.push({ kind: 'line', id: `${s.id}.arrow${i + 1}`, x1: x + w + 2 * base, y1: yMid, x2: x + w + gap - 2 * base, y2: yMid, color: tokens.fm.diagram.line, width: tokens.fm.stroke.rule, tail: 'triangle' });
      }
    });
    if (s.note) {
      const y = a.y + h + tokens.card().sectionGap;
      els.push(text(ctx, `${s.id}.note`, 'body', { x: a.x, y, w: ctx.grid.span(0, 8).w, h: a.bottom - y }, s.note, { paraGap: ctx.tokens.card().listGap }));
    }
    return els;
  },
};
