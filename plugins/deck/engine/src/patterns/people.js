// 팀 장 · 출처 장(자동).
import { text, headBottom } from './common.js';
import { fullCite, sourceRow } from '../facts.js';
import { tableArgs } from '../tables.js';
import { imageEl } from '../images.js';

export const team = {
  name: 'team',
  chrome: true,
  summary: '팀: 사람마다 이름 · 역할 · 약력 1–3줄(실제 사진이 있으면 사진). 한 줄 3–4명, 최대 8명',
  budget: ['people: 2–8명', 'name 1줄 · role 1줄 · bio 3줄 이내', '사진은 실제 사진만(스톡·AI 금지)'],
  schema: {
    required: ['team'],
    properties: {
      team: {
        type: 'object',
        required: ['people'],
        properties: {
          people: {
            type: 'array', minItems: 2, maxItems: 8,
            items: {
              type: 'object', required: ['name', 'role'],
              properties: { name: { type: 'string' }, role: { type: 'string' }, bio: { type: ['string', 'array'] }, photo: { type: 'string' } },
            },
          },
        },
      },
    },
  },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    const { tokens, grid } = ctx;
    const people = s.team.people;
    const n = people.length;
    const perRow = n <= 4 ? n : n <= 6 ? 3 : 4;
    const span = 12 / perRow;
    const els = [];
    let y = a.y;
    const photo = tokens.mode === 'present' ? 112 : 96;
    for (let r = 0; r * perRow < n; r++) {
      const row = people.slice(r * perRow, (r + 1) * perRow);
      let rowH = 0;
      row.forEach((p, j) => {
        const i = r * perRow + j;
        const col = grid.span(j * span, span);
        const w = col.w - (span >= 4 ? 16 : 8);
        let yy = y;
        if (p.photo) {
          const im = imageEl(ctx, `${s.id}.photo${i + 1}`, ctx.resolve(p.photo), { x: col.x, y: yy, w: photo, h: photo }, { fit: 'cover' });
          if (im) els.push(im);
          yy += photo + 12;
        } else {
          els.push({ kind: 'line', id: `${s.id}.rule${i + 1}`, x1: col.x, y1: yy, x2: col.x + w, y2: yy, color: 'line', width: tokens.fm.stroke.hairline });
          yy += 12;
        }
        const bio = Array.isArray(p.bio) ? p.bio : p.bio ? [p.bio] : [];
        const paras = [
          { text: p.name, role: 'body', weight: tokens.fm.weights.strong },
          { text: p.role, role: 'caption', gapBefore: 2 },
          ...bio.map((b, k) => ({ text: b, role: 'caption', color: 'ink', gapBefore: k === 0 ? 8 : 2 })),
        ];
        const el = text(ctx, `${s.id}.person${i + 1}`, 'body', { x: col.x, y: yy, w }, paras);
        els.push(el);
        rowH = Math.max(rowH, yy + el.h - y);
      });
      y += rowH + 32;
    }
    if (y - 32 > a.bottom + 0.5) ctx.issue('error', `${s.id}.team`, `팀 블록이 본문 영역을 ${(y - 32 - a.bottom).toFixed(0)}pt 넘습니다 — 약력을 줄이세요`, 'DS-12');
    return els;
  },
};

export const sources = {
  name: 'sources',
  chrome: true,
  auto: true,
  tight: true, // 본문이 머리(제목 1줄) 바로 아래에서 시작 — table.sources.top-gap(DS-30 예외)
  summary: '출처 장(자동): 덱에서 인용한 출처를 모은다. deck.citations: chapter면 촘촘한 출처 표(번호 · 자료 · 위치 · 구분 · 기준 기간 · 산출), footer면 처음 나온 순서 목록, none이면 두지 않는다',
  budget: [
    'title 기본값 「출처」', '목록: 출처가 7개를 넘으면 두 단으로 나눈다', 'URL은 글자로 적는다(Mac PDF는 링크가 사라짐)',
    'files: hide — 받은 자료의 파일 이름을 적지 않는다',
    '출처 표가 길면 장 하나만 두면 엔진이 행 높이대로 장을 나눈다(s80 → s80 · s80b · s80c …). range: [시작, 끝]을 직접 주면 그대로',
  ],
  schema: {
    properties: {
      files: { enum: ['show', 'hide'] },
      range: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 2, maxItems: 2 },
    },
  },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    const { grid } = ctx;
    if (ctx.deck?.citations === 'none') return []; // 표기 안 함 — 빌드가 덱 단위로 알린다(DV-09)
    if (ctx.cites) return chapterTable(ctx, s, a);
    const list = ctx.deckSources.map((sid, i) => {
      const src = ctx.store.source(sid);
      return `${i + 1}. ${src ? fullCite(src, { files: s.files }) : sid}`;
    });
    if (!list.length) {
      ctx.issue('warn', `${s.id}.list`, '인용한 출처가 없습니다', 'DV-09');
      return [];
    }
    const twoCols = list.length > 7;
    const half = Math.ceil(list.length / 2);
    const cols = twoCols ? [list.slice(0, half), list.slice(half)] : [list];
    return cols.map((items, ci) => {
      const box = twoCols ? grid.span(ci * 6, 6) : grid.span(0, 10);
      return text(ctx, `${s.id}.list${ci + 1}`, 'caption', { x: box.x, y: a.y, w: box.w - (twoCols ? 16 : 0), h: a.h }, items, { color: 'ink', paraGap: 8 });
    });
  },
};

const SOURCE_COLUMNS = [
  { label: '번호', width: 0.6 }, { label: '자료', width: 3 }, { label: '위치(시트 · 쪽)', width: 2 },
  { label: '구분', width: 0.9 }, { label: '기준 기간', width: 1.1 }, { label: '산출', width: 2.4 },
];

/** 출처 표의 칸과 행 — 모든 행에서 빈 열(위치 · 기준 기간 · 산출)은 뺀다. 장을 나눠도 열이 같게 전체 행 기준(backlog #87) */
function sourceTable(ctx) {
  const all = ctx.cites.rows().map((e) => sourceRow(ctx.store, e));
  const keep = SOURCE_COLUMNS.map((_, ci) => ci < 2 || all.some((r) => String(r[ci] ?? '').trim()));
  return { columns: SOURCE_COLUMNS.filter((_, ci) => keep[ci]), rows: all.map((r) => r.filter((_, ci) => keep[ci])) };
}

/** 출처 장의 본문 시작선: 머리(라벨 · 제목 · 부제) 아래 + table.sources.top-gap — 본문 장과 같은 머리 계산(headBottom, backlog #94).
 * 본문 장 시작선보다 아래로는 내려가지 않는다 */
export function sourcesTop(ctx, s) {
  const { grid, tokens } = ctx;
  return Math.min(grid.contentTop, headBottom(ctx, { ...s, title: s.title || '출처' }) + (tokens.fm.table.sources?.['top-gap'] ?? grid.leadGap));
}

/** 챕터 번호 출처 표 — 파일 이름은 적지 않는다(자료명 · 위치만). 셀은 table.sources 토큰(촘촘하게, 행 한도 없음) */
function chapterTable(ctx, s, a) {
  const { columns, rows } = sourceTable(ctx);
  if (!rows.length) {
    ctx.issue('warn', `${s.id}.table`, '인용한 출처가 없습니다', 'DV-09');
    return [];
  }
  const [from, to] = s.range || [1, rows.length];
  if (s.range && from > rows.length) ctx.issue('warn', `${s.id}.table`, `range 시작 ${from} > 출처 ${rows.length}행`, 'DV-09');
  const part = rows.slice(from - 1, to);
  const args = tableArgs(ctx.tokens, { columns, rows: part }, { x: a.x, y: a.y, w: a.w }, `${s.id}.table`, ctx.tokens.fm.table.sources || {});
  for (const m of args.issues) ctx.issue(m.includes('AT-22') ? 'error' : 'warn', `${s.id}.table`, m, m.includes('AT-22') ? 'AT-22' : 'DV-24');
  if (a.y + args.height > a.bottom + 0.5) ctx.issue('error', `${s.id}.table`, `출처 표 높이 ${args.height.toFixed(0)}pt가 본문 영역을 넘습니다(남은 ${(a.bottom - a.y).toFixed(0)}pt) — range를 지우면 엔진이 장을 나눕니다`, 'DV-24');
  return [{ kind: 'table', id: `${s.id}.table`, x: a.x, y: a.y, w: a.w, h: args.height, args }];
}

/**
 * 출처 표를 행 높이대로 장에 나눈 범위 [[1, k], [k + 1, m], …] — 장마다 머리 행을 다시 그린다.
 * 출처 장이 하나이고 range가 없을 때 빌드가 부른다
 */
export function sourcePages(ctx, s) {
  const { grid, tokens } = ctx;
  const { columns, rows } = sourceTable(ctx);
  if (!rows.length) return [[1, 0]];
  const args = tableArgs(tokens, { columns, rows }, { x: grid.contentX, y: 0, w: grid.contentW }, `${s.id}.table`, tokens.fm.table.sources || {});
  const cap = grid.contentBottom - sourcesTop(ctx, s);
  const [head, ...rh] = args.rowHeights;
  const pages = [];
  let from = 1;
  let used = head;
  rh.forEach((h, i) => {
    if (used + h > cap + 0.5 && i + 1 > from) {
      pages.push([from, i]);
      from = i + 1;
      used = head;
    }
    used += h;
  });
  pages.push([from, rows.length]);
  return pages;
}
