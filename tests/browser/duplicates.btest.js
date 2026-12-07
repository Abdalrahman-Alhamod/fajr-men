// Duplicate names (spec §5.5): merging two students, alias redirects on scan, the notice and resolve dialog.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { openDb, req, withTx } from '../../js/data/db.js';
import { render as renderStudents } from '../../js/views/students.js';
import { setResolveGate } from '../../js/ui/sync-gate.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { closeAllModals } from '../../js/ui/dom.js';
import { todayYmd, addDays } from '../../js/core/dates.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const NAME = 'أحمد علي';
const openModal = () => document.querySelector('.modal-overlay:not(.is-leaving) .modal');

async function withDb(fn) {
  const name = 'dup-test-' + crypto.randomUUID();
  await repo.initRepo(name);
  const root = document.createElement('div');
  document.body.append(root);
  try { await fn(root, name); } finally {
    closeAllModals();
    for (const f of takeCleanups().reverse()) await f();
    root.remove();
    setResolveGate(null);
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
}

// Writes attendance records directly (fixed times), bypassing the "today only" rule of markPresent.
async function putRecords(dbName, recs) {
  repo.closeRepo();
  const d = await openDb(dbName);
  await withTx(d, ['attendance'], 'readwrite', async (t) => {
    for (const r of recs) {
      await req(t.objectStore('attendance').put({
        id: `${r.studentId}_${r.date}`, method: 'scan', deviceId: 'x', createdAt: 1, updatedAt: 1, deleted: false, ...r,
      }));
    }
  });
  d.close();
  await repo.initRepo(dbName);
}

/** Two live students with the same name: `a` (local, older) and `b` (a card printed elsewhere, newer). */
async function pair() {
  const a = await repo.createStudent({ name: NAME, registeredOn: addDays(todayYmd(), -10) });
  await tick(5);
  const r = await repo.recordScan(`FAJR1|BCDEFG|احمد علي`);
  return { a, b: r.student };
}

test('mergeStudents: survivor is the older; the other becomes a merged tombstone; fields fill in', async () => {
  await withDb(async () => {
    const { a, b } = await pair();
    await repo.updateStudent(b.id, { parentPhone: '0500000000', halaqa: 'النور' });
    const { survivor, merged } = await repo.mergeStudents(b.id, a.id);
    assertEqual(survivor.id, a.id);
    assertEqual(survivor.aliases, [b.id]);
    assertEqual([survivor.parentPhone, survivor.halaqa], ['0500000000', 'النور']);
    assertEqual(survivor.registeredOn, a.registeredOn, 'earliest registeredOn');
    assertEqual([merged.id, merged.deleted, merged.mergedInto], [b.id, true, a.id]);
    assertEqual((await repo.listStudents()).map((s) => s.id), [a.id]);
    assertEqual(await repo.resolveStudentId(b.id), a.id);
    assertEqual(await repo.resolveStudentId(a.id), a.id);
    assertEqual(await repo.resolveStudentId('ZZZZZZ'), null);
  });
});

test('mergeStudents: a scan of either card records the survivor; the merged tombstone is not revived', async () => {
  await withDb(async () => {
    const { a, b } = await pair();
    await repo.mergeStudents(a.id, b.id);
    const tomorrow = new Date(Date.now() + 86400000);
    const r1 = await repo.recordScan(`FAJR1|${b.id}|${NAME}`, tomorrow);
    assertEqual(r1.student.id, a.id, 'redirected to the survivor');
    assertEqual(r1.status, 'added');
    const gone = await repo.getStudent(b.id, { includeDeleted: true });
    assertEqual([gone.deleted, gone.mergedInto], [true, a.id], 'not revived');
    const r2 = await repo.recordScan(`FAJR1|${a.id}|${NAME}`, tomorrow);
    assertEqual([r2.status, r2.student.id], ['already', a.id]);
    assertEqual((await repo.listStudents()).length, 1);
    const att = await repo.listAttendance();
    assert(att.every((x) => x.studentId === a.id), 'all live records on the survivor');
  });
});

test('mergeStudents: dates both attended become one record with the earlier time; the rest move', async () => {
  await withDb(async (_root, dbName) => {
    const { a, b } = await pair();
    const d1 = addDays(todayYmd(), -3), d2 = addDays(todayYmd(), -2), d3 = addDays(todayYmd(), -1);
    await putRecords(dbName, [
      { studentId: a.id, date: d1, time: '05:10' },
      { studentId: b.id, date: d1, time: '05:02' },
      { studentId: b.id, date: d2, time: '05:20' },
      { studentId: a.id, date: d3, time: '' },
      { studentId: b.id, date: d3, time: '05:30' },
    ]);
    await repo.listAttendance(); // fill the cache: the merge must keep it right
    await repo.mergeStudents(a.id, b.id);
    const live = (await repo.listAttendance()).filter((r) => !r.deleted);
    const byDate = Object.fromEntries(live.map((r) => [r.date, r]));
    assertEqual(live.length, 3 + 1, 'd1, d2, d3 + today from the scan');
    assert(live.every((r) => r.studentId === a.id), 'all on the survivor');
    assertEqual(byDate[d1].time, '05:02', 'earlier time kept');
    assertEqual(byDate[d2].time, '05:20', 'moved');
    assertEqual(byDate[d3].time, '05:30', 'non-empty time kept');
    const dead = (await repo.listAttendance({ includeDeleted: true })).filter((r) => r.studentId === b.id);
    assert(dead.length === 4 && dead.every((r) => r.deleted), 'old records are tombstones');
  });
});

test('mergeStudents: backup → restore keeps aliases and mergedInto', async () => {
  await withDb(async () => {
    const { a, b } = await pair();
    await repo.mergeStudents(a.id, b.id);
    const file = JSON.parse(JSON.stringify(await repo.exportBackup()));
    await repo.importBackup(file, 'replace');
    assertEqual((await repo.getStudent(a.id)).aliases, [b.id]);
    assertEqual((await repo.getStudent(b.id, { includeDeleted: true })).mergedInto, a.id);
    const r = await repo.recordScan(`FAJR1|${b.id}|${NAME}`, new Date(Date.now() + 86400000));
    assertEqual(r.student.id, a.id);
  });
});

test('mergeStudents: aliases chain (A←B, then A←C keeps B); refuses self and unknown', async () => {
  await withDb(async () => {
    const { a, b } = await pair();
    await repo.mergeStudents(a.id, b.id);
    const c = (await repo.recordScan(`FAJR1|CDEFGH|${NAME}`)).student;
    const { survivor } = await repo.mergeStudents(c.id, a.id);
    assertEqual(survivor.aliases, [b.id, c.id].sort());
    let err = null;
    try { await repo.mergeStudents(a.id, a.id); } catch (e) { err = e; }
    assert(err, 'self merge refused');
    err = null;
    try { await repo.mergeStudents(a.id, b.id); } catch (e) { err = e; }
    assert(err, 'merged tombstone refused');
  });
});

async function view(root) {
  for (const f of takeCleanups().reverse()) await f();
  root.replaceChildren();
  await renderStudents(root, {});
  await tick(20);
  return root;
}

test('students list: notice «طالبان بالاسم نفسه» only with duplicates; «دمج» merges and the notice goes', async () => {
  await withDb(async (root) => {
    const a = await repo.createStudent({ name: NAME });
    await view(root);
    assert(!root.querySelector('[data-duplicates]'), 'no notice without duplicates');
    await tick(5);
    await repo.recordScan(`FAJR1|BCDEFG|${NAME}`);
    await view(root);
    const notice = root.querySelector('[data-duplicates]');
    assert(notice && notice.textContent.includes('طالبان بالاسم نفسه: هل هما الشخص نفسه؟'), 'notice text');
    notice.querySelector('[data-action="resolve-duplicates"]').click();
    await tick(30);
    const dlg = openModal();
    assert(dlg, 'resolve dialog');
    assertEqual(dlg.querySelectorAll('.dup-side').length, 2, 'both students side by side');
    dlg.querySelector('[data-action="merge"]').click();
    for (let i = 0; i < 50 && root.querySelector('[data-duplicates]'); i++) await tick(20);
    assert(!root.querySelector('[data-duplicates]'), 'notice gone after the merge');
    assertEqual((await repo.listStudents()).map((s) => s.id), [a.id]);
  });
});

test('resolve dialog: «مختلفان» opens the rename form of the newer student; the rename must pass the rule', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: NAME });
    await tick(5);
    const b = (await repo.recordScan(`FAJR1|BCDEFG|${NAME}`)).student;
    await view(root);
    const before = location.hash;
    root.querySelector('[data-action="resolve-duplicates"]').click();
    await tick(30);
    openModal().querySelector('[data-action="different"]').click();
    await tick(30);
    assertEqual(location.hash, `#/student/${b.id}/edit?rename=1`);
    history.replaceState(null, '', before || location.pathname);
    let err = null;
    try { await repo.updateStudent(b.id, { name: 'أحمد  علي' }); } catch (e) { err = e; }
    assertEqual(err?.message, 'يوجد طالب بهذا الاسم — اكتب الاسم الثلاثي');
    await repo.updateStudent(b.id, { name: 'أحمد علي حسن' });
    await view(root);
    assert(!root.querySelector('[data-duplicates]'), 'resolved by renaming');
  });
});

test('resolve dialog: without the right to resolve, it shows «بانتظار قرار الجهاز الرئيسي» and no actions', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: NAME });
    await tick(5);
    await repo.recordScan(`FAJR1|BCDEFG|${NAME}`);
    setResolveGate(() => false);
    await view(root);
    root.querySelector('[data-action="resolve-duplicates"]').click();
    await tick(30);
    const dlg = openModal();
    assert(dlg.textContent.includes('بانتظار قرار الجهاز الرئيسي'), 'waiting note');
    assert(!dlg.querySelector('[data-action="merge"]') && !dlg.querySelector('[data-action="different"]'), 'no actions');
  });
});
