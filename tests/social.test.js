import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanSocialLinks, isSocialLinks, socialEntries, backLinkEntry, BACK_LINK_NONE, SOCIAL_KEYS, MAX_SOCIAL_CHARS } from '../js/core/social.js';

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

test('backLinkEntry: the chosen link, else the first set one; «بلا رمز» none', () => {
  const e = socialEntries({ telegram: '@mosque_fajr', facebook: 'facebook.com/mosque', phone: '+966501234567' });
  assert.equal(backLinkEntry(e, '')?.key, 'telegram', 'default: the first');
  assert.equal(backLinkEntry(e, undefined)?.key, 'telegram');
  assert.equal(backLinkEntry(e, 'phone')?.key, 'phone');
  assert.equal(backLinkEntry(e, 'whatsapp')?.key, 'telegram', 'a choice with no link: the first');
  assert.equal(backLinkEntry(e, BACK_LINK_NONE), null);
  assert.equal(backLinkEntry([], ''), null, 'no links');
});

test('a phone with no country code is not offered as the card-back link (it never prints)', () => {
  assert.deepEqual(socialEntries({ phone: '0501234567' }, '').map((e) => e.key), []);
  assert.deepEqual(socialEntries({ phone: '0501234567', telegram: '@m' }, '').map((e) => e.key), ['telegram']);
  assert.deepEqual(socialEntries({ phone: '0501234567' }, '966').map((e) => e.key), ['phone']);
});
