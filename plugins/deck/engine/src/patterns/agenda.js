// 목차(agenda) — 챕터를 기둥으로 나란히: 번호(title 크기 · 강조색) · 챕터 이름(body 600) · 아래 선 · 절 목록.
// 챕터 6개 · 챕터당 절 12개까지. 절이 한 줄에 안 들어가면 절 글자를 caption으로 한 단계 줄인다(장 안 같은 크기).
import { text } from './common.js';
import { layoutText } from '../text.js';

export const agenda = {
  name: 'agenda',
  chrome: true,
  sparse: true, // 본문 아래 빈칸 검사(DS-41)에서 뺀다 — 목차는 주인공을 받치는 장이 아니다(4단계 시안 완료 조건이 DS-41 0)
  summary: '목차: 챕터 2–6개를 기둥으로 — 번호 · 챕터 이름 · 절 목록(챕터당 12개까지). 지금 챕터 하나를 강조(선택)',
  budget: [
    'chapters: 2–6개 { number: "01", title, sections: [ "1.1 그룹사 소개", … ] }',
    'title: 챕터 이름 2줄 이내 · sections: 한 줄씩(넘치면 절 글자를 caption으로 줄임)',
    'highlight: 강조할 챕터 번호(0부터) — 옅은 강조 면',
  ],
  schema: {
    required: ['agenda'],
    properties: {
      agenda: {
        type: 'object',
        required: ['chapters'],
        additionalProperties: false,
        properties: {
          chapters: {
            type: 'array', minItems: 2, maxItems: 6,
            items: {
              type: 'object', required: ['title'], additionalProperties: false,
              properties: { number: { type: 'string' }, title: { type: 'string' }, sections: { type: 'array', items: { type: 'string' }, maxItems: 12 } },
            },
          },
          highlight: { type: 'integer', minimum: 0 },
        },
      },
    },
  },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    const { tokens } = ctx;
    const ch = s.agenda.chapters;
    const n = ch.length;
    const gap = tokens.fm.panel.gap;
    const base = tokens.fm.spacing.base;
    const w = (a.w - gap * (n - 1)) / n;
    const strong = tokens.fm.weights.strong;
    const id = `${s.id}.agenda`;
    const els = [];
    const num = tokens.style('title');
    const hasNum = ch.some((c) => c.number);
    const titleH = Math.max(...ch.map((c) => layoutText(tokens, { role: 'body', weight: strong, paras: [c.title], w, maxLines: 2 }).height));
    // 절 글자: 모두 한 줄에 들어가면 body, 아니면 caption
    const oneLine = (role) => ch.every((c) => (c.sections || []).every((t) => layoutText(tokens, { role, paras: [t], w }).lines === 1));
    const role = oneLine('body') ? 'body' : 'caption';
    const listGap = tokens.card().listGap / 2;
    ch.forEach((c, i) => {
      const x = a.x + i * (w + gap);
      const cid = `${id}.ch${i + 1}`;
      const hi = s.agenda.highlight === i;
      if (hi) {
        const hp = gap / 2;
        els.push({ kind: 'rect', id: `${cid}.bg`, x: x - hp, y: a.y - hp, w: w + 2 * hp, h: a.h + 2 * hp, fill: tokens.fm.panel['highlight-fill'], radius: tokens.fm.radius.box, decor: true });
      }
      let y = a.y;
      if (hasNum) {
        if (c.number) els.push(text(ctx, `${cid}.number`, 'title', { x, y, w }, [c.number], { maxLines: 1, color: 'accent' }));
        y += num.lineSpacing + base;
      }
      els.push(text(ctx, `${cid}.title`, 'body', { x, y, w, h: titleH }, [c.title], { maxLines: 2, weight: strong, color: 'ink' }));
      y += titleH + base;
      els.push({ kind: 'line', id: `${cid}.rule`, x1: x, y1: y, x2: x + w, y2: y, color: hi ? 'accent' : tokens.fm.panel['title-rule'], width: tokens.fm.stroke.rule });
      y += tokens.fm.panel['title-gap'];
      const secs = c.sections || [];
      if (secs.length) {
        const el = text(ctx, `${cid}.sections`, role, { x, y, w }, secs, { paraGap: listGap });
        els.push(el);
        if (y + el.h > a.bottom + 0.5) ctx.issue('error', `${cid}.sections`, `절 목록이 본문 아래로 ${(y + el.h - a.bottom).toFixed(0)}pt 넘칩니다 — 절 이름을 줄이거나 나눕니다`, 'DS-40');
      }
    });
    return els;
  },
};
