// Thin `fetch` wrappers over the sync mailbox routes (server/src/handler.js, spec §5.4), one per route. Every
// failure is thrown as a SyncError: `code` is the server's error code (`unauthorized`, `removed`, `no_group`,
// `rate_limited`, `too_large`, `bad_request`, `forbidden`, `group_full`, `invite_used`, `invite_expired`,
// `last_main`, `server`, …) or `unreachable` when no answer arrived (network failure, timeout, unreadable answer
// from something that is not the mailbox). Tokens and secrets travel only in headers/bodies, never in a URL or a
// message.

/** Server limits the client batches by (server/src/handler.js). */
export const MAX_PUSH_ROWS = 200;
export const MAX_BODY = 3 * 1024 * 1024;
/** Largest `data` per kind; a bigger row would make the server refuse its whole batch. */
export const MAX_DATA = Object.freeze({ photo: 64 * 1024, setting: 8 * 1024, student: 4 * 1024, day: 128 * 1024, reset: 1024 });

const TIMEOUT = 60_000;

export class SyncError extends Error {
  /** @param {string} code @param {number} status HTTP status (0: no answer) @param {number|null} [retryAfter] seconds */
  constructor(code, status, retryAfter = null) {
    super(code);
    this.name = 'SyncError';
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

/**
 * @typedef {object} ApiOpts
 * @property {string} server   base URL
 * @property {string} [token]  bearer token
 * @property {typeof fetch} [fetch]
 */

/**
 * One request. Resolves to the parsed JSON body of a 2xx answer.
 * @param {ApiOpts} o
 * @param {string} method
 * @param {string} path  `/v1/...` with its query
 * @param {any} [body]   sent as JSON
 * @returns {Promise<any>}
 */
async function call(o, method, path, body) {
  const f = o.fetch || globalThis.fetch.bind(globalThis);
  const url = String(o.server || '').replace(/\/+$/, '') + path;
  const headers = {};
  if (o.token) headers.Authorization = `Bearer ${o.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT) : null;
  let res;
  try {
    res = await f(url, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      signal: ctl?.signal,
      cache: 'no-store',
    });
  } catch {
    throw new SyncError('unreachable', 0);
  } finally {
    if (timer) clearTimeout(timer);
  }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (res.ok) {
    if (!data || typeof data !== 'object') throw new SyncError('unreachable', res.status);
    return data;
  }
  const ra = Number(res.headers.get('Retry-After'));
  const code = data && typeof data.error === 'string' ? data.error : res.status >= 500 ? 'server' : 'unreachable';
  throw new SyncError(code, res.status, Number.isFinite(ra) && ra > 0 ? ra : null);
}

/** @param {ApiOpts} o @returns {Promise<{challenge: string, bits: number}>} */
export const getChallenge = (o) => call(o, 'GET', '/v1/challenge');

/**
 * @param {ApiOpts} o
 * @param {{deviceName: string, challenge: string, nonce: string}} body
 * @returns {Promise<{group: string, token: string, deviceId: string, recovery: string}>}
 */
export const createGroup = (o, body) => call(o, 'POST', '/v1/groups', body);

/**
 * @param {ApiOpts} o
 * @param {{group: string, secret: string, deviceName: string}} body
 * @returns {Promise<{token: string, deviceId: string, role: 'main'|'member', recovery?: string}>}
 */
export const join = (o, body) => call(o, 'POST', '/v1/join', body);

/** @param {ApiOpts} o @returns {Promise<{secret: string, expiresAt: number}>} */
export const createInvite = (o) => call(o, 'POST', '/v1/invites', {});

/** @param {ApiOpts} o @returns {Promise<{recovery: string}>} */
export const reissueRecovery = (o) => call(o, 'POST', '/v1/recovery', {});

/** @param {ApiOpts} o @returns {Promise<{devices: {id: string, name: string, role: string, joinedAt: number, lastSeen: number, me: boolean}[]}>} */
export const listDevices = (o) => call(o, 'GET', '/v1/devices');

/** @param {ApiOpts} o @param {string} id a device id, or 'me' (leave) */
export const removeDevice = (o, id) => call(o, 'DELETE', `/v1/devices/${encodeURIComponent(id)}`);

/** @param {ApiOpts} o @param {string} id @param {'main'|'member'} role */
export const setRole = (o, id, role) => call(o, 'PATCH', `/v1/devices/${encodeURIComponent(id)}`, { role });

/** @param {ApiOpts} o */
export const deleteGroup = (o) => call(o, 'DELETE', '/v1/groups/me');

/**
 * @param {ApiOpts} o
 * @param {string} body  JSON text of {rows: [{key, kind, updatedAt, data}]} (the caller measures it)
 * @returns {Promise<{accepted: number, seq: number}>}
 */
export const push = (o, body) => call(o, 'POST', '/v1/push', body);

/**
 * @param {ApiOpts} o
 * @param {number} since
 * @returns {Promise<{rows: {key: string, kind: string, updatedAt: number, data: string, seq: number}[], next: number, done: boolean}>}
 */
export const pull = (o, since) => call(o, 'GET', `/v1/pull?since=${Math.max(0, Math.floor(Number(since) || 0))}`);
