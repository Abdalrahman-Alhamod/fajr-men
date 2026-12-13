import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { encodeStudentQr } from '../../js/core/qr-payload.js';
import { qrSvg, qrMatrix } from '../../js/ui/qr.js';
import { buildFullWorkbook, buildStudentWorkbook, exportFullReport, excelName } from '../../js/ui/excel.js';
import { renderCardPng } from '../../js/ui/board-canvas.js';
import { sortReportRows, render as renderReports } from '../../js/views/reports.js';
import { render as renderCards } from '../../js/views/cards.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { todayYmd, addDays } from '../../js/core/dates.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function decodeImage(src, size) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size);
  ctx.drawImage(img, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size);
  return jsQR(data.data, size, size);
}

test('qrSvg: UTF-8 payload with an Arabic name round-trips through jsQR', async () => {
  const payload = encodeStudentQr({ id: 'ABCDEF', name: 'سالم' });
  const svg = qrSvg(payload);
  assert(svg.startsWith('<svg'), 'not an svg');
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const res = await decodeImage(url, 400);
    assert(res, 'jsQR could not decode');
    assertEqual(res.data, payload);
  } finally { URL.revokeObjectURL(url); }
});

test('qrSvg: long Arabic name (3 parts) still decodes', async () => {
  const payload = encodeStudentQr({ id: 'F7K3M9', name: 'عبدالرحمن عبدالعزيز بن سالم القحطاني' });
  const url = URL.createObjectURL(new Blob([qrSvg(payload, 4)], { type: 'image/svg+xml' }));
  try { assertEqual((await decodeImage(url, 500))?.data, payload); } finally { URL.revokeObjectURL(url); }
});

test('qrMatrix exposes size and dark modules', () => {
  const m = qrMatrix('FAJR1|ABCDEF|سالم');
  assert(m.size >= 21 && (m.size - 17) % 4 === 0, `size ${m.size}`);
  assertEqual(m.dark(0, 0), true); // finder pattern corner
});

test('renderCardPng: single-card PNG whose QR decodes with jsQR', async () => {
  const student = { id: 'ABCDEF', name: 'سالم عبدالله', halaqa: 'حلقة أبي بكر' };
  const payload = encodeStudentQr(student);
  const blob = await renderCardPng({ student, mosqueName: 'جامع النور', qr: qrMatrix(payload) });
  assertEqual(blob.type, 'image/png');
  const bmp = await createImageBitmap(blob);
  assertEqual(bmp.width, 1200); // print-grade default (≥ 1200 px)
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  const res = jsQR(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
  assertEqual(res?.data, payload);
});

const today = todayYmd();
const S = [
  { id: 'AAAA11', name: 'بلال', halaqa: 'حلقة ١', registeredOn: addDays(today, -10), deleted: false },
  { id: 'BBBB22', name: 'أحمد', halaqa: '', registeredOn: addDays(today, -5), deleted: false },
];
const R = [
  { id: 'r1', studentId: 'AAAA11', date: addDays(today, -3), time: '05:10', method: 'scan', deleted: false },
  { id: 'r2', studentId: 'BBBB22', date: addDays(today, -2), time: '05:12', method: 'manual', deleted: false },
];

test('buildFullWorkbook: three sheets, RTL, column widths', () => {
  const wb = buildFullWorkbook({ students: S, records: R, range: { start: addDays(today, -10), end: today }, today, offset: 0 });
  assertEqual(wb.SheetNames, ['الملخص', 'الجدول', 'السجل']);
  assertEqual(wb.Workbook.Views[0].RTL, true);
  for (const n of wb.SheetNames) assert(Array.isArray(wb.Sheets[n]['!cols']) && wb.Sheets[n]['!cols'].length, `cols on ${n}`);
  assertEqual(wb.Sheets['الملخص'].A1.v, 'تقرير حضور الفجر'); // title row (no mosque name, no label)
  assertEqual(wb.Sheets['الملخص'].B3.v, 'أحمد');
  const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  const u8 = new Uint8Array(bytes);
  assertEqual([u8[0], u8[1]], [0x50, 0x4b]); // "PK" zip
});

test('buildStudentWorkbook: one sheet تقرير, RTL', () => {
  const wb = buildStudentWorkbook({ student: S[0], records: R, range: { start: addDays(today, -10), end: today }, today, offset: 0 });
  assertEqual(wb.SheetNames, ['تقرير']);
  assertEqual(wb.Workbook.Views[0].RTL, true);
  assertEqual(wb.Sheets['تقرير'].B2.v, 'بلال');
});

test('excelName strips characters invalid on Windows', () => {
  assertEqual(excelName('حضور', 'أ/ب:ج*?"<>|\\ د'), 'حضور-أبج-د.xlsx');
});

test('exportFullReport downloads رجال-الفجر-<label>.xlsx', async () => {
  const clicks = [];
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { clicks.push(this.download); };
  const origCanShare = navigator.canShare;
  Object.defineProperty(navigator, 'canShare', { value: () => false, configurable: true });
  try {
    await exportFullReport({ students: S, records: R, range: { start: addDays(today, -10), end: today }, today, offset: 0, label: 'جمادى الآخرة ١٤٤٨هـ' });
  } finally {
    HTMLAnchorElement.prototype.click = orig;
    if (origCanShare) Object.defineProperty(navigator, 'canShare', { value: origCanShare, configurable: true });
    else delete navigator.canShare;
  }
  assertEqual(clicks, ['رجال-الفجر-جمادى-الآخرة-١٤٤٨هـ.xlsx']);
});

test('sortReportRows: name default, toggles, percent null lowest', () => {
  const rows = [
    { student: { name: 'بلال', halaqa: 'ب' }, present: 2, absent: 1, rate: 2 / 3 },
    { student: { name: 'أحمد', halaqa: '' }, present: 0, absent: 0, rate: null },
    { student: { name: 'تميم', halaqa: 'أ' }, present: 1, absent: 0, rate: 1 },
  ];
  const names = (r) => r.map((x) => x.student.name);
  assertEqual(names(sortReportRows(rows, 'name', 'asc')), ['أحمد', 'بلال', 'تميم']);
  assertEqual(names(sortReportRows(rows, 'name', 'desc')), ['تميم', 'بلال', 'أحمد']);
  assertEqual(names(sortReportRows(rows, 'rate', 'asc')), ['أحمد', 'بلال', 'تميم']);
  assertEqual(names(sortReportRows(rows, 'rate', 'desc')), ['تميم', 'بلال', 'أحمد']);
  assertEqual(names(sortReportRows(rows, 'present', 'desc')), ['بلال', 'تميم', 'أحمد']);
});

async function withDb(fn) {
  const name = 'cards-test-' + crypto.randomUUID();
  await repo.initRepo(name);
  try { await fn(); } finally {
    for (const f of takeCleanups().reverse()) await f();
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
}

test('cards view: all / halaqa / no-halaqa / single card; QR in the card decodes', async () => {
  await withDb(async () => {
    const a = await repo.createStudent({ name: 'سالم', halaqa: 'حلقة ١' });
    await repo.createStudent({ name: 'ماجد', halaqa: '' });
    await repo.createStudent({ name: 'ناصر', halaqa: 'حلقة ١' });
    const count = async (params) => {
      const root = document.createElement('div');
      await renderCards(root, params);
      return root;
    };
    assertEqual((await count({})).querySelectorAll('.qr-card').length, 3);
    assertEqual((await count({ halaqa: 'حلقة ١' })).querySelectorAll('.qr-card').length, 2);
    assertEqual((await count({ halaqa: '' })).querySelectorAll('.qr-card').length, 1);
    const one = await count({ id: a.id });
    assertEqual(one.querySelectorAll('.qr-card').length, 1);
    assert(one.querySelector('[data-action="share-card"]'), 'share button for single card');
    const svg = one.querySelector('.qr-card svg.qr-code').outerHTML;
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try { assertEqual((await decodeImage(url, 400))?.data, encodeStudentQr(a)); } finally { URL.revokeObjectURL(url); }
    assert((await count({ id: 'NOPE99' })).querySelector('.empty-state'), 'unknown id shows empty state');
  });
});

test('reports view: modes, halaqa-free rows, header sort toggles, كل المدة range', async () => {
  await withDb(async () => {
    const today = todayYmd();
    const a = await repo.createStudent({ name: 'بلال', halaqa: 'حلقة ١', registeredOn: addDays(today, -40) });
    const b = await repo.createStudent({ name: 'أحمد', halaqa: '', registeredOn: addDays(today, -3) });
    await repo.markPresent(a.id, addDays(today, -35), 'manual');
    await repo.markPresent(b.id, addDays(today, -1), 'scan');
    const root = document.createElement('div');
    document.body.append(root);
    try {
      await renderReports(root, {});
      const names = () => [...root.querySelectorAll('.report-name')].map((x) => x.textContent);
      assertEqual(names(), ['أحمد', 'بلال']);
      root.querySelector('[data-sort="name"]').click();
      assertEqual(names(), ['بلال', 'أحمد'], 'toggled to desc');
      root.querySelector('[data-mode="all"]').click();
      assertEqual(root.querySelector('[data-mode="all"]').getAttribute('aria-pressed'), 'true');
      assert(root.querySelector('.report-period').textContent.includes('كل المدة'));
      // all-time: بلال has the day 35 days ago (outside this week), and the later session counts as absent
      const row = [...root.querySelectorAll('.report-row')].find((r) => r.textContent.includes('بلال'));
      assertEqual(row.querySelector('.is-present').textContent, '١');
      assertEqual(row.querySelector('.is-absent').textContent, '١');
      root.querySelector('[data-sort="rate"]').click();
      assertEqual(root.querySelector('th[aria-sort]').className, 'col-rate');
      assertEqual(names(), ['أحمد', 'بلال'], 'rate desc: 100% first');
      root.querySelector('[data-mode="week"]').click();
      assert(root.querySelector('.report-period [data-step="-1"]'), 'week picker');
      // the last 40 days: بلال's day 35 days ago counts; the last 100 days too
      root.querySelector('[data-mode="d40"]').click();
      assertEqual(root.querySelector('.report-period .period-title').textContent, 'آخر ٤٠ يوماً');
      const row40 = [...root.querySelectorAll('.report-row')].find((r) => r.textContent.includes('بلال'));
      assertEqual(row40.querySelector('.is-present').textContent, '١');
      root.querySelector('[data-mode="d100"]').click();
      assertEqual(root.querySelector('.report-period .period-title').textContent, 'آخر ١٠٠ يوم');
    } finally { root.remove(); }
  });
});

test('reports view: the 40 days from a start picked here or on the honor board; clearing returns to the last 40', async () => {
  await withDb(async () => {
    const today = todayYmd();
    const key = 'fajr.periodStart.d40';
    localStorage.removeItem(key);
    try {
      const a = await repo.createStudent({ name: 'بلال', registeredOn: addDays(today, -90) });
      await repo.markPresent(a.id, addDays(today, -50), 'manual');
      const title = (root) => root.querySelector('.report-period .period-title').textContent;
      let root = document.createElement('div');
      await renderReports(root, {});
      root.querySelector('[data-mode="d40"]').click();
      assertEqual(title(root), 'آخر ٤٠ يوماً');
      // picked on another view (the same device): the reports open on that window
      localStorage.setItem(key, addDays(today, -55));
      root = document.createElement('div');
      await renderReports(root, {});
      root.querySelector('[data-mode="d40"]').click();
      assert(title(root).startsWith('٤٠ يوماً من '), title(root));
      assert(!root.querySelector('.report-period .period-sub').textContent.includes('اليوم'), 'today is after the window');
      const row = [...root.querySelectorAll('.report-row')].find((r) => r.textContent.includes('بلال'));
      assertEqual(row.querySelector('.is-present').textContent, '١', 'the day 50 days ago is inside');
      const input = root.querySelector('.report-period [data-period-start]');
      assertEqual(input.value, addDays(today, -55));
      input.value = '';
      input.dispatchEvent(new Event('change'));
      assertEqual(title(root), 'آخر ٤٠ يوماً');
      assertEqual(localStorage.getItem(key), null);
      assertEqual([...root.querySelectorAll('.report-row')].find((r) => r.textContent.includes('بلال')).querySelector('.is-present').textContent, '٠');
    } finally { localStorage.removeItem(key); }
  });
});

test('reports view: a new Hijri offset resets the remembered month to the month containing today', async () => {
  await withDb(async () => {
    const { monthOf } = await import('../../js/core/dates.js');
    const { monthTitle } = await import('../../js/ui/period-picker.js');
    await repo.createStudent({ name: 'بلال', registeredOn: addDays(todayYmd(), -90) });
    await repo.saveSettings({ primaryCalendar: 'hijri', hijriOffset: 0 });
    const title = (root) => root.querySelector('.report-period .period-title').textContent;
    let root = document.createElement('div');
    await renderReports(root, {});
    root.querySelector('[data-mode="month"]').click();
    root.querySelector('.report-period [data-step="-1"]').click();
    const prev = title(root);
    root = document.createElement('div');
    await renderReports(root, {});
    assertEqual(title(root), prev, 'same settings: the chosen month is kept');
    await repo.saveSettings({ hijriOffset: -1 });
    root = document.createElement('div');
    await renderReports(root, {});
    assertEqual(title(root), monthTitle(monthOf(todayYmd(), 'hijri', -1)));
    await repo.saveSettings({ hijriOffset: 0 });
  });
});
