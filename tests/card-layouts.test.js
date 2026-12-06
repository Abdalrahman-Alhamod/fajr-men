import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAYOUTS, LAYOUT_KEYS, PAGE_MM, layoutOf, sheetCount, cardSlots, cropMarks, qrSymbolMm, MIN_QR_MM, MIN_MARGIN_MM,
  DEFAULT_LAYOUT, badgeBoxes, symbolMmInBox, BADGE_BAND_MM } from '../js/core/card-layouts.js';

test('five layouts with the agreed physical sizes; the standard badge is the default', () => {
  assert.deepEqual(LAYOUT_KEYS, ['badge', 'badge-lg', '8', 'cr80', 'stickers']);
  assert.equal(DEFAULT_LAYOUT, 'badge');
  assert.deepEqual([LAYOUTS.badge.cols, LAYOUTS.badge.rows, LAYOUTS.badge.cardW, LAYOUTS.badge.cardH], [3, 3, 54, 85.6]);
  assert.deepEqual([LAYOUTS['badge-lg'].cols, LAYOUTS['badge-lg'].rows, LAYOUTS['badge-lg'].cardW, LAYOUTS['badge-lg'].cardH], [2, 2, 70, 100]);
  assert.equal(LAYOUTS.badge.title, 'بطاقة تعليق — قياسية');
  assert.equal(LAYOUTS['badge-lg'].title, 'بطاقة تعليق — كبيرة');
  assert.deepEqual([LAYOUTS['8'].cols, LAYOUTS['8'].rows, LAYOUTS['8'].cardW, LAYOUTS['8'].cardH], [2, 4, 95, 69]);
  assert.deepEqual([LAYOUTS.cr80.cols, LAYOUTS.cr80.rows, LAYOUTS.cr80.cardW, LAYOUTS.cr80.cardH], [2, 5, 85.6, 54]);
  assert.equal(LAYOUTS.stickers.cols * LAYOUTS.stickers.rows, 20);
  assert.deepEqual(PAGE_MM, { w: 210, h: 297 });
  for (const k of ['8', 'cr80', 'stickers']) assert.ok(LAYOUTS[k].title.startsWith('A4 — '), k);
});

test('layoutOf falls back to the standard badge', () => {
  assert.equal(layoutOf('cr80').key, 'cr80');
  assert.equal(layoutOf('8').key, '8');
  assert.equal(layoutOf('nope').key, 'badge');
  assert.equal(layoutOf(undefined).key, 'badge');
});

test('sheetCount = ceil(n / perPage), single = 1', () => {
  assert.equal(sheetCount(0, '8'), 0);
  assert.equal(sheetCount(25, '8'), 4);
  assert.equal(sheetCount(25, 'cr80'), 3);
  assert.equal(sheetCount(25, 'stickers'), 2);
  assert.equal(sheetCount(25, 'badge'), 3);
  assert.equal(sheetCount(9, 'badge'), 1);
  assert.equal(sheetCount(25, 'badge-lg'), 7);
  assert.equal(sheetCount(300, '8'), 38);
  assert.equal(sheetCount(1, 'stickers', { single: true }), 1);
});

test('every slot lies on the A4 page with ≥ the printer-safe margin and slots never overlap', () => {
  for (const k of LAYOUT_KEYS) {
    const L = LAYOUTS[k];
    for (const single of [false, true]) {
      const slots = cardSlots(k, { single });
      assert.equal(slots.length, single ? 1 : L.cols * L.rows);
      for (const s of slots) {
        assert.ok(s.x >= MIN_MARGIN_MM - 1e-9 && s.y >= MIN_MARGIN_MM - 1e-9, `${k} slot inside margin`);
        assert.ok(s.x + s.w <= PAGE_MM.w - MIN_MARGIN_MM + 1e-9 && s.y + s.h <= PAGE_MM.h - MIN_MARGIN_MM + 1e-9, `${k} slot inside page`);
      }
      for (let i = 0; i < slots.length; i++) for (let j = i + 1; j < slots.length; j++) {
        const a = slots[i], b = slots[j];
        const overlap = a.x < b.x + b.w - 1e-9 && b.x < a.x + a.w - 1e-9 && a.y < b.y + b.h - 1e-9 && b.y < a.y + a.h - 1e-9;
        assert.ok(!overlap, `${k}: slots ${i} and ${j} overlap`);
      }
    }
  }
});

test('RTL order: the first card is top-right, then leftwards, then the next row', () => {
  const s = cardSlots('8');
  assert.ok(s[0].x > s[1].x && s[0].y === s[1].y);
  assert.ok(s[2].y > s[0].y && s[2].x === s[0].x);
});

test('single card is centred on the sheet', () => {
  for (const k of LAYOUT_KEYS) {
    const [s] = cardSlots(k, { single: true });
    assert.ok(Math.abs(s.x + s.w / 2 - 105) < 1e-9 && Math.abs(s.y + s.h / 2 - 148.5) < 1e-9, k);
  }
});

test('printed QR symbol ≥ 25 mm in every layout, up to QR version 10 (long names)', () => {
  assert.equal(MIN_QR_MM, 25);
  for (const k of LAYOUT_KEYS) {
    const L = LAYOUTS[k];
    for (let v = L.minQrVersion || 1; v <= 10; v++) {
      const modules = 17 + 4 * v;
      assert.ok(qrSymbolMm(L, modules) >= MIN_QR_MM, `${k} v${v}: ${qrSymbolMm(L, modules)} mm`);
    }
    assert.ok(L.qrMm < L.cardW - 2 * L.safeMm && L.qrMm < L.cardH - 2 * L.safeMm, `${k}: QR box fits inside the cut-safe area`);
  }
});

test('crop marks stay in the page margins (never over a card)', () => {
  for (const k of LAYOUT_KEYS) {
    for (const single of [false, true]) {
      const slots = cardSlots(k, { single });
      const marks = cropMarks(k, { single });
      assert.ok(marks.length >= 8, `${k} has marks`);
      for (const m of marks) {
        for (const [x, y] of [[m.x1, m.y1], [m.x2, m.y2]]) {
          assert.ok(x >= 0 && x <= 210 && y >= 0 && y <= 297, `${k} mark on page`);
        }
        const mx = (m.x1 + m.x2) / 2, my = (m.y1 + m.y2) / 2;
        assert.ok(!slots.some((s) => mx > s.x + 0.01 && mx < s.x + s.w - 0.01 && my > s.y + 0.01 && my < s.y + s.h - 0.01), `${k}: mark inside a card`);
      }
    }
  }
});

test('a partly filled sheet only marks the rows in use', () => {
  const full = cropMarks('8');
  const one = cropMarks('8', { count: 1 });
  assert.ok(one.length < full.length);
  const maxY = Math.max(...one.map((m) => Math.max(m.y1, m.y2)));
  const [s] = cardSlots('8');
  assert.ok(maxY <= s.y + s.h + 1.5 + 5 + 1e-9, 'no marks below the first row');
  assert.deepEqual(cropMarks('8', { count: 8 }), full);
});

const inside = (b, W, H) => b.x >= -1e-9 && b.y >= -1e-9 && b.x + b.w <= W + 1e-9 && b.y + b.h <= H + 1e-9;
const overlaps = (a, b) => a.x < b.x + b.w - 1e-9 && b.x < a.x + a.w - 1e-9 && a.y < b.y + b.h - 1e-9 && b.y < a.y + a.h - 1e-9;

test('badges: standard 9 per A4 sheet and large 4 per sheet, both with ≥ 8 mm page margins', () => {
  for (const [k, n] of [['badge', 9], ['badge-lg', 4]]) {
    const slots = cardSlots(k);
    assert.equal(slots.length, n);
    const minX = Math.min(...slots.map((s) => s.x)), maxX = Math.max(...slots.map((s) => s.x + s.w));
    const minY = Math.min(...slots.map((s) => s.y)), maxY = Math.max(...slots.map((s) => s.y + s.h));
    assert.ok(minX >= 8 && 210 - maxX >= 8 && minY >= 8 && 297 - maxY >= 8, k);
    for (const s of slots) assert.ok(s.h > s.w, `${k}: portrait`);
  }
  // a third column of 70 mm badges would need the whole 210 mm width: no printable margin is left
  assert.ok(3 * LAYOUTS['badge-lg'].cardW > PAGE_MM.w - 2 * 5);
});

test('badges: content stays inside the card, nothing in the lanyard band but the hole guide, no overlaps', () => {
  for (const k of ['badge', 'badge-lg']) {
    const L = LAYOUTS[k];
    for (const photo of [true, false]) {
      for (const halaqa of [true, false]) {
        const b = badgeBoxes(k, { photo, halaqa });
        const tag = `${k} photo=${photo} halaqa=${halaqa}`;
        assert.equal(b.band.h, BADGE_BAND_MM);
        assert.ok(b.hole.y >= 0 && b.hole.y + b.hole.h <= BADGE_BAND_MM, `${tag}: hole guide inside the band`);
        const content = { panel: b.panel, name: b.name, qr: b.qr, id: b.id, ...(b.photo ? { photo: b.photo } : {}), ...(b.halaqa ? { halaqa: b.halaqa } : {}) };
        assert.equal(!!b.photo, photo, tag);
        assert.equal(!!b.halaqa, halaqa, tag);
        for (const [name, box] of Object.entries(content)) {
          assert.ok(inside(box, L.cardW, L.cardH), `${tag}: ${name} inside the card`);
          assert.ok(box.y >= BADGE_BAND_MM, `${tag}: ${name} below the lanyard band`);
          assert.ok(box.x >= L.safeMm - 1e-9 && box.x + box.w <= L.cardW - L.safeMm + 1e-9, `${tag}: ${name} inside the cut-safe area`);
          assert.ok(box.h > 0 && box.w > 0, `${tag}: ${name} has a size`);
        }
        assert.ok(L.cardH - (b.id.y + b.id.h) >= 1.5, `${tag}: id ≥ 1.5 mm above the bottom edge`);
        const names = Object.keys(content);
        for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
          const a = names[i], c = names[j];
          if ((a === 'panel' && c === 'halaqa') || (a === 'halaqa' && c === 'panel')) continue; // standard: pill inside the panel
          assert.ok(!overlaps(content[a], content[c]), `${tag}: ${a} overlaps ${c}`);
        }
        assert.ok(b.name.h >= 7.5, `${tag}: room for a large name (${b.name.h} mm)`);
        // QR: centred, ≥ 30 / 40 mm printed symbol for every version the badge can use (min version 4 … 10)
        assert.ok(Math.abs(b.qr.x + b.qr.w / 2 - L.cardW / 2) < 1e-9, `${tag}: QR centred`);
        for (let v = L.minQrVersion; v <= 10; v++) {
          const mm = symbolMmInBox(b.qr.w, 17 + 4 * v);
          assert.ok(mm >= L.minSymbolMm, `${tag} v${v}: ${mm.toFixed(2)} mm`);
        }
        // the QR sits in the lower half (scanned while worn)
        assert.ok(b.qr.y + b.qr.h / 2 > L.cardH / 2, `${tag}: QR low on the badge`);
      }
    }
  }
});

test('badges: photo ≥ 26 mm wide (standard) / ≥ 36 mm (large); without photos the QR grows', () => {
  assert.ok(badgeBoxes('badge').photo.w >= 26);
  assert.ok(badgeBoxes('badge-lg').photo.w >= 36);
  assert.ok(badgeBoxes('badge', { photo: false }).qr.w > badgeBoxes('badge').qr.w);
  assert.ok(badgeBoxes('badge-lg', { photo: false }).qr.w > badgeBoxes('badge-lg').qr.w);
  assert.ok(badgeBoxes('badge', { photo: false }).name.h > badgeBoxes('badge').name.h);
});
