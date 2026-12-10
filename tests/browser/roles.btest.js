// Device roles (spec "Client"): a «ماسح» device records attendance only. Its views hide every edit (no empty
// container, no dead end), the edit-only routes show the scanner notice, an unknown card records nothing, and its
// settings keep only the device-local choices. A main device picks the role of an invite and changes the role of
// the other devices.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { render as renderStudents } from '../../js/views/students.js';
import { render as renderSettings } from '../../js/views/settings.js';
import { render as renderToday } from '../../js/views/today.js';
import { render as renderImport } from '../../js/views/student-import.js';
import { render as renderQuickPhotos } from '../../js/views/quick-photos.js';
import { render as renderSetup } from '../../js/views/setup.js';
import { syncPanel, _setSyncApi, TEXT } from '../../js/views/settings-sync.js';
import { handleScanText, _resetScanGate, describeScan, UNKNOWN_CARD_TEXT, PARENT_CODE_TEXT, render as renderScan } from '../../js/views/scan.js';
import { cardParentIds, parentUrl } from '../../js/core/parent.js';
import { setSyncRole, isScanner, setResolveGate, SCANNER_ONLY_TEXT } from '../../js/ui/sync-gate.js';
import { resolveDuplicates } from '../../js/ui/duplicates.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { closeAllModals } from '../../js/ui/dom.js';
import { ROUTES, matchRoute } from '../../js/routes.js';
import { encodeStudentQr } from '../../js/core/qr-payload.js';
import { todayYmd, addDays } from '../../js/core/dates.js';
import { encodeInvite } from '../../js/core/sync-code.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, what = 'condition', timeout = 4000) {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error('timed out waiting for ' + what);
    await sleep(15);
  }
}
const openModal = () => document.querySelector('.modal-overlay:not(.is-leaving) .modal');
const texts = (el) => [...el.querySelectorAll('button, a')].map((b) => b.textContent.trim());

const SERVER = 'https://sync.example/';
const KEY = new Uint8Array(32).fill(7);
const NOW = 1_800_000_000_000;
const MAIN = { server: SERVER, group: 'g1', deviceId: 'd1', token: 't', role: 'main', deviceName: 'جوال الإمام', dataKey: KEY };
const SCANNER = { ...MAIN, deviceId: 'd3', role: 'scanner', deviceName: 'جوال الباب' };
const stored = (s) => ({ ...s, lastSeq: 0, lastPushAt: null, lastPullAt: null, lastError: null, sessionPulledAfter: 0 });

// The edit form and the student page import app.js: never boot the app inside the test page.
async function importBooting(path) {
  const prev = window.fajrUnsupported;
  window.fajrUnsupported = true;
  try { return await import(path); } finally { window.fajrUnsupported = prev; }
}

async function withDb(fn) {
  const name = 'roles-test-' + crypto.randomUUID();
  await repo.initRepo(name);
  _resetScanGate();
  const root = document.createElement('div');
  document.body.append(root);
  try { await fn(root, name); } finally {
    closeAllModals();
    await sleep(220);
    for (const f of takeCleanups().reverse()) await f();
    document.querySelectorAll('.fab').forEach((f) => f.remove());
    root.remove();
    setSyncRole(null);
    _setSyncApi(null);
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
}

async function fresh(root) {
  for (const f of takeCleanups().reverse()) await f();
  document.querySelectorAll('.fab').forEach((f) => f.remove());
  root.replaceChildren();
}

/** A stubbed sync module: a status emitter and recorded calls. */
function stubApi({ state = null, devices = [], ...over } = {}) {
  const listeners = new Set();
  const calls = [];
  let status = { state: state ? 'idle' : 'off', lastSyncAt: NOW - 30_000, pending: 0, error: null };
  let n = 0;
  const api = {
    state,
    calls,
    now: () => NOW,
    syncStatus: () => ({ ...status }),
    onSyncStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    emit(s) { status = { ...status, ...s }; for (const fn of [...listeners]) fn({ ...status }); },
    getSyncState: async () => api.state,
    syncNow: async () => ({ ok: true }),
    listDevices: async () => devices,
    createInvite: async (opts) => {
      calls.push(['createInvite', opts]);
      const expiresAt = NOW + 9 * 60_000;
      return { code: encodeInvite({ server: SERVER, group: 'g1', secret: String(++n).padStart(22, 's'), key: KEY, expiresAt }), expiresAt };
    },
    removeDevice: async (id) => { calls.push(['remove', id]); },
    promoteDevice: async (id) => { calls.push(['promote', id]); },
    setDeviceRole: async (id, role) => { calls.push(['role', id, role]); },
    ...over,
  };
  return api;
}

// ---------- scanning ----------

test('roles (scan): a scanner scanning an unknown card records nothing, creates no stub and queues nothing', async () => {
  await withDb(async () => {
    const known = await repo.createStudent({ name: 'يوسف', registeredOn: addDays(todayYmd(), -3) });
    const gone = await repo.createStudent({ name: 'محذوف', registeredOn: addDays(todayYmd(), -3) });
    await repo.deleteStudent(gone.id);
    await repo.setSyncState(stored(SCANNER));
    setSyncRole('scanner');
    const t0 = Date.now();
    assertEqual(await handleScanText(encodeStudentQr({ id: 'ZZ99XY', name: 'غريب' }), t0), 'unknown');
    assertEqual(await handleScanText(encodeStudentQr({ id: gone.id, name: 'محذوف' }), t0 + 1), 'unknown', 'a deleted student is not revived');
    assertEqual(await repo.getStudent('ZZ99XY'), null, 'no card stub');
    assertEqual(await repo.getStudent(gone.id), null, 'not revived');
    assertEqual((await repo.listAttendance()).length, 0, 'no attendance');
    assertEqual(await repo.listOutbox(), [], 'nothing queued');
    // A known card still records, and only its day goes out.
    assertEqual(await handleScanText(encodeStudentQr({ id: known.id, name: known.name }), t0 + 2), 'added');
    const keys = (await repo.listOutbox()).map((e) => e.key);
    assertEqual(keys.length, 1);
    assert(keys[0].startsWith('day:'), 'a day key only');
    const d = describeScan('unknown');
    assertEqual(d.text, UNKNOWN_CARD_TEXT);
    assertEqual(UNKNOWN_CARD_TEXT, 'بطاقة غير معروفة على هذا الجهاز — زامن أو اطلب من المشرف إضافته');
  });
});

test('roles (scan): a parent QR (card back) records nothing and creates no stub on every role, and says to scan the front', async () => {
  for (const role of [null, 'main', 'member', 'scanner']) {
    await withDb(async (root) => {
      const known = await repo.createStudent({ name: 'يوسف', registeredOn: addDays(todayYmd(), -3) });
      if (role) { await repo.setSyncState(stored({ ...MAIN, role })); setSyncRole(role); }
      await renderScan(root, {});
      const before = await repo.listOutbox();
      const { pid, pkey } = await cardParentIds(known.id, known.name);
      const t0 = Date.now();
      const urls = [
        parentUrl('https://abdalrahman-alhamod.github.io/fajr-men/', pid, pkey),
        parentUrl('https://abdalrahman-alhamod.github.io/fajr-men', pid, pkey, 'https://sync.example/'),
        // a stranger's id in the link: still a parent QR, never a student stub
        parentUrl('http://127.0.0.1:8765/', 'A'.repeat(22), 'B'.repeat(22)),
      ];
      for (const [i, url] of urls.entries()) {
        assertEqual(await handleScanText(url, t0 + i), 'parent-code', `role ${role}: ${url}`);
        const banner = root.querySelector('.scan-banner');
        assertEqual(banner.querySelector('.scan-banner-text').textContent, PARENT_CODE_TEXT, `role ${role}: banner`);
        assert(banner.classList.contains('is-info'), `role ${role}: an info banner, not an error`);
      }
      assertEqual((await repo.listStudents()).map((s) => s.id), [known.id], `role ${role}: no stub`);
      assertEqual((await repo.listAttendance()).length, 0, `role ${role}: no attendance`);
      assertEqual((await repo.listOutbox()).length, before.length, `role ${role}: nothing queued`);
      assertEqual(root.querySelector('[data-scan-count]').textContent, '٠', `role ${role}: the counter stays`);
      // the front of the same card still records
      assertEqual(await handleScanText(encodeStudentQr(known), t0 + 10), 'added', `role ${role}: the front records`);
    });
  }
  assertEqual(PARENT_CODE_TEXT, 'هذا رمز ولي الأمر (ظهر البطاقة) — امسح الوجه الأمامي');
  assertEqual(describeScan('parent-code').sound, null, 'no error sound');
});

async function refused(p, what) {
  let err = null;
  try { await p; } catch (e) { err = e; }
  assert(err, `${what}: refused`);
  assertEqual(err.code, 'scanner_only', `${what}: code`);
  assertEqual(err.message, SCANNER_ONLY_TEXT, `${what}: message`);
}

test('roles (repo guard): on a scanner (role in IndexedDB) student, photo and synced-setting writes are refused and store nothing', async () => {
  await withDb(async () => {
    const a = await repo.createStudent({ name: 'يوسف', halaqa: 'أ', registeredOn: addDays(todayYmd(), -3) });
    const b = await repo.createStudent({ name: 'يوسف أحمد', registeredOn: addDays(todayYmd(), -3) });
    const settingsBefore = await repo.getSettings();
    await repo.setSyncState(stored(SCANNER));
    // The UI's role (sync-gate) still says member: the demotion window. The repo decides from IndexedDB.
    setSyncRole('member');
    const studentsBefore = await repo.listStudents({ includeDeleted: true });
    const photo = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
    await refused(repo.createStudent({ name: 'جديد' }), 'createStudent');
    await refused(repo.importStudents([{ name: 'مستورد' }]), 'importStudents');
    await refused(repo.updateStudent(a.id, { name: 'يوسف علي' }), 'updateStudent');
    await refused(repo.updateStudent(a.id, { photo }), 'updateStudent photo');
    await refused(repo.deleteStudent(a.id), 'deleteStudent');
    await refused(repo.renameHalaqa('أ', 'ب'), 'renameHalaqa');
    await refused(repo.mergeStudents(a.id, b.id), 'mergeStudents');
    await refused(repo.saveSettings({ mosqueName: 'مسجد آخر' }), 'saveSettings mosqueName');
    await refused(repo.saveSettings({ countryCode: '966' }), 'saveSettings countryCode');
    await refused(repo.saveSettings({ studentsPerImage: 20 }), 'saveSettings studentsPerImage');
    await refused(repo.saveSettings({ theme: 'dark', mosqueName: 'x' }), 'a mixed patch');
    const backup = await repo.exportBackup();
    await refused(repo.importBackup(backup, 'merge'), 'importBackup merge');
    assertEqual(await repo.listStudents({ includeDeleted: true }), studentsBefore, 'no student changed');
    const after = await repo.getSettings();
    for (const k of ['mosqueName', 'countryCode', 'studentsPerImage', 'theme']) assertEqual(after[k], settingsBefore[k], k);
    assertEqual(await repo.listOutbox(), [], 'nothing queued');
    // Device-local settings stay writable; attendance too.
    const local = await repo.saveSettings({ theme: 'dark', sound: false, studentsSort: 'added', shareNames: false });
    assertEqual([local.theme, local.sound, local.studentsSort], ['dark', false, 'added']);
    assertEqual(await repo.markPresent(a.id, todayYmd(), 'manual'), 'added');
    assert((await repo.listOutbox()).every((e) => e.key.startsWith('day:')), 'a day only');
    // A member writes as before.
    await repo.setSyncState({ role: 'member' });
    assertEqual((await repo.saveSettings({ countryCode: '966' })).countryCode, '966');
    assertEqual((await repo.updateStudent(a.id, { halaqa: 'ج' })).halaqa, 'ج');
  });
});

test('roles (scan): with sync off or as a member an unknown card is still added', async () => {
  await withDb(async () => {
    assertEqual(await handleScanText(encodeStudentQr({ id: 'AB23CD', name: 'جديد' }), Date.now()), 'created');
    await repo.setSyncState(stored({ ...SCANNER, role: 'member' }));
    setSyncRole('member');
    assertEqual(await handleScanText(encodeStudentQr({ id: 'CD45EF', name: 'جديد ٢' }), Date.now() + 1), 'created');
    assert(await repo.getStudent('CD45EF'), 'a member adds the card');
    assert((await repo.listOutbox()).some((e) => e.key === 'student:CD45EF'), 'and sends it');
  });
});

test('roles (day edit): a scanner never moves a registration; those students are skipped and only days go out', async () => {
  await withDb(async () => {
    const today = todayYmd();
    const late = await repo.createStudent({ name: 'متأخر', registeredOn: today });
    const early = await repo.createStudent({ name: 'قديم', registeredOn: addDays(today, -9) });
    await repo.setSyncState(stored(SCANNER));
    setSyncRole('scanner');
    const day = addDays(today, -3);
    const res = await repo.setDayAttendance(day, { add: [late.id, early.id] }, { moveRegistration: true });
    assertEqual([res.added, res.moved, res.skipped], [1, 0, 1]);
    const after = await repo.getStudent(late.id);
    assertEqual([after.registeredOn, after.updatedAt], [late.registeredOn, late.updatedAt], 'the student is unchanged');
    assertEqual((await repo.listOutbox()).map((e) => e.key), [`day:${day}`], 'only the day');
  });
});

test('roles (day edit screen): a scanner gets no «تقديم التسجيل»; a student registered later is said to be skipped', async () => {
  await withDb(async (root) => {
    const today = todayYmd();
    const day = addDays(today, -3);
    const late = await repo.createStudent({ name: 'متأخر', registeredOn: today });
    const early = await repo.createStudent({ name: 'قديم', registeredOn: addDays(today, -9) });
    await repo.markPresent(early.id, day, 'manual'); // a session day
    await repo.setSyncState(stored(SCANNER));
    setSyncRole('scanner');
    await renderToday(root, { date: day, edit: '1' });
    const box = await waitFor(() => root.querySelector(`.pick-check[value="${late.id}"]`), 'the day edit');
    box.click();
    const diff = root.querySelector('[data-edit-diff]');
    await waitFor(() => diff.dataset.skip === '1', 'the skip counted');
    assert(diff.textContent.includes('قبل تاريخ تسجيلهم'), 'the skip is explained');
    assert(root.querySelector('[data-day-edit] .btn-primary').disabled, 'nothing to save');
    assert(!document.querySelector('.day-move-notice'), 'no move notice');
    assertEqual((await repo.getStudent(late.id)).registeredOn, today);
  });
});

// ---------- students list ----------

test('roles (students): a scanner gets no «إضافة طالب», no quick photos; a change of role redraws in place', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أحمد', halaqa: 'أ' });
    await repo.createStudent({ name: 'خالد', halaqa: 'أ' });
    setSyncRole('scanner');
    await renderStudents(root);
    await sleep(20);
    assert(root.querySelector('.student-row'), 'the list is shown');
    assert(!document.querySelector('.fab'), 'no add button');
    assert(!root.querySelector('[data-action="quick-photos"]'), 'no quick photos');
    assert(!root.querySelector('a[href="#/students/new"], a[href="#/students/import"], a[href="#/students/photos"]'), 'no edit links');
    assert(root.querySelector('[data-action="print-cards"]'), 'printing cards stays');
    setSyncRole('member');
    await waitFor(() => document.querySelector('.fab'), 'the add button back');
    assert(root.querySelector('[data-action="quick-photos"]'), 'quick photos back');
    setSyncRole('scanner');
    await waitFor(() => !document.querySelector('.fab'), 'the add button hidden again');
    assert(!root.querySelector('[data-action="quick-photos"]'));
  });
});

test('roles (students): the empty list of a scanner offers sync, not add or import', async () => {
  await withDb(async (root) => {
    setSyncRole('scanner');
    await renderStudents(root);
    assert(!root.querySelector('a[href="#/students/new"]'), 'no add');
    assert(!root.querySelector('[data-action="import"]'), 'no «استيراد من Excel»');
    const go = root.querySelector('.empty-action a');
    assert(go, 'an action remains');
    assertEqual(go.getAttribute('href'), '#/settings?tab=sync');
    await fresh(root);
    setSyncRole(null);
    await renderStudents(root);
    assert(root.querySelector('[data-action="import"]'), 'import is offered with sync off');
  });
});

// ---------- the student page ----------

test('roles (student page): a scanner sees no edit or delete; attendance by hand stays; the grid has no hole', async () => {
  const { render } = await importBooting('../../js/views/student-detail.js');
  await withDb(async (root) => {
    const s = await repo.createStudent({ name: 'سالم', registeredOn: addDays(todayYmd(), -5) });
    setSyncRole('scanner');
    await render(root, { id: s.id });
    const grid = root.querySelector('.action-grid');
    assert(!root.querySelector(`a[href="#/student/${s.id}/edit"]`), 'no edit link (tile or hint)');
    assert(!root.querySelector('.action-danger'), 'no delete (tile or text button)');
    assertEqual(grid.children.length, 2, 'QR card and Excel');
    assert(grid.classList.contains('is-two'), 'a two-column grid');
    assert(!root.querySelector(`[data-ymd="${todayYmd()}"]`).disabled, 'today can be marked');
    assert(root.querySelector('.wa-hint')?.textContent.includes('اطلب من المشرف'), 'the phone hint asks the supervisor');
    setSyncRole('member');
    await waitFor(() => root.querySelector(`a[href="#/student/${s.id}/edit"]`), 'edit back');
    assertEqual(root.querySelector('.action-grid').children.length, 3, 'تعديل · بطاقة QR · Excel');
    assert(!root.querySelector('.action-grid').classList.contains('is-two'), 'three columns again');
    assert(root.querySelector('.action-grid + [data-action="student-delete"].action-danger'), 'delete back, under the tiles');
    setSyncRole('scanner');
    await waitFor(() => !root.querySelector('.action-danger'), 'delete gone again');
    assertEqual(root.querySelectorAll('.action-grid').length, 1, 'one grid');
  });
});

test('roles (duplicates): a scanner never gets «دمج» even if the gate would allow it', async () => {
  await withDb(async () => {
    const a = await repo.createStudent({ name: 'علي' });
    const b = { ...a, id: 'XX22YY', createdAt: a.createdAt + 1 };
    setSyncRole('scanner');
    setResolveGate(() => true);
    try {
      const p = resolveDuplicates([a, b]);
      const dlg = await waitFor(openModal, 'dialog');
      assert(!dlg.querySelector('[data-action="merge"]') && !dlg.querySelector('[data-action="different"]'), 'no merge, no rename');
      assert(dlg.textContent.includes('بانتظار قرار الجهاز الرئيسي'), 'the waiting note');
      closeAllModals();
      await p;
    } finally { setResolveGate(null); }
  });
});

// ---------- edit-only routes ----------

test('roles (routes): the edit-only routes are marked, and a scanner sees the notice there', async () => {
  const edit = ROUTES.filter((r) => r.edit).map((r) => r.path).sort();
  assertEqual(edit, ['/setup', '/student/:id/edit', '/students/import', '/students/new', '/students/photos']);
  assert(!matchRoute('#/student/AB').route.edit && matchRoute('#/student/AB/edit').route.edit);
  assertEqual(SCANNER_ONLY_TEXT, 'هذا الجهاز للمسح فقط — اطلب من المشرف إجراء التعديل');
  const { render: renderForm } = await importBooting('../../js/views/student-form.js');
  await withDb(async (root) => {
    const s = await repo.createStudent({ name: 'سالم' });
    await repo.createStudent({ name: 'بلا صورة' });
    setSyncRole('scanner');
    for (const [label, draw] of [
      ['new', () => renderForm(root, {})],
      ['edit', () => renderForm(root, { id: s.id })],
      ['import', () => renderImport(root)],
      ['photos', () => renderQuickPhotos(root, {})],
      ['setup', () => renderSetup(root, {})],
    ]) {
      await fresh(root);
      await draw();
      assert(root.textContent.includes(SCANNER_ONLY_TEXT), `${label}: the notice`);
      assert(!root.querySelector('form, input[type="file"]'), `${label}: no form`);
      const back = root.querySelector('.empty-action a');
      const backTo = label === 'edit' ? `#/student/${s.id}` : label === 'setup' ? '#/scan' : '#/students';
      assertEqual(back?.getAttribute('href'), backTo, `${label}: a way back`);
    }
    setSyncRole('member');
    await fresh(root);
    await renderForm(root, {});
    assert(root.querySelector('form.student-form'), 'a member gets the form');
  });
});

// ---------- settings ----------

async function scannerSettings(root, params = {}) {
  await repo.setSyncState(stored(SCANNER));
  _setSyncApi(stubApi({ state: SCANNER }));
  setSyncRole('scanner');
  await renderSettings(root, params);
  await waitFor(() => root.querySelector('[data-sync-panel]')?.dataset.state === 'scanner', 'sync panel drawn');
}

test('roles (settings): a scanner keeps theme, sound, vibration and post options; synced cards, tabs and restore are hidden', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أحمد', halaqa: 'أ' });
    await scannerSettings(root, { tab: 'cards' });
    const tabs = [...root.querySelectorAll('[data-settings-tab]')].map((b) => b.dataset.settingsTab);
    assertEqual(tabs, ['general', 'posts', 'data', 'sync'], 'no «الصور والبطاقات» tab');
    assert(!root.querySelector('[data-settings-panel="cards"]'), 'no cards panel');
    const shown = [...root.querySelectorAll('[data-settings-panel]')].filter((p) => !p.hidden);
    assertEqual(shown.map((p) => p.dataset.settingsPanel), ['general'], 'a hidden tab asked for opens «عام»');
    for (const p of root.querySelectorAll('[data-settings-panel]')) assert(p.children.length, `${p.dataset.settingsPanel}: not blank`);
    const general = root.querySelector('[data-settings-panel="general"]');
    assert(general.textContent.includes(SCANNER_ONLY_TEXT), 'the notice says why');
    const line = general.querySelector('[data-scanner-role]');
    assert(line && line.textContent.includes('هذا الجهاز ماسح: يسجّل الحضور فقط'), 'role line');
    assert(line.querySelector('a[href="#/settings?tab=sync"]')?.textContent.includes('المزامنة'), 'sync link');
    assertEqual(general.firstElementChild, line, 'the role line comes first');
    assert(line.compareDocumentPosition(general.querySelector('[data-scanner-only]')) & Node.DOCUMENT_POSITION_FOLLOWING, 'notice kept below');
    assert(general.querySelector('[data-theme-pref]'), 'theme');
    assertEqual(general.querySelectorAll('.setting-rows input[type="checkbox"]').length, 2, 'sound and vibration');
    assert(!general.querySelector('input[type="text"]'), 'no mosque name');
    assert(!general.querySelector('[data-file="logo"]'), 'no logo');
    assert(!general.querySelector('[data-cal], [data-offset]'), 'no calendar');
    assert(!general.querySelector('[data-act="rename"]') && !general.textContent.includes('الحلقات'), 'no halaqat');
    const posts = root.querySelector('[data-settings-panel="posts"]');
    assert(posts.querySelector('[data-field="share-names"]'), 'name style stays');
    assertEqual(posts.querySelectorAll('input[type="checkbox"]').length, 2, 'all names and arrival time stay');
    assert(!posts.querySelector('[data-field="per-image"]'), 'no students per image (synced)');
    assert(!posts.querySelector('.wa-settings'), 'no country code or templates (synced)');
    const data = root.querySelector('[data-settings-panel="data"]');
    assert(data.querySelector('[data-act="backup"]'), 'backup stays');
    assert(!data.querySelector('[data-act="restore"]'), 'no restore');
    assert(!data.querySelector('[data-act="import"]'), 'no «استيراد طلاب من Excel»');
    assert(!data.querySelector('[data-act="reset"]'), 'no reset');
    assert(!root.querySelector('[data-file="restore"]'), 'no restore file input');
    assert(!root.querySelector('a[href="#/students/photos"], a[href="#/students/import"]'), 'no edit links anywhere');
    assert(root.querySelector('[data-sync-device]').textContent.includes('ماسح'), 'this device: ماسح');
  });
});

test('roles (settings): a scanner promoted to member gets every tab back without a reload, and back again', async () => {
  await withDb(async (root) => {
    await scannerSettings(root, { tab: 'sync' });
    const panel = root.querySelector('[data-sync-panel]');
    // A pull learns the new role (ui/sync-status.js → setSyncRole → `fajr:role`).
    await repo.setSyncState({ role: 'member' });
    setSyncRole('member');
    await waitFor(() => root.querySelector('[data-settings-tab="cards"]'), 'cards tab back');
    assert(root.querySelector('[data-act="restore"]'), 'restore back');
    assert(root.querySelector('[data-settings-panel="general"] input[type="text"]'), 'mosque name back');
    assert(root.querySelector('[data-sync-panel]') === panel, 'the sync panel is kept (no flow lost)');
    assert(!root.querySelector('[data-settings-panel="sync"]').hidden, 'the open tab stays open');
    await repo.setSyncState({ role: 'scanner' });
    setSyncRole('scanner');
    await waitFor(() => !root.querySelector('[data-settings-tab="cards"]'), 'cards tab hidden again');
    assert(!root.querySelector('[data-act="restore"]'));
  });
});

test('roles (settings): a member turned scanner by the sync tab never shows restore or import, not even for a moment', async () => {
  await withDb(async (root) => {
    const member = { ...SCANNER, role: 'member' };
    await repo.setSyncState(stored(member));
    const api = stubApi({ state: member });
    _setSyncApi(api);
    setSyncRole('member');
    await renderSettings(root, { tab: 'data' });
    await waitFor(() => root.querySelector('[data-sync-panel]')?.dataset.state === 'member', 'member panel');
    assert(root.querySelector('[data-act="restore"]'), 'a member restores');
    const seen = [];
    const mo = new MutationObserver(() => {
      if (isScanner() && root.querySelector('[data-act="restore"], [data-act="import"]')) seen.push('flash');
    });
    mo.observe(root, { childList: true, subtree: true });
    try {
      api.state = SCANNER;
      await repo.setSyncState({ role: 'scanner' });
      api.emit({ state: 'idle' }); // the panel sees the new role, redraws, and tells settings (onRole)
      await waitFor(() => root.querySelector('[data-sync-panel]').dataset.state === 'scanner', 'scanner panel');
      await waitFor(() => !root.querySelector('[data-settings-tab="cards"]'), 'settings redrawn');
      await sleep(50);
    } finally { mo.disconnect(); }
    assertEqual(seen, [], 'no restore or import while a scanner');
    assert(!root.querySelector('[data-act="restore"]'));
  });
});

// ---------- invite and device list (main) ----------

async function mainPanel(api, fn) {
  _setSyncApi(api);
  const root = document.createElement('div');
  document.body.append(root);
  try {
    const panel = syncPanel();
    root.append(panel);
    await waitFor(() => panel.dataset.state, 'panel drawn');
    await fn(panel);
  } finally {
    closeAllModals();
    await sleep(220);
    for (const f of takeCleanups().reverse()) await f();
    root.remove();
    _setSyncApi(null);
    setSyncRole(null);
  }
}

test('roles (invite): nothing is chosen and no invite is made until «مشرف» or «ماسح» is tapped; each choice makes its own', async () => {
  let release = null;
  const api = stubApi({ state: MAIN });
  const base = api.createInvite;
  api.createInvite = async (opts) => {
    if (release !== null) await new Promise((r) => { release = r; });
    return base(opts);
  };
  await mainPanel(api, async (panel) => {
    panel.querySelector('[data-act="sync-invite"]').click();
    const dlg = await waitFor(openModal, 'invite dialog');
    await sleep(50);
    const radios = [...dlg.querySelectorAll('input[name="invite-role"]')];
    assertEqual(radios.map((r) => r.value), ['member', 'scanner']);
    assertEqual(radios.map((r) => r.checked), [false, false], 'no role chosen yet');
    const labels = [...dlg.querySelectorAll('[data-invite-role] label')].map((l) => l.textContent.trim());
    assertEqual(labels, ['مشرف — كل شيء', 'ماسح — تسجيل الحضور فقط']);
    assert(dlg.textContent.includes('نوع الجهاز'), 'the choice is named');
    assertEqual(api.calls, [], 'no invite before a choice');
    const qr = dlg.querySelector('[data-invite-qr]');
    assert(qr.hidden && !qr.querySelector('svg'), 'no QR before a choice');
    assert(dlg.querySelector('[data-countdown]').hidden, 'no countdown before a choice');
    const status = dlg.querySelector('[data-invite-status]');
    assertEqual(status.getAttribute('aria-live'), 'polite');
    // The first choice: a visible «جارٍ تجهيز الدعوة…» while the invite is on its way.
    release = () => {};
    radios[0].click();
    await waitFor(() => status.textContent === 'جارٍ تجهيز الدعوة…', 'the status says it is being made');
    assert(status.offsetParent !== null && status.getBoundingClientRect().height > 0, 'the status is visible');
    assert(qr.hidden, 'still no QR');
    const go = release;
    release = null;
    go();
    await waitFor(() => !qr.hidden && qr.querySelector('svg'), 'the member QR');
    assertEqual(status.textContent, '', 'the status is cleared');
    assertEqual(api.calls, [['createInvite', { role: 'member' }]]);
    const first = qr.innerHTML;
    radios[1].click();
    await waitFor(() => api.calls.length === 2, 'a second invite');
    assertEqual(api.calls[1], ['createInvite', { role: 'scanner' }]);
    await waitFor(() => qr.querySelector('svg') && qr.innerHTML !== first, 'a new QR');
    radios[0].click();
    await waitFor(() => api.calls.length === 3, 'back to member');
    assertEqual(api.calls[2], ['createInvite', { role: 'member' }]);
    // «رمز جديد» after expiry keeps the chosen role.
    radios[1].click();
    await waitFor(() => api.calls.length === 4);
    await waitFor(() => !qr.hidden);
    dlg.querySelector('[data-act="invite-new"]').hidden = false;
    dlg.querySelector('[data-act="invite-new"]').click();
    await waitFor(() => api.calls.length === 5);
    assertEqual(api.calls[4], ['createInvite', { role: 'scanner' }]);
  });
});

test('roles (invite): a refused first choice (e.g. «حدّث خادم المزامنة أولاً») shows no QR and offers a retry', async () => {
  const api = stubApi({ state: MAIN });
  const base = api.createInvite;
  api.createInvite = async (opts) => {
    if (opts?.role === 'scanner') { const e = new Error('حدّث خادم المزامنة أولاً'); e.code = 'server_outdated'; throw e; }
    return base(opts);
  };
  await mainPanel(api, async (panel) => {
    panel.querySelector('[data-act="sync-invite"]').click();
    const dlg = await waitFor(openModal, 'invite dialog');
    dlg.querySelector('input[name="invite-role"][value="scanner"]').click();
    await waitFor(() => [...document.querySelectorAll('.toast .toast-text')].some((t) => t.textContent === 'حدّث خادم المزامنة أولاً'), 'the toast');
    const qr = dlg.querySelector('[data-invite-qr]');
    assert(!qr.querySelector('svg'), 'no QR');
    assertEqual(dlg.querySelector('[data-invite-status]').textContent, '');
    assert(!dlg.querySelector('[data-act="invite-new"]').hidden, '«رمز جديد» to retry');
    dlg.querySelector('input[name="invite-role"][value="member"]').click();
    await waitFor(() => qr.querySelector('svg'), 'a member QR');
  });
});

test('roles (invite): the old QR is hidden while the new role\'s invite is on its way; a late failure is not shown', async () => {
  let release = null;
  let failNext = false;
  const api = stubApi({ state: MAIN });
  const base = api.createInvite;
  api.createInvite = async (opts) => {
    if (release === null) return base(opts);
    await new Promise((r) => { const go = release; release = () => { go?.(); r(); }; });
    if (failNext) { const e = new Error('فشل قديم'); e.code = 'other'; throw e; }
    return base(opts);
  };
  await mainPanel(api, async (panel) => {
    panel.querySelector('[data-act="sync-invite"]').click();
    const dlg = await waitFor(openModal, 'invite dialog');
    dlg.querySelector('input[name="invite-role"][value="member"]').click();
    await waitFor(() => dlg.querySelector('[data-invite-qr] svg'), 'the member QR');
    const qr = dlg.querySelector('[data-invite-qr]');
    release = () => {};
    const scanner = dlg.querySelector('input[name="invite-role"][value="scanner"]');
    scanner.checked = true;
    scanner.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(30);
    assert(qr.hidden, 'the member QR is not shown while the scanner invite is made');
    assertEqual(dlg.querySelector('[data-invite-status]').textContent, 'جارٍ تجهيز الدعوة…');
    const done = release;
    release = null;
    done();
    await waitFor(() => !qr.hidden && qr.querySelector('svg'), 'the scanner QR');
    // «رمز جديد» fails late, after a newer choice: no error toast for it.
    failNext = true;
    release = () => {};
    const again = dlg.querySelector('[data-act="invite-new"]');
    again.hidden = false;
    again.click();
    await sleep(20);
    const late = release;
    release = null;
    failNext = false;
    const member = dlg.querySelector('input[name="invite-role"][value="member"]');
    member.checked = true;
    member.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => !qr.hidden && api.calls.at(-1)[1].role === 'member', 'the member QR');
    failNext = true;
    late();
    await sleep(50);
    assert(![...document.querySelectorAll('.toast .toast-text')].some((t) => t.textContent === 'فشل قديم'), 'no stale error');
  });
});

test('roles (devices): badges رئيسي / مشرف / ماسح and the role actions send the role', async () => {
  const devices = [
    { id: 'd1', name: 'جوال الإمام', role: 'main', joinedAt: NOW - 1e7, lastSeen: NOW - 60_000, me: true },
    { id: 'd2', name: 'جوال المشرف', role: 'member', joinedAt: NOW - 1e6, lastSeen: NOW - 60_000, me: false },
    { id: 'd3', name: 'جوال الباب', role: 'scanner', joinedAt: NOW - 1e5, lastSeen: NOW - 60_000, me: false },
    { id: 'd4', name: 'جوال الإمام ٢', role: 'main', joinedAt: NOW - 1e4, lastSeen: NOW - 60_000, me: false },
  ];
  let fail = null;
  const api = stubApi({
    state: MAIN, devices,
    setDeviceRole: async (id, role) => {
      api.calls.push(['role', id, role]);
      if (fail) { const e = new Error(fail.message); e.code = fail.code; throw e; }
    },
  });
  await mainPanel(api, async (panel) => {
    const list = await waitFor(() => panel.querySelector('.sync-device-list'), 'device list');
    const row = (id) => list.querySelector(`[data-device="${id}"]`);
    assertEqual([...list.querySelectorAll('[data-role]')].map((b) => b.textContent), ['رئيسي', 'مشرف', 'ماسح', 'رئيسي']);
    assert(!row('d1').querySelector('[data-act]'), 'no actions on this device');
    assertEqual(texts(row('d2')), ['جعله رئيسياً', 'جعله ماسحاً', 'إزالة']);
    assertEqual(texts(row('d3')), ['جعله مشرفاً', 'إزالة']);
    assertEqual(texts(row('d4')), ['جعله مشرفاً', 'إزالة']);
    row('d2').querySelector('[data-act="make-scanner"]').click();
    let dlg = await waitFor(openModal, 'confirm');
    dlg.querySelector('[data-action="confirm"]').click();
    await waitFor(() => api.calls.some((c) => c[0] === 'role' && c[1] === 'd2'), 'PATCH sent');
    assertEqual(api.calls.find((c) => c[0] === 'role'), ['role', 'd2', 'scanner']);
    await waitFor(() => !openModal());
    await waitFor(() => list.isConnected ? row('d3') : panel.querySelector('[data-device="d3"]'), 'reloaded');
    panel.querySelector('[data-device="d3"] [data-act="make-member"]').click();
    dlg = await waitFor(openModal, 'confirm');
    dlg.querySelector('[data-action="confirm"]').click();
    await waitFor(() => api.calls.some((c) => c[0] === 'role' && c[1] === 'd3'), 'PATCH sent');
    assertEqual(api.calls.filter((c) => c[0] === 'role').pop(), ['role', 'd3', 'member']);
    await waitFor(() => !openModal());
    // An old app on that phone: the server's update_required message is shown.
    fail = { code: 'update_required', message: 'حدّث التطبيق على ذلك الجهاز ثم افتحه مرة، وبعدها اجعله ماسحاً' };
    (await waitFor(() => panel.querySelector('[data-device="d2"] [data-act="make-scanner"]'), 'row')).click();
    dlg = await waitFor(openModal, 'confirm');
    dlg.querySelector('[data-action="confirm"]').click();
    await waitFor(() => [...document.querySelectorAll('.toast .toast-text')].some((t) => t.textContent === fail.message), 'the message');
  });
});

test('roles (sync tab): a scanner device reads «ماسح» and has no main actions', async () => {
  const api = stubApi({ state: SCANNER });
  await mainPanel(api, async (panel) => {
    assertEqual(panel.dataset.state, 'scanner');
    assert(isScanner(), 'the gate knows');
    assert(panel.querySelector('[data-sync-device]').textContent.endsWith('— ماسح'));
    assert(!panel.querySelector('[data-act="sync-invite"]'), 'no invite');
    assertEqual(TEXT.scanner, 'ماسح');
  });
});
