import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createD1, hasSqlite } from './d1-shim.js';
import { solvePow } from '../../js/core/pow.js';
import { sha256Hex } from '../../js/core/sync-crypto.js';

const skip = hasSqlite ? false : 'node:sqlite is not available in this Node version (it needs Node 22.13 or later); server tests skipped';
// node --test prints a skip reason only in its detailed report: say it where it is seen.
if (skip) console.warn(`\n*** ${skip} ***\n`);
const { handle, cleanup, ipKey } = hasSqlite ? await import('../../server/src/handler.js') : /** @type {any} */ ({});
const SCHEMA = readFileSync(new URL('../../server/schema.sql', import.meta.url), 'utf8');

const T0 = Date.UTC(2026, 11, 7, 3, 0, 0);
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

async function setup() {
  const DB = createD1();
  await DB.exec(SCHEMA);
  return { DB, SECRET: 'test-secret', POW_BITS: 4, NOW: T0 };
}

let ipSeq = 0;
/**
 * An authenticated call adds `caps=roles` to its query like a current client; `caps: null` sends none (a v1.4
 * client). `headers` adds request headers.
 * @param {any} env @param {string} method @param {string} path
 * @param {{body?: any, token?: string, ip?: string, raw?: string, caps?: string|null, headers?: Record<string, string>}} [o]
 */
async function call(env, method, path, o = {}) {
  const headers = { 'CF-Connecting-IP': o.ip ?? '10.0.0.1', ...(o.headers || {}) };
  if (o.token) headers.Authorization = `Bearer ${o.token}`;
  if (o.token && o.caps !== null) path += `${path.includes('?') ? '&' : '?'}caps=${encodeURIComponent(o.caps ?? 'roles')}`;
  let body;
  if (o.raw !== undefined) body = o.raw;
  else if (o.body !== undefined) body = JSON.stringify(o.body);
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await handle(new Request(`https://sync.test${path}`, { method, headers, body }), env);
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null };
}

async function createGroup(env, ip = `10.1.0.${++ipSeq % 250}`) {
  const ch = await call(env, 'GET', '/v1/challenge');
  const nonce = await solvePow(ch.json.challenge, ch.json.bits);
  const r = await call(env, 'POST', '/v1/groups', { body: { challenge: ch.json.challenge, nonce, deviceName: 'الرئيسي' }, ip });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
}

async function invite(env, token) {
  const r = await call(env, 'POST', '/v1/invites', { token });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
}

/** A join from a current client (`caps: ['roles']`); `caps: null` leaves them out (a v1.4 client). */
async function join(env, group, secret, ip = `10.2.0.${++ipSeq % 250}`, caps = ['roles']) {
  const body = { group, secret, deviceName: 'جوال' };
  if (caps !== null) body.caps = caps;
  return call(env, 'POST', '/v1/join', { body, ip });
}

async function member(env, g) {
  const inv = await invite(env, g.token);
  const r = await join(env, g.group, inv.secret);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
}

const row = (key, updatedAt, data = 'AAAA', kind = 'student') => ({ key, kind, updatedAt, data });

test('challenge, create with valid proof-of-work, bad nonce rejected', { skip }, async () => {
  const env = await setup();
  const ch = await call(env, 'GET', '/v1/challenge');
  assert.equal(ch.status, 200);
  assert.equal(ch.json.bits, 4);
  assert.match(ch.json.challenge, /^\d+\.[\w-]+\.[\w-]+$/);
  assert.equal(ch.headers.get('access-control-allow-origin'), '*');

  // find a nonce that fails
  let bad = 0;
  while (await (await import('../../js/core/pow.js')).checkPow(ch.json.challenge, String(bad), 4)) bad++;
  const r1 = await call(env, 'POST', '/v1/groups', { body: { challenge: ch.json.challenge, nonce: String(bad), deviceName: 'x' } });
  assert.equal(r1.status, 422);
  assert.deepEqual(r1.json, { error: 'bad_request' });

  const forged = ch.json.challenge.replace(/\.[\w-]+$/, '.AAAA');
  const nf = await solvePow(forged, 4);
  const r2 = await call(env, 'POST', '/v1/groups', { body: { challenge: forged, nonce: nf, deviceName: 'x' } });
  assert.equal(r2.status, 422);

  const nonce = await solvePow(ch.json.challenge, 4);
  const r3 = await call(env, 'POST', '/v1/groups', { body: { challenge: ch.json.challenge, nonce, deviceName: 'الرئيسي' } });
  assert.equal(r3.status, 200);
  for (const k of ['group', 'token', 'deviceId', 'recovery']) assert.equal(typeof r3.json[k], 'string', k);

  // the token is stored only as a hash
  const d = await env.DB.prepare('SELECT token_hash, role FROM devices WHERE id = ?').bind(r3.json.deviceId).first();
  assert.equal(d.token_hash, await sha256Hex(r3.json.token));
  assert.equal(d.role, 'main');

  // an expired challenge is refused
  env.NOW = T0 + 11 * MIN;
  const r4 = await call(env, 'POST', '/v1/groups', { body: { challenge: ch.json.challenge, nonce, deviceName: 'x' }, ip: '10.9.9.9' });
  assert.equal(r4.status, 422);
});

test('CORS preflight and unknown token', { skip }, async () => {
  const env = await setup();
  const res = await handle(new Request('https://sync.test/v1/push', { method: 'OPTIONS' }), env);
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.match(res.headers.get('access-control-allow-headers'), /Authorization/);
  assert.match(res.headers.get('access-control-allow-headers'), /Content-Type/);
  // Caps travel in the query: no custom header, so a client never fails the preflight of a Worker that predates them.
  assert.doesNotMatch(res.headers.get('access-control-allow-headers'), /X-Fajr/i);
  const r = await call(env, 'GET', '/v1/devices', { token: 'nope' });
  assert.equal(r.status, 401);
  assert.deepEqual(r.json, { error: 'unauthorized' });
  const r2 = await call(env, 'GET', '/v1/devices');
  assert.equal(r2.status, 401);
});

test('invites: member forbidden, single use, 10-minute expiry, unknown group, wrong secret', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const m = await member(env, g);
  assert.equal(m.role, 'member');
  const r = await call(env, 'POST', '/v1/invites', { token: m.token });
  assert.equal(r.status, 403);
  assert.deepEqual(r.json, { error: 'forbidden' });

  const inv = await invite(env, g.token);
  assert.equal(inv.expiresAt, T0 + 10 * MIN);
  assert.equal((await join(env, g.group, inv.secret)).status, 200);
  const again = await join(env, g.group, inv.secret);
  assert.equal(again.status, 410);
  assert.deepEqual(again.json, { error: 'invite_used' });

  const inv2 = await invite(env, g.token);
  env.NOW = T0 + 10 * MIN + 1;
  const late = await join(env, g.group, inv2.secret);
  assert.equal(late.status, 410);
  assert.deepEqual(late.json, { error: 'invite_expired' });

  assert.equal((await join(env, 'nosuchgroup', inv2.secret)).status, 404);
  const wrong = await join(env, g.group, 'AAAAAAAAAAAAAAAAAAAAAA');
  assert.equal(wrong.status, 401);
  const bad = await call(env, 'POST', '/v1/join', { body: { group: g.group }, ip: '10.3.3.3' });
  assert.equal(bad.status, 422);
});

test('join with recovery: role main, secret rotates, old one stops working; POST /v1/recovery rotates too', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const r = await join(env, g.group, g.recovery);
  assert.equal(r.status, 200);
  assert.equal(r.json.role, 'main');
  assert.equal(typeof r.json.recovery, 'string');
  assert.notEqual(r.json.recovery, g.recovery);
  assert.equal((await join(env, g.group, g.recovery)).status, 401);

  const m = await member(env, g);
  assert.equal((await call(env, 'POST', '/v1/recovery', { token: m.token })).status, 403);
  const rot = await call(env, 'POST', '/v1/recovery', { token: g.token });
  assert.equal(rot.status, 200);
  assert.equal((await join(env, g.group, r.json.recovery)).status, 401);
  const r2 = await join(env, g.group, rot.json.recovery);
  assert.equal(r2.status, 200);
  assert.equal(r2.json.role, 'main');
});

test('push and pull: newer wins, older/equal ignored, pages by seq resume from next', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const m = await member(env, g);

  const p1 = await call(env, 'POST', '/v1/push', { token: g.token, body: [row('a', 100, 'A1'), row('b', 100, 'B1'), row('c', 100, 'C1')] });
  assert.equal(p1.status, 200);
  assert.deepEqual(p1.json, { accepted: 3, seq: 3 });

  const p2 = await call(env, 'POST', '/v1/push', { token: m.token, body: [row('a', 101, 'A2'), row('b', 100, 'B2'), row('c', 99, 'C2')] });
  assert.deepEqual(p2.json, { accepted: 1, seq: 4 });

  const all = await call(env, 'GET', '/v1/pull?since=0', { token: m.token });
  assert.equal(all.status, 200);
  assert.equal(all.json.done, true);
  assert.deepEqual(all.json.rows.map((r) => [r.key, r.data, r.seq]), [['b', 'B1', 2], ['c', 'C1', 3], ['a', 'A2', 4]]);
  assert.deepEqual(all.json.rows[2], { key: 'a', kind: 'student', updatedAt: 101, data: 'A2', seq: 4 });
  assert.equal(all.json.next, 4);

  const pg1 = await call(env, 'GET', '/v1/pull?since=0&limit=2', { token: m.token });
  assert.deepEqual(pg1.json.rows.map((r) => r.key), ['b', 'c']);
  assert.equal(pg1.json.done, false);
  assert.equal(pg1.json.next, 3);
  const pg2 = await call(env, 'GET', `/v1/pull?since=${pg1.json.next}&limit=2`, { token: m.token });
  assert.deepEqual(pg2.json.rows.map((r) => r.key), ['a']);
  assert.equal(pg2.json.done, true);
  const pg3 = await call(env, 'GET', '/v1/pull?since=4', { token: m.token });
  assert.deepEqual(pg3.json, { rows: [], next: 4, done: true, role: 'member' });

  // duplicates in one batch: the newest is kept
  const p3 = await call(env, 'POST', '/v1/push', { token: g.token, body: [row('d', 5, 'D1'), row('d', 7, 'D3'), row('d', 6, 'D2')] });
  assert.deepEqual(p3.json, { accepted: 1, seq: 5 });

  // bytes are tracked
  const grp = await env.DB.prepare('SELECT bytes, has_data FROM groups WHERE id = ?').bind(g.group).first();
  assert.equal(grp.bytes, 'A2B1C1D3'.length);
  assert.equal(grp.has_data, 1);
});

test('push validation: member reset forbidden, sizes, kinds, batch size', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const m = await member(env, g);
  const rs = await call(env, 'POST', '/v1/push', { token: m.token, body: [row('a', 1), row('r', 1, 'AAAA', 'reset')] });
  assert.equal(rs.status, 403);
  assert.deepEqual(rs.json, { error: 'forbidden' });
  assert.equal((await call(env, 'GET', '/v1/pull?since=0', { token: m.token })).json.rows.length, 0, 'whole batch refused');
  assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, body: [row('r', 1, 'AAAA', 'reset')] })).status, 200);

  const big = await call(env, 'POST', '/v1/push', { token: g.token, body: [row('s', 1, 'A'.repeat(4097))] });
  assert.equal(big.status, 413);
  assert.deepEqual(big.json, { error: 'too_large' });
  assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, body: [row('p', 1, 'A'.repeat(64 * 1024), 'photo')] })).status, 200);
  assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, body: [row('p', 2, 'A'.repeat(64 * 1024 + 1), 'photo')] })).status, 413);
  // a setting carries the mosque logo: up to 512 KB sealed
  assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, body: [row('logo', 1, 'A'.repeat(300 * 1024), 'setting')] })).status, 200);
  assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, body: [row('logo', 2, 'A'.repeat(512 * 1024 + 1), 'setting')] })).status, 413);
  const many = Array.from({ length: 201 }, (_, i) => row(`k${i}`, 1));
  assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, body: many })).status, 413);
  assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, body: [row('x', 1, 'A', 'nope')] })).status, 422);
  assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, body: [row('x', -1)] })).status, 422);
  assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, raw: '{oops' })).status, 422);
  assert.equal((await call(env, 'GET', '/v1/pull?since=-1', { token: g.token })).status, 422);
});

test('group byte quota → 507 group_full', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  await env.DB.prepare('UPDATE groups SET bytes = ? WHERE id = ?').bind(50 * 1024 * 1024 - 2, g.group).run();
  const r = await call(env, 'POST', '/v1/push', { token: g.token, body: [row('a', 1, 'AAAA')] });
  assert.equal(r.status, 507);
  assert.deepEqual(r.json, { error: 'group_full' });
});

test('devices: list, remove → 403 removed, last main → 409, promote/demote', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const m = await member(env, g);
  const list = await call(env, 'GET', '/v1/devices', { token: m.token });
  assert.equal(list.status, 200);
  assert.equal(list.json.devices.length, 2);
  const me = list.json.devices.find((d) => d.me);
  assert.equal(me.id, m.deviceId);
  assert.deepEqual(Object.keys(me).sort(), ['id', 'joinedAt', 'lastSeen', 'me', 'name', 'role']);

  assert.equal((await call(env, 'DELETE', `/v1/devices/${g.deviceId}`, { token: m.token })).status, 403);

  // last main cannot demote or remove itself, or leave
  const dem = await call(env, 'PATCH', `/v1/devices/${g.deviceId}`, { token: g.token, body: { role: 'member' } });
  assert.equal(dem.status, 409);
  assert.deepEqual(dem.json, { error: 'last_main' });
  assert.equal((await call(env, 'DELETE', `/v1/devices/${g.deviceId}`, { token: g.token })).status, 409);
  assert.equal((await call(env, 'DELETE', '/v1/devices/me', { token: g.token })).status, 409);

  // promote member, then the first main can step down
  assert.equal((await call(env, 'PATCH', `/v1/devices/${m.deviceId}`, { token: g.token, body: { role: 'main' } })).status, 200);
  assert.equal((await call(env, 'PATCH', `/v1/devices/${g.deviceId}`, { token: g.token, body: { role: 'member' } })).status, 200);
  assert.equal((await call(env, 'POST', '/v1/invites', { token: g.token })).status, 403);
  assert.equal((await call(env, 'PATCH', `/v1/devices/${m.deviceId}`, { token: m.token, body: { role: 'boss' } })).status, 422);

  // remove the old main
  assert.equal((await call(env, 'DELETE', `/v1/devices/${g.deviceId}`, { token: m.token })).status, 200);
  const gone = await call(env, 'GET', '/v1/pull?since=0', { token: g.token });
  assert.equal(gone.status, 403);
  assert.deepEqual(gone.json, { error: 'removed' });
  assert.equal((await call(env, 'GET', '/v1/devices', { token: m.token })).json.devices.length, 1);

  // a member leaves
  const m2 = await member(env, { ...g, token: m.token });
  assert.equal((await call(env, 'DELETE', '/v1/devices/me', { token: m2.token })).status, 200);
  assert.equal((await call(env, 'GET', '/v1/devices', { token: m2.token })).status, 403);
});

test('20 devices max: the next join → 507 group_full', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  for (let i = 0; i < 19; i++) await member(env, g);
  const inv = await invite(env, g.token);
  const r = await join(env, g.group, inv.secret);
  assert.equal(r.status, 507);
  assert.deepEqual(r.json, { error: 'group_full' });
});

test('rate limits: 6th create per IP per day, 31st join per IP per hour → 429 with Retry-After', { skip }, async () => {
  const env = await setup();
  for (let i = 0; i < 5; i++) await createGroup(env, '10.7.7.7');
  const ch = await call(env, 'GET', '/v1/challenge');
  const nonce = await solvePow(ch.json.challenge, 4);
  const r = await call(env, 'POST', '/v1/groups', { body: { challenge: ch.json.challenge, nonce, deviceName: 'x' }, ip: '10.7.7.7' });
  assert.equal(r.status, 429);
  assert.deepEqual(r.json, { error: 'rate_limited' });
  assert.ok(Number(r.headers.get('retry-after')) > 0);
  assert.match(r.headers.get('access-control-expose-headers') ?? '', /Retry-After/);

  const g = await createGroup(env, '10.8.8.8');
  for (let i = 0; i < 30; i++) {
    assert.equal((await join(env, g.group, 'AAAAAAAAAAAAAAAAAAAAAA', '10.6.6.6')).status, 401);
  }
  assert.equal((await join(env, g.group, 'AAAAAAAAAAAAAAAAAAAAAA', '10.6.6.6')).status, 429);
  env.NOW = T0 + 61 * MIN;
  assert.equal((await join(env, g.group, 'AAAAAAAAAAAAAAAAAAAAAA', '10.6.6.6')).status, 401);
});

test('last_seen is written at most once an hour', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const seen = () => env.DB.prepare('SELECT last_seen FROM devices WHERE id = ?').bind(g.deviceId).first('last_seen');
  env.NOW = T0 + 30 * MIN;
  await call(env, 'GET', '/v1/devices', { token: g.token });
  assert.equal(await seen(), T0);
  env.NOW = T0 + 61 * MIN;
  await call(env, 'GET', '/v1/devices', { token: g.token });
  assert.equal(await seen(), T0 + 61 * MIN);
});

test('DELETE /v1/groups/me removes the group and its rows; others then get 404 no_group', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const m = await member(env, g);
  await invite(env, g.token);
  await call(env, 'POST', '/v1/push', { token: g.token, body: [row('a', 1), row('b', 1)] });
  assert.equal((await call(env, 'DELETE', '/v1/groups/me', { token: m.token })).status, 403);
  assert.equal((await call(env, 'DELETE', '/v1/groups/me', { token: g.token })).status, 200);
  const count = (t) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${t === 'groups' ? 'id' : 'group_id'} = ?`).bind(g.group).first('n');
  assert.equal(await count('groups'), 0);
  assert.equal(await count('records'), 0);
  assert.equal(await count('invites'), 0);
  const names = await env.DB.prepare("SELECT COUNT(*) AS n FROM devices WHERE group_id = ? AND name != ''").bind(g.group).first('n');
  assert.equal(names, 0);
  const r = await call(env, 'GET', '/v1/pull?since=0', { token: m.token });
  assert.equal(r.status, 404);
  assert.deepEqual(r.json, { error: 'no_group' });
});

test('cleanup: empty group > 7 days and untouched group > 18 months go, others stay', { skip }, async () => {
  const env = await setup();
  const empty = await createGroup(env);
  const fresh = await createGroup(env);
  const used = await createGroup(env);
  await call(env, 'POST', '/v1/push', { token: used.token, body: [row('a', 1)] });
  const stale = await createGroup(env);
  await call(env, 'POST', '/v1/push', { token: stale.token, body: [row('a', 1)] });
  await env.DB.prepare('UPDATE groups SET created_at = ?, updated_at = ? WHERE id = ?').bind(T0 - 600 * DAY, T0 - 550 * DAY, stale.group).run();
  await env.DB.prepare('UPDATE groups SET created_at = ?, updated_at = ? WHERE id = ?').bind(T0 - 8 * DAY, T0 - 8 * DAY, empty.group).run();
  await env.DB.prepare('UPDATE groups SET created_at = ?, updated_at = ? WHERE id = ?').bind(T0 - 6 * DAY, T0 - 6 * DAY, fresh.group).run();
  await env.DB.prepare('UPDATE groups SET created_at = ? WHERE id = ?').bind(T0 - 400 * DAY, used.group).run();
  await env.DB.prepare("INSERT INTO rate (k, n, until) VALUES ('old', 1, ?)").bind(T0 - 1).run();
  await env.DB.prepare('INSERT INTO invites (hash, group_id, expires_at, used) VALUES (?, ?, ?, 0)').bind('h', fresh.group, T0 - 2 * DAY).run();

  const out = await cleanup(env);
  assert.deepEqual(out, { groups: 2 });
  const ids = (await env.DB.prepare('SELECT id FROM groups ORDER BY id').all()).results.map((r) => r.id).sort();
  assert.deepEqual(ids, [fresh.group, used.group].sort());
  assert.equal(await env.DB.prepare('SELECT COUNT(*) AS n FROM records WHERE group_id = ?').bind(stale.group).first('n'), 0);
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS n FROM rate WHERE k = 'old'").first('n'), 0);
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS n FROM invites WHERE hash = 'h'").first('n'), 0);
  assert.equal((await call(env, 'GET', '/v1/devices', { token: stale.token })).status, 404);
});

// ---- Fix round 1: abuse resistance ----

const b64 = (n) => 'A'.repeat(n);

test('1. a solved challenge creates one group only; IPv6 counters are keyed by /64', { skip }, async () => {
  const env = await setup();
  const ch = await call(env, 'GET', '/v1/challenge');
  const nonce = await solvePow(ch.json.challenge, 4);
  const body = { challenge: ch.json.challenge, nonce, deviceName: 'x' };
  assert.equal((await call(env, 'POST', '/v1/groups', { body, ip: '10.4.0.1' })).status, 200);
  const again = await call(env, 'POST', '/v1/groups', { body, ip: '10.4.0.2' });
  assert.equal(again.status, 422);
  assert.deepEqual(again.json, { error: 'bad_request' });

  assert.equal(ipKey('2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64');
  assert.equal(ipKey('2001:DB8:1:2:ffff:ffff:ffff:ffff'), '2001:db8:1:2::/64');
  assert.equal(ipKey('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(ipKey('::ffff:1.2.3.4'), '1.2.3.4');
  assert.equal(ipKey('1.2.3.4'), '1.2.3.4');
  for (let i = 0; i < 5; i++) await createGroup(env, `2001:db8:5:6::${i + 1}`);
  const ch2 = await call(env, 'GET', '/v1/challenge');
  const n2 = await solvePow(ch2.json.challenge, 4);
  const r = await call(env, 'POST', '/v1/groups', { body: { challenge: ch2.json.challenge, nonce: n2, deviceName: 'x' }, ip: '2001:db8:5:6:dead:beef::9' });
  assert.equal(r.status, 429);

  // cleanup purges the claimed challenge once it has expired
  env.NOW = T0 + 11 * MIN;
  await cleanup(env);
  assert.equal(await env.DB.prepare("SELECT COUNT(*) AS n FROM rate WHERE k LIKE 'ch:%'").first('n'), 0);
});

test('2. wrong secrets cannot block real joins or recovery of a group', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  for (let i = 0; i < 60; i++) {
    assert.equal((await join(env, g.group, 'AAAAAAAAAAAAAAAAAAAAAA', `10.20.${i}.1`)).status, 401);
  }
  assert.equal((await join(env, g.group, 'AAAAAAAAAAAAAAAAAAAAAA', '10.21.0.1')).status, 429, 'failed guesses are limited per group');
  const inv = await invite(env, g.token);
  assert.equal((await join(env, g.group, inv.secret, '10.22.0.1')).status, 200);
  const rec = await join(env, g.group, g.recovery, '10.22.0.2');
  assert.equal(rec.status, 200);
  assert.equal(rec.json.role, 'main');
});

test('3. record cap per group → 507; rows-written budget per device → 429', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  await call(env, 'POST', '/v1/push', { token: g.token, body: [row('a', 1)] });
  await env.DB.prepare('UPDATE groups SET nrecords = ? WHERE id = ?').bind(19_999, g.group).run();
  const full = await call(env, 'POST', '/v1/push', { token: g.token, body: [row('b', 1), row('c', 1)] });
  assert.equal(full.status, 507);
  assert.deepEqual(full.json, { error: 'group_full' });
  assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, body: [row('a', 2), row('b', 1)] })).status, 200, 'updates and one new key fit');
  assert.equal(await env.DB.prepare('SELECT nrecords FROM groups WHERE id = ?').bind(g.group).first('nrecords'), 20_000);

  const env2 = await setup();
  const h = await createGroup(env2);
  for (let b = 0; b < 25; b++) {
    const rows = Array.from({ length: 200 }, (_, i) => row(`r${b}_${i}`, 1));
    assert.equal((await call(env2, 'POST', '/v1/push', { token: h.token, body: rows })).status, 200);
  }
  const over = await call(env2, 'POST', '/v1/push', { token: h.token, body: [row('one-more', 1)] });
  assert.equal(over.status, 429);
  assert.ok(Number(over.headers.get('retry-after')) > 0);
  env2.NOW = T0 + 61 * MIN;
  assert.equal((await call(env2, 'POST', '/v1/push', { token: h.token, body: [row('one-more', 1)] })).status, 200);
});

test('4. pull pages stop at ~2 MB of data; push bodies over 3 MB → 413', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  // 40 photos × 64 KB = 2.5 MB: the first page holds 32 (2 MB), the second the rest
  for (let b = 0; b < 2; b++) {
    const rows = Array.from({ length: 20 }, (_, i) => row(`p${b}_${i}`, 1, b64(64 * 1024), 'photo'));
    assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, body: rows })).status, 200);
  }
  const p1 = await call(env, 'GET', '/v1/pull?since=0', { token: g.token });
  assert.equal(p1.json.rows.length, 32);
  assert.equal(p1.json.done, false);
  assert.equal(p1.json.next, 32);
  const p2 = await call(env, 'GET', `/v1/pull?since=${p1.json.next}`, { token: g.token });
  assert.equal(p2.json.rows.length, 8);
  assert.equal(p2.json.done, true);

  const rows = Array.from({ length: 30 }, (_, i) => row(`d${i}`, 1, b64(110 * 1024), 'day'));
  const big = await call(env, 'POST', '/v1/push', { token: g.token, body: rows });
  assert.equal(big.status, 413);
  assert.deepEqual(big.json, { error: 'too_large' });
});

test('4b. a day row may carry up to 512 KB of data; one byte more → 413', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const ok = await call(env, 'POST', '/v1/push', { token: g.token, body: [row('day1', 1, b64(512 * 1024), 'day')] });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.accepted, 1);
  const big = await call(env, 'POST', '/v1/push', { token: g.token, body: [row('day2', 1, b64(512 * 1024 + 4), 'day')] });
  assert.equal(big.status, 413);
  assert.deepEqual(big.json, { error: 'too_large' });
});

test('5. a 200-row push stays under the D1 per-invocation query limit', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  env.NOW = T0 + 2 * 60 * MIN; // also pay for the hourly last_seen write
  let count = 0;
  const real = env.DB;
  env.DB = { ...real, prepare: (sql) => (count++, real.prepare(sql)), batch: (s) => real.batch(s) };
  const rows = Array.from({ length: 200 }, (_, i) => row(`k${i}`, 1));
  const r = await call(env, 'POST', '/v1/push', { token: g.token, body: rows });
  assert.deepEqual(r.json, { accepted: 200, seq: 200 });
  assert.ok(count <= 40, `statements: ${count}`);
  count = 0;
  const r2 = await call(env, 'POST', '/v1/push', { token: g.token, body: rows.map((x) => ({ ...x, updatedAt: 2 })) });
  assert.deepEqual(r2.json, { accepted: 200, seq: 400 });
  assert.ok(count <= 40, `statements: ${count}`);
  const pull = await call(env, 'GET', '/v1/pull?since=200', { token: g.token });
  assert.equal(pull.json.rows.length, 200);
  assert.deepEqual(pull.json.rows.map((x) => x.seq), Array.from({ length: 200 }, (_, i) => 201 + i));
});

test('6. a newer row with another kind does not replace the stored one', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  await call(env, 'POST', '/v1/push', { token: g.token, body: [row('a', 1, 'AAAA', 'student')] });
  const r = await call(env, 'POST', '/v1/push', { token: g.token, body: [row('a', 5, 'BBBB', 'photo')] });
  assert.deepEqual(r.json, { accepted: 0, seq: 1 });
  const p = await call(env, 'GET', '/v1/pull?since=0', { token: g.token });
  assert.deepEqual(p.json.rows.map((x) => [x.kind, x.data]), [['student', 'AAAA']]);
});

test('7. updatedAt more than a year ahead → 422', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, body: [row('a', T0 + 366 * DAY)] })).status, 422);
  assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, body: [row('a', T0 + 300 * DAY)] })).status, 200);
});

test('8. data must be base64', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  for (const data of ['not base64!', 'AA==A', 'AB-_', '<script>']) {
    assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, body: [row('a', 1, data)] })).status, 422, data);
  }
  assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, body: [row('a', 1, 'ab+/AA==')] })).status, 200);
});

test('9/10. device cap is enforced in the insert; recovery joins are exempt', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  for (let i = 0; i < 19; i++) await member(env, g);
  const inv = await invite(env, g.token);
  assert.equal((await join(env, g.group, inv.secret)).status, 507);
  assert.equal(await env.DB.prepare('SELECT used FROM invites WHERE hash = ?').bind(await sha256Hex(inv.secret)).first('used'), 0, 'invite not burned');
  const rec = await join(env, g.group, g.recovery);
  assert.equal(rec.status, 200);
  assert.equal(rec.json.role, 'main');
});

test('11. control and bidi override characters are stripped from device names', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const inv = await invite(env, g.token);
  const r = await call(env, 'POST', '/v1/join', { body: { group: g.group, secret: inv.secret, deviceName: '‮جوال\u0007 أبي\nمحمد⁦' }, ip: '10.30.0.1' });
  assert.equal(r.status, 200);
  const list = await call(env, 'GET', '/v1/devices', { token: r.json.token });
  assert.equal(list.json.devices.find((d) => d.me).name, 'جوال أبيمحمد');
  const empty = await call(env, 'POST', '/v1/join', { body: { group: g.group, secret: inv.secret, deviceName: '‮\u0000' }, ip: '10.30.0.2' });
  assert.equal(empty.status, 422);
});

test('the client batches by the same per-kind caps as the server', async () => {
  const client = await import('../../js/data/sync-api.js');
  const server = await import('../../server/src/handler.js');
  assert.deepEqual({ ...client.MAX_DATA }, server.MAX_DATA);
  assert.equal(client.MAX_BODY, server.MAX_BODY);
  assert.equal(client.MAX_PUSH_ROWS, server.MAX_PUSH_ROWS);
});

async function scanner(env, g) {
  const inv = await call(env, 'POST', '/v1/invites', { token: g.token, body: { role: 'scanner' } });
  assert.equal(inv.status, 200, JSON.stringify(inv.json));
  const r = await join(env, g.group, inv.json.secret);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
}

test('roles: invite role is stored and given on join; default and unknown handling', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const s = await scanner(env, g);
  assert.equal(s.role, 'scanner');
  assert.equal((await member(env, g)).role, 'member');
  const none = await call(env, 'POST', '/v1/invites', { token: g.token, body: {} });
  assert.equal(none.status, 200);
  assert.equal(none.json.role, 'member', 'the invite says the role it gives');
  assert.equal((await join(env, g.group, none.json.secret)).json.role, 'member');
  const sc = await call(env, 'POST', '/v1/invites', { token: g.token, body: { role: 'scanner' } });
  assert.equal(sc.json.role, 'scanner');
  const mem = await call(env, 'POST', '/v1/invites', { token: g.token, body: { role: 'member' } });
  assert.equal(mem.json.role, 'member');
  assert.equal((await join(env, g.group, mem.json.secret)).json.role, 'member');
  for (const role of ['main', 'boss', 5]) {
    const r = await call(env, 'POST', '/v1/invites', { token: g.token, body: { role } });
    assert.equal(r.status, 422, String(role));
  }
});

test('roles: scanner may push day rows only; reset and other kinds give 403', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const s = await scanner(env, g);
  const ok = await call(env, 'POST', '/v1/push', { token: s.token, body: [row('d1', 100, 'AAAA', 'day')] });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.accepted, 1);
  for (const kind of ['student', 'photo', 'setting']) {
    const r = await call(env, 'POST', '/v1/push', { token: s.token, body: [row('x' + kind, 100, 'AAAA', kind)] });
    assert.equal(r.status, 403, kind);
    assert.deepEqual(r.json, { error: 'forbidden_kind' });
  }
  const rs = await call(env, 'POST', '/v1/push', { token: s.token, body: [row('r1', 100, 'AAAA', 'reset')] });
  assert.equal(rs.status, 403);
  // A mixed batch is refused whole.
  const mixed = await call(env, 'POST', '/v1/push', { token: s.token, body: [row('d2', 100, 'AAAA', 'day'), row('s2', 100)] });
  assert.equal(mixed.status, 403);
  const pulled = await call(env, 'GET', '/v1/pull?since=0', { token: g.token });
  assert.deepEqual(pulled.json.rows.map((r) => r.key), ['d1']);
  // A member keeps pushing every kind.
  const m = await member(env, g);
  assert.equal((await call(env, 'POST', '/v1/push', { token: m.token, body: [row('s3', 100)] })).status, 200);
});

test('roles: PATCH accepts scanner, keeps the last-main guard, pull carries the caller role', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const m = await member(env, g);
  assert.equal((await call(env, 'PATCH', `/v1/devices/${m.deviceId}`, { token: g.token, body: { role: 'scanner' } })).status, 200);
  const p = await call(env, 'GET', '/v1/pull?since=0', { token: m.token });
  assert.equal(p.json.role, 'scanner');
  assert.equal((await call(env, 'GET', '/v1/pull?since=0', { token: g.token })).json.role, 'main');
  // Scanners cannot manage devices.
  assert.equal((await call(env, 'PATCH', `/v1/devices/${g.deviceId}`, { token: m.token, body: { role: 'scanner' } })).status, 403);
  // The last main cannot be turned into a scanner.
  const last = await call(env, 'PATCH', `/v1/devices/${g.deviceId}`, { token: g.token, body: { role: 'scanner' } });
  assert.notEqual(last.status, 200);
  assert.equal((await call(env, 'GET', '/v1/pull?since=0', { token: g.token })).json.role, 'main');
  // With a second main it is allowed.
  assert.equal((await call(env, 'PATCH', `/v1/devices/${m.deviceId}`, { token: g.token, body: { role: 'main' } })).status, 200);
  assert.equal((await call(env, 'PATCH', `/v1/devices/${g.deviceId}`, { token: g.token, body: { role: 'scanner' } })).status, 200);
  // Rows from pull with data also carry role.
  await call(env, 'POST', '/v1/push', { token: m.token, body: [row('a', 100)] });
  assert.equal((await call(env, 'GET', '/v1/pull?since=0', { token: g.token })).json.role, 'scanner');
});

test('roles: empty invite body (even with a JSON content type) is a member invite', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const res = await handle(
    new Request('https://sync.test/v1/invites', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '10.0.0.1', Authorization: `Bearer ${g.token}`, 'Content-Type': 'application/json' },
    }),
    env,
  );
  assert.equal(res.status, 200);
  const inv = await res.json();
  assert.equal((await join(env, g.group, inv.secret)).json.role, 'member');
});

test('roles: scanner cannot invite or rotate recovery; last main cannot be demoted; scanner reset is 403', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const s = await scanner(env, g);
  assert.equal((await call(env, 'POST', '/v1/invites', { token: s.token })).status, 403);
  assert.equal((await call(env, 'POST', '/v1/recovery', { token: s.token })).status, 403);
  assert.equal((await call(env, 'POST', '/v1/push', { token: s.token, body: [row('r', 100, 'AAAA', 'reset')] })).status, 403);
  // g is the only main: demoting it is refused.
  for (const role of ['member', 'scanner']) {
    const r = await call(env, 'PATCH', `/v1/devices/${g.deviceId}`, { token: g.token, body: { role } });
    assert.equal(r.status, 409);
    assert.deepEqual(r.json, { error: 'last_main' });
  }
  // Two mains: demoting one is fine, then the remaining one is the last.
  const m = await member(env, g);
  await call(env, 'PATCH', `/v1/devices/${m.deviceId}`, { token: g.token, body: { role: 'main' } });
  assert.equal((await call(env, 'PATCH', `/v1/devices/${m.deviceId}`, { token: g.token, body: { role: 'scanner' } })).status, 200);
  assert.equal((await call(env, 'PATCH', `/v1/devices/${g.deviceId}`, { token: g.token, body: { role: 'member' } })).status, 409);
});

const capsOf = async (env, id) => (await env.DB.prepare('SELECT caps FROM devices WHERE id = ?').bind(id).first()).caps;

test('caps: a scanner invite needs the roles capability at join; the invite is not burned by an old client', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const inv = await call(env, 'POST', '/v1/invites', { token: g.token, body: { role: 'scanner' } });
  for (const caps of [null, [], ['other'], 'roles']) {
    const old = await join(env, g.group, inv.json.secret, undefined, caps);
    assert.equal(old.status, 409, JSON.stringify(caps));
    assert.deepEqual(old.json, { error: 'update_required' });
  }
  const ok = await join(env, g.group, inv.json.secret);
  assert.equal(ok.status, 200, 'the same invite still works');
  assert.equal(ok.json.role, 'scanner');
  assert.equal(await capsOf(env, ok.json.deviceId), 'roles');
  // A member invite does not need it; the caps are stored as sent.
  const mi = await invite(env, g.token);
  const m = await join(env, g.group, mi.secret, undefined, null);
  assert.equal(m.status, 200);
  assert.equal(m.json.role, 'member');
  assert.equal(await capsOf(env, m.json.deviceId), '');
});

test('caps: PATCH to scanner needs the target to have said roles; caps follow the query, written only on change', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const mi = await invite(env, g.token);
  const m = (await join(env, g.group, mi.secret, undefined, null)).json; // a v1.4 phone
  const toScanner = () => call(env, 'PATCH', `/v1/devices/${m.deviceId}`, { token: g.token, body: { role: 'scanner' } });
  let r = await toScanner();
  assert.equal(r.status, 409);
  assert.deepEqual(r.json, { error: 'update_required' });
  assert.equal((await call(env, 'GET', '/v1/pull?since=0', { token: m.token, caps: null })).json.role, 'member', 'unchanged');
  // Other roles are fine for it.
  assert.equal((await call(env, 'PATCH', `/v1/devices/${m.deviceId}`, { token: g.token, body: { role: 'main' } })).status, 200);
  assert.equal((await call(env, 'PATCH', `/v1/devices/${m.deviceId}`, { token: g.token, body: { role: 'member' } })).status, 200);
  // The phone updates and opens the app once: its caps are stored, then it can be made a scanner.
  const prepare = env.DB.prepare.bind(env.DB);
  let writes = 0;
  env.DB.prepare = (sql) => { if (/SET caps/.test(sql)) writes++; return prepare(sql); };
  await call(env, 'GET', '/v1/pull?since=0', { token: m.token });
  await call(env, 'GET', '/v1/pull?since=0', { token: m.token });
  await call(env, 'GET', '/v1/pull?since=0', { token: m.token, caps: 'roles, roles ,x' });
  assert.equal(writes, 2, 'written when they change only');
  // A header is not where caps are read: the request without the query param has none.
  await call(env, 'GET', '/v1/pull?since=0', { token: m.token, caps: null, headers: { 'X-Fajr-Caps': 'roles' } });
  assert.equal(await capsOf(env, m.deviceId), '');
  await call(env, 'GET', '/v1/pull?since=0', { token: m.token });
  assert.equal(writes, 4);
  env.DB.prepare = prepare;
  assert.equal(await capsOf(env, m.deviceId), 'roles');
  r = await toScanner();
  assert.equal(r.status, 200);
  assert.equal((await call(env, 'GET', '/v1/pull?since=0', { token: m.token })).json.role, 'scanner');
  // An unknown device is still 422; the last main keeps its own refusal.
  assert.equal((await call(env, 'PATCH', '/v1/devices/nosuchdevice', { token: g.token, body: { role: 'scanner' } })).status, 422);
  const last = await call(env, 'PATCH', `/v1/devices/${g.deviceId}`, { token: g.token, body: { role: 'scanner' } });
  assert.deepEqual([last.status, last.json], [409, { error: 'last_main' }]);
});

// ---- v1.6.0 parent snapshots ----

const pidOf = (n) => String(n).padStart(22, 'p').replace(/[^A-Za-z0-9_-]/g, 'q');
/** A content tag (the client's: 22 base64url chars); equal data gets an equal tag unless one is given. */
const tagOf = (data) => String(data).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 22).padEnd(22, 't');
const pitem = (n, data = 'AAAA', tag = tagOf(data)) => ({ pid: pidOf(n), data, tag });
/** A group that has pushed data (a group with none may not publish). */
async function dataGroup(env) {
  const g = await createGroup(env);
  await env.DB.prepare('UPDATE groups SET has_data = 1 WHERE id = ?').bind(g.group).run();
  return g;
}
const parentRow = (env, n) => env.DB.prepare('SELECT group_id, data, tag, updated_at FROM parent WHERE pid = ?').bind(pidOf(n)).first();

test('parent: PUT needs a device token; any role may publish; GET needs none', { skip }, async () => {
  const env = await setup();
  const g = await dataGroup(env);
  const m = await member(env, g);
  const body = { items: [pitem(1)] };
  assert.equal((await call(env, 'PUT', '/v1/parent', { body })).status, 401);
  assert.equal((await call(env, 'PUT', '/v1/parent', { body, token: 'nope' })).status, 401);
  const r = await call(env, 'PUT', '/v1/parent', { body, token: m.token });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { accepted: 1, refused: [] });
  const sc = await join(env, g.group, (await call(env, 'POST', '/v1/invites', { token: g.token, body: { role: 'scanner' } })).json.secret);
  assert.equal(sc.status, 200);
  assert.equal((await call(env, 'PUT', '/v1/parent', { body: { items: [pitem(2)] }, token: sc.json.token })).status, 200);
  const got = await call(env, 'GET', `/v1/parent/${pidOf(1)}`, { ip: '10.7.7.7' });
  assert.equal(got.status, 200);
  assert.deepEqual(got.json, { data: 'AAAA', updatedAt: T0 });
  assert.equal(got.headers.get('cache-control'), 'no-store');
  assert.equal(got.headers.get('access-control-allow-origin'), '*');
});

test('parent: a group that never pushed data may not publish; its first push opens it', { skip }, async () => {
  const env = await setup();
  const g = await createGroup(env);
  const r = await call(env, 'PUT', '/v1/parent', { token: g.token, body: { items: [pitem(1)] } });
  assert.deepEqual([r.status, r.json], [409, { error: 'no_data' }]);
  assert.equal(await env.DB.prepare('SELECT COUNT(*) AS n FROM parent').first('n'), 0);
  assert.equal((await call(env, 'POST', '/v1/push', { token: g.token, body: { rows: [row('s1', 10)] } })).status, 200);
  assert.equal((await call(env, 'PUT', '/v1/parent', { token: g.token, body: { items: [pitem(1)] } })).status, 200);
});

test('parent: validation and the 100-item cap', { skip }, async () => {
  const env = await setup();
  const g = await dataGroup(env);
  const put = (items) => call(env, 'PUT', '/v1/parent', { token: g.token, body: { items } });
  assert.equal((await put(Array.from({ length: 101 }, (_, i) => pitem(i)))).status, 422);
  assert.equal((await put(Array.from({ length: 100 }, (_, i) => pitem(i)))).json.accepted, 100);
  assert.equal((await call(env, 'PUT', '/v1/parent', { token: g.token, body: [] })).status, 422);
  const tag = tagOf('x');
  assert.equal((await put([{ pid: 'short', data: 'x', tag }])).status, 422);
  assert.equal((await put([{ pid: pidOf(1) + '!', data: 'x', tag }])).status, 422);
  assert.equal((await put([{ pid: pidOf(1), data: 5, tag }])).status, 422);
  assert.equal((await put([{ pid: pidOf(1), data: '', tag }])).status, 422);
  assert.equal((await put([{ pid: pidOf(1), data: 'x'.repeat(20001), tag }])).status, 422);
  assert.equal((await put([{ pid: pidOf(1), data: 'x'.repeat(20000), tag }])).status, 200);
  assert.equal((await put([{ pid: pidOf(1), data: 'y' }])).status, 422, 'no tag');
  assert.equal((await put([{ pid: pidOf(1), data: 'y', tag: 'short' }])).status, 422);
  assert.equal((await put([{ pid: pidOf(1), data: 'y', tag: tag.slice(1) + '!' }])).status, 422);
  // A client's updatedAt is ignored, whatever it says.
  assert.equal((await put([{ pid: pidOf(2), data: 'y', tag: tagOf('y'), updatedAt: 'later' }])).status, 200);
});

test('parent: the server stamps the time; a far-future client clock cannot lock others out', { skip }, async () => {
  const env = await setup();
  const g = await dataGroup(env);
  const m = await member(env, g);
  const get = async () => (await call(env, 'GET', `/v1/parent/${pidOf(1)}`)).json;
  const r = await call(env, 'PUT', '/v1/parent', { token: g.token, body: { items: [{ ...pitem(1, 'one'), updatedAt: T0 + 300 * DAY }] } });
  assert.equal(r.json.accepted, 1);
  assert.deepEqual(await get(), { data: 'one', updatedAt: T0 });
  env.NOW = T0 + MIN;
  const r2 = await call(env, 'PUT', '/v1/parent', { token: m.token, body: { items: [{ ...pitem(1, 'two'), updatedAt: 5 }] } });
  assert.equal(r2.json.accepted, 1, 'a later upload replaces it, whatever the clocks said');
  assert.deepEqual(await get(), { data: 'two', updatedAt: T0 + MIN });
  // a duplicate pid in one call keeps the last
  env.NOW = T0 + 2 * MIN;
  assert.equal((await call(env, 'PUT', '/v1/parent', { token: g.token, body: { items: [pitem(1, 'a'), pitem(1, 'b')] } })).json.accepted, 1);
  assert.deepEqual(await get(), { data: 'b', updatedAt: T0 + 2 * MIN });
});

test('parent: an upload with the stored tag writes nothing (two supervisors, one write)', { skip }, async () => {
  const env = await setup();
  const g = await dataGroup(env);
  const m = await member(env, g);
  // Same content from two devices: different ciphertexts (random IVs), the same tag.
  const tag = tagOf('content');
  assert.equal((await call(env, 'PUT', '/v1/parent', { token: g.token, body: { items: [pitem(1, 'cipherA', tag)] } })).json.accepted, 1);
  env.NOW = T0 + MIN;
  const r = await call(env, 'PUT', '/v1/parent', { token: m.token, body: { items: [pitem(1, 'cipherB', tag), pitem(2, 'new')] } });
  assert.deepEqual([r.status, r.json], [200, { accepted: 1, refused: [] }], 'only the new pid is written');
  assert.deepEqual(await parentRow(env, 1), { group_id: g.group, data: 'cipherA', tag, updated_at: T0 });
  // The conflict guard itself: an upload racing a write of the same tag (the pre-read saw no row) changes no row.
  const real = env.DB;
  env.DB = { ...real, prepare: (sql) => {
    const st = real.prepare(sql);
    return /^SELECT pid, group_id/.test(sql) ? { bind: () => ({ all: async () => ({ results: [] }) }) } : st;
  }, batch: (s) => real.batch(s) };
  const raced = await call(env, 'PUT', '/v1/parent', { token: m.token, body: { items: [pitem(1, 'cipherC', tag)] } });
  env.DB = real;
  assert.deepEqual([raced.status, raced.json.accepted], [200, 0], 'sqlite reports no change');
  assert.deepEqual(await parentRow(env, 1), { group_id: g.group, data: 'cipherA', tag, updated_at: T0 });
  // A different tag replaces it.
  assert.equal((await call(env, 'PUT', '/v1/parent', { token: m.token, body: { items: [pitem(1, 'cipherD')] } })).json.accepted, 1);
  assert.equal((await parentRow(env, 1)).data, 'cipherD');
});

test('parent: another group\'s pid is refused and never overwritten', { skip }, async () => {
  const env = await setup();
  const a = await dataGroup(env);
  const b = await dataGroup(env);
  await call(env, 'PUT', '/v1/parent', { token: a.token, body: { items: [pitem(1, 'mine')] } });
  env.NOW = T0 + MIN;
  const r = await call(env, 'PUT', '/v1/parent', { token: b.token, body: { items: [pitem(1, 'theirs'), pitem(2, 'ok')] } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { accepted: 1, refused: [pidOf(1)] });
  assert.deepEqual((await call(env, 'GET', `/v1/parent/${pidOf(1)}`)).json, { data: 'mine', updatedAt: T0 });
  assert.equal((await parentRow(env, 1)).group_id, a.group);
  assert.deepEqual((await call(env, 'GET', `/v1/parent/${pidOf(2)}`)).json, { data: 'ok', updatedAt: T0 + MIN });
  // Even with the same tag, racing past the pre-read: the guard keeps ownership.
  const real = env.DB;
  env.DB = { ...real, prepare: (sql) => (/^SELECT pid, group_id/.test(sql) ? { bind: () => ({ all: async () => ({ results: [] }) }) } : real.prepare(sql)),
    batch: (s) => real.batch(s) };
  const raced = await call(env, 'PUT', '/v1/parent', { token: b.token, body: { items: [pitem(1, 'theirs2')] } });
  env.DB = real;
  assert.equal(raced.json.accepted, 0);
  assert.equal((await parentRow(env, 1)).data, 'mine');
});

test('parent: a group holds at most 5000 parent rows (507 group_full), updates still go', { skip }, async () => {
  const env = await setup();
  const g = await dataGroup(env);
  const other = await dataGroup(env);
  // 4998 rows of this group stored directly (and some of another group, which do not count).
  const ins = (gid, from, n) => {
    const vals = Array.from({ length: n }, (_, i) => `('${gid === g.group ? 'g' : 'o'}${String(from + i).padStart(21, '0')}', '${gid}', 'AAAA', 1, NULL)`);
    return env.DB.exec(`INSERT INTO parent (pid, group_id, data, updated_at, tag) VALUES ${vals.join(',')}`);
  };
  await ins(g.group, 0, 4998);
  await ins(other.group, 0, 50);
  const put = (items) => call(env, 'PUT', '/v1/parent', { token: g.token, body: { items } });
  const r1 = await put([pitem(1), pitem(2), pitem(3)]);
  assert.deepEqual([r1.status, r1.json], [507, { error: 'group_full' }], 'three new rows would pass 5000');
  assert.equal((await put([pitem(1), pitem(2)])).json.accepted, 2, 'up to 5000');
  assert.deepEqual((await put([pitem(3)])).json, { error: 'group_full' });
  assert.equal((await put([pitem(1, 'changed')])).json.accepted, 1, 'a stored pid still updates');
  assert.equal(await env.DB.prepare('SELECT COUNT(*) AS n FROM parent WHERE group_id = ?').bind(g.group).first('n'), 5000);
  assert.equal((await call(env, 'PUT', '/v1/parent', { token: other.token, body: { items: [pitem(9)] } })).status, 200, 'other groups unaffected');
});

test('parent: GET 404 for unknown or malformed pid, no-store and CORS on it too', { skip }, async () => {
  const env = await setup();
  for (const p of [pidOf(9), 'x', 'a'.repeat(23)]) {
    const r = await call(env, 'GET', `/v1/parent/${p}`);
    assert.equal(r.status, 404, p);
    assert.deepEqual(r.json, { error: 'not_found' });
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
  }
});

test('parent: GET is rate limited per IP in memory, with Retry-After; no D1 write', { skip }, async () => {
  const env = await setup();
  const ip = '10.55.0.1';
  for (let i = 0; i < 60; i++) assert.equal((await call(env, 'GET', `/v1/parent/${pidOf(9)}`, { ip })).status, 404);
  const r = await call(env, 'GET', `/v1/parent/${pidOf(9)}`, { ip });
  assert.equal(r.status, 429);
  assert.deepEqual(r.json, { error: 'rate_limited' });
  assert.ok(Number(r.headers.get('retry-after')) >= 1);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal((await call(env, 'GET', `/v1/parent/${pidOf(9)}`, { ip: '10.55.0.2' })).status, 404);
  assert.equal(await env.DB.prepare('SELECT COUNT(*) AS n FROM rate').first('n'), 0);
  env.NOW = T0 + 61_000;
  assert.equal((await call(env, 'GET', `/v1/parent/${pidOf(9)}`, { ip })).status, 404);
});

test('parent: PUT counts against the rows-written budget', { skip }, async () => {
  const env = await setup();
  const g = await dataGroup(env);
  let v = 0;
  const batch = () => { v++; return Array.from({ length: 100 }, (_, i) => pitem(i, `v${v}`)); };
  for (let i = 0; i < 50; i++) assert.equal((await call(env, 'PUT', '/v1/parent', { token: g.token, body: { items: batch() } })).status, 200);
  const r = await call(env, 'PUT', '/v1/parent', { token: g.token, body: { items: batch() } });
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get('retry-after')) >= 1);
});

test('parent: group deletion and cleanup remove the parent rows', { skip }, async () => {
  const env = await setup();
  const g = await dataGroup(env);
  const keep = await dataGroup(env);
  await call(env, 'PUT', '/v1/parent', { token: g.token, body: { items: [pitem(1), pitem(2)] } });
  await call(env, 'PUT', '/v1/parent', { token: keep.token, body: { items: [pitem(3)] } });
  assert.equal((await call(env, 'DELETE', '/v1/groups/me', { token: g.token })).status, 200);
  assert.equal((await call(env, 'GET', `/v1/parent/${pidOf(1)}`)).status, 404);
  assert.equal(await env.DB.prepare('SELECT COUNT(*) AS n FROM parent').first('n'), 1);
  // idle group purge
  await env.DB.prepare('UPDATE groups SET created_at = ?, updated_at = ? WHERE id = ?').bind(T0 - 600 * DAY, T0 - 550 * DAY, keep.group).run();
  assert.deepEqual(await cleanup(env), { groups: 1 });
  assert.equal(await env.DB.prepare('SELECT COUNT(*) AS n FROM parent').first('n'), 0);
});

test('parent: the migration file creates the same table', { skip }, async () => {
  const DB = createD1();
  await DB.exec(readFileSync(new URL('../../server/migrations/0003_parent.sql', import.meta.url), 'utf8'));
  await DB.exec(readFileSync(new URL('../../server/migrations/0003_parent.sql', import.meta.url), 'utf8'));
  assert.equal(await DB.prepare('SELECT COUNT(*) AS n FROM parent').first('n'), 0);
  const cols = (db) => db.prepare('PRAGMA table_info(parent)').all().then((r) => r.results.map((c) => `${c.name} ${c.type} ${c.notnull}`));
  const S = createD1();
  await S.exec(SCHEMA);
  assert.deepEqual(await cols(DB), await cols(S));
  assert.ok((await cols(DB)).includes('tag TEXT 0'));
});
