import { toLatinDigits } from './format.js';
import { STUB_STAMP } from './sync-join.js';

/**
 * Normalize Arabic text for search: drop harakat/tatweel/zero-width marks, unify alef forms, ؤ→و, ئ/ى→ي,
 * ة→ه, lowercase, collapse spaces.
 * @param {unknown} s
 * @returns {string}
 */
export function normalizeArabic(s) {
  return String(s ?? '')
    .replace(/[\u064B-\u065F\u0670\u0640\u200B-\u200F]/g, '') // harakat, extra marks, tatweel, zero-width/bidi marks
    .replace(/[أإآ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// Arabic-Indic digits (typed on an Arabic keyboard, or stored that way) become Latin before matching.
const digits = s => toLatinDigits(s).replace(/\D/g, '');

/**
 * Search and filter students, sorted by name. `query` matches name, id, halaqa (normalized) or ≥ 3 digits of
 * the parent phone; `halaqa`: null = all, '' = without halaqa, else that halaqa.
 * @param {import('../types.js').Student[]} students
 * @param {{query?: string, halaqa?: string|null}} [opts]
 * @returns {import('../types.js').Student[]}
 */
export function filterStudents(students, { query = '', halaqa = null } = {}) {
  const q = normalizeArabic(query);
  const qd = digits(query);
  const out = students.filter(s => {
    if (halaqa !== null) {
      if (halaqa === '' ? (s.halaqa || '') !== '' : s.halaqa !== halaqa) return false;
    }
    if (!q) return true;
    if (normalizeArabic(s.name).includes(q)) return true;
    if (String(s.id ?? '').toLowerCase().includes(q)) return true;
    if (normalizeArabic(s.halaqa).includes(q)) return true;
    if (qd.length >= 3 && digits(s.parentPhone).includes(qd)) return true;
    return false;
  });
  return out.sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));
}

const byName = (a, b) => String(a.name).localeCompare(String(b.name), 'ar');

/**
 * Order students (a new array). `by`: name (default, also for an unknown value) | added (createdAt, newest first) |
 * edited (updatedAt, newest first; card stubs last) | most / least (this month's present count, then rate; a null
 * rate last). `stats`: Map(id → {presentCount, rate}). Remaining ties break by name.
 * @param {import('../types.js').Student[]} students
 * @param {string} [by]
 * @param {Map<string, {presentCount: number, rate: number|null}>} [stats]
 * @returns {import('../types.js').Student[]}
 */
export function sortStudents(students, by = 'name', stats = new Map()) {
  const st = (s) => stats?.get?.(s.id) ?? { presentCount: 0, rate: null };
  const num = (v) => (Number.isFinite(v) ? v : 0);
  const stub = (s) => s.fromCard === true && s.updatedAt === STUB_STAMP;
  /** @type {(a: any, b: any) => number} */
  let cmp = byName;
  if (by === 'added') cmp = (a, b) => num(b.createdAt) - num(a.createdAt);
  else if (by === 'edited') cmp = (a, b) => (stub(a) - stub(b)) || num(b.updatedAt) - num(a.updatedAt);
  else if (by === 'most' || by === 'least') {
    const dir = by === 'most' ? -1 : 1;
    cmp = (a, b) => {
      const x = st(a), y = st(b);
      if (x.presentCount !== y.presentCount) return dir * (x.presentCount - y.presentCount);
      const nx = x.rate == null, ny = y.rate == null;
      if (nx !== ny) return nx ? 1 : -1;
      return nx ? 0 : dir * (x.rate - y.rate);
    };
  }
  return [...students].sort((a, b) => cmp(a, b) || byName(a, b));
}

/**
 * Distinct non-empty halaqa names, in Arabic order.
 * @param {import('../types.js').Student[]} students
 * @returns {string[]}
 */
export function listHalaqat(students) {
  return [...new Set(students.map(s => s.halaqa).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));
}
