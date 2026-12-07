// Backup file format v1: build, validate, name, and remind.

import { cleanSocialLinks, isSocialLinks } from './social.js';
import { isValidYmd } from './dates.js';
import { isValidCountryCode, cleanTemplates, TEMPLATE_KEYS, MAX_TEMPLATE_CHARS } from './whatsapp.js';
import { cleanPerImage, isPerImage } from './pages.js';
import { isStudentId } from './ids.js';

const DAY = 86400000;
// Mosque logo in a backup file: a base64 PNG/JPEG/WebP data URL (never SVG, which can carry script).
// The app stores ≤512px PNGs (well under 1.5 MB as base64); the cap only rejects absurd files.
const LOGO_URL = /^data:image\/(?:png|jpeg|webp);base64,((?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4}))$/;
const PHOTO_URL = /^data:image\/(?:jpeg|png|webp);base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4})$/;
export const MAX_LOGO_CHARS = 2 * 1024 * 1024;
// Largest backup file the restore screen accepts. The app's own backups reach ~60–75 MB after years of daily
// use (300 students × 900 session days + photos), so the cap leaves room; it only refuses absurd files.
export const MAX_BACKUP_BYTES = 300 * 1024 * 1024;

/** Where student photos can be shown (settings.photoDisplay): scan screen, printed cards, boards/daily report, lists. */
export const PHOTO_CONTEXTS = Object.freeze(['scan', 'cards', 'boards', 'lists']);

/**
 * settings.photoDisplay with every context present: missing or non-boolean values are `true` (photos shown).
 * @param {unknown} v
 * @returns {{scan: boolean, cards: boolean, boards: boolean, lists: boolean}}
 */
export function cleanPhotoDisplay(v) {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  return Object.fromEntries(PHOTO_CONTEXTS.map((k) => [k, o[k] !== false]));
}

/**
 * True for an acceptable `settings.photoDisplay` in a backup file: absent/null, or an object whose known keys
 * hold booleans (unknown keys from a newer version are ignored).
 * @param {unknown} v
 * @returns {boolean}
 */
export function isPhotoDisplay(v) {
  if (v == null) return true;
  if (typeof v !== 'object' || Array.isArray(v)) return false;
  return PHOTO_CONTEXTS.every((k) => !Object.prototype.hasOwnProperty.call(v, k) || typeof v[k] === 'boolean');
}

/**
 * True for a value acceptable as `settings.mosqueLogo` in a backup file: a base64 PNG/JPEG/WebP data URL
 * (never SVG, which can carry script) of at most MAX_LOGO_CHARS characters.
 * @param {unknown} v
 * @returns {boolean}
 */
export function isLogoDataUrl(v) {
  return typeof v === 'string' && v.length <= MAX_LOGO_CHARS && LOGO_URL.test(v);
}

/**
 * True for a value acceptable as a student's `photo` in a backup file: a base64 JPEG/PNG/WebP data URL.
 * @param {unknown} v
 * @returns {boolean}
 */
export function isPhotoDataUrl(v) {
  return typeof v === 'string' && PHOTO_URL.test(v);
}

/**
 * Build a backup object (format v1). `settings.mosqueLogo` must already be a data URL (repo.exportBackup
 * converts the stored Blob), else it is written as null; only the shared settings keys are kept.
 * @param {{settings?: object, students: object[], attendance: import('../types.js').Attendance[]}} data
 * @param {number} [now] epoch ms for `exportedAt`
 * @returns {import('../types.js').BackupV1}
 */
export function buildBackup({ settings = {}, students, attendance }, now = Date.now()) {
  const { mosqueName, primaryCalendar, hijriOffset, resetAt } = settings;
  const mosqueLogo = typeof settings.mosqueLogo === 'string' ? settings.mosqueLogo : null;
  // WhatsApp configuration of the mosque: country calling code and the customised message templates.
  const countryCode = isValidCountryCode(settings.countryCode) ? settings.countryCode : '';
  const messageTemplates = cleanTemplates(settings.messageTemplates);
  const photoDisplay = cleanPhotoDisplay(settings.photoDisplay);
  const studentsPerImage = cleanPerImage(settings.studentsPerImage);
  const socialLinks = cleanSocialLinks(settings.socialLinks);
  return {
    app: 'fajr-attendance',
    version: 1,
    exportedAt: now,
    settings: { mosqueName, mosqueLogo, primaryCalendar, hijriOffset, resetAt, countryCode, messageTemplates, photoDisplay, studentsPerImage, socialLinks },
    students,
    attendance,
  };
}

/**
 * Validate a parsed backup file before anything is written: app id, version 1, settings types, every
 * student (isStudentRecord, unique ids) and attendance record (isAttendanceRecord, unique ids).
 * @param {unknown} obj
 * @returns {{ok: true} | {ok: false, error: string}} error: an Arabic message for the user
 */
export function validateBackup(obj) {
  if (!obj || typeof obj !== 'object' || obj.app !== 'fajr-attendance') {
    return { ok: false, error: 'الملف ليس نسخة احتياطية لهذا التطبيق' };
  }
  if (obj.version !== 1) return { ok: false, error: 'إصدار النسخة غير مدعوم' };
  const bad = { ok: false, error: 'الملف تالف' };
  if (!Array.isArray(obj.students) || !Array.isArray(obj.attendance)) return bad;
  if ('settings' in obj) {
    const st = obj.settings;
    if (st === null || typeof st !== 'object') return bad;
    if (st.resetAt != null && !Number.isFinite(st.resetAt)) return bad;
    if (st.hijriOffset !== undefined && ![-1, 0, 1].includes(st.hijriOffset)) return bad;
    if (st.primaryCalendar !== undefined && !['hijri', 'greg'].includes(st.primaryCalendar)) return bad;
    if (st.mosqueLogo != null && !isLogoDataUrl(st.mosqueLogo)) return bad;
    if (st.countryCode !== undefined && !isValidCountryCode(st.countryCode)) return bad;
    if (!templatesOk(st.messageTemplates)) return bad;
    if (!isPhotoDisplay(st.photoDisplay)) return bad;
    if (!isPerImage(st.studentsPerImage)) return bad;
    if (!isSocialLinks(st.socialLinks)) return bad;
  }
  const ids = new Set();
  for (const s of obj.students) {
    if (!isStudentRecord(s) || ids.has(s.id)) return bad;
    ids.add(s.id);
  }
  ids.clear();
  for (const r of obj.attendance) {
    if (!isAttendanceRecord(r) || ids.has(r.id)) return bad;
    ids.add(r.id);
  }
  return { ok: true };
}

const nonEmpty = (v) => typeof v === 'string' && v.length > 0;
const stamps = (r) => Number.isFinite(r.updatedAt) && Number.isFinite(r.createdAt) && typeof r.deleted === 'boolean';
// Optional student fields: halaqa/parentPhone/birthDate are strings (or absent/null); a photo is absent/null or a
// base64 JPEG/PNG/WebP data URL (never SVG or anything else that could reach an <img> or a Blob type).
const optStr = (v) => v == null || typeof v === 'string';

/**
 * One student as a backup file (and a pulled sync record) must hold it: id, name, registeredOn, timestamps and the
 * deleted flag; optional halaqa/parentPhone/birthDate strings, photo a base64 JPEG/PNG/WebP data URL, aliases an
 * array of student ids, mergedInto a student id or null, fromCard a boolean.
 * @param {unknown} s
 * @returns {boolean}
 */
export function isStudentRecord(s) {
  if (!s || typeof s !== 'object' || !nonEmpty(s.id) || !nonEmpty(s.name)) return false;
  if (!isValidYmd(s.registeredOn) || !stamps(s)) return false;
  if (!optStr(s.halaqa) || !optStr(s.parentPhone) || !optStr(s.birthDate)) return false;
  if (s.photo != null && !isPhotoDataUrl(s.photo)) return false;
  // A merge (spec §5.5): the survivor's old card ids, and the merged student's survivor.
  if (s.aliases != null && !(Array.isArray(s.aliases) && s.aliases.every(isStudentId))) return false;
  if (s.mergedInto != null && !isStudentId(s.mergedInto)) return false;
  // A card stub (made by a scan, sync-join). Older versions ignore the field.
  if (s.fromCard != null && typeof s.fromCard !== 'boolean') return false;
  return true;
}

/**
 * One attendance record as a backup file (and a pulled sync record) must hold it: id = studentId_date, a valid
 * date, timestamps and the deleted flag.
 * @param {unknown} r
 * @returns {boolean}
 */
export function isAttendanceRecord(r) {
  return !!r && typeof r === 'object' && nonEmpty(r.studentId) && isValidYmd(r.date) && stamps(r)
    && r.id === `${r.studentId}_${r.date}`;
}

/** settings.messageTemplates in a file: absent/null, or an object whose known keys hold strings ≤ 1000 chars. */
function templatesOk(t) {
  if (t == null) return true;
  if (typeof t !== 'object' || Array.isArray(t)) return false;
  // Unknown keys (a newer app version) are ignored on import (repo cleans the object), not rejected.
  return TEMPLATE_KEYS.every((k) => !Object.prototype.hasOwnProperty.call(t, k)
    || (typeof t[k] === 'string' && t[k].length <= MAX_TEMPLATE_CHARS));
}

/**
 * File name of a backup: fajr-backup-YYYY-MM-DD-HHMM.json (local time).
 * @param {Date} [now]
 * @returns {string}
 */
export function backupFileName(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `fajr-backup-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.json`;
}

/**
 * Backup reminder rule: there is attendance and no backup in the last 7 days.
 * @param {{lastBackupAt: number|null, attendanceCount: number, now: number}} state
 * @returns {boolean}
 */
export function shouldRemindBackup({ lastBackupAt, attendanceCount, now }) {
  if (!(attendanceCount >= 1)) return false;
  return !Number.isFinite(lastBackupAt) || now - lastBackupAt > 7 * DAY;
}
