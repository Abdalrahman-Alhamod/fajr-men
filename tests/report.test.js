import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarySheet, gridSheet, logSheet, studentSheet, reportTitle } from '../js/core/report.js';

const st = (id, name, registeredOn) => ({ id, name, registeredOn, deleted: false });
const A = st('A', 'أحمد', '2026-11-01');
const B = st('B', 'بلال', '2026-11-01');
const C = st('C', 'تميم', '2026-11-20');
const rec = (s, date, time, deleted = false, method = 'scan') => ({ id: `${s}_${date}`, studentId: s, date, time, method, deleted });
const recs = [
  rec('A', '2026-11-02', '05:10'), rec('A', '2026-11-03', '05:05'), rec('A', '2026-11-05', '05:12'),
  rec('B', '2026-11-03', '05:20', false, 'manual'), rec('C', '2026-11-21', '05:15'), rec('B', '2026-11-05', '05:30', true),
];
const R = { start: '2026-11-01', end: '2026-11-30' };
const T = '2026-11-30';

test('summarySheet headers and rows', () => {
  const s = summarySheet([C, B, A], recs, R, T);
  assert.deepEqual(s[0], ['الرقم', 'الاسم', 'الحلقة', 'رقم ولي الأمر', 'تاريخ الميلاد', 'تاريخ التسجيل', 'أيام الحضور', 'أيام الغياب', 'النسبة %']);
  assert.deepEqual(s[1], ['A', 'أحمد', '', '', '', '2026-11-01', 3, 1, 75]);
  assert.equal(s.length, 4);
  assert.equal(summarySheet([A], [], R, T)[1][8], '');
});
test('gridSheet', () => {
  const g = gridSheet([A, B, C], recs, R, T, 0);
  assert.deepEqual(g[0].slice(0, 3), ['الرقم', 'الاسم', 'الحلقة']);
  assert.equal(g[0].length, 3 + 4);
  assert.ok(g[0][3].startsWith('2026-11-02\n'));
  const row = id => g.find(r => r[0] === id);
  assert.deepEqual(row('A').slice(3), ['✓', '✓', '✓', '✗']);
  assert.deepEqual(row('C').slice(3), ['', '', '', '✓']);
  assert.equal(row('B')[3], '✗');
});
test('logSheet', () => {
  const l = logSheet([A, B, C], recs, R, 0);
  assert.deepEqual(l[0], ['التاريخ الميلادي', 'التاريخ الهجري', 'الوقت', 'الرقم', 'الاسم', 'الحلقة', 'الطريقة']);
  assert.equal(l.length, 1 + 5);
  assert.deepEqual(l.slice(1).map(r => r[2]), ['05:10', '05:05', '05:20', '05:12', '05:15']);
  assert.equal(l.find(r => r[3] === 'B')[6], 'يدوي');
  assert.equal(l[1][6], 'مسح');
  assert.equal(l[1][0], '2026-11-02');
  const narrow = logSheet([A, B, C], recs, { start: '2026-11-03', end: '2026-11-03' }, 0);
  assert.deepEqual(narrow.slice(1).map(r => r[3]), ['A', 'B']);
  assert.equal(logSheet([A], recs, R, 0).length, 1 + 3);
});
test('studentSheet', () => {
  const s = studentSheet(A, recs, R, T, 0);
  assert.equal(s[0][0], 'الرقم'); assert.equal(s[8][1], 75);
  assert.deepEqual(s[9], []);
  assert.deepEqual(s[10], ['تواريخ الحضور', 'تواريخ الغياب']);
  assert.ok(s[11][1].startsWith('2026-11-21 — '));
  assert.ok(s[11][0].startsWith('2026-11-02 — '));
  assert.equal(s[13][1], '');
});
test('today mid-range, deleted student, name ordering', () => {
  const mid = '2026-11-04';
  const g = gridSheet([A, B, C], recs, R, mid, 0);
  assert.equal(g[0].length, 3 + 2);
  assert.deepEqual(g.slice(1).map(r => r[1]), ['أحمد', 'بلال', 'تميم']);
  assert.deepEqual(g.find(r => r[0] === 'C').slice(3), ['', '']);
  const D = { ...B, id: 'D', name: 'آدم', deleted: true };
  assert.equal(summarySheet([A, B, D], recs, R, T).length, 3);
  assert.equal(gridSheet([A, B, D], recs, R, T, 0).length, 3);
  assert.deepEqual(summarySheet([C, B, A], recs, R, T).slice(1).map(r => r[1]), ['أحمد', 'بلال', 'تميم']);
});

test('fullRange: earliest registeredOn .. today (today..today when empty)', async () => {
  const { fullRange } = await import('../js/core/report.js');
  assert.deepEqual(fullRange([C, A, { ...B, registeredOn: '2026-10-05', deleted: true }], T), { start: '2026-11-01', end: T });
  assert.deepEqual(fullRange([], T), { start: T, end: T });
  assert.deepEqual(fullRange([{ ...A, registeredOn: '2026-12-05' }], T), { start: T, end: T });
});

test('reportTitle: «<mosque> — تقرير حضور الفجر — <period>», mosque optional and trimmed', () => {
  assert.equal(reportTitle('جامع النور', 'جمادى الآخرة ١٤٤٨'), 'جامع النور — تقرير حضور الفجر — جمادى الآخرة ١٤٤٨');
  assert.equal(reportTitle('  جامع النور ', ''), 'جامع النور — تقرير حضور الفجر');
  assert.equal(reportTitle('', 'كل المدة'), 'تقرير حضور الفجر — كل المدة');
  assert.equal(reportTitle(null, undefined), 'تقرير حضور الفجر');
});
test('summarySheet with a title puts it in its own first row above the headers', () => {
  const s = summarySheet([C, B, A], recs, R, T, 'جامع النور — تقرير حضور الفجر — تشرين الثاني');
  assert.deepEqual(s[0], ['جامع النور — تقرير حضور الفجر — تشرين الثاني']);
  assert.equal(s[1][0], 'الرقم');
  assert.deepEqual(s[2], ['A', 'أحمد', '', '', '', '2026-11-01', 3, 1, 75]);
  assert.equal(s.length, 5);
  assert.equal(summarySheet([A], [], R, T, '')[0][0], 'الرقم'); // empty title: no title row
});

test('logSheet leaves out records before the student registeredOn', () => {
  const late = st('L', 'لؤي', '2026-11-04');
  const rows = logSheet([late], [rec('L', '2026-11-03', '05:00'), rec('L', '2026-11-04', '05:00')], R, 0);
  assert.deepEqual(rows.slice(1).map(x => x[0]), ['2026-11-04']);
});

test('Excel cells: a parent phone / birth date typed with Arabic-Indic digits is written with Latin digits', () => {
  const s = { ...st('P', 'بلال', '2026-11-01'), parentPhone: '٠٥٥١٢٣٤٥٦٧', birthDate: '۲۰۱۲-۰۵-۰۱' };
  const row = summarySheet([s], [], R, T)[1];
  assert.deepEqual(row.slice(3, 5), ['0551234567', '2012-05-01']);
  const single = studentSheet(s, [], R, T, 0);
  assert.deepEqual([single[3][1], single[4][1]], ['0551234567', '2012-05-01']);
});

test('logSheet: a record without a time (back-dated manual) has an empty time cell, after the timed ones of its day', () => {
  const l = logSheet([A, B, C], [
    { ...rec('A', '2026-11-25', ''), method: 'manual' }, rec('C', '2026-11-25', '05:15'), rec('B', '2026-11-24', '05:30'),
  ], R, 0);
  assert.deepEqual(l.slice(1).map(r => [r[0], r[2], r[3], r[6]]),
    [['2026-11-24', '05:30', 'B', 'مسح'], ['2026-11-25', '05:15', 'C', 'مسح'], ['2026-11-25', '', 'A', 'يدوي']]);
});
