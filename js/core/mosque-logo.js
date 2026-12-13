// The mosque logo on «صفحة المسجد» (mosque/, and the same page inside the parent portal). A logo cannot travel in the
// card back's QR, so it goes through the sync server's public parent-snapshot slot, exactly like a child's snapshot:
// - the mosque secret `s` = HKDF-SHA256(the group's 32-byte data key, empty salt, info 'fajr-mosque-page'), 16 bytes,
//   as 22 base64url characters. Every device of the group derives the same one; it travels in the mosque page's
//   fragment as the `k` line (core/mosque-page.js), so only a printed card back (or the page's link) leads to the logo;
// - from `s` (its 16 bytes): pid = HKDF(s, info 'pid') and pkey = HKDF(s, info 'key'), 128 bits each, the same shape
//   as a child's ids (core/parent.js cardParentIds);
// - the supervisors' devices upload `{v: 1, logo: <data:image/ URL or ''>, at}` under pid, AES-128-GCM with pkey
//   (base64url of iv || ciphertext, core/parent.js encryptSnapshot), in the same run as the children
//   (data/parent-publish.js); the page reads it with GET /v1/parent/<pid> (no account) and decrypts it here.
// Pure (Web Crypto and fetch only, no DOM), light: the standalone page loads it.

import { b64urlEncode, b64urlDecode } from './sync-crypto.js';
import { DEFAULT_SYNC_SERVER } from './sync-code.js';

const enc = new TextEncoder();
const dec = new TextDecoder();

/** HKDF info of the mosque secret (a new one would give every group a new secret: every card back reprinted). */
const SECRET_INFO = 'fajr-mosque-page';
/** How long the page waits for the logo before keeping the app icon. */
export const LOGO_TIMEOUT = 8000;
/** Longest logo data URL taken (the publisher's 9 KB blob limit is about 12.3 K characters). */
export const LOGO_MAX_CHARS = 16000;

/** @param {Uint8Array} raw @param {string} info @returns {Promise<Uint8Array>} 16 bytes */
async function hkdf16(raw, info) {
  const subtle = globalThis.crypto.subtle;
  const base = await subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode(info) }, base, 128));
}

/** A mosque secret: exactly 22 base64url characters. @param {unknown} v */
export function isMosqueSecret(v) {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{22}$/.test(v);
}

/** A logo the page may show: a `data:image/…;base64,` URL of a sane size. @param {unknown} v */
export function isMosqueLogo(v) {
  return typeof v === 'string' && v.length <= LOGO_MAX_CHARS && /^data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/]+=*$/i.test(v);
}

/**
 * The mosque secret of a group, from its data key.
 * @param {Uint8Array} dataKey the sync state's `dataKey` (32 bytes)
 * @returns {Promise<string>} 22 base64url characters
 */
export async function mosqueSecret(dataKey) {
  if (!(dataKey instanceof Uint8Array) || dataKey.length !== 32) throw new Error('bad key');
  return b64urlEncode(await hkdf16(dataKey, SECRET_INFO));
}

/**
 * Server id and AES-128 key of the mosque item, from the mosque secret.
 * @param {string} secret mosqueSecret(…)
 * @returns {Promise<{pid: string, pkey: string, pkeyBytes: Uint8Array}>} pid / pkey are base64url (22 chars)
 */
export async function mosqueIds(secret) {
  if (!isMosqueSecret(secret)) throw new Error('bad secret');
  const raw = b64urlDecode(secret);
  const [pidBytes, pkeyBytes] = await Promise.all([hkdf16(raw, 'pid'), hkdf16(raw, 'key')]);
  return { pid: b64urlEncode(pidBytes), pkey: b64urlEncode(pkeyBytes), pkeyBytes };
}

/**
 * What the mosque page's fragment carries for a device's sync state (core/social.js mosquePageHref, core/mosque-page.js
 * encodeMosquePage): `{secret}`, plus `server` when the group's server is not the default one; `{}` without sync (no
 * `k` line: the page shows the app icon). Never throws.
 * @param {{dataKey?: Uint8Array, server?: string}|null|undefined} state the sync state (repo getSyncState)
 * @returns {Promise<{secret?: string, server?: string}>}
 */
export async function mosqueLinkOf(state) {
  if (!state || !(state.dataKey instanceof Uint8Array)) return {};
  try {
    const secret = await mosqueSecret(state.dataKey);
    const norm = (u) => String(u || '').replace(/\/+$/, '');
    return state.server && norm(state.server) !== norm(DEFAULT_SYNC_SERVER) ? { secret, server: norm(state.server) } : { secret };
  } catch (_) { return {}; }
}

/**
 * The mosque logo of a mosque page's data, or '' (no secret, nothing published, a removed logo, offline, 404, 429, a
 * timeout, data that does not open). Never throws: the page then keeps the app icon.
 * @param {{secret?: string, server?: string}} data decodeMosquePage(…)
 * @param {{fetch?: typeof fetch, timeout?: number}} [opts]
 * @returns {Promise<string>} a data:image/ URL or ''
 */
export async function fetchMosqueLogo(data, { fetch: f, timeout = LOGO_TIMEOUT } = {}) {
  if (!data || !isMosqueSecret(data.secret)) return '';
  const get = f || (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  if (!get) return '';
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  let timer;
  try {
    const { pid, pkeyBytes } = await mosqueIds(data.secret);
    const server = String(data.server || DEFAULT_SYNC_SERVER).replace(/\/+$/, '');
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => { try { ctl?.abort(); } catch (_) { /* done */ } reject(new Error('timeout')); }, timeout);
    });
    const ask = (async () => {
      const res = await get(`${server}/v1/parent/${pid}`, { method: 'GET', cache: 'no-store', signal: ctl?.signal });
      if (!res || !res.ok) return '';
      const body = await res.json();
      if (!body || typeof body.data !== 'string') return '';
      const item = await decryptItem(pkeyBytes, body.data);
      return item && item.v === 1 && isMosqueLogo(item.logo) ? item.logo : '';
    })();
    return await Promise.race([ask, late]);
  } catch (_) {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

/** AES-128-GCM of base64url(iv || ciphertext), as core/parent.js decryptSnapshot (not imported: it is heavy). */
async function decryptItem(pkeyBytes, data) {
  const bytes = b64urlDecode(data);
  if (bytes.length < 12 + 16) return null;
  const subtle = globalThis.crypto.subtle;
  const key = await subtle.importKey('raw', pkeyBytes, 'AES-GCM', false, ['decrypt']);
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12));
  return JSON.parse(dec.decode(pt));
}
