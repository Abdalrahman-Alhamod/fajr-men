// Tiny DOM toolkit: element builder, inline icon set, toasts and dialogs.

const SVG_NS = 'http://www.w3.org/2000/svg';

function append(el, child) {
  if (child == null || child === false || child === true) return;
  if (Array.isArray(child)) { for (const c of child) append(el, c); return; }
  el.append(child instanceof Node ? child : String(child));
}

const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href']);
// eslint-disable-next-line no-script-url
const UNSAFE_URL = /^[\s\u0000-\u001f]*(javascript|vbscript):/i;

/**
 * Create an element: h('button', {class: 'btn', onClick: fn, disabled: true, style: {...}}, 'label', child, [..]).
 * `on*` props become listeners (functions only); javascript:/vbscript: URLs are dropped; null/false props and
 * children are skipped; `value`/`checked`/`selected` are set as properties.
 * @param {string} tag
 * @param {Record<string, any>|null} [props]
 * @param {...any} children strings, Nodes, arrays (nested), null/false/true (skipped)
 * @returns {HTMLElement}
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class' || k === 'className') el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (/^on[A-Z]/.test(k) || /^on[a-z]+$/.test(k)) {
      // Only functions become listeners; never set inline handler attributes from strings.
      if (typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (URL_ATTRS.has(k.toLowerCase()) && UNSAFE_URL.test(String(v))) continue;
    else if (k === 'dataset' && typeof v === 'object') Object.assign(el.dataset, v);
    else if (k === 'value' || k === 'checked' || k === 'selected') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

// ---------- icons (24×24, stroke-based, currentColor) ----------

const ICONS = {
  scan: 'M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M7 12h10',
  users: 'M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.15a3.5 3.5 0 0 1 0 6.7',
  calendar: 'M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M16 3v4M8 3v4M4 10h16M9 14.5l2 2 4-4',
  trophy: 'M8 4h8v6a4 4 0 0 1-8 0V4M8 6H5a1 1 0 0 0-1 1 3 3 0 0 0 3 3h1M16 6h3a1 1 0 0 1 1 1 3 3 0 0 1-3 3h-1M12 14v3M8.5 20h7M9.5 17h5v3h-5z',
  report: 'M5 20V10M12 20V4M19 20v-7M3 20h18',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  camera: 'M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7',
  flash: 'M13 3 5 13.5h6L10 21l9-11.5h-6L13 3',
  share: 'M12 15V3M8 7l4-4 4 4M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6',
  download: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
  edit: 'M4 20h4L19 9a2.83 2.83 0 0 0-4-4L4 16v4M13.5 6.5l4 4',
  // RTL "back" points right (toward the start edge).
  back: 'M9 6l6 6-6 6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  // RTL "forward" points left (toward the end edge).
  forward: 'M15 6l-6 6 6 6',
  chevron: 'M6 9l6 6 6-6',
  phone: 'M5 4h3l2 5-2.5 1.5a11 11 0 0 0 6 6L15 14l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2',
  image: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1M4 16l5-5 4 4 2-2 5 5M15.5 9.5h.01',
  cake: 'M4 20h16M5 20v-6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6M5 16c2 1 3.5 1 5 0s3.5-1 5 0 3 1 4 0M12 12V9M12 6.5a1 1 0 0 0 1-1c0-1-1-2.5-1-2.5s-1 1.5-1 2.5a1 1 0 0 0 1 1',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2M14 18v2h2M18 18h2v2',
  external: 'M10 5H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4M14 4h6v6M20 4l-9 9',
  doc: 'M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1M14 3v5h5M8.5 12.5h7M8.5 16h5',
  sheet: 'M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1M14 3v5h5M9 12l6 6M15 12l-6 6',
  flame: 'M12 21a6 6 0 0 0 6-6c0-4-3-6-4-10-2 2-3 4-3 6-1-1-1.5-2-1.5-3C7 10 6 12.5 6 15a6 6 0 0 0 6 6',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M5 20a7 7 0 0 1 14 0',
  x: 'M6 6l12 12M18 6 6 18',
  print: 'M7 9V4h10v5M7 18H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M7 14h10v6H7z',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 11v5M12 8h.01',
  alert: 'M12 9v4M12 17h.01M10.3 3.9 2.4 17.5A2 2 0 0 0 4.1 20.5h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0',
  moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  volume: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11',
  database: 'M12 3c4.4 0 8 1.34 8 3s-3.6 3-8 3-8-1.34-8-3 3.6-3 8-3M4 6v6c0 1.66 3.6 3 8 3s8-1.34 8-3V6M4 12v6c0 1.66 3.6 3 8 3s8-1.34 8-3v-6',
  upload: 'M12 15V4M7.5 8.5 12 4l4.5 4.5M5 19h14',
  device: 'M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M11 18h2',
  shield: 'M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3M9 12l2 2 4-4',
  sunrise: 'M17 18a5 5 0 0 0-10 0M12 2v7M4.2 10.2l1.4 1.4M2 18h2M20 18h2M18.4 11.6l1.4-1.4M22 22H2M8 6l4-4 4 4',
  more: 'M12 4.4a1.4 1.4 0 1 1 0 2.8 1.4 1.4 0 0 1 0-2.8M12 10.6a1.4 1.4 0 1 1 0 2.8 1.4 1.4 0 0 1 0-2.8M12 16.8a1.4 1.4 0 1 1 0 2.8 1.4 1.4 0 0 1 0-2.8',
  'add-square': 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3M12 8v8M8 12h8',
  // Chat bubble with a handset (reads as "WhatsApp" without using the brand logo); second path is filled.
  whatsapp: ['M3.5 20.5l1.3-4.3A8.6 8.6 0 1 1 7.9 19.4z',
    { d: 'M9.1 7.6c.4-.3.9-.2 1.1.2l.8 1.6c.2.4.1.8-.2 1l-.6.5c.5 1.1 1.4 2 2.6 2.6l.5-.6c.3-.3.7-.4 1-.2l1.6.8c.4.2.5.7.2 1.1l-.5.6c-.6.7-1.6.9-2.5.5a8.3 8.3 0 0 1-4.6-4.6c-.4-.9-.2-1.9.5-2.5z', fill: 'currentColor', stroke: 'none' }],
  undo: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  // Two arrows chasing each other round a circle (devices kept in step).
  sync: 'M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4',
  offline: 'M2 2l20 20M8.5 16.4a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 5.2-2.7M19 12.9a10 10 0 0 0-2.1-1.6M2 8.8a15 15 0 0 1 4.2-2.6M22 8.8A15 15 0 0 0 10.7 5M12 20h.01',
};

/**
 * Inline SVG icon (24×24 stroke, currentColor, aria-hidden). Unknown names fall back to 'info'.
 * @param {string} name key of ICONS
 * @param {number} [size] px
 * @returns {SVGSVGElement}
 */
export function icon(name, size = 24) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.classList.add('icon');
  // An icon is a path string, or a list of path strings / {d, ...attributes} (e.g. a filled detail).
  const def = ICONS[name] || ICONS.info;
  for (const part of Array.isArray(def) ? def : [def]) {
    const path = document.createElementNS(SVG_NS, 'path');
    const attrs = typeof part === 'string' ? { d: part } : part;
    for (const [k, v] of Object.entries(attrs)) path.setAttribute(k, v);
    svg.append(path);
  }
  return svg;
}

// ---------- toast ----------

const TOAST_ICONS = { info: 'info', success: 'check', warn: 'alert', error: 'alert' };

// The visible toasts live in #toasts (not a live region). Screen readers hear them through two separate,
// persistent, visually hidden live regions — polite (role=status) and assertive (role=alert, errors) — that are
// siblings, never nested in each other.
function toastHost() {
  let host = document.getElementById('toasts');
  if (!host) {
    host = h('div', { id: 'toasts', class: 'toast-host' });
    document.body.append(host);
  }
  if (!document.getElementById('toast-announcers')) {
    document.body.append(h('div', { id: 'toast-announcers', class: 'sr-only' },
      h('div', { id: 'toast-live', role: 'status', 'aria-live': 'polite' }),
      h('div', { id: 'toast-alert', role: 'alert' })));
  }
  return host;
}

function announce(message, assertive) {
  const region = document.getElementById(assertive ? 'toast-alert' : 'toast-live');
  if (!region) return;
  region.textContent = '';
  // A fresh text node after a tick, so the same message twice in a row is announced again.
  setTimeout(() => { region.textContent = message; }, 50);
}

/**
 * Show a toast (live region). A sticky toast stays until its action is used or it is removed; normal toasts
 * auto-dismiss (errors after 5 s, others 3 s). At most three are shown.
 * @param {string} message
 * @param {'info'|'success'|'warn'|'error'} [kind]
 * @param {{action?: {label: string, onClick: (button: HTMLButtonElement) => void}|null, sticky?: boolean}} [opts]
 * @returns {HTMLElement}
 */
export function toast(message, kind = 'info', { action = null, sticky = false } = {}) {
  const t = h('div', { class: ['toast', `toast-${kind}`, sticky && 'is-sticky'] },
    h('span', { class: 'toast-icon' }, icon(TOAST_ICONS[kind] || 'info', 20)),
    h('span', { class: 'toast-text' }, message),
    action ? h('button', { type: 'button', class: 'btn btn-sm btn-primary toast-action', onClick: (e) => action.onClick(e.currentTarget) }, action.label) : null);
  const host = toastHost();
  host.append(t);
  announce(action ? `${message}، ${action.label}` : message, kind === 'error');
  while (host.children.length > 3) (host.querySelector('.toast:not(.is-sticky)') || host.firstElementChild).remove();
  if (!sticky) {
    const ttl = kind === 'error' ? 5000 : 3000;
    setTimeout(() => {
      t.classList.add('is-leaving');
      setTimeout(() => t.remove(), 250);
    }, ttl);
  }
  return t;
}

// ---------- modal ----------

const openModals = []; // stack of { overlay, close }
let savedScroll = null;

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function setBackgroundInert(on) {
  // Everything outside modal overlays (the app shell, skip link, …) becomes inert while a modal is open.
  for (const el of document.body.children) {
    if (el.classList.contains('modal-overlay') || el.id === 'toasts' || el.id === 'toast-announcers') continue;
    if (on) {
      if (!el.inert) { el.inert = true; el.dataset.modalInert = ''; }
    } else if ('modalInert' in el.dataset) {
      el.inert = false;
      delete el.dataset.modalInert;
    }
  }
  if (on && savedScroll === null) {
    savedScroll = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.classList.add('modal-open');
  } else if (!on && savedScroll !== null) {
    document.body.style.overflow = savedScroll;
    savedScroll = null;
    document.documentElement.classList.remove('modal-open');
  }
}

/** @returns {boolean} true while a modal is open (a view waits before redrawing under it) */
export function modalOpen() {
  return openModals.length > 0;
}

/**
 * Close every open modal (each resolves with null). Called automatically on navigation.
 * @returns {void}
 */
export function closeAllModals() {
  for (const m of [...openModals].reverse()) m.close(null);
}
window.addEventListener('hashchange', closeAllModals);

/**
 * Accessible dialog (focus trap, Esc, backdrop click, inert background, focus restored on close).
 * `onOpen(dialogEl, close)` is an optional hook; `close(value)` resolves it programmatically.
 * @param {{title?: string, body?: string|Node|Array<Node|string>, actions?: {label: string, value: string,
 *   kind?: 'primary'|'ghost'|'danger', disabled?: boolean}[], onOpen?: (dialog: HTMLElement, close: (value: any) => void) => void}} [opts]
 * @returns {Promise<any>} the clicked action's value, or null when dismissed
 */
export function modal({ title, body, actions = [], onOpen } = {}) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const titleId = 'm-' + Math.random().toString(36).slice(2);
    let done = false;
    let downOnOverlay = false;

    const isTop = () => openModals[openModals.length - 1] === entry;
    const close = (value) => {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKey, true);
      const i = openModals.indexOf(entry);
      if (i !== -1) openModals.splice(i, 1);
      const below = openModals[openModals.length - 1];
      if (below) below.overlay.inert = false;
      else setBackgroundInert(false);
      overlay.inert = true;
      overlay.classList.add('is-leaving');
      setTimeout(() => overlay.remove(), 200);
      if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') prevFocus.focus();
      resolve(value);
    };
    const onKey = (e) => {
      if (!isTop()) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(null); return; }
      if (e.key === 'Tab') {
        const items = [...dialog.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (!items.length) { e.preventDefault(); dialog.focus(); return; }
        const first = items[0], last = items[items.length - 1];
        const inside = dialog.contains(document.activeElement);
        if (e.shiftKey && (document.activeElement === first || !inside)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (document.activeElement === last || !inside)) { e.preventDefault(); first.focus(); }
      }
    };

    const buttons = actions.map((a) => h('button', {
      type: 'button',
      class: ['btn', a.kind ? `btn-${a.kind}` : 'btn-ghost'],
      'data-action': a.value,
      disabled: !!a.disabled,
      onClick: () => close(a.value),
    }, a.label));

    const dialog = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, tabindex: '-1' },
      h('h2', { class: 'modal-title', id: titleId }, title || ''),
      h('div', { class: 'modal-body' }, typeof body === 'string' ? h('p', null, body) : body),
      buttons.length ? h('div', { class: 'modal-actions' }, buttons) : null);
    // Backdrop dismiss only when the press both starts and ends on the overlay (not a drag out of the dialog).
    const overlay = h('div', {
      class: 'modal-overlay',
      onPointerdown: (e) => { downOnOverlay = e.target === overlay; },
      onClick: (e) => { if (downOnOverlay && e.target === overlay) close(null); downOnOverlay = false; },
    }, dialog);
    const entry = { overlay, close };

    const top = openModals[openModals.length - 1];
    if (top) top.overlay.inert = true;
    else setBackgroundInert(true);
    openModals.push(entry);
    document.addEventListener('keydown', onKey, true);
    document.body.append(overlay);
    if (onOpen) onOpen(dialog, close);
    const focusTarget = dialog.querySelector('input, textarea, select') || dialog.querySelector('.modal-actions button:not([disabled])') || dialog;
    setTimeout(() => { if (!done) focusTarget.focus(); }, 30);
  });
}

/**
 * Yes/no dialog. With `requireText`, confirm stays disabled until the user types it exactly.
 * @param {{title?: string, message?: string, confirmLabel?: string, danger?: boolean, requireText?: string|null}} [opts]
 * @returns {Promise<boolean>}
 */
export async function confirmDialog({ title, message, confirmLabel = 'تأكيد', danger = false, requireText = null } = {}) {
  let input = null;
  const body = [h('p', null, message || '')];
  if (requireText) {
    input = h('input', {
      class: 'input', type: 'text', autocomplete: 'off', dir: 'auto', 'aria-label': `اكتب «${requireText}» للتأكيد`,
      placeholder: requireText,
    });
    body.push(h('label', { class: 'field' },
      h('span', { class: 'field-label' }, 'للتأكيد اكتب: ', h('strong', null, requireText)), input));
  }
  const result = await modal({
    title,
    body,
    actions: [
      { label: 'إلغاء', value: 'cancel', kind: 'ghost' },
      { label: confirmLabel, value: 'confirm', kind: danger ? 'danger' : 'primary', disabled: !!requireText },
    ],
    onOpen(dialog) {
      if (!input) return;
      const btn = dialog.querySelector('[data-action="confirm"]');
      const sync = () => { btn.disabled = input.value.trim() !== requireText; };
      input.addEventListener('input', sync);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !btn.disabled) btn.click(); });
    },
  });
  return result === 'confirm';
}

/**
 * Replace all children of `root`.
 * @param {Element} root
 * @param {...any} children as in h()
 * @returns {Element} root
 */
export function mount(root, ...children) {
  root.replaceChildren();
  append(root, children);
  return root;
}

// ---------- empty state ----------

// Dawn horizon illustration (decorative). Colors come from CSS variables so it follows the theme.
// Gradient/clip ids get a per-instance suffix: two empty states on one page must not share SVG ids.
let dawnSeq = 0;
const dawnArt = (n) => `<svg viewBox="0 0 160 96" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="es-sky-${n}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="var(--c-art-sky-top)"/>
      <stop offset="1" stop-color="var(--c-art-sky-bottom)"/>
    </linearGradient>
    <linearGradient id="es-sun-${n}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#F2B544"/>
      <stop offset="1" stop-color="#F08A6B"/>
    </linearGradient>
    <clipPath id="es-clip-${n}"><rect x="0" y="0" width="160" height="96" rx="48"/></clipPath>
  </defs>
  <g clip-path="url(#es-clip-${n})">
    <rect width="160" height="96" fill="url(#es-sky-${n})"/>
    <circle cx="80" cy="78" r="26" fill="url(#es-sun-${n})" opacity=".95"/>
    <circle cx="80" cy="78" r="40" fill="#F2B544" opacity=".10"/>
    <path d="M0 74 Q40 66 80 72 T160 70 V96 H0Z" fill="var(--c-art-hill)"/>
    <circle cx="34" cy="22" r="1.4" fill="#fff" opacity=".8"/>
    <circle cx="122" cy="16" r="1.1" fill="#fff" opacity=".7"/>
    <circle cx="136" cy="36" r="1.6" fill="#fff" opacity=".55"/>
    <circle cx="52" cy="40" r="1" fill="#fff" opacity=".6"/>
    <path d="M114 30a9 9 0 1 1-8-14 7 7 0 0 0 8 14Z" fill="#F7E7C1" opacity=".9"/>
  </g>
</svg>`;

/**
 * Friendly empty state (dawn illustration, or an icon).
 * @param {{title?: string, text?: string, icon?: string|null, action?: Node|null}} [opts]
 * @returns {HTMLElement}
 */
export function emptyState({ title, text, icon: iconName = null, action = null } = {}) {
  const art = h('div', { class: 'empty-art' });
  if (iconName) art.append(h('span', { class: 'empty-icon' }, icon(iconName, 28)));
  else art.innerHTML = dawnArt(++dawnSeq);
  return h('div', { class: 'empty-state' },
    art,
    title ? h('h2', { class: 'empty-title' }, title) : null,
    text ? h('p', { class: 'empty-text' }, text) : null,
    action ? h('div', { class: 'empty-action' }, action) : null);
}
