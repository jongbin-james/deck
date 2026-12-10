// 틀 장: 표지 · 간지 · 진술 · 마무리. 머리꼬리 없음(DS-32). 제목 시작선은 네 패턴이 같다.
// 제목은 FRAME 마스터의 title placeholder에 들어간다(개요 보기·텍스트 추출에 잡힘).
import { text, tone, frameTitleY } from './common.js';
import { imageEl } from '../images.js';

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
  summary: '표지: 덱 제목 · 부제 · 날짜와 발표자(아래 왼쪽) · 로고(선택)',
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
    const els = [];
    const { el, bottom } = titleBlock(ctx, s, false);
    els.push(el);
    if (s.subtitle) els.push(subBlock(ctx, `${s.id}.subtitle`, bottom + 16, s.subtitle, false));
    const meta = bottomLines(ctx, `${s.id}.meta`, s.meta || [], false);
    if (meta) els.push(meta);
    if (s.logo) {
      const h = 24;
      const im = imageEl(ctx, `${s.id}.logo`, ctx.resolve(s.logo), { x: ctx.grid.mx, y: ctx.grid.titleY, w: s.logoWidth || 96, h }, { fit: 'contain', align: 'left', valign: 'top' });
      if (im) els.push(im);
    }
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
  master: (s) => (s.dark ? 'FRAME_DARK' : 'FRAME'),
  build(ctx, s) {
    const els = [];
    const t = tone(ctx, s.dark);
    if (s.number != null) {
      const ls = ctx.tokens.style('lead').lineSpacing;
      els.push(text(ctx, `${s.id}.number`, 'lead', { x: ctx.grid.mx, y: frameTitleY(ctx) - ls - 8, w: ctx.grid.span(0, 4).w }, [String(s.number)], { maxLines: 1, color: t.ink2 }));
    }
    const { el, bottom } = titleBlock(ctx, s, s.dark);
    els.push(el);
    if (s.lead) els.push(subBlock(ctx, `${s.id}.lead`, bottom + 16, s.lead, s.dark, 'left', 1));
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
  master: (s) => (s.dark ? 'FRAME_DARK' : 'FRAME'),
  build(ctx, s) {
    const els = [];
    const align = s.align || 'left';
    const { el, bottom } = titleBlock(ctx, s, s.dark, align);
    if (align === 'center' && el.layout.lines > 1) ctx.issue('warn', el.id, '가운데 정렬 진술이 2줄입니다 — 왼쪽 정렬로 바꾸세요', 'DS-15');
    els.push(el);
    if (s.sub) els.push(subBlock(ctx, `${s.id}.sub`, bottom + 16, s.sub, s.dark, align));
    return els;
  },
};

export const closing = {
  name: 'closing',
  chrome: false,
  summary: '마무리: 마지막 메시지 + 연락처(아래 왼쪽)',
  budget: ['title: cover 크기 2줄 이내', 'contact: 3줄 이내'],
  schema: {
    properties: {
      sub: { type: 'string' },
      contact: { type: 'array', items: { type: 'string' }, maxItems: 3 },
      dark: { type: 'boolean' },
    },
  },
  master: (s) => (s.dark ? 'FRAME_DARK' : 'FRAME'),
  build(ctx, s) {
    const els = [];
    const { el, bottom } = titleBlock(ctx, s, s.dark);
    els.push(el);
    if (s.sub) els.push(subBlock(ctx, `${s.id}.sub`, bottom + 16, s.sub, s.dark));
    const c = bottomLines(ctx, `${s.id}.contact`, s.contact || [], s.dark);
    if (c) els.push(c);
    return els;
  },
};
