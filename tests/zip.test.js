// js/core/zip.js: store-only ZIP writer. Verified with an independent minimal reader (central directory walk,
// no zlib) and, when available, Python's zipfile module (`python3 -m zipfile -t`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createZip, zipParts, crc32, uniqueNames } from '../js/core/zip.js';

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Minimal independent reader: EOCD → central directory → local headers → stored data. */
function readZip(buf) {
  const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  let eocd = -1;
  for (let i = u.length - 22; i >= Math.max(0, u.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  assert.ok(eocd >= 0, 'EOCD not found');
  const count = dv.getUint16(eocd + 10, true);
  assert.equal(dv.getUint16(eocd + 8, true), count, 'entries on this disk = total');
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOff = dv.getUint32(eocd + 16, true);
  assert.equal(cdOff + cdSize, eocd, 'central directory ends at EOCD');
  const out = [];
  let p = cdOff;
  for (let i = 0; i < count; i++) {
    assert.equal(dv.getUint32(p, true), 0x02014b50, 'central header signature');
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const time = dv.getUint16(p + 12, true);
    const date = dv.getUint16(p + 14, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(u.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    assert.equal(dv.getUint32(local, true), 0x04034b50, 'local header signature');
    assert.equal(dv.getUint16(local + 6, true), flags, 'local flags match');
    assert.equal(dv.getUint32(local + 14, true), crc, 'local crc matches');
    const lnlen = dv.getUint16(local + 26, true);
    const lxlen = dv.getUint16(local + 28, true);
    assert.equal(dec.decode(u.subarray(local + 30, local + 30 + lnlen)), name, 'local name matches');
    const start = local + 30 + lnlen + lxlen;
    const data = u.slice(start, start + csize);
    out.push({ name, flags, method, time, date, crc, csize, usize, data });
  }
  assert.equal(p, cdOff + cdSize, 'walked the whole central directory');
  return out;
}

test('crc32 matches known vectors', () => {
  assert.equal(crc32(new Uint8Array()), 0);
  assert.equal(crc32(enc.encode('123456789')), 0xCBF43926);
  assert.equal(crc32(enc.encode('The quick brown fox jumps over the lazy dog')), 0x414FA339);
});

test('createZip: stored entries, UTF-8 (Arabic) names with bit 11, CRC, sizes, DOS date/time', () => {
  const date = new Date(2026, 11, 3, 14, 37, 58); // local time, as DOS stamps are
  const files = [
    { name: 'أحمد-محمد-FAJR22.png', data: new Uint8Array([137, 80, 78, 71, 0, 1, 2, 255]), date },
    { name: 'readme.txt', data: enc.encode('رجال الفجر\n'), date },
    { name: 'empty.bin', data: new Uint8Array(0), date },
  ];
  const zip = createZip(files);
  assert.ok(zip instanceof Uint8Array);
  const got = readZip(zip);
  assert.equal(got.length, 3);
  got.forEach((e, i) => {
    assert.equal(e.name, files[i].name);
    assert.equal(e.method, 0, 'stored');
    assert.equal(e.flags & 0x0800, 0x0800, 'UTF-8 flag');
    assert.equal(e.csize, files[i].data.length);
    assert.equal(e.usize, files[i].data.length);
    assert.equal(e.crc, crc32(files[i].data));
    assert.deepEqual([...e.data], [...files[i].data]);
    assert.equal(e.time, (14 << 11) | (37 << 5) | (58 >> 1));
    assert.equal(e.date, ((2026 - 1980) << 9) | (12 << 5) | 3);
  });
});

test('zipParts concatenates to createZip output (Blob-friendly, no second full copy)', () => {
  const files = [{ name: 'a.txt', data: enc.encode('a'), date: new Date(2020, 0, 1) }, { name: 'b.txt', data: enc.encode('bb'), date: new Date(2020, 0, 1) }];
  const parts = zipParts(files);
  const total = parts.reduce((n, p) => n + p.length, 0);
  const joined = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { joined.set(p, o); o += p.length; }
  assert.deepEqual([...joined], [...createZip(files)]);
  assert.equal(readZip(joined).length, 2);
});

test('zipParts: opaque (Blob-like) data with precomputed crc/size is passed through untouched', () => {
  const bytes = enc.encode('png bytes here');
  const opaque = { blobLike: true };
  const parts = zipParts([{ name: 'x.png', data: opaque, crc: crc32(bytes), size: bytes.length, date: new Date(2021, 5, 6) }]);
  assert.ok(parts.includes(opaque));
  const joined = parts.map((p) => (p === opaque ? bytes : p));
  const total = joined.reduce((n, p) => n + p.length, 0);
  const buf = new Uint8Array(total);
  let o = 0;
  for (const p of joined) { buf.set(p, o); o += p.length; }
  const [e] = readZip(buf);
  assert.equal(e.name, 'x.png');
  assert.equal(dec.decode(e.data), 'png bytes here');
  assert.throws(() => zipParts([{ name: 'y', data: opaque }]), /crc/);
  assert.throws(() => zipParts([{ name: 'y', data: bytes, crc: 1, size: 3 }]), /size/);
});

test('createZip: empty archive is a valid 22-byte EOCD', () => {
  const z = createZip([]);
  assert.equal(z.length, 22);
  assert.equal(readZip(z).length, 0);
});

test('createZip rejects bad input', () => {
  assert.throws(() => createZip([{ name: '', data: new Uint8Array(1) }]));
  assert.throws(() => createZip([{ name: 'x', data: 'not bytes' }]));
  assert.throws(() => createZip([{ name: 'a', data: new Uint8Array(1) }, { name: 'a', data: new Uint8Array(1) }]), /مكرر|duplicate/i);
});

test('dates before 1980 clamp to 1980-01-01', () => {
  const [e] = readZip(createZip([{ name: 'old', data: new Uint8Array(1), date: new Date(1970, 0, 1) }]));
  assert.equal(e.date, (0 << 9) | (1 << 5) | 1);
});

test('uniqueNames: keeps order, suffixes duplicates before the extension', () => {
  assert.deepEqual(uniqueNames(['a.png', 'b.png', 'a.png', 'a.png', 'A.png']), ['a.png', 'b.png', 'a-2.png', 'a-3.png', 'A-4.png']);
});

test('python zipfile accepts the archive (when python3 is available)', (t) => {
  const py = spawnSync('python3', ['--version']);
  if (py.status !== 0) { t.skip('python3 not available'); return; }
  const dir = mkdtempSync(join(tmpdir(), 'zip-test-'));
  try {
    const big = new Uint8Array(200_000).map((_, i) => (i * 7) & 255);
    const file = join(dir, 'cards.zip');
    writeFileSync(file, createZip([
      { name: 'بطاقة-١.png', data: big },
      { name: 'folder/b.txt', data: enc.encode('hello') },
    ]));
    const r = spawnSync('python3', ['-I', '-m', 'zipfile', '-t', file], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const l = spawnSync('python3', ['-I', '-c', 'import sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); print("\\n".join(i.filename + ":" + str(i.file_size) for i in z.infolist()))', file], { encoding: 'utf8' });
    assert.equal(l.status, 0, l.stderr);
    assert.deepEqual(l.stdout.trim().split('\n'), ['بطاقة-١.png:200000', 'folder/b.txt:5']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
