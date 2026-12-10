// Shared helpers for the marketing tools: the static server, headless Chromium over CDP (no dependencies),
// and small CLI/file utilities. Same approach as tests/e2e/verify-ui.mjs (copied, not imported).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'); // repo root
export const MKT = join(ROOT, 'marketing');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** --name value / --flag → { name: value | true }. */
export function parseArgs(argv = process.argv.slice(2)) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const [k, v] = a.slice(2).split('=');
    if (v !== undefined) out[k] = v;
    else if (argv[i + 1] && !argv[i + 1].startsWith('--')) out[k] = argv[++i];
    else out[k] = true;
  }
  return out;
}

export function options() {
  const a = parseArgs();
  return {
    root: a.root ? resolve(String(a.root)) : ROOT, // the checkout to serve when no server answers at --base
    base: String(a.base || process.env.BASE || 'http://127.0.0.1:8790/').replace(/\/?$/, '/'),
    cdpPort: Number(a['cdp-port'] || process.env.CDP_PORT || 9790),
    only: a.only ? new Set(String(a.only).split(',').map((s) => s.trim())) : null,
    chrome: process.env.CHROME_BIN || 'chromium',
    // Wall clock inside the app pages ('HH:MM' today, local time) so live scans show a dawn time; 'real' = off.
    clock: String(a.clock || process.env.CLOCK || '05:41'),
    // The app's «today» (see demoDay): 'auto' (default), 'real' or YYYY-MM-DD.
    date: String(a.date || process.env.DEMO_DATE || 'auto'),
    args: a,
  };
}

/**
 * Make sure the repo is served at `base`. If nothing answers and `base` is a local http URL, start
 * `python3 -m http.server <port>` from the repo root; returns a stop() that kills only that process.
 */
export async function ensureServer(base, root = ROOT) {
  const ok = async () => { try { return (await fetch(base + 'index.html')).ok; } catch { return false; } };
  if (await ok()) return { started: false, stop() {} };
  const u = new URL(base);
  if (!/^(127\.0\.0\.1|localhost)$/.test(u.hostname)) throw new Error(`nothing answers at ${base}`);
  const proc = spawn('python3', ['-m', 'http.server', u.port || '80', '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
  for (let i = 0; i < 50 && !(await ok()); i++) await sleep(100);
  if (!(await ok())) { proc.kill(); throw new Error(`could not start a static server for ${base}`); }
  console.log(`static server for ${root} started on ${base} (pid ${proc.pid})`);
  const stop = () => { try { proc.kill(); } catch {} };
  process.once('exit', stop);
  return { started: true, stop };
}

/**
 * Launch headless Chromium with a fresh profile on `port` and attach to its first page.
 * Returns a small driver (send/evaluate/waitFor/viewport/goto/hash/settled/click/screenshot/close).
 */
export async function launch({ chrome = 'chromium', port = 9790, flags = [] } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'fajr-mkt-prof-'));
  const proc = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required',
    '--font-render-hinting=none', '--force-color-profile=srgb',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, ...flags, 'about:blank'], { stdio: 'ignore' });
  let wsUrl;
  for (let i = 0; i < 100 && !wsUrl; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(1500) })).json();
      wsUrl = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl;
    } catch {}
    if (!wsUrl) await sleep(100);
  }
  if (!wsUrl) { proc.kill(); throw new Error(`${chrome} did not start on port ${port} (in use?)`); }
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const pending = new Map();
  const errors = [];
  const listeners = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
    for (const l of listeners) l(m);
  });
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id;
    const timer = setTimeout(() => { pending.delete(i); rej(new Error(`CDP timeout: ${method}`)); }, 120000);
    timer.unref();
    pending.set(i, (m) => { clearTimeout(timer); if (m.error) rej(new Error(`${method}: ${m.error.message}`)); else res(m.result); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  // Requests go straight from the page (no service worker in between), so intercept() sees every one of them.
  await send('Network.enable');
  await send('Network.setBypassServiceWorker', { bypass: true });
  const downloads = mkdtempSync(join(tmpdir(), 'fajr-mkt-dl-'));
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });

  let metrics = null;
  const routes = [];
  const b = {
    send, errors, proc,
    on(fn) { listeners.push(fn); return () => listeners.splice(listeners.indexOf(fn), 1); },
    async evaluate(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    async waitFor(expression, ms = 10000) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if (await b.evaluate(expression).catch(() => false)) return true;
        await sleep(100);
      }
      return false;
    },
    async viewport(width, height, { dark = false, scale = 3, mobile = width < 700 } = {}) {
      metrics = { width, height, deviceScaleFactor: scale, mobile };
      await send('Emulation.setDeviceMetricsOverride', metrics);
      await send('Emulation.setEmulatedMedia', { media: '', features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'no-preference' }] });
      await send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
    },
    async goto(url) {
      await send('Page.navigate', { url });
      await b.waitFor(`document.readyState === 'complete'`, 30000);
    },
    async hash(hash) {
      await b.evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
      await b.waitFor(`location.hash === ${JSON.stringify(hash)} || location.hash === ${JSON.stringify(encodeURI(hash))}`, 3000);
      await b.settled();
    },
    /** App shell rendered, no boot spinner, view has content, fonts loaded. */
    async settled(extra = 600) {
      await b.waitFor(`!!document.querySelector('#nav-items .nav-item') && !document.querySelector('#view .boot')
        && document.querySelector('#view').children.length > 0 && !document.querySelector('#view [aria-busy="true"]')`, 30000);
      await b.evaluate('document.fonts.ready.then(() => true)');
      await sleep(extra);
    },
    async click(selector) {
      const rect = await b.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        const panel = el.closest('[data-settings-panel][hidden]');
        if (panel) document.querySelector('[data-settings-tab="' + panel.dataset.settingsPanel + '"]')?.click();
        el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (!rect) throw new Error(`click: no element ${selector}`);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await send('Input.dispatchMouseEvent', { type, x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
      }
      await sleep(150);
    },
    /**
     * Answer requests matching `patterns` (CDP Fetch URL globs) in the browser itself: handler(url, method)
     * returns { status, body, type?, headers? } to fulfil (type: the Content-Type, default JSON; headers: extra ones), or
     * null to fail the request as
     * offline. Nothing reaches the network.
     * Later calls add routes (the first matching route answers).
     */
    async intercept(patterns, handler) {
      const glob = (g) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
      if (!routes.length) {
        b.on(async (m) => {
          if (m.method !== 'Fetch.requestPaused') return;
          const { requestId, request } = m.params;
          const route = routes.find((r) => r.re.test(request.url));
          let r = null;
          try { r = route ? await route.handler(request.url, request.method) : null; } catch {}
          if (r) {
            await send('Fetch.fulfillRequest', { requestId, responseCode: r.status || 200,
              responseHeaders: [{ name: 'Content-Type', value: r.type || 'application/json' }, { name: 'Cache-Control', value: 'no-store' }, { name: 'Access-Control-Allow-Origin', value: '*' },
                ...Object.entries(r.headers || {}).map(([name, value]) => ({ name, value }))],
              body: Buffer.from(typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {})).toString('base64') }).catch(() => {});
          } else {
            await send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }).catch(() => {});
          }
        });
      }
      for (const p of patterns) routes.push({ glob: p, re: glob(p), handler });
      await send('Fetch.enable', { patterns: routes.map((r) => ({ urlPattern: r.glob })) });
    },
    async setFile(selector, file) {
      const { root } = await send('DOM.getDocument', { depth: -1 });
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
      if (!nodeId) throw new Error(`setFile: no ${selector}`);
      await send('DOM.setFileInputFiles', { nodeId, files: [file] });
    },
    /** Viewport screenshot, or a clip {x,y,width,height} in CSS px of the page. */
    async screenshot(file, { clip = null } = {}) {
      const params = { format: 'png', captureBeyondViewport: false };
      if (clip) params.clip = { ...clip, scale: 1 };
      const r = await send('Page.captureScreenshot', params);
      if (file) writeFileSync(file, Buffer.from(r.data, 'base64'));
      return r.data;
    },
    async close() {
      await Promise.race([send('Browser.close').catch(() => {}), sleep(1500)]);
      try { ws.close(); } catch {}
      for (let i = 0; i < 30 && proc.exitCode === null; i++) await sleep(100);
      if (proc.exitCode === null) proc.kill('SIGKILL');
      rmSync(profile, { recursive: true, force: true });
      rmSync(downloads, { recursive: true, force: true });
    },
  };
  return b;
}

/**
 * The demo day: `spec` 'YYYY-MM-DD', 'real' (today) or 'auto' (default): today when it is at least the 20th of the
 * Hijri (Umm al-Qura) month, else the most recent earlier day that is the 22nd, so the month boards and calendars
 * are full (the demo data is relative to the app's today).
 */
export function demoDay(spec = 'auto') {
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(spec)) return spec;
  const d = new Date();
  if (spec === 'real') return ymd(d);
  const hday = (x) => Number(new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { day: 'numeric' }).format(x));
  if (hday(d) >= 20) return ymd(d);
  for (let i = 0; i < 40 && hday(d) !== 22; i++) d.setDate(d.getDate() - 1);
  return ymd(d);
}

/**
 * Make every page of `b` believe it is `hhmm` on `day` ('YYYY-MM-DD', local time) when it loads, the clock running
 * on from there (Date and Date.now only; timers are untouched). Must be called before navigating.
 */
export async function fakeClock(b, hhmm, day = demoDay()) {
  if ((!hhmm || hhmm === 'real') && day === demoDay('real')) return;
  const [h, m] = hhmm && hhmm !== 'real' ? hhmm.split(':').map(Number) : [new Date().getHours(), new Date().getMinutes()];
  const [Y, M, D] = day.split('-').map(Number);
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const R = Date; const off = new R(${Y}, ${M - 1}, ${D}, ${h}, ${m || 0}, 0, 0).getTime() - R.now();
    class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + off); } static now() { return R.now() + off; } }
    globalThis.Date = D;
  })();` });
}

/** Hide page noise for marketing shots: scrollbars, caret, toasts, the update/install nudges. */
export const CLEAN_CSS = `
  ::-webkit-scrollbar { display: none !important; }
  * { caret-color: transparent !important; scrollbar-width: none !important; }
  .toast, .toasts, #toasts, [data-toast] { display: none !important; }
  .sync-indicator { visibility: hidden !important; } /* the fake sync group is always «offline» */
  [data-portal-local] { display: none !important; } /* «a local copy prints a local portal link»: the shots show the live one */
`;
export const injectCss = (b, css, id = 'mkt-clean') => b.evaluate(`(() => { let s = document.getElementById(${JSON.stringify(id)});
  if (!s) { s = document.createElement('style'); s.id = ${JSON.stringify(id)}; document.head.append(s); }
  s.textContent = ${JSON.stringify(css)}; return true; })()`);

export function fileExists(p) { return existsSync(p); }
export function readText(p) { return readFileSync(p, 'utf8'); }
