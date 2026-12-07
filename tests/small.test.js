import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newStudentId, isStudentId } from '../js/core/ids.js';
import { encodeStudentQr, parseStudentQr } from '../js/core/qr-payload.js';
import { toArabicDigits, toLatinDigits, formatPercent, initials, avatarHue } from '../js/core/format.js';
import { normalizeArabic, filterStudents, listHalaqat } from '../js/core/search.js';
import { createScanGate } from '../js/core/scan-gate.js';

const sts = [
  { id: 'A', name: 'أحمد محمد', halaqa: 'النور', parentPhone: '0501234567' },
  { id: 'B', name: 'فاطمة مصطفى', halaqa: 'الهدى', parentPhone: '' },
  { id: 'C', name: 'بلال', halaqa: '', parentPhone: '' },
  { id: 'F7K3M9', name: 'زيد' },
];

test('ids', () => {
  assert.equal(newStudentId(new Set(), () => 0), '222222');
  assert.equal(newStudentId(new Set(['222222']), (() => { let n = 0; return () => (n++ < 6 ? 0 : 0.99); })()).length, 6);
  assert.equal(isStudentId('F7K3M9'), true);
  assert.equal(isStudentId('O7K3M9'), false);
  assert.equal(isStudentId('F7K3M'), false);
});

test('qr payload', () => {
  assert.equal(encodeStudentQr({ id: 'F7K3M9', name: 'أحمد محمد' }), 'FAJR1|F7K3M9|أحمد محمد');
  assert.deepEqual(parseStudentQr(' FAJR1|F7K3M9|أحمد | محمد '), { id: 'F7K3M9', name: 'أحمد | محمد' });
  assert.equal(parseStudentQr('https://example.com'), null);
  assert.equal(parseStudentQr('FAJR1|F7K3M9|  '), null);
  assert.equal(parseStudentQr('FAJR1|O7K3M9|x'), null);
});

test('qr payload: names are cleaned (whitespace, controls, zero-width/bidi marks) and capped at 80 characters', () => {
  const p = (name) => parseStudentQr(`FAJR1|F7K3M9|${name}`);
  assert.equal(p('أحمد\n\r\t  محمد').name, 'أحمد محمد');
  assert.equal(p('\u202Eأحمد\u200B\u2066محمد\u2069\u0007\u007f').name, 'أحمدمحمد');
  assert.equal(p('أحمد \u200F محمد').name, 'أحمد محمد');
  assert.equal(p('\u202E\u200B\u0000 \n'), null);
  const long = 'ب'.repeat(100);
  assert.equal(p(long).name, 'ب'.repeat(80));
  assert.equal(Array.from(p('😀'.repeat(90)).name).length, 80); // no split surrogate pair
});

test('format', () => {
  assert.equal(toArabicDigits('2026-12'), '٢٠٢٦-١٢');
  assert.equal(toArabicDigits(5), '٥');
  assert.equal(formatPercent(null), '—');
  assert.equal(formatPercent(0.873), '٨٧٪');
  assert.equal(initials('  أحمد محمد'), 'أ');
  assert.equal(initials(''), '');
  const h = avatarHue('F7K3M9');
  assert.ok(h >= 0 && h < 360 && h === avatarHue('F7K3M9'));
});

test('search', () => {
  assert.equal(normalizeArabic('أَحْمَد'), 'احمد');
  assert.equal(normalizeArabic('فاطمة مصطفى'), 'فاطمه مصطفي');
  assert.deepEqual(filterStudents(sts, { query: 'احمد' }).map(s => s.id), ['A']);
  assert.deepEqual(filterStudents(sts, { halaqa: '' }).map(s => s.id).sort(), ['C', 'F7K3M9']);
  assert.deepEqual(filterStudents(sts, { halaqa: 'النور' }).map(s => s.id), ['A']);
  assert.deepEqual(filterStudents(sts, { query: 'f7k3' }).map(s => s.id), ['F7K3M9']);
  assert.deepEqual(filterStudents(sts, { query: '050-123' }).map(s => s.id), ['A']);
  assert.deepEqual(filterStudents(sts, { query: 'الهدى' }).map(s => s.id), ['B']);
  assert.equal(filterStudents(sts, {}).length, 4);
  assert.deepEqual(listHalaqat(sts), ['النور', 'الهدى']);
});

test('scan gate', () => {
  const gate = createScanGate(3000);
  assert.equal(gate('X', 0), true);
  assert.equal(gate('X', 1000), false);
  assert.equal(gate('Y', 1500), true);
  assert.equal(gate('X', 4000), true);
  gate.forget('X');
  assert.equal(gate('X', 4100), true, 'forget lets the same text through again');
});

test('countLabel picks Arabic number agreement', async () => {
  const { countLabel } = await import('../js/core/format.js');
  const forms = { one: 'طالب واحد', two: 'طالبان', few: 'طلاب', many: 'طالباً' };
  assert.equal(countLabel(0, forms), '٠ طالباً');
  assert.equal(countLabel(1, forms), 'طالب واحد');
  assert.equal(countLabel(2, forms), 'طالبان');
  assert.equal(countLabel(7, forms), '٧ طلاب');
  assert.equal(countLabel(25, forms), '٢٥ طالباً');
  assert.equal(countLabel(103, forms), '١٠٣ طلاب');
  assert.equal(countLabel(111, forms), '١١١ طالباً');
});

test('formatTime: 12-hour Arabic clock with ص/م', async () => {
  const { formatTime } = await import('../js/core/format.js');
  assert.equal(formatTime('05:07'), '٥:٠٧ ص');
  assert.equal(formatTime('00:30'), '١٢:٣٠ ص');
  assert.equal(formatTime('12:05'), '١٢:٠٥ م');
  assert.equal(formatTime('18:40'), '٦:٤٠ م');
  assert.equal(formatTime(''), '');
  assert.equal(formatTime(undefined), '');
});

test('normalizeArabic folds extra marks, hamza seats and invisible characters', () => {
  assert.equal(normalizeArabic('الرَّحْمٰن'), 'الرحمن'); // U+0670 superscript alef
  assert.equal(normalizeArabic('آمنةٓ'), 'امنه'); // U+0653 maddah above
  assert.equal(normalizeArabic('مؤمن'), 'مومن');
  assert.equal(normalizeArabic('هانئ'), 'هاني');
  assert.equal(normalizeArabic('عبد​الله‏'), 'عبدالله');
  assert.equal(normalizeArabic('‎أحمد‌'), 'احمد');
  assert.deepEqual(filterStudents([{ id: 'X1', name: 'مؤمن هانئ' }], { query: 'مومن هاني' }).map(s => s.id), ['X1']);
});

test('toLatinDigits converts Arabic-Indic and Eastern Arabic-Indic digits, leaves the rest', () => {
  assert.equal(toLatinDigits('جمادى الآخرة ١٤٤٨هـ'), 'جمادى الآخرة 1448هـ');
  assert.equal(toLatinDigits('۰۱۲۳۴۵۶۷۸۹ ٠١٢٣٤٥٦٧٨٩ 42'), '0123456789 0123456789 42');
  assert.equal(toLatinDigits(toArabicDigits('2026-12-03')), '2026-12-03');
  assert.equal(toLatinDigits(null), '');
});

test('avatarColor: white initials keep ≥ 4.5:1 contrast for every hue', async () => {
  const { avatarColor, contrastRatio, hslToRgb } = await import('../js/core/format.js');
  assert.equal(contrastRatio([255, 255, 255], [0, 0, 0]).toFixed(2), '21.00');
  assert.deepEqual(hslToRgb(0, 100, 50), [255, 0, 0]);
  assert.deepEqual(hslToRgb(240, 100, 25), [0, 0, 128]);
  for (let hue = 0; hue < 360; hue++) {
    const { h, s, l } = avatarColor(hue);
    assert.equal(h, hue);
    assert.ok(l <= 45 && l >= 20, `lightness ${l}`);
    assert.ok(contrastRatio([255, 255, 255], hslToRgb(h, s, l)) >= 4.5, `hue ${hue}`);
  }
  assert.equal(avatarColor(220).l, 45); // blues already pass: unchanged look
  assert.ok(avatarColor(60).l < 45); // yellow is darkened
  assert.equal(avatarColor(60).css, `hsl(60 55% ${avatarColor(60).l}%)`);
});

test('search: Arabic-Indic digits match a phone in either digit form', () => {
  const list = [
    { id: 'A', name: 'أحمد', parentPhone: '0551234567', halaqa: '' },
    { id: 'B', name: 'بلال', parentPhone: '٠٥٥٩٨٧٦٥٤٣', halaqa: '' },
  ];
  assert.deepEqual(filterStudents(list, { query: '١٢٣٤' }).map(s => s.id), ['A']);
  assert.deepEqual(filterStudents(list, { query: '9876' }).map(s => s.id), ['B']);
  assert.deepEqual(filterStudents(list, { query: '۹۸۷' }).map(s => s.id), ['B']);
});

test('timeAgo: Arabic relative time with the right plural forms', async () => {
  const { timeAgo } = await import('../js/core/format.js');
  const now = 1_000_000_000_000, m = 60_000, hr = 60 * m, d = 24 * hr;
  assert.equal(timeAgo(now - 5_000, now), 'الآن');
  assert.equal(timeAgo(now + 30_000, now), 'الآن', 'a clock slightly ahead');
  assert.equal(timeAgo(now - m, now), 'قبل دقيقة');
  assert.equal(timeAgo(now - 2 * m - 10_000, now), 'قبل دقيقتين');
  assert.equal(timeAgo(now - 3 * m, now), 'قبل ٣ دقائق');
  assert.equal(timeAgo(now - 11 * m, now), 'قبل ١١ دقيقة');
  assert.equal(timeAgo(now - hr, now), 'قبل ساعة');
  assert.equal(timeAgo(now - 2 * hr, now), 'قبل ساعتين');
  assert.equal(timeAgo(now - 5 * hr, now), 'قبل ٥ ساعات');
  assert.equal(timeAgo(now - 13 * hr, now), 'قبل ١٣ ساعة');
  assert.equal(timeAgo(now - d, now), 'قبل يوم');
  assert.equal(timeAgo(now - 2 * d, now), 'قبل يومين');
  assert.equal(timeAgo(now - 4 * d, now), 'قبل ٤ أيام');
  assert.equal(timeAgo(now - 20 * d, now), 'قبل ٢٠ يوماً');
  assert.equal(timeAgo(null, now), '');
  assert.equal(timeAgo(NaN, now), '');
});
