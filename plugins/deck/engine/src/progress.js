// 진행 상태 기계 — 5단계 · 사용자 확인 2번(목차 · 시안). progress.json은 이 모듈로만 바꾼다(훅이 직접 수정을 막음).
// done N: 기계 조건 검사 + 사람 조건은 --confirm "사유". 확인 단계는 승인한 산출물의 해시를 남기고,
// 뒤 단계를 끝낼 때 해시가 달라졌으면(승인 뒤 수정) 다시 승인을 요구한다.
// profile — lite(배포판 기본) · lab(개발용: 평가자 · 학습 고리 조건이 더해짐). 정본은 프로젝트의 deck.config.yaml
// 판 — 04_out/work(작업본, render가 덮어씀) · 04_out/vN(사용자에게 보여 준 판, snapshot이 고정)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { LOOKS, PROJECT, ROOT, SIZES, readFrontmatter } from './tokens.js';
import { briefChoices } from './intake.js';
import { quickMax } from './intake.js';
import { fixedCopy } from './story-apply.js';
import { flowGaps, SPINE_MIN_BODY } from './story.js';

export const SCHEMA = 2;
export const WORK = 'work';
export const STAGES = [
  { id: 1, name: '착수', gate: null, owner: '메인 · deck-intake(입력 화면 또는 선택 창)', lab: '' },
  { id: 2, name: '리서치', gate: null, owner: '메인 · researcher(보강 · 전면일 때)', lab: '' },
  { id: 3, name: '목차', gate: '목차', owner: '메인 · deck-storyline', lab: 'story-critic · fact-checker' },
  { id: 4, name: '시안', gate: '시안', owner: 'slide-composer → render → snapshot', lab: 'design-critic' },
  { id: 5, name: '수정·마무리', gate: null, owner: '메인 · deck-feedback', lab: '학습 고리 · 디자인 기록' },
];
export const RESEARCH = briefChoices('research'); // none · augment · full

const today = () => new Date().toISOString().slice(0, 10);
const now = () => new Date().toISOString().slice(0, 16).replace('T', ' ');
const sha = (files) => {
  const h = crypto.createHash('sha256');
  for (const f of files) h.update(fs.existsSync(f) ? fs.readFileSync(f) : Buffer.from(`missing:${f}`));
  return h.digest('hex').slice(0, 16);
};
const p = (deck, ...parts) => path.join(deck, ...parts);
const exists = (f) => fs.existsSync(f);
const read = (f) => (exists(f) ? fs.readFileSync(f, 'utf8') : '');

/** lite | lab — 환경변수 DECK_PROFILE이 이기고, 없으면 프로젝트의 deck.config.yaml, 없으면 lite */
export function profile() {
  if (['lite', 'lab'].includes(process.env.DECK_PROFILE)) return process.env.DECK_PROFILE;
  try {
    const c = yaml.load(read(path.join(PROJECT, 'deck.config.yaml'))) || {};
    return c.profile === 'lab' ? 'lab' : 'lite';
  } catch {
    return 'lite';
  }
}
export const isLab = () => profile() === 'lab';

/** 사용자에게 보여 준 판(v1, v2 …)을 차례로 */
export function snapshots(deck) {
  const out = p(deck, '04_out');
  if (!exists(out)) return [];
  return fs.readdirSync(out).filter((d) => /^v\d+$/.test(d)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}
export function latestSnapshot(deck) {
  const vs = snapshots(deck);
  return vs.length ? vs[vs.length - 1] : null;
}
const mtime = (f) => (exists(f) ? fs.statSync(f).mtimeMs : 0);

function brief(deck) {
  try {
    return readFrontmatter(read(p(deck, 'brief.md'))) || {};
  } catch {
    return null;
  }
}
export function researchOf(deck) {
  const r = String(brief(deck)?.research || '').trim();
  return RESEARCH.includes(r) ? r : 'none';
}

/** 빠른 모드 — 목차 확인을 건너뛰고 시안에서 목차까지 한 번에 확인받는다(brief.flow: quick) */
export const isQuick = (deck) => brief(deck)?.flow === 'quick';

/** 확인 단계(목차 · 시안)의 승인 대상 해시 — 작업 화면이 「무엇을 보고 답했는지」를 함께 싣는다 */
export const gateHash = (deck, gate) => sha(gateFiles(deck, gate));

/** 확인 단계마다 승인 대상 파일 */
export function gateFiles(deck, gate) {
  const story = [p(deck, '02_story', 'storyline.md'), p(deck, '01_research', 'facts.yaml')];
  if (gate === '목차') return story;
  if (gate === '시안') {
    const v = latestSnapshot(deck);
    return [v ? p(deck, '04_out', v, 'deck.pptx') : p(deck, '04_out', 'missing'), ...(isQuick(deck) ? story : [])];
  }
  return [];
}

function feedbackItems(deck) {
  const f = p(deck, '05_qa', 'feedback.jsonl');
  if (!exists(f)) return [];
  const items = new Map();
  for (const line of read(f).split('\n')) {
    if (!line.trim()) continue;
    const ev = JSON.parse(line);
    if (ev.op === 'add') items.set(ev.id, { ...ev, status: '열림' });
    else if (ev.op === 'close' && items.has(ev.id)) Object.assign(items.get(ev.id), { status: '닫힘', resolution: ev.note, closed_at: ev.at, lesson: ev.lesson || null, once: ev.once || null });
    else if (ev.op === 'reject' && items.has(ev.id)) Object.assign(items.get(ev.id), { status: '반려', resolution: ev.note, closed_at: ev.at });
  }
  return [...items.values()];
}

/** 작업 화면의 새 덱에서 사용자가 고른 값 */
function onScreen(deck, key) {
  try {
    return JSON.parse(read(p(deck, 'intake.json'))).values[key];
  } catch {
    return undefined;
  }
}
/** 조사를 골랐나 — 그때는 화면이 금지어나 「없음」을 필수로 받는다 */
const askedOnScreen = (deck) => RESEARCH.slice(1).includes(onScreen(deck, 'research'));

/**
 * 단계별 완료 조건. 반환: [[설명, true|false|null(사람 확인)]]
 * lab 조건은 설명 앞에 「[lab]」을 붙인다(stagesTable이 둘을 나눠 보임).
 */
export function checks(deck, n, { lab = isLab() } = {}) {
  const rows = [];
  const add = (desc, ok) => rows.push([desc, ok]);
  const addLab = (desc, ok) => lab && rows.push([`[lab] ${desc}`, ok]);
  if (n === 1) {
    const parsed = brief(deck);
    const b = parsed || {};
    add('brief.md 앞머리를 읽을 수 있음', !!parsed);
    for (const k of ['title', 'purpose', 'mode', 'size', 'length', 'research']) add(`brief.${k} 채움`, !!String(b[k] ?? '').trim());
    add(`brief.mode는 ${briefChoices('mode').join(' 또는 ')}`, briefChoices('mode').includes(b.mode));
    add(`brief.size는 ${SIZES.join('|')}`, SIZES.includes(String(b.size)));
    add(`brief.research는 ${RESEARCH.join('|')}`, RESEARCH.includes(String(b.research)));
    add('brief.confidential_terms 칸 있음(없으면 [])', Array.isArray(b.confidential_terms));
    // 조사를 고르면 웹 검색이 묻지 않고 나간다 — 금지어가 비었으면 사용자가 「없음」이라고 한 것인지 확인한다(화면에서 조사를 골랐으면 화면이 이미 받았다)
    if (RESEARCH.slice(1).includes(String(b.research)) && Array.isArray(b.confidential_terms) && !b.confidential_terms.length && !askedOnScreen(deck)) add('검색 금지어 「없음」 — 사용자에게 물어 확인함(조사를 고른 덱)', null);
    const acc = b.brand?.accent;
    add('brief.brand.accent는 비우거나 6자리 hex', !!parsed && (!acc || /^#?[0-9A-Fa-f]{6}$/.test(String(acc))));
    add(`brief.citations는 비우거나 ${briefChoices('citations').join('|')}`, !b.citations || briefChoices('citations').includes(String(b.citations)));
    add(`brief.effort(작업 깊이)는 비우거나 ${briefChoices('effort').join('|')}`, !b.effort || briefChoices('effort').includes(String(b.effort)));
    add(`brief.look(모습)은 비우거나 ${LOOKS.join('|')}`, !b.look || LOOKS.includes(String(b.look)));
    add(`brief.flow(확인 방식)는 비우거나 standard|quick, quick은 본문 ${quickMax()}장 이하에서만`, !b.flow || b.flow === 'standard' || (b.flow === 'quick' && Number(b.length) <= quickMax()));
    const logo = b.brand?.logo;
    add('brief.brand.logo는 비우거나 덱 폴더 안 PNG · JPG 파일', !logo || (/\.(png|jpe?g)$/i.test(String(logo)) && exists(p(deck, String(logo)))));
    const tpl = b.brand?.template;
    if (tpl) add('brief.brand.template(회사 양식)은 덱 폴더 안 파일 — bin/deck template이 만든다', exists(p(deck, String(tpl))));
  }
  if (n === 2) {
    const research = researchOf(deck);
    const fx = p(deck, '01_research', 'facts.yaml');
    if (research !== 'none') {
      const qs = read(p(deck, '01_research', 'questions.md'));
      add('questions.md에 질문 1개 이상(리서치를 고른 덱)', (qs.match(/^\|\s*Q\d+/gm) || []).length >= 1);
    }
    add('facts.yaml 있음(받은 자료만이면 메인이 정리 · 숫자가 없으면 빈 목록)', exists(fx));
    add('sources.yaml 있음', exists(p(deck, '01_research', 'sources.yaml')));
    const r = exists(fx) ? factsCheck(deck) : { errors: ['facts.yaml 없음'], facts: 0 };
    add(`facts check 통과${r.errors.length ? ` — ${r.errors.slice(0, 3).join(' / ')}` : ''}`, exists(fx) && r.errors.length === 0 && (research === 'none' || r.facts > 0));
  }
  if (n === 3) {
    const st = read(p(deck, '02_story', 'storyline.md'));
    add('storyline.md에 장 3개 이상(### sNN)', (st.match(/^###\s+s\d{2}/gm) || []).length >= 3);
    const g = flowGaps(st);
    if (g.body.length >= SPINE_MIN_BODY) add(`본문 ${SPINE_MIN_BODY}장 이상이면 「## 줄거리」(청중 질문 · 섹션 주장)가 있음`, !!g.spine?.sections.length);
    add(`본문 장마다 「- 목표:」 있음${g.noGoal.length ? ` — 없음: ${g.noGoal.slice(0, 8).join(', ')}${g.noGoal.length > 8 ? ' …' : ''}` : ''}`, g.body.length > 0 && g.noGoal.length === 0);
    add(`본문 장마다(본문 첫 장 제외) 「- 잇기:」 있음${g.noLink.length ? ` — 없음: ${g.noLink.slice(0, 8).join(', ')}${g.noLink.length > 8 ? ' …' : ''}` : ''}`, g.noLink.length === 0);
    const ids = [...new Set(st.match(/F-\d+[a-z]?/g) || [])];
    const known = new Set(loadFactList(deck).map((f) => String(f.id)));
    const missing = ids.filter((i) => !known.has(i));
    add(`스토리라인이 인용한 사실이 모두 facts.yaml에 있음${missing.length ? ` — 없음: ${missing.join(', ')}` : ''}`, missing.length === 0);
    const crit = read(p(deck, '02_story', 'story-critique.md'));
    addLab('story-critique.md 있음(story-critic 결과)', !!crit.trim());
    addLab('story-critique 마지막 줄이 「전 축 PASS」이거나 남은 FAIL을 목차 확인에서 알림', /전 축 PASS\s*$/.test(crit.trim()) ? true : null);
    if (ids.length) addLab('factcheck.md 마지막 줄이 「FAIL 0」', /FAIL 0\s*$/.test(read(p(deck, '02_story', 'factcheck.md')).trim()));
    if (!isQuick(deck)) add('목차 확인 — 사용자가 목차(제목 목록 · 핵심 수치)를 승인함', null);
    else if (onScreen(deck, 'flow') !== 'quick') add('빠른 모드 — 목차를 따로 확인하지 않기로 사용자가 정함(새 덱 화면에서 고르지 않은 덱)', null);
  }
  if (n === 4) {
    const spec = p(deck, '03_spec', 'deck.yaml');
    add('03_spec/deck.yaml 있음', exists(spec));
    const work = p(deck, '04_out', WORK);
    const pptx = p(work, 'deck.pptx');
    add('작업본 deck.pptx가 deck.yaml보다 새것(deck render)', exists(pptx) && exists(spec) && mtime(pptx) >= mtime(spec));
    let issues = null;
    try {
      issues = JSON.parse(read(p(work, 'issues.json')));
    } catch {}
    const errs = (issues || []).filter((i) => i.level === 'error');
    add(`빌드 오류 0${errs.length ? ` — ${errs.length}건` : ''}`, !!issues && errs.length === 0);
    let auto = null;
    try {
      auto = JSON.parse(read(p(deck, '05_qa', WORK, 'auto-report.json')));
    } catch {}
    add('작업본 deck check PASS', !!auto && auto.ok === true);
    const lint = lintDeck ? lintDeck(deck) : null;
    const fixed = fixedCopy(read(p(deck, '02_story', 'storyline.md')));
    if (lint) {
      // 사용자가 화면에서 직접 고친 제목 · 부제는 글 규칙(CP · AT)에 걸려도 막지 않는다. 자리를 넘는 것(DS-30 · 제목 3줄)은 그대로 막는다
      const names = { 제목: ['제목', 'title'], 부제: ['부제', 'lead', 'subtitle', 'sub'] };
      const own = (i) => /^(CP|AT)-/.test(i.rule) && !/줄입니다/.test(i.msg) && Object.keys(fixed.get(i.where.split('.')[0]) || {}).some((k) => names[k].includes(i.where.split('.')[1]));
      const errors = lint.results.flatMap((r) => r.items).filter((i) => i.level === 'error' && !own(i)).length;
      add(`deck lint 오류 0${errors ? ` — ${errors}건` : ''}`, errors === 0);
    }
    {
      const plain = (v) => String(v ?? '').replace(/\[\^[^\]]+\]/g, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
      let slides = [];
      try {
        slides = yaml.load(read(spec))?.slides || [];
      } catch {}
      const off = [...fixed].filter(([id, f]) => {
        const s = slides.find((x) => x.id === id);
        return s && ((f['제목'] && plain(s.title) !== plain(f['제목'])) || (f['부제'] && plain(s.lead ?? s.subtitle ?? s.sub) !== plain(f['부제'])));
      }).map(([id]) => id);
      add(`사용자가 고친 제목 · 부제(storyline의 「- 고정:」)를 그대로 씀${off.length ? ` — 다름: ${off.join(', ')}` : ''}`, off.length === 0);
    }
    // 시각 중심(DESIGN.md §4.1): 본문 아래가 크게 빈 장 · 표만 있는 장이 남으면 완료가 아니다
    const empty = (issues || []).filter((i) => i.rule === 'DS-41').map((i) => i.slide);
    add(`본문 안이 크게 빈 장 없음(DS-41)${empty.length ? ` — ${empty.join(', ')}` : ''}`, !!issues && empty.length === 0);
    const hollow = (issues || []).filter((i) => i.rule === 'DS-46').map((i) => i.slide);
    add(`속 빈 면 없음(DS-46)${hollow.length ? ` — ${hollow.join(', ')}` : ''}`, !!issues && hollow.length === 0);
    if (lint) {
      const tableOnly = lint.results.flatMap((r) => r.items).filter((i) => i.rule === 'DS-40').map((i) => i.where);
      add(`표만 있는 장 없음(DS-40)${tableOnly.length ? ` — ${tableOnly.join(', ')}` : ''}`, tableOnly.length === 0);
    }
    const v = latestSnapshot(deck);
    add(`작업본을 판으로 고정함(deck snapshot)${v ? ` — ${v}` : ''}`, !!v && exists(pptx) && sha([p(deck, '04_out', v, 'deck.pptx')]) === sha([pptx]));
    const crit = v ? read(p(deck, '05_qa', v, 'critique.md')) : '';
    addLab(`05_qa/${v || 'vN'}/critique.md 있음(design-critic 결과)`, !!crit);
    addLab('critique 마지막 줄이 「전 축 PASS」이거나 남은 FAIL을 시안 확인에서 알림', /전 축 PASS\s*$/.test(crit.trim()) ? true : null);
    add('시안 확인 — 사용자가 시안을 승인함', null);
  }
  if (n === 5) {
    const items = feedbackItems(deck);
    const open = items.filter((i) => i.status === '열림');
    add(`피드백 모두 닫힘${open.length ? ` — 열림 ${open.length}건` : ''}`, open.length === 0);
    const unlearned = items.filter((i) => i.status === '닫힘' && !i.lesson && !i.once).map((i) => i.id);
    addLab(`닫힌 피드백마다 교훈 판정(L-ID 또는 일회성 사유)${unlearned.length ? ` — 없음: ${unlearned.join(', ')}` : ''}`, unlearned.length === 0);
    const fin = p(deck, 'final');
    const files = exists(fin) ? fs.readdirSync(fin) : [];
    const noPdf = /^pdf: none$/m.test(read(path.join(fin, 'VERSION')));
    add(`final/에 pptx${noPdf ? '(PowerPoint 연동 없음 — PDF 생략)' : '·pdf'} 있음(deck finalize)`, files.some((f) => f.endsWith('.pptx')) && (noPdf || files.some((f) => f.endsWith('.pdf'))));
    addLab('library/design-log.md에 이 덱 기록', read(path.join(ROOT, 'library', 'design-log.md')).includes(path.basename(deck)));
    add('사용자가 최종본을 확인함', null);
  }
  return rows;
}

// lint는 순환 import를 피하려고 주입받는다(cli가 setLinter로 넣음)
let lintDeck = null;
export function setLinter(fn) {
  lintDeck = fn;
}

// ── facts ──────────────────────────────────────────────
function loadYaml(f) {
  if (!exists(f)) return [];
  const d = yaml.load(read(f)) || [];
  return Array.isArray(d) ? d : Object.entries(d).map(([id, v]) => ({ id, ...v }));
}
export function loadFactList(deck) {
  return loadYaml(p(deck, '01_research', 'facts.yaml'));
}

export const FACT_TYPES = ['fact', 'estimate', 'derived', 'internal'];

/** facts.yaml · sources.yaml 무결성 */
export function factsCheck(deck) {
  const errors = [];
  const warns = [];
  const facts = loadFactList(deck);
  const sources = loadYaml(p(deck, '01_research', 'sources.yaml'));
  const sids = new Set(sources.map((s) => String(s.id)));
  const seen = new Set();
  for (const f of facts) {
    const id = String(f.id || '');
    if (!/^F-\d+[a-z]?$/.test(id)) errors.push(`사실 ID 형식(F-01): ${id || '(없음)'}`);
    if (seen.has(id)) errors.push(`사실 ID 중복: ${id}`);
    seen.add(id);
    if (!f.claim) errors.push(`${id}: claim 없음`);
    if (!FACT_TYPES.includes(f.type)) errors.push(`${id}: type은 ${FACT_TYPES.join('|')}`);
    if (!f.source) errors.push(`${id}: source 없음(RS-01)`);
    else if (!sids.has(String(f.source))) errors.push(`${id}: sources.yaml에 없는 출처 ${f.source}`);
    if (f.type === 'fact' && !f.quote && !f.locator) warns.push(`${id}: 원문 인용(quote)이나 위치(locator)가 없음(RS-03)`);
    if (f.type === 'estimate' && !f.calc && !f.locator) warns.push(`${id}: 추정인데 calc(식·가정)나 locator가 없음(RS-05)`);
    if (f.type === 'derived' && (!f.calc || !f.locator)) errors.push(`${id}: 자료 집계(derived)는 calc(범위·필터·식)와 locator(파일·시트·열)가 모두 있어야 함(RS-11)`);
    if (!['high', 'medium', 'low'].includes(f.confidence)) warns.push(`${id}: confidence는 high|medium|low`);
    if (f.value != null && f.type !== 'internal' && !f.as_of && !f.source) warns.push(`${id}: 기준일(as_of) 없음`);
  }
  const sseen = new Set();
  for (const s of sources) {
    const id = String(s.id || '');
    if (!/^S-\d+$/.test(id)) errors.push(`출처 ID 형식(S-01): ${id || '(없음)'}`);
    if (sseen.has(id)) errors.push(`출처 ID 중복: ${id}`);
    sseen.add(id);
    if (!s.publisher && !s.title) errors.push(`${id}: publisher·title 둘 다 없음`);
    if (!s.url && !s.file) warns.push(`${id}: url·file 둘 다 없음 — 다시 찾을 수 없음`);
    if (!s.date) warns.push(`${id}: date 없음(RS-04)`);
    if (![1, 2, 3].includes(Number(s.tier))) warns.push(`${id}: tier는 1|2|3`);
    if (s.url && !s.accessed) warns.push(`${id}: url 출처에 조회일(accessed) 없음(RS-04)`);
  }
  const byUrl = new Map();
  for (const s of sources) if (s.url) byUrl.set(s.url, [...(byUrl.get(s.url) || []), s.id]);
  for (const [url, ids] of byUrl) if (ids.length > 1) warns.push(`같은 출처가 여러 ID: ${ids.join(', ')} (${url}) — 하나로 합치세요`);
  const used = new Set(facts.map((f) => String(f.source)));
  for (const s of sources) if (!used.has(String(s.id))) warns.push(`${s.id}: 어느 사실도 쓰지 않는 출처`);
  return { errors, warns, facts: facts.length, sources: sources.length };
}

/** 01_research/facts/{qid}.yaml · sources/{qid}.yaml → facts.yaml · sources.yaml (ID 검사).
 * 같은 ID가 질문 파일 둘에 다른 내용으로 있으면 번호가 겹친 것, 한 파일에만 있는데 합본과 다르면 내용이 바뀐 것 — 바뀐 것은 update에 적은 ID만 덮는다 */
const sorted = (v) => (v && typeof v === 'object' && !(v instanceof Date) ? (Array.isArray(v) ? v.map(sorted) : Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])]))) : v);
const sameItem = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const cellText = (v) => (v === undefined ? '(없음)' : JSON.stringify(v));
export function factsMerge(deck, { update = [] } = {}) {
  const dir = p(deck, '01_research');
  const merged = { facts: loadYaml(p(dir, 'facts.yaml')), sources: loadYaml(p(dir, 'sources.yaml')) };
  const added = { facts: 0, sources: 0, updated: [] };
  const clashes = [];
  const diffs = [];
  for (const kind of ['facts', 'sources']) {
    const sub = p(dir, kind);
    if (!exists(sub)) continue;
    const have = new Map(merged[kind].map((x) => [String(x.id), x]));
    const from = new Map(); // ID → 처음 나온 질문 파일
    for (const f of fs.readdirSync(sub).filter((x) => /\.ya?ml$/.test(x)).sort()) {
      for (const item of loadYaml(p(sub, f))) {
        const id = String(item.id);
        const first = from.get(id);
        if (first && !sameItem(first.item, item)) clashes.push(`${id}(${first.f} ↔ ${f})`);
        if (first) continue;
        from.set(id, { f, item });
        const old = have.get(id);
        if (old) {
          if (sameItem(old, item)) continue;
          if (update.includes(id)) {
            merged[kind][merged[kind].indexOf(old)] = item;
            have.set(id, item);
            added.updated.push(id);
          } else diffs.push({ id, f, cells: [...new Set([...Object.keys(old), ...Object.keys(item)])].filter((k) => !sameItem([old[k]], [item[k]])).map((k) => `${k}: ${cellText(old[k])} → ${cellText(item[k])}`) });
          continue;
        }
        have.set(id, item);
        merged[kind].push(item);
        added[kind] += 1;
      }
    }
  }
  // 하나라도 걸리면 아무것도 쓰지 않는다 — 걸린 것을 한 번에 모두 알린다
  const missing = update.filter((id) => !added.updated.includes(id) && !diffs.some((d) => d.id === id) && !clashes.some((c) => c.startsWith(`${id}(`)));
  const msg = [];
  if (clashes.length) msg.push(`번호 충돌 ${clashes.length}건: ${clashes.join(', ')} — 서로 다른 내용이 같은 번호를 씁니다. 한쪽 번호를 바꾸세요(질문마다 번호 대역을 나눔)`);
  if (diffs.length) {
    msg.push(`합친 뒤 내용이 바뀜 ${diffs.length}건(합본 → 질문 파일):`, ...diffs.flatMap((d) => [`  ${d.id} (${d.f})`, ...d.cells.map((c) => `    ${c}`)]));
    msg.push(`질문 파일이 맞으면: deck facts merge --update ${[...added.updated, ...diffs.map((d) => d.id)].join(',')} · 합본이 맞으면 질문 파일을 고치세요`);
  }
  if (missing.length) msg.push(`바꿀 것이 없는 번호: ${missing.join(', ')}`);
  if (msg.length) throw new Error(msg.join('\n'));
  const dump = (arr) => yaml.dump(arr, { lineWidth: 200, noRefs: true });
  fs.writeFileSync(p(dir, 'facts.yaml'), dump(merged.facts));
  fs.writeFileSync(p(dir, 'sources.yaml'), dump(merged.sources));
  return added;
}

// ── 상태 ──────────────────────────────────────────────
export function load(deck) {
  const f = p(deck, 'progress.json');
  if (!exists(f)) throw new Error(`progress.json이 없습니다: ${deck} — deck init으로 만드세요`);
  return JSON.parse(read(f));
}
/** 임시 파일에 다 쓴 뒤 이름을 바꾼다 — 작업 화면 서버가 읽는 중에 반쯤 쓴 파일을 보지 않게 */
function save(deck, data) {
  const f = p(deck, 'progress.json');
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1) + '\n');
  fs.renameSync(tmp, f);
}
function log(data, stage, note) {
  data.log.push({ at: now(), stage, note });
}
const stageOf = (data, n) => data.stages.find((s) => s.id === n);
export const openStage = (data) => data.stages.find((s) => s.status !== 'done')?.id ?? null;
/** schema 2 이전(7단계 · 관문 3개)으로 만든 덱 — 읽기만 한다 */
export const isLegacy = (data) => data.schema !== SCHEMA;
function assertCurrent(data) {
  if (isLegacy(data)) throw new Error('이전 방식(7단계)으로 만든 덱입니다 — 읽기만 합니다. 새로 만들려면 deck init');
}

export function init(deckDir, { title = '', type = '' } = {}) {
  if (exists(p(deckDir, 'progress.json'))) throw new Error(`이미 있는 덱입니다: ${deckDir}`);
  for (const d of ['00_inbox', '01_research/notes', '01_research/facts', '01_research/sources', '02_story', '03_spec', '04_out', '05_qa']) fs.mkdirSync(p(deckDir, d), { recursive: true });
  const T = path.join(ROOT, 'templates');
  const copy = (from, to, fill = (s) => s) => {
    if (!exists(p(deckDir, to))) fs.writeFileSync(p(deckDir, to), fill(read(path.join(T, from))));
  };
  copy('brief.md', 'brief.md', (s) => s.replace(/^title: ""/m, `title: "${title}"`).replace(/^type: ""/m, `type: "${type}"`));
  copy('questions.md', '01_research/questions.md');
  copy('storyline.md', '02_story/storyline.md');
  const data = {
    schema: SCHEMA,
    deck: path.basename(deckDir),
    created: today(),
    stages: STAGES.map((s) => ({ id: s.id, name: s.name, status: s.id === 1 ? 'doing' : 'todo' })),
    waits: [],
    log: [],
  };
  log(data, 1, '덱 생성');
  save(deckDir, data);
  return data;
}

export function show(deck) {
  const data = load(deck);
  const out = [];
  const legacy = isLegacy(data);
  out.push(`# ${data.deck}${legacy ? ' (이전 방식 7단계 — 읽기만)' : ` · ${profile()}`}`);
  for (const s of data.stages) {
    const meta = legacy ? null : STAGES.find((x) => x.id === s.id);
    const mark = { done: 'x', doing: '>', todo: ' ', recheck: '!' }[s.status];
    const tail = s.status === 'done' ? ` (${s.done_at}${s.approval ? ` · ${s.approval.gate} 승인` : ''})` : s.status === 'recheck' ? ' (다시 확인 필요)' : '';
    out.push(`[${mark}] ${s.id} ${s.name}${meta?.gate ? ' · 사용자 확인' : ''}${tail}`);
  }
  const n = openStage(data);
  if (legacy) out.push('', n ? `이전 방식 ${n}단계에서 멈춘 덱` : '모든 단계 완료');
  else if (n) {
    out.push('', `## 지금: ${n}단계 ${stageOf(data, n).name} — 남은 조건`);
    for (const [d, ok] of checks(deck, n)) if (ok !== true) out.push(`- ${ok === null ? '확인 필요' : '미충족'}: ${d}`);
  } else out.push('', '모든 단계 완료');
  const waits = data.waits.filter((w) => !w.received);
  if (waits.length) out.push('', '## 대기', ...waits.map((w) => `- ${w.what} (${w.since}부터)`));
  if (data.log.length) out.push('', '## 최근 기록', ...data.log.slice(-5).map((l) => `- ${l.at} [${l.stage}] ${l.note}`));
  return out.join('\n');
}

export function stagesTable() {
  const rows = ['| # | 단계 | 담당 | 기계가 검사하는 조건 | 사람이 확인하는 조건(--confirm) | lab에서 더하는 것 |', '|---|---|---|---|---|---|'];
  const tmp = path.join(PROJECT, 'decks', '.stage-probe');
  for (const s of STAGES) {
    const res = checks(tmp, s.id, { lab: true });
    const core = res.filter(([d]) => !d.startsWith('[lab] '));
    const machine = core.filter(([, ok]) => ok !== null).map(([d]) => d.replace(/ — .*/, '')).join(' · ') || '—';
    const human = core.filter(([, ok]) => ok === null).map(([d]) => d).join(' · ') || '—';
    const lab = res.filter(([d]) => d.startsWith('[lab] ')).map(([d]) => d.slice(6).replace(/ — .*/, '')).join(' · ');
    rows.push(`| ${s.id} | ${s.name} | ${s.owner} | ${machine} | ${human} | ${[s.lab, lab].filter(Boolean).join(' — ') || '—'} |`);
  }
  return rows.join('\n');
}

export function done(deck, n, { confirm } = {}) {
  const data = load(deck);
  assertCurrent(data);
  const st = stageOf(data, n);
  if (!st) throw new Error(`없는 단계: ${n}`);
  const open = openStage(data);
  if (open !== null && n > open) return { ok: false, msg: [`${open}단계가 아직 열려 있습니다. 단계는 차례대로 끝냅니다.`] };
  // 앞 확인 단계 승인 뒤 바뀐 산출물
  const stale = [];
  for (const s of data.stages) {
    if (s.id >= n || !s.approval) continue;
    const h = sha(gateFiles(deck, s.approval.gate));
    if (h !== s.approval.hash) stale.push(`${s.approval.gate} 확인(${s.id}단계) 승인 뒤 ${s.approval.files.join(', ')}이(가) 바뀌었습니다 → deck reopen ${s.id} --reason "…" 후 다시 승인`);
  }
  if (stale.length) return { ok: false, msg: stale };
  if (st.status === 'done') return { ok: false, msg: [`${n}단계는 이미 완료했습니다. 고치려면 deck reopen ${n} --reason "…"`] };
  const res = checks(deck, n);
  const failed = res.filter(([, ok]) => ok === false).map(([d]) => `미충족: ${d}`);
  const human = res.filter(([, ok]) => ok === null).map(([d]) => d);
  if (failed.length || (human.length && !confirm)) {
    return { ok: false, msg: [...failed, ...(confirm ? [] : human.map((d) => `확인 필요: ${d} — --confirm "사유"로 남깁니다`))] };
  }
  st.status = 'done';
  st.done_at = today();
  const isSkipped = n === 3 && isQuick(deck); // 사용자가 보지 않은 목차에 승인을 적지 않는다 — 시안 승인이 함께 묶는다
  const gate = isSkipped ? null : STAGES.find((x) => x.id === n).gate;
  if (gate) {
    const files = gateFiles(deck, gate);
    st.approval = { gate, hash: sha(files), files: files.map((f) => path.relative(deck, f)), at: now(), note: confirm || '' };
  }
  const next = data.stages.find((s) => s.status !== 'done');
  if (next && next.status === 'todo') next.status = 'doing';
  log(data, n, `완료${confirm ? ` — ${confirm}` : ''}`);
  save(deck, data);
  return { ok: true, msg: [`${n}단계 ${st.name} 완료${gate ? ` · ${gate} 승인 기록` : ''}${isSkipped ? ' · 빠른 모드 — 목차는 시안 확인에서 함께 확인받습니다' : ''}`], next: next ? `${next.id}단계 ${next.name}` : null };
}

/** 승인한 파일을 사용자가 화면에서 직접 고쳤을 때 승인을 잇는다 — 고치기 직전(before)이 승인한 그대로였을 때만 */
export function carryApproval(deck, gate, before, why) {
  const data = load(deck);
  const st = data.stages.find((s) => s.approval?.gate === gate);
  if (!st || st.approval.hash !== before) return false;
  st.approval.hash = sha(gateFiles(deck, gate));
  log(data, st.id, `승인 이음 — ${why}`);
  save(deck, data);
  return true;
}

export function reopen(deck, n, reason) {
  if (!reason) throw new Error('--reason "왜 다시 여는지"가 필요합니다');
  const data = load(deck);
  assertCurrent(data);
  const st = stageOf(data, n);
  if (!st) throw new Error(`없는 단계: ${n}`);
  st.status = 'doing';
  delete st.approval;
  for (const s of data.stages) {
    if (s.id > n && s.status === 'done') {
      s.status = 'recheck';
      delete s.approval;
    } else if (s.id > n && s.status === 'doing') s.status = 'todo';
  }
  log(data, n, `다시 엶 — ${reason}`);
  save(deck, data);
  return `${n}단계 ${st.name}를 다시 열었습니다. 뒤 단계는 「다시 확인 필요」로 표시했습니다(산출물은 그대로).`;
}

export function addWait(deck, what) {
  const data = load(deck);
  data.waits.push({ what, since: today(), received: null });
  log(data, openStage(data), `대기 — ${what}`);
  save(deck, data);
}
export function received(deck, what) {
  const data = load(deck);
  const w = data.waits.find((x) => !x.received && x.what.includes(what));
  if (!w) throw new Error(`대기 목록에 없는 항목: ${what}`);
  w.received = today();
  log(data, openStage(data), `받음 — ${w.what}`);
  save(deck, data);
  return w.what;
}
export function note(deck, text) {
  const data = load(deck);
  log(data, openStage(data), text);
  save(deck, data);
}
// ── 피드백 원장(추가만) ──────────────────────────────────
const ROUTE = { copy: 4, design: 4, logic: 3, fact: 2 };
export function feedbackAdd(deck, { text, slide = '', type }) {
  if (!ROUTE[type]) throw new Error(`--type은 ${Object.keys(ROUTE).join('|')}`);
  const f = p(deck, '05_qa', 'feedback.jsonl');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const n = feedbackItems(deck).length + 1;
  const id = `FB-${String(n).padStart(2, '0')}`;
  fs.appendFileSync(f, JSON.stringify({ op: 'add', id, at: now(), slide, type, text }) + '\n');
  renderFeedback(deck);
  return { id, back: ROUTE[type] };
}
/** 작업 화면 의견 파일(05_qa/review/*.json) — 시안 · 최종본 의견만. 파일 모양이 다르면 멈춘다 */
export function loadReview(deck, file) {
  const f = [p(deck, file), path.resolve(file)].find((x) => !path.isAbsolute(file) && exists(x)) || path.resolve(file);
  if (!exists(f)) throw new Error(`의견 파일이 없습니다: ${file}`);
  if (fs.realpathSync(path.dirname(f)) !== path.join(fs.realpathSync(deck), '05_qa', 'review')) throw new Error('작업 화면이 만든 의견 파일(05_qa/review/)만 받습니다');
  return { file: f, review: JSON.parse(read(f)) };
}
/** 의견마다 한 줄 — 핀은 본 판의 layout.json에서 그 자리 요소를 찾아 붙인다 */
export function reviewItems(deck, review) {
  let slides = [];
  let canvas = null;
  try {
    const l = JSON.parse(read(p(deck, '04_out', String(review.version || ''), 'layout.json')));
    slides = l.slides || [];
    canvas = l.canvas;
  } catch {}
  const items = (review.comments || []).map((c) => {
    const sl = slides.find((s) => s.n === c.no);
    let target = null;
    if (sl && canvas && c.x != null) {
      const [W, H] = canvas;
      const [x, y] = [c.x * W, c.y * H];
      const area = (b) => b[2] * b[3];
      const hit = (sl.elements || []).filter((e) => Array.isArray(e.box) && x >= e.box[0] && x <= e.box[0] + e.box[2] && y >= e.box[1] && y <= e.box[1] + e.box[3]).sort((a, b) => area(a.box) - area(b.box))[0];
      if (hit) target = { id: hit.id, text: (hit.text || []).join(' ').slice(0, 60) };
    }
    return { no: c.no, slide: c.slide || sl?.id || '', x: c.x, y: c.y, target, text: String(c.text || '') };
  });
  if (review.overall) items.push({ no: null, slide: '', target: null, text: String(review.overall) });
  return items;
}
/**
 * 화면 의견을 한 번에 원장에 더한다. types는 의견 차례대로(copy|design|logic|fact).
 * 같은 파일을 두 번 넣으면 새로 더하지 않고 지난 ID를 돌려준다.
 */
export function feedbackImport(deck, file, types) {
  const { file: f, review } = loadReview(deck, file);
  const items = reviewItems(deck, review);
  const key = path.basename(f, '.json');
  const prior = feedbackItems(deck).filter((i) => i.review === key);
  if (prior.length) return { already: true, rows: prior.map((i) => ({ id: i.id, back: ROUTE[i.type], type: i.type, slide: i.slide, text: i.text })) };
  if (types.length !== items.length) throw new Error(`의견은 ${items.length}개인데 종류는 ${types.length}개입니다 — 의견 차례대로 하나씩 적으세요`);
  for (const t of types) if (!ROUTE[t]) throw new Error(`종류는 ${Object.keys(ROUTE).join('|')}: ${t}`);
  const ledger = p(deck, '05_qa', 'feedback.jsonl');
  let n = feedbackItems(deck).length;
  const rows = items.map((i, k) => ({ op: 'add', id: `FB-${String(++n).padStart(2, '0')}`, at: now(), slide: i.slide, type: types[k], text: i.text, review: key, ...(i.no != null ? { no: i.no } : {}), ...(i.x != null ? { pin: [i.x, i.y] } : {}), ...(i.target ? { target: i.target.id } : {}) }));
  fs.appendFileSync(ledger, rows.map((x) => JSON.stringify(x) + '\n').join(''));
  renderFeedback(deck);
  return { already: false, rows: rows.map((x) => ({ id: x.id, back: ROUTE[x.type], type: x.type, slide: x.slide, text: x.text })) };
}
export function feedbackClose(deck, id, noteText, op = 'close', { lesson = '', once = '', lessonIds = null } = {}) {
  const item = feedbackItems(deck).find((i) => i.id === id);
  if (!item) throw new Error(`없는 피드백: ${id}`);
  if (item.status !== '열림') throw new Error(`${id}는 이미 ${item.status}입니다`);
  if (!noteText) throw new Error('--note "무엇을 어떻게 반영했는지"가 필요합니다');
  const ev = { op, id, at: now(), note: noteText };
  if (op === 'close') {
    // 학습 고리(lab): 닫을 때 재발 방지 판정이 있어야 한다(deck-feedback 「4. 학습」). lite는 선택
    if (isLab() && !lesson && !once) throw new Error('--lesson L-xx(하네스를 보강한 교훈) 또는 --once "일회성 사유" 가운데 하나가 필요합니다 — deck-feedback 「4. 학습」');
    if (lesson && once) throw new Error('--lesson과 --once는 하나만');
    if (lesson && lessonIds && !lessonIds.includes(lesson)) throw new Error(`library/lessons.yaml에 ${lesson}이 없습니다 — 교훈을 먼저 적고 deck lessons check`);
    if (lesson) ev.lesson = lesson;
    if (once) ev.once = once;
  }
  fs.appendFileSync(p(deck, '05_qa', 'feedback.jsonl'), JSON.stringify(ev) + '\n');
  renderFeedback(deck);
}
export function renderFeedback(deck) {
  const items = feedbackItems(deck);
  const lines = ['# 피드백', '', '원장(05_qa/feedback.jsonl)에서 만든 보기 파일입니다. 직접 고치지 말고 `deck feedback`을 쓰세요.', '', '| ID | 장 | 종류 | 내용 | 상태 | 반영 | 교훈 |', '|---|---|---|---|---|---|---|'];
  for (const i of items) lines.push(`| ${i.id} | ${i.slide || '-'} | ${i.type} | ${i.text.replace(/\|/g, '\\|')} | ${i.status} | ${(i.resolution || '').replace(/\|/g, '\\|')} | ${i.lesson || (i.once ? `일회성 — ${i.once.replace(/\|/g, '\\|')}` : '-')} |`);
  fs.writeFileSync(p(deck, 'feedback.md'), lines.join('\n') + '\n');
  return items;
}
export { feedbackItems };
