// Guards offline mode: every file the app needs must be precached by sw.js, and sw.js VERSION must
// match APP_VERSION (js/version.js) so a release bump reaches phones and shows in Settings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8');

// Files deliberately NOT precached: dev-only (loaded on localhost with ?seed=1 / ?seed=perf) or never loaded.
const EXCLUDED = new Set(['js/dev-seed.js', 'js/types.js']); // types.js: JSDoc typedefs only
// Docs/licence files that ship in a folder but are not loaded by the app.
const IGNORED_EXT = /\.(md|txt)$/i;

function assets() {
  const m = sw.match(/const ASSETS\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(m, 'ASSETS array not found in sw.js');
  return [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(join(ROOT, rel)).isDirectory()) out.push(...walk(rel));
    else out.push(rel);
  }
  return out;
}

test('every ASSETS entry is relative and exists', () => {
  const list = assets();
  assert.ok(list.length > 10);
  assert.equal(new Set(list).size, list.length, 'duplicate entries');
  for (const a of list) {
    assert.ok(a.startsWith('./'), `not relative: ${a}`);
    if (a === './') continue;
    assert.ok(existsSync(join(ROOT, a)), `listed but missing: ${a}`);
  }
});

test('app shell, start URL and manifest are precached', () => {
  const list = assets();
  for (const a of ['./', './index.html', './manifest.webmanifest']) assert.ok(list.includes(a), `missing ${a}`);
});

test('every file under js/ css/ vendor/ fonts/ icons/ is precached (except dev-only)', () => {
  const list = new Set(assets().map((a) => a.slice(2)));
  for (const dir of ['js', 'css', 'vendor', 'fonts', 'icons']) {
    for (const f of walk(dir)) {
      if (EXCLUDED.has(f) || IGNORED_EXT.test(f)) continue;
      assert.ok(list.has(f), `not precached: ${f}`);
    }
  }
  for (const f of EXCLUDED) assert.ok(!list.has(f), `dev-only file must not be precached: ${f}`);
});

test('sw.js VERSION equals APP_VERSION', () => {
  const swVer = sw.match(/const VERSION\s*=\s*'([^']+)'/)?.[1];
  const appVer = readFileSync(join(ROOT, 'js/version.js'), 'utf8').match(/APP_VERSION\s*=\s*'([^']+)'/)?.[1];
  assert.ok(swVer, 'VERSION not found in sw.js');
  assert.equal(swVer, appVer);
});

test('manifest has the required fields', () => {
  const m = JSON.parse(readFileSync(join(ROOT, 'manifest.webmanifest'), 'utf8'));
  assert.equal(m.name, 'رجال الفجر');
  assert.equal(m.short_name, 'رجال الفجر');
  assert.equal(m.lang, 'ar');
  assert.equal(m.dir, 'rtl');
  assert.equal(m.start_url, './#/scan');
  assert.equal(m.scope, './');
  assert.equal(m.display, 'standalone');
  assert.equal(m.background_color, '#0B1B33');
  assert.equal(m.theme_color, '#0B1B33');
  // Separate entries per purpose ("any maskable" in one entry makes some launchers crop the "any" icon).
  for (const size of ['192x192', '512x512']) {
    for (const purpose of ['any', 'maskable']) {
      const ic = m.icons.find((i) => i.sizes === size && i.purpose === purpose);
      assert.ok(ic, `icon ${size} ${purpose}`);
      assert.ok(existsSync(join(ROOT, ic.src)), `icon file ${ic.src}`);
    }
  }
  for (const ic of m.icons) assert.ok(!/\s/.test(ic.purpose || 'any'), `one purpose per entry: ${ic.src} "${ic.purpose}"`);
});

test('manifest shortcuts: «المسح», «تقرير اليوم», «لوحة الشرف», in scope, with precached icons', () => {
  const m = JSON.parse(readFileSync(join(ROOT, 'manifest.webmanifest'), 'utf8'));
  assert.ok(Array.isArray(m.shortcuts), 'shortcuts');
  assert.deepEqual(m.shortcuts.map((s) => [s.name, s.url]),
    [['المسح', './#/scan'], ['تقرير اليوم', './#/today'], ['لوحة الشرف', './#/honor']]);
  const list = new Set(assets().map((a) => a.slice(2)));
  for (const s of m.shortcuts) {
    assert.ok(typeof s.short_name === 'string' && s.short_name.length > 0 && s.short_name.length <= 12, `short_name of ${s.name}`);
    assert.ok(s.url.startsWith(m.scope), `${s.name} in scope`);
    assert.ok(Array.isArray(s.icons) && s.icons.length, `${s.name} icons`);
    for (const ic of s.icons) {
      assert.ok(existsSync(join(ROOT, ic.src)), `icon file ${ic.src}`);
      assert.ok(list.has(ic.src), `icon precached ${ic.src}`);
      assert.ok(/^\d+x\d+$/.test(ic.sizes) && parseInt(ic.sizes, 10) >= 96, `icon size ${ic.sizes}`);
    }
  }
});

test('the parent page is precached and never answered with the app shell', () => {
  const list = assets();
  for (const a of ['./parent.html', './css/parent.css', './js/parent/main.js']) assert.ok(list.includes(a), `missing ${a}`);
  const nav = sw.slice(sw.indexOf("if (req.mode === 'navigate')"), sw.indexOf('event.respondWith(caches.open(CACHE).then((cache) => cache.match(req)'));
  assert.match(nav, /url\.pathname === root \|\| url\.pathname === root \+ 'index\.html'/);
  assert.ok(!/parent/.test(nav.replace(/\/\/.*$/gm, '')), 'the shell branch must not take parent.html');
});

test('cache name is scoped to the app path (several apps can share a github.io origin)', () => {
  assert.match(sw, /new URL\(self\.registration\.scope\)\.pathname/);
  assert.match(sw, /const CACHE = PREFIX \+ VERSION/);
  assert.ok(!/key\.startsWith\('fajr-'\)/.test(sw), 'activate must not delete other apps\' caches');
});

test('SW self-heals: a cache miss for one of the ASSETS is fetched and put back', () => {
  assert.match(sw, /const ASSET_URLS = new Set\(ASSETS\.map\(scopeUrl\)\)/);
  assert.match(sw, /cache\.put\(key, res\.clone\(\)\)/);
  assert.match(sw, /hit \|\| fetchAndHeal\(event, cache, req, url\.href\)/);
});

// ---------- the parent portal (parent/sw.js, scope parent/) ----------

const portalSw = readFileSync(join(ROOT, 'parent/sw.js'), 'utf8');
function portalAssets() {
  const m = portalSw.match(/const ASSETS\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(m, 'ASSETS array not found in parent/sw.js');
  return [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
}
/** Repo-relative paths of the static imports of a module, recursively (the portal's whole module graph). */
function importClosure(entry) {
  const seen = new Set();
  const visit = (rel) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    const src = readFileSync(join(ROOT, rel), 'utf8');
    for (const m of src.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+'([^']+)'/gm)) {
      visit(relative(ROOT, join(ROOT, dirname(rel), m[1])).split('\\').join('/'));
    }
  };
  visit(entry);
  return seen;
}

test('portal SW: every entry exists, VERSION equals APP_VERSION, cache scoped to the portal', () => {
  const list = portalAssets();
  assert.equal(new Set(list).size, list.length, 'duplicate entries');
  for (const a of list) {
    assert.ok(a.startsWith('./') || a.startsWith('../'), `not relative: ${a}`);
    if (a === './') continue;
    assert.ok(existsSync(join(ROOT, 'parent', a)), `listed but missing: ${a}`);
  }
  for (const a of ['./', './index.html', './manifest.webmanifest', '../css/app.css', '../css/parent.css', '../vendor/jsQR.js']) {
    assert.ok(list.includes(a), `missing ${a}`);
  }
  const ver = portalSw.match(/const VERSION\s*=\s*'([^']+)'/)?.[1];
  const appVer = readFileSync(join(ROOT, 'js/version.js'), 'utf8').match(/APP_VERSION\s*=\s*'([^']+)'/)?.[1];
  assert.equal(ver, appVer);
  assert.match(portalSw, /const PREFIX = `fajr-portal-\$\{SCOPE_PATH\}-`/);
  assert.ok(!/key\.startsWith\('fajr-'\)/.test(portalSw), "activate must not delete the app's caches");
});

test('portal SW: precaches the whole module graph of the portal and nothing of the app', () => {
  const list = new Set(portalAssets().filter((a) => a.startsWith('../')).map((a) => a.slice(3)));
  const graph = importClosure('js/parent/main.js');
  for (const f of graph) assert.ok(list.has(f), `portal module not precached: ${f}`);
  for (const f of graph) assert.ok(!/^js\/(data|ui|views)\/|^js\/(app|router|routes)\.js$/.test(f), `the portal imports an app module: ${f}`);
  for (const f of list) {
    assert.ok(!/^js\/(data|ui|views)\/|^js\/(app|router|routes)\.js$|xlsx|qrcode/.test(f), `app-only file in the portal cache: ${f}`);
    if (f.startsWith('js/')) assert.ok(graph.has(f), `precached but never imported: ${f}`);
  }
  // the fonts app.css declares and the icons the portal page and manifest use
  for (const m of readFileSync(join(ROOT, 'css/app.css'), 'utf8').matchAll(/url\('\.\.\/(fonts\/[^']+)'\)/g)) assert.ok(list.has(m[1]), `font ${m[1]}`);
  const page = readFileSync(join(ROOT, 'parent/index.html'), 'utf8');
  for (const m of page.matchAll(/(?:href|src)="\.\.\/([^"]+)"/g)) assert.ok(list.has(m[1]), `page asset ${m[1]}`);
  const manifest = JSON.parse(readFileSync(join(ROOT, 'parent/manifest.webmanifest'), 'utf8'));
  for (const ic of manifest.icons) assert.ok(list.has(ic.src.replace(/^\.\.\//, '')), `manifest icon ${ic.src}`);
});

test('portal manifest: its own name, start_url and scope ./, id, icons; the app SW caches the portal page too', () => {
  const m = JSON.parse(readFileSync(join(ROOT, 'parent/manifest.webmanifest'), 'utf8'));
  assert.equal(m.name, 'بوابة الأهل — رجال الفجر');
  assert.equal(m.short_name, 'بوابة الأهل');
  assert.deepEqual([m.start_url, m.scope, m.id, m.lang, m.dir, m.display], ['./', './', './', 'ar', 'rtl', 'standalone']);
  for (const size of ['192x192', '512x512']) {
    for (const purpose of ['any', 'maskable']) {
      const ic = m.icons.find((i) => i.sizes === size && i.purpose === purpose);
      assert.ok(ic && existsSync(join(ROOT, 'parent', ic.src)), `icon ${size} ${purpose}`);
    }
  }
  const page = readFileSync(join(ROOT, 'parent/index.html'), 'utf8');
  assert.match(page, /<link rel="manifest" href="manifest\.webmanifest">/);
  assert.ok(!/js\/app\.js|xlsx|qrcode\.js/.test(page), 'the portal page loads nothing of the app');
  const app = assets();
  for (const a of ['./parent.html', './parent/', './parent/index.html', './parent/manifest.webmanifest']) assert.ok(app.includes(a), `app SW: ${a}`);
  assert.ok(!app.includes('./parent/sw.js'), 'a worker script is never precached');
  // parent.html is a redirect to the portal that keeps the query and the hash
  assert.match(readFileSync(join(ROOT, 'parent.html'), 'utf8'), /location\.replace\('parent\/' \+ location\.search \+ location\.hash\)/);
});
