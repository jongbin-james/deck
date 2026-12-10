// PDF → 장별 PNG(1920×1080) + 접촉 시트. LibreOffice 없이 poppler(pdftoppm)와 Pillow로 — 둘 다 선택 의존(없으면 cli가 건너뜀)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './tokens.js';

const PY = path.join(ROOT, '.venv/bin/python');
const SHEET = path.join(ROOT, 'engine/py/contact_sheet.py');

/** pdf → outDir/slide-01.png …, 반환: 파일 목록 */
export function pdfToPngs(pdf, outDir, { dpi = 144, first, last } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(outDir)) if (/^slide-\d+\.png$/.test(f)) fs.rmSync(path.join(outDir, f));
  const args = ['-png', '-r', String(dpi)];
  if (first) args.push('-f', String(first));
  if (last) args.push('-l', String(last));
  execFileSync('pdftoppm', [...args, pdf, path.join(outDir, 'slide')]);
  // pdftoppm은 자릿수를 장 수에 맞춘다 → slide-01.png로 통일
  const files = fs.readdirSync(outDir).filter((f) => /^slide-\d+\.png$/.test(f));
  return files
    .map((f) => {
      const n = Number(f.match(/(\d+)/)[1]);
      const to = path.join(outDir, `slide-${String(n).padStart(2, '0')}.png`);
      if (path.join(outDir, f) !== to) fs.renameSync(path.join(outDir, f), to);
      return { n, file: to };
    })
    .sort((a, b) => a.n - b.n)
    .map((x) => x.file);
}

/** 접촉 시트 — .venv(Pillow)가 없으면 null */
export function contactSheet(pngs, out, { cols = 4, thumbW = 480 } = {}) {
  if (!fs.existsSync(PY)) return null;
  execFileSync(PY, [SHEET, out, String(cols), String(thumbW), ...pngs]);
  return out;
}
