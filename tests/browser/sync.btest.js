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

test('sync: a deleted group (404 no_group) turns sync off like a removal', async () => {
  try {
    const s = await setup();
    await s.device('B');
    s.fake.deleteGroup(s.group);
    const res = await sync.syncNow({ reason: 'manual' });
    assertEqual(res.error, 'no_group');
    assertEqual(await repo.getSyncState(), null);
    assertEqual([sync.syncStatus().state, sync.syncStatus().error], ['off', 'removed']);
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

    // Another device pushes a newer version of a local student with a later registration day: the join keeps our
    // earlier day, so the apply writes back and queues it (its transaction dispatches fajr:outbox), which must not
    // schedule a debounced run; the run pushes it itself.
    const other = fake.addDevice(group, 'member');
    const { seal, importKeys, recordKey } = await import('../../js/core/sync-crypto.js');
    const keys = await importKeys(dataKey);
    const newer = Date.now() + 1000;
    const old = { ...salem, name: 'سالم الجديد', registeredOn: '2099-01-01', updatedAt: newer };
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
    assertEqual((await repo.getStudent(salem.id)).registeredOn, salem.registeredOn);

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
    await repo.saveSettings({ mosqueName: 'م'.repeat(6000) });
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
    assertEqual((await repo.getSyncEnded()).reason, 'removed');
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
