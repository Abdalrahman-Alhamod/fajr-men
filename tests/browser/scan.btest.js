import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { encodeStudentQr } from '../../js/core/qr-payload.js';
import { todayYmd, addDays } from '../../js/core/dates.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { feedback, audioNeedsUnlock } from '../../js/ui/feedback.js';
import { handleScanText, _resetScanGate, render, cameraErrorMessage, createHoldFilter } from '../../js/views/scan.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function withDb(fn) {
  const name = 'scan-test-' + crypto.randomUUID();
  await repo.initRepo(name);
  _resetScanGate();
  try { await fn(name); } finally {
    repo.closeRepo();
    await new Promise((res) => {
      const q = indexedDB.deleteDatabase(name);
      q.onsuccess = q.onerror = q.onblocked = () => res();
    });
  }
}
async function runCleanups() {
  for (const fn of takeCleanups().reverse()) await fn();
}

test('feedback: every kind runs without throwing (sound/vibrate off and on)', () => {
  for (const kind of ['added', 'already', 'error']) {
    feedback(kind, { sound: false, vibrate: false });
    feedback(kind, { sound: true, vibrate: true });
  }
});

test('scan: handleScanText created -> ignored (cooldown) -> already; invalid; works without a view', async () => {
  await withDb(async () => {
    const text = encodeStudentQr({ id: 'AB23CD', name: 'يوسف أحمد' });
    const t0 = Date.now();
    assertEqual(await handleScanText(text, t0), 'created');
    assertEqual(await handleScanText(text, t0 + 1000), 'ignored', 'same code inside 3s cooldown');
    assertEqual(await handleScanText(text, t0 + 10000), 'already');
    assertEqual(await handleScanText('hello world', t0), 'invalid');
    const att = await repo.listAttendance();
    assertEqual(att.length, 1);
    assertEqual(att[0].method, 'scan');
    _resetScanGate();
    assertEqual(await handleScanText(text, t0 + 11000), 'already', 'reset gate lets it through');
  });
});

test('scan: before-registration status is passed through', async () => {
  await withDb(async () => {
    const s = await repo.createStudent({ name: 'سالم', registeredOn: addDays(todayYmd(), 3) });
    assertEqual(s.registeredOn, addDays(todayYmd(), 3));
    assertEqual(await handleScanText(encodeStudentQr(s), Date.now()), 'before-registration');
  });
});

test('scan view: renders dark, counter + banner + recent list update, cleanup restores theme', async () => {
  await withDb(async () => {
    const html = document.documentElement;
    html.setAttribute('data-theme', 'light');
    const a = await repo.createStudent({ name: 'عبدالله' });
    await repo.markPresent(a.id, todayYmd(), 'manual');
    const root = document.createElement('div');
    document.body.append(root);
    try {
      await render(root, {});
      assertEqual(html.getAttribute('data-theme'), 'dark', 'scan view forces dark');
      const count = () => root.querySelector('[data-scan-count]').textContent;
      assertEqual(count(), '١');
      assert(root.textContent.includes('حضر اليوم'), 'counter label');
      assert(root.querySelector('.scan-recent').textContent.includes('عبدالله'), 'recent list seeded from today');
      assert(root.querySelector('[data-manual]'), 'manual entry button');

      const text = encodeStudentQr({ id: 'ZX45CV', name: 'خالد عمر' });
      assertEqual(await handleScanText(text, Date.now()), 'created');
      const banner = root.querySelector('.scan-banner');
      assert(banner.classList.contains('is-new'), 'blue "new student" banner');
      assertEqual(banner.querySelector('.scan-banner-text').textContent, 'طالب جديد: خالد عمر — تمت إضافته وتسجيل حضوره');
      assertEqual(count(), '٢');
      assert(root.querySelector('.scan-recent li').textContent.includes('خالد عمر'), 'newest first');

      _resetScanGate();
      assertEqual(await handleScanText(text, Date.now()), 'already');
      assert(banner.classList.contains('is-already'), 'amber banner');
      assertEqual(banner.querySelector('.scan-banner-text').textContent, 'خالد عمر مسجَّل مسبقاً اليوم');
      assertEqual(count(), '٢');

      assertEqual(await handleScanText('FAJR1|bad', Date.now()), 'invalid');
      assert(banner.classList.contains('is-error'), 'red banner');
      assertEqual(banner.querySelector('.scan-banner-text').textContent, 'رمز غير معروف');
    } finally {
      await runCleanups();
      root.remove();
    }
    assertEqual(html.getAttribute('data-theme'), 'light', 'theme restored after leaving');
    // After cleanup the module no longer touches the (removed) view.
    _resetScanGate();
    assertEqual(await handleScanText(encodeStudentQr({ id: 'ZX45CV', name: 'x' }), Date.now()), 'already');
  });
});

test('scan view: manual entry marks a student present with method manual', async () => {
  await withDb(async () => {
    const s = await repo.createStudent({ name: 'مصطفى' });
    const root = document.createElement('div');
    document.body.append(root);
    try {
      await render(root, {});
      root.querySelector('[data-manual]').click();
      await tick(60);
      const input = document.querySelector('.modal input[type="search"]');
      assert(input, 'picker search input');
      input.value = 'مصط';
      input.dispatchEvent(new Event('input'));
      await tick(250);
      const btn = document.querySelector(`.modal [data-student="${s.id}"]`);
      assert(btn, 'student row in picker');
      btn.click();
      for (let i = 0; i < 40 && !(await repo.listAttendance()).length; i++) await tick(25);
      const att = await repo.listAttendance();
      assertEqual(att.length, 1);
      assertEqual(att[0].method, 'manual');
      await tick(50);
      assertEqual(root.querySelector('.scan-banner-text').textContent, 'تم تسجيل حضور مصطفى');
      assertEqual(root.querySelector('[data-scan-count]').textContent, '١');
    } finally {
      await runCleanups();
      root.remove();
      await tick(250);
    }
  });
});

test('scan: cameraErrorMessage maps each camera failure to distinct actionable Arabic copy', () => {
  const m = (name) => cameraErrorMessage({ name });
  assertEqual(m('InsecureContextError').text, 'الكاميرا تتطلب فتح التطبيق عبر رابط آمن (https)');
  assertEqual(m('InsecureContextError').retry, false);
  assert(m('NotAllowedError').text.includes('سماح'), 'permission explains how to allow');
  assert(m('NotAllowedError').retry, 'permission has retry');
  assert(m('NotFoundError').title.includes('لا توجد كاميرا'), 'no camera');
  const play = m('VideoPlayError');
  assert(play.text.includes('إعادة المحاولة'), 'play error asks to tap retry');
  assert(play.title !== m('NotAllowedError').title && play.text !== m('NotAllowedError').text, 'play error is not the permission message');
  assertEqual(play.retry, true);
  assertEqual(m('NoCameraApiError').retry, false);
  assert(m('Weird').title, 'generic fallback');
});

test('scan: held-card filter passes the first sighting only until the card leaves for the gap', () => {
  const f = createHoldFilter(1500);
  assertEqual(f('A', 0), true);
  assertEqual(f('A', 125), false);
  assertEqual(f('A', 1000), false);
  assertEqual(f('A', 2400), false, 'continuously seen (gaps < 1.5s) stays suppressed');
  assertEqual(f('B', 2500), true, 'another card passes');
  assertEqual(f('A', 2600), true, 'A was replaced by B, so A is a new sighting');
  assertEqual(f('A', 4200), true, 'A reappears after leaving for > 1.5s');
  f.reset();
  assertEqual(f('A', 4300), true, 'reset forgets the held card');
});

test('scan: a failed save does not block the next sighting of the same code', async () => {
  await withDb(async (name) => {
    const text = encodeStudentQr({ id: 'MN67PQ', name: 'أنس' });
    const t0 = Date.now();
    repo.closeRepo(); // make recordScan throw
    assertEqual(await handleScanText(text, t0), 'failed');
    await repo.initRepo(name);
    assertEqual(await handleScanText(text, t0 + 500), 'created', 'retried inside the cooldown');
  });
});

test('feedback: audioNeedsUnlock reports a boolean', () => {
  assertEqual(typeof audioNeedsUnlock(), 'boolean');
});

test('scan view: external theme writes while mounted are remembered and restored on leave', async () => {
  await withDb(async () => {
    const html = document.documentElement;
    html.setAttribute('data-theme', 'light');
    const root = document.createElement('div');
    document.body.append(root);
    try {
      await render(root, {});
      html.setAttribute('data-theme', 'dark'); // e.g. user switched the app theme to dark meanwhile
      await tick();
      assertEqual(html.getAttribute('data-theme'), 'dark');
    } finally {
      await runCleanups();
      root.remove();
    }
    assertEqual(html.getAttribute('data-theme'), 'dark', 'external dark write is the theme to restore');
    html.setAttribute('data-theme', 'light');
  });
});
