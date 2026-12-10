// 패턴 등록부 — `deck patterns`가 이 목록을 그대로 보여 준다(문서보다 우선하는 정본).
import { cover, section, statement, closing } from './frames.js';
import { chart, table } from './data.js';
import { matrix, cycle, flow } from './diagrams.js';
import { hierarchy, hub, stack, steps, swot } from './structures.js';
import { team, sources } from './people.js';
import { cards, compare, timeline, merge, SLOT_FIELDS } from './blocks.js';
import { panels } from './panels.js';
import { gantt } from './gantt.js';
import { agenda } from './agenda.js';

export const PATTERNS = { cover, section, statement, closing, agenda, chart, table, cards, compare, timeline, merge, matrix, cycle, flow, hierarchy, hub, stack, steps, swot, panels, gantt, team, sources };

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
