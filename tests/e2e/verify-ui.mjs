// Dev tool: end-to-end UI verification of the running app in headless Chromium via CDP (no deps).
// Usage: node tests/e2e/verify-ui.mjs [baseUrl=http://127.0.0.1:8765/] [outDir]
//   env OUT_DIR (screenshots/PDFs; default: a new temp dir), ONLY=sweep,flows,qr,logo,wa,a11y,setup,matrix,backdate,pages,import,roles,parent (subset
//   of phases), MATRIX=calendars,boundaries,shapes,cards,layout (subset of the matrix phase),
//   CHROME_BIN (browser binary; default chromium).
// Needs a static server for the repo (e.g. python3 tests/serve.py 8765), `chromium` and `pdftoppm` (poppler) to
// rasterize the printed PDFs; without pdftoppm the run FAILS unless SKIP_PDF=1 is set.
//
// Phases:
//  sweep — every route at 390×844 light, 390×844 dark and 1280×800 with demo data (?seed=1), plus every route
//          on an empty database. Fails on page JS errors, horizontal overflow, untranslated Latin digits in
//          RTL text and a missing page title. Screenshots are saved for manual review.
//  flows — add a student with a photo, manual attendance updating scan/today/honor/reports, delete, theme
//          switch, backup export → reset → merge restore → replace restore.
//  qr    — the size picker (recommended size first, «مقاسات أخرى», a custom size refused and accepted; 390/1280,
//          light/dark screenshots), a print preview of std-p, std-l, lg-p and a custom size and the back side on a
//          mixed sheet (screen and printed page screenshots, cards on their turned/mirrored slots), then QR card export for the layouts std-p, md-p, wide-l, std-l and stickers
//          × {all, one halaqa, no halaqa,
//          3 hand-picked through the selection sheet, single ?id}: DOM sheets/counts/no name-QR overlap, every
//          card SVG and the print-emulated screenshot decode; the real printed PDF has ceil(n/perPage) A4 pages,
//          is rasterized at 200 dpi and every slot (geometry from js/core/card-layouts.js) is decoded in node
//          with the vendored jsQR = expected set from the database, with the printed QR symbol ≥ 25 mm. Dark
//          theme prints identically. The ZIP button's archive (25 PNGs ≥ 1200 px, names, CRCs) is parsed and
//          every PNG decoded in node; the single-card PNG download/share decode at full and 50% size; a
//          300-student run records preview/PDF/ZIP times and checks nothing crashes.
//  logo  — mosque identity: uploads a generated PNG logo through the real settings file input
//          (CDP DOM.setFileInputFiles), checks storage (512px PNG), the light/dark previews, the side-rail and
//          top-bar brand, the honor board, reports header, Excel title row, backup data URL, every QR card
//          (logo in the header, QRs still decode on screen and in print) and the share/board PNGs (logo badge
//          pixel, QR decodes at full and half size); then a white logo (night plate), a rejected non-image,
//          and removal through the UI.
//  wa    — WhatsApp: «إرسال عبر واتساب» on today / honor (both boards) / reports / single card / student page at
//          390 light/dark and 1280 (screenshots), payloads through real taps with stubbed navigator.share/canShare
//          and window.open (PNG/xlsx files + text; desktop fallback = download + wa.me chooser link), the parent
//          flow (choices, country-code dialog once → saved → wa.me/<intl>, custom template), a student without
//          a number (disabled + hint), settings validation/template chip/reset and the backup file.
//  a11y  — accessibility audit of every route at 390×844 (light and dark) and 1280×800 plus the open dialogs
//          (confirm, student picker): every button/link/field has an accessible name, no positive tabindex,
//          every <img> has alt and every role="img" a label, touch targets ≥ 44×44 px (the ::after hit area
//          counts; inline text links are exempt), html lang/dir; then keyboard: focus lands on the view after
//          navigation, the skip link shows when focused, and up to 20 Tab stops are each visible with a focus ring.
//  setup — «تجهيز البرنامج» (1.7.0) at 390/1280 × light/dark: a fresh install opened on its start address lands on
//          #/setup with the nav in its order; the checklist empty («٠ من ٤», the join offer), half done (name + 3
//          students, «٢ من ٤») and done («لن نستخدم الصور» + «تم», «البرنامج جاهز» «٤ من ٤»); the join offer opens the
//          camera on the sync tab and drops the flag; the settings row «تجهيز البرنامج» «N من ٤»; «إخفاء قائمة التجهيز».
//          The a11y audit, overflow and Latin digits on each. Screenshots in setup/.
//  matrix — option combinations, expectations computed in node independently of the app (Intl Umm al-Qura dates,
//          counts from the raw IndexedDB rows): theme light/dark/auto × calendar hijri/greg × offset −1/0/+1 (today,
//          honor month/week/previous, reports, student calendar = month range); the same on month/year boundaries
//          with a fake clock, plus an offset/calendar change inside the running app; period × halaqa all/one/none on
//          honor (both tabs), reports and today vs the DB, WhatsApp texts and every Excel workbook (python3 zipfile:
//          RTL, no Arabic-Indic digit, row counts, per-student figures); empty DB, one student without optional
//          fields, student registered today, deleted student (nowhere: lists, boards, reports, Excel, cards, ZIP,
//          WhatsApp), non-session-day attendance, reset → merge → replace, 300 students; logo × card layouts;
//          every route at 320/360/390/1280 without overflow or overlapping headers/controls, plus the portal's home and
//          add screen (parent/, parent/#add).
//  backdate — back-dated bulk attendance («تعديل حضور هذا اليوم»): a student added through the form with a past
//          registration date (future refused); 7 days ago: 5 students marked (one registered after that day → its
//          registration moves back after the confirmation) and one unmarked, then today / honor / reports / the
//          student calendar / the Excel log («يدوي», no time) = the raw DB through the independent model; a
//          non-session day 40 days ago becomes a session day (notice first); future dates blocked (date picker,
//          deep link, repository); the scan picker's «تسجيل لتاريخ سابق» link. Screenshots of the edit mode at
//          390 light/dark and 1280.
//  pages — shared boards as pages: databases of 1, 15, 16, 100 and 300 students all present today, at 15 and 10
//          students per image (the setting): the «مشاركة» dialog of today / honor participants / honor top (ties pull
//          in everyone) shares ceil(n/N) PNGs, each 1080 wide and ≤ 1920 tall; the renderer's pages (fed from the raw
//          DB) hold every present student exactly once, none shortened with «…»; the WhatsApp text names them all;
//          «إرسال كملف PDF» gives an A4 PDF with one page per image (pdfinfo), images ≥ 200 dpi (pdfimages), page 1
//          rasterized for review. Screenshots: the dialog at 390 light/dark and 1280, the 100-student pages.
//  import — the students sort select («آخر تعديل»: a just-edited student first with «عُدّل الآن»; the order
//          kept after a reload) and the import page: step 1, then a generated xlsx set on the real file input
//          (CDP DOM.setFileInputFiles) → the preview's summary and statuses, the mapping selects opened; the a11y
//          audit on each state. Screenshots at 390/1280 × light/dark.
//  roles — device roles against a local dev sync server (tests/server/dev-server.mjs, started here): a main phone
//          (demo data) creates the group and a second phone joins with a «ماسح» invite. At 390/1280 × light/dark:
//          the scanner's students page (no add/import/quick photos), student page (no «تعديل»/«حذف»), edit route
//          (the notice «هذا الجهاز للمسح فقط…»), settings (the notice above what stays editable) and sync tab; the
//          main's device list (the «ماسح» badge, «جعله مشرفاً») and its invite dialog with «ماسح» chosen. The a11y
//          audit, overflow and Latin digits on each. Screenshots in roles/.
//  parent — the parent portal (1.9.0) against a local dev sync server: a main phone (demo data) creates the group and
//          publishes (pids from the card text). Settings → «المزامنة» → «بوابة الأهل» (the line, the link with #s= for
//          this server, «مشاركة الرابط» «نسخ الرابط» «عرض الرمز») and its QR dialog (large, whole on screen, decodes to
//          the link, «إغلاق») at 320/360/390/1280 × light/dark; Settings → «الصور والبطاقات» → «رمز صفحة المسجد على
//          ظهر البطاقة» and «فتح الصفحة» (1.10.0); the cards page with the back on at 360 light/dark and 1280: one
//          shared back behind every card with one QR (the mosque page mosque/#…, decoded off a 3× screenshot), «تابع
//          حضور ابنك: بوابة الأهل» and the short link, no parent QR option. Then the portal (parent/#s=…) in a second
//          browser at 320/360/390/1280 × light/dark: empty, add (fake camera), a child added from a photo of its card
//          (the confirmation with every detail, then «نعم، هذا ابني»), home with two children and their avatars, the
//          removal confirmation, a card with no data, offline with the cached child and with nothing cached, a card
//          BACK scanned (the mosque page with four link buttons, «مسجدكم» on the home, a back with no links), and the
//          standalone mosque/ page (full, no links). The a11y audit and the overflow (every element against the
//          viewport) and Latin-digit audits on each. Screenshots in parent/{settings,cards,portal}/.
// Prints a PASS/FAIL line per check and VERIFY:PASS / VERIFY:FAIL at the end.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { writeFileSync, readFileSync, mkdtempSync, rmSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chooseLayout as pickLayout } from './picker.mjs';
import { devtoolsPage, DEVTOOLS_PORT_FLAG } from '../devtools.mjs';

const base = (process.argv[2] || process.env.BASE || 'http://127.0.0.1:8765/').replace(/\/?$/, '/');
const outDir = process.argv[3] || process.env.OUT_DIR || mkdtempSync(join(tmpdir(), 'verify-ui-'));
mkdirSync(outDir, { recursive: true });
const only = new Set((process.env.ONLY || 'sweep,flows,qr,logo,wa,a11y,setup,matrix,backdate,pages,import,tools,roles,parent').split(',').map((s) => s.trim()));
const CHROME = process.env.CHROME_BIN || 'chromium';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  return !!ok;
}
const warnings = [];
function warn(msg) { warnings.push(msg); console.log('WARN ' + msg); }

// ---------------------------------------------------------------- browser ----------------------------------
async function launch({ flags = [] } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'verify-prof-'));
  const downloads = mkdtempSync(join(tmpdir(), 'verify-dl-'));
  const proc = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required',
    DEVTOOLS_PORT_FLAG, `--user-data-dir=${profile}`, ...flags, 'about:blank'], { stdio: 'ignore' });
  // Its own port (DevToolsActivePort in its fresh profile) and its own about:blank page: never a stray browser.
  const wsUrl = (await devtoolsPage(profile, { tries: 80 }))?.wsUrl;
  if (!wsUrl) throw new Error(`${CHROME} did not start`);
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
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon/.test(m.params.entry.url || '')) errors.push(`${m.params.entry.text} ${m.params.entry.url || ''}`);
    for (const l of listeners) l(m);
  });
  const send = (method, params = {}) => Promise.race([
    new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    sleep(60000).then(() => { throw new Error(`CDP timeout: ${method}`); }),
  ]);
  await send('Runtime.enable');
  await send('Page.enable');
  // The page always counts as focused: a headless window can lose OS focus (e.g. after a download), and then
  // :focus styles stop applying although document.activeElement is right.
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Log.enable');
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: true });

  let metrics = null;
  const b = {
    send, errors, downloads,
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
    async viewport(width, height, { dark = false, print = false, scale = 1 } = {}) {
      metrics = { width, height, deviceScaleFactor: scale, mobile: width < 700 };
      await send('Emulation.setDeviceMetricsOverride', metrics);
      await send('Emulation.setEmulatedMedia', { media: print ? 'print' : '', features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    },
    async goto(url) {
      await send('Page.navigate', { url });
      await b.waitFor(`document.readyState === 'complete'`);
    },
    async hash(hash) {
      await b.evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
      await b.waitFor(`location.hash === ${JSON.stringify(hash)} || location.hash === ${JSON.stringify(encodeURI(hash))}`, 3000);
      await b.settled();
    },
    /** Shell rendered, no boot spinner, view has content and no pending modal animation. */
    async settled(extra = 500) {
      await b.waitFor(`!!document.querySelector('#nav-items .nav-item') && !document.querySelector('#view .boot')
        && document.querySelector('#view').children.length > 0 && !document.querySelector('#view [aria-busy="true"]')`);
      await b.evaluate('document.fonts.ready.then(() => true)');
      await sleep(extra);
    },
    async click(selector) {
      const rect = await b.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        const panel = el.closest('[data-settings-panel][hidden]'); // settings: open the tab holding the element first
        if (panel) document.querySelector('[data-settings-tab="' + panel.dataset.settingsPanel + '"]')?.click();
        el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect();
        const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, hit: !!t && (t === el || el.contains(t)), by: t ? (t.className || t.tagName) + ' ' + (t.textContent || '').trim().slice(0, 40) : null }; })()`);
      if (!rect) throw new Error(`click: no element ${selector}`);
      if (!rect.hit) throw new Error(`click: ${selector} is covered by another element (${rect.by})`);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await send('Input.dispatchMouseEvent', { type, x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
      }
      await sleep(150);
    },
    async type(selector, text) {
      await b.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
        const panel = el.closest('[data-settings-panel][hidden]'); // settings: open the tab holding the field first
        if (panel) document.querySelector('[data-settings-tab="' + panel.dataset.settingsPanel + '"]')?.click();
        el.focus(); el.select?.(); return true; })()`);
      await send('Input.insertText', { text });
      await sleep(100);
    },
    // Full-page shots grow the viewport to the document height instead of using captureBeyondViewport, which
    // paints RTL pages shifted (Chromium draws the left half blank when the content fits the viewport).
    // `measure` (an expression) is evaluated with the enlarged viewport, right before the capture.
    async screenshot(file, { full = false, measure = null } = {}) {
      let restore = null;
      let measured = null;
      if (full) {
        const [w, h, vw, vh] = await b.evaluate('[document.documentElement.scrollWidth, document.documentElement.scrollHeight, innerWidth, innerHeight]');
        if (h > vh) {
          restore = metrics;
          await send('Emulation.setDeviceMetricsOverride', { ...metrics, width: Math.max(w, vw), height: h });
          await sleep(300);
        }
      }
      if (measure) measured = await b.evaluate(measure);
      const r = await send('Page.captureScreenshot', { format: 'png' });
      if (restore) { await send('Emulation.setDeviceMetricsOverride', restore); await sleep(200); }
      if (file) writeFileSync(file, Buffer.from(r.data, 'base64'));
      return measure ? { data: r.data, measured } : r.data;
    },
    async close() {
      try { ws.close(); } catch {}
      proc.kill();
      await sleep(250);
      rmSync(profile, { recursive: true, force: true });
      rmSync(downloads, { recursive: true, force: true });
    },
  };
  return b;
}

const SEED_ROUTE = (hash) => `${base}?seed=1${hash}`;
const fileName = (s) => s.replace(/^#\/?/, '').replace(/[^\w؀-ۿ=-]+/g, '-').replace(/^-|-$/g, '') || 'root';

// In-page audit of the rendered view (run after each screenshot).
const AUDIT = `(() => {
  const out = { overflow: 0, latin: [], clipped: [], title: document.getElementById('page-title')?.textContent.trim() || '' };
  out.overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth; // (mobile innerWidth grows with overflow)
  const roots = [document.getElementById('view'), document.getElementById('topbar'), document.getElementById('nav')].filter(Boolean);
  const isVisible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && !el.closest('.sr-only,[hidden],[aria-hidden="true"]'); };
  for (const root of roots) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) {
      const t = n.textContent.replace(/\\bA4\\b/g, ''); const el = n.parentElement; // "A4" is a paper size, not a number
      if (!/[0-9]/.test(t) || !el || el.closest('[dir="ltr"],input,textarea,script,style,svg,code,kbd,.input-ltr')) continue;
      if (!isVisible(el)) continue;
      out.latin.push(t.trim().slice(0, 60));
    }
    for (const el of root.querySelectorAll('*')) {
      if (!el.childNodes.length || [...el.childNodes].some((c) => c.nodeType === 1 && c.textContent.trim())) continue;
      if (!el.textContent.trim() || !isVisible(el)) continue;
      const s = getComputedStyle(el);
      const ell = s.textOverflow === 'ellipsis';
      if (!ell && (el.scrollWidth > el.clientWidth + 1 && /hidden|clip/.test(s.overflowX))) out.clipped.push(el.className + ': ' + el.textContent.trim().slice(0, 40));
    }
  }
  // The page width alone misses overflow that a clipping ancestor hides (1.8.0: the cards screen spilled 11px at 360 while
  // the document stayed 360 wide). So also measure every visible element against the viewport, except inside a
  // horizontal scroller (tables, chip rows), where sliding past the edge is the design.
  const vw = document.documentElement.clientWidth; const off = [];
  for (const root of roots) {
    for (const el of root.querySelectorAll('*')) {
      // .sheet-frame: the print preview, where the A4 sheet is scaled (and zoomed to one card) inside a clipping frame.
      if (!isVisible(el) || getComputedStyle(el).position === 'fixed' || el.closest('.sheet-frame')) continue;
      let p = el.parentElement; let scroller = false;
      for (; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX)) { scroller = true; break; }
      if (scroller) continue;
      const r = el.getBoundingClientRect(); const px = Math.max(r.right - vw, -r.left);
      if (px > 1) off.push({ px: Math.round(px), what: el.tagName + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/).join('.') : '') });
    }
  }
  out.offscreen = off.slice(0, 5).map((o) => o.what + ' ' + o.px + 'px');
  out.overflow = Math.max(out.overflow, ...off.map((o) => o.px));
  return out;
})()`;

// ---------------------------------------------------------------- phase: sweep -----------------------------
const ROUTES = ['#/scan', '#/students', '#/students/new', '#/students/import', '#/students/photos', '#/student/FAJR22', '#/student/FAJR22/edit', '#/today',
  '#/honor', '#/honor?tab=top', '#/reports', '#/cards', '#/cards?id=FAJR22', '#/settings', '#/settings?tab=sync', '#/setup', '#/install'];
const CONFIGS = [
  { name: '390-light', w: 390, h: 844, dark: false },
  { name: '390-dark', w: 390, h: 844, dark: true },
  { name: '1280', w: 1280, h: 800, dark: false },
  { name: '360-light', w: 360, h: 740, dark: false }, // small phones: overflow/clipping only
];

async function sweepOne(b, label, conf, routes) {
  const dir = join(outDir, 'sweep', label);
  mkdirSync(dir, { recursive: true });
  let shots = 0;
  for (const hash of routes) {
    const errsBefore = b.errors.length;
    await b.hash(hash);
    if (hash.startsWith('#/honor')) await sleep(300);
    const file = join(dir, `${fileName(hash)}.png`);
    await b.screenshot(file, { full: true });
    shots++;
    const a = await b.evaluate(AUDIT);
    const errs = b.errors.slice(errsBefore);
    const problems = [];
    if (errs.length) problems.push('JS errors: ' + errs.join(' | '));
    if (a.overflow > 1) problems.push(`horizontal overflow ${a.overflow}px`);
    if (!a.title) problems.push('empty page title');
    if (a.latin.length) problems.push('Latin digits: ' + JSON.stringify(a.latin.slice(0, 5)));
    if (a.clipped.length) warn(`${label} ${hash}: clipped text ${JSON.stringify(a.clipped.slice(0, 4))}`);
    check(`sweep ${label} ${hash}`, !problems.length, problems.join('; '));
  }
  return shots;
}

async function phaseSweep() {
  let total = 0;
  for (const conf of CONFIGS) {
    const b = await launch();
    try {
      await b.viewport(conf.w, conf.h, { dark: conf.dark });
      await b.goto(SEED_ROUTE('#/scan'));
      await b.settled();
      // errors thrown while the page loads (boot, seed, first view) are counted too, not only per route
      check(`sweep ${conf.name}: no JS errors during page load`, !b.errors.length, b.errors.join(' | '));
      const n = await b.evaluate(`import('/js/data/repo.js').then((m) => m.listStudents()).then((s) => s.length)`);
      check(`sweep ${conf.name}: demo data seeded`, n === 25, `${n} students`);
      await b.hash('#/students'); // (the scan view is always dark)
      const theme = await b.evaluate(`document.documentElement.dataset.theme`);
      check(`sweep ${conf.name}: theme follows the system`, theme === (conf.dark ? 'dark' : 'light'), theme);
      const nav = await b.evaluate(NAV_SHOWN);
      check(`sweep ${conf.name}: nav order ${conf.w < 700 ? 'المسح · اليوم · الطلاب · الشرف · التقارير' : '+ بطاقات QR · الإعدادات'}`,
        JSON.stringify(nav) === JSON.stringify(conf.w < 700 ? NAV_PHONE : NAV_DESKTOP), JSON.stringify(nav));
      total += await sweepOne(b, conf.name, conf, ROUTES);
    } finally { await b.close(); }
  }
  // Empty database (fresh profile, no seed): empty states on every screen.
  for (const conf of [CONFIGS[0], CONFIGS[2]]) { // empty database
    const b = await launch();
    try {
      await b.viewport(conf.w, conf.h, { dark: conf.dark });
      await b.goto(base + '#/scan');
      await b.settled();
      check(`sweep empty-${conf.name}: no JS errors during page load`, !b.errors.length, b.errors.join(' | '));
      total += await sweepOne(b, `empty-${conf.name}`, conf, [...ROUTES, '#/cards?halaqa=']);
    } finally { await b.close(); }
  }
  console.log(`sweep: ${total} screenshots in ${join(outDir, 'sweep')}`);
}

// ---------------------------------------------------------------- phase: flows -----------------------------
const text = (b, sel) => b.evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent.trim() ?? null`);
const toWestern = (s) => String(s ?? '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const num = (s) => Number(toWestern(s).replace(/[^\d]/g, '') || NaN);

async function modalAction(b, value) {
  const sel = `.modal-overlay:last-child .modal [data-action="${value}"]`;
  if (!await b.waitFor(`!!document.querySelector(${JSON.stringify(sel)}) && !document.querySelector(${JSON.stringify(sel)}).disabled`, 5000)) throw new Error(`modal action ${value} not found/enabled`);
  await sleep(250); // entry animation
  await b.click(sel);
  await sleep(300);
}

async function counters(b, name) {
  const out = {};
  await b.hash('#/scan');
  out.scan = num(await text(b, '[data-scan-count]'));
  await b.hash('#/today');
  out.today = num(await text(b, '.day-count-num'));
  out.todayHas = await b.evaluate(`[...document.querySelectorAll('#view .present-tile, #view .list-title, #view .tile-name')].some((e) => e.textContent.includes(${JSON.stringify(name)}))`);
  await b.hash('#/honor?tab=participants');
  out.honorTiles = await b.evaluate(`document.querySelectorAll('#view .board-tile').length`);
  out.honorHas = await b.evaluate(`[...document.querySelectorAll('#view .tile-name')].some((e) => e.textContent.includes(${JSON.stringify(name)}))`);
  await b.hash('#/reports');
  out.reportRows = await b.evaluate(`document.querySelectorAll('#view .report-row').length`);
  out.reportPresent = await b.evaluate(`(() => { const r = [...document.querySelectorAll('#view .report-row')].find((tr) => tr.querySelector('.report-name')?.textContent === ${JSON.stringify(name)});
    return r ? r.querySelector('.col-num.is-present').textContent : null; })()`);
  return out;
}

async function phaseFlows() {
  const b = await launch();
  const dir = join(outDir, 'flows');
  mkdirSync(dir, { recursive: true });
  try {
    await b.viewport(390, 844);
    await b.goto(SEED_ROUTE('#/students'));
    await b.settled();
    const NAME = 'مؤمن هانئ التجريبي';

    // --- add a student with a photo ---
    await b.hash('#/students/new');
    await b.type('#view form input[type="text"]', NAME);
    const photoSet = await b.evaluate(`(async () => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 480;
      const x = c.getContext('2d'); x.fillStyle = '#2a6'; x.fillRect(0, 0, 640, 480); x.fillStyle = '#fd4'; x.beginPath(); x.arc(320, 240, 150, 0, 7); x.fill();
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
      const input = document.querySelector('#view input[type="file"]');
      const dt = new DataTransfer(); dt.items.add(new File([blob], 'face.jpg', { type: 'image/jpeg' }));
      input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
      return true; })()`);
    const photoShown = photoSet && await b.waitFor(`!!document.querySelector('#view .photo-preview img')`, 5000);
    check('flow: photo picked shows a preview', photoShown);
    await b.screenshot(join(dir, '01-new-student-with-photo.png'));
    await b.click('#view form button[type="submit"]');
    await b.waitFor(`/^#\\/student\\//.test(location.hash)`, 5000);
    await b.settled();
    const newId = await b.evaluate(`decodeURIComponent(location.hash.split('/')[2] || '')`);
    const saved = await b.evaluate(`import('/js/data/repo.js').then((m) => m.getStudent(${JSON.stringify(newId)})).then((s) => s && { name: s.name, photo: s.photo instanceof Blob ? s.photo.size : 0 })`);
    check('flow: student saved with photo', saved && saved.name === NAME && saved.photo > 0, JSON.stringify(saved));
    await b.screenshot(join(dir, '02-student-detail.png'));
    await b.hash('#/students');
    const inList = await b.evaluate(`[...document.querySelectorAll('#view .list-title')].some((e) => e.textContent === ${JSON.stringify(NAME)})`);
    const hasImg = await b.evaluate(`(() => { const t = [...document.querySelectorAll('#view .list-title')].find((e) => e.textContent === ${JSON.stringify(NAME)}); return !!t?.closest('.list-item')?.querySelector('img'); })()`);
    check('flow: new student appears in the list with photo', inList && hasImg);
    await b.type('#view input[type="search"]', 'مومن هاني'); // hamza-folded search
    await sleep(500);
    const found = await b.evaluate(`[...document.querySelectorAll('#view .list-title')].map((e) => e.textContent)`);
    check('flow: search folds ؤ/ئ', found.length === 1 && found[0] === NAME, JSON.stringify(found));

    // --- manual attendance → counters everywhere ---
    const before = await counters(b, NAME);
    await b.hash('#/scan');
    await b.click('#view [data-manual]');
    await b.waitFor(`!!document.querySelector('.modal [data-student]')`, 5000);
    await b.type('.modal input[type="search"]', 'التجريبي');
    await sleep(500);
    await b.click(`.modal [data-student="${newId}"]`);
    await sleep(800);
    // a confirm step may follow the pick
    if (await b.evaluate(`!!document.querySelector('.modal [data-action="confirm"]')`)) await modalAction(b, 'confirm');
    await b.waitFor(`document.querySelector('[data-scan-count]').textContent !== ${JSON.stringify(String(before.scan))}`, 4000);
    await b.screenshot(join(dir, '03-scan-after-manual.png'));
    const after = await counters(b, NAME);
    check('flow: manual attendance updates scan counter', after.scan === before.scan + 1, `${before.scan} → ${after.scan}`);
    check('flow: manual attendance updates today report', after.today === before.today + 1 && after.todayHas, `${before.today} → ${after.today}, listed=${after.todayHas}`);
    check('flow: manual attendance updates honor board', after.honorTiles === before.honorTiles + 1 && after.honorHas, `${before.honorTiles} → ${after.honorTiles}`);
    check('flow: manual attendance updates reports', before.reportPresent === '٠' && after.reportPresent === '١', `${before.reportPresent} → ${after.reportPresent}`);
    await b.hash('#/today');
    await b.screenshot(join(dir, '04-today-after-manual.png'), { full: true });

    // --- delete the student ---
    await b.hash(`#/student/${newId}`);
    await b.click('#view .action-danger');
    await modalAction(b, 'confirm');
    await b.waitFor(`location.hash === '#/students'`, 5000);
    await b.settled();
    const gone = await b.evaluate(`![...document.querySelectorAll('#view .list-title')].some((e) => e.textContent === ${JSON.stringify(NAME)})`);
    const afterDel = await counters(b, NAME);
    check('flow: deleted student leaves list and counters', gone && afterDel.scan === before.scan && afterDel.today === before.today
      && afterDel.honorTiles === before.honorTiles && afterDel.reportRows === before.reportRows - 1 && afterDel.reportPresent === null,
    JSON.stringify(afterDel));
    await b.hash('#/cards');
    check('flow: deleted student has no card', await b.evaluate(`!document.querySelector('.qr-card[data-id="${newId}"]') && document.querySelectorAll('.qr-card').length === 25`));

    // --- theme switch ---
    await b.hash('#/settings');
    for (const pref of ['dark', 'light', 'auto']) {
      await b.click(`#view [data-theme-pref="${pref}"]`);
      await sleep(400);
      const t = await b.evaluate('document.documentElement.dataset.theme');
      const stored = await b.evaluate(`import('/js/data/repo.js').then((m) => m.getSettings()).then((s) => s.theme)`);
      check(`flow: theme ${pref}`, (pref === 'auto' ? t === 'light' : t === pref) && stored === pref, `data-theme=${t}, saved=${stored}`);
      if (pref === 'dark') await b.screenshot(join(dir, '05-settings-dark.png'));
    }

    // --- backup export → reset → merge → replace ---
    const snapshot = `import('/js/data/repo.js').then(async (m) => ({ s: (await m.listStudents()).length, a: (await m.listAttendance()).length }))`;
    const start = await b.evaluate(snapshot);
    const waitDownload = async (since) => {
      for (let i = 0; i < 100; i++) {
        const files = readdirSync(b.downloads).filter((f) => !f.endsWith('.crdownload') && !since.includes(f));
        if (files.length) { await sleep(200); return join(b.downloads, files[0]); }
        await sleep(100);
      }
      return null;
    };
    let seen = readdirSync(b.downloads);
    await b.click('#view [data-act="backup"]');
    const backupFile = await waitDownload(seen);
    let backup = null;
    try { backup = JSON.parse(readFileSync(backupFile, 'utf8')); } catch {}
    check('flow: backup export downloads a valid file', backup && backup.students?.filter((s) => !s.deleted).length === start.s
      && backup.attendance?.filter((r) => !r.deleted).length === start.a, `${backupFile?.split('/').pop()} students=${start.s} records=${start.a}`);
    await sleep(500);

    // Headless Chromium silently blocks a page's 2nd+ automatic download, so the safeguard backups taken before
    // reset/replace are captured at the <a download> click instead (same blob the browser would save).
    await b.evaluate(`(() => { window.__downloads = []; const orig = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { if (this.download) window.__downloads.push(fetch(this.href).then((r) => r.text()).then((t) => ({ name: this.download, text: t }))); return orig.call(this); };
      return true; })()`);
    const lastDownload = () => b.evaluate(`Promise.all(window.__downloads).then((a) => a.length ? a[a.length - 1] : null)`);
    await b.click('#view [data-act="reset"]');
    await b.waitFor(`!!document.querySelector('.modal input')`, 4000);
    await b.type('.modal input', 'تصفير');
    await modalAction(b, 'confirm');
    await modalAction(b, 'yes'); // "نعم، تم الحفظ" after the safeguard download
    await b.waitFor(`import('/js/data/repo.js').then((m) => m.listAttendance()).then((a) => a.length === 0)`, 5000);
    const safeguard = await lastDownload();
    let safeguardData = null;
    try { safeguardData = JSON.parse(safeguard.text); } catch {}
    const afterReset = await b.evaluate(snapshot);
    check('flow: reset attendance after a safeguard backup', safeguardData?.attendance?.filter((r) => !r.deleted).length === start.a
      && afterReset.a === 0 && afterReset.s === start.s, `${safeguard?.name}; after: ${JSON.stringify(afterReset)}`);
    await sleep(3500); // let the toasts expire

    const restore = async (json, mode) => {
      await b.evaluate(`(() => { const input = document.querySelector('#view input[data-file="restore"]');
        const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(json)}], 'backup.json', { type: 'application/json' }));
        input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      await sleep(300);
      await b.waitFor(`!!document.querySelector('.modal .restore-option')`, 5000);
      await sleep(300);
      await b.screenshot(join(dir, `06-restore-${mode}-choice.png`));
      await b.click(`.modal .restore-option[data-action="${mode}"]`);
      await sleep(400);
    };
    // Merge: a file from "another device" adds its new student and its post-reset record; the
    // pre-reset attendance in the old backup must NOT come back (resetAt rule).
    const settingsNow = await b.evaluate(`import('/js/data/repo.js').then((m) => m.getSettings())`);
    const now = Date.now();
    const other = {
      ...backup,
      students: [...backup.students, { ...backup.students[0], id: 'ZX9KQ4', name: 'طالب من جهاز آخر', halaqa: '', photo: null, createdAt: now, updatedAt: now }],
      attendance: [...backup.attendance, { ...backup.attendance[0], id: 'ZX9KQ4_' + backup.attendance[0].date, studentId: 'ZX9KQ4', createdAt: now, updatedAt: now, deleted: false }],
    };
    const survivors = other.attendance.filter((r) => !r.deleted && r.createdAt >= settingsNow.resetAt).length;
    await restore(JSON.stringify(other), 'merge');
    await b.waitFor(`import('/js/data/repo.js').then((m) => m.listStudents()).then((s) => s.length === ${start.s + 1})`, 5000);
    await sleep(500);
    const afterMerge = await b.evaluate(snapshot);
    check('flow: merge adds the new student/record, old attendance stays reset', afterMerge.s === start.s + 1 && afterMerge.a === survivors,
      `${JSON.stringify(afterMerge)}, expected attendance ${survivors} (records created after resetAt)`);
    await b.screenshot(join(dir, '07-after-merge.png'));
    await sleep(3500);

    // Replace with the backup taken before the reset: everything comes back exactly (safeguard first).
    const downloadsBefore = await b.evaluate('window.__downloads.length');
    await restore(JSON.stringify(backup), 'replace');
    await b.screenshot(join(dir, '08-replace-confirm.png'));
    await modalAction(b, 'confirm');
    await modalAction(b, 'yes');
    await b.waitFor(`import('/js/data/repo.js').then((m) => m.listAttendance()).then((a) => a.length === ${start.a})`, 8000);
    await sleep(500);
    const afterReplace = await b.evaluate(snapshot);
    const safeguard2 = (await b.evaluate('window.__downloads.length')) > downloadsBefore;
    check('flow: replace restore brings back the pre-reset data (after a safeguard backup)', safeguard2 && afterReplace.s === start.s && afterReplace.a === start.a, JSON.stringify(afterReplace));
    await b.screenshot(join(dir, '09-after-replace.png'), { full: true });
    check('flow: no page JS errors', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('flow: completed without exception', false, String(err?.stack || err));
    await b.screenshot(join(dir, 'zz-failure.png')).catch(() => {});
  } finally { await b.close(); }
}

// ---------------------------------------------------------------- phase: qr --------------------------------
// In-page helpers (installed once per page): decode QR codes with the page's vendored jsQR exactly like the
// scanner does (ui/scanner.js: inversionAttempts 'dontInvert', result.data).
const QR_HELPERS = `window.__qr = {
  decodeCanvas(c) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height); const r = jsQR(d.data, c.width, c.height, { inversionAttempts: 'dontInvert' }); return r ? r.data : null; },
  async loadImage(src) { const img = new Image(); img.src = src; await img.decode(); return img; },
  async svgToData(svg, px) {
    const img = await this.loadImage(URL.createObjectURL(new Blob([svg.outerHTML], { type: 'image/svg+xml' })));
    const c = document.createElement('canvas'); c.width = c.height = px; const x = c.getContext('2d');
    x.imageSmoothingEnabled = false; x.fillStyle = '#fff'; x.fillRect(0, 0, px, px); x.drawImage(img, 0, 0, px, px);
    return this.decodeCanvas(c);
  },
  async crops(src, rects) {
    const img = await this.loadImage(src);
    return rects.map((r) => { const c = document.createElement('canvas'); c.width = Math.round(r.w); c.height = Math.round(r.h);
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
      return this.decodeCanvas(c); });
  },
}; true`;

function compareSets(label, decoded, expected) {
  const nulls = decoded.filter((d) => d === null).length;
  const got = decoded.filter((d) => d !== null);
  const dup = got.filter((d, i) => got.indexOf(d) !== i);
  const exp = new Set(expected);
  const missing = expected.filter((e) => !got.includes(e));
  const extra = got.filter((g) => !exp.has(g));
  return check(label, !nulls && !dup.length && !missing.length && !extra.length && got.length === expected.length,
    `decoded ${got.length}/${expected.length}${nulls ? `, undecodable ${nulls}` : ''}${dup.length ? `, duplicates ${dup.length}` : ''}${missing.length ? `, missing ${JSON.stringify(missing.slice(0, 3))}` : ''}${extra.length ? `, unexpected ${JSON.stringify(extra.slice(0, 3))}` : ''}`);
}

const pdfPageCount = (buf) => (buf.toString('latin1').match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length;

// The PDF checks need poppler's pdftoppm; a missing tool FAILS the run unless SKIP_PDF=1 (explicit opt-out).
const SKIP_PDF = process.env.SKIP_PDF === '1';
/** The pdftoppm executable to run (PATH, else /usr/bin), or null. */
let PDFTOPPM = null;
function havePdftoppm() {
  PDFTOPPM = spawnSync('pdftoppm', ['-v']).status === 0 ? 'pdftoppm' : existsSync('/usr/bin/pdftoppm') ? '/usr/bin/pdftoppm' : null;
  if (!PDFTOPPM && !SKIP_PDF) check('pdftoppm is installed (set SKIP_PDF=1 to skip the PDF raster checks)', false, 'pdftoppm not found');
  if (!PDFTOPPM && SKIP_PDF) warn('SKIP_PDF=1: printed PDF pages are NOT rasterized/decoded');
  return !!PDFTOPPM;
}

const DPI = 200;
const ZIP_CAP = 50 * 1024 * 1024; // = ui/card-export.js ZIP_PART_MAX_BYTES
const PX_PER_MM = DPI / 25.4;
const expectedOf = (list) => list.map((s) => `FAJR1|${s.id}|${s.name}`);
const sanitize = (t) => String(t ?? '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, '').trim().replace(/\s+/g, '-'); // = ui/share.js fileSafe

/** Wait for a new finished file in the browser's download dir. */
async function nextDownload(b, seen, ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const f = readdirSync(b.downloads).filter((x) => !seen.includes(x) && !x.endsWith('.crdownload'));
    if (f.length) { await sleep(300); return join(b.downloads, f[0]); }
    await sleep(150);
  }
  return null;
}

// The print options sit in «خيارات الطباعة» (closed once cards were printed on this device): open it as a user would.
async function openCardsOptions(b) {
  await b.evaluate(`(() => { const d = document.querySelector('#view details.cards-options-box'); if (d) d.open = true; return true; })()`);
}
async function cardsReady(b) {
  await b.waitFor(`!!document.querySelector('#view .cards-toolbar') && !document.querySelector('#view .card-sheets[aria-busy="true"]')`, 60000);
  await b.evaluate('document.fonts.ready.then(() => true)');
  await sleep(250);
}

// The layouts the QR phases print: the four old ones (as their new values) and the stickers.
const QR_LAYOUTS = ['std-p', 'md-p', 'wide-l', 'std-l', 'stickers'];

/** Pick a layout value through the size picker like a user (tests/e2e/picker.mjs, real CDP taps and typing). */
async function chooseLayout(b, layout) {
  await pickLayout({ evaluate: (e) => b.evaluate(e), click: (sel) => b.click(sel), type: (sel, t) => b.type(sel, t), ready: () => cardsReady(b) }, layout);
}

/** Hand-pick `ids` through the real selection sheet (search box + checkboxes). */
async function handPick(b, ids, names) {
  await b.click('#view [data-action="pick"]');
  await b.waitFor(`!!document.querySelector('.pick-modal .pick-item')`, 5000);
  await sleep(300);
  for (let i = 0; i < ids.length; i++) {
    await b.type('.pick-modal input[type="search"]', names[i].split(' ')[0]);
    await sleep(200);
    await b.click(`.pick-modal [data-pick="${ids[i]}"] .pick-check`);
  }
  await b.type('.pick-modal input[type="search"]', '');
  await b.evaluate(`(() => { const i = document.querySelector('.pick-modal input[type="search"]'); i.value = ''; i.dispatchEvent(new Event('input')); return true; })()`);
  await modalAction(b, 'done');
  await cardsReady(b);
}

/**
 * Print the current cards page to PDF and verify it from the raster alone: page count, every slot of every page
 * (geometry from js/core/card-layouts.js, not the DOM) decoded with jsQR in node = expected set exactly,
 * per-page counts, and the printed QR symbol size in mm (from jsQR's corners at a known DPI).
 */
async function verifyPdf(b, { tag, file, layout, single, expected, perPage, pdfOk, tools, layouts, minMm: wantMm = 25 }) {
  const n = expected.length;
  const pagesWanted = single ? 1 : Math.ceil(n / perPage);
  const pdf = await b.send('Page.printToPDF', { preferCSSPageSize: true, printBackground: false });
  const buf = Buffer.from(pdf.data, 'base64');
  writeFileSync(file, buf);
  const pages = pdfPageCount(buf);
  check(`${tag}: PDF has ${pagesWanted} page(s) = ceil(${n}/${single ? 1 : perPage})`, pages === pagesWanted, `pages=${pages}`);
  const size = buf.toString('latin1').match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
  check(`${tag}: PDF page is A4 (210×297 mm)`, size && Math.abs(size[1] * 25.4 / 72 - 210) < 0.5 && Math.abs(size[2] * 25.4 / 72 - 297) < 0.5, size ? `${(size[1] * 25.4 / 72).toFixed(1)}×${(size[2] * 25.4 / 72).toFixed(1)} mm` : 'no MediaBox');
  if (!pdfOk) return { pages, decoded: null, minMm: null };
  const prefix = file.replace(/\.pdf$/, '-page');
  const r = spawnSync(PDFTOPPM, ['-png', '-r', String(DPI), file, prefix]);
  const dir = dirname(file);
  const base = prefix.split('/').pop();
  const pngs = readdirSync(dir).filter((f) => f.startsWith(base + '-') && f.endsWith('.png')).sort((x, y) => parseInt(x.slice(base.length + 1), 10) - parseInt(y.slice(base.length + 1), 10));
  check(`${tag}: PDF rasterized at ${DPI} dpi (${pngs.length} pages)`, r.status === 0 && pngs.length === pages, `pdftoppm status ${r.status}`);
  const slots = layouts.cardSlots(layout, { single });
  const all = [];
  const perPageGot = [];
  let minMm = Infinity;
  for (const f of pngs) {
    const img = tools.decodePng(readFileSync(join(dir, f)));
    let k = 0;
    for (const s of slots) {
      const res = tools.decodeSlot(img, { x: s.x * PX_PER_MM, y: s.y * PX_PER_MM, w: s.w * PX_PER_MM, h: s.h * PX_PER_MM, rot: s.rot });
      if (!res) continue;
      k++;
      all.push(res.data);
      minMm = Math.min(minMm, tools.symbolPx(res.location) / PX_PER_MM);
    }
    perPageGot.push(k);
  }
  const wantPer = Array.from({ length: pagesWanted }, (_, i) => (single ? 1 : Math.min(perPage, n - i * perPage)));
  check(`${tag}: printed cards per page ${JSON.stringify(wantPer)}`, JSON.stringify(perPageGot) === JSON.stringify(wantPer), JSON.stringify(perPageGot));
  compareSets(`${tag}: every printed QR (PDF raster) decodes to the expected set`, all, expected);
  check(`${tag}: printed QR symbol ≥ ${wantMm} mm`, minMm >= wantMm, `min ${minMm.toFixed(1)} mm`);
  return { pages, decoded: all.length, minMm };
}

// Generated head-and-shoulders portraits for the first 7 students and a mosque name (badge print checks).
const BADGE_PHOTOS_JS = `(async () => {
  const repo = await import('/js/data/repo.js');
  const list = await repo.listStudents();
  const skin = ['#E8B894', '#C68E64', '#F1C8A5', '#A8714C', '#D9A27A', '#EBC09A', '#C99A72'];
  const bg = ['#7FA7C9', '#9BB8A0', '#C9B48A', '#8E9DB8', '#B8A2C4', '#A9C2C9', '#C4A9A2'];
  for (let i = 0; i < 7; i++) {
    const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 0, 256); g.addColorStop(0, bg[i]); g.addColorStop(1, '#fff'); x.fillStyle = g; x.fillRect(0, 0, 256, 256);
    x.fillStyle = '#F5F5F5'; x.beginPath(); x.ellipse(128, 280, 110, 90, 0, 0, 7); x.fill();
    x.fillStyle = skin[i]; x.fillRect(110, 160, 36, 40); x.beginPath(); x.ellipse(128, 118, 52, 64, 0, 0, 7); x.fill();
    x.fillStyle = i % 2 ? '#fff' : '#C8202A'; x.beginPath(); x.ellipse(128, 70, 62, 34, 0, Math.PI, 0); x.fill();
    x.fillStyle = '#2B1D14'; x.beginPath(); x.arc(108, 115, 5, 0, 7); x.arc(148, 115, 5, 0, 7); x.fill();
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    await repo.updateStudent(list[i].id, { photo: blob });
  }
  await repo.saveSettings({ mosqueName: 'جامع الملك فهد' });
  return true;
})()`;

/**
 * The size picker at 390 and 1280 px, light and dark: the recommended size first with its count, «مقاسات أخرى»
 * collapsed then open, a custom size refused (the layout stays) then accepted (saved, sheets redrawn). Screenshots
 * of each state in qr/picker-<width>-<theme>-<state>.png.
 */
async function qrPicker(dir) {
  const b = await launch();
  try {
    await b.viewport(390, 844);
    await b.goto(SEED_ROUTE('#/cards'));
    await b.settled();
    for (const [w, h] of [[390, 844], [1280, 800]]) {
      for (const dark of [false, true]) {
        const tag = `qr picker[${w} ${dark ? 'dark' : 'light'}]`;
        await b.evaluate(saveSettingsJs({ cardLayout: 'std-p' }));
        await b.viewport(w, h, { dark });
        await b.hash('#/students');
        await b.hash('#/cards');
        await cardsReady(b);
        await openCardsOptions(b);
        const shot = async (state) => {
          await b.evaluate(`document.querySelector('#view .cards-layout').scrollIntoView({ block: 'start' }), scrollBy(0, -80), true`);
          await sleep(250);
          await b.screenshot(join(dir, `picker-${w}-${dark ? 'dark' : 'light'}-${state}.png`));
        };
        const first = await b.evaluate(`(() => { const c = document.querySelector('#view [data-size]'); const m = document.querySelector('#view [data-sizes-more]');
          return { size: c?.dataset.size, text: c?.textContent, pressed: c?.getAttribute('aria-pressed'), more: m?.getAttribute('aria-expanded'),
            orient: document.querySelector('#view [data-orient="p"]')?.getAttribute('aria-pressed'), overflow: document.documentElement.scrollWidth > innerWidth }; })()`);
        check(`${tag}: «قياسية (بطاقة بنكية)» first, «مُوصى به», «١٠ في الصفحة», portrait, «مقاسات أخرى» collapsed`, first.size === 'std' && first.pressed === 'true'
          && first.text.includes('قياسية (بطاقة بنكية)') && first.text.includes('مُوصى به') && first.text.includes('١٠ في الصفحة') && first.orient === 'true' && first.more === 'false' && !first.overflow, JSON.stringify(first));
        await shot('default');
        await b.click('#view [data-sizes-more]');
        const list = await b.evaluate(`[...document.querySelectorAll('#view [data-size]')].filter((x) => x.offsetParent).map((x) => x.dataset.size).join(',')`);
        check(`${tag}: «مقاسات أخرى» lists the other sizes, the stickers and the custom size`, list === 'std,md,lg,in4x3,wide,stickers,custom', list);
        await shot('more');
        await b.click('#view [data-size="lg"]');
        await cardsReady(b);
        const lg = await b.evaluate(`({ page: document.querySelector('#view .cards-page').dataset.layout, inGrid: !!document.querySelector('#view [data-orient="l"]').closest('.cards-sizes-list'),
          label: document.querySelector('#view .cards-orient-label').textContent })`);
        check(`${tag}: «كبيرة» chosen: lg-p, the orientation under the grid, named «اتجاه كبيرة ٩×١١ سم»`, lg.page === 'lg-p' && lg.inGrid && lg.label === 'اتجاه كبيرة ٩×١١ سم', JSON.stringify(lg));
        await shot('more-lg');
        await b.click('#view [data-size="custom"]');
        const custom = async (wmm, hmm) => {
          for (const [attr, v] of [['data-custom-w', wmm], ['data-custom-h', hmm]]) {
            await b.type(`#view [${attr}]`, v);
            await b.evaluate(`document.querySelector('#view [${attr}]').dispatchEvent(new Event('change', { bubbles: true })), true`);
          }
          await cardsReady(b);
          return b.evaluate(`({ result: document.querySelector('#view [data-custom-result]').textContent, page: document.querySelector('#view .cards-page').dataset.layout,
            orient: !!document.querySelector('#view [data-orient="p"]')?.offsetParent, overflow: document.documentElement.scrollWidth > innerWidth })`);
        };
        const refused = await custom('٥٠', '٦٠');
        check(`${tag}: custom 50×60 refused («صغير جداً»), says lg-p still prints, the layout stays lg-p, no orientation control`,
          refused.result === 'المقاس صغير جداً على محتوى البطاقة — تُطبع البطاقات الآن بمقاس كبيرة ٩×١١ سم ٨٤×١٠٤ مم' && refused.page === 'lg-p' && !refused.orient && !refused.overflow, JSON.stringify(refused));
        await shot('custom-refused');
        const accepted = await custom('92', '112');
        const saved = await b.evaluate(SETTINGS_JS + '.then((s) => s.cardLayout)');
        const sheet = await b.evaluate(`!!document.querySelector('#view .card-sheet[class~="layout-custom:90x110"]')`);
        check(`${tag}: custom 92×112 accepted «تُطبع ٩٠×١١٠ مم، ٤ في الصفحة», saved and drawn`, accepted.result === 'تُطبع ٩٠×١١٠ مم، ٤ في الصفحة' && accepted.page === 'custom:90x110'
          && saved === 'custom:90x110' && sheet && !accepted.overflow, JSON.stringify({ ...accepted, saved, sheet }));
        await shot('custom-accepted');
      }
    }
    check('qr picker: no page JS errors', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('qr picker: completed without exception', false, String(err?.stack || err));
  } finally { await b.close(); }
}

/**
 * A print preview per orientation and size (std-p, std-l, lg-p and a custom 90×110 mm size), then the back side
 * on a mixed sheet (std-p: upright strips and turned strips): each first sheet on screen (qr/preview-<layout>.png)
 * and the first printed page rasterized (qr/preview-<layout>-print.png; the back is printed page 2). Checks the
 * cards per sheet, the turned cards, and that each back sits behind its card (mirrored for the long-edge flip).
 */
async function qrPreviews(dir, { pdfOk, layouts }) {
  const b = await launch();
  const name = (v) => v.replace(/[^\w-]+/g, '-');
  const sheetShot = async (selector, file) => {
    // below the sticky top bar: the sheet's frame starts 80 px down the viewport
    await b.evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'start' }), scrollBy(0, -80), true`);
    await sleep(250);
    const r = await b.evaluate(`(() => { const x = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: x.left + scrollX, y: x.top + scrollY, width: x.width, height: x.height }; })()`); // page coordinates
    const shot = await b.send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } });
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
  };
  const printPage = (file, page) => {
    if (!pdfOk) return;
    spawnSync(PDFTOPPM, ['-png', '-r', '110', '-f', String(page), '-l', String(page), '-singlefile', file, file.replace(/\.pdf$/, '-print')]);
  };
  // Cards of the first sheet (front or back) in mm of the sheet: their drawn box and whether they are turned.
  const cardsOf = (sheetSel) => b.evaluate(`(() => {
    const sheet = document.querySelector(${JSON.stringify(sheetSel)}); const g = sheet.getBoundingClientRect(); const k = g.width / 210;
    return [...sheet.querySelectorAll('.qr-card')].map((c) => { const r = c.getBoundingClientRect();
      return { x: (r.left - g.left) / k, y: (r.top - g.top) / k, w: r.width / k, h: r.height / k, turned: /rotate/.test(c.style.transform) }; });
  })()`);
  const near = (a, s) => ['x', 'y', 'w', 'h'].every((p) => Math.abs(a[p] - s[p]) <= 0.6);
  try {
    await b.viewport(820, 1300);
    await b.goto(SEED_ROUTE('#/cards'));
    await b.settled();
    await cardsReady(b);
    for (const layout of ['std-p', 'std-l', 'lg-p', 'custom:90x110']) {
      const tag = `qr preview[${layout}]`;
      await chooseLayout(b, layout);
      const slots = layouts.cardSlots(layout);
      const cards = await cardsOf('#view .card-sheet:not(.is-back)');
      check(`${tag}: the first sheet holds ${slots.length} cards, ${slots.filter((x) => x.rot).length} of them turned, each on its slot`,
        cards.length === slots.length && cards.every((c, i) => c.turned === !!slots[i].rot && near(c, slots[i])), JSON.stringify(cards.map((c) => [+c.x.toFixed(1), +c.y.toFixed(1), c.turned])));
      await sheetShot('#view .sheet-frame', join(dir, `preview-${name(layout)}.png`));
      const file = join(dir, `preview-${name(layout)}.pdf`);
      writeFileSync(file, Buffer.from((await b.send('Page.printToPDF', { preferCSSPageSize: true, printBackground: false })).data, 'base64'));
      printPage(file, 1);
    }
    // the back side: contact links set, «طباعة الوجه الخلفي» on, the standard portrait size (a mixed sheet)
    await b.evaluate(saveSettingsJs({ socialLinks: { whatsapp: 'chat.whatsapp.com/AbCdEf123', telegram: 'fajr_men', facebook: 'facebook.com/fajr.men', phone: '+966501234567' }, cardBack: true, cardLayout: 'std-p' }));
    await b.hash('#/students');
    await b.hash('#/cards');
    await cardsReady(b);
    const tag = 'qr preview[std-p back]';
    const slots = layouts.cardSlots('std-p');
    const fronts = await b.evaluate(`document.querySelectorAll('#view .card-sheet:not(.is-back)').length`);
    const backs = await b.evaluate(`document.querySelectorAll('#view .card-sheet.is-back').length`);
    check(`${tag}: one back sheet after each front sheet`, fronts === 3 && backs === 3
      && await b.evaluate(`[...document.querySelectorAll('#view .sheet-frame')].every((f, i) => f.classList.contains('is-back-frame') === (i % 2 === 1))`), `fronts=${fronts} backs=${backs}`);
    const back = await cardsOf('#view .card-sheet.is-back');
    check(`${tag}: a back behind every card of the mixed sheet (mirrored, the turned ones turned)`, slots.some((x) => x.rot) && slots.some((x) => !x.rot)
      && back.length === slots.length && back.every((c, i) => c.turned === !!slots[i].rot && near(c, { ...slots[i], x: 210 - slots[i].x - slots[i].w })), JSON.stringify(back.map((c) => [+c.x.toFixed(1), +c.y.toFixed(1), c.turned])));
    await sheetShot('#view .is-back-frame', join(dir, 'preview-std-p-back.png'));
    const file = join(dir, 'preview-std-p-back.pdf');
    const pdf = Buffer.from((await b.send('Page.printToPDF', { preferCSSPageSize: true, printBackground: false })).data, 'base64');
    writeFileSync(file, pdf);
    check(`${tag}: the printout has 6 pages (front, back, ...)`, pdfPageCount(pdf) === 6, `pages=${pdfPageCount(pdf)}`);
    printPage(file, 2);
    await b.evaluate(saveSettingsJs({ cardBack: false }));
    check('qr preview: no page JS errors', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('qr preview: completed without exception', false, String(err?.stack || err));
  } finally { await b.close(); }
}

async function phaseQr() {
  const dir = join(outDir, 'qr');
  mkdirSync(dir, { recursive: true });
  await qrPicker(dir);
  const pdfOk = havePdftoppm();
  const tools = await import('./qr-tools.mjs');
  const layouts = await import('../../js/core/card-layouts.js');
  await qrPreviews(dir, { pdfOk, layouts });
  const summary = [];
  let students = [];
  let b = await launch();
  try {
    await b.viewport(820, 1100);
    await b.goto(SEED_ROUTE('#/cards'));
    await b.settled();
    await cardsReady(b);
    // Expected payloads, computed from the database (not the DOM), independently of the app's encoder.
    students = await b.evaluate(`import('/js/data/repo.js').then((m) => m.listStudents()).then((a) => a.map((s) => ({ id: s.id, name: s.name, halaqa: s.halaqa || '' })))`);
    const counts = {};
    for (const s of students) if (s.halaqa) counts[s.halaqa] = (counts[s.halaqa] || 0) + 1;
    const halaqa = Object.keys(counts).sort((x, y) => counts[y] - counts[x])[0];
    const s22 = students.find((s) => s.id === 'FAJR22');
    // three hand-picked students from different halaqat (and one without), FAJR22 among them
    const picks = [s22, students.find((s) => !s.halaqa), students.find((s) => s.halaqa && s.halaqa !== s22.halaqa)].filter(Boolean);
    const cases = [
      { label: 'all', hash: '#/cards', pick: () => true },
      { label: `halaqa=${halaqa}`, hash: `#/cards?halaqa=${encodeURIComponent(halaqa)}`, pick: (s) => s.halaqa === halaqa },
      { label: 'halaqa=(none)', hash: '#/cards?halaqa=', pick: (s) => !s.halaqa },
      { label: 'picked-3', hash: '#/cards', pick: (s) => picks.some((p) => p.id === s.id), handPick: picks },
      { label: 'single-FAJR22', hash: '#/cards?id=FAJR22', pick: (s) => s.id === 'FAJR22', single: true },
    ];
    for (const layout of QR_LAYOUTS) {
      const L = layouts.layoutOf(layout);
      const perPage = layouts.perPage(layout);
      for (const c of cases) {
        const tag = `qr[${layout} × ${c.label}]`;
        const expected = expectedOf(students.filter(c.pick));
        const n = expected.length;
        check(`${tag}: case has students`, n > 0 && (c.label !== 'all' || n === 25) && (!c.handPick || n === 3), `n=${n}`);
        await b.viewport(820, 1100);
        await b.hash('#/students'); // leave the cards view so the next one is rendered fresh
        await b.hash(c.hash);
        await cardsReady(b);
        await chooseLayout(b, layout);
        if (c.handPick) await handPick(b, c.handPick.map((s) => s.id), c.handPick.map((s) => s.name));
        await b.evaluate(QR_HELPERS);
        // DOM: cards per sheet, counts line, layout remembered, the name never overlaps the QR
        const dom = await b.evaluate(`(() => {
          const sheets = [...document.querySelectorAll('#view .card-sheet')];
          const inter = (a, b) => a.left < b.right - .5 && b.left < a.right - .5 && a.top < b.bottom - .5 && b.top < a.bottom - .5;
          let overlaps = 0, outside = 0;
          for (const card of document.querySelectorAll('#view .qr-card')) {
            const name = card.querySelector('.qr-card-name').getBoundingClientRect(), qr = card.querySelector('.qr-code').getBoundingClientRect(), box = card.getBoundingClientRect();
            if (inter(name, qr)) overlaps++;
            if (name.left < box.left - .5 || name.right > box.right + .5 || name.bottom > box.bottom + .5 || qr.left < box.left - .5 || qr.right > box.right + .5 || qr.bottom > box.bottom + .5) outside++;
          }
          return { sizes: sheets.map((s) => s.querySelectorAll('.qr-card').length), cls: sheets.map((s) => s.className),
            counts: document.querySelector('#view [data-counts]')?.textContent || '', overlaps, outside };
        })()`);
        const wantSizes = c.single ? [1] : Array.from({ length: Math.ceil(n / perPage) }, (_, i) => Math.min(perPage, n - i * perPage));
        check(`${tag}: ${n} card(s) on ${wantSizes.length} sheet(s) ${JSON.stringify(wantSizes)}`, JSON.stringify(dom.sizes) === JSON.stringify(wantSizes) && dom.cls.every((x) => x.includes(`layout-${layout}`)), JSON.stringify(dom.sizes));
        const [cn, pn] = dom.counts.split('—').map((x) => num(x));
        check(`${tag}: counts line «${dom.counts}»`, (n <= 2 || cn === n) && (wantSizes.length <= 2 || pn === wantSizes.length) && dom.counts.includes('—'), dom.counts);
        check(`${tag}: names never overlap the QR and stay inside the card`, !dom.overlaps && !dom.outside, `overlaps=${dom.overlaps} outside=${dom.outside}`);
        const remembered = await b.evaluate(`import('/js/data/repo.js').then((m) => m.getSettings()).then((s) => s.cardLayout)`);
        check(`${tag}: layout remembered in settings`, remembered === layout, remembered);

        // (1) every card's SVG rasterized in the page and decoded with jsQR
        await b.viewport(820, 1100, { print: true });
        await sleep(300);
        const svgDecoded = await b.evaluate(`Promise.all([...document.querySelectorAll('#view .qr-card .qr-code')].map((s) => __qr.svgToData(s, 400)))`);
        const svgOk = compareSets(`${tag}: card SVGs decode to the expected payloads`, svgDecoded, expected);
        // (2) print-emulated screenshot, cropped to each QR and decoded
        const visible = await b.evaluate(`(() => { const t = document.querySelector('.cards-toolbar'); const n = document.querySelector('#nav');
          return { toolbar: t ? getComputedStyle(t).display : null, nav: n ? getComputedStyle(n).display : null }; })()`);
        check(`${tag}: print hides toolbar and navigation`, visible.toolbar === 'none' && visible.nav === 'none', JSON.stringify(visible));
        const { data: png, measured: rects } = await b.screenshot(join(dir, `${layout}-${fileName(c.label)}-print-emulated.png`), {
          full: true,
          measure: `[...document.querySelectorAll('#view .qr-card')].map((card) => { const r = card.querySelector('.qr-code').getBoundingClientRect();
            return { x: r.left - 4, y: r.top - 4, w: r.width + 8, h: r.height + 8 }; })`,
        });
        const shotDecoded = await b.evaluate(`__qr.crops('data:image/png;base64,${png}', ${JSON.stringify(rects)})`);
        const shotOk = compareSets(`${tag}: print-emulated screenshot QRs decode`, shotDecoded, expected);
        // (3) the real print path
        const pdfRes = await verifyPdf(b, { tag, file: join(dir, `${layout}-${fileName(c.label)}.pdf`), layout, single: !!c.single, expected, perPage, pdfOk, tools, layouts,
          minMm: L.minSymbolMm || 25 });
        summary.push({ case: `${layout} × ${c.label}`, n, svg: svgDecoded.filter(Boolean).length, screenshot: shotDecoded.filter(Boolean).length,
          pdfPages: pdfRes.pages, pdfDecoded: pdfRes.decoded, minMm: pdfRes.minMm, ok: svgOk && shotOk });
        await b.viewport(820, 1100);
      }
    }

    // The app theme never reaches the printout: dark (system + app theme) prints the same pixels as light.
    await b.hash('#/students');
    await b.hash('#/cards');
    await cardsReady(b);
    await chooseLayout(b, 'wide-l');
    const printPage1 = async (name, dark) => {
      await b.viewport(820, 1100, { dark });
      await sleep(400);
      const pdf = Buffer.from((await b.send('Page.printToPDF', { preferCSSPageSize: true, printBackground: false })).data, 'base64');
      const file = join(dir, `theme-${name}.pdf`);
      writeFileSync(file, pdf);
      if (!pdfOk) return null;
      spawnSync(PDFTOPPM, ['-png', '-r', '72', '-f', '1', '-l', '1', '-singlefile', file, file.replace(/\.pdf$/, '')]);
      return tools.decodePng(readFileSync(file.replace(/\.pdf$/, '.png')));
    };
    const light = await printPage1('light', false);
    const darkImg = await printPage1('dark', true);
    const themeNow = await b.evaluate('document.documentElement.dataset.theme');
    if (light && darkImg) {
      const ratio = tools.diffRatio(light, darkImg);
      check('qr: dark app theme prints exactly like light (page 1 raster)', themeNow === 'dark' && ratio < 0.001, `theme=${themeNow}, differing pixels ${(ratio * 100).toFixed(3)}%`);
    }
    await b.viewport(820, 1100);
    check('qr: no page JS errors (layout matrix)', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('qr: layout matrix completed without exception', false, String(err?.stack || err));
  } finally { await b.close(); }

  // Lanyard badges with real photos (7 generated portraits) and a mosque name: every QR of the printed PDF decodes,
  // the printed symbol is ≥ 30 mm (standard) / ≥ 40 mm (large), with photos on and off; page 1 saved for review.
  b = await launch();
  try {
    await b.viewport(820, 1100);
    await b.goto(SEED_ROUTE('#/cards'));
    await b.settled();
    await cardsReady(b);
    await b.evaluate(BADGE_PHOTOS_JS);
    const all = await b.evaluate(`import('/js/data/repo.js').then((m) => m.listStudents()).then((a) => a.map((s) => ({ id: s.id, name: s.name, photo: !!s.photo })))`);
    check('badges: 7 students with photos', all.filter((s) => s.photo).length === 7, String(all.filter((s) => s.photo).length));
    for (const photos of [true, false]) {
      await b.evaluate(`import('/js/data/repo.js').then(async (m) => { const s = await m.saveSettings({ photoDisplay: { cards: ${photos} } });
        window.dispatchEvent(new CustomEvent('fajr:settings', { detail: s })); return true; })`);
      for (const layout of ['std-p', 'md-p']) {
        const L = (await import('../../js/core/card-layouts.js')).layoutOf(layout);
        const tag = `badges[${layout} photos=${photos ? 'on' : 'off'}]`;
        await b.hash('#/students');
        await b.hash('#/cards');
        await cardsReady(b);
        await chooseLayout(b, layout);
        const dom = await b.evaluate(`({ photos: document.querySelectorAll('#view .badge-photo').length, imgs: document.querySelectorAll('#view .badge-photo img').length,
          halaqaNone: [...document.querySelectorAll('#view .qr-card')].some((c) => c.textContent.includes('بدون حلقة')) })`);
        check(`${tag}: photo boxes ${photos ? '= 25 (7 photos)' : 'absent'}`, photos ? dom.photos === 25 && dom.imgs >= 7 : dom.photos === 0, JSON.stringify(dom));
        check(`${tag}: no «بدون حلقة» on any card`, !dom.halaqaNone);
        const file = join(dir, `${layout}-photos-${photos ? 'on' : 'off'}.pdf`);
        const res = await verifyPdf(b, { tag, file, layout, single: false, expected: expectedOf(all), perPage: layouts.perPage(layout), pdfOk, tools, layouts, minMm: L.minSymbolMm });
        summary.push({ case: tag, n: all.length, pdfPages: res.pages, pdfDecoded: res.decoded, minMm: res.minMm && +res.minMm.toFixed(2) });
        if (pdfOk) spawnSync(PDFTOPPM, ['-png', '-r', '110', '-f', '1', '-l', '1', '-singlefile', file, file.replace(/\.pdf$/, '-page1')]);
      }
    }
    check('badges: no page JS errors', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('badges: completed without exception', false, String(err?.stack || err));
  } finally { await b.close(); }

  // ZIP of all 25 cards through the real button (a fresh browser: headless Chromium allows one auto download).
  b = await launch();
  try {
    await b.viewport(390, 844);
    await b.goto(SEED_ROUTE('#/cards'));
    await b.settled();
    await cardsReady(b);
    const all = await b.evaluate(`import('/js/data/repo.js').then((m) => m.listStudents()).then((a) => a.map((s) => ({ id: s.id, name: s.name })))`);
    const seen = readdirSync(b.downloads);
    await b.click('#view [data-action="zip"]');
    const progressSeen = await b.waitFor(`/جارٍ تجهيز/.test(document.querySelector('.zip-modal .zip-label')?.textContent || '')`, 5000);
    check('zip: progress dialog shows «جارٍ تجهيز … من …»', progressSeen);
    await b.screenshot(join(dir, 'zip-progress-390.png'));
    const ready = await b.waitFor(`!!document.querySelector('.zip-modal.is-ready [data-action="zip-download"]')`, 120000);
    await sleep(300);
    await b.screenshot(join(dir, 'zip-ready-390.png'));
    const ms = await b.evaluate(`Number(document.querySelector('.zip-modal')?.dataset.zipMs || NaN)`);
    const zipParts = await b.evaluate(`document.querySelector('.zip-modal')?.dataset.zipParts || ''`);
    check('zip: 25 card images prepared', ready, `${ms} ms`);
    await b.click('.zip-modal [data-action="zip-download"]');
    const file = await nextDownload(b, seen, 30000);
    const zipName = file?.split('/').pop() || '';
    check('zip: downloaded «بطاقات-<mosque|رجال-الفجر>-<scope>.zip»', zipName === 'بطاقات-رجال-الفجر-الكل.zip', zipName);
    let entries = [];
    try { entries = tools.readZip(readFileSync(file)); } catch (err) { check('zip: parses as a store-only ZIP', false, String(err)); }
    const wantNames = all.map((s) => `${sanitize(s.name)}-${s.id}.png`).sort();
    check('zip: one PNG per student named <name>-<id>.png (UTF-8, stored, CRC ok)', entries.length === 25
      && JSON.stringify(entries.map((e) => e.name).sort()) === JSON.stringify(wantNames)
      && entries.every((e) => e.method === 0 && (e.flags & 0x800) && e.crcOk), `${entries.length} entries; first ${entries[0]?.name}`);
    const widths = entries.map((e) => tools.pngInfo(e.data).width);
    check('zip: every PNG is ≥ 1200 px wide', widths.length === 25 && widths.every((w) => w >= 1200), `min ${Math.min(...widths)}`);
    const pngMax = Math.max(...entries.map((e) => e.data.length));
    check('zip: every card PNG ≤ 250 KB (flat export art)', pngMax <= 250 * 1024, `max ${(pngMax / 1024).toFixed(0)} KB, avg ${(entries.reduce((n, e) => n + e.data.length, 0) / entries.length / 1024).toFixed(0)} KB`);
    check('zip: one archive (25 ≤ 50 cards) within the 50 MB cap', file && readFileSync(file).length <= ZIP_CAP && zipParts === '1', `parts=${zipParts}, ${file ? (readFileSync(file).length / 1048576).toFixed(1) : '-'} MB`);
    const decoded = entries.map((e) => tools.decodeQr(tools.decodePng(e.data))?.data ?? null);
    compareSets('zip: every PNG QR decodes (node jsQR) to the expected set', decoded, expectedOf(all));
    if (entries[0]) writeFileSync(join(dir, 'zip-first.png'), entries[0].data);
    summary.push({ case: 'zip all', n: entries.length, zipMs: ms, bytes: file ? readFileSync(file).length : 0 });
    check('zip: no page JS errors', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('zip: completed without exception', false, String(err?.stack || err));
  } finally { await b.close(); }

  // Single card: high-res PNG download (full + 50% decode) and the share button (download fallback).
  for (const action of ['download-card', 'share-card']) {
    b = await launch();
    try {
      await b.viewport(390, 844);
      await b.goto(SEED_ROUTE('#/cards?id=FAJR22'));
      await b.settled();
      await cardsReady(b);
      const s = await b.evaluate(`import('/js/data/repo.js').then((m) => m.getStudent('FAJR22')).then((s) => ({ id: s.id, name: s.name }))`);
      const exp = `FAJR1|${s.id}|${s.name}`;
      const seen = readdirSync(b.downloads);
      await b.click(`#view [data-action="${action}"]`);
      const file = await nextDownload(b, seen, 20000);
      if (!file) { check(`single[${action}]: PNG downloaded`, false, 'no download'); continue; }
      const img = tools.decodePng(readFileSync(file));
      writeFileSync(join(dir, `single-${action}.png`), readFileSync(file));
      const full = tools.decodeQr(img)?.data, half = tools.decodeQr(tools.halfSize(img))?.data;
      check(`single[${action}]: «${file.split('/').pop()}» ≥ 1200 px wide`, img.width >= 1200, `${img.width}×${img.height}`);
      check(`single[${action}]: PNG QR decodes at full and 50% size`, full === exp && half === exp, `${full} / ${half}`);
      check(`single[${action}]: no page JS errors`, !b.errors.length, b.errors.join(' | '));
    } catch (err) {
      check(`single[${action}]: completed without exception`, false, String(err?.stack || err));
    } finally { await b.close(); }
  }

  // 300 synthetic students (dev-only data, fresh profile): preview render, PDF pages, ZIP time; no crash.
  b = await launch();
  try {
    await b.viewport(1280, 800);
    await b.goto(base + '#/students');
    await b.settled();
    const created = await b.evaluate(`(async () => { const repo = await import('/js/data/repo.js');
      const first = ['عبدالله', 'محمد', 'أحمد', 'يوسف', 'عمر', 'خالد', 'إبراهيم', 'سلمان', 'فيصل', 'حمزة'];
      const last = ['العتيبي', 'الزهراني', 'القحطاني', 'الغامدي', 'الشهري', 'الدوسري', 'المطيري', 'الحربي'];
      for (let i = 0; i < 300; i++) await repo.createStudent({ name: first[i % 10] + ' ' + first[(i * 7) % 10] + ' ' + last[i % 8] + ' ' + (i + 1), halaqa: i % 3 ? 'حلقة ' + (i % 3) : '' });
      return (await repo.listStudents()).length; })()`);
    check('qr300: 300 synthetic students created', created === 300, String(created));
    const t0 = Date.now();
    await b.hash('#/cards');
    await cardsReady(b);
    await chooseLayout(b, 'wide-l'); // the default is the standard badge since v1.1.0
    const renderMs = Date.now() - t0;
    const sheets = await b.evaluate(`document.querySelectorAll('#view .card-sheet').length`);
    check('qr300: 300 cards on 38 sheets (wide-l)', sheets === 38 && await b.evaluate(`document.querySelectorAll('#view .qr-card').length`) === 300, `sheets=${sheets}, ${renderMs} ms`);
    const tp = Date.now();
    const pdf = Buffer.from((await b.send('Page.printToPDF', { preferCSSPageSize: true, printBackground: false })).data, 'base64');
    const pdfMs = Date.now() - tp;
    writeFileSync(join(dir, 'qr300.pdf'), pdf);
    check('qr300: printed PDF has 38 pages', pdfPageCount(pdf) === 38, `pages=${pdfPageCount(pdf)}, ${pdfMs} ms, ${(pdf.length / 1048576).toFixed(1)} MB`);
    // ZIP in bounded parts: each part is built, handed off by a tap (download), dropped, then the next is built.
    const tz = Date.now();
    await b.click('#view [data-action="zip"]');
    const archives = [];
    let seen = readdirSync(b.downloads);
    for (let k = 1; k <= 20; k++) {
      const ok = await b.waitFor(`!!document.querySelector('.zip-modal.is-done') || !!document.querySelector('.zip-part.is-ready [data-action="zip-download"][data-part="${k}"]')`, 120000);
      if (!ok || await b.evaluate(`!!document.querySelector('.zip-modal.is-done')`)) break;
      if (k === 1) await b.screenshot(join(dir, 'qr300-part-ready-1280.png'));
      await b.click(`.zip-part.is-ready [data-action="zip-download"][data-part="${k}"]`);
      const f = await nextDownload(b, seen, 60000);
      if (!f) { check(`qr300: part ${k} downloaded`, false, 'no download'); break; }
      seen = readdirSync(b.downloads);
      archives.push(f);
    }
    const zipWall = Date.now() - tz;
    const finished = await b.waitFor(`!!document.querySelector('.zip-modal.is-done')`, 30000);
    const zipMs = await b.evaluate(`Number(document.querySelector('.zip-modal')?.dataset.zipMs || NaN)`);
    const heap = await b.evaluate(`performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null`);
    const partNames = archives.map((f) => f.split('/').pop());
    check('qr300: ZIP export finished in bounded parts without a crash', finished && archives.length === 6, `${archives.length} parts, ${zipMs} ms (wall incl. taps ${zipWall} ms), JS heap ${heap} MB`);
    check('qr300: part names «…-جزء-k-من-n.zip»', partNames.every((n, i) => n === `بطاقات-رجال-الفجر-الكل-جزء-${i + 1}-من-${archives.length}.zip`), partNames.join(', '));
    let entries = [];
    let capOk = true, sizes = [];
    for (const f of archives) {
      const buf = readFileSync(f);
      sizes.push(buf.length);
      let e = [];
      try { e = tools.readZip(buf); } catch (err) { check('qr300: ZIP parses', false, String(err)); }
      if (buf.length > ZIP_CAP || e.length > 50) capOk = false;
      entries.push(...e);
    }
    check('qr300: every archive ≤ 50 cards and ≤ 50 MB', capOk && archives.length > 0, `sizes ${sizes.map((x) => (x / 1048576).toFixed(1)).join(', ')} MB`);
    check('qr300: all parts together have 300 unique PNG entries with valid CRCs', entries.length === 300 && new Set(entries.map((e) => e.name)).size === 300 && entries.every((e) => e.crcOk), `${entries.length} entries`);
    const all300 = await b.evaluate(`import('/js/data/repo.js').then((m) => m.listStudents()).then((a) => a.map((s) => 'FAJR1|' + s.id + '|' + s.name))`);
    compareSets('qr300: every PNG of all parts decodes (node jsQR) = the 300 expected payloads', entries.map((e) => tools.decodeQr(tools.decodePng(e.data))?.data ?? null), all300);
    const file = archives[0];
    summary.push({ case: '300 students', n: 300, renderMs, pdfMs, zipMs, parts: archives.length, bytes: sizes.reduce((x, y) => x + y, 0), heap });
    check('qr300: no page JS errors', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('qr300: completed without exception', false, String(err?.stack || err));
  } finally { await b.close(); }

  console.log('QR summary:\n' + summary.map((s) => '  ' + JSON.stringify(s)).join('\n'));
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2));
}

// ---------------------------------------------------------------- phase: logo ------------------------------
// A logo drawn in the page and saved as a real PNG file (the file input gets it from disk, like a user pick).
const LOGO_PNG_JS = (fill, accent) => `(async () => {
  const c = document.createElement('canvas'); c.width = 600; c.height = 420; const x = c.getContext('2d');
  x.lineWidth = 22; x.strokeStyle = '${fill}'; x.fillStyle = '${fill}';
  x.beginPath(); x.arc(300, 230, 170, Math.PI, 0); x.stroke();
  x.beginPath(); x.moveTo(170, 230); x.quadraticCurveTo(300, 40, 430, 230); x.closePath(); x.fill();
  x.fillRect(120, 300, 360, 40); x.fillRect(80, 360, 440, 18);
  x.fillStyle = '${accent}'; x.beginPath(); x.arc(300, 230, 40, 0, 7); x.fill(); // solid accent at the centre
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const fr = new FileReader(); return await new Promise((r) => { fr.onload = () => r(fr.result.split(',')[1]); fr.readAsDataURL(blob); });
})()`;

async function setFile(b, selector, file) {
  const { root } = await b.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await b.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  if (!nodeId) throw new Error(`setFile: no ${selector}`);
  await b.send('DOM.setFileInputFiles', { nodeId, files: [file] });
}

const SETTINGS_JS = `import('/js/data/repo.js').then((m) => m.getSettings())`;
const LOGO_INFO_JS = `import('/js/data/repo.js').then((m) => m.getSettings()).then(async (s) => {
  if (!(s.mosqueLogo instanceof Blob)) return null;
  const bmp = await createImageBitmap(s.mosqueLogo);
  return { type: s.mosqueLogo.type, w: bmp.width, h: bmp.height, size: s.mosqueLogo.size };
})`;

async function phaseLogo() {
  const dir = join(outDir, 'logo');
  mkdirSync(dir, { recursive: true });
  const b = await launch();
  try {
    await b.viewport(1280, 800);
    await b.goto(SEED_ROUTE('#/settings'));
    await b.settled();
    const NAME = await b.evaluate(`${SETTINGS_JS}.then((s) => s.mosqueName)`) || '';
    if (!NAME) {
      await b.type('#view input[maxlength="60"]', 'جامع النور');
      await sleep(800);
    }
    const mosque = await b.evaluate(`${SETTINGS_JS}.then((s) => s.mosqueName)`);
    check('logo: mosque name set', !!mosque, mosque);

    // --- upload a dark (green) logo through the real file input ---
    const darkFile = join(dir, 'logo-dark.png');
    writeFileSync(darkFile, Buffer.from(await b.evaluate(LOGO_PNG_JS('#0E4D3A', '#C0392B')), 'base64'));
    check('logo: settings shows the empty logo state first', await b.evaluate(`!!document.querySelector('#view .logo-field .logo-empty')`));
    await setFile(b, '#view input[data-file="logo"]', darkFile);
    await b.waitFor(`${SETTINGS_JS}.then((s) => s.mosqueLogo instanceof Blob)`, 8000);
    const info = await b.evaluate(LOGO_INFO_JS);
    check('logo: stored as a 512×512 PNG', info && info.type === 'image/png' && info.w === 512 && info.h === 512, JSON.stringify(info));
    const previews = await b.waitFor(`[...document.querySelectorAll('#view .logo-preview img')].filter((i) => i.complete && i.naturalWidth > 0).length === 2`, 5000);
    check('logo: light and dark previews render the logo', previews && await b.evaluate(`!!document.querySelector('#view .logo-preview.is-light') && !!document.querySelector('#view .logo-preview.is-dark')`));
    await sleep(3500); // toast
    await b.screenshot(join(dir, '01-settings-1280.png'));
    const rail = await b.evaluate(`(() => { const m = document.getElementById('brand-mark'); return { src: m.src.slice(0, 5), loaded: m.complete && m.naturalWidth > 0,
      logo: m.classList.contains('brand-logo'), dark: m.classList.contains('plate-dark'), name: document.getElementById('brand-name').textContent, sub: document.getElementById('brand-mosque').textContent }; })()`);
    check('logo: side rail shows the logo, the mosque name as title and «رجال الفجر» as product line',
      rail.src === 'blob:' && rail.loaded && rail.logo && !rail.dark && rail.name === mosque && rail.sub === 'رجال الفجر', JSON.stringify(rail));

    // --- phone: top bar, settings in both themes ---
    for (const dark of [false, true]) {
      await b.viewport(390, 844, { dark });
      await b.hash('#/students');
      const top = await b.evaluate(`(() => { const i = document.querySelector('#topbar-start img.brand-mark'); return i ? { blob: i.src.startsWith('blob:'), loaded: i.complete && i.naturalWidth > 0 } : null; })()`);
      check(`logo: phone top bar shows the logo (${dark ? 'dark' : 'light'})`, top?.blob && top.loaded, JSON.stringify(top));
      await b.hash('#/settings');
      await b.screenshot(join(dir, `02-settings-390-${dark ? 'dark' : 'light'}.png`));
    }

    // --- honor board, reports header, excel title, backup ---
    await b.viewport(1280, 800);
    await b.hash('#/honor');
    check('logo: honor board shows the logo badge', await b.evaluate(`(() => { const i = document.querySelector('#view .board-logo img'); return !!i && i.complete && i.naturalWidth > 0; })()`));
    await b.screenshot(join(dir, '03-honor-1280.png'));
    await b.hash('#/reports');
    const rep = await b.evaluate(`(() => ({ logo: !!document.querySelector('#view .report-brand .logo-plate img'), name: document.querySelector('#view .report-brand-name')?.textContent, sub: document.querySelector('#view .report-brand-sub')?.textContent }))()`);
    check('logo: reports header shows logo, mosque name and the report title', rep.logo && rep.name === mosque && /^تقرير حضور الفجر — /.test(rep.sub || ''), JSON.stringify(rep));
    await b.screenshot(join(dir, '04-reports-1280.png'));
    const xl = await b.evaluate(`(async () => {
      const [{ buildFullWorkbook }, repo] = await Promise.all([import('/js/ui/excel.js'), import('/js/data/repo.js')]);
      const [students, records, s] = await Promise.all([repo.listStudents(), repo.listAttendance(), repo.getSettings()]);
      const today = new Date().toISOString().slice(0, 10);
      const wb = buildFullWorkbook({ students, records, range: { start: '2000-01-01', end: today }, today, mosqueName: s.mosqueName, label: 'جمادى الآخرة ١٤٤٨هـ' });
      const ws = wb.Sheets['الملخص']; return { a1: ws.A1.v, a2: ws.A2.v, merges: ws['!merges'] };
    })()`);
    check('logo: Excel summary title row «<mosque> — تقرير حضور الفجر — <period>» (Latin digits)', xl.a1 === `${mosque} — تقرير حضور الفجر — جمادى الآخرة 1448هـ` && xl.a2 === 'الرقم' && xl.merges?.length === 1, JSON.stringify(xl));
    const backupLogo = await b.evaluate(`import('/js/data/repo.js').then((m) => m.exportBackup()).then((o) => (o.settings.mosqueLogo || '').slice(0, 22))`);
    check('logo: backup carries the logo as a PNG data URL', backupLogo === 'data:image/png;base64,', backupLogo);

    // --- QR cards with the logo: screen + print still decode ---
    await b.viewport(820, 1100);
    await b.hash('#/cards');
    await cardsReady(b);
    // badges (the default layout): the logo on its plate and the mosque name in the brand panel
    await chooseLayout(b, 'std-p');
    const badgeHeads = await b.evaluate(`(() => { const c = [...document.querySelectorAll('#view .qr-badge')]; return { n: c.length,
      logos: c.filter((x) => { const i = x.querySelector('img.badge-logo:not(.is-mark)'); return i && i.complete && i.naturalWidth > 0; }).length,
      named: c.filter((x) => x.querySelector('.badge-brand')?.textContent === ${JSON.stringify(mosque)}).length }; })()`);
    check('logo: every badge shows the logo and the mosque name', badgeHeads.n > 0 && badgeHeads.logos === badgeHeads.n && badgeHeads.named === badgeHeads.n, JSON.stringify(badgeHeads));
    await b.screenshot(join(dir, '05b-badges-820.png'));
    await chooseLayout(b, 'wide-l'); // the landscape badge checks below
    await b.evaluate(QR_HELPERS);
    const students = await b.evaluate(`import('/js/data/repo.js').then((m) => m.listStudents()).then((a) => a.map((s) => \`FAJR1|\${s.id}|\${s.name}\`))`);
    const heads = await b.evaluate(`(() => { const c = [...document.querySelectorAll('#view .qr-card')]; return { n: c.length,
      logos: c.filter((x) => { const i = x.querySelector('img.badge-logo:not(.is-mark)'); return i && i.complete && i.naturalWidth > 0; }).length,
      named: c.filter((x) => x.querySelector('.badge-brand')?.textContent === ${JSON.stringify(mosque)}).length }; })()`);
    check('logo: every landscape badge shows the logo next to the mosque name', heads.n === students.length && heads.logos === heads.n && heads.named === heads.n, JSON.stringify(heads));
    await b.screenshot(join(dir, '05-cards-820.png'));
    await b.viewport(820, 1100, { print: true });
    await sleep(400);
    const svgs = await b.evaluate(`Promise.all([...document.querySelectorAll('#view .qr-card .qr-code')].map((s) => __qr.svgToData(s, 400)))`);
    compareSets('logo: card SVG QRs decode', svgs, students);
    const { data: png, measured: rects } = await b.screenshot(join(dir, '06-cards-print.png'), {
      full: true,
      measure: `[...document.querySelectorAll('#view .qr-card')].map((card) => { const r = card.querySelector('.qr-code').getBoundingClientRect();
        return { x: r.left - 4, y: r.top - 4, w: r.width + 8, h: r.height + 8 }; })`,
    });
    compareSets('logo: print-emulated card QRs decode', await b.evaluate(`__qr.crops('data:image/png;base64,${png}', ${JSON.stringify(rects)})`), students);
    await b.viewport(820, 1100);

    // --- generated PNGs: share card + the three boards ---
    const pngs = await b.evaluate(`(async () => {
      const [bc, { qrMatrix }, repo, { encodeStudentQr }] = await Promise.all([import('/js/ui/board-canvas.js'), import('/js/ui/qr.js'), import('/js/data/repo.js'), import('/js/core/qr-payload.js')]);
      const s = await repo.getSettings(); const all = await repo.listStudents(); const st = await repo.getStudent('FAJR22');
      const b64 = (blob) => new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result.split(',')[1]); fr.readAsDataURL(blob); });
      const look = async (blob) => { const img = await __qr.loadImage(URL.createObjectURL(blob)); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
        const x = c.getContext('2d'); x.drawImage(img, 0, 0); const at = (px, py) => [...x.getImageData(px, py, 1, 1).data];
        const k = c.width / 1080; // boards are 1080 wide; the card PNG is laid out on the same grid, scaled to ≥ 1200
        const cy = Math.round((bc.LOGO_BADGE.top + bc.LOGO_BADGE.size / 2) * k);
        const small = document.createElement('canvas'); small.width = Math.round(c.width / 2); small.height = Math.round(c.height / 2); small.getContext('2d').drawImage(img, 0, 0, small.width, small.height);
        return { w: c.width, h: c.height, centre: at(Math.round(540 * k), cy), plate: at(Math.round((540 - bc.LOGO_BADGE.size / 2 + 8) * k), cy), full: __qr.decodeCanvas(c), small: __qr.decodeCanvas(small), b64: await b64(blob) }; };
      const out = { card: await look(await bc.renderCardPng({ student: st, mosqueName: s.mosqueName, logo: s.mosqueLogo, qr: qrMatrix(encodeStudentQr(st)) })), exp: \`FAJR1|\${st.id}|\${st.name}\` };
      for (const kind of ['participants', 'top', 'daily']) {
        out[kind] = await look(await bc.renderBoardPng({ kind, title: 'لوحة الشرف', mosqueName: s.mosqueName, logo: s.mosqueLogo, summary: 'ملخص',
          entries: all.slice(0, 6).map((student, i) => ({ student, rank: i + 1, count: 6 - i, line: kind === 'daily' ? '٠٥:١٠' : '' })) }));
      }
      return out;
    })()`);
    const red = (p) => p[0] > 170 && p[1] < 90 && p[2] < 80; // the logo's red centre
    const white = (p) => p[0] > 240 && p[1] > 240 && p[2] > 240;
    writeFileSync(join(dir, '07-share-card.png'), Buffer.from(pngs.card.b64, 'base64'));
    check('logo: share card PNG has the logo badge on a white plate', red(pngs.card.centre) && white(pngs.card.plate), `${pngs.card.centre} / ${pngs.card.plate}`);
    check('logo: share card PNG QR decodes at full and half size', pngs.card.full === pngs.exp && pngs.card.small === pngs.exp, `${pngs.card.full} / ${pngs.card.small}`);
    check('logo: share card PNG is print-grade (≥ 1200 px wide)', pngs.card.w >= 1200, `${pngs.card.w}×${pngs.card.h}`);
    for (const kind of ['participants', 'top', 'daily']) {
      const p = pngs[kind];
      writeFileSync(join(dir, `08-board-${kind}.png`), Buffer.from(p.b64, 'base64'));
      check(`logo: ${kind} board PNG has the logo badge (1080 wide)`, p.w === 1080 && red(p.centre) && white(p.plate), `${p.w}×${p.h} ${p.centre} / ${p.plate}`);
    }

    // --- a white logo gets the night plate everywhere ---
    await b.viewport(1280, 800);
    await b.hash('#/settings');
    const lightFile = join(dir, 'logo-light.png');
    writeFileSync(lightFile, Buffer.from(await b.evaluate(LOGO_PNG_JS('#FFFFFF', '#F7E7C1')), 'base64'));
    const before = await b.evaluate(LOGO_INFO_JS);
    await setFile(b, '#view input[data-file="logo"]', lightFile);
    await b.waitFor(`(${LOGO_INFO_JS}).then((i) => i && i.size !== ${before.size})`, 8000);
    await b.waitFor(`document.getElementById('brand-mark').classList.contains('plate-dark')`, 5000);
    const plates = await b.evaluate(`({ rail: document.getElementById('brand-mark').classList.contains('plate-dark'), previews: [...document.querySelectorAll('#view .logo-preview .logo-plate')].every((p) => p.classList.contains('plate-dark')) })`);
    check('logo: a white logo is shown on the night plate (rail + previews)', plates.rail && plates.previews, JSON.stringify(plates));
    await sleep(3500);
    await b.screenshot(join(dir, '09-settings-white-logo.png'));

    // --- a non-image is refused with an Arabic toast, the logo stays ---
    const txt = join(dir, 'not-an-image.txt');
    writeFileSync(txt, 'hello');
    const sizeBefore = (await b.evaluate(LOGO_INFO_JS)).size;
    await setFile(b, '#view input[data-file="logo"]', txt);
    const toastShown = await b.waitFor(`[...document.querySelectorAll('#toasts .toast-text')].some((t) => t.textContent.includes('ليس صورة'))`, 5000);
    check('logo: a non-image file is refused with an Arabic message', toastShown && (await b.evaluate(LOGO_INFO_JS))?.size === sizeBefore);
    await sleep(3500);

    // --- remove through the UI ---
    await b.click('#view [data-act="logo-remove"]');
    await modalAction(b, 'confirm');
    await b.waitFor(`${SETTINGS_JS}.then((s) => s.mosqueLogo === null)`, 5000);
    await b.waitFor(`document.getElementById('brand-mark').getAttribute('src') === 'icons/icon.svg'`, 5000);
    const after = await b.evaluate(`({ name: document.getElementById('brand-name').textContent, sub: document.getElementById('brand-mosque').textContent, empty: !!document.querySelector('#view .logo-empty') })`);
    check('logo: removal restores the app mark, «رجال الفجر» and the mosque name line', after.name === 'رجال الفجر' && after.sub === mosque && after.empty, JSON.stringify(after));
    await b.hash('#/cards');
    check('logo: cards fall back to the app mark', await b.evaluate(`!document.querySelector('#view img.badge-logo:not(.is-mark)') && !!document.querySelector('#view img.badge-logo.is-mark')`));
    check('logo: no page JS errors', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('logo: completed without exception', false, String(err?.stack || err));
    await b.screenshot(join(dir, 'zz-failure.png')).catch(() => {});
  } finally { await b.close(); }
}

// ---------------------------------------------------------------- phase: wa --------------------------------
// WhatsApp sharing with stubbed navigator.share/canShare and window.open (real taps through CDP): every screen
// with a «إرسال عبر واتساب» button hands over the expected files and text; the student page sends the report
// text, the parent flow asks for the country code once (saved) and opens wa.me/<intl>; settings validate the
// country code and edit templates. Screenshots at 390 light/dark and 1280 for review.
const WA_STUB = `(() => {
  window.__wa = { shares: [], opens: [] };
  Object.defineProperty(navigator, 'canShare', { value: () => window.__waCanShare !== false, configurable: true });
  Object.defineProperty(navigator, 'share', { configurable: true, value: (d) => {
    window.__wa.shares.push({ files: (d.files || []).map((f) => ({ name: f.name, type: f.type, size: f.size })), text: d.text || '' });
    return Promise.resolve(); } });
  window.open = (u, t, f) => { window.__wa.opens.push({ u: String(u), t, f }); return null; };
  return true; })()`;
const waState = (b) => b.evaluate('JSON.parse(JSON.stringify(window.__wa))');
/** Tap a WhatsApp button; on the boards / daily report it opens the «مشاركة» dialog: wait for its pages, send. */
async function waTap(b, sel) {
  await b.click(sel);
  const dlg = '.modal-overlay:not(.is-leaving) .modal [data-share-pages]';
  if (!await b.evaluate(`!!document.querySelector('#view .today-page, #view .honor-page')`)) return; // reports: shares at once
  if (!await b.waitFor(`!!document.querySelector('${dlg} [data-action="send-wa"]:not([disabled])')`, 60000)) throw new Error('share dialog not ready');
  await sleep(200);
  await b.click(`${dlg} [data-action="send-wa"]`);
}
const waText = (u) => decodeURIComponent(String(u).split('?text=')[1] || '');

async function phaseWa() {
  const dir = join(outDir, 'wa');
  mkdirSync(dir, { recursive: true });
  // Screenshots of every screen with the new buttons, and the settings section.
  for (const conf of [CONFIGS[0], CONFIGS[1], CONFIGS[2]]) {
    const b = await launch();
    try {
      await b.viewport(conf.w, conf.h, { dark: conf.dark });
      await b.goto(SEED_ROUTE('#/today'));
      await b.settled();
      for (const hash of ['#/today', '#/honor', '#/honor?tab=top', '#/reports', '#/cards?id=FAJR22', '#/student/FAJR22']) {
        await b.hash(hash);
        const seen = await b.evaluate(`(() => { const el = document.querySelector('#view .btn-wa'); if (!el) return null;
          el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, text: el.textContent.trim() }; })()`);
        check(`wa ${conf.name} ${hash}: «إرسال عبر واتساب» visible, ≥ 44px tall`, seen && seen.text.includes('إرسال عبر واتساب') && seen.h >= 43 && seen.w > 100, JSON.stringify(seen));
        await sleep(200);
        await b.screenshot(join(dir, `${conf.name}-${fileName(hash)}.png`));
      }
      await b.hash('#/settings');
      await b.evaluate(`(() => { document.querySelectorAll('#view details.tpl').forEach((d, i) => { d.open = i < 2; }); document.querySelector('#view .wa-settings').scrollIntoView({ block: 'start' }); return true; })()`);
      await sleep(300);
      await b.screenshot(join(dir, `${conf.name}-settings.png`));
      const a = await b.evaluate(AUDIT);
      check(`wa ${conf.name}: settings audit (no overflow / Latin digits)`, a.overflow <= 1 && !a.latin.length, JSON.stringify({ o: a.overflow, l: a.latin.slice(0, 3) }));
      check(`wa ${conf.name}: no page JS errors`, !b.errors.length, b.errors.join(' | '));
    } finally { await b.close(); }
  }

  // Payloads through real taps.
  const b = await launch();
  try {
    await b.viewport(390, 844);
    await b.goto(SEED_ROUTE('#/today'));
    await b.settled();
    await b.evaluate(WA_STUB);
    const mosque = await b.evaluate(`${SETTINGS_JS}.then((s) => s.mosqueName || '')`);

    await waTap(b, '#view [data-action="wa-share"]');
    await b.waitFor('window.__wa.shares.length === 1', 15000);
    let st = await waState(b);
    let sh = st.shares[0];
    const presentN = num(/حضر \*([٠-٩]+)\*/.exec(sh?.text || '')?.[1] || '');
    const pagesN = Math.ceil(presentN / 15);
    check('wa today: the PNG pages (15 per image) + summary text through the share sheet', sh && sh.files.length === pagesN
      && sh.files.every((f, i) => f.type === 'image/jpeg' && f.size > 20000 && (pagesN === 1
        ? /^تقرير-الفجر-\d{4}-\d{2}-\d{2}\.jpg$/.test(f.name) : new RegExp(`^تقرير-الفجر-\\d{4}-\\d{2}-\\d{2}-${i + 1}-من-${pagesN}\\.jpg$`).test(f.name)))
      && /حضر \*[٠-٩]+\* من [٠-٩]+/.test(sh.text) && sh.text.includes('*الحاضرون:*'), JSON.stringify(sh).slice(0, 300));

    for (const [hash, kind] of [['#/honor?tab=participants', 'participants'], ['#/honor?tab=top', 'top']]) {
      await b.hash(hash);
      await sleep(300);
      const n = (await waState(b)).shares.length;
      await waTap(b, '#view [data-action="wa-share"]');
      await b.waitFor(`window.__wa.shares.length === ${n + 1}`, 15000);
      sh = (await waState(b)).shares[n];
      check(`wa honor ${kind}: JPEG + list text`, sh && sh.files[0]?.type === 'image/jpeg' && sh.files[0].name.startsWith(kind === 'top' ? 'لوحة-الشرف-الأكثر-حضوراً' : 'لوحة-الشرف-')
        && sh.text.startsWith('*لوحة الشرف') && (kind === 'top' ? sh.text.includes('🥇 ١.') : sh.text.includes('• ')), JSON.stringify(sh).slice(0, 300));
    }

    await b.hash('#/reports');
    let n = (await waState(b)).shares.length;
    await waTap(b, '#view [data-action="wa-share"]');
    await b.waitFor(`window.__wa.shares.length === ${n + 1}`, 15000);
    sh = (await waState(b)).shares[n];
    check('wa reports: Excel file + summary text', sh && sh.files[0]?.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      && /^رجال-الفجر-.+\.xlsx$/.test(sh.files[0].name) && sh.files[0].size > 3000 && sh.text.includes('عدد الطلاب: ٢٥') && sh.text.includes('مرفق ملف Excel'), JSON.stringify(sh).slice(0, 300));

    await b.hash('#/cards?id=FAJR22');
    n = (await waState(b)).shares.length;
    await b.click('#view [data-action="wa-card"]');
    await b.waitFor(`window.__wa.shares.length === ${n + 1}`, 15000);
    sh = (await waState(b)).shares[n];
    check('wa single card: high-res card PNG + caption', sh && sh.files[0]?.type === 'image/png' && /-FAJR22\.png$/.test(sh.files[0].name) && sh.files[0].size > 50000
      && sh.text.startsWith('بطاقة حضور صلاة الفجر'), JSON.stringify(sh).slice(0, 300));

    // Desktop fallback (no file sharing): the file is downloaded and the chooser link opens with the text.
    await b.evaluate('window.__waCanShare = false; true');
    await b.hash('#/today');
    let o = (await waState(b)).opens.length;
    await waTap(b, '#view [data-action="wa-share"]');
    await b.waitFor(`window.__wa.opens.length === ${o + 1}`, 15000);
    st = await waState(b);
    check('wa fallback: wa.me chooser link (noopener) with the summary text', st.opens[o].u.startsWith('https://wa.me/?text=') && st.opens[o].f === 'noopener'
      && /حضر \*[٠-٩]+\*/.test(waText(st.opens[o].u)), st.opens[o].u.slice(0, 80));
    await b.evaluate('window.__waCanShare = true; true');

    // Student page: report text to the chooser.
    await b.hash('#/student/FAJR22');
    const name = await text(b, '#view .profile-name');
    o = (await waState(b)).opens.length;
    await b.click('#view [data-action="wa-report"]');
    await b.waitFor(`window.__wa.opens.length === ${o + 1}`, 5000);
    st = await waState(b);
    const rep = waText(st.opens[o].u);
    check('wa student: report text to the chat chooser', st.opens[o].u.startsWith('https://wa.me/?text=') && rep.includes(`الطالب: ${name}`) && rep.includes('الحضور:'), rep.slice(0, 120));

    // Parent: no country code yet → asked once, saved, then wa.me/<intl>.
    const phone = await b.evaluate(`import('/js/data/repo.js').then((m) => m.getStudent('FAJR22')).then((s) => s.parentPhone)`);
    check('wa parent: demo parent number is local (starts with 0)', /^0\d+$/.test(phone), phone);
    check('wa parent: country code empty by default', (await b.evaluate(`${SETTINGS_JS}.then((s) => s.countryCode)`)) === '');
    await b.click('#view [data-action="wa-parent"]');
    await b.waitFor(`!!document.querySelector('.modal .restore-option.is-wa')`, 5000);
    await sleep(250);
    const opts = await b.evaluate(`[...document.querySelectorAll('.modal .restore-option')].map((x) => ({ a: x.dataset.action, d: x.disabled }))`);
    check('wa parent: absent / present / report choices', opts.map((x) => x.a).join() === 'absent,present,report', JSON.stringify(opts));
    await b.screenshot(join(dir, 'parent-menu.png'));
    const pick = opts.find((x) => x.a === 'absent' && !x.d) ? 'absent' : 'report';
    await b.click(`.modal .restore-option[data-action="${pick}"]`);
    await b.waitFor(`!!document.querySelector('.modal .cc-input')`, 5000);
    await sleep(250);
    await b.type('.modal .cc-input', '966');
    await b.screenshot(join(dir, 'country-code.png'));
    o = (await waState(b)).opens.length;
    await modalAction(b, 'save');
    await b.waitFor(`window.__wa.opens.length === ${o + 1}`, 5000);
    st = await waState(b);
    const intl = '966' + phone.slice(1);
    const msg = waText(st.opens[o].u);
    check('wa parent: opens the parent chat in international form with the template text',
      st.opens[o].u.startsWith(`https://wa.me/${intl}?text=`) && msg.includes(name) && !/\{[^}]+\}/.test(msg)
      && (pick === 'absent' ? msg.includes('لم يحضر') : msg.includes('تقرير')), st.opens[o].u.slice(0, 60) + ' ' + msg.slice(0, 80));
    check('wa parent: country code saved', (await b.evaluate(`${SETTINGS_JS}.then((s) => s.countryCode)`)) === '966');
    await sleep(400);
    await b.click('#view [data-action="wa-parent"]');
    await b.waitFor(`!!document.querySelector('.modal .restore-option.is-wa')`, 5000);
    await sleep(250);
    o = (await waState(b)).opens.length;
    await b.click('.modal .restore-option[data-action="report"]');
    await b.waitFor(`window.__wa.opens.length === ${o + 1}`, 5000);
    st = await waState(b);
    check('wa parent: second message without asking again', !(await b.evaluate(`!!document.querySelector('.modal-overlay:not(.is-leaving) .cc-input')`))
      && st.opens[o].u.startsWith(`https://wa.me/${intl}?text=`) && waText(st.opens[o].u).includes('الحضور:'), st.opens[o].u.slice(0, 60));

    // A student without a parent number: the parent button is disabled with a hint.
    const noPhone = await b.evaluate(`import('/js/data/repo.js').then((m) => m.listStudents()).then((l) => l.find((s) => !s.parentPhone)?.id || null)`);
    if (noPhone) {
      await b.hash(`#/student/${noPhone}`);
      check('wa parent: disabled with a hint when there is no number', await b.evaluate(`document.querySelector('#view [data-action="wa-parent"]').disabled
        && !!document.querySelector('#view .wa-hint a[href$="/edit"]')`));
    } else warn('wa: no demo student without a parent number');

    // Settings: country code validation and a template edit that the parent message then uses.
    await b.hash('#/settings');
    await b.type('#view .cc-input', '12a');
    check('wa settings: invalid country code flagged', await b.evaluate(`document.querySelector('#view .cc-input').getAttribute('aria-invalid') === 'true'`));
    await b.type('#view .cc-input', '+20');
    await b.evaluate(`document.querySelector('#view .cc-input').blur(); true`);
    await sleep(800);
    check('wa settings: «+20» saved as 20', (await b.evaluate(`${SETTINGS_JS}.then((s) => s.countryCode)`)) === '20');
    await b.evaluate(`(() => { const d = document.querySelector('#view details[data-tpl="parentReport"]'); d.open = true; return true; })()`);
    await b.type('#view details[data-tpl="parentReport"] textarea', 'تقرير مخصص: ');
    await b.click('#view details[data-tpl="parentReport"] [data-ph="اسم_الطالب"]');
    await sleep(900);
    const tpl = await b.evaluate(`${SETTINGS_JS}.then((s) => s.messageTemplates)`);
    check('wa settings: template edited with a placeholder chip and saved', tpl?.parentReport === 'تقرير مخصص: {اسم_الطالب}', JSON.stringify(tpl));
    await b.hash('#/student/FAJR22');
    await b.click('#view [data-action="wa-parent"]');
    await b.waitFor(`!!document.querySelector('.modal .restore-option.is-wa')`, 5000);
    await sleep(250);
    o = (await waState(b)).opens.length;
    await b.click('.modal .restore-option[data-action="report"]');
    await b.waitFor(`window.__wa.opens.length === ${o + 1}`, 5000);
    st = await waState(b);
    check('wa parent: custom template and new country code used', st.opens[o].u.startsWith('https://wa.me/20' + phone.slice(1) + '?text=')
      && waText(st.opens[o].u) === `تقرير مخصص: ${name}`, st.opens[o].u.slice(0, 100));
    await b.hash('#/settings');
    await b.evaluate(`(() => { const d = document.querySelector('#view details[data-tpl="parentReport"]'); d.open = true; return true; })()`);
    // the «تُفتح محادثة ولي الأمر…» toast of the previous step may still sit over the bottom of the page
    await b.evaluate(`document.querySelectorAll('.toast-host > *').forEach((t) => t.remove()); true`);
    await b.click('#view [data-reset="parentReport"]');
    await sleep(500);
    check('wa settings: reset to default', JSON.stringify(await b.evaluate(`${SETTINGS_JS}.then((s) => s.messageTemplates)`)) === '{}');
    const backup = await b.evaluate(`import('/js/data/repo.js').then((m) => m.exportBackup()).then((x) => x.settings)`);
    check('wa settings: country code in the backup file', backup.countryCode === '20' && JSON.stringify(backup.messageTemplates) === '{}', JSON.stringify({ c: backup.countryCode, t: backup.messageTemplates }));
    check('wa: no page JS errors', !b.errors.length, b.errors.join(' | '));
    void mosque;
  } catch (err) {
    check('wa: completed without exception', false, String(err?.stack || err));
    await b.screenshot(join(dir, 'zz-failure.png')).catch(() => {});
  } finally { await b.close(); }
}

// ---------------------------------------------------------------- phase: a11y ------------------------------
const A11Y_AUDIT = `(() => {
  const out = { unnamed: [], tabindex: [], imgAlt: [], unlabeledImg: [], small: [] };
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && !el.closest('[hidden],[inert]'); };
  const desc = (el) => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).join('.') : '') + (el.dataset.action ? '[' + el.dataset.action + ']' : '');
  const textOf = (n) => n.nodeType === 3 ? n.textContent : n.nodeType !== 1 || n.closest('[aria-hidden="true"]') || getComputedStyle(n).display === 'none' ? ''
    : n.tagName === 'IMG' ? n.alt || '' : n.getAttribute('role') === 'img' ? n.getAttribute('aria-label') || '' : [...n.childNodes].map(textOf).join('');
  const name = (el) => {
    const l = (el.getAttribute('aria-label') || '').trim(); if (l) return l;
    const lb = el.getAttribute('aria-labelledby');
    if (lb) { const t = lb.split(/\\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ').trim(); if (t) return t; }
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
      if (el.labels && [...el.labels].some((x) => x.textContent.trim())) return 'label';
      if (el.type === 'button' || el.type === 'submit') return el.value;
      return el.getAttribute('title') || '';
    }
    return [...el.childNodes].map(textOf).join('').trim() || el.getAttribute('title') || '';
  };
  for (const el of document.querySelectorAll('button, a[href], [role="button"], [role="tab"], input:not([type="hidden"]), select, textarea, [role="switch"], [role="checkbox"]')) {
    if (el.closest('[aria-hidden="true"]')) continue;
    if (!name(el)) out.unnamed.push(desc(el));
    if (!vis(el) || el.disabled || el.id === 'view' || el.classList.contains('skip-link')) continue;
    // inline links inside running text are exempt (WCAG 2.5.5); checkboxes/radios count with their label
    if (el.tagName === 'A' && !el.className && el.closest('p, li, small, .field-hint')) continue;
    const box = el.tagName === 'INPUT' && /checkbox|radio/.test(el.type) ? el.closest('label') || el : el;
    const r = box.getBoundingClientRect();
    let w = r.width, h = r.height;
    const a = getComputedStyle(box, '::after');
    if (a.content !== 'none' && a.position === 'absolute') { // invisible hit-area extension (css: touch targets)
      w = Math.max(w, r.width - (parseFloat(a.left) || 0) - (parseFloat(a.right) || 0));
      h = Math.max(h, r.height - (parseFloat(a.top) || 0) - (parseFloat(a.bottom) || 0));
    }
    if (w < 43.5 || h < 43.5) out.small.push(desc(el) + ' ' + Math.round(w) + '×' + Math.round(h));
  }
  for (const el of document.querySelectorAll('[tabindex]')) if (Number(el.getAttribute('tabindex')) > 0) out.tabindex.push(desc(el));
  for (const el of document.querySelectorAll('img')) if (!el.hasAttribute('alt')) out.imgAlt.push(desc(el));
  for (const el of document.querySelectorAll('[role="img"]')) if (!el.closest('[aria-hidden="true"]') && !(el.getAttribute('aria-label') || '').trim() && !el.getAttribute('aria-labelledby')) out.unlabeledImg.push(desc(el));
  for (const k of Object.keys(out)) out[k] = [...new Set(out[k])].slice(0, 8);
  out.lang = document.documentElement.lang === 'ar' && document.documentElement.dir === 'rtl';
  return out;
})()`;

function a11yProblems(a) {
  const p = [];
  if (a.unnamed.length) p.push('no accessible name: ' + a.unnamed.join(', '));
  if (a.tabindex.length) p.push('positive tabindex: ' + a.tabindex.join(', '));
  if (a.imgAlt.length) p.push('img without alt: ' + a.imgAlt.join(', '));
  if (a.unlabeledImg.length) p.push('role=img without label: ' + a.unlabeledImg.join(', '));
  if (a.small.length) p.push('touch target < 44px: ' + a.small.join(', '));
  if (!a.lang) p.push('html lang/dir');
  return p;
}

// One Tab press through CDP; returns what got focus and whether it shows a focus indicator.
const FOCUS_STATE = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return { tag: 'body' };
  const s = getComputedStyle(el); const r = el.getBoundingClientRect();
  const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
  const ring = outline || (s.boxShadow && s.boxShadow !== 'none');
  // The ring must not be clipped: an ancestor with paint containment (content-visibility, contain: paint) or
  // hidden overflow cuts off whatever the outline draws outside its own box.
  let clipped = null;
  if (outline) {
    const e = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth);
    if (e > 0) {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const as = getComputedStyle(a);
        if (as.contentVisibility !== 'auto' && !/paint|strict|content/.test(as.contain) && !/hidden|clip/.test(as.overflowX + as.overflowY)) continue;
        const ar = a.getBoundingClientRect();
        if (r.left - e < ar.left - 0.5 || r.right + e > ar.right + 0.5 || r.top - e < ar.top - 0.5 || r.bottom + e > ar.bottom + 0.5) {
          clipped = typeof a.className === 'string' && a.className ? a.tagName.toLowerCase() + '.' + a.className.split(/\\s+/)[0] : a.tagName.toLowerCase();
          break;
        }
      }
    }
  }
  return { tag: el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.split(/\\s+/)[0] : ''),
    ring: ring && !clipped, clipped, visible: r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight, skip: el.classList.contains('skip-link') };
})()`;

async function tabOnce(b) {
  for (const type of ['keyDown', 'keyUp']) await b.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await sleep(60);
  return b.evaluate(FOCUS_STATE);
}

async function phaseA11y() {
  const confs = [
    { name: '390-light', w: 390, h: 844, dark: false },
    { name: '390-dark', w: 390, h: 844, dark: true },
    { name: '1280', w: 1280, h: 800, dark: false },
  ];
  for (const conf of confs) {
    const b = await launch();
    try {
      await b.viewport(conf.w, conf.h, { dark: conf.dark });
      await b.goto(SEED_ROUTE('#/scan'));
      await b.settled();
      for (const hash of ROUTES) {
        await b.hash(hash);
        const p = a11yProblems(await b.evaluate(A11Y_AUDIT));
        check(`a11y ${conf.name} ${hash}`, !p.length, p.join('; '));
      }
      // dialogs: delete confirmation (student page) and the cards student picker
      await b.hash('#/student/FAJR22');
      await b.click('#view .action-danger');
      await b.waitFor(`!!document.querySelector('.modal-overlay .modal')`, 3000);
      await sleep(300);
      let p = a11yProblems(await b.evaluate(A11Y_AUDIT));
      check(`a11y ${conf.name} confirm dialog`, !p.length, p.join('; '));
      await modalAction(b, 'cancel');
      await b.hash('#/cards');
      await b.click('#view [data-action="pick"]');
      await b.waitFor(`!!document.querySelector('.modal-overlay .modal')`, 3000);
      await sleep(300);
      p = a11yProblems(await b.evaluate(A11Y_AUDIT));
      check(`a11y ${conf.name} student picker dialog`, !p.length, p.join('; '));
      await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
      await sleep(300);
      if (conf.name !== '390-dark') {
        // keyboard: after navigation focus is on the view (#view); the skip link shows when focused; 20 Tab
        // stops from the view are each visible with a focus indicator
        for (const hash of ['#/students', '#/settings', '#/honor']) {
          await b.goto(base + hash);
          await b.settled();
          check(`a11y ${conf.name} keyboard ${hash}: focus moves to the view after navigation`, await b.evaluate(`document.activeElement?.id === 'view'`));
          await b.evaluate(`document.querySelector('.skip-link').focus(); true`);
          // It slides in; on a busy page (the honor board drawing) the slide can take longer, so wait up to 3 s.
          let skip = null;
          for (let i = 0; i < 15; i++) {
            await sleep(200);
            skip = await b.evaluate(`(() => { const a = document.querySelector('.skip-link'); const r = a.getBoundingClientRect(); const s = getComputedStyle(a);
              return { visible: r.top >= 0 && r.bottom <= innerHeight && r.width > 0, ring: s.outlineStyle !== 'none' || s.boxShadow !== 'none', target: a.getAttribute('href'), focused: document.activeElement === a, top: Math.round(r.top) }; })()`);
            if (skip.visible || !skip.focused) break;
          }
          await b.evaluate(`document.getElementById('view').focus(); true`);
          check(`a11y ${conf.name} keyboard ${hash}: skip link visible when focused`, skip.visible && skip.target === '#view', JSON.stringify(skip));
          const stops = [];
          for (let i = 0; i < 20; i++) {
            const st = await tabOnce(b);
            if (st.tag === 'body') break; // past the last control of the page
            stops.push(st);
          }
          const bad = stops.map((st, i) => (!st.ring || !st.visible ? `#${i + 1} ${st.tag}${st.clipped ? ` (focus ring clipped by ${st.clipped})` : st.ring ? '' : ' (no focus ring)'}${st.visible ? '' : ' (off-screen)'}` : null)).filter(Boolean);
          check(`a11y ${conf.name} keyboard ${hash}: Tab stops visible with a focus indicator`, stops.length >= 5 && !bad.length, `${stops.length} stops; ${bad.slice(0, 5).join(', ')}`);
        }
      }
      check(`a11y ${conf.name}: no page JS errors`, !b.errors.length, b.errors.join(' | '));
    } finally { await b.close(); }
  }
}

// ---------------------------------------------------------------- phase: setup -----------------------------
// The nav items a user can see right now (data-nav ids, in order).
const NAV_SHOWN = `[...document.querySelectorAll('#nav-items .nav-item')].filter((a) => a.getBoundingClientRect().width > 0).map((a) => a.dataset.nav)`;
const NAV_PHONE = ['scan', 'today', 'students', 'honor', 'reports'];
const NAV_DESKTOP = [...NAV_PHONE, 'cards', 'settings'];

// «تجهيز البرنامج» (1.7.0): a fresh install opened on its start address lands on #/setup; the checklist in its
// empty (with the join offer), half-done and done states; the join offer opening the camera on the sync tab; the
// settings row. At 390/1280 × light/dark: screenshots, the a11y audit, overflow and Latin digits. Screenshots in setup/.
async function phaseSetup() {
  const dir = join(outDir, 'setup');
  mkdirSync(dir, { recursive: true });
  const confs = [
    { name: '390-light', w: 390, h: 844, dark: false },
    { name: '390-dark', w: 390, h: 844, dark: true },
    { name: '1280-light', w: 1280, h: 800, dark: false },
    { name: '1280-dark', w: 1280, h: 800, dark: true },
  ];
  const REPO = `import('/js/data/repo.js')`;
  for (const conf of confs) {
    const tag = conf.name;
    const b = await launch();
    const audit = async (what) => {
      const p = a11yProblems(await b.evaluate(A11Y_AUDIT));
      check(`a11y setup ${tag} ${what}`, !p.length, p.join('; '));
      const a = await b.evaluate(AUDIT);
      check(`setup ${tag} ${what}: no overflow and no Latin digits`, a.overflow <= 1 && !a.latin.length && !!a.title, `overflow ${a.overflow}; title «${a.title}»; ${JSON.stringify(a.latin.slice(0, 5))}`);
    };
    const state = () => b.evaluate(`(() => ({ progress: document.querySelector('#view [data-setup-progress]')?.textContent.trim(),
      title: document.querySelector('#view .setup-hero-title')?.textContent.trim(),
      done: [...document.querySelectorAll('#view [data-setup-item]')].filter((li) => li.dataset.done === 'true').map((li) => li.dataset.setupItem),
      join: !!document.querySelector('#view [data-setup-join]') }))()`);
    try {
      await b.viewport(conf.w, conf.h, { dark: conf.dark });
      await b.goto(base);
      await b.settled();
      check(`setup ${tag}: a fresh install opened on its start address lands on «تجهيز البرنامج»`, await b.evaluate(`location.hash === '#/setup' && !!document.querySelector('#view [data-setup]')`), await b.evaluate('location.hash'));
      const nav = await b.evaluate(NAV_SHOWN);
      check(`setup ${tag}: nav order`, JSON.stringify(nav) === JSON.stringify(conf.w < 700 ? NAV_PHONE : NAV_DESKTOP), JSON.stringify(nav));

      // ---- empty: «٠ من ٤», the join offer ----
      let s = await state();
      check(`setup ${tag} empty: «الخطوات الأساسية» «٠ من ٤», nothing done, the join offer shown`, s.progress === '٠ من ٤' && s.title === 'الخطوات الأساسية' && !s.done.length && s.join, JSON.stringify(s));
      await b.screenshot(join(dir, `${tag}-empty.png`), { full: true });
      await audit('empty');

      // ---- the join offer: one tap to the camera on the sync tab ----
      await b.click('#view [data-setup-join] a');
      const dlg = await b.waitFor(`location.hash === '#/settings?tab=sync' && !!document.querySelector('.modal-overlay:not(.is-leaving) .modal video')
        && !!document.querySelector('[data-settings-tab="sync"][aria-selected="true"]')`, 10000);
      check(`setup ${tag}: «انضم بمسح رمز الجوال الرئيسي» opens the join camera on the sync tab and drops the flag`, dlg, await b.evaluate('location.hash'));
      await sleep(600);
      await b.screenshot(join(dir, `${tag}-join-camera.png`));
      const p = a11yProblems(await b.evaluate(A11Y_AUDIT));
      check(`a11y setup ${tag} join camera dialog`, !p.length, p.join('; '));
      await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
      check(`setup ${tag}: the join camera closes`, await b.waitFor(`!document.querySelector('.modal-overlay')`, 5000));

      // ---- half: a name and three students without photos ----
      await b.hash('#/setup');
      await b.type('#view [data-setup-name]', 'جامع النور');
      await b.waitFor(`${REPO}.then((m) => m.getSettings()).then((x) => x.mosqueName === 'جامع النور')`, 5000);
      await b.evaluate(`${REPO}.then(async (m) => { for (const name of ['أحمد علي', 'خالد سعيد', 'يوسف عمر']) await m.createStudent({ name }); return true; })`);
      await b.hash('#/today');
      await b.hash('#/setup');
      s = await state();
      check(`setup ${tag} half: «٢ من ٤» (name, students), no join offer`, s.progress === '٢ من ٤' && s.title === 'الخطوات الأساسية'
        && JSON.stringify(s.done) === '["name","students"]' && !s.join, JSON.stringify(s));
      check(`setup ${tag} half: «إضافة الصور بسرعة (٣)» and «لن نستخدم الصور»`, await b.evaluate(`(() => { const li = document.querySelector('#view [data-setup-item="photos"]');
        return li.textContent.includes('إضافة الصور بسرعة (٣)') && !!li.querySelector('[data-act="setup-no-photos"]'); })()`));
      await b.screenshot(join(dir, `${tag}-half.png`), { full: true });
      await audit('half');

      await b.hash('#/settings');
      const row = await b.evaluate(`(() => { const a = document.querySelector('#view a[data-setup-row]');
        return a ? { first: a === document.querySelector('#view .settings-page').firstElementChild, text: a.textContent.trim(), href: a.getAttribute('href') } : null; })()`);
      check(`setup ${tag}: settings opens with the «تجهيز البرنامج» row, «٢ من ٤»`, row?.first && row.text.includes('تجهيز البرنامج') && row.text.includes('٢ من ٤') && row.href === '#/setup', JSON.stringify(row));
      await b.screenshot(join(dir, `${tag}-settings-row.png`));
      await audit('settings row');

      // ---- done: «لن نستخدم الصور» and «تم» on the cards, by real taps ----
      await b.hash('#/setup');
      await b.click('#view [data-act="setup-no-photos"]');
      await b.waitFor(`!!document.querySelector('#view [data-setup-item="photos"][data-done="true"]')`, 5000);
      await b.click('#view [data-act="setup-cards-done"]');
      await b.waitFor(`!!document.querySelector('#view [data-setup-item="cards"][data-done="true"]')`, 5000);
      s = await state();
      check(`setup ${tag} done: «البرنامج جاهز» «٤ من ٤»`, s.progress === '٤ من ٤' && s.title === 'البرنامج جاهز'
        && ['name', 'students', 'photos', 'cards'].every((id) => s.done.includes(id)), JSON.stringify(s));
      check(`setup ${tag} done: photos hidden, none deleted`, await b.evaluate(`document.querySelector('#view [data-setup-item="photos"]').textContent.includes('ولم تُحذف أي صورة')`));
      await b.screenshot(join(dir, `${tag}-done.png`), { full: true });
      await audit('done');

      // ---- «إخفاء قائمة التجهيز» → the scan screen; the next launch does not land on setup ----
      await b.click('#view [data-act="setup-dismiss"]');
      check(`setup ${tag}: «إخفاء قائمة التجهيز» goes to the scan screen`, await b.waitFor(`location.hash === '#/scan'`, 5000));
      await b.goto(base + '#/scan');
      await b.settled();
      check(`setup ${tag}: a returning user is not sent to setup`, await b.evaluate(`location.hash === '#/scan'`));
      check(`setup ${tag}: no page JS errors`, !b.errors.length, b.errors.slice(0, 3).join(' | '));
    } catch (err) {
      check(`setup ${tag}: completed without exception`, false, String(err?.stack || err));
      await b.screenshot(join(dir, `zz-failure-${tag}.png`)).catch(() => {});
    } finally { await b.close(); }
  }
  console.log(`setup: screenshots in ${dir}`);
}

// ---------------------------------------------------------------- phase: matrix ----------------------------
// Option-combination matrix. Every expectation is computed in node, independently of the app's modules: dates
// with the platform's Umm al-Qura calendar (Intl), counts from the raw IndexedDB rows (not the DOM).
const AR = '٠١٢٣٤٥٦٧٨٩';
const ar = (v) => String(v).replace(/[0-9]/g, (d) => AR[d]);
const H_MONTHS = ['محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة', 'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'];
const G_MONTHS = ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول'];
const X_DAY = 86400000;
const xMs = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const xPlus = (ymd, n) => new Date(xMs(ymd) + n * X_DAY).toISOString().slice(0, 10);
const xLocalToday = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; };
const xUmq = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' });
function xParts(ymd, cal, offset) {
  if (cal === 'hijri') {
    const p = xUmq.formatToParts(new Date(xMs(xPlus(ymd, offset))));
    const g = (t) => Number(p.find((x) => x.type === t).value);
    return { y: g('year'), m: g('month'), d: g('day'), month: H_MONTHS[g('month') - 1], suffix: 'هـ' };
  }
  const [y, m, d] = ymd.split('-').map(Number);
  return { y, m, d, month: G_MONTHS[m - 1], suffix: 'م' };
}
/** The month of `cal` containing `ymd`, found by walking days (no month-start arithmetic). */
function xMonth(ymd, cal, offset) {
  const key = (d) => { const p = xParts(d, cal, offset); return p.y * 100 + p.m; };
  const k = key(ymd);
  let start = ymd, end = ymd;
  while (key(xPlus(start, -1)) === k) start = xPlus(start, -1);
  while (key(xPlus(end, 1)) === k) end = xPlus(end, 1);
  const p = xParts(ymd, cal, offset);
  return { start, end, label: `${p.month} ${ar(p.y)}${p.suffix}` };
}
const xWeek = (ymd) => { const back = (new Date(xMs(ymd)).getUTCDay() + 1) % 7; const start = xPlus(ymd, -back); return { start, end: xPlus(start, 6) }; };
function xSpan({ start, end }, cal, offset, withDays = false) {
  const a = xParts(start, cal, offset), b = xParts(end, cal, offset);
  const D = (p) => (withDays ? ar(p.d) + ' ' : '');
  const Y = (p) => `${ar(p.y)}${p.suffix}`;
  if (a.y === b.y && a.m === b.m) return withDays ? `${D(a)}– ${D(b)}${a.month} ${Y(a)}` : `${a.month} ${Y(a)}`;
  if (a.y === b.y) return `${D(a)}${a.month} – ${D(b)}${b.month} ${Y(b)}`;
  return `${D(a)}${a.month} ${Y(a)} – ${D(b)}${b.month} ${Y(b)}`;
}
const xDateLine = (ymd, cal, offset) => { const p = xParts(ymd, cal, offset); return `${ar(p.d)} ${p.month} ${ar(p.y)}${p.suffix}`; };
const xPct = (r) => (r === null ? '—' : ar(Math.round(r * 100)) + '٪');

// Raw IndexedDB rows (not through the app's repository).
const RAW_DB = `new Promise((resolve, reject) => {
  const q = indexedDB.open('fajr-attendance');
  q.onerror = () => reject(q.error);
  q.onsuccess = () => { const db = q.result; const t = db.transaction(['students', 'attendance', 'settings']); const out = {}; let n = 0;
    for (const st of ['students', 'attendance', 'settings']) { const g = t.objectStore(st).getAll(); g.onsuccess = () => { out[st] = g.result; if (++n === 3) { db.close();
      resolve({ students: out.students.map((s) => ({ id: s.id, name: s.name, halaqa: s.halaqa || '', registeredOn: s.registeredOn, deleted: !!s.deleted, phone: s.parentPhone || '', photo: !!s.photo, birth: s.birthDate || '' })),
        att: out.attendance.map((r) => ({ studentId: r.studentId, date: r.date, deleted: !!r.deleted, createdAt: r.createdAt })),
        settings: (out.settings[0] ? { ...out.settings[0], mosqueLogo: !!out.settings[0].mosqueLogo } : {}) }); } }; } };
})`;

/** Independent model of the counting rules over raw rows. */
function xModel(db, today) {
  const students = db.students.filter((s) => !s.deleted);
  const live = db.att.filter((r) => !r.deleted);
  const sess = new Set(live.map((r) => r.date));
  const pres = new Map();
  for (const r of live) { if (!pres.has(r.studentId)) pres.set(r.studentId, new Set()); pres.get(r.studentId).add(r.date); }
  const days = (a, b) => { const out = []; for (let d = a; d <= b; d = xPlus(d, 1)) out.push(d); return out; };
  const pool = (halaqa) => students.filter((s) => halaqa === null || (halaqa === '' ? !s.halaqa : s.halaqa === halaqa));
  const stats = (s, r) => {
    const lo = r.start > s.registeredOn ? r.start : s.registeredOn, hi = r.end < today ? r.end : today;
    let p = 0, a = 0;
    if (lo <= hi) for (const d of days(lo, hi)) if (sess.has(d)) (pres.get(s.id)?.has(d) ? p++ : a++);
    return { p, a, rate: p + a ? p / (p + a) : null };
  };
  const attended = (s, r) => [...(pres.get(s.id) || [])].filter((d) => d >= r.start && d <= r.end).length;
  const cmp = (x, y) => x.name.localeCompare(y.name, 'ar');
  return {
    students, live, sess, pool,
    report(halaqa, r) {
      const rows = pool(halaqa).map((s) => ({ name: s.name, ...stats(s, r) }));
      const hi = r.end < today ? r.end : today;
      const sessions = r.start <= hi ? days(r.start, hi).filter((d) => sess.has(d)).length : 0;
      const P = rows.reduce((n, x) => n + x.p, 0), A = rows.reduce((n, x) => n + x.a, 0);
      return { rows, sessions, avg: P + A ? P / (P + A) : null };
    },
    participants: (halaqa, r) => pool(halaqa).filter((s) => attended(s, r) > 0).sort(cmp).map((s) => s.name),
    top(halaqa, r) {
      const list = pool(halaqa).map((s) => ({ name: s.name, count: attended(s, r) })).filter((x) => x.count > 0).sort((x, y) => y.count - x.count || cmp(x, y));
      list.forEach((x, i) => { x.rank = i && list[i - 1].count === x.count ? list[i - 1].rank : i + 1; });
      return list.filter((x) => x.rank <= 10);
    },
    day(halaqa, ymd) {
      const ps = pool(halaqa);
      const present = ps.filter((s) => pres.get(s.id)?.has(ymd)).map((s) => s.name).sort();
      const absent = sess.has(ymd) ? ps.filter((s) => s.registeredOn <= ymd && !pres.get(s.id)?.has(ymd)).map((s) => s.name).sort() : [];
      return { present, absent, session: sess.has(ymd) };
    },
    allRange() { let start = today; for (const s of students) if (s.registeredOn < start) start = s.registeredOn; return { start, end: today }; },
  };
}

// DOM readers
const READ_HONOR = `(() => ({
  tiles: [...document.querySelectorAll('#view .board-tile .tile-name')].map((e) => e.textContent),
  rows: [...document.querySelectorAll('#view .board-row')].map((r) => ({ name: r.querySelector('.board-row-name').textContent,
    rank: r.querySelector('.medal, .rank-num').textContent, count: r.querySelector('.board-row-count strong').textContent })),
  period: [document.querySelector('#view .board-period span')?.textContent, document.querySelector('#view .board-period small')?.textContent],
  title: document.querySelector('#view .period-title')?.textContent, sub: document.querySelector('#view .period-sub')?.textContent,
  pill: document.querySelector('#view .board-pill')?.textContent, empty: !!document.querySelector('#view .board .empty, #view .board [class*="empty"]'),
  wa: document.querySelector('#view [data-action="wa-share"]')?.disabled }))()`;
const READ_REPORT = `(() => ({
  rows: [...document.querySelectorAll('#view .report-row')].map((r) => ({ name: r.querySelector('.report-name').textContent,
    p: r.querySelector('.is-present').textContent, a: r.querySelector('.is-absent').textContent, rate: r.querySelector('.rate-text').textContent })),
  students: document.querySelector('#view .stat-students .stat-value')?.textContent, sessions: document.querySelector('#view .stat-sessions .stat-value')?.textContent,
  avg: document.querySelector('#view .stat-gold .stat-value')?.textContent,
  title: document.querySelector('#view .period-title')?.textContent, sub: document.querySelector('#view .period-sub')?.textContent }))()`;
const READ_TODAY = `(() => ({
  present: [...document.querySelectorAll('#view .present-grid .tile-name')].map((e) => e.textContent).sort(),
  absent: [...document.querySelectorAll('#view .absent-list .list-title')].map((e) => e.textContent).sort(),
  count: document.querySelector('#view .day-count-text')?.textContent || null,
  main: document.querySelector('#view .day-card .period-title')?.textContent, sub: document.querySelector('#view .day-card .period-sub')?.textContent,
  noSession: /لم يُسجَّل حضور/.test(document.querySelector('#view .today-body')?.textContent || '') }))()`;

async function setHalaqa(b, halaqa) {
  const v = halaqa === null ? '\u0000all' : halaqa === '' ? '\u0000none' : halaqa;
  await b.evaluate(`(() => { const s = document.querySelector('#view select.halaqa-filter'); s.value = ${JSON.stringify(v)}; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; })()`);
  await sleep(150);
}
async function reload(b) {
  await b.send('Page.reload', { ignoreCache: false });
  await sleep(200);
  await b.waitFor(`document.readyState === 'complete'`);
  await b.settled();
}
const saveSettingsJs = (patch) => `import('/js/data/repo.js').then((m) => m.saveSettings(${JSON.stringify(patch)})).then(() => true)`;
const arList = (a) => JSON.stringify(a.slice(0, 4));
const sameList = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Names listed in a WhatsApp text (lines matching `re`, group 1) = `want` (or its first k + «… وN آخرون»). */
function waList(text, re, want, { ordered = true } = {}) {
  const lines = text.split('\n');
  const got = lines.map((l) => re.exec(l)?.[1]).filter(Boolean);
  const k = got.length;
  const tail = lines.find((l) => /^… و[٠-٩]+ آخرون$/.test(l));
  const rest = want.length - k;
  const okHead = ordered ? sameList(got, want.slice(0, k)) : got.every((g) => want.includes(g)) && new Set(got).size === k;
  const okTail = rest === 0 ? !tail : tail === `… و${ar(rest)} آخرون`;
  return { ok: okHead && okTail && (k > 0 || !want.length), detail: `listed ${k}/${want.length}${tail ? ' + ' + tail : ''}; ${arList(got)}` };
}

// Captures shared files (navigator.share), downloads (<a download> of blob URLs) and window.open links.
const CAPTURE_STUB = `(() => {
  window.__cap = []; window.__capPending = 0;
  const b64 = async (blob) => { const u = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  const push = (via, f, text) => { window.__capPending++; b64(f).then((d) => { window.__cap.push({ via, name: f.name, type: f.type, size: f.size, b64: d, text: text || '' }); }).finally(() => { window.__capPending--; }); };
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
  Object.defineProperty(navigator, 'share', { configurable: true, value: (d) => { const fs = d.files || []; if (!fs.length) window.__cap.push({ via: 'share', text: d.text || '' }); for (const f of fs) push('share', f, d.text); return Promise.resolve(); } });
  window.open = (u) => { window.__cap.push({ via: 'open', url: String(u), text: decodeURIComponent(String(u).split('?text=')[1] || '') }); return null; };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download && this.href.startsWith('blob:')) { const name = this.download; window.__capPending++;
      fetch(this.href).then((r) => r.blob()).then((bl) => push('download', new File([bl], name, { type: bl.type }))).finally(() => { window.__capPending--; }); return; }
    return click.call(this); };
  return true; })()`;
async function captured(b, n, ms = 30000) {
  if (!await b.waitFor(`window.__cap.length > ${n} && window.__capPending === 0`, ms)) return null;
  return b.evaluate(`(() => { const c = window.__cap[${n}]; return c; })()`);
}

// Minimal .xlsx reader (python3 zipfile + ElementTree): sheets, right-to-left flag, rows as dense arrays.
const XLSX_PY = `
import sys, json, zipfile, re
from xml.etree import ElementTree as ET
M = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
z = zipfile.ZipFile(sys.argv[1])
names = z.namelist()
ss = []
if 'xl/sharedStrings.xml' in names:
    for si in ET.fromstring(z.read('xl/sharedStrings.xml')).findall(M + 'si'):
        ss.append(''.join(t.text or '' for t in si.iter(M + 't')))
wb = ET.fromstring(z.read('xl/workbook.xml'))
rels = {r.get('Id'): r.get('Target') for r in ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))}
def col(ref):
    n = 0
    for ch in re.match('[A-Z]+', ref).group(0): n = n * 26 + ord(ch) - 64
    return n - 1
out = []
for sh in wb.find(M + 'sheets'):
    t = rels[sh.get(R + 'id')]
    path = t.lstrip('/') if t.startswith('/') else 'xl/' + t
    x = ET.fromstring(z.read(path))
    sv = x.find(M + 'sheetViews/' + M + 'sheetView')
    rows = []
    for row in x.iter(M + 'row'):
        cells = []
        for c in row.findall(M + 'c'):
            ty = c.get('t'); v = c.find(M + 'v')
            if ty == 's': val = ss[int(v.text)]
            elif ty == 'inlineStr': val = ''.join(tt.text or '' for tt in c.iter(M + 't'))
            else: val = v.text if v is not None and v.text is not None else ''
            i = col(c.get('r'))
            while len(cells) < i: cells.append('')
            cells.append(val)
        rows.append(cells)
    out.append({'name': sh.get('name'), 'rtl': sv is not None and sv.get('rightToLeft') in ('1', 'true'), 'rows': rows})
print(json.dumps(out, ensure_ascii=False))
`;
function readXlsx(buf, file) {
  writeFileSync(file, buf);
  const r = spawnSync('python3', ['-I', '-c', XLSX_PY, file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
}
const INDIC = /[٠-٩۰-۹]/;
/** RTL on every sheet and no Arabic-Indic digit in any cell or sheet name. */
function xlsxBasics(tag, sheets) {
  const bad = [];
  for (const s of sheets) {
    if (INDIC.test(s.name)) bad.push(`sheet name ${s.name}`);
    s.rows.forEach((r, i) => r.forEach((v, j) => { if (INDIC.test(v)) bad.push(`${s.name}!R${i + 1}C${j + 1} «${v.slice(0, 40)}»`); }));
  }
  check(`${tag}: every sheet right-to-left`, sheets.length && sheets.every((s) => s.rtl), sheets.map((s) => `${s.name}:${s.rtl}`).join(', '));
  check(`${tag}: Latin digits in every cell (no Arabic-Indic digits)`, !bad.length, bad.slice(0, 4).join('; '));
}
/** Full report workbook rows vs the independent model (pool, range). */
function xlsxReport(tag, sheets, model, halaqa, range, today) {
  const [sum, grid, log] = ['الملخص', 'الجدول', 'السجل'].map((n) => sheets.find((s) => s.name === n));
  if (!check(`${tag}: sheets الملخص/الجدول/السجل`, sum && grid && log, sheets.map((s) => s.name).join(','))) return;
  const rep = model.report(halaqa, range);
  const pool = model.pool(halaqa);
  const ids = new Set(pool.map((s) => s.id));
  const logN = model.live.filter((r) => ids.has(r.studentId) && r.date >= range.start && r.date <= range.end).length;
  check(`${tag}: row counts (summary ${pool.length}+2, grid ${pool.length}+1 × ${rep.sessions} day columns, log ${logN}+1)`,
    sum.rows.length === pool.length + 2 && grid.rows.length === pool.length + 1 && log.rows.length === logN + 1
    && (grid.rows[0] || []).length === 3 + rep.sessions,
    `summary ${sum.rows.length}, grid ${grid.rows.length}×${(grid.rows[0] || []).length}, log ${log.rows.length}`);
  const byName = new Map(rep.rows.map((r) => [r.name, r]));
  const wrong = sum.rows.slice(2).filter((r) => { const e = byName.get(r[1]); return !e || Number(r[6]) !== e.p || Number(r[7]) !== e.a || String(r[8] ?? '') !== (e.rate === null ? '' : String(Math.round(e.rate * 100))); });
  check(`${tag}: summary present/absent/% per student = DB`, !wrong.length, JSON.stringify(wrong.slice(0, 2)));
}

// Overlap heuristic for key headers/controls: no two visible, non-nested elements intersect.
const OVERLAP = `(() => {
  const sel = '#page-title, #topbar button, #topbar a, #view h1, #view h2, #view h3, #view .btn, #view button, #view .period-title, #view .period-sub, #view .stat-value, #view .stat-label, #view select, #view input:not([type=hidden]):not([type=file]), #view .badge, #view .tile-name, #view .list-title, #nav .nav-item';
  const vis = (e) => { const s = getComputedStyle(e); const r = e.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.opacity !== '0' && !e.closest('.sr-only,[hidden],[aria-hidden="true"],.modal-overlay,.toast,.skip-link')
      && !(e.closest('details:not([open])') && !e.closest('summary')); }; // closed <details> content keeps stale boxes
  const els = [...new Set(document.querySelectorAll(sel))].filter(vis);
  // Content scrolls under fixed/sticky bars by design: only compare elements of the same layer.
  const layer = (e) => { for (let n = e; n && n !== document.body; n = n.parentElement) { const p = getComputedStyle(n).position; if (p === 'fixed' || p === 'sticky') return n; } return null; };
  const layers = new Map(els.map((e) => [e, layer(e)]));
  const out = [];
  for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
    const a = els[i], b = els[j];
    if (a.contains(b) || b.contains(a) || layers.get(a) !== layers.get(b)) continue;
    const r = a.getBoundingClientRect(), q = b.getBoundingClientRect();
    const w = Math.min(r.right, q.right) - Math.max(r.left, q.left), h = Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top);
    if (w > 2 && h > 2) out.push(((a.className.baseVal ?? a.className) || a.tagName) + ' «' + a.textContent.trim().slice(0, 20) + '» × ' + ((b.className.baseVal ?? b.className) || b.tagName) + ' «' + b.textContent.trim().slice(0, 20) + '» ' + Math.round(w) + '×' + Math.round(h) + ' at ' + Math.round(Math.max(r.left, q.left)) + ',' + Math.round(Math.max(r.top, q.top) + scrollY));
  }
  return out;
})()`;

/** Today / honor (month, week, previous month) / reports / student calendar labels and ranges = independent model. */
async function calendarChecks(b, tag, today, cal, offset, errs0 = b.errors.length) {
  const other = cal === 'hijri' ? 'greg' : 'hijri';
  const month = xMonth(today, cal, offset);
  const monthSub = xSpan(month, other, offset);
  // today
  await b.hash('#/today');
  let d = await b.evaluate(READ_TODAY);
  check(`${tag}: today date «${d.main}» / «${d.sub}»`, d.main === xDateLine(today, cal, offset) && d.sub === xDateLine(today, other, offset),
    `want «${xDateLine(today, cal, offset)}» / «${xDateLine(today, other, offset)}»`);
  // honor (month)
  await b.hash('#/honor?tab=participants');
  let hn = await b.evaluate(READ_HONOR);
  check(`${tag}: honor month «${hn.title}» «${hn.sub}», board period`, hn.title === month.label && hn.sub === monthSub && hn.period[0] === month.label && hn.period[1] === monthSub,
    `want «${month.label}» «${monthSub}»; board ${JSON.stringify(hn.period)}`);
  await b.click('#view .period-toggle [data-kind="week"]');
  hn = await b.evaluate(READ_HONOR);
  const wk = xWeek(today);
  check(`${tag}: honor week «${hn.title}»`, hn.title === xSpan(wk, cal, offset, true) && hn.sub === xSpan(wk, other, offset, true) && hn.period[0] === hn.title,
    `want «${xSpan(wk, cal, offset, true)}» «${xSpan(wk, other, offset, true)}»`);
  // honor: previous month (month boundaries move with the offset)
  await b.click('#view .period-toggle [data-kind="month"]');
  await b.click('#view .period-nav [data-step="-1"]');
  hn = await b.evaluate(READ_HONOR);
  const prev = xMonth(xPlus(month.start, -1), cal, offset);
  check(`${tag}: honor previous month «${hn.title}»`, hn.title === prev.label && hn.sub === xSpan(prev, other, offset), `want «${prev.label}» «${xSpan(prev, other, offset)}»`);
  // reports (month)
  await b.hash('#/reports');
  const rp = await b.evaluate(READ_REPORT);
  check(`${tag}: reports month «${rp.title}» «${rp.sub}»`, rp.title === month.label && rp.sub === monthSub, `want «${month.label}» «${monthSub}»`);
  // student page: the calendar grid IS the month range
  await b.hash('#/student/FAJR22');
  const sd = await b.evaluate(`(() => { const days = [...document.querySelectorAll('#view .cal-day')]; return { title: document.querySelector('#view .period-title')?.textContent,
    first: days[0]?.dataset.ymd, last: days[days.length - 1]?.dataset.ymd, n: days.length, firstNum: days[0]?.querySelector('.cal-num').textContent,
    lastNum: days[days.length - 1]?.querySelector('.cal-num').textContent, todayNum: document.querySelector('#view .cal-day.is-today .cal-num')?.textContent,
    todaySub: document.querySelector('#view .cal-day.is-today .cal-sub')?.textContent }; })()`);
  const len = (xMs(month.end) - xMs(month.start)) / X_DAY + 1;
  check(`${tag}: student calendar = monthRange ${month.start}..${month.end}`, sd.title === month.label && sd.first === month.start && sd.last === month.end && sd.n === len
    && sd.firstNum === '١' && sd.lastNum === ar(len) && sd.todayNum === ar(xParts(today, cal, offset).d) && sd.todaySub === ar(xParts(today, other, offset).d), JSON.stringify(sd));
  const a = await b.evaluate(AUDIT);
  check(`${tag}: no JS errors / overflow / Latin digits`, b.errors.length === errs0 && a.overflow <= 1 && !a.latin.length, `${b.errors.slice(errs0).join(' | ')} ${a.overflow} ${arList(a.latin)}`);
}

// A fixed "now" for the page (Date only; Intl and timers keep working), installed before any app script runs.
const fakeClock = (ms) => `(() => { const shift = ${ms} - Date.now(); const D = Date;
  class FakeDate extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + shift); } static now() { return D.now() + shift; } }
  globalThis.Date = FakeDate; })()`;

/** Month/year boundaries with a fake clock: the last and first day of a Hijri month (±1 offset crosses it),
 * 31 December and 1 January (Saturday–Friday week over two Gregorian years); plus a change of the Hijri offset
 * or calendar inside the running app (no reload) must move every screen to the month containing today. */
async function matrixBoundaries() {
  for (const day of ['2026-12-09', '2026-12-10', '2026-12-31', '2027-01-01']) {
    const b = await launch();
    try {
      const [y, m, d] = day.split('-').map(Number);
      await b.send('Page.addScriptToEvaluateOnNewDocument', { source: fakeClock(new Date(y, m - 1, d, 10, 0).getTime()) });
      await b.viewport(390, 844);
      await b.goto(SEED_ROUTE('#/today'));
      await b.settled();
      check(`matrix boundary ${day}: the page clock is faked`, await b.evaluate(`import('/js/core/dates.js').then((m) => m.todayYmd())`) === day);
      for (const cal of ['hijri', 'greg']) {
        for (const offset of [-1, 0, 1]) {
          await b.evaluate(saveSettingsJs({ primaryCalendar: cal, hijriOffset: offset }));
          await reload(b);
          await calendarChecks(b, `matrix boundary ${day} [${cal} × ${offset > 0 ? '+' : ''}${offset}]`, day, cal, offset);
        }
      }
      if (day === '2026-12-09' || day === '2026-12-10') {
        // inside the running app: open every screen, then change the offset (and the calendar) in settings
        await b.evaluate(saveSettingsJs({ primaryCalendar: 'hijri', hijriOffset: 0 }));
        await reload(b);
        for (const [cal, offset] of [['hijri', day === '2026-12-09' ? 1 : -1], ['greg', 0], ['hijri', 0]]) {
          // first move every month view to the previous month (remembered for the session)
          await b.hash('#/honor');
          await b.click('#view .period-toggle [data-kind="month"]');
          await b.click('#view .period-nav [data-step="-1"]');
          await b.hash('#/reports');
          await b.click('#view [data-mode="month"]');
          await b.click('#view .report-period [data-step="-1"]');
          await b.hash('#/student/FAJR22');
          await b.click('#view .period-nav [data-step="-1"]');
          await b.hash('#/settings');
          if (await b.evaluate(`document.querySelector('#view [data-cal="${cal}"]')?.getAttribute('aria-pressed') !== 'true'`)) await b.click(`#view [data-cal="${cal}"]`);
          if (await b.evaluate(`document.querySelector('#view [data-offset="${offset}"]')?.getAttribute('aria-pressed') !== 'true'`)) await b.click(`#view [data-offset="${offset}"]`);
          await sleep(400);
          const month = xMonth(day, cal, offset);
          const tag = `matrix boundary ${day}: after switching to ${cal} ${offset > 0 ? '+' : ''}${offset} in settings (no reload)`;
          await b.hash('#/honor');
          const hn = await b.evaluate(READ_HONOR);
          await b.hash('#/reports');
          const rp = await b.evaluate(READ_REPORT);
          await b.hash('#/student/FAJR22');
          const sd = await b.evaluate(`(() => { const days = [...document.querySelectorAll('#view .cal-day')]; return { title: document.querySelector('#view .period-title')?.textContent, first: days[0]?.dataset.ymd, last: days[days.length - 1]?.dataset.ymd }; })()`);
          await b.hash('#/today');
          const td = await b.evaluate(READ_TODAY);
          check(`${tag}: honor, reports and student calendar show «${month.label}», today «${xDateLine(day, cal, offset)}»`,
            hn.title === month.label && rp.title === month.label && sd.title === month.label && sd.first === month.start && sd.last === month.end && td.main === xDateLine(day, cal, offset),
            `honor «${hn.title}», reports «${rp.title}», student «${sd.title}» ${sd.first}..${sd.last}, today «${td.main}»`);
        }
      }
      check(`matrix boundary ${day}: no page JS errors`, !b.errors.length, b.errors.join(' | '));
    } catch (err) {
      check(`matrix boundary ${day}: completed without exception`, false, String(err?.stack || err));
    } finally { await b.close(); }
  }
}

async function matrixCalendars() {
  const b = await launch();
  const dir = join(outDir, 'matrix', 'calendars');
  mkdirSync(dir, { recursive: true });
  try {
    await b.viewport(390, 844, { dark: true }); // system dark: "auto" must follow it
    await b.goto(SEED_ROUTE('#/today'));
    await b.settled();
    const today = xLocalToday();
    const bgLum = `(() => { const m = getComputedStyle(document.body).backgroundColor.match(/[\\d.]+/g).map(Number); return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; })()`;
    for (const theme of ['light', 'dark', 'auto']) {
      for (const cal of ['hijri', 'greg']) {
        for (const offset of [-1, 0, 1]) {
          const tag = `matrix cal[${theme} × ${cal} × ${offset > 0 ? '+' : ''}${offset}]`;
          const errs0 = b.errors.length;
          await b.evaluate(saveSettingsJs({ theme, primaryCalendar: cal, hijriOffset: offset }));
          await reload(b);
          const wantTheme = theme === 'auto' ? 'dark' : theme;
          const t = await b.evaluate(`[document.documentElement.dataset.theme, ${bgLum}]`);
          check(`${tag}: theme applied (data-theme=${wantTheme}, page background ${wantTheme === 'dark' ? 'dark' : 'light'})`, t[0] === wantTheme && (wantTheme === 'dark' ? t[1] < 0.3 : t[1] > 0.7), JSON.stringify(t));
          await calendarChecks(b, tag, today, cal, offset, errs0);
          if (offset === 0) await b.screenshot(join(dir, `${theme}-${cal}-student.png`));
        }
      }
    }
    // "auto" follows a live change of the system scheme
    await b.viewport(390, 844, { dark: false });
    await sleep(300);
    check('matrix: theme auto follows the system scheme live (dark → light)', await b.evaluate('document.documentElement.dataset.theme') === 'light');
  } catch (err) {
    check('matrix calendars: completed without exception', false, String(err?.stack || err));
  } finally {
    await b.evaluate(saveSettingsJs({ theme: 'auto', primaryCalendar: 'hijri', hijriOffset: 0 })).catch(() => {});
    await b.close();
  }
}

/** Periods × halaqa on honor (both tabs), reports and today, against the raw database. */
async function matrixPeriods(b, tag0, { exportExcel = true } = {}) {
  const today = xLocalToday();
  const db = await b.evaluate(RAW_DB);
  const model = xModel(db, today);
  const cal = db.settings.primaryCalendar === 'greg' ? 'greg' : 'hijri';
  const offset = Number(db.settings.hijriOffset) || 0;
  const counts = {};
  for (const s of model.students) if (s.halaqa) counts[s.halaqa] = (counts[s.halaqa] || 0) + 1;
  const one = Object.keys(counts).sort((x, y) => counts[y] - counts[x])[0] ?? null;
  const filters = [null, ...(one ? [one] : []), ...(model.students.some((s) => !s.halaqa) ? [''] : [])];
  const fl = (h) => (h === null ? 'all' : h === '' ? 'none' : 'one');
  const ranges = { month: xMonth(today, cal, offset), week: xWeek(today), d40: { start: xPlus(today, -39), end: today }, d100: { start: xPlus(today, -99), end: today }, all: model.allRange() };
  let xl = 0;
  await b.evaluate(CAPTURE_STUB);
  for (const halaqa of filters) {
    // honor
    for (const kind of ['month', 'week', 'd40', 'd100']) {
      for (const tab of ['participants', 'top']) {
        const tag = `${tag0} honor[${kind} × ${fl(halaqa)} × ${tab}]`;
        await b.hash('#/students');
        await b.hash(`#/honor?tab=${tab}`);
        await b.click(`#view .period-toggle [data-kind="${kind}"]`);
        await setHalaqa(b, halaqa);
        await sleep(100);
        const hn = await b.evaluate(READ_HONOR);
        const r = ranges[kind];
        if (tab === 'participants') {
          const want = model.participants(halaqa, r);
          check(`${tag}: ${want.length} participants = DB`, sameList(hn.tiles, want), `ui ${hn.tiles.length} ${arList(hn.tiles)} vs ${arList(want)}`);
        } else {
          const want = model.top(halaqa, r).map((x) => ({ name: x.name, rank: ar(x.rank), count: ar(x.count) }));
          check(`${tag}: ${want.length} ranked rows (rank, days) = DB`, sameList(hn.rows, want), `ui ${JSON.stringify(hn.rows.slice(0, 3))} vs ${JSON.stringify(want.slice(0, 3))}`);
        }
        check(`${tag}: filter pill «${hn.pill}»`, hn.pill === (halaqa === null ? 'جميع الطلاب' : halaqa === '' ? 'بدون حلقة' : halaqa));
        // WhatsApp payload (stubbed share): the list text names exactly the board's students
        if (!hn.wa) {
          const n = await b.evaluate('window.__cap.length');
          await waTap(b, '#view [data-action="wa-share"]');
          const c = await captured(b, n);
          const names = tab === 'participants' ? model.participants(halaqa, r) : model.top(halaqa, r).map((x) => x.name);
          const v = waList(c?.text || '', tab === 'participants' ? /^• (.+)$/ : /^(?:\S+ )?[٠-٩]+\. (.+?) — /, names);
          check(`${tag}: WhatsApp JPEG + text lists exactly these students (in order)`, c && c.type === 'image/jpeg' && v.ok, v.detail);
        }
      }
    }
    // reports
    for (const mode of ['month', 'week', 'd40', 'd100', 'all']) {
      const tag = `${tag0} reports[${mode} × ${fl(halaqa)}]`;
      await b.hash('#/students');
      await b.hash('#/reports');
      await b.click(`#view [data-mode="${mode}"]`);
      await setHalaqa(b, halaqa);
      const rp = await b.evaluate(READ_REPORT);
      const want = model.report(halaqa, ranges[mode]);
      const ui = new Map(rp.rows.map((r) => [r.name, r]));
      const bad = want.rows.filter((w) => { const u = ui.get(w.name); return !u || u.p !== ar(w.p) || u.a !== ar(w.a) || u.rate !== xPct(w.rate); });
      check(`${tag}: ${want.rows.length} rows, present/absent/% per student = DB`, rp.rows.length === want.rows.length && !bad.length, `ui ${rp.rows.length}; wrong ${JSON.stringify(bad.slice(0, 2))}`);
      check(`${tag}: stats students/sessions/average = DB`, rp.students === ar(want.rows.length) && rp.sessions === ar(want.sessions) && rp.avg === xPct(want.avg),
        `ui ${rp.students}/${rp.sessions}/${rp.avg} vs ${want.rows.length}/${want.sessions}/${xPct(want.avg)}`);
      if (mode === 'all') check(`${tag}: span «${rp.sub}»`, rp.sub === `${xSpan(ranges.all, cal, offset, true)} · ${xSpan(ranges.all, cal === 'hijri' ? 'greg' : 'hijri', offset, true)}`);
      if (exportExcel && want.rows.length) {
        const n = await b.evaluate('window.__cap.length');
        await b.click('#view [data-action="excel"]');
        const c = await captured(b, n);
        if (check(`${tag}: Excel exported`, c && /\.xlsx$/.test(c.name), c?.name)) {
          const sheets = readXlsx(Buffer.from(c.b64, 'base64'), join(outDir, 'matrix', `xl-${fileName(tag0)}-${xl++}.xlsx`));
          xlsxBasics(`${tag} Excel`, sheets);
          xlsxReport(`${tag} Excel`, sheets, model, halaqa, ranges[mode], today);
        }
        // WhatsApp: summary text figures = DB
        const m = await b.evaluate('window.__cap.length');
        await waTap(b, '#view [data-action="wa-share"]');
        const w = await captured(b, m);
        check(`${tag}: WhatsApp Excel + text (students ${want.rows.length}, sessions ${want.sessions}, ${xPct(want.avg)})`,
          w && /\.xlsx$/.test(w.name) && w.text.includes(`عدد الطلاب: ${ar(want.rows.length)}`) && w.text.includes(`أيام التحضير: ${ar(want.sessions)}`) && w.text.includes(`متوسط الحضور: ${xPct(want.avg)}`),
          w?.text.slice(0, 160));
      }
    }
    // today: today, the latest earlier session day and the latest earlier non-session day
    const past = [...model.sess].filter((d) => d < today).sort();
    let off = null;
    for (let d = xPlus(today, -1), i = 0; i < 40 && !off; d = xPlus(d, -1), i++) if (!model.sess.has(d)) off = d;
    for (const ymd of [today, past[past.length - 1], off].filter(Boolean)) {
      const tag = `${tag0} today[${ymd === today ? 'today' : model.sess.has(ymd) ? 'session' : 'non-session'} ${ymd} × ${fl(halaqa)}]`;
      await b.hash('#/students');
      await b.hash('#/today');
      await b.evaluate(`(() => { const i = document.querySelector('#view .day-input'); i.value = ${JSON.stringify(ymd)}; i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      await setHalaqa(b, halaqa);
      const d = await b.evaluate(READ_TODAY);
      const want = model.day(halaqa, ymd);
      if (!model.students.length) continue;
      if (!want.session) { check(`${tag}: «لم يُسجَّل حضور» and nobody absent`, d.noSession && !d.present.length && !d.absent.length, JSON.stringify(d).slice(0, 200)); continue; }
      check(`${tag}: present ${want.present.length} / absent ${want.absent.length} = DB`, sameList(d.present, want.present) && sameList(d.absent, want.absent)
        && d.count === `حضر ${ar(want.present.length)} من ${ar(want.present.length + want.absent.length)}`, `ui ${d.present.length}/${d.absent.length} «${d.count}»`);
      if (want.present.length && ymd === today) {
        const n = await b.evaluate('window.__cap.length');
        await waTap(b, '#view [data-action="wa-share"]');
        const c = await captured(b, n);
        const v = waList(c?.text || '', /^[٠-٩]+\. (.+)$/, want.present, { ordered: false });
        const counted = (c?.text || '').includes(`حضر *${ar(want.present.length)}* من ${ar(want.present.length + want.absent.length)}`);
        check(`${tag}: WhatsApp text = the filter's present names only (absentees counted, never named)`, c && c.type === 'image/jpeg' && v.ok && counted, `${v.detail} counted=${counted}`);
      }
    }
  }
  return { model, db };
}

async function matrixShapes() {
  const dir = join(outDir, 'matrix', 'shapes');
  mkdirSync(dir, { recursive: true });
  const today = xLocalToday();
  // ---- demo data: periods × halaqa (hijri, then gregorian +1) ----
  let b = await launch();
  try {
    await b.viewport(1280, 800);
    await b.goto(SEED_ROUTE('#/today'));
    await b.settled();
    await matrixPeriods(b, 'matrix demo');
    await b.evaluate(saveSettingsJs({ primaryCalendar: 'greg', hijriOffset: 1 }));
    await reload(b);
    await matrixPeriods(b, 'matrix demo-greg', { exportExcel: false });
    check('matrix demo: no page JS errors', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('matrix demo: completed without exception', false, String(err?.stack || err));
  } finally { await b.close(); }

  // ---- empty database ----
  b = await launch();
  try {
    await b.viewport(390, 844);
    await b.goto(base + '#/today');
    await b.settled();
    await b.evaluate(CAPTURE_STUB);
    const e = {};
    await b.hash('#/today'); e.today = await b.evaluate(`/لا يوجد طلاب بعد/.test(document.querySelector('#view').textContent) && !document.querySelector('#view [data-action="wa-share"]')`);
    await b.hash('#/honor'); e.honor = await b.evaluate(`!!document.querySelector('#view .board') && document.querySelector('#view [data-action="wa-share"]').disabled && document.querySelector('#view .share-btn').disabled`);
    await b.hash('#/honor?tab=top'); e.top = await b.evaluate(`!document.querySelector('#view .board-row') && /لا يوجد حضور/.test(document.querySelector('#view .board').textContent)`);
    await b.hash('#/reports'); e.reports = await b.evaluate(`/لا يوجد طلاب بعد/.test(document.querySelector('#view').textContent) && !document.querySelector('#view [data-action="excel"]')`);
    await b.hash('#/cards'); e.cards = await b.evaluate(`!document.querySelector('#view .qr-card') && !!document.querySelector('#view .empty, #view [class*="empty"]')`);
    await b.hash('#/students'); e.students = await b.evaluate(`!document.querySelector('#view .list-item[href^="#/student/"]')`);
    check('matrix empty: every screen shows its empty state, share/export buttons absent or disabled', Object.values(e).every(Boolean), JSON.stringify(e));
    check('matrix empty: no page JS errors', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('matrix empty: completed without exception', false, String(err?.stack || err));
  } finally { await b.close(); }

  // ---- one student: no photo / phone / halaqa / birth date, registered today ----
  b = await launch();
  try {
    await b.viewport(390, 844);
    await b.goto(base + '#/students');
    await b.settled();
    const NAME = 'طالب وحيد بلا بيانات';
    const id = await b.evaluate(`import('/js/data/repo.js').then(async (m) => { const s = await m.createStudent({ name: ${JSON.stringify(NAME)} }); await m.markPresent(s.id, ${JSON.stringify(today)}, 'manual'); return s.id; })`);
    await reload(b);
    await b.evaluate(CAPTURE_STUB);
    await b.hash(`#/student/${id}`);
    const sd = await b.evaluate(`(() => ({ noHalaqa: document.querySelector('#view .profile-tags .badge-muted')?.textContent, rows: document.querySelectorAll('#view .info-row').length,
      img: !!document.querySelector('#view .profile-avatar img'), parentDisabled: document.querySelector('#view [data-action="wa-parent"]')?.disabled,
      hint: !!document.querySelector('#view .wa-hint'), before: document.querySelectorAll('#view .cal-day.is-before').length,
      beforeDisabled: [...document.querySelectorAll('#view .cal-day.is-before')].every((d) => d.disabled), present: document.querySelectorAll('#view .cal-day.is-present').length }))()`);
    check('matrix one: student page without photo/phone/halaqa/birth date', sd.noHalaqa === 'بدون حلقة' && sd.rows === 1 && !sd.img && sd.parentDisabled && sd.hint && sd.present === 1, JSON.stringify(sd));
    check('matrix one: registered today → earlier days of the month are "before registration" and locked', sd.beforeDisabled && sd.before === (xMs(today) - xMs(xMonth(today, 'hijri', 0).start)) / X_DAY, JSON.stringify(sd));
    await b.hash(`#/student/${id}/edit`);
    check('matrix one: edit page renders', await b.evaluate(`document.querySelector('#view form input[type="text"]')?.value === ${JSON.stringify(NAME)}`));
    await b.hash(`#/student/${id}`);
    await b.click('#view [data-action="student-excel"]');
    await modalAction(b, 'all');
    let c = await captured(b, 0);
    if (check('matrix one: student Excel exported', c && /\.xlsx$/.test(c.name), c?.name)) {
      const sh = readXlsx(Buffer.from(c.b64, 'base64'), join(outDir, 'matrix', 'xl-one-student.xlsx'));
      xlsxBasics('matrix one student Excel', sh);
      const r = Object.fromEntries(sh[0].rows.filter((x) => x.length >= 2).map((x) => [x[0], x[1]]));
      check('matrix one student Excel: fields (empty halaqa/phone/birth, 1 present, 0 absent, 100%)', r['الاسم'] === NAME && (r['الحلقة'] ?? '') === '' && (r['رقم ولي الأمر'] ?? '') === ''
        && Number(r['أيام الحضور']) === 1 && Number(r['أيام الغياب']) === 0 && Number(r['النسبة %']) === 100 && r['تاريخ التسجيل'] === today, JSON.stringify(r));
    }
    await matrixPeriods(b, 'matrix one');
    await b.hash('#/cards');
    await cardsReady(b);
    await chooseLayout(b, 'wide-l'); // the default is the standard badge since v1.1.0
    const cd = await b.evaluate(`(() => ({ n: document.querySelectorAll('#view .qr-card').length, counts: document.querySelector('#view [data-counts]')?.textContent, avatarImg: !!document.querySelector('#view .qr-card-avatar img') }))()`);
    check('matrix one: one card, counts line, initials avatar', cd.n === 1 && /بطاقة واحدة|١/.test(cd.counts) && !cd.avatarImg, JSON.stringify(cd));
    // a second student registered today, absent: counted absent today, nothing before today
    await b.evaluate(`import('/js/data/repo.js').then((m) => m.createStudent({ name: 'مسجَّل اليوم غائب' })).then(() => true)`);
    await reload(b);
    await b.evaluate(CAPTURE_STUB);
    await b.hash('#/today');
    const d = await b.evaluate(READ_TODAY);
    check('matrix one: student registered today and not scanned is absent today («حضر ١ من ٢»)', d.count === 'حضر ١ من ٢' && sameList(d.absent, ['مسجَّل اليوم غائب']), JSON.stringify(d));
    await b.hash('#/reports');
    await b.click('#view [data-mode="all"]');
    const rp = await b.evaluate(READ_REPORT);
    check('matrix one: reports «كل المدة» = 2 students, 1 session, 50%', rp.students === '٢' && rp.sessions === '١' && rp.avg === '٥٠٪', JSON.stringify(rp));
    check('matrix one: no page JS errors', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('matrix one: completed without exception', false, String(err?.stack || err));
  } finally { await b.close(); }

  // ---- deleted student: gone from every list, board, report, Excel, card, ZIP and WhatsApp text ----
  b = await launch();
  try {
    await b.viewport(390, 844);
    await b.goto(SEED_ROUTE('#/students'));
    await b.settled();
    let db = await b.evaluate(RAW_DB);
    const victim = db.students.find((s) => s.id === 'FAJR22');
    const presentToday = db.att.some((r) => r.studentId === victim.id && r.date === today && !r.deleted);
    if (!presentToday) await b.evaluate(`import('/js/data/repo.js').then((m) => m.markPresent('FAJR22', ${JSON.stringify(today)}, 'manual')).then(() => true)`);
    await reload(b);
    await b.hash('#/student/FAJR22');
    await b.click('#view .action-danger');
    await modalAction(b, 'confirm');
    await b.waitFor(`location.hash === '#/students'`, 5000);
    await b.settled();
    db = await b.evaluate(RAW_DB);
    check('matrix deleted: student and all their records are tombstones in the DB', db.students.find((s) => s.id === 'FAJR22')?.deleted && db.att.filter((r) => r.studentId === 'FAJR22').every((r) => r.deleted));
    await b.evaluate(CAPTURE_STUB);
    const has = `((t) => t.includes(${JSON.stringify(victim.name)}) || t.includes('FAJR22'))`;
    const seenIn = {};
    for (const [label, hash, extra] of [['students', '#/students'], ['search', '#/students'], ['today', '#/today'], ['honor', '#/honor?tab=participants'], ['top', '#/honor?tab=top'],
      ['reports', '#/reports'], ['reports-all', '#/reports', 'all'], ['cards', '#/cards'], ['card', '#/cards?id=FAJR22'], ['page', '#/student/FAJR22'], ['scan', '#/scan']]) {
      await b.hash('#/settings');
      await b.hash(hash);
      if (label === 'search') { await b.type('#view input[type="search"]', victim.name.split(' ')[0]); await sleep(500); }
      if (extra) await b.click(`#view [data-mode="${extra}"]`);
      if (hash.startsWith('#/cards')) await sleep(800);
      const t = await b.evaluate(`document.querySelector('#view').innerText + ' ' + [...document.querySelectorAll('#view [href],#view [data-id]')].map((e) => (e.getAttribute('href') || '') + (e.dataset.id || '')).join(' ')`);
      seenIn[label] = (label === 'page' || label === 'card') ? !/غير موجود/.test(t) : (await b.evaluate(`${has}(${JSON.stringify(t)})`));
    }
    check('matrix deleted: absent from students, search, today, honor (both), reports (month, all), cards; page/card say «غير موجود»', !Object.values(seenIn).some(Boolean), JSON.stringify(seenIn));
    // Excel (all period) and WhatsApp texts
    await b.hash('#/reports');
    await b.click('#view [data-mode="all"]');
    let n = await b.evaluate('window.__cap.length');
    await b.click('#view [data-action="excel"]');
    let c = await captured(b, n);
    const sheets = c ? readXlsx(Buffer.from(c.b64, 'base64'), join(outDir, 'matrix', 'xl-deleted.xlsx')) : [];
    const inXl = sheets.some((s) => s.rows.some((r) => r.some((v) => v.includes(victim.name) || v === 'FAJR22')));
    check('matrix deleted: not in any Excel sheet (all period)', c && !inXl && sheets.find((s) => s.name === 'الملخص')?.rows.length === 24 + 2, `${sheets.map((s) => s.name + ':' + s.rows.length).join(', ')}`);
    const texts = [];
    for (const [hash, act] of [['#/today', 'wa-share'], ['#/honor?tab=participants', 'wa-share'], ['#/honor?tab=top', 'wa-share'], ['#/reports', 'wa-share']]) {
      await b.hash('#/settings');
      await b.hash(hash);
      await sleep(300);
      n = await b.evaluate('window.__cap.length');
      if (await b.evaluate(`document.querySelector('#view [data-action="${act}"]')?.disabled`)) { texts.push(`${hash}: (disabled)`); continue; }
      await waTap(b, `#view [data-action="${act}"]`);
      c = await captured(b, n);
      texts.push(c ? c.text : `${hash}: no payload`);
    }
    check('matrix deleted: not in any WhatsApp text (today, honor ×2, reports)', texts.every((t) => !t.includes(victim.name) && !/no payload/.test(t)), texts.map((t) => t.slice(0, 50)).join(' | '));
    // ZIP of all cards
    await b.hash('#/cards');
    await cardsReady(b);
    n = await b.evaluate('window.__cap.length');
    await b.click('#view [data-action="zip"]');
    await b.waitFor(`!!document.querySelector('.zip-modal.is-ready [data-action="zip-download"]')`, 120000);
    await sleep(300);
    await b.click('.zip-modal [data-action="zip-download"]');
    c = await captured(b, n, 60000);
    const tools = await import('./qr-tools.mjs');
    let entries = [];
    try { entries = tools.readZip(Buffer.from(c.b64, 'base64')); } catch {}
    check('matrix deleted: ZIP has 24 cards, none for the deleted student', entries.length === 24 && !entries.some((e) => e.name.includes('FAJR22') || e.name.includes(sanitize(victim.name))), `${entries.length} entries`);
    check('matrix deleted: no page JS errors', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('matrix deleted: completed without exception', false, String(err?.stack || err));
  } finally { await b.close(); }

  // ---- attendance on a non-session day; reset → merge (stays reset) → replace ----
  b = await launch();
  try {
    await b.viewport(390, 844);
    await b.goto(SEED_ROUTE('#/students'));
    await b.settled();
    let db = await b.evaluate(RAW_DB);
    let model = xModel(db, today);
    let off = null;
    for (let d = xPlus(today, -1); d > xPlus(today, -29); d = xPlus(d, -1)) if (!model.sess.has(d) && xMonth(d, 'hijri', 0).start === xMonth(today, 'hijri', 0).start) { off = d; break; }
    if (off) {
      await b.hash('#/student/FAJR22');
      await b.click(`#view .cal-day[data-ymd="${off}"]`);
      await b.waitFor(`!!document.querySelector('.modal')`, 3000);
      const warned = await b.evaluate(`/ليس يوم تحضير/.test(document.querySelector('.modal').textContent)`);
      await modalAction(b, 'go');
      await sleep(400);
      db = await b.evaluate(RAW_DB);
      model = xModel(db, today);
      check(`matrix non-session ${off}: warning shown, the day becomes a session day`, warned && model.sess.has(off) && await b.evaluate(`document.querySelector('#view .cal-day[data-ymd="${off}"]').classList.contains('is-present')`));
      await reload(b);
      await b.hash('#/today');
      await b.evaluate(`(() => { const i = document.querySelector('#view .day-input'); i.value = ${JSON.stringify(off)}; i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      const d = await b.evaluate(READ_TODAY);
      const want = model.day(null, off);
      check(`matrix non-session ${off}: today view = 1 present, everyone registered by then absent`, want.present.length === 1 && sameList(d.present, want.present) && sameList(d.absent, want.absent), `ui ${d.present.length}/${d.absent.length} vs ${want.present.length}/${want.absent.length}`);
      await b.hash('#/reports');
      const rp = await b.evaluate(READ_REPORT);
      const wr = model.report(null, xMonth(today, 'hijri', 0));
      check(`matrix non-session ${off}: report sessions/average include the new day`, rp.sessions === ar(wr.sessions) && rp.avg === xPct(wr.avg), `${rp.sessions}/${rp.avg} vs ${wr.sessions}/${xPct(wr.avg)}`);
    } else warn('matrix non-session: no non-session day in the current month of the demo data');

    // before registration
    const late = model.students.find((s) => s.registeredOn > xPlus(today, -20));
    if (late) {
      const r = await b.evaluate(`import('/js/data/repo.js').then((m) => m.markPresent(${JSON.stringify(late.id)}, ${JSON.stringify(xPlus(late.registeredOn, -1))}, 'manual'))`);
      check('matrix: attendance before registration is refused', r === 'before-registration', r);
    }

    // reset → merge the old backup (stays reset) → a new scan survives a second merge → replace restores all
    const backup = await b.evaluate(`import('/js/data/repo.js').then((m) => m.exportBackup())`);
    const before = xModel(await b.evaluate(RAW_DB), today);
    await b.evaluate(`import('/js/data/repo.js').then((m) => m.resetAttendance()).then(() => true)`);
    await sleep(20);
    const uiEmpty = async (label) => {
      await reload(b);
      await b.hash('#/reports');
      await b.click('#view [data-mode="all"]');
      const rp = await b.evaluate(READ_REPORT);
      await b.hash('#/honor?tab=participants');
      const hn = await b.evaluate(READ_HONOR);
      await b.hash('#/today');
      const d = await b.evaluate(READ_TODAY);
      check(`matrix ${label}: reports 0 sessions, honor empty, today without session`, rp.sessions === '٠' && rp.rows.every((r) => r.p === '٠' && r.a === '٠') && !hn.tiles.length && d.noSession,
        `${rp.sessions} ${hn.tiles.length} ${d.noSession}`);
    };
    await uiEmpty('reset');
    const merged = await b.evaluate(`import('/js/data/repo.js').then((m) => m.importBackup(${JSON.stringify(backup)}, 'merge'))`);
    let after = xModel(await b.evaluate(RAW_DB), today);
    check('matrix reset → merge old backup: attendance stays reset, students kept', after.live.length === 0 && after.students.length === before.students.length, `${JSON.stringify(merged)} live=${after.live.length}`);
    await uiEmpty('reset → merge');
    const sid = before.students[0].id;
    await b.evaluate(`import('/js/data/repo.js').then((m) => m.markPresent(${JSON.stringify(sid)}, ${JSON.stringify(today)}, 'scan')).then(() => true)`);
    await b.evaluate(`import('/js/data/repo.js').then((m) => m.importBackup(${JSON.stringify(backup)}, 'merge'))`);
    after = xModel(await b.evaluate(RAW_DB), today);
    check('matrix reset → scan → merge again: only the post-reset record exists', after.live.length === 1 && after.live[0].studentId === sid, `live=${after.live.length}`);
    await b.evaluate(`import('/js/data/repo.js').then((m) => m.importBackup(${JSON.stringify(backup)}, 'replace'))`);
    await reload(b);
    const dbR = await b.evaluate(RAW_DB);
    after = xModel(dbR, today);
    check('matrix replace: attendance and students equal the backup', after.live.length === before.live.length && after.students.length === before.students.length && dbR.settings.resetAt == null,
      `live ${after.live.length}/${before.live.length}, resetAt=${dbR.settings.resetAt}`);
    await matrixPeriods(b, 'matrix replaced', { exportExcel: false });
    check('matrix reset/merge/replace: no page JS errors', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('matrix reset/merge: completed without exception', false, String(err?.stack || err));
  } finally { await b.close(); }

  // ---- 300 students (synthetic, localhost hook) ----
  b = await launch();
  try {
    await b.viewport(1280, 800);
    await b.goto(base + '#/students');
    await b.settled();
    const t0 = Date.now();
    await b.evaluate(`import('/js/dev-seed.js').then((m) => m.seedPerfData({ students: 300, days: 75 })).then(() => true)`);
    await reload(b);
    await b.hash('#/students');
    const listed = await b.evaluate(`document.querySelectorAll('#view .list-item[href^="#/student/"]').length`);
    check('matrix 300: 300 students listed', listed === 300, `${listed} (seed+reload ${Date.now() - t0} ms)`);
    await matrixPeriods(b, 'matrix 300');
    await b.hash('#/cards');
    await cardsReady(b);
    await chooseLayout(b, 'wide-l'); // the default is the standard badge since v1.1.0
    const cd = await b.evaluate(`(() => ({ n: document.querySelectorAll('#view .qr-card').length, sheets: document.querySelectorAll('#view .card-sheet').length, counts: document.querySelector('#view [data-counts]')?.textContent }))()`);
    check('matrix 300: 300 cards on 38 sheets, counts line', cd.n === 300 && cd.sheets === 38 && cd.counts.includes('٣٠٠') && cd.counts.includes('٣٨'), JSON.stringify(cd));
    check('matrix 300: no page JS errors', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('matrix 300: completed without exception', false, String(err?.stack || err));
  } finally { await b.close(); }
}

/** Logo set/unset × the three card layouts: logo in every card header, header parts and name/QR never overlap. */
async function matrixLogoCards() {
  const dir = join(outDir, 'matrix', 'logo-cards');
  mkdirSync(dir, { recursive: true });
  const b = await launch();
  try {
    await b.viewport(820, 1100);
    await b.goto(SEED_ROUTE('#/cards'));
    await b.settled();
    const layouts = await import('../../js/core/card-layouts.js');
    for (const logo of [false, true]) {
      if (logo) {
        await b.evaluate(`(async () => { const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d'); x.fillStyle = '#0a5'; x.fillRect(0, 0, 512, 512);
          x.fillStyle = '#fff'; x.beginPath(); x.arc(256, 256, 180, 0, 7); x.fill(); const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
          const m = await import('/js/data/repo.js'); await m.saveSettings({ mosqueLogo: blob, mosqueName: 'جامع الهدى بحي الملقا الشمالي' }); return true; })()`);
      } else {
        await b.evaluate(saveSettingsJs({ mosqueLogo: null, mosqueName: 'جامع الهدى بحي الملقا الشمالي' }));
      }
      await reload(b);
      for (const layout of QR_LAYOUTS) {
        const tag = `matrix cards[logo ${logo ? 'set' : 'unset'} × ${layout}]`;
        await b.hash('#/students');
        await b.hash('#/cards');
        await cardsReady(b);
        await chooseLayout(b, layout);
        const r = await b.evaluate(`(() => {
          const inter = (a, b) => a.left < b.right - .5 && b.left < a.right - .5 && a.top < b.bottom - .5 && b.top < a.bottom - .5;
          const cards = [...document.querySelectorAll('#view .qr-card')];
          let logos = 0, loaded = 0, headOverlap = 0, nameQr = 0, outside = 0;
          for (const c of cards) {
            const lg = c.querySelector('img.badge-logo:not(.is-mark)'); if (lg) { logos++; if (lg.complete && lg.naturalWidth) loaded++; }
            const parts = [...c.querySelectorAll('.badge-panel > *, .badge-photo, .badge-name, .badge-halaqa, .qr-card-code')].map((e) => e.getBoundingClientRect());
            for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) if (inter(parts[i], parts[j])) headOverlap++;
            const box = c.getBoundingClientRect();
            for (const e of c.querySelectorAll('.badge-panel > *, .badge-photo, .qr-card-name, .qr-code, .qr-card-id')) { const q = e.getBoundingClientRect(); if (q.left < box.left - .5 || q.right > box.right + .5 || q.top < box.top - .5 || q.bottom > box.bottom + .5) outside++; }
            const n = c.querySelector('.qr-card-name').getBoundingClientRect(), q = c.querySelector('.qr-code').getBoundingClientRect();
            if (inter(n, q)) nameQr++;
          }
          return { n: cards.length, logos, loaded, headOverlap, nameQr, outside, stickers: cards.filter((c) => c.classList.contains('qr-sticker')).length };
        })()`);
        const wantLogos = logo && layout !== 'stickers' ? r.n : 0;
        check(`${tag}: ${r.n} cards, logo on ${wantLogos} (loaded), header parts/name/QR never overlap or leave the card`, r.n === 25 && r.logos === wantLogos && r.loaded === wantLogos
          && !r.headOverlap && !r.nameQr && !r.outside, JSON.stringify(r));
        await b.screenshot(join(dir, `${logo ? 'logo' : 'nologo'}-${layout}.png`));
      }
    }
    check('matrix cards: no page JS errors', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('matrix cards: completed without exception', false, String(err?.stack || err));
  } finally { await b.close(); }
}

/** Every route at 320 / 360 / 390 / 1280: no horizontal overflow, no overlapping headers/controls. */
async function matrixLayout() {
  const dir = join(outDir, 'matrix', 'layout');
  mkdirSync(dir, { recursive: true });
  for (const [w, h] of [[320, 640], [360, 740], [390, 844], [1280, 800]]) {
    const b = await launch();
    try {
      await b.viewport(w, h);
      await b.goto(SEED_ROUTE('#/scan'));
      await b.settled();
      for (const hash of ROUTES) {
        await b.hash(hash);
        if (hash.startsWith('#/cards')) await cardsReady(b);
        const a = await b.evaluate(AUDIT);
        const o = await b.evaluate(OVERLAP);
        check(`matrix layout ${w} ${hash}: no horizontal overflow, no overlapping headers/buttons/labels`, a.overflow <= 1 && !o.length, `overflow ${a.overflow} ${(a.offscreen || []).join(', ')}; ${o.slice(0, 3).join(' | ')}`);
        if (o.length) await b.screenshot(join(dir, `${w}-${fileName(hash)}.png`), { full: true });
      }
      // the parent portal (parent/): its home and its add screen (the parent phase covers every state)
      for (const route of ['parent/', 'parent/#add']) {
        await b.goto('about:blank');
        await b.goto(base + route);
        await b.waitFor(`!!document.querySelector('#app [data-act], #app .pp-state')`, 10000);
        await b.evaluate('document.fonts.ready.then(() => true)');
        await sleep(400);
        const a = await b.evaluate(PORTAL_AUDIT);
        const o = await b.evaluate(OVERLAP.replaceAll('#view ', '#app '));
        check(`matrix layout ${w} ${route}: no horizontal overflow, no overlapping headers/buttons/labels`, a.overflow <= 1 && !o.length, `overflow ${a.overflow} ${(a.offscreen || []).join(', ')}; ${o.slice(0, 3).join(' | ')}`);
        if (o.length || a.overflow > 1) await b.screenshot(join(dir, `${w}-${fileName(route)}.png`), { full: true });
      }
      check(`matrix layout ${w}: no page JS errors`, !b.errors.length, b.errors.join(' | '));
    } finally { await b.close(); }
  }
}

async function phaseMatrix() {
  mkdirSync(join(outDir, 'matrix'), { recursive: true });
  const parts = (process.env.MATRIX || 'calendars,boundaries,shapes,cards,layout').split(',');
  if (parts.includes('calendars')) await matrixCalendars();
  if (parts.includes('boundaries')) await matrixBoundaries();
  if (parts.includes('shapes')) await matrixShapes();
  if (parts.includes('cards')) await matrixLogoCards();
  if (parts.includes('layout')) await matrixLayout();
}

// ---------------------------------------------------------------- phase: backdate --------------------------
const READ_EDIT = `(() => ({
  checked: [...document.querySelectorAll('#view [data-day-edit] .pick-check')].filter((c) => c.checked).map((c) => c.value).sort(),
  rows: document.querySelectorAll('#view [data-day-edit] .day-edit-list > li:not([hidden])').length,
  count: document.querySelector('#view [data-edit-count]')?.textContent, diff: document.querySelector('#view [data-edit-diff]')?.textContent,
  notice: !document.querySelector('#view .day-edit-notice')?.hidden, save: document.querySelector('#view [data-action="save-day"]')?.disabled }))()`;
const toasts = (b) => b.evaluate(`[...document.querySelectorAll('#toasts .toast-text')].map((t) => t.textContent)`);
const setDateInput = (b, sel, ymd, ev = 'change') => b.evaluate(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); i.value = ${JSON.stringify(ymd)};
  i.dispatchEvent(new Event(${JSON.stringify(ev)}, { bubbles: true })); return true; })()`);
/** Students counted present on `ymd` in the raw DB (live record on/after registration). */
const presentOn = (db, ymd) => {
  const reg = new Map(db.students.filter((s) => !s.deleted).map((s) => [s.id, s.registeredOn]));
  return db.att.filter((r) => !r.deleted && r.date === ymd && reg.has(r.studentId) && r.date >= reg.get(r.studentId)).map((r) => r.studentId).sort();
};

async function phaseBackdate() {
  const dir = join(outDir, 'backdate');
  mkdirSync(dir, { recursive: true });
  const today = xLocalToday();
  const day = xPlus(today, -7);
  const old = xPlus(today, -40); // before the demo attendance (29 days): never a session day
  const b = await launch();
  try {
    await b.viewport(390, 844);
    await b.goto(SEED_ROUTE('#/students'));
    await b.settled();
    const settings = (await b.evaluate(RAW_DB)).settings;
    const cal = settings.primaryCalendar === 'greg' ? 'greg' : 'hijri';
    const offset = Number(settings.hijriOffset) || 0;

    // --- student form: registration date on create (past allowed, future refused) ---
    const addStudent = async (name, reg) => {
      await b.hash('#/students');
      await b.hash('#/students/new');
      const def = await b.evaluate(`document.querySelector('#view [data-reg]')?.value`);
      await b.type('#view form input[type="text"]', name);
      if (reg) await setDateInput(b, '#view [data-reg]', reg, 'input');
      await b.click('#view form button[type="submit"]');
      await sleep(600);
      return def;
    };
    const n0 = (await b.evaluate(RAW_DB)).students.length;
    const def = await addStudent('طالب من المستقبل', xPlus(today, 1));
    check('backdate: form registration date defaults to today', def === today, def);
    const refused = (await b.evaluate(RAW_DB)).students.length === n0 && (await toasts(b)).some((t) => t.includes('بعد اليوم'));
    check('backdate: form refuses a registration date after today', refused);
    await addStudent('طالب قديم التسجيل', xPlus(today, -45));
    let db = await b.evaluate(RAW_DB);
    const early = db.students.find((s) => s.name === 'طالب قديم التسجيل');
    check('backdate: form saves a past registration date', early?.registeredOn === xPlus(today, -45), JSON.stringify(early));
    await addStudent('طالب جديد اليوم');
    db = await b.evaluate(RAW_DB);
    const late = db.students.find((s) => s.name === 'طالب جديد اليوم');
    check('backdate: a student added today is registered today', late?.registeredOn === today, late?.registeredOn);

    // --- 7 days ago: open the edit mode from the date picker ---
    await b.hash('#/today');
    await setDateInput(b, '#view .day-input', day);
    await sleep(200);
    check('backdate: the address follows the picked day', await b.evaluate(`location.hash`) === `#/today?date=${day}`, await b.evaluate('location.hash'));
    const wasSession = new Set(db.att.filter((r) => !r.deleted).map((r) => r.date)).has(day);
    const before = presentOn(db, day);
    await b.click('#view [data-action="edit-day"]');
    await b.waitFor(`!!document.querySelector('#view [data-day-edit]')`, 4000);
    let e = await b.evaluate(READ_EDIT);
    const live = db.students.filter((s) => !s.deleted);
    check('backdate: edit mode lists every student, pre-checked = present that day (DB)', e.rows === live.length && sameList(e.checked, before)
      && e.count === `الحاضرون: ${ar(before.length)} من ${ar(live.length)}` && e.save === true && e.diff === 'لا تغييرات بعد', JSON.stringify(e));
    check('backdate: day navigation is locked while editing', await b.evaluate(`['.day-input', '.day-today'].every((s) => document.querySelector('#view ' + s).disabled)
      && [...document.querySelectorAll('#view .day-card .period-nav button')].every((x) => x.disabled)`));
    // mark 4 registered-by-then absentees + the late student (via search); unmark one present student
    const absent = live.filter((s) => s.registeredOn <= day && !before.includes(s.id) && s.id !== late.id).slice(0, 4);
    const unmark = before[before.length - 1];
    for (const s of absent) await b.click(`#view [data-pick="${s.id}"] .pick-check`);
    await b.type('#view [data-edit-search]', 'جديد اليوم');
    await sleep(400);
    e = await b.evaluate(READ_EDIT);
    check('backdate: search narrows the checklist', e.rows === 1, `${e.rows} rows`);
    await b.click(`#view [data-pick="${late.id}"] .pick-check`);
    const lateBadge = await text(b, `#view [data-pick="${late.id}"] .day-edit-badge`);
    check('backdate: a student registered after the day is flagged «يُقدَّم تسجيله»', lateBadge === 'يُقدَّم تسجيله', lateBadge);
    await b.evaluate(`(() => { const i = document.querySelector('#view [data-edit-search]'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await sleep(400);
    if (unmark) await b.click(`#view [data-pick="${unmark}"] .pick-check`);
    e = await b.evaluate(READ_EDIT);
    const nRemoved = unmark ? 1 : 0;
    check('backdate: live diff «يُضاف ٥ · يُلغى ١»', e.diff === `يُضاف ${ar(5)}${nRemoved ? ` · يُلغى ${ar(1)}` : ''}` && e.save === false && e.notice === !wasSession, JSON.stringify(e));
    await b.evaluate('window.scrollTo(0, 0)');
    await b.screenshot(join(dir, '01-edit-390-light.png'));
    // unsaved changes: leaving asks; «متابعة التعديل» keeps everything as it was
    await b.evaluate(`location.hash = '#/honor'; true`);
    const asked = await b.waitFor(`!!document.querySelector('.modal [data-action="stay"]')`, 4000);
    const askHash = await b.evaluate('location.hash');
    await modalAction(b, 'stay');
    const kept = await b.evaluate(READ_EDIT);
    check('backdate: leaving with unsaved changes asks first; staying keeps the edits', asked && askHash === `#/today?date=${day}`
      && await b.evaluate('location.hash') === `#/today?date=${day}` && kept.diff === e.diff && sameList(kept.checked, e.checked), `${askHash} ${kept.diff}`);
    await b.click('#view [data-action="save-day"]');
    await b.waitFor(`!!document.querySelector('.modal [data-move-count]')`, 4000);
    await sleep(300);
    const dlg = await b.evaluate(`({ move: document.querySelector('.modal [data-move-count]')?.dataset.moveCount, text: document.querySelector('.modal')?.textContent || '' })`);
    check('backdate: save asks first: 1 registration to move (named)' + (wasSession ? '' : ' + new session day notice'), dlg.move === '1' && dlg.text.includes('طالب جديد اليوم')
      && dlg.text.includes('سيصبح هذا اليوم يوم تحضير') === !wasSession, dlg.text.slice(0, 200));
    await b.screenshot(join(dir, '02-confirm-390.png'));
    await modalAction(b, 'save');
    await b.waitFor(`!document.querySelector('#view [data-day-edit]')`, 5000);
    await sleep(300);
    const t = await toasts(b);
    check(`backdate: summary toast «أُضيف ٥ وأُلغي ${ar(nRemoved)}»`, t.some((x) => x.startsWith(`أُضيف ${ar(5)} وأُلغي ${ar(nRemoved)}`) && x.includes(`قُدِّم تسجيل ${ar(1)}`)), JSON.stringify(t));

    // --- the database (raw rows) ---
    const after = await b.evaluate(RAW_DB);
    const want = [...before.filter((id) => id !== unmark), ...absent.map((s) => s.id), late.id].sort();
    check('backdate: DB present on the day = before − 1 + 5', sameList(presentOn(after, day), want), `${presentOn(after, day).length} vs ${want.length}`);
    check('backdate: the late student is now registered on that day', after.students.find((s) => s.id === late.id)?.registeredOn === day);
    const recs = await b.evaluate(`import('/js/data/repo.js').then((m) => m.listAttendance()).then((a) => a.filter((r) => r.date === ${JSON.stringify(day)}).map((r) => ({ id: r.studentId, time: r.time, method: r.method })))`);
    const added = recs.filter((r) => absent.some((s) => s.id === r.id) || r.id === late.id);
    check('backdate: new records are manual without a time', added.length === 5 && added.every((r) => r.method === 'manual' && r.time === ''), JSON.stringify(added));

    // --- today view, honor, reports, calendar, Excel = independent model over the raw DB ---
    const model = xModel(after, today);
    const d = await b.evaluate(READ_TODAY);
    const dw = model.day(null, day);
    check('backdate: today view (that day) present/absent = DB', sameList(d.present, dw.present) && sameList(d.absent, dw.absent)
      && d.count === `حضر ${ar(dw.present.length)} من ${ar(dw.present.length + dw.absent.length)}`, `ui ${d.present.length}/${d.absent.length} «${d.count}» vs ${dw.present.length}/${dw.absent.length}`);
    const manualTiles = await b.evaluate(`document.querySelectorAll('#view .tile-time.is-manual').length`);
    check('backdate: back-dated tiles show «يدوي» instead of a time', manualTiles >= 5, `${manualTiles}`);
    await b.screenshot(join(dir, '03-today-after-390.png'), { full: true });

    await b.hash('#/honor?tab=participants');
    let range = xMonth(today, cal, offset);
    if (day < range.start) { await b.click('#view .period-nav [data-step="-1"]'); range = xMonth(xPlus(range.start, -1), cal, offset); }
    const hn = await b.evaluate(READ_HONOR);
    const wantHonor = model.participants(null, range);
    check('backdate: honor board (month of the day) = DB and lists the back-dated students', sameList(hn.tiles, wantHonor) && [...absent, late].every((s) => hn.tiles.includes(s.name)),
      `ui ${hn.tiles.length} vs ${wantHonor.length}`);

    await b.hash('#/reports');
    await b.click('#view [data-mode="all"]');
    await setHalaqa(b, null);
    const rp = await b.evaluate(READ_REPORT);
    const wr = model.report(null, model.allRange());
    const ui = new Map(rp.rows.map((r) => [r.name, r]));
    const bad = wr.rows.filter((w) => { const u = ui.get(w.name); return !u || u.p !== ar(w.p) || u.a !== ar(w.a) || u.rate !== xPct(w.rate); });
    check('backdate: reports (all) present/absent/% per student = DB', rp.rows.length === wr.rows.length && !bad.length, JSON.stringify(bad.slice(0, 2)));
    await b.evaluate(CAPTURE_STUB);
    await b.click('#view [data-action="excel"]');
    const c = await captured(b, 0);
    if (check('backdate: Excel exported', c && /\.xlsx$/.test(c.name), c?.name)) {
      const sheets = readXlsx(Buffer.from(c.b64, 'base64'), join(dir, 'report.xlsx'));
      xlsxBasics('backdate Excel', sheets);
      xlsxReport('backdate Excel', sheets, model, null, model.allRange(), today);
      const log = sheets.find((s) => s.name === 'السجل');
      const rows = (log?.rows || []).filter((r) => r[0] === day);
      const byId = new Map(rows.map((r) => [r[3], r]));
      const okRows = [...absent, late].every((s) => { const r = byId.get(s.id); return r && r[2] === '' && r[6] === 'يدوي' && r[4] === s.name; });
      check('backdate: Excel log lists the 5 back-dated rows («يدوي», empty time) and not the cancelled one', okRows && rows.length === want.length && !byId.has(unmark),
        `${rows.length} rows on ${day}`);
    }

    await b.hash(`#/student/${late.id}`);
    if (!await b.evaluate(`!!document.querySelector('#view .cal-day[data-ymd="${day}"]')`)) await b.click('#view .period-nav [data-step="-1"]');
    const cell = await b.evaluate(`document.querySelector('#view .cal-day[data-ymd="${day}"]')?.className || ''`);
    const beforeCell = await b.evaluate(`document.querySelector('#view .cal-day[data-ymd="${xPlus(day, -1)}"]')?.className || ''`);
    check('backdate: student calendar shows the day present (registration moved: the day before is «before»)', /is-present/.test(cell) && (/is-before/.test(beforeCell) || !beforeCell), `${cell} / ${beforeCell}`);

    // --- a day 40 days ago (never a session day): deep link, «تسجيل حضور هذا اليوم», notice ---
    await b.hash(`#/today?date=${old}`);
    let od = await b.evaluate(READ_TODAY);
    check('backdate: deep link #/today?date= shows that day (no session yet)', od.noSession && await b.evaluate(`document.querySelector('#view .day-input').value`) === old);
    await b.click('#view [data-action="record-day"]');
    await b.waitFor(`!!document.querySelector('#view [data-day-edit]')`, 4000);
    const eligible = after.students.filter((s) => !s.deleted && s.registeredOn <= old);
    for (const s of eligible.slice(0, 2)) await b.click(`#view [data-pick="${s.id}"] .pick-check`);
    e = await b.evaluate(READ_EDIT);
    check('backdate: non-session day: the notice shows while editing', e.notice === true && e.checked.length === Math.min(2, eligible.length), JSON.stringify(e));
    await b.click('#view [data-action="save-day"]');
    await b.waitFor(`!!document.querySelector('.modal [data-action="save"]')`, 4000);
    const notice = await b.evaluate(`document.querySelector('.modal')?.textContent || ''`);
    check('backdate: non-session day: confirmation «سيصبح هذا اليوم يوم تحضير…»', notice.includes('سيصبح هذا اليوم يوم تحضير ويُحتسب بقية الطلاب غائبين فيه') && !notice.includes('مسجَّلون بعد'), notice.slice(0, 160));
    await modalAction(b, 'save');
    await b.waitFor(`!document.querySelector('#view [data-day-edit]')`, 5000);
    const after2 = await b.evaluate(RAW_DB);
    od = await b.evaluate(READ_TODAY);
    const ow = xModel(after2, today).day(null, old);
    check('backdate: the old day is now a session day (others absent) = DB', ow.session && !od.noSession && sameList(od.present, ow.present) && sameList(od.absent, ow.absent),
      `ui ${od.present.length}/${od.absent.length} vs ${ow.present.length}/${ow.absent.length}`);

    // --- future dates blocked ---
    const tomorrow = xPlus(today, 1);
    await b.hash(`#/today?date=${tomorrow}`);
    const fut = await b.evaluate(`({ v: document.querySelector('#view .day-input').value, max: document.querySelector('#view .day-input').max,
      next: [...document.querySelectorAll('#view .day-card .period-nav button')].pop().disabled, hash: location.hash })`);
    check('backdate: a future deep link shows today (picker max = today, «next» disabled)', fut.v === today && fut.max === today && fut.next && fut.hash === '#/today', JSON.stringify(fut));
    await setDateInput(b, '#view .day-input', tomorrow);
    check('backdate: picking a future date falls back to today', await b.evaluate(`document.querySelector('#view .day-input').value`) === today);
    const rej = await b.evaluate(`import('/js/data/repo.js').then((m) => m.setDayAttendance(${JSON.stringify(tomorrow)}, [])).then(() => 'saved', (e) => e.message)`);
    check('backdate: the repository refuses a future day', rej === 'لا يمكن تسجيل الحضور في تاريخ لاحق', rej);

    // --- scan picker link → yesterday, date picker focused ---
    await b.hash('#/scan');
    await b.click('#view [data-manual]');
    await b.waitFor(`!!document.querySelector('.modal [data-past-link]')`, 4000);
    await sleep(250);
    await b.click('.modal [data-past-link]');
    await b.waitFor(`location.hash.startsWith('#/today')`, 4000);
    await b.settled();
    const yd = xPlus(today, -1);
    const link = await b.evaluate(`({ hash: location.hash, v: document.querySelector('#view .day-input')?.value, focused: document.activeElement === document.querySelector('#view .day-input'), modal: !!document.querySelector('.modal') })`);
    check('backdate: scan «تسجيل لتاريخ سابق» opens yesterday with the date picker focused', link.v === yd && link.focused && !link.modal && link.hash.startsWith(`#/today?date=${yd}`), JSON.stringify(link));

    // --- screenshots of the edit mode: 390 dark, 1280 ---
    for (const [w, h, dark, name] of [[390, 844, true, '04-edit-390-dark.png'], [1280, 800, false, '05-edit-1280.png']]) {
      await b.viewport(w, h, { dark });
      await b.hash(`#/today?date=${day}&edit=1`);
      await b.waitFor(`!!document.querySelector('#view [data-day-edit]')`, 4000);
      await b.click(`#view [data-pick="${absent[0].id}"] .pick-check`);
      await b.evaluate('window.scrollTo(0, 0)');
      await sleep(200);
      await b.screenshot(join(dir, name));
      const a = await b.evaluate(AUDIT);
      check(`backdate: edit mode ${w}${dark ? ' dark' : ''}: no overflow / Latin digits`, a.overflow <= 1 && !a.latin.length, `${a.overflow} ${arList(a.latin)}`);
      if (w === 390) await b.click('#view [data-action="cancel-edit"]'); // «إلغاء» drops the edits without asking
    }
    // «تجاهل ومغادرة» leaves without saving
    const keep = presentOn(await b.evaluate(RAW_DB), day);
    await b.evaluate(`location.hash = '#/students'; true`);
    await b.waitFor(`!!document.querySelector('.modal [data-action="leave"]')`, 4000);
    await modalAction(b, 'leave');
    await b.waitFor(`location.hash === '#/students'`, 4000);
    await b.settled();
    check('backdate: «تجاهل ومغادرة» leaves and saves nothing', await b.evaluate('location.hash') === '#/students'
      && sameList(presentOn(await b.evaluate(RAW_DB), day), keep) && !await b.evaluate(`!!document.querySelector('#view [data-day-edit]')`));
    check('backdate: no page JS errors', !b.errors.length, b.errors.join(' | '));
  } catch (err) {
    check('backdate: completed without exception', false, String(err?.stack || err));
    await b.screenshot(join(dir, 'zz-failure.png')).catch(() => {});
  } finally { await b.close(); }
  console.log(`backdate: screenshots in ${dir}`);
}

// ---------------------------------------------------------------- phase: pages ----------------------------
// Replaces the database: n students (seed names, numbered past 25, a few very long ones, photos on 2 of 3 of the
// first 30), all present today.
const PAGES_SEED = (n) => `(async () => {
  const [{ importBackup }, { newStudentId }, { todayYmd, addDays }] = await Promise.all([
    import('/js/data/repo.js'), import('/js/core/ids.js'), import('/js/core/dates.js')]);
  const NAMES = ['عبدالله محمد العتيبي', 'أحمد خالد الزهراني', 'يوسف إبراهيم القحطاني', 'عمر سعيد الغامدي', 'محمد عبدالرحمن الشهري',
    'إبراهيم ناصر الدوسري', 'خالد فهد المطيري', 'سلمان علي الحربي', 'عبدالرحمن سالم العمري', 'فيصل ماجد السبيعي',
    'حمزة يحيى الأحمدي', 'زياد طارق البلوي', 'معاذ حسن الشمري', 'أنس عادل الجهني', 'بلال منصور العنزي',
    'سعد عبدالعزيز الرشيدي', 'تميم وليد الثقفي', 'مصعب هشام السلمي', 'إياد سامي الخالدي', 'نواف بدر العصيمي',
    'ريان مشعل القرني', 'عاصم جمال الفيفي', 'لؤي رائد الحازمي', 'هاشم صالح الأنصاري', 'عبدالرحمن بن عبدالعزيز بن عبدالله آل سعود'];
  const photo = (i) => { const c = document.createElement('canvas'); c.width = c.height = 160; const x = c.getContext('2d');
    x.fillStyle = 'hsl(' + (i * 47 % 360) + ',40%,72%)'; x.fillRect(0, 0, 160, 160); x.fillStyle = 'hsl(' + (i * 47 % 360) + ',35%,32%)';
    x.beginPath(); x.arc(80, 62, 32, 0, 7); x.fill(); x.beginPath(); x.arc(80, 180, 70, 0, 7); x.fill(); return c.toDataURL('image/jpeg', 0.8); };
  const t = todayYmd(), now = Date.now(), ids = new Set(), students = [], attendance = [];
  for (let i = 0; i < ${n}; i++) {
    const id = newStudentId(ids); ids.add(id);
    students.push({ id, name: NAMES[i % NAMES.length] + (i >= NAMES.length ? ' ' + (i + 1) : ''), halaqa: i % 3 ? 'حلقة عمر بن الخطاب' : '',
      parentPhone: '', birthDate: '', photo: i < 30 && i % 3 !== 2 ? photo(i) : null, registeredOn: addDays(t, -5),
      createdAt: now, updatedAt: now, deleted: false, deviceId: 'e2e' });
    attendance.push({ id: id + '_' + t, studentId: id, date: t, time: '05:' + String(i % 50).padStart(2, '0'), method: 'scan',
      deviceId: 'e2e', createdAt: now, updatedAt: now, deleted: false });
  }
  await importBackup({ app: 'fajr-attendance', version: 1, exportedAt: now, settings: { mosqueName: 'جامع النور' }, students, attendance }, 'replace');
  return true;
})()`;
const PAGES_STUB = `(() => {
  window.__pg = { shares: [] };
  Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
  Object.defineProperty(navigator, 'share', { configurable: true, value: (d) => { window.__pg.shares.push({ files: [...(d.files || [])], text: d.text || '' }); return Promise.resolve(); } });
  return true; })()`;
const DIALOG = `.modal-overlay:not(.is-leaving) .modal [data-share-pages]`;

/** Open the share dialog from `opener` and wait until the pages are rendered; returns the thumbnail count. */
async function openPagesDialog(b, opener = '#view [data-action="wa-share"]') {
  await b.click(opener);
  const ok = await b.waitFor(`!!document.querySelector('${DIALOG} [data-action="send-images"]:not([disabled])')`, 120000);
  if (!ok) throw new Error('share dialog did not get ready');
  await sleep(250);
  return b.evaluate(`Number(document.querySelector('${DIALOG} .share-pages-thumbs').dataset.pages)`);
}
/**
 * Press a dialog action and return what was shared ({files: [{name,type,size,w,h,share}], text, shares}). More than
 * 10 images go out in batches («الدفعة ١ من ٢»): each batch is a fresh tap, until the dialog closes.
 */
async function dialogSend(b, action, ms = 120000) {
  const n0 = await b.evaluate('window.__pg.shares.length');
  const btn = `${DIALOG} [data-action="${action}"]`;
  for (let guard = 0; guard < 10; guard++) {
    const n = await b.evaluate('window.__pg.shares.length');
    await b.click(btn);
    if (!await b.waitFor(`window.__pg.shares.length > ${n} || /جاهز/.test(document.querySelector('${btn}')?.textContent || '')`, ms)) throw new Error(`no share after ${action}`);
    if (await b.evaluate(`window.__pg.shares.length === ${n}`)) { // the PDF is ready: a fresh tap shares it
      await b.click(btn);
      await b.waitFor(`window.__pg.shares.length > ${n}`, ms);
    }
    await sleep(300);
    if (!await b.evaluate(`!!document.querySelector('${btn}') && /الدفعة/.test(document.querySelector('${btn}').textContent)`)) break;
  }
  return b.evaluate(`(async () => { const all = window.__pg.shares.slice(${n0}); const files = [];
    for (const [k, s] of all.entries()) for (const f of s.files) { let w = 0, h = 0;
      if (f.type.startsWith('image/')) { const bm = await createImageBitmap(f); w = bm.width; h = bm.height; bm.close(); }
      files.push({ name: f.name, type: f.type, size: f.size, w, h, share: ${n0} + k }); }
    return { files, text: all[0]?.text || '', shares: all.map((s) => s.files.length), texts: all.map((s) => s.text) }; })()`);
}
const pageFileB64 = (b, share, i) => b.evaluate(`(async () => { const f = window.__pg.shares[${share}].files[${i}];
  const u = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let k = 0; k < u.length; k += 0x8000) s += String.fromCharCode(...u.subarray(k, k + 0x8000)); return btoa(s); })()`);

/** The renderer fed from the raw DB (independent of the view): pages of today's present students at N. */
const PLAN_FROM_DB = (kind, per) => `(async () => {
  const [{ listStudents, listAttendance }, { planBoardPages }] = await Promise.all([import('/js/data/repo.js'), import('/js/ui/board-pages.js')]);
  const t = (await import('/js/core/dates.js')).todayYmd();
  const present = new Set((await listAttendance()).filter((r) => r.date === t && !r.deleted).map((r) => r.studentId));
  const kind = ${JSON.stringify(kind)};
  const list = (await listStudents()).filter((s) => present.has(s.id)).map((s) => (kind === 'daily' ? { student: s, line: '٥:٠٠ ص' }
    : kind === 'top' ? { student: s, line: s.halaqa || '', rank: 1, count: 1 } : { student: s }));
  const plan = planBoardPages({ kind, title: 'لوحة', subtitle: 'س', period: ['أ', 'ب'], mosqueName: 'جامع النور', summary: 'ملخص', progress: kind === 'daily' ? 0.5 : undefined,
    filterLabel: 'جميع الطلاب', entries: list, perPage: ${per}, photos: true });
  const ids = plan.pages.flatMap((p) => p.entries.map((e) => e.student.id));
  const cut = plan.pages.flatMap((p) => p.units.flatMap((u) => (u.cells || u.rows).filter((c) => c.truncated))).length;
  return { pages: plan.pages.length, sizes: plan.pages.map((p) => p.entries.length), maxH: Math.max(...plan.pages.map((p) => p.height)),
    all: ids.length === present.size && new Set(ids).size === ids.length && ids.every((id) => present.has(id)), cut,
    names: (await listStudents()).filter((s) => present.has(s.id)).map((s) => s.name) };
})()`;

async function phasePages() {
  const dir = join(outDir, 'pages');
  mkdirSync(dir, { recursive: true });
  const havePdf = havePdftoppm();
  for (const n of [1, 15, 16, 100, 300]) {
    const b = await launch();
    try {
      await b.viewport(390, 844);
      await b.goto(base + '#/today');
      await b.settled();
      await b.evaluate(PAGES_SEED(n));
      await reload(b);
      await b.evaluate(PAGES_STUB);
      for (const per of [15, 10]) {
        const want = Math.ceil(n / per);
        await b.evaluate(saveSettingsJs({ studentsPerImage: per }));
        for (const [hash, kind] of [['#/today', 'daily'], ['#/honor?tab=participants', 'participants'], ['#/honor?tab=top', 'top']]) {
          const tag = `pages ${n} at ${per} ${kind}`;
          await b.hash('#/scan');
          await b.hash(hash);
          const shown = await openPagesDialog(b);
          const perShown = await b.evaluate(`document.querySelector('${DIALOG} .per-image-value').textContent`);
          check(`${tag}: dialog shows ${want} image(s) at «${per}»`, shown === want && num(perShown) === per, `${shown} images, value ${perShown}`);
          const sh = await dialogSend(b, kind === 'daily' ? 'send-wa' : 'send-images');
          const bad = sh.files.filter((f) => f.type !== 'image/jpeg' || f.w !== 1080 || f.h > 1920 || f.h < 400);
          const batches = Array.from({ length: Math.ceil(want / 10) }, (_, i) => Math.min(10, want - 10 * i));
          check(`${tag}: ${want} JPEG(s) shared in ${batches.length} tap(s) of ≤ 10, each 1080 × ≤ 1920`, sh.files.length === want && !bad.length
            && JSON.stringify(sh.shares) === JSON.stringify(batches) && sh.texts.slice(1).every((t) => !t),
            `${sh.files.length} files in ${JSON.stringify(sh.shares)}; ${JSON.stringify(sh.files.map((f) => `${f.w}x${f.h}`).slice(0, 8))}`);
          if (want > 1) check(`${tag}: page file names numbered`, sh.files.every((f, i) => f.name.includes(`-${String(i + 1).padStart(String(want).length, '0')}-من-${want}.jpg`)), sh.files[0].name);
          const plan = await b.evaluate(PLAN_FROM_DB(kind, per));
          check(`${tag}: renderer pages = ${want}, every present student once (DB), no name shortened`, plan.pages === want && plan.all && plan.cut === 0 && plan.maxH <= 1920,
            JSON.stringify({ pages: plan.pages, sizes: plan.sizes.slice(0, 6), all: plan.all, cut: plan.cut, maxH: plan.maxH }));
          if (kind === 'daily') {
            // numbered names (the list is shortened to fit a wa.me link: «… وN آخرون»), every one a present student
            const listed = sh.text.split('\n').map((l) => /^[٠-٩]+\. (.+)$/.exec(l)?.[1]).filter(Boolean);
            const rest = num(/… و([٠-٩]+) آخرون/.exec(sh.text)?.[1] || '٠') || 0;
            const known = new Set(plan.names);
            check(`${tag}: WhatsApp text: numbered present names + «وN آخرون» = ${n}`, listed.length + rest === n && listed.every((x) => known.has(x))
              && sh.text.includes(`حضر *${String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d])}*`), `${listed.length} + ${rest}`);
          }
          await b.waitFor(`!document.querySelector('${DIALOG}')`, 5000);
          if (n === 100 && per === 15) {
            for (let i = 0; i < sh.files.length; i++) {
              const f = sh.files[i];
              const idx = sh.files.filter((x, j) => j < i && x.share === f.share).length;
              writeFileSync(join(dir, `${kind}-100-N15-${i + 1}.png`), Buffer.from(await pageFileB64(b, f.share, idx), 'base64'));
            }
          }
        }
        // PDF of the daily report
        if (n >= 16 || per === 15) {
          await b.hash('#/scan');
          await b.hash('#/today');
          await openPagesDialog(b, '#view .share-btn');
          const sh = await dialogSend(b, 'send-pdf');
          const f = sh.files[0];
          const k = await b.evaluate('window.__pg.shares.length - 1');
          const file = join(dir, `today-${n}-N${per}.pdf`);
          writeFileSync(file, Buffer.from(await pageFileB64(b, k, 0), 'base64'));
          const info = spawnSync('pdfinfo', [file], { encoding: 'utf8' });
          const pages = Number(/Pages:\s+(\d+)/.exec(info.stdout || '')?.[1]);
          check(`pages ${n} at ${per}: PDF has ${want} A4 page(s)`, f?.type === 'application/pdf' && pages === want && /595\.28 x 841\.89 pts \(A4\)/.test(info.stdout) && !info.stderr.trim(),
            `${f?.type} ${pages} pages ${(info.stderr || '').trim().slice(0, 100)}`);
          const imgs = spawnSync('pdfimages', ['-list', file], { encoding: 'utf8' });
          const ppi = (imgs.stdout || '').split('\n').slice(2).filter(Boolean).map((l) => l.trim().split(/\s+/)).map((c) => [Number(c[12]), Number(c[13])]);
          check(`pages ${n} at ${per}: PDF images are JPEG ≥ 200 dpi`, ppi.length === want && ppi.every(([x, y]) => x >= 200 && y >= 200) && /jpeg/.test(imgs.stdout),
            JSON.stringify(ppi.slice(0, 4)));
          if (havePdf && n === 100) {
            const r = spawnSync(PDFTOPPM, ['-r', '50', '-png', '-f', '1', '-l', '2', file, join(dir, `today-100-N${per}-pdf`)]);
            check(`pages 100 at ${per}: PDF rasterizes`, r.status === 0);
          }
          await b.waitFor(`!document.querySelector('${DIALOG}')`, 5000);
        }
      }
      if (n === 100) {
        // the dialog at 390 light / dark and 1280
        for (const conf of [CONFIGS[0], CONFIGS[1], CONFIGS[2]]) {
          await b.viewport(conf.w, conf.h, { dark: conf.dark });
          await b.hash('#/scan');
          await b.hash('#/today');
          await openPagesDialog(b);
          await b.waitFor(`document.getAnimations().every((a) => a.playState !== 'running') && document.querySelector('${DIALOG}').closest('.modal').getBoundingClientRect().top < innerHeight - 100`, 5000);
          await sleep(300);
          await b.screenshot(join(dir, `dialog-${conf.name}.png`));
          const a = await b.evaluate(`(() => { const m = document.querySelector('${DIALOG}').closest('.modal'); const r = m.getBoundingClientRect();
            return { over: m.scrollWidth - m.clientWidth, w: r.width, latin: [...m.querySelectorAll('*')].filter((e) => !e.children.length && /[0-9]/.test(e.textContent)).map((e) => e.textContent).slice(0, 3) }; })()`);
          check(`pages dialog ${conf.name}: no overflow, no Latin digits`, a.over <= 1 && !a.latin.length, JSON.stringify(a));
          await b.evaluate(`document.querySelector('.modal-overlay:not(.is-leaving) .modal [data-action="close"]').click(); true`);
          await sleep(300);
        }
        await b.viewport(390, 844);
        await b.hash('#/settings');
        await b.evaluate(`document.querySelector('#view [data-field="per-image"]').scrollIntoView({ block: 'center' }); true`);
        await sleep(200);
        await b.screenshot(join(dir, 'settings-per-image.png'));
      }
      check(`pages ${n}: no page JS errors`, !b.errors.length, b.errors.join(' | '));
    } catch (err) {
      check(`pages ${n}: completed without exception`, false, String(err?.stack || err));
      await b.screenshot(join(dir, `zz-failure-${n}.png`)).catch(() => {});
    } finally { await b.close(); }
  }
  console.log(`pages: images, PDFs and screenshots in ${dir}`);
}

// ---------------------------------------------------------------- phase: import ----------------------------
// A sheet with every status: 3 new (one with a bad phone: a warning only), one already a student (seeded), one
// spelling variant of an earlier row (duplicate in the file), one without a name, one empty row (ignored).
const IMPORT_SHEET_JS = `(() => {
  const X = globalThis.XLSX;
  const ws = X.utils.aoa_to_sheet([
    ['الاسم', 'الحلقة', 'هاتف ولي الأمر', 'تاريخ الميلاد'],
    ['عبدالإله سامي النفيعي', 'حلقة أبي بكر الصديق', '0501234567', '2013-04-20'],
    ['ماجد فواز الحربي', 'حلقة جديدة', '12', ''],
    ['أحمد خالد الزهراني', 'حلقة عمر بن الخطاب', '', ''],
    ['عبدالاله سامي النفيعي', '', '', ''],
    ['', 'حلقة عمر بن الخطاب', '0509999999', ''],
    [],
    ['طلال نايف الشهراني', '', '', '14/2/2012'],
  ]);
  const wb = X.utils.book_new();
  X.utils.book_append_sheet(wb, ws, 'الطلاب');
  const bytes = new Uint8Array(X.write(wb, { type: 'array', bookType: 'xlsx' }));
  let bin = ''; for (const c of bytes) bin += String.fromCharCode(c);
  return btoa(bin);
})()`;

async function phaseImport() {
  const dir = join(outDir, 'import');
  mkdirSync(dir, { recursive: true });
  const confs = [
    { name: '390-light', w: 390, h: 844, dark: false },
    { name: '390-dark', w: 390, h: 844, dark: true },
    { name: '1280-light', w: 1280, h: 800, dark: false },
    { name: '1280-dark', w: 1280, h: 800, dark: true },
  ];
  for (const conf of confs) {
    const b = await launch();
    const tag = `import ${conf.name}`;
    try {
      await b.viewport(conf.w, conf.h, { dark: conf.dark });
      await b.goto(SEED_ROUTE('#/students'));
      await b.settled();
      // Sort «آخر تعديل»: a student edited just now comes first, with «عُدّل» and a relative time.
      const editedName = await b.evaluate(`import('/js/data/repo.js').then(async (m) => { await m.updateStudent('FAJR22', { parentPhone: '0507654321' }); return (await m.getStudent('FAJR22')).name; })`);
      await b.hash('#/today');
      await b.hash('#/students');
      await b.evaluate(`(() => { const s = document.querySelector('#view select[data-sort]'); s.value = 'edited'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      await sleep(400);
      const first = await b.evaluate(`(() => { const r = document.querySelector('#view .student-row');
        return r ? r.textContent.replace(/\\s+/g, ' ').trim() : null; })()`);
      check(`${tag}: «آخر تعديل» puts the edited student first with «عُدّل الآن»`, !!first && first.includes(editedName) && first.includes('عُدّل الآن'), String(first).slice(0, 120));
      await b.evaluate(`window.scrollTo(0, 0); document.activeElement?.blur(); true`);
      await sleep(200);
      await b.screenshot(join(dir, `${conf.name}-sort-edited.png`));
      await b.goto(base + '#/students');
      await b.settled();
      check(`${tag}: the sort order is kept after a reload`, await b.evaluate(`document.querySelector('#view select[data-sort]')?.value === 'edited'`));

      // Step 1: choose a file.
      await b.hash('#/students/import');
      check(`${tag}: step 1 shows «اختيار ملف» and «تنزيل نموذج»`, await b.evaluate(`!!document.querySelector('#view [data-import-choose]') && !!document.querySelector('#view [data-import-template]')`));
      await b.screenshot(join(dir, `${conf.name}-choose.png`), { full: true });
      let p = a11yProblems(await b.evaluate(A11Y_AUDIT));
      check(`a11y ${tag} choose`, !p.length, p.join('; '));

      // Step 2: a generated xlsx on the real file input → the preview.
      const file = join(dir, 'طلاب.xlsx');
      writeFileSync(file, Buffer.from(await b.evaluate(IMPORT_SHEET_JS), 'base64'));
      await setFile(b, '#view input[data-import-file]', file);
      const shown = await b.waitFor(`!!document.querySelector('#view [data-import-summary]')`, 8000);
      check(`${tag}: the chosen xlsx shows a preview`, shown);
      await sleep(300);
      const pv = await b.evaluate(`(() => ({
        summary: document.querySelector('#view [data-import-summary]')?.textContent.trim(),
        rows: document.querySelectorAll('#view [data-import-row]').length,
        confirm: document.querySelector('#view [data-import-confirm]')?.textContent.trim(),
        map: [...document.querySelectorAll('#view .import-map-pair')].map((e) => e.textContent).join(' · '),
      }))()`);
      check(`${tag}: preview counts (3 new, 3 skipped, 6 rows), the confirm label and the mapping line`,
        pv.summary === 'سيُضاف ٣ طلاب · يُتخطّى ٣' && pv.rows === 6 && pv.confirm === 'إضافة ٣ طلاب'
        && pv.map === 'الاسم: العمود أ · الحلقة: العمود ب · هاتف ولي الأمر: العمود ج · تاريخ الميلاد: العمود د', JSON.stringify(pv));
      await b.evaluate(`window.scrollTo(0, 0); true`);
      await b.screenshot(join(dir, `${conf.name}-preview.png`), { full: true });
      p = a11yProblems(await b.evaluate(A11Y_AUDIT));
      check(`a11y ${tag} preview`, !p.length, p.join('; '));
      const a = await b.evaluate(AUDIT);
      check(`${tag}: preview has no overflow and no Latin digits`, a.overflow <= 1 && !a.latin.length, `overflow ${a.overflow}; ${JSON.stringify(a.latin.slice(0, 5))}`);

      // The mapping selects («تغيير»).
      await b.click('#view .import-map-toggle');
      await sleep(200);
      check(`${tag}: «تغيير» opens the four column selects`, await b.evaluate(`document.querySelectorAll('#view select[data-map-field]').length === 4 && !document.getElementById('import-map-fields').hidden`));
      await b.screenshot(join(dir, `${conf.name}-preview-mapping.png`), { full: true });
      p = a11yProblems(await b.evaluate(A11Y_AUDIT));
      check(`a11y ${tag} preview with the mapping open`, !p.length, p.join('; '));
      check(`${tag}: no page JS errors`, !b.errors.length, b.errors.join(' | '));
    } catch (err) {
      check(`${tag}: completed without exception`, false, String(err?.stack || err));
      await b.screenshot(join(dir, `zz-failure-${conf.name}.png`)).catch(() => {});
    } finally { await b.close(); }
  }
  console.log(`import: screenshots in ${dir}`);
}

// ---------------------------------------------------------------- phase: roles -----------------------------
async function startDevSync() {
  const port = await new Promise((resolve, reject) => {
    const sv = createServer();
    sv.once('error', reject);
    sv.listen(0, '127.0.0.1', () => { const { port: p } = sv.address(); sv.close(() => resolve(p)); });
  });
  const proc = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), '..', 'server', 'dev-server.mjs'), String(port)], {
    stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, POW_BITS: process.env.POW_BITS || '8', PARENT_GET_PER_MINUTE: process.env.PARENT_GET_PER_MINUTE || '1000' }, // the portal phases read far more than a parent would
  });
  const ready = await new Promise((resolve) => {
    let out = '';
    const t = setTimeout(() => resolve(false), 10000);
    proc.stdout.on('data', (d) => { out += d; if (out.includes('SYNC-DEV listening')) { clearTimeout(t); resolve(true); } });
    proc.once('exit', () => { clearTimeout(t); resolve(false); });
  });
  if (!ready) { proc.kill(); throw new Error('the dev sync server did not start'); }
  process.once('exit', () => proc.kill());
  return { url: `http://127.0.0.1:${port}`, stop: () => proc.kill() };
}

/** A phone with demo data creates a sync group on `serverUrl` through the UI; true once it is the main and synced. */
async function createGroup(A, serverUrl) {
  await A.goto(SEED_ROUTE('#/settings?tab=sync'));
  await A.settled();
  await A.click('[data-sync-panel] .sync-advanced summary');
  await A.type('[data-sync-panel] [data-sync-server]', serverUrl);
  await A.click('[data-sync-panel] [data-act="sync-create"]');
  await A.waitFor(`!!document.querySelector('.modal [data-sync-name]')`, 5000);
  await A.type('.modal [data-sync-name]', 'جوال المشرف');
  await A.click('.modal [data-action="create"]');
  await A.waitFor(`!!document.querySelector('.modal [data-sync-progress].is-done')`, 30000);
  await A.click('.modal [data-action="saved"]');
  const main = await A.waitFor(`document.querySelector('[data-sync-panel]')?.dataset.state === 'main'`, 10000);
  await A.evaluate(`import('/js/data/sync.js').then((m) => m.syncIdle()).then(() => true)`);
  return main;
}

/**
 * 1.8.0: the students «أدوات» menu (closed, open, Escape), the cards «خيارات الطباعة» box (open on first use, one
 * line after a print) with the «جديدة» chip and its screen, and the settings order (daily preferences first, the
 * danger card last in البيانات). At 390 and 1280 px, light and dark; a11y and overflow audits on each state.
 */
async function phaseTools() {
  const dir = join(outDir, 'tools');
  mkdirSync(dir, { recursive: true });
  const confs = [
    { name: '390-light', w: 390, h: 844, dark: false },
    { name: '390-dark', w: 390, h: 844, dark: true },
    { name: '1280-light', w: 1280, h: 800, dark: false },
    { name: '1280-dark', w: 1280, h: 800, dark: true },
  ];
  for (const conf of confs) {
    const b = await launch();
    const tag = `tools ${conf.name}`;
    const audit = async (what) => {
      const p = a11yProblems(await b.evaluate(A11Y_AUDIT));
      check(`a11y ${tag} ${what}`, !p.length, p.join('; '));
      const a = await b.evaluate(AUDIT);
      check(`${tag} ${what}: no overflow and no Latin digits`, a.overflow <= 1 && !a.latin.length, `overflow ${a.overflow}; ${JSON.stringify(a.latin.slice(0, 5))}`);
    };
    try {
      await b.viewport(conf.w, conf.h, { dark: conf.dark });
      await b.goto(SEED_ROUTE('#/students'));
      await b.settled();
      // ---- the «أدوات» menu ----
      const closed = await b.evaluate(`(() => { const d = document.querySelector('#view details.students-tools'); const s = d?.querySelector('summary');
        return { there: !!d, open: !!d?.open, label: s?.textContent.trim(), popup: s?.hasAttribute('aria-haspopup'), oldIcon: !!document.querySelector('#view .cards-link') }; })()`);
      check(`${tag}: «أدوات» is a closed menu without aria-haspopup, the old cards icon is gone`, closed.there && !closed.open && closed.label === 'أدوات' && !closed.popup && !closed.oldIcon, JSON.stringify(closed));
      await b.screenshot(join(dir, `${conf.name}-students-closed.png`));
      await audit('students, menu closed');
      await b.click('#view details.students-tools summary');
      await sleep(250);
      const open = await b.evaluate(`(() => { const d = document.querySelector('#view details.students-tools'); const r = d.querySelector('.students-tools-panel').getBoundingClientRect();
        return { open: d.open, items: [...d.querySelectorAll('[data-action], select[data-sort]')].map((e) => e.dataset.action || 'sort').join(','),
          inside: r.left >= 0 && r.right <= innerWidth && r.height > 0, small: [...d.querySelectorAll('.tools-item')].filter((e) => e.getBoundingClientRect().height < 44).length }; })()`);
      check(`${tag}: the open menu lists print, print-new, quick photos, import and sort inside the screen, every item ≥ 44 px`,
        open.open && open.items === 'print-cards,print-new,quick-photos,import,sort' && open.inside && open.small === 0, JSON.stringify(open));
      await b.screenshot(join(dir, `${conf.name}-tools-open.png`));
      await audit('students, menu open');
      await b.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
      check(`${tag}: Escape closes the menu and focus returns to «أدوات»`, await b.evaluate(`!document.querySelector('#view details.students-tools').open && document.activeElement === document.querySelector('#view details.students-tools summary')`));

      // ---- the cards options box and the «جديدة» chip ----
      await b.hash('#/cards');
      await cardsReady(b);
      const first = await b.evaluate(`({ open: document.querySelector('#view details.cards-options-box')?.open, chip: document.querySelector('#view [data-new-filter]')?.textContent })`);
      check(`${tag}: no cards printed yet: the options box is open`, first.open === true, JSON.stringify(first));
      await b.screenshot(join(dir, `${conf.name}-cards-first.png`));
      await b.evaluate(saveSettingsJs({ cardsPrintedAt: Date.now() }));
      await sleep(30);
      await b.evaluate(`import('/js/data/repo.js').then((m) => m.createStudent({ name: 'طالب جديد للبطاقات' })).then(() => true)`);
      await b.hash('#/students');
      await b.hash('#/cards');
      await cardsReady(b);
      const after = await b.evaluate(`(() => { const d = document.querySelector('#view details.cards-options-box');
        return { open: d.open, summary: d.querySelector('summary').textContent.trim(), chip: document.querySelector('#view [data-new-filter]').textContent,
          inBox: ['[data-size]', '[data-card-punch]', '[data-card-back]', '[data-cuts]'].every((q) => !!d.querySelector(q)),
          outside: !!document.querySelector('#view [data-new-filter]') && !d.contains(document.querySelector('#view [data-new-filter]')) }; })()`);
      check(`${tag}: after a print the options box is one line «خيارات الطباعة: …»; the «جديدة» chip stays outside it with a count`,
        !after.open && /^خيارات الطباعة: /.test(after.summary) && after.chip === 'الجديدة منذ آخر طباعة (١)' && after.inBox && after.outside, JSON.stringify(after));
      await b.screenshot(join(dir, `${conf.name}-cards-closed.png`));
      await audit('cards, options closed');
      await b.click('#view details.cards-options-box summary');
      await sleep(250);
      await b.screenshot(join(dir, `${conf.name}-cards-options-open.png`));
      await audit('cards, options open');
      await b.hash('#/cards?new=1');
      await cardsReady(b);
      const onlyNew = await b.evaluate(`({ n: document.querySelectorAll('#view .card-sheet:not(.is-back) .qr-card').length, title: document.querySelector('#view .cards-title').textContent,
        pressed: document.querySelector('#view [data-new-filter]').getAttribute('aria-pressed') })`);
      check(`${tag}: ?new=1 prints only the new student, the chip is pressed`, onlyNew.n === 1 && onlyNew.pressed === 'true' && onlyNew.title === 'البطاقات الجديدة منذ آخر طباعة', JSON.stringify(onlyNew));
      await b.screenshot(join(dir, `${conf.name}-cards-new.png`));
      await audit('cards, only the new');

      // ---- the settings order ----
      await b.hash('#/settings');
      await b.settled();
      const order = await b.evaluate(`(() => { const q = (x) => document.querySelector('#view ' + x);
        const rows = q('.setting-rows'); const name = q('input[type="text"]');
        return { rowsBeforeName: !!rows && !!name && !!(rows.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING), theme: !!q('[role="radiogroup"], .segmented') }; })()`);
      check(`${tag}: settings «عام»: theme, sound and vibration come before the mosque name`, order.rowsBeforeName && order.theme, JSON.stringify(order));
      await b.screenshot(join(dir, `${conf.name}-settings-general.png`));
      await b.hash('#/settings?tab=data');
      await b.settled();
      const danger = await b.evaluate(`(() => { const slot = document.querySelector('#view [data-danger-slot]');
        return { last: !!slot && slot.parentElement.lastElementChild === slot && !!slot.querySelector('[data-danger-card]'), title: slot?.querySelector('.card-title')?.textContent.trim(),
          reset: !!slot?.querySelector('[data-act="reset"]'), elsewhere: [...document.querySelectorAll('#view [data-act="reset"]')].length }; })()`);
      check(`${tag}: «منطقة الخطر» (the reset alone) is the last card of «البيانات»`, danger.last && danger.title === 'منطقة الخطر' && danger.reset && danger.elsewhere === 1, JSON.stringify(danger));
      await b.evaluate(`window.scrollTo(0, document.body.scrollHeight); true`);
      await sleep(250);
      await b.screenshot(join(dir, `${conf.name}-settings-data-danger.png`));
      await audit('settings, data');
      check(`${tag}: no page JS errors`, !b.errors.length, b.errors.join(' | '));
    } catch (err) {
      check(`${tag}: completed without exception`, false, String(err?.stack || err));
      await b.screenshot(join(dir, `zz-failure-${conf.name}.png`)).catch(() => {});
    } finally { await b.close(); }
  }
  console.log(`tools: screenshots in ${dir}`);
}

async function phaseRoles() {
  const dir = join(outDir, 'roles');
  mkdirSync(dir, { recursive: true });
  let server = null, A = null, S = null;
  const SYNC = `import('/js/data/sync.js')`;
  const idle = (b) => b.evaluate(`${SYNC}.then((m) => m.syncIdle()).then(() => true)`);
  try {
    server = await startDevSync();
    A = await launch();
    S = await launch();
    await A.viewport(390, 844);
    await S.viewport(390, 844);
    // The main phone creates the group (demo data).
    const aMain = await createGroup(A, server.url);
    // The second phone joins with a «ماسح» invite (the code as the QR carries it).
    const code = await A.evaluate(`${SYNC}.then((m) => m.createInvite({ role: 'scanner' })).then((r) => r.code)`);
    await S.goto(base + '#/settings?tab=sync');
    await S.settled();
    await S.click('[data-sync-panel] [data-act="sync-paste"]');
    await S.waitFor(`!!document.querySelector('.modal [data-sync-paste]')`, 5000);
    await S.type('.modal [data-sync-paste]', code);
    await S.click('.modal [data-action="next"]');
    await S.waitFor(`!!document.querySelector('.modal [data-sync-name]')`, 5000);
    await S.type('.modal [data-sync-name]', 'جوال الباب');
    await S.click('.modal [data-action="join"]');
    const sScanner = await S.waitFor(`document.querySelector('[data-sync-panel]')?.dataset.state === 'scanner'`, 30000);
    await S.waitFor(`!document.querySelector('.modal')`, 10000);
    await idle(S);
    const got = await S.evaluate(`import('/js/data/repo.js').then(async (m) => (await m.listStudents()).length)`);
    if (!check('roles: a main creates the group and a phone joins as «ماسح» with the students', aMain && sScanner && got === 25, `main=${aMain} scanner=${sScanner} ${got} students`)) return;

    const confs = [
      { name: '390-light', w: 390, h: 844, dark: false },
      { name: '390-dark', w: 390, h: 844, dark: true },
      { name: '1280-light', w: 1280, h: 800, dark: false },
      { name: '1280-dark', w: 1280, h: 800, dark: true },
    ];
    const audit = async (b, tag) => {
      const p = a11yProblems(await b.evaluate(A11Y_AUDIT));
      check(`a11y roles ${tag}`, !p.length, p.join('; '));
      const a = await b.evaluate(AUDIT);
      check(`roles ${tag}: no overflow and no Latin digits`, a.overflow <= 1 && !a.latin.length, `overflow ${a.overflow}; ${JSON.stringify(a.latin.slice(0, 5))}`);
    };
    const NOTICE = 'هذا الجهاز للمسح فقط — اطلب من المشرف إجراء التعديل';
    for (const conf of confs) {
      const tag = conf.name;
      for (const b of [A, S]) await b.viewport(conf.w, conf.h, { dark: conf.dark });
      // ---- the scanner phone ----
      await S.hash('#/today');
      const sNav = await S.evaluate(NAV_SHOWN);
      check(`roles ${tag}: the scanner's nav is المسح · اليوم · الطلاب${conf.w < 700 ? '' : ' (+ بطاقات QR · الإعدادات)'}`,
        JSON.stringify(sNav) === JSON.stringify(conf.w < 700 ? ['scan', 'today', 'students'] : ['scan', 'today', 'students', 'cards', 'settings']), JSON.stringify(sNav));
      const more = await S.evaluate(`[...document.querySelectorAll('#view [data-more] a')].map((a) => a.getAttribute('href'))`);
      check(`roles ${tag}: the scanner reaches honor and reports from «المزيد» on today`, more.includes('#/honor') && more.includes('#/reports'), JSON.stringify(more));
      check(`roles ${tag}: no backup banner on the scanner`, await S.evaluate(`!document.querySelector('.backup-banner:not([hidden])')`));
      await S.screenshot(join(dir, `${tag}-scanner-today-nav.png`), { full: true });
      await audit(S, `${tag} scanner today`);
      await S.hash('#/students');
      const list = await S.evaluate(`(() => ({ rows: document.querySelectorAll('#view .student-row').length,
        edits: document.querySelectorAll('#view a[href="#/students/new"], #view a[href="#/students/import"], #view a[href="#/students/photos"]').length }))()`);
      check(`roles ${tag}: the scanner's students list has no add, import or quick photos`, list.rows > 0 && list.edits === 0, JSON.stringify(list));
      await S.screenshot(join(dir, `${tag}-scanner-students.png`));
      await audit(S, `${tag} scanner students`);

      await S.hash('#/student/FAJR22');
      const page = await S.evaluate(`(() => ({ edit: !!document.querySelector('#view a[href$="/edit"]'), del: !!document.querySelector('#view .action-danger'),
        tiles: document.querySelectorAll('#view .action-grid .action-tile').length }))()`);
      check(`roles ${tag}: the scanner's student page has no «تعديل» or «حذف»`, !page.edit && !page.del && page.tiles > 0, JSON.stringify(page));
      await S.screenshot(join(dir, `${tag}-scanner-student.png`), { full: true });
      await audit(S, `${tag} scanner student page`);

      await S.hash('#/student/FAJR22/edit');
      check(`roles ${tag}: the scanner's edit route shows the notice`, await S.evaluate(`!document.querySelector('#view form')
        && (document.querySelector('#view [data-scanner-only]')?.textContent || '').includes(${JSON.stringify(NOTICE)})`));
      await S.screenshot(join(dir, `${tag}-scanner-edit-notice.png`));
      await audit(S, `${tag} scanner edit notice`);

      await S.hash('#/settings?tab=general');
      check(`roles ${tag}: the scanner's settings show the notice`, await S.evaluate(`[...document.querySelectorAll('#view [data-scanner-only]')]
        .some((e) => e.offsetParent && e.textContent.includes(${JSON.stringify(NOTICE)}))`));
      await S.screenshot(join(dir, `${tag}-scanner-settings.png`), { full: true });
      await audit(S, `${tag} scanner settings`);

      await S.hash('#/settings?tab=sync');
      check(`roles ${tag}: the scanner's sync tab has no device list or invite`, await S.evaluate(`document.querySelector('[data-sync-panel]')?.dataset.state === 'scanner'
        && !document.querySelector('[data-sync-devices]') && !document.querySelector('[data-act="sync-invite"]')`));
      await S.screenshot(join(dir, `${tag}-scanner-sync.png`), { full: true });
      await audit(S, `${tag} scanner sync tab`);

      // ---- the main phone: the device list and the invite dialog ----
      await A.hash('#/today');
      await A.hash('#/settings?tab=sync');
      const row = await A.waitFor(`[...document.querySelectorAll('[data-sync-devices] [data-device]')].some((li) => li.querySelector('[data-role="scanner"]') && li.querySelector('[data-act="make-member"]'))`, 10000);
      check(`roles ${tag}: the main's device list shows «ماسح» with «جعله مشرفاً»`, row);
      await A.evaluate(`document.querySelector('[data-sync-devices]').scrollIntoView({ block: 'start' }); true`);
      await sleep(200);
      await A.screenshot(join(dir, `${tag}-main-devices.png`));
      await audit(A, `${tag} main device list`);

      await A.click('[data-sync-panel] [data-act="sync-invite"]');
      // A click during the dialog's entry animation lands where the radio was a frame ago: wait for it to settle.
      await A.waitFor(`!!document.querySelector('.modal [data-invite-role]') && document.getAnimations()
        .filter((a) => a.effect?.target?.closest?.('.modal-overlay')).every((a) => a.playState === 'finished')`, 5000);
      check(`roles ${tag}: the invite dialog makes no QR before «مشرف» or «ماسح» is chosen`, await A.evaluate(`(() => {
        const q = document.querySelector('.modal [data-invite-qr]');
        return !document.querySelector('.modal [data-invite-role] input:checked') && !!q && q.hidden && !q.querySelector('svg'); })()`));
      await A.screenshot(join(dir, `${tag}-main-invite-choice.png`));
      await audit(A, `${tag} main invite dialog before a choice`);
      await A.click('.modal [data-invite-role] input[value="scanner"]');
      const shown = await A.waitFor(`(() => { const q = document.querySelector('.modal [data-invite-qr]');
        return !!document.querySelector('.modal [data-invite-role] input[value="scanner"]:checked') && !!q && !q.hidden && !!q.querySelector('svg'); })()`, 10000);
      await sleep(400);
      check(`roles ${tag}: the invite dialog offers «مشرف — كل شيء» / «ماسح — تسجيل الحضور فقط» and shows a QR for «ماسح»`, shown
        && await A.evaluate(`(document.querySelector('.modal [data-invite-role]')?.textContent || '').includes('مشرف — كل شيء')
          && document.querySelector('.modal [data-invite-role]').textContent.includes('ماسح — تسجيل الحضور فقط')`));
      await A.screenshot(join(dir, `${tag}-main-invite-scanner.png`));
      await audit(A, `${tag} main invite dialog`);
      await A.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
      await A.waitFor(`!document.querySelector('.modal')`, 3000);
    }
    // `join=scan` (the #/setup join offer's address) does nothing on a «ماسح» or on a phone already in the group.
    for (const [b, who] of [[S, 'scanner'], [A, 'main']]) {
      await b.hash('#/today');
      await b.evaluate(`location.hash = '#/settings?tab=sync&join=scan'; true`);
      await b.waitFor(`location.hash === '#/settings?tab=sync'`, 5000);
      await b.settled(800);
      check(`roles: the join flag opens no camera on the ${who} and is dropped`, await b.evaluate(`location.hash === '#/settings?tab=sync' && !document.querySelector('.modal-overlay')
        && document.querySelector('[data-sync-panel]')?.dataset.state === ${JSON.stringify(who)}`), await b.evaluate('location.hash'));
    }
    for (const [b, who] of [[A, 'main'], [S, 'scanner']]) {
      const errs = b.errors.filter((e) => !/net::ERR_|Failed to fetch|NetworkError/.test(e || ''));
      check(`roles: no page JS errors on the ${who}`, !errs.length, errs.slice(0, 3).join(' | '));
    }
  } catch (err) {
    check('roles: completed without exception', false, String(err?.stack || err));
    await S?.screenshot(join(dir, 'zz-failure-scanner.png')).catch(() => {});
    await A?.screenshot(join(dir, 'zz-failure-main.png')).catch(() => {});
  } finally {
    for (const b of [A, S]) { try { await b?.close(); } catch {} }
    try { server?.stop(); } catch {}
  }
  console.log(`roles: screenshots in ${dir}`);
}

// ---------------------------------------------------------------- phase: parent ----------------------------
// The overflow / Latin-digit audit of the app's views, pointed at the portal page's body (its dialogs included).
const PORTAL_AUDIT = AUDIT.replace(`[document.getElementById('view'), document.getElementById('topbar'), document.getElementById('nav')]`, `[document.body]`);
const PARENT_CONFS = [320, 360, 390, 1280].flatMap((w) => [false, true].map((dark) => ({ name: `${w}-${dark ? 'dark' : 'light'}`, w, h: w < 700 ? (w === 320 ? 640 : 800) : 800, dark })));

async function phaseParent() {
  const dir = join(outDir, 'parent');
  mkdirSync(dir, { recursive: true });
  const tools = await import('./qr-tools.mjs');
  let server = null, A = null, P = null;
  // the card back's one QR: the mosque page (mosque/#…) with the mosque name and these links (1.10.0)
  const BACK_LINKS = { whatsapp: 'chat.whatsapp.com/AbCdEf123', telegram: 'fajr_men', facebook: 'facebook.com/fajr.men.page', phone: '+966501234567' };
  try {
    server = await startDevSync();
    A = await launch();
    await A.viewport(390, 844);
    const aMain = await createGroup(A, server.url);
    await A.evaluate(`import('/js/data/parent-publish.js').then((m) => m.publishIdle()).then(() => true)`);
    // Two children with attendance, and a card nobody published: their ids, and a photo of each card (the QR as printed).
    // Then two card BACKS (1.10.0): the mosque page QR with every link, and one with no link.
    const kids = await A.evaluate(`Promise.all([import('/js/data/repo.js'), import('/js/core/parent.js'), import('/js/core/qr-payload.js'), import('/js/ui/qr.js'), import('/js/core/social.js')]).then(async ([r, p, q, ui, so]) => {
      const recs = await r.listAttendance();
      const list = (await r.listStudents()).filter((x) => recs.some((y) => y.studentId === x.id)).slice(0, 2);
      list.push({ id: 'ZZ23CD', name: 'طالب لم تُنشر صفحته' });
      const site = new URL('.', location.href).href;
      const mosque = (await r.getSettings()).mosqueName;
      // since 1.11 the printed back carries the group's mosque secret (the logo): the same helper the app uses
      const logo = await (await import('/js/core/mosque-logo.js')).mosqueLinkOf(await r.getSyncState());
      list.push({ id: 'BACK', name: mosque, text: so.mosquePageHref(site, mosque, ${JSON.stringify(BACK_LINKS)}, '966', logo) });
      list.push({ id: 'BACK0', name: mosque, text: so.mosquePageHref(site, mosque, null) });
      const out = [];
      for (const s of list) {
        const img = new Image();
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(ui.qrSvg(s.text || q.encodeStudentQr(s), 6));
        await img.decode();
        const c = document.createElement('canvas'); c.width = 900; c.height = 700;
        const x = c.getContext('2d'); x.fillStyle = '#9aa0a6'; x.fillRect(0, 0, 900, 700);
        x.fillStyle = '#fff'; x.fillRect(120, 140, 640, 420); x.drawImage(img, 160, 180, 340, 340);
        out.push({ id: s.id, name: s.name, text: s.text || '', pid: (await p.cardParentIds(s.id, s.name)).pid, png: c.toDataURL('image/png').split(',')[1] });
      }
      return out;
    })`);
    const photos = kids.map((k, i) => { const f = join(dir, `card-photo-${i + 1}.png`); writeFileSync(f, Buffer.from(k.png, 'base64')); return f; });
    const got = await Promise.all(kids.slice(0, 2).map((k) => fetch(`${server.url}/v1/parent/${k.pid}`).then((r) => r.status).catch(() => 0)));
    if (!check('parent: a main phone creates the group, syncs and publishes the snapshots (pids from the card text)', aMain && got.every((g) => g === 200), `main=${aMain} GET=${got}`)) return;

    const auditOf = async (b, tag, expr = AUDIT) => {
      const p = a11yProblems(await b.evaluate(A11Y_AUDIT));
      check(`a11y ${tag}`, !p.length, p.join('; '));
      const a = await b.evaluate(expr);
      check(`${tag}: no overflow and no Latin digits`, a.overflow <= 1 && !a.latin.length, `overflow ${a.overflow} ${(a.offscreen || []).join(', ')}; ${JSON.stringify(a.latin.slice(0, 5))}`);
      if (a.clipped.length) warn(`${tag}: clipped text ${JSON.stringify(a.clipped.slice(0, 4))}`);
    };

    // ---- Settings → «المزامنة» → «بوابة الأهل»: the card and the QR dialog, at every width, light and dark ----
    const PORTAL = `${base}parent/#s=${encodeURIComponent(server.url)}`;
    const sdir = join(dir, 'settings');
    mkdirSync(sdir, { recursive: true });
    await A.waitFor(`!document.querySelector('#toasts .toast')`, 8000); // «تم إنشاء مزامنة المسجد» fades out
    for (const conf of PARENT_CONFS) {
      await A.viewport(conf.w, conf.h, { dark: conf.dark });
      await A.hash('#/today');
      await A.hash('#/settings?tab=sync');
      const card = await A.waitFor(`!!document.querySelector('[data-portal-card]')`, 5000) && await A.evaluate(`(() => { const c = document.querySelector('[data-portal-card]');
        return { title: c.querySelector('.card-title').textContent, line: c.querySelector('.portal-line').textContent, link: c.querySelector('[data-portal-link]').textContent,
          buttons: [...c.querySelectorAll('button')].map((b) => b.textContent.trim()), warn: c.querySelector('[data-portal-refused]').hidden }; })()`);
      check(`parent settings ${conf.name}: «بوابة الأهل» with the line, the link (#s= for this server) and «مشاركة الرابط» «نسخ الرابط» «عرض الرمز»`,
        card && card.title === 'بوابة الأهل' && card.line === 'يمسح وليّ الأمر بطاقة ابنه من البوابة فيرى حضوره، ومن يحمل البطاقة يرى حضور الطالب'
          && card.link === PORTAL && JSON.stringify(card.buttons) === JSON.stringify(['مشاركة الرابط', 'نسخ الرابط', 'عرض الرمز']) && card.warn, JSON.stringify(card));
      await A.evaluate(`document.querySelector('[data-portal-card]').scrollIntoView({ block: 'center' }), true`);
      await sleep(200);
      await A.screenshot(join(sdir, `${conf.name}-portal-card.png`));
      await auditOf(A, `parent settings ${conf.name} portal card`);
      await A.click('[data-portal-card] [data-act="portal-qr"]');
      await A.waitFor(`!!document.querySelector('.modal [data-portal-qr] svg') && document.getAnimations().filter((a) => a.effect?.target?.closest?.('.modal-overlay')).every((a) => a.playState === 'finished')`, 5000);
      await sleep(200);
      await A.screenshot(join(sdir, `${conf.name}-portal-qr.png`));
      await auditOf(A, `parent settings ${conf.name} QR dialog`);
      const qrBox = await A.evaluate(`(() => { const r = document.querySelector('.modal [data-portal-qr]').getBoundingClientRect(); return { w: r.width, inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight }; })()`);
      check(`parent settings ${conf.name}: the QR dialog shows a large QR, whole on screen`, qrBox.inView && qrBox.w >= Math.min(240, conf.w * 0.6), JSON.stringify(qrBox));
      if (conf.name === '390-light') {
        const clip = await A.evaluate(`(() => { const r = document.querySelector('.modal [data-portal-qr]').getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; })()`);
        const shot = await A.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 2 } });
        const read = tools.decodeQr(tools.decodePng(Buffer.from(shot.data, 'base64')));
        check('parent settings: the on-screen QR decodes to the portal link', read?.data === PORTAL, read?.data || 'no QR read');
      }
      await A.click('.modal [data-action="close"]');
      check(`parent settings ${conf.name}: «إغلاق» closes the QR dialog`, await A.waitFor(`!document.querySelector('.modal-overlay')`, 3000));
    }

    // ---- the card back: the mosque brand, the mosque page's one QR (with the mosque secret), the contact bar ----
    const cdir = join(dir, 'cards');
    mkdirSync(cdir, { recursive: true });
    await A.evaluate(saveSettingsJs({ socialLinks: BACK_LINKS, countryCode: '966', cardBack: true, cardBackMosque: true, cardLayout: 'std-p' }));
    const LINK = kids[3].text;
    // Settings → «الصور والبطاقات»: the switch «رمز صفحة المسجد على ظهر البطاقة» and «فتح الصفحة»
    for (const conf of PARENT_CONFS.filter((c) => ['320-light', '360-light', '360-dark', '1280-light'].includes(c.name))) {
      await A.viewport(conf.w, conf.h, { dark: conf.dark });
      await A.hash('#/today');
      await A.hash('#/settings?tab=cards');
      const sw = await A.waitFor(`!!document.querySelector('[data-field="card-back-mosque"]')`, 5000) && await A.evaluate(`(() => {
        const row = document.querySelector('[data-field="card-back-mosque"]'); const open = document.querySelector('[data-act="open-mosque-page"]');
        row.scrollIntoView({ block: 'center' });
        return { label: row.querySelector('.setting-row-label').textContent, on: row.querySelector('input[role="switch"]').checked,
          open: open?.textContent, href: open?.href, select: !!document.querySelector('[data-field="card-back-link"]') }; })()`);
      check(`parent settings ${conf.name}: «رمز صفحة المسجد على ظهر البطاقة» on, «فتح الصفحة» opens the printed page; the 1.9 select is gone`,
        sw && sw.label === 'رمز صفحة المسجد على ظهر البطاقة' && sw.on && sw.open === 'فتح الصفحة' && sw.href === LINK && !sw.select, JSON.stringify(sw));
      await sleep(200);
      await A.screenshot(join(sdir, `${conf.name}-mosque-switch.png`));
      await auditOf(A, `parent settings ${conf.name} mosque page switch`);
    }
    for (const conf of PARENT_CONFS.filter((c) => ['360-light', '360-dark', '1280-light'].includes(c.name))) {
      await A.viewport(conf.w, conf.h, { dark: conf.dark });
      await A.hash('#/students');
      await A.hash('#/cards');
      await cardsReady(A);
      await openCardsOptions(A);
      const v = await A.evaluate(`(() => { const all = [...document.querySelectorAll('#view .card-sheet.is-back .qr-back')];
        const fronts = document.querySelectorAll('#view .card-sheet:not(.is-back) .qr-card').length;
        return { n: all.length, fronts, oneQr: all.every((c) => c.querySelectorAll('.back-qr svg').length === 1),
          label: all.every((c) => c.querySelector('.back-label')?.textContent === 'صفحة المسجد'),
          line: !all.some((c) => c.querySelector('.back-portal-line')), ids: all.filter((c) => c.dataset.id).length,
          parentOption: !!document.querySelector('[data-card-parent]'),
          hint: document.querySelector('[data-card-back]')?.closest('label')?.textContent || '' }; })()`);
      // the 1.5 back since 1.10.4: one QR «صفحة المسجد» (the portal is reached from that page), no portal line
      check(`parent cards ${conf.name}: one shared back behind every card: one QR («صفحة المسجد»), no portal line; no parent QR option`,
        v.n === v.fronts && v.n > 0 && v.oneQr && v.label && v.line && !v.ids && !v.parentOption && v.hint.includes('صفحة المسجد'), JSON.stringify(v));
      await A.screenshot(join(cdir, `${conf.name}-cards-options.png`));
      await auditOf(A, `parent cards ${conf.name} options`);
      await A.evaluate(`document.querySelector('#view .is-back-frame').scrollIntoView({ block: 'start' }), scrollBy(0, -80), true`);
      await sleep(250);
      await A.screenshot(join(cdir, `${conf.name}-cards-back.png`));
      await A.evaluate(`document.querySelector('#view .sheet-frame:not(.is-back-frame)').scrollIntoView({ block: 'start' }), scrollBy(0, -80), true`);
      await sleep(250);
      await A.screenshot(join(cdir, `${conf.name}-cards-front.png`));
      await auditOf(A, `parent cards ${conf.name} sheets`);
    }
    // The back's QR, read from a 3× screenshot, is the mosque page.
    await A.viewport(820, 1300, { scale: 3 });
    await sleep(300);
    const clip = await A.evaluate(`(() => { const q = document.querySelector('#view .card-sheet.is-back .qr-back .back-qr');
      q.scrollIntoView({ block: 'center' }); const r = q.getBoundingClientRect(); const m = 8;
      return { x: r.left + scrollX - m, y: r.top + scrollY - m, width: r.width + 2 * m, height: r.height + 2 * m }; })()`);
    await sleep(250);
    const shot = await A.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 3 } });
    writeFileSync(join(cdir, 'back-qr.png'), Buffer.from(shot.data, 'base64'));
    const read = tools.decodeQr(tools.decodePng(Buffer.from(shot.data, 'base64')));
    check('parent cards: the back QR decodes to the mosque page (mosque/#…, every link)', read?.data === LINK && LINK.startsWith(`${base}mosque/#`), `${read?.data || 'no QR read'} want ${LINK}`);
    // a zoomed back (one card's back, the preview at 3×) for review
    const backClip = await A.evaluate(`(() => { const q = document.querySelector('#view .card-sheet.is-back .qr-back');
      q.scrollIntoView({ block: 'center' }); const r = q.getBoundingClientRect(); const m = 6;
      return { x: r.left + scrollX - m, y: r.top + scrollY - m, width: r.width + 2 * m, height: r.height + 2 * m }; })()`);
    await sleep(200);
    writeFileSync(join(cdir, 'back-zoom.png'), Buffer.from((await A.send('Page.captureScreenshot', { format: 'png', clip: { ...backClip, scale: 3 } })).data, 'base64'));
    await A.viewport(390, 844);
    const aErrs = A.errors.filter((e) => !/net::ERR_|Failed to fetch|NetworkError/.test(e || ''));
    check('parent (supervisor): no page JS errors', !aErrs.length, aErrs.slice(0, 3).join(' | '));

    // ---- the portal (parent/): empty, add, child, home with 2 children, confirm, no data, offline ----
    P = await launch();
    await P.send('Network.enable');
    const pdir = join(dir, 'portal');
    mkdirSync(pdir, { recursive: true });
    const STATE = (s) => `document.getElementById('app')?.dataset.state === ${JSON.stringify(s)}`;
    const shotP = async (conf, what, full = true) => {
      await P.evaluate('document.fonts.ready.then(() => true)');
      await sleep(250);
      await P.screenshot(join(pdir, `${conf.name}-${what}.png`), { full });
      await auditOf(P, `parent portal ${conf.name} ${what}`, PORTAL_AUDIT);
    };
    const addPhoto = async (i) => {
      await P.click('[data-act="add"]');
      await P.waitFor(`!!document.querySelector('[data-photo-input]')`, 10000);
      const { root } = await P.send('DOM.getDocument', { depth: 0 });
      const { nodeId } = await P.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-photo-input]' });
      await P.send('DOM.setFileInputFiles', { nodeId, files: [photos[i]] });
    };
    const backHome = async () => { await P.click('[data-act="back"]'); return P.waitFor(`document.getElementById('app')?.dataset.screen === 'home' && !!document.querySelector('.pp-kids, .pp-empty-text')`, 8000); };
    for (const conf of PARENT_CONFS) {
      await P.viewport(conf.w, conf.h, { dark: conf.dark });
      await P.goto('about:blank');
      await P.goto(PORTAL);
      await P.evaluate(`localStorage.clear(), sessionStorage.clear(), true`);
      await P.goto('about:blank');
      await P.goto(PORTAL);
      check(`parent portal ${conf.name}: empty — «امسح بطاقة ابنك…» and «إضافة ابن»`, await P.waitFor(STATE('empty'), 15000)
        && await P.evaluate(`document.documentElement.dataset.theme === ${JSON.stringify(conf.dark ? 'dark' : 'light')} && !!document.querySelector('[data-act="add"]')`));
      await shotP(conf, 'empty');
      // add: the live camera (Chromium's fake device) and «اختيار صورة للبطاقة»
      await P.click('[data-act="add"]');
      check(`parent portal ${conf.name}: add — the camera and «اختيار صورة للبطاقة»`, await P.waitFor(`!!document.querySelector('[data-photo-input]') && !!document.querySelector('.scan-stage.is-live, [data-camera-error]')`, 10000));
      await sleep(600);
      await shotP(conf, 'add', false);
      await P.click('[data-act="back"]');
      await P.waitFor(STATE('empty'), 5000);
      // the first child from a photo of the card: the confirmation with every detail, then the child page
      await addPhoto(0);
      const conf1 = await P.waitFor(`${STATE('snapshot')} && !!document.querySelector('[data-confirm-card]') && document.querySelector('.pp-name')?.textContent === ${JSON.stringify(kids[0].name)}`, 20000)
        && await P.evaluate(`(() => { const b = document.querySelector('[data-confirm-card]'); const f = (k) => b.querySelector('[data-fact="' + k + '"] dd')?.textContent || '';
          return { avatar: !!b.querySelector('.pp-avatar'), photo: !!b.querySelector('img.pp-avatar'), halaqa: f('halaqa'), mosque: f('mosque'), month: f('month'), updated: f('updated'),
            buttons: [...b.querySelectorAll('button')].map((x) => x.textContent) }; })()`);
      check(`parent portal ${conf.name}: a photo of the card adds the child and shows every detail to confirm (avatar, name, halaqa, mosque, month, last update)`,
        conf1 && conf1.avatar && conf1.halaqa && conf1.mosque && / من /.test(conf1.month) && conf1.updated && JSON.stringify(conf1.buttons) === JSON.stringify(['نعم، هذا ابني', 'ليس ابني']), JSON.stringify(conf1));
      await shotP(conf, 'added');
      await P.click('[data-act="confirm"]');
      check(`parent portal ${conf.name}: «نعم، هذا ابني» opens the attendance`, await P.waitFor(`${STATE('snapshot')} && !document.querySelector('[data-confirm-card]') && !!document.querySelector('.pp-child .pp-avatar') && document.querySelector('.pp-name')?.textContent === ${JSON.stringify(kids[0].name)}`, 10000)
        && await P.evaluate(`document.querySelectorAll('.pp-cal .cal-day.is-present, .pp-cal .cal-day.is-absent').length > 0 && (document.querySelector('.pp-updated')?.textContent || '').startsWith('آخر تحديث')`));
      await shotP(conf, 'child');
      // home with two children
      await backHome();
      await addPhoto(1);
      await P.waitFor(`${STATE('snapshot')} && document.querySelector('.pp-name')?.textContent === ${JSON.stringify(kids[1].name)}`, 20000);
      await backHome();
      const home = await P.waitFor(`document.querySelectorAll('.pp-kid').length === 2 && [...document.querySelectorAll('.pp-kid-updated')].length === 2`, 10000);
      check(`parent portal ${conf.name}: home lists both children with their avatar, month and «آخر تحديث»`, home
        && await P.evaluate(`JSON.stringify([...document.querySelectorAll('.pp-kid-name')].map((e) => e.textContent)) === ${JSON.stringify(JSON.stringify(kids.slice(0, 2).map((k) => k.name)))}
          && document.querySelectorAll('.pp-kid .pp-avatar').length === 2`));
      await shotP(conf, 'home');
      // the removal confirmation (cancelled)
      await P.click('.pp-kid');
      await P.waitFor(STATE('snapshot'), 10000);
      await P.click('[data-act="remove"]');
      check(`parent portal ${conf.name}: «إزالة» asks first`, await P.waitFor(`!!document.querySelector('[data-act="confirm-remove"]')`, 5000));
      await sleep(300);
      await shotP(conf, 'confirm', false);
      await P.click('[data-act="cancel"]');
      await P.waitFor(`!document.querySelector('[data-act="confirm-remove"]')`, 3000);
      // a card with nothing published: saved, «لم تُنشر بيانات بعد…»
      await backHome();
      await addPhoto(2);
      check(`parent portal ${conf.name}: a card with no data yet is saved and says «لم تُنشر بيانات بعد…»`, await P.waitFor(`!!document.querySelector('.pp-state[data-state="no-data"]')`, 20000)
        && await P.evaluate(`document.querySelector('.pp-state-text').textContent === 'لم تُنشر بيانات بعد — يظهر الحضور بعد أول مزامنة للمشرفين'`));
      await shotP(conf, 'no-data');
      // offline: the server cannot be reached — the cached child still shows; the child with nothing cached offers a retry
      await P.send('Network.setBlockedURLs', { urls: ['*/v1/parent/*'] });
      await backHome();
      await P.click(`.pp-kid[data-pid="${kids[0].pid}"]`);
      check(`parent portal ${conf.name}: offline, the cached child is shown with «آخر تحديث»`, await P.waitFor(`${STATE('cached')} && document.querySelector('.pp-name')?.textContent === ${JSON.stringify(kids[0].name)}
        && (document.querySelector('.pp-updated')?.textContent || '').startsWith('آخر تحديث')`, 15000));
      await shotP(conf, 'offline-cached');
      await backHome();
      await P.click(`.pp-kid[data-pid="${kids[2].pid}"]`);
      check(`parent portal ${conf.name}: offline with nothing cached offers «إعادة المحاولة»`, await P.waitFor(`!!document.querySelector('.pp-state[data-state="offline"]')`, 15000)
        && await P.evaluate(`[...document.querySelectorAll('.pp-state button')].some((x) => x.textContent === 'إعادة المحاولة')`));
      await shotP(conf, 'offline');
      await P.send('Network.setBlockedURLs', { urls: [] });
      // a card BACK scanned in the portal: the mosque page right there (every link a button), nothing added
      await backHome();
      await addPhoto(3);
      const mq = await P.waitFor(`document.getElementById('app')?.dataset.screen === 'mosque' && ${STATE('links')}`, 20000) && await P.evaluate(`({
        name: document.querySelector('h1.mq-name')?.textContent, labels: [...document.querySelectorAll('a.mq-link .mq-link-label')].map((e) => e.textContent),
        qr: document.querySelectorAll('.qr-code').length, kids: JSON.parse(localStorage.getItem('fajr-portal:children') || '[]').length })`);
      check(`parent portal ${conf.name}: a scanned card back shows the mosque page with its four links as buttons, no QR, no child added`,
        mq && mq.name === (kids[3].name || 'مسجد') && JSON.stringify(mq.labels) === JSON.stringify(['مجموعة واتساب', 'تيليجرام', 'فيسبوك', 'تواصل واتساب']) && !mq.qr && mq.kids === 3, JSON.stringify(mq));
      await shotP(conf, 'mosque');
      await backHome();
      check(`parent portal ${conf.name}: «رجوع» goes home, where «مسجدكم» reopens it`, await P.waitFor(`document.querySelector('.pp-mosques-title')?.textContent === 'مسجدكم' && !!document.querySelector('.pp-mosque-btn')`, 5000));
      await shotP(conf, 'home-mosques');
      await addPhoto(4);
      check(`parent portal ${conf.name}: a back with no links shows only the mosque`, await P.waitFor(`${STATE('info')} && document.querySelectorAll('a.mq-link').length === 0 && !!document.querySelector('[data-mosque-empty]')`, 20000));
      await shotP(conf, 'mosque-info');
      // the standalone page the QR opens (mosque/): full and no links
      for (const [what, k] of [['page-full', 3], ['page-info', 4]]) {
        await P.goto('about:blank');
        await P.goto(kids[k].text);
        check(`parent mosque page ${conf.name} ${what}: the name, the logo and ${k === 3 ? 'four link buttons' : 'no links'}`, await P.waitFor(`${STATE(k === 3 ? 'links' : 'info')}
          && document.querySelector('h1.mq-name')?.textContent === ${JSON.stringify(kids[k].name || 'مسجد')} && document.querySelectorAll('a.mq-link').length === ${k === 3 ? 4 : 0}`, 10000));
        await shotP(conf, `mosque-${what}`);
      }
    }
    const errs = P.errors.filter((e) => !/net::ERR_|Failed to fetch|NetworkError|Failed to load resource|404/.test(e || ''));
    check('parent portal: no page JS errors', !errs.length, errs.slice(0, 3).join(' | '));
  } catch (err) {
    check('parent: completed without exception', false, String(err?.stack || err));
    await P?.screenshot(join(dir, 'zz-failure-portal.png')).catch(() => {});
    await A?.screenshot(join(dir, 'zz-failure-main.png')).catch(() => {});
  } finally {
    for (const b of [A, P]) { try { await b?.close(); } catch {} }
    try { server?.stop(); } catch {}
  }
  console.log(`parent: screenshots in ${dir}`);
}

// ---------------------------------------------------------------- main -------------------------------------
console.log(`verify-ui: ${base} → ${outDir}`);
try {
  if (only.has('sweep')) await phaseSweep();
  if (only.has('flows')) await phaseFlows();
  if (only.has('qr')) await phaseQr();
  if (only.has('logo')) await phaseLogo();
  if (only.has('wa')) await phaseWa();
  if (only.has('a11y')) await phaseA11y();
  if (only.has('setup')) await phaseSetup();
  if (only.has('matrix')) await phaseMatrix();
  if (only.has('backdate')) await phaseBackdate();
  if (only.has('pages')) await phasePages();
  if (only.has('import')) await phaseImport();
  if (only.has('tools')) await phaseTools();
  if (only.has('roles')) await phaseRoles();
  if (only.has('parent')) await phaseParent();
} catch (err) {
  check('verify-ui completed without exception', false, String(err?.stack || err));
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed, ${warnings.length} warnings. Output: ${outDir}`);
if (failed.length) console.log('FAILED:\n- ' + failed.map((f) => `${f.name}${f.detail ? ' — ' + f.detail : ''}`).join('\n- '));
console.log(failed.length ? 'VERIFY:FAIL' : 'VERIFY:PASS');
process.exit(failed.length ? 1 : 0);
