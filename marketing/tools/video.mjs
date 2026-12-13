// The how-to videos of marketing/copy/video-scripts/: the app driven in headless Chromium along each script's shot
// list (demo data, visible taps, typing, real scans through a fake camera), recorded with the CDP screencast, then
// framed like the mockups with the on-screen captions, a 1 s logo intro and a logo + link outro.
//
//   node marketing/tools/video.mjs [--only 01,06] [--base http://127.0.0.1:8790/] [--root <checkout>] [--cdp-port 9790]
//                                  [--clock 05:41|real] [--date auto|real|YYYY-MM-DD] [--raw-only] [--compose-only]
//
// Per video NN (marketing/assets/video/):
//   NN-slug-raw.mp4    the app alone, 780×1688 (390×844 CSS px at DPR 2), H.264 yuv420p 30 fps, silent
//   NN-slug-9x16.mp4   1080×1920: brand line, caption in the top third, the phone below
//   NN-slug-16x9.mp4   1920×1080: the phone in the middle, the title on the right, the caption on the left
//   NN-slug-thumb.png  1280×720 from the YouTube thumbnail template (templates/social.html, kind thumb)
//   NN-slug.ar.srt     the script's subtitles (copied; their times already include the 1 s intro)
//
// Timeline: 1 s intro, then the shot list exactly as timed in NN-*.md (each shot lasts its row's time span; the
// recording is padded/cut to it), then a 2 s outro unless the last shot already is the logo and link. So every
// output, the raw clip included, shares one timeline with the .ar.srt.
//
// The captions are the «النص على الشاشة» column of the shot list, read from the .md at run time; what happens on
// screen in each shot is the SCENES table below. A shot the browser cannot film (a real door, a hand flipping a
// card, the phone's own install or print dialogs) becomes a text card with its caption and is listed in the log,
// so the owner can drop real footage over it. A video whose screens are not in the served version of the app
// (e.g. 1.8 «أدوات» on 1.7) is skipped with the reason. Video 02 (install) and 08 (two phones joining a sync group)
// are phone/OS footage only: skipped, to be filmed on a phone.
//
// --compose-only reuses the NN-slug-raw.mp4 already on disk (and its .json timeline) to re-frame without recording.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync, existsSync, copyFileSync, symlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { options, ensureServer, launch, fakeClock, demoDay, sleep, injectCss, CLEAN_CSS, MKT } from './lib/browser.mjs';
import { CARD_PNG_JS, FOREIGN_QR_PNG_JS, buildCameraTimeline, writeB64 } from './lib/camera.mjs';
import { renderer, pixel } from './lib/render.mjs';
import { liveLinks, KIDS_JS, SAVE_KIDS_JS } from './lib/portal.mjs';
import { DEMO_LOGO_JS } from './lib/demo-mosque.mjs';

const opt = options();
// Chromium in Arabic (with --lang in session()): date fields as on an Arabic phone, not the US mm/dd/yyyy.
process.env.LANGUAGE = 'ar';
const OUT = join(MKT, 'assets', 'video');
const SCRIPTS = join(MKT, 'copy', 'video-scripts');
mkdirSync(OUT, { recursive: true });
const TMP = mkdtempSync(join(tmpdir(), 'fajr-video-'));
const FPS = 30;
const INTRO = 1;
const OUTRO = 2;
const URL_TEXT = 'abdalrahman-alhamod.github.io/fajr-men';
const PHONE = { w: 390, h: 844, scale: 2 };
const log = (...a) => console.log(...a);
class Skip extends Error {}

// ---------------------------------------------------------------- the scripts ------------------------------------
/** NN-*.md → { nn, slug, scenes: [{ t0, t1, screen, caption }] } (times in seconds of the script). */
function readScript(nn) {
  const md = readdirSync(SCRIPTS).find((f) => f.startsWith(nn + '-') && f.endsWith('.md'));
  if (!md) throw new Error(`no script ${nn}-*.md in ${SCRIPTS}`);
  const slug = md.slice(3, -3);
  const sec = (s) => { const [m, x] = s.split(':').map(Number); return m * 60 + x; };
  const scenes = [];
  let inShots = false;
  for (const line of readFileSync(join(SCRIPTS, md), 'utf8').split('\n')) {
    if (line.startsWith('## ')) inShots = line.includes('جدول اللقطات');
    const m = inShots && line.match(/^\|\s*(\d+:\d\d)\s*[–-]\s*(\d+:\d\d)\s*\|(.*)\|\s*$/);
    if (!m) continue;
    const cols = m[3].split('|').map((c) => c.trim());
    const caption = (cols[2] || '').replace(/\*\*/g, '').trim();
    scenes.push({ t0: sec(m[1]), t1: sec(m[2]), screen: cols[0], caption: caption === '—' ? '' : caption });
  }
  if (!scenes.length) throw new Error(`${md}: no shot list rows`);
  return { nn, slug, md, srt: md.replace(/\.md$/, '.ar.srt'), scenes };
}

// ---------------------------------------------------------------- demo app session --------------------------------
const DEMO_SETTINGS = {
  mosqueName: 'مسجد التجربة',
  lastBackupAt: Date.now(), // no backup nudge on screen
  countryCode: '963',
  socialLinks: { whatsapp: 'chat.whatsapp.com/DemoGroup', telegram: 'fajr_men', facebook: '', phone: '0944123456' },
};
const saveSettings = (patch) => `import('/js/data/repo.js').then((m) => m.saveSettings(${JSON.stringify(patch)})).then(() => true)`;
/** Make the named demo students absent today (the scripts: «ألغِ حضور اليوم للطلاب…»); returns [{id, name}]. */
const ABSENT_JS = (names) => `(async () => {
  const [repo, { todayYmd }] = await Promise.all([import('/js/data/repo.js'), import('/js/core/dates.js')]);
  const t = todayYmd(); const all = await repo.listStudents(); const out = [];
  for (const n of ${JSON.stringify(names)}) { const s = all.find((x) => x.name === n); if (!s) continue;
    await repo.unmarkPresent(s.id, t).catch(() => {}); out.push({ id: s.id, name: s.name }); }
  return out;
})()`;
const TOUCH_CSS = `
  #mkt-touch { position: fixed; left: 0; top: 0; width: 44px; height: 44px; margin: -22px 0 0 -22px; border-radius: 50%;
    background: rgba(255, 255, 255, .62); border: 2px solid rgba(11, 27, 51, .45); box-shadow: 0 0 0 7px rgba(242, 181, 68, .38), 0 4px 14px rgba(0,0,0,.25);
    pointer-events: none; z-index: 2147483647; opacity: 0; transform: scale(.55); transition: opacity .14s ease-out, transform .14s ease-out; }
  #mkt-touch.is-down { opacity: 1; transform: scale(1); }
  #mkt-touch.is-up { opacity: 0; transform: scale(1.5); transition: opacity .35s ease-out, transform .35s ease-out; }`;

async function session({ seed = true, hash = '#/today', prep = null, flags = [], dark = false } = {}) {
  const b = await launch({ chrome: opt.chrome, port: opt.cdpPort, flags: ['--lang=ar', ...flags] });
  try {
    // the default sync server and the portal's snapshots are answered inside the browser (lib/portal.mjs)
    const live = await liveLinks(b, opt.root);
    b.server = live.server;
    b.serve = live.serve;
    await fakeClock(b, opt.clock, demoDay(opt.date));
    await b.viewport(PHONE.w, PHONE.h, { scale: PHONE.scale, dark });
    await b.goto(opt.base + (seed ? '?seed=1' : '') + hash);
    await b.settled();
    if (seed) { await b.evaluate(saveSettings(DEMO_SETTINGS)); await b.evaluate(DEMO_LOGO_JS); } // the demo mosque's logo (lib/demo-mosque.mjs)
    if (prep) await prep(b);
    await b.send('Page.reload', {});
    await b.waitFor(`document.readyState === 'complete'`, 30000);
    await b.settled();
    await clean(b);
    return b;
  } catch (err) { await b.close(); throw err; }
}
// The marketing clean-up minus its toast rule: in a how-to the toasts are part of what the viewer must see.
const VIDEO_CSS = CLEAN_CSS.split('\n').filter((l) => !l.includes('.toast')).join('\n');
const clean = (b) => injectCss(b, VIDEO_CSS + TOUCH_CSS);

// ---------------------------------------------------------------- recorder ---------------------------------------
/** Continuous CDP screencast; frames go to disk with their wall-clock time (s). mark() = now on that clock. */
function recorder(b, dir) {
  const frames = [];
  let offset = null;
  let n = 0;
  b.on((m) => {
    if (m.method !== 'Page.screencastFrame') return;
    const now = Date.now() / 1000;
    if (offset === null) offset = now - m.params.metadata.timestamp;
    const file = join(dir, `f${String(n++).padStart(6, '0')}.jpg`);
    writeFileSync(file, Buffer.from(m.params.data, 'base64'));
    frames.push({ t: m.params.metadata.timestamp + offset, file });
    b.send('Page.screencastFrameAck', { sessionId: m.params.sessionId }).catch(() => {});
  });
  return {
    frames,
    start: () => b.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: PHONE.w * PHONE.scale, maxHeight: PHONE.h * PHONE.scale, everyNthFrame: 1 }),
    stop: () => b.send('Page.stopScreencast').catch(() => {}),
    /** Force a fresh frame (a static page sends none): a 1 px nudge of an invisible element. */
    poke: () => b.evaluate(`(() => { let e = document.getElementById('mkt-poke'); if (!e) { e = document.createElement('div'); e.id = 'mkt-poke';
      e.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:.01;pointer-events:none;z-index:2147483646'; document.documentElement.append(e); }
      e.style.transform = e.style.transform ? '' : 'translateX(1px)'; return true; })()`).catch(() => {}),
  };
}

// ---------------------------------------------------------------- on-screen actions ------------------------------
/** The scene context: `at(t)` waits for scene time t (s); tap/type/scroll draw like a finger on the phone. */
function actions(b, t0) {
  const at = async (t) => { const ms = t0 + t * 1000 - Date.now(); if (ms > 0) await sleep(ms); };
  const find = (target) => typeof target === 'string' ? `document.querySelector(${JSON.stringify(target)})`
    : `[...document.querySelectorAll(${JSON.stringify(target.sel || 'button, a, [role=tab], label, summary')})].find((e) => e.offsetParent !== null && e.textContent.includes(${JSON.stringify(target.text)}))`;
  const rectOf = (target) => b.evaluate(`(() => { const el = ${find(target)}; if (!el) return null; const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top, bottom: r.bottom, vh: innerHeight }; })()`);
  const has = (target) => b.evaluate(`!!(${find(target)})`);
  async function reveal(target) {
    let r = await rectOf(target);
    if (!r) throw new Error(`no element on screen: ${JSON.stringify(target)}`);
    if (r.top < 60 || r.bottom > r.vh - 90) {
      await b.evaluate(`(${find(target)}).scrollIntoView({ block: 'center', behavior: 'smooth' }), true`);
      await sleep(650);
      r = await rectOf(target);
    }
    return r;
  }
  async function tap(target) {
    const r = await reveal(target);
    await b.evaluate(`(() => { let d = document.getElementById('mkt-touch'); if (!d) { d = document.createElement('div'); d.id = 'mkt-touch'; document.documentElement.append(d); }
      d.className = ''; d.style.left = '${r.x}px'; d.style.top = '${r.y}px'; void d.offsetWidth; d.className = 'is-down'; return true; })()`);
    await sleep(170);
    await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', clickCount: 1 });
    await sleep(70);
    await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', clickCount: 1 });
    await b.evaluate(`(() => { const d = document.getElementById('mkt-touch'); if (d) d.className = 'is-up'; return true; })()`);
    await sleep(120);
  }
  async function type(text, per = 140) {
    for (const ch of text) { await b.send('Input.insertText', { text: ch }); await sleep(per); }
  }
  /** Smooth scroll of the page (or of `within`, a scrollable element) to an element or by a number of px. */
  async function scroll(to, { offset = 90, within = null, wait = 700 } = {}) {
    const box = within ? `document.querySelector(${JSON.stringify(within)})` : 'document.scrollingElement';
    if (typeof to === 'number') await b.evaluate(`(${box}).scrollBy({ top: ${to}, behavior: 'smooth' }), true`);
    else await b.evaluate(`(() => { const el = ${find(to)}; if (!el) return false; const box = ${box};
      const y = el.getBoundingClientRect().top - (${within ? `box.getBoundingClientRect().top` : '0'}) + box.scrollTop - ${offset};
      box.scrollTo({ top: Math.max(0, y), behavior: 'smooth' }); return true; })()`);
    await sleep(wait);
  }
  /** Slow, steady scroll by `px` over `ms` (for reading down a board or a list). */
  async function glide(px, ms, within = null) {
    const box = within ? `document.querySelector(${JSON.stringify(within)})` : 'document.scrollingElement';
    await b.evaluate(`new Promise((res) => { const box = ${box}; const y0 = box.scrollTop; const t0 = performance.now();
      const f = (t) => { const k = Math.min(1, (t - t0) / ${ms}); const e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        box.scrollTop = y0 + ${px} * e; if (k < 1) requestAnimationFrame(f); else res(true); }; requestAnimationFrame(f); })`);
  }
  const waitFor = (expr, ms) => b.waitFor(expr, ms);
  /** A fresh screencast frame (as recorder().poke: a static page sends none). */
  const poke = () => b.evaluate(`(() => { let e = document.getElementById('mkt-poke'); if (!e) { e = document.createElement('div'); e.id = 'mkt-poke';
    e.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:.01;pointer-events:none;z-index:2147483646'; document.documentElement.append(e); }
    e.style.transform = e.style.transform ? '' : 'translateX(1px)'; return true; })()`).catch(() => {});
  return { b, at, tap, type, scroll, glide, has, waitFor, sleep, find, poke };
}

// ---------------------------------------------------------------- shared scene pieces ----------------------------
const nav = (id) => `#nav-items .nav-item[data-nav="${id}"]`;
const bannerIs = (cls) => `document.querySelector('.scan-banner')?.classList.contains('${cls}')`;
// «بوابة الأهل» (parent/): demo children's snapshots built and encrypted with the app's own js/core/parent.js and
// answered inside the browser as the default sync server (lib/portal.mjs; nothing leaves the machine).
const hasPortal = () => fetch(opt.base + 'parent/').then((r) => r.ok).catch(() => false);
/** Register the snapshots of the named demo students (run on the app page); returns their [{id, name, pid, …}]. */
async function portalKids(b, names) {
  const kids = await b.evaluate(KIDS_JS(names));
  if (kids.length !== names.length) throw new Error(`demo students not found: ${names.join(', ')}`);
  b.serve(kids);
  return kids;
}
const portalState = (state) => `document.getElementById('app')?.dataset.state === ${JSON.stringify(state)}`;
/** One child's page in the portal, the child saved as if the card had been scanned. */
async function openParentPage(b, name, { dark = false } = {}) {
  if (!await hasPortal()) throw new Skip('the portal (parent/) is not in this version of the app');
  const [kid] = await portalKids(b, [name]);
  await b.viewport(PHONE.w, PHONE.h, { scale: PHONE.scale, dark });
  await b.goto(opt.base + 'parent/');
  await b.evaluate(SAVE_KIDS_JS([kid], b.server));
  await b.goto('about:blank');
  await b.goto(opt.base + `parent/#c=${kid.pid}`);
  if (!await b.waitFor(`${portalState('snapshot')} && !!document.querySelector('.pp-name')`, 15000)) throw new Error('the portal did not show the child');
  await b.evaluate('document.fonts.ready.then(() => true)');
  await clean(b);
  await sleep(400);
}
/** The portal's empty home, as a parent sees it on opening the link the first time. */
async function openPortalHome(b) {
  if (!await hasPortal()) throw new Skip('the portal (parent/) is not in this version of the app');
  await b.goto(opt.base + 'parent/');
  await b.evaluate(`localStorage.removeItem('fajr-portal:children'), true`);
  await b.goto('about:blank');
  await b.goto(opt.base + 'parent/');
  if (!await b.waitFor(portalState('empty'), 15000)) throw new Error('the portal home did not open');
  await b.evaluate('document.fonts.ready.then(() => true)');
  await clean(b);
  await sleep(300);
}
async function toDark(b, dark = true) {
  await b.viewport(PHONE.w, PHONE.h, { scale: PHONE.scale, dark });
  await sleep(300);
}
/** Off camera: back to a route with every dialog closed. */
async function goRoute(b, hash) {
  await b.evaluate(`location.hash = '#/students'; true`); await sleep(250);
  await b.evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
  await b.settled(300);
  await b.evaluate('scrollTo(0, 0), document.activeElement?.blur?.(), true');
  await clean(b);
}

/**
 * Scan videos: cards of the named students (and optionally a foreign QR) laid on one camera timeline. `plan` =
 * [{ who: name | 'foreign', at: script time (s) }]; returns { flags, start(b, groupStartScriptTime) }.
 * The camera file starts when the scan view opens it; the group of scan scenes starts LEAD s after that, so a card
 * planned at script time T is at feed time LEAD + (T - groupStart).
 */
const LEAD = 3.0;
const FEED_LAG = 0.25; // the camera opens this long after the hash change (measured), the feed starts then
async function scanFeed(plan, groupStart, groupEnd, names) {
  const b = await session();
  let cards;
  try {
    const students = await b.evaluate(ABSENT_JS(names));
    cards = {};
    for (const s of students) cards[s.name] = writeB64(join(TMP, `card-${s.id}.png`), await b.evaluate(CARD_PNG_JS(s.id, DEMO_SETTINGS.mosqueName)));
    if (plan.some((p) => p.who === 'foreign')) cards.foreign = writeB64(join(TMP, 'foreign.png'), await b.evaluate(FOREIGN_QR_PNG_JS()));
  } finally { await b.close(); }
  const events = plan.map((p) => {
    if (!cards[p.who]) throw new Error(`no card for ${p.who}`);
    return { png: cards[p.who], at: LEAD - FEED_LAG + (p.at - groupStart), hold: p.hold ?? 1.6 };
  });
  const feed = buildCameraTimeline(TMP, events, { duration: LEAD + (groupEnd - groupStart) + 6 });
  return { flags: [`--use-file-for-fake-video-capture=${feed.file}`] };
}

/**
 * The portal's camera («إضافة ابن»): the named student's card slides in `at` s after the camera opens (the file
 * starts then) and stays `hold` s; the room around it before and after. Returns { flags }.
 */
async function portalFeed({ who, at, hold }) {
  const b = await session();
  let png;
  try {
    const [s] = await b.evaluate(ABSENT_JS([who])); // the id; being absent today changes nothing in the portal
    if (!s) throw new Error(`no demo student ${who}`);
    png = writeB64(join(TMP, `card-${s.id}.png`), await b.evaluate(CARD_PNG_JS(s.id, DEMO_SETTINGS.mosqueName)));
  } finally { await b.close(); }
  // full camera size (640): the portal decodes the whole frame, so the QR gets more pixels than at the videos' 480
  const feed = buildCameraTimeline(TMP, [{ png, at, hold }], { duration: at + hold + 30, size: 640 });
  return { flags: [`--use-file-for-fake-video-capture=${feed.file}`] };
}

// ---------------------------------------------------------------- the videos -------------------------------------
// For each script: names made absent today (their cards get scanned), the scan plan, and per shot (index in the shot
// list) what happens: { app(ctx) } on screen (ctx.at(t) = seconds into the shot), with an optional off-camera
// { prep(b) } before it; { card: true } = a text card with the caption (also the default); { outro: true }.
// `scan: [first, last]` = the shots that run on the live scan view (contiguous, one camera timeline).
const SCAN_NAMES = ['عبدالله محمد العتيبي', 'أحمد خالد الزهراني', 'عمر سعيد الغامدي', 'محمد عبدالرحمن الشهري', 'خالد فهد المطيري'];
const VIDEOS = {
  '01': {
    title: 'رجال الفجر في دقيقة',
    thumb: { title: 'رجال الفجر في دقيقة', at: 7.2 },
    absent: ['عبدالله محمد العتيبي', 'أحمد خالد الزهراني', 'يوسف إبراهيم القحطاني', 'عمر سعيد الغامدي'],
    scan: [0, 1],
    plan: [{ who: 'عمر سعيد الغامدي', at: 1.2 }, { who: 'عبدالله محمد العتيبي', at: 5.8 }, { who: 'أحمد خالد الزهراني', at: 8.8 }, { who: 'يوسف إبراهيم القحطاني', at: 11.8 }],
    shots: {
      0: { app: async () => {} }, // real footage in the script; the editing notes: «ابدأ بلقطة المسح الأخضر نفسها»
      1: { app: async () => {} },
      2: { app: async (c) => {
        await c.at(0.7); await c.tap(nav('today'));
        await c.waitFor(`!!document.querySelector('#view [data-action="wa-share"]')`, 5000);
        await c.at(3.2); await c.tap('#view [data-action="wa-share"]');
        await c.waitFor(`!!document.querySelector('.modal [data-share-pages] [data-action="send-images"]:not([disabled])')`, 6000);
        await c.at(7.0); await c.scroll(160, { within: '.modal-overlay .modal', wait: 400 }).catch(() => {});
      } },
      3: { prep: async (b) => { await goRoute(b, '#/today'); await toDark(b); },
        app: async (c) => {
          await c.at(0.5); await c.tap(nav('honor'));
          await c.at(2.2); await c.tap({ sel: '#view [role=tab]', text: 'الأكثر حضوراً' });
          await c.at(3.8); await c.tap('#view [data-kind="month"]');
          await c.at(5.0); await c.scroll('#view .board', { offset: 70, wait: 900 });
          await c.at(6.6); await c.glide(520, 2600);
        } },
      4: { prep: async (b) => { await toDark(b, false); await openParentPage(b, 'عبدالله محمد العتيبي'); },
        app: async (c) => {
          await c.at(1.6); await c.scroll('.pp-attendance', { offset: 70, wait: 900 });
          await c.at(4.2); await c.tap('#pp-tab-1');
          await c.at(6.4); await c.scroll('.pp-honor-card', { offset: 70, wait: 900 });
        } },
      5: { card: true },
      6: { outro: true },
    },
  },
  '06': {
    title: 'المسح عند الباب، والتسجيل اليدوي',
    thumb: { title: 'المسح عند الباب', at: 7.2 },
    absent: [...SCAN_NAMES, 'يوسف إبراهيم القحطاني'],
    scan: [0, 6],
    plan: [
      { who: SCAN_NAMES[0], at: 1.2 },
      { who: SCAN_NAMES[1], at: 5.8 }, { who: SCAN_NAMES[2], at: 8.8 }, { who: SCAN_NAMES[3], at: 11.8 },
      { who: SCAN_NAMES[0], at: 16.4 }, // again: yellow
      { who: 'foreign', at: 22.8, hold: 2.0 }, // not a card of the app: red
      { who: SCAN_NAMES[4], at: 31.4 }, // after the torch tap
    ],
    shots: {
      0: { app: async () => {} }, // real footage in the script: the scan itself stands in
      1: { app: async () => {} },
      2: { app: async () => {} },
      3: { app: async () => {} },
      4: { app: async (c) => {
        // The headless camera has no torch, so the app hides «الفلاش»: shown here as it is on a phone that has one.
        await c.b.evaluate(`(() => { const t = document.querySelector('.scan-torch'); if (t) t.hidden = false; return !!t; })()`);
        await c.at(1.4); await c.tap('.scan-torch');
        await c.b.evaluate(`(() => { const t = document.querySelector('.scan-torch'); if (t) t.setAttribute('aria-pressed', 'true'); return true; })()`);
      } },
      5: { app: async (c) => {
        await c.b.evaluate(`(() => { const t = document.querySelector('.scan-torch'); if (t) { t.setAttribute('aria-pressed', 'false'); t.hidden = true; }
          const s = document.querySelector('[data-sound-unlock]'); if (s) s.hidden = false; return !!s; })()`);
        await c.at(2.4); await c.tap('[data-sound-unlock]');
        await c.b.evaluate(`(() => { const s = document.querySelector('[data-sound-unlock]'); if (s) s.hidden = true; return true; })()`);
      } },
      6: { app: async (c) => {
        await c.at(0.8); await c.tap('[data-manual]');
        await c.waitFor(`!!document.querySelector('.picker-modal input[type=search]')`, 3000);
        await c.at(2.3); await c.tap('.picker-modal input[type=search]');
        await c.at(2.8); await c.type('يوسف');
        await c.waitFor(`!!document.querySelector('.picker-modal [data-student]')`, 3000);
        await c.at(5.6); await c.tap({ sel: '.picker-modal [data-student]', text: 'يوسف إبراهيم القحطاني' });
        await c.at(8.6); await c.scroll('.scan-recent-wrap', { offset: 120, wait: 900 });
      } },
      7: { outro: true },
    },
  },
  '07': {
    title: 'تقرير اليوم ولوحة الشرف إلى واتساب',
    thumb: { title: 'التقرير إلى واتساب', at: 20.5 },
    shots: {
      0: { card: true }, // a WhatsApp chat: real footage
      1: { prep: async (b) => goRoute(b, '#/today'),
        app: async (c) => {
          await c.at(1.6); await c.scroll('#view [data-action="wa-share"]', { offset: 330, wait: 900 });
          await c.at(4.0); await c.glide(560, 2400);
          await c.at(7.4); await c.glide(700, 2200);
        } },
      2: { prep: async (b) => goRoute(b, '#/today'),
        app: async (c) => {
          await c.at(0.8); await c.tap('#view [data-action="wa-share"]');
          await c.waitFor(`!!document.querySelector('.modal [data-share-pages] [data-action="send-images"]:not([disabled])')`, 8000);
          await c.at(4.5); await c.scroll('.modal [data-per-image]', { within: '.modal-overlay .modal', offset: 120, wait: 700 }).catch(() => {});
          await c.at(7.5); await c.scroll('.modal [data-action="send-images"]', { within: '.modal-overlay .modal', offset: 260, wait: 700 }).catch(() => {});
        } },
      3: { card: true }, // the phone's share sheet and WhatsApp
      4: { prep: async (b) => { await goRoute(b, '#/today'); await toDark(b); },
        app: async (c) => {
          await c.at(0.5); await c.tap(nav('honor'));
          await c.at(2.0); await c.tap({ sel: '#view [role=tab]', text: 'الأكثر حضوراً' });
          await c.at(3.0); await c.tap('#view [data-kind="week"]');
          // 1.10.8+: the 40 days between week and month, as the script says
          await c.at(4.3); if (await c.has('#view [data-kind="d40"]')) await c.tap('#view [data-kind="d40"]');
          await c.at(5.8); await c.tap('#view [data-kind="month"]');
          await c.at(7.0); await c.tap('#view [data-step="-1"]');
          await c.at(8.2); await c.tap('#view [data-step="1"]');
          await c.at(9.2); await c.tap('#view select.halaqa-filter');
          await c.b.evaluate(`(() => { const s = document.querySelector('#view select.halaqa-filter'); const o = [...s.options].find((x) => x.text.includes('أبي بكر'));
            if (!o) return false; s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
          await c.at(10.6); await c.scroll('#view .board', { offset: 70, wait: 900 });
        } },
      5: { prep: async (b) => { await toDark(b, false); await goRoute(b, '#/honor'); },
        app: async (c) => {
          await c.at(0.5); await c.tap('#view [data-action="wa-share"]');
          await c.waitFor(`!!document.querySelector('.modal [data-action="send-pdf"]')`, 8000);
          await c.at(2.6); await c.scroll('.modal [data-action="send-pdf"]', { within: '.modal-overlay .modal', offset: 260, wait: 700 }).catch(() => {});
        } },
      6: { outro: true },
    },
  },
  '09': {
    title: 'لولي الأمر: كيف أتابع ابني',
    thumb: { title: 'لولي الأمر: تابِع حضور ابنك', at: 17 },
    // the portal's camera («إضافة ابن») sees this demo card `at` s after it opens (portalFeed)
    camera: { who: 'عبدالله محمد العتيبي', at: 2.2, hold: 3 },
    shots: {
      0: { prep: async (b) => { await portalKids(b, ['عبدالله محمد العتيبي']); await openPortalHome(b); },
        app: async () => {} },
      1: { app: async (c) => {
        await c.at(0.8); await c.tap('[data-act="add"]');
        await c.waitFor(`!!document.querySelector('.scan-stage.is-live')`, 6000);
        await c.waitFor(`${portalState('snapshot')} && !!document.querySelector('.pp-name')`, 9000);
        // 1.10+: the child's details first (photo, name, halaqa, mosque, this month), then «نعم، هذا ابني»
        if (await c.has('[data-act="confirm"]')) {
          await c.glide(3, 250); await c.glide(-3, 250); // a fresh frame after the camera closed (see below)
          await c.at(7.6); await c.tap('[data-act="confirm"]');
          await c.waitFor(`!document.getElementById('app')?.dataset.confirm && !document.querySelector('[data-confirm-card]')`, 5000);
        }
        // the camera closed and the page changed: the screencast stalls until the page itself moves (a nudge of a
        // hidden element is not enough), so a scroll of a few px and back
        await c.glide(3, 250); await c.glide(-3, 250);
      } },
      2: { app: async (c) => {
        await c.at(0.6); await c.scroll('.pp-attendance', { offset: 70, wait: 1000 });
        await c.at(4.5); await c.glide(260, 1600);
        await c.at(7.0); await c.tap('#pp-tab-1');
        await c.at(9.8); await c.tap('#pp-tab-0');
      } },
      3: { app: async (c) => {
        await c.at(0.4); await c.scroll('.pp-honor-card', { offset: 70, wait: 1000 });
        await c.at(3.2); await c.scroll('.pp-updated', { offset: 520, wait: 1000 });
      } },
      4: { app: async (c) => {
        await c.at(0.6); await c.tap('[data-act="back"]');
        await c.waitFor(`document.querySelectorAll('.pp-kid .pp-kid-month').length === 1`, 5000);
        await c.at(4.2); await c.tap('.pp-kid');
      } },
      5: { card: true },
    },
  },
};
// Video 04's file: 18 new made-up names, one repeated in the file, one row without a name (= «سيُضاف ١٨ · يُتخطّى ٢»).
const IMPORT_NAMES = ['عبدالإله سامي النفيعي', 'ماجد فواز الحربي', 'طلال نايف الشهراني', 'صهيب مازن الجابري', 'رائد كمال العواد',
  'قصي ثامر الزهراني', 'مهند وائل الصاعدي', 'أسامة غازي المحمدي', 'عمار ياسر البقمي', 'حذيفة نبيل الرويلي', 'سيف مروان الدعجاني',
  'جود عصام اللحياني', 'باسل حاتم الشريف', 'مالك أنور الكبيسي', 'نايف عبيد السهلي', 'هيثم شاكر الخثعمي', 'وسام رياض الزبيدي', 'يزن مجدي العطوي'];
const IMPORT_SHEET_JS = `(async () => {
  if (!globalThis.XLSX) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/vendor/xlsx.mini.min.js'; s.onload = res; s.onerror = rej; document.head.append(s); });
  const X = globalThis.XLSX; const names = ${JSON.stringify(IMPORT_NAMES)};
  const H = ['حلقة أبي بكر الصديق', 'حلقة عمر بن الخطاب', 'حلقة عثمان بن عفان'];
  const rows = [['الاسم', 'الحلقة', 'هاتف ولي الأمر', 'تاريخ الميلاد']];
  names.forEach((n, i) => { rows.push([n, H[i % 3], '', '']); if (i === 6) rows.push([names[2], H[2], '', '']); if (i === 12) rows.push(['', H[0], '', '']); });
  const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(rows), 'الطلاب');
  const bytes = new Uint8Array(X.write(wb, { type: 'array', bookType: 'xlsx' }));
  let bin = ''; for (const c of bytes) bin += String.fromCharCode(c); return btoa(bin);
})()`;
VIDEOS['04'] = {
  title: 'استيراد الطلاب من Excel',
  thumb: { title: 'استيراد الطلاب من Excel', at: 36 },
  shots: {
    0: { card: true }, // Excel on a laptop: real footage
    1: { prep: async (b) => goRoute(b, '#/setup'),
      app: async (c) => {
        const viaSetup = await c.has({ sel: '#view a', text: 'استيراد من Excel' });
        if (viaSetup) { await c.at(1.2); await c.tap({ sel: '#view a', text: 'استيراد من Excel' }); }
        else await c.b.evaluate(`location.hash = '#/students/import'; true`);
        await c.waitFor(`!!document.querySelector('#view [data-import-template]')`, 5000);
        await c.at(5.5); await c.tap('#view [data-import-template]');
      } },
    2: { app: async (c) => {
      await c.at(1.5); await c.tap('#view [data-import-choose]');
      const file = join(TMP, 'طلاب-تجربة.xlsx');
      writeB64(file, await c.b.evaluate(IMPORT_SHEET_JS));
      await c.at(3.5); await c.b.setFile('#view input[data-import-file]', file);
      await c.waitFor(`!!document.querySelector('#view [data-import-summary]')`, 8000);
    } },
    3: { app: async (c) => {
      await c.at(1.0); await c.scroll('#view [data-import-summary]', { offset: 300, wait: 900 });
      await c.at(6.0); await c.tap('#view [data-import-status="dup"]');
      await c.at(10.0); await c.tap('#view [data-import-status="noname"]');
      await c.at(14.0); await c.tap('#view [data-import-status="noname"]');
    } },
    4: { app: async (c) => {
      await c.at(0.4); await c.scroll('#view [data-import-map]', { offset: 120, wait: 800 });
      await c.at(1.6); await c.tap('#view .import-map-toggle');
      await c.at(6.0); await c.tap('#view .import-map-toggle');
    } },
    5: { app: async (c) => {
      await c.at(0.8); await c.tap('#view [data-import-confirm]');
      await c.waitFor(`!![...document.querySelectorAll('.toast button, .toast a, [class*=toast] button')].find((e) => e.textContent.includes('طباعة بطاقاتهم'))`, 8000);
      await c.at(6.0); await c.tap({ sel: '.toast button, .toast a, [class*=toast] button', text: 'طباعة بطاقاتهم' });
    } },
    6: { card: true }, // «حفظ باسم» in Excel: a text card
    7: { outro: true },
  },
};

// ---- 03: from zero to the first Fajr: an EMPTY app (no ?seed) on «تجهيز البرنامج», the file imported like 04.
const modalGone = (b) => b.evaluate(`(() => { for (const e of document.querySelectorAll('.modal-overlay')) e.remove(); return true; })()`);
const MARK_PRESENT_JS = (n) => `(async () => {
  const [repo, { todayYmd }] = await Promise.all([import('/js/data/repo.js'), import('/js/core/dates.js')]);
  const t = todayYmd(); const all = await repo.listStudents();
  for (const s of all.slice(0, ${n})) await repo.markPresent(s.id, t, 'scan').catch(() => {});
  return all.length;
})()`;
VIDEOS['03'] = {
  title: 'من الصفر إلى أول فجر',
  thumb: { title: 'من الصفر إلى أول فجر', at: 30 },
  seed: false,
  hash: '#/setup',
  shots: {
    0: { card: true }, // the result: a scan and the report in WhatsApp (real footage)
    1: { app: async (c) => { await c.at(3); await c.glide(240, 2600); await c.at(10); await c.glide(-240, 2200); } },
    2: { app: async (c) => {
      await c.at(1.5); await c.tap('#setup-name');
      await c.at(2.6); await c.type('مسجد التجربة');
      await c.at(8); await c.tap({ sel: '#view a', text: 'تغيير الشعار' });
      await c.at(14); await c.b.evaluate('history.back(), true');
      await c.waitFor(`!!document.querySelector('[data-setup-item="name"][data-done="true"]')`, 5000);
      await c.at(18); await c.scroll(0, { wait: 300 });
    } },
    3: { app: async (c) => {
      await c.at(1.0); await c.tap({ sel: '#view a', text: 'استيراد من Excel' });
      await c.waitFor(`!!document.querySelector('#view [data-import-choose]')`, 5000);
      await c.at(3.5); await c.tap('#view [data-import-choose]');
      const file = join(TMP, 'طلاب-تجربة.xlsx');
      writeB64(file, await c.b.evaluate(IMPORT_SHEET_JS));
      await c.at(5.5); await c.b.setFile('#view input[data-import-file]', file);
      await c.waitFor(`!!document.querySelector('#view [data-import-summary]')`, 8000);
      await c.at(10); await c.scroll('#view [data-import-confirm]', { offset: 420, wait: 700 });
      await c.at(14); await c.tap('#view [data-import-confirm]');
    } },
    4: { prep: async (b) => goRoute(b, '#/setup'),
      app: async (c) => {
        await c.at(0.8); await c.scroll('[data-setup-item="photos"]', { offset: 120, wait: 900 });
        await c.at(5); await c.tap({ sel: '#view button', text: 'لن نستخدم الصور' });
      } },
    5: { prep: async (b) => goRoute(b, '#/students'),
      app: async (c) => {
        await c.at(0.8); await c.tap({ sel: '#view summary', text: 'أدوات' });
        await c.at(3); await c.tap((await c.has('#view [data-action="print-new"]')) ? '#view [data-action="print-new"]' : '#view [data-action="print-cards"]');
        await c.waitFor(`!!document.querySelector('#view .sheet-frame')`, 6000);
        await c.at(8); if (await c.has('details.cards-options-box:not([open]) summary')) await c.tap('details.cards-options-box summary');
        await c.at(13); await c.scroll('#view .sheet-frame', { offset: 76, wait: 900 });
      } },
    6: { card: true }, // the browser's print dialog and the cutting: real footage
    7: { prep: async (b) => goRoute(b, '#/setup'),
      app: async (c) => {
        await c.at(1.5); await c.tap('[data-act="setup-cards-done"]').catch(() => {});
        await c.at(5); await c.scroll('[data-act="setup-start"]', { offset: 380, wait: 900 });
      } },
    8: { card: true }, // yellow on the same card again: real footage
    9: { prep: async (b) => { await b.evaluate(MARK_PRESENT_JS(16)); await b.evaluate(saveSettings({ lastBackupAt: Date.now() })); await goRoute(b, '#/today'); },
      app: async (c) => {
        await c.at(1.0); await c.tap(nav('today'));
        await c.waitFor(`!!document.querySelector('#view [data-action="wa-share"]')`, 5000);
        await c.at(4); await c.tap('#view [data-action="wa-share"]');
        await c.waitFor(`!!document.querySelector('.modal [data-share-pages] [data-action="send-images"]:not([disabled])')`, 8000);
        await c.at(10); await c.scroll('.modal [data-action="send-images"]', { within: '.modal-overlay .modal', offset: 260, wait: 700 }).catch(() => {});
      } },
    10: { prep: async (b) => { await modalGone(b); await goRoute(b, '#/settings?tab=data'); },
      app: async (c) => {
        await c.at(1.0); await c.scroll('[data-act="backup"]', { offset: 260, wait: 800 });
        await c.at(5); await c.tap('[data-act="backup"]');
      } },
  },
};

// ---- 05: printing the cards (the browser's print dialog and the paper are text cards / real footage).
VIDEOS['05'] = {
  title: 'طباعة البطاقات',
  thumb: { title: 'طباعة بطاقات الطلاب', at: 14 },
  shots: {
    0: { card: true },
    1: { prep: async (b) => goRoute(b, '#/students'),
      app: async (c) => {
        await c.at(1.0); await c.tap({ sel: '#view summary', text: 'أدوات' });
        await c.at(3.5); await c.tap('#view [data-action="print-cards"]');
        await c.waitFor(`!!document.querySelector('#view .sheet-frame')`, 6000);
        await c.at(7); await c.scroll('#view .sheet-frame', { offset: 76, wait: 800 });
      } },
    2: { prep: async (b) => goRoute(b, '#/cards'),
      app: async (c) => {
        await c.at(0.8); if (await c.has('details.cards-options-box:not([open]) summary')) await c.tap('details.cards-options-box summary');
        await c.at(3); await c.scroll('.cards-sizes', { offset: 110, wait: 900 });
        await c.at(8); await c.tap({ sel: '#view button', text: 'مقاسات أخرى' });
        await c.at(13); await c.glide(260, 2600);
      } },
    3: { app: async (c) => {
      await c.at(0.8); await c.tap('[data-orient="l"]');
      await c.at(3.5); await c.tap('[data-orient="p"]');
      await c.at(7); await c.tap({ sel: 'label', text: 'علامات القص' });
      await c.at(10); await c.tap({ sel: 'label', text: 'علامات القص' });
    } },
    4: { prep: async (b) => goRoute(b, '#/settings?tab=cards&focus=social'),
      app: async (c) => {
        await c.at(1.5); await c.glide(260, 2400); // the mosque links …
        await c.at(5); await c.scroll('[data-field="card-back-mosque"]', { offset: 300, wait: 900 }).catch(() => {}); // … and «رمز صفحة المسجد على ظهر البطاقة»
        await c.at(8); await c.b.evaluate(`location.hash = '#/cards'; true`);
        await c.waitFor(`!!document.querySelector('#view .sheet-frame')`, 6000);
        await c.at(11); if (await c.has('details.cards-options-box:not([open]) summary')) await c.tap('details.cards-options-box summary');
        await c.at(13.5); await c.tap({ sel: 'label', text: 'طباعة الوجه الخلفي' });
        // the back sheet (1.9: one shared back), else the first sheet
        await c.at(16.5); await c.scroll((await c.has('#view .is-back-frame')) ? '#view .is-back-frame' : '#view .sheet-frame', { offset: 76, wait: 900 });
      } },
    5: { card: true }, // the browser's print dialog: A4, 100%, no headers, both sides
    6: { card: true }, // real footage: scanning a printed card, cutting, the holder
    7: { prep: async (b) => {
        // «Printed» just after the newest seeded card changed (the seed and the page clock may disagree), then three
        // students added after it, so exactly they are «الجديدة» (the same setup as shots.mjs cards-new).
        await b.evaluate(`import('/js/data/repo.js').then(async (m) => {
          const all = await m.listStudents();
          const last = Math.max(0, ...all.map((s) => Math.max(Number(s.createdAt) || 0, Number(s.photoAt) || 0)));
          await m.saveSettings({ cardsPrintedAt: last + 1 });
          for (const name of ['عبدالإله سامي النفيعي', 'ماجد فواز الحربي', 'طلال نايف الشهراني'])
            await m.createStudent({ name, halaqa: 'حلقة أبي بكر الصديق' });
          return true; })`);
        await goRoute(b, '#/students');
      },
      app: async (c) => {
        await c.at(0.6); await c.tap({ sel: '#view summary', text: 'أدوات' });
        await c.at(2.6); await c.tap('#view [data-action="print-new"]');
        await c.waitFor(`!!document.querySelector('#view .sheet-frame')`, 6000);
        await c.at(5.5); await c.scroll(0, { wait: 300 });
      } },
  },
};

// ---- 10: backup and restore. The «second phone» is the same app restoring the file it just made.
const BACKUP_FILE_JS = `import('/js/data/repo.js').then(async (m) => JSON.stringify(await m.exportBackup()))`;
const restoreShot = (pickAction) => async (c) => {
  const file = join(TMP, 'backup-demo.json');
  writeFileSync(file, await c.b.evaluate(BACKUP_FILE_JS));
  await c.at(0.8); await c.scroll('[data-act="restore"]', { offset: 260, wait: 800 });
  await c.at(2.6); await c.tap('[data-act="restore"]');
  await c.at(3.6); await c.b.setFile('input[data-file="restore"]', file);
  await c.waitFor(`!!document.querySelector('.restore-option')`, 6000);
  await c.at(5.6); await c.tap(`.restore-option[data-action="${pickAction}"]`);
  if (pickAction === 'replace') {
    await c.waitFor(`!!document.querySelector('[data-action="confirm"]')`, 6000);
    await c.at(9); await c.tap('[data-action="confirm"]');
    await c.waitFor(`!!document.querySelector('[data-action="yes"]')`, 8000);
    await c.at(12); await c.tap('[data-action="yes"]');
  }
};
VIDEOS['10'] = {
  title: 'النسخ الاحتياطي والاستعادة',
  thumb: { title: 'النسخ الاحتياطي والاستعادة', at: 8 },
  shots: {
    0: { card: true },
    1: { prep: async (b) => goRoute(b, '#/settings?tab=data'),
      app: async (c) => { await c.at(1.5); await c.scroll('[data-act="backup"]', { offset: 260, wait: 800 }); await c.at(5); await c.tap('[data-act="backup"]'); } },
    2: { prep: async (b) => {
        await b.evaluate(saveSettings({ lastBackupAt: Date.now() - 10 * 86400000 }));
        await b.send('Page.reload', {}); await b.waitFor(`document.readyState === 'complete'`, 30000); await b.settled(); await clean(b);
        await goRoute(b, '#/today');
      },
      app: async (c) => { await c.at(5); } },
    3: { prep: async (b) => { await modalGone(b); await goRoute(b, '#/settings?tab=data'); }, app: restoreShot('replace') },
    4: { prep: async (b) => { await modalGone(b); await goRoute(b, '#/settings?tab=data'); }, app: restoreShot('merge') },
    5: { card: true },
    6: { outro: true },
  },
};
const PHONE_ONLY = {
  '02': 'installing is the phone browser\'s own UI (Chrome ⋮ / Safari share sheet): film it on a phone',
  '08': 'two phones joining a sync group (and scanning each other\'s QR): film it on phones; `shots.mjs --sync` covers the «إضافة جهاز» still',
};

// ---------------------------------------------------------------- record one video -------------------------------
/** The timeline: [{ kind: 'intro'|'app'|'card'|'outro', start, dur, caption, items?, line?, shot? }] (seconds). */
function timeline(script, spec) {
  const tl = [{ kind: 'intro', start: 0, dur: INTRO }];
  script.scenes.forEach((s, i) => {
    const sh = spec.shots[i] || { card: true };
    const kind = sh.outro ? 'outro' : sh.app ? 'app' : 'card';
    const items = kind === 'card' && s.caption.includes(' · ') ? s.caption.split(' · ').map((x) => x.trim()) : null;
    const line = kind === 'outro' ? (s.caption.split(' — ')[0] || '').trim() : '';
    tl.push({ kind, start: INTRO + s.t0, dur: s.t1 - s.t0, caption: s.caption, items, line, shot: i, screen: s.screen });
  });
  if (tl.at(-1).kind !== 'outro') tl.push({ kind: 'outro', start: INTRO + script.scenes.at(-1).t1, dur: OUTRO, caption: '', line: '' });
  return tl;
}

async function record(script, spec, tl, dir) {
  const notes = [];
  const scanFirst = spec.scan ? tl.find((x) => x.shot === spec.scan[0]) : null;
  const scanLast = spec.scan ? tl.find((x) => x.shot === spec.scan[1]) : null;
  let flags = [];
  if (spec.scan) {
    const gs = scanFirst.start - INTRO; const ge = scanLast.start - INTRO + scanLast.dur;
    ({ flags } = await scanFeed(spec.plan, gs, ge, spec.absent));
  }
  else if (spec.camera) ({ flags } = await portalFeed(spec.camera));
  const b = await session({ flags, seed: spec.seed !== false, hash: spec.hash || '#/today', prep: (b) => b.evaluate(ABSENT_JS(spec.absent || [])) });
  const frames = join(dir, 'frames');
  mkdirSync(frames, { recursive: true });
  const rec = recorder(b, frames);
  await b.send('Page.setInterceptFileChooserDialog', { enabled: true }); // «اختيار ملف»: the file is set over CDP
  try {
    await rec.start();
    let groupT0 = null;
    if (spec.scan) {
      const nav0 = Date.now();
      await b.evaluate(`location.hash = '#/scan'; true`);
      if (!await b.waitFor(`!!document.querySelector('.scan-stage.is-live')`, 15000)) throw new Error('the camera did not start');
      await clean(b);
      groupT0 = nav0 + LEAD * 1000;
      if (Date.now() > groupT0) notes.push(`camera start took ${((Date.now() - nav0) / 1000).toFixed(1)} s (> lead ${LEAD} s): scans may be late`);
    }
    for (const seg of tl) {
      if (seg.kind !== 'app') continue;
      const sh = spec.shots[seg.shot];
      const inScan = spec.scan && seg.shot >= spec.scan[0] && seg.shot <= spec.scan[1];
      if (!inScan && sh.prep) await sh.prep(b);
      // in the scan group the shots follow each other on the camera's clock; elsewhere a shot starts when ready
      const t0 = inScan ? groupT0 + (seg.start - scanFirst.start) * 1000 : Date.now() + 120;
      if (!inScan) { await rec.poke(); await sleep(120); }
      seg.wall = t0 / 1000;
      const c = actions(b, t0);
      try {
        await c.at(0);
        await sh.app(c);
      } catch (err) {
        if (err instanceof Skip) throw err;
        notes.push(`shot ${seg.shot + 1}: ${err.message}`);
      }
      const over = (Date.now() - t0) / 1000 - seg.dur;
      if (over > 0.05) notes.push(`shot ${seg.shot + 1} ran ${over.toFixed(1)} s over its ${seg.dur} s: cut`);
      await c.at(seg.dur + 0.05);
      await rec.poke();
    }
    await sleep(200);
    await rec.stop();
    const banner = spec.scan ? await b.evaluate(`document.querySelector('[data-scan-count]')?.textContent || ''`).catch(() => '') : '';
    if (banner) notes.push(`«حضر اليوم» counter at the end: ${banner}`);
  } finally { await b.close(); }
  return { frames: rec.frames, notes };
}

// ---------------------------------------------------------------- layers (HTML → PNG) ----------------------------
async function renderLayers(r, script, spec, tl, dir) {
  const L = {};
  const transparent = (on) => r.b.send('Emulation.setDefaultBackgroundColorOverride', on ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {});
  const shot = async (params, w, h, file, { clear = false, scale = 1 } = {}) => {
    await transparent(clear);
    await r.render('video', params, w, h, file, { scale });
    return r.b.evaluate('window.__layout || null');
  };
  // phone-size cards for the raw clip (390×844 at 2×)
  for (const [i, seg] of tl.entries()) {
    if (seg.kind === 'app') continue;
    seg.screens = [];
    const steps = seg.items ? seg.items.length : 1;
    for (let k = 0; k < steps; k++) {
      const f = join(dir, `screen-${i}-${k}.png`);
      await shot({ mode: 'screen', fmt: 'screen', kind: seg.kind === 'card' ? 'text' : seg.kind, caption: seg.caption, items: seg.items, upto: k, line: seg.line }, PHONE.w, PHONE.h, f, { scale: PHONE.scale });
      seg.screens.push(f);
    }
  }
  for (const [fmt, w, h] of [['9x16', 1080, 1920], ['16x9', 1920, 1080]]) {
    const F = L[fmt] = { w, h, caps: {}, cards: {} };
    F.bg = join(dir, `${fmt}-bg.png`);
    F.layout = await shot({ mode: 'bg', fmt, title: spec.title }, w, h, F.bg);
    F.fg = join(dir, `${fmt}-fg.png`);
    await shot({ mode: 'fg', fmt }, w, h, F.fg, { clear: true });
    for (const [i, seg] of tl.entries()) {
      if (seg.kind === 'app') {
        if (!seg.caption) continue;
        F.caps[i] = join(dir, `${fmt}-cap-${i}.png`);
        await shot({ mode: 'caption', fmt, caption: seg.caption }, w, h, F.caps[i], { clear: true });
      } else {
        F.cards[i] = [];
        const steps = seg.items ? seg.items.length : 1;
        for (let k = 0; k < steps; k++) {
          const f = join(dir, `${fmt}-card-${i}-${k}.png`);
          await shot({ mode: 'card', fmt, kind: seg.kind === 'card' ? 'text' : seg.kind, caption: seg.caption, items: seg.items, upto: k, line: seg.line }, w, h, f);
          F.cards[i].push(f);
        }
      }
    }
    // the clip's mask: rounded corners of the screen
    F.mask = join(dir, `${fmt}-mask.png`);
    const { w: mw, h: mh, r: mr } = F.layout;
    run('magick', ['-size', `${mw}x${mh}`, 'xc:black', '-fill', 'white', '-draw', `roundrectangle 0,0 ${mw - 1},${mh - 1} ${mr},${mr}`, F.mask]);
  }
  await transparent(false);
  return L;
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${cmd} failed: ${(r.stderr || '').slice(-3000)}`);
  return r.stdout;
}

// ---------------------------------------------------------------- raw clip ---------------------------------------
/** Sample the recording at 30 fps on the timeline (last frame at or before each instant), cards for the rest. */
function encodeRaw(tl, frames, dir, out) {
  const total = tl.at(-1).start + tl.at(-1).dur;
  const N = Math.round(total * FPS);
  const entries = []; // [file, frames]
  const push = (file) => { const last = entries.at(-1); if (last && last[0] === file) last[1]++; else entries.push([file, 1]); };
  // cards as JPEG, like the screencast frames
  const jpg = new Map();
  const asJpg = (png) => { if (!jpg.has(png)) { const j = png.replace(/\.png$/, '.jpg'); run('magick', [png, '-quality', '92', j]); jpg.set(png, j); } return jpg.get(png); };
  let fi = 0;
  for (let n = 0; n < N; n++) {
    const t = n / FPS;
    const seg = tl.find((s) => t >= s.start - 1e-6 && t < s.start + s.dur - 1e-6) || tl.at(-1);
    if (seg.kind === 'app') {
      const wall = seg.wall + (t - seg.start);
      while (fi + 1 < frames.length && frames[fi + 1].t <= wall) fi++;
      while (fi > 0 && frames[fi].t > wall) fi--;
      push(frames[fi].file);
    } else {
      const steps = seg.screens.length;
      const k = Math.min(steps - 1, Math.floor(((t - seg.start) / seg.dur) * steps));
      push(asJpg(seg.screens[k]));
    }
  }
  // one numbered link per output frame: exact timing (the concat demuxer drops the first image of mixed inputs)
  const seq = join(dir, 'seq');
  mkdirSync(seq, { recursive: true });
  let i = 0;
  for (const [file, k] of entries) for (let j = 0; j < k; j++) symlinkSync(file, join(seq, `${String(i++).padStart(6, '0')}.jpg`));
  run('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(seq, '%06d.jpg'),
    '-vf', `scale=${PHONE.w * PHONE.scale}:${PHONE.h * PHONE.scale}:flags=lanczos:out_range=tv,fps=${FPS},format=yuv420p`, '-t', total.toFixed(3),
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-r', String(FPS), '-color_range', 'tv', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', out]);
  return total;
}

// ---------------------------------------------------------------- composition ------------------------------------
function compose(tl, F, raw, out, total) {
  const { x, y, w, h, bar } = F.layout;
  const inputs = ['-loop', '1', '-framerate', String(FPS), '-t', total.toFixed(3), '-i', F.bg, '-i', raw,
    '-loop', '1', '-framerate', String(FPS), '-t', total.toFixed(3), '-i', F.mask,
    '-loop', '1', '-framerate', String(FPS), '-t', total.toFixed(3), '-i', F.fg];
  const sh = h - bar;
  // the clip under a status strip of its own top colour (the top rows averaged), rounded, into the screen
  let fc = `[1:v]scale=${w}:${sh}:flags=lanczos,split[s1][s2];[s2]crop=iw:6:0:0,scale=1:1:flags=area,scale=${w}:${bar}:flags=neighbor[strip];[strip][s1]vstack,format=rgba[scr];`
    + `[2:v]format=gray[mk];[scr][mk]alphamerge[scrm];[0:v][scrm]overlay=${x}:${y}:shortest=1[v0];[v0][3:v]overlay=0:0[v1];`;
  let cur = 'v1';
  let k = 4;
  let n = 1;
  const over = (file, a, b, fade = 0.22) => {
    const d = b - a;
    inputs.push('-loop', '1', '-framerate', String(FPS), '-t', d.toFixed(3), '-i', file);
    const fi = Math.min(fade, d / 3);
    const fadeIn = a < 0.01 ? '' : `,fade=t=in:st=0:d=${fi.toFixed(3)}:alpha=1`;
    const fadeOut = b > total - 0.01 ? '' : `,fade=t=out:st=${(d - fi).toFixed(3)}:d=${fi.toFixed(3)}:alpha=1`;
    fc += `[${k}:v]format=rgba${fadeIn}${fadeOut},setpts=PTS+${a.toFixed(3)}/TB[o${k}];[${cur}][o${k}]overlay=0:0:eof_action=pass:enable='between(t,${a.toFixed(3)},${(b - 0.001).toFixed(3)})'[v${++n}];`;
    cur = `v${n}`; k++;
  };
  for (const [i, seg] of tl.entries()) {
    const a = seg.start, b = seg.start + seg.dur;
    if (seg.kind === 'app') { if (F.caps[i]) over(F.caps[i], a + 0.12, b - 0.08); continue; }
    const cards = F.cards[i];
    cards.forEach((file, j) => {
      const s = a + (seg.dur * j) / cards.length, e = a + (seg.dur * (j + 1)) / cards.length;
      // first step fades in, later steps cut in place (only the next item lights up), the last fades out
      over(file, s, e, cards.length > 1 ? (j === 0 ? 0.25 : 0.001) : 0.25);
    });
  }
  fc += `[${cur}]scale=out_range=tv,format=yuv420p[out]`;
  writeFileSync(out + '.filter.txt', fc);
  run('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex_script', out + '.filter.txt', '-map', '[out]',
    '-t', total.toFixed(3), '-r', String(FPS), '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-movflags', '+faststart', '-an', out]);
  rmSync(out + '.filter.txt', { force: true });
}

// ---------------------------------------------------------------- subtitles --------------------------------------
function checkSrt(file, total) {
  const txt = readFileSync(file, 'utf8');
  const times = [...txt.matchAll(/(\d\d):(\d\d):(\d\d),(\d{3}) --> (\d\d):(\d\d):(\d\d),(\d{3})/g)]
    .map((m) => [m.slice(1, 5), m.slice(5, 9)].map(([H, M, S, ms]) => +H * 3600 + +M * 60 + +S + +ms / 1000));
  const issues = [];
  if (times.length && times[0][0] < INTRO - 0.01) issues.push(`first cue at ${times[0][0]} s is inside the ${INTRO} s intro (not retimed?)`);
  if (times.length && times.at(-1)[1] > total + 0.01) issues.push(`last cue ends at ${times.at(-1)[1]} s, after the clip (${total} s)`);
  return issues;
}

// ---------------------------------------------------------------- main ---------------------------------------------
const ids = (opt.only ? [...opt.only] : readdirSync(SCRIPTS).filter((f) => /^\d\d-.*\.md$/.test(f)).map((f) => f.slice(0, 2)))
  .map((s) => s.padStart(2, '0'));
const done = [];
const skipped = [];
const server = opt.args['compose-only'] ? { stop() {} } : await ensureServer(opt.base, opt.root);
let r = null;
try {
  for (const nn of ids) {
    if (PHONE_ONLY[nn]) { skipped.push(`${nn}: ${PHONE_ONLY[nn]}`); log(`– ${nn} skipped: ${PHONE_ONLY[nn]}`); continue; }
    const spec = VIDEOS[nn];
    if (!spec) { skipped.push(`${nn}: no shots driven yet (add it to VIDEOS in video.mjs)`); log(`– ${nn} skipped: no entry in VIDEOS`); continue; }
    const script = readScript(nn);
    const name = `${nn}-${script.slug}`;
    const dir = mkdtempSync(join(TMP, `${nn}-`));
    const tl = timeline(script, spec);
    const total = tl.at(-1).start + tl.at(-1).dur;
    log(`\n=== ${name} (${total} s, ${tl.filter((s) => s.kind === 'app').length} app shots) ===`);
    for (const seg of tl) if (seg.kind === 'card') log(`  · shot ${seg.shot + 1} (${seg.start - INTRO}–${seg.start - INTRO + seg.dur} s) is a text card${/لقطة واقعية|يد |أيدٍ/.test(seg.screen) ? ' (real footage in the script: replace it if you film it)' : ''}`);
    const rawFile = join(OUT, `${name}-raw.mp4`);
    try {
      r ??= await renderer({ chrome: opt.chrome, port: opt.cdpPort });
      const layers = await renderLayers(r, script, spec, tl, dir);
      if (opt.args['compose-only']) {
        if (!existsSync(rawFile)) throw new Error(`${rawFile} is missing: run without --compose-only first`);
      } else {
        await r.close(); r = null; // one browser at a time
        const { frames, notes } = await record(script, spec, tl, dir);
        for (const n of notes) log('  !', n);
        if (frames.length < 10) throw new Error('too few frames recorded');
        encodeRaw(tl, frames, dir, rawFile);
        rmSync(join(dir, 'frames'), { recursive: true, force: true });
        log(`  ✓ ${name}-raw.mp4 (${frames.length} screencast frames)`);
      }
      if (!opt.args['raw-only']) {
        for (const fmt of ['9x16', '16x9']) {
          compose(tl, layers[fmt], rawFile, join(OUT, `${name}-${fmt}.mp4`), total);
          log(`  ✓ ${name}-${fmt}.mp4`);
        }
        // thumbnail: a still of the raw clip in the YouTube thumbnail template
        const still = join(dir, 'still.png');
        run('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(spec.thumb.at), '-i', rawFile, '-frames:v', '1', still]);
        r ??= await renderer({ chrome: opt.chrome, port: opt.cdpPort });
        await r.render('social', { kind: 'thumb', title: spec.thumb.title, shots: [pathToFileURL(still).href], bars: [pixel(still, 4, 4) || '#0B1B33'] }, 1280, 720, join(OUT, `${name}-thumb.png`));
        log(`  ✓ ${name}-thumb.png`);
      }
      const srt = join(SCRIPTS, script.srt);
      if (existsSync(srt)) {
        copyFileSync(srt, join(OUT, `${name}.ar.srt`));
        for (const i of checkSrt(srt, total)) log('  ! srt:', i);
        log(`  ✓ ${name}.ar.srt`);
      }
      done.push(name);
    } catch (err) {
      if (err instanceof Skip) { skipped.push(`${nn}: ${err.message}`); log(`– ${nn} skipped: ${err.message}`); }
      else { skipped.push(`${nn}: FAILED ${err.message}`); log(`✗ ${nn}: ${err.stack}`); }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
} finally {
  if (r) await r.close();
  server.stop();
  rmSync(TMP, { recursive: true, force: true });
}
log(`\n${done.length} video(s) in ${OUT}: ${done.join(', ') || '—'}`);
if (skipped.length) log('Skipped:\n  ' + skipped.join('\n  '));
