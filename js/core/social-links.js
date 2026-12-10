// The mosque's link kinds and how a typed link becomes an address. No imports and no DOM: shared by the app
// (core/social.js), the mosque page (mosque/, core/mosque-page.js) and the parent portal, which must stay small.

export const SOCIAL_KEYS = Object.freeze(['whatsapp', 'telegram', 'facebook', 'phone']);
export const SOCIAL_LABELS = Object.freeze({ whatsapp: 'مجموعة واتساب', telegram: 'تيليجرام', facebook: 'فيسبوك', phone: 'تواصل واتساب' });
export const MAX_SOCIAL_CHARS = 300;

/**
 * A typed link as an absolute URL: adds https://, turns a Telegram @handle into t.me.
 * @param {string} raw @param {string} key
 */
export function absUrl(raw, key) {
  let s = raw.trim();
  if (key === 'telegram' && /^@?[A-Za-z0-9_]{4,}$/.test(s)) return `https://t.me/${s.replace(/^@/, '')}`;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s.replace(/^\/+/, '')}`;
  return s;
}

/** Short text for a link: the address without https:// and www. @param {string} url */
export function shortUrl(url) {
  return url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
}

/**
 * One link as printed or shown: its label, its URL and a short caption.
 * @param {string} key a SOCIAL_KEYS key
 * @param {string} url an absolute URL (for 'phone': https://wa.me/<digits>)
 * @returns {{key: string, label: string, url: string, caption: string, ltr: boolean}}
 */
export function linkEntry(key, url) {
  const wa = key === 'phone' ? /^https:\/\/wa\.me\/(\d+)$/.exec(url) : null;
  return { key, label: SOCIAL_LABELS[key], url, caption: wa ? `+${wa[1]}` : shortUrl(url), ltr: true };
}
