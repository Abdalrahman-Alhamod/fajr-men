// QR card print layouts on A4 (pure geometry, millimetres; no DOM). The cards view positions every card and
// crop mark from these numbers, both on screen (scaled preview) and in print (@page margin 0, real size).
// Cards in a grid share their edges (one guillotine cut per line); crop marks sit in the page margins.
// Badge layouts (kind 'badge') are portrait cards worn on a lanyard: badgeBoxes() places their content.

export const PAGE_MM = Object.freeze({ w: 210, h: 297 });
/** Printers rarely print closer than ~5 mm to the edge; every card stays ≥ 8 mm inside the page. */
export const MIN_MARGIN_MM = 8;
/** Smallest printed QR symbol (without the quiet zone) that phones scan comfortably at arm's length. */
export const MIN_QR_MM = 25;
const QUIET = 4; // quiet-zone modules on each side (ui/qr.js qrSvg)

/**
 * key → {key, label (segmented control), title (full name), cols, rows, cardW, cardH (mm), qrMm (QR box incl.
 * quiet zone), safeMm (content inset for cutting), kind: 'badge' | 'card' | 'sticker', minQrVersion/minSymbolMm (badges), units (Arabic count words)}.
 */
export const LAYOUTS = Object.freeze({
  badge: Object.freeze({
    key: 'badge', label: 'تعليق — قياسية', title: 'بطاقة تعليق — قياسية', cols: 3, rows: 3, cardW: 54, cardH: 85.6, qrMm: 37.5, safeMm: 2.6, kind: 'badge',
    minQrVersion: 4, minSymbolMm: 30,
    units: { one: 'بطاقة واحدة', two: 'بطاقتان', few: 'بطاقات', many: 'بطاقة' },
  }),
  'badge-lg': Object.freeze({
    key: 'badge-lg', label: 'تعليق — كبيرة', title: 'بطاقة تعليق — كبيرة', cols: 2, rows: 2, cardW: 70, cardH: 100, qrMm: 50.6, safeMm: 3, kind: 'badge',
    minQrVersion: 4, minSymbolMm: 40,
    units: { one: 'بطاقة واحدة', two: 'بطاقتان', few: 'بطاقات', many: 'بطاقة' },
  }),
  8: Object.freeze({
    key: '8', label: '٨ بطاقات', title: 'A4 — ٨ بطاقات', cols: 2, rows: 4, cardW: 95, cardH: 69, qrMm: 44, safeMm: 3, kind: 'card',
    units: { one: 'بطاقة واحدة', two: 'بطاقتان', few: 'بطاقات', many: 'بطاقة' },
  }),
  cr80: Object.freeze({
    key: 'cr80', label: 'بطاقة بنكية', title: 'A4 — ١٠ بطاقات (حجم البطاقة البنكية)', cols: 2, rows: 5, cardW: 85.6, cardH: 54, qrMm: 38, safeMm: 3, kind: 'card',
    units: { one: 'بطاقة واحدة', two: 'بطاقتان', few: 'بطاقات', many: 'بطاقة' },
  }),
  stickers: Object.freeze({
    key: 'stickers', label: 'ملصقات', title: 'A4 — ٢٠ ملصقاً', cols: 4, rows: 5, cardW: 48, cardH: 56, qrMm: 38, safeMm: 3, kind: 'sticker',
    units: { one: 'ملصق واحد', two: 'ملصقان', few: 'ملصقات', many: 'ملصقاً' },
  }),
});
export const LAYOUT_KEYS = Object.freeze(['badge', 'badge-lg', '8', 'cr80', 'stickers']);
/** Layout of a new install (existing installs keep the layout stored in their settings). */
export const DEFAULT_LAYOUT = 'badge';

/**
 * The layout for a key; unknown keys fall back to the standard badge (DEFAULT_LAYOUT).
 * @param {string} key
 * @returns {import('../types.js').CardLayout}
 */
export function layoutOf(key) {
  return LAYOUTS[LAYOUT_KEYS.includes(String(key)) ? String(key) : DEFAULT_LAYOUT];
}

/**
 * Cards per A4 sheet in this layout.
 * @param {string} key
 * @returns {number}
 */
export const perPage = (key) => { const L = layoutOf(key); return L.cols * L.rows; };

/**
 * A4 pages needed for `n` cards (a single card always prints on its own sheet).
 * @param {number} n
 * @param {string} key layout key
 * @param {{single?: boolean}} [opts]
 * @returns {number}
 */
export function sheetCount(n, key, { single = false } = {}) {
  if (!n) return 0;
  return single ? 1 : Math.ceil(n / perPage(key));
}

/** The grid's top-left corner on the page (centred). */
function gridOrigin(L) {
  return { x: (PAGE_MM.w - L.cols * L.cardW) / 2, y: (PAGE_MM.h - L.rows * L.cardH) / 2 };
}

/**
 * Card boxes on the page in mm from its top-left corner, in RTL reading order (first card top-right, then
 * leftwards, then the next row). `single`: one slot centred on the page.
 * @param {string} key layout key
 * @param {{single?: boolean}} [opts]
 * @returns {import('../types.js').Slot[]}
 */
export function cardSlots(key, { single = false } = {}) {
  const L = layoutOf(key);
  if (single) return [{ x: (PAGE_MM.w - L.cardW) / 2, y: (PAGE_MM.h - L.cardH) / 2, w: L.cardW, h: L.cardH }];
  const o = gridOrigin(L);
  const out = [];
  for (let r = 0; r < L.rows; r++) {
    for (let c = 0; c < L.cols; c++) {
      out.push({ x: o.x + (L.cols - 1 - c) * L.cardW, y: o.y + r * L.cardH, w: L.cardW, h: L.cardH });
    }
  }
  return out;
}

const GAP = 1.5; // crop mark distance from the cut line's end (mm)
const LEN = 5; // crop mark length (mm)

/**
 * Short crop-mark lines in the page margins continuing every cut line (each column/row boundary of the
 * grid, or the single card's edges). `count`: cards on this sheet (a partly filled last sheet only marks the
 * rows in use).
 * @param {string} key layout key
 * @param {{single?: boolean, count?: number}} [opts]
 * @returns {{x1: number, y1: number, x2: number, y2: number}[]} millimetres
 */
export function cropMarks(key, { single = false, count = Infinity } = {}) {
  const L = layoutOf(key);
  let x0, y0, cols, rows;
  if (single) {
    [{ x: x0, y: y0 }] = cardSlots(key, { single: true });
    cols = 1; rows = 1;
  } else {
    ({ x: x0, y: y0 } = gridOrigin(L));
    cols = L.cols;
    rows = Math.max(1, Math.min(L.rows, Math.ceil(Number(count) / L.cols) || L.rows));
  }
  const x1 = x0 + cols * L.cardW, y1 = y0 + rows * L.cardH;
  const lines = [];
  for (let c = 0; c <= cols; c++) {
    const x = x0 + c * L.cardW;
    lines.push({ x1: x, y1: y0 - GAP - LEN, x2: x, y2: y0 - GAP }, { x1: x, y1: y1 + GAP, x2: x, y2: y1 + GAP + LEN });
  }
  for (let r = 0; r <= rows; r++) {
    const y = y0 + r * L.cardH;
    lines.push({ x1: x0 - GAP - LEN, y1: y, x2: x0 - GAP, y2: y }, { x1: x1 + GAP, y1: y, x2: x1 + GAP + LEN, y2: y });
  }
  return lines.map((m) => ({
    x1: Math.max(0, m.x1), y1: Math.max(0, m.y1), x2: Math.min(PAGE_MM.w, m.x2), y2: Math.min(PAGE_MM.h, m.y2),
  }));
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
 * @param {string} key 'badge' | 'badge-lg'
 * @param {{photo?: boolean, halaqa?: boolean}} [opts]
 * @returns {{band: Box, hole: Box, photo: Box|null, panel: Box, panelMode: 'column'|'header', name: Box,
 *   nameMax: number, halaqa: Box|null, qr: Box, id: Box}} nameMax: largest name font size (mm)
 * @typedef {{x: number, y: number, w: number, h: number}} Box
 */
export function badgeBoxes(key, { photo = true, halaqa = true } = {}) {
  const L = layoutOf(key);
  const W = L.cardW, H = L.cardH;
  const large = L.key === 'badge-lg';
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
 * @param {string} key 'badge' | 'badge-lg'
 * @param {{photo?: boolean, halaqa?: boolean}} [opts]
 */
export function badgeBrandBox(key, { photo = true, halaqa = true } = {}) {
  const b = badgeBoxes(key, { photo, halaqa });
  const large = layoutOf(key).key === 'badge-lg';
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
