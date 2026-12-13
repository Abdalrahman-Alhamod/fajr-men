import { test } from 'node:test';
import assert from 'node:assert/strict';
import { todayYmd, addDays, weekRange, hijriOf, monthRange, shiftMonth, formatHijri, formatGreg, formatBoth, monthLabel, compareYmd, datesInRange, weekday, monthOf } from '../js/core/dates.js';

test('todayYmd uses local date just after midnight', () => {
  assert.equal(todayYmd(new Date(2026, 11, 3, 0, 30)), '2026-12-03');
});
test('addDays crosses months/years', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2024-03-01', -1), '2024-02-29');
});
test('weekRange is Saturday..Friday', () => {
  assert.deepEqual(weekRange('2026-12-02'), { start: '2026-11-28', end: '2026-12-04' });
  assert.deepEqual(weekRange('2026-11-28'), { start: '2026-11-28', end: '2026-12-04' });
});
test('hijriOf with offsets', () => {
  assert.deepEqual(hijriOf('2026-12-02'), { y: 1448, m: 6, d: 22 });
  assert.deepEqual(hijriOf('2026-12-02', 1), { y: 1448, m: 6, d: 23 });
});
test('monthRange hijri covers exactly the month and shifts with offset', () => {
  const r = monthRange({ cal: 'hijri', y: 1448, m: 6 });
  assert.equal(hijriOf(r.start).d, 1);
  assert.equal(hijriOf(addDays(r.end, 1)).d, 1);
  assert.equal(hijriOf(r.end).m, 6);
  const r1 = monthRange({ cal: 'hijri', y: 1448, m: 6 }, 1);
  assert.equal(r1.start, addDays(r.start, -1));
});
test('monthRange greg', () => {
  assert.deepEqual(monthRange({ cal: 'greg', y: 2026, m: 2 }), { start: '2026-02-01', end: '2026-02-28' });
});
test('shiftMonth wraps years', () => {
  assert.deepEqual(shiftMonth({ cal: 'hijri', y: 1448, m: 12 }, 1), { cal: 'hijri', y: 1449, m: 1 });
  assert.deepEqual(shiftMonth({ cal: 'greg', y: 2026, m: 1 }, -1), { cal: 'greg', y: 2025, m: 12 });
});
test('formatting', () => {
  assert.equal(formatHijri('2026-12-02', 0), '22 جمادى الآخرة 1448');
  assert.equal(formatGreg('2026-12-02'), '2 كانون الأول 2026');
  assert.equal(formatBoth('2026-12-02', 0, 'hijri'), '22 جمادى الآخرة 1448 (2 كانون الأول 2026)');
  assert.equal(formatBoth('2026-12-02', 0, 'greg'), '2 كانون الأول 2026 (22 جمادى الآخرة 1448)');
  assert.equal(monthLabel({ cal: 'hijri', y: 1448, m: 6 }), 'جمادى الآخرة 1448');
});
test('misc helpers', () => {
  assert.equal(compareYmd('2026-01-01', '2026-01-02'), -1);
  assert.equal(compareYmd('2026-01-02', '2026-01-02'), 0);
  assert.equal(compareYmd('2026-01-03', '2026-01-02'), 1);
  assert.deepEqual(datesInRange('2026-12-30', '2027-01-01'), ['2026-12-30', '2026-12-31', '2027-01-01']);
  assert.equal(weekday('2026-12-02'), 3);
  assert.deepEqual(monthOf('2026-12-02', 'hijri'), { cal: 'hijri', y: 1448, m: 6 });
  assert.deepEqual(monthOf('2026-12-02', 'greg'), { cal: 'greg', y: 2026, m: 12 });
});
test('gregorian month ignores the hijri offset', () => {
  assert.deepEqual(monthOf('2026-12-31', 'greg', 1), { cal: 'greg', y: 2026, m: 12 });
  assert.deepEqual(monthOf('2026-12-01', 'greg', -1), { cal: 'greg', y: 2026, m: 12 });
  assert.deepEqual(monthRange({ cal: 'greg', y: 2026, m: 12 }, 2), { start: '2026-12-01', end: '2026-12-31' });
});

test('isValidYmd: real calendar dates only (round trip)', async () => {
  const { isValidYmd } = await import('../js/core/dates.js');
  for (const v of ['2026-12-03', '2024-02-29', '2026-01-01', '2026-12-31']) assert.equal(isValidYmd(v), true, v);
  for (const v of ['2026-02-29', '2026-02-30', '2026-13-01', '2026-00-10', '2026-04-31', '2026-12-00', '2026-2-1', '2026-12-03x', '', null, 20261203])
    assert.equal(isValidYmd(v), false, String(v));
});

test('daysRange: the 40 / 100 days up to a day, inclusive', async () => {
  const { daysRange, datesInRange } = await import('../js/core/dates.js');
  assert.deepEqual(daysRange('2026-12-13', 40), { start: '2026-11-04', end: '2026-12-13' });
  assert.equal(datesInRange(...Object.values(daysRange('2026-12-13', 40))).length, 40);
  assert.deepEqual(daysRange('2026-03-10', 100), { start: '2025-12-01', end: '2026-03-10' });
  assert.equal(datesInRange(...Object.values(daysRange('2026-03-10', 100))).length, 100);
});

test('daysFrom: the 40 / 100 days from a day, inclusive (the end may be in the future)', async () => {
  const { daysFrom, datesInRange } = await import('../js/core/dates.js');
  assert.deepEqual(daysFrom('2026-11-01', 40), { start: '2026-11-01', end: '2026-12-10' });
  assert.deepEqual(daysFrom('2026-12-01', 100), { start: '2026-12-01', end: '2027-03-10' });
  assert.equal(datesInRange(...Object.values(daysFrom('2026-12-01', 100))).length, 100);
});

test('Gregorian months: the Levantine names (آذار)', async () => {
  const { GREG_MONTHS } = await import('../js/core/dates.js');
  assert.equal(GREG_MONTHS[2], 'آذار');
  assert.equal(GREG_MONTHS.length, 12);
  assert.equal(formatGreg('2026-03-05'), '5 آذار 2026');
});
