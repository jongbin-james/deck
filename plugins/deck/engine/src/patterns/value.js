// 꺼낸 숫자(카드 · 숫자 띠 · 옆 숫자 · 칸 안 숫자 · 합류 결과) 공통 부품 — 크기 · 굵기 · 색은 디자인 값(design/base.yaml) card의 value-*에서만.
// DS-18: 값은 title 단계(숫자가 주인공인 cards 장만 hero 단계), number(48·56pt)는 본문에 쓰지 않는다.
// DS-01: 주인공이 아닌 값은 잉크(value-color), 맥락 숫자(quiet)는 옅게 — 강조색은 주인공 면 한 곳.
import { text, unitGap } from './common.js';
import { lineWidth } from '../text.js';
import { loadFont } from '../fonts.js';

/** 글꼴의 기준선 비율(줄 상자 위에서 기준선까지 / 줄 높이) — 숫자와 단위의 기준선을 맞춘다 */
export function baselineRatio(ps) {
  const f = loadFont(ps);
  return f.ascent / (f.ascent - f.descent);
}

/** 숫자 상자 여유 폭. 줄바꿈은 nowrap으로 막는다 */
export const valuePad = (vs) => Math.ceil(vs.size * 0.06);
const unitPad = (us) => Math.ceil(us.size * 0.2);

/** 값 토큰(card.value-*) — 비면 이전 동작에 가까운 값 */
export function valueTokens(tokens) {
  const t = tokens.fm.card || {};
  return {
    role: t['value-role'] || 'title',
    heroRole: t['hero-value-role'] || t['value-role'] || 'title',
    heroMax: t['hero-max-items'] ?? 0,
    unitRole: t['unit-role'] || { number: 'lead', cover: 'lead', title: 'body' },
    unitWeight: t['unit-weight'] ?? tokens.fm.weights.strong,
    labelWeight: t['label-weight'] ?? tokens.fm.weights.strong,
    color: t['value-color'] || 'ink',
    quietColor: t['quiet-color'] || 'ink-2',
    quietWeight: t['quiet-weight'] ?? 500,
    captionColor: t['caption-color'] || 'ink',
    captionWeight: t['caption-weight'] ?? t['label-weight'] ?? tokens.fm.weights.strong,
  };
}

/** 값 크기 → 단위 크기 */
export const unitRoleOf = (tokens, role) => valueTokens(tokens).unitRole[role] || 'body';

/** 값 + 단위 폭(pt) */
export function valueWidth(ctx, it, role) {
  const { tokens } = ctx;
  const V = valueTokens(tokens);
  const ur = unitRoleOf(tokens, role);
  let w = lineWidth(tokens, role, String(it.value)) + valuePad(tokens.style(role));
  if (it.unit) w += unitGap(tokens) + lineWidth(tokens, ur, it.unit, V.unitWeight) + unitPad(tokens.style(ur));
  return w;
}

/** 값 색 · 굵기: 주인공 면 위 on-accent · quiet(맥락 숫자) 옅게 · 그 밖은 value-color(정한 색이 있으면 그 색) */
export function valueTone(ctx, it, { hero = false, color } = {}) {
  const V = valueTokens(ctx.tokens);
  if (hero) return { color: 'on-accent' };
  if (it?.quiet) return { color: V.quietColor, weight: V.quietWeight };
  return { color: color || V.color };
}

/**
 * 큰 숫자 + 단위. 숫자 상자는 잰 폭만큼, 단위는 그 오른쪽에 기준선을 맞춰 놓는다. 반환 { els, h }
 * opts = { hero, color } — 색은 valueTone
 */
export function valueUnit(ctx, id, x, y, it, role, opts = {}) {
  const { tokens } = ctx;
  const V = valueTokens(tokens);
  const vs = tokens.style(role);
  const tone = valueTone(ctx, it, opts);
  const val = String(it.value);
  const vw = lineWidth(tokens, role, val, tone.weight) + valuePad(vs);
  const els = [text(ctx, `${id}.value`, role, { x, y, w: vw }, [val], { maxLines: 1, color: tone.color, weight: tone.weight, nowrap: true })];
  if (it.unit) {
    const ur = unitRoleOf(tokens, role);
    const us = tokens.style(ur, { weight: V.unitWeight });
    const uw = lineWidth(tokens, ur, it.unit, V.unitWeight) + unitPad(us);
    const base = y + vs.lineSpacing * baselineRatio(vs.ps);
    const uy = base - us.lineSpacing * baselineRatio(us.ps);
    els.push(text(ctx, `${id}.unit`, ur, { x: x + vw + unitGap(tokens), y: uy, w: uw }, [it.unit], { maxLines: 1, weight: V.unitWeight, color: tone.color, nowrap: true }));
  }
  return { els, h: vs.lineSpacing };
}

/** 이름 · 설명 단락(카드 · 띠 · 칸 숫자 공통): 이름 label-weight · 설명 ink-2. quiet면 이름도 ink-2 */
export function labelParas(ctx, it, { hero = false, descRole = 'body', descGap = 2 } = {}) {
  const V = valueTokens(ctx.tokens);
  // 숫자 아래 이름만 있으면(설명 없음) 이름은 숫자의 캡션 — 옅고 얇게. 설명이 있으면 이름이 제목 노릇
  const caption = it.value != null && it.value !== '' && !it.desc;
  const color = hero ? 'on-accent' : caption ? V.captionColor : it.quiet ? 'ink-2' : 'ink';
  const p = [{ text: it.label, role: 'body', weight: caption ? V.captionWeight : V.labelWeight, color }];
  if (it.desc) p.push({ text: it.desc, role: descRole, color: hero ? 'on-accent' : 'ink-2', gapBefore: descGap });
  return p;
}
