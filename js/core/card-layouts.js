// QR card print layouts on A4 (pure geometry, millimetres; no DOM). The cards view positions every card and
// crop mark from these numbers, both on screen (scaled preview) and in print (@page margin 0, real size).
// Cards in a grid share their edges (one guillotine cut per line); crop marks sit in the page margins.

export const PAGE_MM = Object.freeze({ w: 210, h: 297 });
/** Printers rarely print closer than ~5 mm to the edge; every card stays ≥ 8 mm inside the page. */
export const MIN_MARGIN_MM = 8;
/** Smallest printed QR symbol (without the quiet zone) that phones scan comfortably at arm's length. */
export const MIN_QR_MM = 25;
const QUIET = 4; // quiet-zone modules on each side (ui/qr.js qrSvg)

/**
 * key → {key, label (segmented control), title (full name), cols, rows, cardW, cardH (mm), qrMm (QR box incl.
 * quiet zone), safeMm (content inset for cutting), kind: 'card' | 'sticker', units (Arabic count words)}.
 */
export const LAYOUTS = Object.freeze({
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
export const LAYOUT_KEYS = Object.freeze(['8', 'cr80', 'stickers']);
const DEFAULT_LAYOUT = '8';

/**
 * The layout for a key; unknown keys fall back to the 8-card layout.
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
  return (layout.qrMm * modules) / (modules + 2 * QUIET);
}
