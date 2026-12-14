// 표 스펙 → 네이티브 PowerPoint 표(편집 가능). DESIGN.md §7:
// 머리 행 = caption·500·ink-2 + 아래 1pt ink 선 / 행 사이 = 0.5pt line-soft / 세로선·줄무늬·채운 머리 없음
// 글자는 왼쪽, 숫자는 오른쪽. 행 높이는 측정해서 고정한다(PowerPoint가 줄이지 않도록).
// 강조(DV-23): 강조 행 = 600 + 옅은 강조 면(accent-soft) · 강조 열(columns[].highlight) = 600 + 옅은 강조 면(글자는 잉크 — 강조색은 장의 주인공 몫, DS-01)
import { layoutText, plainText } from './text.js';

const IN = (pt) => Math.round((pt / 72) * 10000) / 10000;
// 숫자 칸: 부호 · 숫자 · 단위(선택) · 각주 표시 *(선택). DV-22 — 숫자 열은 오른쪽. 시각 「13시」 「12~13시」도 숫자(비교 칸 한 행이 다른 크기로 갈리지 않게)
const NUMERIC = /^[−+\-]?[\d.,]+\s*(%p?|배|x|조|억|만|천|원|명|곳|건|개|년|개월|일|시간|시|회|박스|평|대|톤|분|h|km|kg|PLT|EA|SKU|P\/L)?(\s*(원|달러|건|명|EA|PLT))?\**$/;
// 빈 값 자리표(「-」 「–」 「—」)는 열 정렬 판정에서 뺀다 — 숫자 열에 섞여도 왼쪽으로 갈리지 않게
const PLACEHOLDER = /^[-–—]$/;

// 금액 묶음: 「1억 2,000만 원」 「3.2억」 — 큰 단위가 겹친 숫자
const AMOUNT = /^[\d.,]+\s*(조|억|만|천)(\s*[\d.,]+\s*(억|만|천))*\s*(원|달러)?$/;
// 숫자 앞뒤에 붙어도 숫자 열로 보는 말(backlog #87): 앞 「약 · 월 · 연 · 최대…」 · 통화 기호, 뒤 「/년」 · 끝 괄호 「(연)」
const LEAD = /^(약|월|연|년|주|일|최대|최소|평균|총)\s+/;
const CURRENCY = /^[₩$€¥]\s*/;
const TAIL = /(\s*\/\s*(년|월|주|일|건|개|명|회))?(\s*\([^)]*\))?$/;

export function isNumericCell(v) {
  if (typeof v === 'number') return true;
  const t = plainText(String(v ?? '')).trim();
  if (NUMERIC.test(t)) return true;
  const core = t.replace(LEAD, '').replace(CURRENCY, '').replace(TAIL, '').trim();
  if (!core || !/\d/.test(core)) return false;
  // 범위 「1,200만~1,500만 원」 — 물결 · 줄표로 나눈 조각마다 숫자
  return core.split(/\s*[~–]\s*/).every((part) => NUMERIC.test(part) || AMOUNT.test(part));
}

export function isPlaceholderCell(v) {
  return typeof v === 'string' && PLACEHOLDER.test(plainText(v).trim());
}

export function formatCell(v) {
  if (typeof v === 'number') return v.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
  return String(v ?? '');
}

/** 표 본문 행을 고르게 늘려 높이를 extra(pt)만큼 키운다 — 옆 칸 표와 아래 끝 맞춤(DS-47) */
export function stretchRows(args, extra) {
  const n = args.rowHeights.length - 1;
  if (n < 1 || !(extra > 0)) return args;
  args.rowHeights = args.rowHeights.map((h, i) => (i ? h + extra / n : h));
  args.height += extra;
  args.options.rowH = args.rowHeights.map(IN);
  return args;
}

/**
 * spec = { columns: [{label, align?, width?}], rows: [[...] | {cells:[...], strong?}] }
 * box = { x, y, w } (pt)
 * over = 표 토큰을 덮어쓸 묶음(디자인 값 table.sources처럼 table과 같은 칸 이름) — 출처 표는 행 한도 없이
 * 반환: { rows(pptxgenjs), options, height, rowHeights, issues[], refs[] (각주 사실 ID) }
 */
export function tableArgs(tokens, spec, box, id, over = null) {
  const T = { ...tokens.fm.table, ...(over || {}) };
  const pick = (v) => (v && typeof v === 'object' ? v[tokens.mode] : v);
  const headRole = T['head-role'] || 'caption';
  const head = tokens.style(headRole, { weight: tokens.fm.weights.label });
  const cellRole = T['cell-role'] || 'body';
  const cellLead = T['cell-leading'] ?? undefined;
  const body = tokens.style(cellRole, { leading: cellLead });
  const pad = pick(T['cell-pad']); // 셀 위아래 여백(pt)
  const gap = tokens.fm.table['col-gap']; // 열 사이 여백(pt)
  const cols = spec.columns || [];
  const issues = [];
  const refs = [];
  const maxR = over ? Infinity : T['max-rows'];
  const maxC = tokens.fm.table['max-cols'];
  const rowsIn = (spec.rows || []).map((r) => (Array.isArray(r) ? { cells: r } : r));
  if (rowsIn.length > maxR) issues.push(`표 ${rowsIn.length}행 > ${maxR}행(DV-24)`);
  if (cols.length > maxC) issues.push(`표 ${cols.length}열 > ${maxC}열(DV-24)`);
  const weights = cols.map((c) => c.width || 1);
  const sum = weights.reduce((a, b) => a + b, 0);
  const filled = (ci) => rowsIn.map((r) => r.cells[ci]).filter((v) => v !== '' && v != null && !isPlaceholderCell(v));
  const aligns = cols.map((c, ci) => c.align || (filled(ci).length && filled(ci).every((v) => isNumericCell(v)) ? 'right' : 'left'));
  const ink = tokens.color(tokens.fm.table['head-rule']);
  const rowRule = tokens.color(tokens.fm.table['row-rule']);
  const none = { type: 'none' };
  const hiCols = cols.map((c) => !!c.highlight);
  if (hiCols.filter(Boolean).length > 1) issues.push('강조 열은 하나만(DV-23)');
  if (rowsIn.filter((r) => r.strong).length > 1) issues.push('강조 행은 하나만(DV-23)');
  const soft = tokens.color(tokens.fm.card['soft-fill']);
  const rule = (pt, color) => ({ type: 'solid', pt, color });

  // 열 사이 간격을 양쪽 셀이 반씩 나눠 가진다. 첫 열 왼쪽·끝 열 오른쪽은 0.
  // 오른쪽 정렬 열 바로 뒤에 왼쪽 정렬 열이 오면 글자가 맞붙으므로 그 경계만 두 배(DV-22).
  const boundary = (ci) => (aligns[ci] === 'right' && aligns[ci + 1] === 'left' ? 2 * gap : gap); // ci | ci+1 사이
  // 강조 열 · 강조 행은 옅은 면이 깔리므로 표 가장자리에서도 글과 면 끝을 띄운다 — 강조 행이 있으면 모든 행의 첫 · 끝 칸을
  // 같이 띄워 한 열의 글 시작선을 맞춘다(backlog #86)
  const strongRow = rowsIn.some((r) => r.strong);
  const edge = (ci) => (hiCols[ci] || strongRow ? gap / 2 : 0);
  // 가장자리 여백은 열 비율 밖에서 떼어 가장자리 열에 더한다 — 좁은 첫 · 끝 열(패턴 번호 등)의 글 자리가 그대로 남게
  const edgeW = (ci) => (ci === 0 ? edge(0) : 0) + (ci === cols.length - 1 ? edge(ci) : 0);
  const edgeSum = cols.reduce((a, _, ci) => a + edgeW(ci), 0);
  const colW = weights.map((w, ci) => ((box.w - edgeSum) * w) / sum + edgeW(ci));
  const cellPad = (ci) => [ci === 0 ? edge(ci) : boundary(ci - 1) / 2, ci === cols.length - 1 ? edge(ci) : boundary(ci) / 2];

  const measure = (text, style, w, ci, align) => {
    const [l, r] = cellPad(ci, align);
    const lay = layoutText(tokens, { role: style.role, weight: style.weight, color: style.color, paras: [text], w: Math.max(8, w - l - r) });
    if (lay.missing.length) issues.push(`글꼴에 없는 글자 ${lay.missing.join(' ')} — 다른 표기로 바꾸세요(AT-22)`);
    return lay;
  };

  const rows = [];
  const lays = []; // 칸마다 잰 글(미리보기가 줄바꿈을 그대로 쓴다)
  const rowHeights = [];
  // 머리 행
  {
    let h = 0;
    const row = [];
    lays.push(row);
    const cells = cols.map((c, ci) => {
      const hs = hiCols[ci] ? tokens.style(headRole, { weight: tokens.fm.weights.strong, color: 'ink' }) : head;
      const lay = measure(plainText(c.label), hs, colW[ci], ci, aligns[ci]); // 표 칸은 위첨자를 그리지 않는다(단위 줄로 모음) — 잴 때도 뺀다
      row.push(lay);
      h = Math.max(h, lay.height);
      const [l, r] = cellPad(ci, aligns[ci]);
      return {
        text: plainText(c.label),
        options: {
          fontFace: hs.face, fontSize: hs.size, color: hs.color, align: aligns[ci], valign: 'bottom', lang: 'ko-KR',
          margin: [IN(pad), IN(r), IN(pad), IN(l)],
          border: [none, none, rule(tokens.fm.stroke.rule, ink), none],
          lineSpacing: head.lineSpacing,
          ...(hiCols[ci] ? { fill: { color: soft } } : {}),
        },
      };
    });
    rows.push(cells);
    rowHeights.push(h + pad * 2);
  }
  // 본문 행
  rowsIn.forEach((r, ri) => {
    const rowStyle = r.strong ? tokens.style(cellRole, { weight: tokens.fm.weights.strong, leading: cellLead }) : body;
    const hiStyle = tokens.style(cellRole, { weight: tokens.fm.weights.strong, color: 'ink', leading: cellLead });
    let h = 0;
    const row = [];
    lays.push(row);
    const cells = cols.map((_, ci) => {
      const style = hiCols[ci] ? hiStyle : rowStyle;
      const raw = formatCell(r.cells[ci]);
      const m = raw.match(/\[\^([A-Za-z0-9_-]+)\]/g);
      if (m) refs.push(...m.map((x) => x.slice(2, -1)));
      const lay = measure(plainText(raw), style, colW[ci], ci, aligns[ci]);
      row.push(lay);
      h = Math.max(h, lay.height);
      const [l, rr] = cellPad(ci, aligns[ci]);
      return {
        text: plainText(raw),
        options: {
          fontFace: style.face, fontSize: style.size, color: style.color, align: aligns[ci], valign: 'middle', lang: 'ko-KR',
          margin: [IN(pad), IN(rr), IN(pad), IN(l)],
          border: [none, none, rule(tokens.fm.stroke.hairline, rowRule), none],
          lineSpacing: style.lineSpacing,
          ...(r.strong || hiCols[ci] ? { fill: { color: soft } } : {}),
        },
      };
    });
    rows.push(cells);
    rowHeights.push(h + pad * 2);
  });
  const height = rowHeights.reduce((a, b) => a + b, 0);
  return {
    rows,
    options: { x: IN(box.x), y: IN(box.y), w: IN(box.w), colW: colW.map(IN), rowH: rowHeights.map(IN), autoPage: false, objectName: id },
    height,
    baseHeight: height, // 글 높이대로의 높이(늘리기 전)
    rowHeights,
    cells: lays,
    colW,
    issues,
    refs,
  };
}
