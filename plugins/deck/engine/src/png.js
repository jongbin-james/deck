// PNG 읽기 · 쓰기(node:zlib만) — 로고 대비 검사(DS-37)와 잉크색 가공본(deck logo ink)용.
// 읽는 것: 8비트 · 비인터레이스의 회색(0) · RGB(2) · 팔레트(3) · 회색+알파(4) · RGBA(6). 그 밖(16비트 · 인터레이스 · 1–4비트)은 null — 검사를 건너뛴다
import fs from 'node:fs';
import zlib from 'node:zlib';

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** PNG 버퍼 → { width, height, rgba(Uint8Array, 픽셀마다 4바이트) } 또는 null(읽지 않는 형식) */
export function decodePNG(buf) {
  if (!buf.subarray(0, 8).equals(SIG)) return null;
  let off = 8;
  let ihdr = null;
  let palette = null;
  let trns = null;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') ihdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), depth: data[8], color: data[9], interlace: data[12] };
    else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (!ihdr || ihdr.depth !== 8 || ihdr.interlace !== 0 || !(ihdr.color in CHANNELS)) return null;
  if (ihdr.color === 3 && !palette) return null;
  const ch = CHANNELS[ihdr.color];
  const stride = ihdr.w * ch;
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat));
  } catch {
    return null;
  }
  if (raw.length < (stride + 1) * ihdr.h) return null;
  const px = new Uint8Array(stride * ihdr.h);
  for (let y = 0; y < ihdr.h; y++) {
    const f = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? px[row + x - ch] : 0;
      const b = y > 0 ? px[row - stride + x] : 0;
      const c = x >= ch && y > 0 ? px[row - stride + x - ch] : 0;
      const v = src[x];
      px[row + x] = (f === 0 ? v : f === 1 ? v + a : f === 2 ? v + b : f === 3 ? v + ((a + b) >> 1) : paeth(a, b, c) + v) & 0xff;
    }
  }
  const rgba = new Uint8Array(ihdr.w * ihdr.h * 4);
  for (let i = 0; i < ihdr.w * ihdr.h; i++) {
    const s = i * ch;
    let r, g, b, al;
    if (ihdr.color === 0) [r, g, b, al] = [px[s], px[s], px[s], 255];
    else if (ihdr.color === 2) [r, g, b, al] = [px[s], px[s + 1], px[s + 2], 255];
    else if (ihdr.color === 3) {
      const k = px[s];
      [r, g, b] = [palette[k * 3], palette[k * 3 + 1], palette[k * 3 + 2]];
      al = trns && k < trns.length ? trns[k] : 255;
    } else if (ihdr.color === 4) [r, g, b, al] = [px[s], px[s], px[s], px[s + 1]];
    else [r, g, b, al] = [px[s], px[s + 1], px[s + 2], px[s + 3]];
    rgba.set([r, g, b, al], i * 4);
  }
  return { width: ihdr.w, height: ihdr.h, rgba };
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** RGBA → PNG 버퍼(8비트 RGBA, 필터 0) */
export function encodePNG(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const lin = (v) => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
/** 상대 휘도(0–1) */
export const luminance = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

/** hex → [r, g, b] */
export const rgbOf = (hex) => [0, 2, 4].map((i) => parseInt(String(hex).replace('#', '').slice(i, i + 2), 16));

/**
 * 그림의 보이는 픽셀(알파 ≥ 128) 평균 휘도와 바탕 휘도의 비(밝은 쪽 / 어두운 쪽, 1 이상).
 * file = 경로 또는 Buffer. 투명 픽셀이 거의 없는 그림(사각 바탕 JPG처럼)은 null — 상자 자체가 보이므로 검사하지 않는다
 */
export function logoContrast(file, bgHex) {
  let img;
  try {
    img = decodePNG(Buffer.isBuffer(file) ? file : fs.readFileSync(file));
  } catch {
    return null;
  }
  if (!img) return null;
  let sum = 0;
  let n = 0;
  let clear = 0;
  for (let i = 0; i < img.rgba.length; i += 4) {
    if (img.rgba[i + 3] >= 128) {
      sum += luminance(img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]);
      n += 1;
    } else clear += 1;
  }
  if (!n || clear / (n + clear) < 0.05) return null;
  const L = sum / n;
  const B = luminance(...rgbOf(bgHex));
  return (Math.max(L, B) + 0.05) / (Math.min(L, B) + 0.05);
}

/** 보이는 픽셀을 한 색으로 칠한 PNG 버퍼(알파 유지) — 밝은 로고를 연한 바탕용 잉크색으로, 어두운 로고를 어두운 면용 흰색으로 */
export function tintPNG(buf, hex) {
  const img = decodePNG(buf);
  if (!img) return null;
  const [r, g, b] = rgbOf(hex);
  for (let i = 0; i < img.rgba.length; i += 4) {
    if (img.rgba[i + 3] === 0) continue;
    img.rgba[i] = r;
    img.rgba[i + 1] = g;
    img.rgba[i + 2] = b;
  }
  return encodePNG(img.width, img.height, img.rgba);
}
