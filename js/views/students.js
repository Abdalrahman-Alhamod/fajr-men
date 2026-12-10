// Students list: search (debounced), halaqa filter, photo filter («بدون صورة» / «بصورة», combinable with both),
// count and rows with this month's present count; the occasional tools (print cards, quick photos, import, sort)
// live in one «أدوات» menu.
// Two students sharing a name show a notice on top with the resolve dialog (ui/duplicates.js).
// Records pulled from the other phones (`fajr:data`) redraw the list in place (search text and focus kept).
// A scanner device («ماسح») gets no add, import or quick-photo entry; a change of role redraws the page in place.

import { h, icon, mount, emptyState } from '../ui/dom.js';
import { avatar } from '../ui/avatar.js';
import { onCleanup, onDataChange } from '../ui/shell.js';
import { halaqaFilter, monthTitle } from '../ui/period-picker.js';
import { listStudents, listAttendance, getSettings, saveSettings } from '../data/repo.js';
import { filterStudents, sortStudents, listHalaqat } from '../core/search.js';
import { studentStats, sessionDays, presenceIndex } from '../core/attendance.js';
import { todayYmd, monthOf, monthRange } from '../core/dates.js';
import { toArabicDigits, countLabel, timeAgo } from '../core/format.js';
import { duplicateGroups } from '../core/names.js';
import { newCardStudents } from '../core/cards-new.js';
import { photosDeclined } from '../core/setup.js';
import { duplicatesNotice } from '../ui/duplicates.js';
import { isScanner, onScannerChange, syncLink, SCANNER_EMPTY_TEXT } from '../ui/sync-gate.js';

// Kept for the session so returning from a student page restores the same search/filter.
const filter = { query: '', halaqa: null, photo: 'all' }; // photo: all | none | with

const SORTS = [['name', 'الاسم'], ['added', 'الأحدث إضافة'], ['edited', 'آخر تعديل'], ['most', 'الأكثر حضوراً'], ['least', 'الأقل حضوراً']];

const STUDENTS = { one: 'طالب واحد', two: 'طالبان', few: 'طلاب', many: 'طالباً' };
const EMPTY_TEXT = 'لا يوجد طلاب بعد — أضف أول طالب أو امسح بطاقته';

export async function render(root) {
  const settings = await getSettings(); // not appState: importing app.js would boot the app (tests)
  const cal = settings.primaryCalendar === 'greg' ? 'greg' : 'hijri';
  const offset = cal === 'hijri' ? Number(settings.hijriOffset) || 0 : 0;
  let students = [], stats = new Map();
  let sort = SORTS.some(([v]) => v === settings.studentsSort) ? settings.studentsSort : 'name';
  const today = todayYmd();
  const month = monthOf(today, cal, offset);
  const range = monthRange(month, offset);
  async function load() {
    const [all, records] = await Promise.all([listStudents(), listAttendance()]);
    const pre = { sess: sessionDays(records), idx: presenceIndex(records) };
    students = all;
    stats = new Map(all.map((s) => [s.id, studentStats(s, records, range, today, pre)]));
  }
  await load();

  const page = h('section', { class: 'page students-page' });
  root.append(page);

  let fab = null;
  let timer = null;
  onCleanup(() => { clearTimeout(timer); fab?.remove(); });
  let search = null;
  let tools = null; // the «أدوات» <details> of the current draw

  // Closes on Escape (focus back on the summary) and on a tap outside; the summary toggles it by itself.
  const closeTools = (focus) => {
    if (!tools?.open) return;
    tools.open = false;
    if (focus) tools.querySelector('summary').focus();
  };
  const onKey = (e) => { if (e.key === 'Escape' && tools?.open) { e.preventDefault(); closeTools(true); } };
  const onOutside = (e) => { if (tools && !tools.contains(e.target)) closeTools(false); };
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', onOutside, true);
  onCleanup(() => {
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('pointerdown', onOutside, true);
  });

  // The whole page from the loaded students (first draw, and again after a merge or a pull).
  function build() {
    clearTimeout(timer);
    fab?.remove();
    fab = null;
    const scanner = isScanner();
    if (!students.length) {
      mount(page, h('div', { class: 'card card-hero' }, scanner ? emptyState({ title: SCANNER_EMPTY_TEXT, action: syncLink() }) : emptyState({
        title: EMPTY_TEXT,
        action: h('div', { class: 'toolbar toolbar-center' },
          h('a', { href: '#/students/new', class: 'btn btn-primary' }, icon('plus'), 'إضافة طالب'),
          h('a', { href: '#/scan', class: 'btn' }, icon('scan'), 'مسح بطاقة'),
          h('a', { href: '#/students/import', class: 'btn', 'data-action': 'import' }, icon('sheet'), 'استيراد من Excel')),
      })));
      search = null;
      return;
    }

    // Appended outside the animated .view-inner so `position: fixed` is not affected by its transform.
    if (!scanner) fab = h('a', { href: '#/students/new', class: 'fab', 'aria-label': 'إضافة طالب' },
      icon('plus'), h('span', null, 'إضافة طالب'));
    if (fab) (document.getElementById('view') || root).append(fab);

    if (filter.halaqa && !listHalaqat(students).includes(filter.halaqa)) filter.halaqa = null;

    search = h('input', {
      type: 'search', class: 'input', placeholder: 'بحث بالاسم أو الرقم…',
      'aria-label': 'بحث عن طالب', autocomplete: 'off', enterkeyhint: 'search', value: filter.query,
    });
    const input = search;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => { filter.query = input.value; paint(); }, 150);
    });

    const controls = h('div', { class: 'students-controls' },
      h('label', { class: 'search grow' }, icon('search'), input),
      halaqaFilter(students, filter.halaqa, (v) => { filter.halaqa = v; paint(); }));

    const hasPhoto = (s) => s.photo instanceof Blob;
    const missing = students.filter((s) => !hasPhoto(s)).length;
    const photoChips = [['none', 'بدون صورة'], ['with', 'بصورة']].map(([v, label]) => h('button', {
      type: 'button', class: 'chip', 'data-photo-filter': v, 'aria-pressed': String(filter.photo === v),
      onClick: () => {
        filter.photo = filter.photo === v ? 'all' : v;
        for (const c of photoChips) c.setAttribute('aria-pressed', String(c.dataset.photoFilter === filter.photo));
        paint();
      },
    }, label, h('span', { class: 'chip-count num' })));
    // The chips only help while photos are missing (and the lists show photos at all).
    const showChips = missing > 0 && settings.photoDisplay?.lists !== false;
    if (!showChips) filter.photo = 'all';
    const photosBar = showChips ? h('div', { class: 'students-photo-bar' },
      h('div', { class: 'chips', role: 'group', 'aria-label': 'تصفية حسب الصورة' }, photoChips)) : null;
    const countEl = h('span', { class: 'list-meta-count', 'aria-live': 'polite' });
    const sortSel = h('select', {
      class: 'input sort-select', 'data-sort': '', 'aria-label': 'ترتيب',
      onChange: () => {
        sort = sortSel.value;
        saveSettings({ studentsSort: sort }).catch((e) => console.warn('studentsSort not saved', e));
        paint();
      },
    }, SORTS.map(([v, label]) => h('option', { value: v }, label)));
    sortSel.value = sort;
    // One «أدوات» menu holds what is used now and then: printing, quick photos, import and the sort.
    const newCount = scanner ? 0 : newCardStudents(students, settings.cardsPrintedAt).length;
    const cardsLink = h('a', { class: 'tools-item', 'data-action': 'print-cards' }, icon('qr', 20), 'طباعة البطاقات');
    const toolItem = (action, href, ic, label) => h('a', { class: 'tools-item', href, 'data-action': action }, icon(ic, 20), label);
    tools = h('details', { class: 'students-tools' },
      h('summary', { class: 'btn btn-sm' }, icon('more', 18), 'أدوات'),
      h('div', { class: 'students-tools-panel' },
        cardsLink,
        newCount > 0 ? toolItem('print-new', '#/cards?new=1', 'qr', `طباعة الجديدة (${toArabicDigits(newCount)})`) : null,
        !scanner && missing > 0 && !photosDeclined(settings.photoDisplay)
          ? toolItem('quick-photos', '#/students/photos', 'camera', `إضافة الصور بسرعة (${toArabicDigits(missing)})`) : null,
        !scanner ? toolItem('import', '#/students/import', 'sheet', 'استيراد من Excel') : null,
        h('label', { class: 'tools-sort' }, h('span', null, 'ترتيب'), sortSel)));
    // Tabbing out of the open menu closes it (focus moving to somewhere outside it).
    tools.addEventListener('focusout', (e) => {
      if (tools.open && e.relatedTarget && !tools.contains(e.relatedTarget)) tools.open = false;
    });
    const meta = h('div', { class: 'list-meta' }, countEl, tools,
      h('span', { class: 'list-meta-month' }, icon('calendar', 16), 'الحضور في ', monthTitle(month)));
    const listHost = h('div');
    // After a merge the list is drawn again (the merged student is gone, the survivor's counts change).
    const dupNotice = duplicatesNotice(duplicateGroups(students), { onResolved: () => refresh() });
    mount(page, dupNotice, controls, ...(photosBar ? [photosBar] : []), meta, listHost);

    function row(s) {
      const st = stats.get(s.id);
      const n = st.presentCount;
      const rate = st.rate;
      return h('li', null, h('a', { href: `#/student/${encodeURIComponent(s.id)}`, class: 'list-item student-row' },
        avatar(s, 44, 'lists'),
        h('span', { class: 'list-main' },
          h('span', { class: 'list-title' }, s.name),
          h('span', { class: ['list-sub', sort === 'edited' && 'list-sub-wrap'] },
            s.halaqa ? h('span', null, s.halaqa) : h('span', { class: 'faint' }, 'بدون حلقة'),
            h('span', { class: 'dot', 'aria-hidden': 'true' }),
            h('span', { class: 'student-id', dir: 'ltr' }, s.id),
            sort === 'edited' && !s.fromCard
              ? h('span', { class: 'sort-edited' }, `${s.photoAt != null && s.photoAt === s.updatedAt ? 'تغيّرت الصورة' : 'عُدّل'} ${timeAgo(s.updatedAt)}`) : null)),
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
      const base = filterStudents(students, { query: filter.query, halaqa: filter.halaqa });
      const none = base.filter((s) => !hasPhoto(s)).length;
      for (const c of photoChips) c.querySelector('.chip-count').textContent = ` (${toArabicDigits(c.dataset.photoFilter === 'none' ? none : base.length - none)})`;
      const shown = filter.photo === 'all' ? base : base.filter((s) => (filter.photo === 'none') !== hasPhoto(s));
      const filtered = filter.query.trim() || filter.halaqa !== null || filter.photo !== 'all';
      countEl.textContent = filtered
        ? `${countLabel(shown.length, STUDENTS)} من ${toArabicDigits(students.length)}`
        : countLabel(students.length, STUDENTS);
      if (!shown.length) {
        mount(listHost, h('div', { class: 'card' }, emptyState({
          icon: 'search', title: filter.photo === 'none' ? 'لكل الطلاب هنا صور' : 'لا توجد نتائج',
          text: filter.photo === 'all' ? 'جرّب كلمة أخرى أو اختر حلقة مختلفة.' : 'جرّب كلمة أخرى أو حلقة مختلفة، أو ألغِ تصفية الصور.',
        })));
        return;
      }
      mount(listHost, h('ul', { class: ['list student-list', sort === 'edited' && 'student-list-edited'] }, sortStudents(shown, sort, stats).map(row)));
    }

    paint();
  }

  // Reload and draw again; the search keeps its text (pending keystrokes too), focus and caret.
  async function refresh() {
    await load();
    if (!page.isConnected) return;
    const had = search && document.activeElement === search ? [search.selectionStart, search.selectionEnd] : null;
    if (search) filter.query = search.value;
    build();
    if (had && search) {
      search.focus({ preventScroll: true });
      try { search.setSelectionRange(had[0], had[1]); } catch (_) { /* not a text field */ }
    }
  }

  build();
  onDataChange(refresh, { el: page });
  onCleanup(onScannerChange(() => refresh(), { el: page }));
}
