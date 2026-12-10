import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { hkdfSync } from 'node:crypto';
import { encodeStudentQr, parseStudentQr, cleanQrName, isPortalLinkText } from '../js/core/qr-payload.js';
import {
  buildSnapshot, makeSnapshotContext, cardParentIds, parseCardQr, portalUrl, portalShortText, encryptSnapshot, decryptSnapshot, snapshotHash, snapshotTag,
  isSnapshotPhoto, PHOTO_MAX_CHARS, SNAPSHOT_MAX_BYTES,
} from '../js/core/parent.js';

const mk = (id, name, registeredOn = '2026-11-01') => ({ id, name, halaqa: 'النور', registeredOn, deleted: false });
const rec = (s, d) => ({ id: `${s}_${d}`, studentId: s, date: d, time: '05:00', deleted: false });
const settings = { mosqueName: 'مسجد التقوى', primaryCalendar: 'greg', hijriOffset: 0 };

function fixture() {
  const students = [mk('A', 'أحمد'), mk('B', 'بلال'), mk('C', 'جابر')];
  const records = [
    rec('A', '2026-11-03'), rec('B', '2026-11-03'), rec('C', '2026-11-03'),
    rec('A', '2026-11-04'), rec('B', '2026-11-04'),
    rec('B', '2026-12-01'), rec('A', '2026-12-02'), rec('B', '2026-12-02'), rec('B', '2026-12-03'), rec('C', '2026-12-03'),
  ];
  return { students, records };
}

test('snapshot: months, counts, streak and statuses agree with the app', () => {
  const { students, records } = fixture();
  const s = buildSnapshot({ student: students[0], students, records, settings, today: '2026-12-09', now: 5 });
  assert.equal(s.v, 1);
  assert.equal(s.name, 'أحمد');
  assert.equal(s.cal, 'greg');
  assert.equal(s.at, 5);
  assert.equal(s.months.length, 2);
  const [cur, prev] = s.months;
  assert.equal(cur.key, 'greg-2026-12');
  assert.equal(cur.days.length, 31);
  assert.equal(cur.sessions, 3); // Dec 1, 2, 3
  assert.equal(cur.present, 1);
  assert.equal(cur.streak, 1);
  assert.deepEqual(cur.days.slice(0, 4).map((d) => d.s), ['a', 'p', 'a', 'n']);
  assert.equal(cur.days[20].s, 'n'); // future
  assert.equal(prev.key, 'greg-2026-11');
  assert.equal(prev.sessions, 2);
  assert.equal(prev.present, 2);
  assert.equal(prev.streak, 2);
});

test('snapshot: honor rows equal topAttendees and rank is a number either way', () => {
  const { students, records } = fixture();
  const a = buildSnapshot({ student: students[0], students, records, settings, today: '2026-12-09' });
  assert.deepEqual(a.honor.rows, [{ name: 'بلال', n: 3 }, { name: 'جابر', n: 1 }, { name: 'أحمد', n: 1 }].sort((x, y) => y.n - x.n || x.name.localeCompare(y.name, 'ar')));
  assert.equal(a.honor.rank, 2); // A is tied 2nd with C (1 day each), ahead alphabetically
  assert.equal(typeof a.honor.rank, 'number');
  const many = Array.from({ length: 14 }, (_, i) => mk(`S${i}`, `طالب ${String.fromCharCode(0x0621 + i)}`));
  const recs = many.flatMap((s, i) => Array.from({ length: 14 - i }, (_, k) => rec(s.id, `2026-12-${String(k + 1).padStart(2, '0')}`)));
  const last = buildSnapshot({ student: many[13], students: many, records: recs, settings, today: '2026-12-09' });
  assert.equal(last.honor.rows.length, 10);
  assert.ok(!last.honor.rows.some((r) => r.name === many[13].name));
  assert.equal(last.honor.rank, 14);
  const none = buildSnapshot({ student: mk('Z', 'زيد'), students: [...many, mk('Z', 'زيد')], records: recs, settings, today: '2026-12-09' });
  assert.equal(none.honor.rank, 15);
});

test('snapshot: Hijri calendar with offset uses the app month range', () => {
  const { students, records } = fixture();
  const s = buildSnapshot({ student: students[0], students, records, settings: { ...settings, primaryCalendar: 'hijri', hijriOffset: 1 }, today: '2026-12-09' });
  assert.equal(s.cal, 'hijri');
  assert.equal(s.offset, 1);
  assert.ok(s.months[0].days.some((d) => d.d === '2026-12-09'));
  assert.ok(s.months[0].days.length === 29 || s.months[0].days.length === 30);
});

test('snapshot: the 12 KB cap drops the logo, a small logo stays', () => {
  const { students, records } = fixture();
  const small = 'data:image/png;base64,AAAA';
  const big = 'data:image/png;base64,' + 'A'.repeat(20000);
  assert.equal(buildSnapshot({ student: students[0], students, records, settings: { ...settings, mosqueLogo: small }, today: '2026-12-09' }).logo, small);
  const s = buildSnapshot({ student: students[0], students, records, settings: { ...settings, mosqueLogo: big }, today: '2026-12-09' });
  assert.equal('logo' in s, false);
  assert.ok(new TextEncoder().encode(JSON.stringify(s)).length <= 12 * 1024);
});

test('cardParentIds: golden vectors (the format is permanent)', async () => {
  const r = await cardParentIds('AB23CD', 'أحمد محمد');
  assert.deepEqual({ pid: r.pid, pkey: r.pkey }, GOLDEN);
  assert.equal(r.pkeyBytes.length, 16);
  assert.equal(Buffer.from(r.pkeyBytes).toString('base64url'), r.pkey);
  const other = await cardParentIds('AB23CE', 'أحمد محمد');
  assert.notEqual(other.pid, r.pid);
  assert.notEqual(other.pkey, r.pkey);
});

test('cardParentIds: HKDF-SHA256 over "fajr-parent-v2|id|cleanName", empty salt, info pid / key, 16 bytes each', async () => {
  for (const [id, name] of [['AB23CD', 'أحمد محمد'], ['ZZ99ZZ', 'عبد الرحمن بن عبد الله آل سعود'], ['23456A', 'x|y']]) {
    const r = await cardParentIds(id, name);
    const material = Buffer.from(`fajr-parent-v2|${id}|${name}`, 'utf8');
    const hk = (info) => Buffer.from(hkdfSync('sha256', material, Buffer.alloc(0), info, 16)).toString('base64url');
    assert.equal(r.pid, hk('pid'), `${id} pid`);
    assert.equal(r.pkey, hk('key'), `${id} pkey`);
    assert.match(r.pid, /^[A-Za-z0-9_-]{22}$/);
    assert.notEqual(r.pid, r.pkey);
  }
});

test('cardParentIds: a rename gives a new pid and key', async () => {
  const a = await cardParentIds('AB23CD', 'أحمد محمد');
  const b = await cardParentIds('AB23CD', 'أحمد محمد علي');
  assert.notEqual(b.pid, a.pid);
  assert.notEqual(b.pkey, a.pkey);
});

test('cardParentIds: the raw student name and the name the door scanner reads from the printed card give the same ids', async () => {
  const names = ['أحمد محمد', '  بلال\n سعيد\u200f ', 'خالد\t\tعمر', 'يوسف\u200b \u202bالحسن\u202c', 'a'.repeat(120), 'ع'.repeat(79) + ' ب',
    'سعد\u0000\u007f', '\ufeffمحمد  بن  علي', 'x|y|z'];
  for (const name of names) {
    const scanned = parseStudentQr(encodeStudentQr({ id: 'AB23CD', name }));
    assert.ok(scanned, JSON.stringify(name));
    assert.equal(scanned.name, cleanQrName(name), 'the scanner cleans with cleanQrName');
    assert.deepEqual(parseCardQr(encodeStudentQr({ id: 'AB23CD', name })), scanned, 'parseCardQr is the scanner decoder');
    assert.equal(cleanQrName(scanned.name), scanned.name, `cleaning is idempotent: ${JSON.stringify(name)}`);
    const fromApp = await cardParentIds('AB23CD', name);
    const fromCard = await cardParentIds(scanned.id, scanned.name);
    assert.deepEqual([fromCard.pid, fromCard.pkey], [fromApp.pid, fromApp.pkey], JSON.stringify(name));
  }
  // Whitespace changes the scanner does not see do not change the ids; a real change does.
  assert.equal((await cardParentIds('AB23CD', ' أحمد   محمد ')).pid, (await cardParentIds('AB23CD', 'أحمد محمد')).pid);
  assert.equal(parseCardQr('https://x.example/parent/'), null);
  assert.equal(parseCardQr('FAJR1|bad|أحمد'), null);
});

test('portalUrl: the base URL + parent/, with #s= only for a server that is not the default one', () => {
  const D = 'https://fajr-sync.fajr-men.workers.dev';
  assert.equal(portalUrl('https://x.github.io/fajr-men/', D, D), 'https://x.github.io/fajr-men/parent/');
  assert.equal(portalUrl('https://x.github.io/fajr-men', `${D}/`, D), 'https://x.github.io/fajr-men/parent/', 'a trailing slash is the same server');
  assert.equal(portalUrl('https://x.github.io/fajr-men/', undefined, D), 'https://x.github.io/fajr-men/parent/');
  assert.equal(portalUrl('http://127.0.0.1:8765/', 'https://my.server/a?b=1', D),
    `http://127.0.0.1:8765/parent/#s=${encodeURIComponent('https://my.server/a?b=1')}`);
});

test('portalShortText: no scheme, www, hash or trailing slash', () => {
  assert.equal(portalShortText('https://abdalrahman-alhamod.github.io/fajr-men/parent/'), 'abdalrahman-alhamod.github.io/fajr-men/parent');
  assert.equal(portalShortText('http://www.mosque.org/parent/#s=https%3A%2F%2Fs.example'), 'mosque.org/parent');
});

test('isPortalLinkText: portal links (any site, parent/ or parent.html, with or without a hash) are not student cards', () => {
  const pid = 'A'.repeat(22);
  for (const t of [
    'https://abdalrahman-alhamod.github.io/fajr-men/parent/',
    'https://abdalrahman-alhamod.github.io/fajr-men/parent',
    ` https://x.example/parent/#s=${encodeURIComponent('https://sync.example')} `,
    'https://x.example/parent/index.html',
    'http://127.0.0.1:8765/parent/#add',
    `https://x.example/parent.html#${pid}.${pid}`,
    'HTTPS://X.EXAMPLE/PARENT.HTML?a=1',
  ]) {
    assert.equal(isPortalLinkText(t), true, t);
    assert.equal(parseStudentQr(t), null, t);
  }
  for (const t of ['FAJR1|AB23CD|يوسف', 'https://x.example/index.html#/cards', 'parent.html', 'parent/', null, 'https://x.example/notparent.html#a',
    'https://x.example/parents/', 'https://x.example/parent/other.html', 'https://x.example/#/parent/']) {
    assert.equal(isPortalLinkText(t), false, String(t));
  }
});

test('encrypt/decrypt round trip; a wrong key or tampering throws', async () => {
  const a = await cardParentIds('AB23CD', 'x'), b = await cardParentIds('AB23CD', 'y');
  const obj = { name: 'محمد', n: [1, 2] };
  const c = await encryptSnapshot(a.pkey, obj);
  assert.match(c, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(await decryptSnapshot(a.pkey, c), obj);
  assert.deepEqual(await decryptSnapshot(a.pkeyBytes, c), obj);
  assert.notEqual(c, await encryptSnapshot(a.pkey, obj)); // random IV
  await assert.rejects(decryptSnapshot(b.pkey, c));
  await assert.rejects(decryptSnapshot(a.pkey, c.slice(0, -4) + 'AAAA'));
  await assert.rejects(decryptSnapshot(a.pkey, 'zz'));
});

test('snapshotHash is stable for equal snapshots and ignores the stamp', async () => {
  const { students, records } = fixture();
  const mkSnap = (now) => buildSnapshot({ student: students[0], students, records, settings, today: '2026-12-09', now });
  assert.equal(await snapshotHash(mkSnap(1)), await snapshotHash(mkSnap(2)));
  const more = [...records, rec('A', '2026-12-04')];
  const changed = buildSnapshot({ student: students[0], students, records: more, settings, today: '2026-12-09', now: 1 });
  assert.notEqual(await snapshotHash(changed), await snapshotHash(mkSnap(1)));
});

test('snapshotTag: 22 base64url chars, HMAC of the content hash under the child key, equal for equal content', async () => {
  const a = await cardParentIds('AB23CD', 'x'), b = await cardParentIds('AB23CD', 'y');
  const h1 = await snapshotHash({ at: 1, name: 'محمد' });
  const h2 = await snapshotHash({ at: 2, name: 'محمد' });
  const t = await snapshotTag(a.pkeyBytes, h1);
  assert.match(t, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(await snapshotTag(a.pkeyBytes, h2), t, 'the stamp does not change it');
  assert.notEqual(await snapshotTag(b.pkeyBytes, h1), t, "another child's key");
  assert.notEqual(await snapshotTag(a.pkeyBytes, await snapshotHash({ name: 'علي' })), t);
  const k = await crypto.subtle.importKey('raw', a.pkeyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(h1)));
  assert.equal(t, Buffer.from(mac.subarray(0, 16)).toString('base64url'));
});

const GOLDEN = { pid: 'acCcbb9qCp2BB4xQNTMWtQ', pkey: 'gvkJ-cCCmBgMnpgLP7vJqA' };

test('snapshot: a huge tie on the honor board is trimmed to fit 12 KB, keeping the child row', () => {
  const many = Array.from({ length: 400 }, (_, i) => mk(`T${i}`, `طالب بإسم طويل جدا رقم ${i} `.repeat(3)));
  const recs = many.map((s) => rec(s.id, '2026-12-01'));
  const child = many[399];
  const s = buildSnapshot({ student: child, students: many, records: recs, settings, today: '2026-12-09' });
  assert.ok(new TextEncoder().encode(JSON.stringify(s)).length <= 12 * 1024);
  assert.ok(s.honor.rows.length < 400 && s.honor.rows.length > 0);
  assert.ok(s.honor.rows.some((r) => r.name === child.name));
  assert.equal(s.honor.rank, 1);
});

test('snapshot: the child photo (1.10) is a short image data URL; old snapshots without one stay valid', async () => {
  const { students, records } = fixture();
  const photo = 'data:image/webp;base64,' + 'A'.repeat(4800);
  const base = { student: students[0], students, records, settings, today: '2026-12-09' };
  assert.equal(buildSnapshot({ ...base, photo }).photo, photo);
  assert.equal('photo' in buildSnapshot(base), false, 'no photo: no field (the portal draws initials)');
  for (const bad of ['javascript:alert(1)', 'data:image/svg+xml;base64,AAAA', 'data:image/webp;base64,' + 'A'.repeat(PHOTO_MAX_CHARS), 'data:image/jpeg;base64,AA AA', 5]) {
    assert.equal(isSnapshotPhoto(bad), false, String(bad).slice(0, 40));
    assert.equal('photo' in buildSnapshot({ ...base, photo: bad }), false);
  }
  assert.equal(isSnapshotPhoto('data:image/jpeg;base64,/9j/4AAQ=='), true);
  // through the cipher and back
  const ids = await cardParentIds(students[0].id, students[0].name);
  const snap = buildSnapshot({ ...base, photo });
  assert.equal((await decryptSnapshot(ids.pkey, await encryptSnapshot(ids.pkeyBytes, snap))).photo, photo);
});

test('snapshot: the photo comes first under the 12 KB cap (the logo goes, then honor rows), well under the server limit', async () => {
  const many = Array.from({ length: 400 }, (_, i) => mk(`T${i}`, `طالب بإسم طويل جدا رقم ${i} `.repeat(3)));
  const recs = many.map((s) => rec(s.id, '2026-12-01'));
  const photo = 'data:image/jpeg;base64,' + 'B'.repeat(PHOTO_MAX_CHARS - 30);
  const logo = 'data:image/png;base64,' + 'C'.repeat(4000);
  const s = buildSnapshot({ student: many[3], students: many, records: recs, settings: { ...settings, mosqueLogo: logo }, today: '2026-12-09', photo });
  assert.equal(s.photo, photo);
  assert.equal('logo' in s, false);
  assert.ok(s.honor.rows.some((r) => r.name === many[3].name), 'the child row kept');
  const bytes = new TextEncoder().encode(JSON.stringify(s)).length;
  assert.ok(bytes <= SNAPSHOT_MAX_BYTES, `${bytes}`);
  // the server takes at most 20000 base64url characters (server/src/handler.js PARENT_MAX_DATA)
  const ids = await cardParentIds('T3', many[3].name);
  const data = await encryptSnapshot(ids.pkeyBytes, s);
  assert.ok(data.length < 20000 * 0.85, `${data.length} chars`);
  // a typical photo and a small logo both fit
  const { students, records } = fixture();
  const small = buildSnapshot({ student: students[0], students, records, settings: { ...settings, mosqueLogo: logo }, today: '2026-12-09', photo: 'data:image/webp;base64,' + 'D'.repeat(4000) });
  assert.ok(small.photo && small.logo);
});

test('snapshot: only a data:image/ logo is accepted', () => {
  const { students, records } = fixture();
  const snap = (mosqueLogo) => buildSnapshot({ student: students[0], students, records, settings: { ...settings, mosqueLogo }, today: '2026-12-09' });
  assert.equal('logo' in snap('javascript:alert(1)'), false);
  assert.equal('logo' in snap(new Uint8Array(3)), false);
  assert.equal(snap('data:image/webp;base64,AAAA').logo, 'data:image/webp;base64,AAAA');
});

test('snapshot: a shared context (makeSnapshotContext) gives deep-equal snapshots to the plain call', () => {
  const { students, records } = fixture();
  students.push(mk('D', 'داود', '2026-12-02'), { ...mk('E', 'إياد'), deleted: false });
  records.push(rec('D', '2026-12-03'), rec('E', '2026-11-04'));
  for (const st of [settings, { mosqueName: 'م', primaryCalendar: 'hijri', hijriOffset: 1, mosqueLogo: 'data:image/png;base64,AAAA' }]) {
    const ctx = makeSnapshotContext({ students, records, settings: st, today: '2026-12-09' });
    for (const student of students) {
      const plain = buildSnapshot({ student, students, records, settings: st, today: '2026-12-09', now: 7 });
      assert.deepEqual(buildSnapshot({ student, students, records, settings: st, today: '2026-12-09', now: 7 }, ctx), plain, student.id);
      assert.deepEqual(buildSnapshot({ student, now: 7 }, ctx), plain, `${student.id} from the context alone`);
    }
  }
});

// The publisher builds with today = todayYmd(new Date(now)) (the device's local date). A child process per zone,
// since TZ must be set before the first Date: every moment of one local day gives the same content hash, also in
// the hours when the local and the UTC date differ; the next local day changes it only when it starts a new month.
const ZONE_CHILD = `
const { buildSnapshot, snapshotHash } = await import(${JSON.stringify(new URL('../js/core/parent.js', import.meta.url).href)});
const { todayYmd } = await import(${JSON.stringify(new URL('../js/core/dates.js', import.meta.url).href)});
const mk = (id, registeredOn) => ({ id, name: id, halaqa: '', registeredOn, deleted: false });
const rec = (s, d) => ({ id: s + '_' + d, studentId: s, date: d, time: '05:00', deleted: false });
const students = [mk('A', '2026-10-01'), mk('B', '2026-10-01'), mk('C', '2026-11-20')];
const records = [rec('A', '2026-11-03'), rec('B', '2026-11-03'), rec('A', '2026-11-12'), rec('C', '2026-11-25'),
  rec('B', '2026-12-01'), rec('A', '2026-12-02'), rec('B', '2026-12-02'), rec('C', '2026-12-03')];
const out = {};
for (const cal of ['hijri', 'greg']) {
  const settings = { mosqueName: 'm', primaryCalendar: cal, hijriOffset: 0 };
  const hash = (now) => snapshotHash(buildSnapshot({ student: students[0], students, records, settings, today: todayYmd(new Date(now)), now }));
  for (const day of [5, 9, 10]) {
    const hashes = new Set(), dates = new Set();
    for (let min = 0; min < 24 * 60; min += 10) {
      const d = new Date(2026, 11, day, 0, min); // local time, DST-safe
      dates.add(todayYmd(d));
      hashes.add(await hash(d.getTime()));
    }
    out[cal + '-' + day] = { dates: [...dates], hashes: [...hashes] };
  }
}
process.stdout.write(JSON.stringify(out));
`;

test('snapshot: one local day gives one content hash in every time zone; a new day changes it only with a new month', () => {
  for (const TZ of ['Asia/Riyadh', 'Asia/Damascus', 'America/New_York', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC']) {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', ZONE_CHILD], { encoding: 'utf8', env: { ...process.env, TZ } });
    assert.equal(r.status, 0, `${TZ}: ${r.stderr}`);
    const out = JSON.parse(r.stdout);
    for (const cal of ['hijri', 'greg']) {
      for (const day of [5, 9, 10]) {
        const { dates, hashes } = out[`${cal}-${day}`];
        assert.deepEqual(dates, [`2026-12-${String(day).padStart(2, '0')}`], `${TZ} ${cal} Dec ${day}: one local date`);
        assert.equal(hashes.length, 1, `${TZ} ${cal} Dec ${day}: one hash for the whole day`);
      }
      // Dec 5 -> 9: no session day between (the snapshot is the same); Dec 10 is 1 Rajab 1448, a new Hijri month.
      assert.equal(out[`${cal}-5`].hashes[0], out[`${cal}-9`].hashes[0], `${TZ} ${cal}: quiet days are equal`);
      if (cal === 'hijri') assert.notEqual(out['hijri-10'].hashes[0], out['hijri-9'].hashes[0], `${TZ}: a new Hijri month`);
      else assert.equal(out['greg-10'].hashes[0], out['greg-9'].hashes[0], `${TZ}: same Gregorian month`);
    }
  }
});
