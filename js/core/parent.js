// Parent portal core: the read-only snapshot of one child, its ids/key derived from the child's card text, and its
// encryption. Pure (Web Crypto only), shared by the app (publisher) and the parent portal (parent/).
import { b64urlEncode, b64urlDecode, sha256Hex } from './sync-crypto.js';
import { parseStudentQr, cleanQrName } from './qr-payload.js';
import { sessionDays, presenceIndex, studentStats, dayStatus } from './attendance.js';
import { topAttendees } from './honor.js';
import { monthOf, monthRange, shiftMonth, monthLabel, datesInRange } from './dates.js';

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Plaintext cap of a snapshot (bytes of its JSON). The server takes up to 20000 base64url characters (about 14.9 KB
 * of plaintext), so 12 KB leaves room. */
export const SNAPSHOT_MAX_BYTES = 12 * 1024;
/** Longest child photo kept in a snapshot (characters of its data URL): a 96 px thumbnail is about 3–5 KB. */
export const PHOTO_MAX_CHARS = 7000;

/** A child photo a snapshot may carry: a short `data:image/(webp|jpeg|png);base64,` URL. @param {unknown} v */
export function isSnapshotPhoto(v) {
  return typeof v === 'string' && v.length <= PHOTO_MAX_CHARS && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(v);
}


/**
 * One month of the snapshot, computed exactly as the student page does.
 * @param {import('../types.js').Student} student
 * @param {import('../types.js').MonthRef} month
 * @param {number} off Hijri offset (0 for Gregorian)
 */
function monthBlock(student, month, off, today, pre) {
  const range = monthRange(month, off);
  const st = studentStats(student, [], range, today, pre);
  const mine = pre.idx.get(student.id) || new Set();
  const days = datesInRange(range.start, range.end).map((d) => {
    const s = dayStatus(student, d, mine, pre.sess, today);
    return { d, s: s === 'present' ? 'p' : s === 'absent' ? 'a' : 'n' };
  });
  return {
    key: `${month.cal}-${month.y}-${String(month.m).padStart(2, '0')}`,
    title: monthLabel(month),
    days,
    present: st.presentCount,
    sessions: st.presentCount + st.absentCount,
    rate: st.rate,
    streak: st.longestStreak,
  };
}

/**
 * The group-wide part of every snapshot, computed once for a publisher run: calendar, the two months and their ranges,
 * session days and the presence index, the month's honor board and full ranking. Pass it as buildSnapshot's second
 * argument; the snapshots are deep-equal to the ones built without it.
 * @param {{students: import('../types.js').Student[], records: import('../types.js').Attendance[], settings: any,
 *   today: string}} p
 */
export function makeSnapshotContext({ students, records, settings, today }) {
  const cal = settings.primaryCalendar === 'greg' ? 'greg' : 'hijri';
  const offset = Number(settings.hijriOffset) || 0;
  const off = cal === 'hijri' ? offset : 0;
  const cur = monthOf(today, cal, off);
  const pre = { sess: sessionDays(records), idx: presenceIndex(records) };
  const range = monthRange(cur, off);
  const everyone = topAttendees(students, records, range, Infinity);
  const board = topAttendees(students, records, range);
  const logo = typeof settings.mosqueLogo === 'string' && settings.mosqueLogo.startsWith('data:image/') ? settings.mosqueLogo : '';
  return {
    cal, offset, off, today, pre, logo,
    months: [cur, shiftMonth(cur, -1)],
    honorTitle: `لوحة الشرف — ${monthLabel(cur)}`,
    mosque: settings.mosqueName || '',
    rankById: new Map(everyone.map((x) => [x.student.id, x.rank])),
    attendees: everyone.length,
    board,
    rows: board.map((x) => ({ name: x.student.name, n: x.count })),
  };
}

/**
 * The parent-page snapshot of `student`: current and previous month plus the month's honor board.
 * `settings.mosqueLogo` is used only when it is a `data:image/` URL string (the caller converts a Blob).
 * `honor.rank` is the child's rank for the month; a child with zero days gets attendees + 1.
 * `photo` (since 1.10): the child's small thumbnail as a data URL (isSnapshotPhoto), kept first: over 12 KB the logo
 * goes first, then honor rows from the end (the child's own row is kept). A snapshot without `photo` (older apps, a
 * student without a photo) shows the initials avatar.
 * With a context (makeSnapshotContext of the same students, records, settings and today) only `student` and `now`
 * are read from the first argument.
 * @param {{student: import('../types.js').Student, students?: import('../types.js').Student[],
 *   records?: import('../types.js').Attendance[], settings?: any, today?: string, now?: number, photo?: string}} p
 * @param {ReturnType<typeof makeSnapshotContext>} [ctx]
 */
export function buildSnapshot({ student, students, records, settings, today, now = Date.now(), photo = '' }, ctx) {
  const c = ctx || makeSnapshotContext({ students, records, settings, today });
  const months = c.months.map((m) => monthBlock(student, m, c.off, c.today, c.pre));
  // studentStats ignores `records` when `pre` is given.
  const rank = c.rankById.get(student.id) ?? c.attendees + 1;
  const rows = c.rows.map((r) => ({ ...r }));
  const snap = {
    v: 1,
    name: student.name,
    halaqa: student.halaqa || '',
    mosque: c.mosque,
    cal: c.cal,
    offset: c.offset,
    months,
    honor: { title: c.honorTitle, rows, rank },
    at: now,
  };
  if (isSnapshotPhoto(photo)) snap.photo = photo;
  const size = (o) => enc.encode(JSON.stringify(o)).length;
  if (c.logo && size({ ...snap, logo: c.logo }) <= SNAPSHOT_MAX_BYTES) return { ...snap, logo: c.logo };
  // Ties can make the board longer than its limit: trim from the end, keeping the child's own row.
  const ownIdx = c.board.findIndex((x) => x.student.id === student.id);
  let end = rows.length;
  while (size(snap) > SNAPSHOT_MAX_BYTES && end > 0) {
    end--;
    if (end === ownIdx) continue;
    rows.splice(end, 1);
  }
  return snap;
}

/** Prefix of the card key material (a new prefix would give every child new ids). */
const CARD_MATERIAL = 'fajr-parent-v2|';

/**
 * Server id and AES-128 key of one child's snapshot, from the text of the child's card QR alone (`FAJR1|<id>|<name>`):
 * HKDF-SHA256 over the UTF-8 of `'fajr-parent-v2|' + id + '|' + cleanName`, empty salt, info 'pid' and info 'key',
 * 16 bytes each. `cleanName` is the name exactly as the door scanner reads it from the printed card (cleanQrName), so
 * the publisher (raw student name) and the portal (name scanned from the card) get the same ids. The name is in it on
 * purpose: the 6-character id alone could be enumerated against the public GET. A rename gives new ids.
 * @param {string} id the student id
 * @param {string} name the student name (raw or already cleaned: cleaning is idempotent)
 * @returns {Promise<{pid: string, pkey: string, pkeyBytes: Uint8Array}>} pid / pkey are base64url (22 chars)
 */
export async function cardParentIds(id, name) {
  const subtle = globalThis.crypto.subtle;
  const material = enc.encode(`${CARD_MATERIAL}${id}|${cleanQrName(String(name ?? ''))}`);
  const base = await subtle.importKey('raw', material, 'HKDF', false, ['deriveBits']);
  const derive = async (info) => new Uint8Array(await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode(info) }, base, 128));
  const [pidBytes, pkeyBytes] = await Promise.all([derive('pid'), derive('key')]);
  return { pid: b64urlEncode(pidBytes), pkey: b64urlEncode(pkeyBytes), pkeyBytes };
}

/**
 * The student card QR text (`FAJR1|<id>|<name>`) as the door scanner reads it: `{id, name}` with the cleaned name,
 * or null for anything else.
 */
export const parseCardQr = parseStudentQr;

/**
 * The portal's link (the one link a supervisor shares): the app's base URL + `parent/`, with `#s=<server>` only when
 * the group's server is not the default one (a self-hosted mosque).
 * @param {string} site the app's base URL (the folder of index.html)
 * @param {string} [server] the group's sync server
 * @param {string} [defaultServer] the default server
 * @returns {string}
 */
export function portalUrl(site, server, defaultServer) {
  const norm = (u) => String(u || '').replace(/\/+$/, '');
  const url = new URL('parent/', String(site).replace(/\/*$/, '/')).href;
  return server && norm(server) !== norm(defaultServer) ? `${url}#s=${encodeURIComponent(server)}` : url;
}

/**
 * The portal link as short text for print: no scheme, no `www.`, no hash and no trailing slash.
 * @param {string} url
 * @returns {string}
 */
export function portalShortText(url) {
  return String(url).split('#')[0].replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '');
}

const aesKey = (pkey) => globalThis.crypto.subtle.importKey(
  'raw', typeof pkey === 'string' ? b64urlDecode(pkey) : pkey, 'AES-GCM', false, ['encrypt', 'decrypt']);

/**
 * AES-128-GCM, random 12-byte IV: base64url(iv || ciphertext).
 * @param {string|Uint8Array} pkey @param {object} obj @returns {Promise<string>}
 */
export async function encryptSnapshot(pkey, obj) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(pkey), enc.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv, 0);
  out.set(ct, 12);
  return b64urlEncode(out);
}

/**
 * @param {string|Uint8Array} pkey @param {string} data @returns {Promise<any>}
 * @throws on a wrong key or tampered / malformed data
 */
export async function decryptSnapshot(pkey, data) {
  try {
    const bytes = b64urlDecode(data);
    if (bytes.length < 12 + 16) throw new Error('short');
    const pt = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, await aesKey(pkey), bytes.subarray(12));
    return JSON.parse(dec.decode(pt));
  } catch {
    throw new Error('decrypt');
  }
}

/**
 * Content hash of a snapshot, ignoring its `at` stamp, so an unchanged child is never re-uploaded.
 * @param {object} obj @returns {Promise<string>}
 */
export function snapshotHash(obj) {
  const { at, ...rest } = /** @type {any} */ (obj);
  return sha256Hex(JSON.stringify(rest));
}

/**
 * The content tag the server compares (its `parent.tag`): base64url of the first 16 bytes of
 * HMAC-SHA256(pkey, snapshotHash). Equal content gives an equal tag on every supervisor's device, so an identical
 * upload writes nothing; keyed by the child's key, it tells the server nothing about the content.
 * @param {Uint8Array} pkeyBytes @param {string} hash snapshotHash of the snapshot @returns {Promise<string>}
 */
export async function snapshotTag(pkeyBytes, hash) {
  const subtle = globalThis.crypto.subtle;
  const k = await subtle.importKey('raw', pkeyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await subtle.sign('HMAC', k, enc.encode(hash)));
  return b64urlEncode(mac.subarray(0, 16));
}
