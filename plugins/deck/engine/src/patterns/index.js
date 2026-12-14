// 패턴 등록부 — `deck patterns`가 이 목록을 그대로 보여 준다(문서보다 우선하는 정본). 패턴별 예는 examples.yaml.
import fs from 'node:fs';
import { cover, section, statement, quote, closing } from './frames.js';
import { showcase } from './photo.js';
import { chart, table } from './data.js';
import { matrix, cycle, flow } from './diagrams.js';
import { hierarchy, hub, stack, steps, swot } from './structures.js';
import { team, sources } from './people.js';
import { cards, compare, timeline, merge, SLOT_FIELDS } from './blocks.js';
import { panels } from './panels.js';
import { gantt } from './gantt.js';
import { agenda } from './agenda.js';
import { leadLines } from './common.js';
import { loadTokens } from '../tokens.js';

export const PATTERNS = { cover, section, statement, quote, closing, agenda, chart, table, cards, compare, timeline, merge, matrix, cycle, flow, hierarchy, hub, stack, steps, swot, panels, showcase, gantt, team, sources };

/** 모든 장에 공통인 칸 */
export const COMMON_FIELDS = {
  id: { type: 'string', pattern: '^s\\d{2,3}[a-z]?$' },
  pattern: { enum: Object.keys(PATTERNS) },
  section: { type: 'string' },
  chapter: { type: 'integer', minimum: 0 }, // 출처 번호의 챕터(deck.citations: chapter). 비우면 section 앞 숫자
  title: { type: 'string', minLength: 1 },
  lead: { type: 'string' },
  footnotes: { type: 'array', items: { type: 'string' } },
  notes: { type: 'string' },
  ...SLOT_FIELDS, // 본문 장 아래 칸: takeaway(핵심 문장 띠) · points(요점 상자) — DESIGN.md §4.1
};

/**
 * 장 안의 차트 목록 [{ id, chart }] — id는 그린 요소 이름(차트 파트 · 도형 차트 plot.of와 같다).
 * 여러 차트를 그리는 패턴(panels)은 charts(s) 훅을 둔다. check ② · ②-2 · ⑥ · lint RS-01/02가 이것만 쓴다
 */
export function slideCharts(s) {
  const pat = PATTERNS[s.pattern];
  if (pat?.charts) return pat.charts(s);
  return s.chart ? [{ id: `${s.id}.chart`, chart: s.chart }] : [];
}

/** 장 안의 표 목록 [{ id, table }] — 여러 표를 그리는 패턴은 tables(s) 훅 */
export function slideTables(s) {
  const pat = PATTERNS[s.pattern];
  if (pat?.tables) return pat.tables(s);
  return s.table ? [{ id: `${s.id}.table`, table: s.table }] : [];
}

/**
 * 모든 장에 공통인 칸과 한도(`deck patterns` 끝줄). 숫자는 손으로 적지 않는다 — 줄 수는 머리 · 린트와 같은 함수,
 * 개수 한도는 디자인 값(design/base.yaml)에서 읽는다(문구만 낡아 안내대로 쓰면 주의에 걸리던 것 — 회고 5회차)
 */
export function commonBudget() {
  const std = loadTokens({ deck: { mode: 'read' } }).fm;
  const dense = loadTokens({ deck: { mode: 'read', density: 'dense' } }).fm;
  const lim = (g, k) => (std[g][k] === dense[g][k] ? `${std[g][k]}` : `${std[g][k]}(조밀 ${dense[g][k]})`);
  const { points } = SLOT_FIELDS;
  return [
    `모든 장 공통: id(sNN) · pattern · title(핵심구 — 1줄, 2줄은 주의) · section · lead(부제 — 주장 문장 ${leadLines(1)}줄까지, 제목이 2줄이면 ${leadLines(2)}줄) · footnotes · notes(발표자 노트)`,
    '틀 장 공통: photo(전면 사진 — 스톡 사진은 여기에만, DS-54)',
    `본문 장 공통 칸: kpis(위 숫자 띠, ${SLOT_FIELDS.kpis.minItems}–${lim('kpi', 'max-items')}개) · points(아래 요점 상자, ${points.minItems}–${points.maxItems}개) · takeaway(아래 핵심 문장 띠 — 결론 · 요청 · 조건이 있을 때만)`,
    `개수 한도: 카드 ${lim('card', 'max-items')}개 · 표 ${lim('table', 'max-rows')}행 × ${lim('table', 'max-cols')}열 · 도식 노드 ${lim('diagram', 'max-nodes')}개 · 장당 차트 ${lim('chart', 'max-per-slide')}개 · 칸 ${lim('panel', 'max-cells')}개 · 간트 ${lim('gantt', 'max-rows')}행`,
  ];
}

/** 패턴 카탈로그(사람·에이전트용 표) */
export function catalog() {
  return Object.values(PATTERNS).map((p) => ({
    name: p.name,
    chrome: p.chrome,
    summary: p.summary,
    required: p.schema.required || [],
    fields: Object.keys(p.schema.properties || {}),
    budget: p.budget,
  }));
}

/** 패턴별 deck.yaml 예(examples.yaml) → { 이름: [블록 글 …] }. 주석까지 그대로 보여 주려고 글로 자른다 */
export function patternExamples() {
  const text = fs.readFileSync(new URL('./examples.yaml', import.meta.url), 'utf8');
  const out = {};
  for (const block of text.split(/^(?=- id: )/m).slice(1)) {
    const name = /^ {2}pattern: (\S+)/m.exec(block)?.[1];
    (out[name] ||= []).push(block.trimEnd());
  }
  return out;
}
