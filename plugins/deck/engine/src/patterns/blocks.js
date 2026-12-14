// 시각 부품 장 — DESIGN.md §4.1 「장마다 시각 중심 하나」.
// 패턴: cards(큰 숫자 카드) · compare(비교) · timeline(타임라인) · merge(합류)
// 공통 부품: bottomSlots(요점 상자 points · 핵심 문장 띠 takeaway — 모든 본문 장) · asideCards(옆 숫자 — chart·table)
// 카드 = 면(rect) + 그 위 글상자. 면 색·여백·간격은 디자인 값(design/base.yaml) card, 크기는 type 토큰에서만 온다.
import { text, icon } from './common.js';
import { layoutText } from '../text.js';
import { checkStepIcons } from '../icons.js';
import { valueTokens, valueWidth, valueUnit, labelParas } from './value.js';
import { isNumericCell } from '../tables.js';

const noteSchema = { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 3 }; // 장르 상한(genre.note-max — 기본 2, 교육 3)은 린트가 알린다(DS-42)
const valueSchema = { type: ['string', 'number'] };
const cardItemSchema = {
  type: 'object',
  required: ['label'],
  properties: {
    value: valueSchema, unit: { type: 'string' }, label: { type: 'string' }, desc: { type: 'string' },
    status: { type: 'string' }, tone: { enum: ['accent', 'muted'] }, icon: { type: 'string' },
    quiet: { type: 'boolean' }, // 맥락 숫자(교체 전 · 비교 기준) — 크기는 그대로, 색 · 굵기만 낮춘다(DS-01)
  },
};

const strong = (ctx) => ctx.tokens.fm.weights.strong;

/** 아이콘(DV-13): 묶음 안에서 모두 달거나 모두 빼기 · 다른 이름 · Lucide에 있는 이름 */
function groupIcons(ctx, items, id) {
  const { used, problems } = checkStepIcons(items);
  for (const msg of problems) ctx.issue('error', id, `${msg}(DV-13)`, 'DV-13');
  return used ? ctx.tokens.icon() : null;
}

/** 한 묶음의 숫자 크기(DS-18): 앞 단계가 모두 들어가면 그 단계, 아니면 다음 단계(한 장 안 숫자는 같은 크기) */
function valueRole(ctx, items, inner, id, roles = [valueTokens(ctx.tokens).role]) {
  const vals = items.filter((it) => it.value != null);
  if (!vals.length) return null;
  for (const role of roles) if (vals.every((it) => valueWidth(ctx, it, role) <= inner)) return role;
  ctx.issue('error', id, `숫자가 카드 안쪽 폭 ${inner.toFixed(0)}pt를 넘습니다 — 숫자를 짧게 쓰고 단위는 unit으로 뺍니다(예: value 「2.7」 unit 「억 원」)`, 'DS-12');
  return roles[roles.length - 1];
}

/** 카드 글 단락: 이름(label-weight) · 설명(ink-2) · 상태(600 — tone: accent일 때만 강조색, muted면 ink-2, 기본 ink) */
function cardParas(ctx, it, onAccent) {
  const C = ctx.tokens.card();
  const p = labelParas(ctx, it, { hero: onAccent, descGap: 4 });
  if (it.status) p.push({ text: it.status, role: 'body', weight: strong(ctx), color: onAccent ? 'on-accent' : it.tone === 'muted' ? 'ink-2' : it.tone === 'accent' ? 'accent' : 'ink', gapBefore: C.stack });
  return p;
}

/** 카드 하나의 자연 높이 */
function cardNatural(ctx, it, inner, role, ic) {
  const C = ctx.tokens.card();
  let h = 2 * C.pad;
  if (ic) h += ic.size + ic.gap;
  if (role && it.value != null) h += ctx.tokens.style(role).lineSpacing + C.stack;
  return h + layoutText(ctx.tokens, { role: 'body', paras: cardParas(ctx, it, false), w: inner }).height;
}

/**
 * 카드 하나: 위에 아이콘·숫자, 바로 아래에 이름·설명·상태. 카드가 글보다 높으면 남는 높이는 카드 아래쪽에 둔다
 * (글을 바닥에 붙이면 숫자와 이름 사이가 비어 한 카드가 둘로 읽힌다 — 엔진 목록 #44, 2026-12-09 관문 C 승인).
 * opts = { role(숫자 크기), ic(아이콘 토큰|null), hero(강조색 면), fill(면 토큰), valueColor }
 */
function drawCard(ctx, id, box, it, opts) {
  const { tokens } = ctx;
  const C = tokens.card();
  const hero = !!opts.hero;
  const els = [{ kind: 'rect', id: `${id}.box`, x: box.x, y: box.y, w: box.w, h: box.h, fill: hero ? C.highlightFill : opts.fill || C.fill, radius: tokens.fm.radius.box, face: true }];
  const x = box.x + C.pad;
  const iw = box.w - 2 * C.pad;
  let y = box.y + C.pad;
  if (opts.ic && it.icon) {
    const ie = icon(ctx, `${id}.icon`, it.icon, x, y, { color: hero ? 'on-accent' : undefined });
    if (ie) els.push(ie);
    y += opts.ic.size + opts.ic.gap;
  }
  const hasValue = opts.role && it.value != null;
  if (hasValue) {
    const vb = valueUnit(ctx, id, x, y, it, opts.role, { hero, color: opts.valueColor });
    els.push(...vb.els);
    y += vb.h + C.stack;
  }
  const bottom = box.y + box.h - C.pad;
  // 이름 줄은 숫자 · 아이콘 바로 아래에서 시작한다 — 같은 묶음 카드는 숫자 · 아이콘 높이가 같으므로 이름 줄도 한 선에 선다
  els.push(text(ctx, `${id}.text`, 'body', { x, y, w: iw, h: bottom - y }, cardParas(ctx, it, hero), { valign: 'top' }));
  // 장르가 카드 설명 줄 수를 정하면(피치 1줄) 넘을 때 알린다
  const maxDesc = tokens.fm.genre['card-desc-lines'];
  if (maxDesc && it.desc) {
    const lines = layoutText(tokens, { role: 'body', paras: [it.desc], w: iw }).lines;
    if (lines > maxDesc) ctx.issue('warn', `${id}.text`, `카드 설명이 ${lines}줄입니다 — 이 장르는 ${maxDesc}줄까지. 한 가지만 남기고 나머지는 발표자 노트로`, 'DS-42');
  }
  return els;
}

/** 아래 메모(1–2문단) 높이 */
function noteHeight(ctx, s, w) {
  return s.note ? layoutText(ctx.tokens, { role: 'body', paras: s.note, w, paraGap: ctx.tokens.card().listGap }).height : 0;
}
function noteBelow(ctx, s, a, y) {
  return text(ctx, `${s.id}.note`, 'body', { x: a.x, y, w: ctx.grid.span(0, 8).w, h: a.bottom - y }, s.note, { paraGap: ctx.tokens.card().listGap });
}

// ── 공통 부품: 아래 칸(요점 상자 · 핵심 문장 띠) ─────────────
export const KPIS_SCHEMA = {
  type: 'array', minItems: 2, maxItems: 6,
  items: { type: 'object', required: ['value', 'label'], properties: { value: valueSchema, unit: { type: 'string' }, label: { type: 'string' }, desc: { type: 'string' }, highlight: { type: 'boolean' }, quiet: { type: 'boolean' } } },
};

export const SLOT_FIELDS = {
  kpis: KPIS_SCHEMA, // 본문 위 숫자 띠(kpiStrip)
  takeaway: { type: 'string' },
  points: {
    type: 'array', minItems: 2, maxItems: 4,
    items: { type: 'object', required: ['label'], properties: { label: { type: 'string' }, desc: { type: 'string' }, icon: { type: 'string' } } },
  },
};

/**
 * 본문 장 아래 칸. 맨 아래 핵심 문장 띠(takeaway), 그 위 요점 상자(points).
 * 반환 { els, area } — area는 주인공이 쓸 남은 본문 영역
 */
export function bottomSlots(ctx, s, a, { descRole = 'body' } = {}) {
  const { tokens } = ctx;
  const C = tokens.card();
  const els = [];
  let bottom = a.bottom;
  if (s.takeaway) {
    const inset = [C.pad, C.pad, 12, 12];
    const probe = layoutText(tokens, { role: 'body', weight: strong(ctx), paras: [s.takeaway], w: a.w - 2 * C.pad });
    const h = probe.height + inset[2] + inset[3];
    const y = bottom - h;
    els.push(text(ctx, `${s.id}.takeaway`, 'body', { x: a.x, y, w: a.w, h }, [s.takeaway], {
      weight: strong(ctx), inset, valign: 'middle', shape: { fill: C.softFill, radius: tokens.fm.radius.box },
    }));
    bottom = y - C.sectionGap;
  }
  if (s.points) {
    const n = s.points.length;
    const w = (a.w - C.gap * (n - 1)) / n;
    const ic = groupIcons(ctx, s.points, `${s.id}.points`);
    const pad = C.pad - 4;
    const inset = [pad, pad, pad, pad + (ic ? ic.size + ic.gap : 0)];
    const parasOf = (p) => labelParas(ctx, p, { descGap: 4, descRole }); // 도식 장이면 노드 설명과 같은 caption — 받침이 주인공보다 크게 읽히지 않게
    const h = Math.max(...s.points.map((p) => layoutText(tokens, { role: 'body', paras: parasOf(p), w: w - 2 * pad }).height)) + inset[2] + inset[3];
    const y = bottom - h;
    s.points.forEach((p, i) => {
      const x = a.x + i * (w + C.gap);
      els.push(text(ctx, `${s.id}.point${i + 1}`, 'body', { x, y, w, h }, parasOf(p), { inset, shape: { fill: C.fill, radius: tokens.fm.radius.box } }));
      if (ic) {
        const ie = icon(ctx, `${s.id}.point${i + 1}.icon`, p.icon, x + pad, y + pad);
        if (ie) els.push(ie);
      }
    });
    bottom = y - C.sectionGap;
  }
  if (bottom - a.y < a.h * 0.4) ctx.issue('error', `${s.id}.slots`, `요점 상자·핵심 문장 띠가 본문 영역의 ${Math.round((1 - (bottom - a.y) / a.h) * 100)}%를 차지합니다 — 주인공 자리가 모자랍니다. 줄이거나 하나만 씁니다`, 'DS-40');
  return { els, area: { ...a, h: bottom - a.y, bottom } };
}

// ── 공통 부품: 숫자 띠(본문 위 한 줄) ───────────────────────
/**
 * 숫자 띠: 본문 위에 숫자 카드를 한 줄로. 값 = title 크기 · 잉크(quiet면 옅게), 단위 = body(기준선 맞춤), 이름 = body label-weight, 설명 = body ink-2.
 * highlight 하나는 강조색 면(DS-01 — 장마다 강조색은 주인공 한 곳). 반환 { els, area } — area는 띠 아래 남은 본문 영역
 */
export function kpiStrip(ctx, s, a) {
  const { tokens } = ctx;
  const K = tokens.fm.kpi;
  if (!K) throw new Error('디자인 값에 kpi 칸이 없습니다');
  const pick = (v) => (v && typeof v === 'object' ? v[tokens.mode] : v);
  const pad = pick(K.pad);
  const gap = pick(K.gap);
  const items = s.kpis;
  const n = items.length;
  const id = `${s.id}.kpis`;
  if (n > K['max-items']) ctx.issue('error', id, `숫자 띠 ${n}개 > ${K['max-items']}개${tokens.density === 'dense' ? '' : '(조밀 모드에서만 6개까지)'}`, 'SPEC');
  if (s.aside) ctx.issue('error', id, '숫자 띠(kpis)와 옆 숫자(aside)는 함께 쓰지 않습니다 — 하나로 모읍니다', 'DS-01');
  const heroes = items.filter((it) => it.highlight).length;
  if (heroes > 1) ctx.issue('error', id, `강조 숫자 ${heroes}개 — 띠 안 강조색 면은 하나(DS-01)`, 'DS-01');
  const w = (a.w - gap * (n - 1)) / n;
  const inner = w - 2 * pad;
  const role = valueTokens(tokens).role;
  const vs = tokens.style(role);
  for (const it of items) if (valueWidth(ctx, it, role) > inner + 0.5) ctx.issue('error', id, `숫자 「${it.value}${it.unit || ''}」가 칸 안쪽 폭 ${inner.toFixed(0)}pt를 넘습니다 — 짧게 쓰거나 칸 수를 줄입니다`, 'DS-12');
  const parasOf = (it, hero) => labelParas(ctx, it, { hero });
  const stack = tokens.card().stack;
  const textH = Math.max(...items.map((it) => layoutText(tokens, { role: 'body', paras: parasOf(it, false), w: inner }).height));
  const h = 2 * pad + vs.lineSpacing + stack + textH;
  const els = [];
  items.forEach((it, i) => {
    const hero = !!it.highlight;
    const x = a.x + i * (w + gap);
    const cid = `${id}.${i + 1}`;
    els.push({ kind: 'rect', id: `${cid}.box`, x, y: a.y, w, h, fill: hero ? tokens.card().highlightFill : tokens.card().fill, radius: tokens.fm.radius.box });
    const vy = a.y + pad;
    els.push(...valueUnit(ctx, cid, x + pad, vy, it, role, { hero }).els);
    const ty = vy + vs.lineSpacing + stack;
    els.push(text(ctx, `${cid}.text`, 'body', { x: x + pad, y: ty, w: inner, h: textH }, parasOf(it, hero), { valign: 'top' }));
  });
  const below = pick(K.below);
  const top = a.y + h + below;
  if (a.bottom - top < a.h * 0.45) ctx.issue('error', id, `숫자 띠가 본문 영역의 ${Math.round(((top - a.y) / a.h) * 100)}%를 차지합니다 — 설명(desc)을 빼거나 칸을 줄입니다`, 'DS-40');
  return { els, area: { ...a, y: top, h: a.bottom - top } };
}

// ── 공통 부품: 옆 숫자(차트·표 오른쪽 4단) ──────────────────
export const ASIDE_SCHEMA = {
  type: 'array', minItems: 1, maxItems: 3,
  items: { type: 'object', required: ['value', 'label'], properties: { value: valueSchema, unit: { type: 'string' }, label: { type: 'string' }, desc: { type: 'string' }, quiet: { type: 'boolean' } } },
};

/** 옆 숫자 카드를 위에서부터 쌓는다. 숫자는 title 크기 · 잉크(DS-18 · DS-01). 반환 { els, bottom } */
export function asideCards(ctx, s, box, maxBottom) {
  const C = ctx.tokens.card();
  const inner = box.w - 2 * C.pad;
  const role = valueRole(ctx, s.aside, inner, `${s.id}.aside`);
  const els = [];
  let y = box.y;
  s.aside.forEach((it, i) => {
    const h = cardNatural(ctx, it, inner, role, null);
    els.push(...drawCard(ctx, `${s.id}.aside${i + 1}`, { x: box.x, y, w: box.w, h }, it, { role }));
    y += h + C.gap;
  });
  const bottom = y - C.gap;
  if (bottom > maxBottom + 0.5) ctx.issue('error', `${s.id}.aside`, `옆 숫자가 본문 영역을 넘습니다(${(bottom - maxBottom).toFixed(0)}pt) — 카드 수나 설명을 줄입니다`, 'DS-12');
  return { els, bottom };
}

// ── 패턴: cards ─────────────────────────────────────────────
export const cards = {
  name: 'cards',
  chrome: true,
  summary: '카드 2–4개: 같은 층위 항목을 나란히 — 큰 숫자(value·unit) · 이름 · 설명 · 상태. 제목이 짚는 주인공 카드가 있으면 그 하나만 강조색 면',
  budget: [
    'items: 2–4개(AT-09) · columns: 2를 주면 4개를 2×2로',
    'value: 짧은 숫자(「17」「0.06」「1,250」) + unit(「시」「%」「건」「만 원」) — 카드 3개 이하 · 숫자 띠 없는 장은 cover 크기(숫자가 주인공), 그 밖은 title 크기(DS-18). quiet: true면 맥락 숫자로 옅게',
    'label: 1줄 · desc: 2줄 이내 · status: 1줄(기본 잉크 · tone: accent는 주인공 카드만 | muted)',
    'highlight: 주인공 카드 번호(0부터) — 제목이 말하는 그 값. 강조색 면은 장당 하나 · 같은 층위 나열이면 비움(DS-01)',
    'icon: 선택, Lucide — 쓰면 모든 카드에, 카드마다 다르게(DV-13)',
    'note: 선택 1–2문단(카드 아래) — 조건 · 약속이면 points, 결론 · 요청 한 문장이면 takeaway',
  ],
  schema: {
    required: ['cards'],
    properties: {
      cards: {
        type: 'object',
        required: ['items'],
        properties: { items: { type: 'array', minItems: 2, maxItems: 6, items: cardItemSchema }, highlight: { type: 'integer', minimum: 0 }, columns: { enum: [2, 3, 4, 5, 6] } },
      },
      note: noteSchema,
    },
  },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    const { tokens } = ctx;
    const C = tokens.card();
    const { items } = s.cards;
    const n = items.length;
    const maxItems = tokens.fm.card['max-items'] || 4; // 조밀 모드 6(DESIGN.md §4.2)
    if (n > maxItems) ctx.issue('error', `${s.id}.cards`, `카드 ${n}개 > ${maxItems}개${tokens.density === 'dense' ? '' : '(조밀 모드에서만 6개까지)'}`, 'SPEC');
    const cols = Math.min(s.cards.columns || n, n);
    const rows = Math.ceil(n / cols);
    // 카드 폭 상한(card.max-span 단) — 2장이 전폭으로 늘지 않게, 왼쪽 맞춤으로 제목 시작선을 지킨다(backlog #29).
    // 위아래에 전폭 줄(숫자 띠 · 받침 줄 · 핵심 문장 띠)이 있으면 그 끝선에 맞춰 상한을 걸지 않는다
    const wide = s.kpis || s.points || s.takeaway;
    const w = Math.min((a.w - C.gap * (cols - 1)) / cols, C.maxSpan && !wide ? ctx.grid.span(0, C.maxSpan).w : Infinity);
    const inner = w - 2 * C.pad;
    const ic = groupIcons(ctx, items, `${s.id}.cards`);
    // 숫자가 주인공인 장(카드 hero-max-items개 이하 · 숫자 띠 없음)만 한 단계 크게 — 넓으면 기본 단계(DS-18)
    const V = valueTokens(tokens);
    const roles = n <= V.heroMax && !s.kpis && V.heroRole !== V.role ? [V.heroRole, V.role] : [V.role];
    const role = valueRole(ctx, items, inner, `${s.id}.cards`, roles);
    const nats = items.map((it) => cardNatural(ctx, it, inner, role, ic));
    const nat = Math.max(...nats);
    const textH = Math.max(...items.map((it) => layoutText(tokens, { role: 'body', paras: cardParas(ctx, it, false), w: inner }).height));
    const noteH = noteHeight(ctx, s, ctx.grid.span(0, 8).w);
    const avail = s.note ? a.h - noteH - C.sectionGap : a.h;
    // 메모가 없으면 카드 면이 남은 높이 쪽으로 늘되 글 높이의 stretch-max배까지만(DS-46 — 속 빈 카드 대신 아래 빈칸이 DS-41로 드러난다)
    const fill = (avail - C.gap * (rows - 1)) / rows;
    // 가장 짧은 카드의 아래 빈 높이가 면의 stretch-blank를 넘지 않게도 막는다(backlog #76 — 짧은 카드 아래 절반이 비던 것)
    const rowH = s.note ? nat : Math.max(nat, Math.min(fill, nat * C.stretchMax, (Math.min(...nats) - C.pad) / (1 - C.stretchBlank)));
    const blockH = rowH * rows + C.gap * (rows - 1);
    if (blockH > avail + 0.5) ctx.issue('error', `${s.id}.cards`, `카드 높이 ${blockH.toFixed(0)}pt가 본문 영역 ${avail.toFixed(0)}pt를 넘습니다 — 설명을 줄이거나 points·takeaway를 뺍니다`, 'DS-12');
    const els = [];
    items.forEach((it, i) => {
      const r = Math.floor(i / cols);
      const c = i % cols;
      const box = { x: a.x + c * (w + C.gap), y: a.y + r * (rowH + C.gap), w, h: rowH };
      els.push(...drawCard(ctx, `${s.id}.card${i + 1}`, box, it, { role, ic, textH, hero: s.cards.highlight === i }));
    });
    if (s.cards.highlight != null && s.cards.highlight >= n) ctx.issue('error', `${s.id}.cards`, `highlight ${s.cards.highlight} — 카드는 0–${n - 1}`, 'DS-01');
    if (s.note) els.push(noteBelow(ctx, s, a, a.y + blockH + C.sectionGap));
    return els;
  },
};

// ── 패턴: compare ───────────────────────────────────────────
export const compare = {
  name: 'compare',
  chrome: true,
  summary: '비교: 같은 행 이름을 공유하는 2–3칸(지금과 바꾼 뒤, A안과 B안). 강조 칸은 옅은 강조 면 + 강조색 이름(값은 잉크), 칸 사이 화살표(kind: options면 없음)',
  budget: [
    'rows: 행 이름 2–5개(1–2줄)',
    'columns: 2–3칸, label 1줄 + values(행 수만큼) — 숫자뿐인 행은 title 1줄, 낱말 행은 본문 2줄까지',
    'kind: options — 나란한 선택지(화살표 없음)',
    'highlight: true는 한 칸만(보통 마지막 칸) — 제목이 그 칸을 짚을 때만(DS-01)',
    'note: 선택 1–2문단(아래) — 조건 · 약속이면 points, 결론 · 요청 한 문장이면 takeaway',
  ],
  schema: {
    required: ['compare'],
    properties: {
      compare: {
        type: 'object',
        required: ['rows', 'columns'],
        properties: {
          rows: { type: 'array', minItems: 2, maxItems: 5, items: { type: 'string' } },
          columns: {
            type: 'array', minItems: 2, maxItems: 3,
            items: { type: 'object', required: ['label', 'values'], properties: { label: { type: 'string' }, values: { type: 'array', items: valueSchema }, highlight: { type: 'boolean' } } },
          },
          kind: { enum: ['change', 'options'] },
        },
      },
      note: noteSchema,
    },
  },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    const { tokens, grid } = ctx;
    const C = tokens.card();
    const { rows, columns } = s.compare;
    const nR = rows.length;
    const nC = columns.length;
    for (const col of columns) if (col.values.length !== nR) ctx.issue('error', `${s.id}.compare`, `칸 「${col.label}」의 값 ${col.values.length}개 ≠ 행 ${nR}개`, 'DV');
    if (columns.filter((c) => c.highlight).length > 1) ctx.issue('warn', `${s.id}.compare`, '강조 칸은 하나만(DS-01)', 'DS-01');
    const labelW = grid.span(0, nC === 2 ? 3 : 2).w;
    // 바뀜(change, 기본)은 칸 사이 화살표 · 나란한 선택지(options)는 화살표 없이 카드 간격(backlog #75)
    const arrows = s.compare.kind !== 'options';
    const arrowGap = arrows ? tokens.fm.diagram['compare-gap'] : C.gap;
    const arrowIn = 3 * tokens.fm.spacing.base;
    const x0 = a.x + labelW + C.gap;
    const cw = (a.x + a.w - x0 - arrowGap * (nC - 1)) / nC;
    const body = tokens.style('body');
    // 행의 값이 모두 숫자일 때만 숫자 단계(title) — 낱말 값을 제목 크기로 그리면 제목과 같은 무게가 된다(DS-18 · AT-10, backlog #75)
    const numericRow = rows.map((_, ri) => columns.every((col) => { const v = col.values[ri]; return typeof v === 'number' || isNumericCell(String(v ?? '')); }));
    const vRole = (ri) => (numericRow[ri] ? 'title' : 'body');
    const vLines = (ri) => (numericRow[ri] ? 1 : 2);
    const vLay = (v, ri) => layoutText(tokens, { role: vRole(ri), paras: [String(v)], w: cw - 2 * C.pad, maxLines: vLines(ri) });
    const vH = Math.max(...rows.map((_, ri) => Math.max(tokens.style(vRole(ri)).lineSpacing, ...columns.map((col) => (col.values[ri] == null ? 0 : vLay(col.values[ri], ri).height)))));
    const headH = C.pad + body.lineSpacing + C.stack;
    const rowNat = vH + 2 * C.stack;
    const noteH = noteHeight(ctx, s, grid.span(0, 8).w);
    const avail = s.note ? a.h - noteH - C.sectionGap : a.h;
    const rowH = s.note ? rowNat : Math.max(rowNat, (avail - headH - C.pad) / nR);
    const H = headH + rowH * nR + C.pad;
    if (H > avail + 0.5) ctx.issue('error', `${s.id}.compare`, `비교 높이 ${H.toFixed(0)}pt가 본문 영역 ${avail.toFixed(0)}pt를 넘습니다 — 행을 줄입니다`, 'DS-12');
    const els = [];
    const sep = (id, x1, x2, y) => els.push({ kind: 'line', id, x1, y1: y, x2, y2: y, color: tokens.fm.table['row-rule'], width: tokens.fm.stroke.hairline });
    columns.forEach((col, ci) => {
      const x = x0 + ci * (cw + arrowGap);
      const hi = !!col.highlight;
      els.push({ kind: 'rect', id: `${s.id}.col${ci + 1}.box`, x, y: a.y, w: cw, h: H, fill: hi ? C.softFill : C.fill, radius: tokens.fm.radius.box });
      els.push(text(ctx, `${s.id}.col${ci + 1}.label`, 'body', { x: x + C.pad, y: a.y + C.pad, w: cw - 2 * C.pad }, [col.label], { maxLines: 1, weight: strong(ctx), color: hi ? 'accent' : 'ink-2' }));
      col.values.forEach((v, ri) => {
        const ry = a.y + headH + ri * rowH;
        const vh = vLay(v, ri).height;
        els.push(text(ctx, `${s.id}.col${ci + 1}.v${ri + 1}`, vRole(ri), { x: x + C.pad, y: ry + (rowH - vh) / 2, w: cw - 2 * C.pad }, [String(v)], { maxLines: vLines(ri), color: hi ? 'ink' : 'ink-2' })); // 강조색은 칸 이름 한 곳 — 값마다 칠하면 강조가 행 수만큼 는다(DS-01)
        if (ri > 0) sep(`${s.id}.col${ci + 1}.sep${ri}`, x + C.pad, x + cw - C.pad, ry);
      });
      if (arrows && ci < nC - 1) {
        const ym = a.y + headH + (rowH * nR) / 2;
        els.push({ kind: 'line', id: `${s.id}.arrow${ci + 1}`, x1: x + cw + arrowIn, y1: ym, x2: x + cw + arrowGap - arrowIn, y2: ym, color: tokens.fm.diagram.line, width: tokens.fm.stroke.rule, tail: 'triangle' });
      }
    });
    rows.forEach((r, ri) => {
      const ry = a.y + headH + ri * rowH;
      const probe = layoutText(tokens, { role: 'body', weight: strong(ctx), paras: [r], w: labelW, maxLines: 2 });
      els.push(text(ctx, `${s.id}.row${ri + 1}`, 'body', { x: a.x, y: ry + (rowH - probe.height) / 2, w: labelW }, [r], { maxLines: 2, weight: strong(ctx) }));
      if (ri > 0) sep(`${s.id}.row${ri + 1}.sep`, a.x, a.x + labelW, ry);
    });
    if (s.note) els.push(noteBelow(ctx, s, a, a.y + H + C.sectionGap));
    return els;
  },
};

// ── 패턴: timeline ──────────────────────────────────────────
export const timeline = {
  name: 'timeline',
  chrome: true,
  summary: '타임라인: 가로 기준선 위 날짜 점(3–7개)과 그 아래 설명 카드. 강조 날짜는 제목이 짚을 때 하나(옅은 강조 면), 기간은 옅은 강조 띠(spans)',
  budget: [
    'items: 3–7개 · date 8자 안팎(lead 크기) · label 1줄 · desc 2줄 이내',
    'highlight: 강조 날짜 번호(0부터) — 제목이 그 날짜를 짚을 때만(DS-01)',
    'spans: 선택 1–3개 { from, to(포함), label } — 기간(예: 시범 운영 3개월)',
    'note: 선택 1–2문단(아래) — 조건 · 약속이면 points, 결론 · 요청 한 문장이면 takeaway',
  ],
  schema: {
    required: ['timeline'],
    properties: {
      timeline: {
        type: 'object',
        required: ['items'],
        properties: {
          items: { type: 'array', minItems: 3, maxItems: 7, items: { type: 'object', required: ['date', 'label'], properties: { date: { type: 'string' }, label: { type: 'string' }, desc: { type: 'string' } } } },
          highlight: { type: 'integer', minimum: 0 },
          spans: { type: 'array', maxItems: 3, items: { type: 'object', required: ['from', 'to', 'label'], properties: { from: { type: 'integer', minimum: 0 }, to: { type: 'integer', minimum: 0 }, label: { type: 'string' } } } },
        },
      },
      note: noteSchema,
    },
  },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    const { tokens, grid } = ctx;
    const C = tokens.card();
    const t = s.timeline;
    const n = t.items.length;
    // 칸 = (폭 + 간격) / n → 마지막 카드 오른쪽 끝이 본문 오른쪽 끝선과 맞는다
    const colW = (a.w + C.gap) / n;
    const textW = colW - C.gap;
    const ds = tokens.style('lead', { weight: strong(ctx) });
    const dot = tokens.fm.diagram.dot;
    const bodyLS = tokens.style('body').lineSpacing;
    const parasOf = (it, hi) => {
      // 강조 날짜는 날짜 글자 · 점 · 옅은 면으로 드러낸다 — 이름은 잉크(강조색은 한 곳, DS-01)
      const p = [{ text: it.label, role: 'body', weight: valueTokens(tokens).labelWeight, color: 'ink' }];
      if (it.desc) p.push({ text: it.desc, role: 'body', color: 'ink-2', gapBefore: 4 });
      return p;
    };
    // 기간 띠: 겹치지 않게 줄을 나눈다
    const spans = (t.spans || []).map((sp) => ({ ...sp, x1: a.x + colW * sp.from, x2: a.x + colW * sp.to + textW }));
    const spanRows = [];
    for (const sp of spans) {
      if (sp.to < sp.from || sp.to >= n) ctx.issue('error', `${s.id}.timeline`, `기간 「${sp.label}」 from ${sp.from} · to ${sp.to} — 0–${n - 1} 안에서 from ≤ to`, 'DV');
      let r = spanRows.findIndex((row) => row.every((o) => sp.x1 >= o.x2 + 8 || sp.x2 <= o.x1 - 8));
      if (r < 0) r = spanRows.push([]) - 1;
      spanRows[r].push(sp);
      sp.row = r;
    }
    const spanH = bodyLS + tokens.fm.diagram['span-pad'];
    const spansBlock = spanRows.length ? spanRows.length * (spanH + 8) + 8 : 0;
    const pad = C.pad - 4;
    const textH = Math.max(...t.items.map((it, i) => layoutText(tokens, { role: 'body', paras: parasOf(it, t.highlight === i), w: textW - 2 * pad }).height)) + 2 * pad;
    const total = spansBlock + ds.lineSpacing + 12 + dot.highlight + 16 + textH;
    const noteH = noteHeight(ctx, s, grid.span(0, 8).w);
    const avail = s.note ? a.h - noteH - C.sectionGap : a.h;
    if (total > avail + 0.5) ctx.issue('error', `${s.id}.timeline`, `타임라인 높이 ${total.toFixed(0)}pt가 본문 영역 ${avail.toFixed(0)}pt를 넘습니다 — 설명을 줄입니다`, 'DS-12');
    // 설명 카드는 글 높이대로(늘이면 빈 카드 — AT-08). 메모가 없으면 덩어리를 남은 영역 세로 가운데에
    const top = s.note ? a.y : grid.snap(a.y + Math.max(0, (avail - total) / 2));
    const els = [];
    for (const sp of spans) {
      const y = top + sp.row * (spanH + 8);
      els.push(text(ctx, `${s.id}.span${spans.indexOf(sp) + 1}`, 'body', { x: sp.x1, y, w: sp.x2 - sp.x1, h: spanH }, [sp.label], {
        maxLines: 1, weight: strong(ctx), color: 'ink', valign: 'middle', inset: [12, 12, 6, 6], shape: { fill: C.softFill, radius: tokens.fm.radius.node },
      }));
    }
    const dateY = top + spansBlock;
    const axisY = dateY + ds.lineSpacing + 12 + dot.highlight / 2;
    els.push({ kind: 'line', id: `${s.id}.axis`, x1: a.x, y1: axisY, x2: a.x + a.w, y2: axisY, color: tokens.fm.diagram.axis, width: tokens.fm.stroke.rule, tail: 'triangle' });
    t.items.forEach((it, i) => {
      const hi = t.highlight === i;
      const x = a.x + colW * i;
      const d = hi ? dot.highlight : dot.base;
      els.push(text(ctx, `${s.id}.date${i + 1}`, 'lead', { x, y: dateY, w: textW }, [it.date], { maxLines: 1, weight: strong(ctx), color: hi ? 'accent' : 'ink' }));
      els.push({ kind: 'ellipse', id: `${s.id}.dot${i + 1}`, x: x + (dot.highlight - d) / 2, y: axisY - d / 2, w: d, h: d, fill: hi ? 'accent' : tokens.fm.diagram.line });
      els.push(text(ctx, `${s.id}.item${i + 1}`, 'body', { x, y: axisY + dot.highlight / 2 + 16, w: textW, h: textH }, parasOf(it, hi), {
        inset: [pad, pad, pad, pad], shape: { fill: hi ? C.softFill : C.fill, radius: tokens.fm.radius.box },
      }));
    });
    if (t.highlight != null && t.highlight >= n) ctx.issue('error', `${s.id}.timeline`, `highlight ${t.highlight} — 0–${n - 1}`, 'DS-01');
    if (s.note) els.push(noteBelow(ctx, s, a, top + total + C.sectionGap));
    return els;
  },
};

// ── 패턴: merge ─────────────────────────────────────────────
export const merge = {
  name: 'merge',
  chrome: true,
  summary: '합류: 왼쪽 출발 노드 2–4개 → 가운데 하나(강조색 면) → 오른쪽 결과 카드 1–4개(숫자 · 이름 · 설명). 통합·집중·이전',
  budget: [
    'sources: 2–4개 { label 1줄, desc 2줄 이내 }',
    'target: { label 1–2줄(lead 크기), desc 3줄 이내 }',
    'results: 1–4개 { value + unit(title 크기 · 잉크, quiet 가능), label 1줄, desc 2줄 이내 }',
  ],
  schema: {
    required: ['merge'],
    properties: {
      merge: {
        type: 'object',
        required: ['sources', 'target', 'results'],
        properties: {
          sources: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'object', required: ['label'], properties: { label: { type: 'string' }, desc: { type: 'string' } } } },
          target: { type: 'object', required: ['label'], properties: { label: { type: 'string' }, desc: { type: 'string' } } },
          results: { type: 'array', minItems: 1, maxItems: 4, items: cardItemSchema },
        },
      },
    },
  },
  master: () => 'CONTENT',
  build(ctx, s, a) {
    const { tokens, grid } = ctx;
    const C = tokens.card();
    const m = s.merge;
    const els = [];
    const srcW = grid.span(0, 3).w;
    const tgtW = grid.span(0, 3).w;
    const gapW = tokens.fm.diagram['merge-gap'];
    const xT = a.x + srcW + gapW;
    const xR = xT + tgtW + gapW;
    const resW = a.x + a.w - xR;
    const inset = [C.pad, C.pad, C.pad, C.pad];
    const line = { color: tokens.fm.diagram.line, width: tokens.fm.stroke.rule };
    const seg = (id, x1, y1, x2, y2, arrow) => {
      if (Math.abs(x2 - x1) < 1 && Math.abs(y2 - y1) < 1) return;
      els.push({ kind: 'line', id, x1, y1, x2, y2, ...line, ...(arrow ? { tail: 'triangle' } : {}) });
    };
    const mid = a.y + a.h / 2;
    // 출발 노드
    const srcParas = (it) => [{ text: it.label, role: 'body', weight: strong(ctx) }, ...(it.desc ? [{ text: it.desc, role: 'body', color: 'ink-2', gapBefore: 4 }] : [])];
    const srcH = m.sources.map((it) => layoutText(tokens, { role: 'body', paras: srcParas(it), w: srcW - 2 * C.pad }).height + 2 * C.pad);
    const srcBlock = srcH.reduce((x, y) => x + y, 0) + C.gap * (m.sources.length - 1);
    let y = mid - srcBlock / 2;
    const srcMids = [];
    m.sources.forEach((it, i) => {
      els.push(text(ctx, `${s.id}.src${i + 1}`, 'body', { x: a.x, y, w: srcW, h: srcH[i] }, srcParas(it), { inset, shape: { fill: C.fill, radius: tokens.fm.radius.box } }));
      srcMids.push(y + srcH[i] / 2);
      y += srcH[i] + C.gap;
    });
    // 결과 카드: 왼쪽 숫자(title · 잉크 — 주인공은 가운데 강조색 면, DS-01), 오른쪽 이름·설명
    const rv = tokens.style('title');
    const valW = Math.max(0, ...m.results.filter((r) => r.value != null).map((r) => valueWidth(ctx, r, 'title')));
    const resTextW = resW - 2 * C.pad - (valW ? valW + 16 : 0);
    if (resTextW < 120) ctx.issue('error', `${s.id}.results`, `결과 카드의 글 폭이 ${resTextW.toFixed(0)}pt — 숫자를 짧게 씁니다`, 'DS-12');
    const resParas = (r) => cardParas(ctx, { ...r, value: undefined }, false);
    const resH = m.results.map((r) => Math.max(r.value != null ? rv.lineSpacing : 0, layoutText(tokens, { role: 'body', paras: resParas(r), w: resTextW }).height) + 2 * C.pad);
    const resBlock = resH.reduce((x, yy) => x + yy, 0) + C.gap * (m.results.length - 1);
    // 가운데(강조색 면)
    const tgtParas = [{ text: m.target.label, role: 'lead', weight: strong(ctx), color: 'on-accent' }, ...(m.target.desc ? [{ text: m.target.desc, role: 'body', color: 'on-accent', gapBefore: C.stack }] : [])];
    const tgtNat = layoutText(tokens, { role: 'lead', paras: tgtParas, w: tgtW - 2 * C.pad }).height + 2 * C.pad;
    const tgtH = Math.max(tgtNat, Math.min(srcBlock, resBlock) * 0.7);
    const tgtY = mid - tgtH / 2;
    els.push(text(ctx, `${s.id}.target`, 'lead', { x: xT, y: tgtY, w: tgtW, h: tgtH }, tgtParas, { inset, valign: 'middle', shape: { fill: C.highlightFill, radius: tokens.fm.radius.box } }));
    let ry = mid - resBlock / 2;
    const resMids = [];
    m.results.forEach((r, i) => {
      const id = `${s.id}.res${i + 1}`;
      els.push({ kind: 'rect', id: `${id}.box`, x: xR, y: ry, w: resW, h: resH[i], fill: C.softFill, radius: tokens.fm.radius.box, face: true });
      if (r.value != null) els.push(...valueUnit(ctx, id, xR + C.pad, ry + (resH[i] - rv.lineSpacing) / 2, r, 'title').els);
      const th = layoutText(tokens, { role: 'body', paras: resParas(r), w: resTextW }).height;
      els.push(text(ctx, `${id}.text`, 'body', { x: xR + resW - C.pad - resTextW, y: ry + (resH[i] - th) / 2, w: resTextW }, resParas(r)));
      resMids.push(ry + resH[i] / 2);
      ry += resH[i] + C.gap;
    });
    const over = Math.max(srcBlock, resBlock, tgtH) - a.h;
    if (over > 0.5) ctx.issue('error', `${s.id}.merge`, `합류 도식이 본문 영역 높이를 ${over.toFixed(0)}pt 넘습니다 — 설명을 줄이거나 노드를 줄입니다`, 'DS-12');
    // 연결선: 출발 → 줄기 → 가운데, 가운데 → 줄기 → 결과
    const xm1 = a.x + srcW + gapW / 2;
    const tmid = tgtY + tgtH / 2;
    srcMids.forEach((yy, i) => seg(`${s.id}.in${i + 1}`, a.x + srcW, yy, xm1, yy));
    seg(`${s.id}.trunk1`, xm1, Math.min(...srcMids, tmid), xm1, Math.max(...srcMids, tmid));
    seg(`${s.id}.into`, xm1, tmid, xT - 4, tmid, true);
    const xm2 = xT + tgtW + gapW / 2;
    seg(`${s.id}.outof`, xT + tgtW, tmid, xm2, tmid);
    seg(`${s.id}.trunk2`, xm2, Math.min(...resMids, tmid), xm2, Math.max(...resMids, tmid));
    resMids.forEach((yy, i) => seg(`${s.id}.out${i + 1}`, xm2, yy, xR - 4, yy, true));
    return els;
  },
};
