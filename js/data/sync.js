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
// Failures: offline waits for `online` (no backoff); 401 / 403 removed / 404 no_group turn sync off, keep the
// data and leave a "removed" (or "group_deleted") marker (it survives a reload until dismissSyncEnded or a new group); a push the server
// refuses for its content (403 forbidden, 413, 422, 507) keeps its rows queued but never stops the pull, and the run
// reports `unknown`; a row over the server's cap is dropped from the outbox and noted (status `too_large`, kept
// until dismissed); a member never pushes `reset:` (main only). Anything else backs off 30 s, 2 min, then 10 min
// (a 429's Retry-After replaces the step's delay). The backoff resets on success and on a manual run. A run where every pulled row was skipped still advances, and
// reports `unknown` without backoff.
// After a successful run, with `publish` on (the app), the parent pages are published without waiting
// (data/parent-publish.js): a manual run publishes at once; an automatic one at most every 30 minutes, and a publish
// that spacing skipped runs when it ends (a timer) or when the app goes to the background, whichever comes first.
// Triggers (startSync): app start, `online`, back to visible, 20 s after the last local write (the `fajr:outbox`
// event repo.js dispatches whenever a transaction queues keys; the ones applyRemote causes are ignored) and every
// 5 min while visible. While a retry is pending, only `online` and manual runs bypass it.
// A run also asks for the device list, to learn this device's role when another main changed it: the first run after
// start, every manual run, every 6th run otherwise, and right after the server refused a push as forbidden. Every pull
// page also carries the role (stored before the page is applied: a scanner applies records differently).
// Demotion to scanner, learned from a push refused with 403 forbidden_kind (a scanner may push only `day` records) or
// from the role a pull page or the device list reports: the queued keys that are not `day:` are dropped
// (repo.dropRefusedEdits). When edits were dropped from a device that was not a scanner yet, the pull restarts from
// seq 0 so the group's versions replace them, and `fajr:sync-demoted` ({dropped}) is dispatched on window, once per
// run (the header shows the notice). After a refused push the days are pushed again in the same run; a second
// forbidden_kind in the same push step is reported like any refused push (no loop). A main made member or scanner
// drops its queued `reset:` (never accepted from them), and a push refused as forbidden for it is retried at the end
// of the same run.
// The group lifecycle (create, join, invite, devices, recovery, leave) is at the end of this file.
// Nothing here logs: tokens, keys and payloads never reach the console.

import * as repo from './repo.js';
import * as api from './sync-api.js';
import { importKeys, recordKey, seal, open, newDataKey } from '../core/sync-crypto.js';
import { encodeInvite, encodeRecovery, parseSyncCode, isSyncServer, DEFAULT_SYNC_SERVER } from '../core/sync-code.js';
import { solvePow } from '../core/pow.js';
import { duplicateGroups } from '../core/names.js';
import { publishParents } from './parent-publish.js';

const DEBOUNCE = 20_000;
const PERIOD = 5 * 60_000;
const STALE = 2 * 60_000;
const BACKOFF = [30_000, 2 * 60_000, 10 * 60_000];
const LOCK = 'fajr-sync';
const ENVELOPE = '{"rows":[]}'.length;
const ROLE_EVERY = 6;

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
 * @property {string|null} error       the last run's SyncResult error; with sync off 'removed' (this device) or
 *   'group_deleted' (the whole group) until dismissed (dismissSyncEnded); with no run error, 'too_large' while
 *   dropped records are not dismissed
 */

const defaults = () => ({
  fetch: undefined,
  now: () => Date.now(),
  visibility: () => (typeof document !== 'undefined' ? document.visibilityState : 'visible'),
  online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id),
  publish: false,
});

let deps = defaults();
let started = false;
let off = []; // listener removers
let retryTimer = null, debounceTimer = null, periodicTimer = null, publishTimer = null;
let failures = 0;
let applying = 0;
let current = null; // the running run
let queued = null;  // one follow-up run requested while running
let queuedReason = null;
let phase = /** @type {'idle'|'running'|'error'} */ ('idle');
let lastErr = /** @type {string|null} */ (null);
/** @type {SyncStatus} */
let status = { state: 'off', lastSyncAt: null, pending: 0, error: null };
const listeners = new Set();
let channel = null;
let otherBusyUntil = 0;
let uploadProgress = null; // (acked: number) => void while a create/join uploads this phone's data
let roleRuns = 0; // runs since the role was last asked for (0: the next run asks)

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
  let pending = 0, ended = null;
  if (st) { try { pending = (await repo.listOutbox()).length; } catch (_) { /* closed */ } }
  else { try { ended = await repo.getSyncEnded(); } catch (_) { /* closed */ } }
  publish({
    state: st ? phase : 'off',
    lastSyncAt: st?.lastPullAt ?? null,
    pending,
    // Off: 'removed' / 'group_deleted' while the server's ending is not dismissed (it survives a reload). On: the
    // last run's error, else a pending notice that records were too large to send.
    error: !st
      ? (ended ? (ended.reason === 'group_deleted' ? 'group_deleted' : 'removed') : null)
      : lastErr ?? (st.tooLarge ? 'too_large' : null),
  });
}

function setPhase(p, err) {
  phase = p;
  if (err !== undefined) lastErr = err;
  publish({ ...status, state: status.state === 'off' && p !== 'running' ? 'off' : p, error: lastErr });
}

/**
 * Dismiss the notices that outlive a run: «أُزيل هذا الجهاز» after the server removed this device (or its group),
 * and the records dropped as too large.
 * @returns {Promise<void>}
 */
export async function dismissSyncEnded() {
  if (lastErr === 'removed' || lastErr === 'group_deleted') lastErr = null;
  try {
    await repo.clearSyncEnded();
    const st = await repo.getSyncState();
    if (st?.tooLarge) await repo.setSyncState({ tooLarge: 0 });
  } catch (_) { /* closed */ }
  await refresh();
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
 * `publish: true` (the app) publishes the parent pages after each successful run (data/parent-publish.js, at most
 * once every 30 minutes but at once after a manual run, from every device but a «ماسح» scanner); off by default, so
 * engine tests switching devices never race a publisher.
 * @param {{fetch?: typeof fetch, now?: () => number, visibility?: () => string, online?: () => boolean,
 *   setTimeout?: (fn: () => void, ms: number) => any, clearTimeout?: (id: any) => void, triggers?: boolean,
 *   publish?: boolean}} [opts]
 * @returns {void}
 */
export function startSync(opts = {}) {
  stopSync();
  const { triggers = true, ...rest } = opts;
  deps = { ...defaults(), ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) };
  started = true;
  failures = 0;
  roleRuns = 0;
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
  on(window, 'pagehide', () => flushPublish());
  on(window, 'fajr:outbox', () => {
    refresh();
    if (applying) return; // a key queued by our own applyRemote: the run pushes it before it ends
    if (debounceTimer !== null) deps.clearTimeout(debounceTimer);
    debounceTimer = deps.setTimeout(() => { debounceTimer = null; trigger('write'); }, DEBOUNCE);
  });
  if (typeof document !== 'undefined') {
    on(document, 'visibilitychange', () => {
      if (deps.visibility() === 'visible') { trigger('visible'); armPeriodic(); } else { clearPeriodic(); flushPublish(); }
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
  for (const t of [retryTimer, debounceTimer, periodicTimer, publishTimer]) if (t !== null) deps.clearTimeout(t);
  retryTimer = debounceTimer = periodicTimer = publishTimer = null;
  channel?.close();
  channel = null;
  started = false;
}

// ---------- parent pages ----------

/** Publish the parent pages after a successful run; `force` (a manual run, the app going away) skips the 30-minute
 * spacing. A run the spacing skipped is scheduled for when it ends. @param {boolean} force */
function publishAfterRun(force) {
  if (publishTimer !== null) deps.clearTimeout(publishTimer);
  publishTimer = null;
  publishParents({ fetch: deps.fetch, now: deps.now, setTimeout: deps.setTimeout, clearTimeout: deps.clearTimeout, force })
    .then((r) => {
      if (r?.skipped !== 'soon' || !started || publishTimer !== null) return;
      publishTimer = deps.setTimeout(() => { publishTimer = null; publishAfterRun(false); }, Math.max(0, r.wait || 0) + 1000);
    })
    .catch(() => {});
}

/** The app goes to the background (or closes) with a skipped publish still due: publish it now. */
function flushPublish() {
  if (publishTimer === null || !deps.publish) return;
  publishAfterRun(true);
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
    // The follow-up runs with the latest caller's reason, a manual one winning.
    queuedReason = queuedReason === 'manual' ? 'manual' : reason;
    if (!queued) {
      const next = () => { queued = null; const r = queuedReason; queuedReason = null; return syncNow({ reason: r }); };
      queued = current.then(next, next);
    }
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
    const o = { server: state.server, token: state.token, fetch: deps.fetch, setTimeout: deps.setTimeout, clearTimeout: deps.clearTimeout };
    const push = { refused: null, tooLarge: 0, demoted: false, announced: false };
    const wasMain = state.role === 'main';
    await pushStep(o, keys, state, counts, push);
    // A refused push (403 forbidden, 413, 422, 507) never stops the pull: this device keeps receiving the group.
    await pullAll(o, keys, state, counts, push);
    if (roleRuns === 0 || reason === 'manual' || push.refused?.code === 'forbidden') {
      if (await learnRole(o, state, push)) await pullAll(o, keys, state, counts, push); // demoted: from 0
      roleRuns = 0;
    }
    roleRuns = (roleRuns + 1) % ROLE_EVERY;
    // A main's reset refused because it is no longer main: that reset is gone now (setSyncState, dropRefusedEdits),
    // so the rest of the outbox goes out in this run.
    if (push.refused?.code === 'forbidden' && wasMain && state.role !== 'main') push.refused = null;
    if (!push.refused && (await repo.listOutbox()).length) await pushStep(o, keys, state, counts, push);
    if (push.refused) {
      await patchState(state, { lastPullAt: deps.now() }); // the pull itself succeeded
      throw push.refused;
    }
    const t = deps.now();
    const allSkipped = counts.skipped > 0 && counts.pulled === 0;
    await patchState(state, { lastPushAt: t, lastPullAt: t, lastError: allSkipped ? 'unknown' : null });
    failures = 0;
    clearRetry();
    const res = { ok: !allSkipped, ...counts };
    if (allSkipped) res.error = 'unknown';
    setPhase(allSkipped ? 'error' : 'idle', allSkipped ? 'unknown' : null);
    await refresh();
    // Parent pages (data/parent-publish.js): fired and forgotten, so the run and its lock never wait for it.
    if (res.ok && deps.publish) publishAfterRun(reason === 'manual');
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
    const ended = code === 'no_group' ? 'group_deleted' : 'removed';
    clearRetry();
    failures = 0;
    try {
      const cur = await repo.getSyncState();
      if (cur && cur.group === state.group && cur.token === state.token) await repo.setSyncState(null, { ended });
    } catch (_) { /* closed */ }
    setPhase('idle', ended);
    await refresh();
    return { ok: false, ...counts, error: code === 'no_group' ? 'no_group' : 'removed' };
  }
  let error;
  if (REFUSED.has(code)) error = 'unknown';
  else if (code === 'unreachable' && !deps.online()) error = 'offline';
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

// Remember (in the state, so it survives a reload) how many records were dropped as too large to send.
async function noteTooLarge(state, push) {
  if (!push.tooLarge) return;
  const n = push.tooLarge;
  push.tooLarge = 0;
  await patchState(state, { tooLarge: (Number((await repo.getSyncState())?.tooLarge) || 0) + n });
}

// Write to the stored state only while it is still the one this run started with (a leave meanwhile wins).
async function patchState(state, patch) {
  const cur = await repo.getSyncState();
  if (!cur || cur.group !== state.group || cur.token !== state.token) throw new Stopped();
  await repo.setSyncState(patch);
}

// The device's current role, once per run (another main may have promoted or demoted it): stored when it changed
// (setSyncState seeds the group reset on a demotion). A failure here is left to the pull of the next run.
async function learnRole(o, state, push) {
  let list;
  try { list = (await api.listDevices(o))?.devices; } catch (_) { return false; }
  const me = Array.isArray(list) ? list.find((d) => d && d.me === true) : null;
  return me ? storeRole(state, me.role, push) : false;
}

const ROLES = ['main', 'member', 'scanner'];

// Store a role the server reported for this device (the device list or a pull page) when it changed. Becoming a
// scanner drops what a scanner cannot send (becomeScanner). True when the pull must start again from 0: a demotion
// to scanner, or a main made member with an unsent reset (repo setSyncState resets lastSeq to take the group's).
async function storeRole(state, role, push) {
  if (!ROLES.includes(role) || role === state.role) return false;
  if (role === 'scanner') return becomeScanner(state, push);
  await patchState(state, { role });
  state.role = role;
  const cur = await repo.getSyncState();
  if (cur?.lastSeq === 0 && state.lastSeq !== 0) {
    state.lastSeq = 0;
    return true;
  }
  return false;
}

// Drop the queued keys a scanner cannot send and store the role (repo.dropRefusedEdits), then follow the stored
// state. A demotion (edits dropped) is announced at once, at most once per run.
async function becomeScanner(state, push) {
  const { dropped, demoted } = await repo.dropRefusedEdits(state);
  const cur = await repo.getSyncState();
  if (!cur || cur.group !== state.group || cur.token !== state.token) throw new Stopped();
  state.role = cur.role;
  state.lastSeq = cur.lastSeq;
  if (demoted && !push.announced) {
    push.announced = true;
    announceDemotion(dropped.length);
  }
  return demoted;
}

// Codes of a push the server refuses for its content (not for who we are, nor for the rate): retrying the same rows
// gets the same answer, so the run goes on (later batches, the pull) and reports the error.
const REFUSED = new Set(['forbidden', 'too_large', 'bad_request', 'group_full']);

// Push the outbox once. Refused as forbidden_kind (this device is now a scanner): drop the edits a scanner cannot
// send, restart the pull from 0 (repo.dropRefusedEdits), and push what is left (the days) once more. A second
// forbidden_kind (keys queued meanwhile) is kept queued and reported as a refused push: the next run tries again.
async function pushStep(o, keys, state, counts, push) {
  for (let i = 0; ; i++) {
    push.demoted = false;
    await pushAll(o, keys, state, counts, push);
    await noteTooLarge(state, push);
    if (!push.demoted) return;
    if (i > 0) { push.refused = new api.SyncError('forbidden_kind', 403); return; }
    await becomeScanner(state, push);
  }
}

// The notice of a demotion, at most once per run (ui/sync-status.js shows it).
function announceDemotion(dropped) {
  if (typeof window === 'undefined') return;
  try { window.dispatchEvent(new CustomEvent('fajr:sync-demoted', { detail: { dropped } })); } catch (_) { /* its own */ }
}

// Push the outbox in batches bounded by rows and by body bytes; ack each batch after the server's 200. A key with
// nothing to push is acked with its batch, and so is a `reset:` on a member (main only: the server refuses it).
// A row larger than the server's cap for its kind is acked without sending (it can never be accepted) and counted
// in `push.tooLarge`. A refused batch stays queued and is remembered in `push.refused`. A batch refused as
// forbidden_kind stops the push (`push.demoted`): pushStep drops what a scanner cannot send, then pushes again.
async function pushAll(o, keys, state, counts, push) {
  const entries = await repo.listOutbox();
  let rows = [], acks = [], size = ENVELOPE;
  const flush = async () => {
    try {
      if (rows.length) {
        await api.push(o, `{"rows":[${rows.join(',')}]}`);
        counts.pushed += rows.length;
      }
      if (acks.length) {
        await repo.ackOutbox(acks);
        try { uploadProgress?.(acks.length); } catch (_) { /* the listener's failure is its own */ }
      }
    } catch (e) {
      if (e instanceof api.SyncError && e.code === 'forbidden_kind') push.demoted = true;
      else if (!(e instanceof api.SyncError && REFUSED.has(e.code))) throw e;
      else push.refused = e;
    }
    rows = []; acks = []; size = ENVELOPE;
  };
  for (const e of entries) {
    if (push.demoted) return;
    const rec = await repo.readForPush(e.key);
    if (!rec || (rec.kind === 'reset' && state.role !== 'main')) { acks.push(e); continue; }
    const updatedAt = Math.max(1, Math.ceil(Number(rec.updatedAt) || 0));
    const data = await seal(keys, { kind: rec.kind, id: rec.id, payload: rec.payload });
    if (data.length > (api.MAX_DATA[rec.kind] ?? 0)) { push.tooLarge++; acks.push(e); continue; }
    const row = JSON.stringify({ key: await recordKey(keys, rec.kind, rec.id), kind: rec.kind, updatedAt, data });
    if (rows.length && (rows.length >= api.MAX_PUSH_ROWS || size + row.length + 1 > api.MAX_BODY)) await flush();
    rows.push(row);
    acks.push(e);
    size += row.length + 1;
  }
  await flush();
}

// Pull from lastSeq until done; apply each page, then advance lastSeq to the page's `next`. A page whose role turns
// this device into a scanner with edits dropped is not applied: the pull starts again from 0.
async function pullAll(o, keys, state, counts, push) {
  let since = Number(state.lastSeq) || 0;
  for (;;) {
    const page = await api.pull(o, since);
    if (!page || !Array.isArray(page.rows) || !Number.isSafeInteger(page.next)) throw new api.SyncError('bad_answer', 200);
    // Before applying: a scanner takes pulled records differently (repo-sync applyRemote).
    if (page.role !== undefined && (await storeRole(state, page.role, push))) {
      since = 0;
      continue;
    }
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
      since = state.lastSeq = page.next;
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
  try {
    if ((await repo.listOutbox()).length) return true;
  } catch (_) { return false; } // repo closed
  return !(st.lastPullAt != null && deps.now() - st.lastPullAt <= STALE);
}

// ---------- group lifecycle (spec §5.1) ----------
// Create, join, invite, devices, recovery, leave. One operation at a time (a second one is refused with `busy`).
// Every failure is thrown as an Error whose message is the Arabic text to show and whose `code` says why
// (LIFECYCLE_TEXT's keys, or the server's code when it has no text of its own).

/** The sync server the app uses when none is entered in «خيارات متقدمة» (core/sync-code.js; parent.html reads it there). */
export { DEFAULT_SYNC_SERVER };

/** Messages of the lifecycle failures, by code. */
export const LIFECYCLE_TEXT = Object.freeze({
  invite_expired: 'انتهت صلاحية رمز الانضمام — اطلب رمزاً جديداً',
  invite_used: 'استُخدم هذا الرمز من قبل — اطلب رمزاً جديداً',
  last_main: 'يجب أن يبقى جهاز رئيسي واحد على الأقل',
  invalid_code: 'رمز غير صالح',
  duplicates: 'يوجد طلاب بأسماء مكررة — عالجها أولاً من قائمة الطلاب',
  group_full: 'وصلت مجموعة المسجد إلى الحد الأقصى من الأجهزة',
  rate_limited: 'محاولات كثيرة — حاول بعد قليل',
  unreachable: 'تعذّر الوصول إلى خادم المزامنة — تحقق من الإنترنت',
  bad_server: 'عنوان المزامنة غير صالح',
  bad_name: 'اكتب اسماً لهذا الجهاز',
  already_synced: 'هذا الجهاز مشترك في مزامنة — اخرج منها أولاً',
  not_synced: 'المزامنة غير مفعّلة على هذا الجهاز',
  busy: 'عملية أخرى جارية — انتظر حتى تنتهي',
  aborted: 'أُلغيت العملية',
  forbidden: 'لم يعد هذا الجهاز رئيسياً',
  sole_main: 'أنت الجهاز الرئيسي الوحيد — اجعل جهازاً آخر رئيسياً أولاً، أو احذف مزامنة المسجد',
  // A device whose app is too old to be a scanner (409 update_required): on the main, and on the joining phone.
  update_required: 'حدّث التطبيق على ذلك الجهاز ثم افتحه مرة، وبعدها اجعله ماسحاً',
  update_required_join: 'حدّث التطبيق ثم امسح رمز الانضمام مرة أخرى',
  // The sync server's Worker predates roles: it cannot make a scanner (docs/SYNC-SERVER.md, deploy order).
  server_outdated: 'حدّث خادم المزامنة أولاً',
  other: 'تعذّرت العملية — حاول مرة أخرى',
});

let lifecycleBusy = false;

/** @param {string} code @param {string} [text] */
function lifecycleError(code, text) {
  const e = new Error(text ?? LIFECYCLE_TEXT[code] ?? LIFECYCLE_TEXT.other);
  /** @type {any} */ (e).code = code;
  return e;
}

/** A failure as a lifecycle error (an api SyncError gets its Arabic text; ours pass through). */
function asLifecycle(e, { joining = false } = {}) {
  if (e && typeof e === 'object' && typeof e.code === 'string' && !(e instanceof api.SyncError)) return e;
  if (!(e instanceof api.SyncError)) return lifecycleError('other');
  const code = e.code;
  if (code === 'unreachable') return lifecycleError(deps.online() ? 'unreachable' : 'offline', LIFECYCLE_TEXT.unreachable);
  // Joining: a secret the group does not know, or a group that no longer exists, is a code that does not work.
  if (joining && (code === 'unauthorized' || code === 'no_group' || code === 'bad_request')) return lifecycleError('invalid_code');
  if (joining && code === 'update_required') return lifecycleError(code, LIFECYCLE_TEXT.update_required_join);
  return lifecycleError(code, LIFECYCLE_TEXT[code] ?? LIFECYCLE_TEXT.other);
}

async function exclusive(fn, opts) {
  if (lifecycleBusy) throw lifecycleError('busy');
  lifecycleBusy = true;
  try {
    if (!deps.online()) throw lifecycleError('offline', LIFECYCLE_TEXT.unreachable);
    return await fn();
  } catch (e) {
    throw asLifecycle(e, opts);
  } finally {
    lifecycleBusy = false;
  }
}

/** The stored state, or a `not_synced` failure. */
async function requireState() {
  const st = await repo.getSyncState();
  if (!st) throw lifecycleError('not_synced');
  return st;
}

const apiOpts = (server, token) => ({ server, token, fetch: deps.fetch, setTimeout: deps.setTimeout, clearTimeout: deps.clearTimeout });
const authed = (st) => apiOpts(st.server, st.token);

// The characters the server strips from a device name (server/src/handler.js NAME_JUNK): C0/C1 controls and bidi
// embeddings/overrides/isolates. Stripped here too, so a name of only these is refused as missing, not as a bad code.
const NAME_JUNK = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

/** @param {unknown} name */
function cleanDeviceName(name) {
  const n = typeof name === 'string' ? name.replace(NAME_JUNK, '').trim() : '';
  if (!n || n.length > 60) throw lifecycleError('bad_name');
  return n;
}

async function refuseDuplicates() {
  if (duplicateGroups(await repo.listStudents()).length) throw lifecycleError('duplicates');
}

async function refuseSynced() {
  if (await repo.getSyncState()) throw lifecycleError('already_synced');
}

const freshState = (fields) => ({
  ...fields, lastSeq: 0, lastPushAt: null, lastPullAt: null, lastError: null, sessionPulledAfter: 0,
});

/**
 * Upload this phone's own data to the group (after a create, or after a join's first pull): queue every record,
 * then run, reporting {phase: 'upload', done, total}. Never throws: the group exists by now, the triggers retry.
 */
async function uploadAll(onProgress) {
  let total = 0, done = 0;
  try { total = await repo.queueAll(); } catch (_) { /* closed: the next run pushes what it finds */ }
  const report = () => { try { onProgress?.({ phase: 'upload', done: Math.min(done, total), total }); } catch (_) { /* its own */ } };
  report();
  uploadProgress = (n) => { done += n; report(); };
  try { await syncNow({ reason: 'manual' }); } catch (_) { /* reported in the status */ } finally { uploadProgress = null; }
}

/**
 * Create a sync group for this mosque; this device becomes its main. Refused while local students share a name.
 * The proof of work may take seconds: `onProgress({phase: 'prepare'})` is reported first, and `signal` aborts it
 * (nothing is created). As soon as the group exists the recovery code is reported ({phase: 'ready', recoveryCode}),
 * then this phone's data is uploaded ({phase: 'upload', done, total}). The recovery code is also returned; no
 * device keeps it.
 * @param {{server: string, deviceName: string, onProgress?: (p: {phase: 'prepare'|'ready'|'upload', done?: number,
 *   total?: number, recoveryCode?: string}) => void,
 *   signal?: AbortSignal}} opts
 * @returns {Promise<{recoveryCode: string}>}
 */
export function createGroup({ server, deviceName, onProgress, signal } = /** @type {any} */ ({})) {
  return exclusive(async () => {
    const url = typeof server === 'string' ? server.trim() : '';
    if (!isSyncServer(url)) throw lifecycleError('bad_server');
    const name = cleanDeviceName(deviceName);
    await refuseSynced();
    await refuseDuplicates();
    if (signal?.aborted) throw lifecycleError('aborted');
    try { onProgress?.({ phase: 'prepare' }); } catch (_) { /* its own */ }
    const o = apiOpts(url);
    const ch = await api.getChallenge(o);
    let nonce;
    try { nonce = await solvePow(String(ch?.challenge ?? ''), Number(ch?.bits), { signal }); } catch (e) {
      throw lifecycleError(signal?.aborted ? 'aborted' : 'other');
    }
    if (signal?.aborted) throw lifecycleError('aborted');
    const res = await api.createGroup(o, { deviceName: name, challenge: ch.challenge, nonce });
    // From here the group exists: no abort, and the recovery code is always returned.
    const dataKey = newDataKey();
    await repo.setSyncState(freshState({
      server: url, group: res.group, deviceId: res.deviceId, token: res.token, role: 'main', deviceName: name, dataKey,
    }));
    const recoveryCode = encodeRecovery({ server: url, group: res.group, secret: res.recovery, key: dataKey });
    // The code is shown before the (possibly long) first upload: the group is usable from now on.
    try { onProgress?.({ phase: 'ready', recoveryCode }); } catch (_) { /* its own */ }
    await uploadAll(onProgress);
    return { recoveryCode };
  });
}

/**
 * Join a group with an invite (as member) or a recovery code (as main; the code is rotated and the new one returned
 * in `recoveryCode`, and reported first as {phase: 'ready', recoveryCode}). Refused while local students share a
 * name. The group is pulled first, then this phone's own data is merged in and uploaded.
 * @param {string} text  the scanned or typed code
 * @param {{deviceName: string, onProgress?: (p: {phase: 'ready'|'upload', done?: number, total?: number,
 *   recoveryCode?: string}) => void}} opts
 * @returns {Promise<{role: 'main'|'member'|'scanner', recoveryCode?: string}>}
 */
export function joinWithCode(text, { deviceName, onProgress } = /** @type {any} */ ({})) {
  return exclusive(async () => {
    const code = parseSyncCode(text);
    if (!code) throw lifecycleError('invalid_code');
    // An invite's expiry is checked by the server, whose clock decides (this phone's may be wrong).
    const name = cleanDeviceName(deviceName);
    await refuseSynced();
    await refuseDuplicates();
    const res = await api.join(apiOpts(code.server), { group: code.group, secret: code.secret, deviceName: name });
    const role = res?.role === 'main' || res?.role === 'scanner' ? res.role : 'member';
    await repo.setSyncState(freshState({
      server: code.server, group: code.group, deviceId: res.deviceId, token: res.token, role, deviceName: name,
      dataKey: code.key,
    }));
    const out = /** @type {{role: 'main'|'member'|'scanner', recoveryCode?: string}} */ ({ role });
    if (code.type === 'recovery' && typeof res.recovery === 'string') {
      out.recoveryCode = encodeRecovery({ server: code.server, group: code.group, secret: res.recovery, key: code.key });
      try { onProgress?.({ phase: 'ready', recoveryCode: out.recoveryCode }); } catch (_) { /* its own */ }
    }
    try { await syncNow({ reason: 'manual' }); } catch (_) { /* reported in the status */ }
    await uploadAll(onProgress);
    return out;
  }, { joining: true });
}

/**
 * A join code for a new phone (main only): valid 10 minutes, for one join. The phone joins with `role` (default
 * member; scanner: attendance only).
 * @param {{role?: 'member'|'scanner'}} [opts]
 * @returns {Promise<{code: string, expiresAt: number}>}
 */
export function createInvite({ role = 'member' } = {}) {
  return exclusive(async () => {
    const st = await requireState();
    const asked = role === 'scanner' ? 'scanner' : 'member';
    const res = await mainCall(st, () => api.createInvite(authed(st), asked));
    // A Worker from before roles ignores the role and answers a member invite without saying so: never shown as a
    // scanner invite (it would join as a full member).
    if (asked === 'scanner' && res?.role !== 'scanner') throw lifecycleError('server_outdated');
    const code = encodeInvite({ server: st.server, group: st.group, secret: res.secret, key: st.dataKey, expiresAt: res.expiresAt });
    return { code, expiresAt: res.expiresAt };
  });
}

/**
 * A new recovery code (main only); the previous one stops working.
 * @returns {Promise<string>}
 */
export function reissueRecovery() {
  return exclusive(async () => {
    const st = await requireState();
    const res = await mainCall(st, () => api.reissueRecovery(authed(st)));
    return encodeRecovery({ server: st.server, group: st.group, secret: res.recovery, key: st.dataKey });
  });
}

/**
 * The group's devices (this one has `me: true`). Learns this device's role on the way. Not exclusive: it changes
 * nothing on the server.
 * @returns {Promise<{id: string, name: string, role: 'main'|'member'|'scanner', joinedAt: number, lastSeen: number, me: boolean}[]>}
 */
export async function listDevices() {
  try {
    if (!deps.online()) throw lifecycleError('offline', LIFECYCLE_TEXT.unreachable);
    const st = await requireState();
    const list = (await api.listDevices(authed(st)))?.devices;
    if (!Array.isArray(list)) throw lifecycleError('other');
    const me = list.find((d) => d && d.me === true);
    if (me && ROLES.includes(me.role)) await setRoleIfSame(st, me.role);
    return list.map((d) => ({ id: d.id, name: d.name, role: d.role, joinedAt: d.joinedAt, lastSeen: d.lastSeen, me: !!d.me }));
  } catch (e) {
    throw asLifecycle(e);
  }
}

/** @param {string} id (main only) @returns {Promise<void>} */
export function removeDevice(id) {
  return exclusive(async () => {
    const st = await requireState();
    await mainCall(st, () => api.removeDevice(authed(st), String(id)));
  });
}

/** @param {string} id (main only) @returns {Promise<void>} */
export function promoteDevice(id) {
  return exclusive(async () => {
    const st = await requireState();
    await mainCall(st, () => api.setRole(authed(st), String(id), 'main'));
  });
}

/** @param {string} id (main only; this device itself too, while another main remains) @returns {Promise<void>} */
export function demoteDevice(id) {
  return setDeviceRole(id, 'member');
}

/**
 * Give a device a role (main only; this device itself too, while another main remains: `last_main` otherwise).
 * @param {string} id
 * @param {'main'|'member'|'scanner'} role
 * @returns {Promise<void>}
 */
export function setDeviceRole(id, role) {
  return exclusive(async () => {
    if (!ROLES.includes(role)) throw lifecycleError('other');
    const st = await requireState();
    try {
      await mainCall(st, () => api.setRole(authed(st), String(id), role));
    } catch (e) {
      // A Worker from before roles refuses the scanner role as a bad request.
      if (role === 'scanner' && e instanceof api.SyncError && e.code === 'bad_request') throw lifecycleError('server_outdated');
      throw e;
    }
    if (String(id) === st.deviceId) await setRoleIfSame(st, role);
  });
}

/**
 * Leave the group: the server forgets this device, sync turns off, the local data stays. A server that already
 * dropped the device or its group counts as done. The group's only main is refused (`last_main`, with the
 * sole_main guidance).
 * @returns {Promise<void>}
 */
export function leaveGroup() {
  return exclusive(() => endGroup(async (st) => {
    try {
      await api.removeDevice(authed(st), 'me');
    } catch (e) {
      if (e instanceof api.SyncError && e.code === 'last_main') throw lifecycleError('last_main', LIFECYCLE_TEXT.sole_main);
      throw e;
    }
  }));
}

/**
 * Delete the group on the server (main only): every device's sync ends. The local data stays.
 * @returns {Promise<void>}
 */
export function deleteGroup() {
  return exclusive(() => endGroup((st) => mainCall(st, () => api.deleteGroup(authed(st)))));
}

/**
 * Codes of a leave or delete that failed because the server could not be reached (no answer, this phone offline, or
 * a server error): the UI then offers leaveLocally, so a mosque whose server is gone can still move to another.
 */
export const UNREACHABLE_CODES = Object.freeze(['unreachable', 'offline', 'server']);

/**
 * Leave the group on this device only, without asking the server (it could not be reached): sync turns off, the
 * local data stays, no «removed» marker is left. The server still lists this device until a main removes it (or the
 * group is cleaned up). Works offline.
 * @returns {Promise<void>}
 */
export async function leaveLocally() {
  if (lifecycleBusy) throw lifecycleError('busy');
  lifecycleBusy = true;
  try {
    await endGroup(async () => {});
  } catch (e) {
    throw asLifecycle(e);
  } finally {
    lifecycleBusy = false;
  }
}

async function endGroup(call) {
  const st = await requireState();
  try {
    await call(st);
  } catch (e) {
    const gone = e instanceof api.SyncError && (e.code === 'removed' || e.code === 'no_group' || e.code === 'unauthorized');
    if (!gone) throw e;
  }
  const cur = await repo.getSyncState();
  if (cur && cur.group === st.group && cur.token === st.token) await repo.setSyncState(null);
  lastErr = null;
  await refresh();
}

/**
 * A main-only call; a 403 forbidden means this device is no longer main: a stored main becomes member (the next run
 * learns whether it is a scanner), then fail.
 */
async function mainCall(st, fn) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof api.SyncError && e.code === 'forbidden' && st.role === 'main') await setRoleIfSame(st, 'member').catch(() => {});
    throw e;
  }
}

/** Store a role learned from the server, while the stored state is still `st`'s group and token. */
async function setRoleIfSame(st, role) {
  const cur = await repo.getSyncState();
  if (!cur || cur.group !== st.group || cur.token !== st.token || cur.role === role) return;
  await repo.setSyncState({ role });
}
