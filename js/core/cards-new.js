// The «جديدة» set of the cards view: students whose card is not on paper yet, and links to a set of cards. Pure: no
// DOM; storage only through the `store` passed in (tabStore() gives this tab's session storage).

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

/** When a student's card last changed: its creation or its photo's last change, whichever is later. */
const changedAt = (s) => Math.max(Number(s.createdAt) || 0, s.photoAt != null ? Number(s.photoAt) || 0 : 0);

/**
 * The new `cardsPrintedAt` after the cards of `printedIds` were printed (or exported as a ZIP) at `now`, or null
 * when it does not change. Printed the whole «جديدة» set: `now`. Printed only a part of it (one student, one
 * halaqa, a hand-picked few): the mark goes only as far as it can without dropping a student whose card is still
 * not on paper (just before the earliest change among them), so those stay «جديدة»; it never goes back. Never
 * printed before, it is always set (the setup step «طباعة البطاقات» ticks), even when that leaves every student new.
 * @param {Array<{id: string, createdAt?: number, photoAt?: number|null, fromCard?: boolean, deleted?: boolean}>} students
 * @param {Iterable<string>} printedIds
 * @param {number|null|undefined} cardsPrintedAt
 * @param {number} now
 * @returns {number|null}
 */
export function nextPrintedAt(students, printedIds, cardsPrintedAt, now) {
  const printed = new Set(printedIds);
  if (!printed.size) return null;
  let at = now;
  for (const s of newCardStudents(students, cardsPrintedAt)) {
    if (!printed.has(s.id)) at = Math.min(at, changedAt(s) - 1);
  }
  if (!Number.isFinite(cardsPrintedAt)) return Number.isFinite(at) ? at : now;
  return at > cardsPrintedAt ? at : null;
}

/** A `?ids=` value: the comma-separated ids, trimmed, without empties or repeats, in order. */
export function parseIdList(text) {
  return [...new Set(String(text ?? '').split(',').map((x) => x.trim()).filter(Boolean))];
}

// Links to a set of cards. A short list travels in the link itself (`#/cards?ids=a,b,c`); a long one (an import of
// 300 students) would make a link too long to be safe, so it is kept in session storage (this tab only, gone when
// the tab closes) under a short token and the link is `#/cards?sel=<token>`. A link opened later in another tab
// finds no selection and says so rather than printing everyone.
export const IDS_IN_LINK_MAX = 150;
export const SELECTION_PREFIX = 'fajr-cards-sel:';
/** This tab's session storage, or null where it is blocked. */
export function tabStore() {
  try { return globalThis.sessionStorage ?? null; } catch { return null; }
}
const randomToken = () => Math.random().toString(36).slice(2, 10);

/**
 * The cards link for exactly `ids`. `store`: sessionStorage (or a stand-in); when it is missing or refuses the
 * write, the ids go in the link anyway.
 * @param {string[]} ids
 * @param {{getItem: Function, setItem: Function}|null} [store]
 * @param {() => string} [makeToken]
 * @returns {string}
 */
export function cardsLinkFor(ids, store = null, makeToken = randomToken) {
  const list = parseIdList(ids.join(','));
  if (!list.length) return '#/cards';
  if (list.length > IDS_IN_LINK_MAX && store) {
    try {
      const token = makeToken();
      store.setItem(SELECTION_PREFIX + token, JSON.stringify(list));
      return `#/cards?sel=${encodeURIComponent(token)}`;
    } catch { /* storage full or blocked: the long link below */ }
  }
  return `#/cards?ids=${list.map(encodeURIComponent).join(',')}`;
}

/**
 * The ids kept under a `?sel=` token, or null when there are none (another tab, a closed tab, a bad value).
 * @param {string} token
 * @param {{getItem: Function}|null} store
 * @returns {string[]|null}
 */
export function readSelection(token, store) {
  if (!store) return null;
  try {
    const v = JSON.parse(store.getItem(SELECTION_PREFIX + token) ?? 'null');
    return Array.isArray(v) ? parseIdList(v.filter((x) => typeof x === 'string').join(',')) : null;
  } catch { return null; }
}
