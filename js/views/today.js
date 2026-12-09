// Daily report: pick a day (default today) and a halaqa; "حضر ١٨ من ٢٥", present students with their scan
// time, absent students, and «مشاركة» / «إرسال عبر واتساب»: the present board as images of at most N students
// each (or one PDF), with a text summary as the caption, to any chat or group the user picks (ui/share-pages.js).
// «تعديل حضور هذا اليوم» (today or any past day): a checklist of every student, pre-checked = present that day;
// saving sends only what the user changed (checked / unchecked) to repo.setDayAttendance — so a scan or a
// cancellation made meanwhile in another tab is kept — after a confirmation when the day was not a session day or
// when checked students were registered after it (their registration date moves back). Leaving with unsaved
// changes asks first. Records pulled from the other phones (`fajr:data`) redraw the day (not while editing it or
// while a dialog is open), and «مشاركة» reloads before it builds the report.
// At the bottom, «المزيد» links to لوحة الشرف and التقارير (the only way there on a «ماسح», whose nav has three tabs).
// Deep link: #/today?date=YYYY-MM-DD (&focus=date focuses the date picker, &edit=1 opens the edit mode).

import { h, icon, mount, modal, emptyState, toast } from '../ui/dom.js';
import { avatar } from '../ui/avatar.js';
import { onCleanup, setLeaveGuard, onDataChange } from '../ui/shell.js';
import { halaqaFilter } from '../ui/period-picker.js';
import { openSharePages } from '../ui/share-pages.js';
import { waButton } from '../ui/whatsapp-share.js';
import { ensureSyncedBeforeSend } from '../ui/sync-status.js';
import { isScanner } from '../ui/sync-gate.js';
import { listStudents, listAttendance, getSettings, setDayAttendance } from '../data/repo.js';
import { dailyReport, planDayAttendance, byName } from '../core/attendance.js';
import { filterStudents, listHalaqat } from '../core/search.js';
import { todayYmd, addDays, weekday, formatHijri, formatGreg, isValidYmd } from '../core/dates.js';
import { toArabicDigits, countLabel, formatPercent, formatTime, nameInStyle } from '../core/format.js';
import { dailySummaryText, templatesOf } from '../core/whatsapp.js';

const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']; // by getUTCDay
const STUDENTS = { one: 'طالب واحد', two: 'طالبان', few: 'طلاب', many: 'طالباً' };
const NO_SESSION = 'لم يُسجَّل حضور في هذا اليوم';
const NEW_SESSION = 'سيصبح هذا اليوم يوم تحضير ويُحتسب بقية الطلاب غائبين فيه';

// Kept for the session (returning from a student page restores the same day/filter). The day resets when
// the calendar day changes while the app stays open.
const state = { date: null, setOn: null, halaqa: null };

function filterLabelOf(halaqa) {
  return halaqa === null || halaqa === undefined ? 'جميع الطلاب' : halaqa === '' ? 'بدون حلقة' : halaqa;
}

export async function render(root, params = {}) {
  const settings = await getSettings(); // not appState: importing app.js would boot the app (tests)
  const cal = settings.primaryCalendar === 'greg' ? 'greg' : 'hijri';
  const other = cal === 'hijri' ? 'greg' : 'hijri';
  const offset = Number(settings.hijriOffset) || 0;
  let [students, records] = await Promise.all([listStudents(), listAttendance()]);

  const today = todayYmd();
  if (!state.date || state.setOn !== today || state.date > today) { state.date = today; state.setOn = today; }
  if (isValidYmd(params.date)) { state.date = params.date > today ? today : params.date; state.setOn = today; }
  if (state.halaqa && !listHalaqat(students).includes(state.halaqa)) state.halaqa = null;

  const fmt = (ymd, c) => toArabicDigits(c === 'hijri' ? `${formatHijri(ymd, offset)}هـ` : `${formatGreg(ymd)}م`);
  let shareSpec = null; // the shown day's board, for the «مشاركة» dialog
  // Reload students and attendance (a pull from the other phones, a sync before sending) and draw the day again.
  const reload = async () => {
    [students, records] = await Promise.all([listStudents(), listAttendance()]);
    if (!page.isConnected) return;
    refreshFilter();
    if (!edit) { editBtn.hidden = !students.length; paint(); }
  };
  // With sync on, «لم تكتمل المزامنة» may come first (the share dialog keeps the tap that opens the share sheet);
  // the day is reloaded before the report is built, so it holds every scan stored by then.
  const share = async (initial) => {
    if (!shareSpec) return;
    const go = await ensureSyncedBeforeSend({ reload });
    if (go && shareSpec && page.isConnected) openSharePages({ ...shareSpec, perPage: settings.studentsPerImage, initial });
  };

  const page = h('section', { class: 'page today-page' });
  root.append(page);

  // ---------- day picker ----------
  const dayName = h('span', { class: 'day-name' });
  const dayMain = h('strong', { class: 'period-title' });
  const daySub = h('small', { class: 'period-sub' });
  const prev = h('button', { type: 'button', class: 'btn btn-icon btn-ghost', 'aria-label': 'اليوم السابق', title: 'اليوم السابق', onClick: () => go(addDays(state.date, -1)) }, icon('back'));
  const next = h('button', { type: 'button', class: 'btn btn-icon btn-ghost', 'aria-label': 'اليوم التالي', title: 'اليوم التالي', onClick: () => go(addDays(state.date, 1)) }, icon('forward'));
  const dateInput = h('input', {
    type: 'date', class: 'input day-input', max: today, 'aria-label': 'اختيار التاريخ',
    onChange: () => { if (/^\d{4}-\d{2}-\d{2}$/.test(dateInput.value)) go(dateInput.value); },
  });
  const todayBtn = h('button', { type: 'button', class: 'btn btn-sm day-today', onClick: () => go(today) }, 'اليوم');
  const onFilter = (v) => { state.halaqa = v; if (edit) edit.paintList(); else paint(); };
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
  const editBtn = h('button', {
    type: 'button', class: 'btn btn-sm day-edit-btn', 'data-action': 'edit-day', hidden: !students.length, onClick: () => openEdit(),
  }, icon('edit', 18), 'تعديل حضور هذا اليوم');

  page.append(h('div', { class: 'card card-hero day-card' },
    h('div', { class: 'period-nav' }, prev,
      h('div', { class: 'period-label', 'aria-live': 'polite' }, dayName, dayMain, daySub), next),
    h('div', { class: 'day-controls' },
      h('label', { class: 'day-date' }, dateInput), todayBtn, filter, editBtn)));

  const host = h('div', { class: 'today-body' });
  page.append(host);
  // «المزيد»: the weekly screens, for everyone (a «ماسح» has no nav tab for them).
  page.append(h('nav', { class: 'more-row', 'data-more': '', 'aria-label': 'المزيد' },
    h('span', { class: 'more-row-title' }, 'المزيد'),
    h('a', { href: '#/honor', class: 'btn btn-sm btn-ghost' }, icon('trophy', 18), 'لوحة الشرف'),
    h('a', { href: '#/reports', class: 'btn btn-sm btn-ghost' }, icon('report', 18), 'التقارير')));

  function go(ymd) {
    if (ymd > today) ymd = today;
    state.date = ymd;
    paint();
  }
  // Keep the address in step with the shown day (a reload or «back» from a student page shows the same day).
  function syncHash() {
    const want = state.date === today ? '#/today' : `#/today?date=${state.date}`;
    if (location.hash.startsWith('#/today') && location.hash !== want) history.replaceState(null, '', want);
  }
  const dayLabel = (ymd) => `${DAY_NAMES[weekday(ymd)]} ${fmt(ymd, cal)}`;

  // ---------- body ----------
  function paint() {
    const ymd = state.date;
    dayName.textContent = ymd === today ? `اليوم · ${DAY_NAMES[weekday(ymd)]}` : DAY_NAMES[weekday(ymd)];
    dayMain.textContent = fmt(ymd, cal);
    daySub.textContent = fmt(ymd, other);
    dateInput.value = ymd;
    next.disabled = ymd >= today;
    todayBtn.hidden = ymd === today;
    syncHash();

    const shown = state.halaqa === null ? students : filterStudents(students, { halaqa: state.halaqa });
    const rep = dailyReport(shown, records, ymd);

    if (!students.length) {
      shareSpec = null;
      mount(host, h('div', { class: 'card' }, emptyState({
        title: 'لا يوجد طلاب بعد — أضف أول طالب أو امسح بطاقته',
        action: h('a', { href: '#/scan', class: 'btn btn-primary' }, icon('scan'), 'ابدأ المسح'),
      })));
      return;
    }
    if (!rep.isSessionDay) {
      shareSpec = null;
      mount(host, h('div', { class: 'card' }, emptyState({
        title: NO_SESSION,
        text: ymd === today ? 'امسح بطاقات الطلاب لتسجيل حضور اليوم.' : 'إن كان فيه تحضير فسجّل حاضريه، أو اختر يوماً آخر.',
        action: ymd === today
          ? h('a', { href: '#/scan', class: 'btn btn-primary' }, icon('scan'), 'ابدأ المسح')
          : h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'record-day', onClick: () => openEdit() }, icon('edit'), 'تسجيل حضور هذا اليوم'),
      })));
      return;
    }

    const nPresent = rep.present.length;
    const total = nPresent + rep.absent.length;
    const rate = total ? nPresent / total : null;
    const filterLabel = filterLabelOf(state.halaqa);

    const postName = (n) => nameInStyle(n, settings.shareNames); // Settings → المنشورات: names in posts
    shareSpec = nPresent ? {
      heading: 'مشاركة تقرير اليوم',
      filename: `تقرير-الفجر-${ymd}.png`,
      title: `حضور صلاة الفجر — ${fmt(ymd, cal)}`,
      onPerPage: (n) => { settings.studentsPerImage = n; },
      board: {
        kind: 'daily',
        title: 'حضور صلاة الفجر',
        subtitle: `يوم ${DAY_NAMES[weekday(ymd)]}`,
        period: [fmt(ymd, cal), fmt(ymd, other)],
        mosqueName: settings.mosqueName || '',
        logo: settings.mosqueLogo instanceof Blob ? settings.mosqueLogo : null,
        filterLabel,
        summary: `حضر ${toArabicDigits(nPresent)} من ${toArabicDigits(total)}`,
        progress: rate ?? 0,
        dateLabel: `${fmt(today, cal)} — ${fmt(today, other)}`,
        entries: rep.present.map((p) => ({ student: { ...p.student, name: postName(p.student.name) }, line: settings.shareTime === false ? '' : formatTime(p.time) })), // Settings → المنشورات: arrival time on/off
      },
      waText: dailySummaryText({
        template: templatesOf(settings).groupDaily,
        mosqueName: settings.mosqueName || '',
        dateLabel: `${DAY_NAMES[weekday(ymd)]} ${fmt(ymd, cal)} — ${fmt(ymd, other)}`,
        filterLabel,
        present: rep.present.map((p) => postName(p.student.name)),
        absent: rep.absent.map((x) => postName(x.name)),
        total,
        allNames: settings.waAllNames === true,
      }),
    } : null;

    const shareBtn = h('button', {
      type: 'button', class: 'btn btn-primary share-btn', disabled: !nPresent, onClick: () => share('images'),
    }, icon('share'), 'مشاركة');
    const waBtn = waButton({ 'data-action': 'wa-share', disabled: !nPresent, onClick: () => share('wa') });

    const pct = rate === null ? 0 : Math.round(rate * 100);
    const summary = h('div', { class: 'card day-summary' },
      h('div', { class: 'day-ring', style: `--p: ${pct}`, role: 'img', 'aria-label': `نسبة الحضور ${formatPercent(rate)}` },
        h('span', null, formatPercent(rate))),
      h('div', { class: 'day-count' },
        h('p', { class: 'day-count-text' },
          'حضر ', h('strong', { class: 'day-count-num' }, toArabicDigits(nPresent)),
          ' من ', h('strong', null, toArabicDigits(total))),
        h('p', { class: 'day-count-sub' },
          rep.absent.length ? `غاب ${countLabel(rep.absent.length, STUDENTS)}` : 'لم يغب أحد — ما شاء الله',
          state.halaqa !== null ? ` · ${filterLabel}` : '')),
      h('div', { class: 'share-actions' }, waBtn, shareBtn));

    const presentSection = h('section', { class: 'day-section', 'aria-labelledby': 'present-h' },
      h('h2', { class: 'day-section-title', id: 'present-h' },
        h('span', { class: 'status-dot is-present', 'aria-hidden': 'true' }), 'الحاضرون',
        h('span', { class: 'badge badge-present' }, toArabicDigits(nPresent))),
      nPresent
        ? h('ul', { class: 'present-grid' }, rep.present.map((p) => h('li', null,
          h('a', { class: 'present-tile', href: `#/student/${encodeURIComponent(p.student.id)}` },
            (() => { const a = avatar(p.student, 56, 'boards'); return a ? h('span', { class: 'tile-avatar' }, a) : null; })(),
            h('span', { class: 'tile-name' }, p.student.name),
            p.time
              ? h('span', { class: 'tile-time num' }, formatTime(p.time))
              : h('span', { class: 'tile-time is-manual', title: 'سُجِّل يدوياً لاحقاً (دون وقت)' }, 'يدوي')))))
        : h('div', { class: 'card' }, emptyState({ icon: 'users', title: 'لم يحضر أحد من هذه الحلقة' })));

    const absentSection = rep.absent.length ? h('section', { class: 'day-section', 'aria-labelledby': 'absent-h' },
      h('h2', { class: 'day-section-title', id: 'absent-h' },
        h('span', { class: 'status-dot is-absent', 'aria-hidden': 'true' }), 'الغائبون',
        h('span', { class: 'badge badge-absent' }, toArabicDigits(rep.absent.length))),
      h('ul', { class: 'list absent-list' }, rep.absent.map((s) => h('li', null,
        h('a', { class: 'list-item', href: `#/student/${encodeURIComponent(s.id)}` },
          avatar(s, 40, 'boards'),
          h('span', { class: 'list-main' },
            h('span', { class: 'list-title' }, s.name),
            h('span', { class: 'list-sub' }, s.halaqa || 'بدون حلقة')),
          h('span', { class: 'row-chevron', 'aria-hidden': 'true' }, icon('forward', 18))))))) : null;

    mount(host, summary, h('div', { class: 'day-columns' }, presentSection, absentSection));
  }

  // ---------- edit mode: «تعديل حضور هذا اليوم» ----------
  let edit = null; // the open edit panel ({paintList, dirty}) or null
  let searchTimer = 0;
  const onUnload = (e) => { if (edit?.dirty()) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onUnload);
  onCleanup(() => { clearTimeout(searchTimer); window.removeEventListener('beforeunload', onUnload); setLeaveGuard(null); });

  function setNavLocked(on) {
    for (const el of [prev, dateInput, todayBtn]) el.disabled = on;
    next.disabled = on || state.date >= today;
    editBtn.hidden = on || !students.length;
  }

  function openEdit() {
    if (edit || !students.length) return;
    const ymd = state.date;
    const live = students.filter((s) => !s.deleted).sort(byName);
    const was = new Set(dailyReport(live, records, ymd).present.map((p) => p.student.id));
    const checked = new Set(was);
    let query = '';
    shareSpec = null;
    setNavLocked(true);

    const search = h('input', {
      type: 'search', class: 'input', placeholder: 'ابحث بالاسم أو الرقم أو الحلقة', 'aria-label': 'بحث عن طالب',
      autocomplete: 'off', enterkeyhint: 'search', 'data-edit-search': '',
    });
    search.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { query = search.value; paintList(); }, 120); });
    const count = h('span', { class: 'pick-count', 'aria-live': 'polite', 'data-edit-count': '' });
    const list = h('ul', { class: 'list pick-list day-edit-list' });
    const none = h('p', { class: 'pick-none muted', hidden: true }, 'لا نتائج مطابقة');
    const notice = h('p', { class: 'notice notice-warn day-edit-notice', role: 'status', hidden: true }, icon('alert', 18), h('span', null, NEW_SESSION));
    const diffText = h('span', { class: 'day-edit-diff', 'aria-live': 'polite', 'data-edit-diff': '' });
    const saveBtn = h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'save-day', onClick: () => save() }, icon('check'), 'حفظ');
    const cancelBtn = h('button', { type: 'button', class: 'btn btn-ghost', 'data-action': 'cancel-edit', onClick: () => close() }, 'إلغاء');

    const rows = new Map(); // id → {li, cb, badge}
    for (const s of live) {
      // Accessible name = the student's name; the sub-line and the change badge are its description.
      const base = `de-${s.id}`;
      const cb = h('input', {
        type: 'checkbox', class: 'pick-check', value: s.id, checked: checked.has(s.id),
        'aria-labelledby': `${base}-n`, 'aria-describedby': `${base}-s ${base}-b`,
      });
      cb.addEventListener('change', () => { if (cb.checked) checked.add(s.id); else checked.delete(s.id); paintRow(s); paintTotals(); });
      const late = s.registeredOn > ymd;
      const sub = late
        ? h('span', { class: 'list-sub day-edit-late', id: `${base}-s`, title: `تاريخ التسجيل: ${fmt(s.registeredOn, cal)}` }, 'مسجَّل بعد هذا اليوم')
        : h('span', { class: 'list-sub', id: `${base}-s` }, s.halaqa || 'بدون حلقة');
      const badge = h('span', { class: 'badge day-edit-badge', id: `${base}-b`, hidden: true });
      const li = h('li', null, h('label', { class: 'list-item pick-item day-edit-item', 'data-pick': s.id },
        cb, avatar(s, 40, 'lists'), h('span', { class: 'list-main' }, h('span', { class: 'list-title', id: `${base}-n` }, s.name), sub), badge));
      rows.set(s.id, { s, li, cb, badge, late });
    }

    function paintRow(s) {
      const r = rows.get(s.id);
      const on = checked.has(s.id);
      r.cb.checked = on;
      r.li.firstChild.classList.toggle('is-checked', on);
      const [text, kind] = on && !was.has(s.id)
        ? (r.late ? ['يُقدَّم تسجيله', 'badge-gold'] : ['يُضاف', 'badge-present'])
        : !on && was.has(s.id) ? ['يُلغى', 'badge-absent'] : ['', ''];
      r.badge.hidden = !text;
      r.badge.textContent = text;
      r.badge.className = `badge day-edit-badge ${kind}`;
    }
    const pool = () => (state.halaqa === null ? live : filterStudents(live, { halaqa: state.halaqa }));
    const visible = () => filterStudents(pool(), { query }).map((s) => s.id);
    function paintList() {
      const ids = visible();
      const shown = new Set(ids);
      for (const id of ids) list.append(rows.get(id).li); // keep Arabic order
      for (const [id, r] of rows) r.li.hidden = !shown.has(id);
      none.hidden = ids.length > 0;
      paintTotals();
    }
    function paintTotals() {
      const p = pool();
      const n = p.filter((s) => checked.has(s.id)).length;
      count.textContent = `الحاضرون: ${toArabicDigits(n)} من ${toArabicDigits(p.length)}`;
      // A scanner cannot move a registration (a student edit): those students are not recorded, and it says so.
      const plan = planDayAttendance(live, records, ymd, delta(), { moveRegistration: !isScanner() });
      const parts = [];
      if (plan.add.length) parts.push(`يُضاف ${toArabicDigits(plan.add.length)}`);
      if (plan.remove.length) parts.push(`يُلغى ${toArabicDigits(plan.remove.length)}`);
      const changes = parts.length > 0;
      if (plan.skip.length) parts.push(`لن يُسجَّل ${toArabicDigits(plan.skip.length)} (قبل تاريخ تسجيلهم)`);
      diffText.textContent = parts.length ? parts.join(' · ') : 'لا تغييرات بعد';
      diffText.dataset.skip = String(plan.skip.length);
      diffText.classList.toggle('has-changes', changes);
      saveBtn.disabled = !changes;
      notice.hidden = plan.wasSession || !plan.add.length;
    }
    // Only what the user changed: students checked / unchecked relative to what the screen showed.
    const delta = () => ({ add: [...checked].filter((id) => !was.has(id)), remove: [...was].filter((id) => !checked.has(id)) });
    const dirty = () => { const d = delta(); return d.add.length + d.remove.length > 0; };
    const setAll = (on) => {
      for (const id of visible()) { if (on) checked.add(id); else checked.delete(id); paintRow(rows.get(id).s); }
      paintTotals();
    };

    const panel = h('section', { class: 'card day-edit', 'data-day-edit': '', 'aria-labelledby': 'day-edit-h' },
      h('div', { class: 'day-edit-head' },
        h('span', { class: 'day-edit-icon', 'aria-hidden': 'true' }, icon('edit', 22)),
        h('div', null,
          h('h2', { class: 'day-edit-title', id: 'day-edit-h' }, ymd === today ? 'تعديل حضور اليوم' : 'تسجيل حضور يوم سابق'),
          h('p', { class: 'day-edit-sub' }, 'حدِّد من حضر يوم ', h('strong', null, dayLabel(ymd)), ' ثم اضغط «حفظ».'))),
      notice,
      h('label', { class: 'search' }, icon('search'), search),
      h('div', { class: 'pick-bar' }, count,
        h('span', { class: 'pick-bar-actions' },
          h('button', { type: 'button', class: 'btn btn-sm btn-ghost', 'data-pick-all': '', onClick: () => setAll(true) }, 'تحديد الكل'),
          h('button', { type: 'button', class: 'btn btn-sm btn-ghost', 'data-pick-none': '', onClick: () => setAll(false) }, 'إلغاء التحديد'))),
      list, none,
      h('div', { class: 'day-edit-actions' }, diffText, h('span', { class: 'day-edit-buttons' }, cancelBtn, saveBtn)));

    for (const { s } of rows.values()) paintRow(s);
    paintList();
    mount(host, panel);
    edit = { paintList, dirty };
    setLeaveGuard(async () => {
      if (!edit?.dirty()) return true;
      const answer = await modal({
        title: 'تجاهل التغييرات؟',
        body: 'لم تُحفظ تعديلات حضور هذا اليوم بعد.',
        actions: [{ label: 'متابعة التعديل', value: 'stay', kind: 'ghost' }, { label: 'تجاهل ومغادرة', value: 'leave', kind: 'danger' }],
      });
      return answer === 'leave';
    });
    panel.scrollIntoView?.({ block: 'start', behavior: 'instant' });
    setTimeout(() => { if (search.isConnected && matchMedia('(min-width: 600px)').matches) search.focus({ preventScroll: true }); }, 60);

    function close() {
      clearTimeout(searchTimer);
      edit = null;
      setLeaveGuard(null);
      setNavLocked(false);
      paint();
      editBtn.focus({ preventScroll: true });
    }

    let saving = false;
    async function save() {
      if (saving) return;
      const change = delta();
      const scanner = isScanner();
      const plan = planDayAttendance(live, records, ymd, change, { moveRegistration: !scanner });
      if (!plan.add.length && !plan.remove.length) return;
      let moveRegistration = !scanner; // a scanner: plan.move is empty, so no move notice and no «تقديم التسجيل»
      const body = [];
      if (!plan.wasSession && plan.add.length) {
        body.push(h('p', { class: 'notice notice-warn' }, icon('alert', 18), h('span', null, NEW_SESSION)));
      }
      if (plan.move.length) {
        const n = plan.move.length;
        const names = plan.move.map((id) => rows.get(id).s.name);
        body.push(h('div', { class: 'notice notice-warn day-move-notice', 'data-move-count': String(n) }, icon('alert', 18),
          h('div', null,
            h('p', null, h('strong', null, `مسجَّلون بعد هذا اليوم: ${toArabicDigits(n)}`)),
            h('ul', { class: 'day-move-names' }, names.slice(0, 5).map((x) => h('li', null, x)),
              names.length > 5 ? h('li', { class: 'muted' }, `… و${toArabicDigits(names.length - 5)} آخرون`) : null),
            h('p', null, `سيُقدَّم تاريخ ${n === 1 ? 'تسجيله' : 'تسجيلهم'} إلى ${fmt(ymd, cal)} ليُحتسب حضوره في هذا اليوم، `
              + `وتُحتسب ${n === 1 ? 'أيام حضوره المسجَّلة' : 'أيام حضورهم المسجَّلة'} من هذا التاريخ، `
              + `وأيام التحضير من هذا التاريخ فصاعداً، فما لم ${n === 1 ? 'يحضره منها يُسجَّل غياباً له' : 'يحضروه منها يُسجَّل غياباً لهم'}.`))));
      }
      if (body.length) {
        const actions = [{ label: 'رجوع', value: 'cancel', kind: 'ghost' }];
        if (plan.move.length && (plan.add.length > plan.move.length || plan.remove.length)) actions.push({ label: 'حفظ دون تقديم التسجيل', value: 'skip', kind: 'ghost' });
        actions.push({ label: plan.move.length ? 'تقديم التسجيل والحفظ' : 'حفظ', value: 'save', kind: 'primary' });
        const answer = await modal({ title: 'قبل الحفظ', body, actions });
        if ((answer !== 'save' && answer !== 'skip') || !page.isConnected || edit === null) return;
        moveRegistration = answer === 'save';
      }
      saving = true;
      saveBtn.disabled = true;
      try {
        const res = await setDayAttendance(ymd, change, { moveRegistration });
        [students, records] = await Promise.all([listStudents(), listAttendance()]);
        const parts = [`أُضيف ${toArabicDigits(res.added)} وأُلغي ${toArabicDigits(res.removed)}`];
        if (res.moved) parts.push(`قُدِّم تسجيل ${toArabicDigits(res.moved)}`);
        if (res.skipped) parts.push(`لم يُسجَّل ${toArabicDigits(res.skipped)} (قبل تاريخ تسجيلهم)`);
        toast(parts.join(' · '), 'success');
        if (page.isConnected) close();
      } catch (err) {
        toast(err?.message || 'تعذّر الحفظ', 'error');
        saving = false;
        saveBtn.disabled = false;
      }
    }
  }

  paint();
  onDataChange(reload, { busy: () => !!edit, el: page });
  if (params.edit === '1' && students.length) openEdit();
  else if (params.focus === 'date') dateInput.focus({ preventScroll: true });
}
