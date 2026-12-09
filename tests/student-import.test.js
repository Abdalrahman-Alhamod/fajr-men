import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectColumns, buildPreview, excelSerialToYmd, MAX_ROWS, MAX_BYTES, WARN_PHONE, WARN_BIRTH, ERR_TOO_MANY_ROWS,
} from '../js/core/student-import.js';

const TODAY = '2026-12-09';
const s = (v, w) => ({ v, w: w ?? v, t: 's' });
const n = (v, w) => ({ v, w: w ?? String(v), t: 'n' });
const run = (rows, existing = []) => {
  const { headerRow, map } = detectColumns(rows);
  return buildPreview(rows, map, headerRow, existing, TODAY);
};

test('constants', () => {
  assert.equal(MAX_ROWS, 2000);
  assert.equal(MAX_BYTES, 5 * 1024 * 1024);
});

test('header in row 1', () => {
  const rows = [['الاسم', 'الحلقة', 'هاتف ولي الأمر', 'تاريخ الميلاد'], ['أحمد علي', 'أ', '0501234567', '2010-05-03']];
  assert.deepEqual(detectColumns(rows), { headerRow: 0, map: { name: 0, halaqa: 1, phone: 2, birth: 3 } });
  const p = buildPreview(rows, detectColumns(rows).map, 0, [], TODAY);
  assert.deepEqual(p.items[0], { row: 2, name: 'أحمد علي', halaqa: 'أ', parentPhone: '0501234567', birthDate: '2010-05-03', status: 'new', warnings: [] });
});

test('title row before the header is skipped and never becomes a student', () => {
  const rows = [['قائمة طلاب الحلقة'], [], ['اسم الطالب', 'جوال'], ['زيد', '0555555555']];
  const d = detectColumns(rows);
  assert.equal(d.headerRow, 2);
  assert.equal(d.map.name, 0);
  assert.equal(d.map.phone, 1);
  const p = run(rows);
  assert.equal(p.items.length, 1);
  assert.equal(p.items[0].row, 4);
});

test('header beyond the first 5 rows is not found', () => {
  const rows = [['a'], ['b'], ['c'], ['d'], ['e'], ['الاسم'], ['زيد']];
  assert.equal(detectColumns(rows).headerRow, -1);
});

test('no header: the mostly-text column is the name', () => {
  const rows = [['1', 'أحمد', '0501234567'], ['2', 'خالد', '0507654321'], ['3', 'سعد', '']];
  const d = detectColumns(rows);
  assert.equal(d.headerRow, -1);
  assert.deepEqual(d.map, { name: 1, halaqa: -1, phone: -1, birth: -1 });
  assert.equal(run(rows).items.length, 3);
  assert.equal(run(rows).items[0].row, 1);
});

test('phones: leading 0 from w, Arabic digits, numbers without exponent, bad lengths', () => {
  const rows = [['الاسم', 'هاتف'],
    ['أ', s('0501234567')],
    ['ب', n(501234567, '0501234567')],
    ['ج', n(501234567, '5.01E+08')],
    ['د', n(501234567)],
    ['هـ', s('٠٥٠١٢٣٤٥٦٧')],
    ['و', s('+966 50 123 4567')],
    ['ز', s('12345')],
    ['ح', s('1234567890123456')],
    ['ط', s('abc')],
    ['ي', n(966501234567, '9.66501E+11')],
    ['ك', '0501234567'],
    ['ل', 501234567],
  ];
  const ph = run(rows).items.map(i => i.parentPhone);
  assert.deepEqual(ph, ['0501234567', '0501234567', '501234567', '501234567', '0501234567', '+966501234567', '', '', '', '966501234567', '0501234567', '501234567']);
  const w = run(rows).items.map(i => i.warnings);
  assert.deepEqual(w.map(x => x.length), [0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0]);
  assert.equal(w[6][0], WARN_PHONE);
  assert.ok(run(rows).items.every(i => !/e/i.test(i.parentPhone)));
});

test('dates: serial, D/M/YYYY, D-M-YYYY, ISO, Arabic digits, Date, invalid, future', () => {
  const d = v => run([['الاسم', 'الميلاد'], ['أ', v]]).items[0];
  assert.equal(d(n(40301, '5/3/10')).birthDate, '2010-05-03');
  assert.equal(d(s('3/5/2010')).birthDate, '2010-05-03');
  assert.equal(d(s('3-5-2010')).birthDate, '2010-05-03');
  assert.equal(d(s('2010-05-03')).birthDate, '2010-05-03');
  assert.equal(d(s('٣/٥/٢٠١٠')).birthDate, '2010-05-03');
  assert.equal(d({ v: new Date(2010, 4, 3), t: 'd' }).birthDate, '2010-05-03');
  assert.equal(d(s('2026-12-09')).birthDate, '2026-12-09');
  for (const bad of [s('2027-01-01'), s('31/2/2010'), s('hello'), s('5/3/10'), n(99999999)]) {
    const it = d(bad);
    assert.equal(it.birthDate, '');
    assert.deepEqual(it.warnings, [WARN_BIRTH]);
  }
  assert.deepEqual(d(null).warnings, []);
});

test('excelSerialToYmd', () => {
  assert.equal(excelSerialToYmd(1), '1900-01-01');
  assert.equal(excelSerialToYmd(59), '1900-02-28');
  assert.equal(excelSerialToYmd(60), null);
  assert.equal(excelSerialToYmd(61), '1900-03-01');
  assert.equal(excelSerialToYmd(25569), '1970-01-01');
  assert.equal(excelSerialToYmd(40301.7), '2010-05-03');
  assert.equal(excelSerialToYmd(0), null);
  assert.equal(excelSerialToYmd(NaN), null);
});

test('statuses: exists, dup keeps first, variants, noname, deleted ignored, empty rows omitted', () => {
  const rows = [['الاسم', 'الحلقة'],
    ['أحمد علي', 'أ'],
    ['احمد  علي', 'ب'],
    ['فاطمة', ''],
    ['فاطمه', ''],
    [],
    ['', 'ج'],
    ['خالد', ''],
    ['سعد', ''],
    ['  ', null],
  ];
  const existing = [{ name: 'خالد' }, { name: 'سعد', deleted: true }];
  const p = run(rows, existing);
  assert.deepEqual(p.items.map(i => [i.row, i.status]), [[2, 'new'], [3, 'dup'], [4, 'new'], [5, 'dup'], [7, 'noname'], [8, 'exists'], [9, 'new']]);
  assert.deepEqual(p.counts, { new: 3, exists: 1, dup: 2, noname: 1 });
});

test('existing variants fold (ة/ه, أ/ا)', () => {
  const p = run([['الاسم'], ['أحمد فاطمه']], [{ name: 'احمد فاطمة' }]);
  assert.equal(p.items[0].status, 'exists');
});

test('more than 2000 data rows throws the Arabic message; exactly 2000 passes', () => {
  const mk = k => [['الاسم'], ...Array.from({ length: k }, (_, i) => ['طالب ' + i])];
  assert.equal(run(mk(2000)).items.length, 2000);
  assert.throws(() => run(mk(2001)), { message: ERR_TOO_MANY_ROWS });
});

test('birth: small or year-only numbers are not serials; times after text dates are ignored', () => {
  const d = v => run([['الاسم', 'الميلاد'], ['أ', v]]).items[0];
  for (const bad of [n(2010), 2010, n(5)]) assert.deepEqual([d(bad).birthDate, d(bad).warnings], ['', [WARN_BIRTH]]);
  assert.equal(d(n(40301)).birthDate, '2010-05-03');
  assert.equal(d(n(200, '3/5/1900')).birthDate, '1900-07-18');
  assert.equal(d(s('2010-05-03 00:00:00')).birthDate, '2010-05-03');
  assert.equal(d(s('3/5/2010 0:00')).birthDate, '2010-05-03');
});

test('name of only ignorable characters is noname', () => {
  const p = run([['الاسم'], ['ـــ'], ['َُ'], ['زيد']]);
  assert.deepEqual(p.items.map(i => i.status), ['noname', 'noname', 'new']);
});

test('phone dots: numeric .0 is stripped; text decimal is invalid; dots between 3 groups separate', () => {
  const ph = v => run([['الاسم', 'هاتف'], ['أ', v]]).items[0];
  assert.equal(ph(n(501234567, '501234567.0')).parentPhone, '501234567');
  assert.equal(ph(n(501234567.0)).parentPhone, '501234567');
  assert.deepEqual([ph(s('501234567.0')).parentPhone, ph(s('501234567.0')).warnings], ['', [WARN_PHONE]]);
  assert.equal(ph(s('050.123.4567')).parentPhone, '0501234567');
});

test('headers with trailing colon or star match', () => {
  const rows = [['الاسم :', 'الحلقة*', 'phone: '], ['زيد', 'أ', '0501234567']];
  assert.deepEqual(detectColumns(rows).map, { name: 0, halaqa: 1, phone: 2, birth: -1 });
});

test('no name column found: every row is noname', () => {
  const rows = [['هاتف'], ['0501234567'], ['0507654321']];
  const d = detectColumns(rows);
  assert.equal(d.map.name, -1);
  const p = buildPreview(rows, d.map, d.headerRow, [], TODAY);
  assert.deepEqual(p.counts, { new: 0, exists: 0, dup: 0, noname: 2 });
});

test('common header spellings are recognised per field', () => {
  const cases = [
    [['الاسم الثلاثي'], 'name'], [['الاسم الرباعي'], 'name'], [['اسم'], 'name'], [['Name'], 'name'],
    [['الهاتف'], 'phone'], [['رقم الهاتف'], 'phone'], [['رقم الجوال'], 'phone'], [['جوال ولي الأمر'], 'phone'], [['Mobile'], 'phone'],
    [['تاريخ الميلاد'], 'birth'], [['تاريخ ميلاد الطالب'], 'birth'], [['Birth date'], 'birth'],
    [['اسم الحلقة'], 'halaqa'], [['المجموعة'], 'halaqa'], [['Group'], 'halaqa'],
  ];
  for (const [row, field] of cases) {
    const d = detectColumns([row, ['x']]);
    assert.equal(d.headerRow, 0, row[0]);
    assert.equal(d.map[field], 0, row[0]);
  }
  for (const w of ['م', '#', 'رقم', 'الرقم']) {
    assert.equal(detectColumns([[w, 'الاسم'], ['1', 'زيد']]).map.name, 1, w);
    assert.equal(detectColumns([[w, 'الاسم'], ['1', 'زيد']]).map.phone, -1, w);
  }
});

test('a sheet م | الاسم الرباعي | رقم الجوال | الحلقة keeps names and phones', () => {
  const rows = [['م', 'الاسم الرباعي', 'رقم الجوال', 'الحلقة'], ['1', 'زيد بن علي', '0501234567', 'أ']];
  assert.deepEqual(detectColumns(rows), { headerRow: 0, map: { name: 1, halaqa: 3, phone: 2, birth: -1 } });
  const p = run(rows);
  assert.equal(p.items.length, 1);
  assert.equal(p.items[0].name, 'زيد بن علي');
  assert.equal(p.items[0].parentPhone, '0501234567');
  assert.equal(p.items[0].halaqa, 'أ');
});

test('direction marks inside a name are ignored for duplicates and stored names', () => {
  const rows = [['الاسم'], ['‫أحمد علي‬'], ['‏أحمد علي‎'], ['⁧أحمد؜ علي⁩']];
  const p = run(rows);
  assert.deepEqual(p.items.map(i => i.status), ['new', 'dup', 'dup']);
  assert.equal(p.items[0].name, 'أحمد علي');
  assert.equal(run([['الاسم'], ['‫أحمد علي‬']], [{ name: 'أحمد علي' }]).items[0].status, 'exists');
});

test('names that contain header letters are never taken as a header', () => {
  assert.equal(detectColumns([['أسماء محمد'], ['محمد'], ['علي']]).headerRow, -1);
  const b = detectColumns([['عبد الحلقة الأول'], ['محمد'], ['علي']]);
  assert.equal(b.headerRow, -1);
  assert.equal(b.map.name, 0);
  const rows = [['عبد الحليم', '0501234567'], ['اسم الله', '0501234567'], ['خالد', '0501234567']];
  const c = detectColumns(rows);
  assert.equal(c.headerRow, -1);
  assert.equal(run(rows).items.length, 3);
  assert.equal(detectColumns([['حلقة النور'], ['محمد']]).headerRow, -1);
});

test('header words only: longer real headers still map', () => {
  assert.deepEqual(detectColumns([['الاسم الرباعي'], ['زيد']]), { headerRow: 0, map: { name: 0, halaqa: -1, phone: -1, birth: -1 } });
  assert.equal(detectColumns([['اسم الطالب الرباعي'], ['x']]).map.name, 0);
  assert.equal(detectColumns([['رقم جوال ولي الأمر'], ['x']]).map.phone, 0);
  assert.equal(detectColumns([['الحلقة / المجموعة'], ['x']]).map.halaqa, 0);
});
