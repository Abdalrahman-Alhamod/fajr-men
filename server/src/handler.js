// Sync mailbox for «رجال الفجر»: a Cloudflare Worker over D1. It stores only encrypted record data plus the
// metadata the protocol needs (opaque key, kind, updatedAt, size). See docs/specs/2026-12-07-multi-device-sync-design.md §5.4.
// Shared helpers are imported from the app's own core modules; wrangler bundles the relative imports.

import { checkPow } from '../../js/core/pow.js';
import { sha256Hex, randomSecret, b64urlEncode, b64urlDecode } from '../../js/core/sync-crypto.js';

// ---- Limits ----
// A setting holds the mosque logo (a ≤ 512 px PNG as a data URL, sealed: about 1.8 × the PNG): 512 KB carries a PNG up
// to about 290 KB. The other settings are a few hundred bytes.
export const MAX_DATA = { photo: 64 * 1024, setting: 512 * 1024, student: 4 * 1024, day: 512 * 1024, reset: 1024 };
export const MAX_PUSH_ROWS = 200;
export const MAX_PULL_ROWS = 500;
export const MAX_DEVICES = 20;
export const MAX_GROUP_BYTES = 50 * 1024 * 1024;
export const MAX_BODY = 3 * 1024 * 1024; // push body; clients batch by bytes as well as by rows
export const MAX_PULL_BYTES = 2 * 1024 * 1024; // data per pull page (a page always carries at least one row)
export const MAX_RECORDS = 20_000; // records per group
export const MAX_FUTURE = 365 * 24 * 60 * 60_000; // updatedAt may be at most this far ahead of the server clock
export const CREATE_PER_DAY = 5;
export const JOIN_PER_HOUR_IP = 30;
export const JOIN_PER_HOUR_GROUP = 60;
export const DEVICE_REQS = 300; // per device per window, in memory per isolate (best effort)
export const DEVICE_WINDOW = 10 * 60_000;
export const DEVICE_ROWS = 5000; // rows written per device per hour, in memory per isolate (best effort)
export const PARENT_MAX_ITEMS = 100;
export const PARENT_MAX_DATA = 20000; // chars of base64url: a 12 KB plaintext encrypts to about 16.5 KB
export const PARENT_MAX_ROWS = 5000; // parent snapshots per group (one per student)
export const PARENT_GET_PER_MINUTE = 60; // per client IP, in memory per isolate (best effort)
export const DEFAULT_POW_BITS = 18;
export const CHALLENGE_TTL = 10 * 60_000;
export const INVITE_TTL = 10 * 60_000;
export const LAST_SEEN_EVERY = 60 * 60_000;
export const EMPTY_GROUP_TTL = 7 * 24 * 60 * 60_000;
export const IDLE_GROUP_TTL = 548 * 24 * 60 * 60_000; // about 18 months
export const ORPHAN_DEVICE_TTL = 30 * 24 * 60 * 60_000;
export const D1_MAX_PARAMS = 90; // D1 allows 100 bound parameters per statement
export const UPSERT_ROWS = 19; // rows per multi-row upsert: 1 shared + 5 per row = 96 parameters
// D1 Free allows 50 queries per Worker invocation (batch statements count one by one). Every route stays well
// below it: a 200-row push is auth 1 + last_seen 2 + pre-read 3 + upserts 11 + counter 1 = 18.

const KINDS = new Set(Object.keys(MAX_DATA));
const B64URL = /^[A-Za-z0-9_-]+$/;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
// C0/C1 controls and bidi embeddings/overrides/isolates (ZWJ/ZWNJ stay: Persian and Urdu names use them).
const NAME_JUNK = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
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

/**
 * Rate-limit key for the caller's address: IPv4 as is, IPv6 by its /64 prefix (one subscriber usually holds a
 * whole /64, so keying on the full address would let one host rotate through 2^64 keys).
 * @param {string} ip
 */
export function ipKey(ip) {
  ip = ip.trim().toLowerCase().replace(/%.*$/, '');
  if (!ip.includes(':')) return ip || 'unknown';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (mapped) return mapped[1];
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${full.slice(0, 4).map((x) => (parseInt(x, 16) || 0).toString(16)).join(':')}::/64`;
}

/** @param {Request} req */
function clientIp(req) {
  return ipKey(req.headers.get('CF-Connecting-IP') || 'unknown');
}

/** @param {Request} req @param {any} [whenEmpty] value for an empty or whitespace-only body; without it an empty body is a 422 */
async function readJson(req, whenEmpty) {
  const len = Number(req.headers.get('Content-Length') || 0);
  if (len > MAX_BODY) throw new HttpError(413, 'too_large');
  const text = await req.text();
  if (text.length > MAX_BODY) throw new HttpError(413, 'too_large');
  if (whenEmpty !== undefined && !text.trim()) return whenEmpty;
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
  const s = v.replace(NAME_JUNK, '').trim();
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

/**
 * @param {any} env @param {any} challenge @param {number} now
 * @returns {Promise<{ts: number, sig: string}|null>} the parts when the HMAC and age check out
 */
async function validChallenge(env, challenge, now) {
  if (typeof challenge !== 'string' || challenge.length > 128) return null;
  const parts = challenge.split('.');
  if (parts.length !== 3 || !/^\d{1,15}$/.test(parts[0]) || !secretStr(parts[1]) || !secretStr(parts[2])) return null;
  const ts = Number(parts[0]);
  if (ts > now + 60_000 || now - ts > CHALLENGE_TTL) return null;
  let sig;
  try {
    sig = b64urlDecode(parts[2]);
  } catch {
    return null;
  }
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(env.SECRET), sig, new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  return ok ? { ts, sig: parts[2] } : null;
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

/** In-memory rows-written budget per device and hour (best effort, like deviceHits). */
const deviceRows = new Map();

/** @param {string} id @param {number} now @returns {{left: number, retryAfter: number}} */
function deviceRowsLeft(id, now) {
  let h = deviceRows.get(id);
  if (!h || h.until <= now) {
    if (deviceRows.size > 10_000) deviceRows.clear();
    h = { n: 0, until: now + HOUR };
    deviceRows.set(id, h);
  }
  return { left: DEVICE_ROWS - h.n, retryAfter: Math.max(1, Math.ceil((h.until - now) / 1000)) };
}

/** @param {string} id @param {number} rows */
function chargeDeviceRows(id, rows) {
  const h = deviceRows.get(id);
  if (h) h.n += rows;
}

/** In-memory per-IP limit for the public parent GET; no D1 write per request. */
const parentHits = new Map();

/** @param {string} ip @param {number} now */
/** @param {string} ip @param {number} now @param {number} [max] env PARENT_GET_PER_MINUTE (tests raise it) */
function parentLimit(ip, now, max = PARENT_GET_PER_MINUTE) {
  let h = parentHits.get(ip);
  if (!h || h.until <= now) {
    if (parentHits.size > 10_000) parentHits.clear();
    h = { n: 0, until: now + 60_000 };
    parentHits.set(ip, h);
  }
  if (++h.n > max) throw new HttpError(429, 'rate_limited', Math.max(1, Math.ceil((h.until - now) / 1000)));
}

// ---- Client capabilities ----
// A client says what it understands: the `caps` query parameter on every authenticated request (comma-separated) and
// `caps` in the join body. Not a custom header: that would need a CORS preflight allowance, so a newer app would fail
// every call against a Worker that predates it; an unknown query parameter is simply ignored. `roles`: it knows the scanner role (v1.5 and later); a device without it is never made a scanner
// (409 update_required), because an older app would push edits the server must refuse and stop syncing.

const CAP = /^[a-z0-9_-]{1,20}$/;

/** Clean capability list: known-shaped names only, deduplicated, sorted, comma-joined ('' for none). */
function cleanCaps(list) {
  const items = Array.isArray(list) ? list : typeof list === 'string' ? list.split(',') : [];
  const out = new Set();
  for (const c of items) {
    const v = typeof c === 'string' ? c.trim() : '';
    if (CAP.test(v)) out.add(v);
    if (out.size >= 10) break;
  }
  return [...out].sort().join(',');
}

const hasCap = (caps, cap) => String(caps || '').split(',').includes(cap);

// ---- Auth ----

/**
 * @typedef {{id: string, group_id: string, role: string, removed: number, last_seen: number, seq: number|null,
 *   bytes: number|null, nrecords: number|null, gid: string|null, caps: string, has_data: number|null}} Me
 */

/** @param {Request} req @param {any} env @param {number} now @returns {Promise<Me>} */
async function auth(req, env, now) {
  const m = /^Bearer\s+(\S+)$/.exec(req.headers.get('Authorization') || '');
  if (!m || !secretStr(m[1])) throw new HttpError(401, 'unauthorized');
  const me = await env.DB.prepare(
    `SELECT d.id, d.group_id, d.role, d.removed, d.last_seen, d.caps, g.id AS gid, g.seq, g.bytes, g.nrecords, g.has_data
     FROM devices d LEFT JOIN groups g ON g.id = d.group_id WHERE d.token_hash = ?`,
  )
    .bind(await sha256Hex(m[1]))
    .first();
  if (!me) throw new HttpError(401, 'unauthorized');
  if (me.removed === 2 || !me.gid) throw new HttpError(404, 'no_group');
  if (me.removed) throw new HttpError(403, 'removed');
  deviceLimit(me.id, now);
  // The capabilities follow what the app says on each request; written only when they change (an app update).
  const caps = cleanCaps(new URL(req.url).searchParams.get('caps') || '');
  if (caps !== (me.caps ?? '')) {
    await env.DB.prepare('UPDATE devices SET caps = ? WHERE id = ?').bind(caps, me.id).run();
    me.caps = caps;
  }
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

/**
 * A device insert. With `cap`, the insert itself checks the active-device count, so concurrent joins cannot pass
 * the cap; it then changes no row when the group is full.
 * @param {any} env @param {string} group @param {string} role @param {string} name @param {number} now @param {number} [cap]
 * @param {string} [caps] the device's capabilities (cleanCaps)
 */
async function newDevice(env, group, role, name, now, cap, caps = '') {
  const token = randomSecret(32);
  const id = randomSecret(9);
  const cols = 'INSERT INTO devices (id, group_id, token_hash, name, role, joined_at, last_seen, removed, caps)';
  const hash = await sha256Hex(token);
  const stmt =
    cap === undefined
      ? env.DB.prepare(`${cols} VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, 0, ?7)`).bind(id, group, hash, name, role, now, caps)
      : env.DB.prepare(
          `${cols} SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?6, 0, ?8
           WHERE (SELECT COUNT(*) FROM devices WHERE group_id = ?2 AND removed = 0) < ?7`,
        ).bind(id, group, hash, name, role, now, cap, caps);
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
  const ch = await validChallenge(env, b.challenge, now);
  if (!ch) throw bad();
  if (!(await checkPow(b.challenge, b.nonce, bits))) throw bad();
  // Single use: the first create claims the challenge; the row expires with it and cleanup purges it.
  const claim = await env.DB.prepare('INSERT INTO rate (k, n, until) VALUES (?, 1, ?) ON CONFLICT (k) DO NOTHING')
    .bind(`ch:${ch.sig}`, ch.ts + CHALLENGE_TTL)
    .run();
  if (claim.meta.changes !== 1) throw bad();
  await rateLimit(env, `create:${clientIp(req)}`, num(env.RATE_CREATE_PER_DAY, CREATE_PER_DAY), DAY, now);

  const group = randomSecret(12);
  const recovery = randomSecret(16);
  const dev = await newDevice(env, group, 'main', name, now);
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO groups (id, recovery_hash, created_at, seq, bytes, nrecords, updated_at, has_data) VALUES (?, ?, ?, 0, 0, 0, ?, 0)',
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

  const hash = await sha256Hex(b.secret);
  const inv = await env.DB.prepare('SELECT used, expires_at, role FROM invites WHERE hash = ? AND group_id = ?').bind(hash, g.id).first();
  const isRecovery = !inv && hash === g.recovery_hash;
  if (!inv && !isRecovery) {
    // Only wrong secrets count against the group, so knowing a group id is not enough to block its real joins
    // or its recovery.
    await rateLimit(env, `joing:${g.id}`, JOIN_PER_HOUR_GROUP, HOUR, now);
    throw new HttpError(401, 'unauthorized');
  }
  if (inv?.used) throw new HttpError(410, 'invite_used');
  if (inv && inv.expires_at < now) throw new HttpError(410, 'invite_expired');

  // Recovery is the escape hatch for a lost main phone, so it is exempt from the device cap.
  const role = isRecovery ? 'main' : (inv.role === 'scanner' ? 'scanner' : 'member');
  const caps = cleanCaps(Array.isArray(b.caps) ? b.caps : []);
  // An app that does not know the scanner role must not join as one; the invite stays usable for an updated app.
  if (role === 'scanner' && !hasCap(caps, 'roles')) throw new HttpError(409, 'update_required');
  const dev = await newDevice(env, g.id, role, name, now, isRecovery ? undefined : MAX_DEVICES, caps);
  const ins = await dev.stmt.run();
  if (!ins.meta.changes) throw new HttpError(507, 'group_full');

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
  // A concurrent join that already claimed the same secret makes this one fail; its device row is dropped again.
  const res = await claim.run();
  if (!res.meta.changes) {
    await env.DB.prepare('DELETE FROM devices WHERE id = ?').bind(dev.id).run();
    throw isRecovery ? new HttpError(401, 'unauthorized') : new HttpError(410, 'invite_used');
  }
  return json(isRecovery ? { token: dev.token, deviceId: dev.id, role, recovery } : { token: dev.token, deviceId: dev.id, role });
}

/** @param {any} env @param {Me} me @param {number} now */
async function inviteRoute(req, env, me, now) {
  mainOnly(me);
  // The body is optional: an invite without one is a plain member invite.
  const b = await readJson(req, {});
  const role = b?.role ?? 'member';
  if (!b || typeof b !== 'object' || (role !== 'member' && role !== 'scanner')) throw bad();
  const secret = randomSecret(16);
  const expiresAt = now + INVITE_TTL;
  await env.DB.prepare('INSERT INTO invites (hash, group_id, expires_at, used, role) VALUES (?, ?, ?, 0, ?)')
    .bind(await sha256Hex(secret), me.group_id, expiresAt, role)
    .run();
  // The role is echoed: an app asking for a scanner invite can tell a Worker that ignored the request (no echo).
  return json({ secret, expiresAt, role });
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
  if (role !== 'main' && role !== 'member' && role !== 'scanner') throw bad();
  const guard = (role !== 'main' ? `AND ${OTHER_MAIN}` : '')
    // Only an app that knows the scanner role (caps `roles`) is made a scanner.
    + (role === 'scanner' ? ` AND (',' || caps || ',') LIKE '%,roles,%'` : '');
  const r = await env.DB.prepare(`UPDATE devices SET role = ?3 WHERE id = ?1 AND group_id = ?2 AND removed = 0 ${guard}`)
    .bind(id, me.group_id, role)
    .run();
  if (!r.meta.changes) await whyNot(env, me, id, role);
  return json({ ok: true });
}

/**
 * After a guarded update changed nothing: unknown device (422), a scanner change for an app without the `roles`
 * capability (409 update_required), or the last main (409 last_main).
 */
async function whyNot(env, me, id, role) {
  const t = await env.DB.prepare('SELECT role, caps FROM devices WHERE id = ? AND group_id = ? AND removed = 0').bind(id, me.group_id).first();
  if (!t) throw bad();
  if (role === 'scanner' && !hasCap(t.caps, 'roles')) throw new HttpError(409, 'update_required');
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
    env.DB.prepare(`DELETE FROM parent WHERE group_id IN (${ids})`).bind(...args),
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
    if (!Number.isSafeInteger(updatedAt) || updatedAt <= 0 || updatedAt > now + MAX_FUTURE) throw bad();
    if (typeof data !== 'string' || !data) throw bad();
    if (data.length > MAX_DATA[kind]) throw new HttpError(413, 'too_large');
    if (!B64.test(data)) throw bad();
    if (kind === 'reset' && me.role !== 'main') throw new HttpError(403, 'forbidden');
    if (me.role === 'scanner' && kind !== 'day') throw new HttpError(403, 'forbidden_kind');
    const prev = byKey.get(key);
    if (!prev || updatedAt > prev.updatedAt) byKey.set(key, { key, kind, updatedAt, data });
  }

  // Read the stored versions to drop stale rows before writing (keeps seq dense and the counters exact).
  const list = [...byKey.values()];
  /** @type {Map<string, {kind: string, updated_at: number, size: number}>} */
  const stored = new Map();
  for (let i = 0; i < list.length; i += D1_MAX_PARAMS) {
    const part = list.slice(i, i + D1_MAX_PARAMS);
    const { results } = await env.DB.prepare(
      `SELECT key, kind, updated_at, LENGTH(data) AS size FROM records WHERE group_id = ? AND key IN (${part.map(() => '?').join(',')})`,
    )
      .bind(me.group_id, ...part.map((r) => r.key))
      .all();
    for (const s of results) stored.set(s.key, s);
  }
  // A key never changes kind: a row whose kind differs from the stored one is ignored.
  const fresh = list.filter((r) => {
    const old = stored.get(r.key);
    return !old || (r.updatedAt > old.updated_at && r.kind === old.kind);
  });
  if (!fresh.length) return json({ accepted: 0, seq: me.seq });

  let delta = 0;
  let added = 0;
  for (const r of fresh) {
    const old = stored.get(r.key);
    delta += r.data.length - (old?.size ?? 0);
    if (!old) added++;
  }
  if (me.bytes + delta > MAX_GROUP_BYTES || me.nrecords + added > MAX_RECORDS) throw new HttpError(507, 'group_full');
  const budget = deviceRowsLeft(me.id, now);
  if (fresh.length > budget.left) throw new HttpError(429, 'rate_limited', budget.retryAfter);

  // One transaction: multi-row guarded upserts with consecutive seqs above the group's counter (few statements,
  // for D1's per-invocation query limit), then one counter update.
  const cols = `INSERT INTO records (group_id, key, kind, updated_at, seq, data) VALUES `;
  const guard = ` ON CONFLICT (group_id, key) DO UPDATE SET
       updated_at = excluded.updated_at, seq = excluded.seq, data = excluded.data
     WHERE excluded.updated_at > records.updated_at AND excluded.kind = records.kind`;
  const stmts = [];
  for (let i = 0; i < fresh.length; i += UPSERT_ROWS) {
    const part = fresh.slice(i, i + UPSERT_ROWS);
    const args = [me.group_id];
    const values = part.map((r, j) => {
      const p = 2 + j * 5;
      args.push(r.key, r.kind, r.updatedAt, i + j + 1, r.data);
      return `(?1, ?${p}, ?${p + 1}, ?${p + 2}, (SELECT seq FROM groups WHERE id = ?1) + ?${p + 3}, ?${p + 4})`;
    });
    stmts.push(env.DB.prepare(cols + values.join(', ') + guard).bind(...args));
  }
  const upserts = stmts.length;
  stmts.push(
    env.DB.prepare(
      `UPDATE groups SET seq = seq + ?, bytes = MAX(0, bytes + ?), nrecords = nrecords + ?, updated_at = ?, has_data = 1
       WHERE id = ? RETURNING seq`,
    ).bind(fresh.length, delta, added, now, me.group_id),
  );
  const out = await env.DB.batch(stmts);
  let accepted = 0;
  for (let i = 0; i < upserts; i++) accepted += out[i].meta.changes;
  chargeDeviceRows(me.id, accepted);
  return json({ accepted, seq: out[out.length - 1].results[0].seq });
}

/**
 * PUT /v1/parent: store encrypted snapshots, stamped with the server's time (a client clock never decides). Each item
 * carries `tag`, a keyed digest of the snapshot's content: an item whose tag equals the stored one writes nothing (two
 * supervisors publishing the same content cost one write). A pid that belongs to another group is refused and listed.
 * A group that never pushed data may not publish (409 no_data), and holds at most PARENT_MAX_ROWS snapshots
 * (507 group_full for a call that would add past it).
 * @param {Request} req @param {any} env @param {Me} me @param {number} now
 */
async function parentPutRoute(req, env, me, now) {
  const b = await readJson(req);
  const items = b?.items;
  if (!Array.isArray(items) || items.length > PARENT_MAX_ITEMS) throw bad();
  /** @type {Map<string, {pid: string, data: string, tag: string}>} */
  const byPid = new Map();
  for (const it of items) {
    const { pid, data, tag } = it ?? {};
    if (typeof pid !== 'string' || pid.length !== 22 || !B64URL.test(pid)) throw bad();
    if (typeof data !== 'string' || !data.length || data.length > PARENT_MAX_DATA) throw bad();
    if (typeof tag !== 'string' || tag.length !== 22 || !B64URL.test(tag)) throw bad();
    byPid.set(pid, { pid, data, tag }); // a duplicate pid: the last one
  }
  if (!me.has_data) throw new HttpError(409, 'no_data');
  const list = [...byPid.values()];
  /** @type {Map<string, {group_id: string, tag: string|null}>} */
  const stored = new Map();
  for (let i = 0; i < list.length; i += D1_MAX_PARAMS) {
    const part = list.slice(i, i + D1_MAX_PARAMS);
    const { results } = await env.DB.prepare(
      `SELECT pid, group_id, tag FROM parent WHERE pid IN (${part.map(() => '?').join(',')})`,
    )
      .bind(...part.map((r) => r.pid))
      .all();
    for (const s of results) stored.set(s.pid, s);
  }
  const refused = list.filter((r) => stored.get(r.pid) && stored.get(r.pid).group_id !== me.group_id).map((r) => r.pid);
  const fresh = list.filter((r) => {
    const old = stored.get(r.pid);
    return !old || (old.group_id === me.group_id && old.tag !== r.tag);
  });
  if (!fresh.length) return json({ accepted: 0, refused });
  const added = fresh.filter((r) => !stored.has(r.pid)).length;
  if (added) {
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM parent WHERE group_id = ?').bind(me.group_id).first('n');
    if (Number(n) + added > PARENT_MAX_ROWS) throw new HttpError(507, 'group_full');
  }
  const budget = deviceRowsLeft(me.id, now);
  if (fresh.length > budget.left) throw new HttpError(429, 'rate_limited', budget.retryAfter);

  // The conflict guard repeats the ownership and content checks, so a racing upload still cannot take another
  // group's row, and an identical one still writes nothing.
  const guard = ` ON CONFLICT (pid) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, tag = excluded.tag
     WHERE parent.group_id = excluded.group_id AND parent.tag IS NOT excluded.tag`;
  const per = 29; // 2 shared + 3 per row = 89 parameters
  const stmts = [];
  for (let i = 0; i < fresh.length; i += per) {
    const part = fresh.slice(i, i + per);
    const args = [me.group_id, now];
    const values = part.map((r, j) => {
      args.push(r.pid, r.data, r.tag);
      return `(?${3 + j * 3}, ?1, ?${4 + j * 3}, ?2, ?${5 + j * 3})`;
    });
    stmts.push(env.DB.prepare(`INSERT INTO parent (pid, group_id, data, updated_at, tag) VALUES ${values.join(', ')}${guard}`).bind(...args));
  }
  const out = await env.DB.batch(stmts);
  let accepted = 0;
  for (const o of out) accepted += o.meta.changes;
  chargeDeviceRows(me.id, accepted);
  return json({ accepted, refused });
}

/** GET /v1/parent/:pid: public, rate limited per IP. @param {Request} req @param {any} env @param {string} pid @param {number} now */
async function parentGetRoute(req, env, pid, now) {
  parentLimit(clientIp(req), now, num(env.PARENT_GET_PER_MINUTE, PARENT_GET_PER_MINUTE));
  const r = await env.DB.prepare('SELECT data, updated_at FROM parent WHERE pid = ?').bind(pid).first();
  if (!r) return json({ error: 'not_found' }, 404);
  return json({ data: r.data, updatedAt: r.updated_at });
}

/** @param {URL} url @param {any} env @param {Me} me */
async function pullRoute(url, env, me) {
  const sinceS = url.searchParams.get('since') ?? '0';
  const limitS = url.searchParams.get('limit') ?? String(MAX_PULL_ROWS);
  if (!/^\d{1,15}$/.test(sinceS) || !/^\d{1,4}$/.test(limitS)) throw bad();
  const since = Number(sinceS);
  const limit = Math.min(MAX_PULL_ROWS, Math.max(1, Number(limitS)));
  // Sizes first, so the page stops at MAX_PULL_BYTES of data without loading more than it returns.
  const { results: sizes } = await env.DB.prepare(
    'SELECT seq, LENGTH(data) AS size FROM records WHERE group_id = ? AND seq > ? ORDER BY seq LIMIT ?',
  )
    .bind(me.group_id, since, limit)
    .all();
  if (!sizes.length) return json({ rows: [], next: since, done: true, role: me.role });
  let total = 0;
  let n = 0;
  while (n < sizes.length && (n === 0 || total + sizes[n].size <= MAX_PULL_BYTES)) total += sizes[n++].size;
  const last = sizes[n - 1].seq;
  const { results } = await env.DB.prepare(
    'SELECT key, kind, updated_at, data, seq FROM records WHERE group_id = ? AND seq > ? AND seq <= ? ORDER BY seq',
  )
    .bind(me.group_id, since, last)
    .all();
  const rows = results.map((r) => ({ key: r.key, kind: r.kind, updatedAt: r.updated_at, data: r.data, seq: r.seq }));
  return json({ rows, next: last, done: n === sizes.length && sizes.length < limit, role: me.role });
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

    const par = /^\/v1\/parent\/([A-Za-z0-9_-]{22})$/.exec(path);
    if (method === 'GET' && (par || /^\/v1\/parent\/[^/]*$/.test(path))) {
      if (!par) return json({ error: 'not_found' }, 404);
      return await parentGetRoute(request, env, par[1], now);
    }

    const dev = /^\/v1\/devices\/([A-Za-z0-9_-]{1,64})$/.exec(path);
    const known =
      dev ||
      ['/v1/invites', '/v1/recovery', '/v1/devices', '/v1/groups/me', '/v1/push', '/v1/pull', '/v1/parent'].includes(path);
    if (!known) return json({ error: 'not_found' }, 404);

    const me = await auth(request, env, now);
    if (method === 'POST' && path === '/v1/invites') return await inviteRoute(request, env, me, now);
    if (method === 'POST' && path === '/v1/recovery') return await recoveryRoute(env, me);
    if (method === 'GET' && path === '/v1/devices') return await listDevices(env, me);
    if (method === 'DELETE' && path === '/v1/groups/me') return await deleteGroup(env, me, now);
    if (method === 'POST' && path === '/v1/push') return await pushRoute(request, env, me, now);
    if (method === 'PUT' && path === '/v1/parent') return await parentPutRoute(request, env, me, now);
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
  const drop = dropGroupStmts(env, where, [now - EMPTY_GROUP_TTL, now - IDLE_GROUP_TTL], now);
  const out = await env.DB.batch([
    ...drop,
    env.DB.prepare('DELETE FROM invites WHERE expires_at < ?').bind(now - DAY),
    env.DB.prepare('DELETE FROM rate WHERE until < ?').bind(now),
    env.DB.prepare('DELETE FROM devices WHERE removed = 2 AND last_seen < ?').bind(now - ORPHAN_DEVICE_TTL),
  ]);
  return { groups: out[drop.length - 1].meta.changes };
}
