// Dev tool: end-to-end check of the "يوجد تحديث" flow (Chromium via CDP, no deps). sw.js on disk is NEVER
// modified: the FIRST install's request for sw.js is intercepted (Fetch domain on the browser target) and
// answered with the real file whose VERSION is replaced by an "older" test value. The later update check
// (which Chromium does not expose to interception) then fetches the real sw.js, which differs → an update.
// Usage: node tests/update-check.mjs [baseUrl=http://127.0.0.1:8765/]
// Asserts: an older version installs and controls the page; demo data is seeded; after a version bump the update toast
// appears; tapping "تحديث" reloads exactly once; the new cache is in use (old one deleted); no second reload;
// the route and the IndexedDB data survive. Prints UPDATE:PASS / UPDATE:FAIL. env CHROME_BIN: browser binary.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { devtoolsPage, DEVTOOLS_PORT_FLAG } from './devtools.mjs';

const base = process.argv[2] || 'http://127.0.0.1:8765/';
const OLD = 'update-check-old-' + Date.now();
const profile = mkdtempSync(join(tmpdir(), 'update-'));
const chrome = spawn(process.env.CHROME_BIN || 'chromium', ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  DEVTOOLS_PORT_FLAG, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`timeout: ${what}`); })]);

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0; const pending = new Map(); const handlers = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    for (const fn of handlers) fn(m);
  });
  return {
    open: new Promise((r) => ws.addEventListener('open', r, { once: true })),
    send: (method, params = {}, sessionId) => withTimeout(new Promise((r) => {
      const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
    }), 15000, method),
    on: (fn) => handlers.push(fn),
    close: () => ws.close(),
  };
}

const problems = [];
const check = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) problems.push(msg); };
try {
  let endpoints;
  const started = await devtoolsPage(profile, { tries: 50 });
  if (started) {
    const version = await (await fetch(`http://127.0.0.1:${started.port}/json/version`)).json();
    endpoints = { browser: version.webSocketDebuggerUrl, page: started.wsUrl };
  }
  if (!endpoints) throw new Error(`${process.env.CHROME_BIN || 'chromium'} did not start`);

  // Browser-level interception of sw.js (covers the update check made for the service worker).
  const browser = connect(endpoints.browser);
  await browser.open;
  let firstServed = false; let served = 0; let realVersion = null;
  browser.on(async (m) => {
    if (m.method !== 'Fetch.requestPaused') return;
    const { requestId, request } = m.params; const sid = m.sessionId;
    if (firstServed || !new URL(request.url).pathname.endsWith('/sw.js')) {
      await browser.send('Fetch.continueRequest', { requestId }, sid);
      return;
    }
    const src = await (await fetch(request.url, { cache: 'no-store' })).text();
    realVersion = src.match(/const VERSION = '([^']*)'/)?.[1];
    const body = src.replace(/const VERSION = '[^']*'/, `const VERSION = '${OLD}'`);
    firstServed = true; served++;
    await browser.send('Fetch.fulfillRequest', {
      requestId, responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }, { name: 'Cache-Control', value: 'no-cache' }],
      body: Buffer.from(body).toString('base64'),
    }, sid);
  });
  const FETCH = { patterns: [{ urlPattern: '*sw.js*', requestStage: 'Request' }] };
  await browser.send('Fetch.enable', FETCH);

  const page = connect(endpoints.page);
  await page.open;
  let loads = 0; const errors = [];
  page.on((m) => {
    if (m.method === 'Page.loadEventFired') loads++;
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  const evaluate = async (expression) => {
    const r = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    return r.result.result.value;
  };
  const waitFor = async (expression, ms = 10000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (await evaluate(expression).catch(() => false)) return true; await sleep(150); }
    return false;
  };
  const studentCount = `import(new URL('js/data/repo.js', location.href).href).then((m) => m.listStudents()).then((l) => l.length)`;
  const cacheKeys = `caches.keys().then((k) => k.join(','))`;

  await page.send('Runtime.enable');
  await page.send('Page.enable');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  // 1. first visit: seed demo data (localhost only) and install the "old" version
  await page.send('Page.navigate', { url: base + '?seed=1#/students' });
  check(await waitFor('!!navigator.serviceWorker.controller', 15000), 'old version installed and controls the page');
  check(served === 1 && !!realVersion, 'old sw.js served by interception');
  check(await waitFor(`!location.search && !!document.querySelector('#nav-items .nav-item')`), 'app booted');
  const before = await evaluate(studentCount);
  check(before > 0, `demo data seeded (${before} students)`);
  const oldKeys = await evaluate(cacheKeys);
  check(oldKeys.includes(OLD), `old cache in use (${oldKeys})`);
  check(!(await evaluate(`!!document.querySelector('.toast-action')`)), 'no update toast before a new version exists');

  // 2. the real sw.js is the "new version": let the app find it
  await evaluate('navigator.serviceWorker.getRegistration().then((r) => r.update())');
  check(await waitFor(`[...document.querySelectorAll('.toast-action')].some((b) => b.textContent === 'تحديث')`, 15000), 'update toast with "تحديث" appears');
  const loadsBefore = loads;
  await evaluate(`document.querySelector('.toast-action').click()`);
  // Wait for the reload itself (a slow CI runner can take longer than a fixed delay), then for the app to boot again.
  for (const t0 = Date.now(); loads === loadsBefore && Date.now() - t0 < 20000;) await sleep(150);
  await waitFor(`!!document.querySelector('#nav-items .nav-item') && !document.querySelector('.toast-action')`, 15000);
  await sleep(1500);
  check(loads - loadsBefore === 1, `exactly one reload after tapping (got ${loads - loadsBefore})`);
  const keys = await evaluate(cacheKeys);
  check(keys.includes(`-${realVersion}`) && !keys.split(',').some((k) => oldKeys.split(',').includes(k)), `new cache in use, old deleted (${oldKeys} → ${keys})`);
  await sleep(4000);
  check(loads - loadsBefore === 1, 'no second reload (loop guard)');
  check(await evaluate('location.hash') === '#/students', 'route kept');
  check(await evaluate(studentCount) === before, 'IndexedDB data kept');
  check(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  page.close(); browser.close();
} catch (err) {
  problems.push(String(err?.stack || err));
  console.log(String(err?.stack || err));
} finally {
  chrome.kill();
  await sleep(200);
  rmSync(profile, { recursive: true, force: true });
}
console.log(problems.length ? 'UPDATE:FAIL' : 'UPDATE:PASS');
process.exit(problems.length ? 1 : 0);
