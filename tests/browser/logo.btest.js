// Mosque logo: normalizeLogo, settings storage + backups, the shared object URL, boards, cards,
// the Excel title row and the settings picker.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { validateBackup } from '../../js/core/backup.js';
import { normalizeLogo, MAX_LOGO_INPUT, isLightLogo } from '../../js/ui/image.js';
import { logoUrl, logoIsLight } from '../../js/ui/brand.js';
import { renderBoardPng, renderCardPng, LOGO_BADGE } from '../../js/ui/board-canvas.js';
import { qrMatrix } from '../../js/ui/qr.js';
import { encodeStudentQr } from '../../js/core/qr-payload.js';
import { qrCard } from '../../js/views/cards.js';
import { buildFullWorkbook } from '../../js/ui/excel.js';
import { render as renderSettings } from '../../js/views/settings.js';
import { todayYmd, addDays } from '../../js/core/dates.js';

const names = [];
async function fresh() {
  const name = 'test-' + crypto.randomUUID();
  names.push(name);
  await repo.initRepo(name);
  return name;
}
async function cleanup() {
  repo.closeRepo();
  for (const n of names.splice(0)) {
    await new Promise((res) => {
      const q = indexedDB.deleteDatabase(n);
      q.onsuccess = q.onerror = q.onblocked = () => res();
    });
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, what = 'condition', timeout = 4000) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error('timed out waiting for ' + what);
    await sleep(20);
  }
}
async function rejects(fn, message) {
  try { await fn(); } catch (e) {
    if (message !== undefined) assertEqual(e.message, message);
    return;
  }
  throw new Error('expected rejection');
}

/** A w×h logo: transparent background with a filled disc of `color` (PNG keeps the alpha). */
function logoBlob(w, h, color = '#C0392B', type = 'image/png') {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.fillStyle = color;
  x.beginPath(); x.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); x.fill();
  return new Promise((r) => c.toBlob(r, type));
}
async function pixels(blob) {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  return { w: bmp.width, h: bmp.height, ctx, at: (x, y) => [...ctx.getImageData(x, y, 1, 1).data] };
}
const sameBytes = async (a, b) => {
  const [x, y] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
  if (x.byteLength !== y.byteLength) return false;
  const u = new Uint8Array(x), v = new Uint8Array(y);
  return u.every((n, i) => n === v[i]);
};

// ---------------------------------------------------------------- normalizeLogo

test('normalizeLogo: 800×400 → 512×512 PNG, aspect kept, transparent padding top/bottom', async () => {
  const out = await normalizeLogo(await logoBlob(800, 400));
  assertEqual(out.type, 'image/png');
  const p = await pixels(out);
  assertEqual([p.w, p.h], [512, 512]);
  assertEqual(p.at(256, 256).slice(0, 3), [192, 57, 43]); // centre of the disc
  assertEqual(p.at(256, 256)[3], 255);
  assertEqual(p.at(256, 100)[3], 0, 'padding band above the 512×256 image is transparent');
  assertEqual(p.at(256, 140)[3], 255, 'disc reaches the top of the 512×256 image (y=128)');
  assertEqual(p.at(2, 2)[3], 0, 'corner stays transparent');
});

test('normalizeLogo: small logos are not upscaled; custom max honoured; JPEG input accepted', async () => {
  const small = await pixels(await normalizeLogo(await logoBlob(120, 60)));
  assertEqual([small.w, small.h], [120, 120]);
  const capped = await pixels(await normalizeLogo(await logoBlob(300, 900), 128));
  assertEqual([capped.w, capped.h], [128, 128]);
  const jpg = await normalizeLogo(await logoBlob(640, 640, '#123456', 'image/jpeg'));
  assertEqual(jpg.type, 'image/png');
});

test('normalizeLogo: rejects non-images, oversized input and undecodable bytes with Arabic messages', async () => {
  await rejects(() => normalizeLogo(new Blob(['hello'], { type: 'text/plain' })), 'الملف ليس صورة. اختر صورة PNG أو JPEG أو WebP.');
  await rejects(() => normalizeLogo(new Blob([new Uint8Array(MAX_LOGO_INPUT + 1)], { type: 'image/png' })), 'الصورة كبيرة جداً (أكثر من ٥ ميغابايت)');
  await rejects(() => normalizeLogo(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })), 'تعذّر قراءة الصورة');
  await rejects(() => normalizeLogo(null), 'تعذّر قراءة الصورة');
  assertEqual(MAX_LOGO_INPUT, 5 * 1024 * 1024);
});

test('isLightLogo: light/white logos (that would vanish on a white plate) vs dark and mid-tone logos', async () => {
  const tone = async (color) => isLightLogo(await createImageBitmap(await logoBlob(200, 120, color)));
  assertEqual(await tone('#FFFFFF'), true);
  assertEqual(await tone('#F7E7C1'), true); // cream
  assertEqual(await tone('#F2B544'), true); // app gold: too faint on white
  assertEqual(await tone('#0B1B33'), false);
  assertEqual(await tone('#C0392B'), false);
  assertEqual(await tone('#0B6E4F'), false);
  const empty = document.createElement('canvas');
  empty.width = empty.height = 40; // fully transparent
  assertEqual(isLightLogo(empty), false);
});

// ---------------------------------------------------------------- settings storage + backups

test('repo: mosqueLogo defaults to null, stores a Blob, ignores non-Blob values', async () => {
  try {
    await fresh();
    assertEqual((await repo.getSettings()).mosqueLogo, null);
    const logo = await normalizeLogo(await logoBlob(200, 200));
    await repo.saveSettings({ mosqueLogo: logo });
    const s = await repo.getSettings();
    assert(s.mosqueLogo instanceof Blob, 'stored as Blob');
    assert(await sameBytes(s.mosqueLogo, logo), 'same bytes');
    await repo.saveSettings({ mosqueLogo: 'data:image/png;base64,AAAA' });
    assertEqual((await repo.getSettings()).mosqueLogo, null);
  } finally { await cleanup(); }
});

test('repo: backup round-trip with logo (export → data URL → replace on a fresh device)', async () => {
  try {
    await fresh();
    const logo = await normalizeLogo(await logoBlob(300, 150, '#0B6E4F'));
    await repo.saveSettings({ mosqueName: 'جامع النور', mosqueLogo: logo });
    const file = JSON.parse(JSON.stringify(await repo.exportBackup()));
    assert(/^data:image\/png;base64,/.test(file.settings.mosqueLogo), 'logo exported as PNG data URL');
    assertEqual(validateBackup(file), { ok: true });
    await fresh(); // "another phone"
    await repo.importBackup(file, 'replace');
    const s = await repo.getSettings();
    assertEqual(s.mosqueName, 'جامع النور');
    assert(s.mosqueLogo instanceof Blob && s.mosqueLogo.type === 'image/png', 'logo restored as PNG Blob');
    assert(await sameBytes(s.mosqueLogo, logo), 'same bytes after round-trip');
    // a replace from a file without a logo clears it (the file is the source of truth)
    await repo.importBackup({ ...file, settings: { ...file.settings, mosqueLogo: null } }, 'replace');
    assertEqual((await repo.getSettings()).mosqueLogo, null);
    // old backups (before logos) have no key at all: same result
    const { mosqueLogo: _x, ...oldSettings } = file.settings;
    await repo.saveSettings({ mosqueLogo: logo });
    await repo.importBackup({ ...file, settings: oldSettings }, 'replace');
    assertEqual((await repo.getSettings()).mosqueLogo, null);
  } finally { await cleanup(); }
});

test('repo: merge keeps the local logo, or takes the file logo when this device has none', async () => {
  try {
    await fresh();
    const local = await normalizeLogo(await logoBlob(100, 100, '#111111'));
    const other = await normalizeLogo(await logoBlob(100, 100, '#EEEEEE'));
    await repo.saveSettings({ mosqueLogo: other });
    const file = await repo.exportBackup();
    await repo.saveSettings({ mosqueLogo: local });
    await repo.importBackup(file, 'merge');
    assert(await sameBytes((await repo.getSettings()).mosqueLogo, local), 'local logo kept');
    await repo.saveSettings({ mosqueLogo: null });
    await repo.importBackup(file, 'merge');
    const s = await repo.getSettings();
    assert(s.mosqueLogo instanceof Blob && await sameBytes(s.mosqueLogo, other), 'file logo adopted');
    await repo.importBackup({ ...file, settings: { ...file.settings, mosqueLogo: null } }, 'merge');
    assert((await repo.getSettings()).mosqueLogo instanceof Blob, 'a file without logo never clears the local one');
  } finally { await cleanup(); }
});

test('repo: exportBackup leaves out (and warns about) a logo it could not restore', async () => {
  const warn = console.warn;
  const warned = [];
  console.warn = (...a) => warned.push(a.join(' '));
  try {
    await fresh();
    await repo.saveSettings({ mosqueLogo: new Blob([new Uint8Array([71, 73, 70])], { type: 'image/gif' }) });
    const file = await repo.exportBackup();
    assertEqual(file.settings.mosqueLogo, null);
    assertEqual(validateBackup(file), { ok: true });
    assert(warned.some((w) => w.includes('logo left out')), 'warned');
  } finally { console.warn = warn; await cleanup(); }
});

test('repo: importBackup rejects a file whose logo is not an image data URL', async () => {
  try {
    await fresh();
    const file = await repo.exportBackup();
    await rejects(() => repo.importBackup({ ...file, settings: { ...file.settings, mosqueLogo: 'data:image/svg+xml;base64,PHN2Zz4=' } }, 'replace'), 'الملف تالف');
  } finally { await cleanup(); }
});

// ---------------------------------------------------------------- shared object URL

test('logoUrl: one object URL per logo content; the old one is revoked on change', async () => {
  const a = await logoBlob(64, 64, '#AA0000');
  const a2 = new Blob([await a.arrayBuffer()], { type: 'image/png' }); // same content, new object (as read from IDB)
  const b = await logoBlob(64, 64, '#0000AA');
  const u1 = await logoUrl(a);
  assert(u1 && u1.startsWith('blob:'), 'blob URL');
  assertEqual(await logoUrl(a2), u1, 'same content → same URL');
  const u2 = await logoUrl(b);
  assert(u2 !== u1, 'new content → new URL');
  let revoked = false;
  try { await fetch(u1); } catch { revoked = true; }
  assert(revoked, 'old URL revoked');
  assertEqual(logoIsLight(u2), false, 'blue logo → white plate');
  const w = await logoUrl(await logoBlob(64, 64, '#FFFFFF'));
  assertEqual(logoIsLight(w), true, 'white logo → night plate');
  assertEqual(logoIsLight('blob:other'), false, 'unknown URL');
  const u3 = await logoUrl(b);
  // an undecodable logo resolves to null (DOM falls back to the app mark, like the canvas) and revokes the old URL
  assertEqual(await logoUrl(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })), null);
  let revoked3 = false;
  try { await fetch(u3); } catch { revoked3 = true; }
  assert(revoked3, 'URL revoked when the new logo cannot be decoded');
  const u4 = await logoUrl(b);
  assertEqual(await logoUrl(null), null);
  assertEqual(logoIsLight(u3), false, 'no logo → nothing is light');
  let revoked2 = false;
  try { await fetch(u4); } catch { revoked2 = true; }
  assert(revoked2, 'URL revoked when the logo is removed');
});

// ---------------------------------------------------------------- canvas

const ENTRIES = [{ student: { id: 'AA11', name: 'عبدالله محمد' }, line: '٠٥:١٠' }];
const BADGE_CX = 540, BADGE_CY = () => LOGO_BADGE.top + LOGO_BADGE.size / 2;

for (const kind of ['participants', 'top', 'daily']) {
  test(`renderBoardPng(${kind}): logo badge in the header (pixel differs with/without logo)`, async () => {
    const base = { title: 'لوحة الشرف', mosqueName: 'جامع النور', entries: ENTRIES.map((e) => ({ ...e, rank: 1, count: 3 })), kind };
    const plain = await pixels(await renderBoardPng(base));
    const withLogo = await pixels(await renderBoardPng({ ...base, logo: await normalizeLogo(await logoBlob(400, 400, '#C0392B')) }));
    const p0 = plain.at(BADGE_CX, BADGE_CY()), p1 = withLogo.at(BADGE_CX, BADGE_CY());
    assertEqual(p1.slice(0, 3), [192, 57, 43], 'logo colour at the badge centre');
    assert(Math.abs(p0[0] - p1[0]) + Math.abs(p0[1] - p1[1]) + Math.abs(p0[2] - p1[2]) > 60, `differs: ${p0} vs ${p1}`);
    // the white plate frames the logo (visible behind a transparent logo corner)
    const plate = withLogo.at(BADGE_CX - LOGO_BADGE.size / 2 + 8, BADGE_CY());
    assert(plate[0] > 240 && plate[1] > 240 && plate[2] > 240, `white plate, got ${plate}`);
    assert(withLogo.h > plain.h, 'header makes room for the badge');
    assertEqual(withLogo.w, 1080);
  });
}

test('renderBoardPng: a white logo with transparency gets a night plate (stays visible)', async () => {
  const p = await pixels(await renderBoardPng({ title: 't', entries: ENTRIES, kind: 'daily', logo: await normalizeLogo(await logoBlob(400, 400, '#FFFFFF')) }));
  assertEqual(p.at(BADGE_CX, BADGE_CY()).slice(0, 3), [255, 255, 255], 'logo centre');
  const plate = p.at(BADGE_CX - LOGO_BADGE.size / 2 + 8, BADGE_CY());
  assert(plate[0] < 40 && plate[1] < 50 && plate[2] < 80, `night plate, got ${plate}`);
});

test('renderBoardPng: an undecodable logo falls back to the app mark (no throw)', async () => {
  const p = await pixels(await renderBoardPng({ title: 't', entries: ENTRIES, kind: 'daily', logo: new Blob([new Uint8Array([9, 9, 9])], { type: 'image/png' }) }));
  const px = p.at(BADGE_CX, LOGO_BADGE.top + 10); // navy sky of the app mark
  assert(px[2] > px[0] && px[2] < 140, `app-mark navy expected, got ${px}`);
});

test('renderCardPng with a logo: badge drawn and the QR still decodes (full and half size)', async () => {
  const student = { id: 'ABCDEF', name: 'سالم عبدالله', halaqa: 'حلقة أبي بكر' };
  const payload = encodeStudentQr(student);
  const blob = await renderCardPng({ student, mosqueName: 'جامع النور', logo: await normalizeLogo(await logoBlob(300, 300, '#C0392B')), qr: qrMatrix(payload) });
  const p = await pixels(blob);
  const k = p.w / 1080; // the card is laid out on the 1080 board grid and scaled to ≥ 1200 px
  assert(p.w >= 1200, `card PNG width ${p.w}`);
  assertEqual(p.at(Math.round(BADGE_CX * k), Math.round(BADGE_CY() * k)).slice(0, 3), [192, 57, 43]);
  const full = jsQR(p.ctx.getImageData(0, 0, p.w, p.h).data, p.w, p.h);
  assertEqual(full?.data, payload, 'full size');
  const c = document.createElement('canvas');
  c.width = Math.round(p.w / 2); c.height = Math.round(p.h / 2);
  const x = c.getContext('2d');
  x.drawImage(p.ctx.canvas, 0, 0, c.width, c.height);
  assertEqual(jsQR(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height)?.data, payload, 'half size');
});

// ---------------------------------------------------------------- DOM: cards + excel

test('qrCard with a logo: logo replaces the app mark next to the mosque name', () => {
  const card = qrCard({ id: 'AB12', name: 'طالب' }, 'جامع النور', 'blob:http://x/logo');
  const logo = card.querySelector('.qr-card-head img.qr-card-logo');
  assert(logo, 'logo image present');
  assertEqual(logo.getAttribute('src'), 'blob:http://x/logo');
  assert(!card.querySelector('.qr-card-head img.brand-mark'), 'no app mark');
  assert(card.querySelector('.qr-card-brand').textContent.startsWith('جامع النور'), 'mosque name first');
  assert(card.querySelector('.qr-card-brand').textContent.includes('رجال الفجر'), 'product name kept');
  const plain = qrCard({ id: 'AB12', name: 'طالب' }, 'جامع النور');
  assert(plain.querySelector('.qr-card-head img.brand-mark'), 'no logo → app mark');
});

test('buildFullWorkbook: الملخص starts with the merged title row «<mosque> — تقرير حضور الفجر — <period>»', () => {
  const today = todayYmd();
  const S = [{ id: 'AAAA11', name: 'بلال', halaqa: '', registeredOn: addDays(today, -3), deleted: false }];
  const wb = buildFullWorkbook({ students: S, records: [], range: { start: addDays(today, -3), end: today }, today, offset: 0, mosqueName: 'جامع النور', label: 'كل المدة' });
  const ws = wb.Sheets['الملخص'];
  assertEqual(ws.A1.v, 'جامع النور — تقرير حضور الفجر — كل المدة');
  assertEqual(ws.A2.v, 'الرقم');
  assertEqual(ws.B3.v, 'بلال');
  assertEqual(ws['!merges'], [{ s: { r: 0, c: 0 }, e: { r: 0, c: 8 } }]);
  assertEqual(ws['!cols'].length, 9);
  // period labels come from the UI with Arabic-Indic digits: the Excel title uses Latin digits
  const wb2 = buildFullWorkbook({ students: S, records: [], range: { start: addDays(today, -3), end: today }, today, mosqueName: 'جامع ٣', label: 'جمادى الآخرة ١٤٤٨هـ · حلقة ٢' });
  assertEqual(wb2.Sheets['الملخص'].A1.v, 'جامع 3 — تقرير حضور الفجر — جمادى الآخرة 1448هـ · حلقة 2');
  assert(!/[٠-٩۰-۹]/.test(wb2.Sheets['الملخص'].A1.v), 'no Arabic-Indic digits');
});

// ---------------------------------------------------------------- settings picker

function chooseLogo(root, file) {
  const input = root.querySelector('input[data-file="logo"]');
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
const lastToast = () => document.querySelector('#toasts .toast:last-child .toast-text')?.textContent || '';

test('settings UI: upload → normalized PNG stored → previews (light + dark) → announced; remove clears', async () => {
  const events = [];
  const onSettings = (e) => events.push(e.detail);
  window.addEventListener('fajr:settings', onSettings);
  const root = document.createElement('div');
  document.body.append(root);
  try {
    await fresh();
    await renderSettings(root);
    const field = root.querySelector('.logo-field');
    assert(field, 'logo field present');
    assert(field.querySelector('.logo-empty'), 'empty state before upload');
    assert(root.querySelector('[data-act="logo-remove"]').hidden, 'remove hidden without logo');

    chooseLogo(root, new File([await logoBlob(900, 300, '#0B6E4F')], 'logo.png', { type: 'image/png' }));
    const s = await waitFor(async () => { const x = await repo.getSettings(); return x.mosqueLogo ? x : null; }, 'logo saved');
    assertEqual(s.mosqueLogo.type, 'image/png');
    const p = await pixels(s.mosqueLogo);
    assertEqual([p.w, p.h], [512, 512]);
    const imgs = await waitFor(() => { const l = field.querySelectorAll('.logo-preview img'); return l.length === 2 ? l : null; }, 'two previews');
    assert([...imgs].every((i) => i.src.startsWith('blob:')), 'previews use the object URL');
    assert(field.querySelector('.logo-preview.is-light') && field.querySelector('.logo-preview.is-dark'), 'light and dark previews');
    assert(!root.querySelector('[data-act="logo-remove"]').hidden, 'remove visible');
    assert(events.some((d) => d?.mosqueLogo instanceof Blob), 'fajr:settings carries the logo');

    root.querySelector('[data-act="logo-remove"]').click();
    const confirm = await waitFor(() => document.querySelector('.modal-overlay:not(.is-leaving) .modal [data-action="confirm"]'), 'confirm');
    confirm.click();
    await waitFor(async () => (await repo.getSettings()).mosqueLogo === null, 'logo removed');
    await waitFor(() => field.querySelector('.logo-empty'), 'empty state again');
    assert(events.some((d) => d && d.mosqueLogo === null), 'removal announced');
  } finally {
    window.removeEventListener('fajr:settings', onSettings);
    for (const o of document.querySelectorAll('.modal-overlay')) o.remove();
    root.remove();
    await cleanup();
  }
});

test('settings UI: a non-image or too large file shows an Arabic toast and stores nothing', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  try {
    await fresh();
    await renderSettings(root);
    chooseLogo(root, new File(['not an image'], 'notes.txt', { type: 'text/plain' }));
    await waitFor(() => lastToast().includes('ليس صورة'), 'non-image toast');
    chooseLogo(root, new File([new Uint8Array(MAX_LOGO_INPUT + 10)], 'huge.png', { type: 'image/png' }));
    await waitFor(() => lastToast().includes('كبيرة جداً'), 'too-large toast');
    assertEqual((await repo.getSettings()).mosqueLogo, null);
  } finally {
    root.remove();
    await cleanup();
  }
});
