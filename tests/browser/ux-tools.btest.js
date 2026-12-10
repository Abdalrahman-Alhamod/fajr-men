// The students «أدوات» menu (1.8.0): one <details> holds print cards, print new, quick photos, import and sort;
// per-role items, the photo chips only when photos are missing, keyboard + Escape + outside tap.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { render as renderStudents } from '../../js/views/students.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { closeAllModals } from '../../js/ui/dom.js';
import { setSyncRole } from '../../js/ui/sync-gate.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const photoBlob = () => new Promise((r) => {
  const c = document.createElement('canvas'); c.width = c.height = 16;
  c.getContext('2d').fillRect(0, 0, 16, 16);
  c.toBlob(r, 'image/jpeg', 0.9);
});

async function withDb(fn) {
  const name = 'ux-tools-' + crypto.randomUUID();
  await repo.initRepo(name);
  const root = document.createElement('div');
  document.body.append(root);
  try { await fn(root); } finally {
    setSyncRole(null);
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
const items = (root) => [...root.querySelectorAll('.students-tools [data-action], .students-tools select[data-sort]')]
  .map((e) => e.dataset.action || 'sort');

test('tools menu: a labeled «أدوات» details holds the items; a supervisor sees them all', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أحمد' });
    await view(root);
    const d = root.querySelector('details.students-tools');
    assert(d, 'details exists');
    assertEqual(d.querySelector('summary').textContent.trim(), 'أدوات');
    assert(!d.open, 'closed by default');
    assertEqual(items(root), ['print-cards', 'print-new', 'quick-photos', 'import', 'sort']);
    assertEqual(root.querySelector('[data-action="print-cards"]').textContent.trim(), 'طباعة البطاقات');
    assertEqual(root.querySelector('[data-action="print-new"]').textContent.trim(), 'طباعة الجديدة (١)');
    assertEqual(root.querySelector('[data-action="print-new"]').getAttribute('href'), '#/cards?new=1');
    assertEqual(root.querySelector('[data-action="quick-photos"]').textContent.trim(), 'إضافة الصور بسرعة (١)');
    assertEqual(root.querySelector('[data-action="import"]').getAttribute('href'), '#/students/import');
    assert(!root.querySelector('.cards-link'), 'the old icon is gone');
  });
});

test('tools menu: a scanner gets only print cards and sort', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أحمد' });
    setSyncRole('scanner');
    await view(root);
    assertEqual(items(root), ['print-cards', 'sort']);
    setSyncRole('member');
    await tick(60);
    assertEqual(items(root), ['print-cards', 'print-new', 'quick-photos', 'import', 'sort']);
  });
});

test('tools menu: «طباعة الجديدة» only when something is new; the halaqa filter reaches print cards', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أحمد', halaqa: 'النور', photo: await photoBlob() });
    await repo.saveSettings({ cardsPrintedAt: Date.now() + 60000 });
    await view(root);
    assert(!root.querySelector('[data-action="print-new"]'), 'nothing new after the print');
    assert(!root.querySelector('[data-action="quick-photos"]'), 'no photo is missing');
    assertEqual(root.querySelector('[data-action="print-cards"]').getAttribute('href'), '#/cards');
    const sel = root.querySelector('select.halaqa-filter');
    sel.value = [...sel.options].find((o) => o.textContent.includes('النور')).value;
    sel.dispatchEvent(new Event('change'));
    await tick(20);
    assertEqual(root.querySelector('[data-action="print-cards"]').getAttribute('href'), '#/cards?halaqa=' + encodeURIComponent('النور'));
    sel.value = sel.options[0].value; sel.dispatchEvent(new Event('change'));
  });
});

test('photo chips: only while photos are missing and the lists show photos', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أحمد' });
    await repo.createStudent({ name: 'خالد', photo: await photoBlob() });
    await view(root);
    assertEqual(root.querySelectorAll('[data-photo-filter]').length, 2, 'chips while one is missing');
    await repo.saveSettings({ photoDisplay: { lists: false } });
    await view(root);
    assert(!root.querySelector('[data-photo-filter]'), 'no chips when lists hide photos');
    await repo.saveSettings({ photoDisplay: { lists: true } });
    const s = (await repo.listStudents()).find((x) => x.name === 'أحمد');
    await repo.updateStudent(s.id, { photo: await photoBlob() });
    await view(root);
    assert(!root.querySelector('[data-photo-filter]'), 'no chips when no photo is missing');
  });
});

test('tools menu: keyboard opens it; Escape and an outside tap close it; focus returns to the summary', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أحمد' });
    await view(root);
    const d = root.querySelector('details.students-tools');
    const sum = d.querySelector('summary');
    sum.focus();
    sum.click(); // Enter/Space on a summary fire a click
    assert(d.open, 'opened');
    root.querySelector('[data-action="print-cards"]').focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert(!d.open, 'closed by Escape');
    assertEqual(document.activeElement, sum, 'focus back on the summary');
    sum.click();
    assert(d.open);
    root.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    assert(!d.open, 'closed by an outside tap');
    sum.click();
    d.querySelector('.students-tools-panel').dispatchEvent(new Event('pointerdown', { bubbles: true }));
    assert(d.open, 'a tap inside keeps it open');
    sum.click();
    assert(!d.open, 'the summary toggles it shut');
    assert(!sum.hasAttribute('aria-haspopup'), 'a details summary needs no aria-haspopup');
    sum.click();
    root.querySelector('[data-action="import"]').focus();
    root.querySelector('[data-action="import"]').dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: root.querySelector('[data-action="print-cards"]') }));
    assert(d.open, 'focus moving inside keeps it open');
    d.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.body }));
    assert(!d.open, 'focus leaving the menu closes it');
  });
});

test('tools menu: sort inside the menu still saves and reorders', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'أ' });
    await repo.createStudent({ name: 'ب' });
    await view(root);
    const sel = root.querySelector('.students-tools select[data-sort]');
    sel.value = 'added'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    await tick(30);
    assertEqual((await repo.getSettings()).studentsSort, 'added');
  });
});
