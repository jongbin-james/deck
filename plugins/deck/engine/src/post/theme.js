// 색을 테마 색으로 잇는다 — PowerPoint의 「디자인 > 색」에서 강조색 하나를 바꾸면 강조 면 · 딸린 옅은 면 · 차트 강조가 함께 바뀐다.
//
// 값으로 찾아 바꾼다(pptxgenjs는 hex만 안전하게 쓴다): 강조색 → accent1, 강조색을 흰색에 섞은 색 → accent1 + 밝기,
// 제목 잉크 → tx1, 흰 면 → bg1, 장 바탕 → bg2. 회색(보조 글 · 선 · 차트 맥락)은 hex로 둔다 —
// 다른 색 묶음으로 바꿔도 맥락은 회색으로 남아야 강조가 산다.
import fs from 'node:fs';
import JSZip from 'jszip';

const PARTS = /^ppt\/(?:slides|slideLayouts|slideMasters|charts)\/[^/]+\.xml$/;
const rgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const hexOf = (v) => v.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();

function toHsl([r, g, b]) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, d / (1 - Math.abs(2 * l - 1)), l];
}
function fromHsl([h, s, l]) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h * 6) % 2) - 1));
  const m = l - c / 2;
  return [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(h * 6) % 6].map((v) => v + m);
}

/** 테마 색에 걸린 밝기 조정(lumMod · lumOff · satMod · shade · tint, 1/1000 %)을 계산한다. mods = [[이름, 값]] */
export function applyMods(hex, mods) {
  let v = rgb(hex);
  for (const [name, val] of mods) {
    const k = Number(val) / 100000;
    if (name === 'shade') { v = v.map((x) => x * k); continue; }
    if (name === 'tint') { v = v.map((x) => x * k + 1 - k); continue; }
    const c = toHsl(v);
    if (name === 'lumMod') c[2] *= k;
    else if (name === 'lumOff') c[2] += k;
    else if (name === 'satMod') c[1] *= k;
    else continue;
    v = fromHsl([c[0], Math.min(1, Math.max(0, c[1])), Math.min(1, Math.max(0, c[2]))]);
  }
  return hexOf(v);
}

const SLACK = 3 / 255; // 채널당 눈에 안 띄는 차이

/**
 * 색을 흰색에 t만큼 섞은 색(mixHex)을 테마 색의 조정값으로 — 어두운 색은 채도를 낮춰야 같은 색이 된다.
 * 낮추는 폭은 SLACK만큼 덜어 준다: 강조색을 밝은 색으로 바꿨을 때 옅은 면이 회색으로 죽지 않게
 */
export function mixMods(hex, t) {
  const v = rgb(hex);
  const [, , l] = toHsl(v);
  const chroma = t * (Math.max(...v) - Math.min(...v));
  const sat = l < 0.5 && l > 0 && chroma ? Math.min(1, (l / (1 - l)) * (1 + (2 * SLACK) / chroma)) : 1;
  const p = (v) => Math.round(v * 100000);
  return [...(sat < 1 ? [['satMod', p(sat)]] : []), ['lumMod', p(t)], ['lumOff', 100000 - p(t)]];
}

const near = (a, b) => rgb(a).every((v, i) => Math.abs(v - rgb(b)[i]) <= SLACK + 1.01 / 255);

/** 토큰 → { hex: { val, mods } }. 앞에 적은 쪽이 이긴다 */
export function themeMap(tokens) {
  const out = {};
  const put = (hex, val, mods = []) => { if (hex && !out[hex]) out[hex] = { val, mods }; };
  const c = (k) => tokens.color(k);
  const accent = c('accent');
  put(accent, 'accent1');
  put(c('ink'), 'tx1');
  const { lt1, lt2 } = tokens.themeColors('x').colors;
  put(lt1, 'bg1');
  for (const t of Object.values(tokens.tints)) {
    const mods = mixMods(accent, t.mix);
    if (near(applyMods(accent, mods), t.hex)) put(t.hex, 'accent1', mods); // 계산이 어긋나면 hex 그대로 둔다
  }
  if (c('bg') === lt2) put(lt2, 'bg2');
  return out;
}

/** XML 한 조각의 hex 색을 테마 색으로 */
export function linkXml(xml, map) {
  const open = (m) => `<a:schemeClr val="${m.val}">${m.mods.map(([k, v]) => `<a:${k} val="${v}"/>`).join('')}`;
  return xml.replace(/<a:srgbClr val="([0-9A-Fa-f]{6})"(?:\/>|>([\s\S]*?)<\/a:srgbClr>)/g, (all, hex, inner = '') => {
    const m = map[hex.toUpperCase()];
    if (!m) return all;
    return m.mods.length || inner ? `${open(m)}${inner}</a:schemeClr>` : `<a:schemeClr val="${m.val}"/>`;
  });
}

/** pptx 파일의 장 · 레이아웃 · 차트 색을 테마 색으로 잇는다(그 자리에서 고친다) */
export async function linkTheme(file, tokens) {
  const zip = await JSZip.loadAsync(fs.readFileSync(file), { createFolders: false });
  const map = themeMap(tokens);
  for (const name of Object.keys(zip.files)) {
    if (!PARTS.test(name)) continue;
    const xml = await zip.file(name).async('string');
    const next = linkXml(xml, map);
    if (next !== xml) zip.file(name, next, { createFolders: false });
  }
  fs.writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } }));
}

const ALIAS = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' };

/** 테마 파트 → { dk1: hex, … }. sysClr는 마지막으로 쓰인 값 */
export function readScheme(themeXml) {
  const body = (themeXml.match(/<a:clrScheme\b[\s\S]*?<\/a:clrScheme>/) || [''])[0];
  const out = {};
  for (const k of ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink']) {
    const m = body.match(new RegExp(`<a:${k}>([\\s\\S]*?)</a:${k}>`));
    const hex = m && (m[1].match(/srgbClr val="([0-9A-Fa-f]{6})"/) || m[1].match(/lastClr="([0-9A-Fa-f]{6})"/));
    if (hex) out[k] = hex[1].toUpperCase();
  }
  return out;
}

/** 테마 색을 다시 hex로 — 실제 쓰인 색을 셀 때와 시험에서 쓴다. clrMap = 마스터의 <p:clrMap>이 바꾼 이름(없으면 기본) */
export function resolveTheme(xml, scheme, clrMap = {}) {
  return xml.replace(/<a:schemeClr val="(\w+)"(?:\/>|>([\s\S]*?)<\/a:schemeClr>)/g, (all, name, inner = '') => {
    const base = scheme[clrMap[name] || ALIAS[name] || name];
    if (!base) return all;
    const mods = [...inner.matchAll(/<a:(\w+) val="(-?\d+)"\/>/g)].map((m) => [m[1], m[2]]);
    const rest = inner.replace(/<a:(?:lumMod|lumOff|satMod|shade|tint) val="-?\d+"\/>/g, '');
    const hex = applyMods(base, mods);
    return rest ? `<a:srgbClr val="${hex}">${rest}</a:srgbClr>` : `<a:srgbClr val="${hex}"/>`;
  });
}
