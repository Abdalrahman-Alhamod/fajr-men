// Scan view: live camera QR scanning at Fajr (always dark), result banner, today's counter,
// last 5 registered, torch, and manual entry. `handleScanText` is the single scan entry point and
// works without the view mounted (tests); when the view is mounted it also updates the UI.
//
// This module deliberately does NOT import ../app.js (that would boot the app inside tests);
// settings are read from the repository when the view renders.

import { h, icon, mount, modal, emptyState } from '../ui/dom.js';
import { avatar } from '../ui/avatar.js';
import { setPageTitle, onCleanup } from '../ui/shell.js';
import { startScanner } from '../ui/scanner.js';
import { feedback, unlockAudio, installAudioUnlock, audioNeedsUnlock, onAudioStateChange } from '../ui/feedback.js';
import { recordScan, markPresent, listStudents, listAttendance, getSettings } from '../data/repo.js';
import { createScanGate } from '../core/scan-gate.js';
import { filterStudents } from '../core/search.js';
import { todayYmd, addDays, formatHijri, formatGreg } from '../core/dates.js';
import { toArabicDigits } from '../core/format.js';
import { isSyncCodeText, isParentQrText } from '../core/qr-payload.js';
import { isScanner, onScannerChange } from '../ui/sync-gate.js';

/** Banner for a sync join/recovery code shown to the attendance camera (it is not a student card). */
export const SYNC_CODE_TEXT = 'هذا رمز انضمام للمزامنة — افتحه من الإعدادات ← المزامنة';
/** Banner for the parent-page QR on the back of a card: the front's code records attendance. */
export const PARENT_CODE_TEXT = 'هذا رمز ولي الأمر (ظهر البطاقة) — امسح الوجه الأمامي';
/** Banner for a card a scanner device does not know: it cannot add students, so nothing is recorded. */
export const UNKNOWN_CARD_TEXT = 'بطاقة غير معروفة على هذا الجهاز — زامن أو اطلب من المشرف إضافته';

const COOLDOWN_MS = 3000;
const BANNER_MS = 2500;
const RECENT_MAX = 5;
const HOLD_GAP_MS = 1500;

let gate = createScanGate(COOLDOWN_MS);
/** Test hook: forget recently seen codes. */
export function _resetScanGate() { gate = createScanGate(COOLDOWN_MS); }

// Result handler of the mounted scan view (null when the scan view is not on screen).
let ui = null;

/**
 * Process one decoded QR text: cooldown gate → recordScan → UI/feedback (if mounted).
 * Resolves to the repo status ('added'|'already'|'created'|'invalid'|'before-registration'|'unknown': a card a
 * scanner device does not know, nothing recorded),
 * 'ignored' when the same code was seen within the cooldown, 'failed' if saving threw, 'sync-code' for a sync
 * join/recovery code (nothing recorded, no error sound: the banner says where to use it), or 'parent-code' for the
 * parent-page QR on a card's back (nothing recorded and no student created, on every role: the banner asks for the
 * front).
 */
export async function handleScanText(text, nowMs = Date.now()) {
  if (!gate(text, nowMs)) return 'ignored';
  if (isSyncCodeText(text)) {
    ui?.result({ status: 'sync-code' }, nowMs);
    return 'sync-code';
  }
  if (isParentQrText(text)) {
    ui?.result({ status: 'parent-code' }, nowMs);
    return 'parent-code';
  }
  let res;
  try {
    res = await recordScan(text, new Date(nowMs));
  } catch (err) {
    console.error('scan failed', err);
    gate.forget?.(text); // nothing was saved: the next sighting of this card must retry
    ui?.result({ status: 'failed' }, nowMs);
    return 'failed';
  }
  ui?.result(res, nowMs);
  return res.status;
}

/**
 * Held-card filter: a card in front of the camera is decoded ~8×/s; only the first sighting passes.
 * The same text passes again only after it was not seen for `gapMs` (or another code was seen).
 * → filter(text, nowMs): boolean, filter.reset()
 */
export function createHoldFilter(gapMs = HOLD_GAP_MS) {
  let held = { text: null, at: 0 };
  const filter = (text, nowMs) => {
    const still = text === held.text && nowMs - held.at < gapMs;
    held = { text, at: nowMs };
    return !still;
  };
  filter.reset = () => { held = { text: null, at: 0 }; };
  return filter;
}

// ---------- result presentation ----------

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/**
 * The banner of a scan result: {cls, text, sound}.
 * @param {string} status
 * @param {string} [name]
 * @returns {{cls: string, text: string, sound: string|null}}
 */
export function describeScan(status, name = '') {
  switch (status) {
    case 'added': return { cls: 'is-added', text: `تم تسجيل حضور ${name}`, sound: 'added' };
    case 'created': return { cls: 'is-new', text: `طالب جديد: ${name} — تمت إضافته وتسجيل حضوره`, sound: 'added' };
    case 'already': return { cls: 'is-already', text: `${name} مسجَّل مسبقاً اليوم`, sound: 'already' };
    case 'before-registration': return { cls: 'is-already', text: `${name}: تاريخ تسجيله لاحق لليوم`, sound: 'already' };
    case 'failed': return { cls: 'is-error', text: 'تعذّر حفظ الحضور، حاول مرة أخرى', sound: 'error' };
    case 'sync-code': return { cls: 'is-info', text: SYNC_CODE_TEXT, sound: null };
    case 'parent-code': return { cls: 'is-info', text: PARENT_CODE_TEXT, sound: null };
    case 'unknown': return { cls: 'is-error', text: UNKNOWN_CARD_TEXT, sound: 'error' };
    default: return { cls: 'is-error', text: 'رمز غير معروف', sound: 'error' };
  }
}

// ---------- camera errors ----------

/** Camera failure → {title, text, retry} (Arabic, actionable). */
export function cameraErrorMessage(err) {
  const name = err?.name || '';
  const retry = true;
  if (name === 'InsecureContextError') {
    return { title: 'الكاميرا غير متاحة', text: 'الكاميرا تتطلب فتح التطبيق عبر رابط آمن (https)', retry: false };
  }
  if (name === 'NoCameraApiError') {
    return { title: 'الكاميرا غير مدعومة', text: 'هذا المتصفح لا يدعم استخدام الكاميرا. افتح التطبيق في متصفح حديث مثل Chrome أو Safari.', retry: false };
  }
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return {
      title: 'لم يُسمح باستخدام الكاميرا',
      text: 'اضغط على رمز القفل أو الإعدادات بجانب عنوان الموقع، ثم اختر «الكاميرا» ← «سماح». على iPhone: الإعدادات ← Safari ← الكاميرا ← سماح. بعدها اضغط «إعادة المحاولة».',
      retry,
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return { title: 'لا توجد كاميرا', text: 'لم يتم العثور على كاميرا في هذا الجهاز. وصّل كاميرا أو استخدم جهازاً آخر.', retry };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return { title: 'تعذّر تشغيل الكاميرا', text: 'قد تكون الكاميرا مستخدمة في تطبيق آخر. أغلقه ثم اضغط «إعادة المحاولة».', retry };
  }
  if (name === 'VideoPlayError') {
    return { title: 'تعذّر عرض صورة الكاميرا', text: 'سُمح بالكاميرا لكن لم تبدأ الصورة. اضغط «إعادة المحاولة».', retry };
  }
  if (name === 'NoDecoderError') {
    return { title: 'تعذّر تحميل قارئ الرموز', text: 'أعد تحميل الصفحة ثم حاول مرة أخرى.', retry };
  }
  return { title: 'تعذّر تشغيل الكاميرا', text: 'حدث خطأ غير متوقع أثناء تشغيل الكاميرا.', retry };
}

// ---------- always-dark surface ----------

/** Force the dark theme while the scan view is mounted; returns a restore function. */
function forceDark() {
  const html = document.documentElement;
  const meta = document.querySelector('meta[name="theme-color"]');
  let prevTheme = html.getAttribute('data-theme');
  let prevMeta = meta?.getAttribute('content') ?? null;
  const apply = () => {
    html.setAttribute('data-theme', 'dark');
    meta?.setAttribute('content', '#0B1B33');
  };
  apply();
  html.classList.add('is-scan-view');
  // Any external write (app re-applying the theme after a settings/system change — even to 'dark')
  // becomes the theme to restore; our own writes are discarded via takeRecords().
  const mo = new MutationObserver(() => {
    prevTheme = html.getAttribute('data-theme');
    prevMeta = meta?.getAttribute('content') ?? prevMeta;
    apply();
    mo.takeRecords();
  });
  mo.observe(html, { attributes: true, attributeFilter: ['data-theme'] });
  return () => {
    mo.disconnect();
    html.classList.remove('is-scan-view');
    if (prevTheme) html.setAttribute('data-theme', prevTheme); else html.removeAttribute('data-theme');
    if (meta && prevMeta) meta.setAttribute('content', prevMeta);
  };
}

// ---------- view ----------

export async function render(root) {
  setPageTitle('المسح');
  onCleanup(forceDark());

  const settings = await getSettings();
  const sfx = { sound: settings.sound !== false, vibrate: settings.vibrate !== false };
  const cal = settings.primaryCalendar === 'greg' ? 'greg' : 'hijri';
  const offset = Number(settings.hijriOffset) || 0;
  if (sfx.sound) { unlockAudio(); installAudioUnlock(); }

  const state = {
    today: '',
    students: new Map(), // id -> active student
    present: new Set(), // ids present today
    recent: [], // [{student, time, method}] newest first
  };

  // ----- DOM -----
  const countEl = h('span', { class: 'scan-count-num', 'data-scan-count': '' }, '٠');
  const dateEl = h('div', { class: 'scan-date' });
  const head = h('header', { class: 'scan-head' },
    h('div', { class: 'scan-count', role: 'status', 'aria-live': 'polite' },
      h('span', { class: 'scan-count-label' }, 'حضر اليوم:'), countEl),
    dateEl);

  const video = h('video', { class: 'scan-video', muted: true, playsinline: true, autoplay: true, 'aria-hidden': 'true' });
  video.muted = true;
  const frame = h('div', { class: 'scan-frame', 'aria-hidden': 'true' },
    h('span', { class: 'scan-corner c1' }), h('span', { class: 'scan-corner c2' }),
    h('span', { class: 'scan-corner c3' }), h('span', { class: 'scan-corner c4' }),
    h('span', { class: 'scan-line' }));
  const hint = h('p', { class: 'scan-hint' }, 'وجّه الكاميرا نحو رمز البطاقة');
  // Sound needs one tap on iOS/Chrome when the app opened straight on this view (no gesture yet).
  const soundChip = h('button', {
    type: 'button', class: 'chip scan-sound-chip', hidden: true, 'data-sound-unlock': '',
    onClick: () => { unlockAudio(); paintSoundChip(); },
  }, icon('volume', 16), 'اضغط لتفعيل الصوت');
  const paintSoundChip = () => { soundChip.hidden = !(sfx.sound && audioNeedsUnlock()); };
  const statusEl = h('div', { class: 'scan-status' });
  const bannerAvatar = h('span', { class: 'scan-banner-media' });
  const bannerText = h('span', { class: 'scan-banner-text' });
  const banner = h('div', { class: 'scan-banner', role: 'status', 'aria-live': 'assertive', 'aria-atomic': 'true' },
    bannerAvatar, bannerText);
  const stage = h('div', { class: 'scan-stage is-starting' }, video, frame, hint, soundChip, statusEl, banner);

  const torchBtn = h('button', {
    type: 'button', class: 'btn btn-lg scan-torch', 'aria-pressed': 'false', hidden: true,
    onClick: () => toggleTorch(),
  }, icon('flash'), h('span', null, 'الفلاش'));
  const manualBtn = h('button', {
    type: 'button', class: 'btn btn-lg scan-manual', 'data-manual': '',
    onClick: () => openManualPicker(),
  }, icon('user'), h('span', null, 'تسجيل يدوي'));
  const actions = h('div', { class: 'scan-actions' }, torchBtn, manualBtn);

  const recentList = h('ul', { class: 'list scan-recent' });
  const recentSection = h('section', { class: 'scan-recent-wrap', 'aria-labelledby': 'scan-recent-title' },
    h('div', { class: 'scan-recent-head' },
      h('h2', { class: 'section-title', id: 'scan-recent-title' }, 'آخر المسجَّلين'),
      h('a', { href: '#/today', class: 'btn btn-sm btn-ghost' }, 'تقرير اليوم', icon('forward', 16))),
    recentList);

  // No students yet (a new install): a slim way to «تجهيز البرنامج». The camera still starts, since cards printed on
  // another phone add their students when scanned. A «ماسح» cannot set up, so it never sees it.
  const emptyCard = h('div', { class: 'scan-empty', 'data-scan-empty': '', hidden: true },
    h('span', { class: 'scan-empty-text' }, icon('users', 20), 'لا يوجد طلاب بعد'),
    h('a', { href: '#/setup', class: 'btn btn-sm btn-primary' }, 'تجهيز البرنامج'));
  const paintEmpty = () => { emptyCard.hidden = state.students.size > 0 || isScanner(); };

  const scanPage = h('section', { class: 'page scan-page' },
    h('div', { class: 'scan-main' }, head, stage, actions, emptyCard),
    recentSection);
  root.append(scanPage);
  onCleanup(onScannerChange(paintEmpty, { el: scanPage }));

  // ----- today's data -----
  const fmtDate = (ymd, c) => toArabicDigits(c === 'hijri' ? formatHijri(ymd, offset) + 'هـ' : formatGreg(ymd) + 'م');

  async function loadToday(ymd) {
    const [students, records] = await Promise.all([listStudents(), listAttendance()]);
    state.today = ymd;
    state.students = new Map(students.map((s) => [s.id, s]));
    const todays = records.filter((r) => r.date === ymd && state.students.has(r.studentId));
    state.present = new Set(todays.map((r) => r.studentId));
    state.recent = todays
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, RECENT_MAX)
      .map((r) => ({ student: state.students.get(r.studentId), time: r.time, method: r.method }));
    paintDate();
    paintCount();
    paintRecent();
    paintEmpty();
  }

  function paintDate() {
    const other = cal === 'hijri' ? 'greg' : 'hijri';
    mount(dateEl,
      h('span', { class: 'scan-date-main' }, fmtDate(state.today, cal)),
      h('span', { class: 'scan-date-sub' }, fmtDate(state.today, other)));
  }
  function paintCount() { countEl.textContent = toArabicDigits(state.present.size); }
  function paintRecent() {
    if (!state.recent.length) {
      mount(recentList, h('li', { class: 'scan-recent-empty' }, 'لم يُسجَّل أحد اليوم بعد'));
      return;
    }
    mount(recentList, state.recent.map((r) => h('li', null,
      h('a', { class: 'list-item scan-recent-row', href: `#/student/${encodeURIComponent(r.student.id)}` },
        avatar(r.student, 40, 'scan'),
        h('span', { class: 'list-main' },
          h('span', { class: 'list-title' }, r.student.name),
          h('span', { class: 'list-sub' }, r.student.halaqa || 'بدون حلقة')),
        h('span', { class: 'list-end' },
          r.method === 'manual' ? h('span', { class: 'badge badge-muted' }, 'يدوي') : null,
          h('span', { class: 'scan-recent-time num' }, r.time ? toArabicDigits(r.time) : ''))))));
  }

  await loadToday(todayYmd());

  // ----- banner -----
  let bannerTimer = 0;
  let flashTimer = 0;
  function showBanner(status, student) {
    const d = describeScan(status, student?.name || '');
    banner.className = `scan-banner ${d.cls}`;
    const av = student ? avatar(student, 52, 'scan') : h('span', { class: 'scan-banner-icon' }, icon(status === 'sync-code' ? 'sync' : status === 'parent-code' ? 'qr' : 'alert', 28));
    if (av) mount(bannerAvatar, av); else bannerAvatar.replaceChildren();
    bannerAvatar.hidden = !av;
    bannerText.textContent = d.text;
    void banner.offsetWidth; // restart the slide-in animation for back-to-back results
    banner.classList.add('is-shown');
    stage.dataset.flash = d.cls.slice(3);
    clearTimeout(bannerTimer);
    clearTimeout(flashTimer);
    bannerTimer = setTimeout(() => banner.classList.remove('is-shown'), d.cls === 'is-info' || status === 'unknown' ? 2 * BANNER_MS : BANNER_MS);
    flashTimer = setTimeout(() => { delete stage.dataset.flash; }, 700);
    if (d.sound) feedback(d.sound, sfx);
  }

  function applyResult({ status, student }, nowMs, method) {
    if ((status === 'added' || status === 'created') && student) {
      state.students.set(student.id, student);
      state.present.add(student.id);
      state.recent = [{ student, time: hhmm(new Date(nowMs)), method },
        ...state.recent.filter((r) => r.student.id !== student.id)].slice(0, RECENT_MAX);
      paintCount();
      paintRecent();
      paintEmpty();
    }
    showBanner(status, status === 'invalid' || status === 'failed' || status === 'sync-code' || status === 'parent-code' ? null : student);
  }

  const view = {
    result(res, nowMs, method = 'scan') {
      const day = todayYmd(new Date(nowMs));
      if (day !== state.today) {
        // Date rolled over while the view stayed open: reload today's state (it includes this record).
        loadToday(day).then(() => showBanner(res.status, res.student)).catch((e) => console.error(e));
        return;
      }
      applyResult(res, nowMs, method);
    },
  };
  ui = view;

  // ----- manual entry -----
  async function openManualPicker() {
    const all = [...state.students.values()];
    const input = h('input', {
      type: 'search', class: 'input', placeholder: 'بحث بالاسم أو الرقم…', 'aria-label': 'بحث عن طالب',
      autocomplete: 'off', enterkeyhint: 'search',
    });
    const listHost = h('div', { class: 'picker-list' });
    let pick = null;
    let timer = 0;
    const paint = () => {
      if (!all.length) {
        mount(listHost, emptyState({ icon: 'users', title: 'لا يوجد طلاب بعد', text: 'أضف الطلاب أولاً أو امسح بطاقاتهم.' }));
        return;
      }
      const shown = filterStudents(all, { query: input.value });
      if (!shown.length) {
        mount(listHost, emptyState({ icon: 'search', title: 'لا توجد نتائج', text: 'جرّب كلمة أخرى.' }));
        return;
      }
      mount(listHost, h('ul', { class: 'list' }, shown.map((s) => {
        const here = state.present.has(s.id);
        return h('li', null, h('button', {
          type: 'button', class: ['list-item picker-row', here && 'is-present'], 'data-student': s.id, disabled: here,
          onClick: () => pick?.(s.id),
        },
        avatar(s, 40, 'scan'),
        h('span', { class: 'list-main' },
          h('span', { class: 'list-title' }, s.name),
          h('span', { class: 'list-sub' }, s.halaqa || 'بدون حلقة')),
        here ? h('span', { class: 'badge badge-present' }, icon('check', 14), 'حاضر') : null));
      })));
    };
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(paint, 120); });
    paint();

    const chosen = await modal({
      title: 'تسجيل يدوي',
      body: [
        h('p', null, 'اختر الطالب لتسجيل حضوره اليوم.'),
        h('label', { class: 'search' }, icon('search'), input), listHost],
      actions: [{ label: 'إغلاق', value: null, kind: 'ghost' }],
      onOpen(dialog, close) {
        dialog.classList.add('picker-modal');
        pick = (id) => close(id);
        // Back-dated entry (occasional) lives in the daily report: a ghost link under the list, beside «إغلاق».
        dialog.querySelector('.modal-actions')?.prepend(
          h('a', { href: `#/today?date=${addDays(todayYmd(), -1)}&focus=date`, class: 'btn btn-ghost picker-past', 'data-past-link': '' },
            icon('calendar', 16), 'تسجيل لتاريخ سابق'));
      },
    });
    clearTimeout(timer);
    if (!chosen || ui !== view) return;
    const nowMs = Date.now();
    try {
      const status = await markPresent(chosen, todayYmd(new Date(nowMs)), 'manual', new Date(nowMs));
      if (ui === view) view.result({ status, student: state.students.get(chosen) }, nowMs, 'manual');
    } catch (err) {
      console.error('manual mark failed', err);
      if (ui === view) view.result({ status: 'failed' }, nowMs, 'manual');
    }
  }

  // ----- camera lifecycle -----
  let mounted = true;
  let scanner = null;
  let starting = false;
  let torchOn = false;
  let canRetry = true; // false when the camera can never work here (insecure context / no API)

  const setStage = (mode) => {
    stage.classList.toggle('is-starting', mode === 'starting');
    stage.classList.toggle('is-live', mode === 'live');
    stage.classList.toggle('is-error', mode === 'error');
  };

  function stopCamera() {
    if (scanner) { scanner.stop(); scanner = null; }
    torchOn = false;
    torchBtn.setAttribute('aria-pressed', 'false');
    torchBtn.hidden = true;
  }

  function showCameraError(err) {
    const e = cameraErrorMessage(err);
    canRetry = e.retry;
    setStage('error');
    mount(statusEl, h('div', { class: 'scan-error', role: 'alert' },
      h('span', { class: 'scan-error-icon' }, icon('camera', 28)),
      h('h2', { class: 'scan-error-title' }, e.title),
      h('p', { class: 'scan-error-text' }, e.text),
      e.retry ? h('button', { type: 'button', class: 'btn btn-primary', onClick: () => startCamera() }, 'إعادة المحاولة') : null,
      h('p', { class: 'scan-error-alt' }, 'يمكنك تسجيل الحضور من زر «تسجيل يدوي» بالأسفل.')));
  }

  // Only the first sighting of a held card counts (then the 3 s cooldown gate still applies).
  const holdFilter = createHoldFilter(HOLD_GAP_MS);
  function onDecoded(text) {
    const now = Date.now();
    if (!holdFilter(text, now)) return;
    handleScanText(text, now).then((status) => { if (status === 'failed') holdFilter.reset(); });
  }

  function startCamera() {
    if (!mounted || scanner || starting || document.hidden) return;
    starting = true;
    setStage('starting');
    mount(statusEl, h('div', { class: 'scan-starting' }, h('span', { class: 'scan-spinner', 'aria-hidden': 'true' }), 'جارٍ تشغيل الكاميرا…'));
    startScanner(video, onDecoded)
      .then((s) => {
        if (!mounted || document.hidden) { s.stop(); return; }
        scanner = s;
        setStage('live');
        statusEl.replaceChildren();
        torchBtn.hidden = !s.hasTorch;
      })
      .catch((err) => {
        if (!mounted) return;
        console.warn('camera unavailable', err);
        showCameraError(err);
      })
      .finally(() => { starting = false; });
  }

  async function toggleTorch() {
    if (!scanner) return;
    const next = !torchOn;
    try {
      await scanner.setTorch(next);
      torchOn = next;
      torchBtn.setAttribute('aria-pressed', String(next));
    } catch (err) {
      console.warn('torch failed', err);
    }
  }

  const onVisibility = () => {
    if (document.hidden) stopCamera();
    else if (canRetry) startCamera(); // also retries after the user allowed the camera in settings
  };
  const onPageHide = () => stopCamera();
  const offAudio = onAudioStateChange(paintSoundChip);
  paintSoundChip();

  // Register teardown BEFORE the camera starts so it can never outlive the view.
  onCleanup(() => {
    mounted = false;
    if (ui === view) ui = null;
    stopCamera();
    clearTimeout(bannerTimer);
    clearTimeout(flashTimer);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onPageHide);
    offAudio();
  });
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);

  // Not awaited: a pending permission prompt must not block navigation away from this view.
  startCamera();
}
