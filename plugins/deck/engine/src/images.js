// 그림: 파일 머리에서 픽셀 크기를 읽고, 상자 안에 비율을 지켜 놓는다.
// pptxgenjs 4.0.1의 sizing(cover · contain)은 그림 크기 대신 요소 상자 크기로 비율을 재서 늘어난다(library/tech-notes.md) —
// 그래서 여기서 직접 계산한다: contain = 비율이 같은 작은 상자, cover = 상자 그대로 + 잘라 낼 비율(crop).
import fs from 'node:fs';

/** PNG · JPEG(· GIF) 머리에서 { w, h, type } (px). 모르는 형식이면 오류 */
export function imageSize(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(32);
    fs.readSync(fd, head, 0, 32, 0);
    // PNG: 8바이트 서명 + IHDR(너비 · 높이 4바이트씩, 16번째부터)
    if (head.readUInt32BE(0) === 0x89504e47) return { w: head.readUInt32BE(16), h: head.readUInt32BE(20), type: 'png' };
    if (head.toString('ascii', 0, 3) === 'GIF') return { w: head.readUInt16LE(6), h: head.readUInt16LE(8), type: 'gif' };
    if (head[0] === 0xff && head[1] === 0xd8) return jpegSize(fd, file);
    throw new Error(`그림 형식을 모릅니다(PNG · JPEG만): ${file}`);
  } finally {
    fs.closeSync(fd);
  }
}

/** JPEG: 마커를 따라가 SOFn(C0–CF, C4 · C8 · CC 제외)의 높이 · 너비. EXIF 회전은 보지 않는다(tech-notes) */
function jpegSize(fd, file) {
  const size = fs.fstatSync(fd).size;
  const b = Buffer.alloc(10);
  let pos = 2;
  while (pos < size) {
    fs.readSync(fd, b, 0, 4, pos);
    if (b[0] !== 0xff) throw new Error(`JPEG 마커가 깨졌습니다: ${file}`);
    const marker = b[1];
    if (marker === 0xff) { pos += 1; continue; } // 채움 바이트
    const len = b.readUInt16BE(2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      fs.readSync(fd, b, 0, 9, pos);
      return { w: b.readUInt16BE(7), h: b.readUInt16BE(5), type: 'jpeg' };
    }
    pos += 2 + len;
  }
  throw new Error(`JPEG 크기를 찾지 못했습니다: ${file}`);
}

/**
 * 상자 안에 그림을 놓는다. img = { w, h }(px), box = { x, y, w, h }(pt)
 * fit: contain(전부 보이게 — 남는 쪽은 align/valign으로) | cover(상자를 채우고 넘치는 쪽을 잘라 냄 — 기본은 가운데 기준,
 *   crop: top | bottom | left | right면 그쪽을 남기고 반대쪽만 잘라 냄. 그림 속 글자가 가장자리에서 잘릴 때, DS-35)
 * 반환 { x, y, w, h, crop? } — crop = { l, r, t, b } 잘라 낼 비율(0–1)
 */
export function fitImage(img, box, fit = 'contain', { align = 'center', valign = 'middle', crop = 'center' } = {}) {
  const ir = img.w / img.h;
  const br = box.w / box.h;
  if (fit === 'cover') {
    if (Math.abs(ir - br) < 1e-6) return { ...box };
    if (ir > br) {
      const cut = 1 - br / ir; // 그림이 더 넓다 → 좌우를 잘라 낸다
      const l = crop === 'left' ? 0 : crop === 'right' ? cut : cut / 2;
      return { ...box, crop: { l, r: cut - l, t: 0, b: 0 } };
    }
    const cut = 1 - ir / br; // 그림이 더 높다 → 위아래를 잘라 낸다
    const t = crop === 'top' ? 0 : crop === 'bottom' ? cut : cut / 2;
    return { ...box, crop: { l: 0, r: 0, t, b: cut - t } };
  }
  let w = box.w;
  let h = w / ir;
  if (h > box.h) {
    h = box.h;
    w = h * ir;
  }
  const x = align === 'left' ? box.x : align === 'right' ? box.x + box.w - w : box.x + (box.w - w) / 2;
  const y = valign === 'top' ? box.y : valign === 'bottom' ? box.y + box.h - h : box.y + (box.h - h) / 2;
  return { x, y, w, h };
}

/**
 * 그림 요소. file은 절대 경로(ctx.resolve). 없거나 읽지 못하면 오류를 남기고 null
 * opts = { fit, align, valign }
 */
export function imageEl(ctx, id, file, box, opts = {}) {
  if (!fs.existsSync(file)) {
    ctx.issue('error', id, `그림 파일이 없습니다: ${file}`, 'SPEC');
    return null;
  }
  let img;
  try {
    img = imageSize(file);
  } catch (e) {
    ctx.issue('error', id, e.message, 'SPEC');
    return null;
  }
  const f = fitImage(img, box, opts.fit || 'contain', opts);
  // 그림 해상도: 놓인 크기에서 150dpi 아래면 흐리게 보인다(인쇄 · PDF 확대)
  const scale = f.crop ? Math.max(f.w / (img.w * (1 - f.crop.l - f.crop.r)), f.h / (img.h * (1 - f.crop.t - f.crop.b))) : f.w / img.w;
  const dpi = 72 / scale;
  const min = ctx.tokens?.fm.image?.['min-dpi'] ?? 0;
  if (dpi < min) ctx.issue('warn', id, `그림 해상도가 낮습니다(놓인 크기에서 약 ${Math.round(dpi)}dpi) — 더 큰 원본을 씁니다`, 'DS-50');
  return { kind: 'image', id, path: file, ...f, px: [img.w, img.h] };
}
