// Marketing screenshots of «رجال الفجر» with demo data, in light and dark, as a phone (390×844 CSS px, DPR 3)
// and the honor board on a laptop (1440×900, DPR 2).
//
//   node marketing/tools/shots.mjs [--base http://127.0.0.1:8790/] [--root <checkout>] [--only a,b] [--cdp-port 9790]
//                                  [--clock 05:41|real] [--date auto|real|YYYY-MM-DD] [--sync]
//
// --clock: the app pages believe it is that time today (default 05:41, after the demo data's dawn scans), so live
// scans show a dawn time. --date: the app's «today» (default auto: late enough in the Hijri month for full month
// boards; see lib/browser.mjs demoDay).
// Output: marketing/assets/screens/{name}-{light|dark}.png, plus cards-sheet-front.png / cards-sheet-back.png (the
// A4 sheets alone, print-preview resolution). If nothing answers at --base (a local URL), a static server for --root
// (default: this checkout) is started on that port for the run and stopped afterwards. Chromium runs headless with
// a fresh profile on --cdp-port (one browser at a time) and is closed at the end. Demo data comes from the app's own
// `?seed=1` (localhost only). Nothing is sent to the internet: the fake sync group (on the default sync server) and
// the portal's snapshots are answered inside the browser (CDP Fetch interception, lib/portal.mjs). The app shows the
// portal's public link (https://abdalrahman-alhamod.github.io/fajr-men/parent/) in Settings and on the card back.
//
// Every target that the served version of the app does not have is skipped with a note, so the same command works
// on v1.5 and on the daily-first UX (1.7/1.8). Targets (names for --only):
//   scan                 a real scan through a fake camera (lib/camera.mjs: the app's own card in front of it; the
//                        app decodes it itself → the green «تم تسجيل حضور …» banner). The scan view is always dark,
//                        so scan-light = scan-dark.
//   today, today-more    daily report; the same scrolled to the «المزيد» row (1.7+)
//   honor-participants, honor-top, student (Hijri calendar), cards, share (WhatsApp «مشاركة» dialog),
//   import (Excel preview of a generated demo xlsx), students-tools (the «أدوات» menu open, 1.8+)
//   cards-new            cards with «الجديدة منذ آخر طباعة (n)» and «خيارات الطباعة» folded (1.8+)
//   cards-sheets         the A4 front and back sheets (standard badge); with a (fake) sync group, so from 1.10 the
//                        back's one QR is the mosque page (with the mosque secret from 1.11), opening the public site
//   honor-40             «الشرف» → «الأكثر حضوراً» on «٤٠ يوماً» from a start date 11 days ago («اليوم ١٢ من ٤٠», 1.11+)
//   mosque-page          «صفحة المسجد» (mosque/, 1.10+) as the card back's QR opens it, with the demo mosque's logo
//                        (1.11+: answered as the supervisors' devices publish it; before, the app icon)
//   setup                «تجهيز البرنامج»: setup-empty / setup-half / setup-done (1.7+)
//   scanner              a «ماسح» phone (fake sync state, role scanner): scanner-today, with the 3-tab nav (1.7+)
//   portal, parent       «بوابة الأهل» (parent/, 1.9+): `portal` the home with two saved children (this month at a
//                        glance), `parent` one child's page (two months, calendar, honor board)
//   settings-portal      Settings → «المزامنة» → the «بوابة الأهل» card with the live link (1.9+)
//   desktop-honor        1440×900
//   sync-scanner         «إضافة جهاز» with «ماسح» chosen; only with --sync (starts the checkout's local dev sync
//                        server, tests/server/dev-server.mjs, on a free local port)
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { options, ensureServer, launch, fakeClock, demoDay, sleep, injectCss, CLEAN_CSS, MKT } from './lib/browser.mjs';
import { ABSENT_TODAY_JS, CARD_PNG_JS, buildCameraFeed, writeB64 } from './lib/camera.mjs';
import { liveLinks, SYNC_STATE_JS, KIDS_JS, SAVE_KIDS_JS } from './lib/portal.mjs';
import { DEMO_LOGO_JS, MOSQUE_PAGE_JS } from './lib/demo-mosque.mjs';

const opt = options();
// Chromium in Arabic (--lang in session(), LANGUAGE for the browsers this script starts): the date fields show the day
// as on an Arabic phone (yyyy/mm/dd, right to left), not the US mm/dd/yyyy.
process.env.LANGUAGE = 'ar';
const OUT = join(MKT, 'assets', 'screens');
mkdirSync(OUT, { recursive: true });
const TMP = mkdtempSync(join(tmpdir(), 'fajr-shots-'));
const want = (name) => !opt.only || opt.only.has(name);

// Demo identity shown on boards and cards (made up; no real mosque). Every seeded session also gets the demo mosque
// logo (lib/demo-mosque.mjs), so the cards show a mosque logo beside the photo, as a real mosque's would.
const DEMO_SETTINGS = {
  mosqueName: 'مسجد النور',
  lastBackupAt: Date.now(), // no «لم تُحفظ أي نسخة احتياطية بعد» nudge on the shots
  countryCode: '963',
  socialLinks: { whatsapp: 'chat.whatsapp.com/DemoGroup', telegram: 'fajr_men', facebook: '', phone: '0944123456' },
};
const saveSettings = (patch) => `import('/js/data/repo.js').then((m) => m.saveSettings(${JSON.stringify(patch)})).then(() => true)`;
// A sync group on the default sync server that only exists in this browser: its requests are answered inside the
// browser (lib/portal.mjs: the portal's snapshots; everything else fails as offline), never sent.
let SERVER = null; // the default sync server, set by session()
const syncState = (role) => SYNC_STATE_JS(role, SERVER);

const PHONE = { w: 390, h: 844, scale: 3 };
const THEMES = [['light', false], ['dark', true]];
const done = [];
const skipped = [];
const skip = (what, why) => { skipped.push(`${what}: ${why}`); console.log('  –', what, '—', why); };

const reload = async (b) => {
  await b.send('Page.reload', {});
  await b.waitFor(`document.readyState === 'complete'`, 30000);
  await b.settled();
};
/** A fresh browser on the app: demo data (unless seed=false), the demo settings, optional extra setup, reloaded. */
async function session({ seed = true, hash = '#/today', prep = null, flags = [], w = PHONE.w, h = PHONE.h, scale = PHONE.scale, mobile } = {}) {
  const b = await launch({ chrome: opt.chrome, port: opt.cdpPort, flags: ['--lang=ar', ...flags] });
  try {
    const live = await liveLinks(b, opt.root);
    SERVER = live.server;
    b.serve = live.serve;
    await fakeClock(b, opt.clock, demoDay(opt.date));
    await b.viewport(w, h, { scale, mobile });
    await b.goto(opt.base + (seed ? '?seed=1' : '') + hash);
    await b.settled();
    if (seed) { await b.evaluate(saveSettings(DEMO_SETTINGS)); await b.evaluate(DEMO_LOGO_JS); }
    if (prep) await prep(b);
    await reload(b); // the backup nudge, the brand and a sync role are read at boot
    await injectCss(b, CLEAN_CSS);
    return b;
  } catch (err) { await b.close(); throw err; }
}

async function scrollTo(b, selector, offset = 72) {
  await b.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false;
    scrollTo(0, Math.max(0, el.getBoundingClientRect().top + scrollY - ${offset})); return true; })()`);
  await sleep(350);
}
const top = (b) => b.evaluate('scrollTo(0, 0), document.activeElement?.blur(), true').then(() => sleep(250));
const bottom = (b) => b.evaluate('scrollTo(0, document.documentElement.scrollHeight), document.activeElement?.blur(), true').then(() => sleep(350));
/** CSS selector-free lookup: the first element in #view matching `sel` whose text contains `text`. */
const byText = (sel, text) => `[...document.querySelectorAll('#view ${sel}')].find((e) => e.textContent.includes(${JSON.stringify(text)}))`;
const hasRoute = (b, path) => b.evaluate(`import('/js/routes.js').then((m) => m.ROUTES.some((r) => r.path === ${JSON.stringify(path)}))`);
const cardsReady = async (b) => {
  await b.waitFor(`!!document.querySelector('#view .cards-toolbar, #view .card-sheets') && !document.querySelector('#view .card-sheets[aria-busy="true"]')`, 60000);
  await b.evaluate('document.fonts.ready.then(() => true)');
  await sleep(400);
};

async function shot(b, name, theme) {
  await injectCss(b, CLEAN_CSS);
  await b.screenshot(join(OUT, `${name}-${theme}.png`));
  done.push(`${name}-${theme}`);
  console.log('  ✓', `${name}-${theme}.png`);
}
/** Run `fn(b, theme)` then shoot, for both themes; a thrown Skip message skips the target. */
async function bothThemes(b, name, fn, { w = PHONE.w, h = PHONE.h, scale = PHONE.scale, mobile } = {}) {
  for (const [theme, dark] of THEMES) {
    await b.viewport(w, h, { dark, scale, mobile });
    const r = await fn(b, theme);
    if (r === false) return false;
    await shot(b, name, theme);
  }
  return true;
}

// ---------------------------------------------------------------- the main phone session --------------------
const PHONE_SCREENS = {
  async today(b) { await b.hash('#/students'); await b.hash('#/today'); await top(b); },
  async 'today-more'(b) {
    await b.hash('#/students'); await b.hash('#/today');
    if (!await b.evaluate(`!!${byText('a, button, nav, div', 'المزيد')}`)) throw new Skip('no «المزيد» row on اليوم in this version');
    await bottom(b);
  },
  async 'honor-participants'(b) { await b.hash('#/honor?tab=participants'); await sleep(500); await scrollTo(b, '#view .board', 150); },
  async 'honor-top'(b) { await b.hash('#/honor?tab=top'); await sleep(500); await scrollTo(b, '#view .board', 150); },
  async student(b) { await b.hash('#/student/FAJR22'); await scrollTo(b, '#view .calendar-card', 80); },
  async cards(b) { await b.hash('#/cards'); await cardsReady(b); await scrollTo(b, '#view .sheet-frame', 76); },
  async 'students-tools'(b) {
    await b.hash('#/today'); await b.hash('#/students');
    const ok = await b.evaluate(`(() => { const d = [...document.querySelectorAll('#view details')].find((e) => e.querySelector('summary')?.textContent.includes('أدوات'));
      if (!d) return false; d.open = true; d.dispatchEvent(new Event('toggle')); return true; })()`);
    if (!ok) throw new Skip('no «أدوات» menu on الطلاب in this version');
    await sleep(300); await top(b);
  },
  async share(b) {
    await b.hash('#/students'); await b.hash('#/today'); await top(b);
    await b.click('#view [data-action="wa-share"]');
    const ok = await b.waitFor(`!!document.querySelector('.modal-overlay:not(.is-leaving) .modal [data-share-pages] [data-action="send-images"]:not([disabled])')`, 60000);
    if (!ok) throw new Error('share dialog did not get ready');
    await sleep(700);
  },
  async import(b) {
    await b.hash('#/today'); await b.hash('#/students/import');
    const file = join(TMP, 'طلاب-تجريبي.xlsx');
    writeB64(file, await b.evaluate(IMPORT_SHEET_JS));
    await b.setFile('#view input[data-import-file]', file);
    if (!await b.waitFor(`!!document.querySelector('#view [data-import-summary]')`, 10000)) throw new Error('no import preview');
    await sleep(300);
    await scrollTo(b, '#view [data-import-summary]', 300);
  },
};
class Skip extends Error {}

// Demo import file: made-up names; one is already in the demo data (shows «موجود مسبقاً»).
const IMPORT_SHEET_JS = `(async () => {
  if (!globalThis.XLSX) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/vendor/xlsx.mini.min.js'; s.onload = res; s.onerror = rej; document.head.append(s); });
  const X = globalThis.XLSX;
  const ws = X.utils.aoa_to_sheet([
    ['الاسم', 'الحلقة', 'هاتف ولي الأمر', 'تاريخ الميلاد'],
    ['عبدالإله سامي النفيعي', 'حلقة أبي بكر الصديق', '0501234567', '2013-04-20'],
    ['ماجد فواز الحربي', 'حلقة عمر بن الخطاب', '0507654321', ''],
    ['طلال نايف الشهراني', 'حلقة عثمان بن عفان', '', '2012-02-14'],
    ['أحمد خالد الزهراني', 'حلقة عمر بن الخطاب', '', ''],
    ['صهيب مازن الجابري', '', '', ''],
  ]);
  const wb = X.utils.book_new();
  X.utils.book_append_sheet(wb, ws, 'الطلاب');
  const bytes = new Uint8Array(X.write(wb, { type: 'array', bookType: 'xlsx' }));
  let bin = ''; for (const c of bytes) bin += String.fromCharCode(c);
  return btoa(bin);
})()`;

async function phoneScreens() {
  const names = Object.keys(PHONE_SCREENS).filter(want);
  if (!names.length) return;
  const b = await session();
  try {
    for (const [theme, dark] of THEMES) {
      await b.viewport(PHONE.w, PHONE.h, { dark, scale: PHONE.scale });
      for (const name of names) {
        if (skipped.some((s) => s.startsWith(name + ':'))) continue;
        try {
          await PHONE_SCREENS[name](b);
          await shot(b, name, theme);
        } catch (err) {
          if (err instanceof Skip) skip(name, err.message);
          else skip(`${name}-${theme}`, err.message);
        }
        await b.hash('#/students'); // a hash change closes any open dialog
      }
    }
  } finally { await b.close(); }
}

// ---------------------------------------------------------------- cards ---------------------------------------
/** The A4 sheets alone (front and back) at 820 px wide, DPR 2; a fake sync group, so the back's mosque page QR carries
 * the mosque secret (1.11+) as a supervisor's phone prints it. */
async function cardSheets() {
  if (!want('cards-sheets')) return;
  const b = await session({ w: 820, h: 1300, scale: 2, mobile: false,
    prep: async (b) => { await b.evaluate(syncState('main')); await b.evaluate(saveSettings({ cardBack: true, cardBackMosque: true, cardLayout: 'std-p' })); } });
  try {
    await b.hash('#/cards');
    await cardsReady(b);
    // 1.8 folds the options into «خيارات الطباعة»; the sheets render either way.
    for (const [sel, name] of [['#view .sheet-frame:not(.is-back-frame) .card-sheet', 'cards-sheet-front'], ['#view .is-back-frame .card-sheet', 'cards-sheet-back']]) {
      await b.evaluate(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({ block: 'center' }), true`);
      await sleep(300);
      const r = await b.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const x = el.getBoundingClientRect();
        return { x: x.left + scrollX, y: x.top + scrollY, width: x.width, height: x.height }; })()`);
      if (!r) { skip(name, 'no such sheet on the page'); continue; }
      await injectCss(b, CLEAN_CSS);
      await b.screenshot(join(OUT, `${name}.png`), { clip: r });
      done.push(name);
      console.log('  ✓', `${name}.png`);
    }
  } finally { await b.close(); }
}

/** «الجديدة منذ آخر طباعة (n)»: cards printed a minute ago, then three new students. */
async function cardsNew() {
  if (!want('cards-new')) return;
  const b = await session({ prep: async (b) => {
    // «Printed» just after the newest seeded card changed (the seed and the page clock may disagree), then three
    // students added after that print, so exactly they are «الجديدة».
    await b.evaluate(`import('/js/data/repo.js').then(async (m) => {
      const all = await m.listStudents();
      const last = Math.max(0, ...all.map((s) => Math.max(Number(s.createdAt) || 0, Number(s.photoAt) || 0)));
      await m.saveSettings({ cardsPrintedAt: last + 1 });
      for (const name of ['عبدالإله سامي النفيعي', 'ماجد فواز الحربي', 'طلال نايف الشهراني'])
        await m.createStudent({ name, halaqa: 'حلقة أبي بكر الصديق' });
      const now = await m.listStudents();
      return now.filter((s) => s.createdAt > last + 1).length;
    })`);
  } });
  try {
    await bothThemes(b, 'cards-new', async () => {
      await b.hash('#/today'); await b.hash('#/cards'); await cardsReady(b);
      if (!await b.evaluate(`!!${byText('a, button, span, label', 'الجديدة منذ آخر طباعة')}`)) { skip('cards-new', 'no «الجديدة منذ آخر طباعة» chip in this version'); return false; }
      await top(b);
    });
  } finally { await b.close(); }
}

// ---------------------------------------------------------------- setup checklist ------------------------------
async function setupScreens() {
  if (!want('setup')) return;
  // empty: a fresh database (1.7 lands there by itself)
  let b = await session({ seed: false, hash: '#/today' });
  try {
    if (!await hasRoute(b, '/setup')) { skip('setup', 'no #/setup route in this version'); return; }
    await bothThemes(b, 'setup-empty', async () => { await b.hash('#/today'); await b.hash('#/setup'); await top(b); });
  } finally { await b.close(); }
  // half done: mosque name + students; done: + cards printed + photos turned off
  for (const [name, patch] of [['setup-half', {}], ['setup-done', { cardsPrintedAt: Date.now(), photos: false, showPhotos: false }]]) {
    b = await session({ prep: (b) => b.evaluate(saveSettings(patch)) });
    try { await bothThemes(b, name, async () => { await b.hash('#/today'); await b.hash('#/setup'); await top(b); }); } finally { await b.close(); }
  }
}

// ---------------------------------------------------------------- a «ماسح» phone -------------------------------
async function scannerScreens() {
  if (!want('scanner')) return;
  const b = await session({ prep: (b) => b.evaluate(syncState('scanner')) });
  try {
    await b.hash('#/students'); await b.hash('#/today');
    const n = await b.evaluate(`[...document.querySelectorAll('#nav-items .nav-item')].filter((e) => e.offsetParent).length`);
    if (n > 3) { skip('scanner', `the «ماسح» nav has ${n} tabs in this version (3 from 1.7)`); return; }
    await bothThemes(b, 'scanner-today', async () => { await b.hash('#/students'); await b.hash('#/today'); await top(b); });
  } finally { await b.close(); }
}

// ---------------------------------------------------------------- «بوابة الأهل» ---------------------------------
// Two demo children saved in the portal (as if their cards had been scanned), their snapshots built and encrypted in
// the app page with the app's own js/core/parent.js and answered by the browser as the default sync server
// (lib/portal.mjs; the technique of tests/browser/parent.btest.js).
const PORTAL_KIDS = ['FAJR22', 'عمر سعيد الغامدي'];

async function portalScreens() {
  if (!want('portal') && !want('parent')) return;
  const has = await fetch(opt.base + 'parent/').then((r) => r.ok).catch(() => false);
  if (!has) { skip('portal', 'the portal (parent/) is not in this version of the app'); return; }
  const b = await session();
  try {
    const kids = await b.evaluate(KIDS_JS(PORTAL_KIDS));
    if (kids.length < 2) throw new Error('demo students of the portal shots not found');
    b.serve(kids);
    await b.goto(opt.base + 'parent/');
    await b.evaluate(SAVE_KIDS_JS(kids, SERVER));
    const ready = `document.querySelectorAll('.pp-kid .pp-kid-month').length === ${kids.length}`;
    for (const [name, hash, expr] of [['portal', '', ready], ['parent', `#c=${kids[0].pid}`, `document.getElementById('app')?.dataset.state === 'snapshot' && !!document.querySelector('.pp-name')`]]) {
      if (!want(name)) continue;
      for (const [theme, dark] of THEMES) {
        await b.viewport(PHONE.w, PHONE.h, { dark, scale: PHONE.scale });
        await b.goto('about:blank');
        await b.goto(opt.base + 'parent/' + hash);
        if (!await b.waitFor(expr, 15000)) {
          const why = await b.evaluate(`document.body.innerText.trim().slice(0, 120)`).catch(() => '');
          skip(name, `the portal did not show the saved children (${why.replace(/\s+/g, ' ')})`); break;
        }
        await b.evaluate('document.fonts.ready.then(() => true)');
        await sleep(600);
        await shot(b, name, theme);
      }
    }
  } finally { await b.close(); }
}

/** Settings → «المزامنة» → «بوابة الأهل»: the live link and its three buttons. */
async function settingsPortal() {
  if (!want('settings-portal')) return;
  const b = await session({ hash: '#/settings?tab=sync', prep: (b) => b.evaluate(syncState('main')) });
  try {
    await bothThemes(b, 'settings-portal', async () => {
      await b.hash('#/today'); await b.hash('#/settings?tab=sync');
      if (!await b.waitFor(`!!document.querySelector('[data-portal-card]')`, 8000)) { skip('settings-portal', 'no «بوابة الأهل» card in Settings in this version'); return false; }
      await scrollTo(b, '[data-portal-card]', 150);
    });
  } finally { await b.close(); }
}

// ---------------------------------------------------------------- 40 days from a start date (1.11) --------------
/** «الأكثر حضوراً» on «٤٠ يوماً» from a start 11 days ago: «٤٠ يوماً من …» and «اليوم ١٢ من ٤٠». */
async function honor40() {
  if (!want('honor-40')) return;
  const START_JS = `import('/js/core/dates.js').then((d) => { localStorage.setItem('fajr.periodStart.d40', d.addDays(d.todayYmd(), -11)); return true; })`;
  const b = await session({ hash: '#/honor?tab=top', prep: (b) => b.evaluate(START_JS) });
  try {
    await bothThemes(b, 'honor-40', async () => {
      await b.hash('#/today'); await b.hash('#/honor?tab=top'); await sleep(500);
      if (!await b.evaluate(`!!document.querySelector('#view [data-kind="d40"]') && !!document.querySelector('#view [data-period-start]')`)) {
        skip('honor-40', 'no «٤٠ يوماً» with «من تاريخ» on the honor board in this version (1.11+)'); return false;
      }
      await b.click('#view [data-kind="d40"]');
      if (!await b.waitFor(`/من ٤٠/.test(document.querySelector('#view .period-sub')?.textContent || '')`, 5000)) throw new Error('no «اليوم k من ٤٠» under the period');
      await sleep(400);
      await scrollTo(b, '#view .honor-controls', 76);
    });
  } finally { await b.close(); }
}

// ---------------------------------------------------------------- «صفحة المسجد» (1.10) --------------------------
/** The mosque page as the card back's QR opens it; the mosque logo answered as the supervisors' phones publish it. */
async function mosquePage() {
  if (!want('mosque-page')) return;
  const has = await fetch(opt.base + 'mosque/').then((r) => r.ok).catch(() => false);
  if (!has) { skip('mosque-page', 'no mosque/ page in this version of the app (1.10+)'); return; }
  const b = await session({ prep: (b) => b.evaluate(syncState('main')) });
  try {
    const page = await b.evaluate(MOSQUE_PAGE_JS(opt.base));
    if (page.pid) b.serve([{ pid: page.pid, body: page.body }]);
    for (const [theme, dark] of THEMES) {
      await b.viewport(PHONE.w, PHONE.h, { dark, scale: PHONE.scale });
      await b.goto('about:blank');
      await b.goto(page.href);
      if (!await b.waitFor(`!!document.querySelector('.mq-head .mq-name') && !document.querySelector('.mq-head[aria-busy="true"]')`, 15000)) throw new Error('the mosque page did not open');
      const logo = await b.waitFor(`document.querySelector('.mq-head')?.dataset.logo === 'mosque'`, 12000);
      if (!logo && theme === 'light') skip('mosque-page logo', 'the page shows the app icon (the mosque logo on the page is 1.11+)');
      await b.evaluate('document.fonts.ready.then(() => true)');
      await sleep(600);
      await shot(b, 'mosque-page', theme);
    }
  } finally { await b.close(); }
}

// ---------------------------------------------------------------- scan: a real scan through a fake camera ----
async function scanScreen() {
  if (!want('scan')) return;
  // 1) the card of a student not yet present today (the demo data is deterministic → same student in every profile)
  const cards = [];
  let b = await session();
  try {
    const absent = await b.evaluate(ABSENT_TODAY_JS(1));
    if (!absent.length) { skip('scan', 'every demo student is already present today'); return; }
    for (const s of absent) cards.push(writeB64(join(TMP, `card-${s.id}.png`), await b.evaluate(CARD_PNG_JS(s.id, DEMO_SETTINGS.mosqueName))));
  } finally { await b.close(); }
  const feed = buildCameraFeed(TMP, cards, { lead: 0.8, hold: 6 });
  // 2) the scan view with that camera: wait for the green banner, then capture
  b = await session({ flags: [`--use-file-for-fake-video-capture=${feed.file}`] });
  try {
    await b.viewport(PHONE.w, PHONE.h, { dark: true, scale: PHONE.scale });
    await b.hash('#/scan');
    if (!await b.waitFor(`document.querySelector('.scan-banner')?.classList.contains('is-added')`, 20000)) throw new Error('the card was not scanned');
    await sleep(450); // banner slid in, green frame flash still on
    await injectCss(b, CLEAN_CSS);
    const data = await b.screenshot(join(OUT, 'scan-dark.png'));
    writeB64(join(OUT, 'scan-light.png'), data); // the scan view is always dark
    done.push('scan-dark', 'scan-light');
    console.log('  ✓ scan-dark.png (= scan-light.png)');
  } catch (err) {
    skip('scan', err.message);
  } finally { await b.close(); }
}

// ---------------------------------------------------------------- desktop honor board ----------------------
async function desktopHonor() {
  if (!want('desktop-honor')) return;
  const D = { w: 1440, h: 900, scale: 2, mobile: false };
  const b = await session({ ...D, hash: '#/honor?tab=top' });
  try {
    await bothThemes(b, 'desktop-honor', async () => {
      await b.hash('#/today'); await b.hash('#/honor?tab=top'); await sleep(600);
      await scrollTo(b, '#view .board', 190);
    }, D);
  } finally { await b.close(); }
}

// ---------------------------------------------------------------- «إضافة جهاز» (--sync) -------------------------
async function freePort() {
  return new Promise((resolve, reject) => {
    const sv = createServer();
    sv.once('error', reject);
    sv.listen(0, '127.0.0.1', () => { const { port } = sv.address(); sv.close(() => resolve(port)); });
  });
}

async function syncScreen() {
  if (!want('sync-scanner')) return;
  if (!opt.args.sync) { skip('sync-scanner', 'needs a sync server; run with --sync to use the local dev server'); return; }
  const port = await freePort();
  const srv = spawn(process.execPath, [join(opt.root, 'tests', 'server', 'dev-server.mjs'), String(port)], {
    stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, POW_BITS: '8' } });
  const ready = await new Promise((resolve) => {
    let out = ''; const t = setTimeout(() => resolve(false), 10000);
    srv.stdout.on('data', (d) => { out += d; if (out.includes('SYNC-DEV listening')) { clearTimeout(t); resolve(true); } });
    srv.once('exit', () => { clearTimeout(t); resolve(false); });
  });
  let b = null;
  try {
    if (!ready) throw new Error('the dev sync server did not start');
    b = await session({ hash: '#/settings?tab=sync' });
    await b.hash('#/settings?tab=sync');
    await b.click('[data-sync-panel] .sync-advanced summary');
    await b.evaluate(`(() => { const el = document.querySelector('[data-sync-panel] [data-sync-server]'); el.focus(); el.select?.(); return true; })()`);
    await b.send('Input.insertText', { text: `http://127.0.0.1:${port}` });
    await b.click('[data-sync-panel] [data-act="sync-create"]');
    await b.waitFor(`!!document.querySelector('.modal [data-sync-name]')`, 5000);
    await b.evaluate(`document.querySelector('.modal [data-sync-name]').focus(), true`);
    await b.send('Input.insertText', { text: 'جوال المشرف' });
    await b.click('.modal [data-action="create"]');
    if (!await b.waitFor(`!!document.querySelector('.modal [data-sync-progress].is-done')`, 60000)) throw new Error('the sync group was not created');
    await b.click('.modal [data-action="saved"]');
    await b.waitFor(`document.querySelector('[data-sync-panel]')?.dataset.state === 'main'`, 10000);
    await bothThemes(b, 'sync-scanner', async () => {
      await b.hash('#/today'); // a hash change closes any open dialog
      await b.hash('#/settings?tab=sync');
      await b.click('[data-sync-panel] [data-act="sync-invite"]');
      await b.waitFor(`!!document.querySelector('.modal [data-invite-role] input[value="scanner"]')`, 5000);
      await b.click('.modal [data-invite-role] input[value="scanner"]');
      if (!await b.waitFor(`!document.querySelector('.modal [data-invite-qr]')?.hidden && !!document.querySelector('.modal [data-invite-qr] svg')`, 30000)) throw new Error('no invite QR');
      await sleep(500);
    });
  } catch (err) {
    skip('sync-scanner', err.message);
  } finally {
    if (b) await b.close();
    srv.kill();
  }
}

// ---------------------------------------------------------------- run ---------------------------------------
const server = await ensureServer(opt.base, opt.root);
try {
  console.log(`shots of ${opt.base} → ${OUT}`);
  for (const step of [phoneScreens, cardSheets, cardsNew, setupScreens, scannerScreens, portalScreens, settingsPortal, honor40, mosquePage, scanScreen, desktopHonor, syncScreen]) {
    try { await step(); } catch (err) { skip(step.name, err.message); }
  }
} finally {
  server.stop();
  rmSync(TMP, { recursive: true, force: true });
}
console.log(`\n${done.length} images written to ${OUT}`);
if (skipped.length) console.log('Skipped:\n  ' + skipped.join('\n  '));
