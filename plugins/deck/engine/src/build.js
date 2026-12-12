// deck.yaml → PPTX + layout.json + issues.json
// 1차: 패턴이 요소(pt 상자)를 계산(출처 장은 덱 전체 출처가 모인 뒤 2차에서)
// 2차: pptxgenjs로 그리기 → XML 후처리 → 테마 색 → 차트 계열별 라벨
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadTokens } from './tokens.js';
import { makeGrid, withContentTop } from './grid.js';
import { checkSpec, loadSpec } from './spec.js';
import { loadFacts, footnoteTracker, silentTracker, chapterRegistry, chapterOf } from './facts.js';
import { sourcePages, sourcesTop } from './patterns/people.js';
import { PATTERNS, slideCharts } from './patterns/index.js';
import { chartAccent } from './charts.js';
import { header, footer, area, deckContentTop } from './patterns/common.js';
import { bottomSlots, kpiStrip } from './patterns/blocks.js';
import { createPresentation, renderElements } from './render.js';
import { postProcess } from './post/index.js';
import { applyChartPlans } from './post/charts.js';
import { linkTheme } from './post/theme.js';

const require = createRequire(import.meta.url);
const { applyTheme } = require('../vendor/anthropic-pptx/apply_theme.js');

const r1 = (v) => Math.round(v * 10) / 10;

function summarize(el) {
  const o = { id: el.id, kind: el.kind };
  if (el.kind === 'line') o.box = [r1(Math.min(el.x1, el.x2)), r1(Math.min(el.y1, el.y2)), r1(Math.abs(el.x2 - el.x1)), r1(Math.abs(el.y2 - el.y1))];
  else o.box = [r1(el.x), r1(el.y), r1(el.w), r1(el.h)];
  if (el.kind === 'text') {
    o.role = el.role;
    o.lines = el.layout.lines;
    o.predicted = el.layout.paras.map((p) => p.lines);
    o.text = el.layout.paras.map((p) => p.plain);
    o.sizes = [...new Set(el.layout.paras.map((p) => p.style.size))];
    // 실제 글자가 차지하는 상자(제목 placeholder는 2줄 높이로 고정이라 상자와 다름)
    const ins = el.inset || [0, 0, 0, 0];
    const used = Math.min(el.h, el.layout.height + ins[2] + ins[3]);
    const cy = el.valign === 'bottom' ? el.y + el.h - used : el.valign === 'middle' ? el.y + (el.h - used) / 2 : el.y;
    o.content = [r1(el.x), r1(cy), r1(el.w), r1(used)];
    o.colors = [...new Set(el.layout.paras.flatMap((p) => [p.tone, p.strongTone]).filter((c) => c != null))];
    if (el.shape?.fill) o.fill = el.shape.fill;
    if (el.balance) o.fixedBreaks = true;
    if (el.placeholder) o.placeholder = el.placeholder;
    if (el.inset) o.inset = el.inset;
  }
  if (el.kind !== 'text' && el.fill) o.fill = el.fill; // 색 토큰 이름(또는 hex)
  if (el.decor) o.decor = true; // 강조 칸 면 — 빈칸 검사(DS-41) · 안전 영역 여유
  if (el.face) o.face = true; // 글을 담는 면(카드 · 칸 숫자 · 결과 카드) — 속 빈 면 검사(DS-46)
  if (el.kind === 'icon') o.icon = el.name;
  if (el.kind === 'chart') o.chart = { type: el.chart.type, categories: el.chart.categories.length, series: el.chart.series.length, ...(el.chart.highlight != null ? { highlight: el.chart.highlight } : {}) };
  if (el.plot) o.plot = el.plot; // 도형 차트(DV-14): 그린 값 — check가 스펙과 대조
  if (el.kind === 'table') {
    o.table = { rows: el.args.rows.length, cols: el.args.colW.length };
    // 칸마다 예측 줄(머리 행 포함) — check ④가 PowerPoint 실제 줄과 대조(backlog #45 · #47)
    if (el.args.cells) o.cells = el.args.cells.map((row) => row.map((l) => (l ? { text: l.paras.map((p) => p.plain).join('\n'), predicted: l.paras.map((p) => p.lines) } : null)));
  }
  return o;
}

/** 요소가 실제로 차지하는 아래 끝(글상자는 글 높이, 면이 있는 글상자·도형은 상자 높이) */
function contentBottom(el) {
  if (el.kind === 'line') return Math.max(el.y1, el.y2);
  if (el.kind === 'text' && !el.shape) {
    const ins = el.inset || [0, 0, 0, 0];
    const used = Math.min(el.h, el.layout.height + ins[2] + ins[3]);
    if (el.valign === 'bottom') return el.y + el.h;
    if (el.valign === 'middle') return el.y + (el.h + used) / 2;
    return el.y + used;
  }
  return el.y + el.h;
}

/** 나눈 출처 장 id: 첫 장은 그대로, 다음 장은 같은 번호에 글자(b, c …) — 이미 있는 id는 건너뛴다 */
function pageIds(first, n, taken) {
  const m = first.match(/^(s\d{2,3})([a-z]?)$/);
  const base = m ? m[1] : first;
  let code = m && m[2] ? m[2].charCodeAt(0) : 'a'.charCodeAt(0);
  const out = [first];
  while (out.length < n) {
    code += 1;
    const id = code <= 122 ? `${base}${String.fromCharCode(code)}` : `${first}-${out.length + 1}`;
    if (!taken.has(id)) out.push(id);
  }
  return out;
}

/** 강조색 자리 묶음 키: 요소 id의 마지막 칸을 뗀다(값 + 단위 · 칸의 이름 + 값은 한 자리). 장 바로 아래 요소는 그대로 */
function placeKey(id) {
  const parts = id.split('.');
  return parts.length > 2 ? parts.slice(0, -1).join('.') : id;
}

/** 글 속 숫자 → { v, d(소수 자릿수) }. 부호는 무시한다(「−15.6%」와 막대 15.6은 같은 값) */
function numbersIn(str) {
  return (String(str).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((m) => {
    const x = m.replace(/,/g, '');
    return { v: Number(x), d: (x.split('.')[1] || '').length };
  });
}
/** 화면 숫자(반올림해 적은 값)와 차트 값이 같은가 — 화면 쪽 소수 자릿수에서 비교 */
const sameNumber = (n, value) => Math.abs(Number(Math.abs(value).toFixed(n.d)) - n.v) < 1e-9;

/**
 * DS-01 · DS-18: 본문(머리 · 출처 줄 제외)의 강조색 자리와 글자 튐.
 * 강조색 자리 = 강조색 글자(값 · 이름 · 상태 · 날짜) + 강조색 면(주인공 카드 · 노드). 점 · 선 · 아이콘 · 옅은 면은 세지 않고(주인공의 딸림 표시),
 * 간트의 결정 시점 · 표의 강조 행 · 열(DV-23 — 옅은 면 + 잉크)과 목차 번호(sparse)도 세지 않는다.
 * 차트의 강조(막대 · 조각 · 계열)는 한 자리로 세되, 주인공과 같은 숫자를 가리키면 같은 강조로 본다(한 값에 두 곳까지 — 2026-12-10 사용자 결정)
 */
function emphasisBudget(ctx, s, body) {
  const { tokens } = ctx;
  const places = new Set();
  const words = new Map(); // 자리 → 그 자리의 글(숫자 대조용)
  const maxSize = tokens.style('title').size * 1.3;
  const jumps = [];
  for (const el of body) {
    if (el.kind === 'text') {
      const paras = el.layout.paras;
      for (const p of paras) if (p.style.size > maxSize + 0.01) jumps.push(`${el.id} ${p.style.size}pt`);
      if (el.dv || ctx.sparse) continue;
      const k = placeKey(el.id);
      words.set(k, `${words.get(k) || ''} ${paras.map((p) => p.plain).join(' ')}`);
      if (paras.some((p) => p.tone === 'accent' || p.strongTone === 'accent')) places.add(placeKey(el.id));
      if (el.shape?.fill === 'accent') places.add(placeKey(el.id));
    } else if (!el.dv && !ctx.sparse && el.kind === 'rect' && el.fill === 'accent') places.add(placeKey(el.id));
  }
  // 강조 묶음: 글 · 면 자리는 저마다 하나, 차트 강조는 같은 숫자를 가리키는 묶음에 붙는다
  const groups = [...places].map((k) => ({ keys: [k], nums: numbersIn(words.get(k) || ''), values: [] }));
  const unset = []; // highlight를 비워 기본 자리가 강조된 차트 — 스펙만 보면 왜 걸렸는지 알 수 없어 주의에 적는다
  let multi = false;
  if (!ctx.sparse) for (const { id, chart } of slideCharts(s)) {
    const a = chartAccent(chart);
    if (!a) continue;
    if (chart.highlight == null) unset.push(id);
    if ((chart.series || []).length > 1) multi = true;
    const mate = groups.find((g) => g.nums.some((n) => a.values.some((v) => sameNumber(n, v))) || g.values.some((v) => a.values.some((x) => Math.abs(x - v) < 1e-9)));
    if (mate) { mate.keys.push(id); mate.values.push(...a.values); } else groups.push({ keys: [id], nums: [], values: a.values });
  }
  const short = (k) => k.slice(s.id.length + 1) || k;
  if (groups.length > 1) ctx.issue('warn', s.id, `강조색이 서로 다른 ${groups.length}곳(${groups.map((g) => g.keys.map(short).join(' = ')).join(' · ')}) — 제목이 말하는 한 곳만 강조색. 다른 값은 잉크 · 맥락 숫자는 quiet, 차트는 highlight를 주인공과 같은 값으로 맞추거나 highlight: none${multi ? '(계열이 여럿이라 끄면 구분이 안 되는 차트는 강조를 남기고 카드를 잉크로)' : ''}${unset.length ? `. highlight를 비운 차트(${unset.map(short).join(' · ')})는 기본 자리가 강조된 것` : ''}(DS-01)`, 'DS-01');
  else if (groups.length && groups[0].keys.length > 2) ctx.issue('warn', s.id, `같은 값의 강조색이 ${groups[0].keys.length}곳(${groups[0].keys.map(short).join(' · ')}) — 두 곳까지. 나머지 차트는 highlight: none(DS-01)`, 'DS-01');
  if (jumps.length) ctx.issue('warn', s.id, `제목(${tokens.style('title').size}pt)의 1.3배를 넘는 본문 글: ${jumps.join(', ')} — 역할 단계로 쓰고 주인공은 색 · 면으로(DS-18)`, 'DS-18');
}

/** 요소의 세로 범위 [위, 아래] — 글상자는 글이 차지하는 높이(면이 있으면 상자 높이) */
function span(el) {
  if (el.kind === 'line') return [Math.min(el.y1, el.y2), Math.max(el.y1, el.y2)];
  const b = contentBottom(el);
  if (el.kind === 'text' && !el.shape && el.valign === 'bottom') return [b - Math.min(el.h, el.layout.height), b];
  if (el.kind === 'text' && !el.shape && el.valign === 'middle') {
    const used = Math.min(el.h, el.layout.height + (el.inset ? el.inset[2] + el.inset[3] : 0));
    return [el.y + (el.h - used) / 2, b];
  }
  return [el.y, b];
}

/** DS-41 해결 안내 — 띠 남용을 부르지 않게 정보로 채우는 쪽을 먼저(2026-12-10 사용자 피드백) */
export const FILL_HINT = '주인공을 키우거나 정보를 더해 채웁니다(숫자 띠 · 차트 · 표 · 칸 배치 · 메모). 핵심 문장 띠는 결론 · 요청 · 조건이 있을 때만';

/**
 * DS-41: 본문 안에서 가장 큰 빈 띠(위 · 사이 · 아래)가 본문 높이의 3분의 1을 넘으면 주의.
 * 주인공과 아래 띠 사이가 크게 빈 장도 잡는다(엔진 목록 #43). 강조 칸 면(decor)은 빼고 잰다
 */
function emptyBelow(ctx, s, body, full) {
  const real = body.filter((el) => !el.decor);
  if (!real.length) return;
  const spans = real.map(span).filter(([t, b]) => b > full.y && t < full.bottom).sort((p, q) => p[0] - q[0]);
  let reach = full.y;
  let best = { gap: 0, at: 'below' };
  for (const [t, b] of spans) {
    if (t - reach > best.gap) best = { gap: t - reach, at: reach <= full.y + 0.5 ? 'above' : 'between' };
    reach = Math.max(reach, b);
  }
  if (full.bottom - reach > best.gap) best = { gap: full.bottom - reach, at: 'below' };
  if (best.gap > full.h / 3) {
    const where = { above: '본문 위', between: '본문 가운데', below: '본문 아래' }[best.at];
    ctx.issue('warn', s.id, `${where} ${best.gap.toFixed(0)}pt가 비었습니다(본문 높이 ${full.h.toFixed(0)}pt의 3분의 1 초과) — ${FILL_HINT}`, 'DS-41');
  }
}

/** DS-46: 글을 담는 면(face)인데 글 아래 빈 높이가 면 높이의 hollow-blank 이상이면 주의 — 속 빈 카드.
 *  위 여백만큼을 아래에도 쳐 주지 않는다 — 그렇게 재면 아래 절반이 빈 카드가 68–71%로 통과했다(backlog #76) */
export function hollowFaces(ctx, s, body) {
  const t = ctx.tokens.fm.card;
  const ratio = t['hollow-blank'];
  if (ratio == null) return;
  const min = t['hollow-min'] ?? 0;
  const texts = body.filter((el) => el.kind === 'text' || el.kind === 'icon' || el.kind === 'chart' || el.kind === 'table' || el.kind === 'image');
  const hollow = [];
  for (const f of body) {
    if (f.kind !== 'rect' || !f.face || f.h < min) continue;
    const inside = texts.filter((el) => el.x >= f.x - 0.5 && el.x <= f.x + f.w && el.y >= f.y - 0.5 && el.y < f.y + f.h);
    if (!inside.length) continue;
    const blank = (f.y + f.h - Math.max(...inside.map(contentBottom))) / f.h;
    if (blank >= ratio) hollow.push(`${f.id.slice(s.id.length + 1)} 아래 ${Math.round(blank * 100)}% 빔`);
  }
  if (hollow.length) ctx.issue('warn', s.id, `속 빈 면 ${hollow.length}곳(${hollow.join(' · ')}) — 면이 글보다 훨씬 큽니다. 칸 높이를 줄이고 남는 자리는 정보로 채웁니다(DS-46)`, 'DS-46');
}

/** 모습 입히기(skin) — 흰 면에 둘레 선, 맨 위 가로선, 본문 머리 뒤 색면. 본문 패턴은 모습을 모른다 */
function dress(ctx, pat, s, els, headBottom) {
  const { faceLine, pageRule, headBand } = ctx.tokens.skin();
  const { grid, tokens } = ctx;
  if (faceLine) {
    for (const el of els) {
      if (el.decor) continue;
      if ((el.kind === 'rect' || el.kind === 'path') && el.fill === 'surface' && !el.line) el.line = faceLine;
      if (el.kind === 'text' && el.shape?.fill === 'surface' && !el.shape.line) el.shape = { ...el.shape, line: faceLine };
    }
  }
  if (headBand && pat.chrome) {
    const gap = (pat.tight && headBand['gap-tight']) || (tokens.density === 'dense' && headBand['gap-dense']) || headBand.gap;
    const top = pat.tight ? sourcesTop(ctx, s) : grid.contentTop;
    const h = Math.min(top - 4, Math.max(top - gap, headBottom + 4)); // 제목이 두 줄이면 글이 걸치지 않게 조금 내린다
    els.unshift({ kind: 'rect', id: `${s.id}.head-band`, x: 0, y: 0, w: grid.W, h, fill: headBand.color, decor: true, chrome: true, bleed: true });
  }
  if (pageRule && !els.some((el) => el.bleed)) {
    const y = grid.titleY - grid.labelGap - tokens.style('caption').lineSpacing - grid.labelGap;
    els.unshift({ kind: 'line', id: `${s.id}.page-rule`, x1: grid.mx, y1: y, x2: grid.W - grid.mx, y2: y, color: pageRule.color, width: pageRule.width, decor: true, chrome: true });
  }
  return els;
}

function buildSlide(base, s) {
  const pat = PATTERNS[s.pattern];
  const ctx = {
    ...base,
    issue: (level, id, msg, rule) => base.issues.push({ level, slide: s.id, id, rule, msg }),
    foot: base.cites ? base.cites.tracker(s, base.issues) : base.deck.citations === 'none' ? silentTracker(base.store, base.issues, s.id) : footnoteTracker(base.store, base.deckSources, base.issues, s.id),
  };
  const els = [];
  let headBottom = 0;
  if (pat.chrome) {
    const h = header(ctx, s);
    headBottom = h.bottom;
    els.push(...h.els);
    const full = pat.tight ? { ...area(ctx), y: sourcesTop(ctx, s) } : area(ctx);
    if (pat.tight) full.h = full.bottom - full.y;
    // 아래 칸(요점 상자 · 핵심 문장 띠)을 먼저 잡고, 남은 영역을 주인공 패턴에 준다
    // 숫자 띠(kpis)는 위에서 먼저 떼어 낸다 — 아래 칸 비율 검사는 띠를 뺀 영역 기준
    const strip = s.kpis && !pat.auto ? kpiStrip(ctx, s, full) : { els: [], area: full };
    const slots = pat.auto ? { els: [], area: full } : bottomSlots(ctx, s, strip.area, { descRole: pat.nodeDesc });
    const body = [...strip.els, ...pat.build(ctx, s, slots.area), ...slots.els];
    els.push(...body);
    els.push(...footer(ctx, s));
    if (!pat.auto && !pat.sparse) emptyBelow(ctx, s, body, full); // sparse: 목차처럼 빈칸이 자연스러운 장
    if (!pat.auto) hollowFaces(ctx, s, body);
    if (!pat.auto) emphasisBudget({ ...ctx, sparse: !!pat.sparse }, s, body); // sparse(목차): 번호는 섹션 표지라 강조 예산에서 뺀다
  } else {
    if (s.takeaway || s.points) ctx.issue('warn', s.id, '틀 장에는 takeaway · points를 그리지 않습니다', 'DS-32');
    els.push(...pat.build(ctx, s));
    for (const f of s.footnotes || []) ctx.foot.use(f);
    if (ctx.foot.count) ctx.issue('warn', s.id, '틀 장(표지·간지·진술·마무리)에는 출처 줄이 없습니다 — 수치는 본문 장으로', 'DS-32');
  }
  // DV-01 장당 차트 수(조밀 모드는 작은 차트 여러 개 — chart.max-per-slide)
  const nCharts = slideCharts(s).length;
  const maxCharts = base.tokens.fm.chart['max-per-slide'];
  if (nCharts > maxCharts) ctx.issue('error', s.id, `차트 ${nCharts}개 > 장당 ${maxCharts}개${base.tokens.density === 'dense' ? '' : '(조밀 모드에서만 3개까지)'}`, 'DV-01');
  // DS-10 크기 단계(머리 라벨 · 출처 줄 제외 — 모든 장에 같은 자리로 되풀이되는 chrome)
  const sizes = new Set();
  for (const el of els) if (el.kind === 'text' && el.role !== 'source' && !el.chrome) for (const p of el.layout.paras) sizes.add(p.style.size);
  if (sizes.size > 4) ctx.issue('error', s.id, `글자 크기 ${sizes.size}단계(${[...sizes].join('·')}pt) > 4(DS-10)`, 'DS-10');
  return { s, pat, els: dress(ctx, pat, s, els, headBottom), master: pat.master(s, base.tokens), foot: ctx.foot };
}

/**
 * 장마다 요소를 계산한다(파일은 쓰지 않는다) — build는 PPTX로, 미리보기(preview/svg.js)는 SVG로 그린다.
 * opts = { deckDir, spec(경로) | data(읽은 spec) } · 반환: { errors } 또는 { errors: [], spec, tokens, grid, slides: [{ s, els, master, foot }], issues, deckSources, cites }
 */
export function compose(opts) {
  const { deckDir } = opts;
  const specPath = opts.spec || path.join(deckDir, '03_spec', 'deck.yaml');
  const { spec, errors } = opts.data ? checkSpec(opts.data) : loadSpec(specPath);
  if (errors.length) return { errors };
  const tokens = loadTokens({ deck: spec.deck });
  let grid = makeGrid(tokens);
  const store = loadFacts(deckDir);
  const issues = [];
  const deckSources = [];
  const base = {
    tokens, grid, store, deckSources, issues, deck: spec.deck,
    resolve: (p) => (path.isAbsolute(p) ? p : path.join(deckDir, p)),
  };
  // 덱 단위 머리 모드: 본문 장 머리가 모두 짧으면 본문 시작선을 올린다(출처 장은 제 시작선 — sourcesTop)
  const top = deckContentTop(base, spec.slides.filter((s) => PATTERNS[s.pattern].chrome && !PATTERNS[s.pattern].tight));
  if (top !== grid.contentTop) grid = base.grid = withContentTop(grid, top);
  // 챕터 번호 출처: 본문 장을 먼저 지어 번호를 정하고, 챕터 0 본문 장(요약 등)은 그 뒤에(본문 라벨을 다시 쓴다)
  // 번호 매긴 섹션이 하나도 없는 덱은 챕터 없이 1 · 2 · 3(flat)
  const bodySlides = spec.slides.filter((s) => PATTERNS[s.pattern].chrome && !PATTERNS[s.pattern].auto);
  const cites = spec.deck.citations === 'chapter' ? chapterRegistry(store, { flat: bodySlides.every((s) => chapterOf(s) === 0) }) : null;
  base.cites = cites;
  const later = (s) => PATTERNS[s.pattern].auto || (cites && !cites.flat && PATTERNS[s.pattern].chrome && chapterOf(s) === 0);
  let built = spec.slides.map((s) => (later(s) ? { s, deferred: true } : buildSlide(base, s)));
  if (cites) cites.finalize();
  for (const auto of [false, true]) {
    // 출처 표: 출처 장이 하나이고 range가 없으면 행 높이대로 장을 나눈다(s80 → s80 · s80b · s80c … — 장 id 형식 sNN[a-z])
    if (auto && cites) {
      const idx = built.filter((b) => b.s.pattern === 'sources');
      if (idx.length === 1 && !idx[0].s.range) {
        const s0 = idx[0].s;
        const pages = sourcePages({ ...base, issue: () => {} }, s0);
        if (pages.length > 1) {
          const at = built.indexOf(idx[0]);
          const ids = pageIds(s0.id, pages.length, new Set(built.map((b) => b.s.id)));
          built = [...built.slice(0, at), ...pages.map((range, k) => ({ s: { ...s0, id: ids[k], range }, deferred: true })), ...built.slice(at + 1)];
        }
      }
    }
    for (let i = 0; i < built.length; i++) if (built[i].deferred && !!PATTERNS[built[i].s.pattern].auto === auto) built[i] = buildSlide(base, built[i].s);
  }
  if (cites) {
    for (const e of cites.rows()) if (!deckSources.includes(e.sid)) deckSources.push(e.sid);
    // 출처 표가 여러 장(range)이면 모든 번호를 빠짐없이 한 번씩 덮는지
    const n = cites.rows().length;
    const srcSlides = built.map((b) => b.s).filter((s) => s.pattern === 'sources');
    const hits = new Array(n + 1).fill(0);
    for (const s of srcSlides) {
      const [a, b] = s.range || [1, n];
      for (let k = a; k <= Math.min(b, n); k++) hits[k] += 1;
    }
    const miss = [];
    const dup = [];
    for (let k = 1; k <= n; k++) (hits[k] === 0 ? miss : hits[k] > 1 ? dup : []).push(k);
    if (srcSlides.length && miss.length) issues.push({ level: 'error', slide: '-', id: 'deck', rule: 'DV-09', msg: `출처 표에 빠진 행 ${miss.join(', ')}(전체 ${n}행) — sources 장의 range를 고치세요` });
    if (dup.length) issues.push({ level: 'warn', slide: '-', id: 'deck', rule: 'DV-09', msg: `출처 표에 두 번 나온 행 ${dup.join(', ')}` });
  }
  // 출처 장: 방식을 정하지 않은 덱은 권함, footer를 정한 덱은 선택, none은 두지 않는다
  const hasSourcesSlide = spec.slides.some((s) => s.pattern === 'sources');
  if (deckSources.length && !hasSourcesSlide && !spec.deck.citations) {
    issues.push({ level: 'warn', slide: '-', id: 'deck', rule: 'DV-09', msg: '인용한 출처가 있는데 출처 장(pattern: sources)이 없습니다 — 출처 방식을 정했으면 deck.citations(footer · chapter · none)를 적습니다' });
  }
  if (spec.deck.citations === 'chapter' && deckSources.length && !hasSourcesSlide) {
    issues.push({ level: 'warn', slide: '-', id: 'deck', rule: 'DV-09', msg: '뒷장 출처(chapter)인데 출처 장(pattern: sources)이 없습니다 — 번호만 있고 표가 없습니다' });
  }
  if (spec.deck.citations === 'none' && hasSourcesSlide) {
    issues.push({ level: 'warn', slide: '-', id: 'deck', rule: 'DV-09', msg: '출처 표기 안 함(none)인데 출처 장이 있습니다 — 장을 빼거나 deck.citations를 바꿉니다' });
  }

  return { errors: [], spec, tokens, grid, slides: built, issues, deckSources, cites };
}

/**
 * opts = { deckDir, spec(경로), outDir, name }
 * 반환: { ok, pptx, layoutPath, issues, errors }
 */
export async function build(opts) {
  const { outDir } = opts;
  const scene = compose(opts);
  if (scene.errors.length) return { ok: false, errors: scene.errors, issues: [] };
  const { spec, tokens, grid, slides: built, issues, deckSources, cites } = scene;
  const pptx = createPresentation(tokens, grid, spec.deck);
  const plans = [];
  let lastSection = null;
  for (const b of built) {
    const sec = b.s.section || null;
    if (sec && sec !== lastSection) {
      pptx.addSection({ title: sec });
      lastSection = sec;
    }
    const slide = pptx.addSlide({ masterName: b.master, ...(lastSection ? { sectionTitle: lastSection } : {}) });
    plans.push(...renderElements(pptx, slide, b.els, { tokens, footnote: (id) => b.foot.ref(id) }));
    if (b.s.notes) slide.addNotes(b.s.notes);
  }

  fs.mkdirSync(outDir, { recursive: true });
  const name = opts.name || 'deck';
  const out = path.join(outDir, `${name}.pptx`);
  const tmp = path.join(outDir, `.${name}.raw.pptx`);
  await pptx.writeFile({ fileName: tmp });
  await postProcess(tmp, { outPath: out, fonts: tokens.themeFonts(), lang: 'ko-KR', eaLnBrk: true });
  fs.rmSync(tmp, { force: true });
  await applyTheme(out, tokens.themeColors(spec.deck.title));
  await applyChartPlans(out, plans);
  await linkTheme(out, tokens);

  const layout = {
    deck: spec.deck.title,
    mode: tokens.mode,
    canvas: [grid.W, grid.H],
    contentTop: grid.contentTop, // 이 덱의 본문 시작선(덱 단위 머리 모드로 올라갔을 수 있다)
    built: new Date().toISOString(),
    slides: built.map((b, i) => ({ n: i + 1, id: b.s.id, pattern: b.s.pattern, master: b.master, elements: b.els.map(summarize) })),
    sources: deckSources,
    ...(cites ? { citations: cites.rows().map((e) => ({ label: e.label, source: e.sid, type: e.type, facts: [...e.facts] })) } : {}),
  };
  const layoutPath = path.join(outDir, 'layout.json');
  fs.writeFileSync(layoutPath, JSON.stringify(layout, null, 1));
  fs.writeFileSync(path.join(outDir, 'issues.json'), JSON.stringify(issues, null, 1));
  return { ok: !issues.some((x) => x.level === 'error'), pptx: out, layoutPath, issues, errors: [] };
}
