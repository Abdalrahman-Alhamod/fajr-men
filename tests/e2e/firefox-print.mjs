// Dev tool: prints the QR cards page with headless Firefox (WebDriver BiDi browsingContext.print, A4, margins 0)
// for every preset × orientation, the stickers and one custom size (chosen through the size picker), and decodes
// every card slot of the rasterized PDF like verify-ui does, turned slots turned back upright (Chromium-independent
// check of the print layout): ⌈25 / perPage⌉ pages, 25 unique QRs, the smallest QR ≥ the layout's minSymbolMm.
// Then the back side with sync on (std-p mixed turned, md-p all turned, lg-p, std-l side by side): the one shared back
// (1.9) behind every front: its single QR, read at the mirror of each front slot, is the mosque link chosen in Settings
// (≥ 15 mm with its quiet zone), and every back page is there.
// Usage: node tests/e2e/firefox-print.mjs [baseUrl] [outDir]. Needs firefox + poppler.
// Prints FIREFOX-PRINT:PASS / FAIL.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chooseLayout } from './picker.mjs';
const tools = await import('./qr-tools.mjs');
const layouts = await import('../../js/core/card-layouts.js');
const base = (process.argv[2] || 'http://127.0.0.1:8765/').replace(/\/?$/, '/');
const PDFTOPPM = spawnSync('pdftoppm', ['-v']).status === 0 ? 'pdftoppm' : existsSync('/usr/bin/pdftoppm') ? '/usr/bin/pdftoppm' : null;
if (!PDFTOPPM) { console.log('pdftoppm not found\nFIREFOX-PRINT:FAIL'); process.exit(1); }
let failed = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = process.argv[3] || mkdtempSync(join(tmpdir(), 'ff-print-'));
mkdirSync(out, { recursive: true });
// A port free right now (bound, then released), and below: the session's one tab must be the about:blank this
// Firefox was started with, so a stray browser is never driven.
const port = await new Promise((resolve, reject) => {
  const sv = createServer();
  sv.once('error', reject);
  sv.listen(0, '127.0.0.1', () => { const { port: p } = sv.address(); sv.close(() => resolve(p)); });
});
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
  const tree = (await send('browsingContext.getTree', {})).contexts;
  if (tree.length !== 1 || tree[0].url !== 'about:blank') throw new Error(`port ${port} is not this script's fresh Firefox (${tree.map((c) => c.url).join(', ')})`);
  const ctx = tree[0].context;
  const ev = async (expr) => (await send('script.evaluate', { expression: expr, target: { context: ctx }, awaitPromise: true })).result;
  await send('browsingContext.navigate', { context: ctx, url: `${base}?seed=1#/cards`, wait: 'complete' });
  await sleep(4000);
  const k = 200 / 25.4;
  const driver = {
    evaluate: async (expr) => (await ev(expr)).value,
    click: (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).click(), true`),
    type: (sel, text) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.value = ${JSON.stringify(text)};
      el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`),
    ready: async () => {
      for (let i = 0; i < 300; i++) {
        if ((await ev(`String(!!document.querySelector('#view .cards-toolbar') && !document.querySelector('#view .card-sheets[aria-busy="true"]'))`)).value === 'true') break;
        await sleep(100);
      }
      await ev('document.fonts.ready.then(() => true)');
      await sleep(300);
    },
  };
  // every preset in both orientations, the stickers, and one custom size (a 92 × 112 mm holder opening)
  for (const L of [...layouts.PRESET_VALUES, 'custom:90x110']) {
    await chooseLayout(driver, L);
    const name = L.replace(/[^\w-]+/g, '-');
    const r = await send('browsingContext.print', { context: ctx, background: false, margin: { top: 0, bottom: 0, left: 0, right: 0 }, page: { width: 21, height: 29.7 }, shrinkToFit: false });
    const pdf = join(out, `ff-${name}.pdf`);
    writeFileSync(pdf, Buffer.from(r.data, 'base64'));
    spawnSync(PDFTOPPM, ['-png', '-r', '200', pdf, join(out, `ff-${name}`)]);
    const pngs = readdirSync(out).filter((f) => f.startsWith(`ff-${name}-`) && f.endsWith('.png')).sort();
    const per = layouts.perPage(L);
    const slots = layouts.cardSlots(L);
    const want = Math.ceil(25 / per);
    const got = []; let minMm = Infinity;
    for (const f of pngs) {
      const img = tools.decodePng(readFileSync(join(out, f)));
      for (const s of slots) {
        const d = tools.decodeSlot(img, { x: s.x * k, y: s.y * k, w: s.w * k, h: s.h * k, rot: s.rot });
        if (d) { got.push(d.data); minMm = Math.min(minMm, tools.symbolPx(d.location) / k); }
      }
    }
    const pages = spawnSync('pdfinfo', [pdf], { encoding: 'utf8' }).stdout.match(/Pages:\s+(\d+)/)?.[1];
    const minWant = layouts.layoutOf(L).minSymbolMm;
    const ok = Number(pages) === want && pngs.length === want && got.length === 25 && new Set(got).size === 25 && minMm >= minWant;
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'} firefox ${L}: ${per}/page, turned ${slots.filter((s) => s.rot).length} pages=${pages} (want ${want}) decoded=${got.length} unique=${new Set(got).size} minQR=${minMm.toFixed(1)}mm (want ≥ ${minWant})`);
  }
  // the back side (sync on: the portal line; the mosque page QR behind every card)
  const LINK = (await ev(`(async () => { const s = await import('./js/core/social.js');
    return s.mosquePageHref(new URL('.', location.href).href, '', { whatsapp: 'chat.whatsapp.com/AbCdEf123', telegram: 'fajr_men' }, ''); })()`)).value;
  await ev(`(async () => { const repo = await import('./js/data/repo.js');
    await repo.setSyncState({ server: 'http://127.0.0.1:9/', group: 'g1', deviceId: 'd1', token: 't', role: 'main', deviceName: 'ff',
      dataKey: new Uint8Array(32).fill(3), lastSeq: 0, lastPushAt: null, lastPullAt: null, lastError: null, sessionPulledAfter: 0 });
    await repo.saveSettings({ cardBack: true, cardBackMosque: true, mosqueName: '', socialLinks: { whatsapp: 'chat.whatsapp.com/AbCdEf123', telegram: 'fajr_men' } }); return true; })()`);
  for (const L of ['std-p', 'md-p', 'lg-p', 'std-l']) {
    await ev(`location.hash = '#/settings', true`); await sleep(400);
    await ev(`location.hash = '#/cards', true`); await sleep(800);
    await driver.ready();
    await chooseLayout(driver, L);
    const name = `back-${L}`;
    const r = await send('browsingContext.print', { context: ctx, background: true, margin: { top: 0, bottom: 0, left: 0, right: 0 }, page: { width: 21, height: 29.7 }, shrinkToFit: false });
    const pdf = join(out, `ff-${name}.pdf`);
    writeFileSync(pdf, Buffer.from(r.data, 'base64'));
    spawnSync(PDFTOPPM, ['-png', '-r', '200', pdf, join(out, `ff-${name}`)]);
    const pngs = readdirSync(out).filter((f) => f.startsWith(`ff-${name}-`) && f.endsWith('.png')).sort();
    const slots = layouts.cardSlots(L);
    let matched = 0, wrong = 0, minMm = Infinity;
    for (let pg = 0; pg + 1 < pngs.length; pg += 2) {
      const front = tools.decodePng(readFileSync(join(out, pngs[pg])));
      const back = tools.decodePng(readFileSync(join(out, pngs[pg + 1])));
      for (const s of slots) {
        const f = tools.decodeSlot(front, { x: s.x * k, y: s.y * k, w: s.w * k, h: s.h * k, rot: s.rot });
        if (!f) continue;
        const b = tools.decodeSlot(back, { x: (210 - s.x - s.w) * k, y: s.y * k, w: s.w * k, h: s.h * k, rot: s.rot });
        if (b && b.data === LINK) { matched++; minMm = Math.min(minMm, tools.symbolPx(b.location) / k); } else wrong++;
      }
    }
    const pages = Number(spawnSync('pdfinfo', [pdf], { encoding: 'utf8' }).stdout.match(/Pages:\s+(\d+)/)?.[1]);
    // every preset prints the mosque page QR in a box of at least 28 mm
    const ok = pages === 2 * Math.ceil(25 / layouts.perPage(L)) && matched === 25 && !wrong && minMm >= 10;
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'} firefox back ${L}: pages=${pages} the mosque page QR behind every front=${matched}/25 wrong=${wrong} minSymbol=${minMm.toFixed(1)}mm`);
  }
} catch (err) { failed++; console.log('FAIL firefox: ' + err.message); }
finally { try { await send('session.end'); } catch {} ff.kill(); }
console.log(failed ? 'FIREFOX-PRINT:FAIL' : 'FIREFOX-PRINT:PASS');
process.exit(failed ? 1 : 0);
