// Students list sort order (spec Part 1): the select, its saved choice, the «آخر تعديل» sub-line, combining with
// the search and the halaqa filter; and that saving the edit form untouched is not an edit.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { openDb, req, withTx } from '../../js/data/db.js';
import { render as renderStudents } from '../../js/views/students.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { closeAllModals } from '../../js/ui/dom.js';
import { todayYmd, addDays } from '../../js/core/dates.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function withDb(fn) {
  const name = 'sort-test-' + crypto.randomUUID();
  await repo.initRepo(name);
  const root = document.createElement('div');
  document.body.append(root);
  try { await fn(root, name); } finally {
    closeAllModals();
    for (const f of takeCleanups().reverse()) await f();
    document.querySelectorAll('.fab').forEach((f) => f.remove());
    root.remove();
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
}

async function view(root) {
  for (const f of takeCleanups().reverse()) await f();
  document.querySelectorAll('.fab').forEach((f) => f.remove());
  root.replaceChildren();
  await renderStudents(root);
  await tick(20);
}

async function putRecords(dbName, recs) {
  repo.closeRepo();
  const d = await openDb(dbName);
  await withTx(d, ['attendance'], 'readwrite', async (t) => {
    for (const r of recs) {
      await req(t.objectStore('attendance').put({
        id: `${r.studentId}_${r.date}`, method: 'scan', deviceId: 'x', createdAt: 1, updatedAt: 1, deleted: false, time: '05:10', ...r,
      }));
    }
  });
  d.close();
  await repo.initRepo(dbName);
}

const photoBlob = () => new Promise((r) => {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const x = c.getContext('2d'); x.fillStyle = '#7FA7C9'; x.fillRect(0, 0, 32, 32);
  c.toBlob(r, 'image/jpeg', 0.9);
});

const titles = (root) => [...root.querySelectorAll('.student-row .list-title')].map((e) => e.textContent);
const pick = async (root, v) => {
  root.querySelector('details.students-tools').open = true; // the sort lives in the «أدوات» menu
  const sel = root.querySelector('select[data-sort]');
  sel.value = v;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  await tick(30);
};

test('sort select: five options in the spec order, labelled «ترتيب», default الاسم', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'بدر' });
    await view(root);
    const sel = root.querySelector('select[data-sort]');
    assert(sel, 'select exists');
    assertEqual(sel.getAttribute('aria-label'), 'ترتيب');
    assertEqual([...sel.options].map((o) => [o.value, o.textContent]), [
      ['name', 'الاسم'], ['added', 'الأحدث إضافة'], ['edited', 'آخر تعديل'], ['most', 'الأكثر حضوراً'], ['least', 'الأقل حضوراً'],
    ]);
    assertEqual(sel.value, 'name');
    assert(!root.querySelector('.sort-edited'), 'no edit item outside «آخر تعديل»');
  });
});

test('sort select: most/least reorder by this month; the choice is saved and restored', async () => {
  await withDb(async (root, dbName) => {
    await repo.createStudent({ name: 'أ' });
    await repo.createStudent({ name: 'ب' });
    const c = await repo.createStudent({ name: 'ج' });
    await putRecords(dbName, [{ studentId: c.id, date: todayYmd() }]); // only today: never before the month's first day
    await view(root);
    assertEqual(titles(root), ['أ', 'ب', 'ج']);
    await pick(root, 'most');
    assertEqual(titles(root), ['ج', 'أ', 'ب']);
    await pick(root, 'least');
    assertEqual(titles(root), ['أ', 'ب', 'ج']);
    await pick(root, 'most');
    assertEqual((await repo.getSettings()).studentsSort, 'most');
    await view(root); // leave and come back
    assertEqual(root.querySelector('select[data-sort]').value, 'most');
    assertEqual(titles(root), ['ج', 'أ', 'ب']);
    await repo.saveSettings({ studentsSort: 'bogus' });
    await view(root);
    assertEqual(root.querySelector('select[data-sort]').value, 'name');
  });
});

test('sort select: «آخر تعديل» shows «تغيّرت الصورة» or «عُدّل» with the time ago, only in that order', async () => {
  await withDb(async (root) => {
    const a = await repo.createStudent({ name: 'أ' });
    const b = await repo.createStudent({ name: 'ب' });
    await tick(5);
    await repo.updateStudent(a.id, { halaqa: 'النور' });
    await tick(5);
    await repo.updateStudent(b.id, { photo: await photoBlob() });
    await view(root);
    await pick(root, 'edited');
    assertEqual(titles(root), ['ب', 'أ']);
    const sub = (i) => root.querySelectorAll('.student-row')[i].querySelector('.sort-edited')?.textContent;
    assert(/^تغيّرت الصورة /.test(sub(0)), 'photo change: ' + sub(0));
    assert(/^عُدّل /.test(sub(1)), 'edit: ' + sub(1));
    assert(!sub(1).includes('·'), 'no dot between the verb and the time');
    await pick(root, 'name');
    assert(!root.querySelector('.sort-edited'), 'gone in other orders');
  });
});

test('sort select: combines with the search and the halaqa filter', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'سعد أول', halaqa: 'النور' });
    await tick(5);
    await repo.createStudent({ name: 'سعد ثان', halaqa: 'الهدى' });
    await tick(5);
    await repo.createStudent({ name: 'سعد ثالث', halaqa: 'النور' });
    await tick(5);
    await repo.createStudent({ name: 'خالد', halaqa: 'النور' });
    await view(root);
    try {
    await pick(root, 'added');
    assertEqual(titles(root), ['خالد', 'سعد ثالث', 'سعد ثان', 'سعد أول']);
    const q = root.querySelector('input[type="search"]');
    q.value = 'سعد';
    q.dispatchEvent(new Event('input', { bubbles: true }));
    await tick(250);
    assertEqual(titles(root), ['سعد ثالث', 'سعد ثان', 'سعد أول']);
    const hs = root.querySelector('select.halaqa-filter');
    hs.value = 'النور';
    hs.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(30);
    assertEqual(titles(root), ['سعد ثالث', 'سعد أول']);
    await pick(root, 'name');
    assertEqual(titles(root), ['سعد ثالث', 'سعد أول'].sort((x, y) => x.localeCompare(y, 'ar')));
    } finally {
      // the list keeps its search/halaqa in module state: leave it clear for the next test
      const q2 = root.querySelector('input[type="search"]'), h2 = root.querySelector('select.halaqa-filter');
      if (q2) { q2.value = ''; q2.dispatchEvent(new Event('input', { bubbles: true })); }
      if (h2) { h2.value = '\u0000all'; h2.dispatchEvent(new Event('change', { bubbles: true })); }
      await tick(250);
    }
  });
});

test('edit form: saving an existing student with a photo untouched changes neither updatedAt nor photoAt; a new halaqa stamps', async () => {
  const prevUnsupported = window.fajrUnsupported;
  window.fajrUnsupported = true; // importing the form pulls in app.js: do not boot the app inside the test page
  let renderForm;
  try { ({ render: renderForm } = await import('../../js/views/student-form.js')); } finally { window.fajrUnsupported = prevUnsupported; }
  await withDb(async (root) => {
    const s0 = await repo.createStudent({ name: 'طالب', halaqa: 'النور', photo: await photoBlob() });
    await tick(5);
    const s = await repo.getStudent(s0.id);
    assert(s.photoAt != null && s.photo instanceof Blob, 'seeded with a photo');
    await renderForm(root, { id: s.id });
    await tick(20);
    const form = root.querySelector('form.student-form');
    form.requestSubmit();
    await tick(150);
    const same = await repo.getStudent(s.id);
    assertEqual([same.updatedAt, same.photoAt], [s.updatedAt, s.photoAt]);

    root.replaceChildren();
    await renderForm(root, { id: s.id });
    await tick(20);
    const halaqa = root.querySelector('input[list]'); // the halaqa field is the form's only input with a suggestions list
    assertEqual(halaqa.value, 'النور');
    halaqa.value = 'الهدى';
    halaqa.dispatchEvent(new Event('input', { bubbles: true }));
    root.querySelector('form.student-form').requestSubmit();
    await tick(150);
    const changed = await repo.getStudent(s.id);
    assertEqual(changed.halaqa, 'الهدى');
    assert(changed.updatedAt > s.updatedAt, 'updatedAt stamped');
    assertEqual(changed.photoAt, s.photoAt);
  });
});
