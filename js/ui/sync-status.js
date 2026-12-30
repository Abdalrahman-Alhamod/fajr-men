// The sync status in words and colour: the header dot (top bar, before the settings button) and the status lines of
// the «المزامنة» tab. Hidden while sync is off. Green: synced in the last 10 minutes; amber: changes waiting, offline
// or not synced lately; red: the last run failed (it is retried on its own).

import { h, modal, toast } from './dom.js';
import { setSyncRole, syncRole } from './sync-gate.js';
import { timeAgo, countLabel } from '../core/format.js';
import * as sync from '../data/sync.js';
import { getSyncState } from '../data/repo.js';

const FRESH = 10 * 60_000;

export const SYNC_TEXT = Object.freeze({
  running: 'جارٍ المزامنة…',
  offline: 'لا يوجد إنترنت — ستتم المزامنة تلقائياً لاحقاً',
  failed: 'تعذّرت المزامنة — ستُعاد المحاولة تلقائياً',
  never: 'لم تتم المزامنة بعد',
  tooLarge: 'بعض البيانات كبيرة جداً ولم تُرفع',
  demoted: 'تغيّر دور هذا الجهاز إلى ماسح — أُلغيت تعديلاته غير المرسلة',
});

/** @typedef {import('../data/sync.js').SyncStatus} SyncStatus */

const NOT_FAILED = new Set(['offline', 'too_large', 'removed', 'group_deleted']);
const failed = (s) => !!s.error && !NOT_FAILED.has(s.error);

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
  // The engine dropped this device's unsent edits after it was made a scanner (data/sync.js): say so, and follow
  // the new role right away.
  const onDemoted = () => { toast(SYNC_TEXT.demoted, 'warn'); learnRole(); };
  if (typeof window !== 'undefined') window.addEventListener('fajr:sync-demoted', onDemoted);
  paint();
  const ready = learnRole();
  return {
    el, paint, ready,
    destroy: () => { off(); clearInterval(timer); if (typeof window !== 'undefined') window.removeEventListener('fajr:sync-demoted', onDemoted); },
  };
}

// ---------- the pre-send check (spec §5.7) ----------

export const PRESEND_TEXT = Object.freeze({
  title: 'لم تكتمل المزامنة',
  text: 'قد لا يتضمّن التقرير ما سجّله المشرفون الآخرون.',
  syncSend: 'مزامنة الآن ثم الإرسال',
  sendAnyway: 'إرسال على أي حال',
  failed: 'تعذّرت المزامنة — يمكنك الإرسال على أي حال',
  slow: 'الإنترنت بطيء — المزامنة مستمرة، ويمكنك الإرسال الآن',
  synced: 'تمت المزامنة — اضغط للإرسال',
  send: 'إرسال',
});

/** Longest wait (ms) for «مزامنة الآن ثم الإرسال» before the report may go out anyway: on a weak mosque connection one
 * request can take up to the sync's 60-second timeout. The sync goes on in the background. */
export const PRESEND_WAIT = 8_000;

const SEND_REAL = Object.freeze({ syncStatus: sync.syncStatus, needsSyncBeforeSend: sync.needsSyncBeforeSend, syncNow: sync.syncNow, wait: PRESEND_WAIT });
let sendApi = SEND_REAL;

/**
 * Test hook: replace some of the calls behind ensureSyncedBeforeSend (merged over the real ones); null restores them.
 * @param {Partial<typeof SEND_REAL>|null} stub
 * @returns {void}
 */
export function _setSendApi(stub) {
  sendApi = stub ? { ...SEND_REAL, ...stub } : SEND_REAL;
}

let asking = null; // the check in progress: a second tap meanwhile starts nothing

/**
 * Before a report leaves the device: when changes are waiting or the last pull is not fresh, ask «لم تكتمل المزامنة»
 * with «مزامنة الآن ثم الإرسال» (sync first) and «إرسال على أي حال». A failed sync says so and leaves the choice
 * open. With sync on, `reload` runs before every «go on» (with or without the question): the view reloads students
 * and attendance, so the report holds everything stored, a background pull's records too, not only what it showed
 * when it was drawn. Resolves true to go on; false when the user closed the question or another check is already
 * open. With sync off it resolves true at once, reading nothing.
 * Callers that share straight from the tap (no dialog of their own) pass `gesture: true`: with sync on, when the
 * browser cannot confirm that the tap still counts as a user gesture after the check or the sync (it expired, or the
 * browser cannot tell, as on iOS 15), the dialog asks for one more tap («إرسال») before resolving.
 * @param {{reload?: () => (void|Promise<void>), gesture?: boolean}} [opts]
 * @returns {Promise<boolean>}
 */
export function ensureSyncedBeforeSend(opts = {}) {
  if (sendApi.syncStatus().state === 'off' && syncRole() === null) return Promise.resolve(true);
  if (asking) return Promise.resolve(false);
  const p = askBeforeSend(opts).finally(() => { if (asking === p) asking = null; });
  asking = p;
  return p;
}

/** True only when the browser confirms the tap still counts (iOS 15 has no navigator.userActivation: unknown). */
const gestureLive = () => navigator.userActivation?.isActive === true;

/** «تمت المزامنة — اضغط للإرسال» with one «إرسال»: the fresh tap the share sheet needs. */
async function askForTap() {
  const send = h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'sync-send' }, PRESEND_TEXT.send);
  const v = await modal({
    title: PRESEND_TEXT.synced,
    body: h('div', { class: 'presend', 'data-presend': '', 'data-presend-tap': '' }, h('div', { class: 'modal-actions' }, send)),
    onOpen(dialog, close) { send.addEventListener('click', () => close(true)); },
  });
  return v === true;
}

async function askBeforeSend({ reload, gesture = false }) {
  const fresh = async () => { try { await reload?.(); } catch (err) { console.error(err); } };
  let needed = false;
  try { needed = await sendApi.needsSyncBeforeSend(); } catch (_) { needed = false; }
  if (!needed) {
    await fresh();
    return !gesture || gestureLive() || askForTap();
  }
  const text = h('p', { class: 'presend-text' }, PRESEND_TEXT.text);
  const syncBtn = h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'sync-send' }, PRESEND_TEXT.syncSend);
  const anyBtn = h('button', { type: 'button', class: 'btn btn-ghost', 'data-action': 'send-anyway' }, PRESEND_TEXT.sendAnyway);
  const body = h('div', { class: 'presend', 'data-presend': '' }, text, h('div', { class: 'modal-actions' }, syncBtn, anyBtn));
  let ready = false; // synced, waiting for the tap that shares
  let closed = false; // the question was answered or dismissed (its overlay leaves the page 200 ms later)
  // Answered, dismissed, or «إرسال على أي حال» already on its way: a late sync result says nothing more.
  const gone = (dialog) => closed || !dialog.isConnected || anyBtn.getAttribute('aria-busy') === 'true';
  const asked = modal({
    title: PRESEND_TEXT.title,
    body,
    onOpen(dialog, closeModal) {
      const close = (v) => { closed = true; closeModal(v); }; // marked at once, before any late sync result runs
      anyBtn.addEventListener('click', async () => {
        if (anyBtn.getAttribute('aria-busy') === 'true') return;
        anyBtn.setAttribute('aria-busy', 'true');
        await fresh();
        anyBtn.removeAttribute('aria-busy');
        close(true);
      });
      syncBtn.addEventListener('click', async () => {
        if (ready) { close(true); return; }
        if (syncBtn.getAttribute('aria-busy') === 'true') return;
        syncBtn.setAttribute('aria-busy', 'true');
        syncBtn.disabled = anyBtn.disabled = true;
        syncBtn.textContent = SYNC_TEXT.running;
        // At most PRESEND_WAIT: then «إرسال على أي حال» is offered while the sync goes on; if it ends while the
        // question is still open, it goes on as if it had been quick.
        const run = Promise.resolve().then(() => sendApi.syncNow({ reason: 'manual' })).then((r) => !!r?.ok, () => false);
        let timer = 0;
        const slow = new Promise((res) => { timer = setTimeout(() => res('slow'), sendApi.wait); });
        const first = await Promise.race([run, slow]);
        clearTimeout(timer);
        if (first === 'slow') {
          anyBtn.disabled = false; // the sync button stays busy while the sync goes on
          if (gone(dialog)) return;
          toast(PRESEND_TEXT.slow, 'warn');
          anyBtn.focus();
          const late = await run;
          if (gone(dialog)) return;
          if (!late) {
            syncBtn.removeAttribute('aria-busy');
            syncBtn.textContent = PRESEND_TEXT.syncSend;
            syncBtn.disabled = false;
            toast(PRESEND_TEXT.failed, 'error');
            anyBtn.focus();
            return;
          }
        }
        const ok = first === true || first === 'slow'; // a 'slow' run that failed returned above
        if (ok) await fresh();
        syncBtn.removeAttribute('aria-busy');
        syncBtn.disabled = anyBtn.disabled = false;
        if (gone(dialog)) return;
        if (!ok) {
          syncBtn.textContent = PRESEND_TEXT.syncSend;
          toast(PRESEND_TEXT.failed, 'error');
          anyBtn.focus();
          return;
        }
        if (!gesture || gestureLive()) { close(true); return; }
        // The tap's activation has expired during the sync: the share sheet needs a fresh one.
        ready = true;
        dialog.querySelector('.modal-title').textContent = PRESEND_TEXT.synced;
        text.hidden = true;
        syncBtn.textContent = PRESEND_TEXT.send;
        anyBtn.hidden = true;
        syncBtn.focus();
      });
    },
  });
  asked.then(() => { closed = true; }, () => { closed = true; });
  const v = await asked;
  return v === true;
}
