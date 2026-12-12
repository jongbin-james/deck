// storyline.md 읽기 — 장 블록 · 줄거리(섹션 주장) · 장마다 목표 · 잇기, 그리고 흐름을 위에서 아래로 읽는 글.
// 형식 정본: .claude/skills/deck-storyline/references/format.md · 원자 SL-03 · SL-10~13(deck-storyline SKILL.md).
// lint.js(검사) · cli.js(deck story) · progress.js(완료 조건) · studio/view.js(목차 확인 화면)가 함께 쓴다. 이 모듈은 다른 엔진 모듈에 기대지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';

/** 잇기 칸의 첫 낱말 — 이웃한 두 장의 관계(flow.md 「잇기」) */
export const RELATIONS = ['그래서', '그런데', '왜냐하면', '예컨대', '그러면'];

export const FRAME_KIND = /cover|section|statement|closing|표지|간지|진술|마무리/; // 틀 장(머리 없는 장) — 「장 유형」 · 「패턴」 어디든
export const NOT_BODY = /^\s*(cover|section|statement|closing|agenda|sources|표지|간지|진술|마무리|맺음|목차|출처)/; // 분량(brief.length)에 넣지 않는 장 — 「장 유형」 · 「패턴」 첫 낱말
const FIELDS = ['제목', '부제', '근거', '섹션', '패턴', '장 유형', '메모', '목표', '잇기'];
const FIELD_RE = new RegExp(`^\\s*-\\s*(${FIELDS.join('|')})\\s*:\\s*(.*)$`);

/** 본문 장(틀 장 · 목차 · 출처가 아닌 장) */
export function isBody(s) {
  const kind = `${s.fields['패턴'] || ''} ${s.fields['장 유형'] || ''}`;
  return !FRAME_KIND.test(kind) && !NOT_BODY.test(s.fields['장 유형'] || '') && !NOT_BODY.test(s.fields['패턴'] || '');
}

/** storyline.md: ### sNN 블록의 「- 칸: 값」 */
export function parseStoryline(text) {
  const slides = [];
  let cur = null;
  for (const line of String(text).split('\n')) {
    const h = line.match(/^###\s+(s\d{2,3}[a-z]?)\b(.*)$/);
    if (h) {
      cur = { id: h[1], head: h[2].trim(), fields: {} };
      slides.push(cur);
      continue;
    }
    if (/^#{2,3}\s/.test(line)) cur = null; // 다른 절 · 줄거리의 섹션 카드
    if (!cur) continue;
    const f = line.match(FIELD_RE);
    if (f) cur.fields[f[1]] = f[2].trim();
  }
  return slides;
}

const stripComments = (t) => String(t).replace(/<!--[\s\S]*?-->/g, '');

/** 「## 줄거리」 블록 — { start, end, questions[], intro, sections[{ name, claim, question, group, next }] }. 없으면 null */
export function parseSpine(text) {
  const lines = stripComments(text).split('\n');
  const at = lines.findIndex((l) => /^##\s+줄거리\s*$/.test(l));
  if (at < 0) return null;
  const spine = { start: '', end: '', questions: [], intro: '', sections: [] };
  const KEY = { 주장: 'claim', '답하는 질문': 'question', 묶음: 'group', 다음으로: 'next' };
  let sec = null;
  for (const line of lines.slice(at + 1)) {
    if (/^##\s/.test(line)) break;
    const h = line.match(/^###\s+(.+?)\s*$/);
    if (h) {
      sec = { name: h[1].trim(), claim: '', question: '', group: '', next: '' };
      spine.sections.push(sec);
      continue;
    }
    const f = line.match(/^\s*-\s*([^:]+?)\s*:\s*(.*)$/);
    if (!f) continue;
    const [k, v] = [f[1].trim(), f[2].trim()];
    if (sec) {
      if (KEY[k]) sec[KEY[k]] = v;
    } else if (k === '청중 출발') spine.start = v;
    else if (k === '청중 도착') spine.end = v;
    else if (k === '물을 질문') spine.questions = v.split(/\s*·\s*/).map((x) => x.trim()).filter(Boolean);
    else if (k === '도입') spine.intro = v;
  }
  return spine;
}

/** 「- 잇기:」 값 → { word, question, known } — 맨 앞 낱말이 관계어 */
export function parseLink(value) {
  const s = String(value || '').trim();
  if (!s) return null;
  const [, head, rest] = s.match(/^(\S+)\s*(.*)$/);
  const word = head.replace(/[,:·—-]+$/, '');
  return { word, question: rest.replace(/^[—:·,\s-]+/, '').trim(), known: RELATIONS.includes(word) };
}

export const storyMessageOf = (text) => ((stripComments(text).match(/##\s*한 줄 메시지\s*\n+([^\n#][^\n]*)/) || [])[1] || '').trim();
const plainCopy = (s) => String(s ?? '').replace(/\*\*/g, '').replace(/\[\^F-\d+[a-z]?\]/g, '').replace(/\s+/g, ' ').trim();

function spineLines(spine) {
  const out = [`줄거리${spine.intro ? ` — 도입 ${spine.intro}` : ''}`];
  if (spine.start) out.push(`  청중 출발: ${spine.start}`);
  if (spine.end) out.push(`  청중 도착: ${spine.end}`);
  if (spine.questions.length) out.push(`  물을 질문: ${spine.questions.join(' · ')}`);
  spine.sections.forEach((s, i) => out.push(`  ${i + 1}. ${s.name} — ${s.claim || '(주장 없음)'}`));
  return out;
}

/** 장 한 줄 — 본문은 「sNN  [관계어] 제목 — 부제」 + 목표 줄, 틀 장은 「sNN  (장 유형) 제목」 */
function slideLines(id, { title, subtitle, goal, link, kind, body, first }, mark = '') {
  if (!body) return [`${id}  (${String(kind || '틀').split(/[(\s]/)[0]}) ${title || ''}${mark}`];
  const l = parseLink(link);
  const tag = l ? `[${l.word}${l.known ? '' : '?'}] ` : first ? '' : '[잇기 없음] ';
  const out = [`${id}  ${tag}${title || '(제목 없음)'}${subtitle ? ` — ${subtitle}` : ''}${mark}`];
  if (l?.question) out.push(`      앞 장이 남긴 질문: ${l.question}`);
  out.push(`      목표: ${goal || '(없음)'}`);
  return out;
}

/** deck story — 줄거리 → 섹션마다(섹션 주장) 장 줄. titles: 제목과 근거만(옛 보기) */
export function flowText(text, { titles = false } = {}) {
  const out = [];
  const msg = storyMessageOf(text);
  if (msg) out.push(`한 줄 메시지: ${msg}`, '');
  const slides = parseStoryline(text);
  if (titles) {
    let sec = null;
    for (const s of slides) {
      const se = s.fields['섹션'] || '';
      if (se && se !== sec) out.push(`[${se}]`);
      if (se) sec = se;
      const ev = s.fields['근거'] ? `  (${s.fields['근거']})` : '';
      out.push(`${s.id}  ${s.fields['제목'] || `(제목 없음 — ${s.fields['장 유형'] || s.head})`}${ev}`);
    }
    return out.join('\n');
  }
  const spine = parseSpine(text);
  if (spine) out.push(...spineLines(spine), '');
  else out.push('줄거리 없음 — 섹션 주장 · 청중 질문을 「## 줄거리」에 씁니다(format.md)', '');
  const claims = new Map((spine?.sections || []).map((s) => [s.name, s.claim]));
  let sec = null;
  let seenBody = false;
  for (const s of slides) {
    const se = s.fields['섹션'] || '';
    if (se && se !== sec) {
      out.push(`[${se}]${claims.get(se) ? ` ${claims.get(se)}` : ''}`);
      sec = se;
    }
    const body = isBody(s);
    out.push(...slideLines(s.id, { title: s.fields['제목'], subtitle: s.fields['부제'], goal: s.fields['목표'], link: s.fields['잇기'], kind: s.fields['장 유형'] || s.fields['패턴'], body, first: body && !seenBody }));
    if (body) seenBody = true;
  }
  return out.join('\n');
}

/**
 * deck story --spec — 4단계 구성본(deck.yaml)의 실제 제목 · 부제를 같은 꼴로 읽고 storyline과 대조한다.
 * 돌려줌: { text, changed: [장 ID], missing: [storyline에만], extra: [deck.yaml에만] }
 */
export function specFlow(deckDir) {
  const storyText = fs.existsSync(path.join(deckDir, '02_story', 'storyline.md')) ? fs.readFileSync(path.join(deckDir, '02_story', 'storyline.md'), 'utf8') : '';
  const specFile = path.join(deckDir, '03_spec', 'deck.yaml');
  if (!fs.existsSync(specFile)) throw new Error('03_spec/deck.yaml이 없습니다 — 4단계 구성 뒤에 씁니다');
  const spec = yaml.load(fs.readFileSync(specFile, 'utf8')) || {};
  const story = new Map(parseStoryline(storyText).map((s) => [s.id, s]));
  const claims = new Map((parseSpine(storyText)?.sections || []).map((s) => [s.name, s.claim]));
  const out = [];
  const changed = [];
  const extra = [];
  let sec = null;
  let seenBody = false;
  const ids = new Set();
  for (const sl of spec.slides || []) {
    ids.add(sl.id);
    const st = story.get(sl.id);
    const se = sl.section || st?.fields['섹션'] || '';
    if (se && se !== sec) {
      out.push(`[${se}]${claims.get(se) ? ` ${claims.get(se)}` : ''}`);
      sec = se;
    }
    const title = plainCopy(sl.title);
    const subtitle = plainCopy(sl.lead ?? sl.subtitle ?? sl.sub);
    const body = st ? isBody(st) : !FRAME_KIND.test(String(sl.pattern || '')) && !NOT_BODY.test(String(sl.pattern || ''));
    let mark = '';
    if (!st) {
      extra.push(sl.id);
      mark = '   ← 목차에 없는 장';
    } else {
      const diff = [plainCopy(st.fields['제목']) !== title && '제목', st.fields['부제'] != null && plainCopy(st.fields['부제']) !== subtitle && '부제'].filter(Boolean);
      if (diff.length) {
        changed.push(sl.id);
        mark = `   ← 목차와 다름(${diff.join(' · ')})`;
      }
    }
    out.push(...slideLines(sl.id, { title, subtitle, goal: st?.fields['목표'], link: st?.fields['잇기'], kind: st?.fields['장 유형'] || sl.pattern, body, first: body && !seenBody }, mark));
    if (body) seenBody = true;
  }
  const missing = [...story.keys()].filter((id) => !ids.has(id) && !/^(출처|sources)/.test(story.get(id).fields['장 유형'] || story.get(id).fields['패턴'] || ''));
  if (missing.length) out.push('', `목차에는 있는데 구성본에 없는 장: ${missing.join(', ')}`);
  return { text: out.join('\n'), changed, missing, extra };
}

/** 이 본문 장 수부터 줄거리(섹션 주장)가 있어야 한다 — 린트 SL-10 · 3단계 완료 조건이 함께 쓴다 */
export const SPINE_MIN_BODY = 6;

/** 흐름 빈칸 — 본문 장 · 줄거리 · 목표가 없는 본문 장 · 잇기가 없는 본문 장(본문 첫 장은 잇기 없이 시작) */
export function flowGaps(text) {
  const slides = parseStoryline(text);
  const body = slides.filter(isBody);
  return {
    slides,
    body,
    spine: parseSpine(text),
    noGoal: body.filter((s) => !s.fields['목표']).map((s) => s.id),
    noLink: body.slice(1).filter((s) => !s.fields['잇기']).map((s) => s.id),
  };
}
