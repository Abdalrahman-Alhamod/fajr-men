import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, PRESET_VALUES, DEFAULT_LAYOUT, PAGE_MM, PAGE_MARGIN_MM, MIN_QR_MM, layoutOf, legacyLayoutPatch, parseCustom,
  packSheet, perPage, sheetCount, cardSlots, cropMarks, qrSymbolMm, badgeBoxes, symbolMmInBox, BADGE_BAND_MM } from '../js/core/card-layouts.js';

const overlapArea = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const ALL = [...PRESET_VALUES, 'custom:82x102', 'custom:188x268', 'custom:44.5x61.2'];

test('presets and values', () => {
  assert.deepEqual(PRESETS.map((p) => [p.key, p.w, p.h]), [['std', 54, 85.6], ['md', 70, 100], ['lg', 84, 104], ['in4x3', 76, 102], ['wide', 69, 95]]);
  assert.deepEqual(PRESETS.map((p) => p.label), ['قياسية (بطاقة بنكية)', 'متوسطة', 'كبيرة ٩×١١ سم', '٤×٣ إنش', '٦٩×٩٥']);
  assert.deepEqual(PRESETS.filter((p) => p.recommended).map((p) => p.key), ['std']);
  assert.equal(PRESET_VALUES.length, 11);
  assert.deepEqual(PRESET_VALUES.slice(0, 4), ['std-p', 'std-l', 'md-p', 'md-l']);
  assert.ok(PRESET_VALUES.includes('stickers'));
  assert.equal(DEFAULT_LAYOUT, 'std-p');
  assert.equal(PAGE_MARGIN_MM, 5);
  assert.deepEqual(PAGE_MM, { w: 210, h: 297 });
});

test('layoutOf resolves legacy and unknown values', () => {
  for (const [from, to] of [['badge', 'std-p'], ['badge-lg', 'md-p'], ['cr80', 'std-l'], ['8', 'wide-l'], ['nope', 'std-p'], [undefined, 'std-p'], ['custom:5x5', 'std-p']]) {
    assert.equal(layoutOf(from).key, to, String(from));
  }
  const c = layoutOf('custom:82x102');
  assert.deepEqual([c.key, c.cardW, c.cardH, c.orient, c.kind, c.qrVersion], ['custom:82x102', 82, 102, 'p', 'badge', 4]);
  assert.equal(layoutOf('custom:102x82').orient, 'l');
  const l = layoutOf('std-l');
  assert.deepEqual([l.preset, l.orient, l.cardW, l.cardH, l.kind], ['std', 'l', 85.6, 54, 'badge']);
  assert.deepEqual([layoutOf('std-p').minSymbolMm, layoutOf('md-p').minSymbolMm, layoutOf('lg-p').minSymbolMm], [30, 40, MIN_QR_MM]);
  const st = layoutOf('stickers');
  assert.deepEqual([st.kind, st.cardW, st.cardH, st.title], ['sticker', 48, 56, 'A4 — ٢٠ ملصقاً']);
  for (const v of ALL) assert.equal(layoutOf(v).qrVersion, 4, v);
});

test('legacyLayoutPatch moves stored legacy values once', () => {
  assert.deepEqual(legacyLayoutPatch('cr80'), { cardLayout: 'std-l', cardPunchMark: false });
  assert.deepEqual(legacyLayoutPatch('8'), { cardLayout: 'wide-l', cardPunchMark: false });
  assert.deepEqual(legacyLayoutPatch('badge'), { cardLayout: 'std-p' });
  assert.deepEqual(legacyLayoutPatch('badge-lg'), { cardLayout: 'md-p' });
  for (const v of ['std-p', 'stickers', 'custom:82x102', 'nope', undefined]) assert.equal(legacyLayoutPatch(v), null, String(v));
});

test('packed counts per sheet', () => {
  const want = { std: 10, md: 8, lg: 4, in4x3: 5, wide: 8 };
  for (const p of PRESETS) for (const o of ['p', 'l']) {
    assert.equal(perPage(`${p.key}-${o}`), want[p.key], `${p.key}-${o}`);
    assert.equal(cardSlots(`${p.key}-${o}`).length, want[p.key]);
  }
  assert.equal(perPage('stickers'), 20);
  assert.equal(sheetCount(0, 'std-p'), 0);
  assert.equal(sheetCount(25, 'std-p'), 3);
  assert.equal(sheetCount(25, 'lg-l'), 7);
  assert.equal(sheetCount(25, 'stickers'), 2);
  assert.equal(sheetCount(1, 'stickers', { single: true }), 1);
});

test('stickers keep the 4 x 5 grid, centred, edges shared, first one top-right', () => {
  const s = cardSlots('stickers');
  assert.deepEqual(s[0], { x: 9 + 3 * 48, y: 8.5, w: 48, h: 56, rot: 0 });
  assert.deepEqual(s[1], { x: 9 + 2 * 48, y: 8.5, w: 48, h: 56, rot: 0 });
  assert.deepEqual(s[4], { x: 9 + 3 * 48, y: 8.5 + 56, w: 48, h: 56, rot: 0 });
  assert.deepEqual(s[19], { x: 9, y: 8.5 + 4 * 56, w: 48, h: 56, rot: 0 });
});

test('slots on the page: inside the margins, no overlap, rotation keeps the footprint', () => {
  for (const v of ALL) {
    const L = layoutOf(v);
    for (const single of [false, true]) {
      const slots = cardSlots(v, { single });
      assert.ok(slots.length >= 1, v);
      for (const s of slots) {
        const m = PAGE_MARGIN_MM - 1e-9;
        assert.ok(s.x >= m && s.y >= m && s.x + s.w <= PAGE_MM.w - m && s.y + s.h <= PAGE_MM.h - m, `${v} slot inside margins`);
        assert.ok(s.rot === 0 || s.rot === 90, `${v} rot`);
        assert.deepEqual([s.w, s.h], s.rot === 90 ? [L.cardH, L.cardW] : [L.cardW, L.cardH], `${v} footprint`);
      }
      for (let i = 0; i < slots.length; i++) for (let j = i + 1; j < slots.length; j++) {
        assert.ok(overlapArea(slots[i], slots[j]) <= 0.01, `${v}: slots ${i} and ${j} overlap`);
      }
    }
  }
});

test('mixed packing: std-p fits 10 with turned strips, RTL order within a strip', () => {
  const s = cardSlots('std-p');
  assert.deepEqual([s.filter((x) => x.rot === 0).length, s.filter((x) => x.rot === 90).length], [6, 4]);
  assert.ok(s[0].x > s[1].x && s[0].y === s[1].y, 'first card top-right');
  assert.ok(s[3].y > s[0].y, 'next strip below');
  const tight = packSheet(54, 85.6);
  assert.deepEqual(tight, s);
  const minY = Math.min(...s.map((x) => x.y)), maxY = Math.max(...s.map((x) => x.y + x.h));
  assert.ok(Math.abs(minY - (297 - maxY)) < 1e-9, 'block centred vertically');
});

test('single card is one upright slot centred on the sheet', () => {
  for (const v of ALL) {
    const L = layoutOf(v);
    const slots = cardSlots(v, { single: true });
    assert.equal(slots.length, 1);
    const [s] = slots;
    assert.deepEqual([s.rot, s.w, s.h], [0, L.cardW, L.cardH], v);
    assert.ok(Math.abs(s.x + s.w / 2 - 105) < 1e-9 && Math.abs(s.y + s.h / 2 - 148.5) < 1e-9, v);
  }
});

test('custom range and A4 fit', () => {
  assert.deepEqual(parseCustom(46, 46), { ok: true, value: 'custom:44x44' });
  assert.deepEqual(parseCustom(92, 112), { ok: true, value: 'custom:90x110' });
  assert.deepEqual(parseCustom(82.5, 100), { ok: true, value: 'custom:80.5x98' });
  assert.deepEqual(parseCustom(45, 45), { ok: true, value: 'custom:43x43' });
  assert.deepEqual(parseCustom(44, 100), { ok: false, reason: 'المقاس صغير جداً على محتوى البطاقة' });
  assert.deepEqual(parseCustom(100, 44.9), { ok: false, reason: 'المقاس صغير جداً على محتوى البطاقة' });
  assert.deepEqual(parseCustom(191, 100), { ok: false, reason: 'المقاس أكبر من أن يُطبع على ورقة A4' });
  assert.deepEqual(parseCustom(100, 271), { ok: false, reason: 'المقاس أكبر من أن يُطبع على ورقة A4' });
  assert.equal(parseCustom('x', 100).ok, false);
  const big = parseCustom(190, 270);
  assert.deepEqual(big, { ok: true, value: 'custom:188x268' });
  assert.equal(perPage(big.value), 1);
  const L = layoutOf(parseCustom(92, 112).value);
  assert.deepEqual([L.cardW, L.cardH], [90, 110]);
});

test('crop marks stay in the margins, only for strips in use, none where the margin is thin', () => {
  for (const v of ALL) {
    for (const single of [false, true]) {
      const slots = cardSlots(v, { single });
      const marks = cropMarks(v, { single });
      assert.ok(marks.length >= 4, `${v} has marks`);
      for (const m of marks) {
        for (const [x, y] of [[m.x1, m.y1], [m.x2, m.y2]]) assert.ok(x >= 0 && x <= 210 && y >= 0 && y <= 297, `${v} mark on page`);
        const box = { x: Math.min(m.x1, m.x2), y: Math.min(m.y1, m.y2), w: Math.abs(m.x2 - m.x1) || 0.02, h: Math.abs(m.y2 - m.y1) || 0.02 };
        for (const s of slots) assert.ok(overlapArea(box, s) < 0.01 * 0.02 + 1e-6, `${v}: mark crosses a card`);
      }
    }
  }
  assert.ok(cropMarks('stickers').every((m) => [m.x1, m.x2, m.y1, m.y2].every(Number.isFinite)));
  // a mark never touches a cut closer than 1.5 mm
  for (const m of cropMarks('std-p', { single: true })) {
    const [s] = cardSlots('std-p', { single: true });
    const d = m.x1 === m.x2 ? Math.min(Math.abs(m.y1 - s.y), Math.abs(m.y2 - s.y), Math.abs(m.y1 - s.y - s.h), Math.abs(m.y2 - s.y - s.h))
      : Math.min(Math.abs(m.x1 - s.x), Math.abs(m.x2 - s.x), Math.abs(m.x1 - s.x - s.w), Math.abs(m.x2 - s.x - s.w));
    assert.ok(d >= 1.5 - 1e-9, `gap ${d}`);
  }
});

test('a partly filled sheet only marks the strips in use', () => {
  for (const v of ['std-p', 'lg-p', 'wide-l']) {
    const full = cropMarks(v);
    const [first] = cardSlots(v);
    const one = cropMarks(v, { count: 1 });
    assert.ok(one.length < full.length, v);
    for (const m of one) {
      assert.ok(Math.max(m.y1, m.y2) <= first.y + first.h + 1.5 + 5 + 1e-9, `${v}: mark beyond the first strip's reach`);
      if (m.y1 === m.y2) assert.ok(m.y1 <= first.y + first.h + 1e-9, `${v}: cut line below the first strip`);
    }
    // a first strip with every card in it is the same sheet as a single card in it
    const inFirst = cardSlots(v).filter((s) => s.y === first.y).length;
    assert.deepEqual(cropMarks(v, { count: inFirst }), one, `${v}: count within the first strip`);
    assert.deepEqual(cropMarks(v, { count: 99 }), full);
  }
  // marks below a strip only once a card sits in a lower strip
  const std = cardSlots('std-p');
  const lowerY = std[std.length - 1].y + std[std.length - 1].h;
  assert.ok(cropMarks('std-p', { count: 10 }).some((m) => Math.max(m.y1, m.y2) > lowerY));
  assert.ok(!cropMarks('std-p', { count: 6 }).some((m) => Math.max(m.y1, m.y2) > std[5].y + std[5].h + 1.5 + 5 + 1e-9));
  assert.ok(cropMarks('std-p', { count: 7 }).length > cropMarks('std-p', { count: 6 }).length);
});

test('every page edge next to a strip in use gets marks of at least 3 mm inside the page', () => {
  for (const v of ALL) {
    const marks = cropMarks(v);
    for (const m of marks) {
      assert.ok(Math.hypot(m.x2 - m.x1, m.y2 - m.y1) >= 3 - 1e-9, `${v}: mark length`);
      assert.ok(Math.min(m.x1, m.x2, m.y1, m.y2) >= 0 && Math.max(m.x1, m.x2) <= 210 && Math.max(m.y1, m.y2) <= 297, `${v}: on page`);
    }
    const slots = cardSlots(v);
    const top = Math.min(...slots.map((s) => s.y)), bottom = Math.max(...slots.map((s) => s.y + s.h));
    const left = Math.min(...slots.map((s) => s.x)), right = Math.max(...slots.map((s) => s.x + s.w));
    assert.ok(marks.some((m) => m.x1 === m.x2 && m.y2 < top), `${v}: marks above`);
    assert.ok(marks.some((m) => m.x1 === m.x2 && m.y1 > bottom), `${v}: marks below`);
    assert.ok(marks.some((m) => m.y1 === m.y2 && m.x2 < left), `${v}: marks on the left`);
    assert.ok(marks.some((m) => m.y1 === m.y2 && m.x1 > right), `${v}: marks on the right`);
  }
});

test('inherited property names are not layouts or legacy values', () => {
  for (const v of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.equal(legacyLayoutPatch(v), null, v);
    assert.equal(layoutOf(v).key, 'std-p', v);
  }
  assert.deepEqual(legacyLayoutPatch(8), { cardLayout: 'wide-l', cardPunchMark: false });
});

test('layoutOf accepts exactly the printed sizes parseCustom can make', () => {
  for (const [w, h] of [[25, 25], [42.9, 100], [100, 42.9], [189, 100], [100, 269]]) assert.equal(layoutOf(`custom:${w}x${h}`).key, 'std-p', `${w}x${h}`);
  for (const [iw, ih] of [[45, 45], [190, 270], [92, 112], [190, 45]]) {
    const r = parseCustom(iw, ih);
    assert.equal(layoutOf(r.value).key, r.value, r.value);
  }
});

test('printed QR symbol >= 25 mm in the 33-module version, and 30 / 40 mm in the std / md portrait badges', () => {
  assert.equal(MIN_QR_MM, 25);
  assert.ok(qrSymbolMm(layoutOf('std-p'), 33) >= 30);
  assert.ok(qrSymbolMm(layoutOf('md-p'), 33) >= 40);
});

const inside = (b, W, H) => b.x >= -1e-9 && b.y >= -1e-9 && b.x + b.w <= W + 1e-9 && b.y + b.h <= H + 1e-9;
const overlaps = (a, b) => a.x < b.x + b.w - 1e-9 && b.x < a.x + a.w - 1e-9 && a.y < b.y + b.h - 1e-9 && b.y < a.y + a.h - 1e-9;

test('badges: content stays inside the card, nothing in the lanyard band but the hole guide, no overlaps', () => {
  for (const k of ['std-p', 'md-p']) {
    const L = layoutOf(k);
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
  assert.ok(badgeBoxes('std-p').photo.w >= 26);
  assert.ok(badgeBoxes('md-p').photo.w >= 36);
  assert.ok(badgeBoxes('std-p', { photo: false }).qr.w > badgeBoxes('std-p').qr.w);
  assert.ok(badgeBoxes('md-p', { photo: false }).qr.w > badgeBoxes('md-p').qr.w);
  assert.ok(badgeBoxes('std-p', { photo: false }).name.h > badgeBoxes('std-p').name.h);
});
