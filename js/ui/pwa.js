// PWA glue: service-worker registration with the "يوجد تحديث" flow, and the install prompt / standalone state
// used by the install guide (#/install). Imported by app.js early so `beforeinstallprompt` is not missed.

import { toast } from './dom.js';

// ---------- install prompt ----------

let deferredPrompt = null;
const listeners = new Set();
const notify = () => { for (const fn of listeners) { try { fn(); } catch (err) { console.error(err); } } };

// The event is kept (not preventDefault-ed, so the browser's own install UI still works) and replayed from
// the install page's button.
window.addEventListener('beforeinstallprompt', (e) => { deferredPrompt = e; notify(); });
window.addEventListener('appinstalled', () => { deferredPrompt = null; notify(); });
const standaloneQuery = window.matchMedia ? window.matchMedia('(display-mode: standalone)') : null;
standaloneQuery?.addEventListener?.('change', notify);

/**
 * True when running as the installed app (display-mode standalone, or iOS home screen).
 * @returns {boolean}
 */
export function isStandalone() {
  return !!(standaloneQuery?.matches || window.navigator.standalone === true);
}

/**
 * True when the browser offered an install prompt that a button can show.
 * @returns {boolean}
 */
export function canPromptInstall() {
  return !!deferredPrompt && !isStandalone();
}

/**
 * Show the browser's install dialog (the saved beforeinstallprompt event, usable once).
 * @returns {Promise<'accepted'|'dismissed'|null>} null when not available
 */
export async function promptInstall() {
  const e = deferredPrompt;
  if (!e) return null;
  deferredPrompt = null; // a prompt event can be used once
  try {
    await e.prompt();
    const choice = await e.userChoice;
    return choice?.outcome || null;
  } finally {
    notify();
  }
}

/**
 * Subscribe to install-state changes.
 * @param {() => void} fn
 * @returns {() => void} unsubscribe
 */
export function onInstallStateChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---------- service worker ----------

let updateToast = null;
let reloading = false;

/**
 * Show (once) the "يوجد تحديث" toast. The button always targets the registration's CURRENT waiting worker,
 * so a newer version that installs while the toast is visible is picked up automatically.
 */
function showUpdate(reg) {
  if (updateToast?.isConnected) return;
  updateToast = toast('يوجد تحديث جديد للتطبيق', 'info', {
    sticky: true,
    action: {
      label: 'تحديث',
      onClick(btn) {
        const worker = reg.waiting;
        if (!worker) { updateToast?.remove(); updateToast = null; return; } // already activated elsewhere
        btn.disabled = true;
        worker.postMessage({ type: 'SKIP_WAITING' }); // the page reloads on controllerchange
        // If nothing happened (worker replaced or became redundant), let the user try again.
        setTimeout(() => {
          if (reloading) return;
          btn.disabled = false;
          if (!reg.waiting) { updateToast?.remove(); updateToast = null; }
        }, 5000);
      },
    },
  });
}

function trackInstalling(reg, worker) {
  worker.addEventListener('statechange', () => {
    if (worker.state === 'installed' && navigator.serviceWorker.controller) showUpdate(reg);
  });
}

/**
 * Register ./sw.js (real app page only: not in iframes or test pages; secure contexts only) and run the
 * update flow: a new version waits until the user taps «تحديث» in the toast, then every tab reloads once.
 * Also checks for updates whenever the app returns to the foreground.
 * @returns {void}
 */
export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  if (window.top !== window || location.pathname.includes('/tests/')) return;

  const sw = navigator.serviceWorker;
  // The very first install claims the page (null → controller): nothing to reload then. Any later change
  // means a new version took over, so reload once to run the new files.
  let controlled = !!sw.controller;
  sw.addEventListener('controllerchange', () => {
    if (!controlled) { controlled = true; return; }
    if (reloading) return; // guard against reload loops
    reloading = true;
    location.reload();
  });

  sw.register('./sw.js').then((reg) => {
    if (reg.waiting && sw.controller) showUpdate(reg);
    if (reg.installing) trackInstalling(reg, reg.installing);
    reg.addEventListener('updatefound', () => {
      if (reg.installing) trackInstalling(reg, reg.installing);
    });
    // Look for a new version whenever the app comes back to the foreground (phones keep PWAs open for days).
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && navigator.onLine !== false) reg.update().catch(() => {});
    });
  }).catch((err) => console.warn('service worker registration failed', err));
}
