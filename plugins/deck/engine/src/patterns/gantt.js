// 간트(gantt) — 일정 막대. 왼쪽 이름 칸 + 오른쪽 날짜 축(주 · 일 눈금). 막대는 맥락 색, 강조 막대 · 이정표 하나만 강조색.
// 장 하나를 채우는 gantt 패턴과 panels의 gantt 칸이 같은 drawGantt를 쓴다. 값은 디자인 값(design/base.yaml) gantt.
import { text } from './common.js';
import { lineWidth } from '../text.js';

const DAY = 86400000;
const dateSchema = { type: ['string', 'object'] }; // js-yaml은 따옴표 없는 2027-04-05를 Date로 읽는다

export const GANTT_SCHEMA = {
  type: 'object',
  required: ['start', 'rows'],
  additionalProperties: false,
  properties: {
    start: dateSchema,
    end: dateSchema,
    scale: { enum: ['week', 'day'] },
    highlight: { type: 'string' },
    rows: {
      type: 'array', minItems: 1, maxItems: 16,
      items: {
        type: 'object', required: ['label'], additionalProperties: false,
        properties: { label: { type: 'string' }, start: dateSchema, end: dateSchema, at: dateSchema, group: { type: 'string' }, note: { type: 'string' } },
      },
    },
  },
};

/** 날짜 → UTC 자정 ms. 'YYYY-MM-DD' 글자 또는 Date */
export function toDay(v) {
  if (v instanceof Date) return Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate());
  const m = String(v ?? '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}
const md = (t) => {
  const d = new Date(t);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
};

/**
 * 간트 그리기. g = 스펙, A = { x, y, w, h, bottom } — 강조색 자리 수는 빌드가 장 단위로 센다(DS-01)
 * 반환 요소 배열
 */
export function drawGantt(ctx, sid, g, A) {
  const { tokens, grid } = ctx;
  const G = tokens.fm.gantt;
  const pick = (v) => (v && typeof v === 'object' ? v[tokens.mode] : v);
  const base = tokens.fm.spacing.base;
  const id = `${sid}.gantt`;
  const els = [];
  const tasks = g.rows;
  if (tasks.length > G['max-rows']) ctx.issue('error', id, `간트 ${tasks.length}행 > ${G['max-rows']}행${tokens.density === 'dense' ? '' : '(조밀 모드 14행)'} — 묶거나 나눕니다`, 'SPEC');
  const start = toDay(g.start);
  if (Number.isNaN(start)) {
    ctx.issue('error', id, `start 날짜 형식 — YYYY-MM-DD: ${g.start}`, 'SPEC');
    return els;
  }
  const days = [];
  for (const r of tasks) {
    for (const k of ['start', 'end', 'at']) {
      if (r[k] == null) continue;
      const t = toDay(r[k]);
      if (Number.isNaN(t)) ctx.issue('error', id, `${r.label}: ${k} 날짜 형식 — YYYY-MM-DD`, 'SPEC');
      else days.push(t);
    }
    if (r.at == null && (r.start == null || r.end == null)) ctx.issue('error', id, `${r.label}: 막대는 start · end, 이정표는 at`, 'SPEC');
  }
  const end = g.end != null ? toDay(g.end) : Math.max(start, ...days);
  if (days.some((t) => t < start || t > end)) ctx.issue('error', id, '막대 · 이정표 날짜가 start–end 밖에 있습니다', 'SPEC');
  if (g.highlight && !tasks.some((r) => r.label === g.highlight)) ctx.issue('warn', id, `highlight 「${g.highlight}」인 행이 없습니다`, 'DV-02');
  // 행: 묶음(group)이 바뀌면 묶음 이름 줄을 먼저
  const lines = [];
  let lastGroup = null;
  for (const r of tasks) {
    if (r.group && r.group !== lastGroup) lines.push({ group: r.group });
    lastGroup = r.group || lastGroup;
    lines.push({ task: r });
  }
  const cap = tokens.style('caption');
  const body = tokens.style('body');
  const headH = cap.lineSpacing + 2 * base;
  const rowMax = body.lineSpacing * 2;
  const rowH = Math.min(rowMax, (A.h - headH) / lines.length);
  const role = rowH >= body.lineSpacing + base ? 'body' : 'caption';
  const ls = tokens.style(role).lineSpacing;
  if (rowH < Math.max(ls, pick(G['bar-h']) + base)) {
    ctx.issue('error', id, `간트 행 높이 ${rowH.toFixed(1)}pt — 행 ${lines.length}개가 자리(${A.h.toFixed(0)}pt)에 들어가지 않습니다`, 'DS-40');
  }
  const labelW = Math.min(grid.span(0, G['label-cols']).w, A.w * G['label-max']);
  const x0 = A.x + labelW + tokens.fm.table['col-gap'];
  const x1 = A.x + A.w;
  const span = end + DAY - start;
  const X = (t) => x0 + ((t - start) / span) * (x1 - x0);
  // 눈금: 주(start부터 7일 간격) · 일
  const step = (g.scale || 'week') === 'day' ? DAY : 7 * DAY;
  const ticks = [];
  for (let t = start; t <= end; t += step) ticks.push(t);
  const tickW = (x1 - x0) / ticks.length;
  const tickLabelW = Math.max(...ticks.map((t) => lineWidth(tokens, 'caption', md(t))));
  const every = Math.max(1, Math.ceil((tickLabelW + base) / ((step / span) * (x1 - x0))));
  const top = A.y + headH;
  const bottom = top + rowH * lines.length;
  ticks.forEach((t, k) => {
    const x = X(t);
    // 눈금 글: 자리가 모자라면 건너뛴다(every) · 오른쪽 끝을 넘지 않게
    const lw = Math.min(Math.max(tickW * every, tickLabelW + base), x1 - x);
    if (k % every === 0 && lw >= tickLabelW) els.push(text(ctx, `${id}.tick${k + 1}`, 'caption', { x, y: A.y, w: lw }, [md(t)], { maxLines: 1 }));
    els.push({ kind: 'line', id: `${id}.grid${k + 1}`, x1: x, y1: top, x2: x, y2: bottom, color: G.grid, width: tokens.fm.stroke.hairline });
  });
  els.push({ kind: 'line', id: `${id}.head`, x1: A.x, y1: top, x2: x1, y2: top, color: tokens.fm.table['head-rule'], width: tokens.fm.stroke.rule });
  const barH = pick(G['bar-h']);
  const ms = G.milestone;
  lines.forEach((ln, k) => {
    const y = top + k * rowH;
    const mid = y + rowH / 2;
    const rid = `${id}.row${k + 1}`;
    if (ln.group) {
      els.push(text(ctx, `${rid}.group`, role, { x: A.x, y: mid - ls / 2, w: labelW }, [ln.group], { maxLines: 1, weight: tokens.fm.weights.strong, color: 'ink', srcSame: true }));
      return;
    }
    const r = ln.task;
    const hi = g.highlight === r.label;
    const indent = r.group ? 2 * base : 0;
    els.push(text(ctx, `${rid}.label`, role, { x: A.x + indent, y: mid - ls / 2, w: labelW - indent }, [r.label], { maxLines: 1, color: hi ? 'ink' : undefined, weight: hi ? tokens.fm.weights.strong : undefined }));
    let noteX;
    if (r.at != null) {
      const cx = Math.min(x1 - ms / 2, Math.max(x0 + ms / 2, X(toDay(r.at) + DAY / 2))); // 축 끝 날짜여도 마름모가 축 안에
      const d = `M ${ms / 2} 0 L ${ms} ${ms / 2} L ${ms / 2} ${ms} L 0 ${ms / 2} Z`;
      els.push({ kind: 'path', id: `${rid}.milestone`, x: cx - ms / 2, y: mid - ms / 2, w: ms, h: ms, d, fill: hi ? G.highlight : 'ink-2' });
      const label = `${md(toDay(r.at))}${r.note ? ` ${r.note}` : ''}`;
      const wt = hi ? tokens.fm.weights.strong : undefined;
      const lw = lineWidth(tokens, 'caption', label, wt) + cap.size;
      // 날짜 글은 마름모 오른쪽, 자리가 없으면 왼쪽(오른쪽 정렬)
      const right = cx + ms / 2 + base + lw <= x1 + 0.5;
      const lx = right ? cx + ms / 2 + base : cx - ms / 2 - base - lw;
      els.push(text(ctx, `${rid}.date`, 'caption', { x: lx, y: mid - cap.lineSpacing / 2, w: lw }, [label], { maxLines: 1, color: hi ? 'accent' : undefined, weight: wt, align: right ? 'left' : 'right' }));
      return;
    }
    const bx = X(toDay(r.start));
    const bw = Math.max(G['bar-min'], X(toDay(r.end) + DAY) - bx);
    els.push({ kind: 'rect', id: `${rid}.bar`, x: bx, y: mid - barH / 2, w: bw, h: barH, fill: hi ? G.highlight : G.bar });
    noteX = bx + bw + base;
    if (r.note) {
      const nw = lineWidth(tokens, 'caption', r.note) + cap.size;
      // 막대 오른쪽에 자리가 없으면 막대 왼쪽에
      const nx = noteX + nw <= x1 ? noteX : Math.max(x0, bx - base - nw);
      els.push(text(ctx, `${rid}.note`, 'caption', { x: nx, y: mid - cap.lineSpacing / 2, w: nw }, [r.note], { maxLines: 1 }));
    }
  });
  // dv: 데이터 표시 — 결정 시점 강조는 강조 예산(DS-01)에서 뺀다
  return els.map((e) => ({ ...e, dv: true }));
}

export const gantt = {
  name: 'gantt',
  chrome: true,
  summary: '간트: 왼쪽 일 이름 + 날짜 축 위 막대(start–end) · 이정표(at, 마름모). 묶음(group) 줄, 강조 막대 · 이정표 하나',
  budget: [
    'rows: 10행 이하(조밀 14) — 묶음 이름 줄은 따로 셈',
    'start · end: YYYY-MM-DD(따옴표) · scale: week(기본, start부터 7일 눈금) | day',
    '막대 { label, start, end, group?, note? } · 이정표 { label, at, note? } — note는 막대 오른쪽 caption',
    'highlight: 강조할 행 이름(Go-live 같은 결정 시점) — 강조색은 이것 하나',
    'label: 이름 칸(3단 폭) 한 줄',
  ],
  schema: { required: ['gantt'], properties: { gantt: GANTT_SCHEMA } },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    return drawGantt(ctx, s.id, s.gantt, a);
  },
};
