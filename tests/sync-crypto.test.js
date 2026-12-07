import test from 'node:test';
import assert from 'node:assert/strict';
import { newDataKey, importKeys, recordKey, seal, open, sha256Hex, randomSecret, b64urlEncode, b64urlDecode } from '../js/core/sync-crypto.js';

test('seal/open round trip, including Arabic text', async () => {
  const k = await importKeys(newDataKey());
  const obj = { name: 'محمد', n: [1, 2] };
  assert.deepEqual(await open(k, await seal(k, obj)), obj);
});

test('open with another key throws decrypt', async () => {
  const a = await importKeys(newDataKey());
  const b = await importKeys(newDataKey());
  await assert.rejects(open(b, await seal(a, { x: 1 })), { message: 'decrypt' });
});

test('flipping one ciphertext byte throws', async () => {
  const k = await importKeys(newDataKey());
  const bytes = Uint8Array.from(atob(await seal(k, { x: 1 })), (c) => c.charCodeAt(0));
  bytes[bytes.length - 20] ^= 1;
  await assert.rejects(open(k, btoa(String.fromCharCode(...bytes))), { message: 'decrypt' });
  await assert.rejects(open(k, 'not base64 !!'), { message: 'decrypt' });
});

test('recordKey is stable per input and differs between kinds/ids/keys', async () => {
  const raw = newDataKey();
  const k = await importKeys(raw);
  const a = await recordKey(k, 'student', '1');
  assert.equal(a, await recordKey(await importKeys(raw), 'student', '1'));
  assert.notEqual(a, await recordKey(k, 'attendance', '1'));
  assert.notEqual(a, await recordKey(k, 'student', '2'));
  assert.notEqual(a, await recordKey(await importKeys(newDataKey()), 'student', '1'));
  assert.match(a, /^[A-Za-z0-9_-]+$/);
});

test('keys are non-extractable; helpers behave', async () => {
  const k = await importKeys(newDataKey());
  assert.equal(k.aes.extractable, false);
  assert.equal(k.hmac.extractable, false);
  assert.equal(newDataKey().length, 32);
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.notEqual(randomSecret(), randomSecret());
  assert.equal(b64urlDecode(randomSecret(16)).length, 16);
  const b = Uint8Array.from([251, 255, 0, 1]);
  assert.deepEqual(b64urlDecode(b64urlEncode(b)), b);
  assert.throws(() => b64urlDecode('a+b'));
});

test('importKeys requires exactly 32 bytes', async () => {
  await assert.rejects(importKeys(new Uint8Array(16)), { message: 'bad key' });
  await assert.rejects(importKeys(new Uint8Array(33)), { message: 'bad key' });
});
