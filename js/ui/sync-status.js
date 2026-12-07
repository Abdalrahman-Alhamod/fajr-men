// The sync status in words and colour: the header dot (top bar, before the settings button) and the status lines of
// the «المزامنة» tab. Hidden while sync is off. Green: synced in the last 10 minutes; amber: changes waiting, offline
// or not synced lately; red: the last run failed (it is retried on its own).

import { h } from './dom.js';
import { setSyncRole } from './sync-gate.js';
import { timeAgo, countLabel } from '../core/format.js';
import * as sync from '../data/sync.js';
import { getSyncState } from '../data/repo.js';

const FRESH = 10 * 60_000;

export const SYNC_TEXT = Object.freeze({
  running: 'جارٍ المزامنة…',
  offline: 'لا يوجد إنترنت — ستتم المزامنة تلقائياً لاحقاً',
  failed: 'تعذّرت المزامنة — ستُعاد المحاولة تلقائياً',
  never: 'لم تتم المزامنة بعد',
  tooLarge: 'بعض بيانات يوم كبير لم تُرفع',
});

/** @typedef {import('../data/sync.js').SyncStatus} SyncStatus */

const failed = (s) => !!s.error && s.error !== 'offline' && s.error !== 'too_large' && s.error !== 'removed';

/**
 * The main status line: «آخر مزامنة: قبل دقيقتين», offline, failed, running; '' when sync is off.
 * @param {SyncStatus} s
 * @param {number} [now]
 * @returns {string}
 */
export function syncStatusText(s, now = Date.now()) {
  if (!s || s.state === 'off') return '';
  if (s.state === 'running') return SYNC_TEXT.running;
  if (s.error === 'offline') return SYNC_TEXT.offline;
  if (failed(s)) return SYNC_TEXT.failed;
  if (s.lastSyncAt != null) return `آخر مزامنة: ${timeAgo(s.lastSyncAt, now)}`;
  return SYNC_TEXT.never;
}

/**
 * «٣ تغييرات بانتظار الرفع», or '' with nothing waiting.
 * @param {number} n
 * @returns {string}
 */
export function pendingText(n) {
  if (!(n > 0)) return '';
  return `${countLabel(n, { one: 'تغيير واحد', two: 'تغييران', few: 'تغييرات', many: 'تغييراً' })} بانتظار الرفع`;
}

/**
 * The dot's colour: null (sync off), 'ok', 'warn' or 'error'.
 * @param {SyncStatus} s
 * @param {number} [now]
 * @returns {'ok'|'warn'|'error'|null}
 */
export function syncTone(s, now = Date.now()) {
  if (!s || s.state === 'off') return null;
  if (failed(s)) return 'error';
  if (s.error === 'offline' || s.pending > 0 || s.error === 'too_large') return 'warn';
  return s.lastSyncAt != null && now - s.lastSyncAt <= FRESH ? 'ok' : 'warn';
}

/** The full status in one line (the dot's accessible name). */
export function syncSummary(s, now = Date.now()) {
  return [syncStatusText(s, now), pendingText(s?.pending), s?.error === 'too_large' ? SYNC_TEXT.tooLarge : '']
    .filter(Boolean).join('، ');
}

const realApi = { syncStatus: sync.syncStatus, onSyncStatus: sync.onSyncStatus, getSyncState };

/**
 * The header indicator: a link to the sync tab holding a coloured dot, named by the status text. It follows
 * onSyncStatus (and the clock, for «قبل … دقائق» and the 10-minute freshness) for as long as the app runs, and
 * keeps the duplicates gate's role current.
 * @param {{api?: {syncStatus: () => SyncStatus, onSyncStatus: (fn: (s: SyncStatus) => void) => () => void,
 *   getSyncState: () => Promise<any>}, now?: () => number}} [opts]
 * @returns {{el: HTMLElement, paint: () => void, ready: Promise<void>, destroy: () => void}} `ready`: the role is
 *   known (await it before the first view, which reads the duplicates gate once)
 */
export function createSyncIndicator({ api = realApi, now = () => Date.now() } = {}) {
  const dot = h('span', { class: 'sync-dot', 'aria-hidden': 'true' });
  const el = h('a', { href: '#/settings?tab=sync', class: 'btn btn-icon btn-ghost sync-indicator', hidden: true, 'aria-label': 'المزامنة' }, dot);
  let status = api.syncStatus();
  let roleSeq = 0;
  const paint = () => {
    const tone = syncTone(status, now());
    el.hidden = !tone;
    if (!tone) return;
    const text = syncSummary(status, now());
    el.setAttribute('aria-label', text);
    el.title = text;
    dot.dataset.tone = tone;
    dot.classList.toggle('is-running', status.state === 'running');
  };
  const learnRole = async () => {
    const seq = ++roleSeq;
    // Always the stored state (null = off): before startSync's first status the status still says 'off'.
    let role = null;
    try { role = (await api.getSyncState())?.role ?? null; } catch (_) { /* closed */ }
    if (seq === roleSeq) setSyncRole(role);
  };
  const off = api.onSyncStatus((s) => {
    const was = status;
    status = s;
    paint();
    if (s.state !== was.state || s.state === 'idle') learnRole();
  });
  const timer = setInterval(paint, 30_000);
  paint();
  const ready = learnRole();
  return { el, paint, ready, destroy: () => { off(); clearInterval(timer); } };
}
