// Service worker: precaches every app file so the app works fully offline after the first visit.
// Releasing an update: bump VERSION here AND APP_VERSION in js/version.js (tests/sw-assets.test.js checks
// they match). Phones then download the new files and show the "يوجد تحديث" toast.
// Every path is relative to this file, so the app also works under a GitHub Pages subpath (/<repo>/).

const VERSION = 'v1.11.0';
// Cache names include the scope path: several apps can share one origin (e.g. <user>.github.io/<repo>/).
const SCOPE_PATH = new URL(self.registration.scope).pathname;
const PREFIX = `fajr-${SCOPE_PATH}-`;
const CACHE = PREFIX + VERSION;

// Every file the app loads. tests/sw-assets.test.js fails if a file under js/ css/ vendor/ fonts/ icons/
// is missing here (js/dev-seed.js is intentionally left out: dev-only, localhost).
const ASSETS = [
  './',
  './index.html',
  './parent.html',
  './parent/',
  './parent/index.html',
  './parent/manifest.webmanifest',
  './manifest.webmanifest',
  './css/app.css',
  './css/parent.css',
  './css/mosque.css',
  './fonts/plex-arabic-400.woff2',
  './fonts/plex-arabic-500.woff2',
  './fonts/plex-arabic-700.woff2',
  './fonts/plex-latin-400.woff2',
  './fonts/plex-latin-500.woff2',
  './fonts/plex-latin-700.woff2',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon.svg',
  './icons/portal-apple-touch-icon.png',
  './icons/portal-192.png',
  './icons/portal-512.png',
  './icons/portal.svg',
  './js/app.js',
  './js/core/attendance.js',
  './js/core/backup.js',
  './js/core/card-layouts.js',
  './js/core/cards-new.js',
  './js/core/dates.js',
  './js/core/format.js',
  './js/core/honor.js',
  './js/core/ids.js',
  './js/core/mosque-page.js',
  './js/core/mosque-logo.js',
  './js/core/merge.js',
  './js/core/pages.js',
  './js/core/parent.js',
  './js/core/pdf.js',
  './js/core/pow.js',
  './js/core/qr-payload.js',
  './js/core/report.js',
  './js/core/scan-gate.js',
  './js/core/search.js',
  './js/core/setup.js',
  './js/core/names.js',
  './js/core/social.js',
  './js/core/social-links.js',
  './js/core/student-import.js',
  './js/core/sync-code.js',
  './js/core/sync-crypto.js',
  './js/core/sync-join.js',
  './js/core/whatsapp.js',
  './js/core/zip.js',
  './js/data/db.js',
  './js/data/parent-publish.js',
  './js/data/repo.js',
  './js/data/repo-sync.js',
  './js/data/sync-api.js',
  './js/data/sync.js',
  './js/parent/camera.js',
  './js/parent/main.js',
  './js/parent/view.js',
  './js/mosque/main.js',
  './js/mosque/view.js',
  './js/router.js',
  './js/routes.js',
  './js/ui/avatar.js',
  './js/ui/backup-banner.js',
  './js/ui/backup-flow.js',
  './js/ui/board-canvas.js',
  './js/ui/board-pages.js',
  './js/ui/brand.js',
  './js/ui/card-export.js',
  './js/ui/dom.js',
  './js/ui/duplicates.js',
  './js/ui/excel.js',
  './js/ui/feedback.js',
  './js/ui/image.js',
  './js/ui/period-picker.js',
  './js/ui/pwa.js',
  './js/ui/qr.js',
  './js/ui/scanner.js',
  './js/ui/share.js',
  './js/ui/share-pages.js',
  './js/ui/shell.js',
  './js/ui/sync-gate.js',
  './js/ui/sync-status.js',
  './js/ui/whatsapp-share.js',
  './js/version.js',
  './js/views/cards.js',
  './js/views/honor.js',
  './js/views/install.js',
  './js/views/reports.js',
  './js/views/scan.js',
  './js/views/settings.js',
  './js/views/settings-sync.js',
  './js/views/setup.js',
  './js/views/student-detail.js',
  './js/views/student-form.js',
  './js/views/student-import.js',
  './js/views/students.js',
  './js/views/quick-photos.js',
  './js/views/today.js',
  './vendor/jsQR.js',
  './vendor/qrcode.js',
  './vendor/xlsx.mini.min.js',
];

const scopeUrl = (path) => new URL(path, self.registration.scope).href;
const ASSET_URLS = new Set(ASSETS.map(scopeUrl));

// Self-heal: a precached file can go missing (storage pressure, a partially evicted cache). When one of the
// ASSETS misses, fetch it and put it back, so the next offline launch still has every file.
function fetchAndHeal(event, cache, req, key) {
  return fetch(req).then((res) => {
    if (res.ok && !res.redirected && ASSET_URLS.has(key)) {
      event.waitUntil(cache.put(key, res.clone()).catch(() => {}));
    }
    return res;
  });
}

self.addEventListener('install', (event) => {
  // `cache: 'reload'` bypasses the HTTP cache so a new VERSION never precaches stale files.
  event.waitUntil(caches.open(CACHE).then((cache) =>
    cache.addAll(ASSETS.map((a) => new Request(a, { cache: 'reload' })))));
  // No skipWaiting() here: a new version waits until the user taps "تحديث" (see js/app.js).
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      // This app's older versions, plus the early unscoped format ('fajr-v1').
      if ((key.startsWith(PREFIX) && key !== CACHE) || /^fajr-v[^/]*$/.test(key)) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never handle cross-origin requests
  if (url.pathname.includes('/tests/')) return; // test pages and fixtures always go to the network

  // The app is a single page with hash routes: any navigation to the app root serves the cached shell. Other pages
  // (parent.html, the parent portal parent/ before its own worker takes over) are served as themselves, from the cache
  // below.
  if (req.mode === 'navigate') {
    const root = new URL(self.registration.scope).pathname;
    if (url.pathname === root || url.pathname === root + 'index.html') {
      const key = scopeUrl('./index.html');
      event.respondWith(caches.open(CACHE).then((cache) => cache.match(key)
        // A redirected response cannot answer a navigation: re-wrap it.
        .then((hit) => (hit && hit.redirected
          ? new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers: hit.headers })
          : hit) || fetchAndHeal(event, cache, req, key))));
      return;
    }
  }

  event.respondWith(caches.open(CACHE).then((cache) => cache.match(req)
    .then((hit) => hit || fetchAndHeal(event, cache, req, url.href))));
});
