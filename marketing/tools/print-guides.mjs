// Print the guides (guides/*.html) to PDF in marketing/print/ with headless Chromium (Page.printToPDF).
//
//   node marketing/tools/print-guides.mjs [--base http://127.0.0.1:8791/] [--cdp-port 9791]
//
// Each page sets its own paper with CSS @page: A4 for the mosque guide, the scanner card and the kit, A5 for the
// parent sheet. Output: marketing/print/{mosque,scanner,parent,kit}.pdf, plus mosque-kit.pdf: the whole kit in
// the order its intro page lists (intro, supervisor guide, Excel template, parent sheet, poster), joined with
// poppler's pdfseparate/pdfunite when they are installed. If nothing answers at --base, a static server for this
// checkout is started there and stopped at the end; Chromium runs with a fresh temporary profile.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, MKT, parseArgs, ensureServer, launch, sleep } from './lib/browser.mjs';

const a = parseArgs();
const base = String(a.base || 'http://127.0.0.1:8791/').replace(/\/?$/, '/');
const port = Number(a['cdp-port'] || 9791);
const OUT = join(MKT, 'print');
const PAGES = ['mosque', 'scanner', 'parent', 'kit'];
mkdirSync(OUT, { recursive: true });

const server = await ensureServer(base, ROOT);
const b = await launch({ chrome: process.env.CHROME_BIN || 'chromium', port });
const pages = {};
let failed = 0;
try {
  await b.send('Emulation.setEmulatedMedia', { media: 'print', features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  for (const name of PAGES) {
    await b.goto(`${base}guides/${name}.html`);
    // Lazy images below the fold: load them all before printing, then wait for fonts and every image.
    await b.evaluate(`(async () => {
      document.querySelectorAll('img[loading="lazy"]').forEach((img) => { img.loading = 'eager'; });
      await document.fonts.ready;
      await Promise.all([...document.images].map((img) => img.complete ? 0 : new Promise((r) => { img.addEventListener('load', r, { once: true }); img.addEventListener('error', r, { once: true }); })));
      return true;
    })()`);
    await sleep(300);
    const { data } = await b.send('Page.printToPDF', {
      printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false,
      paperWidth: 8.27, paperHeight: 11.69, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0,
    });
    const file = join(OUT, `${name}.pdf`);
    writeFileSync(file, Buffer.from(data, 'base64'));
    pages[name] = file;
    console.log(`  ✓ ${name}.pdf`);
  }
  if (b.errors.length) { console.log('page errors:', b.errors); failed++; }
} catch (err) {
  console.error(err);
  failed++;
} finally {
  await b.close();
  server.stop();
}

// The whole kit in one file: kit page 1 (intro), the mosque guide, kit page 2 (Excel), the parent sheet, kit page 3 (poster).
if (!failed) {
  try {
    const tmp = mkdtempSync(join(tmpdir(), 'fajr-kit-'));
    execFileSync('pdfseparate', [pages.kit, join(tmp, 'kit-%d.pdf')]);
    const kit = readdirSync(tmp).filter((f) => /^kit-\d+\.pdf$/.test(f)).sort((x, y) => parseInt(x.slice(4)) - parseInt(y.slice(4)));
    if (kit.length !== 3) console.log(`note: kit.pdf has ${kit.length} pages (expected 3: intro, Excel, poster)`);
    const at = (i) => join(tmp, kit[Math.min(i, kit.length - 1)]);
    execFileSync('pdfunite', [at(0), pages.mosque, at(1), pages.parent, at(2), join(OUT, 'mosque-kit.pdf')]);
    rmSync(tmp, { recursive: true, force: true });
    console.log('  ✓ mosque-kit.pdf');
  } catch (err) {
    console.log(`mosque-kit.pdf skipped (${err.code === 'ENOENT' ? 'pdfseparate/pdfunite not installed' : err.message})`);
  }
}
process.exit(failed ? 1 : 0);
