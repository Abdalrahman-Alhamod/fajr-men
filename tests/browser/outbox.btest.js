// Sync bookkeeping in the repository (schema v2): outbox, hybrid-clock stamps, settings stamps, readForPush,
// applyRemote, queueAll and the guards that only apply while sync is on.
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { openDb, req, withTx } from '../../js/data/db.js';
import { todayYmd, addDays } from '../../js/core/dates.js';

const names = [];
async function fresh() {
  const name = 'test-' + crypto.randomUUID();
  names.push(name);
  await repo.initRepo(name);
  return name;
}
async function cleanup() {
  repo.closeRepo();
  for (const n of names.splice(0)) {
    await new Promise((res) => {
      const q = indexedDB.deleteDatabase(n);
      q.onsuccess = q.onerror = q.onblocked = () => res();
    });
  }
}
async function rejects(fn, message) {
  try { await fn(); } catch (e) {
    if (message !== undefined) assertEqual(e.message, message);
    return;
  }
  throw new Error('expected rejection');
}
const photoBlob = () => new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 255])], { type: 'image/jpeg' });
const PNG_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const JPG_URL = 'data:image/jpeg;base64,AQIDBAUGBwgJCv8=';

const STATE = {
  server: 'https://sync.example', group: 'G1', deviceId: 'dev-a', token: 'secret-token', role: 'main',
  deviceName: 'هاتف', dataKey: new Uint8Array(32).fill(7), lastSeq: 0, lastPushAt: null, lastPullAt: null,
  lastError: null, sessionPulledAfter: 0,
};
async function syncOn(patch = {}) { await repo.setSyncState({ ...STATE, ...patch }); }
const keysOf = async () => (await repo.listOutbox()).map((e) => e.key).sort();
async function rawAll(name, store) {
  repo.closeRepo();
  const d = await openDb(name);
  try { return await withTx(d, [store], 'readonly', (t) => req(t.objectStore(store).getAll())); } finally {
    d.close();
    await repo.initRepo(name);
  }
}
const at = (ymd, hh, mm) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d, hh, mm); };

test('outbox: a v1 database with data upgrades to v2 and keeps every record', async () => {
  const name = 'test-' + crypto.randomUUID();
  names.push(name);
  try {
    await new Promise((resolve, reject) => {
      const q = indexedDB.open(name, 1);
      q.onupgradeneeded = () => {
        const d = q.result;
        d.createObjectStore('students', { keyPath: 'id' });
        const att = d.createObjectStore('attendance', { keyPath: 'id' });
        att.createIndex('studentId', 'studentId');
        att.createIndex('date', 'date');
        d.createObjectStore('settings', { keyPath: 'key' });
      };
      q.onsuccess = () => {
        const d = q.result;
        const t = d.transaction(['students', 'attendance', 'settings'], 'readwrite');
        t.objectStore('students').put({ id: 'AAAAAA', name: 'قديم', photo: null, parentPhone: '', birthDate: '', halaqa: '',
          registeredOn: '2026-01-01', createdAt: 1, updatedAt: 1, deleted: false, deviceId: 'old' });
        t.objectStore('attendance').put({ id: 'AAAAAA_2026-01-02', studentId: 'AAAAAA', date: '2026-01-02', time: '05:00',
          method: 'scan', deviceId: 'old', createdAt: 2, updatedAt: 2, deleted: false });
        t.objectStore('settings').put({ key: 'app', mosqueName: 'جامع', deviceId: 'old-device' });
        t.oncomplete = () => { d.close(); resolve(); };
        t.onerror = () => reject(t.error);
      };
      q.onerror = () => reject(q.error);
    });
    await repo.initRepo(name);
    assertEqual((await repo.listStudents()).map((s) => s.name), ['قديم']);
    assertEqual((await repo.listAttendance()).map((r) => r.id), ['AAAAAA_2026-01-02']);
    const s = await repo.getSettings();
    assertEqual([s.mosqueName, s.deviceId], ['جامع', 'old-device']);
    assertEqual(await repo.listOutbox(), []);
    assertEqual(await repo.getSyncState(), null);
    assertEqual(repo.syncEnabled(), false);
  } finally { await cleanup(); }
});

test('outbox: with sync off no mutation writes to the outbox or meta', async () => {
  try {
    const name = await fresh();
    const a = await repo.createStudent({ name: 'أحمد', photo: photoBlob(), registeredOn: '2026-01-01' });
    const b = await repo.createStudent({ name: 'بلال', registeredOn: '2026-01-01' });
    await repo.recordScan(`FAJR1|${a.id}|أحمد`);
    await repo.markPresent(b.id, todayYmd(), 'manual');
    await repo.unmarkPresent(b.id, todayYmd());
    await repo.updateStudent(a.id, { halaqa: 'ح' });
    await repo.renameHalaqa('ح', 'ط');
    await repo.saveSettings({ mosqueName: 'مسجد' });
    await repo.deleteStudent(b.id);
    await repo.resetAttendance();
    assertEqual(await repo.listOutbox(), []);
    assertEqual(await rawAll(name, 'meta'), []);
    assertEqual(repo.syncEnabled(), false);
  } finally { await cleanup(); }
});

test('outbox: with sync on a scan queues day:<today> (and a card of a new student queues the student)', async () => {
  try {
    await fresh();
    await syncOn();
    assertEqual(repo.syncEnabled(), true);
    const st = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    await repo.ackOutbox(await repo.listOutbox());
    await repo.recordScan(`FAJR1|${st.id}|أحمد`);
    assertEqual(await keysOf(), [`day:${todayYmd()}`]);
    await repo.recordScan('FAJR1|ZZZZZZ|جديد');
    assertEqual(await keysOf(), [`day:${todayYmd()}`, 'student:ZZZZZZ']);
    const box = await repo.listOutbox();
    assert(box.every((e) => Number.isFinite(e.stamp) && e.stamp > 0), 'stamps');
  } finally { await cleanup(); }
});

test('outbox: creating a student with a photo queues student: and photo:, with a local photoAt', async () => {
  try {
    await fresh();
    await syncOn();
    const st = await repo.createStudent({ name: 'أحمد', photo: photoBlob() });
    assertEqual(await keysOf(), [`photo:${st.id}`, `student:${st.id}`]);
    assert(Number.isFinite(st.photoAt) && st.photoAt === st.updatedAt, 'photoAt');
    await repo.ackOutbox(await repo.listOutbox());
    const u = await repo.updateStudent(st.id, { halaqa: 'ح' });
    assertEqual(await keysOf(), [`student:${st.id}`], 'no photo key without a photo change');
    assertEqual(u.photoAt, st.photoAt);
    const u2 = await repo.updateStudent(st.id, { photo: null });
    assert(u2.photoAt > st.photoAt, 'photoAt moves with the photo');
    assertEqual(await keysOf(), [`photo:${st.id}`, `student:${st.id}`]);
  } finally { await cleanup(); }
});

test('outbox: saveSettings stamps and queues only the synced keys that changed', async () => {
  try {
    const name = await fresh();
    await syncOn();
    await repo.saveSettings({ mosqueName: 'مسجد', theme: 'dark', hijriOffset: 0 });
    assertEqual(await keysOf(), ['setting:mosqueName']);
    const meta = await rawAll(name, 'meta');
    const stamps = meta.find((r) => r.key === 'stamps').settings;
    assertEqual(Object.keys(stamps), ['mosqueName']);
    const clock = meta.find((r) => r.key === 'clock').last;
    assertEqual(stamps.mosqueName, clock);
    await repo.saveSettings({ mosqueLogo: photoBlob() });
    assertEqual(await keysOf(), ['setting:mosqueLogo', 'setting:mosqueName']);
  } finally { await cleanup(); }
});

test('outbox: deleteStudent queues the student and every day:<date> they had', async () => {
  try {
    await fresh();
    await syncOn();
    const st = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    const d1 = addDays(todayYmd(), -3), d2 = addDays(todayYmd(), -1);
    await repo.markPresent(st.id, d1, 'manual');
    await repo.markPresent(st.id, d2, 'manual');
    await repo.ackOutbox(await repo.listOutbox());
    await repo.deleteStudent(st.id);
    assertEqual(await keysOf(), [`day:${d1}`, `day:${d2}`, `student:${st.id}`]);
  } finally { await cleanup(); }
});

test('outbox: ackOutbox with an old stamp leaves a newer change queued', async () => {
  try {
    await fresh();
    await syncOn();
    const st = await repo.createStudent({ name: 'أحمد' });
    const sent = await repo.listOutbox();
    await repo.updateStudent(st.id, { halaqa: 'ح' }); // a change made while the push was on its way
    await repo.ackOutbox(sent);
    const left = await repo.listOutbox();
    assertEqual(left.map((e) => e.key), [`student:${st.id}`]);
    assert(left[0].stamp > sent[0].stamp, 'the newer stamp stays');
    await repo.ackOutbox(left);
    assertEqual(await repo.listOutbox(), []);
  } finally { await cleanup(); }
});

test('outbox: setSyncState(null) removes the state and clears the outbox', async () => {
  try {
    await fresh();
    await syncOn();
    await repo.createStudent({ name: 'أحمد' });
    assertEqual((await repo.getSyncState()).group, 'G1');
    await repo.setSyncState({ lastSeq: 5 });
    assertEqual((await repo.getSyncState()).lastSeq, 5);
    assertEqual((await repo.getSyncState()).token, 'secret-token', 'a patch keeps the rest');
    await repo.setSyncState(null);
    assertEqual(await repo.getSyncState(), null);
    assertEqual(repo.syncEnabled(), false);
    assertEqual(await repo.listOutbox(), []);
  } finally { await cleanup(); }
});

test('outbox: readForPush builds student, photo, day, setting and reset records without blobs', async () => {
  try {
    await fresh();
    await syncOn();
    const st = await repo.createStudent({ name: 'أحمد', photo: photoBlob(), registeredOn: '2026-01-01' });
    await repo.recordScan(`FAJR1|${st.id}|أحمد`);
    await repo.saveSettings({ mosqueName: 'مسجد' });
    const logo = await (await fetch(PNG_URL)).blob();
    await repo.saveSettings({ mosqueLogo: logo });

    const s = await repo.readForPush(`student:${st.id}`);
    assertEqual([s.kind, s.id, s.updatedAt], ['student', st.id, st.updatedAt]);
    assert(!('photo' in s.payload) && !('photoAt' in s.payload), 'no photo in the student payload');
    assertEqual(s.payload.name, 'أحمد');

    const p = await repo.readForPush(`photo:${st.id}`);
    assertEqual([p.kind, p.id, p.updatedAt, p.payload.id, p.payload.photoAt], ['photo', st.id, st.photoAt, st.id, st.photoAt]);
    assert(p.payload.dataUrl.startsWith('data:image/jpeg;base64,'), 'data URL');

    const d = await repo.readForPush(`day:${todayYmd()}`);
    assertEqual([d.kind, d.id, d.payload.date, Object.keys(d.payload.entries)], ['day', todayYmd(), todayYmd(), [st.id]]);
    assertEqual(d.updatedAt, d.payload.entries[st.id].updatedAt);
    assert(!JSON.stringify(d.payload).includes('photo'), 'no photo in a day');

    const n = await repo.readForPush('setting:mosqueName');
    assertEqual([n.kind, n.id, n.payload.key, n.payload.value, n.payload.updatedAt === n.updatedAt], ['setting', 'mosqueName', 'mosqueName', 'مسجد', true]);
    const l = await repo.readForPush('setting:mosqueLogo');
    assert(typeof l.payload.value === 'string' && l.payload.value.startsWith('data:image/png;base64,'), 'logo as a data URL');
    const unstamped = await repo.readForPush('setting:primaryCalendar');
    assertEqual([unstamped.payload.value, unstamped.updatedAt], ['hijri', 1], 'never set while synced: oldest stamp');

    assertEqual(await repo.readForPush('reset:'), null, 'no reset yet');
    await repo.resetAttendance();
    const r = await repo.readForPush('reset:');
    assertEqual([r.kind, r.id, r.payload.resetAt, r.updatedAt === r.payload.resetAt], ['reset', '', (await repo.getSettings()).resetAt, true]);
    assertEqual(await repo.readForPush(`day:${todayYmd()}`), null, 'an empty day has nothing to push');
    assertEqual(await repo.readForPush('setting:theme'), null, 'device-local settings never sync');
    assertEqual(await repo.readForPush('student:NOPE22'), null);
  } finally { await cleanup(); }
});

test('outbox: applyRemote joins a day bundle per entry (05:10 beats a local 05:12) and queues the result', async () => {
  try {
    await fresh();
    await syncOn();
    const st = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    const ymd = todayYmd();
    await repo.recordScan(`FAJR1|${st.id}|أحمد`, at(ymd, 5, 12));
    await repo.ackOutbox(await repo.listOutbox());
    const local = (await repo.listAttendance())[0];
    const remote = { ...local, time: '05:10', deviceId: 'dev-b', createdAt: local.createdAt - 1000, updatedAt: local.updatedAt - 1000 };
    let dataEvents = 0;
    const onData = () => { dataEvents++; };
    window.addEventListener('fajr:data', onData);
    let res;
    try {
      res = await repo.applyRemote([{ kind: 'day', id: ymd, payload: { date: ymd, entries: { [st.id]: remote } } }]);
    } finally { window.removeEventListener('fajr:data', onData); }
    const now = await repo.listAttendance();
    assertEqual(now.length, 1);
    assertEqual(now[0].time, '05:10');
    assert(now[0].updatedAt > local.updatedAt, 'the derived result is newer than both');
    assertEqual(await keysOf(), [`day:${ymd}`]);
    assertEqual(res.changedKeys, [`day:${ymd}`]);
    assertEqual(dataEvents, 1, 'fajr:data dispatched');
    // The written-back bundle, applied again, changes nothing and queues nothing.
    await repo.ackOutbox(await repo.listOutbox());
    const back = await repo.readForPush(`day:${ymd}`);
    const again = await repo.applyRemote([{ kind: 'day', id: ymd, payload: back.payload }]);
    assertEqual(again.changedKeys, []);
    assertEqual(await repo.listOutbox(), []);
  } finally { await cleanup(); }
});

test('outbox: applyRemote on an updatedAt tie with other content makes the local version strictly newer and queues it (C1)', async () => {
  try {
    await fresh();
    await syncOn();
    const st = await repo.createStudent({ name: 'يحيى', registeredOn: '2026-01-01' });
    await repo.ackOutbox(await repo.listOutbox());
    // Same updatedAt, a name that sorts lower: the local version wins the tie-break.
    const incoming = { ...st, name: 'أحمد', deviceId: '' }; // '' sorts first: the local version wins the tie
    delete incoming.photo; delete incoming.photoAt;
    await repo.applyRemote([{ kind: 'student', id: st.id, payload: incoming }]);
    const now = await repo.getStudent(st.id);
    assertEqual(now.name, 'يحيى');
    assert(now.updatedAt > incoming.updatedAt, 'strictly newer than the incoming tie');
    assertEqual(await keysOf(), [`student:${st.id}`]);
    const pushed = await repo.readForPush(`student:${st.id}`);
    assert(pushed.updatedAt > incoming.updatedAt, 'pushed stamp beats the server row');

    // The same for one entry of a day bundle.
    const ymd = todayYmd();
    await repo.recordScan(`FAJR1|${st.id}|يحيى`, at(ymd, 5, 0));
    await repo.ackOutbox(await repo.listOutbox());
    const rec = (await repo.listAttendance())[0];
    const tie = { ...rec, method: 'manual', deviceId: '' }; // canonical lower than the local
    assert(JSON.stringify(tie) !== JSON.stringify(rec), 'different content');
    await repo.applyRemote([{ kind: 'day', id: ymd, payload: { date: ymd, entries: { [st.id]: tie } } }]);
    const after = (await repo.listAttendance())[0];
    assertEqual([after.method, after.deviceId], [rec.method, rec.deviceId], 'the local entry won the tie');
    assert(after.updatedAt > rec.updatedAt, 'strictly newer');
    assertEqual(await keysOf(), [`day:${ymd}`]);
  } finally { await cleanup(); }
});

test('outbox: applyRemote of a newer record writes it without queueing; settings keep their stamps', async () => {
  try {
    const name = await fresh();
    await syncOn();
    let settingsEvent = null;
    const onSettings = (e) => { settingsEvent = e.detail; };
    window.addEventListener('fajr:settings', onSettings);
    const big = Date.now() + 10_000;
    try {
      await repo.applyRemote([
        { kind: 'student', id: 'BBBBBB', payload: { id: 'BBBBBB', name: 'بعيد', parentPhone: '', birthDate: '', halaqa: '',
          registeredOn: '2026-01-01', createdAt: 5, updatedAt: 5, deleted: false, deviceId: 'dev-b' } },
        { kind: 'setting', id: 'mosqueName', payload: { key: 'mosqueName', value: 'جامع بعيد', updatedAt: big } },
        { kind: 'setting', id: 'mosqueLogo', payload: { key: 'mosqueLogo', value: PNG_URL, updatedAt: 7 } },
        { kind: 'setting', id: 'theme', payload: { key: 'theme', value: 'dark', updatedAt: 7 } }, // never synced: ignored
      ]);
    } finally { window.removeEventListener('fajr:settings', onSettings); }
    assertEqual(await repo.listOutbox(), []);
    const s = await repo.getSettings();
    assertEqual([s.mosqueName, s.theme], ['جامع بعيد', 'auto']);
    assert(s.mosqueLogo instanceof Blob && s.mosqueLogo.type === 'image/png', 'logo as a Blob');
    assertEqual(settingsEvent?.mosqueName, 'جامع بعيد', 'fajr:settings dispatched');
    const st = await repo.getStudent('BBBBBB');
    assertEqual([st.name, st.photo], ['بعيد', null]);
    const meta = await rawAll(name, 'meta');
    assertEqual(meta.find((r) => r.key === 'stamps').settings.mosqueName, big);
    assert(meta.find((r) => r.key === 'clock').last >= big, 'incoming stamps are observed');
    const next = await repo.createStudent({ name: 'جديد' });
    assert(next.updatedAt > big, 'the next local stamp follows the largest one seen');
  } finally { await cleanup(); }
});

test('outbox: applyRemote with a newer reset removes older attendance; an older one changes nothing', async () => {
  try {
    await fresh();
    await syncOn();
    const st = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    await repo.markPresent(st.id, addDays(todayYmd(), -1), 'manual');
    const old = (await repo.listAttendance())[0];
    await repo.applyRemote([{ kind: 'reset', id: '', payload: { resetAt: old.createdAt - 10 } }]);
    assertEqual((await repo.listAttendance()).length, 1, 'older reset');
    await repo.ackOutbox(await repo.listOutbox());
    await repo.applyRemote([{ kind: 'reset', id: '', payload: { resetAt: old.createdAt + 10 } }]);
    assertEqual(await repo.listAttendance({ includeDeleted: true }), []);
    assertEqual((await repo.getSettings()).resetAt, old.createdAt + 10);
    assertEqual(await repo.listOutbox(), [], 'the incoming reset won: nothing to send back');
    // A day bundle still carrying the dropped record does not bring it back.
    await repo.applyRemote([{ kind: 'day', id: old.date, payload: { date: old.date, entries: { [st.id]: old } } }]);
    assertEqual(await repo.listAttendance({ includeDeleted: true }), []);
    assertEqual(await repo.listOutbox(), []);
  } finally { await cleanup(); }
});

test('outbox: a photo that arrives before its student waits for it; a photo update replaces the local one', async () => {
  try {
    await fresh();
    await syncOn();
    await repo.applyRemote([{ kind: 'photo', id: 'CCCCCC', payload: { id: 'CCCCCC', photoAt: 50, dataUrl: JPG_URL } }]);
    await repo.applyRemote([{ kind: 'student', id: 'CCCCCC', payload: { id: 'CCCCCC', name: 'ج', parentPhone: '', birthDate: '',
      halaqa: '', registeredOn: '2026-01-01', createdAt: 5, updatedAt: 60, deleted: false, deviceId: 'dev-b' } }]);
    let st = await repo.getStudent('CCCCCC');
    assert(st.photo instanceof Blob && st.photo.size === 11, 'pending photo attached');
    assertEqual(st.photoAt, 50);
    await repo.applyRemote([{ kind: 'photo', id: 'CCCCCC', payload: { id: 'CCCCCC', photoAt: 70, dataUrl: null } }]);
    st = await repo.getStudent('CCCCCC');
    assertEqual([st.photo, st.photoAt], [null, 70]);
    assertEqual(await repo.listOutbox(), []);
    await repo.applyRemote([{ kind: 'photo', id: 'CCCCCC', payload: { id: 'CCCCCC', photoAt: 40, dataUrl: JPG_URL } }]);
    assertEqual((await repo.getStudent('CCCCCC')).photo, null, 'an older photo loses');
    assertEqual(await keysOf(), ['photo:CCCCCC'], 'and the newer local one is sent back');
  } finally { await cleanup(); }
});

test('outbox: a scan running alongside applyRemote is kept and stays queued', async () => {
  try {
    await fresh();
    await syncOn();
    const a = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    const ymd = todayYmd();
    await repo.ackOutbox(await repo.listOutbox());
    const remote = { id: `BBBBBB_${ymd}`, studentId: 'BBBBBB', date: ymd, time: '05:01', method: 'scan', deviceId: 'dev-b',
      createdAt: Date.now(), updatedAt: Date.now(), deleted: false };
    await Promise.all([
      repo.applyRemote([{ kind: 'day', id: ymd, payload: { date: ymd, entries: { BBBBBB: remote } } }]),
      repo.recordScan(`FAJR1|${a.id}|أحمد`),
    ]);
    assertEqual((await repo.listAttendance()).map((r) => r.studentId).sort(), [a.id, 'BBBBBB'].sort());
    assertEqual(await keysOf(), [`day:${ymd}`]);
    const pushed = await repo.readForPush(`day:${ymd}`);
    assertEqual(Object.keys(pushed.payload.entries).sort(), [a.id, 'BBBBBB'].sort());
  } finally { await cleanup(); }
});

test('outbox: queueAll enqueues every student, photo, day, synced setting and the reset', async () => {
  try {
    await fresh();
    const a = await repo.createStudent({ name: 'أحمد', photo: photoBlob(), registeredOn: '2026-01-01' });
    const b = await repo.createStudent({ name: 'بلال', registeredOn: '2026-01-01' });
    const d1 = addDays(todayYmd(), -2);
    await repo.markPresent(a.id, d1, 'manual');
    await repo.markPresent(b.id, d1, 'manual');
    await repo.markPresent(b.id, todayYmd(), 'manual');
    await syncOn();
    const n = await repo.queueAll();
    const keys = await keysOf();
    assertEqual(n, keys.length);
    for (const k of [`student:${a.id}`, `student:${b.id}`, `photo:${a.id}`, `day:${d1}`, `day:${todayYmd()}`, 'setting:mosqueName', 'setting:mosqueLogo', 'setting:socialLinks']) {
      assert(keys.includes(k), k);
    }
    assert(!keys.includes(`photo:${b.id}`), 'no photo, nothing to send');
    assert(!keys.includes('setting:resetAt') && !keys.includes('setting:theme'), 'only synced settings');
    assert(!keys.includes('reset:'), 'no reset yet');
    // Students before photos, so a pulling device gets the student first.
    const order = (await repo.listOutbox()).map((e) => e.key.split(':')[0]);
    assert(order.indexOf('photo') > order.lastIndexOf('student'), 'students are listed before photos');
  } finally { await cleanup(); }
});

test('outbox: guards — replace restore and a member reset are refused while synced; a merge restore queues all', async () => {
  try {
    await fresh();
    const st = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    const backup = await repo.exportBackup();
    await syncOn({ role: 'member' });
    await rejects(() => repo.importBackup(backup, 'replace'), 'أوقف المزامنة أولاً');
    await rejects(() => repo.resetAttendance(), 'إعادة ضبط الحضور من الجهاز الرئيسي فقط');
    await repo.importBackup(backup, 'merge');
    assert((await keysOf()).includes(`student:${st.id}`), 'merge restore queued');
    await repo.setSyncState({ role: 'main' });
    await repo.resetAttendance();
    assert((await keysOf()).includes('reset:'), 'main may reset');
  } finally { await cleanup(); }
});

test('outbox: exportBackup never carries the sync state or the outbox', async () => {
  try {
    await fresh();
    await syncOn();
    await repo.createStudent({ name: 'أحمد', photo: photoBlob() });
    await repo.saveSettings({ mosqueName: 'مسجد' });
    const text = JSON.stringify(await repo.exportBackup());
    for (const word of ['token', 'dataKey', 'server', 'secret-token', 'sync.example', 'outbox', 'stamps', '"G1"']) {
      assert(!text.includes(word), word);
    }
  } finally { await cleanup(); }
});

test('outbox: with sync on, a card of a merged student whose survivor is missing is recorded without undoing the merge (P1)', async () => {
  try {
    await fresh();
    await syncOn();
    const ymd = todayYmd();
    // The merged tombstone arrived before its survivor.
    const gone = { id: 'GGGGGG', name: 'أحمد', parentPhone: '', birthDate: '', halaqa: '', registeredOn: '2026-01-01',
      createdAt: 9, updatedAt: 20, deleted: true, mergedInto: 'KKKKKK', deviceId: 'dev-b' };
    await repo.applyRemote([{ kind: 'student', id: gone.id, payload: gone }]);
    const r = await repo.recordScan(`FAJR1|GGGGGG|أحمد`);
    assertEqual(r.status, 'added');
    const still = await repo.getStudent('GGGGGG', { includeDeleted: true });
    assertEqual([still.deleted, still.mergedInto, still.updatedAt], [true, 'KKKKKK', 20], 'the merge is not undone');
    assertEqual((await repo.listAttendance()).map((x) => x.id), [`GGGGGG_${ymd}`]);
    // The survivor arrives: the attendance moves to it.
    await repo.ackOutbox(await repo.listOutbox());
    await repo.applyRemote([{ kind: 'student', id: 'KKKKKK', payload: { id: 'KKKKKK', name: 'أحمد', parentPhone: '', birthDate: '',
      halaqa: '', registeredOn: '2026-01-01', createdAt: 8, updatedAt: 20, deleted: false, aliases: ['GGGGGG'], deviceId: 'dev-b' } }]);
    assertEqual((await repo.listAttendance()).map((x) => x.id), [`KKKKKK_${ymd}`]);
    assertEqual(await keysOf(), [`day:${ymd}`]);
  } finally { await cleanup(); }
});

test('outbox: with sync off, a merged tombstone whose survivor is missing is still revived by its card (as before)', async () => {
  try {
    await fresh();
    const gone = { id: 'GGGGGG', name: 'أحمد', photo: null, parentPhone: '', birthDate: '', halaqa: '', registeredOn: '2026-01-01',
      createdAt: 9, updatedAt: 20, deleted: true, mergedInto: 'KKKKKK', deviceId: 'dev-b' };
    const backup = await repo.exportBackup();
    await repo.importBackup({ ...backup, students: [gone] }, 'replace');
    const r = await repo.recordScan('FAJR1|GGGGGG|أحمد');
    assertEqual(r.status, 'created');
    const st = await repo.getStudent('GGGGGG');
    assertEqual([st.deleted, st.mergedInto], [false, null]);
  } finally { await cleanup(); }
});

test('outbox: a merge restore re-stamps what it added or changed, so the pushed day and student beat the server rows (r1 #1)', async () => {
  try {
    await fresh();
    await syncOn();
    const a = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    const d = addDays(todayYmd(), -1);
    await repo.markPresent(a.id, d, 'manual');
    const prevDay = await repo.readForPush(`day:${d}`);
    const prevStudent = await repo.readForPush(`student:${a.id}`);
    await repo.ackOutbox(await repo.listOutbox());
    // An old backup: another student present on the same date, and a newer edit of A — both with old stamps.
    const file = await repo.exportBackup();
    const b = { ...file.students[0], id: 'BBBBBB', name: 'بلال', createdAt: 3, updatedAt: 5 };
    file.students = [{ ...file.students[0], name: 'أحمد علي', updatedAt: prevStudent.updatedAt + 1 }, b];
    file.attendance = [...file.attendance, { id: `BBBBBB_${d}`, studentId: 'BBBBBB', date: d, time: '', method: 'manual',
      deviceId: 'old', createdAt: 6, updatedAt: 6, deleted: false }];
    await repo.importBackup(file, 'merge');
    const day = await repo.readForPush(`day:${d}`);
    assert(day.updatedAt > prevDay.updatedAt, 'the day beats its previous server row');
    assert(day.payload.entries.BBBBBB.updatedAt > prevDay.updatedAt, 'the restored entry is re-stamped');
    assertEqual(day.payload.entries[a.id].updatedAt, prevDay.updatedAt, 'an unchanged entry keeps its stamp');
    const st = await repo.readForPush(`student:${a.id}`);
    assertEqual(st.payload.name, 'أحمد علي');
    assert(st.updatedAt > prevStudent.updatedAt + 1, 'the file-winning student is re-stamped');
    assert((await repo.readForPush('student:BBBBBB')).updatedAt > 5, 'an added student too');
    const keys = await keysOf();
    for (const k of [`day:${d}`, `student:${a.id}`, 'student:BBBBBB']) assert(keys.includes(k), k);
  } finally { await cleanup(); }
});

test('outbox: a photo stored before photoAt existed is versioned by the student updatedAt (r1 #2)', async () => {
  try {
    const name = await fresh();
    const st = await repo.createStudent({ name: 'أحمد', photo: photoBlob() });
    repo.closeRepo();
    const d = await openDb(name);
    await withTx(d, ['students'], 'readwrite', (t) => {
      const { photoAt: _a, ...legacy } = st;
      return req(t.objectStore('students').put({ ...legacy, updatedAt: st.updatedAt + 50 }));
    });
    d.close();
    await repo.initRepo(name);
    await syncOn();
    const p = await repo.readForPush(`photo:${st.id}`);
    assertEqual([p.updatedAt, p.payload.photoAt], [st.updatedAt + 50, st.updatedAt + 50]);
    // An older pulled photo loses to it (and the local one is sent back).
    await repo.applyRemote([{ kind: 'photo', id: st.id, payload: { id: st.id, photoAt: st.updatedAt, dataUrl: null } }]);
    assert((await repo.getStudent(st.id)).photo instanceof Blob, 'local photo kept');
    assertEqual(await keysOf(), [`photo:${st.id}`]);
  } finally { await cleanup(); }
});

test('outbox: leaving a group clears the settings stamps and the photos waiting for their student (r1 #3)', async () => {
  try {
    const name = await fresh();
    await syncOn();
    await repo.saveSettings({ mosqueName: 'مسجد' });
    await repo.applyRemote([{ kind: 'photo', id: 'CCCCCC', payload: { id: 'CCCCCC', photoAt: 50, dataUrl: JPG_URL } }]);
    await repo.setSyncState(null);
    const keys = (await rawAll(name, 'meta')).map((r) => r.key);
    assert(!keys.includes('stamps'), 'stamps cleared');
    assert(!keys.some((k) => k.startsWith('pending-photo:')), 'pending photos cleared');
    await syncOn({ group: 'G2' });
    assertEqual((await repo.readForPush('setting:mosqueName')).updatedAt, 1, 'the next group\'s value wins');
    assertEqual((await repo.getSettings()).mosqueName, 'مسجد', 'local data kept');
  } finally { await cleanup(); }
});

test('outbox: a member merge restore keeps the local resetAt; an unchanged restore stamps no setting (r1 #4)', async () => {
  try {
    const name = await fresh();
    const st = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    await repo.markPresent(st.id, addDays(todayYmd(), -1), 'manual');
    const file = await repo.exportBackup();
    await syncOn({ role: 'member' });
    await repo.importBackup({ ...file, settings: { ...file.settings, resetAt: Date.now() + 1000 } }, 'merge');
    assertEqual((await repo.getSettings()).resetAt, null, 'the file\'s reset is ignored on a member');
    assertEqual((await repo.listAttendance()).length, 1, 'attendance kept');
    assert(!(await keysOf()).includes('reset:'), 'no reset pushed');
    const stamps = (await rawAll(name, 'meta')).find((r) => r.key === 'stamps');
    assertEqual(Object.keys(stamps?.settings || {}), [], 'nothing changed: no setting stamped');
  } finally { await cleanup(); }
});

test('outbox: a member never queues reset: (queueAll, a pulled older reset) and adopts the group\'s reset (fix r1 #1)', async () => {
  try {
    await fresh();
    await repo.createStudent({ name: 'أحمد' });
    await repo.resetAttendance(); // standalone: allowed
    const local = (await repo.getSettings()).resetAt;
    await syncOn({ role: 'member' });
    await repo.queueAll();
    assert(!(await keysOf()).includes('reset:'), 'queueAll skips reset: on a member');
    await repo.applyRemote([{ kind: 'reset', id: '', payload: { resetAt: local - 1000 } }]);
    assertEqual((await repo.getSettings()).resetAt, local - 1000, 'the group\'s reset is adopted, even lower');
    assert(!(await keysOf()).includes('reset:'), 'not queued for push');
    await repo.setSyncState({ role: 'main' });
    await repo.applyRemote([{ kind: 'reset', id: '', payload: { resetAt: local - 2000 } }]);
    assertEqual((await repo.getSettings()).resetAt, local - 1000, 'a main keeps the later reset');
    assert((await keysOf()).includes('reset:'), 'a main queues its later reset');
  } finally { await cleanup(); }
});

test('outbox: a day is pushed compact; a compact or full pulled entry is rebuilt with id/date/studentId (fix r1 #3)', async () => {
  try {
    await fresh();
    const st = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    await syncOn();
    const ymd = todayYmd();
    await repo.markPresent(st.id, ymd, 'manual');
    const d = await repo.readForPush(`day:${ymd}`);
    assertEqual(['id', 'date', 'studentId'].filter((k) => k in d.payload.entries[st.id]), []);
    const day = addDays(ymd, -1);
    const base = { time: '05:00', method: 'scan', deviceId: 'x', createdAt: Date.now(), updatedAt: Date.now(), deleted: false };
    await repo.applyRemote([{ kind: 'day', id: day, payload: { date: day, entries: {
      [st.id]: base,
      BBBBBB: { ...base, id: `BBBBBB_${day}`, date: day, studentId: 'BBBBBB' },
      CCCCCC: { ...base, id: 'wrong', date: day, studentId: 'CCCCCC' },
    } } }]);
    const got = (await repo.listAttendance({ includeDeleted: true })).filter((r) => r.date === day).sort((a, b) => (a.id < b.id ? -1 : 1));
    assertEqual(got.map((r) => [r.id, r.studentId, r.date]), [[`${st.id}_${day}`, st.id, day], [`BBBBBB_${day}`, 'BBBBBB', day]].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  } finally { await cleanup(); }
});

test('outbox: on a member only the pulled group reset filters pulled days; none pulled filters nothing (members adopt)', async () => {
  try {
    await fresh();
    const st = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    await repo.resetAttendance(); // standalone reset, later than everything pulled below
    const local = (await repo.getSettings()).resetAt;
    await syncOn({ role: 'member' });
    const day = addDays(todayYmd(), -1);
    const entry = (sid, createdAt) => ({ time: '05:00', method: 'scan', deviceId: 'x', createdAt, updatedAt: createdAt, deleted: false });
    // The group never reset: an entry created before the local reset is kept.
    await repo.applyRemote([{ kind: 'day', id: day, payload: { date: day, entries: { [st.id]: entry(st.id, local - 5000) } } }]);
    assertEqual((await repo.listAttendance()).length, 1, 'not filtered by the local reset');
    // The group's reset (older than the local one) arrives: it is adopted and drops only what is older than it.
    await repo.applyRemote([{ kind: 'reset', id: '', payload: { resetAt: local - 4000 } }]);
    assertEqual((await repo.getSettings()).resetAt, local - 4000);
    assertEqual((await repo.listAttendance()).length, 0, 'the group reset drops older attendance');
    await repo.applyRemote([{ kind: 'day', id: day, payload: { date: day, entries: {
      [st.id]: entry(st.id, local - 3000), BBBBBB: entry('BBBBBB', local - 4500) } } }]);
    assertEqual((await repo.listAttendance()).map((r) => r.studentId), [st.id], 'filtered by the group reset only');
    await repo.setSyncState(null);
    await syncOn({ role: 'member' });
    await repo.applyRemote([{ kind: 'day', id: day, payload: { date: day, entries: { BBBBBB: entry('BBBBBB', local - 4500) } } }]);
    assert((await repo.listAttendance()).some((r) => r.studentId === 'BBBBBB'), 'a new group starts with no group reset');
  } finally { await cleanup(); }
});

// ---------- final review fixes ----------

test('outbox: a card stub never wipes the real student; it is stamped below any real version (final #2, NB1)', async () => {
  try {
    await fresh();
    await syncOn();
    const t0 = Date.now();
    // the real record, made earlier on another phone
    const real = { id: 'QQQQQQ', name: 'أحمد علي', parentPhone: '0991', birthDate: '2015-01-01', halaqa: 'أ', registeredOn: '2026-01-10', createdAt: t0 - 9e6, updatedAt: t0 - 9e6, deleted: false, deviceId: 'other' };
    // this phone scans the card before pulling the student: a stub
    const res = await repo.recordScan('FAJR1|QQQQQQ|أحمد');
    assertEqual(res.status, 'created');
    assertEqual((await repo.getStudent('QQQQQQ')).fromCard, true, 'the stub is marked');
    const stub = await repo.readForPush('student:QQQQQQ');
    assertEqual(stub.payload.fromCard, true, 'the mark travels');
    assertEqual(stub.updatedAt, 1, 'STUB_STAMP: the server keeps any real row over it');
    await repo.ackOutbox(await repo.listOutbox());
    await repo.applyRemote([{ kind: 'student', id: 'QQQQQQ', payload: real }]);
    const got = await repo.getStudent('QQQQQQ');
    assertEqual([got.name, got.parentPhone, got.halaqa, got.birthDate, got.registeredOn, got.fromCard], ['أحمد علي', '0991', 'أ', '2015-01-01', '2026-01-10', undefined]);
    assertEqual(got.updatedAt, real.updatedAt, 'taken as pulled');
    assertEqual(await keysOf(), [], 'nothing to write back: the real version is already newer than the stub');
    assertEqual((await repo.listAttendance()).map((r) => r.studentId), ['QQQQQQ'], 'the scan stays');

    // the other way round: a phone with the real record pulls a stub stamped above it (a stub made before stubs were
    // stamped STUB_STAMP): still kept, and written back newer than it
    await repo.ackOutbox(await repo.listOutbox());
    const mine = await repo.getStudent('QQQQQQ');
    const { photo: _p, ...plain } = mine;
    await repo.applyRemote([{ kind: 'student', id: 'QQQQQQ', payload: { ...plain, name: 'أحمد', parentPhone: '', halaqa: '', birthDate: '', fromCard: true, updatedAt: Date.now() + 5000 } }]);
    const kept = await repo.getStudent('QQQQQQ');
    assertEqual([kept.name, kept.parentPhone, kept.fromCard], ['أحمد علي', '0991', undefined]);
    assertEqual(await keysOf(), ['student:QQQQQQ'], 'the real one goes back to the group');
  } finally { await cleanup(); }
});

test('outbox: any edit but the photo clears the stub mark; delete and merge clear it too (final #2)', async () => {
  try {
    await fresh();
    await repo.recordScan('FAJR1|RRRRRR|سعد');
    await repo.recordScan('FAJR1|SSSSSS|خالد');
    await repo.recordScan('FAJR1|TTTTTT|عمر');
    await repo.updateStudent('RRRRRR', { photo: photoBlob() });
    assertEqual((await repo.getStudent('RRRRRR')).fromCard, true, 'a photo alone keeps the mark');
    await repo.updateStudent('RRRRRR', { halaqa: 'ب' });
    assertEqual((await repo.getStudent('RRRRRR')).fromCard, undefined, 'an edit clears it');
    await repo.deleteStudent('SSSSSS');
    assertEqual((await repo.getStudent('SSSSSS', { includeDeleted: true })).fromCard, undefined, 'a delete is the user\'s');
    await repo.renameHalaqa('ب', 'ج');
    const { survivor, merged } = await repo.mergeStudents('RRRRRR', 'TTTTTT');
    assertEqual([survivor.fromCard, merged.fromCard], [undefined, undefined]);
    const backup = await repo.exportBackup();
    const { validateBackup } = await import('../../js/core/backup.js');
    assertEqual(validateBackup(backup), { ok: true });
  } finally { await cleanup(); }
});

test('outbox: malformed pulled students and day entries are not stored, so a backup still validates (final #5)', async () => {
  try {
    await fresh();
    await syncOn();
    const now = Date.now();
    const st = { id: 'UUUUUU', name: 'زيد', parentPhone: '', birthDate: '', halaqa: '', registeredOn: '2026-01-01', createdAt: now, updatedAt: now, deleted: false };
    const day = addDays(todayYmd(), -1);
    const e = { time: '05:00', method: 'scan', deviceId: 'x', createdAt: now, updatedAt: now, deleted: false };
    await repo.applyRemote([
      { kind: 'student', id: 'UUUUUU', payload: st },
      { kind: 'student', id: 'VVVVVV', payload: { ...st, id: 'VVVVVV', name: 'بلا تاريخ', createdAt: undefined } },
      { kind: 'student', id: 'WWWWWW', payload: { ...st, id: 'WWWWWW', name: 'حلقة رقم', halaqa: 7 } },
      { kind: 'student', id: 'XXXXXX', payload: { ...st, id: 'XXXXXX', name: 'مدمج', aliases: ['!!'] } },
      { kind: 'day', id: day, payload: { date: day, entries: {
        UUUUUU: e, VVVVVV: { ...e, deleted: 'no' }, WWWWWW: { ...e, createdAt: 'x' },
      } } },
    ]);
    assertEqual((await repo.listStudents({ includeDeleted: true })).map((s) => s.id), ['UUUUUU']);
    assertEqual((await repo.listAttendance({ includeDeleted: true })).map((r) => r.studentId), ['UUUUUU']);
    const { validateBackup } = await import('../../js/core/backup.js');
    assertEqual(validateBackup(await repo.exportBackup()), { ok: true });
  } finally { await cleanup(); }
});

test('outbox: a reset keeps a later day\'s scan from a phone whose clock is behind (final #6)', async () => {
  try {
    await fresh();
    await syncOn({ role: 'member' });
    const st = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    const today = todayYmd();
    const yesterday = addDays(today, -1);
    // the main reset yesterday at 22:00
    const resetAt = at(yesterday, 22, 0).getTime();
    const slow = resetAt - 30 * 60_000; // this morning's scan, stamped by a phone whose clock is far behind
    const entry = (createdAt) => ({ time: '05:00', method: 'scan', deviceId: 'x', createdAt, updatedAt: createdAt, deleted: false });
    await repo.applyRemote([{ kind: 'day', id: today, payload: { date: today, entries: { [st.id]: entry(slow) } } }]);
    await repo.applyRemote([{ kind: 'day', id: yesterday, payload: { date: yesterday, entries: { [st.id]: entry(slow) } } }]);
    assertEqual((await repo.listAttendance()).length, 2);
    await repo.applyRemote([{ kind: 'reset', id: '', payload: { resetAt } }]);
    assertEqual((await repo.listAttendance()).map((r) => r.date), [today], 'yesterday\'s goes, today\'s stays');
    // pulled after the reset: the same rule
    const BB = 'BBBBBB';
    await repo.applyRemote([{ kind: 'day', id: today, payload: { date: today, entries: { [BB]: entry(slow) } } },
      { kind: 'day', id: yesterday, payload: { date: yesterday, entries: { [BB]: entry(slow) } } }]);
    assertEqual((await repo.listAttendance()).filter((r) => r.studentId === BB).map((r) => r.date), [today]);
  } finally { await cleanup(); }
});

test('outbox: a card stub replaced by a merged tombstone moves its scan to the survivor (final #2)', async () => {
  try {
    await fresh();
    await syncOn();
    const keep = await repo.createStudent({ name: 'أحمد علي', registeredOn: '2026-01-01' });
    await repo.recordScan('FAJR1|MMMMMM|أحمد');
    const t0 = Date.now() - 9e6;
    const merged = { id: 'MMMMMM', name: 'أحمد', parentPhone: '', birthDate: '', halaqa: '', registeredOn: '2026-01-01', createdAt: t0, updatedAt: t0, deleted: true, mergedInto: keep.id };
    await repo.applyRemote([{ kind: 'student', id: 'MMMMMM', payload: merged }]);
    const m = await repo.getStudent('MMMMMM', { includeDeleted: true });
    assertEqual([m.deleted, m.mergedInto], [true, keep.id], 'stays merged');
    assertEqual((await repo.listAttendance()).map((r) => r.studentId), [keep.id], 'the scan is the survivor\'s');
  } finally { await cleanup(); }
});

test('outbox: while synced a merge restore applies the group\'s reset rule (a later day survives a slow clock) (NB3)', async () => {
  try {
    await fresh();
    await syncOn();
    const st = await repo.createStudent({ name: 'أحمد', registeredOn: '2026-01-01' });
    const today = todayYmd();
    const yesterday = addDays(today, -1);
    const resetAt = at(yesterday, 22, 0).getTime();
    const slow = resetAt - 30 * 60_000;
    const entry = { time: '05:00', method: 'scan', deviceId: 'x', createdAt: slow, updatedAt: slow, deleted: false };
    await repo.applyRemote([{ kind: 'day', id: today, payload: { date: today, entries: { [st.id]: entry } } },
      { kind: 'day', id: yesterday, payload: { date: yesterday, entries: { [st.id]: entry } } }]);
    const file = await repo.exportBackup();
    file.settings.resetAt = resetAt;
    const preview = await repo.previewMerge(file);
    assertEqual(preview.attendanceRemoved, 1, 'the preview counts only yesterday');
    await repo.importBackup(file, 'merge');
    assertEqual((await repo.listAttendance()).map((r) => r.date), [today]);
  } finally { await cleanup(); }
});
