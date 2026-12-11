// 빌드한 장의 배치를 글로 — `deck layout [장 ID…]`. 그림 없이 줄바꿈 · 빈 자리 · 속 빈 면을 본다(layout.json을 직접 읽지 않게).
const n = (v) => Math.round(v);
const inside = (a, b) => a[0] >= b[0] - 1 && a[1] >= b[1] - 1 && a[0] + a[2] <= b[0] + b[2] + 1 && a[1] + a[3] <= b[1] + b[3] + 1;
const boxText = (b) => `${n(b[0])},${n(b[1])} ${n(b[2])}×${n(b[3])}`;
const FILL = { accent: '강조 면', 'accent-soft': '옅은 강조 면', surface: '흰 면' };

/** 글 하나 — 줄바꿈 자리를 「 / 」로 */
const textOf = (e) => (e.predicted || []).map((p) => p.join(' / ')).join(' ¶ ') || (e.text || []).join(' ¶ ');

/** 장 하나 → 줄 목록. 면 안의 글은 면 아래에 묶고, 면마다 글이 차지한 높이 비율을 적는다 */
export function slideView(s) {
  const out = [];
  const els = s.elements.filter((e) => e.box);
  const texts = els.filter((e) => e.kind === 'text');
  const faces = els.filter((e) => e.kind === 'rect' && texts.some((t) => inside(t.content || t.box, e.box)));
  const used = new Set();
  const row = (e) => `${textOf(e)}${e.lines > 1 ? ` (${e.lines}줄)` : ''}`;
  const blocks = [];
  for (const f of faces) {
    const mine = texts.filter((t) => !used.has(t) && inside(t.content || t.box, f.box));
    mine.forEach((t) => used.add(t));
    const c = mine.map((t) => t.content || t.box);
    const full = c.length ? (Math.max(...c.map((b) => b[1] + b[3])) - Math.min(...c.map((b) => b[1]))) / f.box[3] : 0;
    // 숫자와 단위는 한 줄로 — 「740 만 원」
    const rows = [];
    for (const t of mine) {
      if (/\.unit$/.test(t.id) && rows.length) rows[rows.length - 1] += ` ${row(t)}`;
      else rows.push(row(t));
    }
    if (mine.length) blocks.push({ y: f.box[1], x: f.box[0], line: `${boxText(f.box)} ${FILL[f.fill] || f.fill || '면'} · 글 높이 ${Math.round(full * 100)}%`, sub: rows });
  }
  for (const e of els) {
    if (e.kind === 'text' && !used.has(e)) blocks.push({ y: e.box[1], x: e.box[0], line: `${boxText(e.content || e.box)} 글 ${row(e)}`, sub: [] });
    if (['chart', 'table', 'image'].includes(e.kind)) {
      const c = e.chart;
      const what = e.kind === 'chart' ? `차트 ${c?.type || ''}${c?.highlight ? ` · 강조 ${c.highlight}` : ''}` : e.kind === 'table' ? '표' : '그림';
      blocks.push({ y: e.box[1], x: e.box[0], line: `${boxText(e.box)} ${what}`, sub: [] });
    }
  }
  blocks.sort((a, b) => a.y - b.y || a.x - b.x);
  for (const b of blocks) {
    out.push(`  ${b.line}`);
    for (const t of b.sub) out.push(`      ${t}`);
  }
  return out;
}

/** layout.json → 출력 글. ids를 주면 그 장만 */
export function layoutView(layout, ids = []) {
  const want = layout.slides.filter((s) => !ids.length || ids.includes(s.id));
  const unknown = ids.filter((id) => !layout.slides.some((s) => s.id === id));
  if (unknown.length) throw new Error(`없는 장: ${unknown.join(', ')} — 있는 장: ${layout.slides.map((s) => s.id).join(' ')}`);
  const lines = [`장 ${layout.canvas.map(n).join('×')}pt · 칸은 「왼쪽,위 폭×높이」 · 줄바꿈 자리는 「 / 」`];
  for (const s of want) lines.push('', `## ${s.id} ${s.pattern}`, ...slideView(s));
  return lines.join('\n');
}
