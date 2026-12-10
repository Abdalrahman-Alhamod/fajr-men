// IndexedDB repository: the only module that reads/writes app data.
// Every mutation stamps updatedAt + deviceId; deletes are tombstones (deleted:true) except resetAttendance.
// Sync (spec §5.3, §5.6): while a sync state is stored, every mutation takes its stamps from the hybrid clock and
// queues the keys of the synced records it changed in the `outbox` store, in the same transaction (syncIn below).
// The sync-only operations (outbox, readForPush, applyRemote, queueAll) live in repo-sync.js and are re-exported.

import { cleanSocialLinks } from '../core/social.js';
import { openDb, req, withTx } from './db.js';
import { todayYmd, compareYmd, isValidYmd } from '../core/dates.js';
import { nameKey, DUPLICATE_NAME } from '../core/names.js';
import { newStudentId, isStudentId } from '../core/ids.js';
import { parseStudentQr } from '../core/qr-payload.js';
import { buildBackup, validateBackup, isLogoDataUrl, isPhotoDataUrl, MAX_LOGO_CHARS, cleanPhotoDisplay } from '../core/backup.js';
import { mergeData } from '../core/merge.js';
import { canonical, joinAttendance, nextStamp, STUB_STAMP, resetDrops } from '../core/sync-join.js';
import { planDayAttendance } from '../core/attendance.js';
import { isValidCountryCode, cleanTemplates } from '../core/whatsapp.js';
import { PER_IMAGE, cleanPerImage } from '../core/pages.js';
import { DEFAULT_LAYOUT, legacyLayoutPatch } from '../core/card-layouts.js';

const SETTINGS_KEY = 'app';
const ALL = ['students', 'attendance', 'settings'];
const NOT_FOUND = 'الطالب غير موجود';
const FUTURE = 'لا يمكن تسجيل الحضور في تاريخ لاحق';
const STOP_SYNC_FIRST = 'أوقف المزامنة أولاً';
const MEMBER_RESET = 'إعادة ضبط الحضور من الجهاز الرئيسي فقط';
/** Said when a «ماسح» device tries an edit only a «مشرف» may make (ui/sync-gate.js shows it on those screens). */
export const SCANNER_ONLY_TEXT = 'هذا الجهاز للمسح فقط — اطلب من المشرف إجراء التعديل';

const DEFAULTS = Object.freeze({
  mosqueName: '', mosqueLogo: null, primaryCalendar: 'hijri', hijriOffset: 0, theme: 'auto',
  sound: true, vibrate: true, deviceId: null, lastBackupAt: null, resetAt: null,
  // QR cards page (device-local): print layout (new installs: the standard badge, portrait; a layout stored by an
  // older version moves to its new value once, see getSettings), crop marks, halaqa on the card, lanyard
  // punch-hole guide on badges.
  cardLayout: DEFAULT_LAYOUT, cardCutMarks: true, cardHalaqaLine: false, cardPunchMark: true, cardBack: false,
  // the card back prints the QR of the mosque page (mosque/: the name and every link), on by default (device-local;
  // replaces the 1.9 `cardBackLink` choice, whose «بلا رمز» reads as off)
  cardBackMosque: true, shareTime: true, shareNames: 'full', waAllNames: false,
  // Where student photos are shown (shared, travels in backups): scan screen, printed cards, boards, lists.
  photoDisplay: Object.freeze({ scan: true, cards: true, boards: true, lists: true }),
  // Students per shared board/report image (shared, travels in backups; 5–40, see js/core/pages.js).
  studentsPerImage: PER_IMAGE.def,
  // WhatsApp: country calling code ('' | 1–4 digits) for parent numbers written with a leading 0, and the
  // user's message templates ({groupDaily?, parentAbsent?, parentPresent?, parentReport?}; missing = default).
  countryCode: '', messageTemplates: null, socialLinks: null,
  // The sync server entered on this device before creating a group (device-local; never in backups).
  syncServer: '',
  // Order of the students list: name | added | edited | most | least (device-local; unknown reads as name).
  studentsSort: 'name',
  // «تجهيز البرنامج» (device-local): the setup list was hidden (no first-run landing), and when the cards were last
  // printed (the «تم» on the list since 1.7.0; a print and a ZIP also write it since 1.8.0).
  setupDismissed: false, cardsPrintedAt: null,
});
// Device-local settings kept on "replace" import (never written to backup files).
const LOCAL_KEYS = ['deviceId', 'theme', 'sound', 'vibrate', 'lastBackupAt', 'cardLayout', 'cardCutMarks', 'cardHalaqaLine', 'cardPunchMark', 'cardBack', 'cardBackMosque', 'shareTime', 'shareNames', 'waAllNames', 'syncServer', 'studentsSort', 'setupDismissed', 'cardsPrintedAt'];
// Settings carried by the backup file (mosqueLogo travels too, as a data URL: see export/importBackup).
const FILE_KEYS = ['mosqueName', 'primaryCalendar', 'hijriOffset', 'resetAt', 'countryCode', 'messageTemplates', 'photoDisplay', 'studentsPerImage', 'socialLinks'];
// Settings synced between the devices of a mosque, one `setting:<name>` record each (resetAt travels as `reset:`).
const SYNC_SETTING_KEYS = Object.freeze([...FILE_KEYS.filter((k) => k !== 'resetAt'), 'mosqueLogo']);
// Stores every queueing transaction adds: `meta` (sync state, clock, settings stamps) and `outbox`.
const SYNC = ['meta', 'outbox'];

let db = null;
let deviceId = null;
let syncOn = false; // cached: a sync state is stored (refreshed by every queueing transaction)

// ---------- attendance read cache ----------
// Reading every attendance record is the app's most frequent query (each screen, the backup reminder after
// every scan) and the slowest: IndexedDB needs ~0.8 s to hand back 1000 students × 1 year (~190k records).
// So the records are kept in memory once read: this tab's writes update the cache after their transaction
// commits, and other tabs (same database) announce their writes on a BroadcastChannel, which drops the cache.
// Without BroadcastChannel (old browsers) nothing is cached. `cacheGen` changes on every write so a read that
// overlapped a write never installs a stale snapshot. Cached records are frozen (shared between callers).
let cache = null; // Map id → frozen record (tombstones included)
let cacheGen = 0;
let channel = null;

function dropCache() { cache = null; cacheGen++; }
function postSync() { try { channel?.postMessage('sync'); } catch (_) { /* closed */ } }
/** Called when an attendance write starts: overlapping reads must not install their snapshot. */
function beginWrite() { cacheGen++; }
/** After a committed write: apply the written records (or drop everything) and tell the other tabs. */
function endWrite(records = null) {
  cacheGen++;
  if (!records) cache = null;
  else if (cache) for (const r of records) cache.set(r.id, Object.freeze({ ...r }));
  try { channel?.postMessage('attendance'); } catch (_) { /* closed */ }
}
function openChannel(name) {
  channel?.close();
  channel = null;
  if (typeof BroadcastChannel !== 'function') return;
  channel = new BroadcastChannel(`fajr-data:${name}`);
  channel.onmessage = (e) => {
    if (e.data === 'sync') { loadSyncFlag().catch(() => {}); return; }
    dropCache();
  };
}

export const DB_CLOSED_TEXT = 'تم تحديث قاعدة البيانات في نافذة أخرى — أعد تحميل التطبيق';
let closedElsewhere = false;

function need() {
  if (!db) throw new Error(closedElsewhere ? DB_CLOSED_TEXT : 'Repository not initialised: call initRepo() first');
  return db;
}
const tx = (stores, mode, fn) => withTx(need(), stores, mode, fn);
const ms = (now) => (now instanceof Date ? now.getTime() : Number(now));
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const str = (v) => (typeof v === 'string' ? v.trim() : '');
const photoOf = (p) => (p instanceof Blob ? p : null);
// Same photo: both none, or same type and size (sameShape) and the same bytes (sameBlob, async).
const sameShape = (a, b) => (!a || !b ? !a && !b : a.size === b.size && a.type === b.type);
async function sameBlob(a, b) {
  if (!a || !b) return !a && !b;
  if (!sameShape(a, b)) return false;
  const [x, y] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
  const u = new Uint8Array(x), v = new Uint8Array(y);
  for (let i = 0; i < u.length; i++) if (u[i] !== v[i]) return false;
  return true;
}

function checkYmd(ymd) {
  if (!isValidYmd(ymd)) throw new Error('تاريخ غير صالح');
}
function checkName(name) {
  const n = str(name);
  if (!n) throw new Error('الاسم مطلوب');
  return n;
}

async function readSettingsIn(t) {
  return settingsOf(await req(t.objectStore('settings').get(SETTINGS_KEY)));
}
/** The settings of a stored row (or none), defaults filled in and values cleaned. */
export function settingsOf(row) {
  const { key, ...rest } = row || {};
  const s = { ...DEFAULTS, ...rest };
  s.photoDisplay = cleanPhotoDisplay(s.photoDisplay);
  s.studentsPerImage = cleanPerImage(s.studentsPerImage);
  s.socialLinks = cleanSocialLinks(s.socialLinks);
  delete s.cardParentQr; // the removed 1.9 pre-release setting
  delete s.cardHalaqa; // before 1.10.5 (on by default): the halaqa line is now `cardHalaqaLine`, off until turned on
  // 1.9's «الرابط على ظهر البطاقة»: «بلا رمز» ('none') is the mosque page switch off; any link choice is on.
  if (!('cardBackMosque' in rest) && rest.cardBackLink === 'none') s.cardBackMosque = false;
  s.cardBackMosque = s.cardBackMosque !== false;
  delete s.cardBackLink;
  // a layout stored by an older version reads as its new value (and the wallet cards' punch mark off) until
  // getSettings saves the move
  Object.assign(s, legacyLayoutPatch(s.cardLayout));
  return s;
}
function writeSettingsIn(t, s) {
  return req(t.objectStore('settings').put({ ...s, key: SETTINGS_KEY }));
}

// ---------- sync bookkeeping ----------

/**
 * @typedef {object} SyncTx  sync bookkeeping of one transaction (which must include `meta` and `outbox`)
 * @property {boolean} on
 * @property {import('../types.js').SyncState|null} state
 * @property {{key: 'clock', last: number}} clock
 * @property {(base?: number) => number} stamp   a new `updatedAt`: `base` with sync off, else the hybrid clock
 * @property {(key: string) => void} queue      remember a changed synced record (outbox row written by done())
 * @property {Set<string>} keys
 * @property {(ts: number) => void} observe     a stamp seen on a pulled record (the clock moves past it)
 * @property {() => Promise<void>} done         write the clock and the outbox rows (before the transaction ends)
 */

/**
 * Open the sync bookkeeping of a transaction. With sync off nothing is ever written: `stamp(base)` returns `base`
 * (data exactly as before sync existed) and `queue` does nothing. With sync on, every stamp comes from the hybrid
 * clock (core/sync-join.nextStamp, persisted in meta `clock`) and `done()` writes `{key, stamp}` to the outbox for
 * every queued key, `stamp` being the last stamp of this transaction (ackOutbox compares it).
 * @param {IDBTransaction} t
 * @returns {Promise<SyncTx>}
 */
async function syncIn(t) {
  const meta = t.objectStore('meta');
  const row = await req(meta.get('sync'));
  syncOn = !!row;
  const clock = (row && await req(meta.get('clock'))) || { key: 'clock', last: 0 };
  const keys = new Set();
  let last = 0, moved = false;
  const state = row ? (({ key: _k, ...rest }) => rest)(row) : null;
  const ctx = {
    on: !!row, state, clock, keys,
    stamp(base = Date.now()) {
      if (!row) return base;
      last = nextStamp(clock, base);
      moved = true;
      return last;
    },
    // Only a main pushes a reset (the server refuses it from others), so `reset:` is never queued elsewhere; a
    // scanner pushes days only, so nothing else is ever queued there (its join upload, a restore, a card stub).
    queue(key) {
      if (!row) return;
      if (key === 'reset:' && row.role !== 'main') return;
      if (row.role === 'scanner' && !String(key).startsWith('day:')) return;
      keys.add(key);
    },
    observe(ts) {
      if (row && Number.isFinite(ts) && ts > (Number(clock.last) || 0)) { clock.last = ts; moved = true; }
    },
    async done() {
      if (!row) return;
      if (keys.size && !last) ctx.stamp();
      if (moved) await req(meta.put(clock));
      const box = t.objectStore('outbox');
      for (const key of keys) await req(box.put({ key, stamp: last }));
      // The sync engine's "after a local write" trigger (it ignores the ones its own applyRemote causes).
      if (keys.size && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('fajr:outbox'));
    },
  };
  return ctx;
}

/**
 * A scanner device («ماسح», the role stored in IndexedDB) records attendance only. The UI hides every other edit,
 * but the role it knows can lag the stored one by a moment (a demotion learned by a pull): this guard refuses a
 * student, photo or synced-setting write there, so it is never stored as an edit the server would refuse. The
 * error has `code: 'scanner_only'`.
 * @param {SyncTx} s
 */
function refuseOnScanner(s) {
  if (s.state?.role !== 'scanner') return;
  const e = new Error(SCANNER_ONLY_TEXT);
  /** @type {any} */ (e).code = 'scanner_only';
  throw e;
}

/** The per-key stamps of the synced settings (meta `stamps`); a key never changed while synced has none. */
async function stampsIn(t) {
  return (await req(t.objectStore('meta').get('stamps'))) || { key: 'stamps', settings: {} };
}

// Stamp and queue the synced settings whose value differs between `before` and `after` (the logo by identity:
// a Blob is replaced, never edited). Nothing happens with sync off.
async function stampSettingsIn(t, s, before, after) {
  if (!s.on) return;
  const norm = (k, v) => (k === 'messageTemplates' ? cleanTemplates(v) : k === 'socialLinks' ? cleanSocialLinks(v) : v);
  const changed = SYNC_SETTING_KEYS.filter((k) => (k === 'mosqueLogo'
    ? (before[k] ?? null) !== (after[k] ?? null)
    : canonical(norm(k, before[k])) !== canonical(norm(k, after[k]))));
  if (!changed.length) return;
  const stamps = await stampsIn(t);
  const at = s.stamp(Date.now());
  for (const k of changed) { stamps.settings[k] = at; s.queue(`setting:${k}`); }
  await req(t.objectStore('meta').put(stamps));
}

// Queue every synced record (first upload, merge restore): students, their photos, the dates that have attendance
// (unique keys of the `date` index: one cursor step per day, records never loaded), the synced settings and the
// reset. Returns the number of keys queued.
async function queueAllIn(t, s) {
  if (!s.on) return 0;
  for (const st of await req(t.objectStore('students').getAll())) {
    s.queue(`student:${st.id}`);
    if (st.photo instanceof Blob || st.photoAt != null) s.queue(`photo:${st.id}`);
  }
  await new Promise((resolve, reject) => {
    const c = t.objectStore('attendance').index('date').openKeyCursor(null, 'nextunique');
    c.onsuccess = () => {
      const cur = c.result;
      if (!cur) { resolve(); return; }
      s.queue(`day:${cur.key}`);
      cur.continue();
    };
    c.onerror = () => reject(c.error);
  });
  for (const k of SYNC_SETTING_KEYS) s.queue(`setting:${k}`);
  if ((await readSettingsIn(t)).resetAt != null) s.queue('reset:');
  return s.keys.size;
}

async function loadSyncFlag() {
  const d = db;
  if (!d) return;
  const key = await withTx(d, ['meta'], 'readonly', (t) => req(t.objectStore('meta').getKey('sync')));
  if (d === db) syncOn = key !== undefined;
}

/**
 * True while this device is part of a sync group (a cached flag: refreshed by every write, by setSyncState and
 * by other tabs' changes).
 * @returns {boolean}
 */
export function syncEnabled() {
  return syncOn;
}

// ---------- lifecycle ----------

/**
 * Open the database (closing any previous one) and make sure this device has a `deviceId`. Must run
 * before any other repo call; tests pass their own database name.
 * @param {string} [dbName]
 * @returns {Promise<void>}
 */
export async function initRepo(dbName = 'fajr-attendance') {
  closeRepo();
  const handle = await openDb(dbName, {
    // Another tab upgraded or deleted the database: this connection is closed, so drop the handle (every
    // later read/write fails with DB_CLOSED_TEXT instead of an obscure error) and let the app tell the user.
    onVersionChange() {
      if (db !== handle) return;
      db = null;
      closedElsewhere = true;
      dropCache();
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('fajr:db-closed'));
    },
  });
  db = handle;
  closedElsewhere = false;
  openChannel(dbName);
  deviceId = await withTx(handle, ['settings'], 'readwrite', async (t) => {
    const s = await readSettingsIn(t);
    if (!s.deviceId) {
      s.deviceId = crypto.randomUUID();
      await writeSettingsIn(t, s);
    }
    return s.deviceId;
  });
  await loadSyncFlag();
}

/**
 * Close the database and drop the attendance cache (tests; safe to call twice).
 * @returns {void}
 */
export function closeRepo() {
  if (db) db.close();
  db = null;
  deviceId = null;
  syncOn = false;
  channel?.close();
  channel = null;
  dropCache();
}

// ---------- settings ----------

/**
 * The settings with defaults filled in.
 * @returns {Promise<import('../types.js').Settings>}
 */
export async function getSettings() {
  const row = await tx(['settings'], 'readonly', (t) => req(t.objectStore('settings').get(SETTINGS_KEY)));
  if (!legacyLayoutPatch(row?.cardLayout)) return settingsOf(row);
  // A layout stored by an older version: save its new value once (device-local keys, nothing to sync), so a
  // punch mark turned back on later stays on.
  return tx(['settings'], 'readwrite', async (t) => {
    const s = await readSettingsIn(t);
    await writeSettingsIn(t, s);
    return s;
  });
}

/**
 * Merge `patch` into the settings and return the result. `deviceId` cannot be changed; `mosqueLogo` must be
 * a non-empty Blob (else null); `countryCode` is validated; `messageTemplates` is cleaned (defaults removed).
 * @param {Partial<import('../types.js').Settings>} [patch]
 * @returns {Promise<import('../types.js').Settings>}
 * @throws {Error} «رمز الدولة غير صالح»
 */
export function saveSettings(patch = {}) {
  return tx(['settings', ...SYNC], 'readwrite', async (t) => {
    const s = await syncIn(t);
    const cur = await readSettingsIn(t);
    const { deviceId: _d, key: _k, ...rest } = patch;
    // A scanner keeps its device-local settings; anything else is the mosque's.
    if (Object.keys(rest).some((k) => !LOCAL_KEYS.includes(k))) refuseOnScanner(s);
    if ('mosqueLogo' in rest) rest.mosqueLogo = rest.mosqueLogo instanceof Blob && rest.mosqueLogo.size ? rest.mosqueLogo : null;
    if ('countryCode' in rest && !isValidCountryCode(rest.countryCode)) throw new Error('رمز الدولة غير صالح');
    if ('messageTemplates' in rest) rest.messageTemplates = cleanTemplates(rest.messageTemplates);
    if ('photoDisplay' in rest) rest.photoDisplay = cleanPhotoDisplay({ ...cur.photoDisplay, ...(rest.photoDisplay || {}) });
    if ('studentsPerImage' in rest) rest.studentsPerImage = cleanPerImage(rest.studentsPerImage);
    if ('socialLinks' in rest) rest.socialLinks = cleanSocialLinks(rest.socialLinks);
    const next = { ...cur, ...rest };
    await writeSettingsIn(t, next);
    await stampSettingsIn(t, s, cur, next);
    await s.done();
    return next;
  });
}

// ---------- students ----------

/**
 * All students (tombstones only with includeDeleted).
 * @param {{includeDeleted?: boolean}} [opts]
 * @returns {Promise<import('../types.js').Student[]>}
 */
export async function listStudents({ includeDeleted = false } = {}) {
  const all = await tx(['students'], 'readonly', (t) => req(t.objectStore('students').getAll()));
  return includeDeleted ? all : all.filter((s) => !s.deleted);
}

/**
 * One student, or null when unknown (or deleted, unless includeDeleted).
 * @param {string} id
 * @param {{includeDeleted?: boolean}} [opts]
 * @returns {Promise<import('../types.js').Student|null>}
 */
export async function getStudent(id, { includeDeleted = false } = {}) {
  const s = await tx(['students'], 'readonly', (t) => req(t.objectStore('students').get(String(id))));
  if (!s || (s.deleted && !includeDeleted)) return null;
  return s;
}

// Throws when another live student already has this name (Arabic-folded). `exceptId` is the student being renamed.
async function checkUniqueName(store, name, exceptId) {
  const key = nameKey(name);
  const all = await req(store.getAll());
  if (all.some((s) => !s.deleted && s.id !== exceptId && nameKey(s.name) === key)) throw new Error(DUPLICATE_NAME);
}

// A student without the card-stub mark (sync-join: a stub made by a scan never wins over a real version). Every
// edit by the user goes through it.
const notStub = ({ fromCard: _f, ...rest }) => rest;

async function createIn(t, s, { name, photo, parentPhone, birthDate, halaqa, id, registeredOn } = {}, now, { allowDuplicate = false, fromCard = false } = {}) {
  const store = t.objectStore('students');
  if (id != null) {
    if (!isStudentId(id)) throw new Error('رقم الطالب غير صالح');
    if (await req(store.getKey(id)) !== undefined) throw new Error('رقم الطالب مستخدم');
  } else {
    id = newStudentId(new Set(await req(store.getAllKeys())));
  }
  const checked = checkName(name);
  if (!allowDuplicate) await checkUniqueName(store, checked, id);
  const student = {
    id,
    name: checked,
    photo: photoOf(photo),
    parentPhone: str(parentPhone),
    birthDate: str(birthDate),
    halaqa: str(halaqa),
    registeredOn: registeredOn ?? todayYmd(new Date(now)),
    createdAt: now,
    updatedAt: now,
    deleted: false,
    deviceId,
  };
  if (fromCard) {
    // Made from a card's id and name only (scan of an unknown card): stamped below any real version (STUB_STAMP),
    // so it never replaces another phone's record of the student. createdAt stays the real time.
    student.fromCard = true;
    student.updatedAt = STUB_STAMP;
  }
  if (student.photo) student.photoAt = now; // the photo's own version (it syncs as a separate record)
  checkYmd(student.registeredOn);
  await req(store.put(student));
  s.queue(`student:${id}`);
  if (student.photo) s.queue(`photo:${id}`);
  return student;
}

/**
 * Add a student. `id` is generated unless given (scan of an unknown card); `registeredOn` defaults to today.
 * @param {{name: string, photo?: Blob|null, parentPhone?: string, birthDate?: string, halaqa?: string, id?: string, registeredOn?: string}} [fields]
 * @returns {Promise<import('../types.js').Student>}
 * @throws {Error} «الاسم مطلوب», «يوجد طالب بهذا الاسم — اكتب الاسم الثلاثي», «رقم الطالب مستخدم», «رقم الطالب غير صالح», «تاريخ غير صالح»
 */
export function createStudent(fields = {}) {
  const now = Date.now();
  return tx(['students', ...SYNC], 'readwrite', async (t) => {
    const s = await syncIn(t);
    refuseOnScanner(s);
    const student = await createIn(t, s, fields, s.stamp(now));
    await s.done();
    return student;
  });
}

/**
 * Add many students at once (spreadsheet import, views/student-import.js): ONE transaction through createIn, so
 * every student gets the same validation, a new id, `registeredOn` today, the device id and its outbox entry.
 * The unique-name check runs inside the transaction (against the live students and the earlier items), so a
 * student added meanwhile (another tab, a sync pull) refuses the whole import. Any failure saves nothing.
 * @param {{name: string, halaqa?: string, parentPhone?: string, birthDate?: string}[]} items
 * @returns {Promise<import('../types.js').Student[]>}
 * @throws {Error} «يوجد طالب باسم «…» — لم يُضف أي طالب», or a createStudent error prefixed with the name
 */
export function importStudents(items = []) {
  const list = Array.from(items || []);
  if (!list.length) return Promise.resolve([]);
  const now = Date.now();
  return tx(['students', ...SYNC], 'readwrite', async (t) => {
    const s = await syncIn(t);
    refuseOnScanner(s);
    const all = await req(t.objectStore('students').getAll());
    const taken = new Set(all.filter((x) => !x.deleted).map((x) => nameKey(x.name)));
    const ids = new Set(all.map((x) => x.id));
    const at = s.stamp(now);
    const made = [];
    for (const item of list) {
      const name = str(item?.name);
      const key = nameKey(name);
      if (key && taken.has(key)) throw new Error(`يوجد طالب باسم «${name}» — لم يُضف أي طالب`);
      taken.add(key);
      const id = newStudentId(ids);
      ids.add(id);
      const fields = { name, halaqa: item?.halaqa, parentPhone: item?.parentPhone, birthDate: item?.birthDate, id };
      try {
        made.push(await createIn(t, s, fields, at, { allowDuplicate: true })); // names checked above, in one pass
      } catch (err) {
        throw new Error(name ? `«${name}»: ${err.message} — لم يُضف أي طالب` : `${err.message} — لم يُضف أي طالب`);
      }
    }
    await s.done();
    return made;
  });
}

/**
 * Change a student's fields (only the keys present in `patch`); stamps updatedAt/deviceId.
 * @param {string} id
 * @param {Partial<Pick<import('../types.js').Student, 'name'|'photo'|'parentPhone'|'birthDate'|'halaqa'|'registeredOn'>>} [patch]
 * @returns {Promise<import('../types.js').Student>}
 * @throws {Error} «الطالب غير موجود» and the createStudent validation errors
 */
export async function updateStudent(id, patch = {}) {
  // Blob bytes are read before the transaction opens (awaiting anything but IndexedDB inside it would end it).
  let samePhoto = false;
  if ('photo' in patch) {
    const before = await getStudent(id);
    samePhoto = await sameBlob(before?.photo, photoOf(patch.photo));
  }
  return tx(['students', ...SYNC], 'readwrite', async (t) => {
    const s = await syncIn(t);
    refuseOnScanner(s);
    const store = t.objectStore('students');
    const cur = await req(store.get(String(id)));
    if (!cur || cur.deleted) throw new Error(NOT_FOUND);
    // Each patched field is cleaned as on save and compared with the stored value; nothing differs = not an edit.
    const clean = {};
    if ('name' in patch) clean.name = checkName(patch.name);
    for (const k of ['parentPhone', 'birthDate', 'halaqa']) if (k in patch) clean[k] = str(patch[k]);
    if ('registeredOn' in patch) { checkYmd(patch.registeredOn); clean.registeredOn = patch.registeredOn; }
    const fieldsChanged = Object.keys(clean).some((k) => (cur[k] ?? '') !== clean[k]);
    const photoChanged = 'photo' in patch && !(samePhoto && sameShape(cur.photo, photoOf(patch.photo)));
    if (!fieldsChanged && !photoChanged) return cur;
    if (clean.name !== undefined && clean.name !== cur.name) await checkUniqueName(store, clean.name, cur.id);
    // Any change but the photo (its own record) makes the student real: a card stub no longer.
    const next = fieldsChanged ? notStub(cur) : { ...cur };
    Object.assign(next, clean);
    if (photoChanged) next.photo = photoOf(patch.photo);
    next.updatedAt = s.stamp(Date.now());
    next.deviceId = deviceId;
    if (photoChanged) { next.photoAt = next.updatedAt; s.queue(`photo:${cur.id}`); }
    await req(store.put(next));
    s.queue(`student:${cur.id}`);
    await s.done();
    return next;
  });
}

/**
 * Soft-delete a student and all of their attendance (tombstones, so merges never revive them).
 * @param {string} id
 * @returns {Promise<void>}
 * @throws {Error} «الطالب غير موجود»
 */
export async function deleteStudent(id) {
  beginWrite();
  try {
    return await deleteStudentTx(id);
  } finally { endWrite(); }
}
function deleteStudentTx(id) {
  return tx(['students', 'attendance', ...SYNC], 'readwrite', async (t) => {
    const s = await syncIn(t);
    refuseOnScanner(s);
    const students = t.objectStore('students');
    const cur = await req(students.get(String(id)));
    if (!cur) throw new Error(NOT_FOUND);
    const now = s.stamp(Date.now());
    await req(students.put({ ...notStub(cur), deleted: true, updatedAt: now, deviceId }));
    s.queue(`student:${cur.id}`);
    const att = t.objectStore('attendance');
    const recs = await req(att.index('studentId').getAll(cur.id));
    for (const r of recs) {
      if (r.deleted) continue;
      await req(att.put({ ...r, deleted: true, updatedAt: now, deviceId }));
      s.queue(`day:${r.date}`);
    }
    await s.done();
  });
}

/**
 * Rename a halaqa on every live student that has it.
 * @param {string} oldName
 * @param {string} newName
 * @returns {Promise<number>} students changed
 */
export function renameHalaqa(oldName, newName) {
  const from = str(oldName);
  const to = str(newName);
  return tx(['students', ...SYNC], 'readwrite', async (t) => {
    if (from === to) return 0;
    const sync = await syncIn(t);
    refuseOnScanner(sync);
    const store = t.objectStore('students');
    let now = null;
    let n = 0;
    for (const s of await req(store.getAll())) {
      if (s.deleted || s.halaqa !== from) continue;
      now ??= sync.stamp(Date.now());
      await req(store.put({ ...notStub(s), halaqa: to, updatedAt: now, deviceId }));
      sync.queue(`student:${s.id}`);
      n++;
    }
    await sync.done();
    return n;
  });
}

// ---------- attendance ----------

/**
 * All attendance records (tombstones only with includeDeleted). Served from an in-memory cache after the
 * first read (see "attendance read cache" above): the records are frozen and shared — copy before changing.
 * @param {{includeDeleted?: boolean}} [opts]
 * @returns {Promise<import('../types.js').Attendance[]>}
 */
export async function listAttendance({ includeDeleted = false } = {}) {
  let all;
  if (cache) all = [...cache.values()];
  else {
    const gen = cacheGen;
    all = await tx(['attendance'], 'readonly', (t) => req(t.objectStore('attendance').getAll()));
    all.forEach(Object.freeze);
    if (channel && gen === cacheGen) cache = new Map(all.map((r) => [r.id, r]));
  }
  return includeDeleted ? all : all.filter((r) => !r.deleted);
}

// Mark `student` (an active record) present inside an open readwrite transaction. Written records are pushed
// to `written` (applied to the read cache once the transaction has committed).
async function markIn(t, s, student, ymd, method, nowDate, written) {
  if (compareYmd(ymd, student.registeredOn) < 0) return 'before-registration';
  const store = t.objectStore('attendance');
  const id = `${student.id}_${ymd}`;
  const cur = await req(store.get(id));
  if (cur && !cur.deleted) return 'already';
  const rec = newRecord(student.id, ymd, method, nowDate, s.stamp(nowDate.getTime()));
  await req(store.put(rec));
  s.queue(`day:${ymd}`);
  written.push(rec);
  return 'added';
}

// A new attendance record, or the revival of a tombstone (same id): createdAt = now so an older resetAt never
// drops it on merge. `time` is the clock time only when the entry is made on its own day; a back-dated entry
// has no time (''). `now` is the stamp (createdAt = updatedAt; the hybrid clock while synced, so a reset seen
// from a device with a faster clock never drops a later scan).
function newRecord(studentId, ymd, method, nowDate, now = nowDate.getTime()) {
  return {
    id: `${studentId}_${ymd}`, studentId, date: ymd, time: ymd === todayYmd(nowDate) ? hhmm(nowDate) : '', method,
    deviceId, createdAt: now, updatedAt: now, deleted: false,
  };
}

/**
 * Record a student present on a day (manual entry, or a scan in tests). A cancelled record is revived. The record's
 * `time` is the local HH:MM of `now` when `ymd` is now's day, else '' (back-dated entry).
 * @param {string} studentId
 * @param {string} ymd
 * @param {'scan'|'manual'} method
 * @param {Date|number} [now] time stamp
 * @returns {Promise<'added'|'already'|'before-registration'>}
 * @throws {Error} «الطالب غير موجود», «تاريخ غير صالح», «طريقة تسجيل غير صالحة», «لا يمكن تسجيل الحضور في تاريخ لاحق»
 */
export async function markPresent(studentId, ymd, method, now = new Date()) {
  checkYmd(ymd);
  if (method !== 'scan' && method !== 'manual') throw new Error('طريقة تسجيل غير صالحة');
  const nowDate = new Date(ms(now));
  if (compareYmd(ymd, todayYmd()) > 0) throw new Error(FUTURE); // the device's real day (`now` only stamps)
  const written = [];
  beginWrite();
  try {
    const status = await tx(['students', 'attendance', ...SYNC], 'readwrite', async (t) => {
      const sync = await syncIn(t);
      const s = await req(t.objectStore('students').get(String(studentId)));
      if (!s || s.deleted) throw new Error(NOT_FOUND);
      const r = await markIn(t, sync, s, ymd, method, nowDate, written);
      await sync.done();
      return r;
    });
    endWrite(written);
    return status;
  } catch (err) { endWrite(); throw err; }
}

/**
 * Cancel a day's attendance (tombstone). No-op when there is none.
 * @param {string} studentId
 * @param {string} ymd
 * @returns {Promise<void>}
 */
export async function unmarkPresent(studentId, ymd) {
  checkYmd(ymd);
  const written = [];
  beginWrite();
  try {
    await tx(['attendance', ...SYNC], 'readwrite', async (t) => {
      const s = await syncIn(t);
      const store = t.objectStore('attendance');
      const cur = await req(store.get(`${studentId}_${ymd}`));
      if (!cur || cur.deleted) return;
      const rec = { ...cur, deleted: true, updatedAt: s.stamp(Date.now()), deviceId };
      await req(store.put(rec));
      s.queue(`day:${ymd}`);
      written.push(rec);
      await s.done();
    });
    endWrite(written);
  } catch (err) { endWrite(); throw err; }
}

/**
 * Bulk edit of one day's attendance («تعديل حضور هذا اليوم», back-dated entry) as a DELTA: `add` = students the
 * user checked, `remove` = students the user unchecked (relative to what the edit screen showed). The change is
 * re-planned against the stored records inside ONE transaction over students and attendance
 * (core/attendance.planDayAttendance), so students not in either list are never written: a scan or a cancellation
 * made meanwhile (another tab) survives. Writes new or revived records (method 'manual'; time = the clock time when
 * `ymd` is today, else ''), tombstones for removed students who counted as present, and — with `moveRegistration` —
 * moves `registeredOn` back to `ymd` for added students registered after it (otherwise they are skipped). Adding a
 * student already present / removing one not present is a no-op; deleted/unknown ids are ignored. Updates the read
 * cache and tells the other tabs.
 * @param {string} ymd today or a past day
 * @param {{add?: string[], remove?: string[]}} delta
 * @param {{moveRegistration?: boolean, now?: Date|number}} [opts]
 * @returns {Promise<{added: number, removed: number, moved: number, skipped: number}>}
 * @throws {Error} «تاريخ غير صالح», «لا يمكن تسجيل الحضور في تاريخ لاحق», «قائمة الطلاب غير صالحة»
 */
export async function setDayAttendance(ymd, delta, { moveRegistration = false, now = new Date() } = {}) {
  checkYmd(ymd);
  const nowDate = new Date(ms(now));
  if (compareYmd(ymd, todayYmd()) > 0) throw new Error(FUTURE); // the device's real day (`now` only stamps)
  const { add = [], remove = [] } = delta && typeof delta === 'object' ? delta : {};
  if (!delta || typeof delta !== 'object' || Array.isArray(delta) || !Array.isArray(add) || !Array.isArray(remove)) {
    throw new Error('قائمة الطلاب غير صالحة');
  }
  const ids = { add: add.map(String), remove: remove.map(String) };
  const written = [];
  beginWrite();
  try {
    const result = await tx(['students', 'attendance', ...SYNC], 'readwrite', async (t) => {
      const s = await syncIn(t);
      const students = t.objectStore('students');
      const att = t.objectStore('attendance');
      const all = await req(students.getAll());
      const day = await req(att.index('date').getAll(ymd));
      // A scanner pushes days only: moving a registration is a student edit, so those students are skipped.
      const plan = planDayAttendance(all, day, ymd, ids, { moveRegistration: moveRegistration && s.state?.role !== 'scanner' });
      const changes = plan.move.length + plan.write.length + plan.remove.length;
      const t0 = changes ? s.stamp(nowDate.getTime()) : nowDate.getTime();
      const byId = new Map(all.map((s) => [s.id, s]));
      for (const id of plan.move) {
        await req(students.put({ ...byId.get(id), registeredOn: ymd, updatedAt: t0, deviceId }));
        s.queue(`student:${id}`);
      }
      if (plan.write.length || plan.remove.length) s.queue(`day:${ymd}`);
      for (const id of plan.write) {
        const rec = newRecord(id, ymd, 'manual', nowDate, t0);
        await req(att.put(rec));
        written.push(rec);
      }
      const recOf = new Map(day.filter((r) => !r.deleted).map((r) => [r.studentId, r]));
      for (const id of plan.remove) {
        const rec = { ...recOf.get(id), deleted: true, updatedAt: t0, deviceId };
        await req(att.put(rec));
        written.push(rec);
      }
      await s.done();
      return { added: plan.add.length, removed: plan.remove.length, moved: plan.move.length, skipped: plan.skip.length };
    });
    endWrite(written);
    return result;
  } catch (err) { endWrite(); throw err; }
}

/**
 * The scan flow in one transaction: parse the QR text; an unknown student is created from the code
 * (registered today), a deleted one is restored and re-registered today; then today's attendance is recorded.
 * The card of a merged student records its survivor (aliases, `mergedInto`), returned as `student`.
 * On a scanner device an unknown card (or a deleted student's) records nothing: status 'unknown', student null.
 * @param {string} text scanned QR text
 * @param {Date|number} [now]
 * @returns {Promise<{{status: 'invalid'}} | {{status: 'added'|'already'|'created'|'before-registration'|'unknown', student: import('../types.js').Student}}>}
 */
export async function recordScan(text, now = new Date()) {
  const parsed = parseStudentQr(text);
  if (!parsed) return { status: 'invalid' };
  const nowDate = new Date(ms(now));
  const t0 = nowDate.getTime();
  const today = todayYmd(nowDate);
  const written = [];
  beginWrite();
  try {
    const result = await recordScanTx(t0, today, parsed, nowDate, written);
    endWrite(written);
    return result;
  } catch (err) { endWrite(); throw err; }
}
function recordScanTx(t0, today, parsed, nowDate, written) {
  return tx(['students', 'attendance', ...SYNC], 'readwrite', async (t) => {
    const s = await syncIn(t);
    const students = t.objectStore('students');
    // A card of a merged student records the survivor (spec §5.5): never revive a merged tombstone.
    let student = await resolveIn(students, parsed.id);
    let created = false;
    // A scanner device pushes days only: a card it does not know (or a deleted student's) would need a student
    // record, so nothing is recorded and the banner asks to sync or to ask the supervisor.
    if (s.state?.role === 'scanner' && (!student || (student.deleted && !student.mergedInto))) {
      await s.done();
      return { status: 'unknown', student: null };
    }
    if (!student) {
      student = await createIn(t, s, { id: parsed.id, name: parsed.name, registeredOn: today }, s.stamp(t0), { allowDuplicate: true, fromCard: true });
      created = true;
    } else if (student.deleted && student.mergedInto && s.on) {
      // A merged tombstone whose survivor has not arrived yet (pulled in a later page): reviving it would undo the
      // merge on every device. The attendance is recorded under the merged id and the student stays merged;
      // applyRemote moves it to the survivor when the survivor arrives (repo-sync.js, rekeyMergedIn).
    } else if (student.deleted) {
      student = {
        ...student,
        deleted: false,
        registeredOn: today, // a re-enrolled student starts fresh: no absences from before the revival
        updatedAt: s.stamp(t0),
        deviceId,
      };
      // Only a merged tombstone whose survivor is missing (a broken file) gets here: keep the card working.
      if (student.mergedInto) student.mergedInto = null;
      await req(students.put(student));
      s.queue(`student:${student.id}`);
      created = true;
    }
    const status = await markIn(t, s, student, today, 'scan', nowDate, written);
    await s.done();
    return { status: created ? 'created' : status, student };
  });
}

// ---------- duplicates: aliases and merging (spec §5.5) ----------

// The student a card id stands for: the live student with that id; else the live student holding it as an alias;
// else the end of the record's `mergedInto` chain (a tombstone without `mergedInto` is returned as is; null when
// nothing is known).
async function resolveIn(store, id) {
  const own = await req(store.get(String(id)));
  if (own && !own.deleted) return own;
  const all = await req(store.getAll());
  const holder = all.find((s) => !s.deleted && Array.isArray(s.aliases) && s.aliases.includes(id));
  if (holder) return holder;
  const byId = new Map(all.map((s) => [s.id, s]));
  let cur = own;
  const seen = new Set();
  while (cur && cur.deleted && cur.mergedInto && !seen.has(cur.id)) {
    seen.add(cur.id);
    const next = byId.get(cur.mergedInto);
    if (!next) break;
    cur = next;
  }
  return cur || null;
}

/**
 * The live student id a (possibly old) card id stands for: follows aliases and `mergedInto`.
 * @param {string} id
 * @returns {Promise<string|null>}
 */
export function resolveStudentId(id) {
  return tx(['students'], 'readonly', async (t) => {
    const s = await resolveIn(t.objectStore('students'), String(id));
    return s && !s.deleted ? s.id : null;
  });
}

// One day of the merged student joined into the survivor's record of that day (null: nothing to write). Both
// live: the sync join of the two (the newer record's fields, the earliest non-empty time). Otherwise the moved
// record takes the place, even over a newer tombstone: the student did attend that day.
function joinMovedRecord(cur, moved, survivorId, now) {
  const rekeyed = { ...moved, id: `${survivorId}_${moved.date}`, studentId: survivorId, deleted: false };
  if (cur && !cur.deleted) {
    const joined = joinAttendance(cur, rekeyed);
    return canonical(joined) === canonical(cur) ? null : { ...joined, updatedAt: now, deviceId };
  }
  return { ...rekeyed, updatedAt: now, deviceId };
}

// Move the live attendance of `goneId` to `keepId` (one record per date, joined) and leave tombstones behind.
async function moveAttendanceIn(t, s, goneId, keepId, now, written) {
  const att = t.objectStore('attendance');
  for (const r of await req(att.index('studentId').getAll(goneId))) {
    if (r.deleted) continue;
    const rec = joinMovedRecord(await req(att.get(`${keepId}_${r.date}`)), r, keepId, now);
    if (rec) { await req(att.put(rec)); written.push(rec); }
    const dead = { ...r, deleted: true, updatedAt: now, deviceId };
    await req(att.put(dead));
    written.push(dead);
    s.queue(`day:${r.date}`);
  }
}

/**
 * «دمج»: two live students are the same person. The survivor is the earlier `createdAt` (tie: the smaller id).
 * The other becomes a tombstone with `mergedInto`; its id and aliases join the survivor's `aliases` (both cards
 * keep working); its attendance moves to the survivor (one record per date, the earliest time) and its old records
 * become tombstones; the survivor's empty phone, birth date, halaqa and photo are filled from it; the earliest
 * `registeredOn` is kept. One transaction; the attendance cache is updated.
 * @param {string} aId
 * @param {string} bId
 * @returns {Promise<{survivor: import('../types.js').Student, merged: import('../types.js').Student}>}
 * @throws {Error} «الطالب غير موجود», «لا يمكن دمج الطالب مع نفسه»
 */
export async function mergeStudents(aId, bId) {
  const written = [];
  beginWrite();
  try {
    const result = await tx(['students', 'attendance', ...SYNC], 'readwrite', async (t) => {
      const s = await syncIn(t);
      refuseOnScanner(s);
      const students = t.objectStore('students');
      const a = await req(students.get(String(aId)));
      const b = await req(students.get(String(bId)));
      if (!a || a.deleted || !b || b.deleted) throw new Error(NOT_FOUND);
      if (a.id === b.id) throw new Error('لا يمكن دمج الطالب مع نفسه');
      const [keep, gone] = (a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)) <= 0 ? [a, b] : [b, a];
      const now = s.stamp(Date.now());
      const aliases = [...new Set([...(keep.aliases || []), gone.id, ...(gone.aliases || [])])]
        .filter((x) => x !== keep.id).sort();
      const survivor = { ...notStub(keep), aliases, updatedAt: now, deviceId };
      for (const k of ['parentPhone', 'birthDate', 'halaqa']) if (!survivor[k] && gone[k]) survivor[k] = gone[k];
      if (!(survivor.photo instanceof Blob) && gone.photo instanceof Blob) {
        survivor.photo = gone.photo;
        survivor.photoAt = now;
        s.queue(`photo:${keep.id}`);
      }
      if (compareYmd(gone.registeredOn, survivor.registeredOn) < 0) survivor.registeredOn = gone.registeredOn;
      const merged = { ...notStub(gone), deleted: true, mergedInto: keep.id, updatedAt: now, deviceId };
      await req(students.put(survivor));
      await req(students.put(merged));
      s.queue(`student:${keep.id}`);
      s.queue(`student:${gone.id}`);
      await moveAttendanceIn(t, s, gone.id, keep.id, now, written);
      await s.done();
      return { survivor, merged };
    });
    endWrite(written);
    return result;
  } catch (err) { endWrite(); throw err; }
}

/**
 * Delete ALL attendance records (the only hard delete) and remember `resetAt`, so merging an older backup
 * never brings them back. Students are kept. While synced only the main device may reset; the reset travels as
 * `reset:` and every device drops the attendance created before it.
 * @param {Date|number} [now]
 * @returns {Promise<void>}
 * @throws {Error} «إعادة ضبط الحضور من الجهاز الرئيسي فقط» on a member device of a sync group
 */
export async function resetAttendance(now = Date.now()) {
  const at = ms(now);
  beginWrite();
  try {
    await tx(['attendance', 'settings', ...SYNC], 'readwrite', async (t) => {
      const sync = await syncIn(t);
      if (sync.on && sync.state.role !== 'main') throw new Error(MEMBER_RESET);
      await req(t.objectStore('attendance').clear());
      const s = await readSettingsIn(t);
      await writeSettingsIn(t, { ...s, resetAt: sync.stamp(at) });
      sync.queue('reset:');
      await sync.done();
    });
  } finally { endWrite(); }
}

// ---------- backup ----------

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function dataUrlToBlob(url) {
  const m = /^data:([^,]*?)(;base64)?,(.*)$/s.exec(url);
  if (!m) return null;
  const type = m[1] || '';
  if (m[2]) {
    let bin;
    try { bin = atob(m[3]); } catch (_) { return null; }
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type });
  }
  try { return new Blob([decodeURIComponent(m[3])], { type }); } catch (_) { return null; }
}

/**
 * Everything as a backup object (format v1): photos and the logo become data URLs.
 * @returns {Promise<import('../types.js').BackupV1>}
 */
export async function exportBackup() {
  const { settings, students, attendance } = await tx(ALL, 'readonly', async (t) => ({
    settings: await readSettingsIn(t),
    students: await req(t.objectStore('students').getAll()),
    attendance: await req(t.objectStore('attendance').getAll()),
  }));
  // Blob -> data URL after the transaction (FileReader is not an IDB request).
  const out = [];
  for (const s of students) {
    let photo = s.photo instanceof Blob ? await blobToDataUrl(s.photo) : null;
    if (photo !== null && !isPhotoDataUrl(photo)) {
      console.warn('backup: photo left out (not a JPEG/PNG/WebP data URL)', s.id, photo.slice(0, 40));
      photo = null; // never write a file that validateBackup would refuse
    }
    out.push({ ...s, photo });
  }
  let mosqueLogo = settings.mosqueLogo instanceof Blob ? await blobToDataUrl(settings.mosqueLogo) : null;
  if (mosqueLogo !== null && !isLogoDataUrl(mosqueLogo)) {
    console.warn(`backup: logo left out (not a PNG/JPEG/WebP data URL within ${MAX_LOGO_CHARS} chars)`, mosqueLogo.slice(0, 40), mosqueLogo.length);
    mosqueLogo = null; // never write a file that validateBackup would refuse
  }
  return buildBackup({ settings: { ...settings, mosqueLogo }, students: out, attendance }, Date.now());
}

/**
 * Restore a backup after validating it. 'replace': the file's students, attendance and shared settings
 * replace this device's (device-local settings are kept; the file's logo replaces the local one). 'merge':
 * core/merge.mergeData rules; this device's settings win and the file only fills in what is missing.
 * Atomic: one transaction, nothing is written when anything fails. While synced, 'replace' is refused and a
 * 'merge' queues every record (queueAll) so the other devices get what the file brought.
 * @param {import('../types.js').BackupV1} obj parsed JSON
 * @param {'replace'|'merge'} mode
 * @returns {Promise<{{studentsAdded: number, studentsUpdated: number, attendanceAdded: number, attendanceUpdated: number}}>}
 * @throws {Error} the validation message (Arabic), «طريقة استعادة غير معروفة» or «أوقف المزامنة أولاً» (replace while synced)
 */
export async function importBackup(obj, mode) {
  const v = validateBackup(obj);
  if (!v.ok) throw new Error(v.error);
  if (mode !== 'replace' && mode !== 'merge') throw new Error('طريقة استعادة غير معروفة');
  if (mode === 'replace' && syncOn) throw new Error(STOP_SYNC_FIRST); // (checked again inside the transaction)

  // Decode photos BEFORE opening the write transaction.
  const incomingStudents = obj.students.map((s) => ({
    ...s,
    photo: s.photo instanceof Blob ? s.photo
      : typeof s.photo === 'string' && s.photo.startsWith('data:') ? dataUrlToBlob(s.photo) : null,
  }));
  const incomingAttendance = obj.attendance.map((r) => ({ ...r }));
  const fileSettings = obj.settings || {};
  // validateBackup guarantees null/undefined or a base64 PNG/JPEG/WebP data URL.
  const fileLogo = typeof fileSettings.mosqueLogo === 'string' ? dataUrlToBlob(fileSettings.mosqueLogo) : null;

  beginWrite();
  try {
    return await importTx(mode, incomingStudents, incomingAttendance, fileSettings, fileLogo);
  } finally { endWrite(); }
}

/**
 * Dry run of a merge-restore (nothing is written): the counts `importBackup(obj, 'merge')` would produce,
 * including the live local students/attendance it would delete or hide (`studentsRemoved`, `attendanceRemoved`)
 * because the file carries a newer `resetAt` or newer tombstones.
 * @param {import('../types.js').BackupV1} obj parsed JSON
 * @returns {Promise<{studentsAdded: number, studentsUpdated: number, attendanceAdded: number, attendanceUpdated: number, studentsRemoved: number, attendanceRemoved: number}>}
 * @throws {Error} the validation message (Arabic)
 */
export async function previewMerge(obj) {
  const v = validateBackup(obj);
  if (!v.ok) throw new Error(v.error);
  const local = await tx(ALL, 'readonly', async (t) => ({
    students: await req(t.objectStore('students').getAll()),
    attendance: await req(t.objectStore('attendance').getAll()),
    resetAt: (await readSettingsIn(t)).resetAt,
  }));
  const incoming = { students: obj.students, attendance: obj.attendance, resetAt: obj.settings?.resetAt ?? null };
  // While synced the reset rule is the group's (resetDrops), as in importBackup.
  return mergeData(local, incoming, syncOn ? { resetRule: resetDrops } : undefined).stats;
}

function importTx(mode, incomingStudents, incomingAttendance, fileSettings, fileLogo) {
  return tx([...ALL, ...SYNC], 'readwrite', async (t) => {
    const sync = await syncIn(t);
    refuseOnScanner(sync);
    // A replace while synced would push the deletion of everything the file lacks to every device.
    if (mode === 'replace' && sync.on) throw new Error(STOP_SYNC_FIRST);
    const local = await readSettingsIn(t);
    const studentsStore = t.objectStore('students');
    const attStore = t.objectStore('attendance');
    let students, attendance, settings, stats, before = null;

    if (mode === 'replace') {
      students = incomingStudents;
      attendance = incomingAttendance;
      settings = { ...DEFAULTS };
      for (const k of FILE_KEYS) if (fileSettings[k] !== undefined) settings[k] = fileSettings[k];
      for (const k of LOCAL_KEYS) settings[k] = local[k];
      settings.mosqueLogo = fileLogo; // the file is the source of truth (old files without a logo clear it)
      settings.messageTemplates = cleanTemplates(settings.messageTemplates);
      settings.socialLinks = cleanSocialLinks(settings.socialLinks);
      stats = { studentsAdded: students.length, studentsUpdated: 0, attendanceAdded: attendance.length, attendanceUpdated: 0 };
    } else {
      before = { students: await req(studentsStore.getAll()), attendance: await req(attStore.getAll()) };
      // Only a main resets the group: the file's resetAt is ignored on a member or a scanner.
      const member = sync.on && sync.state.role !== 'main';
      const merged = mergeData(
        { ...before, resetAt: local.resetAt },
        { students: incomingStudents, attendance: incomingAttendance, resetAt: member ? local.resetAt : fileSettings.resetAt ?? null },
        // While synced, the reset rule every phone of the group applies (a later day's slow-clock scan stays).
        sync.on ? { resetRule: resetDrops } : undefined,
      );
      ({ students, attendance, stats } = merged);
      if (sync.on) restampMerged(sync, before, students, attendance);
      // Merge keeps this device's identity; the file's logo only fills in a missing one.
      settings = { ...local, resetAt: merged.resetAt, mosqueLogo: local.mosqueLogo instanceof Blob ? local.mosqueLogo : fileLogo };
      // WhatsApp settings: this device's choices win; the file fills in what is not set here.
      if (!local.countryCode && fileSettings.countryCode) settings.countryCode = fileSettings.countryCode;
      // The mosque name, too, only fills in an empty one.
      if (!String(local.mosqueName ?? '').trim() && typeof fileSettings.mosqueName === 'string' && fileSettings.mosqueName.trim()) {
        settings.mosqueName = fileSettings.mosqueName;
      }
      settings.messageTemplates = { ...cleanTemplates(fileSettings.messageTemplates), ...cleanTemplates(local.messageTemplates) };
      // Back-of-card links: each one this device has set wins; the file fills in the empty ones.
      const localLinks = cleanSocialLinks(local.socialLinks);
      const fileLinks = cleanSocialLinks(fileSettings.socialLinks);
      settings.socialLinks = Object.fromEntries(Object.entries(localLinks).map(([k, v]) => [k, v || fileLinks[k]]));
    }

    // Replace store contents wholesale so records dropped by the resetAt rule really disappear.
    await req(studentsStore.clear());
    await req(attStore.clear());
    for (const s of students) await req(studentsStore.put(s));
    for (const r of attendance) await req(attStore.put(r));
    await writeSettingsIn(t, settings);
    // While synced, a merge restore sends everything (records the other devices may lack, settings it filled in).
    await stampSettingsIn(t, sync, local, settings);
    await queueAllIn(t, sync);
    await sync.done();
    return stats;
  });
}

// A merge restore keeps the file's stamps, which are older than what the group has seen: pushed as they are, the
// server would keep its rows and the other devices would never get what the file brought. So every student,
// photo and attendance record the merge added or changed (relative to this device) takes one new clock stamp.
// Photos are compared by presence and size (a Blob cannot be read inside the transaction).
function restampMerged(sync, before, students, attendance) {
  const strip = ({ photo: _p, photoAt: _a, ...rest }) => rest;
  const size = (st) => (st && st.photo instanceof Blob ? st.photo.size : -1);
  let at = 0;
  const stamp = () => (at ||= sync.stamp(Date.now()));
  const oldStudents = new Map(before.students.map((x) => [x.id, x]));
  for (const st of students) {
    const old = oldStudents.get(st.id);
    if (!old || canonical(strip(old)) !== canonical(strip(st))) st.updatedAt = stamp();
    if (size(old) !== size(st)) st.photoAt = stamp();
    else if (old && old.photoAt != null) st.photoAt = old.photoAt;
  }
  const oldAtt = new Map(before.attendance.map((r) => [r.id, r]));
  for (const r of attendance) {
    const old = oldAtt.get(r.id);
    if (!old || canonical(old) !== canonical(r)) r.updatedAt = stamp();
  }
}

// ---------- storage ----------

/**
 * Storage usage, quota and whether the browser granted persistent storage.
 * @returns {Promise<{persisted: boolean, usage: number, quota: number}>}
 */
export async function storageInfo() {
  const st = navigator.storage;
  if (!st) return { persisted: false, usage: 0, quota: 0 };
  const [persisted, est] = await Promise.all([
    st.persisted ? st.persisted() : false,
    st.estimate ? st.estimate() : {},
  ]);
  return { persisted: !!persisted, usage: est.usage || 0, quota: est.quota || 0 };
}

/**
 * Ask the browser for persistent storage (best effort; never throws).
 * @returns {Promise<boolean>} granted
 */
export async function requestPersistence() {
  try {
    return !!(navigator.storage && navigator.storage.persist && await navigator.storage.persist());
  } catch (_) {
    return false;
  }
}

// ---------- sync (js/data/repo-sync.js) ----------

export { getSyncState, setSyncState, getSyncEnded, clearSyncEnded, listOutbox, ackOutbox, queueAll, readForPush, applyRemote, dropRefusedEdits,
  getParentPublish, setParentPublish } from './repo-sync.js';

/**
 * Internals shared with repo-sync.js only (not part of the repository's API).
 * @private
 */
export const _internal = Object.freeze({
  tx, syncIn, stampsIn, queueAllIn, moveAttendanceIn, readSettingsIn, writeSettingsIn, beginWrite, endWrite,
  blobToDataUrl, dataUrlToBlob, postSync, SYNC, SYNC_SETTING_KEYS,
  /** @param {boolean} on */
  setSyncFlag(on) { syncOn = on; },
  ALL_STORES: [...ALL, ...SYNC],
});
