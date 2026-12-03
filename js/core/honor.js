import { countsAsPresent } from './attendance.js';

// studentId → attended days in the range, counting only records that count as present for that student.
const countsIn = (students, records, { start, end }) => {
  const byId = new Map(students.map(s => [s.id, s]));
  const m = new Map();
  for (const r of records) {
    const s = byId.get(r.studentId);
    if (!s || !countsAsPresent(s, r) || r.date < start || r.date > end) continue;
    if (!m.has(r.studentId)) m.set(r.studentId, new Set());
    m.get(r.studentId).add(r.date);
  }
  return new Map([...m].map(([k, v]) => [k, v.size]));
};
const byName = (a, b) => a.name.localeCompare(b.name, 'ar');

/**
 * Honor board "المشاركون": every student with at least one attendance in the range, alphabetical.
 * @param {import('../types.js').Student[]} students
 * @param {import('../types.js').Attendance[]} records
 * @param {import('../types.js').DateRange} range
 * @returns {import('../types.js').Student[]}
 */
export function participants(students, records, range) {
  const c = countsIn(students, records, range);
  return students.filter(s => (c.get(s.id) || 0) > 0).sort(byName);
}

/**
 * Honor board "الأكثر حضوراً": students by attended days (descending, then by name); ties share a rank
 * (competition ranking 1, 1, 3) and everyone with rank ≤ `limit` is kept, so ties can exceed `limit` entries.
 * @param {import('../types.js').Student[]} students
 * @param {import('../types.js').Attendance[]} records
 * @param {import('../types.js').DateRange} range
 * @param {number} [limit]
 * @returns {{student: import('../types.js').Student, count: number, rank: number}[]}
 */
export function topAttendees(students, records, range, limit = 10) {
  const c = countsIn(students, records, range);
  const list = students
    .map(student => ({ student, count: c.get(student.id) || 0 }))
    .filter(x => x.count > 0)
    .sort((a, b) => b.count - a.count || byName(a.student, b.student));
  list.forEach((x, i) => { x.rank = i > 0 && list[i - 1].count === x.count ? list[i - 1].rank : i + 1; });
  return list.filter(x => x.rank <= limit);
}
