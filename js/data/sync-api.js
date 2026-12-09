// Thin `fetch` wrappers over the sync mailbox routes (server/src/handler.js, spec §5.4), one per route. Every
// failure is thrown as a SyncError: `code` is the server's error code (`unauthorized`, `removed`, `no_group`,
// `rate_limited`, `too_large`, `bad_request`, `forbidden`, `forbidden_kind` (a scanner pushed a kind other than `day`),
// `group_full`, `invite_used`, `invite_expired`,
// `last_main`, `update_required` (the other side's app must be updated first), `server`, …) or `unreachable` when no answer arrived (network failure, timeout, unreadable answer
// from something that is not the mailbox). Tokens and secrets travel only in headers/bodies, never in a URL or a
// message.

/**
 * What this app understands, sent as the `caps` query parameter on every authenticated request and as `caps` in a
 * join: `roles`, the scanner role (the server makes a device a scanner only when it said so). A query parameter, not
 * a custom header: a header needs the Worker's CORS allowance, so a Worker that predates it would refuse every call.
 */
export const CAPS = Object.freeze(['roles']);

/** Server limits the client batches by (server/src/handler.js). */
export const MAX_PUSH_ROWS = 200;
export const MAX_BODY = 3 * 1024 * 1024;
/** Largest `data` per kind; a bigger row would make the server refuse its whole batch. */
export const MAX_DATA = Object.freeze({ photo: 64 * 1024, setting: 512 * 1024, student: 4 * 1024, day: 512 * 1024, reset: 1024 });

export const TIMEOUT = 60_000;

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
 * @property {(fn: () => void, ms: number) => any} [setTimeout]  (tests inject fake timers)
 * @property {(id: any) => void} [clearTimeout]
 */

/**
 * One request. Resolves to the parsed JSON body of a 2xx answer. The timeout covers the whole exchange, body
 * included: a stalled answer fails as `unreachable` instead of hanging the run (and its lock) forever.
 * @param {ApiOpts} o
 * @param {string} method
 * @param {string} path  `/v1/...` with its query
 * @param {any} [body]   sent as JSON
 * @returns {Promise<any>}
 */
async function call(o, method, path, body) {
  const f = o.fetch || globalThis.fetch.bind(globalThis);
  const setT = o.setTimeout || ((fn, ms) => globalThis.setTimeout(fn, ms));
  const clearT = o.clearTimeout || ((id) => globalThis.clearTimeout(id));
  let url = String(o.server || '').replace(/\/+$/, '') + path;
  const headers = {};
  if (o.token) {
    headers.Authorization = `Bearer ${o.token}`;
    url += `${path.includes('?') ? '&' : '?'}caps=${encodeURIComponent(CAPS.join(','))}`;
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setT(() => {
      timer = null;
      try { ctl?.abort(); } catch (_) { /* already done */ }
      reject(new SyncError('unreachable', 0));
    }, TIMEOUT);
  });
  const exchange = (async () => {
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
    }
    let data = null;
    try { data = await res.json(); } catch { /* not JSON, or the body failed */ }
    if (res.ok) {
      if (!data || typeof data !== 'object') throw new SyncError('unreachable', res.status);
      return data;
    }
    const ra = Number(res.headers?.get?.('Retry-After'));
    const code = data && typeof data.error === 'string' ? data.error : res.status >= 500 ? 'server' : 'unreachable';
    throw new SyncError(code, res.status, Number.isFinite(ra) && ra > 0 ? ra : null);
  })();
  exchange.catch(() => {}); // when the timeout wins, the exchange's later failure is not unhandled
  try {
    return await Promise.race([exchange, timeout]);
  } finally {
    if (timer !== null) clearT(timer);
  }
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
 * @returns {Promise<{token: string, deviceId: string, role: 'main'|'member'|'scanner', recovery?: string}>}
 */
export const join = (o, body) => call(o, 'POST', '/v1/join', { ...body, caps: [...CAPS] });

/**
 * @param {ApiOpts} o @param {'member'|'scanner'} [role]
 * @returns {Promise<{secret: string, expiresAt: number, role?: string}>} `role`: the role the invite gives (a Worker
 *   from before roles answers none, and its invite is a member invite whatever was asked)
 */
export const createInvite = (o, role = 'member') => call(o, 'POST', '/v1/invites', { role });

/** @param {ApiOpts} o @returns {Promise<{recovery: string}>} */
export const reissueRecovery = (o) => call(o, 'POST', '/v1/recovery', {});

/** @param {ApiOpts} o @returns {Promise<{devices: {id: string, name: string, role: string, joinedAt: number, lastSeen: number, me: boolean}[]}>} */
export const listDevices = (o) => call(o, 'GET', '/v1/devices');

/** @param {ApiOpts} o @param {string} id a device id, or 'me' (leave) */
export const removeDevice = (o, id) => call(o, 'DELETE', `/v1/devices/${encodeURIComponent(id)}`);

/** @param {ApiOpts} o @param {string} id @param {'main'|'member'|'scanner'} role */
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
 * @returns {Promise<{rows: {key: string, kind: string, updatedAt: number, data: string, seq: number}[], next: number, done: boolean,
 *   role?: 'main'|'member'|'scanner'}>}  `role`: the caller's (servers before device roles leave it out)
 */
export const pull = (o, since) => call(o, 'GET', `/v1/pull?since=${Math.max(0, Math.floor(Number(since) || 0))}`);

/** Most parent snapshots per PUT /v1/parent (server PARENT_MAX_ITEMS). */
export const MAX_PARENT_ITEMS = 100;

/**
 * Upload encrypted parent-page snapshots (the app publishes from every role but «ماسح»). The server stamps the time and
 * writes nothing for an item whose `tag` (core/parent snapshotTag) equals the stored one. A pid listed in `refused`
 * belongs to another group: never retry it. 409 no_data: the group never pushed data; 507 group_full: past the
 * group's snapshot cap.
 * @param {ApiOpts} o
 * @param {{pid: string, data: string, tag: string}[]} items  at most MAX_PARENT_ITEMS
 * @returns {Promise<{accepted: number, refused: string[]}>}
 */
export const putParent = (o, items) => call(o, 'PUT', '/v1/parent', { items });

