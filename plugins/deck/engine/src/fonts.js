// 서체 레지스트리 — 패밀리·굵기 → OOXML 서체명 · PostScript 이름 · 설치 파일
//
// PowerPoint(Office)는 한 패밀리에 4스타일(Regular·Bold·Italic·BoldItalic)만 묶는다.
// 그래서 Pretendard Medium·SemiBold는 각각 별도 패밀리 이름으로 적어야 한다.
// 굵게(b="1")는 쓰지 않는다 — 600을 원했는데 700이나 가짜 굵게가 나온다.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as fontkit from 'fontkit';

/** 함께 넣은 서체(Pretendard 4굵기, OFL) — 설치하지 않은 PC에서도 글자 폭을 재고 미리보기를 그린다. 출처 · 해시: assets/fonts/SOURCE.md */
export const BUNDLED_FONTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'fonts');

const fileCache = new Map();
const fontCache = new Map();

/** 서체 폴더(fc-list가 없을 때 직접 찾는 곳) — Mac · Windows · Linux */
export function fontDirs() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const win = process.env.WINDIR || 'C:\\Windows';
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    return [path.join(win, 'Fonts'), path.join(local, 'Microsoft', 'Windows', 'Fonts')];
  }
  if (process.platform === 'darwin') return [path.join(home, 'Library', 'Fonts'), '/Library/Fonts', '/System/Library/Fonts', '/System/Library/Fonts/Supplemental'];
  return [path.join(home, '.local', 'share', 'fonts'), path.join(home, '.fonts'), '/usr/local/share/fonts', '/usr/share/fonts'];
}

function listFontFiles(dirs) {
  const out = [];
  const walk = (d, depth) => {
    let ents = [];
    try {
      ents = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && depth < 3) walk(p, depth + 1);
      else if (/\.(otf|ttf|ttc|otc)$/i.test(e.name)) out.push(p);
    }
  };
  for (const d of dirs) walk(d, 0);
  return out;
}

const psOf = (file) => {
  try {
    const f = fontkit.openSync(file);
    return f.fonts ? f.fonts.map((x) => x.postscriptName) : [f.postscriptName];
  } catch {
    return [];
  }
};

/** 서체 폴더를 직접 훑어 PostScript 이름에 맞는 파일 — 파일 이름이 패밀리 이름을 담은 것부터. all이 아니면 거기까지만 본다(나머지를 다 열면 몇 초 걸린다) */
export function scanFontFile(postscriptName, dirs = fontDirs(), { all = true } = {}) {
  const files = listFontFiles(dirs);
  const key = postscriptName.split('-')[0].toLowerCase().replace(/[^a-z0-9]/g, '');
  const likely = files.filter((f) => path.basename(f).toLowerCase().replace(/[^a-z0-9]/g, '').includes(key));
  for (const group of [likely, all ? files.filter((f) => !likely.includes(f)) : []]) {
    for (const f of group) if (psOf(f).includes(postscriptName)) return f;
  }
  return null;
}

/**
 * PostScript 이름 → 그 서체의 패밀리 이름들(모든 언어 — 「맑은 고딕」 · Malgun Gothic). 못 찾으면 빈 배열.
 * 회사 양식의 글(쪽번호 · 바닥글)이 PDF에 남긴 서체가 양식이 정한 서체인지 알아볼 때 쓴다(check.js)
 */
export function familyNamesOf(postscriptName, extraDirs = []) {
  const file = installedFontFile(postscriptName) || (extraDirs.length ? scanFontFile(postscriptName, extraDirs, { all: false }) : null);
  if (!file) return [];
  try {
    const f = fontkit.openSync(file);
    const faces = f.fonts || [f];
    const x = faces.find((y) => y.postscriptName === postscriptName) || faces[0];
    const rec = x.name?.records || {};
    return [...new Set([...Object.values(rec.fontFamily || {}), ...Object.values(rec.preferredFamily || {}), x.familyName].filter(Boolean))];
  } catch {
    return [];
  }
}

/** 설치된 서체 파일 — fc-list가 있으면 그것으로, 없으면(Windows 등) 서체 폴더를 훑는다. 없으면 null. */
export function installedFontFile(postscriptName) {
  if (fileCache.has(postscriptName)) return fileCache.get(postscriptName);
  let file = null;
  // 시험용: 서체가 하나도 설치되지 않은 PC처럼 — 동봉본만 쓴다
  if (!process.env.DECK_NO_INSTALLED_FONTS) {
    let out = null;
    try {
      out = execFileSync('fc-list', [`:postscriptname=${postscriptName}`, 'file'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      out = null;
    }
    file = out == null ? null : out.split('\n').map((s) => s.trim().replace(/:$/, '')).find(Boolean) || null;
    if (!file) file = scanFontFile(postscriptName, fontDirs(), { all: !bundledFontFile(postscriptName) });
  }
  fileCache.set(postscriptName, file);
  return file;
}

/** 동봉한 서체 파일 — 없으면 null */
export const bundledFontFile = (postscriptName) => {
  const f = path.join(BUNDLED_FONTS, `${postscriptName}.otf`);
  return fs.existsSync(f) ? f : null;
};

/** 글자 폭을 잴 서체 파일 — 설치본, 없으면 동봉본. 둘 다 없으면 null */
export const resolveFontFile = (postscriptName) => installedFontFile(postscriptName) || bundledFontFile(postscriptName);

/** 「설치 안 됨」으로 기억한 것을 잊는다 — 작업 화면을 켜 둔 채 서체를 설치했을 때 */
export function recheckFonts() {
  for (const [k, v] of fileCache) if (!v) fileCache.delete(k);
}

/** 디자인 값에 적힌 본문 · 제목 서체 가운데 이 PC에 설치되지 않은 것 — [{ label, ps, bundled }]. PowerPoint는 설치된 서체만 쓴다 */
export function missingFonts(fonts) {
  const ids = [...new Set([fonts.text, fonts.display])];
  return ids.flatMap((id) => Object.values(fonts.families[id]?.weights || {}).map((w) => ({ label: fonts.families[id].label, ps: w.ps, bundled: !!bundledFontFile(w.ps) }))).filter((w) => !installedFontFile(w.ps));
}

/** fontkit 글꼴 객체. TTC면 PostScript 이름이 맞는 것을 고른다. */
export function loadFont(postscriptName) {
  if (fontCache.has(postscriptName)) return fontCache.get(postscriptName);
  const file = resolveFontFile(postscriptName);
  if (!file) {
    throw new Error(`글꼴을 찾지 못했습니다: ${postscriptName} — 설치 여부를 확인하세요(deck doctor). 서체 폴더: ${fontDirs().join(' · ')}.`);
  }
  let font = fontkit.openSync(file);
  if (font.fonts) {
    font = font.fonts.find((f) => f.postscriptName === postscriptName) || font.fonts[0];
  }
  fontCache.set(postscriptName, font);
  return font;
}

// ── 이름으로 찾는 제목 서체(회사 PPTX · 브리프 display_font) ──
const base = (name) => name.replace(/\s*(?:thin|extra ?light|ultra ?light|light|regular|medium|demi ?bold|semi ?bold|bold|extra ?bold|heavy|black|\d{3})$/i, '').trim();
const BARRED = /^(sf ?pro|apple sd gothic)/i; // DS-25 — 다른 PC에서 바뀌거나 라이선스가 막힌 서체
const norm = (s) => String(s || '').toLowerCase().replace(/[\s_-]/g, '');

/** 이 서체의 파일들 — fc-list가 있으면 그것으로, 없으면 서체 폴더에서 이름이 닮은 파일 */
function fontFiles(name) {
  try {
    return execFileSync('fc-list', ['--format', '%{file}\t%{family}\n'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 32 * 1024 * 1024 })
      .split('\n').map((l) => l.split('\t')).filter(([, fam]) => fam && fam.split(',').some((f) => norm(f).startsWith(norm(name)))).map(([f]) => f);
  } catch {
    const out = [];
    for (const d of fontDirs()) {
      let names = [];
      try { names = fs.readdirSync(d); } catch { /* 없는 폴더 */ }
      for (const n of names) if (/\.(otf|ttf)$/i.test(n) && norm(n).startsWith(norm(name))) out.push(path.join(d, n));
    }
    return out;
  }
}

/**
 * 서체 이름 → 제목 서체로 쓸 수 있는지와 deck.yaml에 적을 패밀리 정의(DESIGN.md §3.4).
 * PowerPoint는 굵기마다 다른 패밀리 이름으로 부르므로, 600에 해당하는 굵기가 자기 이름을 가진 것만 쓴다.
 * 반환: { name, ok, why?, id, family: { label, license, weights } }
 */
export function titleFont(name, { files = fontFiles(base(name)) } = {}) {
  const label = base(name);
  const faces = {};
  for (const file of files) {
    let f;
    try { f = fontkit.openSync(file); } catch { continue; }
    for (const x of f.fonts || [f]) {
      const fam = x.getName?.('fontFamily') || x.familyName;
      const sub = x.getName?.('fontSubfamily') || x.subfamilyName || '';
      const w = x['OS/2']?.usWeightClass;
      if (!/^regular$/i.test(sub) || !w || norm(base(fam)) !== norm(label)) continue; // Bold · Italic 칸은 이름으로 부를 수 없고, 가변 서체(… Variable)는 PowerPoint가 굵기를 못 고른다
      faces[w] ||= { ooxml: fam, ps: x.postscriptName };
    }
  }
  const id = norm(label).replace(/[^a-z0-9]/g, '') || 'brand';
  if (BARRED.test(label)) return { name: label, ok: false, id, why: '애플 기기에만 있는 서체라 다른 PC에서 바뀝니다' };
  if (!Object.keys(faces).length) return { name: label, ok: false, id, why: '이 PC에 설치되어 있지 않습니다' };
  if (!faces[600]) return { name: label, ok: false, id, why: '세미볼드(600) 굵기가 따로 없어 제목 굵기를 맞출 수 없습니다' };
  const pick = (w) => faces[w] || faces[[400, 500, 600].sort((a, b) => Math.abs(a - w) - Math.abs(b - w)).find((k) => faces[k])];
  return { name: label, ok: true, id, family: { label, license: 'brand', weights: Object.fromEntries([400, 500, 600].map((w) => [w, pick(w)])) } };
}
