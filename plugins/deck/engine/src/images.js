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

/**
 * JPEG: 마커를 따라가 SOFn(C0–CF, C4 · C8 · CC 제외)의 높이 · 너비 + APP1 Exif의 회전 값(Orientation, 1–8 · 없으면 1).
 * w · h는 파일에 저장된 픽셀 그대로 — 회전 값 5–8(휴대폰 세로 사진)이면 보이는 모양은 가로세로가 바뀐다(backlog #35)
 */
function jpegSize(fd, file) {
  const size = fs.fstatSync(fd).size;
  const b = Buffer.alloc(10);
  let pos = 2;
  let orientation = 1;
  while (pos < size) {
    fs.readSync(fd, b, 0, 4, pos);
    if (b[0] !== 0xff) throw new Error(`JPEG 마커가 깨졌습니다: ${file}`);
    const marker = b[1];
    if (marker === 0xff) { pos += 1; continue; } // 채움 바이트
    const len = b.readUInt16BE(2);
    if (marker === 0xe1 && len > 16) {
      const seg = Buffer.alloc(Math.min(len - 2, 65533));
      fs.readSync(fd, seg, 0, seg.length, pos + 4);
      orientation = exifOrientation(seg) || orientation;
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      fs.readSync(fd, b, 0, 9, pos);
      return { w: b.readUInt16BE(7), h: b.readUInt16BE(5), type: 'jpeg', orientation };
    }
    pos += 2 + len;
  }
  throw new Error(`JPEG 크기를 찾지 못했습니다: ${file}`);
}

/** APP1 본문(「Exif\0\0」 + TIFF) → IFD0 태그 0x0112(Orientation) 값. 없거나 깨졌으면 0 */
export function exifOrientation(seg) {
  if (seg.length < 14 || seg.toString('latin1', 0, 6) !== 'Exif\0\0') return 0;
  const t = 6;
  const le = seg.toString('latin1', t, t + 2) === 'II';
  const u16 = (o) => (le ? seg.readUInt16LE(o) : seg.readUInt16BE(o));
  const u32 = (o) => (le ? seg.readUInt32LE(o) : seg.readUInt32BE(o));
  const ifd = t + u32(t + 4);
  if (ifd + 2 > seg.length) return 0;
  const n = u16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > seg.length) return 0;
    if (u16(e) === 0x0112) {
      const v = u16(e + 8);
      return v >= 1 && v <= 8 ? v : 0;
    }
  }
  return 0;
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
  // 회전 값(휴대폰 사진): PowerPoint는 EXIF 회전을 무시하고 저장된 픽셀대로 그린다(실렌더 확인 2026-12-12) —
  // 보이는 모양(가로세로 바뀜)으로 자리를 잡고, 그릴 때 저장 모양의 틀을 돌려 놓는다(storedView, backlog #35)
  const rotate = { 3: 180, 6: 90, 8: 270 }[img.orientation] || 0;
  if ([2, 4, 5, 7].includes(img.orientation)) ctx.issue('warn', id, `사진의 회전 정보가 거울상(${img.orientation})이라 바로 세우지 못합니다 — 사진 앱에서 바로 세운 사본을 쓰세요`, 'DS-50');
  if (rotate % 180) img = { ...img, w: img.h, h: img.w };
  const f = fitImage(img, box, opts.fit || 'contain', opts);
  // 그림 해상도: 놓인 크기에서 150dpi 아래면 흐리게 보인다(인쇄 · PDF 확대)
  const scale = f.crop ? Math.max(f.w / (img.w * (1 - f.crop.l - f.crop.r)), f.h / (img.h * (1 - f.crop.t - f.crop.b))) : f.w / img.w;
  const dpi = 72 / scale;
  const min = ctx.tokens?.fm.image?.['min-dpi'] ?? 0;
  if (dpi < min) ctx.issue('warn', id, `그림 해상도가 낮습니다(놓인 크기에서 약 ${Math.round(dpi)}dpi) — 더 큰 원본을 씁니다`, 'DS-50');
  return { kind: 'image', id, path: file, ...f, px: [img.w, img.h], ...(rotate ? { rotate } : {}) };
}

/**
 * 그릴 틀 — 회전이 있으면 보이는 상자(x · y · w · h · crop)를 저장된 픽셀 모양의 틀 + 그 틀 기준 잘라 내기로 바꾼다.
 * rotate = 시계 방향 각도(90 · 180 · 270). 가운데는 같고, 잘라 내기 네 변은 돌린 만큼 자리를 바꾼다
 */
export function storedView(el) {
  const rot = el.rotate || 0;
  if (!rot) return { x: el.x, y: el.y, w: el.w, h: el.h, crop: el.crop, rotate: 0 };
  const c = el.crop;
  const crop = !c ? undefined
    : rot === 90 ? { l: c.t, t: c.r, r: c.b, b: c.l } // 시계 방향 90°: 저장 왼쪽 → 보이는 위
      : rot === 270 ? { l: c.b, t: c.l, r: c.t, b: c.r }
        : { l: c.r, r: c.l, t: c.b, b: c.t };
  const [w, h] = rot === 180 ? [el.w, el.h] : [el.h, el.w];
  return { x: el.x + el.w / 2 - w / 2, y: el.y + el.h / 2 - h / 2, w, h, crop, rotate: rot };
}
