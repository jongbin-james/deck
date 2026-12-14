// 요소 ↔ 원본 칸 지도 — 그린 요소(글 문단 · 표 칸 · 차트)가 deck.yaml 그 장의 어느 칸에서 왔는지 붙인다.
// 쓰는 곳: 작업 화면에서 바로 고치기(누른 자리 → 고칠 칸) · PowerPoint에서 고친 파일 되읽기(바뀐 글 → 고칠 칸). layout.json의 src가 이것.
//
// 붙이는 법
//   글     문단의 원문(강조 · 출처 표기가 든 그대로)이 그 장의 글 칸 하나와 같으면 그 칸. 같은 글이 여러 칸에 있으면
//          요소 이름의 번호(card2 · col1.v3)와 칸 경로의 번호(items[1] · rows[2])가 맞는 것을 고른다 — 못 고르면 붙이지 않는다
//   표     칸 자리(행 · 열)로 — 머리 행은 columns[c].label, 본문은 rows[r][c] 또는 rows[r].cells[c]
//   차트   차트 칸의 경로 — 범주 · 계열 · 값은 그 아래 categories[i] · series[k].name · series[k].values[i]
// 패턴이 글을 지어낸 문단(「단위: %」 · 출처 줄 · 합친 글)은 붙지 않는다 — 고칠 수 없는 글이다.
// 경로는 그 장 기준(「cards.items[1].desc」). 덱 원본을 고치는 쪽(spec-edit.js)이 같은 경로를 받는다.

/** 글로 그려지지 않는 칸 — 같은 글자가 우연히 화면 글과 같아도 잇지 않는다 */
const NOT_TEXT = new Set(['id', 'pattern', 'chapter', 'icon', 'src', 'type', 'kind', 'fit', 'align', 'crop', 'axis', 'fact', 'facts', 'footnotes', 'notes', 'tone', 'highlight', 'layout', 'ratio', 'width', 'emphasis']);

const join = (base, key) => (typeof key === 'number' ? `${base}[${key}]` : base ? `${base}.${key}` : key);

/** 장 스펙의 글 · 숫자 잎 → [{ path, value, nums: 경로 속 번호(1부터) }] (적힌 순서) */
export function leaves(node, path = '', out = [], nums = []) {
  if (node == null) return out;
  if (Array.isArray(node)) {
    node.forEach((v, i) => leaves(v, join(path, i), out, [...nums, i + 1]));
  } else if (typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) if (!NOT_TEXT.has(k)) leaves(v, join(path, k), out, nums);
  } else if (typeof node === 'string' || typeof node === 'number') {
    out.push({ path, value: node, nums });
  }
  return out;
}

/** 경로 글 → 칸 이름 배열(「a.b[2].c」 → ['a', 'b', 2, 'c']) */
export function parsePath(p) {
  const out = [];
  for (const m of String(p).matchAll(/([^.[\]]+)|\[(\d+)\]/g)) out.push(m[2] != null ? Number(m[2]) : m[1]);
  return out;
}

/** 객체에서 경로의 값 */
export function getAt(obj, p) {
  let cur = obj;
  for (const k of parsePath(p)) {
    if (cur == null) return undefined;
    cur = cur[k];
  }
  return cur;
}

/** 장 스펙 안에서 그 객체(같은 참조)가 놓인 경로 — 차트 · 표 칸을 찾는다. 없으면 null */
export function pathOf(root, target, path = '') {
  if (root === target) return path;
  if (root == null || typeof root !== 'object') return null;
  if (Array.isArray(root)) {
    for (let i = 0; i < root.length; i++) {
      const hit = pathOf(root[i], target, join(path, i));
      if (hit != null) return hit;
    }
    return null;
  }
  for (const [k, v] of Object.entries(root)) {
    const hit = pathOf(v, target, join(path, k));
    if (hit != null) return hit;
  }
  return null;
}

const idNums = (id, slideId) => (String(id).slice(slideId.length).match(/\d+/g) || []).map(Number);
/** 이름 낱말(숫자 · 복수형 s를 뗀 소문자) — 요소 이름 「aside1.value」와 칸 경로 「aside[0].value」가 같은 낱말을 쓴다 */
const words = (str) => new Set((String(str).toLowerCase().match(/[a-z]+/g) || []).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)));
/** 요소 이름의 번호와 칸 경로의 번호가 뒤에서부터 몇 개 맞나 */
function affinity(a, b) {
  let n = 0;
  for (let i = 1; i <= Math.min(a.length, b.length); i++) if (a[a.length - i] === b[b.length - i]) n += 1;
  return n;
}
/** 같은 글이 여러 칸에 있을 때의 점수 — 이름 낱말이 먼저, 번호가 다음 */
function closeness(el, slideId, cand) {
  const mine = words(String(el.id).slice(slideId.length));
  let named = 0;
  for (const w of words(cand.path)) if (mine.has(w)) named += 1;
  return named * 10 + affinity(idNums(el.id, slideId), cand.nums);
}

/** 같은 값을 가진 이웃 칸 묶음 — 가장 가까운 칸에서 시작해 번호가 이어지는 같은 모양의 칸들 */
function sameRun(cands, scores) {
  const shape = (p) => p.replace(/\[\d+\]/g, '[]');
  const last = (c) => c.nums[c.nums.length - 1] ?? 0;
  const best = cands[scores.indexOf(Math.max(...scores))];
  const sib = cands.filter((c) => shape(c.path) === shape(best.path)).sort((a, b) => last(a) - last(b));
  const at = sib.indexOf(best);
  let [lo, hi] = [at, at];
  while (lo > 0 && last(sib[lo - 1]) === last(sib[lo]) - 1) lo -= 1;
  while (hi < sib.length - 1 && last(sib[hi + 1]) === last(sib[hi]) + 1) hi += 1;
  const run = sib.slice(lo, hi + 1).map((c) => c.path);
  return run.length > 1 ? run : run[0];
}

/**
 * 한 장의 요소에 원본 칸을 붙인다(els를 고친다).
 *   글 요소   el.src = [문단마다 경로 | 경로 배열(한 글이 여러 칸을 함께 대표 — 간트의 묶음 이름) | null]
 *   표 요소   el.src = { table: 경로, cells: [[경로 | null]] }
 *   차트 요소 el.src = { chart: 경로 }
 * 패턴이 미리 붙인 것(el.src가 이미 있음)은 그대로 둔다.
 * opts = { charts: [{ id, chart }], tables: [{ id, table }] } — slideCharts · slideTables 결과
 */
export function attachSources(s, els, { charts = [], tables = [] } = {}) {
  const all = leaves(s);
  const byValue = new Map();
  for (const l of all) {
    const k = String(l.value);
    (byValue.get(k) || byValue.set(k, []).get(k)).push(l);
  }
  const taken = new Map(); // 경로 → 쓴 횟수(같은 글 여러 칸일 때 앞에서부터 나눠 준다)
  const pick = (raw, el) => {
    const cands = byValue.get(String(raw)) || byValue.get(String(raw).trim());
    if (!cands) return null;
    if (cands.length === 1) return cands[0].path;
    if (el.srcSame) return sameRun(cands, cands.map((c) => closeness(el, s.id, c)));
    const scored = cands.map((c) => ({ c, score: closeness(el, s.id, c), used: taken.get(c.path) || 0 }));
    const best = Math.max(...scored.map((x) => x.score));
    const top = scored.filter((x) => x.score === best);
    // 번호로 하나가 가려지면 그것. 여럿이 같으면 아직 안 쓴 것 가운데 첫째 — 그것도 여럿이면 번호로 가린 것이 아니라 못 고른 것
    if (top.length === 1) return top[0].c.path;
    const fresh = top.filter((x) => !x.used);
    if (best > 0 && fresh.length) return fresh[0].c.path;
    return fresh.length === 1 ? fresh[0].c.path : null;
  };
  const chartPath = new Map(charts.map((c) => [c.id, pathOf(s, c.chart)]));
  const tablePath = new Map(tables.map((t) => [t.id, pathOf(s, t.table)]));
  for (const el of els) {
    if (el.src !== undefined) continue;
    if (el.kind === 'text' && el.layout?.paras) {
      const src = el.layout.paras.map((p) => {
        const path = pick(p.text, el);
        for (const one of [path].flat()) if (one) taken.set(one, (taken.get(one) || 0) + 1);
        return path;
      });
      if (src.some(Boolean)) el.src = src;
    } else if (el.kind === 'table' && tablePath.get(el.id) != null) {
      const base = tablePath.get(el.id);
      const t = getAt(s, base);
      const rows = t?.rows || [];
      el.src = {
        table: base,
        cells: (el.args?.cells || []).map((row, ri) => row.map((cell, ci) => {
          if (!cell) return null;
          if (ri === 0) return t?.columns?.[ci]?.label != null ? `${base}.columns[${ci}].label` : null;
          const r = rows[ri - 1];
          if (r == null) return null;
          return Array.isArray(r) ? (r[ci] != null ? `${base}.rows[${ri - 1}][${ci}]` : null) : r.cells?.[ci] != null ? `${base}.rows[${ri - 1}].cells[${ci}]` : null;
        })),
      };
    } else if (el.kind === 'chart' && chartPath.get(el.id) != null) {
      el.src = { chart: chartPath.get(el.id) };
    } else if (el.plot?.of && chartPath.get(el.plot.of) != null) {
      el.src = { chart: chartPath.get(el.plot.of) };
    }
  }
  return els;
}

/** 지도율 — 본문 글 문단 가운데 원본 칸이 붙은 비율. 반환 { total, mapped, missing: [{ slide, id, text }] } */
export function coverage(slides) {
  const out = { total: 0, mapped: 0, missing: [] };
  for (const b of slides) {
    for (const el of b.els) {
      if (el.kind !== 'text' || !el.layout?.paras) continue;
      el.layout.paras.forEach((p, i) => {
        if (!String(p.plain || '').trim()) return;
        out.total += 1;
        if (el.src?.[i]) out.mapped += 1;
        else out.missing.push({ slide: b.s.id, id: el.id, text: p.text });
      });
    }
  }
  return out;
}
