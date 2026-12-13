// The parent portal: the publisher (js/data/parent-publish.js) against the in-memory mailbox, and the portal itself
// (js/parent/main.js createPortal, rendered into the runner with injected fetch/storage/camera, and the real parent/
// page in an iframe against tests/serve.py's /__parent route).
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import * as sync from '../../js/data/sync.js';
import { publishParents, publishIdle, PUBLISH_EVERY, refusedCount } from '../../js/data/parent-publish.js';
import { createFakeServer } from './fake-sync.js';
import { cardParentIds, decryptSnapshot, encryptSnapshot, buildSnapshot, snapshotHash, snapshotTag } from '../../js/core/parent.js';
import { todayYmd, addDays, monthOf, monthRange, shiftMonth } from '../../js/core/dates.js';
import { toArabicDigits, timeAgo } from '../../js/core/format.js';
import { DEFAULT_SYNC_SERVER } from '../../js/core/sync-code.js';
import { encodeStudentQr } from '../../js/core/qr-payload.js';
import { newStudentId } from '../../js/core/ids.js';
import { qrSvg } from '../../js/ui/qr.js';
import { createPortal, TEXT, loadChildren, loadMosques, parseHash } from '../../js/parent/main.js';
import { encodeMosquePage, decodeMosquePage, mosquePageUrl } from '../../js/core/mosque-page.js';
import { socialEntries } from '../../js/core/social.js';
import { PHOTO_MAX_CHARS } from '../../js/core/parent.js';
import { decodePhoto } from '../../js/parent/camera.js';
import { mosqueSecret, mosqueIds, mosqueLinkOf } from '../../js/core/mosque-logo.js';

const SERVER = 'https://fake.sync/';
const names = [];
const puts = (fake) => fake.calls.filter((c) => c.method === 'PUT' && c.path === '/v1/parent');

async function cleanup() {
  sync.stopSync();
  await publishIdle();
  repo.closeRepo();
  for (const n of names.splice(0)) {
    await new Promise((res) => {
      const q = indexedDB.deleteDatabase(n);
      q.onsuccess = q.onerror = q.onblocked = () => res();
    });
  }
}

/** One device with sync on (a «رئيسي» main by default; every role but «ماسح» publishes), in a group of the fake mailbox. */
async function setup(role = 'main') {
  const fake = createFakeServer();
  const group = fake.addGroup();
  const d = fake.addDevice(group, role);
  const dataKey = crypto.getRandomValues(new Uint8Array(32));
  const name = 'test-parent-' + crypto.randomUUID();
  names.push(name);
  repo.closeRepo();
  await repo.initRepo(name);
  await repo.setSyncState({
    server: SERVER, group, deviceId: d.deviceId, token: d.token, role, deviceName: 'A', dataKey,
    lastSeq: 0, lastPushAt: null, lastPullAt: null, lastError: null, sessionPulledAfter: 0,
  });
  return { fake, group, dataKey, token: d.token };
}

// The publisher tests' clock: local noon of the day the test starts. A test moves it on by up to two hours, which
// never crosses local midnight; from the real time it could, and a new day that starts a new month rightly changes
// every snapshot (the page shows the current month), so "unchanged run" checks failed late in the evening of a
// month's last day in any time zone. The fixture's "today" comes from the same clock.
function noonToday() {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  return d.getTime();
}

// A day of the previous (Hijri) month: a scan there changes only that student's snapshot when the day is already a
// session day (no new absences for the others, and the honor board is the current month's).
function prevMonthDay(today) {
  const cur = monthOf(today, 'hijri', 0);
  return monthRange(shiftMonth(cur, -1), 0).start;
}

/** @param {number} [t] the test's clock (its local date is the fixture's today) */
async function threeStudents(t = noonToday()) {
  const today = todayYmd(new Date(t));
  const day = prevMonthDay(today);
  const reg = addDays(day, -3);
  const a = await repo.createStudent({ name: 'أحمد علي', halaqa: 'النور', registeredOn: reg });
  const b = await repo.createStudent({ name: 'بلال سعيد', registeredOn: reg });
  const c = await repo.createStudent({ name: 'خالد عمر', registeredOn: reg });
  await repo.markPresent(b.id, day, 'manual');
  await repo.markPresent(a.id, today, 'scan');
  return { a, b, c, day };
}

test('parent publish: the first run uploads every live student, an unchanged run nothing, a scan only that student', async () => {
  try {
    const s = await setup();
    let t = noonToday();
    const { a, b, c, day } = await threeStudents(t);
    const gone = await repo.createStudent({ name: 'محذوف', registeredOn: addDays(day, -3) });
    await repo.deleteStudent(gone.id);
    const opts = { fetch: s.fake.fetch, now: () => t };

    const r1 = await publishParents(opts);
    assertEqual([r1.uploaded, r1.changed], [3, 3], 'first run');
    assertEqual(puts(s.fake).length, 2, 'one PUT for the children, one for the mosque item');
    const ids = {};
    for (const st of [a, b, c, gone]) ids[st.id] = await cardParentIds(st.id, st.name);
    const mq = await mosqueIds(await mosqueSecret(s.dataKey));
    assertEqual(puts(s.fake)[0].pids.sort(), [ids[a.id].pid, ids[b.id].pid, ids[c.id].pid].sort(), 'the live students only');
    assertEqual(puts(s.fake)[1].pids, [mq.pid], 'then the mosque item alone');
    assert(!s.fake.parent(ids[gone.id].pid), 'a deleted student is not published');
    const row = s.fake.parent(ids[a.id].pid);
    const sent = JSON.parse(s.fake.calls.find((c) => c.path === '/v1/parent').bodyText).items;
    assertEqual(Object.keys(sent[0]).sort(), ['data', 'pid', 'tag'], 'no client time is sent: the server stamps it');
    const snap = await decryptSnapshot(ids[a.id].pkey, row.data);
    assertEqual([snap.name, snap.halaqa, snap.at], ['أحمد علي', 'النور', t]);
    assertEqual(row.tag, await snapshotTag(ids[a.id].pkeyBytes, await snapshotHash(snap)), 'the content tag');
    let failed = false;
    try { await decryptSnapshot(ids[b.id].pkey, row.data); } catch { failed = true; }
    assert(failed, "another child's key does not open it");

    t += PUBLISH_EVERY;
    const r2 = await publishParents(opts);
    assertEqual([r2.uploaded, r2.changed], [0, 0], 'unchanged run');
    assertEqual(puts(s.fake).length, 2, 'no request for an unchanged run');

    await repo.markPresent(c.id, day, 'manual');
    t += PUBLISH_EVERY;
    const r3 = await publishParents(opts);
    assertEqual([r3.uploaded, r3.changed], [1, 1], 'after the scan');
    assertEqual(puts(s.fake)[2].pids, [ids[c.id].pid], 'only the changed student');
    assertEqual(puts(s.fake).length, 3, 'the mosque item unchanged: not sent');
    const book = await repo.getParentPublish();
    assertEqual(Object.keys(book.hashes).sort(), [ids[a.id].pid, ids[b.id].pid, ids[c.id].pid, mq.pid].sort(), 'one hash per live student, and the mosque');
  } finally { await cleanup(); }
});

test('parent publish: at most once every 30 minutes', async () => {
  try {
    assertEqual(PUBLISH_EVERY, 30 * 60_000);
    const s = await setup();
    const t0 = noonToday();
    const { c, day } = await threeStudents(t0);
    let t = t0;
    const opts = { fetch: s.fake.fetch, now: () => t };
    assertEqual((await publishParents(opts)).uploaded, 3);
    await repo.markPresent(c.id, day, 'manual');
    for (const after of [5 * 60_000, 10 * 60_000, PUBLISH_EVERY - 1]) {
      t = t0 + after;
      assertEqual((await publishParents(opts)).skipped, 'soon', `${after} ms later`);
    }
    assertEqual(puts(s.fake).length, 2, 'nothing sent within 30 minutes (the first run: children, then the mosque)');
    t = t0 + PUBLISH_EVERY;
    assertEqual((await publishParents(opts)).uploaded, 1, 'the change goes out after 30 minutes');
  } finally { await cleanup(); }
});

test('parent publish: chunks of 100; a failed chunk is sent again next time, a refused pid never', async () => {
  try {
    const s = await setup();
    let t = noonToday();
    const reg = addDays(todayYmd(new Date(t)), -3);
    await repo.importStudents(Array.from({ length: 103 }, (_, i) => ({ name: `طالب ${i + 1}`, registeredOn: reg })));
    const students = await repo.listStudents();
    // One pid is already another group's (a forged or colliding row): refused, and not asked again.
    const other = await cardParentIds(students[0].id, students[0].name);
    s.fake.putParentRaw(other.pid, { group: 'another', data: 'x', updatedAt: 1 });
    s.fake.inject((call) => (call.method === 'PUT' && call.path === '/v1/parent' && call.n === 2 ? 'network' : undefined));
    const opts = { fetch: s.fake.fetch, now: () => t };
    const r1 = await publishParents(opts);
    assertEqual([r1.uploaded, r1.changed], [100, 103], 'the first chunk went, the second failed');
    assertEqual(puts(s.fake).map((c) => c.pids.length), [100, 3, 1], 'the failed chunk does not hold back the mosque item');
    s.fake.inject(null);
    t += PUBLISH_EVERY;
    const r2 = await publishParents(opts);
    assertEqual([r2.uploaded, r2.changed], [3, 3], 'only the unsent ones');
    assertEqual(s.fake.parent(other.pid).group, 'another', 'the other group keeps its row');
    t += PUBLISH_EVERY;
    assertEqual((await publishParents(opts)).changed, 0, 'the refused pid is not retried');
    assertEqual(await refusedCount(), 1, 'the refused pid is counted (Settings → «بوابة الأهل»)');
    assertEqual((await repo.getParentPublish()).refused, [other.pid]);
    // the student is renamed: a new pid, accepted; the refused one is gone with the old name
    await repo.updateStudent(students[0].id, { name: `${students[0].name} محمد` });
    t += PUBLISH_EVERY;
    assertEqual((await publishParents(opts)).uploaded, 1);
    assertEqual(await refusedCount(), 0, 'renamed: nothing refused');
  } finally { await cleanup(); }
});

test('parent publish: a refused pid counted from the server answer; accepted later, it is taken off; another group starts at 0', async () => {
  try {
    const s = await setup();
    let t = noonToday();
    const { a } = await threeStudents(t);
    const ids = await cardParentIds(a.id, a.name);
    // a fake server answer refusing one pid (the row is another group's)
    let refuse = true;
    const fetch = async (url, init) => {
      const res = await s.fake.fetch(url, init);
      if (!refuse || init?.method !== 'PUT' || !String(url).includes('/v1/parent')) return res;
      const body = await res.json();
      return new Response(JSON.stringify({ accepted: body.accepted - 1, refused: [ids.pid] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const opts = { fetch, now: () => t };
    assertEqual(await refusedCount(), 0, 'nothing before a run');
    assertEqual((await publishParents(opts)).uploaded, 3);
    assertEqual(await refusedCount(), 1);
    // its snapshot changes and the server now accepts it
    refuse = false;
    await repo.markPresent(a.id, addDays(todayYmd(new Date(t)), -1), 'manual');
    t += PUBLISH_EVERY;
    await publishParents(opts);
    assertEqual(await refusedCount(), 0, 'accepted: off the list');
    // bookkeeping of another group does not count
    await repo.setParentPublish({ ...(await repo.getParentPublish()), refused: ['x'] });
    assertEqual(await refusedCount(), 1);
    await repo.setSyncState({ group: 'other-group' });
    assertEqual(await refusedCount(), 0, 'another group: 0');
  } finally { await cleanup(); }
});

test('parent publish: every role but a scanner publishes; off without sync; leaving the group forgets the hashes', async () => {
  try {
    const s = await setup();
    await threeStudents();
    const r = await publishParents({ fetch: s.fake.fetch });
    await repo.setSyncState({ role: 'scanner' });
    const sc = await publishParents({ fetch: s.fake.fetch, now: () => Date.now() + PUBLISH_EVERY });
    assertEqual([sc.uploaded, sc.skipped], [0, 'role'], 'a scanner');
    assertEqual(r.uploaded, 3, 'the main publishes');
    assertEqual(puts(s.fake).length, 2, 'the scanner sent nothing (the main: children, then the mosque)');
    for (const role of ['member', undefined]) {
      // A member, and a device stored before roles (no role at all): both supervisors' devices.
      await repo.setSyncState(null);
      const m = await setup(role ?? 'member');
      if (role === undefined) await repo.setSyncState({ role: undefined });
      await threeStudents();
      const rm = await publishParents({ fetch: m.fake.fetch });
      assertEqual([rm.uploaded, rm.skipped], [3, undefined], String(role));
      assert(await repo.getParentPublish(), `${role}: bookkeeping stored`);
    }
    await repo.setSyncState(null);
    assertEqual(await repo.getParentPublish(), null, 'cleared with the group');
    const off = await publishParents({ fetch: s.fake.fetch, now: () => Date.now() + PUBLISH_EVERY });
    assertEqual(off.skipped, 'off');
  } finally { await cleanup(); }
});

test('parent publish: two supervisors with the same data cost one write; a changed child, one more', async () => {
  try {
    const s = await setup();
    const t = noonToday();
    const { c, day } = await threeStudents(t);
    assertEqual((await publishParents({ fetch: s.fake.fetch, now: () => t })).uploaded, 3, 'the first supervisor');
    assertEqual(s.fake.parentWrites(), 4, 'three children and the mosque');
    // The second supervisor: the same group key and data, its own device and bookkeeping, a later clock.
    const second = s.fake.addDevice(s.group, 'member');
    await repo.setSyncState({ deviceId: second.deviceId, token: second.token, role: 'member' });
    await repo.setParentPublish({ group: s.group, at: 0, hashes: {} }); // its own, empty bookkeeping
    const r2 = await publishParents({ fetch: s.fake.fetch, now: () => t + 60_000 });
    assertEqual([r2.uploaded, r2.changed], [3, 3], 'sent, and counted as done');
    assertEqual(puts(s.fake).length, 4, 'it did send (children, then the mosque)');
    assertEqual(s.fake.parentWrites(), 4, 'but nothing was written');
    await repo.markPresent(c.id, day, 'manual');
    const r3 = await publishParents({ fetch: s.fake.fetch, now: () => t + PUBLISH_EVERY + 60_000 });
    assertEqual([r3.uploaded, r3.changed], [1, 1]);
    assertEqual(s.fake.parentWrites(), 5, 'one write for the changed child');
  } finally { await cleanup(); }
});

test('parent publish: 507 group_full and 409 no_data fail quietly and go out again after the spacing', async () => {
  try {
    const s = await setup();
    let t = noonToday();
    await threeStudents(t);
    const opts = { fetch: s.fake.fetch, now: () => t };
    for (const [status, error] of [[507, 'group_full'], [409, 'no_data']]) {
      s.fake.inject((call) => (call.path === '/v1/parent' ? { status, error } : undefined));
      const r = await publishParents(opts);
      assertEqual([r.uploaded, r.changed, r.skipped], [0, 3, undefined], error);
      assertEqual(Object.keys((await repo.getParentPublish()).hashes).length, 0, `${error}: nothing counted as sent`);
      t += 60_000;
      assertEqual((await publishParents(opts)).skipped, 'soon', `${error}: no retry before the spacing`);
      t += PUBLISH_EVERY;
    }
    s.fake.inject(null);
    assertEqual((await publishParents(opts)).uploaded, 3, 'sent once the server takes it');
  } finally { await cleanup(); }
});

test('parent publish: the sync engine fires it after a successful run, without waiting, only with publish on', async () => {
  try {
    const s = await setup();
    await threeStudents();
    sync.startSync({ fetch: s.fake.fetch, triggers: false });
    assert((await sync.syncNow()).ok, 'run ok');
    await publishIdle();
    assertEqual(puts(s.fake).length, 0, 'publish off: nothing');

    // Hold the PUT: the run must still end first.
    let release;
    const held = new Promise((r) => { release = r; });
    s.fake.inject((call) => (call.path === '/v1/parent' ? held : undefined));
    sync.startSync({ fetch: s.fake.fetch, triggers: false, publish: true });
    const res = await sync.syncNow();
    assert(res.ok, 'run ok while the publisher waits');
    release();
    await publishIdle();
    assertEqual(puts(s.fake).length, 2, 'published after the run (children, then the mosque)');
    assertEqual(puts(s.fake)[0].caps, 'roles', 'an authenticated call through sync-api');
  } finally { await cleanup(); }
});

test('parent publish: a published child opens in the portal from the card text alone; a rename publishes under a new pid', async () => {
  try {
    const s = await setup();
    let t = noonToday();
    const { a } = await threeStudents(t);
    await publishParents({ fetch: s.fake.fetch, now: () => t });
    const p = await portal({ fetch: s.fake.fetch, storage: memoryStorage(), href: `https://example.org/parent/#s=${encodeURIComponent(SERVER)}` });
    try {
      assertEqual(await p.portal.addCard(encodeStudentQr(a)), 'added');
      await p.portal.settled();
      assertEqual(p.root.dataset.state, 'snapshot');
      assertEqual(p.root.querySelector('.pp-name').textContent, 'أحمد علي');
    } finally { p.done(); }
    const before = (await cardParentIds(a.id, a.name)).pid;
    await repo.updateStudent(a.id, { name: 'أحمد علي حسن' });
    t += PUBLISH_EVERY;
    await publishParents({ fetch: s.fake.fetch, now: () => t });
    const after = (await cardParentIds(a.id, 'أحمد علي حسن')).pid;
    assert(after !== before, 'a new pid');
    assertEqual((await decryptSnapshot((await cardParentIds(a.id, 'أحمد علي حسن')).pkey, s.fake.parent(after).data)).name, 'أحمد علي حسن');
    assert(!Object.keys((await repo.getParentPublish()).hashes).includes(before), 'the old pid is forgotten');
  } finally { await cleanup(); }
});

test('parent publish: the mosque item (the mosque logo) goes once with the children, not again unchanged, again on a new logo, \'\' when removed', async () => {
  try {
    const s = await setup();
    let t = noonToday();
    await threeStudents(t);
    const mq = await mosqueIds(await mosqueSecret(s.dataKey));
    const item = async () => decryptSnapshot(mq.pkey, s.fake.parent(mq.pid).data);
    const pngBlob = (color) => new Promise((res) => {
      const c = document.createElement('canvas');
      c.width = 24; c.height = 24;
      const g = c.getContext('2d');
      g.fillStyle = color; g.fillRect(0, 0, 24, 24);
      c.toBlob(res, 'image/png');
    });
    const asUrl = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
    const opts = { fetch: s.fake.fetch, now: () => t };

    // no logo yet: the item says so (logo ''), in the same PUT as the children
    const r1 = await publishParents(opts);
    assertEqual([r1.uploaded, r1.changed, r1.mosque], [3, 3, true], 'children counted, the mosque item sent');
    assertEqual(puts(s.fake).map((c) => c.pids), [puts(s.fake)[0].pids, [mq.pid]], 'its own PUT after the children');
    assert(!puts(s.fake)[0].pids.includes(mq.pid), 'not with the children');
    assertEqual(await item(), { v: 1, logo: '', at: t });
    const sent = JSON.parse(puts(s.fake)[1].bodyText).items.find((i) => i.pid === mq.pid);
    assertEqual(sent.tag, await snapshotTag(mq.pkeyBytes, await snapshotHash({ v: 1, logo: '', at: 0 })), 'tagged like a child, `at` aside');

    // unchanged: nothing
    t += PUBLISH_EVERY;
    const r2 = await publishParents(opts);
    assertEqual([r2.uploaded, r2.changed, r2.mosque], [0, 0, undefined]);
    assertEqual(puts(s.fake).length, 2, 'no request');

    // a logo: the mosque item goes (with the children: their snapshots carry the logo too, since 1.6)
    const red = await pngBlob('#c00');
    await repo.saveSettings({ mosqueLogo: red });
    t += PUBLISH_EVERY;
    const r3 = await publishParents(opts);
    assertEqual([r3.uploaded, r3.changed, r3.mosque], [3, 3, true]);
    assertEqual(puts(s.fake).slice(2).map((c) => c.pids.length), [3, 1], 'the children, then the mosque item');
    assertEqual(puts(s.fake).at(-1).pids, [mq.pid]);
    const got = await item();
    assertEqual([got.v, got.logo, got.at], [1, await asUrl(red), t]);
    assert(got.logo.startsWith('data:image/png;base64,'), 'a data URL');

    // the same logo again: nothing; another logo: sent again
    t += PUBLISH_EVERY;
    assertEqual((await publishParents(opts)).mosque, undefined, 'the same logo: nothing');
    const blue = await pngBlob('#00c');
    await repo.saveSettings({ mosqueLogo: blue });
    t += PUBLISH_EVERY;
    assertEqual((await publishParents(opts)).mosque, true, 'a new logo');
    assertEqual((await item()).logo, await asUrl(blue));

    // removed: logo ''
    await repo.saveSettings({ mosqueLogo: null });
    t += PUBLISH_EVERY;
    assertEqual((await publishParents(opts)).mosque, true, 'removed');
    assertEqual((await item()).logo, '');

    // a failure of one PUT never holds back the other: 507 on the mosque item, the children still go (and back)
    const green = await pngBlob('#0c0');
    await repo.saveSettings({ mosqueLogo: green });
    const isMosque = (call) => call.method === 'PUT' && call.path === '/v1/parent' && call.pids?.includes(mq.pid);
    s.fake.inject((call) => (isMosque(call) ? { status: 507, error: 'group_full' } : undefined));
    t += PUBLISH_EVERY;
    const f1 = await publishParents(opts);
    assertEqual([f1.uploaded, f1.mosque], [3, undefined], 'the children went, the mosque item failed');
    assertEqual((await item()).logo, '', 'the server keeps the old item');
    s.fake.inject((call) => (call.method === 'PUT' && call.path === '/v1/parent' && !isMosque(call) ? { status: 507, error: 'group_full' } : undefined));
    t += PUBLISH_EVERY;
    const f2 = await publishParents(opts);
    assertEqual([f2.uploaded, f2.changed, f2.mosque], [0, 0, true], 'its old hash kept: sent again on its own');
    assertEqual((await item()).logo, await asUrl(green));
    s.fake.inject(null);

    // the bookkeeping keeps the mosque pid (never forgotten as a gone student), and it is never «refused»
    const book = await repo.getParentPublish();
    assert(Object.hasOwn(book.hashes, mq.pid), 'its hash kept');
    assertEqual(book.refused, []);
    assertEqual(await refusedCount(), 0);
    // every device of the group derives the same item: the page's address carries the same secret
    assertEqual((await mosqueLinkOf(await repo.getSyncState())).secret, await mosqueSecret(s.dataKey));
  } finally { await cleanup(); }
});

// ---------- the portal ----------

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(fn, msg, ms = 3000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return; await tick(10); }
  throw new Error('timed out: ' + msg);
}

/** A valid student card: a fresh id and a name. */
function card(name = 'أحمد محمد علي') {
  return { id: newStudentId(new Set()), name };
}

/** A snapshot of `name` plus 11 classmates: the child first on the board, or (`out`) absent and 12th. */
function sampleSnapshot({ name = 'أحمد محمد علي', out = false, at = Date.now(), mosque = 'مسجد النور' } = {}) {
  const today = todayYmd(new Date(at));
  const range = monthRange(monthOf(today, 'hijri', 0), 0);
  const reg = addDays(range.start, -40);
  const students = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, name: `طالب ${i + 1}`, halaqa: '', registeredOn: reg, deleted: false }));
  const child = { ...students[0], name, halaqa: 'حلقة النور' };
  students[0] = child;
  const records = [];
  const add = (sid, d) => records.push({ id: `${sid}_${d}`, studentId: sid, date: d, time: '', method: 'scan', deleted: false, createdAt: 1, updatedAt: 1, deviceId: 'x' });
  const days = [range.start, today].filter((d, i, a) => a.indexOf(d) === i);
  for (let i = 1; i < 12; i++) add(`s${i}`, days[0]);
  if (!out) for (const d of days) add('s0', d);
  add('s1', addDays(range.start, -2));
  return buildSnapshot({ student: child, students, records, settings: { mosqueName: mosque, primaryCalendar: 'hijri', hijriOffset: 0 }, today, now: at });
}

/** A parent server in memory: publish(card, snap) stores the snapshot under the card's ids; `down` fails every request. */
function parentServer(base = DEFAULT_SYNC_SERVER) {
  const rows = new Map();
  const asked = [];
  const srv = {
    down: false,
    asked,
    async publish(c, snap, updatedAt = snap.at) {
      const ids = await cardParentIds(c.id, c.name);
      rows.set(ids.pid, { data: await encryptSnapshot(ids.pkey, snap), updatedAt });
      return ids;
    },
    fetch: async (url) => {
      asked.push(url);
      if (srv.down) throw new TypeError('Failed to fetch');
      const m = /\/v1\/parent\/([A-Za-z0-9_-]{22})$/.exec(url);
      if (!url.startsWith(base.replace(/\/+$/, '') + '/') || !m) return answer(404, { error: 'not_found' });
      const row = rows.get(m[1]);
      return row ? answer(200, row) : answer(404, { error: 'not_found' });
    },
  };
  return srv;
}

/** A camera that never touches a device: `feed(text)` plays a decoded QR. */
function fakeCamera({ fail = null, torch = false } = {}) {
  const cam = { started: 0, stopped: 0, torchOn: null, onText: null };
  cam.start = async (video, onText) => {
    if (fail) throw Object.assign(new Error('camera'), { name: fail });
    cam.started++;
    cam.onText = onText;
    return { stop: () => { cam.stopped++; cam.onText = null; }, hasTorch: torch, setTorch: async (on) => { cam.torchOn = on; } };
  };
  cam.feed = (text) => cam.onText?.(text);
  return cam;
}

async function portal(opts = {}) {
  const root = document.createElement('div');
  root.className = 'pp-page';
  document.body.append(root);
  const p = createPortal({ root, href: 'https://example.org/parent/', storage: memoryStorage(), ...opts });
  await p.settled();
  return { root, portal: p, done: () => { p.destroy(); root.remove(); } };
}
const click = (root, sel) => {
  const el = root.querySelector(sel);
  if (!el) throw new Error('no ' + sel);
  el.click();
};

test('portal: empty home, add a card with the camera, the child page, the home card, remove with a confirmation', async () => {
  const srv = parentServer();
  const c = card();
  const snap = sampleSnapshot({ name: c.name });
  await srv.publish(c, snap);
  const cam = fakeCamera();
  const storage = memoryStorage();
  const p = await portal({ fetch: srv.fetch, storage, startCamera: cam.start });
  try {
    // empty home: one line and the button
    assertEqual(p.root.dataset.state, 'empty');
    assertEqual(p.root.querySelector('h1').textContent, 'بوابة الأهل');
    assertEqual(p.root.querySelector('.pp-empty-text').textContent, TEXT.emptyText);
    assert(TEXT.emptyText.startsWith('امسح بطاقة ابنك'), 'the empty line');
    assertEqual(p.root.querySelector('[data-act="add"]').textContent, 'إضافة ابن');
    click(p.root, '[data-act="add"]');
    await p.portal.settled();
    assertEqual(p.root.dataset.screen, 'add');
    assertEqual(cam.started, 1, 'the camera started');
    assertEqual(p.root.querySelector('[data-act="photo"]').textContent, 'اختيار صورة للبطاقة');
    assert(p.root.querySelector('[data-act="torch"]').hidden, 'no torch on this camera');
    assert(p.root.querySelector('.scan-stage').classList.contains('is-live'));
    // the card QR, as the camera decodes it
    cam.feed(encodeStudentQr(c));
    await until(() => p.root.dataset.screen === 'child', 'opened the child');
    await p.portal.settled();
    assertEqual(cam.stopped, 1, 'the camera stopped');
    assertEqual(p.root.dataset.state, 'snapshot');
    assertEqual(p.root.querySelector('.pp-name').textContent, c.name);
    assert(p.root.textContent.includes('حلقة النور'));
    assert(p.root.querySelector('.pp-mosque').textContent.includes('مسجد النور — رجال الفجر'));
    const tabs = [...p.root.querySelectorAll('[role=tab]')];
    assertEqual(tabs.map((t) => t.textContent), snap.months.map((m) => toArabicDigits(m.title)), 'current and previous month');
    assertEqual(p.root.querySelectorAll('.pp-cal .cal-day').length, snap.months[0].days.length, 'one cell per day');
    tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    assertEqual(tabs.map((t) => t.getAttribute('aria-selected')), ['false', 'true'], 'RTL arrow keys');
    const mine = p.root.querySelector('.pp-honor-row.is-child');
    assert(mine && mine.textContent.includes(c.name), 'the child highlighted on the board');
    assert(p.root.querySelector('.pp-updated').textContent.startsWith('آخر تحديث: '));
    assertEqual(p.root.querySelector('[data-act="back"]').textContent, 'رجوع');
    assertEqual(p.root.querySelector('[data-act="remove"]').textContent, 'إزالة');
    // stored as specified, the snapshot cached still encrypted
    const saved = loadChildren(storage);
    const ids = await cardParentIds(c.id, c.name);
    assertEqual(saved.map((x) => Object.keys(x).sort()), [['addedAt', 'id', 'name', 'pid', 'pkey', 'server']]);
    assertEqual([saved[0].id, saved[0].name, saved[0].server, saved[0].pid, saved[0].pkey], [c.id, c.name, DEFAULT_SYNC_SERVER, ids.pid, ids.pkey]);
    assert(storage.m.has(`fajr-parent:${ids.pid}`), 'the snapshot is cached');
    assert(!storage.m.get(`fajr-parent:${ids.pid}`).includes(c.name), 'still encrypted');
    assertEqual(srv.asked.at(-1), `${DEFAULT_SYNC_SERVER}/v1/parent/${ids.pid}`, 'the default server, no auth');
    // back home: the child card
    click(p.root, '[data-act="back"]');
    await p.portal.settled();
    assertEqual(p.root.dataset.state, 'list');
    const kid = p.root.querySelector('.pp-kid');
    assertEqual(kid.querySelector('.pp-kid-name').textContent, c.name);
    assertEqual(kid.querySelector('.pp-kid-mosque').textContent, 'مسجد النور');
    const m0 = snap.months[0];
    assertEqual(kid.querySelector('.pp-kid-month').textContent, `حضور ${toArabicDigits(m0.title)}: ${toArabicDigits(m0.present)} من ${toArabicDigits(m0.sessions)} ${m0.sessions === 1 || m0.sessions === 2 ? 'يوم' : 'أيام'}`);
    assert(kid.querySelector('.pp-kid-updated').textContent.startsWith('آخر تحديث: '));
    // open, remove: cancel keeps it, confirm removes it
    kid.click();
    await p.portal.settled();
    assertEqual(p.root.dataset.screen, 'child');
    click(p.root, '[data-act="remove"]');
    const dialog = p.root.querySelector('[role="alertdialog"]');
    assert(dialog, 'a confirmation');
    assertEqual(dialog.querySelector('.modal-title').textContent, `إزالة ${c.name} من هذا الجوال؟`);
    assertEqual(document.activeElement, dialog.querySelector('[data-act="cancel"]'), 'focus on «إلغاء»');
    click(p.root, '[data-act="cancel"]');
    assert(!p.root.querySelector('[role="alertdialog"]'), 'closed');
    assertEqual(loadChildren(storage).length, 1, 'kept');
    click(p.root, '[data-act="remove"]');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert(!p.root.querySelector('[role="alertdialog"]'), 'Escape closes');
    click(p.root, '[data-act="remove"]');
    click(p.root, '[data-act="confirm-remove"]');
    await p.portal.settled();
    assertEqual(p.root.dataset.state, 'empty', 'back to the empty home');
    assertEqual(loadChildren(storage).length, 0, 'removed');
    assert(!storage.m.has(`fajr-parent:${ids.pid}`), 'its cached snapshot too');
  } finally { p.done(); }
});

test('portal: a valid card with nothing published yet is saved and shows the no-data text', async () => {
  assertEqual(TEXT.noData, 'لم تُنشر بيانات بعد — يظهر الحضور بعد أول مزامنة للمشرفين');
  const srv = parentServer();
  const storage = memoryStorage();
  const c = card('بلال سعيد');
  const p = await portal({ fetch: srv.fetch, storage, startCamera: fakeCamera().start });
  try {
    assertEqual(await p.portal.addCard(encodeStudentQr(c)), 'added');
    await p.portal.settled();
    assertEqual([p.root.dataset.screen, p.root.dataset.state], ['child', 'no-data']);
    assertEqual(p.root.querySelector('.pp-name').textContent, 'بلال سعيد');
    assertEqual(p.root.querySelector('.pp-state-text').textContent, TEXT.noData);
    assert(p.root.querySelector('[data-act="remove"]'), 'removable');
    assertEqual(loadChildren(storage).length, 1, 'saved anyway');
    click(p.root, '[data-act="back"]');
    await p.portal.settled();
    assertEqual(p.root.querySelector('.pp-kid-mosque').textContent, 'لم تُنشر بيانات بعد');
    // published later: the home card and the page fill
    const snap = sampleSnapshot({ name: c.name });
    await srv.publish(c, snap);
    p.portal.go({ name: 'home' });
    await p.portal.settled();
    assertEqual(p.root.querySelector('.pp-kid-mosque').textContent, 'مسجد النور');
  } finally { p.done(); }
});

test('portal: offline shows the cached snapshot with its age; nothing cached offers a retry; a server that forgot it shows no data', async () => {
  const srv = parentServer();
  const storage = memoryStorage();
  const c = card();
  const at = Date.now() - 3 * 3600_000;
  await srv.publish(c, sampleSnapshot({ name: c.name, at }));
  let p = await portal({ fetch: srv.fetch, storage });
  await p.portal.addCard(encodeStudentQr(c));
  await p.portal.settled();
  p.done();
  const { pid } = await cardParentIds(c.id, c.name);
  srv.down = true;
  const later = at + 3 * 3600_000 + 60_000;
  p = await portal({ fetch: srv.fetch, storage, now: () => later, href: `https://example.org/parent/#c=${pid}` });
  try {
    assertEqual([p.root.dataset.screen, p.root.dataset.state], ['child', 'cached']);
    assertEqual(p.root.querySelector('.pp-name').textContent, c.name);
    assertEqual(p.root.querySelector('.pp-updated').textContent, `آخر تحديث: ${timeAgo(at, later)}`);
    assert(p.root.querySelector('.pp-updated').textContent.includes('قبل ٣ ساعات'));
    // home offline: the card from the cache
    p.portal.go({ name: 'home' });
    await p.portal.settled();
    assertEqual(p.root.querySelector('.pp-kid-mosque').textContent, 'مسجد النور');
    assertEqual(p.root.querySelector('.pp-kid-updated').textContent, `آخر تحديث: ${timeAgo(at, later)}`);
  } finally { p.done(); }
  // a request that never answers times out to the cache
  p = await portal({ fetch: () => new Promise(() => {}), timeout: 30, storage, href: `https://example.org/parent/#c=${pid}` });
  try { assertEqual(p.root.dataset.state, 'cached'); } finally { p.done(); }

  // nothing cached and offline: the retry
  const c2 = card('خالد عمر');
  await srv.publish(c2, sampleSnapshot({ name: c2.name }));
  const s2 = memoryStorage();
  p = await portal({ fetch: srv.fetch, storage: s2 });
  try {
    await p.portal.addCard(encodeStudentQr(c2));
    await p.portal.settled();
    assertEqual(p.root.dataset.state, 'offline');
    assertEqual(p.root.querySelector('.pp-state-text').textContent, TEXT.offline);
    srv.down = false;
    click(p.root, '.pp-state .btn');
    await p.portal.settled();
    assertEqual(p.root.dataset.state, 'snapshot', 'the retry shows the snapshot');
  } finally { p.done(); }

  // 404 for a child this phone had seen (the group was deleted): no data, the cache dropped
  const gone = parentServer();
  p = await portal({ fetch: gone.fetch, storage, href: `https://example.org/parent/#c=${pid}` });
  try {
    assertEqual(p.root.dataset.state, 'no-data');
    assert(!storage.m.has(`fajr-parent:${pid}`), 'cache dropped');
    assertEqual(loadChildren(storage).length, 1, 'the child stays saved');
  } finally { p.done(); }
});

test('portal: a QR that is not a student card says «هذا ليس رمز بطاقة طالب» and saves nothing; the camera keeps scanning', async () => {
  assertEqual(TEXT.notCard, 'هذا ليس رمز بطاقة طالب');
  const cam = fakeCamera();
  const storage = memoryStorage();
  const p = await portal({ fetch: parentServer().fetch, storage, startCamera: cam.start, href: 'https://example.org/parent/#add' });
  try {
    assertEqual(p.root.dataset.screen, 'add');
    for (const text of ['https://example.org/parent/', 'https://wa.me/966500000000', 'FAJRSYNC1|I|abc', 'FAJR1|bad|أحمد', 'FAJR1|AB23CD|', 'hello']) {
      p.root.querySelector('[data-feedback]').textContent = '';
      cam.feed(text);
      await until(() => p.root.querySelector('[data-feedback]').textContent === TEXT.notCard, text);
    }
    assertEqual(p.root.dataset.screen, 'add', 'still on the scanner');
    assertEqual(cam.stopped, 0, 'the camera keeps running');
    assertEqual(loadChildren(storage).length, 0, 'nothing saved');
    assertEqual(await p.portal.addCard('https://example.org/parent.html#abc.def'), 'not-card');
  } finally { p.done(); }
});

test('portal: an already saved card opens the child without a second entry; a renamed card replaces its entry', async () => {
  const srv = parentServer();
  const storage = memoryStorage();
  const c = card();
  await srv.publish(c, sampleSnapshot({ name: c.name }));
  const other = card('يوسف حسن');
  await srv.publish(other, sampleSnapshot({ name: other.name, mosque: 'مسجد الهدى' }));
  const p = await portal({ fetch: srv.fetch, storage, startCamera: fakeCamera().start });
  try {
    assertEqual(await p.portal.addCard(encodeStudentQr(c)), 'added');
    assertEqual(await p.portal.addCard(encodeStudentQr(other)), 'added');
    p.portal.go({ name: 'add' });
    await p.portal.settled();
    assertEqual(await p.portal.addCard(`  ${encodeStudentQr({ id: c.id, name: ` ${c.name}‏ ` })}\n`), 'already', 'the same card as the scanner reads it');
    await p.portal.settled();
    assertEqual([p.root.dataset.screen, p.root.querySelector('.pp-name').textContent], ['child', c.name], 'opened');
    assertEqual(loadChildren(storage).map((x) => x.name), [c.name, other.name], 'no duplicate, in the order added');
    // a reprinted card after a rename, published: the entry follows the new card
    const renamed = { id: c.id, name: `${c.name} حسن` };
    const oldPid = (await cardParentIds(c.id, c.name)).pid;
    await srv.publish(renamed, sampleSnapshot({ name: renamed.name }), Date.now() + 60_000);
    assertEqual(await p.portal.addCard(encodeStudentQr(renamed)), 'updated');
    assertEqual(loadChildren(storage).map((x) => x.name), [renamed.name, other.name]);
    assert(!storage.m.has(`fajr-parent:${oldPid}`), 'the old copy dropped');
    // the old card again (its frozen row is still on the server, older): the rename is not undone
    assertEqual(await p.portal.addCard(encodeStudentQr(c)), 'kept');
    await p.portal.settled();
    assertEqual(p.root.querySelector('.pp-name').textContent, renamed.name);
    assertEqual(loadChildren(storage).map((x) => x.name), [renamed.name, other.name]);
    p.portal.go({ name: 'home' });
    await p.portal.settled();
    assertEqual([...p.root.querySelectorAll('.pp-kid-name')].map((e) => e.textContent), [renamed.name, other.name], 'two children, two mosques');
    assertEqual([...p.root.querySelectorAll('.pp-kid-mosque')].map((e) => e.textContent), ['مسجد النور', 'مسجد الهدى']);
  } finally { p.done(); }
});

test('portal: a card with no data matches a saved child only on the same id AND name (another mosque\'s student may share the id)', async () => {
  const srv = parentServer();
  const storage = memoryStorage();
  const c = card();
  await srv.publish(c, sampleSnapshot({ name: c.name }));
  const p = await portal({ fetch: srv.fetch, storage, startCamera: fakeCamera().start });
  try {
    assertEqual(await p.portal.addCard(encodeStudentQr(c)), 'added');
    // the same 6-char id, another student (another mosque), nothing published yet: a second child, never the first one
    const stranger = { id: c.id, name: 'سعيد الأحمد' };
    assertEqual(await p.portal.addCard(encodeStudentQr(stranger)), 'added');
    await p.portal.settled();
    assertEqual(loadChildren(storage).map((x) => x.name), [c.name, stranger.name], 'both saved');
    assertEqual(p.root.querySelector('.pp-name')?.textContent, stranger.name, 'the new child opens');
  } finally { p.done(); }
});

test('portal: a child removed while its page loads leaves no cached copy behind', async () => {
  const srv = parentServer();
  const storage = memoryStorage();
  const c = card();
  await srv.publish(c, sampleSnapshot({ name: c.name }));
  let release = null;
  const slow = async (url, init) => {
    if (String(url).includes('/v1/parent/') && release === null) await new Promise((r) => { release = r; });
    return srv.fetch(url, init);
  };
  const p = await portal({ fetch: slow, storage, startCamera: fakeCamera().start });
  try {
    // saved without the network (as an earlier visit would have), then opened: its page waits on the slow answer
    const ids = await cardParentIds(c.id, c.name);
    storage.setItem('fajr-portal:children', JSON.stringify([{ id: c.id, name: c.name, server: DEFAULT_SYNC_SERVER, pid: ids.pid, pkey: ids.pkey, addedAt: 1 }]));
    p.portal.go({ name: 'child', pid: ids.pid });
    for (let i = 0; i < 100 && !release; i++) await new Promise((r) => setTimeout(r, 10));
    assert(release, 'the page asked the server');
    storage.setItem('fajr-portal:children', '[]'); // removed meanwhile (another tab)
    release();
    await p.portal.settled();
    assert(![...storage.m.keys()].some((k) => k.startsWith('fajr-parent:')), `no cache: ${[...storage.m.keys()].join(', ')}`);
  } finally { p.done(); }
});

/** A PNG photo of a card: the card QR (vendored qrcode, as printed) on a white card, on a grey table, at an offset. */
async function cardPhoto(text, { w = 1400, h = 1000, qrPx = 300 } = {}) {
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(qrSvg(text, 6));
  await img.decode();
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.fillStyle = '#8a8f96'; x.fillRect(0, 0, w, h);
  x.fillStyle = '#ffffff'; x.fillRect(w * 0.18, h * 0.2, qrPx * 2.2, qrPx * 1.5);
  x.fillStyle = '#0B1B33'; x.fillRect(w * 0.18 + qrPx * 1.25, h * 0.2 + 40, qrPx * 0.8, 24);
  x.drawImage(img, w * 0.18 + 30, h * 0.2 + 30, qrPx, qrPx);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return new File([blob], 'card.png', { type: 'image/png' });
}

function pickFile(input, file) {
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

test('portal: «اختيار صورة للبطاقة» decodes a photo of the card; a photo without a code or of another code says so', async () => {
  const c = card('عبد الرحمن بن عبد الله');
  assertEqual(await decodePhoto(await cardPhoto(encodeStudentQr(c))), encodeStudentQr(c), 'decodePhoto reads the card');
  assertEqual(await decodePhoto(await cardPhoto(encodeStudentQr(c), { w: 4000, h: 3000, qrPx: 700 })), encodeStudentQr(c), 'a full-size phone photo');
  const srv = parentServer();
  await srv.publish(c, sampleSnapshot({ name: c.name }));
  const storage = memoryStorage();
  const p = await portal({ fetch: srv.fetch, storage, startCamera: fakeCamera({ fail: 'NotAllowedError' }).start, href: 'https://example.org/parent/#add' });
  try {
    // the camera was refused: the photo is the way
    assertEqual(p.root.querySelector('[data-camera-error] .scan-error-text').textContent, TEXT.cameraDenied);
    const input = p.root.querySelector('[data-photo-input]');
    assertEqual(input.getAttribute('accept'), 'image/*');
    // a blank photo
    const blank = document.createElement('canvas'); blank.width = 600; blank.height = 400;
    const bctx = blank.getContext('2d'); bctx.fillStyle = '#ddd'; bctx.fillRect(0, 0, 600, 400);
    pickFile(input, new File([await new Promise((r) => blank.toBlob(r, 'image/png'))], 'x.png', { type: 'image/png' }));
    await until(() => p.root.querySelector('[data-feedback]').textContent === TEXT.noQr, 'no code in the photo');
    // another QR
    pickFile(input, await cardPhoto('https://example.org/parent/'));
    await until(() => p.root.querySelector('[data-feedback]').textContent === TEXT.notCard, 'not a card');
    assertEqual(loadChildren(storage).length, 0);
    // the card
    pickFile(input, await cardPhoto(encodeStudentQr(c)));
    await until(() => p.root.dataset.screen === 'child', 'opened from the photo', 8000);
    await p.portal.settled();
    assertEqual(p.root.querySelector('.pp-name').textContent, c.name);
    assertEqual(loadChildren(storage).map((x) => x.id), [c.id]);
  } finally { p.done(); }
});

test('portal: camera states: unavailable, torch when the camera has one, stopped when leaving', async () => {
  let p = await portal({ startCamera: fakeCamera({ fail: 'NotFoundError' }).start, href: 'https://example.org/parent/#add' });
  try {
    assertEqual(p.root.querySelector('[data-camera-error] .scan-error-text').textContent, TEXT.cameraOff);
    assert(!p.root.querySelector('[data-act="photo"]').disabled, 'the photo stays');
  } finally { p.done(); }
  const cam = fakeCamera({ torch: true });
  p = await portal({ startCamera: cam.start, href: 'https://example.org/parent/#add' });
  try {
    const torch = p.root.querySelector('[data-act="torch"]');
    assert(!torch.hidden, 'torch shown');
    assertEqual(torch.textContent, 'الكشاف');
    torch.click();
    await until(() => torch.getAttribute('aria-pressed') === 'true', 'torch on');
    assertEqual(cam.torchOn, true);
    click(p.root, '[data-act="back"]');
    await p.portal.settled();
    assertEqual([p.root.dataset.screen, cam.stopped], ['home', 1], 'home, camera off');
  } finally { p.done(); }
});

test('portal: #s=<server> holds for its session only; a card is looked up on the session, default and saved servers', async () => {
  assertEqual(parseHash('#s=' + encodeURIComponent('https://my.sync.example')).server, 'https://my.sync.example');
  assertEqual(parseHash('#s=' + encodeURIComponent('ftp://evil.example')).server, null, 'not a sync server');
  assertEqual(parseHash('#add&s=x').route, { name: 'add' });
  const own = 'https://my-sync.example.workers.dev';
  const a = parentServer(own), b = parentServer();
  const ca = card('أنس'), cb = card('زيد'), cc = card('حمزة'), cd = card('معاذ');
  await a.publish(ca, sampleSnapshot({ name: ca.name, mosque: 'مسجد أ' }));
  await b.publish(cb, sampleSnapshot({ name: cb.name, mosque: 'مسجد ب' }));
  const both = async (url, init) => (url.startsWith(own) ? a.fetch(url, init) : b.fetch(url, init));
  const storage = memoryStorage();
  // mosque A's link: child A is found on A's server
  const sessionA = memoryStorage();
  let p = await portal({ fetch: both, storage, session: sessionA, href: `https://example.org/parent/#s=${encodeURIComponent(own)}` });
  try {
    assertEqual(await p.portal.addCard(encodeStudentQr(ca)), 'added');
    await p.portal.settled();
    assertEqual(p.root.dataset.state, 'snapshot');
    assertEqual(loadChildren(storage)[0].server, own);
    assert(!storage.m.has('fajr-portal:server'), 'never kept for later visits');
    // in the same session, a card published on the default server is found there
    assertEqual(await p.portal.addCard(encodeStudentQr(cb)), 'added');
    assertEqual(loadChildren(storage)[1].server, DEFAULT_SYNC_SERVER);
    // nothing published anywhere: saved with the session's server
    assertEqual(await p.portal.addCard(encodeStudentQr(cc)), 'added');
    assertEqual(loadChildren(storage)[2].server, own);
  } finally { p.done(); }
  // a reload of that tab keeps the session's server
  p = await portal({ fetch: both, storage, session: sessionA });
  try {
    assertEqual(await p.portal.addCard(encodeStudentQr(cd)), 'added');
    assertEqual(loadChildren(storage)[3].server, own, 'nothing anywhere: the session server');
  } finally { p.done(); }
  // a later visit from mosque B's ordinary link (no `s=`), a new session: child B on the default server
  storage.setItem('fajr-portal:children', JSON.stringify(loadChildren(storage).slice(0, 1))); // only child A saved
  const cb2 = card('زيد بن ثابت');
  await b.publish(cb2, sampleSnapshot({ name: cb2.name, mosque: 'مسجد ب' }));
  p = await portal({ fetch: both, storage, session: memoryStorage(), href: `https://example.org/parent/#s=${encodeURIComponent('javascript:alert(1)')}` });
  try {
    assertEqual(await p.portal.addCard(encodeStudentQr(cb2)), 'added');
    await p.portal.settled();
    assertEqual(p.root.dataset.state, 'snapshot', 'B found');
    assertEqual(loadChildren(storage).map((x) => x.server), [own, DEFAULT_SYNC_SERVER]);
    p.portal.go({ name: 'home' });
    await p.portal.settled();
    assertEqual([...p.root.querySelectorAll('.pp-kid-mosque')].map((e) => e.textContent), ['مسجد أ', 'مسجد ب']);
  } finally { p.done(); }
  // a card seen on a mosque's link that the saved children's servers know (no session server): found there
  const ce = card('سعد');
  await a.publish(ce, sampleSnapshot({ name: ce.name, mosque: 'مسجد أ' }));
  p = await portal({ fetch: both, storage, session: memoryStorage() });
  try {
    assertEqual(await p.portal.addCard(encodeStudentQr(ce)), 'added');
    assertEqual(loadChildren(storage)[2].server, own, 'a saved child\'s server');
  } finally { p.done(); }
});

test('portal: a saved child without data looks again on the other servers when opened, and moves to the one that has it', async () => {
  const own = 'https://my-sync.example.workers.dev';
  const a = parentServer(own), b = parentServer();
  const both = async (url, init) => (url.startsWith(own) ? a.fetch(url, init) : b.fetch(url, init));
  const storage = memoryStorage();
  const ca = card('أنس'), cx = card('يحيى');
  await a.publish(ca, sampleSnapshot({ name: ca.name, mosque: 'مسجد أ' }));
  let p = await portal({ fetch: both, storage, session: memoryStorage(), href: `https://example.org/parent/#s=${encodeURIComponent(own)}` });
  try {
    await p.portal.addCard(encodeStudentQr(ca));
    assertEqual(await p.portal.addCard(encodeStudentQr(cx)), 'added');
    await p.portal.settled();
    assertEqual(p.root.dataset.state, 'no-data');
    assertEqual(loadChildren(storage)[1].server, own, 'the session server while nothing is published');
  } finally { p.done(); }
  await b.publish(cx, sampleSnapshot({ name: cx.name, mosque: 'مسجد ب' }));
  const { pid } = await cardParentIds(cx.id, cx.name);
  p = await portal({ fetch: both, storage, session: memoryStorage(), href: `https://example.org/parent/#c=${pid}` });
  try {
    assertEqual(p.root.dataset.state, 'snapshot', 'found on the default server');
    assertEqual(loadChildren(storage)[1].server, DEFAULT_SYNC_SERVER, 'moved');
  } finally { p.done(); }
  // the home screen does the same
  const cy = card('إلياس');
  p = await portal({ fetch: both, storage, session: memoryStorage(), href: `https://example.org/parent/#s=${encodeURIComponent(own)}` });
  try { await p.portal.addCard(encodeStudentQr(cy)); } finally { p.done(); }
  await b.publish(cy, sampleSnapshot({ name: cy.name, mosque: 'مسجد ب' }));
  p = await portal({ fetch: both, storage, session: memoryStorage() });
  try {
    assertEqual([...p.root.querySelectorAll('.pp-kid-mosque')].map((e) => e.textContent), ['مسجد أ', 'مسجد ب', 'مسجد ب']);
    assertEqual(loadChildren(storage)[2].server, DEFAULT_SYNC_SERVER);
  } finally { p.done(); }
});

test('portal: home offline with nothing cached says «تعذّر الاتصال», not «لم تُنشر بيانات بعد»', async () => {
  const c = card();
  const ids = await cardParentIds(c.id, c.name);
  const storage = memoryStorage();
  storage.setItem('fajr-portal:children', JSON.stringify([{ id: c.id, name: c.name, server: DEFAULT_SYNC_SERVER, pid: ids.pid, pkey: ids.pkey, addedAt: 1 }]));
  const srv = parentServer();
  srv.down = true;
  const p = await portal({ fetch: srv.fetch, storage });
  try {
    assertEqual(p.root.querySelector('.pp-kid-mosque').textContent, 'تعذّر الاتصال');
  } finally { p.done(); }
});

test('portal: camera: one live stream at most (a slow start, the page hidden and shown), all stopped on leaving; a burst of frames adds once', async () => {
  const streams = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const slow = async (video, onText) => {
    const s = { stopped: false, onText };
    streams.push(s);
    if (streams.length === 1) await gate; // the first start waits (a permission prompt)
    return { stop: () => { s.stopped = true; }, hasTorch: false, setTorch: async () => {} };
  };
  let hidden = false;
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  const flip = (h) => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); };
  const srv = parentServer();
  const c = card();
  await srv.publish(c, sampleSnapshot({ name: c.name }));
  let gets = 0;
  const counting = async (url, init) => { gets++; return srv.fetch(url, init); };
  const storage = memoryStorage();
  const root = document.createElement('div');
  document.body.append(root);
  const p = createPortal({ root, href: 'https://example.org/parent/#add', storage, fetch: counting, startCamera: slow });
  try {
    await tick(10);
    flip(true); flip(false); // away and back while the first start is pending
    await tick(10);
    assertEqual(streams.length, 1, 'no second start while one is starting');
    release();
    await p.settled();
    assertEqual(streams.filter((s) => !s.stopped).length, 1, 'one live stream');
    // hidden: the stream stops; shown: one new stream
    flip(true);
    assertEqual(streams.filter((s) => !s.stopped).length, 0, 'hidden: stopped');
    flip(false);
    await tick(10);
    assertEqual(streams.filter((s) => !s.stopped).length, 1, 'shown again: one live stream');
    // a burst of frames of the same card: one add, one child render
    const live = streams.find((s) => !s.stopped);
    for (let i = 0; i < 6; i++) live.onText(encodeStudentQr(c));
    await until(() => root.dataset.screen === 'child', 'opened');
    await p.settled();
    assertEqual(loadChildren(storage).length, 1);
    assertEqual(gets, 2, 'one lookup and one child refresh');
    assertEqual(streams.filter((s) => !s.stopped).length, 0, 'all stopped after leaving');
  } finally {
    p.destroy(); root.remove();
    delete document.visibilityState; // back to Document.prototype's
  }
});

test('portal: broken storage never breaks the page (a corrupt list, no storage at all)', async () => {
  const storage = memoryStorage();
  storage.setItem('fajr-portal:children', '{not json');
  let p = await portal({ storage });
  try { assertEqual(p.root.dataset.state, 'empty'); } finally { p.done(); }
  storage.setItem('fajr-portal:children', JSON.stringify([{ id: 'x' }, null, 5]));
  p = await portal({ storage });
  try { assertEqual(p.root.dataset.state, 'empty', 'bad rows ignored'); } finally { p.done(); }
  const srv = parentServer();
  const c = card();
  await srv.publish(c, sampleSnapshot({ name: c.name }));
  p = await portal({ storage: null, fetch: srv.fetch });
  try {
    await p.portal.addCard(encodeStudentQr(c));
    await p.portal.settled();
    assertEqual(p.root.dataset.state, 'snapshot', 'works for the visit');
    p.portal.go({ name: 'home' });
    await p.portal.settled();
    assertEqual(p.root.querySelectorAll('.pp-kid').length, 1);
  } finally { p.done(); }
});

// ---------- 1.10: the confirmation, avatars, the card back ----------

const FULL_LINKS = {
  whatsapp: 'https://chat.whatsapp.com/KXz3Hd7aB1cD2eF3gH4iJ5', telegram: '@masjid_alrahman',
  facebook: 'https://www.facebook.com/masjid.alrahman.alkabir', phone: '0501234567',
};

/** A small JPEG of one colour, as a data URL (a stand-in for the publisher's thumbnail). */
async function photoDataUrl(color = '#c33', px = 96) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d');
  g.fillStyle = color;
  g.fillRect(0, 0, px, px);
  g.fillStyle = '#fff';
  g.beginPath(); g.arc(px / 2, px / 2.4, px / 5, 0, Math.PI * 2); g.fill();
  return c.toDataURL('image/jpeg', 0.7);
}
/** A 256 px JPEG blob, as the app stores a student photo. */
async function photoBlob(color = '#36c') {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = color;
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 40; i++) { g.fillStyle = `hsl(${i * 9} 60% 50%)`; g.fillRect((i * 37) % 256, (i * 53) % 256, 30, 30); }
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
}

test('parent publish: a student photo goes in as a small thumbnail, well under the server limit; only a changed photo re-uploads', async () => {
  try {
    const s = await setup();
    let t = noonToday();
    const { a, b } = await threeStudents(t);
    await repo.updateStudent(a.id, { ...(await repo.getStudent(a.id)), photo: await photoBlob() });
    const opts = { fetch: s.fake.fetch, now: () => t };
    const r1 = await publishParents(opts);
    assertEqual(r1.changed, 3);
    const idsA = await cardParentIds(a.id, a.name);
    const idsB = await cardParentIds(b.id, b.name);
    const rowA = s.fake.parent(idsA.pid);
    const snapA = await decryptSnapshot(idsA.pkey, rowA.data);
    assert(/^data:image\/(webp|jpeg);base64,/.test(snapA.photo), `a thumbnail: ${String(snapA.photo).slice(0, 30)}`);
    assert(snapA.photo.length <= PHOTO_MAX_CHARS, `${snapA.photo.length} chars`);
    const img = new Image();
    img.src = snapA.photo;
    await img.decode();
    assertEqual([img.naturalWidth, img.naturalHeight], [96, 96], 'a 96 px square');
    assert(rowA.data.length < 20000 * 0.8, `encrypted ${rowA.data.length} of the server's 20000`);
    assertEqual('photo' in (await decryptSnapshot(idsB.pkey, s.fake.parent(idsB.pid).data)), false, 'no photo: no field');
    t += PUBLISH_EVERY;
    assertEqual((await publishParents(opts)).changed, 0, 'unchanged');
    await repo.updateStudent(a.id, { ...(await repo.getStudent(a.id)), photo: await photoBlob('#c63') });
    t += PUBLISH_EVERY;
    const r3 = await publishParents(opts);
    assertEqual([r3.changed, puts(s.fake).at(-1).pids], [1, [idsA.pid]], 'only the new photo');
    // a photo that cannot be read: published without one
    const thumb = async () => { throw new Error('decode'); };
    await repo.updateStudent(b.id, { ...(await repo.getStudent(b.id)), photo: new Blob(['x'], { type: 'image/jpeg' }) });
    t += PUBLISH_EVERY;
    await publishParents({ ...opts, thumb });
    assertEqual('photo' in (await decryptSnapshot(idsB.pkey, s.fake.parent(idsB.pid).data)), false);
  } finally { await cleanup(); }
});

test('portal: a new card opens on its confirmation: photo, full name, halaqa, mosque, the month and the last update; «نعم، هذا ابني» opens the page', async () => {
  const srv = parentServer();
  const c = card('عبد الله سالم');
  const snap = { ...sampleSnapshot({ name: c.name }), photo: await photoDataUrl() };
  await srv.publish(c, snap);
  const storage = memoryStorage();
  const p = await portal({ fetch: srv.fetch, storage, startCamera: fakeCamera().start });
  try {
    assertEqual(await p.portal.addCard(encodeStudentQr(c)), 'added');
    await p.portal.settled();
    assertEqual([p.root.dataset.screen, p.root.dataset.state, p.root.dataset.confirm], ['child', 'snapshot', 'pending']);
    assertEqual(p.portal.route(), { name: 'child', pid: (await cardParentIds(c.id, c.name)).pid, fresh: true });
    const box = p.root.querySelector('[data-confirm-card]');
    assertEqual(box.querySelector('.pp-confirm-lead').textContent, TEXT.confirmLead);
    assertEqual(box.querySelector('img.pp-avatar').getAttribute('src'), snap.photo, 'the photo');
    assertEqual(box.querySelector('h1.pp-name').textContent, c.name);
    const fact = (k) => box.querySelector(`[data-fact="${k}"] dd`).textContent;
    assertEqual(fact('halaqa'), 'حلقة النور');
    assertEqual(fact('mosque'), 'مسجد النور');
    const m0 = snap.months[0];
    assertEqual(box.querySelector('[data-fact="month"] dt').textContent, `حضور ${toArabicDigits(m0.title)}`);
    assert(fact('month').startsWith(`${toArabicDigits(m0.present)} من ${toArabicDigits(m0.sessions)}`), fact('month'));
    assertEqual(fact('updated'), timeAgo(snap.at, Date.now()));
    assertEqual(p.root.querySelectorAll('h1').length, 1, 'one heading');
    assert(p.root.querySelector('.pp-cal'), 'the calendar still follows');
    click(p.root, '[data-act="confirm"]');
    await p.portal.settled();
    assertEqual(p.portal.route(), { name: 'child', pid: (await cardParentIds(c.id, c.name)).pid });
    assert(!p.root.querySelector('[data-confirm-card]') && !p.root.dataset.confirm, 'the usual page');
    assertEqual(p.root.querySelector('.pp-child .pp-avatar').getAttribute('src'), snap.photo, 'the header avatar');
    assertEqual(loadChildren(storage).length, 1);
    // an already saved card opens the page directly
    assertEqual(await p.portal.addCard(encodeStudentQr(c)), 'already');
    await p.portal.settled();
    assert(!p.root.querySelector('[data-confirm-card]'), 'no confirmation for a saved child');
  } finally { p.done(); }
});

test('portal: «ليس ابني» removes the new child and goes back to scanning; with no data yet the confirmation still shows the card name', async () => {
  const srv = parentServer();
  const c = card('يوسف خالد');
  const storage = memoryStorage();
  const p = await portal({ fetch: srv.fetch, storage, startCamera: fakeCamera().start });
  try {
    assertEqual(await p.portal.addCard(encodeStudentQr(c)), 'added');
    await p.portal.settled();
    assertEqual([p.root.dataset.screen, p.root.dataset.state], ['child', 'no-data']);
    const box = p.root.querySelector('[data-confirm-card]');
    assertEqual(box.querySelector('.pp-name').textContent, c.name);
    assertEqual(box.querySelector('.pp-avatar').dataset.avatar, 'initials');
    assertEqual(box.querySelector('[data-fact="halaqa"] dd').textContent, TEXT.unknownMosque);
    assertEqual(p.root.querySelector('.pp-state-text').textContent, TEXT.noData);
    click(p.root, '[data-act="not-mine"]');
    await p.portal.settled();
    assertEqual(p.root.dataset.screen, 'add');
    assertEqual(loadChildren(storage).length, 0, 'removed');
  } finally { p.done(); }
});

test('portal: avatars: the photo on the home card and the child header, initials without one (old snapshots too)', async () => {
  const srv = parentServer();
  const withPhoto = card('سعد ناصر');
  const old = card('فهد عمر');
  const snap = { ...sampleSnapshot({ name: withPhoto.name }), photo: await photoDataUrl('#a3c') };
  await srv.publish(withPhoto, snap);
  await srv.publish(old, sampleSnapshot({ name: old.name })); // a 1.9 snapshot: no photo
  const storage = memoryStorage();
  const p = await portal({ fetch: srv.fetch, storage, startCamera: fakeCamera().start });
  try {
    await p.portal.addCard(encodeStudentQr(withPhoto));
    await p.portal.addCard(encodeStudentQr(old));
    p.portal.go({ name: 'home' });
    await p.portal.settled();
    const kids = [...p.root.querySelectorAll('.pp-kid')];
    assertEqual(kids.length, 2);
    assertEqual(kids[0].querySelector('.pp-avatar').getAttribute('src'), snap.photo);
    assertEqual(kids[0].querySelector('.pp-avatar').alt, '', 'decorative: the name is beside it');
    const ini = kids[1].querySelector('.pp-avatar');
    assertEqual([ini.tagName, ini.dataset.avatar, ini.textContent.length > 0], ['SPAN', 'initials', true]);
    kids[1].click();
    await p.portal.settled();
    assertEqual(p.root.querySelector('.pp-child .pp-avatar').dataset.avatar, 'initials');
  } finally { p.done(); }
});

test('portal: a scanned card BACK shows the mosque page with every link as a button; no links shows only the mosque; «مسجدكم» reopens it; the front still adds', async () => {
  const srv = parentServer();
  const storage = memoryStorage();
  const cam = fakeCamera();
  const p = await portal({ fetch: srv.fetch, storage, startCamera: cam.start });
  try {
    const url = mosquePageUrl('https://abdalrahman-alhamod.github.io/fajr-men/', encodeMosquePage('جامع الرحمن', socialEntries(FULL_LINKS, '966')));
    click(p.root, '[data-act="add"]');
    await p.portal.settled();
    cam.feed(url);
    await until(() => p.root.dataset.screen === 'mosque', 'the mosque page');
    assertEqual(p.root.dataset.state, 'links');
    assertEqual(cam.stopped, 1, 'the camera stopped');
    assertEqual(p.root.querySelector('h1.mq-name').textContent, 'جامع الرحمن');
    const links = [...p.root.querySelectorAll('a.mq-link')];
    assertEqual(links.map((a) => a.querySelector('.mq-link-label').textContent), ['مجموعة واتساب', 'تيليجرام', 'فيسبوك', 'تواصل واتساب']);
    assertEqual(links.map((a) => a.getAttribute('href')), socialEntries(FULL_LINKS, '966').map((e) => e.url.replace('://www.', '://')));
    assert(links.every((a) => a.target === '_blank' && a.rel.includes('noopener')), 'open outside the portal');
    assertEqual(p.root.querySelectorAll('svg.qr-code, .back-qr').length, 0, 'no QR images');
    assertEqual(p.root.querySelector('[data-feedback]'), null, 'no error');
    assertEqual(loadChildren(storage).length, 0, 'no child added');
    assertEqual(loadMosques(storage).map((m) => m.name), ['جامع الرحمن'], 'remembered');
    // «رجوع»: home, with «مسجدكم»
    click(p.root, '[data-act="back"]');
    await p.portal.settled();
    assertEqual(p.root.dataset.screen, 'home');
    assertEqual(p.root.querySelector('.pp-mosques-title').textContent, 'مسجدكم');
    click(p.root, '.pp-mosque-btn');
    await p.portal.settled();
    assertEqual([p.root.dataset.screen, p.root.dataset.state], ['mosque', 'links']);
    // a back with no links: the mosque only
    p.portal.go({ name: 'add' });
    await p.portal.settled();
    assertEqual(await p.portal.addCard(mosquePageUrl('http://127.0.0.1:8765/', encodeMosquePage('مسجد النور', []))), 'mosque');
    await p.portal.settled();
    assertEqual(p.root.dataset.state, 'info');
    assertEqual(p.root.querySelector('h1.mq-name').textContent, 'مسجد النور');
    assertEqual(p.root.querySelectorAll('a.mq-link').length, 0);
    assert(p.root.querySelector('[data-mosque-empty]').textContent.includes('رجال الفجر'));
    assertEqual(loadMosques(storage).map((m) => m.name), ['مسجد النور', 'جامع الرحمن'], 'newest first');
    // another QR still says it is not a card; the front still adds the child
    p.portal.go({ name: 'add' });
    await p.portal.settled();
    cam.feed('https://example.org/somewhere');
    await until(() => p.root.querySelector('[data-feedback]')?.textContent === TEXT.notCard, 'not a card');
    const c = card('حمزة علي');
    await srv.publish(c, sampleSnapshot({ name: c.name }));
    cam.feed(encodeStudentQr(c));
    await until(() => p.root.dataset.screen === 'child' && p.root.querySelector('[data-confirm-card]'), 'the front adds');
    assertEqual(loadChildren(storage).map((x) => x.name), [c.name]);
  } finally { p.done(); }
});

test('portal: a card back carrying the mosque secret shows the mosque logo from the default server (or the fragment\'s); none keeps the app icon', async () => {
  const srv = parentServer();
  const secret = await mosqueSecret(crypto.getRandomValues(new Uint8Array(32)));
  const mq = await mosqueIds(secret);
  const c = document.createElement('canvas');
  c.width = 16; c.height = 16;
  c.getContext('2d').fillRect(0, 0, 16, 16);
  const logo = c.toDataURL('image/png');
  const data = await encryptSnapshot(mq.pkey, { v: 1, logo, at: 1 });
  const fetch = async (url) => (String(url).endsWith(`/v1/parent/${mq.pid}`) && String(url).startsWith(DEFAULT_SYNC_SERVER)
    ? answer(200, { data, updatedAt: 1 }) : srv.fetch(url));
  const storage = memoryStorage();
  const p = await portal({ fetch, storage });
  try {
    const url = mosquePageUrl('https://abdalrahman-alhamod.github.io/fajr-men/', encodeMosquePage('جامع الرحمن', [], { secret }));
    assertEqual(await p.portal.addCard(url), 'mosque');
    await p.portal.settled();
    assertEqual(p.root.dataset.screen, 'mosque');
    await until(() => p.root.querySelector('.mq-head')?.dataset.logo === 'mosque', 'the mosque logo');
    const img = p.root.querySelector('[data-mosque-logo] img');
    assertEqual([img.getAttribute('src'), img.alt], [logo, 'شعار جامع الرحمن']);
    assertEqual(p.root.querySelector('[data-feedback]'), null, 'no error');
    assertEqual(decodeMosquePage(loadMosques(storage)[0].frag).secret, secret, '«مسجدكم» keeps the secret');
    // the fragment's own server: asked there (the fake has nothing): the app icon stays, quietly
    p.portal.go({ name: 'add' });
    await p.portal.settled();
    const own = mosquePageUrl('https://abdalrahman-alhamod.github.io/fajr-men/', encodeMosquePage('جامع الرحمن', [], { secret, server: 'https://my-sync.example.org' }));
    assertEqual(await p.portal.addCard(own), 'mosque');
    await p.portal.settled();
    await until(() => p.root.querySelector('.mq-head')?.dataset.logo === 'app', 'the app icon kept');
    assert(srv.asked.includes(`https://my-sync.example.org/v1/parent/${mq.pid}`), 'asked the fragment server');
    assert(p.root.querySelector('img.mq-logo'), 'the app icon');
  } finally { p.done(); }
});

test('portal: parseHash reads «&new» and «m=»', () => {
  assertEqual(parseHash('#c=AAAAAAAAAAAAAAAAAAAAAA&new').route, { name: 'child', pid: 'AAAAAAAAAAAAAAAAAAAAAA', fresh: true });
  assertEqual(parseHash('#m=AWFi').route, { name: 'mosque', frag: 'AWFi' });
  assertEqual(parseHash('#m=a b').route, { name: 'home' });
});

// ---------- the real page ----------

const PORTAL_KEYS = ['fajr-portal:children', 'fajr-portal:server', 'fajr-portal:mosques'];
async function frameAt(src, width = 390, height = 800) {
  const frame = document.createElement('iframe');
  frame.style.cssText = `width:${width}px;height:${height}px;border:0`;
  frame.src = src;
  document.body.append(frame);
  await new Promise((r) => frame.addEventListener('load', r, { once: true }));
  return frame;
}
const waitIn = async (frame, fn, msg, ms = 6000) => until(() => { try { return fn(frame.contentDocument); } catch (_) { return false; } }, msg, ms);

/** Every element's box against the frame's viewport (not only the document width). A classic scrollbar (the runner's
 * headless frame; phones overlay theirs) takes its width on the left in RTL: the viewport is the html element's box. */
function overflowing(frame) {
  const doc = frame.contentDocument;
  const vw = doc.documentElement.clientWidth;
  const left = doc.documentElement.getBoundingClientRect().left;
  const bad = [];
  if (doc.documentElement.scrollWidth > vw + 1) bad.push(`document ${doc.documentElement.scrollWidth} > ${vw}`);
  for (const el of doc.querySelectorAll('body *')) {
    if (el.closest('.sr-only') || el.closest('[hidden]')) continue;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    if (r.left < left - 1 || r.right > left + vw + 1) bad.push(`${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className).split(' ').join('.')} [${Math.round(r.left)}, ${Math.round(r.right)}]`);
  }
  return bad;
}

/** Visible interactive controls smaller than 44 × 44 px. */
function smallTargets(frame) {
  const doc = frame.contentDocument;
  return [...doc.querySelectorAll('button, a[href], [role="tab"]')].filter((el) => !el.closest('[hidden]') && el.getClientRects().length)
    .map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.width < 44 - 0.5 || r.height < 44 - 0.5)
    .map(({ el, r }) => `${el.className || el.tagName} ${Math.round(r.width)}×${Math.round(r.height)}`);
}

test('portal page: parent/ adds a card from a photo, shows the served snapshot and loads only its own modules', async () => {
  const c = card('محمد عبد الله');
  const snap = sampleSnapshot({ name: c.name });
  const ids = await cardParentIds(c.id, c.name);
  await fetch(`/__parent/v1/parent/${ids.pid}`, { method: 'PUT', body: JSON.stringify({ data: await encryptSnapshot(ids.pkey, snap), updatedAt: snap.at }) });
  for (const k of PORTAL_KEYS) localStorage.removeItem(k);
  const frame = await frameAt(`/parent/#s=${encodeURIComponent(`${location.origin}/__parent`)}`);
  try {
    await waitIn(frame, (d) => d.getElementById('app').dataset.state === 'empty', 'the empty home');
    const doc = frame.contentDocument;
    assertEqual([doc.documentElement.lang, doc.documentElement.dir], ['ar', 'rtl']);
    assert(['light', 'dark'].includes(doc.documentElement.dataset.theme), 'a theme');
    assertEqual(frame.contentWindow.location.hash, '', '`s=` dropped from the address once remembered');
    assertEqual(sessionStorage.getItem('fajr-portal:server'), `${location.origin}/__parent`, 'kept for this session');
    assertEqual(localStorage.getItem('fajr-portal:server'), null, 'not for later visits');
    doc.querySelector('[data-act="add"]').click();
    await waitIn(frame, (d) => d.getElementById('app').dataset.screen === 'add' && d.querySelector('[data-photo-input]'), 'the add screen');
    assertEqual(frame.contentWindow.location.hash, '#add');
    pickFile(frame.contentDocument.querySelector('[data-photo-input]'), await cardPhoto(encodeStudentQr(c)));
    await waitIn(frame, (d) => d.querySelector('.pp-name')?.textContent === c.name && d.getElementById('app').dataset.state === 'snapshot', 'the child', 10000);
    assertEqual(frame.contentWindow.location.hash, `#c=${ids.pid}&new`, 'the confirmation first');
    frame.contentDocument.querySelector('[data-act="confirm"]').click();
    await waitIn(frame, (d) => !d.querySelector('[data-confirm-card]') && d.getElementById('app').dataset.state === 'snapshot', 'confirmed');
    assertEqual(frame.contentWindow.location.hash, `#c=${ids.pid}`);
    assert(frame.contentDocument.querySelector('.pp-honor-row.is-child'), 'highlight');
    const loaded = frame.contentWindow.performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname);
    for (const want of ['/js/parent/main.js', '/js/parent/view.js', '/js/parent/camera.js', '/vendor/jsQR.js', '/js/mosque/view.js']) assert(loaded.includes(want), `loads ${want}`);
    for (const bad of ['/js/core/social.js', '/js/core/whatsapp.js']) assert(!loaded.some((u) => u.endsWith(bad)), `must not load ${bad}`);
    for (const bad of ['/js/app.js', '/js/data/', '/js/router.js', '/js/ui/', '/js/views/', 'xlsx', '/vendor/qrcode.js']) {
      assert(!loaded.some((u) => u.includes(bad)), `must not load ${bad}`);
    }
    // home (the phone's back button is checked on a top-level page: tests/offline-check.mjs)
    frame.contentWindow.location.hash = '';
    await waitIn(frame, (d) => d.getElementById('app').dataset.state === 'list' && d.querySelector('.pp-kid'), 'home with the child');
  } finally {
    frame.remove();
    for (const k of PORTAL_KEYS) { localStorage.removeItem(k); sessionStorage.removeItem(k); }
    localStorage.removeItem(`fajr-parent:${ids.pid}`);
  }
});

test('portal page: parent.html redirects to parent/ keeping the query and the hash', async () => {
  for (const k of PORTAL_KEYS) localStorage.removeItem(k);
  const frame = document.createElement('iframe');
  frame.style.cssText = 'width:390px;height:600px;border:0';
  frame.src = '/parent.html?from=card#add';
  document.body.append(frame);
  try {
    await waitIn(frame, (d) => frame.contentWindow.location.pathname === '/parent/' && d.getElementById('app')?.dataset.screen === 'add', 'redirected');
    assertEqual(frame.contentWindow.location.search, '?from=card');
    assertEqual(frame.contentWindow.location.hash, '#add');
  } finally { frame.remove(); }
});

test('portal page: no element wider than the viewport and 44 px targets at 320, 360, 390 and 1280, light and dark (empty, home, add, child, confirm, added, mosque)', async () => {
  const long = card('عبد الرحمن بن عبد الله بن محمد آل عبد اللطيف الحسيني');
  const plain = card('أحمد');
  const snap = { ...sampleSnapshot({ name: long.name, mosque: 'جامع الإمام عبد الرحمن بن ناصر السعدي الكبير' }), photo: await photoDataUrl('#2a6') };
  const fullFrag = encodeMosquePage('جامع الإمام عبد الرحمن بن ناصر السعدي الكبير بحي النخيل', socialEntries(FULL_LINKS, '966'));
  const infoFrag = encodeMosquePage('مسجد النور', []);
  const ids = await cardParentIds(long.id, long.name);
  const ids2 = await cardParentIds(plain.id, plain.name);
  const server = `${location.origin}/__parent`;
  await fetch(`/__parent/v1/parent/${ids.pid}`, { method: 'PUT', body: JSON.stringify({ data: await encryptSnapshot(ids.pkey, snap), updatedAt: snap.at }) });
  const kids = [
    { id: long.id, name: long.name, server, pid: ids.pid, pkey: ids.pkey, addedAt: 1 },
    { id: plain.id, name: plain.name, server, pid: ids2.pid, pkey: ids2.pkey, addedAt: 2 },
  ];
  const problems = [];
  try {
    for (const width of [320, 360, 390, 1280]) {
      for (const theme of ['light', 'dark']) {
        for (const [screen, hash, ready] of [
          ['empty', '', (d) => d.getElementById('app').dataset.state === 'empty'],
          ['home', '', (d) => d.getElementById('app').dataset.state === 'list' && d.querySelector('.pp-kid-month')],
          ['add', '#add', (d) => d.querySelector('[data-camera-error], .scan-stage.is-live')],
          ['child', `#c=${ids.pid}`, (d) => d.getElementById('app').dataset.state === 'snapshot'],
          ['no-data', `#c=${ids2.pid}`, (d) => d.getElementById('app').dataset.state === 'no-data'],
          ['confirm', `#c=${ids.pid}`, (d) => d.getElementById('app').dataset.state === 'snapshot'],
          ['added', `#c=${ids.pid}&new`, (d) => d.getElementById('app').dataset.state === 'snapshot' && d.querySelector('[data-confirm-card] img.pp-avatar')],
          ['added-no-data', `#c=${ids2.pid}&new`, (d) => d.getElementById('app').dataset.state === 'no-data' && d.querySelector('[data-confirm-card]')],
          ['mosque', `#m=${fullFrag}`, (d) => d.getElementById('app').dataset.state === 'links'],
          ['mosque-info', `#m=${infoFrag}`, (d) => d.getElementById('app').dataset.state === 'info'],
          ['home-mosques', '', (d) => d.getElementById('app').dataset.state === 'list' && d.querySelector('.pp-mosque-btn') && d.querySelector('.pp-kid img.pp-avatar')],
        ]) {
          if (screen === 'empty') localStorage.removeItem('fajr-portal:children');
          else localStorage.setItem('fajr-portal:children', JSON.stringify(kids));
          if (screen === 'home-mosques') localStorage.setItem('fajr-portal:mosques', JSON.stringify([{ name: 'جامع الإمام عبد الرحمن بن ناصر السعدي الكبير بحي النخيل', frag: fullFrag }, { name: 'مسجد النور', frag: infoFrag }]));
          else localStorage.removeItem('fajr-portal:mosques');
          const frame = await frameAt(`/parent/${hash}`, width, 800);
          try {
            await waitIn(frame, ready, `${width} ${screen}`, 8000);
            frame.contentDocument.documentElement.dataset.theme = theme;
            if (screen === 'confirm') {
              frame.contentDocument.querySelector('[data-act="remove"]').click();
              await Promise.all(frame.contentDocument.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {})));
            }
            await tick(30);
            const where = `${width} ${theme} ${screen}`;
            for (const b of overflowing(frame).slice(0, 4)) problems.push(`${where}: overflow ${b}`);
            for (const s of smallTargets(frame).slice(0, 4)) problems.push(`${where}: small target ${s}`);
          } finally { frame.remove(); }
        }
      }
    }
  } finally {
    for (const k of PORTAL_KEYS) { localStorage.removeItem(k); sessionStorage.removeItem(k); }
    localStorage.removeItem(`fajr-parent:${ids.pid}`);
  }
  assertEqual(problems, [], 'layout');
});
