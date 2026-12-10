// Shareable PNG boards (honor boards and the daily report), drawn directly on a 1080-wide canvas.
// Layout: night-to-dawn sky header with a sun rising behind a mosque silhouette, a summary line,
// the entries (avatar grid or ranked rows) on a warm "paper" body, and a night footer.

import { toArabicDigits, initials, avatarHue, avatarColor } from '../core/format.js';
import { todayYmd, formatHijri, formatGreg } from '../core/dates.js';
import { isLightLogo } from './image.js';
import { layoutOf, badgeBoxes, badgeBrandBox, BADGE_NAME_LH } from '../core/card-layouts.js';
import { photosShown } from './avatar.js';

const BOARD_WIDTH = 1080;
const W = BOARD_WIDTH;
const M = 60; // side margin
// iOS Safari caps a canvas at 16,777,216 px (area); keep a margin below it at our fixed width.
export const MAX_HEIGHT = Math.floor(16_000_000 / W);
const FAMILY = '"Fajr Sans", "IBM Plex Sans Arabic", "Segoe UI", Tahoma, sans-serif';
const font = (weight, px) => `${weight} ${px}px ${FAMILY}`;
// Arabic + Arabic-Indic digits + Latin, so every unicode-range face of the family gets loaded.
const FONT_SAMPLE = 'سجل حضور رجال الفجر ٠١٢٣٤٥٦٧٨٩ Fajr 0123';

const C = {
  night: '#0B1B33', deep: '#12284A', gold: '#F2B544', rose: '#F08A6B',
  paper: '#F7F4EF', card: '#FFFFFF', border: '#E9E2D7', text: '#0F1E36', muted: '#56657C', faint: '#8A96A8',
  accent: '#9C5D06', present: '#22A06B', presentText: '#167A50',
};

const MEDALS = {
  1: { stops: ['#FFF0BC', '#F5C451', '#B8801A'], ink: '#5B3A02', tint: 'rgba(242, 181, 68, .20)', edge: 'rgba(214, 160, 50, .55)' },
  2: { stops: ['#FFFFFF', '#CBD3DE', '#848FA0'], ink: '#323B49', tint: 'rgba(160, 174, 194, .20)', edge: 'rgba(150, 163, 182, .55)' },
  3: { stops: ['#FBD7B8', '#D78F5A', '#8E4F27'], ink: '#4E2510', tint: 'rgba(215, 143, 90, .17)', edge: 'rgba(196, 124, 74, .5)' },
};

// Mosque silhouette in an 800×340 box, ground at y=340 (also used as SVG path data by the honor view).
export const ART_BOX = { w: 800, h: 340 };
export const MOSQUE_PATH = [
  'M150 340V262H650V340Z', // prayer hall
  'M292 264V224H508V264Z', // drum
  'M296 226C276 178 300 134 352 108C380 94 396 80 400 60C404 80 420 94 448 108C500 134 524 178 504 226Z', // main dome
  'M397 62V36H403V62Z', 'M394 32a6 6 0 1 0 12 0a6 6 0 1 0 -12 0Z', // finial
  'M165 264C165 228 190 207 215 200C240 207 265 228 265 264Z', 'M213 202V186H217V202Z', // side domes
  'M535 264C535 228 560 207 585 200C610 207 635 228 635 264Z', 'M583 202V186H587V202Z',
  'M74 340V152H106V340Z', 'M62 154V140H118V154Z', 'M78 142V104H102V142Z', 'M74 106L90 54L106 106Z', 'M86 50a4 4 0 1 0 8 0a4 4 0 1 0 -8 0Z', // minarets
  'M694 340V152H726V340Z', 'M682 154V140H738V154Z', 'M698 142V104H722V142Z', 'M694 106L710 54L726 106Z', 'M706 50a4 4 0 1 0 8 0a4 4 0 1 0 -8 0Z',
].join('');
// Lit windows and the door (drawn in warm light over the silhouette).
export const WINDOWS_PATH = [
  'M374 340V300a26 26 0 0 1 52 0V340Z',
  ...[196, 240, 284, 500, 544, 588].map((x) => `M${x} 326V306a8 8 0 0 1 16 0V326Z`),
  ...[330, 360, 426, 456].map((x) => `M${x} 256V242a7 7 0 0 1 14 0V256Z`),
  'M84 226V208a6 6 0 0 1 12 0V226Z', 'M704 226V208a6 6 0 0 1 12 0V226Z',
].join('');

/**
 * Day-count unit as used across the app: يوم / يومان / أيام / يوماً.
 * @param {number} n
 * @returns {string}
 */
export function dayUnit(n) {
  return n <= 1 ? 'يوم' : n === 2 ? 'يومان' : n >= 3 && n <= 10 ? 'أيام' : 'يوماً';
}

async function ensureFonts() {
  try {
    if (!document.fonts) return;
    // never wait more than 2 s for the fonts (a stuck load would hold every share); they are precached, so this
    // normally resolves at once
    const loads = Promise.all([
      ...[400, 500, 700].map((w) => document.fonts.load(font(w, 40), FONT_SAMPLE)),
      document.fonts.load('700 40px "IBM Plex Sans Arabic"', FONT_SAMPLE).catch(() => {}),
    ]);
    await Promise.race([loads, new Promise((r) => setTimeout(r, 2000))]);
  } catch { /* draw with fallback fonts */ }
}

function rrect(ctx, x, y, w, h, r) {
  const k = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

function mulberry(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function text(ctx, str, x, y, { f, color, align = 'center', maxW } = {}) {
  if (f) ctx.font = f;
  if (color) ctx.fillStyle = color;
  ctx.textAlign = align;
  const s = toArabicDigits(str);
  if (maxW) ctx.fillText(ellipsize(ctx, s, maxW), x, y);
  else ctx.fillText(s, x, y);
}

function ellipsize(ctx, s, maxW) {
  if (ctx.measureText(s).width <= maxW) return s;
  const chars = Array.from(s);
  while (chars.length && ctx.measureText(chars.join('').trimEnd() + '…').width > maxW) chars.pop();
  return chars.join('').trimEnd() + '…';
}

/**
 * Wrap `s` into at most `maxLines` lines of width ≤ maxW (ctx.font must be set). Two-line wraps are
 * balanced (the split with the narrowest widest line wins) unless `balance` is false (each line takes as many
 * words as fit, as a browser wraps the printed card); whatever still does not fit is ellipsized.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} s
 * @param {number} maxW px
 * @param {number} [maxLines]
 * @param {boolean} [balance]
 * @returns {string[]}
 */
function wrapLines(ctx, s, maxW, maxLines = 2, balance = true) {
  const words = toArabicDigits(String(s ?? '')).trim().split(/\s+/).filter(Boolean);
  const width = (t) => ctx.measureText(t).width;
  const whole = words.join(' ');
  if (maxLines <= 1 || words.length < 2 || width(whole) <= maxW) return [ellipsize(ctx, whole, maxW)];
  if (maxLines === 2 && balance) {
    let best = null;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
      const wa = width(a), wb = width(b);
      if (wa <= maxW && wb <= maxW && (!best || Math.max(wa, wb) < best.w)) best = { lines: [a, b], w: Math.max(wa, wb) };
    }
    if (best) return best.lines;
  }
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (!cur || width(next) <= maxW) cur = next;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) lines.push(lines.splice(maxLines - 1).join(' '));
  return lines.map((l) => ellipsize(ctx, l, maxW));
}

/** Like wrapLines, but first shrinks the font (down to 80%) so long names fit without an ellipsis. */
function fitLines(ctx, s, maxW, weight, size, maxLines = 2) {
  for (let px = size; px >= Math.round(size * 0.8); px -= 1) {
    ctx.font = font(weight, px);
    const lines = wrapLines(ctx, s, maxW, maxLines);
    if (!lines.some((l) => l.endsWith('…'))) return lines;
  }
  return wrapLines(ctx, s, maxW, maxLines);
}

// ---------- pieces ----------

function drawStars(ctx, height) {
  const rnd = mulberry(1446);
  for (let i = 0; i < 90; i++) {
    const x = rnd() * W, y = 14 + rnd() * height;
    const r = 0.7 + rnd() * 1.6;
    ctx.globalAlpha = (0.25 + rnd() * 0.6) * (1 - y / (height * 1.25));
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  // a few four-point sparkles
  for (const [x, y, s] of [[168, 210, 9], [930, 96, 7], [990, 300, 6], [92, 360, 5]]) {
    if (y > height) continue;
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = '#FFF6DE';
    ctx.beginPath();
    ctx.moveTo(x, y - s); ctx.quadraticCurveTo(x, y, x + s, y); ctx.quadraticCurveTo(x, y, x, y + s);
    ctx.quadraticCurveTo(x, y, x - s, y); ctx.quadraticCurveTo(x, y, x, y - s);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawCrescent(ctx, cx, cy, r, flat = false) {
  if (!flat) {
  const glow = ctx.createRadialGradient(cx, cy, r * 0.6, cx, cy, r * 3);
  glow.addColorStop(0, 'rgba(255, 236, 190, .22)');
  glow.addColorStop(1, 'rgba(255, 236, 190, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(cx - r * 3, cy - r * 3, r * 6, r * 6);
  }
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.arc(cx + r * 0.42, cy - r * 0.22, r * 0.86, 0, Math.PI * 2);
  ctx.fillStyle = '#F7E7C1';
  ctx.fill('evenodd');
  ctx.restore();
}

function drawOrnament(ctx, cx, cy, halfGap, len, color) {
  ctx.save();
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 2;
  for (const dir of [-1, 1]) {
    const a = cx + dir * halfGap, b = cx + dir * (halfGap + len);
    const g = ctx.createLinearGradient(a, 0, b, 0);
    g.addColorStop(0, color); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.strokeStyle = g;
    ctx.beginPath(); ctx.moveTo(a + dir * 14, cy); ctx.lineTo(b, cy); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(a, cy - 5); ctx.lineTo(a + dir * 5, cy); ctx.lineTo(a, cy + 5); ctx.lineTo(a - dir * 5, cy); ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

// Mosque logo badge, centred at the top of the header (above the mosque name).
export const LOGO_BADGE = Object.freeze({ top: 36, size: 176 });

/** Decode the mosque logo for drawing; null when absent or undecodable. */
async function decodeLogo(blob) {
  if (!(blob instanceof Blob) || !blob.size) return null;
  try { return await createImageBitmap(blob); } catch { return null; }
}

/** The badge for a header: the decoded logo, the app mark when a logo is set but cannot be drawn, else null. */
function logoBadge(logo, bitmap, mark) {
  if (bitmap) return { img: bitmap, light: isLightLogo(bitmap) };
  return logo instanceof Blob && logo.size ? { img: mark, isMark: true } : null;
}

/**
 * Rounded plate with a soft dawn glow and a gold hairline; the logo is fitted inside with a margin. The plate is
 * white (dark and colourful logos, also with transparency, stay legible on the night sky) or night blue for
 * light logos (white/cream/gold), which would fade on white. The app-mark fallback fills the plate.
 */
function drawLogoBadge(ctx, badge, cx, flat = false, top = LOGO_BADGE.top, size = LOGO_BADGE.size) {
  const x = cx - size / 2, r = size * 0.24;
  const plate = badge.light ? C.night : '#FFFFFF';
  if (!flat) {
    ctx.save();
    ctx.shadowColor = 'rgba(255, 214, 150, .5)'; ctx.shadowBlur = 40;
    rrect(ctx, x, top, size, size, r);
    ctx.fillStyle = plate; ctx.fill();
    ctx.restore();
  }
  ctx.save();
  if (!flat) { ctx.shadowColor = 'rgba(0, 0, 0, .35)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 6; }
  rrect(ctx, x, top, size, size, r);
  ctx.fillStyle = plate; ctx.fill();
  ctx.restore();
  if (badge.isMark) {
    drawBrandMark(ctx, x, top, size, badge.img);
    return;
  }
  const img = badge.img;
  const pad = size * 0.1, box = size - 2 * pad;
  const k = Math.min(box / img.width, box / img.height);
  const dw = img.width * k, dh = img.height * k;
  ctx.save();
  rrect(ctx, x, top, size, size, r); ctx.clip();
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, cx - dw / 2, top + size / 2 - dh / 2, dw, dh);
  ctx.restore();
  ctx.save();
  rrect(ctx, x + 1, top + 1, size - 2, size - 2, r - 1);
  ctx.strokeStyle = 'rgba(242, 181, 68, .75)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.restore();
}

function drawHeader(ctx, o) {
  const cx = W / 2;
  // --- measure the text stack ---
  const rows = [];
  let y = 84;
  if (o.badge) y = LOGO_BADGE.top + LOGO_BADGE.size + (o.mosqueName ? 46 : 62);
  if (o.mosqueName) { rows.push({ k: 'kicker', y }); y += 82; } else y += 16;
  rows.push({ k: 'title', y }); y += 84;
  if (o.subtitle) { rows.push({ k: 'subtitle', y }); y += 58; }
  const period = (Array.isArray(o.period) ? o.period : o.period ? [o.period] : []).filter(Boolean);
  if (period[0]) { rows.push({ k: 'p0', y }); y += 44; }
  if (period[1]) { rows.push({ k: 'p1', y }); y += 44; }
  if (o.filterLabel) { y += 22; rows.push({ k: 'pill', y }); y += 30; }
  const textBottom = y;
  const s = 0.92; // art scale
  const artTop = textBottom + 6;
  const ground = artTop + ART_BOX.h * s;
  const height = ground + 26;

  // --- sky ---
  // `flat` (card PNGs): night sky + one two-stop dawn gradient, no glow, blur or noise — the PNG stays small (bulk ZIP export)
  // while the identity (night sky, crescent, dawn, sun behind the dome) is kept.
  const sunY = artTop + 196 * s, sunR = 176 * s;
  if (o.flat) {
    ctx.fillStyle = C.night;
    ctx.fillRect(0, 0, W, ground + 1);
    const dawnTop = Math.round(ground * 0.45);
    const dawn = ctx.createLinearGradient(0, dawnTop, 0, ground); // one plain two-stop gradient, no glow
    dawn.addColorStop(0, C.night); dawn.addColorStop(1, '#D9826F');
    ctx.fillStyle = dawn;
    ctx.fillRect(0, dawnTop, W, ground + 1 - dawnTop);
    drawCrescent(ctx, 112, 104, 30, true);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W, ground); ctx.clip();
    ctx.fillStyle = C.gold;
    ctx.beginPath(); ctx.arc(cx, sunY, sunR, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  } else {
  const sky = ctx.createLinearGradient(0, 0, 0, ground);
  sky.addColorStop(0, '#07132A');
  sky.addColorStop(0.42, C.night);
  sky.addColorStop(0.64, '#1F3263');
  sky.addColorStop(0.8, '#5B4676');
  sky.addColorStop(0.92, '#C9737A');
  sky.addColorStop(1, '#F4A962');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, ground + 1);
  drawStars(ctx, ground * 0.62);
  drawCrescent(ctx, 112, 104, 30);

  // --- sun & glow behind the dome ---
  const glow = ctx.createRadialGradient(cx, sunY, sunR * 0.6, cx, sunY, sunR * 3.4);
  glow.addColorStop(0, 'rgba(255, 214, 140, .55)');
  glow.addColorStop(0.35, 'rgba(242, 160, 100, .22)');
  glow.addColorStop(1, 'rgba(242, 140, 100, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, ground);
  const sun = ctx.createLinearGradient(0, sunY - sunR, 0, sunY + sunR);
  sun.addColorStop(0, '#FFE6A6');
  sun.addColorStop(0.55, C.gold);
  sun.addColorStop(1, C.rose);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, ground); ctx.clip();
  ctx.shadowColor = 'rgba(255, 200, 110, .8)';
  ctx.shadowBlur = 60;
  ctx.fillStyle = sun;
  ctx.beginPath(); ctx.arc(cx, sunY, sunR, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  }

  // --- mosque silhouette on the paper ground ---
  ctx.save();
  ctx.translate(cx - (ART_BOX.w * s) / 2, artTop);
  ctx.scale(s, s);
  ctx.fillStyle = C.paper;
  ctx.fill(new Path2D(MOSQUE_PATH));
  if (o.flat) ctx.fillStyle = '#F6B96C';
  else {
    const lit = ctx.createLinearGradient(0, 200, 0, 340);
    lit.addColorStop(0, '#F8C96B'); lit.addColorStop(1, '#F29A6E');
    ctx.fillStyle = lit;
    ctx.globalAlpha = 0.85;
  }
  ctx.fill(new Path2D(WINDOWS_PATH));
  ctx.restore();
  ctx.fillStyle = C.paper;
  ctx.fillRect(0, ground - 1, W, height - ground + 2);
  // soft horizon haze across the ground line
  if (!o.flat) {
  const haze = ctx.createLinearGradient(0, ground - 40, 0, ground);
  haze.addColorStop(0, 'rgba(247, 244, 239, 0)');
  haze.addColorStop(1, 'rgba(247, 244, 239, .55)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, ground - 40, W, 40);
  }

  // --- logo badge + text ---
  if (o.badge) drawLogoBadge(ctx, o.badge, cx, o.flat);
  ctx.textBaseline = 'middle';
  for (const r of rows) {
    if (r.k === 'kicker') {
      ctx.font = font(500, 34);
      const w = Math.min(ctx.measureText(toArabicDigits(o.mosqueName)).width, W - 2 * M - 260);
      text(ctx, o.mosqueName, cx, r.y, { color: C.gold, maxW: W - 2 * M - 260 });
      drawOrnament(ctx, cx, r.y + 2, w / 2 + 26, 90, 'rgba(242, 181, 68, .9)');
    } else if (r.k === 'title') {
      ctx.save();
      if (!o.flat) { ctx.shadowColor = 'rgba(0, 0, 0, .35)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 4; }
      text(ctx, o.title, cx, r.y, { f: font(700, 84), color: '#FFFFFF', maxW: W - 2 * M });
      ctx.restore();
    } else if (r.k === 'subtitle') {
      text(ctx, o.subtitle, cx, r.y, { f: font(500, 38), color: '#F6D9A8', maxW: W - 2 * M });
    } else if (r.k === 'p0') {
      text(ctx, period[0], cx, r.y, { f: font(500, 32), color: '#E8EEF7', maxW: W - 2 * M });
    } else if (r.k === 'p1') {
      text(ctx, period[1], cx, r.y, { f: font(400, 28), color: '#AFC0D8', maxW: W - 2 * M });
    } else if (r.k === 'pill') {
      ctx.font = font(500, 28);
      const label = ellipsize(ctx, toArabicDigits(o.filterLabel), 560);
      const pw = ctx.measureText(label).width + 64, ph = 54;
      ctx.save();
      rrect(ctx, cx - pw / 2, r.y - ph / 2, pw, ph, ph / 2);
      ctx.fillStyle = 'rgba(11, 27, 51, .45)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(242, 181, 68, .65)'; ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
      text(ctx, label, cx, r.y + 1, { color: '#FFE3AE' });
    }
  }
  return height;
}

function drawAvatar(ctx, student, bitmap, cx, cy, d, ring, flat = false) {
  const r = d / 2;
  if (ring) {
    ctx.save();
    if (!flat) { ctx.shadowColor = 'rgba(240, 138, 107, .35)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6; }
    const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    ring.forEach((c, i) => g.addColorStop(i / (ring.length - 1), c));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, r + 7, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.fillStyle = C.card;
    ctx.beginPath(); ctx.arc(cx, cy, r + 2.5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
  if (bitmap) {
    const side = Math.min(bitmap.width, bitmap.height);
    ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, cx - r, cy - r, d, d);
  } else {
    const hue = avatarHue(student?.id ?? student?.name ?? '');
    const g = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
    g.addColorStop(0, `hsl(${hue}, 52%, 52%)`);
    g.addColorStop(1, `hsl(${hue}, 58%, 38%)`);
    ctx.fillStyle = g;
    ctx.fillRect(cx - r, cy - r, d, d);
    ctx.textBaseline = 'middle';
    text(ctx, initials(student?.name), cx, cy + d * 0.02, { f: font(700, Math.round(d * 0.44)), color: '#FFFFFF' });
  }
  ctx.restore();
}

function cardShadow(ctx, blur = 26, y = 8, alpha = 0.08) {
  ctx.shadowColor = `rgba(15, 30, 54, ${alpha})`;
  ctx.shadowBlur = blur; ctx.shadowOffsetY = y;
}

function gridMetrics(n, hasLine, photos = true) {
  const cols = n > 300 ? 7 : n > 150 ? 6 : n > 40 ? 5 : 4;
  const gap = { 4: 24, 5: 18, 6: 14, 7: 12 }[cols];
  const cellW = (W - 2 * M - gap * (cols - 1)) / cols;
  const d = photos ? { 4: 136, 5: 106, 6: 88, 7: 74 }[cols] : 0; // photos off (Settings → الصور): no avatar row
  const nameSize = { 4: 30, 5: 26, 6: 23, 7: 20 }[cols];
  const lineH = Math.round(nameSize * 1.34);
  const cellH = 26 + (d ? d + 14 : 0) + 22 + lineH * 2 + (hasLine ? 42 : 0) + 18;
  return { cols, gap, cellW, d, nameSize, lineH, cellH };
}

function drawGrid(ctx, entries, bitmaps, top, g, hasLine) {
  const rows = Math.ceil(entries.length / g.cols);
  entries.forEach((e, i) => {
    const row = Math.floor(i / g.cols), col = i % g.cols;
    const x = W - M - (col + 1) * g.cellW - col * g.gap; // RTL: first entry on the right
    const y = top + row * (g.cellH + g.gap);
    ctx.save();
    cardShadow(ctx, 24, 6, 0.07);
    rrect(ctx, x, y, g.cellW, g.cellH, 24);
    ctx.fillStyle = C.card; ctx.fill();
    ctx.restore();
    rrect(ctx, x + 0.5, y + 0.5, g.cellW - 1, g.cellH - 1, 24);
    ctx.strokeStyle = C.border; ctx.lineWidth = 1; ctx.stroke();
    const cx = x + g.cellW / 2;
    if (g.d) drawAvatar(ctx, e.student, bitmaps[i], cx, y + 26 + g.d / 2 + 7, g.d, ['#F6C35A', '#F2B544', '#F08A6B']);
    ctx.textBaseline = 'middle';
    const lines = fitLines(ctx, e.student?.name || '', g.cellW - 28, 700, g.nameSize, 2);
    let ny = y + 26 + (g.d ? g.d + 14 : 0) + 22 + g.lineH / 2;
    if (lines.length === 1) ny += g.lineH / 2;
    for (const l of lines) { text(ctx, l, cx, ny, { color: C.text }); ny += g.lineH; }
    if (hasLine && e.line) {
      const ly = y + g.cellH - 18 - 21;
      ctx.font = font(500, Math.round(g.nameSize * 0.86));
      const label = ellipsize(ctx, toArabicDigits(e.line), g.cellW - 40);
      const pw = ctx.measureText(label).width + 30, ph = Math.round(g.nameSize * 1.25);
      rrect(ctx, cx - pw / 2, ly - ph / 2, pw, ph, ph / 2);
      ctx.fillStyle = 'rgba(34, 160, 107, .12)'; ctx.fill();
      text(ctx, label, cx, ly + 1, { color: C.presentText });
    }
  });
  return top + rows * g.cellH + (rows - 1) * g.gap;
}

function drawMedal(ctx, cx, cy, r, rank) {
  const m = MEDALS[rank];
  // ribbon tails
  ctx.save();
  for (const [dir, color] of [[-1, '#1E3A66'], [1, '#C9584A']]) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx + dir * r * 0.95, cy - r * 1.55);
    ctx.lineTo(cx + dir * r * 0.35, cy - r * 1.55);
    ctx.lineTo(cx - dir * r * 0.15, cy - r * 0.5);
    ctx.lineTo(cx + dir * r * 0.5, cy - r * 0.5);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  ctx.save();
  ctx.shadowColor = 'rgba(15, 30, 54, .28)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 5;
  const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r * 1.05);
  g.addColorStop(0, m.stops[0]); g.addColorStop(0.55, m.stops[1]); g.addColorStop(1, m.stops[2]);
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(255, 255, 255, .55)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, r * 0.78, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = m.stops[2]; ctx.globalAlpha = 0.45; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2); ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.textBaseline = 'middle';
  text(ctx, String(rank), cx, cy + r * 0.04, { f: font(700, Math.round(r * 0.95)), color: m.ink });
}

function rowMetrics(e) { return e.rank <= 3 ? 156 : 124; }

function drawRows(ctx, entries, bitmaps, top, photos = true) {
  let y = top;
  const x = M, w = W - 2 * M;
  entries.forEach((e, i) => {
    const h = rowMetrics(e);
    const medal = MEDALS[e.rank];
    ctx.save();
    cardShadow(ctx, medal ? 30 : 22, medal ? 10 : 6, medal ? 0.1 : 0.06);
    rrect(ctx, x, y, w, h, 26);
    ctx.fillStyle = C.card; ctx.fill();
    ctx.restore();
    if (medal) {
      ctx.save();
      rrect(ctx, x, y, w, h, 26); ctx.clip();
      const tint = ctx.createLinearGradient(x + w, 0, x + w * 0.35, 0);
      tint.addColorStop(0, medal.tint); tint.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = tint; ctx.fillRect(x, y, w, h);
      ctx.restore();
    }
    rrect(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, 26);
    ctx.strokeStyle = medal ? medal.edge : C.border; ctx.lineWidth = medal ? 2 : 1; ctx.stroke();

    const cy = y + h / 2;
    const rankX = x + w - 74;
    if (medal) drawMedal(ctx, rankX, cy + 12, 38, e.rank);
    else {
      ctx.fillStyle = '#F3EEE6';
      ctx.beginPath(); ctx.arc(rankX, cy, 30, 0, Math.PI * 2); ctx.fill();
      ctx.textBaseline = 'middle';
      text(ctx, String(e.rank ?? i + 1), rankX, cy + 1, { f: font(700, 30), color: C.muted });
    }
    const d = photos ? (medal ? 104 : 84) : 0;
    const avX = rankX - 70 - d / 2;
    if (d) drawAvatar(ctx, e.student, bitmaps[i], avX, cy, d, medal ? medal.stops : ['#F6C35A', '#F08A6B']);

    // count on the far (left) side
    const countCx = x + 86;
    ctx.strokeStyle = C.border; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x + 172, y + 26); ctx.lineTo(x + 172, y + h - 26); ctx.stroke();
    ctx.textBaseline = 'middle';
    const n = Number(e.count) || 0;
    text(ctx, String(n), countCx, cy - 14, { f: font(700, medal ? 56 : 48), color: medal ? C.accent : C.text });
    text(ctx, dayUnit(n), countCx, cy + 32, { f: font(500, 24), color: C.muted });

    const nameRight = d ? avX - d / 2 - 30 : rankX - 70;
    const nameMax = nameRight - (x + 172) - 30;
    const hasLine = !!e.line;
    const name = fitLines(ctx, e.student?.name || '', nameMax, 700, medal ? 40 : 34, 1)[0];
    text(ctx, name, nameRight, hasLine ? cy - 18 : cy, { color: C.text, align: 'right' });
    if (hasLine) text(ctx, e.line, nameRight, cy + 26, { f: font(400, 26), color: C.muted, align: 'right', maxW: nameMax });
    y += h + 18;
  });
  return y - 18;
}

function drawSummary(ctx, o, top) {
  const cx = W / 2;
  ctx.textBaseline = 'middle';
  ctx.font = font(700, 44);
  const s = toArabicDigits(o.summary);
  const w = Math.min(ctx.measureText(s).width, W - 2 * M - 240);
  text(ctx, s, cx, top + 30, { color: C.text, maxW: W - 2 * M - 240 });
  drawOrnament(ctx, cx, top + 32, w / 2 + 30, 110, 'rgba(214, 150, 40, .85)');
  let bottom = top + 62;
  if (typeof o.progress === 'number' && Number.isFinite(o.progress)) {
    const bw = 520, bh = 14, bx = cx - bw / 2, by = top + 84;
    rrect(ctx, bx, by, bw, bh, bh / 2); ctx.fillStyle = '#E6E0D6'; ctx.fill();
    const pw = Math.max(bh, bw * Math.min(1, Math.max(0, o.progress)));
    if (o.progress > 0) {
      const g = ctx.createLinearGradient(bx + bw, 0, bx + bw - pw, 0);
      g.addColorStop(0, '#2BB57A'); g.addColorStop(1, C.present);
      rrect(ctx, bx + bw - pw, by, pw, bh, bh / 2); ctx.fillStyle = g; ctx.fill(); // fills from the right (RTL)
    }
    bottom = by + bh;
  }
  return bottom;
}

// The app mark (icons/icon.svg, precached by the service worker) as an <img> for canvas drawing.
const MARK_URL = new URL('../../icons/icon.svg', import.meta.url).href;
let markPromise = null;

/**
 * The app mark (icons/icon.svg) as a loaded image, or null if it cannot be loaded within 3 s (boards then
 * draw a fallback). Cached; retried after a failure.
 * @returns {Promise<HTMLImageElement|null>}
 */
export function loadBrandMark() {
  if (!markPromise) {
    markPromise = new Promise((resolve) => {
      const img = new Image();
      const timer = setTimeout(() => resolve(null), 3000); // never let a stuck load block a share
      img.decoding = 'async';
      img.onload = () => { clearTimeout(timer); resolve(img.naturalWidth > 0 ? img : null); };
      img.onerror = () => { clearTimeout(timer); resolve(null); };
      img.src = MARK_URL;
    }).then((img) => { if (!img) markPromise = null; return img; }); // retry next time after a failure
  }
  return markPromise;
}

function drawBrandMark(ctx, x, y, size, img) {
  ctx.save();
  rrect(ctx, x, y, size, size, size * 0.26);
  ctx.fillStyle = C.night; ctx.fill();
  ctx.clip();
  if (img) {
    ctx.drawImage(img, x, y, size, size);
  } else { // fallback: sun rising over the horizon
    const g = ctx.createLinearGradient(0, y + size * 0.6, 0, y + size);
    g.addColorStop(0, '#F6C35A'); g.addColorStop(1, C.rose);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x + size / 2, y + size * 1.02, size * 0.36, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  // hairline gold edge so the navy badge reads against the navy footer
  ctx.save();
  rrect(ctx, x + 0.75, y + 0.75, size - 1.5, size - 1.5, size * 0.26);
  ctx.strokeStyle = 'rgba(242, 181, 68, .45)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.restore();
}

function drawFooter(ctx, o, top, h = 132) {
  if (o.flat) ctx.fillStyle = C.night;
  else {
    const bg = ctx.createLinearGradient(0, top, 0, top + h);
    bg.addColorStop(0, C.deep); bg.addColorStop(1, C.night);
    ctx.fillStyle = bg;
  }
  ctx.fillRect(0, top, W, h);
  const line = ctx.createLinearGradient(0, 0, W, 0);
  line.addColorStop(0, C.rose); line.addColorStop(0.5, C.gold); line.addColorStop(1, C.rose);
  ctx.fillStyle = line;
  ctx.fillRect(0, top, W, 5);
  const cy = top + h / 2 + 2;
  const mk = h >= 120 ? 64 : 56;
  drawBrandMark(ctx, W - M - mk, cy - mk / 2, mk, o.mark);
  ctx.textBaseline = 'middle';
  text(ctx, o.footerText || 'سُجّل بتطبيق رجال الفجر', W - M - mk - 22, cy, { f: font(500, 30), color: '#EEF2F8', align: 'right' });
  text(ctx, o.dateLabel || defaultDateLabel(), M, cy, { f: font(400, 26), color: '#A3B4CC', align: 'left', maxW: 470 });
  return top + h;
}

function defaultDateLabel() {
  const t = todayYmd();
  return toArabicDigits(`${formatHijri(t)}هـ — ${formatGreg(t)}م`);
}

/**
 * Render a shareable board as a PNG 1080 px wide (height grows with the entries, capped at MAX_HEIGHT).
 *   kind 'participants' | 'daily' → avatar grid (4 per row; 5 beyond 40 entries, 6 beyond 150) with the name
 *   under (and `line`, e.g. the scan time, as a small pill); 'top' → one ranked row each (medals for 1–3,
 *   avatar, name, `line` under the name, `count` days on the far side).
 *   period: one or two lines (primary calendar, other calendar). summary: line under the header (e.g. "حضر ١٨
 *   من ٢٥"); progress (0..1) adds a bar under it. dateLabel: footer date (defaults to today in both calendars).
 *   logo: the mosque logo Blob, drawn as a badge above the mosque name (the app mark when it cannot be decoded).
 * @param {{title?: string, subtitle?: string, mosqueName?: string, logo?: Blob|null, filterLabel?: string,
 *   entries?: {student: import('../types.js').Student, line?: string, rank?: number, count?: number}[], kind?: 'participants'|'daily'|'top',
 *   period?: string|string[], summary?: string, progress?: number, dateLabel?: string, photos?: boolean}} [opts]
 *   photos: draw the students' avatars (default: Settings → الصور → لوحات الشرف وتقرير اليوم)
 * @returns {Promise<Blob>} image/png
 */
export async function renderBoardPng(opts = {}) {
  const o = { kind: 'participants', entries: [], ...opts };
  let entries = Array.isArray(o.entries) ? o.entries : [];
  const [, mark, logo] = await Promise.all([ensureFonts(), loadBrandMark(), decodeLogo(o.logo)]);
  o.mark = mark;
  o.badge = logoBadge(o.logo, logo, mark);
  try {
    return await drawBoard(o, entries);
  } finally {
    logo?.close?.();
  }
}

async function drawBoard(o, entries) {
  const isTop = o.kind === 'top';
  const photos = o.photos ?? photosShown('boards');
  const hasLine = !isTop && entries.some((e) => e.line);
  // Height: header + summary + content + footer. Header height depends only on the text stack.
  const probe = document.createElement('canvas');
  probe.width = W; probe.height = 1400;
  const pctx = probe.getContext('2d');
  pctx.direction = 'rtl';
  const headerH = drawHeader(pctx, o);
  const summaryH = o.summary ? (typeof o.progress === 'number' ? 140 : 110) : 30;
  const fixed = headerH + summaryH + 70 + 132;

  const OVERFLOW_H = 80; // room for the "وN آخرون" line
  const budget = MAX_HEIGHT - fixed;
  let g = null, contentH = 0, overflow = 0;
  if (!entries.length) contentH = 160;
  else if (isTop) {
    // Ties can pull in the whole class: keep rows while they fit, then summarise the rest.
    let used = -18, keep = 0;
    for (const e of entries) {
      const next = used + rowMetrics(e) + 18;
      const reserve = keep + 1 < entries.length ? OVERFLOW_H : 0;
      if (next + reserve > budget && keep > 0) break;
      used = next; keep++;
    }
    overflow = entries.length - keep;
    entries = entries.slice(0, keep);
    contentH = used + (overflow ? OVERFLOW_H : 0);
  } else {
    g = gridMetrics(entries.length, hasLine, photos);
    const fitRows = (room) => Math.max(1, Math.floor((room + g.gap) / (g.cellH + g.gap)));
    if (Math.ceil(entries.length / g.cols) > fitRows(budget)) {
      const keep = fitRows(budget - OVERFLOW_H) * g.cols;
      overflow = entries.length - keep;
      entries = entries.slice(0, keep);
    }
    const rows = Math.ceil(entries.length / g.cols);
    contentH = rows * g.cellH + (rows - 1) * g.gap + (overflow ? OVERFLOW_H : 0);
  }
  const height = Math.min(MAX_HEIGHT, Math.round(fixed + contentH));

  const bitmaps = await Promise.all(entries.map(async (e) => {
    const p = photos ? e.student?.photo : null;
    if (!(p instanceof Blob)) return null;
    try { return await createImageBitmap(p); } catch { return null; }
  }));

  const canvas = document.createElement('canvas');
  try {
    canvas.width = W; canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.direction = 'rtl';
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = C.paper;
    ctx.fillRect(0, 0, W, height);
    drawHeader(ctx, o);
    // warm glow on the paper, continuing the sunrise below the horizon
    const g0 = headerH - 26;
    const paperGlow = ctx.createRadialGradient(W / 2, g0, 40, W / 2, g0, 900);
    paperGlow.addColorStop(0, 'rgba(242, 181, 68, .10)'); paperGlow.addColorStop(1, 'rgba(242, 181, 68, 0)');
    ctx.fillStyle = paperGlow; ctx.fillRect(0, g0, W, 900);
    let y = headerH;
    if (o.summary) y = drawSummary(ctx, o, y + 4) + 48;
    else y += 30;

    if (!entries.length) {
      ctx.textBaseline = 'middle';
      text(ctx, o.emptyText || 'لا يوجد حضور في هذه الفترة', W / 2, y + 70, { f: font(500, 34), color: C.muted });
    } else {
      const end = isTop ? drawRows(ctx, entries, bitmaps, y, photos) : drawGrid(ctx, entries, bitmaps, y, g, hasLine);
      if (overflow) {
        ctx.textBaseline = 'middle';
        text(ctx, `و${overflow} آخرون`, W / 2, end + OVERFLOW_H / 2 + 6, { f: font(700, 34), color: C.muted });
      }
    }
    drawFooter(ctx, o, height - 132);
  } finally {
    for (const b of bitmaps) b?.close?.();
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('تعذّر إنشاء الصورة'))), 'image/png');
  });
}

// ---------- single student QR card (shareable PNG) ----------

const CARD_QR = 600; // target QR edge in layout px (incl. quiet zone), before scaling to the output width
export const CARD_PNG_WIDTH = 1200; // print-grade default (≥ 1200 px wide)

/**
 * Portrait student card PNG: the dawn header (logo badge, mosque name, "رجال الفجر"), then a white panel with
 * the avatar, name, halaqa, id and the QR code drawn module by module on whole device pixels (black on white,
 * 4-module quiet zone) so it scans reliably from a phone screen or print. Laid out on the 1080-wide board grid
 * and scaled to `width`; the QR is drawn unscaled with an integer module size, its origin on an 8-px grid.
 * With `badge` (a badge layout value: any size and orientation, core/card-layouts) the PNG is instead that badge
 * at its exact proportions, drawn like the printed card (see drawBadge); `punch`: its lanyard band.
 * `showHalaqa` (a student without a halaqa never shows one) and `photo` (false: no photo/initials at all) follow the
 * cards page.
 * @param {{student: import('../types.js').Student, mosqueName?: string, logo?: Blob|null, logoBitmap?: ImageBitmap|null,
 *   qr: import('../types.js').QrMatrix, width?: number, badge?: string|null, showHalaqa?: boolean, punch?: boolean,
 *   photo?: boolean}} opts logoBitmap: pre-decoded logo (bulk export)
 * @returns {Promise<Blob>} image/png
 */
export async function renderCardPng({
  student, mosqueName = '', logo = null, logoBitmap = null, qr, width = CARD_PNG_WIDTH, badge = null, showHalaqa = true,
  punch = true, photo = true,
} = {}) {
  const own = !logoBitmap; // a caller-decoded logo (bulk export: decoded once) is not closed here
  const [, mark, logoBmp] = await Promise.all([ensureFonts(), loadBrandMark(), own ? decodeLogo(logo) : logoBitmap]);
  try {
    if (badge) {
      return await drawBadge({ student, mosqueName, qr, mark, logoBmp, key: badge, showHalaqa, punch, photo, width });
    }
    return await drawCard({ student, mosqueName, qr, mark, badge: logoBadge(logo, logoBmp, mark), width, showHalaqa, photo });
  } finally {
    if (own) logoBmp?.close?.();
  }
}

/**
 * Decode the mosque logo once for many renderCardPng calls (the caller closes it).
 * @param {Blob|null} blob
 * @returns {Promise<ImageBitmap|null>}
 */
export function decodeLogoBitmap(blob) { return decodeLogo(blob); }

async function drawCard({ student, mosqueName, qr, mark, badge, width, showHalaqa = true, photo = true }) {
  const s = student || {};
  const hal = showHalaqa ? String(s.halaqa ?? '').trim() : '';
  const k = Math.max(0.25, Math.min(4, (Number(width) || W) / W)); // layout → device px
  const head = { mosqueName, title: 'رجال الفجر', subtitle: 'بطاقة الطالب', badge, flat: true };
  const probe = document.createElement('canvas');
  probe.width = W; probe.height = 1400;
  const pctx = probe.getContext('2d');
  pctx.direction = 'rtl';
  const headerH = drawHeader(pctx, head);
  pctx.textBaseline = 'middle';
  const nameLines = fitLines(pctx, s.name || '', W - 2 * M - 120, 700, 60, 2);
  const nameFont = pctx.font;
  probe.width = probe.height = 0; // release the probe's backing store right away (iOS memory)

  const n = qr.size + 8;
  const cell = Math.max(1, Math.floor(CARD_QR * k / n)); // device px per module (integer)
  const qrPx = (cell * n) / k; // QR edge in layout px
  const AV = photo ? 176 : 0;
  const panelTop = headerH + 8;
  const nameTop = panelTop + (photo ? 48 + AV + 34 : 56);
  const lineH = 76;
  const pillY = nameTop + nameLines.length * lineH + 24;
  const idY = hal ? pillY + 66 : pillY + 10;
  // QR origin on an 8-px grid: module edges stay on whole pixels when a phone halves/quarters the image
  // (an odd offset blurs every edge at half size, whatever the header height).
  const qrTop = Math.ceil((idY + 50) / 8) * 8;
  const capY = qrTop + qrPx + 8 / k + 46; // room for the device-grid snap below
  const panelBottom = capY + 44;
  const height = panelBottom + 56 + 132;

  let bitmap = null;
  if (photo && s.photo instanceof Blob) { try { bitmap = await createImageBitmap(s.photo); } catch { bitmap = null; } }
  const canvas = document.createElement('canvas');
  try {
    canvas.width = Math.round(W * k); canvas.height = Math.round(height * k);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.direction = 'rtl';
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = C.paper;
    ctx.fillRect(0, 0, W, height);
    drawHeader(ctx, head);

    // panel
    const px = M, pw = W - 2 * M;
    rrect(ctx, px, panelTop, pw, panelBottom - panelTop, 40); // flat: no blurred shadow (keeps the PNG small)
    ctx.fillStyle = C.card; ctx.fill();
    rrect(ctx, px + 1, panelTop + 1, pw - 2, panelBottom - panelTop - 2, 40);
    ctx.strokeStyle = '#DED6C8'; ctx.lineWidth = 2; ctx.stroke();
    // dawn strip along the top edge of the panel
    ctx.save();
    rrect(ctx, px, panelTop, pw, panelBottom - panelTop, 40); ctx.clip();
    const strip = ctx.createLinearGradient(px, 0, px + pw, 0);
    strip.addColorStop(0, C.rose); strip.addColorStop(0.5, C.gold); strip.addColorStop(1, C.rose);
    ctx.fillStyle = strip; ctx.fillRect(px, panelTop, pw, 8);
    ctx.restore();

    const cx = W / 2;
    if (photo) drawAvatar(ctx, s, bitmap, cx, panelTop + 48 + AV / 2, AV, ['#F6C35A', '#F2B544', '#F08A6B'], true);
    ctx.textBaseline = 'middle';
    ctx.font = nameFont;
    nameLines.forEach((l, i) => text(ctx, l, cx, nameTop + lineH / 2 + i * lineH, { color: C.text }));

    // halaqa pill (only when shown and the student has one)
    if (hal) {
      ctx.font = font(500, 32);
      const label = ellipsize(ctx, toArabicDigits(hal), pw - 200);
      const hw = ctx.measureText(label).width + 60, hh = 58;
      rrect(ctx, cx - hw / 2, pillY - hh / 2, hw, hh, hh / 2);
      ctx.fillStyle = 'rgba(242, 181, 68, .18)'; ctx.fill();
      text(ctx, label, cx, pillY + 1, { color: C.accent });
    }

    // id (literal Latin characters, never converted to Arabic digits)
    ctx.font = `700 34px ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace`;
    ctx.fillStyle = C.muted;
    ctx.textAlign = 'center';
    ctx.direction = 'ltr';
    if ('letterSpacing' in ctx) ctx.letterSpacing = '6px';
    ctx.fillText(String(s.id ?? ''), cx, idY);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    ctx.direction = 'rtl';

    // QR on whole device pixels (unscaled), origin on an 8-px grid
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const dq = cell * n;
    const qx = Math.round((canvas.width / 2 - dq / 2) / 8) * 8, qy = Math.ceil((qrTop * k) / 8) * 8;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(qx, qy, dq, dq);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.dark(r, c)) ctx.fillRect(qx + (c + 4) * cell, qy + (r + 4) * cell, cell, cell);
      }
    }
    ctx.restore();
    text(ctx, 'اعرض هذا الرمز عند الدخول لتسجيل حضورك', cx, capY, { f: font(500, 28), color: C.faint, maxW: pw - 80 });

    drawFooter(ctx, { footerText: 'تطبيق رجال الفجر', dateLabel: ' ', mark, flat: true }, height - 132);
  } finally {
    bitmap?.close?.();
  }
  try {
    return await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('تعذّر إنشاء الصورة'))), 'image/png');
    });
  } finally {
    canvas.width = canvas.height = 0; // free the backing store now (bulk ZIP export renders hundreds)
  }
}

// ---------- lanyard badge PNG ----------

const BADGE_MIN_PX = 1200; // the short side, px (54 mm → ≥ 560 dpi, 84 mm → ≥ 360 dpi)
const MONO = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';

/**
 * Lines of `s` (≤ maxLines) fitted in a w×h px box: the largest size from maxPx down to minPx in steps of `step` px;
 * else ellipsized at minPx. Lines break as on the printed card (views/cards.js fitNameSize): 0.1 mm steps, each
 * line taking as many words as fit.
 */
function fitBox(ctx, s, w, h, weight, maxPx, minPx, maxLines, lh, step) {
  for (let i = 0, px = maxPx; px >= minPx - 1e-6; px = maxPx - ++i * step) {
    ctx.font = font(weight, px);
    const lines = wrapLines(ctx, s, w, maxLines, false);
    if (!lines.some((l) => l.endsWith('…')) && lines.length * px * lh <= h) return { lines, px };
  }
  ctx.font = font(weight, minPx);
  return { lines: wrapLines(ctx, s, w, maxLines, false), px: minPx };
}

/**
 * A badge of any size and orientation as a PNG, drawn from the same boxes and brand room as the printed card
 * (core/card-layouts badgeBoxes / badgeBrandBox, the sizes of its CSS in css/app.css): exact proportions, the
 * short side ≥ 1200 px, the scale chosen so every QR module is a whole number of pixels and the QR's origin sits
 * on whole pixels (crisp when printed or scaled by a phone). `t` / `grow` of the boxes scale the details as the
 * printed card's --bt / --bg do.
 */
async function drawBadge({ student, mosqueName, qr, mark, logoBmp, key, showHalaqa, punch, photo, width }) {
  const s = student || {};
  const L = layoutOf(key);
  const hal = showHalaqa ? String(s.halaqa ?? '').trim() : '';
  const opts = { photo, halaqa: !!hal, punch };
  const b = badgeBoxes(L.key, opts);
  const bb = badgeBrandBox(L.key, opts); // same room and sizes as the printed card
  const t = b.t, g = b.grow;
  const n = qr.size + 8;
  const want = Math.max(BADGE_MIN_PX, Number(width) || 0) / Math.min(L.cardW, L.cardH); // px per mm wanted
  const cell = Math.ceil((want * b.qr.w) / n);
  const k = (cell * n) / b.qr.w; // px per mm: the QR box is exactly cell × n px
  const m = (mm) => mm * k;
  let bitmap = null;
  if (b.photo && s.photo instanceof Blob) { try { bitmap = await createImageBitmap(s.photo); } catch { bitmap = null; } }
  const canvas = document.createElement('canvas');
  try {
    canvas.width = Math.round(m(L.cardW)); canvas.height = Math.round(m(L.cardH));
    const ctx = canvas.getContext('2d');
    ctx.direction = 'rtl';
    ctx.textBaseline = 'middle';
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // lanyard band + punch-hole guide (punch on only)
    if (b.band) {
      ctx.fillStyle = '#F3EEE4';
      ctx.fillRect(0, 0, canvas.width, m(b.band.h));
      const line = ctx.createLinearGradient(0, 0, canvas.width, 0);
      line.addColorStop(0, C.rose); line.addColorStop(0.5, C.gold); line.addColorStop(1, C.rose);
      ctx.fillStyle = line;
      ctx.fillRect(0, m(b.band.h - 0.7), canvas.width, m(0.7));
      rrect(ctx, m(b.hole.x), m(b.hole.y), m(b.hole.w), m(b.hole.h), m(b.hole.h / 2));
      ctx.fillStyle = '#FFFFFF'; ctx.fill();
      ctx.lineWidth = m(0.25); ctx.strokeStyle = '#A79C8A'; ctx.stroke();
    }

    // photo (or initials) in a rounded frame with a dawn edge
    if (b.photo) {
      const p = b.photo, r = 2.4 + 0.6 * t, e = 0.5 + 0.1 * t;
      const gr = ctx.createLinearGradient(0, m(p.y), 0, m(p.y + p.h));
      gr.addColorStop(0, '#F6C35A'); gr.addColorStop(0.4, C.gold); gr.addColorStop(1, C.rose);
      rrect(ctx, m(p.x), m(p.y), m(p.w), m(p.h), m(r));
      ctx.fillStyle = gr; ctx.fill();
      ctx.save();
      const ix = m(p.x + e), iy = m(p.y + e), iw = m(p.w - 2 * e), ih = m(p.h - 2 * e);
      rrect(ctx, ix, iy, iw, ih, m(2 + 0.5 * t)); ctx.clip();
      if (bitmap) {
        const sc = Math.max(iw / bitmap.width, ih / bitmap.height);
        const dw = bitmap.width * sc, dh = bitmap.height * sc;
        ctx.drawImage(bitmap, ix + (iw - dw) / 2, iy + (ih - dh) / 2, dw, dh);
      } else {
        ctx.fillStyle = avatarFill(s);
        ctx.fillRect(ix, iy, iw, ih);
        const fs = m(p.w * (12 / 26 + (16 / 36 - 12 / 26) * t)); // as the printed --avatar-fs
        text(ctx, initials(s.name), ix + iw / 2, iy + ih / 2 + ih * 0.02, { f: font(700, fs), color: '#FFFFFF' });
      }
      ctx.restore();
    }

    // brand panel: logo (or the app mark) and the mosque name
    const P = b.panel;
    const pg = ctx.createLinearGradient(0, m(P.y), 0, m(P.y + P.h)); // vertical: rows stay uniform (small PNG)
    pg.addColorStop(0, C.night); pg.addColorStop(1, '#1F3263');
    rrect(ctx, m(P.x), m(P.y), m(P.w), m(P.h), m(2.4 + 0.2 * t));
    ctx.fillStyle = pg; ctx.fill();
    const brand = mosqueName || 'رجال الفجر';
    const drawLogo = (x, y, size) => {
      if (logoBmp) {
        const light = isLightLogo(logoBmp);
        rrect(ctx, x, y, size, size, size * 0.2);
        ctx.fillStyle = light ? C.night : '#FFFFFF'; ctx.fill();
        const pad = size * 0.06, box = size - 2 * pad, sc = Math.min(box / logoBmp.width, box / logoBmp.height);
        const dw = logoBmp.width * sc, dh = logoBmp.height * sc;
        ctx.drawImage(logoBmp, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh);
        rrect(ctx, x, y, size, size, size * 0.2);
        ctx.strokeStyle = 'rgba(242, 181, 68, .7)'; ctx.lineWidth = m(0.25); ctx.stroke();
      } else {
        drawBrandMark(ctx, x, y, size, mark);
      }
    };
    const halaqaInPanel = b.arr === 'A' && !!hal && !!b.halaqa; // the standard badge: the pill inside the panel
    if (bb.mode === 'row' && b.brand) {
      // the standard layout (views/cards.js): the logo alone in the panel; the mosque name and «رجال الفجر» in
      // one line in the navy row under the logo and the photo
      const lg = m(bb.logo);
      drawLogo(m(P.x + P.w / 2) - lg / 2, halaqaInPanel ? m(P.y + 1.4) : m(P.y + P.h / 2) - lg / 2, lg);
      const R = b.brand;
      const rg = ctx.createLinearGradient(0, m(R.y), 0, m(R.y + R.h));
      rg.addColorStop(0, C.night); rg.addColorStop(1, '#1F3263');
      rrect(ctx, m(R.x), m(R.y), m(R.w), m(R.h), m(1.6 * g));
      ctx.fillStyle = rg; ctx.fill();
      const gapPx = m(bb.gap), cy = m(R.y + R.h / 2);
      const widthAt = (px, withP) => { ctx.font = font(700, px); let w = ctx.measureText(brand).width; if (withP) w += gapPx + ctx.measureText('رجال الفجر').width * 0.86; return w; };
      let px = m(bb.max), withP = !!mosqueName;
      while (withP && px > m(bb.max * 0.8) && widthAt(px, true) > m(bb.w)) px -= m(0.05);
      if (withP && widthAt(px, true) > m(bb.w)) { withP = false; px = m(bb.max); }
      while (px > m(bb.min) && widthAt(px, withP) > m(bb.w)) px -= m(0.05);
      ctx.font = font(700, px);
      const label = withP ? brand : ellipsize(ctx, brand, m(bb.w));
      const total = withP ? widthAt(px, true) : ctx.measureText(label).width;
      const x0 = m(R.x + R.w / 2) + total / 2; // RTL: the mosque name first (right)
      ctx.font = font(700, px);
      text(ctx, label, x0, cy, { color: '#FFFFFF', align: 'right' });
      if (withP) {
        const nw = ctx.measureText(brand).width;
        text(ctx, 'رجال الفجر', x0 - nw - gapPx, cy, { f: font(700, px * 0.86), color: C.gold, align: 'right' });
      }
    } else if (b.panelMode === 'header') {
      const lg = m(bb.logo);
      const { lines, px } = fitBox(ctx, brand, m(bb.w), m(bb.h), 700, m(bb.max), m(bb.min), bb.lines, bb.lh, m(0.1));
      ctx.font = font(700, px);
      const tw = Math.max(...lines.map((l) => ctx.measureText(l).width));
      const total = lg + m(bb.gap) + tw;
      const x0 = m(P.x + P.w / 2) + total / 2; // RTL: logo first (right)
      drawLogo(x0 - lg, m(P.y + P.h / 2) - lg / 2, lg);
      const lhh = px * bb.lh;
      lines.forEach((l, i) => text(ctx, l, x0 - lg - m(bb.gap), m(P.y + P.h / 2) + (i - (lines.length - 1) / 2) * lhh, { color: '#FFFFFF', align: 'right' }));
    } else {
      const lg = m(bb.logo), gap = m(bb.gap);
      const productPx = m(2 * g);
      let fitRes = null;
      let product = '';
      // «رجال الفجر» under the mosque name only when the name fits whole in 2 lines at (nearly) its largest size
      // (never below its floor), in the panel less the product line: the printed card's rule (views/cards.js)
      if (mosqueName && bb.product) {
        const r = fitBox(ctx, brand, m(bb.w), m(bb.h - 3.6), 700, m(bb.max), m(Math.max(bb.min, bb.max - 0.4)), 2, bb.lh, m(0.1));
        if (!r.lines.some((l) => l.endsWith('…')) && r.lines.length * r.px * bb.lh <= m(bb.h - 3.6) + 0.5) { fitRes = r; product = 'رجال الفجر'; }
      }
      const { lines, px } = fitRes || fitBox(ctx, brand, m(bb.w), m(bb.h), 700, m(bb.max), m(bb.min), bb.lines, bb.lh, m(0.1));
      const lhh = px * bb.lh;
      const blockH = lg + gap + lines.length * lhh + (product ? gap + productPx * 1.2 : 0);
      const areaTop = m(P.y) + (halaqaInPanel ? m(1.4) : 0);
      const areaH = halaqaInPanel ? m(P.h - 1.4 - 7.4) : m(P.h);
      let y = halaqaInPanel ? areaTop : areaTop + (areaH - blockH) / 2;
      drawLogo(m(P.x + P.w / 2) - lg / 2, y, lg);
      y += lg + gap;
      ctx.font = font(700, px);
      lines.forEach((l) => { text(ctx, l, m(P.x + P.w / 2), y + lhh / 2, { color: '#FFFFFF' }); y += lhh; });
      if (product) text(ctx, product, m(P.x + P.w / 2), y + gap + productPx * 0.6, { f: font(600, productPx), color: C.gold });
    }

    // halaqa: in the panel under a gold rule (A), a tag of up to 2 lines (B; 3 beside the photo, LH), else a pill
    if (hal && b.halaqa) {
      const H = b.halaqa;
      const cx = m(H.x + H.w / 2), cy = m(H.y + H.h / 2);
      if (halaqaInPanel) {
        ctx.fillStyle = 'rgba(242, 181, 68, .55)';
        ctx.fillRect(m(H.x), m(H.y), m(H.w), m(0.25));
        const fs = m(2.2 * g);
        const { lines, px } = fitBox(ctx, hal, m(H.w), m(H.h - 0.4), 700, fs, fs, 2, 1.25, m(0.1));
        ctx.font = font(700, px);
        lines.forEach((l, i) => text(ctx, l, cx, cy + (i - (lines.length - 1) / 2) * px * 1.25, { color: '#F6C35A' }));
      } else if (b.arr === 'B' || b.arr === 'LH') {
        const fs = m(2.7 * g);
        ctx.font = font(700, fs);
        const lines = wrapLines(ctx, hal, m(H.w - 3.2), b.arr === 'LH' ? 3 : 2, false);
        const tw = Math.max(...lines.map((l) => ctx.measureText(l).width));
        const ph = lines.length * fs * 1.25 + m(1), pw = Math.min(m(H.w), tw + m(3.2));
        rrect(ctx, cx - pw / 2, cy - ph / 2, pw, ph, m(1.6));
        ctx.fillStyle = '#FCEFD2'; ctx.fill();
        lines.forEach((l, i) => text(ctx, l, cx, cy + (i - (lines.length - 1) / 2) * fs * 1.25, { color: '#8A5205' }));
      } else {
        const fs = m((2.8 + 0.2 * t) * g);
        ctx.font = font(600, fs);
        const label = ellipsize(ctx, hal, m(H.w - 4.8));
        const ph = fs * 1.5 + m(0.4), pw = Math.min(m(H.w), ctx.measureText(label).width + m(4.8));
        rrect(ctx, cx - pw / 2, cy - ph / 2, pw, ph, ph / 2);
        ctx.fillStyle = '#FCEFD2'; ctx.fill();
        text(ctx, label, cx, cy, { color: '#8A5205' });
      }
    }

    // name: largest size that fits the box in ≤ 2 lines, never below the size's minimum
    const N = b.name;
    const fitted = fitBox(ctx, s.name || '', m(N.w - 1), m(N.h), 700, m(b.nameMax), m(b.nameMin), 2, BADGE_NAME_LH, m(0.1));
    ctx.font = font(700, fitted.px);
    const lh = fitted.px * BADGE_NAME_LH;
    fitted.lines.forEach((l, i) => text(ctx, l, m(N.x + N.w / 2), m(N.y + N.h / 2) + (i - (fitted.lines.length - 1) / 2) * lh, { color: C.text }));

    // QR on whole pixels: white box incl. the 4-module quiet zone, modules of `cell` px
    const qx = Math.round(m(b.qr.x)), qy = Math.round(m(b.qr.y));
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(qx, qy, cell * n, cell * n);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.dark(r, c)) ctx.fillRect(qx + (c + 4) * cell, qy + (r + 4) * cell, cell, cell);
      }
    }

    // id (Latin characters, never converted)
    const idPx = m((2.3 + 0.3 * t) * g);
    ctx.font = `700 ${idPx}px ${MONO}`;
    ctx.fillStyle = C.muted;
    ctx.textAlign = 'center';
    ctx.direction = 'ltr';
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${idPx * 0.14}px`;
    ctx.fillText(String(s.id ?? ''), m(b.id.x + b.id.w / 2), m(b.id.y + b.id.h / 2));
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  } finally {
    bitmap?.close?.();
  }
  try {
    return await new Promise((resolve, reject) => {
      canvas.toBlob((bl) => (bl ? resolve(bl) : reject(new Error('تعذّر إنشاء الصورة'))), 'image/png');
    });
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/** Initials background of a badge without a photo: the student's avatar colour (as on screen). */
function avatarFill(s) {
  return avatarColor(avatarHue(s?.id ?? s?.name ?? '')).css;
}

// Drawing pieces shared with the paged boards (board-pages.js): same palette, fonts, avatars, medals, header art.
export {
  W as BOARD_W, M as BOARD_M, C as BOARD_COLORS, font, rrect, text, ellipsize, wrapLines, ensureFonts, decodeLogo, logoBadge,
  drawLogoBadge, drawStars, drawCrescent, drawOrnament, drawAvatar, drawMedal, drawSummary, drawFooter, cardShadow, MEDALS,
};
