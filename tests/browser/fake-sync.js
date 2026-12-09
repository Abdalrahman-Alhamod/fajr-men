// In-memory stand-in for the sync mailbox (server/src/handler.js) in browser tests: the auth, push and pull
// semantics the engine relies on, behind a `fetch` stub that can fail on a chosen call.
//
// Faithful to the handler:
//   - auth: `Authorization: Bearer <token>`; unknown token 401 unauthorized; device of a deleted group 404 no_group;
//     removed device 403 removed.
//   - push {rows: [{key, kind, updatedAt, data}]}: more than 200 rows or a body over 3 MB 413 too_large; the same
//     row checks (base64url key ≤ 128, known kind, safe integer updatedAt > 0 and not over a year ahead, base64 data
//     within the kind's size) 422 bad_request / 413 too_large; a reset from a non-main 403 forbidden; any kind but
//     `day` from a scanner 403 forbidden_kind (the whole batch). Within a batch the
//     newest row per key counts; a row is stored only when strictly newer than the stored one and of the same kind
//     (a tie keeps the stored row); stored rows get consecutive seqs above the group's counter. Answers
//     {accepted, seq}.
//   - pull ?since&limit: rows with seq > since in seq order, at most `limit` (capped by MAX_PULL_ROWS) and stopping
//     at MAX_PULL_BYTES of data (always at least one row). Answers {rows: [{key, kind, updatedAt, data, seq}], next,
//     done, role} with the handler's `done` rule (a full page is never `done`); `role` is the caller's.
//   - per-device rows budget: a push whose fresh rows exceed what is left is refused whole with 429 rate_limited and
//     Retry-After (only when `rowsBudget` is given).
//   - GET /v1/challenge {challenge, bits} (`powBits`, small in tests); POST /v1/groups {deviceName, challenge,
//     nonce}: an unknown, already used or unsolved challenge 422; answers {group, token, deviceId, recovery}, the
//     creator is main.
//   - POST /v1/join {group, secret, deviceName}: unknown group 404 no_group; a secret that is neither an invite of
//     the group nor its recovery 401 unauthorized; a used invite 410 invite_used, an expired one 410 invite_expired;
//     a full group (`maxDevices` active devices) 507 group_full, except for recovery. An invite joins as member and
//     is burned (it joins with the invite's role: member, or scanner); recovery joins as main, rotates the recovery secret and answers the new one ({recovery}).
//   - POST /v1/invites (main) {role?: member|scanner} → {secret, expiresAt: now + 10 min}; POST /v1/recovery (main) {recovery}.
//   - GET /v1/devices {devices: [{id, name, role, joinedAt, lastSeen, me}]} (active ones, by join order);
//     DELETE /v1/devices/me (leave), DELETE/PATCH /v1/devices/<id> (main; PATCH {role}): unknown device 422, the
//     group's last main 409 last_main; DELETE /v1/groups/me (main) drops the group (its devices then get no_group).
//   - main-only routes from a member 403 forbidden.
//   - capabilities: every authenticated request stores its `caps` query parameter's list as the device's caps, and a
//     join stores the body's `caps`. A scanner invite joined without `roles` 409 update_required (the invite is not
//     burned); PATCH {role: 'scanner'} of a device whose caps lack `roles` 409 update_required. The invite answer
//     echoes its `role`.
//   - `legacy: true` plays a Worker from before roles (v1.4): no caps, an invite's `role` is ignored (a member invite,
//     no echo), and PATCH {role: 'scanner'} is 422 bad_request.
//   - parent snapshots: PUT /v1/parent {items: [{pid, data, tag}]} (any role, ≤ 100 items, else 422) stores each
//     with the server's time; an item whose tag equals the stored one writes nothing; a pid stored by another group
//     is refused and listed: {accepted, refused}. GET /v1/parent/<pid> needs no auth: {data, updatedAt} or 404
//     not_found (a malformed pid too). `parentWrites()` counts the rows written. No has-data check, no per-group cap
//     (tests inject 409/507).
// Simplified: no group byte/record caps, no request-rate window (tests inject 429s), no last_seen updates, secrets
// are kept in clear, the device name is only trimmed. `pageSize` lowers MAX_PULL_ROWS so tests exercise the paging
// loop.

export const MAX_DATA = { photo: 64 * 1024, setting: 512 * 1024, student: 4 * 1024, day: 512 * 1024, reset: 1024 };
export const MAX_PUSH_ROWS = 200;
export const MAX_BODY = 3 * 1024 * 1024;
export const MAX_PULL_BYTES = 2 * 1024 * 1024;
const MAX_FUTURE = 365 * 24 * 60 * 60_000;
export const INVITE_TTL = 10 * 60_000;
const B64URL = /^[A-Za-z0-9_-]+$/;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

class HttpError extends Error {
  constructor(status, code, retryAfter) { super(code); this.status = status; this.code = code; this.retryAfter = retryAfter; }
}
const bad = () => new HttpError(422, 'bad_request');
const cleanCaps = (list) => [...new Set((Array.isArray(list) ? list : String(list).split(','))
  .map((c) => (typeof c === 'string' ? c.trim() : '')).filter((c) => /^[a-z0-9_-]{1,20}$/.test(c)))].sort().join(',');
const hasRoles = (caps) => String(caps || '').split(',').includes('roles');
const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...extra } });

import { checkPow } from '../../js/core/pow.js';

let counter = 0;
const rid = (p) => `${p}${++counter}${Math.random().toString(36).slice(2, 8)}`;

/**
 * @param {{pageSize?: number, pullBytes?: number, rowsBudget?: number, retryAfter?: number, now?: () => number,
 *   powBits?: number, maxDevices?: number, legacy?: boolean}} [opts]
 */
export function createFakeServer({ pageSize = 500, pullBytes = MAX_PULL_BYTES, rowsBudget = Infinity, retryAfter = 60, now = () => Date.now(),
  powBits = 4, maxDevices = 20, legacy = false } = {}) {
  /** @type {Map<string, {seq: number, records: Map<string, any>, recovery: string|null}>} */
  const groups = new Map();
  /** @type {Map<string, {id: string, group: string, role: string, removed: number, rowsUsed: number, name: string, joinedAt: number, lastSeen: number}>} */
  const devices = new Map();
  /** @type {Map<string, {group: string, expiresAt: number, used: boolean, role: string}>} */
  const invites = new Map();
  /** @type {Map<string, boolean>} challenge -> used */
  const challenges = new Map();
  /** @type {Map<string, {group: string, data: string, updatedAt: number, tag?: string}>} */
  const parents = new Map();
  let parentWrites = 0;
  const calls = []; // {method, path, n, body?}
  const perPath = new Map();
  let injector = null;

  function auth(headers, url) {
    const m = /^Bearer\s+(\S+)$/.exec(headers.get('Authorization') || '');
    const dev = m && devices.get(m[1]);
    if (!dev) throw new HttpError(401, 'unauthorized');
    if (dev.removed === 2 || !groups.has(dev.group)) throw new HttpError(404, 'no_group');
    if (dev.removed) throw new HttpError(403, 'removed');
    if (!legacy) dev.caps = cleanCaps(url.searchParams.get('caps') || '');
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
      if (dev.role === 'scanner' && kind !== 'day') throw new HttpError(403, 'forbidden_kind');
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
    if (!all.length) return json({ rows: [], next: since, done: true, role: dev.role });
    let total = 0, n = 0;
    while (n < all.length && (n === 0 || total + all[n].data.length <= pullBytes)) total += all[n++].data.length;
    const rows = all.slice(0, n).map(({ key, kind, updatedAt, data, seq }) => ({ key, kind, updatedAt, data, seq }));
    return json({ rows, next: rows[n - 1].seq, done: n === all.length && all.length < limit, role: dev.role });
  }

  function putParent(dev, b) {
    const items = b.items;
    if (!Array.isArray(items) || items.length > 100) throw bad();
    let accepted = 0;
    const refused = [];
    for (const it of items) {
      const { pid, data, tag } = it ?? {};
      if (typeof pid !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(pid) || typeof data !== 'string' || !data || data.length > 20000) throw bad();
      if (typeof tag !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(tag)) throw bad();
    }
    for (const { pid, data, tag } of items) {
      const old = parents.get(pid);
      if (old && old.group !== dev.group) { if (!refused.includes(pid)) refused.push(pid); continue; }
      if (old && old.tag === tag) continue;
      parents.set(pid, { group: dev.group, data, updatedAt: now(), tag });
      parentWrites++;
      accepted++;
    }
    return json({ accepted, refused });
  }

  function body(init) {
    try { const b = JSON.parse(String(init.body ?? '')); if (b && typeof b === 'object') return b; } catch { /* below */ }
    throw bad();
  }
  function deviceName(v) {
    const n = typeof v === 'string' ? v.trim() : '';
    if (!n || n.length > 60) throw bad();
    return n;
  }
  function newDevice(group, role, name, caps = 'roles') {
    const token = rid('t'), id = rid('d');
    devices.set(token, { id, group, role, removed: 0, rowsUsed: 0, name, joinedAt: now(), lastSeen: now(), caps });
    return { token, deviceId: id };
  }
  const active = (group) => [...devices.values()].filter((d) => d.group === group && !d.removed);
  const mainOnly = (dev) => { if (dev.role !== 'main') throw new HttpError(403, 'forbidden'); };

  async function createGroup(b) {
    const name = deviceName(b.deviceName);
    if (typeof b.nonce !== 'string' || !b.nonce || challenges.get(b.challenge) !== false) throw bad();
    if (!(await checkPow(b.challenge, b.nonce, powBits))) throw bad();
    challenges.set(b.challenge, true);
    const group = rid('g'), recovery = rid('r');
    groups.set(group, { seq: 0, records: new Map(), recovery });
    return json({ group, ...newDevice(group, 'main', name), recovery });
  }

  function join(b) {
    if (typeof b.group !== 'string' || typeof b.secret !== 'string' || !b.secret) throw bad();
    const name = deviceName(b.deviceName);
    const g = groups.get(b.group);
    if (!g) throw new HttpError(404, 'no_group');
    const inv = invites.get(b.secret);
    const isRecovery = !(inv && inv.group === b.group) && b.secret === g.recovery;
    if (!isRecovery && !(inv && inv.group === b.group)) throw new HttpError(401, 'unauthorized');
    if (!isRecovery) {
      if (inv.used) throw new HttpError(410, 'invite_used');
      if (inv.expiresAt < now()) throw new HttpError(410, 'invite_expired');
      if (active(b.group).length >= maxDevices) throw new HttpError(507, 'group_full');
      const caps = cleanCaps(Array.isArray(b.caps) ? b.caps : []);
      if (inv.role === 'scanner' && !hasRoles(caps)) throw new HttpError(409, 'update_required');
      inv.used = true;
      return json({ ...newDevice(b.group, inv.role, name, caps), role: inv.role });
    }
    g.recovery = rid('r');
    return json({ ...newDevice(b.group, 'main', name, cleanCaps(Array.isArray(b.caps) ? b.caps : [])), role: 'main', recovery: g.recovery });
  }

  // Remove a device or change its role, keeping one active main (the handler's guarded update and whyNot).
  function changeDevice(dev, id, role) {
    const t = active(dev.group).find((d) => d.id === id);
    if (!t || (legacy && role === 'scanner')) throw bad();
    const mains = active(dev.group).filter((d) => d.role === 'main').length;
    if (role === 'scanner' && !hasRoles(t.caps)) throw new HttpError(409, 'update_required');
    if (t.role === 'main' && role !== 'main' && mains <= 1) throw new HttpError(409, 'last_main');
    if (role === null) t.removed = 1; else t.role = role;
    return json({ ok: true });
  }

  async function handle(url, init) {
    const method = (init.method || 'GET').toUpperCase();
    const path = url.pathname.replace(/\/+$/, '');
    const headers = new Headers(init.headers || {});
    try {
      if (method === 'GET' && path === '/v1/challenge') {
        const challenge = `${now()}.${rid('c')}.sig`;
        challenges.set(challenge, false);
        return json({ challenge, bits: powBits });
      }
      if (method === 'POST' && path === '/v1/groups') return await createGroup(body(init));
      if (method === 'POST' && path === '/v1/join') return join(body(init));
      if (method === 'GET' && path.startsWith('/v1/parent/')) {
        const p = parents.get(path.slice('/v1/parent/'.length));
        return p ? json({ data: p.data, updatedAt: p.updatedAt }) : json({ error: 'not_found' }, 404);
      }
      const devPath = /^\/v1\/devices\/([A-Za-z0-9_-]{1,64})$/.exec(path);
      if (!devPath && !['/v1/invites', '/v1/recovery', '/v1/devices', '/v1/groups/me', '/v1/push', '/v1/pull', '/v1/parent'].includes(path)) {
        return json({ error: 'not_found' }, 404);
      }
      const dev = auth(headers, url);
      if (method === 'POST' && path === '/v1/push') return push(dev, String(init.body ?? ''));
      if (method === 'GET' && path === '/v1/pull') return pull(dev, url);
      if (method === 'PUT' && path === '/v1/parent') return putParent(dev, body(init));
      if (method === 'POST' && path === '/v1/invites') {
        mainOnly(dev);
        const role = legacy ? 'member' : body(init).role ?? 'member';
        if (role !== 'member' && role !== 'scanner') throw bad();
        const secret = rid('i'), expiresAt = now() + INVITE_TTL;
        invites.set(secret, { group: dev.group, expiresAt, used: false, role });
        return json(legacy ? { secret, expiresAt } : { secret, expiresAt, role });
      }
      if (method === 'POST' && path === '/v1/recovery') {
        mainOnly(dev);
        const g = groups.get(dev.group);
        g.recovery = rid('r');
        return json({ recovery: g.recovery });
      }
      if (method === 'GET' && path === '/v1/devices') {
        const list = active(dev.group).sort((a, b) => a.joinedAt - b.joinedAt);
        return json({ devices: list.map((d) => ({ id: d.id, name: d.name, role: d.role, joinedAt: d.joinedAt, lastSeen: d.lastSeen, me: d === dev })) });
      }
      if (method === 'DELETE' && path === '/v1/groups/me') {
        mainOnly(dev);
        dropGroup(dev.group);
        return json({ ok: true });
      }
      if (devPath && method === 'DELETE') {
        if (devPath[1] === 'me') return changeDevice(dev, dev.id, null);
        mainOnly(dev);
        return changeDevice(dev, devPath[1], null);
      }
      if (devPath && method === 'PATCH' && devPath[1] !== 'me') {
        mainOnly(dev);
        const role = body(init).role;
        if (role !== 'main' && role !== 'member' && role !== 'scanner') throw bad();
        return changeDevice(dev, devPath[1], role);
      }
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
    const call = { method, path, n, bodyLength: typeof init.body === 'string' ? init.body.length : 0,
      caps: url.searchParams.get('caps'), capsHeader: new Headers(init.headers || {}).get('X-Fajr-Caps'), since: url.searchParams.get('since'),
      body: path === '/v1/join' && typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      pids: method === 'PUT' && path === '/v1/parent' && typeof init.body === 'string' ? JSON.parse(init.body).items?.map((i) => i.pid) : undefined,
      bodyText: method === 'PUT' && path === '/v1/parent' && typeof init.body === 'string' ? init.body : undefined };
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

  function dropGroup(group) {
    groups.delete(group);
    for (const [k, inv] of invites) if (inv.group === group) invites.delete(k);
    for (const d of devices.values()) if (d.group === group) d.removed = 2;
    for (const [pid, p] of parents) if (p.group === group) parents.delete(pid);
  }

  return {
    fetch: fetchStub,
    calls,
    /** @param {((call: {method: string, path: string, n: number}) => any)|null} fn */
    inject(fn) { injector = fn; },
    resetCounts() { perPath.clear(); calls.length = 0; },
    addGroup() { const id = rid('g'); groups.set(id, { seq: 0, records: new Map(), recovery: null }); return id; },
    /** @returns {{token: string, deviceId: string}} */
    addDevice(group, role = 'member', name = 'جهاز', caps = 'roles') { return newDevice(group, role, name, caps); },
    removeDevice(token) { devices.get(token).removed = 1; },
    /** Change a device's role behind its back (another main promoted or demoted it). */
    setRole(token, role) { devices.get(token).role = role; },
    deleteGroup(group) { dropGroup(group); },
    /** The device records of a group (tests inspect roles and removals). */
    devices(group) { return [...devices.values()].filter((d) => d.group === group).map((d) => ({ ...d })); },
    hasGroup(group) { return groups.has(group); },
    /** Store a raw row as a (possibly hostile) device would, bypassing the checks. */
    putRaw(group, row) { const g = groups.get(group); g.records.set(row.key, { ...row, seq: ++g.seq }); },
    rows(group) { return [...groups.get(group).records.values()].sort((a, b) => a.seq - b.seq); },
    seq(group) { return groups.get(group).seq; },
    /** Rows written by PUT /v1/parent so far. */
    parentWrites() { return parentWrites; },
    /** The stored parent snapshot of a pid ({group, data, updatedAt, tag}) or undefined. */
    parent(pid) { return parents.get(pid); },
    /** Store a parent snapshot directly (another group's pid, a page test's data). */
    putParentRaw(pid, row) { parents.set(pid, { ...row }); },
  };
}
