// «بوابة الأهل» (parent/): the parents' portal (docs/specs/2026-12-10-parent-portal-design.md). A parent scans the
// child's card (the same QR the door scanner reads, `FAJR1|<id>|<name>`) once; the child is saved on the phone and the
// portal shows the attendance from then on. Several children, from one mosque or several.
//
// Screens (hash routes, so the phone's back button works): home `#` (the saved children), add `#add` (live camera
// with jsQR, torch, «اختيار صورة للبطاقة»), child `#c=<pid>` (the 1.6 child view, «رجوع», «إزالة»; `#c=<pid>&new` right
// after a card is added: the child's details first, to confirm with «نعم، هذا ابني» or undo with «ليس ابني»), and the
// mosque page `#m=<fragment>` (since 1.10: a scanned card BACK, whose QR opens the mosque's page, shows that page here,
// js/mosque/view.js; the last mosques scanned stay on the home under «مسجدكم»). A card back that carries the mosque
// secret shows the mosque logo, fetched from the fragment's server or the default one (core/mosque-logo.js).
// A portal link may carry `#s=<server>` (a self-hosted mosque). It holds for the session that opened it only
// (sessionStorage): a card is looked up on the session's server, then the default one, then the servers of the children
// already saved, and the child is saved with the first that has its data (else the session's, else the default). A
// child still without data looks again on that list each time it is opened, and moves to the server that has it.
// The ids and key of a child come from the card text alone (core/parent cardParentIds).
//
// Storage (localStorage): `fajr-portal:children` [{id, name, server, pid, pkey, addedAt}], `fajr-portal:mosques`
// [{name, frag}] (the scanned card backs, newest first, at most 3) and the last snapshot of each
// child, still encrypted, under `fajr-parent:<pid>` (view.js); sessionStorage: `fajr-portal:server`. Offline, the last snapshot is
// shown with «آخر تحديث». Never a blank page, never a raw error.
//
// Light on purpose: only pure modules (no app shell, no IndexedDB, no router, no SheetJS).

import { cardParentIds, parseCardQr } from '../core/parent.js';
import { decodeMosquePage, mosquePageFromText, encodeMosquePage } from '../core/mosque-page.js';
import { mosqueView, badLinkView, MOSQUE_TEXT } from '../mosque/view.js';
import { DEFAULT_SYNC_SERVER, isSyncServer } from '../core/sync-code.js';
import {
  h, ar, TEXT as VIEW_TEXT, CACHE_PREFIX, safeStorage, drop, readCached, refreshSnapshot, storeCached, brand, stateCard, childView,
  updatedText, outOfDays, childAvatar,
} from './view.js';
import { startCamera as realCamera, decodePhoto as realDecodePhoto } from './camera.js';

export const TEXT = Object.freeze({
  ...VIEW_TEXT,
  portal: 'بوابة الأهل',
  add: 'إضافة ابن',
  emptyText: 'امسح بطاقة ابنك لتتابع حضوره في صلاة الفجر',
  photo: 'اختيار صورة للبطاقة',
  notCard: 'هذا ليس رمز بطاقة طالب',
  noQr: 'لم يُعثر على رمز في الصورة — صوّر وجه البطاقة عن قرب وبإضاءة جيدة',
  aim: 'وجّه الكاميرا إلى الرمز على وجه بطاقة ابنك',
  starting: 'جارٍ تشغيل الكاميرا…',
  cameraDenied: 'لم يُسمح باستخدام الكاميرا — اختر صورة للبطاقة، أو اسمح بالكاميرا من إعدادات المتصفح',
  cameraOff: 'تعذّر تشغيل الكاميرا — اختر صورة للبطاقة',
  torch: 'الكشاف',
  back: 'رجوع',
  remove: 'إزالة',
  cancel: 'إلغاء',
  removeTitle: (name) => `إزالة ${name} من هذا الجوال؟`,
  removeText: 'تختفي متابعته من هذا الجوال فقط، ويمكنك إضافته مرة أخرى بمسح بطاقته.',
  local: 'يُحفظ أبناؤك على هذا الجوال فقط.',
  opening: 'جارٍ فتح صفحة الطالب…',
  unreachable: 'تعذّر الاتصال',
  reading: 'جارٍ قراءة الصورة…',
  unknownMosque: 'لم تُنشر بيانات بعد',
  confirmLead: 'تمت الإضافة — تحقّق من بيانات ابنك',
  confirmYes: 'نعم، هذا ابني',
  confirmNo: 'ليس ابني',
  halaqa: 'الحلقة',
  mosque: 'المسجد',
  month: 'حضور الشهر',
  updatedLabel: 'آخر تحديث',
  yourMosques: 'مسجدكم',
  mosquePage: 'صفحة المسجد',
});

const CHILDREN_KEY = 'fajr-portal:children';
const MOSQUES_KEY = 'fajr-portal:mosques';
const MAX_MOSQUES = 3;
const SERVER_KEY = 'fajr-portal:server';
const PB64 = /^[A-Za-z0-9_-]{22}$/;
const ICON = new URL('../../icons/icon.svg', import.meta.url).href;

// 24×24 stroke icons (the app's own set, js/ui/dom.js; copied: the portal does not load the app's UI modules).
const ICONS = {
  back: 'M9 6l6 6-6 6', // RTL: «back» points right
  plus: 'M12 5v14M5 12h14',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
  image: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1M4 16l5-5 4 4 2-2 5 5M15.5 9.5h.01',
  flash: 'M13 3 5 13.5h6L10 21l9-11.5h-6L13 3',
  forward: 'M15 6l-6 6 6 6',
  camera: 'M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7',
};
function icon(name, size = 22) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
    'stroke-width': '1.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, String(v));
  svg.classList.add('icon');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', ICONS[name]);
  svg.append(p);
  return svg;
}

// ---------- storage ----------

/** A saved child, as stored. */
function isChild(c) {
  return !!c && typeof c === 'object' && typeof c.id === 'string' && typeof c.name === 'string' && isSyncServer(c.server)
    && PB64.test(c.pid || '') && PB64.test(c.pkey || '');
}

/**
 * The saved children, oldest first.
 * @param {Storage|null} storage
 * @returns {{id: string, name: string, server: string, pid: string, pkey: string, addedAt: number}[]}
 */
export function loadChildren(storage) {
  let list;
  try { list = JSON.parse(storage?.getItem(CHILDREN_KEY) || '[]'); } catch (_) { list = []; }
  return Array.isArray(list) ? list.filter(isChild) : [];
}

function saveChildren(storage, list) {
  if (!storage) return false;
  try { storage.setItem(CHILDREN_KEY, JSON.stringify(list)); return true; } catch (_) { return false; }
}

/**
 * The mosque pages scanned on this phone (card backs), newest first.
 * @param {Storage|null} storage
 * @returns {{name: string, frag: string}[]}
 */
export function loadMosques(storage) {
  let list;
  try { list = JSON.parse(storage?.getItem(MOSQUES_KEY) || '[]'); } catch (_) { list = []; }
  return Array.isArray(list) ? list.filter((m) => m && typeof m.frag === 'string' && decodeMosquePage(m.frag)).slice(0, MAX_MOSQUES) : [];
}

function safeSession() {
  try { return globalThis.sessionStorage ?? null; } catch (_) { return null; }
}

// ---------- routes ----------

/**
 * @typedef {{name: 'home'}|{name: 'add'}|{name: 'child', pid: string, fresh?: boolean}|{name: 'mosque', frag: string}} Route
 */

/**
 * The route and the link's server in a portal hash: '' home, 'add', 'c=<pid>' a child ('&new': just added, to
 * confirm), 'm=<fragment>' a mosque page; `s=<server>` may come along.
 * @param {string} hash
 * @returns {{route: Route, server: string|null}}
 */
export function parseHash(hash) {
  const parts = String(hash || '').replace(/^#/, '').split('&').filter(Boolean);
  /** @type {Route} */
  let route = { name: 'home' };
  let server = null;
  const fresh = parts.includes('new');
  for (const part of parts) {
    if (part === 'add') route = { name: 'add' };
    else if (part.startsWith('c=') && PB64.test(part.slice(2))) route = fresh ? { name: 'child', pid: part.slice(2), fresh: true } : { name: 'child', pid: part.slice(2) };
    else if (part.startsWith('m=') && /^[A-Za-z0-9_-]+$/.test(part.slice(2))) route = { name: 'mosque', frag: part.slice(2) };
    else if (part.startsWith('s=')) {
      try { server = decodeURIComponent(part.slice(2)); } catch (_) { server = null; }
      if (!isSyncServer(server)) server = null;
    }
  }
  return { route, server };
}

const routeHash = (r) => (r.name === 'add' ? '#add' : r.name === 'child' ? `#c=${r.pid}${r.fresh ? '&new' : ''}`
  : r.name === 'mosque' ? `#m=${r.frag}` : '');

// ---------- the portal ----------

/**
 * @typedef {object} PortalOpts
 * @property {HTMLElement} root
 * @property {string} [href]          the page URL at start (its hash: the first screen and `#s=`)
 * @property {boolean} [history]      follow and drive location.hash (the real page); else routes live in memory
 * @property {typeof fetch} [fetch]
 * @property {Storage|null} [storage]
 * @property {Storage|null} [session]  where this session's `#s=` server is kept (default: sessionStorage on the real
 *   page, none in memory mode)
 * @property {() => number} [now]
 * @property {number} [timeout]       ms before a request counts as failed
 * @property {typeof realCamera} [startCamera]
 * @property {typeof realDecodePhoto} [decodePhoto]
 */

/**
 * Start the portal in `root`.
 * @param {PortalOpts} opts
 */
export function createPortal(opts) {
  const root = opts.root;
  const storage = opts.storage !== undefined ? opts.storage : safeStorage();
  const now = opts.now || (() => Date.now());
  const f = opts.fetch || globalThis.fetch.bind(globalThis);
  const timeout = opts.timeout;
  const startCam = opts.startCamera || realCamera;
  const decode = opts.decodePhoto || realDecodePhoto;
  const useHistory = !!opts.history;
  // Without storage (some private modes) the children live for this visit only.
  let memoryChildren = null;
  const children = () => memoryChildren ?? loadChildren(storage);
  const setChildren = (list) => { memoryChildren = saveChildren(storage, list) ? null : list; };

  const session = opts.session !== undefined ? opts.session : useHistory ? safeSession() : null;
  // This session's server (`#s=` of the link that opened it), kept for a reload of the tab; never for later visits.
  let sessionServer = null;
  try { const v = session?.getItem(SERVER_KEY) ?? null; sessionServer = isSyncServer(v) ? v : null; } catch (_) { sessionServer = null; }
  const setSessionServer = (server) => {
    sessionServer = server;
    try { session?.setItem(SERVER_KEY, server); } catch (_) { /* private mode */ }
  };
  const start = parseHash(new URL(opts.href ?? location.href).hash);
  if (start.server) setSessionServer(start.server);
  let current = start.route;

  /** The servers a card is looked up on, in order and deduped: the session's, the default, the saved children's. */
  function candidates(except = null) {
    const norm = (u) => String(u).replace(/\/+$/, '');
    const seen = new Set(except ? [norm(except)] : []);
    const out = [];
    for (const server of [sessionServer, DEFAULT_SYNC_SERVER, ...children().map((c) => c.server)]) {
      if (!server || seen.has(norm(server))) continue;
      seen.add(norm(server));
      out.push(server);
    }
    return out;
  }

  /** The server stamp of a child's cached snapshot (0 when none). */
  function cachedAt(pid) {
    try { return Number(JSON.parse(storage?.getItem(CACHE_PREFIX + pid) || 'null')?.updatedAt) || 0; } catch (_) { return 0; }
  }

  /**
   * The first of `servers` (in their order) that holds the pid's snapshot, the cache untouched. They are asked together;
   * the answer comes as soon as every server before the one that has it has answered.
   */
  async function findServer(pid, pkey, servers) {
    const asks = servers.map((server) => refreshSnapshot({ server, pid, pkey, storage: null, fetch: f, timeout }));
    for (let i = 0; i < asks.length; i++) {
      const r = await asks[i];
      if (r.kind === 'snapshot') return { server: servers[i], ...r };
    }
    return null;
  }

  /**
   * The latest snapshot of a saved child from its server; when that server has nothing, the other candidate servers are
   * asked once, and the child moves to the one that has it.
   */
  async function refreshChild(child, cached, onNoData) {
    const saved = () => children().some((c) => c.pid === child.pid);
    const r = await refreshSnapshot({ server: child.server, pid: child.pid, pkey: child.pkey, storage, fetch: f, timeout, cached });
    // removed while the answer was on its way: no cache left behind for a child no longer saved
    if (!saved()) { drop(storage, CACHE_PREFIX + child.pid); return r; }
    if (r.kind !== 'no-data') return r;
    onNoData?.(); // shown meanwhile
    const found = await findServer(child.pid, child.pkey, candidates(child.server));
    if (!found) return r;
    const list = children();
    const at = list.findIndex((c) => c.pid === child.pid);
    if (at < 0) return found; // removed meanwhile: nothing stored
    storeCached(storage, child.pid, found.data, found.updatedAt);
    list[at] = { ...list[at], server: found.server };
    setChildren(list);
    child.server = found.server;
    return found;
  }
  let gen = 0;
  let pending = Promise.resolve();
  let cleanup = null; // the add screen's camera
  let firstRender = true;
  let pushed = 0; // in-portal entries pushed on the history (so «رجوع» can go back)
  const plain = () => location.pathname + location.search;

  if (useHistory) {
    // Drop `s=` from the address once remembered: an installed portal starts at `./` anyway.
    if (start.server) history.replaceState(history.state, '', routeHash(current) || plain());
    addEventListener('hashchange', () => {
      const r = parseHash(location.hash);
      if (r.server) setSessionServer(r.server);
      show(r.route);
    });
  }

  function go(route, { replace = false } = {}) {
    if (!useHistory) { show(route); return; }
    const hash = routeHash(route);
    if (replace) { history.replaceState(history.state, '', hash || plain()); show(route); }
    else if ((location.hash || '') === hash || (!hash && location.hash === '#')) show(route);
    else { pushed++; location.hash = hash || '#'; } // hashchange shows it
  }

  /** «رجوع»: back in the history when the previous entry is the portal's own, else home. */
  function back() {
    if (useHistory && pushed > 0) { pushed--; history.back(); } else go({ name: 'home' }, { replace: true });
  }

  function show(route) {
    current = route;
    cleanup?.();
    cleanup = null;
    const my = ++gen;
    const stale = () => my !== gen;
    const focusFirst = !firstRender;
    firstRender = false;
    delete root.dataset.state;
    delete root.dataset.confirm;
    let p;
    if (route.name === 'add') { root.dataset.screen = 'add'; p = renderAdd(stale); }
    else if (route.name === 'mosque') { root.dataset.screen = 'mosque'; p = renderMosque(route.frag); }
    else {
      const child = route.name === 'child' ? children().find((c) => c.pid === route.pid) : null;
      root.dataset.screen = child ? 'child' : 'home';
      p = child ? renderChild(child, stale, route.name === 'child' && !!route.fresh) : renderHome(stale);
    }
    pending = Promise.resolve(p).catch(() => {
      if (!stale()) frame(topBar(), stateCard('offline', VIEW_TEXT.offline, () => show(current), 'h1'));
    }).then(() => {
      if (focusFirst && !stale()) root.querySelector('h1')?.focus({ preventScroll: true });
    });
    if (useHistory) scrollTo(0, 0);
    return pending;
  }

  /** The page frame: an optional top bar, then the content. */
  function frame(bar, ...content) {
    root.replaceChildren(...(bar ? [bar] : []), h('main', { id: 'main', class: 'pp-main' }, ...content));
    root.querySelector('h1')?.setAttribute('tabindex', '-1');
  }

  function topBar(...end) {
    return h('div', { class: 'pp-bar' },
      h('button', { type: 'button', class: 'btn btn-ghost pp-back', 'data-act': 'back', onClick: back }, icon('back'), TEXT.back),
      ...end);
  }

  // ---------- home ----------

  async function renderHome(stale) {
    const list = children();
    document.title = `${TEXT.portal} — ${VIEW_TEXT.app}`;
    const header = h('header', { class: 'pp-home-head' },
      h('img', { class: 'pp-home-icon', src: ICON, alt: '' }),
      h('div', { class: 'pp-home-titles' },
        h('h1', { class: 'pp-home-title' }, TEXT.portal),
        h('p', { class: 'pp-home-sub' }, VIEW_TEXT.app)));
    const addBtn = () => h('button', { type: 'button', class: 'btn btn-primary btn-block btn-lg pp-add-btn', 'data-act': 'add', onClick: () => go({ name: 'add' }) },
      icon('plus'), TEXT.add);
    if (!list.length) {
      root.dataset.state = 'empty';
      frame(null, header,
        h('section', { class: ['card', 'card-hero', 'pp-empty-state'] },
          h('span', { class: 'pp-empty-art', 'aria-hidden': 'true' }, cardArt()),
          h('p', { class: 'pp-empty-text' }, TEXT.emptyText),
          addBtn()),
        mosquesSection(),
        h('p', { class: 'pp-foot' }, TEXT.local));
      return;
    }
    root.dataset.state = 'list';
    const cached = await Promise.all(list.map((c) => readCached(storage, c.pid, c.pkey)));
    if (stale()) return;
    const items = list.map((c, i) => h('li', null, kidCard(c, cached[i]?.snap ?? null)));
    frame(null, header, h('ul', { class: 'pp-kids', 'aria-label': 'الأبناء' }, items), addBtn(), mosquesSection(), h('p', { class: 'pp-foot' }, TEXT.local));
    // Refresh every child in the background; each card follows its answer.
    await Promise.all(list.map(async (c, i) => {
      const r = await refreshChild(c, cached[i], () => { if (!stale()) items[i].replaceChildren(kidCard(c, null, 'no-data')); });
      if (stale()) return;
      const snap = r.kind === 'snapshot' || r.kind === 'kept' ? r.snap : r.kind === 'offline' ? cached[i]?.snap ?? null : null;
      const had = items[i].contains(document.activeElement);
      items[i].replaceChildren(kidCard(c, snap, r.kind));
      if (had) items[i].querySelector('button')?.focus({ preventScroll: true });
    }));
  }

  /** «مسجدكم»: the mosque pages scanned on this phone (card backs), or nothing. */
  function mosquesSection() {
    const list = loadMosques(storage);
    if (!list.length) return null;
    return h('section', { class: 'pp-mosques', 'aria-labelledby': 'pp-mosques-h' },
      h('h2', { id: 'pp-mosques-h', class: 'pp-mosques-title' }, TEXT.yourMosques),
      h('ul', { class: 'pp-mosque-list' }, list.map((m) => h('li', null,
        h('button', { type: 'button', class: 'pp-mosque-btn', 'data-act': 'mosque', onClick: () => go({ name: 'mosque', frag: m.frag }) },
          h('img', { class: 'pp-mosque-icon', src: ICON, alt: '' }),
          h('span', { class: 'pp-kid-main' },
            h('span', { class: 'pp-kid-name' }, m.name || MOSQUE_TEXT.noName),
            h('span', { class: 'pp-kid-mosque' }, TEXT.mosquePage)),
          h('span', { class: 'pp-kid-go', 'aria-hidden': 'true' }, icon('forward', 20)))))));
  }

  /** @param {any} c @param {any} snap @param {string} [kind] the server's answer (none yet: still asking) */
  function kidCard(c, snap, kind) {
    const m = snap?.months?.[0];
    const mosque = snap && typeof snap.mosque === 'string' ? snap.mosque.trim() : '';
    const name = snap?.name || c.name;
    const pct = m && m.sessions > 0 ? Math.round((m.present / m.sessions) * 100) : 0;
    return h('button', { type: 'button', class: 'pp-kid', 'data-pid': c.pid, onClick: () => go({ name: 'child', pid: c.pid }) },
      childAvatar(snap, c, 'pp-kid-avatar'),
      h('span', { class: 'pp-kid-main' },
        h('span', { class: 'pp-kid-name' }, name),
        h('span', { class: 'pp-kid-mosque' }, snap ? (mosque || VIEW_TEXT.app)
          : kind === 'no-data' || kind === 'bad' ? TEXT.unknownMosque : kind === 'offline' ? TEXT.unreachable : '\u00a0'),
        m ? h('span', { class: 'pp-kid-month' },
          `حضور ${ar(m.title)}: `, h('strong', null, `${ar(m.present)} من ${ar(m.sessions)} ${outOfDays(m.sessions)}`)) : null,
        m ? h('span', { class: 'meter pp-kid-meter', 'aria-hidden': 'true' }, h('span', { style: `inline-size:${pct}%` })) : null,
        snap ? h('span', { class: 'pp-kid-updated' }, VIEW_TEXT.updated + updatedText(snap, now())) : null),
      h('span', { class: 'pp-kid-go', 'aria-hidden': 'true' }, icon('forward', 20)));
  }

  // ---------- child ----------

  async function renderChild(child, stale, fresh = false) {
    const bar = () => topBar(h('button', { type: 'button', class: 'btn btn-ghost pp-remove', 'data-act': 'remove', onClick: () => confirmRemove(child) },
      icon('trash', 20), TEXT.remove));
    document.title = `${child.name} — ${TEXT.portal}`;
    const cached = await readCached(storage, child.pid, child.pkey);
    if (stale()) return;
    // Right after the card was added: every detail first, for the parent to check and confirm.
    const hero = (snap, kind) => (fresh ? confirmCard(child, snap, kind) : null);
    const showSnap = (snap, state) => {
      frame(bar(), brand(snap, ICON), ...childView(snap, now(), { child, hero: hero(snap, state) || undefined }));
      root.dataset.state = state;
      document.title = `${snap.name} — ${TEXT.portal}`;
    };
    const showState = (state, text, retry) => {
      frame(bar(), brand(null, ICON),
        hero(null, state) || h('section', { class: ['card', 'card-hero', 'pp-child', 'has-avatar'] },
          childAvatar(null, child, 'pp-child-avatar'),
          h('div', { class: 'pp-child-titles' }, h('h1', { class: 'pp-name' }, child.name))),
        stateCard(state, text, retry));
      root.dataset.state = state;
    };
    if (cached) showSnap(cached.snap, 'cached'); else showState('loading', VIEW_TEXT.loading);
    const r = await refreshChild(child, cached, () => { if (!stale()) showState('no-data', VIEW_TEXT.noData); });
    if (stale()) return;
    if (r.kind === 'snapshot') showSnap(r.snap, 'snapshot');
    else if (r.kind === 'kept') root.dataset.state = 'snapshot';
    else if (r.kind === 'offline') {
      if (!cached) showState('offline', VIEW_TEXT.offline, () => show(current));
    } else showState('no-data', VIEW_TEXT.noData);
  }

  /**
   * The confirmation card after a card is added: the photo (or initials), full name, halaqa, mosque, this month's
   * attendance and the last update; «نعم، هذا ابني» opens the usual page, «ليس ابني» removes the child again.
   * @param {any} child @param {any} snap null while there is no data @param {string} kind the state shown
   */
  function confirmCard(child, snap, kind) {
    const m = snap?.months?.[0];
    const mosque = snap && typeof snap.mosque === 'string' ? snap.mosque.trim() : '';
    const none = kind === 'loading' ? VIEW_TEXT.loading : kind === 'offline' ? TEXT.unreachable : TEXT.unknownMosque;
    const row = (label, value, key) => h('div', { class: 'pp-fact', 'data-fact': key }, h('dt', null, label), h('dd', null, value));
    root.dataset.confirm = 'pending';
    return h('section', { class: ['card', 'card-hero', 'pp-confirm'], 'aria-labelledby': 'pp-confirm-name', 'data-confirm-card': '' },
      h('p', { class: 'pp-confirm-lead' }, TEXT.confirmLead),
      childAvatar(snap, child, 'pp-confirm-avatar'),
      h('h1', { class: 'pp-name', id: 'pp-confirm-name', tabindex: '-1' }, snap?.name || child.name),
      h('dl', { class: 'pp-facts' },
        row(TEXT.halaqa, snap ? (snap.halaqa || '—') : none, 'halaqa'),
        row(TEXT.mosque, snap ? (mosque || '—') : none, 'mosque'),
        row(m ? `حضور ${ar(m.title)}` : TEXT.month,
          m ? `${ar(m.present)} من ${ar(m.sessions)} ${outOfDays(m.sessions)}` : none, 'month'),
        row(TEXT.updatedLabel, snap ? updatedText(snap, now()) : none, 'updated')),
      h('div', { class: 'pp-confirm-actions' },
        h('button', { type: 'button', class: 'btn btn-primary btn-lg', 'data-act': 'confirm', onClick: () => {
          delete root.dataset.confirm;
          go({ name: 'child', pid: child.pid }, { replace: true });
        } }, TEXT.confirmYes),
        h('button', { type: 'button', class: 'btn btn-lg', 'data-act': 'not-mine', onClick: () => {
          delete root.dataset.confirm;
          setChildren(children().filter((c) => c.pid !== child.pid));
          drop(storage, CACHE_PREFIX + child.pid);
          go({ name: 'add' }, { replace: true });
        } }, TEXT.confirmNo)));
  }

  // ---------- mosque page (a scanned card back) ----------

  function renderMosque(frag) {
    const data = decodeMosquePage(frag);
    // The mosque logo (when the card back carries the mosque secret) from the fragment's server or the default one.
    frame(topBar(), ...(data ? mosqueView(data, { icon: ICON, fetch: f }) : badLinkView(ICON)));
    root.dataset.state = !data ? 'bad' : data.entries.length ? 'links' : 'info';
    document.title = `${data?.name || MOSQUE_TEXT.page} — ${TEXT.portal}`;
  }

  /** Remember a scanned mosque page for «مسجدكم» (newest first; the same mosque name once). */
  function rememberMosque(data, frag) {
    const list = loadMosques(storage).filter((m) => m.frag !== frag && m.name !== data.name);
    list.unshift({ name: data.name, frag });
    try { storage?.setItem(MOSQUES_KEY, JSON.stringify(list.slice(0, MAX_MOSQUES))); } catch (_) { /* full or private mode */ }
  }

  function confirmRemove(child) {
    const opener = /** @type {HTMLElement|null} */ (document.activeElement);
    const close = () => { overlay.remove(); removeEventListener('keydown', onKey, true); opener?.focus?.(); };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'Tab') { // keep the focus in the dialog
        const items = [cancel, ok];
        const i = items.indexOf(/** @type {any} */ (document.activeElement));
        e.preventDefault();
        items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
      }
    };
    const cancel = h('button', { type: 'button', class: 'btn', 'data-act': 'cancel', onClick: close }, TEXT.cancel);
    const ok = h('button', { type: 'button', class: 'btn btn-danger', 'data-act': 'confirm-remove', onClick: () => {
      close();
      setChildren(children().filter((c) => c.pid !== child.pid));
      drop(storage, CACHE_PREFIX + child.pid);
      go({ name: 'home' }, { replace: true });
    } }, TEXT.remove);
    const overlay = h('div', { class: 'modal-overlay pp-modal', onClick: (e) => { if (e.target === overlay) close(); } },
      h('div', { class: 'modal', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'pp-rm-t', 'aria-describedby': 'pp-rm-d' },
        h('h2', { class: 'modal-title', id: 'pp-rm-t' }, TEXT.removeTitle(child.name)),
        h('div', { class: 'modal-body' }, h('p', { id: 'pp-rm-d' }, TEXT.removeText)),
        h('div', { class: 'modal-actions' }, cancel, ok)));
    root.append(overlay);
    addEventListener('keydown', onKey, true);
    cancel.focus();
  }

  // ---------- add ----------

  async function renderAdd(stale) {
    document.title = `${TEXT.add} — ${TEXT.portal}`;
    const video = h('video', { class: 'scan-video', muted: true, playsinline: true, autoplay: true, 'aria-hidden': 'true' });
    const startingView = () => h('div', { class: 'scan-starting', role: 'status' }, h('span', { class: 'scan-spinner', 'aria-hidden': 'true' }), TEXT.starting);
    const status = h('div', { class: 'scan-status' }, startingView());
    const stage = h('div', { class: 'scan-stage pp-stage' },
      video,
      h('div', { class: 'scan-frame', 'aria-hidden': 'true' },
        h('span', { class: 'scan-corner c1' }), h('span', { class: 'scan-corner c2' }),
        h('span', { class: 'scan-corner c3' }), h('span', { class: 'scan-corner c4' }), h('span', { class: 'scan-line' })),
      status);
    const feedback = h('p', { class: 'pp-feedback', role: 'status', 'aria-live': 'polite', 'data-feedback': '' });
    const file = h('input', { type: 'file', accept: 'image/*', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', 'data-photo-input': '' });
    const photoBtn = h('button', { type: 'button', class: 'btn btn-block pp-photo', 'data-act': 'photo', onClick: () => file.click() },
      icon('image'), TEXT.photo);
    const torch = h('button', { type: 'button', class: 'btn pp-torch', 'data-act': 'torch', 'aria-pressed': 'false', hidden: true },
      icon('flash', 20), TEXT.torch);
    frame(topBar(),
      h('section', { class: 'pp-add' },
        h('h1', { class: 'pp-add-title' }, TEXT.add),
        h('p', { class: 'pp-add-hint' }, TEXT.aim),
        stage,
        feedback,
        h('div', { class: 'pp-add-actions' }, torch, photoBtn, file)));

    const say = (text, kind = 'error') => {
      feedback.textContent = text;
      feedback.dataset.kind = kind;
    };
    let cam = null;
    let done = false;
    let lastBad = { text: '', at: 0 };
    let starting = false; // a camera start is in flight: never a second one meanwhile
    let token = 0; // bumped when the screen goes: a start that resolves after it is stopped at once
    let busy = false; // a card is being added: the camera's next frames are ignored
    const stopCam = () => { try { cam?.stop(); } catch (_) { /* stopped */ } cam = null; stage.classList.remove('is-live'); torch.hidden = true; };
    const onVisible = () => { if (document.visibilityState === 'hidden') stopCam(); else startLive(); };
    document.addEventListener('visibilitychange', onVisible);
    cleanup = () => { done = true; token++; stopCam(); document.removeEventListener('visibilitychange', onVisible); };

    async function accept(text, source) {
      if (done || stale()) return 'stale';
      if (busy) return 'busy';
      busy = true;
      let res;
      try {
        if (parseCardQr(text)) say(TEXT.opening, 'info');
        res = await addCard(text);
      } finally { busy = false; }
      if (res === 'not-card') {
        const t = now();
        if (source === 'photo' || text !== lastBad.text || t - lastBad.at > 3000) say(TEXT.notCard);
        lastBad = { text, at: t };
        stage.dataset.flash = 'error';
        setTimeout(() => { if (stage.dataset.flash === 'error') delete stage.dataset.flash; }, 900);
      }
      return res;
    }

    file.addEventListener('change', async () => {
      const picked = file.files?.[0];
      file.value = '';
      if (!picked || done) return;
      say(TEXT.reading, 'info');
      let text = null;
      try { text = await decode(picked); } catch (_) { text = null; }
      if (done || stale()) return;
      if (!text) { say(TEXT.noQr); return; }
      await accept(text, 'photo');
    });
    torch.addEventListener('click', async () => {
      const on = torch.getAttribute('aria-pressed') !== 'true';
      try { await cam?.setTorch(on); torch.setAttribute('aria-pressed', String(on)); } catch (_) { /* no torch after all */ }
    });

    async function startLive() {
      if (cam || starting || done || stale() || document.visibilityState === 'hidden') return;
      starting = true;
      const my = token;
      status.replaceChildren(startingView());
      stage.classList.remove('is-error');
      let c;
      try {
        c = await startCam(video, (text) => { if (cam === c) accept(text, 'camera'); });
      } catch (err) {
        starting = false;
        if (done || stale() || my !== token) return;
        const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
        stage.classList.add('is-error');
        status.replaceChildren(h('div', { class: 'scan-error', role: 'alert', 'data-camera-error': '' },
          h('span', { class: 'scan-error-icon', 'aria-hidden': 'true' }, icon('camera', 26)),
          h('p', { class: 'scan-error-text' }, denied ? TEXT.cameraDenied : TEXT.cameraOff)));
        return;
      }
      starting = false;
      if (done || stale() || cam || my !== token || document.visibilityState === 'hidden') {
        try { c.stop(); } catch (_) { /* stopped */ }
        if (!done && !stale() && !cam && document.visibilityState === 'hidden') status.replaceChildren(startingView());
        return;
      }
      cam = c;
      status.replaceChildren();
      stage.classList.add('is-live');
      torch.hidden = !c.hasTorch;
      torch.setAttribute('aria-pressed', 'false');
    }
    await startLive();
  }

  /**
   * Add the child of a scanned card text and open them (unless the screen changed meanwhile). The card is looked up on
   * the candidate servers; the child is saved with the first that has its data, else with the session's (or the
   * default) server. 'added'; 'already' (opened); 'updated' (the same student's new card after a rename, whose data
   * exists: the saved entry follows it); 'kept' (another card of a saved student with no data of its own, e.g. an old
   * card from before a rename: the saved entry stays and opens); 'mosque' (a card BACK: its mosque page opens, nothing
   * is added); 'not-card' (nothing happens). A newly saved child ('added', 'updated') opens on its confirmation.
   * @param {string} text
   * @returns {Promise<'added'|'already'|'updated'|'kept'|'mosque'|'not-card'>}
   */
  async function addCard(text) {
    const page = mosquePageFromText(text);
    if (page) {
      // Stored re-encoded: the same short form whatever the link's site (the mosque secret and server kept).
      const frag = encodeMosquePage(page.name, page.entries, page);
      rememberMosque(page, frag);
      go({ name: 'mosque', frag }, { replace: true });
      return 'mosque';
    }
    const card = parseCardQr(text);
    if (!card) return 'not-card';
    const myGen = gen;
    const ids = await cardParentIds(card.id, card.name);
    let res = /** @type {'added'|'already'|'updated'|'kept'} */ ('already');
    let open = ids.pid;
    if (!children().some((c) => c.pid === ids.pid)) {
      const found = await findServer(ids.pid, ids.pkey, candidates());
      const list = children(); // again: it may have changed while asking
      if (list.some((c) => c.pid === ids.pid)) res = 'already';
      else {
        const server = found ? found.server : sessionServer || DEFAULT_SYNC_SERVER;
        const entry = { id: card.id, name: card.name, server, pid: ids.pid, pkey: ids.pkey, addedAt: now() };
        // the same student: with data, the same id on the server that has it (a rename keeps the id); without data, the
        // same id and name (an id alone could be another mosque's student)
        const same = list.findIndex((c) => c.id === card.id && (found ? c.server === found.server : c.name === card.name));
        // Replace a saved entry of the same student only with a card whose data exists and is not older than the saved
        // entry's last copy (an old pre-rename card still has its frozen row on the server).
        if (same >= 0 && (!found || found.updatedAt < cachedAt(list[same].pid))) { res = 'kept'; open = list[same].pid; }
        else {
          if (found) storeCached(storage, ids.pid, found.data, found.updatedAt);
          if (same >= 0) { drop(storage, CACHE_PREFIX + list[same].pid); list[same] = { ...entry, addedAt: list[same].addedAt }; res = 'updated'; }
          else { list.push(entry); res = 'added'; }
          setChildren(list);
        }
      }
    }
    if (gen === myGen) go(res === 'added' || res === 'updated' ? { name: 'child', pid: open, fresh: true } : { name: 'child', pid: open }, { replace: true });
    return res;
  }

  show(current);
  return {
    /** Resolves when the current screen has finished loading (tests). */
    settled: async () => { let p; do { p = pending; await p; } while (p !== pending); },
    go: (route) => go(route),
    route: () => current,
    addCard,
    children,
    destroy: () => { gen++; cleanup?.(); cleanup = null; },
  };
}

/** A card with its QR, for the empty home (decorative). */
function cardArt() {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 120 84');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.innerHTML = '<rect x="4" y="6" width="112" height="72" rx="10" class="pp-art-card"/>'
    + '<rect x="14" y="18" width="40" height="40" rx="4" class="pp-art-qr-bg"/>'
    + '<path class="pp-art-qr" d="M18 22h12v12H18zM38 22h12v12H38zM18 42h12v12H18zM38 42h4v4h-4zM46 42h4v4h-4zM38 50h4v4h-4zM46 50h4v4h-4zM42 46h4v4h-4z"/>'
    + '<rect x="64" y="24" width="40" height="7" rx="3.5" class="pp-art-line"/>'
    + '<rect x="64" y="38" width="28" height="6" rx="3" class="pp-art-line2"/>'
    + '<rect x="64" y="50" width="34" height="6" rx="3" class="pp-art-line2"/>';
  return svg;
}

// ---------- page ----------

if (typeof document !== 'undefined' && document.documentElement.dataset.page === 'portal') {
  // Theme from the system, live.
  const mq = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
  const theme = () => document.documentElement.setAttribute('data-theme', mq?.matches ? 'dark' : 'light');
  theme();
  mq?.addEventListener?.('change', theme);
  const root = /** @type {HTMLElement} */ (document.getElementById('app'));
  try {
    createPortal({ root, history: true });
  } catch (_) {
    root.replaceChildren(h('main', { id: 'main', class: 'pp-main' }, stateCard('offline', VIEW_TEXT.offline, () => location.reload(), 'h1')));
  }
  // The portal's own service worker (scope parent/): offline after the first visit. Not inside a frame (tests, a
  // preview): an embedded copy does not install itself.
  if ('serviceWorker' in navigator && globalThis.top === globalThis.self && /^https?:$/.test(location.protocol)) {
    // A new portal version takes over at once (its worker skips waiting): reload once so the parent sees it now, not
    // on the next visit. Only when an older worker was already in charge (not on the very first install).
    const sw = navigator.serviceWorker;
    if (sw.controller) {
      let reloaded = false;
      sw.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
    }
    sw.register('./sw.js', { scope: './' }).then((reg) => reg.update().catch(() => {})).catch(() => { /* offline-first is a bonus */ });
  }
}
