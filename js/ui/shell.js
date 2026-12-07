// Helpers views use to talk to the app shell (page title, cleanup registry). Safe no-ops when the shell is absent (tests).

import { APP_NAME } from './brand.js';
import { modalOpen } from './dom.js';

/**
 * Set the top-bar title and the document title («<title> · رجال الفجر»).
 * @param {string} [title]
 * @returns {void}
 */
export function setPageTitle(title) {
  const el = document.getElementById('page-title');
  if (el) el.textContent = title || APP_NAME;
  document.title = title ? `${title} · ${APP_NAME}` : APP_NAME;
}

// ---------- view cleanup registry ----------
// A view may register cleanups while it renders (e.g. right after starting the camera), so resources are
// released even if render later throws. The router collects them (plus render's returned function) and
// runs them in reverse order before the next view renders.
let pendingCleanups = [];

/**
 * Register a cleanup for the view being rendered (camera, timers, listeners); the router runs it before the
 * next view renders, even if this render throws.
 * @param {() => (void|Promise<void>)} fn
 * @returns {void}
 */
export function onCleanup(fn) {
  if (typeof fn === 'function') pendingCleanups.push(fn);
}

let leaveGuard = null;

/**
 * Let the current view ask before the user navigates away (e.g. unsaved edits): `fn()` resolves true to leave,
 * false to stay. Pass null to remove it. app.js consults it on every hash change; the router clears it with the view.
 * @param {(() => Promise<boolean>|boolean)|null} fn
 * @returns {void}
 */
export function setLeaveGuard(fn) { leaveGuard = typeof fn === 'function' ? fn : null; }
/** @returns {(() => Promise<boolean>|boolean)|null} the current view's leave guard */
export function getLeaveGuard() { return leaveGuard; }

/**
 * Take (and clear) the cleanups registered so far — used by the router.
 * @returns {Array<() => (void|Promise<void>)>}
 */
export function takeCleanups() {
  const fns = pendingCleanups;
  pendingCleanups = [];
  return fns;
}

// ---------- data changed elsewhere ----------

/**
 * Redraw the current view when students or attendance change outside it (`fajr:data`: records pulled from the
 * other phones, a restore). Calls are grouped (250 ms) and wait while a dialog is open or while `busy()` (an edit
 * in progress); the listener is removed with the view, or as soon as `el` (the view's page) has left the document.
 * @param {() => (void|Promise<void>)} refresh reloads and repaints
 * @param {{busy?: () => boolean, el?: Element}} [opts]
 * @returns {void}
 */
export function onDataChange(refresh, { busy = () => false, el = null } = {}) {
  let timer = 0, pending = false, running = false, wasConnected = false;
  const gone = () => {
    if (!el) return false;
    if (el.isConnected) { wasConnected = true; return false; }
    return wasConnected;
  };
  const stop = () => { clearTimeout(timer); timer = 0; pending = false; window.removeEventListener('fajr:data', on); };
  const later = (ms) => { if (!timer) timer = setTimeout(run, ms); };
  async function run() {
    timer = 0;
    if (!pending) return;
    if (gone()) { stop(); return; }
    if (running || modalOpen() || busy()) { later(1000); return; }
    pending = false;
    running = true;
    try { await refresh(); } catch (err) { console.error('view refresh failed', err); } finally { running = false; }
    if (pending) later(250);
  }
  function on() {
    if (gone()) { stop(); return; }
    pending = true;
    later(250);
  }
  gone(); // notes a page already on screen
  window.addEventListener('fajr:data', on);
  onCleanup(stop);
}
