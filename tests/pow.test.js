import test from 'node:test';
import assert from 'node:assert/strict';
import { solvePow, checkPow } from '../js/core/pow.js';

test('solvePow with 8 bits verifies; wrong nonce rejected', async () => {
  const nonce = await solvePow('challenge-1', 8);
  assert.equal(await checkPow('challenge-1', nonce, 8), true);
  assert.equal(await checkPow('challenge-2', nonce, 16), false);
  assert.equal(await checkPow('challenge-1', 'definitely-wrong-nonce', 24), false);
});

test('solvePow honours an aborted signal', async () => {
  const c = new AbortController();
  c.abort();
  await assert.rejects(solvePow('x', 30, { signal: c.signal }), { message: 'aborted' });
});

test('solvePow rejects bad bits', async () => {
  for (const b of [-1, 33, 1.5, NaN, '8']) await assert.rejects(solvePow('x', b), { message: 'bad bits' });
});
