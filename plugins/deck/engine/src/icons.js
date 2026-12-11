// Lucide 아이콘 → PowerPoint 네이티브 사용자 도형(custGeom)의 점 목록.
// DESIGN.md §8 · DV-13: 아이콘은 Lucide만. 이미지(SVG)로 넣지 않고 선 도형으로 그린다 —
// PowerPoint에서 윤곽선 색·굵기를 바로 고칠 수 있고, PDF에서도 벡터로 남고, SVG 대체 PNG가 필요 없다.
//
// Lucide 원본은 24×24 상자, 채움 없음, 선 끝·꺾임 둥글게. 요소는 path · circle · rect · line · ellipse · polyline.
// - 호(A)와 단축 곡선(S·T)은 svgpath로 3차·2차 베지어로 바꾼다
// - 둥근 선 끝(cap="rnd")·꺾임(round)은 pptxgenjs가 못 적어 후처리(post/index.js patchIconStrokes)가 넣는다.
//   「M12 17h.01」 같은 점은 둥근 선 끝이 있어야 보인다
// - fill="currentColor"인 원은 모두 반지름 1 이하라 선(굵기 2)이 안을 다 덮는다 → 채움을 따로 그리지 않는다(icons.test.js가 확인)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import svgpath from 'svgpath';

const require = createRequire(import.meta.url);
const VIEW = 24;
let lib = null;

function load() {
  if (lib) return lib;
  const mainFile = require.resolve('lucide'); // …/lucide/dist/cjs/lucide.js
  const pkgDir = path.resolve(path.dirname(mainFile), '..', '..');
  const { icons } = require('lucide');
  const names = fs
    .readdirSync(path.join(pkgDir, 'dist', 'esm', 'icons'))
    .filter((f) => f.endsWith('.mjs'))
    .map((f) => f.slice(0, -4))
    .sort();
  const version = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')).version;
  lib = { icons, names, nameSet: new Set(names), version };
  return lib;
}

// lucide의 toPascalCase와 같은 규칙: arrow-down-0-1 → ArrowDown01
const pascal = (s) => s.replace(/[-_\s]+(\w)/g, (_, c) => c.toUpperCase()).replace(/^./, (c) => c.toUpperCase());

export function lucideVersion() {
  return load().version;
}

/** 이름(lucide.dev의 kebab 이름, 옛 이름 별칭 포함) → 아이콘 노드. 없으면 null */
export function resolveIcon(name) {
  if (typeof name !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) return null;
  const { icons, names, nameSet } = load();
  const node = icons[pascal(name)];
  if (!node) return null;
  if (nameSet.has(name)) return { name, node, alias: false, canonical: name };
  // 옛 이름(별칭)은 지금 이름과 같은 노드 객체를 가리킨다
  return { name, node, alias: true, canonical: names.find((x) => icons[pascal(x)] === node) || name };
}

function distance(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return d[b.length];
}

/** 없는 이름에 가까운 이름 최대 n개(부분 일치 우선, 다음은 편집 거리) */
export function suggestIcons(name, n = 3) {
  const q = String(name || '').toLowerCase();
  const { names } = load();
  const part = names.filter((x) => x.includes(q) || (x.length >= 4 && q.includes(x)));
  const near = names
    .map((x) => [x, distance(q, x)])
    .filter(([, dist]) => dist <= Math.max(2, Math.floor(q.length / 3)))
    .sort((a, b) => a[1] - b[1])
    .map(([x]) => x);
  return [...new Set([...part.sort((a, b) => a.length - b.length), ...near])].slice(0, n);
}

/** 검색어(공백으로 나눈 낱말이 모두 들어간 이름) */
export function searchIcons(query, limit = 60) {
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  const { names } = load();
  // 순위: 낱말(하이픈 사이) 전체 일치 → 낱말 앞부분 일치 → 그 밖의 부분 일치, 같으면 짧은 이름 먼저
  const rank = (x) => {
    const parts = x.split('-');
    return terms.reduce((sum, t) => sum + (parts.includes(t) ? 0 : parts.some((w) => w.startsWith(t)) ? 1 : 2), 0);
  };
  const hit = terms.length ? names.filter((x) => terms.every((t) => x.includes(t))) : names;
  const sorted = terms.length ? hit.map((x) => [x, rank(x)]).sort((a, b) => a[1] - b[1] || a[0].length - b[0].length).map(([x]) => x) : hit;
  return { total: hit.length, names: sorted.slice(0, limit) };
}

// ── SVG 요소 → 경로 문자열 ─────────────────────────────
const num = (v, d = 0) => (v == null || v === '' ? d : Number(v));

function elementPath(tag, a) {
  switch (tag) {
    case 'path':
      return a.d;
    case 'circle':
    case 'ellipse': {
      const cx = num(a.cx);
      const cy = num(a.cy);
      const rx = tag === 'circle' ? num(a.r) : num(a.rx);
      const ry = tag === 'circle' ? num(a.r) : num(a.ry);
      return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
    }
    case 'rect': {
      const x = num(a.x);
      const y = num(a.y);
      const w = num(a.width);
      const h = num(a.height);
      let rx = a.rx != null ? num(a.rx) : a.ry != null ? num(a.ry) : 0;
      let ry = a.ry != null ? num(a.ry) : rx;
      rx = Math.min(rx, w / 2);
      ry = Math.min(ry, h / 2);
      if (!rx || !ry) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      return [
        `M${x + rx} ${y}`, `H${x + w - rx}`, `A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}`,
        `V${y + h - ry}`, `A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}`,
        `H${x + rx}`, `A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}`,
        `V${y + ry}`, `A${rx} ${ry} 0 0 1 ${x + rx} ${y}`, 'Z',
      ].join('');
    }
    case 'line':
      return `M${num(a.x1)} ${num(a.y1)}L${num(a.x2)} ${num(a.y2)}`;
    case 'polyline':
    case 'polygon': {
      const p = String(a.points).trim().split(/[\s,]+/).map(Number);
      let d = `M${p[0]} ${p[1]}`;
      for (let i = 2; i + 1 < p.length; i += 2) d += `L${p[i]} ${p[i + 1]}`;
      return tag === 'polygon' ? `${d}Z` : d;
    }
    default:
      throw new Error(`Lucide 요소 ${tag}를 그릴 수 없습니다`);
  }
}

/**
 * SVG 경로 문자열 → pptxgenjs custGeom 점 목록. k = 경로 단위 → 인치 배율.
 * 호(A)·단축 곡선(S·T)은 svgpath로 베지어로 바꾼다. 아이콘과 도형 차트(깔때기 띠 · 생키 띠 · 벤 겹침)가 같이 쓴다.
 * 반환 [{ x, y, moveTo? } | { x, y, curve: { type: 'cubic'|'quadratic', … } } | { close: true }]
 */
export function pathPoints(d, k, label = '경로') {
  const P = (v) => Math.round(v * k * 1e6) / 1e6;
  const pts = [];
  const segs = svgpath(d).abs().unshort().unarc().segments;
  let cur = [0, 0];
  let start = [0, 0];
  for (const s of segs) {
    switch (s[0]) {
      case 'M':
        cur = [s[1], s[2]];
        start = cur;
        pts.push({ x: P(cur[0]), y: P(cur[1]), moveTo: true });
        break;
      case 'L':
        cur = [s[1], s[2]];
        pts.push({ x: P(cur[0]), y: P(cur[1]) });
        break;
      case 'H':
        cur = [s[1], cur[1]];
        pts.push({ x: P(cur[0]), y: P(cur[1]) });
        break;
      case 'V':
        cur = [cur[0], s[1]];
        pts.push({ x: P(cur[0]), y: P(cur[1]) });
        break;
      case 'C':
        cur = [s[5], s[6]];
        pts.push({ x: P(s[5]), y: P(s[6]), curve: { type: 'cubic', x1: P(s[1]), y1: P(s[2]), x2: P(s[3]), y2: P(s[4]) } });
        break;
      case 'Q':
        cur = [s[3], s[4]];
        pts.push({ x: P(s[3]), y: P(s[4]), curve: { type: 'quadratic', x1: P(s[1]), y1: P(s[2]) } });
        break;
      case 'Z':
        pts.push({ close: true });
        cur = start;
        break;
      default:
        throw new Error(`${label}: 처리하지 못한 경로 명령 ${s[0]}`);
    }
  }
  return pts;
}

/**
 * 아이콘 → pptxgenjs custGeom 점 목록(인치, 도형 왼쪽 위 기준). sizeIn = 한 변(인치)
 */
export function iconPoints(name, sizeIn) {
  const icon = resolveIcon(name);
  if (!icon) throw new Error(`Lucide에 없는 아이콘: ${name}`);
  const k = sizeIn / VIEW;
  return icon.node.flatMap(([tag, attrs]) => pathPoints(elementPath(tag, attrs), k, name));
}

/** 아이콘 → 24×24 상자 기준 SVG 경로 목록(미리보기) */
export function iconPaths(name) {
  const icon = resolveIcon(name);
  if (!icon) throw new Error(`Lucide에 없는 아이콘: ${name}`);
  return icon.node.map(([tag, attrs]) => elementPath(tag, attrs));
}

/**
 * 도식 단계의 아이콘 검사(DV-13) — 패턴(build)과 린트가 같이 쓴다.
 * 반환 { used: 아이콘을 쓰는가, problems: [문장] }
 */
export function checkStepIcons(steps = []) {
  const withIcon = steps.filter((st) => st && st.icon != null);
  const problems = [];
  if (!withIcon.length) return { used: false, problems };
  if (withIcon.length !== steps.length) {
    problems.push(`아이콘이 ${steps.length}단계 중 ${withIcon.length}단계에만 있습니다 — 모든 단계에 달거나 모두 뺍니다`);
  }
  for (const st of withIcon) {
    if (!resolveIcon(st.icon)) {
      const near = suggestIcons(st.icon);
      problems.push(`Lucide에 없는 아이콘 「${st.icon}」${near.length ? ` — 후보: ${near.join(', ')}` : ''} (찾기: bin/deck icons 검색어)`);
    }
  }
  const names = withIcon.map((st) => st.icon);
  const dup = names.filter((x, i) => names.indexOf(x) !== i);
  if (dup.length) problems.push(`같은 아이콘을 여러 단계에 씀: ${[...new Set(dup)].join(', ')} — 단계마다 다른 아이콘으로`);
  return { used: true, problems };
}
