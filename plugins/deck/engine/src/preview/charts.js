// 미리보기의 차트 — chartArgs()가 만든 인자(계열 · 색 · 라벨 계획)를 단순한 도형으로 그린다.
// 축 범위 · 플롯 여백을 정해 둔 유형(폭포 · 면적 · 산점 · 버블)은 실제와 같은 자리, 나머지는 PowerPoint 자동 배치를 어림한다.
import { formatValue, niceScale } from '../charts.js';
import { layoutText } from '../text.js';

const n2 = (v) => String(Math.round(v * 100) / 100);
const sum = (a) => a.reduce((x, y) => x + y, 0);
const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : 0);

/** PowerPoint 자동 축: 값이 모두 양수이고 가장 작은 값이 가장 큰 값의 5/6보다 작으면 0부터 */
function autoScale(values) {
  const v = values.filter((x) => Number.isFinite(x));
  if (!v.length) return { min: 0, max: 1 };
  const [lo, hi] = [Math.min(...v), Math.max(...v)];
  const s = niceScale(v, { zero: lo >= 0 && (hi === 0 || lo / hi < 5 / 6), pad: 0.05 });
  return { min: s.min, max: s.max };
}

export function drawChart(cv, el) {
  const { tokens } = cv;
  const a = el.args;
  const o = a.options || {};
  const cap = tokens.style('caption');
  const body = tokens.style('body');
  const ctx = { cv, tokens, el, a, o, cap, body, plan: a.labelPlan || [] };
  if (Array.isArray(a.type)) return combo(ctx);
  if (a.type === 'bar') return bars(ctx);
  if (a.type === 'line') return lines(ctx);
  if (a.type === 'area') return areas(ctx);
  if (a.type === 'scatter' || a.type === 'bubble') return dots(ctx);
  if (a.type === 'doughnut') return ring(ctx);
  throw new Error(`미리보기가 그리지 못하는 차트: ${a.type}`);
}

// ── 공통 ──────────────────────────────────────────────
const box = (cv, x, y, w, h, fill) => w > 0 && h > 0 && cv.push(`<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" fill="#${fill}"/>`);
const stroke = (cv, d, color, width) => cv.push(`<path d="${d}" fill="none" stroke="#${color}" stroke-width="${n2(width)}" stroke-linejoin="round" stroke-linecap="round"/>`);
const rule = (cv, x1, y1, x2, y2, color, width) => cv.push(`<line x1="${n2(x1)}" y1="${n2(y1)}" x2="${n2(x2)}" y2="${n2(y2)}" stroke="#${color}" stroke-width="${n2(width)}"/>`);
const dot = (cv, x, y, r, fill, line) => cv.push(`<circle cx="${n2(x)}" cy="${n2(y)}" r="${n2(r)}" fill="#${fill}"${line ? ` stroke="#${line.color}" stroke-width="${n2(line.pt)}"` : ''}/>`);

/** 플롯 영역(pt) — 정해 둔 것(layout)이 있으면 그것, 없으면 범주 이름 자리만 뺀다 */
function plotArea({ el, o, cap, cv }, cats, horizontal) {
  if (o.layout) return { x: el.x + o.layout.x * el.w, y: el.y + o.layout.y * el.h, w: o.layout.w * el.w, h: o.layout.h * el.h };
  if (horizontal) {
    const left = Math.min(el.w * 0.4, Math.max(0, ...cats.map((c) => cv.width(c, cap))) + cap.size * 1.3);
    return { x: el.x + left, y: el.y + el.h * 0.035, w: el.w - left - el.w * 0.035, h: el.h * 0.93 };
  }
  return { x: el.x + el.w * 0.02, y: el.y + el.h * 0.035, w: el.w * 0.96, h: el.h * 0.95 - cap.lineSpacing * 1.6 };
}

/** 가로축 아래 범주 이름 — 칸 폭에 맞춰 줄을 나눈다 */
function catLabels({ cv, tokens, cap }, cats, P, slot, at) {
  cats.forEach((c, i) => {
    layoutText(tokens, { role: 'caption', paras: [c], w: Math.max(20, slot - 4) }).paras[0].lines.forEach((l, k) => cv.label(l, at(i), P.y + P.h + cap.lineSpacing * (k + 0.85), cap, 'center'));
  });
}

const shown = (p, j) => p?.show && !(p.hide || []).includes(j);
const labelStyle = (body, p) => ({ ...body, color: p.color || body.color });

/** 세로 · 가로 · 묶음 · 누적 막대(폭포 포함) 한 벌을 P 안에 그린다 */
function barSet(ctx, { data, o, plan, P, max, horizontal, colors }) {
  const { cv, body, el } = ctx;
  const cats = data[0].labels;
  const stacked = /tacked/.test(o.barGrouping || '');
  const percent = o.barGrouping === 'percentStacked';
  const S = stacked ? 1 : data.length;
  const gap = (o.barGapWidthPct ?? 150) / 100;
  const apart = stacked ? 0 : -(o.barOverlapPct || 0) / 100;
  const slot = (horizontal ? P.h : P.w) / cats.length;
  const thick = slot / (S + (S - 1) * apart + gap);
  const byPoint = !stacked && data.length === 1 && colors.length > 1; // 계열 하나면 색이 범주마다
  cats.forEach((_, j) => {
    const whole = percent ? sum(data.map((d) => num(d.values[j]))) || 1 : max;
    let base = 0;
    data.forEach((d, i) => {
      const v = num(d.values[j]);
      const p = plan[i] || {};
      const len = (Math.abs(v) / whole) * (horizontal ? P.w : P.h);
      const from = stacked ? base : 0;
      const side = slot * j + (slot - thick * (S + (S - 1) * apart)) / 2 + (stacked ? 0 : i * thick * (1 + apart));
      const r = horizontal ? { x: P.x + from, y: P.y + side, w: len, h: thick } : { x: P.x + side, y: P.y + P.h - from - len, w: thick, h: len };
      if (stacked) base += len;
      if (!p.noFill) box(cv, r.x, r.y, r.w, r.h, p.pointFills?.[j] || (byPoint ? colors[j] : colors[i % colors.length]));
      if (!shown(p, j) || d.values[j] == null) return;
      const str = formatValue(v, p.format || o.dataLabelFormatCode);
      const st = labelStyle(body, p);
      if (p.offsets?.[j] != null) cv.label(str, r.x + r.w / 2 + num(p.offsets[j].dx ?? 0) * el.w, r.y + r.h / 2 + num(p.offsets[j].dy ?? p.offsets[j]) * el.h, st);
      else if (o.dataLabelPosition === 'ctr') cv.label(str, r.x + r.w / 2, r.y + r.h / 2, st);
      else if (horizontal) cv.label(str, r.x + r.w + 6, r.y + r.h / 2, st, 'left');
      else cv.label(str, r.x + r.w / 2, r.y - body.lineSpacing / 2, st);
    });
  });
  return slot;
}

function bars(ctx) {
  const { cv, cap, a, o, plan } = ctx;
  const cats = a.data[0].labels;
  const horizontal = o.barDir === 'bar';
  const P = plotArea(ctx, cats, horizontal);
  const stacked = /tacked/.test(o.barGrouping || '');
  const tops = stacked ? cats.map((_, j) => sum(a.data.map((d) => num(d.values[j])))) : a.data.flatMap((d) => d.values.map(num));
  const max = o.valAxisMaxVal ?? autoScale([0, ...tops]).max;
  const slot = barSet(ctx, { data: a.data, o, plan, P, max, horizontal, colors: o.chartColors });
  if (horizontal) {
    rule(cv, P.x, P.y, P.x, P.y + P.h, o.catAxisLineColor, o.catAxisLineSize);
    cats.forEach((c, j) => cv.label(c, P.x - cap.size * 0.9, P.y + slot * (j + 0.5), cap, 'right'));
  } else {
    rule(cv, P.x, P.y + P.h, P.x + P.w, P.y + P.h, o.catAxisLineColor, o.catAxisLineSize);
    catLabels(ctx, cats, P, slot, (j) => P.x + slot * (j + 0.5));
  }
}

/** 선 하나: 점 + 선 + (보일 때) 값 */
function series(ctx, d, { P, min, max, color, size, width, plan, format }) {
  const { cv, body } = ctx;
  const slot = P.w / d.values.length;
  const pts = d.values.map((v, j) => (v == null ? null : [P.x + slot * (j + 0.5), P.y + P.h * (1 - (num(v) - min) / (max - min || 1))]));
  stroke(cv, pts.map((p, j) => (p ? `${pts[j - 1] ? 'L' : 'M'}${n2(p[0])} ${n2(p[1])}` : '')).join(''), color, width);
  pts.forEach((p, j) => {
    if (!p) return;
    dot(cv, p[0], p[1], size / 2, color);
    if (!shown(plan, j)) return;
    // 점별 설정(post/charts.js pointLabels와 같은 칸): 자리 t · b · l · r, 계열 이름 앞에, 값 뺌, 세로 옮김
    const pt = plan.points?.[j] || {};
    const val = pt.val === false ? '' : formatValue(num(d.values[j]), plan.format || format);
    const str = [pt.serName ? d.name : '', val].filter(Boolean).join(' ');
    const dy = num(plan.offsets?.[j]?.dy ?? 0) * ctx.el.h;
    const r = size / 2 + 4;
    const at = { t: [p[0], p[1] - r - body.lineSpacing / 2, 'center'], b: [p[0], p[1] + r + body.lineSpacing / 2, 'center'], l: [p[0] - r, p[1], 'right'], r: [p[0] + r, p[1], 'left'] }[pt.pos || 't'];
    cv.label(str, at[0], at[1] + dy, labelStyle(body, plan), at[2]);
  });
}

function lines(ctx) {
  const { cv, a, o, plan } = ctx;
  const cats = a.data[0].labels;
  const P = plotArea(ctx, cats, false);
  const s = autoScale(a.data.flatMap((d) => d.values.filter((v) => v != null).map(num)));
  const slot = P.w / cats.length;
  rule(cv, P.x, P.y + P.h, P.x + P.w, P.y + P.h, o.catAxisLineColor, o.catAxisLineSize);
  a.data.forEach((d, i) => series(ctx, d, { P, min: o.valAxisMinVal ?? s.min, max: o.valAxisMaxVal ?? s.max, color: o.chartColors[i % o.chartColors.length], size: o.lineDataSymbolSize, width: o.lineSize, plan: plan[i], format: o.dataLabelFormatCode }));
  catLabels(ctx, cats, P, slot, (j) => P.x + slot * (j + 0.5));
}

function combo(ctx) {
  const { cv, a, o, plan } = ctx;
  const [b, l] = a.type;
  const cats = b.data[0].labels;
  const P = plotArea(ctx, cats, false);
  const max = o.valAxes[0].valAxisMaxVal ?? autoScale([0, ...b.data.flatMap((d) => d.values.map(num))]).max;
  const slot = barSet(ctx, { data: b.data, o: { ...b.options, barOverlapPct: 0 }, plan, P, max, horizontal: false, colors: b.options.chartColors });
  rule(cv, P.x, P.y + P.h, P.x + P.w, P.y + P.h, o.catAxisLineColor, o.catAxisLineSize);
  const s = autoScale(l.data[0].values.map(num));
  series(ctx, l.data[0], { P, min: o.valAxes[1].valAxisMinVal ?? s.min, max: o.valAxes[1].valAxisMaxVal ?? s.max, color: l.options.chartColors[0], size: l.options.lineDataSymbolSize, width: l.options.lineSize, plan: plan[b.data.length], format: l.options.dataLabelFormatCode });
  catLabels(ctx, cats, P, slot, (j) => P.x + slot * (j + 0.5));
}

function areas(ctx) {
  const { cv, el, a, o, plan, body } = ctx;
  const cats = a.data[0].labels;
  const P = plotArea(ctx, cats, false);
  const slot = P.w / cats.length;
  const X = (j) => P.x + slot * (j + 0.5);
  const Y = (v) => P.y + P.h * (1 - v / o.valAxisMaxVal);
  const base = cats.map(() => 0);
  a.data.forEach((d, i) => {
    const low = [...base];
    d.values.forEach((v, j) => (base[j] += num(v)));
    const up = base.map((v, j) => `${n2(X(j))} ${n2(Y(v))}`);
    const down = low.map((v, j) => `${n2(X(j))} ${n2(Y(v))}`).reverse();
    cv.push(`<path d="M${[...up, ...down].join('L')}Z" fill="#${o.chartColors[i]}" stroke="#${o.dataBorder.color}" stroke-width="${n2(o.dataBorder.pt)}"/>`);
    const last = cats.length - 1;
    if (shown(plan[i], last)) cv.label(formatValue(num(d.values[last]), plan[i].format || o.dataLabelFormatCode), X(last) + plan[i].offsets[last].dx * el.w, Y((low[last] + base[last]) / 2), labelStyle(body, plan[i]));
  });
  rule(cv, P.x, P.y + P.h, P.x + P.w, P.y + P.h, o.catAxisLineColor, o.catAxisLineSize);
  catLabels(ctx, cats, P, slot, X);
}

function dots(ctx) {
  const { cv, el, a, o, cap } = ctx;
  const P = plotArea(ctx, [], false);
  const { x: sx, y: sy } = a.scales;
  const [plan] = ctx.plan;
  for (let v = sx.min; v <= sx.max + sx.step / 1e3; v += sx.step) cv.label(formatValue(v, a.chartPlan.xFormat), P.x + (P.w * (v - sx.min)) / (sx.max - sx.min), P.y + P.h + cap.lineSpacing * 0.75, cap);
  for (let v = sy.min; v <= sy.max + sy.step / 1e3; v += sy.step) cv.label(formatValue(v, o.valAxisLabelFormatCode), P.x - 6, P.y + P.h * (1 - (v - sy.min) / (sy.max - sy.min)), cap, 'right');
  rule(cv, P.x, P.y + P.h, P.x + P.w, P.y + P.h, o.catAxisLineColor, o.catAxisLineSize);
  rule(cv, P.x, P.y, P.x, P.y + P.h, o.valAxisLineColor, o.valAxisLineSize);
  const t = plan.pointTexts;
  a.points.forEach((p, i) => {
    dot(cv, el.x + p.x, el.y + p.y, p.r, plan.markerFills?.[i]?.color || plan.pointFills?.[i] || o.chartColors[0], o.dataBorder);
  });
  a.points.forEach((p, i) => {
    const strong = t.strong?.idx === i;
    const st = strong ? { ...tokens600(cv), color: t.strong.color } : cap;
    const gap = o.dataBorder ? 9 : 6;
    const at = { r: [p.x + p.r + gap, p.y, 'left'], l: [p.x - p.r - gap, p.y, 'right'], t: [p.x, p.y - p.r - gap - cap.lineSpacing / 2, 'center'], b: [p.x, p.y + p.r + gap + cap.lineSpacing / 2, 'center'] }[a.positions[i]];
    cv.label(t.texts[i], el.x + at[0], el.y + at[1], st, at[2]);
  });
}
const tokens600 = (cv) => cv.tokens.style('caption', { weight: cv.tokens.fm.weights.strong });

function ring(ctx) {
  const { cv, el, a, o, body } = ctx;
  const { labels, values } = a.data[0];
  const rowH = body.lineSpacing * 1.15;
  const legendW = Math.max(...labels.map((l) => cv.width(l.trim(), body))) + 22;
  const R = Math.min((el.w - legendW) * 0.45, el.h * 0.47);
  const r = (R * o.holeSize) / 100;
  const [cx, cy] = [el.x + (el.w - legendW) / 2, el.y + el.h / 2];
  const total = sum(values.map(num)) || 1;
  let at = -Math.PI / 2;
  values.forEach((v, i) => {
    const turn = (num(v) / total) * 2 * Math.PI;
    const to = at + Math.min(turn, 2 * Math.PI - 1e-4);
    const p = (rad, ang) => `${n2(cx + rad * Math.cos(ang))} ${n2(cy + rad * Math.sin(ang))}`;
    const big = turn > Math.PI ? 1 : 0;
    cv.push(`<path d="M${p(R, at)}A${n2(R)} ${n2(R)} 0 ${big} 1 ${p(R, to)}L${p(r, to)}A${n2(r)} ${n2(r)} 0 ${big} 0 ${p(r, at)}Z" fill="#${o.chartColors[i]}"/>`);
    at += turn;
  });
  labels.forEach((l, i) => {
    const y = cy + (i - (labels.length - 1) / 2) * rowH;
    box(cv, el.x + el.w - legendW + 2, y - 3.5, 7, 7, o.chartColors[i]);
    cv.label(l.trim(), el.x + el.w - legendW + 16, y, { ...body, color: o.legendColor }, 'left');
  });
}
