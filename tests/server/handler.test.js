import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createD1, hasSqlite } from './d1-shim.js';
import { solvePow } from '../../js/core/pow.js';
import { sha256Hex } from '../../js/core/sync-crypto.js';

const skip = hasSqlite ? false : 'node:sqlite is not available in this Node version; server tests skipped';
const { handle, cleanup } = hasSqlite ? await import('../../server/src/handler.js') : /** @type {any} */ ({});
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
/** @param {any} env @param {string} method @param {string} path @param {{body?: any, token?: string, ip?: string, raw?: string}} [o] */
async function call(env, method, path, o = {}) {
  const headers = { 'CF-Connecting-IP': o.ip ?? '10.0.0.1' };
  if (o.token) headers.Authorization = `Bearer ${o.token}`;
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

async function join(env, group, secret, ip = `10.2.0.${++ipSeq % 250}`) {
  return call(env, 'POST', '/v1/join', { body: { group, secret, deviceName: 'جوال' }, ip });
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
  assert.deepEqual(pg3.json, { rows: [], next: 4, done: true });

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
