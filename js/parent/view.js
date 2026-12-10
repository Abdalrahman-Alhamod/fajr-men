// The parent portal's child view and its data (the 1.6 parent page, unchanged in content): fetch one child's encrypted
// snapshot (GET /v1/parent/<pid>, no account), keep the last answer in localStorage (still encrypted, keyed by pid),
// decrypt it with the child's key, and draw the attendance (current and previous month) and the honor board.
//
// Light on purpose: only pure modules (no app shell, no IndexedDB, no router).

import { decryptSnapshot, isSnapshotPhoto } from '../core/parent.js';
import { toArabicDigits, timeAgo, formatPercent, countLabel, initials, avatarHue, avatarColor } from '../core/format.js';
import { hijriOf, weekday, todayYmd, formatHijri, formatGreg } from '../core/dates.js';

export const TEXT = Object.freeze({
  noData: 'لم تُنشر بيانات بعد — يظهر الحضور بعد أول مزامنة للمشرفين',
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

export const CACHE_PREFIX = 'fajr-parent:';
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
export function h(tag, attrs, ...kids) {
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

export const ar = (x) => toArabicDigits(x);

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

// ---------- data ----------

/** localStorage, or null where it is not available (some private modes throw on access). */
export function safeStorage() {
  try { return globalThis.localStorage ?? null; } catch (_) { return null; }
}

export function drop(storage, key) {
  try { storage?.removeItem(key); } catch (_) { /* unavailable */ }
}

/**
 * The cached snapshot of a child, decrypted; null when there is none (or it no longer opens).
 * @param {Storage|null} storage @param {string} pid @param {string} pkey
 * @returns {Promise<{snap: any, updatedAt: number}|null>}
 */
export async function readCached(storage, pid, pkey) {
  let row;
  try { row = JSON.parse(storage?.getItem(CACHE_PREFIX + pid) || 'null'); } catch (_) { return null; }
  if (!row || typeof row.data !== 'string') return null;
  try {
    const snap = await decryptSnapshot(pkey, row.data);
    return isSnapshot(snap) ? { snap, updatedAt: Number(row.updatedAt) || 0 } : null;
  } catch (_) {
    return null;
  }
}

/**
 * Ask the child's server for the latest snapshot and keep it. Never throws.
 * 'snapshot': a newer (or equal) copy, stored; 'kept': the server's copy is older than the cached one;
 * 'no-data': nothing published for this pid (a cached copy is dropped: the group is gone); 'offline': the server could
 * not be reached or answered an error (the cache stays); 'bad': the stored data does not open (dropped).
 * @param {{server: string, pid: string, pkey: string, storage: Storage|null, fetch: typeof fetch, timeout?: number,
 *   cached?: {snap: any, updatedAt: number}|null}} p
 * @returns {Promise<{kind: 'snapshot'|'kept'|'no-data'|'offline'|'bad', snap?: any, data?: string, updatedAt?: number}>}
 */
export async function refreshSnapshot({ server, pid, pkey, storage, fetch: f, timeout = TIMEOUT, cached = null }) {
  const key = CACHE_PREFIX + pid;
  let res;
  try {
    res = await getWithTimeout(f, `${server.replace(/\/+$/, '')}/v1/parent/${pid}`, timeout);
  } catch (_) {
    res = null;
  }
  if (res && res.status === 404) {
    drop(storage, key);
    return { kind: 'no-data' };
  }
  let body = null;
  if (res && res.ok) { try { body = await res.json(); } catch (_) { body = null; } }
  if (!body || typeof body.data !== 'string') return { kind: 'offline' };
  let snap;
  try {
    snap = await decryptSnapshot(pkey, body.data);
    if (!isSnapshot(snap)) throw new Error('shape');
  } catch (_) {
    drop(storage, key);
    return { kind: 'bad' };
  }
  const updatedAt = Number(body.updatedAt) || 0;
  if (cached && cached.updatedAt > updatedAt) return { kind: 'kept', snap: cached.snap }; // an older replica's copy
  storeCached(storage, pid, body.data, updatedAt);
  return { kind: 'snapshot', snap, data: body.data, updatedAt };
}

/** Keep a child's snapshot (still encrypted). */
export function storeCached(storage, pid, data, updatedAt) {
  try { storage?.setItem(CACHE_PREFIX + pid, JSON.stringify({ data, updatedAt })); } catch (_) { /* full or private mode */ }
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

/** The fields the view reads, with the right types (a snapshot from a newer app may add more). */
export function isSnapshot(s) {
  return !!s && typeof s === 'object' && s.v === 1 && typeof s.name === 'string' && Array.isArray(s.months)
    && s.months.length > 0 && s.months.every((m) => m && typeof m.title === 'string' && Array.isArray(m.days))
    && !!s.honor && typeof s.honor === 'object' && Array.isArray(s.honor.rows);
}

// ---------- rendering ----------

/** The brand line of a child: the mosque logo (or the app icon) + «<mosque> — رجال الفجر». */
export function brand(snap, iconSrc) {
  const logo = snap && typeof snap.logo === 'string' && snap.logo.startsWith('data:image/') ? snap.logo : '';
  const mosque = snap && typeof snap.mosque === 'string' ? snap.mosque.trim() : '';
  return h('div', { class: 'pp-brand' },
    logo
      ? h('span', { class: 'pp-logo-plate' }, h('img', { class: 'pp-logo', src: logo, alt: mosque ? `شعار ${mosque}` : 'شعار المسجد' }))
      : h('img', { class: 'brand-mark', src: iconSrc, alt: '' }),
    h('p', { class: 'pp-mosque' }, mosque ? `${mosque} — ` : '', h('span', { class: 'brand-name' }, TEXT.app)));
}

/**
 * The child's round avatar: the snapshot's photo (since 1.10), else the initials on a colour from the id, as the app's
 * student avatars. Decorative: the name is always next to it.
 * @param {any} snap the snapshot, or null @param {{id: string, name: string}} child @param {string} [cls]
 */
export function childAvatar(snap, child, cls = '') {
  const name = (snap && typeof snap.name === 'string' && snap.name) || child.name;
  if (snap && isSnapshotPhoto(snap.photo)) {
    return h('img', { class: ['pp-avatar', 'is-photo', cls], src: snap.photo, alt: '', 'aria-hidden': 'true', 'data-avatar': 'photo' });
  }
  return h('span', { class: ['pp-avatar', cls], style: `background:${avatarColor(avatarHue(child.id)).css}`, 'aria-hidden': 'true', 'data-avatar': 'initials' },
    initials(name));
}

/**
 * A state card: loading, no data yet, offline (with a retry).
 * @param {'loading'|'no-data'|'offline'} state @param {string} text @param {() => void} [retry]
 * @param {'h1'|'h2'|'p'} [tag]
 */
export function stateCard(state, text, retry, tag = 'h2') {
  const icons = { loading: '…', 'no-data': '☾', offline: '⟳' };
  return h('section', { class: ['card', 'pp-state'], 'data-state': state, role: state === 'loading' ? 'status' : 'alert', 'aria-busy': state === 'loading' ? 'true' : null },
    h('span', { class: 'pp-state-icon', 'aria-hidden': 'true' }, icons[state]),
    h(tag, { class: 'pp-state-text' }, text),
    retry ? h('button', { type: 'button', class: 'btn btn-primary', onClick: retry }, TEXT.retry) : null);
}

/**
 * The child view: the avatar, name and halaqa (or `opts.hero` in their place: the portal's confirmation card), the
 * month tabs with the calendar, the honor board and «آخر تحديث».
 * @param {any} snap @param {number} now
 * @param {{child?: {id: string, name: string}, hero?: HTMLElement}} [opts]
 * @returns {HTMLElement[]}
 */
export function childView(snap, now, opts = {}) {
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
  if (tabs.length > 1) select(0, false);
  else { panel.removeAttribute('role'); panel.removeAttribute('tabindex'); panel.replaceChildren(...monthView(tabs[0], snap)); }
  return [
    opts.hero || h('section', { class: ['card', 'card-hero', 'pp-child', opts.child && 'has-avatar'] },
      opts.child ? childAvatar(snap, opts.child, 'pp-child-avatar') : null,
      h('div', { class: 'pp-child-titles' },
        h('h1', { class: 'pp-name', tabindex: '-1' }, snap.name),
        snap.halaqa ? h('p', { class: 'pp-halaqa' }, snap.halaqa) : null)),
    h('section', { class: ['card', 'pp-attendance'], 'aria-labelledby': 'pp-att-h' },
      h('h2', { id: 'pp-att-h', class: 'card-title' }, TEXT.attendance),
      tabs.length > 1 ? h('div', { class: ['segmented', 'is-block', 'pp-tabs'], role: 'tablist', 'aria-label': 'الشهر' }, buttons) : null,
      panel),
    honorView(snap),
    h('p', { class: 'pp-updated' }, TEXT.updated + updatedText(snap, now)),
  ];
}

/** «قبل ساعتين», from the snapshot's own stamp. */
export function updatedText(snap, now) {
  return timeAgo(Number(snap?.at), now) || '—';
}

/** «١٨ من ٢٢ يوماً», «٣ من ٥ أيام», «١ من ١ يوم». @param {number} n */
export function outOfDays(n) {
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
