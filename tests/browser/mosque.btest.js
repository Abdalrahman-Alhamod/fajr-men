// «صفحة المسجد» (mosque/): the page the card back's QR opens, everything from the URL fragment.
import { test, assert, assertEqual } from './harness.js';
import { encodeMosquePage } from '../../js/core/mosque-page.js';
import { socialEntries } from '../../js/core/social.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const FULL = {
  whatsapp: 'https://chat.whatsapp.com/KXz3Hd7aB1cD2eF3gH4iJ5', telegram: '@masjid_alrahman',
  facebook: 'https://www.facebook.com/masjid.alrahman.alkabir.page.official', phone: '+966 50 123 4567',
};
const LONG_NAME = 'جامع الإمام عبد الرحمن بن ناصر السعدي الكبير بحي النخيل الشمالي';

async function frameAt(src, width = 390, height = 800) {
  const frame = document.createElement('iframe');
  frame.style.cssText = `width:${width}px;height:${height}px;border:0`;
  frame.src = src;
  document.body.append(frame);
  await new Promise((r) => frame.addEventListener('load', r, { once: true }));
  return frame;
}
async function waitIn(frame, fn, msg, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (fn(frame.contentDocument)) return; } catch (_) { /* loading */ } await tick(10); }
  throw new Error('timed out: ' + msg);
}
function problems(frame) {
  const doc = frame.contentDocument;
  const vw = doc.documentElement.clientWidth;
  const left = doc.documentElement.getBoundingClientRect().left;
  const bad = [];
  if (doc.documentElement.scrollWidth > vw + 1) bad.push(`document ${doc.documentElement.scrollWidth} > ${vw}`);
  for (const el of doc.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    if (r.left < left - 1 || r.right > left + vw + 1) bad.push(`overflow ${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className)} [${Math.round(r.left)}, ${Math.round(r.right)}]`);
  }
  for (const el of doc.querySelectorAll('a[href], button')) {
    const r = el.getBoundingClientRect();
    if (r.width && (r.width < 43.5 || r.height < 43.5)) bad.push(`small target ${el.className} ${Math.round(r.width)}×${Math.round(r.height)}`);
  }
  for (const el of doc.querySelectorAll('.mq-link-label, .mq-name')) {
    if (el.scrollWidth > el.clientWidth + 1) bad.push(`text cut ${el.className}`);
  }
  return bad;
}

test('mosque page: every link as a large labelled button, opened outside; no QR images; only its own small modules load', async () => {
  const frag = encodeMosquePage('جامع الرحمن', socialEntries(FULL));
  const frame = await frameAt(`/mosque/#${frag}`);
  try {
    await waitIn(frame, (d) => d.getElementById('app').dataset.state === 'links', 'the links');
    const doc = frame.contentDocument;
    assertEqual([doc.documentElement.lang, doc.documentElement.dir], ['ar', 'rtl']);
    assertEqual(doc.querySelector('h1').textContent, 'جامع الرحمن');
    assertEqual(doc.title, 'جامع الرحمن — صفحة المسجد');
    assert(doc.querySelector('.mq-logo').getAttribute('src').endsWith('/icons/icon.svg'), 'the app logo');
    const links = [...doc.querySelectorAll('a.mq-link')];
    assertEqual(links.map((a) => a.dataset.link), ['whatsapp', 'telegram', 'facebook', 'phone']);
    assertEqual(links.map((a) => a.querySelector('.mq-link-label').textContent), ['مجموعة واتساب', 'تيليجرام', 'فيسبوك', 'تواصل واتساب']);
    assertEqual(links[3].getAttribute('href'), 'https://wa.me/966501234567');
    assertEqual(links[1].getAttribute('href'), 'https://t.me/masjid_alrahman');
    assert(links.every((a) => a.target === '_blank' && a.rel.includes('noopener') && a.getAttribute('aria-label').startsWith(a.querySelector('.mq-link-label').textContent)), 'labelled, opened outside');
    assertEqual(doc.querySelectorAll('.qr-code, canvas').length, 0, 'no QR images');
    const loaded = frame.contentWindow.performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname);
    for (const want of ['/js/mosque/main.js', '/js/mosque/view.js', '/js/core/mosque-page.js', '/js/core/social-links.js']) assert(loaded.includes(want), `loads ${want}`);
    for (const f of loaded.filter((u) => u.endsWith('.js'))) {
      assert(['/js/mosque/main.js', '/js/mosque/view.js', '/js/core/mosque-page.js', '/js/core/social-links.js'].includes(f), `must not load ${f}`);
    }
    assertEqual(frame.contentWindow.navigator.serviceWorker?.controller ?? null, null, 'no service worker of its own');
  } finally { frame.remove(); }
});

test('mosque page: no links shows only the mosque and one line about «رجال الفجر»; an empty or broken link a friendly message', async () => {
  let frame = await frameAt(`/mosque/#${encodeMosquePage('مسجد النور', [])}`);
  try {
    await waitIn(frame, (d) => d.getElementById('app').dataset.state === 'info', 'info only');
    const doc = frame.contentDocument;
    assertEqual(doc.querySelector('h1').textContent, 'مسجد النور');
    assertEqual(doc.querySelectorAll('a.mq-link').length, 0);
    assert(doc.querySelector('[data-mosque-empty]').textContent.includes('«رجال الفجر»'));
  } finally { frame.remove(); }
  for (const hash of ['', '#', '#!!not-a-page', '#AgE']) {
    frame = await frameAt(`/mosque/${hash}`);
    try {
      await waitIn(frame, (d) => d.getElementById('app').dataset.state === 'bad', `bad ${hash}`);
      const doc = frame.contentDocument;
      assertEqual(doc.querySelector('h1').textContent, 'صفحة المسجد');
      assert(doc.querySelector('[data-mosque-bad] .mq-sub').textContent.startsWith('هذا الرابط لا يحمل صفحة مسجد'));
    } finally { frame.remove(); }
  }
});

test('mosque page: nothing overflows, no text is cut and every target is 44 px at 320, 360, 390 and 1280, light and dark', async () => {
  const pages = {
    full: encodeMosquePage(LONG_NAME, socialEntries({ ...FULL, telegram: 'https://t.me/joinchat/AAAAAEXAMPLELONGINVITECODE1234567890' })),
    info: encodeMosquePage(LONG_NAME, []),
    bad: 'x',
  };
  const found = [];
  for (const width of [320, 360, 390, 1280]) {
    for (const theme of ['light', 'dark']) {
      for (const [name, frag] of Object.entries(pages)) {
        const frame = await frameAt(`/mosque/#${frag}`, width, 800);
        try {
          await waitIn(frame, (d) => ['links', 'info', 'bad'].includes(d.getElementById('app').dataset.state), name);
          frame.contentDocument.documentElement.dataset.theme = theme;
          await tick(30);
          for (const p of problems(frame).slice(0, 4)) found.push(`${width} ${theme} ${name}: ${p}`);
        } finally { frame.remove(); }
      }
    }
  }
  assertEqual(found, [], 'layout');
});
