import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanSocialLinks, isSocialLinks, socialEntries, mosquePageHref, SOCIAL_KEYS, MAX_SOCIAL_CHARS } from '../js/core/social.js';
import { mosquePageFromText } from '../js/core/mosque-page.js';

test('cleanSocialLinks: every key a trimmed, capped string', () => {
  const empty = { whatsapp: '', telegram: '', facebook: '', phone: '' };
  assert.deepEqual(cleanSocialLinks(null), empty);
  assert.deepEqual(cleanSocialLinks('x'), empty);
  assert.deepEqual(cleanSocialLinks([1]), empty);
  assert.deepEqual(cleanSocialLinks({ whatsapp: '  a  ', telegram: 5, extra: 'x' }), { ...empty, whatsapp: 'a' });
  assert.equal(cleanSocialLinks({ facebook: 'f'.repeat(500) }).facebook.length, MAX_SOCIAL_CHARS);
  assert.deepEqual(Object.keys(cleanSocialLinks({})), [...SOCIAL_KEYS]);
});

test('isSocialLinks: absent ok, object of strings ok, anything else rejected', () => {
  assert.equal(isSocialLinks(undefined), true);
  assert.equal(isSocialLinks(null), true);
  assert.equal(isSocialLinks({}), true);
  assert.equal(isSocialLinks({ whatsapp: 'x', phone: '' }), true);
  assert.equal(isSocialLinks('x'), false);
  assert.equal(isSocialLinks([]), false);
  assert.equal(isSocialLinks({ telegram: 5 }), false);
  assert.equal(isSocialLinks({ facebook: 'f'.repeat(MAX_SOCIAL_CHARS + 1) }), false);
});

test('socialEntries: URLs, captions, order, empty entries skipped', () => {
  const e = socialEntries({ phone: '0501234567', facebook: 'facebook.com/mosque', telegram: '@mosque_fajr', whatsapp: '' }, '966');
  assert.deepEqual(e.map((x) => x.key), ['telegram', 'facebook', 'phone']);
  assert.equal(e[0].url, 'https://t.me/mosque_fajr');
  assert.equal(e[0].caption, 't.me/mosque_fajr');
  assert.equal(e[1].url, 'https://facebook.com/mosque');
  assert.equal(e[2].url, 'https://wa.me/966501234567');
  assert.equal(e[2].caption, '+966501234567');
  assert.ok(e.every((x) => x.label && x.ltr));
});

test('socialEntries: full links kept, www stripped from caption, all four in fixed order', () => {
  const e = socialEntries({
    whatsapp: 'https://chat.whatsapp.com/AbC', telegram: 'https://t.me/x', facebook: 'https://www.facebook.com/m/', phone: '+966501234567',
  });
  assert.deepEqual(e.map((x) => x.key), ['whatsapp', 'telegram', 'facebook', 'phone']);
  assert.equal(e[0].url, 'https://chat.whatsapp.com/AbC');
  assert.equal(e[2].caption, 'facebook.com/m');
  assert.equal(e[3].url, 'https://wa.me/966501234567');
  assert.deepEqual(socialEntries(null), []);
  assert.deepEqual(socialEntries({ whatsapp: '   ' }), []);
});

test('socialEntries: a local 0-prefixed number needs the country code, else no phone QR', () => {
  assert.deepEqual(socialEntries({ phone: '0501234567' }), []);
  assert.deepEqual(socialEntries({ phone: '0501234567', telegram: '@mosque_fajr' }).map((x) => x.key), ['telegram']);
  const withCode = socialEntries({ phone: '0501234567' }, '966');
  assert.equal(withCode.length, 1);
  assert.equal(withCode[0].url, 'https://wa.me/966501234567');
  assert.equal(withCode[0].caption, '+966501234567');
  const intl = socialEntries({ phone: '+966 50 123 4567' });
  assert.equal(intl.length, 1);
  assert.equal(intl[0].url, 'https://wa.me/966501234567');
  assert.equal(intl[0].caption, '+966501234567');
});

test('mosquePageHref: the app base + mosque/#…, carrying the name and exactly the links socialEntries prints', () => {
  const links = { telegram: '@mosque_fajr', facebook: 'facebook.com/mosque', phone: '0501234567' };
  const url = mosquePageHref('https://x.github.io/fajr-men/', 'مسجد التقوى', links, '966');
  assert.ok(url.startsWith('https://x.github.io/fajr-men/mosque/#'), url);
  const page = mosquePageFromText(url);
  assert.equal(page.name, 'مسجد التقوى');
  assert.deepEqual(page.entries.map((e) => [e.key, e.caption]), socialEntries(links, '966').map((e) => [e.key, e.caption]));
  // no country code: the local phone is skipped, as on the 1.9 back
  assert.deepEqual(mosquePageFromText(mosquePageHref('https://x.github.io/fajr-men/', 'م', links, '')).entries.map((e) => e.key), ['telegram', 'facebook']);
  assert.deepEqual(mosquePageFromText(mosquePageHref('http://127.0.0.1:8765/', undefined, null)), { name: '', entries: [] });
});

test('a phone with no country code is not a link of the mosque page (it would never open)', () => {
  assert.deepEqual(socialEntries({ phone: '0501234567' }, '').map((e) => e.key), []);
  assert.deepEqual(socialEntries({ phone: '0501234567', telegram: '@m' }, '').map((e) => e.key), ['telegram']);
  assert.deepEqual(socialEntries({ phone: '0501234567' }, '966').map((e) => e.key), ['phone']);
});

test('localPhone: the mosque number as dialled at home, no country code', async () => {
  const { localPhone } = await import('../js/core/whatsapp.js');
  assert.equal(localPhone('+963 944 123 456', '963'), '0944123456');
  assert.equal(localPhone('00963944123456', '+963'), '0944123456');
  assert.equal(localPhone('0944123456', '963'), '0944123456');
  assert.equal(localPhone('0944123456', ''), '0944123456');
  assert.equal(localPhone('+966501234567', '963'), '+966501234567');
  assert.equal(localPhone('', '963'), '');
});
