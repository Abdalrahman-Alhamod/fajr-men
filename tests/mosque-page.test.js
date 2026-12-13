import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeMosquePage, decodeMosquePage, mosquePageUrl, mosquePageFromText, LINK_CODES, MAX_NAME_CHARS,
} from '../js/core/mosque-page.js';
import { socialEntries, SOCIAL_KEYS, mosquePageHref } from '../js/core/social.js';

const LIVE = 'https://abdalrahman-alhamod.github.io/fajr-men/';
// A realistic full set: a long mosque name and every link kind, as a supervisor types them.
const FULL = {
  whatsapp: 'https://chat.whatsapp.com/KXz3Hd7aB1cD2eF3gH4iJ5',
  telegram: '@masjid_alrahman',
  facebook: 'https://www.facebook.com/masjid.alrahman.alkabir',
  phone: '0944 123 456',
};

test('mosque page: a realistic full set (name + every link) stays under 300 characters and round-trips', () => {
  const name = 'جامع الرحمن الكبير — حي الميدان';
  const entries = socialEntries(FULL, '963');
  assert.equal(entries.length, SOCIAL_KEYS.length, 'every link kind');
  const url = mosquePageUrl(LIVE, encodeMosquePage(name, entries));
  assert.ok(url.length < 300, `${url.length} chars: ${url}`);
  assert.ok(url.startsWith(`${LIVE}mosque/#`));
  assert.match(url.split('#')[1], /^[A-Za-z0-9_-]+$/, 'URL-safe base64');
  const back = mosquePageFromText(url);
  assert.equal(back.name, name);
  // the same labels, captions and addresses the app builds (Facebook comes back without its «www.»)
  const www = (list) => list.map((e) => ({ ...e, url: e.url.replace('://www.', '://') }));
  assert.deepEqual(www(back.entries), www(entries));
  assert.equal(back.entries.find((e) => e.key === 'phone').url, 'https://wa.me/963944123456');
});

test('mosque page: every link kind has a one-letter code; known addresses use the short form', () => {
  for (const k of SOCIAL_KEYS) assert.match(LINK_CODES[k], /^[a-z]$/, k);
  assert.equal(new Set(Object.values(LINK_CODES)).size, SOCIAL_KEYS.length);
  const short = encodeMosquePage('', socialEntries({ telegram: '@abcd' }));
  const long = encodeMosquePage('', socialEntries({ telegram: 'https://t.me/joinchat/AAAAAEXAMPLE' }));
  assert.ok(short.length < long.length);
  assert.equal(decodeMosquePage(long).entries[0].url, 'https://t.me/joinchat/AAAAAEXAMPLE', 'any other address kept whole');
  const fb = decodeMosquePage(encodeMosquePage('', socialEntries({ facebook: 'm.facebook.com/groups/12345/' })));
  assert.equal(fb.entries[0].url, 'https://facebook.com/groups/12345');
  const fbq = decodeMosquePage(encodeMosquePage('', socialEntries({ facebook: 'https://www.facebook.com/profile.php?id=1000' })));
  assert.equal(fbq.entries[0].url, 'https://facebook.com/profile.php?id=1000');
  const ch = decodeMosquePage(encodeMosquePage('', socialEntries({ whatsapp: 'https://whatsapp.com/channel/0029VaExample' })));
  assert.equal(ch.entries[0].url, 'https://whatsapp.com/channel/0029VaExample');
});

test('mosque page: no links gives the name only; an empty name stays empty', () => {
  assert.deepEqual(decodeMosquePage(encodeMosquePage('مسجد النور', [])), { name: 'مسجد النور', entries: [] });
  assert.deepEqual(decodeMosquePage(`#${encodeMosquePage('', [])}`), { name: '', entries: [] });
});

test('mosque page: names outside the Arabic block survive (Persian letters, emoji, Latin)', () => {
  for (const name of ['مسجد ڤیکی', 'Masjid Al-Noor 2', 'مسجد 🌙 النور', 'جامع «الإيمان» (الحي الشرقي)']) {
    assert.equal(decodeMosquePage(encodeMosquePage(name, [])).name, name);
  }
  assert.equal([...decodeMosquePage(encodeMosquePage('م'.repeat(500), [])).name].length, MAX_NAME_CHARS);
  assert.equal(decodeMosquePage(encodeMosquePage('a\nb‮c', [])).name, 'a b c', 'no line breaks or bidi controls');
});

test('mosque page: a bad or empty fragment is null; unsafe or unknown links are dropped', () => {
  for (const bad of ['', '#', '!!', 'AAAA', 'not base64 at all', 'Ag', null, undefined]) assert.equal(decodeMosquePage(bad), null, String(bad));
  // hand-made payloads: version 1, a name, then lines
  const enc = (s) => Buffer.from(s, 'latin1').toString('base64url');
  assert.deepEqual(decodeMosquePage(enc('\x01X\nWjavascript:alert(1)\nTt.me/x y\nFhttps://evil\nz123\npabc\nwshort')), { name: 'X', entries: [] });
  const ok = decodeMosquePage(enc('\x01X\nphttps://wa.me/1\np963944123456\np1234567'));
  assert.deepEqual(ok.entries.map((e) => e.url), ['https://wa.me/963944123456'], 'the first valid phone only, digits only');
  assert.equal(decodeMosquePage(enc('\x01\x1b\xff')), null, 'a broken escape');
  assert.equal(decodeMosquePage(enc('\x02X')), null, 'another version');
});

test('mosquePageFromText: only links to …/mosque/ with a valid fragment', () => {
  const frag = encodeMosquePage('مسجد', socialEntries({ telegram: '@abcd' }));
  assert.equal(mosquePageFromText(`https://example.org/x/mosque/#${frag}`).name, 'مسجد');
  assert.equal(mosquePageFromText(`http://127.0.0.1:8765/mosque/index.html#${frag}`).name, 'مسجد');
  assert.equal(mosquePageFromText(`  ${LIVE}mosque/#${frag}\n`).entries[0].key, 'telegram');
  for (const t of [`${LIVE}mosque/`, `${LIVE}parent/#${frag}`, `${LIVE}mosque/#garbage!`, `FAJR1|ABC123|x`, `${LIVE}mosques/#${frag}`, 5]) {
    assert.equal(mosquePageFromText(t), null, String(t));
  }
});

test('mosquePageHref: the live base when the app runs there, its own base elsewhere', () => {
  assert.ok(mosquePageHref(LIVE, 'م', {}).startsWith(`${LIVE}mosque/#`));
  assert.ok(mosquePageHref('http://192.168.1.5:8080/', 'م', {}).startsWith('http://192.168.1.5:8080/mosque/#'));
});
