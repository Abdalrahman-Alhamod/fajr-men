// The parent-page publisher (docs/specs/2026-12-09-parent-page-design.md): after a successful sync run, at most once
// every 30 minutes, a «مشرف» main device (every group has one; members and scanners skip, so a group's uploads do not
// grow with its devices) builds the snapshot of each live student (not deleted: the students of the app's honor board,
// every one of them has a printable card), hashes it (core/parent snapshotHash, which ignores the `at` stamp) and
// uploads, encrypted with that student's own key, only the snapshots whose hash differs from the last one this device
// uploaded. An unchanged run sends nothing (the free-tier write budget). A scan on a new day or a change on the honor
// board changes every student's snapshot (both are in it), so the 30-minute spacing bounds a scanning morning.
// The group-wide work (session days, presence, the month's ranking) is done once per run (makeSnapshotContext).
//
// Bookkeeping (repo meta `parent-publish`, device-local, cleared when the group is left): {group, at, hashes}. `at` is
// claimed before the work, so a failing run also waits 30 minutes. Hashes are stored per uploaded chunk of ≤ 100: on a
// failure the rest keep their old hashes and go out next time. A pid the server refuses (another group's) counts as
// done: retrying gets the same answer. Pids of students gone since are forgotten.
// It never throws to its caller (sync.js fires it and forgets), and never logs (keys and names stay private).

import * as repo from './repo.js';
import * as api from './sync-api.js';
import { buildSnapshot, makeSnapshotContext, parentIds, encryptSnapshot, snapshotHash } from '../core/parent.js';
import { todayYmd } from '../core/dates.js';

/** Least time between two publisher runs on one device. */
export const PUBLISH_EVERY = 30 * 60_000;
/** A logo blob larger than this never fits the 12 KB snapshot as a data URL: not even read. */
const LOGO_MAX_BLOB = 9 * 1024;
/** Students built between two yields to the event loop (with the shared context a snapshot costs well under 1 ms on a
 * laptop for 300 students and 24k records; a cheap phone is several times slower). */
const YIELD_EVERY = 20;

let running = null;

/**
 * @typedef {object} PublishOpts
 * @property {typeof fetch} [fetch]
 * @property {() => number} [now]
 * @property {(fn: () => void, ms: number) => any} [setTimeout]
 * @property {(id: any) => void} [clearTimeout]
 */

/**
 * Publish the changed parent snapshots. A call while one is running shares it.
 * @param {PublishOpts} [opts]
 * @returns {Promise<{uploaded: number, changed: number, skipped?: 'off'|'role'|'soon'|'failed'}>}  'role': not a main  `changed`: snapshots
 *   that differed from the last upload; `uploaded`: those the server answered for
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

/** @param {PublishOpts} o */
async function publish(o) {
  const now = o.now || (() => Date.now());
  const state = await repo.getSyncState();
  if (!state) return { uploaded: 0, changed: 0, skipped: /** @type {const} */ ('off') };
  if (state.role !== 'main') return { uploaded: 0, changed: 0, skipped: /** @type {const} */ ('role') };
  const t = now();
  const prev = await repo.getParentPublish();
  const same = prev && prev.group === state.group;
  if (same && Number.isFinite(prev.at) && t >= prev.at && t - prev.at < PUBLISH_EVERY) {
    return { uploaded: 0, changed: 0, skipped: /** @type {const} */ ('soon') };
  }
  /** @type {Record<string, string>} */
  const old = same && prev.hashes && typeof prev.hashes === 'object' ? prev.hashes : {};
  const book = { group: state.group, at: t, hashes: { ...old } };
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
    const [hash, ids] = await Promise.all([snapshotHash(snap), parentIds(state.dataKey, student.id)]);
    live[ids.pid] = old[ids.pid];
    if (old[ids.pid] !== hash) changed.push({ pid: ids.pid, pkey: ids.pkeyBytes, hash, snap });
  }
  // Forget the students gone since (their pids would never be asked again).
  book.hashes = Object.fromEntries(Object.entries(live).filter(([, h]) => h !== undefined));

  const call = { server: state.server, token: state.token, fetch: o.fetch, setTimeout: o.setTimeout, clearTimeout: o.clearTimeout };
  let uploaded = 0;
  try {
    for (let i = 0; i < changed.length; i += api.MAX_PARENT_ITEMS) {
      const part = changed.slice(i, i + api.MAX_PARENT_ITEMS);
      const items = await Promise.all(part.map(async (c) => ({ pid: c.pid, data: await encryptSnapshot(c.pkey, c.snap), updatedAt: t })));
      await api.putParent(call, items); // a refused pid is another group's: done all the same, never retried
      for (const c of part) book.hashes[c.pid] = c.hash;
      uploaded += part.length;
      if (!(await repo.setParentPublish(book))) break; // the group was left meanwhile
    }
  } catch (_) {
    // Offline, rate limited, …: what was not sent keeps its old hash and goes out on a later run.
  }
  if (uploaded === 0) await repo.setParentPublish(book).catch(() => {}); // the pruned hashes
  return { uploaded, changed: changed.length };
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
