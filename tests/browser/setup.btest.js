// «تجهيز البرنامج» (1.7.0, spec section 2): a checklist that ticks itself from the data, «لن نستخدم الصور», «تم» on
// the cards, «إخفاء قائمة التجهيز», the settings row with its progress, the first-run landing (and every case where it
// must not happen), and the zero-student card on the scan screen.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { render as renderSetup } from '../../js/views/setup.js';
import { render as renderSettings } from '../../js/views/settings.js';
import { render as renderStudents } from '../../js/views/students.js';
import { render as renderScan, _resetScanGate } from '../../js/views/scan.js';
import { setSyncRole } from '../../js/ui/sync-gate.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { closeAllModals } from '../../js/ui/dom.js';
import { _setSyncApi } from '../../js/views/settings-sync.js';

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

async function withDb(fn) {
  const name = 'setup-' + crypto.randomUUID();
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
    _setSyncApi(null);
    if (await repo.getSyncState()) await repo.setSyncState(null);
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
}
async function redraw(root, render = renderSetup, params = {}) {
  for (const f of takeCleanups().reverse()) await f();
  root.replaceChildren();
  await render(root, params);
}

const item = (root, id) => root.querySelector(`[data-setup-item="${id}"]`);
const done = (root, id) => item(root, id)?.dataset.done === 'true';
const progress = (root) => root.querySelector('[data-setup-progress]')?.textContent.trim();
const photo = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });

// ---------- the checklist ----------

test('setup: an empty install shows the six items, none done, «٠ من ٤», with their buttons', async () => {
  await withDb(async (root) => {
    await renderSetup(root, {});
    const ids = [...root.querySelectorAll('[data-setup-item]')].map((li) => li.dataset.setupItem);
    assertEqual(ids, ['name', 'students', 'photos', 'cards', 'sync', 'install']);
    for (const id of ids) assert(!done(root, id), `${id} not done`);
    assert(progress(root).includes('٠ من ٤'), progress(root));
    const hrefs = (id) => [...item(root, id).querySelectorAll('a')].map((a) => a.getAttribute('href'));
    assert(item(root, 'name').querySelector('input[data-setup-name]'), 'inline name field');
    assert(hrefs('name').includes('#/settings?tab=general'), 'logo via general settings');
    const imp = item(root, 'students').querySelector('a[href="#/students/import"]');
    assert(imp && imp.classList.contains('btn-primary') && imp.textContent.includes('استيراد من Excel'), 'import is primary');
    assert(item(root, 'students').querySelector('a[href="#/students/new"]').textContent.includes('إضافة طالب'));
    assert(item(root, 'cards').querySelector('a[href="#/cards"]').textContent.includes('طباعة البطاقات'));
    assert(hrefs('sync').includes('#/settings?tab=sync'));
    assert(hrefs('install').includes('#/install'));
    for (const id of ['sync', 'install']) assert(item(root, id).textContent.includes('اختياري'), `${id} optional`);
    for (const id of ['name', 'students', 'photos', 'cards']) assert(!item(root, id).textContent.includes('اختياري'), `${id} required`);
    assert(item(root, 'photos').textContent.includes('أضف الصور، أو اختر ألّا تستخدمها'), 'photos are a choice');
    assert(root.querySelector('ol.setup-list').getAttribute('role') === 'list', 'role=list on the styled list');
    const start = root.querySelector('a[data-act="setup-start"]');
    assert(start && start.getAttribute('href') === '#/scan' && start.textContent.includes('ابدأ المسح'));
    assert(root.querySelector('button[data-act="setup-dismiss"]').textContent.includes('إخفاء قائمة التجهيز'));
    const tools = root.querySelector('[data-setup-tools]');
    assert(tools.textContent.includes('أدوات التجهيز'));
    assertEqual([...tools.querySelectorAll('a')].map((a) => a.getAttribute('href')), ['#/students/import', '#/students/photos',
      '#/settings?tab=general&focus=halaqat', '#/settings?tab=cards&focus=social', '#/cards', '#/settings?tab=posts', '#/settings?tab=sync', '#/install']);
  });
});

test('setup: every item ticks from the data (name, students, photos, cards, sync, install)', async () => {
  await withDb(async (root) => {
    await repo.saveSettings({ mosqueName: 'جامع النور' });
    const a = await repo.createStudent({ name: 'أحمد' });
    await redraw(root);
    assert(done(root, 'name'), 'name');
    assert(done(root, 'students'), 'students');
    assert(!done(root, 'photos'), 'a photo is missing');
    const quick = item(root, 'photos').querySelector('a[href="#/students/photos"]');
    assert(quick && quick.textContent.includes('إضافة الصور بسرعة (١)'), quick?.textContent);
    assert(progress(root).includes('٢ من ٤'), progress(root));

    await repo.updateStudent(a.id, { photo: photo() });
    await repo.saveSettings({ cardsPrintedAt: Date.now() });
    await redraw(root);
    assert(done(root, 'photos'), 'no photo missing');
    assert(done(root, 'cards'), 'cardsPrintedAt');
    assert(progress(root).includes('٤ من ٤'), progress(root));

    await repo.setSyncState({ server: 'https://sync.example/', group: 'g1', deviceId: 'd1', token: 't', role: 'main', deviceName: 'جوال', dataKey: new Uint8Array(32).fill(7), lastSeq: 0 });
    await redraw(root);
    assert(done(root, 'sync'), 'sync on');
    assert(!done(root, 'install'), 'not installed');

    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
    try {
      await redraw(root);
      assert(done(root, 'install'), 'standalone');
    } finally { delete navigator.standalone; }
    assert(progress(root).includes('٤ من ٤'), 'the optional items are not counted');
  });
});

test('setup: the inline name saves the mosque name and ticks the item', async () => {
  await withDb(async (root) => {
    await renderSetup(root, {});
    let announced = null;
    const on = (e) => { announced = e.detail; };
    window.addEventListener('fajr:settings', on);
    try {
      const input = root.querySelector('input[data-setup-name]');
      input.value = '  جامع الهدى ';
      input.dispatchEvent(new Event('change'));
      await until(() => done(root, 'name'), 'name ticked');
      assertEqual((await repo.getSettings()).mosqueName, 'جامع الهدى');
      assertEqual(announced?.mosqueName, 'جامع الهدى', 'the shell hears the new name');
      assert(root.querySelector('input[data-setup-name]') === input, 'the field is kept (focus and caret survive)');
      assert(progress(root).includes('١ من ٤'), progress(root));
    } finally { window.removeEventListener('fajr:settings', on); }
  });
});

test('setup: «لن نستخدم الصور» turns photos off everywhere, keeps every photo, ticks the item and stops the nags', async () => {
  await withDb(async (root) => {
    const a = await repo.createStudent({ name: 'أحمد' });
    await repo.createStudent({ name: 'بلال' });
    await renderSetup(root, {});
    assert(!done(root, 'photos'));
    root.querySelector('button[data-act="setup-no-photos"]').click();
    await until(() => done(root, 'photos'), 'photos ticked');
    assertEqual((await repo.getSettings()).photoDisplay, { scan: false, cards: false, boards: false, lists: false });
    assert(await repo.getStudent(a.id), 'the student is kept');
    assert(!item(root, 'photos').querySelector('button[data-act="setup-no-photos"]'), 'the choice is made');
    assert(item(root, 'photos').querySelector('a[href="#/settings?tab=cards"]'), 'the way back to showing photos');
    assert(progress(root).includes('٢ من ٤'), progress(root));
    // the students list no longer nags for the missing photo
    await redraw(root, renderStudents);
    await until(() => root.querySelector('.student-list, [data-students-list], .list'), 'students list');
    assert(!root.querySelector('[data-action="quick-photos"]'), 'no quick-photo nag');
  });
});

test('setup: one student with a photo is enough to tick the photos item', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أحمد', photo: photo() });
    await repo.createStudent({ name: 'بلال' });
    await renderSetup(root, {});
    assert(done(root, 'photos'), 'ticked with one photo');
  });
});

test('setup: «تم» on the cards sets cardsPrintedAt', async () => {
  await withDb(async (root) => {
    await renderSetup(root, {});
    const t0 = Date.now();
    root.querySelector('button[data-act="setup-cards-done"]').click();
    await until(() => done(root, 'cards'), 'cards ticked');
    const at = (await repo.getSettings()).cardsPrintedAt;
    assert(Number.isFinite(at) && at >= t0 && at <= Date.now(), String(at));
  });
});

test('setup: «إخفاء قائمة التجهيز» sets setupDismissed and goes to the scan screen; the button is gone after', async () => {
  await withDb(async (root) => {
    const before = location.hash;
    await renderSetup(root, {});
    root.querySelector('button[data-act="setup-dismiss"]').click();
    await until(() => location.hash === '#/scan', 'to scan');
    assertEqual((await repo.getSettings()).setupDismissed, true);
    history.replaceState(null, '', location.pathname + location.search + before);
    await redraw(root);
    assert(!root.querySelector('button[data-act="setup-dismiss"]'), 'already hidden');
    assert(root.querySelector('[data-setup-item="name"]'), 'the checklist is still there from settings');
  });
});

const SYNC_ON = { server: 'https://sync.example/', group: 'g1', deviceId: 'd1', token: 't', role: 'main', deviceName: 'جوال', dataKey: new Uint8Array(32).fill(7), lastSeq: 0 };

test('setup (join): a new phone with no students and sync off is offered to join the mosque, in two taps to the camera', async () => {
  await withDb(async (root) => {
    await renderSetup(root, {});
    const join = root.querySelector('[data-setup-join]');
    assert(join, 'offered');
    assert(join.closest('.setup-hero'), 'in the hero, above the checklist');
    assert(join.textContent.includes('المسجد يستخدم التطبيق على جوال آخر؟'), join.textContent);
    const a = join.querySelector('a');
    assert(a.textContent.includes('انضم بمسح رمز الجوال الرئيسي'), a.textContent);
    assertEqual(a.getAttribute('href'), '#/settings?tab=sync&join=scan');
    // tap 1 lands on the sync tab with the scanner already open (tap 2 is the scan itself)
    let started = 0;
    _setSyncApi({ startScanner: async () => { started++; return { stop() {} }; } });
    const before = location.hash;
    history.replaceState(null, '', location.pathname + location.search + '#/settings?tab=sync&join=scan');
    try {
      await redraw(root, renderSettings, { tab: 'sync', join: 'scan' });
      const dlg = await until(() => document.querySelector('.modal-overlay:not(.is-leaving) .modal'), 'the join scanner');
      assert(dlg.querySelector('video'), 'a camera view');
      await until(() => started === 1, 'the camera started');
      assertEqual(location.hash, '#/settings?tab=sync', 'the join flag is dropped (a reload does not open it again)');
      assert(root.querySelector('[data-settings-tab="sync"][aria-selected="true"]'), 'on the sync tab');
    } finally { history.replaceState(null, '', location.pathname + location.search + before); }
  });
});

test('setup (join): not offered once students exist, with sync on, or without the flag in settings', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أحمد' });
    await renderSetup(root, {});
    assert(!root.querySelector('[data-setup-join]'), 'students');
  });
  await withDb(async (root) => {
    await repo.setSyncState(SYNC_ON);
    await renderSetup(root, {});
    assert(!root.querySelector('[data-setup-join]'), 'sync on');
  });
  await withDb(async (root) => {
    await renderSettings(root, { tab: 'sync' });
    await sleep(200);
    assert(!document.querySelector('.modal-overlay .modal'), 'no scanner without join=scan');
  });
});

// A `join=scan` address reached on a device that must not join (a «ماسح», or a phone already in a group): no camera
// dialog, and the flag is still dropped from the address.
async function joinFlagIgnored(root, state, role) {
  await repo.setSyncState(state);
  setSyncRole(role);
  let started = 0;
  _setSyncApi({ startScanner: async () => { started++; return { stop() {} }; } });
  const before = location.hash;
  history.replaceState(null, '', location.pathname + location.search + '#/settings?tab=sync&join=scan');
  try {
    await redraw(root, renderSettings, { tab: 'sync', join: 'scan' });
    await until(() => root.querySelector('[data-sync-panel]')?.dataset.state === role, `the ${role} sync panel`);
    await sleep(400);
    assert(!document.querySelector('.modal-overlay .modal'), `no join dialog on a ${role}`);
    assertEqual(started, 0, 'the camera is not started');
    assertEqual(location.hash, '#/settings?tab=sync', 'the join flag is dropped');
  } finally { history.replaceState(null, '', location.pathname + location.search + before); }
}

test('setup (join): the join flag does nothing on a «ماسح» device', async () => {
  await withDb((root) => joinFlagIgnored(root, { ...SYNC_ON, role: 'scanner' }, 'scanner'));
});

test('setup (join): the join flag does nothing on a phone already in a group', async () => {
  await withDb((root) => joinFlagIgnored(root, SYNC_ON, 'main'));
});

test('setup: the declined line says every device of the mosque only when sync is on', async () => {
  await withDb(async (root) => {
    await repo.saveSettings({ photoDisplay: { scan: false, cards: false, boards: false, lists: false } });
    await renderSetup(root, {});
    assert(item(root, 'photos').textContent.includes('الصور مخفية في كل مكان'));
    assert(!item(root, 'photos').textContent.includes('على كل أجهزة المسجد'), 'sync off');
    await repo.setSyncState(SYNC_ON);
    await redraw(root);
    assert(item(root, 'photos').textContent.includes('الصور مخفية في كل مكان (على كل أجهزة المسجد)'), item(root, 'photos').textContent);
  });
});

test('settings: the photos card has no quick-photo nag once photos are declined', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أحمد' });
    await renderSettings(root, { tab: 'cards' });
    assert(root.querySelector('[data-card="photos"] a[href="#/students/photos"]'), 'nag while photos are used');
    await repo.saveSettings({ photoDisplay: { scan: false, cards: false, boards: false, lists: false } });
    await redraw(root, renderSettings, { tab: 'cards' });
    assert(!root.querySelector('[data-card="photos"] a[href="#/students/photos"]'), 'no nag once declined');
  });
});

test('settings: the halaqat and card-back tools scroll to their cards', async () => {
  await withDb(async (root) => {
    root.style.cssText = 'height:300px;overflow:auto';
    await renderSetup(root, {});
    const tools = [...root.querySelectorAll('[data-setup-tools] a')].map((a) => a.getAttribute('href'));
    assert(tools.includes('#/settings?tab=general&focus=halaqat'), JSON.stringify(tools));
    assert(tools.includes('#/settings?tab=cards&focus=social'), JSON.stringify(tools));
    for (const [tab, focus, sel] of [['general', 'halaqat', '[data-card="halaqat"]'], ['cards', 'social', '[data-card="social"]']]) {
      root.scrollTop = 0;
      await redraw(root, renderSettings, { tab, focus });
      const card = root.querySelector(sel);
      assert(card, sel);
      // scrolled down to it (the card's top inside the 300 px box; at the end of the page it may not reach the very top)
      await until(() => {
        const c = card.getBoundingClientRect(), r = root.getBoundingClientRect();
        return root.scrollTop > 0 && c.top >= r.top - 1 && c.top < r.bottom - 40;
      }, `${focus} scrolled into view`);
    }
  });
});

test('setup: a «ماسح» sees the scanner notice, not the checklist', async () => {
  await withDb(async (root) => {
    setSyncRole('scanner');
    await renderSetup(root, {});
    assert(root.querySelector('[data-scanner-only]'), 'scanner notice');
    assert(!root.querySelector('[data-setup-item]'), 'no checklist');
  });
});

// ---------- settings ----------

test('settings: a permanent first row «تجهيز البرنامج» with the required items progress', async () => {
  await withDb(async (root) => {
    await renderSettings(root, {});
    const row = () => root.querySelector('a[data-setup-row]');
    assert(row(), 'row');
    assertEqual(row().getAttribute('href'), '#/setup');
    assert(row().textContent.includes('تجهيز البرنامج'));
    assert(row().textContent.includes('٠ من ٤'), row().textContent);
    const page = root.querySelector('.settings-page');
    assert(page.firstElementChild === row(), 'first row, above the tabs');
    await repo.saveSettings({ mosqueName: 'جامع النور', cardsPrintedAt: Date.now(), setupDismissed: true });
    await repo.createStudent({ name: 'أحمد' });
    await redraw(root, renderSettings);
    assert(row(), 'still there after dismissal');
    assert(row().textContent.includes('٣ من ٤'), row().textContent);
    for (const tab of ['general', 'posts', 'cards', 'data', 'sync']) {
      await redraw(root, renderSettings, { tab });
      assert(row(), `row on the ${tab} tab`);
    }
  });
});

test('settings: a «ماسح» has no setup row', async () => {
  await withDb(async (root) => {
    setSyncRole('scanner');
    await renderSettings(root, {});
    assert(!root.querySelector('[data-setup-row]'));
  });
});

// ---------- scan with zero students ----------

test('scan: no students — a supervisor gets «لا يوجد طلاب بعد» with «تجهيز البرنامج»; the camera still starts', async () => {
  await withDb(async (root) => {
    await renderScan(root, {});
    const card = root.querySelector('[data-scan-empty]');
    assert(card && !card.hidden, 'card shown');
    assert(card.textContent.includes('لا يوجد طلاب بعد'));
    const link = card.querySelector('a[href="#/setup"]');
    assert(link && link.textContent.includes('تجهيز البرنامج'));
    assert(root.querySelector('.scan-stage .scan-video'), 'the viewfinder is there');
    await until(() => root.querySelector('.scan-starting, .scan-error, .scan-stage.is-live'), 'the camera was started');
    assert(root.querySelector('[data-manual]'), 'manual entry kept');
  });
});

test('scan: the zero-student card goes once a student exists, and never shows on a «ماسح»', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أحمد' });
    await renderScan(root, {});
    assert(!root.querySelector('[data-scan-empty]:not([hidden])'), 'not with a student');
  });
  await withDb(async (root) => {
    setSyncRole('scanner');
    await renderScan(root, {});
    assert(!root.querySelector('[data-scan-empty]:not([hidden])'), 'not on a scanner');
    setSyncRole('member');
    await until(() => root.querySelector('[data-scan-empty]:not([hidden])'), 'shown once a supervisor');
    setSyncRole('scanner');
    await until(() => !root.querySelector('[data-scan-empty]:not([hidden])'), 'hidden again on a scanner');
  });
});

// ---------- first run (the app at boot, in a frame on the shared default database) ----------

function loadFrame(src) {
  return new Promise((resolve) => {
    const f = document.createElement('iframe');
    f.style.cssText = 'width:390px;height:844px;border:0;position:absolute;left:-9999px';
    f.onload = () => resolve(f);
    f.src = src;
    document.body.append(f);
  });
}
/** Change the frame app's default database from this page (no frame open at the time). */
async function onAppDb(fn) {
  await repo.initRepo('fajr-attendance');
  try { return await fn(); } finally { repo.closeRepo(); }
}
/** Boot the app at `src` and return where it settled (the hash once a view is on screen). */
async function bootAt(src) {
  const f = await loadFrame(src);
  try {
    const d = f.contentDocument;
    await until(() => d.querySelector('#view .page'), 'a view on ' + src, 8000);
    await sleep(150);
    return { hash: f.contentWindow.location.hash, title: d.getElementById('page-title').textContent };
  } finally { f.remove(); }
}

test('first run: a new install opened on its start address lands on «تجهيز البرنامج»', async () => {
  await onAppDb(async () => assertEqual((await repo.listStudents()).length, 0, 'the app database is empty'));
  for (const src of ['/index.html', '/index.html#/scan']) {
    const r = await bootAt(src);
    assertEqual(r.hash, '#/setup', src);
    assertEqual(r.title, 'تجهيز البرنامج', src);
  }
});

test('first run: never with a deep link, a ?seed flag, after dismissal, with students, or on a «ماسح»', async () => {
  for (const src of ['/index.html#/today', '/index.html#/students', '/index.html#/settings?tab=sync', '/index.html#/cards?id=X']) {
    const r = await bootAt(src);
    assert(r.hash !== '#/setup', `deep link ${src} kept (${r.hash})`);
  }
  assertEqual((await bootAt('/index.html?seed=0#/scan')).hash, '#/scan', '?seed');
  try {
    await onAppDb(() => repo.saveSettings({ setupDismissed: true }));
    assertEqual((await bootAt('/index.html#/scan')).hash, '#/scan', 'dismissed');
    assertEqual((await bootAt('/index.html')).hash, '#/scan', 'dismissed, empty hash');
  } finally { await onAppDb(() => repo.saveSettings({ setupDismissed: false })); }
  let sid = null;
  try {
    sid = await onAppDb(async () => (await repo.createStudent({ name: 'طالب الإقلاع' })).id);
    assertEqual((await bootAt('/index.html#/scan')).hash, '#/scan', 'with students');
  } finally {
    if (sid) await onAppDb(() => repo.deleteStudent(sid));
  }
  try {
    await onAppDb(() => repo.setSyncState({ server: 'https://sync.invalid/', group: 'g1', deviceId: 'd3', token: 't', role: 'scanner', deviceName: 'جوال الباب', dataKey: new Uint8Array(32).fill(7), lastSeq: 0 }));
    assertEqual((await bootAt('/index.html#/scan')).hash, '#/scan', 'scanner');
  } finally { await onAppDb(() => repo.setSyncState(null)); }
  assertEqual((await bootAt('/index.html#/scan')).hash, '#/setup', 'the guard is back once nothing blocks it');
});
