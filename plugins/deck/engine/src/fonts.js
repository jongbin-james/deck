// 서체 레지스트리 — 패밀리·굵기 → OOXML 서체명 · PostScript 이름 · 설치 파일
//
// PowerPoint(Office)는 한 패밀리에 4스타일(Regular·Bold·Italic·BoldItalic)만 묶는다.
// 그래서 Pretendard Medium·SemiBold는 각각 별도 패밀리 이름으로 적어야 한다.
// 굵게(b="1")는 쓰지 않는다 — 600을 원했는데 700이나 가짜 굵게가 나온다.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as fontkit from 'fontkit';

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

/** 서체 폴더를 직접 훑어 PostScript 이름에 맞는 파일 — 파일 이름이 패밀리 이름을 담은 것부터 본다 */
export function scanFontFile(postscriptName, dirs = fontDirs()) {
  const files = listFontFiles(dirs);
  const key = postscriptName.split('-')[0].toLowerCase().replace(/[^a-z0-9]/g, '');
  const likely = files.filter((f) => path.basename(f).toLowerCase().replace(/[^a-z0-9]/g, '').includes(key));
  for (const group of [likely, files.filter((f) => !likely.includes(f))]) {
    for (const f of group) if (psOf(f).includes(postscriptName)) return f;
  }
  return null;
}

/** PostScript 이름에 해당하는 설치 파일 경로 — fc-list가 있으면 그것으로, 없으면(Windows 등) 서체 폴더를 훑는다. 없으면 null. */
export function resolveFontFile(postscriptName) {
  if (fileCache.has(postscriptName)) return fileCache.get(postscriptName);
  let out = null;
  try {
    out = execFileSync('fc-list', [`:postscriptname=${postscriptName}`, 'file'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    out = null;
  }
  let file = out == null ? null : out.split('\n').map((s) => s.trim().replace(/:$/, '')).find(Boolean) || null;
  if (!file) file = scanFontFile(postscriptName);
  fileCache.set(postscriptName, file);
  return file;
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

/**
 * 패밀리 정의에서 굵기 항목을 꺼낸다.
 * family = { label, weights: { 400: { ooxml, ps }, 500: {...}, 600: {...} } }
 */
export function weightEntry(family, weight) {
  const w = family?.weights?.[weight] ?? family?.weights?.[String(weight)];
  if (!w) {
    const have = Object.keys(family?.weights || {}).join(', ');
    throw new Error(`서체 '${family?.label}'에 굵기 ${weight}가 없습니다 (있는 굵기: ${have}).`);
  }
  return w;
}

/** 토큰의 fonts 절에서 역할(text·display)에 해당하는 패밀리 정의를 고른다. */
export function familyFor(tokens, role, override) {
  const fonts = tokens.fonts;
  const id = override || fonts[role];
  const fam = fonts.families[id];
  if (!fam) throw new Error(`fonts.families에 '${id}'가 없습니다 (역할: ${role}).`);
  return { id, ...fam };
}
