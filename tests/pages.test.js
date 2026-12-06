// js/core/pages.js: students per shared image (setting) and page bookkeeping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PER_IMAGE, cleanPerImage, isPerImage, paginate, pageCount, pageLabel, pageFileName } from '../js/core/pages.js';

test('PER_IMAGE: default 15, range 5–40', () => {
  assert.deepEqual({ ...PER_IMAGE }, { min: 5, max: 40, def: 15 });
});

test('cleanPerImage: default for missing/invalid, clamps and rounds', () => {
  for (const v of [undefined, null, '', 'abc', Number.NaN, Infinity, {}, [], true]) assert.equal(cleanPerImage(v), 15, String(v));
  assert.equal(cleanPerImage(1), 5);
  assert.equal(cleanPerImage(-3), 5);
  assert.equal(cleanPerImage(99), 40);
  assert.equal(cleanPerImage(12.6), 13);
  assert.equal(cleanPerImage('20'), 20);
  assert.equal(cleanPerImage(40), 40);
});

test('isPerImage: absent or a whole number in range', () => {
  for (const v of [undefined, null, 5, 15, 40]) assert.equal(isPerImage(v), true, String(v));
  for (const v of [4, 41, 10.5, '10', false, {}]) assert.equal(isPerImage(v), false, JSON.stringify(v));
});

test('paginate / pageCount: 1, 15, 16, 100, 300 students at 15 and 10 per image', () => {
  const expected = { 15: { 1: 1, 15: 1, 16: 2, 100: 7, 300: 20 }, 10: { 1: 1, 15: 2, 16: 2, 100: 10, 300: 30 } };
  for (const per of [15, 10]) {
    for (const n of [1, 15, 16, 100, 300]) {
      const list = Array.from({ length: n }, (_, i) => i);
      const pages = paginate(list, per);
      assert.equal(pages.length, expected[per][n], `${n} at ${per}`);
      assert.equal(pageCount(n, per), expected[per][n]);
      assert.deepEqual(pages.flat(), list, 'every item once, in order');
      assert.ok(pages.every((p) => p.length >= 1 && p.length <= per));
      assert.ok(pages.slice(0, -1).every((p) => p.length === per), 'only the last page is short');
    }
  }
  assert.deepEqual(paginate([], 15), []);
  assert.equal(pageCount(0, 15), 0);
  assert.deepEqual(paginate([1, 2, 3], 0), [[1], [2], [3]]); // never an endless loop
});

test('pageLabel and pageFileName', () => {
  assert.equal(pageLabel(0, 3), '١ من ٣');
  assert.equal(pageLabel(11, 20), '١٢ من ٢٠');
  assert.equal(pageFileName('تقرير-الفجر-2026-12-06.png', 0, 1), 'تقرير-الفجر-2026-12-06.png');
  assert.equal(pageFileName('تقرير-الفجر-2026-12-06.png', 1, 3), 'تقرير-الفجر-2026-12-06-2-من-3.png');
  assert.equal(pageFileName('a.png', 4, 20), 'a-05-من-20.png');
  assert.equal(pageFileName('noext', 0, 2), 'noext-1-من-2');
});
