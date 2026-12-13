// The parent-page publisher (docs/specs/2026-12-09-parent-page-design.md; ids from the card text since 1.9,
// docs/specs/2026-12-10-parent-portal-design.md): after a successful sync run, at most once
// every 30 minutes, every supervisor's device (role «رئيسي» main or «مشرف» member; a «ماسح» scanner skips, it holds
// no student edits of its own) builds the snapshot of each live student (not deleted: the students of the app's honor
// board, every one of them has a printable card), hashes it (core/parent snapshotHash, which ignores the `at` stamp)
// and uploads, encrypted with that student's own key, only the snapshots whose hash differs from the last one this
// device uploaded. An unchanged run sends nothing (the free-tier write budget). A scan on a new day or a change on the
// honor board changes every student's snapshot (both are in it), so the 30-minute spacing bounds a scanning morning.
// Several supervisors publish the same content: each item carries a content tag (core/parent snapshotTag) and the
// server writes nothing when it equals the stored one, so they cost one write, not one per device. The server stamps
// the time; this device's clock is never sent. The group-wide work (session days, presence, the month's ranking) is
// done once per run (makeSnapshotContext).
//
// Bookkeeping (repo meta `parent-publish`, device-local, cleared when the group is left): {group, at, hashes, refused}. `at` is
// claimed before the work, so a failing run also waits 30 minutes. Hashes are stored per uploaded chunk of ≤ 100: on a
// failure (offline, rate limited, 507 group_full, 409 no_data, …) the rest keep their old hashes and go out next time,
// quietly. A chunk the server always rejects (422: an app/server mismatch) is therefore retried only every 30 minutes,
// by design: a cheap bounded retry, never a loop. A pid the server refuses (another group's) counts as done: retrying
// gets the same answer. It is listed in `refused` (the pids of live students whose row is another group's: a forged
// row put there before this group's first publish, ruling I-3) so Settings → «بوابة الأهل» can say how many children's
// pages could not be published; a later accepted upload of that pid takes it off. Pids of students gone since are
// forgotten, in both.
// The child's photo (since 1.10) goes in as a small thumbnail (photoThumb: 96 px, WebP or JPEG). The hash stands for
// the photo by its version (photoAt and size), not by the thumbnail's bytes, so only the changed students' photos are
// ever drawn, and every supervisor's device gets the same tag for the same photo.
// The mosque item (the mosque logo on «صفحة المسجد», core/mosque-logo.js): in the same run, in its own PUT after the
// children's chunks (a failure of one never holds back the other), the mosque's `{v: 1, logo: <data:image/ URL or ''>,
// at}` goes under the pid of the group's mosque secret, encrypted with its key, hashed and tagged like a child's
// snapshot (only when its hash changed; a removed logo uploads `logo: ''`). Its hash sits in `hashes` with the
// children's, is stored only once its own PUT succeeded, and is never forgotten as a gone student's; it never counts in
// `refused`, nor in the run's `uploaded` / `changed` (those are the children's): `mosque: true` says it was sent.
// It never throws to its caller (sync.js fires it and forgets), and never logs (keys and names stay private).

import * as repo from './repo.js';
import * as api from './sync-api.js';
import { buildSnapshot, makeSnapshotContext, cardParentIds, encryptSnapshot, snapshotHash, snapshotTag, isSnapshotPhoto } from '../core/parent.js';
import { todayYmd } from '../core/dates.js';
import { mosqueSecret, mosqueIds } from '../core/mosque-logo.js';

/** Least time between two publisher runs on one device. */
export const PUBLISH_EVERY = 30 * 60_000;
/** What the snapshots carry (2: the child's photo, since 1.10; 3: the mosque item with the mosque logo). A device whose
 * last run made an older format publishes at once instead of waiting out PUBLISH_EVERY, so an update reaches the
 * parents right away. */
export const SNAPSHOT_FORMAT = 3;
/** A logo blob larger than this never fits the 12 KB snapshot as a data URL: not even read. */
const LOGO_MAX_BLOB = 9 * 1024;
/** Students built between two yields to the event loop (with the shared context a snapshot costs well under 1 ms on a
 * laptop for 300 students and 24k records; a cheap phone is several times slower). */
const YIELD_EVERY = 20;

let running = null;
/** Photo thumbnails of the last run, by `<id>|<photo version>`. @type {Map<string, string>} */
const thumbCache = new Map();

/**
 * @typedef {object} PublishOpts
 * @property {typeof fetch} [fetch]
 * @property {() => number} [now]
 * @property {(fn: () => void, ms: number) => any} [setTimeout]
 * @property {(id: any) => void} [clearTimeout]
 * @property {(blob: Blob) => Promise<string>} [thumb] the photo thumbnail maker (tests)
 */

/**
 * Publish the changed parent snapshots. A call while one is running shares it.
 * @param {PublishOpts} [opts]
 * @returns {Promise<{uploaded: number, changed: number, mosque?: boolean, skipped?: 'off'|'role'|'soon'|'failed'}>}
 *   'role': a scanner; `changed`: children's snapshots that differed from the last upload; `uploaded`: those the
 *   server answered for (stored, or equal to the stored content); `mosque`: the mosque item was sent this run
 */
export function publishParents(opts = {}) {
  if (!running) running = publish(opts).catch(() => ({ uploaded: 0, changed: 0, skipped: /** @type {const} */ ('failed') }))
    .finally(() => { running = null; });
  return running;
}

/**
 * Resolves when no publisher run is in progress (tests).
 * @returns {Promise<void>}
 */
export async function publishIdle() {
  while (running) await running;
}

/**
 * How many live students' pages the server refused on this device's last uploads (their pid holds another group's
 * row), for Settings → «بوابة الأهل». 0 without sync or bookkeeping.
 * @returns {Promise<number>}
 */
export async function refusedCount() {
  try {
    const [state, book] = await Promise.all([repo.getSyncState(), repo.getParentPublish()]);
    return state && book && book.group === state.group && Array.isArray(book.refused) ? book.refused.length : 0;
  } catch (_) { return 0; }
}

/** @param {PublishOpts} o */
async function publish(o) {
  const now = o.now || (() => Date.now());
  const state = await repo.getSyncState();
  if (!state) return { uploaded: 0, changed: 0, skipped: /** @type {const} */ ('off') };
  if (state.role === 'scanner') return { uploaded: 0, changed: 0, skipped: /** @type {const} */ ('role') };
  const t = now();
  const prev = await repo.getParentPublish();
  const same = prev && prev.group === state.group;
  if (same && prev.format === SNAPSHOT_FORMAT && Number.isFinite(prev.at) && t >= prev.at && t - prev.at < PUBLISH_EVERY) {
    return { uploaded: 0, changed: 0, skipped: /** @type {const} */ ('soon') };
  }
  /** @type {Record<string, string>} */
  const old = same && prev.hashes && typeof prev.hashes === 'object' ? prev.hashes : {};
  const refused = new Set(same && Array.isArray(prev.refused) ? prev.refused : []);
  const book = { group: state.group, at: t, format: SNAPSHOT_FORMAT, hashes: { ...old }, refused: [...refused] };
  if (!(await repo.setParentPublish(book))) return { uploaded: 0, changed: 0, skipped: /** @type {const} */ ('off') };

  const [students, records, settings] = await Promise.all([repo.listStudents(), repo.listAttendance(), repo.getSettings()]);
  const logo = await logoDataUrl(settings.mosqueLogo);
  const snapSettings = { ...settings, mosqueLogo: logo };
  const today = todayYmd(new Date(t));
  const ctx = makeSnapshotContext({ students, records, settings: snapSettings, today });
  const live = {};
  const changed = [];
  for (let i = 0; i < students.length; i++) {
    if (i && i % YIELD_EVERY === 0) await new Promise((r) => setTimeout(r, 0));
    const student = students[i];
    const snap = buildSnapshot({ student, now: t }, ctx);
    const [hash, ids] = await Promise.all([snapshotHash(student.photo instanceof Blob ? { ...snap, photo: photoVersion(student) } : snap), cardParentIds(student.id, student.name)]);
    live[ids.pid] = old[ids.pid];
    if (old[ids.pid] !== hash) changed.push({ pid: ids.pid, pkey: ids.pkeyBytes, hash, snap, student });
  }
  // The mosque item: kept in the book like a live student, sent in its own PUT below when its hash changed.
  const mosque = await mosqueItem(state.dataKey, logo, t);
  if (mosque) live[mosque.pid] = old[mosque.pid];
  // Only the changed students' photos are drawn; one that cannot be read leaves the initials.
  // The real maker's results are kept in memory for the next runs (a new day changes every snapshot, not the photos).
  const thumb = o.thumb || photoThumb;
  const cache = o.thumb ? new Map() : thumbCache;
  for (let i = 0; i < changed.length; i++) {
    const c = changed[i];
    if (!(c.student.photo instanceof Blob)) continue;
    const key = `${c.student.id}|${photoVersion(c.student)}`;
    let photo = cache.get(key);
    if (photo === undefined) {
      if (i && i % YIELD_EVERY === 0) await new Promise((r) => setTimeout(r, 0));
      photo = await thumb(c.student.photo).catch(() => '');
    }
    cache.set(key, photo);
    if (isSnapshotPhoto(photo)) c.snap = buildSnapshot({ student: c.student, now: t, photo }, ctx);
  }
  const keep = new Set(students.map((x) => `${x.id}|${photoVersion(x)}`));
  for (const k of [...cache.keys()]) if (!keep.has(k)) cache.delete(k);
  // Forget the students gone since (their pids would never be asked again).
  book.hashes = Object.fromEntries(Object.entries(live).filter(([, h]) => h !== undefined));
  // The mosque pid is never in `refused` (see its PUT below).
  for (const pid of refused) if (!Object.hasOwn(live, pid) || pid === mosque?.pid) refused.delete(pid);
  book.refused = [...refused];

  const call = { server: state.server, token: state.token, fetch: o.fetch, setTimeout: o.setTimeout, clearTimeout: o.clearTimeout };
  let uploaded = 0;
  let mosqueSent = false;
  let left = false;
  try {
    for (let i = 0; i < changed.length; i += api.MAX_PARENT_ITEMS) {
      const part = changed.slice(i, i + api.MAX_PARENT_ITEMS);
      const items = await Promise.all(part.map(async (c) => ({
        pid: c.pid, data: await encryptSnapshot(c.pkey, c.snap), tag: await snapshotTag(c.pkey, c.hash),
      })));
      // A refused pid is another group's, an unwritten one already holds this content: done all the same.
      const answer = await api.putParent(call, items);
      const no = new Set(Array.isArray(answer?.refused) ? answer.refused : []);
      for (const c of part) {
        book.hashes[c.pid] = c.hash;
        if (no.has(c.pid)) refused.add(c.pid); else refused.delete(c.pid);
      }
      book.refused = [...refused];
      uploaded += part.length;
      if (!(await repo.setParentPublish(book))) { left = true; break; } // the group was left meanwhile
    }
  } catch (_) {
    // Offline, rate limited, group_full, a 422, …: what was not sent keeps its old hash and goes out on a later run.
  }
  if (mosque && !left && old[mosque.pid] !== mosque.hash) {
    try {
      const [data, tag] = await Promise.all([encryptSnapshot(mosque.pkey, mosque.snap), snapshotTag(mosque.pkey, mosque.hash)]);
      await api.putParent(call, [{ pid: mosque.pid, data, tag }]);
      // Its hash only after its own PUT succeeded. Never in `refused` (it is no child's page): the secret is public on
      // every printed back, so another group could claim this pid first; that counts as done (the page then keeps the
      // app icon), by design, exactly like a child's refused pid.
      book.hashes[mosque.pid] = mosque.hash;
      mosqueSent = true;
      await repo.setParentPublish(book);
    } catch (_) {
      // As a children's chunk: its old hash stays and it goes out on a later run.
    }
  }
  if (uploaded === 0 && !mosqueSent) await repo.setParentPublish(book).catch(() => {}); // the pruned hashes
  return mosqueSent ? { uploaded, changed: changed.length, mosque: true } : { uploaded, changed: changed.length };
}

/**
 * The mosque item of a run: `{v: 1, logo, at}` with its pid, key and hash (core/mosque-logo.js); null when the data
 * key is missing (it never is with sync).
 * @param {unknown} dataKey the sync state's data key @param {string} logo logoDataUrl(settings.mosqueLogo) @param {number} t
 */
async function mosqueItem(dataKey, logo, t) {
  if (!(dataKey instanceof Uint8Array) || dataKey.length !== 32) return null;
  const ids = await mosqueIds(await mosqueSecret(dataKey));
  const snap = { v: 1, logo: typeof logo === 'string' && logo.startsWith('data:image/') ? logo : '', at: t };
  return { pid: ids.pid, pkey: ids.pkeyBytes, hash: await snapshotHash(snap), snap };
}

/** The version of a student's photo, for the hash: '' without one. @param {any} s */
function photoVersion(s) {
  return s.photo instanceof Blob ? `${Number(s.photoAt) || 0}:${s.photo.size}` : '';
}

/** Side (px) of the photo thumbnail in a snapshot. */
export const THUMB_PX = 96;

/**
 * A student photo as a small square thumbnail data URL for the snapshot: 96 px, WebP at 0.7 (JPEG where the browser
 * cannot write WebP), then smaller and lighter until it fits PHOTO_MAX_CHARS; '' when it cannot be made.
 * @param {Blob} blob
 * @returns {Promise<string>}
 */
export async function photoThumb(blob) {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return '';
  let src;
  try { src = await createImageBitmap(blob); } catch (_) { return ''; }
  try {
    const side = Math.min(src.width, src.height);
    if (!side) return '';
    for (const [px, q] of [[THUMB_PX, 0.7], [THUMB_PX, 0.5], [72, 0.5]]) {
      const canvas = document.createElement('canvas');
      canvas.width = px;
      canvas.height = px;
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, px, px);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, (src.width - side) / 2, (src.height - side) / 2, side, side, 0, 0, px, px);
      let url = canvas.toDataURL('image/webp', q);
      if (!url.startsWith('data:image/webp')) url = canvas.toDataURL('image/jpeg', q);
      if (isSnapshotPhoto(url)) return url;
    }
    return '';
  } finally {
    src.close?.();
  }
}

/** The mosque logo as a `data:image/` URL when it may fit a snapshot, else ''. @param {unknown} blob */
function logoDataUrl(blob) {
  if (!(blob instanceof Blob) || !blob.size || blob.size > LOGO_MAX_BLOB || typeof FileReader !== 'function') return Promise.resolve('');
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(typeof r.result === 'string' ? r.result : '');
    r.onerror = () => resolve('');
    r.readAsDataURL(blob);
  });
}
