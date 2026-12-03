// Students list: search (debounced), halaqa filter, count and rows with this month's present count.

import { h, icon, mount, emptyState } from '../ui/dom.js';
import { avatar } from '../ui/avatar.js';
import { onCleanup } from '../ui/shell.js';
import { halaqaFilter, monthTitle } from '../ui/period-picker.js';
import { appState } from '../app.js';
import { listStudents, listAttendance, getSettings } from '../data/repo.js';
import { filterStudents, listHalaqat } from '../core/search.js';
import { studentStats, sessionDays, presenceIndex } from '../core/attendance.js';
import { todayYmd, monthOf, monthRange } from '../core/dates.js';
import { toArabicDigits, countLabel } from '../core/format.js';

// Kept for the session so returning from a student page restores the same search/filter.
const filter = { query: '', halaqa: null };

const STUDENTS = { one: 'طالب واحد', two: 'طالبان', few: 'طلاب', many: 'طالباً' };
const EMPTY_TEXT = 'لا يوجد طلاب بعد — أضف أول طالب أو امسح بطاقته';

export async function render(root) {
  const settings = appState.settings || await getSettings();
  const cal = settings.primaryCalendar === 'greg' ? 'greg' : 'hijri';
  const offset = cal === 'hijri' ? Number(settings.hijriOffset) || 0 : 0;
  const [students, records] = await Promise.all([listStudents(), listAttendance()]);

  const today = todayYmd();
  const month = monthOf(today, cal, offset);
  const range = monthRange(month, offset);
  const pre = { sess: sessionDays(records), idx: presenceIndex(records) };
  const stats = new Map(students.map((s) => [s.id, studentStats(s, records, range, today, pre)]));

  const page = h('section', { class: 'page students-page' });
  root.append(page);

  if (!students.length) {
    page.append(h('div', { class: 'card card-hero' }, emptyState({
      title: EMPTY_TEXT,
      action: h('div', { class: 'toolbar toolbar-center' },
        h('a', { href: '#/students/new', class: 'btn btn-primary' }, icon('plus'), 'إضافة طالب'),
        h('a', { href: '#/scan', class: 'btn' }, icon('scan'), 'مسح بطاقة')),
    })));
    return;
  }

  // Appended outside the animated .view-inner so `position: fixed` is not affected by its transform.
  const fab = h('a', { href: '#/students/new', class: 'fab', 'aria-label': 'إضافة طالب' },
    icon('plus'), h('span', null, 'إضافة طالب'));
  (document.getElementById('view') || root).append(fab);
  onCleanup(() => fab.remove());

  if (filter.halaqa && !listHalaqat(students).includes(filter.halaqa)) filter.halaqa = null;

  const search = h('input', {
    type: 'search', class: 'input', placeholder: 'بحث بالاسم أو الرقم…',
    'aria-label': 'بحث عن طالب', autocomplete: 'off', enterkeyhint: 'search', value: filter.query,
  });
  let timer = null;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { filter.query = search.value; paint(); }, 150);
  });
  onCleanup(() => clearTimeout(timer));

  const controls = h('div', { class: 'students-controls' },
    h('label', { class: 'search grow' }, icon('search'), search),
    halaqaFilter(students, filter.halaqa, (v) => { filter.halaqa = v; paint(); }));

  // Printable QR cards for everyone, or for the halaqa currently selected in the filter.
  const cardsLink = h('a', { class: 'btn btn-icon cards-link', 'data-action': 'print-cards' }, icon('qr'));
  controls.append(cardsLink);

  const countEl = h('span', { class: 'list-meta-count', 'aria-live': 'polite' });
  const meta = h('div', { class: 'list-meta' }, countEl,
    h('span', { class: 'list-meta-month' }, icon('calendar', 16), 'الحضور في ', monthTitle(month)));
  const listHost = h('div');
  page.append(controls, meta, listHost);

  function row(s) {
    const st = stats.get(s.id);
    const n = st.presentCount;
    const rate = st.rate;
    return h('li', null, h('a', { href: `#/student/${encodeURIComponent(s.id)}`, class: 'list-item student-row' },
      avatar(s, 44),
      h('span', { class: 'list-main' },
        h('span', { class: 'list-title' }, s.name),
        h('span', { class: 'list-sub' },
          s.halaqa ? h('span', null, s.halaqa) : h('span', { class: 'faint' }, 'بدون حلقة'),
          h('span', { class: 'dot', 'aria-hidden': 'true' }),
          h('span', { class: 'student-id', dir: 'ltr' }, s.id))),
      h('span', { class: 'month-count', title: 'أيام الحضور هذا الشهر' },
        h('span', { class: ['month-count-num', n === 0 && 'is-zero'] }, toArabicDigits(n)),
        h('span', { class: 'month-count-cap' }, n <= 1 ? 'يوم' : n === 2 ? 'يومان' : n >= 3 && n <= 10 ? 'أيام' : 'يوماً'),
        h('span', { class: 'meter', 'aria-hidden': 'true' },
          h('span', { style: { inlineSize: rate === null ? '0%' : Math.round(rate * 100) + '%' } }))),
      h('span', { class: 'row-chevron', 'aria-hidden': 'true' }, icon('forward', 18))));
  }

  function paint() {
    cardsLink.href = filter.halaqa === null ? '#/cards' : `#/cards?halaqa=${encodeURIComponent(filter.halaqa)}`;
    const cardsLabel = filter.halaqa === null
      ? 'طباعة بطاقات QR لجميع الطلاب'
      : `طباعة بطاقات QR — ${filter.halaqa || 'بدون حلقة'}`;
    cardsLink.title = cardsLabel;
    cardsLink.setAttribute('aria-label', cardsLabel);
    const shown = filterStudents(students, { query: filter.query, halaqa: filter.halaqa });
    const filtered = filter.query.trim() || filter.halaqa !== null;
    countEl.textContent = filtered
      ? `${countLabel(shown.length, STUDENTS)} من ${toArabicDigits(students.length)}`
      : countLabel(students.length, STUDENTS);
    if (!shown.length) {
      mount(listHost, h('div', { class: 'card' }, emptyState({
        icon: 'search', title: 'لا توجد نتائج', text: 'جرّب كلمة أخرى أو اختر حلقة مختلفة.',
      })));
      return;
    }
    mount(listHost, h('ul', { class: 'list student-list' }, shown.map(row)));
  }

  paint();
}
