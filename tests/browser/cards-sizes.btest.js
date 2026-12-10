// Printed sheets in every size and orientation: packed slots (some turned), matching backs, punch on/off.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { render as renderSettings } from '../../js/views/settings.js';
import { render as renderCards, qrCard, backLayout, portalTextSizes, PORTAL_LINE, PORTAL_LOCAL_NOTE } from '../../js/views/cards.js';
import { layoutOf, cardSlots, perPage, badgeBoxes, badgeBrandBox, PRESET_VALUES } from '../../js/core/card-layouts.js';
import { renderStudentCard } from '../../js/ui/card-export.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { closeAllModals } from '../../js/ui/dom.js';
import { DEFAULT_SYNC_SERVER } from '../../js/core/sync-code.js';
import { mosquePageHref } from '../../js/core/social.js';
import { mosquePageFromText } from '../../js/core/mosque-page.js';
import { qrSvg } from '../../js/ui/qr.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const SOCIAL = { whatsapp: 'chat.whatsapp.com/AbCdEf123', telegram: 'fajr_men', facebook: 'facebook.com/fajr.men', phone: '+966501234567' };
const VALUES = ['std-p', 'std-l', 'lg-p', 'in4x3-l', 'custom:90x110'];

async function withDb(fn) {
  const name = 'cards-sizes-test-' + crypto.randomUUID();
  await repo.initRepo(name);
  const root = document.createElement('div');
  document.body.append(root);
  const css = document.createElement('link'); // the runner page has no styles; positions come from the app's CSS
  css.rel = 'stylesheet'; css.href = '../../css/app.css';
  await new Promise((res) => { css.onload = css.onerror = res; document.head.append(css); });
  try { await fn(root, name); } finally {
    closeAllModals();
    for (const f of takeCleanups().reverse()) await f();
    root.remove();
    css.remove();
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
}

const LONG = ['عبدالرحمن عبدالعزيز بن سالم القحطاني', 'محمد بن عبدالله الدوسري', 'عبدالإله بن فهد بن ناصر العتيبي', 'سالم الغامدي'];
async function seed(n) {
  for (let i = 0; i < n; i++) {
    await repo.createStudent({ name: i % 3 ? `طالب رقم ${i + 1}` : LONG[(i / 3) % LONG.length], halaqa: i % 2 ? 'حلقة أبي بكر الصديق' : '' });
  }
}

async function view(root, params = {}) {
  for (const f of takeCleanups().reverse()) await f();
  root.replaceChildren();
  await renderCards(root, params);
  for (let i = 0; i < 100 && root.querySelector('.card-sheets[aria-busy]'); i++) await tick(10);
  await tick(30);
  return root;
}

const sheetMm = (sheet) => { const r = sheet.getBoundingClientRect(); return { k: r.width / 210, x: r.left, y: r.top }; };
const boxMm = (el, g) => { const r = el.getBoundingClientRect(); return { x: (r.left - g.x) / g.k, y: (r.top - g.y) / g.k, w: r.width / g.k, h: r.height / g.k }; };
const near = (a, b, tol = 0.5) => ['x', 'y', 'w', 'h'].every((p) => Math.abs(a[p] - b[p]) <= tol);
const inside = (a, c, tol = 0.3) => a.x >= c.x - tol && a.y >= c.y - tol && a.x + a.w <= c.x + c.w + tol && a.y + a.h <= c.y + c.h + tol;

test('cards sizes: every size fills perPage slots, cards match their (turned) slots, backs sit behind their fronts', async () => {
  await withDb(async (root) => {
    await seed(12);
    await repo.saveSettings({ socialLinks: SOCIAL, cardBack: true });
    for (const value of VALUES) {
      await repo.saveSettings({ cardLayout: value });
      await view(root);
      const L = layoutOf(value);
      assertEqual(L.key, value, `${value} is a real layout`);
      const slots = cardSlots(value);
      const fronts = [...root.querySelectorAll('.card-sheet:not(.is-back)')];
      const backs = [...root.querySelectorAll('.card-sheet.is-back')];
      assertEqual(fronts.length, Math.ceil(12 / perPage(value)), `${value} sheets`);
      assertEqual(backs.length, fronts.length, `${value} back sheets`);
      assertEqual(fronts[0].querySelectorAll('.qr-card').length, perPage(value), `${value} cards on a full sheet`);
      assert(fronts.every((s) => s.classList.contains(`layout-${value}`)), `${value} sheet class`);
      for (let p = 0; p < fronts.length; p++) {
        const gF = sheetMm(fronts[p]), gB = sheetMm(backs[p]);
        const fc = [...fronts[p].querySelectorAll('.qr-card')], bc = [...backs[p].querySelectorAll('.qr-card')];
        assertEqual(bc.length, fc.length, `${value} page ${p}: one back per card`);
        fc.forEach((card, i) => {
          const s = slots[i];
          assert(card.classList.contains('qr-badge'), `${value}: card ${i} is a badge`);
          assertEqual([card.style.width, card.style.height], [`${L.cardW}mm`, `${L.cardH}mm`], `${value} card ${i} own size`);
          const got = boxMm(card, gF);
          assert(near(got, s), `${value} front ${i}: ${JSON.stringify(got)} vs ${JSON.stringify(s)}`);
          assert(inside(boxMm(card.querySelector('.qr-card-code'), gF), got), `${value} card ${i}: QR clipped`);
          const back = boxMm(bc[i], gB);
          const want = { x: 210 - s.x - s.w, y: s.y, w: s.w, h: s.h };
          assert(near(back, want), `${value} back ${i}: ${JSON.stringify(back)} vs ${JSON.stringify(want)}`);
          assert(Math.abs((back.x + back.w / 2) - (210 - (got.x + got.w / 2))) <= 0.5, `${value} back ${i} centre mirrored`);
          // the back's one QR stays readable (≥ 15 mm) and inside the card
          const qs = bc[i].querySelectorAll('.back-qr');
          assertEqual(qs.length, 1, `${value} back ${i}: one QR`);
          const qb = boxMm(qs[0], gB);
          assert(Math.min(qb.w, qb.h) >= 15 - 0.05, `${value} back ${i}: QR ${qb.w.toFixed(1)} mm`);
          assert(inside(qb, back), `${value} back ${i}: QR clipped`);
        });
      }
      if (value === 'std-p') assert(slots.some((s) => s.rot === 90), 'std-p packs turned slots');
    }
  });
});

test('cards sizes: punch off — no band and no hole on fronts or backs; the content starts at the top margin', async () => {
  await withDb(async (root) => {
    await seed(3);
    await repo.saveSettings({ socialLinks: SOCIAL, cardBack: true, cardPunchMark: false });
    for (const value of ['std-p', 'std-l', 'lg-p']) {
      await repo.saveSettings({ cardLayout: value });
      await view(root);
      assert(root.querySelector('.qr-badge'), `${value} badges`);
      assertEqual(root.querySelectorAll('.badge-band, .badge-hole').length, 0, `${value}: no band`);
      const b = badgeBoxes(value, { photo: true, halaqa: false, punch: false });
      assert(b.panel.y < 8, `${value}: content uses the full card (panel at ${b.panel.y} mm)`);
    }
    await repo.saveSettings({ cardPunchMark: true, cardLayout: 'std-l' });
    await view(root);
    assertEqual(root.querySelectorAll('.card-sheet:not(.is-back) .badge-band').length, 3, 'punch on: band on landscape fronts');
    assertEqual(root.querySelectorAll('.card-sheet.is-back .badge-band').length, 3, 'punch on: band on landscape backs');
  });
});

test('qrCard: landscape and custom sizes are badges from the shared boxes (no wallet header), name within its range', () => {
  const s = { id: 'F7K3M9', name: 'عبدالرحمن عبدالعزيز بن سالم القحطاني', halaqa: 'حلقة عمر' };
  for (const value of ['std-l', 'wide-l', 'lg-l', 'in4x3-p', 'custom:90x110']) {
    for (const punch of [true, false]) {
      const card = qrCard(s, 'جامع النور', null, value, { photo: true, punch });
      const b = badgeBoxes(value, { photo: true, halaqa: true, punch });
      assert(card.classList.contains('qr-badge') && !card.querySelector('.qr-card-head'), `${value}: badge`);
      assert(Math.abs(parseFloat(card.querySelector('.qr-card-code').style.width) - b.qr.w) < 1e-6, `${value} QR box`);
      assertEqual(!!card.querySelector('.badge-band'), punch, `${value} band only with punch`);
      const size = parseFloat(card.querySelector('.qr-card-name').style.fontSize);
      assert(size >= b.nameMin - 1e-9 && size <= b.nameMax + 1e-9, `${value}: name ${size} in [${b.nameMin}, ${b.nameMax}]`);
    }
  }
  const sticker = qrCard(s, '', null, 'stickers');
  assert(sticker.classList.contains('qr-sticker') && !sticker.querySelector('.badge-band'), 'stickers unchanged');
});

test('card back: one QR, the mosque page (name and every link in its address), labelled «صفحة المسجد»; the switch off prints none', async () => {
  await withDb(async (root) => {
    await seed(2);
    await repo.saveSettings({ socialLinks: SOCIAL, cardBack: true, cardLayout: 'std-p', mosqueName: 'جامع النور', countryCode: '966' });
    await view(root);
    const back = () => root.querySelector('.card-sheet.is-back .qr-back');
    assertEqual(back().querySelector('.back-label')?.textContent, 'صفحة المسجد');
    assertEqual(back().querySelectorAll('.back-qr').length, 1);
    // the QR encodes the mosque page of this app's site with every link the app prints
    const settings = await repo.getSettings();
    const url = mosquePageHref(new URL('.', location.href).href, settings.mosqueName, settings.socialLinks, settings.countryCode);
    const want = /<path d="([^"]+)"/.exec(qrSvg(url, 4))[1];
    assertEqual(back().querySelector('.back-qr path').getAttribute('d'), want, 'the QR of the mosque page URL');
    const page = mosquePageFromText(url);
    assertEqual(page.name, 'جامع النور');
    assertEqual(page.entries.map((e) => e.key), ['whatsapp', 'telegram', 'facebook', 'phone']);
    // no links: the QR still prints (the page shows the mosque only)
    await repo.saveSettings({ socialLinks: null });
    await view(root);
    assertEqual(back().querySelectorAll('.back-qr').length, 1, 'no links: the mosque page still');
    // the switch off and no sync: nothing to print, the option is off and disabled
    await repo.saveSettings({ cardBackMosque: false });
    await view(root);
    const input = root.querySelector('[data-card-back]');
    assert(input.disabled && !input.checked, 'nothing to print: off');
    assertEqual(root.querySelectorAll('.card-sheet.is-back').length, 0, 'no back sheets');
  });
});

test('settings «رمز صفحة المسجد على ظهر البطاقة»: a switch, on by default, saved; «فتح الصفحة» opens the page as printed', async () => {
  await withDb(async (root) => {
    await repo.saveSettings({ socialLinks: { telegram: 'fajr_men', facebook: 'facebook.com/fajr.men' }, mosqueName: 'مسجد التقوى' });
    await renderSettings(root, { tab: 'cards' });
    assertEqual(root.querySelector('[data-field="card-back-link"]'), null, 'the 1.9 select is gone');
    const row = root.querySelector('[data-field="card-back-mosque"]');
    assert(row, 'the switch row');
    assert(row.querySelector('.setting-row-label').textContent === 'رمز صفحة المسجد على ظهر البطاقة');
    const sw = row.querySelector('input[role="switch"]');
    assert(sw.checked, 'on by default');
    const open = root.querySelector('[data-act="open-mosque-page"]');
    assertEqual(open.textContent, 'فتح الصفحة');
    assertEqual(open.target, '_blank');
    let page = mosquePageFromText(open.href);
    assertEqual(page.name, 'مسجد التقوى');
    assertEqual(page.entries.map((e) => e.key), ['telegram', 'facebook']);
    // a link typed in joins the page at once
    const wa = root.querySelector('[data-social="whatsapp"]');
    wa.value = 'chat.whatsapp.com/AbCdEfGhIj12';
    wa.dispatchEvent(new Event('input'));
    page = mosquePageFromText(open.href);
    assertEqual(page.entries.map((e) => e.key), ['whatsapp', 'telegram', 'facebook']);
    sw.checked = false;
    sw.dispatchEvent(new Event('change'));
    for (let i = 0; i < 50 && (await repo.getSettings()).cardBackMosque !== false; i++) await tick(10);
    assertEqual((await repo.getSettings()).cardBackMosque, false, 'saved');
    assertEqual(row.querySelector('[data-back-hint]').textContent, 'لا يُطبع رمز على ظهر البطاقة');
  });
});

test('large portrait: the printed mosque name is at least 2.2 mm (lg-p, 4×3 in, custom)', () => {
  const s = { id: 'F7K3M9', name: 'عبدالرحمن عبدالعزيز بن سالم القحطاني', halaqa: 'حلقة أبي بكر الصديق' };
  const mosque = 'جامع الإمام محمد بن عبدالوهاب الكبير بحي النخيل';
  for (const value of ['lg-p', 'in4x3-p', 'custom:90x110']) {
    for (const photo of [true, false]) {
      const card = qrCard(s, mosque, null, value, { photo, punch: true });
      const size = parseFloat(card.querySelector('.badge-brand').style.fontSize);
      const bb = badgeBrandBox(value, { photo, halaqa: true, punch: true });
      assert(size >= 2.2 - 1e-9 && size >= bb.min - 1e-9, `${value} photo=${photo}: mosque name ${size} mm`);
    }
  }
});

// ---------- card images (PNG) ----------

function photoBlob(color = '#7FA7C9') {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 64, 64);
  x.fillStyle = '#E8B894'; x.beginPath(); x.arc(32, 28, 16, 0, 7); x.fill();
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
}

/** The PNG's size, its QR read back with jsQR (scaled by `scale`) and a pixel reader in card millimetres. */
async function readPng(blob, cardW, scale = 1) {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0, c.width, c.height);
  const img = x.getImageData(0, 0, c.width, c.height);
  const k = c.width / cardW;
  const px = (mmX, mmY) => { const i = (Math.floor(mmY * k) * c.width + Math.floor(mmX * k)) * 4; return [...img.data.slice(i, i + 3)]; };
  /** Pixels within `tol` of `rgb` (every 4th pixel each way), outside the `skip` boxes (mm). */
  const count = (rgb, skip = [], tol = 4) => {
    let n = 0;
    for (let y = 0; y < c.height; y += 4) for (let xx = 0; xx < c.width; xx += 4) {
      if (skip.some((sk) => sk && xx >= (sk.x - 0.3) * k && xx <= (sk.x + sk.w + 0.3) * k && y >= (sk.y - 0.3) * k && y <= (sk.y + sk.h + 0.3) * k)) continue;
      const i = (y * c.width + xx) * 4;
      if (Math.abs(img.data[i] - rgb[0]) <= tol && Math.abs(img.data[i + 1] - rgb[1]) <= tol && Math.abs(img.data[i + 2] - rgb[2]) <= tol) n++;
    }
    return n;
  };
  const out = { w: bmp.width, h: bmp.height, data: jsQR(img.data, c.width, c.height)?.data ?? null, px, count };
  bmp.close();
  return out;
}
const navy = ([r, g, b]) => r < 60 && g < 70 && b > 35 && b < 120;
const close = (a, b, tol = 40) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

const PNG_STUDENT = { id: 'F7K3M9', name: 'عبدالرحمن عبدالعزيز بن سالم القحطاني', halaqa: 'حلقة أبي بكر الصديق' };

test('card PNG: every badge size at its exact proportions, short side ≥ 1200 px, the QR decodes at full and half size', async () => {
  const s = { ...PNG_STUDENT, photo: await photoBlob() };
  const want = `FAJR1|${s.id}|${s.name}`;
  for (const value of ['std-l', 'lg-p', 'custom:90x110', 'in4x3-l']) {
    const L = layoutOf(value);
    for (const photo of [true, false]) {
      const tag = `${value} photo=${photo}`;
      const blob = await renderStudentCard(s, { mosqueName: 'جامع الإمام محمد بن سعود', layout: value, photo });
      const full = await readPng(blob, L.cardW), half = await readPng(blob, L.cardW, 0.5);
      assert(Math.min(full.w, full.h) >= 1200, `${tag}: short side ${Math.min(full.w, full.h)} px`);
      const ratio = (full.w / full.h) / (L.cardW / L.cardH);
      assert(Math.abs(ratio - 1) <= 0.005, `${tag}: ${full.w}×${full.h} px for ${L.cardW}×${L.cardH} mm`);
      assertEqual([full.data, half.data], [want, want], tag);
      // drawn from the shared boxes: the brand panel and the photo where the printed card has them
      const b = badgeBoxes(value, { photo, halaqa: true, punch: true });
      assert(navy(full.px(b.panel.x + 0.6, b.panel.y + b.panel.h / 2)), `${tag}: brand panel at its box ${full.px(b.panel.x + 0.6, b.panel.y + b.panel.h / 2)}`);
      if (b.photo) assert(close(full.px(b.photo.x + b.photo.w * 0.15, b.photo.y + b.photo.h * 0.85), [0x7F, 0xA7, 0xC9]), `${tag}: photo at its box`);
      if (L.orient === 'l') assert(b.qr.x < b.name.x, `${tag}: QR on the left`);
    }
  }
});

test('card PNG: landscape with the punch mark off has no band; on, the band is there; the QR decodes', async () => {
  const s = { ...PNG_STUDENT };
  const want = `FAJR1|${s.id}|${s.name}`;
  for (const value of ['std-l', 'in4x3-l']) {
    const L = layoutOf(value);
    for (const punch of [false, true]) {
      const tag = `${value} punch=${punch}`;
      const blob = await renderStudentCard(s, { layout: value, punch, photo: true });
      const png = await readPng(blob, L.cardW);
      assertEqual(png.data, want, tag);
      assert(Math.abs((png.w / png.h) / (L.cardW / L.cardH) - 1) <= 0.005, `${tag}: ratio`);
      const corner = png.px(1.5, 3); // inside the band, outside the content
      assert(punch ? close(corner, [0xF3, 0xEE, 0xE4], 6) && !close(corner, [255, 255, 255], 6) : close(corner, [255, 255, 255], 2), `${tag}: ${corner}`);
      const b = badgeBoxes(value, { photo: true, halaqa: true, punch });
      if (!punch) assert(b.panel.y < 8 && navy(png.px(b.panel.x + 0.6, b.panel.y + b.panel.h / 2)), `${tag}: the content starts at the top`);
    }
  }
});

test('card PNG: the halaqa off (or none) draws no halaqa tag; the boxes without it, the QR decodes', async () => {
  const s = { ...PNG_STUDENT };
  const want = `FAJR1|${s.id}|${s.name}`;
  const TAG = [0xFC, 0xEF, 0xD2]; // the halaqa tag / pill background
  for (const value of ['std-l', 'in4x3-l', 'lg-p', 'custom:90x110']) {
    const L = layoutOf(value);
    for (const photo of [true, false]) {
      const tag = `${value} photo=${photo}`;
      const off = await readPng(await renderStudentCard(s, { layout: value, photo, showHalaqa: false }), L.cardW);
      const on = await readPng(await renderStudentCard(s, { layout: value, photo, showHalaqa: true }), L.cardW);
      assertEqual(off.data, want, tag);
      assert(Math.abs((off.w / off.h) / (L.cardW / L.cardH) - 1) <= 0.005, `${tag}: ratio`);
      const bOn = badgeBoxes(value, { photo, halaqa: true, punch: true }), b = badgeBoxes(value, { photo, halaqa: false, punch: true });
      assert(on.count(TAG, [bOn.panel, bOn.photo]) > 50, `${tag}: halaqa on draws its tag (${on.count(TAG, [bOn.panel, bOn.photo])})`);
      assertEqual(off.count(TAG, [b.panel, b.photo]), 0, `${tag}: no halaqa tag`); // (the app mark and the photo frame's edge have cream too)
      assertEqual(b.halaqa, null, tag);
    }
  }
  // a student without a halaqa: the same as the option off
  const none = await readPng(await renderStudentCard({ ...s, halaqa: '' }, { layout: 'lg-p', photo: true }), 84);
  const nb = badgeBoxes('lg-p', { photo: true, halaqa: false, punch: true });
  assertEqual(none.count(TAG, [nb.panel, nb.photo]), 0, 'no halaqa: no tag');
});

// ---------- the size picker ----------

const pressed = (el) => el?.getAttribute('aria-pressed') === 'true';
const shown = (el) => !!el && !el.closest('[hidden]');
async function settle(root) {
  for (let i = 0; i < 100 && root.querySelector('.card-sheets[aria-busy]'); i++) await tick(10);
  await tick(60); // the settings write
}
function typeIn(input, value, commit = true) {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  if (commit) input.dispatchEvent(new Event('change', { bubbles: true }));
}
/** The stored settings row as it is in IndexedDB (not through getSettings). */
function rawSettings(dbName) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(dbName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const q = db.transaction('settings').objectStore('settings').get('app');
      q.onsuccess = () => { db.close(); resolve(q.result); };
      q.onerror = () => reject(q.error);
    };
  });
}

test('size picker: a fresh install shows the recommended standard size first, portrait, «مقاسات أخرى» collapsed', async () => {
  await withDb(async (root) => {
    await seed(3);
    await view(root);
    const page = root.querySelector('.cards-page');
    assertEqual(page.dataset.layout, 'std-p', 'mirrored value');
    const first = root.querySelector('[data-size]');
    assertEqual(first.dataset.size, 'std', 'the recommended size comes first');
    assert(first.textContent.includes('قياسية (بطاقة بنكية)'), first.textContent);
    assert(first.textContent.includes('مُوصى به'), 'recommended tag');
    assert(first.textContent.includes('١٠ في الصفحة'), `count: ${first.textContent}`);
    assert(first.textContent.includes('٥٤×٨٥٫٦ مم'), `size: ${first.textContent}`);
    assert(pressed(first), 'selected');
    assert(pressed(root.querySelector('[data-orient="p"]')) && !pressed(root.querySelector('[data-orient="l"]')), 'portrait');
    assert(shown(root.querySelector('[data-orient="l"]')), 'orientation shown for a preset');
    const more = root.querySelector('[data-sizes-more]');
    assertEqual(more.getAttribute('aria-expanded'), 'false', 'collapsed');
    for (const k of ['md', 'lg', 'in4x3', 'wide', 'stickers', 'custom']) assert(!shown(root.querySelector(`[data-size="${k}"]`)), `${k} hidden while collapsed`);
    assert(!shown(root.querySelector('[data-custom-w]')), 'custom fields hidden');
    // every choice labelled, every input labelled
    more.click();
    assertEqual(more.getAttribute('aria-expanded'), 'true', 'expanded');
    assertEqual([...root.querySelectorAll('[data-size]')].map((b) => b.dataset.size), ['std', 'md', 'lg', 'in4x3', 'wide', 'stickers', 'custom']);
    assert(root.querySelector('[data-size="md"]').textContent.includes('٧٠×١٠٠ مم') && root.querySelector('[data-size="md"]').textContent.includes('٨ في الصفحة'), 'md size + count');
    assert(root.querySelector('[data-size="stickers"]').textContent.includes('٢٠ في الصفحة'), 'stickers count');
  });
});

test('size picker: choosing «كبيرة» then «أفقي» saves lg-l and redraws the sheets', async () => {
  await withDb(async (root) => {
    await seed(5);
    await view(root);
    root.querySelector('[data-sizes-more]').click();
    root.querySelector('[data-size="lg"]').click();
    await settle(root);
    assertEqual((await repo.getSettings()).cardLayout, 'lg-p');
    assert(pressed(root.querySelector('[data-size="lg"]')) && !pressed(root.querySelector('[data-size="std"]')), 'lg selected');
    assert(root.querySelector('[data-size="lg"]').textContent.includes('٤ في الصفحة'), 'lg count');
    root.querySelector('[data-orient="l"]').click();
    await settle(root);
    assertEqual((await repo.getSettings()).cardLayout, 'lg-l');
    assertEqual(root.querySelector('.cards-page').dataset.layout, 'lg-l');
    assert(root.querySelector('.card-sheet.layout-lg-l'), 'sheet redrawn');
    assert(pressed(root.querySelector('[data-orient="l"]')), 'landscape pressed');
    assert(root.querySelector('[data-size="lg"]').textContent.includes('١٠٤×٨٤ مم'), `landscape size shown: ${root.querySelector('[data-size="lg"]').textContent}`);
    // back to the recommended size: the orientation stays
    root.querySelector('[data-size="std"]').click();
    await settle(root);
    assertEqual((await repo.getSettings()).cardLayout, 'std-l');
    // reopened: «مقاسات أخرى» opens by itself when the saved size is in it
    await repo.saveSettings({ cardLayout: 'in4x3-p' });
    await view(root);
    assertEqual(root.querySelector('[data-sizes-more]').getAttribute('aria-expanded'), 'true', 'open on a size from the list');
    assert(pressed(root.querySelector('[data-size="in4x3"]')), 'in4x3 selected');
  });
});

test('size picker: stickers hide the orientation and the badge options; every badge size shows them', async () => {
  await withDb(async (root) => {
    await seed(3);
    await view(root);
    const rows = () => ['[data-card-punch]', '[data-card-halaqa]', '[data-card-back]'].map((s) => shown(root.querySelector(s)));
    assertEqual(rows(), [true, true, true], 'std-p');
    root.querySelector('[data-sizes-more]').click();
    root.querySelector('[data-size="stickers"]').click();
    await settle(root);
    assertEqual((await repo.getSettings()).cardLayout, 'stickers');
    assertEqual(rows(), [false, false, false], 'stickers');
    assert(!shown(root.querySelector('[data-orient="p"]')), 'no orientation for stickers');
    root.querySelector('[data-size="wide"]').click();
    await settle(root);
    assertEqual((await repo.getSettings()).cardLayout, 'wide-p');
    assertEqual(rows(), [true, true, true], 'wide-p');
    for (const v of ['md-l', 'custom:90x110']) {
      await repo.saveSettings({ cardLayout: v });
      await view(root);
      assertEqual(rows(), [true, true, true], v);
    }
  });
});

test('size picker: a custom size — refused keeps the previous layout, accepted saves the printed size', async () => {
  await withDb(async (root) => {
    await seed(5);
    await view(root);
    root.querySelector('[data-sizes-more]').click();
    root.querySelector('[data-size="custom"]').click();
    await settle(root);
    const w = root.querySelector('[data-custom-w]'), hIn = root.querySelector('[data-custom-h]');
    const result = root.querySelector('[data-custom-result]');
    assert(shown(w) && shown(hIn), 'fields shown');
    assertEqual(w.getAttribute('inputmode'), 'decimal');
    assert(w.labels?.[0]?.textContent.includes('العرض') && hIn.labels?.[0]?.textContent.includes('الارتفاع'), 'labelled');
    assert(root.querySelector('.cards-custom').textContent.includes('قِس فتحة الغلاف من الداخل بالمسطرة'), 'hint');
    assert(!shown(root.querySelector('[data-orient="p"]')), 'no orientation for custom');
    assertEqual((await repo.getSettings()).cardLayout, 'std-p', 'nothing saved before a size is given');
    typeIn(w, '50', false); typeIn(hIn, '60', false);
    assertEqual(result.textContent, 'المقاس صغير جداً على محتوى البطاقة — تُطبع البطاقات الآن بمقاس قياسية (بطاقة بنكية) ٥٤×٨٥٫٦ مم', 'live refusal, with what prints meanwhile');
    w.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(root);
    assertEqual((await repo.getSettings()).cardLayout, 'std-p', 'refused: previous layout kept');
    assertEqual(root.querySelector('.cards-page').dataset.layout, 'std-p');
    typeIn(w, '300');
    assertEqual(result.textContent, 'المقاس أكبر من أن يُطبع على ورقة A4 — تُطبع البطاقات الآن بمقاس قياسية (بطاقة بنكية) ٥٤×٨٥٫٦ مم');
    // Arabic-Indic digits are fine
    typeIn(w, '٩٢', false); typeIn(hIn, '١١٢', false);
    assertEqual(result.textContent, 'تُطبع ٩٠×١١٠ مم، ٤ في الصفحة', 'live result');
    hIn.dispatchEvent(new Event('change', { bubbles: true }));
    await settle(root);
    assertEqual((await repo.getSettings()).cardLayout, 'custom:90x110');
    assertEqual(root.querySelector('.cards-page').dataset.layout, 'custom:90x110');
    assert(root.querySelector('.card-sheet.layout-custom\\:90x110'), 'redrawn');
    typeIn(w, '92.5');
    await settle(root);
    assertEqual((await repo.getSettings()).cardLayout, 'custom:90.5x110', 'decimal');
    typeIn(w, '٩٢٫٥'); // the Arabic decimal separator
    await settle(root);
    assertEqual((await repo.getSettings()).cardLayout, 'custom:90.5x110');
    // reopened: custom selected, the fields hold the inside size (printed + 2)
    await view(root);
    assert(pressed(root.querySelector('[data-size="custom"]')), 'custom selected');
    assertEqual(root.querySelector('[data-sizes-more]').getAttribute('aria-expanded'), 'true');
    assertEqual([root.querySelector('[data-custom-w]').value, root.querySelector('[data-custom-h]').value], ['92.5', '112']);
    assertEqual(root.querySelector('[data-custom-result]').textContent, 'تُطبع ٩٠٫٥×١١٠ مم، ٤ في الصفحة');
  });
});

test('settings: a stored cr80 opens as std-l with the punch mark off, saved once', async () => {
  await withDb(async (root, name) => {
    await seed(2);
    await repo.saveSettings({ cardLayout: 'cr80', cardPunchMark: true });
    assertEqual((await rawSettings(name)).cardLayout, 'cr80', 'stored legacy value');
    const s = await repo.getSettings();
    assertEqual([s.cardLayout, s.cardPunchMark], ['std-l', false]);
    const raw = await rawSettings(name);
    assertEqual([raw.cardLayout, raw.cardPunchMark], ['std-l', false], 'the patch is saved');
    // once: turning the punch mark back on stays on
    await repo.saveSettings({ cardPunchMark: true });
    assertEqual((await repo.getSettings()).cardPunchMark, true, 'runs only once');
    await repo.saveSettings({ cardLayout: 'cr80', cardPunchMark: true });
    await view(root);
    assertEqual(root.querySelector('.cards-page').dataset.layout, 'std-l');
    assert(pressed(root.querySelector('[data-size="std"]')) && pressed(root.querySelector('[data-orient="l"]')), 'picker shows std-l');
    assertEqual(root.querySelector('[data-card-punch]').checked, false, 'punch off');
    // the other legacy values
    for (const [old, to, punch] of [['8', 'wide-l', false], ['badge', 'std-p', true], ['badge-lg', 'md-p', true]]) {
      await repo.saveSettings({ cardLayout: old, cardPunchMark: true });
      const t = await repo.getSettings();
      assertEqual([t.cardLayout, t.cardPunchMark], [to, punch], old);
      assertEqual((await rawSettings(name)).cardLayout, to, `${old} saved`);
    }
  });
});

test('settings: a fresh install reads std-p; new values are not touched', async () => {
  await withDb(async (root, name) => {
    assertEqual((await repo.getSettings()).cardLayout, 'std-p');
    await repo.saveSettings({ cardLayout: 'lg-l', cardPunchMark: true });
    const s = await repo.getSettings();
    assertEqual([s.cardLayout, s.cardPunchMark], ['lg-l', true]);
    assertEqual((await rawSettings(name)).cardLayout, 'lg-l');
  });
});

test('size picker: a pending or refused custom size says which size prints meanwhile', async () => {
  await withDb(async (root) => {
    await seed(3);
    await repo.saveSettings({ cardLayout: 'lg-l' });
    await view(root);
    root.querySelector('[data-size="custom"]').click();
    await settle(root);
    const result = root.querySelector('[data-custom-result]');
    const w = root.querySelector('[data-custom-w]'), hIn = root.querySelector('[data-custom-h]');
    assertEqual(document.activeElement, w, 'empty: the width field gets the focus');
    assertEqual(result.textContent, 'اكتب مقاس الغلاف — تُطبع البطاقات الآن بمقاس كبيرة ٩×١١ سم ١٠٤×٨٤ مم', 'pending');
    assert(shown(result), 'shown');
    typeIn(w, '50'); typeIn(hIn, '60');
    await settle(root);
    assertEqual(result.textContent, 'المقاس صغير جداً على محتوى البطاقة — تُطبع البطاقات الآن بمقاس كبيرة ٩×١١ سم ١٠٤×٨٤ مم', 'refused');
    assertEqual((await repo.getSettings()).cardLayout, 'lg-l');
    typeIn(w, '92'); typeIn(hIn, '112');
    await settle(root);
    assertEqual(result.textContent, 'تُطبع ٩٠×١١٠ مم، ٤ في الصفحة', 'accepted: no note');
    typeIn(w, '40');
    await settle(root);
    assertEqual(result.textContent, 'المقاس صغير جداً على محتوى البطاقة — تُطبع البطاقات الآن بالمقاس المخصص ٩٠×١١٠ مم', 'refused after an accepted one');
    // with sizes in the fields, choosing custom again does not grab the focus (no keyboard on a phone)
    root.querySelector('[data-size="std"]').click();
    await settle(root);
    w.blur();
    typeIn(w, '92');
    root.querySelector('[data-size="custom"]').click();
    await settle(root);
    assert(document.activeElement !== w, 'filled: no focus');
    assertEqual((await repo.getSettings()).cardLayout, 'custom:90x110', 'the fields\' accepted size applies');
  });
});

test('size picker: the orientation sits under the chosen size and names it when it is in «مقاسات أخرى»', async () => {
  await withDb(async (root) => {
    await seed(3);
    await view(root);
    const orient = () => root.querySelector('[data-orient="l"]');
    const label = () => root.querySelector('.cards-orient-label');
    assert(!orient().closest('.cards-sizes-list') && root.querySelector('[data-size="std"]').nextElementSibling.contains(orient()), 'under the recommended size');
    assert(!shown(label()), 'no label for the recommended size');
    root.querySelector('[data-sizes-more]').click();
    root.querySelector('[data-size="lg"]').click();
    await settle(root);
    assert(orient().closest('.cards-sizes-list') && shown(orient()), 'in the «مقاسات أخرى» grid');
    assertEqual(label().textContent, 'اتجاه كبيرة ٩×١١ سم');
    assert(shown(label()), 'label shown');
    orient().click();
    await settle(root);
    assertEqual((await repo.getSettings()).cardLayout, 'lg-l');
    root.querySelector('[data-size="std"]').click();
    await settle(root);
    assert(!orient().closest('.cards-sizes-list'), 'back under the recommended size');
    assertEqual((await repo.getSettings()).cardLayout, 'std-l');
  });
});

// ---------- the portal line on the card back (sync on) ----------

const syncState = (server = DEFAULT_SYNC_SERVER, role = 'main') => ({ server, group: 'g1', deviceId: 'd1', token: 't', role, deviceName: 'جوال',
  dataKey: new Uint8Array(32).fill(9), lastSeq: 0, lastPushAt: null, lastPullAt: null, lastError: null, sessionPulledAfter: 0 });

/** Every badge size in both orientations and the smallest and largest custom sizes. */
const BACK_VALUES = [...PRESET_VALUES.filter((v) => v !== 'stickers'), 'custom:90x110', 'custom:67x43', 'custom:43x67', 'custom:43x43', 'custom:188x268']
  .filter((v) => layoutOf(v).key === v);

test('card back portal text sizes: one line at the largest size when roomy; two lines before the floor when narrow', () => {
  const url = 'abdalrahman-alhamod.github.io/fajr-men/parent';
  const roomy = portalTextSizes({ w: 90, h: 9.5 }, url);
  assertEqual([roomy.lineLines, roomy.urlLines], [1, 1], JSON.stringify(roomy));
  assert(roomy.line >= 2.8 && roomy.url >= 2.2, JSON.stringify(roomy));
  const narrow = portalTextSizes({ w: 37, h: 9.5 }, url);
  assert(narrow.url >= 1.7 && narrow.urlLines <= 2 && narrow.lineLines === 1, JSON.stringify(narrow));
  const side = portalTextSizes({ w: 24, h: 26 }, url);
  assert(side.lineLines === 2 && side.line >= 2.4 && side.urlLines <= 2 && side.url >= 1.7, `a tall narrow box wraps the line rather than shrink it: ${JSON.stringify(side)}`);
});

test('card back portal text: the live site\'s link and a long self-hosted one fit every back size, both arrangements, punch on and off', () => {
  const urls = ['abdalrahman-alhamod.github.io/fajr-men/parent', 'fajr-attendance.my-mosque-website.example.org/parent'];
  for (const value of BACK_VALUES) for (const punch of [true, false]) for (const qr of [true, false]) {
    const B = backLayout(value, { qr, portal: true, punch });
    for (const url of urls) {
      const f = portalTextSizes(B.portal, url);
      assert(f.fits, `${value} punch=${punch} qr=${qr} ${B.arr}: ${url} does not fit ${JSON.stringify(B.portal)}`);
      assert(f.url >= 1.7 && f.line >= 2, `${value}: sizes ${JSON.stringify(f)}`);
    }
  }
});

test('card back (final design): the logo and the mosque name in the header, one mosque QR, the contact number; at every size and orientation nothing overlaps, overflows or leaves the bleed-safe area, long names whole', async () => {
  await withDb(async (root) => {
    await seed(2);
    await repo.setSyncState(syncState());
    await repo.saveSettings({ socialLinks: SOCIAL, countryCode: '966', cardBack: true, mosqueName: 'جامع الإمام محمد بن عبدالوهاب بالرياض' });
    for (const punch of [true, false]) for (const qrChoice of ['', 'none']) {
      await repo.saveSettings({ cardPunchMark: punch, cardBackMosque: qrChoice !== 'none' });
      for (const value of BACK_VALUES) {
        const tag = `${value} punch=${punch} qr=${qrChoice || 'on'}`;
        await repo.saveSettings({ cardLayout: value });
        await view(root);
        const L = layoutOf(value);
        const sheet = root.querySelector('.card-sheet.is-back');
        assert(sheet, `${tag}: back sheet`);
        const cards = [...sheet.querySelectorAll('.qr-back')];
        assertEqual(cards.length, Math.min(2, perPage(value)), `${tag}: a back per card on the first sheet`);
        const back = cards[0];
        assert(!back.dataset.id, `${tag}: the back is the same for every student`);
        if (cards[1]) assertEqual(back.outerHTML.replace(/style="[^"]*"/, ''), cards[1].outerHTML.replace(/style="[^"]*"/, ''), `${tag}: one design`);
        const px = back.offsetWidth / L.cardW;
        const own = (el) => ({ x: el.offsetLeft / px, y: el.offsetTop / px, w: el.offsetWidth / px, h: el.offsetHeight / px });
        const safe = { x: L.safeMm, y: punch ? 8 : L.safeMm, w: L.cardW - 2 * L.safeMm, h: L.cardH - L.safeMm - (punch ? 8 : L.safeMm) };
        assertEqual(back.querySelector('.back-portal-line'), null, `${tag}: no portal line`);
        const block = back.querySelector('.back-portal');
        assert(block, `${tag}: the contact block`);
        const tel = block.querySelector('[data-back-phone]');
        assert(tel && tel.textContent.includes('0501234567') && !tel.textContent.includes('966'), `${tag}: the number without the country code (${tel?.textContent})`);
        const head = back.querySelector('.back-head');
        const parts = [block, head, back.querySelector('.back-qr'), back.querySelector('.back-label')].filter(Boolean);
        for (const el of parts) assert(inside(own(el), safe, 0.45), `${tag}: ${el.className} ${JSON.stringify(own(el))} inside the safe area ${JSON.stringify(safe)}`);
        for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
          const a = own(parts[i]), b = own(parts[j]);
          // touching is fine (the label sits right under its QR); whole CSS px round to ~0.3 mm
          const ow = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oh = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
          assert(!(ow > 0.35 && oh > 0.35), `${tag}: ${parts[i].className} and ${parts[j].className} overlap (${ow.toFixed(2)}×${oh.toFixed(2)} mm)`);
        }
        if (head) {
          // the header's pieces side by side, none over another, all inside it (the header's own frame: a slot may be turned)
          const pieces = [...head.children];
          const box = (el) => ({ l: el.offsetLeft, r: el.offsetLeft + el.offsetWidth, t: el.offsetTop, b: el.offsetTop + el.offsetHeight });
          for (const el of pieces) {
            const r = box(el);
            assert(r.l >= -1 && r.r <= head.clientWidth + 1 && r.t >= -1 && r.b <= head.clientHeight + 1, `${tag}: ${el.className} inside the header`);
          }
          for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) {
            const a = box(pieces[i]), b = box(pieces[j]);
            assert(Math.min(a.r, b.r) - Math.max(a.l, b.l) < 0.5, `${tag}: header pieces ${pieces[i].className} / ${pieces[j].className} overlap`);
          }
          const name = head.querySelector('.back-brand');
          assert(name.scrollHeight <= name.clientHeight + 1 && name.scrollWidth <= name.clientWidth + 1, `${tag}: the mosque name whole (${name.scrollWidth}×${name.scrollHeight} in ${name.clientWidth}×${name.clientHeight})`);
          assert(parseFloat(name.style.fontSize) >= 1.5, `${tag}: the name readable (${name.style.fontSize})`);
        }
        for (const el of [block, ...block.children, back.querySelector('.back-label')].filter(Boolean)) {
          assert(el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
            `${tag}: ${el.className} overflows (${el.scrollWidth}×${el.scrollHeight} in ${el.clientWidth}×${el.clientHeight})`);
        }
        const qrs = back.querySelectorAll('.back-qr');
        assertEqual(qrs.length, qrChoice === 'none' ? 0 : 1, `${tag}: at most one QR`);
        if (qrs.length) assert(own(qrs[0]).w >= 15 - 0.05, `${tag}: QR ${own(qrs[0]).w.toFixed(1)} mm`);
      }
    }
  });
});

test('card back with sync: the option says what prints; printed from a local address it warns; no parent QR option is left', async () => {
  await withDb(async (root) => {
    await seed(3);
    await repo.setSyncState(syncState());
    await repo.saveSettings({ socialLinks: null, cardBack: true, cardLayout: 'std-p' });
    await view(root);
    assertEqual(root.querySelector('[data-card-parent]'), null, 'no parent QR option');
    const input = root.querySelector('[data-card-back]');
    assert(!input.disabled && input.checked, 'sync alone gives the back something to print');
    assert(input.closest('label').textContent.includes('صفحة المسجد'), 'the hint names the mosque page QR');
    assertEqual(root.querySelectorAll('.card-sheet.is-back .qr-back').length, 3);
    assertEqual(root.querySelectorAll('.back-qr').length, 3, 'the mosque page QR without any link too');
    const note = root.querySelector('[data-portal-local]');
    assertEqual(note.hidden, location.protocol === 'https:', 'the local-address warning on http');
    assertEqual(note.textContent, PORTAL_LOCAL_NOTE);
    // without sync: no portal line
    await repo.setSyncState(null);
    await repo.saveSettings({ socialLinks: SOCIAL });
    await view(root);
    assertEqual(root.querySelectorAll('.back-portal-line').length, 0, 'no portal line');
    assertEqual(root.querySelectorAll('.card-sheet.is-back .back-qr').length, 3, 'the mosque QR still prints');
  });
});
