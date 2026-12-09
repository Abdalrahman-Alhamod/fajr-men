// Printed sheets in every size and orientation: packed slots (some turned), matching backs, punch on/off.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { render as renderCards, qrCard, backLayout } from '../../js/views/cards.js';
import { layoutOf, cardSlots, perPage, badgeBoxes, badgeBrandBox, PRESET_VALUES } from '../../js/core/card-layouts.js';
import { renderStudentCard } from '../../js/ui/card-export.js';
import { takeCleanups } from '../../js/ui/shell.js';
import { closeAllModals } from '../../js/ui/dom.js';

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
  try { await fn(root); } finally {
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
