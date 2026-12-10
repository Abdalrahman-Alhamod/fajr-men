import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newCardStudents } from '../js/core/cards-new.js';

const ids = (a) => a.map((s) => s.id);

test('newCardStudents: never printed means every student except stubs and deleted', () => {
  const all = [{ id: 'a', createdAt: 1 }, { id: 'b', createdAt: 2, fromCard: true }, { id: 'c', createdAt: 3, deleted: true }];
  assert.deepEqual(ids(newCardStudents(all, null)), ['a']);
  assert.deepEqual(ids(newCardStudents(all, undefined)), ['a']);
});

test('newCardStudents: created or photo changed after the print counts; an edit alone does not', () => {
  const all = [
    { id: 'old', createdAt: 10, updatedAt: 10 },
    { id: 'new', createdAt: 200 },
    { id: 'photo', createdAt: 10, photoAt: 150, updatedAt: 150 },
    { id: 'oldphoto', createdAt: 10, photoAt: 50 },
    { id: 'edited', createdAt: 10, updatedAt: 500 },
    { id: 'stub', createdAt: 300, fromCard: true },
    { id: 'gone', createdAt: 300, deleted: true },
  ];
  assert.deepEqual(ids(newCardStudents(all, 100)), ['new', 'photo']);
});
