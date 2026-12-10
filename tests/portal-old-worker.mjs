// Dev tool: a phone that ran the supervisor app before 1.9 (its service worker controls the whole site) opens the parent
// portal. That older worker answers the portal's shared files (js/core, css) from its own cache, so without a fix the
// portal never gets past «جارٍ التحميل…». parent/index.html installs the portal's own worker and reloads once under it.
// Usage: node tests/portal-old-worker.mjs [oldTag=v1.8.1]
// Steps: the old tag (git archive) is served and its app installs its worker; then the same origin serves this
// checkout and the portal is opened. Asserts: the portal shows its home screen and is controlled by parent/sw.js.
// A fresh phone (no worker) is checked too. Prints PORTAL-OLD-WORKER:PASS / :FAIL. env CHROME_BIN: browser binary.
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, resolve } from 'node:path';
import { devtoolsPage, DEVTOOLS_PORT_FLAG } from './devtools.mjs';

const OLD_TAG = process.argv[2] || 'v1.8.1';
const NEW = resolve(new URL('..', import.meta.url).pathname);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json',
  '.woff2': 'font/woff2' };

const OLD = mkdtempSync(join(tmpdir(), 'portal-old-'));
try {
  execFileSync('bash', ['-c', `git -C "${NEW}" archive ${OLD_TAG} | tar -x -C "${OLD}"`], { stdio: ['ignore', 'ignore', 'pipe'] });
} catch {
  console.log(`PORTAL-OLD-WORKER:FAIL (tag ${OLD_TAG} not found: fetch tags first)`);
  rmSync(OLD, { recursive: true, force: true });
  process.exit(1);
}

// One origin whose content switches from the old release to this checkout, like GitHub Pages after a deploy.
let root = OLD;
const server = createServer(async (req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/fajr-men/, '');
  if (p.endsWith('/')) p += 'index.html';
  try {
    const f = join(root, p);
    if ((await stat(f)).isDirectory()) { res.writeHead(301, { location: req.url + '/' }); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(await readFile(f));
  } catch { res.writeHead(404); res.end('not found'); }
}).listen(0, '127.0.0.1');
await new Promise((r) => server.on('listening', r));
const base = `http://127.0.0.1:${server.address().port}/fajr-men/`;

async function phone(withOldWorker) {
  root = OLD;
  const profile = mkdtempSync(join(tmpdir(), 'portal-phone-'));
  const chrome = spawn(process.env.CHROME_BIN || 'chromium', ['--headless=new', '--no-sandbox', '--disable-gpu',
    DEVTOOLS_PORT_FLAG, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  try {
    const started = await devtoolsPage(profile, { tries: 60 });
    if (!started) throw new Error('the browser did not start');
    const ws = new WebSocket(started.wsUrl); let id = 0; const pending = new Map();
    ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
    await new Promise((r) => ws.addEventListener('open', r, { once: true }));
    const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
    await send('Page.enable');
    if (withOldWorker) {
      await send('Page.navigate', { url: base });
      for (let t = 0; t < 60 && !(await ev('!!navigator.serviceWorker.controller')); t++) { await sleep(500); if (t === 10) await send('Page.reload'); }
      if (!(await ev('!!navigator.serviceWorker.controller'))) throw new Error(`the ${OLD_TAG} worker never took control`);
      await ev(`caches.keys().then(async (k) => { for (let i = 0; i < 40 && !k.length; i++) { await new Promise((r) => setTimeout(r, 250)); k = await caches.keys(); } return k.length; })`);
      await sleep(1500);
    }
    root = NEW;
    await send('Page.navigate', { url: base + 'parent/' });
    let title = ''; let worker = '';
    for (let t = 0; t < 60; t++) {
      await sleep(500);
      title = (await ev('(document.querySelector("main h1") || {}).textContent || ""')) || '';
      worker = (await ev('navigator.serviceWorker.controller ? navigator.serviceWorker.controller.scriptURL : ""')) || '';
      if (title === 'بوابة الأهل' && worker.endsWith('/parent/sw.js')) break;
    }
    ws.close();
    return { title, worker };
  } finally {
    chrome.kill(); await sleep(300); rmSync(profile, { recursive: true, force: true });
  }
}

const problems = [];
const check = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) problems.push(msg); };
try {
  const stale = await phone(true);
  check(stale.title === 'بوابة الأهل', `with the ${OLD_TAG} worker the portal loads (title: «${stale.title}»)`);
  check(stale.worker.endsWith('/parent/sw.js'), `then the portal's own worker controls it (${stale.worker || 'none'})`);
  const fresh = await phone(false);
  check(fresh.title === 'بوابة الأهل', `a fresh phone loads the portal (title: «${fresh.title}»)`);
  check(fresh.worker.endsWith('/parent/sw.js'), `and the portal's worker controls it after load (${fresh.worker || 'none'})`);
} catch (e) {
  problems.push(String(e && e.message || e)); console.log('FAIL', e);
} finally {
  server.close(); rmSync(OLD, { recursive: true, force: true });
}
console.log(problems.length ? 'PORTAL-OLD-WORKER:FAIL' : 'PORTAL-OLD-WORKER:PASS');
process.exit(problems.length ? 1 : 0);
