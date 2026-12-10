import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBackup, validateBackup, backupFileName, shouldRemindBackup, MAX_LOGO_CHARS, isLogoDataUrl, isStudentRecord, isAttendanceRecord } from '../js/core/backup.js';

const valid = () => buildBackup({
  settings: { mosqueName: 'M', primaryCalendar: 'hijri', hijriOffset: 0, resetAt: null, deviceId: 'dev', lastBackupAt: 5 },
  students: [{ id: 's1', name: 'A', registeredOn: '2026-01-01', createdAt: 1, updatedAt: 2, deleted: false }],
  attendance: [{ id: 's1_2026-02-01', studentId: 's1', date: '2026-02-01', createdAt: 1, updatedAt: 2, deleted: false }],
}, 1764633600000);

test('buildBackup shape and excludes device-local settings', () => {
  const b = valid();
  assert.equal(b.app, 'fajr-attendance');
  assert.equal(b.version, 1);
  assert.equal(b.exportedAt, 1764633600000);
  assert.deepEqual(Object.keys(b.settings).sort(), ['countryCode', 'hijriOffset', 'messageTemplates', 'mosqueLogo', 'mosqueName', 'photoDisplay', 'primaryCalendar', 'resetAt', 'socialLinks', 'studentsPerImage']);
  assert.deepEqual(b.settings.photoDisplay, { scan: true, cards: true, boards: true, lists: true });
  assert.equal(b.settings.studentsPerImage, 15);
  assert.ok(!('cardLayout' in b.settings) && !('cardHalaqaLine' in b.settings) && !('cardPunchMark' in b.settings));
  assert.equal(b.settings.countryCode, '');
  assert.deepEqual(b.settings.messageTemplates, {});
  assert.equal(b.settings.mosqueLogo, null);
  assert.ok(!('deviceId' in b.settings) && !('lastBackupAt' in b.settings));
});
test('validateBackup errors', () => {
  assert.deepEqual(validateBackup({}), { ok: false, error: 'الملف ليس نسخة احتياطية لهذا التطبيق' });
  assert.deepEqual(validateBackup(null), { ok: false, error: 'الملف ليس نسخة احتياطية لهذا التطبيق' });
  assert.deepEqual(validateBackup({ app: 'fajr-attendance', version: 2 }), { ok: false, error: 'إصدار النسخة غير مدعوم' });
  assert.deepEqual(validateBackup({ app: 'fajr-attendance', version: 1, students: 'x' }), { ok: false, error: 'الملف تالف' });
});
test('validateBackup ok and corrupt records', () => {
  assert.deepEqual(validateBackup(valid()), { ok: true });
  const { settings, ...noSettings } = valid();
  assert.deepEqual(validateBackup(noSettings), { ok: true });
  const corrupt = 'الملف تالف';
  assert.equal(validateBackup({ ...valid(), settings: 'x' }).error, corrupt);
  assert.equal(validateBackup({ ...valid(), students: [{ id: 's1' }] }).error, corrupt);
  assert.equal(validateBackup({ ...valid(), students: [{ name: 'A' }] }).error, corrupt);
  assert.equal(validateBackup({ ...valid(), attendance: [{ date: '2026-02-01' }] }).error, corrupt);
  assert.equal(validateBackup({ ...valid(), attendance: [{ ...valid().attendance[0], date: '2026-2-1' }] }).error, corrupt);
});
test('backupFileName uses zero-padded local time', () => {
  assert.equal(backupFileName(new Date(2026, 11, 2, 5, 30)), 'fajr-backup-2026-12-02-0530.json');
  assert.equal(backupFileName(new Date(2026, 0, 5, 14, 7)), 'fajr-backup-2026-01-05-1407.json');
});
test('shouldRemindBackup', () => {
  const now = 10 * 86400000;
  assert.equal(shouldRemindBackup({ lastBackupAt: null, attendanceCount: 0, now }), false);
  assert.equal(shouldRemindBackup({ lastBackupAt: null, attendanceCount: 5, now }), true);
  assert.equal(shouldRemindBackup({ lastBackupAt: now - 6 * 86400000, attendanceCount: 5, now }), false);
  assert.equal(shouldRemindBackup({ lastBackupAt: now - 8 * 86400000, attendanceCount: 5, now }), true);
  assert.equal(shouldRemindBackup({ lastBackupAt: now - 8 * 86400000, attendanceCount: 0, now }), false);
});

test('validateBackup hardening', () => {
  const corrupt = 'الملف تالف';
  const v = valid();
  const S = v.students[0], A = v.attendance[0];
  const bad = (o) => assert.equal(validateBackup({ ...valid(), ...o }).error, corrupt);
  const { id, ...noId } = A;
  bad({ attendance: [noId] });
  bad({ attendance: [{ ...A, id: 'x_y' }] });
  bad({ students: [{ ...S, updatedAt: undefined }] });
  bad({ students: [{ ...S, updatedAt: '5' }] });
  bad({ students: [{ ...S, createdAt: undefined }] });
  bad({ students: [{ ...S, deleted: 'no' }] });
  bad({ students: [{ ...S, registeredOn: undefined }] });
  bad({ students: [{ ...S, registeredOn: '2026-1-1' }] });
  bad({ attendance: [{ ...A, updatedAt: undefined }] });
  bad({ attendance: [{ ...A, createdAt: '1' }] });
  bad({ attendance: [{ ...A, deleted: undefined }] });
  bad({ students: [S, { ...S }] });
  bad({ attendance: [A, { ...A }] });
  bad({ settings: { resetAt: 'abc' } });
  bad({ settings: { hijriOffset: 2 } });
  bad({ settings: { primaryCalendar: 'gregorian' } });
  assert.deepEqual(validateBackup({ ...valid(), settings: { resetAt: 5, hijriOffset: -1, primaryCalendar: 'greg' } }), { ok: true });
  assert.deepEqual(validateBackup({ ...valid(), settings: { resetAt: null } }), { ok: true });
});
test('shouldRemindBackup treats non-finite lastBackupAt as null', () => {
  assert.equal(shouldRemindBackup({ lastBackupAt: NaN, attendanceCount: 3, now: 1e9 }), true);
  assert.equal(shouldRemindBackup({ lastBackupAt: undefined, attendanceCount: 3, now: 1e9 }), true);
});

const PNG_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('buildBackup carries the mosque logo only as a data URL (else null)', () => {
  const mk = (mosqueLogo) => buildBackup({ settings: { mosqueName: 'M', mosqueLogo }, students: [], attendance: [] }, 1).settings.mosqueLogo;
  assert.equal(mk(PNG_URL), PNG_URL);
  assert.equal(mk(null), null);
  assert.equal(mk(undefined), null);
  assert.equal(mk({ size: 3 }), null); // a Blob must be converted by the caller (repo.exportBackup)
});

test('validateBackup: settings.mosqueLogo is optional, null or an image data URL', () => {
  const corrupt = 'الملف تالف';
  const withLogo = (mosqueLogo) => validateBackup({ ...valid(), settings: { ...valid().settings, mosqueLogo } });
  assert.deepEqual(withLogo(undefined), { ok: true });
  assert.deepEqual(withLogo(null), { ok: true });
  assert.deepEqual(withLogo(PNG_URL), { ok: true });
  assert.deepEqual(withLogo('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ=='), { ok: true });
  assert.deepEqual(withLogo('data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=='), { ok: true });
  for (const bad of [
    '', 'abc', 5, {}, [], true,
    'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', // SVG can carry script: not accepted
    'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
    'data:text/html;base64,PGI+aGk8L2I+',
    'data:image/png,rawtext', // not base64
    'data:image/png;base64,', // empty payload
    'data:image/png;base64,ab$cd', // invalid base64 alphabet
    'data:image/png;base64,abc=d', // padding in the middle
    'DATA:image/png;base64,iVBO', // must be the canonical lower-case form
    'data:image/png;base64,iVBORw0', // length not a multiple of 4
    'data:image/png;base64,iVBORw0K=', // padding makes it 4n+1... still not a multiple of 4
    'data:image/png;base64,iVB=ORw0', // padding not at the end
    'data:image/png;base64,iVBORw0KG===', // too much padding
    'data:image/png;base64,' + 'A'.repeat(MAX_LOGO_CHARS), // over the 2 MiB cap (multiple of 4)
    'data:image/png;base64,' + 'A'.repeat(4 * 1024 * 1024), // absurdly large
  ]) assert.equal(withLogo(bad).error, corrupt, `should reject ${String(bad).slice(0, 40)}`);
});

test('isLogoDataUrl: base64 must be well-formed and the whole URL at most 2 MiB', () => {
  assert.equal(MAX_LOGO_CHARS, 2 * 1024 * 1024);
  const head = 'data:image/png;base64,';
  assert.equal(isLogoDataUrl(head + 'AAAA'), true);
  assert.equal(isLogoDataUrl(head + 'AAA='), true);
  assert.equal(isLogoDataUrl(head + 'AA=='), true);
  assert.equal(isLogoDataUrl(head + 'AAAAA'), false);
  const fit = head + 'A'.repeat(Math.floor((MAX_LOGO_CHARS - head.length) / 4) * 4);
  assert.equal(isLogoDataUrl(fit), true);
  assert.equal(isLogoDataUrl(fit + 'AAAA'), false);
});

test('buildBackup carries the country code and customised message templates (mosque configuration)', () => {
  const b = buildBackup({ settings: { countryCode: '966', messageTemplates: { parentAbsent: ' غاب {اسم_الطالب} ', bogus: 'x', parentReport: 7 } }, students: [], attendance: [] }, 1);
  assert.equal(b.settings.countryCode, '966');
  assert.deepEqual(b.settings.messageTemplates, { parentAbsent: 'غاب {اسم_الطالب}' });
  const junk = buildBackup({ settings: { countryCode: '+96a', messageTemplates: 'x' }, students: [], attendance: [] }, 1);
  assert.equal(junk.settings.countryCode, '');
  assert.deepEqual(junk.settings.messageTemplates, {});
  assert.deepEqual(validateBackup(b), { ok: true });
});

test('validateBackup: countryCode and messageTemplates are optional and checked', () => {
  const corrupt = 'الملف تالف';
  const v = (extra) => validateBackup({ ...valid(), settings: { ...valid().settings, ...extra } });
  for (const ok of [{}, { countryCode: '' }, { countryCode: '1' }, { countryCode: '9661' }, { messageTemplates: null },
    { messageTemplates: {} }, { messageTemplates: { groupDaily: 'x', parentAbsent: '', parentPresent: 'y'.repeat(1000) } },
    { messageTemplates: { futureKey: 'ignored by this version' } }]) {
    assert.deepEqual(v(ok), { ok: true }, JSON.stringify(ok).slice(0, 60));
  }
  for (const bad of [{ countryCode: '0966' }, { countryCode: '+966' }, { countryCode: '12345' }, { countryCode: 966 }, { countryCode: null },
    { messageTemplates: 'x' }, { messageTemplates: [] }, { messageTemplates: { parentAbsent: 5 } },
    { messageTemplates: { parentReport: 'x'.repeat(1001) } }, { messageTemplates: { groupDaily: null } }]) {
    assert.equal(v(bad).error, corrupt, JSON.stringify(bad).slice(0, 60));
  }
});

test('MAX_BACKUP_BYTES fits the app\'s own backup after years of use (300 students × 900 session days + photos)', async () => {
  const { MAX_BACKUP_BYTES } = await import('../js/core/backup.js');
  const dev = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const t = 1764633600000;
  const students = Array.from({ length: 300 }, (_, i) => ({
    id: `S${String(i).padStart(5, '0')}`, name: 'عبدالرحمن محمد العبدالله', photo: null, parentPhone: '0551234567',
    birthDate: '2012-05-01', halaqa: 'حلقة الإمام نافع', registeredOn: '2024-01-01',
    createdAt: t, updatedAt: t, deleted: false, deviceId: dev,
  }));
  const attendance = [];
  const day0 = Date.UTC(2024, 0, 1);
  for (let d = 0; d < 900; d++) {
    const date = new Date(day0 + d * 86400000).toISOString().slice(0, 10);
    for (const s of students) {
      attendance.push({ id: `${s.id}_${date}`, studentId: s.id, date, time: '05:12', method: 'scan', deviceId: dev, createdAt: t, updatedAt: t, deleted: false });
    }
  }
  const json = JSON.stringify(buildBackup({ settings: {}, students, attendance }, t));
  const photos = 8 * 1024 * 1024; // ~300 photos of ~20 KB as base64
  const bytes = Buffer.byteLength(json) + photos;
  assert.ok(bytes > 50 * 1024 * 1024, `realistic size (${bytes}) is above the old 50 MB cap`);
  assert.ok(bytes < MAX_BACKUP_BYTES, `${bytes} < ${MAX_BACKUP_BYTES}`);
});

test('validateBackup: optional student fields are strings (or absent/null); photo is a base64 JPEG/PNG/WebP data URL', () => {
  const withStudent = (o) => { const b = valid(); Object.assign(b.students[0], o); return validateBackup(b).ok; };
  assert.equal(withStudent({ halaqa: 'ح', parentPhone: '055', birthDate: '2010-01-01', photo: null }), true);
  assert.equal(withStudent({ halaqa: null, parentPhone: undefined }), true);
  assert.equal(withStudent({ photo: 'data:image/jpeg;base64,/9j/AA==' }), true);
  assert.equal(withStudent({ photo: 'data:image/webp;base64,UklG' }), true);
  for (const bad of [{ halaqa: 5 }, { parentPhone: {} }, { birthDate: ['x'] }, { photo: 'data:image/svg+xml;base64,PHN2Zz4=' },
    { photo: 'data:text/html;base64,PGI+' }, { photo: 'data:image/png,<svg>' }, { photo: 'data:image/png;base64,@@@' }, { photo: 7 }, { photo: 'http://x/y.png' }]) {
    assert.equal(withStudent(bad), false, JSON.stringify(bad));
  }
});

test('validateBackup: impossible dates are refused (attendance date, registeredOn)', () => {
  const v = valid();
  const S = v.students[0], A = v.attendance[0];
  const corrupt = 'الملف تالف';
  assert.equal(validateBackup({ ...valid(), students: [{ ...S, registeredOn: '2026-02-30' }] }).error, corrupt);
  assert.equal(validateBackup({ ...valid(), attendance: [{ ...A, date: '2026-13-01', id: `${A.studentId}_2026-13-01` }] }).error, corrupt);
});

test('photoDisplay: optional object of booleans in backups; older files without it stay valid', async () => {
  const { cleanPhotoDisplay, isPhotoDisplay } = await import('../js/core/backup.js');
  const v = (photoDisplay) => validateBackup({ ...valid(), settings: { ...valid().settings, photoDisplay } });
  assert.deepEqual(validateBackup(valid()), { ok: true }); // no photoDisplay at all (v1.0.0 files)
  assert.deepEqual(v(undefined), { ok: true });
  assert.deepEqual(v(null), { ok: true });
  assert.deepEqual(v({}), { ok: true });
  assert.deepEqual(v({ scan: false, cards: true, boards: false, lists: true }), { ok: true });
  assert.deepEqual(v({ cards: false, future: 'x' }), { ok: true }); // unknown keys are ignored
  for (const bad of ['yes', 5, [], { scan: 'no' }, { lists: 0 }, { cards: null }]) {
    assert.equal(v(bad).error, 'الملف تالف', JSON.stringify(bad));
  }
  assert.equal(isPhotoDisplay({ boards: true }), true);
  assert.deepEqual(cleanPhotoDisplay(undefined), { scan: true, cards: true, boards: true, lists: true });
  assert.deepEqual(cleanPhotoDisplay({ cards: false, scan: 'x', extra: 1 }), { scan: true, cards: false, boards: true, lists: true });
  const b = buildBackup({ settings: { photoDisplay: { lists: false } }, students: [], attendance: [] }, 1);
  assert.deepEqual(b.settings.photoDisplay, { scan: true, cards: true, boards: true, lists: false });
});

test('studentsPerImage: optional whole number 5–40 in backups; v1.0.0 files without it stay valid', () => {
  const v = (studentsPerImage) => validateBackup({ ...valid(), settings: { ...valid().settings, studentsPerImage } });
  const old = valid();
  delete old.settings.studentsPerImage;
  delete old.settings.photoDisplay;
  assert.deepEqual(validateBackup(old), { ok: true }); // a file written by v1.0.0
  for (const ok of [undefined, null, 5, 15, 40]) assert.deepEqual(v(ok), { ok: true }, String(ok));
  for (const bad of [4, 41, 12.5, '15', true, [], {}, Number.NaN]) assert.equal(v(bad).error, 'الملف تالف', JSON.stringify(bad));
  assert.equal(buildBackup({ settings: { studentsPerImage: 22 }, students: [], attendance: [] }, 1).settings.studentsPerImage, 22);
  assert.equal(buildBackup({ settings: { studentsPerImage: 400 }, students: [], attendance: [] }, 1).settings.studentsPerImage, 40);
  assert.equal(buildBackup({ settings: {}, students: [], attendance: [] }, 1).settings.studentsPerImage, 15);
});

test('backup socialLinks: carried cleaned, optional, and type-checked on restore', () => {
  const corrupt = 'الملف تالف';
  const b = buildBackup({ settings: { socialLinks: { telegram: ' @mosque ', bogus: 'x' } }, students: [], attendance: [] }, 1);
  assert.deepEqual(b.settings.socialLinks, { whatsapp: '', telegram: '@mosque', facebook: '', phone: '' });
  assert.deepEqual(validateBackup(b), { ok: true });
  const withLinks = (socialLinks) => validateBackup({ ...valid(), settings: { ...valid().settings, socialLinks } });
  assert.deepEqual(validateBackup({ ...valid(), settings: { ...valid().settings } }), { ok: true });
  assert.deepEqual(withLinks(undefined), { ok: true });
  assert.deepEqual(withLinks(null), { ok: true });
  assert.deepEqual(withLinks({ whatsapp: 'https://chat.whatsapp.com/x' }), { ok: true });
  assert.equal(withLinks('x').error, corrupt);
  assert.equal(withLinks([]).error, corrupt);
  assert.equal(withLinks({ phone: 123 }).error, corrupt);
});

test('validateBackup: optional aliases (student ids) and mergedInto (student id or null)', () => {
  const withStudent = (extra) => ({ ...valid(), students: [{ ...valid().students[0], ...extra }] });
  assert.deepEqual(validateBackup(withStudent({ aliases: ['ABC234', 'XYZ789'] })), { ok: true });
  assert.deepEqual(validateBackup(withStudent({ aliases: [] })), { ok: true });
  assert.deepEqual(validateBackup(withStudent({ mergedInto: 'ABC234', deleted: true })), { ok: true });
  assert.deepEqual(validateBackup(withStudent({ mergedInto: null, aliases: undefined })), { ok: true });
  const corrupt = 'الملف تالف';
  assert.equal(validateBackup(withStudent({ aliases: 'ABC234' })).error, corrupt);
  assert.equal(validateBackup(withStudent({ aliases: ['abc'] })).error, corrupt);
  assert.equal(validateBackup(withStudent({ aliases: [42] })).error, corrupt);
  assert.equal(validateBackup(withStudent({ mergedInto: '' })).error, corrupt);
  assert.equal(validateBackup(withStudent({ mergedInto: 7 })).error, corrupt);
});

test('validateBackup: a card stub mark is optional and boolean (files of 1.1.x carry none and ignore it)', () => {
  const v = valid();
  const S = v.students[0];
  assert.deepEqual(validateBackup({ ...v, students: [{ ...S, fromCard: true }] }), { ok: true });
  assert.deepEqual(validateBackup({ ...v, students: [{ ...S, fromCard: false }] }), { ok: true });
  assert.equal(validateBackup({ ...v, students: [{ ...S, fromCard: 'yes' }] }).error, 'الملف تالف');
});
test('isStudentRecord / isAttendanceRecord: the per-record rules of validateBackup (sync applies them to pulled rows)', () => {
  const v = valid();
  const S = v.students[0], A = v.attendance[0];
  assert.equal(isStudentRecord(S), true);
  assert.equal(isStudentRecord({ ...S, halaqa: 5 }), false);
  assert.equal(isStudentRecord({ ...S, createdAt: 'x' }), false);
  assert.equal(isStudentRecord({ ...S, deleted: 'no' }), false);
  assert.equal(isStudentRecord({ ...S, aliases: ['!'] }), false);
  assert.equal(isStudentRecord({ ...S, photo: 'data:image/svg+xml;base64,AAAA' }), false);
  assert.equal(isStudentRecord(null), false);
  assert.equal(isAttendanceRecord(A), true);
  assert.equal(isAttendanceRecord({ ...A, id: 'other' }), false);
  assert.equal(isAttendanceRecord({ ...A, createdAt: null }), false);
  assert.equal(isAttendanceRecord({ ...A, deleted: 0 }), false);
});
