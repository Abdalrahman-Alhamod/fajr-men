import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canonical, pickNewer, joinAttendance, joinStudent, joinSetting, joinPhoto, joinReset, joinDay,
  nextStamp, observeStamp, resetDrops, STUB_STAMP,
} from '../js/core/sync-join.js';
import { todayYmd, addDays } from '../js/core/dates.js';

// ---------- seeded generators ----------

function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261207);
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
// Few distinct stamps, with neighbours (n, n+1): ties and collisions with a bumped max+1 are common.
const STAMPS = [100, 101, 102, 200, 201, 300];

const genAttendance = (studentId = 's1') => ({
  id: `${studentId}_2026-02-01`, studentId, date: '2026-02-01',
  time: pick(['', '05:00', '05:10', '05:12', '05:30']),
  method: pick(['scan', 'manual']), deviceId: pick(['d1', 'd2', 'd3']),
  createdAt: pick([50, 60, 70]), updatedAt: pick(STAMPS), deleted: rnd() < 0.3,
});
const genStudent = () => {
  const s = {
    id: 'S1', name: pick(['أحمد', 'محمد']), parentPhone: pick(['', '0991']), birthDate: '', halaqa: pick(['', 'أ']),
    registeredOn: pick(['', '2026-01-01', '2026-02-01', '2026-03-01']), photoRev: pick([0, 1, 2]),
    createdAt: 10, updatedAt: pick(STAMPS), deleted: rnd() < 0.3, deviceId: pick(['d1', 'd2']),
  };
  if (!s.deleted && rnd() < 0.3) s.fromCard = true; // made by a card scan on a phone that did not have the student
  const aliases = ['A1', 'B2', 'C3'].filter(() => rnd() < 0.4);
  if (aliases.length || rnd() < 0.5) s.aliases = aliases;
  if (s.deleted && rnd() < 0.5) s.mergedInto = pick(['S7', 'S8']);
  return s;
};
const genSetting = () => ({ key: 'mosqueName', value: pick(['أ', 'ب', 'ج']), updatedAt: pick(STAMPS) });
const genPhoto = () => ({ id: 'S1', photoAt: pick([1, 2, 3]), dataUrl: pick([null, 'data:a', 'data:b']) });
const genReset = () => pick([null, 100, 200, 300]);
const genDay = () => {
  const entries = {};
  for (const sid of ['s1', 's2', 's3']) if (rnd() < 0.7) entries[sid] = genAttendance(sid);
  return { date: '2026-02-01', entries };
};

const KINDS = [
  { name: 'joinAttendance', join: joinAttendance, gen: () => genAttendance(), assoc: false },
  { name: 'joinStudent', join: joinStudent, gen: genStudent, assoc: false },
  { name: 'joinSetting', join: joinSetting, gen: genSetting, assoc: true },
  { name: 'joinPhoto', join: joinPhoto, gen: genPhoto, assoc: true },
  { name: 'joinReset', join: joinReset, gen: genReset, assoc: true },
  { name: 'joinDay', join: joinDay, gen: genDay, assoc: false },
];
const N = 400;
const maybeNull = (gen) => (rnd() < 0.1 ? null : gen());

// ---------- algebraic properties ----------

for (const { name, join, gen, assoc } of KINDS) {
  test(`${name}: commutative`, () => {
    for (let i = 0; i < N; i++) {
      const a = maybeNull(gen), b = maybeNull(gen);
      assert.deepEqual(join(a, b), join(b, a), JSON.stringify({ a, b }));
    }
  });
  test(`${name}: idempotent, join(x, x) = x`, () => {
    for (let i = 0; i < N; i++) {
      const x = maybeNull(gen);
      assert.deepEqual(join(x, x), x);
    }
  });
  test(`${name}: joining the result with either input returns the result (write-back stops)`, () => {
    for (let i = 0; i < N; i++) {
      const a = maybeNull(gen), b = maybeNull(gen);
      const r = join(a, b);
      assert.deepEqual(join(r, a), r, JSON.stringify({ a, b }));
      assert.deepEqual(join(a, r), r, JSON.stringify({ a, b }));
      assert.deepEqual(join(r, b), r, JSON.stringify({ a, b }));
    }
  });
  test(`${name}: null is the identity`, () => {
    for (let i = 0; i < 50; i++) {
      const x = gen();
      assert.deepEqual(join(x, null), x);
      assert.deepEqual(join(null, x), x);
    }
    assert.equal(join(null, null), null);
  });
  if (assoc) {
    test(`${name}: associative`, () => {
      for (let i = 0; i < N; i++) {
        const a = maybeNull(gen), b = maybeNull(gen), c = maybeNull(gen);
        assert.deepEqual(join(join(a, b), c), join(a, join(b, c)), JSON.stringify({ a, b, c }));
      }
    });
  }
}

// ---------- convergence (the joins with a write-back bump are not literally associative) ----------

const PERMS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
const fold = (join, xs) => xs.reduce((acc, x) => join(acc, x), null);

// Devices gossip: an exchange sets both sides to join(x, y). Sweeps over every pair (in a seeded random order)
// until a whole sweep changes nothing. Returns the devices' final values.
function gossip(join, start) {
  const dev = start.slice();
  const pairs = [];
  for (let i = 0; i < dev.length; i++) for (let j = 0; j < dev.length; j++) if (i !== j) pairs.push([i, j]);
  for (let sweep = 0; sweep < 20; sweep++) {
    let changed = false;
    const order = pairs.slice().sort(() => rnd() - 0.5);
    for (const [i, j] of order) {
      const r = join(dev[i], dev[j]);
      if (canonical(r) !== canonical(dev[i]) || canonical(r) !== canonical(dev[j])) changed = true;
      dev[i] = r; dev[j] = r;
    }
    if (!changed) return dev;
  }
  assert.fail('no convergence after 20 sweeps');
}

// Without the stamp, the content every order reaches is the same when the stamps are spaced (a bumped max + 1
// never meets another stamp) and no tombstone sits between two live versions.
const withoutStamp = (r) => {
  if (r && r.entries) return { ...r, entries: Object.fromEntries(Object.entries(r.entries).map(([k, v]) => [k, withoutStamp(v)])) };
  if (!r) return r;
  const { updatedAt: _u, ...rest } = r;
  return rest;
};
const sandwich = (vs) => {
  const live = vs.filter((v) => v && !v.deleted).map((v) => v.updatedAt);
  const dead = vs.filter((v) => v && v.deleted).map((v) => v.updatedAt);
  return dead.some((d) => live.some((l) => l < d) && live.some((l) => l > d));
};
const SPACED = [100, 110, 120, 130, 140, 150];

for (const { name, join, gen } of KINDS) {
  test(`${name}: devices that saw 3 versions in any of the 6 orders converge after exchanging`, () => {
    for (let i = 0; i < N / 2; i++) {
      const vs = [maybeNull(gen), maybeNull(gen), maybeNull(gen)];
      const results = PERMS.map((p) => fold(join, p.map((k) => vs[k])));
      const end = gossip(join, results);
      for (const d of end) assert.deepEqual(d, end[0], JSON.stringify(vs));
      // and devices that each started with one version
      const end2 = gossip(join, vs);
      for (const d of end2) assert.deepEqual(d, end2[0], JSON.stringify(vs));
    }
  });
}

test('joinAttendance / joinStudent / joinDay: with spaced stamps every order reaches the same content', () => {
  // Three distinct stamps, 10 apart, in a random order.
  const stamps = () => SPACED.slice().sort(() => rnd() - 0.5).slice(0, 3);
  const spaced = (gen) => () => stamps().map((u) => ({ ...gen(), updatedAt: u }));
  const cases = [
    { join: joinAttendance, gen: spaced(genAttendance), ok: (vs) => !sandwich(vs) },
    // A card stub that loses to an older real version gives it a write-back stamp above the stub's, which can also
    // put it above a newer real version: the content then depends on the order. The app avoids it by stamping every
    // stub STUB_STAMP (1), below any real version, so a stub never beats one (see the regression test below).
    // Checked without stubs.
    { join: joinStudent, gen: spaced(genStudent), ok: (vs) => !vs.some((v) => v.fromCard) },
    { join: joinDay,
      gen: () => {
        const vs = [genDay(), genDay(), genDay()];
        for (const k of ['s1', 's2', 's3']) {
          const us = stamps();
          vs.forEach((d, i) => { if (d.entries[k]) d.entries[k].updatedAt = us[i]; });
        }
        return vs;
      },
      ok: (vs) => ['s1', 's2', 's3'].every((k) => !sandwich(vs.map((d) => d.entries[k]))) },
  ];
  for (const { join, gen, ok } of cases) {
    let checked = 0;
    for (let i = 0; i < N; i++) {
      const vs = gen();
      if (!ok(vs)) continue;
      checked++;
      const [first, ...rest] = PERMS.map((p) => withoutStamp(fold(join, p.map((k) => vs[k]))));
      for (const r of rest) assert.deepEqual(r, first, JSON.stringify(vs));
    }
    assert.ok(checked > N / 4, `enough cases checked (${checked})`);
  }
});

test('joinAttendance: the +1 write-back makes the stamp order-dependent (why convergence, not associativity)', () => {
  const at = (time, updatedAt) => ({ id: 's1_d', studentId: 's1', date: 'd', time, method: 'scan', deviceId: 'x', createdAt: 1, updatedAt, deleted: false });
  const a = at('05:10', 100), b = at('05:12', 200), c = at('05:11', 150);
  const left = joinAttendance(joinAttendance(a, b), c);
  const right = joinAttendance(a, joinAttendance(b, c));
  assert.deepEqual([left.time, left.updatedAt], ['05:10', 201]);
  assert.deepEqual([right.time, right.updatedAt], ['05:10', 202]);
  assert.deepEqual(joinAttendance(left, right), right, 'one more exchange and both sides hold the same record');
});

// ---------- fixed cases ----------

const att = (o) => ({ id: 's1_2026-02-01', studentId: 's1', date: '2026-02-01', time: '05:00', method: 'scan', deviceId: 'd1', createdAt: 50, updatedAt: 100, deleted: false, ...o });

test('joinAttendance: two live scans keep the earliest time, written back at max + 1', () => {
  const a = att({ time: '05:10', updatedAt: 100 });
  const b = att({ time: '05:12', updatedAt: 200, deviceId: 'd2' });
  const r = joinAttendance(a, b);
  assert.equal(r.time, '05:10');
  assert.equal(r.updatedAt, 201);
  assert.equal(r.deviceId, 'd2', 'the other fields come from the newer one');
});
test('joinAttendance: an empty time never beats a real one; the newer live record with the earliest time stays as is', () => {
  assert.equal(joinAttendance(att({ time: '', updatedAt: 200 }), att({ time: '05:30', updatedAt: 100 })).time, '05:30');
  const newer = att({ time: '05:05', updatedAt: 200 });
  assert.equal(joinAttendance(newer, att({ time: '05:30' })), newer);
});
test('joinAttendance: a tombstone newer than a live record wins and keeps its own fields', () => {
  const dead = att({ deleted: true, time: '05:40', updatedAt: 300, deviceId: 'd3' });
  const r = joinAttendance(att({ time: '05:01', updatedAt: 200 }), dead);
  assert.deepEqual(r, dead);
});
test('joinAttendance: a live record newer than a tombstone wins with its own time', () => {
  const live = att({ time: '05:20', updatedAt: 300 });
  assert.deepEqual(joinAttendance(att({ deleted: true, time: '05:01', updatedAt: 200 }), live), live);
});
test('pickNewer: larger updatedAt, ties on the larger canonical JSON', () => {
  const a = { updatedAt: 5, v: 'a' }, b = { updatedAt: 5, v: 'b' };
  assert.equal(pickNewer(a, b), b);
  assert.equal(pickNewer(b, a), b);
  assert.equal(pickNewer({ updatedAt: 6, v: 'a' }, b).updatedAt, 6);
});
test('canonical: sorted keys at every level, arrays keep their order', () => {
  assert.equal(canonical({ b: 1, a: { d: [2, 1], c: null } }), '{"a":{"c":null,"d":[2,1]},"b":1}');
  assert.equal(canonical({ a: 1, u: undefined }), canonical({ a: 1 }));
});
test('joinStudent: newest wins with its registeredOn; the sorted union of aliases', () => {
  const st = (o) => ({ id: 'S1', name: 'A', registeredOn: '2026-02-01', createdAt: 1, updatedAt: 100, deleted: false, ...o });
  const r = joinStudent(st({ registeredOn: '2026-01-05', aliases: ['Z9'] }), st({ name: 'B', updatedAt: 200, aliases: ['B2'] }));
  assert.deepEqual([r.name, r.registeredOn, r.aliases, r.updatedAt], ['B', '2026-02-01', ['B2', 'Z9'], 201]);
  const later = joinStudent(st({ registeredOn: '2026-01-05' }), st({ registeredOn: '2026-03-01', updatedAt: 200 }));
  assert.equal(later.registeredOn, '2026-03-01', 'the newest version decides, even when it moved the date later');
  assert.equal(later.updatedAt, 200, 'nothing derived: no write-back stamp');
  const dead = st({ deleted: true, mergedInto: 'S2', updatedAt: 300 });
  const m = joinStudent(st({ updatedAt: 200 }), dead);
  assert.equal(m.mergedInto, 'S2', 'mergedInto on the winner is kept');
  assert.equal(m, dead);
});
test('joinStudent: a card stub never wins over a real version, whatever the stamps; the result gets max + 1', () => {
  const real = { id: 'S1', name: 'أحمد علي', parentPhone: '0991', halaqa: 'أ', birthDate: '2015-01-01', registeredOn: '2026-01-10', createdAt: 1, updatedAt: 100, deleted: false, aliases: ['B2'] };
  const stub = { id: 'S1', name: 'أحمد', parentPhone: '', halaqa: '', birthDate: '', registeredOn: '2026-02-01', createdAt: 500, updatedAt: 500, deleted: false, fromCard: true };
  for (const r of [joinStudent(real, stub), joinStudent(stub, real)]) {
    assert.deepEqual([r.name, r.parentPhone, r.halaqa, r.birthDate, r.registeredOn], ['أحمد علي', '0991', 'أ', '2015-01-01', '2026-01-10']);
    assert.equal(r.fromCard, undefined, 'the real record has no stub mark');
    assert.deepEqual(r.aliases, ['B2']);
    assert.equal(r.updatedAt, 501, 'newer than both: the server takes it over the stub');
    assert.deepEqual(joinStudent(r, stub), r, 'stable');
    assert.deepEqual(joinStudent(r, real), r, 'stable');
  }
  // two stubs, or a stub and a real tombstone: the usual order
  const stub2 = { ...stub, name: 'أحمد ع', updatedAt: 600 };
  assert.equal(joinStudent(stub, stub2), stub2);
  // a deleted student whose card is scanned comes back with his details, registered on the scan day
  const dead = { ...real, deleted: true, updatedAt: 50 };
  const d = joinStudent(stub, dead);
  assert.deepEqual([d.deleted, d.name, d.parentPhone, d.registeredOn, d.updatedAt, d.fromCard], [false, 'أحمد علي', '0991', '2026-02-01', 501, undefined]);
  assert.deepEqual(joinStudent(dead, stub), d, 'commutative');
  assert.deepEqual(joinStudent(d, dead), d);
  assert.deepEqual(joinStudent(d, stub), d);
  // a merged one stays merged (the scan moves to the survivor)
  const merged = { ...dead, mergedInto: 'S2' };
  const g = joinStudent(stub, merged);
  assert.deepEqual([g.deleted, g.mergedInto, g.updatedAt], [true, 'S2', 501]);
});
test('joinSetting / joinPhoto / joinReset', () => {
  assert.equal(joinSetting({ key: 'k', value: 1, updatedAt: 1 }, { key: 'k', value: 2, updatedAt: 2 }).value, 2);
  assert.equal(joinPhoto({ id: 'S1', photoAt: 3, dataUrl: null }, { id: 'S1', photoAt: 2, dataUrl: 'data:x' }).dataUrl, null);
  assert.equal(joinReset(100, 300), 300);
  assert.equal(joinReset(null, 300), 300);
});
test('joinDay: entries are joined one by one; the write-back bump is per entry', () => {
  const a = { date: '2026-02-01', entries: { s1: att({ time: '05:10', updatedAt: 100 }), s2: att({ studentId: 's2', id: 's2_2026-02-01', updatedAt: 100 }) } };
  const b = { date: '2026-02-01', entries: { s1: att({ time: '05:12', updatedAt: 200 }), s3: att({ studentId: 's3', id: 's3_2026-02-01', updatedAt: 50 }) } };
  const r = joinDay(a, b);
  assert.deepEqual(Object.keys(r.entries).sort(), ['s1', 's2', 's3']);
  assert.deepEqual([r.entries.s1.time, r.entries.s1.updatedAt], ['05:10', 201]);
  assert.deepEqual(r.entries.s2, a.entries.s2);
  assert.deepEqual(r.entries.s3, b.entries.s3);
});

// ---------- hybrid clock ----------

test('nextStamp: wall clock when ahead; still increases when the clock is behind the last seen stamp', () => {
  const s = { last: 0 };
  assert.equal(nextStamp(s, 1000), 1000);
  assert.equal(nextStamp(s, 1000), 1001, 'same millisecond');
  observeStamp(s, 5000);
  assert.equal(s.last, 5000);
  assert.equal(nextStamp(s, 2000), 5001, 'slow clock');
  assert.equal(s.last, 5001);
  observeStamp(s, 10);
  assert.equal(s.last, 5001, 'older stamps never move it back');
});

test('resetDrops: created before the reset AND dated on or before its day (a slow clock keeps later days)', () => {
  const resetAt = new Date(2026, 1, 10, 6, 30).getTime();
  const day = todayYmd(new Date(resetAt));
  const drop = resetDrops(resetAt);
  assert.equal(drop({ date: day, createdAt: resetAt - 1 }), true, 'same day, before');
  assert.equal(drop({ date: addDays(day, -3), createdAt: resetAt - 1 }), true, 'earlier day');
  assert.equal(drop({ date: day, createdAt: resetAt }), false, 'not before');
  assert.equal(drop({ date: addDays(day, 1), createdAt: resetAt - 3_600_000 }), false, 'a later day from a phone whose clock is behind');
  assert.equal(resetDrops(null)({ date: day, createdAt: 0 }), false, 'no reset');
});

test('joinStudent (re-review NB1): a stub stamped STUB_STAMP never makes a lagging phone overwrite a newer edit', () => {
  assert.equal(STUB_STAMP, 1);
  const base = { id: 'S1', name: 'أحمد علي', parentPhone: '0991', birthDate: '', registeredOn: '2026-01-10', createdAt: 1, deleted: false };
  const r1 = { ...base, halaqa: 'أ', updatedAt: 100 }; // a lagging phone
  const r2 = { ...base, halaqa: 'ب', updatedAt: 300 }; // the newer edit, the server's row
  const stub = { id: 'S1', name: 'أحمد', parentPhone: '', birthDate: '', halaqa: '', registeredOn: '2026-02-01', createdAt: 500, updatedAt: STUB_STAMP, deleted: false, fromCard: true };
  const atR1 = joinStudent(r1, stub);
  assert.deepEqual(atR1, r1, 'the lagging phone keeps its version as is: no write-back above the newer edit');
  assert.deepEqual(joinStudent(r2, atR1), r2, 'the newer edit survives');
  assert.deepEqual(joinStudent(stub, r2), r2, 'the stub\'s phone takes the real record as pulled');
});
