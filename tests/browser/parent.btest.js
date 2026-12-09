// The parent page: the publisher (js/data/parent-publish.js) against the in-memory mailbox, and the page itself
// (js/parent/main.js, rendered into the runner with injected fetch/storage, and the real parent.html in an iframe
// against tests/serve.py's /__parent route).
import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import * as sync from '../../js/data/sync.js';
import { publishParents, publishIdle, PUBLISH_EVERY } from '../../js/data/parent-publish.js';
import { createFakeServer } from './fake-sync.js';
import { parentIds, decryptSnapshot, encryptSnapshot, buildSnapshot, parentUrl, snapshotHash, snapshotTag } from '../../js/core/parent.js';
import { todayYmd, addDays, monthOf, monthRange, shiftMonth } from '../../js/core/dates.js';
import { toArabicDigits, timeAgo } from '../../js/core/format.js';
import { b64urlEncode } from '../../js/core/sync-crypto.js';
import { DEFAULT_SYNC_SERVER } from '../../js/core/sync-code.js';
import { boot, TEXT } from '../../js/parent/main.js';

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
    assertEqual(puts(s.fake).length, 1, 'one PUT');
    const ids = {};
    for (const st of [a, b, c, gone]) ids[st.id] = await parentIds(s.dataKey, st.id);
    assertEqual(puts(s.fake)[0].pids.sort(), [ids[a.id].pid, ids[b.id].pid, ids[c.id].pid].sort(), 'the live students only');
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
    assertEqual(puts(s.fake).length, 1, 'no request for an unchanged run');

    await repo.markPresent(c.id, day, 'manual');
    t += PUBLISH_EVERY;
    const r3 = await publishParents(opts);
    assertEqual([r3.uploaded, r3.changed], [1, 1], 'after the scan');
    assertEqual(puts(s.fake)[1].pids, [ids[c.id].pid], 'only the changed student');
    const book = await repo.getParentPublish();
    assertEqual(Object.keys(book.hashes).length, 3, 'one hash per live student');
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
    assertEqual(puts(s.fake).length, 1, 'nothing sent within 30 minutes');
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
    const other = await parentIds(s.dataKey, students[0].id);
    s.fake.putParentRaw(other.pid, { group: 'another', data: 'x', updatedAt: 1 });
    s.fake.inject((call) => (call.method === 'PUT' && call.path === '/v1/parent' && call.n === 2 ? 'network' : undefined));
    const opts = { fetch: s.fake.fetch, now: () => t };
    const r1 = await publishParents(opts);
    assertEqual([r1.uploaded, r1.changed], [100, 103], 'the first chunk went, the second failed');
    assertEqual(puts(s.fake).map((c) => c.pids.length), [100, 3]);
    s.fake.inject(null);
    t += PUBLISH_EVERY;
    const r2 = await publishParents(opts);
    assertEqual([r2.uploaded, r2.changed], [3, 3], 'only the unsent ones');
    assertEqual(s.fake.parent(other.pid).group, 'another', 'the other group keeps its row');
    t += PUBLISH_EVERY;
    assertEqual((await publishParents(opts)).changed, 0, 'the refused pid is not retried');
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
    assertEqual(puts(s.fake).length, 1, 'the scanner sent nothing');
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
    assertEqual(s.fake.parentWrites(), 3);
    // The second supervisor: the same group key and data, its own device and bookkeeping, a later clock.
    const second = s.fake.addDevice(s.group, 'member');
    await repo.setSyncState({ deviceId: second.deviceId, token: second.token, role: 'member' });
    await repo.setParentPublish({ group: s.group, at: 0, hashes: {} }); // its own, empty bookkeeping
    const r2 = await publishParents({ fetch: s.fake.fetch, now: () => t + 60_000 });
    assertEqual([r2.uploaded, r2.changed], [3, 3], 'sent, and counted as done');
    assertEqual(puts(s.fake).length, 2, 'it did send');
    assertEqual(s.fake.parentWrites(), 3, 'but nothing was written');
    await repo.markPresent(c.id, day, 'manual');
    const r3 = await publishParents({ fetch: s.fake.fetch, now: () => t + PUBLISH_EVERY + 60_000 });
    assertEqual([r3.uploaded, r3.changed], [1, 1]);
    assertEqual(s.fake.parentWrites(), 4, 'one write for the changed child');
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
    assertEqual(puts(s.fake).length, 1, 'published after the run');
    assertEqual(puts(s.fake)[0].caps, 'roles', 'an authenticated call through sync-api');
  } finally { await cleanup(); }
});

// ---------- the page ----------

const PID = b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
const newKey = () => b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** A snapshot of a child plus 11 classmates: the child first on the board, or (`out`) absent and 12th. */
function sampleSnapshot({ out = false, at = Date.now() } = {}) {
  const today = todayYmd(new Date(at));
  const range = monthRange(monthOf(today, 'hijri', 0), 0);
  const reg = addDays(range.start, -40);
  const students = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, name: `طالب ${i + 1}`, halaqa: '', registeredOn: reg, deleted: false }));
  const child = { ...students[0], name: 'أحمد محمد علي', halaqa: 'حلقة النور' };
  students[0] = child;
  const records = [];
  const add = (sid, d) => records.push({ id: `${sid}_${d}`, studentId: sid, date: d, time: '', method: 'scan', deleted: false, createdAt: 1, updatedAt: 1, deviceId: 'x' });
  // Two session days this month (when possible) and one last month.
  const days = [range.start, today].filter((d, i, a) => a.indexOf(d) === i);
  for (let i = 1; i < 12; i++) add(`s${i}`, days[0]);
  if (!out) for (const d of days) add('s0', d);
  add('s1', addDays(range.start, -2));
  return buildSnapshot({ student: child, students, records, settings: { mosqueName: 'مسجد النور', primaryCalendar: 'hijri', hijriOffset: 0 }, today, now: at });
}

async function page(opts) {
  const root = document.createElement('div');
  document.body.append(root);
  const state = await boot({ root, ...opts });
  return { root, state, done: () => root.remove() };
}

test('parent page: renders the name, both months, the calendar and the honor board with the child highlighted', async () => {
  const pkey = newKey();
  const snap = sampleSnapshot();
  const data = await encryptSnapshot(pkey, snap);
  const asked = [];
  const p = await page({
    href: `https://example.org/app/parent.html#${PID}.${pkey}`, storage: memoryStorage(),
    fetch: async (url) => { asked.push(url); return answer(200, { data, updatedAt: snap.at }); },
  });
  try {
    assertEqual(p.state, 'snapshot');
    assertEqual(asked, [`${DEFAULT_SYNC_SERVER}/v1/parent/${PID}`], 'the default server, no auth');
    assertEqual(p.root.querySelector('h1').textContent, 'أحمد محمد علي');
    assert(p.root.textContent.includes('حلقة النور'));
    assert(p.root.querySelector('.pp-mosque').textContent.includes('مسجد النور — رجال الفجر'));
    const tabs = [...p.root.querySelectorAll('[role=tab]')];
    assertEqual(tabs.map((t) => t.textContent), snap.months.map((m) => toArabicDigits(m.title)), 'current and previous month');
    assertEqual(tabs.map((t) => t.getAttribute('aria-selected')), ['true', 'false']);
    const cells = () => [...p.root.querySelectorAll('.pp-cal .cal-day')];
    assertEqual(cells().length, snap.months[0].days.length, 'one cell per day');
    const present = snap.months[0].days.filter((x) => x.s === 'p').length;
    assertEqual(p.root.querySelectorAll('.pp-cal .cal-day.is-present').length, present);
    assertEqual(p.root.querySelector('.pp-cal .cal-day.is-present .pp-mark svg').dataset.mark, '✓', '✓ on a present day');
    const m0 = snap.months[0];
    assert(p.root.querySelector('.pp-summary').textContent.startsWith(`حضور ${toArabicDigits(m0.title)}: ${toArabicDigits(m0.present)} من ${toArabicDigits(m0.sessions)} `), 'the summary line');
    // Keyboard: in RTL ArrowLeft goes to the next tab.
    tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    assertEqual(tabs.map((t) => t.getAttribute('aria-selected')), ['false', 'true'], 'arrow key moves the tab');
    assertEqual(document.activeElement, tabs[1], 'focus follows');
    assertEqual(cells().length, snap.months[1].days.length, 'the previous month');
    tabs[0].click();
    assertEqual(cells().length, snap.months[0].days.length);
    const mine = p.root.querySelector('.pp-honor-row.is-child');
    assert(mine && mine.textContent.includes('أحمد محمد علي'), 'the child highlighted');
    assertEqual(mine.getAttribute('aria-current'), 'true');
    assert(!p.root.querySelector('.pp-rank'), 'no separate rank when listed');
    assert(p.root.querySelector('.pp-updated').textContent.startsWith('آخر تحديث: '));
  } finally { p.done(); }
});

test('parent page: a child off the board gets «ترتيب ابنك: N»', async () => {
  const pkey = newKey();
  const snap = sampleSnapshot({ out: true });
  const data = await encryptSnapshot(pkey, snap);
  const p = await page({ href: `https://example.org/parent.html#${PID}.${pkey}`, storage: memoryStorage(), fetch: async () => answer(200, { data, updatedAt: snap.at }) });
  try {
    assert(!p.root.querySelector('.is-child'), 'not highlighted');
    assertEqual(p.root.querySelector('.pp-rank').textContent, `ترتيب ابنك: ${toArabicDigits(snap.honor.rank)}`);
  } finally { p.done(); }
});

test('parent page: no data yet, invalid links and a wrong key', async () => {
  assertEqual(TEXT.noData, 'لم تُنشر بيانات بعد — يظهر الحضور بعد أول مزامنة للمشرفين');
  assertEqual(TEXT.invalid, 'الرابط غير صالح أو انتهت صلاحيته');
  const pkey = newKey();
  let p = await page({ href: `https://example.org/parent.html#${PID}.${pkey}`, storage: memoryStorage(), fetch: async () => answer(404, { error: 'not_found' }) });
  try {
    assertEqual(p.state, 'no-data');
    assertEqual(p.root.querySelector('h1').textContent, TEXT.noData);
  } finally { p.done(); }

  let asked = 0;
  for (const href of ['https://example.org/parent.html', 'https://example.org/parent.html#abc.def', `https://example.org/parent.html#${PID}.${pkey}&s=${encodeURIComponent('ftp://evil.example')}`]) {
    p = await page({ href, storage: memoryStorage(), fetch: async () => { asked++; return answer(404, {}); } });
    try {
      assertEqual(p.state, 'invalid', href);
      assertEqual(p.root.querySelector('h1').textContent, TEXT.invalid);
    } finally { p.done(); }
  }
  assertEqual(asked, 0, 'a bad link asks nothing');

  const data = await encryptSnapshot(newKey(), sampleSnapshot());
  p = await page({ href: `https://example.org/parent.html#${PID}.${pkey}`, storage: memoryStorage(), fetch: async () => answer(200, { data, updatedAt: 1 }) });
  try { assertEqual(p.state, 'invalid', 'wrong key'); } finally { p.done(); }

  const url = [];
  const server = 'https://my-sync.example.workers.dev';
  p = await page({ href: parentUrl('https://example.org/x', PID, pkey, server), storage: memoryStorage(), fetch: async (u) => { url.push(u); return answer(404, {}); } });
  try { assertEqual(url, [`${server}/v1/parent/${PID}`], 'the server from the link'); } finally { p.done(); }
});

test('parent page: offline shows the cached snapshot with its age; nothing cached offers a retry', async () => {
  const pkey = newKey();
  const at = Date.now() - 3 * 3600_000;
  const snap = sampleSnapshot({ at });
  const data = await encryptSnapshot(pkey, snap);
  const storage = memoryStorage();
  const href = `https://example.org/parent.html#${PID}.${pkey}`;
  let p = await page({ href, storage, fetch: async () => answer(200, { data, updatedAt: at }) });
  p.done();
  assert([...storage.m.values()].every((v) => !v.includes('أحمد')), 'the cache keeps only ciphertext');

  for (const fetch of [async () => { throw new TypeError('Failed to fetch'); }, async () => answer(429, { error: 'rate_limited' }), async () => answer(500, {})]) {
    p = await page({ href, storage, fetch, now: () => at + 3 * 3600_000 + 60_000 });
    try {
      assertEqual(p.state, 'cached');
      assertEqual(p.root.querySelector('h1').textContent, 'أحمد محمد علي');
      assertEqual(p.root.querySelector('.pp-updated').textContent, `آخر تحديث: ${timeAgo(at, at + 3 * 3600_000 + 60_000)}`);
      assert(p.root.querySelector('.pp-updated').textContent.includes('قبل ٣ ساعات'));
    } finally { p.done(); }
  }

  p = await page({ href, storage, fetch: () => new Promise(() => {}), timeout: 30 });
  try { assertEqual(p.state, 'cached', 'a request that never answers times out'); } finally { p.done(); }

  // A 404 for a snapshot this phone had seen: the group is gone.
  p = await page({ href, storage, fetch: async () => answer(404, { error: 'not_found' }) });
  try {
    assertEqual(p.state, 'invalid');
    assertEqual(storage.m.size, 0, 'cache dropped');
  } finally { p.done(); }

  let calls = 0;
  p = await page({ href, storage: memoryStorage(), fetch: async () => { calls++; if (calls === 1) throw new TypeError('offline'); return answer(200, { data, updatedAt: at }); } });
  try {
    assertEqual(p.state, 'offline');
    assertEqual(p.root.querySelector('h1').textContent, TEXT.offline);
    const retry = p.root.querySelector('button');
    assert(retry, 'a retry button');
    retry.click();
    for (let i = 0; i < 50 && !p.root.querySelector('.pp-name'); i++) await new Promise((r) => setTimeout(r, 10));
    assertEqual(p.root.querySelector('.pp-name')?.textContent, 'أحمد محمد علي', 'the retry shows the snapshot');
  } finally { p.done(); }
});

test('parent page: a newer boot (hashchange) wins over a slower earlier one on the same root', async () => {
  const keyA = newKey(), keyB = newKey();
  const pidB = b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
  const snapA = sampleSnapshot();
  const snapB = { ...sampleSnapshot(), name: 'بلال سعيد' };
  const dataA = await encryptSnapshot(keyA, snapA), dataB = await encryptSnapshot(keyB, snapB);
  let release;
  const held = new Promise((r) => { release = r; });
  const root = document.createElement('div');
  document.body.append(root);
  try {
    const first = boot({ root, href: `https://example.org/parent.html#${PID}.${keyA}`, storage: memoryStorage(),
      fetch: async () => { await held; return answer(200, { data: dataA, updatedAt: 1 }); } });
    await new Promise((r) => setTimeout(r, 0));
    const second = await boot({ root, href: `https://example.org/parent.html#${pidB}.${keyB}`, storage: memoryStorage(),
      fetch: async () => answer(200, { data: dataB, updatedAt: 1 }) });
    assertEqual(second, 'snapshot');
    release();
    assertEqual(await first, 'stale', 'the earlier load knows it is stale');
    assertEqual(root.querySelector('.pp-name').textContent, 'بلال سعيد', 'the newer link stays on screen');
    // A stale offline answer does not replace it either.
    const third = boot({ root, href: `https://example.org/parent.html#${PID}.${keyA}`, storage: memoryStorage(),
      fetch: () => new Promise(() => {}), timeout: 40 });
    const fourth = await boot({ root, href: `https://example.org/parent.html#${pidB}.${keyB}`, storage: memoryStorage(),
      fetch: async () => answer(200, { data: dataB, updatedAt: 1 }) });
    assertEqual([fourth, await third], ['snapshot', 'stale']);
    assertEqual(root.querySelector('.pp-name')?.textContent, 'بلال سعيد', 'no retry screen over it');
  } finally { root.remove(); }
});

test('parent page: the real parent.html loads only its own modules and renders a served snapshot', async () => {
  const pkey = newKey();
  const pid = b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
  const snap = sampleSnapshot();
  const data = await encryptSnapshot(pkey, snap);
  await fetch(`/__parent/v1/parent/${pid}`, { method: 'PUT', body: JSON.stringify({ data, updatedAt: snap.at }) });
  const frame = document.createElement('iframe');
  frame.style.cssText = 'width:390px;height:800px;border:0';
  frame.src = parentUrl(location.origin, pid, pkey, `${location.origin}/__parent`);
  document.body.append(frame);
  try {
    let name = null;
    for (let i = 0; i < 300 && !name; i++) {
      await new Promise((r) => setTimeout(r, 20));
      name = frame.contentDocument?.querySelector('.pp-name');
    }
    assert(name, 'rendered');
    assertEqual(name.textContent, 'أحمد محمد علي');
    const doc = frame.contentDocument;
    assertEqual([doc.documentElement.lang, doc.documentElement.dir], ['ar', 'rtl']);
    assert(['light', 'dark'].includes(doc.documentElement.dataset.theme), 'a theme');
    assert(doc.querySelector('.pp-honor-row.is-child'), 'highlight');
    const loaded = frame.contentWindow.performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname);
    assert(loaded.some((u) => u.endsWith('/js/parent/main.js')), 'main.js loaded');
    for (const bad of ['/js/app.js', '/js/data/', '/js/router.js', '/js/ui/', '/js/views/']) {
      assert(!loaded.some((u) => u.includes(bad)), `must not load ${bad}`);
    }
    try { frame.contentWindow.localStorage.removeItem(`fajr-parent:${pid}`); } catch { /* none */ }
  } finally { frame.remove(); }
});
