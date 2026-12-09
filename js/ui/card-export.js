// QR card image export: one print-grade PNG per student (renderCardPng, ≥ 1200 px wide, ~240 KB) packed into
// store-only ZIP archives of at most 50 cards / 50 MB each. Built for hundreds of students on phones: cards are
// rendered one at a time with a yield to the event loop in between, each PNG stays a Blob (the JS heap only holds
// one image's bytes, for its CRC), each archive is a Blob of parts (no giant buffer), and the cards view builds
// one part at a time, dropping it once it is handed to the user, so peak memory is one part whatever N is.

import { renderCardPng, decodeLogoBitmap, CARD_PNG_WIDTH } from './board-canvas.js';
import { qrMatrix } from './qr.js';
import { fileSafe } from './share.js';
import { encodeStudentQr } from '../core/qr-payload.js';
import { layoutOf } from '../core/card-layouts.js';
import { photosShown } from './avatar.js';
import { zipParts, crc32, uniqueNames } from '../core/zip.js';
import { APP_NAME } from './brand.js';

/**
 * File name of a student's card image: «<name>-<id>.png» (sanitized).
 * @param {Partial<import('../types.js').Student>} student
 * @returns {string}
 */
export function cardPngName(student) {
  return `${fileSafe(student?.name) || 'طالب'}-${fileSafe(student?.id) || 'X'}.png`;
}

/**
 * ZIP name: «بطاقات-<mosque or رجال-الفجر>-<scope>.zip», or «…-جزء-<k>-من-<n>.zip» for one part of several.
 * @param {{mosqueName?: string, scope?: string, part?: number, parts?: number}} [opts]
 * @returns {string}
 */
export function cardsZipName({ mosqueName = '', scope = '', part = 1, parts = 1 } = {}) {
  const tail = parts > 1 ? `-جزء-${part}-من-${parts}` : '';
  return `بطاقات-${fileSafe(mosqueName) || fileSafe(APP_NAME)}-${fileSafe(scope) || 'الكل'}${tail}.zip`;
}

/** Bulk export is split into archives of at most this many cards / bytes, so peak memory stays bounded. */
export const ZIP_PART_MAX_CARDS = 50;
export const ZIP_PART_MAX_BYTES = 50 * 1024 * 1024;

/**
 * A student's print-grade card PNG (download, share and ZIP image). With a badge `layout` ('badge' | 'badge-lg')
 * the PNG is that badge at its exact proportions (≥ 1200 px wide, ≈ 560 / 435 dpi); any other layout gives the
 * portrait share card. `showHalaqa`, `punch` and `photo` follow the cards page options (photo: Settings → الصور).
 * @param {import('../types.js').Student} student
 * @param {{mosqueName?: string, logo?: Blob|null, logoBitmap?: ImageBitmap|null, width?: number, layout?: string,
 *   showHalaqa?: boolean, punch?: boolean, photo?: boolean}} [opts]
 * @returns {Promise<Blob>}
 */
export function renderStudentCard(student, {
  mosqueName = '', logo = null, logoBitmap = null, width = CARD_PNG_WIDTH, layout = '', showHalaqa = true, punch = true,
  photo = photosShown('cards'),
} = {}) {
  const L = layout ? layoutOf(layout) : null;
  // interim: only the two portrait badges have a PNG renderer; other sizes keep the share card
  const badge = L && (L.key === 'std-p' || L.key === 'md-p') ? L.key : null;
  const qr = qrMatrix(encodeStudentQr(student), { minVersion: badge ? L.minQrVersion : 0 });
  return renderCardPng({ student, mosqueName, logo, logoBitmap, qr, width, badge, showHalaqa, punch, photo });
}

const nextTask = () => new Promise((r) => setTimeout(r, 0));

/**
 * One store-only archive with the PNGs of students[start…], stopping before `maxCards` cards or before the
 * archive would exceed `maxBytes` (always at least one card). `names`: file names for the whole list (made
 * unique once, so names never collide across parts). Yields to the event loop between cards.
 * @param {import('../types.js').Student[]} students
 * @param {{start?: number, names?: string[]|null, maxCards?: number, maxBytes?: number, mosqueName?: string,
 *   logo?: Blob|null, logoBitmap?: ImageBitmap|null, onProgress?: ((done: number, total: number) => void)|null,
 *   signal?: AbortSignal|null, width?: number, card?: object}} [opts] card: renderStudentCard layout options
 * @returns {Promise<{{blob: Blob, count: number, bytes: number}}>}
 * @throws {DOMException} AbortError when `signal` is aborted between two cards
 */
export async function buildCardsZipPart(students, {
  start = 0, names = null, maxCards = Infinity, maxBytes = Infinity, mosqueName = '', logo = null, logoBitmap = null,
  onProgress = null, signal = null, width = CARD_PNG_WIDTH, card = {},
} = {}) {
  const list = students;
  const allNames = names || uniqueNames(list.map(cardPngName));
  const date = new Date();
  const entries = [];
  let bytes = 22; // end record
  const abort = () => { if (signal?.aborted) throw new DOMException('أُلغي التجهيز', 'AbortError'); };
  const end = Math.min(list.length, start + maxCards);
  for (let i = start; i < end; i++) {
    abort();
    const blob = await renderStudentCard(list[i], { ...card, mosqueName, logo, logoBitmap, width });
    abort();
    const nameLen = new TextEncoder().encode(allNames[i]).length;
    const add = blob.size + 30 + 46 + 2 * nameLen;
    if (entries.length && bytes + add > maxBytes) break; // this card opens the next part
    const crc = crc32(new Uint8Array(await blob.arrayBuffer())); // the bytes are dropped right after
    entries.push({ name: allNames[i], data: blob, crc, size: blob.size, date });
    bytes += add;
    onProgress?.(entries.length, end - start);
    await nextTask(); // keep the page responsive (progress UI, cancel button)
  }
  abort();
  return { blob: new Blob(zipParts(entries), { type: 'application/zip' }), count: entries.length, bytes };
}

/**
 * One archive with one PNG per student, in order, named by cardPngName (made unique). No size limit — the
 * cards view uses buildCardsZipPart for bounded parts. The logo is decoded once.
 * @param {import('../types.js').Student[]} students
 * @param {{mosqueName?: string, logo?: Blob|null, onProgress?: ((done: number, total: number) => void)|null,
 *   signal?: AbortSignal|null, width?: number}} [opts]
 * @returns {Promise<Blob>} application/zip
 */
export async function buildCardsZip(students, { mosqueName = '', logo = null, onProgress = null, signal = null, width = CARD_PNG_WIDTH } = {}) {
  const logoBitmap = await decodeLogoBitmap(logo);
  try {
    const { blob } = await buildCardsZipPart([...students], { mosqueName, logo, logoBitmap, onProgress, signal, width });
    return blob;
  } finally { logoBitmap?.close?.(); }
}
