// Render the HTML templates (marketing/tools/templates/*.html) to PNG at an exact pixel size with headless
// Chromium, from file:// (no server needed). Parameters go in the URL hash as JSON.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { launch, sleep, MKT } from './browser.mjs';

export const TEMPLATES = join(MKT, 'tools', 'templates');

export async function renderer({ chrome, port }) {
  const b = await launch({ chrome, port, flags: ['--allow-file-access-from-files'] });
  return {
    b,
    /** Render templates/<name>.html with `params` at w×h CSS px (scale 1 = exact pixels) into `out`. */
    async render(name, params, w, h, out, { scale = 1 } = {}) {
      await b.viewport(w, h, { scale, mobile: false });
      const url = pathToFileURL(join(TEMPLATES, `${name}.html`)).href + '#' + encodeURIComponent(JSON.stringify({ ...params, w, h }));
      await b.goto('about:blank');
      await b.goto(url);
      if (!await b.waitFor('window.__ready === true', 20000)) throw new Error(`${name}: template not ready`);
      await sleep(150);
      await b.screenshot(out);
    },
    close: () => b.close(),
  };
}

/** Pixel colour at (x, y) of a PNG, as #RRGGBB (ImageMagick). */
export function pixel(file, x = 6, y = 6) {
  const r = spawnSync('magick', [file, '-format', `%[hex:u.p{${x},${y}}]`, 'info:'], { encoding: 'utf8' });
  const hex = (r.stdout || '').trim().slice(0, 6);
  return /^[0-9A-Fa-f]{6}$/.test(hex) ? '#' + hex : null;
}
