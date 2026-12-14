// 사진 장: 전면 사진 바탕(틀 장 공용 — frames.js가 부른다) · showcase(큰 그림 한 장 + 짧은 글). 인용 장(quote)은 틀 장이라 frames.js에 있다.
// 값은 디자인 값 photo(design/base.yaml). 사진은 비율을 지켜 채우고(cover) 넘치는 쪽만 잘라 낸다 — 늘이지 않는다(images.js).
import { text } from './common.js';
import { imageEl } from '../images.js';

/**
 * 틀 장 전면 사진 — [사진, 어두운 막]. 장에 photo가 없거나 읽지 못하면 [](그 장은 어두운 면으로 남는다).
 * 글은 사진 위 어두운 막 위에 dark-ink로 놓인다. 회사 양식 덱은 양식의 면을 그대로 쓴다(사진을 깔지 않는다)
 */
export function photoBack(ctx, s) {
  if (!s.photo) return [];
  const { grid, tokens } = ctx;
  if (grid.frames) {
    ctx.issue('warn', `${s.id}.photo`, '회사 양식 위에서는 틀 장에 전면 사진을 깔지 않습니다 — 양식의 면을 그대로 씁니다(photo를 지웁니다)', 'DS-54');
    return [];
  }
  const im = imageEl(ctx, `${s.id}.photo`, ctx.resolve(s.photo), { x: 0, y: 0, w: grid.W, h: grid.H }, { fit: 'cover' });
  if (!im) return [];
  const sc = tokens.fm.photo.scrim;
  return [
    { ...im, bleed: true, decor: true },
    { kind: 'rect', id: `${s.id}.scrim`, x: 0, y: 0, w: grid.W, h: grid.H, fill: sc.color, alpha: sc.opacity, decor: true, bleed: true },
  ];
}

/** 전면 사진을 쓰는 장인가(회사 양식 덱 제외) — 어두운 면 · 어두운 마스터를 고를 때 */
export const hasPhoto = (s, tokens) => !!s.photo && !tokens.template;

export const showcase = {
  name: 'showcase',
  chrome: true,
  summary: '큰 그림: 사진 · 제품 화면 한 장이 주인공 + 옆 짧은 글 0–3개(없으면 그림이 전폭)',
  budget: [
    'src: 그림 한 장(필수) — fit: cover(사진 · 채우고 넘치는 쪽을 잘라 냄, 기본) | contain(화면 갈무리 · 다 보이게)',
    'items: 0–3개 — label 1줄 · desc 2줄 이내. 그림이 말하는 것을 되풀이하지 않는다',
    'caption: 그림 설명 1줄(선택) · side: 그림 자리 left(기본) | right',
    '실제 사진 · 실제 화면만(DS-54) — 스톡 사진은 틀 장 photo에만',
  ],
  schema: {
    required: ['showcase'],
    properties: {
      showcase: {
        type: 'object',
        required: ['src'],
        properties: {
          src: { type: 'string' },
          fit: { enum: ['cover', 'contain'] },
          side: { enum: ['left', 'right'] },
          caption: { type: 'string' },
          items: {
            type: 'array', maxItems: 3,
            items: { type: 'object', required: ['label'], properties: { label: { type: 'string' }, desc: { type: 'string' } } },
          },
        },
      },
    },
  },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    const { grid, tokens } = ctx;
    const P = tokens.fm.photo.showcase;
    const sc = s.showcase;
    const items = sc.items || [];
    const cols = items.length ? P.cols : 12;
    const right = sc.side === 'right';
    const pic = grid.span(right ? 12 - cols : 0, cols);
    const cap = tokens.style('caption');
    const capH = sc.caption ? cap.lineSpacing + tokens.fm.image['caption-gap'] : 0;
    const els = [];
    const box = { x: pic.x, y: a.y, w: pic.w, h: a.h - capH };
    const im = imageEl(ctx, `${s.id}.image`, ctx.resolve(sc.src), box, { fit: sc.fit || 'cover', align: right ? 'right' : 'left', valign: 'top' });
    if (im) els.push(im);
    if (sc.caption) {
      const y = (im ? im.y + im.h : box.y + box.h) + tokens.fm.image['caption-gap'];
      els.push(text(ctx, `${s.id}.caption`, 'caption', { x: im ? im.x : pic.x, y, w: im ? im.w : pic.w }, [sc.caption], { maxLines: 1 }));
    }
    if (items.length) {
      const col = grid.span(right ? 0 : cols, 12 - cols);
      const strong = tokens.fm.weights.strong;
      let y = a.y;
      items.forEach((it, i) => {
        if (i) {
          y += P['item-gap'] / 2;
          els.push({ kind: 'line', id: `${s.id}.rule${i}`, x1: col.x, y1: y, x2: col.x + col.w, y2: y, color: 'line-soft', width: tokens.fm.stroke.hairline });
          y += P['item-gap'] / 2;
        }
        const paras = [{ text: it.label, role: 'body', weight: strong }, ...(it.desc ? [{ text: it.desc, role: 'body', color: 'ink-2', gapBefore: tokens.fm.card.stack / 2 }] : [])];
        const el = text(ctx, `${s.id}.item${i + 1}`, 'body', { x: col.x, y, w: col.w }, paras);
        els.push(el);
        y += el.h;
      });
      if (y > a.bottom + 0.5) ctx.issue('error', `${s.id}.items`, `그림 옆 글이 본문 영역을 ${(y - a.bottom).toFixed(0)}pt 넘습니다 — 설명을 줄이거나 항목을 줄입니다`, 'DS-12');
    }
    return els;
  },
};
