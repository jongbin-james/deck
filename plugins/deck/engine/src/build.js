// deck.yaml → PPTX + layout.json + issues.json
// 1차: 패턴이 요소(pt 상자)를 계산(출처 장은 덱 전체 출처가 모인 뒤 2차에서)
// 2차: pptxgenjs로 그리기 → XML 후처리 → 테마 색 → 차트 계열별 라벨
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadTokens } from './tokens.js';
import { makeGrid } from './grid.js';
import { loadSpec } from './spec.js';
import { loadFacts, footnoteTracker, chapterRegistry, chapterOf } from './facts.js';
import { PATTERNS, slideCharts } from './patterns/index.js';
import { header, footer, area } from './patterns/common.js';
import { bottomSlots, kpiStrip } from './patterns/blocks.js';
import { createPresentation, renderElements } from './render.js';
import { postProcess } from './post/index.js';
import { applyChartPlans } from './post/charts.js';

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
    if (el.balance) o.fixedBreaks = true;
    if (el.placeholder) o.placeholder = el.placeholder;
    if (el.inset) o.inset = el.inset;
  }
  if (el.decor) o.decor = true; // 강조 칸 면 — 빈칸 검사(DS-41) · 안전 영역 여유
  if (el.kind === 'icon') o.icon = el.name;
  if (el.kind === 'chart') o.chart = { type: el.chart.type, categories: el.chart.categories.length, series: el.chart.series.length };
  if (el.plot) o.plot = el.plot; // 도형 차트(DV-14): 그린 값 — check가 스펙과 대조
  if (el.kind === 'table') o.table = { rows: el.args.rows.length, cols: el.args.colW.length };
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

/** DS-41: 본문 아래가 본문 높이의 3분의 1 넘게 비면 주의 */
function emptyBelow(ctx, s, body, full) {
  const real = body.filter((el) => !el.decor); // 강조 칸 면처럼 영역을 덮기만 하는 면은 빼고 잰다
  if (!real.length) return;
  const low = Math.max(...real.map(contentBottom));
  const gap = full.bottom - low;
  if (gap > full.h / 3) ctx.issue('warn', s.id, `본문 아래 ${gap.toFixed(0)}pt가 비었습니다(본문 높이 ${full.h.toFixed(0)}pt의 3분의 1 초과) — points · takeaway로 채우거나 주인공을 키웁니다`, 'DS-41');
}

function buildSlide(base, s) {
  const pat = PATTERNS[s.pattern];
  const ctx = {
    ...base,
    issue: (level, id, msg, rule) => base.issues.push({ level, slide: s.id, id, rule, msg }),
    foot: base.cites ? base.cites.tracker(s, base.issues) : footnoteTracker(base.store, base.deckSources, base.issues, s.id),
  };
  const els = [];
  if (pat.chrome) {
    const h = header(ctx, s);
    els.push(...h.els);
    const full = area(ctx);
    // 아래 칸(요점 상자 · 핵심 문장 띠)을 먼저 잡고, 남은 영역을 주인공 패턴에 준다
    // 숫자 띠(kpis)는 위에서 먼저 떼어 낸다 — 아래 칸 비율 검사는 띠를 뺀 영역 기준
    const strip = s.kpis && !pat.auto ? kpiStrip(ctx, s, full) : { els: [], area: full };
    const slots = pat.auto ? { els: [], area: full } : bottomSlots(ctx, s, strip.area);
    const body = [...strip.els, ...pat.build(ctx, s, slots.area), ...slots.els];
    els.push(...body);
    els.push(...footer(ctx, s));
    if (!pat.auto && !pat.sparse) emptyBelow(ctx, s, body, full); // sparse: 목차처럼 빈칸이 자연스러운 장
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
  return { s, pat, els, master: pat.master(s), foot: ctx.foot };
}

/**
 * opts = { deckDir, spec(경로), outDir, name }
 * 반환: { ok, pptx, layoutPath, issues, errors }
 */
export async function build(opts) {
  const { deckDir, outDir } = opts;
  const specPath = opts.spec || path.join(deckDir, '03_spec', 'deck.yaml');
  const { spec, errors } = loadSpec(specPath);
  if (errors.length) return { ok: false, errors, issues: [] };
  const tokens = loadTokens({ deck: spec.deck });
  const grid = makeGrid(tokens);
  const store = loadFacts(deckDir);
  const issues = [];
  const deckSources = [];
  const base = {
    tokens, grid, store, deckSources, issues, deck: spec.deck,
    resolve: (p) => (path.isAbsolute(p) ? p : path.join(deckDir, p)),
  };
  // 챕터 번호 출처: 본문 장을 먼저 지어 번호를 정하고, 챕터 0 본문 장(요약 등)은 그 뒤에(본문 라벨을 다시 쓴다)
  const cites = spec.deck.citations === 'chapter' ? chapterRegistry(store) : null;
  base.cites = cites;
  const later = (s) => PATTERNS[s.pattern].auto || (cites && PATTERNS[s.pattern].chrome && chapterOf(s) === 0);
  const built = spec.slides.map((s) => (later(s) ? { s, deferred: true } : buildSlide(base, s)));
  if (cites) cites.finalize();
  for (const auto of [false, true]) {
    for (let i = 0; i < built.length; i++) if (built[i].deferred && !!PATTERNS[built[i].s.pattern].auto === auto) built[i] = buildSlide(base, built[i].s);
  }
  if (cites) {
    for (const e of cites.rows()) if (!deckSources.includes(e.sid)) deckSources.push(e.sid);
    // 출처 표가 여러 장(range)이면 모든 번호를 빠짐없이 한 번씩 덮는지
    const n = cites.rows().length;
    const srcSlides = spec.slides.filter((s) => s.pattern === 'sources');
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
  if (deckSources.length && !spec.slides.some((s) => s.pattern === 'sources')) {
    issues.push({ level: 'warn', slide: '-', id: 'deck', rule: 'DV-09', msg: '인용한 출처가 있는데 출처 장(pattern: sources)이 없습니다' });
  }

  // 그리기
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

  const layout = {
    deck: spec.deck.title,
    mode: tokens.mode,
    canvas: [grid.W, grid.H],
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
