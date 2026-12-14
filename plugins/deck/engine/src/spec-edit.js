// 원본 편집기 — deck.yaml 글에서 고칠 곳만 바꾼다. 주석 · 줄 모양 · 한 줄 묶음({ … })은 그대로 둔다.
// 쓰는 곳: 작업 화면에서 바로 고친 것(draft-apply.js) · PowerPoint에서 고친 파일 되읽기(pptx-import.js).
//
// 방식: yaml 라이브러리로 그 칸의 글자 범위를 찾아 원문의 그 범위만 바꿔 끼운다. 바꾼 뒤에는 엔진이 쓰는 읽기(js-yaml)로 다시 읽어
// 「기대한 내용」(옛 내용에 같은 연산을 한 것)과 똑같은지 대조한다 — 다르면 그 연산은 버린다(다른 칸을 건드리는 일이 없다).
// 파일은 쓰지 않는다(순수 함수). 쓰기 · 승인 잇기는 부르는 쪽이 한다.
import { isDeepStrictEqual } from 'node:util';
import * as jsyaml from 'js-yaml';
import { parseDocument, isMap, isSeq, isScalar } from 'yaml';
import { parsePath } from './srcmap.js';

export class SpecEditError extends Error {}
const CANT = '이 칸은 화면에서 바로 고칠 수 없습니다. 의견으로 적어 주세요';

const parse = (text) => {
  const doc = parseDocument(text, { keepSourceTokens: true });
  if (doc.errors.length) throw new SpecEditError('이 덱의 구성 파일은 화면에서 바로 고칠 수 없습니다. 의견으로 적어 주세요');
  return doc;
};
const same = (text, want) => {
  try {
    return isDeepStrictEqual(jsyaml.load(text), want);
  } catch {
    return false;
  }
};
const lineStart = (text, at) => text.lastIndexOf('\n', at - 1) + 1;

/** 값 → YAML 글 후보(앞에서부터 시도). 원래 모양(따옴표 없음 · 작은따옴표)을 먼저, 안 되면 큰따옴표 */
function scalarTexts(value, like) {
  if (typeof value === 'number' || typeof value === 'boolean') return [String(value)];
  const v = String(value);
  const quoted = JSON.stringify(v);
  const plain = v && !/[\n\r]/.test(v) && v === v.trim() ? [v] : [];
  if (like === 'PLAIN') return [...plain, quoted];
  if (like === 'QUOTE_SINGLE' && !/[\n\r]/.test(v)) return [`'${v.replace(/'/g, "''")}'`, quoted];
  return [quoted];
}

function setIn(obj, keys, value) {
  let cur = obj;
  for (const k of keys.slice(0, -1)) {
    if (cur == null || typeof cur !== 'object') throw new SpecEditError(CANT);
    cur = cur[k];
  }
  if (cur == null || typeof cur !== 'object') throw new SpecEditError(CANT);
  const last = keys[keys.length - 1];
  if (value === undefined) {
    if (Array.isArray(cur)) throw new SpecEditError(CANT);
    delete cur[last];
  } else cur[last] = value;
}

/** 칸 하나의 값 바꾸기 — 없는 칸이면 그 묶음에 더한다(after: 이 칸 다음 줄에). 반환: 새 글 */
function setValue(text, keys, value, { after } = {}) {
  const doc = parse(text);
  const want = jsyaml.load(text);
  setIn(want, keys, value);
  const node = doc.getIn(keys, true);
  if (node === undefined) return insertKey(text, doc, keys, value, want, after);
  if (!isScalar(node) || !node.range) throw new SpecEditError(CANT);
  const [from, to] = node.range;
  // 블록 글(| · >)은 범위가 줄 끝까지다 — 한 줄로 바꿔도 다음 칸이 같은 줄로 올라오지 않게 줄바꿈을 남긴다
  const tail = /^BLOCK/.test(node.type || '') && text[to - 1] === '\n' ? '\n' : '';
  for (const cand of scalarTexts(value, node.type)) {
    const next = text.slice(0, from) + cand + tail + text.slice(to);
    if (same(next, want)) return next;
  }
  throw new SpecEditError(CANT);
}

/** 묶음(map) 안 칸의 글자 범위 — { keyAt, end(값 뒤, 줄 끝 포함), isFlow, col(들여쓰기) } */
function pairSpan(text, map, key) {
  const pair = map.items.find((p) => (isScalar(p.key) ? p.key.value : p.key) === key);
  if (!pair?.key?.range) return null;
  const keyAt = pair.key.range[0];
  const end = pair.value?.range ? pair.value.range[2] : pair.key.range[2];
  return { keyAt, end, valueEnd: pair.value?.range ? pair.value.range[1] : pair.key.range[1], col: keyAt - lineStart(text, keyAt) };
}

function insertKey(text, doc, keys, value, want, after) {
  const parent = keys.length > 1 ? doc.getIn(keys.slice(0, -1), true) : doc.contents;
  const key = keys[keys.length - 1];
  if (!isMap(parent) || typeof key !== 'string' || !parent.items.length) throw new SpecEditError(CANT);
  const val = typeof value === 'number' || typeof value === 'boolean' ? String(value) : JSON.stringify(String(value));
  let next;
  if (parent.flow) {
    // { a: 1 } → { a: 1, key: "값" }
    const close = parent.range[1] - 1;
    let at = close;
    while (at > 0 && /\s/.test(text[at - 1])) at -= 1;
    next = `${text.slice(0, at)}, ${key}: ${val}${text.slice(at)}`;
  } else {
    const first = pairSpan(text, parent, isScalar(parent.items[0].key) ? parent.items[0].key.value : parent.items[0].key);
    const anchor = (after && pairSpan(text, parent, after)) || pairSpan(text, parent, isScalar(parent.items.at(-1).key) ? parent.items.at(-1).key.value : parent.items.at(-1).key);
    if (!first || !anchor) throw new SpecEditError(CANT);
    let at = anchor.end;
    let lead = '';
    if (at > 0 && text[at - 1] !== '\n') lead = '\n'; // 파일 끝에 줄바꿈이 없을 때
    next = `${text.slice(0, at)}${lead}${' '.repeat(first.col)}${key}: ${val}\n${text.slice(at)}`;
  }
  if (!same(next, want)) throw new SpecEditError(CANT);
  return next;
}

/** 칸 하나 지우기. 반환: 새 글 */
function unsetValue(text, keys) {
  const doc = parse(text);
  const want = jsyaml.load(text);
  setIn(want, keys, undefined);
  const parent = keys.length > 1 ? doc.getIn(keys.slice(0, -1), true) : doc.contents;
  const key = keys[keys.length - 1];
  if (!isMap(parent)) throw new SpecEditError(CANT);
  const span = pairSpan(text, parent, key);
  if (!span) return text; // 없는 칸 — 할 일 없음
  let next;
  if (parent.flow) {
    let [from, to] = [span.keyAt, span.valueEnd];
    const after = text.slice(to).match(/^\s*,\s*/);
    if (after) to += after[0].length;
    else {
      const before = text.slice(0, from).match(/,\s*$/);
      if (before) from -= before[0].length;
    }
    next = text.slice(0, from) + text.slice(to);
  } else {
    const from = lineStart(text, span.keyAt);
    if (text.slice(from, span.keyAt).trim()) throw new SpecEditError('첫 칸은 지울 수 없습니다'); // 「- title: …」처럼 줄표 바로 뒤의 칸
    next = text.slice(0, from) + text.slice(span.end);
  }
  if (!same(next, want)) throw new SpecEditError(CANT);
  return next;
}

/** slides 목록을 장 덩어리(글)로 — { head, blocks: [글], tail }. 덩어리는 그 장의 줄표 줄부터(바로 위 주석 줄 포함) 다음 장 앞까지 */
function slideBlocks(text) {
  const doc = parse(text);
  const seq = doc.get('slides', true);
  if (!isSeq(seq) || seq.flow || !seq.items.length || !seq.srcToken?.items) throw new SpecEditError('이 덱의 구성 파일은 화면에서 장을 옮길 수 없습니다. 의견으로 적어 주세요');
  const starts = seq.srcToken.items.map((it) => {
    const dash = (it.start || []).find((t) => t.type === 'seq-item-ind');
    if (!dash) throw new SpecEditError(CANT);
    let at = lineStart(text, dash.offset);
    // 바로 위에 붙은 주석 줄은 이 장의 것
    for (;;) {
      const prev = lineStart(text, at - 1);
      if (at === 0 || prev === at || !/^\s*#/.test(text.slice(prev, at))) break;
      at = prev;
    }
    return at;
  });
  let end = seq.items.at(-1).range[2];
  let body = text.slice(starts[0], end);
  if (!body.endsWith('\n')) body += '\n';
  const blocks = starts.map((s, i) => (i + 1 < starts.length ? text.slice(s, starts[i + 1]) : body.slice(s - starts[0])));
  return { head: text.slice(0, starts[0]), blocks, tail: text.slice(end) };
}
const joinBlocks = ({ head, blocks, tail }) => head + blocks.join('') + tail;

const ID = /^s(\d{2,3})([a-z]?)$/;
/** 복제한 장의 새 id — 같은 번호에 다음 글자(s05 → s05b, s05b → s05c). 남은 글자가 없으면 null */
export function nextId(id, taken) {
  const m = String(id).match(ID);
  if (!m) return null;
  for (let c = (m[2] ? m[2].charCodeAt(0) : 97) + 1; c <= 122; c++) {
    const cand = `s${m[1]}${String.fromCharCode(c)}`;
    if (!taken.has(cand)) return cand;
  }
  return null;
}

/**
 * 연산 하나 → 새 글. 못 하면 SpecEditError.
 *   { op: 'set', slide, path, value, after? }   칸 값 바꾸기(글 · 숫자) — 없는 칸이면 그 묶음에 더한다(after 칸 다음 줄)
 *   { op: 'unset', slide, path }                칸 지우기
 *   { op: 'set' | 'unset', deck: true, path, … } 덱 칸(deck: 아래)
 *   { op: 'move', slide, to }                   장 옮기기 — to: 옮긴 뒤의 자리(0부터). before · after: 그 장 앞 · 뒤로
 *   { op: 'remove', slide }                     장 삭제
 *   { op: 'duplicate', slide, id? }             장 복제(바로 뒤에) — id를 비우면 같은 번호에 다음 글자
 *   { op: 'order', ids }                        장 순서를 한 번에 — ids는 지금 있는 장 전부(차례만 바뀐 것)
 * 반환 { text, id? }(duplicate면 새 장 id)
 */
export function applyOp(text, op) {
  const spec = jsyaml.load(text);
  const slides = spec?.slides || [];
  const indexOf = (id) => {
    const at = slides.findIndex((s) => s.id === id);
    if (at < 0) throw new SpecEditError(`deck.yaml에 없는 장입니다: ${id}`);
    return at;
  };
  if (op.op === 'set' || op.op === 'unset') {
    const keys = op.deck ? ['deck', ...parsePath(op.path)] : ['slides', indexOf(op.slide), ...parsePath(op.path)];
    if (keys.length < 2 + (op.deck ? 0 : 1)) throw new SpecEditError(CANT);
    return { text: op.op === 'set' ? setValue(text, keys, op.value, { after: op.after }) : unsetValue(text, keys) };
  }
  if (op.op === 'order') {
    const now = slides.map((x) => x.id);
    const ids = op.ids || [];
    if (ids.length !== now.length || new Set(ids).size !== ids.length || ids.some((id) => !now.includes(id))) throw new SpecEditError('순서에 든 장이 지금 덱과 다릅니다');
    if (ids.every((id, i) => id === now[i])) return { text };
    const parts = slideBlocks(text);
    if (parts.blocks.length !== slides.length) throw new SpecEditError(CANT);
    const want = { ...spec, slides: ids.map((id) => slides[now.indexOf(id)]) };
    parts.blocks = ids.map((id) => parts.blocks[now.indexOf(id)]);
    const next = joinBlocks(parts);
    if (!same(next, want)) throw new SpecEditError(CANT);
    return { text: next };
  }
  if (!['move', 'remove', 'duplicate'].includes(op.op)) throw new SpecEditError(`모르는 연산입니다: ${op.op}`);
  const at = indexOf(op.slide);
  const parts = slideBlocks(text);
  if (parts.blocks.length !== slides.length) throw new SpecEditError(CANT);
  const want = structuredClone(spec);
  if (op.op === 'remove') {
    if (slides.length < 2) throw new SpecEditError('마지막 한 장은 지울 수 없습니다');
    parts.blocks.splice(at, 1);
    want.slides.splice(at, 1);
  } else if (op.op === 'move') {
    let to = op.to;
    if (op.before != null) to = indexOf(op.before) - (indexOf(op.before) > at ? 1 : 0);
    else if (op.after != null) to = indexOf(op.after) + (indexOf(op.after) < at ? 1 : 0);
    if (!Number.isInteger(to) || to < 0 || to >= slides.length) throw new SpecEditError('옮길 자리가 없습니다');
    if (to === at) return { text };
    parts.blocks.splice(to, 0, ...parts.blocks.splice(at, 1));
    want.slides.splice(to, 0, ...want.slides.splice(at, 1));
  } else {
    const id = op.id || nextId(op.slide, new Set(slides.map((s) => s.id)));
    if (!id || slides.some((s) => s.id === id)) throw new SpecEditError('복제할 장의 새 번호를 정하지 못했습니다');
    parts.blocks.splice(at + 1, 0, parts.blocks[at]);
    want.slides.splice(at + 1, 0, structuredClone(want.slides[at]));
    const mid = joinBlocks(parts);
    if (!same(mid, want)) throw new SpecEditError(CANT);
    return { text: setValue(mid, ['slides', at + 1, 'id'], id), id };
  }
  const next = joinBlocks(parts);
  if (!same(next, want)) throw new SpecEditError(CANT);
  return { text: next };
}

/**
 * 연산 여럿을 차례로 — 못 한 것은 건너뛰고 사유를 모은다(다른 연산은 계속).
 * 반환 { text, done: [연산(+ id)], failed: [{ op, reason }] }
 */
export function editSpecText(text, ops) {
  let out = text;
  const done = [];
  const failed = [];
  for (const op of ops) {
    try {
      const r = applyOp(out, op);
      out = r.text;
      done.push(r.id ? { ...op, id: r.id } : op);
    } catch (e) {
      if (!(e instanceof SpecEditError)) throw e;
      failed.push({ op, reason: e.message });
    }
  }
  return { text: out, done, failed };
}
