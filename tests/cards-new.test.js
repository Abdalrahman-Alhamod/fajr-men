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

import { nextPrintedAt, parseIdList, cardsLinkFor, readSelection, IDS_IN_LINK_MAX, SELECTION_PREFIX } from '../js/core/cards-new.js';

test('nextPrintedAt: a print of the whole «جديدة» set moves the mark to the print time', () => {
  const all = [{ id: 'a', createdAt: 10 }, { id: 'b', createdAt: 200 }, { id: 'c', createdAt: 10, photoAt: 300 }];
  assert.equal(nextPrintedAt(all, ['b', 'c'], 100, 1000), 1000);
  assert.equal(nextPrintedAt(all, ['a', 'b', 'c'], null, 1000), 1000);
});

test('nextPrintedAt: nothing printed changes nothing', () => {
  assert.equal(nextPrintedAt([{ id: 'a', createdAt: 10 }], [], 5, 1000), null);
  assert.equal(nextPrintedAt([{ id: 'a', createdAt: 10 }], [], null, 1000), null);
});

test('nextPrintedAt: a part of the set printed keeps the unprinted ones new', () => {
  const all = [{ id: 'a', createdAt: 150 }, { id: 'b', createdAt: 200 }, { id: 'c', createdAt: 10, photoAt: 300 }];
  // b printed; a (150) and c (photo 300) were not: the mark stops just before a
  const at = nextPrintedAt(all, ['b'], 100, 1000);
  assert.equal(at, 149);
  assert.deepEqual(ids(newCardStudents(all, at)), ['a', 'b', 'c']);
  // never printed before: the mark is set (setup ticks) and the unprinted ones stay new
  const first = nextPrintedAt(all, ['c'], null, 1000);
  assert.ok(Number.isFinite(first));
  assert.deepEqual(ids(newCardStudents(all, first)).sort(), ['a', 'b', 'c']);
  // an older student printed alone while a newer one waits: the mark never goes back
  assert.equal(nextPrintedAt([{ id: 'x', createdAt: 50 }, { id: 'y', createdAt: 120 }], ['x'], 119, 1000), null);
});

test('nextPrintedAt: students printed again that are not new do not hold the mark back', () => {
  const all = [{ id: 'old', createdAt: 10 }, { id: 'new', createdAt: 200 }, { id: 'stub', createdAt: 300, fromCard: true }];
  assert.equal(nextPrintedAt(all, ['old', 'new'], 100, 1000), 1000);
});

test('parseIdList: a comma list, trimmed, without empties or repeats', () => {
  assert.deepEqual(parseIdList(' A2B3C4, ,D5E6F7,A2B3C4,'), ['A2B3C4', 'D5E6F7']);
  assert.deepEqual(parseIdList(''), []);
  assert.deepEqual(parseIdList(undefined), []);
});

function memStore() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
}

test('cardsLinkFor: a short list goes in the link as ?ids=', () => {
  const store = memStore();
  assert.equal(cardsLinkFor(['A2B3C4', 'D5E6F7'], store), '#/cards?ids=A2B3C4,D5E6F7');
  assert.equal(store.map.size, 0);
  assert.equal(cardsLinkFor([], store), '#/cards');
});

test('cardsLinkFor: a long list is kept in session storage under a short token (?sel=)', () => {
  const store = memStore();
  const many = Array.from({ length: 320 }, (_, i) => `ID${String(i).padStart(4, '0')}`);
  const link = cardsLinkFor(many, store, () => 'tok1');
  assert.equal(link, '#/cards?sel=tok1');
  assert.ok(link.length < 40);
  assert.deepEqual(readSelection('tok1', store), many);
  assert.ok(store.map.has(SELECTION_PREFIX + 'tok1'));
  assert.equal(cardsLinkFor(many.slice(0, IDS_IN_LINK_MAX), store).startsWith('#/cards?ids='), true);
  assert.equal(cardsLinkFor(many.slice(0, IDS_IN_LINK_MAX + 1), store, () => 't2'), '#/cards?sel=t2');
});

test('cardsLinkFor: without a usable storage a long list still links (ids in the link)', () => {
  const broken = { getItem: () => null, setItem: () => { throw new Error('quota'); } };
  const many = Array.from({ length: 200 }, (_, i) => `I${i}`);
  assert.ok(cardsLinkFor(many, broken).startsWith('#/cards?ids='));
  assert.ok(cardsLinkFor(many, null).startsWith('#/cards?ids='));
});

test('readSelection: unknown token, bad JSON or a non-list give null', () => {
  const store = memStore();
  assert.equal(readSelection('nope', store), null);
  store.setItem(SELECTION_PREFIX + 'bad', '{');
  assert.equal(readSelection('bad', store), null);
  store.setItem(SELECTION_PREFIX + 'obj', '{"a":1}');
  assert.equal(readSelection('obj', store), null);
  assert.equal(readSelection('x', null), null);
});
