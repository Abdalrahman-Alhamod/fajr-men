// Join (invite) and recovery codes: "FAJRSYNC1|I|<b64url json>" / "FAJRSYNC1|R|<b64url json>".
import { b64urlEncode, b64urlDecode } from './sync-crypto.js';

/** The sync server the app uses when none is entered in «خيارات متقدمة» (docs/SYNC-SERVER.md). Re-exported by data/sync.js. */
export const DEFAULT_SYNC_SERVER = 'https://fajr-sync.fajr-men.workers.dev';

const PREFIX = 'FAJRSYNC1|';
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

/** @param {string} type @param {object} obj */
function build(type, obj) {
  return `${PREFIX}${type}|${b64urlEncode(enc.encode(JSON.stringify(obj)))}`;
}

/** @param {{server: string, group: string, secret: string, key: Uint8Array, expiresAt: number}} p */
export function encodeInvite({ server, group, secret, key, expiresAt }) {
  return build('I', { s: server, g: group, x: secret, k: b64urlEncode(key), e: expiresAt });
}

/** @param {{server: string, group: string, secret: string, key: Uint8Array}} p */
export function encodeRecovery({ server, group, secret, key }) {
  return build('R', { s: server, g: group, x: secret, k: b64urlEncode(key) });
}

/**
 * A sync server URL this app talks to: https, or plain http on this machine (development).
 * @param {unknown} u
 * @returns {boolean}
 */
export function isSyncServer(u) {
  if (typeof u !== 'string') return false;
  if (u.startsWith('https://')) return u.length > 'https://'.length;
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(u);
}

/**
 * Printable recovery text: the payload as standard base64 (so '-' is free as a separator), in groups of 4
 * joined by '-'. Case matters (base64 is case-sensitive).
 * @param {string} code a recovery code from encodeRecovery
 * @returns {string}
 */
export function recoveryGroups(code) {
  if (typeof code !== 'string' || !code.startsWith(`${PREFIX}R|`)) throw new Error('not a recovery code');
  const payload = code.slice(PREFIX.length + 2).replace(/-/g, '+').replace(/_/g, '/');
  return payload.match(/.{1,4}/g)?.join('-') ?? '';
}

/**
 * @param {unknown} text
 * @returns {{type: 'invite'|'recovery', server: string, group: string, secret: string, key: Uint8Array, expiresAt?: number}|null}
 */
export function parseSyncCode(text) {
  if (typeof text !== 'string') return null;
  let t = text.trim();
  let type;
  let payload;
  if (t.startsWith(PREFIX)) {
    type = t[PREFIX.length];
    if (t[PREFIX.length + 1] !== '|') return null;
    payload = t.slice(PREFIX.length + 2).replace(/\s+/g, '');
  } else {
    // printable recovery form (see recoveryGroups): spaces and dashes are ignored
    if (t.includes('|')) return null;
    type = 'R';
    payload = t.replace(/[\s-]+/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  }
  if (type !== 'I' && type !== 'R') return null;
  try {
    const o = JSON.parse(dec.decode(b64urlDecode(payload)));
    if (!o || typeof o !== 'object') return null;
    if (!isSyncServer(o.s) || typeof o.g !== 'string' || !o.g || typeof o.x !== 'string' || !o.x) return null;
    const key = b64urlDecode(o.k);
    if (key.length !== 32) return null;
    const out = { type: type === 'I' ? 'invite' : 'recovery', server: o.s, group: o.g, secret: o.x, key };
    if (type === 'I') {
      if (typeof o.e !== 'number' || !Number.isFinite(o.e)) return null;
      out.expiresAt = o.e;
    }
    return /** @type {any} */ (out);
  } catch {
    return null;
  }
}
