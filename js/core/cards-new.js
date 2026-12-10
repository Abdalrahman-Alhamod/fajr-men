// The «جديدة» set of the cards view: students whose card is not on paper yet. Pure: no DOM, no storage.

/**
 * Students created, or whose photo changed, after the last print (`cardsPrintedAt`). An edit alone (`updatedAt`) does
 * not count; stubs created from a scanned card (`fromCard`) and deleted students are never in the set.
 * When `cardsPrintedAt` is not a finite number (never printed), every remaining student counts.
 * @param {Array<{createdAt?: number, photoAt?: number|null, fromCard?: boolean, deleted?: boolean}>} students
 * @param {number|null|undefined} cardsPrintedAt
 * @returns {Array<object>}
 */
export function newCardStudents(students, cardsPrintedAt) {
  const since = Number.isFinite(cardsPrintedAt) ? cardsPrintedAt : null;
  return students.filter((s) => {
    if (s.deleted || s.fromCard) return false;
    if (since === null) return true;
    return s.createdAt > since || (s.photoAt != null && s.photoAt > since);
  });
}
