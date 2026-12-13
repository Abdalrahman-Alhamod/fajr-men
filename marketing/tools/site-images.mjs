// Refresh the images and small generated files of the public pages (about/, guides/) from marketing/assets.
//
//   node marketing/tools/site-images.mjs [--root <checkout>]
//
// Run it after `node marketing/tools/all.mjs` (the screenshots, mockups, social images and GIF). It writes:
//   about/img/   og.png (copy of assets/social/og-1200x630.png), scan-demo.mp4 + scan-demo.webp (poster) from
//                assets/gif/scan-demo.gif, and the four «يوم في البرنامج» screens as WebP.
//   guides/img/  every screenshot the guides use, by its shots.mjs name: {name}-{light,dark}.webp, plus
//                cards-sheet-front.webp, cards-sheet-back.webp and card-back.webp (one card cut from the back sheet),
//                app-qr.svg and portal-qr.svg (the app's and «بوابة الأهل»'s addresses, drawn with the app's own QR
//                code).
//   guides/files/students-template.xlsx  the app's own import template (js/ui/excel.js buildTemplateWorkbook).
// And it stamps the app version (js/version.js) into the pages' [data-app-version] and the JSON-LD.
//
// A screenshot that does not exist yet (for example the 1.7/1.8 screens before shots.mjs has run on that version)
// is reported as «pending»; the page hides that slot until the image is there. Needs ImageMagick 7 (`magick`) and
// ffmpeg. `--root` is the checkout whose js/ and vendor/ are used for the template, QR and version (default: this one).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { ROOT, MKT, parseArgs } from './lib/browser.mjs';

const args = parseArgs();
const APP = args.root ? resolve(String(args.root)) : ROOT; // the app checkout for the template, the QR and the version
const ASSETS = join(MKT, 'assets');
const ABOUT_IMG = join(ROOT, 'about', 'img');
const GUIDE_IMG = join(ROOT, 'guides', 'img');
const GUIDE_FILES = join(ROOT, 'guides', 'files');
const APP_URL = 'https://abdalrahman-alhamod.github.io/fajr-men/';
for (const d of [ABOUT_IMG, GUIDE_IMG, GUIDE_FILES]) mkdirSync(d, { recursive: true });

const pending = [];
let written = 0;

/** PNG → WebP at `width` px (never upscaled). */
function webp(src, out, width, extra = []) {
  execFileSync('magick', [src, ...extra, '-resize', `${width}x>`, '-strip', '-quality', '80', '-define', 'webp:method=6', out]);
  written++;
}

/** {name}-{light,dark}.png from assets/screens → {dir}/{name}-{light,dark}.webp. */
function screen(name, dir, width = 540) {
  for (const theme of ['light', 'dark']) {
    const src = join(ASSETS, 'screens', `${name}-${theme}.png`);
    if (!existsSync(src)) { pending.push(`${name}-${theme}`); continue; }
    webp(src, join(dir, `${name}-${theme}.webp`), width);
  }
}

// ---- about/ ----
copyFileSync(join(ASSETS, 'social', 'og-1200x630.png'), join(ABOUT_IMG, 'og.png'));
written++;
for (const name of ['scan', 'today', 'honor-top', 'parent', 'portal']) screen(name, ABOUT_IMG, 520);

const gif = join(ASSETS, 'gif', 'scan-demo.gif');
if (existsSync(gif)) {
  const mp4 = join(ABOUT_IMG, 'scan-demo.mp4');
  rmSync(mp4, { force: true });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', gif, '-movflags', '+faststart', '-pix_fmt', 'yuv420p',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-crf', '26', '-preset', 'slow', '-an', mp4]);
  // The poster: a frame where a scan is already green (about a third in), so the still says what the video does.
  // Taken from the MP4 (the GIF's frames are partial, optimised deltas).
  const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4]).toString()) || 3;
  const still = join(ABOUT_IMG, '.poster.png');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(dur / 3), '-i', mp4, '-frames:v', '1', still]);
  webp(still, join(ABOUT_IMG, 'scan-demo.webp'), 360);
  rmSync(still, { force: true });
  written++;
} else pending.push('gif/scan-demo.gif');

// ---- guides/ ----
for (const name of ['scan', 'today', 'today-more', 'honor-top', 'honor-participants', 'share', 'student', 'import',
  'cards', 'cards-new', 'students-tools', 'setup-empty', 'setup-half', 'setup-done', 'scanner-today', 'sync-scanner',
  'parent', 'portal', 'honor-40', 'mosque-page']) screen(name, GUIDE_IMG);

for (const name of ['cards-sheet-front', 'cards-sheet-back']) {
  const src = join(ASSETS, 'screens', `${name}.png`);
  if (!existsSync(src)) { pending.push(name); continue; }
  webp(src, join(GUIDE_IMG, `${name}.webp`), 770);
}
// One card back (the top-right card of the A4 back sheet: standard size, 10 per sheet), for the guides.
{
  const src = join(ASSETS, 'screens', 'cards-sheet-back.png');
  if (existsSync(src)) {
    const [w, h] = execFileSync('magick', ['identify', '-format', '%w %h', src]).toString().split(' ').map(Number);
    const crop = `${Math.round(w * 0.262)}x${Math.round(h * 0.283)}+${Math.round(w * 0.628)}+${Math.round(h * 0.03)}`;
    webp(src, join(GUIDE_IMG, 'card-back.webp'), 400, ['-crop', crop, '+repage']);
  }
}

// ---- generated with the app's own code ----
const runVendor = (file) => vm.runInThisContext(readFileSync(join(APP, 'vendor', file), 'utf8'), { filename: file });
runVendor('qrcode.js');
runVendor('xlsx.mini.min.js');
const { qrSvg } = await import(pathToFileURL(join(APP, 'js', 'ui', 'qr.js')).href);
writeFileSync(join(GUIDE_IMG, 'app-qr.svg'), qrSvg(APP_URL, 8));
writeFileSync(join(GUIDE_IMG, 'portal-qr.svg'), qrSvg(APP_URL + 'parent/', 8));
written += 2;
const excel = await import(pathToFileURL(join(APP, 'js', 'ui', 'excel.js')).href);
writeFileSync(join(GUIDE_FILES, 'students-template.xlsx'),
  globalThis.XLSX.write(excel.buildTemplateWorkbook(), { type: 'buffer', bookType: 'xlsx' }));
written++;

// ---- the version in the pages ----
const version = /APP_VERSION\s*=\s*'v?([^']+)'/.exec(readFileSync(join(APP, 'js', 'version.js'), 'utf8'))?.[1];
if (version) {
  for (const page of ['about/index.html', 'privacy.html', 'guides/index.html', 'guides/mosque.html', 'guides/scanner.html',
    'guides/parent.html', 'guides/kit.html']) {
    const file = join(ROOT, page);
    if (!existsSync(file)) continue;
    const before = readFileSync(file, 'utf8');
    const after = before
      .replace(/(<span data-app-version>)[^<]*(<\/span>)/g, `$1${version}$2`)
      .replace(/("softwareVersion":\s*")[^"]*(")/g, `$1${version}$2`);
    if (after !== before) writeFileSync(file, after);
  }
}

console.log(`site images: ${written} files written${version ? `, version ${version} stamped` : ''}`);
if (pending.length) {
  console.log(`pending (no source yet; the pages hide these slots until a later run): ${pending.join(', ')}`);
}
