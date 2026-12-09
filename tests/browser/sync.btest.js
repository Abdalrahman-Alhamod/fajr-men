// The sync engine (js/data/sync.js) against the in-memory mailbox (fake-sync.js), with two or three simulated
// devices: each device is its own IndexedDB database, opened in turn (repo is one module, so a device switch closes
// one database and opens the other).
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import * as sync from '../../js/data/sync.js';
import { createFakeServer, MAX_BODY } from './fake-sync.js';
import { canonical } from '../../js/core/sync-join.js';
import { todayYmd, addDays } from '../../js/core/dates.js';
import { openDb, req, withTx } from '../../js/data/db.js';
import { importKeys, recordKey, seal, open } from '../../js/core/sync-crypto.js';
import { MAX_DATA } from '../../js/data/sync-api.js';
import { parseSyncCode, encodeInvite } from '../../js/core/sync-code.js';
import { duplicateGroups } from '../../js/core/names.js';

const SERVER = 'https://fake.sync/';
const names = [];
const at = (ymd, hh, mm) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d, hh, mm); };
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function fakeTimers() {
  let id = 0;
  const list = new Map();
  return {
    setTimeout(fn, ms) { list.set(++id, { fn, ms }); return id; },
    clearTimeout(i) { list.delete(i); },
    delays() { return [...list.values()].map((t) => t.ms).sort((a, b) => a - b); },
    /** Run (and drop) the first pending timer with this delay. */
    fire(ms) {
      for (const [i, t] of list) if (t.ms === ms) { list.delete(i); t.fn(); return true; }
      return false;
    },
  };
}

/**
 * One group on a fake server and helpers to add/switch devices. The engine is configured without triggers
 * (tests call syncNow); pass `triggers: true` to install them.
 */
async function setup({ fake: fakeOpts = {}, engine = {} } = {}) {
  const fake = createFakeServer({ pageSize: 3, ...fakeOpts });
  const group = fake.addGroup();
  const dataKey = crypto.getRandomValues(new Uint8Array(32));
  const timers = fakeTimers();
  const devs = {};
  sync.startSync({ fetch: fake.fetch, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, triggers: false, ...engine });
  async function use(label) {
    repo.closeRepo();
    await repo.initRepo(devs[label].name);
  }
  /** A new device with sync on (no first upload: call repo.queueAll() for that). */
  async function device(label, role = 'member', { syncOn = true } = {}) {
    const name = 'test-sync-' + crypto.randomUUID();
    names.push(name);
    const d = fake.addDevice(group, role);
    devs[label] = { name, ...d, role };
    repo.closeRepo();
    await repo.initRepo(name);
    if (syncOn) await enable(label);
  }
  async function enable(label) {
    const d = devs[label];
    await repo.setSyncState({
      server: SERVER, group, deviceId: d.deviceId, token: d.token, role: d.role, deviceName: label, dataKey,
      lastSeq: 0, lastPushAt: null, lastPullAt: null, lastError: null, sessionPulledAfter: 0,
    });
  }
  async function run(label, reason = 'manual') {
    await use(label);
    return sync.syncNow({ reason });
  }
  return { fake, group, dataKey, timers, devs, use, device, enable, run };
}

async function cleanup() {
  sync.stopSync();
  repo.closeRepo();
  for (const n of names.splice(0)) {
    await new Promise((res) => {
      const q = indexedDB.deleteDatabase(n);
      q.onsuccess = q.onerror = q.onblocked = () => res();
    });
  }
}

async function snapshot() {
  const students = (await repo.listStudents({ includeDeleted: true }))
    .map(({ photo, ...s }) => ({ ...s, photo: photo instanceof Blob ? photo.size : null }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const attendance = (await repo.listAttendance({ includeDeleted: true })).sort((a, b) => (a.id < b.id ? -1 : 1));
  return { students, attendance };
}
const live = (snap) => snap.attendance.filter((r) => !r.deleted);

test('sync: two offline scans of one student converge on the earliest time, deep-equal', async () => {
  try {
    const s = await setup();
    const ymd = todayYmd();
    await s.device('A', 'main');
    await s.device('B');
    await s.use('A');
    await repo.recordScan('FAJR1|XXXXXX|خالد', at(ymd, 5, 10));
    await s.use('B');
    await repo.recordScan('FAJR1|XXXXXX|خالد', at(ymd, 5, 12));
    for (let i = 0; i < 2; i++) {
      assert((await s.run('A')).ok, 'A ok');
      assert((await s.run('B')).ok, 'B ok');
    }
    await s.use('A');
    const a = await snapshot();
    await s.use('B');
    const b = await snapshot();
    assertEqual(live(a).length, 1);
    assertEqual(live(a)[0].time, '05:10');
    assertEqual(canonical(b), canonical(a), 'deep-equal');
    assertEqual((await repo.listOutbox()).length, 0, 'B converged');
  } finally { await cleanup(); }
});

test('sync: the same student edited on both sides converges to the newer edit', async () => {
  try {
    const s = await setup();
    await s.device('A', 'main');
    await s.device('B');
    await s.use('A');
    const st = await repo.createStudent({ name: 'سعيد' });
    await s.run('A');
    await s.run('B');
    await s.use('A');
    await repo.updateStudent(st.id, { name: 'سعيد من أ' });
    await tick();
    await s.use('B');
    await repo.updateStudent(st.id, { name: 'سعيد من ب', halaqa: 'الثانية' });
    await s.run('A');
    await s.run('B');
    await s.run('A');
    await s.use('A');
    const a = await snapshot();
    await s.use('B');
    const b = await snapshot();
    assertEqual(a.students.map((x) => [x.name, x.halaqa]), [['سعيد من ب', 'الثانية']]);
    assertEqual(canonical(b), canonical(a));
  } finally { await cleanup(); }
});

test('sync: a delete on B and a mark on A the same day converge', async () => {
  try {
    const s = await setup();
    const ymd = todayYmd();
    await s.device('A', 'main');
    await s.device('B');
    await s.use('A');
    const st = await repo.createStudent({ name: 'يوسف' });
    await s.run('A');
    await s.run('B');
    await s.use('A');
    await repo.markPresent(st.id, ymd, 'manual');
    await s.use('B');
    await repo.deleteStudent(st.id);
    for (let i = 0; i < 2; i++) { await s.run('A'); await s.run('B'); }
    await s.use('A');
    const a = await snapshot();
    await s.use('B');
    const b = await snapshot();
    assertEqual(canonical(b), canonical(a));
    assertEqual((await repo.listOutbox()).length, 0);
  } finally { await cleanup(); }
});

test('sync (review focus 1): a scan made while a pull is applied survives, stays queued and reaches the other device', async () => {
  try {
    const s = await setup();
    const ymd = todayYmd();
    await s.device('A', 'main');
    await s.device('B');
    await s.use('A');
    const y = await repo.createStudent({ name: 'ياسر' });
    await repo.markPresent(y.id, ymd, 'manual');
    await s.run('A');
    await s.use('B');
    s.fake.resetCounts();
    // One scan starts while B's first pull page is in flight (its transaction races the apply), another right
    // after the apply commits (from the `fajr:data` the apply dispatches), both before B's run ends.
    const scans = [];
    s.fake.inject(({ path, n }) => {
      if (path === '/v1/pull' && n === 1) scans.push(repo.recordScan('FAJR1|XXXXXX|خالد'));
    });
    const onData = () => { if (scans.length === 1) scans.push(repo.recordScan('FAJR1|ZZZZZZ|زيد')); };
    window.addEventListener('fajr:data', onData);
    let res;
    try { res = await sync.syncNow({ reason: 'manual' }); } finally { window.removeEventListener('fajr:data', onData); }
    s.fake.inject(null);
    assert(res.ok, 'B ok');
    assertEqual(scans.length, 2, 'both scans started during the run');
    for (const p of scans) assert(['created', 'added'].includes((await p).status));
    const b1 = await snapshot();
    assertEqual(live(b1).map((r) => r.studentId).sort(), [y.id, 'XXXXXX', 'ZZZZZZ'].sort(), 'B keeps all three');
    // Whatever the run did not push is still queued.
    // The day is either on the server with all three or still queued.
    const { importKeys, recordKey, open } = await import('../../js/core/sync-crypto.js');
    const keys = await importKeys(s.dataKey);
    const dayKey = await recordKey(keys, 'day', ymd);
    const row = s.fake.rows(s.group).find((r) => r.key === dayKey);
    const onServer = Object.keys((await open(keys, row.data)).payload.entries).sort();
    const queuedDay = (await repo.listOutbox()).some((e) => e.key === `day:${ymd}`);
    assert(queuedDay || canonical(onServer) === canonical([y.id, 'XXXXXX', 'ZZZZZZ'].sort()), 'nothing dropped from the outbox');
    await s.run('B');
    await s.run('A');
    await s.use('A');
    const a = await snapshot();
    assertEqual(live(a).map((r) => r.studentId).sort(), [y.id, 'XXXXXX', 'ZZZZZZ'].sort(), 'A got the scans');
    await s.use('B');
    assertEqual(canonical(await snapshot()), canonical(a));
  } finally { await cleanup(); }
});

test('sync (review focus 2): a lost second push batch is retried without loss or duplicates; a failed pull keeps lastSeq at the last applied page', async () => {
  try {
    const s = await setup({ fake: { pageSize: 100 } });
    await s.device('A', 'main', { syncOn: false });
    const alpha = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    const students = Array.from({ length: 250 }, (_, i) => ({
      id: 'S' + alpha[i % 32] + alpha[Math.floor(i / 32)] + 'AAA',
      name: `طالب ${i}`, registeredOn: '2026-01-01', createdAt: 1, updatedAt: 1 + i, deleted: false,
    }));
    await repo.importBackup({ app: 'fajr-attendance', version: 1, students, attendance: [] }, 'replace');
    await s.enable('A');
    const queued = await repo.queueAll();
    assert(queued > 200, 'more than one batch');
    s.fake.inject(({ path, n }) => (path === '/v1/push' && n === 2 ? 'lost' : undefined));
    const r1 = await sync.syncNow({ reason: 'manual' });
    assertEqual([r1.ok, r1.error], [false, 'unreachable']);
    assertEqual((await repo.listOutbox()).length, queued - 200, 'the first batch was acked, the rest kept');
    s.fake.inject(null);
    const r2 = await sync.syncNow({ reason: 'manual' });
    assert(r2.ok, 'retry ok');
    assertEqual((await repo.listOutbox()).length, 0);
    const rows = s.fake.rows(s.group);
    assertEqual(rows.length, queued, 'every record once');
    assertEqual(s.fake.seq(s.group), rows.length, 'no record stored twice');

    await s.device('B');
    s.fake.resetCounts();
    s.fake.inject(({ path, n }) => (path === '/v1/pull' && n === 2 ? 'network' : undefined));
    const r3 = await sync.syncNow({ reason: 'manual' });
    assertEqual(r3.error, 'unreachable');
    assertEqual((await repo.getSyncState()).lastSeq, rows[99].seq, 'lastSeq = the applied page\'s last seq');
    s.fake.inject(null);
    assert((await sync.syncNow({ reason: 'manual' })).ok);
    assertEqual((await repo.listStudents()).length, 250);
    assertEqual((await repo.getSyncState()).lastSeq, s.fake.seq(s.group));
  } finally { await cleanup(); }
});

test('sync (review focus 3): a device 3 h behind edits after seeing a newer edit, and its edit wins', async () => {
  const realNow = Date.now;
  try {
    const s = await setup();
    await s.device('A', 'main');
    await s.device('B');
    await s.use('A');
    const st = await repo.createStudent({ name: 'عمر' });
    await s.run('A');
    await s.run('B');
    await s.use('A');
    await repo.updateStudent(st.id, { name: 'عمر من أ' });
    await s.run('A');
    Date.now = () => realNow() - 3 * 60 * 60_000;
    try {
      await s.run('B');
      assertEqual((await repo.getStudent(st.id)).name, 'عمر من أ', 'B saw A\'s edit');
      await repo.updateStudent(st.id, { name: 'عمر من ب' });
      await s.run('B');
    } finally { Date.now = realNow; }
    await s.run('A');
    await s.use('A');
    assertEqual((await repo.getStudent(st.id)).name, 'عمر من ب');
    await s.use('B');
    assertEqual((await repo.getStudent(st.id)).name, 'عمر من ب');
  } finally { Date.now = realNow; await cleanup(); }
});

test('sync (review focus 5): 403 removed turns sync off, keeps the data and reports removed', async () => {
  try {
    const s = await setup();
    await s.device('B');
    await repo.createStudent({ name: 'حمزة' });
    s.fake.removeDevice(s.devs.B.token);
    const res = await sync.syncNow({ reason: 'manual' });
    assertEqual([res.ok, res.error], [false, 'removed']);
    assertEqual(await repo.getSyncState(), null);
    assertEqual(repo.syncEnabled(), false);
    assertEqual((await repo.listStudents()).map((x) => x.name), ['حمزة']);
    assertEqual([sync.syncStatus().state, sync.syncStatus().error], ['off', 'removed']);
    assertEqual(s.timers.delays(), [], 'no retry');
  } finally { await cleanup(); }
});

test('sync: a deleted group (404 no_group) turns sync off like a removal, with its own notice (final #11)', async () => {
  try {
    const s = await setup();
    await s.device('B');
    s.fake.deleteGroup(s.group);
    const res = await sync.syncNow({ reason: 'manual' });
    assertEqual(res.error, 'no_group');
    assertEqual(await repo.getSyncState(), null);
    assertEqual([sync.syncStatus().state, sync.syncStatus().error], ['off', 'group_deleted']);
    assertEqual((await repo.getSyncEnded()).reason, 'group_deleted');
    await sync.dismissSyncEnded();
    assertEqual(sync.syncStatus().error, null);
  } finally { await cleanup(); }
});

test('sync (review focus 5): an unreachable server reports unreachable and never blocks a scan', async () => {
  try {
    const s = await setup();
    await s.device('B');
    let release;
    s.fake.inject(() => new Promise((r) => { release = () => r('network'); }));
    const statuses = [];
    const off = sync.onSyncStatus((st) => statuses.push(st.state));
    const p = sync.syncNow({ reason: 'manual' });
    await tick(20);
    assertEqual(sync.syncStatus().state, 'running');
    const scan = await repo.recordScan('FAJR1|XXXXXX|خالد');
    assertEqual(scan.status, 'created', 'the scan finished while the request hung');
    release();
    const res = await p;
    off();
    assertEqual([res.ok, res.error], [false, 'unreachable']);
    assertEqual([sync.syncStatus().state, sync.syncStatus().error], ['error', 'unreachable']);
    assert(statuses.includes('running') && statuses.at(-1) === 'error', 'listeners saw the changes');
    assert((await repo.listOutbox()).some((e) => e.key.startsWith('day:')), 'the scan stays queued');
    assertEqual(sync.syncStatus().pending, (await repo.listOutbox()).length);
  } finally { await cleanup(); }
});

test('sync: needsSyncBeforeSend is true with pending changes or a stale pull, false right after a run', async () => {
  let clock = Date.now();
  try {
    const s = await setup({ engine: { now: () => clock } });
    await s.device('A', 'main');
    await repo.createStudent({ name: 'بلال' });
    assertEqual(await sync.needsSyncBeforeSend(), true, 'pending');
    assert((await sync.syncNow({ reason: 'manual' })).ok);
    assertEqual(await sync.needsSyncBeforeSend(), false, 'fresh');
    assertEqual(sync.syncStatus().lastSyncAt, clock);
    clock += 2 * 60_000 + 1;
    assertEqual(await sync.needsSyncBeforeSend(), true, 'stale pull');
    await repo.setSyncState(null);
    assertEqual(await sync.needsSyncBeforeSend(), false, 'sync off');
  } finally { await cleanup(); }
});

test('sync: pushes split by body size (photos), pulls loop over byte-limited pages', async () => {
  try {
    const s = await setup({ fake: { pageSize: 500 } });
    await s.device('A', 'main', { syncOn: false });
    const alpha = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    const bytes = new Uint8Array(34000);
    const students = [];
    for (let i = 0; i < 60; i++) {
      crypto.getRandomValues(bytes);
      let bin = '';
      for (let j = 0; j < bytes.length; j += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(j, j + 0x8000));
      students.push({ id: 'P' + alpha[i % 32] + alpha[Math.floor(i / 32)] + 'AAA', name: `صورة ${i}`, registeredOn: '2026-01-01',
        createdAt: 1, updatedAt: 1, deleted: false, photo: 'data:image/jpeg;base64,' + btoa(bin) });
    }
    await repo.importBackup({ app: 'fajr-attendance', version: 1, students, attendance: [] }, 'replace');
    await s.enable('A');
    const queued = await repo.queueAll();
    assert((await sync.syncNow({ reason: 'manual' })).ok);
    const pushes = s.fake.calls.filter((c) => c.path === '/v1/push');
    assert(pushes.length >= 2, 'more than one batch: ' + pushes.length);
    for (const c of pushes) assert(c.bodyLength <= MAX_BODY, 'body within 3 MB');
    assertEqual(s.fake.rows(s.group).length, queued);

    await s.device('B');
    s.fake.resetCounts();
    const res = await sync.syncNow({ reason: 'manual' });
    assert(res.ok);
    assert(s.fake.calls.filter((c) => c.path === '/v1/pull').length >= 2, 'several byte-limited pages');
    assertEqual((await repo.listStudents()).filter((x) => x.photo instanceof Blob).length, 60);
  } finally { await cleanup(); }
});

test('sync: 429 keeps the outbox and honours Retry-After; backoff 30 s, 2 min, 10 min; reset on success and on a manual run', async () => {
  try {
    const s = await setup();
    await s.device('A', 'main');
    await repo.createStudent({ name: 'أنس' });
    const before = await repo.listOutbox();
    s.fake.inject(({ path }) => (path === '/v1/push' ? { status: 429, error: 'rate_limited', retryAfter: 120 } : undefined));
    const r = await sync.syncNow({ reason: 'retry' });
    assertEqual([r.ok, r.error], [false, 'rate_limited']);
    assertEqual(await repo.listOutbox(), before, 'outbox intact');
    assertEqual(s.timers.delays(), [120_000], 'Retry-After');

    s.fake.inject(() => 'network');
    await sync.syncNow({ reason: 'retry' });
    assertEqual(s.timers.delays(), [120_000], 'second failure: 2 min (one retry timer)');
    assert(s.timers.fire(120_000));
    await sync.syncIdle();
    assertEqual(s.timers.delays(), [600_000], 'third: 10 min');
    await sync.syncNow({ reason: 'retry' });
    assertEqual(s.timers.delays(), [600_000], 'capped');
    await sync.syncNow({ reason: 'manual' });
    assertEqual(s.timers.delays(), [30_000], 'a manual run resets the backoff');
    s.fake.inject(null);
    assert((await sync.syncNow({ reason: 'retry' })).ok);
    assertEqual(s.timers.delays(), [], 'success clears the retry');
    s.fake.inject(() => 'network');
    await sync.syncNow({ reason: 'retry' });
    assertEqual(s.timers.delays(), [30_000], 'success reset the backoff');
  } finally { await cleanup(); }
});

test('sync: offline waits for `online` without backoff', async () => {
  let online = false;
  try {
    const s = await setup({ engine: { online: () => online, triggers: true, visibility: () => 'hidden' } });
    await s.device('A', 'main');
    await repo.createStudent({ name: 'معاذ' });
    const r = await sync.syncNow({ reason: 'manual' });
    assertEqual([r.ok, r.error], [false, 'offline']);
    assertEqual([sync.syncStatus().state, sync.syncStatus().error], ['error', 'offline']);
    assertEqual(s.fake.calls.length, 0, 'no request');
    assert(!s.timers.delays().some((ms) => ms >= 30_000 && ms !== 300_000), 'no backoff timer');
    online = true;
    window.dispatchEvent(new Event('online'));
    await tick();
    await sync.syncIdle();
    assertEqual((await repo.listOutbox()).length, 0, 'synced on online');
    assertEqual(sync.syncStatus().state, 'idle');
  } finally { await cleanup(); }
});

test('sync: a row that does not decrypt or whose key does not match is skipped, the run goes on', async () => {
  try {
    const { seal, importKeys, recordKey } = await import('../../js/core/sync-crypto.js');
    const s = await setup();
    await s.device('A', 'main');
    await repo.createStudent({ name: 'طارق' });
    await s.run('A');
    const keys = await importKeys(s.dataKey);
    s.fake.putRaw(s.group, { key: 'junk', kind: 'student', updatedAt: 5, data: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
    const forged = { id: 'FFFFFF', name: 'مزور', registeredOn: '2026-01-01', createdAt: 1, updatedAt: 9, deleted: false };
    s.fake.putRaw(s.group, { key: await recordKey(keys, 'student', 'GGGGGG'), kind: 'student', updatedAt: 9,
      data: await seal(keys, { kind: 'student', id: 'FFFFFF', payload: forged }) });
    await s.device('B');
    const res = await sync.syncNow({ reason: 'manual' });
    assert(res.ok, 'run ok');
    assertEqual(res.skipped, 2);
    assertEqual((await repo.listStudents()).map((x) => x.name), ['طارق']);
    assertEqual((await repo.getSyncState()).lastSeq, s.fake.seq(s.group), 'advanced past the bad rows');
    // Only bad rows in a run: reported, still advanced.
    s.fake.putRaw(s.group, { key: 'junk2', kind: 'student', updatedAt: 5, data: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
    const r2 = await sync.syncNow({ reason: 'manual' });
    assertEqual([r2.ok, r2.error, r2.skipped], [false, 'unknown', 1]);
    assertEqual((await repo.getSyncState()).lastSeq, s.fake.seq(s.group));
  } finally { await cleanup(); }
});

test('sync: triggers (start, online, visible, 20 s after a local write, every 5 min while visible); a pull does not re-trigger', async () => {
  let vis = 'visible';
  try {
    const fake = createFakeServer();
    const group = fake.addGroup();
    const dataKey = crypto.getRandomValues(new Uint8Array(32));
    const timers = fakeTimers();
    const name = 'test-sync-' + crypto.randomUUID();
    names.push(name);
    await repo.initRepo(name);
    const d = fake.addDevice(group, 'main');
    await repo.setSyncState({ server: SERVER, group, deviceId: d.deviceId, token: d.token, role: 'main', deviceName: 'A',
      dataKey, lastSeq: 0, lastPushAt: null, lastPullAt: null, lastError: null, sessionPulledAfter: 0 });
    const pulls = () => fake.calls.filter((c) => c.path === '/v1/pull').length;

    sync.startSync({ fetch: fake.fetch, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, visibility: () => vis });
    await tick();
    await sync.syncIdle();
    assertEqual(pulls(), 1, 'start');
    assertEqual(timers.delays(), [300_000], 'periodic while visible');

    window.dispatchEvent(new Event('online'));
    await tick();
    await sync.syncIdle();
    assertEqual(pulls(), 2, 'online');

    const salem = await repo.createStudent({ name: 'سالم' });
    await tick();
    assertEqual(timers.delays(), [20_000, 300_000], 'debounce after a write');
    await repo.createStudent({ name: 'سالم الثاني' });
    await tick();
    assertEqual(timers.delays(), [20_000, 300_000], 'one debounce timer');
    assert(timers.fire(20_000));
    await tick();
    await sync.syncIdle();
    assertEqual(pulls(), 3, 'debounced run');
    assertEqual(fake.rows(group).length > 0, true, 'pushed');
    assertEqual((await repo.listOutbox()).length, 0);

    assert(timers.fire(300_000));
    await tick();
    await sync.syncIdle();
    assertEqual(pulls(), 4, 'periodic');
    assertEqual(timers.delays(), [300_000], 're-armed');

    vis = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    assertEqual(timers.delays(), [], 'no periodic while hidden');
    vis = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await tick();
    await sync.syncIdle();
    assertEqual(pulls(), 5, 'visible');
    assertEqual(timers.delays(), [300_000]);

    // Another device pushes a newer card stub of a local student (it scanned the card before pulling him): the join
    // keeps our real record, so the apply writes back and queues it (its transaction dispatches fajr:outbox), which
    // must not schedule a debounced run; the run pushes it itself.
    const other = fake.addDevice(group, 'member');
    const { seal, importKeys, recordKey } = await import('../../js/core/sync-crypto.js');
    const keys = await importKeys(dataKey);
    const newer = Date.now() + 1000;
    const old = { ...salem, name: 'سالم الجديد', registeredOn: '2099-01-01', updatedAt: newer, fromCard: true };
    delete old.photo;
    const key = await recordKey(keys, 'student', salem.id);
    await fake.fetch(SERVER + 'v1/push', { method: 'POST', headers: { Authorization: 'Bearer ' + other.token },
      body: JSON.stringify({ rows: [{ key, kind: 'student', updatedAt: newer,
        data: await seal(keys, { kind: 'student', id: salem.id, payload: old }) }] }) });
    let queuedEvents = 0;
    const onQ = () => queuedEvents++;
    window.addEventListener('fajr:outbox', onQ);
    let res;
    try { res = await sync.syncNow({ reason: 'manual' }); } finally { window.removeEventListener('fajr:outbox', onQ); }
    assertEqual([res.ok, res.pulled], [true, 1]);
    assert(queuedEvents >= 1, 'the apply queued our version');
    await tick();
    assertEqual(timers.delays(), [300_000], 'no debounce from the apply');
    assertEqual((await repo.listOutbox()).length, 0, 'pushed in the same run');
    assertEqual(fake.rows(group).find((r) => r.key === key).updatedAt > newer, true, 'the server holds the joined version');
    const kept = await repo.getStudent(salem.id);
    assertEqual([kept.name, kept.registeredOn], [salem.name, salem.registeredOn]);

    sync.stopSync();
    assertEqual(timers.delays(), [], 'stop clears the timers');
    window.dispatchEvent(new Event('online'));
    await repo.createStudent({ name: 'بعد الإيقاف' });
    await tick();
    assertEqual([pulls(), timers.delays().length], [6, 0], 'no trigger after stop');
  } finally { await cleanup(); }
});

test('sync: with sync off, syncNow does nothing and the status is off', async () => {
  try {
    const s = await setup();
    await s.device('A', 'main', { syncOn: false });
    const r = await sync.syncNow({ reason: 'manual' });
    assertEqual([r.ok, r.pushed, r.pulled], [false, 0, 0]);
    assertEqual(sync.syncStatus().state, 'off');
    assertEqual(s.fake.calls.length, 0);
  } finally { await cleanup(); }
});

// ---------- fix round 1 ----------

async function putRawOutbox(name, entry) {
  repo.closeRepo();
  const d = await openDb(name);
  try { await withTx(d, ['outbox'], 'readwrite', (t) => req(t.objectStore('outbox').put(entry))); } finally { d.close(); }
  await repo.initRepo(name);
}
const waitFor = async (cond, what) => {
  for (let i = 0; i < 200; i++) { if (await cond()) return; await tick(5); }
  throw new Error('timed out waiting for ' + what);
};

test('sync (r1 #1): a member with a later local reset never pushes it, pushes everything else and pulls', async () => {
  try {
    const s = await setup();
    const ymd = todayYmd();
    await s.device('A', 'main');
    const a = await repo.createStudent({ name: 'عبدالله' });
    await repo.resetAttendance(Date.now() - 60_000);
    await repo.markPresent(a.id, ymd, 'manual');
    await s.run('A');
    // B: standalone, reset later than the group, then joins as a member with an old `reset:` still queued.
    await s.device('B', 'member', { syncOn: false });
    const b = await repo.createStudent({ name: 'زكريا' });
    await repo.resetAttendance();
    await repo.markPresent(b.id, ymd, 'manual');
    await s.enable('B');
    await repo.queueAll();
    assert(!(await repo.listOutbox()).some((e) => e.key === 'reset:'), 'a member never queues reset:');
    await putRawOutbox(s.devs.B.name, { key: 'reset:', stamp: 1 });
    const res = await sync.syncNow({ reason: 'manual' });
    assert(res.ok, 'no 403: ' + res.error);
    assertEqual((await repo.listOutbox()).length, 0, 'the queued reset was dropped, the rest pushed');
    assertEqual((await repo.listStudents()).map((x) => x.name).sort(), ['زكريا', 'عبدالله'].sort(), 'pulled A');
    const keys = await importKeys(s.dataKey);
    const resetRow = s.fake.rows(s.group).find((r) => r.kind === 'reset');
    assertEqual(resetRow.key, await recordKey(keys, 'reset', ''));
    assertEqual((await open(keys, resetRow.data)).payload.resetAt, (await repo.getSettings()).resetAt, 'B adopted A\'s reset');
    await s.run('A');
    await s.use('A');
    assert((await repo.listStudents()).some((x) => x.id === b.id), 'A got B\'s student');
  } finally { await cleanup(); }
});

test('sync (r1 #1): a push refused for its content (422, 403 forbidden, 507) still pulls, keeps the rows queued, reports unknown', async () => {
  try {
    const s = await setup();
    await s.device('A', 'main');
    await repo.createStudent({ name: 'إبراهيم' });
    await s.run('A');
    await s.device('B');
    await repo.createStudent({ name: 'إسماعيل' });
    const before = await repo.listOutbox();
    for (const [status, error] of [[422, 'bad_request'], [403, 'forbidden'], [507, 'group_full']]) {
      s.fake.inject(({ path }) => (path === '/v1/push' ? { status, error } : undefined));
      const res = await sync.syncNow({ reason: 'manual' });
      assertEqual([res.ok, res.error], [false, 'unknown'], error);
      assertEqual(await repo.listOutbox(), before, 'rows kept: ' + error);
      assertEqual(s.timers.delays(), [30_000], 'backoff: ' + error);
    }
    assertEqual((await repo.listStudents()).length, 2, 'pulled A\'s student');
    assert((await repo.getSyncState()).lastPullAt != null, 'the pull counts as fresh');
    assertEqual(await repo.getSyncState() !== null, true, 'sync stays on');
    s.fake.inject(null);
    assert((await sync.syncNow({ reason: 'manual' })).ok);
    assertEqual((await repo.listOutbox()).length, 0);
  } finally { await cleanup(); }
});

test('sync (r1 #2): a response body that never arrives times out as unreachable', async () => {
  try {
    const s = await setup({ engine: { fetch: async () => ({ ok: true, status: 200, headers: new Headers(), json: () => new Promise(() => {}) }) } });
    await s.device('A', 'main');
    const p = sync.syncNow({ reason: 'manual' });
    await waitFor(() => s.timers.delays().includes(60_000), 'the request timer');
    assert(s.timers.fire(60_000));
    const res = await p;
    assertEqual([res.ok, res.error], [false, 'unreachable']);
    assertEqual(s.timers.delays(), [30_000], 'only the retry remains');
  } finally { await cleanup(); }
});

test('sync (r1 #3): a 1000-entry day is pushed compact and seals under the server cap; pulled days rebuild their ids', async () => {
  try {
    const s = await setup({ fake: { pageSize: 500 } });
    await s.device('A', 'main', { syncOn: false });
    const ymd = addDays(todayYmd(), -1);
    const alpha = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    const id = (i) => 'D' + alpha[i % 32] + alpha[Math.floor(i / 32) % 32] + 'AAA';
    const students = Array.from({ length: 1000 }, (_, i) => ({ id: id(i), name: `حاضر ${i}`, registeredOn: '2026-01-01',
      createdAt: 1, updatedAt: 1, deleted: false }));
    const attendance = students.map((st, i) => ({ id: `${st.id}_${ymd}`, studentId: st.id, date: ymd, time: '05:10', method: 'scan',
      deviceId: crypto.randomUUID(), createdAt: Date.now() - 1000 + i, updatedAt: Date.now() - 1000 + i, deleted: false }));
    await repo.importBackup({ app: 'fajr-attendance', version: 1, students, attendance }, 'replace');
    await s.enable('A');
    const rec = await repo.readForPush(`day:${ymd}`);
    const entry = rec.payload.entries[id(0)];
    assertEqual(['id', 'date', 'studentId'].filter((k) => k in entry), [], 'compact entries');
    const keys = await importKeys(s.dataKey);
    const sealed = await seal(keys, { kind: 'day', id: ymd, payload: rec.payload });
    assert(sealed.length <= MAX_DATA.day, `sealed ${sealed.length} > ${MAX_DATA.day}`);
    await repo.queueAll();
    assert((await sync.syncNow({ reason: 'manual' })).ok);
    const a = (await repo.listAttendance()).sort((x, y) => (x.id < y.id ? -1 : 1));
    await s.device('B');
    assert((await sync.syncNow({ reason: 'manual' })).ok);
    const b = (await repo.listAttendance()).sort((x, y) => (x.id < y.id ? -1 : 1));
    assertEqual(b.length, 1000);
    assertEqual(canonical(b), canonical(a), 'ids, dates and studentIds rebuilt');
  } finally { await cleanup(); }
});

test('sync (r1 #3): a row over the server cap is dropped from the outbox and noted as too_large until dismissed', async () => {
  try {
    const s = await setup();
    await s.device('A', 'main');
    await repo.saveSettings({ mosqueName: 'م'.repeat(300_000) }); // sealed far over the 512 KB setting cap
    await repo.createStudent({ name: 'صالح' });
    const res = await sync.syncNow({ reason: 'manual' });
    assert(res.ok, 'the rest goes through');
    assertEqual((await repo.listOutbox()).length, 0, 'not retried forever');
    assertEqual((await repo.getSyncState()).tooLarge, 1);
    assertEqual([sync.syncStatus().state, sync.syncStatus().error], ['idle', 'too_large']);
    assertEqual(s.fake.rows(s.group).filter((r) => r.kind === 'student').length, 1);
    // It survives a reload, then a dismissal clears it.
    sync.startSync({ fetch: s.fake.fetch, setTimeout: s.timers.setTimeout, clearTimeout: s.timers.clearTimeout, triggers: false });
    await waitFor(() => sync.syncStatus().error === 'too_large', 'the persisted notice');
    await sync.dismissSyncEnded();
    assertEqual(sync.syncStatus().error, null);
    assertEqual((await repo.getSyncState()).tooLarge, 0);
  } finally { await cleanup(); }
});

test('sync (r1 #4): the removal survives a reload until dismissed; a new group clears it', async () => {
  try {
    const s = await setup();
    await s.device('B');
    s.fake.removeDevice(s.devs.B.token);
    assertEqual((await sync.syncNow({ reason: 'manual' })).error, 'removed');
    assertEqual((await repo.getSyncEnded()).reason, 'removed');
    await s.use('B'); // reload
    sync.startSync({ fetch: s.fake.fetch, setTimeout: s.timers.setTimeout, clearTimeout: s.timers.clearTimeout, triggers: false });
    await waitFor(() => sync.syncStatus().error === 'removed', 'the persisted removal');
    assertEqual(sync.syncStatus().state, 'off');
    await sync.dismissSyncEnded();
    assertEqual([sync.syncStatus().state, sync.syncStatus().error], ['off', null]);
    assertEqual(await repo.getSyncEnded(), null);
    // Removed again, then a new group: the marker goes with the new state.
    await s.enable('B');
    s.fake.deleteGroup(s.group);
    assertEqual((await sync.syncNow({ reason: 'manual' })).error, 'no_group');
    assertEqual((await repo.getSyncEnded()).reason, 'group_deleted');
    await s.enable('B');
    assertEqual(await repo.getSyncEnded(), null);
  } finally { await cleanup(); }
});

test('sync (r1 #5): calls during a run share one follow-up, which takes the manual reason', async () => {
  try {
    const s = await setup();
    await s.device('A', 'main');
    let release;
    s.fake.inject(() => (release ? 'network' : new Promise((r) => { release = () => r('network'); })));
    const first = sync.syncNow({ reason: 'retry' });
    await waitFor(() => !!release, 'the first request');
    const f1 = sync.syncNow({ reason: 'periodic' });
    const f2 = sync.syncNow({ reason: 'manual' });
    const f3 = sync.syncNow({ reason: 'visible' });
    assert(f1 === f2 && f2 === f3, 'one shared follow-up');
    release();
    assertEqual((await first).error, 'unreachable');
    assertEqual((await f1).error, 'unreachable');
    await sync.syncIdle();
    assertEqual(s.timers.delays(), [30_000], 'the follow-up ran as manual (backoff reset)');
  } finally { await cleanup(); }
});

test('sync (r1 #6): needsSyncBeforeSend is false on a closed repo', async () => {
  try {
    const s = await setup();
    await s.device('A', 'main');
    await repo.createStudent({ name: 'نوح' });
    repo.closeRepo();
    assertEqual(await sync.needsSyncBeforeSend(), false);
  } finally { await cleanup(); }
});

test('sync: a member with a later local reset ends with the same attendance as main (members adopt the group reset)', async () => {
  try {
    const s = await setup();
    const ymd = todayYmd();
    const yesterday = addDays(ymd, -1);
    // Main: attendance from before and after its reset.
    await s.device('A', 'main');
    const a1 = await repo.createStudent({ name: 'قاسم', registeredOn: '2026-01-01' });
    const a2 = await repo.createStudent({ name: 'هارون', registeredOn: '2026-01-01' });
    await repo.markPresent(a1.id, yesterday, 'manual');
    await tick();
    await repo.resetAttendance();
    await tick();
    await repo.markPresent(a2.id, yesterday, 'manual');
    await repo.markPresent(a1.id, ymd, 'manual');
    await s.run('A');
    // Member: reset later than all of that, before joining.
    await tick();
    await s.device('B', 'member', { syncOn: false });
    const b = await repo.createStudent({ name: 'داود', registeredOn: '2026-01-01' });
    await repo.resetAttendance();
    await repo.markPresent(b.id, ymd, 'manual');
    await s.enable('B');
    await repo.queueAll();
    for (let i = 0; i < 2; i++) { assert((await s.run('B')).ok, 'B ok'); assert((await s.run('A')).ok, 'A ok'); }
    await s.use('A');
    const main = await snapshot();
    await s.use('B');
    const member = await snapshot();
    assertEqual(live(main).length, 3, 'main: two of its own after the reset, one of B');
    assertEqual(canonical(member.attendance), canonical(main.attendance), 'same attendance');
    const settingsA = await (async () => { await s.use('A'); return repo.getSettings(); })();
    await s.use('B');
    assertEqual((await repo.getSettings()).resetAt, settingsA.resetAt, 'the member adopted the group reset');
  } finally { await cleanup(); }
});

// ---------- group lifecycle (create, join, invite, devices, recovery, leave) ----------

const MSG = {
  expired: 'انتهت صلاحية رمز الانضمام — اطلب رمزاً جديداً',
  used: 'استُخدم هذا الرمز من قبل — اطلب رمزاً جديداً',
  lastMain: 'يجب أن يبقى جهاز رئيسي واحد على الأقل',
  invalid: 'رمز غير صالح',
  duplicates: 'يوجد طلاب بأسماء مكررة — عالجها أولاً من قائمة الطلاب',
  full: 'وصلت مجموعة المسجد إلى الحد الأقصى من الأجهزة',
  rate: 'محاولات كثيرة — حاول بعد قليل',
  unreachable: 'تعذّر الوصول إلى خادم المزامنة — تحقق من الإنترنت',
  other: 'تعذّرت العملية — حاول مرة أخرى',
};

/** A fake server, the engine configured on it, and fresh devices (no sync state) to switch between. */
async function lifecycle({ fake: fakeOpts = {}, engine = {} } = {}) {
  const fake = createFakeServer({ pageSize: 50, ...fakeOpts });
  const timers = fakeTimers();
  sync.startSync({ fetch: fake.fetch, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout, triggers: false, ...engine });
  const dbs = {};
  async function use(label) {
    repo.closeRepo();
    if (!dbs[label]) { dbs[label] = 'test-sync-' + crypto.randomUUID(); names.push(dbs[label]); }
    await repo.initRepo(dbs[label]);
  }
  return { fake, timers, dbs, use };
}

async function rejects(p, message, code) {
  let err = null;
  try { await p; } catch (e) { err = e; }
  assert(err, `expected a failure «${message}»`);
  assertEqual(err.message, message);
  if (code) assertEqual(err.code, code);
  return err;
}

async function readMeta(dbName, key) {
  repo.closeRepo();
  const d = await openDb(dbName);
  try { return await withTx(d, ['meta'], 'readonly', (t) => req(t.objectStore('meta').get(key))); } finally {
    d.close();
    await repo.initRepo(dbName);
  }
}

test('lifecycle: create → invite → join on a second device; both converge on the first device\'s data', async () => {
  try {
    const l = await lifecycle();
    const ymd = todayYmd();
    await l.use('A');
    const st = await repo.createStudent({ name: 'خالد', registeredOn: addDays(ymd, -3) });
    await repo.createStudent({ name: 'سعيد', registeredOn: addDays(ymd, -3) });
    await repo.markPresent(st.id, ymd, 'manual');
    await repo.saveSettings({ mosqueName: 'مسجد النور' });
    const progress = [];
    const { recoveryCode } = await sync.createGroup({ server: SERVER, deviceName: 'جوال الإمام', onProgress: (p) => progress.push(p) });
    const rec = parseSyncCode(recoveryCode);
    assertEqual(rec?.type, 'recovery');
    const stA = await repo.getSyncState();
    assertEqual([stA.role, stA.deviceName, stA.server, rec.group], ['main', 'جوال الإمام', SERVER, stA.group]);
    assert(stA.dataKey instanceof Uint8Array && stA.dataKey.length === 32, 'a new 32-byte data key');
    assertEqual(canonical(rec.key), canonical(stA.dataKey), 'the recovery code carries the data key');
    assertEqual(progress[0].phase, 'prepare');
    const last = progress[progress.length - 1];
    assertEqual(last.phase, 'upload');
    assert(last.total > 0 && last.done === last.total, 'upload progress reaches its total');
    assertEqual((await repo.listOutbox()).length, 0, 'first upload done');
    const a = await snapshot();

    const inv = await sync.createInvite();
    const parsed = parseSyncCode(inv.code);
    assertEqual([parsed.type, parsed.group, parsed.server, parsed.expiresAt], ['invite', stA.group, SERVER, inv.expiresAt]);
    assert(inv.expiresAt > Date.now() + 9 * 60_000, '10 minutes');

    await l.use('B');
    const res = await sync.joinWithCode(inv.code, { deviceName: 'جوال المشرف ٢' });
    assertEqual(res.role, 'member');
    assertEqual(res.recoveryCode, undefined);
    const stB = await repo.getSyncState();
    assertEqual([stB.role, stB.group], ['member', stA.group]);
    const b = await snapshot();
    assertEqual(canonical(b), canonical(a), 'B has A\'s data');
    assertEqual((await repo.getSettings()).mosqueName, 'مسجد النور');

    const devices = await sync.listDevices();
    assertEqual(devices.map((d) => [d.name, d.role, d.me]), [['جوال الإمام', 'main', false], ['جوال المشرف ٢', 'member', true]]);
    assert(devices.every((d) => typeof d.id === 'string' && Number.isFinite(d.lastSeen)), 'ids and lastSeen');
  } finally { await cleanup(); }
});

test('lifecycle: joining a phone with its own students merges both sets; two equal names become a flagged pair', async () => {
  try {
    const l = await lifecycle();
    await l.use('A');
    await repo.createStudent({ name: 'خالد' });
    await repo.createStudent({ name: 'سعيد' });
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    const inv = await sync.createInvite();
    await l.use('B');
    await repo.createStudent({ name: 'خالد' });
    await repo.createStudent({ name: 'عمر' });
    await sync.joinWithCode(inv.code, { deviceName: 'ب' });
    const b = await repo.listStudents();
    assertEqual(b.map((s) => s.name).sort(), ['خالد', 'خالد', 'سعيد', 'عمر'].sort());
    assertEqual(duplicateGroups(b).length, 1, 'one flagged pair');
    assertEqual((await repo.listOutbox()).length, 0, 'B pushed its own students');
    await l.use('A');
    await sync.syncNow();
    const a = await repo.listStudents();
    assertEqual(a.map((s) => s.id).sort(), b.map((s) => s.id).sort(), 'A has both sets');
  } finally { await cleanup(); }
});

test('lifecycle: an expired invite is refused by the server; the joining phone\'s clock does not decide (final #8)', async () => {
  try {
    let serverNow = Date.now();
    const l = await lifecycle({ fake: { now: () => serverNow } });
    await l.use('A');
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    const inv = await sync.createInvite();
    // The server's clock is past the expiry: refused, nothing stored.
    await l.use('B');
    sync.startSync({ fetch: l.fake.fetch, triggers: false });
    serverNow += 11 * 60_000;
    await rejects(sync.joinWithCode(inv.code, { deviceName: 'ب' }), MSG.expired, 'invite_expired');
    assertEqual(await repo.getSyncState(), null);
    // A fresh code on a phone whose clock is 11 minutes ahead: the server still accepts it, so does the phone.
    await l.use('A');
    const inv2 = await sync.createInvite();
    await l.use('B');
    sync.startSync({ fetch: l.fake.fetch, now: () => Date.now() + 22 * 60_000, triggers: false });
    l.fake.resetCounts();
    const res = await sync.joinWithCode(inv2.code, { deviceName: 'ب' });
    assertEqual(res.role, 'member');
    assert(l.fake.calls.some((c) => c.path === '/v1/join'), 'the server was asked');
  } finally { await cleanup(); }
});

test('lifecycle: a used invite is refused; an invalid code is refused', async () => {
  try {
    const l = await lifecycle();
    await l.use('A');
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    const inv = await sync.createInvite();
    await l.use('B');
    await sync.joinWithCode(inv.code, { deviceName: 'ب' });
    await l.use('C');
    await rejects(sync.joinWithCode(inv.code, { deviceName: 'ج' }), MSG.used, 'invite_used');
    assertEqual(await repo.getSyncState(), null);
    await rejects(sync.joinWithCode('FAJRSYNC1|I|garbage', { deviceName: 'ج' }), MSG.invalid, 'invalid_code');
    await rejects(sync.joinWithCode('', { deviceName: 'ج' }), MSG.invalid, 'invalid_code');
  } finally { await cleanup(); }
});

test('lifecycle: create or join with local duplicate names is refused with the duplicates message', async () => {
  try {
    const l = await lifecycle();
    await l.use('A');
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    const inv = await sync.createInvite();
    await l.use('B');
    await repo.createStudent({ name: 'أحمد علي' });
    await repo.recordScan('FAJR1|BCDEFG|احمد علي');
    assertEqual(duplicateGroups(await repo.listStudents()).length, 1);
    l.fake.resetCounts();
    await rejects(sync.createGroup({ server: SERVER, deviceName: 'ب' }), MSG.duplicates, 'duplicates');
    await rejects(sync.joinWithCode(inv.code, { deviceName: 'ب' }), MSG.duplicates, 'duplicates');
    assertEqual(l.fake.calls.length, 0, 'the server was not asked');
    assertEqual(await repo.getSyncState(), null);
  } finally { await cleanup(); }
});

test('lifecycle: recovery on a third phone joins as main and shows a new code; the old code stops working', async () => {
  try {
    const l = await lifecycle();
    await l.use('A');
    await repo.createStudent({ name: 'خالد' });
    const { recoveryCode } = await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    await l.use('C');
    const res = await sync.joinWithCode(recoveryCode, { deviceName: 'ج' });
    assertEqual(res.role, 'main');
    assert(typeof res.recoveryCode === 'string' && res.recoveryCode !== recoveryCode, 'a new recovery code');
    const st = await repo.getSyncState();
    const fresh = parseSyncCode(res.recoveryCode);
    assertEqual([fresh.type, fresh.group, fresh.server], ['recovery', st.group, SERVER]);
    assertEqual(canonical(fresh.key), canonical(st.dataKey));
    assertEqual(st.role, 'main');
    assertEqual((await repo.listStudents()).map((s) => s.name), ['خالد'], 'pulled the group');
    // The new main can do main things.
    assert((await sync.createInvite()).code, 'invites');
    await l.use('D');
    await rejects(sync.joinWithCode(recoveryCode, { deviceName: 'د' }), MSG.invalid, 'invalid_code');
    assertEqual(await repo.getSyncState(), null);
    // The printable form of the new code works.
    const { recoveryGroups } = await import('../../js/core/sync-code.js');
    assertEqual((await sync.joinWithCode(recoveryGroups(res.recoveryCode), { deviceName: 'د' })).role, 'main');
  } finally { await cleanup(); }
});

test('lifecycle: reissueRecovery gives a new code and the old one stops working', async () => {
  try {
    const l = await lifecycle();
    await l.use('A');
    const { recoveryCode } = await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    const next = await sync.reissueRecovery();
    assert(next !== recoveryCode && parseSyncCode(next)?.type === 'recovery', 'a new code');
    await l.use('B');
    await rejects(sync.joinWithCode(recoveryCode, { deviceName: 'ب' }), MSG.invalid);
    assertEqual((await sync.joinWithCode(next, { deviceName: 'ب' })).role, 'main');
  } finally { await cleanup(); }
});

test('lifecycle: the last main cannot be removed or demoted; promote, demote and remove otherwise work', async () => {
  try {
    const l = await lifecycle();
    await l.use('A');
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    const inv = await sync.createInvite();
    await l.use('B');
    await sync.joinWithCode(inv.code, { deviceName: 'ب' });
    await l.use('A');
    const me = (await repo.getSyncState()).deviceId;
    await rejects(sync.removeDevice(me), MSG.lastMain, 'last_main');
    await rejects(sync.demoteDevice(me), MSG.lastMain, 'last_main');
    const b = (await sync.listDevices()).find((d) => !d.me);
    await sync.promoteDevice(b.id);
    assertEqual((await sync.listDevices()).map((d) => d.role), ['main', 'main']);
    await sync.demoteDevice(me);
    assertEqual((await repo.getSyncState()).role, 'member', 'demoting itself updates the local role');
    await rejects(sync.createInvite(), 'لم يعد هذا الجهاز رئيسياً', 'forbidden');
    await l.use('B');
    assertEqual((await sync.syncNow()).ok, true);
    assertEqual((await repo.getSyncState()).role, 'main', 'B learns its promotion on its next run');
    await sync.removeDevice(me);
    assertEqual((await sync.listDevices()).map((d) => d.name), ['ب']);
    await l.use('A');
    const r = await sync.syncNow();
    assertEqual(r.error, 'removed');
    assertEqual(await repo.getSyncState(), null);
  } finally { await cleanup(); }
});

test('lifecycle: a run learns a role change; main → member seeds the group reset from the local resetAt', async () => {
  try {
    const l = await lifecycle();
    await l.use('A');
    await repo.resetAttendance();
    const resetAt = (await repo.getSettings()).resetAt;
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    const st = await repo.getSyncState();
    const inv = await sync.createInvite();
    await l.use('B');
    await sync.joinWithCode(inv.code, { deviceName: 'ب' });
    const bToken = (await repo.getSyncState()).token;
    // Another main changes A's role behind its back.
    l.fake.setRole(bToken, 'main');
    l.fake.setRole(st.token, 'member');
    await l.use('A');
    assertEqual(await readMeta(l.dbs.A, 'group-reset'), undefined, 'no group reset while main');
    assert((await sync.syncNow()).ok, 'run ok');
    assertEqual((await repo.getSyncState()).role, 'member');
    assertEqual((await readMeta(l.dbs.A, 'group-reset'))?.resetAt, resetAt, 'seeded from settings.resetAt');
    l.fake.setRole(st.token, 'main');
    assert((await sync.syncNow()).ok, 'run ok');
    assertEqual((await repo.getSyncState()).role, 'main');
    // One devices call per run at most.
    l.fake.resetCounts();
    await sync.syncNow();
    assertEqual(l.fake.calls.filter((c) => c.path === '/v1/devices').length, 1);
  } finally { await cleanup(); }
});

test('lifecycle: leaveGroup and deleteGroup turn sync off and keep the data, even when the server already dropped us', async () => {
  try {
    const l = await lifecycle();
    await l.use('A');
    await repo.createStudent({ name: 'خالد' });
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    const group = (await repo.getSyncState()).group;
    const inv = await sync.createInvite();
    await l.use('B');
    await sync.joinWithCode(inv.code, { deviceName: 'ب' });
    await sync.leaveGroup();
    assertEqual(await repo.getSyncState(), null);
    assertEqual(await repo.getSyncEnded(), null, 'a leave is not a removal');
    assertEqual((await repo.listStudents()).map((s) => s.name), ['خالد'], 'data kept');
    assertEqual(l.fake.devices(group).find((d) => d.name === 'ب').removed, 1, 'removed on the server');
    // A failure other than removal keeps the state.
    const inv2 = await (async () => { await l.use('A'); return sync.createInvite(); })();
    await l.use('C');
    await sync.joinWithCode(inv2.code, { deviceName: 'ج' });
    l.fake.inject(() => 'network');
    await rejects(sync.leaveGroup(), MSG.unreachable, 'unreachable');
    assert(await repo.getSyncState(), 'state kept');
    l.fake.inject(null);
    await l.use('A');
    await sync.deleteGroup();
    assertEqual(await repo.getSyncState(), null);
    assertEqual((await repo.listStudents()).map((s) => s.name), ['خالد'], 'data kept');
    assertEqual(l.fake.hasGroup(group), false);
    await l.use('C');
    await sync.leaveGroup(); // no_group: sync goes off all the same
    assertEqual(await repo.getSyncState(), null);
  } finally { await cleanup(); }
});

test('lifecycle: leaveLocally turns sync off without the server (gone for good), keeps the data, leaves no marker', async () => {
  try {
    const l = await lifecycle();
    await l.use('A');
    await repo.createStudent({ name: 'خالد' });
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    const group = (await repo.getSyncState()).group;
    l.fake.inject(() => 'network');
    const e = await sync.leaveGroup().then(() => null, (x) => x);
    assert(e && sync.UNREACHABLE_CODES.includes(e.code), `the leave fails as unreachable (${e?.code})`);
    assert(await repo.getSyncState(), 'still synced');
    l.fake.resetCounts?.();
    const before = l.fake.calls.length;
    await sync.leaveLocally();
    assertEqual(l.fake.calls.length, before, 'no request');
    assertEqual(await repo.getSyncState(), null, 'sync off');
    assertEqual(await repo.getSyncEnded(), null, 'no removed marker');
    assertEqual(sync.syncStatus().state, 'off');
    assertEqual((await repo.listStudents()).map((s) => s.name), ['خالد'], 'data kept');
    l.fake.inject(null);
    assert(l.fake.hasGroup(group), 'the group stays on the server');
    // A new group can be created afterwards (another server in real life).
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    assert((await repo.getSyncState()).group !== group, 'a new group');
    await rejects(sync.leaveLocally().then(() => sync.leaveLocally()), sync.LIFECYCLE_TEXT.not_synced, 'not_synced');
  } finally { await cleanup(); }
});

test('lifecycle: error mapping (group full, rate limited, unreachable, other); one operation at a time; abort', async () => {
  try {
    const l = await lifecycle({ fake: { maxDevices: 1 } });
    await l.use('A');
    l.fake.inject((c) => (c.path === '/v1/groups' ? { status: 429, error: 'rate_limited', retryAfter: 60 } : undefined));
    await rejects(sync.createGroup({ server: SERVER, deviceName: 'أ' }), MSG.rate, 'rate_limited');
    l.fake.inject(() => 'network');
    await rejects(sync.createGroup({ server: SERVER, deviceName: 'أ' }), MSG.unreachable, 'unreachable');
    l.fake.inject(() => ({ status: 500, error: 'server' }));
    await rejects(sync.createGroup({ server: SERVER, deviceName: 'أ' }), MSG.other, 'server');
    l.fake.inject(null);
    assertEqual(await repo.getSyncState(), null);
    const ctl = new AbortController();
    ctl.abort();
    await rejects(sync.createGroup({ server: SERVER, deviceName: 'أ', signal: ctl.signal }), sync.LIFECYCLE_TEXT.aborted, 'aborted');
    assertEqual(await repo.getSyncState(), null);
    await rejects(sync.createGroup({ server: 'http://example.com', deviceName: 'أ' }), sync.LIFECYCLE_TEXT.bad_server, 'bad_server');
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    await rejects(sync.createGroup({ server: SERVER, deviceName: 'أ' }), sync.LIFECYCLE_TEXT.already_synced, 'already_synced');
    // One operation at a time.
    const p1 = sync.createInvite();
    await rejects(sync.createInvite(), sync.LIFECYCLE_TEXT.busy, 'busy');
    const inv = await p1;
    await l.use('B');
    await rejects(sync.joinWithCode(inv.code, { deviceName: 'ب' }), MSG.full, 'group_full');
    assertEqual(await repo.getSyncState(), null);
    sync.startSync({ fetch: l.fake.fetch, online: () => false, triggers: false });
    await rejects(sync.joinWithCode(inv.code, { deviceName: 'ب' }), MSG.unreachable, 'offline');
  } finally { await cleanup(); }
});

test('lifecycle (T8 carries): the recovery code reaches onProgress (ready) before the first upload, for create and recovery joins', async () => {
  try {
    const l = await lifecycle();
    await l.use('A');
    await repo.createStudent({ name: 'خالد' });
    const seen = [];
    const { recoveryCode } = await sync.createGroup({ server: SERVER, deviceName: 'أ', onProgress: (p) => seen.push(p) });
    const ready = seen.findIndex((p) => p.phase === 'ready');
    const upload = seen.findIndex((p) => p.phase === 'upload');
    assert(ready > 0 && ready < upload, `ready before upload: ${JSON.stringify(seen.map((p) => p.phase))}`);
    assertEqual(seen[ready].recoveryCode, recoveryCode);
    await l.use('B');
    const seenB = [];
    const res = await sync.joinWithCode(recoveryCode, { deviceName: 'ب', onProgress: (p) => seenB.push(p) });
    const r = seenB.findIndex((p) => p.phase === 'ready');
    assert(r === 0, `recovery join: ready first: ${JSON.stringify(seenB.map((p) => p.phase))}`);
    assertEqual(seenB[r].recoveryCode, res.recoveryCode);
    const inv = await sync.createInvite();
    await l.use('C');
    const seenC = [];
    await sync.joinWithCode(inv.code, { deviceName: 'ج', onProgress: (p) => seenC.push(p) });
    assert(!seenC.some((p) => p.phase === 'ready'), 'an invite join has no recovery code');
  } finally { await cleanup(); }
});

test('lifecycle (T8 carries): a device name of only control or bidi characters is refused as a missing name', async () => {
  try {
    const l = await lifecycle();
    await l.use('A');
    await rejects(sync.createGroup({ server: SERVER, deviceName: '\u202e\u2066 \u0007' }), sync.LIFECYCLE_TEXT.bad_name, 'bad_name');
    await sync.createGroup({ server: SERVER, deviceName: '\u202bجوال\u202c الإمام' });
    assertEqual((await repo.getSyncState()).deviceName, 'جوال الإمام', 'junk stripped like the server does');
    const inv = await sync.createInvite();
    await l.use('B');
    await rejects(sync.joinWithCode(inv.code, { deviceName: '\u2067\u2069\u0085' }), sync.LIFECYCLE_TEXT.bad_name, 'bad_name');
  } finally { await cleanup(); }
});

test('lifecycle (T8 carries): the sole main leaving is refused with guidance; another main lets it leave', async () => {
  try {
    const l = await lifecycle();
    await l.use('A');
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    await rejects(sync.leaveGroup(), sync.LIFECYCLE_TEXT.sole_main, 'last_main');
    assertEqual(sync.LIFECYCLE_TEXT.sole_main, 'أنت الجهاز الرئيسي الوحيد — اجعل جهازاً آخر رئيسياً أولاً، أو احذف مزامنة المسجد');
    assert(await repo.getSyncState(), 'still synced');
  } finally { await cleanup(); }
});

test('sync (final #3): a mosque logo of a few hundred KB fits the setting cap and reaches the other phone', async () => {
  try {
    const s = await setup();
    await s.device('A', 'main');
    const bytes = new Uint8Array(200 * 1024);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7919) & 255;
    await repo.saveSettings({ mosqueLogo: new Blob([bytes], { type: 'image/png' }) });
    const res = await sync.syncNow({ reason: 'manual' });
    assert(res.ok, 'synced');
    assertEqual((await repo.getSyncState()).tooLarge || 0, 0, 'not dropped as too large');
    assertEqual(sync.syncStatus().error, null);
    await s.device('B');
    assert((await sync.syncNow({ reason: 'manual' })).ok);
    const logo = (await repo.getSettings()).mosqueLogo;
    assert(logo instanceof Blob && logo.size === bytes.length, 'the logo arrived');
  } finally { await cleanup(); }
});

test('sync (final #9): the device list is asked for on the first run, on manual runs, every 6th run and after a forbidden push', async () => {
  try {
    const s = await setup();
    await s.device('A', 'main');
    const asks = () => s.fake.calls.filter((c) => c.path === '/v1/devices').length;
    for (let i = 0; i < 7; i++) assert((await sync.syncNow({ reason: 'periodic' })).ok, `run ${i + 1}`);
    assertEqual(asks(), 2, 'the first and the 7th of seven automatic runs');
    await sync.syncNow({ reason: 'manual' });
    assertEqual(asks(), 3, 'a manual run asks');
    // Demoted behind its back (after its last pull, which would have told it), the main pushes a reset: the server
    // refuses it, the role is learned right away.
    await sync.syncNow({ reason: 'periodic' });
    await repo.resetAttendance();
    s.fake.setRole(s.devs.A.token, 'member');
    const before = asks();
    const res = await sync.syncNow({ reason: 'periodic' });
    assertEqual(res.ok, true, 'the refused reset is dropped once the role is known, and the run ends well');
    assertEqual(asks(), before + 1, 'asked after the refusal');
    assertEqual((await repo.getSyncState()).role, 'member');
    assertEqual((await repo.listOutbox()).length, 0);
  } finally { await cleanup(); }
});

test('sync (re-review NB1): a card stub never replaces the server\'s row; a lagging phone keeps the newer edit', async () => {
  try {
    const s = await setup();
    const keyOf = async (id) => recordKey(await importKeys(s.dataKey), 'student', id);
    // R2 adds the student; R1 pulls it (then lags).
    await s.device('R2', 'main');
    const st = await repo.createStudent({ name: 'أحمد علي', halaqa: 'أ', parentPhone: '0991', registeredOn: '2026-01-10' });
    assert((await s.run('R2')).ok);
    await s.device('R1');
    assert((await s.run('R1')).ok);
    assertEqual((await repo.getStudent(st.id)).halaqa, 'أ');
    // R2 edits the halaqa.
    await s.use('R2');
    await repo.updateStudent(st.id, { halaqa: 'ب' });
    assert((await s.run('R2')).ok);
    // A third phone scans the card before it has pulled the student: a stub stamped below any real version.
    await s.device('S');
    const clockBefore = Date.now();
    const res = await repo.recordScan(`FAJR1|${st.id}|أحمد`);
    assertEqual(res.status, 'created');
    const stub = await repo.getStudent(st.id);
    assertEqual([stub.fromCard, stub.updatedAt], [true, 1]);
    assert(stub.createdAt >= clockBefore, 'createdAt is the real time');
    assert((await s.run('S')).ok);
    const key = await keyOf(st.id);
    const row = s.fake.rows(s.group).find((r) => r.key === key);
    assert(row.updatedAt > 1, 'the server kept the real row');
    assertEqual((await repo.listOutbox()).length, 0, 'the refused stub is acked, not retried');
    const repaired = await repo.getStudent(st.id);
    assertEqual([repaired.halaqa, repaired.parentPhone, repaired.name, repaired.fromCard], ['ب', '0991', 'أحمد علي', undefined]);
    assertEqual((await repo.listAttendance()).map((r) => r.studentId), [st.id], 'the scan stays');
    // The lagging phone pulls: it ends with the newer edit, and nothing older is written back.
    assert((await s.run('R1')).ok);
    assertEqual((await repo.getStudent(st.id)).halaqa, 'ب');
    assertEqual(s.fake.rows(s.group).find((r) => r.key === key).updatedAt, row.updatedAt, 'no write-back over the edit');
    await s.use('R2');
    assert((await s.run('R2')).ok);
    assertEqual((await repo.getStudent(st.id)).halaqa, 'ب');
  } finally { await cleanup(); }
});

test('sync (re-review NB1): an edit of a stub gets a normal stamp and clears the mark; the clock is not pulled back', async () => {
  try {
    const s = await setup();
    await s.device('A', 'main');
    await repo.recordScan('FAJR1|NNNNNN|نوح');
    const stub = await repo.getStudent('NNNNNN');
    assertEqual(stub.updatedAt, 1);
    const t = Date.now();
    const ed = await repo.updateStudent('NNNNNN', { halaqa: 'ج' });
    assert(ed.updatedAt >= t && ed.fromCard === undefined, 'normal stamp, mark cleared');
    const att = (await repo.listAttendance())[0];
    assert(att.updatedAt >= stub.createdAt, 'the scan itself has a normal stamp');
    assert((await s.run('A')).ok);
    assertEqual((await repo.listOutbox()).length, 0);
  } finally { await cleanup(); }
});

// ---------- device roles (scanner) ----------

test('roles: a pull carrying role learns it (scanner, then member again) without asking the device list', async () => {
  try {
    const s = await setup();
    await s.device('A', 'main');
    await s.device('B');
    assert((await s.run('B')).ok);
    s.fake.setRole(s.devs.B.token, 'scanner');
    s.fake.resetCounts();
    assert((await sync.syncNow({ reason: 'periodic' })).ok);
    assertEqual((await repo.getSyncState()).role, 'scanner', 'learned from the pull');
    assertEqual(s.fake.calls.filter((c) => c.path === '/v1/devices').length, 0, 'no device list asked');
    s.fake.setRole(s.devs.B.token, 'member');
    assert((await sync.syncNow({ reason: 'periodic' })).ok);
    assertEqual((await repo.getSyncState()).role, 'member');
  } finally { await cleanup(); }
});

test('roles (review focus 1): a demoted phone drops its unsent edits, sends its scans, and takes the group\'s versions back', async () => {
  const events = [];
  const onDemoted = (e) => events.push(e.detail);
  window.addEventListener('fajr:sync-demoted', onDemoted);
  try {
    const s = await setup();
    const ymd = todayYmd();
    await s.device('A', 'main');
    const st = await repo.createStudent({ name: 'خالد', halaqa: 'أ' });
    const ph = await repo.createStudent({ name: 'طارق' });
    await repo.updateStudent(ph.id, { photo: new Blob([new Uint8Array(32).fill(1)], { type: 'image/jpeg' }) });
    await repo.saveSettings({ mosqueName: 'مسجد النور' });
    assert((await s.run('A')).ok);
    await s.device('B');
    assert((await s.run('B')).ok);
    const serverBefore = s.fake.rows(s.group).map((r) => [r.key, r.updatedAt, r.data]);
    // B edits offline: a student, a new student, a photo, a synced setting; and scans.
    await repo.updateStudent(st.id, { halaqa: 'ب' });
    const added = await repo.createStudent({ name: 'جديد' });
    await repo.updateStudent(ph.id, { photo: new Blob([new Uint8Array(64).fill(9)], { type: 'image/jpeg' }) });
    await repo.saveSettings({ mosqueName: 'مسجد آخر' });
    await repo.markPresent(st.id, ymd, 'manual');
    const kinds = (await repo.listOutbox()).map((e) => e.key.split(':')[0]).sort();
    assertEqual(kinds, ['day', 'photo', 'setting', 'student', 'student', 'student'], 'queued');
    // Meanwhile a main made B a scanner.
    s.fake.setRole(s.devs.B.token, 'scanner');
    s.fake.resetCounts();
    const res = await sync.syncNow({ reason: 'periodic' });
    assert(res.ok, 'the run succeeds: ' + res.error);
    assertEqual(s.fake.calls.filter((c) => c.path === '/v1/pull' && c.since === '0').length, 1, 'pulled again from 0, once');
    const pushes = s.fake.calls.filter((c) => c.path === '/v1/push').length;
    assertEqual(pushes, 2, 'one refused push, one with the day');
    assertEqual((await repo.listOutbox()).length, 0, 'nothing left queued');
    assertEqual((await repo.getSyncState()).role, 'scanner');
    // The day reached the server; nothing else changed there.
    const keys = await importKeys(s.dataKey);
    const dayRow = s.fake.rows(s.group).find((r) => r.kind === 'day');
    assert(dayRow, 'the scan was pushed');
    assertEqual(Object.keys((await open(keys, dayRow.data)).payload.entries), [st.id]);
    assertEqual(s.fake.rows(s.group).filter((r) => r.kind !== 'day').map((r) => [r.key, r.updatedAt, r.data]), serverBefore,
      'the server kept its rows');
    // B took the group's versions back.
    assertEqual((await repo.getStudent(st.id)).halaqa, 'أ', 'the student is the server\'s');
    assertEqual((await repo.getStudent(ph.id)).photo?.size, 32, 'the photo is the server\'s');
    assertEqual((await repo.getSettings()).mosqueName, 'مسجد النور', 'the setting is the server\'s');
    assert(await repo.getStudent(added.id), 'a student the server never had stays on this phone');
    assertEqual((await repo.listAttendance()).map((r) => r.studentId), [st.id], 'the scan stays');
    assertEqual(events.length, 1, 'one notice');
    assertEqual(events[0], { dropped: 5 });
    // Converged: the next run pushes nothing and says nothing.
    s.fake.resetCounts();
    assert((await sync.syncNow({ reason: 'periodic' })).ok);
    assertEqual(s.fake.calls.filter((c) => c.path === '/v1/push').length, 0, 'no push');
    assertEqual(events.length, 1, 'still one notice');
    assertEqual((await repo.getStudent(st.id)).halaqa, 'أ');
    // A gets the scan.
    assert((await s.run('A')).ok);
    assertEqual((await repo.listAttendance()).map((r) => r.studentId), [st.id]);
    assertEqual((await repo.getStudent(st.id)).halaqa, 'أ');
  } finally { window.removeEventListener('fajr:sync-demoted', onDemoted); await cleanup(); }
});

test('roles: a scanner takes the group\'s student, photo and setting rows as they are and queues none back', async () => {
  try {
    const s = await setup();
    await s.device('A', 'main');
    const st = await repo.createStudent({ name: 'سالم', halaqa: 'أ' });
    assert((await s.run('A')).ok);
    await s.device('B', 'scanner');
    // A local version newer than the server's (left from before the role change), not queued.
    assert((await s.run('B')).ok);
    await repo.setSyncState({ role: 'member' }); // written while it was still a member
    await repo.updateStudent(st.id, { halaqa: 'محلي' });
    await repo.setSyncState({ role: 'scanner' });
    await putRawOutboxClear(s.devs.B.name);
    await repo.setSyncState({ lastSeq: 0 });
    assert((await sync.syncNow({ reason: 'periodic' })).ok);
    assertEqual((await repo.getStudent(st.id)).halaqa, 'أ', 'the server\'s version');
    assertEqual((await repo.listOutbox()).length, 0, 'nothing queued back');
  } finally { await cleanup(); }
});

test('roles: a main made a scanner with a reset and an edit queued gets there in one run, without a loop', async () => {
  try {
    const s = await setup();
    await s.device('A', 'main');
    const st = await repo.createStudent({ name: 'سعد', halaqa: 'أ' });
    assert((await s.run('A')).ok);
    await s.device('B', 'main');
    assert((await s.run('B')).ok);
    await repo.resetAttendance();
    await repo.updateStudent(st.id, { halaqa: 'ج' });
    await repo.markPresent(st.id, todayYmd(), 'manual');
    s.fake.setRole(s.devs.B.token, 'scanner');
    const events = [];
    const on = (e) => events.push(e.detail);
    window.addEventListener('fajr:sync-demoted', on);
    let first;
    try { first = await sync.syncNow({ reason: 'periodic' }); } finally { window.removeEventListener('fajr:sync-demoted', on); }
    assert(first.ok, 'the pull reveals the role: the same run gets through: ' + first.error);
    assertEqual((await repo.getSyncState()).role, 'scanner', 'the role is learned');
    assertEqual(events, [{ dropped: 2 }], 'the reset and the edit were cancelled, said once');
    assertEqual((await repo.listOutbox()).length, 0);
    assertEqual((await repo.getStudent(st.id)).halaqa, 'أ');
    assert(s.fake.rows(s.group).some((r) => r.kind === 'day'), 'the scan reached the server');
    assertEqual(s.fake.rows(s.group).filter((r) => r.kind === 'reset').length, 0, 'no reset from a scanner');
  } finally { await cleanup(); }
});

async function putRawOutboxClear(name) {
  repo.closeRepo();
  const d = await openDb(name);
  try { await withTx(d, ['outbox'], 'readwrite', (t) => req(t.objectStore('outbox').clear())); } finally { d.close(); }
  await repo.initRepo(name);
}

test('roles (lifecycle): a scanner invite joins as scanner; a main can set any device\'s role', async () => {
  try {
    const l = await lifecycle();
    await l.use('A');
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    const inv = await sync.createInvite({ role: 'scanner' });
    await l.use('B');
    assertEqual((await sync.joinWithCode(inv.code, { deviceName: 'ب' })).role, 'scanner');
    const b = await repo.getSyncState();
    assertEqual(b.role, 'scanner');
    await l.use('A');
    assertEqual((await sync.listDevices()).find((d) => d.id === b.deviceId).role, 'scanner');
    await sync.setDeviceRole(b.deviceId, 'member');
    assertEqual((await sync.listDevices()).find((d) => d.id === b.deviceId).role, 'member');
    await sync.setDeviceRole(b.deviceId, 'scanner');
    assertEqual((await sync.listDevices()).find((d) => d.id === b.deviceId).role, 'scanner');
    const a = await repo.getSyncState();
    await rejects(sync.setDeviceRole(a.deviceId, 'scanner'), sync.LIFECYCLE_TEXT.last_main, 'last_main');
    assertEqual((await repo.getSyncState()).role, 'main');
  } finally { await cleanup(); }
});

test('roles (fix 1): a scanner join uploads only its days: no notice, one full pull; a scanner edit queues nothing', async () => {
  const events = [];
  const on = (e) => events.push(e.detail);
  window.addEventListener('fajr:sync-demoted', on);
  try {
    const l = await lifecycle();
    await l.use('A');
    const st = await repo.createStudent({ name: 'يوسف' });
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    const inv = await sync.createInvite({ role: 'scanner' });
    await l.use('B');
    const own = await repo.createStudent({ name: 'محلي فقط' });
    await repo.markPresent(own.id, todayYmd(), 'manual');
    l.fake.resetCounts();
    await sync.joinWithCode(inv.code, { deviceName: 'ب' });
    await sync.syncIdle();
    assertEqual(events.length, 0, 'no demotion notice');
    assertEqual(l.fake.calls.filter((c) => c.path === '/v1/pull' && c.since === '0').length, 1, 'one full pull');
    assertEqual(l.fake.calls.filter((c) => c.path === '/v1/push').length, 1, 'one push (the day), never refused');
    assertEqual((await repo.listOutbox()).length, 0);
    assert(await repo.getStudent(st.id), 'got the group\'s student');
    // Edits on a scanner are refused by the repo (the UI hides them; this is the safety net) and queue nothing.
    for (const p of [repo.updateStudent(st.id, { halaqa: 'س' }), repo.createStudent({ name: 'آخر' }), repo.saveSettings({ mosqueName: 'لا' })]) {
      let code = null;
      try { await p; } catch (e) { code = e.code; }
      assertEqual(code, 'scanner_only');
    }
    assertEqual((await repo.getStudent(st.id)).halaqa, '', 'not stored either');
    assertEqual((await repo.listOutbox()).length, 0, 'nothing queued');
    await repo.markPresent(st.id, todayYmd(), 'manual');
    assertEqual((await repo.listOutbox()).map((e) => e.key), [`day:${todayYmd()}`], 'scans are queued');
  } finally { window.removeEventListener('fajr:sync-demoted', on); await cleanup(); }
});

test('roles (fix 3): a main made a member with a reset and an edit queued sends the edit in the same run', async () => {
  try {
    const s = await setup();
    await s.device('A', 'main');
    const st = await repo.createStudent({ name: 'سعد' });
    assert((await s.run('A')).ok);
    await s.device('B', 'main');
    assert((await s.run('B')).ok);
    await repo.resetAttendance();
    await repo.updateStudent(st.id, { halaqa: 'ج' });
    s.fake.setRole(s.devs.B.token, 'member');
    const res = await sync.syncNow({ reason: 'periodic' });
    assert(res.ok, 'one run: ' + res.error);
    assertEqual((await repo.getSyncState()).role, 'member');
    assertEqual((await repo.listOutbox()).length, 0);
    assertEqual(s.fake.rows(s.group).filter((r) => r.kind === 'reset').length, 0, 'the reset was dropped');
    await s.use('A');
    assert((await s.run('A')).ok);
    assertEqual((await repo.getStudent(st.id)).halaqa, 'ج', 'the edit arrived');
  } finally { await cleanup(); }
});

test('roles (fix 2): every authenticated call says caps=roles in its query (no custom header) and a join sends caps', async () => {
  try {
    const l = await lifecycle();
    await l.use('A');
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    const inv = await sync.createInvite();
    await l.use('B');
    await sync.joinWithCode(inv.code, { deviceName: 'ب' });
    await sync.syncIdle();
    await sync.listDevices();
    const authed = l.fake.calls.filter((c) => !['/v1/challenge', '/v1/groups', '/v1/join'].includes(c.path));
    assert(authed.length > 3, 'some authenticated calls');
    assertEqual([...new Set(authed.map((c) => c.caps))], ['roles']);
    assertEqual(l.fake.calls.filter((c) => c.capsHeader !== null).length, 0, 'no X-Fajr-Caps header');
    assertEqual(l.fake.calls.find((c) => c.path === '/v1/join').body.caps, ['roles']);
  } finally { await cleanup(); }
});

test('roles (final fix 1): a Worker from before roles: a scanner invite or «جعله ماسحاً» is refused as «حدّث خادم المزامنة أولاً»; member invites still work', async () => {
  try {
    const l = await lifecycle({ fake: { legacy: true } });
    await l.use('A');
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    // The old Worker ignores the role and issues a member invite: never shown as a scanner invite.
    await rejects(sync.createInvite({ role: 'scanner' }), 'حدّث خادم المزامنة أولاً', 'server_outdated');
    const inv = await sync.createInvite({ role: 'member' });
    assert(inv.code, 'a member invite');
    await l.use('B');
    await sync.joinWithCode(inv.code, { deviceName: 'ب' });
    await sync.syncIdle();
    await l.use('A');
    const b = (await sync.listDevices()).find((d) => !d.me);
    assert(b, 'B is listed');
    await rejects(sync.setDeviceRole(b.id, 'scanner'), 'حدّث خادم المزامنة أولاً', 'server_outdated');
  } finally { await cleanup(); }
});

test('roles (fix 2): update_required has its own words, main side and join side; the invite still works', async () => {
  try {
    const l = await lifecycle();
    await l.use('A');
    await sync.createGroup({ server: SERVER, deviceName: 'أ' });
    // An old phone (no roles capability) in the group.
    const old = l.fake.addDevice((await repo.getSyncState()).group, 'member', 'قديم', '');
    await rejects(sync.setDeviceRole(old.deviceId, 'scanner'), 'حدّث التطبيق على ذلك الجهاز ثم افتحه مرة، وبعدها اجعله ماسحاً', 'update_required');
    assertEqual(sync.LIFECYCLE_TEXT.update_required, 'حدّث التطبيق على ذلك الجهاز ثم افتحه مرة، وبعدها اجعله ماسحاً');
    const inv = await sync.createInvite({ role: 'scanner' });
    await l.use('B');
    l.fake.inject(({ path, n }) => (path === '/v1/join' && n === 1 ? { status: 409, error: 'update_required' } : undefined));
    await rejects(sync.joinWithCode(inv.code, { deviceName: 'ب' }), 'حدّث التطبيق ثم امسح رمز الانضمام مرة أخرى', 'update_required');
    l.fake.inject(null);
    assertEqual((await sync.joinWithCode(inv.code, { deviceName: 'ب' })).role, 'scanner');
  } finally { await cleanup(); }
});

test('roles (fix round 2): a scanner role learned from the device list still cancels the queued edits with one notice and a full pull', async () => {
  const events = [];
  const on = (e) => events.push(e.detail);
  window.addEventListener('fajr:sync-demoted', on);
  try {
    const s = await setup();
    await s.device('A', 'main');
    const st = await repo.createStudent({ name: 'خالد', halaqa: 'أ' });
    assert((await s.run('A')).ok);
    await s.device('B');
    assert((await s.run('B')).ok);
    await repo.updateStudent(st.id, { halaqa: 'ب' });
    s.fake.setRole(s.devs.B.token, 'scanner');
    await sync.listDevices();
    assertEqual((await repo.getSyncState()).role, 'scanner', 'learned from the list');
    s.fake.resetCounts();
    assert((await sync.syncNow({ reason: 'periodic' })).ok);
    assertEqual(events, [{ dropped: 1 }], 'one notice');
    assertEqual(s.fake.calls.filter((c) => c.path === '/v1/pull' && c.since === '0').length, 1, 'one full pull');
    assertEqual((await repo.getStudent(st.id)).halaqa, 'أ', 'the group\'s version came back');
    assertEqual((await repo.listOutbox()).length, 0);
    assert((await sync.syncNow({ reason: 'periodic' })).ok);
    assertEqual(events.length, 1, 'still one notice');
  } finally { window.removeEventListener('fajr:sync-demoted', on); await cleanup(); }
});

test('roles (fix round 2): a main made member with an unsent reset takes the group\'s own reset, not its unsent one', async () => {
  try {
    const s = await setup();
    await s.device('A', 'main');
    await repo.createStudent({ name: 'سعد' });
    await repo.resetAttendance(Date.now() - 60_000);
    const groupReset = (await repo.getSettings()).resetAt;
    assert((await s.run('A')).ok);
    await s.device('B', 'main');
    assert((await s.run('B')).ok);
    assertEqual((await repo.getSettings()).resetAt, groupReset);
    await repo.resetAttendance();
    assert((await repo.getSettings()).resetAt > groupReset, 'an unsent later reset');
    s.fake.setRole(s.devs.B.token, 'member');
    assert((await sync.syncNow({ reason: 'periodic' })).ok);
    assertEqual((await repo.getSyncState()).role, 'member');
    assertEqual((await readMeta(s.devs.B.name, 'group-reset'))?.resetAt, groupReset, 'the group\'s reset');
    assertEqual((await repo.getSettings()).resetAt, groupReset, 'adopted');
    assertEqual(s.fake.rows(s.group).filter((r) => r.kind === 'reset').length, 1, 'only A\'s reset on the server');
  } finally { await cleanup(); }
});
