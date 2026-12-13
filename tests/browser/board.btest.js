import { test, assert, assertEqual } from './harness.js';
import { renderBoardPng, MAX_HEIGHT } from '../../js/ui/board-canvas.js';
import { shareOrDownload, createImageShare } from '../../js/ui/share.js';

const students = [
  { id: 'AA11', name: 'عبدالله محمد العتيبي' },
  { id: 'BB22', name: 'أحمد خالد الزهراني' },
  { id: 'CC33', name: 'يوسف إبراهيم القحطاني' },
];

for (const kind of ['participants', 'top', 'daily']) {
  test(`renderBoardPng(${kind}) with 3 entries resolves to a 1080-wide PNG blob`, async () => {
    const entries = students.map((student, i) => ({ student, line: '٠٥:١' + i, rank: i + 1, count: 9 - i }));
    const blob = await renderBoardPng({
      title: 'لوحة الشرف', subtitle: 'المشاركون في صلاة الفجر', mosqueName: 'جامع النور',
      filterLabel: 'جميع الطلاب', period: ['جمادى الآخرة ١٤٤٨هـ', 'تشرين الثاني – كانون الأول ٢٠٢٦م'], entries, kind,
    });
    assert(blob instanceof Blob, 'not a blob');
    assertEqual(blob.type, 'image/png');
    assert(blob.size > 10 * 1024, `too small: ${blob.size}`);
    const bmp = await createImageBitmap(blob);
    assertEqual(bmp.width, 1080);
    assert(bmp.height > 800, `height ${bmp.height}`);
  });
}

test('renderBoardPng grows with entries', async () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ student: { id: 'S' + i, name: 'طالب رقم ' + i } }));
  const small = await createImageBitmap(await renderBoardPng({ title: 't', entries: mk(4), kind: 'participants' }));
  const big = await createImageBitmap(await renderBoardPng({ title: 't', entries: mk(120), kind: 'participants' }));
  assert(big.height > small.height + 1000, `${small.height} vs ${big.height}`);
});

test('shareOrDownload falls back to an anchor download when file sharing is unavailable', async () => {
  const clicks = [];
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { clicks.push(this.download); };
  const origCanShare = navigator.canShare;
  let done;
  try {
    Object.defineProperty(navigator, 'canShare', { value: () => false, configurable: true });
    done = await shareOrDownload(new Blob(['x'], { type: 'image/png' }), 'لوحة.png', 'لوحة');
  } finally {
    HTMLAnchorElement.prototype.click = orig;
    if (origCanShare) Object.defineProperty(navigator, 'canShare', { value: origCanShare, configurable: true });
    else delete navigator.canShare;
  }
  assertEqual(clicks, ['لوحة.png']);
  assertEqual(done, 'downloaded');
});

test('shareOrDownload stays silent when the user cancels the share sheet', async () => {
  const saved = { canShare: navigator.canShare, share: navigator.share };
  const clicks = [];
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { clicks.push(this.download); };
  let done;
  try {
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    Object.defineProperty(navigator, 'share', { value: () => Promise.reject(new DOMException('x', 'AbortError')), configurable: true });
    done = await shareOrDownload(new Blob(['x'], { type: 'image/png' }), 'a.png', 'a');
  } finally {
    HTMLAnchorElement.prototype.click = orig;
    for (const k of ['canShare', 'share']) {
      if (saved[k]) Object.defineProperty(navigator, k, { value: saved[k], configurable: true });
      else delete navigator[k];
    }
  }
  assertEqual(clicks, []);
  assertEqual(done, false, 'cancel is reported');
});

test('shareOrDownload reports a completed share', async () => {
  const saved = { canShare: navigator.canShare, share: navigator.share };
  let done;
  try {
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    Object.defineProperty(navigator, 'share', { value: () => Promise.resolve(), configurable: true });
    done = await shareOrDownload(new Blob(['x'], { type: 'image/png' }), 'a.png', 'a');
  } finally {
    for (const k of ['canShare', 'share']) {
      if (saved[k]) Object.defineProperty(navigator, k, { value: saved[k], configurable: true });
      else delete navigator[k];
    }
  }
  assertEqual(done, 'shared');
});

test('canvas pixel budget: MAX_HEIGHT keeps 1080×H under the iOS 16.7M px area limit', () => {
  assert(1080 * MAX_HEIGHT <= 16_777_216, `MAX_HEIGHT ${MAX_HEIGHT}`);
});

test('daily board with 400 entries stays within the height cap', async () => {
  const entries = Array.from({ length: 400 }, (_, i) => ({ student: { id: 'D' + i, name: 'طالب رقم ' + i }, line: '٥:٠' + (i % 10) + ' ص' }));
  const blob = await renderBoardPng({ kind: 'daily', title: 'حضور صلاة الفجر', summary: 'حضر ٤٠٠ من ٤٠٠', progress: 1, filterLabel: 'جميع الطلاب', entries });
  const bmp = await createImageBitmap(blob);
  assertEqual(bmp.width, 1080);
  assert(bmp.height <= MAX_HEIGHT, `height ${bmp.height} > ${MAX_HEIGHT}`);
  assert(bmp.height > MAX_HEIGHT * 0.8, `uses the budget: ${bmp.height}`);
});

test('top board with 200 tied entries stays within the height cap', async () => {
  const entries = Array.from({ length: 200 }, (_, i) => ({ student: { id: 'T' + i, name: 'طالب رقم ' + i }, rank: 1, count: 20 }));
  const blob = await renderBoardPng({ kind: 'top', title: 'لوحة الشرف', summary: 'بارك الله في مواظبتهم', entries });
  const bmp = await createImageBitmap(blob);
  assertEqual(bmp.width, 1080);
  assert(bmp.height <= MAX_HEIGHT, `height ${bmp.height} > ${MAX_HEIGHT}`);
});

test('createImageShare: one render in flight, stale queued renders skipped, button disabled state untouched', async () => {
  let active = 0, peak = 0, calls = 0;
  const render = (tag) => async () => {
    calls++; active++; peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 30));
    active--;
    return new Blob([tag], { type: 'image/png' });
  };
  const errors = [];
  const sharer = createImageShare({ delay: 0, onError: (e) => errors.push(e) });
  const clicks = [];
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { clicks.push(this.download); };
  const origCanShare = navigator.canShare;
  Object.defineProperty(navigator, 'canShare', { value: () => false, configurable: true });
  try {
    sharer.set({ render: render('a'), filename: 'a.png', title: 'a' });
    await new Promise((r) => setTimeout(r, 5)); // pre-render "a" starts
    sharer.set({ render: render('b'), filename: 'b.png', title: 'b' });
    sharer.set({ render: render('c'), filename: 'c.png', title: 'c' });
    const btn = document.createElement('button');
    btn.disabled = true; // the view disabled it meanwhile
    await Promise.all([sharer.share(btn), sharer.share(btn)]); // second tap ignored while busy
    assertEqual(peak, 1, 'renders overlapped');
    assertEqual(calls, 2, 'a (already started) + c; b skipped');
    assertEqual(clicks, ['c.png']);
    assertEqual(btn.disabled, true, 'disabled state left to the view');
    assert(!btn.hasAttribute('aria-busy'));
    assertEqual(errors.length, 0);
  } finally {
    HTMLAnchorElement.prototype.click = orig;
    if (origCanShare) Object.defineProperty(navigator, 'canShare', { value: origCanShare, configurable: true });
    else delete navigator.canShare;
    sharer.dispose();
  }
});

// ---------- views ----------
import * as repo from '../../js/data/repo.js';
import { todayYmd, addDays, monthOf } from '../../js/core/dates.js';
import { takeCleanups } from '../../js/ui/shell.js';

async function withDb(fn) {
  const name = 'board-test-' + crypto.randomUUID();
  await repo.initRepo(name);
  try { await fn(); } finally {
    for (const c of takeCleanups().reverse()) await c();
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
}

// On the first day of a month «yesterday» lies in the previous one, so the month's board would show a one-day tie
// (wrongly ordered for these checks): use the calendar whose current month also holds yesterday.
async function calendarHoldingYesterday() {
  const t = todayYmd();
  const same = (cal) => JSON.stringify(monthOf(t, cal, 0)) === JSON.stringify(monthOf(addDays(t, -1), cal, 0));
  await repo.saveSettings({ primaryCalendar: same('hijri') ? 'hijri' : 'greg', hijriOffset: 0 });
}

async function seedSmall() {
  const t = todayYmd();
  const reg = addDays(t, -20);
  await repo.createStudent({ id: 'AB23CD', name: 'يوسف أحمد', halaqa: 'النور', registeredOn: reg });
  await repo.createStudent({ id: 'EF45GH', name: 'بلال سالم', halaqa: '', registeredOn: reg });
  await repo.createStudent({ id: 'JK67LM', name: 'عمر خالد', halaqa: 'النور', registeredOn: reg });
  await repo.markPresent('AB23CD', t, 'scan', new Date());
  await repo.markPresent('EF45GH', t, 'manual', new Date());
  await repo.markPresent('AB23CD', addDays(t, -1), 'manual', new Date());
}

test('today view: counter, present tiles, absent list; non-session day message', async () => {
  await withDb(async () => {
    await seedSmall();
    const { render } = await import('../../js/views/today.js');
    const root = document.createElement('div');
    await render(root);
    assert(root.querySelector('.day-count-text').textContent.replace(/\s+/g, ' ').includes('حضر ٢ من ٣'), root.querySelector('.day-count-text').textContent);
    assertEqual(root.querySelectorAll('.present-tile').length, 2);
    assertEqual(root.querySelectorAll('.absent-list .list-item').length, 1);
    assert(root.querySelector('.share-btn').textContent.includes('مشاركة'));
    assert(root.querySelector('[aria-label="اليوم التالي"]').disabled, 'next day disabled on today');
    root.querySelector('[aria-label="اليوم السابق"]').click(); // yesterday: only AB23CD
    assert(root.querySelector('.day-count-text').textContent.replace(/\s+/g, ' ').includes('حضر ١ من ٣'));
    root.querySelector('[aria-label="اليوم السابق"]').click(); // two days ago: no records
    assert(root.textContent.includes('لم يُسجَّل حضور في هذا اليوم'), 'non-session message');
    root.querySelector('.day-today').click();
  });
});

test('honor view: participants and top tabs; empty period message', async () => {
  await withDb(async () => {
    await seedSmall();
    await calendarHoldingYesterday();
    const { render } = await import('../../js/views/honor.js');
    const root = document.createElement('div');
    await render(root, { tab: 'participants' });
    assertEqual(root.querySelectorAll('.board-tile').length, 2);
    root.querySelector('[data-tab="top"]').click();
    const rows = root.querySelectorAll('.board-row');
    assertEqual(rows.length, 2);
    assert(rows[0].textContent.includes('يوسف أحمد') && rows[0].querySelector('.medal-1'), 'rank 1 first with gold medal');
    root.querySelector('[data-step="-1"]').click(); // previous month/week
    root.querySelector('[data-step="-1"]').click();
    assert(root.textContent.includes('لا يوجد حضور في هذه الفترة'), 'empty state');
    assert(root.querySelector('.share-btn').disabled, 'share disabled when empty');
    root.querySelector('[data-tab="participants"]').click();
  });
});

// Changing the Hijri offset moves every month boundary, so the remembered period must follow it (as it already
// did for a change of calendar): on 29 Jumada II with offset +1 «today» is 1 Rajab, and the board must show Rajab.
test('honor view: a new Hijri offset resets the remembered period to the month containing today', async () => {
  await withDb(async () => {
    await seedSmall();
    const { render } = await import('../../js/views/honor.js');
    const { monthOf } = await import('../../js/core/dates.js');
    const { monthTitle } = await import('../../js/ui/period-picker.js');
    const title = (root) => root.querySelector('.period-title').textContent;
    await repo.saveSettings({ primaryCalendar: 'hijri', hijriOffset: 0 });
    let root = document.createElement('div');
    await render(root, { tab: 'participants' });
    root.querySelector('[data-kind="month"]').click();
    root.querySelector('[data-step="-1"]').click();
    const prev = title(root);
    root = document.createElement('div');
    await render(root, {});
    assertEqual(title(root), prev, 'same settings: the chosen month is kept');
    await repo.saveSettings({ hijriOffset: 1 });
    root = document.createElement('div');
    await render(root, {});
    assertEqual(title(root), monthTitle(monthOf(todayYmd(), 'hijri', 1)));
    await repo.saveSettings({ hijriOffset: 0 });
  });
});

// A 40-day start picked in the reports (the same device key) opens the honor board on that window; it survives the
// reset of a new day / Hijri offset; clearing it returns to the last 40 days.
test('honor view: the 40 days from a start picked in the reports; kept over the period reset; cleared → the last 40', async () => {
  const key = 'fajr.periodStart.d40';
  localStorage.removeItem(key);
  await withDb(async () => {
    try {
      await seedSmall();
      const { render } = await import('../../js/views/honor.js');
      const { calendarParts } = await import('../../js/ui/period-picker.js');
      const { toArabicDigits } = await import('../../js/core/format.js');
      const title = (root) => root.querySelector('.period-title').textContent;
      const sub = (root) => root.querySelector('.period-sub').textContent;
      const expected = (ymd, offset) => {
        const p = calendarParts(ymd, 'hijri', offset);
        return `٤٠ يوماً من ${toArabicDigits(p.d)} ${p.month} ${toArabicDigits(p.y)}${p.suffix}`;
      };
      await repo.saveSettings({ primaryCalendar: 'hijri', hijriOffset: 0 });
      let root = document.createElement('div');
      await render(root, { tab: 'participants' });
      root.querySelector('[data-kind="d40"]').click();
      assertEqual(title(root), 'آخر ٤٠ يوماً');
      const start = addDays(todayYmd(), -10);
      localStorage.setItem(key, start); // picked in the reports
      root = document.createElement('div');
      await render(root, {});
      assertEqual(title(root), expected(start, 0));
      assert(sub(root).endsWith(' · اليوم ١١ من ٤٠'), sub(root));
      assertEqual(root.querySelector('[data-period-start]').value, start);
      // the period reset (here a new Hijri offset, as on a new day) keeps the picked window
      await repo.saveSettings({ hijriOffset: 1 });
      root = document.createElement('div');
      await render(root, {});
      assertEqual(title(root), expected(start, 1));
      assertEqual(root.querySelector('[data-period-start]').value, start);
      // cleared (in the reports): the last 40 days again
      localStorage.removeItem(key);
      root = document.createElement('div');
      await render(root, {});
      assertEqual(title(root), 'آخر ٤٠ يوماً');
      assertEqual(root.querySelector('[data-period-start]').value, '');
      root.querySelector('[data-kind="month"]').click(); // leave the module on a month for later tests
      await repo.saveSettings({ hijriOffset: 0 });
    } finally { localStorage.removeItem(key); }
  });
});
