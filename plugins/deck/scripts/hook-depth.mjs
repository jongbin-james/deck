#!/usr/bin/env node
// 작업 깊이 훅 — 덱마다 고른 작업 깊이(brief.md effort: high · medium · low)가 스킬 · 실행자의 추론 깊이에 걸리게 한다.
//   높음(기본)이면 아무것도 하지 않는다. 중간은 한 단계, 낮음은 두 단계 내린다(맨 아래는 low).
//   빠른 모드(brief.md flow: quick)는 목차 스킬(deck-storyline)만 한 단계 더 내린다 — 목차를 따로 확인받지 않고 시안에서 함께 보므로 먼저 그림까지 간다.
//
// - PostToolUse(Skill): 앞머리에 effort가 있는 스킬을 부른 직후 「effort-<값> 스킬을 이어 부르라」를 맥락에 넣는다.
//   스킬 effort는 실행 중에 바꿀 수 없어서, 마지막에 부른 스킬의 effort가 이기는 동작을 쓴다(library/tech-notes.md 「작업 화면 훅」).
// - PreToolUse(Agent): effort 없이 띄운 실행자에 「실행자 앞머리 effort − 깊이」를 채운다(개발용 · 배포판 같음). --plugin은 스킬 이름 앞 deck: 접두만 바꾼다.
// Node 표준 모듈만. 덱을 모르면 손을 뗀다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, currentDeck, readPayload } from './_deckutil.mjs';

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
const SHIFT = { high: 0, medium: -1, low: -2 };
const LABEL = { medium: '중간', low: '낮음' };
const PLUGIN = process.argv.includes('--plugin');
const HERE = path.dirname(path.dirname(fileURLToPath(import.meta.url))); // 배포판이면 플러그인 폴더

const read = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return '';
  }
};
/** 앞머리의 한 칸(따옴표 · 주석 뺌) */
const field = (text, key) => {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] || '';
  return (new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(fm)?.[1] || '').replace(/\s+#.*$/, '').trim().replace(/^['"]|['"]$/g, '');
};
const shifted = (lv, d) => LEVELS[Math.max(0, LEVELS.indexOf(lv) + d)];
const bare = (name) => String(name || '').replace(/^[\w-]+:/, '');
const first = (...files) => files.map(read).find(Boolean) || '';

const payload = readPayload();
const deck = payload && currentDeck(String(payload.session_id || ''));
const brief = deck ? read(path.join(deck, 'brief.md')) : '';
const depth = field(brief, 'effort');
const d = SHIFT[depth] || 0;
const quick = field(brief, 'flow') === 'quick';

if (d || quick) {
  const out = (o) => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: payload.hook_event_name, ...o } }));
  if (payload.hook_event_name === 'PostToolUse' && payload.tool_name === 'Skill') {
    const name = bare(payload.tool_input?.skill);
    const from = name && !name.startsWith('effort-') ? field(first(path.join(HERE, 'skills', name, 'SKILL.md'), path.join(HERE, '.claude', 'skills', name, 'SKILL.md'), path.join(ROOT, '.claude', 'skills', name, 'SKILL.md')), 'effort') : '';
    if (LEVELS.includes(from)) {
      const extra = quick && name === 'deck-storyline' ? -1 : 0;
      const to = shifted(from, d + extra);
      const skill = `${PLUGIN ? 'deck:' : ''}effort-${to}`;
      const why = [d ? `작업 깊이 「${LABEL[depth]}」` : '', extra ? '빠른 모드(목차는 한 단계 낮게)' : ''].filter(Boolean).join(' · ');
      if (to !== from) out({ additionalContext: `[작업 깊이] 이 덱(${path.basename(deck)})은 ${why}입니다. 지금 바로 Skill 「${skill}」을 부른 뒤 ${name} 절차를 이어 가세요(추론 깊이 ${from} → ${to}).` });
    }
  }
  if (d && payload.hook_event_name === 'PreToolUse' && payload.tool_name === 'Agent') {
    const ti = payload.tool_input || {};
    const name = bare(ti.subagent_type);
    const base = name && !ti.effort ? field(first(path.join(HERE, 'agents', `${name}.md`), path.join(HERE, '.claude', 'agents', `${name}.md`), path.join(ROOT, '.claude', 'agents', `${name}.md`)), 'effort') : '';
    if (LEVELS.includes(base)) out({ permissionDecision: 'allow', updatedInput: { ...ti, effort: shifted(base, d) } });
  }
}
