// The «المزامنة» settings tab (spec §5.7): set up sync (create a group, join by scanning or pasting a code), then
// its status, «مزامنة الآن», and for a main device the invite QR, the device list and the advanced actions.
// Simple on the main path: no technical words; the server URL, the recovery code and the roles stay in
// «خيارات متقدمة» or in the dialogs that need them.
//
// Mounted by views/settings.js. Tests replace the sync calls with _setSyncApi (a stub merged over the real ones).

import { h, icon, mount, toast, modal, confirmDialog } from '../ui/dom.js';
import { onCleanup } from '../ui/shell.js';
import { qrSvg } from '../ui/qr.js';
import { startScanner } from '../ui/scanner.js';
import { setSyncRole } from '../ui/sync-gate.js';
import { syncStatusText, pendingText, syncTone, SYNC_TEXT } from '../ui/sync-status.js';
import * as sync from '../data/sync.js';
import { getSyncState, getSettings, saveSettings } from '../data/repo.js';
import { parseSyncCode, recoveryGroups, isSyncServer } from '../core/sync-code.js';
import { isSyncCodeText } from '../core/qr-payload.js';
import { toArabicDigits, timeAgo } from '../core/format.js';
import { portalUrl, portalShortText } from '../core/parent.js';
import { refusedCount } from '../data/parent-publish.js';
import { shareToWhatsApp } from '../ui/whatsapp-share.js';

const REAL = Object.freeze({
  syncStatus: sync.syncStatus, onSyncStatus: sync.onSyncStatus, syncNow: sync.syncNow,
  dismissSyncEnded: sync.dismissSyncEnded, createGroup: sync.createGroup, joinWithCode: sync.joinWithCode,
  createInvite: sync.createInvite, reissueRecovery: sync.reissueRecovery, listDevices: sync.listDevices,
  removeDevice: sync.removeDevice, promoteDevice: sync.promoteDevice, setDeviceRole: sync.setDeviceRole, leaveGroup: sync.leaveGroup, leaveLocally: sync.leaveLocally,
  deleteGroup: sync.deleteGroup, defaultServer: sync.DEFAULT_SYNC_SERVER, getSyncState, startScanner,
  now: () => Date.now(), parentRefused: refusedCount,
});
let api = REAL;

/**
 * Test hook: replace some of the sync calls (merged over the real ones); null restores them.
 * @param {Partial<typeof REAL>|null} stub
 * @returns {void}
 */
export function _setSyncApi(stub) {
  api = stub ? { ...REAL, ...stub } : REAL;
}

export const TEXT = Object.freeze({
  title: 'مزامنة أجهزة المسجد',
  intro: 'سجّلوا الحضور من أكثر من جوال، وتصبح البيانات واحدة على كل الأجهزة. تعمل دون إنترنت وتتزامن عند توفره.',
  create: 'إنشاء مزامنة للمسجد',
  joinScan: 'انضمام بمسح الرمز',
  joinPaste: 'إدخال الرمز يدوياً',
  privacy: 'تُشفَّر بيانات المسجد على الجهاز قبل رفعها، فلا يستطيع أحد غير أجهزتكم قراءتها — ولا صاحب الخادم.',
  deviceName: 'اسم هذا الجهاز',
  namePlaceholder: 'جوال المشرف ١',
  recoveryTitle: 'احفظ رمز الاسترداد',
  recoveryText: 'إن ضاع هذا الجوال، هذا الرمز يعيد لك التحكم في مزامنة المسجد. من يملكه يتحكم فيها — احفظه في مكان آمن.',
  syncNow: 'مزامنة الآن',
  addDevice: 'إضافة جهاز',
  inviteText: 'امسح هذا الرمز من الجوال الجديد: الإعدادات ← المزامنة ← انضمام بمسح الرمز',
  expired: 'انتهت الصلاحية',
  newCode: 'رمز جديد',
  devices: 'الأجهزة',
  main: 'رئيسي',
  member: 'مشرف',
  scanner: 'ماسح',
  inviteRole: 'نوع الجهاز:',
  inviteMember: 'مشرف — كل شيء',
  inviteScanner: 'ماسح — تسجيل الحضور فقط',
  makeScanner: 'جعله ماسحاً',
  makeMember: 'جعله مشرفاً',
  remove: 'إزالة',
  removeConfirm: 'سيتوقف هذا الجهاز عن المزامنة فوراً. بياناته على الجهاز تبقى.',
  promote: 'جعله رئيسياً',
  advanced: 'خيارات متقدمة',
  newRecovery: 'رمز استرداد جديد',
  newRecoveryConfirm: 'سيتوقف الرمز القديم عن العمل',
  deleteGroup: 'حذف مزامنة المسجد',
  leave: 'الخروج من المزامنة',
  server: 'عنوان خادم المزامنة',
  serverHint: 'أدخل عنوان خادم المزامنة',
  removed: 'أُزيل هذا الجهاز من مزامنة المسجد — بياناته باقية على الجهاز',
  groupDeleted: 'حُذفت مزامنة هذا المسجد — البيانات باقية على هذا الجهاز',
  notJoinCode: 'هذا ليس رمز انضمام',
  uploading: 'جارٍ رفع البيانات…',
  leaveLocalConfirm: 'تعذّر الوصول إلى خادم المزامنة. الخروج من المزامنة على هذا الجهاز فقط؟ بياناته تبقى عليه.',
  leaveLocal: 'الخروج على هذا الجهاز',
  leaveLocalSoleMain: 'هذا الجهاز هو الرئيسي الوحيد: ستبقى المزامنة دون جهاز رئيسي، ولا يعود التحكم فيها إلا برمز الاسترداد.',
  goOnline: 'اتصل بالإنترنت ثم حاول',
});

export const UPLOAD_INCOMPLETE = 'لم يكتمل الرفع — ستتم المحاولة تلقائياً';

/**
 * After a create or join: '' when this phone's data is all sent, else what to say (the engine retries by itself).
 * @param {{error: string|null, pending: number}} s the sync status after the first upload
 * @returns {string}
 */
export function uploadOutcome(s) {
  if (!s) return '';
  if (s.error === 'offline' || s.error === 'unreachable') return SYNC_TEXT.offline;
  if (s.error === 'too_large') return SYNC_TEXT.tooLarge;
  if (s.error || s.pending > 0) return UPLOAD_INCOMPLETE;
  return '';
}

/** «رئيسي» / «مشرف» / «ماسح». */
const roleLabel = (role) => (role === 'main' ? TEXT.main : role === 'scanner' ? TEXT.scanner : TEXT.member);

const pad2 = (n) => String(n).padStart(2, '0');
/** «٩:٣٢» from milliseconds left. */
export function countdownText(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return toArabicDigits(`${Math.floor(s / 60)}:${pad2(s % 60)}`);
}

function cardTitle(iconName, text) {
  return h('h2', { class: 'card-title settings-title' },
    h('span', { class: 'info-icon', 'aria-hidden': 'true' }, icon(iconName, 18)), text);
}

const privacyNote = () => h('p', { class: 'field-hint sync-privacy' }, icon('shield', 16), h('span', null, TEXT.privacy));

// ---------- «بوابة الأهل»: the one link a supervisor shares with every parent ----------

export const PORTAL_TEXT = Object.freeze({
  title: 'بوابة الأهل',
  line: 'يمسح وليّ الأمر بطاقة ابنه من البوابة فيرى حضوره، ومن يحمل البطاقة يرى حضور الطالب',
  share: 'مشاركة الرابط',
  copy: 'نسخ الرابط',
  qr: 'عرض الرمز',
  qrHint: 'يمسحه وليّ الأمر بكاميرا جواله ليفتح البوابة، ثم يمسح بطاقة ابنه منها',
  refusedHint: 'عدّل اسم الطالب قليلاً (أضف حرفاً أو غيّر حرفاً) واطبع له بطاقة جديدة',
});

/** «تعذّر نشر صفحات N من الطلاب لأن رمزها محجوز على الخادم» (ruling I-3: a pid held by another group's row). */
export const portalRefusedText = (n) => `تعذّر نشر صفحات ${toArabicDigits(n)} من الطلاب لأن رمزها محجوز على الخادم`;

/** The ready message «مشاركة الرابط» sends (share sheet or WhatsApp). */
export function portalMessage(url, mosqueName = '') {
  const where = mosqueName ? ` في ${mosqueName}` : '';
  return `السلام عليكم ورحمة الله\nتابعوا حضور أبنائكم في صلاة الفجر${where} من «بوابة الأهل»: افتحوا الرابط وامسحوا بطاقة ابنكم مرة واحدة، فتبقى صفحته محفوظة على الجوال.\n${url}`;
}

/** The portal's link for this group: the app's base URL + parent/, with #s= only for a server not the default. */
export function portalLinkOf(server) {
  return portalUrl(new URL('.', location.href).href, server, api.defaultServer);
}

/** A large QR of the portal link on screen (for parents at the mosque door), closable. */
function showPortalQr(url) {
  const qr = h('div', { class: 'portal-qr', role: 'img', 'aria-label': `رمز بوابة الأهل: ${portalShortText(url)}`, 'data-portal-qr': '' });
  qr.innerHTML = qrSvg(url, 4);
  qr.querySelector('svg')?.setAttribute('aria-hidden', 'true');
  return modal({
    title: PORTAL_TEXT.title,
    body: h('div', { class: 'portal-qr-body' },
      qr,
      h('p', { class: 'portal-qr-link', dir: 'ltr' }, portalShortText(url)),
      h('p', { class: 'field-hint portal-qr-hint' }, PORTAL_TEXT.qrHint)),
    actions: [{ label: 'إغلاق', value: 'close', kind: 'primary' }],
  });
}

let uid = 0;

/** The device-name field: empty, required (a placeholder, never a made-up default). */
function nameField() {
  const id = `sync-name-${++uid}`;
  const errId = `${id}-err`;
  const input = h('input', {
    id, class: 'input', type: 'text', dir: 'auto', autocomplete: 'off', maxlength: '60', 'aria-required': 'true',
    placeholder: TEXT.namePlaceholder, 'data-sync-name': '',
  });
  const error = h('span', { class: 'field-error', id: errId, role: 'alert', hidden: true });
  const el = h('div', { class: 'field' }, h('label', { class: 'field-label', for: id }, TEXT.deviceName), input, error);
  const showError = (msg) => {
    error.textContent = msg || '';
    error.hidden = !msg;
    el.classList.toggle('has-error', !!msg);
    if (msg) { input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', errId); } else {
      input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby');
    }
  };
  input.addEventListener('input', () => showError(''));
  return { el, input, showError, value: () => input.value.trim() };
}

/** «جارٍ رفع البيانات… ٣٠٪» with a bar; `set(done, total)`; `finish()` when the upload is over. */
function uploadProgress() {
  const bar = h('span', { style: { inlineSize: '0%' } });
  const label = h('span', { class: 'sync-progress-label' }, TEXT.uploading);
  const el = h('div', { class: 'sync-progress', 'data-sync-progress': '' }, label, h('span', { class: 'meter' }, bar));
  return {
    el,
    set(done, total) {
      const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 100;
      label.textContent = `${TEXT.uploading} ${toArabicDigits(pct)}٪`;
      bar.style.inlineSize = `${pct}%`;
    },
    /** The upload is over: «تم رفع البيانات», or why it is not complete (`incomplete`: the message). */
    finish(incomplete = '') {
      if (incomplete) {
        label.textContent = incomplete;
        el.classList.add('is-incomplete');
        return;
      }
      label.textContent = 'تم رفع البيانات';
      bar.style.inlineSize = '100%';
      el.classList.add('is-done');
    },
  };
}

function copyText(text, fallbackEl, what = 'الرمز') {
  const done = () => toast(`تم نسخ ${what}`, 'success');
  const select = () => {
    const r = document.createRange();
    r.selectNodeContents(fallbackEl);
    const sel = getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
    toast(`حُدّد ${what} — انسخه من القائمة`);
  };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, select);
  else select();
}

/** Print the recovery code (QR + text) from a hidden frame, so the app page stays as it is. */
function printRecovery(code, groups) {
  const frame = h('iframe', { class: 'sr-only', 'aria-hidden': 'true', tabindex: '-1', title: TEXT.recoveryTitle });
  document.body.append(frame);
  const doc = frame.contentDocument;
  if (!doc) { frame.remove(); return; }
  doc.open();
  doc.write(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>${TEXT.recoveryTitle}</title>
<style>body{font-family:system-ui,sans-serif;text-align:center;padding:24px;color:#000}svg{width:60mm;height:60mm}
p{max-width:150mm;margin:12px auto;line-height:1.7}.code{direction:ltr;font-family:monospace;font-size:13pt;word-break:break-all}</style>
<h1>رمز استرداد مزامنة المسجد</h1><p>${TEXT.recoveryText}</p>${qrSvg(code, 4)}<p class="code"></p>`);
  doc.close();
  doc.querySelector('.code').textContent = groups;
  const win = frame.contentWindow;
  // The frame stays until the print dialog is done ('afterprint'), or a minute at most.
  let gone = false;
  const cleanup = () => { if (!gone) { gone = true; frame.remove(); } };
  win.addEventListener('afterprint', () => setTimeout(cleanup, 500));
  setTimeout(cleanup, 60_000);
  setTimeout(() => { try { win.focus(); win.print(); } catch (_) { cleanup(); } }, 50);
}

/**
 * The recovery sheet's content (inside a dialog titled «احفظ رمز الاسترداد»): text, QR, printable text, «طباعة»
 * and «نسخ»; the caller adds «تم الحفظ».
 * @param {string} code
 * @returns {HTMLElement}
 */
function recoveryContent(code) {
  let groups = code;
  try { groups = recoveryGroups(code); } catch (_) { /* a full code is fine too */ }
  const qr = h('div', { class: 'sync-qr', role: 'img', 'aria-label': 'رمز الاسترداد' });
  qr.innerHTML = qrSvg(code, 4);
  qr.querySelector('svg')?.setAttribute('aria-hidden', 'true');
  const text = h('p', { class: 'sync-code', dir: 'ltr', 'data-recovery-text': '' }, groups);
  return h('div', { class: 'sync-recovery', 'data-recovery': '' },
    h('p', null, TEXT.recoveryText),
    qr,
    text,
    h('div', { class: 'sync-row' },
      h('button', { type: 'button', class: 'btn', 'data-act': 'print-recovery', onClick: () => printRecovery(code, groups) }, icon('print'), 'طباعة'),
      h('button', { type: 'button', class: 'btn', 'data-act': 'copy-recovery', onClick: () => copyText(groups, text) }, icon('doc'), 'نسخ')));
}

/** A dialog showing a recovery code (after «رمز استرداد جديد»). */
function showRecovery(code) {
  return modal({
    title: TEXT.recoveryTitle,
    body: recoveryContent(code),
    actions: [{ label: 'تم الحفظ', value: 'done', kind: 'primary' }],
  });
}

/**
 * The progress and recovery steps shared by create and join, inside an open dialog: `step(title, ...nodes)`
 * replaces its content. Returns handlers for onProgress.
 */
function progressHandlers(dlg) {
  const prog = uploadProgress();
  let sheet = false;
  return {
    onProgress(p) {
      if (p.phase === 'ready' && p.recoveryCode) {
        sheet = true;
        dlg.step(TEXT.recoveryTitle, recoveryContent(p.recoveryCode), prog.el,
          h('div', { class: 'modal-actions' }, h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'saved', onClick: () => dlg.close('done') }, 'تم الحفظ')));
      } else if (p.phase === 'upload') {
        prog.set(p.done ?? 0, p.total ?? 0);
        if (!sheet && !prog.el.isConnected) dlg.step(null, prog.el);
      }
    },
    get sheet() { return sheet; },
    finish(incomplete) { prog.finish(incomplete); },
  };
}

/** A dialog whose body is replaced step by step. */
function stepDialog(title, onClose) {
  let dialog = null, closeFn = null;
  const body = h('div', { class: 'sync-steps' });
  const promise = modal({
    title, body,
    onOpen(d, close) { dialog = d; closeFn = close; d.classList.add('sync-modal'); },
  }).then((v) => { onClose?.(v); return v; });
  return {
    promise,
    body,
    step(newTitle, ...nodes) {
      if (newTitle && dialog) dialog.querySelector('.modal-title').textContent = newTitle;
      mount(body, ...nodes);
      // Focus never stays on a node the step removed: the first field, else the main button, else any button, else
      // the dialog itself.
      const first = body.querySelector('input, textarea, [data-action="saved"], .modal-actions .btn-primary')
        || body.querySelector('.modal-actions .btn') || dialog;
      if (first) setTimeout(() => { if (first.isConnected) first.focus(); }, 30);
    },
    close(v) { closeFn?.(v); },
    get open() { return !!dialog && dialog.isConnected && !dialog.closest('.is-leaving'); },
  };
}

const actions = (...btns) => h('div', { class: 'modal-actions' }, btns);
const btn = (label, value, kind, onClick, extra = {}) =>
  h('button', { type: 'button', class: ['btn', kind ? `btn-${kind}` : 'btn-ghost'], 'data-action': value, onClick, ...extra }, label);

// ---------- the panel ----------

/**
 * The tab's content; it follows the sync status until the view is left.
 * @returns {HTMLElement}
 */
/**
 * The «المزامنة» tab.
 * @param {{onRole?: (role: 'main'|'member'|'scanner'|null) => void, startJoin?: boolean}} [opts] onRole: called after every draw with this device's
 *   role (null: sync off), so the rest of the settings can follow a join, a leave or a promotion without a reload;
 *   startJoin: open the join scanner after the first draw when sync is off (#/setup's join link)
 * @returns {HTMLElement}
 */
export function syncPanel({ onRole, startJoin = false } = {}) {
  let joinPending = !!startJoin; // opened from #/setup «انضم بمسح رمز الجوال الرئيسي»: the join scanner, once
  const host = h('div', { class: 'sync-panel', 'data-sync-panel': '' });
  let status = api.syncStatus();
  let st = null;          // the stored sync state (null: off)
  let shown = '';         // what is drawn: 'off' | 'on:<role>' (+ the off error)
  let drawSeq = 0;
  let wasConnected = false;
  let paintStatus = () => {};
  let devices = null;     // the group's devices as last listed (main), for the local-leave warning

  const ended = () => (status.error === 'removed' || status.error === 'group_deleted' ? status.error : '');
  const key = () => (st ? `on:${st.role}` : `off:${ended()}`);

  async function draw() {
    const seq = ++drawSeq;
    let s = null;
    try { s = await api.getSyncState(); } catch (_) { /* closed */ }
    if (seq !== drawSeq) return;
    st = s;
    setSyncRole(st?.role ?? null);
    shown = key();
    paintStatus = () => {};
    if (st) mount(host, ...onView());
    else {
      const nodes = await offView();
      if (seq !== drawSeq) return;
      mount(host, ...nodes);
    }
    if (joinPending) {
      joinPending = false;
      if (!st) joinFlow('scan');
    }
    host.dataset.state = st ? st.role : 'off';
    try { onRole?.(st?.role ?? null); } catch (err) { console.error(err); }
  }

  async function check() {
    let s = null;
    try { s = await api.getSyncState(); } catch (_) { /* closed */ }
    const k = s ? `on:${s.role}` : `off:${ended()}`;
    if (k !== shown) await draw();
    else paintStatus();
  }

  const off = api.onSyncStatus((s) => {
    if (host.isConnected) wasConnected = true;
    else if (wasConnected) { stop(); return; }
    status = s;
    check();
  });
  const timer = setInterval(() => { if (host.isConnected) paintStatus(); }, 30_000);
  const stop = () => { off(); clearInterval(timer); };
  onCleanup(stop);

  /** A failure of a lifecycle call: its message; a device that is no longer main is redrawn as a member. */
  function failed(err) {
    toast(err?.message || sync.LIFECYCLE_TEXT.other, 'error');
    if (err?.code === 'forbidden' || err?.code === 'not_synced') draw();
  }

  // ----- off -----
  async function offView() {
    let saved = '';
    try { saved = (await getSettings()).syncServer || ''; } catch (_) { /* closed */ }
    const serverId = `sync-server-${++uid}`;
    const serverInput = h('input', {
      id: serverId, class: 'input input-ltr', type: 'url', dir: 'ltr', inputmode: 'url', autocomplete: 'off',
      spellcheck: 'false', value: saved || api.defaultServer || '', placeholder: 'https://', 'data-sync-server': '',
    });
    const serverHint = h('span', { class: 'field-hint', id: `${serverId}-hint`, hidden: true, 'data-server-hint': '' }, TEXT.serverHint);
    const serverError = h('span', { class: 'field-error', id: `${serverId}-err`, role: 'alert', hidden: true });
    // The input is described by whichever of the hint and the error is shown.
    const describe = () => {
      const ids = [!serverHint.hidden && serverHint.id, !serverError.hidden && serverError.id].filter(Boolean).join(' ');
      if (ids) serverInput.setAttribute('aria-describedby', ids); else serverInput.removeAttribute('aria-describedby');
      serverInput.toggleAttribute('aria-invalid', !serverError.hidden);
    };
    const serverField = h('div', { class: 'field' }, h('label', { class: 'field-label', for: serverId }, TEXT.server), serverInput, serverHint, serverError);
    const advanced = h('details', { class: 'sync-advanced' },
      h('summary', { class: 'tpl-summary' }, h('span', { class: 'tpl-title' }, TEXT.advanced), h('span', { class: 'row-chevron tpl-chevron', 'aria-hidden': 'true' }, icon('forward', 18))),
      h('div', { class: 'tpl-body' }, serverField));
    const saveServer = () => {
      const v = serverInput.value.trim();
      serverError.hidden = true;
      describe();
      if (v === saved) return;
      saved = v;
      saveSettings({ syncServer: v }).catch(() => {});
    };
    serverInput.addEventListener('change', saveServer);
    serverInput.addEventListener('input', () => { serverHint.hidden = true; serverError.hidden = true; describe(); });

    const removed = ended()
      ? h('div', { class: 'notice notice-warn sync-note', role: 'status', 'data-sync-removed': '' },
        icon('alert', 18), h('span', { class: 'grow' }, ended() === 'group_deleted' ? TEXT.groupDeleted : TEXT.removed),
        h('button', { type: 'button', class: 'btn btn-sm', onClick: async () => { await api.dismissSyncEnded(); draw(); } }, 'حسناً'))
      : null;

    function onCreate() {
      const server = serverInput.value.trim() || api.defaultServer || '';
      if (!server) {
        advanced.open = true;
        serverHint.hidden = false;
        describe();
        serverInput.focus();
        return;
      }
      if (!isSyncServer(server)) {
        advanced.open = true;
        serverError.textContent = sync.LIFECYCLE_TEXT.bad_server;
        serverError.hidden = false;
        describe();
        serverInput.focus();
        return;
      }
      saveServer();
      createFlow(server, (msg) => {
        advanced.open = true;
        serverError.textContent = msg;
        serverError.hidden = false;
        describe();
        serverInput.focus();
      });
    }

    return [h('div', { class: 'card sync-card' },
      cardTitle('sync', TEXT.title),
      removed,
      h('p', { class: 'muted settings-text' }, TEXT.intro),
      h('div', { class: 'sync-actions' },
        h('button', { type: 'button', class: 'btn btn-primary btn-block', 'data-act': 'sync-create', onClick: onCreate }, icon('plus'), TEXT.create),
        h('button', { type: 'button', class: 'btn btn-block', 'data-act': 'sync-join', onClick: () => joinFlow('scan') }, icon('scan'), TEXT.joinScan),
        h('button', { type: 'button', class: 'btn btn-ghost btn-block sync-link', 'data-act': 'sync-paste', onClick: () => joinFlow('paste') }, TEXT.joinPaste)),
      advanced,
      privacyNote())];
  }

  /** @param {string} server @param {(msg: string) => void} onBadServer the server refused (shown under its field) */
  function createFlow(server, onBadServer) {
    const ctl = new AbortController();
    let running = false;
    const dlg = stepDialog(TEXT.create, () => { if (running) ctl.abort(); });
    const name = nameField();
    const askName = (err) => {
      dlg.step(TEXT.create, h('form', { class: 'sync-form', onSubmit: (e) => { e.preventDefault(); go(); } },
        name.el,
        actions(btn('إلغاء', 'cancel', 'ghost', () => dlg.close(null)), btn('إنشاء', 'create', 'primary', null, { type: 'submit' }))));
      name.showError(err || '');
    };
    async function go() {
      if (!name.value()) { name.showError(sync.LIFECYCLE_TEXT.bad_name); name.input.focus(); return; }
      running = true;
      const handlers = progressHandlers(dlg);
      dlg.step(TEXT.create, h('p', { class: 'sync-wait', role: 'status' }, h('span', { class: 'scan-spinner', 'aria-hidden': 'true' }), 'جارٍ التجهيز…'),
        actions(btn('إلغاء', 'cancel', 'ghost', () => dlg.close(null))));
      try {
        await api.createGroup({
          server, deviceName: name.value(), signal: ctl.signal,
          onProgress: (p) => {
            if (p.phase === 'ready') running = false; // the group exists: closing the sheet no longer cancels
            if (dlg.open) handlers.onProgress(p);
          },
        });
        running = false;
        const incomplete = uploadOutcome(api.syncStatus());
        handlers.finish(incomplete);
        if (!handlers.sheet && dlg.open) dlg.close('done');
        if (incomplete) toast(incomplete, 'warn'); else toast('تم إنشاء مزامنة المسجد', 'success');
      } catch (err) {
        running = false;
        if (err?.code === 'aborted') return;
        if (!dlg.open) { toast(err?.message || sync.LIFECYCLE_TEXT.other, 'error'); return; }
        if (err?.code === 'duplicates' || err?.code === 'already_synced') { dlg.close(null); toast(err.message, 'error'); return; }
        if (err?.code === 'bad_server') { dlg.close(null); onBadServer(err.message); return; }
        askName(err?.message || sync.LIFECYCLE_TEXT.other);
      }
      draw();
    }
    askName();
  }

  function joinFlow(mode) {
    let scanner = null;
    // Each scan step gets a token; leaving the step (paste, name, close) clears it, so a camera that starts late, or
    // a code decoded after the switch, is stopped or ignored.
    let scanToken = 0;
    const stopScan = () => { scanToken++; if (scanner) { scanner.stop(); scanner = null; } };
    const dlg = stepDialog(TEXT.joinScan, stopScan);
    let alive = true;
    dlg.promise.then(() => { alive = false; stopScan(); });

    function scanStep() {
      const video = h('video', { class: 'sync-video', muted: true, playsinline: true, autoplay: true, 'aria-hidden': 'true' });
      video.muted = true;
      const msg = h('p', { class: 'sync-scan-msg', role: 'status', 'data-scan-msg': '' }, 'وجّه الكاميرا نحو رمز الانضمام');
      dlg.step(TEXT.joinScan,
        h('div', { class: 'sync-scan' }, video, h('span', { class: 'sync-scan-frame', 'aria-hidden': 'true' })),
        msg,
        actions(btn('إلغاء', 'cancel', 'ghost', () => dlg.close(null)), btn(TEXT.joinPaste, 'paste', null, () => { stopScan(); pasteStep(); })));
      let last = '';
      const token = ++scanToken;
      const current = () => alive && token === scanToken;
      Promise.resolve().then(() => (current() ? api.startScanner(video, (text) => {
        if (!current() || text === last) return;
        last = text;
        const code = isSyncCodeText(text) ? parseSyncCode(text) : null;
        if (!code) { msg.textContent = isSyncCodeText(text) ? sync.LIFECYCLE_TEXT.invalid_code : TEXT.notJoinCode; msg.classList.add('is-error'); return; }
        stopScan();
        nameStep(text);
      }) : null)).then((s) => { if (current()) scanner = s; else s?.stop(); }, () => {
        if (!current()) return;
        msg.textContent = 'تعذّر تشغيل الكاميرا — يمكنك إدخال الرمز يدوياً';
        msg.classList.add('is-error');
      });
    }

    function pasteStep(err) {
      stopScan();
      const id = `sync-paste-${++uid}`;
      const area = h('textarea', { id, class: 'input input-ltr sync-paste', dir: 'ltr', rows: '4', autocomplete: 'off', spellcheck: 'false', 'data-sync-paste': '' });
      const error = h('span', { class: 'field-error', role: 'alert', hidden: !err }, err || '');
      area.addEventListener('input', () => { error.hidden = true; });
      dlg.step(TEXT.joinPaste, h('form', {
        class: 'sync-form',
        onSubmit: (e) => {
          e.preventDefault();
          const text = area.value.trim();
          if (!parseSyncCode(text)) { error.textContent = sync.LIFECYCLE_TEXT.invalid_code; error.hidden = false; area.focus(); return; }
          nameStep(text);
        },
      },
      h('div', { class: 'field' }, h('label', { class: 'field-label', for: id }, 'الصق رمز الانضمام أو رمز الاسترداد'), area, error),
      actions(btn('إلغاء', 'cancel', 'ghost', () => dlg.close(null)), btn('متابعة', 'next', 'primary', null, { type: 'submit' }))));
    }

    function nameStep(text, err) {
      stopScan();
      const name = nameField();
      dlg.step('انضمام إلى مزامنة المسجد', h('form', {
        class: 'sync-form',
        onSubmit: (e) => {
          e.preventDefault();
          if (!name.value()) { name.showError(sync.LIFECYCLE_TEXT.bad_name); name.input.focus(); return; }
          join(text, name.value());
        },
      }, name.el, actions(btn('إلغاء', 'cancel', 'ghost', () => dlg.close(null)), btn('انضمام', 'join', 'primary', null, { type: 'submit' }))));
      name.showError(err || '');
    }

    async function join(text, deviceName) {
      const handlers = progressHandlers(dlg);
      dlg.step('انضمام إلى مزامنة المسجد', h('p', { class: 'sync-wait', role: 'status' }, h('span', { class: 'scan-spinner', 'aria-hidden': 'true' }), 'جارٍ الانضمام…'));
      try {
        await api.joinWithCode(text, { deviceName, onProgress: (p) => { if (dlg.open) handlers.onProgress(p); } });
        const incomplete = uploadOutcome(api.syncStatus());
        handlers.finish(incomplete);
        if (!handlers.sheet && dlg.open) dlg.close('done');
        if (incomplete) toast(incomplete, 'warn'); else toast('تم الانضمام إلى مزامنة المسجد', 'success');
      } catch (err) {
        const msg = err?.message || sync.LIFECYCLE_TEXT.other;
        if (!dlg.open) toast(msg, 'error');
        else if (err?.code === 'duplicates' || err?.code === 'already_synced') { dlg.close(null); toast(msg, 'error'); } else nameStep(text, msg);
      }
      draw();
    }

    if (mode === 'paste') pasteStep(); else scanStep();
  }

  // ----- on -----
  function onView() {
    const isMain = st.role === 'main';
    const dot = h('span', { class: 'sync-dot', 'aria-hidden': 'true' });
    const line = h('strong', { 'data-sync-status': '' });
    const pending = h('span', { class: 'muted', 'data-sync-pending': '' });
    const tooLarge = h('div', { class: 'notice notice-warn sync-note', hidden: true, 'data-sync-too-large': '' },
      icon('alert', 18), h('span', { class: 'grow' }, SYNC_TEXT.tooLarge),
      h('button', { type: 'button', class: 'btn btn-sm', onClick: () => api.dismissSyncEnded() }, 'حسناً'));
    const nowBtn = h('button', { type: 'button', class: 'btn btn-primary btn-block', 'data-act': 'sync-now', onClick: onSyncNow }, icon('sync'), TEXT.syncNow);
    paintStatus = () => {
      const now = api.now();
      const tone = syncTone(status, now) || 'warn';
      dot.dataset.tone = tone;
      dot.classList.toggle('is-running', status.state === 'running');
      line.textContent = syncStatusText(status, now) || SYNC_TEXT.never;
      pending.textContent = pendingText(status.pending);
      pending.hidden = !pending.textContent;
      tooLarge.hidden = status.error !== 'too_large';
      nowBtn.disabled = status.state === 'running';
    };
    async function onSyncNow() {
      nowBtn.disabled = true;
      try { await api.syncNow(); } catch (_) { /* reported in the status */ }
      paintStatus();
    }
    paintStatus();

    const statusCard = h('div', { class: 'card sync-card' },
      cardTitle('sync', TEXT.title),
      h('div', { class: 'sync-status' }, dot, h('div', { class: 'sync-status-text' }, line, pending)),
      tooLarge,
      nowBtn,
      h('p', { class: 'sync-device muted', 'data-sync-device': '' }, 'هذا الجهاز: ', h('bdi', null, st.deviceName || ''), ` — ${roleLabel(st.role)}`),
      advancedOn(isMain),
      privacyNote());
    return isMain ? [statusCard, portalCard(), devicesCard()] : [statusCard, portalCard()];
  }

  /** Settings → «المزامنة» → «بوابة الأهل»: on every role while sync is on. */
  function portalCard() {
    const url = portalLinkOf(st.server);
    const warn = h('div', { class: 'notice notice-warn sync-note', role: 'status', hidden: true, 'data-portal-refused': '' });
    api.parentRefused().then((n) => {
      if (!(n > 0)) return;
      warn.replaceChildren(icon('alert', 18), h('span', { class: 'grow' },
        h('strong', { class: 'portal-refused-line' }, portalRefusedText(n)), h('span', { class: 'portal-refused-hint' }, PORTAL_TEXT.refusedHint)));
      warn.hidden = false;
    }).catch(() => {});
    const link = h('p', { class: 'portal-link', dir: 'ltr', 'data-portal-link': '' }, url);
    async function onShare() {
      let mosque = '';
      try { mosque = (await getSettings()).mosqueName || ''; } catch (_) { /* no name */ }
      const text = portalMessage(url, mosque);
      if (typeof navigator.share === 'function') {
        try { await navigator.share({ title: PORTAL_TEXT.title, text }); return; } catch (err) {
          if (err?.name === 'AbortError') return;
          // e.g. NotAllowedError: WhatsApp below
        }
      }
      shareToWhatsApp({ text });
    }
    return h('div', { class: 'card portal-card', 'data-portal-card': '' },
      cardTitle('users', PORTAL_TEXT.title),
      h('p', { class: 'portal-line' }, PORTAL_TEXT.line),
      link,
      h('div', { class: 'portal-actions' },
        h('button', { type: 'button', class: 'btn btn-primary', 'data-act': 'portal-share', onClick: onShare }, icon('share'), PORTAL_TEXT.share),
        h('button', { type: 'button', class: 'btn', 'data-act': 'portal-copy', onClick: () => copyText(url, link, 'الرابط') }, icon('doc'), PORTAL_TEXT.copy),
        h('button', { type: 'button', class: 'btn', 'data-act': 'portal-qr', onClick: () => showPortalQr(url) }, icon('qr'), PORTAL_TEXT.qr)),
      warn);
  }

  function advancedOn(isMain) {
    return h('details', { class: 'sync-advanced' },
      h('summary', { class: 'tpl-summary' }, h('span', { class: 'tpl-title' }, TEXT.advanced), h('span', { class: 'row-chevron tpl-chevron', 'aria-hidden': 'true' }, icon('forward', 18))),
      h('div', { class: 'tpl-body sync-actions' },
        isMain ? h('button', { type: 'button', class: 'btn btn-block', 'data-act': 'sync-recovery', onClick: onNewRecovery }, icon('shield'), TEXT.newRecovery) : null,
        isMain ? h('button', { type: 'button', class: 'btn btn-danger-soft btn-block', 'data-act': 'sync-delete', onClick: onDelete }, icon('trash'), TEXT.deleteGroup) : null,
        h('button', { type: 'button', class: 'btn btn-block', 'data-act': 'sync-leave', onClick: onLeave }, icon('back'), TEXT.leave)));
  }

  async function onNewRecovery(e) {
    const b = e.currentTarget;
    if (!(await confirmDialog({ title: TEXT.newRecovery, message: TEXT.newRecoveryConfirm, confirmLabel: 'متابعة' }))) return;
    b.disabled = true;
    try { await showRecovery(await api.reissueRecovery()); } catch (err) { failed(err); } finally { b.disabled = false; }
  }

  /**
   * A leave or delete the server could not answer: offer to leave on this device only (a server gone for good must
   * not keep the phone in its group). This phone offline: only «اتصل بالإنترنت ثم حاول» (the server may be fine).
   * A main that knows of no other main is told the group stays without one. Resolves true when answered here.
   */
  async function offerLocalLeave(err) {
    if (!sync.UNREACHABLE_CODES.includes(err?.code)) return false;
    if (err.code === 'offline') { toast(TEXT.goOnline, 'error'); return true; }
    const soleMain = st?.role === 'main' && !(devices || []).some((d) => !d.me && d.role === 'main');
    const message = soleMain ? `${TEXT.leaveLocalConfirm} ${TEXT.leaveLocalSoleMain}` : TEXT.leaveLocalConfirm;
    const ok = await confirmDialog({ title: TEXT.leave, message, confirmLabel: TEXT.leaveLocal, danger: true });
    if (!ok) return true; // answered: no second message
    try {
      await api.leaveLocally();
      toast('خرج هذا الجهاز من المزامنة', 'success');
      draw();
    } catch (e) { failed(e); }
    return true;
  }

  async function onDelete(e) {
    const b = e.currentTarget;
    const ok = await confirmDialog({
      title: TEXT.deleteGroup, message: 'ستتوقف المزامنة على كل الأجهزة، وتبقى البيانات على كل جهاز.', confirmLabel: 'حذف', danger: true,
    });
    if (!ok) return;
    b.disabled = true;
    try { await api.deleteGroup(); toast('حُذفت مزامنة المسجد', 'success'); draw(); } catch (err) {
      b.disabled = false;
      if (!(await offerLocalLeave(err))) failed(err);
    }
  }

  async function onLeave(e) {
    const b = e.currentTarget;
    const ok = await confirmDialog({ title: TEXT.leave, message: 'سيتوقف هذا الجهاز عن المزامنة. بياناته على الجهاز تبقى.', confirmLabel: 'خروج', danger: true });
    if (!ok) return;
    b.disabled = true;
    try {
      await api.leaveGroup();
      toast('خرج هذا الجهاز من المزامنة', 'success');
      draw();
    } catch (err) {
      b.disabled = false;
      if (err?.code === 'last_main') {
        await modal({ title: TEXT.leave, body: sync.LIFECYCLE_TEXT.sole_main, actions: [{ label: 'حسناً', value: 'ok', kind: 'primary' }] });
      } else if (!(await offerLocalLeave(err))) failed(err);
    }
  }

  function devicesCard() {
    const list = h('div', { class: 'sync-devices', 'data-sync-devices': '' }, h('p', { class: 'muted' }, 'جارٍ تحميل الأجهزة…'));
    async function load() {
      try { devices = await api.listDevices(); } catch (err) {
        if (err?.code === 'forbidden') { failed(err); return; }
        mount(list, h('div', { class: 'notice' }, icon('offline', 18), h('span', { class: 'grow' }, 'تعذّر تحميل قائمة الأجهزة — تحقق من الإنترنت'),
          h('button', { type: 'button', class: 'btn btn-sm', onClick: load }, 'إعادة المحاولة')));
        return;
      }
      const s = await api.getSyncState().catch(() => null);
      if (s && s.role !== 'main') { draw(); return; }
      mount(list, h('ul', { class: 'list sync-device-list' }, devices.map((d) => h('li', { class: 'sync-device', 'data-device': d.id },
        h('div', { class: 'list-item sync-device-row' },
          h('span', { class: 'sync-device-icon', 'aria-hidden': 'true' }, icon('device', 20)),
          h('span', { class: 'list-main' },
            h('span', { class: 'list-title' }, h('bdi', null, d.name), d.me ? h('span', { class: 'muted' }, ' (هذا الجهاز)') : null),
            h('span', { class: 'list-sub' }, d.lastSeen ? `آخر ظهور: ${timeAgo(d.lastSeen, api.now())}` : 'لم يتزامن بعد')),
          h('span', { class: 'list-end' },
            h('span', { class: ['badge', d.role === 'main' ? 'badge-gold' : d.role === 'scanner' ? 'badge-scanner' : 'badge-muted'], 'data-role': d.role }, roleLabel(d.role)))),
        d.me ? null : h('div', { class: 'sync-device-actions' },
          d.role === 'member' ? h('button', { type: 'button', class: 'btn btn-sm', 'data-act': 'promote', onClick: (e) => onPromote(e, d) }, TEXT.promote) : null,
          d.role === 'member'
            ? h('button', { type: 'button', class: 'btn btn-sm', 'data-act': 'make-scanner', onClick: (e) => onRoleChange(e, d, 'scanner') }, TEXT.makeScanner)
            : h('button', { type: 'button', class: 'btn btn-sm', 'data-act': 'make-member', onClick: (e) => onRoleChange(e, d, 'member') }, TEXT.makeMember),
          h('button', { type: 'button', class: 'btn btn-sm btn-danger-soft', 'data-act': 'remove', onClick: (e) => onRemove(e, d) }, TEXT.remove))))));
    }
    async function onRemove(e, d) {
      const b = e.currentTarget;
      if (!(await confirmDialog({ title: `${TEXT.remove} «${d.name}»`, message: TEXT.removeConfirm, confirmLabel: TEXT.remove, danger: true }))) return;
      b.disabled = true;
      try { await api.removeDevice(d.id); toast('أُزيل الجهاز', 'success'); } catch (err) { failed(err); }
      load();
    }
    async function onPromote(e, d) {
      const b = e.currentTarget;
      if (!(await confirmDialog({ title: `${TEXT.promote}: «${d.name}»`, message: 'سيتمكن هذا الجهاز من إضافة الأجهزة وإزالتها.', confirmLabel: TEXT.promote }))) return;
      b.disabled = true;
      try { await api.promoteDevice(d.id); toast('أصبح الجهاز رئيسياً', 'success'); } catch (err) { failed(err); }
      load();
    }
    // «جعله ماسحاً» (attendance only) / «جعله مشرفاً» (a scanner, or another main giving up its main powers).
    async function onRoleChange(e, d, role) {
      const b = e.currentTarget;
      const label = role === 'scanner' ? TEXT.makeScanner : TEXT.makeMember;
      const message = role === 'scanner'
        ? 'سيسجّل هذا الجهاز الحضور فقط، ولن يستطيع تعديل الطلاب أو الصور أو إعدادات المسجد. تعديلاته غير المرسلة تُلغى.'
        : d.role === 'main' ? 'لن يتمكن هذا الجهاز من إضافة الأجهزة وإزالتها، ويبقى قادراً على كل التعديلات.'
          : 'سيتمكن هذا الجهاز من تعديل الطلاب والصور وإعدادات المسجد.';
      if (!(await confirmDialog({ title: `${label}: «${d.name}»`, message, confirmLabel: label }))) return;
      b.disabled = true;
      try {
        await api.setDeviceRole(d.id, role);
        toast(role === 'scanner' ? 'أصبح الجهاز ماسحاً' : 'أصبح الجهاز مشرفاً', 'success');
      } catch (err) { failed(err); }
      load();
    }
    load();
    return h('div', { class: 'card sync-card' },
      cardTitle('device', TEXT.devices),
      h('button', { type: 'button', class: 'btn btn-primary btn-block', 'data-act': 'sync-invite', onClick: () => openInvite(load) }, icon('plus'), TEXT.addDevice),
      list);
  }

  // The invite: «نوع الجهاز» first, nothing chosen. No invite is created and no QR shown until «مشرف» or «ماسح» is
  // tapped; each choice makes its own invite, so the QR on screen always joins as the role checked.
  async function openInvite(after) {
    let role = null;
    let inv = null;
    let seq = 0;
    let timer = 0;
    let closeDialog = null;
    const choice = h('fieldset', { class: 'invite-role', 'data-invite-role': '' },
      h('legend', { class: 'field-label' }, TEXT.inviteRole),
      [['member', TEXT.inviteMember], ['scanner', TEXT.inviteScanner]].map(([value, text]) => {
        const input = h('input', { type: 'radio', name: 'invite-role', value });
        input.addEventListener('change', () => { if (input.checked) choose(value); });
        // The whole row is the label: a touch target of the row's size, not the 20 px radio.
        return h('label', { class: 'invite-role-option' }, input, h('span', null, text));
      }));
    // Said while an invite is on its way (an empty, polite live region otherwise).
    const status = h('p', { class: 'sync-invite-status', role: 'status', 'aria-live': 'polite', 'data-invite-status': '' });
    const qr = h('div', { class: 'sync-qr sync-qr-lg', role: 'img', 'aria-label': 'رمز الانضمام', 'data-invite-qr': '', hidden: true });
    const text = h('p', { class: 'sync-invite-text', hidden: true }, TEXT.inviteText);
    const left = h('p', { class: 'sync-countdown', 'data-countdown': '', hidden: true });
    const again = h('button', { type: 'button', class: 'btn btn-primary', hidden: true, 'data-act': 'invite-new' }, TEXT.newCode);
    const paint = () => {
      const ms = inv.expiresAt - api.now();
      if (ms <= 0) {
        clearInterval(timer);
        qr.classList.add('is-expired');
        qr.replaceChildren();
        left.textContent = TEXT.expired;
        again.hidden = false;
        return;
      }
      left.textContent = `ينتهي بعد ${countdownText(ms)}`;
    };
    const show = () => {
      status.textContent = '';
      qr.hidden = false;
      text.hidden = false;
      left.hidden = false;
      qr.classList.remove('is-expired');
      qr.innerHTML = qrSvg(inv.code, 4);
      qr.querySelector('svg')?.setAttribute('aria-hidden', 'true');
      again.hidden = true;
      clearInterval(timer);
      timer = setInterval(paint, 1000);
      paint();
    };
    // A new invite for `role`. The QR on screen (another role's, or an expired one) is hidden until it arrives.
    async function make() {
      const mine = ++seq;
      clearInterval(timer);
      qr.hidden = true;
      text.hidden = true;
      left.hidden = true;
      again.hidden = true;
      status.textContent = 'جارٍ تجهيز الدعوة…';
      try {
        const fresh = await api.createInvite({ role });
        if (mine !== seq) return;
        inv = fresh;
        show();
      } catch (err) {
        if (mine !== seq) return;
        status.textContent = '';
        // No longer main (or no longer synced): the tab is redrawn, the dialog has nothing left to offer.
        if (err?.code === 'forbidden' || err?.code === 'not_synced') closeDialog?.(null);
        failed(err);
        // Never a QR for another role: nothing but «رمز جديد» (try this role again) under the choice.
        again.hidden = false;
      }
    }
    function choose(next) {
      role = next;
      make();
    }
    again.addEventListener('click', async () => {
      if (!role) return;
      again.disabled = true;
      try { await make(); } finally { again.disabled = false; }
    });
    await modal({
      title: TEXT.addDevice,
      body: h('div', { class: 'sync-invite' }, choice, status, qr, text, left, again),
      actions: [{ label: 'تم', value: 'done', kind: 'ghost' }],
      onOpen(d, close) { d.classList.add('sync-modal'); closeDialog = close; },
    });
    seq++;
    clearInterval(timer);
    after?.();
  }

  draw();
  return host;
}
