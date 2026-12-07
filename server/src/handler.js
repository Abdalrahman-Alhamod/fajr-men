// Sync mailbox for «رجال الفجر»: a Cloudflare Worker over D1. It stores only encrypted record data plus the
// metadata the protocol needs (opaque key, kind, updatedAt, size). See docs/specs/2026-12-07-multi-device-sync-design.md §5.4.
// Shared helpers are imported from the app's own core modules; wrangler bundles the relative imports.

import { checkPow } from '../../js/core/pow.js';
import { sha256Hex, randomSecret, b64urlEncode, b64urlDecode } from '../../js/core/sync-crypto.js';

// ---- Limits ----
export const MAX_DATA = { photo: 64 * 1024, setting: 8 * 1024, student: 4 * 1024, day: 128 * 1024, reset: 1024 };
export const MAX_PUSH_ROWS = 200;
export const MAX_PULL_ROWS = 500;
export const MAX_DEVICES = 20;
export const MAX_GROUP_BYTES = 50 * 1024 * 1024;
export const MAX_BODY = 32 * 1024 * 1024;
export const CREATE_PER_DAY = 5;
export const JOIN_PER_HOUR_IP = 30;
export const JOIN_PER_HOUR_GROUP = 60;
export const DEVICE_REQS = 300; // per device per window, in memory per isolate (best effort)
export const DEVICE_WINDOW = 10 * 60_000;
export const DEFAULT_POW_BITS = 18;
export const CHALLENGE_TTL = 10 * 60_000;
export const INVITE_TTL = 10 * 60_000;
export const LAST_SEEN_EVERY = 60 * 60_000;
export const EMPTY_GROUP_TTL = 7 * 24 * 60 * 60_000;
export const IDLE_GROUP_TTL = 548 * 24 * 60 * 60_000; // about 18 months
export const ORPHAN_DEVICE_TTL = 30 * 24 * 60 * 60_000;
export const D1_MAX_PARAMS = 90; // D1 allows 100 bound parameters per statement

const KINDS = new Set(Object.keys(MAX_DATA));
const B64URL = /^[A-Za-z0-9_-]+$/;
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Expose-Headers': 'Retry-After',
  'Access-Control-Max-Age': '86400',
};

class HttpError extends Error {
  /** @param {number} status @param {string} code @param {number} [retryAfter] seconds */
  constructor(status, code, retryAfter) {
    super(code);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

const bad = () => new HttpError(422, 'bad_request');

/** @param {any} body @param {number} [status] @param {Record<string, string>} [extra] */
function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS, ...extra },
  });
}

/** @param {any} env @returns {number} */
function nowOf(env) {
  if (typeof env.NOW === 'function') return env.NOW();
  if (env.NOW !== undefined && env.NOW !== null && env.NOW !== '') return Number(env.NOW);
  return Date.now();
}

/** @param {any} v @param {number} dflt */
function num(v, dflt) {
  const n = Number(v);
  return v === undefined || v === null || v === '' || !Number.isFinite(n) ? dflt : n;
}

/** @param {Request} req */
function clientIp(req) {
  return req.headers.get('CF-Connecting-IP') || 'unknown';
}

/** @param {Request} req */
async function readJson(req) {
  const len = Number(req.headers.get('Content-Length') || 0);
  if (len > MAX_BODY) throw new HttpError(413, 'too_large');
  const text = await req.text();
  if (text.length > MAX_BODY) throw new HttpError(413, 'too_large');
  try {
    return JSON.parse(text);
  } catch {
    throw bad();
  }
}

/** @param {any} v @param {number} max */
function secretStr(v, max = 64) {
  return typeof v === 'string' && v.length > 0 && v.length <= max && B64URL.test(v);
}

/** @param {any} v */
function deviceName(v) {
  if (typeof v !== 'string') throw bad();
  const s = v.trim();
  if (!s || s.length > 60) throw bad();
  return s;
}

// ---- Challenge (HMAC over SECRET) ----

/** @param {string} secret */
async function hmacKey(secret) {
  if (!secret) throw new Error('SECRET is not set');
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

/** @param {any} env @param {number} now */
async function makeChallenge(env, now) {
  const body = `${now}.${randomSecret(12)}`;
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(env.SECRET), new TextEncoder().encode(body)));
  return `${body}.${b64urlEncode(sig)}`;
}

/** @param {any} env @param {any} challenge @param {number} now */
async function validChallenge(env, challenge, now) {
  if (typeof challenge !== 'string' || challenge.length > 128) return false;
  const parts = challenge.split('.');
  if (parts.length !== 3 || !/^\d{1,15}$/.test(parts[0]) || !secretStr(parts[1]) || !secretStr(parts[2])) return false;
  const ts = Number(parts[0]);
  if (ts > now + 60_000 || now - ts > CHALLENGE_TTL) return false;
  let sig;
  try {
    sig = b64urlDecode(parts[2]);
  } catch {
    return false;
  }
  return crypto.subtle.verify('HMAC', await hmacKey(env.SECRET), sig, new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
}

// ---- Rate limits ----

/**
 * Fixed-window counter in the `rate` table. Throws 429 when the window's count passes `limit`.
 * @param {any} env @param {string} k @param {number} limit @param {number} window ms @param {number} now
 */
async function rateLimit(env, k, limit, window, now) {
  const r = await env.DB.prepare(
    `INSERT INTO rate (k, n, until) VALUES (?1, 1, ?2 + ?3)
     ON CONFLICT (k) DO UPDATE SET
       n = CASE WHEN rate.until <= ?2 THEN 1 ELSE rate.n + 1 END,
       until = CASE WHEN rate.until <= ?2 THEN ?2 + ?3 ELSE rate.until END
     RETURNING n, until`,
  )
    .bind(k, now, window)
    .first();
  if (r && r.n > limit) throw new HttpError(429, 'rate_limited', Math.max(1, Math.ceil((r.until - now) / 1000)));
}

/** In-memory per-device budget. Per isolate, so best effort; it costs no D1 writes. */
const deviceHits = new Map();

/** @param {string} id @param {number} now */
function deviceLimit(id, now) {
  let h = deviceHits.get(id);
  if (!h || h.until <= now) {
    if (deviceHits.size > 10_000) deviceHits.clear();
    h = { n: 0, until: now + DEVICE_WINDOW };
    deviceHits.set(id, h);
  }
  if (++h.n > DEVICE_REQS) throw new HttpError(429, 'rate_limited', Math.max(1, Math.ceil((h.until - now) / 1000)));
}

// ---- Auth ----

/**
 * @typedef {{id: string, group_id: string, role: string, removed: number, last_seen: number, seq: number|null,
 *   bytes: number|null, gid: string|null}} Me
 */

/** @param {Request} req @param {any} env @param {number} now @returns {Promise<Me>} */
async function auth(req, env, now) {
  const m = /^Bearer\s+(\S+)$/.exec(req.headers.get('Authorization') || '');
  if (!m || !secretStr(m[1])) throw new HttpError(401, 'unauthorized');
  const me = await env.DB.prepare(
    `SELECT d.id, d.group_id, d.role, d.removed, d.last_seen, g.id AS gid, g.seq, g.bytes
     FROM devices d LEFT JOIN groups g ON g.id = d.group_id WHERE d.token_hash = ?`,
  )
    .bind(await sha256Hex(m[1]))
    .first();
  if (!me) throw new HttpError(401, 'unauthorized');
  if (me.removed === 2 || !me.gid) throw new HttpError(404, 'no_group');
  if (me.removed) throw new HttpError(403, 'removed');
  deviceLimit(me.id, now);
  if (now - me.last_seen >= LAST_SEEN_EVERY) {
    await env.DB.batch([
      env.DB.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').bind(now, me.id),
      env.DB.prepare('UPDATE groups SET updated_at = MAX(updated_at, ?) WHERE id = ?').bind(now, me.group_id),
    ]);
  }
  return me;
}

/** @param {Me} me */
function mainOnly(me) {
  if (me.role !== 'main') throw new HttpError(403, 'forbidden');
}

/** @param {any} env @param {string} group @param {string} role @param {string} name @param {number} now */
async function newDevice(env, group, role, name, now) {
  const token = randomSecret(32);
  const id = randomSecret(9);
  const stmt = env.DB.prepare(
    'INSERT INTO devices (id, group_id, token_hash, name, role, joined_at, last_seen, removed) VALUES (?, ?, ?, ?, ?, ?, ?, 0)',
  ).bind(id, group, await sha256Hex(token), name, role, now, now);
  return { token, id, stmt };
}

// ---- Routes ----

/** @param {Request} req @param {any} env @param {number} now */
async function createGroupRoute(req, env, now) {
  const b = await readJson(req);
  if (!b || typeof b !== 'object') throw bad();
  const name = deviceName(b.deviceName);
  const bits = num(env.POW_BITS, DEFAULT_POW_BITS);
  if (!secretStr(b.nonce)) throw bad();
  if (!(await validChallenge(env, b.challenge, now))) throw bad();
  if (!(await checkPow(b.challenge, b.nonce, bits))) throw bad();
  await rateLimit(env, `create:${clientIp(req)}`, num(env.RATE_CREATE_PER_DAY, CREATE_PER_DAY), DAY, now);

  const group = randomSecret(12);
  const recovery = randomSecret(16);
  const dev = await newDevice(env, group, 'main', name, now);
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO groups (id, recovery_hash, created_at, seq, bytes, updated_at, has_data) VALUES (?, ?, ?, 0, 0, ?, 0)',
    ).bind(group, await sha256Hex(recovery), now, now),
    dev.stmt,
  ]);
  return json({ group, token: dev.token, deviceId: dev.id, recovery });
}

/** @param {Request} req @param {any} env @param {number} now */
async function joinRoute(req, env, now) {
  const b = await readJson(req);
  if (!b || typeof b !== 'object' || !secretStr(b.group) || !secretStr(b.secret)) throw bad();
  const name = deviceName(b.deviceName);
  await rateLimit(env, `join:${clientIp(req)}`, num(env.RATE_JOIN_PER_HOUR, JOIN_PER_HOUR_IP), HOUR, now);
  const g = await env.DB.prepare('SELECT id, recovery_hash FROM groups WHERE id = ?').bind(b.group).first();
  if (!g) throw new HttpError(404, 'no_group');
  await rateLimit(env, `joing:${g.id}`, JOIN_PER_HOUR_GROUP, HOUR, now);

  const hash = await sha256Hex(b.secret);
  const inv = await env.DB.prepare('SELECT used, expires_at FROM invites WHERE hash = ? AND group_id = ?').bind(hash, g.id).first();
  const isRecovery = !inv && hash === g.recovery_hash;
  if (!inv && !isRecovery) throw new HttpError(401, 'unauthorized');
  if (inv?.used) throw new HttpError(410, 'invite_used');
  if (inv && inv.expires_at < now) throw new HttpError(410, 'invite_expired');

  const active = await env.DB.prepare('SELECT COUNT(*) AS n FROM devices WHERE group_id = ? AND removed = 0').bind(g.id).first('n');
  if (active >= MAX_DEVICES) throw new HttpError(507, 'group_full');

  const role = isRecovery ? 'main' : 'member';
  const dev = await newDevice(env, g.id, role, name, now);
  let recovery;
  let claim;
  if (isRecovery) {
    recovery = randomSecret(16);
    claim = env.DB.prepare('UPDATE groups SET recovery_hash = ?, updated_at = ? WHERE id = ? AND recovery_hash = ?').bind(
      await sha256Hex(recovery),
      now,
      g.id,
      hash,
    );
  } else {
    claim = env.DB.prepare('UPDATE invites SET used = 1 WHERE hash = ? AND used = 0').bind(hash);
  }
  // Claim first; a concurrent join that already claimed the same secret makes this one fail.
  const res = await claim.run();
  if (!res.meta.changes) throw isRecovery ? new HttpError(401, 'unauthorized') : new HttpError(410, 'invite_used');
  await dev.stmt.run();
  return json(isRecovery ? { token: dev.token, deviceId: dev.id, role, recovery } : { token: dev.token, deviceId: dev.id, role });
}

/** @param {any} env @param {Me} me @param {number} now */
async function inviteRoute(env, me, now) {
  mainOnly(me);
  const secret = randomSecret(16);
  const expiresAt = now + INVITE_TTL;
  await env.DB.prepare('INSERT INTO invites (hash, group_id, expires_at, used) VALUES (?, ?, ?, 0)')
    .bind(await sha256Hex(secret), me.group_id, expiresAt)
    .run();
  return json({ secret, expiresAt });
}

/** @param {any} env @param {Me} me */
async function recoveryRoute(env, me) {
  mainOnly(me);
  const recovery = randomSecret(16);
  await env.DB.prepare('UPDATE groups SET recovery_hash = ? WHERE id = ?').bind(await sha256Hex(recovery), me.group_id).run();
  return json({ recovery });
}

/** @param {any} env @param {Me} me */
async function listDevices(env, me) {
  const { results } = await env.DB.prepare(
    'SELECT id, name, role, joined_at, last_seen FROM devices WHERE group_id = ? AND removed = 0 ORDER BY joined_at, id',
  )
    .bind(me.group_id)
    .all();
  return json({
    devices: results.map((d) => ({
      id: d.id,
      name: d.name,
      role: d.role,
      joinedAt: d.joined_at,
      lastSeen: d.last_seen,
      me: d.id === me.id,
    })),
  });
}

/** SQL guard: true while the group keeps another active main besides the target. */
const OTHER_MAIN = `(role != 'main' OR (SELECT COUNT(*) FROM devices WHERE group_id = ?2 AND role = 'main' AND removed = 0) > 1)`;

/** @param {any} env @param {Me} me @param {string} id */
async function removeDevice(env, me, id) {
  const r = await env.DB.prepare(`UPDATE devices SET removed = 1 WHERE id = ?1 AND group_id = ?2 AND removed = 0 AND ${OTHER_MAIN}`)
    .bind(id, me.group_id)
    .run();
  if (!r.meta.changes) await whyNot(env, me, id);
  return json({ ok: true });
}

/** @param {any} env @param {Me} me @param {string} id @param {any} body */
async function setRole(env, me, id, body) {
  const role = body?.role;
  if (role !== 'main' && role !== 'member') throw bad();
  const guard = role === 'member' ? `AND ${OTHER_MAIN}` : '';
  const r = await env.DB.prepare(`UPDATE devices SET role = ?3 WHERE id = ?1 AND group_id = ?2 AND removed = 0 ${guard}`)
    .bind(id, me.group_id, role)
    .run();
  if (!r.meta.changes) await whyNot(env, me, id);
  return json({ ok: true });
}

/** After a guarded update changed nothing: unknown device (422) or the last main (409). */
async function whyNot(env, me, id) {
  const t = await env.DB.prepare('SELECT role FROM devices WHERE id = ? AND group_id = ? AND removed = 0').bind(id, me.group_id).first();
  if (!t) throw bad();
  throw new HttpError(409, 'last_main');
}

/** @param {any} env @param {Me} me @param {number} now */
async function deleteGroup(env, me, now) {
  mainOnly(me);
  await env.DB.batch(dropGroupStmts(env, 'id = ?', [me.group_id], now));
  return json({ ok: true });
}

/**
 * Statements that delete the groups matching `where` and their rows. Devices are kept as nameless tombstones
 * (removed = 2) so their next call answers 404 no_group; cleanup purges them later.
 * @param {any} env @param {string} where SQL over groups @param {any[]} args @param {number} now
 */
function dropGroupStmts(env, where, args, now) {
  const ids = `SELECT id FROM groups WHERE ${where}`;
  return [
    env.DB.prepare(`DELETE FROM records WHERE group_id IN (${ids})`).bind(...args),
    env.DB.prepare(`DELETE FROM invites WHERE group_id IN (${ids})`).bind(...args),
    env.DB.prepare(`UPDATE devices SET removed = 2, name = '', last_seen = ? WHERE group_id IN (${ids})`).bind(now, ...args),
    env.DB.prepare(`DELETE FROM groups WHERE ${where}`).bind(...args),
  ];
}

/** @param {Request} req @param {any} env @param {Me} me @param {number} now */
async function pushRoute(req, env, me, now) {
  const b = await readJson(req);
  const rows = Array.isArray(b) ? b : b?.rows;
  if (!Array.isArray(rows)) throw bad();
  if (rows.length > MAX_PUSH_ROWS) throw new HttpError(413, 'too_large');

  /** @type {Map<string, {key: string, kind: string, updatedAt: number, data: string}>} */
  const byKey = new Map();
  for (const r of rows) {
    if (!r || typeof r !== 'object') throw bad();
    const { key, kind, updatedAt, data } = r;
    if (typeof key !== 'string' || !key || key.length > 128 || !B64URL.test(key)) throw bad();
    if (!KINDS.has(kind)) throw bad();
    if (!Number.isSafeInteger(updatedAt) || updatedAt <= 0) throw bad();
    if (typeof data !== 'string' || !data) throw bad();
    if (data.length > MAX_DATA[kind]) throw new HttpError(413, 'too_large');
    if (kind === 'reset' && me.role !== 'main') throw new HttpError(403, 'forbidden');
    const prev = byKey.get(key);
    if (!prev || updatedAt > prev.updatedAt) byKey.set(key, { key, kind, updatedAt, data });
  }

  // Read the stored versions to drop stale rows before writing (keeps seq dense and bytes exact).
  const list = [...byKey.values()];
  /** @type {Map<string, {updated_at: number, size: number}>} */
  const stored = new Map();
  for (let i = 0; i < list.length; i += D1_MAX_PARAMS) {
    const part = list.slice(i, i + D1_MAX_PARAMS);
    const { results } = await env.DB.prepare(
      `SELECT key, updated_at, LENGTH(data) AS size FROM records WHERE group_id = ? AND key IN (${part.map(() => '?').join(',')})`,
    )
      .bind(me.group_id, ...part.map((r) => r.key))
      .all();
    for (const s of results) stored.set(s.key, s);
  }
  const fresh = list.filter((r) => !stored.has(r.key) || r.updatedAt > stored.get(r.key).updated_at);
  if (!fresh.length) return json({ accepted: 0, seq: me.seq });

  let delta = 0;
  for (const r of fresh) delta += r.data.length - (stored.get(r.key)?.size ?? 0);
  if (me.bytes + delta > MAX_GROUP_BYTES) throw new HttpError(507, 'group_full');

  // One transaction: guarded upserts with consecutive seqs above the group's counter, then one counter update.
  const stmts = fresh.map((r, i) =>
    env.DB.prepare(
      `INSERT INTO records (group_id, key, kind, updated_at, seq, data)
       VALUES (?1, ?2, ?3, ?4, (SELECT seq FROM groups WHERE id = ?1) + ?5, ?6)
       ON CONFLICT (group_id, key) DO UPDATE SET
         kind = excluded.kind, updated_at = excluded.updated_at, seq = excluded.seq, data = excluded.data
       WHERE excluded.updated_at > records.updated_at`,
    ).bind(me.group_id, r.key, r.kind, r.updatedAt, i + 1, r.data),
  );
  stmts.push(
    env.DB.prepare(
      'UPDATE groups SET seq = seq + ?, bytes = MAX(0, bytes + ?), updated_at = ?, has_data = 1 WHERE id = ? RETURNING seq',
    ).bind(fresh.length, delta, now, me.group_id),
  );
  const out = await env.DB.batch(stmts);
  let accepted = 0;
  for (let i = 0; i < fresh.length; i++) accepted += out[i].meta.changes ? 1 : 0;
  return json({ accepted, seq: out[out.length - 1].results[0].seq });
}

/** @param {URL} url @param {any} env @param {Me} me */
async function pullRoute(url, env, me) {
  const sinceS = url.searchParams.get('since') ?? '0';
  const limitS = url.searchParams.get('limit') ?? String(MAX_PULL_ROWS);
  if (!/^\d{1,15}$/.test(sinceS) || !/^\d{1,4}$/.test(limitS)) throw bad();
  const since = Number(sinceS);
  const limit = Math.min(MAX_PULL_ROWS, Math.max(1, Number(limitS)));
  const { results } = await env.DB.prepare(
    'SELECT key, kind, updated_at, data, seq FROM records WHERE group_id = ? AND seq > ? ORDER BY seq LIMIT ?',
  )
    .bind(me.group_id, since, limit)
    .all();
  const rows = results.map((r) => ({ key: r.key, kind: r.kind, updatedAt: r.updated_at, data: r.data, seq: r.seq }));
  return json({ rows, next: rows.length ? rows[rows.length - 1].seq : since, done: rows.length < limit });
}

/**
 * Handle one request.
 * @param {Request} request
 * @param {{DB: any, SECRET: string, POW_BITS?: number|string, NOW?: number|(() => number),
 *   RATE_CREATE_PER_DAY?: number|string, RATE_JOIN_PER_HOUR?: number|string}} env
 * @returns {Promise<Response>}
 */
export async function handle(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  try {
    const now = nowOf(env);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');
    const method = request.method;

    if (method === 'GET' && path === '/v1/challenge') {
      return json({ challenge: await makeChallenge(env, now), bits: num(env.POW_BITS, DEFAULT_POW_BITS) });
    }
    if (method === 'POST' && path === '/v1/groups') return await createGroupRoute(request, env, now);
    if (method === 'POST' && path === '/v1/join') return await joinRoute(request, env, now);

    const dev = /^\/v1\/devices\/([A-Za-z0-9_-]{1,64})$/.exec(path);
    const known =
      dev ||
      ['/v1/invites', '/v1/recovery', '/v1/devices', '/v1/groups/me', '/v1/push', '/v1/pull'].includes(path);
    if (!known) return json({ error: 'not_found' }, 404);

    const me = await auth(request, env, now);
    if (method === 'POST' && path === '/v1/invites') return await inviteRoute(env, me, now);
    if (method === 'POST' && path === '/v1/recovery') return await recoveryRoute(env, me);
    if (method === 'GET' && path === '/v1/devices') return await listDevices(env, me);
    if (method === 'DELETE' && path === '/v1/groups/me') return await deleteGroup(env, me, now);
    if (method === 'POST' && path === '/v1/push') return await pushRoute(request, env, me, now);
    if (method === 'GET' && path === '/v1/pull') return await pullRoute(url, env, me);
    if (dev && method === 'DELETE') {
      if (dev[1] === 'me') return await removeDevice(env, me, me.id);
      mainOnly(me);
      return await removeDevice(env, me, dev[1]);
    }
    if (dev && method === 'PATCH' && dev[1] !== 'me') {
      mainOnly(me);
      return await setRole(env, me, dev[1], await readJson(request));
    }
    return json({ error: 'not_found' }, 404);
  } catch (e) {
    if (e instanceof HttpError) {
      return json({ error: e.code }, e.status, e.retryAfter ? { 'Retry-After': String(e.retryAfter) } : {});
    }
    console.error('sync: internal error', e instanceof Error ? e.message : 'unknown');
    return json({ error: 'server' }, 500);
  }
}

/**
 * Daily housekeeping: delete groups that never uploaded data within 7 days and groups untouched for about
 * 18 months, purge stale invites, old rate windows and orphaned device tombstones.
 * @param {any} env
 * @returns {Promise<{groups: number}>}
 */
export async function cleanup(env) {
  const now = nowOf(env);
  const where = '(has_data = 0 AND created_at < ?) OR updated_at < ?';
  const out = await env.DB.batch([
    ...dropGroupStmts(env, where, [now - EMPTY_GROUP_TTL, now - IDLE_GROUP_TTL], now),
    env.DB.prepare('DELETE FROM invites WHERE expires_at < ?').bind(now - DAY),
    env.DB.prepare('DELETE FROM rate WHERE until < ?').bind(now),
    env.DB.prepare('DELETE FROM devices WHERE removed = 2 AND last_seen < ?').bind(now - ORPHAN_DEVICE_TTL),
  ]);
  return { groups: out[3].meta.changes };
}
