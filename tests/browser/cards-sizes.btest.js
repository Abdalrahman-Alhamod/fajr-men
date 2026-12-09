// Printed sheets in every size and orientation: packed slots (some turned), matching backs, punch on/off.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { render as renderCards, qrCard, backLayout, parentTextSizes, localAddress, PARENT_LOCAL_NOTE } from '../../js/views/cards.js';
import { layoutOf, cardSlots, perPage, badgeBoxes, badgeBrandBox, PRESET_VALUES } from '../../js/core/card-layouts.js';
import { renderStudentCard } from '../../js/ui/card-export.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { closeAllModals } from '../../js/ui/dom.js';
import { parentIds, parentUrl } from '../../js/core/parent.js';
import { DEFAULT_SYNC_SERVER } from '../../js/core/sync-code.js';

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
          // the back's QR codes stay readable (≥ 15 mm) and inside the card, and the phone bar too
          for (const q of bc[i].querySelectorAll('.back-qr')) {
            const qb = boxMm(q, gB);
            assert(Math.min(qb.w, qb.h) >= 15 - 0.05, `${value} back ${i}: QR ${qb.w.toFixed(1)} mm`);
            assert(inside(qb, back), `${value} back ${i}: QR clipped`);
          }
          const bar = bc[i].querySelector('.back-phone-bar');
          assert(bar && inside(boxMm(bar, gB), back), `${value} back ${i}: phone bar inside`);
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

test('backLayout: contact QR codes ≥ 15 mm on every size, both orientations, punch on and off', () => {
  const values = [...PRESET_VALUES.filter((v) => v !== 'stickers'), 'custom:90x110', 'custom:67x43', 'custom:43x67', 'custom:43x43', 'custom:188x268'];
  // every accepted small custom size too (the most compact backs, down to the last-resort one)
  for (let w = 43; w <= 70; w += 3) for (let h = 43; h <= 70; h += 3) if (layoutOf(`custom:${w}x${h}`).key === `custom:${w}x${h}`) values.push(`custom:${w}x${h}`);
  assert(values.length > 25, `small customs swept (${values.length})`);
  for (const value of values) {
    for (const punch of [true, false]) {
      for (const n of [1, 2, 3, 4]) {
        const r = backLayout(value, { count: n, punch, phone: true });
        assert(r.qr >= 15 - 1e-9, `${value} punch=${punch} n=${n}: QR ${r.qr}`);
        assert(r.grid.y >= (punch ? 8 : 0) && r.grid.y + r.grid.h <= (r.bar ? r.bar.y : layoutOf(value).cardH) + 1e-9, `${value} n=${n}: grid inside`);
        assert(r.count >= 1 && r.count <= n, `${value} n=${n}: count ${r.count}`);
        if (layoutOf(value).preset !== 'custom') assertEqual(r.count, n, `${value} punch=${punch}: all ${n} codes kept`);
      }
    }
  }
});

test('cards sizes: a back that holds fewer contact codes says so, and leaves the phone code out first', async () => {
  await withDb(async (root) => {
    await seed(2);
    await repo.saveSettings({ socialLinks: SOCIAL, cardBack: true, cardLayout: 'custom:67x43' });
    await view(root);
    const fits = backLayout('custom:67x43', { count: 4, punch: true, phone: true }).count;
    assert(fits < 4, `67x43 holds ${fits} of 4`);
    const note = root.querySelector('[data-back-note]');
    assert(note && !note.hidden, 'note shown');
    assertEqual(note.textContent, `هذا المقاس يتسع لـ ${['٠', '١', '٢', '٣'][fits]} من ٤ رموز تواصل`);
    const back = root.querySelector('.card-sheet.is-back .qr-back');
    assertEqual(back.querySelectorAll('.back-qr').length, fits, 'codes printed');
    assert(!back.querySelector('.back-phone'), 'the phone code goes first');
    assert(back.querySelector('.back-phone-num')?.textContent === '+966501234567', 'the number stays in its bar');
    // a size that holds every code: no note; the back off: no note
    await repo.saveSettings({ cardLayout: 'std-p' });
    await view(root);
    assert(root.querySelector('[data-back-note]').hidden, 'std-p: no note');
    assertEqual(root.querySelector('.card-sheet.is-back .qr-back').querySelectorAll('.back-qr').length, 4);
    await repo.saveSettings({ cardLayout: 'custom:67x43', cardBack: false });
    await view(root);
    assert(root.querySelector('[data-back-note]').hidden, 'back off: no note');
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

// ---------- the parent QR on the card back (sync on) ----------

const PKEY = new Uint8Array(32).fill(9);
const syncState = (server = DEFAULT_SYNC_SERVER, role = 'main') => ({ server, group: 'g1', deviceId: 'd1', token: 't', role, deviceName: 'جوال',
  dataKey: PKEY, lastSeq: 0, lastPushAt: null, lastPullAt: null, lastError: null, sessionPulledAfter: 0 });

/** Text of an inline QR SVG, read back with jsQR from a canvas (8 px a module). */
async function decodeSvg(svg) {
  const n = Number(svg.getAttribute('viewBox').split(' ')[2]);
  const px = n * 8;
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
  await img.decode();
  const c = document.createElement('canvas'); c.width = c.height = px;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, px, px);
  return jsQR(x.getImageData(0, 0, px, px).data, px, px)?.data ?? null;
}
const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

test('card back with sync: every back QR decodes to the parent page of the student whose front is opposite (full and partial sheets, turned slots)', async () => {
  await withDb(async (root) => {
    for (let i = 0; i < 17; i++) await repo.createStudent({ name: i % 4 ? `طالب رقم ${i + 1}` : `${LONG[i / 4 % LONG.length]} ${i}`, halaqa: i % 2 ? 'حلقة أبي بكر الصديق' : '' });
    // std-p / std-l: 10 + 7 (the partial sheet reaches a turned slot); lg-p: 4 × 4 + 1; md-p (all turned): 8 + 8 + 1
    const site = new URL('.', location.href).href;
    for (const [server, withS] of [[DEFAULT_SYNC_SERVER, false], ['https://sync.example/', true]]) {
      await repo.setSyncState(syncState(server));
      await repo.saveSettings({ socialLinks: SOCIAL, cardBack: true });
      const want = new Map();
      for (const s of await repo.listStudents()) {
        const { pid, pkey } = await parentIds(PKEY, s.id);
        want.set(s.id, parentUrl(site, pid, pkey, withS ? server : undefined));
      }
      for (const value of withS ? ['std-p'] : ['std-p', 'lg-p', 'std-l', 'md-p']) {
        await repo.saveSettings({ cardLayout: value });
        await view(root);
        const fronts = [...root.querySelectorAll('.card-sheet:not(.is-back)')];
        const backs = [...root.querySelectorAll('.card-sheet.is-back')];
        assertEqual(fronts.length, Math.ceil(17 / perPage(value)), `${value} sheets`);
        assertEqual(backs.length, fronts.length, `${value} back sheets`);
        const seen = new Set();
        for (let p = 0; p < fronts.length; p++) {
          const gF = sheetMm(fronts[p]), gB = sheetMm(backs[p]);
          const fc = [...fronts[p].querySelectorAll('.qr-card')], bc = [...backs[p].querySelectorAll('.qr-card')];
          assertEqual(bc.length, fc.length, `${value} page ${p}: one back per card`);
          for (const back of bc) {
            const bb = boxMm(back, gB), c = centre(bb);
            // the card on the front at the mirror of this back (long-edge flip: x mirrored)
            const front = fc.find((f) => { const fcen = centre(boxMm(f, gF)); return Math.abs(fcen.x - (210 - c.x)) < 0.5 && Math.abs(fcen.y - c.y) < 0.5; });
            assert(front, `${value} page ${p}: a front behind the back at ${JSON.stringify(c)}`);
            const fb = boxMm(front, gF);
            assert(Math.abs(fb.w - bb.w) < 0.5 && Math.abs(fb.h - bb.h) < 0.5, `${value}: same footprint`);
            assertEqual(back.style.transform, front.style.transform ? 'rotate(-90deg)' : '', `${value}: a turned front has a back turned the other way`);
            const id = front.dataset.id;
            assertEqual(back.dataset.id, id, `${value} page ${p}: the back is the front's student`);
            const svg = back.querySelector('.back-parent-qr svg');
            assert(svg, `${value} ${id}: parent QR`);
            assertEqual(await decodeSvg(svg), want.get(id), `${value} page ${p} ${id}: the decoded parent link`);
            seen.add(id);
            // sizes: the parent QR ≥ 20 mm, the contact codes ≥ 15 mm, all inside the card
            const pq = boxMm(back.querySelector('.back-parent-qr'), gB);
            assert(Math.min(pq.w, pq.h) >= 20 - 0.05, `${value}: parent QR ${pq.w.toFixed(1)} mm`);
            assert(inside(pq, bb), `${value}: parent QR inside the card`);
            for (const q of back.querySelectorAll('.back-qr')) {
              const qb = boxMm(q, gB);
              assert(Math.min(qb.w, qb.h) >= 15 - 0.05 && inside(qb, bb), `${value}: contact QR ${qb.w.toFixed(1)} mm`);
            }
            assertEqual(back.querySelector('.back-parent-caption').textContent, 'صفحة ولي الأمر');
            const hint = back.querySelector('.back-parent-hint'); // left out where it cannot fit at 1.8 mm
            if (hint) assertEqual(hint.textContent, 'امسحه بكاميرا الجوال لمتابعة حضور ابنك');
            const text = boxMm(back.querySelector('.back-parent-text'), gB);
            assert(inside(text, bb), `${value}: parent text inside the card`);
          }
        }
        assertEqual(seen.size, 17, `${value}: every student has exactly one back`);
      }
    }
  });
});

test('card back parent text sizes: the hint floor is 1.8 mm; below it the hint is dropped, the caption kept', () => {
  for (const shape of ['beside', 'below']) {
    const roomy = parentTextSizes({ x: 0, y: 0, w: 30, h: 14 }, shape);
    assert(roomy.hint >= 1.8 && roomy.cap >= 1.8, `${shape}: roomy ${JSON.stringify(roomy)}`);
    // Too narrow for the hint at 1.8 mm on its lines (and too short for a second line): no hint.
    const tight = parentTextSizes({ x: 0, y: 0, w: 15, h: 4.6 }, shape);
    assertEqual(tight.hint, null, `${shape}: tight ${JSON.stringify(tight)}`);
    assert(tight.cap >= 1.8, `${shape}: the caption stays`);
  }
});

test('card back parent text: caption and hint never below 1.8 mm; a hint that cannot fit is left out, the caption stays', async () => {
  await withDb(async (root) => {
    await repo.createStudent({ name: 'طالب' });
    await repo.setSyncState(syncState());
    const values = [...PRESET_VALUES.filter((v) => v !== 'stickers'), 'custom:43x43', 'custom:43x67', 'custom:67x43', 'custom:55x55', 'custom:70x70', 'custom:90x110'];
    const hinted = [];
    for (const social of [SOCIAL, {}]) {
      await repo.saveSettings({ socialLinks: social, cardBack: true });
      for (const value of values) {
        await repo.saveSettings({ cardLayout: value });
        await view(root);
        const back = root.querySelector('.card-sheet.is-back .qr-card');
        const cap = back.querySelector('.back-parent-caption');
        assertEqual(cap?.textContent, 'صفحة ولي الأمر', `${value}: caption`);
        assert(parseFloat(cap.style.fontSize) >= 1.8 - 1e-9, `${value}: caption ${cap.style.fontSize}`);
        const hint = back.querySelector('.back-parent-hint');
        if (hint) {
          hinted.push(value);
          assert(parseFloat(hint.style.fontSize) >= 1.8 - 1e-9, `${value}: hint ${hint.style.fontSize}`);
          const box = back.querySelector('.back-parent-text');
          assert(box.scrollHeight <= box.clientHeight + 1, `${value}: the hint fits its box (${box.scrollHeight} > ${box.clientHeight})`);
        }
      }
    }
    assert(hinted.includes('lg-p'), `the larger cards keep the hint: ${hinted.join(' ')}`);
  });
});

test('card back setting: hidden and never printed without sync; with sync on by default, off removes the parent QR; a back with only the parent QR', async () => {
  await withDb(async (root) => {
    await seed(3);
    const row = () => root.querySelector('[data-card-parent]').closest('label');
    // no sync: hidden, no parent QR even when the stored value is on
    await repo.saveSettings({ socialLinks: SOCIAL, cardBack: true, cardParentQr: true, cardLayout: 'std-p' });
    await view(root);
    assert(row().hidden, 'hidden without sync');
    assertEqual(root.querySelectorAll('.back-parent-qr').length, 0, 'no parent QR without sync');
    assertEqual(root.querySelectorAll('.card-sheet.is-back .qr-back').length, 3, 'the contact back still prints');
    // sync on: shown, on by default (a fresh install has no stored value)
    await repo.setSyncState(syncState());
    assertEqual((await repo.getSettings()).cardParentQr, true, 'default on');
    await view(root);
    assert(!row().hidden, 'shown with sync');
    assert(root.querySelector('[data-card-parent]').checked, 'on');
    assertEqual(root.querySelectorAll('.card-sheet.is-back .back-parent-qr').length, 3, 'a parent QR on every back');
    // off: the contact backs as before (device-local: saved)
    root.querySelector('[data-card-parent]').click();
    for (let i = 0; i < 100 && root.querySelector('.card-sheets[aria-busy]'); i++) await tick(10);
    await tick(30);
    assertEqual((await repo.getSettings()).cardParentQr, false, 'saved');
    assertEqual(root.querySelectorAll('.back-parent-qr').length, 0, 'off: no parent QR');
    assertEqual(root.querySelectorAll('.card-sheet.is-back .back-qr').length, 12, 'off: the four contact codes');
    // no contact links: the back still prints with the parent QR alone; without sync the switch is disabled
    await repo.saveSettings({ socialLinks: null, cardParentQr: true });
    await view(root);
    const backInput = root.querySelector('[data-card-back]');
    assert(!backInput.disabled && backInput.checked, 'the back can print with the parent QR alone');
    assertEqual(root.querySelectorAll('.card-sheet.is-back .back-parent-qr').length, 3, 'parent-only backs');
    assertEqual(root.querySelectorAll('.card-sheet.is-back .back-qr, .card-sheet.is-back .back-grid').length, 0, 'no contact grid');
    assert(root.querySelector('[data-counts]').textContent.includes('صفحتان'), 'front and back pages counted');
    // a scanner device may print cards: the option is there too
    await repo.setSyncState(syncState(DEFAULT_SYNC_SERVER, 'scanner'));
    await view(root);
    assert(!row().hidden, 'scanner: shown');
    assertEqual(root.querySelectorAll('.card-sheet.is-back .back-parent-qr').length, 3, 'scanner: printed');
    await repo.setSyncState(null);
    await view(root);
    assert(row().hidden, 'sync left: hidden');
    assert(root.querySelector('[data-card-back]').disabled, 'nothing to print on the back');
    assertEqual(root.querySelectorAll('.card-sheet.is-back').length, 0, 'no back pages');
  });
});

test('cards page from a local http address: a warning while the parent QR prints, none otherwise', async () => {
  assertEqual(PARENT_LOCAL_NOTE, 'تنبيه: هذه النسخة تعمل من عنوان محلي، ورمز ولي الأمر المطبوع منها لن يعمل خارج هذه الشبكة — اطبع من التطبيق المثبّت.');
  assertEqual(localAddress({ protocol: 'https:' }), false, 'the installed https app');
  assertEqual(localAddress({ protocol: 'http:' }), true, 'a local copy');
  assertEqual(location.protocol, 'http:', 'the runner itself is served over http');
  await withDb(async (root) => {
    await seed(2);
    const note = () => root.querySelector('[data-parent-local]');
    await repo.saveSettings({ socialLinks: SOCIAL, cardBack: true, cardParentQr: true, cardLayout: 'std-p' });
    await view(root);
    assert(note() && note().hidden, 'no sync: no parent QR, no warning');
    await repo.setSyncState(syncState());
    await view(root);
    assert(!note().hidden, 'the parent QR prints: warned');
    assertEqual(note().textContent, PARENT_LOCAL_NOTE);
    root.querySelector('[data-card-parent]').click();
    for (let i = 0; i < 100 && root.querySelector('.card-sheets[aria-busy]'); i++) await tick(10);
    assert(note().hidden, 'parent QR off: no warning');
    await repo.saveSettings({ cardParentQr: true, cardBack: false });
    await view(root);
    assert(note().hidden, 'back off: no warning');
  });
});

test('card back with sync: a small size keeps the parent QR and says how many contact codes fit', async () => {
  await withDb(async (root) => {
    await seed(2);
    await repo.setSyncState(syncState());
    await repo.saveSettings({ socialLinks: SOCIAL, cardBack: true, cardLayout: 'custom:67x43' });
    await view(root);
    const fits = backLayout('custom:67x43', { count: 4, punch: true, phone: true, parent: true }).count;
    assertEqual(fits, 0, '67 × 43 with the band: the parent QR alone');
    const note = root.querySelector('[data-back-note]');
    assert(!note.hidden, 'note shown');
    assertEqual(note.textContent, 'هذا المقاس يتسع لـ ٠ من ٤ رموز تواصل');
    const back = root.querySelector('.card-sheet.is-back .qr-back');
    assert(back.querySelector('.back-parent-qr svg'), 'the parent QR stays');
    assertEqual(back.querySelectorAll('.back-qr').length, 0, 'no contact code');
    assertEqual(back.querySelector('.back-phone-num')?.textContent, '+966501234567', 'the number stays in its bar');
  });
});
