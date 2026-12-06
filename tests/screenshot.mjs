// Dev tool: real-time screenshots of the app via Chromium DevTools Protocol (no deps).
// Usage: node tests/screenshot.mjs <url> <out.png> [width=390] [height=844] [dark=0|1] [waitMs=1500] [fullPage=0|1]
// Needs a server already running (e.g. python3 -m http.server 8000).
// Optional env CHROME_BIN: browser binary (default chromium).
// Optional env CHROME_FLAGS: extra space-separated Chromium flags, e.g. a fake camera:
//   CHROME_FLAGS="--use-fake-ui-for-media-stream --use-fake-device-for-media-stream"
// Optional env SAVE_JS: path to a JS file evaluated in the page (after waitMs) whose value (may be a Promise)
//   is a base64 PNG string; it is written to <out.png> instead of a screenshot. Used to inspect generated
//   images such as the honor boards, e.g. `(async () => { const m = await import('/js/ui/board-canvas.js'); … })()`.
// Optional env PRE_JS: path to a JS file evaluated (and awaited) after waitMs; then waits waitMs again before
//   capturing (e.g. save settings and re-render the view).
// Optional env CPU_THROTTLE=n: slow the CPU n× (phone-like timings, e.g. 6).
// Optional env PRINT=1: emulate print media for the screenshot (print CSS applied, no pagination).
// Optional env PDF=1: write the page printed to PDF (real @page size/margins and page breaks) to <out>
//   instead of a PNG; rasterize it with e.g. `pdftoppm -png -r 60 out.pdf prefix`.
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url, out, w = '390', h = '844', dark = '0', waitMs = '1500', full = '0'] = process.argv.slice(2);
if (!url || !out) { console.error('usage: node tests/screenshot.mjs <url> <out.png> [w] [h] [dark] [waitMs] [fullPage]'); process.exit(2); }

const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'shot-'));
const chrome = spawn(process.env.CHROME_BIN || 'chromium', ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  ...(process.env.CHROME_FLAGS || '').split(/\s+/).filter(Boolean), 'about:blank'], { stdio: 'ignore' });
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

try {
  const ws = new WebSocket(await targetWs());
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0; const pending = new Map(); const errors = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: 1, mobile: +w < 700 });
  await send('Emulation.setEmulatedMedia', {
    ...(process.env.PRINT === '1' ? { media: 'print' } : {}),
    features: [{ name: 'prefers-color-scheme', value: dark === '1' ? 'dark' : 'light' }],
  });
  if (process.env.CPU_THROTTLE) await send('Emulation.setCPUThrottlingRate', { rate: +process.env.CPU_THROTTLE });
  await send('Page.enable');
  await send('Page.navigate', { url });
  await sleep(+waitMs);
  if (process.env.PRE_JS) {
    const r = await send('Runtime.evaluate', { expression: readFileSync(process.env.PRE_JS, 'utf8'), awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    await sleep(+waitMs);
  }
  if (process.env.PDF === '1') {
    const r = await send('Page.printToPDF', { preferCSSPageSize: true, printBackground: false });
    if (!r.result) throw new Error('printToPDF failed: ' + JSON.stringify(r.error));
    writeFileSync(out, Buffer.from(r.result.data, 'base64'));
    if (errors.length) console.log('PAGE ERRORS:\n' + errors.join('\n'));
    console.log('saved', out);
    ws.close();
  } else if (process.env.SAVE_JS) {
    const r = await send('Runtime.evaluate', { expression: readFileSync(process.env.SAVE_JS, 'utf8'), awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    writeFileSync(out, Buffer.from(r.result.result.value, 'base64'));
    if (errors.length) console.log('PAGE ERRORS:\n' + errors.join('\n'));
    console.log('saved', out);
    ws.close();
  } else {
  if (full === '1') {
    // Grow the viewport to the page instead of captureBeyondViewport, which paints RTL pages shifted
    // (the left half comes out blank when the content fits the viewport width).
    const r = await send('Runtime.evaluate', { expression: 'JSON.stringify([document.documentElement.scrollWidth, document.documentElement.scrollHeight])', returnByValue: true });
    const [sw, sh] = JSON.parse(r.result.result.value);
    await send('Emulation.setDeviceMetricsOverride', { width: Math.max(sw, +w), height: Math.max(sh, +h), deviceScaleFactor: 1, mobile: +w < 700 });
    await sleep(300);
  }
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
  if (errors.length) console.log('PAGE ERRORS:\n' + errors.join('\n'));
  console.log('saved', out);
  ws.close();
  }
} finally {
  chrome.kill();
  await sleep(200);
  rmSync(profile, { recursive: true, force: true });
}
