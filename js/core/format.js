/**
 * 0-9 → ٠-٩ (the UI shows Arabic-Indic digits; exports keep Latin ones).
 * @param {string|number} x
 * @returns {string}
 */
export function toArabicDigits(x) {
  return String(x).replace(/[0-9]/g, d => String.fromCharCode(0x0660 + Number(d)));
}

/**
 * Arabic-Indic (٠-٩) and Eastern Arabic-Indic (۰-۹) digits → 0-9 (exports such as Excel use Latin digits).
 * @param {unknown} x
 * @returns {string}
 */
export function toLatinDigits(x) {
  return String(x ?? '').replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) & 0xF));
}

/**
 * First character of the (trimmed) name, for avatars without a photo; '' for an empty name.
 * @param {unknown} name
 * @returns {string}
 */
export function initials(name) {
  const t = String(name ?? '').trim();
  return t ? Array.from(t)[0] : '';
}

/**
 * Stable hue 0–359 derived from a student id (so a student's avatar colour never changes).
 * @param {string} id
 * @returns {number}
 */
export function avatarHue(id) {
  let h = 0;
  for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}

/**
 * Rate 0..1 → "٨٧٪"; "—" for null/undefined/NaN (no session day).
 * @param {number|null|undefined} rate
 * @returns {string}
 */
export function formatPercent(rate) {
  if (rate === null || rate === undefined || Number.isNaN(rate)) return '—';
  return toArabicDigits(Math.round(rate * 100)) + '٪';
}

/**
 * Arabic count phrase with the right plural form: countLabel(n, {one:'طالب واحد', two:'طالبان', few:'طلاب',
 * many:'طالباً'}) → «طالب واحد» · «طالبان» · «٥ طلاب» · «١٢ طالباً».
 * @param {number} n
 * @param {{one: string, two: string, few: string, many: string}} forms
 * @returns {string}
 */
export function countLabel(n, { one, two, few, many }) {
  if (n === 1) return one;
  if (n === 2) return two;
  const r = n % 100;
  return `${toArabicDigits(n)} ${r >= 3 && r <= 10 ? few : many}`;
}

/**
 * How long ago `ms` was: «الآن» (under a minute, or slightly ahead), «قبل دقيقتين», «قبل ٣ ساعات», «قبل ٢٠ يوماً».
 * Empty for a missing time.
 * @param {number|null|undefined} ms epoch ms
 * @param {number} [now]
 * @returns {string}
 */
export function timeAgo(ms, now = Date.now()) {
  if (ms == null || !Number.isFinite(ms)) return '';
  const min = Math.floor((now - ms) / 60_000);
  if (min < 1) return 'الآن';
  if (min < 60) return 'قبل ' + countLabel(min, { one: 'دقيقة', two: 'دقيقتين', few: 'دقائق', many: 'دقيقة' });
  const hr = Math.floor(min / 60);
  if (hr < 24) return 'قبل ' + countLabel(hr, { one: 'ساعة', two: 'ساعتين', few: 'ساعات', many: 'ساعة' });
  return 'قبل ' + countLabel(Math.floor(hr / 24), { one: 'يوم', two: 'يومين', few: 'أيام', many: 'يوماً' });
}

/**
 * "05:07" → "٥:٠٧ ص", "18:40" → "٦:٤٠ م" (12-hour clock, Arabic digits). Empty for missing input.
 * @param {string|null|undefined} hhmm
 * @returns {string}
 */
export function formatTime(hhmm) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm ?? ''));
  if (!m) return '';
  const hr = Number(m[1]);
  const h12 = hr % 12 === 0 ? 12 : hr % 12;
  return toArabicDigits(`${h12}:${m[2]}`) + (hr < 12 ? ' ص' : ' م');
}

/**
 * HSL → sRGB bytes.
 * @param {number} h hue in degrees (any number; wrapped to 0–360)
 * @param {number} s saturation in percent (0–100)
 * @param {number} l lightness in percent (0–100)
 * @returns {[number, number, number]} red, green, blue (0–255)
 */
export function hslToRgb(h, s, l) {
  const S = s / 100, L = l / 100;
  const k = (n) => (n + ((h % 360) + 360) % 360 / 30) % 12;
  const a = S * Math.min(L, 1 - L);
  const f = (n) => L - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0), f(8), f(4)].map((v) => Math.round(v * 255));
}

const channel = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

/**
 * WCAG 2 contrast ratio of two sRGB colours (1–21; text needs ≥ 4.5, large text and UI parts ≥ 3).
 * @param {[number, number, number]} a
 * @param {[number, number, number]} b
 * @returns {number}
 */
export function contrastRatio(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/**
 * Background of a student's initial avatar: hue from avatarHue(), saturation 55%, and the lightest lightness
 * ≤ 45% at which the white initial keeps a 4.5:1 contrast (yellows and greens get darker, blues stay as is).
 * @param {number} hue 0–359 (see avatarHue)
 * @returns {{h: number, s: number, l: number, css: string}}
 */
export function avatarColor(hue) {
  let c = avatarColors.get(hue);
  if (!c) {
    const s = 55;
    let l = 45;
    while (l > 20 && contrastRatio([255, 255, 255], hslToRgb(hue, s, l)) < 4.5) l--;
    c = Object.freeze({ h: hue, s, l, css: `hsl(${hue} ${s}% ${l}%)` });
    avatarColors.set(hue, c);
  }
  return c;
}
const avatarColors = new Map();

/** How names appear in shared posts (Settings → المنشورات): full name, first + last, or first name only. */
export const NAME_STYLES = Object.freeze(['full', 'short', 'first']);
const JOINS_NEXT = new Set(['عبد', 'عبدال', 'أبو', 'ابو', 'أبي', 'ابي', 'ابن', 'بن', 'بنت', 'آل', 'ال', 'ذو', 'أم', 'ام']);

/**
 * A name in the post style: 'full' as is; 'short' first and last name; 'first' first name only. Compound parts
 * stay whole («عبد الرحمن», «أبو بكر», «بن باز», «آل سعود»).
 * @param {string} name
 * @param {string} [style]
 * @returns {string}
 */
export function nameInStyle(name, style = 'full') {
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (style !== 'short' && style !== 'first') return words.join(' ');
  const parts = [];
  for (let i = 0; i < words.length; i++) {
    if (JOINS_NEXT.has(words[i]) && i + 1 < words.length) { parts.push(`${words[i]} ${words[i + 1]}`); i++; }
    else parts.push(words[i]);
  }
  if (parts.length <= 1) return parts.join(' ');
  if (style === 'first') return parts[0];
  return parts.length === 2 ? parts.join(' ') : `${parts[0]} ${parts[parts.length - 1]}`;
}
