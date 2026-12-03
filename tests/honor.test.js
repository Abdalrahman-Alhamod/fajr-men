import { test } from 'node:test';
import assert from 'node:assert/strict';
import { participants, topAttendees } from '../js/core/honor.js';

const mk = (id, name) => ({ id, name, registeredOn: '2026-11-01', deleted: false });
const rec = (s, d) => ({ id: `${s}_${d}`, studentId: s, date: d, time: '05:00', deleted: false });
const days = n => Array.from({ length: n }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
const r = { start: '2026-11-01', end: '2026-11-30' };
const mkRecs = (id, n) => days(n).map(d => rec(id, d));

test('ranks with ties, excludes zero', () => {
  const st = [mk('E', 'جابر'), mk('D', 'ثابت'), mk('C', 'تميم'), mk('B', 'بلال'), mk('A', 'أحمد')];
  const recs = [...mkRecs('A', 3), ...mkRecs('B', 2), ...mkRecs('C', 2), ...mkRecs('D', 1)];
  assert.deepEqual(topAttendees(st, recs, r).map(x => [x.student.id, x.rank]), [['A', 1], ['B', 2], ['C', 2], ['D', 4]]);
  assert.deepEqual(participants(st, recs, r).map(s => s.id), ['A', 'B', 'C', 'D']);
});
test('ties at limit all included', () => {
  const names = 'أبجدهوزحطيكلمنسعفصقرشتثخذضظغ';
  const many = [], manyRecs = [];
  for (let i = 0; i < 12; i++) {
    const id = 'S' + i; many.push(mk(id, names[i]));
    manyRecs.push(...mkRecs(id, i < 10 ? 12 - i : 3));
  }
  const top = topAttendees(many, manyRecs, r);
  assert.equal(top.length, 12);
  assert.equal(top.at(-1).rank, 10);
});
test('range and deleted respected', () => {
  const st = [mk('A', 'أحمد')];
  const recs = [rec('A', '2026-10-30'), { ...rec('A', '2026-11-02'), deleted: true }];
  assert.deepEqual(topAttendees(st, recs, r), []);
});

test('records before registeredOn do not count on the boards', () => {
  const late = { id: 'L', name: 'لؤي', registeredOn: '2026-11-03', deleted: false };
  const early = mk('A', 'أحمد');
  const recs = [...mkRecs('L', 4), ...mkRecs('A', 3)]; // L: 01..04, two of them before registration
  assert.deepEqual(topAttendees([late, early], recs, r).map(x => [x.student.id, x.count]), [['A', 3], ['L', 2]]);
  const onlyBefore = { id: 'M', name: 'معاذ', registeredOn: '2026-11-20', deleted: false };
  assert.deepEqual(participants([onlyBefore], mkRecs('M', 3), r), []);
});
