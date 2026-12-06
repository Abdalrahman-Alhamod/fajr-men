import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameInStyle } from '../js/core/format.js';

test('nameInStyle: full, first + last, first only; compound parts kept whole', () => {
  assert.equal(nameInStyle('أحمد خالد الزهراني', 'full'), 'أحمد خالد الزهراني');
  assert.equal(nameInStyle('أحمد  خالد الزهراني'), 'أحمد خالد الزهراني');
  assert.equal(nameInStyle('أحمد خالد سعد الزهراني', 'short'), 'أحمد الزهراني');
  assert.equal(nameInStyle('أحمد خالد الزهراني', 'first'), 'أحمد');
  assert.equal(nameInStyle('عبد الرحمن سالم العمري', 'short'), 'عبد الرحمن العمري');
  assert.equal(nameInStyle('عبد الرحمن سالم العمري', 'first'), 'عبد الرحمن');
  assert.equal(nameInStyle('محمد بن سعود', 'short'), 'محمد بن سعود');
  assert.equal(nameInStyle('فهد محمد آل سعود', 'short'), 'فهد آل سعود');
  assert.equal(nameInStyle('يوسف', 'short'), 'يوسف');
  assert.equal(nameInStyle('', 'first'), '');
});
