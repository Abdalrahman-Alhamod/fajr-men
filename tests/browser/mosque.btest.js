// «صفحة المسجد» (mosque/): the page the card back's QR opens, everything from the URL fragment.
import { test, assert, assertEqual } from './harness.js';
import { encodeMosquePage } from '../../js/core/mosque-page.js';
import { socialEntries } from '../../js/core/social.js';
import { renderMosquePage } from '../../js/mosque/main.js';
import { mosqueSecret, mosqueIds } from '../../js/core/mosque-logo.js';
import { encryptSnapshot } from '../../js/core/parent.js';
import { DEFAULT_SYNC_SERVER } from '../../js/core/sync-code.js';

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
    for (const want of ['/js/mosque/main.js', '/js/mosque/view.js', '/js/core/mosque-page.js', '/js/core/social-links.js', '/js/core/mosque-logo.js', '/js/core/sync-crypto.js', '/js/core/sync-code.js']) assert(loaded.includes(want), `loads ${want}`);
    for (const f of loaded.filter((u) => u.endsWith('.js'))) {
      assert(['/js/mosque/main.js', '/js/mosque/view.js', '/js/core/mosque-page.js', '/js/core/social-links.js', '/js/core/mosque-logo.js', '/js/core/sync-crypto.js', '/js/core/sync-code.js'].includes(f), `must not load ${f}`);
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

// ---------- the mosque logo (the `k` line: the mosque secret; core/mosque-logo.js) ----------

/** A small real PNG as a data URL (a logo the browser can draw). */
function pngLogo(color = '#0a7') {
  const c = document.createElement('canvas');
  c.width = 16; c.height = 16;
  const g = c.getContext('2d');
  g.fillStyle = color; g.fillRect(2, 2, 12, 12);
  return c.toDataURL('image/png');
}

/** A fake GET /v1/parent/<pid>: `answer(pid)` gives [status, body]; every asked URL is kept. */
function logoServer(answer) {
  const asked = [];
  const fetch = async (url) => {
    asked.push(String(url));
    const pid = String(url).split('/v1/parent/')[1];
    const [status, body] = await answer(pid);
    return new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetch, asked };
}

async function waitFor(fn, msg, ms = 3000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return; await tick(10); }
  throw new Error('timed out: ' + msg);
}

test('mosque page: with the mosque secret the published mosque logo replaces the app icon on a white plate; 404, bad data, offline keep the icon', async () => {
  const dataKey = crypto.getRandomValues(new Uint8Array(32));
  const secret = await mosqueSecret(dataKey);
  const { pid, pkeyBytes } = await mosqueIds(secret);
  const logo = pngLogo();
  const frag = encodeMosquePage('جامع الرحمن', socialEntries(FULL), { secret });
  const root = document.createElement('div');
  document.body.append(root);
  try {
    const srv = logoServer(async (p) => (p === pid ? [200, { data: await encryptSnapshot(pkeyBytes, { v: 1, logo, at: 1 }), updatedAt: 1 }] : [404, { error: 'not_found' }]));
    let resolveFetch;
    const slow = { fetch: (url, init) => new Promise((r) => { resolveFetch = () => r(srv.fetch(url, init)); }) };
    const data = renderMosquePage(root, `#${frag}`, slow);
    // the page does not wait for the logo: the links and the app icon are there at once
    assertEqual(data.secret, secret);
    assertEqual(root.dataset.state, 'links');
    assertEqual(root.querySelectorAll('a.mq-link').length, 4);
    assert(root.querySelector('img.mq-logo').getAttribute('src').endsWith('/icons/icon.svg'), 'the app icon meanwhile');
    assertEqual(root.querySelector('.mq-head').dataset.logo, 'loading');
    await waitFor(() => resolveFetch, 'the logo asked');
    resolveFetch();
    await waitFor(() => root.querySelector('.mq-head').dataset.logo === 'mosque', 'the mosque logo');
    assertEqual(srv.asked, [`${DEFAULT_SYNC_SERVER}/v1/parent/${pid}`], 'the default server, the mosque pid');
    const img = root.querySelector('[data-mosque-logo] img.mq-logo-img');
    assert(img, 'the logo on its plate');
    assertEqual([img.getAttribute('src'), img.alt], [logo, 'شعار جامع الرحمن']);
    assertEqual(root.querySelector('img.mq-logo'), null, 'the app icon is gone');
    assert(root.querySelector('.mq-sub').textContent.includes('صفحة المسجد · رجال الفجر'), 'the page still names the app');
    // a fragment server is asked instead of the default one
    const own = encodeMosquePage('جامع الرحمن', [], { secret, server: 'https://my-sync.example.org' });
    renderMosquePage(root, `#${own}`, { fetch: srv.fetch });
    await waitFor(() => root.querySelector('.mq-head').dataset.logo === 'mosque', 'the logo from the own server');
    assertEqual(srv.asked.at(-1), `https://my-sync.example.org/v1/parent/${pid}`);

    // failures: the app icon stays, no message
    const cases = [
      ['404', logoServer(async () => [404, { error: 'not_found' }])],
      ['429', logoServer(async () => [429, { error: 'rate_limited' }])],
      ['bad data', logoServer(async () => [200, { data: 'not-encrypted-data' }])],
      ['another key', logoServer(async () => [200, { data: await encryptSnapshot(crypto.getRandomValues(new Uint8Array(16)), { v: 1, logo }) }])],
      ['removed logo', logoServer(async () => [200, { data: await encryptSnapshot(pkeyBytes, { v: 1, logo: '', at: 2 }) }])],
      ['not an image', logoServer(async () => [200, { data: await encryptSnapshot(pkeyBytes, { v: 1, logo: 'data:image/png;base64,AAAA', at: 2 }) }])],
      ['offline', { fetch: async () => { throw new TypeError('Failed to fetch'); }, asked: [] }],
    ];
    for (const [what, s] of cases) {
      renderMosquePage(root, `#${frag}`, { fetch: s.fetch });
      await waitFor(() => root.querySelector('.mq-head').dataset.logo === 'app', what);
      assert(root.querySelector('img.mq-logo').getAttribute('src').endsWith('/icons/icon.svg'), `${what}: the app icon`);
      assertEqual(root.querySelector('[data-mosque-logo]'), null, what);
      assertEqual(root.dataset.state, 'links', `${what}: the page as before`);
    }
    // a timeout keeps the icon too
    renderMosquePage(root, `#${frag}`, { fetch: () => new Promise(() => {}), timeout: 50 });
    await waitFor(() => root.querySelector('.mq-head').dataset.logo === 'app', 'a timeout');
    // no secret (an older card): nothing is asked
    const none = logoServer(async () => [500, {}]);
    renderMosquePage(root, `#${encodeMosquePage('جامع الرحمن', [])}`, { fetch: none.fetch });
    await tick(30);
    assertEqual(none.asked.length, 0, 'no secret, no request');
    assertEqual(root.querySelector('.mq-head').dataset.logo, undefined);
  } finally { root.remove(); }
});

test('mosque page: the logo plate stays 68 px with a white background in light and dark', async () => {
  const dataKey = crypto.getRandomValues(new Uint8Array(32));
  const secret = await mosqueSecret(dataKey);
  // loaded without the secret (the real page would ask the real server), then drawn with it and a fake server
  const frame = await frameAt(`/mosque/#${encodeMosquePage('مسجد النور', [])}`, 360);
  try {
    await waitIn(frame, (d) => d.getElementById('app').dataset.state === 'info', 'the page');
    const doc = frame.contentDocument;
    const { pid, pkeyBytes } = await mosqueIds(secret);
    const data = await encryptSnapshot(pkeyBytes, { v: 1, logo: pngLogo('#000'), at: 1 });
    const fetch = async (url) => (String(url).endsWith(pid) ? new Response(JSON.stringify({ data }), { status: 200 }) : new Response('', { status: 404 }));
    const main = await frame.contentWindow.eval("import('/js/mosque/main.js')");
    for (const theme of ['light', 'dark']) {
      doc.documentElement.setAttribute('data-theme', theme);
      main.renderMosquePage(doc.getElementById('app'), encodeMosquePage('مسجد النور', [], { secret }), { fetch });
      await waitIn(frame, (d) => d.querySelector('.mq-head').dataset.logo === 'mosque', `${theme}: the logo`);
      const plate = doc.querySelector('.mq-logo-plate');
      const r = plate.getBoundingClientRect();
      assertEqual([Math.round(r.width), Math.round(r.height)], [68, 68], theme);
      assertEqual(frame.contentWindow.getComputedStyle(plate).backgroundColor, 'rgb(255, 255, 255)', theme);
      assertEqual(problems(frame), [], theme);
    }
  } finally { frame.remove(); }
});
