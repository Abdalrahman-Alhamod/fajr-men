// Pure date utilities. ymd = 'YYYY-MM-DD'. All math in UTC to avoid DST issues.

export const HIJRI_MONTHS = ['محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة', 'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'];
// the Levantine names (آذار, not مارس), as the mosques using the app write them
export const GREG_MONTHS = ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول'];

const hijriFmt = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', {
  timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric',
});

const pad = (n, w = 2) => String(n).padStart(w, '0');
const toMs = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromMs = (ms) => {
  const dt = new Date(ms);
  return `${pad(dt.getUTCFullYear(), 4)}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
};
const DAY = 86400000;

/**
 * A real calendar date written 'YYYY-MM-DD' (round trip: '2026-02-30' and '2026-13-01' are refused).
 * @param {unknown} v
 * @returns {boolean}
 */
export function isValidYmd(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && fromMs(toMs(v)) === v;
}
/**
 * The device's local calendar date.
 * @param {Date} [now]
 * @returns {import('../types.js').Ymd}
 */
export function todayYmd(now = new Date()) {
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
/**
 * Add `n` days (negative to go back); UTC arithmetic, so DST never shifts the date.
 * @param {import('../types.js').Ymd} ymd
 * @param {number} n
 * @returns {import('../types.js').Ymd}
 */
export function addDays(ymd, n) { return fromMs(toMs(ymd) + n * DAY); }
/**
 * The `n` days ending on `end`, inclusive (the 40 / 100 days of attendance).
 * @param {import('../types.js').Ymd} end
 * @param {number} n
 * @returns {import('../types.js').DateRange}
 */
export function daysRange(end, n) { return { start: addDays(end, -(n - 1)), end }; }
/**
 * The `n` days starting on `start`, inclusive (a 40 / 100-day challenge from a set date; the end may be in the future).
 * @param {import('../types.js').Ymd} start
 * @param {number} n
 * @returns {import('../types.js').DateRange}
 */
export function daysFrom(start, n) { return { start, end: addDays(start, n - 1) }; }
/**
 * Comparator for Ymd strings.
 * @param {import('../types.js').Ymd} a
 * @param {import('../types.js').Ymd} b
 * @returns {-1|0|1}
 */
export function compareYmd(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
/**
 * Every date from `start` to `end`, inclusive (empty when start > end).
 * @param {import('../types.js').Ymd} start
 * @param {import('../types.js').Ymd} end
 * @returns {import('../types.js').Ymd[]}
 */
export function datesInRange(start, end) {
  const out = [];
  for (let d = start; compareYmd(d, end) <= 0; d = addDays(d, 1)) out.push(d);
  return out;
}
/**
 * Day of the week, 0 = Sunday … 6 = Saturday.
 * @param {import('../types.js').Ymd} ymd
 * @returns {number}
 */
export function weekday(ymd) { return new Date(toMs(ymd)).getUTCDay(); }
/**
 * The Saturday–Friday week containing `ymd`.
 * @param {import('../types.js').Ymd} ymd
 * @returns {import('../types.js').DateRange}
 */
export function weekRange(ymd) {
  const back = (weekday(ymd) + 1) % 7; // Saturday(6) -> 0
  const start = addDays(ymd, -back);
  return { start, end: addDays(start, 6) };
}

/**
 * Umm al-Qura Hijri date of `ymd` shifted by the user's ±1 day offset.
 * @param {import('../types.js').Ymd} ymd
 * @param {number} [offset] -1, 0 or 1
 * @returns {{y: number, m: number, d: number}}
 */
export function hijriOf(ymd, offset = 0) {
  const parts = hijriFmt.formatToParts(new Date(toMs(addDays(ymd, offset))));
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  return { y: get('year'), m: get('month'), d: get('day') };
}

/**
 * The month (of calendar `cal`) containing `ymd`. The Hijri offset never shifts Gregorian months.
 * @param {import('../types.js').Ymd} ymd
 * @param {'hijri'|'greg'} cal
 * @param {number} [offset]
 * @returns {import('../types.js').MonthRef}
 */
export function monthOf(ymd, cal, offset = 0) {
  if (cal === 'hijri') {
    const { y, m } = hijriOf(ymd, offset);
    return { cal, y, m };
  }
  const [y, m] = ymd.split('-').map(Number); // the Hijri offset never shifts Gregorian dates
  return { cal, y, m };
}

const hijriKey = (h) => h.y * 400 + h.m * 32 + h.d;

function hijriMonthStart(y, m) {
  // Estimate from mean synodic month, then correct by scanning.
  const months = (y - 1) * 12 + (m - 1);
  let probe = fromMs(Date.UTC(622, 6, 16) + Math.round(months * 29.530589 * DAY));
  const target = hijriKey({ y, m, d: 1 });
  while (hijriKey(hijriOf(probe)) > target + 31) probe = addDays(probe, -15);
  while (hijriKey(hijriOf(probe)) < target) probe = addDays(probe, 1);
  while (hijriKey(hijriOf(probe)) > target) probe = addDays(probe, -1);
  while (hijriOf(probe).d !== 1) probe = addDays(probe, -1);
  return probe;
}

/**
 * Move a month reference by `delta` months (same calendar).
 * @param {import('../types.js').MonthRef} month
 * @param {number} delta
 * @returns {import('../types.js').MonthRef}
 */
export function shiftMonth({ cal, y, m }, delta) {
  const idx = y * 12 + (m - 1) + delta;
  return { cal, y: Math.floor(idx / 12), m: (idx % 12 + 12) % 12 + 1 };
}

/**
 * First and last Gregorian day of a month. Hijri months use the offset: the displayed Hijri date of a day
 * is hijriOf(day, offset), so changing the offset moves every Hijri month boundary.
 * @param {import('../types.js').MonthRef} month
 * @param {number} [offset]
 * @returns {import('../types.js').DateRange}
 */
export function monthRange({ cal, y, m }, offset = 0) {
  if (cal === 'greg') {
    const start = `${pad(y, 4)}-${pad(m)}-01`;
    const next = shiftMonth({ cal, y, m }, 1);
    return { start, end: addDays(`${pad(next.y, 4)}-${pad(next.m)}-01`, -1) };
  }
  const start = hijriMonthStart(y, m);
  const next = shiftMonth({ cal, y, m }, 1);
  const end = addDays(hijriMonthStart(next.y, next.m), -1);
  // Displayed Hijri date = addDays(ymd, offset), so ymd = hijri-date - offset.
  return { start: addDays(start, -offset), end: addDays(end, -offset) };
}

/**
 * "12 جمادى الآخرة 1448" (Latin digits; views convert with toArabicDigits).
 * @param {import('../types.js').Ymd} ymd
 * @param {number} [offset]
 * @returns {string}
 */
export function formatHijri(ymd, offset = 0) {
  const { y, m, d } = hijriOf(ymd, offset);
  return `${d} ${HIJRI_MONTHS[m - 1]} ${y}`;
}
/**
 * "3 كانون الأول 2026" (Latin digits).
 * @param {import('../types.js').Ymd} ymd
 * @returns {string}
 */
export function formatGreg(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${d} ${GREG_MONTHS[m - 1]} ${y}`;
}
/**
 * Both calendars, the primary one first: "<primary> (<other>)".
 * @param {import('../types.js').Ymd} ymd
 * @param {number} offset
 * @param {'hijri'|'greg'} primary
 * @returns {string}
 */
export function formatBoth(ymd, offset, primary) {
  const h = formatHijri(ymd, offset);
  const g = formatGreg(ymd);
  return primary === 'hijri' ? `${h} (${g})` : `${g} (${h})`;
}
/**
 * "جمادى الآخرة 1448" / "كانون الأول 2026".
 * @param {import('../types.js').MonthRef} month
 * @returns {string}
 */
export function monthLabel({ cal, y, m }) {
  return `${(cal === 'hijri' ? HIJRI_MONTHS : GREG_MONTHS)[m - 1]} ${y}`;
}
