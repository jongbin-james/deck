// effort 판정 — 위임할 실행자 · 메인 판단 턴의 추론 깊이를 정책(library/effort-policy.yaml)과 덱 상태로 정한다.
// 덱 상태(작업 깊이 · 재발 · 다시 확인 · 덱 유형)는 스스로 읽고, 메인만 아는 것(회차 · 범위 · 작업 종류)은 인자로 받는다.
// 작업 깊이(brief.effort — 착수 때 사용자가 고름)는 모든 값을 같이 내린다: 중간 −1 · 낮음 −2(하한 · 상한도 함께, 맨 아래는 low).
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { ROOT, readFrontmatter } from './tokens.js';
import { LIB, loadLessons } from './lessons.js';

export const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
const idx = (l) => LEVELS.indexOf(l);
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
const policyFile = () => path.join(LIB(), 'effort-policy.yaml');

export function loadPolicy() {
  const t = read(policyFile());
  if (!t.trim()) throw new Error(`정책 파일이 없습니다: ${path.relative(ROOT, policyFile())}`);
  return yaml.load(t);
}

/** 정책 형식 검사 — 오류 문장 목록 */
export function validatePolicy(pol) {
  const errs = [];
  const lv = (v, at) => {
    if (!LEVELS.includes(v)) errs.push(`${at}: ${v ?? '(없음)'} — ${LEVELS.join('|')} 가운데 하나`);
  };
  if (!pol || typeof pol !== 'object') return ['정책이 비었습니다'];
  for (const [name, a] of Object.entries(pol.agents || {})) {
    for (const k of ['base', 'floor', 'ceiling']) lv(a[k], `agents.${name}.${k}`);
    if (idx(a.floor) > idx(a.base) || idx(a.base) > idx(a.ceiling)) errs.push(`agents.${name}: floor ≤ base ≤ ceiling이어야 함`);
    if (!['critic', 'maker'].includes(a.role)) errs.push(`agents.${name}.role: critic|maker`);
    for (const [k, o] of Object.entries(a.kinds || {})) {
      if (o.base) lv(o.base, `agents.${name}.kinds.${k}.base`);
      if (o.ceiling) lv(o.ceiling, `agents.${name}.kinds.${k}.ceiling`);
    }
  }
  for (const [name, v] of Object.entries(pol.skills || {})) lv(v, `skills.${name}`);
  if (pol.main) lv(pol.main.recommend, 'main.recommend');
  return errs;
}

/** 덱 상태에서 읽는 신호 — 덱이 없으면 빈 신호 */
export const DEPTH_SHIFT = { high: 0, medium: -1, low: -2 };
const DEPTH_LABEL = { high: '높음', medium: '중간', low: '낮음' };

export function deckSignals(deck) {
  const s = { type: '', depth: 'high', recheck: [], recurTypes: [] };
  if (!deck) return s;
  try {
    const b = readFrontmatter(read(path.join(deck, 'brief.md'))) || {};
    s.type = String(b.type || '');
    if (DEPTH_SHIFT[b.effort] != null) s.depth = b.effort;
  } catch {
    /* 브리프 없음 */
  }
  try {
    const prog = JSON.parse(read(path.join(deck, 'progress.json')) || '{}');
    s.recheck = (prog.stages || []).filter((x) => x.status === 'recheck').map((x) => x.id);
  } catch {
    /* 진행 파일 없음 */
  }
  const name = path.basename(deck);
  for (const l of loadLessons()) {
    if (l.status !== 'active') continue;
    if ((l.recur || []).some((r) => r.deck === name)) s.recurTypes.push(l.type);
  }
  return s;
}

const step = (lv, d) => LEVELS[Math.max(0, Math.min(LEVELS.length - 1, idx(lv) + d))];

/**
 * 판정. opts: { round = 1, items, kind, recur = false }, signals: deckSignals 결과
 * 반환: { target, level, base, reasons: [문장], kind }
 */
export function decide(target, opts = {}, { policy, signals = deckSignals(null) } = {}) {
  const pol = policy || loadPolicy();
  const shift = DEPTH_SHIFT[signals.depth] || 0;
  const depthWhy = shift ? [`덱 작업 깊이 ${DEPTH_LABEL[signals.depth]} ${shift}`] : [];
  if (pol.skills?.[target]) {
    const v = pol.skills[target];
    return { target, level: step(v, shift), base: v, reasons: ['스킬 frontmatter 값(그 턴의 나머지에만 적용)', ...depthWhy, ...(shift ? [`스킬 직후 effort-${step(v, shift)} 스킬을 이어 부른다`] : [])] };
  }
  if (target === 'main') return { target, level: step(pol.main.recommend, shift), base: pol.main.recommend, reasons: ['스킬로 안 덮이는 큰 메인 판단의 권장값', ...depthWhy] };
  const a = pol.agents?.[target];
  if (!a) throw new Error(`정책에 없는 대상: ${target} — ${[...Object.keys(pol.agents || {}), ...Object.keys(pol.skills || {}), 'main'].join(' · ')}`);
  const round = Number(opts.round) || 1;
  const items = opts.items == null || opts.items === true ? null : Number(opts.items);
  let k = null;
  if (opts.kind && opts.kind !== true) {
    k = a.kinds?.[opts.kind];
    if (!k) throw new Error(`${target}의 --kind는 ${Object.keys(a.kinds || {}).join('|') || '(없음)'}`);
  }
  // 작업 깊이는 기본 · 하한 · 상한을 함께 옮긴다 — 재발 · 판돈으로 올라가도 덱이 고른 깊이 안에서
  const base = step(k?.base || a.base, shift);
  const floor = step(k?.floor || a.floor, shift);
  const ceiling = step(k?.ceiling || a.ceiling, shift);
  const types = k?.types || a.types || [];
  const reasons = [`기본 ${base}${k ? `(작업 종류 ${opts.kind})` : ''}`, ...depthWhy];
  let d = 0;
  if (round >= 2 && items != null && items <= (pol.scope_small ?? 2)) {
    d -= 1;
    reasons.push(`범위 −1(회차 ${round} · 바뀐 것 ${items}개)`);
  }
  if (a.role === 'maker' && round >= 2) {
    d += 1;
    reasons.push(`회차 +1(앞 회차 FAIL 뒤 다시)`);
  }
  const why = [];
  if (opts.recur) why.push('--recur');
  if (signals.recheck.includes(a.stage)) why.push(`${a.stage}단계 다시 확인 필요`);
  const rt = types.filter((t) => signals.recurTypes.includes(t));
  if (rt.length) why.push(`이 덱 ${rt.join('·')} 교훈 재발`);
  if (why.length) {
    d += 1;
    reasons.push(`재발 +1(${why.join(' · ')})`);
  }
  if (signals.type && (pol.stakes_types || []).includes(signals.type)) {
    d += 1;
    reasons.push(`판돈 +1(덱 유형 ${signals.type})`);
  }
  let level = step(base, d);
  if (idx(level) < idx(floor)) {
    level = floor;
    reasons.push(`하한 ${floor}`);
  } else if (idx(level) > idx(ceiling)) {
    level = ceiling;
    reasons.push(`상한 ${ceiling}`);
  }
  return { target, level, base, reasons, kind: opts.kind || null };
}

/** frontmatter의 effort를 정책과 대조 — 실행자는 base, 스킬은 skills 값 */
export function checkFrontmatter(pol = loadPolicy()) {
  const errs = [...validatePolicy(pol)];
  const fm = (f) => {
    try {
      return readFrontmatter(read(f)) || {};
    } catch {
      return null;
    }
  };
  const agentDir = path.join(ROOT, '.claude', 'agents');
  for (const [name, a] of Object.entries(pol.agents || {})) {
    const f = path.join(agentDir, `${name}.md`);
    const m = fm(f);
    if (!m) errs.push(`.claude/agents/${name}.md가 없거나 앞머리를 읽을 수 없음`);
    else if (m.effort !== a.base) errs.push(`.claude/agents/${name}.md effort ${m.effort ?? '(없음)'} ≠ 정책 base ${a.base}`);
  }
  for (const [name, v] of Object.entries(pol.skills || {})) {
    const f = path.join(ROOT, '.claude', 'skills', name, 'SKILL.md');
    const m = fm(f);
    if (!m) errs.push(`.claude/skills/${name}/SKILL.md가 없거나 앞머리를 읽을 수 없음`);
    else if (m.effort !== v) errs.push(`.claude/skills/${name}/SKILL.md effort ${m.effort ?? '(없음)'} ≠ 정책 ${v}`);
  }
  // 정책에 없는 실행자가 생기면 알림 — 위임할 때 판정할 수 없음
  if (fs.existsSync(agentDir)) {
    for (const f of fs.readdirSync(agentDir).filter((x) => x.endsWith('.md'))) {
      const n = f.replace(/\.md$/, '');
      if (!pol.agents?.[n]) errs.push(`.claude/agents/${f}가 정책 agents에 없음`);
    }
  }
  return errs;
}

export function policyTable(pol = loadPolicy()) {
  const lines = ['| 대상 | base | floor | ceiling | 역할 · 재발을 볼 곳 |', '|---|---|---|---|---|'];
  for (const [name, a] of Object.entries(pol.agents || {})) {
    lines.push(`| ${name} | ${a.base} | ${a.floor} | ${a.ceiling} | ${a.role} · ${a.stage}단계 · ${(a.types || []).join(',')} |`);
    for (const [k, o] of Object.entries(a.kinds || {})) lines.push(`| └ --kind ${k} | ${o.base || a.base} | ${o.floor || a.floor} | ${o.ceiling || a.ceiling} | ${o.types ? o.types.join(',') : ''} |`);
  }
  for (const [name, v] of Object.entries(pol.skills || {})) lines.push(`| 스킬 ${name} | ${v} | | | 그 턴의 나머지 |`);
  if (pol.main) lines.push(`| main(메인 큰 판단 권장) | ${pol.main.recommend} | | | 낮으면 ultrathink · /effort 권함 |`);
  lines.push('', `범위 −1: 회차 2 이상 · --items ≤ ${pol.scope_small ?? 2} · 회차 +1: maker만 · 재발 +1 · 판돈 +1: ${(pol.stakes_types || []).join(', ')}`);
  return lines.join('\n');
}
