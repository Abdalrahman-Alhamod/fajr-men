// «تجهيز البرنامج» (#/setup, views/setup.js): what is done is read from the data each time (no state of its own),
// and the first-run landing rule app.js applies at boot. Pure: no DOM.

import { PHOTO_CONTEXTS, cleanPhotoDisplay } from './backup.js';

/** The items the progress counts («٣ من ٤»): name, students, photos (or declined) and cards. */
export const SETUP_TOTAL = 4;

/** «لن نستخدم الصور» turns every photo place off: then the photo item counts as done and the photo nags stop. */
export const PHOTOS_OFF = Object.freeze(Object.fromEntries(PHOTO_CONTEXTS.map((k) => [k, false])));

/**
 * True when student photos are turned off in every place (settings.photoDisplay): the user chose no photos.
 * @param {unknown} photoDisplay
 * @returns {boolean}
 */
export function photosDeclined(photoDisplay) {
  if (!photoDisplay || typeof photoDisplay !== 'object') return false;
  const pd = cleanPhotoDisplay(photoDisplay);
  return PHOTO_CONTEXTS.every((k) => pd[k] === false);
}

/**
 * Which setup items are done.
 * @param {{settings: object, students: Array<{photo?: unknown}>, syncOn?: boolean, standalone?: boolean, hasAttendance?: boolean}} input
 * @returns {{name: boolean, students: boolean, photos: boolean, declined: boolean, missing: number, cards: boolean,
 *   sync: boolean, install: boolean, done: number, total: number}}
 */
export function setupStatus({ settings = {}, students = [], syncOn = false, standalone = false, hasAttendance = false }) {
  const missing = students.filter((s) => !(s.photo instanceof Blob)).length;
  const declined = photosDeclined(settings.photoDisplay);
  const out = {
    name: typeof settings.mosqueName === 'string' && settings.mosqueName.trim() !== '',
    students: students.length > 0,
    // Done once photos are off, or at least one student has a photo (not every student).
    photos: declined || students.length > missing,
    declined,
    missing,
    // «تم» was pressed, or attendance exists (an upgraded device or a member phone never pressed it). `cardsPrintedAt`
    // itself is never written for this: it stays the «new since the last print» anchor.
    cards: Number.isFinite(settings.cardsPrintedAt) || !!hasAttendance,
    sync: !!syncOn,
    install: !!standalone,
  };
  return { ...out, done: [out.name, out.students, out.photos, out.cards].filter(Boolean).length, total: SETUP_TOTAL };
}

// The launch addresses: none, or the start URL (manifest start_url «./#/scan»). Any other hash is a deep link.
const LAUNCH_HASHES = new Set(['', '#', '#/', '#/scan']);

/**
 * True when the app should open on «تجهيز البرنامج» instead of the scan screen: a new install (no students) on a
 * device that is not a «ماسح», setup not dismissed, opened on its start address, and no `?seed` dev flag.
 * @param {{hash: string, search: string, scanner: boolean, dismissed: boolean, hasStudents: boolean}} input
 * @returns {boolean}
 */
export function landOnSetup({ hash, search, scanner, dismissed, hasStudents }) {
  if (hasStudents || scanner || dismissed) return false;
  if (!LAUNCH_HASHES.has(String(hash || ''))) return false;
  return !new URLSearchParams(String(search || '')).has('seed');
}
