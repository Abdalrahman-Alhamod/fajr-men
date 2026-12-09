// Social images (profile, cover, banner, link previews, store graphic) from marketing/tools/templates/social.html.
//
//   node marketing/tools/social.mjs [--only github,og] [--thumb-title "عنوان الفيديو"] [--guides] [--cdp-port 9790]
//
// Input: marketing/assets/screens/ (scan-dark, honor-top-dark, today-light; run shots.mjs first) and
// marketing/brand/logo-*.svg. Output: marketing/assets/social/*.png. --guides draws the safe areas (for checking;
// do not publish those). --thumb-title renders the YouTube thumbnail with a real title (default: a placeholder).
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { options, MKT } from './lib/browser.mjs';
import { renderer, pixel } from './lib/render.mjs';

const opt = options();
const SCREENS = join(MKT, 'assets', 'screens');
const OUT = join(MKT, 'assets', 'social');
mkdirSync(OUT, { recursive: true });

const shot = (name) => { const f = join(SCREENS, `${name}.png`); return existsSync(f) ? f : null; };
const pick = (...names) => names.map(shot).filter(Boolean);

const IMAGES = [
  { name: 'github', file: 'github-social-1280x640.png', kind: 'wide', w: 1280, h: 640, shots: ['scan-dark', 'honor-top-dark'] },
  { name: 'og', file: 'og-1200x630.png', kind: 'wide', w: 1200, h: 630, shots: ['scan-dark', 'today-light'] },
  { name: 'play', file: 'play-feature-1024x500.png', kind: 'wide', w: 1024, h: 500, shots: ['scan-dark', 'honor-top-dark'] },
  // Facebook shows the middle of the cover on phones: the text stays in the centred 1200×470.
  { name: 'facebook-cover', file: 'facebook-cover-1640x624.png', kind: 'cover', w: 1640, h: 624, safe: [1200, 470], shots: ['scan-dark', 'honor-top-dark'] },
  { name: 'facebook-profile', file: 'facebook-profile-720x720.png', kind: 'profile', w: 720, h: 720, shots: [] },
  { name: 'youtube-banner', file: 'youtube-banner-2560x1440.png', kind: 'banner', w: 2560, h: 1440, safe: [1546, 423], shots: [] },
  { name: 'youtube-thumb', file: 'youtube-thumb-template-1280x720.png', kind: 'thumb', w: 1280, h: 720, shots: ['scan-dark'] },
];

const r = await renderer({ chrome: opt.chrome, port: opt.cdpPort });
const done = [];
try {
  for (const im of IMAGES) {
    if (opt.only && !opt.only.has(im.name)) continue;
    const files = pick(...im.shots);
    if (files.length < Math.min(1, im.shots.length)) { console.log(`  – ${im.file}: screenshots missing (run shots.mjs)`); continue; }
    const params = { kind: im.kind, safe: im.safe, guides: !!opt.args.guides,
      shots: files.map((f) => pathToFileURL(f).href), bars: files.map((f) => pixel(f, 6, 6)),
      title: im.kind === 'thumb' && typeof opt.args['thumb-title'] === 'string' ? opt.args['thumb-title'] : undefined };
    await r.render('social', params, im.w, im.h, join(OUT, im.file));
    done.push(im.file);
    console.log('  ✓', im.file);
  }
} finally { await r.close(); }
console.log(`\n${done.length} images written to ${OUT}`);
