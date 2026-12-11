// 도형 차트(DV-14) — PowerPoint에 차트 유형이 없는 것만 네이티브 도형으로 그린다.
//   funnel 깔때기 · progress 진척 막대(목표 눈금) · slope 기울기 · treemap 트리맵 · sankey 생키 · venn 벤
// chart 패턴(data.js)이 chart.type으로 부른다 — 머리 줄(단위 · 출처 위첨자) · 오른쪽 칸(aside · note)은 차트와 같다.
// 값은 deck.yaml의 chart 칸에서만 온다(사실 ID 연결 — check ⑥ · lint RS-02). 그린 값은 첫 도형의 plot에 남겨
// layout.json → check 「도형 차트 값 = 스펙」이 대조한다. 배치 계산만 d3(DOM 없음), 그리는 일은 render.js.
// 색 · 두께 · 여백은 디자인 값(design/base.yaml)의 plot · chart · diagram · stroke에서만.
import { hierarchy, treemap, treemapSquarify } from 'd3-hierarchy';
import { sankey as d3Sankey, sankeyJustify } from 'd3-sankey';
import { text } from './common.js';
import { lineWidth } from '../text.js';
import { autoFormat, formatValue, indexOf, niceScale } from '../charts.js';

const r2 = (v) => Math.round(v * 100) / 100;

/** 한 줄 라벨을 세로 가운데 cy에 놓는다 */
function label(ctx, id, role, x, cy, w, str, opts = {}) {
  const el = text(ctx, id, role, { x, y: 0, w }, [str], { maxLines: opts.maxLines ?? 1, align: opts.align, color: opts.color, weight: opts.weight, nowrap: opts.nowrap });
  el.y = cy - el.h / 2;
  return el;
}

/** 여러 단락 라벨(이름 + 값)을 가운데 (cx, cy)에 놓는다 */
function centered(ctx, id, cx, cy, w, paras, opts = {}) {
  const el = text(ctx, id, paras[0].role, { x: cx - w / 2, y: 0, w }, paras, { align: 'center', maxLines: opts.maxLines, nowrap: opts.nowrap });
  el.y = cy - el.h / 2;
  return el;
}

const width = (ctx, role, str, weight) => Math.ceil(lineWidth(ctx.tokens, role, str, weight));

/** 왼쪽 이름 칸 폭(가장 긴 이름 + 간격), 상자 폭의 maxShare까지 */
function nameColumn(ctx, names, hi, maxW) {
  const strong = ctx.tokens.fm.weights.strong;
  const w = Math.max(...names.map((n, i) => width(ctx, 'caption', n, i === hi ? strong : undefined)));
  return Math.min(maxW, w + 16);
}

/** 라벨 세로 겹침 풀기: 원하는 가운데 y를 gap 이상 벌리고 [lo, hi] 안으로 */
function spread(items, gap, lo, hi) {
  const s = items.map((o) => ({ ...o })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < s.length; k++) if (s[k].y - s[k - 1].y < gap) s[k].y = s[k - 1].y + gap;
  const over = s.length ? s[s.length - 1].y - hi : 0;
  if (over > 0) {
    s[s.length - 1].y -= over;
    for (let k = s.length - 2; k >= 0; k--) if (s[k + 1].y - s[k].y < gap) s[k].y = s[k + 1].y - gap;
  }
  if (s.length && s[0].y < lo - 0.5) return null; // 다 들어가지 않음
  return new Map(s.map((o) => [o.i, o.y]));
}

/** 값 묶음 검사: 개수 · 숫자 · 양수 */
function checkValues(ctx, id, vals, n, { positive = false, name = '값' } = {}) {
  if (vals.length !== n) {
    ctx.issue('error', id, `${name} ${vals.length}개 ≠ 항목 ${n}개`, 'DV-14');
    return false;
  }
  if (vals.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
    ctx.issue('error', id, `${name}에 숫자가 아닌 값이 있습니다`, 'DV-14');
    return false;
  }
  if (positive && vals.some((v) => !(v > 0))) {
    ctx.issue('error', id, `${name}은 0보다 커야 합니다`, 'DV-14');
    return false;
  }
  return true;
}

// ── 깔때기: 단계별로 얼마나 남나 ─────────────────────────
function funnel(ctx, s, box, id) {
  const { tokens } = ctx;
  const pt = tokens.plot();
  const ch = s.chart;
  const els = [];
  if ((ch.series || []).length !== 1) {
    ctx.issue('error', id, 'funnel은 계열 하나(단계별 값)를 받습니다', 'DV-14');
    return els;
  }
  const cats = ch.categories.map(String);
  const n = cats.length;
  const vals = ch.series[0].values;
  if (!checkValues(ctx, id, vals, n, { positive: true })) return els;
  const maxN = tokens.fm.diagram['max-nodes'];
  if (n < 2 || n > maxN) ctx.issue('error', id, `깔때기 단계 ${n}개 — 2–${maxN}개(DV-10)`, 'DV-10');
  if (vals.some((v, i) => i > 0 && v > vals[i - 1])) ctx.issue('warn', id, '앞 단계보다 값이 큰 단계가 있습니다 — 깔때기는 줄어드는 단계에 씁니다', 'DV-14');
  const fmt = ch.format || ch.series[0].format || autoFormat([vals]);
  const hi = indexOf(cats, ch.highlight, n - 1); // 기본 강조 = 마지막 단계(결과)
  const cap = tokens.style('caption');
  const strong = tokens.fm.weights.strong;
  const pad = pt.labelPad;
  const nameW = nameColumn(ctx, cats, hi, box.w * 0.28);
  const conv = ch.conversion !== false;
  const rates = vals.map((v, i) => (i === 0 ? '' : `전환 ${formatValue(v / vals[i - 1], '0%')}`));
  const rateW = conv ? Math.max(...rates.map((t) => width(ctx, 'caption', t))) + 2 * pad : 0;
  const x0 = box.x + nameW;
  const W = box.w - nameW - rateW;
  const gapH = conv ? cap.lineSpacing + pad : pad;
  const bandH = Math.min(pt.band * 2, (box.h - gapH * (n - 1)) / n);
  const top = box.y + (box.h - (bandH * n + gapH * (n - 1))) / 2;
  const vmax = Math.max(...vals);
  const bands = vals.map((v, i) => {
    const w = Math.max(tokens.fm.stroke.data, (W * v) / vmax);
    return { v, x: x0 + (W - w) / 2, y: top + i * (bandH + gapH), w };
  });
  bands.forEach((b, i) => {
    const isHi = i === hi;
    const rect = { kind: 'rect', id: `${id}.band${i + 1}`, x: b.x, y: b.y, w: b.w, h: bandH, fill: isHi ? pt.highlight : pt.fill };
    if (i === 0) rect.plot = { of: id, type: 'funnel', values: [bands.map((x) => x.v)] };
    els.push(rect);
    if (i > 0) {
      // 띠 사이 이음 = 줄어든 폭(바탕 면) + 오른쪽 칸에 단계 전환율
      const p = bands[i - 1];
      const bx = Math.min(p.x, b.x);
      const bw = Math.max(p.x + p.w, b.x + b.w) - bx;
      const y = p.y + bandH;
      const d = `M${r2(p.x - bx)} 0L${r2(p.x + p.w - bx)} 0L${r2(b.x + b.w - bx)} ${r2(gapH)}L${r2(b.x - bx)} ${r2(gapH)}Z`;
      els.push({ kind: 'path', id: `${id}.join${i}`, x: bx, y, w: bw, h: gapH, d, fill: pt.track });
      if (conv) els.push(label(ctx, `${id}.rate${i + 1}`, 'caption', box.x + box.w - rateW + pad, y + gapH / 2, rateW - pad, rates[i], { align: 'right', nowrap: true }));
    }
    const cy = b.y + bandH / 2;
    els.push(label(ctx, `${id}.name${i + 1}`, 'caption', box.x, cy, nameW - pad, cats[i], { color: isHi ? 'ink' : undefined, weight: isHi ? strong : undefined }));
    const vt = formatValue(b.v, fmt);
    const vw = width(ctx, 'body', vt, isHi ? strong : undefined) + pad;
    const inside = b.w >= vw + 2 * pad;
    els.push(label(ctx, `${id}.value${i + 1}`, 'body', inside ? b.x + (b.w - vw) / 2 : b.x + b.w + pad / 2, cy, vw, vt, {
      align: inside ? 'center' : 'left', color: inside && isHi ? 'on-accent' : 'ink', weight: isHi ? strong : undefined, nowrap: true,
    }));
  });
  return els;
}

// ── 진척 막대: 목표 대비 어디까지 왔나 ───────────────────
function progress(ctx, s, box, id) {
  const { tokens } = ctx;
  const pt = tokens.plot();
  const ch = s.chart;
  const els = [];
  const series = ch.series || [];
  if (series.length < 1 || series.length > 2) {
    ctx.issue('error', id, 'progress는 계열 1–2개(실적 · 목표)를 받습니다', 'DV-14');
    return els;
  }
  const cats = ch.categories.map(String);
  const n = cats.length;
  const act = series[0].values;
  const tgt = series[1]?.values || null;
  if (!checkValues(ctx, id, act, n, { name: `「${series[0].name}」 값` })) return els;
  if (tgt && !checkValues(ctx, id, tgt, n, { name: `「${series[1].name}」 값` })) return els;
  if ([...act, ...(tgt || [])].some((v) => v < 0)) {
    ctx.issue('error', id, '진척 막대 값은 0 이상이어야 합니다(DV-04)', 'DV-04');
    return els;
  }
  if (n > 6) ctx.issue('warn', id, `진척 막대 ${n}개 > 6 — 묶거나 막대 차트로(DV-06)`, 'DV-06');
  const all = [...act, ...(tgt || [])];
  // 목표가 있으면 막대 끝 = 가장 큰 값(목표 눈금 뒤 빈 바탕이 「끝 = 목표」로 읽히지 않게) · 목표 없으면 둥근 눈금
  const max = ch.max ?? (tgt ? Math.max(...all) : niceScale(all).max);
  if (all.some((v) => v > max)) {
    ctx.issue('error', id, `max ${max}보다 큰 값이 있습니다`, 'DV-14');
    return els;
  }
  const fmt = ch.format || series[0].format || autoFormat([all]);
  const hi = indexOf(cats, ch.highlight, -1);
  const strong = tokens.fm.weights.strong;
  const pad = pt.labelPad;
  const nameW = nameColumn(ctx, cats, hi, box.w * 0.28);
  const tLabels = tgt ? tgt.map((v) => `${series[1].name} ${formatValue(v, fmt)}`) : [];
  const tW = tgt ? Math.max(...tLabels.map((t) => width(ctx, 'caption', t))) + 2 * pad : 0;
  const x0 = box.x + nameW;
  const W = box.w - nameW - tW;
  const trackH = pt.band;
  const gap = Math.min(trackH * 2, Math.max(trackH * 0.75, (box.h - n * trackH) / n));
  const used = n * trackH + (n - 1) * gap;
  const top = box.y + (box.h - used) / 2;
  // 견줄 목표가 없고 항목도 적으면 얇은 막대 한두 줄만 자리에 떠 있다 — 유형 고르기 표대로 막대나 큰 숫자로
  if (!tgt && used < box.h / 2) ctx.issue('warn', id, `목표 계열이 없는 진척 막대 ${n}개 — 얇은 막대만 떠 보입니다. 막대(bar-h)나 큰 숫자 카드(cards)로(DV-15)`, 'DV-15');
  const X = (v) => x0 + (W * v) / max;
  const tickOver = tokens.fm.stroke.data * 2;
  cats.forEach((cat, i) => {
    const isHi = i === hi;
    const y = top + i * (trackH + gap);
    const cy = y + trackH / 2;
    const track = { kind: 'rect', id: `${id}.track${i + 1}`, x: x0, y, w: W, h: trackH, fill: pt.track };
    if (i === 0) track.plot = { of: id, type: 'progress', values: [act, ...(tgt ? [tgt] : [])] };
    els.push(track);
    const bx1 = X(act[i]);
    if (act[i] > 0) els.push({ kind: 'rect', id: `${id}.bar${i + 1}`, x: x0, y, w: Math.max(1, bx1 - x0), h: trackH, fill: isHi ? pt.highlight : pt.fill });
    const tx = tgt ? X(tgt[i]) : null;
    if (tgt) els.push({ kind: 'line', id: `${id}.target${i + 1}`, x1: tx, y1: y - tickOver, x2: tx, y2: y + trackH + tickOver, color: pt.target, width: tokens.fm.stroke.data });
    els.push(label(ctx, `${id}.name${i + 1}`, 'caption', box.x, cy, nameW - pad, cat, { color: isHi ? 'ink' : undefined, weight: isHi ? strong : undefined }));
    // 실적 값: 막대 끝 안쪽(들어가면) → 바깥 → 목표 눈금을 덮으면 눈금 반대쪽
    const vt = formatValue(act[i], fmt);
    const vw = width(ctx, 'body', vt, isHi ? strong : undefined) + pad / 2;
    const insideX = bx1 - pad - vw;
    const outsideX = bx1 + pad;
    const fitsIn = insideX >= x0 + pad / 2;
    const fitsOut = outsideX + vw <= x0 + W;
    // 눈금과 글자 사이 최소 여백 = 라벨 여백 절반 + 눈금 두께(붙어 보이지 않게)
    const clear = pad / 2 + tokens.fm.stroke.data;
    const hits = (lx) => tx != null && tx > lx - clear && tx < lx + vw + clear;
    let lx = fitsIn ? insideX : outsideX;
    let inside = fitsIn;
    if (hits(lx)) {
      if (inside && fitsOut && !hits(outsideX)) [lx, inside] = [outsideX, false];
      else if (!inside && tx + clear + vw <= x0 + W) lx = tx + clear;
      else if (!inside && fitsIn) [lx, inside] = [insideX, true];
      // 막대 안인데 바깥 자리도 없으면(막대가 끝까지) 눈금 왼쪽으로 비킨다
      else if (inside && tx - clear - vw >= x0 + pad / 2) lx = tx - clear - vw;
    }
    if (!fitsIn && !fitsOut) ctx.issue('warn', `${id}.value${i + 1}`, '실적 값 라벨 자리가 좁습니다 — 이름을 줄이거나 max를 키우세요', 'DV-03');
    els.push(label(ctx, `${id}.value${i + 1}`, 'body', lx, cy, vw, vt, { color: inside && isHi ? 'on-accent' : 'ink', weight: isHi ? strong : undefined, nowrap: true }));
    if (tgt) els.push(label(ctx, `${id}.tlabel${i + 1}`, 'caption', x0 + W + pad, cy, tW - pad, tLabels[i], { align: 'right', nowrap: true }));
  });
  return els;
}

// ── 기울기: 두 시점 사이 항목별 변화 ─────────────────────
function slope(ctx, s, box, id) {
  const { tokens } = ctx;
  const pt = tokens.plot();
  const ch = s.chart;
  const els = [];
  const series = ch.series || [];
  if (series.length !== 2) {
    ctx.issue('error', id, 'slope는 계열 둘(앞 시점 · 뒤 시점)을 받습니다 — 범주는 항목', 'DV-14');
    return els;
  }
  const cats = ch.categories.map(String);
  const n = cats.length;
  const [a0, a1] = series.map((x) => x.values);
  if (!checkValues(ctx, id, a0, n, { name: `「${series[0].name}」 값` }) || !checkValues(ctx, id, a1, n, { name: `「${series[1].name}」 값` })) return els;
  const maxN = tokens.fm.diagram['max-nodes'];
  if (n < 2 || n > maxN) ctx.issue('error', id, `기울기 항목 ${n}개 — 2–${maxN}개(DV-10)`, 'DV-10');
  const fmt = ch.format || autoFormat([a0, a1]);
  const hi = indexOf(cats, ch.highlight, -1);
  const cap = tokens.style('caption');
  const body = tokens.style('body');
  const strong = tokens.fm.weights.strong;
  const pad = pt.labelPad;
  const dot = tokens.fm.diagram.dot;
  const roleOf = (i) => (i === hi ? 'body' : 'caption');
  const weightOf = (i) => (i === hi ? strong : undefined);
  const leftT = cats.map((c, i) => `${c} ${formatValue(a0[i], fmt)}`);
  const rightT = a1.map((v) => formatValue(v, fmt));
  const leftW = Math.max(...leftT.map((t, i) => width(ctx, roleOf(i), t, weightOf(i)))) + 2 * pad;
  const rightW = Math.max(...rightT.map((t, i) => width(ctx, roleOf(i), t, weightOf(i)))) + 2 * pad;
  const span = Math.min(box.w - leftW - rightW, box.w * 0.5);
  const X0 = box.x + (box.w - (leftW + span + rightW)) / 2 + leftW;
  const X1 = X0 + span;
  const headH = cap.lineSpacing + pad;
  const lh = body.lineSpacing;
  const top = box.y + headH + lh / 2;
  const bottom = box.y + box.h - lh / 2;
  let lo = Math.min(...a0, ...a1);
  let hiV = Math.max(...a0, ...a1);
  if (lo === hiV) [lo, hiV] = [lo - 1, hiV + 1];
  const Y = (v) => top + ((hiV - v) / (hiV - lo)) * (bottom - top);
  // 머리: 두 시점 이름 · 세로 기준선 둘
  const hw = Math.max(width(ctx, 'caption', series[0].name), width(ctx, 'caption', series[1].name)) + pad;
  els.push(label(ctx, `${id}.from`, 'caption', X0 - hw / 2, box.y + cap.lineSpacing / 2, hw, series[0].name, { align: 'center' }));
  els.push(label(ctx, `${id}.to`, 'caption', X1 - hw / 2, box.y + cap.lineSpacing / 2, hw, series[1].name, { align: 'center' }));
  const axis = { color: tokens.fm.diagram.axis, width: tokens.fm.stroke.rule };
  els.push({ kind: 'line', id: `${id}.axis1`, x1: X0, y1: top - lh / 2, x2: X0, y2: bottom + lh / 2, ...axis });
  els.push({ kind: 'line', id: `${id}.axis2`, x1: X1, y1: top - lh / 2, x2: X1, y2: bottom + lh / 2, ...axis });
  // 선 · 점(강조는 맨 위에)
  const order = cats.map((_, i) => i).sort((i, j) => Number(i === hi) - Number(j === hi));
  order.forEach((i, k) => {
    const isHi = i === hi;
    const color = isHi ? pt.highlight : pt.fill;
    const line = { kind: 'line', id: `${id}.line${i + 1}`, x1: X0, y1: Y(a0[i]), x2: X1, y2: Y(a1[i]), color, width: tokens.fm.stroke.data };
    if (k === 0) line.plot = { of: id, type: 'slope', values: [a0, a1] };
    els.push(line);
    const d = isHi ? dot.highlight : dot.base;
    els.push({ kind: 'ellipse', id: `${id}.dot${i + 1}a`, x: X0 - d / 2, y: Y(a0[i]) - d / 2, w: d, h: d, fill: color });
    els.push({ kind: 'ellipse', id: `${id}.dot${i + 1}b`, x: X1 - d / 2, y: Y(a1[i]) - d / 2, w: d, h: d, fill: color });
  });
  // 라벨: 왼쪽 「이름 값」, 오른쪽 「값」 — 가까운 값은 세로로 벌린다
  const sides = [
    { key: 'l', texts: leftT, ys: a0.map(Y), x: X0 - leftW, w: leftW - pad - dot.highlight / 2, align: 'right' },
    { key: 'r', texts: rightT, ys: a1.map(Y), x: X1 + pad + dot.highlight / 2, w: rightW - pad - dot.highlight / 2, align: 'left' },
  ];
  for (const sd of sides) {
    const pos = spread(sd.ys.map((y, i) => ({ i, y })), lh, top, bottom);
    if (!pos) ctx.issue('error', id, `기울기 라벨이 세로로 다 들어가지 않습니다 — 항목을 줄이세요(DS-12)`, 'DS-12');
    sd.texts.forEach((t, i) => {
      const isHi = i === hi;
      els.push(label(ctx, `${id}.${sd.key}${i + 1}`, roleOf(i), sd.x, pos ? pos.get(i) : sd.ys[i], sd.w, t, { align: sd.align, color: isHi ? 'ink' : undefined, weight: weightOf(i), nowrap: true }));
    });
  }
  return els;
}

// ── 트리맵: 항목이 많은 구성 ─────────────────────────────
function treemapChart(ctx, s, box, id) {
  const { tokens } = ctx;
  const pt = tokens.plot();
  const ch = s.chart;
  const els = [];
  if ((ch.series || []).length !== 1) {
    ctx.issue('error', id, 'treemap은 계열 하나(항목별 값)를 받습니다', 'DV-14');
    return els;
  }
  const cats = ch.categories.map(String);
  const n = cats.length;
  const vals = ch.series[0].values;
  if (!checkValues(ctx, id, vals, n, { positive: true })) return els;
  const maxC = tokens.fm.chart['max-categories'];
  if (n < 2 || n > maxC) ctx.issue('warn', id, `트리맵 항목 ${n}개 — 2–${maxC}개(DV-06)`, 'DV-06');
  const fmt = ch.format || ch.series[0].format || autoFormat([vals]);
  const hi = indexOf(cats, ch.highlight, -1);
  const cap = tokens.style('caption');
  const body = tokens.style('body');
  const strong = tokens.fm.weights.strong;
  const pad = pt.labelPad;
  const root = hierarchy({ children: cats.map((name, i) => ({ name, i, value: vals[i] })) })
    .sum((d) => d.value ?? 0)
    .sort((a, b) => b.value - a.value);
  treemap().tile(treemapSquarify).size([box.w, box.h]).paddingInner(pt.gap).round(false)(root);
  const drawn = new Array(n);
  const dropped = [];
  root.leaves().forEach((leaf, k) => {
    const { name, i, value } = leaf.data;
    drawn[i] = value;
    const isHi = i === hi;
    const x = box.x + leaf.x0;
    const y = box.y + leaf.y0;
    const w = leaf.x1 - leaf.x0;
    const h = leaf.y1 - leaf.y0;
    const rect = { kind: 'rect', id: `${id}.tile${i + 1}`, x, y, w, h, fill: isHi ? pt.highlight : pt.fill };
    if (k === 0) rect.plot = { of: id, type: 'treemap', values: null }; // 값은 다 그린 뒤 채운다(스펙 순서)
    els.push(rect);
    const color = isHi ? 'on-accent' : 'ink';
    const vt = formatValue(value, fmt);
    const iw = w - 2 * pad - 4;
    const ih = h - 2 * pad;
    const nw = width(ctx, 'caption', name);
    const vw = width(ctx, 'body', vt, strong);
    const one = `${name} ${vt}`;
    let paras = null;
    if (Math.max(nw, vw) <= iw && cap.lineSpacing + body.lineSpacing <= ih) {
      paras = [{ text: name, role: 'caption', color }, { text: vt, role: 'body', weight: strong, color }];
    } else if (width(ctx, 'caption', one) <= iw && cap.lineSpacing <= ih) {
      paras = [{ text: one, role: 'caption', color }];
    } else if (vw <= iw && body.lineSpacing <= ih) {
      paras = [{ text: vt, role: 'body', weight: strong, color }];
      dropped.push(name);
    } else dropped.push(name);
    if (paras) els.push(text(ctx, `${id}.label${i + 1}`, paras[0].role, { x: x + pad, y: y + pad, w: w - 2 * pad }, paras, { nowrap: true }));
  });
  els.find((e) => e.plot).plot.values = [drawn];
  if (dropped.length) ctx.issue('warn', id, `작은 칸이라 이름을 못 쓴 항목: ${dropped.join(', ')} — 작은 항목은 「기타」로 묶으세요(DV-06)`, 'DV-06');
  return els;
}

// ── 생키: 양이 어디서 어디로 흐르나 ─────────────────────
function sankeyChart(ctx, s, box, id) {
  const { tokens } = ctx;
  const pt = tokens.plot();
  const ch = s.chart;
  const els = [];
  const links = ch.links || [];
  if (links.some((l) => !(l.value > 0))) {
    ctx.issue('error', id, '생키 흐름 값은 0보다 커야 합니다', 'DV-14');
    return els;
  }
  if (links.some((l) => l.from === l.to)) {
    ctx.issue('error', id, '출발과 도착이 같은 흐름이 있습니다', 'DV-14');
    return els;
  }
  const names = [...new Set(links.flatMap((l) => [String(l.from), String(l.to)]))];
  const maxN = tokens.fm.diagram['max-nodes'];
  if (names.length > maxN) ctx.issue('error', id, `생키 노드 ${names.length}개 > ${maxN}개 — 묶으세요(DV-10)`, 'DV-10');
  const fmt = ch.format || autoFormat([links.map((l) => l.value)]);
  const hiName = ch.highlight != null ? String(ch.highlight) : null;
  if (hiName && !names.includes(hiName)) ctx.issue('warn', id, `highlight 「${hiName}」가 노드 이름에 없습니다`, 'DV-02');
  const cap = tokens.style('caption');
  const strong = tokens.fm.weights.strong;
  const pad = pt.labelPad;
  const run = (x0, y0, x1, y1, padding) => d3Sankey()
    .nodeId((d) => d.name)
    .nodeAlign(sankeyJustify)
    .nodeWidth(pt.node)
    .nodePadding(padding)
    .nodeSort(null)
    .linkSort(null)
    .extent([[x0, y0], [x1, y1]])({
      nodes: names.map((name) => ({ name })),
      links: links.map((l) => ({ source: String(l.from), target: String(l.to), value: l.value })),
    });
  let g;
  try {
    g = run(0, 0, box.w, box.h, 2 * pad);
  } catch (e) {
    ctx.issue('error', id, `생키 흐름을 배치하지 못했습니다(${e.message}) — 되돌아가는 흐름이 있는지 확인하세요`, 'DV-14');
    return els;
  }
  const last = Math.max(...g.nodes.map((nd) => nd.layer));
  const isHi = (nd) => nd.name === hiName;
  const labelOf = (nd) => `${nd.name} ${formatValue(nd.value, fmt)}`;
  const wOf = (nd) => width(ctx, 'caption', labelOf(nd), isHi(nd) ? strong : undefined);
  const leftW = Math.max(0, ...g.nodes.filter((nd) => nd.layer === 0).map(wOf)) + pad;
  const rightW = Math.max(0, ...g.nodes.filter((nd) => nd.layer === last).map(wOf)) + pad;
  const mids = g.nodes.some((nd) => nd.layer > 0 && nd.layer < last);
  const topPad = mids ? cap.lineSpacing + pad / 2 : 0;
  g = run(box.x + leftW, box.y + topPad, box.x + box.w - rightW, box.y + box.h, mids ? cap.lineSpacing + pad : 2 * pad);
  // 흐름 띠(뒤) — 출발 노드 오른쪽 끝 → 도착 노드 왼쪽 끝, 띠 두께 = 값
  g.links.forEach((l, k) => {
    const x0 = l.source.x1;
    const x1 = l.target.x0;
    const hw = l.width / 2;
    const t0 = l.y0 - hw;
    const b0 = l.y0 + hw;
    const t1 = l.y1 - hw;
    const b1 = l.y1 + hw;
    const Y = Math.min(t0, t1);
    const H = Math.max(b0, b1) - Y;
    const W = x1 - x0;
    const m = W / 2;
    const d = `M0 ${r2(t0 - Y)}C${r2(m)} ${r2(t0 - Y)} ${r2(m)} ${r2(t1 - Y)} ${r2(W)} ${r2(t1 - Y)}L${r2(W)} ${r2(b1 - Y)}C${r2(m)} ${r2(b1 - Y)} ${r2(m)} ${r2(b0 - Y)} 0 ${r2(b0 - Y)}Z`;
    const path = { kind: 'path', id: `${id}.link${k + 1}`, x: x0, y: Y, w: W, h: H, d, fill: isHi(l.source) || isHi(l.target) ? pt.linkHighlight : pt.link };
    if (k === 0) path.plot = { of: id, type: 'sankey', values: g.links.map((x) => [x.value]) };
    els.push(path);
  });
  // 노드(앞) · 라벨: 첫 층은 왼쪽, 마지막 층은 오른쪽, 가운데 층은 노드 위
  g.nodes.forEach((nd, k) => {
    els.push({ kind: 'rect', id: `${id}.node${k + 1}`, x: nd.x0, y: nd.y0, w: nd.x1 - nd.x0, h: Math.max(1, nd.y1 - nd.y0), fill: isHi(nd) ? pt.highlight : pt.fill });
    const t = labelOf(nd);
    const w = wOf(nd) + pad / 2;
    const opts = { color: isHi(nd) ? 'ink' : undefined, weight: isHi(nd) ? strong : undefined, nowrap: true };
    const cy = (nd.y0 + nd.y1) / 2;
    if (nd.layer === 0) els.push(label(ctx, `${id}.label${k + 1}`, 'caption', nd.x0 - pad / 2 - w, cy, w, t, { ...opts, align: 'right' }));
    else if (nd.layer === last) els.push(label(ctx, `${id}.label${k + 1}`, 'caption', nd.x1 + pad / 2, cy, w, t, { ...opts, align: 'left' }));
    else els.push(label(ctx, `${id}.label${k + 1}`, 'caption', (nd.x0 + nd.x1) / 2 - w / 2, nd.y0 - pad / 2 - cap.lineSpacing / 2, w, t, { ...opts, align: 'center' }));
  });
  return els;
}

// ── 벤: 2–3 집합이 겹치는 곳 ────────────────────────────
// 원 크기는 값에 비례하지 않는다(겹친 넓이 비례는 읽기 어렵다) — 값은 라벨로. 겹침(모두의 교집합)이 강조
function venn(ctx, s, box, id) {
  const { tokens } = ctx;
  const pt = tokens.plot();
  const ch = s.chart;
  const els = [];
  const sets = ch.sets || [];
  const n = sets.length;
  if (n < 2 || n > 3) {
    ctx.issue('error', id, 'venn은 집합 2–3개를 받습니다', 'DV-14');
    return els;
  }
  const o = ch.overlap;
  const nums = [...sets.map((x) => x.value), o?.value].filter((v) => v != null);
  const fmt = ch.format || autoFormat([nums]);
  const strong = tokens.fm.weights.strong;
  const line = { color: tokens.fm.diagram.line, width: tokens.fm.stroke.rule };
  const cx = box.x + box.w / 2;
  let r;
  let centers;
  let dir; // 집합 라벨 방향(중심에서 바깥으로)
  if (n === 2) {
    r = Math.min(box.h / 2 - pt.labelPad, (box.w * 0.9) / 3.1);
    const d = 1.1 * r;
    const cy = box.y + box.h / 2;
    centers = [[cx - d / 2, cy], [cx + d / 2, cy]];
    dir = [[-1, 0], [1, 0]];
  } else {
    r = Math.min(box.h / (2 + Math.sqrt(3) / 2), (box.w * 0.9) / 3);
    const d = r; // 세 원의 공통 부분 꼭짓점 = 세 중심(뢸로 삼각형)
    const cy0 = box.y + (box.h - (2 + Math.sqrt(3) / 2) * r) / 2 + r;
    centers = [[cx - d / 2, cy0], [cx + d / 2, cy0], [cx, cy0 + (d * Math.sqrt(3)) / 2]];
    const g = [cx, cy0 + (d * Math.sqrt(3)) / 6];
    dir = centers.map(([x, y]) => {
      const len = Math.hypot(x - g[0], y - g[1]);
      return [(x - g[0]) / len, (y - g[1]) / len];
    });
  }
  // 원 면 → 원 테두리(모든 테두리가 면 위에 보이게) → 겹침 → 라벨
  centers.forEach(([x, y], i) => {
    const e = { kind: 'ellipse', id: `${id}.set${i + 1}`, x: x - r, y: y - r, w: 2 * r, h: 2 * r, fill: pt.track };
    if (i === 0) {
      const values = sets.filter((x2) => x2.value != null || x2.fact).map((x2) => (x2.value != null ? [x2.value] : []));
      if (o && (o.value != null || o.fact)) values.push(o.value != null ? [o.value] : []);
      e.plot = { of: id, type: 'venn', values };
    }
    els.push(e);
  });
  centers.forEach(([x, y], i) => els.push({ kind: 'ellipse', id: `${id}.ring${i + 1}`, x: x - r, y: y - r, w: 2 * r, h: 2 * r, line }));
  let oc = null; // 겹침 가운데
  let ow = 0; // 겹침 라벨 폭
  if (o) {
    let d;
    let bx;
    let by;
    let bw;
    let bh;
    if (n === 2) {
      const half = Math.sqrt(r * r - ((centers[1][0] - centers[0][0]) / 2) ** 2);
      const lens = 2 * r - (centers[1][0] - centers[0][0]);
      bx = cx - lens / 2;
      by = centers[0][1] - half;
      bw = lens;
      bh = 2 * half;
      d = `M${r2(lens / 2)} 0A${r2(r)} ${r2(r)} 0 0 1 ${r2(lens / 2)} ${r2(bh)}A${r2(r)} ${r2(r)} 0 0 1 ${r2(lens / 2)} 0Z`;
      oc = [cx, centers[0][1]];
      ow = lens * 0.8;
    } else {
      // 꼭짓점 = 세 중심, 변 = 맞은편 중심을 원점으로 한 호(시계 방향, 60°)
      const [p1, p2, p3] = centers;
      const ys = [p1[1] - (r - (r * Math.sqrt(3)) / 2), p3[1]];
      bx = p1[0];
      by = ys[0];
      bw = p2[0] - p1[0];
      bh = ys[1] - ys[0];
      const P = ([x, y]) => `${r2(x - bx)} ${r2(y - by)}`;
      // 왼쪽 위 → 오른쪽 위(아래 중심 원의 호, 위로 볼록) → 아래(왼쪽 위 중심 원의 호) → 왼쪽 위(오른쪽 위 중심 원의 호)
      d = `M${P(p1)}A${r2(r)} ${r2(r)} 0 0 1 ${P(p2)}A${r2(r)} ${r2(r)} 0 0 1 ${P(p3)}A${r2(r)} ${r2(r)} 0 0 1 ${P(p1)}Z`;
      oc = [cx, (p1[1] + p2[1] + p3[1]) / 3];
      ow = bw * 0.7;
    }
    els.push({ kind: 'path', id: `${id}.overlap`, x: bx, y: by, w: bw, h: bh, d, fill: pt.highlight });
  }
  // 집합 라벨: 원에서 겹치지 않는 쪽 가운데
  const off = n === 2 ? 0.45 : 0.5;
  const lw = (n === 2 ? 0.8 : 0.9) * r;
  sets.forEach((st, i) => {
    const [x, y] = centers[i];
    const [ux, uy] = dir[i];
    const paras = [{ text: st.name, role: 'body', weight: strong, color: 'ink' }];
    if (st.value != null) paras.push({ text: formatValue(st.value, fmt), role: 'caption', color: 'ink-2', gapBefore: 2 });
    if (st.desc) paras.push({ text: st.desc, role: 'caption', color: 'ink-2', gapBefore: 2 });
    els.push(centered(ctx, `${id}.name${i + 1}`, x + ux * off * r, y + uy * off * r, lw, paras, { maxLines: 4 }));
  });
  if (o) {
    const paras = [{ text: o.label, role: 'body', weight: strong, color: 'on-accent' }];
    if (o.value != null) paras.push({ text: formatValue(o.value, fmt), role: 'caption', color: 'on-accent', gapBefore: 2 });
    els.push(centered(ctx, `${id}.overlap-label`, oc[0], oc[1], ow, paras, { maxLines: 3 }));
  }
  return els;
}

const DRAW = { funnel, progress, slope, treemap: treemapChart, sankey: sankeyChart, venn };

/** 도형 차트 그리기: box = 머리 줄 아래 차트 영역 { x, y, w, h }. 반환 요소 배열(첫 도형에 plot 기록) */
export function drawPlot(ctx, s, box) {
  const id = `${s.id}.chart`;
  const fn = DRAW[s.chart.type];
  if (!fn) throw new Error(`도형 차트가 아닙니다: ${s.chart.type}`);
  // dv: 데이터 표시 — 강조는 요소가 아니라 차트 단위로 센다(build.js emphasisBudget · charts.js chartAccent, DS-01)
  return fn(ctx, s, box, id).map((e) => ({ ...e, dv: true }));
}

/** 도형 차트가 쓰는 이름(글리프 검사용) */
export function plotNames(chart) {
  if (chart.type === 'sankey') return (chart.links || []).flatMap((l) => [l.from, l.to]).map(String);
  if (chart.type === 'venn') return [...(chart.sets || []).flatMap((x) => [x.name, x.desc || '']), chart.overlap?.label || ''];
  return [...(chart.categories || []).map(String), ...(chart.series || []).map((x) => x.name), '전환%'];
}
