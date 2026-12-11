// 틀 장: 표지 · 간지 · 진술 · 마무리. 머리꼬리 없음(DS-32). 제목 시작선은 네 패턴이 같다.
// 제목은 FRAME 마스터의 title placeholder에 들어간다(개요 보기·텍스트 추출에 잡힘).
import { text, tone, frameTitleY } from './common.js';
import { imageEl } from '../images.js';
import { logoContrast } from '../png.js';

/**
 * 틀 장 로고(DS-37): 장의 logo → 덱 로고(밝은 면 deck.logo · 어두운 면 deck.logo-dark). 크기는 디자인 값 logo.
 * where = 'top'(표지 — 제목 시작선 높이 왼쪽) | 'bottom'(맺음 — 본문 하단선 오른쪽). 바탕에 묻히는 로고는 주의
 */
function logoEl(ctx, s, dark, where) {
  const { grid, tokens, deck = {} } = ctx;
  const file = s.logo || (dark ? deck['logo-dark'] : deck.logo);
  if (!file) {
    if (dark && deck.logo && !s.logo) ctx.issue('warn', `${s.id}.logo`, '어두운 장에 쓸 밝은 로고(deck.logo-dark)가 없어 로고를 뺐습니다 — `deck logo ink <파일> --color FFFFFF`로 흰 로고를 만들어 logo-dark에 적습니다', 'DS-37');
    return null;
  }
  const L = tokens.fm.logo || {};
  const h = (typeof L.height === 'object' ? L.height[tokens.mode] : L.height) ?? 24;
  const w = s.logoWidth || L['max-width'] || 96;
  const box = where === 'top' ? { x: grid.mx, y: grid.titleY, w, h } : { x: grid.W - grid.mx - w, y: grid.contentBottom - h, w, h };
  const im = imageEl(ctx, `${s.id}.logo`, ctx.resolve(file), box, { fit: 'contain', align: where === 'top' ? 'left' : 'right', valign: where === 'top' ? 'top' : 'bottom' });
  if (!im) return null;
  const min = L['min-contrast'];
  if (min && /\.png$/i.test(file)) {
    const ratio = logoContrast(ctx.resolve(file), tokens.color(dark ? 'dark-bg' : 'bg'));
    if (ratio != null && ratio < min) ctx.issue('warn', im.id, `로고가 ${dark ? '어두운' : '밝은'} 바탕에 묻힙니다(밝기 비 ${ratio.toFixed(2)}) — \`deck logo ink <파일>\`로 ${dark ? '흰색' : '잉크색'} 가공본을 만들어 ${dark ? 'deck.logo-dark' : 'deck.logo'}에 적습니다`, 'DS-37');
  }
  return im;
}

/** 어두운 면을 쓰는가 — 장에 적은 값, 없으면 모습의 기본(skin.dark-frames) */
const isDark = (s, tokens) => s.dark ?? tokens.skin().darkFrames.includes(s.pattern);
const masterOf = (s, tokens) => (isDark(s, tokens) ? 'FRAME_DARK' : 'FRAME');

/** 표지 · 맺음 장 위쪽 색면(skin.field) — 없는 모습이면 null. 아래에 놓을 것(정보 줄 · 로고)이 없으면 장을 다 채운다 */
function fieldEl(ctx, s, info) {
  const f = ctx.tokens.skin().field;
  const has = (info || []).some(Boolean) || s.logo || ctx.deck?.logo;
  return f && { kind: 'rect', id: `${s.id}.field`, x: 0, y: 0, w: ctx.grid.W, h: has ? ctx.grid.snap(ctx.grid.H * f.to) : ctx.grid.H, fill: f.color, decor: true, bleed: true };
}

/** 아래 정보 줄 위 가로선(skin.info-rule) */
function infoRule(ctx, s, info) {
  const r = ctx.tokens.skin().infoRule;
  const y = info && info.y - ctx.grid.gutter / 2;
  return r && info ? [{ kind: 'line', id: `${s.id}.info-rule`, x1: ctx.grid.mx, y1: y, x2: ctx.grid.W - ctx.grid.mx, y2: y, color: r.color, width: r.width, decor: true }] : [];
}

function titleBlock(ctx, s, dark, align = 'left') {
  const { grid, tokens } = ctx;
  const t = tone(ctx, dark);
  const cs = tokens.style('cover');
  const y = frameTitleY(ctx);
  // 제목 핵심 구절(**…**, AT-05)은 강조색 — 어두운 면에서는 글 색 그대로(무채색 강조가 검정 위에서 사라지지 않게)
  const el = text(ctx, `${s.id}.title`, 'cover', { x: grid.mx, y, w: grid.contentW, h: cs.lineSpacing * 2 }, [s.title], {
    balance: true, maxLines: 2, placeholder: 'title', color: t.ink, strongColor: dark ? t.ink : tokens.fm.emphasis['title-strong'], align, measureW: grid.span(0, 10).w,
  });
  return { el, bottom: y + el.layout.lines * cs.lineSpacing };
}

function subBlock(ctx, id, y, str, dark, align = 'left', maxLines = 2) {
  const { grid } = ctx;
  const t = tone(ctx, dark);
  const w = align === 'center' ? grid.contentW : grid.span(0, 10).w;
  return text(ctx, id, 'lead', { x: grid.mx, y, w }, [str], { maxLines, color: t.ink2, align });
}

/** 아래 왼쪽 정보 줄(날짜·발표자·연락처) — 아래 끝을 본문 하단선에 맞춘다 */
function bottomLines(ctx, id, lines, dark) {
  const { grid, tokens } = ctx;
  const t = tone(ctx, dark);
  const cap = tokens.style('caption');
  const list = lines.filter(Boolean);
  if (!list.length) return null;
  const h = list.length * cap.lineSpacing;
  return text(ctx, id, 'caption', { x: grid.mx, y: grid.contentBottom - h, w: grid.span(0, 8).w, h }, list, { color: t.ink2 });
}

export const cover = {
  name: 'cover',
  chrome: false,
  summary: '표지: 덱 제목 · 부제 · 날짜와 발표자(아래 왼쪽) · 로고(제목 위 왼쪽 — 비우면 deck.logo)',
  budget: ['title: cover 크기 2줄 이내(10단 폭)', 'subtitle: 2줄 이내', 'meta: 줄마다 한 정보(가운뎃점 나열 금지 — AT-18)'],
  schema: {
    properties: {
      subtitle: { type: 'string' },
      meta: { type: 'array', items: { type: 'string' }, maxItems: 3 },
      logo: { type: 'string' },
    },
  },
  master: () => 'FRAME',
  build(ctx, s) {
    const field = fieldEl(ctx, s, s.meta);
    const els = field ? [field] : [];
    const { el, bottom } = titleBlock(ctx, s, !!field);
    els.push(el);
    if (s.subtitle) els.push(subBlock(ctx, `${s.id}.subtitle`, bottom + 16, s.subtitle, !!field));
    const meta = bottomLines(ctx, `${s.id}.meta`, s.meta || [], false);
    if (meta) els.push(...infoRule(ctx, s, meta), meta);
    const lg = logoEl(ctx, s, false, field ? 'bottom' : 'top'); // 색면 위에서는 밝은 면용 로고가 묻힌다
    if (lg) els.push(lg);
    return els;
  },
};

export const section = {
  name: 'section',
  chrome: false,
  summary: '간지: 섹션 제목(+ 선택 번호·한 줄 설명). dark: true면 검정 면',
  budget: ['title: cover 크기 2줄 이내', 'number: 실제 순서일 때만(AT-13)', 'lead: 1줄'],
  schema: {
    properties: {
      number: { type: ['string', 'number'] },
      lead: { type: 'string' },
      dark: { type: 'boolean' },
    },
  },
  master: masterOf,
  build(ctx, s) {
    const els = [];
    const dark = isDark(s, ctx.tokens);
    const t = tone(ctx, dark);
    if (s.number != null) {
      const ls = ctx.tokens.style('lead').lineSpacing;
      els.push(text(ctx, `${s.id}.number`, 'lead', { x: ctx.grid.mx, y: frameTitleY(ctx) - ls - 8, w: ctx.grid.span(0, 4).w }, [String(s.number)], { maxLines: 1, color: t.ink2 }));
    }
    const { el, bottom } = titleBlock(ctx, s, dark);
    els.push(el);
    if (s.lead) els.push(subBlock(ctx, `${s.id}.lead`, bottom + 16, s.lead, dark, 'left', 1));
    return els;
  },
};

export const statement = {
  name: 'statement',
  chrome: false,
  summary: '진술: 한 문장 주장(cover 크기) + 선택 보조 문장. 가운데 정렬은 한 줄일 때만(DS-15)',
  budget: ['title: cover 크기 2줄 이내', 'sub: 2줄 이내', 'align: center는 제목이 한 줄일 때만'],
  schema: {
    properties: {
      sub: { type: 'string' },
      align: { enum: ['left', 'center'] },
      dark: { type: 'boolean' },
    },
  },
  master: masterOf,
  build(ctx, s) {
    const els = [];
    const align = s.align || 'left';
    const dark = isDark(s, ctx.tokens);
    const { el, bottom } = titleBlock(ctx, s, dark, align);
    if (align === 'center' && el.layout.lines > 1) ctx.issue('warn', el.id, '가운데 정렬 진술이 2줄입니다 — 왼쪽 정렬로 바꾸세요', 'DS-15');
    els.push(el);
    if (s.sub) els.push(subBlock(ctx, `${s.id}.sub`, bottom + 16, s.sub, dark, align));
    return els;
  },
};

export const closing = {
  name: 'closing',
  chrome: false,
  summary: '마무리: 마지막 메시지 + 연락처(아래 왼쪽) · 로고(아래 오른쪽 — 비우면 deck.logo, 어두운 면은 deck.logo-dark)',
  budget: ['title: cover 크기 2줄 이내', 'contact: 3줄 이내'],
  schema: {
    properties: {
      sub: { type: 'string' },
      contact: { type: 'array', items: { type: 'string' }, maxItems: 3 },
      dark: { type: 'boolean' },
      logo: { type: 'string' },
    },
  },
  master: masterOf,
  build(ctx, s) {
    const dark = isDark(s, ctx.tokens);
    const field = dark ? null : fieldEl(ctx, s, s.contact);
    const els = field ? [field] : [];
    const { el, bottom } = titleBlock(ctx, s, dark || !!field);
    els.push(el);
    if (s.sub) els.push(subBlock(ctx, `${s.id}.sub`, bottom + 16, s.sub, dark || !!field));
    const c = bottomLines(ctx, `${s.id}.contact`, s.contact || [], dark);
    if (c) els.push(...infoRule(ctx, s, c), c);
    const lg = logoEl(ctx, s, dark, 'bottom');
    if (lg) els.push(lg);
    return els;
  },
};
