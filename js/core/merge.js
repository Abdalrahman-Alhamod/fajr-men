// Pure merge of two data sets. Newer updatedAt wins per id; ties keep local.

function mergeList(local, incoming, onBoth) {
  const byId = new Map();
  for (const r of local) byId.set(r.id, structuredClone(r));
  const localIds = new Set(byId.keys());
  const incomingWon = new Set();
  const incomingOnly = new Set();
  for (const inc of incoming) {
    const cur = byId.get(inc.id);
    if (!cur) {
      byId.set(inc.id, structuredClone(inc));
      incomingOnly.add(inc.id);
    } else if (inc.updatedAt > cur.updatedAt) {
      const winner = structuredClone(inc);
      if (onBoth) onBoth(winner, cur);
      incomingWon.add(inc.id);
      byId.set(inc.id, winner);
    } else if (onBoth) {
      onBoth(cur, inc);
    }
  }
  return { byId, localIds, incomingWon, incomingOnly };
}

/**
 * Merge two data sets (restore → "merge"): per id the newer `updatedAt` wins (ties keep local);
 * a student keeps the earlier `registeredOn` of both sides; the later `resetAt` applies and drops every
 * attendance record created before it, so reset attendance never comes back. Inputs are not modified.
 * `stats.studentsRemoved` / `stats.attendanceRemoved` count live local records the merge would delete or hide
 * (run it as a preview first: the restore flow warns and makes a safeguard backup when they are not zero).
 * @param {{students?: object[], attendance?: import('../types.js').Attendance[], resetAt?: number|null}} local
 * @param {{students?: object[], attendance?: import('../types.js').Attendance[], resetAt?: number|null}} incoming
 * @param {{resetRule?: (resetAt: number|null) => (rec: import('../types.js').Attendance) => boolean}} [opts]
 *   `resetRule`: which records the reset drops (default: created before it). While synced the repository passes
 *   core/sync-join resetDrops, the rule every phone of the group applies.
 * @returns {{students: object[], attendance: import('../types.js').Attendance[], resetAt: number|null,
 *   stats: {studentsAdded: number, studentsUpdated: number, attendanceAdded: number, attendanceUpdated: number,
 *     studentsRemoved: number, attendanceRemoved: number}}}
 */
const createdBefore = (resetAt) => (rec) => resetAt != null && rec.createdAt < resetAt;

export function mergeData(local, incoming, { resetRule = createdBefore } = {}) {
  const resets = [local.resetAt, incoming.resetAt].filter((v) => v != null);
  const resetAt = resets.length ? Math.max(...resets) : null;

  const earlier = (target, other) => {
    if (other.registeredOn && (!target.registeredOn || other.registeredOn < target.registeredOn)) {
      target.registeredOn = other.registeredOn;
    }
  };
  const s = mergeList(local.students || [], incoming.students || [], earlier);
  const a = mergeList(local.attendance || [], incoming.attendance || [], null);

  const attendance = [];
  let attendanceAdded = 0;
  let attendanceUpdated = 0;
  const dropped = resetRule(resetAt);
  for (const [id, rec] of a.byId) {
    if (dropped(rec)) continue;
    attendance.push(rec);
    if (a.incomingOnly.has(id)) attendanceAdded++;
    else if (a.incomingWon.has(id)) attendanceUpdated++;
  }

  // What the merge would take away from this device: live local students that end up deleted (a newer
  // tombstone in the file), and live local attendance that ends up gone (a newer resetAt), deleted (a newer
  // tombstone) or hidden behind a student who ends up deleted. The UI shows these before merging.
  const students = [...s.byId.values()];
  const deletedStudents = new Set(students.filter((x) => x.deleted).map((x) => x.id));
  const liveAfter = new Set(attendance.filter((r) => !r.deleted && !deletedStudents.has(r.studentId)).map((r) => r.id));
  const studentsRemoved = (local.students || []).filter((x) => !x.deleted && deletedStudents.has(x.id)).length;
  const attendanceRemoved = (local.attendance || []).filter((r) => !r.deleted && !liveAfter.has(r.id)).length;

  return {
    students,
    attendance,
    resetAt,
    stats: {
      studentsAdded: s.incomingOnly.size,
      studentsUpdated: s.incomingWon.size,
      attendanceAdded,
      attendanceUpdated,
      studentsRemoved,
      attendanceRemoved,
    },
  };
}
