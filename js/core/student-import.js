// Student list import (pure): find the columns of a sheet, clean the cells and check every row.
// Works on rows of SheetJS cells ({v, w, t}) or plain strings/numbers; touches no DOM, storage or XLSX global.

import { normalizeArabic } from './search.js';
import { nameKey } from './names.js';
import { toLatinDigits } from './format.js';

export const MAX_ROWS = 2000;
export const MAX_BYTES = 5 * 1024 * 1024;
export const HEADER_SCAN_ROWS = 5;
export const NAME_SCAN_ROWS = 20;

export const HEADER_ALIASES = Object.freeze({
  name: ['الاسم', 'اسم الطالب', 'الطالب', 'name'],
  halaqa: ['الحلقة', 'حلقة', 'المجموعة'],
  phone: ['هاتف', 'جوال', 'رقم ولي الأمر', 'هاتف ولي الأمر', 'الجوال', 'phone'],
  birth: ['تاريخ الميلاد', 'الميلاد', 'birth'],
});

export const STATUS_LABELS = Object.freeze({
  new: 'جديد',
  exists: 'موجود مسبقاً',
  dup: 'مكرر في الملف',
  noname: 'بلا اسم',
});
export const DUPLICATE_HINT = 'اكتب الاسم الثلاثي لتمييزه';
export const WARN_PHONE = 'رقم الهاتف غير صالح — أُهمل';
export const WARN_BIRTH = 'تاريخ الميلاد غير مفهوم — أُهمل';
export const ERR_TOO_MANY_ROWS = 'الملف يحتوي أكثر من ٢٠٠٠ صف — قسّمه إلى ملفات أصغر';
export const ERR_TOO_BIG = 'حجم الملف أكبر من ٥ ميغابايت';
export const ERR_UNREADABLE = 'تعذّرت قراءة الملف — احفظه بصيغة xlsx وجرّب مرة أخرى';

const FIELDS = ['name', 'halaqa', 'phone', 'birth'];
const ALIAS_KEYS = Object.fromEntries(FIELDS.map(f => [f, new Set(HEADER_ALIASES[f].map(normalizeArabic))]));
// Looser, per field: a header cell containing one of these words (checked halaqa first, so «اسم الحلقة» is not a name).
const HEADER_WORDS = [
  ['halaqa', /حلق|مجموع|group/],
  ['birth', /ميلاد|birth/],
  ['phone', /هاتف|جوال|موبايل|phone|mobile/],
  ['name', /اسم|name/],
];
// A cell is a loose header only when every word in it is a header word (so a name such as «أسماء محمد» never is).
const HEADER_VOCAB = new Set([
  ...['اسم', 'الاسم', 'اسماء', 'الاسماء', 'الطالب', 'طالب', 'الثلاثي', 'الرباعي', 'الكامل', 'الكاملة',
    'رقم', 'الرقم', 'هاتف', 'الهاتف', 'جوال', 'الجوال', 'موبايل', 'الموبايل', 'ولي', 'الأمر', 'أمر',
    'تاريخ', 'التاريخ', 'الميلاد', 'ميلاد', 'الحلقة', 'حلقة', 'المجموعة', 'مجموعة'].map(normalizeArabic),
  'name', 'full', 'student', 'phone', 'mobile', 'parent', 'birth', 'date', 'group', 'no', 'number',
]);
const onlyHeaderWords = t => {
  const words = t.split(/[\s/\\\-:*().،,؛;_|#]+/).filter(Boolean);
  return words.length > 0 && words.every(w => HEADER_VOCAB.has(w));
};
const TITLE_START = /^(قائمه|كشف|سجل|جدول)/; // «قائمة طلاب الحلقة» is a title, not a header
/** @returns {{field: string, exact: boolean}|null} */
function headerField(t) {
  for (const f of FIELDS) if (ALIAS_KEYS[f].has(t)) return { field: f, exact: true };
  if (TITLE_START.test(t) || !onlyHeaderWords(t)) return null;
  for (const [f, re] of HEADER_WORDS) if (re.test(t)) return { field: f, exact: false };
  return null;
}

const isObj = c => c != null && typeof c === 'object' && !(c instanceof Date);
const BIDI_MARKS = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g;
const clean = s => String(s ?? '').replace(BIDI_MARKS, '').replace(/\s+/g, ' ').trim();

/** Displayed text of a cell (w when present, else the raw value), cleaned. */
function cellText(c) {
  if (c == null) return '';
  if (isObj(c)) {
    if (typeof c.w === 'string' && c.w.trim() !== '') return clean(c.w);
    if (c.v instanceof Date) return ymdOfDate(c.v);
    return clean(c.v);
  }
  return clean(c);
}

const rawOf = c => (isObj(c) ? c.v : c);
const isBlank = c => cellText(c) === '';

/** @param {Date} d */
function ymdOfDate(d) {
  if (isNaN(d)) return '';
  const p = n => String(n).padStart(2, '0');
  return `${String(d.getFullYear()).padStart(4, '0')}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Excel serial (1900 date system, with Excel's fake 1900-02-29 as serial 60) → 'YYYY-MM-DD'; null when invalid.
 * @param {number} n
 * @returns {string|null}
 */
export function excelSerialToYmd(n) {
  if (typeof n !== 'number' || !isFinite(n)) return null;
  const d = Math.floor(n);
  if (d < 1 || d === 60 || d > 2958465) return null;
  const ms = Date.UTC(1899, 11, d < 60 ? 31 : 30) + d * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Find the header row (first non-empty row among the first 5 with known headers) and map the fields to columns.
 * Without a header the name is the first column holding mostly text in the first 20 rows.
 * @param {unknown[][]} rows
 * @returns {{headerRow: number, map: {name: number, halaqa: number, phone: number, birth: number}}}
 */
export function detectColumns(rows) {
  const map = { name: -1, halaqa: -1, phone: -1, birth: -1 };
  // The header is the best-scoring row among the first rows (exact names count double; the earliest wins a tie).
  let best = null;
  for (let r = 0; r < Math.min(HEADER_SCAN_ROWS, rows.length); r++) {
    const row = rows[r] || [];
    const found = { ...map };
    let score = 0;
    row.forEach((c, i) => {
      const t = normalizeArabic(cellText(c).replace(/[\s:*：]+$/, ''));
      const hit = t && headerField(t);
      if (hit && found[hit.field] < 0) { found[hit.field] = i; score += hit.exact ? 2 : 1; }
    });
    if (score && (!best || score > best.score)) best = { r, found, score };
  }
  if (best) {
    const { r, found } = best;
    if (found.name < 0) found.name = textColumn(rows, r + 1, new Set(Object.values(found)));
    return { headerRow: r, map: found };
  }
  map.name = textColumn(rows, 0, new Set());
  return { headerRow: -1, map };
}

function textColumn(rows, from, skip) {
  const slice = rows.slice(from, from + NAME_SCAN_ROWS);
  const width = slice.reduce((m, r) => Math.max(m, (r || []).length), 0);
  for (let i = 0; i < width; i++) {
    if (skip.has(i)) continue;
    let text = 0, other = 0;
    for (const r of slice) {
      const c = (r || [])[i];
      if (isBlank(c)) continue;
      const raw = rawOf(c);
      const numeric = typeof raw === 'number' || raw instanceof Date || (typeof raw === 'boolean')
        || /^[\d\s+\-./:()٠-٩۰-۹]+$/.test(cellText(c));
      if (numeric) other++; else text++;
    }
    if (text > 0 && text > other) return i;
  }
  return -1;
}

/** Phone from the displayed text; '' when not 6–15 digits (optionally led by +). null when the cell is empty. */
function cleanPhone(c) {
  if (isBlank(c)) return null;
  let s;
  const raw = rawOf(c);
  const w = isObj(c) && typeof c.w === 'string' ? c.w.trim() : '';
  if (typeof raw === 'number') {
    const usable = w !== '' && !/e/i.test(w) && /^[+\d\s\-().٠-٩۰-۹]+$/.test(w);
    s = usable ? w : (isFinite(raw) ? BigInt(Math.round(raw)).toString() : '');
    s = toLatinDigits(s).replace(/^(\d+)\.\d+$/, '$1'); // 501234567.0 -> 501234567
  } else {
    s = toLatinDigits(cellText(c));
    // A single dot between digits is a decimal (501234567.0), not a separator: invalid. Dots only separate 3+ groups.
    if (/^\d+\.\d+$/.test(s.trim())) return '';
  }
  s = s.replace(/[\s\-().]/g, '');
  return /^\+?\d{6,15}$/.test(s) ? s : '';
}

/** Birth date → 'YYYY-MM-DD'; '' when not understood or after `today`. null when the cell is empty. */
function cleanBirth(c, today) {
  if (isBlank(c)) return null;
  const raw = rawOf(c);
  let ymd = null;
  if (raw instanceof Date) ymd = ymdOfDate(raw) || null;
  else if (typeof raw === 'number') {
    // A small number (a year such as 2010) is a date only when its displayed text looks like one.
    const w = isObj(c) && typeof c.w === 'string' ? toLatinDigits(c.w) : '';
    if (raw >= 10000 || /\d+[/.-]\d+[/.-]\d+/.test(w)) ymd = excelSerialToYmd(raw);
  }
  else {
    const s = toLatinDigits(cellText(c)).replace(/[ T]\d{1,2}:\d{2}(:\d{2})?$/, '');
    let y, m, d, x;
    if ((x = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) [y, m, d] = [x[1], x[2], x[3]];
    else if ((x = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s))) [d, m, y] = [x[1], x[2], x[3]];
    if (y) {
      const dt = new Date(Date.UTC(+y, +m - 1, +d));
      if (+y >= 1900 && dt.getUTCFullYear() === +y && dt.getUTCMonth() === +m - 1 && dt.getUTCDate() === +d) {
        ymd = dt.toISOString().slice(0, 10);
      }
    }
  }
  return ymd && ymd <= today ? ymd : '';
}

/**
 * Check every data row. Completely empty rows are omitted; the first of two same-named rows is kept.
 * @param {unknown[][]} rows
 * @param {{name: number, halaqa: number, phone: number, birth: number}} map
 * @param {number} headerRow  -1 when there is no header
 * @param {{name: string, deleted?: boolean}[]} existingStudents
 * @param {string} today  'YYYY-MM-DD'
 * @throws {Error} with ERR_TOO_MANY_ROWS when there are more than MAX_ROWS data rows
 */
export function buildPreview(rows, map, headerRow, existingStudents, today) {
  const live = new Set();
  for (const s of existingStudents || []) if (!s.deleted) live.add(nameKey(s.name));
  const seen = new Set();
  const items = [];
  const counts = { new: 0, exists: 0, dup: 0, noname: 0 };
  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    if (row.every(isBlank)) continue;
    if (items.length >= MAX_ROWS) throw new Error(ERR_TOO_MANY_ROWS);
    const at = i => (i >= 0 ? row[i] : undefined);
    const name = cellText(at(map.name));
    const halaqa = cellText(at(map.halaqa));
    const warnings = [];
    let parentPhone = '', birthDate = '', status;
    if (!name || !nameKey(name)) status = 'noname';
    else {
      const phone = cleanPhone(at(map.phone));
      if (phone === '') warnings.push(WARN_PHONE); else if (phone) parentPhone = phone;
      const birth = cleanBirth(at(map.birth), today);
      if (birth === '') warnings.push(WARN_BIRTH); else if (birth) birthDate = birth;
      const key = nameKey(name);
      if (live.has(key)) status = 'exists';
      else if (seen.has(key)) status = 'dup';
      else { status = 'new'; seen.add(key); }
    }
    counts[status]++;
    items.push({ row: r + 1, name, halaqa, parentPhone, birthDate, status, warnings });
  }
  return { items, counts };
}
