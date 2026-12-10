import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { devtoolsPage, DEVTOOLS_PORT_FLAG } from '../../tests/devtools.mjs';
import { encodeMosquePage } from '../../js/core/mosque-page.js';
import { socialEntries } from '../../js/core/social.js';
// Every site page at 320/360/390 px: nothing may spill past the screen edge (sideways scrollers excepted).
// Usage: node marketing/tools/site-layout.mjs [base=http://127.0.0.1:8765/]   (a static server on the checkout root)
const base = process.argv[2] || 'http://127.0.0.1:8765/';
// The mosque page (the card-back QR): a long name with every link, the name alone, and a broken link.
const mosqueFull = encodeMosquePage('جامع الإمام عبد الرحمن بن ناصر السعدي الكبير بحي النخيل', socialEntries({
  whatsapp: 'https://chat.whatsapp.com/KXz3Hd7aB1cD2eF3gH4iJ5', telegram: 'https://t.me/joinchat/AAAAAEXAMPLELONGINVITECODE1234567890',
  facebook: 'https://www.facebook.com/masjid.alrahman.alkabir.page.official', phone: '+966501234567' }));
const pages = ['about/', 'guides/', 'guides/mosque.html', 'guides/parent.html', 'guides/scanner.html', 'guides/kit.html', 'privacy.html', 'parent.html',
  `mosque/#${mosqueFull}`, `mosque/#${encodeMosquePage('مسجد النور', [])}`, 'mosque/#broken'];
const profile = mkdtempSync(join(tmpdir(), 'site-'));
const chrome = spawn(process.env.CHROME_BIN || 'chromium', ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', DEVTOOLS_PORT_FLAG, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
try {
  const st = await devtoolsPage(profile, { tries: 50 });
  const ws = new WebSocket(st.wsUrl); let id = 0; const pend = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
  await send('Page.enable');
  for (const w of [320, 360, 390]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: true });
    for (const p of pages) {
      await send('Page.navigate', { url: base + p }); await sleep(1800);
      const r = await ev(`(() => { const vw = document.documentElement.clientWidth; const off = [];
        for (const el of document.body.querySelectorAll('*')) {
          const s = getComputedStyle(el); const b = el.getBoundingClientRect();
          if (!b.width || s.visibility === 'hidden' || s.position === 'fixed' || el.closest('.sr-only,[hidden]')) continue;
          let p = el.parentElement, sc = false; for (; p && p !== document.body; p = p.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX)) { sc = true; break; }
          if (sc) continue;
          const px = Math.max(b.right - vw, -b.left); if (px > 1) off.push(el.tagName + '.' + (typeof el.className === 'string' ? el.className.trim().split(/\\s+/).join('.') : '') + ' ' + Math.round(px));
        } return { doc: document.documentElement.scrollWidth - vw, off: off.slice(0, 4) }; })()`);
      if (r.doc > 1 || r.off.length) { bad++; console.log('FAIL', w, p, JSON.stringify(r)); }
    }
  }
  ws.close();
} finally { chrome.kill(); await sleep(300); rmSync(profile, { recursive: true, force: true }); }
console.log(bad ? `SITE:FAIL ${bad}` : 'SITE:PASS');
