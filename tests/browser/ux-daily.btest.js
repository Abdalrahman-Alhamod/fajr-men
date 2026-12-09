// Daily-first screens (1.7.0, spec "Dawn and daily cleanup"): the nav ordered by use (a «ماسح» gets three tabs and
// follows a role change at once), no backup reminder on the scan screen or on a «ماسح», the «المزيد» row on اليوم,
// the back-dated link under the manual picker list, and «حذف» as a small text button under the student tiles.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { render as renderToday } from '../../js/views/today.js';
import { render as renderScan, _resetScanGate } from '../../js/views/scan.js';
import { createBackupBanner } from '../../js/ui/backup-banner.js';
import { setSyncRole } from '../../js/ui/sync-gate.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { closeAllModals } from '../../js/ui/dom.js';
import { todayYmd, addDays } from '../../js/core/dates.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what = 'condition', ms = 4000) {
  const t0 = performance.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (performance.now() - t0 > ms) throw new Error('timed out waiting for ' + what);
    await sleep(20);
  }
}

// The student page imports app.js: never boot the app inside the test page.
async function importBooting(path) {
  const prev = window.fajrUnsupported;
  window.fajrUnsupported = true;
  try { return await import(path); } finally { window.fajrUnsupported = prev; }
}

async function withDb(fn) {
  const name = 'ux-daily-' + crypto.randomUUID();
  await repo.initRepo(name);
  _resetScanGate();
  const root = document.createElement('div');
  document.body.append(root);
  try { await fn(root); } finally {
    closeAllModals();
    await sleep(220);
    for (const f of takeCleanups().reverse()) await f();
    root.remove();
    setSyncRole(null);
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
}

function loadFrame(src) {
  return new Promise((resolve) => {
    const f = document.createElement('iframe');
    f.style.cssText = 'width:390px;height:844px;border:0;position:absolute;left:-9999px';
    f.onload = () => resolve(f);
    f.src = src;
    document.body.append(f);
  });
}
const navIds = (d) => [...d.querySelectorAll('#nav-items .nav-item:not(.nav-extra)')].map((a) => a.dataset.nav);
const extraIds = (d) => [...d.querySelectorAll('#nav-items .nav-extra')].map((a) => a.dataset.nav);

// ---------- nav ----------

test('ux (nav): المسح · اليوم · الطلاب · الشرف · التقارير; a «ماسح» gets three tabs, redrawn on a role change', async () => {
  const f = await loadFrame('/index.html#/today');
  try {
    const w = f.contentWindow, d = f.contentDocument;
    await until(() => d.querySelector('#view .today-page'), 'today');
    assertEqual(navIds(d), ['scan', 'today', 'students', 'honor', 'reports']);
    assertEqual(extraIds(d), ['cards', 'settings'], 'desktop extras kept');
    const gate = await w.eval("import('/js/ui/sync-gate.js')");
    gate.setSyncRole('scanner');
    await until(() => navIds(d).length === 3, 'scanner nav');
    assertEqual(navIds(d), ['scan', 'today', 'students']);
    assertEqual(extraIds(d), ['cards', 'settings'], 'desktop extras kept for a scanner');
    assertEqual(d.querySelector('.nav-item.is-active')?.dataset.nav, 'today', 'the active tab survives the redraw');
    // Three tabs fill the bar (auto columns), not three fifths of it.
    const bar = d.getElementById('nav-items').getBoundingClientRect();
    const tabs = [...d.querySelectorAll('#nav-items .nav-item:not(.nav-extra)')].map((a) => a.getBoundingClientRect().width);
    assert(Math.abs(tabs.reduce((a, b) => a + b, 0) - bar.width) < 12, `tabs fill the bar (${tabs.join(',')} of ${bar.width})`);
    gate.setSyncRole('member');
    await until(() => navIds(d).length === 5, 'member nav');
    assertEqual(navIds(d), ['scan', 'today', 'students', 'honor', 'reports']);
    gate.setSyncRole(null);
  } finally {
    f.remove();
  }
});

// ---------- backup reminder ----------

test('ux (banner): setSuppressed hides a due reminder and showing it again needs no new check', async () => {
  await withDb(async () => {
    const s = await repo.createStudent({ name: 'سالم' });
    await repo.markPresent(s.id, todayYmd(), 'manual');
    const b = createBackupBanner();
    b.setSuppressed(true);
    await b.check();
    assert(b.el.hidden, 'suppressed: hidden although due');
    b.setSuppressed(false);
    await until(() => !b.el.hidden, 'shown once no longer suppressed');
    b.setSuppressed(true);
    assert(b.el.hidden, 'hidden at once when suppressed');
  });
});

test('ux (banner): the app hides the reminder on #/scan and on a «ماسح», shows it on اليوم when due', async () => {
  // The frame's database has no students: with «تجهيز البرنامج» dismissed the launch stays on the scan screen.
  await repo.initRepo('fajr-attendance');
  try { await repo.saveSettings({ setupDismissed: true }); } finally { repo.closeRepo(); }
  const f = await loadFrame('/index.html#/scan');
  let frameRepo = null, sid = null;
  try {
    const w = f.contentWindow, d = f.contentDocument;
    await until(() => d.querySelector('#view [data-manual]'), 'scan view');
    frameRepo = await w.eval("import('/js/data/repo.js')");
    const prevBackup = (await frameRepo.getSettings()).lastBackupAt;
    assert(!Number.isFinite(prevBackup) || prevBackup === null, 'the frame database has no backup');
    const s = await frameRepo.createStudent({ name: 'اختبار التذكير' });
    sid = s.id;
    await frameRepo.markPresent(s.id, todayYmd(), 'manual');
    w.dispatchEvent(new w.CustomEvent('fajr:data'));
    const banner = () => d.getElementById('backup-banner');
    await sleep(300);
    assert(banner().hidden, 'hidden on the scan screen');
    w.location.hash = '#/today';
    await until(() => !banner().hidden, 'shown on اليوم');
    w.location.hash = '#/scan';
    await until(() => banner().hidden, 'hidden again on the scan screen');
    w.location.hash = '#/students';
    await until(() => !banner().hidden, 'shown on الطلاب');
    const gate = await w.eval("import('/js/ui/sync-gate.js')");
    gate.setSyncRole('scanner');
    await until(() => banner().hidden, 'hidden on a scanner');
    w.location.hash = '#/today';
    await sleep(300);
    assert(banner().hidden, 'a scanner never sees it');
    gate.setSyncRole(null);
    await until(() => !banner().hidden, 'back once the device is not a scanner');
  } finally {
    if (frameRepo && sid) await frameRepo.deleteStudent(sid);
    if (frameRepo) await frameRepo.saveSettings({ setupDismissed: false });
    f.remove();
  }
});

// ---------- today: «المزيد» ----------

test('ux (today): the «المزيد» row links to لوحة الشرف and التقارير, for every role', async () => {
  for (const role of [null, 'scanner']) {
    await withDb(async (root) => {
      setSyncRole(role);
      await repo.createStudent({ name: 'سالم' });
      await renderToday(root, {});
      const row = root.querySelector('[data-more]');
      assert(row, `role ${role}: the row`);
      assert(row.textContent.includes('المزيد'), 'titled «المزيد»');
      const links = [...row.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.textContent.trim()]);
      assertEqual(links, [['#/honor', 'لوحة الشرف'], ['#/reports', 'التقارير']], `role ${role}: links`);
      assertEqual(root.querySelector('.today-page').lastElementChild, row, 'at the bottom of the page');
    });
  }
});

// ---------- scan: manual picker ----------

test('ux (scan): «تسجيل لتاريخ سابق» sits under the list, beside «إغلاق», as a ghost link', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'مصطفى' });
    await renderScan(root, {});
    root.querySelector('[data-manual]').click();
    const dlg = await until(() => document.querySelector('.modal-overlay:not(.is-leaving) .modal'), 'picker');
    const past = dlg.querySelector('[data-past-link]');
    assert(past, 'the link');
    assertEqual(past.textContent.trim(), 'تسجيل لتاريخ سابق');
    assertEqual(past.getAttribute('href'), `#/today?date=${addDays(todayYmd(), -1)}&focus=date`);
    assert(past.classList.contains('btn-ghost'), 'a ghost link');
    const list = dlg.querySelector('.picker-list');
    assert(list.compareDocumentPosition(past) & Node.DOCUMENT_POSITION_FOLLOWING, 'after the list');
    const actions = dlg.querySelector('.modal-actions');
    assert(actions.contains(past), 'in the actions row');
    assert([...actions.querySelectorAll('button')].some((b) => b.textContent === 'إغلاق'), 'beside «إغلاق»');
    assertEqual(dlg.querySelectorAll('[data-past-link]').length, 1, 'only there, not above the search any more');
  });
});

// ---------- student page: «حذف» ----------

test('ux (student page): tiles are تعديل · بطاقة QR · Excel; «حذف» is a text button under them and still deletes', async () => {
  const { render } = await importBooting('../../js/views/student-detail.js');
  const hash = location.hash;
  await withDb(async (root) => {
    const s = await repo.createStudent({ name: 'سالم' });
    await render(root, { id: s.id });
    const grid = root.querySelector('.action-grid');
    assertEqual(grid.children.length, 3, 'three tiles');
    assert(!grid.querySelector('.action-danger'), 'no delete tile');
    const del = root.querySelector('[data-action="student-delete"]');
    assert(del, 'the delete button');
    assert(del.classList.contains('action-danger'), 'keeps the selector the e2e scripts click');
    assert(!del.classList.contains('action-tile'), 'not a tile');
    assertEqual(del.textContent.trim(), 'حذف');
    assert(grid.compareDocumentPosition(del) & Node.DOCUMENT_POSITION_FOLLOWING, 'under the tiles');
    del.click();
    const confirm = await until(() => document.querySelector('.modal-overlay:not(.is-leaving) .modal [data-action="confirm"]'), 'confirm');
    confirm.click();
    for (let i = 0; i < 40 && (await repo.listStudents()).length; i++) await sleep(25);
    assertEqual((await repo.listStudents()).length, 0, 'deleted');
  });
  history.replaceState(null, '', location.pathname + location.search + hash);
});
