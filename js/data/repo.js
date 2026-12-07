// IndexedDB repository: the only module that reads/writes app data.
// Every mutation stamps updatedAt + deviceId; deletes are tombstones (deleted:true) except resetAttendance.

import { cleanSocialLinks } from '../core/social.js';
import { openDb, req, withTx } from './db.js';
import { todayYmd, compareYmd, isValidYmd } from '../core/dates.js';
import { nameKey, DUPLICATE_NAME } from '../core/names.js';
import { newStudentId, isStudentId } from '../core/ids.js';
import { parseStudentQr } from '../core/qr-payload.js';
import { buildBackup, validateBackup, isLogoDataUrl, isPhotoDataUrl, MAX_LOGO_CHARS, cleanPhotoDisplay } from '../core/backup.js';
import { mergeData } from '../core/merge.js';
import { canonical, joinAttendance } from '../core/sync-join.js';
import { planDayAttendance } from '../core/attendance.js';
import { isValidCountryCode, cleanTemplates } from '../core/whatsapp.js';
import { PER_IMAGE, cleanPerImage } from '../core/pages.js';

const SETTINGS_KEY = 'app';
const ALL = ['students', 'attendance', 'settings'];
const NOT_FOUND = 'الطالب غير موجود';
const FUTURE = 'لا يمكن تسجيل الحضور في تاريخ لاحق';

const DEFAULTS = Object.freeze({
  mosqueName: '', mosqueLogo: null, primaryCalendar: 'hijri', hijriOffset: 0, theme: 'auto',
  sound: true, vibrate: true, deviceId: null, lastBackupAt: null, resetAt: null,
  // QR cards page (device-local): print layout (new installs: the standard badge; existing installs keep the
  // layout stored in their settings row), crop marks, halaqa on the card, lanyard punch-hole guide on badges.
  cardLayout: 'badge', cardCutMarks: true, cardHalaqa: true, cardPunchMark: true, cardBack: false, shareTime: true, shareNames: 'full', waAllNames: false,
  // Where student photos are shown (shared, travels in backups): scan screen, printed cards, boards, lists.
  photoDisplay: Object.freeze({ scan: true, cards: true, boards: true, lists: true }),
  // Students per shared board/report image (shared, travels in backups; 5–40, see js/core/pages.js).
  studentsPerImage: PER_IMAGE.def,
  // WhatsApp: country calling code ('' | 1–4 digits) for parent numbers written with a leading 0, and the
  // user's message templates ({groupDaily?, parentAbsent?, parentPresent?, parentReport?}; missing = default).
  countryCode: '', messageTemplates: null, socialLinks: null,
});
// Device-local settings kept on "replace" import (never written to backup files).
const LOCAL_KEYS = ['deviceId', 'theme', 'sound', 'vibrate', 'lastBackupAt', 'cardLayout', 'cardCutMarks', 'cardHalaqa', 'cardPunchMark', 'cardBack', 'shareTime', 'shareNames', 'waAllNames'];
// Settings carried by the backup file (mosqueLogo travels too, as a data URL: see export/importBackup).
const FILE_KEYS = ['mosqueName', 'primaryCalendar', 'hijriOffset', 'resetAt', 'countryCode', 'messageTemplates', 'photoDisplay', 'studentsPerImage', 'socialLinks'];

let db = null;
let deviceId = null;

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
  channel.onmessage = () => dropCache();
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

function checkYmd(ymd) {
  if (!isValidYmd(ymd)) throw new Error('تاريخ غير صالح');
}
function checkName(name) {
  const n = str(name);
  if (!n) throw new Error('الاسم مطلوب');
  return n;
}

async function readSettingsIn(t) {
  const row = await req(t.objectStore('settings').get(SETTINGS_KEY));
  const { key, ...rest } = row || {};
  const s = { ...DEFAULTS, ...rest };
  s.photoDisplay = cleanPhotoDisplay(s.photoDisplay);
  s.studentsPerImage = cleanPerImage(s.studentsPerImage);
  s.socialLinks = cleanSocialLinks(s.socialLinks);
  return s;
}
function writeSettingsIn(t, s) {
  return req(t.objectStore('settings').put({ ...s, key: SETTINGS_KEY }));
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
}

/**
 * Close the database and drop the attendance cache (tests; safe to call twice).
 * @returns {void}
 */
export function closeRepo() {
  if (db) db.close();
  db = null;
  deviceId = null;
  channel?.close();
  channel = null;
  dropCache();
}

// ---------- settings ----------

/**
 * The settings with defaults filled in.
 * @returns {Promise<import('../types.js').Settings>}
 */
export function getSettings() {
  return tx(['settings'], 'readonly', readSettingsIn);
}

/**
 * Merge `patch` into the settings and return the result. `deviceId` cannot be changed; `mosqueLogo` must be
 * a non-empty Blob (else null); `countryCode` is validated; `messageTemplates` is cleaned (defaults removed).
 * @param {Partial<import('../types.js').Settings>} [patch]
 * @returns {Promise<import('../types.js').Settings>}
 * @throws {Error} «رمز الدولة غير صالح»
 */
export function saveSettings(patch = {}) {
  return tx(['settings'], 'readwrite', async (t) => {
    const cur = await readSettingsIn(t);
    const { deviceId: _d, key: _k, ...rest } = patch;
    if ('mosqueLogo' in rest) rest.mosqueLogo = rest.mosqueLogo instanceof Blob && rest.mosqueLogo.size ? rest.mosqueLogo : null;
    if ('countryCode' in rest && !isValidCountryCode(rest.countryCode)) throw new Error('رمز الدولة غير صالح');
    if ('messageTemplates' in rest) rest.messageTemplates = cleanTemplates(rest.messageTemplates);
    if ('photoDisplay' in rest) rest.photoDisplay = cleanPhotoDisplay({ ...cur.photoDisplay, ...(rest.photoDisplay || {}) });
    if ('studentsPerImage' in rest) rest.studentsPerImage = cleanPerImage(rest.studentsPerImage);
    if ('socialLinks' in rest) rest.socialLinks = cleanSocialLinks(rest.socialLinks);
    const next = { ...cur, ...rest };
    await writeSettingsIn(t, next);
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

async function createIn(t, { name, photo, parentPhone, birthDate, halaqa, id, registeredOn } = {}, now, { allowDuplicate = false } = {}) {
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
  checkYmd(student.registeredOn);
  await req(store.put(student));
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
  return tx(['students'], 'readwrite', (t) => createIn(t, fields, now));
}

/**
 * Change a student's fields (only the keys present in `patch`); stamps updatedAt/deviceId.
 * @param {string} id
 * @param {Partial<Pick<import('../types.js').Student, 'name'|'photo'|'parentPhone'|'birthDate'|'halaqa'|'registeredOn'>>} [patch]
 * @returns {Promise<import('../types.js').Student>}
 * @throws {Error} «الطالب غير موجود» and the createStudent validation errors
 */
export function updateStudent(id, patch = {}) {
  return tx(['students'], 'readwrite', async (t) => {
    const store = t.objectStore('students');
    const cur = await req(store.get(String(id)));
    if (!cur || cur.deleted) throw new Error(NOT_FOUND);
    const next = { ...cur };
    if ('name' in patch) {
      next.name = checkName(patch.name);
      await checkUniqueName(store, next.name, cur.id);
    }
    if ('photo' in patch) next.photo = photoOf(patch.photo);
    for (const k of ['parentPhone', 'birthDate', 'halaqa']) if (k in patch) next[k] = str(patch[k]);
    if ('registeredOn' in patch) { checkYmd(patch.registeredOn); next.registeredOn = patch.registeredOn; }
    next.updatedAt = Date.now();
    next.deviceId = deviceId;
    await req(store.put(next));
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
  return tx(['students', 'attendance'], 'readwrite', async (t) => {
    const now = Date.now();
    const students = t.objectStore('students');
    const cur = await req(students.get(String(id)));
    if (!cur) throw new Error(NOT_FOUND);
    await req(students.put({ ...cur, deleted: true, updatedAt: now, deviceId }));
    const att = t.objectStore('attendance');
    const recs = await req(att.index('studentId').getAll(cur.id));
    for (const r of recs) {
      if (!r.deleted) await req(att.put({ ...r, deleted: true, updatedAt: now, deviceId }));
    }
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
  return tx(['students'], 'readwrite', async (t) => {
    if (from === to) return 0;
    const store = t.objectStore('students');
    const now = Date.now();
    let n = 0;
    for (const s of await req(store.getAll())) {
      if (s.deleted || s.halaqa !== from) continue;
      await req(store.put({ ...s, halaqa: to, updatedAt: now, deviceId }));
      n++;
    }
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
async function markIn(t, student, ymd, method, nowDate, written) {
  if (compareYmd(ymd, student.registeredOn) < 0) return 'before-registration';
  const store = t.objectStore('attendance');
  const id = `${student.id}_${ymd}`;
  const cur = await req(store.get(id));
  if (cur && !cur.deleted) return 'already';
  const rec = newRecord(student.id, ymd, method, nowDate);
  await req(store.put(rec));
  written.push(rec);
  return 'added';
}

// A new attendance record, or the revival of a tombstone (same id): createdAt = now so an older resetAt never
// drops it on merge. `time` is the clock time only when the entry is made on its own day; a back-dated entry
// has no time ('').
function newRecord(studentId, ymd, method, nowDate) {
  const now = nowDate.getTime();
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
    const status = await tx(['students', 'attendance'], 'readwrite', async (t) => {
      const s = await req(t.objectStore('students').get(String(studentId)));
      if (!s || s.deleted) throw new Error(NOT_FOUND);
      return markIn(t, s, ymd, method, nowDate, written);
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
    await tx(['attendance'], 'readwrite', async (t) => {
      const store = t.objectStore('attendance');
      const cur = await req(store.get(`${studentId}_${ymd}`));
      if (!cur || cur.deleted) return;
      const rec = { ...cur, deleted: true, updatedAt: Date.now(), deviceId };
      await req(store.put(rec));
      written.push(rec);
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
    const result = await tx(['students', 'attendance'], 'readwrite', async (t) => {
      const students = t.objectStore('students');
      const att = t.objectStore('attendance');
      const all = await req(students.getAll());
      const day = await req(att.index('date').getAll(ymd));
      const plan = planDayAttendance(all, day, ymd, ids, { moveRegistration });
      const t0 = nowDate.getTime();
      const byId = new Map(all.map((s) => [s.id, s]));
      for (const id of plan.move) {
        await req(students.put({ ...byId.get(id), registeredOn: ymd, updatedAt: t0, deviceId }));
      }
      for (const id of plan.write) {
        const rec = newRecord(id, ymd, 'manual', nowDate);
        await req(att.put(rec));
        written.push(rec);
      }
      const recOf = new Map(day.filter((r) => !r.deleted).map((r) => [r.studentId, r]));
      for (const id of plan.remove) {
        const rec = { ...recOf.get(id), deleted: true, updatedAt: t0, deviceId };
        await req(att.put(rec));
        written.push(rec);
      }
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
 * @param {string} text scanned QR text
 * @param {Date|number} [now]
 * @returns {Promise<{{status: 'invalid'}} | {{status: 'added'|'already'|'created'|'before-registration', student: import('../types.js').Student}}>}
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
  return tx(['students', 'attendance'], 'readwrite', async (t) => {
    const students = t.objectStore('students');
    // A card of a merged student records the survivor (spec §5.5): never revive a merged tombstone.
    let student = await resolveIn(students, parsed.id);
    let created = false;
    if (!student) {
      student = await createIn(t, { id: parsed.id, name: parsed.name, registeredOn: today }, t0, { allowDuplicate: true });
      created = true;
    } else if (student.deleted) {
      student = {
        ...student,
        deleted: false,
        registeredOn: today, // a re-enrolled student starts fresh: no absences from before the revival
        updatedAt: t0,
        deviceId,
      };
      // Only a merged tombstone whose survivor is missing (a broken file) gets here: keep the card working.
      if (student.mergedInto) student.mergedInto = null;
      await req(students.put(student));
      created = true;
    }
    const status = await markIn(t, student, today, 'scan', nowDate, written);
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
    const result = await tx(['students', 'attendance'], 'readwrite', async (t) => {
      const students = t.objectStore('students');
      const a = await req(students.get(String(aId)));
      const b = await req(students.get(String(bId)));
      if (!a || a.deleted || !b || b.deleted) throw new Error(NOT_FOUND);
      if (a.id === b.id) throw new Error('لا يمكن دمج الطالب مع نفسه');
      const [keep, gone] = (a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)) <= 0 ? [a, b] : [b, a];
      const now = Date.now();
      const aliases = [...new Set([...(keep.aliases || []), gone.id, ...(gone.aliases || [])])]
        .filter((x) => x !== keep.id).sort();
      const survivor = { ...keep, aliases, updatedAt: now, deviceId };
      for (const k of ['parentPhone', 'birthDate', 'halaqa']) if (!survivor[k] && gone[k]) survivor[k] = gone[k];
      if (!(survivor.photo instanceof Blob) && gone.photo instanceof Blob) survivor.photo = gone.photo;
      if (compareYmd(gone.registeredOn, survivor.registeredOn) < 0) survivor.registeredOn = gone.registeredOn;
      const merged = { ...gone, deleted: true, mergedInto: keep.id, updatedAt: now, deviceId };
      await req(students.put(survivor));
      await req(students.put(merged));

      const att = t.objectStore('attendance');
      for (const r of await req(att.index('studentId').getAll(gone.id))) {
        if (r.deleted) continue;
        const rec = joinMovedRecord(await req(att.get(`${keep.id}_${r.date}`)), r, keep.id, now);
        if (rec) { await req(att.put(rec)); written.push(rec); }
        const dead = { ...r, deleted: true, updatedAt: now, deviceId };
        await req(att.put(dead));
        written.push(dead);
      }
      return { survivor, merged };
    });
    endWrite(written);
    return result;
  } catch (err) { endWrite(); throw err; }
}

/**
 * Delete ALL attendance records (the only hard delete) and remember `resetAt`, so merging an older backup
 * never brings them back. Students are kept.
 * @param {Date|number} [now]
 * @returns {Promise<void>}
 */
export async function resetAttendance(now = Date.now()) {
  const at = ms(now);
  beginWrite();
  try {
    await tx(['attendance', 'settings'], 'readwrite', async (t) => {
      await req(t.objectStore('attendance').clear());
      const s = await readSettingsIn(t);
      await writeSettingsIn(t, { ...s, resetAt: at });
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
 * Atomic: one transaction, nothing is written when anything fails.
 * @param {import('../types.js').BackupV1} obj parsed JSON
 * @param {'replace'|'merge'} mode
 * @returns {Promise<{{studentsAdded: number, studentsUpdated: number, attendanceAdded: number, attendanceUpdated: number}}>}
 * @throws {Error} the validation message (Arabic) or «طريقة استعادة غير معروفة»
 */
export async function importBackup(obj, mode) {
  const v = validateBackup(obj);
  if (!v.ok) throw new Error(v.error);
  if (mode !== 'replace' && mode !== 'merge') throw new Error('طريقة استعادة غير معروفة');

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
  return mergeData(local, incoming).stats;
}

function importTx(mode, incomingStudents, incomingAttendance, fileSettings, fileLogo) {
  return tx(ALL, 'readwrite', async (t) => {
    const local = await readSettingsIn(t);
    const studentsStore = t.objectStore('students');
    const attStore = t.objectStore('attendance');
    let students, attendance, settings, stats;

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
      const merged = mergeData(
        {
          students: await req(studentsStore.getAll()),
          attendance: await req(attStore.getAll()),
          resetAt: local.resetAt,
        },
        { students: incomingStudents, attendance: incomingAttendance, resetAt: fileSettings.resetAt ?? null },
      );
      ({ students, attendance, stats } = merged);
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
    return stats;
  });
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
