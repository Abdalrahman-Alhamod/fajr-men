import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameKey, duplicateGroups, DUPLICATE_NAME } from '../js/core/names.js';

const st = (id, name, createdAt = 1, deleted = false) => ({ id, name, createdAt, deleted });

test('nameKey folds alef forms, spaces and taa marbuta', () => {
  assert.equal(nameKey('أحمد  علي'), nameKey('احمد علي'));
  assert.equal(nameKey('فاطمة'), nameKey('فاطمه'));
});

test('nameKey ignores tatweel and harakat', () => {
  assert.equal(nameKey('مُحَمَّد'), nameKey('محمد'));
  assert.equal(nameKey('محـــمد'), nameKey('محمد'));
});

test('DUPLICATE_NAME message', () => {
  assert.equal(DUPLICATE_NAME, 'يوجد طالب بهذا الاسم — اكتب الاسم الثلاثي');
});

test('duplicateGroups ignores tombstones and singletons', () => {
  const g = duplicateGroups([st('A', 'أحمد علي'), st('B', 'احمد علي', 2, true), st('C', 'سالم')]);
  assert.deepEqual(g, []);
});

test('duplicateGroups orders members by createdAt then id, groups by first name', () => {
  const a2 = st('B2', 'سالم خالد', 5);
  const a1 = st('B1', 'سالم خالد', 5);
  const a0 = st('Z9', 'سالم  خالد', 1);
  const b1 = st('C1', 'أحمد علي', 3);
  const b2 = st('C2', 'احمد علي', 4);
  const g = duplicateGroups([a2, b2, a1, b1, a0, st('D', 'منفرد')]);
  assert.deepEqual(g.map(x => x.map(s => s.id)), [['C1', 'C2'], ['Z9', 'B1', 'B2']]);
});
