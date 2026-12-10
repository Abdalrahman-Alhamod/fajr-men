import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, PRESET_VALUES, DEFAULT_LAYOUT, PAGE_MM, PAGE_MARGIN_MM, MIN_QR_MM, layoutOf, legacyLayoutPatch, parseCustom,
  packSheet, perPage, sheetCount, cardSlots, cropMarks, qrSymbolMm, badgeBoxes, badgeBrandBox, checkLayout, symbolMmInBox, BADGE_BAND_MM,
  BADGE_NAME_LH, BRAND_MIN_MM, backLayout, BACK_MIN_QR_MM, PORTAL_BLOCK_MM, PORTAL_SIDE_MIN_W, PHONE_LINE_MM } from '../js/core/card-layouts.js';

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
  // 46 x 46 passes the range and A4 checks, but its content does not fit (checkLayout)
  assert.deepEqual(parseCustom(46, 46), { ok: false, reason: 'المقاس صغير جداً على محتوى البطاقة' });
  assert.deepEqual(parseCustom(92, 112), { ok: true, value: 'custom:90x110' });
  assert.deepEqual(parseCustom(82.5, 100), { ok: true, value: 'custom:80.5x98' });
  assert.deepEqual(parseCustom(45, 45), { ok: false, reason: 'المقاس صغير جداً على محتوى البطاقة' });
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
  for (const [iw, ih] of [[45, 100], [190, 270], [92, 112], [190, 45]]) {
    const r = parseCustom(iw, ih);
    assert.equal(r.ok, true, `${iw}x${ih}`);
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
        for (let v = L.qrVersion; v <= 10; v++) {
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

// ---------- parametric badge content (Task 2) ----------

// Today's (1.2) boxes of the two portrait badges, dumped once from badgeBoxes('badge' | 'badge-lg') and
// badgeBrandBox at 065f374 (punch on).
const GOLDEN = {
  'std-p': {
    'photo,halaqa': { boxes: { photo: { x: 25.4, y: 8.8, w: 26, h: 26 }, panel: { x: 2.6, y: 8.8, w: 20.6, h: 26 }, panelMode: 'column', name: { x: 2.6, y: 35.3, w: 48.8, h: 8.2 }, nameMax: 5.2, halaqa: { x: 3.6, y: 27.6, w: 18.6, h: 6 }, qr: { x: 8.25, y: 43.7, w: 37.5, h: 37.5 }, id: { x: 2.6, y: 81.4, w: 48.8, h: 2.6 } },
      brand: { mode: 'column', w: 18.2, h: 9.3, max: 2.5, min: 1.6, lines: 3, logo: 7, gap: 0.9, lh: 1.25, product: false } },
    'photo': { boxes: { photo: { x: 25.4, y: 8.8, w: 26, h: 26 }, panel: { x: 2.6, y: 8.8, w: 20.6, h: 26 }, panelMode: 'column', name: { x: 2.6, y: 35.3, w: 48.8, h: 8.2 }, nameMax: 5.2, halaqa: null, qr: { x: 8.25, y: 43.7, w: 37.5, h: 37.5 }, id: { x: 2.6, y: 81.4, w: 48.8, h: 2.6 } },
      brand: { mode: 'column', w: 18.2, h: 13, max: 2.5, min: 1.6, lines: 4, logo: 9, gap: 1.2, lh: 1.28, product: true } },
    'halaqa': { boxes: { photo: null, panel: { x: 2.6, y: 8.8, w: 48.8, h: 9.5 }, panelMode: 'header', name: { x: 2.6, y: 19.3, w: 48.8, h: 11 }, nameMax: 6.5, halaqa: { x: 2.6, y: 30.7, w: 48.8, h: 4 }, qr: { x: 4, y: 35.2, w: 46, h: 46 }, id: { x: 2.6, y: 81.4, w: 48.8, h: 2.6 } },
      brand: { mode: 'header', w: 35, h: 7.9, max: 2.9, min: 1.7, lines: 2, logo: 7, gap: 2, lh: 1.25, product: false } },
    '': { boxes: { photo: null, panel: { x: 2.6, y: 8.8, w: 48.8, h: 9.5 }, panelMode: 'header', name: { x: 2.6, y: 19.3, w: 48.8, h: 15 }, nameMax: 6.5, halaqa: null, qr: { x: 4, y: 35.2, w: 46, h: 46 }, id: { x: 2.6, y: 81.4, w: 48.8, h: 2.6 } },
      brand: { mode: 'header', w: 35, h: 7.9, max: 2.9, min: 1.7, lines: 2, logo: 7, gap: 2, lh: 1.25, product: false } },
  },
  'md-p': {
    'photo,halaqa': { boxes: { photo: { x: 31, y: 8.8, w: 36, h: 36 }, panel: { x: 3, y: 8.8, w: 25.8, h: 13.2 }, panelMode: 'column', name: { x: 3, y: 22.6, w: 25.8, h: 14.8 }, nameMax: 6, halaqa: { x: 3, y: 37.8, w: 25.8, h: 7 }, qr: { x: 9.7, y: 44.9, w: 50.6, h: 50.6 }, id: { x: 3, y: 95.7, w: 64, h: 2.8 } },
      brand: { mode: 'column', w: 23.4, h: 5.2, max: 2.2, min: 1.5, lines: 2, logo: 5.4, gap: 0.6, lh: 1.2, product: false } },
    'photo': { boxes: { photo: { x: 31, y: 8.8, w: 36, h: 36 }, panel: { x: 3, y: 8.8, w: 25.8, h: 13.2 }, panelMode: 'column', name: { x: 3, y: 22.6, w: 25.8, h: 22.2 }, nameMax: 6, halaqa: null, qr: { x: 9.7, y: 44.9, w: 50.6, h: 50.6 }, id: { x: 3, y: 95.7, w: 64, h: 2.8 } },
      brand: { mode: 'column', w: 23.4, h: 5.2, max: 2.2, min: 1.5, lines: 2, logo: 5.4, gap: 0.6, lh: 1.2, product: false } },
    'halaqa': { boxes: { photo: null, panel: { x: 3, y: 8.8, w: 64, h: 11 }, panelMode: 'header', name: { x: 3, y: 20.8, w: 64, h: 13 }, nameMax: 8, halaqa: { x: 3, y: 34.2, w: 64, h: 4.6 }, qr: { x: 7, y: 39.5, w: 56, h: 56 }, id: { x: 3, y: 95.7, w: 64, h: 2.8 } },
      brand: { mode: 'header', w: 48.7, h: 9.4, max: 3.4, min: 1.7, lines: 2, logo: 8.5, gap: 2, lh: 1.25, product: false } },
    '': { boxes: { photo: null, panel: { x: 3, y: 8.8, w: 64, h: 11 }, panelMode: 'header', name: { x: 3, y: 20.8, w: 64, h: 17.6 }, nameMax: 8, halaqa: null, qr: { x: 7, y: 39.5, w: 56, h: 56 }, id: { x: 3, y: 95.7, w: 64, h: 2.8 } },
      brand: { mode: 'header', w: 48.7, h: 9.4, max: 3.4, min: 1.7, lines: 2, logo: 8.5, gap: 2, lh: 1.25, product: false } },
  },
};
// boxes (mm positions and sizes) within 1 mm; font sizes, line counts, logo and the like within 0.1
const BOX_KEYS = new Set(['x', 'y', 'w', 'h']);
const near = (a, b, tol, tag) => {
  if (b === null || typeof b !== 'object') {
    const t = BOX_KEYS.has(tag.split('.').pop()) ? tol : 0.1;
    if (typeof b === 'number') assert.ok(Math.abs(a - b) <= t + 1e-9, `${tag}: ${a} vs ${b} (±${t})`);
    else assert.equal(a, b, tag);
    return;
  }
  assert.ok(a && typeof a === 'object', `${tag}: missing`);
  for (const k of Object.keys(b)) near(a[k], b[k], tol, `${tag}.${k}`);
};

test('golden: std-p and md-p match the 1.2 boxes within 1 mm', () => {
  for (const [value, legacy] of [['std-p', 'badge'], ['md-p', 'badge-lg']]) {
    for (const photo of [true, false]) for (const halaqa of [true, false]) {
      const g = GOLDEN[value][[photo && 'photo', halaqa && 'halaqa'].filter(Boolean).join(',')];
      for (const v of [value, legacy]) {
        const tag = `${v} photo=${photo} halaqa=${halaqa}`;
        const b = badgeBoxes(v, { photo, halaqa, punch: true });
        near(b, g.boxes, 1, tag);
        assert.equal(b.degraded, false, tag);
        near(badgeBrandBox(v, { photo, halaqa, punch: true }), g.brand, 1, `${tag} brand`);
      }
    }
  }
});

const COMBOS = [];
for (const punch of [true, false]) for (const photo of [true, false]) for (const halaqa of [true, false]) COMBOS.push({ punch, photo, halaqa });
const BADGE_VALUES = [...PRESET_VALUES.filter((v) => v !== 'stickers'), 'custom:90x110', 'custom:188x268', 'custom:186x43', 'custom:98x43', 'custom:43x98'];

/** The hard rules of Global Constraints, checked on one set of boxes; returns the broken ones. */
function hardRuleErrors(value, b, { punch, halaqa }) {
  const L = layoutOf(value);
  const errs = [];
  const safe = { x0: L.safeMm, x1: L.cardW - L.safeMm, y0: punch ? BADGE_BAND_MM : 1.5, y1: L.cardH - 1.5 };
  const content = { panel: b.panel, name: b.name, qr: b.qr, id: b.id, ...(b.photo ? { photo: b.photo } : {}), ...(b.halaqa ? { halaqa: b.halaqa } : {}) };
  for (const [k, box] of Object.entries(content)) {
    if (!(box.w > 0 && box.h > 0)) errs.push(`${k} empty`);
    if (box.x < safe.x0 - 1e-9 || box.x + box.w > safe.x1 + 1e-9 || box.y < safe.y0 - 1e-9 || box.y + box.h > safe.y1 + 1e-9) errs.push(`${k} outside the safe area`);
  }
  const keys = Object.keys(content);
  const within = (a, c) => a.x >= c.x - 1e-9 && a.y >= c.y - 1e-9 && a.x + a.w <= c.x + c.w + 1e-9 && a.y + a.h <= c.y + c.h + 1e-9;
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    const [a, c] = [keys[i], keys[j]];
    // the halaqa pill may sit inside the brand panel (the standard badge's design); any other overlap is a fault
    if ([a, c].includes('panel') && [a, c].includes('halaqa') && within(content.halaqa, content.panel)) continue;
    if (overlaps(content[a], content[c])) errs.push(`${a} overlaps ${c}`);
  }
  if (Math.abs(b.qr.w - b.qr.h) > 1e-9) errs.push('qr not square');
  if (symbolMmInBox(b.qr.w, 33) < Math.max(MIN_QR_MM, L.minSymbolMm) - 1e-9) errs.push(`qr symbol ${symbolMmInBox(b.qr.w, 33).toFixed(2)} mm`);
  if (b.name.h < 2 * b.nameMin * BADGE_NAME_LH - 1e-9) errs.push(`name ${b.name.h.toFixed(2)} mm tall`);
  if (b.name.w < 25 - 1e-9) errs.push(`name ${b.name.w.toFixed(2)} mm wide`);
  if (b.nameMin < 2.9 - 1e-9) errs.push(`nameMin ${b.nameMin}`);
  if (Math.min(L.cardW, L.cardH) >= 70 && b.nameMin < 3.2 - 1e-9) errs.push(`nameMin ${b.nameMin} on a large card`);
  if (b.nameMax < b.nameMin) errs.push('nameMax < nameMin');
  if (!!b.halaqa !== !!halaqa) errs.push('halaqa box');
  return errs;
}

test('hard rules for every preset × orientation × punch × photo × halaqa', () => {
  assert.equal(BADGE_NAME_LH, 1.22);
  for (const v of BADGE_VALUES) {
    assert.deepEqual(checkLayout(v), { ok: true }, v);
    for (const o of COMBOS) {
      const b = badgeBoxes(v, o);
      const tag = `${v} ${JSON.stringify(o)}`;
      assert.deepEqual(hardRuleErrors(v, b, o), [], tag);
      assert.equal(b.band === null, !o.punch, `${tag}: band`);
      assert.equal(b.hole === null, !o.punch, `${tag}: hole`);
      if (!o.photo) assert.equal(b.photo, null, tag);
      assert.equal(b.degraded, o.photo && !b.photo, `${tag}: degraded`);
      // a landscape photo with a narrow text column gets a brand row above it ('LH') instead of a side panel
      assert.ok(b.panelMode === (b.photo && b.arr !== 'LH' ? 'column' : 'header'), tag);
      if (b.band) {
        assert.deepEqual(b.band, { x: 0, y: 0, w: layoutOf(v).cardW, h: BADGE_BAND_MM }, tag);
        assert.ok(b.hole.y >= 0 && b.hole.y + b.hole.h <= BADGE_BAND_MM && Math.abs(b.hole.x + b.hole.w / 2 - layoutOf(v).cardW / 2) < 1e-9, tag);
      }
      const bb = badgeBrandBox(v, o);
      assert.ok(bb.w > 0 && bb.h >= bb.min * bb.lh - 1e-9 && bb.lines >= 1 && bb.max >= bb.min, `${tag}: brand box`);
    }
  }
  assert.deepEqual(checkLayout('stickers'), { ok: true });
});

test('landscape arrangement: QR on the left, the text column beside it', () => {
  for (const v of BADGE_VALUES.filter((x) => layoutOf(x).orient === 'l')) {
    for (const o of COMBOS) {
      const b = badgeBoxes(v, o);
      const tag = `${v} ${JSON.stringify(o)}`;
      assert.ok(b.qr.x < b.name.x, `${tag}: QR left of the name`);
      for (const k of ['panel', 'name', 'halaqa', 'id', 'photo']) {
        if (b[k]) assert.ok(b[k].x >= b.qr.x + b.qr.w - 1e-9, `${tag}: ${k} right of the QR`);
      }
      assert.ok(b.text.x >= b.qr.x + b.qr.w - 1e-9, tag);
    }
  }
});

test('punch off drops the band and the content moves up', () => {
  for (const v of BADGE_VALUES) for (const photo of [true, false]) for (const halaqa of [true, false]) {
    const b = badgeBoxes(v, { photo, halaqa, punch: false });
    assert.equal(b.band, null, v);
    assert.equal(b.hole, null, v);
    const top = Math.min(...[b.panel, b.name, b.qr, b.photo].filter(Boolean).map((x) => x.y));
    assert.ok(top < BADGE_BAND_MM, `${v}: content starts at ${top}`);
  }
});

test('custom sizes: refused only when no combination works, degraded before refused', () => {
  assert.deepEqual(parseCustom(50, 60), { ok: false, reason: 'المقاس صغير جداً على محتوى البطاقة' });
  assert.deepEqual(checkLayout('custom:48x58'), { ok: false, reason: 'المقاس صغير جداً على محتوى البطاقة' });
  // nearly square landscape: the text column leaves the QR too little room
  assert.deepEqual(parseCustom(62, 60), { ok: false, reason: 'رمز QR سيكون أصغر من أن يُقرأ' });
  assert.deepEqual(parseCustom(92, 112), { ok: true, value: 'custom:90x110' });
  for (const o of COMBOS) assert.equal(badgeBoxes('custom:90x110', o).degraded, false);
  // short and wide: the photo would squeeze the name, so it is dropped (same as photos off)
  const r = parseCustom(100, 45);
  assert.deepEqual(r, { ok: true, value: 'custom:98x43' });
  const b = badgeBoxes(r.value, { photo: true, halaqa: true, punch: true });
  assert.equal(b.degraded, true);
  assert.equal(b.photo, null);
  assert.equal(b.panelMode, 'header');
  assert.equal(badgeBoxes(r.value, { photo: false, halaqa: true, punch: true }).degraded, false);
});

test('a narrow portrait drops the photo rather than squeeze the brand panel', () => {
  assert.equal(checkLayout('custom:43x98').ok, true);
  assert.equal(badgeBoxes('custom:43x98').degraded, true);
  assert.equal(badgeBoxes('custom:43x98').photo, null);
});

test('acceptance is monotonic: a wider card never fails where a narrower one fits', () => {
  for (const h of [70, 100]) {
    const seq = [];
    for (let w = 45; w <= 120; w += 5) seq.push(parseCustom(w, h).ok ? 'ok' : 'no');
    const s = seq.join(' ');
    assert.ok(!/ok( no)+ ok/.test(s), `height ${h}: ${s}`);
  }
  assert.equal(parseCustom(65, 70).ok, true);
  assert.equal(parseCustom(70, 70).ok, true);
});

test('a refused custom size resolves to the standard badge everywhere', () => {
  assert.equal(checkLayout('custom:44x44').ok, false);
  assert.equal(layoutOf('custom:44x44').key, 'std-p');
  assert.deepEqual(badgeBoxes('custom:44x44'), badgeBoxes('std-p'));
  assert.equal(perPage('custom:44x44'), perPage('std-p'));
});

test('the photo stops at 36 mm; larger cards give the room to the QR', () => {
  for (const v of BADGE_VALUES) for (const o of COMBOS) {
    const b = badgeBoxes(v, o);
    if (b.photo) assert.ok(b.photo.w <= 36 + 1e-9 && b.photo.h <= 36 + 1e-9, `${v}: photo ${b.photo.w}`);
  }
  const lg = badgeBoxes('lg-p', { photo: true, halaqa: true, punch: true });
  assert.ok(lg.photo, 'lg-p keeps its photo');
  assert.ok(lg.qr.w >= badgeBoxes('md-p', { photo: true, halaqa: true, punch: true }).qr.w - 1e-9, `lg-p QR ${lg.qr.w}`);
});

test('the standard badge keeps 7.4 mm of its panel for the halaqa pill', () => {
  const bb = badgeBrandBox('std-p', { photo: true, halaqa: true, punch: true });
  assert.ok(Math.abs(bb.h - 9.3) < 1e-9, `brand text ${bb.h} mm`);
  const b = badgeBoxes('std-p', { photo: true, halaqa: true, punch: true });
  // logo + brand text + gaps end above the pill
  assert.ok(b.panel.y + 1.4 + bb.logo + 0.9 + bb.h <= b.halaqa.y + 1e-9);
});

const LANDSCAPE_VALUES = [...PRESET_VALUES.filter((v) => v.endsWith('-l')), 'custom:90x60', 'custom:186x43', 'custom:98x43', 'custom:188x100', 'custom:130x80'];

test('landscape: the mosque name never prints below 2.2 mm; a narrow side panel becomes a brand row', () => {
  assert.equal(BRAND_MIN_MM, 2.2);
  for (const v of LANDSCAPE_VALUES) {
    assert.equal(layoutOf(v).orient, 'l', v);
    for (const o of COMBOS) {
      const tag = `${v} ${JSON.stringify(o)}`;
      const b = badgeBoxes(v, o);
      const bb = badgeBrandBox(v, o);
      assert.ok(bb.min >= 2.2 - 1e-9 && bb.max >= bb.min, `${tag}: brand ${bb.min}–${bb.max} mm`);
      // the «رجال الفجر» line only where the name still fits two lines at its largest size above it
      if (bb.product) assert.ok(bb.h - 3.6 >= 2 * bb.max * bb.lh - 1e-9, `${tag}: product line`);
      if (b.panelMode === 'column') assert.ok(b.panel.w >= 28 - 1e-9, `${tag}: side panel ${b.panel.w.toFixed(1)} mm`);
      if (b.arr === 'LH') assert.ok(b.photo && b.panel.y < b.photo.y && b.panel.w === b.text.w, `${tag}: brand row above the photo`);
    }
  }
  // the presets' text columns are too narrow for a side panel: brand row above the photo
  for (const v of ['std-l', 'in4x3-l']) assert.equal(badgeBoxes(v, { photo: true, halaqa: true }).arr, 'LH', v);
});

test('landscape: the halaqa sits right by the name (≤ 2 mm apart), the same boxes the PNG gets', () => {
  for (const v of LANDSCAPE_VALUES) {
    for (const o of COMBOS.filter((c) => c.halaqa)) {
      const b = badgeBoxes(v, o);
      const n = b.name, hq = b.halaqa;
      const gap = Math.max(hq.y - (n.y + n.h), n.y - (hq.y + hq.h));
      assert.ok(gap <= 2 + 1e-9, `${v} ${JSON.stringify(o)}: name–halaqa gap ${gap.toFixed(1)} mm`);
      // the name fills its box: never taller than two lines at its largest size (no empty band around the text)
      assert.ok(n.h <= 2 * b.nameMax * BADGE_NAME_LH + 1e-6, `${v} ${JSON.stringify(o)}: name box ${n.h.toFixed(1)} mm for ${b.nameMax.toFixed(2)} mm text`);
    }
  }
});

// portrait badges larger than md-p (short side over 70 mm): the same 2.2 mm floor for the mosque name
const BIG_PORTRAIT = [...PRESET_VALUES.filter((v) => v.endsWith('-p') && Math.min(layoutOf(v).cardW, layoutOf(v).cardH) > 70),
  'custom:71x100', 'custom:72x100', 'custom:80x90', 'custom:90x110', 'custom:100x101', 'custom:100x140', 'custom:150x200', 'custom:186x266'];

test('large portrait: the mosque name never prints below 2.2 mm, two lines of it always fit', () => {
  assert.deepEqual(BIG_PORTRAIT.slice(0, 2), ['lg-p', 'in4x3-p']);
  for (const v of BIG_PORTRAIT) {
    const L = layoutOf(v);
    assert.equal(L.key, v, `${v} is accepted`);
    assert.equal(L.orient, 'p', v);
    for (const o of COMBOS) {
      const tag = `${v} ${JSON.stringify(o)}`;
      const bb = badgeBrandBox(v, o);
      assert.ok(bb.min >= 2.2 - 1e-9 && bb.max >= bb.min, `${tag}: brand ${bb.min}–${bb.max} mm`);
      assert.ok(bb.lines >= 2, `${tag}: ${bb.lines} lines`);
      assert.ok(bb.h >= 2 * bb.min * bb.lh - 1e-9, `${tag}: brand box ${bb.h.toFixed(2)} mm for 2 lines`);
      // the «رجال الفجر» line goes first: only where the name still fits two lines at its largest size
      if (bb.product) assert.ok(bb.h - 3.6 >= 2 * bb.max * bb.lh - 1e-9, `${tag}: product line`);
      assert.deepEqual(hardRuleErrors(v, badgeBoxes(v, o), o), [], tag);
    }
  }
  // md-p and the narrower sizes keep their brand sizes (golden)
  for (const v of ['std-p', 'md-p', 'wide-p']) {
    assert.ok(badgeBrandBox(v, { photo: true, halaqa: true, punch: true }).min < 2.2, v);
  }
});

test('large portrait: the short brand panel beside the photo (B) grows its mosque name with the card', () => {
  // lg-p (84 × 104, the 9 × 11 cm holder): md-p's 2.2 mm grown with the card and the wider panel, ≈ 3 mm
  for (const o of COMBOS.filter((c) => c.photo)) {
    const tag = `lg-p ${JSON.stringify(o)}`;
    const b = badgeBoxes('lg-p', o), bb = badgeBrandBox('lg-p', o);
    assert.equal(b.arr, 'B', tag);
    assert.ok(bb.max >= 2.8 - 1e-9, `${tag}: brand max ${bb.max.toFixed(2)} mm`);
    assert.ok(bb.max <= 3.2 + 1e-9 && bb.max <= b.nameMin + 1e-9, `${tag}: never larger than the student's name floor`);
    assert.deepEqual(hardRuleErrors('lg-p', b, o), [], `${tag}: the student's name still fits`);
  }
  for (const v of BIG_PORTRAIT) {
    for (const o of COMBOS) {
      const b = badgeBoxes(v, o);
      if (b.arr !== 'B') continue;
      const bb = badgeBrandBox(v, o);
      // two lines at the largest size fit the panel, beside the logo
      assert.ok(bb.h >= 2 * bb.max * bb.lh - 1e-9, `${v} ${JSON.stringify(o)}: ${bb.h.toFixed(2)} mm for 2 × ${bb.max.toFixed(2)} mm`);
      assert.ok(b.panel.y + 1 + bb.logo + bb.gap + bb.h <= b.panel.y + b.panel.h - 1 + 1e-9, `${v}: logo + text inside the panel`);
    }
  }
});

// ---------- card back (1.9): the brand, one mosque QR, the portal line ----------

/** Every preset, both orientations, and every accepted custom size on a 3 mm sweep up to 70 mm, plus the largest. */
function backValues() {
  const out = [...PRESET_VALUES.filter((v) => v !== 'stickers'), 'custom:90x110', 'custom:188x268', 'custom:67x43', 'custom:43x67', 'custom:43x43'];
  for (let w = 43; w <= 70; w += 3) for (let h = 43; h <= 70; h += 3) if (layoutOf(`custom:${w}x${h}`).key === `custom:${w}x${h}`) out.push(`custom:${w}x${h}`);
  return [...new Set(out.filter((v) => layoutOf(v).key === v))];
}
const within = (a, c) => a.x >= c.x - 1e-6 && a.y >= c.y - 1e-6 && a.x + a.w <= c.x + c.w + 1e-6 && a.y + a.h <= c.y + c.h + 1e-6;

test('backLayout: the QR ≥ 15 mm and square, the parts inside the bleed-safe area and apart, on every size, punch on and off', () => {
  const values = backValues();
  assert.ok(values.length > 25, `sizes swept: ${values.length}`);
  for (const value of values) {
    const L = layoutOf(value);
    for (const punch of [true, false]) for (const qr of [true, false]) for (const portal of [true, false]) for (const phone of [false, true]) {
      const tag = `${value} punch=${punch} qr=${qr} portal=${portal} phone=${phone}`;
      const r = backLayout(value, { qr, portal, punch, phone });
      const safe = { x: L.safeMm, y: punch ? BADGE_BAND_MM : L.safeMm, w: L.cardW - 2 * L.safeMm, h: L.cardH - L.safeMm - (punch ? BADGE_BAND_MM : L.safeMm) };
      assert.equal(!!r.band, punch, `${tag}: band`);
      if (qr) {
        assert.ok(r.code && r.code.w >= BACK_MIN_QR_MM - 1e-9 && Math.abs(r.code.w - r.code.h) < 1e-9, `${tag}: QR ${r.code?.w}`);
        assert.ok(r.code.w <= 38 + 1e-9, `${tag}: QR at most 38 mm`);
        assert.ok(r.label && r.label.h >= 4 - 1e-9 && r.label.w >= r.code.w - 1e-9, `${tag}: label`);
      } else assert.equal(r.code, null, `${tag}: no QR`);
      if (portal || phone) {
        assert.ok(r.portal, `${tag}: portal block`);
        const need = (portal ? PORTAL_BLOCK_MM : 0) + (phone ? PHONE_LINE_MM : 0);
        if (r.arr === 'side') assert.ok(r.portal.w >= PORTAL_SIDE_MIN_W - 1e-9, `${tag}: side block width ${r.portal.w}`);
        else assert.ok(r.portal.h >= need - 1e-9 || !qr, `${tag}: block height ${r.portal.h}`);
      } else assert.equal(r.portal, null, `${tag}: no portal block`);
      const boxes = [r.head, r.code, r.label, r.portal].filter(Boolean);
      for (const b of boxes) assert.ok(within(b, safe), `${tag}: ${JSON.stringify(b)} inside the safe area ${JSON.stringify(safe)}`);
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        assert.ok(overlapArea(boxes[i], boxes[j]) < 1e-6, `${tag}: boxes ${i} and ${j} overlap`);
      }
    }
  }
});

test('backLayout: the header stays on every preset; portrait stacks, landscape sets the QR beside the portal line', () => {
  for (const v of PRESET_VALUES.filter((x) => x !== 'stickers')) {
    for (const portal of [true, false]) {
      const r = backLayout(v, { qr: true, portal, punch: true });
      assert.ok(r.head, `${v} portal=${portal}: header kept`);
    }
    const r = backLayout(v, { qr: true, portal: true, punch: true });
    assert.equal(r.arr, v.endsWith('-l') ? 'side' : 'stack', v);
    if (r.arr === 'side') assert.ok(r.code.x + r.code.w <= r.portal.x - 1, `${v}: the QR on the left of the line`);
  }
  // the standard card keeps a large QR (38 mm) with the portal line under it
  assert.equal(backLayout('std-p', { qr: true, portal: true }).code.w, 38);
  // the portal block alone is centred under the header
  for (const v of ['std-p', 'std-l', 'lg-p', 'custom:43x43']) {
    const r = backLayout(v, { qr: false, portal: true, punch: true });
    const L = layoutOf(v);
    assert.equal(r.code, null, v);
    assert.ok(Math.abs(r.portal.x + r.portal.w / 2 - L.cardW / 2) < 0.05, `${v}: centred`);
  }
});

test('backLayout: the portal box is never null when requested (no silent fallback), on every size, punch and QR on and off', () => {
  for (const value of backValues()) {
    for (const punch of [true, false]) for (const qr of [true, false]) {
      assert.ok(backLayout(value, { qr, portal: true, punch }).portal, `${value} punch=${punch} qr=${qr}`);
    }
  }
});
