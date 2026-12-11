// 회사 PPTX에서 모습 재료 뽑기 — 색 · 제목 서체 · 로고 후보 · 사이즈. 원본은 읽기만 하고, 레이아웃은 가져오지 않는다.
// 색은 테마에 적힌 것보다 실제로 칠한 것을 앞에 둔다(테마가 Office 기본값 그대로인 파일이 많다).
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { logoContrast } from './png.js';
import { readScheme, resolveTheme } from './post/theme.js';

const MAX_PART = 30 * 1024 * 1024; // 압축을 푼 XML · 그림 하나의 상한 — 부풀린 압축 파일 막기
const MAX_PARTS = 4000;
const OFFICE = new Set(['4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '156082', 'E97132', '196B24', '0F9ED5', 'A02B93', '4EA72E', '4F81BD', 'C0504D', '9BBB59', '8064A2', '4BACC6', 'F79646']);
const IMG = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
const GENERIC = /^(\+m[jn]|arial|calibri|aptos|cambria|times|맑은 고딕|malgun|굴림|gulim|돋움|dotum|바탕|batang|궁서|symbol|wingdings|helvetica|segoe|tahoma|verdana)/i;

const attr = (s, k) => (s.match(new RegExp(`\\b${k}="([^"]*)"`)) || [])[1];
const decode = (s) => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const rgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** 색이 있는가 — 회색 · 거의 흰 · 거의 검은 색은 강조색 후보가 아니다 */
function isVivid(hex) {
  const v = rgb(hex);
  const [max, min] = [Math.max(...v), Math.min(...v)];
  return max - min >= 48 && min < 215 && max > 60;
}
const isClose = (a, b) => rgb(a).reduce((n, v, i) => n + Math.abs(v - rgb(b)[i]), 0) < 48;

async function open(input) {
  let zip;
  try {
    zip = await JSZip.loadAsync(Buffer.isBuffer(input) ? input : fs.readFileSync(input));
  } catch {
    throw new Error('PPTX 파일을 읽지 못했습니다 — 암호가 걸렸거나 옛 형식(.ppt)이면 PowerPoint에서 .pptx로 다시 저장합니다');
  }
  if (!zip.file('ppt/presentation.xml') || Object.keys(zip.files).length > MAX_PARTS) throw new Error('PowerPoint 파일(.pptx)이 아닙니다');
  const size = (f) => f?._data?.uncompressedSize ?? 0;
  const bytes = async (name) => {
    const f = zip.file(name);
    if (!f || size(f) > MAX_PART) return null;
    const b = await f.async('nodebuffer');
    return b.length > MAX_PART ? null : b;
  };
  const text = async (name) => (await bytes(name))?.toString('utf8') ?? '';
  /** 이 파트가 가리키는 다른 파트 — { rId: 경로 } */
  const rels = async (name) => {
    const xml = await text(path.posix.join(path.posix.dirname(name), '_rels', `${path.posix.basename(name)}.rels`));
    const out = {};
    for (const m of xml.matchAll(/<Relationship\b[^>]*>/g)) {
      const target = attr(m[0], 'Target');
      if (!target || attr(m[0], 'TargetMode') === 'External') continue;
      out[attr(m[0], 'Id')] = target.startsWith('/') ? target.slice(1) : path.posix.normalize(path.posix.join(path.posix.dirname(name), target));
    }
    return out;
  };
  return { text, bytes, rels };
}

/** 그림 크기(px) — PNG · JPG 머리만 읽는다 */
function pixels(buf, ext) {
  if (ext === '.png') return buf.length > 24 && buf.readUInt32BE(12) === 0x49484452 ? [buf.readUInt32BE(16), buf.readUInt32BE(20)] : null;
  for (let i = 2; i + 9 < buf.length && buf[i] === 0xff; ) {
    const [m, len] = [buf[i + 1], buf.readUInt16BE(i + 2)];
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)];
    i += 2 + len;
  }
  return null;
}

/**
 * input = 파일 경로 또는 Buffer → {
 *   size: '16x9' | '4x3' | 'a4', slides: 장 수,
 *   colors: [{ hex, uses, from: 'used' | 'theme' }] 많이 쓴 차례 · 4개까지,
 *   font: 제목 서체 이름 | '',
 *   logos: [{ name, type, width, height, isLight(어두운 바탕용), data(Buffer) }] 4개까지,
 * }
 */
export async function extractBrand(input) {
  const { text, bytes, rels } = await open(input);
  const pres = await text('ppt/presentation.xml');
  const links = await rels('ppt/presentation.xml');
  const dims = pres.match(/<p:sldSz\b[^>]*>/)?.[0] || '';
  const [W, H] = [Number(attr(dims, 'cx')) || 12192000, Number(attr(dims, 'cy')) || 6858000];
  const size = [['16x9', 16 / 9], ['4x3', 4 / 3], ['a4', 297 / 210]].sort((a, b) => Math.abs(a[1] - W / H) - Math.abs(b[1] - W / H))[0][0];
  const ids = (tag) => [...pres.matchAll(new RegExp(`<p:${tag}\\b[^>]*>`, 'g'))].map((m) => links[attr(m[0], 'r:id')]).filter(Boolean);
  const slides = ids('sldId');

  const masters = new Map(); // 마스터마다 테마 색 · 색 이름표
  const master = async (name) => {
    if (!masters.has(name)) {
      const xml = await text(name);
      const r = await rels(name);
      const theme = await text(Object.values(r).find((x) => /\/theme\/theme\d*\.xml$/.test(x)) || '');
      const map = Object.fromEntries([...(xml.match(/<p:clrMap\b[^>]*>/)?.[0] || '').matchAll(/(\w+)="(\w+)"/g)].map((m) => [m[1], m[2]]));
      masters.set(name, { name, xml, scheme: readScheme(theme), map, fonts: theme.match(/<a:majorFont>[\s\S]*?<\/a:majorFont>/)?.[0] || '', theme });
    }
    return masters.get(name);
  };

  const uses = new Map();
  const fonts = new Map();
  const pics = new Map();
  const count = (map, key, n = 1) => map.set(key, (map.get(key) || 0) + n);
  const look = async (name, m, role) => {
    const xml = resolveTheme(await text(name), m.scheme, m.map);
    // 색: 면 넓이로 무게를 준다 — 글자색 · 선은 1, 넓은 면은 최대 6
    for (const sp of xml.match(/<p:(?:sp|cxnSp|graphicFrame|pic)\b[\s\S]*?<\/p:(?:sp|cxnSp|graphicFrame|pic)>/g) || []) {
      const ext = sp.match(/<a:ext\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
      const area = ext ? Math.min(1, (Number(ext[1]) * Number(ext[2])) / (W * H)) : 0;
      const fill = sp.match(/<p:spPr\b[\s\S]*?<\/p:spPr>/)?.[0].replace(/<a:ln\b[\s\S]*?<\/a:ln>/g, '').match(/<a:solidFill><a:srgbClr val="([0-9A-Fa-f]{6})"/)?.[1];
      for (const c of sp.matchAll(/<a:srgbClr val="([0-9A-Fa-f]{6})"/g)) count(uses, c[1].toUpperCase());
      if (fill) count(uses, fill.toUpperCase(), 1 + 5 * Math.sqrt(area));
      for (const f of sp.matchAll(/<a:(?:latin|ea)\b[^>]*typeface="([^"]+)"/g)) count(fonts, decode(f[1]), /type="(?:title|ctrTitle)"/.test(sp) ? 5 : 1);
    }
    const bg = xml.match(/<p:bg>[\s\S]*?<a:srgbClr val="([0-9A-Fa-f]{6})"/)?.[1];
    if (bg) count(uses, bg.toUpperCase(), 4);
    // 로고: 되풀이되거나 표지 · 마스터에 있는 작은 그림
    const r = await rels(name);
    for (const p of xml.match(/<p:pic\b[\s\S]*?<\/p:pic>/g) || []) {
      const file = r[p.match(/<a:blip\b[^>]*r:embed="([^"]+)"/)?.[1]];
      const ext = p.match(/<a:ext\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
      if (!file || !IMG[path.posix.extname(file).toLowerCase()]) continue;
      const area = ext ? (Number(ext[1]) * Number(ext[2])) / (W * H) : 0.02;
      if (area > 0.12) continue;
      const words = `${decode(attr(p, 'name'))} ${decode(attr(p, 'descr'))}`;
      const it = pics.get(file) || { score: 0, seen: 0 };
      it.seen += 1;
      it.score += { master: 6, cover: 4, last: 2, body: 0.5 }[role] + (/logo|로고|\bCI\b|\bBI\b|symbol|심볼/i.test(words) && it.seen === 1 ? 5 : 0);
      pics.set(file, it);
    }
  };

  const layouts = new Set();
  for (const [i, s] of slides.slice(0, 120).entries()) {
    const layout = Object.values(await rels(s)).find((x) => x.includes('/slideLayouts/'));
    const m = await master(Object.values(layout ? await rels(layout) : {}).find((x) => x.includes('/slideMasters/')) || ids('sldMasterId')[0] || '');
    await look(s, m, i === 0 ? 'cover' : i === slides.length - 1 ? 'last' : 'body');
    if (layout && !layouts.has(layout)) {
      layouts.add(layout);
      await look(layout, m, 'master');
    }
  }
  if (!masters.size && ids('sldMasterId')[0]) await master(ids('sldMasterId')[0]);
  for (const m of [...masters.values()]) if (m.xml) await look(m.name, m, 'master');

  const colors = [];
  const push = (hex, n, from) => {
    const same = colors.find((c) => isClose(c.hex, hex));
    if (same) same.uses += n;
    else colors.push({ hex, uses: n, from });
  };
  for (const [hex, n] of [...uses].sort((a, b) => b[1] - a[1])) if (isVivid(hex)) push(hex, n, 'used');
  colors.sort((a, b) => b.uses - a.uses);
  const first = [...masters.values()][0];
  for (const k of ['accent1', 'accent2', 'dk2']) {
    const hex = first?.scheme[k];
    if (hex && isVivid(hex) && !OFFICE.has(hex)) push(hex, 0, 'theme');
  }

  const themeFont = [...(first?.fonts || '').matchAll(/<a:(?:ea|latin)\b[^>]*typeface="([^"]+)"/g)].map((m) => decode(m[1])).concat([...(first?.fonts || '').matchAll(/script="Hang" typeface="([^"]+)"/g)].map((m) => decode(m[1])));
  const font = [...fonts].sort((a, b) => b[1] - a[1]).map((x) => x[0]).concat(themeFont).find((f) => !GENERIC.test(f)) || '';

  const logos = [];
  for (const [file, it] of [...pics].sort((a, b) => b[1].score - a[1].score)) {
    if (logos.length === 4 || it.score < 2) break;
    const data = await bytes(file);
    const px = data && pixels(data, path.posix.extname(file).toLowerCase());
    if (!px || Math.min(...px) < 24 || logos.some((l) => l.data.equals(data))) continue;
    logos.push({ name: path.posix.basename(file), type: IMG[path.posix.extname(file).toLowerCase()], width: px[0], height: px[1], isLight: (logoContrast(data, 'FFFFFF') ?? 99) < 1.6, data });
  }
  return { size, slides: slides.length, colors: colors.slice(0, 4).map((c) => ({ ...c, uses: Math.round(c.uses) })), font, logos };
}
