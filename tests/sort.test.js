import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortStudents } from '../js/core/search.js';

const S = (id, name, extra = {}) => ({ id, name, createdAt: 0, updatedAt: 0, ...extra });
const ids = (l) => l.map((s) => s.id);
const list = [
  S('A', 'بلال', { createdAt: 10, updatedAt: 30 }),
  S('B', 'أحمد', { createdAt: 30, updatedAt: 10 }),
  S('C', 'زيد', { createdAt: 20, updatedAt: 20 }),
];

test('sortStudents: name is Arabic order and returns a new array', () => {
  const out = sortStudents(list, 'name', new Map());
  assert.deepEqual(ids(out), ['B', 'A', 'C']);
  assert.notEqual(out, list);
  assert.deepEqual(ids(list), ['A', 'B', 'C']);
});

test('sortStudents: unknown or missing order behaves as name', () => {
  assert.deepEqual(ids(sortStudents(list, 'bogus', new Map())), ['B', 'A', 'C']);
  assert.deepEqual(ids(sortStudents(list, undefined, undefined)), ['B', 'A', 'C']);
});

test('sortStudents: added is createdAt descending, edited is updatedAt descending', () => {
  assert.deepEqual(ids(sortStudents(list, 'added', new Map())), ['B', 'C', 'A']);
  assert.deepEqual(ids(sortStudents(list, 'edited', new Map())), ['A', 'C', 'B']);
});

test('sortStudents: ties break by name', () => {
  const l = [S('A', 'ياسر', { createdAt: 5, updatedAt: 5 }), S('B', 'أحمد', { createdAt: 5, updatedAt: 5 })];
  assert.deepEqual(ids(sortStudents(l, 'added', new Map())), ['B', 'A']);
  assert.deepEqual(ids(sortStudents(l, 'edited', new Map())), ['B', 'A']);
  assert.deepEqual(ids(sortStudents(l, 'most', new Map())), ['B', 'A']);
  assert.deepEqual(ids(sortStudents(l, 'least', new Map())), ['B', 'A']);
});

test('sortStudents: card stubs come last in edited', () => {
  const l = [S('A', 'أ', { updatedAt: 1, fromCard: true }), S('B', 'ب', { updatedAt: 5 }), S('C', 'ج', { updatedAt: 1, fromCard: true })];
  assert.deepEqual(ids(sortStudents(l, 'edited', new Map())), ['B', 'A', 'C']);
});

test('sortStudents: most and least use present count, then rate, then name', () => {
  const stats = new Map([
    ['A', { presentCount: 3, rate: 0.5 }],
    ['B', { presentCount: 5, rate: 0.5 }],
    ['C', { presentCount: 3, rate: 0.9 }],
  ]);
  assert.deepEqual(ids(sortStudents(list, 'most', stats)), ['B', 'C', 'A']);
  assert.deepEqual(ids(sortStudents(list, 'least', stats)), ['A', 'C', 'B']);
});

test('sortStudents: a null rate or missing stats goes last in least', () => {
  const stats = new Map([
    ['A', { presentCount: 0, rate: null }],
    ['B', { presentCount: 0, rate: 0 }],
  ]);
  assert.deepEqual(ids(sortStudents(list, 'least', stats)), ['B', 'A', 'C']);
  assert.deepEqual(ids(sortStudents(list, 'most', stats)), ['B', 'A', 'C']);
});
