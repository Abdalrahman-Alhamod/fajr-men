// Deterministic joins of two versions of one synced record, and the hybrid clock for `updatedAt`.
//
// Every join is commutative and idempotent, and joining the result with either input returns the result, so a
// write-back stops after one round. A join that derives a field (attendance `time`, student `aliases`, a student
// kept over a newer card stub) returns a record that can differ from both inputs; it then gets `updatedAt = max + 1`
// so the server, which keeps a key only when the incoming `updatedAt` is strictly greater, takes it.
//
// Associativity. joinSetting, joinPhoto and joinReset pick one input by a total order, so they are associative.
// joinAttendance, joinStudent and joinDay cannot be, with the +1 write-back: with a = (05:10, 100),
// b = (05:12, 200), c = (05:11, 150), join(join(a, b), c) is (05:10, 201) (joining (05:10, 201) with c changes
// nothing), but join(b, c) is already (05:11, 201), so join(a, join(b, c)) differs from both and becomes
// (05:10, 202). The stamp records how many derivations happened, which depends on the order. Attendance also
// depends on the order through tombstones: a cancel between two live scans hides the first time from the join
// that sees the cancel first, and a record carries no history to tell otherwise.
// What holds instead, and what the tests check:
//   - the result is never older than an input: its (updatedAt, canonical) is at least the larger input's, and
//     strictly larger when it differs from both;
//   - join(r, a) = join(r, b) = r for r = join(a, b);
//   - derived fields only move one way (time earlier, aliases larger, a card stub replaced), so repeated
//     exchanges stop; devices that exchange their versions end with the same record, whatever the order;
//   - when stamps are not adjacent and no tombstone sits between two live versions, every order reaches the same
//     fields; only `updatedAt` can differ, and the next exchange keeps the larger one.
// The sync engine must therefore write a joined result back whenever it differs from the incoming version (with
// updatedAt > the incoming one), not only when the join bumped it: on an `updatedAt` tie the server keeps its
// row while the clients' tie-break can pick the other one.

import { todayYmd } from './dates.js';

/**
 * JSON with the keys of every object sorted (undefined values dropped, arrays kept in order): the tie-break key.
 * @param {unknown} v
 * @returns {string}
 */
export function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonical(x))).join(',')}]`;
  const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
}

/**
 * The newer of two versions: the larger `updatedAt`; on a tie the larger `canonical()` (null loses).
 * @template T
 * @param {T|null} a
 * @param {T|null} b
 * @returns {T|null}
 */
export function pickNewer(a, b) {
  if (!a) return b ?? null;
  if (!b) return a;
  const ua = Number(a.updatedAt) || 0, ub = Number(b.updatedAt) || 0;
  if (ua !== ub) return ua > ub ? a : b;
  return canonical(a) >= canonical(b) ? a : b;
}

// r is built from the winner of a and b: when it equals neither, it is newer than both.
function writeBack(r, a, b) {
  if (r === a || r === b) return r;
  const c = canonical(r);
  if (c === canonical(a) || c === canonical(b)) return r;
  return { ...r, updatedAt: Math.max(Number(a.updatedAt) || 0, Number(b.updatedAt) || 0) + 1 };
}

// The earlier of two values, an empty one never winning ('HH:MM' and Ymd compare as strings).
const earliest = (x, y) => (!x ? (y || x) : !y ? x : x <= y ? x : y);

/**
 * Two versions of one attendance record: the newer wins; when both are live the earliest non-empty `time` is
 * kept (two phones scanning the same student keep the real arrival time).
 * @param {import('../types.js').Attendance|null} a
 * @param {import('../types.js').Attendance|null} b
 * @returns {import('../types.js').Attendance|null}
 */
export function joinAttendance(a, b) {
  if (!a || !b) return a || b || null;
  const w = pickNewer(a, b), l = w === a ? b : a;
  let r = w;
  if (!w.deleted && !l.deleted) {
    const time = earliest(w.time, l.time);
    if (time !== w.time) r = { ...w, time };
  }
  return writeBack(r, a, b);
}

// A student made by scanning a card this phone did not know yet (repo.recordScan): name and registration day only.
// Any edit by the user clears the mark.
const isStub = (s) => s.fromCard === true;

/**
 * The `updatedAt` of a card stub: below every real version, so the server (newer strictly wins) never lets a stub
 * replace a student another phone already pushed; the stub's phone then pulls the real record and the join repairs
 * it. The stub's own push only lands when the group has no version of that student at all.
 */
export const STUB_STAMP = 1;

/**
 * Two versions of one student (synced without `photo`): the newer wins, with its `registeredOn` and `mergedInto`;
 * the sorted union of `aliases` is kept, whichever side is a tombstone. A card stub (`fromCard`) never wins over a
 * real version, whatever the stamps: a live real version is kept as it is; a deleted one (not merged) comes back
 * to life as a card scan does on a phone that has it (registered on the stub's day); a merged one stays merged.
 * When the result is not simply the newer version it gets `max + 1`, so the server takes it over the stub.
 * @param {object|null} a
 * @param {object|null} b
 * @returns {object|null}
 */
export function joinStudent(a, b) {
  if (!a || !b) return a || b || null;
  const top = pickNewer(a, b);
  const stubA = isStub(a), stubB = isStub(b);
  const w = stubA !== stubB ? (stubA ? b : a) : top;
  const l = w === a ? b : a;
  let r = w;
  if (w !== top && w.deleted && !w.mergedInto) {
    const { mergedInto: _m, ...rest } = w;
    r = { ...rest, deleted: false, registeredOn: l.registeredOn };
  }
  const own = new Set(w.aliases || []);
  const all = new Set([...own, ...(l.aliases || [])]);
  if (all.size > own.size) r = { ...r, aliases: [...all].sort() };
  if (w !== top) return { ...r, updatedAt: Math.max(Number(a.updatedAt) || 0, Number(b.updatedAt) || 0) + 1 };
  return writeBack(r, a, b);
}

/**
 * Two versions of one synced settings key `{key, value, updatedAt}`: the newer wins.
 * @param {{key: string, value: unknown, updatedAt: number}|null} a
 * @param {{key: string, value: unknown, updatedAt: number}|null} b
 */
export function joinSetting(a, b) {
  return pickNewer(a, b);
}

/**
 * Two versions of one student photo `{id, photoAt, dataUrl|null}`: the larger `photoAt`, then canonical.
 * @param {{id: string, photoAt: number, dataUrl: string|null}|null} a
 * @param {{id: string, photoAt: number, dataUrl: string|null}|null} b
 */
export function joinPhoto(a, b) {
  if (!a || !b) return a || b || null;
  if (a.photoAt !== b.photoAt) return a.photoAt > b.photoAt ? a : b;
  return canonical(a) >= canonical(b) ? a : b;
}

/**
 * Two `resetAt` values: the later (null: none).
 * @param {number|null} a
 * @param {number|null} b
 * @returns {number|null}
 */
export function joinReset(a, b) {
  if (a == null) return b ?? null;
  if (b == null) return a;
  return Math.max(a, b);
}

/**
 * Two versions of one day bundle `{date, entries: {studentId: Attendance}}`: joinAttendance per entry (so the
 * write-back bump is per entry).
 * @param {{date: string, entries: Object<string, import('../types.js').Attendance>}|null} a
 * @param {{date: string, entries: Object<string, import('../types.js').Attendance>}|null} b
 */
export function joinDay(a, b) {
  if (!a || !b) return a || b || null;
  const ea = a.entries || {}, eb = b.entries || {};
  const entries = {};
  for (const k of [...new Set([...Object.keys(ea), ...Object.keys(eb)])].sort()) {
    entries[k] = joinAttendance(ea[k] ?? null, eb[k] ?? null);
  }
  return { date: a.date, entries };
}

/**
 * The reset rule while synced: an attendance record goes when it was created before `resetAt` and its day is not
 * after the reset's local day. A scan from a later day is kept even when the clock of the phone that made it is
 * behind (its `createdAt` can then be lower than the reset); on the reset day itself only `createdAt` decides, so
 * a reset is best made outside a session.
 * @param {number|null} resetAt
 * @returns {(rec: {date: string, createdAt: number}) => boolean} true: dropped
 */
export function resetDrops(resetAt) {
  if (resetAt == null) return () => false;
  const day = todayYmd(new Date(resetAt));
  return (rec) => (Number(rec.createdAt) || 0) < resetAt && !(String(rec.date) > day);
}

/**
 * Hybrid clock: the next `updatedAt` for a local edit, `max(now, last + 1)`; stored in `state.last`. A phone with
 * a slow clock still stamps after everything it has seen.
 * @param {{last: number}} state
 * @param {number} [now]
 * @returns {number}
 */
export function nextStamp(state, now = Date.now()) {
  const s = Math.max(now, (Number(state.last) || 0) + 1);
  state.last = s;
  return s;
}

/**
 * Remember a stamp seen on a pulled record: `state.last = max(state.last, ts)`.
 * @param {{last: number}} state
 * @param {number} ts
 */
export function observeStamp(state, ts) {
  if (Number.isFinite(ts)) state.last = Math.max(Number(state.last) || 0, ts);
}
