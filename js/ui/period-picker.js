// Shared period controls: week/month/40/100-day picker (prev/next + label + toggle) and the halaqa filter select.

import { h, icon } from './dom.js';
import { listHalaqat } from '../core/search.js';
import {
  todayYmd, addDays, daysRange, weekRange, hijriOf, monthOf, monthRange, shiftMonth,
  HIJRI_MONTHS, GREG_MONTHS,
} from '../core/dates.js';
import { toArabicDigits } from '../core/format.js';

export { daysRange };

// monthOf/monthRange must not receive the Hijri offset for Gregorian months.
const offFor = (cal, offset) => (cal === 'hijri' ? offset || 0 : 0);

/**
 * Day/month/year of `ymd` in a calendar, with the month name and the era suffix (هـ / م).
 * @param {string} ymd
 * @param {'hijri'|'greg'} cal
 * @param {number} [offset] Hijri offset
 * @returns {{y: number, m: number, d: number, month: string, suffix: string}}
 */
export function calendarParts(ymd, cal, offset = 0) {
  if (cal === 'hijri') {
    const { y, m, d } = hijriOf(ymd, offset);
    return { y, m, d, month: HIJRI_MONTHS[m - 1], suffix: 'هـ' };
  }
  const [y, m, d] = ymd.split('-').map(Number);
  return { y, m, d, month: GREG_MONTHS[m - 1], suffix: 'م' };
}

/**
 * "جمادى الآخرة ١٤٤٨هـ" style label of a month.
 * @param {import('../types.js').MonthRef} month
 * @returns {string}
 */
export function monthTitle({ cal, y, m }) {
  const name = (cal === 'hijri' ? HIJRI_MONTHS : GREG_MONTHS)[m - 1];
  return `${name} ${toArabicDigits(y)}${cal === 'hijri' ? 'هـ' : 'م'}`;
}

/**
 * Span of a range in a calendar: "تشرين الثاني – كانون الأول ٢٠٢٦م", or with days "٢٨ تشرين الثاني – ٤ كانون الأول ٢٠٢٦م".
 * @param {import('../types.js').DateRange} range
 * @param {'hijri'|'greg'} cal
 * @param {number} [offset]
 * @param {boolean} [withDays]
 * @returns {string}
 */
export function spanLabel({ start, end }, cal, offset = 0, withDays = false) {
  const a = calendarParts(start, cal, offset);
  const b = calendarParts(end, cal, offset);
  const D = (p) => (withDays ? toArabicDigits(p.d) + ' ' : '');
  const Y = (p) => `${toArabicDigits(p.y)}${p.suffix}`;
  if (a.y === b.y && a.m === b.m) return withDays ? `${D(a)}– ${D(b)}${a.month} ${Y(a)}` : `${a.month} ${Y(a)}`;
  if (a.y === b.y) return `${D(a)}${a.month} – ${D(b)}${b.month} ${Y(b)}`;
  return `${D(a)}${a.month} ${Y(a)} – ${D(b)}${b.month} ${Y(b)}`;
}

/** The day-count periods (the 40 and 100 days a student keeps up), by kind. */
export const DAY_SPANS = { d40: 40, d100: 100 };
export const DAY_LABELS = { d40: '٤٠ يوماً', d100: '١٠٠ يوم' };


/**
 * The current period of a kind: this week, this month, or the last 40 / 100 days up to today.
 * @param {'week'|'month'|'d40'|'d100'} kind
 */
export function currentPeriod(kind, today, cal, offset = 0) {
  if (DAY_SPANS[kind]) return daysRange(today, DAY_SPANS[kind]);
  return kind === 'week' ? weekRange(today) : monthOf(today, cal, offFor(cal, offset));
}

/** "١٣ كانون الأول ٢٠٢٦م" */
function dayLabel(ymd, cal, offset) {
  const p = calendarParts(ymd, cal, offset);
  return `${toArabicDigits(p.d)} ${p.month} ${toArabicDigits(p.y)}${p.suffix}`;
}

function normalize(kind, value, cal, offset, today) {
  if (DAY_SPANS[kind]) {
    const end = typeof value === 'string' ? value : value?.end || today;
    return daysRange(end > today ? today : end, DAY_SPANS[kind]);
  }
  if (kind === 'week') {
    const anchor = typeof value === 'string' ? value : value?.start || today;
    return weekRange(anchor);
  }
  if (value && value.y && value.m) return { cal: value.cal || cal, y: value.y, m: value.m };
  return monthOf(today, cal, offFor(cal, offset));
}

function rangeOf(kind, value, offset) {
  return kind !== 'month' ? { start: value.start, end: value.end } : monthRange(value, offFor(value.cal, offset));
}

/**
 * Week/month/40/100-day picker: previous/next, the period in both calendars, and a toggle. `value`: month →
 * {cal, y, m}; week → {start, end} (or any day inside it); 40 / 100 days ('d40' / 'd100') → {start, end}, the
 * days up to `end` (today by default). Defaults to the current period; the future is
 * disabled unless allowFuture.
 * @param {{kind?: 'week'|'month'|'d40'|'d100', value?: any, cal?: 'hijri'|'greg', offset?: number, today?: string,
 *   showToggle?: boolean, allowFuture?: boolean,
 *   onChange?: (p: {kind: 'week'|'month'|'d40'|'d100', value: any, range: import('../types.js').DateRange, label: string}) => void}} [opts]
 * @returns {HTMLElement}
 */
export function periodPicker({
  kind = 'month', value = null, cal = 'hijri', offset = 0, onChange = () => {},
  today = todayYmd(), showToggle = true, allowFuture = false,
} = {}) {
  let state = { kind, value: normalize(kind, value, cal, offset, today) };

  const title = h('strong', { class: 'period-title' });
  const sub = h('small', { class: 'period-sub' });
  const label = h('div', { class: 'period-label', 'aria-live': 'polite' }, title, sub);
  const prev = h('button', { type: 'button', class: 'btn btn-icon btn-ghost', 'data-step': '-1', onClick: () => step(-1) }, icon('back'));
  const next = h('button', { type: 'button', class: 'btn btn-icon btn-ghost', 'data-step': '1', onClick: () => step(1) }, icon('forward'));
  const toggleBtn = (k, text) => h('button', {
    type: 'button', 'data-kind': k, 'aria-pressed': 'false', onClick: () => setKind(k),
  }, text);
  const toggle = showToggle
    ? h('div', { class: 'segmented period-toggle', role: 'group', 'aria-label': 'نوع الفترة' },
      toggleBtn('week', 'أسبوع'), toggleBtn('month', 'شهر'), toggleBtn('d40', DAY_LABELS.d40), toggleBtn('d100', DAY_LABELS.d100))
    : null;
  const el = h('div', { class: 'period' }, h('div', { class: 'period-nav' }, prev, label, next), toggle);

  function describe() {
    const range = rangeOf(state.kind, state.value, offset);
    const other = cal === 'hijri' ? 'greg' : 'hijri';
    let main, second;
    if (state.kind === 'month') {
      main = monthTitle(state.value);
      second = spanLabel(range, other, offset);
    } else if (DAY_SPANS[state.kind]) {
      main = range.end === today ? `آخر ${DAY_LABELS[state.kind]}` : `${DAY_LABELS[state.kind]} حتى ${dayLabel(range.end, cal, offset)}`;
      second = `${spanLabel(range, cal, offset, true)} · ${spanLabel(range, other, offset, true)}`;
    } else {
      main = spanLabel(range, cal, offset, true);
      second = spanLabel(range, other, offset, true);
    }
    return { range, main, second };
  }

  function paint() {
    const { range, main, second } = describe();
    title.textContent = main;
    sub.textContent = second;
    const days = DAY_SPANS[state.kind];
    const unit = state.kind === 'week' ? 'الأسبوع' : state.kind === 'month' ? 'الشهر' : '';
    const [pl, nl] = days ? ['الفترة السابقة', 'الفترة التالية'] : [`${unit} السابق`, `${unit} التالي`];
    prev.setAttribute('aria-label', pl); prev.title = pl;
    next.setAttribute('aria-label', nl); next.title = nl;
    next.disabled = !allowFuture && addDays(range.end, 1) > today;
    if (toggle) for (const b of toggle.children) b.setAttribute('aria-pressed', String(b.dataset.kind === state.kind));
    return { range, label: main };
  }

  function emit() {
    const { range, label: text } = paint();
    onChange({ kind: state.kind, value: state.value, range, label: text });
  }

  function step(delta) {
    if (state.kind === 'month') state.value = shiftMonth(state.value, delta);
    else if (DAY_SPANS[state.kind]) {
      const n = DAY_SPANS[state.kind];
      const end = addDays(state.value.end, n * delta);
      state.value = daysRange(!allowFuture && end > today ? today : end, n);
    } else state.value = weekRange(addDays(state.value.start, 7 * delta));
    emit();
  }

  function setKind(k) {
    if (k === state.kind) return;
    const cur = rangeOf(state.kind, state.value, offset);
    const anchor = today >= cur.start && today <= cur.end ? today : cur.end; // a past period: its last day
    state = { kind: k, value: DAY_SPANS[k] ? daysRange(cur.end > today ? today : cur.end, DAY_SPANS[k]) : k === 'week' ? weekRange(anchor) : monthOf(anchor, cal, offFor(cal, offset)) };
    emit();
  }

  paint();
  return el;
}

/**
 * Halaqa filter <select>: الكل / each halaqa / بدون حلقة. A stale value falls back to "all".
 * @param {import('../types.js').Student[]} students
 * @param {string|null} value null = all, '' = without halaqa, else the halaqa name
 * @param {(value: string|null) => void} onChange
 * @returns {HTMLSelectElement}
 */
export function halaqaFilter(students, value, onChange) {
  const ALL = '\u0000all', NONE = '\u0000none';
  const names = listHalaqat(students);
  const toKey = (v) => (v === null || v === undefined ? ALL : v === '' ? NONE : v);
  const sel = h('select', {
    class: 'input halaqa-filter', 'aria-label': 'تصفية حسب الحلقة',
    onChange: () => onChange(sel.value === ALL ? null : sel.value === NONE ? '' : sel.value),
  },
  h('option', { value: ALL }, 'الكل'),
  names.map((n) => h('option', { value: n }, n)),
  h('option', { value: NONE }, 'بدون حلقة'));
  const key = toKey(value);
  // A stale filter value (halaqa no longer exists) falls back to "all".
  sel.value = [...sel.options].some((o) => o.value === key) ? key : ALL;
  return sel;
}
