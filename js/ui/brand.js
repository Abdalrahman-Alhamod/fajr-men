// Mosque logo for the DOM: one object URL shared by every view (shell brand, settings previews, QR cards,
// reports, honor board). Settings are re-read from IndexedDB often and every read yields a new Blob object,
// so the URL is keyed by the logo's bytes: the same logo keeps its URL; a new logo gets a fresh URL and the
// old one is revoked; no logo revokes it. Calls are serialized so concurrent callers never race.
// It also remembers whether the logo is light (white/cream/gold), so plates switch to night blue for it.

import { isLightLogo } from './image.js';

export const APP_NAME = 'رجال الفجر';

let current = { blob: null, url: null, light: false };
let queue = Promise.resolve();

async function sameBytes(a, b) {
  if (a === b) return true;
  if (a.size !== b.size || a.type !== b.type) return false;
  const [x, y] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
  const u = new Uint8Array(x), v = new Uint8Array(y);
  for (let i = 0; i < u.length; i++) if (u[i] !== v[i]) return false;
  return true;
}

async function resolve(blob) {
  if (!(blob instanceof Blob) || !blob.size) {
    if (current.url) URL.revokeObjectURL(current.url);
    current = { blob: null, url: null, light: false };
    return null;
  }
  if (current.blob && await sameBytes(current.blob, blob)) return current.url;
  const prev = current.url;
  let light;
  try {
    const bmp = await createImageBitmap(blob);
    light = isLightLogo(bmp);
    bmp.close?.();
  } catch {
    // Undecodable: no URL, so every view falls back to the app mark (as the canvas does).
    if (prev) URL.revokeObjectURL(prev);
    current = { blob: null, url: null, light: false };
    return null;
  }
  current = { blob, url: URL.createObjectURL(blob), light };
  if (prev) URL.revokeObjectURL(prev);
  return current.url;
}

/**
 * The shared object URL for this logo (the same bytes keep the same URL; null when absent or undecodable).
 * Calls are serialized.
 * @param {Blob|null} blob
 * @returns {Promise<string|null>}
 */
export function logoUrl(blob) {
  const next = queue.then(() => resolve(blob));
  queue = next.catch(() => null);
  return next;
}

/**
 * True when `url` is the current logo URL and that logo is light (show it on a night-blue plate).
 * @param {string|null} url
 * @returns {boolean}
 */
export function logoIsLight(url) {
  return !!url && url === current.url && current.light;
}

/**
 * Plate class for a logo element: 'plate-dark' for light logos, else ''.
 * @param {string|null} url
 * @returns {string}
 */
export function plateClass(url) {
  return logoIsLight(url) ? 'plate-dark' : '';
}
