// PowerPoint에서 고친 파일 되읽기 — 우리가 만든 판(base)과 사용자가 고친 파일을 견줘 바뀐 것을 원본(deck.yaml)으로 돌려보낸다.
//
// 바뀐 것은 셋으로 나눈다
//   auto   원본 칸에 그대로 옮길 수 있는 것 — 글 · 표 칸 · 차트 값과 이름 · 발표자 노트 · 그림 · 장 순서 · 뺀 장 → 화면 연산(edit.js)으로 옮긴다
//   ask    옮길 곳은 알지만 판단이 필요한 것 — 출처가 있는 숫자 · 문단을 합치거나 나눈 글 · 엔진이 지어 그린 글 · 복제한 장 → 피드백으로
//   manual 원본에 옮길 칸이 없는 것 — 자리 · 크기 · 서식 · 새 개체 · 지운 개체 · 새 장 → 사용자가 고른다(틀에 맞게 다시 / 그 파일을 최종본으로 / 버림)
//
// 견주는 법: 개체 이름(sNN.…)으로 장과 개체를 맞추고(PowerPoint가 다시 저장해도 이름은 남는다), 글은 문단끼리.
// 어느 칸인지는 지금 deck.yaml을 메모리에서 다시 구성해 얻는다(srcmap.js) — 그 판의 글이 지금 원본 값과 같을 때만 자동으로 옮긴다(그사이 바뀐 칸은 ask).
// PowerPoint가 스스로 바꾸는 것은 바뀐 것으로 치지 않는다: 표 높이(다시 저장하면 글에 맞춰 늘어남) · 2pt 이하 자리 차이 · 글자 언어 표시 · 쪽 번호(장을 빼면 다시 매겨짐).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { openPptx, readDeck, shapeText } from './pptx-read.js';
import { compose } from './build.js';
import { getAt } from './srcmap.js';
import { applyEditReview, editItems, LOCK_TEXT, opsSummary, runOps } from './edit.js';
import { feedbackAdd } from './progress.js';

const SLIDE_OF = /^(s\d{2,3}[a-z]?)\./;
const TOL = 2; // pt — 이보다 작은 자리 차이는 PowerPoint의 반올림으로 본다
const FOOT = /\[\^[^\]]+\]/g;
const plain = (v) => String(v ?? '').replace(FOOT, '').replace(/\*\*/g, '');
const norm = (t) => String(t ?? '').replace(/[ ​\u000b]/g, ' ').replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
/** 문단의 본문 글 — 출처 번호(위첨자)와 PowerPoint가 스스로 채우는 칸(쪽 번호 · 날짜)은 뺀다 */
const paraText = (p) => norm((p.runs || []).filter((r) => !r.sup && r.field == null).map((r) => r.text).join(''));
const trimParas = (paras) => {
  const out = [...(paras || [])];
  while (out.length > 1 && !paraText(out.at(-1))) out.pop();
  return out;
};
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
const specFile = (dir) => path.join(dir, '03_spec', 'deck.yaml');
const sameValue = (raw, shown) => norm(plain(raw)) === shown || (typeof raw === 'number' && shown !== '' && Number(shown.replace(/,/g, '')) === raw);
const short = (t, n = 60) => (norm(t).length > n ? `${norm(t).slice(0, n)}…` : norm(t));
const SHAPE = { pic: '그림', table: '표', chart: '차트', text: '글 상자', shape: '도형', line: '선', group: '묶음' };
/** 그 개체를 사람이 알아볼 이름 — 글 앞머리, 글이 없으면 종류 */
const whatOf = (sh) => short(shapeText(sh), 30) || SHAPE[sh.kind] || '도형';

const slideIdOf = (sl) => {
  const count = new Map();
  for (const sh of sl.shapes) {
    const m = SLIDE_OF.exec(sh.name || '');
    if (m) count.set(m[1], (count.get(m[1]) || 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
};
const runSig = (r) => JSON.stringify([r.font || '', r.size || 0, r.color || '', !!r.bold, !!r.italic]);
const sigs = (sh) => new Set((sh.paras || []).flatMap((p) => p.runs.filter((r) => !r.sup && r.text.trim()).map(runSig)));
function formatSay(b, e) {
  const had = [...sigs(b)].map((x) => JSON.parse(x));
  const fresh = [...sigs(e)].filter((x) => !sigs(b).has(x)).map((x) => JSON.parse(x));
  const out = new Set();
  for (const [font, size, color, bold, italic] of fresh) {
    if (font && !had.some((h) => h[0] === font)) out.add(`서체 ${font}`);
    if (size && !had.some((h) => h[1] === size)) out.add(`크기 ${size}pt`);
    if (color && !had.some((h) => h[2] === color)) out.add(`색 ${color}`);
    if (bold && !had.some((h) => h[3])) out.add('굵게');
    if (italic && !had.some((h) => h[4])) out.add('기울임');
  }
  if ((b.fill || '') !== (e.fill || '')) out.add(`채우기 ${e.fill || '없음'}`);
  return [...out];
}

/**
 * 두 PPTX(readDeck 결과)를 견준다 — 순수 함수.
 * ctx = { spec(지금 deck.yaml 객체), els: Map(요소 이름 → { kind, src }), images: Map(요소 이름 → 그림 칸 경로), media: { base: (part) → 지문, edited: (part) → 지문 } }
 * 반환 changes: [{ level, kind, slide, no, el?, path?, before?, after?, reason?, op?, media? }]
 */
export function comparePptx(base, edited, ctx) {
  const changes = [];
  const push = (c) => changes.push(c);
  const slideOf = (id) => (ctx.spec?.slides || []).find((s) => s.id === id);
  const baseById = new Map();
  for (const sl of base.slides) {
    const id = slideIdOf(sl);
    if (id && !baseById.has(id)) baseById.set(id, sl);
  }
  const seen = new Set();
  const seq = [];
  for (const sl of edited.slides) {
    const id = slideIdOf(sl);
    const texts = sl.shapes.map(shapeText).map(norm).filter(Boolean);
    if (!id || !baseById.has(id)) {
      push({ level: 'manual', kind: 'new-slide', slide: '', no: sl.n, after: texts.slice(0, 12).join(' / '), reason: 'PowerPoint에서 새로 만든 장입니다 — 맞는 틀로 다시 만들어야 덱에 남습니다' });
      continue;
    }
    if (seen.has(id)) {
      push({ level: 'ask', kind: 'copy-slide', slide: id, no: sl.n, after: texts.slice(0, 12).join(' / '), reason: `${id} 장을 복제해 고친 장입니다 — 같은 틀로 장을 하나 더 만들어 옮깁니다` });
      continue;
    }
    seen.add(id);
    seq.push(id);
    compareSlide(baseById.get(id), sl, id);
  }
  // 뺀 장 · 순서 — 지금 원본에 그 장이 있을 때만
  const now = (ctx.spec?.slides || []).map((s) => s.id);
  const gone = [...baseById.keys()].filter((id) => !seen.has(id) && now.includes(id));
  for (const id of gone) push({ level: 'auto', kind: 'remove', slide: id, no: baseById.get(id).n, before: short(plain(slideOf(id)?.title ?? '')), op: { op: 'remove', slide: id } });
  const baseSeq = [...baseById.keys()].filter((id) => seen.has(id));
  if (seq.join() !== baseSeq.join()) {
    const left = now.filter((id) => !gone.includes(id));
    const isWhole = left.length === seq.length && left.every((id) => seq.includes(id));
    push(isWhole
      ? { level: 'auto', kind: 'order', slide: '', no: 0, before: baseSeq.join(' '), after: seq.join(' '), op: { op: 'order', ids: seq } }
      : { level: 'ask', kind: 'order', slide: '', no: 0, before: baseSeq.join(' '), after: seq.join(' '), reason: '장 순서를 바꿨는데, 그 판 뒤에 원본에 장이 더해지거나 빠져 그대로 옮길 수 없습니다' });
  }
  return changes;

  function compareSlide(b, e, id) {
    const s = slideOf(id);
    const no = e.n;
    const at = { slide: id, no };
    const byName = new Map();
    for (const sh of e.shapes) byName.set(sh.name, [...(byName.get(sh.name) || []), sh]);
    const used = new Set();
    for (const sh of b.shapes) {
      if (used.has(sh.name)) continue; // 같은 이름이 둘이면(없어야 함) 첫 개체만 본다
      used.add(sh.name);
      const [hit, ...copies] = byName.get(sh.name) || [];
      if (!hit) {
        push({ ...at, level: 'manual', kind: 'deleted', el: sh.name, before: short(shapeText(sh)) || sh.kind, reason: '개체를 지웠습니다' });
        continue;
      }
      for (const c of copies) push({ ...at, level: 'manual', kind: 'added', el: c.name, after: short(shapeText(c)) || c.kind, reason: '개체를 복사해 더했습니다' });
      compareShape(sh, hit, s, at);
    }
    for (const sh of e.shapes) if (!b.shapes.some((x) => x.name === sh.name)) push({ ...at, level: 'manual', kind: 'added', el: sh.name, after: short(shapeText(sh)) || (sh.kind === 'pic' ? '그림' : sh.kind), reason: '새 개체를 더했습니다' });
    // 발표자 노트
    if (norm(b.notes) !== norm(e.notes)) {
      const raw = s?.notes;
      if (s && sameValue(raw ?? '', norm(b.notes))) push({ ...at, level: 'auto', kind: 'notes', path: 'notes', before: short(b.notes), after: short(e.notes), op: { op: 'text', slide: id, path: 'notes', value: String(e.notes || '').trim(), ...(raw != null ? { was: String(raw) } : {}) } });
      else push({ ...at, level: 'ask', kind: 'notes', before: short(b.notes), after: short(e.notes, 400), reason: '발표자 노트를 고쳤는데 그 판 뒤에 원본의 노트가 바뀌었습니다' });
    }
  }

  function textChange(at, s, el, p, before, after) {
    const first = Array.isArray(p) ? p[0] : p;
    const raw = first ? getAt(s, first) : undefined;
    if (!s || !first || raw == null || typeof raw === 'object') return push({ ...at, level: 'ask', kind: 'text', el, before: short(before), after: short(after, 300), reason: '엔진이 지어 그린 글(출처 줄 · 단위 · 번호 따위)이라 원본에 그대로 옮길 칸이 없습니다' });
    if (!sameValue(raw, before)) return push({ ...at, level: 'ask', kind: 'text', el, path: first, before: short(before), after: short(after, 300), reason: '그 판 뒤에 원본의 이 글이 바뀌었습니다 — 어느 쪽을 쓸지 정해야 합니다' });
    push({ ...at, level: 'auto', kind: 'text', el, path: first, before: short(before), after: short(after, 300), op: { op: 'text', slide: s.id, path: first, value: after, was: String(raw), ...(Array.isArray(p) && p.length > 1 ? { also: p.slice(1) } : {}) } });
  }

  function compareShape(b, e, s, at) {
    const el = b.name;
    const info = ctx.els.get(el);
    if (b.box && e.box) {
      const d = b.box.map((v, k) => Math.abs(v - e.box[k]));
      if (b.kind === 'table') d[3] = 0; // PowerPoint가 다시 저장하며 표 높이를 글에 맞춘다
      if (Math.max(...d) > TOL) push({ ...at, level: 'manual', kind: 'move', el, what: whatOf(b), before: b.box.map(Math.round).join(', '), after: e.box.map(Math.round).join(', '), reason: d[2] > TOL || d[3] > TOL ? '크기를 바꿨습니다' : '자리를 옮겼습니다' });
    }
    if (b.paras && e.paras) {
      const [bp, ep] = [trimParas(b.paras), trimParas(e.paras)];
      const src = Array.isArray(info?.src) ? info.src : [];
      if (bp.length === ep.length) {
        bp.forEach((p, i) => {
          const [before, after] = [paraText(p), paraText(ep[i])];
          if (before !== after) textChange(at, s, el, src[i], before, after);
        });
      } else if (bp.map(paraText).join('\n') !== ep.map(paraText).join('\n')) {
        push({ ...at, level: 'ask', kind: 'text', el, before: short(bp.map(paraText).join(' / '), 200), after: short(ep.map(paraText).join(' / '), 400), reason: '문단을 더하거나 합쳤습니다 — 이 틀의 칸 수에 맞게 다시 적어야 합니다' });
      }
      const fmt = formatSay(b, e);
      if (fmt.length) push({ ...at, level: 'manual', kind: 'format', el, what: whatOf(b), before: short(shapeText(b), 30), after: fmt.join(' · '), reason: '서식을 바꿨습니다 — 디자인 값은 덱 전체 규칙에서 옵니다' });
    } else if (b.kind !== e.kind) {
      push({ ...at, level: 'manual', kind: 'format', el, what: whatOf(b), before: b.kind, after: e.kind, reason: '개체 종류가 바뀌었습니다' });
    } else if ((b.fill || '') !== (e.fill || '')) {
      push({ ...at, level: 'manual', kind: 'format', el, what: whatOf(b), before: b.fill || '없음', after: `채우기 ${e.fill || '없음'}`, reason: '서식을 바꿨습니다 — 디자인 값은 덱 전체 규칙에서 옵니다' });
    }
    if (b.kind === 'table' && e.kind === 'table') {
      const same = b.rows.length === e.rows.length && b.rows.every((r, i) => r.cells.length === e.rows[i].cells.length);
      if (!same) push({ ...at, level: 'ask', kind: 'table', el, before: `${b.rows.length}행`, after: short(shapeText(e), 400), reason: '표의 행 · 열을 더하거나 뺐습니다' });
      else b.rows.forEach((r, ri) => r.cells.forEach((c, ci) => {
        const [before, after] = [norm(c.text), norm(e.rows[ri].cells[ci].text)];
        if (before !== after) textChange(at, s, el, info?.src?.cells?.[ri]?.[ci], before, after);
      }));
    }
    if (b.kind === 'chart' && e.kind === 'chart') compareChart(base.charts[b.part], edited.charts[e.part], s, at, el, info?.src?.chart);
    if (b.kind === 'pic' && e.kind === 'pic' && ctx.media && ctx.media.base(b.media) !== ctx.media.edited(e.media)) {
      const p = ctx.images.get(el);
      if (p && s) push({ ...at, level: 'auto', kind: 'image', el, path: p, before: path.basename(String(getAt(s, p) || '')), after: '바꾼 그림', media: e.media, op: { op: 'image', slide: s.id, path: p, value: '' } });
      else push({ ...at, level: 'manual', kind: 'image', el, after: '바꾼 그림', reason: '그림을 바꿨는데 원본에서 그 그림 칸을 찾지 못했습니다' });
    }
  }

  function compareChart(b, e, s, at, el, chartPath) {
    if (!b || !e) return;
    const dump = (c) => c.series.map((x) => `${x.name}: ${(x.values || x.y || []).join(', ')}`).join(' / ');
    if (JSON.stringify(b.series) === JSON.stringify(e.series)) return;
    const c = s && chartPath != null ? getAt(s, chartPath) : null;
    const whole = (reason) => push({ ...at, level: 'ask', kind: 'chart', el, before: short(dump(b), 200), after: short(dump(e), 400), reason });
    const sameShape = b.series.length === e.series.length && b.series.every((x, j) => (x.values || []).length === (e.series[j].values || []).length && (x.cats || []).length === (e.series[j].cats || []).length);
    if (!sameShape || b.series.some((x) => !x.values)) return whole('차트의 계열 · 범주 수를 바꿨습니다 — 원본의 차트 칸을 다시 적어야 합니다');
    if (!c || !Array.isArray(c.categories) || !Array.isArray(c.series)) return whole('이 차트는 값이 원본 칸과 한 칸씩 맞지 않습니다');
    const uniq = (list, want) => {
      const hits = list.map((v, k) => (norm(plain(v)) === norm(want) ? k : -1)).filter((k) => k >= 0);
      return hits.length === 1 ? hits[0] : -1;
    };
    const catAt = (b.series[0].cats || []).map((name) => uniq(c.categories, name));
    const cell = (p, before, after) => {
      const raw = getAt(s, p);
      if (raw == null || !sameValue(raw, norm(before))) return push({ ...at, level: 'ask', kind: 'chart', el, path: p, before: String(before), after: String(after), reason: '그린 값이 원본 칸의 값과 달라(엔진이 계산해 그린 값) 그대로 옮길 수 없습니다' });
      push({ ...at, level: 'auto', kind: 'chart', el, path: p, before: String(before), after: String(after), op: { op: 'text', slide: s.id, path: p, value: String(after), was: String(raw) } });
    };
    // 범주 이름 — 계열이 같이 쓰므로 첫 계열에서만
    (b.series[0].cats || []).forEach((name, i) => {
      const after = e.series[0].cats[i];
      if (norm(name) === norm(after)) return;
      if (catAt[i] < 0) return push({ ...at, level: 'ask', kind: 'chart', el, before: name, after, reason: '범주 이름을 고쳤는데 원본에서 그 범주를 찾지 못했습니다' });
      cell(`${chartPath}.categories[${catAt[i]}]`, name, after);
    });
    b.series.forEach((x, j) => {
      const y = e.series[j];
      const k = c.series.length === 1 && b.series.length === 1 ? 0 : uniq(c.series.map((q) => q?.name ?? ''), x.name);
      const changed = x.name !== y.name || x.values.some((v, i) => v !== y.values[i]);
      if (!changed) return;
      if (k < 0) return push({ ...at, level: 'ask', kind: 'chart', el, before: `${x.name}: ${x.values.join(', ')}`, after: `${y.name}: ${y.values.join(', ')}`, reason: '엔진이 그리려고 만든 계열(폭포 차트의 받침 따위)이거나 원본에서 찾지 못한 계열입니다' });
      if (norm(x.name) !== norm(y.name) && c.series[k]?.name != null) cell(`${chartPath}.series[${k}].name`, x.name, y.name);
      x.values.forEach((v, i) => {
        if (v === y.values[i]) return;
        if (catAt[i] < 0) return push({ ...at, level: 'ask', kind: 'chart', el, before: `${x.cats?.[i] ?? i + 1}: ${v}`, after: String(y.values[i]), reason: '값을 고쳤는데 원본에서 그 범주를 찾지 못했습니다' });
        cell(`${chartPath}.series[${k}].values[${catAt[i]}]`, v, y.values[i] ?? '');
      });
    });
  }
}

// ── 어느 판을 고친 파일인가 ────────────────────────────
const versionsOf = (deck) => {
  const out = path.join(deck, '04_out');
  const vs = fs.existsSync(out) ? fs.readdirSync(out).filter((v) => /^v\d+$/.test(v)).sort((a, b) => Number(b.slice(1)) - Number(a.slice(1))) : [];
  return [...vs, 'work'].filter((v) => fs.existsSync(path.join(out, v, 'deck.pptx')));
};
/** 고친 파일의 판 표식(deck.build)과 같은 판 — 없으면 null. want를 주면 그 판 */
export function findBase(deck, props, want = '') {
  const vs = versionsOf(deck);
  if (want) {
    const v = want === 'work' || String(want).startsWith('v') ? String(want) : `v${want}`;
    if (!vs.includes(v)) throw new Error(`${v} 판이 없습니다(있는 판: ${vs.join(' · ') || '없음'})`);
    return v;
  }
  const built = props?.['deck.build'];
  if (!built) return null;
  for (const v of vs) {
    try {
      if (JSON.parse(fs.readFileSync(path.join(deck, '04_out', v, 'layout.json'), 'utf8')).built === built) return v;
    } catch {}
  }
  return null;
}

const COUNT = { auto: '바로 옮길 수 있는 것', ask: '확인이 필요한 것', manual: '원본에 옮길 칸이 없는 것' };
const KIND = { text: '글', chart: '차트', table: '표', notes: '발표자 노트', image: '그림', order: '장 순서', remove: '뺀 장', move: '자리 · 크기', format: '서식', added: '새 개체', deleted: '지운 개체', 'new-slide': '새 장', 'copy-slide': '복제한 장' };
const q = (t) => `「${t}」`;
/** 바뀐 것 하나를 작업 화면에 보일 한 줄로 — 장 이름표 · 좌표 없이 쉬운 말로(명령 출력은 line) */
export function importLine(c) {
  const at = c.no ? `${c.no}장` : '';
  const why = c.level === 'ask' && c.reason ? ` — ${c.reason}` : '';
  switch (c.kind) {
    case 'move':
      return `${at} ${q(c.what)} — ${c.reason}`;
    case 'format':
      return `${at} ${q(c.what)} — 모양을 바꿨습니다(${c.after})`;
    case 'added':
      return `${at}에 새로 넣은 것 ${q(c.after)}`;
    case 'deleted':
      return `${at}에서 지운 것 ${q(c.before)}`;
    case 'order':
      return `장 순서를 바꿨습니다${why}`;
    case 'remove':
      return `${at}을 뺐습니다 ${q(c.before)}`;
    case 'new-slide':
      return `새로 만든 장(${c.no}번째) ${q(c.after)}`;
    case 'copy-slide':
      return `복제해 고친 장(${c.no}번째) ${q(c.after)}`;
    case 'image':
      return `${at} 그림을 바꿨습니다${c.level === 'manual' ? ` — ${c.reason}` : ''}`;
    default:
      return `${at} ${KIND[c.kind] || c.kind} ${c.before != null && c.after != null ? `${q(c.before)} → ${q(c.after)}` : q(c.after ?? c.before ?? '')}${why}`;
  }
}
const line = (c) => `${c.no ? `${c.no}장` : ''}${c.slide ? `(${c.slide})` : ''} ${KIND[c.kind] || c.kind}${c.before != null && c.after != null ? ` 「${c.before}」 → 「${c.after}」` : c.after != null ? ` 「${c.after}」` : c.before != null ? ` 「${c.before}」` : ''}${c.reason ? ` — ${c.reason}` : ''}`.trim();

/**
 * 고친 PPTX를 읽어 옮길 계획을 세운다 — 덱 폴더에 쓰지 않는다.
 * 반환 { base, file, sha, counts: { auto, ask, manual }, changes, ops(자동으로 옮길 화면 연산), text(사람이 읽는 요약) }
 */
export async function planImport(deck, file, { base: want = '' } = {}) {
  const buf = fs.readFileSync(file);
  const edited = await readDeck(buf);
  const base = findBase(deck, edited.props, want);
  if (!base) throw new Error(`이 파일이 어느 판에서 나온 것인지 찾지 못했습니다 — 이 덱에서 만든 PPTX인지 확인하고, 맞으면 --base v번호로 알려 주세요(있는 판: ${versionsOf(deck).join(' · ') || '없음'})`);
  const baseFile = path.join(deck, '04_out', base, 'deck.pptx');
  const baseDeck = await readDeck(baseFile);
  if (JSON.stringify(baseDeck.size) !== JSON.stringify(edited.size)) throw new Error('슬라이드 크기가 다릅니다 — 이 덱에서 만든 파일이 아닌 것 같습니다');
  const text = fs.readFileSync(specFile(deck), 'utf8');
  const spec = yaml.load(text);
  const scene = compose({ deckDir: deck, data: spec });
  if (scene.errors?.length) throw new Error(`지금 deck.yaml을 읽지 못했습니다: ${scene.errors[0]}`);
  const els = new Map();
  const images = new Map();
  for (const b of scene.slides) {
    for (const el of b.els) els.set(el.id, { kind: el.kind, src: el.src });
    for (const it of editItems(b, scene.grid, deck)) if (it.kind === 'image') images.set(it.id, it.path);
  }
  const [zb, ze] = [await openPptx(baseFile), await openPptx(buf)];
  const hashes = { base: new Map(), edited: new Map() };
  for (const [k, z, d] of [['base', zb, baseDeck], ['edited', ze, edited]]) {
    for (const part of new Set(d.slides.flatMap((s) => s.shapes.filter((x) => x.kind === 'pic' && x.media).map((x) => x.media)))) hashes[k].set(part, sha((await z.bytes(part)) || Buffer.alloc(0)));
  }
  const changes = comparePptx(baseDeck, edited, { spec, els, images, media: { base: (p) => hashes.base.get(p), edited: (p) => hashes.edited.get(p) } });
  // 자동분을 실제로 옮겨 본다(쓰지 않음) — 출처가 있는 숫자 · 칸 규칙에 어긋나는 것은 확인으로 내린다. 그림은 옮길 때 꺼내므로 여기서는 건너뛴다
  const auto = changes.filter((c) => c.level === 'auto' && c.kind !== 'image');
  const order = (c) => (c.kind === 'remove' ? 0 : c.kind === 'order' ? 1 : 2);
  auto.sort((a, b) => order(a) - order(b));
  const dry = runOps(text, auto.map((c) => c.op), deck);
  for (const f of dry.failed) {
    const c = auto[f.i];
    c.level = 'ask';
    c.reason = f.reason === LOCK_TEXT ? '출처가 있는 숫자입니다 — 근거(사실)부터 고쳐야 합니다' : f.reason;
    if (f.reason === LOCK_TEXT) c.fact = true;
    delete c.op;
  }
  const by = (level) => changes.filter((c) => c.level === level);
  const counts = { auto: by('auto').length, ask: by('ask').length, manual: by('manual').length };
  const ops = [...by('auto').filter((c) => c.kind !== 'image').sort((a, b) => order(a) - order(b)).map((c) => c.op), ...by('auto').filter((c) => c.kind === 'image').map((c) => ({ ...c.op, media: c.media }))];
  const say = [`${base} 판을 고친 파일 — ${Object.entries(counts).map(([k, n]) => `${COUNT[k]} ${n}건`).join(' · ')}`];
  for (const level of ['auto', 'ask', 'manual']) if (counts[level]) say.push('', `[${COUNT[level]}]`, ...by(level).slice(0, 40).map((c) => `- ${line(c)}`), ...(counts[level] > 40 ? [`- … 그 밖 ${counts[level] - 40}건`] : []));
  if (!changes.length) say.push('', '바뀐 것이 없습니다.');
  return { base, file: path.resolve(file), sha: sha(buf), counts, changes, ops, text: say.join('\n') };
}

/** 계획을 의견 파일로 — 05_qa/review/import-N.json */
export function writeImport(deck, plan, { rel = '' } = {}) {
  const dir = path.join(deck, '05_qa', 'review');
  fs.mkdirSync(dir, { recursive: true });
  const body = { kind: 'import', action: 'import', base: plan.base, file: rel || path.relative(deck, plan.file).split(path.sep).join('/'), sha: plan.sha, counts: plan.counts, ops: plan.ops, changes: plan.changes.map(({ op, ...c }) => c), at: new Date().toISOString() };
  for (let i = 1; ; i++) {
    const f = path.join(dir, `import-${i}.json`);
    try {
      fs.writeFileSync(f, JSON.stringify(body, null, 1) + '\n', { flag: 'wx' });
      return { file: f, rel: path.relative(deck, f).split(path.sep).join('/') };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
}

const uniquePath = (dir, name) => {
  const ext = path.extname(name);
  const stem = path.basename(name, ext);
  for (let i = 0; ; i++) {
    const f = path.join(dir, i ? `${stem}-${i + 1}${ext}` : name);
    if (!fs.existsSync(f)) return f;
  }
};
const TYPE = { text: 'copy', table: 'copy', notes: 'copy', chart: 'copy', order: 'logic', 'copy-slide': 'logic', 'new-slide': 'logic' };
const fbText = (c) => `사용자가 PowerPoint에서 고침 — ${line(c)}`;

/**
 * 계획을 덱에 옮긴다(`deck import apply`) — 자동분은 deck.yaml · 목차에, 확인이 필요한 것은 피드백 원장에.
 * 원본에 옮길 칸이 없는 것(manual)은 남겨 둔다 — 사용자가 고른 뒤 `deck import rest`.
 * 반환 { already } | { done, failed, story, carried, summary, asked: [피드백 번호], manual: [변경] }
 */
export async function applyImport(deck, review, file) {
  if (review.kind !== 'import') throw new Error('PowerPoint에서 고친 파일을 읽은 기록(import-N.json)이 아닙니다');
  if (review.applied) return { already: true, at: review.applied.at };
  // 바꾼 그림은 받은 자료 폴더에 새 파일로 꺼낸 뒤 그 경로로 옮긴다
  const ops = [];
  const src = path.resolve(deck, review.file);
  let z = null;
  for (const op of review.ops || []) {
    if (op.op !== 'image') {
      ops.push(op);
      continue;
    }
    z ||= fs.existsSync(src) ? await openPptx(src) : null;
    const bytes = z && (await z.bytes(op.media));
    if (!bytes) continue;
    const inbox = path.join(deck, '00_inbox');
    fs.mkdirSync(inbox, { recursive: true });
    const to = uniquePath(inbox, `pptx-${op.slide}-${path.basename(op.media)}`);
    fs.writeFileSync(to, bytes, { flag: 'wx' });
    ops.push({ op: 'image', slide: op.slide, path: op.path, value: path.relative(deck, to).split(path.sep).join('/') });
  }
  const r = ops.length ? applyEditReview(deck, { ...review, ops }, file) : { done: [], failed: [], story: { edited: [], moved: [], removed: [] }, carried: false, summary: '' };
  // 자동으로 옮기려다 안 된 것 + 확인이 필요한 것 → 피드백
  const asks = [...(review.changes || []).filter((c) => c.level === 'ask').map((c) => ({ text: fbText(c), slide: c.slide || '', type: c.fact ? 'fact' : TYPE[c.kind] || 'copy' })), ...r.failed.map((f) => ({ text: `사용자가 PowerPoint에서 고침 — ${f.op.slide || ''} ${f.op.path || f.op.op}: 「${String(f.op.value ?? '').slice(0, 80)}」 — ${f.reason}`, slide: f.op.slide || '', type: 'copy' }))];
  const asked = asks.map((a) => feedbackAdd(deck, a).id);
  const manual = (review.changes || []).filter((c) => c.level === 'manual');
  const now = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...now, applied: now.applied || { at: new Date().toISOString(), done: 0, failed: [] }, asked, ...(manual.length ? {} : { rest: 'none' }) }, null, 1) + '\n');
  return { already: false, ...r, summary: r.summary || opsSummary(r.done), asked, manual };
}

/** 원본에 옮길 칸이 없는 것의 처리 — how: feedback(틀에 맞게 다시 반영하도록 피드백으로) · drop(버림) · adopt(그 파일을 최종본으로) */
export function restImport(deck, review, file, how) {
  if (review.kind !== 'import') throw new Error('PowerPoint에서 고친 파일을 읽은 기록(import-N.json)이 아닙니다');
  if (!['feedback', 'drop', 'adopt'].includes(how)) throw new Error('feedback · drop · adopt 가운데 하나를 고릅니다');
  if (review.rest) return { already: true, rest: review.rest };
  const manual = (review.changes || []).filter((c) => c.level === 'manual');
  const added = [];
  if (how === 'feedback') {
    const bySlide = new Map();
    for (const c of manual) bySlide.set(c.slide || `새 장 ${c.no}`, [...(bySlide.get(c.slide || `새 장 ${c.no}`) || []), c]);
    for (const [slide, list] of bySlide) {
      added.push(feedbackAdd(deck, { text: `사용자가 PowerPoint에서 고친 것을 틀에 맞게 다시 반영 — ${list.map(line).join(' / ')}`.slice(0, 1800), slide: SLIDE_OF.test(`${slide}.`) ? slide : '', type: list.some((c) => c.kind === 'new-slide') ? 'logic' : 'design' }).id);
    }
  }
  fs.writeFileSync(file, JSON.stringify({ ...review, rest: how, restAt: new Date().toISOString(), ...(added.length ? { restFeedback: added } : {}) }, null, 1) + '\n');
  return { already: false, rest: how, added, count: manual.length };
}

// ── 손으로 고친 최종본 ────────────────────────────────
/** final/의 PPTX 지문 — VERSION에 적어 두고, 다음에 다르면 사용자가 PowerPoint에서 고친 것으로 본다 */
export const fileSha = (f) => sha(fs.readFileSync(f));
/**
 * 최종본 PPTX가 만든 뒤에 바뀌었나 — 바뀌었고 아직 되읽지 않았으면 { file, rel }, 아니면 null.
 * 되읽어 처리한 파일(의견 파일에 같은 지문 + applied)이면 지나간다
 */
export function finalDrift(deck) {
  const fin = path.join(deck, 'final');
  let lines = [];
  try {
    lines = fs.readFileSync(path.join(fin, 'VERSION'), 'utf8').split('\n');
  } catch {
    return null;
  }
  const want = lines.map((l) => /^pptx-sha: (\w+)/.exec(l)?.[1]).find(Boolean);
  const name = `${path.basename(deck).replace(/^\d{4}-\d{2}-/, '')}.pptx`;
  const f = path.join(fin, name);
  if (!want || !fs.existsSync(f)) return null;
  const now = fileSha(f);
  if (now === want) return null;
  const dir = path.join(deck, '05_qa', 'review');
  for (const n of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^import-\d+\.json$/.test(x)) : []) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
      if (r.sha === now && r.applied && (r.rest || !(r.changes || []).some((c) => c.level === 'manual'))) return null;
    } catch {}
  }
  return { file: f, rel: path.relative(deck, f).split(path.sep).join('/') };
}
