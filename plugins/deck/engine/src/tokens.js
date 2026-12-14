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
/** 선택 도구(공식 검증 · 접촉 시트)가 쓰는 파이썬 — Windows의 가상 환경은 Scripts\\python.exe */
export const venvPython = (platform = process.platform, p = path) => p.join(ROOT, '.venv', ...(platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']));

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
const GENRES_DIR = path.join(ROOT, 'design', 'genres');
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
/** 장르(design/genres) — 덱 종류에 따라 바뀌는 문안 · 빈 자리 기준. 덮을 수 있는 것은 genre 묶음뿐 */
export const GENRES = ['report', 'pitch', 'training'];
const GENRE_OF_TYPE = { ir: 'pitch', product: 'pitch', training: 'training' };
export const genreOf = (deck = {}) => deck.genre || GENRE_OF_TYPE[deck.type] || 'report';
const SIZE_GROUPS = ['canvas', ...DENSITY_GROUPS];
export const SIZES = ['16x9', '4x3', 'a4'];

const lumHex = (hex) => {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** 회사 양식의 본문 바탕 → 모습. 거의 흰색이면 백지형(바탕과 면이 같아 둘레 선이 묶는다) */
function templateLook(template) {
  const bg = template.roles.content.bg;
  return !bg || lumHex(bg) > 0.92 ? 'paper' : 'base';
}

/** 양식 틀 장 역할 → 글자 역할 이름(type.frame-cover …) */
export const frameRole = (role) => `frame-${role}`;

/**
 * 회사 양식 층(deck.template → brand/template.yaml, 분석은 template.js) — 캔버스 · 격자 · 제목 글을 양식 값으로 덮는다.
 * 본문은 양식의 안전 영역(safe) 안에만 그린다: 좌우 여백 = 안전 영역, 단 폭 = 안전 영역 ÷ 12단.
 * 제목은 양식 제목 자리 그대로(자리 · 크기 · 색 · 맞춤), 부제는 제목 영역 아래, 출처 줄은 안전 영역 맨 아래.
 * 모습의 겉꾸밈(맨 위 선 · 머리 색면 · 표지 색면 · 어두운 틀 장)은 끈다 — 양식의 것이 그 자리에 있다.
 */
function templateLayer(fm, tpl, mode) {
  const pick = (v) => (v && typeof v === 'object' ? v[mode] : v);
  const both = (v) => ({ present: v, read: v });
  const c = tpl.roles.content;
  const [W, H] = tpl.canvas;
  const g0 = fm.grid;
  const type = { ...fm.type };
  const lead = (role) => pick(fm.type[role].size) * fm.type[role].leading;
  const T = fm.template;
  if (!T) throw new Error('디자인 값(design/base.yaml)에 template 칸(회사 양식 간격)이 없습니다');
  const headGap = T['head-gap'];
  const footGap = pick(g0['footer-y']) - pick(g0['content-bottom']);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  /** 제목 자리 → { x, y, w, h, inset: [왼, 오, 아래, 위], valign, align, maxLines } — 글 상자로 그린 제목(inferred)은 줄 수만큼 자란다 */
  const box = (t, size, leading) => {
    const [l, top, r, b] = t.insets || [0, 0, 0, 0];
    const ls = size * leading;
    const fits = Math.floor((t.box[3] - top - b + 1) / ls);
    const grows = !!t.inferred && t.anchor === 'top';
    const maxLines = grows ? 2 : clamp(fits, 1, 2);
    return { x: t.box[0], y: t.box[1], w: t.box[2], h: grows ? Math.max(t.box[3], 2 * ls + top + b) : t.box[3], inset: [l, r, b, top], valign: t.anchor, align: t.align, maxLines, fixed: !t.inferred };
  };
  // 제목 크기는 양식 값(범위 안으로). 그 크기로 제목 자리에 한글 title-room 자를 못 담으면(글씨가 크고 자리가 낮은 양식 — PowerPoint 기본 44pt)
  // 두 줄이 들어갈 때까지 줄인다 — PowerPoint의 제목 자리도 넘치면 스스로 줄인다. 양식이 없을 때의 우리 제목 크기 아래로는 줄이지 않는다
  const room = (sz) => {
    const b = box(c.title, sz, fm.type.title.leading);
    return b.maxLines * Math.floor((b.w - b.inset[0] - b.inset[1]) / sz);
  };
  let size = clamp(c.title.size, T['title-size'].min, T['title-size'].max);
  const floorSize = Math.min(size, pick(fm.type.title.size));
  while (size > floorSize && room(size) < T['title-room']) size -= 1;
  type.title = { ...type.title, size: both(size), color: c.title.color };
  const titleBox = box(c.title, size, type.title.leading);
  const headBase = c.safe[1] - T['decor-gap']; // 양식의 제목 영역(제목 자리 · 머리띠 · 선) 아래 끝
  const leadY = headBase + T['lead-gap'];
  const right = c.safe[0] + c.safe[2];
  const bottom = c.safe[1] + c.safe[3];
  const footerH = pick(g0['footer-h']);
  const frames = {};
  for (const role of ['cover', 'section', 'closing']) {
    const r = tpl.roles[role];
    if (!r?.title) continue;
    const fs = clamp(r.title.size, T['frame-size'].min, T['frame-size'].max);
    type[frameRole(role)] = { ...fm.type.cover, size: both(fs), color: r.title.color };
    const tb = box(r.title, fs, fm.type.cover.leading);
    frames[role] = {
      title: tb, dark: !!r.dark, bg: r.bg || null,
      left: tb.x + tb.inset[0], width: tb.w - tb.inset[0] - tb.inset[1],
      subY: r.sub ? r.sub.box[1] : null,
      bottom: r.safe[1] + r.safe[3],
    };
  }
  const titleOnDark = c.title.on && lumHex(c.title.on) < 0.4;
  return {
    ...fm,
    type,
    canvas: { width: W, height: H },
    colors: { ...fm.colors, ...(c.bg ? { bg: c.bg } : {}) },
    emphasis: { ...fm.emphasis, ...(titleOnDark ? { 'title-strong': c.title.color } : {}) },
    skin: { ...(fm.skin || {}), 'page-rule': null, 'head-band': null, field: null, 'info-rule': null, 'dark-frames': [] },
    grid: {
      ...g0,
      'margin-x': c.safe[0],
      'margin-right': W - right,
      column: (c.safe[2] - (g0.columns - 1) * g0.gutter) / g0.columns,
      'title-y': titleBox.y,
      'title-box': titleBox,
      'head-base': headBase,
      'lead-y': leadY,
      'head-gap': headGap,
      label: !!c.label,
      frames,
      'content-top': Math.round(leadY + 2 * lead('body') + headGap),
      'content-lift': 0,
      'content-bottom': bottom - footerH - footGap,
      'footer-y': bottom - footerH,
    },
  };
}

/** 객체는 칸별로 합치고, 값 · 배열은 바꾼다(모드별 { present, read }도 칸별로) */
export function deepMerge(base, over) {
  if (over == null || typeof over !== 'object' || Array.isArray(over)) return over;
  const out = base && typeof base === 'object' && !Array.isArray(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(over)) out[k] = deepMerge(out[k], v);
  return out;
}

export function loadTokens({ designPath = DESIGN_PATH, override = designOverride(), deck = {}, template = null } = {}) {
  let fm = readDesign(designPath);
  // 회사 양식을 쓰면 모습은 양식이 정한다 — 본문 바탕이 흰색이면 백지형(면 둘레 선), 아니면 기본형
  const look = template ? templateLook(template) : deck.look || 'base';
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
  const genre = genreOf(deck);
  if (!GENRES.includes(genre)) throw new Error(`genre는 ${GENRES.join(' · ')} 가운데 하나: ${genre}`);
  {
    const { label, about, ...over } = readDesign(path.join(GENRES_DIR, `${genre}.yaml`));
    merge(over, ['genre'], `genres/${genre}`);
  }
  if (override) fm = deepMerge(fm, readDesign(override)); // 회사 디자인은 모습보다 나중 — 회사가 정한 값이 이긴다
  if (density === 'dense') {
    if (mode !== 'read') throw new Error('조밀 모드(density: dense)는 read 모드에서만 씁니다');
    merge(fm.density?.dense, DENSITY_GROUPS, 'density.dense');
  }
  // 슬라이드 크기(sizes) — 16x9가 기본값. 다른 크기는 묶음을 덮어쓰고, 조밀 모드면 그 크기의 dense를 한 번 더
  const size = (template && SIZES.includes(template.size) ? template.size : deck.size) || '16x9'; // 회사 양식 위에 만들면 크기 묶음도 양식의 것
  if (!SIZES.includes(size)) throw new Error(`size는 ${SIZES.join(' · ')} 가운데 하나: ${size}`);
  const sz = fm.sizes?.[size] || {};
  const { layout = null, dense: sizeDense, ...sizeOver } = sz;
  merge(sizeOver, SIZE_GROUPS, `sizes.${size}`);
  if (density === 'dense' && sizeDense) merge(sizeDense, DENSITY_GROUPS, `sizes.${size}.dense`);
  if (template) fm = templateLayer(fm, template, mode);
  for (const k of REQUIRED) if (!fm[k]) throw new Error(`디자인 값(design/base.yaml)에 ${k} 칸이 없습니다`);
  for (const r of ROLES) if (!fm.type[r]) throw new Error(`디자인 값 type에 ${r} 역할이 없습니다`);
  const colors = {};
  const tints = {}; // 강조색을 흰색에 섞은 색 — 테마 색으로 이을 때 쓴다(post/theme.js)
  const mixed = Object.entries(fm.colors).filter(([, v]) => v && typeof v === 'object');
  for (const [k, v] of Object.entries(fm.colors)) if (!v || typeof v !== 'object') colors[k] = normHex(v);
  if (deck.accent || template?.accent) colors.accent = normHex(deck.accent || template.accent); // 양식 덱은 회사 색이 기본 강조색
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
  t.genre = genre;
  t.tints = tints;
  t.size = size;
  t.layout = template ? null : layout; // pptxgenjs 내장 크기 이름 — 없으면 render가 canvas로 정의(양식은 늘 양식의 크기)
  t.template = template;
  t.citations = ['chapter', 'none'].includes(deck.citations) ? deck.citations : 'number'; // 출처 위첨자 번호 모양(「2-13」 · 「1」 · 없음) — 줄 예측의 위첨자 폭
  return t;
}
