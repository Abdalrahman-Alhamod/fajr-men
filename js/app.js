// App entry: boots the repository, applies the theme, renders the shell and runs the hash router.

import { initRepo, getSettings, listStudents, requestPersistence, DB_CLOSED_TEXT } from './data/repo.js';
import { h, icon, mount, emptyState, toast } from './ui/dom.js';
import { createBackupBanner } from './ui/backup-banner.js';
import { setPageTitle, getLeaveGuard, setLeaveGuard } from './ui/shell.js';
import { logoUrl, plateClass, APP_NAME } from './ui/brand.js';
import { setPhotoDisplay } from './ui/avatar.js';
import { matchRoute, DEFAULT_HASH } from './routes.js';
import { createRouter } from './router.js';
import { registerServiceWorker } from './ui/pwa.js';
import { startSync } from './data/sync.js';
import { createSyncIndicator } from './ui/sync-status.js';
import { onScannerChange, isScanner } from './ui/sync-gate.js';
import { landOnSetup } from './core/setup.js';

export { APP_VERSION } from './version.js';

export const appState = { settings: null };

// ---------- navigation ----------

// Ordered by use: the two daily screens first (RTL: under the right thumb). A «ماسح» device gets only the
// `scanner` items; honor and reports stay reachable from the «المزيد» row at the bottom of اليوم.
const NAV = [
  { id: 'scan', href: '#/scan', label: 'المسح', icon: 'scan', scanner: true },
  { id: 'today', href: '#/today', label: 'اليوم', icon: 'calendar', scanner: true },
  { id: 'students', href: '#/students', label: 'الطلاب', icon: 'users', scanner: true },
  { id: 'honor', href: '#/honor', label: 'الشرف', longLabel: 'لوحة الشرف', icon: 'trophy' },
  { id: 'reports', href: '#/reports', label: 'التقارير', icon: 'report' },
  // Desktop-only (mobile reaches settings from the top-bar gear; cards from students/settings).
  { id: 'cards', href: '#/cards', label: 'بطاقات QR', icon: 'print', extra: true },
  { id: 'settings', href: '#/settings', label: 'الإعدادات', icon: 'settings', extra: true },
];

// ---------- theme ----------

const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function applyTheme() {
  const pref = appState.settings?.theme || 'auto';
  const dark = pref === 'dark' || (pref !== 'light' && !!darkQuery?.matches);
  const theme = dark ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#0B1B33' : '#F7F4EF');
  try { localStorage.setItem('fajr-theme', pref); } catch { /* storage may be unavailable */ }
}
darkQuery?.addEventListener?.('change', () => applyTheme());

// Views that save settings announce it (ui/backup-flow.js) so theme/branding apply at once.
const banner = createBackupBanner();
let syncIndicator = null; // the header dot (ui/sync-status.js), created once the repository is open
window.addEventListener('fajr:settings', (e) => {
  const prevBackup = appState.settings?.lastBackupAt ?? null;
  if (e.detail) appState.settings = { ...e.detail };
  applyTheme();
  renderBrand();
  if ((appState.settings?.lastBackupAt ?? null) !== prevBackup) banner.check();
});
window.addEventListener('fajr:data', () => banner.check());
// Another tab upgraded/deleted the database: this tab's connection is closed (repo.js), so ask for a reload.
window.addEventListener('fajr:db-closed', () => {
  toast(DB_CLOSED_TEXT, 'warn', { sticky: true, action: { label: 'إعادة التحميل', onClick: () => location.reload() } });
});

// ---------- shell ----------

// Brand area (side rail; the top bar shows the mark on phones):
//  logo set   → the logo (white rounded plate), mosque name as the title, «رجال الفجر» as the small product line;
//  name only  → app mark, «رجال الفجر», mosque name underneath;   neither → app mark, «رجال الفجر», tagline.
let brandLogoSrc = null;
let brandPaint = 0;

function markImg(size) {
  return brandLogoSrc
    ? h('img', { class: ['brand-mark brand-logo brand-mark-sm', plateClass(brandLogoSrc)], src: brandLogoSrc, alt: '', width: size, height: size })
    : h('img', { class: 'brand-mark brand-mark-sm', src: 'icons/icon.svg', alt: '', width: size, height: size });
}

async function renderBrand() {
  const id = ++brandPaint;
  const s = appState.settings || {};
  const logo = s.mosqueLogo instanceof Blob ? s.mosqueLogo : null;
  let src = null;
  try { src = await logoUrl(logo); } catch (err) { console.error(err); }
  if (id !== brandPaint) return; // a newer settings change is already painting
  brandLogoSrc = src;
  const name = (s.mosqueName || '').trim();
  const mark = document.getElementById('brand-mark');
  const title = document.getElementById('brand-name');
  const sub = document.getElementById('brand-mosque');
  document.getElementById('nav-brand')?.classList.toggle('has-logo', !!src);
  if (mark) {
    mark.src = src || 'icons/icon.svg';
    mark.classList.toggle('brand-logo', !!src);
    mark.classList.toggle('plate-dark', !!plateClass(src));
    mark.alt = src && !name ? 'شعار المسجد' : ''; // with a name the logo is decorative (the name is right beside it)
  }
  if (title) title.textContent = src && name ? name : APP_NAME;
  if (sub) sub.textContent = src ? (name ? APP_NAME : 'سجل حضور صلاة الفجر') : name || 'سجل حضور صلاة الفجر';
  // phones: the top-bar mark (only present when the view has no back button)
  const small = document.querySelector('#topbar-start img.brand-mark');
  if (small) small.replaceWith(markImg(32));
}

function renderNav() {
  const items = document.getElementById('nav-items');
  if (!items) return;
  const scanner = isScanner();
  mount(items, NAV.filter((n) => n.extra || n.scanner || !scanner).map((n) => h('a', {
    href: n.href,
    class: ['nav-item', n.extra && 'nav-extra'],
    'data-nav': n.id,
  },
  h('span', { class: 'nav-icon' }, icon(n.icon)),
  h('span', { class: 'nav-label' }, n.label),
  n.longLabel ? h('span', { class: 'nav-label-long' }, n.longLabel) : null)));
}

let shownRoute = null; // the route the chrome was last drawn for

function markNav() {
  for (const a of document.querySelectorAll('.nav-item')) {
    const active = a.dataset.nav === shownRoute?.nav;
    a.classList.toggle('is-active', active);
    if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}

// The backup reminder never covers the dawn viewfinder, and a «ماسح» never sees it (the group's data lives on the
// main device). Elsewhere it shows when due.
function updateBanner() {
  banner.setSuppressed(shownRoute?.view === 'scan' || isScanner());
}

function updateChrome(route, params) {
  shownRoute = route;
  markNav();
  updateBanner();
  const start = document.getElementById('topbar-start');
  const end = document.getElementById('topbar-end');
  if (start) {
    const back = typeof route.back === 'function' ? route.back(params) : route.back;
    mount(start, back
      ? h('a', { href: back, class: 'btn btn-icon btn-ghost', 'aria-label': 'رجوع', title: 'رجوع' }, icon('back'))
      : markImg(32));
  }
  if (end) {
    mount(end, syncIndicator?.el, h('a', {
      href: '#/settings', class: ['btn btn-icon btn-ghost topbar-settings', route.nav === 'settings' && 'is-active'],
      'aria-label': 'الإعدادات', title: 'الإعدادات',
    }, icon('settings')));
  }
  setPageTitle(route.title);
}

// ---------- router ----------

function renderRouteError(root) {
  mount(root, h('div', { class: 'view-inner' }, h('section', { class: 'page' }, h('div', { class: 'card' },
    emptyState({
      icon: 'alert',
      title: 'تعذّر فتح الصفحة',
      text: 'حدث خطأ غير متوقع. حاول مرة أخرى.',
      action: h('button', { type: 'button', class: 'btn btn-primary', onClick: () => navigate(location.hash || DEFAULT_HASH) }, 'إعادة المحاولة'),
    })))));
}

let router = null;

let asking = false;
async function route(e) {
  if (!router) return;
  // A view with unsaved changes (setLeaveGuard) may keep the user: the address goes back while it asks.
  const guard = getLeaveGuard();
  if (guard && e?.oldURL) {
    const target = location.hash;
    const back = new URL(e.oldURL).hash;
    if (back === target) return;
    if (asking) { history.replaceState(null, '', back); return; } // one question at a time
    history.replaceState(null, '', back);
    asking = true;
    let leave = false;
    try { leave = await guard(); } finally { asking = false; }
    if (!leave) return;
    setLeaveGuard(null);
    history.replaceState(null, '', target);
  }
  return router.route();
}

/** Navigate to a hash such as '#/student/AB12'. Re-renders when it is already the current hash. */
export function navigate(hash) {
  const target = hash.startsWith('#') ? hash : '#' + hash;
  if (location.hash === target) route();
  else location.hash = target;
}

// ---------- boot ----------

// Dev helper: `?seed=1` on localhost inserts demo data (only into an empty database), then drops the flag.
// `?seed=perf` (localhost only) REPLACES the database with 1000 students × 365 days (tests/perf/perf.mjs).
async function maybeSeed() {
  const url = new URL(location.href);
  const seed = url.searchParams.get('seed');
  if (seed !== '1' && seed !== 'perf') return;
  if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
    try {
      const { seedDemoData, seedPerfData } = await import('./dev-seed.js');
      if (seed === 'perf') {
        const r = await seedPerfData();
        appState.settings = await getSettings();
        console.info(`dev perf seed: ${r.students} students, ${r.records} records`);
      } else {
        const n = await seedDemoData();
        if (n) console.info(`dev seed: ${n} students`);
      }
    } catch (err) {
      console.error('dev seed failed', err);
    }
  }
  url.searchParams.delete('seed');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
}

function renderFatal() {
  document.body.replaceChildren(h('div', { class: 'fatal', role: 'alert' },
    h('div', { class: 'fatal-card' },
      h('span', { class: 'fatal-icon' }, icon('alert', 32)),
      h('h1', null, 'تعذّر تشغيل التطبيق'),
      h('p', null, 'لا يمكن حفظ البيانات على هذا الجهاز حالياً، لذلك لا يمكن تسجيل الحضور.'),
      h('p', { class: 'muted' }, 'غالباً يكون السبب استخدام التصفح الخاص (المتخفي) أو منع المتصفح لتخزين بيانات المواقع. افتح التطبيق في نافذة عادية، أو اسمح بتخزين البيانات من إعدادات المتصفح، ثم أعد المحاولة.'),
      h('button', { type: 'button', class: 'btn btn-primary btn-block', onClick: () => location.reload() }, 'إعادة المحاولة'))));
}

// First run: a new install opened on its start address goes to «تجهيز البرنامج» (core/setup.js has the exact rule).
// The cheap checks go first: a deep link, a dismissed setup or a «ماسح» reads no students here.
async function maybeLandOnSetup(search) {
  const guard = { hash: location.hash, search, scanner: isScanner(), dismissed: !!appState.settings?.setupDismissed, hasStudents: false };
  if (!landOnSetup(guard)) return;
  try {
    if (!landOnSetup({ ...guard, hasStudents: (await listStudents()).length > 0 })) return;
  } catch (err) { console.error(err); return; }
  history.replaceState(null, '', location.pathname + location.search + '#/setup');
}

async function boot() {
  const launchSearch = location.search; // before maybeSeed drops a ?seed flag
  try {
    await initRepo();
    appState.settings = await getSettings();
    setPhotoDisplay(appState.settings.photoDisplay);
  } catch (err) {
    console.error('storage unavailable', err);
    renderFatal();
    return;
  }
  await maybeSeed();
  // The header dot (hidden while sync is off); sync itself starts once the first view is on screen.
  syncIndicator = createSyncIndicator();
  await syncIndicator.ready; // the duplicates gate knows this device's role before the first view reads it
  applyTheme();
  await renderBrand();
  renderNav();
  await maybeLandOnSetup(launchSearch); // the role is known (syncIndicator.ready), the first view is not drawn yet
  const root = document.getElementById('view');
  router = createRouter({
    match: matchRoute,
    load: (r) => import(`./views/${r.view}.js`),
    root,
    fallbackHash: DEFAULT_HASH,
    beforeRender: updateChrome,
    afterRender() {
      if (!root.contains(document.activeElement)) root.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    },
    onError: (err, r) => renderRouteError(r),
  });
  window.addEventListener('hashchange', route);
  // An edit-only screen (the student form, import, quick photos) follows a change to or from «ماسح» at once: the
  // scanner notice, or the screen itself.
  onScannerChange(() => {
    renderNav();
    markNav();
    updateBanner();
    if (matchRoute(location.hash)?.route.edit) router.route();
  });
  requestPersistence(); // best effort, once per launch
  root.before(banner.el);
  // Suppressed before the first check: a launch onto the scan screen never flashes the reminder.
  shownRoute = (matchRoute(location.hash) || matchRoute(DEFAULT_HASH))?.route ?? null;
  updateBanner();
  banner.check();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') banner.check();
  });
  await route();
  // Sync (opt-in): installs its triggers and runs once; with no group stored it does nothing. A successful run also
  // publishes the parent pages (a supervisor's device, not a «ماسح» scanner; at most every 30 minutes).
  startSync({ publish: true });
}

// index.html shows «حدّث نظام الجهاز أو المتصفح» on browsers older than the minimum (iOS 15.4); nothing boots.
if (!window.fajrUnsupported) {
  registerServiceWorker(); // offline + update flow; skipped inside iframes/tests
  boot();
}
