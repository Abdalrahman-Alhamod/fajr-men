// Unique student names: two live students may not share a name once Arabic spelling variants are folded.

import { normalizeArabic } from './search.js';

export const DUPLICATE_NAME = 'يوجد طالب بهذا الاسم — اكتب الاسم الثلاثي';

/**
 * Comparison key of a name: harakat, tatweel and spacing are ignored, alef/yaa/taa-marbuta forms are folded.
 * @param {string} name
 * @returns {string}
 */
export function nameKey(name) {
  return normalizeArabic(name);
}

/**
 * Groups of 2 or more live students sharing a name key. Members are sorted by createdAt then id; groups by the
 * first member's name in Arabic order.
 * @param {import('../types.js').Student[]} students
 * @returns {import('../types.js').Student[][]}
 */
export function duplicateGroups(students) {
  const byKey = new Map();
  for (const s of students) {
    if (s.deleted) continue;
    const k = nameKey(s.name);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(s);
  }
  const groups = [];
  for (const g of byKey.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => (a.createdAt - b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    groups.push(g);
  }
  return groups.sort((a, b) => a[0].name.localeCompare(b[0].name, 'ar'));
}
