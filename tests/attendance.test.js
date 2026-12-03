import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionDays, presenceIndex, studentStats, dayStatus, dailyReport } from '../js/core/attendance.js';

const st = (id, name, registeredOn) => ({ id, name, registeredOn, deleted: false });
const A = st('A', 'أحمد', '2026-11-01');
const B = st('B', 'بلال', '2026-11-01');
const C = st('C', 'تميم', '2026-11-20');
const rec = (s, date, time, deleted = false) => ({ id: `${s}_${date}`, studentId: s, date, time, method: 'scan', deleted });
const recs = [
  rec('A', '2026-11-02', '05:10'), rec('A', '2026-11-03', '05:05'), rec('A', '2026-11-05', '05:12'),
  rec('B', '2026-11-03', '05:20'), rec('C', '2026-11-21', '05:15'), rec('B', '2026-11-05', '05:30', true),
];
const R = { start: '2026-11-01', end: '2026-11-30' };
const T = '2026-11-30';
const idx = presenceIndex(recs);
const sess = sessionDays(recs);

test('sessionDays ignores deleted', () => {
  assert.deepEqual([...sess].sort(), ['2026-11-02', '2026-11-03', '2026-11-05', '2026-11-21']);
});
test('studentStats', () => {
  const a = studentStats(A, recs, R, T);
  assert.equal(a.presentCount, 3); assert.equal(a.absentCount, 1); assert.deepEqual(a.absent, ['2026-11-21']);
  assert.equal(a.longestStreak, 3); assert.equal(a.rate, 0.75);
  assert.equal(studentStats(C, recs, R, T).absentCount, 0);
  assert.equal(studentStats(B, recs, R, T).absent.includes('2026-11-05'), true);
  assert.equal(studentStats(C, [], R, T).rate, null);
});
test('streak broken by absent session day', () => {
  const b = studentStats(B, recs, R, T);
  assert.equal(b.longestStreak, 1);
});
test('end clipped to today', () => {
  const s = studentStats(A, recs, R, '2026-11-04');
  assert.equal(s.presentCount, 2); assert.equal(s.absentCount, 0);
});
test('dayStatus', () => {
  assert.equal(dayStatus(A, '2026-11-04', idx.get('A'), sess, T), 'off');
  assert.equal(dayStatus(C, '2026-11-03', idx.get('C'), sess, T), 'before');
  assert.equal(dayStatus(A, '2026-12-01', idx.get('A'), sess, T), 'future');
  assert.equal(dayStatus(A, '2026-11-03', idx.get('A'), sess, T), 'present');
  assert.equal(dayStatus(A, '2026-11-21', idx.get('A'), sess, T), 'absent');
  assert.equal(dayStatus(B, '2026-11-02', idx.get('B'), sess, T), 'absent');
});
test('dailyReport', () => {
  const d = dailyReport([A, B, C], recs, '2026-11-03');
  assert.deepEqual(d.present.map(p => p.student.id), ['A', 'B']);
  assert.equal(d.present[0].time, '05:05');
  assert.deepEqual(d.absent, []);
  assert.equal(dailyReport([A, B, C], recs, '2026-11-04').isSessionDay, false);
  assert.deepEqual(dailyReport([A, B, C], recs, '2026-11-04').absent, []);
  assert.deepEqual(dailyReport([A, B, C], recs, '2026-11-21').absent.map(s => s.id), ['A', 'B']);
});
test('studentStats identical with precomputed index', () => {
  const pre = { sess, idx };
  for (const s of [A, B, C]) {
    for (const t of [T, '2026-11-04']) assert.deepEqual(studentStats(s, recs, R, t, pre), studentStats(s, recs, R, t));
  }
});

test('countsAsPresent: live and on/after registeredOn only', async () => {
  const { countsAsPresent } = await import('../js/core/attendance.js');
  const s = st('X', 'خالد', '2026-11-10');
  assert.equal(countsAsPresent(s, rec('X', '2026-11-10', '05:00')), true);
  assert.equal(countsAsPresent(s, rec('X', '2026-11-09', '05:00')), false);
  assert.equal(countsAsPresent(s, rec('X', '2026-11-12', '05:00', true)), false);
});

test('dailyReport: a record before registeredOn is not present (and not absent)', () => {
  const late = st('L', 'لؤي', '2026-11-04');
  const r = dailyReport([A, late], [rec('A', '2026-11-03', '05:00'), rec('L', '2026-11-03', '05:01')], '2026-11-03');
  assert.deepEqual(r.present.map(p => p.student.id), ['A']);
  assert.deepEqual(r.absent.map(s => s.id), []);
  assert.equal(r.isSessionDay, true);
});

test('presentDaysBefore: present days a later registration date would exclude', async () => {
  const { presentDaysBefore } = await import('../js/core/attendance.js');
  // A: present 11-02, 11-03, 11-05 (registered 11-01)
  assert.equal(presentDaysBefore(A, recs, '2026-11-04'), 2);
  assert.equal(presentDaysBefore(A, recs, '2026-11-01'), 0);
  // B's 11-05 record is deleted → not counted
  assert.equal(presentDaysBefore(B, recs, '2026-11-30'), 1);
});

// ---------- back-dated bulk entry ----------
test('dailyReport: records without a time (back-dated manual) come after the timed ones, by name', () => {
  const r = dailyReport([A, B, C], [
    { ...rec('C', '2026-11-25', ''), method: 'manual' }, rec('B', '2026-11-25', '05:20'),
    { ...rec('A', '2026-11-25', ''), method: 'manual' },
  ], '2026-11-25');
  assert.deepEqual(r.present.map(p => p.student.id), ['B', 'A', 'C']);
  assert.deepEqual(r.present.map(p => p.method), ['scan', 'manual', 'manual']);
});

test('planDayAttendance: a delta (add, revive, remove; no-ops; untouched students never planned)', async () => {
  const { planDayAttendance } = await import('../js/core/attendance.js');
  const day = '2026-11-03';
  // A present (live), B present (live), C registered after the day; D has a tombstone that day.
  const D = st('D', 'داود', '2026-11-01');
  const records = [rec('A', day, '05:05'), rec('B', day, '05:20'), rec('D', day, '05:00', true), rec('A', '2026-11-04', '05:00')];
  const p = planDayAttendance([A, B, C, D], records, day, { add: ['D'], remove: ['B'] });
  assert.deepEqual([p.add, p.write, p.remove, p.move, p.skip, p.wasSession], [['D'], ['D'], ['B'], [], [], true]);
  // adding someone already present / removing someone not present: no-ops (idempotent re-apply)
  const again = planDayAttendance([A, B, C, D], records, day, { add: ['A'], remove: ['D'] });
  assert.deepEqual([again.add, again.write, again.remove], [[], [], []]);
  // nothing touched: nothing planned (B stays present though not listed)
  const none = planDayAttendance([A, B, C, D], records, day, {});
  assert.deepEqual([none.add, none.remove], [[], []]);
  // an id in both lists is ignored
  assert.deepEqual(planDayAttendance([A, B, C, D], records, day, { add: ['B'], remove: ['B'] }).remove, []);
});

test('planDayAttendance: students registered after the day are moved back only when asked', async () => {
  const { planDayAttendance } = await import('../js/core/attendance.js');
  const day = '2026-11-10';
  const off = planDayAttendance([A, C], [], day, { add: ['A', 'C'] });
  assert.deepEqual([off.add, off.write, off.move, off.skip, off.wasSession], [['A'], ['A'], [], ['C'], false]);
  const on = planDayAttendance([A, C], [], day, { add: ['A', 'C'] }, { moveRegistration: true });
  assert.deepEqual([on.add, on.write, on.move, on.skip], [['A', 'C'], ['A', 'C'], ['C'], []]);
  // A hidden live record (before registration) is not cancelled by a remove, and counts once moved (no write).
  const hidden = [rec('C', day, '05:00')];
  assert.deepEqual(planDayAttendance([A, C], hidden, day, { remove: ['C'] }).remove, []);
  const moved = planDayAttendance([A, C], hidden, day, { add: ['C'] }, { moveRegistration: true });
  assert.deepEqual([moved.add, moved.write, moved.move], [['C'], [], ['C']]);
});

test('planDayAttendance: deleted and unknown students are ignored', async () => {
  const { planDayAttendance } = await import('../js/core/attendance.js');
  const gone = { ...st('G', 'غائب', '2026-11-01'), deleted: true };
  const p = planDayAttendance([A, gone], [rec('G', '2026-11-05', '05:00')], '2026-11-05', { add: ['A', 'NOPE'], remove: ['G'] });
  assert.deepEqual([p.add, p.write, p.remove], [['A'], ['A'], []]);
});
