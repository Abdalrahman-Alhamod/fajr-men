// Store-only ZIP writer (no compression, no dependencies). PNG files are already compressed, so "stored"
// (method 0) costs almost nothing in size and keeps the writer tiny and fast. Names are UTF-8 (general
// purpose flag bit 11) so Arabic file names survive on every unzip tool. No ZIP64: archives must stay below
// 4 GiB and 65,535 entries (far beyond 300 card images).

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/**
 * Unsigned CRC-32 (IEEE 802.3, as used by ZIP and PNG).
 * @param {Uint8Array} bytes
 * @returns {number}
 */
export function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/** DOS time/date words for a local Date (2-second resolution, years clamped to 1980–2107). */
function dosStamp(d) {
  const date = d instanceof Date && !Number.isNaN(d.getTime()) ? d : new Date();
  const y = date.getFullYear();
  if (y < 1980) return { time: 0, date: (1 << 5) | 1 };
  const year = Math.min(y, 2107) - 1980;
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: (year << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/**
 * Same order; later duplicates (case-insensitive) get "-2", "-3"… before the extension.
 * @param {string[]} names
 * @returns {string[]}
 */
export function uniqueNames(names) {
  const seen = new Set();
  return names.map((name) => {
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    let candidate = name;
    for (let i = 2; seen.has(candidate.toLowerCase()); i++) candidate = `${stem}-${i}${ext}`;
    seen.add(candidate.toLowerCase());
    return candidate;
  });
}

const enc = new TextEncoder();
const FLAG_UTF8 = 0x0800;
const VERSION = 20; // 2.0: stored files, folders

/**
 * The archive as consecutive chunks (local header + data per entry, then the central directory and end
 * record), so a caller can build `new Blob(parts)` without one more full copy. Names must be non-empty and
 * unique. `data` is a Uint8Array, or any Blob part when its `crc` and `size` are supplied: the browser then
 * keeps the bytes in blob storage and the JS heap never holds the whole archive (bulk card export on iOS).
 * @param {{name: string, data: Uint8Array|Blob, date?: Date, crc?: number, size?: number}[]} entries
 * @returns {Array<Uint8Array|Blob>}
 * @throws {Error} on empty/duplicate names, bad data, or an archive over 4 GiB / 65,535 entries
 */
export function zipParts(entries) {
  const parts = [];
  const central = [];
  const names = new Set();
  let offset = 0;
  for (const e of entries) {
    const name = String(e?.name ?? '');
    if (!name) throw new Error('ZIP: اسم الملف فارغ');
    if (names.has(name)) throw new Error(`ZIP: اسم ملف مكرر (duplicate): ${name}`);
    names.add(name);
    const bytes = e.data instanceof Uint8Array;
    const pre = Number.isInteger(e.size) && e.size >= 0 && Number.isInteger(e.crc) && e.crc >= 0 && e.crc <= 0xFFFFFFFF;
    if (!bytes && !(pre && e.data != null && typeof e.data === 'object')) throw new Error('ZIP: data must be a Uint8Array (or a Blob with crc and size)');
    if (bytes && pre && e.size !== e.data.length) throw new Error('ZIP: size does not match data');
    const nameBytes = enc.encode(name);
    const crc = pre ? e.crc >>> 0 : crc32(e.data);
    const size = bytes ? e.data.length : e.size;
    const { time, date } = dosStamp(e.date);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, VERSION, true);
    lv.setUint16(6, FLAG_UTF8, true);
    lv.setUint16(8, 0, true); // method: stored
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, VERSION, true); // made by (MS-DOS attributes)
    cv.setUint16(6, VERSION, true); // needed to extract
    cv.setUint16(8, FLAG_UTF8, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    // extra, comment, disk start, internal attrs, external attrs: 0
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    parts.push(local, e.data);
    central.push(cd);
    offset += local.length + size;
    if (offset > 0xFFFFFFFF) throw new Error('ZIP: الملف أكبر من ٤ غيغابايت');
  }
  if (central.length > 0xFFFF) throw new Error('ZIP: عدد الملفات كبير جداً');
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  return [...parts, ...central, end];
}

/**
 * The whole store-only archive in one buffer.
 * @param {{name: string, data: Uint8Array, date?: Date}[]} entries
 * @returns {Uint8Array}
 */
export function createZip(entries) {
  for (const e of entries) if (!(e?.data instanceof Uint8Array)) throw new Error('ZIP: data must be a Uint8Array');
  const parts = zipParts(entries);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
