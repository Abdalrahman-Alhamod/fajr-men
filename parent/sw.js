// The parent portal's service worker (scope parent/): precaches only the portal (its page, modules, jsQR and the fonts
// and icons it uses), so a parent's phone never downloads the supervisor app. VERSION follows the app's
// (js/version.js; tests/sw-assets.test.js checks they match). A new version takes over at once: the portal has no
// data of its own to migrate and no update prompt.
// Paths are relative to this file, so the portal also works under a GitHub Pages subpath (/<repo>/parent/).

const VERSION = 'v1.11.0';
// The cache name includes the scope path: the app (scope ./) and other copies on one origin keep their own caches.
const SCOPE_PATH = new URL(self.registration.scope).pathname;
const PREFIX = `fajr-portal-${SCOPE_PATH}-`;
const CACHE = PREFIX + VERSION;

// Every file the portal loads. tests/sw-assets.test.js fails if a module the portal imports is missing here, or if an
// app-only file (the shell, IndexedDB, SheetJS) is listed.
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  '../css/app.css',
  '../css/parent.css',
  '../css/mosque.css',
  '../fonts/plex-arabic-400.woff2',
  '../fonts/plex-arabic-500.woff2',
  '../fonts/plex-arabic-700.woff2',
  '../fonts/plex-latin-400.woff2',
  '../fonts/plex-latin-500.woff2',
  '../fonts/plex-latin-700.woff2',
  '../icons/icon.svg',
  '../icons/portal-apple-touch-icon.png',
  '../icons/portal-192.png',
  '../icons/portal-512.png',
  '../icons/portal.svg',
  '../js/core/attendance.js',
  '../js/core/dates.js',
  '../js/core/format.js',
  '../js/core/honor.js',
  '../js/core/ids.js',
  '../js/core/mosque-page.js',
  '../js/core/mosque-logo.js',
  '../js/core/parent.js',
  '../js/core/qr-payload.js',
  '../js/core/social-links.js',
  '../js/core/sync-code.js',
  '../js/core/sync-crypto.js',
  '../js/parent/camera.js',
  '../js/parent/main.js',
  '../js/parent/view.js',
  '../js/mosque/view.js',
  '../vendor/jsQR.js',
];

const scopeUrl = (path) => new URL(path, self.registration.scope).href;
const ASSET_URLS = new Set(ASSETS.map(scopeUrl));

// Self-heal: a precached file that went missing is fetched and put back.
function fetchAndHeal(event, cache, req, key) {
  return fetch(req).then((res) => {
    if (res.ok && !res.redirected && ASSET_URLS.has(key)) event.waitUntil(cache.put(key, res.clone()).catch(() => {}));
    return res;
  });
}

self.addEventListener('install', (event) => {
  // `cache: 'reload'` bypasses the HTTP cache so a new VERSION never precaches stale files.
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(ASSETS.map((a) => new Request(scopeUrl(a), { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // the sync server and anything cross-origin: network only
  if (url.pathname.includes('/tests/')) return;

  // The portal is one page (its routes live in the hash).
  if (req.mode === 'navigate' && (url.pathname === SCOPE_PATH || url.pathname === SCOPE_PATH + 'index.html')) {
    const key = scopeUrl('./index.html');
    event.respondWith(caches.open(CACHE).then((cache) => cache.match(key)
      .then((hit) => (hit && hit.redirected
        ? new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers: hit.headers })
        : hit) || fetchAndHeal(event, cache, req, key))));
    return;
  }

  event.respondWith(caches.open(CACHE).then((cache) => cache.match(req)
    .then((hit) => hit || fetchAndHeal(event, cache, req, url.href))));
});
