// Reports: period (شهر / أسبوع / ٤٠ يوماً / ١٠٠ يوم / كل المدة) + halaqa filter, a per-student table (حضور، غياب، النسبة) sortable
// by tapping the headers, and the full Excel export (الملخص / الجدول / السجل) for the same selection —
// downloaded/shared, or sent with «إرسال عبر واتساب» together with a text summary (any chat or group).
// Records pulled from the other phones (`fajr:data`) redraw the report, and both buttons reload before they build.

import { h, icon, mount, emptyState, toast } from '../ui/dom.js';
import { onDataChange } from '../ui/shell.js';
import { periodPicker, halaqaFilter, monthTitle, spanLabel, DAY_LABELS, currentPeriod, startChanged } from '../ui/period-picker.js';
import { exportFullReport, fullReportFile } from '../ui/excel.js';
import { waButton, shareToWhatsApp } from '../ui/whatsapp-share.js';
import { ensureSyncedBeforeSend } from '../ui/sync-status.js';
import { logoUrl, plateClass } from '../ui/brand.js';
import { listStudents, listAttendance, getSettings } from '../data/repo.js';
import { studentStats, sessionDays, presenceIndex } from '../core/attendance.js';
import { fullRange, reportTitle } from '../core/report.js';
import { filterStudents, listHalaqat } from '../core/search.js';
import { todayYmd, monthOf, monthRange, weekRange, datesInRange } from '../core/dates.js';
import { toArabicDigits, countLabel, formatPercent } from '../core/format.js';
import { reportSummaryText } from '../core/whatsapp.js';
import { isScanner, syncLink } from '../ui/sync-gate.js';

const MODES = [
  { id: 'month', label: 'شهر' },
  { id: 'week', label: 'أسبوع' },
  { id: 'd40', label: DAY_LABELS.d40 },
  { id: 'd100', label: DAY_LABELS.d100 },
  { id: 'all', label: 'كل المدة' },
];
const COLUMNS = [
  { key: 'name', label: 'الاسم', first: 'asc' },
  { key: 'halaqa', label: 'الحلقة', first: 'asc', cls: 'col-halaqa' },
  { key: 'present', label: 'حضور', first: 'desc', cls: 'col-num' },
  { key: 'absent', label: 'غياب', first: 'desc', cls: 'col-num' },
  { key: 'rate', label: 'النسبة', first: 'desc', cls: 'col-rate' },
];
const STUDENTS = { one: 'طالب واحد', two: 'طالبان', few: 'طلاب', many: 'طالباً' };

// Session state so coming back from a student page restores the same report.
const state = { mode: 'month', month: null, week: null, d40: null, d100: null, halaqa: null, sort: 'name', dir: 'asc', cal: null, offset: null, setOn: null };

const cmpName = (a, b) => String(a.student.name).localeCompare(String(b.student.name), 'ar');

/** Sort report rows ({student, present, absent, rate}) by name | halaqa | present | absent | rate; null rate = lowest. */
export function sortReportRows(rows, key = 'name', dir = 'asc') {
  const sign = dir === 'desc' ? -1 : 1;
  const val = {
    halaqa: (r) => r.student.halaqa || '',
    present: (r) => r.present,
    absent: (r) => r.absent,
    rate: (r) => (r.rate === null || r.rate === undefined ? -1 : r.rate),
  }[key];
  return [...rows].sort((a, b) => {
    let c;
    if (!val) c = cmpName(a, b);
    else {
      const x = val(a), y = val(b);
      c = typeof x === 'string' ? x.localeCompare(y, 'ar') : x - y;
    }
    return c ? sign * c : cmpName(a, b);
  });
}

function filterLabelOf(halaqa) {
  return halaqa === null || halaqa === undefined ? 'جميع الطلاب' : halaqa === '' ? 'بدون حلقة' : halaqa;
}

/**
 * @param {HTMLElement} root
 * @param {object} [_params]
 * @param {{onRefresh: (fn: () => Promise<void>) => void}} [embed] drawn by the empty state when students arrive: the
 *   report hands its refresh to the empty state's listener (registered with the view) instead of adding its own
 */
export async function render(root, _params, embed) {
  const settings = await getSettings(); // not appState: importing app.js would boot the app (tests)
  const cal = settings.primaryCalendar === 'greg' ? 'greg' : 'hijri';
  const other = cal === 'hijri' ? 'greg' : 'hijri';
  const offset = Number(settings.hijriOffset) || 0;
  const calOffset = cal === 'hijri' ? offset : 0;
  const mosqueName = settings.mosqueName || '';
  let [students, records, logoSrc] = await Promise.all([
    listStudents(), listAttendance(), logoUrl(settings.mosqueLogo instanceof Blob ? settings.mosqueLogo : null),
  ]);
  const today = todayYmd();

  // A new day, calendar or Hijri offset (it moves every month boundary) resets the period to the current one.
  if (state.cal !== cal || state.offset !== offset || state.setOn !== today) {
    state.month = null; state.week = null; state.d40 = null; state.d100 = null; state.cal = cal; state.offset = offset; state.setOn = today;
  }
  if (!state.month) state.month = monthOf(today, cal, calOffset);
  if (!state.week) state.week = weekRange(today);
  // A 40 / 100-day start picked, changed or cleared since (here or on the honor board): open on that window.
  for (const k of ['d40', 'd100']) if (startChanged(k, state[k], today)) state[k] = null;
  if (!state.d40) state.d40 = currentPeriod('d40', today);
  if (!state.d100) state.d100 = currentPeriod('d100', today);
  if (state.halaqa && !listHalaqat(students).includes(state.halaqa)) state.halaqa = null;

  const page = h('section', { class: 'page reports-page' });
  root.append(page);

  if (!students.length) {
    page.append(h('div', { class: 'card card-hero' }, emptyState({
      icon: 'report', title: 'لا يوجد طلاب بعد',
      text: 'ستظهر هنا تقارير الحضور بعد إضافة الطلاب وتسجيل حضورهم.',
      action: isScanner() ? syncLink() : h('a', { href: '#/students/new', class: 'btn btn-primary' }, icon('plus'), 'إضافة طالب'),
    })));
    // Students pulled from the other phones: draw the whole report in place of this page. One listener, registered
    // with this view (the router removes it); once the report is drawn it forwards to the report's refresh.
    let inner = null;
    onDataChange(async () => {
      if (inner) { await inner(); return; }
      if (!(await listStudents()).length || !page.isConnected) return;
      const host = document.createElement('div');
      let next = null;
      await render(host, {}, { onRefresh: (fn) => { next = fn; } });
      if (!page.isConnected) return;
      page.replaceWith(...host.childNodes);
      inner = next;
    });
    return;
  }

  let pre = { sess: sessionDays(records), idx: presenceIndex(records) };

  // ---------- header: the mosque identity (only once a name or logo is set) ----------
  const brandSub = h('span', { class: 'report-brand-sub' });
  if (mosqueName || logoSrc) {
    page.append(h('header', { class: 'card report-brand' },
      logoSrc
        ? h('span', { class: ['logo-plate report-brand-logo', plateClass(logoSrc)] }, h('img', { src: logoSrc, alt: '' }))
        : h('img', { class: 'brand-mark', src: 'icons/icon.svg', alt: '', width: 40, height: 40 }),
      h('div', { class: 'report-brand-text' },
        h('h2', { class: 'report-brand-name' }, mosqueName || 'رجال الفجر'),
        brandSub)));
  }

  // ---------- controls ----------
  const modes = h('div', { class: 'segmented is-block report-modes', role: 'group', 'aria-label': 'نوع الفترة' },
    MODES.map((m) => h('button', {
      type: 'button', 'data-mode': m.id, 'aria-pressed': String(state.mode === m.id),
      onClick: () => { if (state.mode !== m.id) { state.mode = m.id; paintPeriod(); paint(); } },
    }, m.label)));
  const periodHost = h('div', { class: 'report-period' });
  const onFilter = (v) => { state.halaqa = v; paint(); };
  let filter = halaqaFilter(students, state.halaqa, onFilter);
  // After a sync: a halaqa that came with the pull joins the list (the selection is kept).
  let halaqat = listHalaqat(students).join('\n');
  const refreshFilter = () => {
    const now = listHalaqat(students).join('\n');
    if (now === halaqat) return; // unchanged: the control (and its focus) stays
    halaqat = now;
    const next = halaqaFilter(students, state.halaqa, onFilter);
    filter.replaceWith(next);
    filter = next;
  };
  const excelBtn = h('button', { type: 'button', class: 'btn btn-primary report-excel', 'data-action': 'excel', onClick: onExport },
    icon('sheet'), 'تصدير Excel');
  const waBtn = waButton({ class: 'report-wa', 'data-action': 'wa-share', onClick: onWhatsApp });
  page.append(h('div', { class: 'card report-controls' },
    modes, periodHost, h('div', { class: 'report-actions' }, filter, h('div', { class: 'share-actions' }, waBtn, excelBtn))));

  const statsHost = h('div', { class: 'stats report-stats' });
  const tableHost = h('div', { class: 'card card-pad-0 report-table-card' });
  page.append(statsHost, tableHost);

  function current() {
    if (state.mode === 'month') {
      const range = monthRange(state.month, state.month.cal === 'hijri' ? offset : 0);
      return { range, label: monthTitle(state.month) };
    }
    if (state.mode === 'week') {
      const range = { start: state.week.start, end: state.week.end };
      return { range, label: spanLabel(range, cal, offset, true) };
    }
    if (DAY_LABELS[state.mode]) {
      const v = state[state.mode], range = { start: v.start, end: v.end };
      return { range, label: `${DAY_LABELS[state.mode]}: ${spanLabel(range, cal, offset, true)}` };
    }
    return { range: fullRange(students, today), label: 'كل المدة' };
  }

  function paintPeriod() {
    for (const b of modes.children) b.setAttribute('aria-pressed', String(b.dataset.mode === state.mode));
    if (state.mode === 'all') {
      const range = fullRange(students, today);
      mount(periodHost, h('div', { class: 'period' }, h('div', { class: 'period-nav' },
        h('div', { class: 'period-label', 'aria-live': 'polite' },
          h('strong', { class: 'period-title' }, 'كل المدة'),
          h('small', { class: 'period-sub' }, `${spanLabel(range, cal, offset, true)} · ${spanLabel(range, other, offset, true)}`)))));
      return;
    }
    const kind = state.mode;
    mount(periodHost, periodPicker({
      kind, value: state[kind], cal, offset, today, showToggle: false,
      onChange: ({ value }) => { state[kind] = value; paint(); },
    }));
  }

  function pool() {
    return state.halaqa === null ? students : filterStudents(students, { halaqa: state.halaqa });
  }

  const reload = async () => {
    [students, records] = await Promise.all([listStudents(), listAttendance()]);
    pre = { sess: sessionDays(records), idx: presenceIndex(records) };
    if (!page.isConnected) return;
    refreshFilter();
    if (state.mode === 'all') paintPeriod(); // the whole span follows the students
    paint();
  };
  // With sync on, «لم تكتمل المزامنة» may come first; the report is reloaded before it is built. Both buttons
  // share straight from the tap, so the question asks for a fresh tap when the sync outlasted it.
  const readyToSend = () => ensureSyncedBeforeSend({ gesture: true, reload });

  async function onExport(e) {
    const btn = e.currentTarget;
    if (btn.getAttribute('aria-busy') === 'true') return;
    if (!(await readyToSend()) || !page.isConnected) return;
    const { range, label } = current();
    const suffix = state.halaqa === null ? '' : ` ${filterLabelOf(state.halaqa)}`;
    btn.setAttribute('aria-busy', 'true');
    try {
      await exportFullReport({ students: pool(), records, range, today, offset, label: label + suffix, mosqueName });
    } catch (err) {
      toast(err?.message || 'تعذّر إنشاء ملف Excel', 'error');
    } finally {
      btn.removeAttribute('aria-busy');
    }
  }

  // Excel file + summary text to WhatsApp. The workbook is built synchronously inside the tap (or the pre-send
  // question's tap), so the share sheet still counts as user-initiated.
  let summary = null; // figures of the last paint (reportSummaryText input)
  async function onWhatsApp(e) {
    const btn = e.currentTarget;
    if (btn.getAttribute('aria-busy') === 'true' || !summary) return;
    if (!(await readyToSend()) || !summary || !page.isConnected) return;
    const { range, label } = current();
    const suffix = state.halaqa === null ? '' : ` ${filterLabelOf(state.halaqa)}`;
    btn.setAttribute('aria-busy', 'true');
    try {
      const { file, title } = fullReportFile({ students: pool(), records, range, today, offset, label: label + suffix, mosqueName });
      await shareToWhatsApp({ files: [file], text: reportSummaryText({ ...summary, mosqueName, periodLabel: label }), title });
    } catch (err) {
      toast(err?.message || 'تعذّر إنشاء ملف Excel', 'error');
    } finally {
      btn.removeAttribute('aria-busy');
    }
  }

  function paint() {
    const { range, label } = current();
    brandSub.textContent = reportTitle('', `${label}${state.halaqa === null ? '' : ` · ${filterLabelOf(state.halaqa)}`}`);
    const shown = pool();
    const hi = range.end < today ? range.end : today;
    const sessions = range.start <= hi ? datesInRange(range.start, hi).filter((d) => pre.sess.has(d)).length : 0;
    let sumP = 0, sumA = 0;
    const rows = shown.map((student) => {
      const st = studentStats(student, records, range, today, pre);
      sumP += st.presentCount; sumA += st.absentCount;
      return { student, present: st.presentCount, absent: st.absentCount, rate: st.rate };
    });
    excelBtn.disabled = !shown.length;
    waBtn.disabled = !shown.length;
    summary = {
      filterLabel: filterLabelOf(state.halaqa),
      studentCount: shown.length,
      sessionCount: sessions,
      rate: sumP + sumA ? sumP / (sumP + sumA) : null,
      top: [...rows].sort((a, b) => b.present - a.present || cmpName(a, b)).slice(0, 3).map((r) => ({ name: r.student.name, count: r.present })),
    };

    mount(statsHost,
      stat(toArabicDigits(shown.length), 'طالب', 'stat-students'),
      stat(toArabicDigits(sessions), 'أيام التحضير', 'stat-sessions'),
      stat(formatPercent(sumP + sumA ? sumP / (sumP + sumA) : null), 'متوسط الحضور', 'stat-gold'));

    if (!shown.length) {
      mount(tableHost, emptyState({ icon: 'users', title: 'لا يوجد طلاب في هذه الحلقة', text: 'اختر حلقة أخرى.' }));
      return;
    }

    const sorted = sortReportRows(rows, state.sort, state.dir);
    const head = h('tr', null, COLUMNS.map((c) => {
      const on = state.sort === c.key;
      return h('th', { scope: 'col', class: c.cls, 'aria-sort': on ? (state.dir === 'asc' ? 'ascending' : 'descending') : null },
        h('button', {
          type: 'button', class: ['sort-btn', on && 'is-sorted'], 'data-sort': c.key,
          onClick: () => {
            if (state.sort === c.key) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
            else { state.sort = c.key; state.dir = c.first; }
            paint();
            tableHost.querySelector(`[data-sort="${c.key}"]`)?.focus();
          },
        }, c.label, h('span', { class: 'sort-mark', 'aria-hidden': 'true' }, on ? (state.dir === 'asc' ? '▲' : '▼') : '')));
    }));
    const body = sorted.map((r) => {
      const href = `#/student/${encodeURIComponent(r.student.id)}`;
      const pct = r.rate === null ? 0 : Math.round(r.rate * 100);
      return h('tr', { class: 'report-row', onClick: (e) => { if (!e.target.closest('a')) location.hash = href; } },
        h('th', { scope: 'row', class: 'col-name' },
          h('a', { href, class: 'report-name' }, r.student.name),
          h('span', { class: 'report-sub' }, r.student.halaqa || 'بدون حلقة')),
        h('td', { class: 'col-halaqa' }, r.student.halaqa || h('span', { class: 'faint' }, 'بدون حلقة')),
        h('td', { class: 'col-num is-present' }, toArabicDigits(r.present)),
        h('td', { class: 'col-num is-absent' }, toArabicDigits(r.absent)),
        h('td', { class: 'col-rate' },
          h('span', { class: 'rate-text' }, formatPercent(r.rate)),
          h('span', { class: 'meter', 'aria-hidden': 'true' }, h('span', { style: { inlineSize: pct + '%' } }))));
    });
    mount(tableHost,
      h('div', { class: 'report-table-meta' },
        h('strong', null, countLabel(shown.length, STUDENTS)),
        h('span', null, filterLabelOf(state.halaqa))),
      h('div', { class: 'table-wrap' },
        h('table', { class: 'report-table' },
          h('caption', { class: 'sr-only' }, 'حضور الطلاب في الفترة المختارة — اضغط على عنوان العمود للترتيب'),
          h('thead', null, head), h('tbody', null, body))));
  }

  paintPeriod();
  paint();
  if (embed) embed.onRefresh(reload);
  else onDataChange(reload, { el: page });
}

function stat(value, label, cls) {
  return h('div', { class: ['stat stat-sm', cls] },
    h('span', { class: 'stat-value' }, value),
    h('span', { class: 'stat-label' }, label));
}
