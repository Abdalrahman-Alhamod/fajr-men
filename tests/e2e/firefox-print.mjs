// Dev tool: prints the QR cards page with headless Firefox (WebDriver BiDi browsingContext.print, A4, margins 0)
// for each layout and decodes every card slot of the rasterized PDF like verify-ui does (Chromium-independent
// check of the print layout). Usage: node tests/e2e/firefox-print.mjs [baseUrl] [outDir]. Needs firefox + poppler.
// Prints FIREFOX-PRINT:PASS / FAIL.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const tools = await import('./qr-tools.mjs');
const layouts = await import('../../js/core/card-layouts.js');
const base = (process.argv[2] || 'http://127.0.0.1:8765/').replace(/\/?$/, '/');
const PDFTOPPM = spawnSync('pdftoppm', ['-v']).status === 0 ? 'pdftoppm' : existsSync('/usr/bin/pdftoppm') ? '/usr/bin/pdftoppm' : null;
if (!PDFTOPPM) { console.log('pdftoppm not found\nFIREFOX-PRINT:FAIL'); process.exit(1); }
let failed = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = process.argv[3] || mkdtempSync(join(tmpdir(), 'ff-print-'));
mkdirSync(out, { recursive: true });
const port = 9700 + Math.floor(Math.random() * 200);
const profile = mkdtempSync(join(tmpdir(), 'ffprof-'));
const ff = spawn('firefox', ['--headless', '--no-remote', '--remote-debugging-port', String(port), '--profile', profile, 'about:blank'], { stdio: 'ignore' });
let ws;
for (let i = 0; i < 100 && !ws; i++) {
  try { const w = new WebSocket(`ws://127.0.0.1:${port}/session`); await new Promise((res, rej) => { w.onopen = res; w.onerror = rej; }); ws = w; } catch { await sleep(200); }
}
let id = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, (m) => (m.type === 'error' ? rej(new Error(method + ': ' + m.error + ' ' + m.message)) : res(m.result))); ws.send(JSON.stringify({ id: i, method, params })); });
try {
  await send('session.new', { capabilities: {} });
  const ctx = (await send('browsingContext.getTree', {})).contexts[0].context;
  const ev = async (expr) => (await send('script.evaluate', { expression: expr, target: { context: ctx }, awaitPromise: true })).result;
  await send('browsingContext.navigate', { context: ctx, url: `${base}?seed=1#/cards`, wait: 'complete' });
  await sleep(4000);
  const k = 200 / 25.4;
  // TODO(Task 6): the five layout buttons ([data-layout], LAYOUT_KEYS) are gone; drive the size picker instead
  // ([data-size], [data-orient], [data-custom-w|h], see js/views/cards.js) over every preset × orientation and one
  // custom size, with perPage() for the page count. Until then this script fails loudly here.
  if (!layouts.LAYOUT_KEYS) throw new Error('not updated for the size picker yet (TODO Task 6)');
  for (const L of layouts.LAYOUT_KEYS) {
    await ev(`document.querySelector('[data-layout="${L}"]').click(); true`);
    await sleep(2000);
    const busy = await ev(`String(!!document.querySelector('.card-sheets[aria-busy]'))`);
    const r = await send('browsingContext.print', { context: ctx, background: false, margin: { top: 0, bottom: 0, left: 0, right: 0 }, page: { width: 21, height: 29.7 }, shrinkToFit: false });
    const pdf = join(out, `ff-${L}.pdf`);
    writeFileSync(pdf, Buffer.from(r.data, 'base64'));
    spawnSync(PDFTOPPM, ['-png', '-r', '200', pdf, join(out, `ff-${L}`)]);
    const pngs = readdirSync(out).filter((f) => f.startsWith(`ff-${L}-`) && f.endsWith('.png')).sort();
    const per = layouts.layoutOf(L).cols * layouts.layoutOf(L).rows;
    const got = []; let minMm = Infinity;
    for (const f of pngs) {
      const img = tools.decodePng(readFileSync(join(out, f)));
      for (const s of layouts.cardSlots(L)) {
        const d = tools.decodeQr(img, { x: s.x * k, y: s.y * k, w: s.w * k, h: s.h * k });
        if (d) { got.push(d.data); minMm = Math.min(minMm, tools.symbolPx(d.location) / k); }
      }
    }
    const pages = spawnSync('pdfinfo', [pdf], { encoding: 'utf8' }).stdout.match(/Pages:\s+(\d+)/)?.[1];
    const ok = Number(pages) === Math.ceil(25 / per) && got.length === 25 && new Set(got).size === 25 && minMm >= (layouts.layoutOf(L).minSymbolMm || 25);
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'} firefox ${L}: busy=${busy.value} pages=${pages} (want ${Math.ceil(25 / per)}) decoded=${got.length} unique=${new Set(got).size} minQR=${minMm.toFixed(1)}mm`);
  }
} catch (err) { failed++; console.log('FAIL firefox: ' + err.message); }
finally { try { await send('session.end'); } catch {} ff.kill(); }
console.log(failed ? 'FIREFOX-PRINT:FAIL' : 'FIREFOX-PRINT:PASS');
process.exit(failed ? 1 : 0);
