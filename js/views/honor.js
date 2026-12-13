// Honor boards: "المشاركون" (everyone with ≥1 Fajr in the period, alphabetical) and "الأكثر حضوراً"
// (top 10 by days, ties share a rank). Week/month/40/100-day period + halaqa filter; on-screen board styled like the
// shared images; «مشاركة» / «إرسال عبر واتساب» send the board as images of at most N students each (or one
// PDF) with the list as text (any chat or group; ui/share-pages.js). Records pulled from the other phones
// (`fajr:data`) redraw the board, and «مشاركة» reloads before it builds the images.

import { h, icon, mount, emptyState } from '../ui/dom.js';
import { onDataChange } from '../ui/shell.js';
import { avatar } from '../ui/avatar.js';
import { periodPicker, halaqaFilter, monthTitle, spanLabel, currentPeriod, startChanged, DAY_LABELS } from '../ui/period-picker.js';
import { dayUnit, MOSQUE_PATH, WINDOWS_PATH, ART_BOX } from '../ui/board-canvas.js';
import { fileSafe } from '../ui/share.js';
import { openSharePages } from '../ui/share-pages.js';
import { logoUrl, plateClass } from '../ui/brand.js';
import { waButton } from '../ui/whatsapp-share.js';
import { ensureSyncedBeforeSend } from '../ui/sync-status.js';
import { listStudents, listAttendance, getSettings } from '../data/repo.js';
import { participants, topAttendees } from '../core/honor.js';
import { filterStudents, listHalaqat } from '../core/search.js';
import { todayYmd, monthRange, formatHijri, formatGreg } from '../core/dates.js';
import { toArabicDigits, countLabel, nameInStyle } from '../core/format.js';
import { honorText } from '../core/whatsapp.js';

const TABS = [
  { id: 'participants', label: 'المشاركون', subtitle: 'المشاركون في صلاة الفجر' },
  { id: 'top', label: 'الأكثر حضوراً', subtitle: 'الأكثر حضوراً لصلاة الفجر' },
];
const PARTICIPANTS = { one: 'مشارك واحد', two: 'مشاركان', few: 'مشاركين', many: 'مشاركاً' };
const EMPTY = 'لا يوجد حضور في هذه الفترة';
const TOP_SUMMARY = 'بارك الله في مواظبتهم';

// Session state (tab, period, filter) so coming back from a student page keeps the same board.
const state = { tab: 'participants', kind: 'month', value: null, cal: null, offset: null, halaqa: null, setOn: null };

const ART_SVG = `<svg class="board-art" viewBox="0 0 ${ART_BOX.w} ${ART_BOX.h}" preserveAspectRatio="xMidYMax meet" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="ba-sun" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE6A6"/><stop offset=".55" stop-color="#F2B544"/><stop offset="1" stop-color="#F08A6B"/></linearGradient>
    <linearGradient id="ba-lit" x1="0" y1="200" x2="0" y2="340" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#F8C96B"/><stop offset="1" stop-color="#F29A6E"/></linearGradient>
    <clipPath id="ba-clip"><rect width="${ART_BOX.w}" height="${ART_BOX.h}"/></clipPath>
  </defs>
  <g clip-path="url(#ba-clip)">
    <circle cx="400" cy="196" r="176" fill="url(#ba-sun)"/>
    <path class="board-art-ground" d="${MOSQUE_PATH}"/>
    <path d="${WINDOWS_PATH}" fill="url(#ba-lit)" opacity=".85"/>
  </g>
</svg>`;

function filterLabelOf(halaqa) {
  return halaqa === null || halaqa === undefined ? 'جميع الطلاب' : halaqa === '' ? 'بدون حلقة' : halaqa;
}

function medal(rank) {
  return rank <= 3
    ? h('span', { class: `medal medal-${rank}`, 'aria-label': `المركز ${toArabicDigits(rank)}` }, toArabicDigits(rank))
    : h('span', { class: 'rank-num', 'aria-label': `المركز ${toArabicDigits(rank)}` }, toArabicDigits(rank));
}

export async function render(root, params = {}) {
  const settings = await getSettings(); // not appState: importing app.js would boot the app (tests)
  const cal = settings.primaryCalendar === 'greg' ? 'greg' : 'hijri';
  const other = cal === 'hijri' ? 'greg' : 'hijri';
  const offset = Number(settings.hijriOffset) || 0;
  const calOffset = cal === 'hijri' ? offset : 0;
  const logo = settings.mosqueLogo instanceof Blob ? settings.mosqueLogo : null;
  let [students, records, logoSrc] = await Promise.all([listStudents(), listAttendance(), logoUrl(logo)]);
  const today = todayYmd();

  if (TABS.some((t) => t.id === params.tab)) state.tab = params.tab; // deep link: #/honor?tab=top
  // A period chosen on an earlier day (app left open overnight), for another calendar or another Hijri offset
  // (it moves every month boundary) resets to the current one.
  if (state.cal !== cal || state.offset !== offset || state.setOn !== today) {
    state.value = null; state.cal = cal; state.offset = offset; state.setOn = today;
  }
  // A 40 / 100-day start picked, changed or cleared since (here or in the reports): open on that window.
  if (startChanged(state.kind, state.value, today)) state.value = null;
  if (!state.value) state.value = currentPeriod(state.kind, today, cal, calOffset);
  if (state.halaqa && !listHalaqat(students).includes(state.halaqa)) state.halaqa = null;

  let shareSpec = null; // the shown board, for the «مشاركة» dialog
  const reload = async () => {
    [students, records] = await Promise.all([listStudents(), listAttendance()]);
    if (!page.isConnected) return;
    refreshFilter();
    paint();
  };
  // With sync on, «لم تكتمل المزامنة» may come first; the board is reloaded before it is shared.
  const share = async (initial) => {
    if (!shareSpec) return;
    const go = await ensureSyncedBeforeSend({ reload });
    if (go && shareSpec && page.isConnected) openSharePages({ ...shareSpec, perPage: settings.studentsPerImage, initial });
  };

  const page = h('section', { class: 'page honor-page' });
  root.append(page);

  // ---------- controls ----------
  const tabs = h('div', { class: 'segmented is-block honor-tabs', role: 'tablist', 'aria-label': 'نوع اللوحة' },
    TABS.map((t) => h('button', {
      type: 'button', role: 'tab', id: `tab-${t.id}`, 'data-tab': t.id, 'aria-controls': 'honor-board',
      onClick: () => { state.tab = t.id; paint(); },
      onKeydown: (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        state.tab = state.tab === 'top' ? 'participants' : 'top';
        paint();
        tabs.querySelector(`[data-tab="${state.tab}"]`).focus();
      },
    }, t.label)));

  const picker = periodPicker({
    kind: state.kind, value: state.value, cal, offset, today,
    onChange: ({ kind, value }) => { state.kind = kind; state.value = value; paint(); },
  });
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
  const shareBtn = h('button', { type: 'button', class: 'btn btn-primary share-btn', onClick: () => share('images') }, icon('share'), 'مشاركة');
  const waBtn = waButton({ 'data-action': 'wa-share', onClick: () => share('wa') });

  picker.append(filter); // second row of the picker: week/month toggle + halaqa filter
  page.append(tabs, h('div', { class: 'card honor-controls' }, picker, h('div', { class: 'share-actions' }, waBtn, shareBtn)));

  const board = h('div', { class: 'board', id: 'honor-board', role: 'tabpanel' });
  page.append(board);

  function periodLines() {
    if (state.kind === 'month') {
      const range = monthRange(state.value, state.value.cal === 'hijri' ? offset : 0);
      return { range, lines: [monthTitle(state.value), spanLabel(range, other, offset)] };
    }
    const range = { start: state.value.start, end: state.value.end };
    const days = DAY_LABELS[state.kind] ? `${DAY_LABELS[state.kind]}: ` : ''; // «٤٠ يوماً: …»
    return { range, lines: [days + spanLabel(range, cal, offset, true), spanLabel(range, other, offset, true)] };
  }

  function paint() {
    const tab = TABS.find((t) => t.id === state.tab) || TABS[0];
    for (const b of tabs.children) {
      const on = b.dataset.tab === tab.id;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    board.setAttribute('aria-labelledby', `tab-${tab.id}`);

    const { range, lines } = periodLines();
    const pool = state.halaqa === null ? students : filterStudents(students, { halaqa: state.halaqa });
    const filterLabel = filterLabelOf(state.halaqa);
    const isTop = tab.id === 'top';
    const list = isTop
      ? topAttendees(pool, records, range)
      : participants(pool, records, range).map((student) => ({ student }));
    const summary = isTop ? TOP_SUMMARY : countLabel(list.length, PARTICIPANTS);
    const showHalaqa = isTop && state.halaqa === null;

    shareBtn.disabled = !list.length;
    waBtn.disabled = !list.length;
    shareSpec = list.length ? {
      heading: 'مشاركة لوحة الشرف',
      onPerPage: (n) => { settings.studentsPerImage = n; },
      filename: `${isTop ? 'لوحة-الشرف-الأكثر-حضوراً' : 'لوحة-الشرف'}-${fileSafe(lines[0])}.png`,
      title: `لوحة الشرف — ${tab.label} — ${lines[0]}`,
      board: {
        kind: isTop ? 'top' : 'participants',
        title: 'لوحة الشرف',
        subtitle: tab.subtitle,
        period: lines,
        mosqueName: settings.mosqueName || '',
        logo,
        filterLabel,
        summary,
        dateLabel: toArabicDigits(`${formatHijri(today, offset)}هـ — ${formatGreg(today)}م`),
        entries: list.map((x) => ({ student: { ...x.student, name: nameInStyle(x.student.name, settings.shareNames) }, rank: x.rank, count: x.count, line: showHalaqa ? x.student.halaqa || '' : '' })),
      },
      waText: honorText({
        kind: isTop ? 'top' : 'participants',
        mosqueName: settings.mosqueName || '',
        periodLabel: lines[0],
        filterLabel,
        entries: list.map((x) => ({ name: nameInStyle(x.student.name, settings.shareNames), rank: x.rank, count: x.count })),
        allNames: settings.waAllNames === true,
      }),
    } : null;

    const head = h('div', { class: 'board-head' },
      h('div', { class: 'board-sky', 'aria-hidden': 'true' }),
      h('div', { class: 'board-text' },
        logoSrc ? h('span', { class: ['board-logo', plateClass(logoSrc)] }, h('img', { src: logoSrc, alt: settings.mosqueName ? `شعار ${settings.mosqueName}` : 'شعار المسجد' })) : null,
        settings.mosqueName ? h('p', { class: 'board-kicker' }, settings.mosqueName) : null,
        h('h2', { class: 'board-title' }, 'لوحة الشرف'),
        h('p', { class: 'board-subtitle' }, tab.subtitle),
        h('p', { class: 'board-period' }, h('span', null, lines[0]), h('small', null, lines[1])),
        h('span', { class: 'board-pill' }, filterLabel)));
    head.insertAdjacentHTML('beforeend', ART_SVG);

    let body;
    if (!list.length) {
      body = h('div', { class: 'board-body' }, emptyState({
        icon: 'trophy', title: EMPTY, text: 'غيّر الفترة أو الحلقة لعرض لوحة أخرى.',
      }));
    } else if (isTop) {
      body = h('div', { class: 'board-body' },
        h('p', { class: 'board-summary' }, summary),
        h('ol', { class: 'board-ranks' }, list.map((x) => h('li', null,
          h('a', { class: ['board-row', x.rank <= 3 && `is-medal is-rank-${x.rank}`], href: `#/student/${encodeURIComponent(x.student.id)}` },
            medal(x.rank),
            (() => { const a = avatar(x.student, x.rank <= 3 ? 52 : 44, 'boards'); return a ? h('span', { class: 'tile-avatar' }, a) : null; })(),
            h('span', { class: 'board-row-main' },
              h('span', { class: 'board-row-name' }, x.student.name),
              showHalaqa && x.student.halaqa ? h('span', { class: 'board-row-sub' }, x.student.halaqa) : null),
            h('span', { class: 'board-row-count' },
              h('strong', null, toArabicDigits(x.count)), h('small', null, dayUnit(x.count))))))));
    } else {
      body = h('div', { class: 'board-body' },
        h('p', { class: 'board-summary' }, summary),
        h('ul', { class: 'board-grid' }, list.map((x) => h('li', null,
          h('a', { class: 'present-tile board-tile', href: `#/student/${encodeURIComponent(x.student.id)}` },
            (() => { const a = avatar(x.student, 64, 'boards'); return a ? h('span', { class: 'tile-avatar' }, a) : null; })(),
            h('span', { class: 'tile-name' }, x.student.name))))));
    }
    mount(board, head, body);
  }

  paint();
  onDataChange(reload, { el: page });
}
