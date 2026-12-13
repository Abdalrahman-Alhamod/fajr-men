// Settings, in five tabs: عام (name, logo, theme, sound, vibration, calendar, halaqat) · المنشورات (what shared images
// and WhatsApp messages hold, country code, templates) · الصور والبطاقات (photo visibility, card back links) · البيانات
// (backup, restore replace/merge, student import link, reset with auto-backup, install, info) · المزامنة (views/settings-sync.js).
// Every change saves immediately; app.js hears 'fajr:settings' and re-applies theme/branding.
// Does not import app.js (that would boot the app inside the browser tests).

import { h, icon, mount, toast, modal, confirmDialog } from '../ui/dom.js';
import { backupNow, announceSettings, announceDataChange, prepareBackup, safeguardBackup } from '../ui/backup-flow.js';
import { onCleanup } from '../ui/shell.js';
import { normalizeLogo } from '../ui/image.js';
import { logoUrl, plateClass } from '../ui/brand.js';
import {
  getSettings, saveSettings, listStudents, listAttendance, importBackup, resetAttendance,
  renameHalaqa, storageInfo, requestPersistence, previewMerge, getSyncState,
} from '../data/repo.js';
import { validateBackup, MAX_BACKUP_BYTES } from '../core/backup.js';
import {
  TEMPLATE_KEYS, TEMPLATE_INFO, DEFAULT_TEMPLATES, PLACEHOLDERS, MAX_TEMPLATE_CHARS, templatesOf, cleanTemplates,
  isTemplateSet, normalizeCountryCode, toIntlPhone, needsCountryCode, dailySummaryText, parentMessage,
} from '../core/whatsapp.js';
import { listHalaqat } from '../core/search.js';
import { todayYmd, formatHijri, formatGreg } from '../core/dates.js';
import { toArabicDigits, countLabel, formatTime, nameInStyle } from '../core/format.js';
import { APP_VERSION } from '../version.js';
import { PER_IMAGE } from '../core/pages.js';
import { perImageControl } from '../ui/share-pages.js';
import { SOCIAL_KEYS, MAX_SOCIAL_CHARS, cleanSocialLinks, socialEntries, mosquePageHref } from '../core/social.js';
import { mosqueLinkOf } from '../core/mosque-logo.js';
import { syncPanel } from './settings-sync.js';
import { isScanner, onScannerChange, scannerOnlyNotice } from '../ui/sync-gate.js';
import { isStandalone } from '../ui/pwa.js';
import { setupStatus, photosDeclined } from '../core/setup.js';

const STUDENTS = { one: 'طالب واحد', two: 'طالبان', few: 'طلاب', many: 'طالباً' };
const RECORDS = { one: 'سجل حضور واحد', two: 'سجلا حضور', few: 'سجلات حضور', many: 'سجل حضور' };
const OFFSET_WARNING = 'تغيير التعديل يعيد حساب حدود الأشهر الهجرية السابقة';
let uid = 0;

const num = (n) => toArabicDigits(n);
const count = (n, forms) => (n === 0 ? `${num(0)} ${forms.many}` : countLabel(n, forms));

const ARABIC = /[\u0600-\u06FF]/;

/** "تم الدمج: أضيف ٣ طلاب و١٢ سجل حضور" — counts of live (not deleted) records that are new after a merge. */
export function mergeStatsText({ studentsAdded = 0, attendanceAdded = 0 } = {}) {
  const added = [
    studentsAdded ? countLabel(studentsAdded, STUDENTS) : null,
    attendanceAdded ? countLabel(attendanceAdded, RECORDS) : null,
  ].filter(Boolean);
  if (!added.length) return 'تم الدمج: لم يُضف طلاب أو سجلات جديدة';
  return 'تم الدمج: أضيف ' + added.join(' و');
}

/**
 * Confirmation text when a merge would delete or hide live data on this device (a newer reset or newer
 * deletions in the file): the counts, and that a safeguard backup is made first.
 * @param {{studentsRemoved?: number, attendanceRemoved?: number}} preview
 * @returns {string}
 */
export function mergeRemovalMessage({ studentsRemoved = 0, attendanceRemoved = 0 } = {}) {
  const parts = [
    studentsRemoved ? countLabel(studentsRemoved, STUDENTS) : null,
    attendanceRemoved ? countLabel(attendanceRemoved, RECORDS) : null,
  ].filter(Boolean);
  return `في الملف حذف أو تصفير أحدث مما على هذا الجهاز، فسيُحذف منه ${parts.join(' و')}. ستُحفظ نسخة احتياطية من بياناتك الحالية أولاً.`;
}

/** Errors from the repository are Arabic; anything else (IDB/DOM internals) gets a generic message. */
export function restoreErrorText(err) {
  const m = err && typeof err.message === 'string' ? err.message : '';
  return ARABIC.test(m) ? m : 'تعذّرت الاستعادة';
}

async function liveIds() {
  const [st, rec] = await Promise.all([listStudents(), listAttendance()]);
  return { students: new Set(st.map((x) => x.id)), attendance: new Set(rec.map((x) => x.id)) };
}

function formatStamp(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return { ymd: todayYmd(d), time: formatTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`) };
}

function megabytes(bytes) {
  const mb = bytes / (1024 * 1024);
  return toArabicDigits(mb < 10 ? mb.toFixed(1) : String(Math.round(mb))).replace('.', '٫') + ' ميغابايت';
}

/** Radio-like group of buttons: segmented({label, options:[{value,label,attr}], value, onChange}). */
function segmented({ label, options, value, onChange, attr }) {
  const labelId = `seg-${++uid}`;
  const buttons = options.map((o) => h('button', {
    type: 'button', 'aria-pressed': String(o.value === value), [attr]: String(o.value),
    onClick: () => { if (current !== o.value) { set(o.value); onChange(o.value); } },
  }, o.ltr ? h('span', { dir: 'ltr' }, o.label) : o.label));
  let current = value;
  function set(v) {
    current = v;
    options.forEach((o, i) => buttons[i].setAttribute('aria-pressed', String(o.value === v)));
  }
  const el = h('div', { class: 'field' },
    h('span', { class: 'field-label', id: labelId }, label),
    h('div', { class: 'segmented is-block', role: 'group', 'aria-labelledby': labelId }, buttons));
  return { el, set };
}

function toggleRow({ label, hint, checked, onChange }) {
  const input = h('input', { type: 'checkbox', role: 'switch', class: 'switch', checked: !!checked });
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { class: 'setting-row' },
    h('span', { class: 'setting-row-text' }, h('span', { class: 'setting-row-label' }, label),
      hint ? h('span', { class: 'field-hint' }, hint) : null),
    input);
}

function cardTitle(iconName, text) {
  return h('h2', { class: 'card-title settings-title' },
    h('span', { class: 'info-icon', 'aria-hidden': 'true' }, icon(iconName, 18)), text);
}

// Settings tabs: general, posts (shared images and WhatsApp), photos and cards, data, sync (views/settings-sync.js).
const SETTINGS_TABS = [
  { id: 'general', label: 'عام', icon: 'settings' },
  { id: 'posts', label: 'المنشورات', icon: 'share' },
  { id: 'cards', label: 'الصور والبطاقات', short: 'البطاقات', icon: 'qr' },
  { id: 'data', label: 'البيانات', icon: 'database' },
  { id: 'sync', label: 'المزامنة', icon: 'sync' },
];
let currentTab = 'general';
// A scanner device («ماسح») changes only what stays on it (theme, sound, vibration, post options): the synced
// settings, the halaqat, restore and import are not drawn, and «الصور والبطاقات» (all synced) is not a tab.
const SCANNER_HIDDEN_TABS = ['cards'];

// `focus=` scrolls to one card on arrival (the «أدوات التجهيز» links on #/setup).
const FOCUS_CARDS = { halaqat: '[data-card="halaqat"]', social: '[data-card="social"]' };

export async function render(root, params = {}) {
  if (SETTINGS_TABS.some((t) => t.id === params.tab)) currentTab = params.tab;
  // `join=scan` (#/setup «انضم بمسح رمز الجوال الرئيسي»): the sync tab opens on the join scanner. The flag is dropped
  // from the address at once, so a reload or a way back does not open the camera again.
  const startJoin = params.join === 'scan' && !isScanner();
  if (params.join != null) {
    if (startJoin) currentTab = 'sync';
    const [path, query = ''] = location.hash.split('?');
    const q = new URLSearchParams(query);
    if (q.has('join')) {
      q.delete('join');
      const rest = q.toString();
      history.replaceState(null, '', location.pathname + location.search + path + (rest ? '?' + rest : ''));
    }
  }
  const page = h('section', { class: 'page settings-page' });
  root.append(page);
  let busy = false; // one data operation (backup / restore / reset / rename) at a time
  /** Enter/leave a data operation: disables every data button; optional label on one button. */
  function setBusy(on, btn = null, label = null) {
    busy = on;
    for (const b of page.querySelectorAll('[data-act]')) b.disabled = on;
    if (btn) {
      if (on) {
        btn.setAttribute('aria-busy', 'true');
        if (label) { btn.dataset.label = btn.lastChild.textContent; btn.lastChild.textContent = label; }
      } else {
        btn.removeAttribute('aria-busy');
        if (btn.dataset.label) { btn.lastChild.textContent = btn.dataset.label; delete btn.dataset.label; }
      }
    }
  }

  async function save(patch) {
    try {
      const next = await saveSettings(patch);
      announceSettings(next);
      return next;
    } catch (err) {
      console.error(err);
      toast('تعذّر حفظ الإعداد', 'error');
      return null;
    }
  }

  const fileInput = h('input', { type: 'file', accept: '.json,application/json,text/plain,application/octet-stream', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', 'data-file': 'restore' });
  fileInput.addEventListener('change', onRestoreFile);

  // Nodes showing the last backup time, repainted after a backup without re-rendering the page.
  let lastBackupNodes = [];
  let settings = null;
  let syncRole = null; // this device's sync role (null: sync off); a member cannot reset attendance
  // Repaints the card-back phone warning once the country code (another tab) is saved.
  let paintPhoneWarning = () => {};
  let scanner = false;
  // Made once: a redraw (a change of role, a renamed halaqa) keeps it, so a join or an invite in progress goes on.
  let syncEl = null;
  // With sync, the mosque page's address carries the mosque secret (the page then shows the mosque logo).
  let mosqueLink = {};

  async function draw() {
    const [s, students, records, syncState] = await Promise.all([getSettings(), listStudents(), listAttendance(), getSyncState()]);
    settings = s;
    syncRole = syncState?.role ?? null;
    mosqueLink = await mosqueLinkOf(syncState);
    scanner = isScanner();
    lastBackupNodes = [];
    paintPhoneWarning = () => {};
    syncEl ||= syncPanel({ onRole, startJoin });
    const tabs = SETTINGS_TABS.filter((t) => !scanner || !SCANNER_HIDDEN_TABS.includes(t.id));
    if (!tabs.some((t) => t.id === currentTab)) currentTab = 'general';
    // One kind of setting per tab (the open tab is remembered while the app runs).
    const panels = scanner
      ? {
        general: [scannerRoleLine(), scannerOnlyNotice(), generalCard()],
        posts: [postsCard()],
        data: [dataCard(), installCard(), infoCard(students, records), dangerSlot()],
        sync: [syncEl],
      }
      : {
        general: [generalCard(), calendarCard(), halaqatCard(students)],
        posts: [postsCard(), whatsappCard()],
        cards: [photosCard(students), socialCard()],
        data: [dataCard(), installCard(), infoCard(students, records), dangerSlot()],
        sync: [syncEl],
      };
    const panelEls = tabs.map((t) => h('div', {
      class: 'settings-panel', id: `settings-panel-${t.id}`, role: 'tabpanel', 'aria-labelledby': `settings-tab-${t.id}`,
      'data-settings-panel': t.id, hidden: t.id !== currentTab,
    }, panels[t.id]));
    const select = (id, focus = false) => {
      currentTab = id;
      for (const b of tabBtns) {
        const on = b.dataset.settingsTab === id;
        b.setAttribute('aria-selected', String(on));
        b.tabIndex = on ? 0 : -1;
        if (on && focus) b.focus();
      }
      for (const p of panelEls) p.hidden = p.dataset.settingsPanel !== id;
    };
    const tabBtns = tabs.map((t, i) => h('button', {
      type: 'button', role: 'tab', id: `settings-tab-${t.id}`, 'data-settings-tab': t.id, 'aria-controls': `settings-panel-${t.id}`,
      'aria-selected': String(t.id === currentTab), tabIndex: t.id === currentTab ? 0 : -1,
      onClick: () => select(t.id),
      onKeydown: (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const step = e.key === 'ArrowLeft' ? 1 : -1; // RTL: left = next
        select(tabs[(i + step + tabs.length) % tabs.length].id, true);
      },
    }, icon(t.icon, 18), h('span', { class: t.short ? 'tab-long' : null }, t.label), t.short ? h('span', { class: 'tab-short', 'aria-hidden': 'true' }, t.short) : null));
    mount(page,
      scanner ? null : setupRow(students, syncState, records.length > 0),
      h('div', { class: 'segmented is-block settings-tabs', role: 'tablist', 'aria-label': 'أقسام الإعدادات' }, tabBtns),
      ...panelEls,
      scanner ? null : fileInput);
    paintLastBackup();
  }

  // The data tab follows the sync role (a join, a leave or a promotion) without a reload: no reset for a member,
  // no «استبدال» while synced.
  function onRole(role) {
    if (role === syncRole) return;
    syncRole = role;
    const card = page.querySelector('[data-data-card]');
    if (!card) return;
    const next = dataCard();
    card.replaceWith(next);
    page.querySelector('[data-danger-slot]')?.replaceChildren(...[dangerCard()].filter(Boolean));
    lastBackupNodes = lastBackupNodes.filter((n) => n.isConnected);
    paintLastBackup();
    if (busy) for (const b of next.querySelectorAll('[data-act]')) b.disabled = true;
  }

  function lastBackupText() {
    if (!settings?.lastBackupAt) return 'لم تُحفظ نسخة بعد';
    const { ymd, time } = formatStamp(settings.lastBackupAt);
    const cal = settings.primaryCalendar === 'greg' ? 'greg' : 'hijri';
    const date = cal === 'greg' ? formatGreg(ymd) : formatHijri(ymd, Number(settings.hijriOffset) || 0) + 'هـ';
    return `${toArabicDigits(date)} — ${time}`;
  }
  function paintLastBackup() {
    for (const n of lastBackupNodes) n.textContent = lastBackupText();
  }

  // ---------- «تجهيز البرنامج» ----------
  // Always the first row (above the tabs): the way back to the setup list, with how many required items are done.
  function setupRow(students, syncState, hasAttendance) {
    const st = setupStatus({ settings, students, syncOn: !!syncState, standalone: isStandalone(), hasAttendance });
    const ready = st.done === st.total;
    return h('a', { href: '#/setup', class: 'card setup-row', 'data-setup-row': '' },
      h('span', { class: 'info-icon', 'aria-hidden': 'true' }, icon(ready ? 'check' : 'sunrise', 20)),
      h('span', { class: 'setup-row-text' }, 'تجهيز البرنامج'),
      h('span', { class: ['badge', ready ? 'badge-present' : 'badge-gold'] }, `${num(st.done)} من ${num(st.total)}`),
      h('span', { class: 'row-chevron', 'aria-hidden': 'true' }, icon('forward', 18)));
  }

  // ---------- عام ----------
  function generalCard() {
    const nameId = `set-name-${++uid}`;
    const nameInput = h('input', {
      id: nameId, class: 'input', type: 'text', dir: 'auto', autocomplete: 'off', maxlength: '60',
      value: settings.mosqueName || '', placeholder: 'مثال: جامع النور',
    });
    let timer = 0;
    const flush = () => {
      clearTimeout(timer);
      const v = nameInput.value.trim();
      if (v !== (settings.mosqueName || '')) {
        settings.mosqueName = v;
        save({ mosqueName: v });
      }
    };
    nameInput.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(flush, 500); });
    nameInput.addEventListener('change', flush);

    const theme = segmented({
      label: 'المظهر', attr: 'data-theme-pref', value: settings.theme || 'auto',
      options: [
        { value: 'auto', label: 'تلقائي' },
        { value: 'light', label: 'فاتح' },
        { value: 'dark', label: 'داكن' },
      ],
      onChange: (v) => { settings.theme = v; save({ theme: v }); },
    });

    const canVibrate = typeof navigator.vibrate === 'function';
    return h('div', { class: 'card' },
      cardTitle('settings', 'عام'),
      h('div', { class: 'form-fields' },
        theme.el,
        h('div', { class: 'setting-rows' },
          toggleRow({ label: 'الصوت عند المسح', checked: settings.sound !== false, onChange: (v) => save({ sound: v }) }),
          toggleRow({
            label: 'الاهتزاز عند المسح', checked: settings.vibrate !== false, onChange: (v) => save({ vibrate: v }),
            hint: canVibrate ? null : 'هذا الجهاز لا يدعم الاهتزاز من المتصفح.',
          })),
        // The mosque name and logo sync: a scanner keeps only this device's choices.
        scanner ? null : h('div', { class: 'field' },
          h('label', { class: 'field-label', for: nameId }, 'اسم المسجد/البرنامج'),
          nameInput,
          h('span', { class: 'field-hint' }, 'يظهر في لوحات الشرف والتقارير وبطاقات QR.')),
        scanner ? null : logoField()));
  }

  // ---------- الصور ----------
  // Where student photos appear (settings.photoDisplay; shared, travels in backups). Off = no avatar at all there.
  function photosCard(students) {
    const pd = settings.photoDisplay || {};
    const row = (key, label, hint) => {
      const el = toggleRow({
        label, hint, checked: pd[key] !== false,
        onChange: (v) => { settings.photoDisplay = { ...settings.photoDisplay, [key]: v }; save({ photoDisplay: { [key]: v } }); },
      });
      el.querySelector('input').dataset.photo = key;
      return el;
    };
    const missing = students.filter((x) => !(x.photo instanceof Blob)).length;
    return h('div', { class: 'card', 'data-card': 'photos' },
      cardTitle('image', 'الصور'),
      h('p', { class: 'field-hint' }, 'اختر أين تظهر صور الطلاب. عند الإيقاف لا تظهر الصورة ولا الحرف الأول، ويتسع المكان لبقية المحتوى.'),
      h('div', { class: 'setting-rows' },
        row('scan', 'شاشة المسح', 'شريط النتيجة وقائمة آخر المسجَّلين'),
        row('cards', 'البطاقات المطبوعة وصورها', 'بطاقات QR وبطاقات التعليق وصورها عالية الدقة'),
        row('boards', 'لوحات الشرف وتقرير اليوم (الصور والمشاركة)', 'على الشاشة وفي الصور المشارَكة'),
        row('lists', 'قوائم الطلاب والتقارير على الشاشة', 'قائمة الطلاب وصفحة الطالب وقوائم الاختيار')),
      h('div', { class: 'photo-missing', 'data-photo-missing': String(missing) },
        h('span', null, !students.length ? 'لا يوجد طلاب بعد'
          : missing ? `بدون صورة: ${countLabel(missing, STUDENTS)} من ${num(students.length)}` : 'لكل الطلاب صور'),
        missing && !photosDeclined(pd) ? h('a', { class: 'btn btn-sm', href: '#/students/photos' }, icon('camera', 18), 'إضافة الصور بسرعة') : null));
  }

  // ---------- شعار المسجد ----------
  function logoField() {
    const labelId = `logo-${++uid}`;
    const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', 'data-file': 'logo' });
    const pickLabel = h('span', null, 'رفع الشعار');
    const pickBtn = h('button', { type: 'button', class: 'btn btn-sm', 'data-act': 'logo-pick', onClick: () => { if (!busyLogo) input.click(); } },
      icon('upload'), pickLabel);
    const removeBtn = h('button', { type: 'button', class: 'btn btn-sm btn-ghost logo-remove', 'data-act': 'logo-remove', hidden: true, onClick: onRemove },
      icon('trash'), 'إزالة');
    const previews = h('div', { class: 'logo-previews', 'aria-live': 'polite' });
    const field = h('div', { class: 'field logo-field', role: 'group', 'aria-labelledby': labelId },
      h('span', { class: 'field-label', id: labelId }, 'شعار المسجد'),
      previews,
      h('div', { class: 'logo-actions' }, pickBtn, removeBtn),
      h('span', { class: 'field-hint' }, 'صورة PNG أو JPEG أو WebP (حتى ٥ ميغابايت)، والأجمل PNG بخلفية شفافة. تُصغَّر تلقائياً وتظهر في الشريط الجانبي ولوحات الشرف والتقارير وبطاقات QR.'),
      input);
    let busyLogo = false;
    let paintId = 0;

    async function paint() {
      const id = ++paintId;
      const blob = settings.mosqueLogo instanceof Blob ? settings.mosqueLogo : null;
      const src = blob ? await logoUrl(blob) : null; // no await without a logo: the empty state paints at once
      if (id !== paintId) return;
      const tile = (cls, label) => h('figure', { class: ['logo-preview', cls] },
        h('span', { class: ['logo-plate', plateClass(src)] }, h('img', { src, alt: `معاينة الشعار على خلفية ${label}` })),
        h('figcaption', null, label));
      if (src) mount(previews, tile('is-light', 'فاتحة'), tile('is-dark', 'داكنة'));
      else {
        mount(previews, h('button', { type: 'button', class: 'logo-empty', onClick: () => { if (!busyLogo) input.click(); } },
          icon('image', 28), h('span', null, 'لم يُضف شعار بعد')));
      }
      pickLabel.textContent = src ? 'تغيير الشعار' : 'رفع الشعار';
      removeBtn.hidden = !src;
    }

    function setBusyLogo(on) {
      busyLogo = on;
      field.classList.toggle('is-busy', on);
      if (on) pickBtn.setAttribute('aria-busy', 'true'); else pickBtn.removeAttribute('aria-busy');
    }

    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      input.value = '';
      if (!file || busyLogo) return;
      setBusyLogo(true);
      try {
        const blob = await normalizeLogo(file);
        const next = await save({ mosqueLogo: blob });
        if (!next) return;
        settings.mosqueLogo = next.mosqueLogo;
        await paint();
        toast('تم حفظ الشعار', 'success');
      } catch (err) {
        const known = ARABIC.test(err?.message || ''); // normalizeLogo's own messages: the user picked a bad file
        if (!known) console.error(err);
        toast(known ? err.message : 'تعذّر قراءة الصورة', 'error');
      } finally {
        setBusyLogo(false);
      }
    });

    async function onRemove() {
      if (busyLogo) return;
      setBusyLogo(true);
      try {
        const ok = await confirmDialog({
          title: 'إزالة الشعار؟',
          message: 'سيختفي الشعار من التطبيق ولوحات الشرف والتقارير وبطاقات QR. يمكنك رفعه مجدداً في أي وقت.',
          confirmLabel: 'إزالة', danger: true,
        });
        if (!ok) return;
        const next = await save({ mosqueLogo: null });
        if (!next) return;
        settings.mosqueLogo = null;
        await paint();
        toast('أُزيل الشعار');
      } finally {
        setBusyLogo(false);
      }
    }

    paint();
    return field;
  }

  // ---------- التقويم ----------
  function calendarCard() {
    const today = todayYmd();
    const primary = segmented({
      label: 'الشهر الأساسي', attr: 'data-cal', value: settings.primaryCalendar === 'greg' ? 'greg' : 'hijri',
      options: [{ value: 'hijri', label: 'هجري' }, { value: 'greg', label: 'ميلادي' }],
      onChange: (v) => { settings.primaryCalendar = v; save({ primaryCalendar: v }); paintLastBackup(); },
    });
    const preview = h('strong', { class: 'hijri-preview-date' });
    const warn = h('p', { class: 'field-warn', hidden: true, role: 'status' }, icon('alert', 16), OFFSET_WARNING);
    const paintPreview = () => {
      preview.textContent = toArabicDigits(formatHijri(today, Number(settings.hijriOffset) || 0)) + 'هـ';
    };
    const offset = segmented({
      label: 'تعديل التاريخ الهجري', attr: 'data-offset', value: Number(settings.hijriOffset) || 0,
      options: [
        { value: -1, label: '−١', ltr: true },
        { value: 0, label: '٠', ltr: true },
        { value: 1, label: '+١', ltr: true },
      ],
      onChange: (v) => { settings.hijriOffset = v; paintPreview(); warn.hidden = false; save({ hijriOffset: v }); paintLastBackup(); },
    });
    paintPreview();
    return h('div', { class: 'card' },
      cardTitle('calendar', 'التقويم'),
      h('div', { class: 'form-fields' },
        primary.el,
        h('p', { class: 'field-hint settings-hint' }, 'يحدد حدود «الشهر» في الروزنامة ولوحات الشرف والتقارير. كل تاريخ يُعرض بالتقويمين معاً.'),
        offset.el,
        h('div', { class: 'hijri-preview' },
          h('span', { class: 'muted' }, 'اليوم: '), preview,
          h('span', { class: 'muted' }, ` (${toArabicDigits(formatGreg(today))}م)`)),
        h('p', { class: 'field-hint settings-hint' }, 'لمطابقة رؤية الهلال المحلية؛ التعديل يُطبَّق على كل التواريخ.'),
        warn));
  }

  // ---------- واتساب: رمز الدولة + قوالب الرسائل ----------
  function whatsappCard() {
    return h('div', { class: 'card wa-settings' },
      cardTitle('whatsapp', 'واتساب'),
      h('div', { class: 'form-fields' },
        countryCodeField(),
        h('p', { class: 'notice wa-groups-note' }, icon('users', 18),
          h('span', null, h('strong', null, 'الإرسال إلى مجموعة: '),
            'اضغط «إرسال عبر واتساب» في تقرير اليوم أو لوحة الشرف أو التقارير، ثم اختر المجموعة (مثل مجموعة الحلقة أو أولياء الأمور) من قائمة واتساب. لا يستطيع أي تطبيق النشر في مجموعة تلقائياً، فالاختيار والإرسال يكونان منك.')),
        templatesField()));
  }

  // ---------- المنشورات: what the shared images and WhatsApp messages contain ----------
  function postsCard() {
    return h('div', { class: 'card', 'data-card': 'posts' },
      cardTitle('share', 'المنشورات'),
      h('p', { class: 'field-hint' }, 'ما يظهر في صور تقرير اليوم ولوحات الشرف المشارَكة، وفي رسائل واتساب المرسلة معها.'),
      h('div', { class: 'form-fields' },
        scanner ? null : perImageField(), // synced
        nameStyleField(),
        toggleRow({
          label: 'كل الأسماء في رسالة واتساب',
          hint: 'عند التفعيل تُرسل القائمة كاملة في رسالة واحدة مهما طالت. عند الإيقاف تُختصر القائمة الطويلة («… و٣٠ آخرون»). الصور تحمل كل الأسماء دائماً.',
          checked: settings.waAllNames === true,
          onChange: (v) => save({ waAllNames: v }).then((next) => { if (next) settings.waAllNames = next.waAllNames; }),
        }),
        toggleRow({
          label: 'إظهار ساعة الوصول في تقرير اليوم المشارَك',
          hint: 'عند الإيقاف تُنشر صور تقرير اليوم بالأسماء فقط، دون ساعة وصول كل طالب.',
          checked: settings.shareTime !== false,
          onChange: (v) => save({ shareTime: v }).then((next) => { if (next) settings.shareTime = next.shareTime; }),
        })));
  }

  // Names in shared posts (settings.shareNames): full, first + last, or first only (core/format nameInStyle).
  function nameStyleField() {
    const id = `set-names-${++uid}`;
    const opts = [['full', 'كاملة'], ['short', 'الاسم الأول والأخير'], ['first', 'الاسم الأول فقط']];
    const sample = h('span', { class: 'field-hint' });
    const paint = (v) => { sample.textContent = `مثال: ${nameInStyle('عبد الرحمن سالم محمد العمري', v)}`; };
    const select = h('select', { id, class: 'input', 'data-field': 'share-names' },
      opts.map(([v, label]) => h('option', { value: v, selected: (settings.shareNames || 'full') === v }, label)));
    select.addEventListener('change', () => {
      paint(select.value);
      save({ shareNames: select.value }).then((next) => { if (next) settings.shareNames = next.shareNames; });
    });
    paint(settings.shareNames || 'full');
    return h('div', { class: 'field' }, h('label', { class: 'field-label', for: id }, 'الأسماء في المنشورات (الصور ورسائل واتساب)'), select, sample);
  }

  // ---------- الوجه الخلفي للبطاقات: روابط المسجد (رموز QR على ظهر البطاقات) ----------
  function socialCard() {
    const fields = [
      { key: 'whatsapp', label: 'رابط مجموعة واتساب', placeholder: 'https://chat.whatsapp.com/…' },
      { key: 'telegram', label: 'رابط أو معرّف تيليجرام', placeholder: '@mosque' },
      { key: 'facebook', label: 'رابط صفحة فيسبوك', placeholder: 'https://facebook.com/…' },
      { key: 'phone', label: 'رقم واتساب للتواصل مع المسجد', placeholder: '+9665xxxxxxxx', inputmode: 'tel', type: 'tel' },
    ];
    const inputs = {};
    let timer = 0;
    const current = () => {
      const out = {};
      for (const k of SOCIAL_KEYS) out[k] = (inputs[k]?.value || '').trim().slice(0, MAX_SOCIAL_CHARS);
      return out;
    };
    const flush = () => {
      clearTimeout(timer);
      timer = 0;
      const next = current();
      const prev = cleanSocialLinks(settings.socialLinks);
      paintBackLink();
      if (SOCIAL_KEYS.every((k) => next[k] === prev[k])) return;
      settings.socialLinks = next;
      save({ socialLinks: next });
    };
    // «رمز صفحة المسجد على ظهر البطاقة» (device-local, default on): the card back prints one QR, the mosque page
    // (mosque/), which carries the name and every link above in its address. «فتح الصفحة» shows it as printed.
    const pageHref = () => mosquePageHref(new URL('.', location.href).href, settings.mosqueName, current(), settings.countryCode, mosqueLink);
    const backHint = h('span', { class: 'field-hint', 'data-back-hint': '' });
    const backToggle = toggleRow({
      label: 'رمز صفحة المسجد على ظهر البطاقة',
      checked: settings.cardBackMosque !== false,
      onChange: (v) => { settings.cardBackMosque = v; save({ cardBackMosque: v }); paintBackLink(); },
    });
    backToggle.dataset.field = 'card-back-mosque';
    backToggle.querySelector('.setting-row-text')?.append(backHint);
    const openPage = h('a', { class: 'btn mosque-open', href: pageHref(), target: '_blank', rel: 'noopener', 'data-act': 'open-mosque-page' },
      icon('external', 18), 'فتح الصفحة');
    openPage.addEventListener('click', () => { openPage.href = pageHref(); });
    function paintBackLink() {
      openPage.href = pageHref();
      const n = socialEntries(current(), settings.countryCode).length;
      backHint.textContent = settings.cardBackMosque === false ? 'لا يُطبع رمز على ظهر البطاقة'
        : n ? 'رمز واحد يفتح صفحة المسجد: اسمه وكل رابط أدخلته أعلاه'
          : 'رمز واحد يفتح صفحة المسجد: اسمه وشعار البرنامج، وتظهر فيها الروابط حين تضيفها';
    }
    const rows = fields.map((f) => {
      const id = `set-social-${f.key}-${++uid}`;
      const input = h('input', {
        id, class: 'input input-ltr', type: f.type || 'text', dir: 'ltr', autocomplete: 'off',
        maxlength: String(MAX_SOCIAL_CHARS), placeholder: f.placeholder,
        value: cleanSocialLinks(settings.socialLinks)[f.key], 'data-social': f.key,
        ...(f.inputmode ? { inputmode: f.inputmode } : {}),
      });
      input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(flush, 600); paintBackLink(); });
      input.addEventListener('change', flush);
      input.addEventListener('blur', () => { if (timer) flush(); });
      inputs[f.key] = input;
      if (f.key !== 'phone') return h('div', { class: 'field' }, h('label', { class: 'field-label', for: id }, f.label), input);
      // A local number (leading 0) cannot become a wa.me QR without the country code: say so instead of
      // silently printing no QR.
      const warnId = `${id}-warn`;
      const warn = h('span', { class: 'field-error', id: warnId, hidden: true, 'data-social-warning': 'phone' },
        'رقم محلي دون رمز الدولة: أدخل رمز الدولة في الإعدادات ← المنشورات ← واتساب، أو اكتب الرقم بالصيغة الدولية');
      input.setAttribute('aria-describedby', warnId);
      paintPhoneWarning = () => { warn.hidden = !(needsCountryCode(input.value) && !settings.countryCode); };
      input.addEventListener('input', () => paintPhoneWarning());
      paintPhoneWarning();
      return h('div', { class: 'field' }, h('label', { class: 'field-label', for: id }, f.label), input, warn);
    });
    onCleanup(() => { if (timer) flush(); });
    paintBackLink();
    return h('div', { class: 'card social-settings', 'data-card': 'social' },
      cardTitle('qr', 'الوجه الخلفي للبطاقات'),
      h('div', { class: 'form-fields' },
        ...rows,
        backToggle,
        h('div', { class: 'mosque-open-row' }, openPage),
        h('p', { class: 'field-hint' }, 'يحمل ظهر البطاقة اسم المسجد وشعاره ورمز «صفحة المسجد»، ومع المزامنة سطر «بوابة الأهل» (فعّل «طباعة الوجه الخلفي» في صفحة البطاقات). بيانات الصفحة في الرابط نفسه ولا تُحفظ في أي مكان؛ اترك حقلاً فارغاً لإخفائه منها.')));
  }

  // Students per shared image (settings.studentsPerImage, 5–40; also adjustable in the share dialog).
  function perImageField() {
    let timer = 0;
    const control = perImageControl({
      value: settings.studentsPerImage,
      onChange: (n) => {
        settings.studentsPerImage = n;
        clearTimeout(timer);
        timer = setTimeout(() => { timer = 0; save({ studentsPerImage: n }); }, 300);
      },
    });
    onCleanup(() => { if (timer) { clearTimeout(timer); save({ studentsPerImage: settings.studentsPerImage }); } });
    return h('div', { class: 'field per-image-field', 'data-field': 'per-image' },
      control.el,
      h('span', { class: 'field-hint' }, `تُرسل لوحات الشرف وتقرير اليوم في عدة صور بهذا العدد على الأكثر (من ${num(PER_IMAGE.min)} إلى ${num(PER_IMAGE.max)}، والافتراضي ${num(PER_IMAGE.def)})، فتبقى الأسماء واضحة بعد ضغط واتساب. يمكن تغييره أيضاً في نافذة المشاركة.`));
  }

  function countryCodeField() {
    const id = `set-cc-${++uid}`;
    const hintId = `${id}-hint`;
    const input = h('input', {
      id, class: 'input input-ltr cc-input', type: 'text', inputmode: 'numeric', dir: 'ltr', autocomplete: 'off',
      maxlength: '6', placeholder: '966', value: settings.countryCode || '', 'aria-describedby': hintId,
    });
    const error = h('span', { class: 'field-error', hidden: true, role: 'alert' }, 'رمز الدولة أرقام فقط، من رقم إلى ٤ أرقام، مثل ٩٦٦');
    const example = h('span', { class: 'field-hint cc-example', id: hintId });
    const paintExample = (code) => {
      const intl = code ? toIntlPhone('0501234567', code) : null;
      mount(example, intl
        ? ['أرقام أولياء الأمور التي تبدأ بـ ٠ تُحوَّل هكذا: ', h('span', { dir: 'ltr', class: 'num' }, `0501234567 → +${intl}`)]
        : 'دون رمز الدولة يُسأل عنه عند أول رسالة لولي أمر رقمه يبدأ بـ ٠.');
    };
    let timer = 0;
    const flush = () => {
      clearTimeout(timer);
      const v = normalizeCountryCode(input.value);
      const bad = v === null;
      error.hidden = !bad;
      input.setAttribute('aria-invalid', String(bad));
      if (bad) return;
      paintExample(v);
      if (v !== (settings.countryCode || '')) {
        // The in-memory copy changes only once the value is stored.
        save({ countryCode: v }).then((next) => {
          if (!next) return;
          settings.countryCode = next.countryCode;
          paintPhoneWarning();
        });
      }
    };
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const v = normalizeCountryCode(input.value);
      if (v === null) { error.hidden = false; input.setAttribute('aria-invalid', 'true'); return; }
      error.hidden = true;
      input.setAttribute('aria-invalid', 'false');
      timer = setTimeout(flush, 500);
    });
    input.addEventListener('change', () => {
      flush();
      const v = normalizeCountryCode(input.value);
      if (v !== null && v !== input.value) input.value = v; // «+966» / «٩٦٦» are shown as 966
    });
    onCleanup(() => { if (timer) flush(); });
    paintExample(settings.countryCode || '');
    return h('div', { class: 'field' },
      h('label', { class: 'field-label', for: id }, 'رمز الدولة'),
      h('span', { class: 'cc-wrap', dir: 'ltr' }, h('span', { class: 'cc-plus', 'aria-hidden': 'true' }, '+'), input),
      error,
      example);
  }

  function templatesField() {
    const labelId = `tpl-${++uid}`;
    return h('div', { class: 'field tpl-field', role: 'group', 'aria-labelledby': labelId },
      h('span', { class: 'field-label', id: labelId }, 'قوالب الرسائل'),
      h('span', { class: 'field-hint' }, 'اضغط على عنصر مثل {اسم_الطالب} لإدراجه؛ يُستبدل عند الإرسال. يمكنك تعديل الرسالة أيضاً في واتساب قبل إرسالها.'),
      h('div', { class: 'tpl-list' }, TEMPLATE_KEYS.map(templateEditor)));
  }

  // Sample values for the live preview under each template.
  function previewOf(key, text) {
    const today = todayYmd();
    const date = `${toArabicDigits(formatHijri(today, Number(settings.hijriOffset) || 0))}هـ`;
    const sample = {
      studentName: 'سالم أحمد', halaqa: 'حلقة أبي بكر', mosqueName: settings.mosqueName || '', dateLabel: `الخميس ${date}`,
      periodLabel: 'هذا الشهر', presentCount: 12, absentCount: 3, rate: 0.8,
    };
    if (key === 'groupDaily') {
      return dailySummaryText({ template: text, mosqueName: settings.mosqueName || '', dateLabel: `الخميس ${date}`,
        filterLabel: 'جميع الطلاب', present: ['سالم أحمد', 'بلال خالد', 'عمر يوسف'], absent: ['—'], total: 4 });
    }
    return parentMessage({ parentAbsent: 'absent', parentPresent: 'present', parentReport: 'report' }[key], { ...sample, template: text });
  }

  function templateEditor(key) {
    const info = TEMPLATE_INFO[key];
    const id = `tpl-${key}-${++uid}`;
    const input = h('textarea', {
      id, class: 'input tpl-input', dir: 'auto', rows: key === 'groupDaily' ? '3' : '6', maxlength: String(MAX_TEMPLATE_CHARS),
      'data-template': key, value: templatesOf(settings)[key], spellcheck: 'false',
    });
    const badge = h('span', { class: 'badge' });
    const counter = h('span', { class: 'tpl-count num' });
    const preview = h('div', { class: 'tpl-preview', dir: 'auto' });
    const reset = h('button', { type: 'button', class: 'btn btn-sm btn-ghost tpl-reset', 'data-reset': key, onClick: () => {
      input.value = DEFAULT_TEMPLATES[key];
      persist();
      input.focus();
    } }, icon('undo', 16), 'استعادة الافتراضي');
    const chips = h('div', { class: 'tpl-chips', role: 'group', 'aria-label': 'إدراج عنصر' }, info.placeholders.map((p) => h('button', {
      type: 'button', class: 'chip tpl-chip', 'data-ph': p, title: `إدراج ${PLACEHOLDERS[p]}`,
      onClick: () => {
        const at = input.selectionStart ?? input.value.length;
        input.setRangeText(`{${p}}`, at, input.selectionEnd ?? at, 'end');
        input.focus();
        input.dispatchEvent(new Event('input', { bubbles: true }));
      },
    }, `{${p}}`)));

    const paint = () => {
      const custom = isTemplateSet(settings, key);
      badge.className = ['badge', custom ? 'badge-gold' : 'badge-muted'].join(' ');
      badge.textContent = custom ? 'معدَّل' : 'افتراضي';
      reset.hidden = !custom;
      counter.textContent = `${toArabicDigits(input.value.length)} / ${toArabicDigits(MAX_TEMPLATE_CHARS)}`;
      paintPreview();
    };
    // WhatsApp shows *text* in bold: the preview does too (text nodes only, never HTML).
    function paintPreview() {
      const parts = previewOf(key, input.value).split(/\*([^*\n]+)\*/);
      mount(preview, parts.map((t, i) => (i % 2 ? h('strong', null, t) : t)));
    }
    let timer = 0;
    async function persist() {
      clearTimeout(timer);
      timer = 0;
      const next = cleanTemplates({ ...(settings.messageTemplates || {}), [key]: input.value });
      if (JSON.stringify(next) !== JSON.stringify(cleanTemplates(settings.messageTemplates))) {
        // The in-memory copy changes only once the templates are stored (a failed save keeps the old state).
        const saved = await save({ messageTemplates: next });
        if (saved) settings.messageTemplates = saved.messageTemplates;
      }
      paint();
    }
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(persist, 600);
      counter.textContent = `${toArabicDigits(input.value.length)} / ${toArabicDigits(MAX_TEMPLATE_CHARS)}`;
      paintPreview();
    });
    input.addEventListener('change', persist);
    // An emptied box means "use the default": show it again when leaving the field.
    input.addEventListener('blur', () => { if (!input.value.trim()) { input.value = DEFAULT_TEMPLATES[key]; persist(); } });
    onCleanup(() => { if (timer) persist(); });
    paint();

    return h('details', { class: 'tpl', 'data-tpl': key },
      h('summary', { class: 'tpl-summary' },
        h('span', { class: 'tpl-title' }, info.label), badge,
        h('span', { class: 'row-chevron tpl-chevron', 'aria-hidden': 'true' }, icon('forward', 18))),
      h('div', { class: 'tpl-body' },
        h('label', { class: 'sr-only', for: id }, info.label),
        h('span', { class: 'field-hint' }, info.hint),
        input,
        h('div', { class: 'tpl-tools' }, chips, counter),
        h('div', { class: 'tpl-preview-box' }, h('span', { class: 'tpl-preview-label' }, 'معاينة'), preview),
        reset));
  }

  // ---------- الحلقات ----------
  function halaqatCard(students) { // [data-card="halaqat"]: `focus=halaqat` scrolls to it
    const names = listHalaqat(students);
    const countOf = (name) => students.filter((s) => (s.halaqa || '') === name).length;
    const none = countOf('');
    const rows = names.map((name) => h('li', { 'data-halaqa': name },
      h('div', { class: 'list-item halaqa-row' },
        h('span', { class: 'halaqa-mark', 'aria-hidden': 'true' }, icon('users', 18)),
        h('div', { class: 'list-main' },
          h('span', { class: 'list-title' }, name),
          h('span', { class: 'list-sub' }, countLabel(countOf(name), STUDENTS))),
        h('div', { class: 'list-end' },
          h('button', {
            type: 'button', class: 'btn btn-icon btn-ghost', 'data-act': 'rename',
            'aria-label': `إعادة تسمية ${name}`, title: 'إعادة تسمية', onClick: () => onRename(name, names, countOf(name)),
          }, icon('edit'))))));
    if (none) {
      rows.push(h('li', null, h('div', { class: 'list-item halaqa-row is-none' },
        h('span', { class: 'halaqa-mark', 'aria-hidden': 'true' }, icon('user', 18)),
        h('div', { class: 'list-main' },
          h('span', { class: 'list-title' }, 'بدون حلقة'),
          h('span', { class: 'list-sub' }, countLabel(none, STUDENTS))))));
    }
    return h('div', { class: 'card', 'data-card': 'halaqat' },
      cardTitle('users', 'الحلقات'),
      names.length
        ? h('ul', { class: 'list halaqa-list' }, rows)
        : h('p', { class: 'muted' }, 'لا توجد حلقات بعد. أضف اسم الحلقة عند إضافة طالب أو تعديله.'),
      names.length ? h('p', { class: 'field-hint settings-hint' }, 'إعادة التسمية تُطبَّق على كل طلاب الحلقة.') : null);
  }

  async function onRename(oldName, names, n) {
    if (busy) return;
    setBusy(true);
    try {
      const inputId = `ren-${++uid}`;
      const input = h('input', { id: inputId, class: 'input', type: 'text', dir: 'auto', autocomplete: 'off', maxlength: '60', value: oldName });
      const err = h('p', { class: 'field-error', hidden: true }, 'الاسم مطلوب');
      const choice = await modal({
        title: 'إعادة تسمية الحلقة',
        body: [
          h('p', { class: 'muted' }, `«${oldName}» — ${countLabel(n, STUDENTS)}`),
          h('div', { class: 'field' }, h('label', { class: 'field-label', for: inputId }, 'الاسم الجديد'), input, err),
        ],
        actions: [{ label: 'إلغاء', value: 'cancel', kind: 'ghost' }, { label: 'حفظ', value: 'save', kind: 'primary' }],
        onOpen(dialog) {
          const btn = dialog.querySelector('[data-action="save"]');
          const sync = () => { const empty = !input.value.trim(); btn.disabled = empty; err.hidden = !empty; };
          input.addEventListener('input', sync);
          input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !btn.disabled) btn.click(); });
          setTimeout(() => input.select(), 40);
        },
      });
      const to = input.value.trim();
      if (choice !== 'save' || !to || to === oldName) return;
      if (names.includes(to)) {
        const ok = await confirmDialog({
          title: 'دمج الحلقتين؟',
          message: `توجد حلقة باسم «${to}». سيُنقل ${countLabel(n, STUDENTS)} من «${oldName}» إليها وتصبحان حلقة واحدة.`,
          confirmLabel: 'دمج',
        });
        if (!ok) return;
      }
      const moved = await renameHalaqa(oldName, to);
      toast(names.includes(to) ? `تم دمج الحلقتين (${countLabel(moved, STUDENTS)})` : `تمت إعادة التسمية (${countLabel(moved, STUDENTS)})`, 'success');
      await draw();
    } catch (err) {
      console.error(err);
      toast('تعذّرت إعادة التسمية', 'error');
    } finally {
      setBusy(false);
    }
  }

  // ---------- البيانات ----------
  function dataCard() {
    // Read fresh: the sync tab rebuilds this card (onRole) right after a change of role, before draw() catches up.
    const scanner = isScanner() || syncRole === 'scanner';
    const last = h('span', { class: 'last-backup' });
    lastBackupNodes.push(last);
    return h('div', { class: 'card', 'data-data-card': '' },
      cardTitle('database', 'البيانات'),
      h('div', { class: 'data-actions' },
        h('div', { class: 'data-action' },
          h('div', { class: 'data-action-text' },
            h('strong', null, 'نسخة احتياطية'),
            h('span', { class: 'muted' }, 'ملف واحد يحوي الطلاب وصورهم والحضور والإعدادات. احفظه خارج الجهاز.'),
            h('span', { class: 'data-action-meta' }, 'آخر نسخة: ', last)),
          h('button', { type: 'button', class: 'btn btn-primary', 'data-act': 'backup', onClick: (e) => onBackup(e.currentTarget) },
            icon('download'), 'نسخة احتياطية الآن')),
        scanner ? null : h('div', { class: 'data-action' },
          h('div', { class: 'data-action-text' },
            h('strong', null, 'استعادة من ملف'),
            h('span', { class: 'muted' }, 'استبدال البيانات الحالية بملف نسخة احتياطية، أو دمجه معها.')),
          h('button', { type: 'button', class: 'btn', 'data-act': 'restore', onClick: () => { if (!busy) fileInput.click(); } },
            icon('upload'), h('span', null, 'استعادة'))),
        scanner ? null : h('div', { class: 'data-action' },
          h('div', { class: 'data-action-text' },
            h('strong', null, 'استيراد طلاب من Excel'),
            h('span', { class: 'muted' }, 'إضافة قائمة طلاب من ملف Excel أو CSV دفعة واحدة، مع معاينة قبل الحفظ.')),
          h('a', { href: '#/students/import', class: 'btn', 'data-act': 'import' },
            icon('sheet'), h('span', null, 'استيراد')))));
  }

  // «منطقة الخطر»: the reset alone, last in البيانات. A member and a scanner never see it. The slot stays so a change
  // of role (onRole) can add or remove the card in place.
  function dangerSlot() { return h('div', { 'data-danger-slot': '', class: 'danger-slot' }, ...[dangerCard()].filter(Boolean)); }
  function dangerCard() {
    if (syncRole === 'member' || isScanner() || syncRole === 'scanner') return null;
    return h('div', { class: 'card danger-card', 'data-danger-card': '' },
      cardTitle('trash', 'منطقة الخطر'),
      h('div', { class: 'data-actions' },
        h('div', { class: 'data-action is-danger' },
          h('div', { class: 'data-action-text' },
            h('strong', null, 'تصفير الحضور'),
            h('span', { class: 'muted' }, 'يحذف كل سجلات الحضور ويُبقي الطلاب. تُحفظ نسخة احتياطية تلقائياً قبل التصفير.')),
          h('button', { type: 'button', class: 'btn btn-danger-soft', 'data-act': 'reset', onClick: onReset },
            icon('trash'), 'تصفير الحضور'))));
  }

  // A scanner opens on its role and the way to sync (the notice below keeps the reason).
  function scannerRoleLine() {
    return h('div', { class: 'scanner-role', 'data-scanner-role': '' },
      h('strong', null, 'هذا الجهاز ماسح: يسجّل الحضور فقط'),
      h('a', { href: '#/settings?tab=sync', class: 'btn btn-sm' }, icon('sync'), 'المزامنة'));
  }

  async function onBackup(btn) {
    if (busy) return;
    setBusy(true, btn);
    try {
      if (await backupNow()) {
        settings = await getSettings();
        paintLastBackup();
        toast('تم حفظ النسخة الاحتياطية', 'success');
      }
    } catch (err) {
      console.error(err);
      toast('تعذّر إنشاء النسخة الاحتياطية', 'error');
    } finally {
      setBusy(false, btn);
    }
  }

  async function afterDataChange() {
    announceSettings(await getSettings());
    announceDataChange();
    await draw();
  }

  async function onRestoreFile() {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file || busy) return;
    const btn = page.querySelector('[data-act="restore"]');
    setBusy(true);
    try {
      if (file.size > MAX_BACKUP_BYTES) { toast('الملف كبير جداً (أكثر من ٣٠٠ ميغابايت)', 'error'); return; }
      let obj;
      try { obj = JSON.parse(await file.text()); } catch { toast('الملف تالف', 'error'); return; }
      const v = validateBackup(obj);
      if (!v.ok) { toast(v.error, 'error'); return; }
      const preview = await previewMerge(obj); // dry run: what a merge would add and take away
      const removes = preview.studentsRemoved > 0 || preview.attendanceRemoved > 0;
      const mode = await chooseRestoreMode(obj, removes);
      if (!mode) return;
      const before = await liveIds();
      if (mode === 'merge' && removes) {
        const prepared = prepareBackup(); // ready before the tap that confirms
        const ok = await confirmDialog({
          title: 'الدمج سيحذف بيانات من هذا الجهاز',
          message: mergeRemovalMessage(preview),
          confirmLabel: 'دمج', danger: true,
        });
        if (!ok) return;
        if (!(await safeguardBackup(prepared, { action: 'الدمج', label: 'دمج' }))) {
          toast('أُلغيت الاستعادة ولم يتغير شيء');
          return;
        }
      }
      if (mode === 'replace') {
        const hasData = before.students.size > 0 || before.attendance.size > 0;
        const prepared = hasData ? prepareBackup() : null; // ready before the tap that confirms
        const ok = await confirmDialog({
          title: 'استبدال كل البيانات؟',
          message: replaceMessage(before, obj, hasData),
          confirmLabel: 'استبدال', danger: true,
        });
        if (!ok) return;
        if (prepared && !(await safeguardBackup(prepared, { action: 'الاستبدال', label: 'استبدال' }))) {
          toast('أُلغيت الاستعادة ولم يتغير شيء');
          return;
        }
      }
      setBusy(true, btn, 'جارٍ الاستعادة…');
      await importBackup(obj, mode);
      const after = await liveIds();
      if (mode === 'merge') {
        const fresh = (set, old) => [...set].filter((id) => !old.has(id)).length;
        toast(mergeStatsText({
          studentsAdded: fresh(after.students, before.students),
          attendanceAdded: fresh(after.attendance, before.attendance),
        }), 'success');
      } else {
        toast(`تمت الاستعادة: ${count(after.students.size, STUDENTS)} و${count(after.attendance.size, RECORDS)}`, 'success');
      }
      await afterDataChange();
    } catch (err) {
      console.error(err);
      toast(restoreErrorText(err), 'error');
    } finally {
      setBusy(false, btn);
    }
  }

  function replaceMessage(before, obj, hasData) {
    const fileSt = obj.students.filter((x) => !x.deleted).length;
    const fileRec = obj.attendance.filter((x) => !x.deleted).length;
    return [
      'سيُحذف كل ما على هذا الجهاز ويحل محله محتوى الملف. لا يمكن التراجع عن ذلك.',
      h('span', { class: 'compare' },
        h('span', null, h('strong', null, 'الآن على الجهاز: '), `${count(before.students.size, STUDENTS)} و${count(before.attendance.size, RECORDS)}`),
        h('span', null, h('strong', null, 'في الملف: '), `${count(fileSt, STUDENTS)} و${count(fileRec, RECORDS)}`)),
      hasData ? h('span', { class: 'compare-note' }, 'ستُحفظ نسخة احتياطية من بياناتك الحالية أولاً.') : null,
    ];
  }

  function chooseRestoreMode(obj, mergeRemoves) {
    const st = obj.students.filter((s) => !s.deleted).length;
    const rec = obj.attendance.filter((r) => !r.deleted).length;
    const when = Number.isFinite(obj.exportedAt) ? formatStamp(obj.exportedAt) : null;
    // While synced, a replace would delete the group's data on every device: only a merge is offered.
    const option = (value, title, text, iconName, hint = '') => h('button', { type: 'button', class: ['restore-option', value === 'replace' && 'is-danger'], 'data-action': value, disabled: !!hint },
      h('span', { class: 'restore-option-icon', 'aria-hidden': 'true' }, icon(iconName, 20)),
      h('span', { class: 'restore-option-text' }, h('strong', null, title), h('span', null, text),
        hint ? h('span', { class: 'restore-option-hint', 'data-restore-hint': '' }, hint) : null));
    return modal({
      title: 'استعادة نسخة احتياطية',
      body: [
        h('p', { class: 'restore-summary' },
          `الملف يحوي ${count(st, STUDENTS)} و${count(rec, RECORDS)}`,
          when ? h('span', { class: 'muted' }, ` — حُفظ في ${toArabicDigits(formatGreg(when.ymd))}م ${when.time}`) : null),
        h('div', { class: 'restore-options' },
          option('merge', 'دمج', mergeRemoves
            ? 'يجمع الملف مع البيانات الحالية دون تكرار، لكنه سيحذف بعض البيانات الحالية (يُعرض العدد قبل التنفيذ).'
            : 'يضيف ما في الملف إلى البيانات الحالية دون تكرار.', 'plus'),
          option('replace', 'استبدال', 'يمسح البيانات الحالية ويضع محتوى الملف مكانها.', 'upload', syncRole ? 'أوقف المزامنة أولاً' : '')),
      ],
      actions: [{ label: 'إلغاء', value: 'cancel', kind: 'ghost' }],
      onOpen(dialog, close) {
        for (const b of dialog.querySelectorAll('.restore-option')) b.addEventListener('click', () => close(b.dataset.action));
      },
    }).then((v) => (v === 'merge' || v === 'replace' ? v : null));
  }

  async function onReset() {
    if (busy) return;
    setBusy(true);
    try {
      if (!(await listAttendance()).length) { toast('لا توجد سجلات حضور'); return; }
      const prepared = prepareBackup(); // ready before the tap that confirms
      const ok = await confirmDialog({
        title: 'تصفير الحضور',
        message: 'سيُحذف كل سجل الحضور ويبقى الطلاب كما هم. ستُحفظ نسخة احتياطية تلقائياً قبل التصفير.',
        confirmLabel: 'تصفير', danger: true, requireText: 'تصفير',
      });
      if (!ok) return;
      if (!(await safeguardBackup(prepared, { action: 'التصفير', label: 'تصفير' }))) {
        toast('أُلغي التصفير ولم يُحذف شيء');
        return;
      }
      await resetAttendance();
      toast('تم تصفير الحضور', 'success');
      await afterDataChange();
    } catch (err) {
      console.error(err);
      toast('تعذّر تصفير الحضور', 'error');
    } finally {
      setBusy(false);
    }
  }

  // ---------- تثبيت التطبيق ----------
  function installCard() {
    return h('div', { class: 'card' },
      cardTitle('device', 'تثبيت التطبيق'),
      h('p', { class: 'muted settings-text' }, 'ثبّت التطبيق على الشاشة الرئيسية ليعمل دون إنترنت ويحافظ المتصفح على بياناته.'),
      h('a', { href: '#/install', class: 'btn btn-block' }, 'طريقة التثبيت', h('span', { class: 'row-chevron' }, icon('forward', 18))));
  }

  // ---------- معلومات ----------
  function infoCard(students, records) {
    const storage = h('dd', { class: 'num' }, '…');
    const persisted = h('dd', null, '…');
    const last = h('dd');
    lastBackupNodes.push(last);
    const row = (iconName, label, dd) => h('div', { class: 'info-row' },
      h('dt', null, h('span', { class: 'info-icon', 'aria-hidden': 'true' }, icon(iconName, 18)), label), dd);

    async function paintStorage() {
      let info = { persisted: false, usage: 0 };
      try { info = await storageInfo(); } catch (err) { console.error(err); }
      storage.textContent = megabytes(info.usage || 0);
      if (info.persisted) {
        mount(persisted, h('span', { class: 'badge badge-present' }, icon('check', 14), 'مفعّل'));
      } else {
        const btn = h('button', {
          type: 'button', class: 'btn btn-sm', 'data-act': 'persist',
          onClick: async () => {
            btn.disabled = true;
            let ok = false;
            try { ok = await requestPersistence(); } catch (err) { console.error(err); }
            toast(ok ? 'تم تفعيل الحفظ الدائم' : 'لم يوافق المتصفح على الحفظ الدائم. تثبيت التطبيق على الشاشة الرئيسية يساعد على ذلك.', ok ? 'success' : 'warn');
            await paintStorage();
          },
        }, 'طلب الحفظ الدائم');
        mount(persisted, h('span', { class: 'persist-cell' }, h('span', { class: 'badge badge-muted' }, 'غير مفعّل'), btn));
      }
    }
    paintStorage();

    return h('div', { class: 'card' },
      cardTitle('info', 'معلومات'),
      h('dl', { class: 'info-list' },
        row('users', 'عدد الطلاب', h('dd', { class: 'num' }, num(students.length))),
        row('calendar', 'سجلات الحضور', h('dd', { class: 'num' }, num(records.length))),
        row('database', 'المساحة المستخدمة', storage),
        row('shield', 'الحفظ الدائم', persisted),
        row('download', 'آخر نسخة احتياطية', last),
        row('info', 'الإصدار', h('dd', { dir: 'ltr' }, APP_VERSION))),
      h('p', { class: 'field-hint info-hint' }, 'الحفظ الدائم يمنع المتصفح من حذف البيانات عند امتلاء المساحة.'));
  }

  // A backup taken from the reminder banner while this page is open updates "آخر نسخة".
  const onSettings = (e) => {
    if (!settings || !e.detail || e.detail.lastBackupAt === settings.lastBackupAt) return;
    settings.lastBackupAt = e.detail.lastBackupAt;
    paintLastBackup();
  };
  window.addEventListener('fajr:settings', onSettings);
  onCleanup(() => window.removeEventListener('fajr:settings', onSettings));

  // To or from «ماسح» (a pull, or this tab's own draw after a join): the tabs and cards follow without a reload.
  onCleanup(onScannerChange(() => { draw().catch((err) => console.error(err)); }, { el: page }));
  await draw();
  const focusSel = FOCUS_CARDS[params.focus];
  const focusEl = focusSel && page.querySelector(`[data-settings-panel]:not([hidden]) ${focusSel}`);
  if (focusEl) requestAnimationFrame(() => focusEl.scrollIntoView({ block: 'start' }));
}
