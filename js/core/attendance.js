import { datesInRange } from './dates.js';

const live = records => records.filter(r => !r.deleted);

/**
 * The single "counts as present" rule shared by every present counter (stats, honor boards, daily report,
 * Excel log): a live record on or after the student's `registeredOn`. A record from before registration (e.g.
 * after the registration date was moved later) stays stored but is not counted. Session days are unaffected.
 * @param {{registeredOn: import('../types.js').Ymd}} student
 * @param {{deleted?: boolean, date: import('../types.js').Ymd}} rec
 * @returns {boolean}
 */
export function countsAsPresent(student, rec) {
  return !rec.deleted && rec.date >= student.registeredOn;
}
/**
 * Sort comparator: students by name in Arabic collation.
 * @param {{name: string}} a
 * @param {{name: string}} b
 * @returns {number}
 */
export const byName = (a, b) => a.name.localeCompare(b.name, 'ar');

/**
 * Sort comparator for attendance records of one day: by time of day, earliest first; records without a time
 * (a back-dated manual entry: `time` is '') come last.
 * @param {{time?: string}} a
 * @param {{time?: string}} b
 * @returns {number}
 */
export function byTime(a, b) {
  const x = a.time || '', y = b.time || '';
  if (!x !== !y) return x ? -1 : 1;
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * How many of the student's present days fall before `ymd` — the days a later registration date would exclude
 * (student form warning).
 * @param {import('../types.js').Student} student
 * @param {import('../types.js').Attendance[]} records
 * @param {import('../types.js').Ymd} ymd
 * @returns {number}
 */
export function presentDaysBefore(student, records, ymd) {
  const days = new Set();
  for (const r of records) {
    if (r.studentId === student.id && r.date < ymd && countsAsPresent(student, r)) days.add(r.date);
  }
  return days.size;
}

/**
 * Session days: every date with at least one live (not deleted) attendance record, for any student.
 * @param {import('../types.js').Attendance[]} records
 * @returns {Set<import('../types.js').Ymd>}
 */
export function sessionDays(records) {
  return new Set(live(records).map(r => r.date));
}

/**
 * studentId → the set of dates that student was present (live records only).
 * @param {import('../types.js').Attendance[]} records
 * @returns {Map<string, Set<import('../types.js').Ymd>>}
 */
export function presenceIndex(records) {
  const m = new Map();
  for (const r of live(records)) {
    if (!m.has(r.studentId)) m.set(r.studentId, new Set());
    m.get(r.studentId).add(r.date);
  }
  return m;
}

/**
 * Attendance of one student over a range: a session day on/after `registeredOn` and not after `today` is
 * "present" when the student has a record that day, else "absent"; other days count as neither.
 * Pass `pre` ({sess: sessionDays(records), idx: presenceIndex(records)}) when computing many students.
 * @param {import('../types.js').Student} student
 * @param {import('../types.js').Attendance[]} records
 * @param {import('../types.js').DateRange} range
 * @param {import('../types.js').Ymd} today
 * @param {{sess: Set<string>, idx: Map<string, Set<string>>}|null} [pre]
 * @returns {import('../types.js').StudentStats}
 */
export function studentStats(student, records, { start, end }, today, pre = null) {
  const sess = pre ? pre.sess : sessionDays(records);
  const mine = (pre ? pre.idx : presenceIndex(records)).get(student.id) || new Set();
  const lo = start > student.registeredOn ? start : student.registeredOn;
  const hi = end < today ? end : today;
  const present = [], absent = [];
  let streak = 0, longestStreak = 0;
  if (lo <= hi) {
    for (const d of datesInRange(lo, hi)) {
      if (!sess.has(d)) continue;
      if (mine.has(d)) {
        present.push(d);
        streak++;
        if (streak > longestStreak) longestStreak = streak;
      } else {
        absent.push(d);
        streak = 0;
      }
    }
  }
  const total = present.length + absent.length;
  return {
    present, absent,
    presentCount: present.length, absentCount: absent.length,
    rate: total ? present.length / total : null,
    longestStreak,
  };
}

/**
 * Calendar cell status of one day for a student.
 * @param {import('../types.js').Student} student
 * @param {import('../types.js').Ymd} ymd
 * @param {Set<string>|null|undefined} presentSet the student's present dates
 * @param {Set<string>} sessionSet all session days
 * @param {import('../types.js').Ymd} today
 * @returns {'future'|'off'|'before'|'present'|'absent'}
 */
export function dayStatus(student, ymd, presentSet, sessionSet, today) {
  if (ymd > today) return 'future';
  if (!sessionSet.has(ymd)) return 'off';
  if (ymd < student.registeredOn) return 'before';
  return presentSet && presentSet.has(ymd) ? 'present' : 'absent';
}

/**
 * Daily report: who was present (with scan time, earliest first; entries without a time — back-dated manual — last,
 * alphabetical) and who was absent (registered by then, alphabetical). On a non-session day nobody is absent.
 * @param {import('../types.js').Student[]} students the (filtered) students to report on
 * @param {import('../types.js').Attendance[]} records
 * @param {import('../types.js').Ymd} ymd
 * @returns {{present: {student: import('../types.js').Student, time: string, method: 'scan'|'manual'}[], absent: import('../types.js').Student[], isSessionDay: boolean}}
 */
export function dailyReport(students, records, ymd) {
  const day = live(records).filter(r => r.date === ymd);
  const isSessionDay = day.length > 0;
  const byId = new Map(students.map(s => [s.id, s]));
  const present = day
    .filter(r => byId.has(r.studentId) && countsAsPresent(byId.get(r.studentId), r))
    .map(r => ({ student: byId.get(r.studentId), time: r.time || '', method: r.method }))
    .sort((a, b) => byTime(a, b) || (a.time ? 0 : byName(a.student, b.student)));
  const here = new Set(present.map(p => p.student.id));
  const absent = isSessionDay
    ? students.filter(s => s.registeredOn <= ymd && !here.has(s.id)).sort(byName)
    : [];
  return { present, absent, isSessionDay };
}

/**
 * Plan of a bulk edit of one day's attendance («تعديل حضور هذا اليوم») as a DELTA against what the user saw:
 * `add` = students the user checked, `remove` = students the user unchecked. Re-planned against the current
 * records (inside the write transaction), so students the user did not touch are never written — a scan or a
 * cancellation made meanwhile (another tab) is kept. Only live students are considered (deleted/unknown ids and ids in
 * both lists are ignored). Adding a student already counted present, or removing one not counted, is a no-op. A
 * student to add registered after `ymd` is moved back to `ymd` when `moveRegistration`, else skipped. Removing
 * cancels only a record that counts as present (a hidden record before the registration date stays, invariant 3).
 * Lists are student ids in the order of `students`.
 * @param {import('../types.js').Student[]} students
 * @param {import('../types.js').Attendance[]} records any records (only those of `ymd` are used; tombstones too)
 * @param {import('../types.js').Ymd} ymd
 * @param {{add?: Iterable<string>, remove?: Iterable<string>}} delta
 * @param {{moveRegistration?: boolean}} [opts]
 * @returns {{add: string[], write: string[], remove: string[], move: string[], skip: string[], wasSession: boolean}}
 *   add: will count as present (and did not); write: need a new or revived record; remove: records to cancel;
 *   move: registration moved back to `ymd`; skip: registered after `ymd` and not moved; wasSession: the day had
 *   a live record before the edit.
 */
export function planDayAttendance(students, records, ymd, { add = [], remove = [] } = {}, { moveRegistration = false } = {}) {
  const toAdd = new Set(add);
  const toRemove = new Set(remove);
  for (const id of toAdd) if (toRemove.has(id)) { toAdd.delete(id); toRemove.delete(id); }
  const recOf = new Map();
  let wasSession = false;
  for (const r of records) {
    if (r.date !== ymd) continue;
    if (!r.deleted) wasSession = true;
    if (!recOf.has(r.studentId) || !r.deleted) recOf.set(r.studentId, r);
  }
  const plan = { add: [], write: [], remove: [], move: [], skip: [], wasSession };
  for (const s of students) {
    if (s.deleted || (!toAdd.has(s.id) && !toRemove.has(s.id))) continue;
    const rec = recOf.get(s.id);
    const live = !!rec && !rec.deleted;
    if (toRemove.has(s.id)) {
      if (live && countsAsPresent(s, rec)) plan.remove.push(s.id);
      continue;
    }
    if (ymd < s.registeredOn) {
      if (!moveRegistration) { plan.skip.push(s.id); continue; }
      plan.move.push(s.id);
    } else if (live) continue; // already present
    plan.add.push(s.id);
    if (!live) plan.write.push(s.id);
  }
  return plan;
}
