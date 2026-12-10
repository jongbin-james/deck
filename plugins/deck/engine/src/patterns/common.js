// 패턴 공통 부품: 텍스트 요소 · 머리(섹션·제목·부제) · 꼬리(출처). 모든 좌표는 pt.
import { layoutText } from '../text.js';
import { resolveIcon } from '../icons.js';

/**
 * 텍스트 요소 하나. box = { x, y, w, h? } (h가 없으면 잰 높이)
 * opts = { maxLines, balance, weight, color, strongColor, align, valign, placeholder, shape, inset, paraGap, measureW, nowrap }
 * strongColor: **강조** 글 색. 비우면 color, 그것도 없으면 역할 기본(본문 = emphasis.strong-ink · 제목 = emphasis.title-strong)
 * nowrap: PowerPoint 줄바꿈을 끈다(wrap="none") — 한 줄로만 쓰는 큰 숫자·단위. 측정 오차로 「1,07 / 0」처럼 갈라지지 않게
 * measureW: 줄바꿈을 잴 폭(상자보다 좁게 — 균형 줄을 <a:br/>로 고정할 때)
 */
export function text(ctx, id, role, box, paras, opts = {}) {
  const inset = opts.inset || [0, 0, 0, 0]; // [왼, 오, 아래, 위] — pptxgenjs 순서
  const innerW = (opts.measureW ?? box.w) - inset[0] - inset[1];
  const innerH = box.h != null ? box.h - inset[2] - inset[3] : undefined;
  const lay = layoutText(ctx.tokens, {
    role, paras, w: innerW, h: innerH,
    maxLines: opts.maxLines, balance: opts.balance, weight: opts.weight, color: opts.color, strongColor: opts.strongColor, paraGap: opts.paraGap,
  });
  if (lay.overflow) ctx.issue('error', id, lay.reasons.join(', '), 'DS-12');
  if (lay.missing.length) ctx.issue('error', id, `글꼴에 없는 글자 ${lay.missing.join(' ')} — 대체 글꼴로 바뀝니다. 다른 표기로 바꾸세요`, 'AT-22');
  for (const p of lay.paras) for (const r of p.runs) if (r.fact) ctx.foot.ref(r.fact);
  return {
    kind: 'text', id, role,
    x: box.x, y: box.y, w: box.w, h: box.h ?? lay.height + inset[2] + inset[3],
    layout: lay, align: opts.align, valign: opts.valign, balance: opts.balance,
    placeholder: opts.placeholder, shape: opts.shape, inset: opts.inset, nowrap: !!opts.nowrap,
  };
}

/**
 * 아이콘 요소 하나(Lucide). 크기·선 굵기는 DESIGN.md icon 토큰. 없는 이름이면 null(검사는 checkStepIcons · 린트 DV-13)
 * opts = { color } — 강조 면 위에서는 'on-accent'
 */
export function icon(ctx, id, name, x, y, opts = {}) {
  if (!resolveIcon(name)) return null;
  const ic = ctx.tokens.icon();
  return { kind: 'icon', id, name, x, y, w: ic.size, h: ic.size, stroke: ic.stroke, color: opts.color || ic.color };
}

/** 어두운 면이면 글자색을 어두운 면용으로 */
export function tone(ctx, dark) {
  return dark
    ? { ink: 'dark-ink', ink2: 'dark-ink-2' }
    : { ink: 'ink', ink2: 'ink-2' };
}

/**
 * 본문 장 머리: 섹션 라벨 · 핵심구 제목(placeholder) · 부제. 반환 { els, bottom }
 * 머리 안은 붙이고 본문과는 뗀다 — 라벨은 제목 바로 위(label-gap), 부제는 제목 바로 아래(lead-gap) body 크기 · ink-2
 */
export function header(ctx, s) {
  const { grid, tokens } = ctx;
  const els = [];
  if (s.section) {
    const ls = tokens.style('caption').lineSpacing;
    // chrome: 모든 장에 같은 자리로 되풀이되는 머리 — 크기 단계(DS-10)에 세지 않는다(출처 줄과 같다)
    els.push({
      ...text(ctx, `${s.id}.section`, 'caption', { x: grid.mx, y: grid.titleY - grid.labelGap - ls, w: grid.span(0, 8).w }, [s.section], {
        maxLines: 1, weight: tokens.fm.weights.label, color: tokens.fm.emphasis['section-label'],
      }),
      chrome: true,
    });
  }
  const ts = tokens.style('title');
  const title = text(ctx, `${s.id}.title`, 'title', { x: grid.mx, y: grid.titleY, w: grid.titleW, h: ts.lineSpacing * 2 }, [s.title], {
    balance: true, maxLines: 2, placeholder: 'title',
  });
  els.push(title);
  let bottom = grid.titleY + title.layout.lines * ts.lineSpacing;
  if (s.lead) {
    const y = bottom + grid.leadGap;
    // 부제는 2줄까지 — 2줄은 제목이 1줄일 때만(DS-12). 2줄이면 균형 줄바꿈을 고정한다
    const leadMax = leadLines(title.layout.lines);
    const lead = text(ctx, `${s.id}.lead`, 'body', { x: grid.mx, y, w: grid.contentW }, [s.lead], { maxLines: leadMax, balance: leadMax > 1, color: 'ink-2' });
    els.push(lead);
    bottom = y + lead.h;
  }
  if (bottom > grid.contentTop - 8) ctx.issue('error', `${s.id}.lead`, `머리(라벨·제목·부제)가 본문 시작선 ${grid.contentTop}pt를 침범합니다 — 제목을 1줄로, 부제를 줄입니다`, 'DS-30');
  return { els, bottom };
}

/** 글 문단 한도(DS-42) — 린트와 패턴 예산 문구가 같은 값을 쓴다. 스키마 상한 3은 새 체계 전 덱이 빌드되게 둔 값(넘으면 린트 주의) */
export const NOTE_MAX = 2;
export const NOTE_BUDGET = `note: 1–${NOTE_MAX}문단`;

/** 부제 줄 한도(DS-12): 제목이 1줄이면 2줄, 2줄이면 1줄 — 린트와 머리가 같은 값을 쓴다 */
export const leadLines = (titleLines) => (titleLines <= 1 ? 2 : 1);

/** 본문 장 꼬리: 출처 한 줄(넘치면 위로 자람). 쪽번호는 마스터가 그린다. */
export function footer(ctx, s) {
  const { grid, tokens } = ctx;
  for (const f of s.footnotes || []) ctx.foot.use(f);
  const line = ctx.foot.line();
  if (!line) return [];
  const w = grid.span(0, 10).w;
  const lay = layoutText(tokens, { role: 'source', paras: [line], w });
  const y = grid.footerY + grid.footerH - lay.height;
  if (y < grid.contentBottom) ctx.issue('warn', `${s.id}.source`, `출처가 ${lay.lines}줄 — 본문 하단선을 침범합니다. 출처 장으로 넘기거나 줄이세요`, 'DV-09');
  return [{ kind: 'text', id: `${s.id}.source`, role: 'source', x: grid.mx, y, w, h: lay.height, layout: lay, valign: 'bottom' }];
}

/** 본문 영역 */
export function area(ctx) {
  const g = ctx.grid;
  return { x: g.contentX, y: g.contentTop, w: g.contentW, h: g.contentH, bottom: g.contentBottom };
}

/** 표지·간지·진술·마무리 장의 제목 시작선(모든 틀 장 동일) */
export function frameTitleY(ctx) {
  return ctx.grid.snap(ctx.grid.H * 0.36);
}

/** 큰 숫자 끝 → 단위 시작 간격(pt, DS-35 · card.unit-gap) — 카드 · 숫자 띠 · 칸 숫자 공통 */
export const unitGap = (tokens) => tokens.fm.card['unit-gap'] ?? 0;
