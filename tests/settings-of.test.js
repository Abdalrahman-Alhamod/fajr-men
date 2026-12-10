import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsOf } from '../js/data/repo.js';

test('settingsOf drops the removed cardParentQr setting', () => {
  assert.equal('cardParentQr' in settingsOf({ key: 'main', cardParentQr: true }), false);
});

test('settingsOf: the 1.9 cardBackLink becomes the mosque page switch (none = off), and is dropped', () => {
  assert.equal(settingsOf({ key: 'main' }).cardBackMosque, true, 'default on');
  assert.equal(settingsOf({ key: 'main', cardBackLink: 'none' }).cardBackMosque, false);
  for (const v of ['', 'telegram', 'phone']) assert.equal(settingsOf({ key: 'main', cardBackLink: v }).cardBackMosque, true, v);
  assert.equal(settingsOf({ key: 'main', cardBackLink: 'none', cardBackMosque: true }).cardBackMosque, true, 'the new value wins');
  assert.equal(settingsOf({ key: 'main', cardBackMosque: false }).cardBackMosque, false);
  assert.equal('cardBackLink' in settingsOf({ key: 'main', cardBackLink: 'telegram' }), false);
});
