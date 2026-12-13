// QR card print layouts on A4 (pure geometry, millimetres; no DOM). The cards view positions every card and
// crop mark from these numbers, both on screen (scaled preview) and in print (@page margin 0, real size).
// A layout value is a preset and an orientation ('std-p', 'md-l', ...), a custom printed size ('custom:90x110')
// or 'stickers'. packSheet() packs the cards of a size onto an A4 sheet, turning some strips by 90 degrees when
// that fits more; cards in a strip share their edges (one guillotine cut per line), crop marks sit in the margins.

export const PAGE_MM = Object.freeze({ w: 210, h: 297 });
/** Printers rarely print closer than ~5 mm to the edge; every card stays at least this far inside the page. */
export const PAGE_MARGIN_MM = 5;
/** Smallest printed QR symbol (without the quiet zone) that phones scan comfortably at arm's length. */
export const MIN_QR_MM = 25;
const QUIET = 4; // quiet-zone modules on each side (ui/qr.js qrSvg)
const AREA_W = PAGE_MM.w - 2 * PAGE_MARGIN_MM;
const AREA_H = PAGE_MM.h - 2 * PAGE_MARGIN_MM;

/** Printed sizes, portrait W x H in mm; each one is also offered landscape. */
export const PRESETS = Object.freeze([
  Object.freeze({ key: 'std', label: 'قياسية (بطاقة بنكية)', w: 54, h: 85.6, recommended: true }),
  Object.freeze({ key: 'md', label: 'متوسطة', w: 70, h: 100 }),
  Object.freeze({ key: 'lg', label: 'كبيرة ٩×١١ سم', w: 84, h: 104 }),
  Object.freeze({ key: 'in4x3', label: '٤×٣ إنش', w: 76, h: 102 }),
  Object.freeze({ key: 'wide', label: '٦٩×٩٥', w: 69, h: 95 }),
]);
/** Every preset in both orientations, then the stickers. */
export const PRESET_VALUES = Object.freeze([...PRESETS.flatMap((p) => [`${p.key}-p`, `${p.key}-l`]), 'stickers']);
/** Layout of a new install. */
export const DEFAULT_LAYOUT = 'std-p';

const LEGACY = Object.freeze({ badge: 'std-p', 'badge-lg': 'md-p', cr80: 'std-l', 8: 'wide-l' });
const CUSTOM_RE = /^custom:(\d{1,3}(?:\.\d)?)x(\d{1,3}(?:\.\d)?)$/;
const COUNT_UNITS = Object.freeze({ one: 'بطاقة واحدة', two: 'بطاقتان', few: 'بطاقات', many: 'بطاقة' });
const STICKER = Object.freeze({ w: 48, h: 56 });
/** The custom range, one for the value and for the form: the holder's inside opening in mm. */
const inRange = (insideW, insideH) => insideW >= 45 && insideW <= 190 && insideH >= 45 && insideH <= 270;
const R1 = (n) => Math.round(n * 10) / 10;
const num = (n) => String(R1(n));

const customFits = new Map(); // custom key -> its content fits (checkLayout)

/**
 * The layout of a value: a preset with an orientation, 'custom:WxH' or 'stickers'. Legacy values map to their
 * equivalent ('badge' -> 'std-p', 'badge-lg' -> 'md-p', 'cr80' -> 'std-l', '8' -> 'wide-l'); anything unknown
 * is the standard portrait badge. `safeMm` is the badge's side margin (badgeBoxes); `qrMm` is an interim
 * field (qrSymbolMm, the old badges' QR box). A custom size whose content does not fit
 * (checkLayout) is the standard portrait badge too.
 * @param {string} value
 * @returns {import('../types.js').CardLayout}
 */
export function layoutOf(value) {
  const L = rawLayout(value);
  if (L.preset !== 'custom') return L;
  if (!customFits.has(L.key)) customFits.set(L.key, checkRaw(L).ok);
  return customFits.get(L.key) ? L : rawLayout(DEFAULT_LAYOUT);
}

/** layoutOf without the content check of custom sizes. */
function rawLayout(value) {
  const v = String(value ?? '');
  if (v === 'stickers') {
    return Object.freeze({
      key: 'stickers', preset: 'stickers', orient: 'p', cardW: STICKER.w, cardH: STICKER.h, kind: 'sticker', label: 'ملصقات',
      title: 'A4 — ٢٠ ملصقاً', units: { one: 'ملصق واحد', two: 'ملصقان', few: 'ملصقات', many: 'ملصقاً' },
      qrVersion: 4, minSymbolMm: MIN_QR_MM, qrMm: 38, safeMm: 3,
    });
  }
  const key = Object.hasOwn(LEGACY, v) ? LEGACY[v] : v;
  const m = CUSTOM_RE.exec(key);
  if (m) {
    const w = Number(m[1]), h = Number(m[2]);
    if (inRange(R1(w + 2), R1(h + 2)) && packSheet(w, h).length > 0) {
      return Object.freeze({
        key: `custom:${num(w)}x${num(h)}`, preset: 'custom', orient: w > h ? 'l' : 'p', cardW: w, cardH: h, kind: 'badge',
        label: 'مقاس مخصص', title: `مقاس مخصص — ${num(w)}×${num(h)} مم`, units: COUNT_UNITS,
        qrVersion: 4, minSymbolMm: MIN_QR_MM, qrMm: 38, safeMm: 3,
      });
    }
    return rawLayout(DEFAULT_LAYOUT);
  }
  const pm = /^([a-z0-9]+)-([pl])$/.exec(key);
  const preset = pm && PRESETS.find((p) => p.key === pm[1]);
  if (!preset) return rawLayout(DEFAULT_LAYOUT);
  const orient = pm[2];
  const [cardW, cardH] = orient === 'p' ? [preset.w, preset.h] : [preset.h, preset.w];
  const minSymbolMm = key === 'std-p' ? 30 : key === 'md-p' ? 40 : MIN_QR_MM;
  return Object.freeze({
    key, preset: preset.key, orient, cardW, cardH, kind: 'badge', label: preset.label,
    title: `${preset.label} — ${orient === 'p' ? 'عمودي' : 'أفقي'}`, units: COUNT_UNITS,
    qrVersion: 4, minSymbolMm, qrMm: key === 'md-p' ? 50.6 : 37.5, safeMm: key === 'std-p' ? 2.6 : 3,
  });
}

/**
 * The settings patch that moves a stored legacy layout to its equivalent; null when nothing changes. The
 * landscape wallet cards ('cr80', '8') had no punch band, so they also turn the punch mark off.
 * @param {string} value
 * @returns {{cardLayout: string, cardPunchMark?: false}|null}
 */
export function legacyLayoutPatch(value) {
  const v = String(value);
  if (!Object.hasOwn(LEGACY, v)) return null;
  const to = LEGACY[v];
  return v === 'cr80' || v === '8' ? { cardLayout: to, cardPunchMark: false } : { cardLayout: to };
}

/**
 * A custom size from the holder's inside opening (mm): the printed card is 2 mm smaller each way. Accepted only
 * when every punch × photo × halaqa combination meets the hard rules (checkLayout).
 * @param {number} insideW 45-190
 * @param {number} insideH 45-270
 * @returns {{ok: true, value: string}|{ok: false, reason: string}}
 */
export function parseCustom(insideW, insideH) {
  const w = Number(insideW), h = Number(insideH);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 45 || h < 45) return { ok: false, reason: 'المقاس صغير جداً على محتوى البطاقة' };
  if (w > 190 || h > 270) return { ok: false, reason: 'المقاس أكبر من أن يُطبع على ورقة A4' };
  const pw = R1(w - 2), ph = R1(h - 2);
  if (!packSheet(pw, ph).length) return { ok: false, reason: 'المقاس أكبر من أن يُطبع على ورقة A4' };
  const value = `custom:${num(pw)}x${num(ph)}`;
  const fits = checkLayout(value);
  return fits.ok ? { ok: true, value } : fits;
}

/**
 * Pack cards of cardW x cardH onto the A4 sheet inside the 5 mm margins: k upright strips on top, then strips of
 * cards turned by 90 degrees in what is left; the most cards win, a tie goes to the fewest strips. The block is
 * centred; each strip is centred and its cards share edges. Slot order: strips top to bottom, each strip from
 * the right (RTL).
 * @param {number} cardW
 * @param {number} cardH
 * @returns {import('../types.js').Slot[]} w/h are the footprint on the sheet; rot 90 = the card is turned
 */
export function packSheet(cardW, cardH) {
  const EPS = 1e-9;
  const nU = Math.floor((AREA_W + EPS) / cardW), nR = Math.floor((AREA_W + EPS) / cardH);
  let best = null;
  for (let k = 0; k <= Math.floor((AREA_H + EPS) / cardH); k++) {
    const r = Math.floor((AREA_H - k * cardH + EPS) / cardW);
    const count = k * nU + r * nR;
    const strips = (nU ? k : 0) + (nR ? r : 0);
    if (!count) continue;
    if (!best || count > best.count || (count === best.count && strips < best.strips)) best = { k: nU ? k : 0, r: nR ? r : 0, count, strips };
  }
  if (!best) return [];
  const rows = [
    ...Array.from({ length: best.k }, () => ({ n: nU, w: cardW, h: cardH, rot: 0 })),
    ...Array.from({ length: best.r }, () => ({ n: nR, w: cardH, h: cardW, rot: 90 })),
  ];
  let y = (PAGE_MM.h - rows.reduce((t, s) => t + s.h, 0)) / 2;
  const out = [];
  for (const s of rows) {
    const x0 = (PAGE_MM.w - s.n * s.w) / 2;
    for (let c = 0; c < s.n; c++) out.push({ x: x0 + (s.n - 1 - c) * s.w, y, w: s.w, h: s.h, rot: s.rot });
    y += s.h;
  }
  return out;
}

const packed = new Map();
const slotsOf = (L) => {
  const id = `${L.cardW}x${L.cardH}`;
  if (!packed.has(id)) packed.set(id, Object.freeze(packSheet(L.cardW, L.cardH)));
  return packed.get(id);
};

/**
 * Cards per A4 sheet in this layout.
 * @param {string} value
 * @returns {number}
 */
export const perPage = (value) => slotsOf(layoutOf(value)).length;

/**
 * A4 pages needed for `n` cards (a single card always prints on its own sheet).
 * @param {number} n
 * @param {string} value layout value
 * @param {{single?: boolean}} [opts]
 * @returns {number}
 */
export function sheetCount(n, value, { single = false } = {}) {
  if (!n) return 0;
  return single ? 1 : Math.ceil(n / perPage(value));
}

/**
 * Card boxes on the page in mm from its top-left corner, in RTL reading order within each strip. `single`: one
 * upright slot centred on the page.
 * @param {string} value layout value
 * @param {{single?: boolean}} [opts]
 * @returns {import('../types.js').Slot[]}
 */
export function cardSlots(value, { single = false } = {}) {
  const L = layoutOf(value);
  if (single) return [{ x: (PAGE_MM.w - L.cardW) / 2, y: (PAGE_MM.h - L.cardH) / 2, w: L.cardW, h: L.cardH, rot: 0 }];
  return slotsOf(L).map((s) => ({ ...s }));
}

const GAP = 1.5; // crop mark distance from the cut line's end (mm)
const LEN = 5; // crop mark length (mm)

/** Strips (runs of slots sharing a y) of a slot list. */
function stripsOf(slots) {
  const out = [];
  for (const s of slots) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.y - s.y) < 1e-9) { last.x0 = Math.min(last.x0, s.x); last.x1 = Math.max(last.x1, s.x + s.w); last.cols.push(s); }
    else out.push({ y: s.y, y1: s.y + s.h, x0: s.x, x1: s.x + s.w, cols: [s] });
  }
  return out;
}

/**
 * Short crop-mark lines in the page margins continuing the cut lines of the strips in use: the column cuts of
 * the first and last strip, and the strip boundaries. Marks keep 1.5 mm from the cut and are shortened to the
 * margin (cards stay 5 mm inside the page, so every mark is at least 3 mm long). `count`: cards on this sheet (a partly filled last sheet only
 * marks the strips in use).
 * @param {string} value layout value
 * @param {{single?: boolean, count?: number}} [opts]
 * @returns {{x1: number, y1: number, x2: number, y2: number}[]} millimetres
 */
export function cropMarks(value, { single = false, count = Infinity } = {}) {
  const all = cardSlots(value, { single });
  const used = single ? all : all.slice(0, Math.max(1, Math.min(all.length, Math.ceil(Number(count)) || all.length)));
  const strips = stripsOf(all);
  const lastUsed = stripsOf(used).length - 1;
  const inUse = strips.slice(0, lastUsed + 1);
  const out = [];
  const vert = (x, edgeY, dir) => { // dir -1: above the first strip, +1: below the last
    const room = dir < 0 ? edgeY : PAGE_MM.h - edgeY;
    const a = edgeY + dir * GAP, b = edgeY + dir * (GAP + Math.min(LEN, room - GAP));
    out.push({ x1: x, y1: Math.min(a, b), x2: x, y2: Math.max(a, b) });
  };
  const horiz = (y, edgeX, dir) => {
    const room = dir < 0 ? edgeX : PAGE_MM.w - edgeX;
    const a = edgeX + dir * GAP, b = edgeX + dir * (GAP + Math.min(LEN, room - GAP));
    out.push({ x1: Math.min(a, b), y1: y, x2: Math.max(a, b), y2: y });
  };
  const first = inUse[0], last = inUse[inUse.length - 1];
  for (const [strip, edgeY, dir] of [[first, first.y, -1], [last, last.y1, 1]]) {
    const xs = new Set(strip.cols.flatMap((s) => [s.x, s.x + s.w]));
    for (const x of xs) vert(x, edgeY, dir);
  }
  const boundaries = [first.y, ...inUse.slice(1).map((s) => s.y), last.y1];
  boundaries.forEach((y, i) => {
    const above = inUse[i - 1], below = inUse[i];
    const near = [above, below].filter(Boolean);
    horiz(y, Math.min(...near.map((s) => s.x0)), -1);
    horiz(y, Math.max(...near.map((s) => s.x1)), 1);
  });
  return out;
}

/**
 * Printed size (mm) of a QR symbol with `modules` modules per side in this layout's QR box (the box
 * includes the 4-module quiet zone on each side).
 * @param {import('../types.js').CardLayout} layout
 * @param {number} modules
 * @returns {number}
 */
export function qrSymbolMm(layout, modules) {
  return symbolMmInBox(layout.qrMm, modules);
}

/** Height of the lanyard-safe band at the top of a badge (mm): only the punch-hole guide is drawn there. */
export const BADGE_BAND_MM = 8;
/** Line height of badge names, as a multiple of the font size (printed card and PNG). */
export const BADGE_NAME_LH = 1.22;

const EDGE_MM = 1.5; // content keeps this far from the bottom edge
const QR_MODULES = 33; // version 4, the smallest version a badge uses
const MIN_NAME_W = 25; // narrowest name box (mm); the 70 × 100 badge's name beside the photo is 25.8
const MAX_PHOTO_MM = 36; // the 70 × 100 badge's photo; larger cards give the extra room to the QR
const MIN_BRAND_W = 12; // narrowest text box for the mosque name in the brand panel (mm)
const MIN_SIDE_PANEL_W = 28; // landscape: narrower than this, the brand panel beside the photo becomes a row above it
const LH_TAG_W = 14; // landscape 'LH': narrowest halaqa tag beside the photo (mm)
const LH_MIN_PHOTO = 12; // landscape 'LH': a smaller photo is dropped
/**
 * Smallest printed mosque name (mm) on a landscape badge and on a portrait badge larger than md-p (short side over
 * 70 mm); the «رجال الفجر» line goes before the name gets smaller, and a short panel grows to hold two lines of it.
 */
export const BRAND_MIN_MM = 2.2;
const TOO_SMALL = 'المقاس صغير جداً على محتوى البطاقة';
const QR_TOO_SMALL = 'رمز QR سيكون أصغر من أن يُقرأ';

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const lerp = (a, b, t) => a + (b - a) * t;
/** QR box (quiet zone included) whose version-4 symbol is `symbolMm`. */
const qrBoxFor = (symbolMm) => (symbolMm * (QR_MODULES + 2 * QUIET)) / QR_MODULES;
const boxOverlap = (a, b) => a.x < b.x + b.w - 1e-9 && b.x < a.x + a.w - 1e-9 && a.y < b.y + b.h - 1e-9 && b.y < a.y + a.h - 1e-9;
const boxWithin = (a, c) => a.x >= c.x - 1e-9 && a.y >= c.y - 1e-9 && a.x + a.w <= c.x + c.w + 1e-9 && a.y + a.h <= c.y + c.h + 1e-9;

/**
 * Portrait: the photo top-right beside the brand panel, the QR low and centred, the id under it. The standard
 * arrangement ('A', 54 × 85.6) runs the name below the photo at full width, the halaqa pill inside the panel;
 * when the QR then leaves the name no room ('B', 70 × 100) the panel, name and halaqa stack beside the photo and
 * the QR takes the room under it. Without a photo ('H'): a brand header across the card, name, halaqa, QR.
 * Proportions follow the two hand-tuned badges, `t` going from 0 (54 mm wide) to 1 (70 mm and wider).
 */
function portrait(L, { photo, halaqa }, c) {
  const { W, p, t, top, nameNeed, qrMin, idH, idGap } = c;
  const cw = W - 2 * p;
  const id = { x: p, y: L.cardH - idGap - idH, w: cw, h: idH };
  const qrBottom = id.y - 0.2;
  const qrAt = (q) => ({ x: (W - q) / 2, y: qrBottom - q, w: q, h: q });
  const full = { x: p, y: top, w: cw, h: id.y + idH - top };
  if (cw < qrMin - 1e-9) return { issue: 'qr' };
  if (photo) {
    const ph = Math.min(MAX_PHOTO_MM, W * lerp(26 / 54, 36 / 70, t));
    const pbox = { x: W - p - ph, y: top, w: ph, h: ph };
    const colW = pbox.x - 2.2 - p;
    const nameY = top + ph + 0.5;
    // 'A': the logo panel beside the photo (the same height), the mosque name and «رجال الفجر» in a row under
    // both, the student's name under that row
    const phA = Math.min(MAX_PHOTO_MM, W * lerp(21 / 54, 30 / 70, t));
    const pboxA = { x: W - p - phA, y: top, w: phA, h: phA };
    const brandRow = { x: p, y: top + phA + 0.6, w: cw, h: lerp(4.6, 5.2, t) };
    const nameYA = brandRow.y + brandRow.h + 0.3;
    const arrA = (q) => {
      const qr = qrAt(q);
      const name = { x: p, y: nameYA, w: cw, h: qr.y - 0.2 - nameYA };
      if (name.h < nameNeed - 1e-9) return null;
      const panel = { x: p, y: top, w: pboxA.x - 2.2 - p, h: phA };
      const hal = halaqa ? { x: panel.x + 1, y: panel.y + panel.h - 7.2, w: panel.w - 2, h: 6 } : null; // inside the panel, 2 lines
      return { arr: 'A', b: { photo: pboxA, panel, brand: brandRow, name, halaqa: hal, qr, id, text: full } };
    };
    const a = arrA(Math.min(cw, Math.max(qrMin, W * (37.5 / 54))));
    if (a) return a;
    const qB = Math.min(cw, qrBottom - (top + ph) - 0.1);
    if (qB >= qrMin - 1e-9) {
      // the short panel: logo and two lines of the mosque name (on a card with a floor: two lines at its largest size)
      const panel = { x: p, y: top, w: colW, h: c.brandMin ? bPanelHFor(bBrandMaxFor(colW, c.grow, c.brandMin)) : 13.2 * (ph / 36) };
      const hal = halaqa ? { x: p, y: top + ph - 7, w: colW, h: 7 } : null; // up to 2 lines
      const y = panel.y + panel.h + 0.6;
      const name = { x: p, y, w: colW, h: (hal ? hal.y - 0.4 : top + ph) - y };
      if (name.h >= nameNeed - 1e-9) {
        return { arr: 'B', b: { photo: pbox, panel, name, halaqa: hal, qr: qrAt(qB), id, text: { x: p, y: top, w: colW, h: ph } } };
      }
    }
    const qShrunk = qrBottom - 0.2 - nameYA - nameNeed;
    return (qShrunk >= qrMin - 1e-9 && arrA(qShrunk)) || { issue: 'small' };
  }
  const panel = { x: p, y: top, w: cw, h: c.headerH };
  const halH = lerp(4, 4.6, t);
  const nameY = panel.y + panel.h + 1;
  const arrH = (nameH) => {
    const name = { x: p, y: nameY, w: cw, h: nameH };
    const hal = halaqa ? { x: p, y: nameY + nameH + 0.4, w: cw, h: halH } : null;
    const q = Math.min(cw, W * lerp(46 / 54, 56 / 70, t), qrBottom - ((hal || name).y + (hal || name).h) - 0.5);
    return q >= qrMin - 1e-9 ? { arr: 'H', b: { photo: null, panel, name, halaqa: hal, qr: qrAt(q), id, text: full } } : null;
  };
  return arrH(lerp(11, 13, t) + (halaqa ? 0 : halH)) || arrH(nameNeed) || { issue: 'small' };
}

/**
 * Landscape: the QR on the left at the full content height (at most 55% of the width), the text column on its
 * right, the id at its bottom. With a photo: the photo top-right beside the brand panel ('L') when that panel is
 * at least 28 mm wide; else ('LH') a brand row across the text column, the photo under it with the halaqa tag
 * beside it, and the name under the photo. Without a photo ('H'): a brand header, then the name and the halaqa.
 * The name (2 lines at its largest size) and the halaqa stay together, centred in the room left for them. A
 * photo that leaves the name no room is dropped (resolve).
 */
function landscape(L, { photo, halaqa }, c) {
  const { W, p, t, top, nameNeed, qrMin, idH, idGap } = c;
  const cw = W - 2 * p;
  const contentH = L.cardH - EDGE_MM - top;
  const q = Math.min(contentH, 0.55 * cw);
  if (q < qrMin - 1e-9) return { issue: 'qr' };
  const qr = { x: p, y: top + (contentH - q) / 2, w: q, h: q };
  const tx = p + q + 1.6, tw = W - p - tx;
  const id = { x: tx, y: L.cardH - idGap - idH, w: tw, h: idH };
  const textBottom = id.y - 0.4;
  const text = { x: tx, y: top, w: tw, h: id.y + idH - top };
  const halH = lerp(4, 4.6, t);
  const nameFull = 2 * c.nameTop * BADGE_NAME_LH; // two lines at the largest name size
  // the name and the halaqa under it as one block, centred between y0 and textBottom
  const block = (y0) => {
    const room = textBottom - y0;
    const nameH = Math.min(nameFull, room - (halaqa ? halH + 0.4 : 0));
    const y = y0 + (room - nameH - (halaqa ? halH + 0.4 : 0)) / 2;
    return { name: { x: tx, y, w: tw, h: nameH }, hal: halaqa ? { x: tx, y: y + nameH + 0.4, w: tw, h: halH } : null };
  };
  let arr, pbox = null, panel, name, hal;
  const colPh = Math.min(MAX_PHOTO_MM, 0.45 * tw);
  if (!photo) {
    arr = 'H';
    panel = { x: tx, y: top, w: tw, h: c.headerH };
    ({ name, hal } = block(panel.y + panel.h + 1));
  } else if (tw - colPh - 2.2 >= MIN_SIDE_PANEL_W - 1e-9) {
    arr = 'L';
    pbox = { x: W - p - colPh, y: top, w: colPh, h: colPh };
    panel = { x: tx, y: top, w: pbox.x - 2.2 - tx, h: colPh };
    ({ name, hal } = block(top + colPh + 0.5));
  } else {
    arr = 'LH';
    panel = { x: tx, y: top, w: tw, h: c.headerH };
    const py = panel.y + panel.h + 0.8;
    const ph = Math.min(MAX_PHOTO_MM, tw - LH_TAG_W - 1.6, textBottom - py - Math.max(nameNeed, Math.min(nameFull, 0.5 * (textBottom - py))) - 0.5);
    if (ph < LH_MIN_PHOTO - 1e-9) return { issue: 'small' };
    // the photo and the name right under it (2 lines at its largest), centred between the brand row and the id
    const nameH = Math.min(nameFull, textBottom - py - ph - 0.5);
    const y0 = py + (textBottom - py - ph - 0.5 - nameH) / 2;
    // with a halaqa the photo sits on the right and the tag beside it; without one the photo is centred
    pbox = { x: halaqa ? W - p - ph : tx + (tw - ph) / 2, y: y0, w: ph, h: ph };
    const tagH = Math.min(ph, 12); // up to 3 lines, beside the photo's lower edge (right above the name)
    hal = halaqa ? { x: tx, y: y0 + ph - tagH, w: pbox.x - 1.6 - tx, h: tagH } : null;
    name = { x: tx, y: y0 + ph + 0.5, w: tw, h: nameH };
  }
  if (name.h < nameNeed - 1e-9) return { issue: 'small' };
  return { arr, b: { photo: pbox, panel, name, halaqa: hal, qr, id, text } };
}

/** Where a card sits between the standard (0, short side 54 mm) and the large badge (1, 70 mm or more). */
const scaleOf = (L) => clamp((Math.min(L.cardW, L.cardH) - 54) / 16, 0, 1);
/**
 * The mosque name's floor (mm), 0 for none: every landscape badge, and the portrait badges larger than md-p. The
 * short side decides (over 70 mm, where fonts start to grow): `t` stops at 1 at 70 mm, so it cannot tell md-p
 * from lg-p, and md-p keeps its hand-tuned brand sizes.
 */
const brandMinOf = (L) => (L.orient === 'l' || Math.min(L.cardW, L.cardH) > 70 + 1e-9 ? BRAND_MIN_MM : 0);

/**
 * The boxes of one option set, without degrading: {b, arr, t, issue: null|'qr'|'small'}. `small`: use the
 * standard badge's proportions (t = 0) whatever the size; the name's minimum font size still follows the size.
 */
/**
 * A portrait badge with a photo larger than the standard one: the standard badge's arrangement ('A': the tall
 * brand panel with the big logo, the mosque name and «رجال الفجر», the name under the photo), every box and font
 * scaled by the same factor `k` (the height that fits), the panel, the name and the id stretched to the width.
 * Null when the card is not larger, or the scaled boxes break a hard rule (compose then falls back).
 */
function scaledStd(L, { halaqa, punch }, c) {
  const S = rawLayout(DEFAULT_LAYOUT);
  if (L.orient === 'l' || L.key === S.key || L.cardW <= S.cardW + 1e-9) return null;
  const s = compose(S, { photo: true, halaqa, punch }, true);
  if (!s.b || s.arr !== 'A') return null;
  const W = L.cardW, H = L.cardH, sTop = punch ? BADGE_BAND_MM + 0.8 : S.safeMm, top = c.top;
  const k = Math.min(W / S.cardW, (H - top) / (S.cardH - sTop));
  if (k <= 1 + 1e-9) return null;
  const sb = s.b, p = Math.max(L.safeMm, S.safeMm * k);
  // bottom up: the id, the QR (never under the size's floor: md-p 40 mm), the name; the photo and the panel
  // take k too, or less when a larger QR floor needs the room
  const idH = sb.id.h * k;
  const id = { x: p, y: H - (S.cardH - sb.id.y) * k, w: W - 2 * p, h: idH };
  const q = Math.min(W - 2 * p, Math.max(sb.qr.w * k, qrBoxFor(Math.max(MIN_QR_MM, L.minSymbolMm))));
  const qr = { x: (W - q) / 2, y: id.y - (sb.id.y - sb.qr.y - sb.qr.h) * k - q, w: q, h: q };
  const nameMin = Math.max(c.nameMin, sb.nameMin * k); // (3.2 mm on a card 70 mm and wider)
  const nameH = Math.max(sb.name.h * k, 2 * nameMin * BADGE_NAME_LH);
  const nameY = qr.y - (sb.qr.y - sb.name.y - sb.name.h) * k - nameH;
  const kp = Math.min(k, (nameY - top) / (sb.name.y - sTop), MAX_PHOTO_MM / sb.photo.w);
  const Y = (y) => top + (y - sTop) * kp;
  const ph = sb.photo.w * kp;
  const photoB = { x: W - p - ph, y: Y(sb.photo.y), w: ph, h: ph };
  const gap = (sb.photo.x - sb.panel.x - sb.panel.w) * k;
  const panel = { x: p, y: Y(sb.panel.y), w: photoB.x - gap - p, h: sb.panel.h * kp };
  const name = { x: p, y: nameY, w: W - 2 * p, h: nameH };
  const brand = { x: p, y: Y(sb.brand.y), w: W - 2 * p, h: sb.brand.h * kp };
  const hal = sb.halaqa ? { x: panel.x + (sb.halaqa.x - sb.panel.x) * kp, y: Y(sb.halaqa.y), w: panel.w - (sb.panel.w - sb.halaqa.w) * kp, h: sb.halaqa.h * kp } : null;
  const band = punch ? { x: 0, y: 0, w: W, h: BADGE_BAND_MM } : null;
  const hole = punch ? { x: W / 2 - 6.5, y: 2.4, w: 13, h: 3.2 } : null;
  const b = {
    band, hole, photo: photoB, panel, brand, name, halaqa: hal, qr, id, text: { x: p, y: top, w: W - 2 * p, h: id.y + idH - top },
    panelMode: 'column', nameMax: sb.nameMax * k, nameMin, degraded: false, arr: 'A', t: 0, grow: k,
  };
  const issue = issueOf(L, b, 'A', { halaqa, punch }, { ...c, t: 0, nameNeed: 2 * b.nameMin * BADGE_NAME_LH });
  return issue ? null : { b, arr: 'A', t: 0, issue: null };
}

function compose(L, { photo, halaqa, punch }, small = false) {
  if (photo && !small) {
    const top = punch ? BADGE_BAND_MM + 0.8 : L.safeMm;
    const sc = scaledStd(L, { halaqa, punch }, { top, nameMin: lerp(2.9, 3.2, scaleOf(L)), nameNeed: 2 * lerp(2.9, 3.2, scaleOf(L)) * BADGE_NAME_LH, brandMin: brandMinOf(L) });
    if (sc) return sc;
  }
  const W = L.cardW, S = Math.min(L.cardW, L.cardH);
  const t = small ? 0 : scaleOf(L);
  const grow = small ? 1 : Math.max(1, Math.sqrt(S / 70)); // beyond 70 mm, fonts and the header grow gently
  const nameMin = lerp(2.9, 3.2, scaleOf(L));
  const c = {
    W, t, p: L.safeMm, top: punch ? BADGE_BAND_MM + 0.8 : L.safeMm, nameMin, nameNeed: 2 * nameMin * BADGE_NAME_LH,
    qrMin: qrBoxFor(Math.max(MIN_QR_MM, L.minSymbolMm)), idH: lerp(2.6, 2.8, t), idGap: lerp(1.6, 1.5, t),
    headerH: lerp(9.5, 11, t) * grow, brandMin: brandMinOf(L), grow,
    nameTop: (photo ? lerp(5.2, 6, t) : lerp(6.5, 8, t)) * grow, // the name's largest size before fitting its box
  };
  const r = (L.orient === 'l' ? landscape : portrait)(L, { photo, halaqa }, c);
  if (r.issue) return { b: null, arr: null, t, issue: r.issue };
  const band = punch ? { x: 0, y: 0, w: W, h: BADGE_BAND_MM } : null;
  const hole = punch ? { x: W / 2 - 6.5, y: 2.4, w: 13, h: 3.2 } : null; // standard 13 × 3 mm badge slot, centred in the band
  const maxBase = (r.b.photo ? lerp(5.2, 6, t) : lerp(6.5, 8, t)) * grow;
  const nameMax = clamp(Math.min(maxBase, r.b.name.h / BADGE_NAME_LH), nameMin, 10);
  const b = { band, hole, ...r.b, panelMode: r.b.photo && r.arr !== 'LH' ? 'column' : 'header', nameMax, nameMin, degraded: false, arr: r.arr, t, grow };
  return { b, arr: r.arr, t, issue: issueOf(L, b, r.arr, { halaqa, punch }, c) };
}

/** The hard rules (Global Constraints) on one set of boxes: null when met, else 'qr' or 'small'. */
function issueOf(L, b, arr, { halaqa, punch }, c) {
  if (symbolMmInBox(b.qr.w, QR_MODULES) < Math.max(MIN_QR_MM, L.minSymbolMm) - 1e-9) return 'qr';
  const safe = { x: L.safeMm, y: punch ? BADGE_BAND_MM : EDGE_MM, w: L.cardW - 2 * L.safeMm, h: L.cardH - EDGE_MM - (punch ? BADGE_BAND_MM : EDGE_MM) };
  const boxes = [b.photo, b.panel, b.brand, b.name, b.halaqa, b.qr, b.id].filter(Boolean);
  if (boxes.some((x) => !(x.w > 0 && x.h > 0) || !boxWithin(x, safe))) return 'small';
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const pair = [boxes[i], boxes[j]];
    if (b.halaqa && pair.includes(b.panel) && pair.includes(b.halaqa) && boxWithin(b.halaqa, b.panel)) continue; // the pill inside the panel
    if (boxOverlap(boxes[i], boxes[j])) return 'small';
  }
  if (b.name.h < c.nameNeed - 1e-9 || b.name.w < MIN_NAME_W - 1e-9) return 'small';
  const bb = brandOf(b, arr, c.t, halaqa, c.brandMin);
  if (bb.w < MIN_BRAND_W - 1e-9 || bb.h < bb.min * bb.lh - 1e-9) return 'small';
  return null;
}

/**
 * Degrade before refusing. When the size's own proportions break a hard rule, the standard badge's proportions
 * are tried (so a larger card never fails where a smaller one fits); then the photo is dropped (the same as
 * photos off for cards). {L, b, arr, t, issue}
 */
function resolve(L, { photo = true, halaqa = true, punch = true } = {}) {
  if (L.kind !== 'badge') L = rawLayout(DEFAULT_LAYOUT);
  const o = { photo: !!photo, halaqa: !!halaqa, punch: !!punch };
  const tryBoth = (opts) => { const r = compose(L, opts); return r.issue ? compose(L, opts, true) : r; };
  const r = tryBoth(o);
  if (!o.photo || !r.issue) return { L, ...r };
  const d = tryBoth({ ...o, photo: false });
  return { L, ...d, b: d.b && { ...d.b, degraded: true } };
}

/**
 * Content boxes of a badge, in mm from the card's top-left corner, for any badge size and orientation. Shared
 * by the printed card (views/cards.js) and the PNG (ui/board-canvas.js), so both look the same.
 * - `punch`: the 8 mm lanyard band with the hole guide on top; off, the content uses the whole card.
 * - `photo: true`: the photo (or initials) beside a night-blue brand panel (logo + mosque name). When the photo
 *   would break a hard rule on this size it is dropped (`degraded: true`), the same as `photo: false`: no photo
 *   box, a brand header, a bigger name and QR.
 * - `halaqa`: room for the halaqa pill (only when it is shown and the student has one); null otherwise.
 * - Portrait: the QR low and centred. Landscape: the QR on the left, the text column on its right (`text`).
 * Every option set of an accepted size meets the hard rules (checkLayout). Legacy values work ('badge',
 * 'badge-lg'); a sticker value gets the standard badge.
 * @param {string} value a layout value
 * @param {{photo?: boolean, halaqa?: boolean, punch?: boolean}} [opts]
 * @returns {{band: Box|null, hole: Box|null, photo: Box|null, panel: Box, panelMode: 'column'|'header', name: Box,
 *   nameMax: number, nameMin: number, halaqa: Box|null, qr: Box, id: Box, text: Box, degraded: boolean,
 *   arr: 'A'|'B'|'L'|'LH'|'H', t: number, grow: number}}
 *   nameMax/nameMin: largest/smallest name font size (mm); text: the column the name belongs to; arr: the
 *   arrangement (A: portrait, name under the photo; B: portrait, name beside the photo; L: landscape, brand panel
 *   beside the photo; LH: landscape, brand row above the photo; H: brand header, no photo); t: 0 (standard
 *   badge proportions) to 1 (70 mm wide and more); grow: font
 *   growth beyond 70 mm (1 up to 70 mm)
 * @typedef {{x: number, y: number, w: number, h: number}} Box
 */
export function badgeBoxes(value, opts = {}) {
  return resolve(layoutOf(value), opts).b;
}

/**
 * Whether every punch × photo × halaqa combination of a layout meets the hard rules (after dropping the photo
 * where needed). Refusal texts are the user-facing ones.
 * @param {string} value
 * @returns {{ok: true}|{ok: false, reason: string}}
 */
export function checkLayout(value) {
  return checkRaw(rawLayout(value));
}

function checkRaw(L) {
  if (L.kind !== 'badge') return { ok: true };
  let small = false;
  for (const punch of [true, false]) for (const photo of [true, false]) for (const halaqa of [true, false]) {
    const { issue } = resolve(L, { punch, photo, halaqa });
    if (issue === 'qr') return { ok: false, reason: QR_TOO_SMALL };
    if (issue) small = true;
  }
  return small ? { ok: false, reason: TOO_SMALL } : { ok: true };
}

/**
 * Printed size (mm) of a QR symbol with `modules` modules per side in a QR box of `boxMm` (the box includes the
 * 4-module quiet zone on each side).
 * @param {number} boxMm
 * @param {number} modules
 * @returns {number}
 */
export function symbolMmInBox(boxMm, modules) {
  return (boxMm * modules) / (modules + 2 * QUIET);
}

// 'B' panel (the short panel beside the photo) on a card with a mosque-name floor: such a card is over 70 mm wide,
// so its photo is the full 36 mm and the panel's logo stays the md-p one (5.4 mm, 7.4 mm with the padding); the
// extra height goes to two lines of the name.
const B_LOGO_ROOM = 7.4 + 0.6; // logo + padding, then the logo↔text gap (mm)
const B_LH = 1.2;
/** Height (mm) of a floored 'B' panel whose brand box holds two lines at `size`. */
const bPanelHFor = (size) => B_LOGO_ROOM + 2 * size * B_LH;
/**
 * Largest mosque name (mm) in a floored 'B' panel `panelW` wide: md-p's 2.2 mm, grown like the card's fonts
 * (`grow`) and with the square root of the extra panel width (a wider panel fits a longer line at a larger size),
 * at most 3.2 mm (the large badge's student-name floor, so the mosque name never outgrows the student's).
 */
const bBrandMaxFor = (panelW, grow, floor) => clamp(2.2 * grow * Math.sqrt(panelW / 25.8), floor, 3.2);

/** Room for the mosque name in a panel arrangement (see badgeBrandBox); `floor`: its smallest size (brandMinOf), 0 for none. */
function brandOf(b, arr, t, halaqa, floor = 0) {
  const P = b.panel;
  if (arr === 'H' || arr === 'LH') {
    const f = P.h / lerp(9.5, 11, t);
    const logo = lerp(7, 8.5, t) * f;
    const min = floor || 1.7;
    return { mode: 'header', w: P.w - 4.8 - logo - 2, h: P.h - 1.6, max: Math.max(min, lerp(2.9, 3.4, t) * f), min, lines: 2, logo, gap: 2, lh: 1.25, product: false };
  }
  if (arr === 'B') {
    // the short panel beside the photo: a smaller logo leaves two clear lines for the name
    if (floor) {
      return { mode: 'column', w: P.w - 2.4, h: P.h - B_LOGO_ROOM, max: bBrandMaxFor(P.w, b.grow, floor), min: floor, lines: 2, logo: 5.4, gap: 0.6, lh: B_LH, product: false };
    }
    const f = P.h / 13.2;
    return { mode: 'column', w: P.w - 2.4, h: P.h - 7.4 * f - 0.6, max: clamp(2.2 * f, 1.5, 4), min: 1.5, lines: 2, logo: 5.4 * f, gap: 0.6, lh: B_LH, product: false };
  }
  if (arr === 'A' && b.brand) {
    // the panel holds the logo alone (and the halaqa line under it); the mosque name and «رجال الفجر» go in the
    // row under the photo: one line, `max` from the row's height, `logo` the panel's square less its padding
    const R = b.brand, f = R.h / 4.6;
    const logo = halaqa && b.halaqa ? P.h - 1.4 - 7.4 - 0.6 : Math.min(P.h, P.w) - 2.4 * f;
    const min = floor || 1.8;
    return { mode: 'row', w: R.w - 2.4 * f, h: R.h, max: Math.max(min, (R.h - 0.6 * f) / 1.2), min, lines: 1, logo, gap: 1.6 * f, lh: 1.2, product: true };
  }
  // 'A' (portrait, the halaqa pill inside the panel when shown) and 'L' (landscape, the pill under the name)
  const f = clamp(P.h / 26, 0.4, 1.6);
  const max = clamp(2.5 * f, 1.8, 4);
  const min = floor || 1.6;
  const top = Math.max(min, max);
  if (arr === 'A' && halaqa && b.halaqa) {
    const h = P.h - 1.4 - 7 * f - 7.4 - 0.9; // logo, then the 7.4 mm reserved for the pill
    return { mode: 'column', w: P.w - 2.4, h, max: top, min, lines: clamp(Math.floor(h / (min * 1.25)), 1, 3), logo: 7 * f, gap: 0.9, lh: 1.25, product: false };
  }
  const h = P.h - (2.8 + 9 + 1.2) * f;
  const lines = clamp(Math.floor(h / (min * 1.28)), 1, 4);
  return { mode: 'column', w: P.w - 2.4, h, max: top, min, lines, logo: 9 * f, gap: 1.2 * f, lh: 1.28, product: h - 3.6 >= 2 * top * 1.28 - 1e-9 };
}

/**
 * Room for the mosque name inside a badge's brand panel (mm), shared by the printed card and the PNG so a long
 * name (four words or more) shrinks and wraps the same way in both, instead of running out of the panel:
 * `w`/`h` text box, `max`/`min` font size, `lines` most lines, `logo` logo size, `gap` logo↔text gap, `lh` line
 * height; `product` true when the «رجال الفجر» line still fits under a name of `nameLines` lines.
 * @param {string} value a layout value
 * @param {{photo?: boolean, halaqa?: boolean, punch?: boolean}} [opts]
 */
export function badgeBrandBox(value, opts = {}) {
  const r = resolve(layoutOf(value), opts);
  const { halaqa = true } = opts;
  return brandOf(r.b, r.arr, r.t, !!halaqa, brandMinOf(r.L));
}

// ---------- card back (as in 1.6–1.8): the mosque brand, «تواصلوا معنا», the mosque page's QR and the phone bar ----------

const BACK_TEXT_MM = 5; // the label under the QR («صفحة المسجد»)
/** Smallest QR on a back (mm, quiet zone included). */
export const BACK_MIN_QR_MM = 15;
/** Smallest printed module of the back QR a phone reads well (mm); the QR box holds modules + 8 (the quiet zone). */
export const BACK_MIN_MODULE_MM = 0.25;
const BACK_TITLE_MM = 4.5; // «تواصلوا معنا» with its margins
// From the roomiest back to the most compact: header height, title shown, phone bar height.
// No «تواصلوا معنا» title since 1.10.6: the room goes to the QR.
const BACK_STEPS = [{ head: 9, title: false, bar: 7.5 }, { head: 7, title: false, bar: 6 }];

/**
 * Best grid for `n` QR codes in a w×h mm area: the column count giving the largest QR.
 * @param {number} n @param {number} w @param {number} h @param {number} maxQr
 * @returns {{cols: number, qr: number}}
 */
export function backGrid(n, w, h, maxQr) {
  let best = { cols: 1, qr: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const qr = Math.min(w / cols - 2, h / rows - BACK_TEXT_MM - 1.5, maxQr);
    if (qr > best.qr + 0.01) best = { cols, qr };
  }
  return best;
}

/**
 * The boxes (mm) of a card back in any badge size and orientation (the 1.6–1.8 design): the band (punch on only),
 * the brand header, the title «تواصلوا معنا», the grid of `count` QR codes (since 1.10.4 one: the mosque page, up to
 * 40 mm) and the phone bar (`phone`). The QR stays at least 15 mm: the title goes first, then the header and bar get
 * smaller; as a last resort on the smallest cards the header goes too.
 * With `modules` (the QR's module count without the quiet zone, js/ui/qr.js qrMatrix(url).size) the QR must also give
 * BACK_MIN_MODULE_MM per module: the same steps in the same order, the first one big enough wins; when none is, the
 * one with the largest QR (never refused). Without it, only the 15 mm rule (as before).
 * @param {string} value layout value
 * @param {{count?: number, punch?: boolean, phone?: boolean, modules?: number}} [opts]
 * @returns {{band: Box|null, hole: Box|null, head: Box|null, title: Box|null, grid: Box|null, bar: Box|null,
 *   cols: number, qr: number, count: number}}
 */
export function backLayout(value, { count = 1, punch = true, phone = false, modules = 0 } = {}) {
  const L = layoutOf(value);
  const W = L.cardW, H = L.cardH, p = L.safeMm;
  const top = punch ? BADGE_BAND_MM + 0.8 : p;
  const build = (n, { head, title, bar }) => {
    const headBox = head ? { x: p, y: top, w: W - 2 * p, h: head } : null;
    const barBox = phone ? { x: p, y: H - p - bar, w: W - 2 * p, h: bar } : null;
    const titleBox = title ? { x: p, y: top + head + 0.6, w: W - 2 * p, h: BACK_TITLE_MM - 0.6 } : null;
    const gy = top + head + (title ? BACK_TITLE_MM : head ? 1.2 : 0);
    const grid = n ? { x: p, y: gy, w: W - 2 * p, h: (barBox ? barBox.y - 0.8 : H - p) - gy } : null;
    const g = n ? backGrid(n, grid.w, grid.h, n === 1 ? 48 : 32) : { cols: 1, qr: 0 };
    return { head: headBox, title: n ? titleBox : null, grid, bar: barBox, cols: g.cols, qr: g.qr, count: n };
  };
  const LAST = { head: 0, title: false, bar: 6 }; // the last resort: no header
  const need = Math.max(BACK_MIN_QR_MM, modules > 0 ? BACK_MIN_MODULE_MM * (modules + 8) : 0);
  let r = null;
  if (count < 1) r = build(0, BACK_STEPS[0]);
  for (let n = count; n >= 1 && !r; n--) {
    for (const step of n === count ? BACK_STEPS : BACK_STEPS.slice(-1)) {
      const c = build(n, step);
      if (c.qr >= need - 1e-9) { r = c; break; }
    }
  }
  if (!r && modules > 0) {
    // A dense QR no step gives enough room: the no-header step when it does, else the largest QR of all the steps.
    const all = [...BACK_STEPS, LAST].map((step) => build(1, step));
    r = all.find((c) => c.qr >= need - 1e-9) || all.reduce((a, b) => (b.qr > a.qr + 1e-9 ? b : a));
  }
  r ||= build(1, LAST);
  const hole = { x: W / 2 - 6.5, y: 2.4, w: 13, h: 3.2 }; // the front's punch-hole guide (badgeBoxes)
  return { band: punch ? { x: 0, y: 0, w: W, h: BADGE_BAND_MM } : null, hole: punch ? hole : null, ...r };
}
