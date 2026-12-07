import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeData } from '../js/core/merge.js';
import { resetDrops } from '../js/core/sync-join.js';
import { todayYmd, addDays } from '../js/core/dates.js';

const st = (o) => ({ id: 's1', name: 'A', photo: null, parentPhone: '', birthDate: '', halaqa: 'h', registeredOn: '2026-01-10', createdAt: 1, updatedAt: 100, deleted: false, deviceId: 'd', ...o });
const at = (o) => ({ id: 's1_2026-02-01', studentId: 's1', date: '2026-02-01', time: '05:00', method: 'scan', deviceId: 'd', createdAt: 500, updatedAt: 500, deleted: false, ...o });
const data = (o) => ({ students: [], attendance: [], resetAt: null, ...o });

test('newer local name beats older incoming', () => {
  const r = mergeData(data({ students: [st({ name: 'New', updatedAt: 200 })] }), data({ students: [st({ name: 'Old', updatedAt: 100 })] }));
  assert.equal(r.students[0].name, 'New');
  assert.equal(r.stats.studentsUpdated, 0);
});
test('newer incoming wins and counts as updated', () => {
  const r = mergeData(data({ students: [st()] }), data({ students: [st({ name: 'B', updatedAt: 300 })] }));
  assert.equal(r.students[0].name, 'B');
  assert.equal(r.stats.studentsUpdated, 1);
});
test('equal updatedAt keeps local', () => {
  const r = mergeData(data({ students: [st({ name: 'L' })] }), data({ students: [st({ name: 'I' })] }));
  assert.equal(r.students[0].name, 'L');
});
test('newer incoming tombstone deletes local student', () => {
  const r = mergeData(data({ students: [st()] }), data({ students: [st({ deleted: true, updatedAt: 300 })] }));
  assert.equal(r.students[0].deleted, true);
});
test('older incoming tombstone does not delete', () => {
  const r = mergeData(data({ students: [st({ updatedAt: 300 })] }), data({ students: [st({ deleted: true, updatedAt: 200 })] }));
  assert.equal(r.students[0].deleted, false);
});
test('registeredOn takes the earlier, even when incoming wins or is a tombstone', () => {
  let r = mergeData(data({ students: [st({ registeredOn: '2026-03-01' })] }), data({ students: [st({ registeredOn: '2026-01-05', updatedAt: 300 })] }));
  assert.equal(r.students[0].registeredOn, '2026-01-05');
  r = mergeData(data({ students: [st({ registeredOn: '2026-01-05', updatedAt: 300 })] }), data({ students: [st({ registeredOn: '2026-03-01', updatedAt: 100, deleted: true })] }));
  assert.equal(r.students[0].registeredOn, '2026-01-05');
  r = mergeData(data({ students: [st({ registeredOn: '2026-03-01', updatedAt: 300 })] }), data({ students: [st({ registeredOn: '2026-01-05', updatedAt: 100, deleted: true })] }));
  assert.equal(r.students[0].registeredOn, '2026-01-05');
});
test('attendance before incoming resetAt is dropped, including local live ones', () => {
  const r = mergeData(
    data({ attendance: [at({ createdAt: 500 }), at({ id: 's1_2026-02-02', date: '2026-02-02', createdAt: 900 })] }),
    data({ resetAt: 600, attendance: [at({ id: 's2_2026-02-01', studentId: 's2', createdAt: 100 })] }),
  );
  assert.equal(r.resetAt, 600);
  assert.deepEqual(r.attendance.map((a) => a.id), ['s1_2026-02-02']);
  assert.equal(r.stats.attendanceAdded, 0);
});
test('resetAt is max, nulls ignored', () => {
  assert.equal(mergeData(data({ resetAt: 5 }), data()).resetAt, 5);
  assert.equal(mergeData(data(), data({ resetAt: 7 })).resetAt, 7);
  assert.equal(mergeData(data({ resetAt: 5 }), data({ resetAt: 7 })).resetAt, 7);
  assert.equal(mergeData(data(), data()).resetAt, null);
});
test('stats counts', () => {
  const r = mergeData(
    data({ students: [st(), st({ id: 's2' })], attendance: [at()] }),
    data({ students: [st({ name: 'X', updatedAt: 200 }), st({ id: 's3' })], attendance: [at({ updatedAt: 800, deleted: true }), at({ id: 's3_2026-02-01', studentId: 's3' })] }),
  );
  assert.deepEqual(r.stats, { studentsAdded: 1, studentsUpdated: 1, attendanceAdded: 1, attendanceUpdated: 1, studentsRemoved: 0, attendanceRemoved: 1 });
  assert.equal(r.students.length, 3);
});
test('inputs are not mutated', () => {
  const l = data({ students: [st({ registeredOn: '2026-03-01' })], attendance: [at()] });
  const i = data({ resetAt: 600, students: [st({ registeredOn: '2026-01-01', updatedAt: 300 })], attendance: [at({ updatedAt: 900 })] });
  const lc = structuredClone(l), ic = structuredClone(i);
  mergeData(l, i);
  assert.deepEqual(l, lc);
  assert.deepEqual(i, ic);
});

test('registeredOn merge does not mutate inputs in either direction', () => {
  // local wins (tie) while incoming has earlier registeredOn
  let l = data({ students: [st({ registeredOn: '2026-03-01' })] });
  let i = data({ students: [st({ registeredOn: '2026-01-01' })] });
  let lc = structuredClone(l), ic = structuredClone(i);
  let r = mergeData(l, i);
  assert.equal(r.students[0].registeredOn, '2026-01-01');
  assert.deepEqual(l, lc);
  assert.deepEqual(i, ic);
  // incoming wins while local has earlier registeredOn
  l = data({ students: [st({ registeredOn: '2026-01-01' })] });
  i = data({ students: [st({ registeredOn: '2026-03-01', updatedAt: 300 })] });
  lc = structuredClone(l); ic = structuredClone(i);
  r = mergeData(l, i);
  assert.equal(r.students[0].registeredOn, '2026-01-01');
  assert.deepEqual(l, lc);
  assert.deepEqual(i, ic);
});

test('preview: counts live local records a merge would remove or hide', () => {
  // newer resetAt in the file drops local live attendance created before it
  let r = mergeData(data({ students: [st()], attendance: [at({ createdAt: 500 })] }), data({ resetAt: 600 }));
  assert.equal(r.stats.attendanceRemoved, 1);
  assert.equal(r.stats.studentsRemoved, 0);
  // newer student tombstone: the student and their (still live) attendance are hidden
  r = mergeData(data({ students: [st()], attendance: [at()] }), data({ students: [st({ deleted: true, updatedAt: 300 })] }));
  assert.deepEqual([r.stats.studentsRemoved, r.stats.attendanceRemoved], [1, 1]);
  // local tombstones are not counted again; an older file removes nothing
  r = mergeData(data({ students: [st({ deleted: true, updatedAt: 300 })], attendance: [at({ deleted: true })] }), data({ students: [st()] }));
  assert.deepEqual([r.stats.studentsRemoved, r.stats.attendanceRemoved], [0, 0]);
  r = mergeData(data({ students: [st()], attendance: [at()] }), data({ students: [st({ id: 's9' })] }));
  assert.deepEqual([r.stats.studentsRemoved, r.stats.attendanceRemoved], [0, 0]);
});

test('resetRule: while synced the reset keeps a later day created before it (slow clock), as sync does', () => {
  const resetAt = new Date(2026, 1, 10, 22, 0).getTime();
  const day = todayYmd(new Date(resetAt));
  const recs = [at({ id: 's1_a', date: day, createdAt: resetAt - 60_000 }), at({ id: 's1_b', date: addDays(day, 1), createdAt: resetAt - 60_000 })];
  assert.deepEqual(mergeData(data({ attendance: recs }), data({ resetAt })).attendance.map((r) => r.id), [], 'default: createdAt alone');
  assert.deepEqual(mergeData(data({ attendance: recs }), data({ resetAt }), { resetRule: resetDrops }).attendance.map((r) => r.id), ['s1_b']);
});
