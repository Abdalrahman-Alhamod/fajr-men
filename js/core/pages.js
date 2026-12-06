// Shared board/report images split into pages: «عدد الطلاب في كل صورة» (settings.studentsPerImage) and the
// page bookkeeping (labels, file names). Pure functions, no DOM.

import { toArabicDigits } from './format.js';

/** Students per shared image: allowed range and default (settings.studentsPerImage). */
export const PER_IMAGE = Object.freeze({ min: 5, max: 40, def: 15 });

/**
 * settings.studentsPerImage as a usable whole number: missing or invalid values give the default, numbers
 * outside the range are clamped.
 * @param {unknown} v
 * @returns {number}
 */
export function cleanPerImage(v) {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return PER_IMAGE.def;
  return Math.min(PER_IMAGE.max, Math.max(PER_IMAGE.min, Math.round(n)));
}

/**
 * True for an acceptable `settings.studentsPerImage` in a backup file: absent/null, or a whole number in range.
 * @param {unknown} v
 * @returns {boolean}
 */
export function isPerImage(v) {
  return v == null || (Number.isInteger(v) && v >= PER_IMAGE.min && v <= PER_IMAGE.max);
}

/**
 * Split `list` into consecutive pages of at most `perPage` items (order kept). An empty list gives no page.
 * @template T
 * @param {T[]} list
 * @param {number} perPage
 * @returns {T[][]}
 */
export function paginate(list, perPage) {
  const n = Math.max(1, Math.floor(Number(perPage)) || 1);
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}

/**
 * Number of pages for `count` items at `perPage` per page (0 for none).
 * @param {number} count
 * @param {number} perPage
 * @returns {number}
 */
export function pageCount(count, perPage) {
  const n = Math.max(1, Math.floor(Number(perPage)) || 1);
  return count > 0 ? Math.ceil(count / n) : 0;
}

/**
 * Page indicator drawn on a page: «١ من ٣».
 * @param {number} index 0-based
 * @param {number} total
 * @returns {string}
 */
export function pageLabel(index, total) {
  return `${toArabicDigits(index + 1)} من ${toArabicDigits(total)}`;
}

/**
 * File name of one page: the base name unchanged for a single page, else «<stem>-<k>-من-<n><ext>» with
 * zero-padded Latin digits (so the files sort in page order everywhere).
 * @param {string} name e.g. «تقرير-الفجر-2026-12-06.png»
 * @param {number} index 0-based
 * @param {number} total
 * @returns {string}
 */
export function pageFileName(name, index, total) {
  if (total <= 1) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  const w = String(total).length;
  return `${stem}-${String(index + 1).padStart(w, '0')}-من-${total}${ext}`;
}

/** One share-sheet call carries at most this many files / bytes (platform and WhatsApp limits). */
export const SHARE_LIMITS = Object.freeze({ files: 10, bytes: 50 * 1024 * 1024 });

/**
 * Split files (by their sizes) into consecutive batches of at most `files` files and `bytes` bytes each (a single
 * file larger than `bytes` gets a batch of its own). Returns the indexes of each batch.
 * @param {number[]} sizes bytes per file
 * @param {{files?: number, bytes?: number}} [limits]
 * @returns {number[][]}
 */
export function shareBatches(sizes, { files = SHARE_LIMITS.files, bytes = SHARE_LIMITS.bytes } = {}) {
  const out = [];
  let cur = [], used = 0;
  sizes.forEach((size, i) => {
    if (cur.length && (cur.length >= files || used + size > bytes)) { out.push(cur); cur = []; used = 0; }
    cur.push(i); used += size;
  });
  if (cur.length) out.push(cur);
  return out;
}
