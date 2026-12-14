// 작업 화면에서 바로 고치기 — 그 장에서 고칠 수 있는 자리 · 화면 연산을 원본 연산으로 · 즉시 미리 보기 · 덱에 옮기기.
//
// 흐름: 화면이 고친 것을 연산 목록으로 보낸다 → 미리 보기(previewEdit)는 메모리에서만 고쳐 그 장을 다시 그린다(덱 폴더에 쓰지 않음)
//       → 사용자가 보내면 의견 파일(05_qa/review/draft-N.json · edit-N.json)에 연산이 적히고 → `deck draft apply` · `deck edit apply`(applyEditReview)가
//       deck.yaml과 목차에 옮긴다. 서버는 deck.yaml을 쓰지 않는다 — 승인 기록과 Claude의 쓰기가 엇갈리지 않게.
//
// 화면 연산(ops)
//   { op: 'text', slide, path, value, was?, also? }   글 · 숫자 칸. was: 화면이 본 원문(그사이 바뀌었으면 그 연산만 버린다) · also: 같은 글을 함께 쓰는 칸
//   { op: 'highlight', slide, path, value }            강조 대상 — path는 highlight 칸(값: 번호 · 이름 · null) 또는 항목 목록(값: 번호 · null)
//   { op: 'image', slide, path, value }                그림 바꾸기 — value는 덱 폴더 기준 경로(00_inbox/…)
//   { op: 'duplicate', slide, id? } · { op: 'remove', slide } · { op: 'order', ids }
//
// 지키는 것
//   사실에 묶인 숫자(차트 계열의 fact · 표의 facts · 출처 번호가 붙은 카드의 값)는 바꾸지 않는다 — 출처 없는 숫자가 생기지 않게. 화면은 자물쇠로 보이고 대화창으로 넘긴다
//   출처 번호([^F-01])가 붙은 글은 낱말을 고칠 수 있지만 숫자와 번호가 붙은 낱말은 그대로여야 한다
//   연산 하나가 안 되면 그것만 버리고 사유를 돌려준다. 고친 뒤 원본이 칸 규칙(스키마)에 어긋나도 그 연산을 버린다
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { compose } from './build.js';
import { checkSpec } from './spec.js';
import { slideSvg } from './preview/svg.js';
import { PATTERNS } from './patterns/index.js';
import { applyOp, nextId, SpecEditError } from './spec-edit.js';
import { getAt, leaves, parsePath } from './srcmap.js';
import { carryMarks, subKey } from './draft-apply.js';
import { applyStory, storyBlocks } from './story-apply.js';
import { carryApproval, feedbackAdd, feedbackClose, gateHash, isLab } from './progress.js';

export class EditError extends Error {}
const FOOT = /\[\^[^\]]+\]/g;
const HAS_FOOT = /\[\^[^\]]+\]/;
const plain = (v) => String(v ?? '').replace(FOOT, '').replace(/\*\*/g, '');
const numbersIn = (v) => (plain(v).match(/\d+(?:[.,]\d+)*/g) || []).join(' ');
const isNumeric = (v) => typeof v === 'number' || (/\d/.test(String(v)) && /^[\d.,+\-–~%:\s/×x]+$/.test(plain(v).trim()));
const SLIDE_ID = /^s\d{2,3}[a-z]?$/;
export const LOCK_TEXT = '출처가 있는 숫자입니다. 바꾸려면 대화창에 요청해 주세요.';
const LOCK_DIGITS = '출처가 붙은 글입니다. 낱말은 고칠 수 있지만 숫자와 출처가 붙은 낱말은 그대로 두어야 합니다. 숫자를 바꾸려면 대화창에 요청해 주세요.';
const STALE = '그사이 이 칸이 바뀌었습니다. 새 그림에서 다시 고쳐 주세요.';
const IMG = /\.(png|jpe?g|gif|webp)$/i;

/** 이 칸이 사실에 묶였나 — 'full'(바꿀 수 없음) · 'digits'(숫자와 출처 낱말은 그대로) · '' */
export function lockOf(slide, p) {
  const keys = parsePath(p);
  const value = getAt(slide, p);
  if (typeof value === 'string' && HAS_FOOT.test(value)) return 'digits';
  if (!isNumeric(value)) return '';
  let cur = slide;
  const chain = [];
  for (const k of keys.slice(0, -1)) {
    cur = cur?.[k];
    if (cur && typeof cur === 'object' && !Array.isArray(cur)) chain.push(cur);
  }
  // 차트 계열의 fact · 표의 facts — 그 아래 숫자 전부
  if (chain.some((o) => o.fact != null || o.facts != null)) return 'full';
  // 같은 묶음의 이름 · 설명에 출처 번호가 붙은 값(카드의 value · unit)
  const parent = chain.at(-1);
  if (parent && Object.values(parent).some((v) => typeof v === 'string' && HAS_FOOT.test(v))) return 'full';
  return '';
}

// ── 강조 고르기 ───────────────────────────────────────
const subSchemas = (schemas, key) =>
  schemas.flatMap((sc) => {
    if (!sc || typeof sc !== 'object') return [];
    const own = typeof key === 'number' ? (sc.items ? [sc.items] : []) : sc.properties?.[key] ? [sc.properties[key]] : [];
    return [...own, ...subSchemas([...(sc.anyOf || []), ...(sc.oneOf || []), ...(sc.allOf || []), sc.then, sc.else].filter(Boolean), key)];
  });
const typesOf = (schemas) => new Set(schemas.flatMap((sc) => [sc.type, ...(sc.anyOf || []).map((a) => a.type)].flat()).filter(Boolean));
const nameOf = (it) => (it && typeof it === 'object' ? plain(it.label ?? it.name ?? it.title ?? it.value ?? '') : plain(it)).trim();
const join = (base, key) => (typeof key === 'number' ? `${base}[${key}]` : base ? `${base}.${key}` : key);
const QUAD = { strengths: '강점', weaknesses: '약점', opportunities: '기회', threats: '위협' };
function labelsUnder(node, out = []) {
  if (Array.isArray(node)) node.forEach((x) => labelsUnder(x, out));
  else if (node && typeof node === 'object') {
    if (typeof node.label === 'string' || typeof node.name === 'string') out.push(nameOf(node));
    for (const v of Object.values(node)) if (v && typeof v === 'object') labelsUnder(v, out);
  }
  return out;
}

/**
 * 그 장에서 강조 대상을 고를 수 있는 곳 — [{ path, kind: 'key' | 'flag', value, options: [{ value, label }] }].
 * 패턴 스키마가 highlight 칸을 둔 묶음만(없는 값을 지어내지 않는다). 여러 개를 함께 강조한 곳(폭포 차트)은 건너뛴다
 */
export function highlights(slide) {
  const root = PATTERNS[slide.pattern]?.schema;
  if (!root) return [];
  const out = [];
  const walk = (node, schemas, at) => {
    if (Array.isArray(node)) {
      const item = subSchemas(schemas, 0);
      const flag = subSchemas(item, 'highlight');
      if (flag.length && typesOf(flag).has('boolean') && node.length > 1 && node.every((x) => x && typeof x === 'object')) {
        const on = node.findIndex((x) => x.highlight === true);
        out.push({ path: at, kind: 'flag', value: on < 0 ? null : on, options: node.map((x, i) => ({ value: i, label: nameOf(x) || `${i + 1}번째` })) });
      }
      node.forEach((x, i) => walk(x, item, join(at, i)));
      return;
    }
    if (!node || typeof node !== 'object') return;
    const hs = subSchemas(schemas, 'highlight');
    const types = typesOf(hs);
    const value = node.highlight;
    if (hs.length && !types.has('boolean') && !Array.isArray(value)) {
      let options = [];
      const en = hs.find((sc) => Array.isArray(sc.enum))?.enum;
      if (en) options = en.map((v) => ({ value: v, label: QUAD[v] || String(v) }));
      else if (types.has('integer')) {
        const list = Object.values(node).find((v) => Array.isArray(v) && v.length > 1);
        options = (list || []).map((x, i) => ({ value: i, label: nameOf(x) || `${i + 1}번째` }));
      } else {
        const names = [...(Array.isArray(node.categories) ? node.categories.map(plain) : []), ...(Array.isArray(node.series) && node.series.length > 1 ? node.series.map(nameOf) : []), ...(node.categories ? [] : labelsUnder(Object.fromEntries(Object.entries(node).filter(([k]) => k !== 'highlight'))))];
        options = [...new Set(names.filter(Boolean))].map((v) => ({ value: v, label: v }));
      }
      if (options.length > 1) out.push({ path: join(at, 'highlight'), kind: 'key', value: value == null || value === 'none' ? null : value, options });
    }
    for (const [k, v] of Object.entries(node)) if (v && typeof v === 'object') walk(v, subSchemas(schemas, k), join(at, k));
  };
  walk(Object.fromEntries(Object.entries(slide).filter(([k]) => !['id', 'pattern'].includes(k))), [root], '');
  return out;
}

// ── 화면 연산 → 원본 연산 ─────────────────────────────
const slideOf = (spec, id) => {
  const s = (spec?.slides || []).find((x) => x.id === id);
  if (!s) throw new EditError('없어진 장입니다. 화면을 새로 고쳐 주세요.');
  return s;
};
function lowerText(s, op, p) {
  const raw = getAt(s, p);
  // 부제가 없던 장에 부제를 새로 적는다 — 제목 다음 줄에
  if (raw === undefined && p === subKey(s)) return carryMarks('', op.value).text ? [{ op: 'set', slide: s.id, path: p, value: carryMarks('', op.value).text, after: 'title' }] : [];
  // 발표자 노트가 없던 장에 노트를 새로 적는다(PowerPoint에서 적어 온 것) — 장 묶음 끝에
  if (raw === undefined && p === 'notes') return String(op.value ?? '').trim() ? [{ op: 'set', slide: s.id, path: p, value: String(op.value).trim() }] : [];
  if (raw === undefined || (raw !== null && typeof raw === 'object')) throw new EditError(STALE);
  if (op.was != null && p === op.path && String(op.was) !== String(raw)) throw new EditError(STALE);
  const lock = lockOf(s, p);
  if (lock === 'full') throw new EditError(LOCK_TEXT);
  if (typeof raw === 'number') {
    const n = Number(String(op.value).replace(/,/g, '').trim());
    if (String(op.value).trim() === '' || !Number.isFinite(n)) throw new EditError('숫자만 넣을 수 있는 칸입니다.');
    return n === raw ? [] : [{ op: 'set', slide: s.id, path: p, value: n }];
  }
  const marked = carryMarks(raw, op.value);
  if (marked.lost.length || (lock === 'digits' && numbersIn(raw) !== numbersIn(marked.text))) throw new EditError(LOCK_DIGITS);
  if (marked.text === String(raw)) return [];
  if (!marked.text) {
    if (p === 'title') throw new EditError('제목은 비울 수 없습니다.');
    if (typeof parsePath(p).at(-1) === 'number') throw new EditError('이 칸은 비울 수 없습니다. 지우려면 대화창에 요청해 주세요.');
    return [{ op: 'unset', slide: s.id, path: p }];
  }
  return [{ op: 'set', slide: s.id, path: p, value: marked.text }];
}
function lower(spec, op, deckDir) {
  if (op.op === 'order') {
    if (!Array.isArray(op.ids) || op.ids.some((id) => !SLIDE_ID.test(id))) throw new EditError('순서를 읽지 못했습니다.');
    return [{ op: 'order', ids: op.ids }];
  }
  const s = slideOf(spec, op.slide);
  if (op.op === 'remove') return [{ op: 'remove', slide: s.id }];
  if (op.op === 'duplicate') {
    const id = op.id || nextId(s.id, new Set(spec.slides.map((x) => x.id)));
    if (!id || !SLIDE_ID.test(id)) throw new EditError('이 장은 더 복제할 수 없습니다.');
    return [{ op: 'duplicate', slide: s.id, id }];
  }
  if (op.op === 'text') {
    const out = [op.path, ...(Array.isArray(op.also) ? op.also : [])].flatMap((p) => lowerText(s, op, String(p)));
    // 강조가 이름으로 가리키던 글(차트 범주 · 간트 행)을 고쳤으면 강조도 새 이름을 따라간다
    const was = plain(getAt(s, op.path)).trim();
    const set = out.find((o) => o.op === 'set' && o.path === op.path);
    if (set && was) for (const h of highlights(s)) if (h.kind === 'key' && h.value === was && String(op.path).startsWith(h.path.replace(/\.?highlight$/, ''))) out.push({ op: 'set', slide: s.id, path: h.path, value: plain(set.value).trim() });
    return out;
  }
  if (op.op === 'highlight') {
    const h = highlights(s).find((x) => x.path === op.path);
    if (!h) throw new EditError(STALE);
    const value = op.value === '' || op.value == null ? null : op.value;
    if (value != null && !h.options.some((o) => o.value === value)) throw new EditError(STALE);
    if (h.kind === 'key') return value == null ? (getAt(s, h.path) === undefined ? [] : [{ op: 'unset', slide: s.id, path: h.path }]) : value === getAt(s, h.path) ? [] : [{ op: 'set', slide: s.id, path: h.path, value }];
    const list = getAt(s, h.path);
    return [
      ...list.map((x, i) => (x.highlight != null && i !== value ? { op: 'unset', slide: s.id, path: `${h.path}[${i}].highlight` } : null)).filter(Boolean),
      ...(value != null && list[value].highlight !== true ? [{ op: 'set', slide: s.id, path: `${h.path}[${value}].highlight`, value: true }] : []),
    ];
  }
  if (op.op === 'image') {
    const now = getAt(s, op.path);
    if (typeof now !== 'string' || !IMG.test(now)) throw new EditError(STALE);
    const rel = String(op.value || '');
    const abs = path.resolve(deckDir, rel);
    if (!IMG.test(rel) || path.isAbsolute(rel) || !abs.startsWith(path.resolve(deckDir) + path.sep) || !fs.existsSync(abs)) throw new EditError('올린 그림을 찾지 못했습니다. 다시 올려 주세요.');
    return rel === now ? [] : [{ op: 'set', slide: s.id, path: op.path, value: rel }];
  }
  throw new EditError('모르는 연산입니다.');
}

/**
 * 화면 연산을 원본 글에 차례로 — 안 되는 것은 그것만 버린다(순수 함수).
 * 반환 { text, done: [연산 번호], failed: [{ i, reason }], changed: [원본 연산] }
 */
export function runOps(text, ops, deckDir) {
  let out = text;
  const done = [];
  const failed = [];
  const changed = [];
  (ops || []).forEach((op, i) => {
    try {
      let next = out;
      const lowered = lower(yaml.load(out), op, deckDir);
      for (const o of lowered) next = applyOp(next, o).text;
      if (lowered.length) {
        // 고쳐서 새로 생긴 어긋남만 본다 — 원래 있던 것은 이 연산 탓이 아니다
        const was = new Set(checkSpec(yaml.load(out)).errors);
        const fresh = checkSpec(yaml.load(next)).errors.filter((e) => !was.has(e));
        if (fresh.length) throw new EditError(`이렇게 고치면 이 장을 그릴 수 없습니다(${fresh[0]}).`);
      }
      out = next;
      done.push(i);
      changed.push(...lowered);
    } catch (e) {
      if (!(e instanceof EditError) && !(e instanceof SpecEditError)) throw e;
      failed.push({ i, reason: e.message });
    }
  });
  return { text: out, done, failed, changed };
}

// ── 고칠 수 있는 자리 ─────────────────────────────────
const SAY = { 'DS-12': '글이 자리를 넘칩니다. 조금 줄여 주세요.', 'DS-30': '머리 글이 길어 본문 자리를 침범합니다. 조금 줄여 주세요.', 'CP-01': '제목이 길어 줄이 넘어갑니다.' };
const cell = (s, p) => {
  if (!p) return null;
  const raw = getAt(s, p);
  if (raw == null || typeof raw === 'object') return null;
  const lock = lockOf(s, p);
  return { path: p, text: plain(raw), was: String(raw), ...(typeof raw === 'number' ? { isNumber: true } : {}), ...(lock ? { lock } : {}) };
};
/** 한 장의 고칠 수 있는 자리 — 좌표는 장 크기에 대한 비율(0~1). b: compose가 낸 장({ s, els }) */
export function editItems(b, grid, deckDir) {
  const { s, els } = b;
  const box = (el) => [el.x / grid.W, el.y / grid.H, el.w / grid.W, el.h / grid.H].map((v) => Math.round(v * 1e4) / 1e4);
  const items = [];
  // 그림 칸은 글 잎이 아니라 따로 찾는다(src · photo · logo)
  const imagePaths = [];
  const walk = (node, at) => {
    if (Array.isArray(node)) node.forEach((x, i) => walk(x, join(at, i)));
    else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) walk(v, join(at, k));
    else if (typeof node === 'string' && IMG.test(node)) imagePaths.push([at, path.resolve(deckDir, node)]);
  };
  walk(s, '');
  for (const el of els) {
    if (el.kind === 'text' && Array.isArray(el.src)) {
      const paras = el.src.map((p) => {
        const first = Array.isArray(p) ? p[0] : p;
        const c = cell(s, first);
        return c && Array.isArray(p) && p.length > 1 ? { ...c, also: p.slice(1) } : c;
      }).filter(Boolean);
      if (paras.length) items.push({ id: el.id, kind: 'text', box: box(el), paras });
    } else if (el.kind === 'table' && el.src?.cells) {
      const rows = el.src.cells.map((r) => r.map((p) => cell(s, p)));
      if (rows.flat().some(Boolean)) items.push({ id: el.id, kind: 'grid', box: box(el), label: '표', rows });
    } else if (el.kind === 'image') {
      const hit = imagePaths.find(([, abs]) => abs === path.resolve(el.path));
      if (hit) items.push({ id: el.id, kind: 'image', box: box(el), path: hit[0] });
    }
  }
  // 차트 — 네이티브 차트는 요소 하나, 도형 차트는 여러 요소가 같은 차트를 가리킨다. 차트마다 값 표 하나
  const charts = new Map();
  for (const el of els) {
    const p = el.src?.chart;
    if (p == null) continue;
    const g = charts.get(p) || charts.set(p, { id: el.id, x0: el.x, y0: el.y, x1: el.x + el.w, y1: el.y + el.h }).get(p);
    if (el.kind === 'chart') g.id = el.id;
    [g.x0, g.y0, g.x1, g.y1] = [Math.min(g.x0, el.x), Math.min(g.y0, el.y), Math.max(g.x1, el.x + (el.w || 0)), Math.max(g.y1, el.y + (el.h || 0))];
  }
  for (const [p, g] of charts) {
    const c = getAt(s, p);
    if (!c || typeof c !== 'object') continue;
    let rows;
    if (Array.isArray(c.categories) && Array.isArray(c.series) && c.series.every((x) => Array.isArray(x?.values))) {
      rows = [[null, ...c.series.map((_, k) => cell(s, `${p}.series[${k}].name`))], ...c.categories.map((_, i) => [cell(s, `${p}.categories[${i}]`), ...c.series.map((_, k) => cell(s, `${p}.series[${k}].values[${i}]`))])];
    } else {
      // 다른 모양의 차트(산점 · 폭포 …) — 글 · 숫자 칸을 적힌 차례로
      rows = leaves(c).filter((l) => !/(^|\.)(unit|format|title)$/.test(l.path)).map((l) => [{ path: '', text: l.path.replace(/\[(\d+)\]/g, (_, n) => ` ${Number(n) + 1}`).replace(/\./g, ' · '), was: '', lock: 'label' }, cell(s, `${p}.${l.path}`)]);
    }
    if (rows.flat().some((x) => x && x.lock !== 'label')) items.push({ id: g.id, kind: 'grid', box: [g.x0 / grid.W, g.y0 / grid.H, (g.x1 - g.x0) / grid.W, (g.y1 - g.y0) / grid.H].map((v) => Math.round(v * 1e4) / 1e4), label: '차트 값', rows });
  }
  return items;
}

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
const specFile = (dir) => path.join(dir, '03_spec', 'deck.yaml');
const titleOf = (s) => plain(s.title ?? '').trim();

/**
 * 즉시 미리 보기 — 덱 폴더에 쓰지 않는다. slide: 그릴 장 id(연산 뒤의 id — 복제한 장도 됨)
 * 반환 { spec(원본 지문), order: [{ id, title }], failed, slide: { id, no, svg, items, highlights, notes } | null, error? }
 */
export function previewEdit(dir, { ops = [], slide = '' } = {}) {
  const text = fs.readFileSync(specFile(dir), 'utf8');
  const r = runOps(text, ops, dir);
  const data = yaml.load(r.text);
  const head = { spec: sha(text), order: data.slides.map((s) => ({ id: s.id, title: titleOf(s) })), failed: r.failed };
  const scene = compose({ deckDir: dir, data });
  if (scene.errors?.length) return { ...head, slide: null, error: scene.errors[0] };
  const at = scene.slides.findIndex((b) => b.s.id === slide);
  if (at < 0) return { ...head, slide: null };
  const b = scene.slides[at];
  const notes = scene.issues.filter((i) => i.slide === b.s.id && i.level === 'error').map((i) => ({ id: i.id, text: SAY[i.rule] || '이 장에 다 들어가지 않습니다. 글을 조금 줄여 주세요.' }));
  return {
    ...head,
    slide: {
      id: b.s.id, no: at + 1,
      svg: slideSvg({ els: b.els, master: b.master, n: at + 1 }, { tokens: scene.tokens, grid: scene.grid, footnote: (id) => b.foot.ref(id) }),
      items: editItems(b, scene.grid, dir), highlights: highlights(b.s),
      notes: notes.filter((n, i) => notes.findIndex((m) => m.text === n.text) === i).slice(0, 3),
    },
  };
}

/** 보내기 전에 옮길 수 있는지 — 쓰지 않는다. 반환 { failed, changed: 원본 연산 수 } */
export function planEdits(dir, ops) {
  const r = runOps(fs.readFileSync(specFile(dir), 'utf8'), ops, dir);
  return { failed: r.failed, changed: r.changed.length };
}

/** 옛 모양(제목 · 부제만) → 연산 */
export function opsOfEdits(spec, edits) {
  return (edits || []).flatMap((e) => {
    const s = (spec?.slides || []).find((x) => x.id === e.id) || {}; // 없는 장이면 옮길 때 그 연산이 사유와 함께 버려진다
    return [...(e.title != null ? [{ op: 'text', slide: e.id, path: 'title', value: e.title }] : []), ...(e.subtitle != null ? [{ op: 'text', slide: e.id, path: subKey(s), value: e.subtitle }] : [])];
  });
}

/** 한 줄 요약 — 「글 3곳 · 순서 · 뺀 장 1개」 */
export function opsSummary(ops) {
  const n = (k) => (ops || []).filter((o) => o.op === k).length;
  return [n('text') && `글 · 숫자 ${n('text')}곳`, n('highlight') && `강조 ${n('highlight')}곳`, n('image') && `그림 ${n('image')}장`, n('duplicate') && `복제한 장 ${n('duplicate')}개`, n('remove') && `뺀 장 ${n('remove')}개`, n('order') && '순서'].filter(Boolean).join(' · ');
}

/**
 * 의견 파일의 연산을 덱에 옮긴다(`deck draft apply` · `deck edit apply`). 제목 · 부제 · 순서 · 뺀 장은 목차에도 옮기고,
 * 목차를 승인한 그대로였으면 승인을 잇는다(사용자가 고친 것이므로).
 * 반환 { already } | { done, failed: [{ op, reason }], story: { edited, moved, removed }, carried, summary }
 */
export function applyEditReview(deck, review, file) {
  if (!['draft', 'edit', 'import'].includes(review.kind)) throw new Error('작업 화면에서 직접 고친 내용이 든 파일이 아닙니다');
  const where = review.kind === 'import' ? 'PowerPoint에서' : '작업 화면에서';
  if (review.applied) return { already: true, at: review.applied.at };
  if (review.kind === 'draft' && review.hash !== gateHash(deck, '시안')) throw new Error('사용자가 본 뒤에 새 판이 나왔습니다 — 새 판으로 「시안 확인」을 다시 물으세요');
  const f = specFile(deck);
  const text = fs.readFileSync(f, 'utf8');
  const before = yaml.load(text);
  const ops = [...opsOfEdits(before, review.edits), ...(review.ops || [])];
  if (!ops.length) throw new Error('직접 고친 내용이 없는 파일입니다');
  const r = runOps(text, ops, deck);
  const after = yaml.load(r.text);
  // 목차 — 제목 · 부제(고정 표시) · 뺀 장 · 순서
  const storyFile = path.join(deck, '02_story', 'storyline.md');
  const story = fs.existsSync(storyFile) ? fs.readFileSync(storyFile, 'utf8') : '';
  const known = storyBlocks(story).map((b) => b.id).filter(Boolean);
  const inStory = new Set(known);
  const edits = new Map();
  for (const i of r.done) {
    const op = ops[i];
    if (op.op !== 'text' || !inStory.has(op.slide)) continue;
    const s = before.slides.find((x) => x.id === op.slide) || after.slides.find((x) => x.id === op.slide);
    const field = op.path === 'title' ? 'title' : s && op.path === subKey(s) ? 'subtitle' : null;
    if (field) edits.set(op.slide, { ...(edits.get(op.slide) || { id: op.slide }), [field]: plain(op.value) });
  }
  const left = new Set(after.slides.map((s) => s.id));
  const removed = known.filter((id) => !left.has(id) && before.slides.some((s) => s.id === id));
  const kept = known.filter((id) => !removed.includes(id));
  const want = after.slides.map((s) => s.id).filter((id) => kept.includes(id));
  const order = want.length === kept.length && want.some((id, i) => id !== kept[i]) ? want.map((id) => ({ id, section: '' })) : null;
  let storyNext = null;
  let changed = { edited: [], moved: [], removed: [] };
  if (story && (edits.size || removed.length || order)) {
    const a = applyStory(story, { edits: [...edits.values()], order, removed });
    storyNext = a.text;
    changed = a.changed;
  }
  const gate = gateHash(deck, '목차');
  const write = (to, body) => {
    const tmp = `${to}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, to);
  };
  if (r.text !== text) write(f, r.text);
  if (storyNext != null && storyNext !== story) write(storyFile, storyNext);
  const carried = storyNext != null && storyNext !== story && carryApproval(deck, '목차', gate, `사용자가 ${where} 직접 고침(${path.basename(file)})`);
  const failed = r.failed.map((x) => ({ op: ops[x.i], reason: x.reason }));
  const doneOps = r.done.map((i) => ops[i]);
  // 학습 고리(lab) — 직접 고친 것을 원장에 남긴다(무엇을 자주 손보는지가 다음 보강의 재료). 고친 것이 곧 반영이라 바로 닫는다
  let logged = null;
  if (isLab() && doneOps.length) {
    try {
      const slides = [...new Set(doneOps.map((o) => o.slide).filter(Boolean))].join(', ');
      const say = doneOps.filter((o) => o.op === 'text').slice(0, 6).map((o) => `${o.slide} ${o.path} 「${plain(o.was ?? '').slice(0, 40)}」 → 「${String(o.value).slice(0, 40)}」`).join(' / ');
      const row = feedbackAdd(deck, { text: `사용자가 ${where} 직접 고침(${opsSummary(doneOps)})${say ? `: ${say}` : ''}`, slide: slides.length <= 8 ? slides : '', type: doneOps.every((o) => o.op === 'text') ? 'copy' : 'design' });
      feedbackClose(deck, row.id, '고친 대로 옮겼습니다', 'close', { once: '사용자가 직접 고친 것 — 같은 손질이 되풀이되면 회고에서 교훈 후보로 봅니다' });
      logged = row.id;
    } catch {}
  }
  fs.writeFileSync(file, JSON.stringify({ ...review, applied: { at: new Date().toISOString(), done: r.done.length, failed: failed.map((x) => x.reason) } }, null, 1) + '\n');
  return { already: false, done: doneOps, failed, story: changed, carried, summary: opsSummary(doneOps), logged };
}
