// WhatsApp as a share target (no API, no server): files go through the system share sheet (WhatsApp is one
// of its targets, and there the user picks any chat or group); text goes through a wa.me link, which asks
// WhatsApp (app, Web or Desktop) for the chat, or opens a parent's chat directly. Nothing here can know
// whether a message was sent, so the app never says it was: it only tells the user what to do next.

import { h, icon, modal, toast } from './dom.js';
import { downloadFiles } from './share.js';
import { waLink, toIntlPhone, needsCountryCode, normalizeCountryCode, cleanPhone, MAX_LINK_CHARS } from '../core/whatsapp.js';
import { toArabicDigits } from '../core/format.js';

const WA_LABEL = 'إرسال عبر واتساب';
export const CHOOSE_CHAT = 'اختر المحادثة أو المجموعة في واتساب';
const PARENT_CHAT = 'تُفتح محادثة ولي الأمر في واتساب — راجع الرسالة ثم أرسلها';
const DOWNLOADED = 'نُزّل الملف على جهازك — أرفقه في محادثة واتساب بعد اختيارها';
const OPEN_WA = 'فتح واتساب';
const COPY_AND_OPEN_WA = 'نسخ الرسالة وفتح واتساب';
const COPIED = 'الرسالة طويلة: نُسخت كاملة — الصقها في المحادثة';
const NOT_COPIED = 'الرسالة أطول من أن تُرسل برابط — شارك الصور أو اختصر القائمة من الإعدادات';

/**
 * «إرسال عبر واتساب»-style button: h() props plus the WhatsApp chat icon (no brand logo file).
 * @param {{label?: string, kind?: 'solid'|'soft', class?: string} & Record<string, any>} [props]
 * @returns {HTMLButtonElement}
 */
export function waButton({ label = WA_LABEL, kind = 'solid', class: cls = '', ...props } = {}) {
  return h('button', { type: 'button', class: ['btn', kind === 'soft' ? 'btn-wa-soft' : 'btn-wa', cls], ...props },
    icon('whatsapp'), h('span', null, label));
}

function canShareFiles(files) {
  try {
    return !!(navigator.share && navigator.canShare && navigator.canShare({ files }));
  } catch {
    return false;
  }
}

/**
 * Open a wa.me link in a new tab/window with noopener (the WhatsApp app takes over on phones).
 * @param {string} url
 * @returns {void}
 */
function openWhatsApp(url) {
  // 'noopener': the WhatsApp page gets no handle back into the app.
  window.open(url, '_blank', 'noopener');
}

/** True when `text` does not fit in a wa.me link and has to go through the clipboard. */
function tooLongForLink(phone, text) {
  return waLink({ phone, text }).length > MAX_LINK_CHARS;
}

/**
 * Open WhatsApp with `text`. A message too long for a wa.me link (all names of a big list) is copied to the
 * clipboard instead and WhatsApp opens without it, so nothing is cut and no link fails. The copy needs a
 * user activation: call it straight from a tap. When the clipboard is missing or refuses, a warning says so.
 */
function openWithText(phone, text) {
  const url = waLink({ phone, text });
  if (url.length <= MAX_LINK_CHARS) { openWhatsApp(url); return; }
  const notCopied = () => toast(NOT_COPIED, 'warn');
  let copy = null;
  try {
    copy = navigator.clipboard?.writeText ? navigator.clipboard.writeText(text) : null;
  } catch {
    copy = null;
  }
  if (copy) copy.then(() => toast(COPIED, 'info', { sticky: true }), notCopied);
  else notCopied();
  openWhatsApp(waLink({ phone }));
}

/**
 * Send to WhatsApp (call it straight from the tap, any rendering done beforehand):
 *  - files the platform can share → system share sheet with files + text (the text becomes the caption);
 *  - files it cannot share (desktop) → the files download (more than 10: one ZIP `zipName`), then the wa.me
 *    text link opens;
 *  - a failed share (not a cancel) → the files download and a sticky toast offers «فتح واتساب» (a fresh tap,
 *    since the original tap was used up and a popup would be blocked);
 *  - downloaded files with a text too long for a wa.me link → the same sticky toast, offering «نسخ الرسالة وفتح
 *    واتساب» (copying needs a fresh tap too);
 *  - text only → the wa.me link opens (chat chooser, or the chat with `phone`).
 * @param {{files?: File[], text?: string, title?: string, phone?: string, zipName?: string}} [opts] phone: international digits
 * @returns {Promise<'shared'|'opened'|'downloaded'|false>} false = the user closed the share sheet
 */
export async function shareToWhatsApp({ files = [], text = '', title = '', phone = '', zipName = 'files.zip' } = {}) {
  const list = files.filter(Boolean);
  let shareFailed = false;
  if (list.length && canShareFiles(list)) {
    toast(CHOOSE_CHAT, 'info');
    try {
      await navigator.share(text ? { files: list, text, title } : { files: list, title });
      return 'shared';
    } catch (err) {
      if (err && err.name === 'AbortError') return false;
      // e.g. NotAllowedError (gesture expired) or a platform refusing files + text: fall back below.
      shareFailed = true;
    }
  }
  if (list.length) {
    await downloadFiles(list, zipName);
    if (shareFailed || tooLongForLink(phone, text)) {
      // A fresh tap: after a failed share the original tap is used up (a popup now would be blocked), and a
      // message too long for a link must be copied, which also needs a tap (the download took time).
      const label = shareFailed && !tooLongForLink(phone, text) ? OPEN_WA : COPY_AND_OPEN_WA;
      const t = toast(DOWNLOADED, 'info', {
        sticky: true,
        action: { label, onClick: () => { t.remove(); openWithText(phone, text); } },
      });
    } else {
      toast(DOWNLOADED, 'info');
      openWithText(phone, text);
    }
    return 'downloaded';
  }
  toast(phone ? PARENT_CHAT : CHOOSE_CHAT, 'info');
  openWithText(phone, text);
  return 'opened';
}

/**
 * Dialog asking once for the country calling code, shown when a parent number starts with 0 and settings
 * have none.
 * @param {string} [phone] shown in the explanation
 * @returns {Promise<string|null>} the normalized code, or null when cancelled
 */
export function askCountryCode(phone = '') {
  const input = h('input', {
    class: 'input input-ltr cc-input', type: 'text', inputmode: 'numeric', dir: 'ltr', autocomplete: 'off',
    maxlength: '6', placeholder: '966', 'aria-label': 'رمز الدولة', 'aria-describedby': 'cc-ask-hint',
  });
  const error = h('p', { class: 'field-error', hidden: true, role: 'alert' }, 'أدخل من ١ إلى ٤ أرقام، مثل ٩٦٦');
  const local = cleanPhone(phone);
  const body = [
    h('p', null, 'رقم ولي الأمر مكتوب بالصيغة المحلية',
      local ? [' (', h('span', { dir: 'ltr', class: 'num' }, local), ')'] : null,
      '. أدخل رمز الدولة مرة واحدة ليُحوَّل إلى رقم دولي يفهمه واتساب.'),
    h('label', { class: 'field' },
      h('span', { class: 'field-label' }, 'رمز الدولة'),
      h('span', { class: 'cc-wrap', dir: 'ltr' }, h('span', { class: 'cc-plus', 'aria-hidden': 'true' }, '+'), input),
      h('span', { class: 'field-hint', id: 'cc-ask-hint' }, `مثال: ${toArabicDigits(966)} للسعودية، ${toArabicDigits(20)} لمصر، ${toArabicDigits(971)} للإمارات. يُحفظ في الإعدادات ويمكن تغييره لاحقاً.`)),
    error,
  ];
  return modal({
    title: 'رمز الدولة',
    body,
    actions: [
      { label: 'إلغاء', value: 'cancel', kind: 'ghost' },
      { label: 'حفظ ومتابعة', value: 'save', kind: 'primary', disabled: true },
    ],
    onOpen(dialog) {
      const btn = dialog.querySelector('[data-action="save"]');
      const sync = () => {
        const v = normalizeCountryCode(input.value);
        btn.disabled = !v;
        const bad = v === null;
        error.hidden = !bad;
        input.setAttribute('aria-invalid', String(bad));
      };
      input.addEventListener('input', sync);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !btn.disabled) btn.click(); });
    },
  }).then((answer) => (answer === 'save' ? normalizeCountryCode(input.value) || null : null));
}

/**
 * Open the parent's WhatsApp chat with `text` typed in. A local number with no country code asks for the
 * code first (saved through `saveCountryCode`, once); an unusable number shows an error toast instead.
 * @param {{phone: string, countryCode?: string, text?: string, saveCountryCode?: (code: string) => Promise<unknown>}} opts
 * @returns {Promise<'opened'|'shared'|'downloaded'|false>}
 */
export async function messageParent({ phone, countryCode = '', text = '', saveCountryCode = async () => {} } = {}) {
  let intl = toIntlPhone(phone, countryCode);
  if (!intl && needsCountryCode(phone) && !normalizeCountryCode(countryCode)) {
    const code = await askCountryCode(phone);
    if (!code) return false;
    try {
      await saveCountryCode(code);
    } catch (err) {
      console.error(err);
      toast('تعذّر حفظ رمز الدولة', 'error');
    }
    intl = toIntlPhone(phone, code);
  }
  if (!intl) {
    toast('رقم ولي الأمر لا يصلح لواتساب — عدّله بالصيغة الدولية مثل +966501234567', 'error');
    return false;
  }
  return shareToWhatsApp({ phone: intl, text });
}
