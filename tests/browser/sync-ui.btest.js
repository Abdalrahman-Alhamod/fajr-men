// The sync UI (Task 9): the «المزامنة» tab in its states (a stubbed sync module), the invite QR and its countdown,
// the header dot, sync codes on the attendance camera, and the role-aware duplicates gate.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { syncPanel, _setSyncApi, TEXT, countdownText, uploadOutcome, UPLOAD_INCOMPLETE, PORTAL_TEXT, portalMessage, portalRefusedText } from '../../js/views/settings-sync.js';
import { render as renderSettings } from '../../js/views/settings.js';
import { createSyncIndicator, syncStatusText, pendingText, syncTone, ensureSyncedBeforeSend, _setSendApi } from '../../js/ui/sync-status.js';
import { render as renderToday } from '../../js/views/today.js';
import { render as renderHonor } from '../../js/views/honor.js';
import { render as renderReports } from '../../js/views/reports.js';
import { todayYmd, addDays } from '../../js/core/dates.js';
import { canResolveDuplicates, setSyncRole, syncRole, isScanner } from '../../js/ui/sync-gate.js';
import { handleScanText, _resetScanGate, render as renderScan, SYNC_CODE_TEXT } from '../../js/views/scan.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { closeAllModals } from '../../js/ui/dom.js';
import { encodeInvite, encodeRecovery, parseSyncCode, recoveryGroups } from '../../js/core/sync-code.js';
import { LIFECYCLE_TEXT, needsSyncBeforeSend as realNeeds } from '../../js/data/sync.js';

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
const SERVER = 'https://sync.example/';
const KEY = new Uint8Array(32).fill(7);
const NOW = 1_800_000_000_000;
const invite = (expiresAt) => encodeInvite({ server: SERVER, group: 'g1', secret: 's'.repeat(22), key: KEY, expiresAt });
const RECOVERY = encodeRecovery({ server: SERVER, group: 'g1', secret: 'r'.repeat(43), key: KEY });

const MAIN = { server: SERVER, group: 'g1', deviceId: 'd1', token: 't', role: 'main', deviceName: 'جوال الإمام', dataKey: KEY };
const MEMBER = { ...MAIN, role: 'member', deviceName: 'جوال المشرف ٢' };

/** A stubbed sync module: a status emitter and recorded calls. */
function stubApi({ state = null, status = { state: state ? 'idle' : 'off', lastSyncAt: null, pending: 0, error: null }, ...over } = {}) {
  const listeners = new Set();
  const calls = [];
  const api = {
    state,
    calls,
    now: () => NOW,
    syncStatus: () => ({ ...status }),
    onSyncStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    emit(s) { status = { ...status, ...s }; for (const fn of [...listeners]) fn({ ...status }); },
    listeners,
    getSyncState: async () => api.state,
    syncNow: async () => { calls.push(['syncNow']); return { ok: true }; },
    dismissSyncEnded: async () => { calls.push(['dismiss']); },
    listDevices: async () => [
      { id: 'd1', name: 'جوال الإمام', role: 'main', joinedAt: NOW - 1e7, lastSeen: NOW - 2 * 60_000, me: true },
      { id: 'd2', name: 'جوال المشرف ٢', role: 'member', joinedAt: NOW - 1e6, lastSeen: NOW - 5 * 60_000, me: false },
    ],
    createInvite: async () => { calls.push(['createInvite']); return { code: invite(NOW + 9 * 60_000 + 32_000), expiresAt: NOW + 9 * 60_000 + 32_000 }; },
    removeDevice: async (id) => { calls.push(['remove', id]); },
    promoteDevice: async (id) => { calls.push(['promote', id]); },
    leaveGroup: async () => { calls.push(['leave']); },
    deleteGroup: async () => { calls.push(['delete']); },
    reissueRecovery: async () => { calls.push(['reissue']); return RECOVERY; },
    createGroup: async () => { throw new Error('not stubbed'); },
    joinWithCode: async () => { throw new Error('not stubbed'); },
    startScanner: async () => ({ stop() {} }),
    defaultServer: '',
    ...over,
  };
  return api;
}

const names = [];
async function withPanel(api, fn) {
  const name = 'sync-ui-' + crypto.randomUUID();
  names.push(name);
  await repo.initRepo(name);
  _setSyncApi(api);
  const root = document.createElement('div');
  document.body.append(root);
  try {
    const panel = syncPanel();
    root.append(panel);
    await waitFor(() => panel.dataset.state, 'panel drawn');
    await fn(panel, root);
  } finally {
    closeAllModals();
    await sleep(220);
    for (const f of takeCleanups().reverse()) await f();
    root.remove();
    _setSyncApi(null);
    setSyncRole(null);
    repo.closeRepo();
    for (const n of names.splice(0)) {
      await new Promise((res) => { const q = indexedDB.deleteDatabase(n); q.onsuccess = q.onerror = q.onblocked = () => res(); });
    }
  }
}
const texts = (el) => [...el.querySelectorAll('button, a')].map((b) => b.textContent.trim());

async function decodeQr(container) {
  const svg = container.querySelector('svg');
  assert(svg, 'a QR svg');
  const url = URL.createObjectURL(new Blob([svg.outerHTML], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const size = 600;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size);
    ctx.drawImage(img, 0, 0, size, size);
    return jsQR(ctx.getImageData(0, 0, size, size).data, size, size)?.data ?? null;
  } finally { URL.revokeObjectURL(url); }
}

// ---------- the tab, off ----------

test('sync tab (off): the exact copy, the privacy note; create without a server opens the advanced options', async () => {
  await withPanel(stubApi(), async (panel) => {
    assertEqual(panel.dataset.state, 'off');
    const t = panel.textContent;
    for (const s of [TEXT.title, TEXT.intro, TEXT.privacy]) assert(t.includes(s), `copy: ${s}`);
    assertEqual(TEXT.title, 'مزامنة أجهزة المسجد');
    assertEqual(TEXT.intro, 'سجّلوا الحضور من أكثر من جوال، وتصبح البيانات واحدة على كل الأجهزة. تعمل دون إنترنت وتتزامن عند توفره.');
    assertEqual(TEXT.privacy, 'تُشفَّر بيانات المسجد على الجهاز قبل رفعها، فلا يستطيع أحد غير أجهزتكم قراءتها — ولا صاحب الخادم.');
    const create = panel.querySelector('[data-act="sync-create"]');
    assertEqual(create.textContent.trim(), 'إنشاء مزامنة للمسجد');
    assert(create.classList.contains('btn-primary'), 'create is the primary action');
    assertEqual(panel.querySelector('[data-act="sync-join"]').textContent.trim(), 'انضمام بمسح الرمز');
    assertEqual(panel.querySelector('[data-act="sync-paste"]').textContent.trim(), 'إدخال الرمز يدوياً');
    const adv = panel.querySelector('details.sync-advanced');
    assertEqual(adv.querySelector('summary').textContent.trim(), 'خيارات متقدمة');
    assert(!adv.open, 'advanced options collapsed');
    assert(adv.textContent.includes('عنوان خادم المزامنة'), 'server field inside the advanced options');
    assert(!/خادم|تشفير|مفتاح|token/i.test([...panel.children].map((c) => c.cloneNode(true)).map((c) => { c.querySelector('details')?.remove(); c.querySelector('.sync-privacy')?.remove(); return c.textContent; }).join(' ')), 'no technical words on the main path');
    create.click();
    await sleep(20);
    assert(adv.open, 'opened to ask for the server');
    assert(!panel.querySelector('[data-server-hint]').hidden, 'hint shown');
    assertEqual(panel.querySelector('[data-server-hint]').textContent, 'أدخل عنوان خادم المزامنة');
    assertEqual(panel.querySelector('[data-sync-server]').getAttribute('aria-describedby'), panel.querySelector('[data-server-hint]').id, 'the hint is announced with the field');
    assert(!openModal(), 'no dialog without a server');
    // The server entered is remembered on this device (never in backups).
    const input = panel.querySelector('[data-sync-server]');
    input.value = SERVER;
    input.dispatchEvent(new Event('change'));
    await waitFor(async () => true);
    await sleep(50);
    assertEqual((await repo.getSettings()).syncServer, SERVER);
    assert(!('syncServer' in (await repo.exportBackup()).settings), 'not in backups');
  });
});

test('sync tab (off): the removal note is shown until «حسناً»', async () => {
  const api = stubApi({ status: { state: 'off', lastSyncAt: null, pending: 0, error: 'removed' } });
  await withPanel(api, async (panel) => {
    const note = panel.querySelector('[data-sync-removed]');
    assert(note, 'removed note');
    assertEqual(note.querySelector('.grow').textContent, 'أُزيل هذا الجهاز من مزامنة المسجد — بياناته باقية على الجهاز');
    note.querySelector('button').click();
    await waitFor(() => api.calls.some((c) => c[0] === 'dismiss'), 'dismissSyncEnded');
    api.emit({ error: null });
    await waitFor(() => !panel.querySelector('[data-sync-removed]'), 'note gone');
  });
});

test('sync tab (off): a deleted group has its own note (final #11)', async () => {
  const api = stubApi({ status: { state: 'off', lastSyncAt: null, pending: 0, error: 'group_deleted' } });
  await withPanel(api, async (panel) => {
    const note = panel.querySelector('[data-sync-removed]');
    assert(note, 'note');
    assertEqual(note.querySelector('.grow').textContent, 'حُذفت مزامنة هذا المسجد — البيانات باقية على هذا الجهاز');
    note.querySelector('button').click();
    await waitFor(() => api.calls.some((c) => c[0] === 'dismiss'), 'dismissSyncEnded');
  });
});

// ---------- creating ----------

test('sync tab (creating): name required; the recovery sheet comes as soon as the group exists, the upload goes on', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const seen = [];
  const api = stubApi({
    defaultServer: SERVER,
    async createGroup({ server, deviceName, onProgress }) {
      seen.push([server, deviceName]);
      onProgress({ phase: 'prepare' });
      await sleep(10);
      api.state = { ...MAIN, deviceName };
      onProgress({ phase: 'ready', recoveryCode: RECOVERY });
      onProgress({ phase: 'upload', done: 0, total: 10 });
      onProgress({ phase: 'upload', done: 3, total: 10 });
      await gate;
      onProgress({ phase: 'upload', done: 10, total: 10 });
      return { recoveryCode: RECOVERY };
    },
  });
  await withPanel(api, async (panel) => {
    panel.querySelector('[data-act="sync-create"]').click();
    const dlg = await waitFor(openModal, 'create dialog');
    const field = dlg.querySelector('[data-sync-name]');
    assertEqual(field.value, '', 'no made-up default name');
    assertEqual(field.placeholder, 'جوال المشرف ١');
    assertEqual(dlg.querySelector(`label[for="${field.id}"]`).textContent, 'اسم هذا الجهاز');
    dlg.querySelector('[data-action="create"]').click();
    await sleep(10);
    assert(dlg.textContent.includes('اكتب اسماً لهذا الجهاز'), 'a name is required');
    assertEqual(seen.length, 0);
    field.value = 'جوال الإمام';
    dlg.querySelector('[data-action="create"]').click();
    await sleep(5);
    await waitFor(() => dlg.querySelector('[data-recovery]'), 'recovery sheet before the upload ends');
    await sleep(80);
    assert(dlg.contains(document.activeElement) && document.activeElement !== document.body, 'focus stays in the dialog across steps');
    assertEqual(document.activeElement.dataset.action, 'saved', 'focus on «تم الحفظ»');
    assertEqual(seen[0], [SERVER, 'جوال الإمام']);
    assertEqual(dlg.querySelector('.modal-title').textContent, 'احفظ رمز الاسترداد');
    assert(dlg.textContent.includes('إن ضاع هذا الجوال، هذا الرمز يعيد لك التحكم في مزامنة المسجد. من يملكه يتحكم فيها — احفظه في مكان آمن.'), 'sheet text');
    const btns = texts(dlg);
    for (const b of ['طباعة', 'نسخ', 'تم الحفظ']) assert(btns.includes(b), `button ${b}: ${btns}`);
    assertEqual(dlg.querySelector('[data-sync-progress]').textContent.trim(), 'جارٍ رفع البيانات… ٣٠٪');
    const printed = dlg.querySelector('[data-recovery-text]').textContent;
    assertEqual(printed, recoveryGroups(RECOVERY));
    assertEqual(parseSyncCode(printed)?.type, 'recovery', 'the printable text is a working code');
    assertEqual(await decodeQr(dlg.querySelector('.sync-qr')), RECOVERY, 'the QR holds the code');
    release();
    await waitFor(() => dlg.querySelector('[data-sync-progress]').classList.contains('is-done'), 'upload finished');
    dlg.querySelector('[data-action="saved"]').click();
    await waitFor(() => !openModal(), 'closed');
    await waitFor(() => panel.dataset.state === 'main', 'redrawn as main');
  });
});

// ---------- on ----------

test('sync tab (on, member): status lines, «مزامنة الآن», no device actions, no reset button', async () => {
  const api = stubApi({ state: MEMBER, status: { state: 'idle', lastSyncAt: NOW - 2 * 60_000 - 5000, pending: 3, error: null } });
  await withPanel(api, async (panel) => {
    assertEqual(panel.dataset.state, 'member');
    assertEqual(panel.querySelector('[data-sync-status]').textContent, 'آخر مزامنة: قبل دقيقتين');
    assertEqual(panel.querySelector('[data-sync-pending]').textContent, '٣ تغييرات بانتظار الرفع');
    const now = panel.querySelector('[data-act="sync-now"]');
    assertEqual(now.textContent.trim(), 'مزامنة الآن');
    now.click();
    await waitFor(() => api.calls.some((c) => c[0] === 'syncNow'), 'syncNow');
    assert(!panel.querySelector('[data-act="sync-invite"]'), 'no «إضافة جهاز»');
    assert(!panel.querySelector('[data-sync-devices]'), 'no device list');
    assert(!panel.querySelector('[data-act="sync-recovery"]') && !panel.querySelector('[data-act="sync-delete"]'), 'no main actions');
    assertEqual(panel.querySelector('[data-act="sync-leave"]').textContent.trim(), 'الخروج من المزامنة');
    assert(!panel.querySelector('[data-sync-server]'), 'the server field is only for before create or join');
    assert(panel.textContent.includes(TEXT.privacy), 'privacy note');
    assert(!canResolveDuplicates(), 'a member does not resolve duplicates');
    api.emit({ state: 'error', error: 'offline', pending: 0 });
    await waitFor(() => panel.querySelector('[data-sync-status]').textContent === 'لا يوجد إنترنت — ستتم المزامنة تلقائياً لاحقاً', 'offline line');
    assert(panel.querySelector('[data-sync-pending]').hidden, 'nothing pending');
    api.emit({ state: 'idle', error: 'too_large' });
    await waitFor(() => !panel.querySelector('[data-sync-too-large]').hidden, 'too_large note');
    assert(panel.querySelector('[data-sync-too-large]').textContent.includes('بعض البيانات كبيرة جداً ولم تُرفع'));
  });
  // The data tab of a member has no «تصفير الحضور».
  const name = 'sync-ui-' + crypto.randomUUID();
  await repo.initRepo(name);
  _setSyncApi(stubApi({ state: MEMBER }));
  const root = document.createElement('div');
  document.body.append(root);
  try {
    await repo.setSyncState({ ...MEMBER, lastSeq: 0, lastPushAt: null, lastPullAt: null, lastError: null, sessionPulledAfter: 0 });
    await renderSettings(root, { tab: 'data' });
    assert(root.querySelector('[data-act="backup"]'), 'data tab drawn');
    assert(!root.querySelector('[data-act="reset"]'), 'no reset button for a member');
    assert(root.querySelector('[data-settings-tab="sync"]'), 'a «المزامنة» tab');
    assertEqual(root.querySelector('[data-settings-tab="sync"]').textContent.trim(), 'المزامنة');
  } finally {
    for (const f of takeCleanups().reverse()) await f();
    root.remove();
    _setSyncApi(null);
    setSyncRole(null);
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
});

test('sync tab (on, main): devices with roles and last sync, remove and promote with their confirmations, advanced actions', async () => {
  const api = stubApi({ state: MAIN, status: { state: 'idle', lastSyncAt: NOW - 30_000, pending: 0, error: null } });
  await withPanel(api, async (panel) => {
    assertEqual(panel.dataset.state, 'main');
    assert(canResolveDuplicates(), 'a main resolves duplicates');
    assertEqual(panel.querySelector('[data-sync-status]').textContent, 'آخر مزامنة: الآن');
    assert(panel.querySelector('[data-sync-pending]').hidden, 'nothing pending');
    assertEqual(panel.querySelector('[data-act="sync-invite"]').textContent.trim(), 'إضافة جهاز');
    const list = await waitFor(() => panel.querySelector('.sync-device-list'), 'device list');
    assert(panel.textContent.includes('الأجهزة'), 'devices title');
    const rows = [...list.querySelectorAll('[data-device]')];
    assertEqual(rows.map((r) => r.querySelector('[data-role]').textContent), ['رئيسي', 'مشرف']);
    assert(rows[1].textContent.includes('آخر ظهور: قبل ٥ دقائق'), 'last seen of a device (the server notes it hourly)');
    assert(!rows[0].querySelector('[data-act]'), 'no actions on this device');
    assertEqual(texts(rows[1]), ['جعله رئيسياً', 'جعله ماسحاً', 'إزالة']);
    rows[1].querySelector('[data-act="remove"]').click();
    let dlg = await waitFor(openModal, 'remove confirm');
    assert(dlg.textContent.includes('سيتوقف هذا الجهاز عن المزامنة فوراً. بياناته على الجهاز تبقى.'), 'remove confirmation');
    dlg.querySelector('[data-action="confirm"]').click();
    await waitFor(() => api.calls.some((c) => c[0] === 'remove' && c[1] === 'd2'), 'removed');
    await waitFor(() => !openModal());
    const row2 = await waitFor(() => panel.querySelector('[data-device="d2"] [data-act="promote"]'), 'list reloaded');
    row2.click();
    dlg = await waitFor(openModal, 'promote confirm');
    dlg.querySelector('[data-action="confirm"]').click();
    await waitFor(() => api.calls.some((c) => c[0] === 'promote' && c[1] === 'd2'), 'promoted');
    await waitFor(() => !openModal());
    // Advanced: a new recovery code (warning first), delete, leave.
    const adv = panel.querySelector('details.sync-advanced');
    assert(!adv.open, 'collapsed');
    assertEqual(texts(adv).filter((x) => x !== 'خيارات متقدمة'), ['رمز استرداد جديد', 'حذف مزامنة المسجد', 'الخروج من المزامنة']);
    adv.open = true;
    adv.querySelector('[data-act="sync-recovery"]').click();
    dlg = await waitFor(openModal, 'recovery confirm');
    assert(dlg.textContent.includes('سيتوقف الرمز القديم عن العمل'), 'old code warning');
    dlg.querySelector('[data-action="confirm"]').click();
    dlg = await waitFor(() => openModal()?.querySelector('[data-recovery]') && openModal(), 'recovery sheet');
    assertEqual(dlg.querySelector('.modal-title').textContent, 'احفظ رمز الاسترداد');
    dlg.querySelector('[data-action="done"]').click();
    await waitFor(() => !openModal());
  });
});

test('sync tab: the sole main leaving gets the guidance; a main-only call refused as forbidden redraws as member', async () => {
  const err = (code, message) => Object.assign(new Error(message), { code });
  const api = stubApi({
    state: MAIN,
    leaveGroup: async () => { throw err('last_main', LIFECYCLE_TEXT.sole_main); },
    createInvite: async () => { api.state = { ...MAIN, role: 'member' }; throw err('forbidden', LIFECYCLE_TEXT.forbidden); },
  });
  await withPanel(api, async (panel) => {
    panel.querySelector('[data-act="sync-leave"]').click();
    let dlg = await waitFor(openModal, 'leave confirm');
    dlg.querySelector('[data-action="confirm"]').click();
    dlg = await waitFor(() => openModal()?.textContent.includes('أنت الجهاز الرئيسي الوحيد') && openModal(), 'guidance');
    assert(dlg.textContent.includes('أنت الجهاز الرئيسي الوحيد — اجعل جهازاً آخر رئيسياً أولاً، أو احذف مزامنة المسجد'));
    dlg.querySelector('[data-action="ok"]').click();
    await waitFor(() => !openModal());
    panel.querySelector('[data-act="sync-invite"]').click();
    (await waitFor(openModal, 'invite dialog')).querySelector('input[name="invite-role"][value="member"]').click();
    await waitFor(() => panel.dataset.state === 'member', 'redrawn as member');
    await waitFor(() => !openModal(), 'the invite dialog closes');
    assert(document.querySelector('#toasts')?.textContent.includes('لم يعد هذا الجهاز رئيسياً'), 'the toast says why');
    assert(!panel.querySelector('[data-act="sync-invite"]'));
  });
});

test('sync tab: a leave or delete the server cannot answer offers «الخروج على هذا الجهاز»; a refusal keeps sync on', async () => {
  const err = (code, message) => Object.assign(new Error(message), { code });
  for (const [act, call] of [['sync-leave', 'leaveGroup'], ['sync-delete', 'deleteGroup']]) {
    const api = stubApi({
      state: MAIN,
      [call]: async () => { api.calls.push([call]); throw err('unreachable', LIFECYCLE_TEXT.unreachable); },
      leaveLocally: async () => { api.calls.push(['local']); api.state = null; },
    });
    await withPanel(api, async (panel) => {
      // First time: the local leave is declined; sync stays on.
      panel.querySelector(`[data-act="${act}"]`).click();
      let dlg = await waitFor(openModal, 'confirm');
      dlg.querySelector('[data-action="confirm"]').click();
      dlg = await waitFor(() => openModal()?.textContent.includes('تعذّر الوصول إلى خادم المزامنة. الخروج من المزامنة على هذا الجهاز فقط؟') && openModal(), 'local offer');
      assertEqual(dlg.querySelector('[data-action="confirm"]').textContent.trim(), 'الخروج على هذا الجهاز');
      dlg.querySelector('[data-action="cancel"]').click();
      await waitFor(() => !openModal());
      assert(!api.calls.some((c) => c[0] === 'local'), `${act}: declined`);
      assertEqual(panel.dataset.state, 'main');
      // Second time: accepted → off.
      panel.querySelector(`[data-act="${act}"]`).click();
      dlg = await waitFor(openModal, 'confirm 2');
      dlg.querySelector('[data-action="confirm"]').click();
      dlg = await waitFor(() => openModal()?.textContent.includes('الخروج من المزامنة على هذا الجهاز فقط') && openModal(), 'local offer 2');
      dlg.querySelector('[data-action="confirm"]').click();
      await waitFor(() => panel.dataset.state === 'off', `${act}: off after the local leave`);
      assertEqual(api.calls.filter((c) => c[0] === 'local').length, 1);
      assert(!panel.querySelector('[data-sync-removed]'), 'no removed notice');
    });
  }
  // Another failure (not reachability) only shows its message.
  const api = stubApi({ state: MAIN, leaveGroup: async () => { throw err('rate_limited', LIFECYCLE_TEXT.rate_limited); }, leaveLocally: async () => { api.calls.push(['local']); } });
  await withPanel(api, async (panel) => {
    panel.querySelector('[data-act="sync-leave"]').click();
    const dlg = await waitFor(openModal, 'confirm');
    dlg.querySelector('[data-action="confirm"]').click();
    await waitFor(() => !openModal() && document.querySelector('#toasts')?.textContent.includes(LIFECYCLE_TEXT.rate_limited), 'toast only');
    assert(!api.calls.some((c) => c[0] === 'local'));
  });
});

test('sync tab (final #12): offline, the leave says «اتصل بالإنترنت ثم حاول» and offers nothing; a sole main is warned', async () => {
  const err = (code, message) => Object.assign(new Error(message), { code });
  // This phone offline: no local-leave offer.
  const off = stubApi({ state: MAIN, leaveGroup: async () => { throw err('offline', LIFECYCLE_TEXT.unreachable); }, leaveLocally: async () => { off.calls.push(['local']); } });
  await withPanel(off, async (panel) => {
    panel.querySelector('[data-act="sync-leave"]').click();
    (await waitFor(openModal, 'confirm')).querySelector('[data-action="confirm"]').click();
    await waitFor(() => !openModal() && document.querySelector('#toasts')?.textContent.includes('اتصل بالإنترنت ثم حاول'), 'go-online toast');
    assert(!off.calls.some((c) => c[0] === 'local'), 'no local leave');
  });
  // The server is gone and this is the only main: the offer says the group stays without one.
  const sole = stubApi({ state: MAIN, deleteGroup: async () => { throw err('unreachable', LIFECYCLE_TEXT.unreachable); } });
  await withPanel(sole, async (panel) => {
    await waitFor(() => panel.querySelector('.sync-device-list'), 'devices listed');
    panel.querySelector('[data-act="sync-delete"]').click();
    (await waitFor(openModal, 'confirm')).querySelector('[data-action="confirm"]').click();
    const dlg = await waitFor(() => openModal()?.textContent.includes('الخروج من المزامنة على هذا الجهاز فقط') && openModal(), 'local offer');
    assert(dlg.textContent.includes('هذا الجهاز هو الرئيسي الوحيد'), 'sole-main warning');
    assert(dlg.textContent.includes('رمز الاسترداد'), 'the recovery code is the way back');
    dlg.querySelector('[data-action="cancel"]').click();
  });
  // Another main is known: no warning.
  const two = stubApi({
    state: MAIN,
    deleteGroup: async () => { throw err('unreachable', LIFECYCLE_TEXT.unreachable); },
    listDevices: async () => [
      { id: 'd1', name: 'جوال الإمام', role: 'main', joinedAt: NOW - 1e7, lastSeen: NOW, me: true },
      { id: 'd3', name: 'جوال المؤذن', role: 'main', joinedAt: NOW - 1e6, lastSeen: NOW, me: false },
    ],
  });
  await withPanel(two, async (panel) => {
    await waitFor(() => panel.querySelector('.sync-device-list'), 'devices listed');
    panel.querySelector('[data-act="sync-delete"]').click();
    (await waitFor(openModal, 'confirm')).querySelector('[data-action="confirm"]').click();
    const dlg = await waitFor(() => openModal()?.textContent.includes('الخروج من المزامنة على هذا الجهاز فقط') && openModal(), 'local offer');
    assert(!dlg.textContent.includes('الرئيسي الوحيد'), 'no warning');
    dlg.querySelector('[data-action="cancel"]').click();
  });
});

// ---------- invite ----------

test('sync tab: the invite QR decodes to a join code; the countdown runs out and offers a new code', async () => {
  let now = NOW;
  let n = 0;
  const api = stubApi({
    state: MAIN,
    now: () => now,
    createInvite: async () => { n++; const expiresAt = now + (n === 1 ? 9 * 60_000 + 32_000 : 10 * 60_000); return { code: invite(expiresAt), expiresAt }; },
  });
  await withPanel(api, async (panel) => {
    panel.querySelector('[data-act="sync-invite"]').click();
    const dlg = await waitFor(openModal, 'invite dialog');
    assertEqual(dlg.querySelector('.modal-title').textContent, 'إضافة جهاز');
    dlg.querySelector('input[name="invite-role"][value="member"]').click();
    await waitFor(() => dlg.querySelector('[data-invite-qr] svg'), 'the QR');
    assert(dlg.textContent.includes('امسح هذا الرمز من الجوال الجديد: الإعدادات ← المزامنة ← انضمام بمسح الرمز'), 'invite text');
    assertEqual(dlg.querySelector('[data-countdown]').textContent, 'ينتهي بعد ٩:٣٢');
    const text = await decodeQr(dlg.querySelector('[data-invite-qr]'));
    const code = parseSyncCode(text);
    assertEqual([code?.type, code?.group, code?.server], ['invite', 'g1', SERVER]);
    now += 10 * 60_000;
    await waitFor(() => dlg.querySelector('[data-countdown]').textContent === 'انتهت الصلاحية', 'expired', 3000);
    assert(!dlg.querySelector('[data-invite-qr] svg'), 'no QR once expired');
    const again = dlg.querySelector('[data-act="invite-new"]');
    assert(!again.hidden);
    assertEqual(again.textContent, 'رمز جديد');
    again.click();
    await waitFor(() => dlg.querySelector('[data-invite-qr] svg'), 'a new QR');
    assertEqual(dlg.querySelector('[data-countdown]').textContent, 'ينتهي بعد ١٠:٠٠');
    assertEqual(n, 2);
  });
  assertEqual(countdownText(61_000), '١:٠١');
});

// ---------- «بوابة الأهل» ----------

const PORTAL = new URL('parent/', new URL('.', location.href)).href;

test('portal card: on every role with sync on, absent with sync off; the exact line, the link with #s= only off the default server', async () => {
  for (const state of [MAIN, MEMBER, { ...MAIN, role: 'scanner' }]) {
    await withPanel(stubApi({ state, defaultServer: 'https://default.example' }), async (panel) => {
      const card = await waitFor(() => panel.querySelector('[data-portal-card]'), `portal card (${state.role})`);
      assertEqual(card.querySelector('.card-title').textContent, 'بوابة الأهل');
      assertEqual(card.querySelector('.portal-line').textContent, 'يمسح وليّ الأمر بطاقة ابنه من البوابة فيرى حضوره، ومن يحمل البطاقة يرى حضور الطالب');
      assertEqual(card.querySelector('[data-portal-link]').textContent, `${PORTAL}#s=${encodeURIComponent(SERVER)}`, 'a self-hosted server goes in the link');
      assertEqual(texts(card), ['مشاركة الرابط', 'نسخ الرابط', 'عرض الرمز']);
      assert(card.querySelector('[data-portal-refused]').hidden, 'no warning');
    });
  }
  await withPanel(stubApi({ state: MAIN, defaultServer: SERVER }), async (panel) => {
    const card = await waitFor(() => panel.querySelector('[data-portal-card]'), 'portal card');
    assertEqual(card.querySelector('[data-portal-link]').textContent, PORTAL, 'the default server: no #s=');
  });
  await withPanel(stubApi({ state: null }), async (panel) => {
    assertEqual(panel.dataset.state, 'off');
    assert(!panel.querySelector('[data-portal-card]'), 'no portal card without sync');
  });
});

test('portal card: «مشاركة الرابط» uses the share sheet, else WhatsApp with the ready message; «نسخ الرابط» copies it', async () => {
  const realShare = Object.getOwnPropertyDescriptor(navigator, 'share');
  const realOpen = window.open;
  const realClip = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const shared = [], opened = [], copied = [];
  try {
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => { shared.push(d); } });
    window.open = (u) => { opened.push(String(u)); return null; };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { copied.push(t); } } });
    await withPanel(stubApi({ state: MAIN, defaultServer: SERVER }), async (panel) => {
      await repo.saveSettings({ mosqueName: 'مسجد النور' });
      const card = await waitFor(() => panel.querySelector('[data-portal-card]'), 'portal card');
      card.querySelector('[data-act="portal-share"]').click();
      await waitFor(() => shared.length, 'shared');
      assertEqual(shared[0].text, portalMessage(PORTAL, 'مسجد النور'));
      assert(shared[0].text.endsWith(`\n${PORTAL}`) && shared[0].text.includes('في مسجد النور') && shared[0].text.includes('«بوابة الأهل»'), shared[0].text);
      // no share sheet (a laptop): WhatsApp opens with the message
      Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
      card.querySelector('[data-act="portal-share"]').click();
      await waitFor(() => opened.length, 'whatsapp opened');
      assert(opened[0].includes('wa.me') || opened[0].includes('whatsapp'), opened[0]);
      assert(decodeURIComponent(opened[0]).includes(PORTAL), 'the link in the message');
      card.querySelector('[data-act="portal-copy"]').click();
      await waitFor(() => copied.length, 'copied');
      assertEqual(copied, [PORTAL]);
      await waitFor(() => [...document.querySelectorAll('#toasts .toast-text, .toast-text')].some((t) => t.textContent === 'تم نسخ الرابط'), 'the toast');
    });
  } finally {
    if (realShare) Object.defineProperty(navigator, 'share', realShare); else delete navigator.share;
    if (realClip) Object.defineProperty(navigator, 'clipboard', realClip); else delete navigator.clipboard;
    window.open = realOpen;
  }
});

test('portal card: «عرض الرمز» shows a large QR of the link that decodes to it, and closes', async () => {
  await withPanel(stubApi({ state: MEMBER, defaultServer: 'https://default.example' }), async (panel) => {
    const card = await waitFor(() => panel.querySelector('[data-portal-card]'), 'portal card');
    card.querySelector('[data-act="portal-qr"]').click();
    const dlg = await waitFor(openModal, 'the QR dialog');
    assertEqual(dlg.querySelector('.modal-title').textContent, 'بوابة الأهل');
    const qr = dlg.querySelector('[data-portal-qr]');
    assertEqual(await decodeQr(qr), `${PORTAL}#s=${encodeURIComponent(SERVER)}`);
    assert(qr.getAttribute('aria-label').startsWith('رمز بوابة الأهل'), 'a labelled image');
    assertEqual(dlg.querySelector('.portal-qr-link').textContent, PORTAL.replace(/^https?:\/\//, '').replace(/\/$/, ''));
    dlg.querySelector('[data-action="close"]').click();
    await waitFor(() => !openModal(), 'closed');
  });
});

test('portal card: pages refused by the server (a pid held by another group) are counted, with a hint', async () => {
  await withPanel(stubApi({ state: MAIN, parentRefused: async () => 3 }), async (panel) => {
    const warn = await waitFor(() => { const w = panel.querySelector('[data-portal-refused]'); return w && !w.hidden && w; }, 'warning');
    assertEqual(warn.querySelector('.portal-refused-line').textContent, 'تعذّر نشر صفحات ٣ من الطلاب لأن رمزها محجوز على الخادم');
    assertEqual(warn.querySelector('.portal-refused-hint').textContent, PORTAL_TEXT.refusedHint);
  });
  assertEqual(portalRefusedText(12), 'تعذّر نشر صفحات ١٢ من الطلاب لأن رمزها محجوز على الخادم');
});

// ---------- joining ----------

test('sync tab (join): the scanner refuses a non-sync code, then a join code asks for the name and joins', async () => {
  let onText = null;
  let stopped = 0;
  const joined = [];
  const code = invite(NOW + 600_000);
  const api = stubApi({
    startScanner: async (video, fn) => { onText = fn; return { stop() { stopped++; } }; },
    async joinWithCode(text, { deviceName, onProgress }) {
      joined.push([text, deviceName]);
      onProgress({ phase: 'upload', done: 1, total: 2 });
      api.state = { ...MEMBER, deviceName };
      return { role: 'member' };
    },
  });
  await withPanel(api, async (panel) => {
    panel.querySelector('[data-act="sync-join"]').click();
    const dlg = await waitFor(openModal, 'scanner dialog');
    await waitFor(() => onText, 'scanner started');
    assert(dlg.querySelector('video'), 'a camera view');
    onText('FAJR1|ABCDEF|خالد');
    await waitFor(() => dlg.querySelector('[data-scan-msg]').textContent === 'هذا ليس رمز انضمام', 'not a join code');
    onText(code);
    const field = await waitFor(() => dlg.querySelector('[data-sync-name]'), 'name step');
    assertEqual(stopped, 1, 'camera stopped');
    field.value = 'جوال المشرف ٢';
    dlg.querySelector('[data-action="join"]').click();
    await waitFor(() => !openModal(), 'closed after joining');
    assertEqual(joined, [[code, 'جوال المشرف ٢']]);
    await waitFor(() => panel.dataset.state === 'member', 'redrawn as member');
  });
});

test('sync tab (join): manual entry is a paste field taking the full code or the printable groups; recovery shows the new code', async () => {
  const joined = [];
  const api = stubApi({
    async joinWithCode(text, { deviceName, onProgress }) {
      joined.push(text);
      if (joined.length === 1) throw Object.assign(new Error(LIFECYCLE_TEXT.invalid_code), { code: 'invalid_code' });
      onProgress({ phase: 'ready', recoveryCode: RECOVERY });
      api.state = { ...MAIN, deviceName };
      return { role: 'main', recoveryCode: RECOVERY };
    },
  });
  await withPanel(api, async (panel) => {
    panel.querySelector('[data-act="sync-paste"]').click();
    const dlg = await waitFor(openModal, 'paste dialog');
    const area = dlg.querySelector('textarea[data-sync-paste]');
    assert(area, 'a paste field (textarea)');
    area.value = 'hello';
    dlg.querySelector('[data-action="next"]').click();
    await waitFor(() => dlg.textContent.includes('رمز غير صالح'), 'invalid');
    const groups = recoveryGroups(RECOVERY);
    area.value = `\n${groups}\n`;
    dlg.querySelector('[data-action="next"]').click();
    let field = await waitFor(() => dlg.querySelector('[data-sync-name]'), 'name step');
    field.value = 'جوالي';
    dlg.querySelector('[data-action="join"]').click();
    await waitFor(() => dlg.querySelector('[data-sync-name]') && dlg.textContent.includes('رمز غير صالح'), 'error back on the name step');
    field = dlg.querySelector('[data-sync-name]');
    field.value = 'جوالي';
    dlg.querySelector('[data-action="join"]').click();
    await waitFor(() => dlg.querySelector('[data-recovery]'), 'new recovery code shown');
    assertEqual(joined[1], groups.trim());
    dlg.querySelector('[data-action="saved"]').click();
    await waitFor(() => !openModal());
  });
});

// ---------- header dot ----------

test('sync dot: hidden when off; colour and accessible name follow onSyncStatus', async () => {
  let now = NOW;
  const api = stubApi();
  const ind = createSyncIndicator({ api, now: () => now });
  try {
    assert(ind.el.hidden, 'hidden while off');
    assertEqual(ind.el.getAttribute('href'), '#/settings?tab=sync');
    const dot = ind.el.querySelector('.sync-dot');
    api.state = MAIN;
    api.emit({ state: 'idle', lastSyncAt: now - 2 * 60_000, pending: 0, error: null });
    assert(!ind.el.hidden, 'shown');
    assertEqual(dot.dataset.tone, 'ok');
    assertEqual(ind.el.getAttribute('aria-label'), 'آخر مزامنة: قبل دقيقتين');
    api.emit({ pending: 3 });
    assertEqual(dot.dataset.tone, 'warn');
    assertEqual(ind.el.getAttribute('aria-label'), 'آخر مزامنة: قبل دقيقتين، ٣ تغييرات بانتظار الرفع');
    api.emit({ pending: 0, state: 'error', error: 'offline' });
    assertEqual(dot.dataset.tone, 'warn');
    assertEqual(ind.el.getAttribute('aria-label'), 'لا يوجد إنترنت — ستتم المزامنة تلقائياً لاحقاً');
    api.emit({ error: 'unreachable' });
    assertEqual(dot.dataset.tone, 'error');
    api.emit({ state: 'idle', error: null });
    assertEqual(dot.dataset.tone, 'ok');
    now += 11 * 60_000;
    ind.paint();
    assertEqual(dot.dataset.tone, 'warn', 'not synced in the last 10 minutes');
    api.emit({ state: 'running' });
    assert(dot.classList.contains('is-running'));
    assertEqual(ind.el.getAttribute('aria-label'), 'جارٍ المزامنة…');
    api.emit({ state: 'off', error: 'removed' });
    assert(ind.el.hidden, 'hidden again');
  } finally { ind.destroy(); setSyncRole(null); }
  assertEqual(api.listeners.size, 0, 'unsubscribed');
  assertEqual(syncStatusText({ state: 'idle', lastSyncAt: null, pending: 0, error: null }), 'لم تتم المزامنة بعد');
  assertEqual(pendingText(1), 'تغيير واحد بانتظار الرفع');
  assertEqual(syncTone({ state: 'off', lastSyncAt: null, pending: 0, error: null }), null);
});

test('sync gate: duplicates are resolved with sync off or on a main, not on a member', () => {
  setSyncRole(null);
  assert(canResolveDuplicates());
  setSyncRole('main');
  assert(canResolveDuplicates());
  setSyncRole('member');
  assert(!canResolveDuplicates());
  setSyncRole(null);
});

// ---------- attendance camera ----------

test('scan view: a sync code shown to the attendance camera records nothing and says where to use it', async () => {
  const name = 'sync-ui-scan-' + crypto.randomUUID();
  await repo.initRepo(name);
  _resetScanGate();
  const root = document.createElement('div');
  document.body.append(root);
  try {
    await renderScan(root, {});
    assertEqual(await handleScanText(invite(NOW), Date.now()), 'sync-code');
    assertEqual(await handleScanText(RECOVERY, Date.now()), 'sync-code');
    assertEqual((await repo.listStudents()).length, 0, 'no student created');
    assertEqual((await repo.listAttendance()).length, 0, 'nothing recorded');
    const banner = root.querySelector('.scan-banner');
    assert(banner.classList.contains('is-info') && !banner.classList.contains('is-error'), 'an info banner, not an error');
    assertEqual(banner.querySelector('.scan-banner-text').textContent, 'هذا رمز انضمام للمزامنة — افتحه من الإعدادات ← المزامنة');
    assertEqual(SYNC_CODE_TEXT, 'هذا رمز انضمام للمزامنة — افتحه من الإعدادات ← المزامنة');
  } finally {
    for (const f of takeCleanups().reverse()) await f();
    root.remove();
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
});

// ---------- fix round 1 ----------

test('sync dot (r1 #1): the role is read from the stored state before sync starts (status still off)', async () => {
  const api = stubApi({ state: MEMBER }); // status 'off': startSync has not published yet
  setSyncRole(null);
  const ind = createSyncIndicator({ api, now: () => NOW });
  try {
    await ind.ready;
    assert(!canResolveDuplicates(), 'a member at launch cannot resolve duplicates');
    api.state = null;
    api.emit({ state: 'off' });
    await waitFor(() => canResolveDuplicates(), 'sync off again');
  } finally { ind.destroy(); setSyncRole(null); }
});

test('sync tab (r1 #2): an upload that did not finish never says «تم رفع البيانات»', async () => {
  assertEqual(uploadOutcome({ error: null, pending: 0 }), '');
  assertEqual(uploadOutcome({ error: 'offline', pending: 4 }), 'لا يوجد إنترنت — ستتم المزامنة تلقائياً لاحقاً');
  assertEqual(uploadOutcome({ error: 'unreachable', pending: 4 }), 'لا يوجد إنترنت — ستتم المزامنة تلقائياً لاحقاً');
  assertEqual(uploadOutcome({ error: 'rate_limited', pending: 4 }), UPLOAD_INCOMPLETE);
  assertEqual(uploadOutcome({ error: null, pending: 2 }), UPLOAD_INCOMPLETE);
  assertEqual(UPLOAD_INCOMPLETE, 'لم يكتمل الرفع — ستتم المحاولة تلقائياً');
  const api = stubApi({
    defaultServer: SERVER,
    async createGroup({ deviceName, onProgress }) {
      api.state = { ...MAIN, deviceName };
      onProgress({ phase: 'ready', recoveryCode: RECOVERY });
      onProgress({ phase: 'upload', done: 0, total: 10 });
      api.emit({ state: 'error', error: 'offline', pending: 10 });
      return { recoveryCode: RECOVERY };
    },
  });
  await withPanel(api, async (panel) => {
    document.getElementById('toasts')?.replaceChildren();
    panel.querySelector('[data-act="sync-create"]').click();
    const dlg = await waitFor(openModal, 'create dialog');
    dlg.querySelector('[data-sync-name]').value = 'جوال الإمام';
    dlg.querySelector('[data-action="create"]').click();
    const prog = await waitFor(() => dlg.querySelector('[data-sync-progress].is-incomplete'), 'incomplete upload');
    assertEqual(prog.querySelector('.sync-progress-label').textContent, 'لا يوجد إنترنت — ستتم المزامنة تلقائياً لاحقاً');
    assert(!prog.classList.contains('is-done'), 'not done');
    assert(!dlg.textContent.includes('تم رفع البيانات'), 'no success line');
    const toasts = document.getElementById('toasts').textContent;
    assert(toasts.includes('لا يوجد إنترنت') && !toasts.includes('تم إنشاء مزامنة المسجد'), `no success toast: ${toasts}`);
  });
});

test('sync tab (r1 #4): a camera that starts after the switch to manual entry is stopped, and its codes ignored', async () => {
  let onText = null, stopped = 0, release;
  const late = new Promise((r) => { release = r; });
  const api = stubApi({
    startScanner: async (video, fn) => { onText = fn; await late; return { stop() { stopped++; } }; },
  });
  await withPanel(api, async (panel) => {
    panel.querySelector('[data-act="sync-join"]').click();
    const dlg = await waitFor(openModal, 'scanner dialog');
    await waitFor(() => onText, 'camera asked');
    dlg.querySelector('[data-action="paste"]').click();
    await waitFor(() => dlg.querySelector('[data-sync-paste]'), 'paste step');
    release();
    await waitFor(() => stopped === 1, 'the late camera is stopped');
    onText(invite(NOW + 600_000));
    await sleep(30);
    assert(dlg.querySelector('[data-sync-paste]') && !dlg.querySelector('[data-sync-name]'), 'a late decode does not leave the paste step');
  });
});

test('sync tab (r1 #7): a server refused as invalid is shown under the server field, not the name', async () => {
  const api = stubApi({
    async createGroup() { throw Object.assign(new Error(LIFECYCLE_TEXT.bad_server), { code: 'bad_server' }); },
  });
  await withPanel(api, async (panel) => {
    const input = panel.querySelector('[data-sync-server]');
    input.value = 'https://x';
    panel.querySelector('[data-act="sync-create"]').click();
    const dlg = await waitFor(openModal, 'create dialog');
    dlg.querySelector('[data-sync-name]').value = 'أ';
    dlg.querySelector('[data-action="create"]').click();
    await waitFor(() => !openModal(), 'dialog closed');
    const err = panel.querySelector(`#${input.getAttribute('aria-describedby')}`);
    assert(err && !err.hidden && err.textContent === LIFECYCLE_TEXT.bad_server, 'error under the server field');
    assert(panel.querySelector('details.sync-advanced').open, 'advanced options open');
    assertEqual(input.getAttribute('aria-invalid'), '');
  });
});

test('settings tabs (r1 #3): «المنشورات» keeps its name (no short label)', async () => {
  const name = 'sync-ui-tabs-' + crypto.randomUUID();
  await repo.initRepo(name);
  const root = document.createElement('div');
  document.body.append(root);
  try {
    await renderSettings(root, {});
    const posts = root.querySelector('[data-settings-tab="posts"]');
    assertEqual(posts.textContent.trim(), 'المنشورات');
    assert(!posts.querySelector('.tab-short'), 'no short form');
  } finally {
    for (const f of takeCleanups().reverse()) await f();
    root.remove();
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
});

// ---------- Task 10: the pre-send check, and the restore and reset guards ----------

const STORED = (st) => ({ ...st, lastSeq: 0, lastPushAt: null, lastPullAt: null, lastError: null, sessionPulledAfter: 0 });
const topModal = () => [...document.querySelectorAll('.modal-overlay:not(.is-leaving) .modal')].pop();
const presendModal = () => { const m = topModal(); return m && m.querySelector('[data-presend]') ? m : null; };
const sharePagesModal = () => { const m = topModal(); return m && m.querySelector('[data-share-pages]') ? m : null; };

function shareStubs() {
  const saved = { canShare: navigator.canShare, share: navigator.share };
  const out = { shares: [] };
  Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
  Object.defineProperty(navigator, 'share', { value: (d) => { out.shares.push(d); return Promise.resolve(); }, configurable: true });
  out.restore = () => {
    for (const k of ['canShare', 'share']) {
      if (saved[k]) Object.defineProperty(navigator, k, { value: saved[k], configurable: true });
      else delete navigator[k];
    }
  };
  return out;
}

/** A fresh database with `n` students present today; `synced`: the stored state of a main, and changes waiting. */
async function withSendDb({ n = 2, synced = true, send = {} } = {}, fn) {
  const name = 'sync-send-' + crypto.randomUUID();
  await repo.initRepo(name);
  const root = document.createElement('div');
  document.body.append(root);
  const calls = [];
  _setSendApi({
    syncStatus: () => ({ state: synced ? 'idle' : 'off', lastSyncAt: null, pending: 0, error: null }),
    syncNow: async () => { calls.push('syncNow'); return { ok: true }; },
    ...send,
    needsSyncBeforeSend: async () => { calls.push('needs'); return (send.needsSyncBeforeSend || realNeeds)(); },
  });
  try {
    if (synced) {
      await repo.setSyncState(STORED(MAIN));
      setSyncRole('main');
    }
    const t = todayYmd();
    for (let i = 0; i < n; i++) {
      const s = await repo.createStudent({ name: `طالب ${i + 1}`, registeredOn: addDays(t, -3) });
      await repo.markPresent(s.id, t, 'scan', new Date());
    }
    await fn(root, calls);
  } finally {
    closeAllModals();
    for (const f of takeCleanups().reverse()) await f();
    root.remove();
    _setSendApi(null);
    setSyncRole(null);
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
}

test('pre-send: with changes waiting, «مشاركة» on the today view asks first, with the exact copy', async () => {
  await withSendDb({}, async (root) => {
    assert((await repo.listOutbox()).length > 0, 'changes waiting');
    await renderToday(root);
    root.querySelector('.share-btn').click();
    const dlg = await waitFor(presendModal, 'pre-send dialog');
    assertEqual(dlg.querySelector('.modal-title').textContent, 'لم تكتمل المزامنة');
    assert(dlg.textContent.includes('قد لا يتضمّن التقرير ما سجّله المشرفون الآخرون.'));
    assertEqual(dlg.querySelector('[data-action="sync-send"]').textContent.trim(), 'مزامنة الآن ثم الإرسال');
    assert(dlg.querySelector('[data-action="sync-send"]').classList.contains('btn-primary'), 'primary');
    assertEqual(dlg.querySelector('[data-action="send-anyway"]').textContent.trim(), 'إرسال على أي حال');
    assert(!sharePagesModal(), 'the share dialog waits');
    // a second tap meanwhile does not stack another dialog
    root.querySelector('[data-action="wa-share"]').click();
    await sleep(60);
    assertEqual(document.querySelectorAll('.modal-overlay:not(.is-leaving) [data-presend]').length, 1, 'one dialog');
  });
});

test('pre-send: «إرسال على أي حال» goes on to the share dialog (no sync)', async () => {
  await withSendDb({}, async (root, calls) => {
    await renderToday(root);
    root.querySelector('[data-action="wa-share"]').click();
    const dlg = await waitFor(presendModal, 'pre-send dialog');
    dlg.querySelector('[data-action="send-anyway"]').click();
    await waitFor(sharePagesModal, 'share dialog');
    assert(!calls.includes('syncNow'), 'no sync');
  });
});

test('pre-send: with sync off there is no dialog and no wait', async () => {
  await withSendDb({ synced: false }, async (root, calls) => {
    let settled = false;
    ensureSyncedBeforeSend().then((v) => { settled = v; });
    await Promise.resolve(); await Promise.resolve();
    assertEqual(settled, true, 'resolved at once');
    assert(!calls.includes('needs'), 'nothing read');
    await renderToday(root);
    root.querySelector('.share-btn').click();
    await waitFor(sharePagesModal, 'share dialog');
    assert(!document.querySelector('.modal-overlay:not(.is-leaving) [data-presend]'), 'never asked');
  });
});

test('pre-send: nothing waiting and a fresh pull → no dialog', async () => {
  await withSendDb({ send: { needsSyncBeforeSend: async () => false } }, async (root) => {
    await renderToday(root);
    root.querySelector('.share-btn').click();
    await waitFor(sharePagesModal, 'share dialog');
    assert(!document.querySelector('.modal-overlay:not(.is-leaving) [data-presend]'), 'never asked');
  });
});

test('pre-send: «مزامنة الآن ثم الإرسال» syncs, and the report then includes what the sync brought', async () => {
  const syncNow = async () => {
    // what another supervisor recorded, arriving with the pull
    const s = await repo.createStudent({ name: 'طالب من جهاز آخر', registeredOn: addDays(todayYmd(), -3) });
    await repo.markPresent(s.id, todayYmd(), 'scan', new Date());
    return { ok: true };
  };
  await withSendDb({ send: { syncNow } }, async (root) => {
    await renderToday(root);
    root.querySelector('.share-btn').click();
    const dlg = await waitFor(presendModal, 'pre-send dialog');
    dlg.querySelector('[data-action="sync-send"]').click();
    const sp = await waitFor(sharePagesModal, 'share dialog');
    await waitFor(() => /٣/.test(sp.querySelector('[data-share-status]').textContent) && sp.querySelector('[data-action="send-images"]:not([disabled])'), 'three students on the board');
  });
});

test('pre-send: a failed sync says so and leaves «إرسال على أي حال»', async () => {
  await withSendDb({ send: { syncNow: async () => ({ ok: false, error: 'offline' }) } }, async (root) => {
    await renderToday(root);
    root.querySelector('.share-btn').click();
    const dlg = await waitFor(presendModal, 'pre-send dialog');
    dlg.querySelector('[data-action="sync-send"]').click();
    await waitFor(() => [...document.querySelectorAll('#toasts .toast-text')].some((t) => t.textContent === 'تعذّرت المزامنة — يمكنك الإرسال على أي حال'), 'failure toast');
    assert(presendModal() && !sharePagesModal(), 'still asking');
    presendModal().querySelector('[data-action="send-anyway"]').click();
    await waitFor(sharePagesModal, 'share dialog');
  });
});

test('pre-send: a slow sync (weak internet) offers «إرسال على أي حال» after the wait; it goes on, and ends the question if it finishes', async () => {
  let finish;
  const syncNow = () => new Promise((res) => { finish = res; });
  await withSendDb({ send: { syncNow, wait: 60 } }, async (root) => {
    await renderToday(root);
    root.querySelector('.share-btn').click();
    const dlg = await waitFor(presendModal, 'pre-send dialog');
    const syncBtn = dlg.querySelector('[data-action="sync-send"]');
    syncBtn.click();
    await waitFor(() => [...document.querySelectorAll('#toasts .toast-text')].some((t) => t.textContent === 'الإنترنت بطيء — المزامنة مستمرة، ويمكنك الإرسال الآن'), 'slow toast');
    const any = dlg.querySelector('[data-action="send-anyway"]');
    assert(!any.disabled, '«إرسال على أي حال» is enabled');
    assert(syncBtn.disabled, 'the sync button waits for the running sync');
    assert(presendModal() && !sharePagesModal(), 'still asking');
    finish({ ok: true });
    await waitFor(sharePagesModal, 'the late sync goes on to the share dialog');
  });
  // «إرسال على أي حال» during the slow sync: the share dialog at once; the sync failing later says nothing more.
  await withSendDb({ send: { syncNow: () => new Promise((res) => { finish = res; }), wait: 60 } }, async (root) => {
    await renderToday(root);
    root.querySelector('.share-btn').click();
    const dlg = await waitFor(presendModal, 'pre-send dialog');
    dlg.querySelector('[data-action="sync-send"]').click();
    const any = await waitFor(() => { const b = dlg.querySelector('[data-action="send-anyway"]'); return !b.disabled && b; }, 'send anyway enabled');
    any.click();
    await waitFor(sharePagesModal, 'share dialog without waiting for the sync');
    for (const t of document.querySelectorAll('#toasts > *')) t.remove(); // earlier tests' toasts
    finish({ ok: false });
    await new Promise((r) => setTimeout(r, 50));
    assert(![...document.querySelectorAll('#toasts .toast-text')].some((t) => t.textContent === 'تعذّرت المزامنة — يمكنك الإرسال على أي حال'), 'no failure toast after the choice');
  });
  // The slow sync failing while the question is open: the failure toast, and the sync button is ready again.
  await withSendDb({ send: { syncNow: () => new Promise((res) => { finish = res; }), wait: 60 } }, async (root) => {
    await renderToday(root);
    root.querySelector('.share-btn').click();
    const dlg = await waitFor(presendModal, 'pre-send dialog');
    const syncBtn = dlg.querySelector('[data-action="sync-send"]');
    syncBtn.click();
    await waitFor(() => !dlg.querySelector('[data-action="send-anyway"]').disabled, 'send anyway enabled');
    assertEqual(syncBtn.getAttribute('aria-busy'), 'true', 'still busy while the sync goes on');
    finish({ ok: false });
    await waitFor(() => [...document.querySelectorAll('#toasts .toast-text')].some((t) => t.textContent === 'تعذّرت المزامنة — يمكنك الإرسال على أي حال'), 'failure toast');
    assert(!syncBtn.disabled && syncBtn.textContent === 'مزامنة الآن ثم الإرسال' && !syncBtn.hasAttribute('aria-busy'), 'the sync button is ready again');
    assert(presendModal() && !sharePagesModal(), 'still asking');
  });
});

test('pre-send: honor board and the reports WhatsApp button ask too; the report goes out after «إرسال على أي حال»', async () => {
  await withSendDb({}, async (root) => {
    await renderHonor(root);
    root.querySelector('.share-btn').click();
    (await waitFor(presendModal, 'honor: pre-send')).querySelector('[data-action="send-anyway"]').click();
    await waitFor(sharePagesModal, 'honor: share dialog');
    closeAllModals();
    root.replaceChildren();
    await renderReports(root);
    const s = shareStubs();
    try {
      root.querySelector('[data-action="wa-share"]').click();
      const dlg = await waitFor(presendModal, 'reports: pre-send');
      assertEqual(s.shares.length, 0, 'nothing sent before the answer');
      dlg.querySelector('[data-action="send-anyway"]').click();
      await waitFor(() => s.shares.length === 1, 'report shared');
      assert(s.shares[0].files[0].name.endsWith('.xlsx'), s.shares[0].files[0].name);
    } finally { s.restore(); }
  });
});

test('data tab: while synced «استبدال» is disabled with «أوقف المزامنة أولاً»; merge stays', async () => {
  await withSendDb({}, async (root) => {
    const backup = await repo.exportBackup();
    _setSyncApi(stubApi({ state: MAIN }));
    await renderSettings(root, { tab: 'data' });
    const input = root.querySelector('input[data-file="restore"]');
    const dt = new DataTransfer();
    dt.items.add(new File([JSON.stringify(backup)], 'b.json', { type: 'application/json' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    const dlg = await waitFor(() => topModal()?.querySelector('.restore-options') && topModal(), 'restore dialog');
    const replace = dlg.querySelector('[data-action="replace"]');
    assert(replace.disabled, 'replace disabled');
    assert(replace.textContent.includes('أوقف المزامنة أولاً'), replace.textContent);
    assert(!dlg.querySelector('[data-action="merge"]').disabled, 'merge allowed');
    _setSyncApi(null);
  });
});

test('data tab: «تصفير الحضور» follows the role without a reload', async () => {
  await withSendDb({}, async (root) => {
    const api = stubApi({ state: MAIN });
    _setSyncApi(api);
    try {
      await renderSettings(root, { tab: 'data' });
      await waitFor(() => root.querySelector('[data-sync-panel]')?.dataset.state === 'main', 'panel drawn');
      assert(root.querySelector('[data-act="reset"]'), 'a main resets');
      api.state = MEMBER;
      api.emit({ state: 'idle', lastSyncAt: NOW });
      await waitFor(() => !root.querySelector('[data-act="reset"]'), 'hidden for a member');
      assert(root.querySelector('[data-act="backup"]'), 'the rest of the data tab is still there');
      api.state = null;
      api.emit({ state: 'off' });
      await waitFor(() => root.querySelector('[data-act="reset"]'), 'back with sync off');
    } finally { _setSyncApi(null); }
  });
});

function stubActivation(isActive) {
  Object.defineProperty(navigator, 'userActivation', { value: { isActive, hasBeenActive: isActive }, configurable: true });
  return () => { delete navigator.userActivation; };
}

test('pre-send (fix 1): reports, nothing needed but the tap cannot be confirmed → «إرسال» asks for a fresh tap', async () => {
  await withSendDb({ send: { needsSyncBeforeSend: async () => false } }, async (root) => {
    await renderReports(root);
    const s = shareStubs();
    let restore = stubActivation(false);
    try {
      root.querySelector('[data-action="wa-share"]').click();
      const dlg = await waitFor(() => topModal()?.querySelector('[data-presend-tap]') && topModal(), 'fresh-tap prompt');
      assertEqual(dlg.querySelector('.modal-title').textContent, 'تمت المزامنة — اضغط للإرسال');
      assertEqual([...dlg.querySelectorAll('button')].map((b) => b.textContent.trim()), ['إرسال']);
      await sleep(50);
      assertEqual(s.shares.length, 0, 'nothing shared before the tap');
      dlg.querySelector('[data-action="sync-send"]').click();
      await waitFor(() => s.shares.length === 1, 'shared after the tap');
      // a confirmed gesture shares straight away
      restore(); restore = stubActivation(true);
      await sleep(250);
      root.querySelector('[data-action="excel"]').click();
      await waitFor(() => s.shares.length === 2, 'shared at once');
      assert(!document.querySelector('.modal-overlay:not(.is-leaving) [data-presend]'), 'no prompt');
    } finally { restore(); s.restore(); }
  });
});

test('pre-send (fix 2/3): reports, sync then the fresh tap; a halaqa that came with the pull joins the filter, selection kept', async () => {
  const syncNow = async () => {
    const st = await repo.createStudent({ name: 'طالب حلقة جديدة', halaqa: 'حلقة الفرقان', registeredOn: addDays(todayYmd(), -3) });
    await repo.markPresent(st.id, todayYmd(), 'scan', new Date());
    return { ok: true };
  };
  await withSendDb({ send: { syncNow } }, async (root) => {
    await renderReports(root);
    const sel = root.querySelector('.halaqa-filter');
    sel.value = '\u0000none';
    sel.dispatchEvent(new Event('change'));
    const s = shareStubs();
    const restore = stubActivation(false);
    try {
      root.querySelector('[data-action="wa-share"]').click();
      (await waitFor(presendModal, 'pre-send')).querySelector('[data-action="sync-send"]').click();
      const dlg = await waitFor(() => { const m = presendModal(); return m && m.querySelector('.modal-title').textContent === 'تمت المزامنة — اضغط للإرسال' ? m : null; }, 'fresh-tap state');
      assertEqual(s.shares.length, 0, 'waits for the tap');
      const next = root.querySelector('.halaqa-filter');
      assert([...next.options].some((o) => o.value === 'حلقة الفرقان'), 'new halaqa listed');
      assertEqual(next.value, '\u0000none', 'selection kept');
      assertEqual(root.querySelectorAll('.halaqa-filter').length, 1, 'one filter');
      dlg.querySelector('[data-action="sync-send"]').click();
      await waitFor(() => s.shares.length === 1, 'shared');
    } finally { restore(); s.restore(); }
  });
});

// ---------- final review: open views follow what the pull brings (final #1) ----------

/** What another phone recorded, as applyRemote receives it: a new student present today. */
async function pullRemoteScan(id = 'RMRMRM') {
  const now = Date.now();
  const t = todayYmd();
  await repo.applyRemote([
    { kind: 'student', id, payload: { id, name: 'طالب من جوال آخر', parentPhone: '', birthDate: '', halaqa: '', registeredOn: addDays(t, -3), createdAt: now, updatedAt: now, deleted: false } },
    { kind: 'day', id: t, payload: { date: t, entries: { [id]: { time: '05:01', method: 'scan', deviceId: 'other', createdAt: now, updatedAt: now, deleted: false } } } },
  ]);
}

test('final #1: a scan pulled while «اليوم» is open is in the shared report, even when the pre-send check passes', async () => {
  await withSendDb({ send: { needsSyncBeforeSend: async () => false } }, async (root) => {
    await renderToday(root);
    assertEqual(root.querySelector('.day-count-num').textContent, '٢');
    await pullRemoteScan();
    root.querySelector('.share-btn').click(); // right away: before the view redraws
    const sp = await waitFor(sharePagesModal, 'share dialog');
    await waitFor(() => /٣/.test(sp.querySelector('[data-share-status]').textContent), 'three students on the board');
  });
});

test('final #1: open views redraw after a pull (today, honor, reports, students); not while the day is being edited', async () => {
  await withSendDb({ send: { needsSyncBeforeSend: async () => false } }, async (root) => {
    await renderToday(root);
    await pullRemoteScan('RMRMR2');
    await waitFor(() => root.querySelector('.day-count-num')?.textContent === '٣', 'today redrawn');
    root.querySelector('[data-action="edit-day"]').click();
    await waitFor(() => root.querySelector('[data-day-edit]'), 'edit mode');
    await pullRemoteScan('RMRMR3');
    await sleep(600);
    assert(root.querySelector('[data-day-edit]'), 'the edit stays open');
    root.querySelector('[data-action="cancel-edit"]').click();
    await waitFor(() => root.querySelector('.day-count-num')?.textContent === '٤', 'redrawn once the edit closed');
    for (const f of takeCleanups().reverse()) await f();
    root.replaceChildren();

    await renderHonor(root);
    const tiles = () => root.querySelectorAll('.board-tile, .board-row').length;
    const before = tiles();
    await pullRemoteScan('RMRMR4');
    await waitFor(() => tiles() === before + 1, 'honor redrawn');
    for (const f of takeCleanups().reverse()) await f();
    root.replaceChildren();

    await renderReports(root);
    const rows = () => root.querySelectorAll('.report-row').length;
    const r0 = rows();
    await pullRemoteScan('RMRMR5');
    await waitFor(() => rows() === r0 + 1, 'reports redrawn');
    for (const f of takeCleanups().reverse()) await f();
    root.replaceChildren();

    const { render: renderStudents } = await import('../../js/views/students.js');
    await renderStudents(root);
    const search = root.querySelector('input[type="search"]');
    search.focus();
    const n0 = root.querySelectorAll('.student-row').length;
    await pullRemoteScan('RMRMR6');
    await waitFor(() => root.querySelectorAll('.student-row').length === n0 + 1, 'students redrawn');
    assertEqual(document.activeElement, root.querySelector('input[type="search"]'), 'the search keeps the focus');
    for (const f of takeCleanups().reverse()) await f();
    document.querySelector('.fab')?.remove();
    // after its cleanup a view no longer listens
    root.replaceChildren();
    await pullRemoteScan('RMRMR7');
    await sleep(400);
    assertEqual(root.children.length, 0, 'nothing drawn after the view left');
  });
});

test('final #1: reports with no students yet draw the report when students arrive', async () => {
  await withSendDb({ n: 0, send: { needsSyncBeforeSend: async () => false } }, async (root) => {
    // Count the fajr:data listeners this view adds and removes (re-review NB2: no leak after the upgrade).
    const live = new Set();
    const add = window.addEventListener, remove = window.removeEventListener;
    window.addEventListener = function (type, fn, ...rest) { if (type === 'fajr:data') live.add(fn); return add.call(this, type, fn, ...rest); };
    window.removeEventListener = function (type, fn, ...rest) { if (type === 'fajr:data') live.delete(fn); return remove.call(this, type, fn, ...rest); };
    try {
      await renderReports(root);
      assert(!root.querySelector('.report-row'), 'empty state');
      await pullRemoteScan('RMRMR8');
      await waitFor(() => root.querySelectorAll('.report-row').length === 1, 'report drawn');
      await pullRemoteScan('RMRMR9');
      await waitFor(() => root.querySelectorAll('.report-row').length === 2, 'the drawn report follows later pulls');
      assertEqual(live.size, 1, 'one listener for the view');
      for (const f of takeCleanups().reverse()) await f();
      assertEqual(live.size, 0, 'removed with the view');
    } finally { window.addEventListener = add; window.removeEventListener = remove; }
  });
});

// ---------- device roles ----------

test('sync gate (roles): a scanner is known to the views, a change of role is announced once, duplicates stay closed', () => {
  const seen = [];
  const on = (e) => seen.push(e.detail.role);
  window.addEventListener('fajr:role', on);
  try {
    setSyncRole(null);
    seen.length = 0;
    setSyncRole('scanner');
    setSyncRole('scanner');
    assertEqual([syncRole(), isScanner(), canResolveDuplicates()], ['scanner', true, false]);
    setSyncRole('member');
    assertEqual(isScanner(), false);
    setSyncRole('bogus');
    assertEqual(syncRole(), null);
    assertEqual(seen, ['scanner', 'member', null], 'one event per change');
  } finally { window.removeEventListener('fajr:role', on); setSyncRole(null); }
});

test('sync dot (roles): a demotion shows the notice once, with the exact copy, and the role follows', async () => {
  const api = stubApi({ state: MEMBER });
  setSyncRole(null);
  const ind = createSyncIndicator({ api, now: () => NOW });
  const texts = () => [...document.querySelectorAll('.toast .toast-text')].map((t) => t.textContent)
    .filter((t) => t === 'تغيّر دور هذا الجهاز إلى ماسح — أُلغيت تعديلاته غير المرسلة');
  const before = texts().length;
  try {
    await ind.ready;
    api.state = { ...MEMBER, role: 'scanner' };
    window.dispatchEvent(new CustomEvent('fajr:sync-demoted', { detail: { dropped: 2 } }));
    await waitFor(() => isScanner(), 'the scanner role');
    assertEqual(texts().length, before + 1, 'one notice');
  } finally { ind.destroy(); setSyncRole(null); }
  window.dispatchEvent(new CustomEvent('fajr:sync-demoted', { detail: { dropped: 1 } }));
  assertEqual(texts().length, before + 1, 'no notice after destroy');
});
