import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { openDb, req, withTx } from '../../js/data/db.js';
import { validateBackup } from '../../js/core/backup.js';
import { todayYmd, addDays } from '../../js/core/dates.js';

const names = [];
async function fresh() {
  const name = 'test-' + crypto.randomUUID();
  names.push(name);
  await repo.initRepo(name);
  return name;
}
async function cleanup() {
  repo.closeRepo();
  for (const n of names.splice(0)) {
    await new Promise((res) => {
      const q = indexedDB.deleteDatabase(n);
      q.onsuccess = q.onerror = q.onblocked = () => res();
    });
  }
}
async function rejects(fn, message) {
  try { await fn(); } catch (e) {
    if (message !== undefined) assertEqual(e.message, message);
    return;
  }
  throw new Error('expected rejection');
}
const photoBlob = () => new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 255])], { type: 'image/jpeg' });

test('repo: initRepo creates settings with defaults and deviceId', async () => {
  try {
    await fresh();
    const s = await repo.getSettings();
    assertEqual(s.mosqueName, '');
    assertEqual(s.primaryCalendar, 'hijri');
    assertEqual(s.hijriOffset, 0);
    assertEqual(s.theme, 'auto');
    assertEqual([s.sound, s.vibrate, s.lastBackupAt, s.resetAt], [true, true, null, null]);
    assert(typeof s.deviceId === 'string' && s.deviceId.length > 10, 'deviceId');
    const s2 = await repo.saveSettings({ mosqueName: 'مسجد', deviceId: 'hack' });
    assertEqual(s2.mosqueName, 'مسجد');
    assertEqual(s2.deviceId, s.deviceId, 'deviceId is not patchable');
  } finally { await cleanup(); }
});

test('repo: create -> list', async () => {
  try {
    await fresh();
    const st = await repo.createStudent({ name: 'أحمد', halaqa: 'الفرقان' });
    assert(/^[2-9A-Z]{6}$/.test(st.id), 'id format');
    assertEqual(st.registeredOn, todayYmd());
    assertEqual(st.deleted, false);
    assert(Number.isFinite(st.createdAt) && Number.isFinite(st.updatedAt), 'timestamps');
    assertEqual(st.deviceId, (await repo.getSettings()).deviceId);
    const list = await repo.listStudents();
    assertEqual(list.map((s) => s.name), ['أحمد']);
    assertEqual((await repo.getStudent(st.id)).halaqa, 'الفرقان');
    assertEqual(await repo.getStudent('NOPE22'), null);
  } finally { await cleanup(); }
});

test('repo: markPresent added then already', async () => {
  try {
    await fresh();
    const st = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    const now = new Date(2026, 11, 2, 5, 7);
    assertEqual(await repo.markPresent(st.id, '2026-12-02', 'scan', now), 'added');
    assertEqual(await repo.markPresent(st.id, '2026-12-02', 'manual', now), 'already');
    const att = await repo.listAttendance();
    assertEqual(att.length, 1);
    assertEqual(att[0].id, `${st.id}_2026-12-02`);
    assertEqual(att[0].time, '05:07');
    assertEqual(att[0].method, 'scan');
    assertEqual(att[0].deleted, false);
  } finally { await cleanup(); }
});

test('repo: markPresent before registration', async () => {
  try {
    await fresh();
    const st = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-11-10' });
    assertEqual(await repo.markPresent(st.id, '2026-11-09', 'manual'), 'before-registration');
    assertEqual((await repo.listAttendance({ includeDeleted: true })).length, 0);
    await rejects(() => repo.markPresent('ZZZZZZ', '2026-11-11', 'manual'), 'الطالب غير موجود');
  } finally { await cleanup(); }
});

test('repo: unmarkPresent tombstones and markPresent revives', async () => {
  try {
    await fresh();
    const st = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    await repo.markPresent(st.id, '2026-12-01', 'scan', new Date(2026, 11, 1, 5, 0));
    await repo.unmarkPresent(st.id, '2026-12-01');
    assertEqual((await repo.listAttendance()).length, 0);
    const all = await repo.listAttendance({ includeDeleted: true });
    assertEqual(all.length, 1);
    assertEqual(all[0].deleted, true);
    const later = new Date(Date.now() + 1000);
    assertEqual(await repo.markPresent(st.id, '2026-12-01', 'manual', later), 'added');
    const [rec] = await repo.listAttendance();
    assertEqual([rec.deleted, rec.method, rec.createdAt, rec.updatedAt], [false, 'manual', +later, +later]);
  } finally { await cleanup(); }
});

test('repo: recordScan creates unknown student', async () => {
  try {
    await fresh();
    const r = await repo.recordScan('FAJR1|ABCDEF|سالم');
    assertEqual(r.status, 'created');
    assertEqual(r.student.name, 'سالم');
    const st = await repo.getStudent('ABCDEF');
    assertEqual(st.name, 'سالم');
    assertEqual(st.registeredOn, todayYmd());
    assertEqual((await repo.listAttendance()).map((a) => [a.id, a.method]), [[`ABCDEF_${todayYmd()}`, 'scan']]);
    const r2 = await repo.recordScan('FAJR1|ABCDEF|اسم آخر');
    assertEqual(r2.status, 'already');
    assertEqual(r2.student.name, 'سالم', 'stored name wins');
  } finally { await cleanup(); }
});

test('repo: recordScan invalid', async () => {
  try {
    await fresh();
    assertEqual((await repo.recordScan('hello')).status, 'invalid');
    assertEqual((await repo.listStudents()).length, 0);
  } finally { await cleanup(); }
});

test('repo: recordScan existing student added; deleted student revived (re-registered today)', async () => {
  try {
    await fresh();
    const st = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01', halaqa: 'ح' });
    const r = await repo.recordScan(`FAJR1|${st.id}|أحمد`);
    assertEqual(r.status, 'added');
    await repo.deleteStudent(st.id);
    assertEqual(await repo.getStudent(st.id), null);
    const now = new Date(2026, 11, 3, 5, 10);
    const r2 = await repo.recordScan(`FAJR1|${st.id}|أحمد`, now);
    assertEqual(r2.status, 'created');
    const back = await repo.getStudent(st.id);
    // A revived student is registered on the day of revival, so days while deleted are not absences.
    assertEqual([back.deleted, back.halaqa, back.registeredOn], [false, 'ح', '2026-12-03']);
    assertEqual((await repo.listAttendance()).length, 1);
  } finally { await cleanup(); }
});

test('repo: deleteStudent hides student and attendance', async () => {
  try {
    await fresh();
    const a = await repo.createStudent({ name: 'أ', registeredOn: '2026-01-01' });
    const b = await repo.createStudent({ name: 'ب', registeredOn: '2026-01-01' });
    await repo.markPresent(a.id, '2026-12-01', 'scan');
    await repo.markPresent(a.id, '2026-12-02', 'scan');
    await repo.markPresent(b.id, '2026-12-02', 'scan');
    await repo.deleteStudent(a.id);
    assertEqual((await repo.listStudents()).map((s) => s.id), [b.id]);
    assertEqual((await repo.listStudents({ includeDeleted: true })).length, 2);
    assertEqual((await repo.listAttendance()).map((r) => r.studentId), [b.id]);
    const tomb = (await repo.listAttendance({ includeDeleted: true })).filter((r) => r.deleted);
    assertEqual(tomb.length, 2);
    await rejects(() => repo.markPresent(a.id, '2026-12-03', 'manual'), 'الطالب غير موجود');
  } finally { await cleanup(); }
});

test('repo: updateStudent and renameHalaqa', async () => {
  try {
    await fresh();
    const a = await repo.createStudent({ name: 'أ', halaqa: 'قديم' });
    await repo.createStudent({ name: 'ب', halaqa: 'قديم' });
    await repo.createStudent({ name: 'ج', halaqa: 'آخر' });
    const u = await repo.updateStudent(a.id, { name: 'أأ', id: 'XXXXXX' });
    assertEqual([u.id, u.name], [a.id, 'أأ']);
    assert(u.updatedAt >= a.updatedAt);
    assertEqual(await repo.renameHalaqa('قديم', 'جديد'), 2);
    assertEqual((await repo.listStudents()).filter((s) => s.halaqa === 'جديد').length, 2);
  } finally { await cleanup(); }
});

test('repo: resetAttendance empties attendance and sets resetAt', async () => {
  try {
    await fresh();
    const a = await repo.createStudent({ name: 'أ', registeredOn: '2026-01-01' });
    await repo.markPresent(a.id, '2026-12-01', 'scan');
    await repo.markPresent(a.id, '2026-12-02', 'scan');
    await repo.unmarkPresent(a.id, '2026-12-02');
    await repo.resetAttendance(123456789);
    assertEqual((await repo.listAttendance({ includeDeleted: true })).length, 0);
    assertEqual((await repo.getSettings()).resetAt, 123456789);
    assertEqual((await repo.listStudents()).length, 1);
  } finally { await cleanup(); }
});

test('repo: export -> import replace round-trips into a fresh DB', async () => {
  try {
    await fresh();
    await repo.saveSettings({ mosqueName: 'مسجد النور', hijriOffset: 1, theme: 'dark' });
    const a = await repo.createStudent({ name: 'أ', photo: photoBlob(), registeredOn: '2026-01-01' });
    await repo.createStudent({ name: 'ب', registeredOn: '2026-01-01' });
    await repo.markPresent(a.id, '2026-12-01', 'scan');
    await repo.markPresent(a.id, '2026-12-02', 'manual');
    await repo.unmarkPresent(a.id, '2026-12-02');
    const backup = await repo.exportBackup();
    assertEqual(validateBackup(backup), { ok: true });
    assert(typeof backup.students.find((s) => s.id === a.id).photo === 'string', 'photo as data URL');
    const json = JSON.parse(JSON.stringify(backup));

    await fresh();
    await repo.saveSettings({ theme: 'light' });
    const devB = (await repo.getSettings()).deviceId;
    await repo.createStudent({ name: 'سيُمسح' });
    await repo.importBackup(json, 'replace');
    const st = await repo.listStudents({ includeDeleted: true });
    assertEqual(st.length, 2);
    assertEqual((await repo.listAttendance({ includeDeleted: true })).length, 2);
    assertEqual((await repo.listAttendance()).length, 1);
    const p = (await repo.getStudent(a.id)).photo;
    assert(p instanceof Blob, 'photo is Blob');
    assertEqual(p.size, 11);
    assertEqual(p.type, 'image/jpeg');
    assertEqual((await repo.getStudent(st.find((s) => s.name === 'ب').id)).photo, null);
    const s = await repo.getSettings();
    assertEqual([s.mosqueName, s.hijriOffset, s.theme, s.deviceId], ['مسجد النور', 1, 'light', devB]);
  } finally { await cleanup(); }
});

test('repo: import merge combines, applies resetAt, stores Blobs', async () => {
  try {
    await fresh();
    const a = await repo.createStudent({ name: 'أ', photo: photoBlob(), registeredOn: '2026-01-01' });
    await repo.markPresent(a.id, '2026-12-01', 'scan', new Date(1000));
    const backup = JSON.parse(JSON.stringify(await repo.exportBackup()));

    await fresh();
    const b = await repo.createStudent({ name: 'ب', registeredOn: '2026-01-01' });
    await repo.markPresent(b.id, '2026-11-30', 'scan', new Date(2000)); // will be dropped by resetAt
    await repo.markPresent(b.id, '2026-12-01', 'scan', new Date(9000));
    backup.settings.resetAt = 5000;
    const stats = await repo.importBackup(backup, 'merge');
    assertEqual(stats.studentsAdded, 1);
    assertEqual((await repo.listStudents()).length, 2);
    const att = (await repo.listAttendance({ includeDeleted: true })).map((r) => r.id).sort();
    assertEqual(att, [`${b.id}_2026-12-01`]);
    assertEqual((await repo.getSettings()).resetAt, 5000);
    const p = (await repo.getStudent(a.id)).photo;
    assert(p instanceof Blob && p.size === 11, 'merged photo Blob');
  } finally { await cleanup(); }
});

test('repo: invalid import throws without touching DB', async () => {
  try {
    await fresh();
    await repo.createStudent({ name: 'أ' });
    await rejects(() => repo.importBackup({ app: 'x' }, 'merge'), 'الملف ليس نسخة احتياطية لهذا التطبيق');
    await rejects(() => repo.importBackup({ app: 'x' }, 'replace'), 'الملف ليس نسخة احتياطية لهذا التطبيق');
    assertEqual((await repo.listStudents()).length, 1);
  } finally { await cleanup(); }
});

test('repo: data persists after close and reopen', async () => {
  try {
    const name = await fresh();
    const dev = (await repo.getSettings()).deviceId;
    const a = await repo.createStudent({ name: 'أ', photo: photoBlob(), registeredOn: '2026-01-01' });
    await repo.markPresent(a.id, '2026-12-01', 'scan');
    repo.closeRepo();
    await repo.initRepo(name);
    assertEqual((await repo.listStudents()).length, 1);
    assertEqual((await repo.getStudent(a.id)).photo.size, 11);
    assertEqual((await repo.listAttendance()).length, 1);
    assertEqual((await repo.getSettings()).deviceId, dev);
  } finally { await cleanup(); }
});

test('repo: storageInfo shape', async () => {
  try {
    await fresh();
    const info = await repo.storageInfo();
    assertEqual(typeof info.persisted, 'boolean');
    assert(Number.isFinite(info.usage) && Number.isFinite(info.quota), 'numbers');
    assertEqual(typeof (await repo.requestPersistence()), 'boolean');
  } finally { await cleanup(); }
});

test('db: withTx aborts everything when fn throws', async () => {
  const name = 'test-' + crypto.randomUUID();
  names.push(name);
  const db = await openDb(name);
  try {
    await rejects(() => withTx(db, ['students'], 'readwrite', async (t) => {
      await req(t.objectStore('students').put({ id: 'AAAAAA', name: 'x' }));
      throw new Error('boom');
    }), 'boom');
    const n = await withTx(db, ['students'], 'readonly', (t) => req(t.objectStore('students').count()));
    assertEqual(n, 0);
  } finally { db.close(); await cleanup(); }
});

// ---------- back-dated bulk entry: setDayAttendance ----------

const live = async (ymd) => (await repo.listAttendance()).filter((r) => r.date === ymd).map((r) => r.studentId).sort();

test('repo setDayAttendance: applies a delta of one day in one go (manual, no time on a past day)', async () => {
  try {
    await fresh();
    const today = todayYmd();
    const day = addDays(today, -7);
    const reg = addDays(today, -30);
    const [a, b, c, d] = await Promise.all(['أحمد', 'بلال', 'تميم', 'داود'].map((name) => repo.createStudent({ name, registeredOn: reg })));
    await repo.markPresent(a.id, day, 'scan', new Date(`${day}T05:10:00`));
    await repo.markPresent(b.id, day, 'scan', new Date(`${day}T05:12:00`));
    await repo.markPresent(d.id, day, 'manual');
    await repo.unmarkPresent(d.id, day); // tombstone: revived below with a fresh createdAt
    const t0 = Date.now();
    const res = await repo.setDayAttendance(day, { add: [c.id, d.id], remove: [b.id] });
    assertEqual(res, { added: 2, removed: 1, moved: 0, skipped: 0 });
    assertEqual(await live(day), [a.id, c.id, d.id].sort());
    const all = await repo.listAttendance({ includeDeleted: true });
    const rec = (id) => all.find((r) => r.id === `${id}_${day}`);
    assertEqual([rec(c.id).method, rec(c.id).time, rec(c.id).deleted], ['manual', '', false]);
    assert(rec(d.id).createdAt >= t0 && !rec(d.id).deleted, 'tombstone revived with a fresh createdAt');
    assertEqual([rec(b.id).deleted, rec(b.id).time], [true, '05:12']);
    assertEqual([rec(a.id).method, rec(a.id).time, rec(a.id).updatedAt < t0], ['scan', '05:10', true], 'an untouched record is not written');
    assert(rec(b.id).updatedAt >= t0, 'tombstone stamped');
    const { deviceId } = await repo.getSettings();
    assert([c.id, d.id, b.id].every((id) => rec(id).deviceId === deviceId), 'deviceId stamped');
    // re-applying the same delta is a no-op
    assertEqual(await repo.setDayAttendance(day, { add: [c.id, d.id], remove: [b.id] }), { added: 0, removed: 0, moved: 0, skipped: 0 });
    // everyone off: the day stops being a session day
    assertEqual(await repo.setDayAttendance(day, { remove: [a.id, c.id, d.id] }), { added: 0, removed: 3, moved: 0, skipped: 0 });
    assertEqual(await live(day), []);
  } finally { await cleanup(); }
});

test('repo setDayAttendance: changes made elsewhere after the edit screen opened are kept', async () => {
  try {
    await fresh();
    const today = todayYmd();
    const day = addDays(today, -2);
    const reg = addDays(today, -30);
    const [a, b, c, d] = await Promise.all(['أحمد', 'بلال', 'تميم', 'داود'].map((name) => repo.createStudent({ name, registeredOn: reg })));
    await repo.markPresent(a.id, day, 'manual');
    await repo.markPresent(d.id, day, 'manual');
    // the edit screen opens: present = {a, d}; the user checks b and unchecks nobody
    const seen = await repo.listAttendance();
    assertEqual(seen.filter((r) => r.date === day).map((r) => r.studentId).sort(), [a.id, d.id].sort());
    // meanwhile (another tab): c is marked present, d is cancelled
    await repo.markPresent(c.id, day, 'manual');
    await repo.unmarkPresent(d.id, day);
    await repo.setDayAttendance(day, { add: [b.id], remove: [] });
    assertEqual(await live(day), [a.id, b.id, c.id].sort(), 'c survives, d is not revived');
    // and the reverse: the user unchecks a, which another tab had already cancelled → still cancelled, nothing else changes
    await repo.unmarkPresent(a.id, day);
    assertEqual(await repo.setDayAttendance(day, { remove: [a.id] }), { added: 0, removed: 0, moved: 0, skipped: 0 });
    assertEqual(await live(day), [b.id, c.id].sort());
  } finally { await cleanup(); }
});

test('repo setDayAttendance / markPresent: today keeps the clock time; future dates and bad input are refused', async () => {
  try {
    await fresh();
    const today = todayYmd();
    const a = await repo.createStudent({ name: 'أحمد', registeredOn: addDays(today, -3) });
    const now = new Date();
    now.setHours(5, 7, 0, 0);
    assertEqual((await repo.setDayAttendance(today, { add: [a.id] }, { now })).added, 1);
    const [rec] = await repo.listAttendance();
    assertEqual([rec.date, rec.time, rec.method], [today, '05:07', 'manual']);
    const FUTURE = 'لا يمكن تسجيل الحضور في تاريخ لاحق';
    await rejects(() => repo.setDayAttendance(addDays(today, 1), { add: [a.id] }), FUTURE);
    await rejects(() => repo.markPresent(a.id, addDays(today, 1), 'manual'), FUTURE);
    await rejects(() => repo.markPresent(a.id, addDays(today, 1), 'scan'), FUTURE);
    await rejects(() => repo.setDayAttendance('2026-13-45x', { add: [a.id] }), 'تاريخ غير صالح');
    await rejects(() => repo.setDayAttendance('2026-02-30', { add: [a.id] }), 'تاريخ غير صالح');
    await rejects(() => repo.markPresent(a.id, '2025-02-29', 'manual'), 'تاريخ غير صالح');
    await rejects(() => repo.setDayAttendance(today, [a.id]), 'قائمة الطلاب غير صالحة');
    await rejects(() => repo.setDayAttendance(today, { add: 'x' }), 'قائمة الطلاب غير صالحة');
    await rejects(() => repo.setDayAttendance(today, null), 'قائمة الطلاب غير صالحة');
    assertEqual((await repo.listAttendance({ includeDeleted: true })).length, 1);
  } finally { await cleanup(); }
});

test('repo setDayAttendance: registration moved back only with moveRegistration', async () => {
  try {
    await fresh();
    const today = todayYmd();
    const day = addDays(today, -7);
    const early = await repo.createStudent({ name: 'أحمد', registeredOn: addDays(today, -30) });
    const late = await repo.createStudent({ name: 'بلال', registeredOn: addDays(today, -2) });
    assertEqual(await repo.setDayAttendance(day, { add: [early.id, late.id] }), { added: 1, removed: 0, moved: 0, skipped: 1 });
    assertEqual(await live(day), [early.id]);
    assertEqual((await repo.getStudent(late.id)).registeredOn, addDays(today, -2));
    const t0 = Date.now();
    assertEqual(await repo.setDayAttendance(day, { add: [early.id, late.id] }, { moveRegistration: true }), { added: 1, removed: 0, moved: 1, skipped: 0 });
    assertEqual(await live(day), [early.id, late.id].sort());
    const moved = await repo.getStudent(late.id);
    assertEqual(moved.registeredOn, day);
    assert(moved.updatedAt >= t0, 'student stamped');
  } finally { await cleanup(); }
});

test('repo setDayAttendance: deleted and unknown students are ignored', async () => {
  try {
    await fresh();
    const today = todayYmd();
    const day = addDays(today, -1);
    const a = await repo.createStudent({ name: 'أحمد', registeredOn: addDays(today, -9) });
    const gone = await repo.createStudent({ name: 'بلال', registeredOn: addDays(today, -9) });
    await repo.markPresent(gone.id, day, 'manual');
    await repo.deleteStudent(gone.id);
    assertEqual(await repo.setDayAttendance(day, { add: [a.id, gone.id, 'ZZZZZZ'] }), { added: 1, removed: 0, moved: 0, skipped: 0 });
    assertEqual(await live(day), [a.id]);
    assertEqual((await repo.getStudent(gone.id)), null, 'still deleted');
  } finally { await cleanup(); }
});

test('repo setDayAttendance: a warm cache sees the edit, and other tabs are told', async () => {
  const name = await fresh();
  const ch = new BroadcastChannel(`fajr-data:${name}`);
  const got = [];
  ch.onmessage = (e) => got.push(e.data);
  try {
    const today = todayYmd();
    const day = addDays(today, -4);
    const a = await repo.createStudent({ name: 'أحمد', registeredOn: addDays(today, -9) });
    const b = await repo.createStudent({ name: 'بلال', registeredOn: addDays(today, -9) });
    await repo.markPresent(a.id, day, 'manual');
    assertEqual((await repo.listAttendance()).length, 1); // warm
    await repo.setDayAttendance(day, { add: [b.id], remove: [a.id] });
    await new Promise((r) => setTimeout(r, 50));
    assertEqual(await live(day), [b.id]);
    const other = await openDb(name);
    const truth = await withTx(other, ['attendance'], 'readonly', (t) => req(t.objectStore('attendance').getAll()));
    other.close();
    assertEqual(ids(await repo.listAttendance({ includeDeleted: true })), ids(truth));
    assertEqual(truth.filter((r) => !r.deleted).map((r) => r.studentId), [b.id]);
    assertEqual(got.at(-1), 'attendance');
  } finally { ch.close(); await cleanup(); }
});

// ---------- attendance read cache (perf: 1000 students × 1 year) ----------

const ids = (list) => list.map((r) => r.id).sort();

test('repo cache: a warm listAttendance sees every write of this tab', async () => {
  try {
    await fresh();
    const a = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    const b = await repo.createStudent({ name: 'بلال', registeredOn: '2026-01-01' });
    assertEqual((await repo.listAttendance()).length, 0); // warms the cache
    await repo.markPresent(a.id, '2026-12-01', 'manual');
    await repo.markPresent(b.id, '2026-12-01', 'manual');
    assertEqual(ids(await repo.listAttendance()), [`${a.id}_2026-12-01`, `${b.id}_2026-12-01`].sort());
    await repo.unmarkPresent(a.id, '2026-12-01');
    assertEqual(ids(await repo.listAttendance()), [`${b.id}_2026-12-01`]);
    assertEqual((await repo.listAttendance({ includeDeleted: true })).length, 2);
    const scan = await repo.recordScan(`FAJR1|${a.id}|أحمد`);
    assertEqual(scan.status, 'added');
    assertEqual((await repo.listAttendance()).length, 2);
    await repo.deleteStudent(b.id);
    assertEqual((await repo.listAttendance()).map((r) => r.studentId), [a.id]);
    const backup = await repo.exportBackup();
    await repo.resetAttendance();
    assertEqual((await repo.listAttendance({ includeDeleted: true })).length, 0);
    await repo.importBackup(backup, 'replace');
    assertEqual((await repo.listAttendance()).map((r) => r.studentId), [a.id]);
  } finally { await cleanup(); }
});

test('repo cache: returned records are frozen copies of the stored ones', async () => {
  try {
    await fresh();
    const a = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    await repo.markPresent(a.id, '2026-12-01', 'manual');
    const [r1] = await repo.listAttendance();
    const [r2] = await repo.listAttendance();
    assert(Object.isFrozen(r1) && Object.isFrozen(r2), 'records must be frozen');
    let threw = false;
    try { r1.deleted = true; } catch { threw = true; }
    assert(threw, 'writing a cached record must throw (module code is strict)');
    assertEqual((await repo.listAttendance()).length, 1);
  } finally { await cleanup(); }
});

test('repo cache: a write from another tab (BroadcastChannel) drops the cache', async () => {
  const name = await fresh();
  const other = await openDb(name);
  try {
    const a = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    assertEqual((await repo.listAttendance()).length, 0);
    const rec = { id: `${a.id}_2026-12-02`, studentId: a.id, date: '2026-12-02', time: '05:00', method: 'scan', deviceId: 'x', createdAt: 1, updatedAt: 1, deleted: false };
    await withTx(other, ['attendance'], 'readwrite', (t) => req(t.objectStore('attendance').put(rec)));
    const ch = new BroadcastChannel(`fajr-data:${name}`);
    ch.postMessage('attendance');
    ch.close();
    let seen = 0;
    for (let i = 0; i < 50 && !seen; i++) { await new Promise((r) => setTimeout(r, 20)); seen = (await repo.listAttendance()).length; }
    assertEqual(seen, 1);
  } finally { other.close(); await cleanup(); }
});

test('repo cache: reads overlapping writes (this tab and another tab) always converge to the database', async () => {
  const name = await fresh();
  const other = await openDb(name);
  const ch = new BroadcastChannel(`fajr-data:${name}`);
  try {
    const a = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    const truth = () => withTx(other, ['attendance'], 'readonly', (t) => req(t.objectStore('attendance').getAll()));
    const live = (list) => list.filter((r) => !r.deleted).map((r) => r.id).sort();
    for (let i = 0; i < 12; i++) {
      // cold cache each round: another tab's write drops it
      const day = `2026-11-${String(i + 1).padStart(2, '0')}`;
      const read = repo.listAttendance(); // in flight while the writes below happen
      await new Promise((r) => setTimeout(r, i % 4));
      if (i % 2) {
        await repo.markPresent(a.id, day, 'manual');
      } else {
        const rec = { id: `${a.id}_${day}`, studentId: a.id, date: day, time: '05:00', method: 'scan', deviceId: 'x', createdAt: 1, updatedAt: 1, deleted: false };
        await withTx(other, ['attendance'], 'readwrite', (t) => req(t.objectStore('attendance').put(rec)));
        ch.postMessage('attendance');
      }
      await read;
      await new Promise((r) => setTimeout(r, 30)); // let the broadcast arrive
      assertEqual(live(await repo.listAttendance()), live(await truth()), `round ${i}`);
    }
  } finally { ch.close(); other.close(); await cleanup(); }
});

test('repo cache: a failed (aborted) write leaves the cached list unchanged', async () => {
  try {
    await fresh();
    const a = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    const b = await repo.createStudent({ name: 'بلال', registeredOn: '2026-01-01' });
    await repo.markPresent(a.id, '2026-12-01', 'manual');
    const before = (await repo.listAttendance({ includeDeleted: true })).map((r) => r.id).sort(); // warm
    await repo.deleteStudent(b.id);
    await rejects(() => repo.markPresent(b.id, '2026-12-01', 'manual'), 'الطالب غير موجود');
    await rejects(() => repo.markPresent('ZZZZZZ', '2026-12-01', 'manual'), 'الطالب غير موجود');
    assertEqual((await repo.listAttendance({ includeDeleted: true })).map((r) => r.id).sort(), before);
    assertEqual((await repo.listAttendance()).map((r) => r.id), [`${a.id}_2026-12-01`]);
  } finally { await cleanup(); }
});

test('repo cache: every attendance write is announced to the other tabs', async () => {
  const name = await fresh();
  const ch = new BroadcastChannel(`fajr-data:${name}`);
  const got = [];
  ch.onmessage = (e) => got.push(e.data);
  const settle = () => new Promise((r) => setTimeout(r, 50));
  try {
    const a = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    await settle();
    assertEqual(got.length, 0, 'creating a student is not an attendance write');
    await repo.markPresent(a.id, '2026-12-01', 'manual'); await settle();
    await repo.unmarkPresent(a.id, '2026-12-01'); await settle();
    await repo.recordScan(`FAJR1|${a.id}|أحمد`); await settle();
    await repo.resetAttendance(); await settle();
    assertEqual(got, ['attendance', 'attendance', 'attendance', 'attendance']);
  } finally { ch.close(); await cleanup(); }
});

test('repo: another tab upgrading the database closes this connection; writes fail with a clear message', async () => {
  try {
    const name = await fresh();
    await repo.createStudent({ name: 'أ', registeredOn: '2026-01-01' });
    let fired = 0;
    const onClosed = () => { fired++; };
    window.addEventListener('fajr:db-closed', onClosed);
    try {
      const other = await new Promise((res, rej) => {
        const q = indexedDB.open(name, 3); // a newer app version in another tab
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      });
      other.close();
    } finally { window.removeEventListener('fajr:db-closed', onClosed); }
    assertEqual(fired, 1, 'fajr:db-closed dispatched');
    let msg = '';
    try { await repo.createStudent({ name: 'ب' }); } catch (err) { msg = err.message; }
    assertEqual(msg, repo.DB_CLOSED_TEXT);
  } finally { await cleanup(); }
});

test('index.html: feature check needs crypto.randomUUID and structuredClone (iOS 15.4+)', async () => {
  const html = await (await fetch('../../index.html')).text();
  const src = /function fajrSupports\(w\) \{[\s\S]*?\n    \}/.exec(html)?.[0];
  assert(src, 'fajrSupports in index.html');
  const fajrSupports = new Function(`${src}; return fajrSupports;`)();
  assertEqual(fajrSupports(window), true, 'this browser');
  assertEqual(fajrSupports({ crypto: { randomUUID() {} }, structuredClone() {} }), true);
  assertEqual(fajrSupports({ crypto: {}, structuredClone() {} }), false, 'no randomUUID (iOS < 15.4)');
  assertEqual(fajrSupports({ crypto: { randomUUID() {} } }), false, 'no structuredClone');
  assert(html.includes('حدّث نظام الجهاز أو المتصفح'), 'friendly Arabic page');
});

test('repo: createStudent rejects a duplicate name (Arabic-folded)', async () => {
  try {
    await fresh();
    await repo.createStudent({ name: 'أحمد علي' });
    await rejects(() => repo.createStudent({ name: 'احمد علي' }), 'يوجد طالب بهذا الاسم — اكتب الاسم الثلاثي');
    assertEqual((await repo.listStudents()).length, 1);
  } finally { await cleanup(); }
});

test('repo: a deleted student does not block its name', async () => {
  try {
    await fresh();
    const a = await repo.createStudent({ name: 'أحمد علي' });
    await repo.deleteStudent(a.id);
    await repo.createStudent({ name: 'احمد علي' });
  } finally { await cleanup(); }
});

test('repo: updateStudent rejects a name taken by another student, allows own name with harakat', async () => {
  try {
    await fresh();
    const a = await repo.createStudent({ name: 'أحمد علي' });
    const b = await repo.createStudent({ name: 'سالم خالد' });
    await rejects(() => repo.updateStudent(b.id, { name: a.name }), 'يوجد طالب بهذا الاسم — اكتب الاسم الثلاثي');
    const r = await repo.updateStudent(a.id, { name: 'أَحمد علي' });
    assertEqual(r.name, 'أَحمد علي');
  } finally { await cleanup(); }
});

test('repo: recordScan allows a duplicate name from a card', async () => {
  try {
    await fresh();
    const a = await repo.createStudent({ name: 'أحمد علي' });
    const r = await repo.recordScan(`FAJR1|ABCDEF|${a.name}`);
    assertEqual(r.status, 'created');
    assertEqual((await repo.listStudents()).length, 2);
  } finally { await cleanup(); }
});

test('repo: updateStudent without a real change is not an edit (no stamp, nothing queued)', async () => {
  try {
    await fresh();
    await repo.setSyncState({
      server: 'https://sync.example', group: 'G1', deviceId: 'dev-a', token: 't', role: 'main', deviceName: 'هاتف',
      dataKey: new Uint8Array(32).fill(7), lastSeq: 0, lastPushAt: null, lastPullAt: null, lastError: null, sessionPulledAfter: 0,
    });
    const st = await repo.createStudent({ name: 'أحمد', halaqa: 'النور', parentPhone: '050', photo: photoBlob(), registeredOn: '2026-01-01' });
    await repo.ackOutbox(await repo.listOutbox());
    const same = await repo.updateStudent(st.id, { name: ' أحمد ', halaqa: 'النور', parentPhone: '050', birthDate: '', registeredOn: '2026-01-01', photo: photoBlob() });
    assertEqual(same.updatedAt, st.updatedAt);
    assertEqual(same.photoAt, st.photoAt);
    assertEqual((await repo.listOutbox()).length, 0);
    const diff = new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 254])], { type: 'image/jpeg' });
    const p = await repo.updateStudent(st.id, { photo: diff });
    assert(p.photoAt > st.photoAt, 'different bytes of the same size is a change');
    assert((await repo.listOutbox()).length > 0, 'queued');
    await repo.ackOutbox(await repo.listOutbox());
    const c = await repo.updateStudent(st.id, { halaqa: 'الهدى' });
    assert(c.updatedAt > p.updatedAt, 'a real change stamps');
    assertEqual(c.photoAt, p.photoAt);
    assertEqual((await repo.listOutbox()).length, 1);
  } finally { await cleanup(); }
});
