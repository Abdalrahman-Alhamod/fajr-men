// In-memory stand-in for the sync mailbox (server/src/handler.js) in browser tests: the auth, push and pull
// semantics the engine relies on, behind a `fetch` stub that can fail on a chosen call.
//
// Faithful to the handler:
//   - auth: `Authorization: Bearer <token>`; unknown token 401 unauthorized; device of a deleted group 404 no_group;
//     removed device 403 removed.
//   - push {rows: [{key, kind, updatedAt, data}]}: more than 200 rows or a body over 3 MB 413 too_large; the same
//     row checks (base64url key ≤ 128, known kind, safe integer updatedAt > 0 and not over a year ahead, base64 data
//     within the kind's size) 422 bad_request / 413 too_large; a reset from a member 403 forbidden. Within a batch the
//     newest row per key counts; a row is stored only when strictly newer than the stored one and of the same kind
//     (a tie keeps the stored row); stored rows get consecutive seqs above the group's counter. Answers
//     {accepted, seq}.
//   - pull ?since&limit: rows with seq > since in seq order, at most `limit` (capped by MAX_PULL_ROWS) and stopping
//     at MAX_PULL_BYTES of data (always at least one row). Answers {rows: [{key, kind, updatedAt, data, seq}], next,
//     done} with the handler's `done` rule (a full page is never `done`).
//   - per-device rows budget: a push whose fresh rows exceed what is left is refused whole with 429 rate_limited and
//     Retry-After (only when `rowsBudget` is given).
// Simplified: no group byte/record caps, no request-rate window, no last_seen; the group/device routes (create, join,
// invites, devices, recovery) are not served here (tests set groups and devices up directly). `pageSize` lowers
// MAX_PULL_ROWS so tests exercise the paging loop.

export const MAX_DATA = { photo: 64 * 1024, setting: 8 * 1024, student: 4 * 1024, day: 128 * 1024, reset: 1024 };
export const MAX_PUSH_ROWS = 200;
export const MAX_BODY = 3 * 1024 * 1024;
export const MAX_PULL_BYTES = 2 * 1024 * 1024;
const MAX_FUTURE = 365 * 24 * 60 * 60_000;
const B64URL = /^[A-Za-z0-9_-]+$/;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

class HttpError extends Error {
  constructor(status, code, retryAfter) { super(code); this.status = status; this.code = code; this.retryAfter = retryAfter; }
}
const bad = () => new HttpError(422, 'bad_request');
const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...extra } });

let counter = 0;
const rid = (p) => `${p}${++counter}${Math.random().toString(36).slice(2, 8)}`;

/**
 * @param {{pageSize?: number, pullBytes?: number, rowsBudget?: number, retryAfter?: number, now?: () => number}} [opts]
 */
export function createFakeServer({ pageSize = 500, pullBytes = MAX_PULL_BYTES, rowsBudget = Infinity, retryAfter = 60, now = () => Date.now() } = {}) {
  /** @type {Map<string, {seq: number, records: Map<string, any>}>} */
  const groups = new Map();
  /** @type {Map<string, {id: string, group: string, role: string, removed: number, rowsUsed: number}>} */
  const devices = new Map();
  const calls = []; // {method, path, n, body?}
  const perPath = new Map();
  let injector = null;

  function auth(headers) {
    const m = /^Bearer\s+(\S+)$/.exec(headers.get('Authorization') || '');
    const dev = m && devices.get(m[1]);
    if (!dev) throw new HttpError(401, 'unauthorized');
    if (dev.removed === 2 || !groups.has(dev.group)) throw new HttpError(404, 'no_group');
    if (dev.removed) throw new HttpError(403, 'removed');
    return dev;
  }

  function push(dev, text) {
    if (text.length > MAX_BODY) throw new HttpError(413, 'too_large');
    let b;
    try { b = JSON.parse(text); } catch { throw bad(); }
    const rows = Array.isArray(b) ? b : b?.rows;
    if (!Array.isArray(rows)) throw bad();
    if (rows.length > MAX_PUSH_ROWS) throw new HttpError(413, 'too_large');
    const byKey = new Map();
    for (const r of rows) {
      if (!r || typeof r !== 'object') throw bad();
      const { key, kind, updatedAt, data } = r;
      if (typeof key !== 'string' || !key || key.length > 128 || !B64URL.test(key)) throw bad();
      if (!(kind in MAX_DATA)) throw bad();
      if (!Number.isSafeInteger(updatedAt) || updatedAt <= 0 || updatedAt > now() + MAX_FUTURE) throw bad();
      if (typeof data !== 'string' || !data) throw bad();
      if (data.length > MAX_DATA[kind]) throw new HttpError(413, 'too_large');
      if (!B64.test(data)) throw bad();
      if (kind === 'reset' && dev.role !== 'main') throw new HttpError(403, 'forbidden');
      const prev = byKey.get(key);
      if (!prev || updatedAt > prev.updatedAt) byKey.set(key, { key, kind, updatedAt, data });
    }
    const g = groups.get(dev.group);
    const fresh = [...byKey.values()].filter((r) => {
      const old = g.records.get(r.key);
      return !old || (r.updatedAt > old.updatedAt && r.kind === old.kind);
    });
    if (!fresh.length) return json({ accepted: 0, seq: g.seq });
    if (fresh.length > rowsBudget - dev.rowsUsed) throw new HttpError(429, 'rate_limited', retryAfter);
    for (const r of fresh) g.records.set(r.key, { ...r, seq: ++g.seq });
    dev.rowsUsed += fresh.length;
    return json({ accepted: fresh.length, seq: g.seq });
  }

  function pull(dev, url) {
    const sinceS = url.searchParams.get('since') ?? '0';
    const limitS = url.searchParams.get('limit') ?? '500';
    if (!/^\d{1,15}$/.test(sinceS) || !/^\d{1,4}$/.test(limitS)) throw bad();
    const since = Number(sinceS);
    const limit = Math.min(pageSize, Math.max(1, Number(limitS)));
    const g = groups.get(dev.group);
    const all = [...g.records.values()].filter((r) => r.seq > since).sort((a, b) => a.seq - b.seq).slice(0, limit);
    if (!all.length) return json({ rows: [], next: since, done: true });
    let total = 0, n = 0;
    while (n < all.length && (n === 0 || total + all[n].data.length <= pullBytes)) total += all[n++].data.length;
    const rows = all.slice(0, n).map(({ key, kind, updatedAt, data, seq }) => ({ key, kind, updatedAt, data, seq }));
    return json({ rows, next: rows[n - 1].seq, done: n === all.length && all.length < limit });
  }

  async function handle(url, init) {
    const method = (init.method || 'GET').toUpperCase();
    const path = url.pathname.replace(/\/+$/, '');
    const headers = new Headers(init.headers || {});
    try {
      if (path !== '/v1/push' && path !== '/v1/pull') return json({ error: 'not_found' }, 404);
      const dev = auth(headers);
      if (method === 'POST' && path === '/v1/push') return push(dev, String(init.body ?? ''));
      if (method === 'GET' && path === '/v1/pull') return pull(dev, url);
      return json({ error: 'not_found' }, 404);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.code }, e.status, e.retryAfter ? { 'Retry-After': String(e.retryAfter) } : {});
      throw e;
    }
  }

  /**
   * The `fetch` stub. The injector (see `inject`) sees every call as {method, path, n} (n: 1-based count of calls
   * to that path) and answers undefined (serve normally), 'network' (throw TypeError before the server sees the
   * request), 'lost' (the server handles the request, then the response is lost: TypeError), a promise (awaited
   * first, then served normally), or {status, error, retryAfter?} (answer that error).
   */
  async function fetchStub(input, init = {}) {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const method = (init.method || 'GET').toUpperCase();
    const path = url.pathname.replace(/\/+$/, '');
    const n = (perPath.get(path) || 0) + 1;
    perPath.set(path, n);
    const call = { method, path, n, bodyLength: typeof init.body === 'string' ? init.body.length : 0 };
    calls.push(call);
    const what = injector ? await injector(call) : undefined;
    if (what === 'network') throw new TypeError('Failed to fetch');
    if (what && typeof what === 'object' && 'status' in what) {
      return json({ error: what.error }, what.status, what.retryAfter ? { 'Retry-After': String(what.retryAfter) } : {});
    }
    const res = await handle(url, init);
    if (what === 'lost') throw new TypeError('Failed to fetch');
    return res;
  }

  return {
    fetch: fetchStub,
    calls,
    /** @param {((call: {method: string, path: string, n: number}) => any)|null} fn */
    inject(fn) { injector = fn; },
    resetCounts() { perPath.clear(); calls.length = 0; },
    addGroup() { const id = rid('g'); groups.set(id, { seq: 0, records: new Map() }); return id; },
    /** @returns {{token: string, deviceId: string}} */
    addDevice(group, role = 'member') {
      const token = rid('t'), id = rid('d');
      devices.set(token, { id, group, role, removed: 0, rowsUsed: 0 });
      return { token, deviceId: id };
    },
    removeDevice(token) { devices.get(token).removed = 1; },
    deleteGroup(group) {
      groups.delete(group);
      for (const d of devices.values()) if (d.group === group) d.removed = 2;
    },
    /** Store a raw row as a (possibly hostile) device would, bypassing the checks. */
    putRaw(group, row) { const g = groups.get(group); g.records.set(row.key, { ...row, seq: ++g.seq }); },
    rows(group) { return [...groups.get(group).records.values()].sort((a, b) => a.seq - b.seq); },
    seq(group) { return groups.get(group).seq; },
  };
}
