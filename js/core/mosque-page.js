// «صفحة المسجد» (mosque/): the page the one QR on the card back opens. It has no server: the mosque name and its
// links travel in the URL fragment, which the browser never sends anywhere. Pure (no DOM), no heavy imports: the
// standalone page and the parent portal (which shows the same page when a parent scans a card back) both load it.
//
// The fragment is base64url of a small byte payload, kept short so the printed QR stays small:
// - byte 0: the format version (1);
// - then lines separated by \n: the mosque name, then one line per link: a one-letter code and its value.
//   Lowercase codes store only the variable part of a known address: `w` the WhatsApp group invite code
//   (chat.whatsapp.com/<code>), `t` a Telegram name (t.me/<name>), `f` the Facebook path (facebook.com/<path>),
//   `p` the international phone digits (wa.me/<digits>). Uppercase `W`, `T`, `F` store any other address of that kind
//   without its `https://`.
// - Text is packed one byte per character for ASCII and the Arabic block U+0600–U+067F (0x80 + offset); any other
//   character is 0x1B followed by its UTF-8 bytes.

import { SOCIAL_KEYS, absUrl, linkEntry } from './social-links.js';

const VERSION = 1;
const ESC = 0x1b;
const NL = 0x0a;
/** Longest mosque name kept. */
export const MAX_NAME_CHARS = 120;
/** One-letter code of each link kind (lowercase: the short form; uppercase: a full address). */
export const LINK_CODES = Object.freeze({ whatsapp: 'w', telegram: 't', facebook: 'f', phone: 'p' });
const KEY_OF = Object.fromEntries(Object.entries(LINK_CODES).map(([k, c]) => [c, k]));

// The short forms: the address pattern (on the absolute URL) and how the value becomes an address again.
const SHORT = {
  whatsapp: { re: /^https:\/\/chat\.whatsapp\.com\/([A-Za-z0-9]{8,64})\/?$/i, ok: /^[A-Za-z0-9]{8,64}$/, url: (v) => `https://chat.whatsapp.com/${v}` },
  telegram: { re: /^https:\/\/t\.me\/([A-Za-z0-9_]{4,64})\/?$/i, ok: /^[A-Za-z0-9_]{4,64}$/, url: (v) => absUrl(`@${v}`, 'telegram') },
  facebook: { re: /^https:\/\/(?:www\.|m\.)?facebook\.com\/([^\s#]+?)\/?$/i, ok: /^[^\s#/][^\s#]{0,250}$/, url: (v) => `https://facebook.com/${v}` },
  phone: { re: /^https:\/\/wa\.me\/(\d{6,15})$/, ok: /^\d{6,15}$/, url: (v) => `https://wa.me/${v}` },
};

/** @param {string} s @returns {number[]} */
function packText(s) {
  const out = [];
  for (const ch of s) {
    const cp = /** @type {number} */ (ch.codePointAt(0));
    if (cp < 0x80 && cp !== ESC && cp !== NL) out.push(cp);
    else if (cp >= 0x600 && cp < 0x680) out.push(0x80 + cp - 0x600);
    else out.push(ESC, ...new TextEncoder().encode(ch));
  }
  return out;
}

/** @param {Uint8Array} b @returns {string|null} null for a broken escape */
function unpackText(b) {
  let s = '';
  for (let i = 0; i < b.length; i++) {
    const x = b[i];
    if (x === ESC) {
      const lead = b[i + 1];
      const n = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 0;
      if (!n || i + n >= b.length) return null;
      let ch;
      try { ch = new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(i + 1, i + 1 + n)); } catch (_) { return null; }
      if ([...ch].length !== 1) return null;
      s += ch;
      i += n;
    } else s += x < 0x80 ? String.fromCharCode(x) : String.fromCharCode(0x600 + x - 0x80);
  }
  return s;
}

function b64url(bytes) {
  let bin = '';
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** @param {string} s @returns {Uint8Array|null} */
function unb64url(s) {
  if (!/^[A-Za-z0-9_-]+$/.test(s) || s.length % 4 === 1) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch (_) { return null; }
}

/** A mosque name as shown: no control characters, spaces folded, at most MAX_NAME_CHARS. @param {unknown} name */
function cleanName(name) {
  // eslint-disable-next-line no-control-regex
  return [...String(name ?? '').replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim()]
    .slice(0, MAX_NAME_CHARS).join('');
}

/** An address a page may link to: http(s), a host, no spaces or control characters. @param {string} url */
function safeUrl(url) {
  // eslint-disable-next-line no-control-regex
  if (typeof url !== 'string' || url.length > 400 || /[\s\u0000-\u001f\u007f<>"]/.test(url)) return null;
  try {
    const u = new URL(url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.') && !u.username && !u.password ? url : null;
  } catch (_) { return null; }
}

/**
 * The fragment (without `#`) of the mosque page for a name and its links.
 * @param {string} name the mosque name ('' when unset)
 * @param {{key: string, url: string}[]} entries socialEntries(settings.socialLinks, settings.countryCode): absolute
 *   URLs, phone already international (a local number without a country code is not in it)
 * @returns {string}
 */
export function encodeMosquePage(name, entries) {
  const bytes = [VERSION, ...packText(cleanName(name))];
  for (const key of SOCIAL_KEYS) {
    const e = (entries || []).find((x) => x && x.key === key);
    const url = e && safeUrl(e.url);
    if (!url) continue;
    const m = SHORT[key].re.exec(url);
    let line;
    if (m) line = LINK_CODES[key] + m[1];
    else if (key === 'phone') continue; // a phone is always a wa.me number
    else line = LINK_CODES[key].toUpperCase() + url.replace(/^https:\/\//i, '');
    bytes.push(NL, ...packText(line));
  }
  return b64url(bytes);
}

/**
 * The mosque page data of a fragment (with or without `#`), or null when it is empty or not a mosque page.
 * Unknown link codes (a newer app) are skipped; a link that is not a safe http(s) address is dropped.
 * @param {string} fragment
 * @returns {{name: string, entries: {key: string, label: string, url: string, caption: string, ltr: boolean}[]}|null}
 */
export function decodeMosquePage(fragment) {
  const bytes = unb64url(String(fragment ?? '').replace(/^#/, '').trim());
  if (!bytes || bytes.length < 1 || bytes[0] !== VERSION) return null;
  const lines = [];
  let start = 1;
  for (let i = 1; i <= bytes.length; i++) {
    if (i === bytes.length || bytes[i] === NL) { lines.push(bytes.subarray(start, i)); start = i + 1; }
  }
  const nameText = unpackText(lines[0] || new Uint8Array(0));
  if (nameText === null) return null;
  const found = {};
  for (const raw of lines.slice(1)) {
    const text = unpackText(raw);
    if (!text || text.length < 2) continue;
    const code = text[0];
    const key = KEY_OF[code.toLowerCase()];
    if (!key || found[key]) continue;
    const value = text.slice(1);
    let url = null;
    if (code === LINK_CODES[key]) url = SHORT[key].ok.test(value) ? SHORT[key].url(value) : null;
    else if (key !== 'phone') url = safeUrl(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    if (url) found[key] = linkEntry(key, url);
  }
  return { name: cleanName(nameText), entries: SOCIAL_KEYS.filter((k) => found[k]).map((k) => found[k]) };
}

/**
 * The mosque page's full address: the app's base URL + `mosque/#<fragment>`.
 * @param {string} site the app's base URL (the folder of index.html)
 * @param {string} fragment encodeMosquePage(…)
 */
export function mosquePageUrl(site, fragment) {
  return `${new URL('mosque/', String(site).replace(/\/*$/, '/')).href}#${fragment}`;
}

/**
 * The mosque page data of a scanned text when it is a link to a mosque page (`…/mosque/`, `…/mosque/index.html`, any
 * site) with a valid fragment, else null.
 * @param {unknown} text
 */
export function mosquePageFromText(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  if (!/^https?:\/\//i.test(t)) return null;
  const hash = t.indexOf('#');
  if (hash < 0) return null;
  const path = t.slice(0, hash).split('?')[0];
  if (!/\/mosque(\/|\/index\.html)$/i.test(path)) return null;
  return decodeMosquePage(t.slice(hash + 1));
}
