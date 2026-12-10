import { APP_VERSION } from '../../js/version.js';
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { backupNow } from '../../js/ui/backup-flow.js';
import { render as renderSettings, restoreErrorText, mergeStatsText, mergeRemovalMessage } from '../../js/views/settings.js';
import { createBackupBanner, TEXT_NEVER, TEXT_STALE } from '../../js/ui/backup-banner.js';
import { shareOrDownload } from '../../js/ui/share.js';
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

async function seed() {
  const today = todayYmd();
  const reg = addDays(today, -10);
  const a = await repo.createStudent({ name: 'عبدالله', halaqa: 'حلقة أ', registeredOn: reg });
  const b = await repo.createStudent({ name: 'أحمد', halaqa: 'حلقة ب', registeredOn: reg });
  await repo.markPresent(a.id, addDays(today, -1), 'manual');
  await repo.markPresent(a.id, today, 'manual');
  await repo.markPresent(b.id, today, 'manual');
  return { a, b };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, what = 'condition', timeout = 4000) {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error('timed out waiting for ' + what);
    await sleep(20);
  }
}

/** Stub navigator.canShare/share and anchor downloads; collects downloaded blobs. */
function stubShare({ share = null } = {}) {
  const saved = { canShare: navigator.canShare, share: navigator.share };
  const origClick = HTMLAnchorElement.prototype.click;
  const downloads = [];
  HTMLAnchorElement.prototype.click = function () { downloads.push({ name: this.download, href: this.href }); };
  Object.defineProperty(navigator, 'canShare', { value: () => !!share, configurable: true });
  Object.defineProperty(navigator, 'share', { value: share || (() => Promise.reject(new Error('no'))), configurable: true });
  return {
    downloads,
    async lastJson() { return (await fetch(downloads[downloads.length - 1].href)).json(); },
    restore() {
      HTMLAnchorElement.prototype.click = origClick;
      for (const k of ['canShare', 'share']) {
        if (saved[k]) Object.defineProperty(navigator, k, { value: saved[k], configurable: true });
        else delete navigator[k];
      }
    },
  };
}

const topModal = () => [...document.querySelectorAll('.modal-overlay:not(.is-leaving) .modal')].pop();
async function clickModal(action) {
  const btn = await waitFor(() => topModal()?.querySelector(`[data-action="${action}"]`), `modal action ${action}`);
  await waitFor(() => !btn.disabled, `${action} enabled`);
  btn.click();
  await sleep(10);
}
async function typeInModal(text) {
  const input = await waitFor(() => topModal()?.querySelector('input'), 'modal input');
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
/**
 * Choose a restore file the way a user can: once «استعادة» is enabled again. The previous data operation shows
 * its toast before it redraws the page and ends; a file chosen in between is ignored (one operation at a time).
 */
async function chooseFile(root, file) {
  await waitFor(() => { const b = root.querySelector('[data-act="restore"]'); return b && !b.disabled; }, 'restore button enabled');
  const input = root.querySelector('input[data-file="restore"]');
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
const lastToast = () => document.querySelector('#toasts .toast:last-child .toast-text')?.textContent || '';
function closeModals() { for (const o of document.querySelectorAll('.modal-overlay')) o.remove(); }

async function mountSettings() {
  const root = document.createElement('div');
  document.body.append(root);
  await renderSettings(root);
  return root;
}

// ---------------------------------------------------------------- data rule (Step 1)

test('settings: export → reset → merge keeps attendance empty; replace restores it', async () => {
  try {
    await fresh();
    await seed();
    const exported = await repo.exportBackup();
    await sleep(5); // resetAt must be strictly later than the records' createdAt (same-ms ties are kept)
    await repo.resetAttendance();
    assertEqual((await repo.listAttendance()).length, 0);
    await repo.importBackup(JSON.parse(JSON.stringify(exported)), 'merge');
    assertEqual((await repo.listAttendance()).length, 0, 'merge after reset');
    assertEqual((await repo.listStudents()).length, 2);
    await repo.importBackup(JSON.parse(JSON.stringify(exported)), 'replace');
    assertEqual((await repo.listAttendance()).length, 3, 'replace');
  } finally { await cleanup(); }
});

test('settings: previewMerge counts what a merge would remove, without writing; merge fills an empty mosque name', async () => {
  try {
    await fresh();
    const { a } = await seed();
    const file = await repo.exportBackup();
    file.settings.mosqueName = 'مسجد الملف';
    const tomb = file.students.find((x) => x.id === a.id);
    Object.assign(tomb, { deleted: true, updatedAt: Date.now() + 1000 });
    const p = await repo.previewMerge(JSON.parse(JSON.stringify(file)));
    assertEqual([p.studentsRemoved, p.attendanceRemoved], [1, 2]);
    assertEqual((await repo.listStudents()).length, 2, 'preview writes nothing');
    await repo.importBackup(JSON.parse(JSON.stringify(file)), 'merge');
    assertEqual((await repo.getSettings()).mosqueName, 'مسجد الملف', 'empty local name filled from file');
    await repo.saveSettings({ mosqueName: 'مسجدي' });
    await repo.importBackup(JSON.parse(JSON.stringify(file)), 'merge');
    assertEqual((await repo.getSettings()).mosqueName, 'مسجدي', 'local name wins');
  } finally { await cleanup(); }
});

test('settings UI: a merge that would remove data shows counts and makes a safeguard backup first', async () => {
  const s = stubShare();
  let root;
  try {
    await fresh();
    const { a } = await seed();
    const file = await repo.exportBackup();
    Object.assign(file.students.find((x) => x.id === a.id), { deleted: true, updatedAt: Date.now() + 1000 });
    root = await mountSettings();
    await chooseFile(root, new File([JSON.stringify(file)], 'f.json', { type: 'application/json' }));
    await waitFor(() => topModal()?.textContent.includes('سيحذف بعض البيانات الحالية'), 'merge option warns');
    await clickModal('merge');
    await waitFor(() => topModal()?.textContent.includes(mergeRemovalMessage({ studentsRemoved: 1, attendanceRemoved: 2 })), 'counts in confirm');
    await clickModal('confirm');
    await waitFor(() => s.downloads.length === 1, 'safeguard backup before merge');
    await clickModal('yes');
    await waitFor(() => lastToast().startsWith('تم الدمج'), 'merge toast');
    assertEqual((await repo.listStudents()).length, 1);
  } finally { s.restore(); root?.remove(); closeModals(); await cleanup(); }
});

test('settings: merge removal message', () => {
  assertEqual(mergeRemovalMessage({ studentsRemoved: 1, attendanceRemoved: 2 }),
    'في الملف حذف أو تصفير أحدث مما على هذا الجهاز، فسيُحذف منه طالب واحد وسجلا حضور. ستُحفظ نسخة احتياطية من بياناتك الحالية أولاً.');
});

// ---------------------------------------------------------------- backupNow

test('backupNow: download → returns "downloaded" and stamps lastBackupAt', async () => {
  const s = stubShare();
  try {
    await fresh();
    await seed();
    const before = Date.now();
    assertEqual(await backupNow(), 'downloaded');
    assertEqual(s.downloads.length, 1);
    assert(/^fajr-backup-\d{4}-\d{2}-\d{2}-\d{4}\.json$/.test(s.downloads[0].name), s.downloads[0].name);
    const obj = await s.lastJson();
    assertEqual(obj.app, 'fajr-attendance');
    assertEqual(obj.attendance.length, 3);
    const st = await repo.getSettings();
    assert(st.lastBackupAt >= before, 'lastBackupAt set');
  } finally { s.restore(); await cleanup(); }
});

test('backupNow: cancelled share sheet → returns false, lastBackupAt untouched', async () => {
  const s = stubShare({ share: () => Promise.reject(new DOMException('x', 'AbortError')) });
  try {
    await fresh();
    await seed();
    assertEqual(await backupNow(), false);
    assertEqual(s.downloads.length, 0);
    assertEqual((await repo.getSettings()).lastBackupAt, null);
  } finally { s.restore(); await cleanup(); }
});

// ---------------------------------------------------------------- UI flows

test('settings UI: sections render with halaqa counts and version', async () => {
  let root;
  try {
    await fresh();
    await seed();
    root = await mountSettings();
    const text = root.textContent;
    for (const t of ['عام', 'التقويم', 'الحلقات', 'البيانات', 'معلومات', 'تثبيت التطبيق', APP_VERSION, 'الصور', 'ساعة الوصول']) assert(text.includes(t), 'missing ' + t);
    const rows = [...root.querySelectorAll('[data-halaqa]')].map((r) => r.dataset.halaqa);
    assertEqual(rows, ['حلقة أ', 'حلقة ب']);
    assert(root.querySelector('a[href="#/install"]'), 'install link');
  } finally { root?.remove(); closeModals(); await cleanup(); }
});

test('settings UI: reset auto-backs-up, merge of that file keeps attendance empty, replace restores', async () => {
  const s = stubShare();
  let root;
  try {
    await fresh();
    await seed();
    root = await mountSettings();
    root.querySelector('[data-act="reset"]').click();
    await typeInModal('تصفير');
    await clickModal('confirm');
    await waitFor(() => s.downloads.length === 1, 'auto backup download');
    assert(topModal().textContent.includes(`هل تم حفظ ملف النسخة الاحتياطية (${s.downloads[0].name})؟`), 'saved? question');
    await clickModal('yes');
    for (let i = 0; i < 100 && (await repo.listAttendance()).length; i++) await sleep(20);
    assertEqual((await repo.listAttendance()).length, 0, 'reset');
    assert((await repo.getSettings()).lastBackupAt, 'auto backup stamps lastBackupAt');
    const file = new File([JSON.stringify(await s.lastJson())], 'b.json', { type: 'application/json' });

    // merge
    await chooseFile(root, file);
    await clickModal('merge');
    await waitFor(() => lastToast().startsWith('تم الدمج'), 'merge toast');
    assertEqual((await repo.listAttendance()).length, 0, 'merge keeps attendance empty');

    // replace (requires a second, danger confirmation)
    await chooseFile(root, file);
    await clickModal('replace');
    await clickModal('confirm');
    await waitFor(() => s.downloads.length === 2, 'safeguard backup before replace');
    await clickModal('yes');
    await waitFor(() => lastToast().startsWith('تمت الاستعادة'), 'replace toast');
    assertEqual((await repo.listAttendance()).length, 3, 'replace restores attendance');
  } finally { s.restore(); root?.remove(); closeModals(); await cleanup(); }
});

test('settings UI: reset is aborted when the auto backup is cancelled and the user declines', async () => {
  const s = stubShare({ share: () => Promise.reject(new DOMException('x', 'AbortError')) });
  let root;
  try {
    await fresh();
    await seed();
    root = await mountSettings();
    root.querySelector('[data-act="reset"]').click();
    await typeInModal('تصفير');
    await clickModal('confirm');
    await clickModal('cancel'); // "تعذّر حفظ نسخة احتياطية. هل تريد التصفير بدون نسخة؟"
    await sleep(100);
    assertEqual((await repo.listAttendance()).length, 3, 'nothing deleted');
  } finally { s.restore(); root?.remove(); closeModals(); await cleanup(); }
});

test('settings UI: corrupt and foreign files leave data untouched', async () => {
  let root;
  try {
    await fresh();
    await seed();
    root = await mountSettings();
    await chooseFile(root, new File(['{not json'], 'x.json', { type: 'application/json' }));
    await waitFor(() => lastToast() === 'الملف تالف', 'corrupt toast');
    await chooseFile(root, new File([JSON.stringify({ app: 'other' })], 'y.json', { type: 'application/json' }));
    await waitFor(() => lastToast() === 'الملف ليس نسخة احتياطية لهذا التطبيق', 'foreign toast');
    assert(!topModal(), 'no mode modal for invalid files');
    assertEqual((await repo.listAttendance()).length, 3);
    assertEqual((await repo.listStudents()).length, 2);
  } finally { root?.remove(); closeModals(); await cleanup(); }
});

test('settings UI: halaqa rename to an existing name asks to merge', async () => {
  let root;
  try {
    await fresh();
    await seed();
    root = await mountSettings();
    root.querySelector('[data-halaqa="حلقة ب"] [data-act="rename"]').click();
    await typeInModal('حلقة أ');
    await clickModal('save');
    await clickModal('confirm'); // merge the two halaqat
    await waitFor(() => root.querySelectorAll('[data-halaqa]').length === 1, 'merged list');
    const all = await repo.listStudents();
    assertEqual(all.map((x) => x.halaqa), ['حلقة أ', 'حلقة أ']);
  } finally { root?.remove(); closeModals(); await cleanup(); }
});

test('settings UI: theme and offset save immediately', async () => {
  let root;
  try {
    await fresh();
    root = await mountSettings();
    let event = null;
    const on = (e) => { event = e.detail; };
    window.addEventListener('fajr:settings', on);
    root.querySelector('[data-theme-pref="dark"]').click();
    await waitFor(() => event?.theme === 'dark', 'settings event');
    assertEqual((await repo.getSettings()).theme, 'dark');
    const warn = [...root.querySelectorAll('.field-warn')].find((n) => n.textContent.includes('تغيير التعديل يعيد حساب حدود الأشهر الهجرية السابقة'));
    assert(warn && warn.hidden, 'warning hidden before a change');
    root.querySelector('[data-offset="1"]').click();
    await waitFor(() => event?.hijriOffset === 1, 'offset event');
    assertEqual((await repo.getSettings()).hijriOffset, 1);
    assert(!warn.hidden, 'warning shown after the change');
    window.removeEventListener('fajr:settings', on);
  } finally { root?.remove(); closeModals(); await cleanup(); }
});

test('settings UI: declining the replace confirm leaves data untouched', async () => {
  const s = stubShare();
  let root;
  try {
    await fresh();
    await seed();
    const exported = await repo.exportBackup();
    await repo.createStudent({ name: 'جديد' });
    root = await mountSettings();
    await chooseFile(root, new File([JSON.stringify(exported)], 'b.json', { type: 'application/json' }));
    await clickModal('replace');
    const text = topModal().textContent;
    assert(text.includes('الآن على الجهاز') && text.includes('في الملف'), 'shows current vs file counts');
    await clickModal('cancel');
    await sleep(100);
    assertEqual((await repo.listStudents()).length, 3);
    assertEqual((await repo.listAttendance()).length, 3);
    assertEqual(s.downloads.length, 0, 'no backup taken when declined');
  } finally { s.restore(); root?.remove(); closeModals(); await cleanup(); }
});

test('settings UI: downloaded backup the user did not save → no reset unless confirmed again', async () => {
  const s = stubShare();
  let root;
  try {
    await fresh();
    await seed();
    root = await mountSettings();
    root.querySelector('[data-act="reset"]').click();
    await typeInModal('تصفير');
    await clickModal('confirm');
    await clickModal('no'); // file not saved
    await waitFor(() => topModal()?.textContent.includes('تعذّر حفظ نسخة احتياطية. هل تريد التصفير بدون نسخة؟'), 'second confirm');
    await clickModal('cancel');
    await sleep(100);
    assertEqual((await repo.listAttendance()).length, 3, 'nothing deleted');
    assertEqual((await repo.getSettings()).lastBackupAt, null, 'unsaved file is not a backup');

    await waitFor(() => !root.querySelector('[data-act="reset"]').disabled, 'buttons re-enabled');
    root.querySelector('[data-act="reset"]').click();
    await typeInModal('تصفير');
    await clickModal('confirm');
    await clickModal('no');
    await clickModal('confirm'); // reset without a backup
    for (let i = 0; i < 100 && (await repo.listAttendance()).length; i++) await sleep(20);
    assertEqual((await repo.listAttendance()).length, 0, 'reset after explicit second confirm');
  } finally { s.restore(); root?.remove(); closeModals(); await cleanup(); }
});

test('settings UI: reset with no attendance only explains', async () => {
  let root;
  try {
    await fresh();
    await repo.createStudent({ name: 'أحمد' });
    root = await mountSettings();
    root.querySelector('[data-act="reset"]').click();
    await waitFor(() => lastToast() === 'لا توجد سجلات حضور', 'toast');
    assert(!topModal(), 'no dialog');
  } finally { root?.remove(); closeModals(); await cleanup(); }
});

test('settings: restore error text and merge text', () => {
  assertEqual(restoreErrorText(new Error('DataError: key path')), 'تعذّرت الاستعادة');
  assertEqual(restoreErrorText(new Error('الملف تالف')), 'الملف تالف');
  assertEqual(mergeStatsText({ studentsAdded: 3, attendanceAdded: 12 }), 'تم الدمج: أضيف ٣ طلاب و١٢ سجل حضور');
  assertEqual(mergeStatsText({}), 'تم الدمج: لم يُضف طلاب أو سجلات جديدة');
});

test('shareOrDownload retries JSON as text/plain when JSON files cannot be shared', async () => {
  const saved = { canShare: navigator.canShare, share: navigator.share };
  let shared = null;
  try {
    Object.defineProperty(navigator, 'canShare', { value: ({ files }) => files[0].type === 'text/plain', configurable: true });
    Object.defineProperty(navigator, 'share', { value: async ({ files }) => { shared = files[0]; }, configurable: true });
    const r = await shareOrDownload(new Blob(['{"a":1}'], { type: 'application/json' }), 'x.json', 't');
    assertEqual(r, 'shared');
    assertEqual([shared.name, shared.type, await shared.text()], ['x.json', 'text/plain', '{"a":1}']);
  } finally {
    for (const k of ['canShare', 'share']) {
      if (saved[k]) Object.defineProperty(navigator, k, { value: saved[k], configurable: true });
      else delete navigator[k];
    }
  }
});

test('backup banner: shows when never/stale, hides when recent, dismiss sticks for the session', async () => {
  try {
    await fresh();
    const b = createBackupBanner();
    await b.check();
    assert(b.el.hidden, 'hidden without attendance');
    await seed();
    await b.check();
    assert(!b.el.hidden, 'shown: never backed up');
    assertEqual(b.el.querySelector('.backup-banner-text').textContent, TEXT_NEVER);
    await repo.saveSettings({ lastBackupAt: Date.now() - 8 * 86400000 });
    await b.check();
    assert(!b.el.hidden, 'shown: stale');
    assertEqual(b.el.querySelector('.backup-banner-text').textContent, TEXT_STALE);
    await repo.saveSettings({ lastBackupAt: Date.now() - 86400000 });
    await b.check();
    assert(b.el.hidden, 'hidden: recent');
    await repo.saveSettings({ lastBackupAt: null });
    await b.check();
    b.el.querySelector('[data-act="banner-dismiss"]').click();
    assert(b.el.hidden, 'dismissed');
    await b.check();
    assert(b.el.hidden, 'stays dismissed');
  } finally { await cleanup(); }
});

// ---------------------------------------------------------------- 1.8 tidy

test('settings UI: عام lists theme, sound and vibration before the mosque name and logo', async () => {
  let root;
  try {
    await fresh();
    root = await mountSettings();
    const g = root.querySelector('[data-settings-panel="general"]');
    const pos = (sel) => {
      const el = g.querySelector(sel);
      assert(el, 'missing ' + sel);
      return el;
    };
    const theme = pos('[data-theme-pref]');
    const sound = [...g.querySelectorAll('.setting-rows input[type="checkbox"]')];
    assertEqual(sound.length, 2, 'sound and vibration');
    const name = pos('input[type="text"]');
    const logo = pos('[data-file="logo"]');
    const before = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    for (const el of [theme, ...sound]) {
      assert(before(el, name), 'preference above the mosque name');
      assert(before(el, logo), 'preference above the logo');
    }
  } finally { root?.remove(); closeModals(); await cleanup(); }
});

test('settings UI: the reset sits alone in «منطقة الخطر», the last card of البيانات', async () => {
  let root;
  try {
    await fresh();
    root = await mountSettings();
    const data = root.querySelector('[data-settings-panel="data"]');
    const danger = data.querySelector('[data-danger-card]');
    assert(danger, 'danger card');
    assert(danger.textContent.includes('منطقة الخطر'), 'titled');
    assert(danger.querySelector('[data-act="reset"]'), 'holds the reset');
    assert(!data.querySelector('[data-data-card] [data-act="reset"]'), 'not in the backup card');
    assertEqual(data.lastElementChild, danger.parentElement, 'last card');
  } finally { root?.remove(); closeModals(); await cleanup(); }
});
