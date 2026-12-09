// parent.html: the read-only page a parent opens from the QR on the back of the child's card
// (docs/specs/2026-12-09-parent-page-design.md). The link is `parent.html#<pid>.<pkey>[&s=<server>]`; the fragment
// never reaches a server. The page fetches the child's encrypted snapshot (GET /v1/parent/<pid>, no account),
// decrypts it with the key from the link and shows the attendance (current and previous month) and the honor board.
//
// States: loading; the snapshot; no data yet (404 and nothing cached); an invalid link (bad link, wrong key, or a
// 404 for a snapshot this phone had seen: the group was deleted); offline with nothing cached. The last answer is
// kept in localStorage (still encrypted, keyed by pid) and shown at once on the next visit, and whenever the server
// cannot be reached, with «آخر تحديث» giving its age. Never a blank page, never a raw error.
//
// Light on purpose: only pure modules (no app shell, no IndexedDB, no router).

import { parseParentUrl, decryptSnapshot } from '../core/parent.js';
import { DEFAULT_SYNC_SERVER, isSyncServer } from '../core/sync-code.js';
import { toArabicDigits, timeAgo, formatPercent, countLabel } from '../core/format.js';
import { hijriOf, weekday, todayYmd, formatHijri, formatGreg } from '../core/dates.js';

export const TEXT = Object.freeze({
  noData: 'لم تُنشر بيانات بعد — يظهر الحضور بعد أول مزامنة للمشرفين',
  invalid: 'الرابط غير صالح أو انتهت صلاحيته',
  offline: 'تعذّر الاتصال — تحقّق من الإنترنت ثم أعد المحاولة',
  loading: 'جارٍ التحميل…',
  retry: 'إعادة المحاولة',
  updated: 'آخر تحديث: ',
  app: 'رجال الفجر',
  attendance: 'الحضور',
  noBoard: 'لا يوجد حضور في هذه الفترة',
  rank: 'ترتيب ابنك: ',
  yourChild: 'ابنك',
});

const CACHE_PREFIX = 'fajr-parent:';
const TIMEOUT = 15_000;
const DAYS = { one: 'يوم واحد', two: 'يومان', few: 'أيام', many: 'يوماً' };
const WEEK_HEAD = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
const WEEK_SHORT = ['سبت', 'أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة'];
const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']; // by getUTCDay
// ✓ present · ✗ absent · — no session, drawn (a font's ✓ may look like a «v» on a small phone).
const STATUS = {
  p: { cls: 'is-present', mark: '✓', path: 'M3.5 8.5l3 3L12.5 5', text: 'حاضر' },
  a: { cls: 'is-absent', mark: '✗', path: 'M4.5 4.5l7 7M11.5 4.5l-7 7', text: 'غائب' },
  n: { cls: 'is-off', mark: '—', path: 'M4.5 8h7', text: 'لا تحضير' },
};

/** Tiny element builder: h('p', {class: 'x'}, 'text', child…). */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

const ar = (x) => toArabicDigits(x);

/** The drawn mark of a day status (decorative: the cell's label says it). */
function mark(st) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('data-mark', st.mark);
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', st.path);
  svg.append(path);
  return svg;
}

/**
 * @typedef {object} BootOpts
 * @property {HTMLElement} [root]   where to render (default #app)
 * @property {string} [href]        the page URL (default location.href)
 * @property {typeof fetch} [fetch]
 * @property {Storage|null} [storage] (default localStorage when available)
 * @property {() => number} [now]
 * @property {number} [timeout]     ms before a request counts as failed
 */

/** The latest boot per root: a load overtaken by a newer one (a hashchange to another child) never renders. */
const generations = new WeakMap();

/**
 * Show the page for a link. Resolves with the state shown last: 'snapshot', 'cached' (the server was not reachable
 * or busy), 'no-data', 'invalid' or 'offline'; 'stale' when a newer boot on the same root took over meanwhile (this
 * one then shows and stores nothing more).
 * @param {BootOpts} [opts]
 * @returns {Promise<'snapshot'|'cached'|'no-data'|'invalid'|'offline'|'stale'>}
 */
export async function boot(opts = {}) {
  const root = opts.root || /** @type {HTMLElement} */ (document.getElementById('app'));
  const gen = (generations.get(root) || 0) + 1;
  generations.set(root, gen);
  const stale = () => generations.get(root) !== gen;
  const href = opts.href ?? location.href;
  const now = opts.now || (() => Date.now());
  const storage = opts.storage !== undefined ? opts.storage : safeStorage();
  const f = opts.fetch || globalThis.fetch.bind(globalThis);

  const link = parseParentUrl(href);
  const server = link ? (link.server ?? DEFAULT_SYNC_SERVER) : '';
  if (!link || !isSyncServer(server)) return showState(root, 'invalid', TEXT.invalid);

  const key = CACHE_PREFIX + link.pid;
  const cached = await readCache(storage, key, link.pkey);
  if (stale()) return 'stale';
  if (cached) showSnapshot(root, cached.snap, now());
  else showState(root, 'loading', TEXT.loading);

  let res;
  try {
    res = await getWithTimeout(f, `${server.replace(/\/+$/, '')}/v1/parent/${link.pid}`, opts.timeout ?? TIMEOUT);
  } catch (_) {
    res = null;
  }
  if (stale()) return 'stale';
  if (res && res.status === 404) {
    // Nothing stored: not published yet, or (when this phone had seen it) the group is gone.
    if (cached) { drop(storage, key); return showState(root, 'invalid', TEXT.invalid); }
    return showState(root, 'no-data', TEXT.noData);
  }
  let body = null;
  if (res && res.ok) { try { body = await res.json(); } catch (_) { body = null; } }
  if (stale()) return 'stale';
  if (!body || typeof body.data !== 'string') {
    // Offline, timed out, rate limited, a server error: the cached snapshot stays, else offer a retry.
    if (cached) return 'cached';
    showState(root, 'offline', TEXT.offline, () => boot(opts));
    return 'offline';
  }
  let snap;
  try {
    snap = await decryptSnapshot(link.pkey, body.data);
    if (!isSnapshot(snap)) throw new Error('shape');
  } catch (_) {
    if (stale()) return 'stale';
    drop(storage, key);
    return showState(root, 'invalid', TEXT.invalid);
  }
  if (stale()) return 'stale';
  const updatedAt = Number(body.updatedAt) || 0;
  if (cached && cached.updatedAt > updatedAt) return 'snapshot'; // an older copy (another server replica): keep ours
  try { storage?.setItem(key, JSON.stringify({ data: body.data, updatedAt })); } catch (_) { /* full or private mode */ }
  showSnapshot(root, snap, now());
  return 'snapshot';
}

function safeStorage() {
  try { return globalThis.localStorage ?? null; } catch (_) { return null; }
}

function drop(storage, key) {
  try { storage?.removeItem(key); } catch (_) { /* unavailable */ }
}

async function readCache(storage, key, pkey) {
  let row;
  try { row = JSON.parse(storage?.getItem(key) || 'null'); } catch (_) { return null; }
  if (!row || typeof row.data !== 'string') return null;
  try {
    const snap = await decryptSnapshot(pkey, row.data);
    return isSnapshot(snap) ? { snap, updatedAt: Number(row.updatedAt) || 0 } : null;
  } catch (_) {
    return null;
  }
}

async function getWithTimeout(f, url, ms) {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { try { ctl?.abort(); } catch (_) { /* done */ } reject(new Error('timeout')); }, ms);
  });
  try {
    return await Promise.race([f(url, { method: 'GET', cache: 'no-store', signal: ctl?.signal }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** The fields the page reads, with the right types (a snapshot from a newer app may add more). */
function isSnapshot(s) {
  return !!s && typeof s === 'object' && s.v === 1 && typeof s.name === 'string' && Array.isArray(s.months)
    && s.months.length > 0 && s.months.every((m) => m && typeof m.title === 'string' && Array.isArray(m.days))
    && !!s.honor && typeof s.honor === 'object' && Array.isArray(s.honor.rows);
}

// ---------- rendering ----------

function brand(snap) {
  const logo = snap && typeof snap.logo === 'string' && snap.logo.startsWith('data:image/') ? snap.logo : '';
  const mosque = snap && typeof snap.mosque === 'string' ? snap.mosque.trim() : '';
  return h('header', { class: 'pp-brand' },
    logo
      ? h('span', { class: 'pp-logo-plate' }, h('img', { class: 'pp-logo', src: logo, alt: mosque ? `شعار ${mosque}` : 'شعار المسجد' }))
      : h('img', { class: 'brand-mark', src: 'icons/icon.svg', alt: '' }),
    h('p', { class: 'pp-mosque' }, mosque ? `${mosque} — ` : '', h('span', { class: 'brand-name' }, TEXT.app)));
}

/**
 * @param {HTMLElement} root
 * @param {'loading'|'no-data'|'invalid'|'offline'} state
 * @param {string} text
 * @param {() => void} [retry]
 */
function showState(root, state, text, retry) {
  const icons = { loading: '…', 'no-data': '☾', invalid: '!', offline: '⟳' };
  root.replaceChildren(
    brand(null),
    h('main', { id: 'main', class: 'pp-main' },
      h('section', { class: ['card', 'pp-state'], 'data-state': state, role: state === 'loading' ? 'status' : 'alert', 'aria-busy': state === 'loading' ? 'true' : null },
        h('span', { class: 'pp-state-icon', 'aria-hidden': 'true' }, icons[state]),
        h('h1', { class: 'pp-state-text' }, text),
        retry ? h('button', { type: 'button', class: 'btn btn-primary', onClick: retry }, TEXT.retry) : null)));
  document.title = `${TEXT.app}`;
  return state;
}

/** @param {HTMLElement} root @param {any} snap @param {number} now */
function showSnapshot(root, snap, now) {
  const tabs = snap.months.slice(0, 2);
  const panel = h('div', { class: 'pp-panel', role: 'tabpanel', id: 'pp-panel', tabindex: '0' });
  const buttons = tabs.map((m, i) => h('button', {
    type: 'button', role: 'tab', id: `pp-tab-${i}`, 'aria-controls': 'pp-panel',
    'aria-selected': i === 0 ? 'true' : 'false', tabindex: i === 0 ? '0' : '-1',
    onClick: () => select(i, false),
    onKeydown: (e) => {
      // RTL: ArrowLeft moves to the next tab, ArrowRight to the previous one.
      const step = e.key === 'ArrowLeft' ? 1 : e.key === 'ArrowRight' ? -1 : 0;
      const to = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + step + tabs.length) % tabs.length;
      if (step || e.key === 'Home' || e.key === 'End') { e.preventDefault(); select(to, true); }
    },
  }, ar(m.title)));
  function select(i, focus) {
    buttons.forEach((b, j) => { b.setAttribute('aria-selected', String(j === i)); b.tabIndex = j === i ? 0 : -1; });
    panel.setAttribute('aria-labelledby', buttons[i].id);
    panel.replaceChildren(...monthView(tabs[i], snap));
    if (focus) buttons[i].focus();
  }
  root.replaceChildren(
    brand(snap),
    h('main', { id: 'main', class: 'pp-main' },
      h('section', { class: ['card', 'card-hero', 'pp-child'] },
        h('h1', { class: 'pp-name' }, snap.name),
        snap.halaqa ? h('p', { class: 'pp-halaqa' }, snap.halaqa) : null),
      h('section', { class: ['card', 'pp-attendance'], 'aria-labelledby': 'pp-att-h' },
        h('h2', { id: 'pp-att-h', class: 'card-title' }, TEXT.attendance),
        tabs.length > 1 ? h('div', { class: ['segmented', 'is-block', 'pp-tabs'], role: 'tablist', 'aria-label': 'الشهر' }, buttons) : null,
        panel),
      honorView(snap),
      h('p', { class: 'pp-updated' }, TEXT.updated + (timeAgo(Number(snap.at), now) || '—'))));
  if (tabs.length > 1) select(0, false);
  else { panel.removeAttribute('role'); panel.removeAttribute('tabindex'); panel.replaceChildren(...monthView(tabs[0], snap)); }
  document.title = `${snap.name} — ${TEXT.app}`;
}

/** «١٨ من ٢٢ يوماً», «٣ من ٥ أيام», «١ من ١ يوم». @param {number} n */
function outOfDays(n) {
  const r = n % 100;
  return n === 1 || n === 2 ? 'يوم' : r >= 3 && r <= 10 ? 'أيام' : 'يوماً';
}

/** The summary, the calendar and its legend for one month block. */
function monthView(m, snap) {
  const rate = m.sessions > 0 && Number.isFinite(m.rate) ? ` (${formatPercent(m.rate)})` : '';
  const summary = h('p', { class: 'pp-summary' },
    `حضور ${ar(m.title)}: `, h('strong', null, `${ar(m.present)} من ${ar(m.sessions)} ${outOfDays(m.sessions)}`), rate);
  const streak = h('p', { class: 'pp-streak' }, 'أطول سلسلة: ', h('strong', null, m.streak ? countLabel(m.streak, DAYS) : ar(0)));
  return [summary, streak, calendar(m, snap), legend()];
}

function calendar(m, snap) {
  const days = m.days.filter((x) => x && typeof x.d === 'string');
  // Days after the snapshot was made are unknown: left blank.
  const last = Number.isFinite(snap.at) ? todayYmd(new Date(snap.at)) : '9999-12-31';
  const hijri = snap.cal !== 'greg';
  const offset = Number(snap.offset) || 0;
  const cells = [];
  const lead = days.length ? (weekday(days[0].d) + 1) % 7 : 0; // Saturday-first columns
  for (let i = 0; i < lead; i++) cells.push(h('span', { class: 'cal-blank', 'aria-hidden': 'true' }));
  for (const { d, s } of days) {
    const num = hijri ? hijriOf(d, offset).d : Number(d.slice(8));
    const date = ar(hijri ? formatHijri(d, offset) : formatGreg(d));
    const st = d > last ? null : STATUS[s] || STATUS.n;
    const label = `${DAY_NAMES[weekday(d)]} ${date}${st ? `، ${st.text}` : ''}`;
    cells.push(h('span', { class: ['cal-day', st ? st.cls : 'is-future'], role: 'img', 'aria-label': label, title: label },
      h('span', { class: 'cal-num', 'aria-hidden': 'true' }, ar(num)),
      h('span', { class: 'cal-sub pp-mark', 'aria-hidden': 'true' }, st ? mark(st) : '')));
  }
  while (cells.length % 7) cells.push(h('span', { class: 'cal-blank', 'aria-hidden': 'true' }));
  const rows = [h('div', { class: 'cal-row cal-head', 'aria-hidden': 'true' },
    WEEK_SHORT.map((d, i) => h('span', { class: 'cal-wd', title: WEEK_HEAD[i] }, d)))];
  for (let i = 0; i < cells.length; i += 7) rows.push(h('div', { class: 'cal-row' }, cells.slice(i, i + 7)));
  return h('div', { class: ['cal', 'pp-cal'], role: 'group', 'aria-label': `روزنامة ${ar(m.title)}` }, rows);
}

function legend() {
  return h('p', { class: 'cal-legend pp-legend' },
    ...['p', 'a', 'n'].map((k) => h('span', { class: 'legend-item' },
      h('span', { class: ['pp-legend-mark', STATUS[k].cls], 'aria-hidden': 'true' }, mark(STATUS[k])), STATUS[k].text)));
}

function honorView(snap) {
  const rows = snap.honor.rows.filter((r) => r && typeof r.name === 'string');
  // Competition ranking (1, 1, 3), as topAttendees: rows come sorted by days.
  const ranks = [];
  rows.forEach((r, i) => { ranks.push(i > 0 && rows[i - 1].n === r.n ? ranks[i - 1] : i + 1); });
  const rank = Number(snap.honor.rank);
  const mine = rows.findIndex((r, i) => r.name === snap.name && ranks[i] === rank);
  const list = rows.length
    ? h('ol', { class: 'pp-honor' }, rows.map((r, i) => h('li', { class: ['pp-honor-row', i === mine && 'is-child'], 'aria-current': i === mine ? 'true' : null },
      h('span', { class: ['pp-honor-rank', ranks[i] <= 3 && `is-top-${ranks[i]}`], 'aria-label': `المركز ${ar(ranks[i])}` }, ar(ranks[i])),
      h('span', { class: 'pp-honor-name' }, r.name, i === mine ? h('span', { class: 'badge badge-gold pp-you' }, TEXT.yourChild) : null),
      h('span', { class: 'pp-honor-n' }, countLabel(Number(r.n) || 0, DAYS)))))
    : h('p', { class: 'pp-empty' }, TEXT.noBoard);
  return h('section', { class: ['card', 'pp-honor-card'], 'aria-labelledby': 'pp-honor-h' },
    h('h2', { id: 'pp-honor-h', class: 'card-title' }, ar(String(snap.honor.title || 'لوحة الشرف'))),
    list,
    mine < 0 && Number.isFinite(rank) && rank > 0 ? h('p', { class: 'pp-rank' }, TEXT.rank, h('strong', null, ar(rank))) : null);
}

// ---------- page ----------

if (typeof document !== 'undefined' && document.documentElement.dataset.page === 'parent') {
  // Theme from the system, live.
  const mq = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
  const theme = () => document.documentElement.setAttribute('data-theme', mq?.matches ? 'dark' : 'light');
  theme();
  mq?.addEventListener?.('change', theme);
  const start = () => boot().catch(() => showState(/** @type {HTMLElement} */ (document.getElementById('app')), 'invalid', TEXT.invalid));
  addEventListener('hashchange', start);
  start();
}
