// 사실(facts.yaml)·출처(sources.yaml) 읽기와 장별 각주 번호 매기기.
// facts.yaml: [{ id: F-01, claim, value, unit, as_of, source: S-01, locator, quote, type: fact|estimate|derived|internal, calc, confidence, qid }]
// sources.yaml: [{ id: S-01, title, publisher, url, file, date, accessed, tier }]
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';

function readList(file) {
  if (!fs.existsSync(file)) return [];
  const data = yaml.load(fs.readFileSync(file, 'utf8')) || [];
  if (Array.isArray(data)) return data;
  // { F-01: {...} } 형태도 받는다
  return Object.entries(data).map(([id, v]) => ({ id, ...v }));
}

export function loadFacts(deckDir) {
  const dir = path.join(deckDir, '01_research');
  const facts = readList(path.join(dir, 'facts.yaml'));
  const sources = readList(path.join(dir, 'sources.yaml'));
  const F = new Map(facts.map((f) => [String(f.id), f]));
  const S = new Map(sources.map((s) => [String(s.id), s]));
  return { facts, sources, fact: (id) => F.get(String(id)), source: (id) => S.get(String(id)) };
}

/** '2025-06' → '2025.6', '2025-06-30' → '2025.6.30' */
export function fmtDate(d) {
  if (d == null) return '';
  const s = d instanceof Date ? d.toISOString().slice(0, 10) : String(d);
  const m = s.match(/^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/);
  if (!m) return s;
  return [m[1], m[2] && String(Number(m[2])), m[3] && String(Number(m[3]))].filter(Boolean).join('.');
}

/** 꼬리용 짧은 출처: 발행처(날짜). 제목까지 쓴 전체 표기는 출처 장에 모은다. */
export function shortCite(src) {
  if (!src) return '';
  const date = fmtDate(src.date);
  const who = src.publisher || src.title || '';
  return `${who}${date ? `(${date})` : ''}`;
}

/** 자료명이 발행처로 시작하면 발행처를 한 번만 쓴다 — 「Y사 Y사 회사 소개」(backlog #40). 반환 [발행처 | null, 자료명] */
export function publisherTitle(src = {}) {
  const pub = String(src.publisher || '').trim();
  const title = String(src.title || '').trim();
  const squash = (x) => x.replace(/\s+/g, '');
  if (pub && title && squash(title).startsWith(squash(pub))) return [null, title];
  return [pub || null, title || null];
}

/** 출처 장용 전체 표기 */
export function fullCite(src, opts = {}) {
  const [pub, title] = publisherTitle(src);
  const parts = [pub, title ? `「${title}」` : null, fmtDate(src.date)].filter(Boolean);
  let s = parts.join(', ');
  if (src.url) s += `. ${src.url}`;
  else if (src.file && opts.files !== 'hide') s += `. ${path.basename(String(src.file))}`;
  return s;
}

/**
 * 장 하나의 각주 추적. ref(factId) → 번호(출처 순서), use(factId) → 출처만 등록.
 * deckOrder: 덱 전체 출처 순서(출처 장용)를 함께 쌓는다.
 */
export function footnoteTracker(store, deckOrder, issues, where) {
  // 번호 규칙: 장에 출처가 둘 이상일 때만 번호를 단다. 번호는 장 안에 표시(위첨자)가 있는 출처에만,
  // 처음 나온 차례대로. 표시가 없는 출처(footnotes 목록 등)는 번호 없이 뒤에 붙인다.
  // ref()의 번호는 렌더 때(장의 build가 끝난 뒤) 정해진다 — build 중 반환값은 쓰지 않는다.
  const order = [];
  const sourceOf = (factId) => {
    const f = store.fact(factId);
    if (!f) {
      issues.push({ level: 'error', where, rule: 'RS', msg: `facts.yaml에 없는 사실 ID: ${factId}` });
      return null;
    }
    if (!f.source) {
      issues.push({ level: 'error', where, rule: 'RS', msg: `${factId}에 출처(source)가 없습니다` });
      return null;
    }
    if (!store.source(f.source)) issues.push({ level: 'error', where, rule: 'RS', msg: `sources.yaml에 없는 출처 ID: ${f.source}(${factId})` });
    return { sid: String(f.source), kind: f.type === 'estimate' || f.type === 'derived' ? f.type : null };
  };
  const add = (factId, mark) => {
    const s = sourceOf(factId);
    if (!s) return null;
    let o = order.find((x) => x.sid === s.sid);
    if (!o) {
      o = { sid: s.sid, kind: s.kind, marked: false };
      order.push(o);
    } else if (s.kind === 'estimate' || (s.kind === 'derived' && !o.kind)) o.kind = s.kind; // 같은 출처에 추정이 섞이면 추정이 이김
    if (mark) o.marked = true;
    if (!deckOrder.includes(s.sid)) deckOrder.push(s.sid);
    return o;
  };
  const numbered = () => (order.length > 1 ? order.filter((o) => o.marked) : []);
  const SUFFIX = { estimate: ' 기반 추정', derived: ' 집계' };
  const cite = (o) => `${shortCite(store.source(o.sid)) || o.sid}${SUFFIX[o.kind] || ''}`;
  return {
    /** 장 안에 위첨자로 표시하는 사실 → 번호(출처가 하나뿐이면 null = 표시 안 함) */
    ref(factId) {
      const o = add(factId, true);
      if (!o) return null;
      const k = numbered().indexOf(o);
      return k >= 0 ? k + 1 : null;
    },
    /** 표시 없이 출처 줄에만 올리는 사실 */
    use(factId) {
      add(factId, false);
    },
    /** 꼬리 문장: 출처: 1) A; 2) B; C — 번호는 표시가 있는 출처에만 */
    line() {
      if (!order.length) return '';
      const nums = numbered();
      const items = [...nums.map((o, i) => `${i + 1}) ${cite(o)}`), ...order.filter((o) => !nums.includes(o)).map(cite)];
      return `출처: ${items.join('; ')}`;
    },
    get count() {
      return order.length;
    },
  };
}

/**
 * 출처 표기 안 함(deck.citations: none) — 사실 ID · 출처 연결은 그대로 검사하고(RS-01 · AT-16), 화면에는 번호 · 출처 줄을 그리지 않는다.
 * 덱 출처 목록에도 넣지 않는다(출처 장 없음)
 */
export function silentTracker(store, issues, where) {
  const check = footnoteTracker(store, [], issues, where);
  return {
    ref(factId) {
      check.use(factId);
      return null;
    },
    use(factId) {
      check.use(factId);
    },
    line: () => '',
    count: 0,
  };
}

// ── 챕터 번호 출처(deck.citations: chapter) ─────────────────────────────
// 라벨 「챕터-순번」(예: 2-3). 키 = 챕터 × 출처 × 사실 종류 — 같은 챕터 안 같은 출처는 같은 번호이되,
// 집계와 추정이 섞이면 번호를 나눠 출처 표의 「구분」 칸이 하나로 읽히게 한다.
// 챕터 0(목차 앞 · 요약 장)은 본문에서 같은 키가 받은 라벨을 다시 쓰고, 없을 때만 0-n.
// 번호 매긴 섹션이 하나도 없는 덱(flat)은 챕터 없이 처음 나온 차례로 1 · 2 · 3.

export const KIND_LABEL = { fact: '원자료', derived: '집계', estimate: '추정', internal: '내부 자료' };

/** 장의 챕터: s.chapter → section 앞 숫자(「2.2 물동량」 → 2, 「CHAPTER 03」 → 3) → 0 */
export function chapterOf(s) {
  if (Number.isInteger(s.chapter)) return s.chapter;
  const t = String(s.section || '');
  const m = t.match(/^\s*(\d+)(?:[.\s]|$)/) || t.match(/chapter\s*0*(\d+)/i);
  return m ? Number(m[1]) : 0;
}

export function chapterRegistry(store, { flat = false } = {}) {
  const entries = new Map(); // key → { key, ch, sid, type, n, facts:Set, label }
  const perCh = new Map();
  let done = false;
  const keyOf = (ch, sid, type) => `${ch}|${sid}|${type}`;
  function assign(e) {
    if (e.label) return;
    if (e.ch === 0) {
      const body = [...entries.values()].filter((x) => x.ch > 0 && x.sid === e.sid && x.type === e.type && x.label).sort((a, b) => a.ch - b.ch || a.n - b.n)[0];
      if (body) {
        e.label = body.label;
        e.alias = true;
        return;
      }
    }
    const n = (perCh.get(e.ch) || 0) + 1;
    perCh.set(e.ch, n);
    e.n = n;
    e.label = flat ? String(n) : `${e.ch}-${n}`;
  }
  return {
    entries,
    flat,
    /** 장 하나의 추적기 — footnoteTracker와 같은 모양(ref · use · line · count) */
    tracker(s, issues) {
      const ch = chapterOf(s);
      const order = [];
      const shown = new Set(); // 위첨자로 이미 보인 항목 — 꼬리 줄에 다시 적지 않는다(장 아래 출처 줄 없음 · 사용자 결정 2026-12-08)
      const add = (factId) => {
        const f = store.fact(factId);
        if (!f) {
          issues.push({ level: 'error', where: s.id, rule: 'RS', msg: `facts.yaml에 없는 사실 ID: ${factId}` });
          return null;
        }
        if (!f.source) {
          issues.push({ level: 'error', where: s.id, rule: 'RS', msg: `${factId}에 출처(source)가 없습니다` });
          return null;
        }
        if (!store.source(f.source)) issues.push({ level: 'error', where: s.id, rule: 'RS', msg: `sources.yaml에 없는 출처 ID: ${f.source}(${factId})` });
        const k = keyOf(ch, String(f.source), f.type || 'fact');
        let e = entries.get(k);
        if (!e) {
          e = { key: k, ch, sid: String(f.source), type: f.type || 'fact', facts: new Set() };
          entries.set(k, e);
        }
        e.facts.add(String(factId));
        if (flat || ch > 0 || done) assign(e); // 본문은 처음 나온 차례로 바로 번호. 챕터 0은 finalize 뒤에(flat은 모두 바로)
        if (!order.includes(e)) order.push(e);
        return e;
      };
      return {
        ref(factId) {
          const e = add(factId);
          if (e) shown.add(e);
          return e && e.label ? e.label : null;
        },
        use(factId) {
          add(factId);
        },
        line() {
          const num = (l) => (l.includes('-') ? l.split('-').map(Number) : [0, Number(l)]);
          const labels = [...new Set(order.filter((e) => !shown.has(e)).map((e) => e.label).filter(Boolean))].sort((x, y) => num(x)[0] - num(y)[0] || num(x)[1] - num(y)[1]);
          return labels.length ? `출처 ${labels.join(' · ')}` : '';
        },
        get count() {
          return order.length;
        },
        get pending() {
          return order.some((e) => !e.label);
        },
      };
    },
    /** 챕터 0 라벨을 정한다 — 본문 장을 모두 지은 뒤 부른다 */
    finalize() {
      done = true;
      for (const e of entries.values()) if (e.ch === 0) assign(e);
    },
    /** 출처 표 행: 챕터 순 · 번호 순(같은 라벨을 다시 쓴 챕터 0 항목은 빼고) */
    rows() {
      return [...entries.values()].filter((e) => !e.alias && e.label).sort((a, b) => a.ch - b.ch || a.n - b.n);
    },
  };
}

/** 출처 표 한 행의 칸: 번호 · 자료 · 위치 · 구분 · 기준 기간 · 산출 */
export function sourceRow(store, e) {
  const src = store.source(e.sid) || {};
  const facts = [...e.facts].map((id) => store.fact(id)).filter(Boolean);
  const who = publisherTitle(src).filter(Boolean).join(' ');
  let period = src.period ? String(src.period) : '';
  if (!period) {
    const ds = [...new Set(facts.map((f) => fmtDate(f.as_of)).filter(Boolean))].sort();
    period = ds.length ? (ds.length > 1 ? `${ds[0]}–${ds[ds.length - 1]}` : ds[0]) : fmtDate(src.date);
  }
  const DEFAULT_METHOD = { derived: '원자료 전수 집계', estimate: '가정 포함 계산', fact: '', internal: '' };
  return [e.label, who || e.sid, src.location || '', KIND_LABEL[e.type] || e.type, period, src.method || DEFAULT_METHOD[e.type] || ''];
}
