// PowerPoint가 없는 PC의 시안 그림 — 패턴이 계산한 요소(pt 좌표)를 장마다 SVG로 그린다.
// render.js와 같은 요소를 받으므로 배치 · 줄바꿈 · 색은 PPTX와 같고, 글자는 서체 윤곽을 그대로 그려 서체를 설치하지 않아도 보인다.
// 차트는 PowerPoint가 자동으로 정하는 자리(축 범위 · 플롯 여백)를 어림한 모양이다 — 합격 판정에는 쓰지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { loadFont } from '../fonts.js';
import { iconPaths } from '../icons.js';
import { toRuns } from '../text.js';
import { drawChart } from './charts.js';
import { storedView } from '../images.js';

const n2 = (v) => String(Math.round(v * 100) / 100);
const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const SUP = { scale: 2 / 3, rise: 0.3 }; // 위첨자 — baseline 30%
const FEATURES = { liga: false, calt: false, kern: false }; // measure.js textWidth와 같은 조건

/** 그림 한 장을 모으는 붓 — 글자 윤곽은 한 번만 넣고 되풀이해 쓴다 */
export class Canvas {
  constructor(tokens) {
    this.tokens = tokens;
    this.out = [];
    this.glyphs = new Map();
    this.faces = new Map(); // OOXML 서체 이름 → PostScript 이름
    for (const fam of Object.values(tokens.fonts.families)) for (const w of Object.values(fam.weights)) this.faces.set(w.ooxml, w.ps);
  }

  color(c) {
    return `#${this.tokens.color(c)}`;
  }

  push(s) {
    this.out.push(s);
  }

  /** 글 한 조각 → 폭(pt). draw가 아니면 재기만 한다 */
  glyphRun(str, { ps, size, tracking = 0 }, draw) {
    const font = loadFont(ps);
    const run = font.layout(str, FEATURES);
    const k = size / font.unitsPerEm;
    let x = 0;
    run.glyphs.forEach((g, i) => {
      const p = run.positions[i];
      if (draw) {
        const key = `${ps}:${g.id}`;
        if (!this.glyphs.has(key)) {
          const d = g.path.toSVG();
          this.glyphs.set(key, d ? { id: `g${this.glyphs.size}`, d } : null);
        }
        const ref = this.glyphs.get(key);
        if (ref) draw(`<use href="#${ref.id}" transform="translate(${n2(x + p.xOffset * k)} 0) scale(${Math.round(k * 1e5) / 1e5} ${-Math.round(k * 1e5) / 1e5})"/>`);
      }
      x += p.xAdvance * k + tracking;
    });
    return x;
  }

  width(str, style) {
    return this.glyphRun(str, style, null);
  }

  /** 한 줄 글: 기준선 왼쪽 끝 (x, y)에. anchor = left | center | right */
  line(str, x, y, style, anchor = 'left') {
    const parts = [];
    const w = this.glyphRun(str, style, (s) => parts.push(s));
    const at = anchor === 'right' ? x - w : anchor === 'center' ? x - w / 2 : x;
    this.push(`<g fill="#${style.color}" transform="translate(${n2(at)} ${n2(y)})">${parts.join('')}</g>`);
    return w;
  }

  /** 세로 가운데가 cy인 한 줄 글(차트 라벨) */
  label(str, x, cy, style, anchor = 'center') {
    return this.line(str, x, cy + style.size * 0.35, style, anchor);
  }

  svg(W, H, bg) {
    const defs = [...this.glyphs.values()].filter(Boolean).map((g) => `<path id="${g.id}" d="${g.d}"/>`).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n2(W)} ${n2(H)}" width="${n2(W * 2)}" height="${n2(H * 2)}"><defs>${defs}</defs><rect width="100%" height="100%" fill="${bg}"/>${this.out.join('\n')}</svg>\n`;
  }
}

// ── 글 ────────────────────────────────────────────────
/** pptxgenjs 조각(toRuns) → 문단마다 글자 하나씩: { ch, face, size, color, tracking, sup, opacity } */
function paragraphs(runs) {
  const paras = [[]];
  for (const r of runs) {
    const o = r.options;
    for (const ch of Array.from(r.text)) paras.at(-1).push({ ch, face: o.fontFace, size: o.fontSize, color: o.color, tracking: o.charSpacing || 0, sup: !!o.superscript, opacity: o.transparency ? 1 - o.transparency / 100 : 1 });
    if (o.breakLine) paras.push([]);
  }
  return paras;
}

/** 예측한 줄(글자만) 하나에 들어갈 글자 — 줄 사이 공백과 줄바꿈은 버리고, 줄 끝 위첨자는 그 줄에 붙인다 */
function takeLine(chars, from, line) {
  const want = Array.from(line).filter((c) => !/\s/.test(c)).length;
  const got = [];
  let seen = 0;
  let i = from;
  while (i < chars.length && (seen < want || chars[i].sup)) {
    const c = chars[i++];
    const space = !c.sup && /\s/.test(c.ch);
    if (space && !got.length) continue;
    got.push(c);
    if (!c.sup && !space) seen += 1;
  }
  while (got.length && !got.at(-1).sup && /\s/.test(got.at(-1).ch)) got.pop();
  return [got, i];
}

/** 모양이 같은 글자끼리 묶어 한 줄을 그린다 */
function drawLine(cv, chars, x, y, w, align) {
  const groups = [];
  for (const c of chars) {
    const key = [c.face, c.size, c.color, c.tracking, c.sup, c.opacity].join('|');
    if (groups.at(-1)?.key === key) groups.at(-1).text += c.ch;
    else groups.push({ ...c, key, text: c.ch });
  }
  for (const g of groups) {
    g.style = { ps: cv.faces.get(g.face), size: g.sup ? g.size * SUP.scale : g.size, tracking: g.tracking, color: g.color };
    g.w = cv.width(g.text, g.style);
  }
  const total = groups.reduce((a, g) => a + g.w, 0);
  let at = align === 'right' ? x + w - total : align === 'center' ? x + (w - total) / 2 : x;
  for (const g of groups) {
    if (g.opacity < 1) cv.push(`<g opacity="${n2(g.opacity)}">`);
    cv.line(g.text, at, g.sup ? y - g.size * SUP.rise : y, g.style);
    if (g.opacity < 1) cv.push('</g>');
    at += g.w;
  }
}

/** 잰 글 묶음(layoutText)을 상자 안에 — 줄바꿈은 엔진이 예측한 그대로 */
function drawText(cv, layout, box, { align, valign = 'top', balance, footnote } = {}) {
  const paras = paragraphs(toRuns(cv.tokens, layout, { align, balance, footnote }));
  let y = valign === 'bottom' ? box.y + box.h - layout.height : valign === 'middle' ? box.y + (box.h - layout.height) / 2 : box.y;
  layout.paras.forEach((p, i) => {
    y += p.gap || 0;
    let at = 0;
    for (const line of p.lines) {
      const [chars, next] = takeLine(paras[i] || [], at, line);
      at = next;
      if (chars.length) drawLine(cv, chars, box.x, y + baselineOf(p.style), box.w, p.align || align || 'left');
      y += p.style.lineSpacing;
    }
  });
}

// ── 도형 ──────────────────────────────────────────────
const strokeOf = (cv, l) => (l ? ` stroke="${cv.color(l.color)}" stroke-width="${n2(l.width)}"` : '');
const fillOf = (cv, f) => (f ? cv.color(f) : 'none');
function drawRect(cv, el, fill, line, radius) {
  const r = radius ? Math.min(radius, el.w / 2, el.h / 2) : 0;
  cv.push(`<rect x="${n2(el.x)}" y="${n2(el.y)}" width="${n2(el.w)}" height="${n2(el.h)}"${r ? ` rx="${n2(r)}"` : ''} fill="${fillOf(cv, fill)}"${el.alpha != null ? ` fill-opacity="${el.alpha / 100}"` : ''}${strokeOf(cv, line)}/>`);
}

const DASH = { dash: [4, 3], sysDash: [3, 1], sysDot: [1, 1], lgDash: [8, 3], dashDot: [4, 3, 1, 3], lgDashDot: [8, 3, 1, 3] };
/** 화살촉 — (x, y)에서 끝나고 방향은 rad. 길이를 돌려준다(선을 그만큼 줄인다) */
function arrow(cv, type, x, y, rad, color, width) {
  const len = 3 * Math.max(width, 1.5);
  const at = (d, s) => `${n2(x - d * Math.cos(rad) - s * Math.sin(rad))} ${n2(y - d * Math.sin(rad) + s * Math.cos(rad))}`;
  if (type === 'arrow') {
    cv.push(`<path d="M${at(len, len / 2)}L${n2(x)} ${n2(y)}L${at(len, -len / 2)}" fill="none" stroke="${color}" stroke-width="${n2(width)}"/>`);
    return 0;
  }
  cv.push(`<path d="M${n2(x)} ${n2(y)}L${at(len, len / 2)}L${at(len, -len / 2)}Z" fill="${color}"/>`);
  return len * 0.9;
}

function drawLineShape(cv, el) {
  const color = cv.color(el.color);
  const rad = Math.atan2(el.y2 - el.y1, el.x2 - el.x1);
  const a = el.head ? arrow(cv, el.head, el.x1, el.y1, rad + Math.PI, color, el.width) : 0;
  const b = el.tail ? arrow(cv, el.tail, el.x2, el.y2, rad, color, el.width) : 0;
  const dash = DASH[el.dash]?.map((v) => n2(v * el.width)).join(' ');
  cv.push(`<line x1="${n2(el.x1 + a * Math.cos(rad))}" y1="${n2(el.y1 + a * Math.sin(rad))}" x2="${n2(el.x2 - b * Math.cos(rad))}" y2="${n2(el.y2 - b * Math.sin(rad))}" stroke="${color}" stroke-width="${n2(el.width)}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`);
}

function drawArc(cv, el) {
  const color = cv.color(el.color);
  const [rx, ry, cx, cy] = [el.w / 2, el.h / 2, el.x + el.w / 2, el.y + el.h / 2];
  const pt = (deg) => [cx + rx * Math.cos((deg * Math.PI) / 180), cy + ry * Math.sin((deg * Math.PI) / 180)];
  const sweep = (((el.end - el.start) % 360) + 360) % 360 || 360;
  const tangent = (deg) => Math.atan2(ry * Math.cos((deg * Math.PI) / 180), -rx * Math.sin((deg * Math.PI) / 180));
  const [x0, y0] = pt(el.start);
  const [x1, y1] = pt(el.start + sweep);
  cv.push(`<path d="M${n2(x0)} ${n2(y0)}A${n2(rx)} ${n2(ry)} 0 ${sweep > 180 ? 1 : 0} 1 ${n2(x1)} ${n2(y1)}" fill="none" stroke="${color}" stroke-width="${n2(el.width)}"/>`);
  if (el.tail) arrow(cv, el.tail, x1, y1, tangent(el.start + sweep), color, el.width);
  if (el.head) arrow(cv, el.head, x0, y0, tangent(el.start) + Math.PI, color, el.width);
}

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
function drawImage(cv, el) {
  const v = storedView(el); // 회전 정보가 있는 사진: 저장 모양의 틀을 가운데 기준으로 돌린다(PPTX와 같게)
  const c = v.crop || { l: 0, r: 0, t: 0, b: 0 };
  const [fw, fh] = [v.w / (1 - c.l - c.r), v.h / (1 - c.t - c.b)];
  const data = `data:${MIME[path.extname(el.path).toLowerCase()] || 'image/png'};base64,${fs.readFileSync(el.path).toString('base64')}`;
  const svg = `<svg x="${n2(v.x)}" y="${n2(v.y)}" width="${n2(v.w)}" height="${n2(v.h)}" viewBox="${n2(fw * c.l)} ${n2(fh * c.t)} ${n2(v.w)} ${n2(v.h)}"><image href="${attr(data)}" width="${n2(fw)}" height="${n2(fh)}" preserveAspectRatio="none"/></svg>`;
  cv.push(v.rotate ? `<g transform="rotate(${v.rotate} ${n2(el.x + el.w / 2)} ${n2(el.y + el.h / 2)})">${svg}</g>` : svg);
}

// ── 표 ────────────────────────────────────────────────
function drawTable(cv, el) {
  const { rows, rowHeights, colW } = el.args;
  let y = el.y;
  rows.forEach((row, ri) => {
    const h = rowHeights[ri];
    let x = el.x;
    row.forEach((cell, ci) => {
      const o = cell.options;
      const [mt, mr, mb, ml] = o.margin.map((v) => v * 72);
      if (o.fill) cv.push(`<rect x="${n2(x)}" y="${n2(y)}" width="${n2(colW[ci])}" height="${n2(h)}" fill="#${o.fill.color}"/>`);
      const lay = el.args.cells[ri][ci];
      drawText(cv, lay, { x: x + ml, y: y + mt, w: colW[ci] - ml - mr, h: h - mt - mb }, { align: o.align, valign: o.valign });
      const b = o.border[2];
      if (b.type !== 'none') cv.push(`<line x1="${n2(x)}" y1="${n2(y + h)}" x2="${n2(x + colW[ci])}" y2="${n2(y + h)}" stroke="#${b.color}" stroke-width="${n2(b.pt)}"/>`);
      x += colW[ci];
    });
    y += h;
  });
}

/** 장 하나 → SVG 글. slide = { els, master, n } · footnote(사실 ID) → 번호|null */
export function slideSvg({ els, master, n }, { tokens, grid, footnote }) {
  const cv = new Canvas(tokens);
  const tpl = tokens.template?.roles?.[TPL_ROLE[master]] || null;
  if (tpl) templateBackdrop(cv, tokens.template, tpl, grid);
  for (const el of els) {
    switch (el.kind) {
      case 'text': {
        if (el.shape) drawRect(cv, el, el.shape.fill, el.shape.line, el.shape.radius);
        const [l, r, b, t] = Array.isArray(el.inset) ? el.inset : Array(4).fill(el.inset || 0); // pptxgenjs 여백 차례: 왼 · 오른 · 아래 · 위
        drawText(cv, el.layout, { x: el.x + l, y: el.y + t, w: el.w - l - r, h: el.h - t - b }, { align: el.align, valign: el.valign, balance: el.balance, footnote });
        break;
      }
      case 'rect':
        drawRect(cv, el, el.fill, el.line, el.radius);
        break;
      case 'ellipse':
        cv.push(`<ellipse cx="${n2(el.x + el.w / 2)}" cy="${n2(el.y + el.h / 2)}" rx="${n2(el.w / 2)}" ry="${n2(el.h / 2)}" fill="${fillOf(cv, el.fill)}"${strokeOf(cv, el.line)}/>`);
        break;
      case 'line':
        drawLineShape(cv, el);
        break;
      case 'arc':
        drawArc(cv, el);
        break;
      case 'chart':
        drawChart(cv, el);
        break;
      case 'table':
        drawTable(cv, el);
        break;
      case 'icon': {
        const k = el.w / 24;
        cv.push(`<g transform="translate(${n2(el.x)} ${n2(el.y)}) scale(${Math.round(k * 1e4) / 1e4})" fill="none" stroke="${cv.color(el.color)}" stroke-width="${n2(el.stroke / k)}" stroke-linecap="round" stroke-linejoin="round">${iconPaths(el.name).map((d) => `<path d="${d}"/>`).join('')}</g>`);
        break;
      }
      case 'path':
        cv.push(`<path transform="translate(${n2(el.x)} ${n2(el.y)})" d="${attr(el.d)}" fill="${fillOf(cv, el.fill)}"${strokeOf(cv, el.line)}/>`);
        break;
      case 'image':
        drawImage(cv, el);
        break;
      default:
        throw new Error(`알 수 없는 요소 종류: ${el.kind}`);
    }
  }
  if (master === 'CONTENT') {
    const st = tokens.style('source');
    // 쪽 번호 — 마스터에 있는 칸. 회사 양식이면 양식의 쪽 번호 자리에(없으면 그리지 않는다)
    const nb = tpl?.number?.box;
    if (nb) cv.line(String(n), nb[0] + nb[2] - 4, nb[1] + (nb[3] - st.lineSpacing) / 2 + baselineOf(st), st, 'right');
    else if (!tpl) cv.line(String(n), grid.right, grid.footerY + grid.footerH - st.lineSpacing + baselineOf(st), st, 'right');
  }
  return cv.svg(grid.W, grid.H, tpl ? `#${tpl.bg || 'FFFFFF'}` : cv.color(master === 'FRAME_DARK' ? 'dark-bg' : 'bg'));
}

/** 마스터 이름 → 회사 양식 역할 */
const TPL_ROLE = { CONTENT: 'content', TPL_COVER: 'cover', TPL_SECTION: 'section', TPL_CLOSING: 'closing' };

/** 회사 양식의 바탕(그림 · 색 도형 · 선 · 로고)을 어림으로 깐다 — 보기용. 실제 모양은 PowerPoint가 양식의 레이아웃으로 그린다 */
function templateBackdrop(cv, template, role, grid) {
  const dir = path.dirname(path.dirname(template.file)); // …/brand/template.yaml → 덱 폴더
  const img = (rel, [x, y, w, h], fit) => {
    const file = path.join(dir, rel);
    if (!fs.existsSync(file)) return;
    const data = `data:${MIME[path.extname(file).toLowerCase()] || 'image/png'};base64,${fs.readFileSync(file).toString('base64')}`;
    cv.push(`<image href="${attr(data)}" x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" preserveAspectRatio="${fit}"/>`);
  };
  if (role.bgFile) img(role.bgFile, [0, 0, grid.W, grid.H], 'xMidYMid slice');
  for (const d of role.decor || []) {
    const [x, y, w, h] = d.box;
    if (d.file) img(d.file, d.box, 'none');
    else if (d.kind === 'line' || (d.stroke && (w < 1 || h < 1))) cv.push(`<line x1="${n2(x)}" y1="${n2(y)}" x2="${n2(x + w)}" y2="${n2(y + h)}" stroke="#${d.stroke || 'BBBBBB'}" stroke-width="${n2(d.strokeW || 0.75)}"/>`);
    else if (d.fill) cv.push(`<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" fill="#${d.fill}"/>`);
  }
}

/** 줄 위에서 기준선까지 — 행간을 고정한 줄에서 PowerPoint는 남는 높이를 글자 위아래로 반씩 나눈다(실제 그림과 맞춰 본 값) */
export function baselineOf(style) {
  const f = loadFont(style.ps);
  const [up, down] = [f.ascent, -f.descent].map((v) => (v / f.unitsPerEm) * style.size);
  return up + (style.lineSpacing - up - down) / 2;
}

/** 장마다 slide-NN.svg로 쓴다 — 지난 그림은 지운다. 반환: 파일 목록 */
export function writePreviews(scene, outDir) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  return scene.slides.map((s, i) => {
    const file = path.join(outDir, `slide-${String(i + 1).padStart(2, '0')}.svg`);
    fs.writeFileSync(file, slideSvg({ els: s.els, master: s.master, n: i + 1 }, { tokens: scene.tokens, grid: scene.grid, footnote: (id) => s.foot.ref(id) }));
    return file;
  });
}
