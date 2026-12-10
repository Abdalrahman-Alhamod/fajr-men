// Check the public pages (about/, guides/, privacy.html, mosque/) offline: every local link, image, stylesheet, video and
// in-page anchor resolves; every <img> has width, height and alt. External links are listed, not fetched.
//
//   node marketing/tools/check-site.mjs
//
// A screenshot slot whose image does not exist yet (an <img> with the onerror that hides its figure) is a warning
// («pending»), not an error: site-images.mjs fills it after shots.mjs has run on a version that has that screen.
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { ROOT } from './lib/browser.mjs';

const PAGES = ['about/index.html', 'privacy.html', 'guides/index.html', 'guides/mosque.html', 'guides/scanner.html',
  'guides/parent.html', 'guides/kit.html', 'mosque/index.html'];

const SITE = 'https://abdalrahman-alhamod.github.io/fajr-men/';
const errors = [];
const warnings = [];
const external = new Set();
const idsCache = new Map();

const ids = (file) => {
  if (!idsCache.has(file)) idsCache.set(file, new Set([...readFileSync(file, 'utf8').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])));
  return idsCache.get(file);
};

for (const page of PAGES) {
  const file = join(ROOT, page);
  if (!existsSync(file)) { errors.push(`${page}: missing page`); continue; }
  const html = readFileSync(file, 'utf8');
  const urls = [];
  for (const m of html.matchAll(/<(a|link|img|source|script|video)\b([^>]*)>/gi)) {
    const [tag, attrs] = [m[1].toLowerCase(), m[2]];
    const get = (n) => new RegExp(`\\s${n}="([^"]*)"`, 'i').exec(attrs)?.[1];
    for (const n of ['href', 'src']) { const v = get(n); if (v !== undefined) urls.push({ tag, url: v, attrs }); }
    const set = get('srcset');
    if (set) for (const part of set.split(',')) urls.push({ tag, url: part.trim().split(/\s+/)[0], attrs });
    if (tag === 'img') {
      for (const n of ['width', 'height', 'alt']) if (get(n) === undefined) errors.push(`${page}: <img src="${get('src')}"> has no ${n}`);
    }
    if (tag === 'a' && get('href') === undefined && !/data-site=/.test(attrs) && !/\sid=/.test(attrs)) errors.push(`${page}: <a> without href`);
  }
  for (const { tag, url: raw, attrs } of urls) {
    // The site's own absolute URLs (canonical, Open Graph) are checked as local files.
    const url = raw.startsWith(SITE) ? (relative(dirname(file), join(ROOT, raw.slice(SITE.length))) || '.') + (raw.endsWith('/') ? '/' : '') : raw;
    if (/^(https?:|mailto:|tel:)/.test(url)) { external.add(url); continue; }
    if (url === '' ) { errors.push(`${page}: empty ${tag} url`); continue; }
    const [path, hash] = url.split('#');
    let target = path ? resolve(dirname(file), decodeURI(path.split('?')[0])) : file;
    if (existsSync(target) && statSync(target).isDirectory()) target = join(target, 'index.html');
    if (!existsSync(target)) {
      // An <img> that hides its figure on error, or the dark <source> of a light image that is pending too.
      const pending = (tag === 'img' && /onerror=/.test(attrs))
        || (tag === 'source' && /-dark\.webp$/.test(target) && !existsSync(target.replace(/-dark\.webp$/, '-light.webp')));
      (pending ? warnings : errors).push(`${page}: ${tag} → ${url}${pending ? ' (pending screenshot)' : ' (missing)'}`);
      continue;
    }
    if (hash && target.endsWith('.html') && !ids(target).has(hash)) errors.push(`${page}: #${hash} not found in ${relative(ROOT, target)}`);
  }
}

console.log(`checked ${PAGES.length} pages`);
if (warnings.length) console.log(`\n${warnings.length} pending:\n  ${[...new Set(warnings)].join('\n  ')}`);
console.log(`\nexternal links (not fetched):\n  ${[...external].sort().join('\n  ')}`);
if (errors.length) { console.log(`\n${errors.length} errors:\n  ${errors.join('\n  ')}`); process.exit(1); }
console.log('\nno errors');
