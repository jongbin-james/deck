// 새 덱 화면의 모습 칸 — 예시 그림과 회사 PPTX에서 찾은 것.
// 예시 그림은 같은 장을 고른 모습 · 포인트 컬러 · 사이즈로 엔진이 그대로 그린다(값을 화면에 옮겨 적지 않는다).
import fs from 'node:fs';
import path from 'node:path';
import * as yaml from 'js-yaml';
import { extractBrand } from '../brand.js';
import { compose } from '../build.js';
import { titleFont } from '../fonts.js';
import { slideSvg } from '../preview/svg.js';
import { LOOKS, ROOT, SIZES } from '../tokens.js';

const FILE = path.join(ROOT, 'templates', 'look-sample.yaml');
const PAGES = { cover: 0, body: 1 };
let sample = null;

/** { look, accent(hex 또는 빈 값), size, page: cover | body, title } → SVG 글. 모르는 값은 기본으로 */
export function lookSvg({ look, accent, size, page, title } = {}) {
  sample ||= yaml.load(fs.readFileSync(FILE, 'utf8'));
  const at = PAGES[page] ?? PAGES.body;
  const draw = (name) => {
    const data = structuredClone(sample);
    data.deck.look = LOOKS.includes(look) ? look : 'base';
    data.deck.size = SIZES.includes(size) ? size : '16x9';
    if (/^#?[0-9A-Fa-f]{6}$/.test(accent || '')) data.deck.accent = String(accent).replace('#', '');
    data.slides = [data.slides[at]];
    if (name && page === 'cover') data.slides[0].title = name;
    const scene = compose({ deckDir: ROOT, data });
    if (scene.errors.length) throw new Error(scene.errors[0]);
    const b = scene.slides[0];
    return slideSvg({ els: b.els, master: b.master, n: at + 1 }, { tokens: scene.tokens, grid: scene.grid, footnote: () => null });
  };
  const name = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  try {
    return draw(name);
  } catch (e) {
    if (!name) throw e;
    return draw(''); // 서체에 없는 글자가 든 제목 — 예시 제목으로
  }
}

/** 회사 PPTX(Buffer)에서 찾은 색 · 제목 서체 · 로고 후보 — 화면이 바로 쓰는 모양 */
export async function brandView(data) {
  const b = await extractBrand(data);
  const own = b.font && !/^pretendard/i.test(b.font) ? titleFont(b.font) : null; // 기본 서체면 바꿀 것이 없다
  return {
    size: b.size,
    colors: b.colors.map((c) => `#${c.hex}`),
    font: own ? { name: own.name, ok: own.ok, why: own.why || '' } : null,
    logos: b.logos.map((l, i) => ({ name: `logo-${i + 1}${path.extname(l.name).toLowerCase()}`, width: l.width, height: l.height, isLight: l.isLight, url: `data:${l.type};base64,${l.data.toString('base64')}` })),
  };
}
