// Who may take decisions that sync to every device: with sync off this device; with sync on, a main device.
// The role is pushed in by the sync status (ui/sync-status.js) and the sync tab, so the check stays synchronous.
// A change of role dispatches `fajr:role` on window ({detail: {role}}): views that hide edits from a scanner
// (isScanner) redraw on it.

import { h, icon, emptyState } from './dom.js';
import { SCANNER_ONLY_TEXT } from '../data/repo.js';

/** Shown where a scanner would edit: the edit-only screens, and above the settings it cannot change (the repo's
 * refusal says the same). */
export { SCANNER_ONLY_TEXT };
/** The students list of a scanner that has none yet (it cannot add them). */
export const SCANNER_EMPTY_TEXT = 'لا يوجد طلاب على هذا الجهاز بعد — زامن أو اطلب من المشرف إضافتهم';

let gate = null;
let role = /** @type {'main'|'member'|'scanner'|null} */ (null);

/**
 * True when this device may resolve a pair of students sharing a name («دمج» / «مختلفان»): sync is off or this
 * device is a main. Otherwise the UI shows «بانتظار قرار الجهاز الرئيسي».
 * @returns {boolean}
 */
export function canResolveDuplicates() {
  if (gate) return !!gate();
  return role === null || role === 'main';
}

/**
 * This device's sync role, or null when sync is off.
 * @param {'main'|'member'|'scanner'|null|undefined} r
 * @returns {void}
 */
export function setSyncRole(r) {
  const next = r === 'main' || r === 'member' || r === 'scanner' ? r : null;
  if (next === role) return;
  role = next;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('fajr:role', { detail: { role } }));
}

/**
 * This device's sync role as last pushed in (null: sync off, or not known yet).
 * @returns {'main'|'member'|'scanner'|null}
 */
export function syncRole() {
  return role;
}

/**
 * True when this device is a scanner of a sync group: it records attendance only (no student, photo or synced
 * setting edits, no restore).
 * @returns {boolean}
 */
export function isScanner() {
  return role === 'scanner';
}

/**
 * Replace the rule behind canResolveDuplicates (null restores the default; tests).
 * @param {(() => boolean)|null} fn
 * @returns {void}
 */
export function setResolveGate(fn) {
  gate = typeof fn === 'function' ? fn : null;
}

/**
 * The card an edit-only screen shows to a scanner: the notice and the way back.
 * @param {{href?: string, label?: string}} [opts]
 * @returns {HTMLElement}
 */
export function scannerOnlyCard({ href = '#/students', label = 'العودة إلى الطلاب' } = {}) {
  return h('div', { class: 'card card-hero', 'data-scanner-only': '' }, emptyState({
    icon: 'scan', title: SCANNER_ONLY_TEXT,
    action: h('a', { href, class: 'btn btn-primary' }, label),
  }));
}

/**
 * The notice line above what a scanner may still change (settings).
 * @returns {HTMLElement}
 */
export function scannerOnlyNotice() {
  return h('p', { class: 'notice scanner-notice', 'data-scanner-only': '' }, icon('info', 18), h('span', null, SCANNER_ONLY_TEXT));
}

/**
 * The sync tab, for a scanner whose list is empty: it has no add or import.
 * @returns {HTMLElement}
 */
export function syncLink() {
  return h('a', { href: '#/settings?tab=sync', class: 'btn btn-primary' }, icon('sync'), 'المزامنة');
}

/**
 * Call `fn(scanner)` when this device starts or stops being a scanner, while the view is on screen: the listener
 * goes with `el` (the view's page) leaving the document, or with `stop()`.
 * @param {(scanner: boolean) => void} fn
 * @param {{el?: Element|null}} [opts]
 * @returns {() => void} stop
 */
export function onScannerChange(fn, { el = null } = {}) {
  let was = isScanner();
  let seen = !!el?.isConnected;
  const on = () => {
    if (el) {
      if (el.isConnected) seen = true;
      else if (seen) { stop(); return; }
    }
    const now = isScanner();
    if (now === was) return;
    was = now;
    try { fn(now); } catch (err) { console.error(err); }
  };
  const stop = () => window.removeEventListener('fajr:role', on);
  if (typeof window !== 'undefined') window.addEventListener('fajr:role', on);
  return stop;
}
