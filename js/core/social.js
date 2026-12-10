// Mosque contact links printed as QR codes on the back of the cards (Settings → «الوجه الخلفي للبطاقات»):
// WhatsApp group, Telegram, Facebook and the mosque's WhatsApp contact number. Pure, no DOM.
import { toIntlPhone } from './whatsapp.js';

export const SOCIAL_KEYS = Object.freeze(['whatsapp', 'telegram', 'facebook', 'phone']);
export const SOCIAL_LABELS = Object.freeze({ whatsapp: 'مجموعة واتساب', telegram: 'تيليجرام', facebook: 'فيسبوك', phone: 'تواصل واتساب' });
export const MAX_SOCIAL_CHARS = 300;

/**
 * The stored links object: every key a trimmed string (≤ 300 chars), '' when unset.
 * @param {unknown} v
 * @returns {{whatsapp: string, telegram: string, facebook: string, phone: string}}
 */
export function cleanSocialLinks(v) {
  const src = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  const out = {};
  for (const k of SOCIAL_KEYS) out[k] = typeof src[k] === 'string' ? src[k].trim().slice(0, MAX_SOCIAL_CHARS) : '';
  return out;
}

/** Backup check: absent, or an object whose known keys are strings. */
export function isSocialLinks(v) {
  if (v === undefined || v === null) return true;
  if (typeof v !== 'object' || Array.isArray(v)) return false;
  return SOCIAL_KEYS.every((k) => v[k] === undefined || (typeof v[k] === 'string' && v[k].length <= MAX_SOCIAL_CHARS));
}

/** A typed link as an absolute URL: adds https://, turns a Telegram @handle into t.me. */
function absUrl(raw, key) {
  let s = raw.trim();
  if (key === 'telegram' && /^@?[A-Za-z0-9_]{4,}$/.test(s)) return `https://t.me/${s.replace(/^@/, '')}`;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s.replace(/^\/+/, '')}`;
  return s;
}

/** Short text printed under a link's QR: the address without https:// and www. */
function shortUrl(url) {
  return url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
}

/**
 * The QR codes to print, in a fixed order, skipping empty entries.
 * @param {unknown} links settings.socialLinks
 * @param {string} [countryCode] for a local number starting with 0 (without it such a number is skipped)
 * @returns {{key: string, label: string, url: string, caption: string, ltr: boolean}[]}
 */
export function socialEntries(links, countryCode = '') {
  const l = cleanSocialLinks(links);
  const out = [];
  for (const key of SOCIAL_KEYS) {
    const raw = l[key];
    if (!raw) continue;
    if (key === 'phone') {
      // A local number (leading 0) without a country code has no international form: no QR rather than a dead one.
      const intl = toIntlPhone(raw, countryCode);
      if (!intl) continue;
      out.push({ key, label: SOCIAL_LABELS[key], url: `https://wa.me/${intl}`, caption: `+${intl}`, ltr: true });
    } else {
      const url = absUrl(raw, key);
      out.push({ key, label: SOCIAL_LABELS[key], url, caption: shortUrl(url), ltr: true });
    }
  }
  return out;
}

/** The «الرابط على ظهر البطاقة» choice that prints no QR. */
export const BACK_LINK_NONE = 'none';

/**
 * The one link printed as a QR on the card back (Settings → «الرابط على ظهر البطاقة»): the chosen one when it is set,
 * else the first link; none for «بلا رمز».
 * @param {ReturnType<typeof socialEntries>} entries
 * @param {unknown} choice settings.cardBackLink: a SOCIAL_KEYS key, 'none', or '' (the first)
 * @returns {ReturnType<typeof socialEntries>[number]|null}
 */
export function backLinkEntry(entries, choice) {
  if (choice === BACK_LINK_NONE) return null;
  return entries.find((e) => e.key === choice) || entries[0] || null;
}
