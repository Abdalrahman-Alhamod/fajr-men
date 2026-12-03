import { toLatinDigits } from './format.js';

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

/**
 * Distinct non-empty halaqa names, in Arabic order.
 * @param {import('../types.js').Student[]} students
 * @returns {string[]}
 */
export function listHalaqat(students) {
  return [...new Set(students.map(s => s.halaqa).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));
}
