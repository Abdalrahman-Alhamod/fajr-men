// js/core/pdf.js: minimal JPEG-per-page PDF writer. Checked with an independent structure reader (xref
// offsets, page tree, image dictionaries) and, when installed, poppler's pdfinfo/pdftoppm (page count, pixels).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPdf, jpegInfo, A4 } from '../js/core/pdf.js';

// Baseline JPEG fixtures: 40×60 red, 60×30 blue (RGB), 20×20 grey (1 component).
const RED = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAA8ACgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDwKiiivzI/uMKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigD//Z', 'base64'));
const BLUE = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAeADwDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD5Uooor+zT8sCiiigAooooAKKKKACiiigAooooAKKKKACiiigD/9k=', 'base64'));
const GRAY = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/wAALCAAUABQBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/ACiiiiiiiiv/2Q==', 'base64'));
const latin1 = (u) => Buffer.from(u).toString('latin1');
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
const pdfBytes = async (...args) => bytesOf(await buildPdf(...args));

/** Independent reader: trailer → startxref → xref table → every object header at its offset. */
function readPdf(bytes) {
  const s = latin1(bytes);
  assert.ok(s.startsWith('%PDF-1.4\n'), 'header');
  assert.ok(s.trimEnd().endsWith('%%EOF'), 'EOF marker');
  const start = Number(/startxref\n(\d+)\n%%EOF\s*$/.exec(s)?.[1]);
  assert.ok(Number.isInteger(start) && s.startsWith('xref\n', start), 'startxref points at the xref table');
  const head = /^xref\n0 (\d+)\n/.exec(s.slice(start));
  const size = Number(head[1]);
  const rows = s.slice(start + head[0].length).split('\n').slice(0, size);
  assert.equal(rows[0], '0000000000 65535 f ');
  const objects = new Map();
  for (let id = 1; id < size; id++) {
    const m = /^(\d{10}) 00000 n $/.exec(rows[id]);
    assert.ok(m, `xref row ${id}: ${JSON.stringify(rows[id])}`);
    const off = Number(m[1]);
    assert.ok(s.startsWith(`${id} 0 obj\n`, off), `object ${id} at offset ${off}`);
    const end = s.indexOf('\nendobj\n', off);
    objects.set(id, s.slice(off, end));
  }
  const trailer = /trailer\n<< \/Size (\d+) \/Root (\d+) 0 R \/Info (\d+) 0 R >>/.exec(s);
  assert.equal(Number(trailer[1]), size);
  const root = objects.get(Number(trailer[2]));
  const pagesId = Number(/\/Pages (\d+) 0 R/.exec(root)[1]);
  const tree = objects.get(pagesId);
  const kids = [.../(\d+) 0 R/g[Symbol.matchAll](/\/Kids \[([^\]]*)\]/.exec(tree)[1])].map((m) => Number(m[1]));
  const count = Number(/\/Count (\d+)/.exec(tree)[1]);
  const pages = kids.map((k) => {
    const p = objects.get(k);
    const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(p);
    const img = objects.get(Number(/\/Im0 (\d+) 0 R/.exec(p)[1]));
    const content = objects.get(Number(/\/Contents (\d+) 0 R/.exec(p)[1]));
    const len = Number(/\/Length (\d+)/.exec(img)[1]);
    const dataAt = img.indexOf('stream\n') + 7;
    const cm = /([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm/.exec(content).slice(1).map(Number);
    return {
      w: Number(box[1]), h: Number(box[2]), cm,
      width: Number(/\/Width (\d+)/.exec(img)[1]), height: Number(/\/Height (\d+)/.exec(img)[1]),
      cs: /\/ColorSpace \/(\w+)/.exec(img)[1], filter: /\/Filter \/(\w+)/.exec(img)[1],
      data: Uint8Array.from(Buffer.from(img.slice(dataAt, dataAt + len), 'latin1')),
      after: img.slice(dataAt + len, dataAt + len + 10),
    };
  });
  return { count, pages, size, info: objects.get(Number(trailer[3])) };
}

test('jpegInfo reads the frame header', () => {
  assert.deepEqual(jpegInfo(RED), { width: 40, height: 60, components: 3 });
  assert.deepEqual(jpegInfo(BLUE), { width: 60, height: 30, components: 3 });
  assert.deepEqual(jpegInfo(GRAY), { width: 20, height: 20, components: 1 });
  assert.equal(jpegInfo(new Uint8Array([0x89, 0x50, 0x4E, 0x47])), null);
  assert.equal(jpegInfo(new Uint8Array([0xFF, 0xD8, 0xFF, 0xD9])), null);
  assert.equal(jpegInfo('nope'), null);
});

test('buildPdf: structure, page tree, xref offsets, embedded JPEG bytes unchanged', async () => {
  const pdf = await pdfBytes([RED, BLUE, GRAY], { title: 'تقرير الفجر', date: new Date(Date.UTC(2026, 11, 6, 5, 4, 3)) });
  const r = readPdf(pdf);
  assert.equal(r.count, 3);
  assert.equal(r.pages.length, 3);
  assert.equal(r.size, 4 + 3 * 3);
  assert.ok(r.info.includes('/CreationDate (D:20261206050403Z)'));
  assert.ok(r.info.includes('/Title <FEFF062A0642'), 'UTF-16BE title'); // «تق…»
  const src = [RED, BLUE, GRAY];
  r.pages.forEach((p, i) => {
    assert.equal(p.w, A4.w); assert.equal(p.h, A4.h);
    assert.equal(p.filter, 'DCTDecode');
    assert.equal(p.cs, i === 2 ? 'DeviceGray' : 'DeviceRGB');
    assert.deepEqual([p.width, p.height], [jpegInfo(src[i]).width, jpegInfo(src[i]).height]);
    assert.deepEqual(p.data, src[i], 'JPEG embedded byte for byte');
    assert.equal(p.after, '\nendstream');
    // fitted inside 8 mm margins, aspect kept, centred
    const [w, h, x, y] = p.cm;
    const m = 8 * 72 / 25.4;
    assert.ok(x >= m - 0.02 && y >= m - 0.02 && x + w <= A4.w - m + 0.02 && y + h <= A4.h - m + 0.02, JSON.stringify(p.cm));
    assert.ok(Math.abs(w / h - p.width / p.height) < 0.01);
    assert.ok(Math.abs(x - (A4.w - w - x)) < 0.02 && Math.abs(y - (A4.h - h - y)) < 0.02, 'centred');
    assert.ok(Math.abs(w - (A4.w - 2 * m)) < 0.02 || Math.abs(h - (A4.h - 2 * m)) < 0.02, 'touches the margin box');
  });
});

test('buildPdf: rejects no pages and non-JPEG pages', async () => {
  await assert.rejects(buildPdf([]), /PDF/);
  await assert.rejects(buildPdf([new Uint8Array([1, 2, 3])]), /JPEG/);
  await assert.rejects(buildPdf([new Blob([new Uint8Array([1, 2, 3])])]), /JPEG/);
});

test('buildPdf: Blob pages are referenced as parts (same file as from bytes), type application/pdf', async () => {
  const date = new Date(0);
  const fromBlobs = await buildPdf([new Blob([RED], { type: 'image/jpeg' }), new Blob([BLUE])], { date });
  assert.equal(fromBlobs.type, 'application/pdf');
  assert.deepEqual(await bytesOf(fromBlobs), await pdfBytes([RED, BLUE], { date }));
  assert.equal(readPdf(await bytesOf(fromBlobs)).count, 2);
});

test('buildPdf: many pages keep valid offsets (300 students at 15 per image = 20 pages)', async () => {
  const pdf = await pdfBytes(Array.from({ length: 20 }, (_, i) => (i % 2 ? RED : BLUE)));
  assert.equal(readPdf(pdf).count, 20);
});

test('poppler reads the file: page count, A4 size, page colours', { skip: spawnSync('pdfinfo', ['-v']).error ? 'pdfinfo not installed' : false }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pdf-test-'));
  try {
    const file = join(dir, 'a.pdf');
    writeFileSync(file, await pdfBytes([RED, BLUE], { title: 'x' }));
    const info = spawnSync('pdfinfo', [file], { encoding: 'utf8' });
    assert.equal(info.status, 0, info.stderr);
    assert.match(info.stdout, /Pages:\s+2/);
    assert.match(info.stdout, /Page size:\s+595\.28 x 841\.89 pts \(A4\)/);
    assert.ok(!/Syntax (Error|Warning)/.test(info.stderr), info.stderr);
    // centre pixel of each page (raw PPM output): red, then blue
    const ppm = spawnSync('pdftoppm', ['-r', '20', file, join(dir, 'q')]);
    if (ppm.error) return;
    assert.equal(ppm.status, 0, String(ppm.stderr));
    const centre = (name) => {
      const buf = readFileSync(join(dir, name));
      const [, w, h] = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(latin1(buf.subarray(0, 40)));
      const header = /^P6\s+\d+\s+\d+\s+255\s/.exec(latin1(buf.subarray(0, 40)))[0].length;
      const o = header + (Math.floor(h / 2) * Number(w) + Math.floor(w / 2)) * 3;
      return [buf[o], buf[o + 1], buf[o + 2]];
    };
    const [r1, g1, b1] = centre('q-1.ppm');
    const [r2, g2, b2] = centre('q-2.ppm');
    assert.ok(r1 > 150 && g1 < 80 && b1 < 80, `page 1 red: ${[r1, g1, b1]}`);
    assert.ok(b2 > 150 && r2 < 80, `page 2 blue: ${[r2, g2, b2]}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
