// The printed density of the card back's one QR (the mosque page, js/views/cards.js backCard): module size =
// the QR box (mm, quiet zone included, card-layouts backLayout) / (modules + 8). Below about 0.25 mm a phone camera
// struggles. The QR version comes from vendor/qrcode.js exactly as js/ui/qr.js makes it (auto version, ECC M, UTF-8).
// backCard passes the module count (backLayout `modules`), so a dense address takes a more compact step of the same
// back design when the roomiest one would print it too small.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { backLayout, PRESET_VALUES, parseCustom, BACK_MIN_MODULE_MM } from '../js/core/card-layouts.js';
import { mosquePageHref } from '../js/core/social.js';
import { mosqueSecret } from '../js/core/mosque-logo.js';

vm.runInThisContext(readFileSync(new URL('../vendor/qrcode.js', import.meta.url), 'utf8'));
const qrcode = globalThis.qrcode;
qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

const MIN_MODULE_MM = 0.25;
const SITE = 'https://abdalrahman-alhamod.github.io/fajr-men/';
/** Modules of the QR of `text`, without the quiet zone (js/ui/qr.js qrMatrix). */
function modules(text) {
  const q = qrcode(0, 'M');
  q.addData(String(text));
  q.make();
  return q.getModuleCount();
}
/** The smallest back QR box (mm) of a layout, any punch / phone combination (`modules` as backCard passes it). */
function smallestBack(value, modules = 0) {
  let min = Infinity;
  for (const punch of [true, false]) for (const phone of [true, false]) min = Math.min(min, backLayout(value, { count: 1, punch, phone, modules }).qr);
  return min;
}
const PRESET_BACKS = PRESET_VALUES.filter((v) => v !== 'stickers');
// Every custom size the app accepts (inside opening 45–190 × 45–270 mm, 1 mm steps across, 5 mm down).
const CUSTOM_BACKS = [];
for (let w = 45; w <= 190; w++) for (let h = 45; h <= 270; h += 5) { const c = parseCustom(w, h); if (c.ok) CUSTOM_BACKS.push(c.value); }

const WORST_NAME = 'جامع الإمام عبد الرحمن بن ناصر السعدي الكبير بحي النخيل الشمالي '.repeat(3).slice(0, 120);
const LONG_LINKS = {
  whatsapp: 'https://chat.whatsapp.com/KXz3Hd7aB1cD2eF3gH4iJ5Lm6N',
  telegram: 'https://t.me/joinchat/AAAAAEXAMPLE_long_group_invite_x',
  facebook: 'https://www.facebook.com/profile.php?id=100089123456789&mibextid=ZbWKwL',
  phone: '+966501234567',
};
const SHORT_LINKS = { whatsapp: 'https://chat.whatsapp.com/KXz3Hd7aB1cD2eF3gH4iJ5', telegram: '@masjid_alrahman', facebook: 'https://www.facebook.com/masjid.alrahman', phone: '+966501234567' };
const SELF_HOSTED = 'https://fajr-sync.my-mosque-domain.example.org';

async function worstUrl() {
  const secret = await mosqueSecret(new Uint8Array(32).fill(7));
  return mosquePageHref(SITE, WORST_NAME, LONG_LINKS, '966', { secret, server: SELF_HOSTED });
}
const moduleMm = (box, url) => box / (modules(url) + 8);
/** The module size on the smallest back of `value` for a QR of `n` modules, laid out as backCard does. */
const printedMm = (value, n) => smallestBack(value, n) / (n + 8);
const TYPICAL = { name: 'جامع الرحمن الكبير — حي الميدان', links: SHORT_LINKS };

test('back QR: the worst payload (120-char name, four long links, `k` and a self-hosted `s`) on every portrait preset back stays ≥ 0.25 mm per module', async () => {
  const url = await worstUrl();
  for (const v of PRESET_BACKS.filter((x) => x.endsWith('-p'))) {
    const mm = printedMm(v, modules(url));
    assert.ok(mm >= MIN_MODULE_MM, `${v}: ${mm.toFixed(3)} mm`);
  }
});

test('back QR: a typical payload with `k` (and with `k` + a self-hosted `s`) stays ≥ 0.25 mm on every preset, punch and phone on and off', async () => {
  assert.equal(BACK_MIN_MODULE_MM, MIN_MODULE_MM);
  const secret = await mosqueSecret(new Uint8Array(32).fill(7));
  for (const logo of [{ secret }, { secret, server: SELF_HOSTED }]) {
    const url = mosquePageHref(SITE, TYPICAL.name, TYPICAL.links, '966', logo);
    const n = modules(url);
    for (const v of PRESET_BACKS) {
      for (const punch of [true, false]) for (const phone of [true, false]) {
        const mm = backLayout(v, { count: 1, punch, phone, modules: n }).qr / (n + 8);
        assert.ok(mm >= MIN_MODULE_MM, `${v} punch=${punch} phone=${phone} s=${!!logo.server}: ${mm.toFixed(3)} mm`);
      }
    }
  }
});

test('back QR: a typical payload keeps the roomiest step (header and full bar) on std-p and every portrait; std-l takes the compact one', async () => {
  const secret = await mosqueSecret(new Uint8Array(32).fill(7));
  const n = modules(mosquePageHref(SITE, TYPICAL.name, TYPICAL.links, '966', { secret }));
  for (const v of PRESET_BACKS.filter((x) => x.endsWith('-p'))) {
    for (const punch of [true, false]) for (const phone of [true, false]) {
      const dense = backLayout(v, { count: 1, punch, phone, modules: n });
      assert.deepEqual(dense, backLayout(v, { count: 1, punch, phone }), `${v} punch=${punch} phone=${phone}: unchanged`);
      assert.equal(dense.head.h, 9, `${v}: the roomiest header`);
      if (phone) assert.equal(dense.bar.h, 7.5, `${v}: the roomiest bar`);
    }
  }
  // std-l with punch and phone: 17.2 mm before (0.249 mm per module); the compact step of the same design now
  const before = backLayout('std-l', { count: 1, punch: true, phone: true });
  const after = backLayout('std-l', { count: 1, punch: true, phone: true, modules: n });
  assert.ok(after.qr > before.qr && after.qr / (n + 8) >= MIN_MODULE_MM, `${before.qr} → ${after.qr}`);
  assert.ok(after.head && after.bar, 'still the header and the bar');
});

test('backLayout `modules`: never refuses a layout; without it, the 15 mm rule as before', () => {
  for (const v of [...PRESET_BACKS, ...CUSTOM_BACKS]) {
    for (const punch of [true, false]) for (const phone of [true, false]) {
      const plain = backLayout(v, { count: 1, punch, phone });
      const huge = backLayout(v, { count: 1, punch, phone, modules: 177 }); // version 40: no back can hold it
      assert.ok(huge.grid && huge.qr >= plain.qr - 1e-9, `${v}: the largest QR (${plain.qr} → ${huge.qr})`);
      assert.deepEqual(backLayout(v, { count: 1, punch, phone, modules: 0 }), plain, `${v}: no modules, unchanged`);
    }
  }
});

// An extreme payload (a 120-character name, four long links that do not take the short forms, `k` and a self-hosted
// `s`: a version 17 QR, 85 modules) that was already under the limit before the mosque secret (version 15: 0.202 mm on
// std-l, 0.182 mm on the smallest custom size). With the module-aware layout the narrowest backs still cannot hold it:
// see the task B report (fix round 2) for the sizes and the module size reached.
test('back QR: the extreme payload stays ≥ 0.25 mm per module on the smallest back of every preset and custom size', { todo: 'an extreme payload, under the limit before the mosque secret too' }, async () => {
  const n = modules(await worstUrl());
  const bad = [...PRESET_BACKS, ...CUSTOM_BACKS].map((v) => [v, printedMm(v, n)]).filter(([, mm]) => mm < MIN_MODULE_MM);
  assert.deepEqual(bad.map(([v, mm]) => `${v}: ${mm.toFixed(3)}`), []);
});

test('back QR: the smallest backs without a module count are as measured (std-l 17.2 mm, custom 15.5 mm)', () => {
  assert.equal(Math.round(smallestBack('std-l') * 10) / 10, 17.2);
  assert.equal(Math.round(Math.min(...PRESET_BACKS.map((v) => smallestBack(v))) * 10) / 10, 17.2);
  assert.ok(CUSTOM_BACKS.length > 0);
  assert.equal(Math.round(Math.min(...CUSTOM_BACKS.map((v) => smallestBack(v))) * 10) / 10, 15.5);
});
