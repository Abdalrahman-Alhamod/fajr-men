// The sync engine (spec §5.6): pushes this device's outbox to the group's mailbox and pulls the other devices'
// records, sealed with the group's data key. Every conflict is resolved by repo.applyRemote (the joins); the
// engine only moves records and keeps the bookkeeping (lastSeq, lastPullAt, the outbox acks).
//
// A run, under one lock per origin (Web Locks, else an in-tab flag plus BroadcastChannel "running" messages):
//   1. push the outbox in batches of ≤ 200 rows and ≤ ~3 MB of JSON; a batch is acked only after the server's 200
//      (a change made meanwhile keeps its newer stamp and stays queued);
//   2. pull pages from lastSeq until `done` (pages may stop early at the server's byte limit);
//   3. decrypt each row ({kind, id, payload} sealed as a whole; the server row's updatedAt is passed on), skip a
//      row that does not decrypt or whose opaque key is not recordKey(kind, id);
//   4. applyRemote the page, and only after it committed advance lastSeq to the page's `next` (past skipped rows
//      too: a damaged or forged row must not stop sync forever);
//   5. push once more when the outbox is not empty (keys the apply queued, scans made meanwhile), so a run ends
//      converged.
// Failures: offline waits for `online` (no backoff); 401 / 403 removed / 404 no_group turn sync off and keep the
// data; anything else backs off 30 s, 2 min, then 10 min (a 429's Retry-After replaces the step's delay). The
// backoff resets on success and on a manual run. A run where every pulled row was skipped still advances, and
// reports `unknown` without backoff.
// Triggers (startSync): app start, `online`, back to visible, 20 s after the last local write (the `fajr:outbox`
// event repo.js dispatches whenever a transaction queues keys; the ones applyRemote causes are ignored) and every
// 5 min while visible. While a retry is pending, only `online` and manual runs bypass it.
// Nothing here logs: tokens, keys and payloads never reach the console.

import * as repo from './repo.js';
import * as api from './sync-api.js';
import { importKeys, recordKey, seal, open } from '../core/sync-crypto.js';

const DEBOUNCE = 20_000;
const PERIOD = 5 * 60_000;
const STALE = 2 * 60_000;
const BACKOFF = [30_000, 2 * 60_000, 10 * 60_000];
const LOCK = 'fajr-sync';
const ENVELOPE = '{"rows":[]}'.length;

/**
 * @typedef {object} SyncResult
 * @property {boolean} ok
 * @property {number} pushed   rows sent
 * @property {number} pulled   rows decrypted and handed to applyRemote
 * @property {number} [skipped] pulled rows skipped (no decrypt, key mismatch)
 * @property {'offline'|'removed'|'no_group'|'unreachable'|'rate_limited'|'unknown'} [error]
 */

/**
 * @typedef {object} SyncStatus
 * @property {'off'|'idle'|'running'|'error'} state
 * @property {number|null} lastSyncAt  end of the last successful run (epoch ms)
 * @property {number} pending          outbox entries
 * @property {string|null} error       the last run's SyncResult error ('removed' also after sync turned off)
 */

const defaults = () => ({
  fetch: undefined,
  now: () => Date.now(),
  visibility: () => (typeof document !== 'undefined' ? document.visibilityState : 'visible'),
  online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id),
});

let deps = defaults();
let started = false;
let off = []; // listener removers
let retryTimer = null, debounceTimer = null, periodicTimer = null;
let failures = 0;
let applying = 0;
let current = null; // the running run
let queued = null;  // one follow-up run requested while running
let phase = /** @type {'idle'|'running'|'error'} */ ('idle');
let lastErr = /** @type {string|null} */ (null);
/** @type {SyncStatus} */
let status = { state: 'off', lastSyncAt: null, pending: 0, error: null };
const listeners = new Set();
let channel = null;
let otherBusyUntil = 0;

// ---------- status ----------

function publish(next) {
  if (next.state === status.state && next.lastSyncAt === status.lastSyncAt && next.pending === status.pending
    && next.error === status.error) return;
  status = next;
  for (const fn of [...listeners]) {
    try { fn({ ...status }); } catch (_) { /* a listener's failure is its own */ }
  }
}

async function readState() {
  try { return await repo.getSyncState(); } catch (_) { return null; } // repo closed (tests, other tab upgraded)
}

/** Re-read the stored state and the outbox size, then publish. */
async function refresh() {
  const st = await readState();
  let pending = 0;
  if (st) { try { pending = (await repo.listOutbox()).length; } catch (_) { /* closed */ } }
  publish({
    state: st ? phase : 'off',
    lastSyncAt: st?.lastPullAt ?? null,
    pending,
    error: st ? lastErr : lastErr === 'removed' ? 'removed' : null,
  });
}

function setPhase(p, err) {
  phase = p;
  if (err !== undefined) lastErr = err;
  publish({ ...status, state: status.state === 'off' && p !== 'running' ? 'off' : p, error: lastErr });
}

/** @returns {SyncStatus} */
export function syncStatus() {
  return { ...status };
}

/**
 * Listen to status changes (every change of state, lastSyncAt, pending or error).
 * @param {(s: SyncStatus) => void} fn
 * @returns {() => void} unsubscribe
 */
export function onSyncStatus(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---------- lifecycle and triggers ----------

/**
 * Configure the engine and install its triggers (called once from app.js). Calling it again replaces the previous
 * configuration. Tests inject `fetch`, `now`, `visibility`, `online`, `setTimeout`/`clearTimeout`, and may pass
 * `triggers: false` to only configure (no listeners, no start run, no periodic timer; retries are still scheduled).
 * @param {{fetch?: typeof fetch, now?: () => number, visibility?: () => string, online?: () => boolean,
 *   setTimeout?: (fn: () => void, ms: number) => any, clearTimeout?: (id: any) => void, triggers?: boolean}} [opts]
 * @returns {void}
 */
export function startSync(opts = {}) {
  stopSync();
  const { triggers = true, ...rest } = opts;
  deps = { ...defaults(), ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) };
  started = true;
  failures = 0;
  phase = 'idle';
  lastErr = null;
  if (!(typeof navigator !== 'undefined' && navigator.locks?.request) && typeof BroadcastChannel === 'function') {
    channel = new BroadcastChannel(LOCK);
    channel.onmessage = (e) => { otherBusyUntil = e.data === 'running' ? deps.now() + 2 * 60_000 : 0; };
  }
  refresh();
  if (!triggers || typeof window === 'undefined') return;
  const on = (target, type, fn) => { target.addEventListener(type, fn); off.push(() => target.removeEventListener(type, fn)); };
  on(window, 'online', () => trigger('online'));
  on(window, 'fajr:outbox', () => {
    refresh();
    if (applying) return; // a key queued by our own applyRemote: the run pushes it before it ends
    if (debounceTimer !== null) deps.clearTimeout(debounceTimer);
    debounceTimer = deps.setTimeout(() => { debounceTimer = null; trigger('write'); }, DEBOUNCE);
  });
  if (typeof document !== 'undefined') {
    on(document, 'visibilitychange', () => {
      if (deps.visibility() === 'visible') { trigger('visible'); armPeriodic(); } else clearPeriodic();
    });
  }
  trigger('start');
  armPeriodic();
}

/**
 * Remove the triggers and timers (a run in progress finishes). syncNow keeps working with the last configuration.
 * @returns {void}
 */
export function stopSync() {
  for (const f of off.splice(0)) f();
  for (const t of [retryTimer, debounceTimer, periodicTimer]) if (t !== null) deps.clearTimeout(t);
  retryTimer = debounceTimer = periodicTimer = null;
  channel?.close();
  channel = null;
  started = false;
}

function clearPeriodic() {
  if (periodicTimer !== null) deps.clearTimeout(periodicTimer);
  periodicTimer = null;
}
function armPeriodic() {
  clearPeriodic();
  if (!started || deps.visibility() !== 'visible') return;
  periodicTimer = deps.setTimeout(() => { periodicTimer = null; trigger('periodic'); armPeriodic(); }, PERIOD);
}

// An automatic trigger: skipped while a backoff retry is pending (except `online`).
function trigger(reason) {
  if (retryTimer !== null && reason !== 'online') return;
  syncNow({ reason }).catch(() => {});
}

function scheduleRetry(ms) {
  if (retryTimer !== null) deps.clearTimeout(retryTimer);
  retryTimer = null;
  if (!started) return;
  retryTimer = deps.setTimeout(() => { retryTimer = null; syncNow({ reason: 'retry' }).catch(() => {}); }, ms);
}
function clearRetry() {
  if (retryTimer !== null) deps.clearTimeout(retryTimer);
  retryTimer = null;
}

// ---------- runs ----------

/**
 * Run a sync now. A call during a run gets one follow-up run (shared by every call made meanwhile).
 * `reason: 'manual'` («مزامنة الآن») resets the backoff.
 * @param {{reason?: string}} [opts]
 * @returns {Promise<SyncResult>}
 */
export function syncNow({ reason = 'manual' } = {}) {
  if (reason === 'manual') failures = 0;
  if (current) {
    queued ||= current.then(() => { queued = null; return syncNow({ reason }); });
    return queued;
  }
  const p = (async () => {
    try { return await locked(reason); } finally { if (current === p) current = null; }
  })();
  current = p;
  return p;
}

/**
 * Resolves when no run is in progress or queued (tests, UI).
 * @returns {Promise<void>}
 */
export async function syncIdle() {
  while (current || queued) {
    try { await (queued || current); } catch (_) { /* reported by the run */ }
  }
}

function locked(reason) {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) return navigator.locks.request(LOCK, () => run(reason));
  // No Web Locks: another tab announced a run (it pushes the same outbox: same database). Skip this one.
  if (otherBusyUntil > deps.now()) return Promise.resolve({ ok: true, pushed: 0, pulled: 0 });
  try { channel?.postMessage('running'); } catch (_) { /* closed */ }
  return run(reason).finally(() => { try { channel?.postMessage('done'); } catch (_) { /* closed */ } });
}

class Stopped extends Error {}

/** @returns {Promise<SyncResult>} */
async function run(reason) {
  if (reason === 'manual') failures = 0;
  const state = await readState();
  if (!state) { phase = 'idle'; await refresh(); return { ok: false, pushed: 0, pulled: 0 }; }
  if (!deps.online()) {
    setPhase('error', 'offline');
    await refresh();
    return { ok: false, pushed: 0, pulled: 0, error: 'offline' };
  }
  setPhase('running', null);
  const counts = { pushed: 0, pulled: 0, skipped: 0 };
  try {
    const keys = await importKeys(state.dataKey);
    const o = { server: state.server, token: state.token, fetch: deps.fetch };
    await pushAll(o, keys, counts);
    await pullAll(o, keys, state, counts);
    if ((await repo.listOutbox()).length) await pushAll(o, keys, counts);
    const t = deps.now();
    const allSkipped = counts.skipped > 0 && counts.pulled === 0;
    await patchState(state, { lastPushAt: t, lastPullAt: t, lastError: allSkipped ? 'unknown' : null });
    failures = 0;
    clearRetry();
    const res = { ok: !allSkipped, ...counts };
    if (allSkipped) res.error = 'unknown';
    setPhase(allSkipped ? 'error' : 'idle', allSkipped ? 'unknown' : null);
    await refresh();
    return res;
  } catch (e) {
    return fail(e, state, counts);
  }
}

/** @returns {Promise<SyncResult>} */
async function fail(e, state, counts) {
  if (e instanceof Stopped) { setPhase('idle', null); await refresh(); return { ok: false, ...counts }; }
  const code = e instanceof api.SyncError ? e.code : 'unknown';
  if (code === 'removed' || code === 'unauthorized' || code === 'no_group') {
    clearRetry();
    failures = 0;
    try {
      const cur = await repo.getSyncState();
      if (cur && cur.group === state.group && cur.token === state.token) await repo.setSyncState(null);
    } catch (_) { /* closed */ }
    setPhase('idle', 'removed');
    await refresh();
    return { ok: false, ...counts, error: code === 'no_group' ? 'no_group' : 'removed' };
  }
  let error;
  if (code === 'unreachable' && !deps.online()) error = 'offline';
  else if (code === 'unreachable' || code === 'server' || (e instanceof api.SyncError && e.status >= 500)) error = 'unreachable';
  else if (code === 'rate_limited') error = 'rate_limited';
  else error = 'unknown';
  if (error !== 'offline') {
    failures++;
    const step = BACKOFF[Math.min(failures, BACKOFF.length) - 1];
    scheduleRetry(error === 'rate_limited' && e.retryAfter ? e.retryAfter * 1000 : step);
  }
  try { await patchState(state, { lastError: error }); } catch (_) { /* stopped or closed */ }
  setPhase('error', error);
  await refresh();
  return { ok: false, ...counts, error };
}

// Write to the stored state only while it is still the one this run started with (a leave meanwhile wins).
async function patchState(state, patch) {
  const cur = await repo.getSyncState();
  if (!cur || cur.group !== state.group || cur.token !== state.token) throw new Stopped();
  await repo.setSyncState(patch);
}

// Push the outbox in batches bounded by rows and by body bytes; ack each batch after the server's 200. A key with
// nothing to push is acked with its batch. A row too large for the server stays queued (sending it would make the
// server refuse its whole batch).
async function pushAll(o, keys, counts) {
  const entries = await repo.listOutbox();
  let rows = [], acks = [], size = ENVELOPE;
  const flush = async () => {
    if (rows.length) {
      await api.push(o, `{"rows":[${rows.join(',')}]}`);
      counts.pushed += rows.length;
    }
    if (acks.length) await repo.ackOutbox(acks);
    rows = []; acks = []; size = ENVELOPE;
  };
  for (const e of entries) {
    const rec = await repo.readForPush(e.key);
    if (!rec) { acks.push(e); continue; }
    const updatedAt = Math.max(1, Math.ceil(Number(rec.updatedAt) || 0));
    const data = await seal(keys, { kind: rec.kind, id: rec.id, payload: rec.payload });
    if (data.length > (api.MAX_DATA[rec.kind] ?? 0)) continue;
    const row = JSON.stringify({ key: await recordKey(keys, rec.kind, rec.id), kind: rec.kind, updatedAt, data });
    if (rows.length && (rows.length >= api.MAX_PUSH_ROWS || size + row.length + 1 > api.MAX_BODY)) await flush();
    rows.push(row);
    acks.push(e);
    size += row.length + 1;
  }
  await flush();
}

// Pull from lastSeq until done; apply each page, then advance lastSeq to the page's `next`.
async function pullAll(o, keys, state, counts) {
  let since = Number(state.lastSeq) || 0;
  for (;;) {
    const page = await api.pull(o, since);
    if (!page || !Array.isArray(page.rows) || !Number.isSafeInteger(page.next)) throw new api.SyncError('bad_answer', 200);
    const items = [];
    for (const row of page.rows) {
      const item = await decode(keys, row);
      if (item) items.push(item); else counts.skipped++;
    }
    if (items.length) {
      applying++;
      try { await repo.applyRemote(items); } finally { applying--; }
      counts.pulled += items.length;
    }
    const advanced = page.next > since;
    if (advanced) {
      await patchState(state, { lastSeq: page.next });
      since = page.next;
    }
    if (page.done || !page.rows.length || !advanced) return;
  }
}

/** A pulled row as an applyRemote item, or null (does not decrypt, wrong shape, key not its kind:id). */
async function decode(keys, row) {
  if (!row || typeof row !== 'object' || typeof row.data !== 'string') return null;
  let obj;
  try { obj = await open(keys, row.data); } catch (_) { return null; }
  if (!obj || typeof obj !== 'object' || obj.kind !== row.kind || typeof obj.id !== 'string') return null;
  if ((await recordKey(keys, obj.kind, obj.id)) !== row.key) return null;
  return { kind: obj.kind, id: obj.id, payload: obj.payload, updatedAt: row.updatedAt };
}

/**
 * Before sending (reports, WhatsApp): true when this device has unpushed changes or its last pull is older than
 * 2 minutes. False with sync off.
 * @returns {Promise<boolean>}
 */
export async function needsSyncBeforeSend() {
  const st = await readState();
  if (!st) return false;
  if ((await repo.listOutbox()).length) return true;
  return !(st.lastPullAt != null && deps.now() - st.lastPullAt <= STALE);
}
