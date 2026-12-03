import { sessionDays, presenceIndex, studentStats, byName, byTime, countsAsPresent } from './attendance.js';
import { formatHijri, datesInRange } from './dates.js';
import { toLatinDigits } from './format.js';

const liveStudents = students => students.filter(s => !s.deleted).sort(byName);
const pct = rate => (rate === null || rate === undefined ? '' : Math.round(rate * 100));
const opt = v => (v === undefined || v === null ? '' : v);
// Phone numbers and dates typed with Arabic-Indic digits are written with Latin digits (Excel can sort/dial them).
const latin = v => toLatinDigits(opt(v));

/**
 * Title of an exported report: «<mosque> — تقرير حضور الفجر — <period>» (empty parts are left out).
 * @param {string} mosqueName
 * @param {string} periodLabel
 * @returns {string}
 */
export function reportTitle(mosqueName, periodLabel) {
  return [String(mosqueName ?? '').trim(), 'تقرير حضور الفجر', String(periodLabel ?? '').trim()].filter(Boolean).join(' — ');
}

/**
 * Excel "الملخص" rows: one per live student (id, name, halaqa, parent phone, birth date, registration,
 * present, absent, rate %). A non-empty `title` adds a first row holding only the title (excel.js merges it).
 * @param {import('../types.js').Student[]} students
 * @param {import('../types.js').Attendance[]} records
 * @param {import('../types.js').DateRange} range
 * @param {import('../types.js').Ymd} today
 * @param {string} [title]
 * @returns {Array<Array<string|number>>}
 */
export function summarySheet(students, records, range, today, title = '') {
  const rows = title ? [[title]] : [];
  rows.push(['الرقم', 'الاسم', 'الحلقة', 'رقم ولي الأمر', 'تاريخ الميلاد', 'تاريخ التسجيل', 'أيام الحضور', 'أيام الغياب', 'النسبة %']);
  const pre = { sess: sessionDays(records), idx: presenceIndex(records) };
  for (const s of liveStudents(students)) {
    const st = studentStats(s, records, range, today, pre);
    rows.push([s.id, s.name, opt(s.halaqa), latin(s.parentPhone), latin(s.birthDate), latin(s.registeredOn),
      st.presentCount, st.absentCount, pct(st.rate)]);
  }
  return rows;
}

/**
 * Excel "الجدول" rows: students × session days of the range (header holds both dates); cells ✓ / ✗, or ''
 * before registration.
 * @param {import('../types.js').Student[]} students
 * @param {import('../types.js').Attendance[]} records
 * @param {import('../types.js').DateRange} range
 * @param {import('../types.js').Ymd} today
 * @param {number} offset Hijri offset
 * @returns {Array<Array<string|number>>}
 */
export function gridSheet(students, records, range, today, offset) {
  const hi = range.end < today ? range.end : today;
  const sess = sessionDays(records);
  const days = range.start <= hi ? datesInRange(range.start, hi).filter(d => sess.has(d)) : [];
  const idx = presenceIndex(records);
  const rows = [['الرقم', 'الاسم', 'الحلقة', ...days.map(d => `${d}\n${formatHijri(d, offset)}`)]];
  for (const s of liveStudents(students)) {
    const mine = idx.get(s.id);
    rows.push([s.id, s.name, opt(s.halaqa), ...days.map(d =>
      d < s.registeredOn || d > today ? '' : (mine && mine.has(d) ? '✓' : '✗'))]);
  }
  return rows;
}

/**
 * Excel "السجل" rows: every record in the range that counts as present (live, on/after registration) (dates in both calendars, time, student,
 * halaqa, method), oldest first.
 * @param {import('../types.js').Student[]} students
 * @param {import('../types.js').Attendance[]} records
 * @param {import('../types.js').DateRange} range
 * @param {number} offset Hijri offset
 * @returns {Array<Array<string|number>>}
 */
export function logSheet(students, records, range, offset) {
  const byId = new Map(students.map(s => [s.id, s]));
  const recs = records
    .filter(r => r.date >= range.start && r.date <= range.end && byId.has(r.studentId) && countsAsPresent(byId.get(r.studentId), r))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : byTime(a, b)));
  const rows = [['التاريخ الميلادي', 'التاريخ الهجري', 'الوقت', 'الرقم', 'الاسم', 'الحلقة', 'الطريقة']];
  for (const r of recs) {
    const s = byId.get(r.studentId);
    rows.push([r.date, formatHijri(r.date, offset), latin(r.time), s.id, s.name, opt(s.halaqa),
      r.method === 'manual' ? 'يدوي' : 'مسح']);
  }
  return rows;
}

/**
 * One student's report sheet: profile fields, counts, then the present and absent dates side by side.
 * @param {import('../types.js').Student} student
 * @param {import('../types.js').Attendance[]} records
 * @param {import('../types.js').DateRange} range
 * @param {import('../types.js').Ymd} today
 * @param {number} offset Hijri offset
 * @returns {Array<Array<string|number>>}
 */
export function studentSheet(student, records, range, today, offset) {
  const st = studentStats(student, records, range, today);
  const rows = [
    ['الرقم', student.id],
    ['الاسم', student.name],
    ['الحلقة', opt(student.halaqa)],
    ['رقم ولي الأمر', latin(student.parentPhone)],
    ['تاريخ الميلاد', latin(student.birthDate)],
    ['تاريخ التسجيل', latin(student.registeredOn)],
    ['أيام الحضور', st.presentCount],
    ['أيام الغياب', st.absentCount],
    ['النسبة %', pct(st.rate)],
    [],
    ['تواريخ الحضور', 'تواريخ الغياب'],
  ];
  const fmt = d => `${d} — ${formatHijri(d, offset)}`;
  const n = Math.max(st.present.length, st.absent.length);
  for (let i = 0; i < n; i++) {
    rows.push([i < st.present.length ? fmt(st.present[i]) : '', i < st.absent.length ? fmt(st.absent[i]) : '']);
  }
  return rows;
}

/**
 * "كل المدة": earliest registeredOn among live students .. today (today..today when there are none).
 * @param {import('../types.js').Student[]} students
 * @param {import('../types.js').Ymd} today
 * @returns {import('../types.js').DateRange}
 */
export function fullRange(students, today) {
  let start = today;
  for (const s of students) {
    if (!s.deleted && s.registeredOn && s.registeredOn < start) start = s.registeredOn;
  }
  return { start, end: today };
}
