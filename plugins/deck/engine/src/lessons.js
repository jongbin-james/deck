// 교훈 원장(library/lessons.yaml) · 좋은 예시(library/exemplars/) — 피드백이 하네스를 보강한 기록.
// 원장은 「왜 · 어디를 보강했나」만 담고, 규칙 내용은 정본 원자(DESIGN.md · 스킬)에 둔다.
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { ROOT } from './tokens.js';
import { withLockSync } from './lock.js';

export const LIB = () => process.env.DECK_LIBRARY || path.join(ROOT, 'library');
const lessonsFile = () => path.join(LIB(), 'lessons.yaml');
const exDir = () => path.join(LIB(), 'exemplars');
const exIndex = () => path.join(exDir(), 'index.yaml');

export const TYPES = ['copy', 'design', 'logic', 'fact'];
// 원인 층 — 강제력이 센 순서(앞일수록 셈). 보강은 앞쪽 층부터 고른다
export const LAYERS = ['check', 'engine', 'critic', 'rule', 'procedure', 'principle'];
export const LAYER_NAME = {
  check: '기계 검사(lint · build · check · 완료 조건)',
  engine: '엔진 기본값 · 패턴',
  critic: '채점 기준(design-critic · story-critic · fact-checker)',
  rule: '규칙 원자(DS · AT · DV · CP · SL · RS)',
  procedure: '절차(스킬 · 실행자 지시)',
  principle: '원칙 · 취향(DESIGN.md §1 · design/base.yaml)',
};
const ATOM_SRC = {
  DS: 'DESIGN.md', AT: 'DESIGN.md', DV: 'DESIGN.md',
  CP: '.claude/skills/slide-copy-ko/SKILL.md',
  SL: '.claude/skills/deck-storyline/SKILL.md',
  RS: '.claude/skills/deck-research/SKILL.md',
};
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');

export function loadLessons() {
  const t = read(lessonsFile());
  if (!t.trim()) return [];
  const data = yaml.load(t);
  return Array.isArray(data) ? data : [];
}

/** 원장 검사 — 형식 · 원자 · 린트 ID · 파일이 실제로 있는지. ruleIds는 lint RULES의 id 목록 */
export function checkLessons(ruleIds = []) {
  const errors = [];
  const warns = [];
  let list;
  try {
    list = loadLessons();
  } catch (e) {
    return { lessons: 0, errors: [`lessons.yaml을 읽을 수 없음: ${e.message}`], warns };
  }
  const seen = new Set();
  for (const l of list) {
    const at = l?.id || '(id 없음)';
    const err = (m) => errors.push(`${at}: ${m}`);
    if (!/^L-\d{2,}$/.test(l?.id || '')) err('id는 L-01 형식');
    if (seen.has(l.id)) err('id 중복');
    seen.add(l.id);
    for (const k of ['date', 'type', 'said', 'pattern', 'scope', 'layers', 'guards', 'verified', 'status']) if (l[k] == null || l[k] === '') err(`${k} 칸이 비었음`);
    if (l.type && !TYPES.includes(l.type)) err(`type은 ${TYPES.join('|')}`);
    if (l.scope && !['all', 'deck'].includes(l.scope)) err('scope는 all|deck');
    if (l.scope === 'all' && !l.approved) err('scope: all은 사용자 승인일(approved)이 필요 — 하네스 전체를 바꾸는 보강은 피드백마다 승인');
    if (l.status && !['active', 'retired'].includes(l.status)) err('status는 active|retired');
    const layers = Array.isArray(l.layers) ? l.layers : [];
    for (const y of layers) if (!LAYERS.includes(y)) err(`모르는 층: ${y} (${LAYERS.join('|')})`);
    if (layers.length && l.level && !layers.includes(l.level)) err('level은 layers 가운데 하나');
    if (layers.length && !l.level) err('level(가장 센 보강 층) 칸이 비었음');
    for (const g of Array.isArray(l.guards) ? l.guards : []) {
      const s = String(g);
      const atom = s.match(/^(DS|AT|DV|CP|SL|RS)-\d{2}$/);
      const lint = s.match(/^lint:(.+)$/);
      const file = s.match(/^(?:test|file|skill|agent):(.+)$/);
      const backlog = s.match(/^backlog:#(\d+)$/);
      if (atom) {
        if (!read(path.join(ROOT, ATOM_SRC[atom[1]])).includes(s)) err(`원자 ${s}가 ${ATOM_SRC[atom[1]]}에 없음`);
      } else if (lint) {
        if (!ruleIds.includes(lint[1])) err(`린트 규칙 ${lint[1]}가 lint RULES에 없음`);
      } else if (file) {
        const kind = s.split(':')[0];
        const rel = kind === 'skill' ? `.claude/skills/${file[1]}/SKILL.md` : kind === 'agent' ? `.claude/agents/${file[1]}.md` : file[1];
        if (!fs.existsSync(path.join(ROOT, rel))) err(`파일 없음: ${rel}`);
      } else if (backlog) {
        if (!new RegExp(`^\\|\\s*${backlog[1]}\\s*\\|`, 'm').test(read(path.join(LIB(), 'engine-backlog.md')))) err(`engine-backlog #${backlog[1]} 없음`);
      } else if (!/^pattern:[a-z-]+$/.test(s)) err(`보강 위치 형식: DS-01 · lint:ID · pattern:이름 · skill:이름 · agent:이름 · test:경로 · file:경로 · backlog:#N — 「${s}」`);
    }
    const recur = Array.isArray(l.recur) ? l.recur : [];
    if (recur.length && l.status === 'active') {
      const last = recur[recur.length - 1];
      if (!last.escalated_to) err('재발 기록에 escalated_to(올린 층)가 없음 — 재발하면 한 단계 센 층으로 올린다');
    }
    if (l.level && ['rule', 'procedure', 'principle'].includes(l.level) && l.status === 'active')
      warns.push(`${at}: 가장 센 보강이 ${LAYER_NAME[l.level]} — 기계 검사 · 엔진 · 채점으로 올릴 수 있는지 다음 재발 때 먼저 볼 것`);
  }
  return { lessons: list.length, errors, warns };
}

export function findLessons(words) {
  const ws = String(words || '').split(/\s+/).filter(Boolean);
  return loadLessons().filter((l) => {
    const hay = [l.said, l.pattern, ...(l.guards || [])].join(' ');
    return ws.some((w) => hay.includes(w));
  });
}

export function loadExemplars() {
  const t = read(exIndex());
  if (!t.trim()) return [];
  const d = yaml.load(t);
  return Array.isArray(d) ? d : [];
}

/** 05_qa/vN/png/slide-NN.png → library/exemplars/ 로 복사하고 색인에 더함 */
export function addExemplar(deck, { page, version, why, kind = 'praise', slide = '' }) {
  if (!why) throw new Error('--why "무엇이 좋았나(구성 · 시각 중심 · 강조)"가 필요합니다');
  if (!['praise', 'draft', 'gate-c'].includes(kind)) throw new Error('--kind는 praise|draft(시안 확인 때 칭찬)');
  const nn = String(page).padStart(2, '0');
  const src = path.join(deck, '05_qa', version, 'png', `slide-${nn}.png`);
  if (!fs.existsSync(src)) throw new Error(`장 그림이 없습니다: ${path.relative(ROOT, src)} — deck shots 먼저`);
  fs.mkdirSync(exDir(), { recursive: true });
  // 두 창이 동시에 더해도 번호가 겹치지 않게 — 읽기부터 쓰기까지 잠금 안에서
  return withLockSync('exemplars', () => {
    const list = loadExemplars();
    const id = `EX-${String(list.length + 1).padStart(2, '0')}`;
    const file = `${id}-${path.basename(deck)}-${version}-p${nn}.png`;
    fs.copyFileSync(src, path.join(exDir(), file));
    list.push({ id, date: new Date().toISOString().slice(0, 10), deck: path.basename(deck), version, page: Number(page), slide, kind, file, why });
    fs.writeFileSync(exIndex(), '# 좋은 예시 색인 — `bin/deck exemplar add`로만 더한다. 그림은 로컬 전용(외부로 보내지 않음)\n' + yaml.dump(list, { lineWidth: 200 }));
    return { id, file };
  }, { what: '좋은 예시 번호' });
}

/** 구성 · 채점이 읽는 체크리스트 — 살아 있는 교훈과 좋은 예시 */
export function checklist({ types = TYPES, scope = 'all' } = {}) {
  const ls = loadLessons().filter((l) => l.status === 'active' && types.includes(l.type) && (scope === 'any' || l.scope === 'all'));
  const lines = ['# 사용자 지적 이력 체크리스트', '', '지난 피드백에서 배운 것. 장마다 하나라도 어기면 사용자가 다시 지적한다.', ''];
  if (!ls.length) lines.push('(살아 있는 교훈 없음)');
  for (const l of ls) {
    const r = (l.recur || []).length;
    lines.push(`- **${l.id}** [${l.type}${r ? ` · 재발 ${r}` : ''}] ${l.pattern}`);
    lines.push(`  - 지킴: ${(l.guards || []).join(' · ')}`);
  }
  const ex = loadExemplars();
  lines.push('', '## 좋은 예시(사용자가 승인 · 칭찬한 장)', '');
  if (!ex.length) lines.push('(아직 없음)');
  for (const e of ex) lines.push(`- ${e.id} ${path.relative(ROOT, path.join(exDir(), e.file))} — ${e.why}`);
  return lines.join('\n');
}
