// Dev tool: verifies the app works fully offline through the service worker (Chromium via CDP, no deps).
// Usage: node tests/offline-check.mjs [baseUrl=http://127.0.0.1:8765/] [outDir]
// 1. Loads the app online with a fresh persistent profile and waits until the SW is activated and controls it.
// 2. Switches the page AND the service worker to offline (Network.emulateNetworkConditions), reloads, then
//    visits every route (hash change and full reload on a deep link).
//    (Before going offline it evicts two precached files and checks the SW re-caches them on the next request.)
// 3. Asserts: the shell renders (nav + title, boot spinner gone), no failed requests, every response came
//    from the service worker, no page JS errors. Screenshots go to outDir when given.
// env CHROME_BIN: browser binary (default chromium). Prints OFFLINE:PASS / OFFLINE:FAIL.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = process.argv[2] || 'http://127.0.0.1:8765/';
const outDir = process.argv[3] || null;
const ROUTES = ['#/scan', '#/students', '#/students/new', '#/students/photos', '#/today', '#/honor', '#/reports', '#/cards', '#/settings', '#/install'];

const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'offline-'));
const chrome = spawn(process.env.CHROME_BIN || 'chromium', ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function targetWs() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(100);
  }
  throw new Error(`${process.env.CHROME_BIN || 'chromium'} did not start`);
}

const problems = [];
let ok = false;
try {
  const ws = new WebSocket(await targetWs());
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0; const pending = new Map(); const errors = [];
  let offline = false; const failed = []; const notFromSw = []; let responses = 0;
  const workerSessions = new Set(); const urls = new Map();
  const send = (method, params = {}, sessionId) => Promise.race([
    new Promise((r) => {
      const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
    }),
    sleep(15000).then(() => { throw new Error(`CDP timeout: ${method}`); }),
  ]);
  const PROBE = 'https://example.com/'; // cross-origin request that must fail while offline
  const OFFLINE = { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };
  ws.addEventListener('message', async (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.sessionId) return; // worker-session events are not page events
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
    if (m.method === 'Target.attachedToTarget' && m.params.targetInfo.type === 'service_worker') {
      const sid = m.params.sessionId;
      workerSessions.add(sid);
      await send('Network.enable', {}, sid);
      if (offline) await send('Network.emulateNetworkConditions', OFFLINE, sid);
    }
    if (m.method === 'Network.requestWillBeSent') urls.set(m.params.requestId, m.params.request.url);
    if (!offline) return;
    if (m.method === 'Network.loadingFailed' && !m.params.canceled) {
      const url = urls.get(m.params.requestId) || m.params.requestId;
      if (!url.startsWith(PROBE)) failed.push(`${m.params.errorText} ${url}`);
    }
    if (m.method === 'Network.responseReceived' && m.params.response.url.startsWith('http')) {
      responses++;
      if (!m.params.response.fromServiceWorker) notFromSw.push(m.params.response.url);
    }
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    return r.result.result.value;
  };
  const waitFor = async (expression, ms = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (await evaluate(expression).catch(() => false)) return true; await sleep(100); }
    return false;
  };
  const shellOk = `!!document.querySelector('#nav-items .nav-item') && !document.querySelector('#view .boot')
    && document.getElementById('page-title')?.textContent.trim().length > 0`;
  const shot = async (name) => {
    if (!outDir) return;
    const s = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(outDir, `offline-${name}.png`), Buffer.from(s.result.data, 'base64'));
  };

  // 1. online: install the SW
  await send('Page.navigate', { url: base + '#/scan' });
  const activated = await waitFor(`Promise.race([navigator.serviceWorker.ready.then((r) => r.active?.state === 'activated'),
    new Promise((r) => setTimeout(() => r(false), 1000))])`, 15000)
    && await waitFor('!!navigator.serviceWorker.controller', 8000);
  if (!activated) throw new Error('service worker did not activate/control the page');
  const cacheCount = await evaluate(`caches.keys().then((k) => Promise.all(k.map((n) => caches.open(n).then((c) => c.keys())))).then((a) => a.flat().length)`);
  console.log('SW activated; cached entries:', cacheCount);

  // 1b. self-heal: evict two precached files, request them online once, and they must be back in the cache
  //     (the offline phase below then needs them: the shell's CSS, and a lazily loaded view).
  const EVICT = ['css/app.css', 'js/views/install.js'];
  await evaluate(`caches.keys().then((ks) => Promise.all(ks.map((k) => caches.open(k).then((c) =>
    Promise.all(${JSON.stringify(EVICT)}.map((f) => c.delete(new URL(f, location.href).href)))))))`);
  const gone = await evaluate(`Promise.all(${JSON.stringify(EVICT)}.map((f) => caches.match(new URL(f, location.href).href))).then((a) => a.every((x) => !x))`);
  if (!gone) problems.push('could not evict files for the self-heal check');
  await evaluate(`Promise.all(${JSON.stringify(EVICT)}.map((f) => fetch(f).then((r) => r.text())))`);
  const healed = await waitFor(`Promise.all(${JSON.stringify(EVICT)}.map((f) => caches.match(new URL(f, location.href).href))).then((a) => a.every(Boolean))`, 5000);
  if (!healed) problems.push('evicted ASSETS were not re-cached after an online request (SW self-heal)');
  else console.log('self-heal: evicted files re-cached:', EVICT.join(', '));

  // 2. offline
  offline = true;
  await send('Network.emulateNetworkConditions', OFFLINE);
  for (const sid of workerSessions) await send('Network.emulateNetworkConditions', OFFLINE, sid);
  console.log('offline: page + worker sessions', workerSessions.size);
  const online = await evaluate(`fetch("${PROBE}", { mode: "no-cors" }).then(() => true, () => false)`);
  if (online) problems.push('network still reachable while offline');

  await send('Page.reload', { ignoreCache: false });
  if (!await waitFor(shellOk)) problems.push('shell did not render after offline reload');
  await shot('reload');
  for (const hash of ROUTES) {
    await evaluate(`location.hash = ${JSON.stringify(hash)}`);
    const title = await waitFor(shellOk) && await evaluate(`document.getElementById('page-title').textContent`);
    await sleep(400);
    if (!title) problems.push(`route ${hash} did not render`);
    else console.log(`  ${hash} → ${title}`);
    await shot(hash.replace(/[#/]+/g, '-').replace(/^-/, ''));
  }
  // full reload on a deep link
  await send('Page.navigate', { url: base + '#/reports' });
  if (!await waitFor(shellOk) || !await waitFor(`document.getElementById('page-title').textContent === 'التقارير'`)) problems.push('deep link #/reports did not render offline');
  await sleep(500);

  if (failed.length) problems.push('failed requests: ' + failed.join(', '));
  if (notFromSw.length) problems.push('responses not served by the SW: ' + notFromSw.join(', '));
  if (errors.length) problems.push('page errors: ' + errors.join(' | '));
  console.log(`offline responses: ${responses} (all from SW: ${!notFromSw.length})`);
  ok = problems.length === 0 && responses > 0;
  ws.close();
} catch (err) {
  problems.push(String(err?.stack || err));
} finally {
  chrome.kill();
  await sleep(200);
  rmSync(profile, { recursive: true, force: true });
}
if (problems.length) console.log('PROBLEMS:\n- ' + problems.join('\n- '));
console.log(ok ? 'OFFLINE:PASS' : 'OFFLINE:FAIL');
process.exit(ok ? 0 : 1);
