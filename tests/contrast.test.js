// Accessibility guard: colour contrast (WCAG 2.1 AA) of the design tokens in css/app.css, in both themes.
// Text tokens need ≥ 4.5:1 on every surface they are used on; the focus ring (a UI part) needs ≥ 3:1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contrastRatio } from '../js/core/format.js';

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'css', 'app.css'), 'utf8');
function block(selector) {
  const i = css.indexOf(`${selector} {`);
  assert.ok(i >= 0, `${selector} block not found`);
  return css.slice(i, css.indexOf('\n}', i));
}
const tokens = (b) => Object.fromEntries([...b.matchAll(/(--c-[\w-]+):\s*(#[0-9A-Fa-f]{6})\b/g)].map((m) => [m[1], m[2]]));
const LIGHT = tokens(block(':root'));
const DARK = { ...LIGHT, ...tokens(block('[data-theme="dark"]')) };
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const ratio = (a, b) => contrastRatio(rgb(a), rgb(b));

const TEXT = ['--c-text', '--c-muted', '--c-faint', '--c-accent', '--c-present-text', '--c-absent-text', '--c-wa-text', '--c-info', '--c-warn'];
const SURFACES = ['--c-bg', '--c-surface', '--c-surface-2', '--c-elevated'];

for (const [name, t] of [['light', LIGHT], ['dark', DARK]]) {
  test(`contrast ${name}: text tokens ≥ 4.5:1 on every surface`, () => {
    const bad = [];
    for (const fg of TEXT) for (const bg of SURFACES) {
      assert.ok(t[fg] && t[bg], `missing token ${fg} or ${bg}`);
      const r = ratio(t[fg], t[bg]);
      if (r < 4.5) bad.push(`${fg} on ${bg}: ${r.toFixed(2)}`);
    }
    // inputs and rank badges sit on --c-bg-2: their text (value, muted)
    for (const fg of ['--c-text', '--c-muted']) if (ratio(t[fg], t['--c-bg-2']) < 4.5) bad.push(`${fg} on --c-bg-2`);
    assert.deepEqual(bad, []);
  });
  test(`contrast ${name}: focus ring ≥ 3:1 against the page and cards`, () => {
    for (const bg of SURFACES) assert.ok(ratio(t['--c-focus'], t[bg]) >= 3, `--c-focus on ${bg}: ${ratio(t['--c-focus'], t[bg]).toFixed(2)}`);
  });
}

test('contrast: filled buttons and status cells keep their label readable', () => {
  const white = '#FFFFFF';
  assert.ok(ratio(white, LIGHT['--c-present-strong']) >= 4.5, 'white on --c-present-strong (present calendar day)');
  assert.ok(ratio(white, LIGHT['--c-absent-strong']) >= 4.5, 'white on --c-absent-strong (danger button)');
  assert.ok(ratio(LIGHT['--c-wa-ink'], LIGHT['--c-wa']) >= 4.5, 'WhatsApp button ink');
  for (const stop of ['#F6C35A', '#F2B544', '#F08A6B']) assert.ok(ratio(LIGHT['--c-on-accent'], stop) >= 4.5, `primary button ink on ${stop}`);
});
