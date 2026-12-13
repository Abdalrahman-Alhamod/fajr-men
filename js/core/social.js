// Mosque contact links (Settings → «روابط المسجد»), shown on the mosque page whose QR the card back prints:
// WhatsApp group, Telegram, Facebook and the mosque's WhatsApp contact number. Pure, no DOM.
import { toIntlPhone } from './whatsapp.js';
import { SOCIAL_KEYS, MAX_SOCIAL_CHARS, absUrl, linkEntry } from './social-links.js';
import { encodeMosquePage, mosquePageUrl } from './mosque-page.js';

export { SOCIAL_KEYS, SOCIAL_LABELS, MAX_SOCIAL_CHARS } from './social-links.js';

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
      out.push(linkEntry(key, `https://wa.me/${intl}`));
    } else {
      out.push(linkEntry(key, absUrl(raw, key)));
    }
  }
  return out;
}

/**
 * The address of the mosque page (mosque/) printed as the one QR on the card back: the app's base URL + `mosque/#…`,
 * the mosque name and every link that socialEntries prints carried in the fragment (core/mosque-page.js).
 * @param {string} site the app's base URL (the folder of index.html)
 * @param {unknown} name settings.mosqueName
 * @param {unknown} links settings.socialLinks
 * @param {string} [countryCode] settings.countryCode
 * @param {{secret?: string, server?: string}} [logo] with sync, where the page finds the mosque logo
 *   (core/mosque-logo.js mosqueLinkOf of the sync state); without it, no `k` line and the page shows the app icon
 * @returns {string}
 */
export function mosquePageHref(site, name, links, countryCode = '', logo = {}) {
  return mosquePageUrl(site, encodeMosquePage(typeof name === 'string' ? name : '', socialEntries(links, countryCode), logo));
}
