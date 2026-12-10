import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsOf } from '../js/data/repo.js';

test('settingsOf drops the removed cardParentQr setting', () => {
  assert.equal('cardParentQr' in settingsOf({ key: 'main', cardParentQr: true }), false);
});
