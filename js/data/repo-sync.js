// The repository's sync side (spec §5.3, §5.6): sync state, outbox, the plaintext records pushed to the group
// (readForPush), the merge of pulled records (applyRemote) and the first upload (queueAll). Re-exported by
// repo.js (call these as `repo.*`); the mutations themselves queue their keys in repo.js (syncIn).
//
// Local keys: `student:<id>`, `photo:<id>`, `day:<ymd>`, `setting:<name>`, `reset:`.
// Records ({kind, id, updatedAt, payload}):
//   student  the student without `photo`/`photoAt`                          updatedAt = student.updatedAt
//   photo    {id, photoAt, dataUrl|null}                                     updatedAt = photoAt
//   day      {date, entries: {studentId: Attendance without id/date/studentId}} (tombstones included; the three
//            fields are rebuilt from the key and the day on apply)            updatedAt = largest entry updatedAt
//   setting  {key, value, updatedAt} (the logo as a data URL)                updatedAt = the key's stamp
//   reset    {resetAt}                                                       updatedAt = resetAt
//
// Convergence (spec §5.3 "How joined results converge"): applyRemote joins each pulled record with the local one
// (core/sync-join) and, when the result differs from what was pulled, queues the key AND makes the local version
// strictly newer than the pulled one (the server keeps its row on an updatedAt tie, so a tie would never converge).
// A setting never changed while synced has no stamp: it counts as absent in the join (a device joining a group takes
// the group's settings) and is pushed with updatedAt 1 (the oldest a server accepts).
// A scanner (it may push only `day` records) does not join student, photo and setting records: it takes the pulled
// one as it is and never queues it back (it could not push it). Days are joined as everywhere.

import { _internal as I } from './repo.js';
import { req } from './db.js';
import { canonical, joinStudent, joinSetting, joinPhoto, joinReset, joinDay, resetDrops } from '../core/sync-join.js';
import { isValidYmd } from '../core/dates.js';
import { isStudentId } from '../core/ids.js';
import { isLogoDataUrl, isPhotoDataUrl, isPhotoDisplay, cleanPhotoDisplay, isStudentRecord, isAttendanceRecord } from '../core/backup.js';
import { isValidCountryCode, cleanTemplates } from '../core/whatsapp.js';
import { isPerImage, cleanPerImage } from '../core/pages.js';
import { isSocialLinks, cleanSocialLinks } from '../core/social.js';

const STORES = ['students', 'attendance', 'settings', 'meta', 'outbox'];
// Push order: a student before its photo and its days, so a device pulling in pages meets the student first.
const KIND_ORDER = { reset: 0, student: 1, setting: 2, day: 3, photo: 4 };
const PENDING_PHOTO = 'pending-photo:'; // meta rows: a photo pulled before its student
const ENDED = 'sync-ended'; // meta row: {reason, at} after the server ended this device's sync
// meta row: {resetAt} the latest `reset` row pulled from the group. On a member the group's reset is authoritative:
// it replaces the local resetAt (even when lower) and is the only reset that filters pulled attendance (none
// pulled yet: nothing is filtered).
const GROUP_RESET = 'group-reset';
// meta row: {group, at, hashes: {pid: hash}} of the parent-page publisher (data/parent-publish.js). Device-local, never
// synced; it belongs to the group, so leaving the group clears it.
const PARENT_PUBLISH = 'parent-publish';

// Shape check and cleaning of a pulled setting value (null: refused).
const SETTINGS = {
  mosqueName: (v) => (typeof v === 'string' ? { v } : null),
  primaryCalendar: (v) => (v === 'hijri' || v === 'greg' ? { v } : null),
  hijriOffset: (v) => (v === -1 || v === 0 || v === 1 ? { v } : null),
  countryCode: (v) => (isValidCountryCode(v) ? { v } : null),
  messageTemplates: (v) => (v == null || (typeof v === 'object' && !Array.isArray(v)) ? { v: cleanTemplates(v) } : null),
  photoDisplay: (v) => (isPhotoDisplay(v) ? { v: cleanPhotoDisplay(v) } : null),
  studentsPerImage: (v) => (isPerImage(v) ? { v: cleanPerImage(v) } : null),
  socialLinks: (v) => (isSocialLinks(v) ? { v: cleanSocialLinks(v) } : null),
  mosqueLogo: (v) => (v === null || isLogoDataUrl(v) ? { v } : null),
};

const parseKey = (key) => {
  const i = String(key).indexOf(':');
  return i < 0 ? { kind: '', id: '' } : { kind: key.slice(0, i), id: key.slice(i + 1) };
};
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (Number.isFinite(v) ? v : 0);
const stripPhoto = ({ photo: _p, photoAt: _a, ...rest }) => rest;
// The version of a student's photo: `photoAt`, or for a photo stored before v2 (no photoAt) the student's
// updatedAt, the latest the photo can have changed. 0: never had a photo.
const photoStamp = (st) => (st.photoAt != null ? num(st.photoAt) : st.photo instanceof Blob ? num(st.updatedAt) : 0);
const same = (a, b) => canonical(a) === canonical(b);

// ---------- state and outbox ----------

/**
 * The parent-page publisher's bookkeeping (data/parent-publish.js), or null.
 * @returns {Promise<{group: string, at: number, hashes: Record<string, string>, refused?: string[]}|null>}
 */
export async function getParentPublish() {
  const row = await I.tx(['meta'], 'readonly', (t) => req(t.objectStore('meta').get(PARENT_PUBLISH)));
  if (!row) return null;
  const { key: _k, ...v } = row;
  return v;
}

/**
 * Store the parent-page publisher's bookkeeping, only while sync is on with the same `group` (a leave or another
 * group meanwhile wins: nothing is written). True when written.
 * @param {{group: string, at: number, hashes: Record<string, string>, refused?: string[]}} v
 * @returns {Promise<boolean>}
 */
export function setParentPublish(v) {
  return I.tx(['meta'], 'readwrite', async (t) => {
    const meta = t.objectStore('meta');
    if ((await req(meta.get('sync')))?.group !== v.group) return false;
    await req(meta.put({ ...v, key: PARENT_PUBLISH }));
    return true;
  });
}

/**
 * This device's sync state, or null when sync is off.
 * @returns {Promise<import('../types.js').SyncState|null>}
 */
export async function getSyncState() {
  const row = await I.tx(['meta'], 'readonly', (t) => req(t.objectStore('meta').get('sync')));
  if (!row) return null;
  const { key: _k, ...state } = row;
  return state;
}

/**
 * Change the sync state (a patch merged into the stored one), or remove it with null: sync stops, the outbox, the
 * settings stamps and the photos waiting for their student are cleared (local data and the clock are kept).
 * Removing with `ended` (the server ended this device's membership) leaves a marker (getSyncEnded) that stays
 * until dismissed or until a new state is stored. A patch that turns a main into a member seeds the group's reset
 * (meta `group-reset`) from the local resetAt.
 * @param {Partial<import('../types.js').SyncState>|null} patch
 * @param {{ended?: 'removed'|'group_deleted'}} [opts]
 * @returns {Promise<void>}
 */
export async function setSyncState(patch, { ended } = {}) {
  const on = await I.tx(['meta', 'outbox', 'settings'], 'readwrite', async (t) => {
    const meta = t.objectStore('meta');
    if (patch === null) {
      await req(meta.delete('sync'));
      if (ended) await req(meta.put({ key: ENDED, reason: ended, at: Date.now() }));
      await req(t.objectStore('outbox').clear());
      // Settings stamps and waiting photos belong to the group left: kept, they would beat a new group's values.
      await req(meta.delete('stamps'));
      await req(meta.delete(IDBKeyRange.bound(PENDING_PHOTO, PENDING_PHOTO + '\uffff')));
      await req(meta.delete(GROUP_RESET));
      await req(meta.delete(PARENT_PUBLISH));
      return false;
    }
    const cur = await req(meta.get('sync'));
    if (!cur) { // creating or joining a group again
      await req(meta.delete(ENDED));
      await req(meta.delete(GROUP_RESET));
      await req(meta.delete(PARENT_PUBLISH));
    } else if (cur.role === 'main' && patch.role && patch.role !== 'main') {
      const box = t.objectStore('outbox');
      if (await req(box.get('reset:'))) {
        // Its last reset was never sent, so it is not the group's: drop it (the server refuses it from a non-main),
        // forget the group reset and pull again from seq 0, where the group's own reset row is adopted.
        await req(box.delete('reset:'));
        await req(meta.delete(GROUP_RESET));
        patch = { ...patch, lastSeq: 0 };
      } else await seedGroupReset(t);
    }
    await req(meta.put({ ...(cur || {}), ...patch, key: 'sync' }));
    return true;
  });
  I.setSyncFlag(on);
  I.postSync();
}

// Demoted from main (to member or scanner): the group's reset is the one this device held as main (it pushed it), so
// non-main filtering starts from it. Promoted (→ main): nothing to do, a main joins resets with its own.
async function seedGroupReset(t) {
  const meta = t.objectStore('meta');
  const resetAt = (await I.readSettingsIn(t)).resetAt;
  if (resetAt != null) await req(meta.put({ key: GROUP_RESET, resetAt }));
  else await req(meta.delete(GROUP_RESET));
}

/**
 * This device is a scanner (the server refused a push with 403 forbidden_kind, or reported the role): in ONE
 * transaction, drop every queued key that is not a `day:` and store the role `scanner`. It is a demotion when edits
 * were dropped (a scanner never queues them): those edits are cancelled, and the pull restarts from
 * seq 0 so the group's version of each dropped key comes back and replaces the local one (a scanner takes pulled
 * student, photo and setting records as they are). Nothing dropped: only the role is stored. Nothing happens
 * unless the stored state is still `state`'s group and token.
 * @param {{group: string, token: string}} state
 * @returns {Promise<{dropped: string[], demoted: boolean}>}
 */
export async function dropRefusedEdits(state) {
  const res = await I.tx(['meta', 'outbox', 'settings'], 'readwrite', async (t) => {
    const meta = t.objectStore('meta');
    const cur = await req(meta.get('sync'));
    if (!cur || cur.group !== state?.group || cur.token !== state?.token) return null;
    const box = t.objectStore('outbox');
    const dropped = [];
    for (const { key } of await req(box.getAll())) {
      if (parseKey(key).kind === 'day') continue;
      await req(box.delete(key));
      dropped.push(key);
    }
    // Only days are ever queued on a scanner (repo.js syncIn), so anything else here was queued before this device
    // knew it is a scanner (even when the role was stored meanwhile, e.g. from the device list): a demotion.
    const demoted = dropped.length > 0;
    if (cur.role === 'main') {
      // A reset that was never sent is not the group's: forget it, the pull from 0 brings the group's own. Otherwise
      // the group's reset is the one this main pushed (seedGroupReset).
      if (dropped.includes('reset:')) await req(meta.delete(GROUP_RESET));
      else await seedGroupReset(t);
    }
    await req(meta.put({ ...cur, role: 'scanner', ...(demoted ? { lastSeq: 0 } : {}), key: 'sync' }));
    return { dropped: dropped.sort(), demoted };
  });
  if (res) I.postSync();
  return res ?? { dropped: [], demoted: false };
}

/**
 * Why sync ended without the user leaving (the server removed this device or its group), or null.
 * @returns {Promise<{reason: 'removed'|'group_deleted', at: number}|null>}
 */
export async function getSyncEnded() {
  const row = await I.tx(['meta'], 'readonly', (t) => req(t.objectStore('meta').get(ENDED)));
  return row ? { reason: row.reason, at: row.at } : null;
}

/**
 * Forget the marker left by setSyncState(null, {ended}).
 * @returns {Promise<void>}
 */
export async function clearSyncEnded() {
  await I.tx(['meta'], 'readwrite', (t) => req(t.objectStore('meta').delete(ENDED)));
}

/**
 * The keys waiting to be pushed, in push order (reset, students, settings, days, photos; then by stamp).
 * @returns {Promise<import('../types.js').OutboxEntry[]>}
 */
export async function listOutbox() {
  const all = await I.tx(['outbox'], 'readonly', (t) => req(t.objectStore('outbox').getAll()));
  const order = (e) => KIND_ORDER[parseKey(e.key).kind] ?? 9;
  return all
    .map(({ key, stamp }) => ({ key, stamp }))
    .sort((a, b) => order(a) - order(b) || a.stamp - b.stamp || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * Remove pushed keys from the outbox: each key only when its stored stamp is still the pushed one (a change made
 * meanwhile stays queued).
 * @param {import('../types.js').OutboxEntry[]} entries
 * @returns {Promise<void>}
 */
export async function ackOutbox(entries) {
  if (!Array.isArray(entries) || !entries.length) return;
  await I.tx(['outbox'], 'readwrite', async (t) => {
    const box = t.objectStore('outbox');
    for (const e of entries) {
      const cur = await req(box.get(String(e.key)));
      if (cur && cur.stamp === e.stamp) await req(box.delete(cur.key));
    }
  });
}

/**
 * Queue every synced record (first upload, merge restore). One transaction; attendance records are never loaded
 * (the dates come from the `date` index).
 * @returns {Promise<number>} keys queued (0 with sync off)
 */
export function queueAll() {
  return I.tx(STORES, 'readwrite', async (t) => {
    const s = await I.syncIn(t);
    const n = await I.queueAllIn(t, s);
    await s.done();
    return n;
  });
}

// ---------- push ----------

/**
 * The plaintext record of a local key, as pushed (see the table at the top of this file), or null when there is
 * nothing to push (unknown key, empty day, no photo ever, no reset, device-local setting).
 * @param {string} key
 * @returns {Promise<{kind: string, id: string, updatedAt: number, payload: object}|null>}
 */
export async function readForPush(key) {
  const { kind, id } = parseKey(key);
  const rec = await I.tx(['students', 'attendance', 'settings', 'meta'], 'readonly', async (t) => {
    if (kind === 'student' || kind === 'photo') {
      const st = await req(t.objectStore('students').get(id));
      if (!st) return null;
      if (kind === 'student') return { kind, id, updatedAt: st.updatedAt, payload: stripPhoto(st) };
      if (!(st.photo instanceof Blob) && st.photoAt == null) return null;
      const photoAt = Math.max(1, photoStamp(st));
      return { kind, id, updatedAt: photoAt, payload: { id, photoAt, dataUrl: st.photo instanceof Blob ? st.photo : null } };
    }
    if (kind === 'day') {
      if (!isValidYmd(id)) return null;
      const recs = await req(t.objectStore('attendance').index('date').getAll(id));
      if (!recs.length) return null;
      const entries = {};
      // Compact: id, date and studentId follow from the day and the entry's key (a big day stays under the cap).
      for (const r of recs.sort((a, b) => (a.studentId < b.studentId ? -1 : 1))) {
        const { id: _i, date: _d, studentId: _s, ...rest } = r;
        entries[r.studentId] = rest;
      }
      return { kind, id, updatedAt: Math.max(...recs.map((r) => num(r.updatedAt))), payload: { date: id, entries } };
    }
    if (kind === 'setting') {
      if (!I.SYNC_SETTING_KEYS.includes(id)) return null;
      const settings = await I.readSettingsIn(t);
      const updatedAt = Math.max(1, num((await I.stampsIn(t)).settings[id]));
      return { kind, id, updatedAt, payload: { key: id, value: settings[id] ?? null, updatedAt } };
    }
    if (kind === 'reset' && id === '') {
      const { resetAt } = await I.readSettingsIn(t);
      return resetAt == null ? null : { kind, id, updatedAt: resetAt, payload: { resetAt } };
    }
    return null;
  });
  if (!rec) return null;
  // Blob -> data URL after the transaction (FileReader is not an IDB request).
  if (kind === 'photo' && rec.payload.dataUrl instanceof Blob) {
    const url = await I.blobToDataUrl(rec.payload.dataUrl);
    if (!isPhotoDataUrl(url)) return null; // never push what applyRemote would refuse
    rec.payload.dataUrl = url;
  }
  if (kind === 'setting' && id === 'mosqueLogo') {
    const v = rec.payload.value;
    const url = v instanceof Blob ? await I.blobToDataUrl(v) : null;
    rec.payload.value = url !== null && isLogoDataUrl(url) ? url : null;
  }
  return rec;
}

// ---------- pull ----------

// A pulled item in the shape the joins use, checked (null: refused and skipped). Students and day entries follow
// the rules of a backup file (core/backup isStudentRecord / isAttendanceRecord): a malformed one is never stored,
// so a later backup always validates. Data URLs are decoded here, before the write transaction.
function prepare(item) {
  if (!isObj(item) || !isObj(item.payload)) return null;
  const { kind, payload: p } = item;
  const id = String(item.id ?? '');
  if (kind === 'reset') {
    return Number.isSafeInteger(p.resetAt) && p.resetAt > 0 ? { kind, key: 'reset:', resetAt: p.resetAt } : null;
  }
  if (kind === 'student') {
    if (!isStudentId(id) || p.id !== id || typeof p.name !== 'string' || !p.name.trim()) return null;
    const rec = stripPhoto(p);
    return isStudentRecord(rec) ? { kind, key: `student:${id}`, id, rec } : null;
  }
  if (kind === 'day') {
    if (!isValidYmd(id) || p.date !== id || !isObj(p.entries)) return null;
    const entries = {};
    for (const [sid, raw] of Object.entries(p.entries)) {
      if (!isObj(raw) || !isStudentId(sid)) continue;
      // Pushed compact (no id/date/studentId); a full entry must agree with its place.
      if ((raw.studentId !== undefined && raw.studentId !== sid) || (raw.date !== undefined && raw.date !== id)
        || (raw.id !== undefined && raw.id !== `${sid}_${id}`)) continue;
      const rec = { ...raw, id: `${sid}_${id}`, studentId: sid, date: id };
      if (isAttendanceRecord(rec)) entries[sid] = rec;
    }
    // The pushed day's updatedAt (the server row's) when the caller passes it: the write-back must beat it.
    const at = Number.isFinite(item.updatedAt) ? item.updatedAt : 0;
    return { kind, key: `day:${id}`, id, day: { date: id, entries }, at };
  }
  if (kind === 'setting') {
    const check = I.SYNC_SETTING_KEYS.includes(id) && p.key === id && Number.isFinite(p.updatedAt) ? SETTINGS[id](p.value) : null;
    if (!check) return null;
    const blob = id === 'mosqueLogo' && check.v !== null ? I.dataUrlToBlob(check.v) : null;
    if (id === 'mosqueLogo' && check.v !== null && !blob) return null;
    return { kind, key: `setting:${id}`, id, rec: { key: id, value: p.value, updatedAt: p.updatedAt }, value: blob ?? check.v };
  }
  if (kind === 'photo') {
    if (!isStudentId(id) || p.id !== id || !Number.isFinite(p.photoAt)) return null;
    if (p.dataUrl !== null && !isPhotoDataUrl(p.dataUrl)) return null;
    const blob = p.dataUrl === null ? null : I.dataUrlToBlob(p.dataUrl);
    if (p.dataUrl !== null && !blob) return null;
    return { kind, key: `photo:${id}`, id, rec: { id, photoAt: p.photoAt, dataUrl: p.dataUrl }, blob };
  }
  return null;
}

// The stamps a pulled item carries (all observed into the clock).
function stampsOf(it) {
  if (it.kind === 'reset') return [it.resetAt];
  if (it.kind === 'day') return [it.at, ...Object.values(it.day.entries).map((r) => r.updatedAt)];
  if (it.kind === 'photo') return [it.rec.photoAt];
  return [it.rec.updatedAt];
}

// Joins compare data URLs only on a stamp tie (rare). The local photo/logo data URLs needed for those ties are read
// before the write transaction (FileReader cannot run inside it), keyed by the stamp they belong to: inside the
// transaction one is used only when the local stamp is still the same (the same stamp means the same image).
async function tieUrls(items) {
  const photos = items.filter((it) => it.kind === 'photo');
  const logo = items.find((it) => it.kind === 'setting' && it.id === 'mosqueLogo');
  if (!photos.length && !logo) return new Map();
  const blobs = await I.tx(['students', 'settings', 'meta'], 'readonly', async (t) => {
    const out = [];
    for (const it of photos) {
      const st = await req(t.objectStore('students').get(it.id));
      if (st && st.photo instanceof Blob && photoStamp(st) === it.rec.photoAt) out.push([it.key, photoStamp(st), st.photo]);
    }
    if (logo) {
      const at = (await I.stampsIn(t)).settings.mosqueLogo;
      const v = (await I.readSettingsIn(t)).mosqueLogo;
      if (at === logo.rec.updatedAt && v instanceof Blob) out.push([logo.key, at, v]);
    }
    return out;
  });
  const map = new Map();
  for (const [key, at, blob] of blobs) map.set(key, { at, url: await I.blobToDataUrl(blob) });
  return map;
}

/**
 * Merge pulled records into this device, in ONE readwrite transaction (a scan made meanwhile is joined, never
 * lost): each record is joined with the current local one (core/sync-join) and the result written; a key whose
 * result differs from the pulled record is queued, its local version made strictly newer than the pulled one. A
 * newer reset drops the attendance created before it (pulled days too). Every pulled stamp moves the clock. Updates
 * the attendance cache, then dispatches `fajr:data` and/or `fajr:settings`. Invalid items are skipped.
 * @param {{kind: string, id: string, payload: object, updatedAt?: number}[]} items decrypted records (`updatedAt`:
 *   the server row's, optional)
 * @returns {Promise<{changedKeys: string[], queuedKeys: string[]}>} keys changed locally; keys queued for push
 */
export async function applyRemote(items) {
  const list = (Array.isArray(items) ? items : []).map(prepare).filter(Boolean);
  if (!list.length) return { changedKeys: [], queuedKeys: [] };
  const urls = await tieUrls(list);
  const by = (kind) => list.filter((it) => it.kind === kind);
  const changed = new Set();
  const written = [];
  let dropped = false, settingsChanged = false;

  I.beginWrite();
  let queued;
  try {
    queued = await I.tx(STORES, 'readwrite', async (t) => {
      const s = await I.syncIn(t);
      for (const it of list) for (const ts of stampsOf(it)) s.observe(ts);
      // One write-back stamp for the transaction, taken after every pulled stamp was seen: newer than all of them.
      let wb = 0;
      const bump = () => (wb ||= s.stamp(Date.now()));
      const students = t.objectStore('students');
      const att = t.objectStore('attendance');
      const meta = t.objectStore('meta');
      let settings = await I.readSettingsIn(t);

      // reset on a member or a scanner: the group's value is adopted as is (main only resets; a member's own later
      // reset from before it joined must not hide the group's attendance).
      const member = s.on && s.state?.role !== 'main';
      const scanner = s.on && s.state?.role === 'scanner';
      let groupReset = member ? ((await req(meta.get(GROUP_RESET)))?.resetAt ?? null) : null;
      for (const it of member ? by('reset') : []) {
        const g = joinReset(groupReset, it.resetAt);
        if (g !== groupReset) {
          groupReset = g;
          await req(meta.put({ key: GROUP_RESET, resetAt: g }));
        }
        if (settings.resetAt !== g) {
          settings = { ...settings, resetAt: g };
          settingsChanged = true;
          changed.add('reset:');
          await deleteCreatedBefore(att, g);
          dropped = true;
        }
      }
      // reset on a main: the later one wins; a newer one drops the attendance created before it.
      for (const it of member ? [] : by('reset')) {
        const r = joinReset(settings.resetAt, it.resetAt);
        if (r !== settings.resetAt) {
          settings = { ...settings, resetAt: r };
          settingsChanged = true;
          changed.add('reset:');
          await deleteCreatedBefore(att, r);
          dropped = true;
        }
        if (r !== it.resetAt) s.queue('reset:'); // ours is later (strictly: the join is a max)
      }

      // students (photo fields stay local: the photo is its own record).
      const arrived = [];
      for (const it of by('student')) {
        const cur = await req(students.get(it.id));
        const local = cur ? stripPhoto(cur) : null;
        let j = scanner ? it.rec : joinStudent(local, it.rec);
        if (!same(j, it.rec)) {
          if (!(j.updatedAt > it.rec.updatedAt)) j = { ...j, updatedAt: bump() };
          s.queue(it.key);
        }
        if (local && same(j, local)) continue;
        const next = { ...j, photo: cur?.photo instanceof Blob ? cur.photo : null };
        if (cur?.photoAt != null) next.photoAt = cur.photoAt;
        if (!cur) {
          const pending = await req(meta.get(PENDING_PHOTO + it.id));
          if (pending) {
            next.photo = pending.photo;
            next.photoAt = pending.photoAt;
            await req(meta.delete(pending.key));
          }
        }
        await req(students.put(next));
        changed.add(it.key);
        if (!next.deleted) arrived.push(next.id);
        else if (next.mergedInto) arrived.push(next.mergedInto); // a card stub replaced by a merged tombstone
      }
      if (arrived.length) await rekeyMergedIn(t, s, arrived, bump, written, changed);

      // settings, with their stamps (an unstamped local key counts as absent).
      const stamps = await I.stampsIn(t);
      let stampsChanged = false;
      for (const it of by('setting')) {
        const at = stamps.settings[it.id];
        const tie = urls.get(it.key);
        const localValue = it.id === 'mosqueLogo'
          ? (tie && tie.at === at ? tie.url : settings.mosqueLogo instanceof Blob ? '' : null)
          : settings[it.id] ?? null;
        const local = at ? { key: it.id, value: localValue, updatedAt: at } : null;
        if (scanner || joinSetting(it.rec, local) === it.rec) {
          if (local && same(local, it.rec)) continue;
          settings = { ...settings, [it.id]: it.value };
          stamps.settings[it.id] = it.rec.updatedAt;
          settingsChanged = stampsChanged = true;
          changed.add(it.key);
        } else {
          if (!(at > it.rec.updatedAt)) { stamps.settings[it.id] = bump(); stampsChanged = true; }
          s.queue(it.key);
        }
      }
      if (stampsChanged) await req(meta.put(stamps));
      if (settingsChanged) await I.writeSettingsIn(t, settings);

      // days, joined per entry; entries the reset drops are not taken (on a member: the group's reset).
      const resetDropped = resetDrops(member ? groupReset : settings.resetAt);
      for (const it of by('day')) {
        const incoming = {};
        for (const [sid, r] of Object.entries(it.day.entries)) {
          if (!resetDropped(r)) incoming[sid] = r;
        }
        const incMax = Math.max(it.at, ...Object.values(it.day.entries).map((r) => r.updatedAt));
        const localRecs = await req(att.index('date').getAll(it.id));
        const localDay = { date: it.id, entries: Object.fromEntries(localRecs.map((r) => [r.studentId, r])) };
        const joined = joinDay(localDay, { date: it.id, entries: incoming });
        let differs = false;
        for (const [sid, j0] of Object.entries(joined.entries)) {
          let j = j0;
          if (!same(j, incoming[sid] ?? null)) {
            differs = true;
            // The day's updatedAt is its largest entry's: it must beat the pulled day's, not only this entry's.
            if (!(j.updatedAt > incMax)) j = { ...j, updatedAt: bump() };
          }
          if (same(j, localDay.entries[sid] ?? null)) continue;
          await req(att.put(j));
          written.push(j);
          changed.add(it.key);
        }
        if (differs) s.queue(it.key);
      }

      // photos: on the student record; one pulled before its student waits in meta.
      for (const it of by('photo')) {
        const cur = await req(students.get(it.id));
        if (!cur) {
          const pending = await req(meta.get(PENDING_PHOTO + it.id));
          if (!pending || pending.photoAt < it.rec.photoAt) {
            await req(meta.put({ key: PENDING_PHOTO + it.id, photoAt: it.rec.photoAt, photo: it.blob }));
          }
          continue;
        }
        const has = cur.photo instanceof Blob;
        const tie = urls.get(it.key);
        const local = has || cur.photoAt != null
          ? { id: it.id, photoAt: photoStamp(cur), dataUrl: !has ? null : tie && tie.at === photoStamp(cur) ? tie.url : '' }
          : null;
        if (scanner || joinPhoto(it.rec, local) === it.rec) {
          if (local && same(local, it.rec)) continue;
          await req(students.put({ ...cur, photo: it.blob, photoAt: it.rec.photoAt }));
          changed.add(it.key);
        } else {
          if (!(local.photoAt > it.rec.photoAt)) await req(students.put({ ...cur, photoAt: bump() }));
          s.queue(it.key);
        }
      }

      await s.done();
      return [...s.keys];
    });
  } catch (err) { I.endWrite(); throw err; }
  I.endWrite(dropped ? null : written);

  if (typeof window !== 'undefined') {
    const keys = [...changed];
    if (keys.some((k) => !k.startsWith('setting:'))) window.dispatchEvent(new CustomEvent('fajr:data'));
    if (settingsChanged) {
      const detail = await I.tx(['settings'], 'readonly', I.readSettingsIn);
      window.dispatchEvent(new CustomEvent('fajr:settings', { detail }));
    }
  }
  return { changedKeys: [...changed].sort(), queuedKeys: queued.sort() };
}

// Hard-delete the attendance the reset drops (core/sync-join resetDrops: created before it, dated on or before its
// day).
function deleteCreatedBefore(att, resetAt) {
  const drops = resetDrops(resetAt);
  return new Promise((resolve, reject) => {
    const c = att.openCursor();
    c.onsuccess = () => {
      const cur = c.result;
      if (!cur) { resolve(); return; }
      if (drops(cur.value)) cur.delete();
      cur.continue();
    };
    c.onerror = () => reject(c.error);
  });
}

// Students that just arrived may be the survivors of merged tombstones whose cards were scanned before them (sync
// on: recordScan records such a scan under the merged id instead of undoing the merge), and a card stub may just
// have been replaced by a merged tombstone (sync-join). Move that attendance to the (live) survivor now.
async function rekeyMergedIn(t, s, arrived, bump, written, changed) {
  const all = await req(t.objectStore('students').getAll());
  const liveIds = new Set(all.filter((st) => !st.deleted).map((st) => st.id));
  const live = new Set(arrived.filter((id) => liveIds.has(id)));
  const att = t.objectStore('attendance');
  for (const st of all) {
    if (!st.deleted || !live.has(st.mergedInto)) continue;
    if (!(await req(att.index('studentId').getAll(st.id))).some((r) => !r.deleted)) continue;
    const before = written.length;
    await I.moveAttendanceIn(t, s, st.id, st.mergedInto, bump(), written);
    for (const r of written.slice(before)) changed.add(`day:${r.date}`);
  }
}
