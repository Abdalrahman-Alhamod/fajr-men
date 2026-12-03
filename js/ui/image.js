// Image helpers: student photos (decode respecting EXIF orientation, center-crop to a square, JPEG) and the
// mosque logo (center-fit, never cropped, onto a transparent square PNG).

async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch (err) {
      // Older engines reject the options bag; retry plain before giving up.
      try { return await createImageBitmap(file); } catch { throw err; }
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Student photo: decode (EXIF orientation respected), centre-crop to a square, JPEG.
 * @param {Blob} file
 * @param {number} [size] px
 * @param {number} [quality] 0..1
 * @returns {Promise<Blob>} image/jpeg
 * @throws {Error} Arabic message when the image cannot be read
 */
export async function resizePhoto(file, size = 256, quality = 0.8) {
  if (!(file instanceof Blob)) throw new Error('ملف الصورة غير صالح');
  let src;
  try {
    src = await decode(file);
  } catch {
    throw new Error('تعذّر قراءة الصورة');
  }
  const w = src.width || src.naturalWidth;
  const h = src.height || src.naturalHeight;
  if (!w || !h) throw new Error('تعذّر قراءة الصورة');
  const side = Math.min(w, h);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // JPEG has no alpha: flatten transparent PNGs onto white
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
  if (typeof src.close === 'function') src.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new Error('تعذّر حفظ الصورة');
  return blob;
}

/** Largest logo file accepted from the picker (the stored result is a ≤512px PNG, far smaller). */
export const MAX_LOGO_INPUT = 5 * 1024 * 1024;

/**
 * Mosque logo: the whole image is kept (aspect preserved, nothing cropped), centred on a transparent square
 * PNG of side min(max, longest edge) — never upscaled.
 * @param {Blob} file PNG/JPEG/WebP ≤ 5 MB
 * @param {number} [max] px
 * @returns {Promise<Blob>} image/png
 * @throws {Error} Arabic message for non-images, files over 5 MB and undecodable data
 */
export async function normalizeLogo(file, max = 512) {
  if (!(file instanceof Blob)) throw new Error('تعذّر قراءة الصورة');
  if (file.type && !file.type.startsWith('image/')) throw new Error('الملف ليس صورة. اختر صورة PNG أو JPEG أو WebP.');
  if (file.size > MAX_LOGO_INPUT) throw new Error('الصورة كبيرة جداً (أكثر من ٥ ميغابايت)');
  let src;
  try {
    src = await decode(file);
  } catch {
    throw new Error('تعذّر قراءة الصورة');
  }
  try {
    const w = src.width || src.naturalWidth;
    const h = src.height || src.naturalHeight;
    if (!w || !h) throw new Error('تعذّر قراءة الصورة');
    const side = Math.max(1, Math.min(Math.round(max), Math.max(w, h)));
    const k = side / Math.max(w, h);
    const dw = Math.max(1, Math.round(w * k)), dh = Math.max(1, Math.round(h * k));
    const canvas = document.createElement('canvas');
    canvas.width = side;
    canvas.height = side;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, side, side);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, Math.round((side - dw) / 2), Math.round((side - dh) / 2), dw, dh);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('تعذّر حفظ الصورة');
    return blob;
  } finally {
    if (typeof src.close === 'function') src.close();
  }
}

const linear = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };

/**
 * True when the logo's visible pixels are light on average (relative luminance > 0.42, i.e. under ~2.2:1
 * against white): white, cream or gold logos would fade on a white plate, so they get a night-blue plate.
 * Alpha-weighted, sampled at 48×48; a blank image counts as dark.
 * @param {CanvasImageSource} source ImageBitmap, canvas or loaded <img>
 * @returns {boolean}
 */
export function isLightLogo(source) {
  const n = 48;
  const c = document.createElement('canvas');
  c.width = n; c.height = n;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  try {
    ctx.drawImage(source, 0, 0, n, n);
  } catch {
    return false;
  }
  const d = ctx.getImageData(0, 0, n, n).data;
  let sum = 0, weight = 0;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    if (a < 0.1) continue;
    sum += a * (0.2126 * linear(d[i]) + 0.7152 * linear(d[i + 1]) + 0.0722 * linear(d[i + 2]));
    weight += a;
  }
  return weight > 0 && sum / weight > 0.42;
}
