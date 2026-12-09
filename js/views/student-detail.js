// Student page: profile header, actions, month stats and a month calendar (primary calendar, secondary
// date under each day). Tapping a past/today day lets the supervisor mark or unmark attendance.
// WhatsApp: «إرسال عبر واتساب» sends the shown month's report as text to any chat or group; «مراسلة ولي الأمر»
// opens the parent's chat with an absence / attendance / month-report message from the settings templates.
// A scanner device («ماسح») gets no edit or delete (attendance by hand stays); a change of role redraws the actions.

import { h, icon, mount, modal, confirmDialog, toast, emptyState } from '../ui/dom.js';
import { avatar } from '../ui/avatar.js';
import { periodPicker, calendarParts, monthTitle } from '../ui/period-picker.js';
import { exportStudentReport } from '../ui/excel.js';
import { waButton, shareToWhatsApp, messageParent } from '../ui/whatsapp-share.js';
import { announceSettings } from '../ui/backup-flow.js';
import { duplicatesNotice } from '../ui/duplicates.js';
import { isScanner, onScannerChange } from '../ui/sync-gate.js';
import { onCleanup } from '../ui/shell.js';
import { appState, navigate } from '../app.js';
import {
  getStudent, listStudents, listAttendance, markPresent, unmarkPresent, deleteStudent, getSettings, saveSettings,
} from '../data/repo.js';
import { duplicateGroups } from '../core/names.js';
import { studentStats, dayStatus, sessionDays, presenceIndex } from '../core/attendance.js';
import { todayYmd, monthOf, monthRange, datesInRange, weekday, formatBoth, formatHijri, formatGreg } from '../core/dates.js';
import { toArabicDigits, formatPercent } from '../core/format.js';
import { studentReportText, parentMessage, templatesOf, daysLabel } from '../core/whatsapp.js';

const WEEK_HEAD = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];
const WEEK_SHORT = ['سبت', 'أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة'];
const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']; // by getUTCDay
const STATUS_TEXT = {
  present: 'حاضر', absent: 'غائب', off: 'ليس يوم تحضير', before: 'قبل تاريخ التسجيل', future: 'لم يأتِ بعد',
};
const OFF_WARNING = 'هذا اليوم ليس يوم تحضير؛ تسجيله سيحتسب بقية الطلاب غائبين فيه';

// Last shown month per student ({month, offset}), so returning from the edit page keeps the calendar where it
// was; a change of calendar or Hijri offset (it moves the month boundaries) goes back to the current month.
const shownMonth = new Map();

export async function render(root, params = {}) {
  let settings = appState.settings || await getSettings();
  const cal = settings.primaryCalendar === 'greg' ? 'greg' : 'hijri';
  const other = cal === 'hijri' ? 'greg' : 'hijri';
  const offset = Number(settings.hijriOffset) || 0;
  const calOffset = cal === 'hijri' ? offset : 0; // Gregorian months ignore the Hijri offset.
  const [student, initialRecords, allStudents] = await Promise.all([getStudent(params.id), listAttendance(), listStudents()]);

  const page = h('section', { class: 'page detail-page' });
  root.append(page);

  if (!student) {
    page.append(h('div', { class: 'card' }, emptyState({
      icon: 'user', title: 'الطالب غير موجود', text: 'ربما حُذف هذا الطالب أو أن الرابط غير صحيح.',
      action: h('a', { href: '#/students', class: 'btn btn-primary' }, 'العودة إلى الطلاب'),
    })));
    return;
  }

  let records = initialRecords;
  const today = todayYmd();
  const dateText = (ymd) => toArabicDigits(formatBoth(ymd, offset, cal));
  // Primary-calendar date on top, the other calendar small underneath.
  const fmt = (ymd, c) => toArabicDigits(c === 'hijri' ? formatHijri(ymd, offset) + 'هـ' : formatGreg(ymd) + 'م');
  const dateBlock = (ymd) => h('span', { class: 'date-block' },
    h('span', null, fmt(ymd, cal)), h('small', null, fmt(ymd, other)));
  const saved = shownMonth.get(student.id);
  let month = saved && saved.month.cal === cal && saved.offset === calOffset ? saved.month : monthOf(today, cal, calOffset);

  // ---------- profile ----------
  const enc = encodeURIComponent(student.id);
  const info = [];
  if (student.parentPhone) {
    const digits = student.parentPhone.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
    info.push(infoRow('phone', 'جوال ولي الأمر',
      digits ? h('a', { href: `tel:${digits}`, dir: 'ltr', class: 'phone-link' }, student.parentPhone) : student.parentPhone));
  }
  if (student.birthDate) info.push(infoRow('cake', 'تاريخ الميلاد', dateBlock(student.birthDate)));
  info.push(infoRow('calendar', 'تاريخ التسجيل', dateBlock(student.registeredOn)));

  const excelBtn = h('button', {
    type: 'button', class: 'btn action-tile', 'data-action': 'student-excel', onClick: onExcel,
  }, icon('sheet'), h('span', null, 'تقرير Excel'));

  const profile = h('div', { class: 'card card-hero profile-card' },
    h('div', { class: 'profile-head' },
      (() => { const a = avatar(student, 96, 'lists'); return a ? h('div', { class: 'profile-avatar' }, a) : null; })(),
      h('div', { class: 'profile-id' },
        h('h2', { class: 'profile-name' }, student.name),
        h('div', { class: 'profile-tags' },
          student.halaqa ? h('span', { class: 'badge badge-gold' }, student.halaqa) : h('span', { class: 'badge badge-muted' }, 'بدون حلقة'),
          h('span', { class: 'badge id-badge', dir: 'ltr', title: 'الرقم التعريفي' }, student.id)))),
    h('dl', { class: 'info-list' }, info),
    actionGrid(),
    deleteButton(),
    waActions());

  // تعديل · بطاقة QR · Excel; a scanner: the QR card and Excel only, in two columns (no empty cells).
  function actionGrid() {
    const scanner = isScanner();
    return h('div', { class: ['action-grid', scanner && 'is-two'] },
      scanner ? null : h('a', { href: `#/student/${enc}/edit`, class: 'btn action-tile' }, icon('edit'), h('span', null, 'تعديل')),
      h('a', { href: `#/cards?id=${enc}`, class: 'btn action-tile' }, icon('qr'), h('span', null, 'بطاقة QR')),
      excelBtn);
  }
  // «حذف»: rare and destructive, so a small text button under the tiles (none on a scanner).
  function deleteButton() {
    return isScanner() ? null : h('button', {
      type: 'button', class: 'btn btn-sm btn-ghost action-danger student-delete', 'data-action': 'student-delete', onClick: onDelete,
    }, icon('trash', 16), 'حذف');
  }
  onCleanup(onScannerChange(() => {
    profile.querySelector('.student-delete')?.remove();
    const grid = actionGrid();
    profile.querySelector('.action-grid')?.replaceWith(grid);
    const del = deleteButton();
    if (del) grid.after(del);
    profile.querySelector('.wa-actions')?.replaceWith(waActions());
  }, { el: page }));

  // ---------- calendar ----------
  const statsHost = h('div', { class: 'month-stats' });
  const gridHost = h('div', { class: 'cal', role: 'group', 'aria-label': 'روزنامة الحضور' });
  const picker = periodPicker({
    kind: 'month', value: month, cal, offset, today, showToggle: false,
    onChange: ({ value }) => { month = value; shownMonth.set(student.id, { month, offset: calOffset }); paintCalendar(); },
  });
  const legend = h('div', { class: 'cal-legend', 'aria-hidden': 'true' },
    legendItem('present', 'حاضر'), legendItem('absent', 'غائب'),
    legendItem('off', 'ليس يوم تحضير'), legendItem('today', 'اليوم'));

  const calCard = h('div', { class: 'card calendar-card' },
    h('div', { class: 'calendar-head' }, picker),
    statsHost,
    gridHost,
    legend,
    h('p', { class: 'field-hint cal-tip' }, 'اضغط على يوم لتسجيل الحضور أو إلغائه.'));

  // Another live student has the same name: the same notice as the students list, for this pair only.
  const twins = duplicateGroups(allStudents).filter((g) => g.some((s) => s.id === student.id))
    .map((g) => { const i = g.findIndex((s) => s.id === student.id); return i < 2 ? g : [g[0], g[i]]; });
  const dupNotice = duplicatesNotice(twins, {
    onResolved: (survivor) => { if (page.isConnected) navigate(`#/student/${encodeURIComponent(survivor.id)}`); },
  });
  if (dupNotice) page.append(dupNotice);
  page.append(h('div', { class: 'detail-layout' }, profile, calCard));

  function paintCalendar() {
    const range = monthRange(month, calOffset);
    const pre = { sess: sessionDays(records), idx: presenceIndex(records) };
    const mine = pre.idx.get(student.id) || new Set();
    const st = studentStats(student, records, range, today, pre);

    mount(statsHost,
      stat('حضور', toArabicDigits(st.presentCount), 'stat-present'),
      stat('غياب', toArabicDigits(st.absentCount), 'stat-absent'),
      stat('النسبة', formatPercent(st.rate), 'stat-gold'),
      stat('أطول مواظبة', toArabicDigits(st.longestStreak), 'stat-streak', st.longestStreak ? icon('flame', 16) : null));

    const days = datesInRange(range.start, range.end);
    const lead = (weekday(range.start) + 1) % 7; // Saturday-first columns
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push(h('span', { class: 'cal-blank', 'aria-hidden': 'true' }));
    for (const ymd of days) {
      let status = dayStatus(student, ymd, mine, pre.sess, today);
      if (status !== 'future' && ymd < student.registeredOn) status = 'before';
      const p = calendarParts(ymd, cal, offset);
      const s = calendarParts(ymd, other, offset);
      const tappable = status !== 'future' && status !== 'before';
      const label = `${DAY_NAMES[weekday(ymd)]} ${dateText(ymd)}، ${STATUS_TEXT[status]}${ymd === today ? '، اليوم' : ''}`;
      cells.push(h('button', {
        type: 'button',
        class: ['cal-day', `is-${status}`, ymd === today && 'is-today'],
        'data-ymd': ymd,
        'aria-label': label,
        title: label,
        disabled: !tappable,
        onClick: () => onDay(ymd, status),
      },
      h('span', { class: 'cal-num' }, toArabicDigits(p.d)),
      h('span', { class: 'cal-sub' }, toArabicDigits(s.d))));
    }
    while (cells.length % 7) cells.push(h('span', { class: 'cal-blank', 'aria-hidden': 'true' }));
    const rows = [h('div', { class: 'cal-row cal-head', 'aria-hidden': 'true' },
      WEEK_SHORT.map((d, i) => h('span', { class: 'cal-wd', title: WEEK_HEAD[i] }, d)))];
    for (let i = 0; i < cells.length; i += 7) rows.push(h('div', { class: 'cal-row' }, cells.slice(i, i + 7)));
    mount(gridHost, rows);
  }

  async function onDay(ymd, status) {
    const present = status === 'present';
    const rec = records.find((r) => r.studentId === student.id && r.date === ymd);
    const body = [
      h('p', { class: 'day-sheet-date' }, h('strong', null, DAY_NAMES[weekday(ymd)]), ' ', dateText(ymd)),
      h('p', { class: 'day-sheet-status' },
        h('span', { class: `status-dot is-${status}`, 'aria-hidden': 'true' }),
        present
          ? ['مسجَّل حاضراً', rec?.time ? ` · الساعة ${toArabicDigits(rec.time)}` : '', rec?.method === 'manual' ? ' (يدوياً)' : '']
          : status === 'absent' ? 'مسجَّل غائباً في هذا اليوم' : 'لم يُسجَّل حضور لأي طالب في هذا اليوم'),
    ];
    if (status === 'off' && ymd < today) {
      body.push(h('p', { class: 'notice notice-warn' }, icon('alert', 18), h('span', null, OFF_WARNING)));
    }
    const answer = await modal({
      title: present ? 'إلغاء الحضور' : 'تسجيل حضور',
      body: [h('p', { class: 'day-sheet-name' }, student.name), ...body],
      actions: [
        { label: 'رجوع', value: 'cancel', kind: 'ghost' },
        present
          ? { label: 'إلغاء الحضور', value: 'go', kind: 'danger' }
          : { label: 'تسجيل حضور', value: 'go', kind: 'primary' },
      ],
    });
    if (answer !== 'go' || !page.isConnected) return;
    try {
      if (present) {
        await unmarkPresent(student.id, ymd);
        toast('أُلغي الحضور', 'info');
      } else {
        const res = await markPresent(student.id, ymd, 'manual');
        if (res === 'before-registration') { toast('هذا اليوم قبل تاريخ تسجيل الطالب', 'warn'); return; }
        toast(res === 'already' ? 'مسجَّل مسبقاً' : 'تم تسجيل الحضور', 'success');
      }
      records = await listAttendance();
      if (page.isConnected) paintCalendar();
    } catch (err) {
      toast(err?.message || 'تعذّر الحفظ', 'error');
    }
  }

  // ---------- WhatsApp ----------
  function waActions() {
    const hintId = `wa-hint-${student.id}`;
    const hasPhone = !!student.parentPhone;
    return h('div', { class: 'wa-actions' },
      h('div', { class: 'share-actions' },
        waButton({ 'data-action': 'wa-report', onClick: onWaReport }),
        waButton({
          label: 'مراسلة ولي الأمر', kind: 'soft', 'data-action': 'wa-parent', disabled: !hasPhone,
          'aria-describedby': hasPhone ? null : hintId, onClick: onWaParent,
        })),
      hasPhone ? null : h('p', { class: 'field-hint wa-hint', id: hintId }, icon('info', 16),
        isScanner()
          ? h('span', null, 'لا يوجد رقم جوال لولي الأمر — اطلب من المشرف إضافته.')
          : h('span', null, 'لمراسلة ولي الأمر أضف رقم جواله من ', h('a', { href: `#/student/${enc}/edit` }, 'تعديل'), '.')));
  }

  const monthStats = () => {
    const range = monthRange(month, calOffset);
    return studentStats(student, records, range, today);
  };
  const dayLabel = (ymd) => `${DAY_NAMES[weekday(ymd)]} ${fmt(ymd, cal)}`;

  // The shown month's figures as text, to any chat or group (WhatsApp asks which).
  function onWaReport() {
    const st = monthStats();
    shareToWhatsApp({
      text: studentReportText({
        name: student.name, halaqa: student.halaqa, mosqueName: settings.mosqueName || '', periodLabel: monthTitle(month),
        presentCount: st.presentCount, absentCount: st.absentCount, rate: st.rate, longestStreak: st.longestStreak,
      }),
    });
  }

  async function onWaParent() {
    const all = studentStats(student, records, { start: student.registeredOn, end: today }, today);
    const lastAbsent = all.absent[all.absent.length - 1] || null;
    const lastPresent = all.present[all.present.length - 1] || null;
    const st = monthStats();
    const option = (value, iconName, title, text, disabled = false) => h('button', {
      type: 'button', class: 'restore-option is-wa', 'data-action': value, disabled,
    }, h('span', { class: 'restore-option-icon', 'aria-hidden': 'true' }, icon(iconName, 20)),
    h('span', { class: 'restore-option-text' }, h('strong', null, title), h('span', null, text)));
    const kind = await modal({
      title: 'مراسلة ولي الأمر',
      body: [
        h('p', { class: 'wa-parent-to' }, 'إلى ولي أمر ', h('strong', null, student.name), ' — ',
          h('span', { dir: 'ltr', class: 'num' }, student.parentPhone)),
        h('div', { class: 'restore-options' },
          option('absent', 'x', 'إبلاغ بالغياب', lastAbsent ? `آخر غياب: ${dayLabel(lastAbsent)}` : 'لا يوجد غياب مسجَّل', !lastAbsent),
          option('present', 'check', 'شكر على الحضور', lastPresent ? `آخر حضور: ${dayLabel(lastPresent)}` : 'لا يوجد حضور مسجَّل', !lastPresent),
          option('report', 'report', `تقرير ${monthTitle(month)}`, `حضور ${daysLabel(st.presentCount)} · غياب ${daysLabel(st.absentCount)}`)),
        h('p', { class: 'field-hint' }, 'تُفتح محادثته في واتساب والرسالة مكتوبة، فتراجعها ثم ترسلها. القوالب قابلة للتعديل من الإعدادات.'),
      ],
      actions: [{ label: 'إلغاء', value: 'cancel', kind: 'ghost' }],
      onOpen(dialog, close) {
        for (const b of dialog.querySelectorAll('.restore-option')) b.addEventListener('click', () => close(b.dataset.action));
      },
    });
    if (!['absent', 'present', 'report'].includes(kind) || !page.isConnected) return;
    const tpl = templatesOf(settings);
    const text = parentMessage(kind, {
      template: tpl[{ absent: 'parentAbsent', present: 'parentPresent', report: 'parentReport' }[kind]],
      studentName: student.name, halaqa: student.halaqa, mosqueName: settings.mosqueName || '',
      dateLabel: dayLabel(kind === 'absent' ? lastAbsent || today : lastPresent || today),
      periodLabel: monthTitle(month), presentCount: st.presentCount, absentCount: st.absentCount, rate: st.rate,
    });
    await messageParent({
      phone: student.parentPhone, countryCode: settings.countryCode || '', text,
      // The country code is a synced setting: a scanner uses it for this message only.
      saveCountryCode: async (countryCode) => {
        if (isScanner()) { settings = { ...settings, countryCode }; return; }
        try {
          const next = await saveSettings({ countryCode });
          settings = next;
          announceSettings(next);
        } catch (err) {
          // Made a scanner a moment ago (the repo knew first): the same, for this message only.
          if (err?.code !== 'scanner_only') throw err;
          settings = { ...settings, countryCode };
        }
      },
    });
  }

  // Student report (Excel): the month shown in the calendar, or the whole period since registration.
  async function onExcel() {
    if (excelBtn.getAttribute('aria-busy') === 'true') return;
    const shown = monthTitle(month);
    const answer = await modal({
      title: 'تقرير Excel',
      body: [h('p', { class: 'day-sheet-name' }, student.name), h('p', { class: 'muted' }, 'اختر فترة التقرير')],
      actions: [
        { label: 'رجوع', value: 'cancel', kind: 'ghost' },
        { label: 'كل المدة', value: 'all', kind: 'plain' }, // no .btn-plain rule: the default bordered .btn
        { label: shown, value: 'month', kind: 'primary' },
      ],
    });
    if (answer !== 'month' && answer !== 'all') return;
    const range = answer === 'month'
      ? monthRange(month, calOffset)
      : { start: student.registeredOn < today ? student.registeredOn : today, end: today };
    excelBtn.setAttribute('aria-busy', 'true');
    try {
      await exportStudentReport({ student, records, range, today, offset, label: answer === 'month' ? shown : 'كل المدة' });
    } catch (err) {
      toast(err?.message || 'تعذّر إنشاء ملف Excel', 'error');
    } finally {
      excelBtn.removeAttribute('aria-busy');
    }
  }

  async function onDelete() {
    const ok = await confirmDialog({
      title: `حذف ${student.name}؟`,
      message: 'سيُحذف الطالب وجميع سجلات حضوره',
      confirmLabel: 'حذف',
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteStudent(student.id);
      shownMonth.delete(student.id);
      toast('تم حذف الطالب', 'success');
      navigate('#/students');
    } catch (err) {
      toast(err?.message || 'تعذّر الحذف', 'error');
    }
  }

  paintCalendar();
}

function infoRow(iconName, label, value) {
  return h('div', { class: 'info-row' },
    h('dt', null, h('span', { class: 'info-icon', 'aria-hidden': 'true' }, icon(iconName, 18)), label),
    h('dd', null, value));
}

function stat(label, value, cls, extra = null) {
  return h('div', { class: ['stat stat-sm', cls] },
    h('span', { class: 'stat-value' }, value, extra),
    h('span', { class: 'stat-label' }, label));
}

function legendItem(kind, label) {
  return h('span', { class: 'legend-item' }, h('span', { class: `legend-swatch is-${kind}` }), label);
}
