// Shared boards / daily report as pages (js/ui/board-pages.js), the «مشاركة» dialog (js/ui/share-pages.js) with its
// «عدد الطلاب في كل صورة» control, the PDF, multi-file sharing/downloads, and settings.studentsPerImage on old data.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { renderBoardPages, planBoardPages, PAGE_MAX_HEIGHT } from '../../js/ui/board-pages.js';
import { shareFiles, downloadFiles } from '../../js/ui/share.js';
import { shareToWhatsApp } from '../../js/ui/whatsapp-share.js';
import { setPhotoDisplay } from '../../js/ui/avatar.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { closeAllModals } from '../../js/ui/dom.js';
import { todayYmd, addDays } from '../../js/core/dates.js';
import { validateBackup } from '../../js/core/backup.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const ALL_ON = { scan: true, cards: true, boards: true, lists: true };
const topModal = () => [...document.querySelectorAll('.modal-overlay:not(.is-leaving) .modal')].pop();
async function waitFor(fn, what = 'condition', timeout = 15000) {
  const t0 = performance.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (performance.now() - t0 > timeout) throw new Error(`timed out waiting for ${what}`);
    await tick(20);
  }
}

const NAMES = ['عبدالله محمد العتيبي', 'أحمد خالد الزهراني', 'يوسف إبراهيم القحطاني', 'عمر سعيد الغامدي', 'محمد عبدالرحمن الشهري',
  'إبراهيم ناصر الدوسري', 'خالد فهد المطيري', 'سلمان علي الحربي', 'عبدالرحمن سالم العمري', 'فيصل ماجد السبيعي'];
const entries = (n, { long = false } = {}) => Array.from({ length: n }, (_, i) => ({
  student: { id: `S${i}`, name: long ? `عبدالرحمن بن عبدالعزيز بن عبدالله ${i + 1}` : `${NAMES[i % NAMES.length]} ${i + 1}`, halaqa: 'حلقة النور' },
  line: '٥:١٢ ص', rank: i + 1, count: 40 - i,
}));
const base = { title: 'حضور صلاة الفجر', subtitle: 'يوم الأحد', period: ['١ رجب ١٤٤٨هـ', '١ كانون الثاني ٢٠٢٧م'], mosqueName: 'جامع النور', filterLabel: 'جميع الطلاب', summary: 'حضر ١ من ٢', progress: 0.5 };

async function dims(blob) {
  const b = await createImageBitmap(blob);
  const out = { w: b.width, h: b.height };
  b.close();
  return out;
}

test('board pages: counts for 1, 15, 16, 100 students at 15 and 10 per image, every kind; 1080 wide, ≤ 1920 tall, all names once', async () => {
  const expected = { 15: { 1: 1, 15: 1, 16: 2, 100: 7 }, 10: { 1: 1, 15: 2, 16: 2, 100: 10 } };
  for (const kind of ['daily', 'participants', 'top']) {
    for (const per of [15, 10]) {
      for (const n of [1, 15, 16, 100]) {
        const list = entries(n).map((e) => (kind === 'participants' ? { student: e.student } : kind === 'top' ? { ...e, line: e.student.halaqa } : e));
        const plan = planBoardPages({ ...base, kind, entries: list, perPage: per, photos: true });
        assertEqual(plan.pages.length, expected[per][n], `${kind} ${n} at ${per}`);
        assertEqual(plan.pages.flatMap((p) => p.entries.map((e) => e.student.id)), list.map((e) => e.student.id), `${kind} ${n}: every entry once, in order`);
        assert(plan.pages.every((p) => p.entries.length <= per && p.height <= PAGE_MAX_HEIGHT), `${kind} ${n} at ${per}: ${plan.pages.map((p) => `${p.entries.length}/${p.height}`)}`);
      }
    }
  }
  // the real renderer agrees with the plan (one mid-size case per kind)
  for (const kind of ['daily', 'top']) {
    const r = await renderBoardPages({ ...base, kind, entries: entries(16), perPage: 15, photos: true });
    assertEqual(r.blobs.length, 2);
    assertEqual(r.pages.map((p) => p.length), [15, 1]);
    assertEqual(r.truncated, 0, 'no name shortened');
    for (const [i, b] of r.blobs.entries()) {
      assertEqual(b.type, 'image/png');
      const d = await dims(b);
      assertEqual(d.w, 1080);
      assert(d.h <= PAGE_MAX_HEIGHT && d.h === r.sizes[i].height, JSON.stringify(d));
    }
  }
});

test('board pages: very long names still fit 15 on a page (two lines at ≥ 34 px, nothing cut)', async () => {
  for (const kind of ['daily', 'top']) {
    const list = entries(15, { long: true });
    const r = await renderBoardPages({ ...base, kind, entries: list, perPage: 15, photos: true });
    assertEqual(r.blobs.length, 1, kind);
    assertEqual(r.truncated, 0, `${kind}: no «…»`);
    assert(r.sizes[0].height <= PAGE_MAX_HEIGHT, String(r.sizes[0].height));
  }
});

test('board pages: 40 per image never exceeds the height cap (a page may then hold fewer)', async () => {
  const plan = planBoardPages({ ...base, kind: 'daily', entries: entries(80, { long: true }), perPage: 40, photos: true });
  assert(plan.pages.every((p) => p.height <= PAGE_MAX_HEIGHT && p.entries.length <= 40), plan.pages.map((p) => p.height).join());
  assertEqual(plan.pages.reduce((n, p) => n + p.entries.length, 0), 80);
});

test('board pages: photos off removes the avatars (pages get shorter), on draws initials without a photo', async () => {
  const list = entries(15);
  const on = planBoardPages({ ...base, kind: 'daily', entries: list, perPage: 15, photos: true });
  const off = planBoardPages({ ...base, kind: 'daily', entries: list, perPage: 15, photos: false });
  assert(off.pages[0].height < on.pages[0].height, `${off.pages[0].height} < ${on.pages[0].height}`);
  setPhotoDisplay({ ...ALL_ON, boards: false });
  try {
    const def = planBoardPages({ ...base, kind: 'daily', entries: list, perPage: 15 });
    assertEqual(def.pages[0].height, off.pages[0].height, 'default follows Settings → الصور → boards');
  } finally { setPhotoDisplay(ALL_ON); }
});

test('board pages: JPEG at 2× for the PDF', async () => {
  const r = await renderBoardPages({ ...base, kind: 'daily', entries: entries(3), perPage: 15, scale: 2, type: 'image/jpeg' });
  assertEqual(r.blobs[0].type, 'image/jpeg');
  assertEqual((await dims(r.blobs[0])).w, 2160);
});

// ---------------------------------------------------------------- sharing ------------------------------------

function stubs({ canShare = true } = {}) {
  const saved = { canShare: navigator.canShare, share: navigator.share };
  const origOpen = window.open;
  const origClick = HTMLAnchorElement.prototype.click;
  const out = { shares: [], opens: [], downloads: [], blobs: [] };
  Object.defineProperty(navigator, 'canShare', { value: () => canShare, configurable: true });
  Object.defineProperty(navigator, 'share', { value: (d) => { out.shares.push(d); return Promise.resolve(); }, configurable: true });
  window.open = (url) => { out.opens.push(url); return null; };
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
const files = (n) => Array.from({ length: n }, (_, i) => new File([new Uint8Array([137, 80, 78, 71, i])], `p-${i + 1}.png`, { type: 'image/png' }));

test('shareFiles: all files in one share; without file sharing: ≤ 10 downloads, else one ZIP', async () => {
  let s = stubs();
  try {
    assertEqual(await shareFiles(files(3), { title: 't' }), 'shared');
    assertEqual(s.shares[0].files.length, 3);
  } finally { s.restore(); }
  s = stubs({ canShare: false });
  try {
    assertEqual(await shareFiles(files(10), { zipName: 'x.zip' }), 'downloaded');
    assertEqual(s.downloads.length, 10);
    assertEqual(await downloadFiles(files(11), 'album.zip'), 'zip');
    assertEqual(s.downloads.slice(10), ['album.zip']);
    s.downloads.length = 0;
    assertEqual(await shareToWhatsApp({ files: files(12), text: 'نص', zipName: 'wa.zip' }), 'downloaded');
    assertEqual(s.downloads, ['wa.zip']);
    assert(s.opens[0].startsWith('https://wa.me/?text='), 'chooser opened with the text');
  } finally { s.restore(); }
});

async function withDb(fn) {
  const name = 'pages-test-' + crypto.randomUUID();
  await repo.initRepo(name);
  const root = document.createElement('div');
  document.body.append(root);
  try { await fn(root, name); } finally {
    closeAllModals();
    for (const f of takeCleanups().reverse()) await f();
    root.remove();
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
}

async function seedDay(n) {
  const t = todayYmd();
  await repo.saveSettings({ mosqueName: 'جامع النور' });
  for (let i = 0; i < n; i++) {
    const s = await repo.createStudent({ name: `${NAMES[i % NAMES.length]} ${i + 1}`, registeredOn: addDays(t, -3) });
    await repo.markPresent(s.id, t, 'scan', new Date());
  }
}

/** Parse just enough of our PDF: page count and every xref offset pointing at its object. */
function pdfPages(bytes) {
  const s = new TextDecoder('latin1').decode(bytes);
  const start = Number(/startxref\n(\d+)\n%%EOF/.exec(s)[1]);
  const [, size] = /^xref\n0 (\d+)\n/.exec(s.slice(start));
  const rows = s.slice(start).split('\n').slice(3, 2 + Number(size));
  rows.forEach((r, i) => assert(s.startsWith(`${i + 1} 0 obj`, Number(r.slice(0, 10))), `xref ${i + 1}`));
  return Number(/\/Type \/Pages \/Count (\d+)/.exec(s)[1]);
}

test('today view → «مشاركة» dialog: 33 present at 15 → 3 images, changed to 10 → 4 images (saved), WhatsApp album + text, PDF of 4 A4 pages', async () => {
  await withDb(async (root) => {
    await seedDay(33);
    const { render } = await import('../../js/views/today.js');
    await render(root);
    const s = stubs();
    try {
      root.querySelector('.share-btn').click();
      const dlg = await waitFor(() => topModal()?.querySelector('[data-share-pages]') && topModal(), 'dialog');
      await waitFor(() => dlg.querySelector('[data-action="send-images"]:not([disabled])'), 'pages ready');
      assertEqual(dlg.querySelector('.share-pages-thumbs').dataset.pages, '3');
      assert(dlg.querySelector('[data-share-status]').textContent.includes('٣٣') && dlg.querySelector('[data-share-status]').textContent.includes('٣ صور'), dlg.querySelector('[data-share-status]').textContent);
      assertEqual(dlg.querySelector('.per-image-value').textContent, '١٥');
      const range = dlg.querySelector('[data-per-image]');
      range.value = '10';
      range.dispatchEvent(new Event('input'));
      await waitFor(() => dlg.querySelector('.share-pages-thumbs').dataset.pages === '4' && dlg.querySelector('[data-action="send-wa"]:not([disabled])'), 're-rendered at 10');
      await waitFor(async () => (await repo.getSettings()).studentsPerImage === 10, 'saved');
      dlg.querySelector('[data-action="send-wa"]').click();
      await waitFor(() => s.shares.length, 'share');
      const d = s.shares[0];
      assertEqual(d.files.length, 4);
      assertEqual(d.files.map((f) => f.name), [1, 2, 3, 4].map((k) => `تقرير-الفجر-${todayYmd()}-${k}-من-4.jpg`));
      assert(d.files.every((f) => f.type === 'image/jpeg' && f.size > 10000));
      assert(d.text.includes('حضر *٣٣* من ٣٣'), d.text.slice(0, 120));
      await waitFor(() => !topModal(), 'closed after sending');
      // PDF
      root.querySelector('[data-action="wa-share"]').click();
      const dlg2 = await waitFor(() => topModal()?.querySelector('[data-share-pages]') && topModal(), 'dialog again');
      assertEqual(dlg2.querySelector('.per-image-value').textContent, '١٠', 'remembered');
      await waitFor(() => dlg2.querySelector('[data-action="send-pdf"]:not([disabled])'), 'ready');
      dlg2.querySelector('[data-action="send-pdf"]').click();
      await waitFor(() => s.shares.length === 2 || dlg2.querySelector('[data-action="send-pdf"]').textContent.includes('جاهز'), 'pdf built', 30000);
      if (s.shares.length < 2) dlg2.querySelector('[data-action="send-pdf"]').click(); // activation expired: second tap
      await waitFor(() => s.shares.length === 2, 'pdf shared', 30000);
      const pdf = s.shares[1].files[0];
      assertEqual([pdf.type, pdf.name], ['application/pdf', `تقرير-الفجر-${todayYmd()}.pdf`]);
      assertEqual(pdfPages(new Uint8Array(await pdf.arrayBuffer())), 4);
    } finally { s.restore(); }
  });
});

test('settings: «عدد الطلاب في كل صورة» stepper saves 5–40; old settings rows and backups read 15', async () => {
  await withDb(async (root) => {
    const { render } = await import('../../js/views/settings.js');
    await render(root);
    await tick(50);
    const field = root.querySelector('[data-field="per-image"]');
    assert(field, 'field shown');
    assertEqual(field.querySelector('.per-image-value').textContent, '١٥');
    field.querySelector('[data-step="1"]').click();
    field.querySelector('[data-step="1"]').click();
    await waitFor(async () => (await repo.getSettings()).studentsPerImage === 17, 'saved 17', 3000);
    const range = field.querySelector('[data-per-image]');
    range.value = '40'; range.dispatchEvent(new Event('input'));
    assert(field.querySelector('[data-step="1"]').disabled, 'plus disabled at 40');
    await waitFor(async () => (await repo.getSettings()).studentsPerImage === 40, 'saved 40', 3000);
    // the repository clamps, and the value travels in backups
    assertEqual((await repo.saveSettings({ studentsPerImage: 99 })).studentsPerImage, 40);
    assertEqual((await repo.saveSettings({ studentsPerImage: 'x' })).studentsPerImage, 15);
    await repo.saveSettings({ studentsPerImage: 12 });
    const file = await repo.exportBackup();
    assertEqual(file.settings.studentsPerImage, 12);
    // a v1.0.0 file (no key): valid; merge keeps this device's value, replace resets to the default
    const old = JSON.parse(JSON.stringify(file));
    delete old.settings.studentsPerImage;
    delete old.settings.photoDisplay;
    assertEqual(validateBackup(old), { ok: true });
    await repo.importBackup(old, 'merge');
    assertEqual((await repo.getSettings()).studentsPerImage, 12);
    await repo.importBackup(old, 'replace');
    assertEqual((await repo.getSettings()).studentsPerImage, 15);
    await repo.importBackup(file, 'replace');
    assertEqual((await repo.getSettings()).studentsPerImage, 12);
  });
});

test('share dialog: more than 10 images go out in batches of ≤ 10, one tap each, text with the first; PDF suggested', async () => {
  await withDb(async (root) => {
    await seedDay(60);
    await repo.saveSettings({ studentsPerImage: 5 });
    const { render } = await import('../../js/views/today.js');
    await render(root);
    const s = stubs();
    try {
      root.querySelector('[data-action="wa-share"]').click();
      const dlg = await waitFor(() => topModal()?.querySelector('[data-share-pages]') && topModal(), 'dialog');
      const wa = await waitFor(() => dlg.querySelector('[data-action="send-wa"]:not([disabled])'), 'ready', 30000);
      assertEqual(dlg.querySelector('.share-pages-thumbs').dataset.pages, '12');
      assert(dlg.querySelectorAll('.share-pages-thumbs img').length === 12, 'thumbnails');
      const thumbType = await (await fetch(dlg.querySelector('.share-pages-thumbs img').src)).blob();
      assertEqual(thumbType.type, 'image/jpeg', 'thumbnails are small JPEGs');
      assert(thumbType.size < 60000, `thumb ${thumbType.size} bytes`);
      assert(!dlg.querySelector('[data-share-batches]').hidden && dlg.querySelector('[data-share-batches]').textContent.includes('PDF'), 'batch note suggests the PDF');
      assert(wa.textContent.includes('الدفعة ١ من ٢'), wa.textContent);
      wa.click();
      await waitFor(() => s.shares.length === 1 && !wa.getAttribute('aria-busy'), 'first batch');
      assertEqual(s.shares[0].files.length, 10);
      assert(s.shares[0].text.includes('حضر *٦٠*'), 'text with the first batch');
      assert(topModal() && wa.textContent.includes('الدفعة ٢ من ٢'), `still open for batch 2: ${wa.textContent}`);
      wa.click();
      await waitFor(() => s.shares.length === 2, 'second batch');
      assertEqual(s.shares[1].files.length, 2);
      assertEqual(s.shares[1].text || '', '', 'no repeated text');
      assertEqual([...s.shares[0].files, ...s.shares[1].files].map((f) => f.name).at(-1), `تقرير-الفجر-${todayYmd()}-12-من-12.jpg`);
      await waitFor(() => !topModal(), 'closed after the last batch');
    } finally { s.restore(); }
  });
});

test('share dialog: closing cancels the render in progress (no thumbnails or shares afterwards)', async () => {
  await withDb(async (root) => {
    await seedDay(40);
    await repo.saveSettings({ studentsPerImage: 5 });
    const { render } = await import('../../js/views/today.js');
    await render(root);
    root.querySelector('.share-btn').click();
    const dlg = await waitFor(() => topModal()?.querySelector('[data-share-pages]') && topModal(), 'dialog');
    await waitFor(() => /من/.test(dlg.querySelector('[data-share-status]').textContent), 'rendering started', 10000);
    dlg.querySelector('[data-action="close"]').click();
    await tick(1500);
    assert(!dlg.querySelector('.share-pages-thumbs img'), 'no previews after close');
    assert(dlg.querySelector('[data-action="send-images"]').disabled, 'never became ready');
  });
});
