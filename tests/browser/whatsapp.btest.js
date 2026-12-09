// WhatsApp sharing: shareToWhatsApp paths, the parent flow with the country-code dialog, the
// «إرسال عبر واتساب» buttons of today / honor / reports / single card (stubbed navigator.share/canShare and
// window.open), the settings section and the backup round trip of the WhatsApp settings.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { shareToWhatsApp, messageParent, askCountryCode, CHOOSE_CHAT } from '../../js/ui/whatsapp-share.js';
import { DEFAULT_TEMPLATES } from '../../js/core/whatsapp.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { closeAllModals } from '../../js/ui/dom.js';
import { todayYmd, addDays, monthOf } from '../../js/core/dates.js';
import { XLSX_MIME } from '../../js/ui/excel.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, what = 'condition', timeout = 6000) {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error('timed out waiting for ' + what);
    await sleep(20);
  }
}
const topModal = () => [...document.querySelectorAll('.modal-overlay:not(.is-leaving) .modal')].pop();
const textOf = (url) => decodeURIComponent(String(url).split('?text=')[1] || '');

/**
 * Stubs: navigator.canShare / share (records calls; `share` decides the outcome), window.open (records URL and
 * features) and anchor downloads. canShare(false) = a desktop browser without file sharing.
 */
function stubs({ canShare = true, share = () => Promise.resolve() } = {}) {
  const saved = { canShare: navigator.canShare, share: navigator.share };
  const origOpen = window.open;
  const origClick = HTMLAnchorElement.prototype.click;
  const out = { shares: [], opens: [], downloads: [] };
  Object.defineProperty(navigator, 'canShare', { value: () => canShare, configurable: true });
  Object.defineProperty(navigator, 'share', { value: (data) => { out.shares.push(data); return share(data); }, configurable: true });
  window.open = (url, target, features) => { out.opens.push({ url, target, features }); return null; };
  HTMLAnchorElement.prototype.click = function () { out.downloads.push(this.download); };
  out.restore = () => {
    window.open = origOpen;
    HTMLAnchorElement.prototype.click = origClick;
    for (const k of ['canShare', 'share']) {
      if (saved[k]) Object.defineProperty(navigator, k, { value: saved[k], configurable: true });
      else delete navigator[k];
    }
  };
  return out;
}
async function withStubs(opts, fn) {
  const s = stubs(opts);
  try { await fn(s); } finally { s.restore(); }
}

async function withDb(fn) {
  const name = 'wa-test-' + crypto.randomUUID();
  await repo.initRepo(name);
  const root = document.createElement('div');
  document.body.append(root);
  try { await fn(root); } finally {
    closeAllModals();
    for (const f of takeCleanups().reverse()) await f();
    root.remove();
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

async function seed() {
  const t = todayYmd();
  const reg = addDays(t, -20);
  await repo.saveSettings({ mosqueName: 'جامع النور' });
  await repo.createStudent({ id: 'AB23CD', name: 'يوسف أحمد', halaqa: 'النور', registeredOn: reg, parentPhone: '0501234567' });
  await repo.createStudent({ id: 'EF45GH', name: 'بلال سالم', halaqa: '', registeredOn: reg });
  await repo.createStudent({ id: 'JK67LM', name: 'عمر خالد', halaqa: 'النور', registeredOn: reg });
  await repo.markPresent('AB23CD', t, 'scan', new Date());
  await repo.markPresent('EF45GH', t, 'manual', new Date());
  await repo.markPresent('AB23CD', addDays(t, -1), 'manual', new Date());
}

/** In the open «مشاركة» dialog: wait until the pages are rendered, then press `action` (send-wa | send-images | send-pdf). */
async function sendFromDialog(action = 'send-wa') {
  const btn = await waitFor(() => { const b = topModal()?.querySelector(`[data-action="${action}"]`); return b && !b.disabled ? b : null; }, `dialog ${action}`, 15000);
  btn.click();
}

const png = () => new File([new Uint8Array([137, 80, 78, 71])], 'a.png', { type: 'image/png' });

// ---------------------------------------------------------------- shareToWhatsApp -------------------------

test('shareToWhatsApp: files + text through the share sheet when files can be shared', async () => {
  await withStubs({}, async (s) => {
    const f = png();
    assertEqual(await shareToWhatsApp({ files: [f], text: 'نص', title: 'ع' }), 'shared');
    assertEqual(s.shares.length, 1);
    assert(s.shares[0].files[0] === f, 'same file');
    assertEqual(s.shares[0].text, 'نص');
    assertEqual(s.opens.length, 0);
    assertEqual(s.downloads.length, 0);
  });
});

test('shareToWhatsApp: no file sharing → download, then the wa.me chooser link with the text', async () => {
  await withStubs({ canShare: false }, async (s) => {
    assertEqual(await shareToWhatsApp({ files: [png()], text: 'حضر *٢*' }), 'downloaded');
    assertEqual(s.shares.length, 0);
    assertEqual(s.downloads, ['a.png']);
    assertEqual(s.opens.length, 1);
    assertEqual(s.opens[0].url, 'https://wa.me/?text=' + encodeURIComponent('حضر *٢*'));
    assertEqual(s.opens[0].target, '_blank');
    assertEqual(s.opens[0].features, 'noopener');
  });
});

test('shareToWhatsApp: cancelled sheet does nothing; a failed share downloads and offers «فتح واتساب» (fresh tap)', async () => {
  await withStubs({ share: () => Promise.reject(new DOMException('x', 'AbortError')) }, async (s) => {
    assertEqual(await shareToWhatsApp({ files: [png()], text: 't' }), false);
    assertEqual(s.opens.length + s.downloads.length, 0);
  });
  await withStubs({ share: () => Promise.reject(new DOMException('x', 'NotAllowedError')) }, async (s) => {
    assertEqual(await shareToWhatsApp({ files: [png()], text: 't' }), 'downloaded');
    assertEqual(s.downloads.length, 1);
    assertEqual(s.opens.length, 0, 'no popup after the used-up tap');
    const t = [...document.querySelectorAll('#toasts .toast.is-sticky')].pop();
    const btn = t && t.querySelector('.toast-action');
    assert(btn && btn.textContent === 'فتح واتساب', 'sticky toast with «فتح واتساب»');
    btn.click();
    assertEqual(textOf(s.opens[0].url), 't');
    assert(!t.isConnected, 'toast removed after the tap');
  });
});

test('shareToWhatsApp: text only opens wa.me (chooser or a given number) and never claims delivery', async () => {
  await withStubs({}, async (s) => {
    assertEqual(await shareToWhatsApp({ text: 'سلام' }), 'opened');
    assertEqual(await shareToWhatsApp({ text: 'سلام', phone: '966501234567' }), 'opened');
    assertEqual(s.shares.length, 0, 'text never goes through the share sheet');
    assertEqual(s.opens.map((o) => o.url.split('?')[0]), ['https://wa.me/', 'https://wa.me/966501234567']);
    const toasts = [...document.querySelectorAll('.toast-text')].map((t) => t.textContent);
    assert(toasts.includes(CHOOSE_CHAT), 'chooser hint');
    assert(!toasts.some((t) => /تم الإرسال|أُرسل/.test(t)), 'no delivery claim');
  });
});

// ---------------------------------------------------------------- parent flow -----------------------------

test('messageParent: +/00 numbers open directly; a 0-number without a country code asks once, saves, continues', async () => {
  await withStubs({}, async (s) => {
    assertEqual(await messageParent({ phone: '+966 50 123 4567', text: 'م' }), 'opened');
    assertEqual(s.opens[0].url, 'https://wa.me/966501234567?text=' + encodeURIComponent('م'));
    assertEqual(await messageParent({ phone: '0501234567', countryCode: '966', text: 'م' }), 'opened');
    assertEqual(s.opens[1].url.split('?')[0], 'https://wa.me/966501234567');
    assert(!topModal(), 'no dialog when the code is known');

    const saved = [];
    const p = messageParent({ phone: '٠٥٠١٢٣٤٥٦٧', countryCode: '', text: 'غاب', saveCountryCode: async (c) => { saved.push(c); } });
    const dlg = await waitFor(topModal, 'country code dialog');
    const input = dlg.querySelector('input');
    const save = dlg.querySelector('[data-action="save"]');
    assert(save.disabled, 'save disabled while empty');
    input.value = '12345';
    input.dispatchEvent(new Event('input'));
    assert(save.disabled && !dlg.querySelector('.field-error').hidden, 'invalid code shows the error');
    input.value = '+٩٦٦';
    input.dispatchEvent(new Event('input'));
    assert(!save.disabled, 'valid code enables save');
    save.click();
    assertEqual(await p, 'opened');
    assertEqual(saved, ['966']);
    assertEqual(s.opens[2].url, 'https://wa.me/966501234567?text=' + encodeURIComponent('غاب'));
  });
});

test('messageParent: cancelling the dialog or an unusable number opens nothing', async () => {
  await withStubs({}, async (s) => {
    const p = messageParent({ phone: '0501234567', text: 'x' });
    (await waitFor(() => topModal()?.querySelector('[data-action="cancel"]'), 'cancel')).click();
    assertEqual(await p, false);
    assertEqual(await messageParent({ phone: '12', countryCode: '966', text: 'x' }), false);
    assertEqual(s.opens.length, 0);
    assert([...document.querySelectorAll('.toast-error .toast-text')].some((t) => t.textContent.includes('لا يصلح لواتساب')));
  });
});

test('askCountryCode: Enter submits a valid code', async () => {
  const p = askCountryCode('0501234567');
  const dlg = await waitFor(topModal, 'dialog');
  assert(dlg.textContent.includes('0501234567'), 'shows the local number');
  const input = dlg.querySelector('input');
  input.value = '00971';
  input.dispatchEvent(new Event('input'));
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  assertEqual(await p, '971');
});

// ---------------------------------------------------------------- view buttons ----------------------------

test('today view: «إرسال عبر واتساب» opens the share dialog, then shares the daily PNG with the summary text', async () => {
  await withDb(async (root) => {
    await seed();
    const { render } = await import('../../js/views/today.js');
    await render(root);
    const btn = root.querySelector('[data-action="wa-share"]');
    assert(btn && !btn.disabled && btn.textContent.includes('إرسال عبر واتساب'), 'button');
    assert(btn.classList.contains('btn-wa') && btn.querySelector('svg.icon'), 'styled with icon');
    assert(root.querySelector('.share-btn')?.textContent.includes('مشاركة'), 'share button kept');
    await withStubs({}, async (s) => {
      btn.click();
      await sendFromDialog('send-wa');
      await waitFor(() => s.shares.length, 'share call', 15000);
      const d = s.shares[0];
      assertEqual(d.files.length, 1);
      assertEqual(d.files[0].type, 'image/jpeg');
      assertEqual(d.files[0].name, `تقرير-الفجر-${todayYmd()}.jpg`);
      assert(d.files[0].size > 1000, 'real PNG');
      assert(d.text.startsWith('*حضور صلاة الفجر — جامع النور*'), d.text.slice(0, 60));
      assert(d.text.includes('حضر *٢* من ٣'), d.text);
      assert(d.text.includes('يوسف أحمد') && d.text.includes('بلال سالم'));
      assert(!d.text.includes('عمر خالد'), 'absentee not named');
      await waitFor(() => !topModal(), 'dialog closed after sending');
    });
  });
});

test('today view: custom group header template is used', async () => {
  await withDb(async (root) => {
    await seed();
    await repo.saveSettings({ messageTemplates: { groupDaily: 'مجموعة {اسم_المسجد}: {عدد_الحضور}' } });
    const { render } = await import('../../js/views/today.js');
    await render(root);
    await withStubs({ canShare: false }, async (s) => {
      root.querySelector('[data-action="wa-share"]').click();
      await sendFromDialog('send-wa');
      await waitFor(() => s.opens.length, 'open', 15000);
      assertEqual(textOf(s.opens[0].url).split('\n')[0], 'مجموعة جامع النور: ٢');
      assertEqual(s.downloads, [`تقرير-الفجر-${todayYmd()}.jpg`]);
    });
  });
});

test('honor view: participants and top boards send the PNG + list text', async () => {
  await withDb(async (root) => {
    await seed();
    await calendarHoldingYesterday();
    const { render } = await import('../../js/views/honor.js');
    await render(root, { tab: 'participants' });
    // The board keeps its period for the session (an earlier test may have stepped back): return to the current one.
    for (let i = 0; i < 24 && !root.querySelector('.board-tile'); i++) {
      const next = root.querySelector('[data-step="1"]');
      if (!next || next.disabled) break;
      next.click();
    }
    assert(root.querySelector('.board-tile'), 'participants shown');
    await withStubs({}, async (s) => {
      root.querySelector('[data-action="wa-share"]').click();
      await sendFromDialog('send-wa');
      await waitFor(() => s.shares.length, 'share', 15000);
      assert(s.shares[0].files[0].name.startsWith('لوحة-الشرف-'), s.shares[0].files[0].name);
      assert(s.shares[0].text.includes('المشاركون في صلاة الفجر') && s.shares[0].text.includes('• يوسف أحمد'), s.shares[0].text);
      await waitFor(() => !topModal(), 'dialog closed');
      root.querySelector('[data-tab="top"]').click();
      await sleep(50);
      root.querySelector('[data-action="wa-share"]').click();
      await sendFromDialog('send-wa');
      await waitFor(() => s.shares.length === 2, 'second share', 15000);
      assert(s.shares[1].files[0].name.startsWith('لوحة-الشرف-الأكثر-حضوراً'), s.shares[1].files[0].name);
      assert(s.shares[1].text.includes('🥇 ١. يوسف أحمد — يومان'), s.shares[1].text);
    });
  });
});

test('reports view: Excel file + summary text; fallback downloads the .xlsx then opens the chooser', async () => {
  await withDb(async (root) => {
    await seed();
    const { render } = await import('../../js/views/reports.js');
    await render(root, {});
    const btn = root.querySelector('[data-action="wa-share"]');
    assert(btn && !btn.disabled, 'button');
    assert(root.querySelector('[data-action="excel"]'), 'Excel export kept');
    await withStubs({}, async (s) => {
      btn.click();
      await waitFor(() => s.shares.length, 'share');
      const f = s.shares[0].files[0];
      assertEqual(f.type, XLSX_MIME);
      assert(/^رجال-الفجر-.+\.xlsx$/.test(f.name), f.name);
      assert(s.shares[0].text.startsWith('*جامع النور — تقرير حضور الفجر — '), s.shares[0].text);
      assert(s.shares[0].text.includes('عدد الطلاب: ٣') && s.shares[0].text.includes('🥇 يوسف أحمد'), s.shares[0].text);
    });
    await withStubs({ canShare: false }, async (s) => {
      btn.click();
      await waitFor(() => s.opens.length, 'open');
      assert(s.downloads[0].endsWith('.xlsx'));
      assert(textOf(s.opens[0].url).includes('مرفق ملف Excel'));
    });
  });
});

test('cards view: single card sends its high-res PNG; bulk view has no WhatsApp button', async () => {
  await withDb(async (root) => {
    await seed();
    const { render } = await import('../../js/views/cards.js');
    await render(root, {});
    assert(!root.querySelector('[data-action="wa-card"]'), 'no bulk WhatsApp');
    for (const f of takeCleanups().reverse()) await f();
    root.replaceChildren();
    await render(root, { id: 'AB23CD' });
    await withStubs({}, async (s) => {
      root.querySelector('[data-action="wa-card"]').click();
      await waitFor(() => s.shares.length, 'share', 15000);
      const f = s.shares[0].files[0];
      assertEqual(f.type, 'image/png');
      assertEqual(f.name, 'بطاقة-يوسف-أحمد-AB23CD.png');
      assert(s.shares[0].text.includes('يوسف أحمد') && s.shares[0].text.includes('جامع النور'));
    });
  });
});

// ---------------------------------------------------------------- settings & backup ------------------------

test('settings: country code validates and saves; templates edit, insert placeholders, reset', async () => {
  await withDb(async (root) => {
    const { render } = await import('../../js/views/settings.js');
    await render(root);
    const cc = root.querySelector('.cc-input');
    assert(cc, 'country code field');
    cc.value = '12a';
    cc.dispatchEvent(new Event('input'));
    assertEqual(cc.getAttribute('aria-invalid'), 'true');
    cc.value = '+966';
    cc.dispatchEvent(new Event('input'));
    cc.dispatchEvent(new Event('change'));
    assertEqual(cc.value, '966');
    await waitFor(() => true);
    await sleep(50);
    assertEqual((await repo.getSettings()).countryCode, '966');
    assert(root.querySelector('.cc-example').textContent.includes('+966501234567'));

    const keys = [...root.querySelectorAll('details.tpl')].map((d) => d.dataset.tpl);
    assertEqual(keys, ['groupDaily', 'parentAbsent', 'parentPresent', 'parentReport']);
    const box = root.querySelector('[data-tpl="parentAbsent"]');
    const ta = box.querySelector('textarea');
    assertEqual(ta.value, DEFAULT_TEMPLATES.parentAbsent);
    ta.value = 'غاب ';
    ta.setSelectionRange(4, 4);
    box.querySelector('[data-ph="اسم_الطالب"]').click();
    assertEqual(ta.value, 'غاب {اسم_الطالب}');
    ta.dispatchEvent(new Event('change'));
    await sleep(50);
    assertEqual((await repo.getSettings()).messageTemplates, { parentAbsent: 'غاب {اسم_الطالب}' });
    assert(box.querySelector('.tpl-preview').textContent.includes('غاب سالم أحمد'), 'live preview');
    assertEqual(box.querySelector('.badge').textContent, 'معدَّل');
    const reset = box.querySelector('[data-reset="parentAbsent"]');
    assert(!reset.hidden, 'reset shown');
    reset.click();
    await sleep(50);
    assertEqual(ta.value, DEFAULT_TEMPLATES.parentAbsent);
    assertEqual((await repo.getSettings()).messageTemplates, {});
    assert(reset.hidden, 'reset hidden again');
  });
});

test('backup: country code and templates travel in the file; replace takes them, merge keeps local ones', async () => {
  await withDb(async () => {
    await repo.saveSettings({ countryCode: '966', messageTemplates: { parentReport: 'تقرير {اسم_الطالب}' } });
    let threw = false;
    try { await repo.saveSettings({ countryCode: '+1' }); } catch { threw = true; }
    assert(threw, 'invalid code rejected by the repository');
    const file = await repo.exportBackup();
    assertEqual(file.settings.countryCode, '966');
    assertEqual(file.settings.messageTemplates, { parentReport: 'تقرير {اسم_الطالب}' });

    await repo.saveSettings({ countryCode: '', messageTemplates: {} });
    await repo.importBackup(file, 'replace');
    let st = await repo.getSettings();
    assertEqual(st.countryCode, '966');
    assertEqual(st.messageTemplates, { parentReport: 'تقرير {اسم_الطالب}' });

    await repo.saveSettings({ countryCode: '20', messageTemplates: { parentAbsent: 'محلي' } });
    await repo.importBackup(file, 'merge');
    st = await repo.getSettings();
    assertEqual(st.countryCode, '20');
    assertEqual(st.messageTemplates, { parentReport: 'تقرير {اسم_الطالب}', parentAbsent: 'محلي' });
    await repo.saveSettings({ countryCode: '' });
    await repo.importBackup(file, 'merge');
    assertEqual((await repo.getSettings()).countryCode, '966', 'merge fills a missing code');
  });
});
