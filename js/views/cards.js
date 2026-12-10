// QR cards: print-ready A4 sheets at real size (js/core/card-layouts.js): a badge in any preset size, portrait
// or landscape, or a custom size, packed onto the sheet (some strips turned by 90 degrees), or 20 stickers
// (QR + name). Every badge part sits at its box from badgeBoxes, so the PNG looks the same. Options (remembered
// on this device): crop marks, the halaqa on the card (a student without one never shows a halaqa line), the
// lanyard band with its punch-hole guide (off: the content uses the whole card), the back side. Scope: all
// students (`#/cards`), one halaqa (`?halaqa=<name>`, empty = students without a halaqa), a hand-picked set
// (selection sheet, kept in view state; or by link: `?ids=a,b,c`, or `?sel=<token>` for a long list kept in session
// storage, core/cards-new cardsLinkFor), the «جديدة» set (`?new=1`: created, or photo changed, since the last print
// on this device, `cardsPrintedAt`), or one student (`?id=`: the card centred on its own sheet, plus a
// high-res PNG to download or share). The set-once options sit in a «خيارات الطباعة» box, open until the first print. Bulk export: browser print / PDF (named @page, margin 0, so cards land at
// exact mm positions) and a ZIP with one high-res PNG per student. Cards always use print colours (black QR on
// white) in every theme.

import { h, icon, emptyState, toast, modal } from '../ui/dom.js';
import { avatar, photosShown } from '../ui/avatar.js';
import { onCleanup } from '../ui/shell.js';
import { halaqaFilter } from '../ui/period-picker.js';
import { qrSvg } from '../ui/qr.js';
import { createImageShare, downloadBlob, shareOrDownload, fileSafe } from '../ui/share.js';
import { waButton, shareToWhatsApp } from '../ui/whatsapp-share.js';
import { renderStudentCard, buildCardsZipPart, cardsZipName, cardPngName, ZIP_PART_MAX_CARDS, ZIP_PART_MAX_BYTES } from '../ui/card-export.js';
import { decodeLogoBitmap } from '../ui/board-canvas.js';
import { uniqueNames } from '../core/zip.js';
import { logoUrl, plateClass, APP_NAME } from '../ui/brand.js';
import { listStudents, getStudent, getSettings, saveSettings, getSyncState } from '../data/repo.js';
import { filterStudents } from '../core/search.js';
import { encodeStudentQr } from '../core/qr-payload.js';
import { cardParentIds, parentUrl } from '../core/parent.js';
import { DEFAULT_SYNC_SERVER } from '../core/sync-code.js';
import { countLabel, toArabicDigits, toLatinDigits } from '../core/format.js';
import { newCardStudents, nextPrintedAt, parseIdList, readSelection, tabStore } from '../core/cards-new.js';
import { socialEntries } from '../core/social.js';
import { isScanner, syncLink } from '../ui/sync-gate.js';
import { PRESETS, PAGE_MM, DEFAULT_LAYOUT, layoutOf, parseCustom, sheetCount, cardSlots, cropMarks, perPage, badgeBoxes, badgeBrandBox,
  BADGE_NAME_LH, backLayout } from '../core/card-layouts.js';

// The back's geometry lives in core/card-layouts (pure); re-exported for the views' tests.
export { backLayout, backGrid } from '../core/card-layouts.js';

const MARK_SRC = 'icons/icon.svg';
const PX_PER_MM = 96 / 25.4;
const SINGLE_PAD_MM = 8; // single-card preview: margin shown around the card (crop marks reach 6.5 mm out)
const PAGES = { one: 'صفحة واحدة', two: 'صفحتان', few: 'صفحات', many: 'صفحة' };
// The size picker's line under each choice: the printed size and the packed count, from the layout itself.
// (An Arabic comma between them, not a middle dot: «٤ · في» reads as «٤٠ في», the Arabic zero is a dot.)
const mmText = (n) => toArabicDigits(String(n).replace('.', '٫'));
function sizeLine(value) {
  const L = layoutOf(value);
  return `${mmText(L.cardW)}×${mmText(L.cardH)} مم، ${toArabicDigits(perPage(value))} في الصفحة`;
}
/** What prints with layout L, in words: «تُطبع البطاقات الآن بمقاس قياسية (بطاقة بنكية) ٥٤×٨٥٫٦ مم». */
function nowPrinting(L) {
  const dims = `${mmText(L.cardW)}×${mmText(L.cardH)} مم`;
  return L.kind === 'sticker' ? `تُطبع الآن ملصقات ${dims}`
    : L.preset === 'custom' ? `تُطبع البطاقات الآن بالمقاس المخصص ${dims}` : `تُطبع البطاقات الآن بمقاس ${L.label} ${dims}`;
}
/** A measurement typed in the custom size fields (Arabic-Indic or Latin digits, «٫» or «,» as the point); NaN if none. */
function mmInput(text) {
  const t = toLatinDigits(text).trim().replace(/[٫,،]/g, '.');
  return /^\d+(\.\d*)?$|^\.\d+$/.test(t) ? Number(t) : NaN;
}
// Sticker name fitting (mm): available width, largest and smallest font size; 2 lines, then an ellipsis.
const STICKER_NAME = { w: 41, max: 3.8, min: 2.7 };
const FONT_STACK = '"Fajr Sans", "IBM Plex Sans Arabic", "Segoe UI", Tahoma, sans-serif';

// `link`: the `ids=…` / `sel=…` part of a hand-off link while its selection is still the one in force.
function cardsHash(halaqa, newOnly = false, link = null) {
  const q = [link, halaqa === null ? null : `halaqa=${encodeURIComponent(halaqa)}`, newOnly ? 'new=1' : null].filter(Boolean);
  return q.length ? `#/cards?${q.join('&')}` : '#/cards';
}

/**
 * Record that the cards of `ids` went on paper (or into a ZIP) at `at`: `cardsPrintedAt` moves as far as it can
 * without dropping a new student whose card was not in it (core/cards-new nextPrintedAt). Nothing printed: nothing.
 */
async function markPrinted(ids, at) {
  if (!ids.length) return;
  try {
    const [settings, students] = await Promise.all([getSettings(), listStudents()]);
    const next = nextPrintedAt(students, ids, settings.cardsPrintedAt, at);
    if (next !== null) await saveSettings({ cardsPrintedAt: next });
  } catch (err) { console.warn('cardsPrintedAt not saved', err); }
}

// ---------- name fitting (canvas text metrics: no layout thrash, fast for hundreds of cards) ----------

let measureCtx = null;
function textWidthMm(text, sizeMm) {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * sizeMm * 0.5;
  measureCtx.font = `700 100px ${FONT_STACK}`;
  return (measureCtx.measureText(text).width / 100) * sizeMm;
}

/**
 * Largest font size (mm) at which `name` wraps into ≤ `lines` lines of `w` mm (and, with `h`, the lines of
 * height size × `lh` fit in `h` mm); else the minimum (CSS clamps + ellipsis).
 */
export function fitNameSize(name, box, lines = 2) {
  return fitSize(name, box, lines) ?? box.min;
}

/** fitNameSize's search: the largest size from `max` down to `min` that fits, or null when none does. */
function fitSize(name, { w, max, min, h = Infinity, lh = BADGE_NAME_LH }, lines = 2) {
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  for (let size = max; size >= min - 1e-9; size = Math.round((size - 0.1) * 10) / 10) {
    if (size * lh > h + 1e-9) continue;
    let used = 1, cur = '';
    let ok = true;
    for (const word of words) {
      const next = cur ? `${cur} ${word}` : word;
      if (textWidthMm(next, size) <= w) { cur = next; continue; }
      if (!cur || textWidthMm(word, size) > w) { ok = false; break; }
      used++; cur = word;
      if (used > lines) { ok = false; break; }
    }
    if (ok && used * size * lh > h + 1e-9) ok = false;
    if (ok) return size;
  }
  return null;
}

/** Whether `text` wraps into ≤ `lines` lines of `w` mm at `size` mm. */
function fitsLines(text, w, size, lines) {
  let used = 1, cur = '';
  for (const word of String(text).trim().split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (textWidthMm(next, size) <= w) { cur = next; continue; }
    if (!cur || textWidthMm(word, size) > w) return false;
    used++; cur = word;
  }
  return used <= lines;
}

// ---------- one card ----------

/** The halaqa line of a card: only when the option is on and the student has one (never «بدون حلقة»). */
const halaqaOf = (student, showHalaqa) => (showHalaqa && String(student.halaqa ?? '').trim()) || '';

/** Place an element at a badge box (mm). */
function at(el, b) {
  Object.assign(el.style, { left: `${b.x}mm`, top: `${b.y}mm`, width: `${b.w}mm`, height: `${b.h}mm` });
  return el;
}

/**
 * A badge in any size and orientation, every part at its box from core/card-layouts badgeBoxes: the band with
 * the punch-hole guide (punch on only), the photo beside the brand panel (logo + mosque name) or a brand header,
 * the name, the halaqa (optional), the QR (low and centred on a portrait card, on the left of a landscape one)
 * and the id. `arr-*` (the arrangement) and `--bt` / `--bg` (proportions, font growth) style the parts.
 */
function badgeCard(student, { mosqueName, logoSrc, layout, showHalaqa, punch, photo }) {
  const L = layoutOf(layout);
  const halaqa = halaqaOf(student, showHalaqa);
  const opts = { photo, halaqa: !!halaqa, punch };
  const b = badgeBoxes(L.key, opts);
  const code = at(h('div', { class: 'qr-card-code' }), b.qr);
  code.innerHTML = qrSvg(encodeStudentQr(student), 4, { minVersion: L.qrVersion });
  const nameSize = fitNameSize(student.name, { w: b.name.w - 1, h: b.name.h, max: b.nameMax, min: b.nameMin });
  const name = h('strong', { class: 'qr-card-name' }, student.name);
  name.style.fontSize = `${nameSize}mm`;
  const brandName = mosqueName || APP_NAME;
  // the mosque name shrinks and wraps to stay inside the panel, however long it is (core/card-layouts badgeBrandBox)
  const bb = badgeBrandBox(L.key, opts);
  // Same rule as the PNG badge (ui/board-canvas drawBadge, column mode): «رجال الفجر» goes under the mosque name
  // only when the name fits whole in 2 lines at (nearly) the largest size, in the panel less the product line.
  const productH = bb.h - 3.6;
  // (never below the brand's floor: on a landscape badge and on a portrait one over 70 mm wide the product line
  // goes before the name shrinks under 2.2 mm, core/card-layouts BRAND_MIN_MM)
  const s2 = fitNameSize(brandName, { w: bb.w, h: productH, max: bb.max, min: Math.max(bb.min, bb.max - 0.4), lh: bb.lh }, 2);
  const withProduct = !!mosqueName && bb.product && fitsLines(brandName, bb.w, s2, 2)
    && (fitsLines(brandName, bb.w, s2, 1) ? 1 : 2) * s2 * bb.lh <= productH + 1e-9;
  const brandLines = withProduct ? 2 : bb.lines;
  const brandSize = withProduct ? s2 : fitNameSize(brandName, { w: bb.w, h: bb.h, max: bb.max, min: bb.min, lh: bb.lh }, bb.lines);
  const brand = h('span', { class: 'badge-brand' }, brandName);
  Object.assign(brand.style, { fontSize: `${brandSize}mm`, lineHeight: String(bb.lh), webkitLineClamp: String(brandLines), lineClamp: String(brandLines) });
  const logoEl = h('img', { class: ['badge-logo', logoSrc ? plateClass(logoSrc) : 'is-mark'], src: logoSrc || MARK_SRC, alt: '' });
  Object.assign(logoEl.style, { inlineSize: `${bb.logo}mm`, blockSize: `${bb.logo}mm` });
  const panel = at(h('div', { class: ['badge-panel', `is-${b.panelMode}`, halaqa && b.arr === 'A' && 'has-halaqa'] },
    logoEl, brand, withProduct ? h('span', { class: 'badge-product' }, APP_NAME) : null), b.panel);
  panel.style.gap = `${bb.gap}mm`;
  let photoEl = null;
  if (b.photo) {
    photoEl = at(h('div', { class: 'badge-photo' }, avatar(student, 96)), b.photo);
    // the initials scale with the photo box (12 mm on the 26 mm photo, 16 mm on the 36 mm one)
    photoEl.style.setProperty('--avatar-fs', `${+(b.photo.w * (12 / 26 + (16 / 36 - 12 / 26) * b.t)).toFixed(2)}mm`);
  }
  const card = h('article', { class: ['qr-card', 'qr-badge', `arr-${b.arr}`, b.photo ? 'has-photo' : 'no-photo', L.orient === 'l' && 'is-landscape'], 'data-id': student.id },
    b.band ? at(h('div', { class: 'badge-band' }, at(h('span', { class: 'badge-hole', 'aria-hidden': 'true' }), b.hole)), b.band) : null,
    photoEl,
    panel,
    at(h('div', { class: 'badge-name' }, name), b.name),
    halaqa ? at(h('div', { class: 'badge-halaqa' }, h('span', { class: 'qr-card-halaqa' }, halaqa)), b.halaqa) : null,
    code,
    at(h('span', { class: 'qr-card-id', dir: 'ltr' }, student.id), b.id));
  card.style.setProperty('--bt', String(+b.t.toFixed(3)));
  card.style.setProperty('--bg', String(+b.grow.toFixed(3)));
  return card;
}

/**
 * One printable card in `layout` (any badge value, or 'stickers'). `logoSrc`: object URL of the mosque logo
 * (ui/brand.js logoUrl), or null. The QR is inline SVG (vector, 4-module quiet zone, black on white). Options:
 * `showHalaqa` (default on), `punch` (the lanyard band with its punch-hole guide, default on), `photo` (default:
 * Settings → الصور → البطاقات).
 */
export function qrCard(student, mosqueName = '', logoSrc = null, layout = DEFAULT_LAYOUT, opts = {}) {
  const L = layoutOf(layout);
  const { showHalaqa = true, punch = true, photo = photosShown('cards') } = opts;
  if (L.kind === 'badge') return badgeCard(student, { mosqueName, logoSrc, layout: L.key, showHalaqa, punch, photo });
  const code = h('div', { class: 'qr-card-code' });
  code.innerHTML = qrSvg(encodeStudentQr(student), 4);
  const name = h('strong', { class: 'qr-card-name' }, student.name);
  name.style.fontSize = `${fitNameSize(student.name, STICKER_NAME)}mm`;
  return h('article', { class: 'qr-card qr-sticker', 'data-id': student.id }, code, name);
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function marksSvg(layout, single, count) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'crop-marks');
  svg.setAttribute('viewBox', `0 0 ${PAGE_MM.w} ${PAGE_MM.h}`);
  svg.setAttribute('aria-hidden', 'true');
  const d = cropMarks(layout, { single, count }).map((m) => `M${+m.x1.toFixed(2)} ${+m.y1.toFixed(2)}L${+m.x2.toFixed(2)} ${+m.y2.toFixed(2)}`).join('');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

/**
 * Lay a card out at its own size, centred in its slot's footprint, turned about its centre when the slot is
 * turned (`turn` degrees: 90 on a front, -90 on a back, because the long-edge flip mirrors the sheet).
 */
function placeCard(card, L, r, x, turn) {
  Object.assign(card.style, {
    left: `${x + (r.w - L.cardW) / 2}mm`, top: `${r.y + (r.h - L.cardH) / 2}mm`, width: `${L.cardW}mm`, height: `${L.cardH}mm`,
    transform: r.rot ? `rotate(${turn}deg)` : '',
  });
}

/** One A4 sheet (210×297 mm) with the cards at their exact slots (some turned) and the crop marks. */
function sheet(students, { layout, single, mosqueName, logoSrc, opts }) {
  const L = layoutOf(layout);
  const slots = cardSlots(L.key, { single });
  const el = h('div', { class: ['card-sheet', `layout-${L.key}`, `kind-${L.kind}`, L.orient === 'l' && 'is-landscape'] });
  students.forEach((s, i) => {
    const card = qrCard(s, mosqueName, logoSrc, L.key, opts);
    const r = slots[i];
    placeCard(card, L, r, r.x, 90);
    el.append(card);
  });
  el.append(marksSvg(L.key, single, students.length));
  return el;
}

// ---------- back side: the mosque's contact QR codes (Settings → «الوجه الخلفي للبطاقات») and, with sync, the
// student's own parent-page QR (core/parent.js) ----------

export const PARENT_CAPTION = 'صفحة ولي الأمر';
export const PARENT_HINT = 'امسحه بكاميرا الجوال لمتابعة حضور ابنك';
const PARENT_LH = 1.25;

/** Smallest font size (mm) of the parent QR's caption and hint: below it the hint is left out (the caption stays). */
export const PARENT_TEXT_MIN = 1.8;

/**
 * Font sizes (mm) of the parent QR's caption (one line) and hint, each the largest that fits its part of `box`;
 * `hint` is null when it cannot fit at PARENT_TEXT_MIN.
 * @param {{x: number, y: number, w: number, h: number}} box @param {'beside'|'below'} shape
 * @returns {{cap: number, hint: number|null}}
 */
export function parentTextSizes(box, shape) {
  const cap = fitNameSize(PARENT_CAPTION, { w: box.w - 0.4, max: shape === 'beside' ? 3.2 : 2.8, min: PARENT_TEXT_MIN, lh: PARENT_LH }, 1);
  const hintH = box.h - cap * PARENT_LH - 0.5;
  const hint = fitSize(PARENT_HINT, { w: box.w - 0.4, h: hintH, max: 2.4, min: PARENT_TEXT_MIN, lh: PARENT_LH }, shape === 'beside' ? 4 : 2);
  return { cap, hint };
}

/** The parent QR's caption and, when it fits, its hint. */
function parentText(box, shape) {
  const { cap, hint } = parentTextSizes(box, shape);
  const capEl = h('strong', { class: 'back-parent-caption' }, PARENT_CAPTION);
  capEl.style.fontSize = `${cap}mm`;
  let hintEl = null;
  if (hint !== null) {
    hintEl = h('span', { class: 'back-parent-hint' }, PARENT_HINT);
    hintEl.style.fontSize = `${hint}mm`;
  }
  return at(h('div', { class: ['back-parent-text', `is-${shape}`] }, capEl, hintEl), box);
}

/**
 * One card back: the mosque brand, the student's parent QR (`parentSvg`, with sync and the option on), a title and
 * up to four contact QR codes with their label, the phone number bar. `studentId`: whose back this is (data-id).
 */
function backCard(entries, svgs, { layout, mosqueName, logoSrc, punch, parentSvg = null, studentId = null }) {
  const phone = entries.find((e) => e.key === 'phone');
  const B = backLayout(layout, { count: entries.length, punch, phone: !!phone, parent: !!parentSvg });
  let grid = null;
  if (B.grid) {
    grid = at(h('div', { class: 'back-grid' }), B.grid);
    grid.style.gridTemplateColumns = `repeat(${B.cols}, minmax(0, 1fr))`;
    // when the size holds fewer codes, the phone's goes first: its number stays in the bottom bar
    const order = entries.map((e, i) => ({ e, svg: svgs[i] }));
    const shown = [...order.filter((x) => x.e.key !== 'phone'), ...order.filter((x) => x.e.key === 'phone')].slice(0, B.count);
    shown.forEach(({ e, svg }, i) => {
      const code = h('div', { class: 'back-qr' });
      code.innerHTML = svg;
      Object.assign(code.style, { inlineSize: `${B.qr}mm`, blockSize: `${B.qr}mm` });
      const item = h('div', { class: ['back-item', `back-${e.key}`] },
        code,
        h('span', { class: 'back-label' }, e.label)); // the QR only: no address text (the number is in the bottom bar)
      // a lone last item in a row is centred across the row
      if (B.cols > 1 && i === shown.length - 1 && shown.length % B.cols) item.style.gridColumn = `1 / -1`;
      grid.append(item);
    });
  }
  let parentQr = null, parentTxt = null;
  if (B.parent) {
    parentQr = at(h('div', { class: 'back-parent-qr' }), B.parent.qr);
    parentQr.innerHTML = parentSvg;
    parentTxt = parentText(B.parent.text, B.parent.shape);
  }
  const L = layoutOf(layout);
  return h('article', { class: ['qr-card', 'qr-back', L.orient === 'l' && 'is-landscape', B.parent && 'has-parent'], 'data-id': studentId ?? undefined },
    B.band ? at(h('div', { class: 'badge-band back-band' }, at(h('span', { class: 'badge-hole', 'aria-hidden': 'true' }), B.hole)), B.band) : null,
    B.head ? at(h('header', { class: 'back-head' },
      h('img', { class: ['back-logo', logoSrc ? plateClass(logoSrc) : 'is-mark'], src: logoSrc || MARK_SRC, alt: '' }),
      h('span', { class: 'back-brand' }, mosqueName || APP_NAME)), B.head) : null,
    parentQr,
    parentTxt,
    B.title ? at(h('p', { class: 'back-title' }, 'تواصلوا معنا'), B.title) : null,
    grid,
    B.bar ? at(h('div', { class: 'back-phone-bar' },
      h('span', { class: 'back-phone-label' }, 'للتواصل'),
      h('span', { class: 'back-phone-num', dir: 'ltr' }, phone.caption)), B.bar) : null);
}

/**
 * The back of a front sheet: one back per student of the sheet, each behind that student's card when the page is
 * printed double-sided and flipped on the long edge (x mirrored, each slot keeps its turn, in the other direction):
 * back i sits at the mirror of slot i, where card i is. `parentSvgs`: the students' parent QR (by id), or null.
 */
function backSheet(students, { layout, single, mosqueName, logoSrc, opts, entries, svgs, parentSvgs = null }) {
  const L = layoutOf(layout);
  const slots = cardSlots(L.key, { single });
  const el = h('div', { class: ['card-sheet', 'is-back', `layout-${L.key}`, `kind-${L.kind}`, L.orient === 'l' && 'is-landscape'] });
  students.forEach((s, i) => {
    const card = backCard(entries, svgs, { layout: L.key, mosqueName, logoSrc, punch: opts.punch !== false,
      parentSvg: parentSvgs?.get(s.id) ?? null, studentId: s.id });
    const r = slots[i];
    const x = PAGE_MM.w - r.x - r.w; // mirrored for the long-edge flip
    placeCard(card, L, r, x, -90);
    el.append(card);
  });
  el.append(marksSvg(L.key, single, students.length));
  return el;
}

export const PARENT_LOCAL_NOTE = 'تنبيه: هذه النسخة تعمل من عنوان محلي، ورمز ولي الأمر المطبوع منها لن يعمل خارج هذه الشبكة — اطبع من التطبيق المثبّت.';

/**
 * True when the app runs from a plain-http address (a local copy on the network, not the installed https app): a
 * parent QR printed from it links to that address, which a parent's phone cannot open elsewhere.
 * @param {{protocol: string}} [loc]
 */
export function localAddress(loc = location) {
  return loc.protocol !== 'https:';
}

/** The app's own base URL (the folder of index.html and parent.html), for the parent QR. */
export function appSite() {
  return new URL('.', location.href).href;
}

/**
 * The parent-page QR (SVG) of each student (core/parent cardParentIds): the same on every
 * device of the group. The server goes in the link only when it is not the default one.
 * @param {import('../types.js').Student[]} students
 * @param {{dataKey: Uint8Array, server?: string}} sync the sync state
 * @param {Map<string, string>} [cache] id → SVG, filled in place
 * @returns {Promise<Map<string, string>>}
 */
export async function parentSvgsFor(students, sync, cache = new Map()) {
  const norm = (u) => String(u || '').replace(/\/+$/, '');
  const server = sync.server && norm(sync.server) !== norm(DEFAULT_SYNC_SERVER) ? sync.server : undefined;
  const site = appSite();
  await Promise.all(students.filter((s) => !cache.has(s.id)).map(async (s) => {
    const { pid, pkey } = await cardParentIds(s.id, s.name);
    cache.set(s.id, qrSvg(parentUrl(site, pid, pkey, server), 4));
  }));
  return cache;
}

// ---------- hand-picked selection sheet ----------

/** Selection sheet over `base` (the halaqa-filtered students). Resolves to a Set of ids, or undefined when cancelled. */
async function pickStudents(base, picked) {
  const sel = new Set(picked || []);
  const search = h('input', { class: 'input', type: 'search', placeholder: 'ابحث بالاسم أو الرقم أو الحلقة', 'aria-label': 'بحث', autocomplete: 'off' });
  const count = h('span', { class: 'pick-count', 'aria-live': 'polite' });
  const rows = base.map((s) => {
    const cb = h('input', { type: 'checkbox', class: 'pick-check', value: s.id, checked: sel.has(s.id), 'aria-label': s.name });
    cb.addEventListener('change', () => { if (cb.checked) sel.add(s.id); else sel.delete(s.id); sync(); });
    const li = h('li', null, h('label', { class: 'list-item pick-item', 'data-pick': s.id },
      cb, avatar(s, 36, 'lists'),
      h('span', { class: 'list-main' }, h('span', { class: 'list-title' }, s.name), h('span', { class: 'list-sub' }, s.halaqa || 'بدون حلقة')),
      s.photo instanceof Blob ? null : h('span', { class: 'badge badge-muted' }, 'بدون صورة')));
    return { s, li, cb };
  });
  const missing = base.filter((s) => !(s.photo instanceof Blob)).length;
  let noPhotoOnly = false;
  const noPhotoChip = h('button', { type: 'button', class: 'chip', 'data-pick-nophoto': '', 'aria-pressed': 'false', disabled: !missing,
    onClick: () => { noPhotoOnly = !noPhotoOnly; noPhotoChip.setAttribute('aria-pressed', String(noPhotoOnly)); applyFilter(); } },
  `بدون صورة (${toArabicDigits(missing)})`);
  const list = h('ul', { class: 'list pick-list' }, rows.map((r) => r.li));
  const none = h('p', { class: 'pick-none', hidden: true }, 'لا نتائج مطابقة');
  const visible = () => rows.filter((r) => !r.li.hidden);
  function sync() {
    count.textContent = sel.size ? `المختار: ${countLabel(sel.size, { one: 'طالب واحد', two: 'طالبان', few: 'طلاب', many: 'طالباً' })}` : 'لم تختر أحداً بعد — ستُطبع بطاقات الجميع';
  }
  function applyFilter() {
    const ids = new Set(filterStudents(base, { query: search.value }).filter((s) => !noPhotoOnly || !(s.photo instanceof Blob)).map((s) => s.id));
    for (const r of rows) r.li.hidden = !ids.has(r.s.id);
    none.hidden = ids.size > 0;
  }
  search.addEventListener('input', applyFilter);
  const setAll = (on) => { for (const r of visible()) { r.cb.checked = on; if (on) sel.add(r.s.id); else sel.delete(r.s.id); } sync(); };
  const bar = h('div', { class: 'pick-bar' },
    count,
    h('span', { class: 'pick-bar-actions' },
      h('button', { type: 'button', class: 'btn btn-sm btn-ghost', 'data-pick-all': '', onClick: () => setAll(true) }, 'تحديد الكل'),
      h('button', { type: 'button', class: 'btn btn-sm btn-ghost', 'data-pick-none': '', onClick: () => setAll(false) }, 'إلغاء التحديد')));
  sync();
  const r = await modal({
    title: 'اختيار الطلاب',
    body: [h('div', { class: 'search' }, icon('search'), search), h('div', { class: 'pick-filters' }, noPhotoChip), bar, list, none],
    actions: [{ label: 'إلغاء', value: 'cancel', kind: 'ghost' }, { label: 'تم', value: 'done', kind: 'primary' }],
    onOpen: (dialog) => dialog.classList.add('pick-modal'),
  });
  return r === 'done' ? sel : undefined;
}

// ---------- ZIP export dialog ----------

/**
 * ZIP export dialog. Cards are packed into parts of ≤ 50 cards / ≤ 50 MB, built one at a time: when a part is ready
 * the user taps «تنزيل» (or «مشاركة») — a fresh gesture each time — the part is handed off and dropped, then the
 * next one is built. Peak memory is one part, whatever the number of students. Cancel/close aborts.
 */
async function exportZip(students, { mosqueName, logo, scope, card = {}, onDone = () => {} }) {
  const ctl = new AbortController();
  const total = students.length;
  const names = uniqueNames(students.map(cardPngName));
  const fill = h('span', { class: 'zip-bar-fill' });
  const bar = h('div', { class: 'zip-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': '0', 'aria-label': 'تقدم التجهيز' }, fill);
  const setProgress = (n) => { fill.style.inlineSize = `${(100 * n) / Math.max(1, total)}%`; bar.setAttribute('aria-valuenow', String(n)); };
  const label = h('p', { class: 'zip-label', 'aria-live': 'polite' }, `جارٍ تجهيز ${toArabicDigits(0)} من ${toArabicDigits(total)}…`);
  const partsList = h('ol', { class: 'zip-parts', hidden: true });
  const note = h('p', { class: 'field-hint' }, 'صورة عالية الدقة لكل طالب (عرض ١٢٠٠ بكسل)، جاهزة للطباعة والنشر.',
    total > ZIP_PART_MAX_CARDS ? ` تُجهَّز في ملفات من ${toArabicDigits(ZIP_PART_MAX_CARDS)} صورة: نزّل كل ملف ليُجهَّز الذي بعده.` : '');
  let dialog = null, closeDialog = () => {}, closed = false;
  const done = modal({
    title: 'تنزيل البطاقات كصور (ZIP)',
    body: [label, bar, partsList, note],
    actions: [{ label: 'إلغاء', value: 'cancel', kind: 'ghost' }],
    onOpen: (d, close) => { dialog = d; closeDialog = close; d.classList.add('zip-modal'); },
  });
  done.then(() => { closed = true; ctl.abort(); });
  const t0 = performance.now();
  const canShareFile = (file) => { try { return !!(file && navigator.canShare && navigator.share && navigator.canShare({ files: [file] })); } catch { return false; } };
  const asFile = (blob, name) => { try { return new File([blob], name, { type: 'application/zip' }); } catch { return null; } };
  const imgs = (n) => countLabel(n, { one: 'صورة واحدة', two: 'صورتان', few: 'صور', many: 'صورة' });
  const mbOf = (b) => (b / 1048576).toLocaleString('ar-SA', { maximumFractionDigits: 1 });
  const rows = [];
  const row = (k) => {
    while (rows.length < k) {
      const li = h('li', { class: 'zip-part', 'data-part': String(rows.length + 1) }, h('span', { class: 'zip-part-name' }), h('span', { class: 'zip-part-end' }, 'في الانتظار'));
      rows.push(li); partsList.append(li);
    }
    return rows[k - 1];
  };
  let logoBitmap = null;
  let start = 0, part = 0, per = ZIP_PART_MAX_CARDS, bytesAll = 0;
  try {
    logoBitmap = await decodeLogoBitmap(logo);
    while (start < total) {
      part++;
      let parts = part - 1 + Math.ceil((total - start) / per);
      const multi = parts > 1;
      if (multi) {
        partsList.hidden = false;
        for (let k = 1; k <= parts; k++) row(k).querySelector('.zip-part-name').textContent = `الجزء ${toArabicDigits(k)} من ${toArabicDigits(parts)}`;
        rows.slice(parts).forEach((li) => li.remove());
        rows.length = Math.min(rows.length, parts);
        row(part).querySelector('.zip-part-end').textContent = 'جارٍ التجهيز…';
        row(part).classList.add('is-working');
      }
      const from = start;
      const res = await buildCardsZipPart(students, {
        start, names, maxCards: per, maxBytes: ZIP_PART_MAX_BYTES, mosqueName, logo, logoBitmap, signal: ctl.signal, card,
        onProgress: (n, of) => {
          setProgress(from + n);
          label.textContent = multi ? `الجزء ${toArabicDigits(part)} من ${toArabicDigits(parts)}: جارٍ تجهيز ${toArabicDigits(n)} من ${toArabicDigits(of)}…`
            : `جارٍ تجهيز ${toArabicDigits(n)} من ${toArabicDigits(total)}…`;
        },
      });
      if (closed) return;
      start += res.count;
      bytesAll += res.blob.size;
      if (start < total && res.count < per) { // byte cap reached: smaller parts from now on
        per = res.count;
        parts = part + Math.ceil((total - start) / per);
      }
      if (!multi && start >= total) { // everything fits in one archive: the classic ready state
        const filename = cardsZipName({ mosqueName, scope });
        dialog.dataset.zipMs = String(Math.round(performance.now() - t0));
        dialog.dataset.zipBytes = String(res.blob.size);
        dialog.dataset.zipParts = '1';
        label.textContent = `جاهز: ${imgs(total)} (${mbOf(res.blob.size)} م.ب)`;
        dialog.classList.add('is-ready');
        const blob = res.blob;
        const file = asFile(blob, filename);
        const actions = dialog.querySelector('.modal-actions');
        actions.replaceChildren(...[
          h('button', { type: 'button', class: 'btn btn-ghost', 'data-action': 'close', onClick: () => closeDialog(null) }, 'إغلاق'),
          canShareFile(file) ? h('button', { type: 'button', class: 'btn', 'data-action': 'zip-share', onClick: async () => { const r = await shareOrDownload(blob, filename, filename); if (r) { onDone(); closeDialog(null); } } }, icon('share'), 'مشاركة') : null,
          h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'zip-download', onClick: () => { downloadBlob(blob, filename); onDone(); closeDialog(null); } }, icon('download'), 'تنزيل الملف'),
        ].filter(Boolean));
        actions.querySelector('[data-action="zip-download"]').focus();
        return;
      }
      // one part of several: wait for the user's tap, hand it off, drop it, go on
      const filename = cardsZipName({ mosqueName, scope, part, parts });
      const li = row(part);
      li.classList.remove('is-working');
      li.classList.add('is-ready');
      li.querySelector('.zip-part-name').textContent = `الجزء ${toArabicDigits(part)} من ${toArabicDigits(parts)} — ${imgs(res.count)} (${mbOf(res.blob.size)} م.ب)`;
      label.textContent = `الجزء ${toArabicDigits(part)} من ${toArabicDigits(parts)} جاهز`;
      dialog.classList.add('is-part-ready');
      let blob = res.blob;
      const file = asFile(blob, filename);
      await new Promise((resolve) => {
        const end = li.querySelector('.zip-part-end');
        end.replaceChildren(...[
          canShareFile(file) ? h('button', { type: 'button', class: 'btn btn-sm', 'data-action': 'zip-share', 'data-part': String(part),
            onClick: async () => { if (await shareOrDownload(blob, filename, filename)) resolve(); } }, icon('share', 18), 'مشاركة') : null,
          h('button', { type: 'button', class: 'btn btn-sm btn-primary', 'data-action': 'zip-download', 'data-part': String(part),
            onClick: () => { downloadBlob(blob, filename); resolve(); } }, icon('download', 18), 'تنزيل'),
        ].filter(Boolean));
        end.querySelector('[data-action="zip-download"]').focus();
        done.then(resolve);
      });
      blob = null; // released: the next part is built only now (bounded memory)
      if (closed) return;
      dialog.classList.remove('is-part-ready');
      li.classList.replace('is-ready', 'is-done');
      li.querySelector('.zip-part-end').replaceChildren(icon('check', 18), 'تم');
    }
    // all parts handed off
    onDone();
    dialog.dataset.zipMs = String(Math.round(performance.now() - t0));
    dialog.dataset.zipBytes = String(bytesAll);
    dialog.dataset.zipParts = String(part);
    dialog.classList.add('is-ready', 'is-done');
    label.textContent = `تم: ${imgs(total)} في ${countLabel(part, { one: 'ملف واحد', two: 'ملفين', few: 'ملفات', many: 'ملفاً' })}`;
    dialog.querySelector('.modal-actions').replaceChildren(
      h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'close', onClick: () => closeDialog(null) }, 'إغلاق'));
  } catch (err) {
    if (err?.name !== 'AbortError') { closeDialog(null); toast('تعذّر تجهيز الصور', 'error'); }
  } finally {
    logoBitmap?.close?.();
  }
}

// ---------- view ----------

export async function render(root, params = {}) {
  const settings = await getSettings(); // not appState: importing app.js would boot the app (tests)
  const mosqueName = settings.mosqueName || '';
  const logo = settings.mosqueLogo instanceof Blob ? settings.mosqueLogo : null;
  const logoSrc = await logoUrl(logo);
  const single = params.id !== undefined;
  const L0 = layoutOf(settings.cardLayout);
  const state = {
    layout: L0.key,
    // the picker: the chosen size (a preset key, 'stickers' or 'custom') and the orientation of the presets
    size: L0.preset,
    orient: L0.preset === 'stickers' || L0.preset === 'custom' ? 'p' : L0.orient,
    cuts: settings.cardCutMarks !== false,
    halaqa: !single && Object.prototype.hasOwnProperty.call(params, 'halaqa') ? String(params.halaqa) : null,
    picked: null, // Set of hand-picked ids, or null = everyone in the filter
    link: null, // the `ids=…`/`sel=…` query the picked set came from (kept in the hash until the selection changes)
    selExpired: false, // a `?sel=` link whose list is gone (another tab, a closed tab)
    newOnly: !single && params.new === '1', // only the «جديدة» set
    showHalaqa: settings.cardHalaqa !== false,
    punch: settings.cardPunchMark !== false,
    back: settings.cardBack === true,
    // the parent QR on each back: with sync only (default on); never printed without sync, whatever is stored
    parentQr: settings.cardParentQr !== false,
    photoFilter: !single && ['none', 'with'].includes(params.photo) ? params.photo : 'all', // all | none (no photo) | with
  };
  const photo = (settings.photoDisplay?.cards ?? photosShown('cards')) !== false;
  const cardOpts = () => ({ showHalaqa: state.showHalaqa, punch: state.punch, photo });
  const hasPhoto = (s) => s.photo instanceof Blob;
  const backEntries = socialEntries(settings.socialLinks, settings.countryCode);
  const backSvgs = backEntries.map((e) => qrSvg(e.url, 4));
  const syncState = await getSyncState().catch(() => null);
  // TODO(1.9 card back): the per-student parent QR is gone (parents use the portal); the back is rebuilt with the
  // portal line and one mosque QR. Until then no parent QR is printed and its option stays hidden.
  const canParent = false;
  const parentOn = () => canParent && state.parentQr;
  const parentCache = new Map(); // id → the student's parent QR (SVG)

  const page = h('section', { class: ['page', 'cards-page', single && 'is-single-page'] });
  root.append(page);

  let all = [];
  let student = null;
  if (single) {
    student = await getStudent(params.id);
    if (!student) {
      page.append(h('div', { class: 'card' }, emptyState({
        icon: 'qr', title: 'الطالب غير موجود', text: 'ربما حُذف هذا الطالب أو أن الرابط غير صحيح.',
        action: h('a', { href: '#/cards', class: 'btn btn-primary' }, 'كل البطاقات'),
      })));
      return;
    }
  } else {
    all = await listStudents();
    // a set given by link (a hand-off: the imported students, the ones just photographed): exactly those, unknown
    // ids ignored; a `?sel=` token with nothing behind it (another tab) selects nobody, never the whole roster
    const stored = params.sel !== undefined && params.ids === undefined ? readSelection(String(params.sel), tabStore()) : null;
    const linked = params.ids !== undefined ? parseIdList(params.ids)
      : params.sel !== undefined ? stored ?? [] : null;
    if (params.ids !== undefined) state.link = `ids=${parseIdList(params.ids).map(encodeURIComponent).join(',')}`;
    else if (params.sel !== undefined) { state.link = `sel=${encodeURIComponent(String(params.sel))}`; state.selExpired = stored === null; }
    if (linked) {
      const known = new Set(all.map((s) => s.id));
      state.picked = new Set(linked.filter((id) => known.has(id)));
    }
  }
  // The «جديدة» set as it was when the screen opened: printing it does not empty the screen (a reprint stays one tap).
  const newIds = new Set(newCardStudents(all, settings.cardsPrintedAt).map((s) => s.id));
  // Name fitting measures text with the app font: make sure it is loaded (never wait long for it).
  try { await Promise.race([document.fonts?.load(`700 40px ${FONT_STACK}`, 'سجل حضور رجال الفجر'), new Promise((r) => setTimeout(r, 1500))]); } catch { /* fallback metrics */ }

  const byHalaqa = () => (state.halaqa === null ? filterStudents(all) : filterStudents(all, { halaqa: state.halaqa }));
  const base = () => byHalaqa().filter((s) => (state.photoFilter === 'all' || (state.photoFilter === 'none') !== hasPhoto(s))
    && (!state.newOnly || newIds.has(s.id)));
  const shownNow = () => (single ? [student] : state.picked ? base().filter((s) => state.picked.has(s.id)) : base());

  // ---------- toolbar ----------
  const title = h('h2', { class: 'cards-title' });
  const sub = h('p', { class: 'cards-sub', 'data-counts': '' });
  // ---------- size picker: the recommended size first, the others under «مقاسات أخرى» ----------
  const isPreset = (size) => PRESETS.some((p) => p.key === size);
  function setLayout(value) {
    if (state.layout === value) { paintPicker(); return; }
    state.layout = value;
    saveSettings({ cardLayout: value }).catch(() => {});
    refresh();
  }
  const choose = (size) => {
    state.size = size;
    if (isPreset(size)) setLayout(`${size}-${state.orient}`);
    else if (size === 'stickers') setLayout('stickers');
    else { // custom: the fields' size when it is accepted, else the layout stays until one is
      const r = customResult();
      if (r?.ok) setLayout(r.value); else paintPicker();
      if (!customW.value.trim()) customW.focus(); // only when there is something to type (no keyboard otherwise)
    }
  };
  const choiceBtn = (size, label, tag = null) => h('button', { type: 'button', class: 'size-choice', 'data-size': size, onClick: () => choose(size) },
    h('span', { class: 'size-choice-name' }, label, tag), h('span', { class: 'size-choice-meta' }));
  const [recommended, ...others] = [...PRESETS].sort((a, b) => Number(!!b.recommended) - Number(!!a.recommended));
  const mainChoice = choiceBtn(recommended.key, recommended.label, h('span', { class: 'badge badge-gold' }, 'مُوصى به'));
  const moreChoices = [...others.map((p) => choiceBtn(p.key, p.label)), choiceBtn('stickers', 'ملصقات'), choiceBtn('custom', 'مقاس مخصص')];
  const choices = [mainChoice, ...moreChoices];

  const orientBtns = [['p', 'عمودي'], ['l', 'أفقي']].map(([o, label]) => h('button', { type: 'button', 'data-orient': o, onClick: () => {
    state.orient = o;
    if (isPreset(state.size)) setLayout(`${state.size}-${o}`); else paintPicker();
  } }, label));
  const orientRow = h('div', { class: 'segmented is-block cards-orient', role: 'group', 'aria-labelledby': 'cards-orient-label' }, orientBtns);
  // The orientation sits under the chosen size: under the recommended one, or under the «مقاسات أخرى» grid with
  // the chosen size named (paintPicker moves it).
  const orientLabel = h('span', { class: 'field-hint cards-orient-label', id: 'cards-orient-label' });
  const orientWrap = h('div', { class: 'cards-orient-wrap' }, orientLabel, orientRow);

  // custom: the holder's inside opening, measured with a ruler; saved as soon as it is accepted (change / blur)
  const sizeInput = (attr) => h('input', { class: 'input', type: 'text', inputmode: 'decimal', autocomplete: 'off', enterkeyhint: 'done', [attr]: '' });
  const customW = sizeInput('data-custom-w');
  const customH = sizeInput('data-custom-h');
  if (L0.preset === 'custom') { // the stored printed size, back to the inside opening (+ 2 mm)
    customW.value = String(Math.round((L0.cardW + 2) * 10) / 10);
    customH.value = String(Math.round((L0.cardH + 2) * 10) / 10);
  }
  const customOut = h('p', { class: 'cards-custom-result', 'data-custom-result': '', 'aria-live': 'polite' });
  /** The fields' size checked (parseCustom), or null while one is still empty. */
  function customResult() {
    const w = mmInput(customW.value), hh = mmInput(customH.value);
    return Number.isNaN(w) || Number.isNaN(hh) ? null : parseCustom(w, hh);
  }
  function paintCustom() {
    const r = customResult();
    customOut.classList.toggle('is-refused', !!r && !r.ok);
    if (r?.ok) { customOut.textContent = `تُطبع ${sizeLine(r.value)}`; return; }
    // pending or refused: say which size prints meanwhile (the previous one)
    const L = layoutOf(state.layout);
    customOut.replaceChildren(h('span', { class: 'cards-custom-why' }, r ? r.reason : 'اكتب مقاس الغلاف'),
      h('span', { class: 'cards-custom-now' }, ` — ${nowPrinting(L)}`));
  }
  for (const input of [customW, customH]) {
    input.addEventListener('input', paintCustom);
    input.addEventListener('change', () => {
      const r = customResult();
      if (r?.ok) setLayout(r.value); // refused: the previous layout stays
    });
  }
  const customForm = h('div', { class: 'cards-custom', hidden: true },
    h('div', { class: 'cards-custom-fields' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'العرض (مم)'), customW),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'الارتفاع (مم)'), customH)),
    h('p', { class: 'field-hint' }, 'قِس فتحة الغلاف من الداخل بالمسطرة'),
    customOut);

  const morePanel = h('div', { class: 'cards-sizes-list', id: 'cards-sizes-list', hidden: true }, moreChoices, customForm);
  const moreBtn = h('button', { type: 'button', class: 'btn btn-sm btn-ghost cards-sizes-more', 'data-sizes-more': '', 'aria-expanded': 'false',
    'aria-controls': 'cards-sizes-list', onClick: () => setMore(moreBtn.getAttribute('aria-expanded') !== 'true') },
  icon('chevron', 18), 'مقاسات أخرى');
  function setMore(open) {
    moreBtn.setAttribute('aria-expanded', String(open));
    morePanel.hidden = !open;
  }
  setMore(state.size !== recommended.key); // a saved size from the list shows it

  function paintPicker() {
    for (const c of choices) {
      const size = c.dataset.size;
      c.setAttribute('aria-pressed', String(state.size === size));
      const value = isPreset(size) ? `${size}-${state.orient}` : size === 'stickers' ? 'stickers'
        : layoutOf(state.layout).preset === 'custom' ? state.layout : null;
      c.querySelector('.size-choice-meta').textContent = value ? sizeLine(value) + (size === 'stickers' ? '، الرمز والاسم فقط' : '') : 'بمقاس غلافك';
    }
    for (const b of orientBtns) b.setAttribute('aria-pressed', String(state.orient === b.dataset.orient));
    orientWrap.hidden = !isPreset(state.size); // stickers have one shape; a custom size's numbers decide
    const inMore = isPreset(state.size) && state.size !== recommended.key;
    if (inMore && orientWrap.nextElementSibling !== customForm) customForm.before(orientWrap);
    if (!inMore && orientWrap.previousElementSibling !== mainChoice) mainChoice.after(orientWrap);
    orientLabel.textContent = `اتجاه ${PRESETS.find((p) => p.key === state.size)?.label ?? ''}`;
    orientLabel.hidden = !inMore;
    customForm.hidden = state.size !== 'custom';
    paintCustom();
  }
  const layoutField = h('div', { class: 'field cards-layout' },
    h('span', { class: 'field-label', id: 'cards-size-label' }, 'مقاس البطاقة'),
    h('div', { class: 'cards-sizes', role: 'group', 'aria-labelledby': 'cards-size-label' }, mainChoice, orientWrap, moreBtn, morePanel));

  const cutsInput = h('input', { type: 'checkbox', role: 'switch', class: 'switch', 'data-cuts': '', checked: state.cuts });
  cutsInput.addEventListener('change', () => {
    state.cuts = cutsInput.checked;
    sheets.classList.toggle('has-cuts', state.cuts);
    paintOptionsSummary();
    saveSettings({ cardCutMarks: state.cuts }).catch(() => {});
  });
  const cutsRow = h('label', { class: 'cards-cuts' },
    h('span', { class: 'cards-cuts-text' }, h('span', { class: 'cards-cuts-label' }, 'علامات القص'), h('span', { class: 'field-hint' }, 'خطوط متقطعة حول البطاقات وعلامات في الهوامش')),
    cutsInput);
  const optionRow = (label, hint, attr, checked, onChange) => {
    const input = h('input', { type: 'checkbox', role: 'switch', class: 'switch', [attr]: '', checked });
    input.addEventListener('change', () => onChange(input.checked));
    return h('label', { class: 'cards-cuts' },
      h('span', { class: 'cards-cuts-text' }, h('span', { class: 'cards-cuts-label' }, label), h('span', { class: 'field-hint' }, hint)), input);
  };
  const halaqaRow = optionRow('إظهار الحلقة على البطاقة', 'الطالب بلا حلقة لا يظهر له سطر حلقة أبداً', 'data-card-halaqa', state.showHalaqa, (v) => {
    state.showHalaqa = v;
    saveSettings({ cardHalaqa: v }).catch(() => {});
    refresh();
  });
  const punchRow = optionRow('علامة ثقب الشريط', 'دليل صغير أعلى بطاقة التعليق لموضع ثقب الشريط', 'data-card-punch', state.punch, (v) => {
    state.punch = v;
    saveSettings({ cardPunchMark: v }).catch(() => {});
    refresh();
  });

  const backRow = optionRow('طباعة الوجه الخلفي', '', 'data-card-back', state.back, (v) => {
    state.back = v;
    saveSettings({ cardBack: v }).catch(() => {});
    refresh();
  });
  const backInput = backRow.querySelector('input');
  /** What the back holds now: the hint, and the switch (off and disabled when there is nothing to print). */
  const paintBackRow = () => {
    const contacts = backEntries.length ? `رموز التواصل (${toArabicDigits(backEntries.length)})` : '';
    const what = parentOn() ? (contacts ? `رمز ولي الأمر و${contacts}` : 'رمز ولي الأمر') : contacts;
    backRow.querySelector('.field-hint').textContent = what
      ? `${what} على ظهر كل بطاقة — اطبع على الوجهين واقلب على الحافة الطويلة`
      : 'أضف روابط المسجد أولاً من الإعدادات ← الصور والبطاقات';
    backInput.disabled = !what;
    backInput.checked = state.back && !!what;
  };
  // the student's own parent-page QR on the back (device-local; shown only with sync)
  const parentRow = optionRow('رمز ولي الأمر على ظهر البطاقة', 'من يحمل البطاقة يرى حضور الطالب', 'data-card-parent', state.parentQr, (v) => {
    state.parentQr = v;
    saveSettings({ cardParentQr: v }).catch(() => {});
    refresh();
  });
  parentRow.hidden = !canParent;
  // printed from a local http copy, the parent link only works on this network: say so
  const localNote = h('p', { class: 'field-hint cards-local-note', 'data-parent-local': '', role: 'note', hidden: true }, PARENT_LOCAL_NOTE);
  // a small size holds fewer contact codes on its back than are set: say so under the option
  const backNote = h('p', { class: 'field-hint cards-back-note', 'data-back-note': '', hidden: true });

  // The hash follows the screen: the link's selection stays in it only while that selection is the one shown.
  const syncHash = () => history.replaceState(history.state, '', cardsHash(state.halaqa, state.newOnly, state.picked ? state.link : null));
  const dropLink = () => { state.link = null; state.selExpired = false; syncHash(); };
  const pickBtn = h('button', { type: 'button', class: 'btn', 'data-action': 'pick', onClick: async () => {
    const sel = await pickStudents(base(), state.picked);
    if (sel === undefined) return;
    state.picked = sel.size ? sel : null;
    dropLink();
    refresh();
  } }, icon('users'), h('span', { class: 'pick-label' }, 'اختيار الطلاب'));
  const clearPick = h('button', { type: 'button', class: 'chip is-active pick-clear', 'data-action': 'clear-pick', hidden: true,
    onClick: () => { state.picked = null; dropLink(); refresh(); } }, icon('x'), 'إلغاء الاختيار');

  let onLayoutChange = () => {};
  const printBtn = h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'print', onClick: () => window.print() }, icon('print'), 'طباعة / PDF');
  const actions = h('div', { class: 'cards-actions' }, printBtn);
  let zipBtn = null;
  if (single) {
    const s = student;
    const sharer = createImageShare({ onError: () => toast('تعذّر إنشاء الصورة', 'error') });
    onCleanup(() => sharer.dispose());
    const pngName = `بطاقة-${fileSafe(s.name)}-${fileSafe(s.id)}.png`;
    const pngOpts = () => ({ mosqueName, logo, layout: state.layout, ...cardOpts() });
    const setSharer = () => sharer.set({ filename: pngName, title: `بطاقة ${s.name}`, render: () => renderStudentCard(s, pngOpts()) });
    setSharer();
    onLayoutChange = setSharer;
    const dl = h('button', { type: 'button', class: 'btn', 'data-action': 'download-card', onClick: async () => {
      if (dl.getAttribute('aria-busy') === 'true') return;
      dl.setAttribute('aria-busy', 'true');
      try { downloadBlob(await renderStudentCard(s, pngOpts()), pngName); } catch { toast('تعذّر إنشاء الصورة', 'error'); } finally { dl.removeAttribute('aria-busy'); }
    } }, icon('download'), 'تنزيل صورة عالية الدقة');
    // WhatsApp: the same high-res PNG with a short caption, to the student's or parents' chat or a group.
    const wa = waButton({ 'data-action': 'wa-card', onClick: (e) => sharer.run(e.currentTarget, (blob) => shareToWhatsApp({
      files: [new File([blob], pngName, { type: blob.type || 'image/png' })],
      text: `بطاقة حضور صلاة الفجر — ${s.name}${mosqueName ? ` — ${mosqueName}` : ''}\nتُمسح عند الحضور لتسجيله.`,
      title: `بطاقة ${s.name}`,
    })) });
    actions.append(wa, dl, h('button', { type: 'button', class: 'btn share-btn', 'data-action': 'share-card', onClick: (e) => sharer.share(e.currentTarget) }, icon('share'), 'مشاركة'));
  } else {
    zipBtn = h('button', { type: 'button', class: 'btn', 'data-action': 'zip', onClick: () => {
      const list = shownNow();
      if (!list.length) return;
      const at = Date.now(); // the click, not the end of a long export: a student added meanwhile stays «جديدة»
      const scope = state.picked ? `مختارون-${list.length}` : state.halaqa === null ? 'الكل' : state.halaqa === '' ? 'بدون حلقة' : state.halaqa;
      exportZip(list, { mosqueName, logo, scope: state.photoFilter === 'none' ? `${scope}-بدون-صورة` : state.photoFilter === 'with' ? `${scope}-بصورة` : scope,
        card: { layout: state.layout, ...cardOpts() }, onDone: () => markPrinted(list.map((s) => s.id), at) });
    } }, icon('download'), 'الصور (ZIP)');
    actions.append(zipBtn);
  }

  const filters = h('div', { class: 'cards-filters' });
  const photoChips = ['all', 'none', 'with'].map((v) => h('button', {
    type: 'button', class: 'chip', 'data-photo-filter': v, 'aria-pressed': String(state.photoFilter === v),
    onClick: () => {
      if (state.photoFilter === v) return;
      state.photoFilter = v;
      photoChips.forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.photoFilter === v)));
      refresh();
    },
  }));
  const paintPhotoChips = () => {
    const list = byHalaqa();
    const none = list.filter((s) => !hasPhoto(s)).length;
    const text = { all: `الكل (${toArabicDigits(list.length)})`, none: `بدون صورة (${toArabicDigits(none)})`, with: `بصورة (${toArabicDigits(list.length - none)})` };
    for (const c of photoChips) c.textContent = text[c.dataset.photoFilter];
  };
  // «الجديدة منذ آخر طباعة (n)»: the students whose card is not on paper yet (core/cards-new)
  const newChip = h('button', { type: 'button', class: 'chip', 'data-new-filter': '', 'aria-pressed': String(state.newOnly), onClick: () => {
    state.newOnly = !state.newOnly;
    newChip.setAttribute('aria-pressed', String(state.newOnly));
    syncHash();
    refresh();
  } });
  const paintNewChip = () => {
    newChip.textContent = `الجديدة منذ آخر طباعة (${toArabicDigits(byHalaqa().filter((s) => newIds.has(s.id)).length)})`;
  };
  if (!single && all.length) {
    filters.append(halaqaFilter(all, state.halaqa, (v) => {
      state.halaqa = v;
      syncHash(); // keeps the link's selection in the hash (no re-route)
      refresh();
    }), h('div', { class: 'chips cards-photo-filter', role: 'group', 'aria-label': 'الصور' }, photoChips),
    h('div', { class: 'chips cards-new-filter' }, newChip), pickBtn, clearPick);
  }
  const tip = h('p', { class: 'cards-tip' }, icon('info', 18),
    h('span', null, 'للطباعة أو الحفظ PDF: اختر ورق A4 والمقياس ١٠٠٪ (الحجم الفعلي)، وألغِ «الرؤوس والتذييلات». ',
      h('span', { class: 'cards-tip-extra' }, 'قصّ على علامات القص، وتأكد بعد الطباعة أن جوال الماسح يقرأ الرمز.')));
  // The set-once options in one box: open until cards were printed on this device, then one summary line.
  const optionsText = h('span', { class: 'cards-options-text' });
  const optionsSummary = h('summary', { class: 'cards-options-summary' }, optionsText);
  const optionsBox = h('details', { class: 'cards-options-box' }, optionsSummary,
    h('div', { class: 'cards-options-body' }, layoutField,
      h('div', { class: 'cards-options' }, halaqaRow, punchRow, backRow, parentRow, localNote, backNote, cutsRow)));
  optionsBox.open = !Number.isFinite(settings.cardsPrintedAt);
  let backsOn = false; // the back side prints now (refresh)
  function paintOptionsSummary() {
    const L = layoutOf(state.layout);
    const size = L.kind === 'sticker' ? 'ملصقات' : L.preset === 'custom' ? 'مقاس مخصص' : L.label.replace(/\s*\(.*\)\s*$/, '');
    const parts = [size, L.kind === 'badge' && L.preset !== 'custom' ? (L.orient === 'l' ? 'أفقي' : 'عمودي') : null,
      state.cuts ? 'علامات القص' : null, backsOn ? 'الوجه الخلفي' : null].filter(Boolean);
    optionsText.textContent = optionsSummary.title = `خيارات الطباعة: ${parts.join(' · ')}`;
  }
  const backLink = single ? h('a', { href: '#/cards', class: 'btn btn-sm btn-ghost cards-back' }, icon('back', 18), 'كل البطاقات') : null;

  page.append(h('div', { class: ['card card-hero cards-toolbar', !single && !all.length && 'is-empty'] },
    h('div', { class: 'cards-head' },
      h('span', { class: 'cards-icon', 'aria-hidden': 'true' }, icon('qr')),
      h('div', { class: 'cards-head-text' }, title, sub),
      backLink),
    h('div', { class: 'cards-controls' }, (!single && all.length) ? filters : null, optionsBox),
    actions,
    tip));

  // ---------- preview / print sheets ----------
  const sheets = h('div', { class: ['card-sheets', single && 'is-single', state.cuts && 'has-cuts'] });
  const emptyHost = h('div', { class: 'cards-empty-host' });
  const caption = single ? h('p', { class: 'cards-caption' }) : null;
  page.append(emptyHost, sheets);
  if (caption) page.append(caption);

  // Scale the real-size sheets (210 mm wide) to the preview column; single mode zooms onto the card.
  const fit = () => {
    const frame = sheets.querySelector('.sheet-frame');
    if (!frame) return;
    const L = layoutOf(state.layout);
    const w = frame.clientWidth;
    if (!w) return;
    sheets.style.setProperty('--k', String(w / ((single ? L.cardW + 2 * SINGLE_PAD_MM : PAGE_MM.w) * PX_PER_MM)));
  };
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(fit);
    ro.observe(sheets);
    onCleanup(() => ro.disconnect());
  }
  // Print page box while this view is mounted: A4 with margin 0 for browsers without named pages (@page fajr-cards).
  const pageStyle = h('style', { 'data-cards-page': '' }, '@page { size: A4 portrait; margin: 0; }');
  document.head.append(pageStyle);
  onCleanup(() => pageStyle.remove());
  // Printing (e.g. Ctrl+P) while the preview is still being built would print a partial set: warn.
  const onBeforePrint = () => {
    if (sheets.getAttribute('aria-busy') === 'true') toast('انتظر حتى تكتمل المعاينة ثم اطبع مرة أخرى — بعض البطاقات لم تُجهَّز بعد', 'warn');
  };
  // After a print, `cardsPrintedAt` (the print time) records what went on paper. Only a complete, non-empty
  // preview counts. Limit: Chrome (and the installed app) fire afterprint when the print dialog is cancelled too,
  // and nothing tells a cancel from a print, so a cancelled print there counts as printed.
  let printing = null; // { ids, at } of the print being made
  const onPrintStart = () => {
    const complete = sheets.getAttribute('aria-busy') !== 'true' && !!sheets.querySelector('.card-sheet');
    const ids = complete ? shownNow().map((s) => s.id) : [];
    printing = ids.length ? { ids, at: Date.now() } : null;
  };
  const onAfterPrint = () => {
    const p = printing;
    printing = null;
    if (p) markPrinted(p.ids, p.at);
  };
  window.addEventListener('beforeprint', onBeforePrint);
  window.addEventListener('beforeprint', onPrintStart);
  window.addEventListener('afterprint', onAfterPrint);
  onCleanup(() => {
    window.removeEventListener('beforeprint', onBeforePrint);
    window.removeEventListener('beforeprint', onPrintStart);
    window.removeEventListener('afterprint', onAfterPrint);
  });

  let token = 0;
  async function refresh() {
    const my = ++token;
    const L = layoutOf(state.layout);
    const shown = shownNow();
    const n = shown.length;
    // printed pages: with the back side on, every sheet has its back page after it
    const withParent = parentOn() && L.kind !== 'sticker';
    const backs = state.back && L.kind !== 'sticker' && (backEntries.length > 0 || withParent);
    const pages = sheetCount(n, state.layout, { single }) * (backs ? 2 : 1);
    page.dataset.layout = state.layout;
    paintPicker();
    punchRow.hidden = L.kind === 'sticker';
    halaqaRow.hidden = L.kind === 'sticker';
    backRow.hidden = L.kind === 'sticker';
    parentRow.hidden = !canParent || L.kind === 'sticker';
    paintBackRow();
    localNote.hidden = !(backs && withParent && localAddress());
    backsOn = backs;
    paintOptionsSummary();
    const backFits = backEntries.length && L.kind !== 'sticker'
      ? backLayout(state.layout, { count: backEntries.length, punch: state.punch, phone: backEntries.some((e) => e.key === 'phone'), parent: withParent }).count : 0;
    backNote.hidden = !(backs && backEntries.length && backFits < backEntries.length);
    backNote.textContent = backNote.hidden ? '' : `هذا المقاس يتسع لـ ${toArabicDigits(backFits)} من ${toArabicDigits(backEntries.length)} رموز تواصل`;
    onLayoutChange();
    if (!single && all.length) { paintPhotoChips(); paintNewChip(); }
    title.textContent = single ? `بطاقة ${student.name}`
      : state.picked ? 'بطاقات الطلاب المختارين'
        : (state.newOnly ? 'البطاقات الجديدة منذ آخر طباعة'
          : state.halaqa === null ? 'بطاقات جميع الطلاب' : state.halaqa === '' ? 'بطاقات الطلاب بدون حلقة' : `بطاقات ${state.halaqa}`)
          + (state.newOnly && state.halaqa !== null ? (state.halaqa === '' ? ' — بدون حلقة' : ` — ${state.halaqa}`) : '')
          + (state.photoFilter === 'none' ? ' — بدون صورة' : state.photoFilter === 'with' ? ' — بصورة' : '');
    sub.textContent = n ? `${countLabel(n, L.units)} — ${countLabel(pages, PAGES)}` : all.length ? 'لا يوجد طلاب في هذا الاختيار' : 'أضف طلاباً لتظهر بطاقاتهم هنا';
    if (single) caption.textContent = `تُطبع في وسط صفحة A4 بحجمها الحقيقي${state.cuts ? ' مع علامات القص' : ''}.`;
    // the count is what is printed: picked students that are also in the current halaqa filter
    pickBtn.querySelector('.pick-label').textContent = !state.picked ? 'اختيار الطلاب'
      : n === state.picked.size ? `اختيار الطلاب (${toArabicDigits(n)})` : `اختيار الطلاب (${toArabicDigits(n)} من ${toArabicDigits(state.picked.size)})`;
    pickBtn.classList.toggle('is-picked', !!state.picked);
    clearPick.hidden = !state.picked;
    printBtn.disabled = !n;
    if (zipBtn) zipBtn.disabled = !n;

    emptyHost.replaceChildren();
    sheets.replaceChildren();
    if (!n) {
      sheets.removeAttribute('aria-busy');
      emptyHost.append(h('div', { class: 'card cards-empty' }, emptyState({
        icon: 'users',
        title: !all.length ? 'لا يوجد طلاب بعد' : state.selExpired ? 'لم يعد هذا الاختيار محفوظاً'
          : state.picked ? 'لا يوجد طلاب مختارون في هذه التصفية'
          : state.newOnly ? 'لا جديد منذ آخر طباعة'
          : state.photoFilter === 'none' ? 'لكل الطلاب هنا صور' : state.photoFilter === 'with' ? 'لا يوجد طلاب بصور هنا' : 'لا يوجد طلاب في هذه الحلقة',
        text: state.selExpired && all.length ? 'رابط الاختيار يعمل في النافذة التي فُتح منها فقط. اختر الطلاب من جديد، أو اعرض كل البطاقات.' : undefined,
        action: !all.length ? (isScanner() ? syncLink() : h('a', { href: '#/students/new', class: 'btn btn-primary' }, icon('plus'), 'إضافة طالب'))
          : state.picked ? h('button', { type: 'button', class: 'btn', onClick: () => { state.picked = null; dropLink(); refresh(); } }, state.selExpired ? 'كل البطاقات' : 'إلغاء الاختيار')
            : h('a', { href: '#/cards', class: 'btn' }, 'كل البطاقات'),
      })));
      return;
    }
    // Sheets are built a few at a time with a yield in between, so hundreds of cards never freeze the page.
    sheets.setAttribute('aria-busy', 'true');
    printBtn.disabled = true;
    const per = single ? 1 : perPage(state.layout);
    if (single) {
      const [slot] = cardSlots(state.layout, { single: true });
      // the zoomed preview keeps a margin around the card so its crop marks show too
      sheets.style.setProperty('--cx', `${slot.x - SINGLE_PAD_MM}mm`);
      sheets.style.setProperty('--cy', `${slot.y - SINGLE_PAD_MM}mm`);
      sheets.style.setProperty('--frame-ratio', `${L.cardW + 2 * SINGLE_PAD_MM} / ${L.cardH + 2 * SINGLE_PAD_MM}`);
    }
    for (let i = 0; i < n; i += per) {
      const slice = shown.slice(i, i + per);
      let parentSvgs = null;
      if (backs && withParent) {
        parentSvgs = await parentSvgsFor(slice, syncState, parentCache);
        if (my !== token) return;
      }
      const frame = h('div', { class: 'sheet-frame', 'aria-label': `صفحة ${toArabicDigits(i / per + 1)}` },
        sheet(slice, { layout: state.layout, single, mosqueName, logoSrc, opts: cardOpts() }));
      sheets.append(frame);
      if (backs) {
        sheets.append(h('div', { class: 'sheet-frame is-back-frame', 'aria-label': `ظهر الصفحة ${toArabicDigits(i / per + 1)}` },
          backSheet(slice, { layout: state.layout, single, mosqueName, logoSrc, opts: cardOpts(), entries: backEntries, svgs: backSvgs, parentSvgs })));
      }
      if (i === 0) fit();
      if ((i / per) % 3 === 2) {
        await new Promise((r) => setTimeout(r, 0));
        if (my !== token) return;
      }
    }
    fit();
    sheets.removeAttribute('aria-busy');
    printBtn.disabled = false;
  }
  await refresh();
}
