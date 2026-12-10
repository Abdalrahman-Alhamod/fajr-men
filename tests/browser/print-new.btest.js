// Print what changed (1.8.0): the «جديدة» set on the cards screen (`?new=1`, its chip), exact sets by link
// (`?ids=`, and `?sel=` for a long list kept in session storage), `cardsPrintedAt` written after a print and a ZIP
// (not after an empty print, and never dropping a new student whose card was not printed), the options box open
// on first use and closed after, the three hand-offs (import, quick photos, add one student) and setup step 4.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { render as renderCards } from '../../js/views/cards.js';
import { render as renderStudents } from '../../js/views/students.js';
import { render as renderQuick } from '../../js/views/quick-photos.js';
import { render as renderSetup } from '../../js/views/setup.js';
import { newCardStudents, cardsLinkFor, IDS_IN_LINK_MAX } from '../../js/core/cards-new.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { closeAllModals } from '../../js/ui/dom.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what = 'condition', ms = 5000) {
  const t0 = performance.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (performance.now() - t0 > ms) throw new Error('timed out waiting for ' + what);
    await sleep(20);
  }
}

// a download started by a test must not leave the test page
const noDownload = (e) => { if (e.target instanceof HTMLAnchorElement && e.target.hasAttribute('download')) e.preventDefault(); };

async function withDb(fn) {
  const name = 'print-new-' + crypto.randomUUID();
  await repo.initRepo(name);
  const root = document.createElement('div');
  document.body.append(root);
  const hash = location.hash;
  document.addEventListener('click', noDownload, true);
  try { await fn(root); } finally {
    document.removeEventListener('click', noDownload, true);
    closeAllModals();
    await sleep(50);
    for (const f of takeCleanups().reverse()) await f();
    document.querySelectorAll('#toasts .toast').forEach((t) => t.remove());
    document.querySelectorAll('.fab').forEach((f) => f.remove());
    root.remove();
    history.replaceState(null, '', location.pathname + location.search + hash);
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
}

async function view(root, render, params = {}) {
  for (const f of takeCleanups().reverse()) await f();
  root.replaceChildren();
  await render(root, params);
  await until(() => !root.querySelector('.card-sheets[aria-busy="true"]'), 'sheets drawn');
  return root;
}
const shownIds = (root) => [...root.querySelectorAll('.card-sheet:not(.is-back) .qr-card')].map((c) => c.dataset.id);
const printedAt = async () => (await repo.getSettings()).cardsPrintedAt;
function photoBlob(color = '#7FA7C9') {
  const c = document.createElement('canvas'); c.width = c.height = 48;
  const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 48, 48);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
}
/** A browser print as the page sees it (Ctrl+P or the button): beforeprint, then afterprint. */
function firePrint() {
  window.dispatchEvent(new Event('beforeprint'));
  window.dispatchEvent(new Event('afterprint'));
}

/** old: printed before; then (after the mark) new, photo (photo changed), edited (name changed only). */
async function seedSincePrint() {
  const old = await repo.createStudent({ name: 'قديم' });
  const photo = await repo.createStudent({ name: 'صورته تغيّرت' });
  const edited = await repo.createStudent({ name: 'عُدّل اسمه' });
  await sleep(5);
  const mark = Date.now();
  await repo.saveSettings({ cardsPrintedAt: mark });
  await sleep(5);
  const fresh = await repo.createStudent({ name: 'جديد' });
  await repo.updateStudent(photo.id, { photo: await photoBlob() });
  await repo.updateStudent(edited.id, { name: 'عُدّل اسمه فقط' });
  return { old, photo, edited, fresh, mark };
}

test('print-new: ?new=1 shows the new and the re-photographed students only; the chip counts them', async () => {
  await withDb(async (root) => {
    const { photo, fresh } = await seedSincePrint();
    await view(root, renderCards, { new: '1' });
    assertEqual(shownIds(root).sort(), [photo.id, fresh.id].sort());
    const chip = root.querySelector('[data-new-filter]');
    assert(chip, 'the «جديدة» chip');
    assertEqual(chip.textContent, 'الجديدة منذ آخر طباعة (٢)');
    assertEqual(chip.getAttribute('aria-pressed'), 'true');
    chip.click(); // off: everyone again
    await until(() => shownIds(root).length === 4, 'all four');
    assertEqual(chip.getAttribute('aria-pressed'), 'false');
    chip.click(); // on again
    await until(() => shownIds(root).length === 2, 'the two again');
  });
});

test('print-new: the chip is there without ?new=1, off, and the students list counts the same set', async () => {
  await withDb(async (root) => {
    await seedSincePrint();
    await view(root, renderCards);
    assertEqual(shownIds(root).length, 4);
    assertEqual(root.querySelector('[data-new-filter]').getAttribute('aria-pressed'), 'false');
    for (const f of takeCleanups().reverse()) await f();
    root.replaceChildren();
    await renderStudents(root, {});
    assertEqual(root.querySelector('[data-action="print-new"]').textContent, 'طباعة الجديدة (٢)');
  });
});

test('print-new: ?ids= prints exactly those students; unknown ids are ignored', async () => {
  await withDb(async (root) => {
    const [a, , c] = [await repo.createStudent({ name: 'أ' }), await repo.createStudent({ name: 'ب' }), await repo.createStudent({ name: 'ج' })];
    await view(root, renderCards, { ids: `${a.id},ZZZZZZ,${c.id}` });
    assertEqual(shownIds(root).sort(), [a.id, c.id].sort());
    assertEqual(root.querySelector('.cards-title').textContent, 'بطاقات الطلاب المختارين');
    assertEqual(root.querySelector('[data-action="pick"] .pick-label').textContent, 'اختيار الطلاب (٢)');
    root.querySelector('[data-action="clear-pick"]').click(); // back to everyone
    await until(() => shownIds(root).length === 3, 'everyone');
  });
});

test('print-new: a long list (over the link limit) goes through session storage and prints exactly that set', async () => {
  await withDb(async (root) => {
    const n = IDS_IN_LINK_MAX + 30;
    const made = await repo.importStudents(Array.from({ length: n + 5 }, (_, i) => ({ name: `طالب ${i + 1}` })));
    const ids = made.slice(0, n).map((s) => s.id);
    const link = cardsLinkFor(ids, sessionStorage);
    assert(/^#\/cards\?sel=[\w-]+$/.test(link), link);
    assert(link.length < 40, 'a short link: ' + link.length);
    const sel = new URLSearchParams(link.split('?')[1]).get('sel');
    await repo.saveSettings({ cardLayout: 'stickers' }); // 20 to a sheet: fewer sheets to draw
    await view(root, renderCards, { sel });
    assertEqual(shownIds(root).length, n);
    assertEqual(new Set(shownIds(root)), new Set(ids));
    // a token with nothing behind it (another tab): nobody, never the whole roster
    await view(root, renderCards, { sel: 'missing' });
    assertEqual(shownIds(root).length, 0);
    assert(root.querySelector('[data-action="print"]').disabled, 'nothing to print');
  });
});

test('print-new: a print sets cardsPrintedAt to the print time; the «جديدة» set is empty after', async () => {
  await withDb(async (root) => {
    await seedSincePrint();
    await view(root, renderCards, { new: '1' });
    const t0 = Date.now();
    firePrint();
    const at = await until(async () => { const v = await printedAt(); return v >= t0 ? v : null; }, 'cardsPrintedAt');
    assert(at <= Date.now(), String(at));
    assertEqual(newCardStudents(await repo.listStudents(), at).length, 0);
  });
});

test('print-new: an empty print (nothing selected) does not set cardsPrintedAt', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أ' });
    await view(root, renderCards, { ids: 'ZZZZZZ' });
    assertEqual(shownIds(root).length, 0);
    firePrint();
    await sleep(150);
    assertEqual(await printedAt(), null);
  });
});

test('print-new: printing one card keeps the other new students new', async () => {
  await withDb(async (root) => {
    const { fresh, photo } = await seedSincePrint();
    await view(root, renderCards, { id: fresh.id });
    const before = await printedAt();
    firePrint();
    await sleep(150);
    const at = await printedAt();
    assert(at >= before, 'never back');
    assert(newCardStudents(await repo.listStudents(), at).some((s) => s.id === photo.id), 'the re-photographed one is still new');
  });
});

test('print-new: a print never made before ticks setup step 4', async () => {
  await withDb(async (root) => {
    await repo.saveSettings({ mosqueName: 'جامع' });
    await repo.createStudent({ name: 'أ' });
    await view(root, renderCards);
    firePrint();
    await until(async () => Number.isFinite(await printedAt()), 'cardsPrintedAt');
    for (const f of takeCleanups().reverse()) await f();
    root.replaceChildren();
    await renderSetup(root, {});
    assertEqual(root.querySelector('[data-setup-item="cards"]')?.dataset.done, 'true');
  });
});

test('print-new: a ZIP downloaded sets cardsPrintedAt; a cancelled one does not', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أ' });
    await repo.createStudent({ name: 'ب' });
    await view(root, renderCards);
    root.querySelector('[data-action="zip"]').click();
    let dlg = await until(() => document.querySelector('.zip-modal'), 'zip dialog');
    dlg.querySelector('[data-action="cancel"]').click();
    await sleep(150);
    assertEqual(await printedAt(), null, 'cancelled');
    const clicked = Date.now();
    root.querySelector('[data-action="zip"]').click();
    dlg = await until(() => document.querySelector('.zip-modal.is-ready'), 'zip ready', 20000);
    await sleep(20);
    const t0 = Date.now();
    dlg.querySelector('[data-action="zip-download"]').click();
    const at = await until(async () => { const v = await printedAt(); return Number.isFinite(v) ? v : null; }, 'cardsPrintedAt');
    assert(at >= clicked && at < t0, `the mark is the time of the click, not of the download: ${at} ${clicked} ${t0}`);
  });
});

test('print-new: the options box is open on first use and closed once cards were printed; every option stays', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أ' });
    await view(root, renderCards);
    const box = root.querySelector('details.cards-options-box');
    assert(box, 'the options box');
    assert(box.open, 'open on first use');
    const summary = box.querySelector('summary').textContent;
    assert(summary.startsWith('خيارات الطباعة: '), summary);
    assert(summary.includes('قياسية') && summary.includes('عمودي') && summary.includes('علامات القص'), summary);
    for (const sel of ['[data-size]', '[data-sizes-more]', '[data-orient="l"]', '[data-custom-w]', '[data-cuts]', '[data-card-halaqa]', '[data-card-punch]', '[data-card-back]', '[data-card-parent]']) {
      assert(box.querySelector(sel), 'in the box: ' + sel);
    }
    assert(!box.querySelector('[data-action="pick"]') && !box.querySelector('[data-action="print"]'), 'the selection and printing stay outside');
    // the summary follows the options
    box.querySelector('[data-orient="l"]').click();
    await until(() => box.querySelector('summary').textContent.includes('أفقي'), 'summary follows');
    box.querySelector('[data-cuts]').click();
    await until(() => !box.querySelector('summary').textContent.includes('علامات القص'), 'cut marks off');

    await repo.saveSettings({ cardsPrintedAt: Date.now() });
    await view(root, renderCards);
    const closed = root.querySelector('details.cards-options-box');
    assert(!closed.open, 'closed once printed');
    assert(closed.querySelector('[data-cuts]') && closed.querySelector('[data-size="std"]'), 'options still in the DOM');
  });
});

test('print-new: the quick-photos end prints only the students photographed in that session', async () => {
  await withDb(async (root) => {
    const a = await repo.createStudent({ name: 'أ' });
    await repo.createStudent({ name: 'ب' });
    await view(root, renderQuick);
    const first = root.querySelector('[data-qp-name]').textContent;
    const input = root.querySelector('[data-qp-input="camera"]');
    Object.defineProperty(input, 'files', { value: [new File([await photoBlob()], 'p.jpg', { type: 'image/jpeg' })], configurable: true });
    input.dispatchEvent(new Event('change'));
    await until(() => root.querySelector('.qp-status').textContent.includes('تم'), 'saved');
    root.querySelector('[data-action="qp-next"]').click();
    root.querySelector('[data-action="qp-skip"]').click();
    const link = [...root.querySelectorAll('.qp-done a')].find((x) => x.textContent.includes('طباعة البطاقات'));
    const shot = (await repo.listStudents()).find((s) => s.name === first);
    assertEqual(link.getAttribute('href'), `#/cards?ids=${shot.id}`);
    assert(first === a.name || first === 'ب');
  });
});

test('print-new: adding one student offers «طباعة بطاقته» → that card', async () => {
  const prev = window.fajrUnsupported;
  window.fajrUnsupported = true; // importing the form pulls in app.js: do not boot the app inside the test page
  let renderForm;
  try { ({ render: renderForm } = await import('../../js/views/student-form.js')); } finally { window.fajrUnsupported = prev; }
  await withDb(async (root) => {
    await renderForm(root, {});
    const name = root.querySelector('form.student-form input[aria-required="true"]');
    name.value = 'طالب جديد';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    root.querySelector('form.student-form').requestSubmit();
    const t = await until(() => [...document.querySelectorAll('#toasts .toast')].find((x) => x.textContent.includes('تمت إضافة الطالب')), 'toast');
    const action = t.querySelector('.toast-action');
    assertEqual(action?.textContent, 'طباعة بطاقته');
    assert(t.classList.contains('is-sticky'), 'stays until used or the page is left');
    const made = (await repo.listStudents()).find((s) => s.name === 'طالب جديد');
    action.click();
    await until(() => location.hash === `#/cards?id=${made.id}`, 'to the card: ' + location.hash);
    assert(!t.isConnected, 'the toast goes once used');
  });
});

test('print-new: print while the preview is still being built records nothing', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أ' });
    await view(root, renderCards);
    root.querySelector('.card-sheets').setAttribute('aria-busy', 'true'); // as while the sheets are being drawn
    firePrint();
    await sleep(150);
    assertEqual(await printedAt(), null, 'a partial preview is not a print');
    document.querySelectorAll('#toasts .toast').forEach((t) => t.remove());
    root.querySelector('.card-sheets').removeAttribute('aria-busy');
    firePrint();
    await until(async () => Number.isFinite(await printedAt()), 'the complete preview counts');
  });
});

test('print-new: a halaqa change keeps the link selection in the hash; «إلغاء الاختيار» drops it', async () => {
  await withDb(async (root) => {
    const a = await repo.createStudent({ name: 'أ', halaqa: 'النور' });
    const b = await repo.createStudent({ name: 'ب', halaqa: 'الهدى' });
    history.replaceState(null, '', `#/cards?ids=${a.id},${b.id}`);
    await view(root, renderCards, { ids: `${a.id},${b.id}` });
    const sel = root.querySelector('select.halaqa-filter');
    sel.value = [...sel.options].find((o) => o.textContent.includes('النور')).value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => shownIds(root).length === 1, 'one halaqa');
    const q = new URLSearchParams(location.hash.split('?')[1]);
    assertEqual(q.get('ids'), `${a.id},${b.id}`, 'the selection stays in the hash: ' + location.hash);
    assertEqual(q.get('halaqa'), 'النور');
    root.querySelector('[data-action="clear-pick"]').click();
    await until(() => shownIds(root).length === 1 && root.querySelector('[data-action="clear-pick"]').hidden, 'cleared');
    assertEqual(location.hash, '#/cards?halaqa=' + encodeURIComponent('النور'), 'no stale selection in the hash');
  });
});

test('print-new: an expired ?sel= says so and offers all the cards', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أ' });
    await view(root, renderCards, { sel: 'gone' });
    assertEqual(root.querySelector('.cards-empty .empty-title').textContent, 'لم يعد هذا الاختيار محفوظاً');
    assert(root.querySelector('.cards-empty .empty-text'), 'explains why');
    root.querySelector('.cards-empty button').click();
    await until(() => shownIds(root).length === 1, 'everyone');
    assertEqual(location.hash.includes('sel='), false, 'the dead token is out of the hash');
  });
});

test('print-new: the «جديدة» title keeps the photo filter suffix', async () => {
  await withDb(async (root) => {
    await seedSincePrint();
    await view(root, renderCards, { new: '1', photo: 'none' });
    assertEqual(root.querySelector('.cards-title').textContent, 'البطاقات الجديدة منذ آخر طباعة — بدون صورة');
  });
});

test('print-new: the «طباعة بطاقته» toast goes once the student page is left', async () => {
  const prev = window.fajrUnsupported;
  window.fajrUnsupported = true;
  let renderForm;
  try { ({ render: renderForm } = await import('../../js/views/student-form.js')); } finally { window.fajrUnsupported = prev; }
  await withDb(async (root) => {
    await renderForm(root, {});
    const name = root.querySelector('form.student-form input[aria-required="true"]');
    name.value = 'طالب آخر';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    root.querySelector('form.student-form').requestSubmit();
    const t = await until(() => [...document.querySelectorAll('#toasts .toast')].find((x) => x.textContent.includes('تمت إضافة الطالب')), 'toast');
    await sleep(3600); // longer than a plain toast lives
    assert(t.isConnected, 'still there on the student page');
    location.hash = '#/students';
    await until(() => !t.isConnected, 'gone after leaving');
  });
});
