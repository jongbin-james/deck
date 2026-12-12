// design/base.yaml → 엔진 토큰. 엔진이 쓰는 디자인 값은 모두 여기서 나온다(코드에 하드코딩 금지).
// 덱별로 바꿀 수 있는 것은 모습(deck.look — design/looks) · 강조색(deck.accent · 옅은 면 deck.accentSoft) · 제목 서체(deck.fonts.display)뿐이다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';
import { titleFont } from './fonts.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** 플러그인으로 설치된 엔진인가(배포판). 플러그인 폴더는 업데이트 때 통째로 바뀌므로 덱은 사용자 프로젝트에 쓴다 */
export const IS_PLUGIN = fs.existsSync(path.join(ROOT, '.claude-plugin', 'plugin.json'));

/** 현재 폴더에서 위로 올라가며 decks/ 또는 deck.config.yaml이 있는 폴더 — 없으면 현재 폴더 */
function findProject(start) {
  for (let d = path.resolve(start); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'deck.config.yaml')) || fs.existsSync(path.join(d, 'decks'))) return d;
    if (path.dirname(d) === d) return path.resolve(start);
  }
}

/**
 * 덱과 설정(deck.config.yaml)이 있는 사용자 프로젝트.
 * DECK_PROJECT → CLAUDE_PROJECT_DIR(훅) → 플러그인이면 현재 폴더 기준(Bash 도구에는 CLAUDE_PROJECT_DIR가 없다) → 개발용 하네스는 ROOT
 */
export const PROJECT = process.env.DECK_PROJECT || process.env.CLAUDE_PROJECT_DIR || (IS_PLUGIN ? findProject(process.cwd()) : ROOT);
/** 디자인 값의 정본 */
export const DESIGN_PATH = path.join(ROOT, 'design', 'base.yaml');
/** 모습 — 정본 위에 색 · 면 · 모서리 · 선만 덮어쓰는 파일들. 이름은 파일 이름(base = 정본 그대로) */
const LOOKS_DIR = path.join(ROOT, 'design', 'looks');
export const LOOKS = ['base', ...(fs.existsSync(LOOKS_DIR) ? fs.readdirSync(LOOKS_DIR).filter((f) => f.endsWith('.yaml')).map((f) => f.slice(0, -5)).sort() : [])];
/**
 * 회사 디자인 — 정본 위에 덮어쓰는 파일. DECK_DESIGN → 프로젝트의 deck-design.yaml(바꿀 칸만) → deck-design.md(0.5.0까지의 방식: 앞머리 YAML).
 * 개발용 하네스(PROJECT = ROOT)에서는 쓰지 않는다
 */
export function designOverride(project = PROJECT) {
  if (process.env.DECK_DESIGN) return process.env.DECK_DESIGN;
  if (project === ROOT) return null;
  return ['deck-design.yaml', 'deck-design.yml', 'deck-design.md'].map((f) => path.join(project, f)).find((f) => fs.existsSync(f)) || null;
}

const HEX = /^[0-9A-Fa-f]{6}$/;
const REQUIRED = ['canvas', 'colors', 'fonts', 'type', 'weights', 'spacing', 'grid', 'radius', 'stroke', 'chart', 'diagram', 'table', 'icon', 'emphasis', 'card'];
const ROLES = ['number', 'cover', 'title', 'lead', 'body', 'caption', 'source'];

export function readFrontmatter(text) {
  const m = String(text).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!m) throw new Error('맨 앞에 --- 로 둘러싼 앞머리(YAML)가 없습니다');
  return yaml.load(m[1]);
}

/** 디자인 파일 하나 → 값 묶음. .md는 앞머리만 읽는다. 파일 이름을 붙여 알린다 */
export function readDesign(file) {
  const text = fs.readFileSync(file, 'utf8');
  try {
    const v = /\.md$/i.test(file) ? readFrontmatter(text) : yaml.load(text);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('칸: 값 꼴의 YAML이어야 합니다');
    return v;
  } catch (e) {
    throw new Error(`디자인 파일 ${path.basename(file)}을 읽을 수 없습니다: ${e.message}`);
  }
}

export function normHex(v) {
  const s = String(v ?? '').replace(/^#/, '');
  if (!HEX.test(s)) throw new Error(`색은 6자리 hex여야 합니다: ${v}`);
  return s.toUpperCase();
}

/** 두 색을 섞는다: t = a의 비율(0–1) */
export function mixHex(a, b, t) {
  const ch = (h, i) => parseInt(h.slice(i, i + 2), 16);
  return [0, 2, 4].map((i) => Math.round(ch(a, i) * t + ch(b, i) * (1 - t)).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export class Tokens {
  constructor(fm, { mode, colors, fonts }) {
    this.fm = fm;
    this.mode = mode;
    this.colors = colors;
    this.fonts = fonts;
  }

  /** 토큰 이름 또는 6자리 hex → hex */
  color(c) {
    if (c == null) throw new Error('색이 비어 있습니다');
    const s = String(c).replace(/^#/, '');
    if (HEX.test(s)) return s.toUpperCase();
    if (!(s in this.colors)) throw new Error(`디자인 값에 없는 색 토큰: ${c}`);
    return this.colors[s];
  }

  /** 서체 칸(text|display)과 굵기 → { ooxml, ps, family } */
  face(slot, weight) {
    const id = this.fonts[slot];
    const fam = this.fonts.families[id];
    if (!fam) throw new Error(`fonts.families에 없는 서체: ${id}`);
    const w = fam.weights[weight] || fam.weights[String(weight)];
    if (!w) throw new Error(`${fam.label || id}에 ${weight} 굵기가 등록돼 있지 않습니다(등록: ${Object.keys(fam.weights).join(', ')})`);
    return { ooxml: w.ooxml, ps: w.ps, family: id };
  }

  /** 글자 역할 → 크기·굵기·행간·색·자간과 서체 */
  style(role, overrides = {}) {
    const t = this.fm.type[role];
    if (!t) throw new Error(`디자인 값 type에 없는 역할: ${role}`);
    const size = typeof t.size === 'object' ? t.size[this.mode] : t.size;
    const weight = overrides.weight ?? t.weight;
    if (!this.fm.weights.allowed.includes(Number(weight))) throw new Error(`허용되지 않은 굵기 ${weight}(허용: ${this.fm.weights.allowed.join('·')})`);
    const face = this.face(t.font, weight);
    // 본문 색 글을 굵기 600(이름 · 핵심 문장 · 강조 행)으로 쓰면 한 단계 짙게(emphasis.strong-ink) — 굵기와 짙기는 함께 간다(DS-16)
    const strongInk = this.fm.emphasis['strong-ink'];
    const base = strongInk && t.color === this.fm.type.body.color && Number(weight) >= this.fm.weights.strong ? strongInk : t.color;
    return {
      role,
      size,
      weight: Number(weight),
      leading: overrides.leading ?? t.leading,
      lineSpacing: Math.round(size * (overrides.leading ?? t.leading) * 100) / 100,
      color: this.color(overrides.color ?? base),
      tracking: t.tracking || 0,
      slot: t.font,
      face: face.ooxml,
      ps: face.ps,
    };
  }

  /** 아이콘(Lucide) → { size, stroke, gap, color } — size·stroke는 pt, 모드별 값 */
  icon() {
    const t = this.fm.icon;
    const pick = (v) => (typeof v === 'object' ? v[this.mode] : v);
    if (t.set !== 'lucide') throw new Error(`아이콘 세트는 lucide만 지원합니다(icon.set: ${t.set})`);
    return { size: pick(t.size), stroke: pick(t.stroke), gap: pick(t.gap), color: t.color };
  }

  /** 카드 토큰 → { fill, highlightFill, softFill, pad, gap, stack, listGap, sectionGap } — pad는 모드별 값 */
  card() {
    const t = this.fm.card;
    const pick = (v) => (typeof v === 'object' ? v[this.mode] : v);
    return {
      fill: t.fill, highlightFill: t['highlight-fill'], softFill: t['soft-fill'],
      pad: pick(t.pad), gap: pick(t.gap), stack: pick(t.stack), listGap: pick(t['list-gap']), sectionGap: pick(t['section-gap']),
      stretchMax: t['stretch-max'] ?? Infinity,
      stretchBlank: t['stretch-blank'] ?? 1,
      maxSpan: t['max-span'] ?? null,
    };
  }

  /** 도식 토큰(§6) → { nodeFill, highlightFill, line, axis, nodePad } — nodePad는 모드별 값 */
  diagram() {
    const t = this.fm.diagram;
    const pick = (v) => (typeof v === 'object' ? v[this.mode] : v);
    return { nodeFill: t['node-fill'], highlightFill: t['highlight-fill'], line: t.line, axis: t.axis, nodePad: pick(t['node-pad']) };
  }

  /** 도형 차트 토큰(DV-14) → { fill, highlight, track, link, linkHighlight, target, gap, band, node, labelPad } — band는 모드별 값 */
  plot() {
    const t = this.fm.plot;
    if (!t) throw new Error('디자인 값(design/base.yaml)에 plot 칸(도형 차트 토큰)이 없습니다');
    const pick = (v) => (typeof v === 'object' ? v[this.mode] : v);
    // 섞은 색 { color, mix } = 그 색 mix + 바탕(1 − mix). 강조색이 무채색이어도 맥락 흐름과 구분되게
    const mixed = (v) => (v && typeof v === 'object' ? mixHex(this.color(v.color), this.color('bg'), v.mix) : v);
    return {
      fill: t.fill, highlight: t.highlight, track: t.track, link: t.link, linkHighlight: mixed(t['link-highlight']), target: t.target,
      gap: t.gap, band: pick(t.band), node: t.node, labelPad: t['label-pad'],
    };
  }

  /** 모습의 면 · 선(skin) — 쓰지 않는 칸은 null */
  skin() {
    const t = this.fm.skin || {};
    const on = (v) => (v && typeof v === 'object' ? v : null);
    return { faceLine: on(t['face-line']), pageRule: on(t['page-rule']), infoRule: on(t['info-rule']), headBand: on(t['head-band']), field: on(t.field), darkFrames: Array.isArray(t['dark-frames']) ? t['dark-frames'] : [] };
  }

  /** 테마 major(제목) / minor(본문) 서체 이름 */
  themeFonts() {
    return { major: this.face('display', 600).ooxml, minor: this.face('text', 400).ooxml };
  }

  /** apply_theme.js에 넘길 12색 — lt1(배경 1)은 흰색, lt2(배경 2)는 바탕과 면 가운데 흰색이 아닌 쪽(둘 다 희면 옅은 선 색) */
  themeColors(name) {
    const c = (k) => this.color(k);
    const [lt1, lt2] = c('surface') === 'FFFFFF' ? [c('surface'), c('bg') === 'FFFFFF' ? c('line-soft') : c('bg')] : [c('bg'), c('surface')];
    return {
      name,
      colors: {
        dk1: c('ink'), lt1, dk2: c('ink-2'), lt2,
        accent1: c('accent'), accent2: c('chart-context'), accent3: c('chart-context-2'), accent4: c('ink-2'),
        accent5: c('line'), accent6: c('ink'), hlink: c('ink'), folHlink: c('ink-2'),
      },
    };
  }
}

/**
 * 디자인 값(design/base.yaml + 회사 디자인)을 읽어 토큰을 만든다.
 * deck = deck.yaml의 deck 칸: { mode: present|read, accent, fonts: { display, families } }
 */
const DENSITY_GROUPS = ['grid', 'card', 'diagram', 'table', 'chart', 'kpi', 'panel', 'image', 'gantt'];
const LOOK_GROUPS = ['colors', 'radius', 'stroke', 'emphasis', 'card', 'diagram', 'plot', 'panel', 'table', 'skin'];
const SIZE_GROUPS = ['canvas', ...DENSITY_GROUPS];
export const SIZES = ['16x9', '4x3', 'a4'];

/** 객체는 칸별로 합치고, 값 · 배열은 바꾼다(모드별 { present, read }도 칸별로) */
export function deepMerge(base, over) {
  if (over == null || typeof over !== 'object' || Array.isArray(over)) return over;
  const out = base && typeof base === 'object' && !Array.isArray(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(over)) out[k] = deepMerge(out[k], v);
  return out;
}

export function loadTokens({ designPath = DESIGN_PATH, override = designOverride(), deck = {} } = {}) {
  let fm = readDesign(designPath);
  const look = deck.look || 'base';
  if (!LOOKS.includes(look)) throw new Error(`look은 ${LOOKS.join(' · ')} 가운데 하나: ${look}`);
  const mode = deck.mode || 'read';
  if (!['present', 'read'].includes(mode)) throw new Error(`mode는 present 또는 read: ${mode}`);
  // 조밀 모드(DESIGN.md §4.2 · density.dense) — read에서만. 덮어쓰기는 허용 묶음만(색 · 서체 · 글자 크기는 두 모드가 같다)
  const density = deck.density || 'standard';
  if (!['standard', 'dense'].includes(density)) throw new Error(`density는 standard 또는 dense: ${density}`);
  const merge = (over, groups, where) => {
    const bad = Object.keys(over || {}).filter((k) => !groups.includes(k));
    if (bad.length) throw new Error(`디자인 값 ${where}는 ${groups.join('·')}만 덮어씁니다: ${bad.join(', ')}`);
    fm = { ...fm };
    for (const [k, v] of Object.entries(over || {})) fm[k] = deepMerge(fm[k], v);
  };
  if (look !== 'base') {
    const { label, about, ...over } = readDesign(path.join(LOOKS_DIR, `${look}.yaml`));
    merge(over, LOOK_GROUPS, `looks/${look}`);
  }
  if (override) fm = deepMerge(fm, readDesign(override)); // 회사 디자인은 모습보다 나중 — 회사가 정한 값이 이긴다
  if (density === 'dense') {
    if (mode !== 'read') throw new Error('조밀 모드(density: dense)는 read 모드에서만 씁니다');
    merge(fm.density?.dense, DENSITY_GROUPS, 'density.dense');
  }
  // 슬라이드 크기(sizes) — 16x9가 기본값. 다른 크기는 묶음을 덮어쓰고, 조밀 모드면 그 크기의 dense를 한 번 더
  const size = deck.size || '16x9';
  if (!SIZES.includes(size)) throw new Error(`size는 ${SIZES.join(' · ')} 가운데 하나: ${size}`);
  const sz = fm.sizes?.[size] || {};
  const { layout = null, dense: sizeDense, ...sizeOver } = sz;
  merge(sizeOver, SIZE_GROUPS, `sizes.${size}`);
  if (density === 'dense' && sizeDense) merge(sizeDense, DENSITY_GROUPS, `sizes.${size}.dense`);
  for (const k of REQUIRED) if (!fm[k]) throw new Error(`디자인 값(design/base.yaml)에 ${k} 칸이 없습니다`);
  for (const r of ROLES) if (!fm.type[r]) throw new Error(`디자인 값 type에 ${r} 역할이 없습니다`);
  const colors = {};
  const tints = {}; // 강조색을 흰색에 섞은 색 — 테마 색으로 이을 때 쓴다(post/theme.js)
  const mixed = Object.entries(fm.colors).filter(([, v]) => v && typeof v === 'object');
  for (const [k, v] of Object.entries(fm.colors)) if (!v || typeof v !== 'object') colors[k] = normHex(v);
  if (deck.accent) colors.accent = normHex(deck.accent);
  // { color, mix } — 그 색을 흰색에 mix만큼 섞은 색. 강조색이 정해진 뒤에 계산한다
  for (const [k, v] of mixed) {
    colors[k] = mixHex(colors[v.color] ?? normHex(v.color), 'FFFFFF', v.mix);
    if (v.color === 'accent') tints[k] = { hex: colors[k], mix: v.mix };
  }
  // 옅은 강조 면: 덱이 주면 그 값(Tailwind 50–100 단계), 아니면 강조색을 흰 면(surface)에 섞는다 — 연회색 바탕에 섞으면 탁해진다
  const paper = mixed.some(([k]) => k === 'surface') ? 'FFFFFF' : colors.surface; // 면 자체가 강조색 계열이면 흰색에 섞는다
  colors['accent-soft'] = deck.accentSoft ? normHex(deck.accentSoft) : mixHex(colors.accent, paper, fm.emphasis['soft-mix']);
  if (!deck.accentSoft && paper === 'FFFFFF') tints['accent-soft'] = { hex: colors['accent-soft'], mix: fm.emphasis['soft-mix'] };
  const fonts = structuredClone(fm.fonts);
  if (deck.fonts?.families) Object.assign(fonts.families, deck.fonts.families);
  if (deck.fonts?.display) {
    const id = deck.fonts.display;
    const found = Object.entries(fonts.families).find(([k, f]) => k === id || f.label === id);
    if (found) fonts.display = found[0];
    else {
      // 등록하지 않은 서체는 이 PC에 설치된 것에서 이름으로 찾는다(DESIGN.md §3.4)
      const t = titleFont(id);
      if (!t.ok) throw new Error(`제목 서체 ${id}를 쓸 수 없습니다 — ${t.why}. 서체를 설치하거나 다른 서체로 바꾸세요(DESIGN.md §3.4)`);
      fonts.families[t.id] = t.family;
      fonts.display = t.id;
    }
  }
  const t = new Tokens(fm, { mode, colors, fonts });
  t.density = density;
  t.look = look;
  t.tints = tints;
  t.size = size;
  t.layout = layout; // pptxgenjs 내장 크기 이름 — 없으면 render가 canvas로 정의
  t.citations = ['chapter', 'none'].includes(deck.citations) ? deck.citations : 'number'; // 출처 위첨자 번호 모양(「2-13」 · 「1」 · 없음) — 줄 예측의 위첨자 폭
  return t;
}
