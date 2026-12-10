// Student import from a spreadsheet (spec Part 2): the page (#/students/import) reading a real xlsx/csv, the
// preview counts and filter chips, the column mapping, the all-or-nothing save (importStudents) with the sync
// outbox, the limits, the template download and the two entry points.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { render as renderImport } from '../../js/views/student-import.js';
import { render as renderStudents } from '../../js/views/students.js';
import { render as renderSettings } from '../../js/views/settings.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { closeAllModals } from '../../js/ui/dom.js';
import { todayYmd } from '../../js/core/dates.js';
import { ERR_TOO_BIG, ERR_TOO_MANY_ROWS, ERR_UNREADABLE, MAX_BYTES, WARN_PHONE, DUPLICATE_HINT } from '../../js/core/student-import.js';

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

const STATE = {
  server: 'https://sync.example', group: 'G1', deviceId: 'dev-a', token: 'secret-token', role: 'main',
  deviceName: 'هاتف', dataKey: new Uint8Array(32).fill(7), lastSeq: 0, lastPushAt: null, lastPullAt: null,
  lastError: null, sessionPulledAfter: 0,
};

async function withDb(fn) {
  const name = 'import-test-' + crypto.randomUUID();
  await repo.initRepo(name);
  const root = document.createElement('div');
  document.body.append(root);
  const hash = location.hash;
  try { await fn(root, name); } finally {
    closeAllModals();
    for (const f of takeCleanups().reverse()) await f();
    document.querySelectorAll('.fab').forEach((f) => f.remove());
    document.querySelectorAll('#toasts .toast').forEach((t) => t.remove());
    root.remove();
    history.replaceState(null, '', location.pathname + location.search + hash);
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
function xlsxFile(aoa, name = 'طلاب.xlsx') {
  const X = globalThis.XLSX;
  const wb = X.utils.book_new();
  X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(aoa), 'الطلاب');
  X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([['الاسم'], ['ورقة ثانية لا تُقرأ']]), 'أخرى');
  return new File([X.write(wb, { type: 'array', bookType: 'xlsx' })], name, { type: XLSX_TYPE });
}

async function choose(root, file) {
  const input = root.querySelector('input[data-import-file]');
  assert(input, 'file input');
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await waitFor(() => !root.querySelector('[aria-busy="true"]'), 'reading done');
  await sleep(10);
}

async function mount(root) {
  for (const f of takeCleanups().reverse()) await f();
  root.replaceChildren();
  await renderImport(root);
}

const rowNames = (root) => [...root.querySelectorAll('[data-import-row]')].map((r) => r.querySelector('.import-name').textContent);
const chip = (root, s) => root.querySelector(`[data-import-status="${s}"]`);
const lastToast = () => document.querySelector('#toasts .toast:last-child');

const MIXED = [
  ['الاسم', 'الحلقة', 'هاتف ولي الأمر', 'تاريخ الميلاد'],
  ['أحمد علي', 'النور', '0501234567', '2012-05-14'],
  ['احمد علي', 'النور', '', ''], // spelling variant of the row above: duplicate in the file
  ['خالد', 'الفرقان', '', ''], // already a student
  ['', 'النور', '0501111111', ''], // no name
  [], // empty: ignored silently
  ['سعد', '', '12', ''], // bad phone: a warning, still new
];

test('import: preview counts, summary, filter chips, warnings and the confirm label', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'خالد' });
    await mount(root);
    assert(root.querySelector('[data-import-template]'), 'template link on step 1');
    await choose(root, xlsxFile(MIXED));
    assertEqual(root.querySelector('[data-import-summary]').textContent, 'سيُضاف طالبان · يُتخطّى ٣');
    assertEqual(rowNames(root), ['أحمد علي', 'احمد علي', 'خالد', '—', 'سعد']);
    assert(chip(root, 'new').textContent.includes('٢'), chip(root, 'new').textContent);
    assert(chip(root, 'exists').textContent.includes('موجود مسبقاً'), 'exists chip');
    assert(chip(root, 'dup').textContent.includes('١'), 'dup chip');
    assert(chip(root, 'noname').textContent.includes('١'), 'noname chip');
    const rows = [...root.querySelectorAll('[data-import-row]')];
    assertEqual(rows.map((r) => r.dataset.importRow), ['new', 'dup', 'exists', 'noname', 'new']);
    assert(rows[0].textContent.includes('٢'), 'row number shown in Arabic digits (sheet row 2)');
    assert(rows[1].textContent.includes(DUPLICATE_HINT), 'duplicate hint');
    assert(rows[4].textContent.includes(WARN_PHONE), 'phone warning');
    const confirm = root.querySelector('[data-import-confirm]');
    assertEqual(confirm.textContent.trim(), 'إضافة طالبين');
    assert(!confirm.disabled, 'enabled');
    chip(root, 'exists').click();
    await sleep(10);
    assertEqual(rowNames(root), ['خالد']);
    assertEqual(chip(root, 'exists').getAttribute('aria-pressed'), 'true');
    chip(root, 'exists').click();
    await sleep(10);
    assertEqual(rowNames(root).length, 5, 'pressing again shows every row');
    assert(root.querySelector('[data-import-map]').textContent.includes('الاسم: العمود أ'), root.querySelector('[data-import-map]').textContent);
  });
});

test('import: nothing new → the confirm is disabled', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'خالد' });
    await mount(root);
    await choose(root, xlsxFile([['الاسم'], ['خالد']]));
    assert(root.querySelector('[data-import-confirm]').disabled, 'disabled at 0');
  });
});

test('import: changing the mapping re-runs the preview; no name column asks for it', async () => {
  await withDb(async (root) => {
    await mount(root);
    // No header: column A numbers, B names, C halaqat.
    await choose(root, xlsxFile([[1, 'محمد', 'النور'], [2, 'يوسف', 'الفرقان'], [3, 'بلال', 'النور']]));
    assertEqual(rowNames(root), ['محمد', 'يوسف', 'بلال']);
    const map = root.querySelector('[data-import-map]');
    const sel = map.querySelector('select[data-map-field="name"]');
    assert(sel, 'name select');
    sel.value = '2';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(10);
    assertEqual(rowNames(root), ['النور', 'الفرقان', 'النور']);
    assert(root.querySelector('[data-import-summary]').textContent.startsWith('سيُضاف طالبان'), 'dup counted');

    // Only numbers: no name column; the page asks for it instead of offering «إضافة ٠».
    await choose(root, xlsxFile([[1, 501234567], [2, 502345678]]));
    assert(!root.querySelector('[data-import-confirm]'), 'no confirm without a name column');
    assert(!root.querySelector('[data-import-summary]'), 'no summary');
    const ask = root.querySelector('[data-import-noname]');
    assert(ask && ask.textContent.includes('عمود الاسم'), 'asks for the name column');
    const nameSel = root.querySelector('select[data-map-field="name"]');
    assert(nameSel && nameSel.offsetParent !== null, 'the selects are open');
    nameSel.value = '0';
    nameSel.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(10);
    assert(root.querySelector('[data-import-summary]'), 'preview after choosing');
  });
});

test('import: confirm creates every new student in one go, queues them for sync and opens the list', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'خالد' });
    await repo.setSyncState({ ...STATE });
    await mount(root);
    await choose(root, xlsxFile(MIXED));
    root.querySelector('[data-import-confirm]').click();
    await waitFor(() => location.hash === '#/students', 'navigates to the list');
    const all = await repo.listStudents();
    assertEqual(all.map((s) => s.name).sort(), ['أحمد علي', 'خالد', 'سعد'].sort());
    const ahmad = all.find((s) => s.name === 'أحمد علي');
    assertEqual([ahmad.halaqa, ahmad.parentPhone, ahmad.birthDate, ahmad.registeredOn], ['النور', '0501234567', '2012-05-14', todayYmd()]);
    const saad = all.find((s) => s.name === 'سعد');
    assertEqual(saad.parentPhone, '', 'bad phone dropped');
    const keys = (await repo.listOutbox()).map((e) => e.key);
    assert(keys.includes(`student:${ahmad.id}`) && keys.includes(`student:${saad.id}`), 'queued: ' + keys.join());
    const t = lastToast();
    assertEqual(t.querySelector('.toast-text').textContent, 'أُضيف طالبان');
    assert(t.classList.contains('is-sticky'), 'the toast stays, so its action can still be used on the list');
    await sleep(3300); // longer than a plain toast lives
    assert(t.isConnected && !t.classList.contains('is-leaving'), 'still shown after 3 s');
    const action = t.querySelector('.toast-action');
    assertEqual(action.textContent, 'طباعة بطاقاتهم');
    action.click();
    // only the imported students' cards, not the whole roster (khalid was there before)
    assertEqual(location.hash, `#/cards?ids=${ahmad.id},${saad.id}`);
    await waitFor(() => !t.isConnected, 'removed once its action is used');
  });
});

test('import: a same-named student added after the preview refuses the whole import; nothing is saved', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'خالد' });
    await mount(root);
    await choose(root, xlsxFile(MIXED));
    await repo.createStudent({ name: 'سعد' }); // e.g. a sync pull between preview and confirm
    root.querySelector('[data-import-confirm]').click();
    const t = await waitFor(() => document.querySelector('#toasts .toast-error'), 'error toast');
    assert(t.textContent.includes('«سعد»'), t.textContent);
    assertEqual((await repo.listStudents()).map((s) => s.name).sort(), ['خالد', 'سعد'].sort());
    // The preview is drawn again with the new student.
    await waitFor(() => chip(root, 'exists')?.textContent.includes('٢'), 'preview refreshed');
    assertEqual(root.querySelector('[data-import-confirm]').textContent.trim(), 'إضافة طالب واحد');
  });
});

test('importStudents: all or nothing (in-batch duplicate, invalid id-free item), message names the student', async () => {
  await withDb(async () => {
    await repo.setSyncState({ ...STATE });
    let err = null;
    try { await repo.importStudents([{ name: 'أسامة' }, { name: 'اسامه' }]); } catch (e) { err = e; }
    assert(err && err.message.includes('«اسامه»'), err && err.message);
    err = null;
    try { await repo.importStudents([{ name: 'زيد' }, { name: '  ' }]); } catch (e) { err = e; }
    assert(err, 'empty name refused');
    assertEqual((await repo.listStudents()).length, 0, 'nothing saved');
    assertEqual((await repo.listOutbox()).length, 0, 'nothing queued');
    const made = await repo.importStudents([{ name: 'زيد', halaqa: 'النور' }, { name: 'عمرو', parentPhone: '0501234567' }]);
    assertEqual(made.map((s) => s.name), ['زيد', 'عمرو']);
    assertEqual(new Set(made.map((s) => s.id)).size, 2, 'distinct ids');
    assertEqual((await repo.listOutbox()).map((e) => e.key).sort(), made.map((s) => `student:${s.id}`).sort());
  });
});

test('import: oversize, legacy binary and too-long files are refused with a clear message', async () => {
  await withDb(async (root) => {
    await mount(root);
    const errorText = () => root.querySelector('[data-import-error]')?.textContent || '';
    await choose(root, new File([new Uint8Array(MAX_BYTES + 1)], 'كبير.xlsx', { type: XLSX_TYPE }));
    assertEqual(errorText(), ERR_TOO_BIG);
    assert(!root.querySelector('[data-import-summary]'), 'still on step 1');
    const cfb = new Uint8Array(2048);
    cfb.set([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
    await choose(root, new File([cfb], 'قديم.xls', { type: 'application/vnd.ms-excel' }));
    assertEqual(errorText(), ERR_UNREADABLE);
    const many = [['الاسم'], ...Array.from({ length: 2001 }, (_, i) => [`طالب ${i}`])];
    await choose(root, xlsxFile(many));
    assertEqual(errorText(), ERR_TOO_MANY_ROWS);
    await choose(root, xlsxFile([['الاسم'], ['طارق']]));
    assertEqual(errorText(), '', 'a good file clears the error');
    assert(root.querySelector('[data-import-summary]'), 'preview');
  });
});

test('import: a UTF-8 CSV keeps Arabic text and leading zeros', async () => {
  await withDb(async (root) => {
    await mount(root);
    const csv = '﻿الاسم,هاتف\nأنس,0501234567\n';
    await choose(root, new File([csv], 'طلاب.csv', { type: 'text/csv' }));
    assertEqual(rowNames(root), ['أنس']);
    root.querySelector('[data-import-confirm]').click();
    await waitFor(() => location.hash === '#/students', 'saved');
    assertEqual((await repo.listStudents())[0].parentPhone, '0501234567');
  });
});

test('import: the success toast goes away when the user leaves the students list', async () => {
  await withDb(async (root) => {
    await mount(root);
    await choose(root, xlsxFile([['الاسم'], ['ماجد']]));
    root.querySelector('[data-import-confirm]').click();
    await waitFor(() => location.hash === '#/students', 'saved');
    const t = lastToast();
    assertEqual(t.querySelector('.toast-text').textContent, 'أُضيف طالب واحد');
    await sleep(50);
    assert(t.isConnected, 'shown on the list');
    location.hash = '#/today';
    await waitFor(() => !t.isConnected, 'removed on leaving the list');
  });
});

test('import: the success toast stays while the list route has a query and goes on leaving it', async () => {
  await withDb(async (root) => {
    await mount(root);
    await choose(root, xlsxFile([['الاسم'], ['ماجد']]));
    root.querySelector('[data-import-confirm]').click();
    await waitFor(() => location.hash === '#/students', 'saved');
    const t = lastToast();
    location.hash = '#/students?sort=name';
    await sleep(150);
    assert(t.isConnected, 'still shown on the list with a query');
    location.hash = '#/today';
    await waitFor(() => !t.isConnected, 'removed on leaving the list');
  });
});

test('import: the file name is isolated for bidi', async () => {
  await withDb(async (root) => {
    await mount(root);
    await choose(root, xlsxFile([['الاسم'], ['ماجد']], 'طلاب حلقة النور.xlsx'));
    assert(root.querySelector('.import-file-name bdi, bdi.import-file-name'), 'file name wrapped in <bdi>');
  });
});

// Bytes of `text` in the Arabic Windows code page (the inverse of the browser's own windows-1256 decoder).
function cp1256(text) {
  const table = new TextDecoder('windows-1256').decode(Uint8Array.from({ length: 256 }, (_, i) => i));
  const byChar = new Map([...table].map((c, i) => [c, i]));
  return Uint8Array.from([...text].map((c) => {
    if (!byChar.has(c)) throw new Error('not in windows-1256: ' + c);
    return byChar.get(c);
  }));
}

// Bytes of `text` as UTF-16 little-endian with its BOM (Excel's «Unicode text»).
function utf16le(text) {
  const view = new DataView(new ArrayBuffer(2 * (text.length + 1)));
  view.setUint16(0, 0xFEFF, true);
  for (let i = 0; i < text.length; i++) view.setUint16(2 * (i + 1), text.charCodeAt(i), true);
  return new Uint8Array(view.buffer);
}

const ENCODED_CSV = 'الاسم,الحلقة,هاتف\r\nعبدالله الحسن,الفجر,0501234567\r\nحمزة يوسف,الإيمان,\r\n';

test('import: a windows-1256 CSV (older Arabic Excel) keeps the Arabic names intact', async () => {
  await withDb(async (root) => {
    await mount(root);
    await choose(root, new File([cp1256(ENCODED_CSV)], 'طلاب.csv', { type: 'text/csv' }));
    assertEqual(rowNames(root), ['عبدالله الحسن', 'حمزة يوسف']);
    root.querySelector('[data-import-confirm]').click();
    await waitFor(() => location.hash === '#/students', 'saved');
    const all = await repo.listStudents();
    assertEqual(all.map((s) => `${s.name}|${s.halaqa}|${s.parentPhone}`).sort(),
      ['حمزة يوسف|الإيمان|', 'عبدالله الحسن|الفجر|0501234567'].sort());
  });
});

test('import: a UTF-16 LE CSV with a BOM keeps the Arabic names intact', async () => {
  await withDb(async (root) => {
    await mount(root);
    await choose(root, new File([utf16le(ENCODED_CSV)], 'طلاب.csv', { type: 'text/csv' }));
    assertEqual(rowNames(root), ['عبدالله الحسن', 'حمزة يوسف']);
    root.querySelector('[data-import-confirm]').click();
    await waitFor(() => location.hash === '#/students', 'saved');
    const all = await repo.listStudents();
    assertEqual(all.map((s) => `${s.name}|${s.halaqa}|${s.parentPhone}`).sort(),
      ['حمزة يوسف|الإيمان|', 'عبدالله الحسن|الفجر|0501234567'].sort());
  });
});

test('import: the template downloads نموذج-الطلاب.xlsx, right-to-left, with the four headers', async () => {
  await withDb(async (root) => {
    await mount(root);
    const saved = { canShare: navigator.canShare };
    const origClick = HTMLAnchorElement.prototype.click;
    const downloads = [];
    HTMLAnchorElement.prototype.click = function () { downloads.push({ name: this.download, href: this.href }); };
    Object.defineProperty(navigator, 'canShare', { value: () => false, configurable: true });
    try {
      root.querySelector('[data-import-template]').click();
      await waitFor(() => downloads.length, 'download');
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
      if (saved.canShare) Object.defineProperty(navigator, 'canShare', { value: saved.canShare, configurable: true });
      else delete navigator.canShare;
    }
    assertEqual(downloads[0].name, 'نموذج-الطلاب.xlsx');
    const buf = await (await fetch(downloads[0].href)).arrayBuffer();
    const wb = globalThis.XLSX.read(buf, { type: 'array' });
    const rows = globalThis.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false });
    assertEqual(rows[0], ['الاسم', 'الحلقة', 'هاتف ولي الأمر', 'تاريخ الميلاد']);
    assertEqual(rows.length, 2, 'one example row');
    assert(rows[1][2].startsWith('0'), 'the example phone keeps its leading zero: ' + rows[1][2]);
    assert(wb.Workbook?.Views?.[0]?.RTL, 'right-to-left');
  });
});

test('import entry points: the empty students list and the settings data tab', async () => {
  await withDb(async (root) => {
    await renderStudents(root);
    const link = [...root.querySelectorAll('a')].find((a) => a.textContent.includes('استيراد من Excel'));
    assert(link, 'empty-state action');
    assertEqual(link.getAttribute('href'), '#/students/import');
    for (const f of takeCleanups().reverse()) await f();
    root.replaceChildren();
    await renderSettings(root, { tab: 'data' });
    const row = [...root.querySelectorAll('.data-action')].find((r) => r.textContent.includes('استيراد طلاب من Excel'));
    assert(row, 'settings data row');
    assertEqual(row.querySelector('a.btn')?.getAttribute('href'), '#/students/import');
    // With students the import lives only inside the «أدوات» menu (not in the page itself).
    for (const f of takeCleanups().reverse()) await f();
    root.replaceChildren();
    await repo.createStudent({ name: 'بدر' });
    await renderStudents(root);
    const imports = [...root.querySelectorAll('a')].filter((a) => a.getAttribute('href') === '#/students/import');
    assertEqual(imports.length, 1, 'one entry once students exist');
    assert(imports[0].closest('.students-tools-panel'), 'inside the tools menu');
  });
});
