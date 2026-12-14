// 틀 장: 표지 · 간지 · 진술 · 인용 · 마무리. 머리꼬리 없음(DS-32). 제목 시작선은 다섯 패턴이 같다.
// photo를 주면 전면 사진 위 어두운 막 위에 글을 놓는다(photo.js photoBack — DS-54). 회사 양식 덱은 양식의 면을 그대로 쓴다.
// 제목은 FRAME 마스터의 title placeholder에 들어간다(개요 보기·텍스트 추출에 잡힘).
import { text, tone, frameTitleY } from './common.js';
import { imageEl } from '../images.js';
import { logoContrast } from '../png.js';
import { frameRole } from '../tokens.js';
import { photoBack, hasPhoto } from './photo.js';

/** 회사 양식의 틀 장 역할(표지 · 간지 · 맺음 — 진술은 간지 자리) */
const ROLE = { cover: 'cover', section: 'section', statement: 'section', quote: 'section', closing: 'closing' };
/** 틀 장 공통 칸 — 전면 사진(분위기 사진. 근거로 보이는 사진은 본문 장에) */
const PHOTO = { photo: { type: 'string' } };
/** 회사 양식을 쓰는 덱이면 이 장의 자리(grid.frames) — 제목 자리 · 어두운 면 · 부제 시작 · 아래 끝. 아니면 null */
const frameOf = (ctx, s) => ctx.grid.frames?.[ROLE[s.pattern]] || null;
/** 양식 틀 장의 마스터 이름(render.js가 역할마다 하나씩 만든다) */
const TPL_MASTER = { cover: 'TPL_COVER', section: 'TPL_SECTION', closing: 'TPL_CLOSING' };

/**
 * 틀 장 로고(DS-37): 장의 logo → 덱 로고(밝은 면 deck.logo · 어두운 면 deck.logo-dark). 크기는 디자인 값 logo.
 * where = 'top'(표지 — 제목 시작선 높이 왼쪽) | 'bottom'(맺음 — 본문 하단선 오른쪽). 바탕에 묻히는 로고는 주의
 */
function logoEl(ctx, s, dark, where) {
  const { grid, tokens, deck = {} } = ctx;
  if (grid.frames) return null; // 회사 양식에는 로고가 이미 제자리에 있다
  const file = s.logo || (dark ? deck['logo-dark'] : deck.logo);
  if (!file) {
    if (dark && deck.logo && !s.logo) ctx.issue('warn', `${s.id}.logo`, '어두운 장에 쓸 밝은 로고(deck.logo-dark)가 없어 로고를 뺐습니다 — `deck logo ink <파일> --color FFFFFF`로 흰 로고를 만들어 logo-dark에 적습니다', 'DS-37');
    return null;
  }
  const L = tokens.fm.logo || {};
  const h = (typeof L.height === 'object' ? L.height[tokens.mode] : L.height) ?? 24;
  const w = s.logoWidth || L['max-width'] || 96;
  const box = where === 'top' ? { x: grid.mx, y: grid.titleY, w, h } : { x: grid.right - w, y: grid.contentBottom - h, w, h };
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
const isDark = (s, tokens) => {
  const r = tokens.template?.roles?.[ROLE[s.pattern]];
  if (r) return !!r.dark; // 양식을 쓰면 면의 밝기는 그 레이아웃이 정한다
  return hasPhoto(s, tokens) || (s.dark ?? tokens.skin().darkFrames.includes(s.pattern)); // 전면 사진 위는 늘 어두운 면의 글 색
};
const masterOf = (s, tokens) => (tokens.template?.roles?.[ROLE[s.pattern]] ? TPL_MASTER[ROLE[s.pattern]] : isDark(s, tokens) ? 'FRAME_DARK' : 'FRAME');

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
  return r && info ? [{ kind: 'line', id: `${s.id}.info-rule`, x1: ctx.grid.mx, y1: y, x2: ctx.grid.right, y2: y, color: r.color, width: r.width, decor: true }] : [];
}

function titleBlock(ctx, s, dark, align = 'left') {
  const { grid, tokens } = ctx;
  const t = tone(ctx, dark);
  const f = frameOf(ctx, s);
  if (f) {
    // 회사 양식: 제목은 그 레이아웃의 제목 자리에(자리 · 크기 · 색 · 맞춤). 아래 끝 = 제목 글 아래 끝
    const role = frameRole(ROLE[s.pattern]);
    const fs = tokens.style(role);
    const tb = f.title;
    const al = s.align || tb.align;
    const el = text(ctx, `${s.id}.title`, role, { x: tb.x, y: tb.y, w: tb.w, h: tb.h }, [s.title], {
      balance: true, maxLines: tb.maxLines, placeholder: 'title', strongColor: dark ? fs.color : tokens.fm.emphasis['title-strong'], align: al, inset: tb.inset, valign: tb.valign,
    });
    if (tb.maxLines === 1 && el.layout.overflow) ctx.issue('error', el.id, '회사 양식의 제목 자리는 한 줄입니다 — 제목을 한 줄에 들어가게 줄입니다', 'DS-12');
    const textH = el.layout.lines * fs.lineSpacing;
    const top = tb.valign === 'middle' ? tb.y + (tb.h - textH) / 2 : tb.valign === 'bottom' ? tb.y + tb.h - tb.inset[2] - textH : tb.y + tb.inset[3];
    return { el, bottom: top + textH, top, frame: f };
  }
  const cs = tokens.style('cover');
  const y = frameTitleY(ctx);
  // 제목 핵심 구절(**…**, AT-05)은 강조색 — 어두운 면에서는 글 색 그대로(무채색 강조가 검정 위에서 사라지지 않게)
  const el = text(ctx, `${s.id}.title`, 'cover', { x: grid.mx, y, w: grid.contentW, h: cs.lineSpacing * 2 }, [s.title], {
    balance: true, maxLines: 2, placeholder: 'title', color: t.ink, strongColor: dark ? t.ink : tokens.fm.emphasis['title-strong'], align, measureW: grid.span(0, 10).w,
  });
  return { el, bottom: y + el.layout.lines * cs.lineSpacing };
}

function subBlock(ctx, id, y, str, dark, align = 'left', maxLines = 2, f = null) {
  const { grid } = ctx;
  const t = tone(ctx, dark);
  if (f) {
    // 회사 양식: 제목 자리 폭에 맞추고, 양식에 부제 자리가 있으면 그 높이부터(제목이 두 줄이면 제목 아래로 밀린다)
    const top = Math.max(y - 8, f.subY ?? 0);
    return text(ctx, id, 'lead', { x: f.left, y: top, w: f.width }, [str], { maxLines, color: t.ink2, align: align === 'left' ? f.title.align : align });
  }
  const w = align === 'center' ? grid.contentW : grid.span(0, 10).w;
  return text(ctx, id, 'lead', { x: grid.mx, y, w }, [str], { maxLines, color: t.ink2, align });
}

/** 아래 왼쪽 정보 줄(날짜·발표자·연락처) — 아래 끝을 본문 하단선에 맞춘다 */
function bottomLines(ctx, id, lines, dark, f = null) {
  const { grid, tokens } = ctx;
  const t = tone(ctx, dark);
  const cap = tokens.style('caption');
  const list = lines.filter(Boolean);
  if (!list.length) return null;
  const h = list.length * cap.lineSpacing;
  if (f) return text(ctx, id, 'caption', { x: f.left, y: f.bottom - h, w: Math.min(f.width, grid.span(0, 8).w), h }, list, { color: t.ink2 });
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
      ...PHOTO,
    },
  },
  master: (s, tokens) => (tokens.template?.roles?.cover ? TPL_MASTER.cover : hasPhoto(s, tokens) ? 'FRAME_DARK' : 'FRAME'),
  build(ctx, s) {
    const f = frameOf(ctx, s);
    const back = photoBack(ctx, s);
    const field = back.length ? null : fieldEl(ctx, s, s.meta); // 전면 사진이 있으면 색면을 깔지 않는다
    const els = field ? [field] : [...back];
    const dark = f ? f.dark : !!field || back.length > 0;
    const { el, bottom } = titleBlock(ctx, s, dark);
    els.push(el);
    if (s.subtitle) els.push(subBlock(ctx, `${s.id}.subtitle`, bottom + ctx.tokens.fm.photo['sub-gap'], s.subtitle, dark, 'left', 2, f));
    const meta = bottomLines(ctx, `${s.id}.meta`, s.meta || [], f ? f.dark : back.length > 0, f);
    if (meta) els.push(...infoRule(ctx, s, meta), meta);
    const lg = logoEl(ctx, s, back.length > 0, field ? 'bottom' : 'top'); // 색면 위에서는 밝은 면용 로고가 묻힌다 · 사진 위는 어두운 면용 로고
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
      ...PHOTO,
    },
  },
  master: masterOf,
  build(ctx, s) {
    const els = [...photoBack(ctx, s)];
    const dark = isDark(s, ctx.tokens);
    const t = tone(ctx, dark);
    if (s.number != null) {
      const ls = ctx.tokens.style('lead').lineSpacing;
      const f = frameOf(ctx, s);
      const at = f ? { x: f.left, y: titleBlock({ ...ctx, issue: () => {}, foot: { ref: () => '' } }, s, dark).top - ls - 8 } : { x: ctx.grid.mx, y: frameTitleY(ctx) - ls - 8 };
      els.push(text(ctx, `${s.id}.number`, 'lead', { ...at, w: ctx.grid.span(0, 4).w }, [String(s.number)], { maxLines: 1, color: t.ink2 }));
    }
    const { el, bottom, frame } = titleBlock(ctx, s, dark);
    els.push(el);
    if (s.lead) els.push(subBlock(ctx, `${s.id}.lead`, bottom + ctx.tokens.fm.photo['sub-gap'], s.lead, dark, 'left', 1, frame));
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
      ...PHOTO,
    },
  },
  master: masterOf,
  build(ctx, s) {
    const els = [...photoBack(ctx, s)];
    const align = s.align || 'left';
    const dark = isDark(s, ctx.tokens);
    const { el, bottom, frame } = titleBlock(ctx, s, dark, align);
    if (align === 'center' && el.layout.lines > 1) ctx.issue('warn', el.id, '가운데 정렬 진술이 2줄입니다 — 왼쪽 정렬로 바꾸세요', 'DS-15');
    els.push(el);
    if (s.sub) els.push(subBlock(ctx, `${s.id}.sub`, bottom + ctx.tokens.fm.photo['sub-gap'], s.sub, dark, align, 2, frame));
    return els;
  },
};

export const quote = {
  name: 'quote',
  chrome: false,
  summary: '인용: 실제로 한 말 한 문장(cover 크기) + 화자 · 소속',
  budget: [
    'title: 인용문 — cover 크기 2줄 이내. 따옴표는 엔진이 그린다(글에 넣지 않는다)',
    'by: 화자 1줄 · role: 소속 · 맥락 1줄',
    '실제로 한 말만 — 지어낸 인용 · 뜻이 바뀌게 다듬은 인용 금지(AT-16). 익명이면 role에 맥락을 적는다',
  ],
  schema: {
    required: ['by'],
    properties: {
      by: { type: 'string' },
      role: { type: 'string' },
      dark: { type: 'boolean' },
      ...PHOTO,
    },
  },
  master: masterOf,
  build(ctx, s) {
    const { grid, tokens } = ctx;
    const els = [...photoBack(ctx, s)];
    const dark = isDark(s, tokens);
    const t = tone(ctx, dark);
    const Q = tokens.fm.photo.quote;
    const { el, bottom, top, frame } = titleBlock(ctx, s, dark);
    const x = frame ? frame.left : grid.mx;
    // 따옴표 — 인용문 위 왼쪽. 밝은 면에서는 강조색 글자(제목 핵심 구절과 같은 색), 어두운 면 · 사진 위에서는 글 색
    // 따옴표 상자 아래 끝이 제목 위에서 글 간격(DS-35)만큼 떨어지게 — 글자는 상자 위쪽에 그려져 눈으로는 조금 더 떨어져 보인다
    const markY = (top ?? frameTitleY(ctx)) - tokens.style('number').lineSpacing * Q['mark-lift'] - (tokens.fm.grid['text-gap'] ?? 0);
    els.push(text(ctx, `${s.id}.mark`, 'number', { x, y: markY, w: grid.span(0, 2).w }, ['“'], { maxLines: 1, color: dark ? t.ink : tokens.fm.emphasis['title-strong'], src: [null] }));
    els.push(el);
    const paras = [{ text: s.by, role: 'lead', weight: tokens.fm.weights.strong, color: t.ink }, ...(s.role ? [{ text: s.role, role: 'caption', color: t.ink2, gapBefore: 2 }] : [])];
    els.push(text(ctx, `${s.id}.by`, 'lead', { x, y: bottom + Q['by-gap'], w: frame ? frame.width : grid.span(0, 10).w }, paras));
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
      ...PHOTO,
    },
  },
  master: masterOf,
  build(ctx, s) {
    const dark = isDark(s, ctx.tokens);
    const field = dark ? null : fieldEl(ctx, s, s.contact);
    const els = field ? [field] : [...photoBack(ctx, s)];
    const { el, bottom, frame } = titleBlock(ctx, s, dark || !!field);
    els.push(el);
    if (s.sub) els.push(subBlock(ctx, `${s.id}.sub`, bottom + ctx.tokens.fm.photo['sub-gap'], s.sub, dark || !!field, 'left', 2, frame));
    const c = bottomLines(ctx, `${s.id}.contact`, s.contact || [], dark, frame);
    if (c) els.push(...infoRule(ctx, s, c), c);
    const lg = logoEl(ctx, s, dark, 'bottom');
    if (lg) els.push(lg);
    return els;
  },
};
