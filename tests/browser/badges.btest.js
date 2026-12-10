// v1.1.0: lanyard badges, halaqa option, photo visibility settings, no-photo filters, quick photo mode — and that a
// database written by v1.0.0 (settings row without the new keys) works with all of it, with nothing to migrate.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { render as renderCards } from '../../js/views/cards.js';
import { render as renderStudents } from '../../js/views/students.js';
import { render as renderSettings } from '../../js/views/settings.js';
import { render as renderQuick } from '../../js/views/quick-photos.js';
import { renderStudentCard } from '../../js/ui/card-export.js';
import { renderBoardPng } from '../../js/ui/board-canvas.js';
import { avatar, setPhotoDisplay, photosShown } from '../../js/ui/avatar.js';
import { validateBackup, buildBackup } from '../../js/core/backup.js';
import { badgeBoxes } from '../../js/core/card-layouts.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { todayYmd } from '../../js/core/dates.js';
import { closeAllModals } from '../../js/ui/dom.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const ALL_ON = { scan: true, cards: true, boards: true, lists: true };

async function withDb(fn) {
  const name = 'badges-test-' + crypto.randomUUID();
  await repo.initRepo(name);
  const root = document.createElement('div');
  document.body.append(root);
  try { await fn(root, name); } finally {
    closeAllModals();
    for (const f of takeCleanups().reverse()) await f();
    root.remove();
    setPhotoDisplay(ALL_ON);
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
}

async function view(root, render, params = {}) {
  for (const f of takeCleanups().reverse()) await f();
  root.replaceChildren();
  await render(root, params);
  for (let i = 0; i < 100 && root.querySelector('[aria-busy="true"]'); i++) await tick(10);
  await tick(20);
  return root;
}

function photoBlob(color = '#7FA7C9') {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 64, 64);
  x.fillStyle = '#E8B894'; x.beginPath(); x.arc(32, 28, 16, 0, 7); x.fill();
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
}

/** 6 students: even indexes have a photo; indexes 1 and 3 are in «حلقة النور». */
async function seed() {
  const out = [];
  for (let i = 0; i < 6; i++) {
    const s = await repo.createStudent({ name: `طالب رقم ${i + 1}`, halaqa: i === 1 || i === 3 ? 'حلقة النور' : '' });
    out.push(i % 2 === 0 ? await repo.updateStudent(s.id, { photo: await photoBlob() }) : s);
  }
  return out;
}

function decode(blob, scale = 1) {
  return createImageBitmap(blob).then((bmp) => {
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    const x = c.getContext('2d'); x.drawImage(bmp, 0, 0, c.width, c.height);
    const out = { w: bmp.width, h: bmp.height, data: jsQR(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height)?.data ?? null };
    bmp.close();
    return out;
  });
}

/** Write a settings row exactly as v1.0.0 stored it (none of the v1.1.0 keys) through a second connection. */
async function writeV1Settings(dbName, row) {
  repo.closeRepo();
  await new Promise((resolve, reject) => {
    const open = indexedDB.open(dbName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const t = db.transaction('settings', 'readwrite');
      t.objectStore('settings').put({ ...row, key: 'app' });
      t.oncomplete = () => { db.close(); resolve(); };
      t.onerror = () => reject(t.error);
    };
  });
  await repo.initRepo(dbName);
}

const V1_SETTINGS = {
  mosqueName: 'جامع النور', mosqueLogo: null, primaryCalendar: 'hijri', hijriOffset: 0, theme: 'auto', sound: true,
  vibrate: true, deviceId: 'v1-device', lastBackupAt: null, resetAt: null, cardLayout: '8', cardCutMarks: true,
  countryCode: '', messageTemplates: null,
};

test('v1.0.0 database: new settings read with defaults, the remembered layout is kept, every new screen works', async () => {
  await withDb(async (root, name) => {
    const st = await seed();
    await repo.markPresent(st[0].id, todayYmd(), 'scan');
    await writeV1Settings(name, V1_SETTINGS);
    const s = await repo.getSettings();
    assertEqual(s.photoDisplay, ALL_ON, 'photoDisplay default');
    assertEqual(s.studentsPerImage, 15, 'studentsPerImage default');
    // the old landscape layout '8' moves to wide-l, without the punch band it never had
    assertEqual([s.cardLayout, s.cardHalaqaLine, s.cardPunchMark, s.deviceId], ['wide-l', false, false, 'v1-device']);
    assertEqual((await repo.listStudents()).length, 6, 'students kept');
    // cards: the remembered landscape layout, then the badge layouts
    await view(root, renderCards);
    assert(root.querySelector('.card-sheet.layout-wide-l'), 'remembered layout 8 (as wide-l)');
    root.querySelector('[data-size="std"]').click();
    root.querySelector('[data-orient="p"]').click();
    for (let i = 0; i < 100 && root.querySelector('.card-sheets[aria-busy]'); i++) await tick(10);
    await tick(20);
    assertEqual(root.querySelectorAll('.qr-badge').length, 6, 'badges');
    assertEqual((await repo.getSettings()).cardLayout, 'std-p');
    root.querySelector('[data-photo-filter="none"]').click();
    await tick(30);
    assertEqual(root.querySelectorAll('.qr-badge').length, 3, 'no-photo filter on cards');
    // students list, settings, quick photo mode
    await view(root, renderStudents);
    assert(root.querySelector('[data-photo-filter="none"]').textContent.includes('٣'), 'students no-photo count');
    await view(root, renderSettings);
    assertEqual(root.querySelector('[data-photo-missing]').dataset.photoMissing, '3');
    await view(root, renderQuick);
    assertEqual(root.querySelector('[data-progress]').textContent, '١ من ٣');
    // backup export → validate, and the v1.1.0 settings travel
    const file = await repo.exportBackup();
    assertEqual(validateBackup(file), { ok: true });
    assertEqual(file.settings.photoDisplay, ALL_ON);
  });
});

test('v1.0.0 database: an unknown stored layout falls back to the standard badge', async () => {
  await withDb(async (root, name) => {
    await seed();
    await writeV1Settings(name, { ...V1_SETTINGS, cardLayout: 'old-removed-layout' });
    await view(root, renderCards);
    assert(root.querySelector('.card-sheet.layout-std-p'), 'fallback');
    assertEqual(root.querySelector('[data-size="std"]').getAttribute('aria-pressed'), 'true');
    assertEqual(root.querySelector('[data-orient="p"]').getAttribute('aria-pressed'), 'true');
  });
});

test('v1.0.0 backup file (no photoDisplay, no new keys) validates and restores by replace and by merge', async () => {
  await withDb(async () => {
    const st = await seed();
    const old = JSON.parse(JSON.stringify(await repo.exportBackup()));
    delete old.settings.photoDisplay; // a file written by v1.0.0's buildBackup
    delete old.settings.studentsPerImage;
    old.students = old.students.map((x) => ({ ...x, photo: null }));
    assertEqual(validateBackup(old), { ok: true });
    await repo.saveSettings({ photoDisplay: { lists: false } });
    await repo.importBackup(old, 'merge');
    assertEqual((await repo.getSettings()).photoDisplay.lists, false, 'merge keeps this device\'s choice');
    await repo.importBackup(old, 'replace');
    assertEqual((await repo.getSettings()).photoDisplay, ALL_ON, 'replace: the file has none → defaults');
    assertEqual((await repo.listStudents()).length, st.length);
    // a v1.1.0 file carries photoDisplay; replace takes it
    const next = buildBackup({ settings: { photoDisplay: { cards: false } }, students: old.students, attendance: old.attendance }, 1);
    await repo.importBackup(next, 'replace');
    assertEqual((await repo.getSettings()).photoDisplay.cards, false);
  });
});

test('badges: halaqa only when on and present (never «بدون حلقة»), punch guide toggle, both remembered', async () => {
  await withDb(async (root) => {
    await seed();
    await view(root, renderCards);
    assertEqual(root.querySelectorAll('.qr-card-halaqa').length, 0, 'off by default since 1.10.3: the panel says «رجال الفجر»');
    await repo.saveSettings({ cardHalaqaLine: true });
    await view(root, renderCards);
    assert(root.querySelector('.card-sheet.layout-std-p'), 'standard badge is the default layout');
    const halaqaText = () => [...root.querySelectorAll('.qr-card-halaqa')].map((e) => e.textContent);
    assertEqual(halaqaText(), ['حلقة النور', 'حلقة النور']);
    assert(!root.querySelector('.card-sheets').textContent.includes('بدون حلقة'), 'no «بدون حلقة» on cards');
    assertEqual(root.querySelectorAll('.badge-hole').length, 6);
    const sw = root.querySelector('[data-card-halaqa]');
    sw.checked = false; sw.dispatchEvent(new Event('change'));
    await tick(60);
    assertEqual(root.querySelectorAll('.qr-card-halaqa').length, 0, 'halaqa hidden');
    const punch = root.querySelector('[data-card-punch]');
    punch.checked = false; punch.dispatchEvent(new Event('change'));
    await tick(60);
    assertEqual(root.querySelectorAll('.badge-hole').length, 0, 'punch guide hidden');
    const s = await repo.getSettings();
    assertEqual([s.cardHalaqaLine, s.cardPunchMark], [false, false]);
    assert(!('cardHalaqaLine' in (await repo.exportBackup()).settings), 'device-local');
    // landscape cards: no halaqa line for a student without one, even with the option on
    await repo.saveSettings({ cardHalaqaLine: true, cardLayout: '8' });
    await view(root, renderCards);
    assertEqual(root.querySelectorAll('.qr-card-halaqa').length, 2);
    assert(!root.querySelector('.card-sheets').textContent.includes('بدون حلقة'));
  });
});

test('badges: geometry applied in mm, QR at least version 4, photos off removes the photo box and grows the QR', async () => {
  await withDb(async (root) => {
    await seed();
    await view(root, renderCards);
    const card = root.querySelector('.qr-badge');
    assertEqual([card.style.width, card.style.height], ['54mm', '85.6mm']);
    const b = badgeBoxes('badge');
    assertEqual(card.querySelector('.qr-card-code').style.width, `${b.qr.w}mm`);
    const n = Number(card.querySelector('.qr-code').getAttribute('viewBox').split(' ')[2]);
    assert(n - 8 >= 33, `min version 4 (${n - 8} modules)`);
    assert(card.querySelector('.badge-photo img'), 'photo shown');
    await repo.saveSettings({ photoDisplay: { cards: false } });
    await view(root, renderCards);
    assert(!root.querySelector('.badge-photo') && !root.querySelector('.qr-card-avatar'), 'no photo element at all');
    assertEqual(root.querySelector('.qr-badge .qr-card-code').style.width, `${badgeBoxes('badge', { photo: false }).qr.w}mm`);
  });
});

test('badge PNG: exact proportions, ≥ 1200 px, QR decodes at full and 50% size; large badge too', async () => {
  const s = { id: 'ABC234', name: 'عبدالرحمن بن محمد العتيبي', halaqa: 'حلقة أبي بكر الصديق', photo: await photoBlob() };
  for (const [layout, ratio] of [['badge', 85.6 / 54], ['badge-lg', 100 / 70]]) {
    for (const photo of [true, false]) {
      const blob = await renderStudentCard(s, { mosqueName: 'جامع النور', layout, photo });
      const full = await decode(blob), half = await decode(blob, 0.5);
      assert(full.w >= 1200, `${layout} width ${full.w}`);
      assert(Math.abs(full.h / full.w - ratio) < 0.01, `${layout} ratio ${full.h / full.w}`);
      assertEqual([full.data, half.data], [`FAJR1|${s.id}|${s.name}`, `FAJR1|${s.id}|${s.name}`], `${layout} photo=${photo}`);
    }
  }
});

test('photo settings: section saves each context; off → avatar() returns null in that context only', async () => {
  await withDb(async (root) => {
    await seed();
    await view(root, renderSettings);
    const card = root.querySelector('[data-card="photos"]');
    assert(card && card.textContent.includes('الصور'), 'section');
    for (const k of ['scan', 'cards', 'boards', 'lists']) assert(card.querySelector(`[data-photo="${k}"]`).checked, k);
    const lists = card.querySelector('[data-photo="lists"]');
    lists.checked = false; lists.dispatchEvent(new Event('change'));
    await tick(80);
    assertEqual((await repo.getSettings()).photoDisplay, { ...ALL_ON, lists: false });
    assertEqual(photosShown('lists'), false, 'the settings event updates the avatar state');
    assertEqual(photosShown('scan'), true);
    const s = (await repo.listStudents())[0];
    assertEqual(avatar(s, 40, 'lists'), null);
    assert(avatar(s, 40, 'scan') instanceof HTMLElement);
    assert(avatar(s, 40) instanceof HTMLElement, 'no context: always shown');
    await view(root, renderStudents);
    assertEqual(root.querySelectorAll('.student-row .avatar').length, 0, 'students list without avatars');
    assertEqual(root.querySelectorAll('.student-row').length, 6);
  });
});

test('board PNG: boards photos off draws no avatars (shorter grid), on draws them', async () => {
  const entries = Array.from({ length: 8 }, (_, i) => ({ student: { id: `ID${i}`, name: `طالب ${i}` } }));
  const on = await createImageBitmap(await renderBoardPng({ title: 'لوحة', entries, photos: true }));
  const off = await createImageBitmap(await renderBoardPng({ title: 'لوحة', entries, photos: false }));
  assert(off.height < on.height, `${off.height} < ${on.height}`);
  on.close(); off.close();
});

test('students list: «بدون صورة» / «بصورة» chips combine with search and halaqa, counts update', async () => {
  await withDb(async (root) => {
    await seed();
    await view(root, renderStudents);
    const none = root.querySelector('[data-photo-filter="none"]'), withP = root.querySelector('[data-photo-filter="with"]');
    assert(none.textContent.includes('(٣)') && withP.textContent.includes('(٣)'), none.textContent + withP.textContent);
    none.click();
    assertEqual(root.querySelectorAll('.student-row').length, 3);
    assert(root.querySelector('.list-meta-count').textContent.includes('من ٦'), 'filtered count');
    // + halaqa
    const sel = root.querySelector('select.halaqa-filter');
    const opt = [...sel.options].find((o) => o.textContent.includes('حلقة النور'));
    sel.value = opt.value; sel.dispatchEvent(new Event('change'));
    await tick(20);
    assertEqual(root.querySelectorAll('.student-row').length, 2, 'no photo × halaqa');
    // + search
    const search = root.querySelector('input[type="search"]');
    search.value = 'رقم 4'; search.dispatchEvent(new Event('input'));
    await tick(250);
    assertEqual(root.querySelectorAll('.student-row').length, 1, 'no photo × halaqa × search');
    none.click(); // off again
    search.value = ''; search.dispatchEvent(new Event('input'));
    sel.value = sel.options[0].value; sel.dispatchEvent(new Event('change'));
    await tick(250);
    assertEqual(root.querySelectorAll('.student-row').length, 6);
    assert(root.querySelector('[data-action="quick-photos"]'), 'quick photo shortcut');
  });
});

test('quick photo mode: progress, skip, a picked photo is saved at once; the end screen counts', async () => {
  await withDb(async (root) => {
    await seed();
    await view(root, renderQuick);
    assertEqual(root.querySelector('[data-progress]').textContent, '١ من ٣');
    const first = root.querySelector('[data-qp-name]').textContent;
    const input = root.querySelector('[data-qp-input="camera"]');
    assertEqual(input.getAttribute('capture'), 'environment');
    const file = new File([await photoBlob('#C9B48A')], 'p.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    for (let i = 0; i < 100 && !root.querySelector('.qp-status').textContent.includes('تم'); i++) await tick(20);
    const saved = (await repo.listStudents()).find((s) => s.name === first);
    assert(saved.photo instanceof Blob && saved.photo.size > 0, 'saved immediately');
    assert(root.querySelector('.qp-media img'), 'preview shows the photo');
    root.querySelector('[data-action="qp-next"]').click();
    assertEqual(root.querySelector('[data-progress]').textContent, '٢ من ٣');
    root.querySelector('[data-action="qp-skip"]').click();
    root.querySelector('[data-action="qp-skip"]').click();
    assert(root.querySelector('.qp-done')?.textContent.includes('أُضيفت صورة واحدة'), root.textContent);
    assert(root.querySelector('.qp-done').textContent.includes('طالبان'), 'two left');
  });
});
