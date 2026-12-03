import { test, assert, assertEqual } from './harness.js';
import { createRouter } from '../../js/router.js';
import { onCleanup } from '../../js/ui/shell.js';
import { matchRoute } from '../../js/routes.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function harness(views) {
  const log = [];
  let hash = '#/a';
  const root = document.createElement('div');
  const router = createRouter({
    match: (h) => { const name = h.replace('#/', ''); return views[name] ? { route: { view: name }, params: {} } : null; },
    load: async (r) => views[r.view](log),
    root,
    fallbackHash: '#/a',
    getHash: () => hash,
    replaceHash: (h) => { hash = h; log.push('redirect ' + h); },
    onError: (err) => log.push('error ' + err.message),
  });
  return { log, root, router, go(h) { hash = h; return router.route(); } };
}

// A view whose render and cleanup are both slow (like a camera start/stop).
const slowView = (name) => (log) => ({
  async render(root) {
    log.push('render ' + name);
    await sleep(20);
    root.textContent = name;
    return async () => { log.push('cleanup-start ' + name); await sleep(30); log.push('cleanup-end ' + name); };
  },
});

test('router: rapid hash changes run each cleanup to completion before the next render', async () => {
  const t = harness({ a: slowView('a'), b: slowView('b'), c: slowView('c') });
  await t.go('#/a');
  t.go('#/b');
  t.go('#/c');
  await t.router.idle();
  assertEqual(t.log, ['render a', 'cleanup-start a', 'cleanup-end a', 'render c']);
  assertEqual(t.root.textContent, 'c');
});

test('router: navigation during a slow render waits, then disposes the superseded view first', async () => {
  const t = harness({ a: slowView('a'), b: slowView('b') });
  const first = t.go('#/a');
  await sleep(5); // a is mid-render
  t.go('#/b');
  await first;
  await t.router.idle();
  assertEqual(t.log, ['render a', 'cleanup-start a', 'cleanup-end a', 'render b']);
});

test('router: cleanups registered early survive a throwing render; unknown hash falls back', async () => {
  const t = harness({
    a: slowView('a'),
    boom: (log) => ({ async render() { onCleanup(() => log.push('early cleanup')); throw new Error('kaput'); } }),
  });
  await t.go('#/boom');
  assertEqual(t.log, ['error kaput']);
  await t.go('#/nowhere');
  assertEqual(t.log, ['error kaput', 'early cleanup', 'redirect #/a', 'render a']);
});

test('router: real route table resolves student detail params', () => {
  assertEqual(matchRoute('#/student/X9').params, { id: 'X9' });
});
