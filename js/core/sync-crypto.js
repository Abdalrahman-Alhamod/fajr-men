// Record encryption for sync. Web Crypto only (crypto.subtle / getRandomValues), so the same file runs in
// Node, the browser and the Worker. No Buffer, no DOM.

const enc = new TextEncoder();
const dec = new TextDecoder();

/** @param {Uint8Array} bytes @returns {string} */
function bytesToBinary(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, /** @type {any} */ (bytes.subarray(i, i + 0x8000)));
  }
  return s;
}

/** @param {string} bin @returns {Uint8Array} */
function binaryToBytes(bin) {
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** @param {Uint8Array} bytes @returns {string} base64url without padding */
export function b64urlEncode(bytes) {
  return btoa(bytesToBinary(bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * @param {string} str base64url (padding optional)
 * @returns {Uint8Array}
 * @throws on characters outside the base64url alphabet
 */
export function b64urlDecode(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]*$/.test(str) || str.length % 4 === 1) throw new Error('b64');
  const b = str.replace(/-/g, '+').replace(/_/g, '/');
  return binaryToBytes(atob(b + '='.repeat((4 - (b.length % 4)) % 4)));
}

/** @returns {Uint8Array} 32 random bytes */
export function newDataKey() {
  return globalThis.crypto.getRandomValues(new Uint8Array(32));
}

/**
 * Derive two independent non-extractable keys (AES-GCM and HMAC) from the 32-byte data key via HKDF.
 * @param {Uint8Array} raw
 * @returns {Promise<{aes: CryptoKey, hmac: CryptoKey}>}
 */
export async function importKeys(raw) {
  if (!(raw instanceof Uint8Array) || raw.length !== 32) throw new Error('bad key');
  const subtle = globalThis.crypto.subtle;
  const base = await subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  const derive = (info, algo, usages) =>
    subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode(info) },
      base,
      algo,
      false,
      usages,
    );
  const aes = await derive('fajr-sync aes', { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']);
  const hmac = await derive('fajr-sync hmac', { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign']);
  return { aes, hmac };
}

/**
 * Opaque, stable server-side key of a record: HMAC(kind:id), base64url.
 * @param {{hmac: CryptoKey}} keys
 * @param {string} kind
 * @param {string} id
 * @returns {Promise<string>}
 */
export async function recordKey(keys, kind, id) {
  const sig = await globalThis.crypto.subtle.sign('HMAC', keys.hmac, enc.encode(`${kind}:${id}`));
  return b64urlEncode(new Uint8Array(sig));
}

/**
 * Encrypt a JSON object: base64 of iv(12) || AES-GCM ciphertext.
 * @param {{aes: CryptoKey}} keys
 * @param {object} obj
 * @returns {Promise<string>}
 */
export async function seal(keys, obj) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, keys.aes, enc.encode(JSON.stringify(obj))),
  );
  const out = new Uint8Array(12 + ct.length);
  out.set(iv, 0);
  out.set(ct, 12);
  return btoa(bytesToBinary(out));
}

/**
 * @param {{aes: CryptoKey}} keys
 * @param {string} b64
 * @returns {Promise<any>}
 * @throws Error('decrypt') on a wrong key or tampered/malformed data
 */
export async function open(keys, b64) {
  try {
    const bytes = binaryToBytes(atob(b64));
    if (bytes.length < 12 + 16) throw new Error('short');
    const pt = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.subarray(0, 12) },
      keys.aes,
      bytes.subarray(12),
    );
    return JSON.parse(dec.decode(pt));
  } catch {
    throw new Error('decrypt');
  }
}

/** @param {string} text @returns {Promise<string>} lowercase hex */
export async function sha256Hex(text) {
  const h = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', enc.encode(text)));
  let s = '';
  for (const b of h) s += b.toString(16).padStart(2, '0');
  return s;
}

/** @param {number} [bytes] @returns {string} base64url */
export function randomSecret(bytes = 16) {
  return b64urlEncode(globalThis.crypto.getRandomValues(new Uint8Array(bytes)));
}
