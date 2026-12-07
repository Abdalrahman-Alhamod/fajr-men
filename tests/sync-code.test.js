import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeInvite, encodeRecovery, parseSyncCode, recoveryGroups } from '../js/core/sync-code.js';
import { newDataKey } from '../js/core/sync-crypto.js';
import { isSyncCodeText, parseStudentQr } from '../js/core/qr-payload.js';

const base = () => ({ server: 'https://sync.example.org', group: 'g1', secret: 'sec_ret-1', key: newDataKey() });

test('invite round trip', () => {
  const p = { ...base(), expiresAt: 1234567 };
  const code = encodeInvite(p);
  assert.ok(code.startsWith('FAJRSYNC1|I|'));
  assert.deepEqual(parseSyncCode(code), { type: 'invite', ...p });
});

test('recovery round trip, plain and grouped', () => {
  const p = base();
  const code = encodeRecovery(p);
  assert.ok(code.startsWith('FAJRSYNC1|R|'));
  assert.deepEqual(parseSyncCode(code), { type: 'recovery', ...p });
  const g = recoveryGroups(code);
  assert.match(g, /^[A-Za-z0-9+/]{4}(-[A-Za-z0-9+/]{1,4})+$/);
  assert.deepEqual(parseSyncCode(g), { type: 'recovery', ...p });
  assert.deepEqual(parseSyncCode(g.replace(/-/g, ' - ')), { type: 'recovery', ...p });
});

test('rejects malformed, wrong key length and unsafe servers', () => {
  assert.equal(parseSyncCode('FAJR1|ABCDEF|x'), null);
  assert.equal(parseSyncCode('FAJRSYNC1|I|!!'), null);
  assert.equal(parseSyncCode('FAJRSYNC1|X|e30'), null);
  assert.equal(parseSyncCode(42), null);
  assert.equal(parseSyncCode(encodeRecovery({ ...base(), server: 'http://evil.example' })), null);
  assert.equal(parseSyncCode(encodeRecovery({ ...base(), key: new Uint8Array(16) })), null);
  assert.equal(parseSyncCode(encodeRecovery({ ...base(), server: 'http://localhost:8787' }))?.server, 'http://localhost:8787');
  assert.equal(parseSyncCode(encodeRecovery({ ...base(), server: 'http://127.0.0.1:8787' }))?.server, 'http://127.0.0.1:8787');
  assert.equal(parseSyncCode(encodeRecovery({ ...base(), server: 'http://localhost.evil.com' })), null);
});

test('isSyncCodeText; student QR parser ignores sync codes', () => {
  const code = encodeInvite({ ...base(), expiresAt: 1 });
  assert.equal(isSyncCodeText(code), true);
  assert.equal(isSyncCodeText('  ' + code), true);
  assert.equal(isSyncCodeText('FAJR1|x|y'), false);
  assert.equal(isSyncCodeText(null), false);
  assert.equal(parseStudentQr(code), null);
});

test('parse tolerates line wraps in the full form; recoveryGroups only takes recovery codes', () => {
  const p = base();
  const code = encodeRecovery(p);
  const wrapped = code.slice(0, 20) + '\n  ' + code.slice(20, 40) + ' \r\n' + code.slice(40);
  assert.deepEqual(parseSyncCode(wrapped), { type: 'recovery', ...p });
  assert.throws(() => recoveryGroups(encodeInvite({ ...p, expiresAt: 1 })));
  assert.throws(() => recoveryGroups('hello'));
});
