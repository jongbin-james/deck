// 텍스트 블록: 인라인 표기 해석 → 측정(줄·높이·넘침) → pptxgenjs run 배열.
//
// 인라인 표기(스펙 문자열 안):
//   **강조**  → 굵기 600 + 강조 색(DS-16: 본문은 emphasis.strong-ink로 본문보다 짙게 ·
//               AT-05: 제목·표지 제목은 한 구절만 emphasis.title-strong). 글 색을 따로 정한 블록은 그 색
//   [^F-07]   → 각주 위첨자(번호는 장마다 출처 순서로 매김)
// 제목·표지·진술처럼 balance가 켜진 블록은 예측한 줄바꿈을 <a:br/>로 고정한다.
import { fitText, textWidth, SUP_FIRST, SUP_NEXT, SUP_MARKS } from './measure.js';
import { loadFont } from './fonts.js';

/** 글꼴에 글리프가 없는 글자(공백·줄바꿈 제외) */
export function missingGlyphs(str, ps) {
  const font = loadFont(ps);
  const out = new Set();
  for (const ch of String(str)) {
    if (/\s/.test(ch)) continue;
    if (!font.hasGlyphForCodePoint(ch.codePointAt(0))) out.add(ch);
  }
  return [...out];
}

const LANG = 'ko-KR';
const MARK = /(\*\*[^*]+\*\*|\[\^[A-Za-z0-9_-]+\])/g;

/** "가 **나** 다[^F-01]" → [{text:'가 '},{text:'나',strong:true},{text:' 다'},{fact:'F-01'}] */
export function parseInline(str) {
  const out = [];
  for (const part of String(str ?? '').split(MARK)) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**')) out.push({ text: part.slice(2, -2), strong: true });
    else if (part.startsWith('[^')) out.push({ fact: part.slice(2, -1) });
    else out.push({ text: part });
  }
  return out;
}

/** 각주 표기를 뺀 순수 글자 */
export function plainText(str) {
  return parseInline(str)
    .filter((r) => r.text != null)
    .map((r) => r.text)
    .join('');
}

/** 문자열 안의 각주 사실 ID 목록(순서 유지) */
export function factRefs(str) {
  return parseInline(str)
    .filter((r) => r.fact)
    .map((r) => r.fact);
}

const TITLE_ROLES = new Set(['title', 'cover']);

/** **강조** 글 색: 단락·블록이 정한 강조 색 → 정한 글 색 → 역할 기본(제목 = title-strong, 그 밖 = strong-ink) */
function strongColorOf(tokens, role, p, block) {
  const set = p.strongColor ?? block.strongColor ?? p.color ?? block.color;
  if (set != null) return set;
  const em = tokens.fm.emphasis;
  return TITLE_ROLES.has(role) ? em['title-strong'] : em['strong-ink'];
}

function normParas(paras) {
  const list = Array.isArray(paras) ? paras : [paras];
  return list.filter((p) => p != null && p !== '').map((p) => (typeof p === 'object' ? p : { text: String(p) }));
}

/**
 * 블록 측정. 단락마다 역할을 바꿀 수 있다(예: 노드 = 이름 body 600 + 설명 caption).
 * block = { role, paras: [string | {text, role?, weight?, color?, strongColor?, align?, gapBefore?}], w, h?, maxLines?, balance?, weight?, color?, strongColor?, paraGap? }
 * 반환: { style(첫 단락), paras: [{ text, plain, runs, lines, style, gap }], lines(총 줄 수), height, overflow, reasons[] }
 */
export function layoutText(tokens, block) {
  const paras = normParas(block.paras);
  const paraGap = block.paraGap ?? 0;
  const reasons = [];
  const missing = new Set();
  let total = 0;
  let height = 0;
  const out = paras.map((p, i) => {
    const role = p.role || block.role;
    const style = tokens.style(role, { weight: p.weight ?? block.weight, color: p.color ?? block.color });
    const strong = tokens.style(role, { weight: tokens.fm.weights.strong, color: strongColorOf(tokens, role, p, block) });
    const runs = parseInline(p.text);
    const plain = runs
      .filter((r) => r.text != null)
      .map((r) => r.text)
      .join('');
    // 출처 위첨자(「2-3」)도 줄 폭을 차지한다 — 자리 표시 글자로 넣어 재고(citeWidth), 돌려주는 줄에서는 지운다
    let measured = '';
    let afterFact = false;
    for (const r of runs) {
      if (r.fact) {
        measured += afterFact ? SUP_NEXT : SUP_FIRST;
        afterFact = true;
      } else if (r.text != null) {
        measured += r.text;
        afterFact = false;
      }
    }
    const hasSup = measured !== plain;
    // 강조 run이 있으면 보수적으로 600 폭으로 잰다(넘침 예측은 PowerPoint 판정 전 안전 쪽)
    const ps = runs.some((r) => r.strong) ? strong.ps : style.ps;
    const res = fitText(measured, {
      ps,
      size: style.size,
      tracking: style.tracking,
      sup: hasSup ? [citeWidth(tokens, style, true), citeWidth(tokens, style, false)] : null,
      maxWidth: block.w,
      lineHeight: style.lineSpacing,
      balance: !!block.balance,
      maxLines: block.balance ? block.maxLines ?? 2 : undefined,
    });
    const gap = i > 0 ? p.gapBefore ?? paraGap : 0;
    for (const ch of missingGlyphs(plain, ps)) missing.add(ch);
    const lines = hasSup ? res.lines.map((l) => l.replace(SUP_MARKS, '').trim()) : res.lines;
    total += lines.length;
    height += res.height + gap;
    // tone · strongTone: 색 토큰 이름(layout.json · 강조 예산 DS-01 — 기본 강조색이 ink와 같은 hex여도 구분된다)
    const tone = p.color ?? block.color ?? tokens.fm.type[role]?.color;
    const strongTone = runs.some((r) => r.strong) ? strongColorOf(tokens, role, p, block) : undefined;
    return { ...p, role, runs, plain, lines, style, strongFace: strong.face, strongColor: strong.color, gap, tone, strongTone };
  });
  const role0 = out[0]?.role || block.role;
  if (block.maxLines != null && total > block.maxLines) reasons.push(`${role0} ${total}줄(최대 ${block.maxLines}줄)`);
  if (block.h != null && height > block.h + 0.5) reasons.push(`${role0} 높이 ${height.toFixed(1)}pt > 상자 ${block.h.toFixed(1)}pt`);
  const style = out[0]?.style || tokens.style(block.role, { weight: block.weight, color: block.color });
  return { style, paras: out, lines: total, height, overflow: reasons.length > 0, reasons, missing: [...missing] };
}

/** 한 줄 폭(측정용 공개 함수) */
export function lineWidth(tokens, role, str, weight) {
  const s = tokens.style(role, { weight });
  const facts = factRefs(str).length;
  const w = textWidth(plainText(str), { ps: s.ps, size: s.size, tracking: s.tracking });
  // 출처 위첨자가 있으면 그 폭도(첫 번호 + 이어 붙는 번호) — 위첨자를 그리는 글상자 폭을 정할 때
  return facts ? w + citeWidth(tokens, s, true) + (facts - 1) * citeWidth(tokens, s, false) : w;
}

// PowerPoint는 위첨자(baseline 30%)를 글자 크기의 약 2/3로 그린다 — v9 PNG 실측 약 0.67, 넓은 쪽으로 잰다
const SUP_SCALE = 0.7;
// 번호 표본: 챕터 번호(「2-13」, 하이픈은 U+2011)는 가장 긴 꼴, 장 번호는 한 자리
const SUP_SAMPLE = { chapter: '0\u201100', number: '0' };

/** 출처 위첨자 한 묶음이 차지하는 폭(pt). first = 앞 글 바로 뒤 첫 번호(cite.gap 포함), 아니면 쉼표 + 이어 붙는 번호 */
export function citeWidth(tokens, style, first = true) {
  if (tokens.citations === 'none') return 0; // 표기 안 함 — 위첨자를 그리지 않는다
  const c = tokens.fm.cite;
  const ps = c ? tokens.face('text', c.weight).ps : style.ps;
  const label = SUP_SAMPLE[tokens.citations] || SUP_SAMPLE.number;
  const w = textWidth(first ? label : `,${label}`, { ps, size: style.size * SUP_SCALE });
  return w + (first && c ? c.gap || 0 : 0);
}

/**
 * 출처 위첨자 모양(DESIGN.md 앞머리 cite) — 없으면 null(예전 동작: 앞 글 모양 그대로)
 * 앞 글이 밝은 색(on-accent · dark-ink 계열)이면 강조색 · 어두운 면 위이므로 앞 글 색을 투명하게, 아니면 cite.color
 */
export function citeStyle(tokens, style) {
  const c = tokens.fm.cite;
  if (!c) return null;
  const face = tokens.face('text', c.weight).ooxml; // 본문 서체 칸 — 제목 서체를 바꾼 덱에서도 위첨자 모양은 하나
  const light = new Set(['on-accent', 'dark-ink', 'dark-ink-2'].filter((k) => k in tokens.colors).map((k) => tokens.color(k)));
  const onDark = light.has(style.color);
  return { face, color: onDark ? style.color : tokens.color(c.color), transparency: onDark ? c['on-dark-transparency'] || 0 : 0, gap: c.gap || 0 };
}

/**
 * 측정 결과 → pptxgenjs 텍스트 배열.
 * opts = { align, balance, footnote: (factId) => 번호|null }
 */
export function toRuns(tokens, layout, opts = {}) {
  const out = [];
  layout.paras.forEach((p, pi) => {
    const style = p.style;
    const base = {
      fontFace: style.face,
      fontSize: style.size,
      color: style.color,
      charSpacing: style.tracking ? Math.round(style.tracking * style.size * 100) / 100 : undefined,
      lang: LANG,
      lineSpacing: style.lineSpacing,
      align: p.align || opts.align || 'left',
      paraSpaceBefore: p.gap ? p.gap : undefined,
    };
    // 줄 고정: 각 줄이 시작하는 글자 위치
    const breakAt = new Set();
    if (opts.balance && p.lines.length > 1) {
      let pos = 0;
      for (let li = 0; li < p.lines.length - 1; li++) {
        pos = p.plain.indexOf(p.lines[li + 1], pos + p.lines[li].length - 1);
        if (pos > 0) breakAt.add(pos);
      }
    }
    let cursor = 0;
    const pieces = [];
    for (const r of p.runs) {
      if (r.fact) {
        const n = opts.footnote ? opts.footnote(r.fact) : null;
        if (n == null) continue;
        // 챕터 번호(「3-4」)의 하이픈은 줄바꿈 없는 하이픈(U+2011)으로 — PowerPoint가 「3-」 / 「4」로 가르지 않게(DS-35)
        const lab = String(n).replace(/-/g, '\u2011');
        const last = pieces[pieces.length - 1];
        if (last && last.sup) {
          if (last.text.split(',').includes(lab)) continue; // 같은 출처 번호 반복 생략
          last.text += `,${lab}`;
        } else pieces.push({ text: lab, sup: true });
        continue;
      }
      // 줄 고정 위치(균형 줄바꿈)와 '\n'(강제 줄바꿈)에서 run을 자른다
      const text = r.text;
      const start = cursor;
      const cuts = new Map();
      for (const b of breakAt) if (b > start && b < start + text.length) cuts.set(b - start, 'soft');
      for (let k = 0; k < text.length; k++) if (text[k] === '\n') cuts.set(k, 'nl');
      if (breakAt.has(start) && start > 0) pieces.push({ soft: true });
      let prev = 0;
      for (const k of [...cuts.keys()].sort((a, b) => a - b)) {
        const seg = text.slice(prev, k).replace(/ +$/, '');
        if (seg) pieces.push({ text: seg, strong: r.strong });
        pieces.push({ soft: true });
        prev = cuts.get(k) === 'nl' ? k + 1 : k;
        while (text[prev] === ' ') prev++;
      }
      const rest = text.slice(prev);
      if (rest) pieces.push({ text: rest, strong: r.strong });
      cursor += text.length;
    }
    // 연속된 soft 표시를 다음 run의 softBreakBefore로
    let pendingSoft = false;
    const runs = [];
    const cite = citeStyle(tokens, style);
    for (const pc of pieces) {
      if (pc.soft) {
        pendingSoft = true;
        continue;
      }
      const o = { ...base };
      if (pc.strong) {
        o.fontFace = p.strongFace;
        o.color = p.strongColor;
      }
      if (pc.sup) {
        o.superscript = true;
        // 출처 위첨자는 어느 글 뒤에 오든 같은 모양: 얇게 · 옅게(DESIGN.md cite — FB-02)
        if (cite) {
          o.fontFace = cite.face;
          o.color = cite.color;
          if (cite.transparency) o.transparency = cite.transparency;
          delete o.charSpacing;
          // 앞 글과 띄움: 앞 run의 마지막 글자 뒤 자간으로 — 공백 글자를 넣지 않으므로 위첨자만 다음 줄로 넘어가지 않는다
          const prev = runs[runs.length - 1];
          if (cite.gap > 0 && prev && !prev.options.superscript && !(pendingSoft && runs.length > 0)) {
            const chars = Array.from(prev.text);
            const lastCh = chars[chars.length - 1];
            if (lastCh && !/\s/.test(lastCh)) {
              const spc = Math.round(((prev.options.charSpacing || 0) + cite.gap) * 100) / 100;
              if (chars.length === 1) prev.options.charSpacing = spc;
              else {
                prev.text = chars.slice(0, -1).join('');
                const { softBreakBefore, ...rest } = prev.options;
                runs.push({ text: lastCh, options: { ...rest, charSpacing: spc } });
              }
            }
          }
        }
      }
      if (pendingSoft && runs.length > 0) o.softBreakBefore = true;
      pendingSoft = false;
      runs.push({ text: pc.text, options: o });
    }
    if (runs.length === 0) runs.push({ text: '', options: { ...base } });
    if (pi < layout.paras.length - 1) runs[runs.length - 1].options.breakLine = true;
    for (const r of runs) for (const k of Object.keys(r.options)) if (r.options[k] === undefined) delete r.options[k];
    out.push(...runs);
  });
  return out;
}
