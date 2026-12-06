import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  waLink, toIntlPhone, needsCountryCode, normalizeCountryCode, isValidCountryCode, cleanPhone,
  fillTemplate, DEFAULT_TEMPLATES, TEMPLATE_KEYS, TEMPLATE_INFO, MAX_TEMPLATE_CHARS, templatesOf, cleanTemplates,
  isTemplateSet, daysLabel, dailySummaryText, honorText, studentReportText, reportSummaryText, parentMessage,
  MAX_LIST, MAX_LINK_CHARS,
} from '../js/core/whatsapp.js';

const dec = (url) => decodeURIComponent(url.split('?text=')[1] || '');

test('waLink: generic chooser and direct chat, text encoded', () => {
  assert.equal(waLink({ text: 'hi there' }), 'https://wa.me/?text=hi%20there');
  assert.equal(waLink({ phone: '966501234567', text: 'x' }), 'https://wa.me/966501234567?text=x');
  assert.equal(waLink({ phone: '+966 50-123', text: '' }), 'https://wa.me/96650123');
  assert.equal(waLink({}), 'https://wa.me/');
  const t = 'السلام عليكم\n*حضر* ١٨ & 50% #1 ?a=b';
  const url = waLink({ text: t });
  assert.ok(!/[\s&#]/.test(url.split('?text=')[1]), 'reserved characters encoded');
  assert.equal(dec(url), t);
});

test('cleanPhone: separators, Arabic digits, invalid characters', () => {
  assert.equal(cleanPhone(' ٠٥٠ ١٢٣-٤٥٦٧ '), '0501234567');
  assert.equal(cleanPhone('(050) 123.4567'), '0501234567');
  assert.equal(cleanPhone('‎+966 50 123 4567‏'), '+966501234567');
  assert.equal(cleanPhone('۰۵۰۱۲۳۴۵۶۷'), '0501234567'); // Eastern Arabic-Indic (Persian) digits
  assert.equal(cleanPhone('05x1234567'), null);
  assert.equal(cleanPhone('050+1234567'), null);
  assert.equal(cleanPhone(''), null);
  assert.equal(cleanPhone(null), null);
});

test('toIntlPhone: +, 00, leading 0 with the country code, already-international digits', () => {
  assert.equal(toIntlPhone('+966 50 123 4567', ''), '966501234567');
  assert.equal(toIntlPhone('00966501234567', ''), '966501234567');
  assert.equal(toIntlPhone('0501234567', '966'), '966501234567');
  assert.equal(toIntlPhone('٠٥٠١٢٣٤٥٦٧', '٩٦٦'), '966501234567');
  assert.equal(toIntlPhone('0501234567', '+966'), '966501234567');
  assert.equal(toIntlPhone('01001234567', '20'), '201001234567'); // Egypt
  assert.equal(toIntlPhone('966501234567', ''), '966501234567');
  assert.equal(toIntlPhone('501234567', '966'), '966501234567'); // national number without the trunk 0
  assert.equal(toIntlPhone('966501234567', '966'), '966501234567'); // not doubled
});

test('toIntlPhone: impossible numbers → null', () => {
  assert.equal(toIntlPhone('0501234567', ''), null); // needs a country code
  assert.equal(toIntlPhone('0501234567', undefined), null);
  assert.equal(toIntlPhone('0501234567', 'abc'), null);
  assert.equal(toIntlPhone('501234567', ''), null);
  assert.equal(toIntlPhone('+12', ''), null); // too short
  assert.equal(toIntlPhone('+1234567890123456', ''), null); // > 15 digits
  assert.equal(toIntlPhone('+0501234567', ''), null); // country codes never start with 0
  assert.equal(toIntlPhone('phone', '966'), null);
  assert.equal(toIntlPhone('', '966'), null);
  assert.equal(toIntlPhone('0', '966'), null);
});

test('needsCountryCode: local formats only', () => {
  assert.equal(needsCountryCode('0501234567'), true);
  assert.equal(needsCountryCode('٠٥٠ ١٢٣ ٤٥٦٧'), true);
  assert.equal(needsCountryCode('501234567'), true);
  assert.equal(needsCountryCode('+966501234567'), false);
  assert.equal(needsCountryCode('00966501234567'), false);
  assert.equal(needsCountryCode('966501234567'), false);
  assert.equal(needsCountryCode(''), false);
  assert.equal(needsCountryCode('abc'), false);
});

test('country code: normalize and validate', () => {
  assert.equal(normalizeCountryCode(' +966 '), '966');
  assert.equal(normalizeCountryCode('00966'), '966');
  assert.equal(normalizeCountryCode('٩٦٦'), '966');
  assert.equal(normalizeCountryCode('1'), '1');
  assert.equal(normalizeCountryCode(''), '');
  assert.equal(normalizeCountryCode(null), '');
  assert.equal(normalizeCountryCode('12345'), null);
  assert.equal(normalizeCountryCode('0966'), null);
  assert.equal(normalizeCountryCode('96a'), null);
  assert.equal(normalizeCountryCode('+'), null);
  assert.equal(isValidCountryCode(''), true);
  assert.equal(isValidCountryCode('966'), true);
  assert.equal(isValidCountryCode('9661'), true);
  assert.equal(isValidCountryCode('96612'), false);
  assert.equal(isValidCountryCode('+966'), false); // stored form is digits only
  assert.equal(isValidCountryCode(966), false);
  assert.equal(isValidCountryCode(undefined), false);
});

test('fillTemplate: known placeholders replaced, unknown kept, values literal', () => {
  const tpl = 'السلام عليكم {اسم_الطالب} — {الفترة} {مجهول} {اسم_الطالب}';
  assert.equal(fillTemplate(tpl, { 'اسم_الطالب': 'سالم', 'الفترة': 'رجب' }), 'السلام عليكم سالم — رجب {مجهول} سالم');
  assert.equal(fillTemplate('{a}{b}', { a: '$&{b}', b: 2 }), '$&{b}2'); // no re-expansion, no $-patterns
  assert.equal(fillTemplate('{a} {b}', { a: null, b: undefined }), '{a} {b}');
  assert.equal(fillTemplate('{a}', { a: 0 }), '0');
  assert.equal(fillTemplate('{toString} {__proto__}', {}), '{toString} {__proto__}');
  assert.equal(fillTemplate(null, {}), '');
});

test('templates: defaults, settings overrides, clean-up for storage', () => {
  assert.deepEqual(TEMPLATE_KEYS, ['groupDaily', 'parentAbsent', 'parentPresent', 'parentReport']);
  for (const k of TEMPLATE_KEYS) {
    assert.ok(DEFAULT_TEMPLATES[k].length > 10 && DEFAULT_TEMPLATES[k].length <= MAX_TEMPLATE_CHARS, k);
    assert.ok(TEMPLATE_INFO[k].label && TEMPLATE_INFO[k].placeholders.length, k);
    // every placeholder used by a default is offered as a chip for that template
    for (const m of DEFAULT_TEMPLATES[k].matchAll(/\{([^{}]+)\}/g)) assert.ok(TEMPLATE_INFO[k].placeholders.includes(m[1]), `${k}: ${m[1]}`);
  }
  assert.ok(DEFAULT_TEMPLATES.parentAbsent.includes('{اسم_الطالب}'));
  assert.deepEqual(templatesOf({}), DEFAULT_TEMPLATES);
  assert.deepEqual(templatesOf(null), DEFAULT_TEMPLATES);
  const t = templatesOf({ messageTemplates: { parentAbsent: 'غاب {اسم_الطالب}', bogus: 'x', parentPresent: '' } });
  assert.equal(t.parentAbsent, 'غاب {اسم_الطالب}');
  assert.equal(t.parentPresent, DEFAULT_TEMPLATES.parentPresent);
  assert.ok(!('bogus' in t));
  assert.deepEqual(cleanTemplates({ parentAbsent: '  غاب  ', parentPresent: DEFAULT_TEMPLATES.parentPresent, parentReport: '', groupDaily: 5, x: 'y' }),
    { parentAbsent: 'غاب' });
  assert.deepEqual(cleanTemplates({ parentAbsent: 'x'.repeat(MAX_TEMPLATE_CHARS + 50) }).parentAbsent.length, MAX_TEMPLATE_CHARS);
  assert.deepEqual(cleanTemplates(null), {});
  assert.deepEqual(cleanTemplates([1]), {});
  assert.equal(isTemplateSet({ messageTemplates: { parentAbsent: 'x' } }, 'parentAbsent'), true);
  assert.equal(isTemplateSet({ messageTemplates: { parentAbsent: '' } }, 'parentAbsent'), false);
  assert.equal(isTemplateSet({}, 'parentAbsent'), false);
});

test('daysLabel: Arabic count forms', () => {
  assert.equal(daysLabel(0), '٠ يوم');
  assert.equal(daysLabel(1), 'يوم واحد');
  assert.equal(daysLabel(2), 'يومان');
  assert.equal(daysLabel(5), '٥ أيام');
  assert.equal(daysLabel(12), '١٢ يوماً');
});

test('dailySummaryText: header template, counts, present names (no absentee names)', () => {
  const text = dailySummaryText({
    mosqueName: 'جامع النور', dateLabel: 'الأربعاء ١٢ جمادى الآخرة ١٤٤٨هـ', filterLabel: 'حلقة أ',
    present: ['سالم', 'بلال'], absent: ['ماجد'], total: 3,
  });
  const lines = text.split('\n');
  assert.equal(lines[0], '*حضور صلاة الفجر — جامع النور*');
  assert.equal(lines[1], 'الأربعاء ١٢ جمادى الآخرة ١٤٤٨هـ');
  assert.ok(text.includes('حضر *٢* من ٣ (٦٧٪)'), text);
  assert.ok(text.includes('حلقة أ'));
  assert.ok(text.includes('١. سالم') && text.includes('٢. بلال'));
  assert.ok(!text.includes('ماجد'), 'absentee names stay private in group messages');
  assert.ok(text.includes('غاب طالب واحد'));
  // custom header, mosque fallback, "all students" filter not repeated
  const t2 = dailySummaryText({ template: '{اسم_المسجد} | {عدد_الحضور}/{عدد_الغياب} {الحلقة}', mosqueName: '', dateLabel: 'd',
    filterLabel: 'جميع الطلاب', present: ['أ'], absent: [], total: 1 });
  assert.equal(t2.split('\n')[0], 'رجال الفجر | ١/٠ جميع الطلاب');
  assert.ok(t2.includes('لم يغب أحد'));
  assert.equal((t2.match(/جميع الطلاب/g) || []).length, 1);
});

test('dailySummaryText / honorText: long lists are capped at MAX_LIST names (short names fit the link)', () => {
  const many = Array.from({ length: MAX_LIST + 7 }, (_, i) => `s${i}`);
  const d = dailySummaryText({ mosqueName: 'م', dateLabel: 'd', present: many, absent: [], total: many.length });
  assert.ok(d.includes(`. s${MAX_LIST - 1}\n`) && !d.includes(`. s${MAX_LIST}\n`), d.slice(-120));
  assert.ok(d.includes('و٧ آخرون'), d.slice(-80));
  const hText = honorText({ kind: 'participants', mosqueName: 'م', periodLabel: 'p', entries: many.map((name) => ({ name })) });
  assert.ok(hText.includes('و٧ آخرون'));
});

test('honorText: participants list and ranked top board with medals and day counts', () => {
  const p = honorText({ kind: 'participants', mosqueName: 'جامع النور', periodLabel: 'رجب ١٤٤٨هـ', filterLabel: 'جميع الطلاب',
    entries: [{ name: 'أحمد' }, { name: 'بلال' }] });
  assert.ok(p.startsWith('*لوحة الشرف — جامع النور*\n'));
  assert.ok(p.includes('المشاركون في صلاة الفجر'));
  assert.ok(p.includes('رجب ١٤٤٨هـ'));
  assert.ok(p.includes('• أحمد\n• بلال'));
  assert.ok(p.includes('مشاركان'));
  const t = honorText({ kind: 'top', mosqueName: '', periodLabel: 'رجب', filterLabel: 'حلقة ب',
    entries: [{ name: 'أ', rank: 1, count: 12 }, { name: 'ب', rank: 1, count: 12 }, { name: 'ج', rank: 3, count: 2 }, { name: 'د', rank: 4, count: 1 }] });
  assert.ok(t.startsWith('*لوحة الشرف*\n'), t);
  assert.ok(t.includes('الأكثر حضوراً لصلاة الفجر'));
  assert.ok(t.includes('رجب · حلقة ب'));
  assert.ok(t.includes('🥇 ١. أ — ١٢ يوماً'));
  assert.ok(t.includes('🥇 ١. ب — ١٢ يوماً'));
  assert.ok(t.includes('🥉 ٣. ج — يومان'));
  assert.ok(t.includes('\n٤. د — يوم واحد'));
});

test('studentReportText: one student over a period', () => {
  const t = studentReportText({ name: 'سالم', halaqa: '', mosqueName: 'جامع النور', periodLabel: 'رجب ١٤٤٨هـ',
    presentCount: 12, absentCount: 3, rate: 0.8, longestStreak: 5 });
  assert.ok(t.startsWith('*تقرير حضور صلاة الفجر*'));
  for (const s of ['الطالب: سالم', 'الحلقة: بدون حلقة', 'الفترة: رجب ١٤٤٨هـ', 'الحضور: ١٢ يوماً', 'الغياب: ٣ أيام', 'النسبة: ٨٠٪', 'أطول مواظبة: ٥ أيام', 'جامع النور']) {
    assert.ok(t.includes(s), s);
  }
  const t0 = studentReportText({ name: 'ب', presentCount: 0, absentCount: 0, rate: null, longestStreak: 0 });
  assert.ok(t0.includes('النسبة: —') && !t0.includes('أطول مواظبة'));
});

test('reportSummaryText: period summary with top attendees', () => {
  const t = reportSummaryText({ mosqueName: 'جامع النور', periodLabel: 'رجب ١٤٤٨هـ', filterLabel: 'جميع الطلاب',
    studentCount: 25, sessionCount: 20, rate: 0.715, top: [{ name: 'أحمد', count: 20 }, { name: 'بلال', count: 19 }] });
  assert.ok(t.startsWith('*جامع النور — تقرير حضور الفجر — رجب ١٤٤٨هـ*'), t);
  assert.ok(t.includes('عدد الطلاب: ٢٥'));
  assert.ok(t.includes('أيام التحضير: ٢٠'));
  assert.ok(t.includes('متوسط الحضور: ٧٢٪'));
  assert.ok(t.includes('🥇 أحمد — ٢٠ يوماً'));
  assert.ok(t.includes('مرفق ملف Excel'));
  const t2 = reportSummaryText({ periodLabel: 'p', filterLabel: 'حلقة ب', studentCount: 1, sessionCount: 0, rate: null, top: [], withFile: false });
  assert.ok(t2.includes('حلقة ب') && !t2.includes('Excel') && t2.includes('متوسط الحضور: —'));
});

test('parentMessage: absent / present / report with defaults and custom templates', () => {
  const vars = { studentName: 'سالم', mosqueName: 'جامع النور', dateLabel: 'الأربعاء ١٢ رجب', periodLabel: 'رجب ١٤٤٨هـ',
    presentCount: 12, absentCount: 3, rate: 0.8, halaqa: 'حلقة أ' };
  const a = parentMessage('absent', vars);
  assert.ok(a.includes('سالم') && a.includes('لم يحضر') && a.includes('الأربعاء ١٢ رجب') && a.includes('جامع النور'), a);
  assert.ok(!/\{[^}]+\}/.test(a), 'no placeholders left');
  const p = parentMessage('present', vars);
  assert.ok(p.includes('حضر') && p.includes('سالم'));
  const r = parentMessage('report', vars);
  for (const s of ['رجب ١٤٤٨هـ', '١٢ يوماً', '٣ أيام', '٨٠٪']) assert.ok(r.includes(s), s);
  assert.equal(parentMessage('absent', { ...vars, template: '{اسم_الطالب} غاب {التاريخ} عن {اسم_المسجد} ({الحلقة})' }),
    'سالم غاب الأربعاء ١٢ رجب عن جامع النور (حلقة أ)');
  assert.ok(parentMessage('absent', { ...vars, mosqueName: '' }).includes('في المسجد'));
  assert.throws(() => parentMessage('nope', vars));
});

// ---------------------------------------------------------------- review fixes ----------------------------

test('link length: 300 long names stay within MAX_LINK_CHARS with «… و N آخرون»', () => {
  assert.equal(MAX_LINK_CHARS, 4000);
  const names = Array.from({ length: 300 }, (_, i) => `عبدالرحمن عبدالعزيز بن سالم القحطاني ${i}`);
  const daily = dailySummaryText({ mosqueName: 'جامع الملك عبدالعزيز', dateLabel: 'الخميس ٢٣ جمادى الآخرة ١٤٤٨هـ', present: names, absent: [], total: 300 });
  for (const phone of ['', '966501234567']) assert.ok(waLink({ phone, text: daily }).length <= MAX_LINK_CHARS, `${waLink({ phone, text: daily }).length}`);
  const m = /… و([٠-٩]+) آخرون/.exec(daily);
  assert.ok(m, 'suffix present');
  const shown = (daily.match(/^[٠-٩]+\. /gm) || []).length;
  assert.ok(shown > 5, `${shown} names kept`);
  assert.equal(shown + Number(m[1].replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660)), 300, 'shown + others = all');
  assert.ok(daily.endsWith('تقبّل الله منهم.'), 'closing line kept');
  for (const kind of ['participants', 'top']) {
    const t = honorText({ kind, mosqueName: 'م', periodLabel: 'p', entries: names.map((name, i) => ({ name, rank: i + 1, count: 300 - i })) });
    assert.ok(waLink({ text: t }).length <= MAX_LINK_CHARS, `${kind}: ${waLink({ text: t }).length}`);
    assert.ok(/… و[٠-٩]+ آخرون/.test(t), kind);
  }
  // short lists are untouched
  assert.ok(!dailySummaryText({ present: ['أ', 'ب'], absent: [], total: 2 }).includes('آخرون'));
});

test('toIntlPhone: trunk 0 after the configured country code is dropped (not for Italy)', () => {
  assert.equal(toIntlPhone('+966 0501234567', '966'), '966501234567');
  assert.equal(toIntlPhone('00966 0501234567', '966'), '966501234567');
  assert.equal(toIntlPhone('966 0501234567', '966'), '966501234567');
  assert.equal(toIntlPhone('+9660501234567', ''), '9660501234567'); // unknown code: left as written
  assert.equal(toIntlPhone('+39 06 1234 5678', '39'), '390612345678'); // Italian numbers keep the 0
  assert.equal(toIntlPhone('+20 01001234567', '966'), '2001001234567'); // only the configured code
});

test('toIntlPhone: bare numbers get the configured code unless they already start with it', () => {
  assert.equal(toIntlPhone('201001234567', '966'), '966201001234567');
  assert.equal(toIntlPhone('966501234567', '966'), '966501234567');
  assert.equal(toIntlPhone('201001234567', ''), '201001234567'); // no code: ≥ 11 digits = international
  assert.equal(toIntlPhone('9665', '966'), null); // starts with the code but too short either way
});

test('dailySummaryText: {الحاضرون} is not expanded in the header (the list follows anyway)', () => {
  const t = dailySummaryText({ template: 'رأس {الحاضرون}', present: ['أ'], absent: [], total: 1 });
  assert.equal(t.split('\n')[0], 'رأس {الحاضرون}');
  assert.ok(!TEMPLATE_INFO.groupDaily.placeholders.includes('الحاضرون'));
});

test('reportSummaryText: medals follow competition rank (ties share a medal)', () => {
  const t = reportSummaryText({ periodLabel: 'p', studentCount: 4, sessionCount: 20, rate: 0.5,
    top: [{ name: 'أ', count: 20 }, { name: 'ب', count: 20 }, { name: 'ج', count: 18 }] });
  assert.ok(t.includes('🥇 أ — ٢٠ يوماً') && t.includes('🥇 ب — ٢٠ يوماً'), t);
  assert.ok(t.includes('🥉 ج — ١٨ يوماً') && !t.includes('🥈'), t);
  const u = reportSummaryText({ periodLabel: 'p', top: [{ name: 'أ', count: 9 }, { name: 'ب', count: 8 }, { name: 'ج', count: 8 }] });
  assert.ok(u.includes('🥇 أ') && u.includes('🥈 ب') && u.includes('🥈 ج'), u);
});

test('allNames: the daily and honor messages list every name, never «… آخرون»', async () => {
  const { dailySummaryText, honorText } = await import('../js/core/whatsapp.js');
  const present = Array.from({ length: 180 }, (_, i) => `طالب رقم ${i + 1} من حلقة الفجر الكبرى`);
  const short = dailySummaryText({ present, absent: [], total: 180 });
  assert.ok(short.includes('آخرون'));
  const full = dailySummaryText({ present, absent: [], total: 180, allNames: true });
  assert.ok(!full.includes('آخرون'));
  assert.ok(full.includes('طالب رقم 180 من حلقة الفجر الكبرى'));
  const entries = present.map((name, i) => ({ name, rank: i + 1, count: 3 }));
  assert.ok(honorText({ entries }).includes('آخرون'));
  assert.ok(!honorText({ entries, allNames: true }).includes('آخرون'));
  assert.ok(!honorText({ kind: 'top', entries, allNames: true }).includes('آخرون'));
});
