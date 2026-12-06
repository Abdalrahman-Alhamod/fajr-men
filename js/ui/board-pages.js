// Shared boards and the daily report as a series of pages (WhatsApp album / PDF): at most `perPage` students per
// image (Settings → «عدد الطلاب في كل صورة»), 1080 px wide and never taller than PAGE_MAX_HEIGHT, with names
// drawn at ≥ 34 px so they stay legible after WhatsApp recompresses the image.
// Page 1: the dawn header (logo, mosque name, title, day/period), the summary line (e.g. «حضر ١٨ من ٢٥») and its
// progress bar; pages 2+: a compact header. Every page of a series carries «١ من ٣» and the filter (halaqa).
// The entry layout gets denser as `perPage` grows; a page whose long names would make it taller than the cap
// ends early and the rest moves on (so a page may hold fewer than `perPage`, never more).

import { toArabicDigits } from '../core/format.js';
import { pageLabel } from '../core/pages.js';
import { photosShown } from './avatar.js';
import {
  BOARD_W as W, BOARD_M as M, BOARD_COLORS as C, font, rrect, text, ellipsize, wrapLines, ensureFonts, decodeLogo,
  logoBadge, loadBrandMark, drawLogoBadge, drawStars, drawCrescent, drawOrnament, drawAvatar, drawMedal, drawSummary,
  drawFooter, cardShadow, MEDALS, MOSQUE_PATH, WINDOWS_PATH, ART_BOX, dayUnit,
} from './board-canvas.js';

/** Tallest page (px at 1080 wide): 9:16, the tallest shape WhatsApp shows without cropping the preview much. */
export const PAGE_MAX_HEIGHT = 1920;
/** Smallest name size on a page (px at 1080 wide). */
export const MIN_NAME_PX = 34;
const FOOTER_H = 104;
const BOTTOM_PAD = 34;

// Entry layouts, roomiest first; chosen from perPage (the user's density), the same on every page of a series.
// grid (daily / participants): two columns of cards — avatar, name (1–2 lines), the scan time under or beside the
// name: `order` lists the placements tried, the first one that shows the whole name wins.
const GRID_TIERS = [
  { upTo: 16, cols: 2, d: 84, name: 38, lineH: 41, padV: 11, gap: 11, time: 25, order: ['1-below', '2-side', '2-below'] },
  { upTo: 26, cols: 2, d: 68, name: 36, lineH: 41, padV: 9, gap: 9, time: 24, order: ['1-side', '1-below', '2-side', '2-below'] },
  { upTo: Infinity, cols: 2, d: 54, name: 34, lineH: 40, padV: 7, gap: 7, time: 24, order: ['1-side', '1-below', '2-side', '2-below'] },
];
// top (most present): one full-width row each — rank/medal, avatar, name (+ halaqa), days on the far side.
const TOP_TIERS = [
  { upTo: 10, h: 104, d: 76, name: 40, lineH: 40, sub: 26, medal: 30, count: 50, gap: 12 },
  { upTo: 16, h: 74, d: 58, name: 36, lineH: 40, sub: 24, medal: 24, count: 42, gap: 7 },
  { upTo: Infinity, h: 62, d: 46, name: 34, lineH: 40, sub: 22, medal: 21, count: 36, gap: 6 },
];
const tierOf = (tiers, perPage) => tiers.find((t) => perPage <= t.upTo);

/**
 * Lines of a name at the largest size from `max` down to MIN_NAME_PX that fits on one line; else wrapped on up
 * to `maxLines` lines at MIN_NAME_PX (ellipsized only if even that does not fit). Sets ctx.font.
 */
function nameLines(ctx, name, maxW, max, maxLines) {
  const s = toArabicDigits(String(name || '').trim());
  for (let px = max; px >= MIN_NAME_PX; px -= 1) {
    ctx.font = font(700, px);
    if (ctx.measureText(s).width <= maxW) return { lines: [s], px };
  }
  ctx.font = font(700, MIN_NAME_PX);
  const lines = wrapLines(ctx, s, maxW, maxLines);
  return { lines, px: MIN_NAME_PX };
}

// ---------- header ----------

const LOGO = { first: { top: 30, size: 176 }, other: { top: 22, size: 116 } }; // the mosque logo, large in the corner

/** Header of a page (first: full, else compact); returns its height. Draws nothing on a null ctx. */
function drawHeader(ctx, o, { first, index, total }) {
  const cx = W / 2;
  const period = (Array.isArray(o.period) ? o.period : o.period ? [o.period] : []).filter(Boolean);
  const line1 = [o.subtitle, period[0]].filter(Boolean).join(' — ');
  const rows = [];
  let y;
  if (first) {
    y = 62;
    if (o.mosqueName) { rows.push({ k: 'kicker', y }); y += 64; } else y += 10;
    rows.push({ k: 'title', y, px: 66 }); y += 62;
    if (line1) { rows.push({ k: 'line1', y, px: 33 }); y += 40; }
    if (period[1]) { rows.push({ k: 'line2', y, px: 27 }); y += 34; }
  } else {
    y = 64;
    rows.push({ k: 'title', y, px: 52 }); y += 54;
    if (line1) { rows.push({ k: 'line1', y, px: 30 }); y += 34; }
  }
  const s = first ? 0.3 : 0.2; // mosque art scale
  const artTop = y - (first ? 4 : 0);
  const ground = Math.round(artTop + ART_BOX.h * s);
  const height = ground + 8;
  if (!ctx) return height;

  // sky
  if (o.flat) {
    ctx.fillStyle = C.night; ctx.fillRect(0, 0, W, ground + 1);
  } else {
    const sky = ctx.createLinearGradient(0, 0, 0, ground);
    sky.addColorStop(0, '#07132A'); sky.addColorStop(0.45, C.night); sky.addColorStop(0.7, '#2A3A6B');
    sky.addColorStop(0.88, '#A8647C'); sky.addColorStop(1, '#F4A962');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, ground + 1);
    drawStars(ctx, ground * 0.7);
  }
  drawCrescent(ctx, first ? 104 : 96, first ? 70 : 52, first ? 24 : 18, o.flat);
  // sun behind the dome
  const sunY = artTop + 196 * s, sunR = 176 * s;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, ground); ctx.clip();
  if (!o.flat) {
    const glow = ctx.createRadialGradient(cx, sunY, sunR * 0.6, cx, sunY, sunR * 4);
    glow.addColorStop(0, 'rgba(255, 214, 140, .5)'); glow.addColorStop(1, 'rgba(242, 140, 100, 0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, ground);
  }
  const sun = ctx.createLinearGradient(0, sunY - sunR, 0, sunY + sunR);
  sun.addColorStop(0, '#FFE6A6'); sun.addColorStop(0.55, C.gold); sun.addColorStop(1, C.rose);
  ctx.fillStyle = sun;
  ctx.beginPath(); ctx.arc(cx, sunY, sunR, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // mosque on the paper ground
  ctx.save();
  ctx.translate(cx - (ART_BOX.w * s) / 2, artTop);
  ctx.scale(s, s);
  ctx.fillStyle = C.paper; ctx.fill(new Path2D(MOSQUE_PATH));
  ctx.fillStyle = '#F4B169'; ctx.fill(new Path2D(WINDOWS_PATH));
  ctx.restore();
  ctx.fillStyle = C.paper; ctx.fillRect(0, ground - 1, W, height - ground + 2);
  const line = ctx.createLinearGradient(0, 0, W, 0);
  line.addColorStop(0, 'rgba(240,138,107,0)'); line.addColorStop(0.5, 'rgba(242,181,68,.9)'); line.addColorStop(1, 'rgba(240,138,107,0)');
  ctx.fillStyle = line; ctx.fillRect(0, ground - 1, W, 3);

  // logo badge (right), page and filter pills (left)
  const lg = first ? LOGO.first : LOGO.other;
  if (o.badge) drawLogoBadge(ctx, o.badge, W - M - lg.size / 2 + 12, o.flat, lg.top, lg.size);
  const side = (o.badge ? lg.size : 0) + 24; // keep centred text clear of the corners
  let py = first ? 40 : 28;
  if (total > 1) { pill(ctx, pageLabel(index, total), M - 12, py, { px: 30, weight: 700, ink: '#0B1B33', fill: C.gold }); py += 64; }
  if (o.filterLabel) pill(ctx, o.filterLabel, M - 12, py, { px: 25, weight: 500, ink: '#FFE3AE', fill: 'rgba(11, 27, 51, .55)', edge: 'rgba(242, 181, 68, .7)', maxW: 250 });

  ctx.textBaseline = 'middle';
  const maxW = W - 2 * Math.max(M + side - 12, 290);
  for (const r of rows) {
    if (r.k === 'kicker') {
      ctx.font = font(500, 32);
      const w = Math.min(ctx.measureText(toArabicDigits(o.mosqueName)).width, maxW);
      text(ctx, o.mosqueName, cx, r.y, { color: C.gold, maxW });
      drawOrnament(ctx, cx, r.y + 2, w / 2 + 22, 60, 'rgba(242, 181, 68, .9)');
    } else if (r.k === 'title') {
      ctx.save();
      if (!o.flat) { ctx.shadowColor = 'rgba(0, 0, 0, .35)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 3; }
      text(ctx, o.title, cx, r.y, { f: font(700, r.px), color: '#FFFFFF', maxW });
      ctx.restore();
    } else if (r.k === 'line1') {
      text(ctx, line1, cx, r.y, { f: font(500, r.px), color: '#F6D9A8', maxW: W - 2 * M - 2 * (first ? side : 150) });
    } else if (r.k === 'line2') {
      text(ctx, period[1], cx, r.y, { f: font(400, r.px), color: '#C3D0E2', maxW });
    }
  }
  return height;
}

/** Rounded label starting at x (left edge, LTR), top y. */
function pill(ctx, label, x, y, { px, weight, ink, fill, edge = null, maxW = 400 }) {
  ctx.font = font(weight, px);
  const s = ellipsize(ctx, toArabicDigits(label), maxW);
  const w = ctx.measureText(s).width + px * 1.4, h = Math.round(px * 1.75);
  ctx.save();
  rrect(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = fill; ctx.fill();
  if (edge) { ctx.strokeStyle = edge; ctx.lineWidth = 1.5; ctx.stroke(); }
  ctx.restore();
  ctx.textBaseline = 'middle';
  text(ctx, s, x + w / 2, y + h / 2 + 1, { color: ink, align: 'center' });
}

// ---------- entries ----------

const CELL_PAD = 18;

/**
 * Grid cell layout for one entry: the name at its size on 1–2 lines, where the time goes (the tier's first
 * placement that shows the whole name) and the height the cell needs.
 */
function gridCell(ctx, e, t, cellW, photos, hasTime) {
  const d = photos ? t.d : 0;
  const full = cellW - 2 * CELL_PAD - (d ? d + 18 : 4);
  const time = hasTime && e.line ? toArabicDigits(e.line) : '';
  ctx.font = font(500, t.time);
  const pillW = time ? ctx.measureText(time).width + 30 : 0;
  const pillH = Math.round(t.time * 1.45);
  let nm = null, timeAt = null;
  if (time) {
    for (const k of t.order) {
      const [lines, at] = [Number(k[0]), k.slice(2)];
      const fit = nameLines(ctx, e.student?.name, at === 'side' ? full - pillW - 16 : full, t.name, lines);
      if (!fit.lines.some((l) => l.endsWith('…')) || k === '2-below') { nm = fit; timeAt = at; break; }
    }
  } else nm = nameLines(ctx, e.student?.name, full, t.name, 2);
  const textH = nm.lines.length * t.lineH + (timeAt === 'below' ? pillH + 4 : 0);
  return {
    ...nm, time, timeAt, pillW, pillH,
    need: Math.round(Math.max(d + 16, textH) + 2 * t.padV + (d ? 0 : 8)),
    truncated: nm.lines.some((l) => l.endsWith('…')),
  };
}

function drawGridCell(ctx, e, bmp, x, y, w, h, t, cell, photos) {
  ctx.save();
  cardShadow(ctx, 18, 5, 0.07);
  rrect(ctx, x, y, w, h, 22);
  ctx.fillStyle = C.card; ctx.fill();
  ctx.restore();
  rrect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 22);
  ctx.strokeStyle = C.border; ctx.lineWidth = 1; ctx.stroke();
  const cy = y + h / 2;
  const d = photos ? t.d : 0;
  if (d) drawAvatar(ctx, e.student, bmp, x + w - CELL_PAD - d / 2 - 2, cy, d, ['#F6C35A', '#F2B544', '#F08A6B']);
  else { // photos off: a dawn-coloured accent on the leading edge instead of the avatar
    const g = ctx.createLinearGradient(0, y + 14, 0, y + h - 14);
    g.addColorStop(0, '#F6C35A'); g.addColorStop(1, '#F08A6B');
    rrect(ctx, x + w - 12, y + 14, 5, h - 28, 2.5);
    ctx.fillStyle = g; ctx.fill();
  }
  const xr = x + w - CELL_PAD - (d ? d + 18 : 4);
  const blockH = cell.lines.length * t.lineH + (cell.timeAt === 'below' ? cell.pillH + 4 : 0);
  let ly = cy - blockH / 2 + t.lineH / 2;
  ctx.textBaseline = 'middle';
  ctx.font = font(700, cell.px);
  for (const l of cell.lines) { text(ctx, l, xr, ly + 1, { color: C.text, align: 'right' }); ly += t.lineH; }
  if (cell.time) {
    const { pillW: pw, pillH: ph } = cell;
    const px = cell.timeAt === 'below' ? xr - pw : x + CELL_PAD;
    const pyc = cell.timeAt === 'below' ? ly - t.lineH / 2 + 4 + ph / 2 : cy;
    rrect(ctx, px, pyc - ph / 2, pw, ph, ph / 2);
    ctx.fillStyle = 'rgba(34, 160, 107, .13)'; ctx.fill();
    text(ctx, cell.time, px + pw / 2, pyc + 1, { f: font(500, t.time), color: C.presentText, align: 'center' });
  }
}

const COUNT_W = 150;

/**
 * Top row layout: the name on one line, or two (at MIN_NAME_PX) when it is very long — the row then grows just
 * enough for two lines and the halaqa follows the second line if it fits there.
 */
function topRow(ctx, e, t, photos, showSub) {
  const w = W - 2 * M;
  const rankX = M + w - 18 - t.medal * 1.25;
  const d = photos ? t.d : 0;
  const avX = rankX - t.medal * 1.3 - 12 - d / 2;
  const nameRight = d ? avX - d / 2 - 18 : rankX - t.medal * 1.3 - 14;
  const nameMax = nameRight - (M + COUNT_W) - 22;
  const nm = nameLines(ctx, e.student?.name, nameMax, t.name, 2);
  const sub = showSub && e.line ? toArabicDigits(e.line) : '';
  const h = nm.lines.length > 1 ? Math.max(t.h, 2 * t.lineH + 12) : t.h;
  return { ...nm, sub, rankX, d, avX, nameRight, nameMax, h, truncated: nm.lines.some((l) => l.endsWith('…')) };
}

function drawTopRow(ctx, e, bmp, y, t, row, photos) {
  const x = M, w = W - 2 * M, h = row.h;
  const medal = MEDALS[e.rank];
  ctx.save();
  cardShadow(ctx, medal ? 22 : 16, medal ? 7 : 4, medal ? 0.1 : 0.06);
  rrect(ctx, x, y, w, h, 22);
  ctx.fillStyle = C.card; ctx.fill();
  ctx.restore();
  if (medal) {
    ctx.save();
    rrect(ctx, x, y, w, h, 22); ctx.clip();
    const tint = ctx.createLinearGradient(x + w, 0, x + w * 0.35, 0);
    tint.addColorStop(0, medal.tint); tint.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = tint; ctx.fillRect(x, y, w, h);
    ctx.restore();
  }
  rrect(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, 22);
  ctx.strokeStyle = medal ? medal.edge : C.border; ctx.lineWidth = medal ? 2 : 1; ctx.stroke();

  const cy = y + h / 2;
  const { rankX, d, avX, nameRight, nameMax } = row;
  ctx.textBaseline = 'middle';
  if (medal) drawMedal(ctx, rankX, cy + t.medal * 0.3, t.medal, e.rank);
  else {
    ctx.fillStyle = '#F3EEE6';
    ctx.beginPath(); ctx.arc(rankX, cy, t.medal, 0, Math.PI * 2); ctx.fill();
    text(ctx, String(e.rank ?? ''), rankX, cy + 1, { f: font(700, Math.round(t.medal * 1.05)), color: C.muted });
  }
  if (d) drawAvatar(ctx, e.student, bmp, avX, cy, d, medal ? medal.stops : ['#F6C35A', '#F08A6B']);

  // days on the far (left) side: number then unit, centred as a group
  ctx.strokeStyle = C.border; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(x + COUNT_W, y + 14); ctx.lineTo(x + COUNT_W, y + h - 14); ctx.stroke();
  const n = Number(e.count) || 0;
  ctx.font = font(700, t.count);
  const numW = ctx.measureText(toArabicDigits(n)).width;
  ctx.font = font(500, t.sub);
  const gx = x + COUNT_W / 2 + (numW + 10 + ctx.measureText(dayUnit(n)).width) / 2;
  text(ctx, String(n), gx, cy + 1, { f: font(700, t.count), color: medal ? C.accent : C.text, align: 'right' });
  text(ctx, dayUnit(n), gx - numW - 10, cy + 3, { f: font(500, t.sub), color: C.muted, align: 'right' });

  // name (1–2 lines) and the halaqa: under a one-line name when the row has room, else after the (last) line
  const two = row.lines.length > 1;
  const under = row.sub && !two && t.h >= 72;
  const blockH = row.lines.length * t.lineH + (under ? t.sub * 1.2 : 0);
  let ly = cy - blockH / 2 + t.lineH / 2;
  ctx.font = font(700, row.px);
  for (const l of row.lines) { text(ctx, l, nameRight, ly + 1, { color: C.text, align: 'right' }); ly += t.lineH; }
  if (under) text(ctx, row.sub, nameRight, ly - t.lineH / 2 + t.sub * 0.6 + 2, { f: font(400, t.sub), color: C.muted, align: 'right', maxW: nameMax });
  else if (row.sub) {
    ctx.font = font(700, row.px);
    const last = row.lines[row.lines.length - 1];
    const used = ctx.measureText(last).width + 18;
    const subY = two ? ly - t.lineH : cy;
    if (nameMax - used > 80) text(ctx, row.sub, nameRight - used, subY + 2, { f: font(400, t.sub), color: C.muted, align: 'right', maxW: nameMax - used });
  }
}

// ---------- planning ----------

/**
 * Split the entries into pages and measure them (no drawing). Same options as renderBoardPages.
 * @returns {{pages: {entries: object[], height: number, rows?: object[]}[], tier: object, headerH: number[]}}
 */
export function planBoardPages(o) {
  const entries = Array.isArray(o.entries) ? o.entries : [];
  const perPage = Math.max(1, Math.floor(o.perPage) || 15);
  const isTop = o.kind === 'top';
  const photos = o.photos ?? photosShown('boards');
  const hasTime = !isTop && entries.some((e) => e.line);
  const probe = document.createElement('canvas').getContext('2d');
  probe.direction = 'rtl';
  const tier = tierOf(isTop ? TOP_TIERS : GRID_TIERS, perPage);
  const summaryH = o.summary ? (typeof o.progress === 'number' ? 112 : 88) : 0;
  const head = (first, total) => drawHeader(null, o, { first, index: 0, total }) + (first ? summaryH : 0) + 30;
  const tail = BOTTOM_PAD + FOOTER_H;
  const cellW = (W - 2 * M - (tier.cols ? tier.gap * (tier.cols - 1) : 0)) / (tier.cols || 1);
  const showSub = isTop && entries.some((e) => e.line);

  // Greedy, page by page: a page takes up to perPage entries, laid out in units that stack vertically (grid rows
  // of `cols` cells, or single top rows); it ends early when the next unit would make it taller than
  // PAGE_MAX_HEIGHT. The header is measured as for a series (its page pill changes nothing in height).
  const cells = isTop ? null : entries.map((e) => gridCell(probe, e, tier, cellW, photos, hasTime));
  const rows = isTop ? entries.map((e) => topRow(probe, e, tier, photos, showSub)) : null;
  const pages = [];
  for (let i = 0; i < entries.length;) {
    const first = !pages.length;
    const end = Math.min(entries.length, i + perPage);
    const step = isTop ? 1 : tier.cols;
    const units = [];
    let used = 0, j = i;
    while (j < end) {
      const k = Math.min(end, j + step);
      const u = isTop
        ? { items: [entries[j]], rows: [rows[j]], h: rows[j].h }
        : { items: entries.slice(j, k), cells: cells.slice(j, k), h: Math.max(...cells.slice(j, k).map((c) => c.need)) };
      const add = (units.length ? tier.gap : 0) + u.h;
      if (units.length && head(first, 2) + used + add + tail > PAGE_MAX_HEIGHT) break;
      units.push(u); used += add; j = k;
    }
    pages.push({ units, first, used });
    i = j;
  }
  const total = pages.length || 1;
  const out = pages.map((p) => ({
    units: p.units,
    entries: p.units.flatMap((u) => u.items),
    contentH: p.used,
    height: Math.round(head(p.first, total) + p.used + tail),
  }));
  if (!out.length) out.push({ units: [], entries: [], contentH: 160, height: Math.round(head(true, 1) + 160 + tail) });
  return { pages: out, tier, isTop, photos, cellW };
}

/** Rendering stopped because the caller cancelled it (closed dialog, new count). */
export class RenderCancelled extends Error {
  constructor() { super('render cancelled'); this.name = 'RenderCancelled'; }
}

const toBlob = (canvas, type, quality) => new Promise((resolve, reject) => {
  canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('تعذّر إنشاء الصورة'))), type, quality);
});

/**
 * Render the board as pages. Options as renderBoardPng (title, subtitle, period, mosqueName, logo, filterLabel,
 * summary, progress, dateLabel, kind, entries, photos) plus:
 *   perPage: most students per page (settings.studentsPerImage); scale: pixel density (2 for the PDF);
 *   type: 'image/png' (default) or 'image/jpeg' (quality `quality`); thumbWidth: also make a small JPEG preview of
 *   each page (px wide; 0 = none); onPage(done, total): progress; isCancelled(): checked before each page and after
 *   each encode — when it returns true the render stops with RenderCancelled (nothing more is drawn).
 * @param {object} opts
 * @returns {Promise<{blobs: Blob[], thumbs: Blob[], pages: object[][], sizes: {width: number, height: number}[], truncated: number}>}
 *   pages: the entries on each page; truncated: names that had to be shortened with «…»
 */
export async function renderBoardPages(opts = {}) {
  const o = { kind: 'participants', entries: [], perPage: 15, scale: 1, type: 'image/png', quality: 0.9, thumbWidth: 0, ...opts };
  const stop = () => { if (o.isCancelled?.()) throw new RenderCancelled(); };
  const [, mark, logo] = await Promise.all([ensureFonts(), loadBrandMark(), decodeLogo(o.logo)]);
  o.mark = mark;
  o.badge = logoBadge(o.logo, logo, mark);
  try {
    stop();
    const plan = planBoardPages(o);
    const total = plan.pages.length;
    const blobs = [], thumbs = [], sizes = [];
    let truncated = 0;
    for (let i = 0; i < total; i++) {
      stop();
      const r = await drawPage(o, plan, i, total, stop);
      blobs.push(r.blob); sizes.push({ width: r.width, height: r.height });
      if (r.thumb) thumbs.push(r.thumb);
      truncated += r.truncated;
      o.onPage?.(i + 1, total);
      if (i + 1 < total) await new Promise((r) => setTimeout(r, 0)); // let the progress text paint between pages
    }
    return { blobs, thumbs, pages: plan.pages.map((p) => p.entries), sizes, truncated };
  } finally {
    logo?.close?.();
  }
}

async function drawPage(o, plan, index, total, stop = () => {}) {
  const page = plan.pages[index];
  const first = index === 0;
  const { tier, isTop, photos, cellW } = plan;
  const bitmaps = await Promise.all(page.entries.map(async (e) => {
    const p = photos ? e.student?.photo : null;
    if (!(p instanceof Blob)) return null;
    try { return await createImageBitmap(p); } catch { return null; }
  }));
  const scale = Math.max(1, Number(o.scale) || 1);
  const canvas = document.createElement('canvas');
  let truncated = 0;
  try {
    canvas.width = Math.round(W * scale); canvas.height = Math.round(page.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.direction = 'rtl';
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = C.paper; ctx.fillRect(0, 0, W, page.height);
    const headerH = drawHeader(ctx, o, { first, index, total });
    if (!o.flat) {
      const g0 = headerH - 10;
      const glow = ctx.createRadialGradient(W / 2, g0, 30, W / 2, g0, 760);
      glow.addColorStop(0, 'rgba(242, 181, 68, .10)'); glow.addColorStop(1, 'rgba(242, 181, 68, 0)');
      ctx.fillStyle = glow; ctx.fillRect(0, g0, W, 760);
    }
    let y = headerH;
    if (first && o.summary) {
      drawSummary(ctx, o, y + 6);
      y += typeof o.progress === 'number' ? 112 : 88;
    }
    y += 30;
    if (!page.entries.length) {
      ctx.textBaseline = 'middle';
      text(ctx, o.emptyText || 'لا يوجد حضور في هذه الفترة', W / 2, y + 70, { f: font(500, 34), color: C.muted });
    }
    let k = 0;
    for (const u of page.units) {
      if (isTop) {
        drawTopRow(ctx, u.items[0], bitmaps[k], y, tier, u.rows[0], photos);
        if (u.rows[0].truncated) truncated++;
        k++;
      } else {
        u.items.forEach((e, c) => {
          const x = W - M - (c + 1) * cellW - c * tier.gap; // RTL: first cell on the right
          drawGridCell(ctx, e, bitmaps[k], x, y, cellW, u.h, tier, u.cells[c], photos);
          if (u.cells[c].truncated) truncated++;
          k++;
        });
      }
      y += u.h + tier.gap;
    }
    drawFooter(ctx, o, page.height - FOOTER_H, FOOTER_H);
    for (const bm of bitmaps) bm?.close?.();
    bitmaps.length = 0;
    const blob = await toBlob(canvas, o.type, o.type === 'image/jpeg' ? o.quality : undefined);
    stop();
    let thumb = null;
    if (o.thumbWidth > 0) { // small JPEG preview drawn from this canvas (the dialog never decodes the full PNGs)
      const t = document.createElement('canvas');
      try {
        t.width = Math.round(o.thumbWidth); t.height = Math.round(o.thumbWidth * canvas.height / canvas.width);
        const tx = t.getContext('2d');
        tx.imageSmoothingQuality = 'high';
        tx.drawImage(canvas, 0, 0, t.width, t.height);
        thumb = await toBlob(t, 'image/jpeg', 0.8);
      } finally { t.width = t.height = 0; }
      stop();
    }
    return { blob, thumb, width: canvas.width, height: canvas.height, truncated };
  } finally {
    for (const bm of bitmaps) bm?.close?.();
    canvas.width = canvas.height = 0; // free the backing store now (a 300-student series renders 20 pages)
  }
}
