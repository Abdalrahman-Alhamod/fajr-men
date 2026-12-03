import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAYOUTS, LAYOUT_KEYS, PAGE_MM, layoutOf, sheetCount, cardSlots, cropMarks, qrSymbolMm, MIN_QR_MM, MIN_MARGIN_MM } from '../js/core/card-layouts.js';

test('three layouts with the agreed physical sizes', () => {
  assert.deepEqual(LAYOUT_KEYS, ['8', 'cr80', 'stickers']);
  assert.deepEqual([LAYOUTS['8'].cols, LAYOUTS['8'].rows, LAYOUTS['8'].cardW, LAYOUTS['8'].cardH], [2, 4, 95, 69]);
  assert.deepEqual([LAYOUTS.cr80.cols, LAYOUTS.cr80.rows, LAYOUTS.cr80.cardW, LAYOUTS.cr80.cardH], [2, 5, 85.6, 54]);
  assert.equal(LAYOUTS.stickers.cols * LAYOUTS.stickers.rows, 20);
  assert.deepEqual(PAGE_MM, { w: 210, h: 297 });
  for (const k of LAYOUT_KEYS) assert.ok(LAYOUTS[k].title.startsWith('A4 — '), k);
});

test('layoutOf falls back to the 8-card layout', () => {
  assert.equal(layoutOf('cr80').key, 'cr80');
  assert.equal(layoutOf('nope').key, '8');
  assert.equal(layoutOf(undefined).key, '8');
});

test('sheetCount = ceil(n / perPage), single = 1', () => {
  assert.equal(sheetCount(0, '8'), 0);
  assert.equal(sheetCount(25, '8'), 4);
  assert.equal(sheetCount(25, 'cr80'), 3);
  assert.equal(sheetCount(25, 'stickers'), 2);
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
    for (let v = 1; v <= 10; v++) {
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
