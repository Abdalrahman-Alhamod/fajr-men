// Node-side image/QR/ZIP tools for tests/e2e/verify-ui.mjs (no npm deps):
//   decodePng(buf)            → {width, height, data: RGBA Uint8ClampedArray} (8-bit, non-interlaced; via node:zlib)
//   jsQR                      → the vendored decoder (vendor/jsQR.js, UMD) loaded into a vm context
//   decodeQr(img, rect?)      → payload string | null (+ .location in mm-agnostic px) for a crop
//   rotate(img, deg)          → the image turned by a multiple of 90° clockwise
//   decodeSlot(img, slot)     → decodeQr of a card slot {x, y, w, h, rot} (px), turned back upright when rot ≠ 0
//   halfSize(img)             → 2×2 box-filtered downscale (a phone re-sharing the image)
//   readZip(buf)              → [{name, method, flags, crc, data}] by walking the central directory (store only)
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const ctx = { self: {} };
ctx.self = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync(join(ROOT, 'vendor', 'jsQR.js'), 'utf8'), ctx, { filename: 'jsQR.js' });
export const jsQR = ctx.jsQR;
if (typeof jsQR !== 'function') throw new Error('jsQR did not load in node');

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];

/** PNG header only: {width, height, bitDepth, colorType}. */
export function pngInfo(buf) {
  const u = new Uint8Array(buf);
  if (!SIG.every((b, i) => u[i] === b)) throw new Error('not a PNG');
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  return { width: dv.getUint32(16), height: dv.getUint32(20), bitDepth: u[24], colorType: u[25] };
}

export function decodePng(buf) {
  const u = new Uint8Array(buf);
  const info = pngInfo(u);
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  if (info.bitDepth !== 8 || u[28] !== 0) throw new Error(`unsupported PNG (depth ${info.bitDepth}, interlace ${u[28]})`);
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[info.colorType];
  if (!channels) throw new Error(`unsupported PNG colour type ${info.colorType}`);
  const idat = [];
  for (let p = 8; p < u.length;) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(u[p + 4], u[p + 5], u[p + 6], u[p + 7]);
    if (type === 'IDAT') idat.push(u.subarray(p + 8, p + 8 + len));
    if (type === 'IEND') break;
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const { width: w, height: hgt } = info;
  const stride = w * channels;
  const px = new Uint8Array(stride * hgt);
  for (let y = 0; y < hgt; y++) {
    const f = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const out = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? px[out + x - channels] : 0;
      const b = y ? px[out - stride + x] : 0;
      const c = y && x >= channels ? px[out - stride + x - channels] : 0;
      let v = raw[src + x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[out + x] = v & 255;
    }
  }
  const data = new Uint8ClampedArray(w * hgt * 4);
  for (let i = 0, j = 0; i < w * hgt; i++, j += channels) {
    if (channels >= 3) { data[i * 4] = px[j]; data[i * 4 + 1] = px[j + 1]; data[i * 4 + 2] = px[j + 2]; }
    else { data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = px[j]; }
    data[i * 4 + 3] = channels === 4 ? px[j + 3] : channels === 2 ? px[j + 1] : 255;
  }
  return { width: w, height: hgt, data };
}

/** Crop {x, y, w, h} (px, clamped) out of an RGBA image. */
export function crop(img, r) {
  const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(img.width, Math.ceil(r.x + r.w)), y1 = Math.min(img.height, Math.ceil(r.y + r.h));
  const w = Math.max(0, x1 - x0), hgt = Math.max(0, y1 - y0);
  const data = new Uint8ClampedArray(w * hgt * 4);
  for (let y = 0; y < hgt; y++) data.set(img.data.subarray(((y0 + y) * img.width + x0) * 4, ((y0 + y) * img.width + x1) * 4), y * w * 4);
  return { width: w, height: hgt, data };
}

/** An RGBA image turned by a multiple of 90 degrees clockwise (any other angle is taken as 0). */
export function rotate(img, deg) {
  const q = ((Math.round(deg / 90) % 4) + 4) % 4;
  if (!q) return img;
  const { width: w, height: hgt } = img;
  const W = q === 2 ? w : hgt, H = q === 2 ? hgt : w;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < hgt; y++) {
    for (let x = 0; x < w; x++) {
      const [X, Y] = q === 1 ? [hgt - 1 - y, x] : q === 2 ? [w - 1 - x, hgt - 1 - y] : [y, w - 1 - x];
      data.set(img.data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4), (Y * W + X) * 4);
    }
  }
  return { width: W, height: H, data };
}

/**
 * Decode one card slot {x, y, w, h, rot} (px) of a page: the crop is turned back upright first when the card
 * was turned on the sheet (`rot` degrees), so the decoder sees the card the way it is read once cut.
 */
export function decodeSlot(img, slot) {
  const c = crop(img, slot);
  return slot.rot ? decodeQr(rotate(c, -slot.rot)) : decodeQr(c);
}

/** jsQR like the app's scanner (dontInvert). Returns {data, location} or null. */
export function decodeQr(img, rect = null) {
  const c = rect ? crop(img, rect) : img;
  if (!c.width || !c.height) return null;
  const r = jsQR(c.data, c.width, c.height, { inversionAttempts: 'dontInvert' });
  return r ? { data: r.data, location: r.location } : null;
}

/** Symbol edge in px from jsQR corners (average of the top and left edges). */
export function symbolPx(location) {
  const d = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  return (d(location.topLeftCorner, location.topRightCorner) + d(location.topLeftCorner, location.bottomLeftCorner)) / 2;
}

export function halfSize(img) {
  const w = Math.floor(img.width / 2), hgt = Math.floor(img.height / 2);
  const data = new Uint8ClampedArray(w * hgt * 4);
  for (let y = 0; y < hgt; y++) {
    for (let x = 0; x < w; x++) {
      for (let k = 0; k < 4; k++) {
        const i = ((2 * y) * img.width + 2 * x) * 4 + k;
        data[(y * w + x) * 4 + k] = (img.data[i] + img.data[i + 4] + img.data[i + img.width * 4] + img.data[i + img.width * 4 + 4] + 2) >> 2;
      }
    }
  }
  return { width: w, height: hgt, data };
}

/** Share of pixels (0..1) that differ by more than `tol` in any channel. */
export function diffRatio(a, b, tol = 16) {
  if (a.width !== b.width || a.height !== b.height) return 1;
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (Math.abs(a.data[i] - b.data[i]) > tol || Math.abs(a.data[i + 1] - b.data[i + 1]) > tol || Math.abs(a.data[i + 2] - b.data[i + 2]) > tol) n++;
  }
  return n / (a.width * a.height);
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(u) { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

/** Minimal store-only ZIP reader (EOCD → central directory → local headers). Throws on anything unexpected. */
export function readZip(buf) {
  const u = new Uint8Array(buf);
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  let eocd = -1;
  for (let i = u.length - 22; i >= Math.max(0, u.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('ZIP: no end record');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder('utf-8', { fatal: true });
  const out = [];
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP: bad central header');
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), crc = dv.getUint32(p + 16, true);
    const size = dv.getUint32(p + 20, true), nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(u.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (dv.getUint32(local, true) !== 0x04034b50) throw new Error('ZIP: bad local header');
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const data = u.subarray(start, start + size);
    out.push({ name, flags, method, crc, data, crcOk: crc32(data) === crc });
  }
  return out;
}
