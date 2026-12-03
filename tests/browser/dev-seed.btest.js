import { test, assert, assertEqual } from './harness.js';
import * as repo from '../../js/data/repo.js';
import { seedDemoData } from '../../js/dev-seed.js';
import { todayYmd } from '../../js/core/dates.js';

// The demo seed must never stamp attendance in the future: records with createdAt > now (e.g. 05:xx when seeding
// before 05:40) would survive a reset followed by a merge of an older backup.
test('dev-seed: seeding at 03:00 writes no record created/timed after "now"', async () => {
  const name = 'test-' + crypto.randomUUID();
  await repo.initRepo(name);
  try {
    const n0 = new Date();
    const now = new Date(n0.getFullYear(), n0.getMonth(), n0.getDate(), 3, 0, 0);
    assertEqual(await seedDemoData(now), 25);
    const recs = await repo.listAttendance();
    const today = todayYmd(now);
    assert(recs.length > 100, `records ${recs.length}`);
    const future = recs.filter((r) => r.createdAt > now.getTime() || r.updatedAt > now.getTime());
    assertEqual(future.length, 0, `${future.length} records stamped after now`);
    const todays = recs.filter((r) => r.date === today);
    assert(todays.length > 0, 'today has attendance');
    assert(todays.every((r) => r.time <= '03:00'), `today times ${todays.map((r) => r.time).join(',')}`);
  } finally {
    repo.closeRepo();
    await new Promise((res) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
  }
});
