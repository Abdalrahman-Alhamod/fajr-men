import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchRoute, ROUTES } from '../js/routes.js';

const m = (h) => { const r = matchRoute(h); return r && { view: r.route.view, nav: r.route.nav, params: r.params }; };

test('static routes', () => {
  assert.deepEqual(m('#/scan'), { view: 'scan', nav: 'scan', params: {} });
  assert.deepEqual(m('#/students'), { view: 'students', nav: 'students', params: {} });
  assert.deepEqual(m('#/students/new'), { view: 'student-form', nav: 'students', params: {} });
  assert.deepEqual(m('#/students/import'), { view: 'student-import', nav: 'students', params: {} });
  assert.equal(matchRoute('#/students/import').route.back, '#/students');
  for (const p of ['today', 'honor', 'reports', 'cards', 'settings', 'install']) assert.equal(m('#/' + p).view, p);
});

test('#/setup: «تجهيز البرنامج» under the settings nav, back to settings', () => {
  const r = matchRoute('#/setup');
  assert.equal(r.route.view, 'setup');
  assert.equal(r.route.title, 'تجهيز البرنامج');
  assert.equal(r.route.nav, 'settings');
  assert.equal(r.route.back, '#/settings');
});

test('student routes carry id and highlight students nav', () => {
  assert.deepEqual(m('#/student/AB12'), { view: 'student-detail', nav: 'students', params: { id: 'AB12' } });
  assert.deepEqual(m('#/student/AB%2012/edit'), { view: 'student-form', nav: 'students', params: { id: 'AB 12' } });
});

test('query string merges into params; trailing slash tolerated', () => {
  assert.deepEqual(m('#/cards?id=X&halaqa=%D8%A3'), { view: 'cards', nav: 'cards', params: { id: 'X', halaqa: 'أ' } });
  assert.equal(m('#/students/').view, 'students');
});

test('unknown or empty hash → null (router redirects to #/scan)', () => {
  assert.equal(matchRoute(''), null);
  assert.equal(matchRoute('#/'), null);
  assert.equal(matchRoute('#/nope'), null);
  assert.equal(matchRoute('#/student'), null);
  assert.equal(matchRoute('#/student/%E0%A4%A/edit'), null);
});

test('every route has an Arabic title', () => {
  for (const r of ROUTES) assert.ok(/[؀-ۿ]/.test(r.title), r.path);
});
