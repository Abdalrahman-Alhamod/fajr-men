// Proof-of-work: SHA-256(challenge + ':' + nonce) must start with `bits` zero bits. Web Crypto only.

const enc = new TextEncoder();

/** @param {Uint8Array} h @param {number} bits */
function leadingZeroBits(h, bits) {
  let n = 0;
  for (let i = 0; i < h.length && n < bits; i++) {
    const b = h[i];
    if (b === 0) { n += 8; continue; }
    n += Math.clz32(b) - 24;
    break;
  }
  return n >= bits;
}

/**
 * @param {string} challenge
 * @param {string} nonce
 * @param {number} bits
 * @returns {Promise<boolean>}
 */
export async function checkPow(challenge, nonce, bits) {
  if (typeof nonce !== 'string') return false;
  const h = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', enc.encode(`${challenge}:${nonce}`)));
  return leadingZeroBits(h, bits);
}

/**
 * Find a nonce by counting up. Every digest is awaited, so the event loop is never blocked for long.
 * @param {string} challenge
 * @param {number} bits
 * @param {{signal?: AbortSignal}} [opts]
 * @returns {Promise<string>}
 * @throws Error('aborted') when the signal fires
 */
export async function solvePow(challenge, bits, { signal } = {}) {
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) throw new Error('bad bits');
  for (let i = 0; ; i++) {
    if (signal?.aborted) throw new Error('aborted');
    const nonce = i.toString(36);
    if (await checkPow(challenge, nonce, bits)) return nonce;
    if (i % 2000 === 1999) await new Promise((r) => setTimeout(r, 0));
  }
}
