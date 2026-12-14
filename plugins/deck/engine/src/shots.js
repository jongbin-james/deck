// PDF → 장별 PNG(1920×1080) + 접촉 시트. LibreOffice 없이 poppler(pdftoppm)와 Pillow로 — 둘 다 선택 의존(없으면 cli가 건너뜀)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, venvPython } from './tokens.js';

const PY = venvPython();
const SHEET = path.join(ROOT, 'engine/py/contact_sheet.py');

const PDFKIT = `
ObjC.import('PDFKit'); ObjC.import('AppKit');
function run(argv) {
  const [pdf, out, dpi, first, last] = [argv[0], argv[1], Number(argv[2]), Number(argv[3]) || 1, Number(argv[4]) || 0];
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(pdf));
  if (doc.isNil()) throw new Error('PDF를 열지 못했습니다');
  const n = last || doc.pageCount;
  for (let i = first; i <= Math.min(n, doc.pageCount); i++) {
    const page = doc.pageAtIndex(i - 1), box = page.boundsForBox($.kPDFDisplayBoxCropBox), k = dpi / 72;
    const w = Math.round(box.size.width * k), h = Math.round(box.size.height * k);
    const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, w, h, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
    const ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);
    $.NSGraphicsContext.saveGraphicsState;
    $.NSGraphicsContext.setCurrentContext(ctx);
    $.NSColor.whiteColor.set;
    $.NSRectFill($.NSMakeRect(0, 0, w, h));
    const cg = ctx.CGContext;
    $.CGContextScaleCTM(cg, k, k);
    page.drawWithBoxToContext($.kPDFDisplayBoxCropBox, cg);
    $.NSGraphicsContext.restoreGraphicsState;
    rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).writeToFileAtomically(out + '/slide-' + String(i).padStart(2, '0') + '.png', true);
  }
}`;
/** macOS PDFKit으로 그리기(osascript JXA) — poppler 대체 */
export function pdfKitPngs(pdf, outDir, { dpi = 144, first, last } = {}) {
  execFileSync('osascript', ['-l', 'JavaScript', '-e', PDFKIT, path.resolve(pdf), path.resolve(outDir), String(dpi), String(first || 1), String(last || 0)]);
}

/** pdf → outDir/slide-01.png …, 반환: 파일 목록 */
export function pdfToPngs(pdf, outDir, { dpi = 144, first, last } = {}) {
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(outDir)) if (/^slide-\d+\.png$/.test(f)) fs.rmSync(path.join(outDir, f));
  const args = ['-png', '-r', String(dpi)];
  if (first) args.push('-f', String(first));
  if (last) args.push('-l', String(last));
  try {
    execFileSync('pdftoppm', [...args, pdf, path.join(outDir, 'slide')]);
  } catch (e) {
    // poppler가 없는 Mac — macOS에 든 PDFKit으로 그린다. 그 밖에는 그대로 실패(cli가 건너뜀)
    if (e.code !== 'ENOENT' || process.platform !== 'darwin') throw e;
    pdfKitPngs(pdf, outDir, { dpi, first, last });
  }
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

/** 세션이 이미 낸 장 그림(Windows — PowerPoint가 직접 그린다) — outDir의 slide-NN.png가 모두 since 파일보다 새것일 때만 그 목록, 아니면 [] */
export function readyPngs(outDir, since) {
  try {
    const t = fs.statSync(since).mtimeMs;
    const files = fs.readdirSync(outDir).filter((f) => /^slide-\d+\.png$/.test(f)).sort();
    if (!files.length || files.some((f) => fs.statSync(path.join(outDir, f)).mtimeMs < t)) return [];
    return files.map((f) => path.join(outDir, f));
  } catch {
    return [];
  }
}

/** 접촉 시트 — .venv(Pillow)가 없으면 null */
export function contactSheet(pngs, out, { cols = 4, thumbW = 480 } = {}) {
  if (!fs.existsSync(PY)) return null;
  execFileSync(PY, [SHEET, out, String(cols), String(thumbW), ...pngs]);
  return out;
}
