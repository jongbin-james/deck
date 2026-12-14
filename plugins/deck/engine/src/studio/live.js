// 만드는 중 미리 보기 — deck.yaml이 바뀔 때마다 메모리에서 장 그림(SVG)을 만든다. 디스크에 쓰지 않는다.
// 아직 구성하지 않은 장은 목차의 제목 · 부제만 놓은 그림(목차 그림 — outlineSlides)을 먼저 보여 준다.
//
// 확인 지점이 아니다: 판정은 PowerPoint 렌더와 check가 한다(.claude/rules/engine.md 「미리보기는 보기용」).
// 작업 화면은 아직 그림(PowerPoint · 판)이 없는 장에만 이 그림을 쓰고 「미리 보기」라고 적는다.
// - 읽다 만 파일(장 구성 실행자가 저장하는 사이)이나 아직 틀린 장은 건너뛴다 — 그 장은 마지막으로 그려진 그림을 그대로 둔다
// - 덱마다 마지막 결과 하나만 기억한다(deck.yaml · 사실 · 양식 파일이 그대로면 다시 짓지 않는다)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as yaml from 'js-yaml';
import { compose, composeOutline } from '../build.js';
import { checkSpec } from '../spec.js';
import { slideSvg } from '../preview/svg.js';
import { LOOKS, SIZES } from '../tokens.js';

const INPUTS = ['03_spec/deck.yaml', '01_research/facts.yaml', 'brand/template.yaml'];
const MAX_DECKS = 6;
const MAX_ALONE = 80; // 장을 하나씩 따로 지어 보는 한도 — 그보다 긴 덱은 통째로 통과할 때만 그린다
const CACHE = new Map(); // 덱 폴더 → { key, slides: Map<장 ID, { svg, tag }> }

const stamp = (f) => {
  try {
    const s = fs.statSync(f);
    return `${s.mtimeMs}:${s.size}`;
  } catch {
    return '';
  }
};
const tagOf = (svg) => crypto.createHash('sha1').update(svg).digest('hex').slice(0, 10);

/** 지금 deck.yaml에서 그릴 수 있는 장 → { ids: 덱에 있는 장, svgs: Map<장 ID, svg> } | null(파일을 못 읽음) */
function draw(dir) {
  let data;
  try {
    data = yaml.load(fs.readFileSync(path.join(dir, '03_spec', 'deck.yaml'), 'utf8'));
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.slides)) return null;
  const listed = data.slides.filter((s) => s && typeof s === 'object' && s.id);
  const ids = new Set(listed.map((s) => s.id));
  const noOf = new Map(listed.map((s, i) => [s.id, i + 1]));
  const svgs = new Map();
  const scene = (slides) => {
    try {
      const sc = compose({ deckDir: dir, data: { ...data, slides } });
      return sc.errors?.length ? null : sc;
    } catch {
      return null;
    }
  };
  const put = (sc) => sc.slides.forEach((b, i) => {
    try {
      // 출처 표가 여러 장으로 나뉘면 덱에 없던 장 ID(s80b …)가 생긴다 — 그 장도 덱에 있는 것으로 센다
      ids.add(b.s.id);
      svgs.set(b.s.id, slideSvg({ els: b.els, master: b.master, n: noOf.get(b.s.id) || i + 1 }, { tokens: sc.tokens, grid: sc.grid, footnote: (id) => b.foot.ref(id) }));
    } catch {} // 이 장만 못 그렸다 — 마지막 그림을 둔다
  });
  const whole = scene(listed);
  if (whole) {
    put(whole);
    return { ids, svgs };
  }
  // 틀린 장이 섞였다(쓰는 중) — 혼자서 검사를 통과하는 장만 모아 다시 짓고, 그래도 안 되면 하나씩
  const good = listed.filter((s) => !checkSpec({ ...data, slides: [s] }).errors.length);
  if (!good.length) return { ids, svgs };
  const part = good.length < listed.length ? scene(good) : null;
  if (part) put(part);
  else if (good.length <= MAX_ALONE) for (const s of good) {
    const one = scene([s]);
    if (one) put(one);
  }
  return { ids, svgs };
}

/** 이 덱의 미리 보기 — Map<장 ID, { svg, tag }>. tag는 그림 내용의 지문(주소에 붙여 바뀐 장만 다시 받게 한다) */
export function liveSlides(dir) {
  const key = INPUTS.map((f) => stamp(path.join(dir, f))).join('|');
  const had = CACHE.get(dir);
  if (had?.key === key) return had.slides;
  const slides = new Map(had?.slides || []);
  const drawn = draw(dir);
  if (drawn) {
    for (const id of [...slides.keys()]) if (!drawn.ids.has(id)) slides.delete(id); // 덱에서 빠진 장
    for (const [id, svg] of drawn.svgs) slides.set(id, { svg, tag: tagOf(svg) });
  }
  CACHE.delete(dir);
  CACHE.set(dir, { key, slides });
  while (CACHE.size > MAX_DECKS) CACHE.delete(CACHE.keys().next().value);
  return slides;
}

// ── 목차 그림 — 아직 구성하지 않은 장을 목차의 섹션 · 제목 · 부제만으로 그린다 ─────────────
// 장 구성이 끝나기 전에도 덱이 어떤 모습이 될지(모습 · 색 · 제목 자리) 바로 보인다. 화면은 「목차」라고 적는다 — 본문은 아직 없다.
const OUTLINE_INPUTS = ['02_story/storyline.md', 'brief.md', 'brand/template.yaml'];
const OUTLINES = new Map(); // 덱 폴더 → { key, slides: Map<장 ID, { svg, tag }> }
const FRAME_OF = { 표지: 'cover', 간지: 'section', 맺음: 'closing' };

/** 착수 답(brief 앞머리) → 덱 머리 값. 모르는 값은 뺀다(기본으로 그린다) */
function deckHead(brief) {
  const br = brief.brand && typeof brief.brand === 'object' ? brief.brand : {};
  const size = String(brief.size || '').replace(':', 'x');
  const hex = String(br.accent || '').replace('#', '');
  const isPresent = brief.mode === 'present';
  return {
    title: String(brief.title || '덱'), ...(brief.type ? { type: String(brief.type) } : {}), mode: isPresent ? 'present' : 'read', size: SIZES.includes(size) ? size : '16x9', citations: 'none',
    ...(!isPresent && brief.density === 'dense' ? { density: 'dense' } : {}),
    ...(LOOKS.includes(brief.look) ? { look: brief.look } : {}),
    ...(/^[0-9A-Fa-f]{6}$/.test(hex) ? { accent: hex } : {}),
    ...(br.template ? { template: String(br.template) } : {}),
    ...(br.display_font ? { fonts: { display: String(br.display_font) } } : {}),
    ...(br.logo ? { logo: String(br.logo) } : {}),
  };
}

/**
 * 목차 그림 — Map<장 ID, { svg, tag }>. items는 목차의 장([{ id, title, subtitle, section, kind, label }] — view.js storyItems)
 * 목차 · 착수 답 · 양식 파일이 그대로면 다시 그리지 않는다. 못 그린 장은 빠진다(화면은 제목 글만 보여 준다)
 */
export function outlineSlides(dir, { brief = {}, items = [] } = {}) {
  const key = OUTLINE_INPUTS.map((f) => stamp(path.join(dir, f))).join('|');
  const had = OUTLINES.get(dir);
  if (had?.key === key) return had.slides;
  const slides = new Map();
  const list = items.filter((x) => x.id && x.title).map((x) => ({
    id: x.id, title: x.title, ...(x.subtitle ? { lead: x.subtitle } : {}), ...(x.section ? { section: x.section } : {}),
    ...(x.kind === 'frame' && (FRAME_OF[x.label] || x.label === '') ? { frame: FRAME_OF[x.label] || 'statement' } : {}),
  }));
  const head = deckHead(brief);
  const scene = (deck, part) => {
    try {
      const sc = composeOutline({ deckDir: dir, deck, slides: part });
      return sc.errors.length ? null : sc;
    } catch {
      return null;
    }
  };
  const put = (sc, noOf) => sc.slides.forEach((b) => {
    try {
      const svg = slideSvg({ els: b.els, master: b.master, n: noOf.get(b.s.id) }, { tokens: sc.tokens, grid: sc.grid, footnote: () => null });
      slides.set(b.s.id, { svg, tag: tagOf(svg) });
    } catch {} // 이 장만 못 그렸다
  });
  if (list.length) {
    const noOf = new Map(list.map((s, i) => [s.id, i + 1]));
    // 착수 답의 값(양식 · 서체 · 로고)이 틀려 못 그리면 기본 모습으로라도 그린다
    const deck = [head, { title: head.title, mode: head.mode, size: head.size, citations: 'none' }].find((d) => scene(d, list.slice(0, 1))) || null;
    const whole = deck && scene(deck, list);
    if (whole) put(whole, noOf);
    else if (deck && list.length <= MAX_ALONE) for (const s of list) {
      const one = scene(deck, [s]); // 서체에 없는 글자 · 너무 긴 제목처럼 그 장만의 문제
      if (one) put(one, noOf);
    }
  }
  OUTLINES.delete(dir);
  OUTLINES.set(dir, { key, slides });
  while (OUTLINES.size > MAX_DECKS) OUTLINES.delete(OUTLINES.keys().next().value);
  return slides;
}

/** 화면이 그림을 받는 주소 — kind: 'o'면 목차 그림 */
export const liveUrl = (dir, id, tag, kind = '') => `/api/live?p=${encodeURIComponent(`${path.basename(dir)}/${id}`)}&v=${tag}${kind ? `&k=${kind}` : ''}`;
