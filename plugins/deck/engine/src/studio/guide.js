// 사용법 덱 — 작업 화면 「내 덱」 맨 아래에 늘 보이는 보기 전용 예시 덱(배포판은 플러그인 폴더의 guide/).
// 사용자 프로젝트의 decks/에 넣지 않는다 — 넣으면 훅 · 명령이 사용자 덱으로 다룬다. 작업 화면 서버만 이 묶음을 따로 읽는다.
// 묶음 모양(node scripts/guide.mjs bundle이 만든다): guide.json { title, size, version, builtAt, studio, slides: [{ no, id, title }] } · png/slide-NN.png · guide.pptx · guide.pdf
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../tokens.js';
import { inside } from './allow.js';

export const GUIDE_SLUG = '@guide';
export const GUIDE_DIR = path.join(ROOT, 'guide');
const FILE_OK = /^(png\/slide-\d+\.png|guide\.(pptx|pdf))$/;
const pad = (n) => String(n).padStart(2, '0');

let memo = { key: '', value: null };
/** 묶음을 읽는다 — 없거나 깨졌으면 null(빌드 전 · 시험) */
export function loadGuide(dir = GUIDE_DIR) {
  const f = path.join(dir, 'guide.json');
  let key = '';
  try {
    key = `${f}:${fs.statSync(f).mtimeMs}`;
  } catch {
    return null;
  }
  if (memo.key === key) return memo.value;
  let value = null;
  try {
    const meta = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (meta?.title && Array.isArray(meta.slides) && meta.slides.length) value = { dir, meta };
  } catch {}
  memo = { key, value };
  return value;
}

const at = (g) => Date.parse(g.meta.builtAt) || 0;
const url = (g, rel, name) => `/api/file?p=${encodeURIComponent(`${GUIDE_SLUG}/${rel}`)}${name ? `&name=${encodeURIComponent(name)}` : `&v=${Math.round(at(g) / 1000)}`}`;
const img = (g, no) => (fs.existsSync(path.join(g.dir, 'png', `slide-${pad(no)}.png`)) ? url(g, `png/slide-${pad(no)}.png`) : '');

function files(g) {
  return ['pptx', 'pdf']
    .map((kind) => {
      const f = path.join(g.dir, `guide.${kind}`);
      if (!fs.existsSync(f)) return null;
      const name = `${g.meta.title}.${kind}`;
      return { kind, name, bytes: fs.statSync(f).size, url: url(g, `guide.${kind}`, name) };
    })
    .filter(Boolean);
}

/** 내 덱 카드 — 정렬과 상관없이 화면이 맨 아래에 둔다 */
export function guideCard(g) {
  const cover = img(g, 1);
  return { slug: GUIDE_SLUG, kind: 'guide', title: g.meta.title, size: g.meta.size || '16x9', status: 'done', line: '작업 화면 쓰는 법', updatedAt: new Date(at(g)).toISOString(), ...(cover ? { cover } : {}), files: files(g) };
}

/** 보기 화면의 덱 — 단계 표시는 없다(만드는 덱이 아니므로) */
export function guideDetail(g) {
  const frames = g.meta.slides.map((s) => {
    const src = img(g, s.no);
    return { no: s.no, id: s.id, title: s.title, state: src ? 'drawn' : 'titled', ...(src ? { img: src } : {}) };
  });
  return { slug: GUIDE_SLUG, kind: 'guide', title: g.meta.title, size: g.meta.size || '16x9', length: frames.length, stages: [], frames, memos: [] };
}

export const guideFinal = (g) => ({ version: g.meta.version || 'v1', files: files(g), folder: '', received: true });

/** /api/file의 p가 사용법 묶음 파일이면 그 경로, 아니면 null */
export function guideFile(g, p) {
  const rel = String(p || '').startsWith(`${GUIDE_SLUG}/`) ? String(p).slice(GUIDE_SLUG.length + 1) : null;
  if (!g || rel == null || !FILE_OK.test(rel) || rel.includes('..')) return null;
  const f = path.join(g.dir, rel);
  return fs.existsSync(f) && fs.statSync(f).isFile() && inside(g.dir, f) ? f : null;
}
