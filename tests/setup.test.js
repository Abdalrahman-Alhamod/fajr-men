// «تجهيز البرنامج» (js/core/setup.js): every item is done from data, the progress counts the four required items,
// and the first-run landing happens only under its exact guard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupStatus, photosDeclined, landOnSetup, SETUP_TOTAL } from '../js/core/setup.js';

const ON = { scan: true, cards: true, boards: true, lists: true };
const OFF = { scan: false, cards: false, boards: false, lists: false };
const photo = new Blob(['x'], { type: 'image/jpeg' });
const base = { settings: { mosqueName: '', photoDisplay: ON, cardsPrintedAt: null }, students: [], syncOn: false, standalone: false };
const st = (over = {}) => setupStatus({ ...base, ...over, settings: { ...base.settings, ...(over.settings || {}) } });

test('an empty install: nothing done, 0 of 4', () => {
  const s = st();
  assert.deepEqual([s.name, s.students, s.photos, s.cards, s.sync, s.install], [false, false, false, false, false, false]);
  assert.equal(s.done, 0);
  assert.equal(SETUP_TOTAL, 4);
  assert.equal(s.total, 4);
});

test('each item ticks from its own data', () => {
  assert.equal(st({ settings: { mosqueName: 'جامع النور' } }).name, true);
  assert.equal(st({ settings: { mosqueName: '   ' } }).name, false, 'blank name');
  assert.equal(st({ students: [{ id: 'A' }] }).students, true);
  assert.equal(st({ students: [{ id: 'A', photo }] }).photos, true, 'no photo missing');
  assert.equal(st({ students: [{ id: 'A', photo }, { id: 'B' }] }).photos, true, 'one photo is enough');
  assert.equal(st({ students: [{ id: 'A' }, { id: 'B' }] }).photos, false, 'no photo at all');
  assert.equal(st({ students: [{ id: 'A', photo }, { id: 'B' }] }).missing, 1);
  assert.equal(st().photos, false, 'no students: photos are not done yet');
  assert.equal(st({ settings: { photoDisplay: OFF } }).photos, true, 'photos declined');
  assert.equal(st({ settings: { cardsPrintedAt: 1765000000000 } }).cards, true);
  assert.equal(st({ settings: { cardsPrintedAt: 'x' } }).cards, false);
  assert.equal(st({ syncOn: true }).sync, true);
  assert.equal(st({ standalone: true }).install, true);
});

test('cards count as done once attendance exists, without cardsPrintedAt', () => {
  const s = st({ hasAttendance: true });
  assert.equal(s.cards, true);
  assert.equal(st({ hasAttendance: false }).cards, false);
  assert.equal(st({ settings: { mosqueName: 'م' }, students: [{ id: 'A', photo }], hasAttendance: true }).done, 4, 'upgraded 1.6 device');
});

test('progress counts name, students, photos and cards; sync and install are optional', () => {
  assert.equal(st({ syncOn: true, standalone: true }).done, 0);
  assert.equal(st({ settings: { mosqueName: 'م', cardsPrintedAt: 1 }, students: [{ id: 'A' }] }).done, 3);
  assert.equal(st({ settings: { mosqueName: 'م', cardsPrintedAt: 1, photoDisplay: OFF }, students: [{ id: 'A' }] }).done, 4);
});

test('photos are declined only when every place is off', () => {
  assert.equal(photosDeclined(OFF), true);
  assert.equal(photosDeclined({ ...OFF, lists: true }), false);
  assert.equal(photosDeclined(ON), false);
  assert.equal(photosDeclined(undefined), false);
});

test('first run lands on #/setup only under the exact guard', () => {
  const ok = { hash: '', search: '', scanner: false, dismissed: false, hasStudents: false };
  for (const hash of ['', '#', '#/', '#/scan']) assert.equal(landOnSetup({ ...ok, hash }), true, hash);
  assert.equal(landOnSetup({ ...ok, hasStudents: true }), false, 'students');
  assert.equal(landOnSetup({ ...ok, scanner: true }), false, 'scanner');
  assert.equal(landOnSetup({ ...ok, dismissed: true }), false, 'dismissed');
  for (const hash of ['#/today', '#/students', '#/settings', '#/settings?tab=sync', '#/cards?id=X', '#/scan?x=1', '#/nope', '#/setup']) {
    assert.equal(landOnSetup({ ...ok, hash }), false, `deep link ${hash}`);
  }
  for (const search of ['?seed=1', '?seed=perf', '?a=1&seed=']) assert.equal(landOnSetup({ ...ok, search }), false, search);
  assert.equal(landOnSetup({ ...ok, search: '?utm=x' }), true, 'another query param');
});
