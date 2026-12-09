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
/**
 * Interim: the five buttons of the current cards view (old keys, still understood as legacy values). Goes with
 * the size picker.
 */
export const LAYOUT_KEYS = Object.freeze(['badge', 'badge-lg', '8', 'cr80', 'stickers']);

const LEGACY = Object.freeze({ badge: 'std-p', 'badge-lg': 'md-p', cr80: 'std-l', 8: 'wide-l' });
const LEGACY_BACK = Object.freeze({ 'std-p': 'badge', 'md-p': 'badge-lg', 'std-l': 'cr80', 'wide-l': '8', stickers: 'stickers' });
const CUSTOM_RE = /^custom:(\d{1,3}(?:\.\d)?)x(\d{1,3}(?:\.\d)?)$/;
const COUNT_UNITS = Object.freeze({ one: 'بطاقة واحدة', two: 'بطاقتان', few: 'بطاقات', many: 'بطاقة' });
const STICKER = Object.freeze({ w: 48, h: 56 });
/** The custom range, one for the value and for the form: the holder's inside opening in mm. */
const inRange = (insideW, insideH) => insideW >= 45 && insideW <= 190 && insideH >= 45 && insideH <= 270;
const R1 = (n) => Math.round(n * 10) / 10;
const num = (n) => String(R1(n));

/** Interim (old cards view): the old layout key a value stands for; sizes without one show as the standard badge. */
export const compatKey = (value) => (Object.hasOwn(LEGACY_BACK, layoutOf(value).key) && LEGACY_BACK[layoutOf(value).key]) || 'badge';

/**
 * The layout of a value: a preset with an orientation, 'custom:WxH' or 'stickers'. Legacy values map to their
 * equivalent ('badge' -> 'std-p', 'badge-lg' -> 'md-p', 'cr80' -> 'std-l', '8' -> 'wide-l'); anything unknown
 * is the standard portrait badge. `safeMm`, `qrMm` and `minQrVersion` are interim fields for the old badge
 * geometry (badgeBoxes) until it becomes parametric.
 * @param {string} value
 * @returns {import('../types.js').CardLayout}
 */
export function layoutOf(value) {
  const v = String(value ?? '');
  if (v === 'stickers') {
    return Object.freeze({
      key: 'stickers', preset: 'stickers', orient: 'p', cardW: STICKER.w, cardH: STICKER.h, kind: 'sticker', label: 'ملصقات',
      title: 'A4 — ٢٠ ملصقاً', units: { one: 'ملصق واحد', two: 'ملصقان', few: 'ملصقات', many: 'ملصقاً' },
      qrVersion: 4, minSymbolMm: MIN_QR_MM, qrMm: 38, safeMm: 3, minQrVersion: 4,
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
        qrVersion: 4, minSymbolMm: MIN_QR_MM, qrMm: 38, safeMm: 3, minQrVersion: 4,
      });
    }
    return layoutOf(DEFAULT_LAYOUT);
  }
  const pm = /^([a-z0-9]+)-([pl])$/.exec(key);
  const preset = pm && PRESETS.find((p) => p.key === pm[1]);
  if (!preset) return layoutOf(DEFAULT_LAYOUT);
  const orient = pm[2];
  const [cardW, cardH] = orient === 'p' ? [preset.w, preset.h] : [preset.h, preset.w];
  const minSymbolMm = key === 'std-p' ? 30 : key === 'md-p' ? 40 : MIN_QR_MM;
  return Object.freeze({
    key, preset: preset.key, orient, cardW, cardH, kind: 'badge', label: preset.label,
    title: `${preset.label} — ${orient === 'p' ? 'عمودي' : 'أفقي'}`, units: COUNT_UNITS,
    qrVersion: 4, minSymbolMm, qrMm: key === 'md-p' ? 50.6 : 37.5, safeMm: key === 'std-p' ? 2.6 : 3, minQrVersion: 4,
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
 * A custom size from the holder's inside opening (mm): the printed card is 2 mm smaller each way.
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
  return { ok: true, value: `custom:${num(pw)}x${num(ph)}` };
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

/**
 * Content boxes of a badge (portrait lanyard card), in mm from the card's top-left corner. Shared by the printed
 * card (views/cards.js) and the PNG (ui/board-canvas.js), so both look the same.
 * - `photo: true`: the photo (or initials) beside a night-blue brand panel (logo + mosque name); the name runs
 *   below at full width (standard) or beside the photo under the brand block (large, where the 40 mm QR leaves
 *   no room for a full-width row). `photo: false` (photos turned off for cards): no photo box at all — a
 *   full-width brand header, a bigger name and a bigger QR.
 * - `halaqa`: room for the halaqa pill (only when it is shown and the student has one); null otherwise.
 * @param {string} key a layout value ('md-p' gets the large boxes, every other value the standard ones)
 * @param {{photo?: boolean, halaqa?: boolean}} [opts]
 * @returns {{band: Box, hole: Box, photo: Box|null, panel: Box, panelMode: 'column'|'header', name: Box,
 *   nameMax: number, halaqa: Box|null, qr: Box, id: Box}} nameMax: largest name font size (mm)
 * @typedef {{x: number, y: number, w: number, h: number}} Box
 */
export function badgeBoxes(key, { photo = true, halaqa = true } = {}) {
  const L = layoutOf(key);
  const large = L.key === 'md-p';
  // interim: only the two portrait badges have hand-tuned boxes; every other value gets the standard ones
  const W = large ? 70 : 54, H = large ? 100 : 85.6;
  const p = L.safeMm;
  const top = BADGE_BAND_MM + 0.8;
  const band = { x: 0, y: 0, w: W, h: BADGE_BAND_MM };
  const hole = { x: W / 2 - 6.5, y: 2.4, w: 13, h: 3.2 }; // standard 13 × 3 mm badge slot, centred in the band
  const idH = large ? 2.8 : 2.6;
  const id = { x: p, y: H - (large ? 1.5 : 1.6) - idH, w: W - 2 * p, h: idH };
  const qrBottom = id.y - 0.2;
  if (photo) {
    const ph = large ? 36 : 26;
    const ph0 = { x: W - p - ph, y: top, w: ph, h: ph };
    const colW = ph0.x - 2.2 - p;
    const qr = { x: (W - L.qrMm) / 2, y: qrBottom - L.qrMm, w: L.qrMm, h: L.qrMm };
    if (large) {
      const panel = { x: p, y: top, w: colW, h: 13.2 };
      const hal = halaqa ? { x: p, y: top + ph - 7, w: colW, h: 7 } : null; // up to 2 lines
      const nameY = panel.y + panel.h + 0.6;
      const name = { x: p, y: nameY, w: colW, h: (hal ? hal.y - 0.4 : top + ph) - nameY };
      return { band, hole, photo: ph0, panel, panelMode: 'column', name, nameMax: 6, halaqa: hal, qr, id };
    }
    const panel = { x: p, y: top, w: colW, h: ph };
    const hal = halaqa ? { x: panel.x + 1, y: panel.y + panel.h - 7.2, w: panel.w - 2, h: 6 } : null; // inside the panel, 2 lines
    const nameY = top + ph + 0.5;
    const name = { x: p, y: nameY, w: W - 2 * p, h: qr.y - 0.2 - nameY };
    return { band, hole, photo: ph0, panel, panelMode: 'column', name, nameMax: 5.2, halaqa: hal, qr, id };
  }
  // photos off: brand header across the card, then name, halaqa and a larger QR
  const panel = { x: p, y: top, w: W - 2 * p, h: large ? 11 : 9.5 };
  const qrMm = large ? 56 : 46;
  const qr = { x: (W - qrMm) / 2, y: qrBottom - qrMm, w: qrMm, h: qrMm };
  const nameY = panel.y + panel.h + 1;
  const halH = large ? 4.6 : 4;
  const nameH = (large ? 13 : 11) + (halaqa ? 0 : halH);
  const name = { x: p, y: nameY, w: W - 2 * p, h: nameH };
  const hal = halaqa ? { x: p, y: nameY + nameH + 0.4, w: W - 2 * p, h: halH } : null;
  return { band, hole, photo: null, panel, panelMode: 'header', name, nameMax: large ? 8 : 6.5, halaqa: hal, qr, id };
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

/**
 * Room for the mosque name inside a badge's brand panel (mm), shared by the printed card and the PNG so a long
 * name (four words or more) shrinks and wraps the same way in both, instead of running out of the panel:
 * `w`/`h` text box, `max`/`min` font size, `lines` most lines, `logo` logo size, `gap` logo↔text gap, `lh` line
 * height; `product` true when the «رجال الفجر» line still fits under a name of `nameLines` lines.
 * @param {string} key a layout value ('md-p' gets the large boxes, every other value the standard ones)
 * @param {{photo?: boolean, halaqa?: boolean}} [opts]
 */
export function badgeBrandBox(key, { photo = true, halaqa = true } = {}) {
  const b = badgeBoxes(key, { photo, halaqa });
  const large = layoutOf(key).key === 'md-p';
  const P = b.panel;
  if (b.panelMode === 'header') {
    const logo = large ? 8.5 : 7;
    return { mode: 'header', w: P.w - 4.8 - logo - 2, h: P.h - 1.6, max: large ? 3.4 : 2.9, min: 1.7, lines: 2, logo, gap: 2, lh: 1.25, product: false };
  }
  if (large) {
    // the 13.2 mm panel beside the photo: a smaller logo leaves two clear lines for the name
    return { mode: 'column', w: P.w - 2.4, h: P.h - 2 - 5.4 - 0.6, max: 2.2, min: 1.5, lines: 2, logo: 5.4, gap: 0.6, lh: 1.2, product: false };
  }
  if (halaqa && b.halaqa) {
    return { mode: 'column', w: P.w - 2.4, h: P.h - 1.4 - 7.4 - 7 - 0.9, max: 2.5, min: 1.6, lines: 3, logo: 7, gap: 0.9, lh: 1.25, product: false };
  }
  return { mode: 'column', w: P.w - 2.4, h: P.h - 2.8 - 9 - 1.2, max: 2.5, min: 1.6, lines: 4, logo: 9, gap: 1.2, lh: 1.28, product: true };
}
