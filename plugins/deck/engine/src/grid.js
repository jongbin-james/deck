// 격자: 960×540pt, 12단. 모든 좌표는 pt.
// 머리(섹션 라벨 · 제목 · 부제) · 본문 · 꼬리(출처·쪽번호) 영역을 토큰에서 계산한다.
// 라벨은 제목에 붙는다: 라벨 y = titleY − labelGap − 라벨 줄 높이(patterns/common.js header).
export function makeGrid(tokens) {
  const g = tokens.fm.grid;
  const W = tokens.fm.canvas.width;
  const H = tokens.fm.canvas.height;
  const mx = g['margin-x'];
  const pick = (v) => (v && typeof v === 'object' ? v[tokens.mode] : v);
  const span = (c0, n) => ({ x: mx + c0 * (g.column + g.gutter), w: n * g.column + (n - 1) * g.gutter });
  const contentTop = pick(g['content-top']);
  const contentLift = pick(g['content-lift']) || 0;
  const contentBottom = pick(g['content-bottom']);
  return {
    W,
    H,
    mx,
    cols: g.columns,
    col: g.column,
    gutter: g.gutter,
    span,
    contentX: mx,
    contentW: W - 2 * mx,
    labelGap: pick(g['label-gap']),
    titleY: pick(g['title-y']),
    titleW: span(0, g['title-cols']).w,
    leadGap: pick(g['lead-gap']),
    contentTop,
    contentLift,
    contentBottom,
    contentH: contentBottom - contentTop,
    footerY: pick(g['footer-y']),
    footerH: pick(g['footer-h']),
    /** 간격 단위로 반올림(4pt) */
    snap: (v) => Math.round(v / tokens.fm.spacing.base) * tokens.fm.spacing.base,
  };
}

/** 본문 시작선만 바꾼 격자 — 덱 단위 머리 모드(patterns/common.js deckContentTop · build.js compose) */
export function withContentTop(grid, top) {
  return { ...grid, contentTop: top, contentH: grid.contentBottom - top };
}

export const PT_PER_IN = 72;
export const inch = (pt) => Math.round((pt / PT_PER_IN) * 10000) / 10000;
