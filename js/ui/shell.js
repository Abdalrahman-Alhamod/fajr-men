// Helpers views use to talk to the app shell (page title, cleanup registry). Safe no-ops when the shell is absent (tests).

import { APP_NAME } from './brand.js';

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
