import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeMosquePage, decodeMosquePage, mosquePageUrl, mosquePageFromText, LINK_CODES, MAX_NAME_CHARS,
} from '../js/core/mosque-page.js';
import { socialEntries, SOCIAL_KEYS, mosquePageHref } from '../js/core/social.js';
import { mosqueSecret, mosqueIds, mosqueLinkOf, isMosqueSecret, fetchMosqueLogo } from '../js/core/mosque-logo.js';
import { encryptSnapshot } from '../js/core/parent.js';
import { DEFAULT_SYNC_SERVER } from '../js/core/sync-code.js';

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

// ---------- the mosque logo: the `k` (mosque secret) and `s` (server) lines, core/mosque-logo.js ----------

const KEY_A = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const KEY_B = Uint8Array.from({ length: 32 }, (_, i) => 200 - i);

test('mosque page: the mosque secret and a non-default server round-trip; without them the page is as before', async () => {
  const secret = await mosqueSecret(KEY_A);
  const entries = socialEntries(FULL, '963');
  const plain = decodeMosquePage(encodeMosquePage('مسجد', entries));
  assert.ok(!('secret' in plain) && !('server' in plain), 'an old-format fragment: no secret, no server');
  const withK = decodeMosquePage(encodeMosquePage('مسجد', entries, { secret }));
  assert.deepEqual(withK, { ...plain, secret }, 'the same page, plus the secret');
  const withS = decodeMosquePage(encodeMosquePage('مسجد', entries, { secret, server: 'https://sync.example.org/' }));
  assert.deepEqual(withS, { ...plain, secret, server: 'https://sync.example.org' });
  // the address stays short enough for a small QR: the secret adds 24 bytes
  const url = mosquePageUrl(LIVE, encodeMosquePage('جامع الرحمن الكبير — حي الميدان', entries, { secret }));
  assert.ok(url.length < 340, `${url.length} chars`);
  // a server alone (no secret) is not written
  assert.deepEqual(decodeMosquePage(encodeMosquePage('م', [], { server: 'https://sync.example.org' })), { name: 'م', entries: [] });
  // through mosquePageHref, as the card back and Settings build it
  const href = mosquePageHref('https://x.github.io/fajr-men/', 'م', FULL, '963', { secret });
  assert.equal(mosquePageFromText(href).secret, secret);
  assert.equal(mosquePageFromText(mosquePageHref('https://x.github.io/fajr-men/', 'م', FULL, '963')).secret, undefined);
});

test('mosque page: a malformed `k` or `s` line is dropped, the rest of the page kept', () => {
  const enc = (s) => Buffer.from(s, 'latin1').toString('base64url');
  const good = 'A'.repeat(21) + 'Q';
  for (const k of ['', 'short', 'A'.repeat(23), `${'A'.repeat(21)}!`, `${'A'.repeat(21)}=`]) {
    const d = decodeMosquePage(enc(`\x01X\nk${k}\nt` + 'abcd'));
    assert.deepEqual([d.name, d.secret, d.entries.map((e) => e.key)], ['X', undefined, ['telegram']], k);
  }
  assert.equal(decodeMosquePage(enc(`\x01X\nk${good}`)).secret, good);
  for (const s of ['localhost', 'a b.org', 'user:pw@sync.org', 'sync.org/?x=1', 'sync.org/#x', 'sync.org/<x>', '']) {
    const d = decodeMosquePage(enc(`\x01X\nk${good}\ns${s}`));
    assert.deepEqual([d.secret, d.server], [good, undefined], s);
  }
  assert.equal(decodeMosquePage(enc(`\x01X\nk${good}\nssync.example.org/fajr/`)).server, 'https://sync.example.org/fajr');
  assert.equal(decodeMosquePage(enc('\x01X\nssync.example.org')).server, undefined, 'no server without a secret');
  // an http server (a development machine) is never written
  assert.equal(decodeMosquePage(encodeMosquePage('X', [], { secret: good, server: 'http://127.0.0.1:8787' })).server, undefined);
  assert.equal(decodeMosquePage(encodeMosquePage('X', [], { secret: 'nope' })).secret, undefined, 'an invalid secret is not written');
});

test('mosque secret: deterministic for a data key, another per key; pid and key from it', async () => {
  const a1 = await mosqueSecret(KEY_A);
  assert.equal(a1, await mosqueSecret(new Uint8Array(KEY_A)));
  assert.ok(isMosqueSecret(a1), a1);
  const b = await mosqueSecret(KEY_B);
  assert.notEqual(a1, b);
  await assert.rejects(mosqueSecret(new Uint8Array(16)));
  const ids = await mosqueIds(a1);
  assert.deepEqual(ids, await mosqueIds(a1));
  assert.match(ids.pid, /^[A-Za-z0-9_-]{22}$/);
  assert.match(ids.pkey, /^[A-Za-z0-9_-]{22}$/);
  assert.notEqual(ids.pid, ids.pkey);
  assert.notEqual(ids.pid, a1);
  assert.notEqual((await mosqueIds(b)).pid, ids.pid);
  // the same derivation as written in core/mosque-logo.js: HKDF-SHA256 over the secret's 16 bytes, info 'pid' / 'key'
  const { webcrypto } = await import('node:crypto');
  const base = await webcrypto.subtle.importKey('raw', Buffer.from(a1, 'base64url'), 'HKDF', false, ['deriveBits']);
  const pid = Buffer.from(await webcrypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: Buffer.from('pid') }, base, 128));
  assert.equal(pid.toString('base64url'), ids.pid);
});

test('mosqueLinkOf: the secret with sync, the server only when not the default one; {} without sync', async () => {
  assert.deepEqual(await mosqueLinkOf(null), {});
  assert.deepEqual(await mosqueLinkOf({ server: DEFAULT_SYNC_SERVER }), {});
  const secret = await mosqueSecret(KEY_A);
  assert.deepEqual(await mosqueLinkOf({ dataKey: KEY_A, server: DEFAULT_SYNC_SERVER }), { secret });
  assert.deepEqual(await mosqueLinkOf({ dataKey: KEY_A, server: `${DEFAULT_SYNC_SERVER}/` }), { secret });
  assert.deepEqual(await mosqueLinkOf({ dataKey: KEY_A, server: 'https://my.sync.org/' }), { secret, server: 'https://my.sync.org' });
});

test('fetchMosqueLogo: the decrypted logo; \'\' on 404, 429, bad data, a wrong key, a non-image, a timeout', async () => {
  const secret = await mosqueSecret(KEY_A);
  const { pid, pkeyBytes } = await mosqueIds(secret);
  const LOGO = 'data:image/png;base64,iVBORw0KGgo=';
  const item = async (o, key = pkeyBytes) => encryptSnapshot(key, o);
  const answer = (status, body) => async () => new Response(body === undefined ? '' : JSON.stringify(body), { status });
  let asked = '';
  const ok = async (url) => { asked = url; return new Response(JSON.stringify({ data: await item({ v: 1, logo: LOGO, at: 1 }), updatedAt: 1 }), { status: 200 }); };
  assert.equal(await fetchMosqueLogo({ secret }, { fetch: ok }), LOGO);
  assert.equal(asked, `${DEFAULT_SYNC_SERVER}/v1/parent/${pid}`, 'the default server');
  assert.equal(await fetchMosqueLogo({ secret, server: 'https://my.sync.org' }, { fetch: ok }), LOGO);
  assert.equal(asked, `https://my.sync.org/v1/parent/${pid}`, 'the fragment server');
  assert.equal(await fetchMosqueLogo({}, { fetch: ok }), '', 'no secret: nothing asked');
  assert.equal(await fetchMosqueLogo({ secret }, { fetch: answer(404, { error: 'not_found' }) }), '');
  assert.equal(await fetchMosqueLogo({ secret }, { fetch: answer(429, { error: 'rate_limited' }) }), '');
  assert.equal(await fetchMosqueLogo({ secret }, { fetch: answer(200, { data: 'garbage!' }) }), '');
  assert.equal(await fetchMosqueLogo({ secret }, { fetch: async () => { throw new TypeError('offline'); } }), '');
  const other = (await mosqueIds(await mosqueSecret(KEY_B))).pkeyBytes;
  assert.equal(await fetchMosqueLogo({ secret }, { fetch: answer(200, { data: await item({ v: 1, logo: LOGO }, other) }) }), '', 'another key');
  for (const logo of ['', 'javascript:alert(1)', 'data:text/html;base64,PGI+', `data:image/png;base64,${'A'.repeat(20000)}`]) {
    assert.equal(await fetchMosqueLogo({ secret }, { fetch: answer(200, { data: await item({ v: 1, logo }) }) }), '', logo.slice(0, 30));
  }
  const t0 = Date.now();
  assert.equal(await fetchMosqueLogo({ secret }, { fetch: () => new Promise(() => {}), timeout: 50 }), '', 'a timeout');
  assert.ok(Date.now() - t0 < 1000);
});
