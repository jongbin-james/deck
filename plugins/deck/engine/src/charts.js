// 차트 스펙 → pptxgenjs addChart 인자. 네이티브 차트라 PowerPoint 「데이터 편집」으로 값을 고칠 수 있다.
// 규칙(DESIGN.md §5): 회색 맥락 + 강조 한 계열(또는 한 막대) · 직접 라벨 · 격자선 없음 · 막대는 0부터 · 3D 없음.
// 계열별 라벨 표시·색은 pptxgenjs가 차트 전체로만 받으므로 labelPlan으로 넘겨 후처리가 계열마다 고친다.
import { lineWidth } from './text.js';

/** PowerPoint 네이티브 차트(데이터 편집 가능) */
export const NATIVE_TYPES = ['bar', 'bar-h', 'stacked', 'stacked-h', 'stacked-100', 'line', 'area', 'combo', 'doughnut', 'waterfall', 'scatter', 'bubble'];
/** PowerPoint 차트 유형이 없어 네이티브 도형으로 그리는 차트(DV-14) — patterns/plots.js */
export const SHAPE_TYPES = ['funnel', 'progress', 'slope', 'treemap', 'sankey', 'venn'];
export const CHART_TYPES = [...NATIVE_TYPES, ...SHAPE_TYPES];
export const isShapeChart = (t) => SHAPE_TYPES.includes(t);

const r6 = (x) => Math.round(x * 1e6) / 1e6;

/** 라벨 세로 겹침 풀기(도형 차트 · 선 차트 끝 이름 공용): 원하는 가운데 y를 gap 이상 벌리고 [lo, hi] 안으로 */
export function spread(items, gap, lo, hi) {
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

/**
 * 눈금이 깔끔한 축 범위(약 4–6칸). zero: true = 값이 모두 0 이상이면 0부터(막대 · DV-04),
 * 'auto' = 최솟값이 값 폭보다 작을 때만 0부터(산점 · 버블 — 점이 한쪽에 몰리지 않게)
 */
export function niceScale(values, { zero = true, pad = 0.08 } = {}) {
  const v = values.filter((x) => typeof x === 'number' && Number.isFinite(x));
  let lo = Math.min(...v);
  let hi = Math.max(...v);
  if (zero === 'auto') zero = lo >= 0 && lo <= hi - lo;
  if (zero && lo >= 0) lo = 0;
  if (hi === lo) hi = lo + 1;
  const span = hi - lo;
  hi += span * pad;
  if (!(zero && lo === 0)) lo -= span * pad;
  const raw = (hi - lo) / 5;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  return { min: r6(Math.floor(lo / step) * step), max: r6(Math.ceil(hi / step) * step), step: r6(step) };
}

/** 축 눈금 형식: 눈금 간격의 소수 자릿수만큼(1 → 「#,##0」, 2.5 → 「#,##0.0」) */
export function stepFormat(step) {
  const dec = Number.isInteger(step) ? 0 : Math.min(3, String(step).split('.')[1]?.length || 1);
  return dec ? `#,##0.${'0'.repeat(dec)}` : '#,##0';
}

/**
 * 축 범위를 넓혀 반지름 radii[i](pt)인 원이 플롯 영역(len pt) 안에 들어가게 한다(버블이 축 밖으로 잘리지 않게).
 * 처음 범위가 0부터면 0을 지킨다(값이 0 아래로 넘칠 때만 음수로)
 */
export function fitScale(vals, radii, len, s0) {
  let s = s0;
  for (let k = 0; k < 6; k++) {
    const u = (s.max - s.min) / len;
    const lo = Math.min(...vals.map((v, i) => v - radii[i] * u));
    const hi = Math.max(...vals.map((v, i) => v + radii[i] * u));
    if (lo >= s.min - 1e-9 && hi <= s.max + 1e-9) return s;
    s = niceScale([...vals, lo, hi], { zero: s0.min === 0, pad: 0 });
  }
  return s;
}

/**
 * 점 이름 라벨 자리(DV-03): 오른쪽 → 왼쪽 → 위 → 아래 가운데 다른 점 · 먼저 놓은 라벨 · 차트 밖과 가장 덜 겹치는 자리.
 * 강조 점(first)부터, 그다음 왼쪽 점부터 놓는다. 겹침 판정은 라벨 둘레 2pt를 더해 붙어 보이는 것도 피한다.
 * pts = [{ x, y, r }](pt, 차트 상자 기준) · sizes = [{ w, h }] · bounds = 라벨이 들어갈 영역 · gap = 점 가장자리–라벨 간격
 * 반환: 점마다 c:dLblPos 값('r' | 'l' | 't' | 'b')
 */
export function placeLabels(pts, sizes, bounds, gap, first = -1) {
  const POS = ['r', 'l', 't', 'b'];
  const boxAt = (p, z, pos) => {
    if (pos === 'r') return { x0: p.x + p.r + gap, y0: p.y - z.h / 2, x1: p.x + p.r + gap + z.w, y1: p.y + z.h / 2 };
    if (pos === 'l') return { x0: p.x - p.r - gap - z.w, y0: p.y - z.h / 2, x1: p.x - p.r - gap, y1: p.y + z.h / 2 };
    if (pos === 't') return { x0: p.x - z.w / 2, y0: p.y - p.r - gap - z.h, x1: p.x + z.w / 2, y1: p.y - p.r - gap };
    return { x0: p.x - z.w / 2, y0: p.y + p.r + gap, x1: p.x + z.w / 2, y1: p.y + p.r + gap + z.h };
  };
  const inter = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const area = (a) => (a.x1 - a.x0) * (a.y1 - a.y0);
  const grow = (a, m) => ({ x0: a.x0 - m, y0: a.y0 - m, x1: a.x1 + m, y1: a.y1 + m });
  const disc = (p) => ({ x0: p.x - p.r, y0: p.y - p.r, x1: p.x + p.r, y1: p.y + p.r });
  const order = pts.map((_, i) => i).sort((a, b) => (a === first ? -1 : b === first ? 1 : pts[a].x - pts[b].x || a - b));
  const placed = [];
  const out = Array(pts.length).fill('r');
  for (const i of order) {
    let best = null;
    POS.forEach((pos, k) => {
      const b = boxAt(pts[i], sizes[i], pos);
      const g = grow(b, 2);
      let cost = (area(b) - inter(b, bounds)) * 4; // 차트 밖으로 나가면 크게
      pts.forEach((q, j) => {
        if (j !== i) cost += inter(g, disc(q));
      });
      for (const pb of placed) cost += inter(g, pb) * 2;
      cost += k * 1e-3; // 같으면 앞 순서
      if (!best || cost < best.cost) best = { cost, pos, b };
    });
    out[i] = best.pos;
    placed.push(best.b);
  }
  return out;
}

/**
 * 폭포(증감) 차트 계열 풀기. 스펙은 사실 값 그대로 둔다:
 *   categories = [처음, …항목, 끝] · series = [합계 { values: [처음, 끝] }, 증감 { values: [항목…] }](감소는 음수)
 * PowerPoint에는 누적 막대로 그린다 — XML 계열 순서: 기준(투명) · 합계 · 감소 · 증가(있을 때만).
 * 막대 위치(spans)는 라벨 자리 계산에 쓴다.
 */
export function waterfallSeries(spec) {
  const cats = (spec.categories || []).map(String);
  const series = spec.series || [];
  const errors = [];
  const warnings = [];
  if (series.length !== 2) return { errors: ['waterfall은 계열 둘(합계 [처음, 끝] · 증감 [항목…])을 받습니다'], warnings };
  const [tot, steps] = series;
  if (tot.values.length !== 2) errors.push(`합계 계열 「${tot.name}」은 값 2개(처음 · 끝)여야 합니다`);
  if (steps.values.length !== cats.length - 2) errors.push(`증감 계열 「${steps.name}」 값 ${steps.values.length}개 ≠ 범주 ${cats.length}개 − 2(처음 · 끝 제외)`);
  if (errors.length) return { errors, warnings };
  const n = cats.length;
  const [start, end] = tot.values.map(Number);
  const zeros = () => Array(n).fill(0);
  const base = zeros();
  const totals = zeros();
  const down = zeros();
  const up = zeros();
  const spans = [[0, start]];
  totals[0] = start;
  let run = start;
  steps.values.forEach((v, k) => {
    const i = k + 1;
    const d = Number(v);
    const lo = r6(Math.min(run, run + d));
    const hi = r6(Math.max(run, run + d));
    base[i] = lo;
    if (d < 0) down[i] = r6(-d);
    else up[i] = r6(d);
    spans[i] = [lo, hi];
    run = r6(run + d);
  });
  totals[n - 1] = end;
  spans[n - 1] = [0, end];
  if (start < 0 || end < 0 || base.some((v) => v < 0)) errors.push('누계가 0 아래로 내려갑니다 — 폭포 차트는 0 위에서만 그립니다(DV-04)');
  if (Math.abs(run - end) > Math.max(1, Math.abs(start) * 0.005)) warnings.push(`처음 ${start} + 증감 합 = ${run} ≠ 끝 ${end} — 값이나 항목을 확인하세요`);
  return { cats, base, totals, down, up, spans, hasUp: up.some((v) => v > 0), errors, warnings };
}

export function autoFormat(values) {
  const all = values.flat().filter((v) => typeof v === 'number');
  if (all.some((v) => !Number.isInteger(v))) return '#,##0.0';
  return '#,##0';
}

/**
 * 엑셀 표시 형식(차트 라벨과 같은 칸) → 글자. 도형 차트가 쓴다 — 네이티브 차트는 PowerPoint가 형식을 적용한다.
 * 지원: 따옴표 글자("+" · "건") · 천 단위 쉼표 · 소수 자릿수 · 끝의 %(값 × 100). 그 밖의 기호는 무시한다
 */
export function formatValue(v, code = '#,##0') {
  const n = Number(v);
  const parts = String(code).split(';');
  const pat = n < 0 && parts[1] ? parts[1] : parts[0];
  // 따옴표 글자는 숫자 없는 자리표시(사용자 영역 문자 하나)로 빼 두었다가 되돌린다 — 자리표시에 숫자가 있으면 숫자 형식과 섞인다
  const lit = [];
  const bare = pat.replace(/"([^"]*)"/g, (_, s) => String.fromCharCode(0xe000 + lit.push(s) - 1));
  const back = (str) => str.replace(/[\ue000-\ue0ff]/g, (ch) => lit[ch.charCodeAt(0) - 0xe000]);
  // General = 가장 짧은 표기(천 단위 쉼표 없음) — 정수와 소수가 섞인 차트에서 정수에 「.0」이 붙지 않게(backlog #53)
  const g = bare.search(/General/i);
  if (g >= 0) {
    const sign = n < 0 && !parts[1] ? '−' : '';
    return back(bare.slice(0, g)) + sign + String(Number(Math.abs(n).toPrecision(10))) + back(bare.slice(g + 7));
  }
  const m = bare.match(/[#0][#0,]*(?:\.[0#]+)?%?/);
  if (!m) return back(bare);
  const num = m[0];
  const dec = (num.split('.')[1] || '').replace('%', '').length;
  const pct = num.endsWith('%');
  const val = Math.abs(pct ? n * 100 : n);
  let s = val.toFixed(dec);
  if (num.includes(',')) {
    const [i, f] = s.split('.');
    s = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (f ? `.${f}` : '');
  }
  if (pct) s += '%';
  const sign = n < 0 && !parts[1] ? '−' : '';
  return back(bare.slice(0, m.index)) + sign + s + back(bare.slice(m.index + num.length));
}

/**
 * 차트가 쓰는 값 묶음과 사실 연결 — 검사(check ⑥ · lint RS-01/02)와 머리 줄 위첨자가 같이 쓴다.
 * 반환 [{ name, values: number[], fact? }]. 생키는 흐름마다, 벤은 집합 · 겹침마다 하나
 */
export function chartFacts(chart = {}) {
  if (chart.type === 'sankey') return (chart.links || []).map((l) => ({ name: `${l.from}>${l.to}`, values: [l.value], fact: l.fact }));
  if (chart.type === 'venn') {
    const out = (chart.sets || []).filter((x) => x.value != null || x.fact).map((x) => ({ name: x.name, values: x.value != null ? [x.value] : [], fact: x.fact }));
    const o = chart.overlap;
    if (o && (o.value != null || o.fact)) out.push({ name: o.label, values: o.value != null ? [o.value] : [], fact: o.fact });
    return out;
  }
  // 계열마다 값이 하나인 구성 차트(막대 하나를 여러 계열로 쌓음)는 값 목록 사실 하나를 chart.fact로 잇는다 — 계열 fact가 우선
  return (chart.series || []).map((s) => ({ name: s.name, values: s.values, fact: s.fact ?? chart.fact }));
}

/** 사실 값에 든 숫자 — 숫자 · 숫자 목록 · 이름별 값(객체) */
const factNumbers = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : [v]).map(Number).filter(Number.isFinite);

/**
 * 차트 값 ↔ 사실 대조 — check ⑥과 린트 RS-02가 같이 쓴다.
 * - 같은 사실을 단 항목은 차트 차례대로 값을 이어 붙여 사실 목록과 정확히 견준다(벤 집합 · 막대 하나짜리 구성 차트 — 원소마다 같은 fact)
 * - 사실이 숫자 하나면 그 사실을 단 항목마다 값에 그 숫자가 있어야 한다. 값 없이 사실만 단 항목(벤 집합 이름)은 존재만 본다
 * - 사실을 안 단 항목은 장 각주(footnotes)에 든 사실이 그 값을 모두 담고 있으면 이어진 것으로 본다(DV-09가 허용하는 잇기)
 * lookup(id) → 사실 | undefined. 반환 { linked, problems: [{ kind: missing|mismatch|unlinked, level, name, msg }] }
 */
export function matchChartFacts(chart, { lookup, footnotes = [] } = {}) {
  const items = chartFacts(chart);
  const problems = [];
  let linked = 0;
  const groups = new Map();
  for (const it of items) if (it.fact) groups.set(String(it.fact), [...(groups.get(String(it.fact)) || []), it]);
  for (const [id, group] of groups) {
    const f = lookup(id);
    const names = group.map((g) => g.name).join(' · ');
    if (!f) {
      problems.push({ kind: 'missing', level: 'error', name: names, msg: `${id}가 facts.yaml에 없음` });
      continue;
    }
    linked += 1;
    const withValues = group.filter((g) => g.values?.length);
    if (Array.isArray(f.value)) {
      if (!withValues.length) continue;
      const got = withValues.flatMap((g) => g.values.map(Number));
      const want = f.value.map(Number);
      // 항목 하나가 목록 전체를 들고 있으면 그것만 견준다(계열 하나 = 사실 하나)
      const ok = JSON.stringify(got) === JSON.stringify(want) || withValues.every((g) => JSON.stringify(g.values.map(Number)) === JSON.stringify(want));
      if (!ok) problems.push({ kind: 'mismatch', level: 'error', name: names, msg: `「${names}」 값 ${JSON.stringify(got)} ≠ ${id} ${JSON.stringify(f.value)}` });
    } else if (typeof f.value === 'number') {
      for (const g of withValues) if (!g.values.map(Number).includes(f.value)) problems.push({ kind: 'mismatch', level: 'error', name: g.name, msg: `「${g.name}」 값 ${JSON.stringify(g.values)}에 ${id}(${f.value})가 없음` });
    }
  }
  const noted = footnotes.map((id) => lookup(String(id))).filter(Boolean).flatMap((f) => factNumbers(f.value));
  for (const it of items) {
    if (it.fact) continue;
    if (it.values?.length && it.values.every((v) => noted.includes(Number(v)))) {
      linked += 1;
      continue;
    }
    problems.push({ kind: 'unlinked', level: 'warn', name: it.name, msg: `「${it.name}」에 fact 연결 없음(DV-09)` });
  }
  return { linked, problems };
}

// 콤보 배치: 막대는 아래 띠(높이의 BAR_TOP까지), 선은 위 띠(LINE_LOW–LINE_TOP)에 두어 막대 · 선 · 라벨이 겹치지 않게 한다.
// 선은 0 기준으로 위 띠에 들어가면 0 기준 그대로(변화 폭을 부풀리지 않음), 아니면 띠 안으로 줄인다(라벨이 실제 값을 말함).
const COMBO = { BAR_TOP: 0.56, LINE_LOW: 0.68, LINE_TOP: 0.9 };
const sig = (v) => Number(v.toPrecision(6));
export function comboScales(barValues, lineValues) {
  const bv = barValues.flat().filter((v) => typeof v === 'number');
  const lv = lineValues.filter((v) => typeof v === 'number');
  if (!bv.length || !lv.length) return { primary: null, secondary: null };
  const barMax = Math.max(...bv);
  if (Math.min(...bv) < 0 || barMax <= 0) return { primary: null, secondary: null, warning: 'combo 막대에 0 이하 값 — 축을 자동으로 두어 선과 겹칠 수 있습니다' };
  const primary = { min: 0, max: sig(barMax / COMBO.BAR_TOP) };
  const lo = Math.min(...lv);
  const hi = Math.max(...lv);
  if (hi > 0 && lo >= 0 && lo / hi >= COMBO.LINE_LOW / COMBO.LINE_TOP) return { primary, secondary: { min: 0, max: sig(hi / COMBO.LINE_TOP) } };
  if (hi === lo) return { primary, secondary: { min: sig(lo - 1), max: sig(lo + (1 - COMBO.LINE_TOP) / COMBO.LINE_TOP) } };
  const r = (hi - lo) / (COMBO.LINE_TOP - COMBO.LINE_LOW);
  const min = hi - COMBO.LINE_TOP * r;
  return { primary, secondary: { min: sig(min), max: sig(min + r) } };
}

/** 강조 대상 찾기: 범주 이름/번호 또는 계열 이름/번호 */
export const NO_HIGHLIGHT = 'none';

/** 강조 자리 여러 개(폭포 차트의 같은 방향 막대 묶음 — DV-02 예외, backlog #83). 배열이 아니면 indexOf 하나. 없는 것은 뺀다 */
export function indicesOf(list, key, fallback) {
  if (Array.isArray(key)) return [...new Set(key.map((k) => indexOf(list, k, -1)).filter((i) => i >= 0))];
  const i = indexOf(list, key, fallback);
  return i >= 0 ? [i] : [];
}

export function indexOf(list, key, fallback) {
  if (key == null) return fallback;
  if (key === NO_HIGHLIGHT) return -1; // 강조 없음 — 다른 곳(주인공 카드)이 강조를 가진 장(DS-01)
  const i = list.findIndex((v) => String(v) === String(key));
  if (i >= 0) return i;
  if (Number.isInteger(key) && key >= 0 && key < list.length) return key;
  return fallback;
}

/** 계열 · 조각 색: 강조 하나만 강조색, 나머지는 맥락색을 차례로(강조 자리는 건너뜀). hi < 0이면 모두 맥락색 */
const toneAt = (i, hi, accent, ctx) => (i === hi ? accent : ctx[(hi < 0 || i < hi ? i : i - 1) % ctx.length]);

/**
 * 차트 강조가 가리키는 것 { label, values } — 강조 예산(DS-01)이 주인공 카드의 숫자와 대조한다. 강조가 없으면 null
 * values = 강조 막대(점 · 조각)의 값, 강조가 계열이면 그 계열의 값 전부. 도넛 · 트리맵은 비중(%)도 화면에 나오므로 넣는다
 */
export function chartAccent(ch) {
  const t = ch.type || 'bar';
  if (ch.highlight === NO_HIGHLIGHT) return null;
  const nums = (a) => a.map(Number).filter(Number.isFinite);
  if (t === 'venn') return { label: ch.overlap?.label || '겹침', values: nums([ch.overlap?.value]) };
  if (t === 'sankey') {
    if (ch.highlight == null) return null;
    const name = String(ch.highlight);
    const sum = (k) => (ch.links || []).filter((l) => String(l[k]) === name).reduce((a, l) => a + (Number(l.value) || 0), 0);
    return { label: name, values: nums([sum('from'), sum('to'), ...(ch.links || []).filter((l) => String(l.from) === name || String(l.to) === name).map((l) => l.value)]).filter((v) => v > 0) };
  }
  const cats = (ch.categories || []).map(String);
  const series = ch.series || [];
  if (!series.length) return null;
  const byCat = (fallback, rows = series) => {
    const idx = indicesOf(cats, ch.highlight, fallback);
    if (!idx.length) return null;
    const i = idx[0];
    const values = nums(idx.flatMap((k) => rows.map((s) => s.values?.[k])));
    if (t === 'doughnut' || t === 'treemap') {
      const total = nums(rows[0].values).reduce((a, b) => a + b, 0);
      if (total > 0) values.push((Number(rows[0].values[i]) / total) * 100);
    }
    return { label: idx.map((k) => cats[k]).join(' · '), values };
  };
  const bySeries = (i) => (i < 0 || !series[i] ? null : { label: series[i].name, values: nums(series[i].values) });
  if (['progress', 'slope', 'treemap', 'scatter', 'bubble'].includes(t)) return byCat(-1);
  if (t === 'funnel') return byCat(cats.length - 1);
  if (t === 'waterfall') {
    // 폭포: 범주 값은 [합계 처음, 증감…, 합계 끝] 차례로 펼쳐 견준다
    const idx = indicesOf(cats, ch.highlight, cats.length - 1);
    if (!idx.length || series.length !== 2) return byCat(cats.length - 1);
    const flat = [series[0].values?.[0], ...(series[1].values || []), series[0].values?.[1]];
    return { label: idx.map((k) => cats[k]).join(' · '), values: nums(idx.map((k) => flat[k])).map(Math.abs) };
  }
  if (t === 'doughnut') return byCat(0);
  if (t === 'combo') return bySeries(series.findIndex((s) => s.axis === 'secondary' || s.kind === 'line'));
  if ((t === 'bar' || t === 'bar-h') && series.length === 1) return byCat(cats.length - 1);
  return bySeries(indexOf(series.map((s) => s.name), ch.highlight, 0));
}

/**
 * spec = { type, categories, series:[{name, values, axis?}], highlight, format, labels }
 * highlight: 범주 또는 계열 이름(번호) · 비우면 기본 자리 · none이면 강조 없음
 * 반환: { type, data, options, labelPlan: [{ show, color }] (계열 순서), warnings[] }
 */
export function chartArgs(tokens, spec, size) {
  const t = spec.type || 'bar';
  if (isShapeChart(t)) throw new Error(`${t}은 도형 차트입니다 — patterns/plots.js가 그립니다`);
  if (Array.isArray(spec.highlight) && t !== 'waterfall') throw new Error('highlight 여러 개는 폭포 차트(waterfall)에서만 받습니다 — 같은 방향 막대 묶음(DV-02)');
  if (!NATIVE_TYPES.includes(t)) throw new Error(`지원하지 않는 차트 유형: ${t}(가능: ${CHART_TYPES.join(', ')})`);
  const c = (k) => tokens.color(k);
  const ctx = [c(tokens.fm.chart.context), c(tokens.fm.chart['context-2']), c('line')];
  const accent = c(tokens.fm.chart.highlight);
  const onAccent = c('on-accent');
  const ink = c('ink');
  const cap = tokens.style('caption');
  const body = tokens.style('body');
  const face = tokens.style('caption').face;
  const cats = (spec.categories || []).map(String);
  const series = spec.series || [];
  const warnings = [];
  if (cats.length > tokens.fm.chart['max-categories']) warnings.push(`범주 ${cats.length}개 > ${tokens.fm.chart['max-categories']}(DV-06)`);
  if (series.length > tokens.fm.chart['max-series']) warnings.push(`계열 ${series.length}개 > ${tokens.fm.chart['max-series']}(DV-06)`);
  // 계열 format이 차트 format보다 우선(라벨 · 라벨 폭 모두) — 계열이 하나면 그 형식이 차트 형식(backlog #53)
  const fmt = (series.length === 1 && series[0].format) || spec.format || autoFormat(series.map((s) => s.values));
  const fmtOf = (se) => se?.format || fmt;
  const fmtPlan = (se) => (se?.format && se.format !== fmt ? { format: se.format } : {});
  const showLabels = spec.labels !== false;
  const common = {
    showTitle: false,
    catAxisLabelFontFace: face,
    catAxisLabelFontSize: cap.size,
    catAxisLabelColor: cap.color,
    valAxisLabelFontFace: face,
    valAxisLabelFontSize: cap.size,
    valAxisLabelColor: cap.color,
    dataLabelFontFace: face,
    dataLabelFontSize: body.size,
    dataLabelColor: ink,
    dataLabelFormatCode: fmt,
    legendFontFace: face,
    legendFontSize: cap.size,
    legendColor: cap.color,
    valGridLine: { style: 'none' },
    catGridLine: { style: 'none' },
    catAxisLineShow: true,
    catAxisLineColor: c(tokens.fm.chart.baseline),
    catAxisLineSize: tokens.fm.stroke.rule,
    catAxisMajorTickMark: 'none',
    valAxisMajorTickMark: 'none',
    valAxisHidden: true,
    valAxisLineShow: false,
  };
  const data = series.map((s) => ({ name: s.name, labels: cats, values: s.values }));

  if (t === 'waterfall') {
    // 누적 막대 + 투명 기준 계열. 누적 막대는 라벨을 막대 밖(outEnd)에 둘 수 없어서,
    // 플롯 영역을 고정(layout)하고 라벨마다 막대 가운데(ctr)에서 막대 밖으로 옮길 거리를 계산한다(후처리가 c:dLbl에 적음).
    // 라벨은 계열 값에 묶여 있어 「데이터 편집」으로 값을 바꾸면 같이 바뀐다(위치는 그대로).
    const w = waterfallSeries(spec);
    if (w.errors.length) throw new Error(w.errors.join(' / '));
    warnings.push(...w.warnings);
    if (!size?.w || !size?.h) throw new Error('waterfall은 차트 크기(size)가 필요합니다');
    const n = cats.length;
    const [tot, steps] = series;
    const fmtW = spec.format || autoFormat([tot.values]);
    const his = indicesOf(cats, spec.highlight, n - 1);
    const lb = body.lineSpacing;
    const topRoom = lb + 8; // 처음 합계 라벨 자리
    const bottomRoom = 2 * cap.lineSpacing + 8; // 범주 라벨 두 줄 자리
    const plotH = size.h - topRoom - bottomRoom;
    if (plotH < size.h * 0.4) warnings.push('폭포 차트 높이가 낮아 막대가 납작합니다 — 메모를 줄이거나 장을 나누세요');
    const max = Math.max(...w.spans.map((sp) => sp[1]));
    const segH = (i) => ((w.spans[i][1] - w.spans[i][0]) / max) * plotH;
    // 위로(합계 · 증가) / 아래로(감소) 옮길 거리 — 차트 높이에 대한 비율
    const shift = (i, above) => r6(((above ? -1 : 1) * (segH(i) / 2 + 4 + lb / 2)) / size.h);
    const idxWhere = (arr) => arr.map((v, i) => (v > 0 ? i : -1)).filter((i) => i >= 0);
    const all = [...Array(n).keys()];
    const except = (keep) => all.filter((i) => !keep.includes(i));
    const offsets = (idx, above) => Object.fromEntries(idx.map((i) => [i, shift(i, above)]));
    const ends = [0, n - 1];
    const downIdx = idxWhere(w.down);
    const upIdx = idxWhere(w.up);
    const fills = (idx) => Object.fromEntries(idx.filter((i) => his.includes(i)).map((i) => [i, accent]));
    // 강조 여러 개는 같은 방향 막대끼리만(DV-02 예외) — 늘어남과 줄어듦 · 합계를 섞으면 무엇을 말하는지 흐려진다
    const dirOf = (i) => (ends.includes(i) ? '합계' : w.down[i] > 0 ? '줄어듦' : '늘어남');
    if (his.length > 1 && new Set(his.map(dirOf)).size > 1) warnings.push(`폭포 차트 강조 막대의 방향이 섞였습니다(${his.map((i) => `${cats[i]} ${dirOf(i)}`).join(' · ')}) — 같은 방향 막대만 함께 강조합니다(DV-02)`);
    const out = [
      { name: '기준', labels: cats, values: w.base },
      { name: tot.name, labels: cats, values: w.totals },
      { name: steps.name, labels: cats, values: w.down },
    ];
    const plan = [
      { show: false, noFill: true },
      { show: showLabels, color: ink, format: fmtW, hide: except(ends), offsets: offsets(ends, true), pointFills: fills(ends) },
      { show: showLabels, color: ink, format: `"−"${fmtW}`, hide: except(downIdx), offsets: offsets(downIdx, false), pointFills: fills(downIdx) },
    ];
    if (w.hasUp) {
      out.push({ name: `${steps.name}(증가)`, labels: cats, values: w.up });
      plan.push({ show: showLabels, color: ink, format: `"+"${fmtW}`, hide: except(upIdx), offsets: offsets(upIdx, true), pointFills: fills(upIdx) });
    }
    const opts = {
      ...common,
      barDir: 'col',
      barGrouping: 'stacked',
      barGapWidthPct: n <= 6 ? 80 : 50,
      valAxisMinVal: 0,
      valAxisMaxVal: max,
      layout: { x: 0, y: r6(topRoom / size.h), w: 1, h: r6(plotH / size.h) },
      // 합계는 짙게 · 증감은 옅게 — 강조를 꺼도 처음 · 끝과 증감이 갈린다(backlog #83)
      chartColors: out.map((_, i) => (i === 0 ? c('bg') : i === 1 ? c(tokens.fm.chart.total || tokens.fm.chart.context) : c(tokens.fm.chart.step || tokens.fm.chart.context))),
      showValue: showLabels,
      dataLabelPosition: 'ctr',
      dataLabelFormatCode: fmtW,
      showLegend: false,
    };
    return { type: 'bar', data: out, options: opts, labelPlan: plan, warnings, legend: [], waterfall: w };
  }

  if (['bar', 'bar-h', 'stacked', 'stacked-h', 'stacked-100'].includes(t)) {
    const stacked = t.startsWith('stacked');
    const horizontal = ['bar-h', 'stacked-h', 'stacked-100'].includes(t);
    const single = series.length === 1 && !stacked;
    const totals = cats.map((_, j) => series.reduce((a, s) => a + (Number(s.values[j]) || 0), 0));
    if (t === 'stacked-100') {
      // 100% 누적은 비중 값만 받는다 — 원래 값(건수·금액)을 넣으면 막대는 비중인데 라벨은 원래 값이라 잘못 읽힌다
      const bad = cats.map((cat, j) => [cat, totals[j]]).filter(([, sum]) => Math.abs(sum - 100) > 1.5);
      if (bad.length) throw new Error(`stacked-100은 범주마다 합이 100인 비중(%) 값을 받습니다 — ${bad.map(([cat, sum]) => `${cat} 합 ${r6(sum)}`).join(', ')}. 원래 값이면 stacked-h`);
    }
    const opts = {
      ...common,
      barDir: horizontal ? 'bar' : 'col',
      barGrouping: t === 'stacked-100' ? 'percentStacked' : stacked ? 'stacked' : 'clustered',
      barGapWidthPct: cats.length <= 3 ? 180 : cats.length <= 6 ? 80 : 50, // 범주가 적으면 막대를 가늘게
      valAxisMinVal: 0,
      showValue: showLabels,
      dataLabelPosition: stacked ? 'ctr' : 'outEnd',
      showLegend: false, // 범례는 패턴이 단위 줄 옆에 직접 그린다(DV-03 · AT-23)
    };
    // DS-35 — 값 라벨이 막대 · 이웃 라벨 · 차트 가장자리에 닿지 않게.
    // 플롯 크기는 범주 라벨 자리를 뺀 어림값(PowerPoint가 자동 배치) — 안전 쪽으로 넉넉히 뺀다
    const room = tokens.fm.chart['label-room'] ?? 0;
    const labelW = (v, se) => lineWidth(tokens, 'body', formatValue(v, fmtOf(se)));
    const plotLen = size?.w && size?.h
      ? horizontal
        ? size.w - (Math.max(0, ...cats.map((k) => lineWidth(tokens, 'caption', k))) + cap.size)
        : size.h - 2 * cap.lineSpacing
      : 0;
    const need = (v, se) => (horizontal ? labelW(v, se) : body.lineSpacing) + room; // 라벨이 막대 방향으로 차지하는 길이
    if (showLabels && !stacked && plotLen > 0) {
      // 막대 끝(outEnd) 라벨: 가장 긴 막대의 라벨까지 플롯 안에 들어가게 축 최댓값을 늘린다
      let axisMax = 0;
      for (const se of series) for (const raw of se.values) {
        const v = Number(raw);
        if (!(v > 0)) continue;
        const free = plotLen - need(v, se);
        if (free > plotLen * 0.3) axisMax = Math.max(axisMax, (v * plotLen) / free);
      }
      if (axisMax > 0) opts.valAxisMaxVal = r6(axisMax);
      // 묶음 막대: 이웃 계열 막대의 값 라벨 사이가 label-gap 이상 되게 계열 막대 사이(overlap 음수)를 벌린다.
      // 라벨이 막대 폭보다 넓으면 막대 폭 %(cluster-gap)만으로는 「12.3 45.6」처럼 붙는다
      if (series.length > 1) {
        const S = series.length;
        let x = (tokens.fm.chart['cluster-gap'] ?? 0) / 100; // 계열 막대 사이 / 막대 폭
        let G = opts.barGapWidthPct / 100; // 범주 묶음 사이 / 막대 폭
        const gap = tokens.fm.chart['label-gap'] ?? 0;
        const across = (v, se) => (horizontal ? body.lineSpacing : labelW(v, se)); // 라벨이 막대 폭 방향으로 차지하는 길이
        let P = 0; // 이웃 막대 중심 사이에 필요한 거리
        for (let j = 0; j < cats.length; j++) for (let i = 0; i + 1 < S; i++) {
          const a = Number(series[i].values[j]);
          const b = Number(series[i + 1].values[j]);
          if (Number.isFinite(a) && Number.isFinite(b)) P = Math.max(P, (across(a, series[i]) + across(b, series[i + 1])) / 2 + gap);
        }
        // 범주 하나의 폭 — PowerPoint 자동 배치의 플롯 여백을 안전 쪽으로 10% 뺀 어림값
        const catLen = ((horizontal ? size.h : size.w) * 0.9) / cats.length;
        const pitch = (xx, gg) => (catLen * (1 + xx)) / (S + (S - 1) * xx + gg);
        if (P > 0 && pitch(x, G) < P) {
          const den = catLen - P * (S - 1);
          x = den > 0 ? Math.max(x, (P * (S + G) - catLen) / den) : Infinity;
          if (x > 1) { // overlap은 −100%까지 — 넘으면 범주 묶음 사이를 줄인다
            x = 1;
            G = Math.max(0.2, Math.min(G, (2 * catLen) / P - (2 * S - 1)));
          }
          if (pitch(x, G) < P - 0.01) warnings.push('묶음 막대가 좁아 이웃 막대의 값 라벨이 붙습니다 — 차트 칸을 넓히거나 계열 · 범주를 줄이세요(DS-35)');
          opts.barGapWidthPct = Math.floor(G * 100 + 1e-9);
        }
        opts.barOverlapPct = -Math.min(100, Math.ceil(x * 100 - 1e-9)); // 반올림으로 간격이 줄지 않게 올림
      }
    }
    // 누적 막대: 조각 안(ctr) 라벨이 막대 폭 방향으로도 들어가야 한다 — 좁은 칸에 범주가 많으면 「1,234」가 막대 밖으로
    // 넘쳐 흰 글자가 바탕에 묻힌다(백테스트 R2 s09). 범주 사이를 줄여 막대를 넓히고, 그래도 넘는 값이 있는 계열은 라벨을 모두 숨긴다
    // — 몇 개만 남으면 빠뜨린 것처럼 보인다(블라인드 채점 C s02). 폭 쪽은 좌우에 이웃 글이 없어 라벨 자리의 절반이면 된다
    const tooWide = new Set(); // 라벨을 모두 숨길 계열 번호
    if (showLabels && stacked && size?.w && size?.h) {
      const catLen = ((horizontal ? size.h : size.w) * 0.9) / cats.length; // 묶음 막대와 같은 어림값
      // 가로 막대는 막대 폭 방향이 글자 높이다 — 줄 높이(위아래 빈칸 포함)로 재면 멀쩡히 들어가던 라벨이 통째로 사라진다(회고 5회차)
      const across = (v, se) => (horizontal ? body.size : labelW(v, se)) + room / 2;
      const wants = series.map((se) => Math.max(0, ...se.values.filter((raw) => Number(raw) > 0).map((v) => across(v, se))));
      const want = Math.max(0, ...wants);
      const G0 = opts.barGapWidthPct / 100;
      if (want > 0 && catLen / (1 + G0) < want) {
        const G = Math.max(0.2, catLen / want - 1);
        if (G < G0) opts.barGapWidthPct = Math.floor(G * 100 + 1e-9);
      }
      const barW = catLen / (1 + opts.barGapWidthPct / 100);
      wants.forEach((x, i) => { if (x > barW) tooWide.add(i); });
      if (tooWide.size) warnings.push(`누적 막대가 좁아 값 라벨이 막대 폭을 넘습니다 — 「${[...tooWide].map((i) => series[i].name).join(' · ')}」 라벨을 모두 숨겼습니다. 차트 칸을 넓히거나 범주를 줄이세요(DS-35)`);
    }
    const plan = [];
    if (single) {
      const hi = indexOf(cats, spec.highlight, cats.length - 1);
      opts.chartColors = cats.map((_, i) => (i === hi ? accent : ctx[0]));
      plan.push({ show: showLabels, color: ink });
    } else {
      const hi = indexOf(series.map((s) => s.name), spec.highlight, 0);
      opts.chartColors = series.map((_, i) => toneAt(i, hi, accent, ctx));
      // 누적 막대: 조각 길이가 라벨 + 라벨 자리보다 짧은 조각은 안에 라벨을 둘 수 없다(DS-35). 크기를 모를 때만 합의 7% 미만으로 어림
      const maxTotal = Math.max(...totals, 1);
      const scale = t === 'stacked-100' ? 100 : maxTotal;
      const tooThin = (v, se) => (plotLen > 0 ? (Number(v) / scale) * plotLen < need(v, se) : Number(v) / maxTotal < 0.07);
      // 범주 하나짜리 누적(막대 하나를 여러 계열로 쌓은 구성): 얇은 조각 라벨은 숨기지 않고 막대 밖에 번갈아 둔다(글자 ink, backlog #82)
      const outside = new Map(); // 계열 번호 → 옮김(차트 폭 · 높이 비율)
      if (stacked && showLabels && cats.length === 1 && size?.w && size?.h) {
        const catLen = (horizontal ? size.h : size.w) * 0.9;
        const barW = catLen / (1 + opts.barGapWidthPct / 100);
        const free = (catLen - barW) / 2;
        const thin = series.map((_, i) => i).filter((i) => !tooWide.has(i) && tooThin(series[i].values[0], series[i]));
        const across = (i) => (horizontal ? body.lineSpacing : labelW(series[i].values[0], series[i]));
        if (thin.length && thin.every((i) => free >= across(i) + room)) {
          thin.forEach((i, k) => {
            const d = (barW / 2 + room / 2 + across(i) / 2) * (k % 2 ? 1 : -1);
            outside.set(i, horizontal ? { dx: 0, dy: r6(d / size.h) } : { dx: r6(d / size.w), dy: 0 });
          });
        }
      }
      const hidden = [];
      series.forEach((s, i) => {
        const hide = stacked ? s.values.map((v, j) => (tooWide.has(i) || (tooThin(v, s) && !outside.has(i)) ? j : -1)).filter((j) => j >= 0) : [];
        if (!tooWide.has(i)) for (const j of hide) hidden.push(cats.length > 1 ? `${s.name} ${cats[j]}` : s.name);
        plan.push({
          ...fmtPlan(s),
          show: showLabels,
          color: stacked && i === hi && !outside.has(i) ? onAccent : ink,
          hide,
          ...(outside.has(i) ? { offsets: { 0: outside.get(i) } } : {}),
        });
      });
      // 숨긴 조각은 알린다 — 부제가 짚은 값이 화면에서 소리 없이 빠지지 않게(backlog #82)
      if (showLabels && hidden.length) warnings.push(`누적 막대 얇은 조각 라벨 ${hidden.length}개를 숨겼습니다(${hidden.slice(0, 4).join(' · ')}${hidden.length > 4 ? ' 등' : ''}) — 그 값을 말해야 하면 차트 칸을 키우거나 메모 · 표로 적으세요(DV-03)`);
      // 조각 사이를 바탕색 선으로 가른다 — 이웃한 회색 조각끼리도 경계가 보이게
      if (stacked) opts.dataBorder = { pt: tokens.fm.stroke.rule, color: c('bg') };
    }
    if (horizontal) {
      opts.catAxisOrientation = 'maxMin'; // 위에서 아래로 범주 순서 유지
      opts.valAxisOrientation = 'minMax';
    }
    const legend = single ? [] : series.map((s, i) => ({ name: s.name, color: opts.chartColors[i], kind: 'box' }));
    return { type: 'bar', data, options: opts, labelPlan: plan, warnings, legend };
  }

  if (t === 'area') {
    // 누적 면적: 구성이 시간에 따라 어떻게 바뀌나. 라벨은 마지막 점의 띠 끝 오른쪽에(직접 라벨, DV-03), 띠 사이는 바탕색 선으로 가른다.
    // 면적 차트는 라벨 자리(dLblPos)를 받지 않아 라벨이 마지막 점 가운데(띠 끝에 반쯤 걸침)에 놓인다 →
    // 플롯 영역을 고정해 오른쪽에 라벨 자리를 두고, 후처리가 c:dLbl 수동 배치로 라벨 반 폭 + 간격만큼 오른쪽으로 옮긴다.
    // 축 최댓값을 정해 두어 마지막 점의 띠 두께를 알 수 있다 — 라벨 높이보다 얇은 띠는 라벨을 숨긴다(이웃 라벨과 겹침)
    if (!size?.w || !size?.h) throw new Error('area는 차트 크기(size)가 필요합니다');
    const hi = indexOf(series.map((s) => s.name), spec.highlight, 0);
    const colors = series.map((_, i) => toneAt(i, hi, accent, ctx));
    const last = cats.length - 1;
    const totals = cats.map((_, j) => series.reduce((a, s) => a + (Number(s.values[j]) || 0), 0));
    const sc = niceScale(series.length > 1 ? totals : series[0].values);
    const texts = series.map((s) => formatValue(s.values[last], fmtOf(s)));
    const widths = texts.map((tx) => Math.ceil(lineWidth(tokens, 'body', tx)));
    const gap = 6;
    const room = { top: 8, bottom: cap.lineSpacing + 8, right: showLabels ? Math.max(...widths) + gap + 4 : 8 };
    const plotH = size.h - room.top - room.bottom;
    const opts = {
      ...common,
      barGrouping: series.length > 1 ? 'stacked' : 'standard',
      chartColors: colors,
      dataBorder: { pt: tokens.fm.stroke.rule, color: c('bg') },
      valAxisMinVal: 0,
      valAxisMaxVal: sc.max,
      layout: { x: 0, y: r6(room.top / size.h), w: r6((size.w - room.right) / size.w), h: r6(plotH / size.h) },
      showValue: showLabels,
      showLegend: false,
    };
    const plan = series.map((s, i) => ({
      ...fmtPlan(s),
      show: showLabels && (Number(s.values[last]) / sc.max) * plotH >= body.lineSpacing,
      color: ink,
      hide: cats.map((_, j) => j).filter((j) => j !== last),
      offsets: { [last]: { dx: r6((widths[i] / 2 + gap) / size.w), dy: 0 } },
    }));
    const legend = series.length > 1 ? series.map((s, i) => ({ name: s.name, color: colors[i], kind: 'box' })) : [];
    return { type: 'area', data, options: opts, labelPlan: plan, warnings, legend };
  }

  if (t === 'scatter' || t === 'bubble') {
    // 범주 = 점 이름, 계열 = x · y(· 크기). 점 이름은 후처리가 점마다 직접 라벨로 단다(pointTexts, DV-03).
    // 축 이름(계열 이름)은 패턴이 축 끝에 가로로 쓴다(DV-05 회전 라벨 없음). 강조 점 하나만 강조색(DV-02)
    const need = t === 'scatter' ? 2 : 3;
    if (series.length !== need) throw new Error(`${t}은 계열 ${need}개(${t === 'scatter' ? 'x · y' : 'x · y · 크기'})를 받습니다 — 범주(categories)는 점 이름입니다`);
    if (!size?.w || !size?.h) throw new Error(`${t}은 차트 크기(size)가 필요합니다`);
    const [xs, ys, sz] = series;
    for (const se of series) if (se.values.length !== cats.length) throw new Error(`계열 ${se.name}의 값 ${se.values.length}개 ≠ 점 ${cats.length}개`);
    if (sz && sz.values.some((v) => !(v > 0))) throw new Error(`버블 크기 「${sz.name}」는 0보다 커야 합니다`);
    const hi = indexOf(cats, spec.highlight, -1);
    // 플롯 영역 고정: 왼쪽 y 눈금 · 아래 x 눈금 · 오른쪽 점 이름 자리
    const plot = { left: cap.size * 4 + 8, bottom: cap.lineSpacing + 8, right: Math.min(size.w * 0.18, 96), top: 8 };
    const plotW = size.w - plot.left - plot.right;
    const plotH = size.h - plot.top - plot.bottom;
    // 점 반지름(pt): 산점 = 표지 크기 8(강조 11)의 반. 버블 = PowerPoint 기본(bubbleScale 100 · 넓이 비례)에서
    // 가장 큰 원 지름이 플롯 영역 짧은 변의 25% — 그 원들이 축 밖으로 잘리지 않게 축 범위를 넓힌다
    const rMax = 0.125 * Math.min(plotW, plotH);
    const sMax = sz ? Math.max(...sz.values) : 1;
    const radii = cats.map((_, i) => (sz ? rMax * Math.sqrt(sz.values[i] / sMax) : i === hi ? 5.5 : 4));
    let sx = niceScale(xs.values, { zero: 'auto' });
    let sy = niceScale(ys.values, { zero: 'auto' });
    if (sz) {
      sx = fitScale(xs.values, radii, plotW, sx);
      sy = fitScale(ys.values, radii, plotH, sy);
    }
    // 점에는 값이 아니라 이름을 단다 — 축 눈금 형식은 눈금 간격을 따른다(계열 format이 있으면 그것)
    const fmtX = xs.format || stepFormat(sx.step);
    const fmtY = ys.format || spec.format || stepFormat(sy.step);
    // 이름 라벨 자리: 다른 점 · 라벨과 겹치지 않는 쪽(점마다 c:dLblPos)
    const strongW = tokens.fm.weights.strong;
    const X = (v) => plot.left + ((v - sx.min) / (sx.max - sx.min)) * plotW;
    const Y = (v) => plot.top + (1 - (v - sy.min) / (sy.max - sy.min)) * plotH;
    const pts = cats.map((_, i) => ({ x: X(xs.values[i]), y: Y(ys.values[i]), r: radii[i] }));
    const sizes = cats.map((name, i) => ({ w: Math.ceil(lineWidth(tokens, 'caption', name, i === hi ? strongW : undefined)), h: cap.lineSpacing }));
    const positions = placeLabels(pts, sizes, { x0: plot.left, y0: 0, x1: size.w, y1: size.h - plot.bottom }, sz ? 9 : 6, hi);
    const axisColor = c(tokens.fm.diagram.axis);
    const opts = {
      ...common,
      valAxisHidden: false,
      valAxisLineShow: true,
      valAxisLineColor: axisColor,
      valAxisLineSize: tokens.fm.stroke.rule,
      catAxisLineColor: axisColor,
      valAxisLabelFormatCode: fmtY, // pptxgenjs는 x축에도 이 형식을 쓴다 — x축은 후처리(chartPlan.xFormat)가 고친다
      valAxisMinVal: sy.min,
      valAxisMaxVal: sy.max,
      valAxisMajorUnit: sy.step,
      catAxisMinVal: sx.min,
      catAxisMaxVal: sx.max,
      catAxisMajorUnit: sx.step,
      layout: { x: r6(plot.left / size.w), y: r6(plot.top / size.h), w: r6((size.w - plot.left - plot.right) / size.w), h: r6((size.h - plot.top - plot.bottom) / size.h) },
      chartColors: [ctx[0]], // 계열마다 색을 꼭 준다 — 모자라면 pptxgenjs가 표지 색을 무작위로 고른다
      showValue: false,
      showLegend: false,
    };
    if (t === 'scatter') Object.assign(opts, { lineSize: 0, lineDataSymbol: 'circle', lineDataSymbolSize: 8 }); // 선 없이 점만
    else opts.dataBorder = { pt: tokens.fm.stroke.rule, color: c('bg') }; // 겹친 버블 사이 바탕색 테두리
    const data2 = [{ name: xs.name, values: xs.values }, { name: ys.name, values: ys.values, ...(sz ? { sizes: sz.values } : {}) }];
    const strongFace = tokens.style('caption', { weight: tokens.fm.weights.strong }).face;
    const plan = [{
      show: false,
      pointTexts: { texts: cats, size: cap.size, color: cap.color, face, pos: 'r', positions, strong: hi >= 0 ? { idx: hi, color: ink, face: strongFace } : null },
      ...(hi >= 0 ? (t === 'scatter' ? { markerFills: { [hi]: { color: accent, size: 11 } } } : { pointFills: { [hi]: accent } }) : {}),
    }];
    return { type: t, data: data2, options: opts, labelPlan: plan, chartPlan: { xFormat: fmtX }, warnings, legend: [], plot, scales: { x: sx, y: sy }, points: pts, positions };
  }

  if (t === 'line') {
    // DV-15: 유형 고르기 표(chart-catalog.md)와 어긋나는 선 — 점이 두 개뿐이면 기울기 · 비교, 계열 하나에 점이 적으면 막대. 여러 계열의 추이는 점 수와 무관하게 선
    const minPts = tokens.fm.chart['line-min-points'];
    if (cats.length === 2) {
      warnings.push(series.length > 1
        ? '선 차트 점 2개 — 항목마다 두 시점 사이 변화는 기울기(slope)로: 범주 = 항목, 계열 = 두 시점(DV-15)'
        : '선 차트 점 2개 — 지표 하나의 두 시점 비교는 막대(bar) 또는 큰 숫자 카드(cards)로(DV-15)');
    } else if (series.length === 1 && cats.length < minPts) {
      warnings.push(`계열 하나인 선 차트 점 ${cats.length}개 — ${minPts - 1}개 이하 추이는 막대(bar)로(DV-15)`);
    }
    const hi = indexOf(series.map((s) => s.name), spec.highlight, 0);
    const opts = {
      ...common,
      chartColors: series.map((_, i) => toneAt(i, hi, accent, ctx)),
      lineSize: tokens.fm.stroke.data,
      lineDataSymbol: 'circle',
      lineDataSymbolSize: 5,
      showValue: showLabels,
      dataLabelPosition: 't',
      showLegend: false,
    };
    const hiI = Math.max(hi, 0);
    const plan = series.map((se, i) => ({ ...fmtPlan(se), show: showLabels && i === hiI, color: ink }));
    if (series.length < 2 || !size?.w || !size?.h) {
      const legend = series.length > 1 ? series.map((s, i) => ({ name: s.name, color: opts.chartColors[i], kind: 'line' })) : [];
      return { type: 'line', data, options: opts, labelPlan: plan, warnings, legend };
    }
    // 여러 계열: 범례 대신 선 끝에 계열 이름(DV-03 · AT-23, backlog #10) — 강조 계열은 「이름 값」, 맥락 계열은 이름만(ink-2).
    // 라벨 자리를 계산하려고 눈금과 플롯 영역을 고정한다(오른쪽 = 끝 이름 자리). 강조 계열 값 라벨이 맥락 선에 걸리면
    // 아래로, 아래도 막히면 첫 점은 왼쪽으로 비킨다(backlog #4)
    const last = cats.length - 1;
    const LH = body.lineSpacing;
    const gap = 4;
    const sc = niceScale(series.flatMap((s) => s.values.map(Number)), { zero: 'auto' });
    const endTexts = series.map((s, i) => (i === hiI && showLabels ? `${s.name} ${formatValue(s.values[last], fmtOf(s))}` : s.name));
    const endW = endTexts.map((tx) => Math.ceil(lineWidth(tokens, 'body', tx)));
    const room = { top: (showLabels ? LH + gap : 0) + 8, bottom: cap.lineSpacing + 8, left: 8, right: Math.max(...endW) + gap + 8 };
    const plotW = size.w - room.left - room.right;
    const plotH = size.h - room.top - room.bottom;
    if (plotW < size.w * 0.45) warnings.push(`선 끝 계열 이름이 길어 플롯이 좁습니다(${Math.round(plotW)}pt) — 계열 이름을 줄이세요(DV-03)`);
    opts.valAxisMinVal = sc.min;
    opts.valAxisMaxVal = sc.max;
    opts.layout = { x: r6(room.left / size.w), y: r6(room.top / size.h), w: r6(plotW / size.w), h: r6(plotH / size.h) };
    const slot = plotW / cats.length;
    const X = (j) => room.left + slot * (j + 0.5);
    const Y = (v) => room.top + plotH * (1 - (v - sc.min) / (sc.max - sc.min || 1));
    const dotR = opts.lineDataSymbolSize / 2;
    // 맥락 선이 [x0, x1] 구간에서 지나는 y 범위(점 사이는 직선)
    const yAt = (se, x) => {
      const f = Math.max(0, Math.min(last, (x - room.left) / slot - 0.5));
      const j0 = Math.floor(f);
      const j1 = Math.min(last, j0 + 1);
      const a = Number(se.values[j0]);
      const b = Number(se.values[j1]);
      return Number.isFinite(a) && Number.isFinite(b) ? Y(a + (b - a) * (f - j0)) : null;
    };
    const others = series.filter((_, i) => i !== hiI);
    const blocked = (x0, x1, y0, y1) => others.some((se) => {
      const ys = [x0, x1, ...cats.map((_, j) => X(j)).filter((x) => x > x0 && x < x1)].map((x) => yAt(se, x)).filter((v) => v != null);
      return ys.length && Math.max(...ys) + dotR >= y0 - 2 && Math.min(...ys) - dotR <= y1 + 2;
    });
    const hs = series[hiI];
    const points = {};
    if (showLabels) {
      hs.values.forEach((raw, j) => {
        const v = Number(raw);
        if (j === last || !Number.isFinite(v)) return; // 끝 점은 「이름 값」 라벨이 맡는다
        const w = Math.ceil(lineWidth(tokens, 'body', formatValue(v, fmtOf(hs))));
        const x = X(j);
        const y = Y(v);
        if (!blocked(x - w / 2, x + w / 2, y - dotR - gap - LH, y - dotR - gap)) return; // 기본: 위
        if (y + dotR + gap + LH <= room.top + plotH && !blocked(x - w / 2, x + w / 2, y + dotR + gap, y + dotR + gap + LH)) points[j] = { pos: 'b' };
        else if (j === 0 && x - dotR - gap - w >= 0 && !blocked(x - dotR - gap - w, x - dotR - gap, y - LH / 2, y + LH / 2)) points[j] = { pos: 'l' };
        else warnings.push(`선 차트 「${hs.name}」 ${cats[j]} 값 라벨이 다른 선과 겹칩니다 — 강조 계열이나 범주를 바꾸세요(DV-03)`);
      });
    }
    // 끝 이름: 마지막 점 오른쪽, 서로 겹치면 위아래로 벌린다
    const want = series.map((se, i) => ({ i, y: Y(Number(se.values[last])) }));
    const ys = spread(want.filter((o) => Number.isFinite(o.y)), LH, LH / 2, size.h - room.bottom) || new Map();
    const ink2 = c('ink-2');
    series.forEach((se, i) => {
      const y0 = want[i].y;
      const p = plan[i];
      p.show = true;
      p.color = i === hiI ? ink : ink2;
      p.hide = cats.map((_, j) => j).filter((j) => j !== last && (i !== hiI || !showLabels));
      p.points = { ...(i === hiI ? points : {}), [last]: { pos: 'r', serName: true, val: i === hiI && showLabels } };
      const dy = ys.has(i) ? ys.get(i) - y0 : 0;
      if (Math.abs(dy) > 0.5) p.offsets = { [last]: { dx: 0, dy: r6(dy / size.h) } };
    });
    if (!showLabels) opts.showValue = true; // 끝 이름은 값 라벨 자리를 빌린다(값은 끔)
    return { type: 'line', data, options: opts, labelPlan: plan, warnings, legend: [] };
  }

  if (t === 'combo') {
    // 막대(왼쪽 축) + 선(오른쪽 보조축). 선 계열은 axis: secondary 또는 kind: line
    const lineIdx = series.findIndex((s) => s.axis === 'secondary' || s.kind === 'line');
    if (lineIdx < 0) throw new Error('combo 차트에는 axis: secondary인 선 계열이 하나 필요합니다');
    const bars = series.filter((_, i) => i !== lineIdx);
    const line = series[lineIdx];
    const lineColor = spec.highlight === NO_HIGHLIGHT ? c('ink-2') : accent;
    const fmtBars = spec.format || autoFormat(bars.map((s) => s.values));
    const fmtLine = line.format || autoFormat([line.values]);
    const sc = comboScales(bars.map((s) => s.values), line.values);
    if (sc.warning) warnings.push(sc.warning);
    // PowerPoint 함정: 보조 값 축을 지우면(c:delete=1) 보조 계열이 주 축 눈금으로 그려진다(library/tech-notes.md).
    // 두 값 축을 남겨 두고 눈금 라벨 · 축선 · 눈금만 숨긴다 — 값은 직접 라벨(DV-03)이 말한다.
    const hiddenAxis = { valAxisHidden: false, valAxisLabelPos: 'none', valAxisLineShow: false, valAxisMajorTickMark: 'none', valGridLine: { style: 'none' } };
    const axisRange = (r) => (r ? { valAxisMinVal: r.min, valAxisMaxVal: r.max } : {});
    const types = [
      {
        type: 'bar',
        data: bars.map((s) => ({ name: s.name, labels: cats, values: s.values })),
        options: { chartColors: bars.map((_, i) => ctx[i % ctx.length]), barGrouping: 'clustered', barGapWidthPct: 80, showValue: showLabels, dataLabelPosition: 'outEnd', dataLabelFormatCode: fmtBars },
      },
      {
        type: 'line',
        data: [{ name: line.name, labels: cats, values: line.values }],
        options: { chartColors: [lineColor], lineSize: tokens.fm.stroke.data, lineDataSymbol: 'circle', lineDataSymbolSize: 5, secondaryValAxis: true, secondaryCatAxis: true, showValue: showLabels, dataLabelPosition: 't', dataLabelFormatCode: fmtLine },
      },
    ];
    const opts = {
      ...common,
      showLegend: false,
      valAxes: [
        { ...hiddenAxis, ...axisRange(sc.primary) },
        { ...hiddenAxis, ...axisRange(sc.secondary) },
      ],
      catAxes: [{ catAxisTitle: '' }, { catAxisHidden: true }],
    };
    const plan = [...bars.map(() => ({ show: showLabels, color: ink })), { show: showLabels, color: ink }];
    const legend = [...bars.map((s, i) => ({ name: s.name, color: ctx[i % ctx.length], kind: 'box' })), { name: line.name, color: lineColor, kind: 'line' }];
    return { type: types, data: null, options: opts, labelPlan: plan, warnings, legend };
  }

  // doughnut: 조각 2–3개만(DV-15). OOXML 도넛은 바깥 라벨이 없어 라벨을 끄고 범례 이름에 값을 붙인다.
  if (series.length !== 1) throw new Error('doughnut은 계열 하나만 받습니다');
  const maxSlices = tokens.fm.chart['doughnut-max-slices'];
  if (cats.length > maxSlices) warnings.push(`도넛 조각 ${cats.length}개 > ${maxSlices} — 구성은 stacked-100, 조각이 5개 이상이면 treemap으로(DV-15)`);
  const hi = indexOf(cats, spec.highlight, 0);
  const s = series[0];
  const total = s.values.reduce((a, b) => a + b, 0);
  // 범례 이름에 비중 — 계열 · 차트 형식의 소수 자릿수를 따른다(제목 · 본문 숫자와 같게). 앞의 빈칸 둘은 범례 표식과 글자 사이(DS-35 — 네이티브 범례는 간격을 정할 수 없음)
  const digits = ((s.format || spec.format || '').split('.')[1] || '').replace(/[^0#]/g, '').length;
  const named = cats.map((name, i) => `  ${name} ${((s.values[i] / total) * 100).toFixed(digits)}%`);
  const opts = {
    ...common,
    holeSize: 72,
    firstSliceAng: 0,
    chartColors: cats.map((_, i) => toneAt(i, hi, accent, ctx)),
    showValue: false,
    showPercent: false,
    showLegend: true,
    legendPos: 'r',
    legendFontSize: body.size,
    legendColor: ink,
  };
  return {
    type: 'doughnut',
    data: [{ name: s.name, labels: named, values: s.values }],
    options: opts,
    labelPlan: [{ show: false, color: ink }],
    warnings,
    center: { share: Math.round((s.values[Math.max(hi, 0)] / total) * 100), label: cats[Math.max(hi, 0)] },
  };
}
